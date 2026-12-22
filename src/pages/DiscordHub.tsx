import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import {
    isDiscordBridgeActive,
    normalizeDiscordBridgeConfig,
    resolveDiscordToggleAction,
} from '../utils/discordBridge';
import {
    Activity,
    AlertTriangle,
    ArrowRight,
    Bell,
    BookOpen,
    Bot,
    Check,
    ChevronRight,
    Clock,
    Copy,
    ExternalLink,
    Eye,
    EyeOff,
    Hash,
    Layers,
    Loader2,
    Lock,
    MessageSquare,
    Play,
    PlayCircle,
    RefreshCw,
    Save,
    Search,
    Send,
    Server as ServerIcon,
    Shield,
    Sliders,
    Square,
    StopCircle,
    Terminal,
    Trash2,
    Users,
    Wand2,
    X,
} from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import toast from 'react-hot-toast';
import { useTranslation, Trans } from 'react-i18next';
import { cn } from '../utils/helpers';
import { getEngineTheme } from '../utils/gameTheme';
import PageHeader from '../components/ui/PageHeader';
import FilterTabs, { type FilterTabItem } from '../components/ui/FilterTabs';
import StatTile from '../components/ui/StatTile';
import StatusBadge from '../components/ui/StatusBadge';
import DiscordIcon from '../components/ui/DiscordIcon';
import {
    getSetting,
    setSetting,
    getDiscordBridgeConfig,
    saveDiscordBridgeConfig,
    startDiscordBridge,
    stopDiscordBridge,
    testDiscordConnection,
    generateBotInviteUrl,
    getClusters,
    createCluster,
    getAseClusters,
    createAseCluster,
    getAseDiscordBridgeConfig,
    saveAseDiscordBridgeConfig,
    startAseDiscordBridge,
    stopAseDiscordBridge,
    testAseDiscordBridgeConnection,
    triggerDiscordSetup,
    refreshDiscordDashboard,
    measureDiscordGatewayPing,
    sendDiscordHubMessage,
    getDiscordPlayerLinks,
    unlinkDiscordPlayer,
    getDiscordAuditLogs,
    clearDiscordAuditLogs,
    getDiscordRateLimitConfig,
    setDiscordRateLimitConfig,
    getAseDiscordRateLimitConfig,
    setAseDiscordRateLimitConfig,
    type DiscordBridgeConfig,
    type DiscordPlayerLink,
    type DiscordAuditLogEntry,
} from '../utils/tauri';
import { useServerStore } from '../stores/serverStore';
import { useAseServerStore } from '../ase/stores/aseServerStore';
import { useGameStore } from '../stores/gameStore';
import { useTauriEvent } from '../hooks/useTauriEvent';

interface LiveChatMessage {
    id: string;
    source: 'discord' | 'game' | 'system' | 'admin';
    author: string;
    avatar?: string;
    tribe?: string;
    serverName?: string;
    content: string;
    timestamp: Date;
}

interface ServerHealthInfo {
    id: number;
    name: string;
    status: string;
    playerCount: number;
    maxPlayers: number;
    cpuUsage: number;
    ramUsage: number;
    fps: number;
    uptime: string;
    lastStarted: string | null;
    mods: string[];
    crashed: boolean;
}

interface PlayerInfo {
    steam_id: string;
    name: string;
    server_id: number;
    level: number;
    tribe: string;
    playtime_minutes: number;
    location: string;
    ping: number;
}

interface DiscordBridgeStatus {
    is_running: boolean;
    gateway_connected: boolean;
    uptime_seconds: number;
    commands_processed: number;
    last_command: string | null;
    last_command_user: string | null;
    lifecycle_state?: string;
    config_available?: boolean;
    last_successful_dashboard_refresh?: string | null;
    last_gateway_event?: string | null;
    last_error_category?: string | null;
    pending_command_count?: number;
    active_worker_count?: number;
    reconnect_count?: number;
    server_list_last_result?: string | null;
    server_list_last_updated?: string | null;
    player_list_last_result?: string | null;
    player_list_last_updated?: string | null;
}

type HubTabId =
    | 'guide'
    | 'chat'
    | 'status'
    | 'alerts'
    | 'bot'
    | 'players'
    | 'audit'
    | 'rcon'
    | 'ratelimit';

type GuideChannelId = 'status' | 'players' | 'chat' | 'alerts' | 'admin';
type CommandCategory = 'all' | 'control' | 'players' | 'admin';

const DEFAULT_BRIDGE_CONFIG: DiscordBridgeConfig = {
    cluster_id: 1,
    enabled: false,
    bot_token: '',
    guild_id: '',
    channel_id: '',
    admin_channel_id: '',
    admin_role_ids: [],
    moderator_role_ids: [],
    game_to_discord: true,
    discord_to_game: true,
    server_list_enabled: true,
    server_list_channel_id: '',
    server_list_message_id: '',
    player_list_enabled: true,
    player_list_channel_id: '',
    player_list_message_id: '',
    show_tribe_names: true,
    show_playtime: true,
    notifications_channel_id: '',
    notify_player_join_leave: true,
    notify_server_crashes: true,
    notify_server_recovery: true,
    notify_scheduled_restarts: true,
    notify_backup_completion: true,
    notify_performance_alerts: true,
    notify_mod_watchdog: true,
    notify_anti_cheat: true,
    status_update_interval: 60,
};

const INPUT_CLASS =
    'w-full h-10 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--border-hover)] transition-colors duration-150';

const SECONDARY_BTN_CLASS =
    'inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap';

