import { useEffect, useState, useCallback, Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { getVersion } from '@tauri-apps/api/app';
import { Copy, Bell, Loader2, AlertCircle, RefreshCw, ChevronDown, Plus, Server, Users, Check, Info, Globe, AlertTriangle, Database, Clock, CalendarCheck, Trash2, CheckCheck, Settings as SettingsIcon } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { cn } from '../../utils/helpers';
import { useServerStore } from '../../stores/serverStore';
import { useAseServerStore } from '../../ase/stores/aseServerStore';
import { useInstallStore } from '../../stores/installStore';
import { useGameStore } from '../../stores/gameStore';
import { useNotificationStore } from '../../stores/notificationStore';
import { usePublicIP } from '../../hooks/usePublicIP';
import { UpdateInfo, manualCheckForUpdates } from '../UpdateChecker';
import { useTauriEvent } from '../../hooks/useTauriEvent';
import { openUrl } from '@tauri-apps/plugin-opener';
import { Menu, Transition } from '@headlessui/react';
import { supportedLanguages } from '../../i18n';
import { setSetting } from '../../utils/tauri';
import ServerOverviewModal from '../server/ServerOverviewModal';
import StatusBadge from '../ui/StatusBadge';
import { getEngineTheme } from '../../utils/gameTheme';
import {
    getServerStatusDisplayLabel,
    getStatusDotClass,
    normalizeBadgeServerStatus,
    resolveEffectiveServerStatus,
    summarizeServerStatuses,
} from '../../utils/serverStatus';

export default function TopBar() {
    const asaServers = useServerStore((state) => state.servers);
    const aseServers = useAseServerStore((state) => state.servers);
    const asaOperationStates = useServerStore((state) => state.operationStates);
    const aseOperationStates = useAseServerStore((state) => state.operationStates);
    const activeAsaServer = useServerStore((state) => state.activeServer);
    const activeAseServer = useAseServerStore((state) => state.activeServer);
    const { activeGame } = useGameStore();
    const isASE = activeGame === 'ASE';
    const engineTokens = getEngineTheme(isASE);
    const servers = isASE ? aseServers : asaServers;
    const operationStates = isASE ? aseOperationStates : asaOperationStates;
    const activeServer = isASE ? activeAseServer : activeAsaServer;
    const { t, i18n } = useTranslation();
    const navigate = useNavigate();
    const notifications = useNotificationStore((s) => s.notifications);
    const markRead = useNotificationStore((s) => s.markRead);
    const markAllRead = useNotificationStore((s) => s.markAllRead);
    const clearAllNotifications = useNotificationStore((s) => s.clearAll);
    const [appVersion, setAppVersion] = useState<string>('');
    const [updateAvailable, setUpdateAvailable] = useState<UpdateInfo | null>(null);
    const [isChecking, setIsChecking] = useState(false);
    const [isOverviewOpen, setIsOverviewOpen] = useState(false);
    const unreadNotifs = notifications.filter((n) => !n.isRead).length;
    const totalUnreadCount = unreadNotifs + (updateAvailable ? 1 : 0);

    const currentLang = supportedLanguages.find(
        (l) => l.code === i18n.language || i18n.language?.startsWith(l.code)
    ) || supportedLanguages[0];

    const { data: publicIp, isLoading: isLoadingIp, isError: isErrorIp, refetch: refetchIp } = usePublicIP();

    const getGamePort = (srv: any) => srv?.ports?.gamePort ?? srv?.port ?? 7777;
    const getMapName = (srv: any) => srv?.config?.mapName ?? srv?.mapName ?? 'TheIsland';
    const getMaxPlayers = (srv: any) => srv?.config?.maxPlayers ?? srv?.maxPlayers ?? 70;
    const getPlayerCount = (srv: any) => srv?.players?.length ?? srv?.playerCount ?? 0;

    const statusSummary = summarizeServerStatuses(servers, operationStates);
    const runningServers = statusSummary.activeCount;
    const aggregateBadgeStatus = statusSummary.aggregateStatus;
    const showAggregateBadge = aggregateBadgeStatus !== 'offline';
    const aggregateBadgeLabel =
        aggregateBadgeStatus === 'online'
            ? t('topBar.online', 'Online')
            : getServerStatusDisplayLabel(t, aggregateBadgeStatus);

    useEffect(() => {
        getVersion().then(setAppVersion).catch(() => setAppVersion(''));
    }, []);

    useTauriEvent<UpdateInfo>(
        'update-found',
        useCallback((payload) => {
            setUpdateAvailable(payload);
        }, [])
    );

    const handleCopyIp = () => {
        if (publicIp) {
            navigator.clipboard.writeText(publicIp);
            toast.success(t('dashboard.copiedToClipboard', { address: publicIp, defaultValue: 'Copied {{address}} to clipboard' }));
        }
    };

    const handleUpdateClick = () => {
        window.dispatchEvent(new Event('show-update-banner'));
    };

    const handleManualCheck = async () => {
        if (isChecking) return;
        setIsChecking(true);
        try {
            const result = await manualCheckForUpdates();
            if (result.available && result.update) {
                toast.success(t('settings.updatesTab.updateAvailable', { defaultValue: 'Update v{{version}} is available', version: result.update.version }));
                window.dispatchEvent(new Event('show-update-banner'));
            } else if (result.error) {
                toast.error(result.error);
            } else {
                toast.success(t('settings.updatesTab.latestVersion', 'You are on the latest version'));
            }
        } catch (err) {
            console.error('Failed to check for updates:', err);
            toast.error(t('settings.updatesTab.checkFailed', 'Failed to check for updates'));
        } finally {
            setIsChecking(false);
        }
    };

    const activeEffectiveStatus = activeServer
        ? resolveEffectiveServerStatus(activeServer.status, operationStates[activeServer.id]?.state)
        : 'offline';
    const activeBadgeStatus = normalizeBadgeServerStatus(activeEffectiveStatus);

    return (
        <div className="flex items-center justify-between w-full h-14 bg-[var(--surface)] border-b border-[var(--border)] px-6 flex-shrink-0 z-30 relative">
            {/* Left: Quick Cluster Stats & Active Server Selector */}
            <div className="flex items-center gap-2.5 flex-shrink-0">
                <div className="hidden lg:flex items-center gap-3 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] h-9 px-3 text-xs">
                    <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                        <Server className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
                        <span className="font-mono font-medium tabular-nums text-[var(--text-primary)]">{runningServers}</span>
                        <span>{t('common.active', 'Active')}</span>
                    </div>
                    <div className="w-px h-3.5 bg-[var(--border)]" />
                    <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                        <Users className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
                        <span className="font-mono font-medium tabular-nums text-[var(--text-primary)]">
                            {servers.reduce((acc: number, s: any) => acc + getPlayerCount(s), 0)}
                        </span>
                        <span>{t('common.players', 'Players')}</span>
                    </div>
                </div>

                {/* Active Server Switcher */}
                <Menu as="div" className="relative">
                    {({ open }) => (
                        <>
                            <Menu.Button
                                className={cn(
                                    'flex items-center gap-2.5 h-9 px-3 rounded-[8px] border transition-colors duration-150 outline-none bg-[var(--bg-deep)] text-[var(--text-primary)] cursor-pointer',
                                    open ? engineTokens.accentBorder : 'border-[var(--border)] hover:border-[var(--border-hover)]'
                                )}
                            >
                                <span
                                    className={cn(
                                        'w-2 h-2 rounded-full flex-shrink-0',
                                        getStatusDotClass(activeBadgeStatus)
                                    )}
                                />
                                <span className="text-xs font-medium text-[var(--text-primary)] max-w-[160px] truncate">
                                    {activeServer ? activeServer.name : t('topBar.noActiveServer', 'No active server')}
                                </span>
                                {activeServer && (
                                    <span className="hidden sm:inline-flex text-xs font-mono tabular-nums px-1.5 py-0.5 rounded-[4px] bg-[var(--surface)] text-[var(--text-secondary)] border border-[var(--border)]">
                                        :{getGamePort(activeServer)}
                                    </span>
                                )}
                                <ChevronDown className={cn('w-3.5 h-3.5 text-[var(--text-muted)] transition-transform duration-150', open && 'rotate-180')} strokeWidth={1.5} />
                            </Menu.Button>

                            <Transition
                                as={Fragment}
                                enter="transition ease-out duration-150"
                                enterFrom="transform opacity-0 translate-y-1"
                                enterTo="transform opacity-100 translate-y-0"
                                leave="transition ease-in duration-100"
                                leaveFrom="transform opacity-100 translate-y-0"
                                leaveTo="transform opacity-0 translate-y-1"
                            >
                                <Menu.Items className="absolute left-0 mt-2 w-[360px] max-w-[calc(100vw-2.5rem)] origin-top-left rounded-xl bg-[var(--surface)] border border-[var(--border-hover)] shadow-xl focus:outline-none overflow-hidden z-50 p-3 space-y-3">
                                    <div className="flex items-center justify-between pb-2.5 border-b border-[var(--border)]">
                                        <div className="flex items-center gap-2.5">
                                            <div className={cn('w-8 h-8 rounded-[8px] border flex items-center justify-center', engineTokens.accentSoftBg, engineTokens.accentBorder, engineTokens.accentText)}>
                                                <Server className="w-4 h-4" strokeWidth={1.5} />
                                            </div>
                                            <div>
                                                <h3 className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                                                    <span>{t('topBar.serverSwitcher', 'Server switcher')}</span>
                                                    <span className={cn('text-xs font-mono px-1.5 py-px rounded-[4px] border', engineTokens.accentSoftBg, engineTokens.accentBorder, engineTokens.accentText)}>
                                                        {isASE ? 'ASE' : 'ASA'}
                                                    </span>
                                                </h3>
                                                <p className="text-xs text-[var(--text-muted)]">{t('topBar.selectServerInstance', 'Active target for settings & tools')}</p>
                                            </div>
                                        </div>
                                        <span className="text-xs font-mono tabular-nums text-[var(--text-secondary)]">
                                            {servers.length}
                                        </span>
                                    </div>

                                    {activeServer ? (
                                        <div className="p-3 rounded-[10px] border border-[var(--border)] bg-[var(--bg-deep)] space-y-2.5">
                                            <div className="flex items-center justify-between gap-2">
                                                <span className={cn('text-xs font-medium', engineTokens.accentText)}>
                                                    {t('common.currentlyEditing', 'Editing server')}
                                                </span>
                                                <StatusBadge
                                                    status={activeBadgeStatus}
                                                    label={getServerStatusDisplayLabel(t, activeEffectiveStatus)}
                                                />
                                            </div>

                                            <div className="flex items-baseline justify-between gap-2">
                                                <h4 className="text-sm font-semibold text-[var(--text-primary)] truncate">{activeServer.name}</h4>
                                                <span className="text-xs font-mono tabular-nums text-[var(--text-muted)] shrink-0">#{activeServer.id}</span>
                                            </div>

                                            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[var(--border)] text-xs">
                                                <div className="bg-[var(--surface)] p-2 rounded-[6px] border border-[var(--border)]">
                                                    <span className="text-[var(--text-muted)] block">{t('common.map', 'Map')}</span>
                                                    <span className="text-[var(--text-primary)] font-mono truncate block mt-0.5">{getMapName(activeServer)}</span>
                                                </div>
                                                <div className="bg-[var(--surface)] p-2 rounded-[6px] border border-[var(--border)]">
                                                    <span className="text-[var(--text-muted)] block">{t('common.gamePort', 'Port')}</span>
                                                    <span className={cn('font-mono tabular-nums block mt-0.5', engineTokens.accentText)}>{getGamePort(activeServer)}</span>
                                                </div>
                                                <div className="bg-[var(--surface)] p-2 rounded-[6px] border border-[var(--border)]">
                                                    <span className="text-[var(--text-muted)] block">{t('common.playersUpper', 'Players')}</span>
                                                    <span className="text-emerald-600 dark:text-[#4cc38a] font-mono tabular-nums block mt-0.5">
                                                        {getPlayerCount(activeServer)}/{getMaxPlayers(activeServer)}
                                                    </span>
                                                </div>
                                            </div>

                                            <button
                                                type="button"
                                                onClick={() => setIsOverviewOpen(true)}
                                                className="w-full h-8 rounded-[6px] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] text-xs font-medium transition-colors duration-150 flex items-center justify-center gap-1.5 cursor-pointer"
                                            >
                                                <Info className="w-3.5 h-3.5 text-[var(--text-secondary)]" strokeWidth={1.5} />
                                                <span>{t('dashboard.viewOverview', 'View server overview')}</span>
                                            </button>
                                        </div>
                                    ) : (
                                        <div className="p-3 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[10px] text-center text-xs text-[var(--text-secondary)]">
                                            {t('common.noServerSelected', 'No server selected')}
                                        </div>
                                    )}

                                    <div className="space-y-1">
                                        <div className="px-1 text-xs font-medium text-[var(--text-muted)]">
                                            {t('common.selectServerToEdit', 'Switch active server')}
                                        </div>
                                        <div className="max-h-56 overflow-y-auto space-y-1 pr-0.5 custom-scrollbar">
                                            {servers.length === 0 ? (
                                                <div className="p-3 text-center text-xs text-[var(--text-muted)] bg-[var(--bg-deep)] rounded-[8px] border border-[var(--border)]">
                                                    {t('dashboard.noServersCreated', 'No servers created')}
                                                </div>
                                            ) : (
                                                servers.map((srv: any) => {
                                                    const isSelected = activeServer?.id === srv.id;
                                                    const srvEffectiveStatus = resolveEffectiveServerStatus(
                                                        srv.status,
                                                        operationStates[srv.id]?.state
                                                    );
                                                    const srvBadgeStatus = normalizeBadgeServerStatus(srvEffectiveStatus);
                                                    return (
                                                        <Menu.Item key={srv.id}>
                                                            {({ active }) => (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        if (isASE) {
                                                                            useAseServerStore.getState().setActiveServer(srv);
                                                                        } else {
                                                                            useServerStore.getState().setActiveServer(srv);
                                                                        }
                                                                        toast.success(
                                                                            t('topBar.activeServerToast', {
                                                                                defaultValue: 'Active server: {{name}} (Port {{port}})',
                                                                                name: srv.name,
                                                                                port: getGamePort(srv)
                                                                            })
                                                                        );
                                                                    }}
                                                                    className={cn(
                                                                        'w-full text-left p-2.5 rounded-[8px] transition-colors duration-150 flex items-center justify-between border cursor-pointer',
                                                                        isSelected
                                                                            ? engineTokens.activeRow
                                                                            : active
                                                                                ? 'bg-[var(--surface-hover)] border-[var(--border)] text-[var(--text-primary)]'
                                                                                : 'bg-transparent border-transparent text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                                                                    )}
                                                                >
                                                                    <div className="flex items-center gap-2.5 min-w-0 pr-2">
                                                                        <div
                                                                            className={cn(
                                                                                'w-6 h-6 rounded-[6px] flex items-center justify-center shrink-0',
                                                                                isSelected ? engineTokens.primaryButton : 'bg-[var(--bg-deep)] text-[var(--text-muted)] border border-[var(--border)]'
                                                                            )}
                                                                        >
                                                                            {isSelected ? <Check className="w-3.5 h-3.5" strokeWidth={2} /> : <Server className="w-3.5 h-3.5" strokeWidth={1.5} />}
                                                                        </div>
                                                                        <div className="min-w-0">
                                                                            <div className="text-xs font-medium text-[var(--text-primary)] truncate">{srv.name}</div>
                                                                            <div className="text-xs font-mono tabular-nums text-[var(--text-muted)] truncate">
                                                                                :{getGamePort(srv)} · {getMapName(srv)}
                                                                            </div>
                                                                        </div>
                                                                    </div>

                                                                    <StatusBadge
                                                                        status={srvBadgeStatus}
                                                                        label={getServerStatusDisplayLabel(t, srvEffectiveStatus)}
                                                                    />
                                                                </button>
                                                            )}
                                                        </Menu.Item>
                                                    );
                                                })
                                            )}
                                        </div>
                                    </div>

                                    <div className="pt-2 border-t border-[var(--border)]">
                                        <Menu.Item>
                                            {() => (
                                                <button
                                                    type="button"
                                                    onClick={() => useInstallStore.getState().setDraftOpen(true)}
                                                    className={cn(
                                                        'w-full h-9 px-3 rounded-[8px] text-xs transition-colors duration-150 flex items-center justify-center gap-1.5 cursor-pointer',
                                                        engineTokens.primaryButton
                                                    )}
                                                >
                                                    <Plus className="w-4 h-4" strokeWidth={1.5} />
                                                    <span>{t('topBar.createNewServer', 'Create new server')}</span>
                                                </button>
                                            )}
                                        </Menu.Item>
                                    </div>
                                </Menu.Items>
                            </Transition>
                        </>
                    )}
                </Menu>
            </div>

            {/* Right: Public IP, Version, Discord, Language, Notifications */}
            <div className="flex items-center gap-2">
                <div className="flex items-center gap-2 h-9 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] px-3">
                    <span className="text-xs text-[var(--text-muted)]">{t('dashboard.publicIpAddress', 'IP')}</span>
                    <div className="flex items-center">
                        {isLoadingIp ? (
                            <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                <span className="text-xs font-mono">{t('topBar.detecting', 'Detecting')}</span>
                            </div>
                        ) : isErrorIp ? (
                            <button
                                type="button"
                                className="text-xs font-mono text-[var(--text-secondary)] flex items-center gap-1 cursor-pointer hover:text-[var(--text-primary)]"
                                onClick={() => refetchIp()}
                                title={t('topBar.clickToRetry', 'Retry')}
                            >
                                <AlertCircle className="w-3.5 h-3.5 text-amber-500" strokeWidth={1.5} />
                                <span>N/A</span>
                            </button>
                        ) : (
                            <span className="text-xs font-mono tabular-nums font-medium text-[var(--text-primary)]">{publicIp}</span>
                        )}
                    </div>
                    <button
                        type="button"
                        onClick={handleCopyIp}
                        disabled={!publicIp}
                        className="p-1 hover:bg-[var(--surface-hover)] rounded-[4px] transition-colors text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                        title={t('dashboard.copyIp', 'Copy IP address')}
                    >
                        <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                </div>

                {appVersion && (
                    <div className="hidden md:flex items-center gap-1.5 h-9 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] px-3">
                        <span className="text-xs font-mono tabular-nums text-[var(--text-primary)]">
                            v{appVersion.replace('-0', '-beta')}
                        </span>
                        <button
                            type="button"
                            onClick={handleManualCheck}
                            disabled={isChecking}
                            className="p-1 hover:bg-[var(--surface-hover)] rounded-[4px] transition-colors text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                            title={t('settings.updatesTab.checkForUpdates', 'Check for updates')}
                        >
                            <RefreshCw className={cn('w-3.5 h-3.5', isChecking && 'animate-spin')} strokeWidth={1.5} />
                        </button>
                    </div>
                )}

                {showAggregateBadge && (
                    <StatusBadge
                        status={aggregateBadgeStatus}
                        label={aggregateBadgeLabel}
                        className="hidden xl:inline-flex"
                    />
                )}

                <button
                    type="button"
                    onClick={() => openUrl('https://discord.gg/9CF8hRX8rr')}
                    className="flex items-center gap-1.5 h-9 px-3 rounded-[8px] bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors text-xs font-medium cursor-pointer"
                    title={t('dashboard.discordCommunity', 'Discord community')}
                >
                    <svg role="img" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4 text-[#5865F2]" aria-hidden="true">
                        <path d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z" />
                    </svg>
                    <span className="hidden lg:inline">Discord</span>
                </button>

                {/* Language Switcher */}
                <Menu as="div" className="relative">
                    {({ open }) => (
                        <>
                            <Menu.Button
                                className={cn(
                                    'flex items-center gap-1.5 h-9 px-2.5 rounded-[8px] border transition-colors duration-150 outline-none cursor-pointer',
                                    open
                                        ? cn('bg-[var(--surface-active)] text-[var(--text-primary)]', engineTokens.accentBorder)
                                        : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-hover)]'
                                )}
                                title={t('settings.language.title', 'Application language')}
                            >
                                <Globe className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
                                <span className="text-xs font-mono font-medium">{currentLang.flag}</span>
                                <ChevronDown className={cn('w-3 h-3 text-[var(--text-muted)] transition-transform duration-150', open && 'rotate-180')} strokeWidth={1.5} />
                            </Menu.Button>
                            <Transition
                                as={Fragment}
                                enter="transition ease-out duration-150"
                                enterFrom="transform opacity-0 translate-y-1"
                                enterTo="transform opacity-100 translate-y-0"
                                leave="transition ease-in duration-100"
                                leaveFrom="transform opacity-100 translate-y-0"
                                leaveTo="transform opacity-0 translate-y-1"
                            >
                                <Menu.Items className="absolute right-0 mt-2 w-60 origin-top-right rounded-xl bg-[var(--surface)] border border-[var(--border-hover)] shadow-xl focus:outline-none overflow-hidden z-50 p-1.5 max-h-[380px] overflow-y-auto custom-scrollbar">
                                    <div className="px-2.5 py-2 text-xs font-medium text-[var(--text-muted)] border-b border-[var(--border)] mb-1 flex items-center justify-between">
                                        <span>{t('settings.language.selectLanguage', 'Language')}</span>
                                        <Globe className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    </div>
                                    {supportedLanguages.map((lang) => {
                                        const isSelected = currentLang.code === lang.code;
                                        return (
                                            <Menu.Item key={lang.code}>
                                                {({ active }) => (
                                                    <button
                                                        type="button"
                                                        onClick={async () => {
                                                            await i18n.changeLanguage(lang.code);
                                                            localStorage.setItem('ark_sm_language', lang.code);
                                                            setSetting('app_language', lang.code).catch(() => { });
                                                            toast.success(
                                                                t('settings.language.languageChanged', {
                                                                    defaultValue: 'Language changed to {{language}}',
                                                                    language: lang.nativeName,
                                                                }),
                                                                { id: 'lang-toast' }
                                                            );
                                                        }}
                                                        className={cn(
                                                            'w-full flex items-center justify-between px-2.5 py-2 rounded-[6px] text-xs transition-colors duration-150 cursor-pointer border',
                                                            isSelected
                                                                ? engineTokens.activeRow
                                                                : active
                                                                    ? 'bg-[var(--surface-hover)] border-transparent text-[var(--text-primary)]'
                                                                    : 'border-transparent text-[var(--text-secondary)]'
                                                        )}
                                                    >
                                                        <div className="flex items-center gap-2.5">
                                                            <span className="inline-flex items-center justify-center w-7 h-5 rounded-[4px] border border-[var(--border)] bg-[var(--bg-deep)] font-mono text-xs text-[var(--text-secondary)]">
                                                                {lang.flag}
                                                            </span>
                                                            <div className="text-left">
                                                                <p className="font-medium text-[var(--text-primary)] leading-tight">{lang.nativeName}</p>
                                                                <p className="text-xs text-[var(--text-muted)] leading-tight">{lang.name}</p>
                                                            </div>
                                                        </div>
                                                        {isSelected && <Check className={cn('w-4 h-4', engineTokens.accentText)} strokeWidth={1.5} />}
                                                    </button>
                                                )}
                                            </Menu.Item>
                                        );
                                    })}
                                </Menu.Items>
                            </Transition>
                        </>
                    )}
                </Menu>

                {/* Global Notification Center */}
                <Menu as="div" className="relative">
                    {({ open, close }) => (
                        <>
                            <Menu.Button
                                className={cn(
                                    'relative flex items-center justify-center w-9 h-9 rounded-[8px] border transition-colors duration-150 outline-none cursor-pointer',
                                    open
                                        ? cn('bg-[var(--surface-active)] text-[var(--text-primary)]', engineTokens.accentBorder)
                                        : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-hover)]'
                                )}
                                aria-label={t('topBar.notifications', 'Notifications')}
                            >
                                <Bell className="w-4 h-4" strokeWidth={1.5} />
                                {totalUnreadCount > 0 && (
                                    <span
                                        className={cn(
                                            'absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full text-[10px] font-mono tabular-nums font-semibold text-white flex items-center justify-center',
                                            notifications.some((n) => !n.isRead && n.severity === 'critical')
                                                ? 'bg-rose-500'
                                                : isASE
                                                    ? 'bg-amber-500'
                                                    : 'bg-sky-500'
                                        )}
                                    >
                                        {totalUnreadCount > 99 ? '99+' : totalUnreadCount}
                                    </span>
                                )}
                            </Menu.Button>
                            <Transition
                                as={Fragment}
                                enter="transition ease-out duration-150"
                                enterFrom="transform opacity-0 translate-y-1"
                                enterTo="transform opacity-100 translate-y-0"
                                leave="transition ease-in duration-100"
                                leaveFrom="transform opacity-100 translate-y-0"
                                leaveTo="transform opacity-0 translate-y-1"
                            >
                                <Menu.Items className="absolute right-0 mt-2 w-96 max-w-[92vw] origin-top-right rounded-xl bg-[var(--surface)] border border-[var(--border-hover)] shadow-xl focus:outline-none overflow-hidden z-50">
                                    <div className="px-4 py-2.5 bg-[var(--bg-deep)] border-b border-[var(--border)] flex justify-between items-center gap-2">
                                        <div className="flex items-center gap-2">
                                            <h3 className="font-medium text-[var(--text-primary)] text-xs">
                                                {t('topBar.notifications', 'Notifications')}
                                            </h3>
                                            <span className="px-1.5 py-0.5 rounded-[4px] bg-[var(--surface)] border border-[var(--border)] text-[11px] font-mono tabular-nums text-[var(--text-muted)]">
                                                {totalUnreadCount}
                                            </span>
                                        </div>
                                        <div className="flex items-center gap-1">
                                            {unreadNotifs > 0 && (
                                                <button
                                                    type="button"
                                                    onClick={() => markAllRead()}
                                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-[6px] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                                                    title={t('topBar.markAllRead', 'Mark all as read')}
                                                >
                                                    <CheckCheck className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                    <span>{t('topBar.markAllReadShort', 'Mark read')}</span>
                                                </button>
                                            )}
                                            {notifications.length > 0 && (
                                                <button
                                                    type="button"
                                                    onClick={() => clearAllNotifications()}
                                                    className="p-1.5 rounded-[6px] text-[var(--text-muted)] hover:text-rose-400 hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                                                    title={t('topBar.clearNotifications', 'Clear history')}
                                                >
                                                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                    <div className="max-h-80 overflow-y-auto theme-scrollbar">
                                        {updateAvailable && (
                                            <Menu.Item>
                                                {({ active }) => (
                                                    <div
                                                        className={cn(
                                                            'p-3.5 border-b border-[var(--border)] transition-colors cursor-pointer',
                                                            active && 'bg-[var(--surface-hover)]'
                                                        )}
                                                        onClick={handleUpdateClick}
                                                    >
                                                        <div className="flex items-start gap-3">
                                                            <div className={cn('p-2 rounded-[8px] border shrink-0', engineTokens.accentSoftBg, engineTokens.accentBorder, engineTokens.accentText)}>
                                                                <Bell className="w-4 h-4" strokeWidth={1.5} />
                                                            </div>
                                                            <div className="flex-1 min-w-0">
                                                                <h4 className="font-medium text-[var(--text-primary)] text-xs leading-tight">
                                                                    {t('topBar.newVersionAvailable', { defaultValue: 'Version {{version}} available', version: updateAvailable.version })}
                                                                </h4>
                                                                <p className="text-xs text-[var(--text-secondary)] line-clamp-2 mt-1 mb-2.5">
                                                                    {updateAvailable.body || t('topBar.newUpdateBody', 'Download and install the latest application release')}
                                                                </p>
                                                                <button
                                                                    type="button"
                                                                    className={cn('w-full h-7 text-xs rounded-[6px] cursor-pointer transition-colors', engineTokens.primaryButton)}
                                                                >
                                                                    {t('topBar.reviewAndUpdate', 'Review update')}
                                                                </button>
                                                            </div>
                                                        </div>
                                                    </div>
                                                )}
                                            </Menu.Item>
                                        )}

                                        {notifications.length > 0 ? (
                                            notifications.slice(0, 25).map((item) => {
                                                const CategoryIcon =
                                                    item.category === 'crash'
                                                        ? AlertTriangle
                                                        : item.category === 'backup'
                                                            ? Database
                                                            : item.category === 'summary'
                                                                ? CalendarCheck
                                                                : item.category === 'reminder'
                                                                    ? Clock
                                                                    : item.category === 'server'
                                                                        ? Server
                                                                        : Bell;
                                                const iconClass =
                                                    item.severity === 'critical'
                                                        ? 'text-rose-500 bg-rose-500/10 border-rose-500/25'
                                                        : item.severity === 'warning'
                                                            ? 'text-amber-500 bg-amber-500/10 border-amber-500/25'
                                                            : item.severity === 'success'
                                                                ? 'text-emerald-500 bg-emerald-500/10 border-emerald-500/25'
                                                                : cn(engineTokens.accentText, engineTokens.accentSoftBg, engineTokens.accentBorder);
                                                const timeStr = (() => {
                                                    const dt = new Date(item.createdAt);
                                                    return Number.isNaN(dt.getTime())
                                                        ? ''
                                                        : dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                                                })();

                                                return (
                                                    <Menu.Item key={item.id}>
                                                        {({ active }) => (
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    if (!item.isRead) markRead(item.id);
                                                                    if (item.actionRoute) {
                                                                        navigate(item.actionRoute);
                                                                    }
                                                                    close();
                                                                }}
                                                                className={cn(
                                                                    'w-full text-left p-3.5 border-b border-[var(--border)] transition-colors cursor-pointer flex items-start gap-3',
                                                                    active ? 'bg-[var(--surface-hover)]' : item.isRead ? 'opacity-75' : 'bg-[var(--bg-deep)]/40'
                                                                )}
                                                            >
                                                                <div className={cn('p-1.5 rounded-[7px] border shrink-0 mt-0.5', iconClass)}>
                                                                    <CategoryIcon className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                                </div>
                                                                <div className="min-w-0 flex-1">
                                                                    <div className="flex items-center justify-between gap-2">
                                                                        <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                                                                            {item.title}
                                                                        </span>
                                                                        <div className="flex items-center gap-1.5 shrink-0">
                                                                            {timeStr && (
                                                                                <span className="text-[11px] font-mono tabular-nums text-[var(--text-muted)]">
                                                                                    {timeStr}
                                                                                </span>
                                                                            )}
                                                                            {!item.isRead && (
                                                                                <span className={cn('w-1.5 h-1.5 rounded-full', engineTokens.dot)} />
                                                                            )}
                                                                        </div>
                                                                    </div>
                                                                    {item.message && (
                                                                        <p className="text-xs text-[var(--text-secondary)] line-clamp-2 mt-0.5 leading-snug">
                                                                            {item.message}
                                                                        </p>
                                                                    )}
                                                                </div>
                                                            </button>
                                                        )}
                                                    </Menu.Item>
                                                );
                                            })
                                        ) : !updateAvailable ? (
                                            <div className="p-6 text-center flex flex-col items-center justify-center text-[var(--text-muted)]">
                                                <Bell className="w-6 h-6 opacity-40 mb-2" strokeWidth={1.5} />
                                                <p className="text-sm font-medium text-[var(--text-primary)]">{t('topBar.allCaughtUp', 'No notifications')}</p>
                                                {appVersion && (
                                                    <p className="text-xs text-[var(--text-secondary)] mt-1">
                                                        {t('topBar.upToDate', { defaultValue: 'Version v{{version}} is current', version: appVersion })}
                                                    </p>
                                                )}
                                            </div>
                                        ) : null}
                                    </div>
                                    <div className="px-3 py-2 bg-[var(--bg-deep)] border-t border-[var(--border)] flex items-center justify-between">
                                        <button
                                            type="button"
                                            onClick={() => {
                                                close();
                                                navigate(isASE ? '/ase/settings?tab=notifications' : '/settings?tab=notifications');
                                            }}
                                            className="w-full h-8 px-2.5 rounded-[6px] hover:bg-[var(--surface-hover)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                                        >
                                            <SettingsIcon className="w-3.5 h-3.5" strokeWidth={1.5} />
                                            <span>{t('topBar.manageNotifications', 'Notifications & Scheduled Reminders')}</span>
                                        </button>
                                    </div>
                                </Menu.Items>
                            </Transition>
                        </>
                    )}
                </Menu>
            </div>

            {isOverviewOpen && activeServer && (
                <ServerOverviewModal
                    isOpen={isOverviewOpen}
                    onClose={() => setIsOverviewOpen(false)}
                    server={activeServer}
                    publicIp={publicIp}
                />
            )}
        </div>
    );
}
