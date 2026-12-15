import { useState, useEffect } from 'react';
import { MessageSquare, Bell, Send, CheckCircle, XCircle, Loader2, AlertTriangle, Users, Power, RefreshCw, Shield, Info, Mail, Server } from 'lucide-react';
import { cn } from '../../utils/helpers';
import { getSetting, setSetting } from '../../utils/tauri';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { useGameStore } from '../../stores/gameStore';
import { getEngineTheme } from '../../utils/gameTheme';

interface AlertConfig {
    key: string;
    label: string;
    description: string;
    icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
    enabled: boolean;
}

const DEFAULT_ALERTS: AlertConfig[] = [
    { key: 'serverStart', label: 'Server start', description: 'When a server starts successfully', icon: Power, enabled: true },
    { key: 'serverStop', label: 'Server stop', description: 'When a server is stopped', icon: Power, enabled: true },
    { key: 'serverCrash', label: 'Server crash', description: 'When a server crashes unexpectedly', icon: AlertTriangle, enabled: true },
    { key: 'playerJoin', label: 'Player join', description: 'When a player joins the server', icon: Users, enabled: false },
    { key: 'playerLeave', label: 'Player leave', description: 'When a player leaves the server', icon: Users, enabled: false },
    { key: 'serverUpdate', label: 'Server update', description: 'When server files are updated', icon: RefreshCw, enabled: true },
    { key: 'backupCompletion', label: 'Backup complete', description: 'When a backup completes successfully', icon: Shield, enabled: true },
    { key: 'serverRecovery', label: 'Server recovery', description: 'When intelligent auto-recovery runs', icon: Shield, enabled: true },
    { key: 'scheduledRestarts', label: 'Scheduled tasks', description: 'Scheduled restarts and warnings', icon: Bell, enabled: true },
];

