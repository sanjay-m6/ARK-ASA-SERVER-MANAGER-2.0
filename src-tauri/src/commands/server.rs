                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 use crate::models::{RconConfig, Server, ServerConfig, ServerPorts, ServerStatus};
use crate::services::network;
use crate::services::server_installer::ServerInstaller;
use crate::{AppState, RconState};
use anyhow::Error as AnyhowError;
use rusqlite::Row;
use std::path::{Component, Path, PathBuf};
use tauri::{Emitter, Manager, State};

#[tauri::command]
pub async fn get_all_servers(state: State<'_, AppState>) -> Result<Vec<Server>, String> {
    let db = state
        .db
        .lock()
        .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
    let conn = db
        .get_connection()
        .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id, name, install_path, status, game_port, query_port, rcon_port, max_players, 
          server_password, admin_password, ip_address, created_at, last_started, 
          auto_start, auto_stop, intelligent_mode, map_name, session_name, custom_args, server_type, battleye, rcon_enabled FROM servers",
        )
        .map_err(|e: rusqlite::Error| e.to_string())?;

    let mut servers = Vec::new();
    let mut rows = stmt.query([]).map_err(|e: rusqlite::Error| e.to_string())?;

    while let Some(row) = rows.next().map_err(|e: rusqlite::Error| e.to_string())? {
        let status_str: String = row.get(3).unwrap_or_else(|_| "stopped".to_string());
        let status = match status_str.as_str() {
            "running" => ServerStatus::Running,
            "starting" => ServerStatus::Starting,
            "stopped" => ServerStatus::Stopped,
            "crashed" => ServerStatus::Crashed,
            "updating" => ServerStatus::Updating,
            "restarting" => ServerStatus::Restarting,
            "online" => ServerStatus::Online,
            "startup_timeout" => ServerStatus::StartupTimeout,
            "repairing" => ServerStatus::Repairing,
            _ => ServerStatus::Stopped,
        };

        let auto_start: i32 = row.get(13).unwrap_or(0);
        let auto_stop: i32 = row.get(14).unwrap_or(0);
        let intelligent_mode: i32 = row.get(15).unwrap_or(0);
        let battleye: i32 = row.get(20).unwrap_or(1);
        let rcon_enabled: i32 = row.get(21).unwrap_or(1);

        servers.push(Server {
            id: row.get(0).map_err(|e| e.to_string())?,
            name: row.get(1).map_err(|e| e.to_string())?,
            server_type: row.get::<_, String>(19).unwrap_or_else(|_| "ASA".to_string()),
            install_path: PathBuf::from(row.get::<_, String>(2).map_err(|e| e.to_string())?),
            status,
            ports: ServerPorts {
                game_port: row.get(4).map_err(|e| e.to_string())?,
                query_port: row.get(5).map_err(|e| e.to_string())?,
                rcon_port: row.get(6).map_err(|e| e.to_string())?,
            },
            config: ServerConfig {
                max_players: row.get(7).map_err(|e| e.to_string())?,
                server_password: row.get(8).map_err(|e| e.to_string())?,
                admin_password: row.get(9).map_err(|e| e.to_string())?,
                map_name: row.get::<_, String>(16).unwrap_or_default(),
                session_name: row.get::<_, String>(17).unwrap_or_default(),
                motd: None,
                mods: vec![],
                custom_args: row.get::<_, Option<String>>(18).unwrap_or(None),
            },
            rcon_config: RconConfig {
                enabled: rcon_enabled != 0,
                password: "".to_string(),
            },
            ip_address: row.get(10).map_err(|e| e.to_string())?,
            created_at: row.get(11).map_err(|e| e.to_string())?,
            last_started: row.get(12).map_err(|e| e.to_string())?,
            auto_start: auto_start != 0,
            auto_stop: auto_stop != 0,
            intelligent_mode: intelligent_mode != 0,
            battleye: battleye != 0,
        });
    }

    Ok(servers)
}

#[tauri::command]
pub async fn update_server_status_in_db(
    state: State<'_, AppState>,
    server_id: i64,
    status: String,
) -> Result<(), String> {
    let db = state
        .db
        .lock()
        .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
    let conn = db
        .get_connection()
        .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;

    conn.execute(
        "UPDATE servers SET status = ?1 WHERE id = ?2",
        rusqlite::params![status, server_id],
    )
    .map_err(|e: rusqlite::Error| e.to_string())?;

    println!(
        "  📝 [DB] Updated server {} status to '{}'",
        server_id, status
    );
    Ok(())
}

#[tauri::command]
pub async fn get_server_by_id(
    state: State<'_, AppState>,
    server_id: i64,
) -> Result<Option<Server>, String> {
    let db = state
        .db
        .lock()
        .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
    let conn = db
        .get_connection()
        .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id, name, install_path, status, game_port, query_port, rcon_port, max_players, 
         server_password, admin_password, ip_address, created_at, last_started, 
         auto_start, auto_stop, intelligent_mode, map_name, session_name, custom_args, server_type, battleye, rcon_enabled FROM servers WHERE id = ?1",
        )
        .map_err(|e: rusqlite::Error| e.to_string())?;

    let mut rows = stmt.query([server_id]).map_err(|e: rusqlite::Error| e.to_string())?;

    if let Some(row) = rows.next().map_err(|e: rusqlite::Error| e.to_string())? {
        let status_str: String = row.get(3).unwrap_or_else(|_| "stopped".to_string());
        let status = match status_str.as_str() {
            "running" => ServerStatus::Running,
            "starting" => ServerStatus::Starting,
            "stopped" => ServerStatus::Stopped,
            "crashed" => ServerStatus::Crashed,
            "updating" => ServerStatus::Updating,
            "restarting" => ServerStatus::Restarting,
            "online" => ServerStatus::Online,
            "startup_timeout" => ServerStatus::StartupTimeout,
            "repairing" => ServerStatus::Repairing,
            _ => ServerStatus::Stopped,
        };

        let auto_start: i32 = row.get(13).unwrap_or(0);
        let auto_stop: i32 = row.get(14).unwrap_or(0);
        let intelligent_mode: i32 = row.get(15).unwrap_or(0);
        let battleye: i32 = row.get(20).unwrap_or(1);
        let rcon_enabled: i32 = row.get(21).unwrap_or(1);

        let server = Server {
            id: row.get(0).map_err(|e| e.to_string())?,
            name: row.get(1).map_err(|e| e.to_string())?,
            server_type: row.get::<_, String>(19).unwrap_or_else(|_| "ASA".to_string()),
            install_path: PathBuf::from(row.get::<_, String>(2).map_err(|e| e.to_string())?),
            status,
            ports: ServerPorts {
                game_port: row.get(4).map_err(|e| e.to_string())?,
                query_port: row.get(5).map_err(|e| e.to_string())?,
                rcon_port: row.get(6).map_err(|e| e.to_string())?,
            },
            config: ServerConfig {
                max_players: row.get(7).map_err(|e| e.to_string())?,
                server_password: row.get(8).map_err(|e| e.to_string())?,
                admin_password: row.get(9).map_err(|e| e.to_string())?,
                map_name: row.get::<_, String>(16).unwrap_or_default(),
                session_name: row.get::<_, String>(17).unwrap_or_default(),
                motd: None,
                mods: vec![],
                custom_args: row.get::<_, Option<String>>(18).unwrap_or(None),
            },
            rcon_config: RconConfig {
                enabled: rcon_enabled != 0,
                password: "".to_string(),
            },
            ip_address: row.get(10).map_err(|e| e.to_string())?,
            created_at: row.get(11).map_err(|e| e.to_string())?,
            last_started: row.get(12).map_err(|e| e.to_string())?,
            auto_start: auto_start != 0,
            auto_stop: auto_stop != 0,
            intelligent_mode: intelligent_mode != 0,
            battleye: battleye != 0,
        };
        Ok(Some(server))
    } else {
        Ok(None)
    }
}

#[tauri::command]
pub async fn sync_server_from_ini(
    state: State<'_, AppState>,
    server_id: i64,
) -> Result<Option<Server>, String> {
    println!("🔄 [INI Sync] Manual sync requested for server {}", server_id);

    {
        let db = state
            .db
            .lock()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
        let conn = db
            .get_connection()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;

        let (install_path, server_type) = conn
            .query_row(
                "SELECT install_path, server_type FROM servers WHERE id = ?1",
                [server_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, Option<String>>(1)?
                            .unwrap_or_else(|| "ASA".to_string()),
                    ))
                },
            )
            .map_err(|e| format!("Server not found: {}", e))?;

        let _ = crate::services::ini_sync::sync_server_from_ini_if_changed(
            &conn,
            server_id,
            &std::path::PathBuf::from(&install_path),
            &server_type,
        )?;
    }

    get_server_by_id(state, server_id).await
}

#[tauri::command]
pub async fn show_server_console(state: State<'_, AppState>, server_id: i64) -> Result<(), String> {
    println!("🖥️ Showing console for server {}", server_id);
    state
        .process_manager
        .show_server_window(server_id)
        .map_err(|e| e.to_string())
}

pub fn parse_acf_build_id(manifest_path: &std::path::Path) -> Option<String> {
    let extract = |path: &std::path::Path| -> Option<String> {
        if !path.exists() {
            return None;
        }
        if let Ok(content) = std::fs::read_to_string(path) {
            for line in content.lines() {
                let trimmed = line.trim();
                if trimmed.contains("\"buildid\"") {
                    let parts: Vec<&str> = trimmed.split('"').collect();
                    for (idx, part) in parts.iter().enumerate() {
                        if *part == "buildid" && idx + 2 < parts.len() {
                            let id = parts[idx + 2].trim();
                            if !id.is_empty() && id.chars().all(|c| c.is_ascii_digit()) && id != "0" {
                                return Some(id.to_string());
                            }
                        }
                    }
                    let ws_parts: Vec<&str> = trimmed.split_whitespace().collect();
                    if ws_parts.len() >= 2 {
                        let id = ws_parts[ws_parts.len() - 1].trim_matches('"');
                        if !id.is_empty() && id.chars().all(|c| c.is_ascii_digit()) && id != "0" {
                            return Some(id.to_string());
                        }
                    }
                }
            }
        }
        None
    };

    if let Some(bid) = extract(manifest_path) {
        return Some(bid);
    }

    // Try pre_update_bak if manifest was wiped or had "0"
    if let Some(parent) = manifest_path.parent() {
        if let Some(fname) = manifest_path.file_name().and_then(|f| f.to_str()) {
            let bak_path = parent.join(format!("{}.pre_update_bak", fname));
            if let Some(bak_bid) = extract(&bak_path) {
                let _ = std::fs::copy(&bak_path, manifest_path);
                return Some(bak_bid);
            }
        }
    }

    None
}

pub async fn fetch_steam_app_build_id(app_id: &str) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(6))
        .build()
        .map_err(|e| e.to_string())?;

    // Primary: api.steamcmd.net
    let primary_url = format!("https://api.steamcmd.net/v1/info/{}", app_id);
    if let Ok(resp) = client.get(&primary_url).header("User-Agent", "ARK-ASA-Server-Manager").send().await {
        if let Ok(json) = resp.json::<serde_json::Value>().await {
            if let Some(build_id) = crate::services::server_installer::extract_remote_build_id_from_json(&json, app_id) {
                return Ok(build_id);
            }
        }
    }

    // Secondary: Steam Web API
    let web_url = format!("https://api.steampowered.com/ISteamUserStats/GetNumberOfCurrentPlayers/v1/?appid={}", app_id);
    if let Ok(resp) = client.get(&web_url).header("User-Agent", "ARK-ASA-Server-Manager").send().await {
        if resp.status().is_success() {
            // App exists on Steam, try appdetails fallback if buildid endpoint fails
        }
    }

    Err(format!("Could not fetch latest buildid for app {}", app_id))
}

#[tauri::command]
pub async fn get_server_version(server_id: i64, state: State<'_, AppState>) -> Result<String, String> {
    let server = get_server_by_id(state.clone(), server_id).await?
        .ok_or_else(|| "Server not found.".to_string())?;

    let manifest_path = server.install_path
        .join("steamapps")
        .join("appmanifest_2430930.acf");

    let build_id = parse_acf_build_id(&manifest_path);

    let exe_path = server.install_path
        .join("ShooterGame")
        .join("Binaries")
        .join("Win64")
        .join("ArkAscendedServer.exe");

    if !exe_path.exists() {
        if let Some(id) = build_id {
            return Ok(format!("Build {}", id));
        }
        return Err("Server executable not found.".to_string());
    }

    let metadata = std::fs::metadata(&exe_path)
        .map_err(|e| format!("Failed to read exe metadata: {}", e))?;

    let modified = metadata.modified()
        .map_err(|e| format!("Failed to read modified time: {}", e))?;

    let datetime: chrono::DateTime<chrono::Utc> = modified.into();
    let time_string = datetime.format("%Y.%m.%d-%H%M").to_string();
    let size_mb = metadata.len() as f64 / (1024.0 * 1024.0);

    match build_id {
        Some(id) => Ok(format!("Build {} ({} - {:.1} MB)", id, time_string, size_mb)),
        None => Ok(format!("{} ({:.1} MB)", time_string, size_mb)),
    }
}

#[tauri::command]
pub async fn get_latest_server_version() -> Result<String, String> {
    fetch_steam_app_build_id("2430930").await
}

#[tauri::command]
pub async fn install_server(
    app_handle: tauri::AppHandle,
    state: State<'_, AppState>,
    install_path: String,
    name: String,
    session_name: String,
    map_name: String,
    game_port: u16,
    query_port: u16,
    rcon_port: u16,
    pve_mode: bool,
    crossplay: bool,
    server_type: String,
    max_players: i32,
    admin_password: Option<String>,
    server_password: Option<String>,
) -> Result<Server, String> {
    println!("🚀 Installing server: {} at {}", name, install_path);

    // Sanitize install path if the user selected the ShooterGame folder by mistake
    let mut path = crate::platform::Platform::expand_tilde(&install_path);
    if path.file_name() == Some(std::ffi::OsStr::new("ShooterGame")) {
        println!("⚠️  User selected ShooterGame folder for install, correcting to parent folder...");
        if let Some(parent) = path.parent() {
            path = parent.to_path_buf();
        }
    }
    let sanitized_install_path = path.to_string_lossy().to_string();

    // Create the installer early so we can emit console logs during pre-flight
    let installer = ServerInstaller::new(app_handle, sanitized_install_path.clone());

    // ---------------------------------------------------------
    // PRE-FLIGHT: System specs analysis and validation
    // Runs BEFORE the heavy SteamCMD download to avoid wasting
    // bandwidth/disk if validation will fail.
    // ---------------------------------------------------------
    installer.emit_console("", "info");
    installer.emit_console("═══════════════════════════════════════════════════════════", "info");
    installer.emit_console("  PRE-FLIGHT SYSTEM CHECK", "info");
    installer.emit_console("═══════════════════════════════════════════════════════════", "info");
    installer.emit_console("", "info");

    let specs = crate::services::system_analyzer::get_system_specs(&path);

    installer.emit_console("═══════════════════════════════════════════════════════════", "info");
    installer.emit_console("  SYSTEM SPECIFICATIONS & HARDWARE ANALYSIS", "info");
    installer.emit_console("═══════════════════════════════════════════════════════════", "info");
    installer.emit_console(&format!("  Operating System : {} (Version: {})", specs.os_name, specs.os_version), "info");
    installer.emit_console(&format!("  CPU Model        : {} ({} Cores)", specs.cpu_brand, specs.cpu_cores), "info");
    installer.emit_console(&format!("  System Memory    : {:.2} GB Total ({:.2} GB Free)", specs.ram_total_gb, specs.ram_free_gb), "info");
    installer.emit_console(&format!("  Active Interface : {} (MAC: {})", specs.active_adapter, specs.mac_address), "info");
    installer.emit_console(&format!("  Local IP Address : {}", specs.local_ip), "info");
    installer.emit_console(&format!("  Install Drive    : Total: {:.2} GB | Free: {:.2} GB", specs.destination_total_gb, specs.destination_free_gb), "info");
    installer.emit_console("═══════════════════════════════════════════════════════════", "info");
    installer.emit_console("", "info");

    let final_admin_pwd = admin_password
        .as_deref()
        .filter(|p| !p.trim().is_empty())
        .unwrap_or("admin123")
        .to_string();

    let validation = crate::services::system_analyzer::validate_server_details(
        &name,
        &map_name,
        game_port,
        query_port,
        rcon_port,
        &final_admin_pwd,
        &specs,
    );

    installer.emit_console("═══════════════════════════════════════════════════════════", "info");
    installer.emit_console("  ARK SERVER DETAILS VALIDATION PIPELINE", "info");
    installer.emit_console("═══════════════════════════════════════════════════════════", "info");
    installer.emit_console(&format!("  Server Name      : {}", name), "info");
    installer.emit_console(&format!("  Map Name         : {}", map_name), "info");
    installer.emit_console(&format!("  Game Port        : {} (UDP)", game_port), "info");
    installer.emit_console(&format!("  Query Port       : {} (UDP)", query_port), "info");
    installer.emit_console(&format!("  RCON Port        : {} (TCP)", rcon_port), "info");
    installer.emit_console(&format!("  Max Players      : {}", max_players), "info");
    installer.emit_console(&format!("  Game Mode        : {}", if pve_mode { "PvE" } else { "PvP" }), "info");
    installer.emit_console(&format!("  Crossplay        : {}", if crossplay { "Enabled" } else { "Disabled" }), "info");
    installer.emit_console("═══════════════════════════════════════════════════════════", "info");
    installer.emit_console("", "info");

    if validation.is_valid {
        installer.emit_console("✓ All configuration values validated successfully!", "success");
    } else {
        installer.emit_console("✗ Validation failed with the following errors:", "error");
        for err in &validation.errors {
            installer.emit_console(&format!("  - {}", err), "error");
        }
        // Abort before downloading — critical validation failures
        let error_summary = validation.errors.join("; ");
        return Err(format!("Pre-flight validation failed: {}", error_summary));
    }

    if !validation.warnings.is_empty() {
        installer.emit_console("⚠ Configuration Warnings:", "warning");
        for warn in &validation.warnings {
            installer.emit_console(&format!("  - {}", warn), "warning");
        }
    }
    installer.emit_console("", "info");
    installer.emit_console("Pre-flight checks passed. Starting server download...", "success");
    installer.emit_console("", "info");

    // ---------------------------------------------------------
    // INSTALL: Run SteamCMD to download/validate server files
    // ---------------------------------------------------------
    installer.install_server(&path, &server_type, None).await?;

    // ---------------------------------------------------------
    // POST-INSTALL: Create database entry and write configs
    // ---------------------------------------------------------

    // Create database entry (Scoped to drop mutex/lock before await)
    let (id, unique_name, effective_session_name, custom_args) = {
        let db = state
            .db
            .lock()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
        let conn = db
            .get_connection()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;

        // Check if server name already exists and make it unique
        let mut unique_name = name.clone();
        let mut counter = 1;
        loop {
            let exists: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM servers WHERE name = ?1)",
                    [&unique_name],
                    |row| row.get(0),
                )
                .unwrap_or(false);

            if !exists {
                break;
            }
            counter += 1;
            unique_name = format!("{} ({})", name, counter);
        }

        // Use the provided session_name; fall back to the unique server name if empty
        let effective_session_name = if session_name.trim().is_empty() {
            unique_name.clone()
        } else {
            session_name.clone()
        };

        // Build custom_args with crossplay or PC-Only flag
        let custom_args: Option<String> = if crossplay {
            Some("-ServerPlatform=ALL -crossplay".to_string())
        } else {
            Some("-ServerPlatform=PC -UseServerPCOnly".to_string())
        };

        conn.execute(
            "INSERT INTO servers (name, install_path, status, game_port, query_port, rcon_port, 
             max_players, admin_password, server_password, map_name, session_name, server_type, custom_args, battleye, crossplay, pve_mode) 
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
            (
                &unique_name,
                &sanitized_install_path,
                "stopped",
                game_port,
                query_port,
                rcon_port,
                max_players,
                &final_admin_pwd,
                server_password.as_deref().unwrap_or(""),
                &map_name,
                &effective_session_name,
                &server_type, // Server type - ARK: Survival Ascended or Evolved
                &custom_args,
                1, // default to enabled (1)
                if crossplay { 1 } else { 0 },
                if pve_mode { 1 } else { 0 },
            ),
        )
        .map_err(|e: rusqlite::Error| e.to_string())?;

        (conn.last_insert_rowid(), unique_name, effective_session_name, custom_args)
    };

    let server_obj = Server {
        id,
        name: unique_name.clone(),
        server_type: server_type.clone(),

        install_path: PathBuf::from(install_path),
        status: ServerStatus::Stopped,
        ports: ServerPorts {
            game_port,
            query_port,
            rcon_port,
        },
        config: ServerConfig {
            max_players,
            server_password: if server_password.as_deref().unwrap_or("").is_empty() {
                None
            } else {
                server_password.clone()
            },
            admin_password: final_admin_pwd.clone(),
            map_name: map_name.clone(),
            session_name: effective_session_name.clone(),
            motd: None,
            mods: vec![],
            custom_args: custom_args.clone(),
        },
        rcon_config: RconConfig {
            enabled: true,
            password: "".to_string(),
        },
        ip_address: None,
        created_at: chrono::Utc::now().to_rfc3339(),
        last_started: None,
        auto_start: false, // Default: OFF
        auto_stop: false,  // Default: OFF
        intelligent_mode: false,
        battleye: true,
    };

    // Attempt to create firewall rules (Best Effort)
    // This will prompt for UAC if rules don't exist
    println!(
        "🛡️ Attempting to create firewall rules for server {}...",
        id
    );
    let _ = crate::commands::firewall::create_firewall_rules(state, id).await;

    // ---------------------------------------------------------
    // Write configuration files (GameUserSettings.ini, Game.ini, Engine.ini)
    // ---------------------------------------------------------
    let mut initial_config = crate::services::config_generator::ServerConfig::default();
    initial_config.session_name = server_obj.config.session_name.clone();
    initial_config.map_name = server_obj.config.map_name.clone();
    initial_config.max_players = server_obj.config.max_players;
    initial_config.admin_password = final_admin_pwd;
    initial_config.server_password = server_obj.config.server_password.clone();
    initial_config.game_port = server_obj.ports.game_port;
    initial_config.query_port = server_obj.ports.query_port;
    initial_config.rcon_port = server_obj.ports.rcon_port;
    initial_config.rcon_enabled = server_obj.rcon_config.enabled;
    initial_config.pve_mode = pve_mode;
    initial_config.active_mods = server_obj.config.mods.clone();

    installer.emit_console("Writing server configuration files to disk...", "info");

    let config_write_result = crate::services::config_generator::ConfigGenerator::write_configs(
        &server_obj.install_path,
        &initial_config,
        false, // No backup needed for fresh install
        &server_type,
    );

    if let Err(e) = config_write_result {
        let err_msg = format!("✗ Failed to write configuration files: {}", e);
        installer.emit_console(&err_msg, "error");
        println!("{}", err_msg);
    } else {
        let sub_dir = crate::services::config_generator::ConfigGenerator::get_config_subdirectory(&server_obj.install_path, Some(&server_type));
        installer.emit_console("✓ Server configuration files successfully generated and saved:", "success");
        installer.emit_console(&format!("  - Path: ShooterGame/Saved/Config/{}/", sub_dir), "success");
        installer.emit_console("  - GameUserSettings.ini [Saved]", "success");
        installer.emit_console("  - Game.ini [Saved]", "success");
        installer.emit_console("  - Engine.ini [Saved]", "success");
        installer.emit_console("═══════════════════════════════════════════════════════════", "success");
    }

    installer.emit_complete("Installation completed successfully!");
    
    Ok(server_obj)
}

#[tauri::command]
pub async fn debug_database_check(state: State<'_, AppState>) -> Result<String, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;

    // Count servers
    let server_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM servers", [], |row| row.get(0))
        .unwrap_or(-1);

    // Check servers_old
    let old_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM servers_old", [], |row| row.get(0))
        .unwrap_or(-1);

    // Check tables
    let mut stmt = conn
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .map_err(|e| e.to_string())?;
    let tables: Vec<String> = stmt
        .query_map([], |row| row.get(0))
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();

    Ok(format!(
        "Servers: {}, Old_Servers: {}, Tables: {:?}",
        server_count, old_count, tables
    ))
}

/// Clone an existing server with offset ports
#[tauri::command]
pub async fn clone_server(
    state: State<'_, AppState>,
    source_server_id: i64,
) -> Result<Server, String> {
    println!("📋 Cloning server {}", source_server_id);

    // Get source server details
    let (
        _name,
        install_path,
        map_name,
        _session_name,
        game_port,
        query_port,
        rcon_port,
        max_players,
        server_password,
        admin_password,
        ip_address,
        server_type,
        battleye,
        custom_args,
        rcon_enabled,
    ) = {
        let db = state
            .db
            .lock()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
        let conn = db
            .get_connection()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;

        conn.query_row(
            "SELECT name, install_path, map_name, session_name, game_port, query_port, rcon_port,
             max_players, server_password, admin_password, ip_address, server_type, battleye,
             custom_args, COALESCE(rcon_enabled, 1) FROM servers WHERE id = ?1",
            [source_server_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, u16>(4)?,
                    row.get::<_, u16>(5)?,
                    row.get::<_, u16>(6)?,
                    row.get::<_, i32>(7)?,
                    row.get::<_, Option<String>>(8)?,
                    row.get::<_, String>(9)?,
                    row.get::<_, Option<String>>(10)?,
                    row.get::<_, String>(11).unwrap_or_else(|_| "ASA".to_string()),
                    row.get::<_, i32>(12).unwrap_or(1) != 0,
                    row.get::<_, Option<String>>(13).unwrap_or(None),
                    row.get::<_, i32>(14).unwrap_or(1) != 0,
                ))
            },
        )
        .map_err(|e| format!("Source server not found: {}", e))?
    };

    let source_path = PathBuf::from(&install_path);
    let parent_dir = source_path.parent().unwrap_or(&source_path);

    // Generate unique server name, install path, and conflict-free ports across all servers
    let (new_name, new_install_path, new_game_port, new_query_port, new_rcon_port) = {
        let db = state
            .db
            .lock()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
        let conn = db
            .get_connection()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;

        let mut existing_paths: std::collections::HashSet<String> = std::collections::HashSet::new();
        let mut used_ports: std::collections::HashSet<u16> = std::collections::HashSet::new();

        if let Ok(mut stmt) = conn.prepare("SELECT install_path, game_port, query_port, rcon_port FROM servers") {
            if let Ok(mut rows) = stmt.query([]) {
                while let Ok(Some(row)) = rows.next() {
                    if let Ok(p) = row.get::<_, String>(0) {
                        existing_paths.insert(p.replace('\\', "/").trim_end_matches('/').to_lowercase());
                    }
                    if let Ok(gp) = row.get::<_, u16>(1) { if gp > 0 { used_ports.insert(gp); } }
                    if let Ok(qp) = row.get::<_, u16>(2) { if qp > 0 { used_ports.insert(qp); } }
                    if let Ok(rp) = row.get::<_, u16>(3) { if rp > 0 { used_ports.insert(rp); } }
                }
            }
        }
        if let Ok(mut stmt) = conn.prepare("SELECT install_path, port, query_port, rcon_port FROM ase_servers") {
            if let Ok(mut rows) = stmt.query([]) {
                while let Ok(Some(row)) = rows.next() {
                    if let Ok(p) = row.get::<_, String>(0) {
                        existing_paths.insert(p.replace('\\', "/").trim_end_matches('/').to_lowercase());
                    }
                    if let Ok(gp) = row.get::<_, u16>(1) { if gp > 0 { used_ports.insert(gp); } }
                    if let Ok(qp) = row.get::<_, u16>(2) { if qp > 0 { used_ports.insert(qp); } }
                    if let Ok(rp) = row.get::<_, u16>(3) { if rp > 0 { used_ports.insert(rp); } }
                }
            }
        }

        let mut counter = 1u32;
        let (chosen_name, chosen_path) = loop {
            let candidate = format!("server{}", counter);
            let candidate_path = parent_dir.join(&candidate);
            let norm_candidate = candidate_path.to_string_lossy().replace('\\', "/").trim_end_matches('/').to_lowercase();
            let name_exists: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM servers WHERE LOWER(name) = LOWER(?1))",
                    [&candidate],
                    |row| row.get(0),
                )
                .unwrap_or(false);
            if !name_exists && !existing_paths.contains(&norm_candidate) && !candidate_path.exists() {
                break (candidate, candidate_path);
            }
            counter += 1;
        };

        let pick_free_port = |base: u16, extra_used: &[u16]| -> u16 {
            let mut p = base.saturating_add(10);
            if p < 1024 { p = 7787; }
            while used_ports.contains(&p) || extra_used.contains(&p) {
                p = if p >= 65500 { 10000 } else { p + 10 };
            }
            p
        };

        let gp = pick_free_port(game_port, &[]);
        let qp = pick_free_port(query_port, &[gp]);
        let rp = pick_free_port(rcon_port, &[gp, qp]);

        (chosen_name, chosen_path, gp, qp, rp)
    };

    // Strip explicit port override flags from cloned custom_args so the clone uses its new ports
    let cloned_custom_args = custom_args.map(|args| {
        let filtered: Vec<&str> = args
            .split_whitespace()
            .filter(|tok| {
                let low = tok.to_lowercase();
                !low.starts_with("-port=")
                    && !low.starts_with("-queryport=")
                    && !low.starts_with("-rconport=")
            })
            .collect();
        filtered.join(" ")
    }).filter(|s| !s.is_empty());

    // Create new install directory
    std::fs::create_dir_all(&new_install_path)
        .map_err(|e| format!("Failed to create directory: {}", e))?;

    // Copy config files if they exist
    let sub_dir = crate::services::config_generator::ConfigGenerator::get_config_subdirectory(&source_path, Some(&server_type));
    let source_config_dir = source_path.join(format!("ShooterGame/Saved/Config/{}", sub_dir));
    let dest_config_dir = new_install_path.join(format!("ShooterGame/Saved/Config/{}", sub_dir));
    if source_config_dir.exists() {
        std::fs::create_dir_all(&dest_config_dir)
            .map_err(|e| format!("Failed to create config dir: {}", e))?;

        for file in ["GameUserSettings.ini", "Game.ini"] {
            let src = source_config_dir.join(file);
            let dst = dest_config_dir.join(file);
            if src.exists() {
                std::fs::copy(&src, &dst).map_err(|e| format!("Failed to copy {}: {}", file, e))?;
            }
        }

        // Ensure the cloned GameUserSettings.ini has the newly assigned offset ports and session name
        // across ServerSettings, URL, and SessionSettings to prevent port collisions or INI sync reversion
        let gus_dst = dest_config_dir.join("GameUserSettings.ini");
        if gus_dst.exists() {
            if let Ok(content) = crate::services::ini_parser::IniParser::read_file_to_string(&gus_dst) {
                let mut updated = content;
                updated = crate::services::ini_parser::IniParser::update_key(&updated, "ServerSettings", "RCONPort", &new_rcon_port.to_string());
                updated = crate::services::ini_parser::IniParser::update_key(&updated, "ServerSettings", "Port", &new_game_port.to_string());
                updated = crate::services::ini_parser::IniParser::update_key(&updated, "ServerSettings", "QueryPort", &new_query_port.to_string());
                updated = crate::services::ini_parser::IniParser::update_key(&updated, "ServerSettings", "SessionName", &new_name);
                updated = crate::services::ini_parser::IniParser::update_key(&updated, "URL", "Port", &new_game_port.to_string());
                updated = crate::services::ini_parser::IniParser::update_key(&updated, "URL", "QueryPort", &new_query_port.to_string());
                updated = crate::services::ini_parser::IniParser::update_key(&updated, "SessionSettings", "SessionName", &new_name);
                let _ = crate::services::ini_parser::IniParser::write_string_to_file_utf8(&gus_dst, &updated);
                println!(
                    "  🔒 [Clone Guard] Automatically updated cloned GameUserSettings.ini with unique ports (RCON: {}, Game: {}, Query: {}) and SessionName ({})",
                    new_rcon_port, new_game_port, new_query_port, new_name
                );
            }
        }
    }

    // Insert new server into database and clone mods list
    let new_id = {
        let db = state
            .db
            .lock()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
        let conn = db
            .get_connection()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;

        conn.execute(
            "INSERT INTO servers (name, install_path, status, game_port, query_port, rcon_port,
             max_players, admin_password, map_name, session_name, server_password, ip_address, server_type, battleye, custom_args, rcon_enabled)
             VALUES (?1, ?2, 'stopped', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
            rusqlite::params![
                new_name,
                new_install_path.to_string_lossy(),
                new_game_port,
                new_query_port,
                new_rcon_port,
                max_players,
                admin_password,
                map_name,
                new_name.clone(),
                server_password,
                ip_address,
                server_type.clone(),
                if battleye { 1 } else { 0 },
                cloned_custom_args,
                if rcon_enabled { 1 } else { 0 },
            ],
        )
        .map_err(|e: rusqlite::Error| e.to_string())?;

        let cloned_id = conn.last_insert_rowid();
        let _ = conn.execute(
            "INSERT INTO mods (server_id, mod_id, name, version, author, description, workshop_url, thumbnail_url, server_type, enabled, load_order, last_updated)
             SELECT ?1, mod_id, name, version, author, description, workshop_url, thumbnail_url, server_type, enabled, load_order, last_updated
             FROM mods WHERE server_id = ?2",
            rusqlite::params![cloned_id, source_server_id],
        );
        cloned_id
    };

    println!(
        "  ✅ Cloned server {} -> {} (ID: {}, path: {:?}, ports: {}/{}/{})",
        source_server_id, new_name, new_id, new_install_path, new_game_port, new_query_port, new_rcon_port
    );

    Ok(Server {
        id: new_id,
        name: new_name.clone(),
        server_type: server_type.clone(),

        install_path: new_install_path,
        status: ServerStatus::Stopped,
        ports: ServerPorts {
            game_port: new_game_port,
            query_port: new_query_port,
            rcon_port: new_rcon_port,
        },
        config: ServerConfig {
            max_players,
            server_password,
            admin_password: admin_password.clone(),
            map_name,
            session_name: new_name.clone(),
            motd: None,
            mods: vec![],
            custom_args: cloned_custom_args,
        },
        rcon_config: RconConfig {
            enabled: rcon_enabled,
            password: admin_password,
        },
        ip_address,
        created_at: chrono::Utc::now().to_rfc3339(),
        last_started: None,
        auto_start: false,
        auto_stop: false,
        intelligent_mode: false,
        battleye,
    })
}

