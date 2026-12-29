// Frontend wrapper for Tauri commands
import { invoke } from '@tauri-apps/api/core';
import type {
    Server,
    SystemInfo,
    ModInfo,
    Backup,
    Cluster,
    ClusterStatus,
    ServerType,
    PlayerStats,
    PlayerSession,
    BoostProfile,
    AseBoostProfile,
    ServerConfig,
    ProfileExportOptions,
    ServerExportProfile,
    ProfileExportBundle,
    ServerModUpdateReport,
    PushModUpdatesResult,
    ModUpdateInfo,
} from '../types';

export type {
    Server,
    SystemInfo,
    ModInfo,
    Backup,
    Cluster,
    ClusterStatus,
    ServerType,
    PlayerStats,
    PlayerSession,
    ProfileExportOptions,
    ServerExportProfile,
    ProfileExportBundle,
    ServerModUpdateReport,
    PushModUpdatesResult,
    ModUpdateInfo,
};

// ============================================================================
// System Commands
// ============================================================================

export interface SystemHardwareSpecs {
    osName: string;
    osVersion: string;
    cpuBrand: string;
    cpuCores: number;
    ramTotalGb: number;
    ramFreeGb: number;
    activeAdapter: string;
    macAddress: string;
    localIp: string;
    destinationFreeGb: number;
    destinationTotalGb: number;
}

export async function getSystemInfo(): Promise<SystemInfo> {
    return await invoke('get_system_info');
}

export async function getInstallSystemSpecs(installPath: string): Promise<SystemHardwareSpecs> {
    return await invoke('get_install_system_specs', { installPath });
}

export async function selectFolder(title: string): Promise<string | null> {
    return await invoke('select_folder', { title });
}

export async function selectFile(title: string, extensions?: string[]): Promise<string | null> {
    return await invoke('select_file', { title, extensions });
}

export async function saveFileDialog(title: string, defaultName?: string, extensions?: string[]): Promise<string | null> {
    return await invoke('save_file_dialog', { title, defaultName: defaultName || null, extensions: extensions || null });
}

// File Manager commands
export async function readDirectory(path: string): Promise<any[]> {
    return await invoke('read_directory', { path });
}

export async function readFileContent(path: string): Promise<string> {
    return await invoke('read_file_content', { path });
}

export async function writeFileContent(path: string, content: string): Promise<void> {
    return await invoke('write_file_content', { path, content });
}

export async function getParentDirectory(path: string): Promise<string> {
    return await invoke('get_parent_directory', { path });
}

export async function getSetting(key: string): Promise<string | null> {
    return await invoke('get_setting', { key });
}

export async function setSetting(key: string, value: string): Promise<void> {
    return await invoke('set_setting', { key, value });
}

export async function checkIsAdmin(): Promise<boolean> {
    return await invoke('check_is_admin');
}

// ============================================================================
// SteamCMD Recovery Commands
// ============================================================================

export interface SteamCmdHealth {
    isHealthy: boolean;
    exeExists: boolean;
    exeSizeBytes: number;
    diskSpaceGb: number;
    hasStaleCache: boolean;
    installPath: string;
}

export async function repairSteamcmd(targetInstallPath?: string): Promise<string> {
    return await invoke('repair_steamcmd', {
        targetInstallPath: targetInstallPath || undefined,
    });
}

export async function clearSteamcmdCache(targetInstallPath?: string): Promise<void> {
    return await invoke('clear_steamcmd_cache', {
        targetInstallPath: targetInstallPath || undefined,
    });
}

export async function getSteamcmdHealth(): Promise<SteamCmdHealth> {
    return await invoke('get_steamcmd_health');
}

// ============================================================================
// Server Commands
// ============================================================================

export async function getAllServers(): Promise<Server[]> {
    return await invoke('get_all_servers');
}

export async function updateServerStatusInDb(serverId: number, status: string): Promise<void> {
    return await invoke('update_server_status_in_db', { serverId, status });
}

export async function getServerById(serverId: number): Promise<Server | null> {
    return await invoke('get_server_by_id', { serverId });
}

export async function syncServerFromIni(serverId: number): Promise<Server | null> {
    return await invoke('sync_server_from_ini', { serverId });
}

export async function getServerVersion(serverId: number): Promise<string> {
    return await invoke('get_server_version', { serverId });
}

export async function getLatestServerVersion(): Promise<string> {
    return await invoke('get_latest_server_version');
}

export interface ServerUpdateSettings {
    auto_update: boolean;
    update_on_start: boolean;
}

export async function getServerUpdateSettings(serverId: number): Promise<ServerUpdateSettings> {
    return await invoke('get_server_update_settings', { serverId });
}

export async function getAllServersUpdateSettings(): Promise<Record<number, ServerUpdateSettings>> {
    return await invoke('get_all_servers_update_settings');
}

export interface InstallServerParams {
    serverType: ServerType;
    installPath: string;
    name: string;
    sessionName?: string; // Public name shown in ARK server browser
    mapName: string;
    gamePort: number;
    queryPort: number;
    rconPort: number;
    pveMode?: boolean; // true = PvE, false = PvP
    crossplay?: boolean; // true = Enable crossplay for PC/Console players
    maxPlayers?: number;
    adminPassword?: string;
    serverPassword?: string;
    jobId?: string;
}

export async function installServer(params: InstallServerParams): Promise<Server> {
    return await invoke('install_server', {
        serverType: params.serverType,
        installPath: params.installPath,
        name: params.name,
        sessionName: params.sessionName ?? '',
        mapName: params.mapName,
        gamePort: params.gamePort,
        queryPort: params.queryPort,
        rconPort: params.rconPort,
        pveMode: params.pveMode ?? true,
        crossplay: params.crossplay ?? true,
        maxPlayers: params.maxPlayers ?? 70,
        adminPassword: params.adminPassword ?? '',
        serverPassword: params.serverPassword ?? '',
        jobId: params.jobId ?? null,
    });
}

export async function startServer(serverId: number, updateOnStart: boolean = false): Promise<void> {
    return await invoke('start_server', { serverId, updateOnStart });
}

export async function startServerNoMods(serverId: number): Promise<void> {
    return await invoke('start_server_no_mods', { serverId });
}

export async function stopServer(serverId: number): Promise<void> {
    return await invoke('stop_server', { serverId });
}

export async function forceStopServer(serverId: number): Promise<void> {
    return await invoke('force_stop_server', { serverId });
}

