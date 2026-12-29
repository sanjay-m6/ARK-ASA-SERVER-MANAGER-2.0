use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

pub const SPLASH_WINDOW_LABEL: &str = "splash";
pub const MAIN_WINDOW_LABEL: &str = "main";
pub const DEFAULT_BROWSER_ARGS: &str = "--disable-features=AudioServiceOutOfProcess,HardwareMediaKeyHandling,MediaSessionService --disable-speech-api --renderer-process-limit=1 --disable-background-networking --disable-gpu-shader-disk-cache --disk-cache-size=10485760";
pub const TOTAL_CRITICAL_STEPS: u8 = 5;
const MAIN_READY_WATCHDOG_TIMEOUT: Duration = Duration::from_secs(20);
const WINDOW_STATE_FILE: &str = "window_state.json";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum StartupLifecycle {
    Initializing,
    Ready,
    Error,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupSnapshot {
    pub stage: String,
    pub message: String,
    pub completed: u8,
    pub total: u8,
    pub percent: Option<u8>,
    pub state: StartupLifecycle,
    pub error: Option<String>,
    pub main_ready: bool,
    pub complete: bool,
    pub version: String,
}

impl StartupSnapshot {
    pub fn new(version: String) -> Self {
        Self {
            stage: "initializing".to_string(),
            message: "Initializing ARK Server Manager...".to_string(),
            completed: 0,
            total: TOTAL_CRITICAL_STEPS,
            percent: None,
            state: StartupLifecycle::Initializing,
            error: None,
            main_ready: false,
            complete: false,
            version,
        }
    }

    pub fn set_progress(&mut self, stage: &str, message: &str, completed: u8) {
        let clamped = completed.min(self.total);
        self.stage = stage.to_string();
        self.message = message.to_string();
        self.completed = clamped;
        self.state = StartupLifecycle::Initializing;
        self.error = None;
        // Never display 100% before the main window confirms readiness.
        let pct = if self.total > 0 {
            ((clamped as u32 * 95) / self.total as u32).min(95) as u8
        } else {
            0
        };
        self.percent = Some(pct);
    }

    pub fn set_indeterminate(&mut self, stage: &str, message: &str) {
        self.stage = stage.to_string();
        self.message = message.to_string();
        self.state = StartupLifecycle::Initializing;
        self.error = None;
        self.percent = None;
    }

    pub fn mark_main_ready(&mut self) {
        self.main_ready = true;
        self.completed = self.total;
        self.stage = "ready".to_string();
        self.message = "Ready".to_string();
        self.percent = Some(100);
        self.state = StartupLifecycle::Ready;
        self.error = None;
    }

    pub fn mark_error(&mut self, stage: &str, err: String) {
        self.stage = stage.to_string();
        self.message = "Unable to start ARK Server Manager".to_string();
        self.state = StartupLifecycle::Error;
        self.error = Some(sanitize_startup_error(&err));
        self.percent = None;
    }

    pub fn reset_for_retry(&mut self) {
        self.stage = "initializing".to_string();
        self.message = "Retrying startup...".to_string();
        self.completed = 0;
        self.percent = None;
        self.state = StartupLifecycle::Initializing;
        self.error = None;
        self.main_ready = false;
        self.complete = false;
    }
}

pub fn sanitize_startup_error(raw: &str) -> String {
    let mut cleaned = raw.trim().to_string();
    for key in ["token", "password", "secret", "authorization", "webhook"] {
        if cleaned.to_ascii_lowercase().contains(&format!("{}=", key)) {
            cleaned = format!("Startup error details redacted (contained {}). Check startup.log for diagnostics.", key);
            break;
        }
    }
    if cleaned.chars().count() > 260 {
        cleaned = format!("{}...", cleaned.chars().take(257).collect::<String>());
    }
    cleaned
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedWindowState {
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub x: Option<i32>,
    pub y: Option<i32>,
    pub maximized: bool,
}

impl SavedWindowState {
    pub fn sanitized(mut self) -> Self {
        if let Some(w) = self.width {
            if w < 1200 || w > 10000 {
                self.width = None;
            }
        }
        if let Some(h) = self.height {
            if h < 700 || h > 6000 {
                self.height = None;
            }
        }
        if let (Some(x), Some(y)) = (self.x, self.y) {
            if x < -4000 || x > 12000 || y < -2000 || y > 8000 {
                self.x = None;
                self.y = None;
            }
        } else {
            self.x = None;
            self.y = None;
        }
        self
    }

    pub fn load(app_data_dir: &Path) -> Self {
        let path = app_data_dir.join(WINDOW_STATE_FILE);
        std::fs::read_to_string(path)
            .ok()
            .and_then(|s| serde_json::from_str::<SavedWindowState>(&s).ok())
            .map(Self::sanitized)
            .unwrap_or_default()
    }

    pub fn save(app_data_dir: &Path, state: &SavedWindowState) {
        let clean = state.clone().sanitized();
        let path = app_data_dir.join(WINDOW_STATE_FILE);
        if let Ok(json) = serde_json::to_string_pretty(&clean) {
            let tmp = app_data_dir.join("window_state.json.tmp");
            if std::fs::write(&tmp, json).is_ok() {
                let _ = std::fs::rename(&tmp, &path);
            }
        }
    }
}

pub fn capture_and_save_main_window_state(app: &AppHandle) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
        return;
    };
    let Ok(app_dir) = app.path().app_data_dir() else {
        return;
    };
    let maximized = window.is_maximized().unwrap_or(false);
    let mut state = SavedWindowState::load(&app_dir);
    state.maximized = maximized;
    if !maximized && !window.is_minimized().unwrap_or(false) {
        if let (Ok(scale), Ok(size), Ok(pos)) = (
            window.scale_factor(),
            window.outer_size(),
            window.outer_position(),
        ) {
            let scale = scale.max(0.5);
            let logical_w = (size.width as f64 / scale).round() as u32;
            let logical_h = (size.height as f64 / scale).round() as u32;
            state.width = Some(logical_w);
            state.height = Some(logical_h);
            state.x = Some(pos.x);
            state.y = Some(pos.y);
        }
    }
    SavedWindowState::save(&app_dir, &state);
}