/// Transfer settings (INI files) from one server to another
#[tauri::command]
pub async fn transfer_settings(
    state: State<'_, AppState>,
    source_server_id: i64,
    target_server_id: i64,
) -> Result<(), String> {
    println!(
        "📋 Transferring settings from server {} to {}",
        source_server_id, target_server_id
    );

    // Get both server paths and target server's existing ports
    let (source_path, target_path, server_type, target_game_port, target_query_port, target_rcon_port, target_session_name) = {
        let db = state
            .db
            .lock()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
        let conn = db
            .get_connection()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;

        let source: String = conn
            .query_row(
                "SELECT install_path FROM servers WHERE id = ?1",
                [source_server_id],
                |row| row.get(0),
            )
            .map_err(|e| format!("Source server not found: {}", e))?;

        let (target, target_game_port, target_query_port, target_rcon_port, target_session_name): (String, u16, u16, u16, String) = conn
            .query_row(
                "SELECT install_path, game_port, query_port, rcon_port, session_name FROM servers WHERE id = ?1",
                [target_server_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?)),
            )
            .map_err(|e| format!("Target server not found: {}", e))?;

        let server_type: String = conn
            .query_row(
                "SELECT server_type FROM servers WHERE id = ?1",
                [source_server_id],
                |row| row.get(0),
            )
            .unwrap_or_else(|_| "ASA".to_string());

        (PathBuf::from(source), PathBuf::from(target), server_type, target_game_port, target_query_port, target_rcon_port, target_session_name)
    };

    // Copy config files
    let sub_dir = crate::services::config_generator::ConfigGenerator::get_config_subdirectory(&source_path, Some(&server_type));
    let source_config = source_path.join(format!("ShooterGame/Saved/Config/{}", sub_dir));
    let target_config = target_path.join(format!("ShooterGame/Saved/Config/{}", sub_dir));

    if !source_config.exists() {
        return Err("Source server has no config files".to_string());
    }

    std::fs::create_dir_all(&target_config)
        .map_err(|e| format!("Failed to create target config dir: {}", e))?;

    for file in ["GameUserSettings.ini", "Game.ini"] {
        let src = source_config.join(file);
        let dst = target_config.join(file);
        if src.exists() {
            std::fs::copy(&src, &dst).map_err(|e| format!("Failed to copy {}: {}", file, e))?;
            println!("  ✅ Copied {}", file);
        }
    }

    // Preserve the target server's unique ports and session name in GameUserSettings.ini so it does not collide
    let gus_dst = target_config.join("GameUserSettings.ini");
    if gus_dst.exists() {
        if let Ok(content) = crate::services::ini_parser::IniParser::read_file_to_string(&gus_dst) {
            let mut updated = content;
            updated = crate::services::ini_parser::IniParser::update_key(&updated, "ServerSettings", "RCONPort", &target_rcon_port.to_string());
            updated = crate::services::ini_parser::IniParser::update_key(&updated, "ServerSettings", "Port", &target_game_port.to_string());
            updated = crate::services::ini_parser::IniParser::update_key(&updated, "ServerSettings", "QueryPort", &target_query_port.to_string());
            updated = crate::services::ini_parser::IniParser::update_key(&updated, "ServerSettings", "SessionName", &format!("\"{}\"", target_session_name));
            let _ = crate::services::ini_parser::IniParser::write_string_to_file_utf8(&gus_dst, &updated);
            println!(
                "  🔒 [Transfer Guard] Preserved target server identity in GameUserSettings.ini (RCON: {}, Game: {}, Query: {}, SessionName: {})",
                target_rcon_port, target_game_port, target_query_port, target_session_name
            );
        }
    }

    println!("  ✅ Settings transferred successfully");
    Ok(())
}

/// Extract save data (world/player) from one server to another
#[tauri::command]
pub async fn extract_save_data(
    state: State<'_, AppState>,
    source_server_id: i64,
    target_server_id: i64,
) -> Result<(), String> {
    println!(
        "📦 Extracting save data from server {} to {}",
        source_server_id, target_server_id
    );

    // Get both server paths
    let (source_path, target_path) = {
        let db = state
            .db
            .lock()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
        let conn = db
            .get_connection()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;

        let source: String = conn
            .query_row(
                "SELECT install_path FROM servers WHERE id = ?1",
                [source_server_id],
                |row| row.get(0),
            )
            .map_err(|e| format!("Source server not found: {}", e))?;

        let target: String = conn
            .query_row(
                "SELECT install_path FROM servers WHERE id = ?1",
                [target_server_id],
                |row| row.get(0),
            )
            .map_err(|e| format!("Target server not found: {}", e))?;

        (PathBuf::from(source), PathBuf::from(target))
    };

    // Copy SavedArks folder (contains world and player data)
    let source_saves = source_path.join("ShooterGame/Saved/SavedArks");
    let target_saves = target_path.join("ShooterGame/Saved/SavedArks");

    if !source_saves.exists() {
        return Err("Source server has no save data".to_string());
    }

    // Create target directory
    std::fs::create_dir_all(&target_saves)
        .map_err(|e| format!("Failed to create target saves dir: {}", e))?;

    // Copy all files recursively (with overlap and depth protection)
    fn copy_dir_recursive_safe(
        src: &std::path::Path,
        dst: &std::path::Path,
        canonical_dst_root: &std::path::Path,
        depth: u32,
    ) -> std::io::Result<()> {
        const MAX_DEPTH: u32 = 20;
        if depth > MAX_DEPTH {
            return Err(std::io::Error::other(
                format!("Directory copy exceeded max depth of {}", MAX_DEPTH),
            ));
        }

        if src.is_dir() {
            std::fs::create_dir_all(dst)?;
            for entry in std::fs::read_dir(src)? {
                let entry = entry?;
                let src_path = entry.path();

                // Skip entries that resolve inside the destination (prevents infinite recursion)
                if let Ok(canon_entry) = std::fs::canonicalize(&src_path) {
                    if canon_entry.starts_with(canonical_dst_root) {
                        println!(
                            "  ⚠️ Skipping overlapping entry: {}",
                            canon_entry.display()
                        );
                        continue;
                    }
                }

                let dst_path = dst.join(entry.file_name());
                if src_path.is_dir() {
                    copy_dir_recursive_safe(&src_path, &dst_path, canonical_dst_root, depth + 1)?;
                } else {
                    std::fs::copy(&src_path, &dst_path)?;
                }
            }
        }
        Ok(())
    }

    // Canonicalize source; create destination so it can be canonicalized
    let canon_source = std::fs::canonicalize(&source_saves)
        .map_err(|e| format!("Failed to resolve source path: {}", e))?;
    std::fs::create_dir_all(&target_saves)
        .map_err(|e| format!("Failed to create target saves dir: {}", e))?;
    let canon_target = std::fs::canonicalize(&target_saves)
        .map_err(|e| format!("Failed to resolve target path: {}", e))?;

    // CRITICAL: Reject overlapping paths
    if canon_source.starts_with(&canon_target) || canon_target.starts_with(&canon_source) {
        return Err(format!(
            "Source and target paths overlap — aborting to prevent infinite copy.\n  src: {}\n  dst: {}",
            canon_source.display(),
            canon_target.display()
        ));
    }

    copy_dir_recursive_safe(&canon_source, &canon_target, &canon_target, 0)
        .map_err(|e| format!("Failed to copy save data: {}", e))?;

    println!("  ✅ Save data extracted successfully");
    Ok(())
}

#[tauri::command]
pub async fn start_server(
    app_handle: tauri::AppHandle,
    server_id: i64,
    update_on_start: bool,
) -> Result<(), String> {
    println!(
        "▶️ Starting server {} (Synchronous, Update: {})",
        server_id, update_on_start
    );

    // Run startup logic directly and return the result
    perform_server_startup(&app_handle, server_id, update_on_start, false).await
}

struct ServerUpdateGuard(i64);

impl ServerUpdateGuard {
    fn try_acquire(server_id: i64) -> Option<Self> {
        let mut active = crate::services::server_installer::ACTIVE_SERVER_UPDATES
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if active.insert(server_id) {
            Some(Self(server_id))
        } else {
            None
        }
    }

    fn is_active(server_id: i64) -> bool {
        crate::services::server_installer::ACTIVE_SERVER_UPDATES
            .lock()
            .map(|active| active.contains(&server_id))
            .unwrap_or(false)
    }
}

impl Drop for ServerUpdateGuard {
    fn drop(&mut self) {
        if let Ok(mut active) = crate::services::server_installer::ACTIVE_SERVER_UPDATES.lock() {
            active.remove(&self.0);
        }
    }
}

async fn perform_server_startup(
    app_handle: &tauri::AppHandle,
    server_id: i64,
    update_on_start: bool,
    force_wipe_dinos: bool,
) -> Result<(), String> {
    let state = app_handle.state::<AppState>();

    // Never allow startup to race with an active SteamCMD update for the same server
    if ServerUpdateGuard::is_active(server_id) {
        return Err(format!(
            "Update already in progress for server {}. Please wait for it to finish before starting.",
            server_id
        ));
    }

    // Persist the transitional status BEFORE emitting it: the UI reacts to the event by re-reading
    // the server list from the DB, which still said 'stopped' and made the badge flicker back
    let early_install_path = if let Ok(db) = state.db.lock() {
        if let Ok(conn) = db.get_connection() {
            let _ = conn.execute(
                "UPDATE servers SET status = ?1 WHERE id = ?2",
                rusqlite::params![if update_on_start { "updating" } else { "starting" }, server_id],
            );
            conn.query_row(
                "SELECT install_path FROM servers WHERE id = ?1",
                [server_id],
                |row| row.get::<_, String>(0),
            ).ok()
        } else {
            None
        }
    } else {
        None
    };

    // Emit initial status & progress immediately so UI never stalls on "Starting SteamCMD wrapper process..."
    if update_on_start {
        let _ = app_handle.emit("server-status-change", serde_json::json!({ "server_id": server_id, "status": "updating", "is_ase": false, "server_type": "ASA" }));
        if let Some(ref path) = early_install_path {
            crate::services::server_installer::emit_install_step(
                app_handle,
                path,
                "preparing",
                2.0,
                "Syncing server config & preparing pre-start update...",
                Some("info"),
            );
        }
    } else {
        let _ = app_handle.emit("server-status-change", serde_json::json!({ "server_id": server_id, "status": "starting", "is_ase": false, "server_type": "ASA" }));
    }

    let result = perform_server_startup_inner(app_handle, server_id, update_on_start, force_wipe_dinos).await;
    if let Err(ref e) = result {
        // Do not overwrite 'updating' status or clobber active update progress if another update holds the lock
        let update_still_active = ServerUpdateGuard::is_active(server_id)
            || e.to_lowercase().contains("update already in progress");
        if update_still_active {
            return result;
        }

        // Reset status back to stopped (non-blocking)
        let _ = state.db.lock().map(|db| {
            let _ = db.get_connection().map(|conn| {
                let _ = conn.execute("UPDATE servers SET status = 'stopped' WHERE id = ?1", [server_id]);
            });
        });
        let _ = app_handle.emit("server-status-change", serde_json::json!({ "server_id": server_id, "status": "stopped", "is_ase": false, "server_type": "ASA" }));
        let _ = app_handle.emit("server_log", serde_json::json!({
            "server_id": server_id,
            "line": format!("❌ Startup failed: {}", e),
            "is_stderr": true,
        }));
        
        let wh_handle = app_handle.clone();
        let err_clone = e.clone();
        tauri::async_runtime::spawn(async move {
            let name = crate::services::discord::get_server_name(&wh_handle, server_id);
            crate::services::discord::send_discord_webhook(
                &wh_handle,
                "serverStart",
                crate::services::discord::DiscordEmbed::scheduled_task(
                    &name,
                    "Server Startup Failed",
                    &format!("❌ Server startup failed: **{}**", err_clone),
                ),
            ).await;
        });

        // Also emit an install-progress error so any open installer progress UI gets closed or shows the error
        let install_path_opt = early_install_path.or_else(|| {
            state.db.lock().ok().and_then(|db| {
                db.get_connection().ok().and_then(|conn| {
                    conn.query_row(
                        "SELECT install_path FROM servers WHERE id = ?1",
                        [server_id],
                        |row| row.get::<_, String>(0)
                    ).ok()
                })
            })
        });
        if let Some(path) = install_path_opt {
            let _ = app_handle.emit("install-progress", crate::services::server_installer::InstallProgress {
                install_path: crate::services::server_installer::normalize_install_path_for_display(&path),
                stage: "error".to_string(),
                progress: 0.0,
                message: e.clone(),
                is_complete: false,
                is_error: true,
            });
        }
    }
    result
}

/// Auto-heals corrupted SQLite world save databases for ARK Survival Ascended (e.g. Astraeos / Atlas saves).
/// If `PRAGMA quick_check;` indicates corruption or the SQLite database fails to open:
/// 1. Backs up the corrupted database and WAL/SHM to `<stem>_corrupted_<timestamp>.db`.
/// 2. Finds the newest healthy `.bak` or timestamped backup file that passes `PRAGMA quick_check;`.
/// 3. Restores the healthy backup to `<MapName>.db`.
/// 4. Deletes leftover `.db-wal` and `.db-shm` so stale transactions do not corrupt the restored save.
/// 5. Emits an informative event log and Discord alert.
pub fn auto_heal_corrupted_sqlite_save(
    install_path: &str,
    map_name: &str,
    app_handle: &tauri::AppHandle,
    server_id: i64,
) -> Result<bool, String> {
    let install_buf = PathBuf::from(install_path);
    let saved_arks = install_buf.join("ShooterGame").join("Saved").join("SavedArks");
    if !saved_arks.exists() {
        return Ok(false);
    }

    let raw_map = map_name.trim();
    let normalized_map = crate::services::config_generator::normalize_map_name(raw_map);

    // Potential primary SQLite database paths
    let candidate_db_paths = vec![
        saved_arks.join(&normalized_map).join(format!("{}.db", normalized_map)),
        saved_arks.join(raw_map).join(format!("{}.db", raw_map)),
        saved_arks.join(format!("{}.db", normalized_map)),
        saved_arks.join(format!("{}.db", raw_map)),
    ];

    let mut active_db: Option<PathBuf> = None;
    for p in candidate_db_paths {
        if p.exists() && p.is_file() {
            active_db = Some(p);
            break;
        }
    }

    // If still not found by direct paths, search saved_arks for any *.db file that isn't a backup
    if active_db.is_none() {
        for entry in walkdir::WalkDir::new(&saved_arks).max_depth(2).into_iter().filter_map(|e| e.ok()) {
            let path = entry.path();
            if path.is_file() && path.extension().and_then(|s: &std::ffi::OsStr| s.to_str()) == Some("db") {
                let fname = path.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
                if !fname.contains("corrupted") && !fname.contains("backup") && !fname.contains("bak") && !fname.contains('_') {
                    active_db = Some(path.to_path_buf());
                    break;
                }
            }
        }
    }

    let db_path = match active_db {
        Some(p) => p,
        None => return Ok(false),
    };

    // Test SQLite database integrity
    let is_corrupted = match rusqlite::Connection::open_with_flags(&db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE) {
        Ok(conn) => {
            let _ = conn.busy_timeout(std::time::Duration::from_millis(1500));
            // Try passive checkpoint first to integrate any valid WAL frames
            let _ = conn.execute_batch("PRAGMA wal_checkpoint(PASSIVE);");
            let check: Result<String, _> = conn.query_row("PRAGMA quick_check(1);", [], |r| r.get(0));
            match check {
                Ok(status) => status.trim().to_lowercase() != "ok",
                Err(e) => {
                    println!("  ⚠️ [SQLite Save Doctor] PRAGMA quick_check failed on {}: {}", db_path.display(), e);
                    true
                }
            }
        }
        Err(e) => {
            println!("  ⚠️ [SQLite Save Doctor] Failed to open SQLite save {}: {}", db_path.display(), e);
            true
        }
    };

    if !is_corrupted {
        return Ok(false);
    }

    println!("🚨 [SQLite Save Doctor] Corrupted SQLite save detected at {}", db_path.display());

    let parent_dir = db_path.parent().unwrap_or(&saved_arks);
    let stem = db_path.file_stem().and_then(|s| s.to_str()).unwrap_or("save");
    let ts = chrono::Local::now().format("%Y%m%d_%H%M%S").to_string();

    // 1. Preserve corrupted save
    let corrupted_dest = parent_dir.join(format!("{}_corrupted_{}.db", stem, ts));
    if let Err(e) = std::fs::copy(&db_path, &corrupted_dest) {
        println!("  ⚠️ Could not archive corrupted DB file: {}", e);
    }
    let wal_path = db_path.with_extension("db-wal");
    if wal_path.exists() {
        let _ = std::fs::copy(&wal_path, parent_dir.join(format!("{}_corrupted_{}.db-wal", stem, ts)));
    }
    let shm_path = db_path.with_extension("db-shm");
    if shm_path.exists() {
        let _ = std::fs::copy(&shm_path, parent_dir.join(format!("{}_corrupted_{}.db-shm", stem, ts)));
    }

    // 2. Locate newest healthy backup in parent_dir or SavedArks
    let mut candidates: Vec<(PathBuf, std::time::SystemTime)> = Vec::new();
    if let Ok(entries) = std::fs::read_dir(parent_dir) {
        for entry in entries.filter_map(|e| e.ok()) {
            let p = entry.path();
            if p.is_file() && p != db_path {
                let name = p.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
                if (name.ends_with(".db") || name.ends_with(".bak") || name.ends_with(".db.bak"))
                    && !name.contains("corrupted")
                {
                    if let Ok(meta) = p.metadata() {
                        if meta.len() > 1024 {
                            let mod_time = meta.modified().unwrap_or(std::time::SystemTime::UNIX_EPOCH);
                            candidates.push((p, mod_time));
                        }
                    }
                }
            }
        }
    }

    // Sort descending (newest first)
    candidates.sort_by(|a, b| b.1.cmp(&a.1));

    let mut healthy_backup: Option<PathBuf> = None;
    for (cand_path, _) in candidates {
        if let Ok(test_conn) = rusqlite::Connection::open_with_flags(&cand_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY) {
            let _ = test_conn.busy_timeout(std::time::Duration::from_millis(1500));
            if let Ok(res) = test_conn.query_row::<String, _, _>("PRAGMA quick_check(1);", [], |r| r.get(0)) {
                if res.trim().to_lowercase() == "ok" {
                    healthy_backup = Some(cand_path);
                    break;
                }
            }
        }
    }

    if let Some(backup_to_restore) = healthy_backup {
        println!(
            "🛡️ [SQLite Save Doctor] Restoring healthy backup '{}' -> '{}'",
            backup_to_restore.display(),
            db_path.display()
        );

        std::fs::copy(&backup_to_restore, &db_path)
            .map_err(|e| format!("Failed to copy healthy backup to primary DB: {}", e))?;

        // Remove stale WAL and SHM files so the engine doesn't replay corrupted journal transactions
        let _ = std::fs::remove_file(&wal_path);
        let _ = std::fs::remove_file(&shm_path);

        let backup_fname = backup_to_restore.file_name().unwrap_or_default().to_string_lossy().to_string();
        let notice = format!(
            "🛡️ Auto-Heal: Repaired corrupted SQLite world database for server {} (Map: {}). Restored healthy backup '{}'. Corrupted save preserved as '{}_corrupted_{}.db'.",
            server_id, map_name, backup_fname, stem, ts
        );
        println!("{}", notice);

        let _ = app_handle.emit("server_log", serde_json::json!({
            "server_id": server_id,
            "line": notice.clone(),
            "is_stderr": false,
        }));

        let app_wh = app_handle.clone();
        let server_name = crate::services::discord::get_server_name(&app_wh, server_id);
        tauri::async_runtime::spawn(async move {
            crate::services::discord::send_discord_webhook(
                &app_wh,
                "serverStart",
                crate::services::discord::DiscordEmbed::scheduled_task(
                    &server_name,
                    "Database Auto-Heal Succeeded",
                    &notice,
                ),
            ).await;
        });

        Ok(true)
    } else {
        Err(format!(
            "Detected corrupted SQLite save at '{}', but no healthy backup (.bak or .db) was found in '{}'. Corrupted save safely backed up to '{}'.",
            db_path.display(),
            parent_dir.display(),
            corrupted_dest.display()
        ))
    }
}

