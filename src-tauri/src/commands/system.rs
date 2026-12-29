use crate::models::SystemInfo;
use crate::AppState;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

use sysinfo::Disks;
use tauri::{Emitter, Manager, State};

// Global runtime policy caches so window/exit lifecycle callbacks never lock SQLite on the UI thread.
static ECO_MODE_ACTIVE: AtomicBool = AtomicBool::new(false);
static ECO_MODE_GENERATION: AtomicU64 = AtomicU64::new(0);
static TRAY_MINIMIZE_ENABLED: AtomicBool = AtomicBool::new(false);
static ULTRA_LOW_RAM_TRAY_ENABLED: AtomicBool = AtomicBool::new(false);

/// Snapshot of tray/eco runtime flags safe to read lock-free on the main window event loop.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RuntimeUiPolicy {
    pub minimize_to_tray: bool,
    pub eco_mode_enabled: bool,
    pub ultra_low_ram_tray: bool,
}

impl RuntimeUiPolicy {
    pub fn should_suspend_webview_on_close(self) -> bool {
        self.minimize_to_tray && (self.ultra_low_ram_tray || self.eco_mode_enabled)
    }
}

pub fn get_cached_ui_policy() -> RuntimeUiPolicy {
    RuntimeUiPolicy {
        minimize_to_tray: TRAY_MINIMIZE_ENABLED.load(Ordering::Acquire),
        eco_mode_enabled: ECO_MODE_ACTIVE.load(Ordering::Acquire),
        ultra_low_ram_tray: ULTRA_LOW_RAM_TRAY_ENABLED.load(Ordering::Acquire),
    }
}

pub fn sync_cached_ui_policy_key(key: &str, value: &str) {
    let enabled = value.eq_ignore_ascii_case("true") || value == "1";
    match key {
        "start_minimized_to_tray" => TRAY_MINIMIZE_ENABLED.store(enabled, Ordering::Release),
        "ultra_low_ram_tray" => ULTRA_LOW_RAM_TRAY_ENABLED.store(enabled, Ordering::Release),
        "eco_mode_enabled" => {
            ECO_MODE_ACTIVE.store(enabled, Ordering::Release);
            ECO_MODE_GENERATION.fetch_add(1, Ordering::AcqRel);
        }
        _ => {}
    }
}

/// Restores persisted Eco Mode and tray policy flags from SQLite during startup.
pub fn restore_runtime_ui_policies_from_db(db: &crate::db::Database) -> RuntimeUiPolicy {
    let read_bool = |key: &str| -> bool {
        db.get_setting(key)
            .ok()
            .flatten()
            .is_some_and(|v| v.eq_ignore_ascii_case("true") || v == "1")
    };
    let min = read_bool("start_minimized_to_tray");
    let eco = read_bool("eco_mode_enabled");
    let ultra = read_bool("ultra_low_ram_tray");
    TRAY_MINIMIZE_ENABLED.store(min, Ordering::Release);
    ECO_MODE_ACTIVE.store(eco, Ordering::Release);
    ULTRA_LOW_RAM_TRAY_ENABLED.store(ultra, Ordering::Release);
    ECO_MODE_GENERATION.fetch_add(1, Ordering::AcqRel);

    let policy = RuntimeUiPolicy {
        minimize_to_tray: min,
        eco_mode_enabled: eco,
        ultra_low_ram_tray: ultra,
    };
    crate::services::lifecycle_coordinator::log_event(
        "MEMORY",
        "INFO",
        None,
        &[
            ("operation", "restore_eco_policy"),
            ("eco_mode", if eco { "true" } else { "false" }),
            ("minimize_to_tray", if min { "true" } else { "false" }),
            ("ultra_low_ram_tray", if ultra { "true" } else { "false" }),
            ("automatic_working_set_trim", "false"),
        ],
    );
    policy
}

/// Idempotent, cancellation-safe Eco Mode state transition helper with zero recurring
/// working-set eviction workers. Returns `(changed, new_generation)`.
pub fn apply_eco_mode_transition(enable: bool) -> (bool, u64) {
    let previous = ECO_MODE_ACTIVE.swap(enable, Ordering::AcqRel);
    let gen = ECO_MODE_GENERATION.fetch_add(1, Ordering::AcqRel) + 1;
    (previous != enable, gen)
}

pub fn eco_mode_generation() -> u64 {
    ECO_MODE_GENERATION.load(Ordering::Acquire)
}