export async function restartServer(serverId: number, wipeDinos?: boolean): Promise<void> {
    return await invoke('restart_server', { serverId, wipeDinos });
}

export async function moveServer(serverId: number, newInstallPath: string, isAse: boolean = false): Promise<void> {
    return await invoke('move_server', { serverId, newInstallPath, isAse });
}

export async function clearModCache(serverId: number): Promise<string> {
    return await invoke('clear_mod_cache', { serverId });
}

export async function diagnoseModLoading(serverId: number): Promise<any> {
    return await invoke('diagnose_mod_loading', { serverId });
}

export interface ServerSaveInfo {
    has_saves: boolean;
    player_count: number;
    tribe_count: number;
    save_file_size: number;
    last_modified?: string;
}

export async function checkServerHasSaves(serverId: number): Promise<ServerSaveInfo> {
    return await invoke('check_server_has_saves', { serverId });
}

export async function deleteServer(serverId: number, deleteFiles: boolean = true): Promise<void> {
    return await invoke('delete_server', { serverId, deleteFiles });
}

export async function updateServer(serverId: number): Promise<boolean> {
    return await invoke('update_server', { serverId });
}

export async function cloneServer(serverId: number): Promise<Server> {
    return await invoke('clone_server', { sourceServerId: serverId });
}

export async function importServer(installPath: string, name: string, overrides?: Partial<ImportPreview>): Promise<Server> {
    return await invoke('import_server', { installPath, name, overrides: overrides || null });
}

export interface ImportPreview {
    mapName: string;
    sessionName: string;
    maxPlayers: number;
    gamePort: number;
    queryPort: number;
    rconPort: number;
    rconEnabled: boolean;
    adminPassword: string;
    serverPassword: string;
    ipAddress: string | null;
    activeMods: string;
    customArgs: string;
    clusterId: string;
    warnings: string[];
    // Diagnostic & Preview additions
    detectedCommand: string | null;
    sourceFiles: Record<string, string>;
    confidenceLevels: Record<string, string>;
    rawIniGus: string | null;
    rawIniGame: string | null;
    // New validation fields
    importedValues: Record<string, string>;
    missingSettings: string[];
    // Phase 3 Save Metadata
    playerCount: number;
    tribeCount: number;
    saveFileSize: number;
    saveLastModified: string | null;
    // Steam game client folder guard
    isGameClientInstall?: boolean;
    clientInstallMessage?: string | null;
}

export async function previewImportSettings(installPath: string, serverType: 'ASA' | 'ASE'): Promise<ImportPreview> {
    return await invoke('preview_import_settings', { installPath, serverType });
}

export async function importAseServer(installPath: string, name: string, overrides?: Partial<ImportPreview>): Promise<any> {
    return await invoke('import_ase_server', { installPath, name, overrides: overrides || null });
}

export async function toggleServerAutomation(serverId: number, toggleType: 'auto_start' | 'auto_stop' | 'intelligent_mode', enabled: boolean): Promise<void> {
    return await invoke('toggle_automation', { serverId, toggleType, enabled });
}

export async function importNonDedicatedSave(serverId: number, sourcePath: string, importType: 'file' | 'folder'): Promise<string> {
    return await invoke('import_non_dedicated_save', { serverId, sourcePath, importType });
}

export async function transferSettings(sourceServerId: number, targetServerId: number): Promise<void> {
    return await invoke('transfer_settings', { sourceServerId, targetServerId });
}

export async function extractSaveData(sourceServerId: number, targetServerId: number): Promise<void> {
    return await invoke('extract_save_data', { sourceServerId, targetServerId });
}

export interface UpdateServerSettingsParams {
    serverId: number;
    maxPlayers?: number;
    serverPassword?: string;
    adminPassword?: string;
    mapName?: string;
    sessionName?: string;
    gamePort?: number;
    queryPort?: number;
    rconPort?: number;
    ipAddress?: string;
    customArgs?: string;
}

export async function updateServerSettings(params: UpdateServerSettingsParams): Promise<void> {
    const payload: Record<string, any> = {
        server_id: params.serverId,
        serverId: params.serverId,
    };
    if (params.maxPlayers !== undefined) {
        payload.max_players = params.maxPlayers;
        payload.maxPlayers = params.maxPlayers;
    }
    if (params.serverPassword !== undefined) {
        payload.server_password = params.serverPassword;
        payload.serverPassword = params.serverPassword;
    }
    if (params.adminPassword !== undefined) {
        payload.admin_password = params.adminPassword;
        payload.adminPassword = params.adminPassword;
    }
    if (params.mapName !== undefined) {
        payload.map_name = params.mapName;
        payload.mapName = params.mapName;
    }
    if (params.sessionName !== undefined) {
        payload.session_name = params.sessionName;
        payload.sessionName = params.sessionName;
    }
    if (params.gamePort !== undefined) {
        payload.game_port = params.gamePort;
        payload.gamePort = params.gamePort;
    }
    if (params.queryPort !== undefined) {
        payload.query_port = params.queryPort;
        payload.queryPort = params.queryPort;
    }
    if (params.rconPort !== undefined) {
        payload.rcon_port = params.rconPort;
        payload.rconPort = params.rconPort;
    }
    if (params.ipAddress !== undefined) {
        payload.ip_address = params.ipAddress;
        payload.ipAddress = params.ipAddress;
    }
    if (params.customArgs !== undefined) {
        payload.custom_args = params.customArgs;
        payload.customArgs = params.customArgs;
    }

    await invoke('update_server_settings', payload);
    // Proactively trigger firewall rule creation for updated ports
    try {
        await invoke('create_firewall_rules', { serverId: params.serverId, server_id: params.serverId });
    } catch (e) {
        console.warn('Firewall auto-sync warning:', e);
    }
    // Notify custom event for real-time UI synchronization
    window.dispatchEvent(new CustomEvent('firewall-status-updated', { detail: { serverId: params.serverId } }));
}

export async function createFirewallRules(serverId: number): Promise<{ success: boolean; message: string; requiresAdmin: boolean }> {
    const res = await invoke<{ success: boolean; message: string; requiresAdmin: boolean }>('create_firewall_rules', { serverId });
    window.dispatchEvent(new CustomEvent('firewall-status-updated', { detail: { serverId } }));
    return res;
}

export async function createAllFirewallRules(): Promise<{ success: boolean; message: string; requiresAdmin: boolean }> {
    const res = await invoke<{ success: boolean; message: string; requiresAdmin: boolean }>('create_all_firewall_rules');
    window.dispatchEvent(new CustomEvent('firewall-status-updated'));
    return res;
}

