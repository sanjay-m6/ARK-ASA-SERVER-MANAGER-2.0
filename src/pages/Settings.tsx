import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useBlocker, useSearchParams } from 'react-router-dom';
import { Save, Key, Lock, CheckCircle, AlertCircle, ExternalLink, RefreshCw, Download, Clock, History, Undo2, Globe, Trash2, Bot, FolderOpen, FileText, Search, Copy, Check, Terminal, X, Cpu, Loader2, Eye, EyeOff, Shield, Zap, Palette, Bell, Settings as SettingsIcon } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import FilterTabs from '../components/ui/FilterTabs';
import { getSetting, setSetting, getAllServers } from '../utils/tauri';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { invoke } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';
import FirewallSettings from '../components/settings/FirewallSettings';
import StartupSettings from '../components/settings/StartupSettings';
import AppearanceSettings from '../components/settings/AppearanceSettings';
import LanguageSettings from '../components/settings/LanguageSettings';
import WebPanelSettings from '../components/settings/WebPanelSettings';
import NotificationSettings from '../components/settings/NotificationSettings';
import { manualCheckForUpdates } from '../components/UpdateChecker';
import { cn } from '../utils/helpers';
import { useServerStore } from '../stores/serverStore';
import { useGameStore } from '../stores/gameStore';

import {
    getUpdateSettings,
    setUpdateSettings,
    getUpdateHistory,
    clearSkippedVersions,
    resetUpdateCache,
    getReleasesUrl,
    formatRelativeTime,
    trackCurrentVersion,
    removeHistoryEntry,
    type UpdateSettings,
    type UpdateHistoryEntry
} from '../utils/updateHistory';