#[derive(Clone)]
pub struct StartupState {
    snapshot: Arc<Mutex<StartupSnapshot>>,
    init_in_flight: Arc<AtomicBool>,
    background_started: Arc<AtomicBool>,
    transition_done: Arc<AtomicBool>,
    watchdog_armed: Arc<AtomicBool>,
    pub safe_mode: bool,
    pub disable_gpu: bool,
    pub start_minimized: bool,
    pub is_admin: bool,
    pub started_at: Instant,
}

impl StartupState {
    pub fn new(
        version: String,
        safe_mode: bool,
        disable_gpu: bool,
        start_minimized: bool,
        is_admin: bool,
    ) -> Self {
        Self {
            snapshot: Arc::new(Mutex::new(StartupSnapshot::new(version))),
            init_in_flight: Arc::new(AtomicBool::new(false)),
            background_started: Arc::new(AtomicBool::new(false)),
            transition_done: Arc::new(AtomicBool::new(false)),
            watchdog_armed: Arc::new(AtomicBool::new(false)),
            safe_mode,
            disable_gpu,
            start_minimized,
            is_admin,
            started_at: Instant::now(),
        }
    }

    pub fn snapshot(&self) -> StartupSnapshot {
        self.snapshot
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
    }

    pub fn try_begin_init(&self) -> bool {
        self.init_in_flight
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
    }

    pub fn end_init(&self) {
        self.init_in_flight.store(false, Ordering::SeqCst);
    }

    pub fn try_mark_background_started(&self) -> bool {
        self.background_started
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
    }