export async function openInExplorer(path: string): Promise<void> {
    return await invoke('open_in_explorer', { path });
}

export async function checkServerReachability(port: number, protocol: string): Promise<'Public' | 'LAN' | 'Unknown' | 'Offline'> {
    return await invoke('check_server_reachability', { port, protocol });
}

export async function getServerLogs(serverId: number, installPath: string): Promise<any[]> {
    return await invoke('get_server_logs', { serverId, installPath });
}

export async function showServerConsole(serverId: number): Promise<void> {
    return await invoke('show_server_console', { serverId });
}

export async function debugDatabaseCheck(): Promise<string> {
    return await invoke('debug_database_check');
}

export interface PortConflict {
    port_type: string;
    port_number: number;
    conflicting_server_name: string | null;
    is_running: boolean;
}

export interface ConflictCheckResult {
    has_active_conflicts: boolean;
    has_inactive_conflicts: boolean;
    conflicts: PortConflict[];
}

export async function checkPortConflicts(serverId: number): Promise<ConflictCheckResult> {
    return await invoke('check_port_conflicts', { serverId });
}

// ============================================================================
// Mod Commands
// ============================================================================

export interface CurseForgeCategory {
    id: number;
    name: string;
    iconUrl?: string;
}

export async function getModCategories(): Promise<CurseForgeCategory[]> {
    return await invoke('get_mod_categories');
}

export async function searchMods(
    query: string,
    serverType: ServerType,
    categoryId?: number,
    sortField?: number,
    sortOrder?: string,
    page?: number
): Promise<ModInfo[]> {
    return await invoke('search_mods', {
        query,
        serverType,
        categoryId: categoryId || null,
        sortField: sortField || null,
        sortOrder: sortOrder || null,
        page: page ?? 0
    });
}

export async function getModDescription(modId: string): Promise<string> {
    return await invoke('get_mod_description', { modId });
}

export async function getModScreenshots(modId: string): Promise<string[]> {
    return await invoke('get_mod_screenshots', { modId });
}

export async function installMod(serverId: number, modInfo: ModInfo): Promise<void> {
    return await invoke('install_mod', { serverId, modInfo });
}

export async function getInstalledMods(serverId: number): Promise<ModInfo[]> {
    return await invoke('get_installed_mods', { serverId });
}

export async function uninstallMod(serverId: number, modId: string): Promise<void> {
    return await invoke('uninstall_mod', { serverId, modId });
}

export async function updateModOrder(serverId: number, modIds: string[]): Promise<void> {
    return await invoke('update_mod_order', { serverId, modIds });
}

export async function toggleMod(serverId: number, modId: string, enabled: boolean): Promise<void> {
    return await invoke('toggle_mod', { serverId, modId, enabled });
}

export async function toggleAllMods(serverId: number, enabled: boolean): Promise<void> {
    return await invoke('toggle_all_mods', { serverId, enabled });
}

export interface ModValidationResult {
    valid: boolean;
    mod_id: string;
    error?: string;
}

export interface ModConfigPreview {
    ini_section: string;
    startup_command: string;
    mod_count: number;
    validation_errors: string[];
}

export async function validateModIds(modIds: string[]): Promise<ModValidationResult[]> {
    return await invoke('validate_mod_ids', { modIds });
}

export async function generateModConfig(serverId: number): Promise<ModConfigPreview> {
    return await invoke('generate_mod_config', { serverId });
}

export async function applyModsToServer(serverId: number): Promise<ModConfigPreview> {
    return await invoke('apply_mods_to_server', { serverId });
}

export async function getModInstallInstructions(): Promise<string[]> {
    return await invoke('get_mod_install_instructions');
}

export async function hardcoreRetryMods(serverId: number): Promise<void> {
    return await invoke('hardcore_retry_mods', { serverId });
}

export async function copyModsToServer(sourceServerId: number, targetServerId: number): Promise<void> {
    return await invoke('copy_mods_to_server', { sourceServerId, targetServerId });
}

export async function checkServerModUpdates(serverId: number): Promise<ServerModUpdateReport> {
    return await invoke('check_server_mod_updates', { serverId });
}

export async function pushModUpdates(
    serverId: number,
    modIds: string[] = [],
    restartServer: boolean = true,
    warningMinutes?: number
): Promise<PushModUpdatesResult> {
    return await invoke('push_mod_updates', {
        serverId,
        modIds,
        restartServer,
        warningMinutes: warningMinutes ?? null,
    });
}

// Mod Conflict Scanner
export interface ModConflict {
    mod_a_id: string;
    mod_a_name: string;
    mod_b_id: string;
    mod_b_name: string;
    reason: string;
    severity: 'critical' | 'warning' | 'info';
}

export async function checkModConflicts(serverId: number): Promise<ModConflict[]> {
    return await invoke('check_mod_conflicts', { serverId });
}

// Modpack Export / Import
export interface ModpackImportResult {
    modpack_name: string;
    total_mods: number;
    installed_count: number;
    skipped_count: number;
    failed_ids: string[];
}

export async function exportModpack(serverId: number, modpackName: string): Promise<string> {
    return await invoke('export_modpack', { serverId, modpackName });
}

export async function importModpack(serverId: number, modpackJson: string): Promise<ModpackImportResult> {
    return await invoke('import_modpack', { serverId, modpackJson });
}

// Ban-list Sync
export interface BanlistSyncResult {
    new_bans_added: number;
    total_bans: number;
    source_url: string;
}

export async function syncBanlist(serverId: number, url: string): Promise<BanlistSyncResult> {
    return await invoke('sync_banlist', { serverId, url });
}

// Tribe Log Viewer
export interface TribeLogEntry {
    timestamp: string;
    day: number;
    event_type: string;
    message: string;
    raw_line: string;
}

export interface TribeLogResult {
    server_name: string;
    entries: TribeLogEntry[];
    total_parsed: number;
    total_lines: number;
}

export async function getTribeLogs(serverId: number, limit?: number): Promise<TribeLogResult> {
    return await invoke('get_tribe_logs', { serverId, limit: limit || null });
}

// ============================================================================
// Community Commands
// ============================================================================

export interface SupportTicket {
    id: number;
    discordUser_id?: string;
    steamId?: string;
    issueText: string;
    status: 'open' | 'in_progress' | 'resolved' | 'closed';
    adminNotes?: string;
    createdAt: string;
    resolvedAt?: string;
}

