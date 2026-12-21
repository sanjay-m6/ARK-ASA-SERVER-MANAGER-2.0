import { useState } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { ArrowLeftRight, CheckCircle2, Loader2, ShieldCheck, X, XCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import { cn } from '../../../utils/helpers';
import type {
    ClusterNodeData,
    ClusterSyncPreview,
    ClusterSyncServerResult,
} from './types/cluster';

const SYNC_SECTIONS = [
    { id: 'difficulty', label: 'Difficulty' },
    { id: 'xp_rates', label: 'XP Rates' },
    { id: 'harvest_rates', label: 'Harvest Rates' },
    { id: 'taming_rates', label: 'Taming Rates' },
    { id: 'breeding_rates', label: 'Breeding Rates' },
    { id: 'transfer_settings', label: 'Transfer Settings' },
    { id: 'cluster_settings', label: 'Cluster Settings' },
    { id: 'mods', label: 'Mod List' },
    { id: 'gus', label: 'All GameUserSettings.ini' },
    { id: 'game_ini', label: 'All Game.ini' },
];

interface ClusterSyncWizardProps {
    isOpen: boolean;
    clusterId: number;
    isAse: boolean;
    nodes: ClusterNodeData[];
    onClose: () => void;
    onApplied: () => void;
}

export function ClusterSyncWizard({
    isOpen,
    clusterId,
    isAse,
    nodes,
    onClose,
    onApplied,
}: ClusterSyncWizardProps) {
    const [sourceId, setSourceId] = useState<number>(nodes[0]?.serverId ?? 0);
    const [targetIds, setTargetIds] = useState<number[]>(() => nodes.slice(1).map((n) => n.serverId));
    const [sections, setSections] = useState<string[]>(['difficulty', 'xp_rates', 'harvest_rates', 'taming_rates', 'transfer_settings']);
    const [preview, setPreview] = useState<ClusterSyncPreview | null>(null);
    const [results, setResults] = useState<ClusterSyncServerResult[] | null>(null);
    const [loading, setLoading] = useState(false);

    if (!isOpen) return null;

    const effectiveSourceId = nodes.some((n) => n.serverId === sourceId) ? sourceId : (nodes[0]?.serverId ?? 0);
    const availableTargets = nodes.filter((n) => n.serverId !== effectiveSourceId);

    const toggleItem = <T,>(arr: T[], setArr: (v: T[]) => void, item: T) => {
        setArr(arr.includes(item) ? arr.filter((x) => x !== item) : [...arr, item]);
    };

    const handlePreview = async () => {
        const cleanTargets = targetIds.filter((id) => id !== effectiveSourceId);
        if (!effectiveSourceId || cleanTargets.length === 0) {
            toast.error('Select a source server and at least one target server.');
            return;
        }
        if (sections.length === 0) {
            toast.error('Select at least one section to synchronize.');
            return;
        }
        setLoading(true);
        setResults(null);
        try {
            const res = await invoke<ClusterSyncPreview>('preview_cluster_sync', {
                clusterId,
                isAse,
                sourceServerId: effectiveSourceId,
                targetServerIds: cleanTargets,
                sections,
            });
            setPreview(res);
        } catch (err) {
            toast.error(String(err));
        } finally {
            setLoading(false);
        }
    };

    const handleApply = async () => {
        const cleanTargets = targetIds.filter((id) => id !== effectiveSourceId);
        setLoading(true);
        try {
            const res = await invoke<ClusterSyncServerResult[]>('apply_cluster_sync', {
                clusterId,
                isAse,
                sourceServerId: effectiveSourceId,
                targetServerIds: cleanTargets,
                sections,
            });
            setResults(res);
            const ok = res.filter((r) => r.success).length;
            toast.success(`Synced ${ok}/${res.length} server(s) (backups created before writes).`);
            onApplied();
        } catch (err) {
            toast.error(String(err));
        } finally {
            setLoading(false);
        }
    };

    return createPortal(
        <div className="fixed inset-0 z-[99999] bg-black/65 flex items-center justify-center p-4" onClick={onClose} role="dialog" aria-modal="true">
            <div className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-2xl bg-[var(--surface)] border border-[var(--border-hover)] shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
                <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-[var(--border)] bg-[var(--bg-deep)]">
                    <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-lg bg-cyan-500/12 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
                            <ArrowLeftRight className="w-4 h-4" />
                        </div>
                        <div>
                            <h3 className="text-sm font-semibold text-[var(--text-primary)]">Sync Settings & Mods</h3>
                            <p className="text-xs text-[var(--text-secondary)]">Unique server names, maps, ports, passwords, and directories are always preserved</p>
                        </div>
                    </div>
                    <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer">
                        <X className="w-4 h-4" />
                    </button>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4 custom-scrollbar text-xs">
                    {nodes.length < 2 ? (
                        <div className="py-10 text-center text-[var(--text-muted)]">
                            Add at least 2 servers to this cluster to synchronize settings.
                        </div>
                    ) : (
                        <>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <label className="text-[var(--text-secondary)] font-medium block">Source Server</label>
                                    <select
                                        value={effectiveSourceId}
                                        onChange={(e) => {
                                            const next = Number(e.target.value);
                                            setSourceId(next);
                                            setTargetIds((prev) => prev.filter((id) => id !== next));
                                            setPreview(null);
                                        }}
                                        className="w-full h-9 px-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-primary)]"
                                    >
                                        {nodes.map((n) => (
                                            <option key={n.serverId} value={n.serverId}>
                                                {n.name} ({n.friendlyMapName})
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                <div className="space-y-2">
                                    <label className="text-[var(--text-secondary)] font-medium block">Target Servers</label>
                                    <div className="flex flex-wrap gap-1.5">
                                        {availableTargets.map((n) => {
                                            const checked = targetIds.includes(n.serverId);
                                            return (
                                                <button
                                                    key={n.serverId}
                                                    type="button"
                                                    onClick={() => toggleItem(targetIds, setTargetIds, n.serverId)}
                                                    className={cn(
                                                        'h-8 px-2.5 rounded-lg border cursor-pointer transition-colors',
                                                        checked
                                                            ? 'bg-cyan-500/15 border-cyan-500/35 text-cyan-300'
                                                            : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)]'
                                                    )}
                                                >
                                                    {n.name}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>

                            <div className="space-y-2">
                                <label className="text-[var(--text-secondary)] font-medium block">Sections to Synchronize</label>
                                <div className="flex flex-wrap gap-1.5">
                                    {SYNC_SECTIONS.map((sec) => {
                                        const checked = sections.includes(sec.id);
                                        return (
                                            <button
                                                key={sec.id}
                                                type="button"
                                                onClick={() => toggleItem(sections, setSections, sec.id)}
                                                className={cn(
                                                    'h-7 px-2.5 rounded-md border cursor-pointer transition-colors',
                                                    checked
                                                        ? 'bg-sky-500/15 border-sky-500/35 text-sky-300'
                                                        : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-muted)]'
                                                )}
                                            >
                                                {sec.label}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            <div className="flex items-center gap-2 p-3 rounded-lg bg-emerald-500/8 border border-emerald-500/25 text-emerald-300">
                                <ShieldCheck className="w-4 h-4 shrink-0" />
                                <span>Passwords are redacted and never synced. Timestamped `.bak` backups are created before writing any target file.</span>
                            </div>

                            {preview && (
                                <div className="space-y-3">
                                    <h4 className="font-semibold text-[var(--text-primary)]">Before & After Preview</h4>
                                    {preview.targets.map((tgt) => (
                                        <div key={tgt.serverId} className="rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] overflow-hidden">
                                            <div className="px-3 py-2 border-b border-[var(--border)] flex items-center justify-between">
                                                <span className="font-medium text-[var(--text-primary)]">{tgt.serverName}</span>
                                                <span className="font-mono text-[var(--text-muted)]">{tgt.diffs.length} INI change(s){tgt.modChanges ? ' + mod list update' : ''}</span>
                                            </div>
                                            {tgt.diffs.length === 0 && !tgt.modChanges ? (
                                                <div className="px-3 py-2.5 text-[var(--text-muted)]">Already in sync.</div>
                                            ) : (
                                                <div className="max-h-40 overflow-y-auto divide-y divide-[var(--border)] font-mono text-[11px] custom-scrollbar">
                                                    {tgt.diffs.slice(0, 60).map((d, i) => (
                                                        <div key={i} className="px-3 py-1.5 flex items-center gap-2">
                                                            <span className="text-[var(--text-muted)] shrink-0">{d.file}</span>
                                                            <span className="text-[var(--text-primary)] truncate">{d.key}</span>
                                                            <span className="text-rose-400/80 ml-auto truncate max-w-[140px]">{d.targetValue ?? '(unset)'}</span>
                                                            <span className="text-[var(--text-muted)]">→</span>
                                                            <span className="text-emerald-400 truncate max-w-[140px]">{d.sourceValue}</span>
                                                        </div>
                                                    ))}
                                                    {tgt.modChanges && (
                                                        <div className="px-3 py-1.5 text-cyan-300">
                                                            Mods: {tgt.modChanges[0].length} → {tgt.modChanges[1].length} mod(s)
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            )}

                            {results && (
                                <div className="space-y-1.5">
                                    <h4 className="font-semibold text-[var(--text-primary)]">Sync Report</h4>
                                    {results.map((r) => (
                                        <div key={r.serverId} className={cn('px-3 py-2 rounded-lg border flex items-center justify-between', r.success ? 'border-emerald-500/25 bg-emerald-500/8 text-emerald-300' : 'border-rose-500/25 bg-rose-500/8 text-rose-300')}>
                                            <span className="flex items-center gap-2">
                                                {r.success ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                                                <span>{r.serverName}</span>
                                            </span>
                                            <span className="font-mono">{r.success ? `${r.changesApplied} applied${r.backupCreated ? ' (backup saved)' : ''}` : r.error}</span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </>
                    )}
                </div>

                <div className="shrink-0 flex items-center justify-end gap-2 px-5 py-3.5 border-t border-[var(--border)] bg-[var(--bg-deep)]">
                    <button type="button" onClick={onClose} className="h-8 px-3 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs text-[var(--text-secondary)] cursor-pointer">
                        Close
                    </button>
                    <button type="button" onClick={handlePreview} disabled={loading || nodes.length < 2} className="h-8 px-3 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 text-xs text-sky-300 font-medium cursor-pointer disabled:opacity-45">
                        {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin inline mr-1" /> : null}
                        Preview Changes
                    </button>
                    {preview && (
                        <button type="button" onClick={handleApply} disabled={loading} className="h-8 px-3.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold cursor-pointer disabled:opacity-45">
                            Apply Sync
                        </button>
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
}