    pub fn try_mark_transition_done(&self) -> bool {
        self.transition_done
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
    }

    pub fn try_arm_watchdog(&self) -> bool {
        self.watchdog_armed
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
    }

    pub fn emit_progress(&self, app: &AppHandle, stage: &str, message: &str, completed: u8) {
        let snap = {
            let mut g = self.snapshot.lock().unwrap_or_else(|p| p.into_inner());
            g.set_progress(stage, message, completed);
            g.clone()
        };
        log::info!(
            "[Startup +{}ms] stage={} completed={}/{} msg={}",
            self.started_at.elapsed().as_millis(),
            stage,
            snap.completed,
            snap.total,
            message
        );
        emit_to_splash(app, &snap);
    }

    pub fn emit_indeterminate(&self, app: &AppHandle, stage: &str, message: &str) {
        let snap = {
            let mut g = self.snapshot.lock().unwrap_or_else(|p| p.into_inner());
            g.set_indeterminate(stage, message);
            g.clone()
        };
        log::info!(
            "[Startup +{}ms] stage={} msg={}",
            self.started_at.elapsed().as_millis(),
            stage,
            message
        );
        emit_to_splash(app, &snap);
    }

    pub fn emit_main_ready(&self, app: &AppHandle) -> StartupSnapshot {
        let snap = {
            let mut g = self.snapshot.lock().unwrap_or_else(|p| p.into_inner());
            g.mark_main_ready();
            g.clone()
        };
        log::info!(
            "[Startup +{}ms] Main UI ready; completing splash transition.",
            self.started_at.elapsed().as_millis()
        );
        emit_to_splash(app, &snap);
        snap
    }

    pub fn emit_error(&self, app: &AppHandle, stage: &str, error: String) {
        let snap = {
            let mut g = self.snapshot.lock().unwrap_or_else(|p| p.into_inner());
            g.mark_error(stage, error.clone());
            g.clone()
        };
        log::error!(
            "[Startup +{}ms] CRITICAL FAILURE in stage={}: {}",
            self.started_at.elapsed().as_millis(),
            stage,
            snap.error.as_deref().unwrap_or("unknown")
        );
        emit_to_splash(app, &snap);
    }

    pub fn emit_reset_for_retry(&self, app: &AppHandle) {
        let snap = {
            let mut g = self.snapshot.lock().unwrap_or_else(|p| p.into_inner());
            g.reset_for_retry();
            g.clone()
        };
        emit_to_splash(app, &snap);
    }

    pub fn mark_complete(&self) {
        let mut g = self.snapshot.lock().unwrap_or_else(|p| p.into_inner());
        g.complete = true;
    }

    pub fn is_in_error(&self) -> bool {
        self.snapshot
            .lock()
            .map(|g| g.state == StartupLifecycle::Error)
            .unwrap_or(false)
    }
}

fn emit_to_splash(app: &AppHandle, snap: &StartupSnapshot) {
    let _ = app.emit_to(SPLASH_WINDOW_LABEL, "startup-state-changed", snap);
}

#[cfg(windows)]
pub fn apply_windows_rounded_corners(window: &tauri::WebviewWindow) {
    // Enable native Windows 11 rounded DWM corners dynamically without adding extra crates.
    if let Ok(hwnd) = window.hwnd() {
        #[link(name = "dwmapi")]
        extern "system" {
            fn DwmSetWindowAttribute(
                hwnd: *mut core::ffi::c_void,
                attribute: u32,
                value: *const core::ffi::c_void,
                value_size: u32,
            ) -> i32;
        }
        const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
        const DWMWCP_ROUND: u32 = 2;
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd.0 as *mut core::ffi::c_void,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                &DWMWCP_ROUND as *const u32 as *const core::ffi::c_void,
                std::mem::size_of::<u32>() as u32,
            );
        }
    }
}

