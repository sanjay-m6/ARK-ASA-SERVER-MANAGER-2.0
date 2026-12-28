pub mod commands;
pub mod error;
pub mod db;
pub mod models;
pub mod utils;
pub mod services;
pub mod ase;
pub mod platform;
pub mod startup;

use commands::rcon::RconState;
use db::Database;
use services::discord_bridge::DiscordBridgeService;
use services::ase_discord_bridge::AseDiscordBridgeService;
use services::advanced_config::AdvancedConfigService;
use services::anti_cheat::AntiCheatService;
use services::file_watcher::FileWatcherService;
use services::log_watcher::LogWatcherService;
use services::player_intelligence::PlayerIntelligenceService;
use services::plugin_manager::PluginManagerService;
use services::process_manager::ProcessManager;
use services::rcon::RconService;
use services::steamcmd::SteamCmdService;
use services::scheduler::SchedulerService;
use services::cross_chat::CrossChatService;
use services::mod_watchdog::ModWatchdogService;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use sysinfo::System;
use tauri::{Manager, Emitter};

static FORCE_EXIT: AtomicBool = AtomicBool::new(false);
static STARTUP_DIALOG_SHOWN: AtomicBool = AtomicBool::new(false);

/// Mark shutdown as intentional so `CloseRequested` bypasses minimize-to-tray interception.
pub fn request_force_exit() {
    FORCE_EXIT.store(true, Ordering::SeqCst);
}

/// Returns true if a startup error or runtime prerequisite dialog has already been presented.
pub fn was_startup_dialog_shown() -> bool {
    STARTUP_DIALOG_SHOWN.load(Ordering::SeqCst)
}

pub struct AppState {
    pub db: Mutex<Database>,
    pub process_manager: ProcessManager,
    pub sys: Mutex<System>,
    pub app_handle: tauri::AppHandle,
    pub file_watcher: FileWatcherService,
    pub log_watcher: LogWatcherService,
    pub discord_bridge: Arc<DiscordBridgeService>,
    pub ase_discord_bridge: Arc<AseDiscordBridgeService>,
    pub player_intelligence: Arc<PlayerIntelligenceService>,
    pub plugin_manager: Arc<PluginManagerService>,
    pub anti_cheat: Arc<AntiCheatService>,
    pub scheduler: Arc<SchedulerService>,
    pub cross_chat: Arc<CrossChatService>,
    pub advanced_config: Arc<AdvancedConfigService>,
    pub mod_watchdog: Arc<ModWatchdogService>,
}

fn show_main_window_and_focus(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        #[cfg(windows)]
        if let Ok(hwnd) = window.hwnd() {
            unsafe {
                use windows_sys::Win32::UI::WindowsAndMessaging::{
                    SetForegroundWindow, ShowWindow, SW_RESTORE,
                };
                ShowWindow(hwnd.0 as _, SW_RESTORE);
                SetForegroundWindow(hwnd.0 as _);
            }
        }
    } else if let Some(splash) = app.get_webview_window(startup::SPLASH_WINDOW_LABEL) {
        let _ = splash.show();
        let _ = splash.set_focus();
    } else if app.try_state::<AppState>().is_some() {
        // Ultra-Low RAM Tray Mode suspended/destroyed the WebView; recreate it cleanly.
        let (disable_gpu, is_admin) = app
            .try_state::<startup::StartupState>()
            .map(|st| (st.disable_gpu, st.is_admin))
            .unwrap_or((false, false));
        let h = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Err(e) = create_main_window_resilient(&h, disable_gpu, is_admin, true) {
                eprintln!("⚠️ Failed to restore main window from Ultra-Low RAM Tray Mode: {}", e);
            }
        });
    }
}

fn setup_system_tray(app: &mut tauri::App) -> bool {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let app_handle = app.handle().clone();
    let show_i = match MenuItem::with_id(&app_handle, "show", "Show Manager", true, None::<&str>) {
        Ok(item) => item,
        Err(e) => {
            eprintln!("⚠️ Failed to create tray Show item: {}", e);
            return false;
        }
    };
    let notifs_i = match MenuItem::with_id(&app_handle, "notifications", "Notifications & Reminders", true, None::<&str>) {
        Ok(item) => item,
        Err(e) => {
            eprintln!("⚠️ Failed to create tray Notifications item: {}", e);
            return false;
        }
    };
    let summary_i = match MenuItem::with_id(&app_handle, "daily_summary", "Send Daily Summary Now", true, None::<&str>) {
        Ok(item) => item,
        Err(e) => {
            eprintln!("⚠️ Failed to create tray Summary item: {}", e);
            return false;
        }
    };
    let separator_i = PredefinedMenuItem::separator(&app_handle).ok();
    let quit_i = match MenuItem::with_id(&app_handle, "quit", "Quit", true, None::<&str>) {
        Ok(item) => item,
        Err(e) => {
            eprintln!("⚠️ Failed to create tray Quit item: {}", e);
            return false;
        }
    };
    let menu = match &separator_i {
        Some(sep) => Menu::with_items(&app_handle, &[&show_i, &notifs_i, &summary_i, sep, &quit_i]),
        None => Menu::with_items(&app_handle, &[&show_i, &notifs_i, &summary_i, &quit_i]),
    };
    let menu = match menu {
        Ok(m) => m,
        Err(e) => {
            eprintln!("⚠️ Failed to build tray menu: {}", e);
            return false;
        }
    };

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .on_menu_event(|app: &tauri::AppHandle, event| match event.id.as_ref() {
            "quit" => {
                if let Some(app_win) = app.get_webview_window("main") {
                    let _ = app_win;
                    startup::capture_and_save_main_window_state(app);
                }
                request_force_exit();
                crate::utils::single_instance::cleanup_active_runtime(
                    &crate::utils::single_instance::default_runtime_dir(),
                );
                app.exit(0);
            }
            "show" => {
                show_main_window_and_focus(app);
            }
            "notifications" => {
                show_main_window_and_focus(app);
                let _ = app.emit("navigate-to", "/settings?tab=notifications");
            }
            "daily_summary" => {
                let h = app.clone();
                tauri::async_runtime::spawn(async move {
                    crate::services::notifications::NotificationService::trigger_daily_summary(&h, true).await;
                });
            }
            _ => {}
        })
        .on_tray_icon_event(|tray: &tauri::tray::TrayIcon, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                show_main_window_and_focus(app);
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    } else {
        eprintln!("⚠️ Default window icon unavailable for tray; attempting tray creation without icon.");
    }

    match builder.build(app) {
        Ok(_) => true,
        Err(e) => {
            eprintln!("⚠️ Failed to register system tray icon (continuing without tray): {}", e);
            false
        }
    }
}

fn is_another_manager_running() -> bool {
    let my_pid = std::process::id();
    let my_name = std::env::current_exe()
        .ok()
        .and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_lowercase()))
        .unwrap_or_else(|| "asa-server-manager".to_string());

    let sys = sysinfo::System::new_with_specifics(
        sysinfo::RefreshKind::new().with_processes(sysinfo::ProcessRefreshKind::new()),
    );
    sys.processes().iter().any(|(&pid, proc_info)| {
        if pid.as_u32() == my_pid {
            return false;
        }
        let pname = proc_info.name().to_string_lossy().to_lowercase();
        pname == my_name
            || pname.contains("asa-server-manager")
            || pname.contains("ark server manager")
            || pname.contains("ark.server.manager")
    })
}

fn clean_stale_webview_locks(dir: &std::path::Path) {
    if is_another_manager_running() {
        return;
    }
    let candidates = [
        dir.to_path_buf(),
        dir.join("EBWebView"),
        dir.join("EBWebView").join("Default"),
    ];
    for base in candidates {
        if !base.exists() {
            continue;
        }
        for lock_name in ["SingletonLock", "SingletonCookie", "SingletonSocket"] {
            let p = base.join(lock_name);
            if p.exists() {
                if let Err(e) = std::fs::remove_file(&p) {
                    eprintln!("⚠️ Could not clear stale WebView lock {:?}: {}", p, e);
                }
            }
        }
    }
}