// Extracted logic for readability and better error handling in the async block
async fn perform_server_startup_inner(
    app_handle: &tauri::AppHandle,
    server_id: i64,
    update_on_start: bool,
    force_wipe_dinos: bool,
) -> Result<(), String> {
    println!(
        "  🔍 [Debug] perform_server_startup entered for {}",
        server_id
    );
    let state = app_handle.state::<AppState>();

    {
        println!("  🔍 [Debug] Acquiring DB lock for Config Generation...");
        // Lock the database to pass a reference to generate_config
        let db_lock = state.db.lock().map_err(|e| e.to_string())?;
        println!("  ✅ [Debug] DB lock acquired. Getting connection...");
        let conn = db_lock.get_connection().map_err(|e| e.to_string())?;

        // Sync from INI first if Beacon or manual Notepad edits happened while offline
        if let Ok((inst_path, s_type, map_name)) = conn.query_row(
            "SELECT install_path, server_type, map_name FROM servers WHERE id = ?1",
            [server_id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?.unwrap_or_else(|| "ASA".to_string()), r.get::<_, String>(2)?)),
        ) {
            // Restore INI edits saved while the server was running (or shutdown-guard snapshots
            // only when no newer manual edit occurred after shutdown). Respect user_config_folder.
            let user_cfg_key = if s_type == "ASE" { "ase_user_config_folder" } else { "user_config_folder" };
            let user_cfg_folder: Option<String> = conn
                .query_row(
                    "SELECT value FROM settings WHERE key = ?1",
                    [user_cfg_key],
                    |r| r.get::<_, String>(0),
                )
                .ok()
                .filter(|f| !f.trim().is_empty() && std::path::Path::new(f).is_dir());
            crate::commands::config::apply_pending_config_saves_with_user_folder(
                &inst_path,
                &s_type,
                user_cfg_folder.as_deref(),
            );

            let _ = crate::services::ini_sync::sync_server_from_ini_if_changed(
                &conn,
                server_id,
                &std::path::PathBuf::from(&inst_path),
                &s_type,
            );

            // Auto-heal corrupted SQLite save if detected (e.g. FAtlasSaveManager::LoadOperationSql corruption)
            let _ = auto_heal_corrupted_sqlite_save(&inst_path, &map_name, app_handle, server_id);
        }

        println!("  🔍 [Debug] Calling ConfigGenerator::generate_config...");
        if let Err(e) = crate::services::config_generator::ConfigGenerator::generate_config(
            app_handle, &conn, server_id,
        ) {
            println!(
                "⚠️ Failed to sync config files (Server will start with current on-disk config): {}",
                e
            );
            // ... emit log ...
        } else {
            println!("✅ Configuration synced successfully.");
        }
    } // Lock released
    println!("  ✅ [Debug] Config block finished. DB lock released.");

    // === Live Port conflict detection with protocol-specific check ===
    {
        let (game_port, query_port, rcon_port, rcon_enabled): (u16, u16, u16, bool) = {
            let db = state.db.lock().map_err(|e| e.to_string())?;
            let conn = db.get_connection().map_err(|e| e.to_string())?;
            conn.query_row(
                "SELECT game_port, query_port, rcon_port, COALESCE(rcon_enabled, 1) FROM servers WHERE id = ?1",
                [server_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get::<_, i32>(3).unwrap_or(1) != 0)),
            )
            .map_err(|e| format!("Failed to get ports: {}", e))?
        };

        let mut ports_to_check: Vec<(&str, u16, bool)> = Vec::new();
        if game_port > 0 {
            ports_to_check.push(("Game", game_port, true)); // UDP
        }
        if query_port > 0 {
            ports_to_check.push(("Query", query_port, true)); // UDP
        }
        if rcon_enabled && rcon_port > 0 {
            ports_to_check.push(("RCON", rcon_port, false)); // TCP
        }

        // Allow up to 5 seconds for closing sockets / TIME_WAIT from recent restarts to clear
        let mut port_wait_attempts = 0;
        loop {
            let mut port_in_use: Option<(&str, u16, bool)> = None;
            for &(name, port, is_udp) in &ports_to_check {
                let in_use = if is_udp {
                    crate::services::network::is_udp_port_in_use(port)
                } else {
                    crate::services::network::is_tcp_port_in_use(port)
                };
                if in_use {
                    port_in_use = Some((name, port, is_udp));
                    break;
                }
            }

            if let Some((p_name, my_port, _)) = port_in_use {
                // Determine FIRST whether another RUNNING/STARTING server in the manager actively owns this port.
                // Never kill processes belonging to another managed server instance!
                let (owner_name, owner_id) = {
                    let db = state.db.lock().map_err(|e| e.to_string())?;
                    let conn = db.get_connection().map_err(|e| e.to_string())?;
                    let mut name = String::from("an unknown process");
                    let mut id = 0i64;
                    
                    if let Ok(mut stmt) = conn.prepare("SELECT id, name, game_port, query_port, rcon_port, COALESCE(rcon_enabled, 1) FROM servers WHERE id != ?1 AND status IN ('running', 'online', 'starting', 'restarting')") {
                        if let Ok(mut rows) = stmt.query([server_id]) {
                            while let Ok(Some(row)) = rows.next() {
                                let other_id: i64 = row.get(0).unwrap_or(0);
                                let other_name_str: String = row.get(1).unwrap_or_default();
                                let other_gp: u16 = row.get(2).unwrap_or(0);
                                let other_qp: u16 = row.get(3).unwrap_or(0);
                                let other_rp: u16 = row.get(4).unwrap_or(0);
                                let other_rcon_en: bool = row.get::<_, i32>(5).unwrap_or(1) != 0;
                                
                                if other_gp == my_port || other_qp == my_port || (other_rcon_en && other_rp == my_port) {
                                    name = other_name_str;
                                    id = other_id;
                                    break;
                                }
                            }
                        }
                    }
                    if id == 0 {
                        if let Ok(mut stmt) = conn.prepare("SELECT id, name, port, query_port, rcon_port FROM ase_servers WHERE status IN ('running', 'online', 'starting', 'restarting')") {
                            if let Ok(mut rows) = stmt.query([]) {
                                while let Ok(Some(row)) = rows.next() {
                                    let other_id: i64 = row.get(0).unwrap_or(0);
                                    let other_name_str: String = row.get(1).unwrap_or_default();
                                    let other_gp: u16 = row.get(2).unwrap_or(0);
                                    let other_qp: u16 = row.get(3).unwrap_or(0);
                                    let other_rp: u16 = row.get(4).unwrap_or(0);
                                    if other_gp == my_port || other_qp == my_port || other_rp == my_port {
                                        name = other_name_str;
                                        id = -other_id;
                                        break;
                                    }
                                }
                            }
                        }
                    }
                    (name, id)
                };

                if owner_id != 0 {
                    return Err(format!(
                        "{} Port {} is actively in use by running server '{}' (ID: {}). Change ports or stop the other server before starting.",
                        p_name, my_port, owner_name, owner_id.abs()
                    ));
                }

                if port_wait_attempts < 5 {
                    port_wait_attempts += 1;
                    println!("  ⏳ [Startup] {} Port {} busy/closing. Waiting 1s (attempt {}/5)...", p_name, my_port, port_wait_attempts);
                    state.process_manager.kill_server_ports_safe(server_id, &[my_port]);
                    tokio::time::sleep(std::time::Duration::from_millis(1000)).await;
                    continue;
                }

                println!("  ⚠️ [Startup] Port {} still reported busy after retries, proceeding with launch (Unreal Engine net driver will bind or log).", my_port);
                break;
            } else {
                break;
            }
        }
        println!("  ✅ Port conflict check passed for server {}", server_id);
    }

    // Get server details including cluster info
    println!("  🔍 [Debug] Acquiring DB lock for Server Details...");
    let (
        install_path,
        map_name,
        session_name,
        game_port,
        query_port,
        rcon_port,
        max_players,
        server_password,
        admin_password,
        ip_address,
        _cluster_id,
        cluster_name,
        cluster_path,
        custom_args,
        server_type,
        battleye,
        rcon_enabled,
    ): (
        String,
        String,
        String,
        u16,
        u16,
        u16,
        i32,
        Option<String>,
        String,
        Option<String>,
        Option<i64>,
        Option<String>,
        Option<String>,
        Option<String>,
        String,
        bool,
        bool,
    ) = {
        let db = state
            .db
            .lock()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
        let conn = db
            .get_connection()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;

        conn.query_row(
            "SELECT s.install_path, s.map_name, s.session_name, s.game_port, s.query_port, s.rcon_port, 
             s.max_players, s.server_password, s.admin_password, s.ip_address, s.cluster_id,
             COALESCE(c.cluster_id_string, c.name), c.cluster_path, s.custom_args, s.server_type, s.battleye, s.rcon_enabled
             FROM servers s
             LEFT JOIN clusters c ON s.cluster_id = c.id
             WHERE s.id = ?1",
            [server_id],
            |row: &Row| {
                Ok((
                    row.get::<usize, String>(0)?,
                    row.get::<usize, String>(1)?,
                    row.get::<usize, String>(2)?,
                    row.get::<usize, u16>(3)?,
                    row.get::<usize, u16>(4)?,
                    row.get::<usize, u16>(5)?,
                    row.get::<usize, i32>(6)?,
                    row.get::<usize, Option<String>>(7)?,
                    row.get::<usize, String>(8)?,
                    row.get::<usize, Option<String>>(9)?,
                    row.get::<usize, Option<i64>>(10)?,
                    row.get::<usize, Option<String>>(11)?,
                    row.get::<usize, Option<String>>(12)?,
                    row.get::<usize, Option<String>>(13)?,
                    row.get::<usize, String>(14).unwrap_or_else(|_| "ASA".to_string()),
                    row.get::<usize, i32>(15).unwrap_or(1) != 0,
                    row.get::<usize, i32>(16).unwrap_or(1) != 0,
                ))
            },
        )
        .map_err(|e| format!("Server not found: {}", e))?
    };

    // Get enabled mods for this server
    let enabled_mods: Vec<String> = {
        let db = state
            .db
            .lock()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
        let conn = db
            .get_connection()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;

        let mut stmt = conn.prepare(
            "SELECT mod_id FROM mods WHERE server_id = ?1 AND enabled = 1 ORDER BY load_order ASC"
        ).map_err(|e: rusqlite::Error| e.to_string())?;

        let mut rows = stmt
            .query([server_id])
            .map_err(|e: rusqlite::Error| e.to_string())?;
        let mut mods = Vec::new();
        while let Some(row) = rows.next().map_err(|e: rusqlite::Error| e.to_string())? {
            if let Ok(mod_id) = row.get::<usize, String>(0) {
                mods.push(mod_id);
            }
        }
        mods
    };

    let install_path_buf = PathBuf::from(&install_path);

    // Pass all enabled mods to the server - ARK/CFCore will download any missing mods automatically
    if !enabled_mods.is_empty() {
        println!(
            "  🧩 Passing {} mods to server {} (ARK will download any missing mods)",
            enabled_mods.len(),
            server_id
        );
        for mod_id in &enabled_mods {
            println!("     - Mod: {}", mod_id);
        }
    }

    // Check if server executable exists
    let executable = if server_type == "ASE" {
        install_path_buf
            .join("ShooterGame")
            .join("Binaries")
            .join("Win64")
            .join("ShooterGameServer.exe")
    } else {
        install_path_buf
            .join("ShooterGame")
            .join("Binaries")
            .join("Win64")
            .join("ArkAscendedServer.exe")
    };

    if update_on_start {
        println!("  🔄 Update requested before start. Initiating SteamCMD update...");

        let _update_guard = ServerUpdateGuard::try_acquire(server_id).ok_or_else(|| {
            format!(
                "Update already in progress for server {}. Please wait for it to complete.",
                server_id
            )
        })?;

        // Update status to 'updating'
        {
            let db = state
                .db
                .lock()
                .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
            let conn = db
                .get_connection()
                .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
            conn.execute(
                "UPDATE servers SET status = 'updating' WHERE id = ?1",
                [server_id],
            )
            .map_err(|e| rusqlite::Error::to_string(&e))?;
        }

        crate::services::server_installer::emit_install_step(
            app_handle,
            &install_path,
            "preparing",
            8.0,
            "Launching SteamCMD pre-start update...",
            Some("info"),
        );

        // Run update via SteamCMD
        let installer = ServerInstaller::new(app_handle.clone(), install_path_buf.to_string_lossy().to_string());
        installer.update_server(&install_path_buf, &server_type).await?;
        println!("  ✅ Server update complete.");
    } else if !executable.exists() {
        // Server executable not found, trigger installation
        println!("  📥 Server executable not found, starting automatic download...");

        let _update_guard = ServerUpdateGuard::try_acquire(server_id).ok_or_else(|| {
            format!(
                "Update already in progress for server {}. Please wait for it to complete.",
                server_id
            )
        })?;

        // Update status to 'updating' to show download progress
        {
            let db = state
                .db
                .lock()
                .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
            let conn = db
                .get_connection()
                .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
            conn.execute(
                "UPDATE servers SET status = 'updating' WHERE id = ?1",
                [server_id],
            )
            .map_err(|e: rusqlite::Error| e.to_string())?;
        }

        let _ = app_handle.emit("server-status-change", serde_json::json!({ "server_id": server_id, "status": "updating", "is_ase": false, "server_type": "ASA" }));
        crate::services::server_installer::emit_install_step(
            app_handle,
            &install_path,
            "preparing",
            8.0,
            "Server files missing — downloading server via SteamCMD...",
            Some("info"),
        );

        // Run the installation via SteamCMD
        let installer = ServerInstaller::new(app_handle.clone(), install_path_buf.to_string_lossy().to_string());
        installer.install_server(&install_path_buf, &server_type, None).await?;

        println!("  ✅ Server download complete, now starting...");
    }

    // === BUG FIX 7: Mod integrity warnings (informational only — ARK auto-downloads missing) ===
    if !enabled_mods.is_empty() {
        let mods_dir = install_path_buf
            .join("ShooterGame")
            .join("Binaries")
            .join("Win64")
            .join("ShooterGame")
            .join("Mods");
        for mod_id in &enabled_mods {
            let mod_path = mods_dir.join(mod_id);
            if !mod_path.exists() {
                println!("  ⚠️ Mod {} not found locally — ARK will attempt to download it on startup", mod_id);
                let _ = app_handle.emit(
                    "server_log",
                    serde_json::json!({
                        "server_id": server_id,
                        "line": format!("⚠️ Mod {} not found locally — will be downloaded on startup", mod_id),
                        "is_stderr": false
                    }),
                );
            }
        }
    }

    // === BUG FIX 6: Auto-create firewall rules on every start (idempotent) ===
    {
        let fw_state = app_handle.state::<AppState>();
        match crate::commands::firewall::create_firewall_rules(fw_state, server_id).await {
            Ok(result) => {
                if result.success {
                    println!("  🔥 Firewall rules verified/created for server {}", server_id);
                } else {
                    println!("  ⚠️ Firewall rule creation skipped or failed: {}", result.message);
                }
            }
            Err(e) => {
                println!("  ⚠️ Firewall check failed (non-blocking): {}", e);
            }
        }
    }

    // Start the server process with all enabled mods (ARK will download missing ones)
    let mods_option = if enabled_mods.is_empty() {
        None
    } else {
        Some(enabled_mods.as_slice())
    };

    println!(
        "  🔍 [Debug] Server params: Path={:?}, Port={}, Map={}",
        install_path_buf, game_port, map_name
    );

    let effective_custom_args = if force_wipe_dinos {
        let mut base = custom_args.unwrap_or_default();
        if !base.contains("-ForceRespawnDinos") {
            println!("  🦖 Injecting -ForceRespawnDinos flag for server {} to purge corrupted actor references on boot", server_id);
            if !base.is_empty() {
                base.push(' ');
            }
            base.push_str("-ForceRespawnDinos");
        }
        Some(base)
    } else {
        custom_args
    };

    state
        .process_manager
        .start_server(
            server_id,
            &server_type,
            &install_path_buf,
            &map_name,
            &session_name,
            game_port,
            query_port,
            rcon_port,
            rcon_enabled,
            max_players,
            server_password.as_deref() as Option<&str>,
            &admin_password,
            ip_address.as_deref() as Option<&str>,
            cluster_name.as_deref() as Option<&str>,
            cluster_path.as_deref() as Option<&str>,
            mods_option,
            effective_custom_args.as_deref() as Option<&str>,
            battleye,
        )
        .map_err(|e: AnyhowError| {
            println!("  ❌ [Debug] Process Manager failed to start: {}", e);
            e.to_string()
        })?;

    println!("  ✅ [Debug] Process Manager returned success");

    // Update status in database
    {
        let db = state
            .db
            .lock()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
        let conn = db
            .get_connection()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
        conn.execute(
            "UPDATE servers SET status = 'running', last_started = datetime('now') WHERE id = ?1",
            [server_id],
        )
        .map_err(|e: rusqlite::Error| e.to_string())?;
    }

    println!("  ✅ Server {} started", server_id);

    // Start log watcher for anomaly detection
    let has_mods = !enabled_mods.is_empty();
    let _ = state.log_watcher.start_watching(server_id, install_path_buf.clone(), has_mods);
    Ok(())
}

/// Start server explicitly without any mods (for troubleshooting)
#[tauri::command]
pub async fn start_server_no_mods(
    app_handle: tauri::AppHandle,
    state: State<'_, AppState>,
    server_id: i64,
) -> Result<(), String> {
    println!("▶️ Starting server {} (NO MODS MODE)", server_id);

    // Get server details including cluster info
    let (
        install_path,
        map_name,
        session_name,
        game_port,
        query_port,
        rcon_port,
        max_players,
        server_password,
        admin_password,
        ip_address,
        cluster_name,
        cluster_path,
        custom_args,
        server_type,
        battleye,
        rcon_enabled,
    ): (
        String,
        String,
        String,
        u16,
        u16,
        u16,
        i32,
        Option<String>,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
        String,
        bool,
        bool,
    ) = {
        let db = state
            .db
            .lock()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
        let conn = db
            .get_connection()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;

        if let Ok((inst_path, s_type)) = conn.query_row(
            "SELECT install_path, server_type FROM servers WHERE id = ?1",
            [server_id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?.unwrap_or_else(|| "ASA".to_string()))),
        ) {
            let _ = crate::services::ini_sync::sync_server_from_ini_if_changed(
                &conn,
                server_id,
                &std::path::PathBuf::from(inst_path),
                &s_type,
            );
        }

        // Join with clusters table to get cluster details if assigned
        conn.query_row(
            "SELECT s.install_path, s.map_name, s.session_name, s.game_port, s.query_port, s.rcon_port, 
             s.max_players, s.server_password, s.admin_password, s.ip_address,
             c.name, c.cluster_path, s.custom_args, s.server_type, s.battleye, s.rcon_enabled
             FROM servers s
             LEFT JOIN clusters c ON s.cluster_id = c.id
             WHERE s.id = ?1",
            [server_id],
            |row: &Row| {
                Ok((
                    row.get::<usize, String>(0)?,
                    row.get::<usize, String>(1)?,
                    row.get::<usize, String>(2)?,
                    row.get::<usize, u16>(3)?,
                    row.get::<usize, u16>(4)?,
                    row.get::<usize, u16>(5)?,
                    row.get::<usize, i32>(6)?,
                    row.get::<usize, Option<String>>(7)?,
                    row.get::<usize, String>(8)?,
                    row.get::<usize, Option<String>>(9)?,
                    row.get::<usize, Option<String>>(10)?,
                    row.get::<usize, Option<String>>(11)?,
                    row.get::<usize, Option<String>>(12)?,
                    row.get::<usize, String>(13).unwrap_or_else(|_| "ASA".to_string()),
                    row.get::<usize, i32>(14).unwrap_or(1) != 0,
                    row.get::<usize, i32>(15).unwrap_or(1) != 0,
                ))
            },
        )
        .map_err(|e| format!("Server not found: {}", e))?
    };

    let install_path_buf = PathBuf::from(&install_path);

    // Check if server executable exists
    let executable = if server_type == "ASE" {
        install_path_buf
            .join("ShooterGame")
            .join("Binaries")
            .join("Win64")
            .join("ShooterGameServer.exe")
    } else {
        install_path_buf
            .join("ShooterGame")
            .join("Binaries")
            .join("Win64")
            .join("ArkAscendedServer.exe")
    };

    if !executable.exists() {
        println!("  📥 Server executable not found, starting automatic download...");
        // Send a temporary "updating" status so UI shows something happening
        {
            let db = state
                .db
                .lock()
                .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
            let conn = db
                .get_connection()
                .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
            conn.execute(
                "UPDATE servers SET status = 'updating' WHERE id = ?1",
                [server_id],
            )
            .map_err(|e: rusqlite::Error| e.to_string())?;
        }

        // Run the installation via SteamCMD
        let installer = ServerInstaller::new(app_handle.clone(), install_path_buf.to_string_lossy().to_string());
        installer.install_server(&install_path_buf, &server_type, None).await?;

        println!("  ✅ Server download complete, now starting...");
    }

    // Start server WITHOUT mods
    state
        .process_manager
        .start_server(
            server_id,
            &server_type,
            &install_path_buf,
            &map_name,
            &session_name,
            game_port,
            query_port,
            rcon_port,
            rcon_enabled,
            max_players,
            server_password.as_deref() as Option<&str>,
            &admin_password,
            ip_address.as_deref() as Option<&str>,
            cluster_name.as_deref() as Option<&str>,
            cluster_path.as_deref() as Option<&str>,
            None, // No mods
            custom_args.as_deref() as Option<&str>,
            battleye,
        )
        .map_err(|e: AnyhowError| e.to_string())?;

    // Update status in database
    {
        let db = state
            .db
            .lock()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
        let conn = db
            .get_connection()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
        conn.execute(
            "UPDATE servers SET status = 'running', last_started = datetime('now') WHERE id = ?1",
            [server_id],
        )
        .map_err(|e: rusqlite::Error| e.to_string())?;
    }

    println!("  ✅ Server {} started (NO MODS)", server_id);

    // Start log watcher for anomaly detection (no mods enabled since this was explicitly started without mods)
    let _ = state.log_watcher.start_watching(server_id, install_path_buf.clone(), false);
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ShutdownOutcome {
    GracefullyStopped,
    AlreadyStopped,
    ForcedStop,
}

/// Graceful stop helper: SaveWorld → DoExit (reusing shared RconState, bounded timeout,
/// no EOF reconnect loop) → verified exit → policy-approved cleanup if still alive.
/// Never reports success if a verified ARK process remains active.
async fn graceful_stop(state: &State<'_, AppState>, server_id: i64) -> Result<ShutdownOutcome, String> {
    use tauri::Manager;

    let save_gen_before = crate::commands::config::current_config_save_generation();

    // Snapshot DB metadata in a single tight lock scope (never held across RCON/sleeps/IO).
    let (install_path, server_type, rcon_enabled, rcon_port, admin_password, ip_address, stored_pid): (
        String,
        String,
        bool,
        u16,
        String,
        Option<String>,
        Option<u32>,
    ) = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT install_path, COALESCE(server_type, 'ASA'), COALESCE(rcon_enabled, 1), rcon_port, admin_password, ip_address, process_id FROM servers WHERE id = ?1",
            [server_id],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get::<_, i32>(2).unwrap_or(1) != 0,
                    row.get::<_, u16>(3).unwrap_or(0),
                    row.get::<_, String>(4).unwrap_or_default(),
                    row.get::<_, Option<String>>(5)?,
                    row.get::<_, Option<u32>>(6)?,
                ))
            },
        )
        .map_err(|e| format!("Server not found: {}", e))?
    };

    let tracked_running = state.process_manager.is_running(server_id);
    let stored_pid_alive = stored_pid
        .map(crate::services::process_manager::is_ark_pid)
        .unwrap_or(false);

    if !tracked_running && !stored_pid_alive {
        // Ensure no stale handle/entry remains in process_manager
        state.process_manager.force_cleanup_server_entry(server_id);
        return Ok(ShutdownOutcome::AlreadyStopped);
    }

    // Mark server as intentionally stopping BEFORE sending DoExit so watchdog & monitor
    // never mistake graceful exit for a crash.
    state.process_manager.set_pending_stop_reason(
        server_id,
        crate::services::process_manager::StopReason::UserAction,
    );
    if let Some(guardian) = state.app_handle.try_state::<crate::services::guardian::GuardianState>() {
        let guard = guardian.0.lock().await;
        guard.mark_as_stopping(server_id).await;
    }

    // Snapshot on-disk configuration files before DoExit (uses user_config_folder if active).
    let user_folder = crate::commands::config::resolve_user_config_folder(state, &server_type);
    let config_dir = crate::commands::config::get_config_write_dir(
        &install_path,
        &server_type,
        user_folder.as_deref(),
    );
    let g_path = config_dir.join("GameUserSettings.ini");
    let gm_path = config_dir.join("Game.ini");
    let pre_exit_gus = std::fs::read_to_string(&g_path).ok();
    let pre_exit_game = std::fs::read_to_string(&gm_path).ok();
    let gus_path_opt = Some(g_path);
    let game_path_opt = Some(gm_path);

    let mut exited_gracefully = false;
    let clean_password = admin_password
        .split("?ServerPassword=")
        .next()
        .unwrap_or(&admin_password)
        .to_string();

    // Reuse the shared RconState session to avoid opening a competing second TCP connection
    // against Unreal Engine's RCON subsystem.
    let shared_rcon = state
        .app_handle
        .try_state::<crate::commands::rcon::RconState>()
        .map(|s| s.0.clone());

    if rcon_enabled && rcon_port > 0 && !clean_password.trim().is_empty() {
        let rcon = shared_rcon.unwrap_or_else(crate::services::rcon::RconService::new);
        let rcon_host = ip_address
            .as_deref()
            .map(str::trim)
            .filter(|ip| !ip.is_empty() && *ip != "0.0.0.0")
            .unwrap_or("127.0.0.1");

        println!(
            "  📡 Attempting RCON connection for graceful shutdown of server {} ({}:{})...",
            server_id, rcon_host, rcon_port
        );
        let rcon_connected = match tokio::time::timeout(
            std::time::Duration::from_secs(5),
            rcon.connect(server_id, rcon_host, rcon_port, &clean_password),
        )
        .await
        {
            Ok(Ok(resp)) => resp.success,
            Ok(Err(e)) => {
                println!("  ⚠️ RCON connection failed for server {}: {} — skipping RCON DoExit", server_id, e);
                false
            }
            Err(_) => {
                println!("  ⚠️ RCON connection timed out (5s) for server {} — skipping RCON DoExit", server_id);
                false
            }
        };

        if rcon_connected {
            // Step 2: SaveWorld (bounded 15s timeout)
            println!("  💾 Sending SaveWorld command...");
            match tokio::time::timeout(
                std::time::Duration::from_secs(15),
                rcon.save_world(server_id),
            )
            .await
            {
                Ok(Ok(_)) => println!("  ✅ SaveWorld completed successfully"),
                Ok(Err(e)) => println!("  ⚠️ SaveWorld failed: {} — continuing shutdown", e),
                Err(_) => println!("  ⚠️ SaveWorld timed out (15s) — continuing shutdown"),
            }

            // Brief pause to let the save flush to disk
            tokio::time::sleep(std::time::Duration::from_secs(5)).await;

            // Step 3: DoExit with explicit result handling and NO EOF reconnect loop
            println!("  🚪 Sending DoExit command to server {}...", server_id);
            let doexit_result = tokio::time::timeout(
                std::time::Duration::from_secs(8),
                rcon.send_shutdown_command(server_id, "DoExit"),
            )
            .await;

            match doexit_result {
                Ok(Ok(crate::services::ark_rcon::ShutdownCommandResult::Acknowledged(body))) => {
                    println!("  ✅ DoExit acknowledged by server {} ({})", server_id, body.trim());
                }
                Ok(Ok(crate::services::ark_rcon::ShutdownCommandResult::ConnectionClosedAfterSend)) => {
                    println!("  ✅ DoExit sent to server {}; RCON socket closed as expected during exit", server_id);
                }
                Ok(Ok(crate::services::ark_rcon::ShutdownCommandResult::TimedOutAfterSend)) => {
                    println!("  ⚠️ DoExit sent to server {}; no reply within timeout — verifying process exit", server_id);
                }
                Ok(Err(e)) => {
                    println!("  ⚠️ DoExit failed for server {}: {} — verifying process exit", server_id, e);
                }
                Err(_) => {
                    println!("  ⚠️ DoExit call timed out (8s) for server {} — verifying process exit", server_id);
                }
            }

            // Step 4: Wait up to 30 seconds for natural exit and SQLite WAL checkpointing
            let mut wait_count = 0u32;
            while wait_count < 30 {
                let still_running = state.process_manager.is_running(server_id)
                    || stored_pid
                        .map(crate::services::process_manager::is_ark_pid)
                        .unwrap_or(false);
                if !still_running {
                    exited_gracefully = true;
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                wait_count += 1;
                if wait_count % 5 == 0 {
                    println!(
                        "  ⏳ Waiting for server {} to gracefully finish and checkpoint SQLite save ({}s/30s)...",
                        server_id, wait_count
                    );
                }
            }

            if exited_gracefully {
                println!("  ✅ Server {} exited gracefully after DoExit", server_id);
            } else {
                println!(
                    "  ⚠️ Server {} still running after 30s DoExit — applying safe stop cleanup",
                    server_id
                );
            }
        }

        // Always remove any lingering RCON session after shutdown attempt
        let _ = rcon.disconnect(server_id).await;
    } else {
        println!(
            "  ℹ️ Skipping RCON graceful shutdown for server {} (rcon_enabled={}, rcon_port={})",
            server_id, rcon_enabled, rcon_port
        );
    }

    // Step 5: Process manager cleanup & policy-approved termination if still active
    state
        .process_manager
        .stop_server(server_id)
        .map_err(|e: AnyhowError| e.to_string())?;

    // Verify the actual OS process terminated before reporting stopped
    let still_alive_after_stop = if let Some(pid) = stored_pid {
        if crate::services::process_manager::is_ark_pid(pid) {
            crate::services::process_manager::wait_for_pids_exit(
                &[pid],
                std::time::Duration::from_secs(3),
            );
            crate::services::process_manager::is_ark_pid(pid)
        } else {
            false
        }
    } else {
        false
    };

    if state.process_manager.is_running(server_id) || still_alive_after_stop {
        return Err(
            "The server is still running. Shutdown could not be confirmed.".to_string(),
        );
    }

    // Step 6: Shutdown Guard — Only protect against Unreal Engine exit overwrites when
    // no newer `save_config` write occurred during shutdown.
    let save_gen_after = crate::commands::config::current_config_save_generation();
    if save_gen_after == save_gen_before {
        for (path, saved) in [(&gus_path_opt, &pre_exit_gus), (&game_path_opt, &pre_exit_game)] {
            if let (Some(path), Some(saved)) = (path, saved) {
                if let Ok(current_on_disk) = std::fs::read_to_string(path) {
                    if current_on_disk != *saved {
                        println!(
                            "  🛡️ [Shutdown Guard] Detected Unreal Engine exit overwrite in {:?}. Restoring saved settings atomically...",
                            path.file_name().unwrap_or_default()
                        );
                        let _ = crate::services::ini_parser::IniParser::write_string_to_file_utf8(
                            path, saved,
                        );
                    }
                }
                crate::commands::config::queue_pending_config_restore(path, saved);
            }
        }
    } else {
        println!(
            "  🛡️ [Shutdown Guard] Skipping pre-exit snapshot restore for server {} because a newer config save occurred during shutdown.",
            server_id
        );
    }

    Ok(if exited_gracefully {
        ShutdownOutcome::GracefullyStopped
    } else {
        ShutdownOutcome::ForcedStop
    })
}

#[tauri::command]
pub async fn stop_server(state: State<'_, AppState>, server_id: i64) -> Result<(), String> {
    println!("⏹️ Stopping server {} (graceful)", server_id);

    let outcome = graceful_stop(&state, server_id).await?;

    // Persist 'stopped' ONLY after process exit has been confirmed
    {
        let db = state
            .db
            .lock()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
        let conn = db
            .get_connection()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
        conn.execute(
            "UPDATE servers SET status = 'stopped', process_id = NULL WHERE id = ?1",
            [server_id],
        )
        .map_err(|e: rusqlite::Error| e.to_string())?;
    }

    println!("  ✅ Server {} stopped (outcome: {:?})", server_id, outcome);

    // Stop log watcher after confirmed exit
    state.log_watcher.stop_watching(server_id);
    Ok(())
}

#[tauri::command]
pub async fn restart_server(state: State<'_, AppState>, server_id: i64, wipe_dinos: Option<bool>) -> Result<(), String> {
    println!("🔄 Restarting server {} (graceful stop first, wipe_dinos: {:?})", server_id, wipe_dinos);

    // If server_id is an ASE server, delegate to ASE restart handler
    let is_ase = {
        if let Ok(db) = state.db.lock() {
            if let Ok(conn) = db.get_connection() {
                conn.query_row(
                    "SELECT 1 FROM ase_servers WHERE id = ?1",
                    [server_id],
                    |_| Ok(true),
                ).unwrap_or(false)
            } else { false }
        } else { false }
    };

    if is_ase {
        return crate::ase::commands::server::restart_ase_server(state.app_handle.clone(), server_id, wipe_dinos, state).await;
    }

    // Retrieve old PID and ports before stopping
    let (old_pid, target_ports): (Option<u32>, Vec<u16>) = {
        if let Ok(db) = state.db.lock() {
            if let Ok(conn) = db.get_connection() {
                conn.query_row(
                    "SELECT process_id, game_port, query_port, rcon_port FROM servers WHERE id = ?1",
                    [server_id],
                    |row| {
                        let pid: Option<u32> = row.get(0)?;
                        let gp: u16 = row.get::<_, u16>(1).unwrap_or(0);
                        let qp: u16 = row.get::<_, u16>(2).unwrap_or(0);
                        let rp: u16 = row.get::<_, u16>(3).unwrap_or(0);
                        let mut p_vec = Vec::new();
                        if gp > 0 { p_vec.push(gp); }
                        if qp > 0 { p_vec.push(qp); }
                        if rp > 0 { p_vec.push(rp); }
                        Ok((pid, p_vec))
                    }
                ).unwrap_or((None, Vec::new()))
            } else { (None, Vec::new()) }
        } else { (None, Vec::new()) }
    };

    // Register stop reason so monitoring services know this is an intentional restart
    state.process_manager.set_pending_stop_reason(
        server_id,
        crate::services::process_manager::StopReason::RestartRequested,
    );
    if let Some(guardian) = state.app_handle.try_state::<crate::services::guardian::GuardianState>() {
        let guard = guardian.0.lock().await;
        guard.mark_as_stopping(server_id).await;
    }

    // Graceful stop before restart — ensures SaveWorld and DoExit are called
    let _ = graceful_stop(&state, server_id).await;

    // Poll until process is verified fully stopped
    let mut wait_attempts = 0;
    while state.process_manager.is_running(server_id) && wait_attempts < 25 {
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        wait_attempts += 1;
    }

    if state.process_manager.is_running(server_id) {
        println!("  ⚠️ Server {} still running after 25s — forcing process stop before restart", server_id);
        let _ = state.process_manager.stop_server_with_reason(
            server_id,
            crate::services::process_manager::StopReason::RestartRequested,
        );
    }

    // Wait for the specific OS PID to exit completely
    if let Some(_pid) = old_pid {
        let start_wait = std::time::Instant::now();
        while start_wait.elapsed().as_secs() < 15 {
            let is_alive = {
                let target_pid = sysinfo::Pid::from_u32(_pid);
                let mut sys = sysinfo::System::new();
                sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[target_pid]), true);
                sys.process(target_pid).is_some()
            };
            if !is_alive {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        }

        // Verify PID still belongs to an ARK server executable before terminating (guards against PID reuse)
        if crate::services::process_manager::kill_ark_pid_if_verified(_pid, server_id, "RESTART") {
            crate::services::process_manager::wait_for_pids_exit(
                &[_pid],
                std::time::Duration::from_secs(4),
            );
        }
    }

    // Kill lingering socket holders ONLY if not owned/tracked by another server
    state.process_manager.kill_server_ports_safe(server_id, &target_ports);
    for &p in &target_ports {
        let mut wait_count = 0;
        let is_udp = target_ports.first() == Some(&p) || (target_ports.len() > 1 && target_ports.get(1) == Some(&p));
        let check_in_use = || {
            if is_udp {
                crate::services::network::is_udp_port_in_use(p)
            } else {
                crate::services::network::is_tcp_port_in_use(p)
            }
        };
        while check_in_use() && wait_count < 6 {
            tokio::time::sleep(tokio::time::Duration::from_millis(500)).await;
            wait_count += 1;
        }
    }

    // Settle time for OS socket table & disk flushing
    tokio::time::sleep(std::time::Duration::from_secs(2)).await;

    // Clear residual tracking entry to ensure a pristine start
    state.process_manager.force_cleanup_server_entry(server_id);

    // Clean stale .temp cache folders that cause deserialization / mod compilation crashes
    if let Ok(db) = state.db.lock() {
        if let Ok(conn) = db.get_connection() {
            if let Ok(install_path) = conn.query_row(
                "SELECT install_path FROM servers WHERE id = ?1",
                [server_id],
                |row| row.get::<_, String>(0),
            ) {
                let p = PathBuf::from(install_path);
                let temp_dirs = [
                    p.join("ShooterGame").join("Binaries").join("Win64").join("ShooterGame").join(".temp"),
                    p.join("ShooterGame").join("Mods").join(".temp"),
                ];
                for t in &temp_dirs {
                    if t.exists() {
                        println!("  🧹 Cleaning stale temporary mod cache: {:?}", t);
                        let _ = std::fs::remove_dir_all(t);
                    }
                }
            }
        }
    }

    // Optional: Backup before restart
    let backup_before_restart = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT backup_before_restart FROM backup_policies WHERE server_id = ?1 AND enabled = 1",
            [server_id],
            |row| row.get::<_, bool>(0),
        ).unwrap_or(false)
    };

    if backup_before_restart {
        println!("💾 Policy Active: Creating backup before restart for server {}...", server_id);
        match crate::commands::backup::create_backup(
            state.clone(),
            server_id,
            "pre-restart".to_string(),
            None,
        ).await {
            Ok(_) => println!("✅ Pre-restart backup created successfully"),
            Err(err) => println!("⚠️ Pre-restart backup failed: {}", err),
        }
    }

    // Run full server startup pipeline (includes config generation, port checks, log watcher, Discord alerts, etc.)
    let app_handle = state.app_handle.clone();
    perform_server_startup(&app_handle, server_id, false, wipe_dinos.unwrap_or(false)).await?;

    if wipe_dinos.unwrap_or(false) {
        let app_clone = app_handle.clone();
        tauri::async_runtime::spawn(async move {
            for attempt in 1..=10 {
                tokio::time::sleep(std::time::Duration::from_secs(20)).await;
                if let Some(rcon_state) = app_clone.try_state::<RconState>() {
                    let rcon = &rcon_state.inner().0;
                    if let Ok(res) = rcon.send_command(server_id, "DestroyWildDinos").await {
                        let _ = rcon.send_command(server_id, "cheat DestroyWildDinos").await;
                        println!("✅ [ASA] DestroyWildDinos executed on restart attempt {}: {:?}", attempt, res.data);
                        break;
                    }
                }
            }
        });
    }

    println!("  ✅ Server {} restart sequence completed successfully", server_id);
    Ok(())
}

