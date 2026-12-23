// RCON Commands for ASA Server Manager
// Exposes RCON functionality to the frontend

use crate::models::{RconPlayer, RconResponse};
use crate::services::rcon::RconService;
use tauri::State;

pub struct RconState(pub RconService);

/// Connect to a server's RCON
#[tauri::command]
pub async fn rcon_connect(
    state: State<'_, RconState>,
    server_id: i64,
    address: String,
    port: u16,
    password: String,
) -> Result<RconResponse, String> {
    let service = &state.inner().0;
    // Sanitize any corrupted ?ServerPassword= suffixes from the database
    let clean_password = password
        .split("?ServerPassword=")
        .next()
        .unwrap_or(&password)
        .to_string();
    service
        .connect(server_id, &address, port, &clean_password)
        .await
}

/// Disconnect from a server's RCON
#[tauri::command]
pub async fn rcon_disconnect(
    state: State<'_, RconState>,
    server_id: i64,
) -> Result<RconResponse, String> {
    let service = &state.inner().0;
    service.disconnect(server_id).await
}

/// Send a raw RCON command
#[tauri::command]
pub async fn rcon_send_command(
    app: tauri::AppHandle,
    state: State<'_, RconState>,
    server_id: i64,
    command: String,
) -> Result<RconResponse, String> {
    let trimmed_cmd = command.trim();
    let is_exit_cmd = trimmed_cmd.eq_ignore_ascii_case("DoExit")
        || trimmed_cmd.eq_ignore_ascii_case("Quit");
    if is_exit_cmd {
        use tauri::Manager;
        if let Some(guardian) = app.try_state::<crate::services::guardian::GuardianState>() {
            let guard = guardian.0.lock().await;
            guard.mark_as_stopping(server_id).await;
        }
        if let Some(state) = app.try_state::<crate::AppState>() {
            state.process_manager.set_pending_stop_reason(server_id, crate::services::process_manager::StopReason::UserAction);
        }
    }
    if trimmed_cmd.eq_ignore_ascii_case("wilddinodestroy")
        || trimmed_cmd.eq_ignore_ascii_case("destroywilddinos")
        || trimmed_cmd.eq_ignore_ascii_case("wipe_dinos")
        || trimmed_cmd.eq_ignore_ascii_case("dino_wipe")
    {
        let service = &state.inner().0;
        let _ = service.send_command(server_id, "cheat DestroyWildDinos").await;
        return service.send_command(server_id, "DestroyWildDinos").await;
    }

    let service = &state.inner().0;
    let res = service.send_command(server_id, &command).await;
    if is_exit_cmd && res.is_err() {
        use tauri::Manager;
        if let Some(guardian) = app.try_state::<crate::services::guardian::GuardianState>() {
            guardian.0.lock().await.clear_stopping(server_id).await;
        }
        if let Some(state) = app.try_state::<crate::AppState>() {
            state.process_manager.clear_pending_stop_reason(server_id);
        }
    }
    res
}

/// Get list of online players
#[tauri::command]
pub async fn rcon_get_players(
    state: State<'_, RconState>,
    server_id: i64,
) -> Result<Vec<RconPlayer>, String> {
    let service = &state.inner().0;
    service.get_players(server_id).await
}

/// Broadcast a message to all players
#[tauri::command]
pub async fn rcon_broadcast(
    state: State<'_, RconState>,
    server_id: i64,
    message: String,
) -> Result<RconResponse, String> {
    let service = &state.inner().0;
    service.broadcast(server_id, &message).await
}

/// Kick a player from the server
#[tauri::command]
pub async fn rcon_kick_player(
    state: State<'_, RconState>,
    server_id: i64,
    steam_id: String,
    reason: Option<String>,
) -> Result<RconResponse, String> {
    let service = &state.inner().0;
    service
        .kick_player(server_id, &steam_id, reason.as_deref())
        .await
}