export interface DiscordUser {
    discordId: string;
    steamId: string;
    discordUsername: string;
    linkedAt: string;
}

export interface PointsUpdateResult {
    success: boolean;
    newBalance: number;
    error?: string;
}

export async function getSupportTickets(statusFilter?: string): Promise<SupportTicket[]> {
    return await invoke('get_support_tickets', { statusFilter: statusFilter || null });
}

export async function updateTicketStatus(ticketId: number, status: string, adminNotes?: string): Promise<boolean> {
    return await invoke('update_ticket_status', { ticketId, status, adminNotes: adminNotes || null });
}

export async function getDiscordUsers(): Promise<DiscordUser[]> {
    return await invoke('get_discord_users');
}

export async function addPlayerPoints(steamId: string, points: number): Promise<PointsUpdateResult> {
    return await invoke('add_player_points', { steamId, points });
}

// ============================================================================
// Config Commands
// ============================================================================

export async function readConfig(serverId: number, configType: string): Promise<string> {
    return await invoke('read_config', { serverId, configType });
}

export async function saveConfig(serverId: number, configType: string, content: string, overwrite: boolean = false): Promise<void> {
    return await invoke('save_config', { serverId, configType, content, overwrite });
}

// ============================================================================
// Backup Commands
// ============================================================================

export async function createBackup(serverId: number, backupType: 'auto' | 'manual' | 'pre-update'): Promise<Backup> {
    return await invoke('create_backup', { serverId, backupType });
}

export async function getBackups(serverId: number): Promise<Backup[]> {
    return await invoke('get_backups', { serverId });
}

export async function restoreBackup(backupId: number): Promise<void> {
    return await invoke('restore_backup', { backupId });
}

export async function deleteBackup(backupId: number): Promise<void> {
    return await invoke('delete_backup', { backupId });
}

export async function verifyBackup(backupId: number): Promise<boolean> {
    return await invoke('verify_backup', { backupId });
}

export async function getBackupContents(backupId: number): Promise<string[]> {
    return await invoke('get_backup_contents', { backupId });
}

// ============================================================================
// Cluster Commands
// ============================================================================

export interface DiscoveredClusterFolder {
    name: string;
    path: string;
    exists_in_db: boolean;
}

export async function scanExistingClusters(searchRoot?: string): Promise<DiscoveredClusterFolder[]> {
    return await invoke('scan_existing_clusters', { searchRoot: searchRoot || null });
}

export async function createCluster(name: string, serverIds: number[], clusterPath?: string, clusterIdString?: string, autoLinkExisting?: boolean): Promise<Cluster> {
    return await invoke('create_cluster', { name, serverIds, clusterPath: clusterPath || null, clusterIdString: clusterIdString || null, autoLinkExisting: autoLinkExisting || false });
}

export async function getClusters(): Promise<Cluster[]> {
    return await invoke('get_clusters');
}

export async function deleteCluster(clusterId: number): Promise<void> {
    return await invoke('delete_cluster', { clusterId });
}

export async function updateCluster(clusterId: number, name?: string, newPath?: string, clusterIdString?: string, moveData?: boolean): Promise<void> {
    return await invoke('update_cluster', { clusterId, name: name || null, newPath: newPath || null, clusterIdString: clusterIdString || null, moveData: moveData || false });
}

export async function addServerToCluster(clusterId: number, serverId: number): Promise<void> {
    return await invoke('add_server_to_cluster', { clusterId, serverId });
}

export async function removeServerFromCluster(clusterId: number, serverId: number): Promise<void> {
    return await invoke('remove_server_from_cluster', { clusterId, serverId });
}

export async function validateClusterPath(path: string): Promise<{ valid: boolean; error?: string }> {
    return await invoke('validate_cluster_path', { path });
}

export async function getClusterStatus(clusterId: number): Promise<ClusterStatus> {
    return await invoke('get_cluster_status', { clusterId });
}

export async function startCluster(clusterId: number, delaySeconds?: number): Promise<void> {
    return await invoke('start_cluster', { clusterId, delaySeconds: delaySeconds || null });
}

export async function startServersStaggered(serverIds: number[], delaySeconds?: number): Promise<void> {
    return await invoke('start_servers_staggered', { serverIds, delaySeconds: delaySeconds || null });
}

export async function stopCluster(clusterId: number): Promise<void> {
    return await invoke('stop_cluster', { clusterId });
}

export async function restartCluster(clusterId: number, delaySeconds?: number): Promise<void> {
    return await invoke('restart_cluster', { clusterId, delaySeconds: delaySeconds || null });
}

export async function toggleClusterCrossChat(clusterId: number, enabled: boolean): Promise<void> {
    return await invoke('toggle_cluster_cross_chat', { clusterId, enabled });
}

export async function getClusterCrossChatStatus(clusterId: number): Promise<boolean> {
    return await invoke('get_cluster_cross_chat_status', { clusterId });
}

export interface ClusterCrossChatConfig {
    mode?: 'lacc' | 'asa_api' | 'native';
    host: string;
    user: string;
    pass: string;
    dbName: string;
    port: number;
    fetchInterval: number;
    debug: boolean;
    hideWorldSaveNotifs?: boolean;
    serverAliases?: Record<string, string>;
    isPluginInstalled?: boolean;
    isLaccInstalled?: boolean;
}

export async function getClusterCrossChatConfig(clusterId: number): Promise<ClusterCrossChatConfig> {
    return await invoke('get_cluster_cross_chat_config', { clusterId });
}

export async function saveClusterCrossChatConfig(clusterId: number, config: ClusterCrossChatConfig): Promise<void> {
    return await invoke('save_cluster_cross_chat_config', { clusterId, config });
}

export async function applyLaccModToCluster(clusterId: number): Promise<number> {
    return await invoke('apply_lacc_mod_to_cluster', { clusterId });
}

export async function installCrosschatAscendedPlugin(clusterId: number, config: ClusterCrossChatConfig): Promise<number> {
    return await invoke('install_crosschat_ascended_plugin', { clusterId, config });
}

export async function testMysqlConnection(host: string, port: number): Promise<boolean> {
    return await invoke('test_mysql_connection', { host, port });
}

export interface ClusterValidationIssue {
    server_id: number;
    server_name: string;
    level: 'error' | 'warning';
    message: string;
}