#[derive(serde::Serialize)]
pub struct ServerSaveInfo {
    pub has_saves: bool,
    pub player_count: usize,
    pub tribe_count: usize,
    pub save_file_size: u64,
    pub last_modified: Option<String>,
}

#[tauri::command]
pub async fn check_server_has_saves(
    state: State<'_, AppState>,
    server_id: i64,
) -> Result<ServerSaveInfo, String> {
    let install_path: String = {
        let db = state
            .db
            .lock()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
        let conn = db
            .get_connection()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;

        conn.query_row(
            "SELECT install_path FROM servers WHERE id = ?1",
            [server_id],
            |row| row.get(0),
        )
        .map_err(|e| format!("Server not found: {}", e))?
    };

    let saved_arks_dir = PathBuf::from(&install_path)
        .join("ShooterGame")
        .join("Saved")
        .join("SavedArks");

    let mut player_count = 0;
    let mut tribe_count = 0;
    let mut save_file_size = 0;
    let mut last_modified = None;

    if saved_arks_dir.exists() {
        if let Ok(entries) = std::fs::read_dir(&saved_arks_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if let Some(ext) = path.extension() {
                    let ext_str = ext.to_string_lossy().to_lowercase();
                    if ext_str == "arkprofile" {
                        player_count += 1;
                    } else if ext_str == "arktribe" {
                        tribe_count += 1;
                    } else if ext_str == "ark" {
                        if let Ok(meta) = entry.metadata() {
                            if meta.len() > save_file_size {
                                save_file_size = meta.len();
                                if let Ok(modified) = meta.modified() {
                                    let dt: chrono::DateTime<chrono::Utc> = modified.into();
                                    last_modified = Some(dt.to_rfc3339());
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let has_saves = player_count > 0 || tribe_count > 0 || save_file_size > 0;

    Ok(ServerSaveInfo {
        has_saves,
        player_count,
        tribe_count,
        save_file_size,
        last_modified,
    })
}

fn copy_dir_recursive_safe_simple(src: &std::path::Path, dst: &std::path::Path) -> std::io::Result<()> {
    if src.is_dir() {
        std::fs::create_dir_all(dst)?;
        for entry in std::fs::read_dir(src)? {
            let entry = entry?;
            let src_path = entry.path();
            let dst_path = dst.join(entry.file_name());
            if src_path.is_dir() {
                copy_dir_recursive_safe_simple(&src_path, &dst_path)?;
            } else {
                std::fs::copy(&src_path, &dst_path)?;
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn delete_server(
    state: State<'_, AppState>,
    server_id: i64,
    delete_files: Option<bool>,
) -> Result<(), String> {
    println!("🗑️ Deleting server {}", server_id);

    // 1. Fetch install path from DB before deleting record
    let install_path: Option<String> = {
        let db = state
            .db
            .lock()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
        let conn = db
            .get_connection()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;

        conn.query_row(
            "SELECT install_path FROM servers WHERE id = ?1",
            [server_id],
            |row| row.get(0),
        )
        .ok()
    };

    // 2. Kill server process if running to release file locks
    if state.process_manager.is_running(server_id) {
        println!("  🛑 Stopping running process for server {} prior to deletion...", server_id);
        let _ = state.process_manager.stop_server_with_reason(
            server_id,
            crate::services::process_manager::StopReason::UserAction,
        );
    }

    // 3. Delete database records (servers + backups)
    {
        let db = state
            .db
            .lock()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
        let conn = db
            .get_connection()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;

        let _ = conn.execute("DELETE FROM backups WHERE server_id = ?1", [server_id]);
        let _ = conn.execute("DELETE FROM backup_policies WHERE server_id = ?1", [server_id]);
        let _ = conn.execute("DELETE FROM boost_profiles WHERE server_id = ?1", [server_id]);
        conn.execute("DELETE FROM servers WHERE id = ?1", [server_id])
            .map_err(|e: rusqlite::Error| e.to_string())?;
    }

    // 4. Delete entire installation directory on disk if requested (default: true)
    let should_delete_files = delete_files.unwrap_or(true);
    if should_delete_files {
        if let Some(ref path_str) = install_path {
            let path = std::path::Path::new(path_str);
            if path.exists() {
                // Safety net: Always create an emergency safety backup of SavedArks before wiping server files!
                let saved_arks = path.join("ShooterGame").join("Saved").join("SavedArks");
                if saved_arks.exists() {
                    let timestamp = chrono::Local::now().format("%Y%m%d_%H%M%S");
                    let safety_dir = std::path::PathBuf::from("C:/ASA_Backups")
                        .join("safety_net")
                        .join(format!("server_{}_{}", server_id, timestamp));
                    println!("  🛡️ Safety Net: Preserving save game files to {:?}", safety_dir);
                    if let Err(e) = copy_dir_recursive_safe_simple(&saved_arks, &safety_dir.join("SavedArks")) {
                        eprintln!("  ⚠️ Safety Net warning: Could not backup SavedArks: {}", e);
                    } else {
                        println!("  ✅ Safety Net: Save games preserved successfully at {:?}", safety_dir);
                    }
                }

                println!("  📂 Removing server installation directory on disk: {:?}", path);
                if let Err(e) = std::fs::remove_dir_all(path) {
                    eprintln!("  ⚠️ Warning: Could not remove directory {:?}: {}", path, e);
                } else {
                    println!("  ✅ Server directory completely wiped from disk");
                }
            }
        }
    }

    println!("  ✅ Server {} completely deleted", server_id);
    Ok(())
}

/// Update server settings in database (syncs INI changes with DB)
#[tauri::command]
pub async fn update_server_settings(
    state: State<'_, AppState>,
    server_id: i64,
    max_players: Option<i32>,
    server_password: Option<String>,
    admin_password: Option<String>,
    map_name: Option<String>,
    session_name: Option<String>,
    game_port: Option<u16>,
    query_port: Option<u16>,
    rcon_port: Option<u16>,
    ip_address: Option<String>,
    custom_args: Option<String>,
    battleye: Option<bool>,
) -> Result<(), String> {
    println!("⚙️ Updating server settings for server {}", server_id);

    let (is_ase, ports_changed) = {
        let db = state
            .db
            .lock()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
        let conn = db
            .get_connection()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;

        // Determine the server type (ASA or ASE)
        let is_ase = {
            let is_in_servers = conn.query_row(
                "SELECT 1 FROM servers WHERE id = ?1",
                [server_id],
                |_| Ok(true)
            ).unwrap_or(false);
            if !is_in_servers {
                conn.query_row(
                    "SELECT 1 FROM ase_servers WHERE id = ?1",
                    [server_id],
                    |_| Ok(true)
                ).unwrap_or(false)
            } else {
                false
            }
        };

        // Ports currently stored, so the (slow, netsh-based) firewall check below only runs when a
        // port really changed — the config editor sends the ports on every save
        let current_ports: Option<(i64, i64, i64)> = conn
            .query_row(
                if is_ase {
                    "SELECT port, query_port, rcon_port FROM ase_servers WHERE id = ?1"
                } else {
                    "SELECT game_port, query_port, rcon_port FROM servers WHERE id = ?1"
                },
                [server_id],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?, row.get::<_, i64>(2)?)),
            )
            .ok();
        let port_differs = |new: Option<u16>, current: Option<i64>| match (new, current) {
            (Some(n), Some(c)) => n as i64 != c,
            (Some(_), None) => true,
            (None, _) => false,
        };
        let ports_changed = port_differs(game_port, current_ports.map(|p| p.0))
            || port_differs(query_port, current_ports.map(|p| p.1))
            || port_differs(rcon_port, current_ports.map(|p| p.2));

        // Build dynamic update query
        let mut updates = Vec::new();
        let mut params: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();

        if let Some(v) = max_players {
            updates.push("max_players = ?");
            params.push(Box::new(v));
        }
        if let Some(v) = server_password {
            updates.push("server_password = ?");
            params.push(Box::new(v));
        }
        if let Some(v) = admin_password {
            let clean_v = v.split("?ServerPassword=").next().unwrap_or(&v).to_string();
            updates.push("admin_password = ?");
            params.push(Box::new(clean_v.clone()));
            if is_ase {
                updates.push("rcon_password = ?");
                params.push(Box::new(clean_v));
            }
        }
        if let Some(v) = map_name {
            updates.push("map_name = ?");
            params.push(Box::new(v));
        }
        if let Some(v) = session_name {
            updates.push("session_name = ?");
            params.push(Box::new(v.clone()));
            updates.push("name = ?");
            params.push(Box::new(v));
        }
        if let Some(v) = game_port {
            if is_ase {
                updates.push("port = ?");
            } else {
                updates.push("game_port = ?");
            }
            params.push(Box::new(v as i32));
        }
        if let Some(v) = query_port {
            updates.push("query_port = ?");
            params.push(Box::new(v as i32));
        }
        if let Some(v) = rcon_port {
            updates.push("rcon_port = ?");
            params.push(Box::new(v as i32));
        }
        if !is_ase {
            if let Some(v) = ip_address {
                updates.push("ip_address = ?");
                params.push(Box::new(v));
            }
        }
        if let Some(v) = custom_args {
            if is_ase {
                updates.push("extra_args = ?");
            } else {
                updates.push("custom_args = ?");
            }
            params.push(Box::new(v));
        }
        if let Some(v) = battleye {
            updates.push("battleye = ?");
            params.push(Box::new(if v { 1 } else { 0 }));
        }

        if !updates.is_empty() {
            let table = if is_ase { "ase_servers" } else { "servers" };
            let query = format!("UPDATE {} SET {} WHERE id = ?", table, updates.join(", "));
            params.push(Box::new(server_id));

            let params_refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|p| p.as_ref()).collect();
            conn.execute(&query, params_refs.as_slice())
                .map_err(|e: rusqlite::Error| e.to_string())?;

            println!("  ✅ Server {} settings updated in database", server_id);

            // Sync updated settings to INI files on disk immediately
            if let Err(e) = crate::services::config_generator::ConfigGenerator::generate_config(
                &state.app_handle,
                &conn,
                server_id,
            ) {
                println!("⚠️ Failed to write synced database settings to INI: {}", e);
            } else {
                println!("  ✅ Synced server {} database settings to INI files", server_id);
            }
        }

        (is_ase, ports_changed)
    };

    // Configure firewall outside of the DB lock scope (prevents reentrant Mutex deadlock)
    if ports_changed {
        if is_ase {
            let _ = crate::commands::firewall::configure_ase_firewall_raw(&state, server_id);
        } else {
            let _ = crate::commands::firewall::configure_firewall_raw(&state, server_id);
        }
    }

    Ok(())
}

#[tauri::command]
pub async fn update_server(
    app_handle: tauri::AppHandle,
    _state: State<'_, AppState>,
    server_id: i64,
) -> Result<bool, String> {
    update_server_with_options(app_handle, server_id, false).await
}

pub(crate) async fn update_server_with_options(
    app_handle: tauri::AppHandle,
    server_id: i64,
    skip_backup: bool,
) -> Result<bool, String> {
    let state = app_handle.state::<AppState>();
    let log_msg = |msg: &str| {
        log::info!("[update_server_cmd] {}", msg);
    };

    log_msg(&format!("📥 update_server called for server_id {} (skip_backup={})", server_id, skip_backup));

    // Guard against duplicate / concurrent update executions on the same server
    let _update_guard = match ServerUpdateGuard::try_acquire(server_id) {
        Some(guard) => guard,
        None => {
            let msg = format!("⚠️ Update already in progress for server {}.", server_id);
            log_msg(&msg);
            println!("{}", msg);
            return Err(format!("Update already in progress for server {}.", server_id));
        }
    };

    // Emit initial status change so UI updates immediately
    let _ = app_handle.emit("server-status-change", serde_json::json!({ "server_id": server_id, "status": "updating" }));

    // Run the actual update inside an async block so we can catch any error and safely reset database status
    let res = async {
        // Get server install path
        let (install_path, server_type) = {
            log_msg("Locking state.db to fetch server details...");
            let db = state
                .db
                .lock()
                .map_err(|e: std::sync::PoisonError<_>| {
                    let err = e.to_string();
                    log_msg(&format!("Failed to lock state.db: {}", err));
                    err
                })?;
            log_msg("Acquiring connection...");
            let conn = db
                .get_connection()
                .map_err(|e: std::sync::PoisonError<_>| {
                    let err = e.to_string();
                    log_msg(&format!("Failed to acquire connection: {}", err));
                    err
                })?;

            log_msg("Querying servers table...");
            conn.query_row(
                "SELECT install_path, server_type FROM servers WHERE id = ?1",
                [server_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1).unwrap_or_else(|_| "ASA".to_string())
                    ))
                },
            )
            .map_err(|e| {
                let err = format!("Server not found: {}", e);
                log_msg(&err);
                err
            })?
        };

        log_msg(&format!("Fetched: install_path='{}', server_type='{}'", install_path, server_type));

        // Update DB status to 'updating' early so refreshes stay consistent with UI
        {
            let db = state.db.lock().map_err(|e| e.to_string())?;
            let conn = db.get_connection().map_err(|e| e.to_string())?;
            conn.execute("UPDATE servers SET status = 'updating' WHERE id = ?1", [server_id])
                .map_err(|e| e.to_string())?;
        }

        // Emit immediate pre-SteamCMD stopping progress instead of leaving UI at "Starting SteamCMD wrapper process..."
        crate::services::server_installer::emit_install_step(
            &app_handle,
            &install_path,
            "stopping",
            2.0,
            "Stopping server process to release binary file locks...",
            Some("info"),
        );

        // Stop server process on blocking thread with a bounded timeout so synchronous tasklist/taskkill/netstat never stalls Tokio
        log_msg("Stopping server process to release binary file locks...");
        let ah_stop = app_handle.clone();
        let stop_wait = tokio::time::timeout(
            std::time::Duration::from_secs(30),
            tokio::task::spawn_blocking(move || {
                let st = ah_stop.state::<AppState>();
                st.process_manager.stop_server_with_reason(
                    server_id,
                    crate::services::process_manager::StopReason::UpdateRequired,
                )
            }),
        )
        .await;

        match stop_wait {
            Ok(Ok(Ok(()))) => {}
            Ok(Ok(Err(e))) => log_msg(&format!("⚠️ Stop warning before update: {}", e)),
            Ok(Err(e)) => log_msg(&format!("⚠️ Stop worker join error: {}", e)),
            Err(_) => log_msg("⚠️ Stop operation timed out after 30s; proceeding with verification..."),
        }

        // Wait for tracked process exit and ensure any OS server process inside install_path has released binary file locks
        for _ in 0..12 {
            if !state.process_manager.is_server_running(server_id) {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        }
        let check_path = install_path.clone();
        let check_type = server_type.clone();
        for _ in 0..8 {
            let p = check_path.clone();
            let t = check_type.clone();
            let still_alive = tokio::task::spawn_blocking(move || {
                crate::services::process_manager::find_game_server_pid_by_install_path(&p, &t, None, None, None, None).is_some()
            })
            .await
            .unwrap_or(false);
            if !still_alive {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        }
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;

        crate::services::server_installer::emit_install_step(
            &app_handle,
            &install_path,
            "stopping",
            4.0,
            "Server process stopped. Preparing update...",
            Some("info"),
        );

        // Check backup policy (skipped if caller explicitly disables duplicate pre-update backups)
        let backup_before_update = if skip_backup {
            false
        } else {
            let db = state.db.lock().map_err(|e| e.to_string())?;
            let conn = db.get_connection().map_err(|e| e.to_string())?;
            conn.query_row(
                "SELECT backup_before_update FROM backup_policies WHERE server_id = ?1 AND enabled = 1",
                [server_id],
                |row| row.get::<_, bool>(0),
            ).unwrap_or(false)
        };

        if backup_before_update {
            log_msg(&format!("💾 Policy Active: Creating backup before update for server {}...", server_id));
            crate::services::server_installer::emit_install_step(
                &app_handle,
                &install_path,
                "backing_up",
                6.0,
                "Creating pre-update backup (saves, configs & mods)...",
                Some("info"),
            );
            match crate::commands::backup::create_backup(
                state.clone(),
                server_id,
                "pre-update".to_string(),
                None,
            ).await {
                Ok(_) => {
                    log_msg("✅ Pre-update backup created successfully");
                    crate::services::server_installer::emit_install_step(
                        &app_handle,
                        &install_path,
                        "preparing",
                        9.0,
                        "Pre-update backup completed. Initializing SteamCMD...",
                        Some("success"),
                    );
                }
                Err(err) => {
                    log_msg(&format!("⚠️ Pre-update backup failed: {}", err));
                    crate::services::server_installer::emit_install_step(
                        &app_handle,
                        &install_path,
                        "preparing",
                        9.0,
                        &format!("Pre-update backup warning: {}. Proceeding with update...", err),
                        Some("warning"),
                    );
                }
            }
        }

        log_msg("Initializing ServerInstaller...");

        // Run the update
        let installer = ServerInstaller::new(app_handle.clone(), install_path.clone());
        log_msg("Invoking installer.update_server...");
        let was_updated = installer
            .update_server(&PathBuf::from(install_path.clone()), &server_type)
            .await?;

        // Emit final install-progress completion event
        let completion_msg = if was_updated { "Server updated!" } else { "Server up to date!" };
        let _ = app_handle.emit("install-progress", crate::services::server_installer::InstallProgress {
            install_path: crate::services::server_installer::normalize_install_path_for_display(&install_path),
            stage: "complete".to_string(),
            progress: 100.0,
            message: completion_msg.to_string(),
            is_complete: true,
            is_error: false,
        });

        Ok::<bool, String>(was_updated)
    }.await;

    // Reset status back to stopped (on both success and failure)
    {
        let _ = state.db.lock().map(|db| {
            let _ = db.get_connection().map(|conn| {
                let _ = conn.execute("UPDATE servers SET status = 'stopped' WHERE id = ?1", [server_id]);
            });
        });
    }

    let _ = app_handle.emit("server-status-change", serde_json::json!({ "server_id": server_id, "status": "stopped" }));

    match res {
        Ok(was_updated) => {
            log_msg(&format!("  ✅ Server update check completed (was_updated={}).", was_updated));
            println!("  ✅ Server {} update check completed", server_id);
            Ok(was_updated)
        }
        Err(e) => {
            log_msg(&format!("  ❌ Server update failed: {}", e));
            // Emit install-progress error event to let progress panel display/handle error
            let install_path_opt = state.db.lock().ok().and_then(|db| {
                db.get_connection().ok().and_then(|conn| {
                    conn.query_row(
                        "SELECT install_path FROM servers WHERE id = ?1",
                        [server_id],
                        |row| row.get::<_, String>(0)
                    ).ok()
                })
            });
            if let Some(path) = install_path_opt {
                let _ = app_handle.emit("install-progress", crate::services::server_installer::InstallProgress {
                    install_path: crate::services::server_installer::normalize_install_path_for_display(&path),
                    stage: "error".to_string(),
                    progress: 0.0,
                    message: e.clone(),
                    is_complete: false,
                    is_error: true,
                });
            }
            Err(e)
        }
    }
}

#[tauri::command]
pub async fn check_server_reachability(port: u16, protocol: String) -> Result<String, String> {
    // 1. Get Public IP
    let public_ip = match network::get_public_ip().await {
        Ok(ip) => ip,
        Err(_) => return Ok("LAN".to_string()),
    };

    // 2. Check reachability using the correct protocol
    // UDP ports (game/query) need A2S_INFO query; TCP ports (RCON) use TCP connect
    let is_open = if protocol.to_uppercase() == "UDP" {
        network::query_server(&public_ip, port)
    } else {
        network::check_port_open(&public_ip, port)
    };

    if is_open {
        Ok("Public".to_string())
    } else {
        Ok("Offline".to_string())
    }
}

#[tauri::command]
pub async fn get_server_logs(
    server_id: i64,
    install_path: String,
) -> Result<Vec<crate::services::process_manager::ServerLogEvent>, String> {
    use crate::services::process_manager::ServerLogEvent;
    use std::fs::File;
    use std::io::{BufRead, BufReader, Seek, SeekFrom};

    let log_file_path = PathBuf::from(&install_path)
        .join("ShooterGame")
        .join("Saved")
        .join("Logs")
        .join("ShooterGame.log");

    let mut logs = Vec::new();

    // Check if log file exists
    if !log_file_path.exists() {
        logs.push(ServerLogEvent {
            server_id,
            line: format!("[Manager] Log file not found: {:?}", log_file_path),
            is_stderr: true,
        });
        return Ok(logs);
    }

    let file = match File::open(&log_file_path) {
        Ok(f) => f,
        Err(e) => {
            logs.push(ServerLogEvent {
                server_id,
                line: format!("[Manager] Failed to open log: {}", e),
                is_stderr: true,
            });
            return Ok(logs);
        }
    };

    let mut reader = BufReader::new(file);

    // Seek to get last 100KB of logs (recent history)
    let file_meta = std::fs::metadata(&log_file_path);
    if let Ok(meta) = file_meta {
        let file_size = meta.len() as i64;
        let seek_pos = std::cmp::max(0, file_size - 100000); // 100KB history
        if reader.seek(SeekFrom::Start(seek_pos as u64)).is_ok() {
            // Skip partial first line if we seeked into the middle
            if seek_pos > 0 {
                let mut skip = String::new();
                let _ = reader.read_line(&mut skip);
            }
        }
    }

    // Read all content
    for line in reader.lines().flatten() {
        let trimmed = line.trim_end().to_string();
        if !trimmed.is_empty() {
            logs.push(ServerLogEvent {
                server_id,
                line: trimmed,
                is_stderr: false,
            });
        }
    }

    Ok(logs)
}

struct CmdSettings {
    map_name: Option<String>,
    game_port: Option<u16>,
    query_port: Option<u16>,
    rcon_port: Option<u16>,
    rcon_enabled: Option<bool>,
    max_players: Option<u32>,
    session_name: Option<String>,
    server_password: Option<String>,
    admin_password: Option<String>,
    ip_address: Option<String>,
    cluster_id: Option<String>,
    active_mods: Option<String>,
    custom_args: Vec<String>,
    source_script: Option<String>,
    detected_command: Option<String>,
}

fn split_cmd_line(line: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;
    let mut quote_char = ' ';

    for c in line.chars() {
        if (c == '"' || c == '\'') && !in_quotes {
            in_quotes = true;
            quote_char = c;
        } else if in_quotes && c == quote_char {
            in_quotes = false;
        } else if c.is_whitespace() && !in_quotes {
            if !current.is_empty() {
                tokens.push(current.clone());
                current.clear();
            }
        } else {
            current.push(c);
        }
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    tokens
}

fn parse_travel_url(token: &str) -> Option<(String, Vec<(String, String)>)> {
    if !token.contains('?') {
        return None;
    }
    let token = token.trim_matches('"').trim_matches('\'');
    let parts: Vec<&str> = token.split('?').collect();
    if parts.is_empty() {
        return None;
    }
    let map_part = parts[0];
    let map_name = map_part
        .split('/')
        .last()
        .unwrap_or("")
        .split('\\')
        .last()
        .unwrap_or("")
        .to_string();

    let mut options = Vec::new();
    for part in &parts[1..] {
        if let Some((k, v)) = part.split_once('=') {
            options.push((k.to_lowercase(), v.trim_matches('"').trim_matches('\'').to_string()));
        } else {
            options.push((part.to_lowercase(), String::new()));
        }
    }
    Some((map_name, options))
}

fn replace_case_insensitive(source: &str, target: &str, replacement: &str) -> String {
    let mut result = String::new();
    let mut last_end = 0;
    let source_lower = source.to_lowercase();
    let target_lower = target.to_lowercase();
    
    while let Some(start) = source_lower[last_end..].find(&target_lower) {
        let absolute_start = last_end + start;
        result.push_str(&source[last_end..absolute_start]);
        result.push_str(replacement);
        last_end = absolute_start + target.len();
    }
    result.push_str(&source[last_end..]);
    result
}

fn parse_cmd_line(line: &str) -> Option<CmdSettings> {
    let line_lower = line.to_lowercase();
    if !line_lower.contains("arkascendedserver") 
        && !line_lower.contains("shootergameserver") 
        && !line_lower.contains("?listen") {
        return None;
    }

    let tokens = split_cmd_line(line);
    let mut settings = CmdSettings {
        map_name: None,
        game_port: None,
        query_port: None,
        rcon_port: None,
        rcon_enabled: None,
        max_players: None,
        session_name: None,
        server_password: None,
        admin_password: None,
        ip_address: None,
        cluster_id: None,
        active_mods: None,
        custom_args: Vec::new(),
        source_script: None,
        detected_command: None,
    };

    let mut exe_index = None;
    for (i, token) in tokens.iter().enumerate() {
        let t_lower = token.to_lowercase();
        if t_lower.contains("shootergameserver") || t_lower.contains("arkascendedserver") {
            exe_index = Some(i);
            break;
        }
    }

    // Find the map token (first positional non-option token after the executable)
    let mut map_token_index = None;
    let start_search = exe_index.map(|i| i + 1).unwrap_or(0);
    for i in start_search..tokens.len() {
        let tok = &tokens[i];
        if tok.contains('?') || (!tok.starts_with('-') && !tok.contains('=') && !tok.is_empty()) {
            map_token_index = Some(i);
            break;
        }
    }

    if let Some(idx) = map_token_index {
        let tok = &tokens[idx];
        if tok.contains('?') {
            if let Some((map, options)) = parse_travel_url(tok) {
                if !map.is_empty() {
                    settings.map_name = Some(map);
                }
                for (k, v) in options {
                    match k.as_str() {
                        "port" => settings.game_port = v.parse().ok(),
                        "queryport" => settings.query_port = v.parse().ok(),
                        "rconport" => settings.rcon_port = v.parse().ok(),
                        "rconenabled" => settings.rcon_enabled = Some(v.to_lowercase() == "true" || v == "1"),
                        "maxplayers" => settings.max_players = v.parse().ok(),
                        "sessionname" => settings.session_name = Some(v),
                        "serverpassword" => settings.server_password = Some(v),
                        "serveradminpassword" => settings.admin_password = Some(v),
                        "multihome" | "ipaddress" => settings.ip_address = Some(v),
                        _ => {}
                    }
                }
            }
        } else {
            let map_name = tok
                .split('/')
                .last()
                .unwrap_or("")
                .split('\\')
                .last()
                .unwrap_or("")
                .trim_matches('"')
                .trim_matches('\'')
                .to_string();
            if !map_name.is_empty() {
                settings.map_name = Some(map_name);
            }
        }
    }

    // Process other tokens
    for (i, token) in tokens.iter().enumerate() {
        if Some(i) == exe_index || Some(i) == map_token_index {
            continue;
        }

        if let Some(arg) = token.strip_prefix('-') {
            if let Some((k, v)) = arg.split_once('=') {
                let key_lower = k.to_lowercase();
                let val = v.trim_matches('"').trim_matches('\'').to_string();
                match key_lower.as_str() {
                    "port" => settings.game_port = val.parse().ok(),
                    "queryport" => settings.query_port = val.parse().ok(),
                    "rconport" => settings.rcon_port = val.parse().ok(),
                    "rconenabled" => settings.rcon_enabled = Some(val.to_lowercase() == "true" || val == "1"),
                    "maxplayers" => settings.max_players = val.parse().ok(),
                    "sessionname" => settings.session_name = Some(val),
                    "serverpassword" => settings.server_password = Some(val),
                    "serveradminpassword" => settings.admin_password = Some(val),
                    "multihome" | "ipaddress" => settings.ip_address = Some(val),
                    "clusterid" => settings.cluster_id = Some(val),
                    "modids" | "activemods" => settings.active_mods = Some(val),
                    _ => {
                        settings.custom_args.push(token.clone());
                    }
                }
            } else {
                let key_lower = arg.to_lowercase();
                match key_lower.as_str() {
                    "rconenabled" => settings.rcon_enabled = Some(true),
                    _ => {
                        settings.custom_args.push(token.clone());
                    }
                }
            }
        }
    }

    // Consider parsed if map was found or if we found key ports
    if settings.map_name.is_some() || settings.game_port.is_some() || settings.query_port.is_some() {
        Some(settings)
    } else {
        None
    }
}

fn detect_batch_settings(install_path: &std::path::Path, _server_type: &str) -> Option<CmdSettings> {
    use std::fs;
    use std::collections::HashMap;
    
    let search_dirs = vec![
        install_path.to_path_buf(),
        install_path.join("ShooterGame").join("Binaries").join("Win64"),
        install_path.join("ShooterGame").join("Binaries").join("Linux"),
    ];

    for dir in search_dirs {
        if let Ok(entries) = fs::read_dir(dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if let Some(ext) = path.extension() {
                    let ext_lower = ext.to_string_lossy().to_lowercase();
                    if ext_lower == "bat" || ext_lower == "cmd" || ext_lower == "ps1" || ext_lower == "sh" {
                        if let Ok(content) = fs::read_to_string(&path) {
                            // 1. Gather variables first
                            let mut variables = HashMap::new();
                            for line in content.lines() {
                                let trimmed = line.trim();
                                if trimmed.is_empty() {
                                    continue;
                                }

                                if ext_lower == "bat" || ext_lower == "cmd" {
                                    if trimmed.to_lowercase().starts_with("set ") {
                                        let var_part = trimmed[4..].trim();
                                        let clean_part = if var_part.starts_with('"') && var_part.ends_with('"') {
                                            &var_part[1..var_part.len()-1]
                                        } else {
                                            var_part
                                        };
                                        if let Some((k, v)) = clean_part.split_once('=') {
                                            let key = k.trim().to_lowercase();
                                            let val = v.trim().trim_matches('"').trim_matches('\'').to_string();
                                            variables.insert(key, val);
                                        }
                                    }
                                } else if ext_lower == "ps1" {
                                    if trimmed.starts_with('$') {
                                        if let Some((k, v)) = trimmed.split_once('=') {
                                            let key = k.trim().trim_start_matches('$').trim().to_lowercase();
                                            let val = v.trim().trim_matches('"').trim_matches('\'').to_string();
                                            variables.insert(key, val);
                                        }
                                    }
                                } else if ext_lower == "sh" {
                                    let clean = if trimmed.starts_with("export ") {
                                        trimmed[7..].trim()
                                    } else {
                                        trimmed
                                    };
                                    if let Some((k, v)) = clean.split_once('=') {
                                        let key = k.trim();
                                        if !key.contains(' ') && !key.starts_with('$') {
                                            let val = v.trim().trim_matches('"').trim_matches('\'').to_string();
                                            variables.insert(key.to_lowercase(), val);
                                        }
                                    }
                                }
                            }

                            // 2. Process command line lines with variable replacements
                            for line in content.lines() {
                                let line = line.trim();
                                if line.is_empty() {
                                    continue;
                                }
                                let line_lower = line.to_lowercase();
                                if line_lower.starts_with("rem") 
                                    || line_lower.starts_with("::") 
                                    || line_lower.starts_with("#") 
                                    || line_lower.starts_with("@rem") 
                                    || line_lower.starts_with("@::") {
                                    continue;
                                }

                                // Resolve variables in the line
                                let mut resolved_line = line.to_string();
                                for (k, v) in &variables {
                                    if ext_lower == "bat" || ext_lower == "cmd" {
                                        let target = format!("%{}%", k);
                                        resolved_line = replace_case_insensitive(&resolved_line, &target, v);
                                    } else {
                                        let target_braced = format!("${{{}}}", k);
                                        resolved_line = replace_case_insensitive(&resolved_line, &target_braced, v);
                                        let target_simple = format!("${}", k);
                                        resolved_line = replace_case_insensitive(&resolved_line, &target_simple, v);
                                    }
                                }

                                if let Some(mut settings) = parse_cmd_line(&resolved_line) {
                                    let file_name = path.file_name().unwrap_or_default().to_string_lossy().to_string();
                                    println!("   ✅ Parsed launch settings from script file: {:?}", file_name);
                                    settings.source_script = Some(file_name);
                                    settings.detected_command = Some(resolved_line);
                                    return Some(settings);
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    None
}

/// Helper to read UE4 config files that might be UTF-16 with BOM
/// Helper to read UE4 config files that might be UTF-16 with BOM or UTF-8 with BOM
fn read_ue4_string(path: &std::path::Path) -> std::io::Result<String> {
    use std::fs::File;
    use std::io::Read;
    let mut file = File::open(path)?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)?;

    // UTF-16 LE with BOM
    if bytes.len() >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE {
        let u16_data: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        if let Ok(s) = String::from_utf16(&u16_data) {
            return Ok(s.trim_start_matches('\u{feff}').to_string());
        }
    }
    // UTF-16 BE with BOM
    if bytes.len() >= 2 && bytes[0] == 0xFE && bytes[1] == 0xFF {
        let u16_data: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect();
        if let Ok(s) = String::from_utf16(&u16_data) {
            return Ok(s.trim_start_matches('\u{feff}').to_string());
        }
    }
    // UTF-8 with BOM
    if bytes.len() >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF {
        return Ok(String::from_utf8_lossy(&bytes[3..]).into_owned());
    }

    Ok(String::from_utf8_lossy(&bytes).trim_start_matches('\u{feff}').to_string())
}

/// Detect the map name from an ARK server installation path.
/// Checks GameUserSettings.ini for ServerMap/MapName, then scans .bat/.cmd files
/// for the travel URL pattern, and falls back to a default.
fn detect_map_name(install_path: &std::path::Path, server_type: &str) -> Option<(String, String, String)> {

    // 1. Check batch files first because command line arguments override INI settings
    if let Some(batch) = detect_batch_settings(install_path, server_type) {
        if let Some(map) = batch.map_name {
            println!("   📍 Detected map from batch file: {}", map);
            let src_script = batch.source_script.unwrap_or_else(|| "Startup Script".to_string());
            return Some((map, src_script, "High (Startup Script)".to_string()));
        }
    }

    // 2. Check GameUserSettings.ini for ServerMap= or MapName= under [ServerSettings]
    let sub_dir = crate::platform::Platform::server_config_subdir(install_path, "AUTO");
    let gus_path = install_path
        .join("ShooterGame")
        .join("Saved")
        .join("Config")
        .join(sub_dir)
        .join("GameUserSettings.ini");

    if gus_path.exists() {
        if let Ok(content) = read_ue4_string(&gus_path) {
            let mut in_server_settings = false;
            for line in content.lines() {
                let trimmed = line.trim();
                if trimmed.starts_with('[') {
                    if let Some(end_bracket) = trimmed.find(']') {
                        let sec = trimmed[1..end_bracket].trim();
                        in_server_settings = sec.eq_ignore_ascii_case("ServerSettings");
                        continue;
                    }
                }
                if in_server_settings {
                    if let Some((key, value)) = trimmed.split_once('=') {
                        let key = key.trim();
                        let value = value.trim();
                        if (key.eq_ignore_ascii_case("ServerMap") || key.eq_ignore_ascii_case("MapName")) && !value.is_empty() {
                            println!("   📍 Detected map from INI: {}", value);
                            return Some((value.to_string(), "GameUserSettings.ini".to_string(), "High (Config INI)".to_string()));
                        }
                    }
                }
            }
        }
    }

    println!("   ⚠️  No map name detected in config or scripts");
    None
}

/// Parse an IP address from INI content (MultiHome= key) or startup scripts.
fn detect_ip_address(install_path: &std::path::Path) -> Option<String> {

    // 1. Check batch files first
    if let Some(batch) = detect_batch_settings(install_path, "") {
        if let Some(ip) = batch.ip_address {
            println!("   📍 Detected IP address from batch file: {}", ip);
            return Some(ip);
        }
    }

    // 2. Check GameUserSettings.ini for MultiHome=
    let sub_dir = crate::platform::Platform::server_config_subdir(install_path, "AUTO");
    let gus_path = install_path
        .join("ShooterGame")
        .join("Saved")
        .join("Config")
        .join(sub_dir)
        .join("GameUserSettings.ini");

    if gus_path.exists() {
        if let Ok(content) = read_ue4_string(&gus_path) {
            for line in content.lines() {
                let trimmed = line.trim();
                if let Some((key, value)) = trimmed.split_once('=') {
                    if key.trim().eq_ignore_ascii_case("MultiHome") && !value.trim().is_empty() {
                        let ip = value.trim();
                        if !ip.eq_ignore_ascii_case("true") && !ip.eq_ignore_ascii_case("false") {
                            return Some(ip.to_string());
                        }
                    }
                }
            }
        }
    }

    None
}

/// Helper to parse UE4-style INI files in a case-insensitive manner
pub fn parse_ini(content: &str) -> std::collections::HashMap<String, std::collections::HashMap<String, String>> {
    let normalized = crate::services::ini_parser::IniParser::normalize_ini_text(content);
    let mut sections: std::collections::HashMap<String, std::collections::HashMap<String, String>> = std::collections::HashMap::new();
    let mut current_section = String::from("__root__");

    for line in normalized.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with(';') || trimmed.starts_with('#') || trimmed.starts_with("//") {
            continue;
        }

        if trimmed.starts_with('[') {
            if let Some(end_bracket) = trimmed.find(']') {
                current_section = trimmed[1..end_bracket].trim().to_string();
                sections.entry(current_section.clone()).or_default();
                continue;
            }
        }
        
        if let Some(eq_pos) = trimmed.find('=') {
            let key = trimmed[..eq_pos].trim().to_string();
            let value = trimmed[eq_pos + 1..].trim().to_string();
            let section_map = sections.entry(current_section.clone()).or_default();
            section_map.insert(key, value);
        }
    }
    sections
}

/// Helper to perform case-insensitive key and section header matching
pub fn ini_get<'a>(
    sections: &'a std::collections::HashMap<String, std::collections::HashMap<String, String>>,
    possible_sections: &[&str],
    key: &str,
) -> Option<&'a String> {
    let key_lower = key.to_lowercase();
    let clean_sec = |s: &str| -> String {
        s.to_lowercase()
            .trim_start_matches('/')
            .split('.')
            .last()
            .unwrap_or("")
            .to_string()
    };

    let target_cleans: Vec<String> = possible_sections.iter().map(|s| clean_sec(s)).collect();
    let possible_lowers: Vec<String> = possible_sections.iter().map(|s| s.to_lowercase()).collect();

    for (sec_name, keys_map) in sections {
        let sec_name_lower = sec_name.to_lowercase();
        let sec_name_clean = clean_sec(&sec_name_lower);

        let matches = possible_lowers.contains(&sec_name_lower) 
            || target_cleans.contains(&sec_name_clean);

        if matches {
            for (k, v) in keys_map {
                if k.to_lowercase() == key_lower {
                    return Some(v);
                }
            }
        }
    }
    None
}

/// Import preview result returned to the frontend before committing.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, Default)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct ImportPreview {
    #[serde(default)]
    pub map_name: String,
    #[serde(default)]
    pub session_name: String,
    #[serde(default)]
    pub max_players: u32,
    #[serde(default)]
    pub game_port: u16,
    #[serde(default)]
    pub query_port: u16,
    #[serde(default)]
    pub rcon_port: u16,
    #[serde(default)]
    pub rcon_enabled: bool,
    #[serde(default)]
    pub admin_password: String,
    #[serde(default)]
    pub server_password: String,
    #[serde(default)]
    pub ip_address: Option<String>,
    #[serde(default)]
    pub active_mods: String,
    #[serde(default)]
    pub custom_args: String,
    #[serde(default)]
    pub cluster_id: String,
    #[serde(default)]
    pub warnings: Vec<String>,
    // New diagnostic fields
    #[serde(default)]
    pub detected_command: Option<String>,
    #[serde(default)]
    pub source_files: std::collections::HashMap<String, String>,
    #[serde(default)]
    pub confidence_levels: std::collections::HashMap<String, String>,
    #[serde(default)]
    pub raw_ini_gus: Option<String>,
    #[serde(default)]
    pub raw_ini_game: Option<String>,
    // New validation fields
    #[serde(default)]
    pub imported_values: std::collections::HashMap<String, String>,
    #[serde(default)]
    pub missing_settings: Vec<String>,
    // Phase 3 Save Metadata
    #[serde(default)]
    pub player_count: u32,
    #[serde(default)]
    pub tribe_count: u32,
    #[serde(default)]
    pub save_file_size: u64,
    #[serde(default)]
    pub save_last_modified: Option<String>,
    // Steam game client folder guard
    #[serde(default)]
    pub is_game_client_install: bool,
    #[serde(default)]
    pub client_install_message: Option<String>,
}

/// Result of checking whether a folder is a Steam ARK game client installation instead of a server.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClientInstallDetection {
    pub app_id: &'static str,
    pub reason: String,
}

fn has_dedicated_server_binary(path: &std::path::Path) -> bool {
    let win64 = path.join("ShooterGame").join("Binaries").join("Win64");
    let linux64 = path.join("ShooterGame").join("Binaries").join("Linux");
    win64.join("ArkAscendedServer.exe").exists()
        || linux64.join("ArkAscendedServer").exists()
        || win64.join("ShooterGameServer.exe").exists()
        || linux64.join("ShooterGameServer").exists()
}

fn has_steam_client_manifest(path: &std::path::Path, app_id: &str) -> bool {
    let folder_name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase());
    let manifest_name = format!("appmanifest_{}.acf", app_id);

    // Search `<steamapps>/<manifest_name>` when path is `<steamapps>/common/<Game>` or direct
    let mut candidate_dirs: Vec<&std::path::Path> = Vec::new();
    if let Some(parent) = path.parent() {
        candidate_dirs.push(parent);
        if let Some(grandparent) = parent.parent() {
            candidate_dirs.push(grandparent);
        }
    }

    for dir in candidate_dirs {
        let manifest_path = dir.join(&manifest_name);
        if manifest_path.exists() {
            if let Ok(text) = std::fs::read_to_string(&manifest_path) {
                let lower = text.to_lowercase();
                if let Some(ref fname) = folder_name {
                    if lower.contains(&format!("\"{}\"", fname)) {
                        return true;
                    }
                } else {
                    return true;
                }
            }
        }
    }
    false
}

/// Detects when a user selects their playable Steam ARK client folder (AppID `2399830` for ASA or
/// `346110` for ASE) instead of a dedicated server folder (`2430930` / `376030`).
pub fn detect_steam_client_install(path: &std::path::Path) -> Option<ClientInstallDetection> {
    if has_dedicated_server_binary(path) {
        return None;
    }

    let win64 = path.join("ShooterGame").join("Binaries").join("Win64");
    let has_asa_client_exe = win64.join("ArkAscended.exe").exists() || path.join("ArkAscended.exe").exists();
    let has_ase_client_exe = win64.join("ShooterGame.exe").exists()
        || win64.join("ShooterGame_BE.exe").exists()
        || path.join("ShooterGame.exe").exists();

    if has_asa_client_exe || has_steam_client_manifest(path, "2399830") {
        return Some(ClientInstallDetection {
            app_id: "2399830",
            reason: "This folder contains your ARK: Survival Ascended Steam game client (AppID 2399830), not dedicated server files (AppID 2430930). Game client files cannot directly host via ASM2, and importing this folder would download server files (~60+ GB) into your Steam game directory. Deploy a dedicated server in a separate folder instead, then use Import Save if you want to migrate a singleplayer/non-dedicated world.".to_string(),
        });
    }

    if has_ase_client_exe || has_steam_client_manifest(path, "346110") {
        return Some(ClientInstallDetection {
            app_id: "346110",
            reason: "This folder contains your ARK: Survival Evolved Steam game client (AppID 346110), not dedicated server files (AppID 376030). Game client files cannot directly host via ASM2. Deploy a dedicated server in a separate folder instead, then use Import Save to migrate your world.".to_string(),
        });
    }

    None
}

/// Parse all importable settings from an ARK installation path (works for both ASA and ASE).
pub fn parse_import_settings(install_path: &std::path::Path, server_type: &str) -> ImportPreview {
    use std::fs;
    use std::collections::HashMap;

    let mut warnings: Vec<String> = Vec::new();
    let mut source_files = HashMap::new();
    let mut confidence_levels = HashMap::new();
    let mut imported_values = HashMap::new();
    let mut missing_settings = Vec::new();

    let sub_dir = crate::platform::Platform::server_config_subdir(install_path, "AUTO");
    let config_dir = install_path
        .join("ShooterGame")
        .join("Saved")
        .join("Config")
        .join(sub_dir);

    let gus_path = config_dir.join("GameUserSettings.ini");
    let game_ini_path = config_dir.join("Game.ini");

    let mut max_players: u32 = 70;
    let mut session_name = String::new();
    let mut server_password = String::new();
    let mut admin_password = String::new();
    let mut game_port: u16 = 7777;
    let mut query_port: u16 = 27015;
    let mut rcon_port: u16 = 27020;
    let mut rcon_enabled = true;
    let mut active_mods = String::new();
    let mut custom_args = String::new();
    let mut cluster_id = String::new();

    // Default confidence and source setup
    let set_def = |sources: &mut HashMap<String, String>, conf: &mut HashMap<String, String>, key: &str| {
        sources.insert(key.to_string(), "Default Fallback".to_string());
        conf.insert(key.to_string(), "Low (Default Fallback)".to_string());
    };

    set_def(&mut source_files, &mut confidence_levels, "mapName");
    set_def(&mut source_files, &mut confidence_levels, "sessionName");
    set_def(&mut source_files, &mut confidence_levels, "maxPlayers");
    set_def(&mut source_files, &mut confidence_levels, "gamePort");
    set_def(&mut source_files, &mut confidence_levels, "queryPort");
    set_def(&mut source_files, &mut confidence_levels, "rconPort");
    set_def(&mut source_files, &mut confidence_levels, "rconEnabled");
    set_def(&mut source_files, &mut confidence_levels, "adminPassword");
    set_def(&mut source_files, &mut confidence_levels, "serverPassword");
    set_def(&mut source_files, &mut confidence_levels, "activeMods");
    set_def(&mut source_files, &mut confidence_levels, "clusterId");

    let raw_ini_gus = read_ue4_string(&gus_path).ok();
    let raw_ini_game = read_ue4_string(&game_ini_path).ok();

    if let Some(ref content) = raw_ini_gus {
        let sections = parse_ini(content);

        // Parse individual settings inlined to avoid mutable borrow conflicts
        if let Some(v) = ini_get(&sections, &["ServerSettings", "/Script/ShooterGame.ShooterGameMode", "SessionSettings"], "SessionName") {
            if !v.is_empty() {
                session_name = v.clone();
                source_files.insert("sessionName".to_string(), "GameUserSettings.ini".to_string());
                confidence_levels.insert("sessionName".to_string(), "High (Config INI)".to_string());
                imported_values.insert("sessionName".to_string(), v.clone());
            }
        }

        if let Some(v) = ini_get(&sections, &["ServerSettings", "/Script/ShooterGame.ShooterGameMode"], "ServerPassword") {
            if !v.is_empty() {
                server_password = v.clone();
                source_files.insert("serverPassword".to_string(), "GameUserSettings.ini".to_string());
                confidence_levels.insert("serverPassword".to_string(), "High (Config INI)".to_string());
                imported_values.insert("serverPassword".to_string(), v.clone());
            }
        }
        
        if let Some(v) = ini_get(&sections, &["ServerSettings", "/Script/ShooterGame.ShooterGameMode"], "ServerAdminPassword") {
            if !v.is_empty() {
                let clean = v.split("?ServerPassword=").next().unwrap_or(v);
                admin_password = clean.to_string();
                source_files.insert("adminPassword".to_string(), "GameUserSettings.ini".to_string());
                confidence_levels.insert("adminPassword".to_string(), "High (Config INI)".to_string());
                imported_values.insert("adminPassword".to_string(), clean.to_string());
            }
        }

        if let Some(v) = ini_get(&sections, &["ServerSettings", "/Script/ShooterGame.ShooterGameMode", "SessionSettings", "URL", "/Script/Engine.GameSession"], "MaxPlayers") {
            if let Ok(parsed) = v.parse::<u32>() {
                max_players = parsed;
                source_files.insert("maxPlayers".to_string(), "GameUserSettings.ini".to_string());
                confidence_levels.insert("maxPlayers".to_string(), "High (Config INI)".to_string());
                imported_values.insert("maxPlayers".to_string(), v.clone());
            }
        }

        if let Some(v) = ini_get(&sections, &["URL", "/Script/Engine.GameSession", "ServerSettings", "SessionSettings"], "Port") {
            if let Ok(parsed) = v.parse::<u16>() {
                game_port = parsed;
                source_files.insert("gamePort".to_string(), "GameUserSettings.ini".to_string());
                confidence_levels.insert("gamePort".to_string(), "High (Config INI)".to_string());
                imported_values.insert("gamePort".to_string(), v.clone());
            }
        }

        if let Some(v) = ini_get(&sections, &["URL", "/Script/Engine.GameSession", "ServerSettings", "SessionSettings"], "QueryPort") {
            if let Ok(parsed) = v.parse::<u16>() {
                query_port = parsed;
                source_files.insert("queryPort".to_string(), "GameUserSettings.ini".to_string());
                confidence_levels.insert("queryPort".to_string(), "High (Config INI)".to_string());
                imported_values.insert("queryPort".to_string(), v.clone());
            }
        }

        if let Some(v) = ini_get(&sections, &["ServerSettings", "/Script/ShooterGame.ShooterGameMode"], "RCONPort") {
            if let Ok(parsed) = v.parse::<u16>() {
                rcon_port = parsed;
                source_files.insert("rconPort".to_string(), "GameUserSettings.ini".to_string());
                confidence_levels.insert("rconPort".to_string(), "High (Config INI)".to_string());
                imported_values.insert("rconPort".to_string(), v.clone());
            }
        }

        if let Some(v) = ini_get(&sections, &["ServerSettings", "/Script/ShooterGame.ShooterGameMode"], "RCONEnabled") {
            let lower = v.to_lowercase();
            rcon_enabled = lower == "true" || lower == "1";
            source_files.insert("rconEnabled".to_string(), "GameUserSettings.ini".to_string());
            confidence_levels.insert("rconEnabled".to_string(), "High (Config INI)".to_string());
            imported_values.insert("rconEnabled".to_string(), v.clone());
        }

        if let Some(v) = ini_get(&sections, &["ServerSettings", "/Script/ShooterGame.ShooterGameMode"], "ActiveMods") {
            if !v.is_empty() {
                active_mods = v.clone();
                source_files.insert("activeMods".to_string(), "GameUserSettings.ini".to_string());
                confidence_levels.insert("activeMods".to_string(), "High (Config INI)".to_string());
                imported_values.insert("activeMods".to_string(), v.clone());
            }
        }

        if let Some(v) = ini_get(&sections, &["ServerSettings", "SessionSettings", "MultiHome"], "clusterid") {
            if !v.is_empty() {
                cluster_id = v.clone();
                source_files.insert("clusterId".to_string(), "GameUserSettings.ini".to_string());
                confidence_levels.insert("clusterId".to_string(), "High (Config INI)".to_string());
                imported_values.insert("clusterId".to_string(), v.clone());
            }
        }

        if let Some(v) = ini_get(&sections, &["ASM2"], "LauncherArgs") {
            custom_args = v.clone();
            imported_values.insert("launcherArgs".to_string(), v.clone());
        }

        // Parse environment, engrams, dino overrides, xp multipliers
        let gus_keys = [
            ("XPMultiplier", "XP Settings"),
            ("TamingSpeedMultiplier", "Taming Rates"),
            ("HarvestAmountMultiplier", "Harvest Rates"),
            ("HarvestHealthMultiplier", "Harvest Rates"),
            ("DayCycleSpeedScale", "Environment Settings"),
            ("DayTimeSpeedScale", "Environment Settings"),
            ("NightTimeSpeedScale", "Environment Settings"),
            ("SpoilingTimeMultiplier", "Environment Settings"),
            ("ItemDecompositionTimeMultiplier", "Environment Settings"),
            ("CorpseDecompositionTimeMultiplier", "Environment Settings"),
            ("CropGrowthSpeedMultiplier", "Environment Settings"),
            ("CropDecaySpeedMultiplier", "Environment Settings"),
            ("LayEggIntervalMultiplier", "Environment Settings"),
            ("PoopIntervalMultiplier", "Environment Settings"),
            ("KillXPMultiplier", "XP Settings"),
            ("HarvestXPMultiplier", "XP Settings"),
            ("CraftXPMultiplier", "XP Settings"),
            ("GenericXPMultiplier", "XP Settings"),
            ("SpecialXPMultiplier", "XP Settings"),
        ];

        for &(key, category) in &gus_keys {
            if let Some(v) = ini_get(&sections, &["ServerSettings"], key) {
                imported_values.insert(key.to_string(), v.clone());
                source_files.insert(key.to_string(), "GameUserSettings.ini".to_string());
                confidence_levels.insert(key.to_string(), "High (Config INI)".to_string());
            } else {
                missing_settings.push(format!("{} (Category: {})", key, category));
            }
        }
    } else {
        warnings.push("GameUserSettings.ini not found — using defaults for most settings.".into());
        let gus_keys = [
            ("XPMultiplier", "XP Settings"),
            ("TamingSpeedMultiplier", "Taming Rates"),
            ("HarvestAmountMultiplier", "Harvest Rates"),
            ("DayCycleSpeedScale", "Environment Settings"),
        ];
        for &(key, category) in &gus_keys {
            missing_settings.push(format!("{} (Category: {})", key, category));
        }
    }

    // Detect map name via helper
    let default_map = if server_type == "ASE" { "TheIsland" } else { "TheIsland_WP" };
    let mut map_name = if let Some((map, source, confidence)) = detect_map_name(install_path, server_type) {
        source_files.insert("mapName".to_string(), source);
        confidence_levels.insert("mapName".to_string(), confidence);
        map
    } else {
        default_map.to_string()
    };

    // Detect IP address
    let mut ip_address = detect_ip_address(install_path);

    // Override / merge launch parameters from batch/cmd/ps1/sh files if found
    let mut detected_command = None;
    if let Some(batch) = detect_batch_settings(install_path, server_type) {
        let src_script = batch.source_script.unwrap_or_else(|| "Startup Script".to_string());
        detected_command = batch.detected_command;

        if let Some(ref m) = batch.map_name {
            map_name = m.clone();
            source_files.insert("mapName".to_string(), src_script.clone());
            confidence_levels.insert("mapName".to_string(), "High (Startup Script)".to_string());
            imported_values.insert("mapName".to_string(), m.clone());
        }

        if let Some(port) = batch.game_port {
            game_port = port;
            source_files.insert("gamePort".to_string(), src_script.clone());
            confidence_levels.insert("gamePort".to_string(), "High (Startup Script)".to_string());
            imported_values.insert("gamePort".to_string(), port.to_string());
        }
        if let Some(port) = batch.query_port {
            query_port = port;
            source_files.insert("queryPort".to_string(), src_script.clone());
            confidence_levels.insert("queryPort".to_string(), "High (Startup Script)".to_string());
            imported_values.insert("queryPort".to_string(), port.to_string());
        }
        if let Some(port) = batch.rcon_port {
            rcon_port = port;
            source_files.insert("rconPort".to_string(), src_script.clone());
            confidence_levels.insert("rconPort".to_string(), "High (Startup Script)".to_string());
            imported_values.insert("rconPort".to_string(), port.to_string());
        }
        if let Some(enabled) = batch.rcon_enabled {
            rcon_enabled = enabled;
            source_files.insert("rconEnabled".to_string(), src_script.clone());
            confidence_levels.insert("rconEnabled".to_string(), "High (Startup Script)".to_string());
            imported_values.insert("rconEnabled".to_string(), enabled.to_string());
        }
        if let Some(players) = batch.max_players {
            max_players = players;
            source_files.insert("maxPlayers".to_string(), src_script.clone());
            confidence_levels.insert("maxPlayers".to_string(), "High (Startup Script)".to_string());
            imported_values.insert("maxPlayers".to_string(), players.to_string());
        }
        
        if let Some(v) = batch.session_name {
            session_name = v.clone();
            source_files.insert("sessionName".to_string(), src_script.clone());
            confidence_levels.insert("sessionName".to_string(), "High (Startup Script)".to_string());
            imported_values.insert("sessionName".to_string(), v);
        }
        if let Some(v) = batch.server_password {
            server_password = v.clone();
            source_files.insert("serverPassword".to_string(), src_script.clone());
            confidence_levels.insert("serverPassword".to_string(), "High (Startup Script)".to_string());
            imported_values.insert("serverPassword".to_string(), v);
        }
        if let Some(v) = batch.admin_password {
            admin_password = v.clone();
            source_files.insert("adminPassword".to_string(), src_script.clone());
            confidence_levels.insert("adminPassword".to_string(), "High (Startup Script)".to_string());
            imported_values.insert("adminPassword".to_string(), v);
        }
        if let Some(v) = batch.active_mods {
            active_mods = v.clone();
            source_files.insert("activeMods".to_string(), src_script.clone());
            confidence_levels.insert("activeMods".to_string(), "High (Startup Script)".to_string());
            imported_values.insert("activeMods".to_string(), v);
        }
        if let Some(v) = batch.cluster_id {
            cluster_id = v.clone();
            source_files.insert("clusterId".to_string(), src_script.clone());
            confidence_levels.insert("clusterId".to_string(), "High (Startup Script)".to_string());
            imported_values.insert("clusterId".to_string(), v);
        }

        if let Some(ip) = batch.ip_address {
            ip_address = Some(ip.clone());
            imported_values.insert("ipAddress".to_string(), ip);
        }
        if !batch.custom_args.is_empty() {
            custom_args = batch.custom_args.join(" ");
            imported_values.insert("customArgs".to_string(), custom_args.clone());
        }
    }

    if let Some(ref content) = raw_ini_game {
        let sections = parse_ini(content);
        let sgm = "/Script/ShooterGame.ShooterGameMode";

        let game_keys = [
            ("EggHatchSpeedMultiplier", "Breeding Settings"),
            ("BabyMatureSpeedMultiplier", "Breeding Settings"),
            ("BabyCuddleIntervalMultiplier", "Breeding Settings"),
            ("BabyImprintAmountMultiplier", "Breeding Settings"),
            ("MatingIntervalMultiplier", "Breeding Settings"),
            ("BabyFoodConsumptionSpeedMultiplier", "Breeding Settings"),
            ("BabyCuddleGracePeriodMultiplier", "Breeding Settings"),
            ("BabyCuddleLoseImprintQualitySpeedMultiplier", "Breeding Settings"),
            ("MutagenLevelBoost", "Dino Overrides"),
            ("MutagenLevelBoost_Bred", "Dino Overrides"),
            ("MaxImprintLimit", "Breeding Settings"),
            ("bDisableFriendlyFire", "PvP/PvE Rules"),
        ];

        for &(key, category) in &game_keys {
            let actual_key = if key == "MutagenLevelBoost_Bred" {
                ini_get(&sections, &[sgm], "MutagenLevelBoost_Bred")
                    .map(|_| "MutagenLevelBoost_Bred")
                    .unwrap_or("MutagenLevelBoostBred")
            } else {
                key
            };
            if let Some(v) = ini_get(&sections, &[sgm], actual_key) {
                imported_values.insert(key.to_string(), v.clone());
                source_files.insert(key.to_string(), "Game.ini".to_string());
                confidence_levels.insert(key.to_string(), "High (Config INI)".to_string());
            } else {
                missing_settings.push(format!("{} (Category: {})", key, category));
            }
        }

        // Custom engram and crafting cost overrides
        if let Some(v) = ini_get(&sections, &[sgm], "OverrideNamedEngramEntries") {
            imported_values.insert("OverrideNamedEngramEntries".to_string(), v.clone());
            source_files.insert("OverrideNamedEngramEntries".to_string(), "Game.ini".to_string());
            confidence_levels.insert("OverrideNamedEngramEntries".to_string(), "High (Config INI)".to_string());
        } else {
            missing_settings.push("OverrideNamedEngramEntries (Category: Engram Overrides)".to_string());
        }

        if let Some(v) = ini_get(&sections, &[sgm], "ConfigOverrideItemCraftingCosts") {
            imported_values.insert("ConfigOverrideItemCraftingCosts".to_string(), v.clone());
            source_files.insert("ConfigOverrideItemCraftingCosts".to_string(), "Game.ini".to_string());
            confidence_levels.insert("ConfigOverrideItemCraftingCosts".to_string(), "High (Config INI)".to_string());
        } else {
            missing_settings.push("ConfigOverrideItemCraftingCosts (Category: Crafting Overrides)".to_string());
        }
    } else {
        let game_keys = [
            ("EggHatchSpeedMultiplier", "Breeding Settings"),
            ("BabyMatureSpeedMultiplier", "Breeding Settings"),
            ("MatingIntervalMultiplier", "Breeding Settings"),
        ];
        for &(key, category) in &game_keys {
            missing_settings.push(format!("{} (Category: {})", key, category));
        }
    }

    let detected_map = map_name;

    if session_name.is_empty() {
        warnings.push("No SessionName found in INI or batch files — will use folder name.".into());
    }
    if admin_password.is_empty() {
        warnings.push("No ServerAdminPassword found — you should set one after import.".into());
    }

    // Scan local world save profiles & tribes (.arkprofile, .arktribe, .ark size/time)
    let mut player_count = 0;
    let mut tribe_count = 0;
    let mut save_file_size = 0;
    let mut save_last_modified = None;

    let saved_arks_dir = install_path
        .join("ShooterGame")
        .join("Saved")
        .join("SavedArks");

    if saved_arks_dir.exists() {
        if let Ok(entries) = fs::read_dir(&saved_arks_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if let Some(ext) = path.extension() {
                    let ext_str = ext.to_string_lossy().to_lowercase();
                    if ext_str == "arkprofile" {
                        player_count += 1;
                    } else if ext_str == "arktribe" {
                        tribe_count += 1;
                    } else if ext_str == "ark" {
                        if let Ok(meta) = entry.metadata() {
                            if meta.len() > save_file_size {
                                save_file_size = meta.len();
                                if let Ok(modified) = meta.modified() {
                                    let dt: chrono::DateTime<chrono::Utc> = modified.into();
                                    save_last_modified = Some(dt.to_rfc3339());
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let client_detection = detect_steam_client_install(install_path);
    let (is_game_client_install, client_install_message) = match client_detection {
        Some(det) => {
            warnings.insert(0, det.reason.clone());
            (true, Some(det.reason))
        }
        None => (false, None),
    };

    ImportPreview {
        map_name: detected_map,
        session_name,
        max_players,
        game_port,
        query_port,
        rcon_port,
        rcon_enabled,
        admin_password,
        server_password,
        ip_address,
        active_mods,
        custom_args,
        cluster_id,
        warnings,
        detected_command,
        source_files,
        confidence_levels,
        raw_ini_gus,
        raw_ini_game,
        imported_values,
        missing_settings,
        player_count,
        tribe_count,
        save_file_size,
        save_last_modified,
        is_game_client_install,
        client_install_message,
    }
}

#[tauri::command]
pub async fn preview_import_settings(
    install_path: String,
    server_type: String,
) -> Result<ImportPreview, String> {
    let path = PathBuf::from(&install_path);
    if !path.exists() {
        return Err("Installation path does not exist.".to_string());
    }
    Ok(parse_import_settings(&path, &server_type))
}

#[tauri::command]
pub async fn import_server(
    state: State<'_, AppState>,
    mut install_path: String,
    name: String,
    overrides: Option<ImportPreview>,
) -> Result<Server, String> {

    // Sanitize install path if the user selected the ShooterGame folder by mistake
    let mut path = PathBuf::from(&install_path);
    if path.file_name() == Some(std::ffi::OsStr::new("ShooterGame")) {
        println!("⚠️  User selected ShooterGame folder for import, correcting to parent folder...");
        if let Some(parent) = path.parent() {
            path = parent.to_path_buf();
            install_path = path.to_string_lossy().to_string();
        }
    }

    println!("📥 Importing server from: {}", install_path);

    if let Some(client_info) = detect_steam_client_install(&path) {
        return Err(client_info.reason);
    }

    // Validate that this looks like an ARK server installation
    let exe_path = path
        .join("ShooterGame")
        .join("Binaries")
        .join("Win64")
        .join("ArkAscendedServer.exe");

    let shooter_game_path = path.join("ShooterGame");

    if exe_path.exists() {
        println!("   ✅ Found server executable");
    } else if shooter_game_path.exists() {
        println!(
            "   ⚠️  ShooterGame folder found but no executable - will auto-download on first start"
        );
    } else {
        println!("   ⚠️  Empty folder - server will be downloaded on first start");
    }

    // Parse all settings from INI files or use overrides
    let preview = if let Some(ov) = overrides {
        ov
    } else {
        parse_import_settings(&path, "ASA")
    };

    let map_name = preview.map_name;
    let session_name = if preview.session_name.is_empty() { name.clone() } else { preview.session_name };
    let server_password: Option<String> = if preview.server_password.is_empty() { None } else { Some(preview.server_password) };
    let admin_password = preview.admin_password;
    let game_port = preview.game_port;
    let query_port = preview.query_port;
    let rcon_port = preview.rcon_port;
    let rcon_enabled = preview.rcon_enabled;
    let max_players = preview.max_players;
    let ip_address = preview.ip_address;
    let mods_str = preview.active_mods;
    let custom_args = preview.custom_args;

    println!(
        "   Detected settings: Session={}, Map={}, MaxPlayers={}, Ports={}/{}/{}, Mods={}",
        session_name, map_name, max_players, game_port, query_port, rcon_port,
        if mods_str.is_empty() { "none" } else { &mods_str }
    );

    // Create database entry
    let db = state
        .db
        .lock()
        .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
    let conn = db
        .get_connection()
        .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;

    // Check if this path is already registered
    let exists: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM servers WHERE install_path = ?1)",
            [&install_path],
            |row| row.get(0),
        )
        .unwrap_or(false);

    if exists {
        return Err("A server with this installation path already exists.".to_string());
    }

    // Ensure unique name
    let mut unique_name = name.clone();
    let mut counter = 1;
    loop {
        let name_exists: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM servers WHERE name = ?1)",
                [&unique_name],
                |row| row.get(0),
            )
            .unwrap_or(false);

        if !name_exists {
            break;
        }
        counter += 1;
        unique_name = format!("{} ({})", name, counter);
    }

    conn.execute(
        "INSERT INTO servers (name, install_path, status, game_port, query_port, rcon_port, 
         max_players, admin_password, server_password, map_name, session_name, rcon_enabled, ip_address, custom_args) 
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        rusqlite::params![
            &unique_name,
            &install_path,
            "stopped",
            game_port,
            query_port,
            rcon_port,
            max_players,
            &admin_password,
            &server_password,
            &map_name,
            &session_name,
            rcon_enabled,
            &ip_address,
            if custom_args.is_empty() { None } else { Some(&custom_args) },
        ],
    )
    .map_err(|e| e.to_string())?;

    let id = conn.last_insert_rowid();

    // Parse mods list from comma-separated string
    let mods_vec: Vec<String> = if mods_str.trim().is_empty() {
        Vec::new()
    } else {
        mods_str
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect()
    };

    // Pre-populate the mods table so they are recognized by the manager
    let mut load_order_index = 0;
    for mod_id in &mods_vec {
        let trimmed = mod_id.trim();
        if trimmed.is_empty() || trimmed == "0" || !trimmed.chars().all(|c| c.is_ascii_digit()) {
            println!("   ⚠️ [Import] Skipping invalid mod ID: '{}'", mod_id);
            continue;
        }
        println!("   📥 [Import] Pre-populating mod {} with load order {}", trimmed, load_order_index);
        let _ = conn.execute(
            "INSERT OR IGNORE INTO mods (server_id, mod_id, name, version, author, description, workshop_url, thumbnail_url, server_type, enabled, load_order) \
             VALUES (?1, ?2, ?3, '1.0', '', '', '', '', 'ASA', 1, ?4)",
            rusqlite::params![
                id,
                trimmed,
                format!("CurseForge Mod {}", trimmed),
                load_order_index
            ],
        );
        load_order_index += 1;
    }

    println!("✅ Server imported with ID: {} (map: {}, mods: {})", id, map_name, load_order_index);

    Ok(Server {
        id,
        name: unique_name.clone(),
        server_type: "ASA".to_string(),
        install_path: PathBuf::from(install_path),
        status: ServerStatus::Stopped,
        ports: ServerPorts {
            game_port,
            query_port,
            rcon_port,
        },
        config: ServerConfig {
            max_players: max_players as i32,
            server_password,
            admin_password: admin_password.clone(),
            map_name,
            session_name,
            motd: None,
            mods: mods_vec,
            custom_args: if custom_args.is_empty() { None } else { Some(custom_args) },
        },
        rcon_config: RconConfig {
            enabled: rcon_enabled,
            password: admin_password,
        },
        ip_address,
        created_at: chrono::Utc::now().to_rfc3339(),
        last_started: None,
        auto_start: false,
        auto_stop: false,
        intelligent_mode: false,
        battleye: true,
    })
}

#[tauri::command]
pub async fn toggle_automation(
    state: State<'_, AppState>,
    server_id: i64,
    toggle_type: String, // "auto_start" or "auto_stop"
    enabled: bool,
) -> Result<(), String> {
    println!(
        "⚙️ Toggling automation {} for server {}: {}",
        toggle_type, server_id, enabled
    );

    let (db, _app_handle) = {
        let db = state
            .db
            .lock()
            .map_err(|e: std::sync::PoisonError<_>| e.to_string())?;
        (db, state.app_handle.clone())
    };

    // Update DB
    let conn = db.get_connection().map_err(|e| e.to_string())?;

    let column = match toggle_type.as_str() {
        "auto_start" => "auto_start",
        "auto_stop" => "auto_stop",
        "intelligent_mode" => "intelligent_mode",
        _ => return Err("Invalid toggle type".to_string()),
    };

    let query = format!("UPDATE servers SET {} = ?1 WHERE id = ?2", column);
    conn.execute(&query, rusqlite::params![enabled as i32, server_id])
        .map_err(|e| format!("Failed to update database: {}", e))?;

    // Handle File Watcher logic for Auto-Stop and Intelligent Mode
    if toggle_type == "auto_stop" || toggle_type == "intelligent_mode" {
        if enabled {
            // Get install path
            let install_path: String = conn
                .query_row(
                    "SELECT install_path FROM servers WHERE id = ?1",
                    [server_id],
                    |row| row.get(0),
                )
                .map_err(|e| format!("Server not found: {}", e))?;

            state
                .file_watcher
                .start_watching(server_id, PathBuf::from(install_path))?;
        } else {
            state.file_watcher.stop_watching(server_id);
        }
    }

    Ok(())
}

// ==========================================
// SteamCMD Recovery Commands
// ==========================================

#[tauri::command]
pub async fn repair_steamcmd(app_handle: tauri::AppHandle) -> Result<(), String> {
    use crate::services::steamcmd::SteamCmdService;
    let steamcmd = if let Some(state) = app_handle.try_state::<AppState>() {
        let dir = crate::services::resolve_steamcmd_dir_from_state(&state, &app_handle)?;
        SteamCmdService::with_custom_dir(app_handle, dir)
    } else {
        SteamCmdService::new(app_handle)
    };
    steamcmd
        .repair()
        .await
        .map_err(|e| format!("Failed to repair SteamCMD: {}", e))
}

#[tauri::command]
pub async fn clear_steamcmd_cache(app_handle: tauri::AppHandle) -> Result<(), String> {
    use crate::services::steamcmd::SteamCmdService;
    let steamcmd = if let Some(state) = app_handle.try_state::<AppState>() {
        let dir = crate::services::resolve_steamcmd_dir_from_state(&state, &app_handle)?;
        SteamCmdService::with_custom_dir(app_handle, dir)
    } else {
        SteamCmdService::new(app_handle)
    };
    steamcmd
        .clear_cache()
        .map_err(|e| format!("Failed to clear SteamCMD cache: {}", e))
}

#[tauri::command]
pub async fn cancel_installation(
    app_handle: tauri::AppHandle,
    install_path: Option<String>,
    delete_files: Option<bool>,
    clear_cache: Option<bool>,
) -> Result<(), String> {
    use crate::services::steamcmd::SteamCmdService;

    // 1. Terminate all background SteamCMD processes
    let steamcmd = if let Some(state) = app_handle.try_state::<AppState>() {
        let dir = crate::services::resolve_steamcmd_dir_from_state(&state, &app_handle)?;
        SteamCmdService::with_custom_dir(app_handle.clone(), dir)
    } else {
        SteamCmdService::new(app_handle.clone())
    };

    println!("  🛑 [CANCEL-INSTALL] Terminating active SteamCMD processes...");
    let _ = steamcmd.kill_existing_processes_async().await;

    // 2. Optionally clear SteamCMD cache
    if clear_cache.unwrap_or(false) {
        println!("  🧹 [CANCEL-INSTALL] Purging SteamCMD download cache...");
        let _ = steamcmd.clear_cache();
    }

    // 3. Optionally remove partial server folder
    if delete_files.unwrap_or(false) {
        if let Some(path_str) = install_path {
            let path = std::path::PathBuf::from(&path_str);
            if path.exists() && path.is_dir() {
                println!("  🗑️ [CANCEL-INSTALL] Deleting server installation folder: {}", path_str);
                let _ = std::fs::remove_dir_all(&path);
            }
        }
    }

    Ok(())
}

#[tauri::command]
pub async fn get_steamcmd_health(
    app_handle: tauri::AppHandle,
) -> Result<crate::services::steamcmd::SteamCmdHealth, String> {
    use crate::services::steamcmd::SteamCmdService;
    let steamcmd = if let Some(state) = app_handle.try_state::<AppState>() {
        let dir = crate::services::resolve_steamcmd_dir_from_state(&state, &app_handle)?;
        SteamCmdService::with_custom_dir(app_handle, dir)
    } else {
        SteamCmdService::new(app_handle)
    };
    steamcmd
        .check_health()
        .map_err(|e| format!("Failed to check SteamCMD health: {}", e))
}

// ==========================================
// Port Conflict Detection
// ==========================================

#[derive(serde::Serialize)]
pub struct PortConflict {
    pub port_type: String,
    pub port_number: u16,
    pub conflicting_server_name: Option<String>,
    pub is_running: bool,
}

#[derive(serde::Serialize)]
pub struct ConflictCheckResult {
    pub has_active_conflicts: bool,
    pub has_inactive_conflicts: bool,
    pub conflicts: Vec<PortConflict>,
}

#[tauri::command]
pub async fn check_port_conflicts(
    state: tauri::State<'_, AppState>,
    server_id: i64,
) -> Result<ConflictCheckResult, String> {
    let mut conflicts = Vec::new();
    let mut has_active_conflicts = false;
    let mut has_inactive_conflicts = false;

    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;

    let (game_port, query_port, rcon_port, rcon_enabled): (u16, u16, u16, bool) = conn
        .query_row(
            "SELECT game_port, query_port, rcon_port, COALESCE(rcon_enabled, 1) FROM servers WHERE id = ?1",
            [server_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get::<_, i32>(3).unwrap_or(1) != 0)),
        )
        .map_err(|e| format!("Failed to get ports: {}", e))?;

    let mut my_ports: Vec<(&str, u16, bool)> = Vec::new();
    if game_port > 0 {
        my_ports.push(("Game", game_port, true)); // UDP
        my_ports.push(("Peer", game_port.saturating_add(1), true)); // UDP (game_port + 1 peer socket)
    }
    if query_port > 0 {
        my_ports.push(("Query", query_port, true)); // UDP
    }
    if rcon_enabled && rcon_port > 0 {
        my_ports.push(("RCON", rcon_port, false)); // TCP
    }

    for (port_type, port, is_udp) in &my_ports {
        let is_in_use = if *is_udp {
            crate::services::network::is_udp_port_in_use(*port)
        } else {
            crate::services::network::is_tcp_port_in_use(*port)
        };

        let mut owner_name = None;
        let mut owner_is_running = false;

        // Check peer ASA servers
        {
            let mut stmt = conn
                .prepare("SELECT id, name, game_port, query_port, rcon_port, status, COALESCE(rcon_enabled, 1) FROM servers WHERE id != ?1")
                .map_err(|e| e.to_string())?;
            let mut rows = stmt.query([server_id]).map_err(|e| e.to_string())?;

            while let Some(row) = rows.next().map_err(|e| e.to_string())? {
                let other_name_str: String = row.get(1).map_err(|e| e.to_string())?;
                let other_gp: u16 = row.get(2).map_err(|e| e.to_string())?;
                let other_qp: u16 = row.get(3).map_err(|e| e.to_string())?;
                let other_rp: u16 = row.get(4).map_err(|e| e.to_string())?;
                let other_status_opt: Option<String> = row.get(5).ok();
                let other_status = other_status_opt.unwrap_or_default().to_lowercase();
                let other_rcon_en: bool = row.get::<_, i32>(6).unwrap_or(1) != 0;

                let matches = (*is_udp && (other_gp == *port || other_gp.saturating_add(1) == *port || other_qp == *port))
                    || (!*is_udp && other_rcon_en && other_rp == *port);

                if matches {
                    owner_name = Some(other_name_str);
                    owner_is_running = matches!(other_status.as_str(), "running" | "online" | "starting" | "restarting");
                    break;
                }
            }
        }

        // Also check ASE servers so cross-game port collisions on the same host are caught
        if owner_name.is_none() {
            if let Ok(mut stmt) = conn.prepare(
                "SELECT id, name, port, query_port, rcon_port, status FROM ase_servers",
            ) {
                if let Ok(mut rows) = stmt.query([]) {
                    while let Ok(Some(row)) = rows.next() {
                        let other_name_str: String = row.get(1).unwrap_or_default();
                        let other_gp: u16 = row.get(2).unwrap_or(0);
                        let other_qp: u16 = row.get(3).unwrap_or(0);
                        let other_rp: u16 = row.get(4).unwrap_or(0);
                        let other_status = row.get::<_, String>(5).unwrap_or_default().to_lowercase();

                        let matches = (*is_udp && (other_gp == *port || other_gp.saturating_add(1) == *port || other_qp == *port))
                            || (!*is_udp && other_rp > 0 && other_rp == *port);

                        if matches {
                            owner_name = Some(format!("[ASE] {}", other_name_str));
                            owner_is_running = matches!(other_status.as_str(), "running" | "online" | "starting" | "restarting");
                            break;
                        }
                    }
                }
            }
        }

        if is_in_use && (owner_is_running || owner_name.is_none()) {
            has_active_conflicts = true;
            conflicts.push(PortConflict {
                port_type: port_type.to_string(),
                port_number: *port,
                conflicting_server_name: owner_name,
                is_running: true,
            });
        } else if owner_name.is_some() {
            has_inactive_conflicts = true;
            conflicts.push(PortConflict {
                port_type: port_type.to_string(),
                port_number: *port,
                conflicting_server_name: owner_name,
                is_running: owner_is_running,
            });
        }
    }

    Ok(ConflictCheckResult {
        has_active_conflicts,
        has_inactive_conflicts,
        conflicts,
    })
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerVisibilityReport {
    pub status: String,
    pub availability: String,
    pub local_ip: String,
    pub public_ip: Option<String>,
    pub query_port: u16,
    pub process_running: bool,
    pub startup_confirmed: bool,
    pub rcon_reachable: bool,
    pub local_query_ok: bool,
    pub public_query_ok: bool,
    pub external_listing_status: String,
    pub readiness_stage: String,
}

/// Computes honest server readiness & visibility diagnostics without conflating
/// an open TCP RCON port or startup log line with public A2S / server-browser visibility.
pub(crate) fn compute_visibility_diagnostics(
    is_running: bool,
    exe_exists: bool,
    db_status: &str,
    startup_confirmed: bool,
    rcon_reachable: bool,
    local_query_ok: bool,
    public_query_ok: bool,
) -> (String, String, &'static str, &'static str) {
    if !is_running {
        let base_status = if !exe_exists {
            "uninstalled".to_string()
        } else if db_status == "crashed" || db_status == "updating" || db_status == "restarting" {
            db_status.to_string()
        } else {
            "stopped".to_string()
        };
        return (base_status, "unavailable".to_string(), "unavailable", "stopped");
    }

    let mut status = if db_status == "restarting" || db_status == "updating" {
        db_status.to_string()
    } else {
        "starting".to_string()
    };

    let (availability, external_listing_status, readiness_stage) = if public_query_ok {
        if status == "starting" {
            status = "online".to_string();
        }
        // Public A2S responded, though EOS/Steam join-list indexing still cannot be proven locally
        ("global", "query_ok", "ready_public_query")
    } else if local_query_ok {
        if status == "starting" {
            status = "online".to_string();
        }
        ("lan", "unconfirmed", "ready_local")
    } else if startup_confirmed || rcon_reachable {
        if status == "starting" && startup_confirmed {
            status = "online".to_string();
        }
        // RCON open / startup log does NOT prove UDP A2S or public browser listing
        ("unavailable", "unconfirmed", "initializing")
    } else {
        ("unavailable", "unreachable", "process_running")
    };

    (status, availability.to_string(), external_listing_status, readiness_stage)
}

#[tauri::command]
pub async fn get_server_visibility_status(
    state: State<'_, AppState>,
    server_id: i64,
    server_type: String,
) -> Result<ServerVisibilityReport, String> {
    let (install_path_str, query_port, game_port, db_status, rcon_port, rcon_enabled): (String, u16, u16, String, u16, bool) = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;

        if server_type.to_uppercase() == "ASE" {
            let mut stmt = conn
                .prepare("SELECT install_path, query_port, port, status, rcon_port FROM ase_servers WHERE id = ?1")
                .map_err(|e| e.to_string())?;
            stmt.query_row([server_id], |row| {
                let path: String = row.get(0)?;
                let query_p: i32 = row.get(1)?;
                let game_p: i32 = row.get(2)?;
                let status: String = row.get(3)?;
                let rcon_p: i32 = row.get(4)?;
                Ok((path, query_p as u16, game_p as u16, status, rcon_p as u16, true))
            })
            .map_err(|e| e.to_string())?
        } else {
            let mut stmt = conn
                .prepare("SELECT install_path, query_port, game_port, status, rcon_port, rcon_enabled FROM servers WHERE id = ?1")
                .map_err(|e| e.to_string())?;
            stmt.query_row([server_id], |row| {
                let path: String = row.get(0)?;
                let query_p: i32 = row.get(1)?;
                let game_p: i32 = row.get(2)?;
                let status: String = row.get(3)?;
                let rcon_p: i32 = row.get(4)?;
                let rcon_en: Option<i32> = row.get(5)?;
                Ok((
                    path,
                    query_p as u16,
                    game_p as u16,
                    status,
                    rcon_p as u16,
                    rcon_en.unwrap_or(1) != 0,
                ))
            })
            .map_err(|e| e.to_string())?
        }
    };

    let install_path = PathBuf::from(&install_path_str);
    
    // Check if uninstalled
    let exe_subpath = if server_type.to_uppercase() == "ASE" {
        "ShooterGame/Binaries/Win64/ShooterGameServer.exe"
    } else {
        "ShooterGame/Binaries/Win64/ArkAscendedServer.exe"
    };
    let exe_path = install_path.join(exe_subpath);
    let exe_exists = exe_path.exists();

    // Check if process is running
    let other_pids = state.process_manager.get_other_active_pids(
        if server_type.to_uppercase() == "ASE" { -server_id } else { server_id }
    );
    let q_opt = if query_port > 0 { Some(query_port) } else { None };
    let g_opt = if game_port > 0 { Some(game_port) } else { None };
    let running_pid = crate::services::process_manager::find_game_server_pid_by_install_path(
        &install_path_str,
        &server_type.to_uppercase(),
        None,
        q_opt,
        g_opt,
        Some(&other_pids),
    );
    let is_running = running_pid.is_some();

    // Get local and public IPs
    let local_ip = if let Ok(std::net::IpAddr::V4(v4)) = local_ip_address::local_ip() {
        v4.to_string()
    } else {
        "127.0.0.1".to_string()
    };
    let public_ip = crate::services::network::get_public_ip().await.ok();

    let mut local_query_ok = false;
    let mut public_query_ok = false;
    let mut rcon_reachable = false;
    let mut startup_confirmed = false;

    if is_running {
        local_query_ok = crate::services::network::query_server("127.0.0.1", query_port)
            || crate::services::network::query_server(&local_ip, query_port);

        startup_confirmed = state.process_manager.is_startup_confirmed(server_id);

        if rcon_enabled && rcon_port > 0 {
            rcon_reachable = crate::services::network::check_port_open("127.0.0.1", rcon_port)
                || crate::services::network::check_port_open(&local_ip, rcon_port);
        }

        // Only actual UDP A2S query against the public IP confirms public query reachability.
        // An open TCP RCON port does NOT prove public game-list visibility.
        if let Some(ref pub_ip) = public_ip {
            public_query_ok = crate::services::network::query_server(pub_ip, query_port);
        }
    }

    let (computed_status, availability, external_listing_status, readiness_stage) =
        compute_visibility_diagnostics(
            is_running,
            exe_exists,
            &db_status,
            startup_confirmed,
            rcon_reachable,
            local_query_ok,
            public_query_ok,
        );

    Ok(ServerVisibilityReport {
        status: computed_status,
        availability,
        local_ip,
        public_ip,
        query_port,
        process_running: is_running,
        startup_confirmed,
        rcon_reachable,
        local_query_ok,
        public_query_ok,
        external_listing_status: external_listing_status.to_string(),
        readiness_stage: readiness_stage.to_string(),
    })
}

#[derive(serde::Serialize, Clone)]
struct MoveProgressPayload {
    server_id: i64,
    is_ase: bool,
    status: String,
    progress: f32,
    is_complete: bool,
    is_error: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PathMoveRelation {
    ExactSame,
    CaseOnlyRename,
    OverlappingSubdir,
    SameVolume,
    CrossVolume,
}

/// Validates a leaf directory name against cross-platform and Windows filename rules.
pub fn validate_server_folder_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name.trim().is_empty() {
        return Err("Folder name cannot be empty.".to_string());
    }
    if name == "." || name == ".." {
        return Err("Folder name cannot be '.' or '..'.".to_string());
    }
    if name.ends_with('.') || name.ends_with(' ') {
        return Err("Folder name cannot end with a period or space.".to_string());
    }
    if name
        .chars()
        .any(|c| matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control())
    {
        return Err("Folder name contains invalid characters (< > : \" / \\ | ? *).".to_string());
    }
    let stem = name.split('.').next().unwrap_or(name).to_ascii_uppercase();
    if matches!(
        stem.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    ) {
        return Err(format!("'{}' is a reserved Windows folder name.", name));
    }
    Ok(())
}

fn lexical_path_parts(path: &Path) -> (Option<String>, bool, Vec<String>) {
    let display = crate::services::server_installer::normalize_install_path_for_display(
        &path.to_string_lossy(),
    );
    let mut prefix: Option<String> = None;
    let mut has_root = false;
    let mut segments: Vec<String> = Vec::new();

    for comp in Path::new(&display).components() {
        match comp {
            Component::Prefix(p) => {
                prefix = Some(p.as_os_str().to_string_lossy().to_string());
            }
            Component::RootDir => {
                has_root = true;
            }
            Component::CurDir => {}
            Component::ParentDir => {
                if !segments.is_empty() {
                    segments.pop();
                } else if !has_root {
                    segments.push("..".to_string());
                }
            }
            Component::Normal(s) => {
                segments.push(s.to_string_lossy().to_string());
            }
        }
    }

    (prefix, has_root, segments)
}

fn normalize_path_for_compare(path: &Path) -> String {
    let (prefix, has_root, segments) = lexical_path_parts(path);
    let mut parts = Vec::new();
    if let Some(p) = prefix {
        parts.push(p.to_ascii_lowercase());
    }
    if has_root {
        parts.push(String::new());
    }
    for seg in segments {
        if cfg!(target_os = "windows") {
            parts.push(seg.to_lowercase());
        } else {
            parts.push(seg);
        }
    }
    parts.join(std::path::MAIN_SEPARATOR_STR)
}

fn segments_equal_case(a: &[String], b: &[String], ignore_case: bool) -> bool {
    a.len() == b.len()
        && a.iter().zip(b.iter()).all(|(x, y)| {
            if ignore_case {
                x.to_lowercase() == y.to_lowercase()
            } else {
                x == y
            }
        })
}

fn segments_starts_with(haystack: &[String], needle: &[String], ignore_case: bool) -> bool {
    haystack.len() > needle.len() && segments_equal_case(&haystack[..needle.len()], needle, ignore_case)
}

/// Classifies the relationship between source and destination paths without requiring disk existence.
pub fn classify_path_relation(old_path: &Path, new_path: &Path) -> PathMoveRelation {
    let (pref_a, root_a, segs_a) = lexical_path_parts(old_path);
    let (pref_b, root_b, segs_b) = lexical_path_parts(new_path);

    let pref_a_lower = pref_a.as_ref().map(|s| s.to_ascii_lowercase());
    let pref_b_lower = pref_b.as_ref().map(|s| s.to_ascii_lowercase());

    let same_prefix_exact = pref_a == pref_b;
    let same_prefix_ci = pref_a_lower == pref_b_lower;

    if same_prefix_exact && root_a == root_b && segs_a == segs_b {
        return PathMoveRelation::ExactSame;
    }

    let ignore_case = cfg!(target_os = "windows");
    if ignore_case && same_prefix_ci && root_a == root_b && segments_equal_case(&segs_a, &segs_b, true)
    {
        return PathMoveRelation::CaseOnlyRename;
    }

    if same_prefix_ci
        && root_a == root_b
        && (segments_starts_with(&segs_b, &segs_a, ignore_case)
            || segments_starts_with(&segs_a, &segs_b, ignore_case))
    {
        return PathMoveRelation::OverlappingSubdir;
    }

    if cfg!(target_os = "windows") {
        if same_prefix_ci {
            PathMoveRelation::SameVolume
        } else {
            PathMoveRelation::CrossVolume
        }
    } else {
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let nearest_dev = |p: &Path| -> Option<u64> {
                let mut cur = Some(p);
                while let Some(c) = cur {
                    if let Ok(meta) = std::fs::metadata(c) {
                        return Some(meta.dev());
                    }
                    cur = c.parent();
                }
                None
            };
            if let (Some(da), Some(db)) = (nearest_dev(old_path), nearest_dev(new_path)) {
                if da != db {
                    return PathMoveRelation::CrossVolume;
                }
            }
        }
        PathMoveRelation::SameVolume
    }
}

fn is_cross_device_error(err: &std::io::Error) -> bool {
    match err.raw_os_error() {
        Some(17) => cfg!(target_os = "windows"), // ERROR_NOT_SAME_DEVICE
        Some(18) => !cfg!(target_os = "windows"), // EXDEV
        _ => false,
    }
}

fn rename_with_retry(src: &Path, dst: &Path) -> Result<(), std::io::Error> {
    let mut last_err = None;
    for attempt in 0..5 {
        match std::fs::rename(src, dst) {
            Ok(()) => return Ok(()),
            Err(e) => {
                let is_transient = matches!(e.raw_os_error(), Some(5) | Some(32) | Some(33))
                    || e.kind() == std::io::ErrorKind::PermissionDenied;
                last_err = Some(e);
                if !is_transient || attempt == 4 {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(200));
            }
        }
    }
    Err(last_err.expect("rename retry always records an error"))
}

fn copy_symlink_entry(src: &Path, dst: &Path) -> Result<(), String> {
    let target = std::fs::read_link(src)
        .map_err(|e| format!("Failed to read symlink '{}': {}", src.display(), e))?;
    #[cfg(windows)]
    {
        let is_dir_link = std::fs::metadata(src).map(|m| m.is_dir()).unwrap_or(false);
        let res = if is_dir_link {
            std::os::windows::fs::symlink_dir(&target, dst)
        } else {
            std::os::windows::fs::symlink_file(&target, dst)
        };
        res.map_err(|e| format!("Failed to create symlink '{}': {}", dst.display(), e))
    }
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&target, dst)
            .map_err(|e| format!("Failed to create symlink '{}': {}", dst.display(), e))
    }
}

fn sanitize_target_server_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Destination path cannot be empty.".to_string());
    }
    let normalized = crate::services::server_installer::normalize_install_path_for_display(trimmed);
    let mut path = PathBuf::from(&normalized);

    if let Some(leaf) = path.file_name().and_then(|s| s.to_str()) {
        if leaf.eq_ignore_ascii_case("ShooterGame") {
            if let Some(parent) = path.parent() {
                path = parent.to_path_buf();
            }
        }
    }

    if !path.is_absolute() {
        return Err("Destination path must be an absolute path.".to_string());
    }

    let folder_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "Destination path must include a valid server folder name.".to_string())?;
    validate_server_folder_name(folder_name)?;

    Ok(path)
}

/// Performs atomic rename, two-step case-only rename, or verified cross-volume copy+swap.
/// Commits DB via `on_commit_db` while keeping filesystem state consistent on failure.
pub fn execute_folder_move_fs<F, C>(
    old_path: &Path,
    new_path: &Path,
    emit_progress: &F,
    on_commit_db: C,
) -> Result<(), String>
where
    F: Fn(f32, &str),
    C: FnOnce() -> Result<(), String>,
{
    use std::fs;
    use walkdir::WalkDir;

    emit_progress(5.0, "Validating folders...");

    let relation = classify_path_relation(old_path, new_path);
    match relation {
        PathMoveRelation::ExactSame => {
            return Err("The destination folder is identical to the current folder.".to_string());
        }
        PathMoveRelation::OverlappingSubdir => {
            return Err("Cannot move a server folder inside itself or an overlapping parent directory.".to_string());
        }
        _ => {}
    }

    // 1. Relink check: source is absent on disk, destination already exists as a directory
    if !old_path.exists() && new_path.exists() {
        if !new_path.is_dir() {
            return Err("Destination path exists and is a file, not a directory.".to_string());
        }
        emit_progress(90.0, "Original folder missing on disk, but target exists. Re-linking server path...");
        on_commit_db()?;
        emit_progress(100.0, "Server re-linked successfully!");
        return Ok(());
    }

    if !old_path.exists() {
        return Err(format!(
            "Source folder '{}' does not exist on disk.",
            old_path.display()
        ));
    }

    // 2. Two-step Windows case-only rename (must run BEFORE checking new_path.exists())
    if relation == PathMoveRelation::CaseOnlyRename {
        emit_progress(20.0, "Renaming folder capitalization on same drive...");
        let parent = old_path
            .parent()
            .ok_or_else(|| "Cannot determine parent directory for rename.".to_string())?;
        let tmp_path = parent.join(format!(
            ".ark_rename_tmp_{}_{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));

        rename_with_retry(old_path, &tmp_path).map_err(|e| {
            format!(
                "Failed to rename folder (close Windows Explorer or other apps holding handles in this folder): {}",
                e
            )
        })?;

        if let Err(e) = rename_with_retry(&tmp_path, new_path) {
            let _ = rename_with_retry(&tmp_path, old_path);
            return Err(format!("Failed to finalize case rename: {}", e));
        }

        emit_progress(95.0, "Updating database...");
        if let Err(db_err) = on_commit_db() {
            if rename_with_retry(new_path, &tmp_path).is_ok() {
                let _ = rename_with_retry(&tmp_path, old_path);
            }
            return Err(db_err);
        }

        emit_progress(100.0, "Folder renamed successfully!");
        return Ok(());
    }

    // 3. Validate destination does not contain existing files
    let mut had_empty_target = false;
    if new_path.exists() {
        if !new_path.is_dir() {
            return Err("Destination path exists and is a file.".to_string());
        }
        let is_empty = fs::read_dir(new_path)
            .map_err(|e| format!("Failed to inspect destination folder: {}", e))?
            .next()
            .is_none();
        if !is_empty {
            return Err(
                "Destination folder exists and is not empty. Please choose a new folder name or an empty directory."
                    .to_string(),
            );
        }
        had_empty_target = true;
    }

    if let Some(parent) = new_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create destination parent directory: {}", e))?;
    }

    // 4. Same-volume instant atomic rename (no slow 150GB fallback on file-lock errors)
    if relation == PathMoveRelation::SameVolume {
        if had_empty_target {
            fs::remove_dir(new_path)
                .map_err(|e| format!("Failed to replace empty destination directory: {}", e))?;
        }
        emit_progress(20.0, "Attempting instant rename on same drive...");
        match rename_with_retry(old_path, new_path) {
            Ok(()) => {
                emit_progress(95.0, "Updating database...");
                if let Err(db_err) = on_commit_db() {
                    let _ = rename_with_retry(new_path, old_path);
                    if had_empty_target {
                        let _ = fs::create_dir_all(new_path);
                    }
                    return Err(db_err);
                }
                emit_progress(100.0, "Folder renamed successfully!");
                return Ok(());
            }
            Err(e) => {
                if had_empty_target {
                    let _ = fs::create_dir_all(new_path);
                }
                if !is_cross_device_error(&e) {
                    return Err(format!(
                        "Failed to rename folder in place ({}). Make sure Windows Explorer, antivirus, or another program is not holding open files inside this folder.",
                        e
                    ));
                }
                // Mount point/junction across physical drives -> fall through to cross-volume copy
            }
        }
    }

    // 5. Cross-volume copy with disk space verification & rollback
    emit_progress(5.0, "Calculating total file size...");

    let mut total_files: usize = 0;
    let mut total_size: u64 = 0;
    for entry_res in WalkDir::new(old_path) {
        let entry = entry_res.map_err(|e| format!("Failed to scan source directory: {}", e))?;
        if entry.file_type().is_file() {
            total_files += 1;
            total_size += entry.metadata().map(|m| m.len()).unwrap_or(0);
        }
    }

    let space_probe_dir = if new_path.exists() {
        new_path.to_path_buf()
    } else {
        new_path
            .parent()
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| new_path.to_path_buf())
    };
    let avail_gb = crate::services::steamcmd::get_available_disk_space(&space_probe_dir);
    let required_gb = total_size as f64 / 1_073_741_824.0;
    let safety_margin_gb = if total_size > 10_000_000 { 0.5 } else { 0.0 };
    if avail_gb > 0.0 && required_gb + safety_margin_gb > avail_gb {
        return Err(format!(
            "Insufficient free disk space on destination drive ({:.2} GB free, {:.2} GB required).",
            avail_gb, required_gb
        ));
    }

    fs::create_dir_all(new_path)
        .map_err(|e| format!("Failed to create destination directory: {}", e))?;

    let cleanup_partial = |target: &Path, preserve_empty_root: bool| {
        if preserve_empty_root {
            if let Ok(entries) = fs::read_dir(target) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if p.is_dir() {
                        let _ = fs::remove_dir_all(p);
                    } else {
                        let _ = fs::remove_file(p);
                    }
                }
            }
        } else {
            let _ = fs::remove_dir_all(target);
        }
    };

    emit_progress(10.0, "Starting copy process...");

    let mut copied_files: usize = 0;
    let mut copied_size: u64 = 0;
    let mut last_percent: f32 = 10.0;

    for entry_res in WalkDir::new(old_path) {
        let entry = match entry_res {
            Ok(e) => e,
            Err(e) => {
                cleanup_partial(new_path, had_empty_target);
                return Err(format!("Failed while reading source directory: {}", e));
            }
        };
        let src_path = entry.path();
        let relative_path = match src_path.strip_prefix(old_path) {
            Ok(r) => r,
            Err(e) => {
                cleanup_partial(new_path, had_empty_target);
                return Err(e.to_string());
            }
        };
        let dst_path = new_path.join(relative_path);

        if entry.file_type().is_symlink() {
            if let Err(e) = copy_symlink_entry(src_path, &dst_path) {
                cleanup_partial(new_path, had_empty_target);
                return Err(e);
            }
        } else if entry.file_type().is_dir() {
            if let Err(e) = fs::create_dir_all(&dst_path) {
                cleanup_partial(new_path, had_empty_target);
                return Err(format!("Failed to create dir {}: {}", dst_path.display(), e));
            }
        } else if entry.file_type().is_file() {
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            if let Err(e) = fs::copy(src_path, &dst_path) {
                cleanup_partial(new_path, had_empty_target);
                return Err(format!("Failed to copy file {}: {}", src_path.display(), e));
            }

            copied_files += 1;
            copied_size += size;

            let size_progress = if total_size > 0 {
                (copied_size as f32 / total_size as f32) * 80.0
            } else {
                80.0
            };
            let current_percent = 10.0 + size_progress;

            if current_percent - last_percent >= 1.0 || copied_files == total_files {
                emit_progress(
                    current_percent,
                    &format!("Copied {} / {} files...", copied_files, total_files),
                );
                last_percent = current_percent;
            }
        }
    }

    emit_progress(92.0, "Updating database...");
    if let Err(db_err) = on_commit_db() {
        cleanup_partial(new_path, had_empty_target);
        return Err(db_err);
    }

    emit_progress(96.0, "Cleaning up old files...");
    fs::remove_dir_all(old_path).map_err(|e| {
        format!(
            "Copied files and updated database, but failed to delete old directory '{}': {}",
            old_path.display(),
            e
        )
    })?;

    emit_progress(100.0, "Migration Complete!");
    Ok(())
}

struct ActiveOperationLockGuard {
    key: i64,
}

impl Drop for ActiveOperationLockGuard {
    fn drop(&mut self) {
        if let Ok(mut active) = crate::services::server_installer::ACTIVE_SERVER_UPDATES.lock() {
            active.remove(&self.key);
        }
    }
}

#[tauri::command]
pub async fn move_server(
    state: State<'_, AppState>,
    app_handle: tauri::AppHandle,
    server_id: i64,
    new_install_path: String,
    is_ase: bool,
) -> Result<(), String> {
    let op_key = if is_ase { -server_id.abs() } else { server_id };
    {
        let mut active = crate::services::server_installer::ACTIVE_SERVER_UPDATES
            .lock()
            .map_err(|e| format!("Failed to lock active operations: {}", e))?;
        if active.contains(&op_key) {
            return Err(
                "Cannot move or rename a server while an update, install, or another move is in progress."
                    .to_string(),
            );
        }
        active.insert(op_key);
    }
    let _op_guard = ActiveOperationLockGuard { key: op_key };

    // 1. Validate new path & query server record + live processes
    let new_path = sanitize_target_server_path(&new_install_path)?;

    let old_path = {
        let (old_path_str, query_port, game_port, db_status): (String, i32, i32, String) = {
            let db = state.db.lock().map_err(|e| e.to_string())?;
            let conn = db.get_connection().map_err(|e| e.to_string())?;

            if is_ase {
                conn.query_row(
                    "SELECT install_path, query_port, port, status FROM ase_servers WHERE id = ?1",
                    [server_id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
                )
                .map_err(|e| format!("Server not found: {}", e))?
            } else {
                conn.query_row(
                    "SELECT install_path, query_port, game_port, status FROM servers WHERE id = ?1",
                    [server_id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
                )
                .map_err(|e| format!("Server not found: {}", e))?
            }
        };

        if matches!(
            db_status.as_str(),
            "running" | "starting" | "restarting" | "updating"
        ) {
            return Err(
                "Cannot move or rename a server while it is running, starting, or updating. Please stop it first."
                    .to_string(),
            );
        }

        if !is_ase && state.process_manager.is_server_running(server_id) {
            return Err("Cannot move or rename a server while its process is still active. Please stop it first.".to_string());
        }

        let other_pids = state.process_manager.get_other_active_pids(op_key);
        let running_pid = crate::services::process_manager::find_game_server_pid_by_install_path(
            &old_path_str,
            if is_ase { "ASE" } else { "ASA" },
            None,
            if query_port > 0 { Some(query_port as u16) } else { None },
            if game_port > 0 { Some(game_port as u16) } else { None },
            Some(&other_pids),
        );
        if running_pid.is_some() {
            return Err(
                "A live server process is still running from this folder. Please stop it first."
                    .to_string(),
            );
        }

        let old_path = PathBuf::from(&old_path_str);
        match classify_path_relation(&old_path, &new_path) {
            PathMoveRelation::ExactSame => {
                return Err("The new path is the same as the current path.".to_string());
            }
            PathMoveRelation::OverlappingSubdir => {
                return Err(
                    "Cannot move a server folder inside itself or an overlapping parent directory."
                        .to_string(),
                );
            }
            _ => {}
        }

        // Prevent two managed servers from claiming the exact same folder path
        let target_cmp = normalize_path_for_compare(&new_path);
        {
            let db = state.db.lock().map_err(|e| format!("DB lock failed: {}", e))?;
            let conn = db.get_connection().map_err(|e| e.to_string())?;
            for tbl in ["servers", "ase_servers"] {
                if let Ok(mut stmt) = conn.prepare(&format!("SELECT id, install_path FROM {}", tbl)) {
                    if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))) {
                        for (other_id, other_path) in rows.flatten() {
                            let same_row = (tbl == "ase_servers") == is_ase && other_id == server_id;
                            if !same_row && normalize_path_for_compare(Path::new(&other_path)) == target_cmp {
                                return Err("Another managed server is already configured at that destination path.".to_string());
                            }
                        }
                    }
                }
            }
        }

        old_path
    };

    // 2. Stop OS directory/log watchers so ReadDirectoryChangesW doesn't lock the folder on Windows
    if !is_ase {
        state.file_watcher.stop_watching(server_id);
    }
    state.log_watcher.stop_watching(server_id);
    tokio::time::sleep(std::time::Duration::from_millis(120)).await;

    // 3. Execute move on blocking thread pool and restore/restart watchers cleanly
    let app_handle_bg = app_handle.clone();
    let old_path_bg = old_path.clone();
    let new_path_bg = new_path.clone();

    let handle = tokio::task::spawn_blocking(move || -> Result<(), String> {
        let emit_progress = |progress: f32, status_msg: &str| {
            let _ = app_handle_bg.emit(
                "server-move-progress",
                MoveProgressPayload {
                    server_id,
                    is_ase,
                    status: status_msg.to_string(),
                    progress,
                    is_complete: progress >= 100.0,
                    is_error: false,
                },
            );
        };

        let db_display_path = crate::services::server_installer::normalize_install_path_for_display(
            &new_path_bg.to_string_lossy(),
        );
        let commit_app = app_handle_bg.clone();

        let result = execute_folder_move_fs(&old_path_bg, &new_path_bg, &emit_progress, move || {
            let st = commit_app.state::<AppState>();
            let db = st
                .db
                .lock()
                .map_err(|e| format!("Failed to lock database: {}", e))?;
            let conn = db
                .get_connection()
                .map_err(|e| format!("Failed to get DB connection: {}", e))?;
            let table_name = if is_ase { "ase_servers" } else { "servers" };
            let updated = conn
                .execute(
                    &format!("UPDATE {} SET install_path = ?1 WHERE id = ?2", table_name),
                    rusqlite::params![db_display_path, server_id],
                )
                .map_err(|e| format!("Failed to update server path in database: {}", e))?;
            if updated == 0 {
                return Err("Server record no longer exists in database.".to_string());
            }
            Ok(())
        });

        if let Err(ref err) = result {
            let _ = app_handle_bg.emit(
                "server-move-progress",
                MoveProgressPayload {
                    server_id,
                    is_ase,
                    status: err.clone(),
                    progress: 0.0,
                    is_complete: true,
                    is_error: true,
                },
            );
        }

        result
    });

    match handle.await {
        Ok(Ok(())) => {
            if !is_ase && new_path.exists() {
                let _ = state.file_watcher.start_watching(server_id, new_path);
            }
            let _ = app_handle.emit(
                "server-config-synced",
                serde_json::json!({ "server_id": server_id }),
            );
            Ok(())
        }
        Ok(Err(e)) => {
            if !is_ase && old_path.exists() {
                let _ = state.file_watcher.start_watching(server_id, old_path);
            }
            Err(e)
        }
        Err(e) => {
            if !is_ase && old_path.exists() {
                let _ = state.file_watcher.start_watching(server_id, old_path);
            }
            Err(format!("Task failed: {}", e))
        }
    }
}

