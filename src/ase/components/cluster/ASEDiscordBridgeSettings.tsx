import { useState, useEffect, useRef } from 'react';
import {
    Settings,
    Eye,
    EyeOff,
    CheckCircle,
    XCircle,
    Loader2,
    ChevronDown,
    BookOpen,
    ExternalLink,
    Copy,
    Shield,
    Hash,
    Server as ServerIcon,
} from 'lucide-react';
import { cn } from '../../../utils/helpers';
import {
    saveAseDiscordBridgeConfig,
    getAseDiscordBridgeConfig,
    testAseDiscordBridgeConnection,
    generateBotInviteUrl,
    DiscordBridgeConfig,
} from '../../../utils/tauri';
import toast from 'react-hot-toast';
import { openUrl } from '@tauri-apps/plugin-opener';
import { useTranslation, Trans } from 'react-i18next';
import { canEnableDiscordBridge, normalizeDiscordBridgeConfig } from '../../../utils/discordBridge';

interface DiscordBridgeSettingsProps {
    clusterId: number;
    clusterName: string;
}

export default function ASEDiscordBridgeSettings({ clusterId, clusterName }: DiscordBridgeSettingsProps) {
    const { t } = useTranslation();
    const [config, setConfig] = useState<DiscordBridgeConfig>({
        cluster_id: clusterId,
        enabled: false,
        bot_token: '',
        guild_id: '',
        channel_id: '',
        admin_channel_id: '',
        admin_role_ids: [],
        moderator_role_ids: [],
        game_to_discord: true,
        discord_to_game: true,
        server_list_enabled: false,
        server_list_channel_id: '',
        server_list_message_id: '',
        player_list_enabled: false,
        player_list_channel_id: '',
        player_list_message_id: '',
        show_tribe_names: true,
        show_playtime: true,
    });

    const [showToken, setShowToken] = useState(false);
    const [isTesting, setIsTesting] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [connectionStatus, setConnectionStatus] = useState<'idle' | 'success' | 'error'>('idle');
    const [connectionMessage, setConnectionMessage] = useState('');
    const [showGuide, setShowGuide] = useState(false);
    const mountedRef = useRef(true);
    const configReqGenRef = useRef(0);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    useEffect(() => {
        const reqGen = ++configReqGenRef.current;
        const fetchConfig = async () => {
            try {
                const existingConfig = await getAseDiscordBridgeConfig(clusterId);
                if (existingConfig && mountedRef.current && reqGen === configReqGenRef.current) {
                    setConfig(existingConfig);
                }
            } catch (error) {
                console.error('Failed to load Discord config:', error);
            }
        };
        void fetchConfig();
    }, [clusterId]);

    const handleTestConnection = async () => {
        const token = config.bot_token.trim();
        const channelId = config.channel_id.trim();
        if (!token || !channelId) {
            toast.error(t('discord.tokenAndChannelReq'));
            return;
        }

        setIsTesting(true);
        setConnectionStatus('idle');
        try {
            const result = await testAseDiscordBridgeConnection(token, channelId);
            if (mountedRef.current) {
                setConnectionStatus('success');
                setConnectionMessage(
                    result
                        ? t('ase.discordBridge.connSuccess', 'Connection successful')
                        : t('ase.discordBridge.connFailed', 'Connection failed')
                );
            }
            toast.success(
                result
                    ? t('ase.discordBridge.connSuccess', 'Connection successful')
                    : t('ase.discordBridge.connFailed', 'Connection failed')
            );
        } catch (error) {
            if (mountedRef.current) {
                setConnectionStatus('error');
                setConnectionMessage(String(error));
            }
            toast.error(String(error));
        } finally {
            if (mountedRef.current) {
                setIsTesting(false);
            }
        }
    };

    const handleSave = async () => {
        const payload = normalizeDiscordBridgeConfig({
            ...config,
            cluster_id: clusterId,
        });
        if (payload.enabled && !canEnableDiscordBridge(payload)) {
            toast.error(t('discordHub.tokenRequiredStart', 'Bot Token is required to start Discord Bridge'));
            return;
        }

        setIsSaving(true);
        try {
            await saveAseDiscordBridgeConfig(payload);
            if (mountedRef.current) {
                setConfig(payload);
            }
            toast.success(t('discord.settingsSaved'));
        } catch (error) {
            console.error(error);
            const message = error instanceof Error ? error.message : String(error);
            toast.error(t('discord.saveFailed', { error: message }));
        } finally {
            if (mountedRef.current) {
                setIsSaving(false);
            }
        }
    };

    return (
        <div className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-6 space-y-6">
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                    <div className="p-2 bg-amber-500/10 border border-amber-500/25 rounded-lg">
                        <Settings className="w-5 h-5 text-amber-400" strokeWidth={1.5} />
                    </div>
                    <div>
                        <div className="flex items-center gap-2">
                            <h3 className="text-base font-semibold text-[var(--text-primary)]">{t('discord.title')}</h3>
                            <span className="px-2 py-0.5 rounded text-xs font-medium bg-amber-500/10 text-amber-400 border border-amber-500/25">
                                {t('discord.native')}
                            </span>
                        </div>
                        <p className="text-xs text-[var(--text-secondary)]">
                            {t('discord.connectSubtitle', { clusterName })}
                        </p>
                    </div>
                </div>

                {/* Enable Toggle */}
                <div className="flex items-center gap-3">
                    <div
                        className={cn(
                            'px-2.5 py-1 rounded-full text-xs font-medium border',
                            config.enabled
                                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25'
                                : 'bg-[var(--bg-primary)] text-[var(--text-secondary)] border-[var(--border)]'
                        )}
                    >
                        {config.enabled ? t('common.active') : t('common.disabled', 'Disabled')}
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                        <input
                            type="checkbox"
                            checked={config.enabled}
                            onChange={(e) => setConfig({ ...config, enabled: e.target.checked })}
                            className="sr-only peer"
                        />
                        <div className="w-11 h-6 bg-[var(--surface-active)] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-5 peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-transform peer-checked:bg-amber-500" />
                    </label>
                </div>
            </div>

            {/* Setup Guide */}
            <div className="border border-[var(--border)] rounded-xl overflow-hidden bg-[var(--bg-primary)]">
                <button
                    type="button"
                    onClick={() => setShowGuide(!showGuide)}
                    className="w-full flex items-center justify-between p-4 hover:bg-[var(--surface-hover)] transition-colors text-left cursor-pointer"
                >
                    <div className="flex items-center gap-3">
                        <BookOpen className="w-4 h-4 text-amber-400" strokeWidth={1.5} />
                        <span className="text-sm font-medium text-[var(--text-primary)]">
                            {t('discord.setupGuideTitle')}
                        </span>
                    </div>
                    <ChevronDown
                        className={cn(
                            'w-4 h-4 text-[var(--text-muted)] transition-transform duration-150',
                            showGuide && 'rotate-180'
                        )}
                        strokeWidth={1.5}
                    />
                </button>

                {showGuide && (
                    <div className="p-4 pt-3 space-y-4 border-t border-[var(--border)]">
                        {/* Step 1 */}
                        <div className="flex gap-3">
                            <div className="shrink-0 w-6 h-6 rounded-full bg-amber-500/15 text-amber-400 flex items-center justify-center text-xs font-semibold tabular-nums">
                                {t('discord.step1')}
                            </div>
                            <div className="space-y-1.5">
                                <p className="text-sm font-medium text-[var(--text-primary)]">
                                    {t('discord.step1Title')}
                                </p>
                                <p className="text-xs text-[var(--text-secondary)]">
                                    <Trans
                                        i18nKey="discord.step1Desc"
                                        components={{
                                            1: (
                                                <span
                                                    onClick={() => openUrl('https://discord.com/developers/applications')}
                                                    className="text-amber-400 hover:text-amber-300 cursor-pointer inline-flex items-center gap-1"
                                                >
                                                    Discord Developer Portal <ExternalLink className="w-3 h-3" />
                                                </span>
                                            ),
                                            2: <span className="text-[var(--text-primary)] font-medium" />,
                                        }}
                                    />
                                </p>
                            </div>
                        </div>

                        {/* Step 2 */}
                        <div className="flex gap-3">
                            <div className="shrink-0 w-6 h-6 rounded-full bg-amber-500/15 text-amber-400 flex items-center justify-center text-xs font-semibold tabular-nums">
                                {t('discord.step2')}
                            </div>
                            <div className="space-y-1.5">
                                <p className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                                    <Copy className="w-3.5 h-3.5 text-amber-400" strokeWidth={1.5} />{' '}
                                    {t('discord.step2Title')}
                                </p>
                                <p className="text-xs text-[var(--text-secondary)]">
                                    <Trans
                                        i18nKey="discord.step2Desc"
                                        components={{
                                            1: <span className="text-[var(--text-primary)] font-medium" />,
                                            2: <span className="text-[var(--text-primary)] font-medium" />,
                                            3: <span className="text-[var(--text-primary)] font-medium" />,
                                        }}
                                    />
                                </p>
                                <div className="p-2.5 bg-amber-500/10 border border-amber-500/25 rounded-lg text-xs text-amber-300">
                                    {t('discord.step2Warning')}
                                </div>
                            </div>
                        </div>

                        {/* Step 3 */}
                        <div className="flex gap-3">
                            <div className="shrink-0 w-6 h-6 rounded-full bg-amber-500/15 text-amber-400 flex items-center justify-center text-xs font-semibold tabular-nums">
                                {t('discord.step3')}
                            </div>
                            <div className="space-y-1.5">
                                <p className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                                    <Shield className="w-3.5 h-3.5 text-amber-400" strokeWidth={1.5} />{' '}
                                    {t('discord.step3Title')}
                                </p>
                                <p className="text-xs text-[var(--text-secondary)]">
                                    <Trans
                                        i18nKey="discord.step3Desc"
                                        components={{
                                            1: <span className="text-[var(--text-primary)] font-medium" />,
                                            2: <span className="text-[var(--text-primary)] font-medium" />,
                                        }}
                                    />
                                </p>
                                <div className="flex flex-wrap gap-2 pt-1">
                                    <span className="px-2 py-0.5 bg-amber-500/10 text-amber-300 text-xs rounded border border-amber-500/25">
                                        {t('discord.step3Intents1')}
                                    </span>
                                    <span className="px-2 py-0.5 bg-amber-500/10 text-amber-300 text-xs rounded border border-amber-500/25">
                                        {t('discord.step3Intents2')}
                                    </span>
                                </div>
                            </div>
                        </div>

                        {/* Step 4 */}
                        <div className="flex gap-3">
                            <div className="shrink-0 w-6 h-6 rounded-full bg-amber-500/15 text-amber-400 flex items-center justify-center text-xs font-semibold tabular-nums">
                                {t('discord.step4')}
                            </div>
                            <div className="space-y-1.5">
                                <p className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                                    <ServerIcon className="w-3.5 h-3.5 text-amber-400" strokeWidth={1.5} />{' '}
                                    {t('discord.step4Title')}
                                </p>
                                <p className="text-xs text-[var(--text-secondary)]">
                                    <Trans
                                        i18nKey="discord.step4Desc"
                                        components={{ 1: <span className="text-[var(--text-primary)] font-medium" /> }}
                                    />
                                </p>
                                <div className="space-y-1.5 text-xs text-[var(--text-secondary)]">
                                    <p>
                                        <Trans
                                            i18nKey="discord.step4Scopes"
                                            components={{
                                                1: <span className="text-[var(--text-primary)]" />,
                                                2: <span className="text-amber-300" />,
                                            }}
                                        />
                                    </p>
                                    <p>
                                        <Trans
                                            i18nKey="discord.step4Perms"
                                            components={{ 1: <span className="text-[var(--text-primary)]" /> }}
                                        />
                                    </p>
                                    <div className="flex flex-wrap gap-1.5 pl-3 pt-0.5">
                                        {(t('discord.step4PermsList', { returnObjects: true }) as unknown as string)
                                            .split('\n')
                                            .map((item, i) => (
                                                <span
                                                    key={i}
                                                    className="px-1.5 py-0.5 bg-[var(--surface-hover)] text-[var(--text-secondary)] border border-[var(--border)] text-xs rounded"
                                                >
                                                    {item}
                                                </span>
                                            ))}
                                    </div>
                                    <p>
                                        <Trans
                                            i18nKey="discord.step4GenUrl"
                                            components={{ 1: <span className="text-[var(--text-primary)]" /> }}
                                        />
                                    </p>
                                </div>
                            </div>
                        </div>

                        {/* Step 5 */}
                        <div className="flex gap-3">
                            <div className="shrink-0 w-6 h-6 rounded-full bg-amber-500/15 text-amber-400 flex items-center justify-center text-xs font-semibold tabular-nums">
                                {t('discord.step5')}
                            </div>
                            <div className="space-y-1.5">
                                <p className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                                    <Hash className="w-3.5 h-3.5 text-amber-400" strokeWidth={1.5} />{' '}
                                    {t('discord.step5Title')}
                                </p>
                                <p className="text-xs text-[var(--text-secondary)]">
                                    <Trans
                                        i18nKey="discord.step5Desc"
                                        components={{ 1: <span className="text-[var(--text-primary)] font-medium" /> }}
                                    />
                                </p>
                                <div className="space-y-1 text-xs text-[var(--text-secondary)]">
                                    <p>
                                        <Trans
                                            i18nKey="discord.step5ServerId"
                                            components={{
                                                1: <span className="text-[var(--text-primary)]" />,
                                                2: <span className="text-amber-300" />,
                                            }}
                                        />
                                    </p>
                                    <p>
                                        <Trans
                                            i18nKey="discord.step5ChannelId"
                                            components={{
                                                1: <span className="text-[var(--text-primary)]" />,
                                                2: <span className="text-amber-300" />,
                                            }}
                                        />
                                    </p>
                                </div>
                            </div>
                        </div>

                        {/* Done */}
                        <div className="p-3 bg-emerald-500/10 border border-emerald-500/25 rounded-lg text-xs text-emerald-300 flex items-start gap-2">
                            <CheckCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.5} />
                            <span>
                                <Trans
                                    i18nKey="discord.guideDone"
                                    components={{ 1: <span className="font-medium" /> }}
                                />
                            </span>
                        </div>
                    </div>
                )}
            </div>

            {/* Configuration Fields */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="md:col-span-2">
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                        {t('discord.botToken')}
                    </label>
                    <div className="relative">
                        <input
                            type={showToken ? 'text' : 'password'}
                            value={config.bot_token}
                            onChange={(e) => setConfig({ ...config, bot_token: e.target.value })}
                            onMouseDown={(e) => e.stopPropagation()}
                            onKeyDown={(e) => e.stopPropagation()}
                            placeholder={t('ase.discordBridge.tokenPlaceholder', 'Enter your Discord bot token')}
                            className="w-full px-3.5 py-2.5 pr-12 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-amber-500 select-text cursor-text"
                        />
                        <button
                            type="button"
                            onClick={() => setShowToken(!showToken)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                            {showToken ? <EyeOff className="w-4 h-4" strokeWidth={1.5} /> : <Eye className="w-4 h-4" strokeWidth={1.5} />}
                        </button>
                    </div>
                    <p className="text-xs text-[var(--text-muted)] mt-1">
                        <Trans
                            i18nKey="discord.createBotLink"
                            components={{
                                1: (
                                    <span
                                        onClick={() => openUrl('https://discord.com/developers/applications')}
                                        className="text-amber-400 hover:underline cursor-pointer"
                                    />
                                ),
                            }}
                            defaults="Create a bot at <1>Discord Developer Portal</1>"
                        />
                    </p>
                </div>

                <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                        {t('discord.guildId')}
                    </label>
                    <input
                        type="text"
                        value={config.guild_id}
                        onChange={(e) => setConfig({ ...config, guild_id: e.target.value })}
                        onMouseDown={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                        placeholder="e.g., 123456789012345678"
                        className="w-full px-3.5 py-2.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-sm font-mono text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-amber-500 select-text cursor-text"
                    />
                </div>

                <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                        {t('discord.channelId')}
                    </label>
                    <input
                        type="text"
                        value={config.channel_id}
                        onChange={(e) => setConfig({ ...config, channel_id: e.target.value })}
                        onMouseDown={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                        placeholder="e.g., 987654321098765432"
                        className="w-full px-3.5 py-2.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-sm font-mono text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-amber-500 select-text cursor-text"
                    />
                </div>

                <div className="md:col-span-2">
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5 flex items-center gap-2">
                        {t('discord.adminChannelId', 'Admin Command Channel ID')}
                        <span className="px-2 py-0.5 rounded text-xs bg-amber-500/10 text-amber-400 border border-amber-500/25">
                            {t('ase.discordBridge.safeSecure', 'Safe & Secure')}
                        </span>
                    </label>
                    <input
                        type="text"
                        value={config.admin_channel_id}
                        onChange={(e) => setConfig({ ...config, admin_channel_id: e.target.value })}
                        onMouseDown={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                        placeholder={t('ase.discordBridge.adminChannelPlaceholder', 'Channel ID for Admin Commands (!restart, !kick)')}
                        className="w-full px-3.5 py-2.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-sm font-mono text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-amber-500 select-text cursor-text"
                    />
                    <p className="text-xs text-[var(--text-muted)] mt-1">
                        {t('ase.discordBridge.commandsLike', 'Commands like')} <code>!kick</code>{' '}
                        {t('ase.discordBridge.and', 'and')} <code>!restart</code>{' '}
                        {t('ase.discordBridge.onlyThisChannel', 'will ONLY work in this channel.')}
                    </p>
                </div>
            </div>

            {/* Direction Toggles */}
            <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-2 cursor-pointer group">
                    <input
                        type="checkbox"
                        checked={config.game_to_discord}
                        onChange={(e) => setConfig({ ...config, game_to_discord: e.target.checked })}
                        className="sr-only"
                    />
                    <div
                        className={cn(
                            'w-5 h-5 rounded border flex items-center justify-center transition-colors',
                            config.game_to_discord
                                ? 'bg-amber-500 border-amber-400 text-slate-950'
                                : 'bg-[var(--input-background)] border-[var(--input-border)] group-hover:border-[var(--border-hover)]'
                        )}
                    >
                        {config.game_to_discord && <CheckCircle className="w-3.5 h-3.5" />}
                    </div>
                    <span className="text-sm text-[var(--text-primary)]">{t('discord.gameToDiscord')}</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer group">
                    <input
                        type="checkbox"
                        checked={config.discord_to_game}
                        onChange={(e) => setConfig({ ...config, discord_to_game: e.target.checked })}
                        className="sr-only"
                    />
                    <div
                        className={cn(
                            'w-5 h-5 rounded border flex items-center justify-center transition-colors',
                            config.discord_to_game
                                ? 'bg-amber-500 border-amber-400 text-slate-950'
                                : 'bg-[var(--input-background)] border-[var(--input-border)] group-hover:border-[var(--border-hover)]'
                        )}
                    >
                        {config.discord_to_game && <CheckCircle className="w-3.5 h-3.5" />}
                    </div>
                    <span className="text-sm text-[var(--text-primary)]">{t('discord.discordToGame')}</span>
                </label>
            </div>

            {/* Live Server List */}
            <div className="space-y-4 pt-4 border-t border-[var(--border)]">
                <div className="flex items-center justify-between">
                    <div>
                        <h4 className="text-sm font-semibold text-[var(--text-primary)]">{t('discord.statusPanel')}</h4>
                        <p className="text-xs text-[var(--text-secondary)]">{t('discord.statusPanelDesc')}</p>
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer">
                        <input
                            type="checkbox"
                            checked={config.server_list_enabled}
                            onChange={(e) => setConfig({ ...config, server_list_enabled: e.target.checked })}
                            className="sr-only"
                        />
                        <div
                            className={cn(
                                'w-9 h-5 rounded-full transition-colors relative',
                                config.server_list_enabled ? 'bg-amber-500' : 'bg-[var(--surface-active)]'
                            )}
                        >
                            <div
                                className={cn(
                                    'absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full transition-transform',
                                    config.server_list_enabled && 'translate-x-4'
                                )}
                            />
                        </div>
                    </label>
                </div>

                {config.server_list_enabled && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="md:col-span-2">
                            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                {t('discord.channelId')}
                            </label>
                            <input
                                type="text"
                                value={config.server_list_channel_id}
                                onChange={(e) => setConfig({ ...config, server_list_channel_id: e.target.value })}
                                onMouseDown={(e) => e.stopPropagation()}
                                onKeyDown={(e) => e.stopPropagation()}
                                placeholder={t('discord.statusChannelPlaceholder', 'Channel ID for Status Panel (can be same as chat)')}
                                className="w-full px-3 py-2 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-sm font-mono text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-amber-500 select-text cursor-text"
                            />
                        </div>
                        <div className="md:col-span-2">
                            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                {t('discord.messageId')}
                            </label>
                            <div className="flex gap-2">
                                <input
                                    type="text"
                                    value={config.server_list_message_id}
                                    readOnly
                                    placeholder={t('discord.messageIdPlaceholder')}
                                    className="w-full px-3 py-2 bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg text-sm font-mono text-[var(--text-muted)] cursor-not-allowed"
                                />
                                <button
                                    type="button"
                                    onClick={() => setConfig({ ...config, server_list_message_id: '' })}
                                    className="px-3 py-1 bg-[var(--surface-hover)] hover:bg-rose-500/15 hover:text-rose-400 text-xs text-[var(--text-secondary)] rounded-lg border border-[var(--border)] transition-colors cursor-pointer"
                                    title={t('ase.discordBridge.resetTitle', 'Reset to force new message')}
                                >
                                    {t('ase.discordBridge.reset', 'Reset')}
                                </button>
                            </div>
                        </div>
                    </div>
                )}
            </div>

            {/* Live Player List */}
            <div className="space-y-4 pt-4 border-t border-[var(--border)]">
                <div className="flex items-center justify-between">
                    <div>
                        <h4 className="text-sm font-semibold text-[var(--text-primary)]">{t('discord.playerList')}</h4>
                        <p className="text-xs text-[var(--text-secondary)]">{t('discord.playerListDesc')}</p>
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer">
                        <input
                            type="checkbox"
                            checked={config.player_list_enabled}
                            onChange={(e) => setConfig({ ...config, player_list_enabled: e.target.checked })}
                            className="sr-only"
                        />
                        <div
                            className={cn(
                                'w-9 h-5 rounded-full transition-colors relative',
                                config.player_list_enabled ? 'bg-amber-500' : 'bg-[var(--surface-active)]'
                            )}
                        >
                            <div
                                className={cn(
                                    'absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full transition-transform',
                                    config.player_list_enabled && 'translate-x-4'
                                )}
                            />
                        </div>
                    </label>
                </div>

                {config.player_list_enabled && (
                    <div className="space-y-4">
                        <div>
                            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                {t('discord.channelId')}
                            </label>
                            <input
                                type="text"
                                value={config.player_list_channel_id}
                                onChange={(e) => setConfig({ ...config, player_list_channel_id: e.target.value })}
                                onMouseDown={(e) => e.stopPropagation()}
                                onKeyDown={(e) => e.stopPropagation()}
                                placeholder={t('discord.playerChannelPlaceholder', 'Channel ID for Player List')}
                                className="w-full px-3 py-2 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-sm font-mono text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-amber-500 select-text cursor-text"
                            />
                        </div>

                        <div className="flex gap-4">
                            <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={config.show_tribe_names}
                                    onChange={(e) => setConfig({ ...config, show_tribe_names: e.target.checked })}
                                    className="rounded accent-amber-500"
                                />
                                <span className="text-xs text-[var(--text-secondary)]">{t('discord.showTribes')}</span>
                            </label>
                        </div>

                        <div>
                            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                {t('discord.messageId')}
                            </label>
                            <div className="flex gap-2">
                                <input
                                    type="text"
                                    value={config.player_list_message_id}
                                    readOnly
                                    placeholder={t('discord.messageIdPlaceholder')}
                                    className="w-full px-3 py-2 bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg text-sm font-mono text-[var(--text-muted)] cursor-not-allowed"
                                />
                                <button
                                    type="button"
                                    onClick={() => setConfig({ ...config, player_list_message_id: '' })}
                                    className="px-3 py-1 bg-[var(--surface-hover)] hover:bg-rose-500/15 hover:text-rose-400 text-xs text-[var(--text-secondary)] rounded-lg border border-[var(--border)] transition-colors cursor-pointer"
                                    title={t('ase.discordBridge.resetTitle', 'Reset to force new message')}
                                >
                                    {t('ase.discordBridge.reset', 'Reset')}
                                </button>
                            </div>
                        </div>
                    </div>
                )}
            </div>

            {/* Connection Status */}
            {connectionStatus !== 'idle' && (
                <div
                    className={cn(
                        'flex items-center gap-2 p-3 rounded-lg border text-sm',
                        connectionStatus === 'success'
                            ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-400'
                            : 'bg-rose-500/10 border-rose-500/25 text-rose-400'
                    )}
                >
                    {connectionStatus === 'success' ? (
                        <CheckCircle className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                    ) : (
                        <XCircle className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                    )}
                    <span>{connectionMessage}</span>
                </div>
            )}

            {/* Actions */}
            <div className="flex flex-wrap justify-end gap-2.5 pt-4 border-t border-[var(--border)]">
                <button
                    type="button"
                    onClick={async () => {
                        if (!config.bot_token) {
                            toast.error(t('discord.enterTokenFirst'));
                            return;
                        }
                        try {
                            const url = await generateBotInviteUrl(config.bot_token);
                            await openUrl(url);
                            toast.success(t('discord.inviteOpened'));
                        } catch (error) {
                            toast.error(String(error));
                        }
                    }}
                    disabled={!config.bot_token}
                    className="flex items-center gap-2 px-4 py-2 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 rounded-lg text-xs font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed border border-amber-500/25 cursor-pointer"
                >
                    <ExternalLink className="w-4 h-4" strokeWidth={1.5} />
                    <span>{t('discord.generateInvite')}</span>
                </button>
                <button
                    type="button"
                    onClick={handleTestConnection}
                    disabled={isTesting || !config.bot_token || !config.channel_id}
                    className="flex items-center gap-2 px-4 py-2 bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] border border-[var(--border)] text-[var(--text-primary)] rounded-lg text-xs font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                    {isTesting ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                        <Settings className="w-4 h-4" strokeWidth={1.5} />
                    )}
                    <span>{t('discord.testConnection')}</span>
                </button>
                <button
                    type="button"
                    onClick={handleSave}
                    disabled={isSaving}
                    className="flex items-center gap-2 px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                >
                    {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>{t('common.saveSettings', 'Save Settings')}</span>
                </button>
            </div>
        </div>
    );
}