export interface ClusterValidationResult {
    cluster_id: number;
    cluster_name: string;
    cluster_path: string;
    issues: ClusterValidationIssue[];
}

export async function validateClusterConfiguration(clusterId: number): Promise<ClusterValidationResult> {
    return await invoke('validate_cluster_configuration', { clusterId });
}

// ============================================================================
// Discord Bridge Commands
// ============================================================================

export interface DiscordBridgeConfig {
    cluster_id: number;
    enabled: boolean;
    bot_token: string;
    guild_id: string;
    channel_id: string;
    admin_channel_id: string;
    admin_role_ids: string[];
    moderator_role_ids: string[];
    game_to_discord: boolean;
    discord_to_game: boolean;
    server_list_enabled: boolean;
    server_list_channel_id: string;
    server_list_message_id: string;
    player_list_enabled: boolean;
    player_list_channel_id: string;
    player_list_message_id: string;
    show_tribe_names: boolean;
    show_playtime: boolean;
    notifications_channel_id?: string;
    notify_player_join_leave?: boolean;
    notify_server_crashes?: boolean;
    notify_server_recovery?: boolean;
    notify_scheduled_restarts?: boolean;
    notify_backup_completion?: boolean;
    notify_performance_alerts?: boolean;
    notify_mod_watchdog?: boolean;
    notify_anti_cheat?: boolean;
    status_update_interval?: number;
}

export async function saveDiscordBridgeConfig(config: DiscordBridgeConfig): Promise<void> {
    return await invoke('save_discord_bridge_config', { config });
}

export async function getDiscordBridgeConfig(clusterId: number): Promise<DiscordBridgeConfig | null> {
    return await invoke('get_discord_bridge_config', { clusterId });
}

export async function testDiscordConnection(botToken: string, channelId: string): Promise<string> {
    return await invoke('test_discord_bridge_connection', { botToken, channelId }); // Use correct backend command name
}

export async function generateBotInviteUrl(botToken: string): Promise<string> {
    return await invoke('generate_bot_invite_url', { botToken });
}

export async function startDiscordBridge(): Promise<void> {
    return await invoke('start_discord_bridge');
}

export async function stopDiscordBridge(): Promise<void> {
    return await invoke('stop_discord_bridge');
}

export async function sendDiscordStatusUpdate(): Promise<void> {
    return await invoke('send_discord_status_update');
}

export interface DiscordPlayerLink {
    discord_user_id: string;
    steam_id: string;
    player_name?: string;
    cluster_id: number;
    linked_at: string;
    verified: boolean;
}

export async function getDiscordPlayerLinks(clusterId?: number): Promise<DiscordPlayerLink[]> {
    return await invoke('get_discord_player_links', { clusterId: clusterId || null });
}

export async function unlinkDiscordPlayer(discordUserId: string): Promise<void> {
    return await invoke('unlink_discord_player', { discordUserId });
}

export interface DiscordAuditLogEntry {
    id: number;
    discordUserId: string;
    discordUsername: string;
    guildId: string;
    serverId: number | null;
    actionType: string;
    details: string | null;
    result: string;
    errorMessage: string | null;
    createdAt: string;
}

export async function getDiscordAuditLogs(limit?: number): Promise<DiscordAuditLogEntry[]> {
    return await invoke('get_discord_audit_logs', { limit: limit || null });
}

export async function clearDiscordAuditLogs(): Promise<void> {
    return await invoke('clear_discord_audit_logs');
}

export interface DiscordDiagnosticsInfo {
    isRunning: boolean;
    gatewayConnected: boolean;
    commandsProcessed: number;
    uptimeSeconds: number;
    guildId: string;
    statusChannelId: string;
    playerChannelId: string;
    crossChatChannelId: string;
    alertsChannelId: string;
    adminChannelId: string;
    pendingActionsCount: number;
    linkedPlayersCount: number;
}

export async function getDiscordDiagnostics(clusterId: number): Promise<DiscordDiagnosticsInfo> {
    return await invoke('get_discord_diagnostics', { clusterId });
}

export async function triggerDiscordSetup(
    clusterId: number,
    guildId: string,
    isAse: boolean = false
): Promise<Record<string, unknown>> {
    return await invoke('trigger_discord_setup', { clusterId, guildId, isAse });
}

export async function refreshDiscordDashboard(clusterId?: number, isAse: boolean = false): Promise<void> {
    return await invoke('refresh_discord_dashboard', { clusterId: clusterId || null, isAse });
}

export async function measureDiscordGatewayPing(): Promise<number> {
    return await invoke('measure_discord_gateway_ping');
}

export async function sendDiscordHubMessage(
    clusterId: number,
    isAse: boolean,
    message: string
): Promise<string> {
    return await invoke('send_discord_hub_message', { clusterId, isAse, message });
}

export async function getDiscordRateLimitConfig(clusterId: number): Promise<[number, number] | null> {
    return await invoke('get_discord_rate_limit_config', { clusterId });
}

export async function setDiscordRateLimitConfig(clusterId: number, maxMessagesPerWindow: number, windowSeconds: number): Promise<void> {
    return await invoke('set_discord_rate_limit_config', { clusterId, maxMessagesPerWindow, windowSeconds });
}

export interface ServerHealthInfo {
    id: number;
    name: string;
    status: string;
    playerCount: number;
    maxPlayers: number;
    cpuUsage: number;
    ramUsage: number;
    fps: number;
    uptime: string;
    lastStarted?: string;
    mods: string[];
    crashed: boolean;
}

export interface PlayerInfoForPanel {
    steam_id: string;
    name: string;
    server_id: number;
    level: number;
    tribe: string;
    playtime_minutes: number;
    location: string;
    ping: number;
}

export async function getClusterServersHealth(clusterId: number, isAse?: boolean): Promise<ServerHealthInfo[]> {
    return await invoke('get_cluster_servers_health', { clusterId, isAse: isAse ?? null });
}

export async function getActivePlayers(clusterId: number, serverId?: number, isAse?: boolean): Promise<PlayerInfoForPanel[]> {
    return await invoke('get_active_players', { clusterId, serverId: serverId || null, isAse: isAse ?? null });
}

export async function getDiscordBridgeStatus(clusterId: number, isAse?: boolean): Promise<any> {
    return await invoke('get_discord_bridge_status', { clusterId, isAse: isAse ?? null });
}



// ============================================================================

export async function getPlayerStats(steamId: string): Promise<PlayerStats> {
    return await invoke('get_player_stats', { steamId });
}

