import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import toast from 'react-hot-toast';
import {
    Activity,
    Cpu,
    Database,
    Download,
    Globe,
    HardDrive,
    Heart,
    LayoutGrid,
    Loader2,
    MemoryStick,
    ScrollText,
    Server,
    ShieldAlert,
    ShieldCheck,
    Terminal,
    Users,
} from 'lucide-react';
import { cn } from '../../utils/helpers';
import { checkIsAdmin, getSystemInfo, optimizeMemory } from '../../utils/tauri';
import { SystemInfo } from '../../types';
import { useGameStore } from '../../stores/gameStore';
import { useServerStore } from '../../stores/serverStore';
import { useAseServerStore } from '../../ase/stores/aseServerStore';
import { useInstallStore } from '../../stores/installStore';
import { useTauriEvent } from '../../hooks/useTauriEvent';
import { getEngineTheme } from '../../utils/gameTheme';
import { SupportModal } from '../ui/DonationAlert';
import {
    getServerStatusDisplayLabel,
    getStatusTextClass,
    summarizeServerStatuses,
} from '../../utils/serverStatus';

interface WebPanelStatusSummary {
    running: boolean;
    bindAddress: string;
    config: { port: number };
}

export default function BottomBar() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const location = useLocation();
    const { activeGame, setActiveGame } = useGameStore();
    const isASE = activeGame === 'ASE';
    const engineTokens = getEngineTheme(isASE);

    const asaServers = useServerStore((s) => s.servers);
    const aseServers = useAseServerStore((s) => s.servers);
    const asaOperationStates = useServerStore((s) => s.operationStates);
    const aseOperationStates = useAseServerStore((s) => s.operationStates);
    const activeInstalls = useInstallStore((s) => s.activeInstalls);
    const setViewingPath = useInstallStore((s) => s.setViewingPath);
    const draftSetup = useInstallStore((s) => s.draftSetup);
    const isDraftOpen = useInstallStore((s) => s.isDraftOpen);
    const setDraftOpen = useInstallStore((s) => s.setDraftOpen);
    const isInstallCenterOpen = useInstallStore((s) => s.isInstallCenterOpen);
    const toggleInstallCenter = useInstallStore((s) => s.toggleInstallCenter);

    const servers = isASE ? aseServers : asaServers;
    const operationStates = isASE ? aseOperationStates : asaOperationStates;

    const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null);
    const [livePlayers, setLivePlayers] = useState<number | null>(null);
    const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
    const [webPanel, setWebPanel] = useState<WebPanelStatusSummary | null>(null);
    const [appVersion, setAppVersion] = useState<string>('');
    const [isOptimizingRam, setIsOptimizingRam] = useState(false);
    const [isSupportOpen, setIsSupportOpen] = useState(false);

    const statusSummary = useMemo(
        () => summarizeServerStatuses(servers, operationStates),
        [servers, operationStates]
    );
    const bottomStatusCount =
        statusSummary.onlineCount > 0
            ? statusSummary.onlineCount
            : statusSummary.activeCount > 0
                ? statusSummary.activeCount
                : statusSummary.errorCount > 0
                    ? statusSummary.errorCount
                    : 0;
    const bottomStatusLabel =
        statusSummary.onlineCount > 0 || statusSummary.aggregateStatus === 'offline'
            ? t('bottomBar.online', 'Online')
            : getServerStatusDisplayLabel(t, statusSummary.aggregateStatus);
    const bottomStatusTooltip =
        statusSummary.onlineCount > 0 && statusSummary.activeCount > statusSummary.onlineCount
            ? `${statusSummary.onlineCount} ${t('common.online', 'Online')}, ${statusSummary.activeCount - statusSummary.onlineCount} ${t('common.active', 'Active')}`
            : t('bottomBar.serversTooltip', 'Open Server Manager');

    const fallbackPlayers = useMemo(
        () =>
            servers.reduce(
                (sum: number, s: any) =>
                    sum + (Array.isArray(s.players) ? s.players.length : s.playerCount ?? 0),
                0
            ),
        [servers]
    );
    const totalPlayers = livePlayers ?? fallbackPlayers;

    const installList = useMemo(() => Object.values(activeInstalls), [activeInstalls]);
    const runningInstallCount = useMemo(
        () => installList.filter((task) => !task.isComplete && !task.isError).length,
        [installList]
    );
    const primaryTask = useMemo(
        () => installList.find((task) => !task.isComplete && !task.isError) || installList[0] || null,
        [installList]
    );
    const hasBgItems = installList.length > 0 || (Boolean(draftSetup) && !isDraftOpen);

    useEffect(() => {
        let cancelled = false;

        getVersion()
            .then((v) => {
                if (!cancelled) setAppVersion(v);
            })
            .catch(() => {});

        checkIsAdmin()
            .then((admin) => {
                if (!cancelled) setIsAdmin(admin);
            })
            .catch(() => {});

        const pollStatus = async () => {
            try {
                const [sys, wp, counts] = await Promise.allSettled([
                    getSystemInfo(),
                    invoke<WebPanelStatusSummary>('get_web_panel_status'),
                    invoke<Record<string, number>>('get_player_counts'),
                ]);
                if (cancelled) return;
                if (sys.status === 'fulfilled') setSystemInfo(sys.value);
                if (wp.status === 'fulfilled') setWebPanel(wp.value);
                if (counts.status === 'fulfilled') {
                    const countSum = Object.entries(counts.value)
                        .filter(([id]) => (isASE ? Number(id) < 0 : Number(id) > 0))
                        .reduce((acc, [, n]) => acc + n, 0);
                    setLivePlayers(countSum);
                }
            } catch {
                // Settled individually
            }
        };

        pollStatus();
        const isWindowVisible = () =>
            document.visibilityState === 'visible' && document.documentElement.dataset.windowHidden !== 'true';
        const interval = setInterval(() => {
            if (isWindowVisible()) {
                pollStatus();
            }
        }, 5000);

        return () => {
            cancelled = true;
            clearInterval(interval);
        };
    }, [isASE]);

    useTauriEvent<{ is_ase?: boolean; server_type?: string }>(
        'server-status-change',
        (payload) => {
            if (payload?.is_ase === true && !isASE) return;
            if (payload?.is_ase === false && isASE) return;
            if (payload?.server_type && payload.server_type !== activeGame) return;
            if (isASE) {
                useAseServerStore.getState().refreshServers();
            } else {
                useServerStore.getState().refreshServers();
            }
        }
    );

    const handleToggleGame = () => {
        const nextGame = isASE ? 'ASA' : 'ASE';
        setActiveGame(nextGame);
        const list = nextGame === 'ASE' ? aseServers : asaServers;
        if (list.length === 0) {
            navigate(nextGame === 'ASE' ? '/ase/servers' : '/servers');
        } else {
            navigate(nextGame === 'ASE' ? '/ase/dashboard' : '/dashboard');
        }
    };

    const handleOptimizeRam = async () => {
        if (isOptimizingRam) return;
        setIsOptimizingRam(true);
        try {
            await optimizeMemory();
            toast.success(t('bottomBar.ramCleaned', 'Manager caches cleared'));
            const info = await getSystemInfo().catch(() => null);
            if (info) setSystemInfo(info);
        } catch (err) {
            toast.error(t('bottomBar.ramTrimFailed', { error: String(err), defaultValue: 'Memory trim failed: {{error}}' }));
        } finally {
            setIsOptimizingRam(false);
        }
    };

    const cpuPct = Math.round((systemInfo?.cpuUsage ?? 0) * 10) / 10;
    const ramUsedGb = systemInfo ? systemInfo.ramUsage.toFixed(1) : '--';
    const ramTotalGb = systemInfo ? systemInfo.ramTotal.toFixed(0) : '--';
    const ramPct =
        systemInfo && systemInfo.ramTotal > 0
            ? Math.round((systemInfo.ramUsage / systemInfo.ramTotal) * 100)
            : 0;
    const diskPct =
        systemInfo && systemInfo.diskTotal > 0
            ? Math.round((systemInfo.diskUsage / systemInfo.diskTotal) * 100)
            : 0;

    const rconPath = isASE ? '/ase/rcon' : '/rcon';
    const logsPath = isASE ? '/ase/logs' : '/logs';
    const backupsPath = isASE ? '/ase/backups' : '/backups';
    const serversPath = isASE ? '/ase/servers' : '/servers';
    const hardwarePath = isASE ? '/ase/hardware' : '/hardware';

    const bgCount = installList.length + (draftSetup && !isDraftOpen ? 1 : 0);

    return (
        <footer
            className="h-9 w-full flex-shrink-0 z-40 px-4 border-t border-[var(--border)] bg-[var(--bg-deep)] text-xs text-[var(--text-secondary)] flex items-center justify-between gap-3 overflow-x-auto scrollbar-hide select-none"
            role="contentinfo"
            aria-label={t('bottomBar.ariaLabel', 'Application status bar')}
        >
            {/* Left: Engine Mode + Cluster Counts + Docked Install Progress */}
            <div className="flex items-center gap-2 flex-shrink-0">
                <button
                    type="button"
                    onClick={handleToggleGame}
                    className={cn(
                        'px-2 h-6 rounded-[6px] font-mono text-xs font-medium border transition-colors duration-150 cursor-pointer flex items-center gap-1.5',
                        engineTokens.accentSoftBg,
                        engineTokens.accentBorder,
                        engineTokens.accentText
                    )}
                    title={t('bottomBar.switchGame', 'Switch between ASA and ASE')}
                >
                    <span className={cn('w-1.5 h-1.5 rounded-full', engineTokens.dot)} />
                    <span>{activeGame}</span>
                </button>

                <button
                    type="button"
                    onClick={() => navigate(serversPath)}
                    className="flex items-center gap-1.5 px-2 h-6 rounded-[6px] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
                    title={bottomStatusTooltip}
                >
                    <Server
                        className={cn(
                            'w-3.5 h-3.5',
                            getStatusTextClass(statusSummary.aggregateStatus)
                        )}
                        strokeWidth={1.5}
                    />
                    <span className="font-mono font-medium tabular-nums text-[var(--text-primary)]">
                        {bottomStatusCount}/{servers.length}
                    </span>
                    <span className="hidden md:inline text-[var(--text-muted)]">
                        {bottomStatusLabel}
                    </span>
                </button>

                <div
                    className="flex items-center gap-1.5 px-1.5 h-6"
                    title={t('bottomBar.playersTooltip', 'Connected players across active servers')}
                >
                    <Users className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
                    <span className="font-mono font-medium tabular-nums text-[var(--text-primary)]">{totalPlayers}</span>
                </div>

                {hasBgItems && (
                    <div
                        className={cn(
                            'flex items-center h-6 rounded-[6px] border overflow-hidden transition-colors duration-150',
                            isInstallCenterOpen
                                ? cn(engineTokens.accentSoftBg, engineTokens.accentBorder, 'text-[var(--text-primary)]')
                                : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-secondary)]'
                        )}
                    >
                        <button
                            type="button"
                            onClick={toggleInstallCenter}
                            className="relative flex items-center gap-1.5 px-2.5 h-full hover:bg-[var(--surface-hover)] transition-colors duration-150 cursor-pointer"
                            title={t('installCenter.toggleGrid', 'Open minimized installs grid')}
                        >
                            {runningInstallCount > 0 ? (
                                <Download className={cn('w-3.5 h-3.5', engineTokens.accentText)} strokeWidth={1.5} />
                            ) : (
                                <LayoutGrid className={cn('w-3.5 h-3.5', engineTokens.accentText)} strokeWidth={1.5} />
                            )}
                            <span className="font-medium truncate max-w-[120px] text-[var(--text-primary)]">
                                {primaryTask
                                    ? primaryTask.name
                                    : draftSetup?.formData?.name || t('installCenter.setupDraft', 'Setup draft')}
                            </span>
                            {primaryTask && (
                                <span className={cn('font-mono tabular-nums font-medium', engineTokens.accentText)}>
                                    {primaryTask.progress === null ? '—' : `${Math.round(primaryTask.progress)}%`}
                                </span>
                            )}
                            {bgCount > 1 && (
                                <span className="px-1 rounded-[4px] bg-[var(--bg-deep)] border border-[var(--border)] font-mono text-xs tabular-nums text-[var(--text-secondary)]">
                                    +{bgCount - 1}
                                </span>
                            )}
                            {primaryTask && (
                                <span
                                    className={cn(
                                        'absolute bottom-0 left-0 h-[2px] origin-left transition-transform duration-200',
                                        primaryTask.progress === null ? 'w-2/5 animate-pulse' : 'right-0',
                                        engineTokens.progressBar
                                    )}
                                    style={
                                        primaryTask.progress === null
                                            ? undefined
                                            : { transform: `scaleX(${Math.min(1, Math.max(0, primaryTask.progress / 100))})` }
                                    }
                                />
                            )}
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                if (primaryTask) {
                                    setViewingPath(primaryTask.jobId);
                                } else if (draftSetup) {
                                    setDraftOpen(true);
                                }
                            }}
                            className="px-1.5 h-full border-l border-[var(--border)] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
                            title={
                                primaryTask
                                    ? t('installCenter.viewLogs', 'Open installation console')
                                    : t('installCenter.resume', 'Resume setup wizard')
                            }
                        >
                            <Terminal className="w-3.5 h-3.5" strokeWidth={1.5} />
                        </button>
                    </div>
                )}
            </div>

            {/* Center: Host CPU, RAM & Disk Telemetry */}
            <div className="hidden md:flex items-center flex-shrink-0">
                <button
                    type="button"
                    onClick={() => navigate(hardwarePath)}
                    className="flex items-center gap-3 px-2.5 h-6 rounded-[6px] hover:bg-[var(--surface-hover)] transition-colors duration-150 cursor-pointer"
                    title={t('bottomBar.hardwareTooltip', 'Open Hardware Allocation & Host Telemetry')}
                >
                    <span className="flex items-center gap-1.5">
                        <Cpu
                            className={cn(
                                'w-3.5 h-3.5',
                                cpuPct >= 90 ? 'text-rose-500 dark:text-[#e5484d]' : cpuPct >= 75 ? 'text-amber-500' : 'text-[var(--text-muted)]'
                            )}
                            strokeWidth={1.5}
                        />
                        <span className="text-[var(--text-muted)]">CPU</span>
                        <span className="font-mono font-medium tabular-nums text-[var(--text-primary)]">{cpuPct.toFixed(0)}%</span>
                    </span>

                    <span className="text-[var(--border-hover)]">/</span>

                    <span className="flex items-center gap-1.5">
                        <Activity
                            className={cn(
                                'w-3.5 h-3.5',
                                ramPct >= 90 ? 'text-rose-500 dark:text-[#e5484d]' : ramPct >= 80 ? 'text-amber-500' : 'text-[var(--text-muted)]'
                            )}
                            strokeWidth={1.5}
                        />
                        <span className="text-[var(--text-muted)]">RAM</span>
                        <span className="font-mono font-medium tabular-nums text-[var(--text-primary)]">
                            {ramUsedGb}/{ramTotalGb} GB
                        </span>
                    </span>

                    <span className="hidden lg:inline text-[var(--border-hover)]">/</span>

                    <span className="hidden lg:flex items-center gap-1.5">
                        <HardDrive className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
                        <span className="text-[var(--text-muted)]">{t('bottomBar.disk', 'Disk')}</span>
                        <span className="font-mono font-medium tabular-nums text-[var(--text-primary)]">{diskPct}%</span>
                    </span>
                </button>
            </div>

            {/* Right: Quick Navigation + Web Remote + Privileges + RAM Trim + Version */}
            <div className="flex items-center gap-1 flex-shrink-0">
                <button
                    type="button"
                    onClick={() => navigate(rconPath)}
                    className={cn(
                        'hidden sm:flex items-center gap-1.5 px-2 h-6 rounded-[6px] transition-colors duration-150 cursor-pointer',
                        location.pathname === rconPath
                            ? 'bg-[var(--surface-hover)] text-[var(--text-primary)] font-medium'
                            : 'hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                    )}
                    title={t('sidebar.rconConsole', 'RCON Console')}
                >
                    <Terminal className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
                    <span className="hidden lg:inline">RCON</span>
                </button>

                <button
                    type="button"
                    onClick={() => navigate(logsPath)}
                    className={cn(
                        'hidden sm:flex items-center gap-1.5 px-2 h-6 rounded-[6px] transition-colors duration-150 cursor-pointer',
                        location.pathname === logsPath
                            ? 'bg-[var(--surface-hover)] text-[var(--text-primary)] font-medium'
                            : 'hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                    )}
                    title={t('sidebar.logsConsole', 'Logs Console')}
                >
                    <ScrollText className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
                    <span className="hidden lg:inline">{t('bottomBar.logs', 'Logs')}</span>
                </button>

                <button
                    type="button"
                    onClick={() => navigate(backupsPath)}
                    className={cn(
                        'hidden sm:flex items-center gap-1.5 px-2 h-6 rounded-[6px] transition-colors duration-150 cursor-pointer',
                        location.pathname === backupsPath
                            ? 'bg-[var(--surface-hover)] text-[var(--text-primary)] font-medium'
                            : 'hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                    )}
                    title={t('sidebar.backups', 'Backups & Cloud Sync')}
                >
                    <Database className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
                    <span className="hidden xl:inline">{t('bottomBar.backups', 'Backups')}</span>
                </button>

                <button
                    type="button"
                    onClick={handleOptimizeRam}
                    disabled={isOptimizingRam}
                    className="flex items-center gap-1.5 px-2 h-6 rounded-[6px] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer disabled:opacity-50"
                    title={t('bottomBar.trimRamTooltip', 'Trim unused working-set memory')}
                >
                    {isOptimizingRam ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-500" />
                    ) : (
                        <MemoryStick className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
                    )}
                    <span className="hidden xl:inline">{t('bottomBar.trimRam', 'Trim RAM')}</span>
                </button>

                <button
                    type="button"
                    onClick={() => navigate('/settings?tab=web_panel')}
                    className={cn(
                        'flex items-center gap-1.5 px-2 h-6 rounded-[6px] border transition-colors duration-150 cursor-pointer',
                        webPanel?.running
                            ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-[#4cc38a]'
                            : 'border-transparent hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    )}
                    title={
                        webPanel?.running
                            ? `Web Remote active on ${webPanel.bindAddress}`
                            : t('bottomBar.webPanelOff', 'Web Remote Panel disabled')
                    }
                >
                    <Globe className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span className="hidden lg:inline font-mono tabular-nums">
                        {webPanel?.running ? `:${webPanel.config.port}` : 'Web off'}
                    </span>
                </button>

                {isAdmin !== null && (
                    <span
                        className={cn(
                            'hidden sm:flex items-center gap-1 px-2 h-6 rounded-[6px] font-medium border',
                            isAdmin
                                ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-[#4cc38a]'
                                : 'bg-amber-500/10 border-amber-500/25 text-amber-600 dark:text-amber-400'
                        )}
                        title={
                            isAdmin
                                ? t('bottomBar.adminActive', 'Running with Administrator privileges')
                                : t('bottomBar.adminInactive', 'Running as Standard User')
                        }
                    >
                        {isAdmin ? (
                            <ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.5} />
                        ) : (
                            <ShieldAlert className="w-3.5 h-3.5" strokeWidth={1.5} />
                        )}
                        <span className="hidden xl:inline">{isAdmin ? 'Admin' : 'Standard'}</span>
                    </span>
                )}

                <button
                    type="button"
                    onClick={() => setIsSupportOpen(true)}
                    className="flex items-center gap-1.5 px-2 h-6 rounded-[6px] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
                    title={t('sponsorBanner.title', 'Support the Development')}
                >
                    <Heart className="w-3.5 h-3.5 text-rose-500" strokeWidth={1.5} />
                    <span>{t('bottomBar.support', 'Support')}</span>
                </button>

                {appVersion && (
                    <span className="font-mono tabular-nums text-[var(--text-muted)] pl-1">
                        v{appVersion.replace('-0', '-beta')}
                    </span>
                )}
            </div>

            <SupportModal isOpen={isSupportOpen} onClose={() => setIsSupportOpen(false)} />
        </footer>
    );
}