/// Normalizes WebView2 `additional_browser_args` so every window sharing the primary
/// user-data directory passes byte-for-byte identical flags (preventing HRESULT 0x8007139F).
pub fn resolve_primary_browser_args_from_base(base: Option<&str>, disable_gpu: bool) -> String {
    let normalized = base
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_BROWSER_ARGS);
    if disable_gpu && !normalized.split_whitespace().any(|arg| arg == "--disable-gpu") {
        format!("{} --disable-gpu", normalized)
    } else {
        normalized.to_string()
    }
}

/// Computes the canonical WebView2 `additional_browser_args` used by both `splash` and `main`.
pub fn resolve_primary_browser_args(app: &AppHandle, disable_gpu: bool) -> String {
    let base = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == MAIN_WINDOW_LABEL)
        .and_then(|w| w.additional_browser_args.as_deref());
    resolve_primary_browser_args_from_base(base, disable_gpu)
}

/// Creates and immediately reveals the compact 520×300 floating native splash window.
pub fn create_splash_window(
    app: &AppHandle,
    disable_gpu: bool,
) -> tauri::Result<tauri::WebviewWindow> {
    if let Some(existing) = app.get_webview_window(SPLASH_WINDOW_LABEL) {
        let _ = existing.show();
        return Ok(existing);
    }

    let browser_args = resolve_primary_browser_args(app, disable_gpu);

    let mut cfg = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == SPLASH_WINDOW_LABEL)
        .cloned()
        .unwrap_or_else(|| tauri::utils::config::WindowConfig {
            label: SPLASH_WINDOW_LABEL.to_string(),
            url: tauri::WebviewUrl::App("splash.html".into()),
            title: "ARK Server Manager".to_string(),
            width: 520.0,
            height: 300.0,
            resizable: false,
            maximizable: false,
            minimizable: false,
            decorations: false,
            transparent: true,
            center: true,
            skip_taskbar: true,
            shadow: true,
            always_on_top: false,
            visible: false,
            additional_browser_args: Some(browser_args.clone()),
            ..Default::default()
        });
    cfg.visible = false;
    cfg.additional_browser_args = Some(browser_args.clone());

    let window = tauri::webview::WebviewWindowBuilder::from_config(app, &cfg)?
        .additional_browser_args(&browser_args)
        .build()?;
    let _ = window.center();
    #[cfg(windows)]
    apply_windows_rounded_corners(&window);
    let _ = window.show();
    let _ = window.set_focus();
    Ok(window)
}

/// Reveals the initialized main window (honoring saved maximized state and `--minimized`),
/// destroys the splash window, and kicks off non-blocking background services exactly once.
pub fn complete_transition_to_main(app: &AppHandle) {
    let Some(startup) = app.try_state::<StartupState>() else {
        return;
    };
    if !startup.try_mark_transition_done() {
        return;
    }

    startup.mark_complete();
    let start_minimized = startup.start_minimized;
    let safe_mode = startup.safe_mode;
    let elapsed_ms = startup.started_at.elapsed().as_millis();
    let h = app.clone();

    let _ = app.run_on_main_thread(move || {
        if let Some(main_win) = h.get_webview_window(MAIN_WINDOW_LABEL) {
            if !start_minimized {
                let mut should_maximize = false;
                if let Ok(app_dir) = h.path().app_data_dir() {
                    let saved = SavedWindowState::load(&app_dir);
                    should_maximize = saved.maximized;
                }
                if should_maximize {
                    let _ = main_win.maximize();
                } else {
                    let _ = main_win.unminimize();
                }
                let _ = main_win.show();
                let _ = main_win.set_focus();
                #[cfg(windows)]
                if let Ok(hwnd) = main_win.hwnd() {
                    unsafe {
                        use windows_sys::Win32::UI::WindowsAndMessaging::{
                            SetForegroundWindow, ShowWindow, SW_MAXIMIZE, SW_RESTORE,
                        };
                        ShowWindow(
                            hwnd.0 as _,
                            if should_maximize { SW_MAXIMIZE } else { SW_RESTORE },
                        );
                        SetForegroundWindow(hwnd.0 as _);
                    }
                }
            }
        }
        if let Some(splash_win) = h.get_webview_window(SPLASH_WINDOW_LABEL) {
            let _ = splash_win.destroy();
        }
        crate::utils::single_instance::set_window_ready(true);
        log::info!("[Startup +{}ms] Transition complete; splash destroyed.", elapsed_ms);
    });

    // Launch optional background services after revealing the dashboard so nothing blocks startup.
    if startup.try_mark_background_started() {
        crate::spawn_background_services(app.clone(), safe_mode);
    }
}