export default function DiscordHub() {
    const { t } = useTranslation();
    const location = useLocation();
    const { activeGame } = useGameStore();
    const isAse = activeGame === 'ASE' || location.pathname.includes('/ase');
    const engine = isAse ? 'ASE' : 'ASA';
    const theme = getEngineTheme(engine);
    const accentRangeClass = isAse ? 'accent-amber-500' : 'accent-sky-500';

    const { servers: asaServers, refreshServers: refreshAsaServers } = useServerStore();
    const { servers: aseServers, refreshServers: refreshAseServers } = useAseServerStore();
    const allServers = isAse ? aseServers : asaServers;

    const [activeTab, setActiveTab] = useState<HubTabId>('guide');
    const [clusters, setClusters] = useState<{ id: number; name: string }[]>([]);
    const [selectedClusterId, setSelectedClusterId] = useState<number | null>(null);
    const selectedClusterIdRef = useRef<number | null>(null);
    useEffect(() => {
        selectedClusterIdRef.current = selectedClusterId;
    }, [selectedClusterId]);

    const [config, setConfig] = useState<DiscordBridgeConfig>(DEFAULT_BRIDGE_CONFIG);
    const [webhookUrl, setWebhookUrl] = useState('');
    const [savedWebhookUrl, setSavedWebhookUrl] = useState('');

    const [bridgeStatus, setBridgeStatus] = useState<DiscordBridgeStatus>({
        is_running: false,
        gateway_connected: false,
        uptime_seconds: 0,
        commands_processed: 0,
        last_command: null,
        last_command_user: null,
    });
    const [gatewayPing, setGatewayPing] = useState<number | null>(null);
    const [connectionState, setConnectionState] = useState<'connected' | 'disconnected' | 'checking'>('checking');
    const [showToken, setShowToken] = useState(false);
    const [isLoading, setIsLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);
    const [isTesting, setIsTesting] = useState(false);
    const [isAutoSettingUp, setIsAutoSettingUp] = useState(false);
    const [isCopyingInvite, setIsCopyingInvite] = useState(false);
    const [copiedSnippet, setCopiedSnippet] = useState<string | null>(null);
    const [showGuideBanner, setShowGuideBanner] = useState(true);

    const [serverHealth, setServerHealth] = useState<ServerHealthInfo[]>([]);
    const [activePlayers, setActivePlayers] = useState<PlayerInfo[]>([]);
    const [playerLinks, setPlayerLinks] = useState<DiscordPlayerLink[]>([]);
    const [auditLogs, setAuditLogs] = useState<DiscordAuditLogEntry[]>([]);

    const [messages, setMessages] = useState<LiveChatMessage[]>([]);
    const [chatInput, setChatInput] = useState('');
    const [chatFilter, setChatFilter] = useState<'all' | 'discord' | 'game' | 'system'>('all');
    const chatEndRef = useRef<HTMLDivElement>(null);

    const [maxMsgsPerWindow, setMaxMsgsPerWindow] = useState<number>(5);
    const [windowSeconds, setWindowSeconds] = useState<number>(5);

    const [adminRoleInput, setAdminRoleInput] = useState('');
    const [modRoleInput, setModRoleInput] = useState('');

    const [selectedGuideChannel, setSelectedGuideChannel] = useState<GuideChannelId>('status');
    const [commandSearch, setCommandSearch] = useState('');
    const [commandCategory, setCommandCategory] = useState<CommandCategory>('all');
    const [simulatedServerIndex, setSimulatedServerIndex] = useState(0);
    const [bridgeError, setBridgeError] = useState<string | null>(null);

    const mountedRef = useRef(true);
    const pollInFlightRef = useRef(false);
    const pollGenRef = useRef(0);
    const configGenRef = useRef(0);
    const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            if (copyTimeoutRef.current) {
                clearTimeout(copyTimeoutRef.current);
                copyTimeoutRef.current = null;
            }
        };
    }, []);

    useTauriEvent<{ cluster_id: number; is_ase: boolean; msg_type: string; message_id: string }>(
        'discord-dashboard-message-updated',
        useCallback(
            (payload) => {
                if (!mountedRef.current || !payload) return;
                if (payload.is_ase !== isAse) return;
                if (selectedClusterIdRef.current !== payload.cluster_id) return;
                if (payload.msg_type === 'server_list') {
                    setConfig((prev) => ({ ...prev, server_list_message_id: payload.message_id }));
                } else if (payload.msg_type === 'player_list') {
                    setConfig((prev) => ({ ...prev, player_list_message_id: payload.message_id }));
                }
            },
            [isAse]
        )
    );

    const copyToClipboard = (text: string) => {
        navigator.clipboard.writeText(text);
        setCopiedSnippet(text);
        toast.success(t('discordHub.copied', { defaultValue: 'Copied "{{text}}" to clipboard', text }));
        if (copyTimeoutRef.current) {
            clearTimeout(copyTimeoutRef.current);
        }
        copyTimeoutRef.current = setTimeout(() => {
            if (mountedRef.current) {
                setCopiedSnippet(null);
            }
        }, 2200);
    };

    const refreshRealPing = useCallback(async () => {
        try {
            const ms = await measureDiscordGatewayPing();
            if (mountedRef.current) {
                setGatewayPing(ms);
            }
            return ms;
        } catch {
            if (mountedRef.current) {
                setGatewayPing(null);
            }
            return null;
        }
    }, []);

    const fetchHealthAndBridge = useCallback(
        async (clusterId: number, force = false) => {
            if (pollInFlightRef.current && !force) {
                return;
            }
            pollInFlightRef.current = true;
            const myGen = ++pollGenRef.current;
            try {
                const [health, playersList, status, links, logs, rl] = await Promise.allSettled([
                    invoke<ServerHealthInfo[]>('get_cluster_servers_health', { clusterId, isAse }),
                    invoke<PlayerInfo[]>('get_active_players', { serverId: null, clusterId, isAse }),
                    invoke<DiscordBridgeStatus>('get_discord_bridge_status', { clusterId, isAse }),
                    getDiscordPlayerLinks(clusterId),
                    getDiscordAuditLogs(25),
                    isAse ? getAseDiscordRateLimitConfig(clusterId) : getDiscordRateLimitConfig(clusterId),
                ]);

                if (!mountedRef.current || myGen !== pollGenRef.current) {
                    return;
                }

                if (health.status === 'fulfilled' && Array.isArray(health.value)) {
                    setServerHealth(health.value);
                }
                if (playersList.status === 'fulfilled' && Array.isArray(playersList.value)) {
                    setActivePlayers(playersList.value);
                }
                if (status.status === 'fulfilled' && status.value) {
                    setBridgeStatus(status.value);
                    const targetIssues: string[] = [];
                    if (
                        status.value.server_list_last_result === 'rate_limited' ||
                        status.value.server_list_last_result === 'error'
                    ) {
                        targetIssues.push(`server_list: ${status.value.server_list_last_result}`);
                    }
                    if (
                        status.value.player_list_last_result === 'rate_limited' ||
                        status.value.player_list_last_result === 'error'
                    ) {
                        targetIssues.push(`player_list: ${status.value.player_list_last_result}`);
                    }
                    if (status.value.lifecycle_state === 'failed' || status.value.last_error_category) {
                        const base = status.value.last_error_category
                            ? `Bridge reported: ${status.value.last_error_category}`
                            : 'Discord bridge entered a failed state.';
                        setBridgeError(
                            targetIssues.length > 0 ? `${base} (${targetIssues.join(', ')})` : base
                        );
                    } else if (targetIssues.length > 0) {
                        setBridgeError(`Dashboard refresh issue (${targetIssues.join(', ')})`);
                    } else {
                        setBridgeError(null);
                    }
                    if (status.value.lifecycle_state === 'failed') {
                        setConnectionState('disconnected');
                    } else if (status.value.is_running) {
                        setConnectionState(status.value.gateway_connected ? 'connected' : 'checking');
                        void refreshRealPing();
                    } else {
                        setConnectionState('disconnected');
                    }
                } else if (status.status === 'rejected') {
                    const reason = String(status.reason ?? '');
                    if (!reason.toLowerCase().includes('not configured')) {
                        setBridgeError(reason || 'Failed to read Discord bridge status');
                    }
                }
                if (links.status === 'fulfilled' && Array.isArray(links.value)) {
                    setPlayerLinks(links.value);
                }
                if (logs.status === 'fulfilled' && Array.isArray(logs.value)) {
                    setAuditLogs(logs.value);
                }
                if (rl.status === 'fulfilled' && Array.isArray(rl.value)) {
                    setMaxMsgsPerWindow(rl.value[0]);
                    setWindowSeconds(rl.value[1]);
                }
            } catch (e) {
                console.warn('Health poll warning:', e);
            } finally {
                if (myGen === pollGenRef.current) {
                    pollInFlightRef.current = false;
                }
            }
        },
        [isAse, refreshRealPing]
    );

    const loadData = useCallback(async (withSpinner = false) => {
        const reqGen = ++configGenRef.current;
        if (withSpinner) setIsLoading(true);
        try {
            const wh = await getSetting('discord_webhook_url');
            if (!mountedRef.current || reqGen !== configGenRef.current) return;
            if (wh) {
                setWebhookUrl(wh);
                setSavedWebhookUrl(wh);
            }

            const clusterList = (isAse ? await getAseClusters() : await getClusters()) || [];
            if (!mountedRef.current || reqGen !== configGenRef.current) return;
            setClusters(clusterList);

            const currentSelected = selectedClusterIdRef.current;
            let clusterId =
                currentSelected && clusterList.some((c) => c.id === currentSelected)
                    ? currentSelected
                    : clusterList.length > 0
                        ? clusterList[0].id
                        : null;

            if (clusterId) {
                setSelectedClusterId(clusterId);
            } else {
                try {
                    const newCluster = isAse
                        ? await createAseCluster('Main Cluster', [])
                        : await createCluster('Main Cluster', []);
                    if (!mountedRef.current || reqGen !== configGenRef.current) return;
                    clusterId = newCluster.id;
                    setSelectedClusterId(clusterId);
                    setClusters([newCluster]);
                } catch (e) {
                    console.error('Auto cluster creation error:', e);
                }
            }

            if (clusterId) {
                const fetchedConfig = isAse
                    ? await getAseDiscordBridgeConfig(clusterId)
                    : await getDiscordBridgeConfig(clusterId);
                if (!mountedRef.current || reqGen !== configGenRef.current) return;
                if (fetchedConfig) {
                    setConfig(fetchedConfig);
                    setConnectionState(
                        fetchedConfig.enabled && fetchedConfig.bot_token ? 'connected' : 'disconnected'
                    );
                } else {
                    setConfig({ ...DEFAULT_BRIDGE_CONFIG, cluster_id: clusterId });
                    setConnectionState('disconnected');
                }
                void fetchHealthAndBridge(clusterId, true);
            }
        } catch (error) {
            console.error('Failed to load Discord Hub data:', error);
            toast.error(t('discordHub.loadFailed', 'Failed to load Discord settings'));
        } finally {
            if (mountedRef.current) {
                setIsLoading(false);
            }
        }
    }, [isAse, fetchHealthAndBridge, t]);

    useEffect(() => {
        let cancelled = false;
        void Promise.resolve().then(() => {
            if (!cancelled) {
                void loadData(false);
            }
        });
        if (isAse) {
            refreshAseServers();
        } else {
            refreshAsaServers();
        }

        return () => {
            cancelled = true;
        };
    }, [loadData, isAse, refreshAseServers, refreshAsaServers]);

    useEffect(() => {
        if (!selectedClusterId) return;
        const interval = setInterval(() => {
            fetchHealthAndBridge(selectedClusterId);
        }, 8000);

        return () => clearInterval(interval);
    }, [selectedClusterId, fetchHealthAndBridge]);

    useEffect(() => {
        chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages]);

    const handleClusterChange = async (clusterId: number) => {
        const reqGen = ++configGenRef.current;
        setSelectedClusterId(clusterId);
        setBridgeError(null);
        try {
            const fetched = isAse
                ? await getAseDiscordBridgeConfig(clusterId)
                : await getDiscordBridgeConfig(clusterId);
            if (!mountedRef.current || reqGen !== configGenRef.current) return;
            setConfig(fetched || { ...DEFAULT_BRIDGE_CONFIG, cluster_id: clusterId });
            void fetchHealthAndBridge(clusterId, true);
        } catch (e) {
            console.error('Failed to switch cluster config:', e);
        }
    };

    const handleRestartBridge = async () => {
        if (!selectedClusterId) return;
        try {
            setBridgeError(null);
            if (isAse) {
                await stopAseDiscordBridge();
                await startAseDiscordBridge();
            } else {
                await stopDiscordBridge();
                await startDiscordBridge();
            }
            toast.success(t('discordHub.serviceRestarted', 'Discord Bridge restarted'));
            void fetchHealthAndBridge(selectedClusterId, true);
        } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : String(e);
            setBridgeError(msg);
            toast.error(msg || 'Failed to restart Discord Bridge');
        }
    };

    const handleSaveConfig = async () => {
        if (!selectedClusterId) {
            toast.error(t('discordHub.clusterRequired', 'Please create or select a cluster first'));
            return;
        }
        setIsSaving(true);
        try {
            const payload = normalizeDiscordBridgeConfig({ ...config, cluster_id: selectedClusterId });
            if (!payload.bot_token) {
                payload.enabled = false;
            }
            if (isAse) {
                await saveAseDiscordBridgeConfig(payload);
                await setAseDiscordRateLimitConfig(selectedClusterId, maxMsgsPerWindow, windowSeconds);
                const persisted = await getAseDiscordBridgeConfig(selectedClusterId);
                if (mountedRef.current) setConfig(persisted || payload);
            } else {
                await saveDiscordBridgeConfig(payload);
                await setDiscordRateLimitConfig(selectedClusterId, maxMsgsPerWindow, windowSeconds);
                const persisted = await getDiscordBridgeConfig(selectedClusterId);
                if (mountedRef.current) setConfig(persisted || payload);
            }

            if (webhookUrl.trim() && webhookUrl !== savedWebhookUrl) {
                await setSetting('discord_webhook_url', webhookUrl.trim());
                setSavedWebhookUrl(webhookUrl.trim());
            }

            toast.success(t('discordHub.settingsSaved', 'Discord Bridge settings and permissions saved'));
            fetchHealthAndBridge(selectedClusterId);
        } catch (error: unknown) {
            const msg = error instanceof Error ? error.message : String(error);
            toast.error(msg || t('common.failedSaveSettings', 'Failed to save settings'));
        } finally {
            setIsSaving(false);
        }
    };

    const handleToggleService = async () => {
        const action = resolveDiscordToggleAction(config, bridgeStatus.is_running);

        if (action === 'missing_token') {
            toast.error(t('discordHub.tokenRequiredStart', 'Bot Token is required to start Discord Bridge'));
            setActiveTab('bot');
            return;
        }

        try {
            if (action === 'stop') {
                if (isAse) await stopAseDiscordBridge();
                else await stopDiscordBridge();
                const updated = normalizeDiscordBridgeConfig({
                    ...config,
                    enabled: false,
                    cluster_id: selectedClusterId || config.cluster_id,
                });
                if (selectedClusterId) {
                    if (isAse) {
                        await saveAseDiscordBridgeConfig(updated);
                        const persisted = await getAseDiscordBridgeConfig(selectedClusterId);
                        if (mountedRef.current) setConfig(persisted || updated);
                    } else {
                        await saveDiscordBridgeConfig(updated);
                        const persisted = await getDiscordBridgeConfig(selectedClusterId);
                        if (mountedRef.current) setConfig(persisted || updated);
                    }
                } else {
                    setConfig(updated);
                }
                setConnectionState('disconnected');
                setBridgeStatus((prev) => ({ ...prev, is_running: false, gateway_connected: false }));
                toast.success(t('discordHub.serviceStopped', 'Discord Bridge service stopped'));
            } else {
                if (!selectedClusterId) {
                    toast.error(t('discordHub.clusterRequired', 'Please create or select a cluster first'));
                    return;
                }
                const updated = normalizeDiscordBridgeConfig({
                    ...config,
                    enabled: true,
                    cluster_id: selectedClusterId,
                });
                if (isAse) {
                    await saveAseDiscordBridgeConfig(updated);
                    await startAseDiscordBridge();
                    const persisted = await getAseDiscordBridgeConfig(selectedClusterId);
                    if (mountedRef.current) setConfig(persisted || updated);
                } else {
                    await saveDiscordBridgeConfig(updated);
                    await startDiscordBridge();
                    const persisted = await getDiscordBridgeConfig(selectedClusterId);
                    if (mountedRef.current) setConfig(persisted || updated);
                }
                setConnectionState('checking');
                setBridgeStatus((prev) => ({ ...prev, is_running: true }));
                refreshRealPing();
                fetchHealthAndBridge(selectedClusterId);
                toast.success(t('discordHub.serviceStarted', 'Discord Bridge service started'));
            }
        } catch (e: unknown) {
            toast.error(
                t('discordHub.serviceToggleFailed', {
                    defaultValue: 'Service toggle failed: {{error}}',
                    error: e instanceof Error ? e.message : String(e),
                })
            );
        }
    };

    const handleRunAutoSetup = async () => {
        const normalized = normalizeDiscordBridgeConfig({
            ...config,
            cluster_id: selectedClusterId || config.cluster_id,
        });
        if (!normalized.bot_token) {
            toast.error(t('discordHub.enterSaveTokenFirst', 'Please enter and save your Bot Token first'));
            setActiveTab('bot');
            return;
        }
        if (!normalized.guild_id) {
            toast.error(t('discordHub.enterSaveGuild', 'Please enter and save your Discord Server (Guild) ID'));
            setActiveTab('bot');
            return;
        }
        if (!selectedClusterId) {
            toast.error(t('discordHub.clusterRequired', 'Please create or select a cluster first'));
            return;
        }

        setIsAutoSettingUp(true);
        const toastId = toast.loading(t('discordHub.creatingChannels', 'Creating category & 5 Discord channels...'));
        try {
            const clusterId = selectedClusterId;
            if (isAse) await saveAseDiscordBridgeConfig({ ...normalized, cluster_id: clusterId });
            else await saveDiscordBridgeConfig({ ...normalized, cluster_id: clusterId });
            await triggerDiscordSetup(clusterId, normalized.guild_id, isAse);
            toast.success(t('discordHub.channelsProvisioned', 'Discord Category & Channels provisioned'), {
                id: toastId,
            });
            const refreshed = isAse
                ? await getAseDiscordBridgeConfig(clusterId)
                : await getDiscordBridgeConfig(clusterId);
            if (refreshed) setConfig(refreshed);
            fetchHealthAndBridge(clusterId);
        } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : String(e);
            toast.error(
                t('discordHub.autoSetupFailed', {
                    defaultValue: 'Auto-setup failed: {{error}}',
                    error: msg || t('discordHub.autoSetupFailedShort', 'Auto-setup failed'),
                }),
                { id: toastId }
            );
        } finally {
            setIsAutoSettingUp(false);
        }
    };

    const handleTestConnection = async () => {
        const token = config.bot_token.trim();
        const channelId = config.channel_id.trim();
        if (!token || !channelId) {
            toast.error(t('discordHub.tokenChannelRequired', 'Bot Token and Primary Channel ID are required to test'));
            setActiveTab('bot');
            return;
        }

        setIsTesting(true);
        try {
            const [result, ms] = await Promise.all([
                isAse
                    ? testAseDiscordBridgeConnection(token, channelId)
                    : testDiscordConnection(token, channelId),
                refreshRealPing(),
            ]);
            toast.success(ms !== null ? `${result} (${ms}ms)` : result);
        } catch (error: unknown) {
            const msg = error instanceof Error ? error.message : String(error);
            toast.error(msg || t('discordHub.connectionTestFailed', 'Connection test failed'));
        } finally {
            setIsTesting(false);
        }
    };

    const handleGenerateInvite = async () => {
        const token = config.bot_token.trim();
        if (!token) {
            toast.error(t('discordHub.enterTokenFirst', 'Please enter your Bot Token first'));
            setActiveTab('bot');
            return;
        }
        setIsCopyingInvite(true);
        try {
            const url = isAse
                ? await invoke<string>('generate_ase_bot_invite_url', { botToken: token })
                : await generateBotInviteUrl(token);
            await openUrl(url);
            toast.success(t('discordHub.inviteOpened', 'Opened Discord Bot authorization window in browser'));
        } catch (e: unknown) {
            toast.error(typeof e === 'string' ? e : t('discordHub.inviteFailed', 'Failed to generate invite URL'));
        } finally {
            setIsCopyingInvite(false);
        }
    };

    const handleForceStatusUpdate = async () => {
        try {
            await refreshDiscordDashboard(selectedClusterId || undefined, isAse);
            toast.success(t('discordHub.statusEmbedRefreshed', 'Live server status embed refreshed in Discord'));
        } catch (e: unknown) {
            toast.error(
                t('discordHub.statusEmbedFailed', {
                    defaultValue: 'Failed to push status embed: {{error}}',
                    error: String(e),
                })
            );
        }
    };

    const handleUnlinkPlayer = async (discordUserId: string) => {
        try {
            await unlinkDiscordPlayer(discordUserId);
            toast.success(t('discordHub.playerUnlinked', 'Player unlinked from Discord account'));
            if (selectedClusterId) fetchHealthAndBridge(selectedClusterId);
        } catch (e: unknown) {
            toast.error(t('discordHub.unlinkFailed', { defaultValue: 'Failed to unlink: {{error}}', error: String(e) }));
        }
    };

    const handleClearAuditLogs = async () => {
        if (
            !confirm(
                t(
                    'discordHub.confirmClearAudit',
                    'Are you sure you want to clear all Discord administrative audit logs?'
                )
            )
        ) {
            return;
        }
        try {
            await clearDiscordAuditLogs();
            setAuditLogs([]);
            toast.success(t('discordHub.auditCleared', 'Discord audit logs cleared'));
        } catch (e: unknown) {
            toast.error(
                t('discordHub.clearLogsFailed', { defaultValue: 'Failed to clear logs: {{error}}', error: String(e) })
            );
        }
    };

    const handleSendMessage = async (e: React.FormEvent) => {
        e.preventDefault();
        const text = chatInput.trim();
        if (!text || !selectedClusterId) return;

        try {
            const delivery = await sendDiscordHubMessage(selectedClusterId, isAse, text);
            const newMsg: LiveChatMessage = {
                id: `msg-${Date.now()}`,
                source: 'admin',
                author: 'Admin',
                content: text,
                timestamp: new Date(),
            };
            setMessages((prev) => [...prev, newMsg]);
            setChatInput('');
            toast.success(t('discordHub.broadcastSent', { defaultValue: `Broadcast sent (${delivery})` }));
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            toast.error(msg || t('discordHub.broadcastFailed', 'Failed to send broadcast'));
        }
    };

    const addRoleTag = (type: 'admin' | 'mod') => {
        if (type === 'admin' && adminRoleInput.trim()) {
            const tag = adminRoleInput.trim();
            if (!config.admin_role_ids.includes(tag)) {
                setConfig((prev) => ({ ...prev, admin_role_ids: [...prev.admin_role_ids, tag] }));
            }
            setAdminRoleInput('');
        } else if (type === 'mod' && modRoleInput.trim()) {
            const tag = modRoleInput.trim();
            if (!config.moderator_role_ids.includes(tag)) {
                setConfig((prev) => ({ ...prev, moderator_role_ids: [...prev.moderator_role_ids, tag] }));
            }
            setModRoleInput('');
        }
    };

    const removeRoleTag = (type: 'admin' | 'mod', role: string) => {
        if (type === 'admin') {
            setConfig((prev) => ({ ...prev, admin_role_ids: prev.admin_role_ids.filter((r) => r !== role) }));
        } else {
            setConfig((prev) => ({
                ...prev,
                moderator_role_ids: prev.moderator_role_ids.filter((r) => r !== role),
            }));
        }
    };

    const filteredMessages = messages.filter((msg) => {
        if (chatFilter === 'all') return true;
        if (chatFilter === 'discord') return msg.source === 'discord';
        if (chatFilter === 'game') return msg.source === 'game';
        if (chatFilter === 'system') return msg.source === 'system' || msg.source === 'admin';
        return true;
    });

    const clusterServers =
        serverHealth.length > 0
            ? serverHealth.map((sh) => {
                const matchingStore = allServers.find((s) => s.id === sh.id) as Record<string, unknown> | undefined;
                const cfg = matchingStore?.config as Record<string, unknown> | undefined;
                return {
                    ...sh,
                    port: (matchingStore?.port as number) || (cfg?.port as number) || (cfg?.gamePort as number) || 7777,
                    map_name:
                        (matchingStore?.map_name as string) || (cfg?.mapName as string) || 'The Island',
                };
            })
            : allServers;

    const onlineServersCount = clusterServers.filter(
        (s) => s.status === 'running' || s.status === 'online'
    ).length;
    const totalPlayersCount = serverHealth.reduce((acc, s) => acc + (s.playerCount || 0), 0);

    const step1Done = Boolean(config.bot_token && config.bot_token.trim().length > 0);
    const step2Done = step1Done;
    const step3Done = Boolean(config.guild_id && config.guild_id.trim().length > 0);
    const step4Done = Boolean(connectionState === 'connected' || bridgeStatus.gateway_connected);
    const step5Done = Boolean(config.channel_id || config.server_list_channel_id);
    const completedSteps = [step1Done, step2Done, step3Done, step4Done, step5Done].filter(Boolean).length;
    const progressPercent = (completedSteps / 5) * 100;

    const tabItems: FilterTabItem<HubTabId>[] = [
        { id: 'guide', label: t('discordHub.tabs.guide', 'Step-by-Step Guide'), icon: BookOpen },
        { id: 'chat', label: t('discordHub.tabs.chat', 'Live Cross-Chat'), icon: MessageSquare, count: messages.length },
        { id: 'status', label: t('discordHub.tabs.status', 'Status & Embeds'), icon: Activity },
        { id: 'alerts', label: t('discordHub.tabs.alerts', 'Alerts & Webhooks'), icon: Bell },
        { id: 'bot', label: t('discordHub.tabs.bot', 'Bot Credentials'), icon: Bot },
        { id: 'players', label: t('discordHub.tabs.players', 'Linked Players'), icon: Users, count: playerLinks.length },
        { id: 'audit', label: t('discordHub.tabs.audit', 'Audit Logs'), icon: Shield, count: auditLogs.length },
        { id: 'rcon', label: t('discordHub.tabs.rcon', 'Roles & RCON'), icon: Terminal },
        { id: 'ratelimit', label: t('discordHub.tabs.ratelimit', 'Rate Limiting'), icon: Sliders },
    ];

    const simulatedServer = clusterServers[simulatedServerIndex] as
        | (typeof clusterServers[number] & { map_name?: string; port?: number })
        | undefined;

    if (isLoading) {
        return (
            <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4">
                <Loader2 className={cn('w-7 h-7 animate-spin', theme.accentText)} strokeWidth={1.5} />
                <div className="text-center">
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                        {t('discordHub.connecting', 'Connecting to Discord subsystem...')}
                    </h3>
                    <p className="text-xs text-[var(--text-muted)] mt-1">
                        {t('discordHub.loadingDesc', 'Loading clusters, gateway state, and audit logs')}
                    </p>
                </div>
            </div>
        );
    }

    const gatewayBadgeLabel =
        connectionState === 'connected'
            ? gatewayPing !== null
                ? t('discordHub.onlinePing', { defaultValue: 'Online ({{ping}}ms)', ping: gatewayPing })
                : t('common.online', 'Online')
            : connectionState === 'checking'
                ? t('discordHub.connectingShort', 'Connecting...')
                : t('common.offline', 'Offline');

    const gatewayBadgeStatus =
        connectionState === 'connected' ? 'online' : connectionState === 'checking' ? 'restarting' : 'offline';

    const slashCommands = [
        { cmd: '/status', desc: t('discordHub.commands.list.status', 'Displays interactive server dashboard with live CPU/RAM gauges and controls'), tier: 'Everyone', category: 'control', example: '/status' },
        { cmd: '/players', desc: t('discordHub.commands.list.players', 'Lists all connected survivors currently online across cluster nodes'), tier: 'Everyone', category: 'players', example: '/players' },
        { cmd: '/player <name_or_id>', desc: t('discordHub.commands.list.player', 'Inspects a player dossier (playtime, tribe, session history, Steam ID)'), tier: 'Moderator', category: 'players', example: '/player RexRider' },
        { cmd: '/link <steam_id>', desc: t('discordHub.commands.list.link', 'Links a player Discord profile to their Steam or EOS survivor account'), tier: 'Everyone', category: 'players', example: '/link 76561198000000000' },
        { cmd: '/whitelist <steam_id>', desc: t('discordHub.commands.list.whitelist', 'Adds survivor to server whitelist file and syncs RCON immediately'), tier: 'Moderator', category: 'players', example: '/whitelist 76561198000000000' },
        { cmd: '/rcon <server_id> <cmd>', desc: t('discordHub.commands.list.rcon', 'Executes secure remote console command on a specific ARK server'), tier: 'Admin', category: 'admin', example: '/rcon 1 ListPlayers' },
        { cmd: '/start <server_id>', desc: t('discordHub.commands.list.start', 'Starts a specific ARK server instance remotely'), tier: 'Admin', category: 'control', example: '/start 1' },
        { cmd: '/stop <server_id>', desc: t('discordHub.commands.list.stop', 'Graceful shutdown with 60-second confirmation protection'), tier: 'Admin', category: 'control', example: '/stop 1' },
        { cmd: '/restart <server_id>', desc: t('discordHub.commands.list.restart', 'Restarts server instance with 60-second confirmation protection'), tier: 'Admin', category: 'control', example: '/restart 1' },
        { cmd: '/backup <server_id>', desc: t('discordHub.commands.list.backup', 'Forces immediate world save and creates a timestamped zip backup'), tier: 'Admin', category: 'control', example: '/backup 1' },
        { cmd: '/update <server_id>', desc: t('discordHub.commands.list.update', 'Triggers SteamCMD check and updates game files and installed mods'), tier: 'Admin', category: 'control', example: '/update 1' },
        { cmd: '/kick <server_id> <id>', desc: t('discordHub.commands.list.kick', 'Kicks an active player from the server via RCON command'), tier: 'Moderator', category: 'admin', example: '/kick 1 76561198000000000' },
        { cmd: '/ban <server_id> <id>', desc: t('discordHub.commands.list.ban', 'Permanently bans a player and disconnects them from the cluster'), tier: 'Admin', category: 'admin', example: '/ban 1 76561198000000000' },
    ].filter((item) => {
        const matchesCat = commandCategory === 'all' || item.category === commandCategory;
        const q = commandSearch.trim().toLowerCase();
        const matchesSearch =
            !q ||
            item.cmd.toLowerCase().includes(q) ||
            item.desc.toLowerCase().includes(q) ||
            item.tier.toLowerCase().includes(q);
        return matchesCat && matchesSearch;
    });

    const serviceActive = isDiscordBridgeActive(config, bridgeStatus.is_running);

    return (
        <div className="space-y-6 pb-10">
            {bridgeError && (
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-300">
                    <div className="flex items-center gap-2 min-w-0">
                        <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" strokeWidth={1.5} />
                        <span className="truncate">{bridgeError}</span>
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={handleRestartBridge}
                            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-200 font-medium cursor-pointer"
                        >
                            <RefreshCw className="w-3 h-3" strokeWidth={1.5} />
                            <span>{t('discordHub.restartBridge', 'Restart Bridge')}</span>
                        </button>
                        <button
                            type="button"
                            onClick={async () => {
                                try {
                                    if (isAse) await stopAseDiscordBridge();
                                    else await stopDiscordBridge();
                                    setBridgeError(null);
                                    setConnectionState('disconnected');
                                    setBridgeStatus((prev) => ({ ...prev, is_running: false, gateway_connected: false }));
                                } catch (err) {
                                    toast.error(String(err));
                                }
                            }}
                            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] font-medium cursor-pointer"
                        >
                            <Square className="w-3 h-3" strokeWidth={1.5} />
                            <span>{t('common.stop', 'Stop')}</span>
                        </button>
                    </div>
                </div>
            )}
            <PageHeader
                title={t('discordHub.title', 'Discord Remote Management')}
                subtitle={t(
                    'discordHub.subtitle',
                    'Live in-game and Discord cross-chat relay, slash commands, and remote cluster control'
                )}
                icon={Bot}
                engine={engine}
                meta={<StatusBadge status={gatewayBadgeStatus} label={gatewayBadgeLabel} />}
                actions={
                    <>
                        {clusters.length > 1 && (
                            <select
                                value={selectedClusterId ?? ''}
                                onChange={(e) => handleClusterChange(Number(e.target.value))}
                                aria-label={t('discordControlPanel.activeCluster', 'Active Cluster')}
                                className="h-9 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg px-3 text-xs font-medium text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)]"
                            >
                                {clusters.map((c) => (
                                    <option key={c.id} value={c.id}>
                                        {c.name}
                                    </option>
                                ))}
                            </select>
                        )}

                        <button
                            type="button"
                            onClick={handleTestConnection}
                            disabled={isTesting}
                            className={SECONDARY_BTN_CLASS}
                        >
                            {isTesting ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                            ) : (
                                <Activity className={cn('w-3.5 h-3.5', theme.accentText)} strokeWidth={1.5} />
                            )}
                            <span>{t('discordHub.testPing', 'Test Ping')}</span>
                        </button>

                        <button
                            type="button"
                            onClick={handleGenerateInvite}
                            disabled={isCopyingInvite}
                            className={SECONDARY_BTN_CLASS}
                            title={t(
                                'discordHub.inviteTitle',
                                'Open Discord OAuth2 authorization to add bot to your server'
                            )}
                        >
                            {isCopyingInvite ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                            ) : (
                                <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
                            )}
                            <span>{t('discordHub.inviteBot', 'Invite Bot')}</span>
                        </button>

                        <button
                            type="button"
                            onClick={handleRunAutoSetup}
                            disabled={isAutoSettingUp}
                            className={SECONDARY_BTN_CLASS}
                            title={t(
                                'discordHub.autoSetupTitle',
                                'Auto-create category and 5 management channels in Discord'
                            )}
                        >
                            {isAutoSettingUp ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                            ) : (
                                <Wand2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                            )}
                            <span>{t('discordHub.autoSetup', '1-Click Auto Setup')}</span>
                        </button>

                        <button
                            type="button"
                            onClick={handleToggleService}
                            className={cn(
                                'inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-xs font-medium border transition-colors duration-150 cursor-pointer whitespace-nowrap',
                                serviceActive
                                    ? 'bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-[#e5484d] border-rose-500/25'
                                    : theme.primaryButton
                            )}
                        >
                            {serviceActive ? (
                                <>
                                    <StopCircle className="w-4 h-4" strokeWidth={1.5} />
                                    <span>{t('discordHub.stopBot', 'Stop Bot')}</span>
                                </>
                            ) : (
                                <>
                                    <PlayCircle className="w-4 h-4" strokeWidth={1.5} />
                                    <span>{t('discordHub.startBot', 'Start Bot')}</span>
                                </>
                            )}
                        </button>
                    </>
                }
            />

            {/* Overview KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <StatTile
                    label={t('discordHub.stats.crossChat', 'Cross-Chat Sync')}
                    value={
                        config.game_to_discord && config.discord_to_game
                            ? t('discordHub.stats.bidirectional', 'Bidirectional')
                            : config.game_to_discord
                                ? t('discordHub.stats.gameToDiscord', 'Game → Discord')
                                : t('common.disabled', 'Disabled')
                    }
                    tone={config.game_to_discord || config.discord_to_game ? (isAse ? 'ase' : 'asa') : 'neutral'}
                />
                <StatTile
                    label={t('discordHub.stats.clusterServers', 'Cluster Servers')}
                    value={`${onlineServersCount} / ${clusterServers.length}`}
                    detail={t('common.online', 'Online')}
                    tone={onlineServersCount > 0 ? 'positive' : 'neutral'}
                />
                <StatTile
                    label={t('discordHub.stats.activePlayers', 'Active Players')}
                    value={totalPlayersCount}
                    detail={t('discordHub.stats.connectedLabel', 'Connected')}
                    tone="neutral"
                />
                <StatTile
                    label={t('discordHub.stats.linkedSurvivors', 'Linked Survivors')}
                    value={playerLinks.length}
                    detail={t('discordHub.stats.accountsLabel', 'Accounts')}
                    tone="neutral"
                />
            </div>

            {/* Guide Helper Banner */}
            {showGuideBanner && activeTab !== 'guide' && (
                <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-xl bg-[var(--surface)] border border-[var(--border)]">
                    <div className="flex items-center gap-3 min-w-0">
                        <div
                            className={cn(
                                'w-9 h-9 rounded-lg border flex items-center justify-center shrink-0',
                                theme.accentSoftBg,
                                theme.accentBorder,
                                theme.accentText
                            )}
                        >
                            <BookOpen className="w-4 h-4" strokeWidth={1.5} />
                        </div>
                        <div className="min-w-0">
                            <h4 className="text-sm font-medium text-[var(--text-primary)]">
                                {t('discordHub.guideBanner.title', 'Need help configuring channels or Discord permissions?')}
                            </h4>
                            <p className="text-xs text-[var(--text-secondary)]">
                                {t(
                                    'discordHub.guideBanner.desc',
                                    'Open the 5-step setup guide, channel map, and slash command reference.'
                                )}
                            </p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                        <button
                            type="button"
                            onClick={() => setActiveTab('guide')}
                            className={cn(
                                'inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs transition-colors duration-150 cursor-pointer',
                                theme.primaryButton
                            )}
                        >
                            <span>{t('discordHub.guideBanner.open', 'Open Step-by-Step Guide')}</span>
                            <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
                        </button>
                        <button
                            type="button"
                            onClick={() => setShowGuideBanner(false)}
                            aria-label={t('common.close', 'Close')}
                            className="h-8 w-8 flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                        >
                            <X className="w-4 h-4" strokeWidth={1.5} />
                        </button>
                    </div>
                </div>
            )}

            {/* Navigation Tabs */}
            <div className="overflow-x-auto pb-1">
                <FilterTabs
                    items={tabItems}
                    value={activeTab}
                    onChange={setActiveTab}
                    engine={engine}
                    className="w-full"
                />
            </div>

            {/* TAB: STEP-BY-STEP GUIDE & CHANNEL EXPLORER */}
            {activeTab === 'guide' && (
                <div className="space-y-6">
                    {/* 5-Step Readiness Card */}
                    <section className="rounded-xl bg-[var(--surface)] border border-[var(--border)] p-5 space-y-5">
                        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[var(--border)]">
                            <div className="flex items-start gap-3">
                                <div className="w-10 h-10 rounded-lg bg-[#5865F2]/12 border border-[#5865F2]/25 text-[#5865F2] flex items-center justify-center shrink-0">
                                    <DiscordIcon className="w-5 h-5" />
                                </div>
                                <div>
                                    <h2 className="text-base font-semibold text-[var(--text-primary)]">
                                        {t('discordHub.guide.heroTitle', 'Discord Remote Operations & Setup')}
                                    </h2>
                                    <p className="text-xs text-[var(--text-secondary)] mt-0.5 max-w-2xl">
                                        {t(
                                            'discordHub.guide.heroDesc',
                                            'Complete these 5 setup steps to enable live dashboards, cross-chat relay, crash alerts, and remote controls inside Discord.'
                                        )}
                                    </p>
                                </div>
                            </div>

                            <div className="w-full md:w-64 p-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] space-y-2 shrink-0">
                                <div className="flex items-center justify-between text-xs">
                                    <span className="font-medium text-[var(--text-secondary)]">
                                        {t('discordHub.guide.progress', 'Setup Progress')}
                                    </span>
                                    <span className="font-mono tabular-nums font-semibold text-[var(--text-primary)]">
                                        {completedSteps} / 5 ({progressPercent}%)
                                    </span>
                                </div>
                                <div className="w-full h-1.5 rounded-full bg-[var(--surface-hover)] overflow-hidden">
                                    <div
                                        className={cn(
                                            'h-full rounded-full transition-all duration-300',
                                            completedSteps === 5 ? 'bg-emerald-500' : theme.progressBar
                                        )}
                                        style={{ width: `${progressPercent}%` }}
                                    />
                                </div>
                                <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                                    <span>
                                        {completedSteps === 5
                                            ? t('discordHub.guide.ready', 'Ready to operate')
                                            : t('discordHub.guide.inProgress', 'Setup in progress')}
                                    </span>
                                    <span className="font-mono tabular-nums">
                                        {t('discordHub.guide.remaining', {
                                            defaultValue: '{{count}} remaining',
                                            count: 5 - completedSteps,
                                        })}
                                    </span>
                                </div>
                            </div>
                        </div>

                        {/* 5-Step Grid */}
                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
                            {/* Step 1 */}
                            <div
                                className={cn(
                                    'p-4 rounded-xl border flex flex-col justify-between gap-4 bg-[var(--bg-deep)]',
                                    step1Done ? 'border-emerald-500/30' : 'border-[var(--border)]'
                                )}
                            >
                                <div className="space-y-2">
                                    <div className="flex items-center justify-between">
                                        <span
                                            className={cn(
                                                'w-6 h-6 rounded-full text-xs font-mono tabular-nums font-semibold flex items-center justify-center border',
                                                step1Done
                                                    ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                                                    : 'bg-[var(--surface)] text-[var(--text-secondary)] border-[var(--border)]'
                                            )}
                                        >
                                            {step1Done ? <Check className="w-3.5 h-3.5" strokeWidth={1.75} /> : '1'}
                                        </span>
                                        <StatusBadge
                                            status={step1Done ? 'online' : 'stopped'}
                                            label={
                                                step1Done
                                                    ? t('discordHub.guide.configured', 'Configured')
                                                    : t('discordHub.guide.stepN', { defaultValue: 'Step {{n}}', n: 1 })
                                            }
                                        />
                                    </div>
                                    <h3 className="text-sm font-medium text-[var(--text-primary)]">
                                        {t('discordHub.guide.step1Title', 'Bot Token')}
                                    </h3>
                                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                        <Trans
                                            i18nKey="discordHub.guide.step1Desc"
                                            defaults="Create an app on Discord Dev Portal, open the <b>Bot</b> tab, and copy your <b>Bot Token</b>."
                                            components={{ b: <b className="font-medium text-[var(--text-primary)]" /> }}
                                        />
                                    </p>
                                </div>
                                <div className="pt-3 border-t border-[var(--border)] flex flex-col gap-1.5">
                                    <button
                                        type="button"
                                        onClick={() => openUrl('https://discord.com/developers/applications')}
                                        className={cn(SECONDARY_BTN_CLASS, 'w-full justify-center h-8')}
                                    >
                                        <span>{t('discordHub.guide.devPortal', 'Dev Portal')}</span>
                                        <ExternalLink className="w-3 h-3" strokeWidth={1.5} />
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setActiveTab('bot')}
                                        className={cn(
                                            'w-full h-7 text-xs font-medium text-center transition-colors cursor-pointer',
                                            theme.accentText
                                        )}
                                    >
                                        {step1Done
                                            ? t('discordHub.guide.editToken', 'Edit Token →')
                                            : t('discordHub.guide.enterToken', 'Enter Token →')}
                                    </button>
                                </div>
                            </div>

                            {/* Step 2 */}
                            <div
                                className={cn(
                                    'p-4 rounded-xl border flex flex-col justify-between gap-4 bg-[var(--bg-deep)]',
                                    step2Done ? 'border-emerald-500/30' : 'border-[var(--border)]'
                                )}
                            >
                                <div className="space-y-2">
                                    <div className="flex items-center justify-between">
                                        <span
                                            className={cn(
                                                'w-6 h-6 rounded-full text-xs font-mono tabular-nums font-semibold flex items-center justify-center border',
                                                step2Done
                                                    ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                                                    : 'bg-[var(--surface)] text-[var(--text-secondary)] border-[var(--border)]'
                                            )}
                                        >
                                            {step2Done ? <Check className="w-3.5 h-3.5" strokeWidth={1.75} /> : '2'}
                                        </span>
                                        <StatusBadge
                                            status={step2Done ? 'online' : 'stopped'}
                                            label={
                                                step2Done
                                                    ? t('discordHub.guide.checked', 'Checked')
                                                    : t('discordHub.guide.stepN', { defaultValue: 'Step {{n}}', n: 2 })
                                            }
                                        />
                                    </div>
                                    <h3 className="text-sm font-medium text-[var(--text-primary)]">
                                        {t('discordHub.guide.step2Title', '3 Gateway Intents')}
                                    </h3>
                                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                        <Trans
                                            i18nKey="discordHub.guide.step2Desc"
                                            defaults="In Developer Portal → <b>Bot</b> tab, switch <b>ON</b> these 3 Privileged Gateway Intents:"
                                            components={{ b: <b className="font-medium text-[var(--text-primary)]" /> }}
                                        />
                                    </p>
                                    <ul className="space-y-1 text-xs font-mono text-[var(--text-secondary)]">
                                        <li>Message Content</li>
                                        <li>Server Members</li>
                                        <li>Presence Intent</li>
                                    </ul>
                                </div>
                                <div className="pt-3 border-t border-[var(--border)]">
                                    <div className="py-1.5 px-2.5 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs text-[var(--text-secondary)] text-center">
                                        {t('discordHub.guide.requiredRelay', 'Required for Chat Relay')}
                                    </div>
                                </div>
                            </div>

                            {/* Step 3 */}
                            <div
                                className={cn(
                                    'p-4 rounded-xl border flex flex-col justify-between gap-4 bg-[var(--bg-deep)]',
                                    step3Done ? 'border-emerald-500/30' : 'border-[var(--border)]'
                                )}
                            >
                                <div className="space-y-2">
                                    <div className="flex items-center justify-between">
                                        <span
                                            className={cn(
                                                'w-6 h-6 rounded-full text-xs font-mono tabular-nums font-semibold flex items-center justify-center border',
                                                step3Done
                                                    ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                                                    : 'bg-[var(--surface)] text-[var(--text-secondary)] border-[var(--border)]'
                                            )}
                                        >
                                            {step3Done ? <Check className="w-3.5 h-3.5" strokeWidth={1.75} /> : '3'}
                                        </span>
                                        <StatusBadge
                                            status={step3Done ? 'online' : 'stopped'}
                                            label={
                                                step3Done
                                                    ? t('discordHub.guide.linked', 'Linked')
                                                    : t('discordHub.guide.stepN', { defaultValue: 'Step {{n}}', n: 3 })
                                            }
                                        />
                                    </div>
                                    <h3 className="text-sm font-medium text-[var(--text-primary)]">
                                        {t('discordHub.guide.step3Title', 'Server Guild ID')}
                                    </h3>
                                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                        <Trans
                                            i18nKey="discordHub.guide.step3Desc"
                                            defaults="In Discord: Right click your server icon → <b>Copy Server ID</b> and save it in Bot Credentials."
                                            components={{ b: <b className="font-medium text-[var(--text-primary)]" /> }}
                                        />
                                    </p>
                                </div>
                                <div className="pt-3 border-t border-[var(--border)]">
                                    <button
                                        type="button"
                                        onClick={() => setActiveTab('bot')}
                                        className={cn(SECONDARY_BTN_CLASS, 'w-full justify-center h-8')}
                                    >
                                        {step3Done
                                            ? t('discordHub.guide.guildLinked', 'Edit Guild ID')
                                            : t('discordHub.guide.enterGuild', 'Enter Guild ID')}
                                    </button>
                                </div>
                            </div>

                            {/* Step 4 */}
                            <div
                                className={cn(
                                    'p-4 rounded-xl border flex flex-col justify-between gap-4 bg-[var(--bg-deep)]',
                                    step4Done ? 'border-emerald-500/30' : 'border-[var(--border)]'
                                )}
                            >
                                <div className="space-y-2">
                                    <div className="flex items-center justify-between">
                                        <span
                                            className={cn(
                                                'w-6 h-6 rounded-full text-xs font-mono tabular-nums font-semibold flex items-center justify-center border',
                                                step4Done
                                                    ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                                                    : 'bg-[var(--surface)] text-[var(--text-secondary)] border-[var(--border)]'
                                            )}
                                        >
                                            {step4Done ? <Check className="w-3.5 h-3.5" strokeWidth={1.75} /> : '4'}
                                        </span>
                                        <StatusBadge
                                            status={step4Done ? 'online' : 'stopped'}
                                            label={
                                                step4Done
                                                    ? t('discordHub.guide.invited', 'Invited')
                                                    : t('discordHub.guide.stepN', { defaultValue: 'Step {{n}}', n: 4 })
                                            }
                                        />
                                    </div>
                                    <h3 className="text-sm font-medium text-[var(--text-primary)]">
                                        {t('discordHub.inviteBot', 'Invite Bot')}
                                    </h3>
                                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                        <Trans
                                            i18nKey="discordHub.guide.step4Desc"
                                            defaults="Click <b>Authorize Bot</b> to grant permissions and add the bot to your Discord server."
                                            components={{ b: <b className="font-medium text-[var(--text-primary)]" /> }}
                                        />
                                    </p>
                                </div>
                                <div className="pt-3 border-t border-[var(--border)]">
                                    <button
                                        type="button"
                                        onClick={handleGenerateInvite}
                                        disabled={isCopyingInvite}
                                        className={cn(SECONDARY_BTN_CLASS, 'w-full justify-center h-8')}
                                    >
                                        {isCopyingInvite ? (
                                            <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                                        ) : (
                                            <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        )}
                                        <span>{t('discordHub.guide.authorizeBot', 'Authorize Bot')}</span>
                                    </button>
                                </div>
                            </div>

                            {/* Step 5 */}
                            <div
                                className={cn(
                                    'p-4 rounded-xl border flex flex-col justify-between gap-4 bg-[var(--bg-deep)]',
                                    step5Done ? 'border-emerald-500/30' : 'border-[var(--border)]'
                                )}
                            >
                                <div className="space-y-2">
                                    <div className="flex items-center justify-between">
                                        <span
                                            className={cn(
                                                'w-6 h-6 rounded-full text-xs font-mono tabular-nums font-semibold flex items-center justify-center border',
                                                step5Done
                                                    ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                                                    : 'bg-[var(--surface)] text-[var(--text-secondary)] border-[var(--border)]'
                                            )}
                                        >
                                            {step5Done ? <Check className="w-3.5 h-3.5" strokeWidth={1.75} /> : '5'}
                                        </span>
                                        <StatusBadge
                                            status={step5Done ? 'online' : 'stopped'}
                                            label={
                                                step5Done
                                                    ? t('discordHub.guide.provisioned', 'Provisioned')
                                                    : t('discordHub.guide.stepN', { defaultValue: 'Step {{n}}', n: 5 })
                                            }
                                        />
                                    </div>
                                    <h3 className="text-sm font-medium text-[var(--text-primary)]">
                                        {t('discordHub.guide.step5Title', 'Auto Setup')}
                                    </h3>
                                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                        <Trans
                                            i18nKey="discordHub.guide.step5Desc"
                                            defaults="Click <b>Run 1-Click Setup</b> or type <c>/setup</c> in Discord to provision all channels."
                                            components={{
                                                b: <b className="font-medium text-[var(--text-primary)]" />,
                                                c: (
                                                    <code className="px-1 py-0.5 rounded bg-[var(--surface)] border border-[var(--border)] font-mono text-[var(--text-primary)]" />
                                                ),
                                            }}
                                        />
                                    </p>
                                </div>
                                <div className="pt-3 border-t border-[var(--border)]">
                                    <button
                                        type="button"
                                        onClick={handleRunAutoSetup}
                                        disabled={isAutoSettingUp}
                                        className={cn(
                                            'w-full h-8 px-3 rounded-lg text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50',
                                            theme.primaryButton
                                        )}
                                    >
                                        {isAutoSettingUp ? (
                                            <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                                        ) : (
                                            <Wand2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        )}
                                        <span>{t('discordHub.guide.runSetup', 'Run 1-Click Setup')}</span>
                                    </button>
                                </div>
                            </div>
                        </div>
                    </section>

                    {/* Channel Map & Preview Simulator */}
                    <section className="rounded-xl bg-[var(--surface)] border border-[var(--border)] p-5 space-y-4">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[var(--border)]">
                            <div className="flex items-center gap-2.5">
                                <Layers className={cn('w-4 h-4 shrink-0', theme.accentText)} strokeWidth={1.5} />
                                <div>
                                    <h3 className="text-base font-semibold text-[var(--text-primary)]">
                                        {t('discordHub.explorer.title', 'Interactive Discord Channel Explorer')}
                                    </h3>
                                    <p className="text-xs text-[var(--text-secondary)]">
                                        {t(
                                            'discordHub.explorer.desc',
                                            'Select a channel on the left to preview how live dashboards, alerts, and cross-chat appear in Discord.'
                                        )}
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={handleForceStatusUpdate}
                                className={SECONDARY_BTN_CLASS}
                            >
                                <RefreshCw className={cn('w-3.5 h-3.5', theme.accentText)} strokeWidth={1.5} />
                                <span>{t('discordHub.explorer.forceSync', 'Force Sync Discord Embeds')}</span>
                            </button>
                        </div>

                        <div className="grid grid-cols-1 lg:grid-cols-12 rounded-xl border border-[var(--border)] overflow-hidden bg-[var(--bg-deep)]">
                            {/* Channel List */}
                            <div className="lg:col-span-4 p-4 border-b lg:border-b-0 lg:border-r border-[var(--border)] flex flex-col justify-between gap-4">
                                <div className="space-y-3">
                                    <div className="flex items-center justify-between px-1 text-xs font-medium text-[var(--text-muted)]">
                                        <span className="flex items-center gap-1.5 truncate">
                                            <ChevronRight className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                                            <span className="truncate font-mono">ARK SERVER MANAGER</span>
                                        </span>
                                        <span className="px-2 py-0.5 rounded bg-[var(--surface)] border border-[var(--border)] text-xs font-mono tabular-nums shrink-0">
                                            {t('discordHub.explorer.fiveChannels', '5 Channels')}
                                        </span>
                                    </div>

                                    <div className="space-y-1.5">
                                        {[
                                            {
                                                id: 'status' as const,
                                                name: 'status-dashboard',
                                                title: t('discordHub.explorer.channels.status.title', 'Live Remote Dashboard'),
                                                tag: t('discordHub.explorer.channels.status.tag', 'Gauges & Power'),
                                                icon: Hash,
                                            },
                                            {
                                                id: 'players' as const,
                                                name: 'player-roster',
                                                title: t('discordHub.explorer.channels.players.title', 'Online Survivors'),
                                                tag: t('discordHub.explorer.channels.players.tag', 'Live Roster'),
                                                icon: Hash,
                                            },
                                            {
                                                id: 'chat' as const,
                                                name: 'cross-chat',
                                                title: t('discordHub.explorer.channels.chat.title', '2-Way Cross-Chat Relay'),
                                                tag: t('discordHub.explorer.channels.chat.tag', 'Discord ↔ Game'),
                                                icon: Hash,
                                            },
                                            {
                                                id: 'alerts' as const,
                                                name: 'server-alerts',
                                                title: t('discordHub.explorer.channels.alerts.title', 'Automated Watchdogs'),
                                                tag: t('discordHub.explorer.channels.alerts.tag', 'Crash & Backup'),
                                                icon: Hash,
                                            },
                                            {
                                                id: 'admin' as const,
                                                name: 'admin-console',
                                                title: t('discordHub.explorer.channels.admin.title', 'Private Staff Console'),
                                                tag: t('discordHub.explorer.channels.admin.tag', '/rcon & Moderation'),
                                                icon: Lock,
                                            },
                                        ].map((ch) => {
                                            const isSelected = selectedGuideChannel === ch.id;
                                            const IconComp = ch.icon;
                                            return (
                                                <button
                                                    type="button"
                                                    key={ch.id}
                                                    onClick={() => setSelectedGuideChannel(ch.id)}
                                                    className={cn(
                                                        'w-full text-left p-2.5 rounded-lg border transition-colors duration-150 cursor-pointer flex items-center justify-between gap-2',
                                                        isSelected
                                                            ? theme.activeRow
                                                            : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                                                    )}
                                                >
                                                    <div className="flex items-center gap-2.5 min-w-0">
                                                        <IconComp
                                                            className={cn(
                                                                'w-4 h-4 shrink-0',
                                                                isSelected ? theme.accentText : 'text-[var(--text-muted)]'
                                                            )}
                                                            strokeWidth={1.5}
                                                        />
                                                        <div className="min-w-0">
                                                            <div className="font-mono text-xs font-medium text-[var(--text-primary)] truncate">
                                                                #{ch.name}
                                                            </div>
                                                            <div className="text-xs text-[var(--text-muted)] truncate">
                                                                {ch.title}
                                                            </div>
                                                        </div>
                                                    </div>
                                                    <span className="text-xs px-2 py-0.5 rounded bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-muted)] shrink-0">
                                                        {ch.tag}
                                                    </span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>

                                <p className="pt-3 border-t border-[var(--border)] text-xs text-[var(--text-muted)]">
                                    {t(
                                        'discordHub.explorer.tip',
                                        'Created automatically in your Discord server when running 1-Click Auto Setup.'
                                    )}
                                </p>
                            </div>

                            {/* Simulator Preview */}
                            <div className="lg:col-span-8 p-5 flex flex-col justify-between min-h-[380px] bg-[var(--surface)]">
                                <div className="flex items-center justify-between gap-3 pb-3 mb-4 border-b border-[var(--border)]">
                                    <div className="flex items-center gap-2 min-w-0">
                                        <Hash className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                        <span className="font-mono font-semibold text-sm text-[var(--text-primary)]">
                                            {selectedGuideChannel === 'status' && 'status-dashboard'}
                                            {selectedGuideChannel === 'players' && 'player-roster'}
                                            {selectedGuideChannel === 'chat' && 'cross-chat'}
                                            {selectedGuideChannel === 'alerts' && 'server-alerts'}
                                            {selectedGuideChannel === 'admin' && 'admin-console'}
                                        </span>
                                        <span className="text-[var(--border-hover)] hidden sm:inline">|</span>
                                        <span className="text-xs text-[var(--text-secondary)] truncate hidden sm:inline">
                                            {selectedGuideChannel === 'status' &&
                                                t('discordHub.explorer.topic.status', 'Real-time interactive server control dashboard')}
                                            {selectedGuideChannel === 'players' &&
                                                t('discordHub.explorer.topic.players', 'Live connected survivors across all cluster nodes')}
                                            {selectedGuideChannel === 'chat' &&
                                                t('discordHub.explorer.topic.chat', 'Two-way in-game chat bridge')}
                                            {selectedGuideChannel === 'alerts' &&
                                                t('discordHub.explorer.topic.alerts', 'Automated crash detection & restart countdowns')}
                                            {selectedGuideChannel === 'admin' &&
                                                t('discordHub.explorer.topic.admin', 'Staff-only remote RCON & player management')}
                                        </span>
                                    </div>
                                    <StatusBadge
                                        status="online"
                                        label={t('discordHub.sim.liveSimulator', 'Preview')}
                                    />
                                </div>

                                <div className="flex-1 flex flex-col justify-center">
                                    {selectedGuideChannel === 'status' && (
                                        <div className="p-4 rounded-xl bg-[var(--bg-deep)] border border-[var(--border)] border-l-4 border-l-emerald-500 space-y-4">
                                            <div className="flex items-center justify-between gap-2">
                                                <div className="flex items-center gap-2.5">
                                                    <div className="w-8 h-8 rounded-lg bg-[#5865F2] flex items-center justify-center font-semibold text-white text-xs">
                                                        {engine}
                                                    </div>
                                                    <div>
                                                        <div className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                                            <span>ARK Server Manager Bot</span>
                                                            <span className="text-[11px] px-1.5 py-0.5 rounded bg-[#5865F2]/15 text-[#5865F2] border border-[#5865F2]/25 font-medium">
                                                                BOT
                                                            </span>
                                                        </div>
                                                        <div className="text-xs text-[var(--text-muted)]">
                                                            {t('discordHub.sim.dashboardSub', 'Cluster Dashboard • Real-time Sync')}
                                                        </div>
                                                    </div>
                                                </div>
                                                <StatusBadge
                                                    status="online"
                                                    label={t('discordHub.sim.clusterOnline', 'Cluster Online')}
                                                />
                                            </div>

                                            <div className="p-3.5 rounded-lg bg-[var(--surface)] border border-[var(--border)] space-y-3">
                                                <div className="flex flex-wrap items-center justify-between gap-2">
                                                    {clusterServers.length > 1 ? (
                                                        <select
                                                            value={simulatedServerIndex}
                                                            onChange={(e) => setSimulatedServerIndex(Number(e.target.value))}
                                                            className="h-8 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg px-2.5 text-xs font-medium text-[var(--text-primary)] focus:outline-none"
                                                        >
                                                            {clusterServers.map((s, idx) => (
                                                                <option key={s.id} value={idx}>
                                                                    {s.name}
                                                                </option>
                                                            ))}
                                                        </select>
                                                    ) : (
                                                        <span className="font-medium text-[var(--text-primary)] text-xs">
                                                            {simulatedServer?.name ||
                                                                (isAse
                                                                    ? t('discordHub.sim.aseServer', 'ARK: Survival Evolved Server')
                                                                    : t('discordHub.sim.asaServer', 'ARK Ascended Server #1 (The Island)'))}
                                                        </span>
                                                    )}
                                                    <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
                                                        {t('discordHub.sim.mapPort', {
                                                            defaultValue: 'Map: {{map}} • Port {{port}}',
                                                            map: simulatedServer?.map_name || 'The Island',
                                                            port: simulatedServer?.port || 7777,
                                                        })}
                                                    </span>
                                                </div>

                                                <div className="grid grid-cols-3 gap-2 text-xs">
                                                    <div className="p-2.5 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)]">
                                                        <div className="text-xs text-[var(--text-muted)]">
                                                            {t('discordHub.sim.activeSurvivors', 'Active Survivors')}
                                                        </div>
                                                        <div className="font-mono tabular-nums font-semibold text-emerald-500 mt-0.5">
                                                            {activePlayers.length || 3} / 70
                                                        </div>
                                                    </div>
                                                    <div className="p-2.5 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)]">
                                                        <div className="text-xs text-[var(--text-muted)]">
                                                            {t('discordHub.sim.cpuUsage', 'CPU Usage')}
                                                        </div>
                                                        <div className="font-mono tabular-nums font-semibold text-[var(--text-primary)] mt-0.5">
                                                            24.5%
                                                        </div>
                                                    </div>
                                                    <div className="p-2.5 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)]">
                                                        <div className="text-xs text-[var(--text-muted)]">
                                                            {t('discordHub.sim.ramUsage', 'RAM Usage')}
                                                        </div>
                                                        <div className="font-mono tabular-nums font-semibold text-[var(--text-primary)] mt-0.5">
                                                            8.2 / 32 GB
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>

                                            <div className="space-y-2">
                                                <div className="text-xs font-medium text-[var(--text-muted)]">
                                                    {t('discordHub.sim.actionButtons', 'Discord interactive action buttons')}
                                                </div>
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <button
                                                        type="button"
                                                        onClick={() => toast.success(t('discordHub.sim.toastStart', 'Simulated: Starting ARK Server via Discord'))}
                                                        className="h-8 px-3 rounded-lg bg-emerald-500/12 hover:bg-emerald-500/20 text-emerald-600 dark:text-[#4cc38a] border border-emerald-500/25 font-medium text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                                                    >
                                                        <Play className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                        <span>{t('common.start', 'Start')}</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => toast.success(t('discordHub.sim.toastStop', 'Simulated: Safe shutdown with 60s confirmation'))}
                                                        className="h-8 px-3 rounded-lg bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-[#e5484d] border border-rose-500/25 font-medium text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                                                    >
                                                        <Square className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                        <span>{t('common.stop', 'Stop')}</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => toast.success(t('discordHub.sim.toastRestart', 'Simulated: Restarting with 60s countdown'))}
                                                        className="h-8 px-3 rounded-lg bg-amber-500/12 hover:bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/25 font-medium text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                                                    >
                                                        <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                        <span>{t('discordHub.sim.restartGuard', 'Restart (60s Guard)')}</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => toast.success(t('discordHub.sim.toastSave', 'Simulated: World saved and backup created'))}
                                                        className={SECONDARY_BTN_CLASS}
                                                    >
                                                        <Save className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                        <span>{t('discordHub.sim.saveBackup', 'Save & Backup')}</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => toast.success(t('discordHub.sim.toastRefresh', 'Simulated: Live gauges refreshed'))}
                                                        className={SECONDARY_BTN_CLASS}
                                                    >
                                                        <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                        <span>{t('common.refresh', 'Refresh')}</span>
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    )}

                                    {selectedGuideChannel === 'players' && (
                                        <div className="p-4 rounded-xl bg-[var(--bg-deep)] border border-[var(--border)] border-l-4 border-l-sky-500 space-y-3">
                                            <div className="flex items-center justify-between">
                                                <div className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                                    <Users className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                                                    <span>{t('discordHub.sim.rosterTitle', 'Connected Survivors Roster')}</span>
                                                </div>
                                                <StatusBadge status="online" label={t('discordHub.sim.twoOnline', '2 Online')} />
                                            </div>
                                            <div className="space-y-2">
                                                {[
                                                    { initials: 'RH', name: 'RexHunter', tribe: 'Apex Predator', steam: '76561198012345678', mins: '142m', ping: '24ms' },
                                                    { initials: 'DT', name: 'DinoTamer99', tribe: 'Solo Nomad', steam: '76561198087654321', mins: '58m', ping: '38ms' },
                                                ].map((row) => (
                                                    <div
                                                        key={row.steam}
                                                        className="p-3 rounded-lg bg-[var(--surface)] border border-[var(--border)] flex items-center justify-between gap-3"
                                                    >
                                                        <div className="flex items-center gap-3 min-w-0">
                                                            <div className="w-7 h-7 rounded-full bg-sky-500/15 text-sky-400 border border-sky-500/25 flex items-center justify-center font-medium text-xs shrink-0">
                                                                {row.initials}
                                                            </div>
                                                            <div className="min-w-0">
                                                                <div className="text-xs font-medium text-[var(--text-primary)] flex items-center gap-2">
                                                                    <span>{row.name}</span>
                                                                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--bg-deep)] border border-[var(--border)] font-mono text-[var(--text-secondary)]">
                                                                        [{row.tribe}]
                                                                    </span>
                                                                </div>
                                                                <div className="text-xs text-[var(--text-muted)] font-mono truncate">
                                                                    SteamID: {row.steam} • {t('discordHub.sim.playtime', { defaultValue: 'Playtime: {{value}}', value: row.mins })}
                                                                </div>
                                                            </div>
                                                        </div>
                                                        <span className="text-xs font-mono tabular-nums text-emerald-500 font-medium shrink-0">
                                                            {row.ping}
                                                        </span>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )}

                                    {selectedGuideChannel === 'chat' && (
                                        <div className="p-4 rounded-xl bg-[var(--bg-deep)] border border-[var(--border)] space-y-3">
                                            <div className="text-xs font-medium text-[var(--text-secondary)] flex items-center justify-between pb-2 border-b border-[var(--border)]">
                                                <span>{t('discordHub.sim.chatStream', '2-Way Discord ↔ In-Game Chat Stream')}</span>
                                                <StatusBadge status="online" label={t('discordHub.sim.activeRelay', 'Active Relay')} />
                                            </div>
                                            <div className="space-y-3">
                                                <div className="flex items-start gap-3">
                                                    <div className="w-7 h-7 rounded-lg bg-emerald-500/15 text-emerald-500 border border-emerald-500/25 flex items-center justify-center font-semibold text-[11px] shrink-0">
                                                        ARK
                                                    </div>
                                                    <div>
                                                        <div className="flex items-center gap-2">
                                                            <span className="text-xs font-medium text-emerald-500">
                                                                {t('discordHub.sim.gameAuthor', '[Game - The Island] RexHunter')}
                                                            </span>
                                                            <span className="text-xs text-[var(--text-muted)]">
                                                                {t('discordHub.sim.todayAt', { defaultValue: 'Today at {{time}}', time: '4:20 PM' })}
                                                            </span>
                                                        </div>
                                                        <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                                            {t('discordHub.sim.chatMsg1', 'Anyone want to run the lava cave on carno island?')}
                                                        </p>
                                                    </div>
                                                </div>
                                                <div className="flex items-start gap-3">
                                                    <div className="w-7 h-7 rounded-lg bg-[#5865F2]/15 text-[#5865F2] border border-[#5865F2]/25 flex items-center justify-center font-semibold text-[11px] shrink-0">
                                                        ADM
                                                    </div>
                                                    <div>
                                                        <div className="flex items-center gap-2">
                                                            <span className="text-xs font-medium text-[#5865F2]">ServerOwner (Discord)</span>
                                                            <span className="text-xs text-[var(--text-muted)]">
                                                                {t('discordHub.sim.todayAt', { defaultValue: 'Today at {{time}}', time: '4:21 PM' })}
                                                            </span>
                                                        </div>
                                                        <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                                            {t('discordHub.sim.chatMsg2', "I'll join in 10 minutes, let me finish crafting kibble.")}
                                                        </p>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    )}

                                    {selectedGuideChannel === 'alerts' && (
                                        <div className="space-y-3">
                                            <div className="p-3.5 rounded-xl bg-[var(--bg-deep)] border border-[var(--border)] border-l-4 border-l-rose-500 space-y-1">
                                                <div className="flex items-center justify-between text-xs font-semibold text-rose-500">
                                                    <span>{t('discordHub.sim.alertCrashTitle', 'Server Watchdog: Unexpected Exit Detected')}</span>
                                                    <span className="font-mono text-[var(--text-muted)] font-normal">{t('discordHub.sim.justNow', 'Just now')}</span>
                                                </div>
                                                <p className="text-xs text-[var(--text-secondary)]">
                                                    <Trans
                                                        i18nKey="discordHub.sim.alertCrashDesc"
                                                        defaults="Server <b>The Island #1</b> terminated unexpectedly. Failover watchdog restarted the node in 12s."
                                                        components={{ b: <b className="font-medium text-[var(--text-primary)]" /> }}
                                                    />
                                                </p>
                                            </div>
                                            <div className="p-3.5 rounded-xl bg-[var(--bg-deep)] border border-[var(--border)] border-l-4 border-l-emerald-500 space-y-1">
                                                <div className="flex items-center justify-between text-xs font-semibold text-emerald-500">
                                                    <span>{t('discordHub.sim.alertBackupTitle', 'Scheduled World Backup Archive Created')}</span>
                                                    <span className="font-mono text-[var(--text-muted)] font-normal">{t('discordHub.sim.tenMinAgo', '10m ago')}</span>
                                                </div>
                                                <p className="text-xs text-[var(--text-secondary)]">
                                                    <Trans
                                                        i18nKey="discordHub.sim.alertBackupDesc"
                                                        defaults="Cluster backup archive created: <c>backup_2026-12-16_1600.zip</c> (418 MB)."
                                                        components={{ c: <code className="text-[var(--text-primary)] font-mono" /> }}
                                                    />
                                                </p>
                                            </div>
                                        </div>
                                    )}

                                    {selectedGuideChannel === 'admin' && (
                                        <div className="p-4 rounded-xl bg-[var(--bg-deep)] border border-[var(--border)] border-l-4 border-l-amber-500 space-y-3">
                                            <div className="flex items-center justify-between pb-2 border-b border-[var(--border)]">
                                                <span className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                                    <Lock className="w-3.5 h-3.5 text-amber-500" strokeWidth={1.5} />
                                                    <span>{t('discordHub.sim.adminChannel', 'Restricted Staff Admin Channel')}</span>
                                                </span>
                                                <StatusBadge status="restarting" label={t('discordHub.sim.adminOnly', 'Admin Only')} />
                                            </div>
                                            <div className="p-3 rounded-lg bg-[var(--surface)] border border-[var(--border)] font-mono text-xs space-y-1.5">
                                                <div className="text-[var(--text-primary)]">
                                                    <span className="text-[var(--text-muted)]">{t('discordHub.sim.user', 'User:')}</span> /rcon server:1 command:&quot;DoExit&quot;
                                                </div>
                                                <div className="text-emerald-500 pl-3 border-l-2 border-emerald-500/40">
                                                    {t('discordHub.sim.rconDispatched', '[ARK-BOT] RCON Command Dispatched: World saved. Exiting safely.')}
                                                </div>
                                                <div className="text-xs text-[var(--text-muted)] pl-3">
                                                    {t('discordHub.sim.auditLogged', 'Logged to Audit Trail: @ServerOwner invoked DoExit on Server #1.')}
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    </section>

                    {/* Slash Commands Explorer */}
                    <section className="rounded-xl bg-[var(--surface)] border border-[var(--border)] p-5 space-y-4">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[var(--border)]">
                            <div className="flex items-center gap-2.5">
                                <Terminal className={cn('w-4 h-4 shrink-0', theme.accentText)} strokeWidth={1.5} />
                                <div>
                                    <h3 className="text-base font-semibold text-[var(--text-primary)]">
                                        {t('discordHub.commands.title', 'Discord Slash Commands Reference')}
                                    </h3>
                                    <p className="text-xs text-[var(--text-secondary)]">
                                        {t('discordHub.commands.desc', 'Click any command below to copy it to your clipboard.')}
                                    </p>
                                </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                                <div className="relative">
                                    <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" strokeWidth={1.5} />
                                    <input
                                        type="text"
                                        value={commandSearch}
                                        onChange={(e) => setCommandSearch(e.target.value)}
                                        placeholder={t('discordHub.commands.searchPlaceholder', 'Search command...')}
                                        className="h-9 pl-8 pr-7 rounded-lg bg-[var(--input-background)] border border-[var(--input-border)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--border-hover)] w-52"
                                    />
                                    {commandSearch && (
                                        <button
                                            type="button"
                                            onClick={() => setCommandSearch('')}
                                            aria-label={t('common.clear', 'Clear')}
                                            className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                        >
                                            <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        </button>
                                    )}
                                </div>

                                <FilterTabs<CommandCategory>
                                    engine={engine}
                                    value={commandCategory}
                                    onChange={setCommandCategory}
                                    items={[
                                        { id: 'all', label: t('common.all', 'All') },
                                        { id: 'control', label: t('discordHub.commands.catControls', 'Controls') },
                                        { id: 'players', label: t('common.players', 'Players') },
                                        { id: 'admin', label: t('discordHub.commands.catAdmin', 'Admin') },
                                    ]}
                                />
                            </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                            {slashCommands.map((item) => (
                                <button
                                    type="button"
                                    key={item.cmd}
                                    onClick={() => copyToClipboard(item.cmd)}
                                    className="p-4 rounded-xl bg-[var(--bg-deep)] border border-[var(--border)] hover:border-[var(--border-hover)] hover:bg-[var(--surface-hover)] transition-colors duration-150 cursor-pointer text-left flex flex-col justify-between gap-3"
                                >
                                    <div className="space-y-1.5">
                                        <div className="flex items-center justify-between gap-2">
                                            <code className={cn('font-mono text-xs font-semibold', theme.accentText)}>
                                                {item.cmd}
                                            </code>
                                            <span
                                                className={cn(
                                                    'text-[11px] font-medium px-2 py-0.5 rounded-[6px] border shrink-0',
                                                    item.tier === 'Admin'
                                                        ? 'bg-rose-500/10 text-rose-500 border-rose-500/25'
                                                        : item.tier === 'Moderator'
                                                            ? 'bg-amber-500/10 text-amber-500 border-amber-500/25'
                                                            : 'bg-emerald-500/10 text-emerald-500 border-emerald-500/25'
                                                )}
                                            >
                                                {t(`discordHub.tiers.${item.tier}`, item.tier)}
                                            </span>
                                        </div>
                                        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{item.desc}</p>
                                    </div>
                                    <div className="pt-2.5 border-t border-[var(--border)] flex items-center justify-between text-xs w-full">
                                        <span className="font-mono text-[var(--text-muted)] truncate">{item.example}</span>
                                        {copiedSnippet === item.cmd ? (
                                            <span className="text-emerald-500 font-medium inline-flex items-center gap-1 shrink-0">
                                                <Check className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                {t('discordHub.commands.copied', 'Copied')}
                                            </span>
                                        ) : (
                                            <span className="text-[var(--text-muted)] inline-flex items-center gap-1 shrink-0">
                                                <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                {t('discordHub.commands.clickToCopy', 'Copy')}
                                            </span>
                                        )}
                                    </div>
                                </button>
                            ))}
                        </div>
                    </section>
                </div>
            )}

            {/* TAB: LIVE CROSS-CHAT */}
            {activeTab === 'chat' && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                    <div className="lg:col-span-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] p-5 flex flex-col h-[600px]">
                        <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-[var(--border)]">
                            <div className="flex items-center gap-2.5">
                                <span
                                    className={cn(
                                        'w-2 h-2 rounded-full shrink-0',
                                        bridgeStatus.gateway_connected ? 'bg-emerald-500' : 'bg-[var(--text-muted)]'
                                    )}
                                />
                                <span className="text-sm font-semibold text-[var(--text-primary)]">
                                    {t('discordHub.chat.feedTitle', 'Live Relay Feed')}
                                </span>
                                <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
                                    ({filteredMessages.length})
                                </span>
                            </div>

                            <FilterTabs<'all' | 'discord' | 'game' | 'system'>
                                engine={engine}
                                value={chatFilter}
                                onChange={setChatFilter}
                                items={[
                                    { id: 'all', label: t('discordHub.chat.filters.all', 'All') },
                                    { id: 'discord', label: t('discordHub.chat.filters.discord', 'Discord') },
                                    { id: 'game', label: t('discordHub.chat.filters.game', 'Game') },
                                    { id: 'system', label: t('discordHub.chat.filters.system', 'System') },
                                ]}
                            />
                        </div>

                        <div className="flex-1 overflow-y-auto space-y-2.5 py-4 pr-1 custom-scrollbar">
                            {filteredMessages.length === 0 ? (
                                <div className="flex flex-col items-center justify-center h-full text-center text-[var(--text-muted)] gap-2">
                                    <MessageSquare className="w-7 h-7 opacity-40" strokeWidth={1.5} />
                                    <p className="text-xs max-w-sm">
                                        {t(
                                            'discordHub.chat.empty',
                                            'No chat messages yet. Messages from Discord and ARK servers will stream here.'
                                        )}
                                    </p>
                                </div>
                            ) : (
                                filteredMessages.map((msg) => (
                                    <div
                                        key={msg.id}
                                        className="p-3 rounded-lg border border-[var(--border)] bg-[var(--bg-deep)] flex items-start gap-3"
                                    >
                                        <div className="mt-0.5 shrink-0">
                                            {msg.source === 'discord' && (
                                                <div className="w-8 h-8 rounded-lg bg-[#5865F2] flex items-center justify-center text-white">
                                                    <DiscordIcon className="w-4 h-4" />
                                                </div>
                                            )}
                                            {msg.source === 'game' && (
                                                <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-500/25 text-sky-400 flex items-center justify-center font-semibold text-xs">
                                                    ARK
                                                </div>
                                            )}
                                            {msg.source === 'admin' && (
                                                <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/25 text-amber-400 flex items-center justify-center">
                                                    <Shield className="w-4 h-4" strokeWidth={1.5} />
                                                </div>
                                            )}
                                            {msg.source === 'system' && (
                                                <div className="w-8 h-8 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-[var(--text-secondary)] flex items-center justify-center">
                                                    <Bot className="w-4 h-4" strokeWidth={1.5} />
                                                </div>
                                            )}
                                        </div>

                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-center gap-2 mb-1 flex-wrap">
                                                <span className="font-medium text-xs text-[var(--text-primary)]">{msg.author}</span>
                                                {msg.tribe && (
                                                    <span className="px-1.5 py-0.5 rounded text-[11px] bg-[var(--surface)] border border-[var(--border)] text-[var(--text-secondary)]">
                                                        [{msg.tribe}]
                                                    </span>
                                                )}
                                                {msg.serverName && (
                                                    <span className="text-xs text-[var(--text-muted)]">({msg.serverName})</span>
                                                )}
                                                <span className="text-xs font-mono tabular-nums text-[var(--text-muted)] ml-auto">
                                                    {msg.timestamp.toLocaleTimeString()}
                                                </span>
                                            </div>
                                            <p className="text-xs text-[var(--text-secondary)] break-words">{msg.content}</p>
                                        </div>
                                    </div>
                                ))
                            )}
                            <div ref={chatEndRef} />
                        </div>

                        <form onSubmit={handleSendMessage} className="pt-3 border-t border-[var(--border)] flex items-center gap-2">
                            <input
                                type="text"
                                placeholder={t(
                                    'discordHub.chat.inputPlaceholder',
                                    'Broadcast a message across Discord and in-game chat...'
                                )}
                                value={chatInput}
                                onChange={(e) => setChatInput(e.target.value)}
                                className={INPUT_CLASS}
                            />
                            <button
                                type="submit"
                                className={cn(
                                    'h-10 px-4 rounded-lg text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0',
                                    theme.primaryButton
                                )}
                            >
                                <Send className="w-3.5 h-3.5" strokeWidth={1.5} />
                                <span>{t('discordHub.chat.send', 'Send')}</span>
                            </button>
                        </form>
                    </div>

                    <div className="space-y-5">
                        <section className="rounded-xl bg-[var(--surface)] border border-[var(--border)] p-5 space-y-3">
                            <h3 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                <ServerIcon className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                                <span>
                                    {t('discordHub.chat.activeServers', {
                                        defaultValue: 'Cluster Servers ({{count}})',
                                        count: clusterServers.length,
                                    })}
                                </span>
                            </h3>
                            <div className="space-y-2">
                                {clusterServers.map((s) => {
                                    const sRec = s as Record<string, unknown>;
                                    const cfg = sRec.config as Record<string, unknown> | undefined;
                                    const port = (sRec.port as number) || (cfg?.port as number) || (cfg?.gamePort as number) || 7777;
                                    const map = (sRec.map_name as string) || (cfg?.mapName as string) || 'The Island';
                                    const isOnline = s.status === 'running' || s.status === 'online';
                                    return (
                                        <div
                                            key={s.id}
                                            className="p-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] flex items-center justify-between gap-2"
                                        >
                                            <div className="min-w-0">
                                                <div className="text-xs font-medium text-[var(--text-primary)] truncate">{s.name}</div>
                                                <div className="text-xs font-mono text-[var(--text-muted)] truncate">
                                                    Port {port} • {map}
                                                </div>
                                            </div>
                                            <StatusBadge
                                                status={isOnline ? 'online' : 'stopped'}
                                                label={isOnline ? t('common.online', 'Online') : t('common.stopped', 'Stopped')}
                                            />
                                        </div>
                                    );
                                })}
                            </div>
                        </section>

                        <section className="rounded-xl bg-[var(--surface)] border border-[var(--border)] p-5 space-y-3">
                            <div className="flex items-center justify-between">
                                <h3 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                    <Users className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                                    <span>{t('discordHub.chat.onlineSurvivors', 'Online Survivors')}</span>
                                </h3>
                                <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
                                    {activePlayers.length}
                                </span>
                            </div>
                            {activePlayers.length === 0 ? (
                                <div className="text-center py-6 text-[var(--text-muted)] text-xs">
                                    {t('discordHub.chat.noPlayers', 'No players currently logged into cluster servers.')}
                                </div>
                            ) : (
                                <div className="space-y-2 max-h-48 overflow-y-auto pr-1 custom-scrollbar">
                                    {activePlayers.map((p) => (
                                        <div
                                            key={p.steam_id}
                                            className="p-2.5 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] flex items-center justify-between text-xs gap-2"
                                        >
                                            <div className="min-w-0">
                                                <div className="font-medium text-[var(--text-primary)] truncate">{p.name}</div>
                                                <div className="text-xs text-[var(--text-muted)] truncate">
                                                    {p.tribe ? `[${p.tribe}]` : t('discordHub.chat.solo', 'Solo')}
                                                </div>
                                            </div>
                                            <div className="text-xs font-mono tabular-nums text-[var(--text-muted)] text-right shrink-0">
                                                <div>{p.playtime_minutes}m</div>
                                                <div>{p.ping}ms</div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </section>
                    </div>
                </div>
            )}

            {/* TAB: STATUS & EMBEDS */}
            {activeTab === 'status' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                    <section className="rounded-xl bg-[var(--surface)] border border-[var(--border)] p-5 space-y-4">
                        <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--border)]">
                            <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                <Activity className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                                <span>{t('discordHub.status.previewTitle', 'Live Discord Embed Preview')}</span>
                            </h3>
                            <button
                                type="button"
                                onClick={handleForceStatusUpdate}
                                className={cn(
                                    'h-8 px-3 rounded-lg text-xs transition-colors cursor-pointer',
                                    theme.primaryButton
                                )}
                            >
                                {t('discordHub.status.forceUpdate', 'Force Update Embed')}
                            </button>
                        </div>

                        <div className="p-4 rounded-xl bg-[var(--bg-deep)] border border-[var(--border)] border-l-4 border-l-[#5865F2] space-y-4">
                            <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-sm text-[var(--text-primary)]">
                                    {t('discordHub.status.embedTitle', {
                                        defaultValue: '{{game}} Cluster Dashboard',
                                        game: isAse ? 'ARK: Survival Evolved' : 'ARK: Survival Ascended',
                                    })}
                                </span>
                                <StatusBadge status="online" label={t('common.online', 'Online')} />
                            </div>

                            <div className="text-xs text-[var(--text-secondary)]">
                                {t('discordHub.status.clusterStatus', {
                                    defaultValue: 'Cluster Status: {{online}} / {{total}} Servers Running',
                                    online: onlineServersCount,
                                    total: clusterServers.length,
                                })}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                                {clusterServers.map((s) => {
                                    const sRec = s as Record<string, unknown>;
                                    const cfg = sRec.config as Record<string, unknown> | undefined;
                                    const map = (sRec.map_name as string) || (cfg?.mapName as string) || 'The Island';
                                    const maxP = (sRec.max_players as number) || (sRec.maxPlayers as number) || (cfg?.maxPlayers as number) || 70;
                                    const isRunning = s.status === 'running' || s.status === 'online';
                                    return (
                                        <div key={s.id} className="p-3 rounded-lg bg-[var(--surface)] border border-[var(--border)] space-y-1">
                                            <div className="font-medium text-[var(--text-primary)] flex items-center justify-between gap-2">
                                                <span className="truncate">{s.name}</span>
                                                <StatusBadge
                                                    status={isRunning ? 'online' : 'stopped'}
                                                    label={isRunning ? t('common.online', 'Online') : t('common.stopped', 'Stopped')}
                                                />
                                            </div>
                                            <div className="text-xs text-[var(--text-muted)]">
                                                {t('discordHub.status.mapValue', { defaultValue: 'Map: {{map}}', map })}
                                            </div>
                                            <div className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
                                                {t('discordHub.status.playersValue', {
                                                    defaultValue: 'Players: {{count}} / {{max}}',
                                                    count: (sRec.playerCount as number) || 0,
                                                    max: maxP,
                                                })}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>

                            <div className="text-xs text-[var(--text-muted)] pt-2 border-t border-[var(--border)] flex items-center justify-between">
                                <span>{isAse ? 'ARK: Survival Evolved' : 'ARK: Survival Ascended'}</span>
                                <span className="font-mono tabular-nums">
                                    {t('discordHub.status.updatesEvery', {
                                        defaultValue: 'Updates every {{seconds}}s',
                                        seconds: config.status_update_interval || 60,
                                    })}
                                </span>
                            </div>
                        </div>
                    </section>

                    <section className="rounded-xl bg-[var(--surface)] border border-[var(--border)] p-5 space-y-4">
                        <h3 className="text-base font-semibold text-[var(--text-primary)] pb-3 border-b border-[var(--border)]">
                            {t('discordHub.status.channelsTitle', 'Embed Channels & Scheduling')}
                        </h3>

                        <div className="space-y-4">
                            <div className="space-y-1.5">
                                <label className="block text-xs font-medium text-[var(--text-secondary)]">
                                    {t('discordHub.status.serverListChannel', 'Server List Embed Channel ID')}
                                </label>
                                <input
                                    type="text"
                                    placeholder={t('discordHub.status.channelPlaceholder1', 'e.g. 12048918239120938')}
                                    value={config.server_list_channel_id}
                                    onChange={(e) => setConfig((prev) => ({ ...prev, server_list_channel_id: e.target.value }))}
                                    className={cn(INPUT_CLASS, 'font-mono')}
                                />
                                <p className="text-xs text-[var(--text-muted)]">
                                    {t(
                                        'discordHub.status.serverListChannelHint',
                                        'Channel where the persistent server overview card is pinned and updated.'
                                    )}
                                </p>
                            </div>

                            <div className="space-y-1.5">
                                <label className="block text-xs font-medium text-[var(--text-secondary)]">
                                    {t('discordHub.status.playerListChannel', 'Player List Embed Channel ID')}
                                </label>
                                <input
                                    type="text"
                                    placeholder={t('discordHub.status.channelPlaceholder2', 'e.g. 12048918239120939')}
                                    value={config.player_list_channel_id}
                                    onChange={(e) => setConfig((prev) => ({ ...prev, player_list_channel_id: e.target.value }))}
                                    className={cn(INPUT_CLASS, 'font-mono')}
                                />
                            </div>

                            <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                    <label className="text-xs font-medium text-[var(--text-secondary)]">
                                        {t('discordHub.status.updateInterval', 'Update Interval (Seconds)')}
                                    </label>
                                    <span className={cn('text-sm font-mono tabular-nums font-semibold', theme.accentText)}>
                                        {config.status_update_interval}s
                                    </span>
                                </div>
                                <input
                                    type="range"
                                    min="30"
                                    max="300"
                                    step="10"
                                    value={config.status_update_interval}
                                    onChange={(e) =>
                                        setConfig((prev) => ({ ...prev, status_update_interval: Number(e.target.value) }))
                                    }
                                    className={cn('w-full cursor-pointer', accentRangeClass)}
                                />
                                <div className="flex justify-between text-xs text-[var(--text-muted)] font-mono tabular-nums">
                                    <span>{t('discordHub.status.interval30', '30s (Fast)')}</span>
                                    <span>{t('discordHub.status.interval60', '60s (Recommended)')}</span>
                                    <span>{t('discordHub.status.interval300', '300s (Low CPU)')}</span>
                                </div>
                            </div>

                            <button
                                type="button"
                                onClick={handleSaveConfig}
                                disabled={isSaving}
                                className={cn(
                                    'w-full h-10 rounded-lg text-xs inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50',
                                    theme.primaryButton
                                )}
                            >
                                {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" strokeWidth={1.5} />}
                                <span>{t('discordHub.status.saveChannels', 'Save Embed Channels')}</span>
                            </button>
                        </div>
                    </section>
                </div>
            )}

            {/* TAB: ALERTS & WEBHOOKS */}
            {activeTab === 'alerts' && (
                <section className="rounded-xl bg-[var(--surface)] border border-[var(--border)] p-5 space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border)]">
                        <div>
                            <h3 className="text-base font-semibold text-[var(--text-primary)]">
                                {t('discordHub.alerts.title', 'Automated Webhook & Discord Alerts')}
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                {t('discordHub.alerts.desc', 'Send rich Discord embed alerts when critical server events occur.')}
                            </p>
                        </div>

                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() =>
                                    setConfig((prev) => ({
                                        ...prev,
                                        notify_player_join_leave: true,
                                        notify_server_crashes: true,
                                        notify_server_recovery: true,
                                        notify_scheduled_restarts: true,
                                        notify_backup_completion: true,
                                        notify_performance_alerts: true,
                                        notify_mod_watchdog: true,
                                        notify_anti_cheat: true,
                                    }))
                                }
                                className={SECONDARY_BTN_CLASS}
                            >
                                {t('discordHub.alerts.enableAll', 'Enable All')}
                            </button>
                            <button
                                type="button"
                                onClick={() =>
                                    setConfig((prev) => ({
                                        ...prev,
                                        notify_player_join_leave: false,
                                        notify_server_crashes: false,
                                        notify_server_recovery: false,
                                        notify_scheduled_restarts: false,
                                        notify_backup_completion: false,
                                        notify_performance_alerts: false,
                                        notify_mod_watchdog: false,
                                        notify_anti_cheat: false,
                                    }))
                                }
                                className={SECONDARY_BTN_CLASS}
                            >
                                {t('discordHub.alerts.disableAll', 'Disable All')}
                            </button>
                        </div>
                    </div>

                    <div className="p-4 rounded-xl bg-[var(--bg-deep)] border border-[var(--border)] space-y-2">
                        <label className="block text-xs font-medium text-[var(--text-secondary)]">
                            {t('discordHub.alerts.webhookUrl', 'Global Discord Webhook URL')}
                        </label>
                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                            <input
                                type="password"
                                placeholder="https://discord.com/api/webhooks/..."
                                value={webhookUrl}
                                onChange={(e) => setWebhookUrl(e.target.value)}
                                className={cn(INPUT_CLASS, 'flex-1 font-mono')}
                            />
                            <button
                                type="button"
                                onClick={handleSaveConfig}
                                disabled={isSaving}
                                className={cn(
                                    'h-10 px-4 rounded-lg text-xs transition-colors cursor-pointer shrink-0',
                                    theme.primaryButton
                                )}
                            >
                                {t('discordHub.alerts.saveUrl', 'Save URL')}
                            </button>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                        {[
                            { key: 'notify_server_crashes', label: t('discordHub.alerts.items.notify_server_crashes.label', 'Crash Detection'), desc: t('discordHub.alerts.items.notify_server_crashes.desc', 'Alerts when a server process terminates unexpectedly'), icon: AlertTriangle },
                            { key: 'notify_server_recovery', label: t('discordHub.alerts.items.notify_server_recovery.label', 'Auto-Recovery'), desc: t('discordHub.alerts.items.notify_server_recovery.desc', 'Alerts after watchdog restarts a crashed instance'), icon: RefreshCw },
                            { key: 'notify_player_join_leave', label: t('discordHub.alerts.items.notify_player_join_leave.label', 'Player Connect/Disconnect'), desc: t('discordHub.alerts.items.notify_player_join_leave.desc', 'Relays player connection logs with survivor tags'), icon: Users },
                            { key: 'notify_scheduled_restarts', label: t('discordHub.alerts.items.notify_scheduled_restarts.label', 'Scheduled Restarts'), desc: t('discordHub.alerts.items.notify_scheduled_restarts.desc', 'Warns players 15m, 5m, and 1m before restarts'), icon: Clock },
                            { key: 'notify_backup_completion', label: t('discordHub.alerts.items.notify_backup_completion.label', 'Backup Completed'), desc: t('discordHub.alerts.items.notify_backup_completion.desc', 'Logs archive completion, size, and save status'), icon: Shield },
                            { key: 'notify_mod_watchdog', label: t('discordHub.alerts.items.notify_mod_watchdog.label', 'SteamCMD Mod Updates'), desc: t('discordHub.alerts.items.notify_mod_watchdog.desc', 'Notifies when new mod versions are pulled'), icon: Layers },
                            { key: 'notify_anti_cheat', label: t('discordHub.alerts.items.notify_anti_cheat.label', 'Anti-Cheat Triggers'), desc: t('discordHub.alerts.items.notify_anti_cheat.desc', 'Alerts moderators on anomalous detections'), icon: Shield },
                            { key: 'notify_performance_alerts', label: t('discordHub.alerts.items.notify_performance_alerts.label', 'Performance Warnings'), desc: t('discordHub.alerts.items.notify_performance_alerts.desc', 'Alerts when server tick rate drops below threshold'), icon: Activity },
                        ].map((alert) => {
                            const Icon = alert.icon;
                            const isEnabled = Boolean((config as unknown as Record<string, unknown>)[alert.key]);
                            return (
                                <button
                                    type="button"
                                    key={alert.key}
                                    onClick={() =>
                                        setConfig((prev) => ({ ...prev, [alert.key]: !isEnabled }))
                                    }
                                    className={cn(
                                        'p-4 rounded-xl border text-left transition-colors duration-150 cursor-pointer flex flex-col justify-between gap-3',
                                        isEnabled
                                            ? theme.activeRow
                                            : 'bg-[var(--bg-deep)] border-[var(--border)] opacity-75 hover:opacity-100 hover:border-[var(--border-hover)]'
                                    )}
                                >
                                    <div className="space-y-2 w-full">
                                        <div className="flex items-center justify-between">
                                            <Icon
                                                className={cn(
                                                    'w-4 h-4',
                                                    isEnabled ? theme.accentText : 'text-[var(--text-muted)]'
                                                )}
                                                strokeWidth={1.5}
                                            />
                                            <span
                                                className={cn(
                                                    'w-4 h-4 rounded flex items-center justify-center border',
                                                    isEnabled
                                                        ? cn(theme.accentBg, 'border-transparent text-slate-950')
                                                        : 'border-[var(--border)] bg-[var(--surface)]'
                                                )}
                                            >
                                                {isEnabled && <Check className="w-3 h-3" strokeWidth={2.5} />}
                                            </span>
                                        </div>
                                        <div className="text-sm font-medium text-[var(--text-primary)]">{alert.label}</div>
                                        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{alert.desc}</p>
                                    </div>
                                </button>
                            );
                        })}
                    </div>
                </section>
            )}

            {/* TAB: BOT CREDENTIALS & DIAGNOSTICS */}
            {activeTab === 'bot' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                    <section className="rounded-xl bg-[var(--surface)] border border-[var(--border)] p-5 space-y-4">
                        <h3 className="text-base font-semibold text-[var(--text-primary)] pb-3 border-b border-[var(--border)]">
                            {t('discordHub.bot.title', 'Bot Token & Guild Setup')}
                        </h3>

                        <div className="space-y-4">
                            <div className="space-y-1.5">
                                <label className="block text-xs font-medium text-[var(--text-secondary)]">
                                    {t('discordHub.bot.tokenLabel', 'Discord Bot Token (From Developer Portal)')}
                                </label>
                                <div className="relative">
                                    <input
                                        type={showToken ? 'text' : 'password'}
                                        placeholder="MTI5OD..."
                                        value={config.bot_token}
                                        onChange={(e) => setConfig((prev) => ({ ...prev, bot_token: e.target.value }))}
                                        className={cn(INPUT_CLASS, 'pr-11 font-mono')}
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShowToken(!showToken)}
                                        aria-label={showToken ? t('common.hide', 'Hide') : t('common.show', 'Show')}
                                        className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                    >
                                        {showToken ? <EyeOff className="w-4 h-4" strokeWidth={1.5} /> : <Eye className="w-4 h-4" strokeWidth={1.5} />}
                                    </button>
                                </div>
                            </div>

                            <div className="space-y-1.5">
                                <label className="block text-xs font-medium text-[var(--text-secondary)]">
                                    {t('discordHub.bot.guildLabel', 'Guild ID (Discord Server ID)')}
                                </label>
                                <input
                                    type="text"
                                    placeholder={t('discordHub.bot.guildPlaceholder', 'e.g. 10982390192830192')}
                                    value={config.guild_id}
                                    onChange={(e) => setConfig((prev) => ({ ...prev, guild_id: e.target.value }))}
                                    className={cn(INPUT_CLASS, 'font-mono')}
                                />
                                <p className="text-xs text-[var(--text-muted)]">
                                    {t('discordHub.bot.guildHint', 'Right-click server in Discord → Copy Server ID')}
                                </p>
                            </div>

                            <div className="space-y-1.5">
                                <label className="block text-xs font-medium text-[var(--text-secondary)]">
                                    {t('discordHub.bot.chatChannelLabel', 'Primary Live Cross-Chat Channel ID')}
                                </label>
                                <input
                                    type="text"
                                    placeholder={t('discordHub.bot.chatChannelPlaceholder', 'e.g. 10982390192830193')}
                                    value={config.channel_id}
                                    onChange={(e) => setConfig((prev) => ({ ...prev, channel_id: e.target.value }))}
                                    className={cn(INPUT_CLASS, 'font-mono')}
                                />
                            </div>

                            <div className="space-y-1.5">
                                <label className="block text-xs font-medium text-[var(--text-secondary)]">
                                    {t('discordHub.bot.adminChannelLabel', 'Admin / Console Channel ID')}
                                </label>
                                <input
                                    type="text"
                                    placeholder={t('discordHub.bot.adminChannelPlaceholder', 'e.g. 10982390192830194')}
                                    value={config.admin_channel_id}
                                    onChange={(e) => setConfig((prev) => ({ ...prev, admin_channel_id: e.target.value }))}
                                    className={cn(INPUT_CLASS, 'font-mono')}
                                />
                            </div>

                            <button
                                type="button"
                                onClick={handleSaveConfig}
                                disabled={isSaving}
                                className={cn(
                                    'w-full h-10 rounded-lg text-xs inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50',
                                    theme.primaryButton
                                )}
                            >
                                {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" strokeWidth={1.5} />}
                                <span>{t('discordHub.bot.save', 'Save Bot Credentials')}</span>
                            </button>
                        </div>
                    </section>

                    <div className="space-y-5">
                        <section className="rounded-xl bg-[var(--surface)] border border-[var(--border)] p-5 space-y-4">
                            <h3 className="text-base font-semibold text-[var(--text-primary)] pb-3 border-b border-[var(--border)] flex items-center gap-2">
                                <Wand2 className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                                <span>{t('discordHub.bot.provisioningTitle', 'Automatic Provisioning')}</span>
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                {t(
                                    'discordHub.bot.provisioningDesc',
                                    'Automatically create the category and all 5 management channels in your Discord server with role permissions.'
                                )}
                            </p>
                            <button
                                type="button"
                                onClick={handleRunAutoSetup}
                                disabled={isAutoSettingUp}
                                className={cn(
                                    'w-full h-10 rounded-lg text-xs inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50',
                                    theme.primaryButton
                                )}
                            >
                                {isAutoSettingUp ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" strokeWidth={1.5} />}
                                <span>{t('discordHub.bot.executeSetup', 'Execute 1-Click Auto Setup')}</span>
                            </button>
                        </section>

                        <section className="rounded-xl bg-[var(--surface)] border border-[var(--border)] p-5 space-y-4">
                            <h3 className="text-base font-semibold text-[var(--text-primary)] pb-3 border-b border-[var(--border)] flex items-center gap-2">
                                <Activity className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                                <span>{t('discordHub.bot.diagnostics', 'Gateway Diagnostics')}</span>
                            </h3>
                            <div className="grid grid-cols-2 gap-3">
                                <div className="p-3.5 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)]">
                                    <div className="text-xs text-[var(--text-muted)]">
                                        {t('discordHub.bot.gatewayState', 'Gateway State')}
                                    </div>
                                    <div className="text-sm font-semibold text-[var(--text-primary)] mt-1">
                                        {connectionState === 'connected'
                                            ? t('discordHub.bot.onlineReady', 'Online & Ready')
                                            : t('discordHub.bot.disconnected', 'Disconnected')}
                                    </div>
                                </div>
                                <div className="p-3.5 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)]">
                                    <div className="text-xs text-[var(--text-muted)]">
                                        {t('discordHub.bot.uptime', 'Uptime')}
                                    </div>
                                    <div className="text-sm font-mono tabular-nums font-semibold text-[var(--text-primary)] mt-1">
                                        {Math.floor(bridgeStatus.uptime_seconds / 60)}m {bridgeStatus.uptime_seconds % 60}s
                                    </div>
                                </div>
                                <div className="p-3.5 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)]">
                                    <div className="text-xs text-[var(--text-muted)]">
                                        {t('discordHub.bot.commandsProcessed', 'Commands Processed')}
                                    </div>
                                    <div className="text-sm font-mono tabular-nums font-semibold text-[var(--text-primary)] mt-1">
                                        {bridgeStatus.commands_processed}
                                    </div>
                                </div>
                                <div className="p-3.5 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)]">
                                    <div className="text-xs text-[var(--text-muted)]">
                                        {t('discordHub.bot.lastCommand', 'Last Command')}
                                    </div>
                                    <div className={cn('text-sm font-mono mt-1 truncate', theme.accentText)}>
                                        {bridgeStatus.last_command || t('common.none', 'None')}
                                    </div>
                                </div>
                            </div>
                        </section>
                    </div>
                </div>
            )}

            {/* TAB: LINKED PLAYERS */}
            {activeTab === 'players' && (
                <section className="rounded-xl bg-[var(--surface)] border border-[var(--border)] p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-[var(--border)]">
                        <div>
                            <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                <Users className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                                <span>
                                    {t('discordHub.players.title', {
                                        defaultValue: 'Linked Community Players ({{count}})',
                                        count: playerLinks.length,
                                    })}
                                </span>
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                <Trans
                                    i18nKey="discordHub.players.desc"
                                    defaults="Players who linked their Discord accounts via <c>/link {{arg}}</c> in Discord"
                                    values={{ arg: '<steam_id>' }}
                                    components={{ c: <code className={cn('font-mono', theme.accentText)} /> }}
                                />
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={() => selectedClusterId && fetchHealthAndBridge(selectedClusterId)}
                            className={SECONDARY_BTN_CLASS}
                        >
                            <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
                            <span>{t('common.refresh', 'Refresh')}</span>
                        </button>
                    </div>

                    {playerLinks.length === 0 ? (
                        <div className="text-center py-12 text-[var(--text-muted)] space-y-2 bg-[var(--bg-deep)] border border-dashed border-[var(--border)] rounded-xl">
                            <Users className="w-7 h-7 opacity-40 mx-auto" strokeWidth={1.5} />
                            <p className="text-xs">
                                <Trans
                                    i18nKey="discordHub.players.empty"
                                    defaults="No linked player accounts found. Survivors can link in Discord by typing <c>/link 76561198...</c>"
                                    components={{ c: <code className={cn('font-mono', theme.accentText)} /> }}
                                />
                            </p>
                        </div>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs">
                                <thead>
                                    <tr className="border-b border-[var(--border)] text-[var(--text-muted)]">
                                        <th className="pb-3 font-medium">{t('discordHub.players.colName', 'Survivor Name')}</th>
                                        <th className="pb-3 font-medium">{t('discordHub.players.colSteam', 'Steam / EOS ID')}</th>
                                        <th className="pb-3 font-medium">{t('discordHub.players.colDiscord', 'Discord User ID')}</th>
                                        <th className="pb-3 font-medium">{t('discordHub.players.colDate', 'Linked Date')}</th>
                                        <th className="pb-3 font-medium text-right">{t('common.actions', 'Actions')}</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-[var(--border)]">
                                    {playerLinks.map((p) => (
                                        <tr key={p.discord_user_id} className="hover:bg-[var(--surface-hover)]">
                                            <td className="py-3 font-medium text-[var(--text-primary)]">
                                                {p.player_name || t('discordHub.players.survivor', 'Survivor')}
                                            </td>
                                            <td className={cn('py-3 font-mono', theme.accentText)}>{p.steam_id}</td>
                                            <td className="py-3 font-mono text-[var(--text-secondary)]">{p.discord_user_id}</td>
                                            <td className="py-3 font-mono tabular-nums text-[var(--text-muted)]">
                                                {new Date(p.linked_at).toLocaleDateString()}
                                            </td>
                                            <td className="py-3 text-right">
                                                <button
                                                    type="button"
                                                    onClick={() => handleUnlinkPlayer(p.discord_user_id)}
                                                    className="h-7 px-2.5 rounded-md bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-[#e5484d] border border-rose-500/25 text-xs font-medium transition-colors cursor-pointer"
                                                >
                                                    {t('discordHub.players.unlink', 'Unlink')}
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </section>
            )}

            {/* TAB: AUDIT LOGS */}
            {activeTab === 'audit' && (
                <section className="rounded-xl bg-[var(--surface)] border border-[var(--border)] p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-[var(--border)]">
                        <div>
                            <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                <Shield className="w-4 h-4 text-amber-500" strokeWidth={1.5} />
                                <span>{t('discordHub.audit.title', 'Discord Administrative Audit Log')}</span>
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                {t(
                                    'discordHub.audit.desc',
                                    'Security audit trail of commands, restarts, RCON actions, and kicks triggered via Discord.'
                                )}
                            </p>
                        </div>
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={handleClearAuditLogs}
                                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-[#e5484d] border border-rose-500/25 text-xs font-medium transition-colors cursor-pointer"
                            >
                                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                                <span>{t('discordHub.audit.clear', 'Clear History')}</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => selectedClusterId && fetchHealthAndBridge(selectedClusterId)}
                                className={SECONDARY_BTN_CLASS}
                            >
                                <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
                                <span>{t('common.refresh', 'Refresh')}</span>
                            </button>
                        </div>
                    </div>

                    {auditLogs.length === 0 ? (
                        <div className="text-center py-12 text-[var(--text-muted)] space-y-2 bg-[var(--bg-deep)] border border-dashed border-[var(--border)] rounded-xl">
                            <Shield className="w-7 h-7 opacity-40 mx-auto" strokeWidth={1.5} />
                            <p className="text-xs">
                                {t(
                                    'discordHub.audit.empty',
                                    'No administrative actions logged yet. Operations executed through Discord appear here.'
                                )}
                            </p>
                        </div>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs">
                                <thead>
                                    <tr className="border-b border-[var(--border)] text-[var(--text-muted)]">
                                        <th className="pb-3 font-medium">{t('discordHub.audit.colTime', 'Timestamp')}</th>
                                        <th className="pb-3 font-medium">{t('discordHub.audit.colUser', 'Admin User')}</th>
                                        <th className="pb-3 font-medium">{t('discordHub.audit.colAction', 'Action')}</th>
                                        <th className="pb-3 font-medium">{t('common.details', 'Details')}</th>
                                        <th className="pb-3 font-medium text-right">{t('discordHub.audit.colResult', 'Result')}</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-[var(--border)]">
                                    {auditLogs.map((log) => (
                                        <tr key={log.id} className="hover:bg-[var(--surface-hover)]">
                                            <td className="py-3 text-[var(--text-muted)] font-mono tabular-nums">
                                                {new Date(log.createdAt).toLocaleString()}
                                            </td>
                                            <td className="py-3 font-medium text-[var(--text-primary)]">
                                                <span>{log.discordUsername}</span>{' '}
                                                <span className="text-[var(--text-muted)] font-mono">({log.discordUserId})</span>
                                            </td>
                                            <td className={cn('py-3 font-mono font-medium', theme.accentText)}>
                                                {log.actionType}
                                            </td>
                                            <td className="py-3 text-[var(--text-secondary)] max-w-xs truncate">
                                                {log.details || '-'}
                                            </td>
                                            <td className="py-3 text-right">
                                                <StatusBadge
                                                    status={log.result === 'success' ? 'online' : 'crashed'}
                                                    label={t(`discordHub.audit.results.${log.result}`, log.result)}
                                                />
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </section>
            )}

            {/* TAB: ROLES & RCON */}
            {activeTab === 'rcon' && (
                <section className="rounded-xl bg-[var(--surface)] border border-[var(--border)] p-5 space-y-5">
                    <h3 className="text-base font-semibold text-[var(--text-primary)] pb-3 border-b border-[var(--border)]">
                        {t('discordHub.roles.title', 'Discord Admin & Moderation Roles')}
                    </h3>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="space-y-3">
                            <label className="block text-xs font-medium text-[var(--text-secondary)]">
                                {t(
                                    'discordHub.roles.adminLabel',
                                    'Admin Role IDs (Can execute /rcon, /start, /stop, /restart, /backup)'
                                )}
                            </label>
                            <div className="flex gap-2">
                                <input
                                    type="text"
                                    placeholder={t('discordHub.roles.placeholder', 'Enter Discord Role ID...')}
                                    value={adminRoleInput}
                                    onChange={(e) => setAdminRoleInput(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            addRoleTag('admin');
                                        }
                                    }}
                                    className={cn(INPUT_CLASS, 'flex-1 font-mono')}
                                />
                                <button
                                    type="button"
                                    onClick={() => addRoleTag('admin')}
                                    className={cn('h-10 px-4 rounded-lg text-xs cursor-pointer', theme.primaryButton)}
                                >
                                    {t('common.add', 'Add')}
                                </button>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                                {config.admin_role_ids.map((role) => (
                                    <span
                                        key={role}
                                        className="px-2.5 py-1 rounded-lg text-xs font-mono bg-[var(--bg-deep)] text-[var(--text-primary)] border border-[var(--border)] inline-flex items-center gap-1.5"
                                    >
                                        <span>{t('discordHub.roles.role', { defaultValue: 'Role: {{role}}', role })}</span>
                                        <button
                                            type="button"
                                            onClick={() => removeRoleTag('admin', role)}
                                            aria-label={t('common.remove', 'Remove')}
                                            className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                        >
                                            <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        </button>
                                    </span>
                                ))}
                            </div>
                        </div>

                        <div className="space-y-3">
                            <label className="block text-xs font-medium text-[var(--text-secondary)]">
                                {t(
                                    'discordHub.roles.modLabel',
                                    'Moderator Role IDs (Can execute /kick, /broadcast, /players, /whitelist)'
                                )}
                            </label>
                            <div className="flex gap-2">
                                <input
                                    type="text"
                                    placeholder={t('discordHub.roles.placeholder', 'Enter Discord Role ID...')}
                                    value={modRoleInput}
                                    onChange={(e) => setModRoleInput(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            addRoleTag('mod');
                                        }
                                    }}
                                    className={cn(INPUT_CLASS, 'flex-1 font-mono')}
                                />
                                <button
                                    type="button"
                                    onClick={() => addRoleTag('mod')}
                                    className={cn('h-10 px-4 rounded-lg text-xs cursor-pointer', theme.primaryButton)}
                                >
                                    {t('common.add', 'Add')}
                                </button>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                                {config.moderator_role_ids.map((role) => (
                                    <span
                                        key={role}
                                        className="px-2.5 py-1 rounded-lg text-xs font-mono bg-[var(--bg-deep)] text-[var(--text-primary)] border border-[var(--border)] inline-flex items-center gap-1.5"
                                    >
                                        <span>{t('discordHub.roles.role', { defaultValue: 'Role: {{role}}', role })}</span>
                                        <button
                                            type="button"
                                            onClick={() => removeRoleTag('mod', role)}
                                            aria-label={t('common.remove', 'Remove')}
                                            className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                        >
                                            <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        </button>
                                    </span>
                                ))}
                            </div>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={handleSaveConfig}
                        disabled={isSaving}
                        className={cn(
                            'h-10 px-5 rounded-lg text-xs inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50',
                            theme.primaryButton
                        )}
                    >
                        {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" strokeWidth={1.5} />}
                        <span>{t('discordHub.roles.save', 'Save Role Assignments')}</span>
                    </button>
                </section>
            )}

            {/* TAB: RATE LIMITING */}
            {activeTab === 'ratelimit' && (
                <section className="rounded-xl bg-[var(--surface)] border border-[var(--border)] p-5 space-y-5 max-w-2xl">
                    <div className="pb-3 border-b border-[var(--border)] space-y-1">
                        <h3 className="text-base font-semibold text-[var(--text-primary)]">
                            {t('discordHub.rate.title', 'Rate Limit Protection')}
                        </h3>
                        <p className="text-xs text-[var(--text-secondary)]">
                            <Trans
                                i18nKey="discordHub.rate.desc"
                                defaults="Prevents Discord API <c>429 Too Many Requests</c> errors during high chat activity or raid events."
                                components={{ c: <code className="font-mono text-amber-500" /> }}
                            />
                        </p>
                    </div>

                    <div className="space-y-5">
                        <div className="space-y-2">
                            <div className="flex justify-between text-xs font-medium text-[var(--text-secondary)]">
                                <span>{t('discordHub.rate.maxMessages', 'Max Messages Per Window')}</span>
                                <span className={cn('font-mono tabular-nums font-semibold', theme.accentText)}>
                                    {t('discordHub.rate.messages', {
                                        defaultValue: '{{count}} Messages',
                                        count: maxMsgsPerWindow,
                                    })}
                                </span>
                            </div>
                            <input
                                type="range"
                                min="2"
                                max="30"
                                value={maxMsgsPerWindow}
                                onChange={(e) => setMaxMsgsPerWindow(Number(e.target.value))}
                                className={cn('w-full cursor-pointer', accentRangeClass)}
                            />
                        </div>

                        <div className="space-y-2">
                            <div className="flex justify-between text-xs font-medium text-[var(--text-secondary)]">
                                <span>{t('discordHub.rate.window', 'Window Duration')}</span>
                                <span className={cn('font-mono tabular-nums font-semibold', theme.accentText)}>
                                    {t('discordHub.rate.seconds', {
                                        defaultValue: '{{count}} Seconds',
                                        count: windowSeconds,
                                    })}
                                </span>
                            </div>
                            <input
                                type="range"
                                min="2"
                                max="30"
                                value={windowSeconds}
                                onChange={(e) => setWindowSeconds(Number(e.target.value))}
                                className={cn('w-full cursor-pointer', accentRangeClass)}
                            />
                        </div>

                        <button
                            type="button"
                            onClick={handleSaveConfig}
                            disabled={isSaving}
                            className={cn(
                                'w-full h-10 rounded-lg text-xs inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50',
                                theme.primaryButton
                            )}
                        >
                            {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" strokeWidth={1.5} />}
                            <span>{t('discordHub.rate.apply', 'Apply Rate Limiting Rules')}</span>
                        </button>
                    </div>
                </section>
            )}
        </div>
    );
}
