import { X, Server, ShieldAlert, Terminal, CheckCircle2, PlayCircle } from 'lucide-react';
import { useTranslation, Trans } from 'react-i18next';

interface RconHelpModalProps {
    isOpen: boolean;
    onClose: () => void;
}

export default function RconHelpModal({ isOpen, onClose }: RconHelpModalProps) {
    const { t } = useTranslation();

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 bg-black/65 flex items-center justify-center z-50 p-4">
            <div className="bg-[var(--surface)] border border-[var(--border-hover)] rounded-2xl shadow-xl w-full max-w-2xl overflow-hidden max-h-[90vh] flex flex-col">
                {/* Header */}
                <div className="flex items-center justify-between p-5 border-b border-[var(--border)] bg-[var(--bg-deep)] shrink-0">
                    <div className="flex items-center gap-3">
                        <div className="w-9 h-9 bg-sky-500/10 rounded-[8px] border border-sky-500/25 flex items-center justify-center text-sky-600 dark:text-sky-400">
                            <Terminal className="w-4 h-4" strokeWidth={1.5} />
                        </div>
                        <div>
                            <h2 className="text-lg font-medium text-[var(--text-primary)]">{t('rconHelp.title', 'RCON Console Guide')}</h2>
                            <p className="text-xs text-[var(--text-secondary)]">{t('rconHelp.subtitle', 'Setup, connection, and troubleshooting')}</p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="p-2 hover:bg-[var(--surface-hover)] rounded-[8px] transition-colors duration-150 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                        <X className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                </div>

                {/* Content */}
                <div className="p-6 overflow-y-auto space-y-8 custom-scrollbar">

                    {/* Section 1: What is RCON */}
                    <section>
                        <h3 className="text-lg font-semibold text-[var(--text-primary)] mb-3 flex items-center gap-2">
                            <Server className="w-5 h-5 text-blue-400" />
                            {t('rconHelp.whatIs', 'What is RCON?')}
                        </h3>
                        <p className="text-[var(--text-secondary)] leading-relaxed text-sm">
                            {t('rconHelp.whatIsDesc', 'RCON (Remote Console) is a protocol that allows server administrators to remotely execute commands, chat with players, and manage the server without being in-game.')}
                        </p>
                    </section>

                    {/* Section 2: Configuration */}
                    <section>
                        <h3 className="text-lg font-semibold text-[var(--text-primary)] mb-3 flex items-center gap-2">
                            <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                            {t('rconHelp.requiredSettings', 'Required Settings')}
                        </h3>
                        <div className="space-y-4 text-sm">
                            <div className="bg-[var(--surface-hover)] p-4 rounded-xl border border-[var(--border)]">
                                <h4 className="font-medium text-[var(--text-primary)] mb-1">1. {t('rconHelp.enableRcon', 'Enable RCON')}</h4>
                                <p className="text-[var(--text-muted)] mb-2">{t('rconHelp.enableRconDesc', 'RCON must be enabled in your server configuration.')}</p>
                            </div>
                            <div className="bg-[var(--surface-hover)] p-4 rounded-xl border border-[var(--border)]">
                                <h4 className="font-medium text-[var(--text-primary)] mb-1">2. {t('rconHelp.rconPort', 'RCON Port')}</h4>
                                <p className="text-[var(--text-muted)] mb-2">{t('rconHelp.usually', 'Usually')} <code className="text-cyan-400 bg-[var(--bg-primary)] px-1.5 py-0.5 rounded border border-[var(--border)]">32330</code> {t('rconHelp.or', 'or')} <code className="text-cyan-400 bg-[var(--bg-primary)] px-1.5 py-0.5 rounded border border-[var(--border)]">27020</code>.</p>
                                <p className="text-[var(--text-secondary)]"><Trans i18nKey="rconHelp.portNote" defaults="<strong>Note:</strong> You must Port Forward this port on your router as <strong>TCP</strong> and allow it through your Windows Firewall." components={{ strong: <strong /> }} /></p>
                            </div>
                            <div className="bg-[var(--surface-hover)] p-4 rounded-xl border border-[var(--border)]">
                                <h4 className="font-medium text-[var(--text-primary)] mb-1">3. {t('rconHelp.adminPassword', 'Server Admin Password')}</h4>
                                <p className="text-[var(--text-muted)]">{t('rconHelp.adminPasswordDesc', 'An admin password is absolutely required to authenticate your RCON connection. Do not leave this field blank.')}</p>
                            </div>
                        </div>
                    </section>

                    {/* Section 3: Troubleshooting */}
                    <section>
                        <h3 className="text-lg font-semibold text-[var(--text-primary)] mb-3 flex items-center gap-2">
                            <ShieldAlert className="w-5 h-5 text-rose-400" />
                            {t('rconHelp.troubleshooting', 'Troubleshooting Connection Issues')}
                        </h3>
                        <div className="space-y-4 text-sm">
                            <div className="border-l-2 border-rose-500/50 pl-4 py-1">
                                <h4 className="font-medium text-[var(--text-primary)]">"{t('rconHelp.authFailed', 'Authentication Failed')}"</h4>
                                <p className="text-[var(--text-muted)] mt-1">
                                    <Trans i18nKey="rconHelp.authFailedDesc" defaults="The RCON port is open, but the password doesn't match. Check your <code>GameUserSettings.ini</code> file for corruption on the <code>ServerAdminPassword=</code> line. Ensure there is no garbage text like <plain>?ServerPassword=</plain> appended to the end of your password." components={{ code: <code className="text-cyan-400" />, plain: <code /> }} />

                                </p>
                            </div>
                            <div className="border-l-2 border-amber-500/50 pl-4 py-1">
                                <h4 className="font-medium text-[var(--text-primary)]">"{t('rconHelp.timedOut', 'Connection Timed Out')}"</h4>
                                <ul className="text-[var(--text-muted)] mt-1 list-disc list-inside space-y-1">
                                    <li>{t('rconHelp.timedOut1', 'The server is still starting. (RCON is the last service to boot).')}</li>
                                    <li>{t('rconHelp.timedOut2', 'The RCON port is blocked by Windows Firewall or your router.')}</li>
                                    <li><Trans i18nKey="rconHelp.timedOut3" defaults="You placed your public IP in the &quot;Server IP&quot; field. Ensure the Server IP is left empty or set to <code>0.0.0.0</code> to bind all local interfaces." components={{ code: <code /> }} /></li>
                                </ul>
                            </div>
                        </div>
                    </section>

                    {/* Section 4: Basic Commands */}
                    <section>
                        <h3 className="text-base font-medium text-[var(--text-primary)] mb-3 flex items-center gap-2">
                            <PlayCircle className="w-4 h-4 text-sky-500" strokeWidth={1.5} />
                            {t('rconHelp.usefulCommands', 'Useful Commands')}
                        </h3>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                            <div className="bg-[var(--bg-deep)] p-3 rounded-[10px] border border-[var(--border)]">
                                <code className="text-sky-600 dark:text-sky-400 font-mono text-xs block mb-1">SaveWorld</code>
                                <span className="text-xs text-[var(--text-secondary)]">{t('rconHelp.cmdSaveWorld', 'Forces a world save')}</span>
                            </div>
                            <div className="bg-[var(--bg-deep)] p-3 rounded-[10px] border border-[var(--border)]">
                                <code className="text-sky-600 dark:text-sky-400 font-mono text-xs block mb-1">DestroyWildDinos</code>
                                <span className="text-xs text-[var(--text-secondary)]">{t('rconHelp.cmdDestroyWildDinos', 'Wipes all wild dinos')}</span>
                            </div>
                            <div className="bg-[var(--bg-deep)] p-3 rounded-[10px] border border-[var(--border)]">
                                <code className="text-sky-600 dark:text-sky-400 font-mono text-xs block mb-1">ListPlayers</code>
                                <span className="text-xs text-[var(--text-secondary)]">{t('rconHelp.cmdListPlayers', 'Shows connected players')}</span>
                            </div>
                            <div className="bg-[var(--bg-deep)] p-3 rounded-[10px] border border-[var(--border)]">
                                <code className="text-sky-600 dark:text-sky-400 font-mono text-xs block mb-1">SetTimeOfDay 08:00</code>
                                <span className="text-xs text-[var(--text-secondary)]">{t('rconHelp.cmdSetTimeOfDay', 'Changes in-game time')}</span>
                            </div>
                        </div>
                    </section>
                </div>

                {/* Footer */}
                <div className="p-4 border-t border-[var(--border)] bg-[var(--bg-deep)] shrink-0 flex justify-end">
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-4 h-9 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] rounded-[8px] text-xs font-medium transition-colors duration-150 cursor-pointer"
                    >
                        {t('rconHelp.close', 'Close Guide')}
                    </button>
                </div>
            </div>
        </div>
    );
}