fn ensure_writable_dir(dir: &std::path::Path) -> bool {
    if std::fs::create_dir_all(dir).is_err() {
        return false;
    }
    let probe = dir.join(format!(".sm_write_probe_{}", std::process::id()));
    match std::fs::File::create(&probe) {
        Ok(_) => {
            let _ = std::fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

fn build_main_window_attempt(
    app: &tauri::AppHandle,
    base_cfg: &tauri::utils::config::WindowConfig,
    data_dir_override: Option<std::path::PathBuf>,
    browser_args_override: Option<&str>,
) -> tauri::Result<tauri::WebviewWindow> {
    if let Some(existing) = app.get_webview_window(&base_cfg.label) {
        let _ = existing.destroy();
    }

    // Keep the native HWND hidden until splash completes and React confirms first paint.
    let mut cfg = base_cfg.clone();
    cfg.visible = false;
    startup::restore_window_geometry(app, &mut cfg);

    let mut builder = tauri::webview::WebviewWindowBuilder::from_config(app, &cfg)?;
    if let Some(dir) = data_dir_override {
        builder = builder.data_directory(dir);
    }
    if let Some(args) = browser_args_override {
        builder = builder.additional_browser_args(args);
    }

    let window = builder.build()?;
    Ok(window)
}

#[cfg(windows)]
fn parse_webview2_pv_from_reg_output(stdout: &str) -> bool {
    for line in stdout.lines() {
        let trimmed = line.trim();
        if !trimmed.to_ascii_lowercase().starts_with("pv") {
            continue;
        }
        if let Some(ver) = trimmed.split_whitespace().last() {
            if !ver.is_empty() && ver != "0.0.0.0" && ver.chars().next().is_some_and(|c| c.is_ascii_digit()) {
                return true;
            }
        }
    }
    false
}

#[cfg(windows)]
fn is_webview2_runtime_available() -> bool {
    use crate::platform::CommandNoWindowExt;

    const WEBVIEW2_REG_KEYS: &[&str] = &[
        r"HKLM\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
        r"HKLM\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
        r"HKCU\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
    ];

    for key in WEBVIEW2_REG_KEYS {
        let mut cmd = std::process::Command::new("reg");
        cmd.no_window().args(["query", key, "/v", "pv"]);
        if let Ok(output) = cmd.output() {
            if output.status.success() {
                let text = String::from_utf8_lossy(&output.stdout);
                if parse_webview2_pv_from_reg_output(&text) {
                    return true;
                }
            }
        }
    }

    // Fallback: inspect standard EdgeWebView Application directories directly
    let base_vars = ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"];
    for var in base_vars {
        if let Ok(base) = std::env::var(var) {
            let app_dir = std::path::PathBuf::from(base)
                .join("Microsoft")
                .join("EdgeWebView")
                .join("Application");
            if let Ok(entries) = std::fs::read_dir(&app_dir) {
                for entry in entries.flatten() {
                    if entry.path().join("msedgewebview2.exe").exists() {
                        return true;
                    }
                }
            }
        }
    }

    false
}

#[cfg(windows)]
fn ensure_webview2_runtime_available() -> tauri::Result<()> {
    if is_webview2_runtime_available() {
        return Ok(());
    }

    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        MessageBoxW, IDYES, MB_ICONWARNING, MB_TOPMOST, MB_YESNO, SW_SHOW,
    };

    let title: Vec<u16> = OsStr::new("ARK Server Manager - WebView2 Runtime Required")
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let body_text = "Microsoft Edge WebView2 Runtime was not found on this PC.\n\n\
This commonly happens when running a standalone/direct download instead of the setup installer.\n\n\
Click Yes to open Microsoft's official WebView2 Runtime download page, or run the ARK Server Manager setup installer.";
    let body: Vec<u16> = OsStr::new(body_text)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    STARTUP_DIALOG_SHOWN.store(true, Ordering::SeqCst);
    let choice = unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            body.as_ptr(),
            title.as_ptr(),
            MB_YESNO | MB_ICONWARNING | MB_TOPMOST,
        )
    };
    if choice == IDYES {
        let op: Vec<u16> = OsStr::new("open").encode_wide().chain(std::iter::once(0)).collect();
        let url: Vec<u16> = OsStr::new("https://go.microsoft.com/fwlink/p/?LinkId=2124703")
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                op.as_ptr(),
                url.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOW,
            );
        }
    }

    Err(tauri::Error::AssetNotFound(
        "Microsoft Edge WebView2 Runtime is not installed".into(),
    ))
}

fn create_main_window_resilient(
    app: &tauri::AppHandle,
    disable_gpu: bool,
    is_admin: bool,
    show_native_dialog_on_error: bool,
) -> tauri::Result<()> {
    #[cfg(windows)]
    ensure_webview2_runtime_available()?;

    let base_cfg = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == "main")
        .cloned()
        .ok_or_else(|| tauri::Error::AssetNotFound("main window config missing".into()))?;

    let local_data_root = app
        .path()
        .app_local_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("com.ark.asaservermanager"));
    let _ = ensure_writable_dir(&local_data_root);
    // Avoid touching WebView2 lock files if the splash window is already running in this folder.
    if app.get_webview_window(startup::SPLASH_WINDOW_LABEL).is_none() {
        clean_stale_webview_locks(&local_data_root);
    }

    let primary_args = startup::resolve_primary_browser_args(app, disable_gpu);

    // Attempt 1: Standard primary WebView2 data directory (preserves user localStorage).
    let first_err = match build_main_window_attempt(
        app,
        &base_cfg,
        None,
        Some(&primary_args),
    ) {
        Ok(_) => {
            log::info!("Main window initialized with primary WebView profile.");
            return Ok(());
        }
        Err(err) => err,
    };

    eprintln!(
        "⚠️ Primary WebView initialization failed (admin={}): {}. Retrying with isolated recovery profile...",
        is_admin, first_err
    );
    log::warn!(
        "Primary WebView initialization failed (admin={}): {}",
        is_admin, first_err
    );

    let gpu_safe_args = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,AudioServiceOutOfProcess,HardwareMediaKeyHandling,MediaSessionService --disable-speech-api --disable-gpu";
    let no_sandbox_args = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,AudioServiceOutOfProcess,HardwareMediaKeyHandling,MediaSessionService --disable-speech-api --disable-gpu --no-sandbox";

    let isolated_sub = if is_admin { "webview2-elevated" } else { "webview2-recovery" };
    let isolated_dir = local_data_root.join(isolated_sub);
    if ensure_writable_dir(&isolated_dir) {
        clean_stale_webview_locks(&isolated_dir);
        std::thread::sleep(std::time::Duration::from_millis(150));

        // Attempt 2: Isolated WebView2 user data folder (resolves Medium-vs-High IL EBWebView ACL/lock conflicts)
        if build_main_window_attempt(
            app,
            &base_cfg,
            Some(isolated_dir.clone()),
            Some(gpu_safe_args),
        )
        .is_ok()
        {
            log::info!("Main window recovered using isolated profile {:?}.", isolated_dir);
            return Ok(());
        }

        // Attempt 3: Isolated profile with --no-sandbox for restrictive Administrator token policies
        clean_stale_webview_locks(&isolated_dir);
        std::thread::sleep(std::time::Duration::from_millis(150));
        if build_main_window_attempt(
            app,
            &base_cfg,
            Some(isolated_dir.clone()),
            Some(no_sandbox_args),
        )
        .is_ok()
        {
            log::info!("Main window recovered using isolated no-sandbox profile {:?}.", isolated_dir);
            return Ok(());
        }
    }

    // Attempt 4: Emergency writable temp profile if %LOCALAPPDATA% is blocked/read-only under UAC.
    let temp_dir = std::env::temp_dir().join(format!("ark-server-manager-webview-{}", std::process::id()));
    if ensure_writable_dir(&temp_dir) {
        std::thread::sleep(std::time::Duration::from_millis(150));
        if build_main_window_attempt(
            app,
            &base_cfg,
            Some(temp_dir.clone()),
            Some(no_sandbox_args),
        )
        .is_ok()
        {
            log::info!("Main window recovered using emergency temp profile {:?}.", temp_dir);
            return Ok(());
        }
    }

    let detail = format!(
        "Failed to open application window (admin={}). WebView2 could not initialize at '{}'. Error: {}\n\nTry:\n1. Installing/repairing Microsoft Edge WebView2 Runtime\n2. Checking Task Manager for stuck msedgewebview2.exe processes\n3. Launching with --disable-gpu",
        is_admin,
        local_data_root.display(),
        first_err
    );
    log::error!("{}", detail);
    if show_native_dialog_on_error {
        STARTUP_DIALOG_SHOWN.store(true, Ordering::SeqCst);
        #[cfg(windows)]
        show_startup_error_dialog("ASA Server Manager - Startup Error", &detail);
    }
    Err(first_err)
}

