import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { exit } from '@tauri-apps/plugin-process';
import { AlertTriangle, X, Minimize2, LogOut, CheckSquare, Square } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useServerStore } from '../../stores/serverStore';
import { useAseServerStore } from '../../ase/stores/aseServerStore';

interface CloseAppModalProps {
    isOpen: boolean;
    onClose: () => void;
}

export default function CloseAppModal({ isOpen, onClose }: CloseAppModalProps) {
    const { t } = useTranslation();
    const { servers } = useServerStore();
    const aseServers = useAseServerStore((state) => state.servers);
    const runningServers = 
        servers.filter((s) => s.status === 'running' || s.status === 'online').length +
        aseServers.filter((s) => s.status === 'running' || s.status === 'online').length;

    const [selectedAction, setSelectedAction] = useState<'tray' | 'exit'>(
        runningServers > 0 ? 'tray' : 'exit'
    );
    const [rememberChoice, setRememberChoice] = useState(false);

    useEffect(() => {
        if (isOpen) {
            setSelectedAction(runningServers > 0 ? 'tray' : 'exit');
            setRememberChoice(false);
        }
    }, [isOpen, runningServers]);

    if (!isOpen) return null;

    const handleConfirm = async () => {
        if (rememberChoice) {
            localStorage.setItem('rememberCloseAction', 'true');
            localStorage.setItem('closeActionPreference', selectedAction);
        }

        const appWindow = getCurrentWindow();

        if (selectedAction === 'tray') {
            onClose();
            try {
                await appWindow.hide();
            } catch (err) {
                console.error("Failed to hide window to tray:", err);
                await appWindow.minimize();
            }
        } else {
            onClose();
            try {
                await exit(0);
            } catch (err) {
                console.error("Failed to exit application via process exit:", err);
                try {
                    await appWindow.destroy();
                } catch (destroyErr) {
                    console.warn('Failed to destroy window on close fallback:', destroyErr);
                    try {
                        await appWindow.close();
                    } catch (closeErr) {
                        console.warn('Fallback window close failed:', closeErr);
                    }
                }
            }
        }
    };

    return (
        <AnimatePresence>
            <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/75 p-4">
                <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 8 }}
                    className="relative w-full max-w-md bg-[var(--surface)] border border-[var(--border)] rounded-2xl shadow-2xl overflow-hidden p-6"
                >
                    {/* Top Close X button */}
                    <button
                        onClick={onClose}
                        aria-label={t('common.close', 'Close')}
                        className="absolute top-4 right-4 p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-lg hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                    >
                        <X className="w-5 h-5" />
                    </button>

                    {/* Header Icon & Title */}
                    <div className="flex items-center gap-3 mb-4">
                        <div className="w-11 h-11 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-center text-amber-400 shrink-0">
                            <AlertTriangle className="w-5 h-5" strokeWidth={1.5} />
                        </div>
                        <div>
                            <h3 className="text-lg font-semibold text-[var(--text-primary)]">{t('closeApp.title', 'Close Application?')}</h3>
                            <p className="text-xs text-[var(--text-secondary)]">{t('closeApp.subtitle', 'Choose how you want to handle closing the application')}</p>
                        </div>
                    </div>

                    {/* Active Servers Warning Alert */}
                    {runningServers > 0 && (
                        <div className="mb-4 p-3.5 bg-amber-500/10 border border-amber-500/25 rounded-xl flex items-start gap-3">
                            <AlertTriangle className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" strokeWidth={1.5} />
                            <div className="text-xs text-[var(--text-secondary)]">
                                <p className="font-semibold text-amber-300 tabular-nums">
                                    {runningServers > 1 
                                        ? t('closeApp.warningServersRunning_plural', `Warning: ${runningServers} Active Servers Running`, { count: runningServers })
                                        : t('closeApp.warningServersRunning', `Warning: ${runningServers} Active Server Running`, { count: runningServers })}
                                </p>
                                <p className="text-[var(--text-secondary)] mt-0.5">{t('closeApp.warningServersDesc', 'Completely exiting will stop background cross-chat relays and RCON monitoring.')}</p>
                            </div>
                        </div>
                    )}

                    {/* Action Selection */}
                    <div className="space-y-3 my-4">
                        {/* Option 1: Tray */}
                        <button
                            type="button"
                            onClick={() => setSelectedAction('tray')}
                            className={`w-full p-3.5 rounded-xl border text-left transition-colors flex items-center justify-between cursor-pointer ${
                                selectedAction === 'tray'
                                    ? 'bg-sky-500/10 border-sky-500/50 text-[var(--text-primary)]'
                                    : 'bg-[var(--bg-primary)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]'
                            }`}
                        >
                            <div className="flex items-center gap-3">
                                <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${selectedAction === 'tray' ? 'bg-sky-600 text-white' : 'bg-[var(--surface-hover)] text-[var(--text-muted)]'}`}>
                                    <Minimize2 className="w-4 h-4" strokeWidth={1.5} />
                                </div>
                                <div>
                                    <span className="font-medium text-sm block text-[var(--text-primary)]">{t('closeApp.minimizeToTray', 'Minimize to System Tray')}</span>
                                    <span className="text-xs text-[var(--text-secondary)]">{t('closeApp.minimizeToTrayDesc', 'Keeps game servers & cross-chat running silently in background')}</span>
                                </div>
                            </div>
                            <div className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${selectedAction === 'tray' ? 'border-sky-400 bg-sky-500' : 'border-[var(--border)]'}`}>
                                {selectedAction === 'tray' && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                            </div>
                        </button>

                        {/* Option 2: Exit */}
                        <button
                            type="button"
                            onClick={() => setSelectedAction('exit')}
                            className={`w-full p-3.5 rounded-xl border text-left transition-colors flex items-center justify-between cursor-pointer ${
                                selectedAction === 'exit'
                                    ? 'bg-rose-500/10 border-rose-500/50 text-[var(--text-primary)]'
                                    : 'bg-[var(--bg-primary)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]'
                            }`}
                        >
                            <div className="flex items-center gap-3">
                                <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${selectedAction === 'exit' ? 'bg-rose-600 text-white' : 'bg-[var(--surface-hover)] text-[var(--text-muted)]'}`}>
                                    <LogOut className="w-4 h-4" strokeWidth={1.5} />
                                </div>
                                <div>
                                    <span className="font-medium text-sm block text-[var(--text-primary)]">{t('closeApp.exitApp', 'Exit Application Completely')}</span>
                                    <span className="text-xs text-[var(--text-secondary)]">{t('closeApp.exitAppDesc', 'Shut down all application processes and exit')}</span>
                                </div>
                            </div>
                            <div className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${selectedAction === 'exit' ? 'border-rose-400 bg-rose-500' : 'border-[var(--border)]'}`}>
                                {selectedAction === 'exit' && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                            </div>
                        </button>
                    </div>

                    {/* Don't ask again Checkbox */}
                    <label className="flex items-center gap-2.5 my-4 cursor-pointer select-none group">
                        <button
                            type="button"
                            onClick={() => setRememberChoice(!rememberChoice)}
                            className="text-sky-400 focus:outline-none cursor-pointer"
                        >
                            {rememberChoice ? (
                                <CheckSquare className="w-5 h-5 text-sky-400" strokeWidth={1.5} />
                            ) : (
                                <Square className="w-5 h-5 text-[var(--text-muted)] group-hover:text-[var(--text-secondary)] transition-colors" strokeWidth={1.5} />
                            )}
                        </button>
                        <span className="text-xs text-[var(--text-secondary)] font-medium group-hover:text-[var(--text-primary)] transition-colors">
                            {t('closeApp.rememberChoice', "Remember this choice (Don't ask me again)")}
                        </span>
                    </label>

                    {/* Dialog Action Buttons */}
                    <div className="flex items-center justify-end gap-2.5 mt-6 pt-4 border-t border-[var(--border)]">
                        <button
                            onClick={onClose}
                            className="px-4 py-2 bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg text-sm font-medium transition-colors cursor-pointer"
                        >
                            {t('common.cancel', 'Cancel')}
                        </button>
                        <button
                            onClick={handleConfirm}
                            className="px-5 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-sm font-semibold transition-colors cursor-pointer"
                        >
                            {t('closeApp.confirm', 'Confirm Action')}
                        </button>
                    </div>
                </motion.div>
            </div>
        </AnimatePresence>
    );
}
