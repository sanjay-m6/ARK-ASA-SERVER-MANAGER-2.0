// TypeScript types for the application

export type ServerType = 'ASA' | 'ASE';

export type ServerStatus = 'stopped' | 'starting' | 'running' | 'crashed' | 'updating' | 'restarting' | 'online' | 'repairing' | 'startup_timeout' | 'unknown';

export interface ServerStartupProgressEvent {
    server_id: number;
    elapsed_seconds: number;
    startup_confirmed: boolean;
}

export interface Server {
    id: number;
    name: string;
    serverType: ServerType;
    installPath: string;
    status: ServerStatus;
    config: ServerConfig;
    ports: ServerPorts;
    rconConfig?: { enabled: boolean; password?: string; port?: number };
    ipAddress?: string;
    createdAt: string;
    lastStarted?: string;
    reachability?: 'Public' | 'LAN' | 'Unknown';
    autoStart?: boolean;
    autoStop?: boolean;
    intelligentMode?: boolean;
    startupDelay?: number;
    startupPriority?: number;
    battleye?: boolean;
    tags?: string[];
    colorBadge?: string;
}

export interface ServerPorts {
    gamePort: number;
    queryPort: number;
    rconPort: number;
    peerPort?: number;
    beaconPort?: number;
}

export interface ServerConfig {
    maxPlayers: number;
    serverPassword?: string;
    adminPassword: string;
    mapName: string;
    sessionName: string;
    motd?: string;
    customArgs?: string;
    custom_args?: string;

    // Cluster Integration
    clusterId?: string;
    clusterPath?: string;
    preventDownloadSurvivors?: boolean;
    preventDownloadItems?: boolean;
    preventDownloadDinos?: boolean;
    preventUploadSurvivors?: boolean;
    preventUploadItems?: boolean;
    preventUploadDinos?: boolean;

    // Structure & Events
    structure_damage_multiplier?: number;
    structure_resistance_multiplier?: number;
    structure_decay_multiplier?: number;
    override_structure_platform_prevention?: boolean;
    global_item_stack_size_multiplier?: number;
    custom_resource_harvesting_multiplier?: number;

    // Advanced Rates & Gameplay
    xp_multiplier?: number;
    harvest_amount_multiplier?: number;
    taming_speed_multiplier?: number;
    pve_mode?: boolean;
    allow_tek_suit_powers_in_genesis?: boolean;
}

export interface ProfileExportOptions {
    includeConfig: boolean;
    includePorts: boolean;
    includeMods: boolean;
    includeAutomation: boolean;
    includeCluster: boolean;
    includePasswords: boolean;
}

export interface ServerExportProfile {
    id: number;
    name: string;
    serverType: ServerType;
    installPath?: string;
    createdAt?: string;
    lastStarted?: string;
    tags?: string[];
    colorBadge?: string;
    ports?: ServerPorts;
    config?: Partial<ServerConfig>;
    autoStart?: boolean;
    autoStop?: boolean;
    intelligentMode?: boolean;
    startupDelay?: number;
    startupPriority?: number;
    battleye?: boolean;
    installedMods?: Array<{ id: string; name?: string; version?: string }>;
}

export interface ProfileExportBundle {
    version: string;
    exportedAt: string;
    appName: string;
    profileCount: number;
    optionsIncluded: ProfileExportOptions;
    profiles: ServerExportProfile[];
}

export interface ServerInstanceProfile {
    version: string;
    exportedAt: string;
    server: {
        name: string;
        serverType: ServerType;
        ports: ServerPorts;
        config: ServerConfig;
        autoStart?: boolean;
        autoStop?: boolean;
        intelligentMode?: boolean;
        battleye?: boolean;
        mods?: string[];
    };
}

export interface SystemInfo {
    cpuUsage: number;
    ramUsage: number;
    ramTotal: number;
    diskUsage: number;
    diskTotal: number;
}

export interface PerformanceMetrics {
    serverId: number;
    cpuUsage: number;
    memoryUsage: number;
    playerCount: number;
    uptime: number;
    timestamp: string;
}

export interface ModInfo {
    id: string;
    name: string;
    version?: string;
    author?: string;
    description?: string;
    thumbnailUrl?: string;
    downloads?: string;
    compatible?: boolean;
    workshopUrl?: string; // Legacy steam
    curseforge_url?: string; // New ASA
    serverType?: ServerType;
    enabled?: boolean;
    loadOrder?: number;
    isLocal?: boolean;
    lastUpdated?: string;
    last_updated?: string;
}

export interface ModUpdateInfo {
    modId: string;
    name: string;
    currentVersion?: string;
    latestVersion?: string;
    currentUpdatedAt?: string;
    latestUpdatedAt?: string;
    hasUpdate: boolean;
    thumbnailUrl?: string;
    curseforgeUrl?: string;
    author?: string;
}

export interface ServerModUpdateReport {
    serverId: number;
    totalMods: number;
    updatesAvailable: number;
    updatesAvailableCount?: number;
    updates_available?: number;
    checkedAt: string;
    mods: ModUpdateInfo[];
}

export interface PushModUpdatesResult {
    success: boolean;
    updatedModIds: string[];
    backedUpCount: number;
    serverRestarted: boolean;
    message: string;
}

