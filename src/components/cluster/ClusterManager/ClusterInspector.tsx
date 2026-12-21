import { useState, useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
    Activity,
    Archive,
    ArrowLeftRight,
    Copy,
    Download,
    FolderOpen,
    Layers,
    Map as MapIcon,
    MessageCircle,
    Play,
    RotateCw,
    ScrollText,
    Search,
    Send,
    Settings,
    Square,
    Stethoscope,
    Terminal,
    Trash2,
    Unlink,
    Upload,
    X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { cn } from '../../../utils/helpers';
import { openInExplorer } from '../../../utils/tauri';
import type { Cluster, ServerType } from '../../../types';
import type {
    ClusterActivityEntry,
    ClusterHealthTone,
    ClusterNodeData,
    ClusterSelection,
    RollingRestartJobStatus,
} from './types/cluster';
import {
    HEALTH_TONE_COLORS,
    STATUS_COLORS,
    formatBytes,
    formatMetricPercent,
    formatPlayerRatio,
    getVisualStatusLabel,
} from './utils/clusterStatus';
import { ClusterActivityPanel } from './ClusterActivityPanel';

interface ClusterInspectorProps {
    engine: ServerType;
    cluster: Cluster | null;
    nodes: ClusterNodeData[];
    selection: ClusterSelection | null;
    healthTone: ClusterHealthTone;
    healthLabel: string;
    totalPlayers: number | null;
    maxCapacity: number;
    activities: ClusterActivityEntry[];
    rollingJob: RollingRestartJobStatus | null;
    onClearActivities: () => void;
    onClose: () => void;
    onStartServer: (serverId: number) => void;
    onStopServer: (serverId: number) => void;
    onRestartServer: (serverId: number) => void;
    onUpdateServer: (serverId: number) => void;
    onBackupServer: (serverId: number) => void;
    onRemoveFromCluster: (serverId: number) => void;
    onNavigate: (path: string, state?: Record<string, unknown>) => void;
    onUploadThumbnail: (mapKey: string, dataUrl: string) => Promise<void>;
    onRemoveThumbnail: (mapKey: string) => Promise<void>;
    onOpenHealth: () => void;
    onOpenSync: () => void;
    onOpenBackup: () => void;
    onOpenRollingRestart: () => void;
    onOpenCrossChat?: () => void;
    onOpenDiscordBridge?: () => void;
    onControlRolling?: (action: 'pause' | 'resume' | 'cancel') => void;
}

type ServerTab = 'overview' | 'network' | 'mods' | 'console';

export function ClusterInspector({
    engine,
    cluster,
    nodes,
    selection,
    healthTone,
    healthLabel,
    totalPlayers,
    maxCapacity,
    activities,
    rollingJob,
    onClearActivities,
    onClose,
    onStartServer,
    onStopServer,
    onRestartServer,
    onUpdateServer,
    onBackupServer,
    onRemoveFromCluster,
    onNavigate,
    onUploadThumbnail,
    onRemoveThumbnail,
    onOpenHealth,
    onOpenSync,
    onOpenBackup,
    onOpenRollingRestart,
    onOpenCrossChat,
    onOpenDiscordBridge,
    onControlRolling,
}: ClusterInspectorProps) {
    const [tab, setTab] = useState<ServerTab>('overview');
    const [logs, setLogs] = useState<string[]>([]);
    const [logQuery, setLogQuery] = useState('');
    const [autoScroll, setAutoScroll] = useState(true);
    const [rconCmd, setRconCmd] = useState('');
    const [rconSending, setRconSending] = useState(false);
    const logEndRef = useRef<HTMLDivElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const selectedNode =
        selection?.type === 'server'
            ? nodes.find((n) => n.serverId === selection.serverId) ?? null
            : null;

    // Reset console state when switching selected server
    useEffect(() => {
        setLogs([]);
        setLogQuery('');
    }, [selectedNode?.serverId]);

    // Fetch real logs when Console tab is open
    useEffect(() => {
        if (!selectedNode || tab !== 'console' || !selectedNode.installPath) return;
        let cancelled = false;
        const loadLogs = async () => {
            try {
                const entries = await invoke<Array<{ line: string }>>('get_server_logs', {
                    serverId: selectedNode.serverId,
                    installPath: selectedNode.installPath,
                });
                if (cancelled) return;
                const capped = entries.slice(-250).map((e) => e.line);
                setLogs(capped);
            } catch {
                if (!cancelled) setLogs(['[Manager] Unable to read log file for this server.']);
            }
        };
        loadLogs();
        const timer = window.setInterval(loadLogs, 5000);
        return () => {
            cancelled = true;
            window.clearInterval(timer);
        };
    }, [selectedNode, tab]);

    useEffect(() => {
        if (autoScroll && tab === 'console') {
            logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        }
    }, [logs, autoScroll, tab]);

    if (!selection || !cluster) return null;

    const copyText = (text: string, label: string) => {
        navigator.clipboard.writeText(text);
        toast.success(`${label} copied`);
    };

    const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file || !selectedNode) return;
        if (file.size > 4 * 1024 * 1024) {
            toast.error('Image must be 4 MB or smaller.');
            return;
        }
        const reader = new FileReader();
        reader.onload = async () => {
            if (typeof reader.result === 'string') {
                try {
                    const key = selectedNode.mapId.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
                    await onUploadThumbnail(key, reader.result);
                    toast.success('Custom map thumbnail saved.');
                } catch (err) {
                    toast.error(String(err));
                }
            }
        };
        reader.readAsDataURL(file);
        e.target.value = '';
    };

    const handleSendRcon = async () => {
        if (!selectedNode || !rconCmd.trim() || rconSending) return;
        setRconSending(true);
        try {
            const cmdName = engine === 'ASE' ? 'ase_rcon_send_command' : 'rcon_send_command';
            const res = await invoke<{ message?: string }>(cmdName, {
                serverId: selectedNode.serverId,
                command: rconCmd.trim(),
            });
            setLogs((prev) => [...prev.slice(-248), `> ${rconCmd.trim()}`, res?.message || 'Command sent.']);
            setRconCmd('');
        } catch (err) {
            setLogs((prev) => [...prev.slice(-248), `> ${rconCmd.trim()}`, `[Error] ${String(err)}`]);
        } finally {
            setRconSending(false);
        }
    };

    const filteredLogs = logQuery.trim()
        ? logs.filter((l) => l.toLowerCase().includes(logQuery.toLowerCase()))
        : logs;

    // ── Central Cluster Hub Inspector ──────────────────────────────────────
    if (selection.type === 'hub') {
        const color = HEALTH_TONE_COLORS[healthTone];
        const onlineCount = nodes.filter((n) => n.visualStatus === 'online').length;
        const offlineCount = nodes.filter((n) => n.visualStatus === 'offline').length;
        const warnCount = nodes.filter((n) => n.warningCount > 0 || n.criticalCount > 0).length;
        const cid = cluster.clusterIdString || cluster.name.replace(/\s+/g, '_');

        return (
            <aside className="absolute inset-y-0 right-0 lg:static w-[340px] max-w-[92vw] shrink-0 h-full border-l border-[var(--border)] bg-[var(--surface)] flex flex-col z-40 shadow-2xl lg:shadow-none">
                <div className="shrink-0 flex items-center justify-between px-4 py-3 border-b border-[var(--border)]">
                    <h2 className="text-sm font-semibold text-[var(--text-primary)]">Cluster details</h2>
                    <button
                        type="button"
                        onClick={onClose}
                        className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                        aria-label="Close inspector"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 custom-scrollbar">
                    <div className="rounded-xl p-4 bg-[var(--bg-deep)] border border-[var(--border)] space-y-2">
                        <div className="flex items-center gap-2.5">
                            <div
                                className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                                style={{ backgroundColor: `${color}1e`, color }}
                            >
                                <Layers className="w-5 h-5" />
                            </div>
                            <div className="min-w-0">
                                <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                                    {cluster.name}
                                </div>
                                <div className="text-xs font-medium" style={{ color }}>
                                    {healthLabel}
                                </div>
                            </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2 pt-2 text-xs">
                            <InfoRow label="Cluster ID" value={cid} mono />
                            <InfoRow label="Servers" value={`${nodes.length} (${onlineCount} on / ${offlineCount} off)`} mono />
                            <InfoRow label="Capacity" value={`${totalPlayers === null ? 'N/A' : totalPlayers} / ${maxCapacity}`} mono />
                            <InfoRow label="Warnings" value={`${warnCount}`} mono />
                        </div>
                    </div>

                    {/* Rolling restart progress card if active */}
                    {rollingJob && (
                        <div className="rounded-xl p-3 bg-[var(--bg-deep)] border border-sky-500/30 space-y-2 text-xs">
                            <div className="flex items-center justify-between">
                                <span className="font-semibold text-sky-400">Rolling Restart: {rollingJob.state}</span>
                                <span className="font-mono text-[var(--text-muted)]">
                                    {rollingJob.completedServerIds.length}/{rollingJob.order.length}
                                </span>
                            </div>
                            <p className="text-[var(--text-secondary)]">{rollingJob.message}</p>
                            {onControlRolling && (rollingJob.state === 'running' || rollingJob.state === 'paused') && (
                                <div className="flex gap-1.5 pt-1">
                                    <button
                                        type="button"
                                        onClick={() => onControlRolling(rollingJob.state === 'paused' ? 'resume' : 'pause')}
                                        className="flex-1 h-7 rounded-md bg-[var(--surface)] border border-[var(--border)] text-[var(--text-primary)] cursor-pointer"
                                    >
                                        {rollingJob.state === 'paused' ? 'Resume' : 'Pause'}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => onControlRolling('cancel')}
                                        className="flex-1 h-7 rounded-md bg-rose-500/15 border border-rose-500/30 text-rose-400 cursor-pointer"
                                    >
                                        Cancel
                                    </button>
                                </div>
                            )}
                        </div>
                    )}

                    {/* Quick Cluster Tools */}
                    <div className="space-y-1.5">
                        <div className="text-[11px] font-medium text-[var(--text-muted)] uppercase tracking-wide">
                            Cluster Tools
                        </div>
                        <div className="grid grid-cols-2 gap-1.5 text-xs">
                            <QuickToolBtn icon={Stethoscope} label="Health Doctor" onClick={onOpenHealth} />
                            <QuickToolBtn icon={ArrowLeftRight} label="Sync Settings" onClick={onOpenSync} />
                            <QuickToolBtn icon={Archive} label="Backup Cluster" onClick={onOpenBackup} />
                            <QuickToolBtn icon={Activity} label="Rolling Restart" onClick={onOpenRollingRestart} />
                            {onOpenCrossChat && <QuickToolBtn icon={MessageCircle} label="Cross-Chat" onClick={onOpenCrossChat} />}
                            {onOpenDiscordBridge && <QuickToolBtn icon={Layers} label="Discord Bridge" onClick={onOpenDiscordBridge} />}
                        </div>
                    </div>

                    {/* Activity & Transfer History */}
                    <ClusterActivityPanel activities={activities} onClear={onClearActivities} />
                </div>
            </aside>
        );
    }

    // ── Selected Server Inspector ──────────────────────────────────────────
    if (!selectedNode) return null;

    const statusColor = STATUS_COLORS[selectedNode.visualStatus];
    const statusLabel = getVisualStatusLabel(selectedNode.visualStatus, selectedNode.statusRaw);
    const isRunning =
        selectedNode.visualStatus === 'online' ||
        selectedNode.visualStatus === 'starting' ||
        selectedNode.visualStatus === 'warning';
    const settingsRoute = engine === 'ASE' ? '/ase/config' : '/config';
    const logsRoute = engine === 'ASE' ? '/ase/logs' : '/logs';
    const rconRoute = engine === 'ASE' ? '/ase/rcon' : '/rcon';
    const mapKey = selectedNode.mapId.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');

    return (
        <aside className="absolute inset-y-0 right-0 lg:static w-[340px] max-w-[92vw] shrink-0 h-full border-l border-[var(--border)] bg-[var(--surface)] flex flex-col z-40 shadow-2xl lg:shadow-none">
            {/* Header */}
            <div className="shrink-0 flex items-center justify-between px-4 py-3 border-b border-[var(--border)]">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">Server details</h2>
                <button
                    type="button"
                    onClick={onClose}
                    className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                    aria-label="Close inspector"
                >
                    <X className="w-4 h-4" />
                </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 custom-scrollbar">
                {/* Map Thumbnail Header */}
                <div className="relative h-36 rounded-xl overflow-hidden border border-[var(--border)] bg-[var(--bg-deep)] group">
                    {selectedNode.thumbnailUrl ? (
                        <img
                            src={selectedNode.thumbnailUrl}
                            alt={selectedNode.friendlyMapName}
                            className="w-full h-full object-cover"
                        />
                    ) : (
                        <div
                            className="w-full h-full flex flex-col items-center justify-center gap-1.5"
                            style={{
                                background: `linear-gradient(135deg, ${selectedNode.mapAccentColor}24 0%, rgba(15,23,42,0.95) 100%)`,
                            }}
                        >
                            <MapIcon className="w-7 h-7 text-slate-300/80" />
                            <span className="text-xs font-medium text-slate-200">{selectedNode.friendlyMapName}</span>
                        </div>
                    )}
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        className="hidden"
                        onChange={handleFileUpload}
                    />
                    <div className="absolute bottom-2 right-2 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="inline-flex items-center gap-1 h-7 px-2 rounded-md bg-black/70 hover:bg-black/85 border border-white/15 text-[10.5px] text-white cursor-pointer"
                            title="Upload custom map thumbnail"
                        >
                            <Upload className="w-3 h-3" />
                            <span>Thumbnail</span>
                        </button>
                        {selectedNode.isCustomThumbnail && (
                            <button
                                type="button"
                                onClick={() => onRemoveThumbnail(mapKey)}
                                className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-rose-950/80 hover:bg-rose-900 border border-rose-500/40 text-rose-200 cursor-pointer"
                                title="Remove custom thumbnail"
                            >
                                <Trash2 className="w-3 h-3" />
                            </button>
                        )}
                    </div>
                </div>

                {/* Name & Status */}
                <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                        <h3 className="text-base font-semibold text-[var(--text-primary)] leading-tight break-words">
                            {selectedNode.name}
                        </h3>
                        <p className="text-xs text-[var(--text-secondary)] mt-0.5">{selectedNode.friendlyMapName}</p>
                    </div>
                    <span
                        className="inline-flex items-center gap-1.5 text-xs font-medium shrink-0 mt-0.5"
                        style={{ color: statusColor }}
                    >
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: statusColor }} />
                        <span>{statusLabel}</span>
                    </span>
                </div>

                {/* Primary & Secondary CTAs matching reference */}
                <div className="space-y-2">
                    {isRunning ? (
                        <button
                            type="button"
                            onClick={() => onStopServer(selectedNode.serverId)}
                            className="w-full h-10 rounded-xl bg-rose-500/90 hover:bg-rose-500 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                        >
                            <Square className="w-4 h-4" />
                            <span>Stop server</span>
                        </button>
                    ) : (
                        <button
                            type="button"
                            onClick={() => onStartServer(selectedNode.serverId)}
                            className="w-full h-10 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                        >
                            <Play className="w-4 h-4" />
                            <span>Start server</span>
                        </button>
                    )}

                    <button
                        type="button"
                        onClick={() => onNavigate(settingsRoute, { serverId: selectedNode.serverId })}
                        className="w-full h-9 rounded-xl bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border-hover)] text-[var(--text-primary)] text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                        <Settings className="w-4 h-4 text-[var(--text-secondary)]" />
                        <span>Settings</span>
                    </button>
                </div>

                {/* Sub-tabs */}
                <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)]">
                    {(['overview', 'network', 'mods', 'console'] as ServerTab[]).map((tKey) => (
                        <button
                            key={tKey}
                            type="button"
                            onClick={() => setTab(tKey)}
                            className={cn(
                                'h-7 rounded-md text-[11px] font-medium capitalize transition-colors cursor-pointer',
                                tab === tKey
                                    ? 'bg-[var(--surface-active)] text-[var(--text-primary)]'
                                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                            )}
                        >
                            {tKey}
                        </button>
                    ))}
                </div>

                {/* Tab Content */}
                {tab === 'overview' && (
                    <div className="space-y-3">
                        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] divide-y divide-[var(--border)] text-xs">
                            <KeyVal label="Map" value={selectedNode.mapId} mono />
                            <KeyVal label="Server ID" value={`#${selectedNode.serverId}`} mono />
                            <KeyVal label="Game" value={selectedNode.serverType} mono />
                            <KeyVal label="Version" value={selectedNode.version || 'Unknown'} mono />
                            <KeyVal label="Players" value={formatPlayerRatio(selectedNode.players, selectedNode.maxPlayers)} mono />
                            <KeyVal label="CPU" value={formatMetricPercent(selectedNode.cpuPercent)} mono />
                            <KeyVal
                                label="RAM"
                                value={
                                    selectedNode.ramPercent !== null
                                        ? `${formatMetricPercent(selectedNode.ramPercent)}${selectedNode.ramBytes ? ` (${formatBytes(selectedNode.ramBytes)})` : ''}`
                                        : 'N/A'
                                }
                                mono
                            />
                            <KeyVal label="Uptime" value={selectedNode.uptime || 'N/A'} mono />
                            <KeyVal label="PID" value={selectedNode.processId ? String(selectedNode.processId) : 'N/A'} mono />
                            <KeyVal label="Last Backup" value={selectedNode.lastBackup ? selectedNode.lastBackup.slice(0, 16).replace('T', ' ') : 'None'} mono />
                        </div>

                        <div className="grid grid-cols-2 gap-1.5 text-xs">
                            <QuickToolBtn icon={RotateCw} label="Restart" onClick={() => onRestartServer(selectedNode.serverId)} />
                            <QuickToolBtn icon={Download} label="Update" onClick={() => onUpdateServer(selectedNode.serverId)} />
                            <QuickToolBtn icon={Archive} label="Backup" onClick={() => onBackupServer(selectedNode.serverId)} />
                            <QuickToolBtn icon={ScrollText} label="Logs" onClick={() => onNavigate(logsRoute, { serverId: selectedNode.serverId })} />
                            <QuickToolBtn icon={Terminal} label="RCON" onClick={() => onNavigate(rconRoute, { serverId: selectedNode.serverId })} />
                            <QuickToolBtn
                                icon={FolderOpen}
                                label="Folder"
                                onClick={() => openInExplorer(selectedNode.installPath).catch(() => copyText(selectedNode.installPath, 'Path'))}
                            />
                        </div>

                        <button
                            type="button"
                            onClick={() => onRemoveFromCluster(selectedNode.serverId)}
                            className="w-full h-8 rounded-lg bg-rose-500/10 hover:bg-rose-500/18 border border-rose-500/25 text-rose-400 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                        >
                            <Unlink className="w-3.5 h-3.5" />
                            <span>Unlink from Cluster</span>
                        </button>
                    </div>
                )}

                {tab === 'network' && (
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] divide-y divide-[var(--border)] text-xs">
                        <KeyVal label="Server IP" value={selectedNode.ipAddress || 'Auto / Any'} mono />
                        <KeyVal label="Game port" value={String(selectedNode.gamePort)} mono />
                        <KeyVal label="Query port" value={String(selectedNode.queryPort)} mono />
                        <KeyVal label="RCON port" value={String(selectedNode.rconPort)} mono />
                        <KeyVal label="RCON" value={selectedNode.rconEnabled ? 'Enabled' : 'Disabled'} />
                        <KeyVal label="Cluster ID" value={cluster.clusterIdString || cluster.name.replace(/\s+/g, '_')} mono />
                        <div className="px-3 py-2.5 space-y-1">
                            <span className="text-[var(--text-muted)] block">Shared Directory</span>
                            <div className="flex items-center gap-1.5">
                                <span className="font-mono text-[11px] text-[var(--text-primary)] truncate flex-1" title={cluster.clusterPath}>
                                    {cluster.clusterPath || 'Not set'}
                                </span>
                                {cluster.clusterPath && (
                                    <button
                                        type="button"
                                        onClick={() => copyText(cluster.clusterPath, 'Directory')}
                                        className="p-1 rounded hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                    >
                                        <Copy className="w-3.5 h-3.5" />
                                    </button>
                                )}
                            </div>
                        </div>
                    </div>
                )}

                {tab === 'mods' && (
                    <div className="space-y-2 text-xs">
                        <div className="flex items-center justify-between text-[var(--text-secondary)]">
                            <span>Enabled mods</span>
                            <span className="font-mono tabular-nums text-[var(--text-primary)]">{selectedNode.modCount}</span>
                        </div>
                        {selectedNode.mods.length === 0 ? (
                            <div className="p-4 rounded-xl bg-[var(--bg-deep)] border border-[var(--border)] text-center text-[var(--text-muted)]">
                                No enabled mods recorded for this server.
                            </div>
                        ) : (
                            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] divide-y divide-[var(--border)] max-h-64 overflow-y-auto custom-scrollbar">
                                {selectedNode.mods.map((modName, idx) => (
                                    <div key={`${selectedNode.modIds[idx] ?? idx}`} className="px-3 py-2 flex items-center justify-between gap-2">
                                        <span className="text-[var(--text-primary)] truncate">{modName}</span>
                                        <span className="font-mono text-[10.5px] text-[var(--text-muted)] shrink-0">
                                            {selectedNode.modIds[idx] || ''}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        )}
                        <button
                            type="button"
                            onClick={() => onNavigate(engine === 'ASE' ? '/ase/mods' : '/mods', { serverId: selectedNode.serverId })}
                            className="w-full h-8 rounded-lg bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-primary)] cursor-pointer"
                        >
                            Open Mod Manager
                        </button>
                    </div>
                )}

                {tab === 'console' && (
                    <div className="space-y-2 text-xs">
                        <div className="flex items-center gap-1.5">
                            <div className="relative flex-1">
                                <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                                <input
                                    type="text"
                                    value={logQuery}
                                    onChange={(e) => setLogQuery(e.target.value)}
                                    placeholder="Filter logs..."
                                    className="w-full h-7 pl-8 pr-2 rounded-md bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-primary)] focus:outline-none focus:border-sky-500/50"
                                />
                            </div>
                            <button
                                type="button"
                                onClick={() => setAutoScroll((v) => !v)}
                                className={cn(
                                    'h-7 px-2 rounded-md border text-[10.5px] cursor-pointer',
                                    autoScroll ? 'bg-sky-500/15 border-sky-500/35 text-sky-400' : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-muted)]'
                                )}
                            >
                                Auto
                            </button>
                            <button
                                type="button"
                                onClick={() => copyText(filteredLogs.join('\n'), 'Logs')}
                                className="h-7 px-2 rounded-md bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                                title="Copy filtered logs"
                            >
                                <Copy className="w-3.5 h-3.5" />
                            </button>
                        </div>

                        <div className="h-56 overflow-y-auto rounded-lg bg-[#090d16] border border-[var(--border)] p-2 font-mono text-[10.5px] leading-relaxed text-slate-300 space-y-0.5 custom-scrollbar">
                            {filteredLogs.length === 0 ? (
                                <div className="text-slate-500 italic">No recent log lines.</div>
                            ) : (
                                filteredLogs.map((line, idx) => (
                                    <div key={idx} className="break-all whitespace-pre-wrap">{line}</div>
                                ))
                            )}
                            <div ref={logEndRef} />
                        </div>

                        <div className="flex gap-1.5">
                            <input
                                type="text"
                                value={rconCmd}
                                onChange={(e) => setRconCmd(e.target.value)}
                                onKeyDown={(e) => e.key === 'Enter' && handleSendRcon()}
                                disabled={!selectedNode.rconEnabled || !isRunning}
                                placeholder={
                                    !selectedNode.rconEnabled
                                        ? 'RCON disabled'
                                        : !isRunning
                                          ? 'Start server for RCON'
                                          : 'Send RCON command...'
                                }
                                className="flex-1 h-8 px-2.5 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] font-mono text-[11px] text-[var(--text-primary)] disabled:opacity-50 focus:outline-none focus:border-sky-500/50"
                            />
                            <button
                                type="button"
                                onClick={handleSendRcon}
                                disabled={!selectedNode.rconEnabled || !isRunning || !rconCmd.trim() || rconSending}
                                className="h-8 px-2.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 text-sky-400 disabled:opacity-40 cursor-pointer"
                            >
                                <Send className="w-3.5 h-3.5" />
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </aside>
    );
}

function KeyVal({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
    return (
        <div className="flex items-center justify-between gap-2 px-3 py-2">
            <span className="text-[var(--text-muted)] shrink-0">{label}</span>
            <span className={cn('text-[var(--text-primary)] truncate text-right', mono && 'font-mono tabular-nums')}>
                {value}
            </span>
        </div>
    );
}

function InfoRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
    return (
        <div className="min-w-0">
            <div className="text-[10px] text-[var(--text-muted)]">{label}</div>
            <div className={cn('text-xs text-[var(--text-primary)] truncate', mono && 'font-mono tabular-nums')}>
                {value}
            </div>
        </div>
    );
}

function QuickToolBtn({
    icon: Icon,
    label,
    onClick,
}: {
    icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
    label: string;
    onClick: () => void;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            className="flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
        >
            <Icon className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
            <span className="truncate">{label}</span>
        </button>
    );
}
