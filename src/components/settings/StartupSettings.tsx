import { useState } from 'react';
import { ShieldAlert, Play, Clock, LogIn, Monitor, AlertTriangle, Cpu, Minimize2, LogOut, HelpCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useGameStore } from '../../stores/gameStore';
import { NumberInput } from '../ui/NumberInput';
import { cn } from '../../utils/helpers';
import { getEngineTheme } from '../../utils/gameTheme';

interface StartupSettingsProps {
    globalAutoStartEnabled: boolean;
    setGlobalAutoStartEnabled: (v: boolean) => void;
    globalBootDelay: string;
    setGlobalBootDelay: (v: string) => void;
    startMinimizedToTray: boolean;
    setStartMinimizedToTray: (v: boolean) => void;
    loopPreventionMaxCrashes: string;
    setLoopPreventionMaxCrashes: (v: string) => void;
    loopPreventionTimeWindowMins: string;
    setLoopPreventionTimeWindowMins: (v: string) => void;
    windowsStartupShortcut: boolean;
    setWindowsStartupShortcut: (v: boolean) => void;
    silentHeadlessStartup: boolean;
    setSilentHeadlessStartup: (v: boolean) => void;
}

export default function StartupSettings({
    globalAutoStartEnabled,
    setGlobalAutoStartEnabled,
    globalBootDelay,
    setGlobalBootDelay,
    startMinimizedToTray,
    setStartMinimizedToTray,
    loopPreventionMaxCrashes,
    setLoopPreventionMaxCrashes,
    loopPreventionTimeWindowMins,
    setLoopPreventionTimeWindowMins,
    windowsStartupShortcut,
    setWindowsStartupShortcut,
    silentHeadlessStartup,
    setSilentHeadlessStartup,
}: StartupSettingsProps) {
    const { t } = useTranslation();
    const { activeGame, rememberGame, setRememberGame } = useGameStore();
    const theme = getEngineTheme(activeGame);

    const [closeActionPref, setCloseActionPref] = useState<'ask' | 'tray' | 'exit'>(() => {
        const remember = localStorage.getItem('rememberCloseAction') === 'true';
        if (!remember) return 'ask';
        const pref = localStorage.getItem('closeActionPreference');
        if (pref === 'tray') return 'tray';
        if (pref === 'exit') return 'exit';
        return 'ask';
    });

    const handleClosePrefChange = (pref: 'ask' | 'tray' | 'exit') => {
        setCloseActionPref(pref);
        if (pref === 'ask') {
            localStorage.setItem('rememberCloseAction', 'false');
            localStorage.setItem('closeActionPreference', 'ask');
        } else {
            localStorage.setItem('rememberCloseAction', 'true');
            localStorage.setItem('closeActionPreference', pref);
        }
    };

    const toggleTrackClass = activeGame === 'ASE' ? 'peer-checked:bg-amber-500' : 'peer-checked:bg-sky-500';

    return (
        <div className="space-y-6">
            {/* 1. Global Automation Engine */}
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6">
                <div className="flex items-start gap-3.5 mb-5">
                    <div className={cn('p-2.5 rounded-lg border shrink-0 bg-[var(--bg-deep)] border-[var(--border)]', theme.accentText)}>
                        <Play className="w-5 h-5" strokeWidth={1.5} />
                    </div>
                    <div className="flex-1">
                        <h2 className="text-lg font-semibold text-[var(--text-primary)] mb-1">
                            {t('settings.startup.engineTitle', 'Global startup & recovery')}
                        </h2>
                        <p className="text-sm text-[var(--text-secondary)]">
                            {t('settings.startup.engineDesc', 'Configure automated server execution, boot delays, and automatic crash recovery.')}
                        </p>
                    </div>
                </div>

                <div className="space-y-3">
                    {/* Global Auto Start Toggle */}
                    <div className="flex items-center justify-between p-4 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors">
                        <div className="pr-4">
                            <h3 className="text-sm font-medium text-[var(--text-primary)]">{t('settings.startup.globalToggle', 'Enable global auto-start')}</h3>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('settings.startup.globalToggleDesc', 'Automatically start enabled server profiles when the application starts.')}</p>
                        </div>
                        <label className="relative inline-flex items-center cursor-pointer shrink-0">
                            <input
                                type="checkbox"
                                checked={globalAutoStartEnabled}
                                onChange={(e) => setGlobalAutoStartEnabled(e.target.checked)}
                                className="sr-only peer"
                            />
                            <div className={cn(
                                "w-10 h-5 bg-[var(--surface-hover)] rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform",
                                toggleTrackClass
                            )} />
                        </label>
                    </div>

                    {/* Game Picker on Launch */}
                    <div className="flex items-center justify-between p-4 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors">
                        <div className="pr-4">
                            <h3 className="text-sm font-medium text-[var(--text-primary)]">{t('settings.startup.showGamePicker', 'Show ASA/ASE picker on launch')}</h3>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                {t('settings.startup.showGamePickerDesc', {
                                    defaultValue: 'When disabled, the app opens directly in the last used game ({{game}}).',
                                    game: activeGame
                                })}
                            </p>
                        </div>
                        <label className="relative inline-flex items-center cursor-pointer shrink-0">
                            <input
                                type="checkbox"
                                checked={!rememberGame}
                                onChange={(e) => setRememberGame(!e.target.checked)}
                                className="sr-only peer"
                            />
                            <div className={cn(
                                "w-10 h-5 bg-[var(--surface-hover)] rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform",
                                toggleTrackClass
                            )} />
                        </label>
                    </div>

                    {/* Boot Delay Input */}
                    <div className="p-4 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors">
                        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                            <div>
                                <h3 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
                                    <Clock className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                                    {t('settings.startup.bootDelay', 'Global boot delay timer')}
                                </h3>
                                <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('settings.startup.bootDelayDesc', 'Seconds to wait before launching servers to let network and OS services stabilize.')}</p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                                <NumberInput
                                    integer
                                    min={0}
                                    value={globalBootDelay}
                                    onValueChange={(n) => setGlobalBootDelay(String(n))}
                                    className="w-24 px-3 h-9 bg-[var(--surface)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] font-mono tabular-nums text-xs focus:outline-none focus:border-[var(--accent)] text-center"
                                />
                                <span className="text-[var(--text-secondary)] text-xs font-medium">{t('common.seconds', 'seconds')}</span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* 2. OS Boot Integration */}
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6">
                <div className="flex items-start gap-3.5 mb-5">
                    <div className={cn('p-2.5 rounded-lg border shrink-0 bg-[var(--bg-deep)] border-[var(--border)]', theme.accentText)}>
                        <LogIn className="w-5 h-5" strokeWidth={1.5} />
                    </div>
                    <div className="flex-1">
                        <h2 className="text-lg font-semibold text-[var(--text-primary)] mb-1">
                            {t('settings.startup.osTitle', 'Operating system integration')}
                        </h2>
                        <p className="text-sm text-[var(--text-secondary)]">
                            {t('settings.startup.osDesc', 'Register the server manager at system startup for unattended host boots.')}
                        </p>
                    </div>
                </div>

                <div className="space-y-3">
                    {/* Launch on Windows Boot Toggle */}
                    <div className="flex items-center justify-between p-4 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors">
                        <div className="pr-4">
                            <h3 className="text-sm font-medium text-[var(--text-primary)]">{t('settings.startup.windowsBoot', 'Run at system boot')}</h3>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('settings.startup.windowsBootDesc', 'Automatically launch this application when Windows starts.')}</p>
                        </div>
                        <label className="relative inline-flex items-center cursor-pointer shrink-0">
                            <input
                                type="checkbox"
                                checked={windowsStartupShortcut}
                                onChange={(e) => setWindowsStartupShortcut(e.target.checked)}
                                className="sr-only peer"
                            />
                            <div className={cn(
                                "w-10 h-5 bg-[var(--surface-hover)] rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform",
                                toggleTrackClass
                            )} />
                        </label>
                    </div>

                    {/* Start Minimized Toggle */}
                    <div className="flex items-center justify-between p-4 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors">
                        <div className="pr-4">
                            <h3 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
                                <Monitor className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                                {t('settings.startup.startMinimized', 'Start minimized to system tray')}
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('settings.startup.startMinimizedDesc', 'Start quietly in the background, keeping the window minimized in the system tray.')}</p>
                        </div>
                        <label className="relative inline-flex items-center cursor-pointer shrink-0">
                            <input
                                type="checkbox"
                                checked={startMinimizedToTray}
                                onChange={(e) => setStartMinimizedToTray(e.target.checked)}
                                className="sr-only peer"
                                disabled={!windowsStartupShortcut}
                            />
                            <div className={cn(
                                "w-10 h-5 bg-[var(--surface-hover)] rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform peer-disabled:opacity-40",
                                toggleTrackClass
                            )} />
                        </label>
                    </div>

                    {/* Silent Headless Task Scheduler Toggle */}
                    <div className="flex items-center justify-between p-4 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors">
                        <div className="pr-4">
                            <h3 className="text-sm font-medium text-[var(--text-primary)]">{t('settings.startup.headlessMode', 'Bypass UAC elevation (Windows Task Scheduler)')}</h3>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('settings.startup.headlessModeDesc', 'Runs the server manager with elevated privileges via Task Scheduler without UAC prompts.')}</p>
                        </div>
                        <label className="relative inline-flex items-center cursor-pointer shrink-0">
                            <input
                                type="checkbox"
                                checked={silentHeadlessStartup}
                                onChange={(e) => setSilentHeadlessStartup(e.target.checked)}
                                className="sr-only peer"
                                disabled={!windowsStartupShortcut}
                            />
                            <div className={cn(
                                "w-10 h-5 bg-[var(--surface-hover)] rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform peer-disabled:opacity-40",
                                toggleTrackClass
                            )} />
                        </label>
                    </div>

                    {/* UAC Elevation warning */}
                    {windowsStartupShortcut && silentHeadlessStartup && (
                        <div className="bg-[#e5933a]/10 border border-[#e5933a]/25 rounded-lg p-3.5 flex items-start gap-3">
                            <AlertTriangle className="w-4 h-4 text-[#e5933a] shrink-0 mt-0.5" strokeWidth={1.5} />
                            <div className="text-xs text-[var(--text-secondary)]">
                                <p className="font-medium text-[#e5933a] mb-0.5">{t('settings.startup.adminAlert', 'Administrator access required')}</p>
                                <p>{t('settings.startup.adminAlertDesc', 'Registering elevated boot tasks via Task Scheduler requires running this application once as Administrator.')}</p>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {/* 3. Window Close Action */}
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6">
                <div className="flex items-start gap-3.5 mb-5">
                    <div className={cn('p-2.5 rounded-lg border shrink-0 bg-[var(--bg-deep)] border-[var(--border)]', theme.accentText)}>
                        <LogOut className="w-5 h-5" strokeWidth={1.5} />
                    </div>
                    <div className="flex-1">
                        <h2 className="text-lg font-semibold text-[var(--text-primary)] mb-1">
                            {t('settings.startup.closeBehaviorTitle', 'Window close action')}
                        </h2>
                        <p className="text-sm text-[var(--text-secondary)]">
                            {t('settings.startup.closeBehaviorDesc', 'Choose what happens when you click the window close button.')}
                        </p>
                    </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <button
                        type="button"
                        onClick={() => handleClosePrefChange('ask')}
                        className={cn(
                            'p-4 rounded-lg border text-left transition-colors flex flex-col justify-between cursor-pointer',
                            closeActionPref === 'ask'
                                ? cn(theme.accentSoftBg, theme.accentBorder, 'text-[var(--text-primary)]')
                                : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]'
                        )}
                    >
                        <div className="flex items-center justify-between mb-2.5">
                            <div className="flex items-center gap-2 font-medium text-sm text-[var(--text-primary)]">
                                <HelpCircle className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                                <span>{t('settings.startup.closeActionAsk', 'Always ask')}</span>
                            </div>
                            <div className={cn(
                                'w-4 h-4 rounded-full border flex items-center justify-center',
                                closeActionPref === 'ask' ? cn(theme.accentBorder, theme.accentBg) : 'border-[var(--border-hover)]'
                            )}>
                                {closeActionPref === 'ask' && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                            </div>
                        </div>
                        <p className="text-xs text-[var(--text-secondary)]">{t('settings.startup.closeActionAskDesc', 'Prompt with confirmation dialog each time window closes')}</p>
                    </button>

                    <button
                        type="button"
                        onClick={() => handleClosePrefChange('tray')}
                        className={cn(
                            'p-4 rounded-lg border text-left transition-colors flex flex-col justify-between cursor-pointer',
                            closeActionPref === 'tray'
                                ? cn(theme.accentSoftBg, theme.accentBorder, 'text-[var(--text-primary)]')
                                : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]'
                        )}
                    >
                        <div className="flex items-center justify-between mb-2.5">
                            <div className="flex items-center gap-2 font-medium text-sm text-[var(--text-primary)]">
                                <Minimize2 className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                                <span>{t('settings.startup.closeActionTray', 'Minimize to tray')}</span>
                            </div>
                            <div className={cn(
                                'w-4 h-4 rounded-full border flex items-center justify-center',
                                closeActionPref === 'tray' ? cn(theme.accentBorder, theme.accentBg) : 'border-[var(--border-hover)]'
                            )}>
                                {closeActionPref === 'tray' && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                            </div>
                        </div>
                        <p className="text-xs text-[var(--text-secondary)]">{t('settings.startup.closeActionTrayDesc', 'Keep game servers and cross-chat running in the background')}</p>
                    </button>

                    <button
                        type="button"
                        onClick={() => handleClosePrefChange('exit')}
                        className={cn(
                            'p-4 rounded-lg border text-left transition-colors flex flex-col justify-between cursor-pointer',
                            closeActionPref === 'exit'
                                ? 'bg-red-500/10 border-red-500/40 text-[var(--text-primary)]'
                                : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]'
                        )}
                    >
                        <div className="flex items-center justify-between mb-2.5">
                            <div className="flex items-center gap-2 font-medium text-sm text-[var(--text-primary)]">
                                <LogOut className="w-4 h-4 text-red-400" strokeWidth={1.5} />
                                <span>{t('settings.startup.closeActionExit', 'Exit completely')}</span>
                            </div>
                            <div className={cn(
                                'w-4 h-4 rounded-full border flex items-center justify-center',
                                closeActionPref === 'exit' ? 'border-red-400 bg-red-500' : 'border-[var(--border-hover)]'
                            )}>
                                {closeActionPref === 'exit' && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                            </div>
                        </div>
                        <p className="text-xs text-[var(--text-secondary)]">{t('settings.startup.closeActionExitDesc', 'Shut down managed background processes and exit app')}</p>
                    </button>
                </div>
            </div>

            {/* 4. Crash Watchdog & Loop Prevention */}
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6">
                <div className="flex items-start gap-3.5 mb-5">
                    <div className="p-2.5 bg-red-500/10 rounded-lg border border-red-500/25 text-red-400 shrink-0">
                        <ShieldAlert className="w-5 h-5" strokeWidth={1.5} />
                    </div>
                    <div className="flex-1">
                        <h2 className="text-lg font-semibold text-[var(--text-primary)] mb-1">
                            {t('settings.startup.watchdogTitle', 'Watchdog & crash loop prevention')}
                        </h2>
                        <p className="text-sm text-[var(--text-secondary)]">
                            {t('settings.startup.watchdogDesc', 'Prevent corrupt save files or broken updates from triggering infinite restart loops.')}
                        </p>
                    </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="p-4 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)] flex items-center justify-between gap-4">
                        <div>
                            <h3 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
                                <Cpu className="w-4 h-4 text-red-400" strokeWidth={1.5} />
                                {t('settings.startup.maxCrashes', 'Max crash restarts')}
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('settings.startup.maxCrashesDesc', 'Max crash recovery attempts in window')}</p>
                        </div>
                        <NumberInput
                            integer
                            min={1}
                            value={loopPreventionMaxCrashes}
                            onValueChange={(n) => setLoopPreventionMaxCrashes(String(n))}
                            className="w-20 px-3 h-9 bg-[var(--surface)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] font-mono tabular-nums text-xs text-center focus:outline-none focus:border-red-500/50"
                        />
                    </div>

                    <div className="p-4 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)] flex items-center justify-between gap-4">
                        <div>
                            <h3 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
                                <Clock className="w-4 h-4 text-red-400" strokeWidth={1.5} />
                                {t('settings.startup.observationWindow', 'Observation window')}
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('settings.startup.observationWindowDesc', 'Window duration to track restarts')}</p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                            <NumberInput
                                integer
                                min={1}
                                value={loopPreventionTimeWindowMins}
                                onValueChange={(n) => setLoopPreventionTimeWindowMins(String(n))}
                                className="w-20 px-3 h-9 bg-[var(--surface)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] font-mono tabular-nums text-xs text-center focus:outline-none focus:border-red-500/50"
                            />
                            <span className="text-[var(--text-secondary)] text-xs font-medium">{t('common.mins', 'mins')}</span>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
