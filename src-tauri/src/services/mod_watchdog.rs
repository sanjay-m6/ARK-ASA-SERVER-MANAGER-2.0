use crate::AppState;
use tauri::{AppHandle, Manager};
use std::sync::Arc;
use tokio::sync::Mutex;
use std::collections::HashMap;
use std::time::Duration;
use serde::{Deserialize, Serialize};
use crate::services::mod_scraper;
use crate::services::process_manager::StopReason;
// chrono can be added back when maintenance window parsing is implemented
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WatchdogConfig {
    pub server_id: i64,
    pub enabled: bool,
    pub polling_interval_minutes: u64,
    pub safe_restart_mode: bool,
    pub maintenance_windows: Vec<String>, // e.g. "02:00-05:00"
}

impl Default for WatchdogConfig {
    fn default() -> Self {
        Self {
            server_id: 0,
            enabled: false,
            polling_interval_minutes: 60,
            safe_restart_mode: true,
            maintenance_windows: vec![],
        }
    }
}

pub struct ModWatchdogService {
    app_handle: AppHandle,
    configs: Arc<Mutex<HashMap<i64, WatchdogConfig>>>,
    // Tracks the last seen update date for a mod: server_id -> mod_id -> date_modified
    mod_state: Arc<Mutex<HashMap<i64, HashMap<i32, String>>>>,
    active_updates: Arc<Mutex<HashMap<i64, bool>>>,
}

impl ModWatchdogService {
    pub fn new(app_handle: AppHandle) -> Self {
        let service = Self {
            app_handle,
            configs: Arc::new(Mutex::new(HashMap::new())),
            mod_state: Arc::new(Mutex::new(HashMap::new())),
            active_updates: Arc::new(Mutex::new(HashMap::new())),
        };
        service
    }