export default function Settings() {
    const [curseforgeApiKey, setCurseforgeApiKey] = useState('');
    const [steamApiKey, setSteamApiKey] = useState('');
    const [isLoading, setIsLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);
    const [showCurseforgeKey, setShowCurseforgeKey] = useState(false);
    const [showSteamKey, setShowSteamKey] = useState(false);
    const [nvidiaApiKey, setNvidiaApiKey] = useState('');
    const [showNvidiaKey, setShowNvidiaKey] = useState(false);

    // AI Provider state (NVIDIA cloud vs. local LM Studio)
    const [aiProvider, setAiProvider] = useState<'nvidia' | 'lmstudio'>('nvidia');
    const [lmStudioBaseUrl, setLmStudioBaseUrl] = useState('http://localhost:1234/v1');
    const [lmStudioModel, setLmStudioModel] = useState('');
    const [lmStudioApiKey, setLmStudioApiKey] = useState('');
    const [showLmStudioKey, setShowLmStudioKey] = useState(false);
    const [lmStudioModels, setLmStudioModels] = useState<string[]>([]);
    const [lmStudioProbing, setLmStudioProbing] = useState(false);
    const [currentVersion, setCurrentVersion] = useState<string>('');
    const [startupTimeout, setStartupTimeout] = useState('1800');

    // Startup & Recovery State variables
    const [globalAutoStartEnabled, setGlobalAutoStartEnabled] = useState(false);
    const [globalBootDelay, setGlobalBootDelay] = useState('0');
    const [startMinimizedToTray, setStartMinimizedToTray] = useState(false);
    const [loopPreventionMaxCrashes, setLoopPreventionMaxCrashes] = useState('3');
    const [loopPreventionTimeWindowMins, setLoopPreventionTimeWindowMins] = useState('15');
    const [windowsStartupShortcut, setWindowsStartupShortcut] = useState(false);
    const [silentHeadlessStartup, setSilentHeadlessStartup] = useState(false);

    // User Config Folder state
    const [userConfigFolder, setUserConfigFolder] = useState('');
    const [customSteamcmdPath, setCustomSteamcmdPath] = useState('');
    // Track committed settings separately from the editable field.
    const [savedSteamcmdPath, setSavedSteamcmdPath] = useState<{ value: string } | null>(null);
    const [resolvedSteamcmdPath, setResolvedSteamcmdPath] = useState('');
    const [steamcmdResolutionFailed, setSteamcmdResolutionFailed] = useState(false);
    const [isScrolled, setIsScrolled] = useState(false);
    const [autoSaveEnabled, setAutoSaveEnabled] = useState(true);
    const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');

    useEffect(() => {
        const handleScroll = () => {
            setIsScrolled(window.scrollY > 150);
        };
        window.addEventListener('scroll', handleScroll);
        return () => window.removeEventListener('scroll', handleScroll);
    }, []);

    useEffect(() => {
        if (savedSteamcmdPath === null) return;
        let cancelled = false;
        setResolvedSteamcmdPath('');
        setSteamcmdResolutionFailed(false);
        // The backend reads the persisted override, not the current form text.
        invoke<string>('get_steamcmd_dir')
            .then(path => {
                if (!cancelled) setResolvedSteamcmdPath(path);
            })
            .catch(() => {
                if (!cancelled) setSteamcmdResolutionFailed(true);
            });
        return () => { cancelled = true; };
    }, [savedSteamcmdPath]);

    const [searchParams] = useSearchParams();
    const [activeTab, setActiveTab] = useState<'api' | 'appearance' | 'firewall' | 'updates' | 'language' | 'startup' | 'notifications' | 'web_panel'>(() => {
        const tabParam = searchParams.get('tab');
        if (tabParam === 'api' || tabParam === 'appearance' || tabParam === 'firewall' || tabParam === 'updates' || tabParam === 'language' || tabParam === 'startup' || tabParam === 'notifications' || tabParam === 'web_panel') {
            return tabParam;
        }
        return 'api';
    });

    useEffect(() => {
        const tabParam = searchParams.get('tab');
        if (tabParam === 'api' || tabParam === 'appearance' || tabParam === 'firewall' || tabParam === 'updates' || tabParam === 'language' || tabParam === 'startup' || tabParam === 'notifications' || tabParam === 'web_panel') {
            setActiveTab(tabParam);
        }
    }, [searchParams]);
    const { setServers, activeServer } = useServerStore();
    const [selectedServerId, setSelectedServerId] = useState<number | null>(() => activeServer?.id || null);

    useEffect(() => {
        if (activeServer) {
            setSelectedServerId(activeServer.id);
        }
    }, [activeServer]);
    const { t } = useTranslation();
    const { showAseMode, setShowAseMode, activeGame, setActiveGame } = useGameStore();

    // API Verification State
    const [isVerifying, setIsVerifying] = useState(false);
    const [keyStatus, setKeyStatus] = useState<'idle' | 'valid' | 'invalid'>('idle');

    const verifyKey = async () => {
        setIsVerifying(true);
        try {
            const isValid = await invoke('verify_curseforge_key', { apiKey: curseforgeApiKey });
            if (isValid) {
                setKeyStatus('valid');
                toast.success(t('settings.keyVerified'));
            } else {
                setKeyStatus('invalid');
                toast.error(t('settings.invalidKey'));
            }
        } catch (error) {
            console.error('Verification failed:', error);
            setKeyStatus('invalid');
            toast.error(t('settings.verificationFailed'));
        } finally {
            setIsVerifying(false);
        }
    };

    // Update system state
    const [updateSettings, setUpdateSettingsState] = useState<UpdateSettings | null>(null);
    const [updateHistory, setUpdateHistoryState] = useState<UpdateHistoryEntry[]>([]);
    const [isCheckingUpdates, setIsCheckingUpdates] = useState(false);
    const [updateCheckResult, setUpdateCheckResult] = useState<string | null>(null);
    const [updateCheckKind, setUpdateCheckKind] = useState<'available' | 'latest' | 'error'>('error');

    // Log Viewer state
    const [isViewLogOpen, setIsViewLogOpen] = useState(false);
    const [logContent, setLogContent] = useState('');
    const [logLoading, setLogLoading] = useState(false);
    const [logSearch, setLogSearch] = useState('');
    const [isCopied, setIsCopied] = useState(false);
    const [copiedField, setCopiedField] = useState<string | null>(null);

    const handleCopyText = (text: string, fieldName: string) => {
        if (!text) return;
        navigator.clipboard.writeText(text);
        setCopiedField(fieldName);
        toast.success(t('common.copied', 'Copied to clipboard'));
        setTimeout(() => setCopiedField(null), 2000);
    };

    const loadLogContent = async () => {
        setLogLoading(true);
        try {
            const logsDir: string = await invoke('get_app_logs_dir');
            const path = `${logsDir}/startup.log`;
            const content: string = await invoke('read_file_content', { path });
            setLogContent(content);
        } catch (error) {
            console.error('Failed to load log content:', error);
            setLogContent(t('settings.diagnosticsTab.noLogYet', 'No startup log file found or failed to read.'));
        } finally {
            setLogLoading(false);
        }
    };

    const handleOpenLogsFolder = async () => {
        try {
            const logsDir: string = await invoke('get_app_logs_dir');
            await invoke('open_in_explorer', { path: logsDir });
            toast.success(t('settings.diagnosticsTab.folderOpened', 'Logs folder opened in file explorer'));
        } catch (error) {
            console.error('Failed to open logs folder:', error);
            toast.error(t('settings.diagnosticsTab.folderOpenFailed', 'Failed to open logs folder'));
        }
    };

    const handleCopyLog = () => {
        navigator.clipboard.writeText(logContent);
        setIsCopied(true);
        toast.success(t('common.copied', 'Copied to clipboard'));
        setTimeout(() => setIsCopied(false), 2000);
    };


    /**
     * Loads all persisted settings from the backend DB (API keys, AI provider +
     * LM Studio config, startup/recovery options, path overrides) plus local
     * update settings, and populates the corresponding form state.
     */
    async function loadSettings() {
        try {
            const [
                curseforgeKey, steamKey, timeout, nvidiaKey,
                gasEnabled, gbDelay, minTray, maxCrash, timeWindow, winShortcut, headless, ucf, csp,
                aiProviderVal, lmBaseUrl, lmModel, lmApiKey
            ] = await Promise.all([
                getSetting('curseforge_api_key'),
                getSetting('steam_api_key'),
                getSetting('startup_timeout'),
                getSetting('nvidia_api_key'),
                getSetting('global_auto_start_enabled'),
                getSetting('global_boot_delay'),
                getSetting('start_minimized_to_tray'),
                getSetting('loop_prevention_max_crashes'),
                getSetting('loop_prevention_time_window_mins'),
                getSetting('windows_startup_shortcut'),
                getSetting('silent_headless_startup'),
                getSetting('user_config_folder'),
                getSetting('custom_steamcmd_path'),
                getSetting('ai_provider'),
                getSetting('lmstudio_base_url'),
                getSetting('lmstudio_model'),
                getSetting('lmstudio_api_key')
            ]);
            if (curseforgeKey) setCurseforgeApiKey(curseforgeKey);
            if (steamKey) setSteamApiKey(steamKey);
            if (timeout) setStartupTimeout(timeout);
            if (nvidiaKey) setNvidiaApiKey(nvidiaKey);
            if (aiProviderVal === 'lmstudio' || aiProviderVal === 'nvidia') setAiProvider(aiProviderVal);
            if (lmBaseUrl) setLmStudioBaseUrl(lmBaseUrl);
            if (lmModel) setLmStudioModel(lmModel);
            if (lmApiKey) setLmStudioApiKey(lmApiKey);

            setGlobalAutoStartEnabled(gasEnabled === 'true');
            setGlobalBootDelay(gbDelay || '0');
            setStartMinimizedToTray(minTray === 'true');
            setLoopPreventionMaxCrashes(maxCrash || '3');
            setLoopPreventionTimeWindowMins(timeWindow || '15');
            setWindowsStartupShortcut(winShortcut === 'true');
            setSilentHeadlessStartup(headless === 'true');
            if (ucf) setUserConfigFolder(ucf);
            setCustomSteamcmdPath(csp ?? '');
            setSavedSteamcmdPath({ value: csp ?? '' });

            // Load update settings
            setUpdateSettingsState(getUpdateSettings());
            setUpdateHistoryState(getUpdateHistory());
        } catch (error) {
            console.error('Failed to load settings:', error);
            toast.error(t('common.failedLoadSettings', 'Failed to load settings'));
        } finally {
            setIsLoading(false);
        }
    }

    useEffect(() => {
        loadSettings();
        getVersion().then((v) => {
            setCurrentVersion(v);
            trackCurrentVersion(v);
            setUpdateHistoryState(getUpdateHistory());
        }).catch(console.error);
        getAllServers().then((s) => {
            setServers(s);
            if (s.length > 0 && !selectedServerId) setSelectedServerId(s[0].id);
        }).catch(console.error);
    }, []);

    // ── Unsaved-changes guard ──────────────────────────────────────────
    /**
     * Serializes the fields that are only persisted via the Save button into a
     * stable string, used to detect unsaved edits by comparing against a
     * baseline. AI provider + LM Studio fields autosave on change, so they are
     * deliberately excluded here.
     */
    const persistedSnapshot = () => JSON.stringify([
        curseforgeApiKey, steamApiKey, nvidiaApiKey, startupTimeout,
        globalAutoStartEnabled, globalBootDelay, startMinimizedToTray,
        loopPreventionMaxCrashes, loopPreventionTimeWindowMins,
        windowsStartupShortcut, silentHeadlessStartup, userConfigFolder, customSteamcmdPath,
    ]);
    const baselineRef = useRef<string>('');

    // Capture the baseline once the initial load has populated state.
    useEffect(() => {
        if (!isLoading) baselineRef.current = persistedSnapshot();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isLoading]);

    const isDirty = !isLoading && baselineRef.current !== '' && baselineRef.current !== persistedSnapshot();

    // ── Debounced Auto-Save ─────────────────────────────────────────────
    useEffect(() => {
        if (!autoSaveEnabled || isLoading || !isDirty) return;

        setAutoSaveStatus('saving');
        const timer = setTimeout(async () => {
            const ok = await handleSave({ silent: true });
            if (ok) {
                setAutoSaveStatus('saved');
                setTimeout(() => setAutoSaveStatus('idle'), 2500);
            } else {
                setAutoSaveStatus('idle');
            }
        }, 700);

        return () => clearTimeout(timer);
    }, [
        curseforgeApiKey, steamApiKey, nvidiaApiKey, startupTimeout,
        globalAutoStartEnabled, globalBootDelay, startMinimizedToTray,
        loopPreventionMaxCrashes, loopPreventionTimeWindowMins,
        windowsStartupShortcut, silentHeadlessStartup, userConfigFolder, customSteamcmdPath,
        aiProvider, lmStudioBaseUrl, lmStudioModel, lmStudioApiKey,
        autoSaveEnabled, isLoading, isDirty
    ]);

    // Block in-app navigation away from Settings while there are unsaved changes (only if auto-save disabled).
    const blocker = useBlocker(() => isDirty && !autoSaveEnabled);

    // Warn on window close / reload while dirty.
    useEffect(() => {
        const handler = (e: BeforeUnloadEvent) => {
            if (isDirty) {
                e.preventDefault();
                e.returnValue = '';
            }
        };
        window.addEventListener('beforeunload', handler);
        return () => window.removeEventListener('beforeunload', handler);
    }, [isDirty]);

    /**
     * Save & leave action for the unsaved-changes dialog: persists all settings
     * and only proceeds with the blocked navigation if the save succeeded.
     */
    const handleSaveAndLeave = async () => {
        const ok = await handleSave();
        if (ok) blocker.proceed?.();
    };

    const openUrl = async (url: string) => {
        try {
            await invoke('plugin:opener|open_url', { url });
        } catch (error) {
            console.error('Failed to open URL:', error);
            toast.error(t('common.failedOpenLink', 'Failed to open link'));
        }
    };

    const handleCheckForUpdates = async () => {
        setIsCheckingUpdates(true);
        setUpdateCheckResult(null);
        try {
            const result = await manualCheckForUpdates();
            if (result.available && result.update) {
                setUpdateCheckKind('available');
                setUpdateCheckResult(t('settings.integrations.updateAvailableResult', { version: result.update.version, defaultValue: `Update available: v${result.update.version}` }));
                toast.success(t('settings.integrations.updateAvailableToast', { version: result.update.version, defaultValue: `Update v${result.update.version} is available!` }));
            } else if (result.error) {
                setUpdateCheckKind('error');
                setUpdateCheckResult(result.error);
                toast.error(result.error);
            } else {
                setUpdateCheckKind('latest');
                setUpdateCheckResult(t('settings.updatesTab.latestVersion', 'You are on the latest version'));
                toast.success(t('settings.updatesTab.latestVersion', 'You are on the latest version'));
            }
        } catch (err) {
            console.error('Failed to check for updates:', err);
            setUpdateCheckKind('error');
            setUpdateCheckResult(t('settings.updatesTab.checkFailed', 'Failed to check for updates'));
            toast.error(t('settings.updatesTab.checkFailed', 'Failed to check for updates'));
        } finally {
            setIsCheckingUpdates(false);
        }
    };

    const handleAutoUpdateToggle = () => {
        const newValue = !updateSettings?.autoUpdate;
        setUpdateSettings({ autoUpdate: newValue });
        // Update local state directly for immediate UI feedback
        setUpdateSettingsState(prev => prev ? { ...prev, autoUpdate: newValue } : { ...getUpdateSettings(), autoUpdate: newValue });

        // Notify UpdateChecker to restart interval
        window.dispatchEvent(new Event('update-settings-changed'));

        toast.success(newValue
            ? t('settings.updatesTab.autoEnabled', 'Automatic updates enabled')
            : t('settings.updatesTab.autoDisabled', 'Automatic updates disabled')
        );
    };

    const handleUpdateChannelChange = (channel: 'release' | 'beta' | 'nightly') => {
        setUpdateSettings({ updateChannel: channel });
        setUpdateSettingsState(prev => prev ? { ...prev, updateChannel: channel } : { ...getUpdateSettings(), updateChannel: channel });

        // Notify UpdateChecker to restart interval
        window.dispatchEvent(new Event('update-settings-changed'));

        toast.success(t('settings.updatesTab.channelChanged', 'Update channel switched to {{channel}}', { channel }));
    };

    const handleClearSkipped = () => {
        clearSkippedVersions();
        setUpdateSettingsState(getUpdateSettings());
        toast.success(t('settings.updatesTab.skippedCleared', 'Skipped versions cleared'));
    };

    const handleResetUpdateCache = () => {
        resetUpdateCache();
        setUpdateSettingsState(getUpdateSettings());
        setUpdateHistoryState([]);
        setUpdateCheckResult(null);
        // Notify UpdateChecker to restart its interval with fresh settings
        window.dispatchEvent(new Event('update-settings-changed'));
        toast.success(t('settings.updatesTab.cacheReset', 'Update cache cleared. The updater will re-check on next cycle.'));
    };

    const handleRollback = async (version: string) => {
        if (!window.confirm(t('settings.integrations.confirmRollback', { version, defaultValue: `Are you sure you want to roll back to v${version}? This will restart the application.` }))) {
            return;
        }

        const rollbackToast = toast.loading(t('settings.integrations.rollbackStarting', { version, defaultValue: `Initiating rollback to v${version}... Downloading installer.` }));
        try {
            await invoke('rollback_to_version', { version });
        } catch (error) {
            console.error('Rollback failed:', error);
            toast.error(t('settings.integrations.rollbackFailed', { error: String(error), defaultValue: `Rollback failed: ${error}` }), { id: rollbackToast });
        }
    };

    const handleUninstall = async () => {
        if (!window.confirm(t('settings.integrations.confirmUninstall', 'Are you sure you want to uninstall the application? This will terminate the Server Manager and run the uninstaller.'))) {
            return;
        }

        try {
            await invoke('uninstall_application');
        } catch (error) {
            console.error('Uninstallation failed:', error);
            toast.error(t('settings.integrations.uninstallFailed', { error: String(error), defaultValue: `Uninstallation failed: ${error}` }));
        }
    };

    const handleRemoveHistoryEntry = (id: string) => {
        removeHistoryEntry(id);
        setUpdateHistoryState(getUpdateHistory());
        toast.success(t('settings.integrations.historyEntryRemoved', 'Version entry removed from history'));
    };

    /**
     * Switches the active AI provider (NVIDIA cloud vs. local LM Studio) and
     * persists the choice immediately, so it takes effect without the global
     * Save button — the Rust backend reads `ai_provider` live on each request.
     */
    const handleSelectProvider = async (provider: 'nvidia' | 'lmstudio') => {
        setAiProvider(provider);
        try {
            await setSetting('ai_provider', provider);
        } catch (err) {
            console.error('Failed to persist AI provider:', err);
            toast.error(t('settings.integrations.switchProviderFailed', 'Failed to switch provider'));
        }
    };

    /**
     * Probes the configured LM Studio server for its loaded models via the
     * `lmstudio_list_models` command. Persists the API key, base URL and provider
     * first so a successful probe is immediately usable, auto-selects the first
     * loaded model when none is chosen, and surfaces connection errors as toasts.
     */
    const handleProbeLmStudio = async () => {
        setLmStudioProbing(true);
        try {
            // Persist the key first so the backend uses it for the probe request.
            await setSetting('lmstudio_api_key', lmStudioApiKey);
            const models = await invoke<string[]>('lmstudio_list_models', { baseUrl: lmStudioBaseUrl });
            setLmStudioModels(models);
            // Persist URL (and provider) now so a successful probe is immediately usable.
            await setSetting('lmstudio_base_url', lmStudioBaseUrl);
            await setSetting('ai_provider', 'lmstudio');
            if (models.length === 0) {
                toast(t('settings.integrations.lmNoModel', 'Connected, but no model is loaded in LM Studio.'), { icon: '⚠️' });
            } else {
                toast.success(t('settings.integrations.modelsFound', { count: models.length, defaultValue: `Found ${models.length} model(s)` }));
                // Auto-select and persist the loaded model if none chosen yet
                if (!lmStudioModel) {
                    setLmStudioModel(models[0]);
                    await setSetting('lmstudio_model', models[0]);
                }
            }
        } catch (err) {
            toast.error(typeof err === 'string' ? err : t('settings.integrations.lmUnreachable', 'Failed to reach LM Studio'));
            setLmStudioModels([]);
        } finally {
            setLmStudioProbing(false);
        }
    };

    /**
     * Persists all Save-button-backed settings to the backend DB, synchronizes
     * the OS startup hooks (registry run key / Task Scheduler) with the current
     * options, and resets the unsaved-changes baseline.
     * @returns `true` if the save succeeded, `false` otherwise.
     */
    const handleSave = async (options?: { silent?: boolean }) => {
        setIsSaving(true);
        try {
            await Promise.all([
                setSetting('curseforge_api_key', curseforgeApiKey),
                setSetting('steam_api_key', steamApiKey),
                setSetting('startup_timeout', startupTimeout),
                setSetting('nvidia_api_key', nvidiaApiKey),
                setSetting('ai_provider', aiProvider),
                setSetting('lmstudio_base_url', lmStudioBaseUrl),
                setSetting('lmstudio_model', lmStudioModel),
                setSetting('lmstudio_api_key', lmStudioApiKey),
                setSetting('global_auto_start_enabled', globalAutoStartEnabled ? 'true' : 'false'),
                setSetting('global_boot_delay', globalBootDelay),
                setSetting('start_minimized_to_tray', startMinimizedToTray ? 'true' : 'false'),
                setSetting('loop_prevention_max_crashes', loopPreventionMaxCrashes),
                setSetting('loop_prevention_time_window_mins', loopPreventionTimeWindowMins),
                setSetting('windows_startup_shortcut', windowsStartupShortcut ? 'true' : 'false'),
                setSetting('silent_headless_startup', silentHeadlessStartup ? 'true' : 'false'),
                setSetting('user_config_folder', userConfigFolder),
            ]);
            // Refresh the resolved location only after the override is persisted.
            await setSetting('custom_steamcmd_path', customSteamcmdPath);
            setSavedSteamcmdPath({ value: customSteamcmdPath });

            // Sync OS startup configuration
            try {
                if (windowsStartupShortcut) {
                    if (silentHeadlessStartup) {
                        // Headless: Disable registry run key, enable elevated Task Scheduler task
                        await invoke('set_startup_shortcut', { enabled: false, minimized: false });
                        await invoke('set_startup_task_scheduler', { enabled: true });
                    } else {
                        // Standard: Enable registry run key, disable Task Scheduler task
                        await invoke('set_startup_shortcut', { enabled: true, minimized: startMinimizedToTray });
                        await invoke('set_startup_task_scheduler', { enabled: false });
                    }
                } else {
                    // Disable all OS boot shortcuts/tasks
                    await invoke('set_startup_shortcut', { enabled: false, minimized: false });
                    await invoke('set_startup_task_scheduler', { enabled: false });
                }
            } catch (systemErr) {
                console.error("Failed to synchronize OS boot hooks:", systemErr);
            }

            baselineRef.current = persistedSnapshot();
            if (!options?.silent) {
                toast.success(t('settings.saved', 'Settings saved successfully'));
            }
            return true;
        } catch (error) {
            console.error('Failed to save settings:', error);
            if (!options?.silent) {
                toast.error(t('settings.saveFailed', 'Failed to save settings'));
            }
            return false;
        } finally {
            setIsSaving(false);
        }
    };



    return (
        <div className="space-y-6 pb-20">
            <PageHeader
                title={t('settings.title', 'Settings')}
                subtitle={t('settings.subtitle', 'Manage API integrations, appearance, ports, startup behavior, and web remote access')}
                icon={SettingsIcon}
                engine="ASA"
                actions={
                    <div className="flex flex-wrap items-center gap-2.5">
                        <div className="flex items-center gap-2.5 px-3 h-9 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px]">
                            <button
                                type="button"
                                className="flex items-center gap-2 cursor-pointer select-none"
                                onClick={() => setAutoSaveEnabled(!autoSaveEnabled)}
                                role="switch"
                                aria-checked={autoSaveEnabled}
                            >
                                <div className={cn(
                                    'w-9 h-5 rounded-full transition-colors relative p-0.5 border',
                                    autoSaveEnabled ? 'bg-emerald-500 border-emerald-400/50' : 'bg-[var(--surface-active)] border-[var(--border-hover)]'
                                )}>
                                    <div className={cn(
                                        'w-3.5 h-3.5 rounded-full bg-white transition-transform',
                                        autoSaveEnabled ? 'translate-x-4' : 'translate-x-0'
                                    )} />
                                </div>
                                <span className="text-xs font-medium text-[var(--text-primary)]">
                                    {t('settings.autoSave', 'Auto-save')}
                                </span>
                            </button>

                            {autoSaveEnabled && (
                                <div className="flex items-center gap-1.5 pl-2.5 border-l border-[var(--border)] text-xs">
                                    {autoSaveStatus === 'saving' ? (
                                        <span className="flex items-center gap-1 text-amber-500">
                                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                            <span>{t('settings.autoSaving', 'Saving')}</span>
                                        </span>
                                    ) : autoSaveStatus === 'saved' ? (
                                        <span className="flex items-center gap-1 text-emerald-600 dark:text-[#4cc38a]">
                                            <Check className="w-3.5 h-3.5" strokeWidth={1.5} />
                                            <span>{t('settings.autoSaved', 'Saved')}</span>
                                        </span>
                                    ) : (
                                        <span className="text-[var(--text-muted)]">{t('settings.integrations.ready', 'Ready')}</span>
                                    )}
                                </div>
                            )}
                        </div>

                        <button
                            type="button"
                            onClick={() => handleSave()}
                            disabled={isSaving}
                            className={cn(
                                'flex items-center gap-2 px-4 h-9 rounded-[8px] font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed text-xs cursor-pointer',
                                isDirty && !autoSaveEnabled
                                    ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 border border-amber-400/40'
                                    : 'bg-sky-500 hover:bg-sky-400 text-slate-950 border border-sky-400/40'
                            )}
                        >
                            <Save className={cn('w-4 h-4', isSaving && 'animate-spin')} strokeWidth={1.5} />
                            <span>
                                {isSaving
                                    ? t('common.saving', 'Saving')
                                    : isDirty && !autoSaveEnabled
                                        ? t('settings.saveUnsaved', 'Save changes')
                                        : t('common.saveSettings', 'Save settings')}
                            </span>
                        </button>
                    </div>
                }
            />

            <FilterTabs
                items={[
                    { id: 'api', label: t('settings.tabs.apiKeys', 'API & paths'), icon: Key },
                    { id: 'appearance', label: t('settings.tabs.appearance', 'Appearance'), icon: Palette },
                    { id: 'firewall', label: t('settings.tabs.firewall', 'Firewall'), icon: Shield },
                    { id: 'updates', label: t('settings.tabs.updates', 'Updates'), icon: RefreshCw },
                    { id: 'startup', label: t('settings.tabs.startup', 'Startup'), icon: Zap },
                    { id: 'notifications', label: t('settings.tabs.notifications', 'Notifications'), icon: Bell },
                    { id: 'language', label: t('settings.tabs.language', 'Language'), icon: Globe },
                    { id: 'web_panel', label: t('settings.tabs.webPanel', 'Web remote'), icon: Terminal },
                ]}
                value={activeTab}
                onChange={(val) => setActiveTab(val as typeof activeTab)}
                engine="ASA"
                className="w-full"
            />

            {isLoading ? (
                <div className="flex flex-col items-center justify-center py-20 gap-3">
                    <Loader2 className="w-7 h-7 text-sky-500 animate-spin" />
                    <span className="text-xs text-[var(--text-secondary)]">{t('common.loadingSettings', 'Loading preferences')}</span>
                </div>
            ) : activeTab === 'appearance' ? (
                <AppearanceSettings />
            ) : activeTab === 'api' ? (
                <div className="space-y-8 animate-in slide-in-from-left-4 duration-300">

                    {/* ── Section 1: Game & System Directories ── */}
                    <div className="space-y-6">
                        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400 px-1">
                            <FolderOpen className="w-4 h-4 text-cyan-400" />
                            <span>{t('settings.integrations.systemDirs', 'System & Storage Directories')}</span>
                        </div>

                        {/* Game Support Options */}
                        <div className="backdrop-blur-xl bg-slate-900/50 border border-white/10 rounded-3xl p-7 shadow-2xl hover:border-cyan-500/30 transition-all duration-300">
                            <div className="flex items-start gap-4 mb-6">
                                <div className="p-3 bg-gradient-to-br from-cyan-500/20 to-blue-600/10 border border-cyan-500/30 rounded-2xl shadow-inner">
                                    <Cpu className="w-6 h-6 text-cyan-400" />
                                </div>
                                <div className="flex-1">
                                    <h2 className="text-xl font-bold text-white mb-1">{t('settings.integrations.gameSupport', 'Game Support Options')}</h2>
                                    <p className="text-sm text-slate-400 leading-relaxed">
                                        {t('settings.integrations.gameSupportDesc', 'Toggle Evolved (ASE) support to display both ARK: Survival Evolved and ARK: Survival Ascended configuration sections. If disabled, Evolved features are hidden to keep the manager streamlined for Ascended.')}
                                    </p>
                                </div>
                            </div>
                            <div className="flex items-center justify-between p-4 bg-slate-950/60 border border-white/5 rounded-2xl">
                                <div>
                                    <h3 className="text-sm font-semibold text-white">{t('settings.integrations.enableAse', 'Enable Evolved (ASE) Support')}</h3>
                                    <p className="text-xs text-slate-400 mt-1">{t('settings.integrations.enableAseDesc', 'Show both Evolved and Ascended server configurations across the manager')}</p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => {
                                        const newVal = !showAseMode;
                                        setShowAseMode(newVal);
                                        if (!newVal && activeGame === 'ASE') {
                                            setActiveGame('ASA');
                                        }
                                    }}
                                    className={cn(
                                        "relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none",
                                        showAseMode ? "bg-cyan-500 shadow-lg shadow-cyan-500/30" : "bg-slate-800 border-slate-700"
                                    )}
                                    role="switch"
                                    aria-checked={showAseMode}
                                >
                                    <span
                                        aria-hidden="true"
                                        className={cn(
                                            "pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-md transition duration-200 ease-in-out",
                                            showAseMode ? "translate-x-5" : "translate-x-0"
                                        )}
                                    />
                                </button>
                            </div>
                        </div>

                        {/* User Config Folder */}
                        <div className="backdrop-blur-xl bg-slate-900/50 border border-white/10 rounded-3xl p-7 shadow-2xl hover:border-amber-500/30 transition-all duration-300">
                            <div className="flex items-start gap-4 mb-6">
                                <div className="p-3 bg-gradient-to-br from-amber-500/20 to-orange-600/10 border border-amber-500/30 rounded-2xl shadow-inner">
                                    <FolderOpen className="w-6 h-6 text-amber-400" />
                                </div>
                                <div className="flex-1">
                                    <h2 className="text-xl font-bold text-white mb-1">{t('settings.userConfigFolder.title', 'User Config Folder')}</h2>
                                    <p className="text-sm text-slate-400 leading-relaxed">
                                        {t('settings.userConfigFolder.desc', 'Point to a custom folder containing your server configuration files (GameUserSettings.ini, Game.ini). When set, the app reads and writes configs from this folder instead of the server install directory.')}
                                    </p>
                                </div>
                            </div>
                            <div className="flex gap-2">
                                <input
                                    type="text"
                                    value={userConfigFolder}
                                    onChange={(e) => setUserConfigFolder(e.target.value)}
                                    placeholder={t('settings.userConfigFolder.placeholder', 'Not set — using default server install path')}
                                    className="flex-1 px-4 py-3 bg-slate-950/70 border border-slate-700/80 rounded-xl text-white font-mono text-xs focus:outline-none focus:border-amber-500/50 focus:ring-2 focus:ring-amber-500/20 placeholder-slate-500 transition-all"
                                />
                                <button
                                    type="button"
                                    onClick={async () => {
                                        try {
                                            const path = await invoke<string | null>('select_folder', { title: t('settings.integrations.selectUserConfigFolder', 'Select User Config Folder') });
                                            if (path) setUserConfigFolder(path);
                                        } catch (error) {
                                            console.error('Failed to select folder:', error);
                                            toast.error(t('settings.userConfigFolder.browseFailed', 'Failed to open folder picker'));
                                        }
                                    }}
                                    className="px-4 py-3 bg-slate-800/80 hover:bg-slate-700/80 border border-white/10 rounded-xl text-slate-300 hover:text-white transition-all flex items-center gap-2 text-xs font-semibold"
                                    title={t('common.browse', 'Browse')}
                                >
                                    <FolderOpen className="w-4 h-4 text-amber-400" />
                                    <span>{t('common.browse', 'Browse')}</span>
                                </button>
                                {userConfigFolder && (
                                    <button
                                        type="button"
                                        onClick={() => setUserConfigFolder('')}
                                        className="px-3 py-3 bg-slate-800/80 hover:bg-red-500/20 border border-white/10 hover:border-red-500/30 rounded-xl text-slate-400 hover:text-red-400 transition-all"
                                        title={t('settings.userConfigFolder.clear', 'Clear and use default')}
                                    >
                                        <Trash2 className="w-4 h-4" />
                                    </button>
                                )}
                            </div>
                            {userConfigFolder && (
                                <p className="mt-3 text-xs text-amber-400/90 flex items-center gap-1.5 font-medium">
                                    <CheckCircle className="w-3.5 h-3.5" />
                                    {t('settings.userConfigFolder.activeNote', 'Config files will be read from and saved to this folder')}
                                </p>
                            )}
                        </div>

                        {/* Custom SteamCMD Path */}
                        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6 transition-colors">
                            <div className="flex items-start gap-3.5 mb-5">
                                <div className="p-2.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-sky-400 shrink-0">
                                    <Terminal className="w-5 h-5" strokeWidth={1.5} />
                                </div>
                                <div className="flex-1">
                                    <h2 className="text-lg font-semibold text-[var(--text-primary)] mb-0.5">{t('settings.customSteamcmdPath.title', 'Custom SteamCMD path')}</h2>
                                    <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                                        {t('settings.customSteamcmdPath.desc', 'Redirect SteamCMD and server workshop downloads to a custom folder. Useful if your Windows username contains non-ASCII characters.')}
                                    </p>
                                </div>
                            </div>
                            <div className="flex gap-2">
                                <input
                                    type="text"
                                    value={customSteamcmdPath}
                                    onChange={(e) => setCustomSteamcmdPath(e.target.value)}
                                    placeholder={t('settings.customSteamcmdPath.placeholder', 'Not set - using default Roaming AppData')}
                                    className={cn(
                                        "flex-1 px-3.5 h-10 bg-[var(--bg-deep)] border rounded-lg text-[var(--text-primary)] font-mono text-xs focus:outline-none placeholder-[var(--text-muted)] transition-colors",
                                        /[^\x00-\x7F]/.test(customSteamcmdPath) ? "border-red-500/50 text-red-300" : "border-[var(--border)] focus:border-[var(--accent)]"
                                    )}
                                />
                                <button
                                    type="button"
                                    onClick={async () => {
                                        try {
                                            const path = await invoke<string | null>('select_folder', { title: t('settings.integrations.selectSteamcmdFolder', 'Select Custom SteamCMD Folder') });
                                            if (path) setCustomSteamcmdPath(path);
                                        } catch (error) {
                                            console.error('Failed to select folder:', error);
                                            toast.error(t('settings.customSteamcmdPath.browseFailed', 'Failed to open folder picker'));
                                        }
                                    }}
                                    className="px-3.5 h-10 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors flex items-center gap-2 text-xs font-medium cursor-pointer"
                                    title={t('common.browse', 'Browse')}
                                >
                                    <FolderOpen className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                                    <span>{t('common.browse', 'Browse')}</span>
                                </button>
                                {customSteamcmdPath && (
                                    <button
                                        type="button"
                                        onClick={() => setCustomSteamcmdPath('')}
                                        className="px-3 h-10 bg-[var(--bg-deep)] hover:bg-red-500/15 border border-[var(--border)] hover:border-red-500/30 rounded-lg text-[var(--text-muted)] hover:text-red-400 transition-colors cursor-pointer"
                                        title={t('settings.customSteamcmdPath.clear', 'Clear and use default')}
                                    >
                                        <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                                    </button>
                                )}
                            </div>
                            {/[^\x00-\x7F]/.test(customSteamcmdPath) && (
                                <p className="mt-2.5 text-xs text-red-400 flex items-center gap-1.5 font-medium">
                                    <AlertCircle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                                    {t('settings.customSteamcmdPath.invalidWarning', 'Warning: Path contains non-ASCII characters. SteamCMD will fail to run here.')}
                                </p>
                            )}
                            {savedSteamcmdPath !== null && customSteamcmdPath !== savedSteamcmdPath.value && (
                                <p className="mt-2.5 text-xs text-amber-500">
                                    {t('settings.customSteamcmdPath.pending', 'The selected folder is not active until the settings are saved.')}
                                </p>
                            )}
                            {steamcmdResolutionFailed && (
                                <p className="mt-2.5 text-xs text-red-400">
                                    {t('settings.customSteamcmdPath.resolveFailed', 'Could not resolve the saved SteamCMD location.')}
                                </p>
                            )}
                            {resolvedSteamcmdPath && (
                                <div className="mt-3 p-3 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)] flex flex-wrap items-center justify-between gap-2 text-xs">
                                    <div className="flex items-center gap-2 text-[var(--text-secondary)]">
                                        <CheckCircle className="w-4 h-4 text-sky-400 shrink-0" strokeWidth={1.5} />
                                        <span className="font-medium text-[var(--text-muted)]">{t('settings.integrations.activeSteamcmd', 'Active SteamCMD location:')}</span>
                                        <code className="px-2 py-0.5 bg-[var(--surface)] rounded text-sky-300 font-mono text-[11px] select-all border border-[var(--border)]">
                                            {resolvedSteamcmdPath}
                                        </code>
                                    </div>
                                    {resolvedSteamcmdPath.includes('ARKServerManager') && !savedSteamcmdPath?.value && (
                                        <span className="text-[11px] text-[#e5933a] font-medium bg-[#e5933a]/15 px-2.5 py-0.5 rounded-full border border-[#e5933a]/30 flex items-center gap-1.5">
                                            {t('settings.integrations.autoFallback', 'Auto-fallback active')}
                                        </span>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Section 2: Steam & Modding Integration Keys */}
                    <div className="space-y-5 pt-2">
                        <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-muted)] px-1">
                            <Key className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                            <span>{t('settings.integrations.keysSection', 'Steam & modding integration keys')}</span>
                        </div>

                        {/* Steam Web API Key */}
                        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6 transition-colors">
                            <div className="flex items-start justify-between gap-4 mb-5">
                                <div className="flex items-start gap-3.5">
                                    <div className="p-2.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-sky-400 shrink-0">
                                        <Key className="w-5 h-5" strokeWidth={1.5} />
                                    </div>
                                    <div>
                                        <div className="flex items-center gap-2 flex-wrap">
                                            <h2 className="text-lg font-semibold text-[var(--text-primary)]">Steam Web API Key</h2>
                                            {steamApiKey ? (
                                                <span className="px-2 py-0.5 rounded-full bg-[#30a46c]/15 border border-[#30a46c]/30 text-[#4cc38a] text-[11px] font-medium flex items-center gap-1">
                                                    <CheckCircle className="w-3 h-3" strokeWidth={1.5} /> {t('settings.integrations.configured', 'Configured')}
                                                </span>
                                            ) : (
                                                <span className="px-2 py-0.5 rounded-full bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-muted)] text-[11px] font-medium">
                                                    {t('common.optional', 'Optional')}
                                                </span>
                                            )}
                                        </div>
                                        <p className="text-sm text-[var(--text-secondary)] mt-0.5">
                                            {t('settings.integrations.steamKeyDesc', 'Used for checking software updates and querying Steam Workshop metadata.')}
                                        </p>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => openUrl('https://steamcommunity.com/dev/apikey')}
                                    className="flex items-center gap-1.5 px-3.5 h-9 bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg text-xs font-semibold transition-colors shrink-0 cursor-pointer"
                                >
                                    <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    <span>{t('settings.integrations.getSteamKey', 'Get Steam key')}</span>
                                </button>
                            </div>

                            <div className="space-y-3">
                                <div>
                                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                        Steam Web API Key
                                    </label>
                                    <div className="relative flex items-center">
                                        <Lock className="absolute left-3.5 w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                        <input
                                            type={showSteamKey ? 'text' : 'password'}
                                            value={steamApiKey}
                                            onChange={(e) => setSteamApiKey(e.target.value)}
                                            placeholder={t('settings.integrations.steamKeyPlaceholder', 'Enter your 32-character Steam Web API key')}
                                            className="w-full pl-10 pr-24 h-10 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] font-mono text-xs focus:outline-none focus:border-[var(--accent)] placeholder-[var(--text-muted)] transition-colors"
                                        />
                                        <div className="absolute right-2 flex items-center gap-1">
                                            {steamApiKey && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleCopyText(steamApiKey, 'steam')}
                                                    className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-md transition-colors cursor-pointer"
                                                    title={t('settings.integrations.copyKey', 'Copy key')}
                                                >
                                                    {copiedField === 'steam' ? <Check className="w-3.5 h-3.5 text-[#4cc38a]" strokeWidth={1.5} /> : <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />}
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => setShowSteamKey(!showSteamKey)}
                                                className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-md transition-colors cursor-pointer"
                                            >
                                                {showSteamKey ? <EyeOff className="w-4 h-4" strokeWidth={1.5} /> : <Eye className="w-4 h-4" strokeWidth={1.5} />}
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* CurseForge API Key */}
                        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6 transition-colors">
                            <div className="flex items-start justify-between gap-4 mb-5">
                                <div className="flex items-start gap-3.5">
                                    <div className="p-2.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-amber-400 shrink-0">
                                        <Key className="w-5 h-5" strokeWidth={1.5} />
                                    </div>
                                    <div>
                                        <div className="flex items-center gap-2 flex-wrap">
                                            <h2 className="text-lg font-semibold text-[var(--text-primary)]">CurseForge API Key</h2>
                                            {keyStatus === 'valid' ? (
                                                <span className="px-2 py-0.5 rounded-full bg-[#30a46c]/15 border border-[#30a46c]/30 text-[#4cc38a] text-[11px] font-medium flex items-center gap-1">
                                                    <CheckCircle className="w-3 h-3" strokeWidth={1.5} /> {t('settings.integrations.verified', 'Verified')}
                                                </span>
                                            ) : curseforgeApiKey ? (
                                                <span className="px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/30 text-sky-400 text-[11px] font-medium flex items-center gap-1">
                                                    <CheckCircle className="w-3 h-3" strokeWidth={1.5} /> {t('settings.integrations.configured', 'Configured')}
                                                </span>
                                            ) : (
                                                <span className="px-2 py-0.5 rounded-full bg-[#e5933a]/15 border border-[#e5933a]/30 text-[#e5933a] text-[11px] font-medium flex items-center gap-1">
                                                    <AlertCircle className="w-3 h-3" strokeWidth={1.5} /> {t('settings.integrations.requiredForModSearch', 'Required for mod search')}
                                                </span>
                                            )}
                                        </div>
                                        <p className="text-sm text-[var(--text-secondary)] mt-0.5">
                                            {t('settings.integrations.curseforgeKeyDesc', 'Required for searching and installing ARK: Survival Ascended mods via CurseForge API.')}
                                        </p>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => openUrl('https://console.curseforge.com')}
                                    className="flex items-center gap-1.5 px-3.5 h-9 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg text-xs font-semibold transition-colors shrink-0 cursor-pointer"
                                >
                                    <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    <span>{t('settings.integrations.getCurseforgeKey', 'Get CurseForge key')}</span>
                                </button>
                            </div>

                            <div className="space-y-3">
                                <div>
                                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                        CurseForge API Key ($2a$10...)
                                    </label>
                                    <div className="relative flex items-center">
                                        <Lock className="absolute left-3.5 w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                        <input
                                            type={showCurseforgeKey ? 'text' : 'password'}
                                            value={curseforgeApiKey}
                                            onChange={(e) => {
                                                setCurseforgeApiKey(e.target.value);
                                                setKeyStatus('idle');
                                            }}
                                            placeholder={t('settings.integrations.curseforgeKeyPlaceholder', 'Enter your CurseForge API key ($2a$10...)')}
                                            className="w-full pl-10 pr-24 h-10 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] font-mono text-xs focus:outline-none focus:border-amber-500/60 placeholder-[var(--text-muted)] transition-colors"
                                        />
                                        <div className="absolute right-2 flex items-center gap-1">
                                            {curseforgeApiKey && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleCopyText(curseforgeApiKey, 'curseforge')}
                                                    className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-md transition-colors cursor-pointer"
                                                    title={t('settings.integrations.copyKey', 'Copy key')}
                                                >
                                                    {copiedField === 'curseforge' ? <Check className="w-3.5 h-3.5 text-[#4cc38a]" strokeWidth={1.5} /> : <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />}
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => setShowCurseforgeKey(!showCurseforgeKey)}
                                                className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-md transition-colors cursor-pointer"
                                            >
                                                {showCurseforgeKey ? <EyeOff className="w-4 h-4" strokeWidth={1.5} /> : <Eye className="w-4 h-4" strokeWidth={1.5} />}
                                            </button>
                                        </div>
                                    </div>
                                </div>

                                {curseforgeApiKey && (
                                    <button
                                        type="button"
                                        onClick={verifyKey}
                                        disabled={isVerifying}
                                        className={cn(
                                            "w-full flex items-center justify-center gap-2 px-4 h-9 rounded-lg font-medium transition-colors text-xs cursor-pointer",
                                            keyStatus === 'valid'
                                                ? "bg-[#30a46c]/15 text-[#4cc38a] border border-[#30a46c]/30"
                                                : keyStatus === 'invalid'
                                                    ? "bg-red-500/15 text-red-400 border border-red-500/30"
                                                    : "bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)]"
                                        )}
                                    >
                                        {isVerifying ? (
                                            <>
                                                <RefreshCw className="w-3.5 h-3.5 animate-spin text-sky-400" strokeWidth={1.5} />
                                                <span>{t('settings.integrations.verifyingKey', 'Verifying API key with CurseForge servers...')}</span>
                                            </>
                                        ) : keyStatus === 'valid' ? (
                                            <>
                                                <CheckCircle className="w-3.5 h-3.5 text-[#4cc38a]" strokeWidth={1.5} />
                                                <span>{t('settings.integrations.keyVerified', 'Key verified and active')}</span>
                                            </>
                                        ) : keyStatus === 'invalid' ? (
                                            <>
                                                <AlertCircle className="w-3.5 h-3.5 text-red-400" strokeWidth={1.5} />
                                                <span>{t('settings.integrations.keyInvalid', 'Invalid API key - check and retry')}</span>
                                            </>
                                        ) : (
                                            <>
                                                <RefreshCw className="w-3.5 h-3.5 text-amber-400" strokeWidth={1.5} />
                                                <span>{t('settings.integrations.testKey', 'Test & verify CurseForge key')}</span>
                                            </>
                                        )}
                                    </button>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Section 3: Infinity AI Assistant Engine */}
                    <div className="space-y-5 pt-2">
                        <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-muted)] px-1">
                            <Bot className="w-4 h-4 text-[#4cc38a]" strokeWidth={1.5} />
                            <span>{t('settings.integrations.aiSection', 'Infinity AI assistant engine')}</span>
                        </div>

                        {/* AI Provider Selection Cards */}
                        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6">
                            <div className="flex items-start gap-3.5 mb-5">
                                <div className="p-2.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[#4cc38a] shrink-0">
                                    <Bot className="w-5 h-5" strokeWidth={1.5} />
                                </div>
                                <div className="flex-1">
                                    <h2 className="text-lg font-semibold text-[var(--text-primary)] mb-0.5">{t('settings.integrations.aiProvider', 'AI engine provider')}</h2>
                                    <p className="text-sm text-[var(--text-secondary)]">
                                        {t('settings.integrations.aiProviderDesc', 'Choose between NVIDIA cloud models or a local LM Studio server for server management assistance.')}
                                    </p>
                                </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <button
                                    type="button"
                                    onClick={() => handleSelectProvider('nvidia')}
                                    className={cn(
                                        "text-left p-4 rounded-lg border transition-colors cursor-pointer",
                                        aiProvider === 'nvidia'
                                            ? "bg-[#30a46c]/10 border-[#30a46c]/40"
                                            : "bg-[var(--bg-deep)] border-[var(--border)] hover:border-[var(--border-hover)]"
                                    )}
                                >
                                    <div className="flex items-center justify-between mb-1.5">
                                        <div className="flex items-center gap-2">
                                            <div className="p-1.5 rounded-md bg-[var(--surface)] text-[#4cc38a] border border-[var(--border)]">
                                                <Bot className="w-4 h-4" strokeWidth={1.5} />
                                            </div>
                                            <span className="font-semibold text-sm text-[var(--text-primary)]">NVIDIA Cloud API</span>
                                        </div>
                                        {aiProvider === 'nvidia' && (
                                            <span className="px-2 py-0.5 rounded-full bg-[#30a46c]/15 text-[#4cc38a] text-[10px] font-medium border border-[#30a46c]/30">
                                                {t('common.active', 'Active')}
                                            </span>
                                        )}
                                    </div>
                                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                        {t('settings.integrations.nvidiaDesc', 'Llama 3.1 and Nemotron models powered by NVIDIA NIM cloud architecture.')}
                                    </p>
                                </button>

                                <button
                                    type="button"
                                    onClick={() => handleSelectProvider('lmstudio')}
                                    className={cn(
                                        "text-left p-4 rounded-lg border transition-colors cursor-pointer",
                                        aiProvider === 'lmstudio'
                                            ? "bg-sky-500/10 border-sky-500/40"
                                            : "bg-[var(--bg-deep)] border-[var(--border)] hover:border-[var(--border-hover)]"
                                    )}
                                >
                                    <div className="flex items-center justify-between mb-1.5">
                                        <div className="flex items-center gap-2">
                                            <div className="p-1.5 rounded-md bg-[var(--surface)] text-sky-400 border border-[var(--border)]">
                                                <Cpu className="w-4 h-4" strokeWidth={1.5} />
                                            </div>
                                            <span className="font-semibold text-sm text-[var(--text-primary)]">{t('settings.integrations.localLmStudio', 'Local LM Studio')}</span>
                                        </div>
                                        {aiProvider === 'lmstudio' && (
                                            <span className="px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-400 text-[10px] font-medium border border-sky-500/30">
                                                {t('common.active', 'Active')}
                                            </span>
                                        )}
                                    </div>
                                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                        {t('settings.integrations.lmStudioDesc', 'Offline private LLM running directly on your local GPU/CPU hardware.')}
                                    </p>
                                </button>
                            </div>
                        </div>

                        {/* NVIDIA AI API Key Details */}
                        {aiProvider === 'nvidia' && (
                            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6">
                                <div className="flex items-start justify-between gap-4 mb-5">
                                    <div className="flex items-start gap-3.5">
                                        <div className="p-2.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[#4cc38a] shrink-0">
                                            <Bot className="w-5 h-5" strokeWidth={1.5} />
                                        </div>
                                        <div>
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <h2 className="text-lg font-semibold text-[var(--text-primary)]">NVIDIA NIM API Key</h2>
                                                {nvidiaApiKey ? (
                                                    <span className="px-2 py-0.5 rounded-full bg-[#30a46c]/15 border border-[#30a46c]/30 text-[#4cc38a] text-[11px] font-medium flex items-center gap-1">
                                                        <CheckCircle className="w-3 h-3" strokeWidth={1.5} /> {t('settings.integrations.configured', 'Configured')}
                                                    </span>
                                                ) : (
                                                    <span className="px-2 py-0.5 rounded-full bg-[#e5933a]/15 border border-[#e5933a]/30 text-[#e5933a] text-[11px] font-medium flex items-center gap-1">
                                                        <AlertCircle className="w-3 h-3" strokeWidth={1.5} /> {t('settings.integrations.keyNeeded', 'Key needed')}
                                                    </span>
                                                )}
                                            </div>
                                            <p className="text-sm text-[var(--text-secondary)] mt-0.5">
                                                {t('settings.integrations.nvidiaKeyDesc', 'Required for Infinity AI to assist with server optimizations and logs.')}
                                            </p>
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => openUrl('https://build.nvidia.com/')}
                                        className="flex items-center gap-1.5 px-3.5 h-9 bg-[#30a46c] hover:bg-[#38b87b] text-slate-950 rounded-lg text-xs font-semibold transition-colors shrink-0 cursor-pointer"
                                    >
                                        <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        <span>{t('settings.integrations.getNvidiaKey', 'Get NVIDIA key')}</span>
                                    </button>
                                </div>

                                <div className="space-y-3">
                                    <div>
                                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                            NVIDIA API Key (nvapi-...)
                                        </label>
                                        <div className="relative flex items-center">
                                            <Lock className="absolute left-3.5 w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                            <input
                                                type={showNvidiaKey ? 'text' : 'password'}
                                                value={nvidiaApiKey}
                                                onChange={(e) => setNvidiaApiKey(e.target.value)}
                                                placeholder="nvapi-..."
                                                className="w-full pl-10 pr-24 h-10 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] font-mono text-xs focus:outline-none focus:border-[#30a46c] placeholder-[var(--text-muted)] transition-colors"
                                            />
                                            <div className="absolute right-2 flex items-center gap-1">
                                                {nvidiaApiKey && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleCopyText(nvidiaApiKey, 'nvidia')}
                                                        className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-md transition-colors cursor-pointer"
                                                        title={t('settings.integrations.copyKey', 'Copy key')}
                                                    >
                                                        {copiedField === 'nvidia' ? <Check className="w-3.5 h-3.5 text-[#4cc38a]" strokeWidth={1.5} /> : <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />}
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    onClick={() => setShowNvidiaKey(!showNvidiaKey)}
                                                    className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-md transition-colors cursor-pointer"
                                                >
                                                    {showNvidiaKey ? <EyeOff className="w-4 h-4" strokeWidth={1.5} /> : <Eye className="w-4 h-4" strokeWidth={1.5} />}
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Local LM Studio Configuration */}
                        {aiProvider === 'lmstudio' && (
                            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6 space-y-5">
                                <div className="flex items-start gap-3.5">
                                    <div className="p-2.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-sky-400 shrink-0">
                                        <Terminal className="w-5 h-5" strokeWidth={1.5} />
                                    </div>
                                    <div>
                                        <h2 className="text-lg font-semibold text-[var(--text-primary)]">{t('settings.integrations.lmEndpoint', 'LM Studio local server endpoint')}</h2>
                                        <p className="text-sm text-[var(--text-secondary)] mt-0.5">
                                            {t('settings.integrations.lmEndpointDesc', 'Connect to your locally running LM Studio HTTP server (http://localhost:1234/v1).')}
                                        </p>
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div>
                                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                            {t('settings.integrations.baseUrl', 'Server base URL')}
                                        </label>
                                        <div className="relative flex items-center">
                                            <Globe className="absolute left-3.5 w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                            <input
                                                type="text"
                                                value={lmStudioBaseUrl}
                                                onChange={(e) => setLmStudioBaseUrl(e.target.value)}
                                                onBlur={() => setSetting('lmstudio_base_url', lmStudioBaseUrl).catch(() => { })}
                                                placeholder="http://localhost:1234/v1"
                                                className="w-full pl-10 pr-4 h-10 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] font-mono text-xs focus:outline-none focus:border-[var(--accent)] transition-colors"
                                            />
                                        </div>
                                    </div>

                                    <div>
                                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                            {t('settings.integrations.apiToken', 'API token (optional)')}
                                        </label>
                                        <div className="relative flex items-center">
                                            <Lock className="absolute left-3.5 w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                            <input
                                                type={showLmStudioKey ? 'text' : 'password'}
                                                value={lmStudioApiKey}
                                                onChange={(e) => setLmStudioApiKey(e.target.value)}
                                                onBlur={() => setSetting('lmstudio_api_key', lmStudioApiKey).catch(() => { })}
                                                placeholder={t('settings.integrations.apiTokenPlaceholder', 'Leave blank for local server')}
                                                className="w-full pl-10 pr-11 h-10 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] font-mono text-xs focus:outline-none focus:border-[var(--accent)] transition-colors"
                                            />
                                            <button
                                                type="button"
                                                onClick={() => setShowLmStudioKey(!showLmStudioKey)}
                                                className="absolute right-3 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                            >
                                                {showLmStudioKey ? <EyeOff className="w-4 h-4" strokeWidth={1.5} /> : <Eye className="w-4 h-4" strokeWidth={1.5} />}
                                            </button>
                                        </div>
                                    </div>
                                </div>

                                <div>
                                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                        {t('settings.integrations.modelName', 'Loaded model name')}
                                    </label>
                                    <div className="flex gap-2">
                                        <input
                                            type="text"
                                            value={lmStudioModel}
                                            onChange={(e) => setLmStudioModel(e.target.value)}
                                            onBlur={() => setSetting('lmstudio_model', lmStudioModel).catch(() => { })}
                                            placeholder={t('settings.integrations.modelPlaceholder', 'Auto-detect or enter model id')}
                                            list="lmstudio-models"
                                            className="flex-1 px-3.5 h-10 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] font-mono text-xs focus:outline-none focus:border-[var(--accent)] transition-colors"
                                        />
                                        <datalist id="lmstudio-models">
                                            {lmStudioModels.map((m) => <option key={m} value={m} />)}
                                        </datalist>
                                        <button
                                            type="button"
                                            onClick={handleProbeLmStudio}
                                            disabled={lmStudioProbing}
                                            className="flex items-center gap-2 px-4 h-10 bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                                        >
                                            <RefreshCw className={cn("w-3.5 h-3.5", lmStudioProbing && "animate-spin")} strokeWidth={1.5} />
                                            <span>{t('settings.integrations.detectModels', 'Detect models')}</span>
                                        </button>
                                    </div>
                                </div>

                                {lmStudioModels.length > 0 && (
                                    <div className="bg-sky-500/10 border border-sky-500/30 rounded-lg p-3.5 flex items-center gap-2.5 text-xs text-sky-400 font-medium">
                                        <CheckCircle className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                        <span className="tabular-nums">{t('settings.integrations.lmConnected', { count: lmStudioModels.length, defaultValue: `Connected to LM Studio - ${lmStudioModels.length} active model(s) detected.` })}</span>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                </div>
            ) : activeTab === 'firewall' ? (
                <div className="space-y-6">
                    <FirewallSettings />
                </div>
            ) : activeTab === 'updates' ? (
                <div className="space-y-6">
                    {/* Check for Updates */}
                    <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6">
                        <div className="flex items-start gap-4 mb-6">
                            <div className="p-3 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[#4cc38a] shrink-0">
                                <RefreshCw className={cn("w-6 h-6", isCheckingUpdates && "animate-spin")} strokeWidth={1.5} />
                            </div>
                            <div className="flex-1">
                                <h2 className="text-lg font-semibold text-[var(--text-primary)]">{t('settings.updatesTab.checkForUpdates', 'Software updates')}</h2>
                                <div className="flex items-center gap-2.5 mt-1.5">
                                    <span className="text-xs text-[var(--text-secondary)]">{t('settings.updatesTab.currentVersion', 'Current version:')}</span>
                                    <span className="px-2 py-0.5 rounded bg-[var(--bg-deep)] border border-[var(--border)] text-[#4cc38a] font-mono tabular-nums text-xs">v{currentVersion}</span>
                                </div>
                            </div>
                        </div>

                        <div className="flex flex-col sm:flex-row items-center gap-3 mb-6">
                            <button
                                type="button"
                                onClick={handleCheckForUpdates}
                                disabled={isCheckingUpdates}
                                className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 h-10 bg-[#30a46c] hover:bg-[#38b87b] text-slate-950 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed text-xs font-semibold cursor-pointer"
                            >
                                <Download className="w-4 h-4" strokeWidth={1.5} />
                                {isCheckingUpdates ? t('settings.updatesTab.checking', 'Checking servers...') : t('settings.updatesTab.checkNow', 'Check now')}
                            </button>

                            {updateCheckResult && (
                                <div className={cn(
                                    "flex items-center gap-2.5 px-4 h-10 rounded-lg border w-full sm:w-auto text-xs font-medium",
                                    updateCheckKind === 'available'
                                        ? "bg-sky-500/10 border-sky-500/30 text-sky-400"
                                        : updateCheckKind === 'latest'
                                            ? "bg-[#30a46c]/15 border-[#30a46c]/30 text-[#4cc38a]"
                                            : "bg-red-500/10 border-red-500/30 text-red-400"
                                )}>
                                    {updateCheckKind === 'available' ? (
                                        <Download className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                    ) : updateCheckKind === 'latest' ? (
                                        <CheckCircle className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                    ) : (
                                        <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                    )}
                                    <span>{updateCheckResult}</span>
                                </div>
                            )}
                        </div>

                        {/* Persistent Last Error Banner */}
                        {updateSettings?.lastError && (
                            <div className="flex items-start gap-3 bg-red-500/10 border border-red-500/25 rounded-lg p-4 text-red-400 text-xs mt-4">
                                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.5} />
                                <div className="flex-1">
                                    <p className="font-semibold text-red-300 mb-0.5">{t('settings.updatesTab.lastError', 'Last update error')}</p>
                                    <p className="leading-relaxed">{updateSettings.lastError}</p>
                                    {updateSettings.lastError.includes('signature') && (
                                        <button
                                            type="button"
                                            onClick={() => openUrl(getReleasesUrl())}
                                            className="flex items-center gap-1.5 mt-2.5 px-3 py-1.5 bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 rounded-md text-red-300 hover:text-white transition-colors text-xs font-medium cursor-pointer"
                                        >
                                            <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
                                            {t('settings.updatesTab.downloadManually', 'Download from GitHub Releases')}
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setUpdateSettings({ lastError: null });
                                            setUpdateSettingsState(prev => prev ? { ...prev, lastError: null } : getUpdateSettings());
                                        }}
                                        className="text-xs text-red-400/75 hover:text-red-300 mt-2 underline transition-colors cursor-pointer"
                                    >
                                        {t('settings.updatesTab.dismissError', 'Dismiss')}
                                    </button>
                                </div>
                            </div>
                        )}
                        {/* Update Settings */}
                        <div className="border-t border-[var(--border)] pt-5 mt-5">
                            <div className="flex items-center justify-between gap-4">
                                <div className="flex items-center gap-3">
                                    <div className="p-2 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[var(--text-secondary)]">
                                        <Clock className="w-4 h-4" strokeWidth={1.5} />
                                    </div>
                                    <div>
                                        <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                                            {t('settings.updatesTab.autoUpdate', 'Automatic background updates')}
                                        </h3>
                                        <p className="text-xs text-[var(--text-secondary)]">
                                            {t('settings.updatesTab.autoUpdateDesc', 'Download and prepare updates in the background.')}
                                        </p>
                                    </div>
                                </div>

                                <button
                                    type="button"
                                    onClick={handleAutoUpdateToggle}
                                    className={cn(
                                        "relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer shrink-0",
                                        updateSettings?.autoUpdate ? "bg-sky-500" : "bg-[var(--surface-hover)]"
                                    )}
                                >
                                    <span
                                        className={cn(
                                            "inline-block h-4 w-4 transform rounded-full bg-white transition-transform",
                                            updateSettings?.autoUpdate ? "translate-x-6" : "translate-x-1"
                                        )}
                                    />
                                </button>
                            </div>
                        </div>

                        {/* Update Channel Selector */}
                        <div className="border-t border-[var(--border)] pt-5 mt-5">
                            <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-1">
                                {t('settings.updatesTab.updateChannel', 'Update channel')}
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)] mb-4">
                                {t('settings.updatesTab.channelDesc', 'Select which update stream you receive. Beta and Nightly builds get changes earlier.')}
                            </p>
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                                {[
                                    { id: 'release', name: t('settings.updatesTab.releaseChannel', 'Stable release'), desc: t('settings.updatesTab.releaseDesc', 'Recommended for production servers. Tested and verified.'), color: 'sky' },
                                    { id: 'beta', name: t('settings.updatesTab.betaChannel', 'Beta build'), desc: t('settings.updatesTab.betaDesc', 'Pre-release builds for early testing of upcoming updates.'), color: 'amber' },
                                    { id: 'nightly', name: t('settings.updatesTab.nightlyChannel', 'Nightly build'), desc: t('settings.updatesTab.nightlyDesc', 'Automated daily builds for testing experimental changes.'), color: 'rose' },
                                ].map((channel) => {
                                    const isSelected = (updateSettings?.updateChannel || 'release') === channel.id;
                                    return (
                                        <button
                                            key={channel.id}
                                            type="button"
                                            onClick={() => handleUpdateChannelChange(channel.id as any)}
                                            className={cn(
                                                "p-4 rounded-lg border text-left transition-colors flex flex-col justify-between h-full cursor-pointer",
                                                isSelected
                                                    ? channel.id === 'release' ? 'bg-sky-500/10 border-sky-500/40 text-[var(--text-primary)]'
                                                        : channel.id === 'beta' ? 'bg-amber-500/10 border-amber-500/40 text-[var(--text-primary)]'
                                                            : 'bg-red-500/10 border-red-500/40 text-[var(--text-primary)]'
                                                    : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)]'
                                            )}
                                        >
                                            <div>
                                                <div className="flex items-center justify-between mb-1.5">
                                                    <span className="font-semibold text-xs text-[var(--text-primary)]">{channel.name}</span>
                                                    {isSelected && (
                                                        <span className={cn(
                                                            "w-2 h-2 rounded-full",
                                                            channel.id === 'release' ? "bg-sky-400" :
                                                                channel.id === 'beta' ? "bg-amber-400" : "bg-red-400"
                                                        )} />
                                                    )}
                                                </div>
                                                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{channel.desc}</p>
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    </div>

                    {/* Update History */}
                    <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6">
                        <div className="flex items-center justify-between mb-5 flex-wrap gap-3">
                            <h2 className="text-lg font-semibold text-[var(--text-primary)] flex items-center gap-2.5">
                                <div className="p-2 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-sky-400">
                                    <History className="w-4 h-4" strokeWidth={1.5} />
                                </div>
                                {t('settings.integrations.updateHistory', 'Update history')}
                            </h2>
                            {updateHistory.length > 0 && (
                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={handleClearSkipped}
                                        className="text-xs px-3 h-8 rounded-lg bg-[var(--bg-deep)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] border border-[var(--border)] transition-colors font-medium cursor-pointer"
                                    >
                                        {t('settings.updatesTab.clearSkipped', 'Clear skipped versions')}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handleResetUpdateCache}
                                        className="text-xs px-3 h-8 rounded-lg bg-red-500/10 text-red-400 hover:bg-red-500/20 border border-red-500/25 transition-colors font-medium flex items-center gap-1.5 cursor-pointer"
                                    >
                                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        {t('settings.updatesTab.resetCache', 'Reset update cache')}
                                    </button>
                                </div>
                            )}
                        </div>

                        {updateHistory.length === 0 ? (
                            <div className="flex flex-col items-center justify-center py-10 text-[var(--text-muted)] border border-dashed border-[var(--border)] rounded-lg bg-[var(--bg-deep)]">
                                <History className="w-6 h-6 opacity-60 mb-2" strokeWidth={1.5} />
                                <p className="text-sm font-medium text-[var(--text-secondary)]">{t('settings.updatesTab.noHistory', 'No update history yet')}</p>
                                <p className="text-xs mt-1">{t('settings.integrations.updateHistoryEmpty', 'Updates appear here once installed or skipped.')}</p>
                            </div>
                        ) : (
                            <div className="space-y-2.5 max-h-[28rem] overflow-y-auto custom-scrollbar pr-1">
                                {updateHistory.slice(0, 10).map((entry, i) => (
                                    <div
                                        key={entry.id}
                                        className="flex items-center justify-between bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] rounded-lg p-3.5 border border-[var(--border)] transition-colors group"
                                    >
                                        <div className="flex items-center gap-3">
                                            <div className={cn(
                                                "p-2 rounded-lg border",
                                                entry.action === 'installed'
                                                    ? 'bg-[#30a46c]/10 text-[#4cc38a] border-[#30a46c]/25'
                                                    : entry.action === 'skipped'
                                                        ? 'bg-[#e5933a]/10 text-[#e5933a] border-[#e5933a]/25'
                                                        : 'bg-red-500/10 text-red-400 border-red-500/25'
                                            )}>
                                                {entry.action === 'installed' ? (
                                                    <CheckCircle className="w-4 h-4" strokeWidth={1.5} />
                                                ) : entry.action === 'skipped' ? (
                                                    <Clock className="w-4 h-4" strokeWidth={1.5} />
                                                ) : (
                                                    <AlertCircle className="w-4 h-4" strokeWidth={1.5} />
                                                )}
                                            </div>
                                            <div>
                                                <div className="flex items-center gap-2">
                                                    <span className="font-semibold text-[var(--text-primary)] font-mono tabular-nums text-sm">v{entry.version}</span>
                                                    {i === 0 && entry.action === 'installed' && (
                                                        <span className="px-2 py-0.5 text-[10px] font-medium bg-[#30a46c]/15 text-[#4cc38a] rounded-full border border-[#30a46c]/30">{t('settings.integrations.current', 'Current')}</span>
                                                    )}
                                                </div>
                                                <div className="text-xs text-[var(--text-secondary)] capitalize mt-0.5 flex items-center gap-1.5">
                                                    <span className={cn(
                                                        "w-1.5 h-1.5 rounded-full",
                                                        entry.action === 'installed' ? "bg-[#4cc38a]" :
                                                            entry.action === 'skipped' ? "bg-[#e5933a]" : "bg-red-400"
                                                    )} />
                                                    {t(`settings.integrations.historyAction.${entry.action}`, entry.action)}
                                                </div>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-3">
                                            <div className="text-right">
                                                <div className="text-xs font-medium text-[var(--text-secondary)] tabular-nums">
                                                    {formatRelativeTime(entry.date)}
                                                </div>
                                                <div className="text-[11px] text-[var(--text-muted)] tabular-nums mt-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                                                    {new Date(entry.date).toLocaleDateString()}
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-1.5">
                                                {entry.action === 'installed' && entry.version !== currentVersion && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleRollback(entry.version)}
                                                        className="px-2.5 h-8 bg-[#e5933a]/10 text-[#e5933a] hover:bg-[#e5933a] hover:text-slate-950 border border-[#e5933a]/25 rounded-md transition-colors text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                                                        title={t('settings.integrations.rollbackTo', { version: entry.version, defaultValue: `Rollback to v${entry.version}` })}
                                                    >
                                                        <Undo2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                        {t('settings.integrations.rollback', 'Rollback')}
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    onClick={() => handleRemoveHistoryEntry(entry.id)}
                                                    className="p-1.5 bg-red-500/10 text-red-400 hover:bg-red-500 hover:text-white border border-red-500/20 rounded-md transition-colors cursor-pointer"
                                                    title={t('settings.integrations.removeFromHistory', 'Remove from history')}
                                                >
                                                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Rollback / Previous Versions */}
                    <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6">
                        <h2 className="text-lg font-semibold text-[var(--text-primary)] mb-2 flex items-center gap-2.5">
                            <span className="bg-[var(--bg-deep)] border border-[var(--border)] p-1.5 rounded-lg text-[#e5933a]">
                                <Undo2 className="w-4 h-4" strokeWidth={1.5} />
                            </span>
                            {t('settings.updatesTab.previousVersions', 'Previous versions')}
                        </h2>
                        <p className="text-sm text-[var(--text-secondary)] mb-4">
                            {t('settings.updatesTab.previousDesc', 'View previous releases and download older versions from the GitHub repository.')}
                        </p>
                        <div className="flex flex-wrap items-center gap-3">
                            <button
                                type="button"
                                onClick={() => openUrl(getReleasesUrl())}
                                className="flex items-center gap-2 px-4 h-9 bg-[#e5933a] hover:bg-amber-400 text-slate-950 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                            >
                                <ExternalLink className="w-4 h-4" strokeWidth={1.5} />
                                {t('settings.updatesTab.viewReleases', 'View releases on GitHub')}
                            </button>
                            <button
                                type="button"
                                onClick={handleUninstall}
                                className="flex items-center gap-2 px-4 h-9 bg-red-500/10 text-red-400 hover:bg-red-500 hover:text-white border border-red-500/25 rounded-lg transition-colors text-xs font-medium cursor-pointer"
                            >
                                <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                                {t('settings.integrations.uninstallManager', 'Uninstall server manager')}
                            </button>
                        </div>
                    </div>

                    {/* Troubleshooting & Log Diagnostics */}
                    <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6">
                        <h2 className="text-lg font-semibold text-[var(--text-primary)] mb-2 flex items-center gap-2.5">
                            <span className="bg-[var(--bg-deep)] border border-[var(--border)] p-1.5 rounded-lg text-red-400">
                                <Terminal className="w-4 h-4" strokeWidth={1.5} />
                            </span>
                            {t('settings.diagnosticsTab.title', 'Troubleshooting & diagnostics')}
                        </h2>
                        <p className="text-sm text-[var(--text-secondary)] mb-4">
                            {t('settings.diagnosticsTab.desc', 'Examine application logs and open the log directory to diagnose startup or update issues.')}
                        </p>
                        <div className="flex flex-col sm:flex-row gap-3">
                            <button
                                type="button"
                                onClick={handleOpenLogsFolder}
                                className="flex items-center justify-center gap-2 px-4 h-9 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] rounded-lg text-xs font-medium transition-colors cursor-pointer"
                            >
                                <FolderOpen className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                                {t('settings.diagnosticsTab.openFolder', 'Open logs folder')}
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setIsViewLogOpen(true);
                                    loadLogContent();
                                }}
                                className="flex items-center justify-center gap-2 px-4 h-9 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] rounded-lg text-xs font-medium transition-colors cursor-pointer"
                            >
                                <FileText className="w-4 h-4 text-[var(--text-secondary)]" strokeWidth={1.5} />
                                {t('settings.diagnosticsTab.viewLog', 'View startup log')}
                            </button>
                        </div>
                    </div>
                </div>
            ) : activeTab === 'startup' ? (
                <StartupSettings
                    globalAutoStartEnabled={globalAutoStartEnabled}
                    setGlobalAutoStartEnabled={setGlobalAutoStartEnabled}
                    globalBootDelay={globalBootDelay}
                    setGlobalBootDelay={setGlobalBootDelay}
                    startMinimizedToTray={startMinimizedToTray}
                    setStartMinimizedToTray={setStartMinimizedToTray}
                    loopPreventionMaxCrashes={loopPreventionMaxCrashes}
                    setLoopPreventionMaxCrashes={setLoopPreventionMaxCrashes}
                    loopPreventionTimeWindowMins={loopPreventionTimeWindowMins}
                    setLoopPreventionTimeWindowMins={setLoopPreventionTimeWindowMins}
                    windowsStartupShortcut={windowsStartupShortcut}
                    setWindowsStartupShortcut={setWindowsStartupShortcut}
                    silentHeadlessStartup={silentHeadlessStartup}
                    setSilentHeadlessStartup={setSilentHeadlessStartup}
                />

            ) : activeTab === 'notifications' ? (
                <NotificationSettings />
            ) : activeTab === 'language' ? (
                <LanguageSettings />
            ) : activeTab === 'web_panel' ? (
                <WebPanelSettings />
            ) : null}

            {/* Floating Pop-Up Save Bar */}
            {(isDirty || isScrolled) && createPortal(
                <div className="fixed bottom-12 left-1/2 -translate-x-1/2 z-[90]">
                    <div className={cn(
                        'flex items-center gap-4 px-5 py-3 rounded-xl border shadow-xl transition-colors duration-150 bg-[var(--surface)]',
                        isDirty ? 'border-amber-500/40' : 'border-[var(--border-hover)]'
                    )}>
                        <div className="flex items-center gap-2.5">
                            <span className={cn(
                                'w-2 h-2 rounded-full shrink-0',
                                isDirty && !autoSaveEnabled ? 'bg-amber-500' : 'bg-[#4cc38a]'
                            )} />
                            <div>
                                <span className="text-xs font-medium text-[var(--text-primary)] block leading-tight">
                                    {autoSaveEnabled
                                        ? (autoSaveStatus === 'saving' ? t('settings.autoSaving', 'Saving changes') : t('settings.autoSaveActive', 'Auto-save enabled'))
                                        : isDirty
                                            ? t('settings.unsavedChanges', 'Unsaved changes')
                                            : t('settings.allSaved', 'Preferences saved')}
                                </span>
                                <span className="text-xs text-[var(--text-muted)] block">
                                    {autoSaveEnabled
                                        ? t('settings.autoSaveNotice', 'Changes save automatically')
                                        : isDirty
                                            ? t('settings.unsavedChangesDesc', 'Save to apply changes')
                                            : t('settings.savedNotice', 'Up to date')}
                                </span>
                            </div>
                        </div>

                        <div className="h-7 w-px bg-[var(--border)]" />

                        <div className="flex items-center gap-2">
                            {isDirty && !autoSaveEnabled && (
                                <button
                                    type="button"
                                    onClick={() => loadSettings()}
                                    disabled={isSaving}
                                    className="px-3 h-8 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-[6px] transition-colors disabled:opacity-50 cursor-pointer"
                                >
                                    {t('common.cancel', 'Cancel')}
                                </button>
                            )}

                            <button
                                type="button"
                                onClick={() => handleSave()}
                                disabled={isSaving || (!isDirty && !isVerifying)}
                                className={cn(
                                    'flex items-center gap-1.5 px-4 h-8 rounded-[6px] font-medium text-xs transition-colors disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer',
                                    isDirty && !autoSaveEnabled
                                        ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                                        : 'bg-[var(--bg-deep)] text-[var(--text-secondary)] border border-[var(--border)]'
                                )}
                            >
                                <Save className={cn('w-3.5 h-3.5', isSaving && 'animate-spin')} strokeWidth={1.5} />
                                <span>
                                    {isSaving
                                        ? t('common.saving', 'Saving')
                                        : (isDirty && !autoSaveEnabled)
                                            ? t('settings.saveUnsavedShort', 'Save changes')
                                            : t('common.saveSettings', 'Saved')}
                                </span>
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {/* Log Viewer Modal */}
            {blocker.state === 'blocked' && createPortal(
                <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
                    <div className="relative w-full max-w-md flex flex-col bg-[var(--surface)] border border-[var(--border-hover)] rounded-xl overflow-hidden shadow-2xl">
                        <div className="p-5 border-b border-[var(--border)]">
                            <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                <AlertCircle className="w-4 h-4 text-[#e5933a]" strokeWidth={1.5} />
                                {t('settings.unsaved.title', 'Unsaved changes')}
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)] mt-1.5">
                                {t('settings.unsaved.body', 'You have unsaved settings. Leaving this page will discard them.')}
                            </p>
                        </div>
                        <div className="flex flex-col sm:flex-row gap-2 p-4 bg-[var(--bg-deep)]">
                            <button
                                type="button"
                                onClick={() => blocker.reset?.()}
                                className="flex-1 px-3 h-9 rounded-lg bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-primary)] text-xs font-medium transition-colors cursor-pointer"
                            >
                                {t('settings.unsaved.stay', 'Stay')}
                            </button>
                            <button
                                type="button"
                                onClick={() => blocker.proceed?.()}
                                className="flex-1 px-3 h-9 rounded-lg bg-red-600/90 hover:bg-red-500 text-white text-xs font-medium transition-colors cursor-pointer"
                            >
                                {t('settings.unsaved.discard', 'Leave without saving')}
                            </button>
                            <button
                                type="button"
                                onClick={handleSaveAndLeave}
                                disabled={isSaving}
                                className="flex-1 px-3 h-9 rounded-lg bg-[#30a46c] hover:bg-[#38b87b] disabled:opacity-50 text-slate-950 text-xs font-semibold transition-colors cursor-pointer"
                            >
                                {isSaving ? t('common.saving', 'Saving...') : t('settings.unsaved.saveLeave', 'Save & leave')}
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {isViewLogOpen && createPortal(
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/65" role="dialog" aria-modal="true">
                    <div className="relative w-full max-w-5xl h-[85vh] flex flex-col bg-[var(--surface)] border border-[var(--border-hover)] rounded-2xl shadow-xl overflow-hidden">
                        {/* Header */}
                        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-5 border-b border-[var(--border)] bg-[var(--bg-deep)]">
                            <div>
                                <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                    <Terminal className="w-4 h-4 text-rose-500" strokeWidth={1.5} />
                                    <span>{t('settings.diagnosticsTab.modalTitle', 'Startup & Diagnostics Logs')}</span>
                                </h3>
                                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                    {t('settings.diagnosticsTab.modalSubtitle', 'Review active application state messages and errors.')}
                                </p>
                            </div>
                            <div className="flex items-center gap-2 self-stretch sm:self-auto justify-end">
                                {/* Search box */}
                                <div className="relative max-w-xs flex-1 sm:flex-initial">
                                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                    <input
                                        type="text"
                                        value={logSearch}
                                        onChange={(e) => setLogSearch(e.target.value)}
                                        placeholder={t('common.search', 'Search logs...')}
                                        className="w-full h-9 pl-9 pr-8 bg-[var(--input-background)] border border-[var(--input-border)] focus:border-[var(--border-hover)] rounded-lg text-[var(--text-primary)] placeholder-[var(--text-muted)] text-xs focus:outline-none transition-colors"
                                    />
                                    {logSearch && (
                                        <button
                                            onClick={() => setLogSearch('')}
                                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                        >
                                            <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        </button>
                                    )}
                                </div>

                                <button
                                    onClick={loadLogContent}
                                    disabled={logLoading}
                                    title={t('common.refresh', 'Refresh')}
                                    className="h-9 w-9 flex items-center justify-center bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg border border-[var(--border)] transition-colors disabled:opacity-50 cursor-pointer"
                                >
                                    <RefreshCw className={cn('w-4 h-4', logLoading && 'animate-spin')} strokeWidth={1.5} />
                                </button>

                                <button
                                    onClick={handleCopyLog}
                                    title={t('common.copy', 'Copy')}
                                    className="h-9 w-9 flex items-center justify-center bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg border border-[var(--border)] transition-colors cursor-pointer"
                                >
                                    {isCopied ? <Check className="w-4 h-4 text-emerald-500" strokeWidth={1.5} /> : <Copy className="w-4 h-4" strokeWidth={1.5} />}
                                </button>

                                <button
                                    onClick={() => {
                                        setIsViewLogOpen(false);
                                        setLogSearch('');
                                    }}
                                    className="h-9 w-9 flex items-center justify-center bg-[var(--surface)] hover:bg-rose-500/15 text-[var(--text-secondary)] hover:text-rose-500 rounded-lg border border-[var(--border)] hover:border-rose-500/30 transition-colors ml-1 cursor-pointer"
                                >
                                    <X className="w-4 h-4" strokeWidth={1.5} />
                                </button>
                            </div>
                        </div>

                        {/* Log Output Body */}
                        <div className="flex-1 overflow-auto p-5 bg-[var(--bg-deep)] font-mono text-xs leading-relaxed theme-scrollbar">
                            {logLoading ? (
                                <div className="flex flex-col items-center justify-center h-full text-[var(--text-secondary)] gap-3">
                                    <RefreshCw className="w-6 h-6 animate-spin text-sky-500" strokeWidth={1.5} />
                                    <p>{t('settings.diagnosticsTab.loadingLogs', 'Reading log file...')}</p>
                                </div>
                            ) : (
                                <div className="space-y-0.5">
                                    {(() => {
                                        const lines = logContent.split('\n');
                                        const filtered = lines.filter(line =>
                                            !logSearch || line.toLowerCase().includes(logSearch.toLowerCase())
                                        );

                                        if (filtered.length === 0) {
                                            return (
                                                <div className="text-[var(--text-muted)] text-center py-12">
                                                    {t('settings.diagnosticsTab.noMatches', 'No lines matching search query')}
                                                </div>
                                            );
                                        }

                                        return filtered.map((line, index) => {
                                            let lineClass = 'text-[var(--text-primary)]';
                                            if (line.toLowerCase().includes('error') || line.toLowerCase().includes('panic') || line.toLowerCase().includes('crashed')) {
                                                lineClass = 'text-rose-600 dark:text-[#e5484d] bg-rose-500/10 px-1 rounded';
                                            } else if (line.toLowerCase().includes('warn')) {
                                                lineClass = 'text-amber-600 dark:text-amber-400 bg-amber-500/10 px-1 rounded';
                                            } else if (line.toLowerCase().includes('info') || line.includes('----')) {
                                                lineClass = 'text-[var(--text-muted)]';
                                            }

                                            return (
                                                <div key={index} className={cn('hover:bg-[var(--surface-hover)] py-0.5 transition-colors whitespace-pre-wrap break-all', lineClass)}>
                                                    <span className="text-[var(--text-muted)] select-none mr-4 text-right inline-block w-8 tabular-nums">{index + 1}</span>
                                                    {line}
                                                </div>
                                            );
                                        });
                                    })()}
                                </div>
                            )}
                        </div>

                        {/* Footer / Status bar */}
                        <div className="px-5 py-3.5 bg-[var(--surface)] border-t border-[var(--border)] text-xs text-[var(--text-muted)] flex justify-between items-center">
                            <span>
                                {t('settings.diagnosticsTab.logLocation', 'Log path:')} <span className="font-mono text-[var(--text-secondary)] select-all">%APPDATA%\asa-manager\startup.log</span>
                            </span>
                            <span className="font-mono tabular-nums">
                                {t('settings.integrations.linesTotal', { count: logContent ? logContent.split('\n').length : 0, defaultValue: `${logContent ? logContent.split('\n').length : 0} lines total` })}
                            </span>
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
}
