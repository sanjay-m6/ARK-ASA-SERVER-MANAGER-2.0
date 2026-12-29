import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Server, Zap, Copy, Puzzle, MapPin, Gamepad2,
  Play, Square, RotateCw, FileEdit, Edit2, Check, X,
  Folder, FolderOpen, FolderInput, Heart, Bookmark, Search,
  GitBranch, AlertTriangle, RefreshCw, Timer, CheckCheck, ArrowRight
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useServerStore } from '../stores/serverStore';
import { useUIStore } from '../stores/uiStore';
import { useInstallStore } from '../stores/installStore';
import { useServerOrganizationStore } from '../stores/serverOrganizationStore';
import { updateServerCustomization as apiUpdateServerCustomization } from '../utils/serverOrganization';
import { cn } from '../utils/helpers';
import { getAllServers, getSystemInfo, startServer, restartServer, cloneServer, transferSettings, extractSaveData, openInExplorer, moveServer } from '../utils/tauri';
import { useTauriEvent } from '../hooks/useTauriEvent';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import PerformanceMonitor from '../components/performance/PerformanceMonitor';
import CloneOptionsModal from '../components/server/CloneOptionsModal';
import MoveServerDialog from '../components/server/MoveServerDialog';
import SponsorBanner from '../components/ui/SponsorBanner';
import ServerOrganizationBar from '../components/server/ServerOrganizationBar';
import { stopManagedServer } from '../stores/timedShutdownStore';
import { TimedShutdownModal } from '../components/server/TimedShutdownModal';
import { ServerTimedShutdownBanner } from '../components/server/ServerTimedShutdownBanner';
import StatTile from '../components/ui/StatTile';
import FilterTabs from '../components/ui/FilterTabs';
import StatusBadge from '../components/ui/StatusBadge';
import { resolveEffectiveServerStatus } from '../utils/serverStatus';
import { getEngineTheme } from '../utils/gameTheme';
import { Server as ServerType } from '../types';