// ═══════════════════════════════════════════════════════════════
// Mod Cache Management & Diagnostics
// ═══════════════════════════════════════════════════════════════

/// Clear the CFCore mod cache directory for a server, forcing a clean re-download on next start.
#[tauri::command]
pub async fn clear_mod_cache(
    state: State<'_, AppState>,
    server_id: i64,
) -> Result<String, String> {
    let install_path: String = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT install_path FROM servers WHERE id = ?1",
            [server_id],
            |row| row.get(0),
        )
        .map_err(|e| format!("Server not found: {}", e))?
    };

    let mods_dir = PathBuf::from(&install_path)
        .join("ShooterGame")
        .join("Binaries")
        .join("Win64")
        .join("ShooterGame")
        .join("Mods");

    if mods_dir.exists() {
        let entry_count = std::fs::read_dir(&mods_dir)
            .map(|entries| entries.count())
            .unwrap_or(0);

        std::fs::remove_dir_all(&mods_dir)
            .map_err(|e| format!("Failed to clear mod cache: {}", e))?;

        println!("  🧹 Cleared mod cache for server {} ({} entries removed)", server_id, entry_count);
        Ok(format!("Cleared {} mod cache entries. Mods will be re-downloaded on next server start.", entry_count))
    } else {
        Ok("Mod cache directory does not exist — nothing to clear.".to_string())
    }
}

