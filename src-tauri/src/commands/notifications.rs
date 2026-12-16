use crate::services::notifications::{
    parse_hhmm, AppNotification, AppReminder, CreateReminderRequest, DailySummarySnapshot,
    NotificationDispatch, NotificationPreferences, NotificationService,
};
use crate::AppState;
use chrono::Local;
use rusqlite::params;
use tauri::{AppHandle, Emitter, State};

#[tauri::command]
pub async fn get_notification_preferences(
    state: State<'_, AppState>,
) -> Result<NotificationPreferences, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    Ok(NotificationService::load_preferences_conn(&conn))
}

#[tauri::command]
pub async fn save_notification_preferences(
    app_handle: AppHandle,
    state: State<'_, AppState>,
    preferences: NotificationPreferences,
) -> Result<NotificationPreferences, String> {
    let saved = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        NotificationService::save_preferences_conn(&conn, &preferences)?
    };
    let _ = app_handle.emit("notification-prefs-changed", &saved);
    Ok(saved)
}

#[tauri::command]
pub async fn get_notifications(
    state: State<'_, AppState>,
    limit: Option<i64>,
) -> Result<Vec<AppNotification>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    Ok(NotificationService::list_notifications_conn(&conn, limit.unwrap_or(50)))
}

#[tauri::command]
pub async fn mark_notification_read(
    app_handle: AppHandle,
    state: State<'_, AppState>,
    notification_id: i64,
) -> Result<(), String> {
    {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE app_notifications SET is_read = 1 WHERE id = ?1",
            [notification_id],
        )
        .map_err(|e| e.to_string())?;
    }
    NotificationService::refresh_tray_tooltip(&app_handle);
    let _ = app_handle.emit("notifications-updated", ());
    Ok(())
}

#[tauri::command]
pub async fn mark_all_notifications_read(
    app_handle: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        conn.execute("UPDATE app_notifications SET is_read = 1 WHERE is_read = 0", [])
            .map_err(|e| e.to_string())?;
    }
    NotificationService::refresh_tray_tooltip(&app_handle);
    let _ = app_handle.emit("notifications-updated", ());
    Ok(())
}

#[tauri::command]
pub async fn clear_notifications(
    app_handle: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM app_notifications", [])
            .map_err(|e| e.to_string())?;
    }
    NotificationService::refresh_tray_tooltip(&app_handle);
    let _ = app_handle.emit("notifications-updated", ());
    Ok(())
}

#[tauri::command]
pub async fn emit_global_notification(
    app_handle: AppHandle,
    title: String,
    message: String,
    category: Option<String>,
    severity: Option<String>,
    source: Option<String>,
    server_id: Option<i64>,
    server_name: Option<String>,
    action_route: Option<String>,
) -> Result<Option<AppNotification>, String> {
    Ok(NotificationService::dispatch(
        &app_handle,
        NotificationDispatch {
            title: &title,
            message: &message,
            category: category.as_deref().unwrap_or("system"),
            severity: severity.as_deref().unwrap_or("info"),
            source: source.as_deref().unwrap_or("global"),
            server_id,
            server_name,
            action_route,
            force_os_notification: false,
        },
    ))
}

#[tauri::command]
pub async fn send_test_notification(
    app_handle: AppHandle,
) -> Result<Option<AppNotification>, String> {
    Ok(NotificationService::dispatch(
        &app_handle,
        NotificationDispatch {
            title: "ARK Server Manager — Test Alert",
            message: "Native OS notifications and tray alerts are active.",
            category: "system",
            severity: "info",
            source: "global",
            server_id: None,
            server_name: None,
            action_route: Some("/settings?tab=notifications".to_string()),
            force_os_notification: true,
        },
    ))
}

#[tauri::command]
pub async fn preview_daily_summary(
    state: State<'_, AppState>,
) -> Result<DailySummarySnapshot, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    Ok(NotificationService::build_daily_summary_conn(&conn, Local::now()))
}

#[tauri::command]
pub async fn trigger_daily_summary_now(
    app_handle: AppHandle,
) -> Result<Option<AppNotification>, String> {
    Ok(NotificationService::trigger_daily_summary(&app_handle, true).await)
}

#[tauri::command]
pub async fn get_reminders(
    state: State<'_, AppState>,
) -> Result<Vec<AppReminder>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    Ok(NotificationService::list_reminders_conn(&conn))
}

