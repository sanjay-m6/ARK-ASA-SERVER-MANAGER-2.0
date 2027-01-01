use crate::AppState;
use chrono::{DateTime, Datelike, Local, NaiveDateTime, Timelike};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

const MAX_NOTIFICATION_HISTORY: i64 = 200;

#[cfg(windows)]
const WINDOWS_TOAST_ICON_PNG: &[u8] = include_bytes!("../../icons/128x128.png");

#[cfg(any(windows, test))]
fn write_toast_icon_if_changed(icon_path: &std::path::Path, bytes: &[u8]) -> std::io::Result<bool> {
    if let Ok(existing) = std::fs::read(icon_path) {
        if existing == bytes {
            return Ok(false);
        }
    }
    if let Some(parent) = icon_path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(icon_path, bytes)?;
    Ok(true)
}

#[cfg(any(windows, test))]
fn reg_value_matches(output: &str, value_name: &str, expected: &str) -> bool {
    output.lines().any(|line| {
        let trimmed = line.trim();
        let Some(rest) = trimmed.strip_prefix(value_name) else {
            return false;
        };
        if !rest.starts_with(char::is_whitespace) {
            return false;
        }
        let Some(pos) = rest.find("REG_SZ") else {
            return false;
        };
        rest[pos + "REG_SZ".len()..].trim() == expected
    })
}

#[cfg(windows)]
fn ensure_windows_reg_value(reg_path: &str, value_name: &str, value: &str) {
    use crate::platform::CommandNoWindowExt;
    let mut query = std::process::Command::new("reg");
    query.no_window().args(["query", reg_path, "/v", value_name]);
    if let Ok(out) = query.output() {
        if out.status.success() {
            let stdout = String::from_utf8_lossy(&out.stdout);
            if reg_value_matches(&stdout, value_name, value) {
                return;
            }
        }
    }

    let mut add = std::process::Command::new("reg");
    add.no_window().args([
        "add",
        reg_path,
        "/v",
        value_name,
        "/t",
        "REG_SZ",
        "/d",
        value,
        "/f",
    ]);
    if let Err(e) = add.output() {
        log::warn!(
            "🔔 [Notifications] Could not set HKCU AUMID value '{}'='{}': {}",
            value_name,
            value,
            e
        );
    }
}