/// Run diagnostics on the mod loading setup for a server.
#[tauri::command]
pub async fn diagnose_mod_loading(
    state: State<'_, AppState>,
    server_id: i64,
) -> Result<serde_json::Value, String> {
    let (install_path, server_type): (String, String) = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT install_path, server_type FROM servers WHERE id = ?1",
            [server_id],
            |row| Ok((row.get(0)?, row.get::<_, String>(1).unwrap_or_else(|_| "ASA".to_string()))),
        )
        .map_err(|e| format!("Server not found: {}", e))?
    };

    // Get enabled mods
    let enabled_mods: Vec<String> = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        let mut stmt = conn.prepare(
            "SELECT mod_id FROM mods WHERE server_id = ?1 AND enabled = 1 ORDER BY load_order ASC"
        ).map_err(|e| e.to_string())?;
        let mut rows = stmt.query([server_id]).map_err(|e| e.to_string())?;
        let mut mods = Vec::new();
        while let Some(row) = rows.next().map_err(|e| e.to_string())? {
            if let Ok(mod_id) = row.get::<_, String>(0) {
                mods.push(mod_id);
            }
        }
        mods
    };

    let install_path_buf = PathBuf::from(&install_path);
    let mods_dir = install_path_buf
        .join("ShooterGame")
        .join("Binaries")
        .join("Win64")
        .join("ShooterGame")
        .join("Mods");

    let mut mod_diagnostics = Vec::new();

    for mod_id in &enabled_mods {
        let mod_path = mods_dir.join(mod_id);
        let exists = mod_path.exists();
        let mut has_pak = false;
        let mut total_size: u64 = 0;
        let mut file_count: usize = 0;

        if exists && mod_path.is_dir() {
            if let Ok(entries) = std::fs::read_dir(&mod_path) {
                for entry in entries.filter_map(|e| e.ok()) {
                    file_count += 1;
                    if let Ok(meta) = entry.metadata() {
                        total_size += meta.len();
                    }
                    if let Some(ext) = entry.path().extension() {
                        let ext_str = ext.to_string_lossy().to_lowercase();
                        if ext_str == "pak" || ext_str == "ucas" || ext_str == "utoc" || ext_str == "mod" || ext_str == "json" {
                            has_pak = true;
                        }
                    }
                }
            }
        }

        let status = if !exists {
            "missing"
        } else if !has_pak || total_size < 1024 {
            "corrupt"
        } else {
            "ok"
        };

        mod_diagnostics.push(serde_json::json!({
            "mod_id": mod_id,
            "status": status,
            "exists": exists,
            "has_pak": has_pak,
            "total_size_bytes": total_size,
            "file_count": file_count,
        }));
    }

    // Check for cf-core log
    let cf_core_log = install_path_buf
        .join("ShooterGame")
        .join("Binaries")
        .join("Win64")
        .join("cf-core.log");
    let cf_log_exists = cf_core_log.exists();
    let mut cf_log_errors = Vec::new();

    if cf_log_exists {
        if let Ok(content) = std::fs::read_to_string(&cf_core_log) {
            for line in content.lines() {
                let lower = line.to_lowercase();
                if lower.contains("error") || lower.contains("fail") || lower.contains("not all mods") {
                    cf_log_errors.push(line.to_string());
                }
            }
        }
    }

    // Check crossplay setting
    let is_crossplay = {
        let sub_dir = crate::platform::Platform::server_config_subdir(&install_path_buf, &server_type);
        let gus_path = install_path_buf
            .join("ShooterGame")
            .join("Saved")
            .join("Config")
            .join(sub_dir)
            .join("GameUserSettings.ini");
        if gus_path.exists() {
            std::fs::read_to_string(&gus_path)
                .map(|c| c.contains("ServerCrossplay=True") || c.contains("ServerCrossplay=true"))
                .unwrap_or(false)
        } else {
            false
        }
    };

    Ok(serde_json::json!({
        "server_id": server_id,
        "server_type": server_type,
        "enabled_mods_count": enabled_mods.len(),
        "mods_cache_dir": mods_dir.to_string_lossy(),
        "mods_cache_exists": mods_dir.exists(),
        "is_crossplay": is_crossplay,
        "cf_core_log_exists": cf_log_exists,
        "cf_core_log_errors": cf_log_errors,
        "mods": mod_diagnostics,
    }))
}