// Disk info cache — disk partitions don't change rapidly, refresh every 60s
static LAST_DISK_REFRESH: AtomicU64 = AtomicU64::new(0);
static CACHED_DISK_TOTAL: AtomicU64 = AtomicU64::new(0);
static CACHED_DISK_AVAILABLE: AtomicU64 = AtomicU64::new(0);

fn get_cached_disk_info() -> (u64, u64) {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let last = LAST_DISK_REFRESH.load(Ordering::Relaxed);

    if now - last >= 60 || last == 0 {
        let disks = Disks::new_with_refreshed_list();
        let mut total = 0u64;
        let mut available = 0u64;
        for disk in disks.list() {
            total += disk.total_space();
            available += disk.available_space();
        }
        CACHED_DISK_TOTAL.store(total, Ordering::Relaxed);
        CACHED_DISK_AVAILABLE.store(available, Ordering::Relaxed);
        LAST_DISK_REFRESH.store(now, Ordering::Relaxed);
        (total, available)
    } else {
        (
            CACHED_DISK_TOTAL.load(Ordering::Relaxed),
            CACHED_DISK_AVAILABLE.load(Ordering::Relaxed),
        )
    }
}

#[tauri::command]
pub async fn get_system_info(app_handle: tauri::AppHandle) -> Result<SystemInfo, String> {
    tokio::task::spawn_blocking(move || {
        let state = app_handle
            .try_state::<AppState>()
            .ok_or_else(|| "Application state unavailable".to_string())?;
        let mut sys = state
            .sys
            .lock()
            .map_err(|_| "Failed to lock system info".to_string())?;

        // We rely on the frontend polling (every 10s) to provide the time delta
        // sysinfo will compute the CPU usage since the *last* time this was called.
        sys.refresh_cpu_all();
        sys.refresh_memory();

        // Compute CPU from per-core values (more reliable than global_cpu_usage on Windows)
        let cpus = sys.cpus();
        let cpu = if cpus.is_empty() {
            sys.global_cpu_usage()
        } else {
            let total: f32 = cpus.iter().map(|c| c.cpu_usage()).sum();
            total / cpus.len() as f32
        };

        let used_mem = sys.used_memory();
        let total_mem = sys.total_memory();
        drop(sys);

        // Opportunistically populate shared cached metrics so Discord dashboard avoids redundant scans.
        crate::services::discord::bridge_core::SystemMetricsCache::global()
            .record(cpu as f64, used_mem, total_mem);

        let (total_disk, available_disk) = get_cached_disk_info();
        let used_disk = total_disk.saturating_sub(available_disk);

        Ok(SystemInfo {
            cpu_usage: (cpu * 100.0).round() / 100.0,
            ram_usage: ((used_mem as f64) / (1024.0 * 1024.0 * 1024.0) * 100.0).round()
                / 100.0,
            ram_total: ((total_mem as f64) / (1024.0 * 1024.0 * 1024.0) * 100.0).round()
                / 100.0,
            disk_usage: ((used_disk as f64) / (1024.0 * 1024.0 * 1024.0) * 100.0).round() / 100.0,
            disk_total: ((total_disk as f64) / (1024.0 * 1024.0 * 1024.0) * 100.0).round() / 100.0,
        })
    })
    .await
    .map_err(|e| format!("Failed to read system info: {}", e))?
}

/// Returns live RAM, CPU, and target-drive capacity for pre-flight install & same-PC readiness checks.
#[tauri::command]
pub async fn get_install_system_specs(
    install_path: String,
) -> Result<crate::services::system_analyzer::SystemHardwareSpecs, String> {
    tokio::task::spawn_blocking(move || {
        crate::services::system_analyzer::get_system_specs(std::path::Path::new(&install_path))
    })
    .await
    .map_err(|e| format!("Failed to gather system specs: {}", e))
}

#[tauri::command]
pub async fn select_folder(app: tauri::AppHandle, title: String) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    let file_path = app.dialog().file().set_title(title).blocking_pick_folder();

    Ok(file_path.map(|p| p.to_string()))
}

#[tauri::command]
pub async fn select_file(
    app: tauri::AppHandle,
    title: String,
    extensions: Option<Vec<String>>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    let mut dialog = app.dialog().file().set_title(title);

    if let Some(ref exts) = extensions {
        let ext_slices: Vec<&str> = exts.iter().map(|s| s.as_str()).collect();
        dialog = dialog.add_filter("Files", &ext_slices);
    }

    let file_path = dialog.blocking_pick_file();

    Ok(file_path.map(|p| p.to_string()))
}