export async function getAllPlayers(limit?: number, offset?: number): Promise<PlayerStats[]> {
    return await invoke('get_all_players', { limit, offset });
}

export async function getPlayerSessions(steamId: string, limit?: number): Promise<PlayerSession[]> {
    return await invoke('get_player_sessions', { steamId, limit });
}

export async function updatePlayerNotes(steamId: string, notes?: string): Promise<void> {
    return await invoke('update_player_notes', { steamId, notes });
}

export async function setPlayerWhitelist(steamId: string, whitelisted: boolean): Promise<void> {
    return await invoke('set_player_whitelist', { steamId, whitelisted });
}

export async function setPlayerBan(steamId: string, banned: boolean): Promise<void> {
    return await invoke('set_player_ban', { steamId, banned });
}

export async function searchPlayers(query: string): Promise<PlayerStats[]> {
    return await invoke('search_players', { query });
}

// ============================================================================
// Plugin Commands
// ============================================================================

import type { PluginInfo, PluginScanResult } from '../types';

// ============================================================================
// Plugin Commands
// ============================================================================

export async function checkPluginStatus(serverId: number, pluginName: string): Promise<boolean> {
    return await invoke('check_plugin_status', { serverId, pluginName });
}

export async function checkAsaApiInstalled(serverId: number): Promise<boolean> {
    return await invoke('check_asa_api_installed', { serverId });
}

export async function installAsaApi(serverId: number): Promise<string> {
    return await invoke('install_asa_api', { serverId });
}

export async function getPluginDirectory(serverId: number): Promise<string> {
    return await invoke('get_plugin_directory', { serverId });
}

export async function selectPluginArchive(): Promise<string | null> {
    return await invoke('select_plugin_zip');
}

export async function importPluginArchive(serverId: number, archivePath: string): Promise<PluginInfo> {
    return await invoke('import_plugin_archive', { serverId, archivePath });
}

export async function scanPlugins(serverId: number): Promise<PluginScanResult> {
    return await invoke('scan_plugins', { serverId });
}

export async function uninstallPlugin(serverId: number, pluginId: string): Promise<void> {
    return await invoke('uninstall_plugin', { serverId, pluginId });
}

export async function togglePlugin(serverId: number, folderName: string, enabled: boolean): Promise<void> {
    return await invoke('toggle_plugin', { serverId, folderName, enabled });
}

export async function setAllPluginsEnabled(serverId: number, enabled: boolean): Promise<void> {
    return await invoke('set_all_plugins_enabled', { serverId, enabled });
}

export async function openPluginFolder(serverId: number): Promise<void> {
    return await invoke('open_plugin_folder', { serverId });
}

export async function createDefaultPlugin(serverId: number): Promise<PluginInfo> {
    return await invoke('create_default_plugin', { serverId });
}

export async function toggleApiLoader(serverId: number, enabled: boolean): Promise<void> {
    return await invoke('toggle_api_loader', { serverId, enabled });
}



// ============================================================================
// Optimization Commands
// ============================================================================

export async function optimizeMemory(): Promise<void> {
    return await invoke('optimize_memory');
}

export async function setProcessPriority(high: boolean): Promise<void> {
    return await invoke('set_process_priority', { high });
}

export async function toggleEcoMode(enable: boolean): Promise<void> {
    return await invoke('toggle_eco_mode', { enable });
}

export async function getEcoModeState(): Promise<boolean> {
    return await invoke<boolean>('get_eco_mode_state');
}

// ============================================================================
// Anti-Cheat Commands
// ============================================================================

export interface AntiCheatConfig {
    enabled: boolean;
    sensitivity: number;
    actions: {
        log_only: boolean;
        kick_enabled: boolean;
        ban_enabled: boolean;
        discord_alert: boolean;
    };
    mesh_protection: {
        enabled: boolean;
        threshold: number;
        notify_player: boolean;
    };
    command_protection: {
        enabled: boolean;
        blacklisted_commands: string[];
        whitelist_admin_ids: string[];
    };
}

export interface ViolationEvent {
    server_id: number;
    player_name: string;
    steam_id: string;
    violation_type: string;
    severity: number;
    details: string;
    timestamp: number;
}

export async function getAntiCheatConfig(serverId: number): Promise<AntiCheatConfig> {
    return await invoke('get_anti_cheat_config', { serverId });
}

export async function saveAntiCheatConfig(serverId: number, config: AntiCheatConfig): Promise<void> {
    return await invoke('save_anti_cheat_config', { serverId, config });
}

export async function getAntiCheatLogs(serverId: number, limit: number = 50): Promise<ViolationEvent[]> {
    return await invoke('get_anti_cheat_logs', { serverId, limit });
}

// ============================================================================
// Scheduler Settings
// ============================================================================

export interface SchedulerSettings {
    serverId: number;
    mode: 'basic' | 'advanced' | 'disabled';
    basicIntervalHours: number;
    basicWarningMinutes: string;
    nextRunBasic?: string | null;
    // Advanced fields
    advancedTime?: string | null;
    advancedDays?: string | null;
    advancedWarningMinutes?: string | null;
    advancedShutdown?: boolean;
    advancedBackup?: boolean;
    advancedUpdate?: boolean;
    advancedRestart?: boolean;
    advancedDinoWipe?: boolean;
    watchdogEnabled?: boolean;
}

export interface ScheduledTask {
    id: number;
    serverId: number;
    taskName?: string;
    taskType: string;
    cronExpression: string;
    command?: string;
    message?: string;
    preWarningMinutes: number;
    enabled: boolean;
    lastRun?: string;
}

export async function getSchedulerSettings(serverId: number): Promise<SchedulerSettings> {
    return await invoke('get_scheduler_settings', { serverId });
}

export async function saveSchedulerSettings(settings: SchedulerSettings): Promise<void> {
    return await invoke('save_scheduler_settings', { settings });
}

export async function getScheduledTasks(serverId: number): Promise<ScheduledTask[]> {
    return await invoke('get_scheduled_tasks', { serverId });
}

export async function createScheduledTask(
    serverId: number,
    taskName: string | null,
    taskType: string,
    cronExpression: string,
    command: string | null,
    message: string | null,
    preWarningMinutes: number
): Promise<void> {
    return await invoke('create_scheduled_task', {
        request: {
            serverId,
            taskName,
            taskType,
            cronExpression,
            command,
            message,
            preWarningMinutes,
        }
    });
}

