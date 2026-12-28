import { useState, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import {
    Check,
    Copy,
    Folder,
    FolderOpen,
    Globe,
    Loader2,
    Megaphone,
    Network,
    Plus,
    Search,
    X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { cn } from '../../../utils/helpers';
import {
    addServerToAseCluster,
    addServerToCluster,
    createAseCluster,
    createCluster,
    deleteAseCluster,
    deleteCluster,
    getAseClusterCrossChatStatus,
    getClusterCrossChatStatus,
    removeServerFromAseCluster,
    removeServerFromCluster,
    scanExistingClusters,
    selectFolder,
    startServer,
    toggleAseClusterCrossChat,
    updateAseCluster,
    updateCluster,
    updateServer,
    createBackup,
} from '../../../utils/tauri';
import { startAseServer, stopAseServer, updateAseServerInstall } from '../../../ase/utils/aseCommands';
import { stopManagedServer } from '../../../stores/timedShutdownStore';
import { useServerStore } from '../../../stores/serverStore';
import { useAseServerStore } from '../../../ase/stores/aseServerStore';
import { useInstallStore } from '../../../stores/installStore';
import { useTauriEvent } from '../../../hooks/useTauriEvent';
import { getEngineTheme } from '../../../utils/gameTheme';
import ConfirmDialog from '../../ui/ConfirmDialog';
import EditClusterDialog from '../EditClusterDialog';
import ASEEditClusterDialog from '../../../ase/components/cluster/ASEEditClusterDialog';
import CrossChatConfigDialog from '../CrossChatConfigDialog';
import DiscordBridgeSettings from '../DiscordBridgeSettings';
import ASEDiscordBridgeSettings from '../../../ase/components/cluster/ASEDiscordBridgeSettings';
import type { Cluster } from '../../../types';
import type {
    ClusterHealthCheckItem,
    ClusterHealthReport,
    ClusterManagerWorkspaceProps,
    ClusterNodeData,
    ViewMode,
} from './types/cluster';
import { resolveMapInfo } from './utils/mapRegistry';
import { computeClusterHealthTone, resolveNodeVisualStatus } from './utils/clusterStatus';
import { useClusterMetrics } from './hooks/useClusterMetrics';
import { useClusterSelection } from './hooks/useClusterSelection';
import { useClusterViewport } from './hooks/useClusterViewport';
import { useClusterLayout } from './hooks/useClusterLayout';
import { useClusterOperations } from './hooks/useClusterOperations';
import { ClusterToolbar } from './ClusterToolbar';
import { ClusterCanvas } from './ClusterCanvas';
import { ClusterInspector } from './ClusterInspector';
import { ClusterHealthPanel } from './ClusterHealthPanel';
import { ClusterSyncWizard } from './ClusterSyncWizard';
import { ClusterBackupDialog } from './ClusterBackupDialog';
import { RollingRestartDialog } from './RollingRestartDialog';

export function ClusterManagerPage({
    engine,
    servers,
    onRefreshServers,
    clusters,
    isLoadingClusters,
    onRefreshClusters,
    serverVersions = {},
    isServerOutdated,
}: ClusterManagerWorkspaceProps) {
    const isAse = engine === 'ASE';
    const theme = getEngineTheme(engine);
    const navigate = useNavigate();

    const [selectedClusterId, setSelectedClusterId] = useState<number | null>(
        () => clusters[0]?.id ?? null
    );
    const [viewMode, setViewMode] = useState<ViewMode>('map');
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [canvasDims, setCanvasDims] = useState({ width: 960, height: 620 });
    const [busyAction, setBusyAction] = useState<string | null>(null);
    const [crossChatStatus, setCrossChatStatus] = useState<Record<number, boolean>>({});
    const [copiedKey, setCopiedKey] = useState<string | null>(null);

    // Modals / dialogs
    const [showCreateModal, setShowCreateModal] = useState(false);
    const [newClusterName, setNewClusterName] = useState('');
    const [newClusterPath, setNewClusterPath] = useState('');
    const [newClusterIdStr, setNewClusterIdStr] = useState('');
    const [newClusterServers, setNewClusterServers] = useState<number[]>([]);
    const [discoveredFolders, setDiscoveredFolders] = useState<
        Array<{ name: string; path: string; exists_in_db: boolean }>
    >([]);
    const [isScanning, setIsScanning] = useState(false);

    const [showEditModal, setShowEditModal] = useState(false);
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
    const [showAddServerModal, setShowAddServerModal] = useState(false);
    const [showGuideModal, setShowGuideModal] = useState(false);
    const [showCrossChatModal, setShowCrossChatModal] = useState(false);
    const [showDiscordModal, setShowDiscordModal] = useState(false);
    const [showBroadcastModal, setShowBroadcastModal] = useState(false);
    const [broadcastMsg, setBroadcastMsg] = useState('');

    // Bulk confirmation preview modal
    const [bulkConfirm, setBulkConfirm] = useState<{
        action: 'start_all' | 'stop_all' | 'restart_all' | 'update_all';
        title: string;
        affected: ClusterNodeData[];
        running: ClusterNodeData[];
        offline: ClusterNodeData[];
        warning?: string;
    } | null>(null);

    // Feature drawers / wizards
    const [showHealthModal, setShowHealthModal] = useState(false);
    const [healthReport, setHealthReport] = useState<ClusterHealthReport | null>(null);
    const [healthLoading, setHealthLoading] = useState(false);
    const [fixingId, setFixingId] = useState<string | null>(null);
    const [showSyncWizard, setShowSyncWizard] = useState(false);
    const [showBackupDialog, setShowBackupDialog] = useState(false);
    const [showRollingModal, setShowRollingModal] = useState(false);

    // Ensure selectedCluster stays valid when cluster list changes
    useEffect(() => {
        if (clusters.length === 0) {
            setSelectedClusterId(null);
        } else if (!selectedClusterId || !clusters.some((c) => c.id === selectedClusterId)) {
            setSelectedClusterId(clusters[0].id);
        }
    }, [clusters, selectedClusterId]);

    const selectedCluster: Cluster | null = useMemo(
        () => clusters.find((c) => c.id === selectedClusterId) ?? null,
        [clusters, selectedClusterId]
    );

    // Fetch cross-chat status for selected cluster
    useEffect(() => {
        if (!selectedCluster) return;
        let cancelled = false;
        const load = async () => {
            try {
                const status = isAse
                    ? await getAseClusterCrossChatStatus(selectedCluster.id)
                    : await getClusterCrossChatStatus(selectedCluster.id);
                if (!cancelled) {
                    setCrossChatStatus((prev) => ({ ...prev, [selectedCluster.id]: status }));
                }
            } catch {
                if (!cancelled) {
                    setCrossChatStatus((prev) => ({ ...prev, [selectedCluster.id]: false }));
                }
            }
        };
        load();
        return () => {
            cancelled = true;
        };
    }, [selectedCluster, isAse]);

    // Real-time event listener to refresh servers cleanly
    useTauriEvent<{ is_ase?: boolean; server_type?: string }>(
        'server-status-change',
        useCallback(
            (payload) => {
                if (isAse && (payload?.is_ase === false || payload?.server_type === 'ASA')) return;
                if (!isAse && (payload?.is_ase === true || payload?.server_type === 'ASE')) return;
                onRefreshServers();
            },
            [isAse, onRefreshServers]
        )
    );

    // Escape exits fullscreen
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && isFullscreen) {
                setIsFullscreen(false);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [isFullscreen]);

    // Shared hooks
    const { healthMap, refreshMetrics } = useClusterMetrics(selectedCluster?.id ?? null, isAse);
    const {
        selection,
        hoveredServerId,
        setHoveredServerId,
        selectServer,
        selectHub,
        clearSelection,
    } = useClusterSelection();
    const {
        zoom,
        panX,
        panY,
        setPanX,
        setPanY,
        zoomIn,
        zoomOut,
        resetZoom,
        zoomAtCursor,
        fitToScreen,
        applyViewport,
    } = useClusterViewport();
    const {
        activities,
        logActivity,
        clearActivities,
        rollingJob,
        setRollingJob,
        customThumbnails,
        saveThumbnail,
        removeThumbnail,
    } = useClusterOperations(selectedCluster?.id ?? null, isAse);

    // Reset health report when switching cluster
    useEffect(() => {
        setHealthReport(null);
    }, [selectedCluster?.id]);

    // Build real memoized cluster nodes from servers + healthMap + healthReport
    const clusterServerIds = useMemo(
        () => selectedCluster?.serverIds ?? [],
        [selectedCluster?.serverIds]
    );

    const nodes: ClusterNodeData[] = useMemo(() => {
        if (!selectedCluster) return [];
        const issuesByServer = new Map<number, { warn: number; crit: number }>();
        if (healthReport && healthReport.clusterId === selectedCluster.id) {
            for (const c of healthReport.checks) {
                if (!c.serverId) continue;
                const entry = issuesByServer.get(c.serverId) ?? { warn: 0, crit: 0 };
                if (c.severity === 'critical') entry.crit += 1;
                if (c.severity === 'warning') entry.warn += 1;
                issuesByServer.set(c.serverId, entry);
            }
        }

        return clusterServerIds
            .map((sid): ClusterNodeData | null => {
                const srv = servers.find((s) => s.id === sid);
                if (!srv) return null;
                const anySrv = srv as unknown as Record<string, unknown>;
                const h = healthMap.get(sid);

                const rawMapName =
                    h?.mapName ||
                    srv.config?.mapName ||
                    (typeof anySrv.mapName === 'string' ? anySrv.mapName : '') ||
                    '';
                const mapInfo = resolveMapInfo(rawMapName, engine, customThumbnails);
                const issues = issuesByServer.get(sid) ?? { warn: 0, crit: 0 };
                const statusRaw = h?.status || srv.status || 'unknown';
                const visualStatus = resolveNodeVisualStatus(
                    statusRaw,
                    issues.warn > 0,
                    issues.crit > 0
                );

                const gamePort =
                    h?.gamePort ??
                    srv.ports?.gamePort ??
                    (typeof anySrv.port === 'number' ? anySrv.port : 7777);
                const queryPort =
                    h?.queryPort ??
                    srv.ports?.queryPort ??
                    (typeof anySrv.queryPort === 'number' ? anySrv.queryPort : 27015);
                const rconPort =
                    h?.rconPort ??
                    srv.ports?.rconPort ??
                    (typeof anySrv.rconPort === 'number' ? anySrv.rconPort : 27020);
                const maxPlayers =
                    h?.maxPlayers ??
                    srv.config?.maxPlayers ??
                    (typeof anySrv.maxPlayers === 'number' ? anySrv.maxPlayers : 70);

                // Honest metrics: never display fake 0% when backend didn't supply data
                const isOffline = visualStatus === 'offline';
                const players: number | null = isOffline
                    ? 0
                    : h?.playersAvailable
                      ? h.playerCount
                      : null;
                const cpuPercent: number | null =
                    h?.cpuAvailable ? Math.round(h.cpuUsage * 10) / 10 : null;
                const ramPercent: number | null =
                    h?.ramAvailable ? Math.round(h.ramUsage * 10) / 10 : null;

                return {
                    serverId: srv.id,
                    name: srv.name,
                    mapId: rawMapName || 'Unknown',
                    friendlyMapName: mapInfo.friendlyName,
                    thumbnailUrl: mapInfo.imageUrl,
                    isCustomThumbnail: mapInfo.isCustomThumbnail,
                    isUnknownMap: mapInfo.isUnknownMap,
                    mapAccentColor: mapInfo.accentColor,
                    statusRaw,
                    visualStatus,
                    serverType: engine,
                    gamePort,
                    queryPort,
                    rconPort,
                    rconEnabled: h?.rconEnabled ?? srv.rconConfig?.enabled ?? true,
                    ipAddress: h?.ipAddress ?? srv.ipAddress ?? null,
                    installPath: h?.installPath || srv.installPath || '',
                    maxPlayers,
                    players,
                    cpuPercent,
                    ramPercent,
                    ramBytes: h?.ramBytes ?? null,
                    totalRamBytes: h?.totalRamBytes ?? null,
                    uptime: h?.uptime || (isOffline ? 'Not running' : 'N/A'),
                    processId: h?.processId ?? null,
                    lastStarted: h?.lastStarted ?? srv.lastStarted ?? null,
                    lastBackup: h?.lastBackup ?? null,
                    mods: h?.mods ?? [],
                    modIds: h?.modIds ?? [],
                    modCount: h?.modCount ?? h?.mods?.length ?? 0,
                    warningCount: issues.warn,
                    criticalCount: issues.crit,
                    version: (serverVersions[srv.id] ?? null) as string | null,
                    outdated: isServerOutdated ? isServerOutdated(srv.id) : false,
                };
            })
            .filter((x): x is ClusterNodeData => x !== null);
    }, [
        selectedCluster,
        clusterServerIds,
        servers,
        healthMap,
        healthReport,
        engine,
        customThumbnails,
        serverVersions,
        isServerOutdated,
    ]);

    const nodeServerIds = useMemo(() => nodes.map((n) => n.serverId), [nodes]);

    const onFitViewport = useCallback(
        (posMap: Record<number, { x: number; y: number }>, ids: number[]) => {
            fitToScreen(posMap, ids, canvasDims.width, canvasDims.height);
        },
        [fitToScreen, canvasDims.width, canvasDims.height]
    );

    const { positions, locked, updateNodePosition, autoArrange, resetLayout, toggleLock } =
        useClusterLayout({
            clusterId: selectedCluster?.id ?? null,
            isAse,
            serverIds: nodeServerIds,
            canvasWidth: canvasDims.width,
            canvasHeight: canvasDims.height,
            zoom,
            panX,
            panY,
            onRestoreViewport: applyViewport,
            onFitViewport,
        });

    const handleDimensionsChange = useCallback((width: number, height: number) => {
        setCanvasDims((prev) =>
            Math.abs(prev.width - width) < 2 && Math.abs(prev.height - height) < 2
                ? prev
                : { width, height }
        );
    }, []);

    // Cluster rollups (honest player totals!)
    const onlineCount = nodes.filter((n) => n.visualStatus === 'online').length;
    const offlineCount = nodes.filter((n) => n.visualStatus === 'offline').length;
    const warningCount = nodes.filter((n) => n.warningCount > 0 || n.criticalCount > 0).length;
    const maxCapacity = nodes.reduce((sum, n) => sum + n.maxPlayers, 0);
    const hasActiveUnreadablePlayers = nodes.some(
        (n) => n.visualStatus !== 'offline' && n.players === null
    );
    const totalPlayers: number | null =
        hasActiveUnreadablePlayers && nodes.every((n) => n.players === null || n.visualStatus === 'offline')
            ? null
            : nodes.reduce((sum, n) => sum + (n.players ?? 0), 0);

    const { tone: healthTone, label: healthLabel } = useMemo(
        () => computeClusterHealthTone(nodes),
        [nodes]
    );

    const availableServers = useMemo(
        () => servers.filter((s) => !clusterServerIds.includes(s.id)),
        [servers, clusterServerIds]
    );

    // ── Actions ─────────────────────────────────────────────────────────────
    const handleCopy = (text: string, key: string, label: string) => {
        navigator.clipboard.writeText(text);
        setCopiedKey(key);
        toast.success(`${label} copied`);
        window.setTimeout(() => setCopiedKey(null), 1800);
    };

    const runHealthDoctor = async () => {
        if (!selectedCluster) return;
        setShowHealthModal(true);
        setHealthLoading(true);
        try {
            const report = await invoke<ClusterHealthReport>('diagnose_cluster_health', {
                clusterId: selectedCluster.id,
                isAse,
            });
            setHealthReport(report);
            logActivity(
                report.criticalCount > 0 ? 'error' : report.warningCount > 0 ? 'warning' : 'success',
                `Health Doctor: ${report.criticalCount} critical, ${report.warningCount} warnings, ${report.passedCount} passed.`
            );
        } catch (err) {
            toast.error(String(err));
        } finally {
            setHealthLoading(false);
        }
    };

    const handleApplyHealthFix = async (item: ClusterHealthCheckItem) => {
        if (!selectedCluster || !item.fixKind) return;
        setFixingId(item.id);
        try {
            const msg = await invoke<string>('apply_cluster_health_fix', {
                clusterId: selectedCluster.id,
                isAse,
                serverId: item.serverId,
                fixKind: item.fixKind,
            });
            toast.success(msg);
            logActivity('success', msg, { id: item.serverId ?? undefined, name: item.serverName });
            await runHealthDoctor();
        } catch (err) {
            toast.error(String(err));
        } finally {
            setFixingId(null);
        }
    };

    const handleSingleStart = async (serverId: number) => {
        const srv = nodes.find((n) => n.serverId === serverId);
        try {
            if (isAse) await startAseServer(serverId);
            else await startServer(serverId);
            toast.success(`Starting ${srv?.name ?? 'server'}...`);
            logActivity('info', 'Start command dispatched.', { id: serverId, name: srv?.name });
            onRefreshServers();
            refreshMetrics();
        } catch (err) {
            toast.error(String(err));
            logActivity('error', `Start failed: ${String(err)}`, { id: serverId, name: srv?.name });
        }
    };

    const handleSingleStop = async (serverId: number) => {
        const srv = nodes.find((n) => n.serverId === serverId);
        const stopped = await stopManagedServer(serverId, isAse ? 'ASE' : 'ASA');
        if (stopped) {
            logActivity('info', 'Stop completed.', { id: serverId, name: srv?.name });
            onRefreshServers();
            refreshMetrics();
        } else {
            logActivity('error', 'Stop did not complete. Check notification details.', { id: serverId, name: srv?.name });
        }
    };

    const handleSingleRestart = async (serverId: number) => {
        const srv = nodes.find((n) => n.serverId === serverId);
        try {
            if (isAse) {
                await stopAseServer(serverId);
                await startAseServer(serverId);
            } else {
                await invoke('restart_server', { serverId });
            }
            toast.success(`Restarting ${srv?.name ?? 'server'}...`);
            logActivity('info', 'Restart initiated.', { id: serverId, name: srv?.name });
            onRefreshServers();
        } catch (err) {
            toast.error(String(err));
            logActivity('error', `Restart failed: ${String(err)}`, { id: serverId, name: srv?.name });
        }
    };

    const handleSingleUpdate = async (serverId: number) => {
        const srv = nodes.find((n) => n.serverId === serverId);
        try {
            if (isAse) await updateAseServerInstall(serverId);
            else await updateServer(serverId);
            toast.success(`Updating ${srv?.name ?? 'server'}...`);
            logActivity('info', 'Update started.', { id: serverId, name: srv?.name });
        } catch (err) {
            toast.error(String(err));
        }
    };

    const handleSingleBackup = async (serverId: number) => {
        const srv = nodes.find((n) => n.serverId === serverId);
        const opStore = isAse ? useAseServerStore.getState() : useServerStore.getState();
        if (!opStore.beginServerOperation(serverId, 'backing_up', 'Creating backup...')) {
            toast('Server operation is already in progress.');
            return;
        }
        try {
            if (isAse) {
                await invoke('create_ase_backup', { serverId, backupType: 'manual' });
            } else {
                await createBackup(serverId, 'manual');
            }
            toast.success(`Backup created for ${srv?.name ?? 'server'}.`);
            logActivity('success', 'Manual backup completed.', { id: serverId, name: srv?.name });
            refreshMetrics();
        } catch (err) {
            toast.error(String(err));
            logActivity('error', `Backup failed: ${String(err)}`, { id: serverId, name: srv?.name });
        } finally {
            opStore.endServerOperation(serverId);
        }
    };

    const openBulkPreview = (action: 'start_all' | 'stop_all' | 'restart_all' | 'update_all') => {
        if (!selectedCluster) return;
        const running = nodes.filter(
            (n) => n.visualStatus === 'online' || n.visualStatus === 'starting' || n.visualStatus === 'warning'
        );
        const offline = nodes.filter((n) => n.visualStatus === 'offline' || n.visualStatus === 'crashed');
        const affected = action === 'start_all' ? offline : action === 'stop_all' ? running : nodes;
        const titles = {
            start_all: 'Start All Offline Servers',
            stop_all: 'Stop All Running Servers',
            restart_all: 'Restart All Cluster Servers',
            update_all: 'Update All Cluster Servers',
        };
        const warning =
            action === 'stop_all' || action === 'restart_all'
                ? `${running.length} running server(s) will be gracefully stopped. Connected players will be disconnected.`
                : action === 'update_all' && running.length > 0
                  ? `${running.length} running server(s) may need to be stopped before updating.`
                  : undefined;

        setBulkConfirm({ action, title: titles[action], affected, running, offline, warning });
    };

    const executeBulkConfirmed = async () => {
        if (!selectedCluster || !bulkConfirm) return;
        const { action, affected } = bulkConfirm;
        setBulkConfirm(null);
        setBusyAction(action);
        let ok = 0;
        let fail = 0;
        try {
            for (const node of affected) {
                try {
                    if (action === 'start_all') {
                        if (isAse) await startAseServer(node.serverId);
                        else await startServer(node.serverId);
                    } else if (action === 'stop_all') {
                        const stopped = await stopManagedServer(node.serverId, isAse ? 'ASE' : 'ASA');
                        if (!stopped) {
                            fail += 1;
                            logActivity('error', 'stop all failed.', {
                                id: node.serverId,
                                name: node.name,
                            });
                            continue;
                        }
                    } else if (action === 'restart_all') {
                        if (isAse) {
                            await stopAseServer(node.serverId);
                            await startAseServer(node.serverId);
                        } else {
                            await invoke('restart_server', { serverId: node.serverId });
                        }
                    } else if (action === 'update_all') {
                        if (isAse) await updateAseServerInstall(node.serverId);
                        else await updateServer(node.serverId);
                    }
                    ok += 1;
                    logActivity('success', `${action.replace('_', ' ')} succeeded.`, {
                        id: node.serverId,
                        name: node.name,
                    });
                } catch (err) {
                    fail += 1;
                    logActivity('error', `${action.replace('_', ' ')} failed: ${String(err)}`, {
                        id: node.serverId,
                        name: node.name,
                    });
                }
            }
            if (fail === 0) toast.success(`${ok}/${affected.length} server operation(s) dispatched.`);
            else toast.error(`Completed with partial failure: ${ok} ok, ${fail} failed.`);
            onRefreshServers();
            refreshMetrics();
        } finally {
            setBusyAction(null);
        }
    };

    const handleBroadcastSend = async () => {
        if (!broadcastMsg.trim() || !selectedCluster) return;
        const targetIds = nodes.filter((n) => n.visualStatus !== 'offline').map((n) => (isAse ? -n.serverId : n.serverId));
        if (targetIds.length === 0) {
            toast.error('No active servers to broadcast to.');
            return;
        }
        try {
            await invoke('rcon_execute_cluster_command', {
                serverIds: targetIds,
                command: `Broadcast ${broadcastMsg.trim()}`,
            });
            toast.success(`Broadcast sent to ${targetIds.length} server(s).`);
            logActivity('info', `Broadcast sent: "${broadcastMsg.trim()}"`);
            setBroadcastMsg('');
            setShowBroadcastModal(false);
        } catch (err) {
            toast.error(String(err));
        }
    };

    const handleCreateClusterSubmit = async () => {
        if (!newClusterName.trim()) {
            toast.error('Cluster name is required.');
            return;
        }
        try {
            if (isAse) {
                await createAseCluster(
                    newClusterName.trim(),
                    newClusterServers,
                    newClusterPath.trim() || undefined
                );
            } else {
                await createCluster(
                    newClusterName.trim(),
                    newClusterServers,
                    newClusterPath.trim() || undefined,
                    newClusterIdStr.trim() || undefined,
                    true
                );
            }
            toast.success('Cluster created.');
            setShowCreateModal(false);
            setNewClusterName('');
            setNewClusterPath('');
            setNewClusterIdStr('');
            setNewClusterServers([]);
            setDiscoveredFolders([]);
            onRefreshClusters();
        } catch (err) {
            toast.error(String(err));
        }
    };

    const handleDeleteClusterConfirm = async () => {
        if (!selectedCluster) return;
        try {
            if (isAse) await deleteAseCluster(selectedCluster.id);
            else await deleteCluster(selectedCluster.id);
            toast.success('Cluster deleted.');
            setShowDeleteConfirm(false);
            clearSelection();
            onRefreshClusters();
        } catch (err) {
            toast.error(String(err));
        }
    };

    const handleAddServer = async (serverId: number) => {
        if (!selectedCluster) return;
        try {
            if (isAse) await addServerToAseCluster(selectedCluster.id, serverId);
            else await addServerToCluster(selectedCluster.id, serverId);
            toast.success('Server linked to cluster.');
            setShowAddServerModal(false);
            onRefreshClusters();
            onRefreshServers();
        } catch (err) {
            toast.error(String(err));
        }
    };

    const handleRemoveServer = async (serverId: number) => {
        if (!selectedCluster) return;
        try {
            if (isAse) await removeServerFromAseCluster(selectedCluster.id, serverId);
            else await removeServerFromCluster(selectedCluster.id, serverId);
            toast.success('Server removed from cluster.');
            clearSelection();
            onRefreshClusters();
            onRefreshServers();
        } catch (err) {
            toast.error(String(err));
        }
    };

    const handleBrowseClusterDir = async () => {
        if (!selectedCluster) return;
        const picked = await selectFolder('Select Shared Cluster Directory');
        if (!picked) return;
        try {
            if (isAse) await updateAseCluster(selectedCluster.id, undefined, picked);
            else await updateCluster(selectedCluster.id, undefined, picked, undefined, false);
            toast.success('Cluster directory updated.');
            onRefreshClusters();
        } catch (err) {
            toast.error(String(err));
        }
    };

    const handleToggleAseCrossChat = async () => {
        if (!selectedCluster || !isAse) return;
        const next = !crossChatStatus[selectedCluster.id];
        try {
            await toggleAseClusterCrossChat(selectedCluster.id, next);
            setCrossChatStatus((p) => ({ ...p, [selectedCluster.id]: next }));
            toast.success(`Cross-chat ${next ? 'enabled' : 'disabled'}.`);
        } catch (err) {
            toast.error(String(err));
        }
    };

    const clusterDirFlag = selectedCluster?.clusterPath
        ? `-ClusterDirOverride="${selectedCluster.clusterPath}"`
        : '-ClusterDirOverride="(not configured)"';

    const workspaceContent = (
        <div
            className={cn(
                'flex flex-col min-h-0 overflow-hidden bg-[var(--bg-primary)]',
                isFullscreen
                    ? 'fixed inset-0 z-[99990]'
                    : 'flex-1 h-full rounded-xl border border-[var(--border)]'
            )}
        >
            {/* Top Management Toolbar */}
            <ClusterToolbar
                engine={engine}
                clusters={clusters}
                selectedCluster={selectedCluster}
                onlineCount={onlineCount}
                offlineCount={offlineCount}
                totalPlayers={totalPlayers}
                nodeCount={nodes.length}
                isFullscreen={isFullscreen}
                busyAction={busyAction}
                onSelectCluster={(id) => {
                    setSelectedClusterId(id);
                    clearSelection();
                }}
                onCreateCluster={() => setShowCreateModal(true)}
                onEditCluster={() => setShowEditModal(true)}
                onDeleteCluster={() => setShowDeleteConfirm(true)}
                onAddExistingServer={() => setShowAddServerModal(true)}
                onCreateNewServer={() => useInstallStore.getState().setDraftOpen(true)}
                onStartAll={() => openBulkPreview('start_all')}
                onStopAll={() => openBulkPreview('stop_all')}
                onRestartAll={() => openBulkPreview('restart_all')}
                onUpdateAll={() => openBulkPreview('update_all')}
                onBackupAll={() => setShowBackupDialog(true)}
                onRollingRestart={() => setShowRollingModal(true)}
                onBroadcast={() => setShowBroadcastModal(true)}
                onSyncSettings={() => setShowSyncWizard(true)}
                onValidateCluster={runHealthDoctor}
                onAutoArrange={autoArrange}
                onToggleFullscreen={() => setIsFullscreen((f) => !f)}
                onOpenGuide={() => setShowGuideModal(true)}
                onOpenCrossChat={
                    isAse ? handleToggleAseCrossChat : () => setShowCrossChatModal(true)
                }
                crossChatEnabled={selectedCluster ? crossChatStatus[selectedCluster.id] : false}
            />

            {/* Main Split: Topology Canvas + Single Right-Side Inspector */}
            <div className="flex-1 min-h-0 flex relative overflow-hidden">
                {isLoadingClusters && clusters.length === 0 ? (
                    <div className="flex-1 flex items-center justify-center">
                        <Loader2 className={cn('w-7 h-7 animate-spin', theme.accentText)} />
                    </div>
                ) : !selectedCluster ? (
                    <div className="flex-1 flex flex-col items-center justify-center gap-3 p-8 text-center">
                        <Network className="w-12 h-12 text-[var(--text-muted)]" strokeWidth={1.3} />
                        <div>
                            <h3 className="text-base font-semibold text-[var(--text-primary)]">
                                No {engine} clusters yet
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)] mt-1">
                                Create a cluster to visualize map topology, health checks, backups, and rolling restarts.
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={() => setShowCreateModal(true)}
                            className={cn('inline-flex items-center gap-1.5 h-9 px-4 rounded-lg text-xs font-medium cursor-pointer', theme.primaryButton)}
                        >
                            <Plus className="w-4 h-4" />
                            <span>Create Cluster</span>
                        </button>
                    </div>
                ) : (
                    <>
                        <ClusterCanvas
                            clusterName={selectedCluster.name}
                            clusterIdLabel={
                                selectedCluster.clusterIdString ||
                                selectedCluster.name.replace(/\s+/g, '_')
                            }
                            nodes={nodes}
                            positions={positions}
                            healthTone={healthTone}
                            healthLabel={healthLabel}
                            onlineCount={onlineCount}
                            offlineCount={offlineCount}
                            warningCount={warningCount}
                            totalPlayers={totalPlayers}
                            maxCapacity={maxCapacity}
                            viewMode={viewMode}
                            onViewModeChange={setViewMode}
                            zoom={zoom}
                            panX={panX}
                            panY={panY}
                            locked={locked}
                            selection={selection}
                            hoveredServerId={hoveredServerId}
                            onHoverChange={setHoveredServerId}
                            onSelectServer={selectServer}
                            onSelectHub={selectHub}
                            onClearSelection={clearSelection}
                            onMoveNode={updateNodePosition}
                            onPanChange={(x, y) => {
                                setPanX(x);
                                setPanY(y);
                            }}
                            onWheelZoom={zoomAtCursor}
                            onZoomIn={zoomIn}
                            onZoomOut={zoomOut}
                            onResetZoom={resetZoom}
                            onFit={() => fitToScreen(positions, nodeServerIds, canvasDims.width, canvasDims.height)}
                            onAutoArrange={autoArrange}
                            onResetLayout={resetLayout}
                            onToggleLock={toggleLock}
                            onDimensionsChange={handleDimensionsChange}
                            onAddServerClick={() => setShowAddServerModal(true)}
                            onStartServer={handleSingleStart}
                            onStopServer={handleSingleStop}
                        />

                        <ClusterInspector
                            engine={engine}
                            cluster={selectedCluster}
                            nodes={nodes}
                            selection={selection}
                            healthTone={healthTone}
                            healthLabel={healthLabel}
                            totalPlayers={totalPlayers}
                            maxCapacity={maxCapacity}
                            activities={activities}
                            rollingJob={rollingJob}
                            onClearActivities={clearActivities}
                            onClose={clearSelection}
                            onStartServer={handleSingleStart}
                            onStopServer={handleSingleStop}
                            onRestartServer={handleSingleRestart}
                            onUpdateServer={handleSingleUpdate}
                            onBackupServer={handleSingleBackup}
                            onRemoveFromCluster={handleRemoveServer}
                            onNavigate={(path, st) => navigate(path, { state: st })}
                            onUploadThumbnail={saveThumbnail}
                            onRemoveThumbnail={removeThumbnail}
                            onOpenHealth={runHealthDoctor}
                            onOpenSync={() => setShowSyncWizard(true)}
                            onOpenBackup={() => setShowBackupDialog(true)}
                            onOpenRollingRestart={() => setShowRollingModal(true)}
                            onOpenCrossChat={
                                isAse ? handleToggleAseCrossChat : () => setShowCrossChatModal(true)
                            }
                            onOpenDiscordBridge={() => setShowDiscordModal(true)}
                            onControlRolling={async (action) => {
                                if (!selectedCluster) return;
                                const next = await invoke('control_cluster_rolling_restart', {
                                    clusterId: selectedCluster.id,
                                    isAse,
                                    action,
                                });
                                setRollingJob(next as typeof rollingJob);
                            }}
                        />
                    </>
                )}
            </div>

            {/* Bottom Cluster Directory Bar matching reference */}
            {selectedCluster && (
                <div className="shrink-0 flex flex-wrap items-center gap-2.5 px-4 py-2.5 border-t border-[var(--border)] bg-[var(--surface)] text-xs">
                    <div className="flex items-center gap-2 text-[var(--text-secondary)] shrink-0 font-medium">
                        <Folder className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.6} />
                        <span>Cluster directory</span>
                    </div>
                    <span className="hidden sm:block w-px h-4 bg-[var(--border)]" />
                    <div className="flex-1 min-w-[200px] flex items-center gap-2 h-8 px-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)]">
                        <code className="flex-1 truncate font-mono text-[11.5px] text-emerald-500 dark:text-[#4cc38a]" title={clusterDirFlag}>
                            {clusterDirFlag}
                        </code>
                        <button
                            type="button"
                            onClick={() => handleCopy(clusterDirFlag, 'dir', 'Cluster flag')}
                            className="p-1 rounded hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                            title="Copy -ClusterDirOverride flag"
                        >
                            {copiedKey === 'dir' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                    </div>
                    <button
                        type="button"
                        onClick={handleBrowseClusterDir}
                        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border-hover)] text-[var(--text-primary)] font-medium cursor-pointer shrink-0"
                    >
                        <FolderOpen className="w-3.5 h-3.5" strokeWidth={1.6} />
                        <span>Browse</span>
                    </button>
                </div>
            )}
        </div>
    );

    return (
        <>
            {isFullscreen ? createPortal(workspaceContent, document.body) : workspaceContent}

            {/* Create Cluster Modal */}
            {showCreateModal &&
                createPortal(
                    <div className="fixed inset-0 z-[99999] bg-black/65 flex items-center justify-center p-4" onClick={() => setShowCreateModal(false)}>
                        <div className="w-full max-w-2xl rounded-2xl bg-[var(--surface)] border border-[var(--border-hover)] p-5 space-y-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
                                <h3 className="text-sm font-semibold text-[var(--text-primary)]">Create {engine} Cluster</h3>
                                <button type="button" onClick={() => setShowCreateModal(false)} className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"><X className="w-4 h-4" /></button>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                                <label className="space-y-1 block">
                                    <span className="text-[var(--text-secondary)]">Cluster Name</span>
                                    <input type="text" value={newClusterName} onChange={(e) => setNewClusterName(e.target.value)} className="w-full h-9 px-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-primary)]" placeholder="The Enclosure" />
                                </label>
                                {!isAse && (
                                    <label className="space-y-1 block">
                                        <span className="text-[var(--text-secondary)]">Cluster ID (optional — auto-generated unique)</span>
                                        <div className="flex gap-1.5">
                                            <input type="text" value={newClusterIdStr} onChange={(e) => setNewClusterIdStr(e.target.value)} className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] font-mono text-[var(--text-primary)]" placeholder="Auto unique (e.g. Enclosure_a4f9c21e)" />
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    const base = (newClusterName.trim() || 'ARKCluster').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'ARKCluster';
                                                    const buf = new Uint32Array(1);
                                                    crypto.getRandomValues(buf);
                                                    setNewClusterIdStr(`${base}_${buf[0].toString(16).padStart(8, '0')}`);
                                                }}
                                                className="h-9 px-2.5 rounded-lg bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] border border-[var(--border)] text-sky-400 text-[11px] font-medium cursor-pointer whitespace-nowrap"
                                                title="Generate a unique Cluster ID so unrelated public servers cannot appear in Obelisk travel lists"
                                            >
                                                Unique ID
                                            </button>
                                        </div>
                                    </label>
                                )}
                            </div>
                            <div className="space-y-1.5 text-xs">
                                <div className="flex items-center justify-between">
                                    <span className="text-[var(--text-secondary)]">Shared Cluster Directory (optional)</span>
                                    {!isAse && (
                                        <button
                                            type="button"
                                            onClick={async () => {
                                                setIsScanning(true);
                                                try {
                                                    const found = await scanExistingClusters();
                                                    setDiscoveredFolders(found);
                                                } finally {
                                                    setIsScanning(false);
                                                }
                                            }}
                                            className={cn('inline-flex items-center gap-1 cursor-pointer', theme.accentText)}
                                        >
                                            {isScanning ? <Loader2 className="w-3 h-3 animate-spin" /> : <Search className="w-3 h-3" />}
                                            <span>Auto-Detect</span>
                                        </button>
                                    )}
                                </div>
                                <div className="flex gap-2">
                                    <input type="text" value={newClusterPath} onChange={(e) => setNewClusterPath(e.target.value)} className="flex-1 h-9 px-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] font-mono text-[var(--text-primary)]" placeholder="D:\ARK Servers\Cluster Data" />
                                    <button type="button" onClick={async () => { const p = await selectFolder('Select cluster folder'); if (p) setNewClusterPath(p); }} className="h-9 px-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-primary)] cursor-pointer">Browse</button>
                                </div>
                                {discoveredFolders.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5 pt-1">
                                        {discoveredFolders.map((f) => (
                                            <button key={f.path} type="button" onClick={() => { setNewClusterName(f.name); setNewClusterPath(f.path); }} className="px-2 py-1 rounded bg-[var(--bg-deep)] border border-[var(--border)] text-[11px] font-mono text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer">{f.name}</button>
                                        ))}
                                    </div>
                                )}
                            </div>
                            <div className="space-y-1.5 text-xs">
                                <span className="text-[var(--text-secondary)] block">Link Servers</span>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto custom-scrollbar">
                                    {servers.map((srv) => {
                                        const active = newClusterServers.includes(srv.id);
                                        return (
                                            <button key={srv.id} type="button" onClick={() => setNewClusterServers((p) => active ? p.filter((x) => x !== srv.id) : [...p, srv.id])} className={cn('px-3 py-2 rounded-lg border text-left truncate cursor-pointer', active ? theme.activeRow : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)]')}>
                                                {srv.name}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border)]">
                                <button type="button" onClick={() => setShowCreateModal(false)} className="h-8 px-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-xs text-[var(--text-secondary)] cursor-pointer">Cancel</button>
                                <button type="button" onClick={handleCreateClusterSubmit} className={cn('h-8 px-4 rounded-lg text-xs font-medium cursor-pointer', theme.primaryButton)}>Create Cluster</button>
                            </div>
                        </div>
                    </div>,
                    document.body
                )}

            {/* Add Existing Server Modal */}
            {showAddServerModal && selectedCluster &&
                createPortal(
                    <div className="fixed inset-0 z-[99999] bg-black/65 flex items-center justify-center p-4" onClick={() => setShowAddServerModal(false)}>
                        <div className="w-full max-w-md rounded-2xl bg-[var(--surface)] border border-[var(--border-hover)] p-5 space-y-3 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-between">
                                <h3 className="text-sm font-semibold text-[var(--text-primary)]">Add Existing Server</h3>
                                <button type="button" onClick={() => setShowAddServerModal(false)} className="p-1 text-[var(--text-muted)] cursor-pointer"><X className="w-4 h-4" /></button>
                            </div>
                            {availableServers.length === 0 ? (
                                <p className="text-xs text-[var(--text-muted)] py-4 text-center">All servers are already linked to this cluster.</p>
                            ) : (
                                <div className="space-y-1.5 max-h-64 overflow-y-auto custom-scrollbar">
                                    {availableServers.map((s) => (
                                        <button key={s.id} type="button" onClick={() => handleAddServer(s.id)} className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-xs text-[var(--text-primary)] cursor-pointer">
                                            <span className="truncate">{s.name}</span>
                                            <span className={theme.accentText}>+ Link</span>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>,
                    document.body
                )}

            {/* Bulk Operation Preview Confirmation Modal */}
            {bulkConfirm && selectedCluster &&
                createPortal(
                    <div className="fixed inset-0 z-[99999] bg-black/65 flex items-center justify-center p-4" onClick={() => setBulkConfirm(null)}>
                        <div className="w-full max-w-md rounded-2xl bg-[var(--surface)] border border-[var(--border-hover)] p-5 space-y-3 shadow-2xl text-xs" onClick={(e) => e.stopPropagation()}>
                            <h3 className="text-sm font-semibold text-[var(--text-primary)]">{bulkConfirm.title}</h3>
                            <div className="rounded-lg p-3 bg-[var(--bg-deep)] border border-[var(--border)] space-y-1 font-mono text-[11px] text-[var(--text-secondary)]">
                                <div>Cluster: {selectedCluster.name}</div>
                                <div>Affected servers: {bulkConfirm.affected.length}</div>
                                <div>Running: {bulkConfirm.running.length} · Offline: {bulkConfirm.offline.length}</div>
                            </div>
                            {bulkConfirm.warning && (
                                <div className="p-2.5 rounded-lg bg-amber-500/12 border border-amber-500/30 text-amber-300">{bulkConfirm.warning}</div>
                            )}
                            <div className="flex justify-end gap-2 pt-1">
                                <button type="button" onClick={() => setBulkConfirm(null)} className="h-8 px-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-secondary)] cursor-pointer">Cancel</button>
                                <button type="button" onClick={executeBulkConfirmed} disabled={bulkConfirm.affected.length === 0} className="h-8 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold cursor-pointer disabled:opacity-45">Confirm</button>
                            </div>
                        </div>
                    </div>,
                    document.body
                )}

            {/* Broadcast Modal */}
            {showBroadcastModal &&
                createPortal(
                    <div className="fixed inset-0 z-[99999] bg-black/65 flex items-center justify-center p-4" onClick={() => setShowBroadcastModal(false)}>
                        <div className="w-full max-w-md rounded-2xl bg-[var(--surface)] border border-[var(--border-hover)] p-5 space-y-3 shadow-2xl text-xs" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center gap-2 font-semibold text-sm text-[var(--text-primary)]">
                                <Megaphone className="w-4 h-4 text-sky-400" />
                                <span>Broadcast to Active Cluster Servers</span>
                            </div>
                            <textarea value={broadcastMsg} onChange={(e) => setBroadcastMsg(e.target.value)} rows={3} placeholder="Server maintenance starts in 10 minutes..." className="w-full p-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-primary)] focus:outline-none focus:border-sky-500/50" />
                            <div className="flex justify-end gap-2">
                                <button type="button" onClick={() => setShowBroadcastModal(false)} className="h-8 px-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-secondary)] cursor-pointer">Cancel</button>
                                <button type="button" onClick={handleBroadcastSend} className={cn('h-8 px-4 rounded-lg font-medium cursor-pointer', theme.primaryButton)}>Send</button>
                            </div>
                        </div>
                    </div>,
                    document.body
                )}

            {/* Discord Bridge Modal */}
            {showDiscordModal && selectedCluster &&
                createPortal(
                    <div className="fixed inset-0 z-[99999] bg-black/65 flex items-center justify-center p-4" onClick={() => setShowDiscordModal(false)}>
                        <div className="w-full max-w-3xl max-h-[86vh] overflow-y-auto rounded-2xl bg-[var(--surface)] border border-[var(--border-hover)] p-5 space-y-3 shadow-2xl custom-scrollbar" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
                                <h3 className="text-sm font-semibold text-[var(--text-primary)]">Discord Bridge — {selectedCluster.name}</h3>
                                <button type="button" onClick={() => setShowDiscordModal(false)} className="p-1 text-[var(--text-muted)] cursor-pointer"><X className="w-4 h-4" /></button>
                            </div>
                            {isAse ? (
                                <ASEDiscordBridgeSettings clusterId={selectedCluster.id} clusterName={selectedCluster.name} />
                            ) : (
                                <DiscordBridgeSettings clusterId={selectedCluster.id} clusterName={selectedCluster.name} />
                            )}
                        </div>
                    </div>,
                    document.body
                )}

            {/* Cross-Computer Guide Modal */}
            {showGuideModal &&
                createPortal(
                    <div className="fixed inset-0 z-[99999] bg-black/65 flex items-center justify-center p-4" onClick={() => setShowGuideModal(false)}>
                        <div className="w-full max-w-2xl rounded-2xl bg-[var(--surface)] border border-[var(--border-hover)] p-5 space-y-4 shadow-2xl text-xs" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
                                <div className="flex items-center gap-2 font-semibold text-sm text-[var(--text-primary)]">
                                    <Globe className={cn('w-4 h-4', theme.accentText)} />
                                    <span>Cross-Computer Cluster Setup Guide</span>
                                </div>
                                <button type="button" onClick={() => setShowGuideModal(false)} className="p-1 text-[var(--text-muted)] cursor-pointer"><X className="w-4 h-4" /></button>
                            </div>
                            <ol className="space-y-2.5 text-[var(--text-secondary)] list-decimal pl-5 leading-relaxed">
                                <li>Share a writable folder over LAN SMB (e.g., <code className="font-mono text-emerald-400">\\192.168.1.100\ARKClusterData</code>).</li>
                                <li>Use the exact same <code className="font-mono text-sky-400">-clusterid=YourSharedID</code> on every machine.</li>
                                <li>Point each machine&apos;s cluster directory to the shared folder and ensure unique Game/Query/RCON ports per machine.</li>
                                <li>Run <strong>Health Doctor</strong> after linking to verify permissions, INI overrides, transfer flags, and mods.</li>
                            </ol>
                            <div className="flex justify-end">
                                <button type="button" onClick={() => setShowGuideModal(false)} className={cn('h-8 px-4 rounded-lg text-xs font-medium cursor-pointer', theme.primaryButton)}>Got it</button>
                            </div>
                        </div>
                    </div>,
                    document.body
                )}

            {/* Existing Edit / Delete / Cross-Chat Dialogs */}
            {showEditModal && selectedCluster && (
                isAse ? (
                    <ASEEditClusterDialog
                        isOpen={true}
                        cluster={selectedCluster}
                        servers={servers}
                        onClose={() => setShowEditModal(false)}
                        onSaved={() => { onRefreshClusters(); onRefreshServers(); }}
                    />
                ) : (
                    <EditClusterDialog
                        isOpen={true}
                        cluster={selectedCluster}
                        servers={servers}
                        onClose={() => setShowEditModal(false)}
                        onSaved={() => { onRefreshClusters(); onRefreshServers(); }}
                    />
                )
            )}

            <ConfirmDialog
                isOpen={showDeleteConfirm}
                onClose={() => setShowDeleteConfirm(false)}
                onConfirm={handleDeleteClusterConfirm}
                title="Delete Cluster"
                message={`Remove cluster "${selectedCluster?.name ?? ''}"? Server files and worlds will not be deleted.`}
                confirmText="Delete"
                variant="danger"
            />

            {showCrossChatModal && selectedCluster && !isAse && (
                <CrossChatConfigDialog
                    isOpen={true}
                    cluster={selectedCluster}
                    onClose={() => setShowCrossChatModal(false)}
                    onSaved={(enabled) => setCrossChatStatus((p) => ({ ...p, [selectedCluster.id]: enabled }))}
                />
            )}

            {/* New Specialized Modals */}
            <ClusterHealthPanel
                isOpen={showHealthModal}
                report={healthReport}
                isLoading={healthLoading}
                fixingId={fixingId}
                onClose={() => setShowHealthModal(false)}
                onRerun={runHealthDoctor}
                onApplyFix={handleApplyHealthFix}
                onOpenSettings={(route, serverId) => navigate(route, { state: serverId ? { serverId } : undefined })}
            />

            {selectedCluster && (
                <>
                    <ClusterSyncWizard
                        isOpen={showSyncWizard}
                        clusterId={selectedCluster.id}
                        isAse={isAse}
                        nodes={nodes}
                        onClose={() => setShowSyncWizard(false)}
                        onApplied={() => { refreshMetrics(); onRefreshServers(); }}
                    />
                    <ClusterBackupDialog
                        isOpen={showBackupDialog}
                        clusterId={selectedCluster.id}
                        clusterName={selectedCluster.name}
                        isAse={isAse}
                        nodes={nodes}
                        onClose={() => setShowBackupDialog(false)}
                        onDone={(msg) => logActivity('success', msg)}
                    />
                    <RollingRestartDialog
                        isOpen={showRollingModal}
                        clusterId={selectedCluster.id}
                        isAse={isAse}
                        nodes={nodes}
                        activeJob={rollingJob}
                        onClose={() => setShowRollingModal(false)}
                        onJobUpdate={setRollingJob}
                    />
                </>
            )}
        </>
    );
}
