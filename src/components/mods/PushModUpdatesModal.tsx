import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
    X,
    Upload,
    Shield,
    RefreshCw,
    AlertTriangle,
    CheckCircle2,
    Terminal,
    Trash2,
    Square,
    CheckSquare
} from 'lucide-react';
import { cn } from '../../utils/helpers';
import { pushModUpdates, type ModUpdateInfo, type PushModUpdatesResult } from '../../utils/tauri';
import toast from 'react-hot-toast';

interface PushModUpdatesModalProps {
    isOpen: boolean;
    serverId: number;
    serverName: string;
    isServerRunning: boolean;
    modsToUpdate: ModUpdateInfo[];
    onClose: () => void;
    onSuccess: (result: PushModUpdatesResult) => void;
}

export default function PushModUpdatesModal({
    isOpen,
    serverId,
    serverName,
    isServerRunning,
    modsToUpdate,
    onClose,
    onSuccess,
}: PushModUpdatesModalProps) {
    const { t } = useTranslation();

    const [selectedModIds, setSelectedModIds] = useState<Set<string>>(() => {
        return new Set(modsToUpdate.map(m => m.modId));
    });

    const [restartServer, setRestartServer] = useState(isServerRunning);
    const [warningMinutes, setWarningMinutes] = useState<number>(1);
    const [isPushing, setIsPushing] = useState(false);
    const [pushStep, setPushStep] = useState<string>('');

    React.useEffect(() => {
        if (isOpen) {
            setSelectedModIds(new Set(modsToUpdate.map(m => m.modId)));
            setRestartServer(isServerRunning);
            setIsPushing(false);
            setPushStep('');
        }
    }, [isOpen, modsToUpdate, isServerRunning]);

    if (!isOpen) return null;

    const handleToggleMod = (modId: string) => {
        const next = new Set(selectedModIds);
        if (next.has(modId)) {
            next.delete(modId);
        } else {
            next.add(modId);
        }
        setSelectedModIds(next);
    };

    const handleToggleAll = () => {
        if (selectedModIds.size === modsToUpdate.length) {
            setSelectedModIds(new Set());
        } else {
            setSelectedModIds(new Set(modsToUpdate.map(m => m.modId)));
        }
    };

    const formatDate = (isoStr?: string) => {
        if (!isoStr) return t('pushModUpdates.unknown', 'Unknown');
        try {
            const d = new Date(isoStr);
            return d.toLocaleDateString(undefined, {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit'
            });
        } catch {
            return isoStr;
        }
    };

    const handleExecutePush = async () => {
        if (selectedModIds.size === 0) {
            toast.error(t('modManager.selectAtLeastOneMod', 'Please select at least one mod to update.'));
            return;
        }

        setIsPushing(true);
        setPushStep(t('modManager.pushStepBackup', 'Creating rollback backups & clearing stale cache...'));

        try {
            if (isServerRunning && restartServer && warningMinutes > 0) {
                setPushStep(
                    t('modManager.pushStepWarning', 'Broadcasting in-game warnings & countdown ({{mins}}m)...', { mins: warningMinutes })
                );
            }

            const targetIds = Array.from(selectedModIds);
            const result = await pushModUpdates(
                serverId,
                targetIds,
                restartServer,
                warningMinutes
            );

            if (result.success) {
                toast.success(result.message, { duration: 5000 });
                onSuccess(result);
                onClose();
            } else {
                toast.error(result.message || t('modManager.updateFailed', 'Failed to push mod updates'));
            }
        } catch (err: unknown) {
            console.error('Failed to push mod updates:', err);
            const errorMsg = typeof err === 'string' ? err : (err as Error)?.message || t('pushModUpdates.pushFailed', 'Failed to push updates');
            toast.error(errorMsg);
        } finally {
            setIsPushing(false);
            setPushStep('');
        }
    };

    return createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75">
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh]">
                {/* Header */}
                <div className="p-5 border-b border-[var(--border)] flex items-center justify-between bg-[var(--bg-deep)]">
                    <div className="flex items-center gap-3">
                        <div className="p-2.5 bg-emerald-500/10 border border-emerald-500/25 rounded-xl text-emerald-400">
                            <Upload className="w-5 h-5" strokeWidth={1.5} />
                        </div>
                        <div>
                            <div className="flex items-center gap-2">
                                <h3 className="text-lg font-semibold text-[var(--text-primary)]">
                                    {t('modManager.pushUpdatesTitle', 'Push Mod Updates')}
                                </h3>
                                <span className={cn(
                                    "px-2 py-0.5 rounded-full text-xs font-medium border flex items-center gap-1.5",
                                    isServerRunning
                                        ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/25"
                                        : "bg-[var(--surface-hover)] text-[var(--text-secondary)] border-[var(--border)]"
                                )}>
                                    <span className={cn(
                                        "w-1.5 h-1.5 rounded-full",
                                        isServerRunning ? "bg-emerald-400" : "bg-[var(--text-muted)]"
                                    )} />
                                    {isServerRunning ? t('common.serverRunning', 'Server Online') : t('common.serverOffline', 'Server Offline')}
                                </span>
                            </div>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5 tabular-nums">
                                {serverName} &bull; {t('pushModUpdates.selectedOf', { selected: selectedModIds.size, total: modsToUpdate.length, defaultValue: `${selectedModIds.size} of ${modsToUpdate.length} mod(s) selected` })}
                            </p>
                        </div>
                    </div>

                    <button
                        onClick={onClose}
                        disabled={isPushing}
                        aria-label={t('common.close', 'Close')}
                        className="p-2 hover:bg-[var(--surface-hover)] rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors disabled:opacity-40 cursor-pointer"
                    >
                        <X className="w-5 h-5" strokeWidth={1.5} />
                    </button>
                </div>

                {/* Body Content */}
                <div className="p-5 space-y-5 overflow-y-auto flex-1 custom-scrollbar">
                    {/* Protection Highlight Banner */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-start gap-3">
                            <Shield className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" strokeWidth={1.5} />
                            <div className="text-xs">
                                <span className="font-semibold text-emerald-300 block mb-0.5">{t('pushModUpdates.rollbackTitle', 'Rollback Protection')}</span>
                                <span className="text-[var(--text-secondary)] leading-relaxed">
                                    {t('pushModUpdates.rollbackDescA', 'Current files will be backed up into')} <code className="text-emerald-400 font-mono">ModBackups/</code> {t('pushModUpdates.rollbackDescB', 'before updating.')}
                                </span>
                            </div>
                        </div>

                        <div className="p-3.5 rounded-xl bg-sky-500/10 border border-sky-500/25 flex items-start gap-3">
                            <Trash2 className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" strokeWidth={1.5} />
                            <div className="text-xs">
                                <span className="font-semibold text-sky-300 block mb-0.5">{t('pushModUpdates.purgeTitle', 'Fresh Pak Purge')}</span>
                                <span className="text-[var(--text-secondary)] leading-relaxed">
                                    {t('pushModUpdates.purgeDescA', 'Clears stale mod cache in')} <code className="text-sky-400 font-mono">ShooterGame/Mods/</code> {t('pushModUpdates.purgeDescB', 'to prevent crash-on-boot.')}
                                </span>
                            </div>
                        </div>
                    </div>

                    {/* Mod Selection List */}
                    <div className="space-y-2">
                        <div className="flex items-center justify-between">
                            <label className="text-xs font-medium text-[var(--text-secondary)] tabular-nums">
                                {t('pushModUpdates.modsToUpdate', 'Mods to Update')} ({selectedModIds.size}/{modsToUpdate.length})
                            </label>
                            <button
                                type="button"
                                onClick={handleToggleAll}
                                className="text-xs font-medium text-sky-400 hover:text-sky-300 transition-colors flex items-center gap-1 cursor-pointer"
                            >
                                {selectedModIds.size === modsToUpdate.length ? (
                                    <>
                                        <Square className="w-3.5 h-3.5" />
                                        <span>{t('common.deselectAll', 'Deselect All')}</span>
                                    </>
                                ) : (
                                    <>
                                        <CheckSquare className="w-3.5 h-3.5" />
                                        <span>{t('common.selectAll', 'Select All')}</span>
                                    </>
                                )}
                            </button>
                        </div>

                        <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                            {modsToUpdate.map((mod) => {
                                const isSelected = selectedModIds.has(mod.modId);
                                return (
                                    <div
                                        key={mod.modId}
                                        onClick={() => handleToggleMod(mod.modId)}
                                        className={cn(
                                            "p-3 rounded-xl border transition-colors flex items-center justify-between gap-3 cursor-pointer",
                                            isSelected
                                                ? "bg-[var(--bg-primary)] border-emerald-500/40"
                                                : "bg-[var(--bg-primary)]/50 border-[var(--border)] opacity-60 hover:opacity-100"
                                        )}
                                    >
                                        <div className="flex items-center gap-3 min-w-0">
                                            <div className="text-emerald-400 shrink-0">
                                                {isSelected ? (
                                                    <CheckSquare className="w-4 h-4 text-emerald-400" />
                                                ) : (
                                                    <Square className="w-4 h-4 text-[var(--text-muted)]" />
                                                )}
                                            </div>

                                            {mod.thumbnailUrl ? (
                                                <img
                                                    src={mod.thumbnailUrl}
                                                    alt={mod.name}
                                                    className="w-9 h-9 rounded-lg object-cover border border-[var(--border)] shrink-0"
                                                />
                                            ) : (
                                                <div className="w-9 h-9 rounded-lg bg-[var(--surface-hover)] flex items-center justify-center text-[var(--text-muted)] shrink-0 border border-[var(--border)]">
                                                    <Terminal className="w-4 h-4" strokeWidth={1.5} />
                                                </div>
                                            )}

                                            <div className="min-w-0">
                                                <div className="flex items-center gap-2">
                                                    <span className="font-semibold text-[var(--text-primary)] text-sm truncate">{mod.name}</span>
                                                    <span className="px-1.5 py-0.5 rounded bg-[var(--bg-deep)] text-[var(--text-secondary)] font-mono tabular-nums text-[11px] border border-[var(--border)]">
                                                        #{mod.modId}
                                                    </span>
                                                </div>
                                                <div className="text-xs text-[var(--text-secondary)] flex items-center gap-2 mt-0.5">
                                                    {mod.latestVersion && (
                                                        <span className="text-emerald-400 font-medium truncate tabular-nums">
                                                            {mod.latestVersion}
                                                        </span>
                                                    )}
                                                    {mod.latestUpdatedAt && (
                                                        <span>{t('pushModUpdates.updatedAt', { date: formatDate(mod.latestUpdatedAt), defaultValue: `Updated: ${formatDate(mod.latestUpdatedAt)}` })}</span>
                                                    )}
                                                </div>
                                            </div>
                                        </div>

                                        <span className="px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/25 text-xs font-medium shrink-0">
                                            {t('pushModUpdates.updateAvailable', 'Update Available')}
                                        </span>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    {/* Server Running Restart Workflow */}
                    {isServerRunning ? (
                        <div className="p-4 rounded-xl bg-[var(--bg-primary)] border border-[var(--border)] space-y-3">
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                    <RefreshCw className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                                    <span className="text-sm font-semibold text-[var(--text-primary)]">{t('pushModUpdates.restartToApply', 'Restart Server to Apply Immediately')}</span>
                                </div>
                                <input
                                    type="checkbox"
                                    id="restartToggle"
                                    checked={restartServer}
                                    onChange={(e) => setRestartServer(e.target.checked)}
                                    className="w-4 h-4 rounded accent-sky-500 cursor-pointer"
                                />
                            </div>

                            {restartServer ? (
                                <div className="space-y-3 pt-2 border-t border-[var(--border)] text-xs text-[var(--text-secondary)]">
                                    <p className="leading-relaxed">
                                        {t('pushModUpdates.restartDescA', 'The manager will send in-game warning broadcasts via RCON, safely save the world')} (<code className="text-emerald-400 font-mono">saveworld</code>), {t('pushModUpdates.restartDescB', 'gracefully stop, clear cache, and reboot.')}
                                    </p>

                                    <div className="flex items-center gap-3 flex-wrap">
                                        <span className="text-[var(--text-secondary)] font-medium">{t('pushModUpdates.countdownLabel', 'In-Game Warning Countdown')}</span>
                                        <div className="flex items-center gap-1.5">
                                            {[0, 1, 3, 5].map((mins) => (
                                                <button
                                                    key={mins}
                                                    type="button"
                                                    onClick={() => setWarningMinutes(mins)}
                                                    className={cn(
                                                        "px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer tabular-nums",
                                                        warningMinutes === mins
                                                            ? "bg-[var(--button-primary)] text-[var(--button-primary-text)] font-semibold"
                                                            : "bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)]"
                                                    )}
                                                >
                                                    {mins === 0 ? t('pushModUpdates.immediate', 'Immediate') : `${mins} min`}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            ) : (
                                <div className="pt-2 border-t border-[var(--border)] text-xs text-amber-300 flex items-center gap-2">
                                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" strokeWidth={1.5} />
                                    <span>{t('pushModUpdates.noRestart', 'Server will NOT restart now. Stale cache is wiped; updates take effect on next server boot.')}</span>
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className="p-4 rounded-xl bg-[var(--bg-primary)] border border-[var(--border)] space-y-2 text-xs text-[var(--text-secondary)]">
                            <div className="flex items-center gap-2 text-emerald-400 font-semibold text-sm">
                                <CheckCircle2 className="w-4 h-4" strokeWidth={1.5} />
                                <span>{t('pushModUpdates.offlineReady', 'Server is Offline & Ready')}</span>
                            </div>
                            <p className="leading-relaxed">
                                {t('pushModUpdates.offlineDesc', 'Pushing updates will purge outdated pak cache and update your local configurations. The server will download the latest mod files upon next startup.')}
                            </p>
                        </div>
                    )}

                    {/* In-flight step feedback */}
                    {isPushing && (
                        <div className="p-3.5 rounded-xl bg-sky-500/10 border border-sky-500/30 flex items-center gap-3 text-sky-300 text-xs">
                            <RefreshCw className="w-4 h-4 animate-spin text-sky-400 shrink-0" />
                            <span className="font-medium">{pushStep}</span>
                        </div>
                    )}
                </div>

                {/* Footer Controls */}
                <div className="p-5 border-t border-[var(--border)] bg-[var(--bg-deep)] flex items-center justify-between gap-3">
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={isPushing}
                        className="px-4 py-2 rounded-lg bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-medium text-xs transition-colors disabled:opacity-40 cursor-pointer"
                    >
                        {t('common.cancel', 'Cancel')}
                    </button>

                    <button
                        type="button"
                        onClick={handleExecutePush}
                        disabled={isPushing || selectedModIds.size === 0}
                        className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 cursor-pointer"
                    >
                        {isPushing ? (
                            <>
                                <RefreshCw className="w-4 h-4 animate-spin" />
                                <span>{t('modManager.pushingUpdates', 'Pushing Updates...')}</span>
                            </>
                        ) : (
                            <>
                                <Upload className="w-4 h-4" strokeWidth={1.5} />
                                <span className="tabular-nums">
                                    {t('modManager.pushUpdatesBtn', 'Push {{count}} Mod Update(s)', { count: selectedModIds.size })}
                                </span>
                            </>
                        )}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
}