/// Start multiple servers sequentially with a configurable delay between each process launch
#[tauri::command]
pub async fn start_servers_staggered(
    app: tauri::AppHandle,
    server_ids: Vec<i64>,
    delay_seconds: Option<u64>,
) -> Result<(), String> {
    let delay = delay_seconds.unwrap_or(15).clamp(1, 300);
    println!("🚀 Launching {} servers with {}s staggered delay", server_ids.len(), delay);
    tokio::spawn(async move {
        for id in server_ids {
            let _ = crate::commands::server::start_server(app.clone(), id, false).await;
            tokio::time::sleep(std::time::Duration::from_secs(delay)).await;
        }
    });
    Ok(())
}

#[tauri::command]
pub async fn set_auto_update(server_id: i64, enabled: bool, state: State<'_, AppState>) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    let val = if enabled { 1 } else { 0 };
    conn.execute("UPDATE servers SET auto_update = ?1 WHERE id = ?2", [val, server_id])
        .map_err(|e| e.to_string())?;
    println!("⚙️ Updated server {} auto_update setting to {}", server_id, enabled);
    Ok(())
}

#[tauri::command]
pub async fn set_update_on_start(server_id: i64, enabled: bool, state: State<'_, AppState>) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    let val = if enabled { 1 } else { 0 };
    conn.execute("UPDATE servers SET update_on_start = ?1 WHERE id = ?2", [val, server_id])
        .map_err(|e| e.to_string())?;
    println!("⚙️ Updated server {} update_on_start setting to {}", server_id, enabled);
    Ok(())
}

