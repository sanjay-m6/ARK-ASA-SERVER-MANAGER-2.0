import React, { useEffect, useState } from 'react';
import { AlertTriangle, HardDrive, Loader2, Timer, X, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { shutdownKey, useTimedShutdownStore } from '../../stores/timedShutdownStore';
import { useServerStore } from '../../stores/serverStore';
import { useAseServerStore } from '../../ase/stores/aseServerStore';

interface ServerTimedShutdownBannerProps {
    serverId: number;
    serverType?: 'ASA' | 'ASE';
    className?: string;
}

function formatElapsed(startedAt?: number, nowMs?: number): string {
    if (!startedAt) return '0m 0s';
    const secs = Math.max(0, Math.floor(((nowMs ?? Date.now()) - startedAt) / 1000));
    const mins = Math.floor(secs / 60);
    return `${mins}m ${secs % 60}s`;
}

export const ServerTimedShutdownBanner: React.FC<ServerTimedShutdownBannerProps> = ({ serverId, serverType = 'ASA', className = '' }) => {
    const { t } = useTranslation();
    const shutdownState = useTimedShutdownStore((state) => state.activeShutdowns[shutdownKey(serverId, serverType)]);
    const cancelShutdown = useTimedShutdownStore((state) => state.cancelShutdown);
    const asaOp = useServerStore((state) => state.operationStates[serverId]);
    const aseOp = useAseServerStore((state) => state.operationStates[serverId]);
    const endAsaOp = useServerStore((state) => state.endServerOperation);
    const endAseOp = useAseServerStore((state) => state.endServerOperation);

    const op = serverType === 'ASE' ? aseOp : asaOp;
    const dismissOp = () => (serverType === 'ASE' ? endAseOp(serverId) : endAsaOp(serverId));

    const showStopping = op?.state === 'stopping';
    const showBackingUp = op?.state === 'backing_up';
    const showFailure = op?.state === 'failed' && Boolean(op.error);

    const [nowMs, setNowMs] = useState<number>(() => Date.now());
    useEffect(() => {
        if (!showBackingUp && !showStopping) return;
        const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [showBackingUp, showStopping]);

    if (!shutdownState && !showStopping && !showBackingUp && !showFailure) return null;

    const formatRemaining = (sec: number) => {
        const m = Math.floor(sec / 60);
        const s = sec % 60;
        return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    };

    return (
        <div className={`space-y-2 ${className}`} onClick={(e) => e.stopPropagation()}>
            {showStopping && (
                <div
                    role="status"
                    className="flex items-start gap-2.5 p-2.5 bg-amber-500/10 border border-amber-500/30 rounded-xl text-xs"
                >
                    <Loader2 className="w-4 h-4 text-amber-500 animate-spin shrink-0 mt-0.5" strokeWidth={1.5} />
                    <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-amber-600 dark:text-amber-300">
                                {op?.message || t('serverManager.serverStopping', 'Stopping server gracefully...')}
                            </span>
                            <span className="font-mono tabular-nums text-[11px] text-amber-600 dark:text-amber-400 shrink-0">
                                {formatElapsed(op?.startedAt, nowMs)}
                            </span>
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                            {t('serverManager.shutdownInProgressWarning', 'Do not close the application or force-stop while saving and backing up.')}
                        </div>
                    </div>
                </div>
            )}

            {showBackingUp && (
                <div
                    role="status"
                    className="p-2.5 bg-sky-500/10 border border-sky-500/30 rounded-xl text-xs space-y-2"
                >
                    <div className="flex items-start gap-2.5">
                        <HardDrive className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" strokeWidth={1.5} />
                        <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1.5 font-semibold text-sky-600 dark:text-sky-300">
                                    <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" strokeWidth={1.75} />
                                    <span>{op?.message || t('serverManager.serverStatus.backing_up', 'Backing up...')}</span>
                                </span>
                                <span className="font-mono tabular-nums text-[11px] text-sky-600 dark:text-sky-400 px-1.5 py-0.5 rounded bg-sky-500/10 border border-sky-500/20 shrink-0">
                                    {formatElapsed(op?.startedAt, nowMs)}
                                </span>
                            </div>
                            <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                                {t('serverManager.backupInProgressWarning', 'Do not close the application or start the server until the backup finishes.')}
                            </div>
                        </div>
                    </div>
                    <div className="h-1 w-full rounded-full bg-sky-500/15 overflow-hidden" aria-hidden="true">
                        <div className="h-full w-full bg-sky-500/60 animate-pulse rounded-full" />
                    </div>
                </div>
            )}

            {showFailure && (
                <div
                    role="alert"
                    className="flex items-start justify-between gap-2.5 p-2.5 bg-amber-500/10 border border-amber-500/35 rounded-xl text-xs"
                >
                    <div className="flex items-start gap-2 min-w-0">
                        <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" strokeWidth={1.5} />
                        <span className="text-amber-700 dark:text-amber-200 break-words">{op?.error}</span>
                    </div>
                    <button
                        type="button"
                        onClick={dismissOp}
                        className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] shrink-0 cursor-pointer"
                        aria-label={t('common.dismiss', 'Dismiss')}
                    >
                        <X className="w-3.5 h-3.5" />
                    </button>
                </div>
            )}

            {shutdownState && (
                <div className="flex items-center justify-between gap-3 p-2.5 bg-amber-500/10 border border-amber-500/30 rounded-xl">
                    <div className="flex items-center gap-2">
                        <Timer className="w-4 h-4 text-amber-400 shrink-0" strokeWidth={1.5} />
                        <div className="flex items-center gap-1.5 text-xs">
                            <span className="font-semibold text-amber-300">{t('timedShutdown.inProgress', 'Graceful Shutdown in Progress:')}</span>
                            <span className="font-mono font-semibold tabular-nums text-amber-400 text-sm">
                                {formatRemaining(shutdownState.remainingSeconds)}
                            </span>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={() => cancelShutdown(serverId, serverType)}
                        className="px-2.5 py-1 bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 rounded-lg text-xs font-medium flex items-center gap-1 transition-colors shrink-0 cursor-pointer"
                        title={t('timedShutdown.cancelTitle', 'Cancel Timed Shutdown')}
                    >
                        <XCircle className="w-3.5 h-3.5 text-rose-400" strokeWidth={1.5} />
                        <span>{t('timedShutdown.cancelShutdown', 'Cancel Shutdown')}</span>
                    </button>
                </div>
            )}
        </div>
    );
};