/// Ban a player from the server
#[tauri::command]
pub async fn rcon_ban_player(
    state: State<'_, RconState>,
    server_id: i64,
    steam_id: String,
) -> Result<RconResponse, String> {
    let service = &state.inner().0;
    service.ban_player(server_id, &steam_id).await
}

/// Unban a player
#[tauri::command]
pub async fn rcon_unban_player(
    state: State<'_, RconState>,
    server_id: i64,
    steam_id: String,
) -> Result<RconResponse, String> {
    let service = &state.inner().0;
    service.unban_player(server_id, &steam_id).await
}

/// Save the world
#[tauri::command]
pub async fn rcon_save_world(
    state: State<'_, RconState>,
    server_id: i64,
) -> Result<RconResponse, String> {
    let service = &state.inner().0;
    service.save_world(server_id).await
}

/// Destroy all wild dinos
#[tauri::command]
pub async fn rcon_destroy_wild_dinos(
    state: State<'_, RconState>,
    server_id: i64,
) -> Result<RconResponse, String> {
    let service = &state.inner().0;
    service.destroy_wild_dinos(server_id).await
}

/// Set the time of day
#[tauri::command]
pub async fn rcon_set_time(
    state: State<'_, RconState>,
    server_id: i64,
    hour: u8,
    minute: u8,
) -> Result<RconResponse, String> {
    let service = &state.inner().0;
    service.set_time(server_id, hour, minute).await
}

/// Send a private message to a player
#[tauri::command]
pub async fn rcon_message_player(
    state: State<'_, RconState>,
    server_id: i64,
    steam_id: String,
    message: String,
) -> Result<RconResponse, String> {
    let service = &state.inner().0;
    service.message_player(server_id, &steam_id, &message).await
}

/// Check if RCON is connected to a server
#[tauri::command]
pub async fn rcon_is_connected(
    state: State<'_, RconState>,
    server_id: i64,
) -> Result<bool, String> {
    let service = &state.inner().0;
    Ok(service.is_connected(server_id).await)
}

#[tauri::command]
pub async fn start_log_stream(
    state: State<'_, crate::AppState>,
    server_id: i64,
) -> Result<(), String> {
    // 1. Ensure log watcher is watching the server's logs
    let needs_watch = !state.log_watcher.is_watching(server_id);

    if needs_watch {
        let install_path: String = {
            let db = state.db.lock().map_err(|e| e.to_string())?;
            let conn = db.get_connection().map_err(|e| e.to_string())?;
            conn.query_row(
                if server_id < 0 { "SELECT install_path FROM ase_servers WHERE id = -?1" }
                else { "SELECT install_path FROM servers WHERE id = ?1" },
                [server_id],
                |row| row.get(0),
            )
            .map_err(|e| format!("Failed to find server install path in DB: {}", e))?
        };
        
        let has_mods = server_id > 0 && {
            let db = state.db.lock().map_err(|e| e.to_string())?;
            let conn = db.get_connection().map_err(|e| e.to_string())?;
            conn.query_row(
                "SELECT COUNT(*) FROM mods WHERE server_id = ?1 AND enabled = 1",
                [server_id],
                |row| row.get::<_, i64>(0)
            ).map(|count| count > 0).unwrap_or(false)
        };

        state.log_watcher.start_watching(server_id, std::path::PathBuf::from(install_path), has_mods)?;
    }

    state.log_watcher.enable_streaming(server_id);
    Ok(())
}

#[tauri::command]
pub async fn stop_log_stream(
    state: State<'_, crate::AppState>,
    server_id: i64,
) -> Result<(), String> {
    state.log_watcher.disable_streaming(server_id);
    if server_id < 0 {
        state.log_watcher.stop_watching(server_id);
    }
    Ok(())
}

