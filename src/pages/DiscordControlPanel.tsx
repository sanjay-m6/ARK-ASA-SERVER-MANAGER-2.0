import { useEffect, useState, useCallback, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import {
  ArrowLeft,
  RefreshCw,
  Play,
  Square,
  RotateCw,
  Download,
  Users,
  UserMinus,
  Ban,
  AlertTriangle,
  Clock,
  Loader2,
  Radio,
} from 'lucide-react';
import { useTauriEvent } from '../hooks/useTauriEvent';
import { getClusters, getAseClusters } from '../utils/tauri';
import { useGameStore } from '../stores/gameStore';
import { cn } from '../utils/helpers';
import { getEngineTheme } from '../utils/gameTheme';
import PageHeader from '../components/ui/PageHeader';
import StatTile from '../components/ui/StatTile';
import StatusBadge from '../components/ui/StatusBadge';
import { toast } from 'react-hot-toast';
import { useTranslation } from 'react-i18next';

interface ServerHealth {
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
  last_error_category?: string | null;
}

interface DiscordControlPanelProps {
  clusterId?: number;
}

const DiscordControlPanel = ({ clusterId: propClusterId }: DiscordControlPanelProps) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { activeGame } = useGameStore();
  const isAse = activeGame === 'ASE' || location.pathname.includes('/ase');

  const [clusters, setClusters] = useState<{ id: number; name: string }[]>([]);
  const [activeClusterId, setActiveClusterId] = useState<number | null>(propClusterId ?? null);
  const effectiveClusterId = propClusterId ?? activeClusterId;
  const [servers, setServers] = useState<ServerHealth[]>([]);
  const [players, setPlayers] = useState<PlayerInfo[]>([]);
  const [bridgeStatus, setBridgeStatus] = useState<DiscordBridgeStatus | null>(null);
  const [selectedServer, setSelectedServer] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const refreshInFlightRef = useRef(false);
  const requestGenRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (propClusterId) return;
    let active = true;
    const fetcher = isAse ? getAseClusters() : getClusters();
    fetcher
      .then((fetched) => {
        if (!active) return;
        setClusters(fetched);
        if (fetched.length > 0) {
          setActiveClusterId(fetched[0].id);
        } else {
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!active) return;
        console.error('Failed to load clusters:', err);
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [propClusterId, isAse]);

  const fetchServerHealth = useCallback(async (gen?: number) => {
    if (effectiveClusterId === null) return;
    try {
      const result = await invoke<ServerHealth[]>('get_cluster_servers_health', {
        clusterId: effectiveClusterId,
        isAse,
      });
      if (!mountedRef.current || (gen !== undefined && gen !== requestGenRef.current)) return;
      setServers(result);
    } catch (err) {
      console.error('Failed to fetch server health:', err);
    }
  }, [effectiveClusterId, isAse]);

  const fetchPlayers = useCallback(async (serverId?: number, gen?: number) => {
    if (effectiveClusterId === null) return;
    try {
      const result = await invoke<PlayerInfo[]>('get_active_players', {
        serverId: serverId ?? null,
        clusterId: effectiveClusterId,
        isAse,
      });
      if (!mountedRef.current || (gen !== undefined && gen !== requestGenRef.current)) return;
      setPlayers(result);
    } catch (err) {
      console.error('Failed to fetch players:', err);
    }
  }, [effectiveClusterId, isAse]);

  const fetchBridgeStatus = useCallback(async (gen?: number) => {
    if (effectiveClusterId === null) return;
    try {
      const result = await invoke<DiscordBridgeStatus>(
        'get_discord_bridge_status',
        { clusterId: effectiveClusterId, isAse }
      );
      if (!mountedRef.current || (gen !== undefined && gen !== requestGenRef.current)) return;
      setBridgeStatus(result);
      if (result.lifecycle_state === 'failed' || result.last_error_category) {
        setBridgeError(result.last_error_category ? `Bridge error: ${result.last_error_category}` : 'Discord bridge failed.');
      } else {
        setBridgeError(null);
      }
    } catch (err) {
      if (!mountedRef.current || (gen !== undefined && gen !== requestGenRef.current)) return;
      console.error('Failed to fetch bridge status:', err);
      const msg = String(err);
      if (!msg.toLowerCase().includes('not configured')) {
        setBridgeError(msg);
      }
    }
  }, [effectiveClusterId, isAse]);

  const refreshAll = useCallback(async (force = false) => {
    if (effectiveClusterId === null) return;
    if (refreshInFlightRef.current && !force) return;
    refreshInFlightRef.current = true;
    const gen = ++requestGenRef.current;
    try {
      await Promise.allSettled([
        fetchServerHealth(gen),
        fetchPlayers(undefined, gen),
        fetchBridgeStatus(gen),
      ]);
    } finally {
      if (gen === requestGenRef.current) {
        refreshInFlightRef.current = false;
      }
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [effectiveClusterId, fetchServerHealth, fetchPlayers, fetchBridgeStatus]);

  useEffect(() => {
    if (effectiveClusterId === null) return;
    void refreshAll(true);

    const interval = autoRefresh ? setInterval(() => { void refreshAll(false); }, 5000) : null;
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [effectiveClusterId, autoRefresh, refreshAll]);

  useTauriEvent('server-health-update', useCallback(async () => {
    await fetchServerHealth();
  }, [fetchServerHealth]));

  useTauriEvent('player-joined', useCallback(async () => {
    await fetchPlayers();
  }, [fetchPlayers]));

  useTauriEvent('player-left', useCallback(async () => {
    await fetchPlayers();
  }, [fetchPlayers]));

  useTauriEvent('discord-command-executed', useCallback(async () => {
    await fetchBridgeStatus();
  }, [fetchBridgeStatus]));

  const handleStartServer = async (serverId: number) => {
    try {
      if (isAse) {
        await invoke('start_ase_server', { serverId });
      } else {
        await invoke('start_server', { serverId, updateOnStart: false });
      }
    } catch (err) {
      toast.error(t('discordControlPanel.startFailed', { defaultValue: 'Failed to start server: {{error}}', error: String(err) }));
    }
  };

  const handleStopServer = async (serverId: number) => {
    try {
      if (isAse) {
        await invoke('stop_ase_server', { serverId });
      } else {
        await invoke('stop_server', { serverId });
      }
    } catch (err) {
      toast.error(t('discordControlPanel.stopFailed', { defaultValue: 'Failed to stop server: {{error}}', error: String(err) }));
    }
  };

  const handleRestartServer = async (serverId: number) => {
    try {
      if (isAse) {
        await invoke('restart_ase_server', { serverId, wipeDinos: false });
      } else {
        await invoke('restart_server', { serverId, wipeDinos: false });
      }
    } catch (err) {
      toast.error(t('discordControlPanel.restartFailed', { defaultValue: 'Failed to restart server: {{error}}', error: String(err) }));
    }
  };

  const handleUpdateServer = async (serverId: number) => {
    try {
      if (isAse) {
        await invoke('update_ase_server_install', { serverId });
      } else {
        await invoke('update_server', { serverId });
      }
      toast.success(t('discordControlPanel.updateSent', { defaultValue: 'Update command sent for server #{{id}}.', id: serverId }));
    } catch (err) {
      toast.error(t('discordControlPanel.updateFailed', { defaultValue: 'Failed to update server: {{error}}', error: String(err) }));
    }
  };

  const handleKickPlayer = async (serverId: number, steamId: string) => {
    try {
      await invoke('rcon_kick_player', {
        serverId: isAse ? -Math.abs(serverId) : serverId,
        steamId,
        reason: 'Kicked from Discord Control Panel',
      });
      toast.success(t('discordControlPanel.kicked', { defaultValue: 'Successfully kicked player {{id}}.', id: steamId }));
      await fetchPlayers(selectedServer ?? undefined);
    } catch (err) {
      toast.error(t('discordControlPanel.kickFailed', { defaultValue: 'Failed to kick player: {{error}}', error: String(err) }));
    }
  };

  const handleBanPlayer = async (serverId: number, steamId: string) => {
    try {
      await invoke('rcon_ban_player', {
        serverId: isAse ? -Math.abs(serverId) : serverId,
        steamId,
      });
      toast.success(t('discordControlPanel.banned', { defaultValue: 'Successfully banned player {{id}}.', id: steamId }));
      await fetchPlayers(selectedServer ?? undefined);
    } catch (err) {
      toast.error(t('discordControlPanel.banFailed', { defaultValue: 'Failed to ban player: {{error}}', error: String(err) }));
    }
  };

  // const handleTeleportPlayer = async (
  //   serverId: number,
  //   steamId: string,
  //   x: number,
  //   y: number,
  //   z: number
  // ) => {
  //   try {
  //     await invoke('teleport_player', { serverId, steamId, x, y, z });
  //   } catch (err) {
  //     toast.error(`Failed to teleport player: ${err}`);
  //   }
  // };

  const engine = isAse ? 'ASE' : 'ASA';
  const theme = getEngineTheme(engine);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center space-y-3">
          <Loader2 className={cn('w-7 h-7 animate-spin mx-auto', theme.accentText)} strokeWidth={1.5} />
          <p className="text-sm text-[var(--text-secondary)]">
            {t('discordControlPanel.loading', 'Loading Discord Control Panel...')}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-10">
      <div className="flex items-center justify-between gap-3">
        <button
          onClick={() => navigate(isAse ? '/ase/discord' : '/tools/discord')}
          className="inline-flex items-center gap-2 h-9 px-3.5 rounded-lg bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors text-xs font-medium cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
          <span>{t('discordControlPanel.backToBot', 'Back to Discord Bot')}</span>
        </button>

        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 cursor-pointer text-xs text-[var(--text-secondary)] select-none">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className={cn(
                'w-4 h-4 rounded cursor-pointer',
                isAse ? 'accent-amber-500' : 'accent-sky-500'
              )}
            />
            <span>{t('discordControlPanel.autoRefresh', 'Auto-refresh (5s)')}</span>
          </label>
          <button
            onClick={() => void refreshAll(true)}
            className={cn(
              'inline-flex items-center gap-2 h-9 px-3.5 rounded-lg text-xs font-medium transition-colors cursor-pointer',
              theme.primaryButton
            )}
          >
            <RefreshCw className="w-4 h-4" strokeWidth={1.5} />
            <span>{t('discordControlPanel.refreshNow', 'Refresh Now')}</span>
          </button>
        </div>
      </div>

      <PageHeader
        title={t('discordControlPanel.title', 'Discord Control Panel')}
        subtitle={t('discordControlPanel.subtitle', {
          defaultValue: 'Real-time {{engine}} server and cluster management',
          engine,
        })}
        icon={Radio}
        engine={engine}
        actions={
          clusters.length > 1 ? (
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-[var(--text-muted)]">
                {t('discordControlPanel.activeCluster', 'Active Cluster:')}
              </span>
              <select
                value={effectiveClusterId ?? ''}
                onChange={(e) => setActiveClusterId(Number(e.target.value))}
                className="h-9 bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-primary)] rounded-lg px-3 text-xs font-medium focus:outline-none focus:border-[var(--border-hover)]"
              >
                {clusters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          ) : undefined
        }
      />

      {bridgeError && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-300">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" strokeWidth={1.5} />
            <span className="truncate">{bridgeError}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                try {
                  if (isAse) {
                    await invoke('stop_ase_discord_bridge');
                    await invoke('start_ase_discord_bridge');
                  } else {
                    await invoke('stop_discord_bridge');
                    await invoke('start_discord_bridge');
                  }
                  setBridgeError(null);
                  void refreshAll(true);
                } catch (e) {
                  toast.error(String(e));
                }
              }}
              className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-200 font-medium cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" strokeWidth={1.5} />
              <span>{t('discordHub.restartBridge', 'Restart Bridge')}</span>
            </button>
          </div>
        </div>
      )}

      {bridgeStatus && (
        <section className="p-5 bg-[var(--surface)] border border-[var(--border)] rounded-xl space-y-4">
          <div className="flex items-center justify-between gap-4 pb-3 border-b border-[var(--border)]">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              {t('discordControlPanel.bridgeStatus', 'Bridge Status')}
            </h2>
            <StatusBadge
              status={bridgeStatus.gateway_connected ? 'online' : 'offline'}
              label={
                bridgeStatus.gateway_connected
                  ? t('discordControlPanel.connected', 'Connected')
                  : t('discordControlPanel.disconnected', 'Disconnected')
              }
            />
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatTile
              label={t('discordControlPanel.uptime', 'Uptime')}
              value={`${Math.floor(bridgeStatus.uptime_seconds / 3600)}h`}
              tone={isAse ? 'ase' : 'asa'}
              className="bg-[var(--bg-deep)]"
            />
            <StatTile
              label={t('discordControlPanel.commands', 'Commands')}
              value={bridgeStatus.commands_processed}
              className="bg-[var(--bg-deep)]"
            />
            <div className="p-4 rounded-xl bg-[var(--bg-deep)] border border-[var(--border)] flex flex-col justify-between gap-2 min-w-0">
              <span className="text-xs font-medium text-[var(--text-muted)] truncate">
                {t('discordControlPanel.lastCommand', 'Last Command')}
              </span>
              <span className="text-sm font-mono text-[var(--text-primary)] truncate">
                {bridgeStatus.last_command || t('common.none', 'None')}
              </span>
            </div>
            <div className="p-4 rounded-xl bg-[var(--bg-deep)] border border-[var(--border)] flex flex-col justify-between gap-2 min-w-0">
              <span className="text-xs font-medium text-[var(--text-muted)] truncate">
                {t('discordControlPanel.byUser', 'By User')}
              </span>
              <span className="text-sm text-[var(--text-primary)] truncate">
                {bridgeStatus.last_command_user || t('discordControlPanel.notAvailable', 'N/A')}
              </span>
            </div>
          </div>
        </section>
      )}

      {/* Server Cards Grid */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            {t('discordControlPanel.serverStatus', 'Server Status')}
          </h2>
          <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
            {servers.length}
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
          {servers.map((server) => {
            const statusLower = server.status.toLowerCase();
            const isSelected = selectedServer === server.id;
            return (
              <div
                key={server.id}
                onClick={() => {
                  setSelectedServer(server.id);
                  fetchPlayers(server.id);
                }}
                className={cn(
                  'p-5 rounded-xl border bg-[var(--surface)] cursor-pointer transition-colors duration-150 flex flex-col justify-between gap-4',
                  isSelected
                    ? theme.activeRow
                    : 'border-[var(--border)] hover:border-[var(--border-hover)]'
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-base font-semibold text-[var(--text-primary)] truncate">
                      {server.name}
                    </h3>
                    <div className="flex items-center gap-2 mt-1.5">
                      <StatusBadge
                        status={statusLower}
                        label={t(`discordControlPanel.status.${statusLower}`, server.status)}
                      />
                      <span className="inline-flex items-center gap-1 text-xs text-[var(--text-muted)] font-mono tabular-nums">
                        <Clock className="w-3.5 h-3.5" strokeWidth={1.5} />
                        {t('discordControlPanel.uptimeValue', {
                          defaultValue: 'Uptime: {{value}}',
                          value: server.uptime,
                        })}
                      </span>
                    </div>
                  </div>
                  {server.crashed && (
                    <span
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] border border-rose-500/25 bg-rose-500/10 text-rose-500 dark:text-[#e5484d] text-xs font-medium shrink-0"
                      title={t('discordControlPanel.serverCrashed', 'Server crashed')}
                    >
                      <AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </span>
                  )}
                </div>

                {/* Stats Grid */}
                <div className="grid grid-cols-2 gap-2.5 p-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)]">
                  <div>
                    <span className="text-xs text-[var(--text-muted)]">{t('common.players', 'Players')}</span>
                    <p className="text-base font-semibold font-mono tabular-nums text-[var(--text-primary)]">
                      {server.playerCount}/{server.maxPlayers}
                    </p>
                  </div>
                  <div>
                    <span className="text-xs text-[var(--text-muted)]">CPU</span>
                    <p className="text-base font-semibold font-mono tabular-nums text-[var(--text-primary)]">
                      {(server.cpuUsage ?? 0).toFixed(1)}%
                    </p>
                  </div>
                  <div>
                    <span className="text-xs text-[var(--text-muted)]">RAM</span>
                    <p className="text-base font-semibold font-mono tabular-nums text-[var(--text-primary)]">
                      {(server.ramUsage ?? 0).toFixed(1)}%
                    </p>
                  </div>
                  <div>
                    <span className="text-xs text-[var(--text-muted)]">FPS</span>
                    <p className="text-base font-semibold font-mono tabular-nums text-[var(--text-primary)]">
                      {(server.fps ?? 0).toFixed(1)}
                    </p>
                  </div>
                </div>

                {/* Control Buttons */}
                <div className="flex gap-2">
                  {['stopped', 'crashed'].includes(statusLower) && (
                    <>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleStartServer(server.id);
                        }}
                        className="flex-1 h-9 px-3 bg-emerald-500/12 hover:bg-emerald-500/20 text-emerald-600 dark:text-[#4cc38a] border border-emerald-500/25 rounded-lg text-xs font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>{t('common.start', 'Start')}</span>
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleUpdateServer(server.id);
                        }}
                        className="flex-1 h-9 px-3 bg-sky-500/12 hover:bg-sky-500/20 text-sky-600 dark:text-sky-400 border border-sky-500/25 rounded-lg text-xs font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>{t('common.update', 'Update')}</span>
                      </button>
                    </>
                  )}
                  {['online', 'running'].includes(statusLower) && (
                    <>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRestartServer(server.id);
                        }}
                        className="flex-1 h-9 px-3 bg-amber-500/12 hover:bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/25 rounded-lg text-xs font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <RotateCw className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>{t('common.restart', 'Restart')}</span>
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleStopServer(server.id);
                        }}
                        className="flex-1 h-9 px-3 bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-[#e5484d] border border-rose-500/25 rounded-lg text-xs font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Square className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>{t('common.stop', 'Stop')}</span>
                      </button>
                    </>
                  )}
                  {['starting', 'updating', 'stopping'].includes(statusLower) && (
                    <div className="w-full h-9 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[var(--text-secondary)] text-xs font-medium flex items-center justify-center gap-2 select-none">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                      <span>
                        {t('discordControlPanel.serverIs', {
                          defaultValue: 'Server is {{status}}...',
                          status: t(`discordControlPanel.status.${statusLower}`, server.status).toLowerCase(),
                        })}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Players List */}
      {(selectedServer || players.length > 0) && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <Users className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
              <span>
                {t('discordControlPanel.activePlayers', 'Active Players')}{' '}
                {selectedServer
                  ? t('discordControlPanel.filtered', '(Filtered)')
                  : t('discordControlPanel.allServers', '(All Servers)')}
              </span>
            </h2>
            {selectedServer && (
              <button
                onClick={() => {
                  setSelectedServer(null);
                  fetchPlayers();
                }}
                className="h-8 px-3 bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs font-medium rounded-lg transition-colors cursor-pointer"
              >
                {t('discordControlPanel.clearFilter', 'Clear Filter')}
              </button>
            )}
          </div>

          {players.length === 0 ? (
            <div className="p-8 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-center text-sm text-[var(--text-secondary)]">
              {t('discordControlPanel.noPlayers', 'No players online')}
            </div>
          ) : (
            <div className="space-y-2">
              {players.map((player) => (
                <div
                  key={`${player.server_id}-${player.steam_id}`}
                  className="p-4 bg-[var(--surface)] border border-[var(--border)] rounded-xl flex items-start justify-between gap-4"
                >
                  <div className="flex-1 min-w-0">
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">{player.name}</h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mt-2.5 text-xs">
                      <div className="min-w-0">
                        <span className="text-[var(--text-muted)] block">SteamID</span>
                        <p className="font-mono text-[var(--text-primary)] truncate">{player.steam_id}</p>
                      </div>
                      <div>
                        <span className="text-[var(--text-muted)] block">{t('discordControlPanel.level', 'Level')}</span>
                        <p className="font-mono tabular-nums text-[var(--text-primary)]">{player.level}</p>
                      </div>
                      <div className="min-w-0">
                        <span className="text-[var(--text-muted)] block">{t('discordControlPanel.tribe', 'Tribe')}</span>
                        <p className="text-[var(--text-primary)] truncate">
                          {player.tribe || t('discordControlPanel.noTribe', 'No Tribe')}
                        </p>
                      </div>
                      <div>
                        <span className="text-[var(--text-muted)] block">{t('discordControlPanel.playtime', 'Playtime')}</span>
                        <p className="font-mono tabular-nums text-[var(--text-primary)]">{player.playtime_minutes}m</p>
                      </div>
                      <div className="min-w-0">
                        <span className="text-[var(--text-muted)] block">{t('discordControlPanel.location', 'Location')}</span>
                        <p className="text-[var(--text-primary)] truncate">{player.location}</p>
                      </div>
                      <div>
                        <span className="text-[var(--text-muted)] block">Ping</span>
                        <p
                          className={cn(
                            'font-mono tabular-nums font-medium',
                            player.ping < 100
                              ? 'text-emerald-600 dark:text-[#4cc38a]'
                              : player.ping < 200
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-rose-600 dark:text-[#e5484d]'
                          )}
                        >
                          {player.ping}ms
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="flex gap-1.5 shrink-0">
                    <button
                      onClick={() => handleKickPlayer(player.server_id, player.steam_id)}
                      title={t('discordControlPanel.kickPlayer', 'Kick player')}
                      aria-label={t('discordControlPanel.kickPlayer', 'Kick player')}
                      className="h-8 w-8 flex items-center justify-center rounded-lg bg-amber-500/12 hover:bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/25 transition-colors cursor-pointer"
                    >
                      <UserMinus className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                    <button
                      onClick={() => handleBanPlayer(player.server_id, player.steam_id)}
                      title={t('discordControlPanel.banPlayer', 'Ban player')}
                      aria-label={t('discordControlPanel.banPlayer', 'Ban player')}
                      className="h-8 w-8 flex items-center justify-center rounded-lg bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-[#e5484d] border border-rose-500/25 transition-colors cursor-pointer"
                    >
                      <Ban className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};

export default DiscordControlPanel;
