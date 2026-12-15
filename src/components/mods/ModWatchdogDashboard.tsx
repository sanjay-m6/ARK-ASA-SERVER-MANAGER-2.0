import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ShieldAlert, Save, RefreshCw, Clock, ShieldCheck, Power } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import toast from 'react-hot-toast';

interface WatchdogConfig {
    server_id: number;
    enabled: boolean;
    polling_interval_minutes: number;
    safe_restart_mode: boolean;
    maintenance_windows: string[];
}

interface ModWatchdogDashboardProps {
    serverId: number | null;
}

export function ModWatchdogDashboard({ serverId }: ModWatchdogDashboardProps) {
    const { t } = useTranslation();
    const [config, setConfig] = useState<WatchdogConfig | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [isSaving, setIsSaving] = useState(false);

    useEffect(() => {
        if (serverId) {
            loadConfig(serverId);
        } else {
            setConfig(null);
        }
    }, [serverId]);

    const loadConfig = async (id: number) => {
        setIsLoading(true);
        try {
            const conf: WatchdogConfig = await invoke('get_watchdog_config', { serverId: id });
            setConfig(conf);
        } catch (error) {
            console.error('Failed to load watchdog config:', error);
            toast.error(t('modWatchdog.loadFailed', 'Failed to load Watchdog settings'));
        } finally {
            setIsLoading(false);
        }
    };

    const persistConfig = async (nextConfig: WatchdogConfig) => {
        if (!serverId) return;
        setIsSaving(true);
        try {
            await invoke('set_watchdog_config', { serverId, config: nextConfig });
            toast.success(t('modWatchdog.saved', 'Watchdog settings saved'));
            return true;
        } catch (error) {
            console.error('Failed to save watchdog config:', error);
            toast.error(t('modWatchdog.saveFailed', 'Failed to save Watchdog settings'));
            return false;
        } finally {
            setIsSaving(false);
        }
    };

    const handleSave = async () => {
        if (!config) return;
        await persistConfig(config);
    };

    const handleToggleField = async (field: 'enabled' | 'safe_restart_mode', checked: boolean) => {
        if (!config) return;
        const prevConfig = config;
        const nextConfig = { ...config, [field]: checked };
        setConfig(nextConfig);
        const ok = await persistConfig(nextConfig);
        if (!ok) {
            setConfig(prevConfig);
        }
    };

    if (!serverId) {
        return (
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-8 text-center flex flex-col items-center justify-center min-h-[300px]">
                <ShieldAlert className="w-10 h-10 text-[var(--text-muted)] mb-3" strokeWidth={1.5} />
                <p className="text-sm text-[var(--text-secondary)]">{t('modWatchdog.selectServer', 'Select a server to configure the Mod Update Watchdog.')}</p>
            </div>
        );
    }

    if (isLoading || !config) {
        return (
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-8 flex items-center justify-center min-h-[300px]">
                <RefreshCw className="w-7 h-7 text-sky-400 animate-spin" />
            </div>
        );
    }

    return (
        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-6 overflow-hidden">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 mb-6">
                <div className="flex items-center gap-3.5">
                    <div className={`p-3 rounded-xl border ${config.enabled ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/25' : 'bg-[var(--surface-hover)] text-[var(--text-muted)] border-[var(--border)]'}`}>
                        <ShieldCheck className="w-5 h-5" strokeWidth={1.5} />
                    </div>
                    <div>
                        <h2 className="text-lg font-semibold text-[var(--text-primary)] flex items-center gap-2">
                            {t('modWatchdog.title', 'Mod Update Watchdog')}
                            {config.enabled && (
                                <span className="px-2 py-0.5 rounded-md bg-rose-500/10 text-rose-600 dark:text-rose-300 border border-rose-500/25 text-xs font-medium">
                                    {t('common.active', 'Active')}
                                </span>
                            )}
                        </h2>
                        <p className="text-[var(--text-secondary)] text-xs mt-0.5">
                            {t('modWatchdog.subtitle', 'Automatically detect mod updates, gracefully shut down the server with player warnings, and restart safely.')}
                        </p>
                    </div>
                </div>
                
                <button
                    onClick={handleSave}
                    disabled={isSaving}
                    className="flex items-center gap-2 px-4 py-2 bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer shrink-0"
                >
                    {isSaving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" strokeWidth={1.5} />}
                    <span>{t('common.save')}</span>
                </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Master Toggle */}
                <div className="bg-[var(--bg-primary)] border border-[var(--border)] rounded-xl p-5 hover:border-[var(--border-hover)] transition-colors">
                    <div className="flex items-center justify-between mb-2">
                        <h3 className="text-[var(--text-primary)] text-sm font-medium flex items-center gap-2">
                            <Power className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                            {t('modWatchdog.enable', 'Enable Watchdog')}
                        </h3>
                        <label className="relative inline-flex items-center cursor-pointer">
                            <input
                                type="checkbox"
                                checked={config.enabled}
                                disabled={isSaving}
                                onChange={(e) => void handleToggleField('enabled', e.target.checked)}
                                className="sr-only peer"
                            />
                            <div className="w-11 h-6 bg-[var(--surface-active)] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-transform peer-checked:bg-sky-500"></div>
                        </label>
                    </div>
                    <p className="text-[var(--text-secondary)] text-xs">
                        {t('modWatchdog.enableDesc', 'Continuously monitors CurseForge for updates to your installed mods.')}
                    </p>
                </div>

                {/* Polling Interval */}
                <div className="bg-[var(--bg-primary)] border border-[var(--border)] rounded-xl p-5 hover:border-[var(--border-hover)] transition-colors">
                    <h3 className="text-[var(--text-primary)] text-sm font-medium flex items-center gap-2 mb-4">
                        <Clock className="w-4 h-4 text-amber-400" strokeWidth={1.5} />
                        {t('modWatchdog.pollingInterval', 'Polling Interval (Minutes)')}
                    </h3>
                    <div className="flex items-center gap-4">
                        <input
                            type="range"
                            min="15"
                            max="360"
                            step="15"
                            value={config.polling_interval_minutes}
                            onChange={(e) => setConfig({ ...config, polling_interval_minutes: parseInt(e.target.value) })}
                            className="flex-1 accent-sky-500"
                        />
                        <span className="text-sky-400 font-mono font-semibold tabular-nums bg-sky-500/10 px-3 py-1 rounded-lg border border-sky-500/25 min-w-[4rem] text-center text-xs">
                            {config.polling_interval_minutes}m
                        </span>
                    </div>
                    <p className="text-[var(--text-muted)] text-xs mt-2">{t('modWatchdog.pollingDesc', 'How often to query CurseForge API. (Min: 15m to avoid rate limits)')}</p>
                </div>

                {/* Safe Restart Mode */}
                <div className="bg-[var(--bg-primary)] border border-[var(--border)] rounded-xl p-5 hover:border-[var(--border-hover)] transition-colors md:col-span-2">
                     <div className="flex items-center justify-between mb-2">
                        <h3 className="text-[var(--text-primary)] text-sm font-medium flex items-center gap-2">
                            <ShieldCheck className="w-4 h-4 text-emerald-400" strokeWidth={1.5} />
                            {t('modWatchdog.safeRestart', 'Safe Restart Mode & Rollback Protection')}
                        </h3>
                        <label className="relative inline-flex items-center cursor-pointer">
                            <input
                                type="checkbox"
                                checked={config.safe_restart_mode}
                                disabled={isSaving}
                                onChange={(e) => void handleToggleField('safe_restart_mode', e.target.checked)}
                                className="sr-only peer"
                            />
                            <div className="w-11 h-6 bg-[var(--surface-active)] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-transform peer-checked:bg-emerald-500"></div>
                        </label>
                    </div>
                    <p className="text-[var(--text-secondary)] text-xs">
                        {t('modWatchdog.safeRestartDesc', 'When enabled, the Watchdog will broadcast warnings via RCON (15m, 10m, 5m, 1m) before calling SaveWorld and initiating a graceful shutdown. It also backs up the current `.pak` files in case the update causes a server crash loop.')}
                    </p>
                </div>
                
            </div>
        </div>
    );
}