#[tauri::command]
pub async fn rcon_execute_cluster_command(
    state: State<'_, RconState>,
    server_ids: Vec<i64>,
    command: String,
) -> Result<std::collections::HashMap<i64, RconResponse>, String> {
    let service = &state.inner().0;
    let mut futures = Vec::new();
    for id in server_ids {
        let cmd = command.clone();
        futures.push(async move {
            let res = service.send_command(id, &cmd).await;
            (id, res)
        });
    }
    let results = futures_util::future::join_all(futures).await;
    let mut map = std::collections::HashMap::new();
    for (id, res) in results {
        match res {
            Ok(resp) => {
                map.insert(id, resp);
            }
            Err(e) => {
                map.insert(id, RconResponse {
                    success: false,
                    message: format!("Error: {}", e),
                    data: None,
                });
            }
        }
    }
    Ok(map)
}

fn find_files_recursive(dir: &std::path::Path, extension: &str, max_depth: usize) -> Vec<std::path::PathBuf> {
    let mut results = Vec::new();
    if max_depth == 0 || !dir.is_dir() {
        return results;
    }

    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                results.extend(find_files_recursive(&path, extension, max_depth - 1));
            } else if path.is_file() && path.extension().and_then(|s| s.to_str()).map(|ext| ext.eq_ignore_ascii_case(extension)).unwrap_or(false) {
                results.push(path);
            }
        }
    }
    results
}

#[derive(serde::Serialize, serde::Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SaveValidationInfo {
    pub last_modified: String,
    #[serde(rename = "file_size_bytes", alias = "file_size")]
    pub file_size_bytes: u64,
    pub file_name: String,
    pub exists: bool,
    pub integrity_ok: bool,
    pub error_message: Option<String>,
}

