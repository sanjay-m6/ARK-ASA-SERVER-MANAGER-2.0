import React from 'react';
import { Timer, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useTimedShutdownStore } from '../../stores/timedShutdownStore';

interface ServerTimedShutdownBannerProps {
    serverId: number;
    className?: string;
}

export const ServerTimedShutdownBanner: React.FC<ServerTimedShutdownBannerProps> = ({ serverId, className = '' }) => {
    const { t } = useTranslation();
    const shutdownState = useTimedShutdownStore((state) => state.activeShutdowns[serverId]);
    const cancelShutdown = useTimedShutdownStore((state) => state.cancelShutdown);

    if (!shutdownState) return null;

    const formatRemaining = (sec: number) => {
        const m = Math.floor(sec / 60);
        const s = sec % 60;
        return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    };

    return (
        <div
            className={`flex items-center justify-between gap-3 p-2.5 bg-amber-500/10 border border-amber-500/30 rounded-xl ${className}`}
            onClick={(e) => e.stopPropagation()}
        >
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
                onClick={() => cancelShutdown(serverId)}
                className="px-2.5 py-1 bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 rounded-lg text-xs font-medium flex items-center gap-1 transition-colors shrink-0 cursor-pointer"
                title={t('timedShutdown.cancelTitle', 'Cancel Timed Shutdown')}
            >
                <XCircle className="w-3.5 h-3.5 text-rose-400" strokeWidth={1.5} />
                <span>{t('timedShutdown.cancelShutdown', 'Cancel Shutdown')}</span>
            </button>
        </div>
    );
};