export default function Dashboard() {
  const { servers, setServers, operationStates, updateServerStatus, refreshServers, serverVersions, fetchLatestPublicVersion, fetchAllServerVersions, isServerOutdated } = useServerStore();
  const { systemInfo, setSystemInfo } = useUIStore();
  const [performanceHistory, setPerformanceHistory] = useState<any[]>([]);
  const { setDraftOpen } = useInstallStore();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const engineTokens = getEngineTheme('ASA');

  const [snapshot, setSnapshot] = useState<any>(null);
  const [selectedFolderId, setSelectedFolderId] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const [startupConfig, setStartupConfig] = useState<any>({
    globalAutoStartEnabled: false,
    globalBootDelay: 0,
    startMinimizedToTray: false,
    silentHeadlessStartup: false,
    windowsStartupShortcut: false,
    loopPreventionMaxCrashes: 3,
    loopPreventionTimeWindowMins: 15,
  });
  const [isSavingStartup, setIsSavingStartup] = useState(false);

  const fetchOrgSnapshot = async () => {
    try {
      const snap = await import('../utils/serverOrganization').then(m => m.getOrganizationSnapshot());
      setSnapshot(snap);
    } catch (e) {
      console.error('Failed to load organization snapshot:', e);
    }
  };

  useEffect(() => {
    fetchOrgSnapshot();
  }, [servers]);

  const fetchStartupConfig = async () => {
    try {
      const cfg = await invoke<any>('get_auto_start_config');
      setStartupConfig(cfg);
    } catch (e) {
      console.error('Failed to load auto start config:', e);
    }
  };

  useEffect(() => {
    fetchStartupConfig();
  }, []);

  const handleToggleStartupSetting = async (key: string, value: boolean) => {
    const updatedConfig = { ...startupConfig, [key]: value };

    let isAdmin = false;
    try {
      isAdmin = await invoke<boolean>('check_is_admin');
    } catch (e) {
      console.error('Failed to check admin status:', e);
    }

    if (key === 'windowsStartupShortcut') {
      updatedConfig.silentHeadlessStartup = value ? isAdmin : false;
    }

    if (key === 'silentHeadlessStartup' && value === true && !isAdmin) {
      toast.error(t('settings.startup.adminRequired', 'Administrator privileges are required to enable Bypass UAC via Task Scheduler'));
      return;
    }

    setStartupConfig(updatedConfig);
    setIsSavingStartup(true);

    try {
      await invoke('set_auto_start_config', { config: updatedConfig });

      if (updatedConfig.windowsStartupShortcut) {
        if (updatedConfig.silentHeadlessStartup) {
          await invoke('set_startup_shortcut', { enabled: false, minimized: false });
          await invoke('set_startup_task_scheduler', { enabled: true });
        } else {
          await invoke('set_startup_shortcut', { enabled: true, minimized: updatedConfig.startMinimizedToTray });
          await invoke('set_startup_task_scheduler', { enabled: false });
        }
      } else {
        await invoke('set_startup_shortcut', { enabled: false, minimized: false });
        await invoke('set_startup_task_scheduler', { enabled: false });
      }
      toast.success(t('settings.saved', 'Startup settings updated'));
    } catch (error) {
      console.error('Failed to save startup settings:', error);
      toast.error(t('settings.saveFailed', 'Failed to update OS startup configuration'));
      fetchStartupConfig();
    } finally {
      setIsSavingStartup(false);
    }
  };

  const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'stopped' | 'outdated'>('all');
  const [copiedServerId, setCopiedServerId] = useState<number | null>(null);

  const filteredServers = servers.filter(server => {
    const isArchived = snapshot?.servers?.find((s: any) => s.id === server.id)?.archiveInfo;
    if (isArchived) return false;

    if (statusFilter === 'online') {
      if (server.status !== 'online' && server.status !== 'running') return false;
    } else if (statusFilter === 'stopped') {
      if (server.status !== 'stopped' && server.status !== 'crashed') return false;
    } else if (statusFilter === 'outdated') {
      if (!isServerOutdated(server.id)) return false;
    }

    const cust = snapshot?.servers?.find((s: any) => s.id === server.id)?.customization;
    const displayName = cust?.displayName || server.name;
    const searchLower = searchQuery.toLowerCase().trim();
    if (searchLower) {
      const matchesSearch = displayName.toLowerCase().includes(searchLower) ||
        server.name.toLowerCase().includes(searchLower) ||
        (server.config.mapName || '').toLowerCase().includes(searchLower) ||
        (server.config.sessionName || '').toLowerCase().includes(searchLower) ||
        String(server.ports.gamePort).includes(searchLower) ||
        String(server.ports.queryPort).includes(searchLower);
      if (!matchesSearch) return false;
    }

    if (selectedFolderId !== null) {
      const serverFolderIds = snapshot?.servers?.find((s: any) => s.id === server.id)?.folderIds || [];
      if (!serverFolderIds.includes(selectedFolderId)) return false;
    }

    return true;
  });

  const { customizations, updateServerCustomization } = useServerOrganizationStore();
  const [editingServerId, setEditingServerId] = useState<number | null>(null);
  const [editServerName, setEditServerName] = useState('');
  const [moveModalServer, setMoveModalServer] = useState<ServerType | null>(null);

  const handleOpenMoveModal = (server: ServerType, e: React.MouseEvent) => {
    e.stopPropagation();
    if (server.status !== 'stopped' && server.status !== 'crashed') {
      toast.error(t('serverManager.move.mustBeStopped', 'Server must be stopped before moving or renaming folder'));
      return;
    }
    setMoveModalServer(server);
  };

  const handleBrowseMoveFolder = async (): Promise<string | null> => {
    try {
      const selectedPath = await open({
        directory: true,
        multiple: false,
        title: t('serverManager.move.selectFolder', 'Select base directory'),
      });
      if (selectedPath && !Array.isArray(selectedPath)) {
        return selectedPath as string;
      }
    } catch (err) {
      console.error('Failed to browse folder:', err);
    }
    return null;
  };

  const handleConfirmMoveModal = async (destinationPath?: string) => {
    if (!moveModalServer || !destinationPath) return;
    const toastId = `dashboard-move-${moveModalServer.id}`;
    try {
      toast.loading(t('serverManager.move.started', 'Moving server folder'), { id: toastId });
      await moveServer(moveModalServer.id, destinationPath, false);
      toast.success(t('serverManager.move.success', 'Server folder updated'), { id: toastId });
      refreshServers();
    } catch (err) {
      console.error('Failed to move server folder:', err);
      toast.error(String(err) || t('serverManager.move.failed', 'Failed to move server'), { id: toastId });
      refreshServers();
    }
  };

  const handleRenameStart = (server: ServerType, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingServerId(server.id);
    const custom = customizations.get(server.id);
    setEditServerName(custom?.displayName || server.name);
  };

  const handleRenameSave = async (server: ServerType) => {
    if (editingServerId === server.id) {
      const newName = editServerName.trim();
      if (!newName) {
        toast.error(t('serverManager.errors.emptyName', 'Profile name cannot be empty'));
        setEditingServerId(null);
        return;
      }

      try {
        const custom = customizations.get(server.id) || {
          serverId: server.id,
          isPinned: false,
          pinOrder: 0,
          isMinimized: false,
          tags: [],
          favorite: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        const updatedCustom = { ...custom, displayName: newName };
        await apiUpdateServerCustomization(updatedCustom);
        updateServerCustomization(updatedCustom);
        fetchOrgSnapshot();

        toast.success(t('serverManager.toast.nameUpdated', { name: newName, defaultValue: `Profile renamed to "${newName}"` }));
      } catch (err) {
        console.error('Failed to rename server profile:', err);
        toast.error(t('serverManager.renameFailed', 'Failed to update profile name'));
      } finally {
        setEditingServerId(null);
      }
    }
  };

  const handleRenameKeyDown = (e: React.KeyboardEvent, server: ServerType) => {
    if (e.key === 'Enter') {
      handleRenameSave(server);
    } else if (e.key === 'Escape') {
      setEditingServerId(null);
    }
  };

  const handleCopyIp = (serverId: number, serverIp: string | undefined, port: number) => {
    const ip = serverIp || '127.0.0.1';
    const address = `${ip}:${port}`;
    navigator.clipboard.writeText(address);
    setCopiedServerId(serverId);
    setTimeout(() => {
      setCopiedServerId(prev => (prev === serverId ? null : prev));
    }, 2000);
    toast.success(t('dashboard.copiedToClipboard', { address, defaultValue: `Copied ${address} to clipboard` }), { id: `copy-ip-${serverId}` });
  };

  const handleStartServer = async (serverId: number) => {
    try {
      updateServerStatus(serverId, 'starting');
      await startServer(serverId);
      toast.success(t('dashboard.serverStarted'));
    } catch (error) {
      updateServerStatus(serverId, 'stopped');
      toast.error(t('dashboard.failed', { error: String(error) }));
    }
  };

  const handleStopServer = (id: number) => stopManagedServer(id, 'ASA');

  const handleRestartServer = async (serverId: number, wipeDinos?: boolean) => {
    try {
      updateServerStatus(serverId, 'starting');
      await restartServer(serverId, wipeDinos);
      toast.success(wipeDinos ? t('dashboard.serverRestartedWipeDinos', 'Server restart initiated with wild dino wipe') : t('dashboard.serverRestarted', 'Server restarted'));
    } catch (error) {
      toast.error(t('dashboard.failed', { error }));
    }
  };

  const [cloneModalServer, setCloneModalServer] = useState<ServerType | null>(null);
  const [timedShutdownServer, setTimedShutdownServer] = useState<ServerType | null>(null);

  const openCloneModal = (server: ServerType) => {
    setCloneModalServer(server);
  };

  const handleCloneServer = async () => {
    if (!cloneModalServer) return;
    try {
      const newServer = await cloneServer(cloneModalServer.id);
      setServers([...servers, newServer]);
      toast.success(t('dashboard.serverCloned', { name: newServer.name }));
    } catch (error) {
      toast.error(t('dashboard.failedClone', { error }));
    }
  };

  const handleTransferSettings = async (targetServerId: number) => {
    if (!cloneModalServer) return;
    try {
      await transferSettings(cloneModalServer.id, targetServerId);
      toast.success(t('dashboard.settingsTransferred'));
    } catch (error) {
      toast.error(t('dashboard.failedTransfer', { error }));
    }
  };

  const handleExtractData = async (targetServerId: number) => {
    if (!cloneModalServer) return;
    try {
      await extractSaveData(cloneModalServer.id, targetServerId);
      toast.success(t('dashboard.saveDataExtracted'));
    } catch (error) {
      toast.error(t('dashboard.failedExtract', { error }));
    }
  };

  const serverIdsKey = servers.map(s => s.id).sort((a, b) => a - b).join(',');

  useEffect(() => {
    fetchLatestPublicVersion();
    if (serverIdsKey.length > 0) {
      fetchAllServerVersions();
    }
  }, [serverIdsKey, fetchLatestPublicVersion, fetchAllServerVersions]);

  useEffect(() => {
    getAllServers().then(setServers).catch(console.error);

    const fetchSystemInfo = async () => {
      try {
        const info = await getSystemInfo();
        setSystemInfo(info);

        let totalPlayers = 0;
        try {
          const counts = await invoke<Record<string, number>>('get_player_counts');
          totalPlayers = Object.entries(counts)
            .filter(([id]) => Number(id) > 0)
            .reduce((sum, [, count]) => sum + count, 0);
        } catch (e) {
          console.error('Failed to fetch player counts', e);
        }

        setPerformanceHistory(prev => {
          const now = new Date();
          const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;

          const newPoint = {
            time: timeStr,
            cpu: Math.round(info.cpuUsage * 10) / 10,
            memory: info.ramTotal > 0 ? Math.round((info.ramUsage / info.ramTotal) * 1000) / 10 : 0,
            players: totalPlayers
          };

          const newHistory = [...prev, newPoint];
          if (newHistory.length > 60) newHistory.shift();
          return newHistory;
        });
      } catch (error) {
        console.error('Failed to fetch system info:', error);
      }
    };

    fetchSystemInfo();
    refreshServers();

    const isWindowVisible = () =>
      document.visibilityState === 'visible' && document.documentElement.dataset.windowHidden !== 'true';

    const perfInterval = setInterval(() => {
      if (isWindowVisible()) fetchSystemInfo();
    }, 10000);
    const serverInterval = setInterval(() => {
      if (isWindowVisible()) refreshServers();
    }, 10000);

    const handleVisibilityRestore = () => {
      if (isWindowVisible()) {
        fetchSystemInfo();
        refreshServers();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityRestore);

    return () => {
      clearInterval(perfInterval);
      clearInterval(serverInterval);
      document.removeEventListener('visibilitychange', handleVisibilityRestore);
    };
  }, [setServers, setSystemInfo, updateServerStatus, refreshServers]);

  useTauriEvent('asm-eco-cache-trim', () => {
    setPerformanceHistory(prev => (prev.length > 10 ? prev.slice(-10) : prev));
  });

  useTauriEvent<{ visible?: boolean; minimized?: boolean }>('asm-window-visibility', (payload) => {
    if (payload?.visible && !payload?.minimized) {
      refreshServers();
    }
  });

  useTauriEvent<{ server_id: number; status: any; is_ase?: boolean; server_type?: string }>(
    'server-status-change',
    (payload) => {
      if (payload.is_ase === true || payload.server_type === 'ASE') return;
      updateServerStatus(payload.server_id, payload.status);
    }
  );

  useTauriEvent<{ server_id: number; error_type: string; details: string; suggestions: string[] }>(
    'mod_load_failure',
    (payload) => {
      console.error('Mod Load Failure:', payload);
      const { server_id, error_type, details, suggestions } = payload;
      const srv = servers.find(s => s.id === server_id);
      const serverName = srv ? srv.name : t('dashboard.serverFallbackName', { id: server_id, defaultValue: `Server ${server_id}` });

      import('../stores/crashNotificationStore').then(({ useCrashNotificationStore }) => {
        useCrashNotificationStore.getState().handleCrashEvent({
          serverId: server_id,
          serverName,
          anomalyType: error_type,
          details: `${details}\n\n${t('dashboard.suggestionsLabel', 'Suggestions:')}\n${suggestions.map((s: string, i: number) => `${i + 1}. ${s}`).join('\n')}`
        });
      });
    }
  );

  useTauriEvent<any>(
    'log_anomaly',
    (payload) => {
      const { server_id, anomaly_type, details } = payload;
      const srv = servers.find(s => s.id === server_id);
      const serverName = srv ? srv.name : t('dashboard.serverFallbackName', { id: server_id, defaultValue: `Server ${server_id}` });

      import('../stores/crashNotificationStore').then(({ useCrashNotificationStore }) => {
        useCrashNotificationStore.getState().handleCrashEvent({
          serverId: server_id,
          serverName,
          anomalyType: anomaly_type,
          details
        });
      });
    }
  );

  useEffect(() => {
    servers.forEach(server => {
      const shouldCheck =
        (server.status === 'running' || server.status === 'updating' || server.status === 'starting') &&
        !server.reachability;

      if (shouldCheck) {
        useServerStore.getState().checkReachability(server.id, server.ports.gamePort);
      }
    });
  }, [servers]);

  const onlineServersCount = servers.filter(s => s.status === 'running' || s.status === 'online').length;
  const stoppedServersCount = servers.filter(s => s.status === 'stopped' || s.status === 'crashed').length;
  const runningServers = onlineServersCount;
  const stoppedServers = stoppedServersCount;
  const outdatedServersCount = servers.filter(s => isServerOutdated(s.id)).length;
  const totalServers = servers.length;
  const cpuPercent = systemInfo ? Math.min(100, Math.max(0, systemInfo.cpuUsage)) : 0;
  const memoryPercent = systemInfo && systemInfo.ramTotal > 0 ? Math.min(100, Math.max(0, (systemInfo.ramUsage / systemInfo.ramTotal) * 100)) : 0;
  const diskPercent = systemInfo && systemInfo.diskTotal > 0 ? Math.min(100, Math.max(0, (systemInfo.diskUsage / systemInfo.diskTotal) * 100)) : 0;

  const filterTabItems = [
    { id: 'all' as const, label: t('common.all', 'All'), count: servers.length },
    { id: 'online' as const, label: t('common.online', 'Online'), count: onlineServersCount },
    { id: 'stopped' as const, label: t('common.offline', 'Offline'), count: stoppedServersCount },
    ...(outdatedServersCount > 0
      ? [{ id: 'outdated' as const, label: t('dashboard.outdated', 'Outdated'), count: outdatedServersCount, hasIndicator: true }]
      : []),
  ];

  const telemetryGauges = [
    {
      label: t('dashboard.cpuLoad', 'CPU load'),
      percent: cpuPercent,
      strokeColor: '#38bdf8',
      detail: systemInfo ? `${cpuPercent.toFixed(1)}% host load` : t('dashboard.auditing', 'Sampling'),
    },
    {
      label: t('dashboard.memory', 'Memory'),
      percent: memoryPercent,
      strokeColor: '#4cc38a',
      detail: systemInfo ? `${systemInfo.ramUsage.toFixed(1)} / ${systemInfo.ramTotal.toFixed(0)} GB` : t('common.active', 'Active'),
    },
    {
      label: t('dashboard.diskSpace', 'Disk space'),
      percent: diskPercent,
      strokeColor: '#f59e0b',
      detail: systemInfo ? `${systemInfo.diskUsage.toFixed(0)} / ${systemInfo.diskTotal.toFixed(0)} GB` : t('common.active', 'Active'),
    },
  ];

  return (
    <div className="space-y-6">
      <SponsorBanner />

      {/* Stats + Host Telemetry Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-1 grid grid-cols-3 lg:grid-cols-1 gap-4">
          <StatTile
            label={t('dashboard.totalServers', 'Total servers')}
            value={totalServers}
            detail={t('dashboard.serversLabel', 'Configured')}
            tone="asa"
          />
          <StatTile
            label={t('dashboard.runningLabel', 'Running')}
            value={runningServers}
            detail={t('dashboard.onlineLabel', 'Online')}
            tone="positive"
          />
          <StatTile
            label={t('dashboard.stoppedLabel', 'Stopped')}
            value={stoppedServers}
            detail={t('dashboard.offlineLabel', 'Offline')}
            tone="neutral"
          />
        </div>

        {/* Host Telemetry Gauges */}
        <div className="lg:col-span-2 bg-[var(--surface)] rounded-xl p-5 flex flex-col border border-[var(--border)]">
          <div className="flex items-center justify-between border-b border-[var(--border)] pb-3 mb-4">
            <span className="text-sm font-medium text-[var(--text-primary)]">
              {t('dashboard.hostTelemetry', 'Host telemetry')}
            </span>
            <span className="text-xs font-mono text-[var(--text-muted)]">
              10s poll
            </span>
          </div>

          <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-4">
            {telemetryGauges.map((g) => (
              <div
                key={g.label}
                className="flex flex-col items-center justify-center bg-[var(--bg-deep)] border border-[var(--border)] p-4 rounded-xl"
              >
                <div className="relative w-24 h-24 shrink-0">
                  <svg className="w-full h-full -rotate-90" viewBox="0 0 96 96" aria-hidden="true">
                    <circle cx="48" cy="48" r="38" stroke="var(--bg-tertiary)" strokeWidth="6" fill="transparent" />
                    <circle
                      cx="48"
                      cy="48"
                      r="38"
                      stroke={g.strokeColor}
                      strokeWidth="6"
                      fill="transparent"
                      strokeDasharray={238.76}
                      strokeDashoffset={238.76 - (g.percent / 100) * 238.76}
                      strokeLinecap="round"
                      className="transition-[stroke-dashoffset] duration-300 ease-unslop"
                    />
                  </svg>
                  <div className="absolute inset-0 flex items-center justify-center text-base font-medium font-mono tabular-nums text-[var(--text-primary)]">
                    {g.percent.toFixed(0)}%
                  </div>
                </div>
                <div className="text-center mt-3">
                  <p className="text-xs font-medium text-[var(--text-secondary)]">{g.label}</p>
                  <p className="text-xs font-mono tabular-nums text-[var(--text-muted)] mt-0.5">{g.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Main Command Center */}
      <div className="space-y-6">
        <div className="bg-[var(--surface)] rounded-xl p-5 border border-[var(--border)]">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between mb-5 gap-4 border-b border-[var(--border)] pb-4">
            <div className="flex items-center gap-3">
              <div className={cn('w-9 h-9 rounded-[8px] border flex items-center justify-center', engineTokens.accentSoftBg, engineTokens.accentBorder, engineTokens.accentText)}>
                <Server className="w-4 h-4" strokeWidth={1.5} />
              </div>
              <div>
                <h2 className="text-base font-medium text-[var(--text-primary)]">
                  {t('dashboard.serverControlHub', 'Server control hub')}
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  {t('dashboard.controlHubSubtitle', 'Monitor status, ports, and power controls')}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <FilterTabs
                items={filterTabItems}
                value={statusFilter}
                onChange={setStatusFilter}
                engine="ASA"
              />

              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)] pointer-events-none" strokeWidth={1.5} />
                <input
                  type="text"
                  id="asa-server-search"
                  name="searchQuery"
                  aria-label={t('dashboard.searchServers', 'Search servers')}
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder={t('dashboard.searchServersPlaceholder', 'Search')}
                  className="pl-9 pr-8 h-9 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-sky-500 w-44 sm:w-48 transition-colors duration-150"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] p-0.5 cursor-pointer"
                    title={t('dashboard.clearSearch', 'Clear search')}
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setDraftOpen(true)}
                className={cn('text-xs px-3.5 h-9 rounded-[8px] transition-colors duration-150 flex items-center gap-1.5 cursor-pointer', engineTokens.primaryButton)}
                aria-label={t('dashboard.deployServer', 'Deploy server')}
              >
                <Zap className="w-4 h-4" strokeWidth={1.5} />
                <span>{t('dashboard.deployServer', 'Deploy server')}</span>
              </button>

              <button
                type="button"
                onClick={() => navigate('/tools/organization')}
                className="text-xs font-medium px-3 h-9 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] rounded-[8px] transition-colors duration-150 flex items-center gap-1.5 cursor-pointer"
                aria-label={t('dashboard.organizationPage', 'Server Organization')}
              >
                <Folder className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                <span>{t('dashboard.organization', 'Organization')}</span>
              </button>

              <button
                type="button"
                onClick={() => navigate('/servers')}
                className="text-xs font-medium px-3 h-9 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] rounded-[8px] transition-colors duration-150 flex items-center gap-1.5 cursor-pointer"
                aria-label={t('dashboard.manageAllServers', 'Manage all servers')}
              >
                <span>{t('dashboard.manageAll', 'Manage all')}</span>
                <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
            </div>
          </div>

          <ServerOrganizationBar
            serversCount={servers.length}
            selectedFolderId={selectedFolderId}
            onSelectFolderId={setSelectedFolderId}
            className="mb-5"
          />

          {servers.length === 0 ? (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] p-6 sm:p-8 flex flex-col gap-6">
              <div>
                <h3 className="text-base font-medium text-[var(--text-primary)] mb-1">
                  {t('dashboard.initClusterTitle', 'Initialize server cluster')}
                </h3>
                <p className="text-[var(--text-secondary)] text-sm max-w-xl">
                  {t('dashboard.initClusterDesc', 'Deploy a fresh ARK: Survival Ascended server instance or import an existing ShooterGame directory')}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => setDraftOpen(true)}
                  className="p-5 rounded-xl border border-sky-500/25 bg-[var(--surface)] hover:bg-[var(--surface-hover)] hover:border-sky-500/45 transition-colors duration-150 cursor-pointer text-left flex flex-col justify-between gap-4"
                >
                  <div className="w-9 h-9 rounded-[8px] bg-sky-500/12 border border-sky-500/25 flex items-center justify-center text-sky-600 dark:text-sky-400">
                    <Zap className="w-4 h-4" strokeWidth={1.5} />
                  </div>
                  <div>
                    <h4 className="text-sm font-medium text-[var(--text-primary)]">{t('dashboard.deployServerNode', 'Deploy server instance')}</h4>
                    <p className="text-xs text-[var(--text-secondary)] mt-1">{t('dashboard.deployServerNodeDesc', 'Download and configure a server with the installation wizard')}</p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => navigate('/servers')}
                  className="p-5 rounded-xl border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-hover)] transition-colors duration-150 cursor-pointer text-left flex flex-col justify-between gap-4"
                >
                  <div className="w-9 h-9 rounded-[8px] bg-[var(--bg-deep)] border border-[var(--border)] flex items-center justify-center text-[var(--text-secondary)]">
                    <Server className="w-4 h-4" strokeWidth={1.5} />
                  </div>
                  <div>
                    <h4 className="text-sm font-medium text-[var(--text-primary)]">{t('dashboard.importInstance', 'Import existing server')}</h4>
                    <p className="text-xs text-[var(--text-secondary)] mt-1">{t('dashboard.importInstanceDesc', 'Attach an existing ShooterGame installation directory')}</p>
                  </div>
                </button>
              </div>
            </div>
          ) : filteredServers.length === 0 ? (
            <div className="p-8 rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] text-center flex flex-col items-center justify-center">
              <Search className="w-6 h-6 text-[var(--text-muted)] mb-2" strokeWidth={1.5} />
              <h4 className="text-sm font-medium text-[var(--text-primary)]">{t('dashboard.noMatchTitle', 'No servers match filters')}</h4>
              <p className="text-xs text-[var(--text-secondary)] mt-1 max-w-sm">
                {t('dashboard.noMatchDesc', 'Adjust your search query or reset status filters')}
              </p>
              <button
                type="button"
                onClick={() => { setSearchQuery(''); setStatusFilter('all'); setSelectedFolderId(null); }}
                className="mt-4 px-3.5 h-8 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] rounded-[8px] text-xs font-medium transition-colors cursor-pointer"
              >
                {t('dashboard.resetFilters', 'Reset filters')}
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {filteredServers.map((server) => {
                const cust = snapshot?.servers?.find((s: any) => s.id === server.id)?.customization;
                const displayName = cust?.displayName || server.name;
                const hasColor = !!cust?.colorTag;
                const isOnline = server.status === 'online' || server.status === 'running';
                const isStarting = server.status === 'starting';
                const isUpdating = server.status === 'updating';
                const isStopping = operationStates[server.id]?.state === 'stopping';
                const isBackingUp = operationStates[server.id]?.state === 'backing_up';
                const effectiveStatus = resolveEffectiveServerStatus(server.status, operationStates[server.id]?.state);
                const isCrashed = server.status === 'crashed' || server.status === 'startup_timeout';

                return (
                  <div
                    key={server.id}
                    className={cn(
                      'relative flex flex-col xl:flex-row xl:items-center justify-between p-4 bg-[var(--bg-deep)] border rounded-xl transition-colors duration-150 group gap-4 hover:border-[var(--border-hover)]',
                      server.status === 'online'
                        ? 'border-emerald-500/30'
                        : isCrashed
                          ? 'border-rose-500/30'
                          : 'border-[var(--border)]'
                    )}
                  >
                    {hasColor && (
                      <div
                        className="absolute left-0 top-3 bottom-3 w-1 rounded-r"
                        style={{ backgroundColor: cust.colorTag }}
                      />
                    )}

                    {/* Left: Server Details & Metadata */}
                    <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1 pl-1">
                      <span
                        className={cn(
                          'w-2.5 h-2.5 rounded-full shrink-0 mt-1 sm:mt-0',
                          server.status === 'online'
                            ? 'bg-emerald-500'
                            : isStarting || isUpdating
                              ? 'bg-sky-500'
                              : isCrashed
                                ? 'bg-[#e5484d]'
                                : 'bg-[var(--text-muted)]'
                        )}
                      />

                      <div className="min-w-0 flex-1">
                        {editingServerId === server.id ? (
                          <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="text"
                              value={editServerName}
                              onChange={(e) => setEditServerName(e.target.value)}
                              onKeyDown={(e) => handleRenameKeyDown(e, server)}
                              onBlur={() => handleRenameSave(server)}
                              autoFocus
                              className="text-sm font-medium bg-[var(--input-background)] border border-sky-500 rounded-[6px] px-2.5 h-8 text-[var(--text-primary)] focus:outline-none min-w-[200px]"
                            />
                            <button
                              type="button"
                              onClick={() => handleRenameSave(server)}
                              className="w-8 h-8 flex items-center justify-center bg-emerald-500/15 text-emerald-500 border border-emerald-500/30 rounded-[6px] cursor-pointer"
                              title={t('dashboard.saveProfileName', 'Save profile name')}
                            >
                              <Check className="w-4 h-4" strokeWidth={1.5} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingServerId(null)}
                              className="w-8 h-8 flex items-center justify-center bg-[var(--surface-hover)] text-[var(--text-muted)] rounded-[6px] cursor-pointer"
                              title={t('common.cancel', 'Cancel')}
                            >
                              <X className="w-4 h-4" strokeWidth={1.5} />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2 flex-wrap">
                            <div className="flex items-center gap-1.5">
                              <h3
                                className="font-medium text-[var(--text-primary)] text-sm sm:text-base hover:text-sky-500 cursor-pointer transition-colors"
                                onClick={(e) => handleRenameStart(server, e)}
                                onDoubleClick={(e) => handleRenameStart(server, e)}
                                title={t('dashboard.clickToRename', 'Click to rename profile')}
                              >
                                {displayName}
                              </h3>
                              <button
                                type="button"
                                onClick={(e) => handleRenameStart(server, e)}
                                className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-[4px] opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                                title={t('dashboard.renameProfile', 'Rename profile')}
                              >
                                <Edit2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                              </button>
                            </div>

                            {server.installPath && (
                              <>
                                <button
                                  type="button"
                                  onClick={async (e) => {
                                    e.stopPropagation();
                                    try {
                                      await openInExplorer(server.installPath);
                                      toast.success(t('dashboard.openedFolder', 'Opened server directory'));
                                    } catch (err) {
                                      toast.error(t('dashboard.cannotOpenFolder', { error: String(err), defaultValue: `Cannot open folder: ${err}` }));
                                    }
                                  }}
                                  className="p-1.5 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-sky-500 border border-[var(--border)] rounded-[6px] transition-colors shrink-0 cursor-pointer"
                                  title={t('dashboard.openInstallFolder', { path: server.installPath, defaultValue: `Open install folder:\n${server.installPath}` })}
                                >
                                  <FolderOpen className="w-3.5 h-3.5" strokeWidth={1.5} />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => handleOpenMoveModal(server, e)}
                                  disabled={server.status !== 'stopped' && server.status !== 'crashed'}
                                  className="p-1.5 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-amber-500 border border-[var(--border)] rounded-[6px] transition-colors shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                  title={
                                    server.status !== 'stopped' && server.status !== 'crashed'
                                      ? t('serverManager.move.mustBeStopped', 'Server must be stopped before moving folder')
                                      : t('serverManager.actions.moveFolderTooltip', 'Rename or move server folder')
                                  }
                                >
                                  <FolderInput className="w-3.5 h-3.5" strokeWidth={1.5} />
                                </button>
                              </>
                            )}

                            {cust?.favorite && <Heart className="w-3.5 h-3.5 text-rose-500 fill-rose-500" strokeWidth={1.5} />}
                            {cust?.isPinned && <Bookmark className="w-3.5 h-3.5 text-sky-500 fill-sky-500" strokeWidth={1.5} />}
                            {server.autoStart && (
                              <span className="text-xs px-2 py-0.5 rounded-[4px] bg-amber-500/12 text-amber-600 dark:text-amber-400 border border-amber-500/25 font-medium">
                                {t('dashboard.autostartBadge', 'Auto-start')}
                              </span>
                            )}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2 mt-2">
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-[var(--surface)] border border-[var(--border)] rounded-[6px] text-xs text-[var(--text-secondary)]">
                            <MapPin className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
                            <span>{server.config.mapName || 'CustomMap'}</span>
                          </span>

                          {server.config.sessionName && server.config.sessionName !== server.name && (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-[var(--surface)] border border-[var(--border)] rounded-[6px] text-xs text-[var(--text-secondary)]">
                              <Gamepad2 className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
                              <span>{server.config.sessionName}</span>
                            </span>
                          )}

                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-[var(--surface)] border border-[var(--border)] rounded-[6px] text-xs font-mono tabular-nums text-[var(--text-muted)]">
                            <span>{t('dashboard.portLabel', 'Port')} {server.ports.gamePort}</span>
                            <span className="opacity-40">/</span>
                            <span>{t('dashboard.queryLabel', 'Query')} {server.ports.queryPort}</span>
                          </span>

                          {serverVersions[server.id] && (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-sky-500/10 border border-sky-500/25 rounded-[6px] text-xs font-mono tabular-nums font-medium text-sky-600 dark:text-sky-400" title={t('serverManager.tooltips.serverVersion', 'Local server version')}>
                              <GitBranch className="w-3.5 h-3.5" strokeWidth={1.5} />
                              <span>{serverVersions[server.id]}</span>
                            </span>
                          )}

                          {isServerOutdated(server.id) && (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-amber-500/12 border border-amber-500/25 text-amber-600 dark:text-amber-400 rounded-[6px] text-xs font-medium" title={t('serverManager.tooltips.updateAvailable', 'New build available on Steam')}>
                              <AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.5} />
                              <span>{t('dashboard.updateAvailable', 'Update available')}</span>
                            </span>
                          )}

                          {server.reachability && (
                            <span
                              className={cn(
                                'text-xs px-2 py-1 rounded-[6px] font-mono font-medium inline-flex items-center gap-1.5 border',
                                server.reachability === 'Public'
                                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-[#4cc38a] border-emerald-500/25'
                                  : 'bg-rose-500/10 text-rose-600 dark:text-[#e5484d] border-rose-500/25'
                              )}
                            >
                              <span className={cn('w-1.5 h-1.5 rounded-full', server.reachability === 'Public' ? 'bg-emerald-500' : 'bg-[#e5484d]')} />
                              <span>{server.reachability === 'Public' ? t('dashboard.statusPublic', 'Public') : server.reachability}</span>
                            </span>
                          )}

                          {cust?.tags && cust.tags.map((tg: string) => (
                            <span key={tg} className="px-2 py-0.5 bg-[var(--surface)] border border-[var(--border)] rounded-[4px] text-xs text-[var(--text-muted)]">
                              #{tg}
                            </span>
                          ))}
                        </div>

                        <ServerTimedShutdownBanner serverId={server.id} className="mt-2" />
                      </div>
                    </div>

                    {/* Right: Power & Management Actions */}
                    <div className="flex items-center gap-2 flex-wrap xl:flex-nowrap justify-end shrink-0">
                      {(server.status === 'stopped' || server.status === 'crashed') && !isStopping && !isBackingUp ? (
                        <button
                          type="button"
                          onClick={() => handleStartServer(server.id)}
                          className="h-9 px-3.5 flex items-center gap-1.5 bg-[#4cc38a] hover:bg-emerald-400 text-slate-950 rounded-[8px] font-medium text-xs transition-colors duration-150 cursor-pointer"
                          title={t('dashboard.startServer', 'Start server')}
                        >
                          <Play className="w-3.5 h-3.5 fill-current" strokeWidth={1.5} />
                          <span>{t('common.start', 'Start')}</span>
                        </button>
                      ) : isOnline && !isStopping && !isBackingUp ? (
                        <div className="relative group/stop" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => setTimedShutdownServer(server)}
                            className="h-9 px-3.5 flex items-center gap-1.5 bg-[#e5484d] hover:bg-rose-500 text-white rounded-[8px] font-medium text-xs transition-colors duration-150 cursor-pointer"
                            title={t('dashboard.stopOptions', 'Shutdown options')}
                          >
                            <Square className="w-3.5 h-3.5 fill-current" strokeWidth={1.5} />
                            <span>{t('common.stop', 'Stop')}</span>
                          </button>

                          <div className="absolute top-full right-0 mt-1.5 w-52 bg-[var(--surface)] border border-[var(--border-hover)] rounded-[10px] shadow-xl opacity-0 invisible group-hover/stop:opacity-100 group-hover/stop:visible transition-opacity duration-150 z-50 overflow-hidden">
                            <button
                              type="button"
                              onClick={() => setTimedShutdownServer(server)}
                              className="w-full text-left px-3 py-2.5 hover:bg-[var(--surface-hover)] text-amber-600 dark:text-amber-400 transition-colors flex items-center gap-2 text-xs font-medium cursor-pointer"
                            >
                              <Timer className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                              <div>
                                <div>{t('dashboard.timedShutdown', 'Timed shutdown')}</div>
                                <div className="text-xs text-[var(--text-muted)] font-normal">{t('dashboard.timedShutdownDesc', 'Countdown with broadcasts')}</div>
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleStopServer(server.id)}
                              className="w-full text-left px-3 py-2.5 hover:bg-[var(--surface-hover)] text-rose-600 dark:text-[#e5484d] transition-colors flex items-center gap-2 border-t border-[var(--border)] text-xs font-medium cursor-pointer"
                            >
                              <Square className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                              <div>
                                <div>{t('dashboard.immediateStop', 'Immediate stop')}</div>
                                <div className="text-xs text-[var(--text-muted)] font-normal">{t('timedShutdown.saveWorldBefore', 'Save World before stopping')}</div>
                              </div>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className={cn(
                          'h-9 px-3 flex items-center gap-2 border rounded-[8px] text-xs font-medium',
                          isBackingUp
                            ? 'border-sky-500/25 bg-sky-500/10 text-sky-600 dark:text-sky-400'
                            : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)]'
                        )}>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          <span>
                            {isBackingUp
                              ? t('serverManager.serverStatus.backing_up', 'Backing up...')
                              : isStopping
                                ? t('dashboard.stopping', 'Stopping')
                                : isStarting
                                  ? t('dashboard.starting', 'Starting')
                                  : isUpdating
                                    ? t('dashboard.updating', 'Updating')
                                    : t('dashboard.processing', 'Processing')}
                          </span>
                        </div>
                      )}

                      <div className="relative group/dropdown">
                        <button
                          type="button"
                          disabled={server.status === 'stopped'}
                          className="h-9 w-9 flex items-center justify-center bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] rounded-[8px] transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                          title={t('dashboard.restartOptions', 'Restart options')}
                        >
                          <RotateCw className="w-4 h-4" strokeWidth={1.5} />
                        </button>

                        <div className="absolute top-full right-0 mt-1.5 w-52 bg-[var(--surface)] border border-[var(--border-hover)] rounded-[10px] shadow-xl opacity-0 invisible group-hover/dropdown:opacity-100 group-hover/dropdown:visible transition-opacity duration-150 z-50 overflow-hidden">
                          <button
                            type="button"
                            onClick={() => handleRestartServer(server.id)}
                            className="w-full text-left px-3 py-2.5 hover:bg-[var(--surface-hover)] text-[var(--text-primary)] transition-colors flex items-center gap-2 text-xs font-medium cursor-pointer"
                          >
                            <RotateCw className="w-4 h-4 text-sky-500" strokeWidth={1.5} />
                            <span>{t('dashboard.normalRestart', 'Normal restart')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRestartServer(server.id, true)}
                            className="w-full text-left px-3 py-2.5 hover:bg-[var(--surface-hover)] text-amber-600 dark:text-amber-400 transition-colors flex items-center gap-2 border-t border-[var(--border)] text-xs font-medium cursor-pointer"
                            title={t('dashboard.restartWipeDinosTooltip', 'Restart and wipe all wild dinosaurs')}
                          >
                            <RefreshCw className="w-4 h-4" strokeWidth={1.5} />
                            <span>{t('dashboard.restartWipeDinos', 'Restart and wipe dinos')}</span>
                          </button>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleCopyIp(server.id, server.ipAddress, server.ports.gamePort)}
                        className={cn(
                          'h-9 w-9 flex items-center justify-center border rounded-[8px] transition-colors cursor-pointer',
                          copiedServerId === server.id
                            ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-500'
                            : 'bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border)]'
                        )}
                        title={t('dashboard.copyDirectIp', 'Copy IP address')}
                      >
                        {copiedServerId === server.id ? (
                          <CheckCheck className="w-4 h-4" strokeWidth={1.5} />
                        ) : (
                          <Copy className="w-4 h-4" strokeWidth={1.5} />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => openCloneModal(server)}
                        className="h-9 w-9 flex items-center justify-center bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] rounded-[8px] transition-colors cursor-pointer"
                        title={t('dashboard.cloneTools', 'Clone & profile transfer')}
                      >
                        <Puzzle className="w-4 h-4" strokeWidth={1.5} />
                      </button>

                      <button
                        type="button"
                        onClick={() => navigate('/config', { state: { serverId: server.id } })}
                        className="h-9 w-9 flex items-center justify-center bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] rounded-[8px] transition-colors cursor-pointer"
                        title={t('dashboard.openConfigEditor', 'Open Config Editor')}
                      >
                        <FileEdit className="w-4 h-4" strokeWidth={1.5} />
                      </button>

                      <StatusBadge
                        status={effectiveStatus}
                        label={
                          isBackingUp
                            ? t('serverManager.serverStatus.backing_up', 'Backing up...')
                            : isStopping
                              ? t('dashboard.stopping', 'Stopping')
                              : t(`dashboard.serverStatus.${effectiveStatus}`, effectiveStatus)
                        }
                        className="min-w-[84px] h-9 justify-center px-3"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Lower Telemetry & Boot Controls Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          <div className="lg:col-span-2">
            <PerformanceMonitor data={performanceHistory} engine="ASA" />
          </div>

          <div className="bg-[var(--surface)] rounded-xl p-5 border border-[var(--border)]">
            <h3 className="text-sm font-medium text-[var(--text-primary)] mb-4">
              {t('dashboard.startupOptions', 'Startup & boot options')}
            </h3>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between p-3 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[10px]">
                <div className="min-w-0 pr-3">
                  <p className="text-xs font-medium text-[var(--text-primary)]">{t('dashboard.runAtBoot', 'Run at system boot')}</p>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5 truncate">{t('dashboard.runAtBootDesc', 'Launch manager on Windows login')}</p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={startupConfig.windowsStartupShortcut}
                    onChange={(e) => handleToggleStartupSetting('windowsStartupShortcut', e.target.checked)}
                    disabled={isSavingStartup}
                    className="sr-only peer"
                  />
                  <div className="relative w-9 h-5 bg-[var(--surface-active)] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-4 after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform peer-checked:bg-sky-500" />
                </label>
              </div>

              <div className="flex items-center justify-between p-3 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[10px]">
                <div className="min-w-0 pr-3">
                  <p className="text-xs font-medium text-[var(--text-primary)]">{t('dashboard.autoStartProfiles', 'Auto-start server profiles')}</p>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5 truncate">{t('dashboard.autoStartProfilesDesc', 'Boot marked servers on launch')}</p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={startupConfig.globalAutoStartEnabled}
                    onChange={(e) => handleToggleStartupSetting('globalAutoStartEnabled', e.target.checked)}
                    disabled={isSavingStartup}
                    className="sr-only peer"
                  />
                  <div className="relative w-9 h-5 bg-[var(--surface-active)] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-4 after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform peer-checked:bg-sky-500" />
                </label>
              </div>

              <div className="flex items-center justify-between p-3 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[10px]">
                <div className="min-w-0 pr-3">
                  <p className="text-xs font-medium text-[var(--text-primary)]">{t('dashboard.bypassUac', 'Bypass UAC via Task Scheduler')}</p>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5 truncate">{t('dashboard.bypassUacDesc', 'Elevated silent launch at startup')}</p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={startupConfig.silentHeadlessStartup}
                    disabled={!startupConfig.windowsStartupShortcut || isSavingStartup}
                    onChange={(e) => handleToggleStartupSetting('silentHeadlessStartup', e.target.checked)}
                    className="sr-only peer"
                  />
                  <div className="relative w-9 h-5 bg-[var(--surface-active)] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-4 after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform peer-checked:bg-sky-500 peer-disabled:opacity-35" />
                </label>
              </div>
            </div>

            <p className="text-xs text-[var(--text-muted)] mt-4 text-center">
              {t('dashboard.additionalOptionsIn', 'More options in')}{' '}
              <button type="button" onClick={() => navigate('/settings')} className="text-sky-600 dark:text-sky-400 hover:underline font-medium cursor-pointer">
                {t('dashboard.settingsLink', 'Settings')}
              </button>
            </p>
          </div>
        </div>
      </div>

      {cloneModalServer && (
        <CloneOptionsModal
          isOpen={true}
          onClose={() => setCloneModalServer(null)}
          sourceServer={cloneModalServer}
          allServers={servers}
          onCloneServer={handleCloneServer}
          onTransferSettings={handleTransferSettings}
          onExtractData={handleExtractData}
        />
      )}

      {timedShutdownServer && (
        <TimedShutdownModal
          isOpen={!!timedShutdownServer}
          onClose={() => setTimedShutdownServer(null)}
          serverId={timedShutdownServer.id}
          serverName={timedShutdownServer.name}
          serverType="ASA"
          onImmediateStop={() => handleStopServer(timedShutdownServer.id)}
        />
      )}

      <MoveServerDialog
        isOpen={!!moveModalServer}
        onClose={() => setMoveModalServer(null)}
        onConfirm={handleConfirmMoveModal}
        serverName={moveModalServer?.name}
        currentPath={moveModalServer?.installPath}
        targetPath={moveModalServer?.installPath}
        onBrowseFolder={handleBrowseMoveFolder}
      />
    </div>
  );
}
