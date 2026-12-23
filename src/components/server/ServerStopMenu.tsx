import { AlertTriangle, Archive, ChevronDown, Square, Timer } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import ActionDropdown from '../ui/ActionDropdown';

interface ServerStopMenuProps {
    compact?: boolean;
    direction?: 'up' | 'down';
    onStop: () => void;
    onBackupAndStop?: () => void;
    onTimed: () => void;
    onRequestForce: () => void;
}

export function ServerStopMenu({ compact, direction, onStop, onBackupAndStop, onTimed, onRequestForce }: ServerStopMenuProps) {
    const { t } = useTranslation();
    return (
        <ActionDropdown
            align={compact ? 'right' : 'left'}
            preferredDirection={direction}
            trigger={({ isOpen, open }) => (
                <button
                    type="button"
                    aria-expanded={isOpen}
                    title={t('dashboard.stopOptions', 'Stop / Shutdown Options')}
                    onClick={open}
                    className={compact
                        ? 'flex items-center justify-center w-10 h-10 rounded-full bg-rose-500/15 hover:bg-rose-500/30 text-rose-700 dark:text-rose-400 border border-rose-500/35 shadow-sm cursor-pointer'
                        : 'flex items-center gap-1.5 h-8 px-3 bg-rose-500/12 hover:bg-rose-500/20 text-rose-500 dark:text-[#e5484d] border border-rose-500/30 rounded-[8px] text-xs font-medium transition-colors cursor-pointer'}
                >
                    <Square className="w-3.5 h-3.5 fill-current" strokeWidth={1.5} />
                    {!compact && <><span>{t('common.stop', 'Stop')}</span><ChevronDown className="w-3.5 h-3.5 opacity-70" /></>}
                </button>
            )}
        >
            {({ close }) => (
                <div className="w-64 bg-[var(--surface)] border border-[var(--border-hover)] rounded-xl shadow-xl p-1.5 space-y-0.5 text-xs font-medium">
                    <div className="px-2.5 py-2 mb-1 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-700 dark:text-amber-300 flex items-start gap-2 text-[11px] font-normal leading-snug">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-500" />
                        <span>{t('serverManager.stopWarningNote', 'Graceful stop saves the world and waits for clean exit. Force Stop may risk unsaved data.')}</span>
                    </div>
                    <button
                        type="button"
                        onClick={() => { close(); onStop(); }}
                        className="w-full text-left px-2.5 py-2 hover:bg-[var(--surface-hover)] text-[var(--text-primary)] rounded-lg flex items-center gap-2.5 cursor-pointer"
                    >
                        <Square className="w-4 h-4 shrink-0" />
                        <span className="flex flex-col min-w-0">
                            {t('timedShutdown.saveAndStop', 'Save and Stop')}
                            <span className="text-[11px] font-normal text-[var(--text-muted)]">{t('timedShutdown.saveAndStopDesc', 'SaveWorld then graceful exit')}</span>
                        </span>
                    </button>
                    {onBackupAndStop && (
                        <button
                            type="button"
                            onClick={() => { close(); onBackupAndStop(); }}
                            className="w-full text-left px-2.5 py-2 hover:bg-sky-500/10 text-[var(--text-primary)] rounded-lg flex items-center gap-2.5 cursor-pointer"
                        >
                            <Archive className="w-4 h-4 text-sky-500 shrink-0" />
                            <span className="flex flex-col min-w-0">
                                {t('serverManager.actions.backupAndStop', 'Backup & Shutdown')}
                                <span className="text-[11px] font-normal text-[var(--text-muted)]">{t('serverManager.actions.backupAndStopDesc', 'Save, shut down, then create a backup')}</span>
                            </span>
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={() => { close(); onTimed(); }}
                        className="w-full text-left px-2.5 py-2 hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] rounded-lg flex items-center gap-2.5 cursor-pointer"
                    >
                        <Timer className="w-4 h-4 text-amber-500 shrink-0" />
                        <span className="flex flex-col min-w-0">
                            {t('serverManager.actions.timedShutdown', 'Timed Shutdown')}
                            <span className="text-[11px] font-normal text-[var(--text-muted)]">{t('serverManager.actions.timedShutdownDesc', 'Countdown with broadcasts')}</span>
                        </span>
                    </button>
                    <div className="border-t border-[var(--border)] pt-1">
                        <button
                            type="button"
                            onClick={() => { close(); onRequestForce(); }}
                            className="w-full text-left px-2.5 py-2 hover:bg-rose-500/10 text-rose-500 dark:text-[#e5484d] rounded-lg flex items-center gap-2.5 cursor-pointer"
                        >
                            <AlertTriangle className="w-4 h-4 shrink-0" />
                            {t('serverManager.buttons.forceStop', 'Force Stop')}
                        </button>
                    </div>
                </div>
            )}
        </ActionDropdown>
    );
}