#[tauri::command]
pub async fn save_file_dialog(
    app: tauri::AppHandle,
    title: String,
    default_name: Option<String>,
    extensions: Option<Vec<String>>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    let mut dialog = app.dialog().file().set_title(title);

    if let Some(ref name) = default_name {
        dialog = dialog.set_file_name(name);
    }

    if let Some(ref exts) = extensions {
        let ext_slices: Vec<&str> = exts.iter().map(|s| s.as_str()).collect();
        dialog = dialog.add_filter("Export Files", &ext_slices);
    }

    let file_path = dialog.blocking_save_file();

    Ok(file_path.map(|p| p.to_string()))
}


#[tauri::command]
pub async fn select_plugin_zip(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    let file_path = app
        .dialog()
        .file()
        .add_filter("Plugin Archives", &["zip", "7z", "rar", "tar.gz", "tar"])
        .set_title("Select Plugin Archive File")
        .blocking_pick_file();

    Ok(file_path.map(|p| p.to_string()))
}

#[tauri::command]
pub async fn get_setting(
    state: State<'_, AppState>,
    key: String,
) -> Result<Option<String>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.get_setting(&key).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_setting(
    state: State<'_, AppState>,
    key: String,
    value: String,
) -> Result<(), String> {
    let key_clone = key.clone();
    let val_clone = value.clone();
    let res = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        db.set_setting(&key, &value).map_err(|e| e.to_string())
    };
    if res.is_ok() {
        sync_cached_ui_policy_key(&key_clone, &val_clone);
    }
    res
}

#[derive(Serialize)]
pub struct DiagnosticResult {
    pub steamcmd_installed: bool,
    pub internet_connected: bool,
    pub disk_space_ok: bool,
    pub memory_ok: bool,
    pub issues: Vec<String>,
}