#[tauri::command]
pub async fn get_server_update_settings(server_id: i64, state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    let (auto_update, update_on_start): (bool, bool) = conn.query_row(
        "SELECT COALESCE(auto_update, 0) != 0, COALESCE(update_on_start, 0) != 0 FROM servers WHERE id = ?1",
        [server_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    ).unwrap_or((false, false));
    Ok(serde_json::json!({
        "auto_update": auto_update,
        "update_on_start": update_on_start
    }))
}

#[tauri::command]
pub async fn get_all_servers_update_settings(state: State<'_, AppState>) -> Result<std::collections::HashMap<i64, serde_json::Value>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare("SELECT id, COALESCE(auto_update, 0) != 0, COALESCE(update_on_start, 0) != 0 FROM servers")
        .map_err(|e| e.to_string())?;
    
    let mut map = std::collections::HashMap::new();
    let rows = stmt.query_map([], |row| {
        let id: i64 = row.get(0)?;
        let auto_update: bool = row.get(1)?;
        let update_on_start: bool = row.get(2)?;
        Ok((id, auto_update, update_on_start))
    }).map_err(|e| e.to_string())?;

    for row in rows.flatten() {
        let (id, auto_update, update_on_start) = row;
        map.insert(id, serde_json::json!({
            "auto_update": auto_update,
            "update_on_start": update_on_start
        }));
    }

    Ok(map)
}

// ═══════════════════════════════════════════════════════════════
// CRASH DOCTOR & ONE-CLICK MAP RECOVERY SUITE
// ═══════════════════════════════════════════════════════════════

#[derive(serde::Serialize, serde::Deserialize, Debug, Clone)]
pub struct ServerRepairOptions {
    pub quarantine_proxy_dlls: bool,
    pub clear_mod_cache: bool,
    pub validate_steam_files: bool,
    pub wipe_wild_dinos: bool,
    pub launch_no_mods: bool,
    pub launch_after_repair: bool,
}

impl Default for ServerRepairOptions {
    fn default() -> Self {
        Self {
            quarantine_proxy_dlls: true,
            clear_mod_cache: true,
            validate_steam_files: false,
            wipe_wild_dinos: true,
            launch_no_mods: false,
            launch_after_repair: true,
        }
    }
}

/// Comprehensive automated diagnosis of server crashes, log errors, proxy DLLs, and mod cache issues.
#[tauri::command]
pub async fn diagnose_server_crash(
    state: State<'_, AppState>,
    server_id: i64,
) -> Result<serde_json::Value, String> {
    println!("🩺 Crash Doctor: Diagnosing server {}...", server_id);

    let (server_name, install_path, map_name, server_type, status_str, game_port, query_port, rcon_port): (
        String, String, String, String, String, u16, u16, u16
    ) = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT name, install_path, map_name, server_type, status, game_port, query_port, rcon_port FROM servers WHERE id = ?1",
            [server_id],
            |row| Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get::<_, String>(3).unwrap_or_else(|_| "ASA".to_string()),
                row.get::<_, String>(4).unwrap_or_else(|_| "stopped".to_string()),
                row.get(5)?,
                row.get(6)?,
                row.get(7)?,
            )),
        )
        .map_err(|e| format!("Server not found: {}", e))?
    };

    let install_path_buf = PathBuf::from(&install_path);
    let win64_dir = install_path_buf.join("ShooterGame").join("Binaries").join("Win64");
    let log_file_path = install_path_buf.join("ShooterGame").join("Saved").join("Logs").join("ShooterGame.log");
    let cf_core_log = win64_dir.join("cf-core.log");

    // 1. Inspect Proxy DLLs (AsaApi / ArkApi)
    let (active_proxy_dlls, quarantined_proxy_dlls) = state.plugin_manager.get_proxy_dlls_info(server_id);
    let pdb_missing = !win64_dir.join("ArkAscendedServer.pdb").exists();

    // 2. Inspect Mod Cache
    let mods_dir = win64_dir.join("ShooterGame").join("Mods");
    let mut mod_cache_size_bytes: u64 = 0;
    let mut mod_cache_folder_count: usize = 0;
    if mods_dir.exists() {
        if let Ok(entries) = std::fs::read_dir(&mods_dir) {
            for entry in entries.filter_map(|e| e.ok()) {
                if entry.path().is_dir() {
                    mod_cache_folder_count += 1;
                }
                if let Ok(meta) = entry.metadata() {
                    mod_cache_size_bytes += meta.len();
                }
            }
        }
    }

    // 3. Inspect Save Files (.ark, SavedArks)
    let saved_arks_dir = install_path_buf.join("ShooterGame").join("Saved").join("SavedArks");
    let mut save_file_count = 0;
    let mut total_save_size_bytes: u64 = 0;
    let mut primary_save_exists = false;
    let normalized_map = crate::services::config_generator::normalize_map_name(&map_name);

    if saved_arks_dir.exists() {
        if let Ok(entries) = std::fs::read_dir(&saved_arks_dir) {
            for entry in entries.filter_map(|e| e.ok()) {
                let path = entry.path();
                if path.is_file() {
                    save_file_count += 1;
                    if let Ok(meta) = path.metadata() {
                        total_save_size_bytes += meta.len();
                    }
                    let file_name = path.file_name().unwrap_or_default().to_string_lossy();
                    if file_name.starts_with(&normalized_map) && file_name.ends_with(".ark") {
                        primary_save_exists = true;
                    }
                }
            }
        }
    }

    // Also check for subfolder save structure (e.g. SavedArks/TheIsland_WP/TheIsland_WP.ark)
    let subfolder_save = saved_arks_dir.join(&normalized_map);
    if subfolder_save.exists() && subfolder_save.is_dir() {
        if let Ok(entries) = std::fs::read_dir(&subfolder_save) {
            for entry in entries.filter_map(|e| e.ok()) {
                let path = entry.path();
                if path.is_file() {
                    save_file_count += 1;
                    if let Ok(meta) = path.metadata() {
                        total_save_size_bytes += meta.len();
                    }
                    let file_name = path.file_name().unwrap_or_default().to_string_lossy();
                    if file_name.ends_with(".ark") {
                        primary_save_exists = true;
                    }
                }
            }
        }
    }

    // 4. Read last 150 lines from ShooterGame.log
    let mut log_tail = Vec::new();
    let mut fatal_error_lines = Vec::new();

    if log_file_path.exists() {
        if let Ok(file) = std::fs::File::open(&log_file_path) {
            use std::io::{BufRead, BufReader, Seek, SeekFrom};
            let mut reader = BufReader::new(file);
            let meta = std::fs::metadata(&log_file_path);
            if let Ok(m) = meta {
                let size = m.len() as i64;
                let seek_pos = std::cmp::max(0, size - 200_000); // 200KB tail
                let _ = reader.seek(SeekFrom::Start(seek_pos as u64));
                if seek_pos > 0 {
                    let mut skip = String::new();
                    let _ = reader.read_line(&mut skip);
                }
            }
            let lines: Vec<String> = reader.lines().filter_map(|l| l.ok()).collect();
            let start_idx = if lines.len() > 150 { lines.len() - 150 } else { 0 };
            for line in &lines[start_idx..] {
                let trimmed = line.trim().to_string();
                if !trimmed.is_empty() {
                    log_tail.push(trimmed.clone());
                    let lower = trimmed.to_lowercase();
                    if lower.contains("fatal error")
                        || lower.contains("assertion failed")
                        || lower.contains("exception_access_violation")
                        || lower.contains("lowlevelfatalerror")
                        || lower.contains("crash")
                        || lower.contains("could not find file")
                        || lower.contains("corrupt")
                        || lower.contains("bad name index")
                    {
                        fatal_error_lines.push(trimmed);
                    }
                }
            }
        }
    }

    // 5. Read CFCore log
    let mut cf_errors = Vec::new();
    if cf_core_log.exists() {
        if let Ok(content) = std::fs::read_to_string(&cf_core_log) {
            for line in content.lines() {
                let lower = line.to_lowercase();
                if lower.contains("error") || lower.contains("failed") || lower.contains("exception") {
                    cf_errors.push(line.trim().to_string());
                }
            }
        }
    }

    // 6. Check Port Conflicts
    let port_conflicts = crate::services::network::is_port_in_use(game_port)
        || crate::services::network::is_port_in_use(query_port)
        || (rcon_port > 0 && crate::services::network::is_port_in_use(rcon_port));

    // 7. Determine Primary Root Cause & Issues
    let mut issues = Vec::new();
    let mut primary_cause = "Unknown / Process Crash".to_string();
    let mut recommended_action = "Run 1-Click Auto-Fix to quarantine outdated hooks, clear cache, and launch safely.".to_string();

    // Check Issue: Unavailable / Rogue CurseForge Mod (e.g. Mongoland 960144)
    let has_unavailable_mod = log_tail.iter().any(|l| {
        let low = l.to_lowercase();
        low.contains("unavailable mod") || low.contains("mongoland") || low.contains("960144")
    }) || cf_errors.iter().any(|l| {
        let low = l.to_lowercase();
        low.contains("unavailable mod") || low.contains("mongoland") || low.contains("960144")
    });

    if has_unavailable_mod {
        issues.push(serde_json::json!({
            "id": "unavailable_mod_crash",
            "severity": "critical",
            "title": "Unavailable / Rogue CurseForge Mod (Mongoland 960144)",
            "description": "LogCFCore detected an unavailable mod ID (960144 - Mongoland) that crashes the server on boot. Astraeos is an official expansion map and does not require this mod.",
            "fix": "Run 1-Click Recovery to purge rogue mod 960144 from database, launch arguments, and server files."
        }));
        primary_cause = "Unavailable CurseForge Mod (Mongoland 960144)".to_string();
        recommended_action = "Run 1-Click Recovery to purge rogue mod 960144 and launch Astraeos cleanly.".to_string();
    }

    // Check Issue: Multiple Conflicting Map Mods Active
    let active_mods_for_diag: Vec<(String, String)> = {
        if let Ok(db) = state.db.lock() {
            if let Ok(conn) = db.get_connection() {
                if let Ok(mut stmt) = conn.prepare("SELECT mod_id, name FROM mods WHERE server_id = ?1 AND enabled = 1") {
                    stmt.query_map([server_id], |r| Ok((r.get(0)?, r.get(1)?)))
                        .map(|mapped| mapped.filter_map(Result::ok).collect())
                        .unwrap_or_default()
                } else {
                    Vec::new()
                }
            } else {
                Vec::new()
            }
        } else {
            Vec::new()
        }
    };

    let known_map_mods_ref = [
        ("893657", "Svartalfheim (Free)"),
        ("928623", "Svartalfheim"),
        ("962796", "Svartalfheim (Premium)"),
        ("945244", "Forglar (Free)"),
        ("952876", "Forglar (Premium)"),
        ("965379", "Amissa"),
        ("940428", "Amissa"),
        ("939532", "Insaluna"),
        ("935639", "Insaluna"),
        ("935048", "Temptress Lagoon"),
        ("932906", "Reverence"),
        ("1376189", "Bjarnheim"),
        ("1465909", "Scorched Earth Reborn"),
        ("1460513", "The Island Reforged"),
        ("949666", "ClubARK"),
        ("1016843", "Althemia"),
        ("944358", "Vanna"),
        ("965905", "TaeniaStella"),
    ];

    let mut enabled_map_mods = Vec::new();
    for (mid, _mname) in &active_mods_for_diag {
        if let Some((_, label)) = known_map_mods_ref.iter().find(|(id, _)| *id == mid.as_str()) {
            enabled_map_mods.push(format!("{} (ID: {})", label, mid));
        }
    }

    if enabled_map_mods.len() > 1 {
        issues.push(serde_json::json!({
            "id": "conflicting_map_mods",
            "severity": "critical",
            "title": "Multiple Custom Map Mods Active Simultaneously",
            "description": format!(
                "Found {} custom map mods simultaneously enabled: {}. In ARK: Survival Ascended, loading multiple map mods concurrently causes an instant fatal crash during level streaming.",
                enabled_map_mods.len(),
                enabled_map_mods.join(", ")
            ),
            "fix": "Disable conflicting map mods in the Mods tab so only one matching your selected map is enabled."
        }));
        primary_cause = "Conflicting Custom Map Mods".to_string();
        recommended_action = "Disable extraneous map mods in the Mods tab, keeping only the one corresponding to your server map.".to_string();
    }

    // Check Issue: Active Proxy DLLs after update (Highest probability of immediate window disappearing crash!)
    if server_type == "ASA" && !active_proxy_dlls.is_empty() {
        issues.push(serde_json::json!({
            "id": "outdated_proxy_dlls",
            "severity": "critical",
            "title": "Incompatible Proxy DLLs Active (AsaApi / version.dll)",
            "description": format!(
                "Active proxy DLLs ({}) hook into memory offsets that change with every game update. Windows automatically injects these on launch, causing ArkAscendedServer.exe to crash immediately in < 1s.",
                active_proxy_dlls.join(", ")
            ),
            "fix": "Quarantine proxy DLLs by renaming to .disabled until an updated AsaApi release is installed."
        }));
        primary_cause = "Incompatible Proxy DLL Hook (AsaApi / version.dll)".to_string();
        recommended_action = "Quarantine active proxy DLLs (.disabled) and start server cleanly.".to_string();
    }

    // Check Issue: Stale Mod Cache
    if mod_cache_folder_count > 0 {
        issues.push(serde_json::json!({
            "id": "stale_mod_cache",
            "severity": if !active_proxy_dlls.is_empty() { "warning" } else { "high" },
            "title": "Cached Mod Binaries Present",
            "description": format!(
                "Found {} cached mod directories ({} MB). Mods compiled for previous engine builds crash when loaded into updated game executables.",
                mod_cache_folder_count,
                mod_cache_size_bytes / (1024 * 1024)
            ),
            "fix": "Clear CFCore mod cache to force a fresh, clean download of verified mods."
        }));
        if primary_cause == "Unknown / Process Crash" {
            primary_cause = "Corrupted or Outdated CFCore Mod Cache".to_string();
        }
    }

    // Check Issue: Fatal Errors in log
    let has_sqlite_corrupt = log_tail.iter().any(|l| {
        let low = l.to_lowercase();
        low.contains("loadoperationsql") || low.contains("sql database is corrupt") || (low.contains("database") && low.contains("corrupt"))
    });
    let has_assertion_error = fatal_error_lines.iter().any(|l| l.to_lowercase().contains("assertion failed"));
    let has_access_violation = fatal_error_lines.iter().any(|l| l.to_lowercase().contains("exception_access_violation"));
    let has_corrupt_save = fatal_error_lines.iter().any(|l| l.to_lowercase().contains("corrupt") || l.to_lowercase().contains("bad name index"));

    if has_sqlite_corrupt {
        issues.push(serde_json::json!({
            "id": "corrupt_sqlite_save",
            "severity": "critical",
            "title": "Corrupted SQLite World Database (FAtlasSaveManager)",
            "description": "Unreal Engine detected a corrupted SQLite world database (FAtlasSaveManager::LoadOperationSql). The server manager automatically restores the latest healthy backup on startup.",
            "fix": "Start the server to trigger automated SQLite database auto-healing, or restore an earlier backup."
        }));
        primary_cause = "Corrupted SQLite World Database".to_string();
        recommended_action = "Start the server — Auto-Heal will automatically detect the corruption, archive the damaged file, and restore the latest verified healthy backup.".to_string();
    } else if has_corrupt_save {
        issues.push(serde_json::json!({
            "id": "corrupt_save_actor",
            "severity": "critical",
            "title": "World Save Actor Incompatibility",
            "description": "Log indicates corrupted actors or bad name index during world load. Wiping wild dinos with -ForceRespawnDinos clears invalid spawn actors and restores map loading.",
            "fix": "Launch with -ForceRespawnDinos or restore an earlier clean backup."
        }));
        primary_cause = "Save File Actor Desync / Invalid Dino Spawns".to_string();
        recommended_action = "Launch server with wild dinosaur wipe (-ForceRespawnDinos) to purge corrupt actors.".to_string();
    } else if has_assertion_error {
        issues.push(serde_json::json!({
            "id": "engine_assertion_failure",
            "severity": "high",
            "title": "Unreal Engine Assertion Failed",
            "description": "Engine assertion failed during map or actor initialization. Usually caused by outdated mod assets or missing validated game files.",
            "fix": "Run SteamCMD file validation and launch with fresh mod cache."
        }));
    } else if has_access_violation && active_proxy_dlls.is_empty() {
        issues.push(serde_json::json!({
            "id": "access_violation",
            "severity": "high",
            "title": "Access Violation (0xC0000005)",
            "description": "Memory access violation detected. Verify system RAM, run SteamCMD validation, and launch with -ForceRespawnDinos.",
            "fix": "Perform SteamCMD file validation and start in Safe Recovery Mode."
        }));
    }

    if port_conflicts {
        issues.push(serde_json::json!({
            "id": "port_conflict",
            "severity": "high",
            "title": "Network Ports In Use",
            "description": format!("Game Port {}, Query Port {}, or RCON Port {} is already occupied by another running server or socket in TIME_WAIT.", game_port, query_port, rcon_port),
            "fix": "Stop conflicting processes or allow socket cooldown before restarting."
        }));
    }

    // Check Issue: Missing UE4 Plugin Modules (e.g. RuntimeMeshComponent) in ShooterGame.uproject or Plugins dir
    let uproject_path = install_path_buf.join("ShooterGame").join("ShooterGame.uproject");
    let mut has_broken_rmc_plugin = false;
    if uproject_path.exists() {
        if let Ok(content) = std::fs::read_to_string(&uproject_path) {
            if let Ok(json) = serde_json::from_str::<serde_json::Value>(&content) {
                if let Some(plugins) = json.get("Plugins").and_then(|p| p.as_array()) {
                    for plugin in plugins {
                        if let Some(name) = plugin.get("Name").and_then(|n| n.as_str()) {
                            let enabled = plugin.get("Enabled").and_then(|e| e.as_bool()).unwrap_or(false);
                            if enabled && name.eq_ignore_ascii_case("RuntimeMeshComponent") {
                                has_broken_rmc_plugin = true;
                                break;
                            }
                        }
                    }
                }
            }
        }
    }
    let rmc_folder = install_path_buf.join("ShooterGame").join("Plugins").join("RuntimeMeshComponent");
    let engine_rmc_folder = install_path_buf.join("Engine").join("Plugins").join("RuntimeMeshComponent");
    if rmc_folder.exists() || engine_rmc_folder.exists() {
        has_broken_rmc_plugin = true;
    }

    if has_broken_rmc_plugin {
        issues.push(serde_json::json!({
            "id": "missing_rmc_plugin",
            "severity": "critical",
            "title": "Missing Engine Plugin: RuntimeMeshComponent",
            "description": "ShooterGame.uproject has 'RuntimeMeshComponent' enabled or uncompiled plugin folders exist. On dedicated servers, this displays a modal Windows popup error and freezes server boot.",
            "fix": "Disable RuntimeMeshComponent in ShooterGame.uproject and quarantine orphan plugin folder."
        }));
        if primary_cause == "Unknown / Process Crash" {
            primary_cause = "Missing UE4 Plugin Module (RuntimeMeshComponent)".to_string();
            recommended_action = "Run 1-Click Auto-Fix to disable RuntimeMeshComponent in ShooterGame.uproject and heal server startup.".to_string();
        }
    }

    let report = serde_json::json!({
        "server_id": server_id,
        "server_name": server_name,
        "map_name": map_name,
        "normalized_map": normalized_map,
        "server_type": server_type,
        "server_status": status_str,
        "primary_cause": primary_cause,
        "recommended_action": recommended_action,
        "active_proxy_dlls": active_proxy_dlls,
        "quarantined_proxy_dlls": quarantined_proxy_dlls,
        "pdb_missing": pdb_missing,
        "mod_cache_folder_count": mod_cache_folder_count,
        "mod_cache_size_bytes": mod_cache_size_bytes,
        "save_file_count": save_file_count,
        "total_save_size_bytes": total_save_size_bytes,
        "primary_save_exists": primary_save_exists,
        "log_tail": log_tail,
        "fatal_error_lines": fatal_error_lines,
        "cf_errors": cf_errors,
        "port_conflicts": port_conflicts,
        "issues": issues,
    });

    Ok(report)
}

/// Execute 1-Click Server Recovery & Map Fix
#[tauri::command]
pub async fn repair_and_recover_server(
    app_handle: tauri::AppHandle,
    state: State<'_, AppState>,
    server_id: i64,
    options: Option<ServerRepairOptions>,
) -> Result<String, String> {
    let opts = options.unwrap_or_default();
    println!("🛠️ Repair & Recover: Starting recovery pipeline for server {} (Options: {:?})", server_id, opts);

    let (install_path, server_type, map_name): (String, String, String) = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT install_path, server_type, map_name FROM servers WHERE id = ?1",
            [server_id],
            |row| Ok((
                row.get(0)?,
                row.get::<_, String>(1).unwrap_or_else(|_| "ASA".to_string()),
                row.get(2)?,
            )),
        )
        .map_err(|e| format!("Server not found: {}", e))?
    };

    let install_path_buf = PathBuf::from(&install_path);
    let win64_dir = install_path_buf.join("ShooterGame").join("Binaries").join("Win64");

    let emit_log = |msg: &str| {
        let _ = app_handle.emit(
            "server_log",
            crate::services::process_manager::ServerLogEvent {
                server_id,
                line: format!("[Crash Doctor] {}", msg),
                is_stderr: false,
            },
        );
        println!("  [Crash Doctor] {}", msg);
    };

    emit_log("Initiating server recovery pipeline...");

    // Step 1: Ensure server process is fully halted
    if state.process_manager.is_running(server_id) {
        emit_log("Stopping running server process...");
        let _ = state.process_manager.stop_server_with_reason(server_id, crate::services::process_manager::StopReason::UserAction);
        tokio::time::sleep(tokio::time::Duration::from_secs(2)).await;
    }
    state.process_manager.force_cleanup_server_entry(server_id);

    // Step 2: Quarantine Proxy DLLs
    if opts.quarantine_proxy_dlls && server_type == "ASA" {
        emit_log("Quarantining incompatible proxy DLLs (version.dll, dxgi.dll, winhttp.dll, psapi.dll)...");
        match state.plugin_manager.quarantine_proxy_dlls(server_id) {
            Ok(quarantined) if !quarantined.is_empty() => {
                emit_log(&format!("Quarantined {} proxy DLLs -> .disabled", quarantined.len()));
            }
            Ok(_) => {
                emit_log("No active proxy DLLs needed quarantining.");
            }
            Err(e) => {
                emit_log(&format!("Notice on proxy DLL quarantine: {}", e));
            }
        }
    }

    // Step 3: Clear CFCore Mod Cache
    if opts.clear_mod_cache {
        emit_log("Purging CFCore mod cache and temporary shader/mod compile folders...");
        let mods_dir = win64_dir.join("ShooterGame").join("Mods");
        if mods_dir.exists() {
            let _ = std::fs::remove_dir_all(&mods_dir);
            emit_log("Purged ShooterGame/Binaries/Win64/ShooterGame/Mods cache.");
        }
        let temp_folder = win64_dir.join("ShooterGame").join(".temp");
        if temp_folder.exists() {
            let _ = std::fs::remove_dir_all(&temp_folder);
        }
        let alt_temp = install_path_buf.join("ShooterGame").join("Mods").join(".temp");
        if alt_temp.exists() {
            let _ = std::fs::remove_dir_all(&alt_temp);
        }
    }

    // Step 3b: Clean up rogue non-ASA mods (Mongoland 960144) from DB, arguments, and disk
    {
        emit_log("Sanitizing rogue/unavailable mod registrations (960144, 982315, 980421)...");
        if let Ok(db) = state.db.lock() {
            if let Ok(conn) = db.get_connection() {
                let _ = conn.execute(
                    "DELETE FROM mods WHERE server_id = ?1 AND (mod_id IN ('960144', '982315', '980421') OR LOWER(name) LIKE '%mongoland%')",
                    [server_id],
                );
                if let Ok(mut stmt) = conn.prepare("SELECT custom_args FROM servers WHERE id = ?1") {
                    if let Ok(custom_args) = stmt.query_row([server_id], |r| r.get::<_, Option<String>>(0)) {
                        if let Some(cargs) = custom_args {
                            let cleaned_args = cargs
                                .replace("-MapModID=960144", "")
                                .replace("-MapModID=982315", "")
                                .replace("-MapModID=980421", "")
                                .replace("960144", "")
                                .replace("982315", "")
                                .replace("980421", "");
                            let _ = conn.execute("UPDATE servers SET custom_args = ?1 WHERE id = ?2", rusqlite::params![cleaned_args.trim(), server_id]);
                        }
                    }
                }
            }
        }
        for rogue_id in &["960144", "982315", "980421"] {
            let p1 = win64_dir.join("ShooterGame").join("Mods").join(rogue_id);
            if p1.exists() { let _ = std::fs::remove_dir_all(&p1); }
            let p2 = install_path_buf.join("ShooterGame").join("Content").join("Mods").join(rogue_id);
            if p2.exists() { let _ = std::fs::remove_dir_all(&p2); }
        }
    }

    // Step 3c: Sanitize conflicting map mods in DB
    {
        if let Ok(db) = state.db.lock() {
            if let Ok(conn) = db.get_connection() {
                let is_the_island = map_name.eq_ignore_ascii_case("TheIsland_WP") || map_name.eq_ignore_ascii_case("TheIsland");
                let is_scorched = map_name.eq_ignore_ascii_case("ScorchedEarth_WP") || map_name.eq_ignore_ascii_case("ScorchedEarth");
                let is_official = crate::services::config_generator::is_official_map(&map_name);

                let standalone_map_mods = [
                    "893657", "928623", "962796", "945244", "952876", "965379", "940428",
                    "939532", "935639", "935048", "932906", "1376189", "949666", "1016843", "944358", "965905"
                ];

                if is_official {
                    for mod_id in &standalone_map_mods {
                        let _ = conn.execute(
                            "UPDATE mods SET enabled = 0 WHERE server_id = ?1 AND mod_id = ?2",
                            rusqlite::params![server_id, mod_id],
                        );
                    }
                    if !is_the_island {
                        let _ = conn.execute("UPDATE mods SET enabled = 0 WHERE server_id = ?1 AND mod_id = '1460513'", [server_id]);
                    }
                    if !is_scorched {
                        let _ = conn.execute("UPDATE mods SET enabled = 0 WHERE server_id = ?1 AND mod_id = '1465909'", [server_id]);
                    }
                    emit_log("Sanitized conflicting standalone map mods for official map in database.");
                }
            }
        }
    }

    // Step 4: Validate SteamCMD files if requested
    if opts.validate_steam_files {
        emit_log("Running SteamCMD full file verification (validate)...");
        let installer = crate::services::server_installer::ServerInstaller::new(app_handle.clone(), install_path.clone());
        if let Err(e) = installer.update_server(&install_path_buf, &server_type).await {
            emit_log(&format!("SteamCMD validation returned: {}", e));
        } else {
            emit_log("SteamCMD file validation completed successfully.");
        }
    }

    // Step 5: Sanitize GameUserSettings.ini / Game.ini legacy keys
    let sub_dir = crate::platform::Platform::server_config_subdir(&install_path_buf, &server_type);
    let gus_path = install_path_buf.join("ShooterGame").join("Saved").join("Config").join(sub_dir).join("GameUserSettings.ini");
    if gus_path.exists() {
        if let Ok(content) = std::fs::read_to_string(&gus_path) {
            let mut cleaned = content.clone();
            let mut modded = false;
            if cleaned.contains("ActiveModMap") {
                cleaned = crate::services::ini_parser::IniParser::remove_key(&cleaned, "ServerSettings", "ActiveModMap");
                modded = true;
            }
            if cleaned.contains("ActiveMapMods") {
                cleaned = crate::services::ini_parser::IniParser::remove_key(&cleaned, "ServerSettings", "ActiveMapMods");
                modded = true;
            }
            if let Some(active_mods_val) = crate::services::ini_parser::IniParser::get_value(&cleaned, "ServerSettings", "ActiveMods") {
                if active_mods_val.contains("960144") || active_mods_val.contains("982315") || active_mods_val.contains("980421") {
                    let cleaned_mods: Vec<&str> = active_mods_val
                        .split(',')
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty() && *s != "960144" && *s != "982315" && *s != "980421")
                        .collect();
                    cleaned = crate::services::ini_parser::IniParser::update_key(&cleaned, "ServerSettings", "ActiveMods", &cleaned_mods.join(","));
                    modded = true;
                }
            }
            if modded {
                let _ = std::fs::write(&gus_path, cleaned);
                emit_log("Sanitized corrupted ActiveMapMod/ActiveMods keys from GameUserSettings.ini.");
            }
        }
    }

    // Step 5b: Sanitize ShooterGame.uproject and quarantine uncompiled UE4 plugins (e.g. RuntimeMeshComponent)
    emit_log("Inspecting ShooterGame.uproject and scanning for uncompiled engine plugins...");
    if crate::services::process_manager::sanitize_ase_project_plugins(&install_path_buf) {
        emit_log("Successfully disabled missing plugin modules (RuntimeMeshComponent) in ShooterGame.uproject.");
    }

    emit_log("✅ Server environment healed and ready.");

    // Step 6: Launch map after repair if requested
    if opts.launch_after_repair {
        if opts.wipe_wild_dinos {
            emit_log(&format!("Launching map '{}' with wild dino wipe (-ForceRespawnDinos) to purge corrupted actor references...", map_name));
            tokio::time::sleep(tokio::time::Duration::from_millis(500)).await;
            if opts.launch_no_mods {
                crate::commands::server::start_server_no_mods(app_handle.clone(), state.clone(), server_id).await?;
            } else {
                crate::commands::server::restart_server(state.clone(), server_id, Some(true)).await?;
            }
        } else if opts.launch_no_mods {
            emit_log("Launching server in Clean Safe Mode (No Mods)...");
            crate::commands::server::start_server_no_mods(app_handle.clone(), state.clone(), server_id).await?;
        } else {
            emit_log("Launching server with healed files and fresh mod cache...");
            crate::commands::server::start_server(app_handle.clone(), server_id, false).await?;
        }
    }

    Ok("Server recovery pipeline completed successfully.".to_string())
}

#[tauri::command]
pub async fn get_official_maps(
    state: State<'_, AppState>,
) -> Result<Vec<crate::services::official_maps::OfficialMapRecord>, String> {
    let db = state
        .db
        .lock()
        .map_err(|e| format!("Failed to lock database: {}", e))?;
    Ok(crate::services::official_maps::refresh_dynamic_cache_from_db(&db))
}

#[tauri::command]
pub async fn sync_official_maps(
    app_handle: tauri::AppHandle,
    force: Option<bool>,
) -> Result<crate::services::official_maps::OfficialMapSyncResult, String> {
    crate::services::official_maps::sync_official_maps_internal(&app_handle, force.unwrap_or(true)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    struct TempDirGuard(PathBuf);
    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn make_temp_root(suffix: &str) -> TempDirGuard {
        let path = std::env::temp_dir().join(format!(
            "ark_asm_move_test_{}_{}_{}",
            suffix,
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(&path).expect("create temp test dir");
        TempDirGuard(path)
    }

    #[test]
    fn test_validate_server_folder_name() {
        assert!(validate_server_folder_name("TheIsland").is_ok());
        assert!(validate_server_folder_name("server_1-pve").is_ok());
        assert!(validate_server_folder_name("").is_err());
        assert!(validate_server_folder_name("..").is_err());
        assert!(validate_server_folder_name("server1.").is_err());
        assert!(validate_server_folder_name("bad:name").is_err());
        assert!(validate_server_folder_name("CON").is_err());
        assert!(validate_server_folder_name("nul.txt").is_err());
    }

    #[test]
    fn test_classify_path_relation_cases() {
        assert_eq!(
            classify_path_relation(Path::new(r"E:\Servers\server1"), Path::new(r"E:\Servers\server1")),
            PathMoveRelation::ExactSame
        );
        if cfg!(target_os = "windows") {
            assert_eq!(
                classify_path_relation(Path::new(r"E:\Servers\server1"), Path::new(r"E:\Servers\Server1")),
                PathMoveRelation::CaseOnlyRename
            );
            assert_eq!(
                classify_path_relation(Path::new(r"E:\Servers\server1"), Path::new(r"D:\Servers\server1")),
                PathMoveRelation::CrossVolume
            );
        }
        assert_eq!(
            classify_path_relation(Path::new(r"E:\Servers\server1"), Path::new(r"E:\Servers\server1\sub")),
            PathMoveRelation::OverlappingSubdir
        );
        assert_eq!(
            classify_path_relation(Path::new(r"E:\Servers\server1"), Path::new(r"E:\Servers\TheIsland")),
            PathMoveRelation::SameVolume
        );
    }

    #[test]
    fn test_execute_folder_move_preserves_files_across_rename_and_case_rename() {
        let root = make_temp_root("rename");
        let old_dir = root.0.join("server1");
        std::fs::create_dir_all(old_dir.join("ShooterGame/Saved")).unwrap();
        std::fs::write(old_dir.join("ShooterGame/Saved/world.ark"), b"save-bytes").unwrap();

        let renamed_dir = root.0.join("the_island");
        let committed = Cell::new(false);
        execute_folder_move_fs(
            &old_dir,
            &renamed_dir,
            &|_, _| {},
            || {
                committed.set(true);
                Ok(())
            },
        )
        .expect("in-place rename should succeed");
        assert!(committed.get());
        assert!(!old_dir.exists());
        assert_eq!(
            std::fs::read(renamed_dir.join("ShooterGame/Saved/world.ark")).unwrap(),
            b"save-bytes"
        );

        // Now verify case-only rename on Windows does not wipe files!
        let case_dir = root.0.join("The_Island");
        execute_folder_move_fs(
            &renamed_dir,
            &case_dir,
            &|_, _| {},
            || Ok(()),
        )
        .expect("case-only rename should succeed cleanly without data loss");
        assert_eq!(
            std::fs::read(case_dir.join("ShooterGame/Saved/world.ark")).unwrap(),
            b"save-bytes"
        );
    }

    #[test]
    fn test_execute_folder_move_rejects_populated_target_and_subdir() {
        let root = make_temp_root("conflicts");
        let src_dir = root.0.join("server1");
        let populated_dst = root.0.join("existing_server");
        std::fs::create_dir_all(&src_dir).unwrap();
        std::fs::create_dir_all(&populated_dst).unwrap();
        std::fs::write(src_dir.join("a.txt"), b"src").unwrap();
        std::fs::write(populated_dst.join("b.txt"), b"other").unwrap();

        let err_populated = execute_folder_move_fs(&src_dir, &populated_dst, &|_, _| {}, || Ok(()))
            .expect_err("must reject populated non-empty destination");
        assert!(err_populated.contains("not empty"));
        assert!(src_dir.join("a.txt").exists());
        assert!(populated_dst.join("b.txt").exists());

        let sub_dst = src_dir.join("nested");
        let err_sub = execute_folder_move_fs(&src_dir, &sub_dst, &|_, _| {}, || Ok(()))
            .expect_err("must reject moving folder inside itself");
        assert!(err_sub.contains("inside"));
    }

    #[test]
    fn test_execute_folder_move_handles_empty_directory() {
        let root = make_temp_root("empty");
        let src_dir = root.0.join("empty_src");
        let dst_dir = root.0.join("empty_dst");
        std::fs::create_dir_all(src_dir.join("EmptySub")).unwrap();

        execute_folder_move_fs(&src_dir, &dst_dir, &|_, _| {}, || Ok(()))
            .expect("empty directory move should succeed");
        assert!(!src_dir.exists());
        assert!(dst_dir.join("EmptySub").is_dir());
    }

    #[test]
    fn test_detect_steam_client_install_blocks_client_allows_server() {
        let root = make_temp_root("client_detect");

        // 1. ASA Steam client folder (`ArkAscended.exe` present, no server exe)
        let asa_client = root.0.join("steamapps/common/ARK Survival Ascended");
        std::fs::create_dir_all(asa_client.join("ShooterGame/Binaries/Win64")).unwrap();
        std::fs::write(asa_client.join("ShooterGame/Binaries/Win64/ArkAscended.exe"), b"client").unwrap();
        let detected_asa = detect_steam_client_install(&asa_client).expect("must detect ASA Steam client");
        assert_eq!(detected_asa.app_id, "2399830");

        // 2. ASE Steam client folder (`ShooterGame.exe` present, no server exe)
        let ase_client = root.0.join("steamapps/common/ARK");
        std::fs::create_dir_all(ase_client.join("ShooterGame/Binaries/Win64")).unwrap();
        std::fs::write(ase_client.join("ShooterGame/Binaries/Win64/ShooterGame.exe"), b"client").unwrap();
        let detected_ase = detect_steam_client_install(&ase_client).expect("must detect ASE Steam client");
        assert_eq!(detected_ase.app_id, "346110");

        // 3. Genuine ASA dedicated server folder (`ArkAscendedServer.exe` present)
        let dedicated = root.0.join("Servers/MyASA");
        std::fs::create_dir_all(dedicated.join("ShooterGame/Binaries/Win64")).unwrap();
        std::fs::write(dedicated.join("ShooterGame/Binaries/Win64/ArkAscendedServer.exe"), b"server").unwrap();
        assert!(detect_steam_client_install(&dedicated).is_none());
    }

    #[test]
    fn test_visibility_diagnostics_never_equate_rcon_with_public_listing() {
        // Process running + RCON open, but neither local nor public A2S responded
        let (status, availability, listing, stage) =
            compute_visibility_diagnostics(true, true, "running", false, true, false, false);
        assert_eq!(status, "starting");
        assert_eq!(availability, "unavailable");
        assert_eq!(listing, "unconfirmed");
        assert_eq!(stage, "initializing");

        // Local A2S succeeded, public A2S failed -> LAN only, external listing unconfirmed
        let (status, availability, listing, stage) =
            compute_visibility_diagnostics(true, true, "running", true, true, true, false);
        assert_eq!(status, "online");
        assert_eq!(availability, "lan");
        assert_eq!(listing, "unconfirmed");
        assert_eq!(stage, "ready_local");

        // Public A2S succeeded -> global query OK
        let (status, availability, listing, stage) =
            compute_visibility_diagnostics(true, true, "running", true, true, true, true);
        assert_eq!(status, "online");
        assert_eq!(availability, "global");
        assert_eq!(listing, "query_ok");
        assert_eq!(stage, "ready_public_query");

        // Stopped server
        let (status, availability, listing, stage) =
            compute_visibility_diagnostics(false, true, "stopped", false, false, false, false);
        assert_eq!(status, "stopped");
        assert_eq!(availability, "unavailable");
        assert_eq!(listing, "unavailable");
        assert_eq!(stage, "stopped");
    }
}