export interface Backup {
    id: number;
    serverId: number;
    backupType: 'auto' | 'manual' | 'pre-update' | 'pre-restart';
    filePath: string;
    size: number;
    createdAt: string;
    includesConfigs: boolean;
    includesMods: boolean;
    includesSaves: boolean;
    includesCluster: boolean;
    verified?: boolean;
    label?: string;
    notes?: string;
    isProtected?: boolean;
    status?: string;
    hash?: string;
}

export interface BackupPolicy {
    serverId: number;
    enabled: boolean;
    intervalHours: number;
    retentionDays: number;
    retentionCount: number;
    storageQuotaGb: number;
    backupBeforeUpdate: boolean;
    backupBeforeRestart: boolean;
    compressionEnabled: boolean;
    cloudSyncEnabled: boolean;
    discordWebhook?: string;
    customBackupDir?: string;
}


export interface Cluster {
    id: number;
    name: string;
    serverIds: number[];
    clusterPath: string;
    clusterIdString?: string;
    createdAt: string;
}

export interface LogEntry {
    timestamp: string;
    level: 'info' | 'warning' | 'error' | 'debug';
    message: string;
    source?: string;
}

export interface ConfigTemplate {
    id: string;
    name: string;
    description: string;
    gameMode: 'PvE' | 'PvP' | 'RP' | 'Hardcore' | 'Beginner' | 'No-Meta';
    settings: Record<string, any>;
}

export interface ValidationResult {
    valid: boolean;
    errors: string[];
    warnings: string[];
}

export interface PlayerStats {
    steamId: string;
    displayName: string;
    firstSeen: string;
    lastSeen: string;
    totalPlaytimeMinutes: number;
    totalSessions: number;
    notes?: string;
    isWhitelisted: boolean;
    isBanned: boolean;
}

export interface PlayerSession {
    id: number;
    serverId: number;
    steamId: string;
    playerName: string;
    joinedAt: string;
    leftAt?: string;
}

export interface ClusterStatus {
    clusterId: number;
    clusterName: string;
    totalServers: number;
    runningServers: number;
    totalPlayers: number;
    serverStatuses: ServerStatusInfo[];
}

export interface ServerStatusInfo {
    serverId: number;
    serverName: string;
    status: ServerStatus;
    playerCount: number;
}

export type PluginStatus = 'enabled' | 'disabled' | 'error' | 'missing';

export interface PluginInfo {
    id: string;
    name: string;
    folderName: string;
    version?: string;
    description?: string;
    author?: string;
    enabled: boolean;
    installedPath: string;
    dependencies: string[];
    lastLoadedAt?: string;
    status: PluginStatus;
    statusMessage?: string;
}

export interface PluginScanResult {
    plugins: PluginInfo[];
    loaderInstalled: boolean;
    pluginsDir: string;
    launchExecutable: string;
    activePluginCount: number;
    apiLoaderEnabled: boolean;
    pdbMissing: boolean;
}

export interface AseInstalledMod {
    id: number;
    serverId: number;
    workshopId: string;
    name: string;
    version: string;
    installedAt: string;
    enabled: boolean;
    loadOrder: number;
    description?: string;
    author?: string;
    previewUrl?: string;
    cachedImageUrl?: string;
    workshopUrl?: string;
    subscribers?: number;
    fileSize?: number;
    timeUpdated?: number;
    timeCreated?: number;
    tags?: string[];
    modStatus?: string;
    downloadStatus?: string;
    healthStatus?: string;
    dependencies?: string[];
}

export interface WorkshopSearchResult {
    workshopId: string;
    title: string;
    description: string;
    previewUrl: string;
    subscriptions: number;
    fileSize: number;
    timeUpdated: number;
    author: string;
    workshopUrl: string;
    tags: string[];
}

export interface ModValidationReport {
    workshopId: string;
    isValid: boolean;
    issues: string[];
    fileCount: number;
    totalSize: number;
    modDir: string;
    hasUcas: boolean;
    hasUtoc: boolean;
    hasModFile: boolean;
    hasModInfo: boolean;
    hasModmetaInfo: boolean;
    hasAssets: boolean;
    hasActiveModsEntry: boolean;
    hasUnextractedZ: boolean;
}

export * from './boost.types';

export interface CrashIssue {
    id: string;
    severity: 'critical' | 'high' | 'warning' | 'info';
    title: string;
    description: string;
    fix: string;
}

export interface CrashDiagnosisReport {
    server_id: number;
    server_name: string;
    map_name: string;
    normalized_map: string;
    server_type: string;
    server_status: string;
    primary_cause: string;
    recommended_action: string;
    active_proxy_dlls: string[];
    quarantined_proxy_dlls: string[];
    pdb_missing: boolean;
    mod_cache_folder_count: number;
    mod_cache_size_bytes: number;
    save_file_count: number;
    total_save_size_bytes: number;
    primary_save_exists: boolean;
    log_tail: string[];
    fatal_error_lines: string[];
    cf_errors: string[];
    port_conflicts: boolean;
    issues: CrashIssue[];
}

export interface ServerRepairOptions {
    quarantine_proxy_dlls?: boolean;
    clear_mod_cache?: boolean;
    validate_steam_files?: boolean;
    wipe_wild_dinos?: boolean;
    launch_no_mods?: boolean;
    launch_after_repair?: boolean;
}


