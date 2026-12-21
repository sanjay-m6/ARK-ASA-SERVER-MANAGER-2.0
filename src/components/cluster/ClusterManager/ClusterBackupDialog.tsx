import { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { Archive, AlertTriangle, CheckCircle2, Loader2, ShieldAlert, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { cn } from '../../../utils/helpers';
import type {
    ClusterBackupSummary,
    ClusterNodeData,
    ClusterRestorePreview,
} from './types/cluster';
import { formatBytes } from './utils/clusterStatus';

interface ClusterBackupDialogProps {
    isOpen: boolean;
    clusterId: number;
    clusterName: string;
    isAse: boolean;
    nodes: ClusterNodeData[];
    onClose: () => void;
    onDone: (msg: string) => void;
}

export function ClusterBackupDialog({
    isOpen,
    clusterId,
    clusterName,
    isAse,
    nodes,
    onClose,
    onDone,
}: ClusterBackupDialogProps) {
    const [selectedIds, setSelectedIds] = useState<number[]>(() => nodes.map((n) => n.serverId));
    const [includeSaves, setIncludeSaves] = useState(true);
    const [includeProfiles, setIncludeProfiles] = useState(true);
    const [includeTribes, setIncludeTribes] = useState(true);
    const [includeConfigs, setIncludeConfigs] = useState(true);
    const [includeMods, setIncludeMods] = useState(false);
    const [includeSharedCluster, setIncludeSharedCluster] = useState(true);
    const [label, setLabel] = useState('');
    const [busy, setBusy] = useState(false);
    const [backups, setBackups] = useState<ClusterBackupSummary[]>([]);
    const [restorePreview, setRestorePreview] = useState<ClusterRestorePreview | null>(null);
    const [restoreShared, setRestoreShared] = useState(false);

    const refreshBackups = useCallback(async () => {
        try {
            const list = await invoke<ClusterBackupSummary[]>('list_cluster_backups', {
                clusterId,
                isAse,
            });
            setBackups(list);
        } catch {
            setBackups([]);
        }
    }, [clusterId, isAse]);

    useEffect(() => {
        if (isOpen) {
            setSelectedIds(nodes.map((n) => n.serverId));
            setRestorePreview(null);
            refreshBackups();
        }
    }, [isOpen, nodes, refreshBackups]);

    if (!isOpen) return null;

    const handleCreate = async () => {
        setBusy(true);
        try {
            const summary = await invoke<ClusterBackupSummary>('create_cluster_backup', {
                req: {
                    clusterId,
                    isAse,
                    serverIds: selectedIds,
                    includeSaves,
                    includeProfiles,
                    includeTribes,
                    includeConfigs,
                    includeMods,
                    includeSharedCluster,
                    label: label.trim() || null,
                },
            });
            toast.success(`Cluster backup created (${formatBytes(summary.sizeBytes)}).`);
            onDone(`Cluster backup created: ${summary.fileName}`);
            setLabel('');
            refreshBackups();
        } catch (err) {
            toast.error(String(err));
        } finally {
            setBusy(false);
        }
    };

    const handlePreviewRestore = async (filePath: string) => {
        setBusy(true);
        try {
            const preview = await invoke<ClusterRestorePreview>('preview_cluster_backup_restore', {
                backupPath: filePath,
                clusterId,
                isAse,
            });
            setRestorePreview(preview);
            setRestoreShared(false);
        } catch (err) {
            toast.error(String(err));
        } finally {
            setBusy(false);
        }
    };

    const handleConfirmRestore = async () => {
        if (!restorePreview || !restorePreview.validArchive) return;
        setBusy(true);
        try {
            const count = await invoke<number>('restore_cluster_backup', {
                backupPath: restorePreview.filePath,
                clusterId,
                isAse,
                restoreServerIds: selectedIds,
                restoreSharedCluster: restoreShared,
            });
            toast.success(`Restored ${count} file(s).`);
            onDone(`Restored ${count} file(s) from backup.`);
            setRestorePreview(null);
        } catch (err) {
            toast.error(String(err));
        } finally {
            setBusy(false);
        }
    };

    return createPortal(
        <div className="fixed inset-0 z-[99999] bg-black/65 flex items-center justify-center p-4" onClick={onClose} role="dialog" aria-modal="true">
            <div className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-2xl bg-[var(--surface)] border border-[var(--border-hover)] shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
                <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-[var(--border)] bg-[var(--bg-deep)]">
                    <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-lg bg-emerald-500/12 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                            <Archive className="w-4 h-4" />
                        </div>
                        <div>
                            <h3 className="text-sm font-semibold text-[var(--text-primary)]">Cluster Backup & Selective Restore</h3>
                            <p className="text-xs text-[var(--text-secondary)]">{clusterName} · Shared cluster data is archived once (no duplicates)</p>
                        </div>
                    </div>
                    <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer">
                        <X className="w-4 h-4" />
                    </button>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5 text-xs custom-scrollbar">
                    {/* Create Backup */}
                    <div className="rounded-xl p-4 bg-[var(--bg-deep)] border border-[var(--border)] space-y-3">
                        <h4 className="font-semibold text-[var(--text-primary)]">Create New Cluster Backup</h4>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                            <Toggle label="World saves" checked={includeSaves} onChange={setIncludeSaves} />
                            <Toggle label="Player profiles" checked={includeProfiles} onChange={setIncludeProfiles} />
                            <Toggle label="Tribe files" checked={includeTribes} onChange={setIncludeTribes} />
                            <Toggle label="Server configs" checked={includeConfigs} onChange={setIncludeConfigs} />
                            <Toggle label="Mod files (large)" checked={includeMods} onChange={setIncludeMods} />
                            <Toggle label="Include Shared Cluster Data" checked={includeSharedCluster} onChange={setIncludeSharedCluster} accent />
                        </div>

                        <div className="flex flex-wrap gap-1.5 pt-1">
                            {nodes.map((n) => {
                                const on = selectedIds.includes(n.serverId);
                                return (
                                    <button
                                        key={n.serverId}
                                        type="button"
                                        onClick={() => setSelectedIds((p) => on ? p.filter((x) => x !== n.serverId) : [...p, n.serverId])}
                                        className={cn('h-7 px-2.5 rounded-md border cursor-pointer', on ? 'bg-sky-500/15 border-sky-500/35 text-sky-300' : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)]')}
                                    >
                                        {n.name}
                                    </button>
                                );
                            })}
                        </div>

                        <div className="flex gap-2">
                            <input
                                type="text"
                                value={label}
                                onChange={(e) => setLabel(e.target.value)}
                                placeholder="Optional label (e.g., pre-wipe)"
                                className="flex-1 h-8 px-3 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-[var(--text-primary)]"
                            />
                            <button
                                type="button"
                                onClick={handleCreate}
                                disabled={busy}
                                className="h-8 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold cursor-pointer disabled:opacity-50"
                            >
                                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin inline mr-1" /> : null}
                                Backup Now
                            </button>
                        </div>
                    </div>

                    {/* Restore Preview */}
                    {restorePreview && (
                        <div className={cn('rounded-xl p-4 border space-y-2.5', restorePreview.validArchive ? 'border-amber-500/35 bg-amber-500/8' : 'border-rose-500/35 bg-rose-500/8')}>
                            <div className="flex items-center justify-between">
                                <span className="font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                    {restorePreview.validArchive ? <AlertTriangle className="w-4 h-4 text-amber-400" /> : <ShieldAlert className="w-4 h-4 text-rose-400" />}
                                    <span>Selective Restore Preview</span>
                                </span>
                                <button type="button" onClick={() => setRestorePreview(null)} className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer">
                                    Dismiss
                                </button>
                            </div>
                            {!restorePreview.validArchive ? (
                                <p className="text-rose-300">{restorePreview.error}</p>
                            ) : (
                                <>
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px] text-[var(--text-secondary)]">
                                        <div>Files: {restorePreview.fileCount}</div>
                                        <div>Shared data: {restorePreview.sharedDataImpact ? 'Yes' : 'No'}</div>
                                        <div className="col-span-2 truncate">Archive: {restorePreview.filePath.split(/[\\/]/).pop()}</div>
                                    </div>
                                    {restorePreview.serversRequiringStop.length > 0 && (
                                        <div className="p-2.5 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-200">
                                            Running servers must be stopped before restore: {restorePreview.serversRequiringStop.join(', ')}
                                        </div>
                                    )}
                                    {restorePreview.sharedDataImpact && (
                                        <label className="flex items-center gap-2 text-amber-200 cursor-pointer">
                                            <input type="checkbox" checked={restoreShared} onChange={(e) => setRestoreShared(e.target.checked)} />
                                            <span>Overwrite current shared cluster transfer directory</span>
                                        </label>
                                    )}
                                    <button
                                        type="button"
                                        onClick={handleConfirmRestore}
                                        disabled={busy || restorePreview.serversRequiringStop.length > 0}
                                        className="h-8 px-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold cursor-pointer disabled:opacity-45"
                                    >
                                        Confirm Restore
                                    </button>
                                </>
                            )}
                        </div>
                    )}

                    {/* Existing Cluster Backups */}
                    <div className="space-y-2">
                        <h4 className="font-semibold text-[var(--text-primary)]">Saved Cluster Archives ({backups.length})</h4>
                        {backups.length === 0 ? (
                            <div className="p-6 rounded-xl bg-[var(--bg-deep)] border border-[var(--border)] text-center text-[var(--text-muted)]">
                                No cluster backups yet.
                            </div>
                        ) : (
                            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] divide-y divide-[var(--border)]">
                                {backups.map((b) => (
                                    <div key={b.filePath} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                                        <div className="min-w-0">
                                            <div className="font-medium text-[var(--text-primary)] truncate flex items-center gap-2">
                                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                                <span>{b.manifest.label || b.fileName}</span>
                                            </div>
                                            <div className="text-[11px] font-mono text-[var(--text-muted)]">
                                                {new Date(b.createdAt).toLocaleString()} · {formatBytes(b.sizeBytes)} · {b.manifest.totalFiles} files
                                                {b.manifest.includeSharedCluster ? ` · shared(${b.manifest.sharedFileCount})` : ''}
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => handlePreviewRestore(b.filePath)}
                                            disabled={busy}
                                            className="h-7 px-2.5 rounded-md bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-primary)] shrink-0 cursor-pointer"
                                        >
                                            Preview Restore
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
}

function Toggle({ label, checked, onChange, accent }: { label: string; checked: boolean; onChange: (v: boolean) => void; accent?: boolean }) {
    return (
        <label className={cn('flex items-center gap-2 px-2.5 py-2 rounded-lg border cursor-pointer', checked ? (accent ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-300' : 'bg-sky-500/10 border-sky-500/30 text-[var(--text-primary)]') : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-secondary)]')}>
            <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
            <span className="truncate">{label}</span>
        </label>
    );
}