#[cfg(windows)]
fn show_startup_error_dialog(title: &str, body: &str) {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};

    let wide_title: Vec<u16> = OsStr::new(title).encode_wide().chain(std::iter::once(0)).collect();
    let wide_body: Vec<u16> = OsStr::new(body).encode_wide().chain(std::iter::once(0)).collect();
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            wide_body.as_ptr(),
            wide_title.as_ptr(),
            MB_OK | MB_ICONERROR,
        );
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run(safe_mode: bool) -> tauri::Result<()> {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(crate::commands::server_organization::init())
        .on_window_event(|window, event| {
            match event {
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    if window.label() == startup::SPLASH_WINDOW_LABEL {
                        let app_handle = window.app_handle().clone();
                        if let Some(st) = app_handle.try_state::<startup::StartupState>() {
                            if st.is_in_error() || FORCE_EXIT.load(Ordering::SeqCst) {
                                request_force_exit();
                                crate::utils::single_instance::cleanup_active_runtime(
                                    &crate::utils::single_instance::default_runtime_dir(),
                                );
                                app_handle.exit(0);
                                return;
                            }
                        }
                        api.prevent_close();
                        return;
                    }
                    if window.label() == "main" {
                        startup::capture_and_save_main_window_state(window.app_handle());
                    }
                    if FORCE_EXIT.load(Ordering::SeqCst) {
                        return;
                    }
                    let app_handle = window.app_handle().clone();
                    let state = match app_handle.try_state::<AppState>() {
                        Some(s) => s,
                        None => return,
                    };

                    let (minimize_to_tray, ultra_low_ram_tray) = {
                        if let Ok(db_guard) = state.db.lock() {
                            if let Ok(conn) = db_guard.get_connection() {
                                let min = conn
                                    .query_row(
                                        "SELECT value FROM settings WHERE key = 'start_minimized_to_tray'",
                                        [],
                                        |row| row.get::<_, String>(0),
                                    )
                                    .map(|v| v == "true")
                                    .unwrap_or(false);
                                let eco = conn
                                    .query_row(
                                        "SELECT value FROM settings WHERE key = 'eco_mode_enabled'",
                                        [],
                                        |row| row.get::<_, String>(0),
                                    )
                                    .map(|v| v == "true")
                                    .unwrap_or(false);
                                let ultra = conn
                                    .query_row(
                                        "SELECT value FROM settings WHERE key = 'ultra_low_ram_tray'",
                                        [],
                                        |row| row.get::<_, String>(0),
                                    )
                                    .map(|v| v == "true")
                                    .unwrap_or(false);
                                (min, ultra || eco)
                            } else {
                                (false, false)
                            }
                        } else {
                            (false, false)
                        }
                    };

                    if minimize_to_tray {
                        if ultra_low_ram_tray || commands::system::is_eco_mode_active() {
                            // Ultra-Low RAM Tray Mode: destroy the WebView window so all
                            // msedgewebview2.exe processes exit (total RAM drops well below 50 MB)
                            // while all Rust background services stay alive.
                            println!("💤 [Ultra-Low RAM Tray Mode] Suspending WebView window to minimize RAM...");
                            tauri::async_runtime::spawn_blocking(
                                commands::system::trim_process_tree_working_set,
                            );
                        } else {
                            let _ = window.hide();
                            api.prevent_close();
                            tauri::async_runtime::spawn_blocking(
                                commands::system::trim_process_tree_working_set,
                            );
                        }
                    } else {
                        println!("🚪 Application closing — keeping running server processes active in background...");
                    }
                }
                tauri::WindowEvent::Resized(_) => {
                    if window.label() == "main" && window.is_minimized().unwrap_or(false) {
                        tauri::async_runtime::spawn_blocking(
                            commands::system::trim_process_tree_working_set,
                        );
                    }
                }
                tauri::WindowEvent::Destroyed => {
                    if window.label() == "main" {
                        crate::utils::single_instance::set_window_ready(false);
                    }
                }
                _ => {}
            }
        })
        .setup(move |app| {
            #[cfg(windows)]
            crate::services::notifications::NotificationService::set_windows_process_aumid(
                &app.config().identifier,
            );
            // Check for Admin Privileges (Windows)
            let is_admin = crate::utils::admin_check::is_app_elevated();
            #[cfg(windows)]
            {
                if is_admin {
                    println!("✅ Application running with Administrator privileges.");
                } else {
                    println!("⚠️ Application running without Administrator privileges. Some features may prompt or be limited.");
                }
            }

            // Build the Native System Tray icon (non-fatal if shell tray is temporarily unavailable)
            let tray_ready = setup_system_tray(app);

            // Only start minimized to tray when explicitly invoked with `--minimized` / `-m`
            // (e.g., Windows boot autostart). Manual / Administrator launches always show the splash then main window.
            let args: Vec<String> = std::env::args().collect();
            let disable_gpu = args.iter().any(|arg| arg == "--disable-gpu");
            let requested_minimized = args.iter().any(|arg| arg == "--minimized" || arg == "-m");

            let start_minimized = requested_minimized && tray_ready;
            if requested_minimized && !tray_ready {
                eprintln!("⚠️ Tray icon could not be created; keeping main window visible on startup.");
            }
            if start_minimized {
                println!("🚀 Launching minimized to tray as requested.");
            }

            let app_version = app.package_info().version.to_string();
            app.manage(startup::StartupState::new(
                app_version,
                safe_mode,
                disable_gpu,
                start_minimized,
                is_admin,
            ));

            // Wire secondary-instance IPC wake-up to focus main window (or splash while initializing).
            let focus_handle = app.handle().clone();
            crate::utils::single_instance::set_focus_handler(move || {
                let h = focus_handle.clone();
                let _ = focus_handle.run_on_main_thread(move || {
                    show_main_window_and_focus(&h);
                });
            });

            // Wire elevated takeover handler so an Administrator launch cleanly replaces a standard-user instance
            let shutdown_handle = app.handle().clone();
            crate::utils::single_instance::set_shutdown_handler(move || {
                request_force_exit();
                crate::utils::single_instance::set_window_ready(false);
                let h = shutdown_handle.clone();
                let _ = shutdown_handle.run_on_main_thread(move || {
                    for (_, window) in h.webview_windows() {
                        let _ = window.destroy();
                    }
                    crate::utils::single_instance::cleanup_active_runtime(
                        &crate::utils::single_instance::default_runtime_dir(),
                    );
                    h.exit(0);
                });
            });

            // Show the compact floating WPS-style splash window immediately before DB/state work.
            if !start_minimized {
                let local_data_root = app
                    .path()
                    .app_local_data_dir()
                    .unwrap_or_else(|_| std::env::temp_dir().join("com.ark.asaservermanager"));
                let _ = ensure_writable_dir(&local_data_root);
                clean_stale_webview_locks(&local_data_root);

                #[cfg(windows)]
                let can_show_splash = is_webview2_runtime_available();
                #[cfg(not(windows))]
                let can_show_splash = true;

                if can_show_splash {
                    if let Err(e) = startup::create_splash_window(app.handle(), disable_gpu) {
                        log::warn!("⚠️ Failed to create splash window ({}); falling back to direct startup.", e);
                    }
                }
            }

            start_critical_initialization(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Startup splash commands
            startup::get_startup_state,
            startup::report_main_ready,
            startup::finish_splash_transition,
            startup::retry_startup,
            startup::open_startup_logs,
            startup::exit_startup,
            // System commands
            // System commands
            commands::notifications::get_notification_preferences,
            commands::notifications::save_notification_preferences,
            commands::notifications::get_notifications,
            commands::notifications::mark_notification_read,
            commands::notifications::mark_all_notifications_read,
            commands::notifications::clear_notifications,
            commands::notifications::emit_global_notification,
            commands::notifications::send_test_notification,
            commands::notifications::preview_daily_summary,
            commands::notifications::trigger_daily_summary_now,
            commands::notifications::get_reminders,
            commands::notifications::create_reminder,
            commands::notifications::update_reminder,
            commands::notifications::toggle_reminder,
            commands::notifications::delete_reminder,
            commands::system::get_system_info,
            commands::system::get_install_system_specs,
            commands::system::check_app_update,
            commands::system::install_app_update,
            commands::system::select_folder,
            commands::system::select_file, // <-- New Command
            commands::system::save_file_dialog,
            commands::system::select_plugin_zip,
             commands::system::get_setting,
             commands::system::set_setting,
             commands::system::run_diagnostics,
             commands::system::install_steamcmd,
             commands::system::set_startup_shortcut,
             commands::system::set_startup_task_scheduler,
             commands::system::get_auto_start_config,
             commands::system::set_auto_start_config,
             commands::system::set_server_startup_config,
            commands::system::get_player_counts,
             commands::system::get_app_logs_dir,
            commands::system::rollback_to_version,
            commands::system::uninstall_application,
            commands::system::validate_steamcmd_path,
            commands::system::get_steamcmd_dir,
            // Server commands
            commands::server::get_all_servers,
            commands::server::update_server_status_in_db,
            commands::server::get_server_by_id,
            commands::server::sync_server_from_ini,
            commands::server::get_server_version,
            commands::server::get_latest_server_version,
            commands::server::install_server,
            commands::server::start_server,
            commands::server::start_server_no_mods,
            commands::server::start_servers_staggered,
            commands::server::stop_server,
            commands::server::force_stop_server,
            commands::server::restart_server,
            commands::server::delete_server,
            commands::server::check_server_has_saves,
            commands::server::update_server,
            commands::server::update_server_settings,
            commands::server::clone_server,
            commands::server::transfer_settings,
            commands::server::extract_save_data,
            commands::server::check_server_reachability,
            commands::server::get_server_logs,
            commands::server::import_server,
            commands::server::preview_import_settings,
            commands::server::show_server_console,
            commands::server::toggle_automation,
            commands::server::debug_database_check, // <-- New Command
            commands::server::repair_steamcmd,
            commands::server::clear_steamcmd_cache,
            commands::server::cancel_installation,
            commands::server::get_steamcmd_health,
            commands::server::check_port_conflicts,
            commands::server::get_server_visibility_status,
            commands::server::move_server, // <-- New Command
            commands::server::clear_mod_cache,
            commands::server::diagnose_mod_loading,
            commands::server::diagnose_server_crash,
            commands::server::repair_and_recover_server,
            commands::server::set_auto_update,
            commands::server::set_update_on_start,
            commands::server::get_server_update_settings,
            commands::server::get_all_servers_update_settings,
            commands::server::get_official_maps,
            commands::server::sync_official_maps,
            commands::import::import_non_dedicated_save, // <-- New Command
            // Mod commands
            commands::mods::search_mods,
            commands::mods::get_mod_description,
            commands::mods::install_mod,
            commands::mods::uninstall_mod,
            commands::mods::get_installed_mods,
            commands::mods::update_mod_order,
            commands::mods::toggle_mod,
            commands::mods::toggle_all_mods,
            commands::mods::verify_mod_integrity,
            commands::mods::validate_mod_ids,
            commands::mods::generate_mod_config,
            commands::mods::apply_mods_to_server,
            commands::mods::get_mod_install_instructions,
            commands::mods::hardcore_retry_mods,
            commands::mods::copy_mods_to_server,
            commands::mods::verify_curseforge_key,
            commands::mods::get_mod_categories,
            commands::mods::get_mod_screenshots,
            // Modpack & Conflict Scanner commands
            commands::mods::check_mod_conflicts,
            commands::mods::export_modpack,
            commands::mods::import_modpack,
            commands::mods::sync_banlist,
            commands::mods::check_server_mod_updates,
            commands::mods::push_mod_updates,
            // Config commands
            commands::config::read_config,
            commands::config::save_config,
            commands::config::load_server_config,
            commands::config::backup_config,
            commands::config::restore_config,
            commands::config::list_config_backups,
            // Config generator commands
            commands::config::get_map_profiles,
            commands::config::get_map_profile,
            commands::config::preview_game_user_settings,
            commands::config::preview_game_ini,
            commands::config::generate_startup_command,
            commands::config::apply_map_profile_to_config,
            commands::config::write_server_configs,
            commands::config::backup_all_configs,
            commands::config::get_default_config,
            // Cluster commands
            commands::cluster::create_cluster,
            commands::cluster::scan_existing_clusters,
            commands::cluster::update_cluster,
            commands::cluster::get_clusters,
            commands::cluster::delete_cluster,
            commands::cluster::add_server_to_cluster,
            commands::cluster::remove_server_from_cluster,
            commands::cluster::validate_cluster_path,
            commands::cluster::get_cluster_status,
            commands::cluster::start_cluster,
            commands::cluster::stop_cluster,
            commands::cluster::restart_cluster,
            commands::cluster::toggle_cluster_cross_chat,
            commands::cluster::get_cluster_cross_chat_status,
            commands::cluster::get_cluster_cross_chat_config,
            commands::cluster::save_cluster_cross_chat_config,
            commands::cluster::apply_lacc_mod_to_cluster,
            commands::cluster::install_crosschat_ascended_plugin,
            commands::cluster::test_mysql_connection,
            commands::cluster::validate_cluster_configuration,
            // Cluster Topology & Operations commands
            commands::cluster_ops::diagnose_cluster_health,
            commands::cluster_ops::apply_cluster_health_fix,
            commands::cluster_ops::preview_cluster_sync,
            commands::cluster_ops::apply_cluster_sync,
            commands::cluster_ops::create_cluster_backup,
            commands::cluster_ops::list_cluster_backups,
            commands::cluster_ops::preview_cluster_backup_restore,
            commands::cluster_ops::restore_cluster_backup,
            commands::cluster_ops::start_cluster_rolling_restart,
            commands::cluster_ops::control_cluster_rolling_restart,
            commands::cluster_ops::get_cluster_rolling_restart_status,
            commands::cluster_ops::save_custom_map_thumbnail,
            commands::cluster_ops::remove_custom_map_thumbnail,
            commands::cluster_ops::get_custom_map_thumbnails,
            commands::cluster_ops::save_cluster_ui_layout,
            commands::cluster_ops::get_cluster_ui_layout,
            commands::rcon::rcon_connect,
            commands::rcon::rcon_disconnect,
            commands::rcon::rcon_send_command,
            commands::rcon::rcon_get_players,
            commands::rcon::rcon_broadcast,
            commands::rcon::rcon_kick_player,
            commands::rcon::rcon_ban_player,
            commands::rcon::rcon_unban_player,
            commands::rcon::rcon_save_world,
            commands::rcon::rcon_destroy_wild_dinos,
            commands::rcon::rcon_set_time,
            commands::rcon::rcon_message_player,
            commands::rcon::rcon_is_connected,
            commands::rcon::start_log_stream,
            commands::rcon::stop_log_stream,
            commands::rcon::rcon_execute_cluster_command,
            commands::rcon::rcon_validate_save,
            commands::rcon::rcon_resolve_player_ids,
            // Discord panel commands
            commands::discord_panel::get_cluster_servers_health,
            commands::discord_panel::get_active_players,
            commands::discord_panel::get_discord_bridge_status,
            // Guardian commands
            services::guardian::get_server_health,
            services::guardian::get_all_server_health,
            services::guardian::set_auto_restart,
            services::guardian::get_crash_log,
            services::guardian::register_server_pid,
            // Player Intelligence commands
            commands::player::get_player_stats,
            commands::player::get_all_players,
            commands::player::get_player_sessions,
            commands::player::update_player_notes,
            commands::player::set_player_whitelist,
            commands::player::set_player_ban,
            commands::player::record_player_session,
            commands::player::search_players,
             // Plugin commands
             commands::plugin::check_plugin_status,
             commands::plugin::check_asa_api_installed,
             commands::plugin::install_asa_api,
             commands::plugin::get_plugin_directory,
             commands::plugin::import_plugin_archive,
             commands::plugin::scan_plugins,
             commands::plugin::uninstall_plugin,
             commands::plugin::toggle_plugin,
             commands::plugin::set_all_plugins_enabled,
             commands::plugin::open_plugin_folder,
             commands::plugin::create_default_plugin,
             commands::plugin::toggle_api_loader,
                 // Chat Translator Commands
              commands::chat_translator::get_translator_config,
              commands::chat_translator::save_translator_config,
              commands::chat_translator::get_translator_player_prefs,
              commands::chat_translator::save_translator_player_pref,
              commands::chat_translator::delete_translator_player_pref,
              commands::chat_translator::get_translator_stats,
              commands::chat_translator::reset_translator_stats,
              commands::chat_translator::install_translator_plugin,
              commands::chat_translator::uninstall_translator_plugin,
            // File Manager commands
            commands::file_manager::read_directory,
            commands::file_manager::read_file_content,
            commands::file_manager::write_file_content,
            commands::file_manager::get_parent_directory,
            commands::file_manager::get_disks,
            commands::file_manager::create_directory,
            commands::file_manager::rename_item,
            commands::file_manager::delete_item,
            commands::file_manager::open_in_explorer,
            // Firewall commands
            commands::firewall::get_all_servers_firewall_status,
            commands::firewall::get_firewall_status,
            commands::firewall::create_firewall_rules,
            commands::firewall::remove_firewall_rules,
            commands::firewall::create_all_firewall_rules,
            commands::firewall::get_all_ase_servers_firewall_status,
            commands::firewall::get_ase_firewall_status,
            commands::firewall::create_ase_firewall_rules,
            commands::firewall::remove_ase_firewall_rules,
            commands::firewall::create_all_ase_firewall_rules,
            commands::firewall::configure_ase_firewall,
            commands::firewall::configure_firewall,
            // Manual port commands
            commands::firewall::check_manual_port_status,
            commands::firewall::create_manual_firewall_rule,
            commands::firewall::remove_manual_firewall_rule,
            commands::firewall::create_manual_firewall_rules,
            // System commands
            commands::system::optimize_memory,
            commands::system::set_process_priority,
            commands::system::toggle_eco_mode,
            commands::system::request_admin_privileges, // <-- New Command
            commands::system::get_platform_info,
            
            // Hardware commands
            commands::hardware::get_cpu_topology,
            commands::hardware::get_hardware_allocation,
            commands::hardware::save_hardware_allocation,
            // Anti-Cheat commands
            commands::anti_cheat::get_anti_cheat_config,
            commands::anti_cheat::save_anti_cheat_config,
            commands::anti_cheat::get_anti_cheat_logs,

            // Cross Chat Commands
             commands::cross_chat::enable_cross_chat,
             commands::cross_chat::disable_cross_chat,
             commands::cross_chat::is_cross_chat_enabled,

             // Advanced Config
             commands::advanced_config::get_event_profiles,
             commands::advanced_config::save_event_profile,
             commands::advanced_config::activate_event_profile,
             commands::advanced_config::get_transfer_policy,
             commands::advanced_config::save_transfer_policy,

             utils::admin_check::check_is_admin,

             // Discord Bridge Commands
             commands::discord::save_discord_bridge_config,
             commands::discord::get_discord_bridge_config,
             commands::discord::start_discord_bridge,
             commands::discord::stop_discord_bridge,
             commands::discord::test_discord_bridge_connection,
             commands::discord::generate_bot_invite_url,
             commands::discord::get_discord_player_links,
             commands::discord::unlink_discord_player,
             commands::discord::send_discord_status_update,
             commands::discord::get_discord_rate_limit_config,
             commands::discord::set_discord_rate_limit_config,
             commands::discord::get_discord_audit_logs,
             commands::discord::clear_discord_audit_logs,
             commands::discord::get_discord_diagnostics,
             commands::discord::trigger_discord_setup,
             commands::discord::refresh_discord_dashboard,
             commands::discord::measure_discord_gateway_ping,
             commands::discord::send_discord_hub_message,

             // AI Agent Commands
             commands::ai::ai_chat,
             commands::ai::ai_chat_stream,
             commands::ai::lmstudio_list_models,

             // Tribe Log Commands
              commands::tribe_log::get_tribe_logs,

              // Community Commands
              commands::community::get_support_tickets,
              commands::community::update_ticket_status,
              commands::community::get_discord_users,
              commands::community::add_player_points,

              // Local Backup Commands
              commands::backup::create_backup,
              commands::backup::get_backups,
              commands::backup::restore_backup,
            commands::backup::safety::preview_restore,
            commands::backup::safety::apply_restore,
              commands::backup::delete_backup,
              commands::backup::verify_backup,
              commands::backup::get_backup_contents,
              commands::backup::cleanup_old_backups,
              commands::backup::get_backup_policy,
              commands::backup::save_backup_policy,
              commands::backup::update_backup_label,
              commands::backup::update_backup_notes,
              commands::backup::toggle_backup_protection,
              // Cloud Backup Sync Commands
              commands::cloud_backup::get_cloud_backup_config,
              commands::cloud_backup::save_cloud_backup_config,
              commands::cloud_backup::test_cloud_backup_connection,
              commands::cloud_backup::upload_backup_to_cloud,
              commands::cloud_backup::list_cloud_backups,
              commands::cloud_backup::download_cloud_backup,
              // Binary Save Inspector & Granular Restore Commands
              commands::save_inspector::inspect_server_saves,
              commands::save_inspector::list_backup_save_entries,
              commands::save_inspector::restore_backup_save_entry,
              // LAN Web Remote Panel Commands
              commands::web_panel::get_web_panel_status,
              commands::web_panel::save_web_panel_config,
              commands::web_panel::regenerate_web_panel_token,

              // Mod Watchdog Commands
             commands::watchdog::get_watchdog_config,
             commands::watchdog::set_watchdog_config,

             // ASA Scheduler Commands
             commands::scheduler::get_scheduled_tasks,
             commands::scheduler::create_scheduled_task,
             commands::scheduler::toggle_scheduled_task,
             commands::scheduler::delete_scheduled_task,
             commands::scheduler::update_task_last_run,
             commands::scheduler::get_scheduler_settings,
             commands::scheduler::save_scheduler_settings,
             commands::routines::get_routines,
             commands::routines::save_routine,
             commands::routines::delete_routine,
             commands::routines::set_routine_enabled,
             commands::routines::run_routine_now,
             commands::routines::cancel_routine,
             commands::routines::get_running_routines,

             // ═══ ASE Module Commands ═══
             // ASE Server commands
             ase::commands::server::get_ase_servers,
             ase::commands::server::get_ase_server_by_id,
             ase::commands::server::create_ase_server,
             ase::commands::server::delete_ase_server,
             ase::commands::server::update_ase_server,
             ase::commands::server::install_ase_server,
             ase::commands::server::update_ase_server_install,
             ase::commands::server::start_ase_server,
             ase::commands::server::stop_ase_server,
             ase::commands::server::force_stop_ase_server,
             ase::commands::server::get_ase_server_status,
             ase::commands::server::get_ase_launch_arguments,
             ase::commands::server::reset_ase_server,
             ase::commands::server::restart_ase_server,
             ase::commands::server::import_ase_server,
             ase::commands::server::clone_ase_server,
             ase::commands::server::transfer_ase_settings,
              ase::commands::server::extract_ase_save_data,
              ase::commands::server::validate_ase_install_path,
              ase::commands::server::run_ase_preflight_check,
              ase::commands::server::diagnose_ase_server_visibility,
              ase::commands::server::join_ase_server,
              ase::commands::server::get_ase_server_version,
              ase::commands::server::get_latest_ase_server_version,
              ase::commands::import::import_ase_save,
              // ASE Mod commands
              ase::commands::mods::search_ase_workshop,
              ase::commands::mods::get_ase_workshop_details,
              ase::commands::mods::download_ase_workshop_mod,
              ase::commands::mods::remove_ase_workshop_mod,
              ase::commands::mods::get_installed_ase_mods,
              ase::commands::mods::update_ase_mod_order,
              ase::commands::mods::toggle_ase_mod,
              ase::commands::mods::force_download_ase_mod,
              ase::commands::mods::force_reinstall_ase_mod,
              ase::commands::mods::validate_ase_mod,
              ase::commands::mods::repair_ase_mod,
              ase::commands::mods::clear_ase_workshop_cache,
              ase::commands::mods::get_ase_workshop_details_batch,
              ase::commands::mods::batch_download_ase_mods,
              // ASE Config commands
               ase::commands::config::read_ase_config,
               ase::commands::config::write_ase_config,
               ase::commands::config::validate_ase_config,
               ase::commands::config::sync_ase_server_from_ini,
              ase::commands::config::get_ase_config_diagnostics,
              crate::services::mod_validator::diagnose_spawn_issues,
             ase::commands::config_advanced::read_ase_ini,
             ase::commands::config_advanced::write_ase_ini,
             ase::commands::config_advanced::read_ase_ini_raw,
             ase::commands::config_advanced::write_ase_ini_raw,
             ase::commands::config_advanced::create_ase_config_backup,
             ase::commands::config_advanced::list_ase_config_backups,
             ase::commands::config_advanced::restore_ase_config_backup,
             // ASE Backup commands
             ase::commands::backup::create_ase_backup,
            ase::commands::backup::create_ase_backup_with_options,
             ase::commands::backup::list_ase_backups,
             ase::commands::backup::restore_ase_backup,
             ase::commands::backup::delete_ase_backup,
             // ASE Cluster commands
             ase::commands::cluster::create_ase_cluster,
             ase::commands::cluster::get_ase_clusters,
             ase::commands::cluster::update_ase_cluster,
             ase::commands::cluster::delete_ase_cluster,
             ase::commands::cluster::add_ase_server_to_cluster,
             ase::commands::cluster::remove_ase_server_from_cluster,
             ase::commands::cluster::get_ase_cluster_status,
             ase::commands::cluster::start_ase_cluster,
             ase::commands::cluster::stop_ase_cluster,
             ase::commands::cluster::restart_ase_cluster,
             ase::commands::cluster::toggle_ase_cluster_cross_chat,
             ase::commands::cluster::get_ase_cluster_cross_chat_status,
             ase::commands::cluster::validate_ase_cluster_configuration,
             // ASE RCON commands
             ase::commands::rcon::connect_ase_rcon,
             ase::commands::rcon::send_ase_rcon,
             ase::commands::rcon::ase_rcon_command,
             ase::commands::rcon::ase_rcon_broadcast,
              // ASE Scheduler commands
              ase::commands::scheduler::get_ase_scheduled_tasks,
              ase::commands::scheduler::create_ase_scheduled_task,
              ase::commands::scheduler::toggle_ase_scheduled_task,
              ase::commands::scheduler::delete_ase_scheduled_task,
              ase::commands::scheduler::get_ase_scheduler_settings,
              ase::commands::scheduler::save_ase_scheduler_settings,

              // ASE Discord commands
              ase::commands::discord::save_ase_discord_config,
              ase::commands::discord::get_ase_discord_config,
              ase::commands::discord::test_ase_discord_webhook,
             ase::commands::discord::save_ase_discord_bridge_config,
             ase::commands::discord::get_ase_discord_bridge_config,
             ase::commands::discord::start_ase_discord_bridge,
             ase::commands::discord::stop_ase_discord_bridge,
             ase::commands::discord::test_ase_discord_bridge_connection,
             ase::commands::discord::send_ase_discord_status_update,
             ase::commands::discord::get_ase_discord_rate_limit_config,
             ase::commands::discord::set_ase_discord_rate_limit_config,
              ase::commands::discord::generate_ase_bot_invite_url,
              // ASE Profile Sync commands
              ase::commands::profile_sync::list_ase_profiles,
              ase::commands::profile_sync::copy_ase_profiles,
              ase::commands::profile_sync::sync_ase_lists,
              // ASE Players commands
              ase::commands::players::get_ase_players,
              ase::commands::players::save_ase_players,
              // ASE Tools commands
              ase::commands::tools::check_ase_api_installed,
              ase::commands::tools::get_installed_ase_plugins,
              ase::commands::tools::get_ase_tribe_logs,
              ase::commands::tools::get_local_ip,
              ase::commands::tools::generate_diagnostics_report,
              // Boost Profile commands (ASA & ASE)
              commands::boost::get_boost_profiles,
              commands::boost::save_boost_profile,
              commands::boost::delete_boost_profile,
              commands::boost::get_active_boost_profile,
              commands::boost::activate_boost_profile,
              commands::boost::deactivate_boost_profile,
              commands::boost::get_ase_boost_profiles,
              commands::boost::save_ase_boost_profile,
              commands::boost::delete_ase_boost_profile,
              commands::boost::get_active_ase_boost_profile,
              commands::boost::activate_ase_boost_profile,
              commands::boost::deactivate_ase_boost_profile,
        ])
        .build(tauri::generate_context!())?
        .run(|app_handle, event| {
            match event {
                tauri::RunEvent::ExitRequested { api, .. } => {
                    // Keep the Rust host alive when Ultra-Low RAM Tray Mode destroys the main WebView.
                    if !FORCE_EXIT.load(Ordering::SeqCst)
                        && app_handle.tray_by_id("main-tray").is_some()
                    {
                        let keep_alive = app_handle
                            .try_state::<AppState>()
                            .and_then(|st| {
                                st.db.lock().ok().and_then(|db| {
                                    db.get_connection().ok().map(|conn| {
                                        let min = conn
                                            .query_row(
                                                "SELECT value FROM settings WHERE key = 'start_minimized_to_tray'",
                                                [],
                                                |r| r.get::<_, String>(0),
                                            )
                                            .map(|v| v == "true")
                                            .unwrap_or(false);
                                        let eco = conn
                                            .query_row(
                                                "SELECT value FROM settings WHERE key = 'eco_mode_enabled'",
                                                [],
                                                |r| r.get::<_, String>(0),
                                            )
                                            .map(|v| v == "true")
                                            .unwrap_or(false);
                                        let ultra = conn
                                            .query_row(
                                                "SELECT value FROM settings WHERE key = 'ultra_low_ram_tray'",
                                                [],
                                                |r| r.get::<_, String>(0),
                                            )
                                            .map(|v| v == "true")
                                            .unwrap_or(false);
                                        min && (eco || ultra || commands::system::is_eco_mode_active())
                                    })
                                })
                            })
                            .unwrap_or(false);
                        if keep_alive {
                            api.prevent_exit();
                            tauri::async_runtime::spawn_blocking(
                                commands::system::trim_process_tree_working_set,
                            );
                        }
                    }
                }
                tauri::RunEvent::Exit => {
                    crate::utils::single_instance::set_window_ready(false);
                    crate::utils::single_instance::cleanup_active_runtime(
                        &crate::utils::single_instance::default_runtime_dir(),
                    );
                }
                _ => {}
            }
        });
    Ok(())
}

