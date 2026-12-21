import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { Activity, ArrowDown, ArrowUp, Loader2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import type { ClusterNodeData, RollingRestartJobStatus } from './types/cluster';

interface RollingRestartDialogProps {
    isOpen: boolean;
    clusterId: number;
    isAse: boolean;
    nodes: ClusterNodeData[];
    activeJob: RollingRestartJobStatus | null;
    onClose: () => void;
    onJobUpdate: (job: RollingRestartJobStatus | null) => void;
}

export function RollingRestartDialog({
    isOpen,
    clusterId,
    isAse,
    nodes,
    activeJob,
    onClose,
    onJobUpdate,
}: RollingRestartDialogProps) {
    const [order, setOrder] = useState<number[]>(() => nodes.map((n) => n.serverId));
    const [delaySecs, setDelaySecs] = useState(15);
    const [warningsText, setWarningsText] = useState('60, 30, 10');
    const [template, setTemplate] = useState('Server {server} restarting in {seconds}s.');
    const [startupTimeout, setStartupTimeout] = useState(300);
    const [onFailure, setOnFailure] = useState<'stop' | 'continue'>('stop');
    const [backupBefore, setBackupBefore] = useState(true);
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        if (isOpen) {
            setOrder(nodes.map((n) => n.serverId));
        }
    }, [isOpen, nodes]);

    if (!isOpen) return null;

    const move = (idx: number, dir: -1 | 1) => {
        const nextIdx = idx + dir;
        if (nextIdx < 0 || nextIdx >= order.length) return;
        setOrder((prev) => {
            const copy = [...prev];
            [copy[idx], copy[nextIdx]] = [copy[nextIdx], copy[idx]];
            return copy;
        });
    };

    const handleStart = async () => {
        if (order.length === 0) return;
        setSubmitting(true);
        try {
            const warningIntervalsSecs = warningsText
                .split(',')
                .map((s) => Number(s.trim()))
                .filter((n) => Number.isFinite(n) && n > 0);
            const job = await invoke<RollingRestartJobStatus>('start_cluster_rolling_restart', {
                req: {
                    clusterId,
                    isAse,
                    order,
                    delayBetweenServersSecs: delaySecs,
                    warningIntervalsSecs,
                    broadcastTemplate: template,
                    startupTimeoutSecs: startupTimeout,
                    onFailure,
                    backupBeforeRestart: backupBefore,
                },
            });
            onJobUpdate(job);
            toast.success('Rolling restart started.');
        } catch (err) {
            toast.error(String(err));
        } finally {
            setSubmitting(false);
        }
    };

    const handleControl = async (action: 'pause' | 'resume' | 'cancel') => {
        try {
            const next = await invoke<RollingRestartJobStatus | null>('control_cluster_rolling_restart', {
                clusterId,
                isAse,
                action,
            });
            onJobUpdate(next);
        } catch (err) {
            toast.error(String(err));
        }
    };

    return createPortal(
        <div className="fixed inset-0 z-[99999] bg-black/65 flex items-center justify-center p-4" onClick={onClose} role="dialog" aria-modal="true">
            <div className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl bg-[var(--surface)] border border-[var(--border-hover)] shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
                <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-[var(--border)] bg-[var(--bg-deep)]">
                    <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-lg bg-amber-500/12 border border-amber-500/30 flex items-center justify-center text-amber-400">
                            <Activity className="w-4 h-4" />
                        </div>
                        <div>
                            <h3 className="text-sm font-semibold text-[var(--text-primary)]">Rolling Restart</h3>
                            <p className="text-xs text-[var(--text-secondary)]">Sequential restart waiting for confirmed online readiness before advancing</p>
                        </div>
                    </div>
                    <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer">
                        <X className="w-4 h-4" />
                    </button>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4 text-xs custom-scrollbar">
                    {activeJob && (activeJob.state === 'running' || activeJob.state === 'paused') ? (
                        <div className="rounded-xl p-4 bg-[var(--bg-deep)] border border-sky-500/30 space-y-3">
                            <div className="flex items-center justify-between">
                                <span className="font-semibold text-sky-400 uppercase tracking-wide">{activeJob.state}</span>
                                <span className="font-mono text-[var(--text-secondary)]">
                                    {activeJob.completedServerIds.length} / {activeJob.order.length} completed
                                </span>
                            </div>
                            <p className="text-sm text-[var(--text-primary)]">{activeJob.message}</p>
                            <div className="text-[11px] font-mono text-[var(--text-muted)]">
                                Step: {activeJob.currentStep}
                            </div>
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    onClick={() => handleControl(activeJob.state === 'paused' ? 'resume' : 'pause')}
                                    className="h-8 px-3.5 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-[var(--text-primary)] cursor-pointer"
                                >
                                    {activeJob.state === 'paused' ? 'Resume' : 'Pause'}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleControl('cancel')}
                                    className="h-8 px-3.5 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-400 cursor-pointer"
                                >
                                    Cancel Remaining
                                </button>
                            </div>
                        </div>
                    ) : (
                        <>
                            <div className="space-y-1.5">
                                <label className="text-[var(--text-secondary)] font-medium block">Restart Order</label>
                                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] divide-y divide-[var(--border)]">
                                    {order.map((sid, idx) => {
                                        const node = nodes.find((n) => n.serverId === sid);
                                        if (!node) return null;
                                        return (
                                            <div key={sid} className="px-3 py-2 flex items-center justify-between gap-2">
                                                <div className="flex items-center gap-2 min-w-0">
                                                    <span className="font-mono text-[var(--text-muted)] w-5">{idx + 1}.</span>
                                                    <span className="text-[var(--text-primary)] font-medium truncate">{node.name}</span>
                                                    <span className="text-[var(--text-muted)] truncate">{node.friendlyMapName}</span>
                                                </div>
                                                <div className="flex gap-1 shrink-0">
                                                    <button type="button" onClick={() => move(idx, -1)} disabled={idx === 0} className="p-1 rounded bg-[var(--surface)] border border-[var(--border)] disabled:opacity-30 cursor-pointer">
                                                        <ArrowUp className="w-3 h-3" />
                                                    </button>
                                                    <button type="button" onClick={() => move(idx, 1)} disabled={idx === order.length - 1} className="p-1 rounded bg-[var(--surface)] border border-[var(--border)] disabled:opacity-30 cursor-pointer">
                                                        <ArrowDown className="w-3 h-3" />
                                                    </button>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <label className="space-y-1 block">
                                    <span className="text-[var(--text-secondary)]">Delay between servers (s)</span>
                                    <input type="number" min={0} max={600} value={delaySecs} onChange={(e) => setDelaySecs(Number(e.target.value))} className="w-full h-9 px-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-primary)] font-mono" />
                                </label>
                                <label className="space-y-1 block">
                                    <span className="text-[var(--text-secondary)]">Startup readiness timeout (s)</span>
                                    <input type="number" min={60} max={1200} value={startupTimeout} onChange={(e) => setStartupTimeout(Number(e.target.value))} className="w-full h-9 px-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-primary)] font-mono" />
                                </label>
                                <label className="space-y-1 block">
                                    <span className="text-[var(--text-secondary)]">Player warning intervals (s)</span>
                                    <input type="text" value={warningsText} onChange={(e) => setWarningsText(e.target.value)} className="w-full h-9 px-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-primary)] font-mono" />
                                </label>
                                <label className="space-y-1 block">
                                    <span className="text-[var(--text-secondary)]">On failure</span>
                                    <select value={onFailure} onChange={(e) => setOnFailure(e.target.value as 'stop' | 'continue')} className="w-full h-9 px-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-primary)]">
                                        <option value="stop">Stop sequence</option>
                                        <option value="continue">Continue to next server</option>
                                    </select>
                                </label>
                            </div>

                            <label className="space-y-1 block">
                                <span className="text-[var(--text-secondary)]">Broadcast message template</span>
                                <input type="text" value={template} onChange={(e) => setTemplate(e.target.value)} className="w-full h-9 px-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-primary)]" />
                            </label>

                            <label className="flex items-center gap-2 text-[var(--text-primary)] cursor-pointer">
                                <input type="checkbox" checked={backupBefore} onChange={(e) => setBackupBefore(e.target.checked)} />
                                <span>Create pre-restart config/save backup for each server</span>
                            </label>
                        </>
                    )}
                </div>

                <div className="shrink-0 flex justify-end gap-2 px-5 py-3.5 border-t border-[var(--border)] bg-[var(--bg-deep)]">
                    <button type="button" onClick={onClose} className="h-8 px-3 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs text-[var(--text-secondary)] cursor-pointer">
                        Close
                    </button>
                    {(!activeJob || (activeJob.state !== 'running' && activeJob.state !== 'paused')) && (
                        <button type="button" onClick={handleStart} disabled={submitting || order.length === 0} className="h-8 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold cursor-pointer disabled:opacity-45">
                            {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin inline mr-1" /> : null}
                            Start Rolling Restart
                        </button>
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
}
