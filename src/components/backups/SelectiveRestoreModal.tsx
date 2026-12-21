import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { AlertTriangle, CheckCircle2, Loader2, RotateCcw, ShieldAlert, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { cn } from '../../utils/helpers';

export interface RestorePreview {
    source: string;
    destinations: [string, string, string, string];
    counts: [number, number, number, number];
    overwrites: [number, number, number, number];
    affectedProfiles: string[];
    legacy: boolean;
    token: string;
}

interface SelectiveRestoreModalProps {
    isOpen: boolean;
    onClose: () => void;
    serverId: number;
    backupId: number;
    isAse: boolean;
    onRestored: () => void;
}

const CATEGORIES = [
    { key: 'restoreSaves', label: 'World Saves (SavedArks)', desc: 'Maps, tribes, and survivor profiles', idx: 0 },
    { key: 'restoreConfigs', label: 'Configuration (Config)', desc: 'GameUserSettings.ini and Game.ini', idx: 1 },
    { key: 'restoreMods', label: 'Mods (Mods)', desc: 'Installed mod content files', idx: 2 },
    { key: 'restoreCluster', label: 'Shared Cluster Data', desc: 'Cluster transfers shared by linked servers', idx: 3 },
] as const;

type CategoryKey = (typeof CATEGORIES)[number]['key'];

export default function SelectiveRestoreModal({
    isOpen,
    onClose,
    serverId,
    backupId,
    isAse,
    onRestored,
}: SelectiveRestoreModalProps) {
    const [selection, setSelection] = useState<Record<CategoryKey, boolean>>({
        restoreSaves: true,
        restoreConfigs: true,
        restoreMods: false,
        restoreCluster: false,
    });
    const [preview, setPreview] = useState<RestorePreview | null>(null);
    const [previewError, setPreviewError] = useState<string | null>(null);
    const [isLoadingPreview, setIsLoadingPreview] = useState(false);
    const [isApplying, setIsApplying] = useState(false);

    const anySelected = Object.values(selection).some(Boolean);

    useEffect(() => {
        if (!isOpen || !anySelected) return;
        let cancelled = false;
        const timer = setTimeout(() => {
            setIsLoadingPreview(true);
            setPreviewError(null);
            invoke<RestorePreview>('preview_restore', {
                serverId,
                backupId,
                isAse,
                options: {
                    restoreSaves: selection.restoreSaves,
                    restoreConfigs: selection.restoreConfigs,
                    restoreMods: selection.restoreMods,
                    restoreCluster: selection.restoreCluster,
                    stopServerFirst: true,
                    restartAfter: false,
                },
            })
                .then((res) => {
                    if (!cancelled) setPreview(res);
                })
                .catch((err) => {
                    if (!cancelled) {
                        setPreview(null);
                        setPreviewError(typeof err === 'string' ? err : String(err));
                    }
                })
                .finally(() => {
                    if (!cancelled) setIsLoadingPreview(false);
                });
        }, 0);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [isOpen, anySelected, serverId, backupId, isAse, selection]);

    if (!isOpen) return null;

    const displayedPreview = anySelected ? preview : null;
    const displayedError = anySelected ? previewError : 'Select at least one category to restore.';
    const hasMissingSelected =
        displayedPreview !== null && CATEGORIES.some((c) => selection[c.key] && displayedPreview.counts[c.idx] === 0);

    const handleApply = async () => {
        if (!displayedPreview || hasMissingSelected || isApplying) return;
        setIsApplying(true);
        try {
            await invoke('apply_restore', {
                serverId,
                backupId,
                isAse,
                options: {
                    restoreSaves: selection.restoreSaves,
                    restoreConfigs: selection.restoreConfigs,
                    restoreMods: selection.restoreMods,
                    restoreCluster: selection.restoreCluster,
                    stopServerFirst: true,
                    restartAfter: false,
                },
                token: displayedPreview.token,
            });
            toast.success('Backup restored and verified successfully.');
            onRestored();
            onClose();
        } catch (err) {
            const msg = typeof err === 'string' ? err : String(err);
            toast.error(`Restore failed: ${msg}`);
            setPreviewError(msg);
        } finally {
            setIsApplying(false);
        }
    };

    const toggle = (key: CategoryKey) => {
        setSelection((prev) => ({ ...prev, [key]: !prev[key] }));
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
            <div className="w-full max-w-2xl rounded-xl border border-[var(--border-hover)] bg-[var(--surface)] shadow-2xl overflow-hidden">
                <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border)] bg-[var(--bg-deep)]">
                    <div className="flex items-center gap-2.5">
                        <RotateCcw className="w-4 h-4 text-emerald-400" strokeWidth={1.5} />
                        <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                            Selective Restore Preview ({isAse ? 'ASE' : 'ASA'} Backup #{backupId})
                        </h3>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={isApplying}
                        className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
                        aria-label="Close restore preview"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>

                <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
                    <div className="space-y-2">
                        <p className="text-xs font-medium text-[var(--text-secondary)]">
                            Choose which categories to restore. Unselected categories remain untouched.
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            {CATEGORIES.map((cat) => {
                                const checked = selection[cat.key];
                                const count = displayedPreview?.counts[cat.idx];
                                const overwrites = displayedPreview?.overwrites[cat.idx];
                                const empty = displayedPreview !== null && count === 0;
                                return (
                                    <label
                                        key={cat.key}
                                        className={cn(
                                            'flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors',
                                            checked
                                                ? 'border-emerald-500/50 bg-emerald-500/5'
                                                : 'border-[var(--border)] bg-[var(--bg-deep)] hover:border-[var(--border-hover)]',
                                            empty && checked && 'border-amber-500/50 bg-amber-500/5'
                                        )}
                                    >
                                        <input
                                            type="checkbox"
                                            checked={checked}
                                            disabled={isApplying}
                                            onChange={() => toggle(cat.key)}
                                            className="mt-0.5 w-4 h-4 rounded accent-emerald-500 cursor-pointer"
                                        />
                                        <div className="min-w-0 flex-1">
                                            <div className="text-xs font-medium text-[var(--text-primary)]">
                                                {cat.label}
                                            </div>
                                            <div className="text-[11px] text-[var(--text-muted)]">
                                                {cat.desc}
                                            </div>
                                            {displayedPreview && (
                                                <div className="mt-1 text-[11px] font-mono text-[var(--text-secondary)]">
                                                    {count} file(s)
                                                    {checked && overwrites !== undefined && overwrites > 0
                                                        ? ` · ${overwrites} will overwrite`
                                                        : ''}
                                                    {empty ? ' · missing in archive' : ''}
                                                </div>
                                            )}
                                        </div>
                                    </label>
                                );
                            })}
                        </div>
                    </div>

                    {isLoadingPreview && (
                        <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)] py-2">
                            <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                            <span>Inspecting archive contents and affected profiles...</span>
                        </div>
                    )}

                    {displayedError && (
                        <div className="flex items-start gap-2.5 p-3 rounded-lg border border-rose-500/40 bg-rose-500/10 text-xs text-rose-200">
                            <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                            <div className="break-words">{displayedError}</div>
                        </div>
                    )}

                    {displayedPreview && (
                        <div className="space-y-3 text-xs">
                            {displayedPreview.legacy && (
                                <div className="flex items-start gap-2.5 p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-200">
                                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                                    <div>
                                        Legacy backup without a manifest. Verify the affected paths and file counts below before proceeding.
                                    </div>
                                </div>
                            )}

                            {displayedPreview.affectedProfiles.length > 1 && (
                                <div className="flex items-start gap-2.5 p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-200">
                                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                                    <div>
                                        <span className="font-medium">Shared folder impact:</span> All listed servers must be stopped before restoring: {displayedPreview.affectedProfiles.join(', ')}
                                    </div>
                                </div>
                            )}

                            <div className="p-3 rounded-lg border border-[var(--border)] bg-[var(--bg-deep)] space-y-1.5 font-mono text-[11px] text-[var(--text-secondary)]">
                                <div className="break-all">
                                    <span className="text-[var(--text-muted)]">Source: </span>
                                    {displayedPreview.source}
                                </div>
                                {CATEGORIES.filter((c) => selection[c.key]).map((c) => (
                                    <div key={c.key} className="break-all">
                                        <span className="text-[var(--text-muted)]">{c.label}: </span>
                                        {displayedPreview.destinations[c.idx]}
                                    </div>
                                ))}
                                <div className="pt-1 text-[var(--text-muted)] flex items-center gap-1.5">
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                                    <span>A verified byte-for-byte rollback copy is created before replacing any file.</span>
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                <div className="flex items-center justify-end gap-2.5 px-5 py-3.5 border-t border-[var(--border)] bg-[var(--bg-deep)]">
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={isApplying}
                        className="px-3.5 h-9 rounded-[8px] border border-[var(--border)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        onClick={handleApply}
                        disabled={!displayedPreview || isLoadingPreview || hasMissingSelected || isApplying}
                        className="flex items-center gap-1.5 px-4 h-9 rounded-[8px] bg-[#4cc38a] hover:bg-emerald-400 text-slate-950 font-medium text-xs transition-colors cursor-pointer disabled:opacity-50"
                    >
                        {isApplying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                        <span>{isApplying ? 'Restoring...' : 'Confirm Restore'}</span>
                    </button>
                </div>
            </div>
        </div>
    );
}
