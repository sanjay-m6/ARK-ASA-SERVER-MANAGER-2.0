// Discord Control Panel Commands
// Extensions to commands/discord.rs for the premium control panel UI

use crate::AppState;
use tauri::State;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerHealthInfo {
    pub id: i64,
    pub name: String,
    pub status: String,
    pub player_count: i32,
    pub max_players: i32,
    pub cpu_usage: f64,
    pub ram_usage: f64,
    pub fps: f64,
    pub uptime: String,
    pub last_started: Option<String>,
    pub mods: Vec<String>,
    pub crashed: bool,
    // Extended topology inspector metadata (honest availability flags — no fake zeros)
    #[serde(default)]
    pub cpu_available: bool,
    #[serde(default)]
    pub ram_available: bool,
    #[serde(default)]
    pub players_available: bool,
    #[serde(default)]
    pub process_id: Option<u32>,
    #[serde(default)]
    pub last_backup: Option<String>,
    #[serde(default)]
    pub mod_count: usize,
    #[serde(default)]
    pub mod_ids: Vec<String>,
    #[serde(default)]
    pub map_name: String,
    #[serde(default)]
    pub game_port: u16,
    #[serde(default)]
    pub query_port: u16,
    #[serde(default)]
    pub rcon_port: u16,
    #[serde(default)]
    pub rcon_enabled: bool,
    #[serde(default)]
    pub ip_address: Option<String>,
    #[serde(default)]
    pub install_path: String,
    #[serde(default)]
    pub server_type: String,
    #[serde(default)]
    pub ram_bytes: Option<u64>,
    #[serde(default)]
    pub total_ram_bytes: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlayerInfoForPanel {
    pub steam_id: String,
    pub name: String,
    pub server_id: i64,
    pub level: i32,
    pub tribe: String,
    pub playtime_minutes: i32,
    pub location: String,
    pub ping: i32,
}

/// Get cluster servers with full health metrics
#[tauri::command]
pub async fn get_cluster_servers_health(
    state: State<'_, AppState>,
    cluster_id: i64,
    is_ase: Option<bool>,
) -> Result<Vec<ServerHealthInfo>, String> {
    // Get player counts before opening DB connection to avoid holding non-Send types across await
    let player_counts = state.player_intelligence.get_player_counts().await;

    struct RawServerRow {
        id: i64,
        name: String,
        status: String,
        max_players: i32,
        last_started: Option<String>,
        pid: Option<u32>,
        map_name: String,
        game_port: u16,
        query_port: u16,
        rcon_port: u16,
        rcon_enabled: bool,
        ip_address: Option<String>,
        install_path: String,
    }

    // Fetch DB metadata off the Tokio worker thread before refreshing process metrics
    let ah_db = state.app_handle.clone();
    let (is_ase_resolved, raw_rows, mut mod_map, mut mod_id_map, mut last_backup_map) =
        crate::services::discord::bridge_core::run_db_blocking(
            if is_ase == Some(true) { "ASE" } else { "ASA" },
            "cluster_servers_health_db",
            move || -> Result<_, String> {
                use tauri::Manager;
                let st = ah_db
                    .try_state::<AppState>()
                    .ok_or_else(|| "Application state unavailable".to_string())?;
                let mut is_ase_resolved = is_ase.unwrap_or(false);
                let mut raw_rows: Vec<RawServerRow> = Vec::new();
                let mut mod_map: std::collections::HashMap<i64, Vec<String>> = std::collections::HashMap::new();
                let mut mod_id_map: std::collections::HashMap<i64, Vec<String>> = std::collections::HashMap::new();
                let mut last_backup_map: std::collections::HashMap<i64, Option<String>> = std::collections::HashMap::new();

                let db = st.db.lock().map_err(|e| e.to_string())?;
                let conn = db.get_connection().map_err(|e| e.to_string())?;

                if is_ase != Some(true) {
                    if let Ok(mut stmt) = conn.prepare(
                        "SELECT s.id, s.name, s.status, s.max_players, s.last_started, s.process_id,
                                s.map_name, s.game_port, s.query_port, s.rcon_port, COALESCE(s.rcon_enabled, 1),
                                s.ip_address, s.install_path
                         FROM servers s
                         WHERE s.cluster_id = ?1
                            OR s.id IN (SELECT server_id FROM cluster_servers WHERE cluster_id = ?1)
                         ORDER BY s.id ASC",
                    ) {
                        if let Ok(mut rows) = stmt.query([cluster_id]) {
                            while let Ok(Some(row)) = rows.next() {
                                raw_rows.push(RawServerRow {
                                    id: row.get(0).unwrap_or(0),
                                    name: row.get(1).unwrap_or_default(),
                                    status: row.get(2).unwrap_or_default(),
                                    max_players: row.get(3).unwrap_or(0),
                                    last_started: row.get(4).unwrap_or_default(),
                                    pid: row.get(5).unwrap_or_default(),
                                    map_name: row.get(6).unwrap_or_default(),
                                    game_port: row.get(7).unwrap_or(7777),
                                    query_port: row.get(8).unwrap_or(27015),
                                    rcon_port: row.get(9).unwrap_or(27020),
                                    rcon_enabled: row.get::<_, i32>(10).unwrap_or(1) != 0,
                                    ip_address: row.get(11).unwrap_or_default(),
                                    install_path: row.get(12).unwrap_or_default(),
                                });
                            }
                        }
                    }
                }

                if is_ase == Some(true) || (is_ase.is_none() && raw_rows.is_empty()) {
                    if let Ok(mut stmt) = conn.prepare(
                        "SELECT s.id, s.name, s.status, s.max_players, NULL AS last_started, s.process_id,
                                s.map_name, s.port, s.query_port, s.rcon_port, s.install_path
                         FROM ase_servers s
                         WHERE s.cluster_id = ?1
                            OR CAST(s.cluster_id AS INTEGER) = ?1
                            OR s.id IN (SELECT server_id FROM ase_cluster_servers WHERE cluster_id = ?1)
                         ORDER BY s.id ASC",
                    ) {
                        if let Ok(mut rows) = stmt.query([cluster_id]) {
                            while let Ok(Some(row)) = rows.next() {
                                raw_rows.push(RawServerRow {
                                    id: row.get(0).unwrap_or(0),
                                    name: row.get(1).unwrap_or_default(),
                                    status: row.get(2).unwrap_or_default(),
                                    max_players: row.get(3).unwrap_or(0),
                                    last_started: row.get(4).unwrap_or_default(),
                                    pid: row.get(5).unwrap_or_default(),
                                    map_name: row.get(6).unwrap_or_default(),
                                    game_port: row.get(7).unwrap_or(7777),
                                    query_port: row.get(8).unwrap_or(27015),
                                    rcon_port: row.get(9).unwrap_or(27020),
                                    rcon_enabled: true,
                                    ip_address: None,
                                    install_path: row.get(10).unwrap_or_default(),
                                });
                            }
                        }
                    }
                    if is_ase == Some(true) || !raw_rows.is_empty() {
                        is_ase_resolved = true;
                    }
                }

                let mod_table = if is_ase_resolved { "ase_mods" } else { "mods" };
                let mod_id_col = if is_ase_resolved { "workshop_id" } else { "mod_id" };
                let backup_table = if is_ase_resolved { "ase_backups" } else { "backups" };
                for r in &raw_rows {
                    let mut mods: Vec<String> = Vec::new();
                    let mut mod_ids: Vec<String> = Vec::new();
                    if let Ok(mut stmt) = conn.prepare(&format!(
                        "SELECT name, {} FROM {} WHERE server_id = ?1 AND enabled = 1 ORDER BY load_order ASC",
                        mod_id_col, mod_table
                    )) {
                        if let Ok(mut rows) = stmt.query([r.id]) {
                            while let Ok(Some(row)) = rows.next() {
                                mods.push(row.get::<_, String>(0).unwrap_or_default());
                                mod_ids.push(row.get::<_, String>(1).unwrap_or_default());
                            }
                        }
                    }
                    mod_map.insert(r.id, mods);
                    mod_id_map.insert(r.id, mod_ids);

                    let last_bk: Option<String> = conn
                        .query_row(
                            &format!("SELECT MAX(created_at) FROM {} WHERE server_id = ?1", backup_table),
                            [r.id],
                            |row| row.get::<_, Option<String>>(0),
                        )
                        .ok()
                        .flatten();
                    last_backup_map.insert(r.id, last_bk);
                }

                Ok((is_ase_resolved, raw_rows, mod_map, mod_id_map, last_backup_map))
            },
        )
        .await??;

    // Refresh process metrics once for all active PIDs off the async worker pool
    let pids: Vec<sysinfo::Pid> = raw_rows
        .iter()
        .filter_map(|r| r.pid.map(sysinfo::Pid::from_u32))
        .collect();

    let app_handle_opt = Some(state.app_handle.clone());
    let (metrics_by_pid, started_by_pid, total_memory_bytes) =
        crate::services::discord::bridge_core::run_db_blocking("panel", "cluster_process_metrics", move || {
            use tauri::Manager;
            let Some(app_handle) = app_handle_opt else {
                return (std::collections::HashMap::new(), std::collections::HashMap::new(), 0u64);
            };
            let Some(st) = app_handle.try_state::<AppState>() else {
                return (std::collections::HashMap::new(), std::collections::HashMap::new(), 0u64);
            };
            let mut sys = st.sys.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            sys.refresh_memory();
            if !pids.is_empty() {
                sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&pids), true);
            }
            let num_cpus = sys.cpus().len().max(1) as f64;
            let total_memory = (sys.total_memory().max(1)) as f64;

            let mut metrics = std::collections::HashMap::new();
            let mut started = std::collections::HashMap::new();
            for pid in &pids {
                if let Some(proc_info) = sys.process(*pid) {
                    let cpu_pct = (proc_info.cpu_usage() as f64 / num_cpus).clamp(0.0, 100.0);
                    let mem_bytes = proc_info.memory();
                    let ram_pct = ((mem_bytes as f64 / total_memory) * 100.0).clamp(0.0, 100.0);
                    metrics.insert(pid.as_u32(), (cpu_pct, ram_pct, mem_bytes));
                    started.insert(pid.as_u32(), proc_info.start_time() as i64);
                }
            }
            (metrics, started, sys.total_memory())
        })
        .await
        .unwrap_or_default();

    log::info!(
        "🔍 [DiscordPanel] get_cluster_servers_health for cluster {}: found {} servers (is_ase: {})",
        cluster_id,
        raw_rows.len(),
        is_ase_resolved
    );

    let mut servers = Vec::with_capacity(raw_rows.len());
    for r in raw_rows {
        let lookup_id = if is_ase_resolved { -r.id.abs() } else { r.id };
        let player_count_opt = player_counts
            .get(&lookup_id)
            .copied()
            .or_else(|| if is_ase_resolved { player_counts.get(&r.id).copied() } else { None });
        let is_active = matches!(
            r.status.to_lowercase().as_str(),
            "running" | "online" | "starting"
        );
        let players_available = is_active && player_count_opt.is_some();
        let player_count = player_count_opt.unwrap_or(0);

        let uptime: String = if !is_active {
            "Not running".to_string()
        } else if let Some(started_ts_str) = &r.last_started {
            if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(started_ts_str, "%Y-%m-%d %H:%M:%S") {
                format_uptime(chrono::Utc::now().timestamp() - dt.and_utc().timestamp())
            } else if let Some(start_epoch) = r.pid.and_then(|p| started_by_pid.get(&p).copied()) {
                format_uptime(chrono::Utc::now().timestamp() - start_epoch)
            } else {
                "N/A".to_string()
            }
        } else if let Some(start_epoch) = r.pid.and_then(|p| started_by_pid.get(&p).copied()) {
            format_uptime(chrono::Utc::now().timestamp() - start_epoch)
        } else {
            "N/A".to_string()
        };

        let proc_metrics = if is_active {
            r.pid.and_then(|p| metrics_by_pid.get(&p).copied())
        } else {
            None
        };
        let (cpu_usage, ram_usage, ram_bytes, cpu_available, ram_available) = match proc_metrics {
            Some((cpu, ram, mem_bytes)) => (cpu, ram, Some(mem_bytes), true, true),
            None => (0.0, 0.0, None, false, false),
        };
        let fps = 0.0;

        let crashed = r.status.contains("crashed");
        let mods = mod_map.remove(&r.id).unwrap_or_default();
        let mod_ids = mod_id_map.remove(&r.id).unwrap_or_default();
        let mod_count = mod_ids.len();
        let last_backup = last_backup_map.remove(&r.id).flatten();

        servers.push(ServerHealthInfo {
            id: r.id,
            name: r.name,
            status: r.status,
            player_count,
            max_players: r.max_players,
            cpu_usage,
            ram_usage,
            fps,
            uptime,
            last_started: r.last_started,
            mods,
            crashed,
            cpu_available,
            ram_available,
            players_available,
            process_id: if is_active { r.pid } else { None },
            last_backup,
            mod_count,
            mod_ids,
            map_name: r.map_name,
            game_port: r.game_port,
            query_port: r.query_port,
            rcon_port: r.rcon_port,
            rcon_enabled: r.rcon_enabled,
            ip_address: r.ip_address,
            install_path: r.install_path,
            server_type: if is_ase_resolved { "ASE".to_string() } else { "ASA".to_string() },
            ram_bytes,
            total_ram_bytes: if ram_bytes.is_some() { Some(total_memory_bytes) } else { None },
        });
    }

    Ok(servers)
}

