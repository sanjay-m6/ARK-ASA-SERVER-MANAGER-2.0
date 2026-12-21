use notify::{Config, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::HashMap;
mod tail;
pub(crate) use tail::LogTail;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::thread;
use tauri::Emitter;

#[derive(Clone, serde::Serialize)]
pub struct LogAnomalyEvent {
    pub server_id: i64,
    pub anomaly_type: String,
    pub details: String,
}

pub struct LogWatcherService {
    app_handle: tauri::AppHandle,
    watchers: Arc<Mutex<HashMap<i64, RecommendedWatcher>>>,
    streaming_servers: Arc<Mutex<std::collections::HashSet<i64>>>,
}

/// Keep the legacy single-line field for low-volume event consumers.
pub(crate) fn emit_lines(app: &tauri::AppHandle, event: &str, server_id: i64, lines: &[String]) {
    for chunk in lines.chunks(128) {
        let _ = app.emit(event, serde_json::json!({
            "server_id": server_id,
            "line": chunk.last(),
            "lines": chunk,
            "is_stderr": false,
        }));
    }
}

impl LogWatcherService {
    pub fn new(app_handle: tauri::AppHandle) -> Self {
        Self {
            app_handle,
            watchers: Arc::new(Mutex::new(HashMap::new())),
            streaming_servers: Arc::new(Mutex::new(std::collections::HashSet::new())),
        }
    }

    pub fn enable_streaming(&self, server_id: i64) {
        let mut streaming = self.streaming_servers.lock().unwrap_or_else(|p| p.into_inner());
        streaming.insert(server_id);
        println!("🤖 AI Automation: Enabled log streaming for server {}", server_id);
    }

    pub fn disable_streaming(&self, server_id: i64) {
        let mut streaming = self.streaming_servers.lock().unwrap_or_else(|p| p.into_inner());
        streaming.remove(&server_id);
        println!("🤖 AI Automation: Disabled log streaming for server {}", server_id);
    }

    pub fn is_streaming(&self, server_id: i64) -> bool {
        let streaming = self.streaming_servers.lock().unwrap_or_else(|p| p.into_inner());
        streaming.contains(&server_id)
    }

    pub fn is_watching(&self, server_id: i64) -> bool {
        let watchers = self.watchers.lock().unwrap_or_else(|p| p.into_inner());
        watchers.contains_key(&server_id)
    }

    pub fn start_watching(&self, server_id: i64, path: PathBuf, has_mods: bool) -> Result<(), String> {
        let app_handle = self.app_handle.clone();
        // Coalesce native notifications. The cursor catches up even after a missed event.
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        let mut watcher = RecommendedWatcher::new(move |event: notify::Result<notify::Event>| {
            if let Ok(event) = event {
                if !matches!(event.kind, notify::EventKind::Access(_))
                    && event.paths.iter().any(|p| p.file_name() == Some(std::ffi::OsStr::new("ShooterGame.log"))) {
                    let _ = tx.try_send(());
                }
            }
        }, Config::default()).map_err(|e| e.to_string())?;

        let log_path = path.join("ShooterGame/Saved/Logs/ShooterGame.log");
        let log_dir = log_path.parent().ok_or_else(|| "Missing log directory".to_string())?;
        std::fs::create_dir_all(log_dir).map_err(|e| e.to_string())?;
        let mut cursor = LogTail::at_end(&log_path);
        watcher.watch(log_dir, RecursiveMode::NonRecursive).map_err(|e| e.to_string())?;
        let streaming = self.streaming_servers.clone();
        thread::spawn(move || {
            let mut more = false;
            loop {
                let timeout = std::time::Duration::from_millis(if more { 0 } else { 2000 });
                if let Err(std::sync::mpsc::RecvTimeoutError::Disconnected) = rx.recv_timeout(timeout) {
                    break;
                }
                let (batch_lines, remaining) = match cursor.read(&log_path) {
                    Ok(batch) => batch,
                    Err(_) => { more = false; continue; }
                };
                more = remaining;
                if streaming.lock().unwrap_or_else(|p| p.into_inner()).contains(&server_id) {
                    emit_lines(&app_handle, "server_log_line", server_id, &batch_lines);
                }
                let has_zero_mods_failed = has_mods && batch_lines.iter().any(|l| {
                    let lower = l.to_lowercase();
                    lower.contains("mods not installed: 0") || lower.contains("mods not installed:0")
                });
                for line_content in &batch_lines {
                    let lower_line = line_content.to_lowercase();
                    if lower_line.contains("fatal error") || lower_line.contains("crash") || lower_line.contains("exception") {
                        let keyword = if lower_line.contains("fatal error") {
                            "Fatal Error".to_string()
                        } else if lower_line.contains("crash") {
                            "Crash".to_string()
                        } else {
                            "Exception".to_string()
                        };

                        // Emit event to frontend AI Agent listener
                        let _ = app_handle.emit("log_anomaly", LogAnomalyEvent {
                            server_id,
                            anomaly_type: keyword,
                            details: line_content.clone(),
                        });
                    }

                    // 3. Check for CFCore mod loading failures
                    if has_mods {
                        if lower_line.contains("not all mods were installed") {
                            // Suppress false positive: ARK/CFCore emits this error even when
                            // "Mods not installed: 0" — all mods are actually valid and loaded.
                            if has_zero_mods_failed {
                                println!("🤖 AI Automation: Suppressed false-positive CFCore mod warning for server {} (Mods not installed: 0)", server_id);
                            } else {
                                let _ = app_handle.emit("mod_load_failure", crate::services::process_manager::ModLoadFailureEvent {
                                    server_id,
                                    error_type: "CFCore_ModLoadFailed".to_string(),
                                    details: line_content.clone(),
                                    suggestions: vec![
                                        "Accept CurseForge Terms & Conditions in the ARK game client (Main Menu → Mod List)".to_string(),
                                        "Clear the mod cache using Server Actions → Clear Mod Cache, then restart".to_string(),
                                        "If using crossplay, check that no PC-only mods are in the mod list".to_string(),
                                        "Try running the Server Manager as Administrator for the first launch".to_string(),
                                    ],
                                });
                            }
                        } else if lower_line.contains("no machine id was found") {
                            let _ = app_handle.emit("mod_load_failure", crate::services::process_manager::ModLoadFailureEvent {
                                server_id,
                                error_type: "CFCore_NoMachineId".to_string(),
                                details: line_content.clone(),
                                suggestions: vec![
                                    "Run the Server Manager as Administrator once to register CFCore's machine ID".to_string(),
                                ],
                            });
                        } else if lower_line.contains("couldn't load mods library from disk") {
                            let _ = app_handle.emit("mod_load_failure", crate::services::process_manager::ModLoadFailureEvent {
                                server_id,
                                error_type: "CFCore_LibraryLoadFailed".to_string(),
                                details: line_content.clone(),
                                suggestions: vec![
                                    "Accept CurseForge Terms & Conditions in the ARK game client".to_string(),
                                    "Clear the mod cache and let CFCore re-download all mods".to_string(),
                                ],
                            });
                        }
                    }
                }
            }
        });

        let mut watchers = self.watchers.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        watchers.insert(server_id, watcher);

        Ok(())
    }

    pub fn stop_watching(&self, server_id: i64) {
        let mut watchers = self.watchers.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if watchers.remove(&server_id).is_some() {
            println!("🤖 AI Automation: Stopped log watching server {}", server_id);
        }
    }
}