export async function toggleScheduledTask(taskId: number, enabled: boolean): Promise<void> {
    return await invoke('toggle_scheduled_task', { taskId, enabled });
}

export async function deleteScheduledTask(taskId: number): Promise<void> {
    return await invoke('delete_scheduled_task', { taskId });
}

// ============================================================================
// Auto-Start System Commands
// ============================================================================

export async function getAutoStartConfig(): Promise<any> {
    return await invoke('get_auto_start_config');
}

export async function setAutoStartConfig(config: any): Promise<void> {
    return await invoke('set_auto_start_config', { config });
}

export async function setServerStartupConfig(serverId: number, delay: number, priority: number): Promise<void> {
    return await invoke('set_server_startup_config', { serverId, delay, priority });
}

// --- ASE Cluster Commands ---

export async function createAseCluster(name: string, serverIds: number[], clusterDir?: string): Promise<Cluster> {
    return await invoke('create_ase_cluster', { name, serverIds, clusterDir: clusterDir || null });
}

export async function getAseClusters(): Promise<Cluster[]> {
    return await invoke('get_ase_clusters');
}

export async function deleteAseCluster(clusterId: number): Promise<void> {
    return await invoke('delete_ase_cluster', { clusterId });
}

export async function updateAseCluster(clusterId: number, name?: string, newPath?: string, moveData?: boolean): Promise<void> {
    return await invoke('update_ase_cluster', { clusterId, name: name || null, newPath: newPath || null, moveData: moveData || false });
}

export async function addServerToAseCluster(clusterId: number, serverId: number): Promise<void> {
    return await invoke('add_ase_server_to_cluster', { clusterId, serverId });
}

export async function removeServerFromAseCluster(clusterId: number, serverId: number): Promise<void> {
    return await invoke('remove_ase_server_from_cluster', { clusterId, serverId });
}

export async function getAseClusterStatus(clusterId: number): Promise<ClusterStatus> {
    return await invoke('get_ase_cluster_status', { clusterId });
}

export async function startAseCluster(clusterId: number): Promise<void> {
    return await invoke('start_ase_cluster', { clusterId });
}

export async function stopAseCluster(clusterId: number): Promise<void> {
    return await invoke('stop_ase_cluster', { clusterId });
}

export async function restartAseCluster(clusterId: number): Promise<void> {
    return await invoke('restart_ase_cluster', { clusterId });
}

export async function toggleAseClusterCrossChat(clusterId: number, enabled: boolean): Promise<void> {
    return await invoke('toggle_ase_cluster_cross_chat', { clusterId, enabled });
}

export async function getAseClusterCrossChatStatus(clusterId: number): Promise<boolean> {
    return await invoke('get_ase_cluster_cross_chat_status', { clusterId });
}

export async function validateAseClusterConfiguration(clusterId: number): Promise<ClusterValidationResult> {
    return await invoke('validate_ase_cluster_configuration', { clusterId });
}



// --- ASE Discord Bridge ---
export async function saveAseDiscordBridgeConfig(config: DiscordBridgeConfig): Promise<void> {
    return await invoke('save_ase_discord_bridge_config', { config });
}

export async function getAseDiscordBridgeConfig(clusterId: number): Promise<DiscordBridgeConfig | null> {
    return await invoke('get_ase_discord_bridge_config', { clusterId });
}

export async function testAseDiscordBridgeConnection(botToken: string, channelId: string): Promise<string> {
    return await invoke('test_ase_discord_bridge_connection', { botToken, channelId });
}

export async function startAseDiscordBridge(): Promise<void> {
    return await invoke('start_ase_discord_bridge');
}

export async function stopAseDiscordBridge(): Promise<void> {
    return await invoke('stop_ase_discord_bridge');
}

export async function getAseDiscordRateLimitConfig(clusterId: number): Promise<[number, number] | null> {
    return await invoke('get_ase_discord_rate_limit_config', { clusterId });
}

export async function setAseDiscordRateLimitConfig(clusterId: number, maxMessages: number, windowSeconds: number): Promise<void> {
    return await invoke('set_ase_discord_rate_limit_config', { clusterId, maxMessages, windowSeconds });
}

// ============================================================================
// Boost (Seasonal Events) Commands
// ============================================================================

export async function getBoostProfiles(serverId: number): Promise<BoostProfile[]> {
    return await invoke('get_boost_profiles', { serverId });
}

export async function saveBoostProfile(profile: BoostProfile): Promise<void> {
    return await invoke('save_boost_profile', { profile });
}

export async function deleteBoostProfile(id: number): Promise<void> {
    return await invoke('delete_boost_profile', { id });
}

export async function getActiveBoostProfile(serverId: number): Promise<BoostProfile | null> {
    return await invoke('get_active_boost_profile', { serverId });
}

export async function activateBoostProfile(serverId: number, id: number): Promise<void> {
    return await invoke('activate_boost_profile', { serverId, id });
}

export async function deactivateBoostProfile(serverId: number): Promise<void> {
    return await invoke('deactivate_boost_profile', { serverId });
}

// ASE Boost Commands
export async function getAseBoostProfiles(serverId: number): Promise<AseBoostProfile[]> {
    return await invoke('get_ase_boost_profiles', { serverId });
}

export async function saveAseBoostProfile(profile: AseBoostProfile): Promise<void> {
    return await invoke('save_ase_boost_profile', { profile });
}

export async function deleteAseBoostProfile(id: number): Promise<void> {
    return await invoke('delete_ase_boost_profile', { id });
}

export async function getActiveAseBoostProfile(serverId: number): Promise<AseBoostProfile | null> {
    return await invoke('get_active_ase_boost_profile', { serverId });
}

export async function activateAseBoostProfile(serverId: number, id: number): Promise<void> {
    return await invoke('activate_ase_boost_profile', { serverId, id });
}

export async function deactivateAseBoostProfile(serverId: number): Promise<void> {
    return await invoke('deactivate_ase_boost_profile', { serverId });
}

// ============================================================================
// Server Instance Profile Export / Import Utilities
// ============================================================================