fn format_uptime(elapsed_secs: i64) -> String {
    let elapsed = elapsed_secs.max(0);
    let hours = elapsed / 3600;
    let minutes = (elapsed % 3600) / 60;
    format!("{}h {}m", hours, minutes)
}

fn resolve_player_infos(
    state: &AppState,
    active_sessions: Vec<(String, i64, String)>,
    cluster_id: i64,
    server_id: Option<i64>,
    is_ase: Option<bool>,
) -> Result<Vec<PlayerInfoForPanel>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;

    // Build set of server IDs belonging to this cluster/game to prevent cross-game leakage
    let mut allowed_ids: std::collections::HashSet<i64> = std::collections::HashSet::new();
    let check_ase = is_ase == Some(true);
    let table_sql = if check_ase {
        "SELECT id FROM ase_servers WHERE cluster_id = ?1 OR CAST(cluster_id AS INTEGER) = ?1 \
         UNION SELECT server_id FROM ase_cluster_servers WHERE cluster_id = ?1"
    } else {
        "SELECT id FROM servers WHERE cluster_id = ?1 \
         UNION SELECT server_id FROM cluster_servers WHERE cluster_id = ?1"
    };
    if let Ok(mut stmt) = conn.prepare(table_sql) {
        if let Ok(rows) = stmt.query_map([cluster_id], |row| row.get::<_, i64>(0)) {
            for id in rows.flatten() {
                allowed_ids.insert(if check_ase { -id.abs() } else { id });
            }
        }
    }

    let mut players = Vec::new();

    for (steam_id, sess_server_id, player_name) in active_sessions {
        if let Some(ase_flag) = is_ase {
            if ase_flag && sess_server_id >= 0 {
                continue;
            }
            if !ase_flag && sess_server_id < 0 {
                continue;
            }
        }
        if !allowed_ids.is_empty() && !allowed_ids.contains(&sess_server_id) {
            continue;
        }
        let normalized_id = sess_server_id.abs();
        if let Some(srv_id) = server_id {
            if normalized_id != srv_id.abs() {
                continue;
            }
        }

        // Get player stats
        let (level, tribe, playtime_minutes, location, ping) = conn
            .query_row(
                "SELECT COALESCE((SELECT json_extract(notes, '$.level') FROM player_stats WHERE steam_id = ?1), 1),
                        COALESCE((SELECT json_extract(notes, '$.tribe') FROM player_stats WHERE steam_id = ?1), ''),
                        COALESCE(total_playtime_minutes, 0),
                        COALESCE((SELECT json_extract(notes, '$.location') FROM player_stats WHERE steam_id = ?1), ''),
                        COALESCE((SELECT json_extract(notes, '$.ping') FROM player_stats WHERE steam_id = ?1), 0)
                 FROM player_stats WHERE steam_id = ?1",
                [&steam_id],
                |row| {
                    Ok((
                        row.get::<_, i32>(0).unwrap_or(1),
                        row.get::<_, String>(1).unwrap_or_default(),
                        row.get::<_, i32>(2).unwrap_or(0),
                        row.get::<_, String>(3).unwrap_or_default(),
                        row.get::<_, i32>(4).unwrap_or(0),
                    ))
                },
            )
            .unwrap_or((1, String::new(), 0, String::new(), 0));

        players.push(PlayerInfoForPanel {
            steam_id: steam_id.clone(),
            name: player_name,
            server_id: normalized_id,
            level,
            tribe,
            playtime_minutes,
            location,
            ping,
        });
    }

    Ok(players)
}