#[tauri::command]
pub async fn rcon_validate_save(
    state: State<'_, crate::AppState>,
    server_id: i64,
) -> Result<SaveValidationInfo, String> {
    let db = state
        .db
        .lock()
        .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
    let conn = db
        .get_connection()
        .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;

    // Query server details
    let (install_path_str, _map_name): (String, String) = if server_id > 0 {
        conn.query_row(
            "SELECT install_path, map_name FROM servers WHERE id = ?1",
            [server_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|e| format!("ASA Server not found: {}", e))?
    } else {
        conn.query_row(
            "SELECT install_path, map_name FROM ase_servers WHERE id = ?1",
            [-server_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|e| format!("ASE Server not found: {}", e))?
    };

    let install_path = std::path::PathBuf::from(install_path_str);
    
    // Check possible saved folders in ShooterGame/Saved (including map subfolders like TheIsland_WP)
    let candidate_dirs = [
        install_path.join("ShooterGame/Saved/SavedArks"),
        install_path.join("ShooterGame/Saved/SavedArksLocal"),
        install_path.join("ShooterGame/Saved/SaveGames"),
        install_path.join("ShooterGame/Saved"),
    ];

    let mut latest_file: Option<(std::time::SystemTime, u64, String)> = None;

    for dir in &candidate_dirs {
        if dir.exists() {
            let ark_files = find_files_recursive(dir, "ark", 4);
            for path in ark_files {
                if let Ok(metadata) = std::fs::metadata(&path) {
                    if let Ok(modified) = metadata.modified() {
                        let size = metadata.len();
                        let name = path.file_name().and_then(|s| s.to_str()).unwrap_or("").to_string();
                        if size > 0 {
                            if let Some((best_time, _, _)) = latest_file {
                                if modified > best_time {
                                    latest_file = Some((modified, size, name));
                                }
                            } else {
                                latest_file = Some((modified, size, name));
                            }
                        }
                    }
                }
            }
        }
    }

    if let Some((modified, size, name)) = latest_file {
        let datetime: chrono::DateTime<chrono::Utc> = modified.into();
        let is_ok = size > 1024;
        Ok(SaveValidationInfo {
            last_modified: datetime.to_rfc3339(),
            file_size_bytes: size,
            file_name: name,
            exists: true,
            integrity_ok: is_ok,
            error_message: if is_ok { None } else { Some("Save file size is unusually small (< 1KB).".to_string()) },
        })
    } else {
        Ok(SaveValidationInfo {
            last_modified: "".to_string(),
            file_size_bytes: 0,
            file_name: "".to_string(),
            exists: false,
            integrity_ok: false,
            error_message: Some("No valid world save (.ark) file found in Saved directory.".to_string()),
        })
    }
}

/// Automatically resolve SteamID/EOS/Platform IDs of players to their internal 9-digit UE4/UE5 Player IDs by parsing their .arkprofile save files.
#[tauri::command]
pub async fn rcon_resolve_player_ids(
    state: State<'_, crate::AppState>,
    server_id: i64,
    platform_ids: Vec<String>,
) -> Result<std::collections::HashMap<String, u64>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;

    let install_path_str: String = if server_id > 0 {
        conn.query_row(
            "SELECT install_path FROM servers WHERE id = ?1",
            [server_id],
            |row| row.get(0),
        ).map_err(|e| format!("ASA Server not found: {}", e))?
    } else {
        conn.query_row(
            "SELECT install_path FROM ase_servers WHERE id = ?1",
            [-server_id],
            |row| row.get(0),
        ).map_err(|e| format!("ASE Server not found: {}", e))?
    };

    let install_path = std::path::PathBuf::from(install_path_str);
    let candidate_dirs = [
        install_path.join("ShooterGame/Saved/SavedArks"),
        install_path.join("ShooterGame/Saved/SavedArksLocal"),
        install_path.join("ShooterGame/Saved/SaveGames"),
        install_path.join("ShooterGame/Saved"),
    ];

    let mut resolved = std::collections::HashMap::new();
    let lower_req_ids: Vec<String> = platform_ids.iter().map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty()).collect();

    for dir in &candidate_dirs {
        if !dir.exists() {
            continue;
        }
        let profile_files = find_files_recursive(dir, "arkprofile", 4);
        for path in profile_files {
            if let Some(file_stem) = path.file_stem().and_then(|s| s.to_str()) {
                let stem_str = file_stem.to_string();
                let stem_lower = stem_str.to_lowercase();
                
                let matches = lower_req_ids.is_empty() 
                    || lower_req_ids.contains(&stem_lower)
                    || lower_req_ids.iter().any(|req| stem_lower.contains(req) || req.contains(&stem_lower));

                if matches {
                    if let Ok(data) = std::fs::read(&path) {
                        if let Some(player_id) = parse_player_id_from_bytes(&data) {
                            resolved.insert(stem_str.clone(), player_id);
                            for req in &platform_ids {
                                if req.trim().eq_ignore_ascii_case(&stem_str) {
                                    resolved.insert(req.clone(), player_id);
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(resolved)
}

/// Helper function to extract PlayerDataID (the internal UE4/UE5 Player ID) from binary data of .arkprofile
fn parse_player_id_from_bytes(data: &[u8]) -> Option<u64> {
    let patterns = [b"PlayerDataID".as_slice(), b"PlayerID".as_slice()];
    
    for pattern_name in patterns {
        if let Some(pos_name) = data.windows(pattern_name.len()).position(|w| w == pattern_name) {
            let search_slice = &data[pos_name..];
            for type_pattern in [b"UInt64Property".as_slice(), b"Int64Property".as_slice()] {
                if let Some(pos_type_offset) = search_slice.windows(type_pattern.len()).position(|w| w == type_pattern) {
                    let pos_type = pos_name + pos_type_offset;
                    let type_end = pos_type + type_pattern.len();
                    
                    let mut null_pos = type_end;
                    while null_pos < data.len() && data[null_pos] != 0 {
                        null_pos += 1;
                    }
                    let after_null = null_pos + 1;
                    
                    if after_null + 8 + 4 + 1 + 8 <= data.len() {
                        let value_size = i64::from_le_bytes(data[after_null..after_null+8].try_into().ok()?);
                        if value_size == 8 {
                            let id_bytes = data[after_null + 8 + 4 + 1..after_null + 8 + 4 + 1 + 8].try_into().ok()?;
                            let id = u64::from_le_bytes(id_bytes);
                            if id > 0 {
                                return Some(id);
                            }
                        }
                    }
                }
            }
        }
    }

    None
}