export default function DiscordIntegration() {
    const { t } = useTranslation();
    const { activeGame } = useGameStore();
    const theme = getEngineTheme(activeGame);
    const [webhookUrl, setWebhookUrl] = useState('');
    const [savedWebhookUrl, setSavedWebhookUrl] = useState('');
    const [isLoading, setIsLoading] = useState(true);
    const [isTesting, setIsTesting] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [alerts, setAlerts] = useState<AlertConfig[]>(DEFAULT_ALERTS);
    const [testResult, setTestResult] = useState<'success' | 'error' | null>(null);

    useEffect(() => {
        loadSettings();
    }, []);

    const loadSettings = async () => {
        try {
            const [webhook, alertConfig] = await Promise.all([
                getSetting('discord_webhook_url'),
                getSetting('discord_alerts_config')
            ]);

            if (webhook) {
                setWebhookUrl(webhook);
                setSavedWebhookUrl(webhook);
            }

            if (alertConfig) {
                try {
                    const parsed = JSON.parse(alertConfig);
                    setAlerts(prev => prev.map(alert => ({
                        ...alert,
                        enabled: parsed[alert.key] ?? alert.enabled
                    })));
                } catch (e) {
                    console.error('Failed to parse alert config:', e);
                }
            }
        } catch (error) {
            console.error('Failed to load Discord settings:', error);
        } finally {
            setIsLoading(false);
        }
    };

    const saveSettings = async () => {
        setIsSaving(true);
        try {
            const trimmed = webhookUrl.trim();
            if (trimmed) {
                await setSetting('discord_webhook_url', trimmed);
                const persisted = await getSetting('discord_webhook_url');
                if (persisted !== trimmed) {
                    toast.error(t('discordIntegration.persistFailed', 'Webhook failed to persist'));
                    setIsSaving(false);
                    return;
                }
                setSavedWebhookUrl(trimmed);
                setWebhookUrl(trimmed);
            }

            const alertConfig = alerts.reduce((acc, alert) => {
                acc[alert.key] = alert.enabled;
                return acc;
            }, {} as Record<string, boolean>);
            await setSetting('discord_alerts_config', JSON.stringify(alertConfig));

            toast.success(t('discordIntegration.saved', 'Discord settings saved'));
        } catch (error) {
            console.error('Failed to save Discord settings:', error);
            toast.error(t('common.failedSaveSettings', 'Failed to save settings'));
        } finally {
            setIsSaving(false);
        }
    };

    const toggleAlert = (key: string) => {
        setAlerts(prev => prev.map(alert =>
            alert.key === key ? { ...alert, enabled: !alert.enabled } : alert
        ));
    };

    const testWebhook = async () => {
        if (!webhookUrl) {
            toast.error(t('discordIntegration.enterUrlFirst', 'Enter a webhook URL first'));
            return;
        }

        if (!webhookUrl.startsWith('https://discord.com/api/webhooks/') &&
            !webhookUrl.startsWith('https://discordapp.com/api/webhooks/')) {
            toast.error(t('discordIntegration.invalidUrl', 'Invalid Discord webhook URL format'));
            return;
        }

        setIsTesting(true);
        setTestResult(null);

        try {
            const response = await fetch(webhookUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    embeds: [{
                        title: 'ASA Server Manager',
                        description: 'Webhook test succeeded. Discord integration is active.',
                        color: 0x0ea5e9,
                        timestamp: new Date().toISOString(),
                        footer: {
                            text: 'ARK: Survival Ascended Server Manager'
                        },
                        fields: [
                            {
                                name: 'Status',
                                value: 'Connection verified',
                                inline: true
                            },
                            {
                                name: 'Alerts Enabled',
                                value: `${alerts.filter(a => a.enabled).length}/${alerts.length}`,
                                inline: true
                            }
                        ]
                    }]
                })
            });

            if (response.ok) {
                setTestResult('success');
                toast.success(t('discordIntegration.testSent', 'Test message sent'));
            } else {
                setTestResult('error');
                toast.error(t('discordIntegration.webhookFailed', { defaultValue: 'Webhook failed: {{status}}', status: `${response.status} ${response.statusText}` }));
            }
        } catch (error) {
            setTestResult('error');
            console.error('Webhook test failed:', error);
            toast.error(t('discordIntegration.testFailed', 'Failed to send test message'));
        } finally {
            setIsTesting(false);
        }
    };

    const hasUnsavedChanges = webhookUrl !== savedWebhookUrl;

    if (isLoading) {
        return (
            <div className="flex items-center justify-center py-12">
                <Loader2 className={cn('w-6 h-6 animate-spin', theme.accentText)} strokeWidth={1.5} />
            </div>
        );
    }

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex items-center justify-between gap-4">
                <div>
                    <h3 className="text-lg font-semibold text-[var(--text-primary)] flex items-center gap-2">
                        <MessageSquare className={cn('w-5 h-5', theme.accentText)} strokeWidth={1.5} />
                        {t('discordIntegration.title', 'Discord webhook integration')}
                    </h3>
                    <p className="text-sm text-[var(--text-secondary)] mt-0.5">
                        {t('discordIntegration.subtitle', 'Receive server notifications in your Discord channel')}
                    </p>
                </div>
                {hasUnsavedChanges && (
                    <button
                        type="button"
                        onClick={saveSettings}
                        disabled={isSaving}
                        className={cn(
                            'flex items-center gap-2 px-4 h-9 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer',
                            theme.primaryButton
                        )}
                    >
                        {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} /> : <CheckCircle className="w-3.5 h-3.5" strokeWidth={1.5} />}
                        {t('common.saveChanges', 'Save changes')}
                    </button>
                )}
            </div>

            {/* Webhook URL */}
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-3">
                <label className="block text-xs font-medium text-[var(--text-secondary)]">
                    {t('discordIntegration.webhookUrl', 'Webhook URL')}
                </label>
                <div className="flex gap-2.5">
                    <input
                        type="url"
                        value={webhookUrl}
                        onChange={(e) => setWebhookUrl(e.target.value)}
                        placeholder="https://discord.com/api/webhooks/..."
                        className="flex-1 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg px-3.5 h-10 text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)] font-mono text-xs transition-colors"
                    />
                    <button
                        type="button"
                        onClick={testWebhook}
                        disabled={isTesting || !webhookUrl}
                        className={cn(
                            'flex items-center gap-2 px-4 h-10 rounded-lg transition-colors text-xs font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed',
                            testResult === 'success' && 'bg-[#30a46c]/15 text-[#4cc38a] border border-[#30a46c]/30 hover:bg-[#30a46c]/25',
                            testResult === 'error' && 'bg-red-500/15 text-red-400 border border-red-500/30 hover:bg-red-500/25',
                            !testResult && theme.primaryButton
                        )}
                    >
                        {isTesting ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                        ) : testResult === 'success' ? (
                            <CheckCircle className="w-3.5 h-3.5" strokeWidth={1.5} />
                        ) : testResult === 'error' ? (
                            <XCircle className="w-3.5 h-3.5" strokeWidth={1.5} />
                        ) : (
                            <Send className="w-3.5 h-3.5" strokeWidth={1.5} />
                        )}
                        {isTesting
                            ? t('discordIntegration.testing', 'Testing...')
                            : testResult === 'success'
                                ? t('discordIntegration.success', 'Sent')
                                : testResult === 'error'
                                    ? t('discordIntegration.failed', 'Failed')
                                    : t('discordIntegration.testWebhook', 'Test webhook')}
                    </button>
                </div>
                <p className="text-xs text-[var(--text-muted)]">
                    {t('discordIntegration.createHint', 'Create a webhook in Discord: Server Settings -> Integrations -> Webhooks -> New Webhook')}
                </p>
            </div>

            {/* Alert Types */}
            <div className="bg-[var(--surface)] rounded-xl p-5 border border-[var(--border)] space-y-4">
                <div className="flex items-center justify-between">
                    <h4 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                        <Bell className="w-4 h-4 text-[#e5933a]" strokeWidth={1.5} />
                        {t('discordIntegration.notificationTypes', 'Notification types')}
                    </h4>
                    <span className="text-xs text-[var(--text-muted)] font-mono tabular-nums">
                        {t('discordIntegration.enabledCount', { defaultValue: '{{enabled}} of {{total}} enabled', enabled: alerts.filter(a => a.enabled).length, total: alerts.length })}
                    </span>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                    {alerts.map((alert) => {
                        const Icon = alert.icon;
                        return (
                            <div
                                key={alert.key}
                                className={cn(
                                    'flex items-start justify-between p-3.5 rounded-lg border transition-colors cursor-pointer group',
                                    alert.enabled
                                        ? cn(theme.accentSoftBg, theme.accentBorder)
                                        : 'bg-[var(--bg-deep)] border-[var(--border)] hover:border-[var(--border-hover)]'
                                )}
                                onClick={() => toggleAlert(alert.key)}
                            >
                                <div className="flex gap-3 pr-2">
                                    <div className={cn(
                                        'p-2 rounded-lg transition-colors border shrink-0 mt-0.5',
                                        alert.enabled
                                            ? cn('bg-[var(--surface)]', theme.accentText, theme.accentBorder)
                                            : 'bg-[var(--surface)] text-[var(--text-muted)] border-[var(--border)]'
                                    )}>
                                        <Icon className="w-4 h-4" strokeWidth={1.5} />
                                    </div>
                                    <div>
                                        <div className="font-medium text-sm text-[var(--text-primary)] mb-0.5">
                                            {t(`discordIntegration.alerts.${alert.key}.label`, alert.label)}
                                        </div>
                                        <div className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                            {t(`discordIntegration.alerts.${alert.key}.description`, alert.description)}
                                        </div>
                                    </div>
                                </div>
                                <div className={cn(
                                    'w-9 h-5 rounded-full transition-colors relative flex items-center shrink-0 border',
                                    alert.enabled
                                        ? cn(theme.accentBg, theme.accentBorder)
                                        : 'bg-[var(--surface-hover)] border-[var(--border)]'
                                )}>
                                    <div className={cn(
                                        'w-3.5 h-3.5 bg-white rounded-full transition-transform mx-0.5',
                                        alert.enabled ? 'translate-x-4' : 'translate-x-0'
                                    )} />
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>

            {/* Embed Preview */}
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-3">
                <h4 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                    <Mail className="w-4 h-4 text-[var(--text-secondary)]" strokeWidth={1.5} />
                    {t('discordIntegration.embedPreview', 'Embed preview')}
                </h4>
                <div className="bg-[#36393f] rounded-lg overflow-hidden border border-[#202225]">
                    <div className="flex">
                        <div className="w-1 bg-[#30a46c]" />
                        <div className="p-4 space-y-2 flex-1">
                            <div className="font-semibold text-sm text-white flex items-center gap-2">
                                <Server className="w-4 h-4 text-gray-300" strokeWidth={1.5} />
                                {t('discordIntegration.preview.started', 'Server started')}
                            </div>
                            <div className="text-xs text-gray-300">
                                <strong>{t('discordIntegration.preview.serverName', 'My ARK Server')}</strong> {t('discordIntegration.preview.onlineText', 'is now online and accepting players.')}
                            </div>
                            <div className="flex gap-6 text-xs">
                                <div>
                                    <span className="text-gray-400">{t('discordIntegration.preview.map', 'Map')}</span>
                                    <div className="text-white">The Island</div>
                                </div>
                                <div>
                                    <span className="text-gray-400">{t('common.players', 'Players')}</span>
                                    <div className="text-white font-mono tabular-nums">0/70</div>
                                </div>
                                <div>
                                    <span className="text-gray-400">{t('common.statusLabel', 'Status')}</span>
                                    <div className="text-[#4cc38a]">{t('common.online', 'Online')}</div>
                                </div>
                            </div>
                            <div className="text-[11px] text-gray-400 pt-2 border-t border-gray-600/60">
                                ASA Server Manager • {t('discordIntegration.preview.today', 'Today at 12:00 PM')}
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* Info */}
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5">
                <h4 className="text-sm font-medium text-[var(--text-primary)] mb-2.5 flex items-center gap-2">
                    <Info className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                    {t('discordIntegration.howItWorks', 'How it works')}
                </h4>
                <ul className="text-xs text-[var(--text-secondary)] space-y-1.5 list-disc pl-4">
                    <li>{t('discordIntegration.info1', 'Notifications are sent automatically when enabled events occur')}</li>
                    <li>{t('discordIntegration.info2', 'Player join and leave notifications require RCON to be enabled')}</li>
                    <li>{t('discordIntegration.info3', 'Each notification includes server details in an embed')}</li>
                </ul>
            </div>
        </div>
    );
}
