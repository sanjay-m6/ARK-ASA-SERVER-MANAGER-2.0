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

    let mut is_ase_resolved = is_ase.unwrap_or(false);
    let mut raw_rows: Vec<(i64, String, String, i32, Option<String>, Option<u32>)> = Vec::new();
    let mut mod_map: std::collections::HashMap<i64, Vec<String>> = std::collections::HashMap::new();

    {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;

        if is_ase != Some(true) {
            if let Ok(mut stmt) = conn.prepare(
                "SELECT s.id, s.name, s.status, s.max_players, s.last_started, s.process_id
                 FROM servers s
                 WHERE s.cluster_id = ?1
                    OR s.id IN (SELECT server_id FROM cluster_servers WHERE cluster_id = ?1)
                 ORDER BY s.id ASC",
            ) {
                if let Ok(mut rows) = stmt.query([cluster_id]) {
                    while let Ok(Some(row)) = rows.next() {
                        raw_rows.push((
                            row.get(0).unwrap_or(0),
                            row.get(1).unwrap_or_default(),
                            row.get(2).unwrap_or_default(),
                            row.get(3).unwrap_or(0),
                            row.get(4).unwrap_or_default(),
                            row.get(5).unwrap_or_default(),
                        ));
                    }
                }
            }
        }

        if is_ase == Some(true) || (is_ase.is_none() && raw_rows.is_empty()) {
            if let Ok(mut stmt) = conn.prepare(
                "SELECT s.id, s.name, s.status, s.max_players, NULL AS last_started, s.process_id
                 FROM ase_servers s
                 WHERE s.cluster_id = ?1
                    OR CAST(s.cluster_id AS INTEGER) = ?1
                    OR s.id IN (SELECT server_id FROM ase_cluster_servers WHERE cluster_id = ?1)
                 ORDER BY s.id ASC",
            ) {
                if let Ok(mut rows) = stmt.query([cluster_id]) {
                    while let Ok(Some(row)) = rows.next() {
                        raw_rows.push((
                            row.get(0).unwrap_or(0),
                            row.get(1).unwrap_or_default(),
                            row.get(2).unwrap_or_default(),
                            row.get(3).unwrap_or(0),
                            row.get(4).unwrap_or_default(),
                            row.get(5).unwrap_or_default(),
                        ));
                    }
                }
            }
            if is_ase == Some(true) || !raw_rows.is_empty() {
                is_ase_resolved = true;
            }
        }

        let mod_table = if is_ase_resolved { "ase_mods" } else { "mods" };
        for (id, _, _, _, _, _) in &raw_rows {
            let mods: Vec<String> = conn
                .prepare(&format!("SELECT name FROM {} WHERE server_id = ?1 AND enabled = 1", mod_table))
                .ok()
                .and_then(|mut stmt| {
                    stmt.query_map([*id], |row| row.get::<_, String>(0))
                        .ok()
                        .map(|rows| rows.filter_map(|r| r.ok()).collect())
                })
                .unwrap_or_default();
            mod_map.insert(*id, mods);
        }
    }

    // Refresh process metrics once for all active PIDs
    let pids: Vec<sysinfo::Pid> = raw_rows
        .iter()
        .filter_map(|(_, _, _, _, _, pid)| pid.map(sysinfo::Pid::from_u32))
        .collect();

    let (metrics_by_pid, started_by_pid) = {
        let mut sys = state.sys.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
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
                let ram_pct = ((proc_info.memory() as f64 / total_memory) * 100.0).clamp(0.0, 100.0);
                metrics.insert(pid.as_u32(), (cpu_pct, ram_pct));
                started.insert(pid.as_u32(), proc_info.start_time() as i64);
            }
        }
        (metrics, started)
    };

    log::info!(
        "🔍 [DiscordPanel] get_cluster_servers_health for cluster {}: found {} servers (is_ase: {})",
        cluster_id,
        raw_rows.len(),
        is_ase_resolved
    );

    let mut servers = Vec::with_capacity(raw_rows.len());
    for (id, name, status, max_players, last_started, pid_opt) in raw_rows {
        let lookup_id = if is_ase_resolved { -id.abs() } else { id };
        let player_count = player_counts
            .get(&lookup_id)
            .copied()
            .or_else(|| if is_ase_resolved { player_counts.get(&id).copied() } else { None })
            .unwrap_or(0);

        let is_active = matches!(
            status.to_lowercase().as_str(),
            "running" | "online" | "starting"
        );

        let uptime: String = if !is_active {
            "Not running".to_string()
        } else if let Some(started_ts_str) = &last_started {
            if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(started_ts_str, "%Y-%m-%d %H:%M:%S") {
                format_uptime(chrono::Utc::now().timestamp() - dt.and_utc().timestamp())
            } else if let Some(start_epoch) = pid_opt.and_then(|p| started_by_pid.get(&p).copied()) {
                format_uptime(chrono::Utc::now().timestamp() - start_epoch)
            } else {
                "Online".to_string()
            }
        } else if let Some(start_epoch) = pid_opt.and_then(|p| started_by_pid.get(&p).copied()) {
            format_uptime(chrono::Utc::now().timestamp() - start_epoch)
        } else {
            "Online".to_string()
        };

        let (cpu_usage, ram_usage, fps) = if is_active {
            if let Some((cpu, ram)) = pid_opt.and_then(|p| metrics_by_pid.get(&p).copied()) {
                (cpu, ram, 0.0)
            } else {
                (0.0, 0.0, 0.0)
            }
        } else {
            (0.0, 0.0, 0.0)
        };

        let crashed = status.contains("crashed");
        let mods = mod_map.remove(&id).unwrap_or_default();

        servers.push(ServerHealthInfo {
            id,
            name,
            status,
            player_count,
            max_players,
            cpu_usage,
            ram_usage,
            fps,
            uptime,
            last_started,
            mods,
            crashed,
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
    resolve_player_infos(&state, active_sessions, cluster_id, server_id, is_ase)
}

/// Get Discord bridge status (supports both ASA and ASE bridges)
#[tauri::command]
pub async fn get_discord_bridge_status(
    state: State<'_, AppState>,
    cluster_id: i64,
    is_ase: Option<bool>,
) -> Result<serde_json::Value, String> {
    if is_ase == Some(true) {
        let cfg = state.ase_discord_bridge.get_config().await;
        if cfg.as_ref().map(|c| c.cluster_id) != Some(cluster_id) {
            return Err("ASE Discord bridge not configured for this cluster".to_string());
        }
        let status = state.ase_discord_bridge.get_status().await;
        return serde_json::to_value(status).map_err(|e| e.to_string());
    }

    let cfg = state.discord_bridge.get_config().await;
    if cfg.as_ref().map(|c| c.cluster_id) != Some(cluster_id) {
        if is_ase.is_none() {
            let ase_cfg = state.ase_discord_bridge.get_config().await;
            if ase_cfg.as_ref().map(|c| c.cluster_id) == Some(cluster_id) {
                let status = state.ase_discord_bridge.get_status().await;
                return serde_json::to_value(status).map_err(|e| e.to_string());
            }
        }
        return Err("Bridge not configured for this cluster".to_string());
    }

    let status = state.discord_bridge.get_status().await;
    serde_json::to_value(status).map_err(|e| e.to_string())
}