#[cfg(windows)]
pub(crate) fn ensure_windows_toast_icon_path(app_handle: &AppHandle) -> Option<std::path::PathBuf> {
    let base_dir = app_handle.path().app_data_dir().ok()?;
    let icon_path = base_dir.join("notifications").join("app-icon.png");
    if let Err(e) = write_toast_icon_if_changed(&icon_path, WINDOWS_TOAST_ICON_PNG) {
        log::warn!(
            "🔔 [Notifications] Could not write toast icon to '{}': {}",
            icon_path.display(),
            e
        );
        return None;
    }
    Some(icon_path)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NotificationPreferences {
    pub global_enabled: bool,
    pub native_os_enabled: bool,
    pub tray_only: bool,
    pub in_app_enabled: bool,
    pub sound_enabled: bool,
    pub cat_crashes: bool,
    pub cat_lifecycle: bool,
    pub cat_backups: bool,
    pub cat_updates: bool,
    pub cat_reminders: bool,
    pub daily_summary_enabled: bool,
    pub daily_summary_time: String,
    pub daily_summary_last_sent_date: String,
    pub quiet_hours_enabled: bool,
    pub quiet_hours_start: String,
    pub quiet_hours_end: String,
}

impl Default for NotificationPreferences {
    fn default() -> Self {
        Self {
            global_enabled: true,
            native_os_enabled: true,
            tray_only: false,
            in_app_enabled: true,
            sound_enabled: true,
            cat_crashes: true,
            cat_lifecycle: true,
            cat_backups: true,
            cat_updates: true,
            cat_reminders: true,
            daily_summary_enabled: true,
            daily_summary_time: "09:00".to_string(),
            daily_summary_last_sent_date: String::new(),
            quiet_hours_enabled: false,
            quiet_hours_start: "23:00".to_string(),
            quiet_hours_end: "07:00".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppNotification {
    pub id: i64,
    pub title: String,
    pub message: String,
    pub category: String,
    pub severity: String,
    pub source: String,
    pub server_id: Option<i64>,
    pub server_name: Option<String>,
    pub is_read: bool,
    pub action_route: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppReminder {
    pub id: i64,
    pub title: String,
    pub message: String,
    pub schedule_type: String,
    pub remind_at_time: String,
    pub days_of_week: String,
    pub remind_at_datetime: Option<String>,
    pub interval_minutes: i64,
    pub severity: String,
    pub server_id: Option<i64>,
    pub server_type: String,
    pub enabled: bool,
    pub notify_native_os: bool,
    pub include_in_daily_summary: bool,
    pub last_triggered_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateReminderRequest {
    pub title: String,
    #[serde(default)]
    pub message: String,
    #[serde(default = "default_schedule_type")]
    pub schedule_type: String,
    #[serde(default = "default_time_str")]
    pub remind_at_time: String,
    #[serde(default = "default_days_of_week")]
    pub days_of_week: String,
    pub remind_at_datetime: Option<String>,
    #[serde(default = "default_interval_minutes")]
    pub interval_minutes: i64,
    #[serde(default = "default_severity")]
    pub severity: String,
    pub server_id: Option<i64>,
    #[serde(default = "default_server_type")]
    pub server_type: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_true")]
    pub notify_native_os: bool,
    #[serde(default = "default_true")]
    pub include_in_daily_summary: bool,
}

fn default_schedule_type() -> String {
    "daily".to_string()
}
fn default_time_str() -> String {
    "09:00".to_string()
}
fn default_days_of_week() -> String {
    "0,1,2,3,4,5,6".to_string()
}
fn default_interval_minutes() -> i64 {
    60
}
fn default_severity() -> String {
    "info".to_string()
}
fn default_server_type() -> String {
    "global".to_string()
}
fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DailySummarySnapshot {
    pub total_servers: usize,
    pub online_servers: usize,
    pub crashed_servers: usize,
    pub stopped_servers: usize,
    pub backups_last_24h: usize,
    pub enabled_reminders_count: usize,
    pub due_today_reminders: Vec<String>,
    pub title: String,
    pub body: String,
}

pub struct NotificationDispatch<'a> {
    pub title: &'a str,
    pub message: &'a str,
    pub category: &'a str,
    pub severity: &'a str,
    pub source: &'a str,
    pub server_id: Option<i64>,
    pub server_name: Option<String>,
    pub action_route: Option<String>,
    pub force_os_notification: bool,
}

pub struct NotificationService;

impl NotificationService {
    /// Bind the current Windows process to the app's explicit AUMID early during startup
    /// so taskbar, tray, and toast notifications share the same identity.
    pub fn set_windows_process_aumid(identifier: &str) {
        #[cfg(windows)]
        {
            use std::ffi::OsStr;
            use std::os::windows::ffi::OsStrExt;
            let wide: Vec<u16> = OsStr::new(identifier)
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            // SAFETY: `wide` is null-terminated UTF-16 and lives for the duration of the call.
            let hr = unsafe {
                windows_sys::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID(wide.as_ptr())
            };
            if hr < 0 {
                log::warn!(
                    "🔔 [Notifications] SetCurrentProcessExplicitAppUserModelID('{}') failed: 0x{:08x}",
                    identifier,
                    hr as u32
                );
            }
        }
        #[cfg(not(windows))]
        {
            let _ = identifier;
        }
    }

    /// Ensure HKCU AppUserModelId is registered on Windows with DisplayName, IconUri, and
    /// IconBackgroundColor so dev, portable, and installed runs all display the app logo
    /// and name in Windows Action Center / Notification Tray.
    pub fn ensure_windows_aumid_registered(app_handle: &AppHandle) {
        #[cfg(windows)]
        {
            let identifier = app_handle.config().identifier.clone();
            Self::set_windows_process_aumid(&identifier);
            let display_name = app_handle
                .config()
                .product_name
                .clone()
                .unwrap_or_else(|| "ARK Server Manager".to_string());
            let reg_path = format!(r"HKCU\Software\Classes\AppUserModelId\{}", identifier);

            ensure_windows_reg_value(&reg_path, "DisplayName", &display_name);
            ensure_windows_reg_value(&reg_path, "IconBackgroundColor", "0");
            if let Some(icon_path) = ensure_windows_toast_icon_path(app_handle) {
                let icon_str = icon_path.to_string_lossy().into_owned();
                ensure_windows_reg_value(&reg_path, "IconUri", &icon_str);
            }
        }
        #[cfg(not(windows))]
        {
            let _ = app_handle;
        }
    }

    pub fn load_preferences_conn(conn: &Connection) -> NotificationPreferences {
        let get_str = |key: &str, default: &str| -> String {
            conn.query_row(
                "SELECT value FROM settings WHERE key = ?1",
                [key],
                |r| r.get::<_, String>(0),
            )
            .unwrap_or_else(|_| default.to_string())
        };
        let get_bool = |key: &str, default: bool| -> bool {
            let def = if default { "true" } else { "false" };
            get_str(key, def).eq_ignore_ascii_case("true")
        };

        NotificationPreferences {
            global_enabled: get_bool("notif_global_enabled", true),
            native_os_enabled: get_bool("notif_native_os_enabled", true),
            tray_only: get_bool("notif_tray_only", false),
            in_app_enabled: get_bool("notif_in_app_enabled", true),
            sound_enabled: get_bool("notif_sound_enabled", true),
            cat_crashes: get_bool("notif_cat_crashes", true),
            cat_lifecycle: get_bool("notif_cat_lifecycle", true),
            cat_backups: get_bool("notif_cat_backups", true),
            cat_updates: get_bool("notif_cat_updates", true),
            cat_reminders: get_bool("notif_cat_reminders", true),
            daily_summary_enabled: get_bool("notif_daily_summary_enabled", true),
            daily_summary_time: {
                let t = get_str("notif_daily_summary_time", "09:00");
                if parse_hhmm(&t).is_some() { t } else { "09:00".to_string() }
            },
            daily_summary_last_sent_date: get_str("notif_daily_summary_last_sent_date", ""),
            quiet_hours_enabled: get_bool("notif_quiet_hours_enabled", false),
            quiet_hours_start: {
                let s = get_str("notif_quiet_hours_start", "23:00");
                if parse_hhmm(&s).is_some() { s } else { "23:00".to_string() }
            },
            quiet_hours_end: {
                let e = get_str("notif_quiet_hours_end", "07:00");
                if parse_hhmm(&e).is_some() { e } else { "07:00".to_string() }
            },
        }
    }

    pub fn save_preferences_conn(
        conn: &Connection,
        prefs: &NotificationPreferences,
    ) -> Result<NotificationPreferences, String> {
        let mut normalized = prefs.clone();
        if parse_hhmm(&normalized.daily_summary_time).is_none() {
            normalized.daily_summary_time = "09:00".to_string();
        }
        if parse_hhmm(&normalized.quiet_hours_start).is_none() {
            normalized.quiet_hours_start = "23:00".to_string();
        }
        if parse_hhmm(&normalized.quiet_hours_end).is_none() {
            normalized.quiet_hours_end = "07:00".to_string();
        }

        let pairs: [(&str, String); 16] = [
            ("notif_global_enabled", normalized.global_enabled.to_string()),
            ("notif_native_os_enabled", normalized.native_os_enabled.to_string()),
            ("notif_tray_only", normalized.tray_only.to_string()),
            ("notif_in_app_enabled", normalized.in_app_enabled.to_string()),
            ("notif_sound_enabled", normalized.sound_enabled.to_string()),
            ("notif_cat_crashes", normalized.cat_crashes.to_string()),
            ("notif_cat_lifecycle", normalized.cat_lifecycle.to_string()),
            ("notif_cat_backups", normalized.cat_backups.to_string()),
            ("notif_cat_updates", normalized.cat_updates.to_string()),
            ("notif_cat_reminders", normalized.cat_reminders.to_string()),
            ("notif_daily_summary_enabled", normalized.daily_summary_enabled.to_string()),
            ("notif_daily_summary_time", normalized.daily_summary_time.clone()),
            ("notif_daily_summary_last_sent_date", normalized.daily_summary_last_sent_date.clone()),
            ("notif_quiet_hours_enabled", normalized.quiet_hours_enabled.to_string()),
            ("notif_quiet_hours_start", normalized.quiet_hours_start.clone()),
            ("notif_quiet_hours_end", normalized.quiet_hours_end.clone()),
        ];

        for (key, value) in &pairs {
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![key, value],
            )
            .map_err(|e| format!("Failed to save notification setting '{}': {}", key, e))?;
        }

        Ok(normalized)
    }

    #[allow(dead_code)]
    pub fn load_preferences(app_handle: &AppHandle) -> NotificationPreferences {
        let state = match app_handle.try_state::<AppState>() {
            Some(s) => s,
            None => return NotificationPreferences::default(),
        };
        let db = match state.db.lock() {
            Ok(g) => g,
            Err(_) => return NotificationPreferences::default(),
        };
        let prefs = match db.get_connection() {
            Ok(conn) => Self::load_preferences_conn(&conn),
            Err(_) => NotificationPreferences::default(),
        };
        prefs
    }

    pub fn list_notifications_conn(conn: &Connection, limit: i64) -> Vec<AppNotification> {
        let clamped_limit = limit.clamp(1, MAX_NOTIFICATION_HISTORY);
        let mut stmt = match conn.prepare(
            "SELECT id, title, message, category, severity, source, server_id, server_name, is_read, action_route, created_at
             FROM app_notifications
             ORDER BY id DESC
             LIMIT ?1",
        ) {
            Ok(s) => s,
            Err(_) => return Vec::new(),
        };

        let iter = stmt.query_map([clamped_limit], |row| {
            Ok(AppNotification {
                id: row.get(0)?,
                title: row.get(1)?,
                message: row.get(2)?,
                category: row.get(3)?,
                severity: row.get(4)?,
                source: row.get(5)?,
                server_id: row.get(6)?,
                server_name: row.get(7)?,
                is_read: row.get::<_, i64>(8)? != 0,
                action_route: row.get(9)?,
                created_at: row.get(10)?,
            })
        });

        match iter {
            Ok(rows) => rows.filter_map(Result::ok).collect(),
            Err(_) => Vec::new(),
        }
    }

    pub fn unread_count_conn(conn: &Connection) -> i64 {
        conn.query_row(
            "SELECT COUNT(*) FROM app_notifications WHERE is_read = 0",
            [],
            |r| r.get::<_, i64>(0),
        )
        .unwrap_or(0)
    }

    pub fn list_reminders_conn(conn: &Connection) -> Vec<AppReminder> {
        let mut stmt = match conn.prepare(
            "SELECT id, title, message, schedule_type, remind_at_time, days_of_week,
                    remind_at_datetime, interval_minutes, severity, server_id, server_type,
                    enabled, notify_native_os, include_in_daily_summary, last_triggered_at, created_at
             FROM app_reminders
             ORDER BY enabled DESC, remind_at_time ASC, id DESC",
        ) {
            Ok(s) => s,
            Err(_) => return Vec::new(),
        };

        let iter = stmt.query_map([], |row| {
            Ok(AppReminder {
                id: row.get(0)?,
                title: row.get(1)?,
                message: row.get(2)?,
                schedule_type: row.get(3)?,
                remind_at_time: row.get(4)?,
                days_of_week: row.get(5)?,
                remind_at_datetime: row.get(6)?,
                interval_minutes: row.get(7)?,
                severity: row.get(8)?,
                server_id: row.get(9)?,
                server_type: row.get(10)?,
                enabled: row.get::<_, i64>(11)? != 0,
                notify_native_os: row.get::<_, i64>(12)? != 0,
                include_in_daily_summary: row.get::<_, i64>(13)? != 0,
                last_triggered_at: row.get(14)?,
                created_at: row.get(15)?,
            })
        });

        match iter {
            Ok(rows) => rows.filter_map(Result::ok).collect(),
            Err(_) => Vec::new(),
        }
    }

    pub fn refresh_tray_tooltip(app_handle: &AppHandle) {
        let unread = {
            let Some(state) = app_handle.try_state::<AppState>() else {
                return;
            };
            let Ok(db) = state.db.lock() else {
                return;
            };
            let Ok(conn) = db.get_connection() else {
                return;
            };
            Self::unread_count_conn(&conn)
        };

        if let Some(tray) = app_handle.tray_by_id("main-tray") {
            let text = if unread > 0 {
                format!("ARK Server Manager ({} unread notification{})", unread, if unread == 1 { "" } else { "s" })
            } else {
                "ARK Server Manager".to_string()
            };
            let _ = tray.set_tooltip(Some(text));
        }
    }

    pub fn is_window_backgrounded(app_handle: &AppHandle) -> bool {
        match app_handle.get_webview_window("main") {
            Some(win) => {
                let visible = win.is_visible().unwrap_or(false);
                let minimized = win.is_minimized().unwrap_or(false);
                let focused = win.is_focused().unwrap_or(false);
                !visible || minimized || !focused
            }
            None => true,
        }
    }

    /// Central notification dispatcher safe to call from any thread (including background
    /// scheduler/watchdog loops when minimized to tray). Never holds the DB lock across awaits.
    pub fn dispatch(app_handle: &AppHandle, req: NotificationDispatch<'_>) -> Option<AppNotification> {
        let now = Local::now();
        let now_rfc3339 = now.to_rfc3339();

        let (prefs, record_opt) = {
            let state = app_handle.try_state::<AppState>()?;
            let db = state.db.lock().ok()?;
            let conn = db.get_connection().ok()?;

            let prefs = Self::load_preferences_conn(&conn);
            if !prefs.global_enabled {
                return None;
            }
            if !req.force_os_notification && !category_enabled(&prefs, req.category) {
                return None;
            }

            // Insert into persistent feed
            let insert_res = conn.execute(
                "INSERT INTO app_notifications (title, message, category, severity, source, server_id, server_name, is_read, action_route, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8, ?9)",
                params![
                    req.title,
                    req.message,
                    req.category,
                    req.severity,
                    req.source,
                    req.server_id,
                    req.server_name,
                    req.action_route,
                    now_rfc3339,
                ],
            );

            if let Err(e) = insert_res {
                log::warn!("🔔 [Notifications] Failed to record notification: {}", e);
                return None;
            }

            let inserted_id = conn.last_insert_rowid();

            // Prune oldest read entries if feed exceeds MAX_NOTIFICATION_HISTORY
            let _ = conn.execute(
                "DELETE FROM app_notifications
                 WHERE id NOT IN (SELECT id FROM app_notifications ORDER BY id DESC LIMIT ?1)",
                [MAX_NOTIFICATION_HISTORY],
            );

            let record = AppNotification {
                id: inserted_id,
                title: req.title.to_string(),
                message: req.message.to_string(),
                category: req.category.to_string(),
                severity: req.severity.to_string(),
                source: req.source.to_string(),
                server_id: req.server_id,
                server_name: req.server_name.clone(),
                is_read: false,
                action_route: req.action_route.clone(),
                created_at: now_rfc3339,
            };
            (prefs, Some(record))
        };

        let record = record_opt?;

        // Notify mounted frontend views
        let _ = app_handle.emit("global-notification", &record);
        Self::refresh_tray_tooltip(app_handle);

        // Decide whether to deliver a native desktop OS notification (including when hidden to tray)
        let backgrounded = Self::is_window_backgrounded(app_handle);
        let allow_quiet = if prefs.quiet_hours_enabled && req.severity != "critical" && !req.force_os_notification {
            !is_within_quiet_hours((now.hour(), now.minute()), &prefs.quiet_hours_start, &prefs.quiet_hours_end)
        } else {
            true
        };

        let should_send_os = req.force_os_notification
            || (prefs.native_os_enabled && allow_quiet && (!prefs.tray_only || backgrounded));

        if should_send_os {
            let custom = req.category == "update" && req.source == "app-updater"
                && super::app_updater::show_update_toast(app_handle,
                    &super::app_updater::get_app_update_state(app_handle.clone()), prefs.sound_enabled);
            if !custom { Self::show_native_os_toast(
                app_handle,
                &record.title,
                &record.message,
                prefs.sound_enabled,
            ); }
        }

        Some(record)
    }

    pub fn show_native_os_toast(
        app_handle: &AppHandle,
        title: &str,
        body: &str,
        sound_enabled: bool,
    ) {
        #[cfg(windows)]
        {
            use tauri_winrt_notification::{IconCrop, Sound, Toast};
            let identifier = app_handle.config().identifier.clone();
            let product_name = app_handle
                .config()
                .product_name
                .clone()
                .unwrap_or_else(|| "ARK Server Manager".to_string());
            let mut toast = Toast::new(&identifier)
                .title(title)
                .text1(body)
                .sound(sound_enabled.then_some(Sound::Default));
            if let Some(icon_path) = ensure_windows_toast_icon_path(app_handle) {
                toast = toast.icon(&icon_path, IconCrop::Square, &product_name);
            }
            match toast.show() {
                Ok(()) => return,
                Err(e) => {
                    log::warn!(
                        "🔔 [Notifications] WinRT toast with AUMID '{}' failed ({}); falling back to plugin.",
                        identifier,
                        e
                    );
                }
            }
        }

        let mut builder = app_handle
            .notification()
            .builder()
            .title(title)
            .body(body);

        if !sound_enabled {
            builder = builder.silent();
        }

        if let Err(e) = builder.show() {
            log::warn!("🔔 [Notifications] Native OS toast error: {}", e);
        }
    }

    pub fn build_daily_summary_conn(conn: &Connection, now: DateTime<Local>) -> DailySummarySnapshot {
        let mut total_servers = 0usize;
        let mut online_servers = 0usize;
        let mut crashed_servers = 0usize;
        let mut stopped_servers = 0usize;

        for table in ["servers", "ase_servers"] {
            if let Ok(mut stmt) = conn.prepare(&format!("SELECT status FROM {}", table)) {
                if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
                    for st in rows.filter_map(Result::ok) {
                        total_servers += 1;
                        match st.to_ascii_lowercase().as_str() {
                            "online" | "running" => online_servers += 1,
                            "crashed" | "startup_timeout" => crashed_servers += 1,
                            _ => stopped_servers += 1,
                        }
                    }
                }
            }
        }

        let backups_last_24h: usize = conn
            .query_row(
                "SELECT COUNT(*) FROM backups WHERE datetime(created_at) >= datetime('now', '-1 day')",
                [],
                |r| r.get::<_, i64>(0),
            )
            .unwrap_or(0)
            .max(0) as usize;

        let reminders = Self::list_reminders_conn(conn);
        let today_dow = now.weekday().num_days_from_sunday();
        let today_prefix = now.format("%Y-%m-%d").to_string();

        let enabled_reminders: Vec<&AppReminder> = reminders.iter().filter(|r| r.enabled).collect();
        let due_today_reminders: Vec<String> = enabled_reminders
            .iter()
            .filter(|r| r.include_in_daily_summary)
            .filter(|r| match r.schedule_type.as_str() {
                "daily" => true,
                "weekly" => parse_days_of_week(&r.days_of_week).contains(&today_dow),
                "once" => r
                    .remind_at_datetime
                    .as_deref()
                    .is_some_and(|dt| dt.starts_with(&today_prefix)),
                "interval" => true,
                _ => false,
            })
            .take(5)
            .map(|r| {
                if r.schedule_type == "interval" {
                    format!("{} (every {}m)", r.title, r.interval_minutes)
                } else {
                    format!("{} ({})", r.title, r.remind_at_time)
                }
            })
            .collect();

        let title = format!("Daily Server Summary — {}", now.format("%b %d"));
        let mut parts = vec![format!(
            "{}/{} servers online",
            online_servers, total_servers
        )];
        if crashed_servers > 0 {
            parts.push(format!("{} crashed", crashed_servers));
        }
        parts.push(format!("{} backups (24h)", backups_last_24h));

        let mut body = parts.join(" · ");
        if !due_today_reminders.is_empty() {
            body.push_str(&format!("\nReminders: {}", due_today_reminders.join(", ")));
        } else if enabled_reminders.is_empty() {
            body.push_str("\nNo active reminders scheduled.");
        }

        DailySummarySnapshot {
            total_servers,
            online_servers,
            crashed_servers,
            stopped_servers,
            backups_last_24h,
            enabled_reminders_count: enabled_reminders.len(),
            due_today_reminders,
            title,
            body,
        }
    }

    pub async fn trigger_daily_summary(
        app_handle: &AppHandle,
        manual_trigger: bool,
    ) -> Option<AppNotification> {
        let now = Local::now();
        let today = now.format("%Y-%m-%d").to_string();

        let summary_opt = {
            let state = app_handle.try_state::<AppState>()?;
            let db = state.db.lock().ok()?;
            let conn = db.get_connection().ok()?;

            if !manual_trigger {
                let prefs = Self::load_preferences_conn(&conn);
                if !is_daily_summary_due(&prefs, now) {
                    return None;
                }
                let _ = conn.execute(
                    "INSERT INTO settings (key, value) VALUES ('notif_daily_summary_last_sent_date', ?1)
                     ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    [today],
                );
            }

            Some(Self::build_daily_summary_conn(&conn, now))
        };

        let summary = summary_opt?;
        let severity = if summary.crashed_servers > 0 {
            "warning"
        } else {
            "info"
        };

        let notif = Self::dispatch(
            app_handle,
            NotificationDispatch {
                title: &summary.title,
                message: &summary.body,
                category: "summary",
                severity,
                source: "global",
                server_id: None,
                server_name: None,
                action_route: Some("/settings?tab=notifications".to_string()),
                force_os_notification: manual_trigger,
            },
        );

        let _ = app_handle.emit("notification-prefs-changed", ());
        notif
    }

    /// Evaluated every minute by SchedulerService (runs even when minimized to tray).
    pub async fn process_scheduled_tick(app_handle: &AppHandle, now: DateTime<Local>) {
        // 1. Evaluate custom/scheduled reminders
        let due_reminders: Vec<(AppReminder, bool)> = {
            let Some(state) = app_handle.try_state::<AppState>() else {
                return;
            };
            let Ok(db) = state.db.lock() else {
                return;
            };
            let Ok(conn) = db.get_connection() else {
                return;
            };

            let prefs = Self::load_preferences_conn(&conn);
            if !prefs.global_enabled {
                Vec::new()
            } else {
                let reminders = Self::list_reminders_conn(&conn);
                let mut due = Vec::new();
                let now_str = now.to_rfc3339();
                for r in reminders {
                    if is_reminder_due(&r, now) {
                        let disable_after = r.schedule_type == "once";
                        if disable_after {
                            let _ = conn.execute(
                                "UPDATE app_reminders SET last_triggered_at = ?1, enabled = 0 WHERE id = ?2",
                                params![now_str, r.id],
                            );
                        } else {
                            let _ = conn.execute(
                                "UPDATE app_reminders SET last_triggered_at = ?1 WHERE id = ?2",
                                params![now_str, r.id],
                            );
                        }
                        due.push((r, prefs.cat_reminders));
                    }
                }
                due
            }
        };

        if !due_reminders.is_empty() {
            for (reminder, cat_enabled) in &due_reminders {
                if !*cat_enabled && !reminder.notify_native_os {
                    continue;
                }
                let msg = if reminder.message.trim().is_empty() {
                    format!("Scheduled {} reminder", reminder.schedule_type)
                } else {
                    reminder.message.clone()
                };
                Self::dispatch(
                    app_handle,
                    NotificationDispatch {
                        title: &format!("Reminder: {}", reminder.title),
                        message: &msg,
                        category: "reminder",
                        severity: &reminder.severity,
                        source: &reminder.server_type,
                        server_id: reminder.server_id,
                        server_name: None,
                        action_route: Some("/settings?tab=notifications".to_string()),
                        force_os_notification: false,
                    },
                );
            }
            let _ = app_handle.emit("reminders-updated", ());
        }

        // 2. Evaluate daily summary schedule
        Self::trigger_daily_summary(app_handle, false).await;
    }
}

pub fn category_enabled(prefs: &NotificationPreferences, category: &str) -> bool {
    match category {
        "crash" => prefs.cat_crashes,
        "server" => prefs.cat_lifecycle,
        "backup" => prefs.cat_backups,
        "update" => prefs.cat_updates,
        "reminder" | "summary" => prefs.cat_reminders,
        _ => true,
    }
}

pub fn parse_hhmm(raw: &str) -> Option<(u32, u32)> {
    let mut parts = raw.trim().split(':');
    let h = parts.next()?.parse::<u32>().ok()?;
    let m = parts.next()?.parse::<u32>().ok()?;
    if parts.next().is_some() || h >= 24 || m >= 60 {
        return None;
    }
    Some((h, m))
}

pub fn parse_days_of_week(raw: &str) -> Vec<u32> {
    raw.split(',')
        .filter_map(|s| s.trim().parse::<u32>().ok())
        .filter(|&d| d < 7)
        .collect()
}

pub fn is_within_quiet_hours(now_hm: (u32, u32), start_str: &str, end_str: &str) -> bool {
    let Some((sh, sm)) = parse_hhmm(start_str) else {
        return false;
    };
    let Some((eh, em)) = parse_hhmm(end_str) else {
        return false;
    };
    let now_m = now_hm.0 * 60 + now_hm.1;
    let start_m = sh * 60 + sm;
    let end_m = eh * 60 + em;
    if start_m == end_m {
        return false;
    }
    if start_m < end_m {
        now_m >= start_m && now_m < end_m
    } else {
        // Wraps past midnight (e.g. 23:00 -> 07:00)
        now_m >= start_m || now_m < end_m
    }
}

pub fn is_daily_summary_due(prefs: &NotificationPreferences, now: DateTime<Local>) -> bool {
    if !prefs.global_enabled || !prefs.daily_summary_enabled {
        return false;
    }
    let today = now.format("%Y-%m-%d").to_string();
    if prefs.daily_summary_last_sent_date == today {
        return false;
    }
    let Some((target_h, target_m)) = parse_hhmm(&prefs.daily_summary_time) else {
        return false;
    };
    let now_mins = (now.hour() * 60 + now.minute()) as i32;
    let target_mins = (target_h * 60 + target_m) as i32;
    let diff = now_mins - target_mins;
    (0..=15).contains(&diff)
}

pub fn parse_datetime_flexible(raw: &str) -> Option<NaiveDateTime> {
    let trimmed = raw.trim();
    if let Ok(dt) = DateTime::parse_from_rfc3339(trimmed) {
        return Some(dt.with_timezone(&Local).naive_local());
    }
    for fmt in ["%Y-%m-%dT%H:%M", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d %H:%M:%S"] {
        if let Ok(naive) = NaiveDateTime::parse_from_str(trimmed, fmt) {
            return Some(naive);
        }
    }
    None
}

pub fn is_reminder_due(reminder: &AppReminder, now: DateTime<Local>) -> bool {
    if !reminder.enabled {
        return false;
    }

    let today = now.format("%Y-%m-%d").to_string();
    let now_mins = (now.hour() * 60 + now.minute()) as i32;

    match reminder.schedule_type.as_str() {
        "once" => {
            if reminder.last_triggered_at.is_some() {
                return false;
            }
            let Some(ref raw_dt) = reminder.remind_at_datetime else {
                return false;
            };
            let Some(target) = parse_datetime_flexible(raw_dt) else {
                return false;
            };
            now.naive_local() >= target
        }
        "weekly" => {
            let days = parse_days_of_week(&reminder.days_of_week);
            let today_dow = now.weekday().num_days_from_sunday();
            if !days.is_empty() && !days.contains(&today_dow) {
                return false;
            }
            if reminder
                .last_triggered_at
                .as_deref()
                .and_then(parse_datetime_flexible)
                .is_some_and(|dt| dt.format("%Y-%m-%d").to_string() == today)
            {
                return false;
            }
            let Some((th, tm)) = parse_hhmm(&reminder.remind_at_time) else {
                return false;
            };
            let target_mins = (th * 60 + tm) as i32;
            let diff = now_mins - target_mins;
            (0..=5).contains(&diff)
        }
        "interval" => {
            let interval = reminder.interval_minutes.max(1);
            let reference = reminder
                .last_triggered_at
                .as_deref()
                .and_then(parse_datetime_flexible)
                .or_else(|| parse_datetime_flexible(&reminder.created_at));
            let Some(ref_dt) = reference else {
                return false;
            };
            (now.naive_local() - ref_dt).num_minutes() >= interval
        }
        _ => {
            // "daily"
            if reminder
                .last_triggered_at
                .as_deref()
                .and_then(parse_datetime_flexible)
                .is_some_and(|dt| dt.format("%Y-%m-%d").to_string() == today)
            {
                return false;
            }
            let Some((th, tm)) = parse_hhmm(&reminder.remind_at_time) else {
                return false;
            };
            let target_mins = (th * 60 + tm) as i32;
            let diff = now_mins - target_mins;
            (0..=5).contains(&diff)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn sample_reminder(schedule_type: &str) -> AppReminder {
        AppReminder {
            id: 1,
            title: "Wipe Warning".to_string(),
            message: "Check cluster saves".to_string(),
            schedule_type: schedule_type.to_string(),
            remind_at_time: "09:00".to_string(),
            days_of_week: "0,1,2,3,4,5,6".to_string(),
            remind_at_datetime: None,
            interval_minutes: 60,
            severity: "info".to_string(),
            server_id: None,
            server_type: "global".to_string(),
            enabled: true,
            notify_native_os: true,
            include_in_daily_summary: true,
            last_triggered_at: None,
            created_at: "2026-12-16T08:00:00+00:00".to_string(),
        }
    }

    #[test]
    fn quiet_hours_handles_midnight_wrap_and_same_day() {
        assert!(is_within_quiet_hours((23, 30), "23:00", "07:00"));
        assert!(is_within_quiet_hours((2, 15), "23:00", "07:00"));
        assert!(!is_within_quiet_hours((12, 0), "23:00", "07:00"));
        assert!(!is_within_quiet_hours((7, 0), "23:00", "07:00"));

        assert!(is_within_quiet_hours((14, 0), "13:00", "15:00"));
        assert!(!is_within_quiet_hours((16, 0), "13:00", "15:00"));
    }

    #[test]
    fn daily_summary_due_guards_same_day_duplicates() {
        let mut prefs = NotificationPreferences::default();
        prefs.daily_summary_time = "09:00".to_string();

        let on_time = Local.with_ymd_and_hms(2026, 12, 16, 9, 2, 0).unwrap();
        assert!(is_daily_summary_due(&prefs, on_time));

        let too_early = Local.with_ymd_and_hms(2026, 12, 16, 8, 59, 0).unwrap();
        assert!(!is_daily_summary_due(&prefs, too_early));

        let too_late = Local.with_ymd_and_hms(2026, 12, 16, 9, 20, 0).unwrap();
        assert!(!is_daily_summary_due(&prefs, too_late));

        prefs.daily_summary_last_sent_date = "2026-12-16".to_string();
        assert!(!is_daily_summary_due(&prefs, on_time));
    }

    #[test]
    fn reminder_due_logic_covers_daily_weekly_once_and_interval() {
        // 2026-12-16 is a Wednesday (weekday num_days_from_sunday = 3)
        let wed_0901 = Local.with_ymd_and_hms(2026, 12, 16, 9, 1, 0).unwrap();

        let mut daily = sample_reminder("daily");
        assert!(is_reminder_due(&daily, wed_0901));
        daily.last_triggered_at = Some(wed_0901.to_rfc3339());
        assert!(!is_reminder_due(&daily, wed_0901));

        let mut weekly = sample_reminder("weekly");
        weekly.days_of_week = "3".to_string();
        assert!(is_reminder_due(&weekly, wed_0901));
        weekly.days_of_week = "1,5".to_string();
        assert!(!is_reminder_due(&weekly, wed_0901));

        let mut once = sample_reminder("once");
        once.remind_at_datetime = Some("2026-12-16T09:00".to_string());
        assert!(is_reminder_due(&once, wed_0901));
        once.last_triggered_at = Some(wed_0901.to_rfc3339());
        assert!(!is_reminder_due(&once, wed_0901));

        let mut interval = sample_reminder("interval");
        interval.created_at = Local.with_ymd_and_hms(2026, 12, 16, 8, 0, 0).unwrap().to_rfc3339();
        interval.interval_minutes = 60;
        assert!(is_reminder_due(&interval, wed_0901));
        interval.last_triggered_at = Some(Local.with_ymd_and_hms(2026, 12, 16, 8, 30, 0).unwrap().to_rfc3339());
        assert!(!is_reminder_due(&interval, wed_0901));
    }

    #[test]
    fn toast_icon_extraction_writes_valid_png_and_skips_identical_rewrite() {
        let dir = std::env::temp_dir().join(format!("asm-toast-icon-{}", rand::random::<u64>()));
        let icon_path = dir.join("notifications").join("app-icon.png");
        let sample = include_bytes!("../../icons/128x128.png");
        assert!(sample.starts_with(b"\x89PNG\r\n\x1a\n"));

        assert!(write_toast_icon_if_changed(&icon_path, sample).unwrap());
        assert_eq!(std::fs::read(&icon_path).unwrap(), sample);
        assert!(!write_toast_icon_if_changed(&icon_path, sample).unwrap());

        std::fs::write(&icon_path, b"stale").unwrap();
        assert!(write_toast_icon_if_changed(&icon_path, sample).unwrap());
        assert_eq!(std::fs::read(&icon_path).unwrap(), sample);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reg_value_matches_parses_exact_reg_query_output() {
        let output = "\r\nHKEY_CURRENT_USER\\Software\\Classes\\AppUserModelId\\com.ark.asaservermanager\r\n    IconUri    REG_SZ    C:\\Users\\test\\AppData\\Roaming\\com.ark.asaservermanager\\notifications\\app-icon.png\r\n";
        assert!(reg_value_matches(
            output,
            "IconUri",
            r"C:\Users\test\AppData\Roaming\com.ark.asaservermanager\notifications\app-icon.png"
        ));
        assert!(!reg_value_matches(output, "IconUri", r"C:\other\app-icon.png"));
        assert!(!reg_value_matches(output, "DisplayName", "ARK Server Manager"));
    }
}