/// Runs critical startup stages asynchronously so the native splash stays responsive.
/// Creates the hidden `main` window only after `AppState` is managed so IPC commands never race.
pub(crate) fn start_critical_initialization(app_handle: tauri::AppHandle) {
    let Some(startup) = app_handle.try_state::<startup::StartupState>() else {
        return;
    };
    if !startup.try_begin_init() {
        return;
    }
    let startup_state = startup.inner().clone();
    let disable_gpu = startup_state.disable_gpu;
    let is_admin = startup_state.is_admin;
    let start_minimized = startup_state.start_minimized;

    tauri::async_runtime::spawn(async move {
        let result: Result<(), (String, String)> = async {
            if app_handle.try_state::<AppState>().is_none() {
                // Stage 1: Local storage
                startup_state.emit_progress(&app_handle, "storage", "Preparing local storage...", 1);
                let app_for_dir = app_handle.clone();
                let app_dir = tokio::task::spawn_blocking(move || -> Result<std::path::PathBuf, String> {
                    let dir = app_for_dir
                        .path()
                        .app_data_dir()
                        .map_err(|e| format!("Failed to resolve app data directory: {}", e))?;
                    std::fs::create_dir_all(&dir)
                        .map_err(|e| format!("Failed to create app data directory: {}", e))?;
                    Ok(dir)
                })
                .await
                .map_err(|e| ("storage".to_string(), format!("Storage worker failed: {}", e)))?
                .map_err(|e| ("storage".to_string(), e))?;

                // Stage 2: Database initialization (with retry & corrupted-DB backup/reset)
                startup_state.emit_progress(&app_handle, "database", "Initializing database...", 2);
                let db_dir = app_dir.clone();
                let db = tokio::task::spawn_blocking(move || -> Result<Database, String> {
                    let db_path = db_dir.join("asa_manager.db");
                    let mut db_result = Database::new(db_path.clone());
                    for attempt in 1..=5 {
                        if db_result.is_ok() {
                            break;
                        }
                        if let Err(ref e) = db_result {
                            eprintln!("⚠️ Database init attempt {} failed ({}), retrying...", attempt, e);
                        }
                        std::thread::sleep(std::time::Duration::from_millis(250));
                        db_result = Database::new(db_path.clone());
                    }

                    match db_result {
                        Ok(db) => Ok(db),
                        Err(e) => {
                            println!("❌ Database connection failed: {}", e);
                            println!("⚠️ Attempting to repair by backing up and resetting...");

                            let timestamp = chrono::Local::now().format("%Y%m%d_%H%M%S").to_string();
                            let backup_path = db_dir.join(format!("asa_manager_corrupted_{}.db", timestamp));

                            if let Err(rename_err) = std::fs::rename(&db_path, &backup_path) {
                                eprintln!("Failed to rename corrupted DB: {} (trying copy + remove)", rename_err);
                                let _ = std::fs::copy(&db_path, &backup_path);
                                let _ = std::fs::remove_file(&db_path);
                            } else {
                                println!("✅ Corrupted DB backed up to: {:?}", backup_path);
                            }
                            let _ = std::fs::remove_file(db_dir.join("asa_manager.db-wal"));
                            let _ = std::fs::remove_file(db_dir.join("asa_manager.db-shm"));

                            Database::new(db_path)
                                .map_err(|err| format!("Failed to initialize database after reset: {}", err))
                        }
                    }
                })
                .await
                .map_err(|e| ("database".to_string(), format!("Database worker failed: {}", e)))?
                .map_err(|e| ("database".to_string(), e))?;

                // Stage 3: Essential application state & profile metadata
                startup_state.emit_progress(
                    &app_handle,
                    "state",
                    "Loading server profiles and configuration...",
                    3,
                );
                let ah_state = app_handle.clone();
                let sys = tokio::task::spawn_blocking(move || {
                    let mut sys = System::new();
                    sys.refresh_cpu_all();
                    sys.refresh_memory();
                    sys
                })
                .await
                .map_err(|e| ("state".to_string(), format!("System metrics init failed: {}", e)))?;

                services::official_maps::refresh_dynamic_cache_from_db(&db);

                let file_watcher = FileWatcherService::new(ah_state.clone());
                let log_watcher = LogWatcherService::new(ah_state.clone());
                let player_intelligence = Arc::new(PlayerIntelligenceService::new());
                let plugin_manager = Arc::new(PluginManagerService::new(ah_state.clone()));
                let discord_bridge = Arc::new(DiscordBridgeService::new(
                    ah_state.clone(),
                    player_intelligence.clone(),
                ));
                let ase_discord_bridge = Arc::new(AseDiscordBridgeService::new(
                    ah_state.clone(),
                    player_intelligence.clone(),
                ));
                let rcon_service = RconService::with_app_handle(ah_state.clone());
                let scheduler = Arc::new(SchedulerService::new(ah_state.clone()));
                let anti_cheat = Arc::new(AntiCheatService::new(ah_state.clone()));
                let cross_chat = Arc::new(CrossChatService::with_app_handle(
                    ah_state.clone(),
                    rcon_service.clone(),
                ));
                let advanced_config = Arc::new(AdvancedConfigService::new(ah_state.clone()));
                let mod_watchdog = Arc::new(ModWatchdogService::new(ah_state.clone()));

                app_handle.manage(AppState {
                    db: Mutex::new(db),
                    process_manager: ProcessManager::new(ah_state.clone()),
                    sys: Mutex::new(sys),
                    app_handle: ah_state.clone(),
                    file_watcher,
                    log_watcher,
                    discord_bridge,
                    ase_discord_bridge,
                    player_intelligence: player_intelligence.clone(),
                    plugin_manager,
                    anti_cheat,
                    scheduler,
                    cross_chat,
                    advanced_config,
                    mod_watchdog,
                });

                app_handle.manage(RconState(rcon_service));
                let guardian_service =
                    Arc::new(tokio::sync::Mutex::new(services::guardian::GuardianService::new()));
                app_handle.manage(services::guardian::GuardianState(guardian_service));
                app_handle.manage(player_intelligence);
            }

            // Stage 4: Prepare hidden main WebView window on the UI thread
            startup_state.emit_progress(&app_handle, "window", "Opening dashboard...", 4);
            let has_splash = app_handle
                .get_webview_window(startup::SPLASH_WINDOW_LABEL)
                .is_some();
            let (tx, rx) = tokio::sync::oneshot::channel::<Result<(), String>>();
            let h_win = app_handle.clone();
            app_handle
                .run_on_main_thread(move || {
                    let res = create_main_window_resilient(&h_win, disable_gpu, is_admin, !has_splash)
                        .map_err(|e| e.to_string());
                    let _ = tx.send(res);
                })
                .map_err(|e| ("window".to_string(), format!("Failed to schedule main window: {}", e)))?;

            match rx.await {
                Ok(Ok(())) => {}
                Ok(Err(e)) => return Err(("window".to_string(), e)),
                Err(_) => return Err(("window".to_string(), "Main window creation channel dropped.".to_string())),
            }

            // Stage 5: Wait for main React tree first paint (or reveal immediately when minimized to tray)
            if start_minimized || !has_splash {
                startup_state.emit_main_ready(&app_handle);
                startup::complete_transition_to_main(&app_handle);
            } else {
                startup_state.emit_progress(&app_handle, "window", "Preparing dashboard interface...", 5);
                startup::arm_main_ready_watchdog(&app_handle);
            }

            Ok(())
        }
        .await;

        startup_state.end_init();

        if let Err((stage, err)) = result {
            startup_state.emit_error(&app_handle, &stage, err);
        }
    });
}