    pub fn start_worker(&self) {
        let app_handle = self.app_handle.clone();
        let configs = self.configs.clone();
        let mod_state = self.mod_state.clone();
        let active_updates = self.active_updates.clone();

        tauri::async_runtime::spawn(async move {
            println!("🐕 [Watchdog] Background worker started.");
            
            // 1. Initial load from database into memory
            let loaded_configs: Vec<WatchdogConfig> = {
                let mut list = Vec::new();
                if let Some(state) = app_handle.try_state::<AppState>() {
                    if let Ok(db) = state.db.lock() {
                        if let Ok(conn) = db.get_connection() {
                            if let Ok(mut stmt) = conn.prepare("SELECT server_id, enabled, polling_interval_minutes, safe_restart_mode, maintenance_windows FROM mod_watchdog_settings") {
                                if let Ok(rows) = stmt.query_map([], |row| {
                                    let server_id: i64 = row.get(0)?;
                                    let enabled_raw: i64 = row.get(1)?;
                                    let enabled = enabled_raw != 0;
                                    let polling_raw: i64 = row.get(2)?;
                                    let polling_interval_minutes = polling_raw as u64;
                                    let safe_restart_raw: i64 = row.get(3)?;
                                    let safe_restart_mode = safe_restart_raw != 0;
                                    let mw_str: String = row.get(4)?;
                                    let maintenance_windows: Vec<String> = serde_json::from_str(&mw_str).unwrap_or_default();
                                    Ok(WatchdogConfig {
                                        server_id,
                                        enabled,
                                        polling_interval_minutes,
                                        safe_restart_mode,
                                        maintenance_windows,
                                    })
                                }) {
                                    for r in rows.flatten() {
                                        list.push(r);
                                    }
                                }
                            }
                        }
                    }
                }
                list
            };

            if !loaded_configs.is_empty() {
                let mut cfg_lock = configs.lock().await;
                for r in loaded_configs {
                    cfg_lock.insert(r.server_id, r);
                }
            }

            let mut interval = tokio::time::interval(Duration::from_secs(60));
            let mut last_polled: HashMap<i64, std::time::Instant> = HashMap::new();

            loop {
                interval.tick().await;

                // Create a block to scope the AppState usage
                let servers_to_check: Vec<(i64, Vec<i32>)> = {
                    let mut results = Vec::new();
                    if let Some(state) = app_handle.try_state::<AppState>() {
                        if let Ok(db) = state.db.lock() {
                            if let Ok(conn) = db.get_connection() {
                                // Get all online or running servers + enabled mods from `mods` table
                                if let Ok(mut stmt) = conn.prepare("SELECT id, status, COALESCE(mods, '') FROM servers") {
                                    if let Ok(mut rows) = stmt.query([]) {
                                        while let Ok(Some(row)) = rows.next() {
                                            let Ok(id) = row.get::<_, i64>(0) else {
                                                continue;
                                            };
                                            let Ok(status) = row.get::<_, String>(1) else {
                                                continue;
                                            };
                                            let csv_mods: String = row.get(2).unwrap_or_default();
                                            if status == "online" || status == "running" {
                                                let mut mod_set: std::collections::BTreeSet<i32> = std::collections::BTreeSet::new();
                                                if let Ok(mut m_stmt) = conn.prepare("SELECT mod_id FROM mods WHERE server_id = ?1 AND enabled = 1") {
                                                    if let Ok(m_rows) = m_stmt.query_map([id], |r| r.get::<_, String>(0)) {
                                                        for mid in m_rows.flatten() {
                                                            if let Ok(num) = mid.trim().parse::<i32>() {
                                                                if num > 0 {
                                                                    mod_set.insert(num);
                                                                }
                                                            }
                                                        }
                                                    }
                                                }
                                                if mod_set.is_empty() {
                                                    let fallback_str = conn
                                                        .query_row(
                                                            "SELECT active_mods FROM server_configs WHERE server_id = ?1",
                                                            [id],
                                                            |r| r.get::<_, String>(0),
                                                        )
                                                        .unwrap_or(csv_mods);
                                                    for part in fallback_str.split(',') {
                                                        if let Ok(num) = part.trim().parse::<i32>() {
                                                            if num > 0 {
                                                                mod_set.insert(num);
                                                            }
                                                        }
                                                    }
                                                }
                                                if !mod_set.is_empty() {
                                                    results.push((id, mod_set.into_iter().collect()));
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    results
                };

                for (server_id, active_mod_ids) in servers_to_check {
                    let config = {
                        let cfgs = configs.lock().await;
                        cfgs.get(&server_id).cloned()
                    };

                    let cfg = match config {
                        Some(c) if c.enabled => c,
                        _ => continue, // Watchdog disabled for this server
                    };

                    let poll_secs = cfg.polling_interval_minutes.max(1) * 60;
                    if let Some(prev) = last_polled.get(&server_id) {
                        if prev.elapsed().as_secs() < poll_secs {
                            continue;
                        }
                    }
                    last_polled.insert(server_id, std::time::Instant::now());

                    let now_hhmm = chrono::Local::now().format("%H:%M").to_string();
                    if !is_within_maintenance_window(&cfg.maintenance_windows, &now_hhmm) {
                        continue;
                    }

                    // Check if an update orchestration is already running for this server
                    {
                        let active = active_updates.lock().await;
                        if active.get(&server_id).copied().unwrap_or(false) {
                            continue;
                        }
                    }

                    // Resolve the CurseForge API key (DB setting, then env var) without
                    // holding the DB lock across the await below
                    let api_key = app_handle
                        .try_state::<AppState>()
                        .and_then(|state| crate::services::api_key_manager::ApiKeyManager::get_curseforge_key(&state));

                    // Check CurseForge API for updates
                    match mod_scraper::check_mod_updates(active_mod_ids, api_key).await {
                        Ok(updates) => {
                            let mut updated_mods = Vec::new();
                            let mut states = mod_state.lock().await;
                            let server_states = states.entry(server_id).or_insert_with(HashMap::new);

                            for update in updates {
                                let mod_id = update.curseforge_id.unwrap_or_else(|| update.id.parse::<i64>().unwrap_or(0)) as i32;
                                let date_modified = update.last_updated.unwrap_or_default();
                                if mod_id == 0 || date_modified.is_empty() {
                                    continue;
                                }

                                if let Some(last_known_date) = server_states.get(&mod_id) {
                                    if last_known_date != &date_modified {
                                        println!("🐕 [Watchdog] Mod {} has an update available!", update.name);
                                        updated_mods.push(update.name.clone());
                                        server_states.insert(mod_id, date_modified);
                                    }
                                } else {
                                    // First time seeing this mod, record state without triggering update
                                    server_states.insert(mod_id, date_modified);
                                }
                            }

                            if !updated_mods.is_empty() {
                                println!("🐕 [Watchdog] Triggering update sequence for server {} with {} updated mods", server_id, updated_mods.len());
                                
                                {
                                    let mut active = active_updates.lock().await;
                                    active.insert(server_id, true);
                                }

                                let ah_clone = app_handle.clone();
                                let au_clone = active_updates.clone();
                                tauri::async_runtime::spawn(async move {
                                    Self::orchestrate_update(ah_clone, server_id, updated_mods).await;
                                    let mut active = au_clone.lock().await;
                                    active.insert(server_id, false);
                                });
                            }
                        }
                        Err(e) => {
                            println!("🐕 [Watchdog] Error checking mod updates for server {}: {}", server_id, e);
                        }
                    }
                }
            }
        });
    }

    pub async fn get_config(&self, server_id: i64) -> WatchdogConfig {
        {
            let configs = self.configs.lock().await;
            if let Some(cfg) = configs.get(&server_id) {
                return cfg.clone();
            }
        }

        // Fallback to reading directly from DB without holding sync lock across await
        let db_cfg = if let Some(state) = self.app_handle.try_state::<AppState>() {
            let res = if let Ok(db) = state.db.lock() {
                if let Ok(conn) = db.get_connection() {
                    conn.query_row(
                        "SELECT server_id, enabled, polling_interval_minutes, safe_restart_mode, maintenance_windows FROM mod_watchdog_settings WHERE server_id = ?1",
                        [server_id],
                        |row| {
                            let server_id: i64 = row.get(0)?;
                            let enabled_raw: i64 = row.get(1)?;
                            let enabled = enabled_raw != 0;
                            let polling_raw: i64 = row.get(2)?;
                            let polling_interval_minutes = polling_raw as u64;
                            let safe_restart_raw: i64 = row.get(3)?;
                            let safe_restart_mode = safe_restart_raw != 0;
                            let mw_str: String = row.get(4)?;
                            let maintenance_windows: Vec<String> = serde_json::from_str(&mw_str).unwrap_or_default();
                            Ok(WatchdogConfig {
                                server_id,
                                enabled,
                                polling_interval_minutes,
                                safe_restart_mode,
                                maintenance_windows,
                            })
                        },
                    ).ok()
                } else {
                    None
                }
            } else {
                None
            };
            res
        } else {
            None
        };

        if let Some(cfg) = db_cfg {
            let mut configs = self.configs.lock().await;
            configs.insert(server_id, cfg.clone());
            return cfg;
        }

        WatchdogConfig {
            server_id,
            enabled: false,
            polling_interval_minutes: 60,
            safe_restart_mode: true,
            maintenance_windows: vec![],
        }
    }

    pub async fn set_config(&self, server_id: i64, config: WatchdogConfig) {
        {
            let mut configs = self.configs.lock().await;
            configs.insert(server_id, config.clone());
        }

        // Persist to SQLite DB
        if let Some(state) = self.app_handle.try_state::<AppState>() {
            if let Ok(db) = state.db.lock() {
                if let Ok(conn) = db.get_connection() {
                    let mw_json = serde_json::to_string(&config.maintenance_windows).unwrap_or_else(|_| "[]".to_string());
                    let enabled_int = if config.enabled { 1 } else { 0 };
                    let safe_restart_int = if config.safe_restart_mode { 1 } else { 0 };
                    let _ = conn.execute(
                        "INSERT INTO mod_watchdog_settings (server_id, enabled, polling_interval_minutes, safe_restart_mode, maintenance_windows, updated_at) 
                         VALUES (?1, ?2, ?3, ?4, ?5, CURRENT_TIMESTAMP) 
                         ON CONFLICT(server_id) DO UPDATE SET 
                            enabled = excluded.enabled, 
                            polling_interval_minutes = excluded.polling_interval_minutes, 
                            safe_restart_mode = excluded.safe_restart_mode, 
                            maintenance_windows = excluded.maintenance_windows, 
                            updated_at = CURRENT_TIMESTAMP",
                        rusqlite::params![server_id, enabled_int, config.polling_interval_minutes as i64, safe_restart_int, mw_json],
                    );
                }
            }
        }
    }

    async fn orchestrate_update(app_handle: AppHandle, server_id: i64, mods: Vec<String>) {
        println!("🔧 [Watchdog Orchestrator] Starting sequence for server {}", server_id);
        
        let Some(rcon_state) = app_handle.try_state::<crate::commands::rcon::RconState>() else {
            return;
        };
        let rcon = &rcon_state.inner().0;

        let (rcon_port, admin_password, ip_address, install_path) = {
            let Some(state) = app_handle.try_state::<AppState>() else {
                return;
            };
            let Ok(db_lock) = state.db.lock() else {
                return;
            };
            let Ok(conn) = db_lock.get_connection() else {
                return;
            };
            conn.query_row(
                "SELECT rcon_port, admin_password, ip_address, install_path FROM servers WHERE id = ?1",
                [server_id],
                |row| Ok((
                    row.get::<_, u16>(0)?, 
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<String>>(2)?.unwrap_or_else(|| "127.0.0.1".to_string()),
                    row.get::<_, String>(3)?
                ))
            ).unwrap_or((0, "".to_string(), "127.0.0.1".to_string(), "".to_string()))
        };

        if rcon_port > 0 {
            // Step 1: Warning Broadcasts
            if let Ok(_) = rcon.connect(server_id, &ip_address, rcon_port, &admin_password).await {
                let mod_names = mods.join(", ");
                let _ = rcon.broadcast(server_id, &format!("Mod update detected for: {}. Server will restart in 15 minutes.", mod_names)).await;
                tokio::time::sleep(Duration::from_secs(5 * 60)).await;

                let _ = rcon.broadcast(server_id, "Server will restart in 10 minutes for mod updates. Please wrap up your activities.").await;
                tokio::time::sleep(Duration::from_secs(5 * 60)).await;

                let _ = rcon.broadcast(server_id, "Server will restart in 5 minutes! Get to safety!").await;
                tokio::time::sleep(Duration::from_secs(4 * 60)).await;

                let _ = rcon.broadcast(server_id, "Server restarting in 1 minute for updates!").await;
                tokio::time::sleep(Duration::from_secs(60)).await;

                // Step 2: Graceful Save
                let _ = rcon.broadcast(server_id, "Saving world and shutting down...").await;
                let _ = rcon.save_world(server_id).await;
                tokio::time::sleep(Duration::from_secs(5)).await;
            }
        }

        // Step 3: Cache current mods for rollback (CF Core Win64 Mods dir AND Content/Mods dir)
        let mod_dirs = [
            PathBuf::from(&install_path)
                .join("ShooterGame")
                .join("Binaries")
                .join("Win64")
                .join("ShooterGame")
                .join("Mods"),
            PathBuf::from(&install_path)
                .join("ShooterGame")
                .join("Content")
                .join("Mods"),
        ];
        let stamp = chrono::Local::now().format("%Y%m%d_%H%M%S").to_string();
        let backup_dir = PathBuf::from(&install_path)
            .join("ModBackups")
            .join(format!("backup_{}", stamp));
        let mut backed_up_count = 0usize;
        for mods_dir in &mod_dirs {
            if mods_dir.exists() {
                if backed_up_count == 0 {
                    println!("📦 [Watchdog] Backing up mods folders for rollback protection...");
                }
                let _ = std::fs::create_dir_all(&backup_dir);
                backed_up_count += copy_mod_assets_recursive(mods_dir, &backup_dir);
            }
        }
        if backed_up_count > 0 {
            println!("  ✅ Cached {} mod files into {:?}", backed_up_count, backup_dir);
        }

        // Step 4: Stop Server
        println!("🛑 [Watchdog] Stopping server {}...", server_id);
        if let Some(state) = app_handle.try_state::<AppState>() {
            let _ = state.process_manager.stop_server_with_reason(server_id, StopReason::UpdateRequired);
        }

        // Wait for process to fully die
        tokio::time::sleep(Duration::from_secs(10)).await;

        // Step 5: Start Server
        println!("▶️ [Watchdog] Restarting server {} to apply mod updates...", server_id);
        // We use the start command to ensure it reads the latest config
        match crate::commands::server::start_server(app_handle.clone(), server_id, false).await {
            Ok(_) => println!("✅ [Watchdog] Server restart command issued successfully."),
            Err(e) => println!("❌ [Watchdog] Failed to restart server: {}", e)
        }

        // Discord Webhook
        let wh_handle = app_handle.clone();
        tauri::async_runtime::spawn(async move {
            let name = crate::services::discord::get_server_name(&wh_handle, server_id);
            crate::services::discord::send_discord_webhook(
                &wh_handle,
                "serverStart",
                crate::services::discord::DiscordEmbed::custom(
                    "Mod Update Complete",
                    &format!("Server **{}** has been restarted to apply mod updates.", name),
                    3066993 // Green
                ),
            ).await;
        });
    }
}

fn parse_hhmm_minutes(s: &str) -> Option<u16> {
    let trimmed = s.trim();
    let (h_str, m_str) = trimmed.split_once(':')?;
    let h: u16 = h_str.trim().parse().ok()?;
    let m: u16 = m_str.trim().parse().ok()?;
    if h < 24 && m < 60 {
        Some(h * 60 + m)
    } else {
        None
    }
}

/// Evaluate whether `now_hhmm` ("HH:MM") falls inside any "HH:MM-HH:MM" maintenance window.
pub fn is_within_maintenance_window(windows: &[String], now_hhmm: &str) -> bool {
    if windows.is_empty() {
        return true;
    }
    let Some(now_mins) = parse_hhmm_minutes(now_hhmm) else {
        return true;
    };
    let mut parsed_any = false;
    for window in windows {
        let Some((start_s, end_s)) = window.split_once('-') else {
            continue;
        };
        let (Some(start_m), Some(end_m)) = (parse_hhmm_minutes(start_s), parse_hhmm_minutes(end_s)) else {
            continue;
        };
        parsed_any = true;
        if start_m <= end_m {
            if now_mins >= start_m && now_mins <= end_m {
                return true;
            }
        } else if now_mins >= start_m || now_mins <= end_m {
            return true;
        }
    }
    !parsed_any
}

fn copy_mod_assets_recursive(src: &std::path::Path, dst: &std::path::Path) -> usize {
    let mut copied = 0usize;
    let Ok(entries) = std::fs::read_dir(src) else {
        return 0;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let target = dst.join(entry.file_name());
        if path.is_dir() {
            let _ = std::fs::create_dir_all(&target);
            copied += copy_mod_assets_recursive(&path, &target);
        } else if path.is_file() {
            if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
                if matches!(ext.to_ascii_lowercase().as_str(), "pak" | "ucas" | "utoc" | "mod" | "json")
                    && std::fs::copy(&path, &target).is_ok()
                {
                    copied += 1;
                }
            }
        }
    }
    copied
}

#[cfg(test)]
mod tests {
    use super::is_within_maintenance_window;

    #[test]
    fn evaluates_day_and_overnight_maintenance_windows() {
        assert!(is_within_maintenance_window(&[], "14:30"));
        assert!(is_within_maintenance_window(&["02:00-05:00".to_string()], "03:15"));
        assert!(!is_within_maintenance_window(&["02:00-05:00".to_string()], "18:00"));
        assert!(is_within_maintenance_window(&["23:00-04:00".to_string()], "23:45"));
        assert!(is_within_maintenance_window(&["23:00-04:00".to_string()], "02:30"));
        assert!(!is_within_maintenance_window(&["23:00-04:00".to_string()], "12:00"));
    }
}