#[tauri::command]
pub async fn create_reminder(
    app_handle: AppHandle,
    state: State<'_, AppState>,
    request: CreateReminderRequest,
) -> Result<AppReminder, String> {
    let title = request.title.trim().to_string();
    if title.is_empty() {
        return Err("Reminder title cannot be empty".to_string());
    }
    let remind_time = if parse_hhmm(&request.remind_at_time).is_some() {
        request.remind_at_time.trim().to_string()
    } else {
        "09:00".to_string()
    };
    let schedule_type = match request.schedule_type.as_str() {
        "daily" | "weekly" | "once" | "interval" => request.schedule_type.clone(),
        _ => "daily".to_string(),
    };
    let now_str = Local::now().to_rfc3339();
    let interval_mins = request.interval_minutes.max(1);

    let created = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO app_reminders (
                title, message, schedule_type, remind_at_time, days_of_week,
                remind_at_datetime, interval_minutes, severity, server_id, server_type,
                enabled, notify_native_os, include_in_daily_summary, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            params![
                title,
                request.message.trim(),
                schedule_type,
                remind_time,
                request.days_of_week,
                request.remind_at_datetime,
                interval_mins,
                request.severity,
                request.server_id,
                request.server_type,
                if request.enabled { 1 } else { 0 },
                if request.notify_native_os { 1 } else { 0 },
                if request.include_in_daily_summary { 1 } else { 0 },
                now_str,
            ],
        )
        .map_err(|e| format!("Failed to create reminder: {}", e))?;

        let new_id = conn.last_insert_rowid();
        NotificationService::list_reminders_conn(&conn)
            .into_iter()
            .find(|r| r.id == new_id)
            .ok_or_else(|| "Created reminder could not be reloaded".to_string())?
    };

    let _ = app_handle.emit("reminders-updated", ());
    Ok(created)
}

#[tauri::command]
pub async fn update_reminder(
    app_handle: AppHandle,
    state: State<'_, AppState>,
    id: i64,
    request: CreateReminderRequest,
) -> Result<AppReminder, String> {
    let title = request.title.trim().to_string();
    if title.is_empty() {
        return Err("Reminder title cannot be empty".to_string());
    }
    let remind_time = if parse_hhmm(&request.remind_at_time).is_some() {
        request.remind_at_time.trim().to_string()
    } else {
        "09:00".to_string()
    };
    let schedule_type = match request.schedule_type.as_str() {
        "daily" | "weekly" | "once" | "interval" => request.schedule_type.clone(),
        _ => "daily".to_string(),
    };
    let interval_mins = request.interval_minutes.max(1);

    let updated = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE app_reminders SET
                title = ?1, message = ?2, schedule_type = ?3, remind_at_time = ?4,
                days_of_week = ?5, remind_at_datetime = ?6, interval_minutes = ?7,
                severity = ?8, server_id = ?9, server_type = ?10, enabled = ?11,
                notify_native_os = ?12, include_in_daily_summary = ?13,
                last_triggered_at = CASE WHEN schedule_type != ?3 THEN NULL ELSE last_triggered_at END
             WHERE id = ?14",
            params![
                title,
                request.message.trim(),
                schedule_type,
                remind_time,
                request.days_of_week,
                request.remind_at_datetime,
                interval_mins,
                request.severity,
                request.server_id,
                request.server_type,
                if request.enabled { 1 } else { 0 },
                if request.notify_native_os { 1 } else { 0 },
                if request.include_in_daily_summary { 1 } else { 0 },
                id,
            ],
        )
        .map_err(|e| format!("Failed to update reminder: {}", e))?;

        NotificationService::list_reminders_conn(&conn)
            .into_iter()
            .find(|r| r.id == id)
            .ok_or_else(|| "Reminder not found".to_string())?
    };

    let _ = app_handle.emit("reminders-updated", ());
    Ok(updated)
}

#[tauri::command]
pub async fn toggle_reminder(
    app_handle: AppHandle,
    state: State<'_, AppState>,
    id: i64,
    enabled: bool,
) -> Result<(), String> {
    {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE app_reminders SET enabled = ?1 WHERE id = ?2",
            params![if enabled { 1 } else { 0 }, id],
        )
        .map_err(|e| e.to_string())?;
    }
    let _ = app_handle.emit("reminders-updated", ());
    Ok(())
}

#[tauri::command]
pub async fn delete_reminder(
    app_handle: AppHandle,
    state: State<'_, AppState>,
    id: i64,
) -> Result<(), String> {
    {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM app_reminders WHERE id = ?1", [id])
            .map_err(|e| e.to_string())?;
    }
    let _ = app_handle.emit("reminders-updated", ());
    Ok(())
}