/// Starts non-blocking optional background services once the dashboard is ready/revealed.
pub(crate) fn spawn_background_services(app_handle_root: tauri::AppHandle, safe_mode: bool) {
    let aumid_handle = app_handle_root.clone();
    tauri::async_runtime::spawn_blocking(move || {
        crate::services::notifications::NotificationService::ensure_windows_aumid_registered(&aumid_handle);
    });

    if !safe_mode {
        if let Some(state) = app_handle_root.try_state::<AppState>() {
            state.scheduler.start();
            let ac = state.anti_cheat.clone();
            let ah_ac = app_handle_root.clone();
            tauri::async_runtime::spawn_blocking(move || {
                ac.load_configs_from_db();
                ac.start();
                let _ = ah_ac;
            });

            let db_bridge = state.discord_bridge.clone();
            let ase_bridge = state.ase_discord_bridge.clone();
            tauri::async_runtime::spawn_blocking(move || {
                if let Some(cfg) = db_bridge.load_config_from_db() {
                    if cfg.enabled && !cfg.bot_token.trim().is_empty() {
                        db_bridge.start();
                    }
                }
                if let Some(cfg) = ase_bridge.load_config_from_db() {
                    if cfg.enabled && !cfg.bot_token.trim().is_empty() {
                        ase_bridge.start();
                    }
                }
            });

            if let Some(rcon_state) = app_handle_root.try_state::<RconState>() {
                rcon_state.0.spawn_heartbeat(app_handle_root.clone());
            }
            state.mod_watchdog.start_worker();

            let cross_chat_restore = state.cross_chat.clone();
            let web_panel_app = app_handle_root.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = crate::services::web_panel::start_from_db(&web_panel_app).await {
                    log::warn!("🌐 [WebPanel] Startup check skipped: {}", e);
                }
                tokio::time::sleep(std::time::Duration::from_secs(6)).await;
                cross_chat_restore.restore_enabled_clusters().await;
            });
        }

        if let Some(guardian_state) = app_handle_root.try_state::<services::guardian::GuardianState>() {
            let app_handle_for_guardian = app_handle_root.clone();
            let guardian_clone = guardian_state.0.clone();
            tauri::async_runtime::spawn(async move {
                let guard = guardian_clone.lock().await;
                guard.start_watchdog(app_handle_for_guardian);
            });
        }
    }

    // Spawn process recovery, sequential auto-start, and file watchers asynchronously.
    let app_handle_clone = app_handle_root.clone();
    spawn_process_recovery_task(app_handle_clone, safe_mode);
}