/// Get active players, optionally filtered by server & game type
#[tauri::command]
pub async fn get_active_players(
    state: State<'_, AppState>,
    cluster_id: i64,
    server_id: Option<i64>,
    is_ase: Option<bool>,
) -> Result<Vec<PlayerInfoForPanel>, String> {
    let active_sessions = state.player_intelligence.get_all_active_sessions().await;
    let ah_db = state.app_handle.clone();
    crate::services::discord::bridge_core::run_db_blocking(
        if is_ase == Some(true) { "ASE" } else { "ASA" },
        "resolve_player_infos",
        move || {
            use tauri::Manager;
            let st = ah_db
                .try_state::<AppState>()
                .ok_or_else(|| "Application state unavailable".to_string())?;
            resolve_player_infos(&st, active_sessions, cluster_id, server_id, is_ase)
        },
    )
    .await?
}

/// Get Discord bridge status (supports both ASA and ASE bridges).
/// Uses non-blocking health snapshots so IPC never hangs behind a config mutex or network call.
#[tauri::command]
pub async fn get_discord_bridge_status(
    state: State<'_, AppState>,
    cluster_id: i64,
    is_ase: Option<bool>,
) -> Result<serde_json::Value, String> {
    if is_ase == Some(true) {
        let snap = state.ase_discord_bridge.get_health_info();
        if snap.cluster_id != Some(cluster_id) {
            return Err("ASE Discord bridge not configured for this cluster".to_string());
        }
        let status = state.ase_discord_bridge.get_status().await;
        return serde_json::to_value(status).map_err(|e| e.to_string());
    }

    let snap = state.discord_bridge.get_health_info();
    if snap.cluster_id != Some(cluster_id) {
        if is_ase.is_none() {
            let ase_snap = state.ase_discord_bridge.get_health_info();
            if ase_snap.cluster_id == Some(cluster_id) {
                let status = state.ase_discord_bridge.get_status().await;
                return serde_json::to_value(status).map_err(|e| e.to_string());
            }
        }
        return Err("Bridge not configured for this cluster".to_string());
    }

    let status = state.discord_bridge.get_status().await;
    serde_json::to_value(status).map_err(|e| e.to_string())
}