/// Arms a safety watchdog so a JS error or slow React mount can never leave the splash stuck forever.
pub fn arm_main_ready_watchdog(app: &AppHandle) {
    let Some(startup) = app.try_state::<StartupState>() else {
        return;
    };
    if !startup.try_arm_watchdog() {
        return;
    }
    let ah = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(MAIN_READY_WATCHDOG_TIMEOUT).await;
        if let Some(st) = ah.try_state::<StartupState>() {
            let snap = st.snapshot();
            if !snap.complete && snap.state != StartupLifecycle::Error {
                log::warn!(
                    "[Startup] Main UI did not report ready within {:?}; forcing reveal to avoid stalling.",
                    MAIN_READY_WATCHDOG_TIMEOUT
                );
                st.emit_main_ready(&ah);
                tokio::time::sleep(Duration::from_millis(220)).await;
                complete_transition_to_main(&ah);
            }
        }
    });
}

#[tauri::command]
pub fn get_startup_state(startup: State<'_, StartupState>) -> StartupSnapshot {
    startup.snapshot()
}

#[tauri::command]
pub fn report_main_ready(app: AppHandle, startup: State<'_, StartupState>) {
    let snap = startup.emit_main_ready(&app);
    if startup.start_minimized || app.get_webview_window(SPLASH_WINDOW_LABEL).is_none() {
        complete_transition_to_main(&app);
        return;
    }
    // Give the splash webview a brief safety window to play its 180ms fade-out and invoke finish_splash_transition.
    let ah = app.clone();
    if snap.state == StartupLifecycle::Ready {
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(700)).await;
            complete_transition_to_main(&ah);
        });
    }
}

#[tauri::command]
pub fn finish_splash_transition(app: AppHandle) {
    complete_transition_to_main(&app);
}

#[tauri::command]
pub fn retry_startup(app: AppHandle) -> Result<(), String> {
    let Some(startup) = app.try_state::<StartupState>() else {
        return Err("Startup state unavailable".to_string());
    };
    startup.emit_reset_for_retry(&app);
    crate::start_critical_initialization(app.clone());
    Ok(())
}