fn spawn_process_recovery_task(app_handle_clone: tauri::AppHandle, safe_mode: bool) {
    let app_handle_root = app_handle_clone.clone();
            tauri::async_runtime::spawn(async move {
                // Brief settle wait before recovering live server PIDs without stalling UI startup
                tokio::time::sleep(std::time::Duration::from_millis(350)).await;
                
                let state = match app_handle_clone.try_state::<AppState>() {
                    Some(s) => s,
                    None => {
                        eprintln!("❌ AppState not found in background task!");
                        return;
                    }
                };

                // === PROCESS RECOVERY ===
                // Query all servers (ASA and ASE) that are supposed to be active,
                // check if their process is still running, and re-associate them in memory.
                println!("🔍 [Process Recovery] Checking for running game servers to recover...");
                if let Ok(db_guard) = state.db.lock() {
                    if let Ok(conn) = db_guard.get_connection() {
                        let active_servers: Vec<(i64, String, String, u16, u16, Option<u32>, Option<String>, String)> = {
                            let stmt_result = conn.prepare(
                                "SELECT id, name, install_path, query_port, game_port, process_id, ip_address, status FROM servers"
                            );
                            if let Ok(mut stmt) = stmt_result {
                                 stmt.query_map([], |row| {
                                    let id: i64 = row.get::<usize, i64>(0)?;
                                    let name: String = row.get::<usize, String>(1)?;
                                    let install_path: String = row.get::<usize, String>(2)?;
                                    let query_port: i32 = row.get::<usize, i32>(3)?;
                                    let game_port: i32 = row.get::<_, Option<i32>>(4)?.unwrap_or(0);
                                    let process_id: Option<i32> = row.get::<usize, Option<i32>>(5)?;
                                    let ip_address: Option<String> = row.get::<usize, Option<String>>(6)?;
                                    let status: String = row.get::<usize, String>(7)?;
                                    Ok((
                                        id,
                                        name,
                                        install_path,
                                        query_port as u16,
                                        game_port as u16,
                                        process_id.map(|v| v as u32),
                                        ip_address,
                                        status,
                                    ))
                                })
                                .map(|iter| iter.filter_map(|r| r.ok()).collect())
                                .unwrap_or_default()
                            } else {
                                Vec::new()
                            }
                        };

                        let active_ase_servers: Vec<(i64, String, String, u16, u16, Option<u32>, Option<String>, String)> = {
                            let stmt_result = conn.prepare(
                                "SELECT id, name, install_path, query_port, port, process_id, ip_address, status FROM ase_servers"
                            );
                            if let Ok(mut stmt) = stmt_result {
                                stmt.query_map([], |row| {
                                    let id: i64 = row.get::<usize, i64>(0)?;
                                    let name: String = row.get::<usize, String>(1)?;
                                    let install_path: String = row.get::<usize, String>(2)?;
                                    let query_port: i32 = row.get::<usize, i32>(3)?;
                                    let game_port: i32 = row.get::<_, Option<i32>>(4)?.unwrap_or(0);
                                    let process_id: Option<i32> = row.get::<usize, Option<i32>>(5)?;
                                    let ip_address: Option<String> = row.get::<usize, Option<String>>(6)?;
                                    let status: String = row.get::<usize, String>(7)?;
                                    Ok((
                                        id,
                                        name,
                                        install_path,
                                        query_port as u16,
                                        game_port as u16,
                                        process_id.map(|v| v as u32),
                                        ip_address,
                                        status,
                                    ))
                                })
                                .map(|iter| iter.filter_map(|r| r.ok()).collect())
                                .unwrap_or_default()
                            } else {
                                Vec::new()
                            }
                        };

                        let mut check_sys = sysinfo::System::new();
                        check_sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
                        let mut recovered_pids: Vec<u32> = Vec::new();

                        for (id, name, install_path, query_port, game_port, pid_opt, ip_address, status) in active_servers {
                            let mut recovered = false;
                            let mut active_pid = None;

                            // 1. Try checking the stored process_id if present and not already claimed
                            if let Some(pid) = pid_opt {
                                if !recovered_pids.contains(&pid) {
                                    if let Some(proc) = check_sys.process(sysinfo::Pid::from_u32(pid)) {
                                        let proc_name = proc.name().to_string_lossy().to_lowercase();
                                        if proc_name.contains("arkascendedserver") {
                                            let matches_ports = {
                                                if query_port > 0 || game_port > 0 {
                                                    let cmd_str = proc.cmd().iter()
                                                        .map(|arg| arg.to_string_lossy())
                                                        .collect::<Vec<_>>()
                                                        .join(" ")
                                                        .to_lowercase();
                                                    let q_match = query_port > 0 && (
                                                        cmd_str.contains(&format!("queryport={}", query_port))
                                                            || cmd_str.contains(&format!("?queryport={}", query_port))
                                                            || cmd_str.contains(&format!("-queryport={}", query_port))
                                                    );
                                                    let g_match = game_port > 0 && (
                                                        cmd_str.contains(&format!("port={}", game_port))
                                                            || cmd_str.contains(&format!("?port={}", game_port))
                                                            || cmd_str.contains(&format!("-port={}", game_port))
                                                    );
                                                    q_match || g_match
                                                } else {
                                                    true
                                                }
                                            };

                                            if matches_ports {
                                                active_pid = Some(pid);
                                                recovered = true;
                                            } else {
                                                println!("  ⚠️ [Process Recovery] ASA Server '{}' (ID: {}) stored PID {} does not match server ports. Ignoring stored PID.", name, id, pid);
                                            }
                                        }
                                    }
                                }
                            }

                            // 2. Fallback to path-based search if not found via stored PID
                            if !recovered {
                                let q_opt = if query_port > 0 { Some(query_port) } else { None };
                                let g_opt = if game_port > 0 { Some(game_port) } else { None };
                                if let Some(found_pid) = services::process_manager::find_game_server_pid_by_install_path(
                                    &install_path, "ASA", None, q_opt, g_opt, Some(&recovered_pids)
                                ) {
                                    if !recovered_pids.contains(&found_pid) {
                                        active_pid = Some(found_pid);
                                        recovered = true;
                                        println!("  🔄 [Process Recovery] ASA Server '{}' (ID: {}) recovered running process by path: PID {}", name, id, found_pid);
                                    }
                                }
                            }

                            if recovered {
                                if let Some(pid) = active_pid {
                                    recovered_pids.push(pid);
                                    state.process_manager.register_running_process(
                                        id,
                                        pid,
                                        std::path::PathBuf::from(install_path),
                                        "ASA".to_string(),
                                        query_port,
                                        game_port,
                                        ip_address,
                                    );
                                    // Update Guardian Watchdog
                                    if let Some(guardian) = app_handle_clone.try_state::<crate::services::guardian::GuardianState>() {
                                        let guardian_inner = guardian.0.clone();
                                        let app_clone = app_handle_clone.clone();
                                        tauri::async_runtime::spawn(async move {
                                            let guard = guardian_inner.lock().await;
                                            guard.register_server(app_clone, id, pid).await;
                                        });
                                    }
                                    
                                    // If status in DB is not one of the active statuses, update it to online
                                    let is_status_active = matches!(status.as_str(), "online" | "running" | "starting" | "restarting" | "updating" | "stopping");
                                    if !is_status_active {
                                        let _ = conn.execute(
                                            "UPDATE servers SET status = 'online', process_id = ?1 WHERE id = ?2",
                                            rusqlite::params![pid, id],
                                        );
                                        let _ = app_handle_clone.emit("server-status-change", serde_json::json!({ "server_id": id, "status": "online", "is_ase": false, "server_type": "ASA" }));
                                    }
                                }
                            } else {
                                // If not running, but status was active, reset to stopped
                                let is_status_active = matches!(status.as_str(), "online" | "running" | "starting" | "restarting" | "updating" | "stopping");
                                if is_status_active {
                                    println!("  ❌ [Process Recovery] ASA Server '{}' (ID: {}) process not found. Resetting DB status to stopped.", name, id);
                                    let _ = conn.execute(
                                        "UPDATE servers SET status = 'stopped', process_id = NULL WHERE id = ?1",
                                        [id],
                                    );
                                    let _ = app_handle_clone.emit("server-status-change", serde_json::json!({ "server_id": id, "status": "stopped", "is_ase": false, "server_type": "ASA" }));
                                }
                            }
                        }

                        for (id, name, install_path, query_port, game_port, pid_opt, ip_address, status) in active_ase_servers {
                            let mut recovered = false;
                            let mut active_pid = None;

                            // 1. Try checking the stored process_id if present and not already claimed
                            if let Some(pid) = pid_opt {
                                if !recovered_pids.contains(&pid) {
                                    if let Some(proc) = check_sys.process(sysinfo::Pid::from_u32(pid)) {
                                        let proc_name = proc.name().to_string_lossy().to_lowercase();
                                        if proc_name.contains("shootergameserver") {
                                            let matches_ports = {
                                                if query_port > 0 || game_port > 0 {
                                                    let cmd_str = proc.cmd().iter()
                                                        .map(|arg| arg.to_string_lossy())
                                                        .collect::<Vec<_>>()
                                                        .join(" ")
                                                        .to_lowercase();
                                                    let q_match = query_port > 0 && (
                                                        cmd_str.contains(&format!("queryport={}", query_port))
                                                            || cmd_str.contains(&format!("?queryport={}", query_port))
                                                            || cmd_str.contains(&format!("-queryport={}", query_port))
                                                    );
                                                    let g_match = game_port > 0 && (
                                                        cmd_str.contains(&format!("port={}", game_port))
                                                            || cmd_str.contains(&format!("?port={}", game_port))
                                                            || cmd_str.contains(&format!("-port={}", game_port))
                                                    );
                                                    q_match || g_match
                                                } else {
                                                    true
                                                }
                                            };

                                            if matches_ports {
                                                active_pid = Some(pid);
                                                recovered = true;
                                            } else {
                                                println!("  ⚠️ [Process Recovery] ASE Server '{}' (ID: {}) stored PID {} does not match server ports. Ignoring stored PID.", name, id, pid);
                                            }
                                        }
                                    }
                                }
                            }

                            // 2. Fallback to path-based search if not found via stored PID
                            if !recovered {
                                let q_opt = if query_port > 0 { Some(query_port) } else { None };
                                let g_opt = if game_port > 0 { Some(game_port) } else { None };
                                if let Some(found_pid) = services::process_manager::find_game_server_pid_by_install_path(
                                    &install_path, "ASE", None, q_opt, g_opt, Some(&recovered_pids)
                                ) {
                                    if !recovered_pids.contains(&found_pid) {
                                        active_pid = Some(found_pid);
                                        recovered = true;
                                        println!("  🔄 [Process Recovery] ASE Server '{}' (ID: {}) recovered running process by path: PID {}", name, id, found_pid);
                                    }
                                }
                            }

                            if recovered {
                                if let Some(pid) = active_pid {
                                    recovered_pids.push(pid);
                                    state.process_manager.register_running_process(
                                        id,
                                        pid,
                                        std::path::PathBuf::from(install_path),
                                        "ASE".to_string(),
                                        query_port,
                                        game_port,
                                        ip_address,
                                    );
                                    // Update Guardian Watchdog
                                    if let Some(guardian) = app_handle_clone.try_state::<crate::services::guardian::GuardianState>() {
                                        let guardian_inner = guardian.0.clone();
                                        let app_clone = app_handle_clone.clone();
                                        tauri::async_runtime::spawn(async move {
                                            let guard = guardian_inner.lock().await;
                                            guard.register_ase_server(app_clone, id, pid).await;
                                        });
                                    }

                                    // If status in DB is not one of the active statuses, update it to online
                                    let is_status_active = matches!(status.as_str(), "online" | "running" | "starting" | "restarting" | "updating" | "stopping");
                                    if !is_status_active {
                                        let _ = conn.execute(
                                            "UPDATE ase_servers SET status = 'online', process_id = ?1 WHERE id = ?2",
                                            rusqlite::params![pid, id],
                                        );
                                        let _ = app_handle_clone.emit("server-status-change", serde_json::json!({ "server_id": id, "status": "online", "is_ase": true, "server_type": "ASE" }));
                                    }
                                }
                            } else {
                                // If not running, but status was active, reset to stopped
                                let is_status_active = matches!(status.as_str(), "online" | "running" | "starting" | "restarting" | "updating" | "stopping");
                                if is_status_active {
                                    println!("  ❌ [Process Recovery] ASE Server '{}' (ID: {}) process not found. Resetting DB status to stopped.", name, id);
                                    let _ = conn.execute(
                                        "UPDATE ase_servers SET status = 'stopped', process_id = NULL WHERE id = ?1",
                                        [id],
                                    );
                                    let _ = app_handle_clone.emit("server-status-change", serde_json::json!({ "server_id": id, "status": "stopped", "is_ase": true, "server_type": "ASE" }));
                                }
                            }
                        }
                    }
                }

                // Sync all ASE servers with their INI files on startup
                if !safe_mode {
                    let mut ase_server_ids = Vec::new();
                    if let Ok(db_guard) = state.db.lock() {
                        if let Ok(conn) = db_guard.get_connection() {
                            if let Ok(mut stmt) = conn.prepare("SELECT id FROM ase_servers") {
                                if let Ok(rows) = stmt.query_map([], |row| row.get::<_, i64>(0)) {
                                    for id in rows.flatten() {
                                        ase_server_ids.push(id);
                                    }
                                }
                            }
                        }
                    }

                    println!("⚙️ [ASE Startup Sync] Found {} ASE servers to sync on boot.", ase_server_ids.len());
                    for id in ase_server_ids {
                        let h = app_handle_clone.clone();
                        tauri::async_runtime::spawn(async move {
                            if let Some(state) = h.try_state::<crate::AppState>() {
                                println!("⚙️ [ASE Startup Sync] Syncing server {} from INI files...", id);
                                let _ = crate::ase::commands::config::sync_ase_server_from_ini(id, state).await;
                            }
                        });
                    }
                }

                if !safe_mode {
                    // Check if Global Auto-Start is enabled
                    let global_auto_start = {
                        if let Ok(db_guard) = state.db.lock() {
                            if let Ok(conn) = db_guard.get_connection() {
                                conn.query_row(
                                    "SELECT value FROM settings WHERE key = 'global_auto_start_enabled'",
                                    [],
                                    |row| row.get::<_, String>(0)
                                ).map(|v| v == "true").unwrap_or(false)
                            } else { false }
                        } else { false }
                    };

                    let start_minimized = {
                        if let Ok(db_guard) = state.db.lock() {
                            if let Ok(conn) = db_guard.get_connection() {
                                conn.query_row(
                                    "SELECT value FROM settings WHERE key = 'start_minimized_to_tray'",
                                    [],
                                    |row| row.get::<_, String>(0)
                                ).map(|v| v == "true").unwrap_or(false)
                            } else { false }
                        } else { false }
                    };

                    // Ensure Windows Registry autostart key points to current executable
                    crate::utils::startup_helper::sync_windows_autostart_path_on_startup(global_auto_start, start_minimized);

                    if global_auto_start {
                        println!("🚀 Global Auto-Start is ENABLED. Starting boot sequence...");

                        // Get global boot delay
                        let global_delay = {
                            if let Ok(db_guard) = state.db.lock() {
                                if let Ok(conn) = db_guard.get_connection() {
                                    conn.query_row(
                                        "SELECT value FROM settings WHERE key = 'global_boot_delay'",
                                        [],
                                        |row| row.get::<_, String>(0)
                                    ).ok().and_then(|v| v.parse::<u64>().ok()).unwrap_or(0)
                                } else { 0 }
                            } else { 0 }
                        };

                        if global_delay > 0 {
                            println!("🚀 Global boot delay active: sleeping for {} seconds...", global_delay);
                            tokio::time::sleep(std::time::Duration::from_secs(global_delay)).await;
                        }

                        // Query all servers with auto_start = 1, ordered by startup_priority ASC
                        let mut servers_to_start = Vec::new();
                        if let Ok(db_guard) = state.db.lock() {
                            if let Ok(conn) = db_guard.get_connection() {
                                let mut stmt = match conn.prepare(
                                    "SELECT id, 'ASA' as server_type, startup_delay, startup_priority, name FROM servers WHERE auto_start = 1 AND id NOT IN (SELECT server_id FROM server_archive) \
                                     UNION ALL \
                                     SELECT id, 'ASE' as server_type, startup_delay, startup_priority, name FROM ase_servers WHERE auto_start = 1 \
                                     ORDER BY startup_priority ASC"
                                ) {
                                    Ok(s) => s,
                                    Err(e) => {
                                        eprintln!("❌ Failed to prepare sequential auto-start query: {}", e);
                                        return;
                                    }
                                };
                                let rows_result = stmt.query_map([], |row| {
                                    Ok((
                                        row.get::<_, i64>(0)?,
                                        row.get::<_, String>(1)?,
                                        row.get::<_, i64>(2)?,
                                        row.get::<_, String>(4)?
                                    ))
                                });
                                if let Ok(rows) = rows_result {
                                    for row in rows.flatten() {
                                        servers_to_start.push(row);
                                    }
                                }
                            }
                        }

                        println!("🚀 Found {} servers configured for sequential auto-start.", servers_to_start.len());

                        for (id, server_type, delay, name) in servers_to_start {
                            if delay > 0 {
                                println!("🚀 Delaying startup of '{}' ({}) by {} seconds...", name, server_type, delay);
                                tokio::time::sleep(std::time::Duration::from_secs(delay as u64)).await;
                            }

                            println!("🚀 Launching server '{}' ({})...", name, server_type);
                            let h = app_handle_clone.clone();
                            if server_type == "ASE" {
                                tauri::async_runtime::spawn(async move {
                                    if let Some(state) = h.try_state::<crate::AppState>() {
                                        println!("🚀 Auto-starting ASE server '{}' (ID: {})...", name, id);
                                        let _ = crate::ase::commands::server::start_ase_server(h.clone(), id, state).await;
                                    }
                                });
                            } else {
                                tauri::async_runtime::spawn(async move {
                                    let _ = commands::server::start_server(h, id, false).await;
                                });
                            }
                        }
                    }
                } else {
                    println!("🚀 Safe Mode is ENABLED. Skipping sequential boot sequence.");
                }

                // 2. Initialize File Watchers for all servers (keeps config synced from Beacon/disk, and handles Auto-Stop)
                if !safe_mode {
                    if let Ok(db_guard) = state.db.lock() {
                        if let Ok(conn) = db_guard.get_connection() {
                            let mut stmt_stop = match conn.prepare("SELECT id, install_path FROM servers") {
                                Ok(s) => s,
                                Err(e) => {
                                    eprintln!("❌ Failed to prepare servers stmt for file watching: {}", e);
                                    return;
                                }
                            };
                            
                            let rows_stop = stmt_stop.query_map([], |row| {
                                Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
                            });

                            if let Ok(rows_stop) = rows_stop {
                                for (id, path) in rows_stop.flatten() {
                                    let _ = state.file_watcher.start_watching(id, std::path::PathBuf::from(path));
                                }
                            }
                        }
                    }
                } else {
                     println!("⚠️ Safe Mode Active: Skipping Auto-Start and Watchers.");
                }
            });

            // Check and install SteamCMD (supports custom path override)
            let app_handle = app_handle_root.clone();
            tauri::async_runtime::spawn(async move {
                // Resolve custom SteamCMD path from DB if configured
                let steamcmd = if let Some(state) = app_handle.try_state::<AppState>() {
                    match services::resolve_steamcmd_dir_from_state(&state, &app_handle) {
                        Ok(dir) => SteamCmdService::with_custom_dir(app_handle.clone(), dir),
                        Err(_) => SteamCmdService::new(app_handle.clone()),
                    }
                } else {
                    SteamCmdService::new(app_handle.clone())
                };

                if !steamcmd.check_installation() {
                    println!("SteamCMD not found, installing... ");
                    if let Err(e) = steamcmd.install().await {
                        eprintln!("Failed to install SteamCMD: {}", e);
                    }
                } else {
                    println!("SteamCMD is already installed.");
                }
            });

            // Run background Steam DLC official map sync (cache was already warmed during critical init)
            let app_handle_maps = app_handle_root.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = services::official_maps::sync_official_maps_internal(&app_handle_maps, false).await {
                    eprintln!("⚠️ [OfficialMaps] Background sync skipped/failed: {}", e);
                }
            });
}


#[cfg(all(test, windows))]
mod startup_unit_tests {
    use super::parse_webview2_pv_from_reg_output;

    #[test]
    fn parses_valid_webview2_registry_versions() {
        let valid = "\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}\r\n    pv    REG_SZ    131.0.2903.112\r\n";
        assert!(parse_webview2_pv_from_reg_output(valid));

        let empty_ver = "    pv    REG_SZ    0.0.0.0\r\n";
        assert!(!parse_webview2_pv_from_reg_output(empty_ver));
        assert!(!parse_webview2_pv_from_reg_output("ERROR: The system was unable to find the specified registry key or value."));
    }
}
