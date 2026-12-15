import { useState, useEffect, useCallback } from 'react';
import { useTauriEvent } from '../../hooks/useTauriEvent';
import { Shield, AlertTriangle, Save, RefreshCw, Activity, Terminal, Globe, Loader2, Check } from 'lucide-react';
import { AntiCheatConfig, ViolationEvent, getAntiCheatConfig, saveAntiCheatConfig, getAntiCheatLogs, syncBanlist, type BanlistSyncResult } from '../../utils/tauri';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { cn } from '../../utils/helpers';

// Sensitivity Mapping (value -> translation key suffix / English fallback)
const SENSITIVITY_MAP = {
    0.5: { key: 'strictHigh', label: 'Strict (High)' },
    1.0: { key: 'normal', label: 'Normal' },
    2.0: { key: 'relaxedLow', label: 'Relaxed (Low)' }
};

export default function AntiCheatDashboard({ serverId }: { serverId: number | null }) {
    const { t } = useTranslation();
    const [config, setConfig] = useState<AntiCheatConfig>({
        enabled: false,
        sensitivity: 1.0,
        actions: {
            log_only: true,
            kick_enabled: false,
            ban_enabled: false,
            discord_alert: false
        },
        mesh_protection: {
            enabled: false,
            threshold: 0.6,
            notify_player: true
        },
        command_protection: {
            enabled: false,
            blacklisted_commands: [],
            whitelist_admin_ids: []
        }
    });
    const [logs, setLogs] = useState<ViolationEvent[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [isSaving, setIsSaving] = useState(false);

    // Ban-list sync state
    const [banlistUrl, setBanlistUrl] = useState('');
    const [isSyncing, setIsSyncing] = useState(false);
    const [lastSyncResult, setLastSyncResult] = useState<BanlistSyncResult | null>(null);

    useEffect(() => {
        if (!serverId) return;
        loadData();
    }, [serverId]);

    useTauriEvent<ViolationEvent>(
        'anti-cheat://new-violation',
        useCallback((payload) => {
            if (payload.server_id === serverId) {
                setLogs(prev => [payload, ...prev].slice(0, 50));
            }
        }, [serverId]),
        Boolean(serverId)
    );

    const loadData = async () => {
        if (!serverId) return;
        setIsLoading(true);
        try {
            const [cfg, logData] = await Promise.all([
                getAntiCheatConfig(serverId),
                getAntiCheatLogs(serverId, 50)
            ]);
            setConfig(cfg);
            setLogs(logData);
        } catch (error) {
            console.error(error);
            toast.error(t('antiCheatDashboard.toasts.loadFailed', 'Failed to load Anti-Cheat data'));
        } finally {
            setIsLoading(false);
        }
    };

    const handleSave = async () => {
        if (!serverId) return;
        setIsSaving(true);
        try {
            await saveAntiCheatConfig(serverId, config);
            toast.success(t('antiCheatDashboard.toasts.saved', 'Anti-Cheat Configuration Saved'));
        } catch (error) {
            toast.error(t('antiCheatDashboard.toasts.saveFailed', 'Failed to save configuration'));
        } finally {
            setIsSaving(false);
        }
    };

    if (!serverId) return <div className="text-[var(--text-secondary)]">{t('antiCheatDashboard.selectServer', 'Select a server first.')}</div>;

    return (
        <div className="space-y-6 max-w-5xl mx-auto p-6">

            {/* Header / Status */}
            <div className="p-5 rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-3.5">
                        <div className={cn(
                            "w-11 h-11 rounded-lg border flex items-center justify-center transition-colors",
                            config.enabled
                                ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-400"
                                : "bg-[var(--bg-primary)] border-[var(--border)] text-[var(--text-muted)]"
                        )}>
                            <Shield className="w-5 h-5" />
                        </div>
                        <div>
                            <h2 className="text-xl font-semibold text-[var(--text-primary)]">{t('antiCheatDashboard.title', 'Anti-Cheat System')}</h2>
                            <p className="text-[var(--text-secondary)] text-sm">{t('antiCheatDashboard.subtitle', 'Real-time behavioral monitoring and enforcement')}</p>
                        </div>
                    </div>

                    <div className="flex items-center gap-4">
                        <label className="flex items-center gap-3 cursor-pointer">
                            <span className={cn("text-xs font-semibold transition-colors", config.enabled ? "text-emerald-400" : "text-[var(--text-muted)]")}>
                                {config.enabled ? t('antiCheatDashboard.systemActive', 'System Active') : t('antiCheatDashboard.systemDisabled', 'System Disabled')}
                            </span>
                            <div className="relative">
                                <input
                                    type="checkbox"
                                    className="sr-only peer"
                                    checked={config.enabled}
                                    onChange={(e) => setConfig({ ...config, enabled: e.target.checked })}
                                />
                                <div className="w-11 h-6 bg-[var(--surface-active)] border border-[var(--border)] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[3px] after:start-[3px] after:bg-white after:rounded-full after:h-[18px] after:w-[18px] after:transition-transform peer-checked:bg-emerald-500 peer-checked:border-emerald-500"></div>
                            </div>
                        </label>
                        <button
                            onClick={handleSave}
                            disabled={isSaving}
                            className="flex items-center gap-2 px-4 py-2 bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm rounded-lg transition-colors disabled:opacity-50"
                        >
                            <Save className="w-4 h-4" />
                            {isSaving ? t('antiCheatDashboard.saving', 'Saving...') : t('antiCheatDashboard.saveConfig', 'Save Config')}
                        </button>
                    </div>
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Configuration Panel */}
                <div className="lg:col-span-1 space-y-6">
                    <div className="p-5 rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                        <h3 className="text-base font-semibold text-[var(--text-primary)] mb-4 flex items-center gap-2">
                            <Activity className="w-4 h-4 text-sky-400" />
                            {t('antiCheatDashboard.detectionSensitivity', 'Detection Sensitivity')}
                        </h3>

                        <div className="space-y-5">
                            <div>
                                <div className="flex justify-between text-sm mb-2">
                                    <span className="text-[var(--text-secondary)]">{t('antiCheatDashboard.level', 'Level')}</span>
                                    <span className="text-sky-400 font-mono font-semibold tabular-nums">
                                        {(() => {
                                            const s = SENSITIVITY_MAP[config.sensitivity as keyof typeof SENSITIVITY_MAP];
                                            return s ? t(`antiCheatDashboard.sensitivity.${s.key}`, s.label) : config.sensitivity;
                                        })()}
                                    </span>
                                </div>
                                <input
                                    type="range"
                                    min="1"
                                    max="3"
                                    step="1"
                                    value={config.sensitivity <= 0.5 ? 1 : config.sensitivity >= 2.0 ? 3 : 2}
                                    onChange={(e) => {
                                        const step = parseInt(e.target.value);
                                        const val = step === 1 ? 0.5 : step === 3 ? 2.0 : 1.0;
                                        setConfig({ ...config, sensitivity: val });
                                    }}
                                    className="w-full h-1.5 bg-[var(--surface-active)] rounded-full appearance-none cursor-pointer accent-sky-500"
                                />
                                <div className="flex justify-between text-xs text-[var(--text-muted)] mt-2">
                                    <span>{t('antiCheatDashboard.sensitivity.strict', 'Strict')}</span>
                                    <span>{t('antiCheatDashboard.sensitivity.normal', 'Normal')}</span>
                                    <span>{t('antiCheatDashboard.sensitivity.relaxed', 'Relaxed')}</span>
                                </div>
                            </div>

                            <div className="p-3 rounded-lg bg-sky-500/8 border border-sky-500/20 text-xs text-sky-200 flex items-start gap-2">
                                <AlertTriangle className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
                                <span>{t('antiCheatDashboard.sensitivityWarning', 'Higher sensitivity means strict enforcement but increases false positives.')}</span>
                            </div>
                        </div>
                    </div>

                    <div className="p-5 rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                        <h3 className="text-base font-semibold text-[var(--text-primary)] mb-4 flex items-center gap-2">
                            <Shield className="w-4 h-4 text-rose-400" />
                            {t('antiCheatDashboard.enforcementActions', 'Enforcement Actions')}
                        </h3>

                        <div className="space-y-2.5">
                            {/* Checkboxes */}
                            <label className="flex items-center gap-3 p-3 rounded-lg bg-[var(--bg-primary)] border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={config.actions.log_only}
                                    onChange={(e) => setConfig({ ...config, actions: { ...config.actions, log_only: e.target.checked } })}
                                    className="w-4 h-4 rounded border-[var(--input-border)] text-sky-500 focus:ring-sky-500 bg-[var(--input-background)] accent-sky-500"
                                />
                                <div className="flex flex-col">
                                    <span className="text-[var(--text-primary)] font-medium text-sm">{t('antiCheatDashboard.logOnly', 'Log Only (Passive)')}</span>
                                    <span className="text-[var(--text-muted)] text-xs">{t('antiCheatDashboard.logOnlyDesc', 'Record violations but take no action.')}</span>
                                </div>
                            </label>

                            <label className="flex items-center gap-3 p-3 rounded-lg bg-[var(--bg-primary)] border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={config.actions.discord_alert}
                                    onChange={(e) => setConfig({ ...config, actions: { ...config.actions, discord_alert: e.target.checked } })}
                                    className="w-4 h-4 rounded border-[var(--input-border)] text-sky-500 focus:ring-sky-500 bg-[var(--input-background)] accent-sky-500"
                                />
                                <div className="flex flex-col">
                                    <span className="text-[var(--text-primary)] font-medium text-sm">{t('antiCheatDashboard.discordAlerts', 'Discord Alerts')}</span>
                                    <span className="text-[var(--text-muted)] text-xs">{t('antiCheatDashboard.discordAlertsDesc', 'Send notifications to admin channel.')}</span>
                                </div>
                            </label>

                            <label className="flex items-center gap-3 p-3 rounded-lg bg-[var(--bg-primary)] border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={config.actions.kick_enabled}
                                    onChange={(e) => setConfig({ ...config, actions: { ...config.actions, kick_enabled: e.target.checked } })}
                                    className="w-4 h-4 rounded border-[var(--input-border)] text-sky-500 focus:ring-sky-500 bg-[var(--input-background)] accent-sky-500"
                                />
                                <div className="flex flex-col">
                                    <span className="text-[var(--text-primary)] font-medium text-sm">{t('antiCheatDashboard.autoKick', 'Auto-Kick')}</span>
                                    <span className="text-rose-400 text-xs">{t('antiCheatDashboard.autoKickDesc', 'Violators will be disconnected.')}</span>
                                </div>
                            </label>

                            <label className="flex items-center gap-3 p-3 rounded-lg bg-[var(--bg-primary)] border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={config.actions.ban_enabled}
                                    onChange={(e) => setConfig({ ...config, actions: { ...config.actions, ban_enabled: e.target.checked } })}
                                    className="w-4 h-4 rounded border-[var(--input-border)] text-rose-500 focus:ring-rose-500 bg-[var(--input-background)] accent-rose-500"
                                />
                                <div className="flex flex-col">
                                    <span className="text-[var(--text-primary)] font-medium text-sm">{t('antiCheatDashboard.autoBan', 'Auto-Ban')}</span>
                                    <span className="text-rose-400 text-xs font-medium">{t('antiCheatDashboard.autoBanDesc', 'Permanent removal from cluster.')}</span>
                                </div>
                            </label>
                        </div>
                    </div>
                </div>

                {/* Mesh Protection Panel */}
                <div className="p-5 rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                    <h3 className="text-base font-semibold text-[var(--text-primary)] mb-4 flex items-center gap-2">
                        <Activity className="w-4 h-4 text-emerald-400" />
                        {t('antiCheatDashboard.meshProtection', 'Mesh Protection')}
                    </h3>

                    <div className="space-y-4">
                        <label className="flex items-center gap-3 p-3 rounded-lg bg-[var(--bg-primary)] border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors cursor-pointer">
                            <input
                                type="checkbox"
                                checked={config.mesh_protection.enabled}
                                onChange={(e) => setConfig({ ...config, mesh_protection: { ...config.mesh_protection, enabled: e.target.checked } })}
                                className="w-4 h-4 rounded border-[var(--input-border)] text-emerald-500 focus:ring-emerald-500 bg-[var(--input-background)] accent-emerald-500"
                            />
                            <div className="flex flex-col">
                                <span className="text-[var(--text-primary)] font-medium text-sm">{t('antiCheatDashboard.enableMesh', 'Enable Mesh Detection')}</span>
                                <span className="text-[var(--text-muted)] text-xs">{t('antiCheatDashboard.enableMeshDesc', 'Prevent structures under the map.')}</span>
                            </div>
                        </label>

                        {config.mesh_protection.enabled && (
                            <div className="space-y-3 pl-3 border-l-2 border-[var(--border)] ml-1">
                                <div>
                                    <div className="flex justify-between text-sm mb-1.5">
                                        <span className="text-[var(--text-secondary)]">{t('antiCheatDashboard.sensitivityThreshold', 'Sensitivity Threshold')}</span>
                                        <span className="text-emerald-400 font-mono tabular-nums font-semibold">{(config.mesh_protection.threshold * 100).toFixed(0)}%</span>
                                    </div>
                                    <input
                                        type="range"
                                        min="0.1"
                                        max="1.0"
                                        step="0.1"
                                        value={config.mesh_protection.threshold}
                                        onChange={(e) => setConfig({ ...config, mesh_protection: { ...config.mesh_protection, threshold: parseFloat(e.target.value) } })}
                                        className="w-full h-1.5 bg-[var(--surface-active)] rounded-full appearance-none cursor-pointer accent-emerald-500"
                                    />
                                </div>
                                <label className="flex items-center gap-2 text-sm text-[var(--text-secondary)] cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={config.mesh_protection.notify_player}
                                        onChange={(e) => setConfig({ ...config, mesh_protection: { ...config.mesh_protection, notify_player: e.target.checked } })}
                                        className="rounded border-[var(--input-border)] text-emerald-500 bg-[var(--input-background)] accent-emerald-500"
                                    />
                                    {t('antiCheatDashboard.notifyPlayer', 'Notify Player on Violation')}
                                </label>
                            </div>
                        )}
                    </div>
                </div>

                {/* Command Protection Panel */}
                <div className="p-5 rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                    <h3 className="text-base font-semibold text-[var(--text-primary)] mb-4 flex items-center gap-2">
                        <Terminal className="w-4 h-4 text-amber-400" />
                        {t('antiCheatDashboard.commandAutoBan', 'Command Auto-Ban')}
                    </h3>

                    <div className="space-y-4">
                        <label className="flex items-center gap-3 p-3 rounded-lg bg-[var(--bg-primary)] border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors cursor-pointer">
                            <input
                                type="checkbox"
                                checked={config.command_protection.enabled}
                                onChange={(e) => setConfig({ ...config, command_protection: { ...config.command_protection, enabled: e.target.checked } })}
                                className="w-4 h-4 rounded border-[var(--input-border)] text-amber-500 focus:ring-amber-500 bg-[var(--input-background)] accent-amber-500"
                            />
                            <div className="flex flex-col">
                                <span className="text-[var(--text-primary)] font-medium text-sm">{t('antiCheatDashboard.enableCommand', 'Enable Command Protection')}</span>
                                <span className="text-[var(--text-muted)] text-xs">{t('antiCheatDashboard.enableCommandDesc', 'Auto-ban for prohibited commands.')}</span>
                            </div>
                        </label>

                        {config.command_protection.enabled && (
                            <div className="space-y-3">
                                <div>
                                    <label className="block text-xs text-[var(--text-secondary)] mb-1">{t('antiCheatDashboard.blacklistedCommands', 'Blacklisted Commands (comma separated)')}</label>
                                    <textarea
                                        value={config.command_protection.blacklisted_commands.join(', ')}
                                        onChange={(e) => setConfig({
                                            ...config,
                                            command_protection: {
                                                ...config.command_protection,
                                                blacklisted_commands: e.target.value.split(',').map(s => s.trim()).filter(Boolean)
                                            }
                                        })}
                                        className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3 py-2 text-sm text-[var(--text-primary)] font-mono focus:outline-none focus:border-amber-500 h-20"
                                        placeholder="God, Fly, Ghost..."
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs text-[var(--text-secondary)] mb-1">{t('antiCheatDashboard.adminWhitelist', 'Admin Whitelist (Steam IDs, comma separated)')}</label>
                                    <textarea
                                        value={config.command_protection.whitelist_admin_ids.join(', ')}
                                        onChange={(e) => setConfig({
                                            ...config,
                                            command_protection: {
                                                ...config.command_protection,
                                                whitelist_admin_ids: e.target.value.split(',').map(s => s.trim()).filter(Boolean)
                                            }
                                        })}
                                        className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3 py-2 text-sm text-[var(--text-primary)] font-mono focus:outline-none focus:border-amber-500 h-20"
                                        placeholder="7656119..."
                                    />
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                {/* Ban-list Sync Panel */}
                <div className="p-5 rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                    <h3 className="text-base font-semibold text-[var(--text-primary)] mb-2 flex items-center gap-2">
                        <Globe className="w-4 h-4 text-sky-400" />
                        {t('antiCheatDashboard.banlistSync', 'Global Ban-list Sync')}
                    </h3>

                    <p className="text-[var(--text-secondary)] text-sm mb-4">{t('antiCheatDashboard.banlistSyncDesc', "Merge a remote community ban list into this server's BanList.txt")}</p>

                    <div className="space-y-4">
                        <div className="space-y-1.5">
                            <label className="block text-xs text-[var(--text-secondary)]">{t('antiCheatDashboard.banlistUrl', 'Ban List URL')}</label>
                            <input
                                type="url"
                                value={banlistUrl}
                                onChange={(e) => setBanlistUrl(e.target.value)}
                                placeholder="https://example.com/global-banlist.txt"
                                className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3 py-2 text-sm text-[var(--text-primary)] focus:outline-none focus:border-sky-500 transition-colors"
                            />
                        </div>

                        <button
                            onClick={async () => {
                                if (!serverId || !banlistUrl.trim()) return;
                                setIsSyncing(true);
                                try {
                                    const result = await syncBanlist(serverId, banlistUrl.trim());
                                    setLastSyncResult(result);
                                    toast.success(t('antiCheatDashboard.toasts.synced', { defaultValue: 'Ban list synced! {{count}} new bans added.', count: result.new_bans_added }));
                                } catch (error) {
                                    toast.error(t('antiCheatDashboard.toasts.syncFailed', { defaultValue: 'Sync failed: {{error}}', error: String(error) }));
                                } finally {
                                    setIsSyncing(false);
                                }
                            }}
                            disabled={isSyncing || !banlistUrl.trim()}
                            className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-sky-500/15 hover:bg-sky-500/25 text-sky-400 border border-sky-500/30 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
                        >
                            {isSyncing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Globe className="w-4 h-4" />}
                            <span>{isSyncing ? t('antiCheatDashboard.syncing', 'Syncing...') : t('antiCheatDashboard.syncBanList', 'Sync Ban List')}</span>
                        </button>

                        {lastSyncResult && (
                            <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-sm">
                                <div className="flex items-center gap-2 text-emerald-400 mb-1">
                                    <Check className="w-4 h-4" />
                                    <span className="font-semibold">{t('antiCheatDashboard.lastSyncSuccess', 'Last Sync Successful')}</span>
                                </div>
                                <p className="text-[var(--text-secondary)] text-xs tabular-nums">{t('antiCheatDashboard.syncSummary', { defaultValue: '+{{added}} new bans • {{total}} total', added: lastSyncResult.new_bans_added, total: lastSyncResult.total_bans })}</p>
                            </div>
                        )}

                        <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-xs text-amber-200 flex items-start gap-2">
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                            <span>{t('antiCheatDashboard.syncNote', 'Syncing merges bans — existing entries are never removed. A server restart may be needed.')}</span>
                        </div>
                    </div>
                </div>
            </div>

            {/* Logs Panel */}
            <div className="lg:col-span-2">
                <div className="p-5 rounded-xl border border-[var(--border)] bg-[var(--surface)] h-[600px] flex flex-col">
                    <div className="flex items-center justify-between mb-4">
                        <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                            <Terminal className="w-4 h-4 text-[var(--text-secondary)]" />
                            {t('antiCheatDashboard.liveFeed', 'Live Violation Feed')}
                        </h3>
                        <button
                            onClick={loadData}
                            className="p-2 hover:bg-[var(--surface-hover)] rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                            title={t('antiCheatDashboard.refreshLogs', 'Refresh Logs')}
                        >
                            <RefreshCw className={cn("w-4 h-4", isLoading && "animate-spin")} />
                        </button>
                    </div>

                    <div className="flex-1 overflow-y-auto pr-2 space-y-2">
                        {logs.length === 0 ? (
                            <div className="flex flex-col items-center justify-center h-full text-[var(--text-muted)]">
                                <Shield className="w-10 h-10 mb-3 opacity-30" />
                                <p className="text-sm">{t('antiCheatDashboard.noViolations', 'No violations recorded.')}</p>
                            </div>
                        ) : (
                            logs.map((log, idx) => (
                                <div key={idx} className="p-3 rounded-lg bg-[var(--bg-primary)] border border-[var(--border)] hover:border-sky-500/30 transition-colors">
                                    <div className="flex justify-between items-start mb-1">
                                        <span className="text-[var(--text-primary)] font-semibold text-sm">{log.player_name}</span>
                                        <span className="text-xs text-[var(--text-muted)] font-mono tabular-nums">
                                            {new Date(log.timestamp * 1000).toLocaleTimeString()}
                                        </span>
                                    </div>
                                    <div className="flex items-center gap-2 text-sm">
                                        <span className={cn(
                                            "px-2 py-0.5 rounded-md text-xs font-medium",
                                            log.severity > 0.8 ? "bg-rose-500/15 text-rose-400" : "bg-amber-500/15 text-amber-400"
                                        )}>
                                            {log.violation_type}
                                        </span>
                                        <span className="text-[var(--text-secondary)] truncate">{log.details}</span>
                                    </div>
                                </div>
                            ))
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