export async function exportServerProfiles(
    servers: Server[],
    options: ProfileExportOptions
): Promise<string> {
    const exportedProfiles: ServerExportProfile[] = [];

    for (const s of servers) {
        const profile: ServerExportProfile = {
            id: s.id,
            name: s.name,
            serverType: s.serverType,
            installPath: s.installPath,
            createdAt: s.createdAt,
            lastStarted: s.lastStarted,
            tags: s.tags,
            colorBadge: s.colorBadge,
        };

        if (options.includePorts && s.ports) {
            profile.ports = s.ports;
        }

        if (options.includeConfig && s.config) {
            const configCopy: Partial<ServerConfig> = { ...s.config };
            if (!options.includePasswords) {
                delete configCopy.adminPassword;
                delete configCopy.serverPassword;
            }
            if (!options.includeCluster) {
                delete configCopy.clusterId;
                delete configCopy.clusterPath;
            }
            profile.config = configCopy;
        }

        if (options.includeAutomation) {
            profile.autoStart = s.autoStart;
            profile.autoStop = s.autoStop;
            profile.intelligentMode = s.intelligentMode;
            profile.startupDelay = s.startupDelay;
            profile.startupPriority = s.startupPriority;
            profile.battleye = s.battleye;
        }

        if (options.includeMods) {
            try {
                const installedMods = await getInstalledMods(s.id);
                profile.installedMods = installedMods.map(m => ({
                    id: m.id,
                    name: m.name,
                    version: m.version,
                }));
            } catch (e) {
                console.warn(`Could not fetch installed mods for server ${s.name} (${s.id}):`, e);
                profile.installedMods = [];
            }
        }

        exportedProfiles.push(profile);
    }

    const bundle: ProfileExportBundle = {
        version: '2.0',
        exportedAt: new Date().toISOString(),
        appName: 'ARK Server Manager 2.0',
        profileCount: exportedProfiles.length,
        optionsIncluded: options,
        profiles: exportedProfiles,
    };

    return JSON.stringify(bundle, null, 2);
}

export async function saveProfilesToFile(jsonContent: string, defaultFilename: string = 'ark_server_profiles.json'): Promise<boolean> {
    try {
        const filePath = await saveFileDialog('Save Server Profiles', defaultFilename, ['json']);
        if (filePath) {
            await writeFileContent(filePath, jsonContent);
            return true;
        }
        return false;
    } catch (err) {
        console.warn('Native save dialog failed or cancelled, fallback to browser download:', err);
        const blob = new Blob([jsonContent], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = defaultFilename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        return true;
    }
}

export async function exportServerInstanceProfile(server: Server): Promise<string> {
    return exportServerProfiles([server], {
        includeConfig: true,
        includePorts: true,
        includeMods: true,
        includeAutomation: true,
        includeCluster: true,
        includePasswords: false,
    });
}

export async function cancelInstallation(
    jobId: string,
    deleteFiles: boolean = false,
    clearCache: boolean = false
): Promise<void> {
    return await invoke('cancel_installation', {
        jobId,
        deleteFiles,
        clearCache,
    });
}

// RCON Commands
export async function rconBroadcast(serverId: number, message: string): Promise<string> {
    return await invoke('rcon_broadcast', { serverId, message });
}

export async function rconCommand(serverId: number, command: string): Promise<string> {
    return await invoke('rcon_send_command', { serverId, command });
}

// Crash Doctor & Map Recovery
export async function diagnoseServerCrash(serverId: number): Promise<import('../types').CrashDiagnosisReport> {
    return await invoke('diagnose_server_crash', { serverId });
}

export async function repairAndRecoverServer(
    serverId: number,
    options?: import('../types').ServerRepairOptions
): Promise<string> {
    return await invoke('repair_and_recover_server', { serverId, options });
}

// Official Maps Auto-Sync Commands
export async function getOfficialMaps(): Promise<import('../data/officialMapsMerge').OfficialMapRecord[]> {
    return await invoke('get_official_maps');
}

export async function syncOfficialMaps(
    force = true
): Promise<import('../data/officialMapsMerge').OfficialMapSyncResult> {
    return await invoke('sync_official_maps', { force });
}

// ============================================================================
// Global Notifications, Tray Alerts & Scheduled Reminders
// ============================================================================

export async function getNotificationPreferences(): Promise<import('../types/notifications').NotificationPreferences> {
    return await invoke('get_notification_preferences');
}

export async function saveNotificationPreferences(
    preferences: import('../types/notifications').NotificationPreferences
): Promise<import('../types/notifications').NotificationPreferences> {
    return await invoke('save_notification_preferences', { preferences });
}

export async function getNotifications(
    limit = 80
): Promise<import('../types/notifications').AppNotification[]> {
    return await invoke('get_notifications', { limit });
}

export async function markNotificationRead(notificationId: number): Promise<void> {
    return await invoke('mark_notification_read', { notificationId });
}

export async function markAllNotificationsRead(): Promise<void> {
    return await invoke('mark_all_notifications_read');
}

export async function clearNotifications(): Promise<void> {
    return await invoke('clear_notifications');
}

export async function emitGlobalNotification(params: {
    title: string;
    message: string;
    category?: string;
    severity?: string;
    source?: string;
    serverId?: number | null;
    serverName?: string | null;
    actionRoute?: string | null;
}): Promise<import('../types/notifications').AppNotification | null> {
    return await invoke('emit_global_notification', {
        title: params.title,
        message: params.message,
        category: params.category ?? null,
        severity: params.severity ?? null,
        source: params.source ?? null,
        serverId: params.serverId ?? null,
        serverName: params.serverName ?? null,
        actionRoute: params.actionRoute ?? null,
    });
}

export async function sendTestNotification(): Promise<import('../types/notifications').AppNotification | null> {
    return await invoke('send_test_notification');
}

export async function previewDailySummary(): Promise<import('../types/notifications').DailySummarySnapshot> {
    return await invoke('preview_daily_summary');
}

export async function triggerDailySummaryNow(): Promise<import('../types/notifications').AppNotification | null> {
    return await invoke('trigger_daily_summary_now');
}

export async function getReminders(): Promise<import('../types/notifications').AppReminder[]> {
    return await invoke('get_reminders');
}

export async function createReminder(
    request: import('../types/notifications').CreateReminderRequest
): Promise<import('../types/notifications').AppReminder> {
    return await invoke('create_reminder', { request });
}

export async function updateReminder(
    id: number,
    request: import('../types/notifications').CreateReminderRequest
): Promise<import('../types/notifications').AppReminder> {
    return await invoke('update_reminder', { id, request });
}

export async function toggleReminder(id: number, enabled: boolean): Promise<void> {
    return await invoke('toggle_reminder', { id, enabled });
}

export async function deleteReminder(id: number): Promise<void> {
    return await invoke('delete_reminder', { id });
}



