// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::env;
#[cfg(windows)]
use std::ffi::OsStr;
use std::fs::File;
use std::io::Write;
#[cfg(windows)]
use std::os::windows::ffi::OsStrExt;
use std::panic;
use std::path::PathBuf;

use simplelog::*;

#[cfg(windows)]
use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};

fn main() {
    let args: Vec<String> = env::args().collect();
    let safe_mode = args.contains(&"--safe-mode".to_string());
    let disable_gpu = args.contains(&"--disable-gpu".to_string());
    let wait_pid = args
        .iter()
        .position(|a| a == "--wait-pid")
        .and_then(|pos| args.get(pos + 1))
        .and_then(|pid_str| pid_str.parse::<u32>().ok());

    // Wait briefly for an exiting parent process during UAC/updater relaunch so
    // WebView2 user-data locks, SQLite WAL handles, and single-instance sockets
    // are fully released before initializing.
    if let Some(pid) = wait_pid {
        wait_for_previous_process(pid);
    }

    // Enforce single instance BEFORE writing app.lock / startup.log or opening SQLite/WebView2.
    let app_data_dir = ark_server_manager_lib::utils::single_instance::default_runtime_dir();
    let is_elevated = ark_server_manager_lib::utils::admin_check::is_app_elevated();
    let _single_instance_guard = match ark_server_manager_lib::utils::single_instance::try_acquire(
        &app_data_dir,
        wait_pid,
        is_elevated,
    ) {
        Ok(Some(guard)) => Some(guard),
        Ok(None) => {
            // Existing primary instance acknowledged focus request; record handoff and exit cleanly.
            let _ = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(app_data_dir.join("handoff.log"))
                .and_then(|mut f| {
                    writeln!(
                        f,
                        "[{}] Secondary launch (pid={}, elevated={}) focused existing primary instance.",
                        chrono::Local::now().format("%Y-%m-%d %H:%M:%S"),
                        std::process::id(),
                        is_elevated
                    )
                });
            return;
        }
        Err(e) => {
            eprintln!("⚠️ Single-instance check failed ({}); continuing startup.", e);
            None
        }
    };

    // 1. Initialize Logging
    let log_path = setup_logging();
    log::info!("--------------------------------------------------------------------------------");
    log::info!("ASA Server Manager 2.0 - Application Starting...");
    log::info!("Log File: {:?}", log_path);
    log::info!("--------------------------------------------------------------------------------");

    // 2. Set Global Panic Hook
    panic::set_hook(Box::new(move |info| {
        let payload = info.payload();
        let msg = if let Some(s) = payload.downcast_ref::<&str>() {
            s
        } else if let Some(s) = payload.downcast_ref::<String>() {
            s.as_str()
        } else {
            "Unknown panic"
        };

        let location = info
            .location()
            .map(|l| l.to_string())
            .unwrap_or_else(|| "unknown".to_string());
        let error_msg = format!(
            "Application crashed!\nLocation: {}\nError: {}",
            location, msg
        );

        log::error!("{}", error_msg);
        eprintln!("{}", error_msg);

        // Show Native Error Dialog
        #[cfg(windows)]
        unsafe {
            let title = to_wide_string("Critical Error - ASA Server Manager");
            let body = to_wide_string(&error_msg);
            MessageBoxW(
                std::ptr::null_mut(),
                body.as_ptr(),
                title.as_ptr(),
                MB_OK | MB_ICONERROR,
            );
        }
    }));

    // 3. Run Application with catch_unwind
    log::info!("Initializing Tauri app...");

    if safe_mode {
        log::warn!("--------------------------------------------------");
        log::warn!("SAFE MODE DETECTED - Disabling Background Services");
        log::warn!("--------------------------------------------------");
    }
    if disable_gpu {
        log::warn!("--disable-gpu flag detected - requesting software graphics fallback where supported");
    }

    #[cfg(target_os = "linux")]
    {
        if env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
            log::info!("Linux: setting WEBKIT_DISABLE_DMABUF_RENDERER=1 to avoid blank/gray WebKitGTK surfaces");
            env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        }
        if safe_mode || disable_gpu {
            if env::var_os("WEBKIT_DISABLE_COMPOSITING_MODE").is_none() {
                env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
            }
            if env::var_os("LIBGL_ALWAYS_SOFTWARE").is_none() {
                env::set_var("LIBGL_ALWAYS_SOFTWARE", "1");
            }
        }
    }

    let result = panic::catch_unwind(|| {
        if let Err(e) = ark_server_manager_lib::run(safe_mode) {
            log::error!("Tauri Application Error: {}", e);
            if !ark_server_manager_lib::was_startup_dialog_shown() {
                panic!("Tauri init failed: {}", e);
            }
        }
    });

    match result {
        Ok(_) => {
            log::info!("Application exited normally.");
            cleanup_lock_file();
        }
        Err(e) => {
            log::error!("Application panicked: {:?}", e);
        }
    }
}

fn wait_for_previous_process(wait_pid: u32) {
    use sysinfo::{Pid, ProcessRefreshKind, RefreshKind, System};
    let current_pid = std::process::id();
    if wait_pid == 0 || wait_pid == current_pid {
        return;
    }

    log::info!("Waiting for previous instance PID {} to exit before startup...", wait_pid);
    let target = Pid::from_u32(wait_pid);
    let mut sys = System::new_with_specifics(
        RefreshKind::new().with_processes(ProcessRefreshKind::new()),
    );
    let start = std::time::Instant::now();
    while start.elapsed() < std::time::Duration::from_secs(6) {
        sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[target]), false);
        if sys.process(target).is_none() {
            log::info!("Previous instance PID {} exited in {:?}.", wait_pid, start.elapsed());
            std::thread::sleep(std::time::Duration::from_millis(150));
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    log::warn!("Timed out waiting for PID {} to exit; continuing startup with recovery guards.", wait_pid);
}

fn setup_logging() -> PathBuf {
    let mut path = get_app_data_dir();
    path.push("startup.log");

    if let Ok(file) = File::create(&path) {
        let _ = WriteLogger::init(LevelFilter::Info, Config::default(), file);
    } else {
        eprintln!("Failed to create startup log file");
    }

    // Check for lock file (Crash Detection)
    let lock_file = path.with_file_name("app.lock");
    if lock_file.exists() {
        let prev_pid = std::fs::read_to_string(&lock_file)
            .ok()
            .and_then(|s| s.trim().parse::<u32>().ok());
        log::warn!(
            "⚠️ Lock file found (previous PID: {:?}) — the application may have exited unexpectedly.",
            prev_pid
        );
    }

    // Create lock file with current PID
    if let Ok(mut file) = File::create(&lock_file) {
        let _ = write!(file, "{}", std::process::id());
    }

    path
}

fn cleanup_lock_file() {
    let app_dir = ark_server_manager_lib::utils::single_instance::default_runtime_dir();
    ark_server_manager_lib::utils::single_instance::cleanup_active_runtime(&app_dir);
}

fn get_app_data_dir() -> PathBuf {
    ark_server_manager_lib::utils::single_instance::default_runtime_dir()
}

#[cfg(windows)]
fn to_wide_string(s: &str) -> Vec<u16> {
    OsStr::new(s)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}