#[tauri::command]
pub async fn run_diagnostics(
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<DiagnosticResult, String> {
    let mut issues = Vec::new();

    // Check SteamCMD (supports custom path override)
    let steamcmd_dir = crate::services::resolve_steamcmd_dir_from_state(&state, &app)
        .unwrap_or_else(|_| {
            app.path().app_data_dir().unwrap_or_default().join("steamcmd")
        });
    let steamcmd_installed = if cfg!(target_os = "windows") {
        steamcmd_dir.join("steamcmd.exe").exists()
    } else {
        steamcmd_dir.join("steamcmd.sh").exists()
            || steamcmd_dir.join("steamcmd").exists()
            || steamcmd_dir.join("steamcmd.exe").exists()
    };
    if !steamcmd_installed {
        issues.push("SteamCMD is missing. Server installation will fail.".to_string());
    }

    // Check Memory
    let (total_ram_gb, memory_ok) = {
        let sys = state
            .sys
            .lock()
            .map_err(|_| "Failed to lock system".to_string())?;
        let total = (sys.total_memory() as f64) / (1024.0 * 1024.0 * 1024.0);
        (total, total >= 16.0)
    };

    if !memory_ok {
        issues.push(format!(
            "Low RAM detected ({:.1} GB). 16 GB+ required for standalone servers and 32 GB+ recommended when hosting and playing ASA on the same PC.",
            total_ram_gb
        ));
    } else if total_ram_gb < 32.0 {
        issues.push(format!(
            "Same-PC Host + Play Notice ({:.1} GB RAM): OK for a standalone server, but 32 GB+ RAM is recommended if running both the ASA dedicated server and game client on this PC.",
            total_ram_gb
        ));
    }

    // Check Disk (using available space on C: or app drive)
    let disks = Disks::new_with_refreshed_list();
    // ASA dedicated servers need ~60+ GB free separate from game client files
    let mut disk_space_ok = false;
    for disk in disks.list() {
        if disk.available_space() >= 65u64 * 1024 * 1024 * 1024 {
            disk_space_ok = true;
            break;
        }
    }
    if !disk_space_ok {
        issues.push("Low disk space. Less than 65 GB free on all drives (ASA dedicated server requires ~60+ GB separate from game client files).".to_string());
    }

    // Check Internet (Ping Google DNS)
    // Use spawn_blocking to avoid blocking the async runtime
    let internet_connected = tauri::async_runtime::spawn_blocking(|| {
        std::net::TcpStream::connect_timeout(
            &std::net::SocketAddr::from(([8, 8, 8, 8], 53)),
            std::time::Duration::from_secs(2),
        )
        .is_ok()
    })
    .await
    .unwrap_or(false);

    if !internet_connected {
        issues
            .push("No Internet connection detected. Cannot download SteamCMD or Mods.".to_string());
    }

    Ok(DiagnosticResult {
        steamcmd_installed,
        internet_connected,
        disk_space_ok,
        memory_ok,
        issues,
    })
}

#[tauri::command]
pub async fn install_steamcmd(app: tauri::AppHandle) -> Result<String, String> {
    use std::io::Write;

    // Resolve SteamCMD directory (supports custom path override)
    let steamcmd_dir = if let Some(state_ref) = app.try_state::<AppState>() {
        crate::services::resolve_steamcmd_dir_from_state(&state_ref, &app)
            .unwrap_or_else(|_| app.path().app_data_dir().unwrap_or_default().join("steamcmd"))
    } else {
        app.path().app_data_dir().map_err(|e| e.to_string())?.join("steamcmd")
    };

    // Create directory
    if !steamcmd_dir.exists() {
        std::fs::create_dir_all(&steamcmd_dir).map_err(|e| e.to_string())?;
    }

    let zip_path = steamcmd_dir.join("steamcmd.zip");

    // 1. Download
    println!("Downloading SteamCMD...");
    let response = reqwest::get("https://steamcdn-a.akamaihd.net/client/installer/steamcmd.zip")
        .await
        .map_err(|e| format!("Download failed: {}", e))?;

    let content = response
        .bytes()
        .await
        .map_err(|e| format!("Failed to read bytes: {}", e))?;

    let mut file = std::fs::File::create(&zip_path).map_err(|e| e.to_string())?;
    file.write_all(&content).map_err(|e| e.to_string())?;

    // 2. Extract
    println!("Extracting SteamCMD...");
    let file = std::fs::File::open(&zip_path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("Invalid ZIP: {}", e))?;

    archive
        .extract(&steamcmd_dir)
        .map_err(|e| format!("Extraction failed: {}", e))?;

    // 3. Cleanup
    let _ = std::fs::remove_file(&zip_path);

    Ok("SteamCMD installed successfully.".to_string())
}

/// Validate whether a path contains non-ASCII characters that SteamCMD cannot handle.
#[tauri::command]
pub fn validate_steamcmd_path(path: String) -> Result<bool, String> {
    Ok(!crate::services::has_non_ascii_chars(&path))
}

/// Get the currently resolved SteamCMD directory path.
#[tauri::command]
pub async fn get_steamcmd_dir(
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<String, String> {
    let dir = crate::services::resolve_steamcmd_dir_from_state(&state, &app)?;
    Ok(dir.to_string_lossy().to_string())
}

pub fn is_eco_mode_active() -> bool {
    ECO_MODE_ACTIVE.load(Ordering::Acquire)
}

/// Performs safe manager-owned cache/resource cleanup only.
///
/// Structural isolation guarantee: this routine accepts no PID arguments, performs no
/// process-tree traversal, opens no external process handles, and never invokes
/// `SetProcessWorkingSetSize` or `EmptyWorkingSet`. Dedicated game servers, SteamCMD,
/// and all external processes are strictly outside optimizer scope.
pub fn cleanup_app_resources_only() {
    LAST_DISK_REFRESH.store(0, Ordering::Relaxed);
    CACHED_DISK_TOTAL.store(0, Ordering::Relaxed);
    CACHED_DISK_AVAILABLE.store(0, Ordering::Relaxed);
    crate::services::discord::bridge_core::SystemMetricsCache::global().clear();
    crate::services::lifecycle_coordinator::log_event(
        "MEMORY",
        "INFO",
        None,
        &[
            ("operation", "optimize_memory"),
            ("scope", "app_resources_only"),
            ("automatic_working_set_trim", "false"),
            ("external_processes_touched", "false"),
        ],
    );
}

#[tauri::command]
pub async fn optimize_memory(app: tauri::AppHandle) -> Result<(), String> {
    cleanup_app_resources_only();
    let _ = app.emit("asm-eco-cache-trim", serde_json::json!({ "scope": "app_resources_only" }));
    Ok(())
}

#[tauri::command]
pub async fn get_eco_mode_state() -> Result<bool, String> {
    Ok(is_eco_mode_active())
}

#[tauri::command]
pub async fn set_process_priority(_high: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::Threading::{
            GetCurrentProcess, SetPriorityClass, HIGH_PRIORITY_CLASS, NORMAL_PRIORITY_CLASS,
        };
        unsafe {
            let process = GetCurrentProcess();
            let priority = if _high {
                HIGH_PRIORITY_CLASS
            } else {
                NORMAL_PRIORITY_CLASS
            };
            if SetPriorityClass(process, priority) == 0 {
                return Err("Failed to set process priority".to_string());
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn toggle_eco_mode(app: tauri::AppHandle, enable: bool) -> Result<(), String> {
    let (changed, generation) = apply_eco_mode_transition(enable);
    let app_for_db = app.clone();
    let persist_res = tokio::task::spawn_blocking(move || -> Result<(), String> {
        let Some(state) = app_for_db.try_state::<AppState>() else {
            return Err("Application state unavailable".to_string());
        };
        let db = state.db.lock().map_err(|e| e.to_string())?;
        db.set_setting("eco_mode_enabled", if enable { "true" } else { "false" })
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("Failed to persist eco mode setting: {e}"))?;
    persist_res?;

    if enable {
        cleanup_app_resources_only();
        let _ = app.emit("asm-eco-cache-trim", serde_json::json!({ "scope": "eco_enable" }));
    }

    let _ = app.emit(
        "eco-mode-changed",
        serde_json::json!({
            "enabled": enable,
            "generation": generation,
            "changed": changed,
        }),
    );

    crate::services::lifecycle_coordinator::log_event(
        "MEMORY",
        "INFO",
        None,
        &[
            ("operation", "eco_mode_changed"),
            ("eco_mode", if enable { "true" } else { "false" }),
            ("changed", if changed { "true" } else { "false" }),
            ("generation", &generation.to_string()),
            ("automatic_working_set_trim", "false"),
        ],
    );

    Ok(())
}

#[tauri::command]
pub async fn request_admin_privileges(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::UI::Shell::ShellExecuteW;
        use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOW;

        let exe_path = std::env::current_exe().map_err(|e| e.to_string())?;
        let current_pid = std::process::id();
        let wait_arg = format!("--wait-pid {}", current_pid);

        let operation: Vec<u16> = OsStr::new("runas")
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let file: Vec<u16> = exe_path
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let parameters: Vec<u16> = OsStr::new(&wait_arg)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        let launched = unsafe {
            let result = ShellExecuteW(
                std::ptr::null_mut(),
                operation.as_ptr(),
                file.as_ptr(),
                parameters.as_ptr(),
                std::ptr::null(),
                SW_SHOW,
            );
            result as isize > 32
        };

        if launched {
            // Bypass minimize-to-tray CloseRequested handler and release all WebView2 windows
            // first so the elevated instance starts without EBWebView / SQLite lock conflicts.
            crate::request_force_exit();
            let windows = app.webview_windows();
            for (_, window) in windows {
                let _ = window.destroy();
            }

            tokio::time::sleep(std::time::Duration::from_millis(350)).await;
            crate::utils::single_instance::cleanup_active_runtime(
                &crate::utils::single_instance::default_runtime_dir(),
            );
            app.exit(0);
            Ok(())
        } else {
            Err("Failed to request admin privileges".to_string())
        }
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        Err("Admin elevation is only supported on Windows".to_string())
    }
}

#[tauri::command]
pub async fn set_startup_shortcut(enabled: bool, minimized: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        crate::utils::startup_helper::set_windows_registry_run(enabled, minimized)
            .map_err(|e| format!("Failed to configure Windows registry run: {}", e))
    }
    #[cfg(not(windows))]
    {
        let _ = enabled;
        let _ = minimized;
        Err("Registry startup is only supported on Windows".to_string())
    }
}

#[tauri::command]
pub async fn set_startup_task_scheduler(enabled: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        crate::utils::startup_helper::set_windows_task_scheduler(enabled)
            .map_err(|e| format!("Failed to configure Windows Task Scheduler: {}", e))
    }
    #[cfg(not(windows))]
    {
        let _ = enabled;
        Err("Task Scheduler startup is only supported on Windows".to_string())
    }
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoStartConfig {
    pub global_auto_start_enabled: bool,
    pub global_boot_delay: u64,
    pub start_minimized_to_tray: bool,
    pub silent_headless_startup: bool,
    pub windows_startup_shortcut: bool,
    pub loop_prevention_max_crashes: u64,
    pub loop_prevention_time_window_mins: u64,
}

#[tauri::command]
pub async fn get_auto_start_config(state: State<'_, AppState>) -> Result<AutoStartConfig, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;

    let get_val = |key: &str, default: &str| -> String {
        conn.query_row(
            "SELECT value FROM settings WHERE key = ?1",
            [key],
            |row| row.get::<_, String>(0)
        ).unwrap_or_else(|_| default.to_string())
    };

    Ok(AutoStartConfig {
        global_auto_start_enabled: get_val("global_auto_start_enabled", "false") == "true",
        global_boot_delay: get_val("global_boot_delay", "0").parse::<u64>().unwrap_or(0),
        start_minimized_to_tray: get_val("start_minimized_to_tray", "false") == "true",
        silent_headless_startup: get_val("silent_headless_startup", "false") == "true",
        windows_startup_shortcut: get_val("windows_startup_shortcut", "false") == "true",
        loop_prevention_max_crashes: get_val("loop_prevention_max_crashes", "3").parse::<u64>().unwrap_or(3),
        loop_prevention_time_window_mins: get_val("loop_prevention_time_window_mins", "15").parse::<u64>().unwrap_or(15),
    })
}

#[tauri::command]
pub async fn set_auto_start_config(config: AutoStartConfig, state: State<'_, AppState>) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;

    let set_val = |key: &str, value: &str| -> Result<(), rusqlite::Error> {
        conn.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES (?1, ?2)",
            [key, value]
        )?;
        Ok(())
    };

    set_val("global_auto_start_enabled", &config.global_auto_start_enabled.to_string()).map_err(|e| e.to_string())?;
    set_val("global_boot_delay", &config.global_boot_delay.to_string()).map_err(|e| e.to_string())?;
    set_val("start_minimized_to_tray", &config.start_minimized_to_tray.to_string()).map_err(|e| e.to_string())?;
    set_val("silent_headless_startup", &config.silent_headless_startup.to_string()).map_err(|e| e.to_string())?;
    set_val("windows_startup_shortcut", &config.windows_startup_shortcut.to_string()).map_err(|e| e.to_string())?;
    set_val("loop_prevention_max_crashes", &config.loop_prevention_max_crashes.to_string()).map_err(|e| e.to_string())?;
    set_val("loop_prevention_time_window_mins", &config.loop_prevention_time_window_mins.to_string()).map_err(|e| e.to_string())?;
    TRAY_MINIMIZE_ENABLED.store(config.start_minimized_to_tray, Ordering::Release);

    // Apply Registry Startup setting on Windows!
    #[cfg(windows)]
    {
        let _ = crate::utils::startup_helper::set_windows_registry_run(
            config.windows_startup_shortcut,
            config.start_minimized_to_tray,
        );
    }

    Ok(())
}

#[tauri::command]
pub async fn set_server_startup_config(
    server_id: i64,
    delay: i64,
    priority: i64,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;

    conn.execute(
        "UPDATE servers SET startup_delay = ?1, startup_priority = ?2 WHERE id = ?3",
        rusqlite::params![delay, priority, server_id],
    ).map_err(|e| e.to_string())?;

    Ok(())
}

#[tauri::command]
pub async fn get_player_counts(state: State<'_, AppState>) -> Result<std::collections::HashMap<i64, i32>, String> {
    Ok(state.player_intelligence.get_player_counts().await)
}

#[tauri::command]
pub fn get_app_logs_dir(app: tauri::AppHandle) -> Result<String, String> {
    app.path()
        .app_data_dir()
        .map(|p| p.to_string_lossy().to_string())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn rollback_to_version(version: String) -> Result<(), String> {
    if !cfg!(target_os = "windows") {
        return Err(format!(
            "Automated EXE rollback is only supported on Windows. Please download release v{} manually from GitHub.",
            version.trim_start_matches('v')
        ));
    }

    let clean_ver = version.trim_start_matches('v');
    let url = format!(
        "https://github.com/sanjay-m6/ARK-ASA-SERVER-MANAGER-2.0/releases/download/v{}/ARK.Server.Manager_{}_x64-setup.exe",
        clean_ver, clean_ver
    );

    let temp_dir = std::env::temp_dir();
    let file_name = format!("ARK.Server.Manager_{}_setup.exe", clean_ver);
    let file_path = temp_dir.join(file_name);

    println!("Downloading rollback installer from {} to {:?}", url, file_path);

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .map_err(|e| e.to_string())?;

    let response = client.get(&url)
        .header("User-Agent", "ARK-ASA-Server-Manager")
        .send()
        .await
        .map_err(|e| format!("Failed to download update: {}", e))?;

    if !response.status().is_success() {
        return Err(format!("Server returned error status: {}", response.status()));
    }

    let bytes = response.bytes().await
        .map_err(|e| format!("Failed to read update bytes: {}", e))?;

    std::fs::write(&file_path, bytes)
        .map_err(|e| format!("Failed to write update file: {}", e))?;

    println!("Launching installer: {:?}", file_path);

    std::process::Command::new(&file_path)
        .spawn()
        .map_err(|e| format!("Failed to execute installer: {}", e))?;

    std::process::exit(0);
}

#[tauri::command]
pub async fn uninstall_application() -> Result<(), String> {
    let current_exe = std::env::current_exe()
        .map_err(|e| format!("Failed to get current exe path: {}", e))?;
    let install_dir = current_exe.parent()
        .ok_or_else(|| "Failed to get install directory.".to_string())?;
    
    let uninstaller = install_dir.join("Uninstall.exe");
    if uninstaller.exists() {
        std::process::Command::new(uninstaller)
            .spawn()
            .map_err(|e| format!("Failed to run uninstaller: {}", e))?;
        std::process::exit(0);
    } else {
        Err("Uninstall.exe not found in app directory. Please uninstall via Windows Control Panel / Settings.".to_string())
    }
}

#[derive(Debug, Serialize, serde::Deserialize)]
pub struct AppUpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_notes: String,
    pub release_date: String,
    pub download_url: Option<String>,
}

fn parse_semver_parts(v: &str) -> ((u64, u64, u64), bool) {
    let trimmed = v.trim().trim_start_matches(['v', 'V']);
    let (core, is_prerelease) = match trimmed.split_once('-') {
        Some((c, _)) => (c, true),
        None => (trimmed, false),
    };
    let mut nums = core.split('.').map(|p| p.parse::<u64>().unwrap_or(0));
    let major = nums.next().unwrap_or(0);
    let minor = nums.next().unwrap_or(0);
    let patch = nums.next().unwrap_or(0);
    ((major, minor, patch), is_prerelease)
}

/// Returns true strictly when `candidate` represents a newer semantic version than `current`.
pub fn is_newer_semver(candidate: &str, current: &str) -> bool {
    let clean_cand = candidate.trim();
    if clean_cand.is_empty() {
        return false;
    }
    let (cand_core, cand_pre) = parse_semver_parts(clean_cand);
    let (curr_core, curr_pre) = parse_semver_parts(current);
    match cand_core.cmp(&curr_core) {
        std::cmp::Ordering::Greater => true,
        std::cmp::Ordering::Less => false,
        std::cmp::Ordering::Equal => curr_pre && !cand_pre,
    }
}

#[tauri::command]
pub async fn check_app_update(app: tauri::AppHandle) -> Result<AppUpdateInfo, String> {
    let current_version = app.package_info().version.to_string();

    let client = reqwest::Client::builder()
        .user_agent("ARK-ASA-Server-Manager-Updater")
        .build()
        .map_err(|e| e.to_string())?;

    let url = "https://api.github.com/repos/sanjay-m6/ARK-ASA-SERVER-MANAGER-2.0/releases/latest";
    let resp = client.get(url).send().await;

    match resp {
        Ok(res) if res.status().is_success() => {
            let json: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;

            let tag_name = json["tag_name"]
                .as_str()
                .unwrap_or("")
                .trim_start_matches(['v', 'V'])
                .to_string();

            let release_notes = json["body"].as_str().unwrap_or("No release notes available.").to_string();
            let release_date = json["published_at"].as_str().unwrap_or("").to_string();
            let html_url = json["html_url"].as_str().map(|s| s.to_string());

            let update_available = is_newer_semver(&tag_name, &current_version);
            let latest_version = if tag_name.is_empty() {
                current_version.clone()
            } else {
                tag_name
            };

            Ok(AppUpdateInfo {
                current_version,
                latest_version,
                update_available,
                release_notes,
                release_date,
                download_url: html_url,
            })
        }
        _ => {
            Ok(AppUpdateInfo {
                current_version: current_version.clone(),
                latest_version: current_version,
                update_available: false,
                release_notes: "Application is up to date.".to_string(),
                release_date: "".to_string(),
                download_url: None,
            })
        }
    }
}

#[tauri::command]
pub async fn install_app_update(app: tauri::AppHandle) -> Result<(), String> {
    use tauri_plugin_updater::UpdaterExt;

    let updater = app
        .updater()
        .map_err(|e| format!("In-app updater unavailable: {}", e))?;

    let update_opt = updater
        .check()
        .await
        .map_err(|e| format!("Failed to check updater feed: {}", e))?;

    let Some(update) = update_opt else {
        let url = "https://github.com/sanjay-m6/ARK-ASA-SERVER-MANAGER-2.0/releases/latest";
        use tauri_plugin_opener::OpenerExt;
        let _ = app.opener().open_url(url, None::<&str>);
        return Err("No signed in-app update package found for this platform; opened the GitHub release page.".to_string());
    };

    let mut downloaded = 0usize;
    update
        .download_and_install(
            move |chunk_length, content_length| {
                downloaded += chunk_length;
                println!("downloaded {downloaded} from {content_length:?}");
            },
            || {
                println!("download finished");
            },
        )
        .await
        .map_err(|e| format!("Failed to download/install update: {}", e))?;

    app.restart();
}

#[derive(serde::Serialize)]
pub struct PlatformInfoResponse {
    pub os: &'static str,
    pub is_windows: bool,
    pub is_linux: bool,
    pub default_backup_dir: String,
    pub default_cluster_dir: String,
    pub default_server_dir: String,
    pub steamcmd_executable: &'static str,
}

#[tauri::command]
pub async fn get_platform_info() -> Result<PlatformInfoResponse, String> {
    use crate::platform::{OperatingSystem, Platform};

    let os = OperatingSystem::current();
    Ok(PlatformInfoResponse {
        os: os.as_str(),
        is_windows: os.is_windows(),
        is_linux: os.is_linux(),
        default_backup_dir: Platform::default_backup_dir().to_string_lossy().to_string(),
        default_cluster_dir: Platform::default_cluster_dir().to_string_lossy().to_string(),
        default_server_dir: Platform::default_server_dir().to_string_lossy().to_string(),
        steamcmd_executable: Platform::steamcmd_executable_name(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison_avoids_downgrade_false_positives() {
        assert!(!is_newer_semver("4.6.37", "4.6.38"));
        assert!(!is_newer_semver("v4.6.37", "4.6.37"));
        assert!(is_newer_semver("v4.6.38", "4.6.37"));
        assert!(is_newer_semver("4.10.0", "4.9.9"));
        assert!(is_newer_semver("4.6.38", "4.6.38-beta.1"));
        assert!(!is_newer_semver("", "4.6.37"));
    }

    #[test]
    fn memory_cleanup_is_repeatable_and_leaves_child_processes_alive() {
        // Spawn an isolated disposable child process to verify app-only cache cleanup
        // never terminates or interferes with descendant processes.
        let mut child = if cfg!(windows) {
            let mut cmd = std::process::Command::new("cmd");
            cmd.args(["/C", "ping -n 3 127.0.0.1 >NUL"]);
            cmd.spawn().expect("spawn disposable child")
        } else {
            std::process::Command::new("sleep")
                .arg("2")
                .spawn()
                .expect("spawn disposable child")
        };

        LAST_DISK_REFRESH.store(999_999, Ordering::Relaxed);
        CACHED_DISK_TOTAL.store(123, Ordering::Relaxed);
        CACHED_DISK_AVAILABLE.store(45, Ordering::Relaxed);

        for _ in 0..5 {
            cleanup_app_resources_only();
        }

        assert_eq!(LAST_DISK_REFRESH.load(Ordering::Relaxed), 0);
        assert_eq!(CACHED_DISK_TOTAL.load(Ordering::Relaxed), 0);
        assert_eq!(CACHED_DISK_AVAILABLE.load(Ordering::Relaxed), 0);
        assert!(
            child.try_wait().expect("check child").is_none(),
            "app cache cleanup must never terminate or stall a child process"
        );
        let _ = child.kill();
        let _ = child.wait();
    }

    #[test]
    fn eco_mode_transitions_are_idempotent_and_persist_round_trip() {
        let dir = std::env::temp_dir().join(format!("asm-eco-test-{}", rand::random::<u64>()));
        std::fs::create_dir_all(&dir).unwrap();
        let db = crate::db::Database::new(dir.join("eco.db")).unwrap();

        let (changed_on, gen1) = apply_eco_mode_transition(true);
        assert!(is_eco_mode_active());
        let (changed_on_again, gen2) = apply_eco_mode_transition(true);
        assert!(!changed_on_again, "enabling eco mode twice must be idempotent");
        assert!(gen2 > gen1);

        // Rapid toggle sequence ON -> OFF -> ON -> OFF -> ON leaves deterministic final state
        for next in [false, true, false, true, false, true] {
            let _ = apply_eco_mode_transition(next);
            assert_eq!(is_eco_mode_active(), next);
        }
        let _ = changed_on;

        db.set_setting("start_minimized_to_tray", "true").unwrap();
        db.set_setting("eco_mode_enabled", "true").unwrap();
        db.set_setting("ultra_low_ram_tray", "false").unwrap();
        let restored = restore_runtime_ui_policies_from_db(&db);
        assert!(restored.minimize_to_tray);
        assert!(restored.eco_mode_enabled);
        assert!(!restored.ultra_low_ram_tray);
        assert!(restored.should_suspend_webview_on_close());

        sync_cached_ui_policy_key("eco_mode_enabled", "false");
        assert!(!get_cached_ui_policy().should_suspend_webview_on_close());

        let _ = std::fs::remove_dir_all(&dir);
    }
}


