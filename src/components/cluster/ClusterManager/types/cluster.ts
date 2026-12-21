import type { Cluster, Server, ServerType } from '../../../../types';

export type ClusterHealthTone =
    | 'healthy'
    | 'attention'
    | 'critical'
    | 'maintenance'
    | 'offline'
    | 'unknown';

export type NodeVisualStatus =
    | 'online'
    | 'offline'
    | 'starting'
    | 'updating'
    | 'crashed'
    | 'warning'
    | 'unknown';

export interface ServerHealthSnapshot {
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
    cpuAvailable?: boolean;
    ramAvailable?: boolean;
    playersAvailable?: boolean;
    processId?: number | null;
    lastBackup?: string | null;
    modCount?: number;
    modIds?: string[];
    mapName?: string;
    gamePort?: number;
    queryPort?: number;
    rconPort?: number;
    rconEnabled?: boolean;
    ipAddress?: string | null;
    installPath?: string;
    serverType?: string;
    ramBytes?: number | null;
    totalRamBytes?: number | null;
}

export interface ClusterNodeData {
    serverId: number;
    name: string;
    mapId: string;
    friendlyMapName: string;
    thumbnailUrl: string | null;
    isCustomThumbnail: boolean;
    isUnknownMap: boolean;
    mapAccentColor: string;
    statusRaw: string;
    visualStatus: NodeVisualStatus;
    serverType: ServerType;
    gamePort: number;
    queryPort: number;
    rconPort: number;
    rconEnabled: boolean;
    ipAddress: string | null;
    installPath: string;
    maxPlayers: number;
    players: number | null; // null = unavailable/unknown (never fake 0 when active and unreadable)
    cpuPercent: number | null;
    ramPercent: number | null;
    ramBytes: number | null;
    totalRamBytes: number | null;
    uptime: string;
    processId: number | null;
    lastStarted: string | null;
    lastBackup: string | null;
    mods: string[];
    modIds: string[];
    modCount: number;
    warningCount: number;
    criticalCount: number;
    version: string | null;
    outdated: boolean;
}

export interface NodePosition {
    x: number;
    y: number;
}

export type LayoutMode = 'auto' | 'manual';
export type ViewMode = 'map' | 'list';

export interface PersistedClusterLayout {
    positions: Record<string, NodePosition>;
    zoom: number;
    panX: number;
    panY: number;
    layoutMode: LayoutMode;
    locked: boolean;
}

export interface ClusterHealthCheckItem {
    id: string;
    serverId: number | null;
    serverName: string;
    severity: 'critical' | 'warning' | 'passed' | 'unable_to_verify';
    category: string;
    title: string;
    description: string;
    currentValue: string | null;
    expectedValue: string | null;
    suggestion: string | null;
    fixKind: string | null;
    settingsRoute: string | null;
}

export interface ClusterHealthReport {
    clusterId: number;
    clusterName: string;
    clusterPath: string;
    clusterIdString: string;
    checkedAt: string;
    criticalCount: number;
    warningCount: number;
    passedCount: number;
    unableToVerifyCount: number;
    checks: ClusterHealthCheckItem[];
}

export interface ClusterSyncDiffEntry {
    file: string;
    section: string;
    key: string;
    sourceValue: string;
    targetValue: string | null;
    action: 'add' | 'update';
}

export interface ClusterSyncTargetPreview {
    serverId: number;
    serverName: string;
    diffs: ClusterSyncDiffEntry[];
    modChanges: [string[], string[]] | null;
}

export interface ClusterSyncPreview {
    sourceServerId: number;
    sourceServerName: string;
    targets: ClusterSyncTargetPreview[];
    preservedKeysNote: string;
}

export interface ClusterSyncServerResult {
    serverId: number;
    serverName: string;
    success: boolean;
    backupCreated: boolean;
    changesApplied: number;
    error: string | null;
}

export interface ClusterBackupManifest {
    clusterId: number;
    clusterName: string;
    isAse: boolean;
    createdAt: string;
    label: string | null;
    serverNames: Record<string, string>;
    includeSaves: boolean;
    includeProfiles: boolean;
    includeTribes: boolean;
    includeConfigs: boolean;
    includeMods: boolean;
    includeSharedCluster: boolean;
    sharedClusterPath: string;
    sharedFileCount: number;
    totalFiles: number;
    sha256: string | null;
}

export interface ClusterBackupSummary {
    filePath: string;
    fileName: string;
    sizeBytes: number;
    createdAt: string;
    manifest: ClusterBackupManifest;
}

export interface ClusterRestorePreview {
    filePath: string;
    validArchive: boolean;
    error: string | null;
    manifest: ClusterBackupManifest | null;
    fileCount: number;
    serversRequiringStop: string[];
    sharedDataImpact: boolean;
    sampleEntries: string[];
}

export interface RollingRestartJobStatus {
    jobId: string;
    clusterId: number;
    isAse: boolean;
    state: 'running' | 'paused' | 'completed' | 'cancelled' | 'failed';
    currentServerId: number | null;
    currentServerName: string | null;
    currentStep: string;
    completedServerIds: number[];
    failedServers: [number, string][];
    order: number[];
    message: string;
}

export interface ClusterActivityEntry {
    id: string;
    timestamp: string;
    level: 'info' | 'success' | 'warning' | 'error';
    message: string;
    serverId?: number;
    serverName?: string;
}

export interface ClusterSelection {
    type: 'hub' | 'server';
    serverId?: number;
}

export interface ClusterManagerWorkspaceProps {
    engine: ServerType;
    servers: Server[];
    onRefreshServers: () => Promise<void> | void;
    clusters: Cluster[];
    isLoadingClusters: boolean;
    onRefreshClusters: () => Promise<void> | void;
    serverVersions?: Record<number, string>;
    isServerOutdated?: (serverId: number) => boolean;
}