#[tauri::command]
pub fn open_startup_logs(app: AppHandle) -> Result<(), String> {
    let log_dir = crate::utils::single_instance::default_runtime_dir();
    let target = if log_dir.exists() {
        log_dir
    } else {
        app.path().app_data_dir().map_err(|e| e.to_string())?
    };
    let _ = std::fs::create_dir_all(&target);
    #[cfg(windows)]
    {
        use crate::platform::CommandNoWindowExt;
        std::process::Command::new("explorer")
            .no_window()
            .arg(&target)
            .spawn()
            .map_err(|e| format!("Failed to open logs folder: {}", e))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("Failed to open logs folder: {}", e))?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("Failed to open logs folder: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
pub fn exit_startup(app: AppHandle) {
    crate::request_force_exit();
    crate::utils::single_instance::cleanup_active_runtime(
        &crate::utils::single_instance::default_runtime_dir(),
    );
    app.exit(0);
}

pub fn restore_window_geometry(
    app: &AppHandle,
    cfg: &mut tauri::utils::config::WindowConfig,
) {
    if let Ok(app_dir) = app.path().app_data_dir() {
        let saved = SavedWindowState::load(&app_dir);
        if let Some(w) = saved.width {
            cfg.width = w as f64;
        }
        if let Some(h) = saved.height {
            cfg.height = h as f64;
        }
        if let (Some(x), Some(y)) = (saved.x, saved.y) {
            cfg.x = Some(x as f64);
            cfg.y = Some(y as f64);
            cfg.center = false;
        }
    }
}

pub fn resolve_log_path_hint() -> PathBuf {
    crate::utils::single_instance::default_runtime_dir().join("startup.log")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn percent_never_reaches_100_before_main_ready() {
        let mut snap = StartupSnapshot::new("5.2.0".to_string());
        assert_eq!(snap.percent, None);
        snap.set_progress("database", "Initializing database...", 5);
        assert!(snap.percent.unwrap() < 100);
        assert!(!snap.main_ready);

        snap.mark_main_ready();
        assert_eq!(snap.percent, Some(100));
        assert_eq!(snap.state, StartupLifecycle::Ready);
        assert!(snap.main_ready);
    }

    #[test]
    fn startup_error_state_and_retry_reset() {
        let mut snap = StartupSnapshot::new("5.2.0".to_string());
        snap.mark_error("database", "Could not open db token=abc12345".to_string());
        assert_eq!(snap.state, StartupLifecycle::Error);
        assert_eq!(snap.percent, None);
        assert!(!snap.error.as_deref().unwrap().contains("abc12345"));

        snap.reset_for_retry();
        assert_eq!(snap.state, StartupLifecycle::Initializing);
        assert_eq!(snap.completed, 0);
        assert!(snap.error.is_none());
    }

    #[test]
    fn window_state_sanitizes_invalid_dimensions() {
        let bad = SavedWindowState {
            width: Some(100),
            height: Some(50),
            x: Some(-99999),
            y: Some(200),
            maximized: true,
        }
        .sanitized();
        assert_eq!(bad.width, None);
        assert_eq!(bad.height, None);
        assert_eq!(bad.x, None);
        assert_eq!(bad.y, None);
        assert!(bad.maximized);
    }

    #[test]
    fn splash_and_main_share_identical_browser_args() {
        assert_eq!(
            resolve_primary_browser_args_from_base(None, false),
            DEFAULT_BROWSER_ARGS
        );
        assert_eq!(
            resolve_primary_browser_args_from_base(Some("  "), true),
            format!("{} --disable-gpu", DEFAULT_BROWSER_ARGS)
        );
        assert_eq!(
            resolve_primary_browser_args_from_base(Some("--flag --disable-gpu"), true),
            "--flag --disable-gpu"
        );

        let raw = include_str!("../tauri.conf.json");
        let cfg: serde_json::Value = serde_json::from_str(raw).expect("valid tauri.conf.json");
        let windows = cfg["app"]["windows"].as_array().expect("windows array");
        let splash = windows
            .iter()
            .find(|w| w["label"] == SPLASH_WINDOW_LABEL)
            .expect("splash window config");
        let main = windows
            .iter()
            .find(|w| w["label"] == MAIN_WINDOW_LABEL)
            .expect("main window config");
        assert_eq!(
            splash["additionalBrowserArgs"], main["additionalBrowserArgs"],
            "splash and main must share identical additionalBrowserArgs to avoid WebView2 0x8007139F"
        );
        assert_eq!(
            main["additionalBrowserArgs"].as_str(),
            Some(DEFAULT_BROWSER_ARGS),
            "tauri.conf.json browser args must match DEFAULT_BROWSER_ARGS"
        );
        assert!(
            !DEFAULT_BROWSER_ARGS.contains("--max-old-space-size=128"),
            "aggressive 128 MB V8 heap cap must remain removed for renderer stability"
        );
    }
}
