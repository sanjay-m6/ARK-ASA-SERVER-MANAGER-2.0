use crate::commands::rcon::RconState;
use crate::commands::scheduler::ScheduledTask;
use crate::models::RestoreOptions;
use crate::commands::server::maintenance;
use crate::AppState;
use chrono::{DateTime, Datelike, Local, Timelike, Utc};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{LazyLock, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tokio::time::sleep;

static LAST_ADVANCED_RUN: LazyLock<Mutex<HashMap<i64, DateTime<Local>>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static AUTO_UPDATE_COOLDOWNS: LazyLock<Mutex<HashMap<i64, (DateTime<Local>, u32)>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static PENDING_AUTO_UPDATES: LazyLock<Mutex<HashSet<i64>>> = LazyLock::new(|| Mutex::new(HashSet::new()));

pub(crate) fn steam_app_id_for_server_type(server_type: &str) -> &'static str {
    if server_type.eq_ignore_ascii_case("ASE") {
        "376030"
    } else {
        "2430930"
    }
}

pub struct SchedulerService {
    app_handle: AppHandle,
}

// Helper struct for Basic Mode settings
struct BasicSetting {
    server_id: i64,
    interval: i32,
    warnings: String,
    next_run: Option<String>,
}

impl SchedulerService {
    pub fn new(app_handle: AppHandle) -> Self {
        Self { app_handle }
    }

    pub fn start(&self) {
        let app_handle = self.app_handle.clone();

        tauri::async_runtime::spawn(async move {
            log::info!("📅 Scheduler Service Started");

            loop {
                // Wait for the next minute to start
                let now = Local::now();
                let _verify_time = now; // Capture time for loop processing

                // Calculate seconds until next minute
                let seconds_until_next_minute = 60 - now.second();
                sleep(Duration::from_secs(seconds_until_next_minute as u64)).await;

                // Little buffer to ensure we are in the new minute
                sleep(Duration::from_millis(500)).await;

                let check_time = Local::now();
                Self::process_tasks(&app_handle, check_time).await;
            }
        });
    }

    async fn process_tasks(app_handle: &AppHandle, time: DateTime<Local>) {
        let state = app_handle.state::<AppState>();

        // 1. Process Advanced Tasks
        let advanced_tasks = {
            let db = match state.db.lock() {
                Ok(guard) => guard,
                Err(_) => return,
            };
            let conn = match db.get_connection() {
                Ok(conn) => conn,
                Err(_) => return,
            };

            // Fetch tasks where scheduler mode is Advanced or NULL (Legacy)
            // We ignore servers that are set to 'basic' or 'disabled'
            let mut stmt = match conn.prepare(
                "SELECT t.id, t.server_id, t.task_type, t.cron_expression, t.command, t.message, t.pre_warning_minutes, t.last_run, t.task_name 
                 FROM scheduled_tasks t 
                 LEFT JOIN scheduler_settings s ON t.server_id = s.server_id 
                 WHERE t.enabled = 1 AND (s.mode IS NULL OR s.mode = 'advanced')"
            ) {
                Ok(s) => s,
                Err(_) => return,
            };

            let iter = stmt.query_map([], |row| {
                Ok(ScheduledTask {
                    id: row.get(0)?,
                    server_id: row.get(1)?,
                    task_type: row.get(2)?,
                    cron_expression: row.get(3)?,
                    command: row.get(4)?,
                    message: row.get(5)?,
                    pre_warning_minutes: row.get(6)?,
                    enabled: true,
                    last_run: row.get(7)?,
                    created_at: String::new(),
                    task_name: row.get(8).unwrap_or(None),
                })
            });

            match iter {
                Ok(rows) => rows.filter_map(|r| r.ok()).collect::<Vec<_>>(),
                Err(_) => Vec::new(),
            }
        };

        for task in advanced_tasks {
            // Guard: Never re-run a task if it executed within the last 55 seconds
            if let Some(ref lr) = task.last_run {
                if let Some(lr_dt) = parse_db_datetime_local(lr) {
                    if (time - lr_dt).num_seconds() < 55 {
                        continue;
                    }
                }
            }

            if Self::is_due(&task.cron_expression, &time) {
                log::info!(
                    "🚀 Scheduler: Executing Advanced Task {} ({})",
                    task.id,
                    task.task_type
                );
                let app_c = app_handle.clone();
                let task_c = task.clone();
                tauri::async_runtime::spawn(async move {
                    Self::execute_task(&app_c, &task_c).await;
                });

                let now_str = Local::now().to_rfc3339();
                if let Ok(db) = state.db.lock() {
                    if let Ok(conn) = db.get_connection() {
                        let _ = conn.execute(
                            "UPDATE scheduled_tasks SET last_run = ?1 WHERE id = ?2",
                            rusqlite::params![now_str, task.id],
                        );
                    }
                }
            } else if task.pre_warning_minutes > 0 {
                // Legacy Cron Warning Logic: hard to predict exactly without parsing cron ahead of time.
                // Advanced mode usually implies user knows cron.
                // We could add a "next_run" column to scheduled_tasks and pre-calc it like Basic mode.
                // For now, retaining primitive support or relying on user to add separate Warning tasks.
            }
        }

        // 2. Process ASA Scheduler Settings
        Self::process_asa_scheduler_settings(app_handle, time).await;

        // 3. Process ASE Tasks
        Self::process_ase_tasks(app_handle, time).await;

        // 4. Process ASE Scheduler Settings
        Self::process_ase_scheduler_settings(app_handle, time).await;

        // 5. Process Backup Policies (Only run auto-backups when server is ONLINE)
        Self::process_backup_policies(app_handle, time).await;

        // 6. Process Steam Auto-Updates (Only when auto_update setting is enabled)
        Self::process_auto_updates(app_handle, time).await;

        // 7. Scheduled routines (opening hours, maintenance, events)
        crate::services::routines::process_due_routines(app_handle, time).await;

        // 8. Global Reminders & Daily Summary Native OS Notifications
        crate::services::notifications::NotificationService::process_scheduled_tick(app_handle, time).await;
    }

    async fn process_ase_tasks(app_handle: &AppHandle, time: DateTime<Local>) {
        let state = app_handle.state::<AppState>();
        
        let ase_tasks = {
            let db = match state.db.lock() {
                Ok(guard) => guard,
                Err(_) => return,
            };
            let conn = match db.get_connection() {
                Ok(conn) => conn,
                Err(_) => return,
            };

            let mut stmt = match conn.prepare(
                "SELECT id, server_id, task_type, cron_expr, command, message, pre_warning_minutes, enabled, last_run \
                 FROM ase_scheduled_tasks WHERE enabled = 1"
            ) {
                Ok(s) => s,
                Err(_) => return,
            };

            let iter = stmt.query_map([], |row| {
                Ok(crate::ase::models::AseScheduledTask {
                    id: row.get(0)?,
                    server_id: row.get(1)?,
                    task_type: row.get(2)?,
                    cron_expr: row.get(3)?,
                    command: row.get(4)?,
                    message: row.get(5)?,
                    pre_warning_minutes: row.get(6)?,
                    enabled: row.get::<_, i32>(7)? != 0,
                    last_run: row.get(8)?,
                })
            });

            match iter {
                Ok(rows) => rows.filter_map(|r| r.ok()).collect::<Vec<_>>(),
                Err(_) => Vec::new(),
            }
        };

        for task in ase_tasks {
            if let Some(ref lr) = task.last_run {
                if let Some(lr_dt) = parse_db_datetime_local(lr) {
                    if (time - lr_dt).num_seconds() < 55 {
                        continue;
                    }
                }
            }

            if Self::is_due(&task.cron_expr, &time) {
                log::info!("🚀 ASE Scheduler: Executing Task {} ({})", task.id, task.task_type);
                
                let app=app_handle.clone();
                let scheduled=ScheduledTask {
                    id:task.id,server_id:task.server_id,task_type:task.task_type,
                    command:task.command,message:task.message,pre_warning_minutes:task.pre_warning_minutes,
                    cron_expression:task.cron_expr,enabled:task.enabled,last_run:task.last_run,
                    task_name:None,created_at:String::new()
                };
                tauri::async_runtime::spawn(async move {
                    let result=dispatch_profile_task(&app,&scheduled,true).await;
                    task_result(&app,scheduled.server_id,true,scheduled.id,result);
                });

                let now_str = Local::now().to_rfc3339();
                if let Ok(db) = state.db.lock() {
                    if let Ok(conn) = db.get_connection() {
                        let _ = conn.execute(
                            "UPDATE ase_scheduled_tasks SET last_run = ?1 WHERE id = ?2",
                            rusqlite::params![now_str, task.id],
                        );
                    }
                }
            }
        }
    }

    async fn process_ase_scheduler_settings(app_handle: &AppHandle, time: DateTime<Local>) {
        let state = app_handle.state::<AppState>();
        
        let settings_list = {
            let db = match state.db.lock() {
                Ok(guard) => guard,
                Err(_) => return,
            };
            let conn = match db.get_connection() {
                Ok(conn) => conn,
                Err(_) => return,
            };

            let mut stmt = match conn.prepare(
                "SELECT server_id, mode, basic_interval_hours, basic_warning_minutes, next_run_basic, \
                 advanced_time, advanced_days, advanced_warning_minutes, advanced_shutdown, advanced_backup, advanced_update, \
                 advanced_restart, advanced_dino_wipe \
                 FROM ase_scheduler_settings WHERE mode != 'disabled'"
            ) {
                Ok(s) => s,
                Err(_) => return,
            };

            let iter = stmt.query_map([], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, i32>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, Option<String>>(4)?,
                    row.get::<_, Option<String>>(5)?,
                    row.get::<_, Option<String>>(6)?,
                    row.get::<_, Option<String>>(7)?,
                    row.get::<_, i32>(8)? != 0,
                    row.get::<_, i32>(9)? != 0,
                    row.get::<_, i32>(10)? != 0,
                    row.get::<_, i32>(11)? != 0,
                    row.get::<_, i32>(12)? != 0,
                ))
            });

            match iter {
                Ok(rows) => rows.filter_map(|r| r.ok()).collect::<Vec<_>>(),
                Err(_) => Vec::new(),
            }
        };

        for s in settings_list {
            let server_id = s.0;
            let mode = s.1;
            if mode == "basic" {
                let interval = s.2;
                let warnings = s.3;
                let next_run = s.4;
                Self::process_ase_basic_mode(app_handle, server_id, interval, &warnings, next_run).await;
            } else if mode == "advanced" {
                if let (Some(time_str), Some(days_str)) = (s.5, s.6) {
                    let warnings_opt = s.7;
                    let shutdown = s.8;
                    let backup = s.9;
                    let update = s.10;
                    let restart = s.11;
                    let dino_wipe = s.12;
                    Self::process_ase_advanced_mode(
                        app_handle,
                        server_id,
                        &time_str,
                        &days_str,
                        warnings_opt,
                        shutdown,
                        backup,
                        update,
                        restart,
                        dino_wipe,
                        time,
                    ).await;
                }
            }
        }
    }

    async fn process_asa_scheduler_settings(app_handle: &AppHandle, time: DateTime<Local>) {
        let state = app_handle.state::<AppState>();
        
        let settings_list = {
            let db = match state.db.lock() {
                Ok(guard) => guard,
                Err(_) => return,
            };
            let conn = match db.get_connection() {
                Ok(conn) => conn,
                Err(_) => return,
            };

            let mut stmt = match conn.prepare(
                "SELECT server_id, mode, basic_interval_hours, basic_warning_minutes, next_run_basic, \
                 advanced_time, advanced_days, advanced_warning_minutes, advanced_shutdown, advanced_backup, advanced_update, \
                 advanced_restart, advanced_dino_wipe \
                 FROM scheduler_settings WHERE mode != 'disabled'"
            ) {
                Ok(s) => s,
                Err(_) => return,
            };

            let iter = stmt.query_map([], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, i32>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, Option<String>>(4)?,
                    row.get::<_, Option<String>>(5)?,
                    row.get::<_, Option<String>>(6)?,
                    row.get::<_, Option<String>>(7)?,
                    row.get::<_, i32>(8)? != 0,
                    row.get::<_, i32>(9)? != 0,
                    row.get::<_, i32>(10)? != 0,
                    row.get::<_, i32>(11)? != 0,
                    row.get::<_, i32>(12)? != 0,
                ))
            });

            match iter {
                Ok(rows) => rows.filter_map(|r| r.ok()).collect::<Vec<_>>(),
                Err(_) => Vec::new(),
            }
        };

        for s in settings_list {
            let server_id = s.0;
            let mode = s.1;
            if mode == "basic" {
                let interval = s.2;
                let warnings = s.3;
                let next_run = s.4;
                Self::process_basic_mode(app_handle, BasicSetting {
                    server_id,
                    interval,
                    warnings,
                    next_run,
                }).await;
            } else if mode == "advanced" {
                if let (Some(time_str), Some(days_str)) = (s.5, s.6) {
                    let warnings_opt = s.7;
                    let shutdown = s.8;
                    let backup = s.9;
                    let update = s.10;
                    let restart = s.11;
                    let dino_wipe = s.12;
                    Self::process_asa_advanced_mode(
                        app_handle,
                        server_id,
                        &time_str,
                        &days_str,
                        warnings_opt,
                        shutdown,
                        backup,
                        update,
                        restart,
                        dino_wipe,
                        time,
                    ).await;
                }
            }
        }
    }

    async fn process_asa_advanced_mode(
        app_handle: &AppHandle,
        server_id: i64,
        time_str: &str,
        days_str: &str,
        warning_str: Option<String>,
        shutdown: bool,
        backup: bool,
        update: bool,
        restart: bool,
        dino_wipe: bool,
        time: DateTime<Local>,
    ) {
        let [hour, minute] = match parse_time_str(time_str) {
            Some(hm) => hm,
            None => return,
        };

        let enabled_days: Vec<u32> = days_str.split(',').filter_map(|s| s.trim().parse::<u32>().ok()).collect();
        let current_day = time.weekday().num_days_from_sunday();

        if !enabled_days.is_empty() && !enabled_days.contains(&current_day) {
            return;
        }

        // Parse pre-warning minutes (e.g. "15,10,5,1")
        if let Some(w_str) = &warning_str {
            let warning_mins: Vec<i32> = w_str
                .split(',')
                .filter_map(|s| s.trim().parse::<i32>().ok())
                .collect();

            let target_mins = (hour * 60 + minute) as i32;
            let current_mins = (time.hour() * 60 + time.minute()) as i32;
            let mut diff = target_mins - current_mins;
            if diff < 0 {
                diff += 1440;
            }

            if diff > 0 && warning_mins.contains(&diff) && time.second() < 10 {
                log::warn!("⚠️ Advanced ASA Scheduler: Warning Server {} - {} mins left before maintenance", server_id, diff);
                warn_players(app_handle,server_id,false,&format!("SERVER MAINTENANCE IN {diff} MINUTES")).await;

                let app_handle_clone = app_handle.clone();
                let name = get_server_name(app_handle, server_id);
                tauri::async_runtime::spawn(async move {
                    crate::services::discord::send_discord_webhook(
                        &app_handle_clone,
                        "scheduledRestarts",
                        crate::services::discord::DiscordEmbed::scheduled_task(
                            &name,
                            "Maintenance Warning",
                            &format!("Scheduled maintenance warning: restarting in **{} minutes**.", diff),
                        ),
                    ).await;
                });
            }
        }

        let target_mins = (hour * 60 + minute) as i32;
        let current_mins = (time.hour() * 60 + time.minute()) as i32;
        let mut min_diff = current_mins - target_mins;
        if min_diff < -720 {
            min_diff += 1440;
        }
        let is_due = min_diff >= 0 && min_diff <= 2;

        if is_due {
            // Guard: Ensure we only run once per scheduled time window (debounce 180s)
            {
                let mut last_map = LAST_ADVANCED_RUN.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(last_dt) = last_map.get(&server_id) {
                    if (time - *last_dt).num_seconds() < 180 {
                        return;
                    }
                }
                last_map.insert(server_id, time);
            }

            log::info!("🚀 Advanced ASA Scheduler: Dispatching execution chain for server {}", server_id);

            let app = (*app_handle).clone();
            tauri::async_runtime::spawn(async move {
                let result=scheduled_maintenance(&app,server_id,false,shutdown,backup,update,restart,dino_wipe).await;
                task_result(&app,server_id,false,0,result);
            });
        }
    }

    async fn update_ase_next_run(
        app_handle: &AppHandle,
        server_id: i64,
        interval: i32,
        _from_time: DateTime<Local>,
    ) -> DateTime<Local> {
        let now = Local::now();
        let midnight = match now.date_naive().and_hms_opt(0, 0, 0) {
            Some(naive) => match naive.and_local_timezone(Local) {
                chrono::LocalResult::Single(t) => t,
                _ => now,
            },
            None => now,
        };

        let mut target = midnight;
        let p_interval = if interval <= 0 { chrono::Duration::hours(24) } else { chrono::Duration::hours(interval as i64) };

        let future_threshold = now + chrono::Duration::minutes(1);
        while target <= future_threshold {
            target += p_interval;
        }

        let state = app_handle.state::<AppState>();
        if let Ok(db) = state.db.lock() {
            if let Ok(conn) = db.get_connection() {
                let _ = conn.execute(
                    "UPDATE ase_scheduler_settings SET next_run_basic = ?1 WHERE server_id = ?2",
                    [target.to_rfc3339(), server_id.to_string()],
                );
            }
        }
        target
    }

    async fn process_ase_basic_mode(app_handle: &AppHandle, server_id: i64, interval: i32, warnings: &str, next_run: Option<String>) {
        let now = Local::now();

        let next_run_dt = if let Some(nr_str) = next_run {
            match DateTime::parse_from_rfc3339(&nr_str) {
                Ok(dt) => {
                    let local_dt = dt.with_timezone(&Local);
                    if local_dt < now - chrono::Duration::minutes(1) {
                        Self::update_ase_next_run(app_handle, server_id, interval, now).await
                    } else {
                        local_dt
                    }
                }
                Err(_) => {
                    Self::update_ase_next_run(app_handle, server_id, interval, now).await
                }
            }
        } else {
            Self::update_ase_next_run(app_handle, server_id, interval, now).await
        };

        let diff = next_run_dt.signed_duration_since(now);
        let seconds_left = diff.num_seconds();

        if seconds_left <= 5 && seconds_left >= -55 {
            log::info!("🚀 Basic ASE Scheduler: Restarting ASE Server {}", server_id);

            let app_c = (*app_handle).clone();
            tauri::async_runtime::spawn(async move {
                let result=restart_profile(&app_c,server_id,true).await;
                task_result(&app_c,server_id,true,0,result);
            });

            Self::update_ase_next_run(app_handle, server_id, interval, now).await;
            return;
        }

        let warning_minutes: Vec<i64> = warnings
            .split(',')
            .filter_map(|s| s.trim().parse::<i64>().ok())
            .collect();

        let minutes_left = diff.num_minutes();

        if warning_minutes.contains(&minutes_left) && now.second() < 10 {
            log::warn!("⚠️ Basic ASE Scheduler: Warning Server {} - {} mins left", server_id, minutes_left);
            warn_players(app_handle,server_id,true,&format!("SERVER RESTARTING IN {minutes_left} MINUTES")).await;

            let app_clone = app_handle.clone();
            let server_name=get_server_name(app_handle,-server_id);
            tauri::async_runtime::spawn(async move {
                crate::services::discord::send_discord_webhook(
                    &app_clone,
                    "scheduledRestarts",
                    crate::services::discord::DiscordEmbed::scheduled_task(
                        &server_name,
                        "Scheduled Restart Warning",
                        &format!("Scheduled restart in **{} minutes** for server **{}**.", minutes_left, server_name),
                    ),
                ).await;
            });
        }
    }

    async fn process_ase_advanced_mode(
        app_handle: &AppHandle,
        server_id: i64,
        time_str: &str,
        days_str: &str,
        warning_str: Option<String>,
        shutdown: bool,
        backup: bool,
        update: bool,
        restart: bool,
        dino_wipe: bool,
        time: DateTime<Local>,
    ) {
        let [hour, minute] = match parse_time_str(time_str) {
            Some(hm) => hm,
            None => return,
        };

        let enabled_days: Vec<u32> = days_str.split(',').filter_map(|s| s.trim().parse::<u32>().ok()).collect();
        let current_day = time.weekday().num_days_from_sunday();

        if !enabled_days.is_empty() && !enabled_days.contains(&current_day) {
            return;
        }

        // Parse pre-warning minutes (e.g. "15,10,5,1")
        if let Some(w_str) = &warning_str {
            let warning_mins: Vec<i32> = w_str
                .split(',')
                .filter_map(|s| s.trim().parse::<i32>().ok())
                .collect();

            let target_mins = (hour * 60 + minute) as i32;
            let current_mins = (time.hour() * 60 + time.minute()) as i32;
            let mut diff = target_mins - current_mins;
            if diff < 0 {
                diff += 1440;
            }

            if diff > 0 && warning_mins.contains(&diff) && time.second() < 10 {
                log::warn!("⚠️ Advanced ASE Scheduler: Warning Server {} - {} mins left before maintenance", server_id, diff);
                warn_players(app_handle,server_id,true,&format!("SERVER MAINTENANCE IN {diff} MINUTES")).await;
            }
        }

        let target_mins = (hour * 60 + minute) as i32;
        let current_mins = (time.hour() * 60 + time.minute()) as i32;
        let mut min_diff = current_mins - target_mins;
        if min_diff < -720 {
            min_diff += 1440;
        }
        let is_due = min_diff >= 0 && min_diff <= 2;

        if is_due {
            // Guard: Ensure we only run once per scheduled time window (debounce 180s)
            {
                let mut last_map = LAST_ADVANCED_RUN.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(last_dt) = last_map.get(&(-server_id)) {
                    if (time - *last_dt).num_seconds() < 180 {
                        return;
                    }
                }
                last_map.insert(-server_id, time);
            }

            log::info!("🚀 Advanced ASE Scheduler: Dispatching execution chain for server {}", server_id);

            let app = (*app_handle).clone();
            tauri::async_runtime::spawn(async move {
                let result=scheduled_maintenance(&app,server_id,true,shutdown,backup,update,restart,dino_wipe).await;
                task_result(&app,server_id,true,0,result);
            });
        }
    }

    async fn update_next_run(
        app_handle: &AppHandle,
        server_id: i64,
        interval: i32,
        _from_time: DateTime<Local>,
    ) -> DateTime<Local> {
        let now = Local::now();
        let midnight = match now
            .date_naive()
            .and_hms_opt(0, 0, 0)
        {
            Some(naive) => match naive.and_local_timezone(Local) {
                chrono::LocalResult::Single(t) => t,
                _ => now,
            },
            None => now,
        };

        let mut target = midnight;
        let p_interval = if interval <= 0 {
            chrono::Duration::hours(24)
        } else {
            chrono::Duration::hours(interval as i64)
        };

        // We want target > now + 1 minute (to ensure we don't pick "now" if we just ran)
        let future_threshold = now + chrono::Duration::minutes(1);

        while target <= future_threshold {
            target += p_interval;
        }

        // Persist
        let state = app_handle.state::<AppState>();
        if let Ok(db) = state.db.lock() {
            if let Ok(conn) = db.get_connection() {
                let _ = conn.execute(
                    "UPDATE scheduler_settings SET next_run_basic = ?1 WHERE server_id = ?2",
                    [target.to_rfc3339(), server_id.to_string()],
                );
            }
        }
        target
    }

    async fn process_basic_mode(app_handle: &AppHandle, setting: BasicSetting) {
        let now = Local::now();

        // 1. Determine Target Time
        let next_run = if let Some(nr_str) = &setting.next_run {
            match parse_db_datetime_local(nr_str) {
                Some(dt) => {
                    if dt < now - chrono::Duration::minutes(1) {
                        Self::update_next_run(app_handle, setting.server_id, setting.interval, now).await
                    } else {
                        dt
                    }
                }
                None => {
                    Self::update_next_run(app_handle, setting.server_id, setting.interval, now).await
                }
            }
        } else {
            Self::update_next_run(app_handle, setting.server_id, setting.interval, now).await
        };

        let diff = next_run.signed_duration_since(now);
        let seconds_left = diff.num_seconds();

        // 2. Execute if due (within approx 1 min window)
        if seconds_left <= 5 && seconds_left >= -55 {
            log::info!(
                "🚀 Basic Scheduler: Restarting Server {}",
                setting.server_id
            );

            let app_c = (*app_handle).clone();
            let server_id = setting.server_id;
            tauri::async_runtime::spawn(async move {

                // Execute Restart (Basic Mode is Loop Restart)
                let task = ScheduledTask {
                    id: 0,
                    server_id,
                    task_name: Some("Basic Scheduler Restart".to_string()),
                    task_type: "Restart".to_string(),
                    cron_expression: "".to_string(),
                    command: None,
                    message: None,
                    pre_warning_minutes: 0,
                    enabled: true,
                    last_run: None,
                    created_at: String::new(),
                };
                Self::execute_task(&app_c, &task).await;
            });

            // Schedule Next (strictly in future)
            Self::update_next_run(app_handle, setting.server_id, setting.interval, now).await;
            return;
        }

        // 3. Check Warnings
        let warning_minutes: Vec<i64> = setting
            .warnings
            .split(',')
            .filter_map(|s| s.trim().parse::<i64>().ok())
            .collect();

        let minutes_left = diff.num_minutes();

        if warning_minutes.contains(&minutes_left) && now.second() < 10 {
            log::warn!(
                "⚠️ Basic Scheduler: Warning Server {} - {} mins left",
                setting.server_id,
                minutes_left
            );
            warn_players(app_handle,setting.server_id,false,&format!("SERVER RESTARTING IN {minutes_left} MINUTES")).await;

            let app_clone = app_handle.clone();
            let server_name = get_server_name(app_handle, setting.server_id);
            tauri::async_runtime::spawn(async move {
                crate::services::discord::send_discord_webhook(
                    &app_clone,
                    "scheduledRestarts",
                    crate::services::discord::DiscordEmbed::scheduled_task(
                        &server_name,
                        "Scheduled Restart Warning",
                        &format!("Scheduled restart in **{} minutes** for server **{}**.", minutes_left, server_name),
                    ),
                ).await;
            });
        }
    }

    pub(crate) fn is_due(cron_expr: &str, time: &DateTime<Local>) -> bool {
        // Simple Cron Parser matching the one in commands/scheduler.rs validation logic
        // Format: minute hour day month weekday
        let parts: Vec<&str> = cron_expr.split_whitespace().collect();
        if parts.len() != 5 {
            return false;
        }

        let minute = time.minute();
        let hour = time.hour();
        let day = time.day();
        let month = time.month();
        let weekday = time.weekday().num_days_from_sunday(); // 0 = Sunday

        Self::match_cron_part(parts[0], minute as i32, 0, 59)
            && Self::match_cron_part(parts[1], hour as i32, 0, 23)
            && Self::match_cron_part(parts[2], day as i32, 1, 31)
            && Self::match_cron_part(parts[3], month as i32, 1, 12)
            && (Self::match_cron_part(parts[4], weekday as i32, 0, 7) || (weekday == 0 && Self::match_cron_part(parts[4], 7, 0, 7)))
    }

    fn match_cron_part(part: &str, value: i32, _min: i32, _max: i32) -> bool {
        if part == "*" {
            return true;
        }

        // Stepped: */5
        if let Some(step_str) = part.strip_prefix("*/") {
            if let Ok(step) = step_str.parse::<i32>() {
                return value % step == 0;
            }
        }

        // Range: 1-5
        if let Some((start, end)) = part.split_once('-') {
            if let (Ok(s), Ok(e)) = (start.parse::<i32>(), end.parse::<i32>()) {
                return value >= s && value <= e;
            }
        }

        // List: 1,2,3
        if part.contains(',') {
            for v in part.split(',') {
                if let Ok(num) = v.parse::<i32>() {
                    if num == value {
                        return true;
                    }
                }
            }
            return false;
        }

        // Single value
        if let Ok(num) = part.parse::<i32>() {
            return num == value;
        }

        false
    }

    async fn execute_task(app_handle: &AppHandle, task: &ScheduledTask) {
        match task.task_type.as_str() {
            "AutoUpdateMods" | "auto-update-mods" => {
                let server_id = task.server_id;
                let app = (*app_handle).clone();
                let pre_warning_minutes = if task.pre_warning_minutes > 0 {
                    task.pre_warning_minutes
                } else {
                    15
                };

                let task_id=task.id;
                tauri::async_runtime::spawn(async move {
                    log::info!("🔎 checking for mod updates on server {}...", server_id);

                    // 1. Get Server Details & Mods
                    let state = app.state::<AppState>();
                    let (last_started, enabled_mods): (Option<String>, Vec<i32>) = {
                        let mut last = None;
                        let mut mods = Vec::new();
                        if let Ok(db) = state.db.lock() {
                            if let Ok(conn) = db.get_connection() {
                                last = conn
                                    .query_row(
                                        "SELECT last_started FROM servers WHERE id = ?1",
                                        [server_id],
                                        |row| row.get(0),
                                    )
                                    .unwrap_or(None);

                                if let Ok(mut stmt) = conn.prepare(
                                    "SELECT mod_id FROM mods WHERE server_id = ?1 AND enabled = 1"
                                ) {
                                    if let Ok(rows) = stmt.query_map([server_id], |row| {
                                        let s: String = row.get(0)?;
                                        Ok(s.parse::<i32>().unwrap_or(0))
                                    }) {
                                        mods = rows
                                            .filter_map(|r| r.ok())
                                            .filter(|&id| id > 0)
                                            .collect();
                                    }
                                }
                            }
                        }
                        (last, mods)
                    };

                    if enabled_mods.is_empty() {
                        log::info!(
                            "  ⚠️ No mods enabled for server {}, skipping update check.",
                            server_id
                        );
                        return;
                    }

                    // 2. Check for Updates
                    match crate::services::mod_scraper::check_mod_updates(enabled_mods, None).await
                    {
                        Ok(mod_infos) => {
                            let mut update_needed = false;
                            let last_start_time = last_started
                                .and_then(|ls| DateTime::parse_from_rfc3339(&ls).ok())
                                .map(|dt| dt.with_timezone(&Local));

                            for info in mod_infos {
                                if let Some(last_updated) = info.last_updated {
                                    // Parse mod date (CurseForge format: 2023-11-20T12:00:00.000Z)
                                    // Or simplified check.
                                    if let Ok(mod_dt) = DateTime::parse_from_rfc3339(&last_updated)
                                    {
                                        let mod_dt = mod_dt.with_timezone(&Local);
                                        // If mod updated AFTER server start -> Update Needed
                                        if let Some(start_dt) = last_start_time {
                                            if mod_dt > start_dt {
                                                log::info!(
                                                    "  📦 Update found for mod {} ({})",
                                                    info.name,
                                                    info.id
                                                );
                                                update_needed = true;
                                            }
                                        } else {
                                            // Server never started? Or unknown. Assume update needed if mod exists.
                                            // Actually, if never started, install_server handles it.
                                            // But if last_started is None, maybe force update?
                                            // Let's be conservative: Only update if strictly newer than last known start.
                                            // If last_started is None, we can't compare.
                                        }
                                    }
                                }
                            }

                            if update_needed {
                                log::info!(
                                    "🚀 Updates found! Scheduling restart for server {}.",
                                    server_id
                                );

                                let result=async {
                                    broadcast(&app,server_id,false,&format!("SERVER UPDATING MODS IN {pre_warning_minutes} MINUTES!")).await?;
                                    sleep(Duration::from_secs(pre_warning_minutes as u64*60)).await;
                                    stop_profile(&app,server_id,false).await?;
                                    let backup=crate::commands::backup::create_backup(app.state::<AppState>(),server_id,"pre-update".into(),None).await?;
                                    if let Err(error)=start_profile(&app,server_id,false).await {
                                        // A failed start can still leave an owned process. Never restore over it.
                                        maintenance::require_stopped(&app,server_id,false).await?;
                                        let opts=RestoreOptions {restore_configs:true,restore_saves:true,
                                            stop_server_first:false,restart_after:false,..Default::default()};
                                        crate::commands::backup::restore_backup(app.state::<AppState>(),backup.id,Some(opts)).await?;
                                        start_profile(&app,server_id,false).await?;
                                        return Err(format!("Mod update failed: {error}. Restored the verified backup and started recovery."));
                                    }
                                    Ok(())
                                }.await;
                                task_result(&app,server_id,false,task_id,result);
                            } else {
                                log::info!("  ✅ All mods up to date for server {}.", server_id);
                            }
                        }
                        Err(e) => {
                            task_result(&app,server_id,false,task_id,Err(format!("Mod check failed: {e}")));
                        }
                    }
                });
            }
            _ => {
                let result=dispatch_profile_task(app_handle,task,false).await;
                task_result(app_handle,task.server_id,false,task.id,result);
            }
        }
    }

    pub async fn run_online_tasks(app_handle: &AppHandle, server_id: i64) {
        log::info!("📅 Scheduler: Running tasks on server online for server {}", server_id);
        let state = app_handle.state::<AppState>();
        let tasks = {
            let db = match state.db.lock() {
                Ok(guard) => guard,
                Err(_) => return,
            };
            let conn = match db.get_connection() {
                Ok(conn) => conn,
                Err(_) => return,
            };

            let mut stmt = match conn.prepare(
                "SELECT t.id, t.server_id, t.task_type, t.cron_expression, t.command, t.message, t.pre_warning_minutes, t.last_run, t.task_name 
                 FROM scheduled_tasks t 
                 WHERE t.server_id = ?1 AND t.enabled = 1 AND t.cron_expression = '@online'"
            ) {
                Ok(s) => s,
                Err(_) => return,
            };

            let iter = stmt.query_map([server_id], |row| {
                Ok(ScheduledTask {
                    id: row.get(0)?,
                    server_id: row.get(1)?,
                    task_type: row.get(2)?,
                    cron_expression: row.get(3)?,
                    command: row.get(4)?,
                    message: row.get(5)?,
                    pre_warning_minutes: row.get(6)?,
                    enabled: true,
                    last_run: row.get(7)?,
                    created_at: String::new(),
                    task_name: row.get(8).unwrap_or(None),
                })
            });

            match iter {
                Ok(rows) => rows.filter_map(|r| r.ok()).collect::<Vec<_>>(),
                Err(_) => Vec::new(),
            }
        };

        for task in tasks {
            log::info!("🚀 Executing On-Online Task {} ({})", task.id, task.task_type);
            Self::execute_task(app_handle, &task).await;

            if let Ok(db) = state.db.lock() {
                if let Ok(conn) = db.get_connection() {
                    let _ = conn.execute(
                        "UPDATE scheduled_tasks SET last_run = CURRENT_TIMESTAMP WHERE id = ?1",
                        [task.id],
                    );
                }
            }
        }
    }
}

fn get_server_name(app_handle: &AppHandle, server_id: i64) -> String {
    let name_opt: Option<String> = (|| {
        let state = app_handle.try_state::<AppState>()?;
        let db = state.db.lock().ok()?;
        let conn = db.get_connection().ok()?;
        let sql=if server_id<0 {"SELECT name FROM ase_servers WHERE id=?1"} else {"SELECT name FROM servers WHERE id=?1"};
        conn.query_row(sql,[server_id.abs()],|row|row.get(0)).ok()
    })();

    name_opt.unwrap_or_else(|| format!("Server #{}", server_id))
}

fn format_warning_message(custom_template: Option<&str>, task_type: &str, min_left: i32, server_name: &str) -> String {
    if let Some(tpl) = custom_template {
        if !tpl.trim().is_empty() {
            let mut formatted = tpl.to_string();
            formatted = formatted.replace("{mins}", &min_left.to_string());
            formatted = formatted.replace("{minutes}", &min_left.to_string());
            formatted = formatted.replace("{secs}", &(min_left * 60).to_string());
            formatted = formatted.replace("{seconds}", &(min_left * 60).to_string());
            formatted = formatted.replace("{server}", server_name);
            formatted = formatted.replace("{task}", task_type);
            return formatted;
        }
    }

    match task_type {
        "restart" | "Restart" => format!("⚠️ SERVER RESTARTING IN {} MINUTE(S)!", min_left),
        "destroy-wild-dinos" | "DestroyWildDinos" => format!("⚠️ DESTROYING WILD DINOS IN {} MINUTE(S)!", min_left),
        "backup" | "Backup" => format!("⚠️ SERVER BACKUP EXECUTING IN {} MINUTE(S)!", min_left),
        "save-world" | "SaveWorld" => format!("⚠️ SAVING WORLD IN {} MINUTE(S)!", min_left),
        _ => format!("⚠️ TASK ({}) EXECUTING IN {} MINUTE(S)!", task_type, min_left),
    }
}

pub(crate) async fn checked_rcon(app:&AppHandle, id:i64, ase:bool, command:&str) -> Result<(),String> {
    if command.trim().is_empty() { return Err("Missing RCON command".into()); }
    let op=if command.trim().eq_ignore_ascii_case("SaveWorld") {"SaveWorld"} else {"RCON command"};
    let request=async {
        let body=if ase {
            crate::ase::commands::rcon::send_ase_rcon_internal(id,command,&app.state::<AppState>()).await?
        } else {
            let rcon=app.try_state::<RconState>().ok_or("RCON unavailable")?;
            let reply=rcon.0.send_command(id,command).await?;
            if !reply.success { return Err("RCON command rejected".to_owned()); }
            reply.data.unwrap_or_default()
        };
        crate::services::rcon::check_reply(&body)
    };
    await_rcon(op,Duration::from_secs(25),request).await
}

async fn await_rcon(op:&str,limit:Duration,request:impl std::future::Future<Output=Result<(),String>>) -> Result<(),String> {
    match tokio::time::timeout(limit,request).await {
        Ok(Ok(()))=>Ok(()),
        Ok(Err(e))=>Err(format!("{op} failed. {e}")),
        Err(_)=>Err(format!("{op} timed out. Check the server before retrying"))
    }
}

async fn broadcast(app:&AppHandle,id:i64,ase:bool,msg:&str)->Result<(),String>{
    let msg=msg.replace('"',"'");
    if ase {checked_rcon(app,id,true,&format!("ServerChat \"{msg}\"")).await?;}
    checked_rcon(app,id,ase,&format!("Broadcast \"{msg}\"")).await
}

async fn warn_players(app:&AppHandle,id:i64,ase:bool,msg:&str) {
    if let Err(e)=broadcast(app,id,ase,msg).await {
        maintenance::alert(app,id,ase,"Scheduled announcement failed",&e);
    }
}

async fn backup_profile(app:&AppHandle,id:i64,ase:bool)->Result<(),String>{
    let state=app.state::<AppState>();
    if ase {
        crate::ase::commands::backup::create_ase_backup(id,state).await?;
    } else {
        crate::commands::backup::create_backup(state,id,"auto".into(),None).await?;
    }
    Ok(())
}

async fn stop_profile(app:&AppHandle,id:i64,ase:bool)->Result<(),String>{
    let state=app.state::<AppState>();
    if ase { crate::ase::commands::server::stop_ase_server(id,state).await?; }
    else { crate::commands::server::stop_server(state,id).await?; }
    maintenance::require_stopped(app,id,ase).await
}

async fn start_profile(app:&AppHandle,id:i64,ase:bool)->Result<(),String>{
    if ase { crate::ase::commands::server::start_ase_server(app.clone(),id,app.state::<AppState>()).await }
    else { crate::commands::server::start_server(app.clone(),id,false).await }
}

async fn update_profile(app:&AppHandle,id:i64,ase:bool)->Result<(),String>{
    if ase {crate::ase::commands::server::perform_ase_server_update(app.clone(),id).await}
    else {crate::commands::server::update_server(app.clone(),app.state::<AppState>(),id).await.map(|_|())}
}

async fn restart_profile(app:&AppHandle,id:i64,ase:bool)->Result<(),String>{
    if maintenance::running(app,id,ase).await? {
        broadcast(app,id,ase,"SERVER RESTARTING NOW!").await?;
        sleep(Duration::from_secs(3)).await;
    }
    let state=app.state::<AppState>();
    if ase {crate::ase::commands::server::restart_ase_server(app.clone(),id,None,state).await}
    else {crate::commands::server::restart_server(state,id,None).await}
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum MaintenanceStep {
    BroadcastWarning,
    SaveWorld,
    Backup,
    Stop,
    Update,
    Start,
    DinoWipe { wait_for_rcon: bool },
}

/// Builds an explicit, deterministic maintenance execution plan so backup runs
/// BEFORE shutdown on running servers and offline servers skip online-only steps.
pub(crate) fn build_maintenance_plan(
    initially_online: bool,
    shutdown: bool,
    backup: bool,
    update: bool,
    restart: bool,
    dino_wipe: bool,
) -> Vec<MaintenanceStep> {
    let mut plan = Vec::new();
    let needs_stop = shutdown || update || restart;

    if initially_online {
        if needs_stop {
            plan.push(MaintenanceStep::BroadcastWarning);
        }
        if backup || needs_stop || dino_wipe {
            plan.push(MaintenanceStep::SaveWorld);
        }
        if backup {
            // Take the recovery point while online after SaveWorld, BEFORE Stop.
            // If backup fails, the server stays online and dependent Stop/Update are aborted.
            plan.push(MaintenanceStep::Backup);
        }
        if needs_stop {
            plan.push(MaintenanceStep::Stop);
        }
        if update {
            plan.push(MaintenanceStep::Update);
        }
        if restart {
            plan.push(MaintenanceStep::Start);
        }
        if dino_wipe && (restart || !(shutdown || update)) {
            plan.push(MaintenanceStep::DinoWipe {
                wait_for_rcon: restart,
            });
        }
    } else {
        // Offline server: skip warnings, SaveWorld, and redundant shutdown.
        if backup {
            plan.push(MaintenanceStep::Backup);
        }
        if update {
            plan.push(MaintenanceStep::Update);
        }
        if restart {
            plan.push(MaintenanceStep::Start);
        }
        if dino_wipe && restart {
            plan.push(MaintenanceStep::DinoWipe {
                wait_for_rcon: true,
            });
        }
    }

    plan
}

async fn run_coordinated_save(app: &AppHandle, id: i64, ase: bool, source: &str) -> Result<(), String> {
    let outcome = maintenance::save_server_world_coordinated(app, id, ase, source).await?;
    match outcome {
        crate::services::lifecycle_coordinator::SaveEvidenceOutcome::Completed { .. } => Ok(()),
        crate::services::lifecycle_coordinator::SaveEvidenceOutcome::CompletionUnknown { reason } => {
            log::warn!(
                "[Maintenance] server_id={} engine={} source={} step=save_world state=completion_unknown reason={}",
                id,
                if ase { "ASE" } else { "ASA" },
                source,
                reason
            );
            Ok(())
        }
        crate::services::lifecycle_coordinator::SaveEvidenceOutcome::TimedOut { reason, .. } => {
            Err(format!("SaveWorld did not stabilize: {reason}"))
        }
    }
}

async fn scheduled_maintenance(app:&AppHandle,id:i64,ase:bool,shutdown:bool,backup:bool,update:bool,restart:bool,dino_wipe:bool)->Result<(),String>{
    let initially_online = maintenance::running(app, id, ase).await?;
    let engine = if ase { "ASE" } else { "ASA" };
    let state_label = if initially_online { "running" } else { "offline" };
    let plan = build_maintenance_plan(initially_online, shutdown, backup, update, restart, dino_wipe);
    log::info!(
        "[Scheduler] server_id={} engine={} trigger=maintenance initial_state={} steps={}",
        id,
        engine,
        state_label,
        plan.len()
    );

    for step in plan {
        match step {
            MaintenanceStep::BroadcastWarning => {
                broadcast(app, id, ase, "SERVER MAINTENANCE STARTING NOW!").await?;
                sleep(Duration::from_secs(3)).await;
            }
            MaintenanceStep::SaveWorld => {
                run_coordinated_save(app, id, ase, "scheduled_maintenance").await?;
                log::info!("[Maintenance] server_id={} engine={} step=save_world result=completed", id, engine);
            }
            MaintenanceStep::Backup => {
                backup_profile(app, id, ase).await?;
                log::info!("[Maintenance] server_id={} engine={} step=backup mode={} result=verified", id, engine, state_label);
            }
            MaintenanceStep::Stop => {
                stop_profile(app, id, ase).await?;
                log::info!("[Maintenance] server_id={} engine={} step=shutdown result=completed", id, engine);
            }
            MaintenanceStep::Update => {
                // Preserves the profile's mandatory pre-update backup rules inside maintenance::patch.
                update_profile(app, id, ase).await?;
                log::info!("[Maintenance] server_id={} engine={} step=update result=completed", id, engine);
            }
            MaintenanceStep::Start => {
                start_profile(app, id, ase).await?;
                log::info!("[Maintenance] server_id={} engine={} step=start result=completed", id, engine);
            }
            MaintenanceStep::DinoWipe { wait_for_rcon } => {
                if wait_for_rcon {
                    let mut ready = false;
                    for _ in 0..10 {
                        sleep(Duration::from_secs(20)).await;
                        if checked_rcon(app, id, ase, "ListPlayers").await.is_ok() {
                            ready = true;
                            break;
                        }
                    }
                    if !ready {
                        return Err("RCON never became ready. Dino wipe skipped".into());
                    }
                }
                checked_rcon(app, id, ase, "SaveWorld").await?;
                checked_rcon(app, id, ase, "DestroyWildDinos").await?;
                log::info!("[Maintenance] server_id={} engine={} step=dino_wipe result=completed", id, engine);
            }
        }
    }

    log::info!("[Scheduler] server_id={} engine={} trigger=maintenance result=completed", id, engine);
    Ok(())
}

fn task_result(app:&AppHandle,id:i64,ase:bool,task_id:i64,result:Result<(),String>) {
    use tauri::Emitter;
    let _=app.emit("scheduled-task-result",serde_json::json!({
        "task_id":task_id,"server_id":id,"is_ase":ase,
        "status":if result.is_ok() {"completed"} else {"failed"},
        "error":result.as_ref().err()
    }));
    if let Err(e)=result {maintenance::alert(app,id,ase,"Scheduled job failed",&e);}
}

async fn dispatch_profile_task(app:&AppHandle,task:&ScheduledTask,ase:bool)->Result<(),String>{
    let id=task.server_id;
    let name=get_server_name(app,if ase {-id} else {id});
    if maintenance::running(app,id,ase).await? {
        for min_left in (1..=task.pre_warning_minutes).rev() {
            let msg=format_warning_message(task.message.as_deref(),&task.task_type,min_left,&name);
            broadcast(app,id,ase,&msg).await?;
            let (app,name,kind)=(app.clone(),name.clone(),task.task_type.clone());
            tauri::async_runtime::spawn(async move {
                crate::services::discord::send_discord_webhook(&app,"scheduledTasks",
                    crate::services::discord::DiscordEmbed::scheduled_task(&name,&format!("Task Warning: {kind}"),&msg)).await;
            });
            sleep(Duration::from_secs(60)).await;
        }
    }
    match task.task_type.as_str() {
        "restart"|"Restart"=>restart_profile(app,id,ase).await,
        "stop"|"Stop"=>stop_profile(app,id,ase).await,
        "start"|"Start"=>start_profile(app,id,ase).await,
        "update"|"Update"=>update_profile(app,id,ase).await,
        "rcon-command"|"RconCommand"=>checked_rcon(app,id,ase,task.command.as_deref().ok_or("Missing command")?).await,
        "announcement"|"Announcement"=>broadcast(app,id,ase,task.message.as_deref().ok_or("Missing announcement")?).await,
        "save-world"|"SaveWorld"=>checked_rcon(app,id,ase,"SaveWorld").await,
        "destroy-wild-dinos"|"DestroyWildDinos"|"wilddinodestroy"|"destroywilddinos"|"wipe_dinos"|"dino_wipe"|"wild_dino_wipe"|"destroy_wild_dinos"=>{
            checked_rcon(app,id,ase,"SaveWorld").await?;
            checked_rcon(app,id,ase,"DestroyWildDinos").await
        },
        "backup"|"Backup"=>{
            // Revalidate live status: unknown query errors bubble up safely instead of guessing offline.
            let is_online = maintenance::running(app, id, ase).await?;
            if is_online {
                run_coordinated_save(app, id, ase, "scheduled_backup").await?;
            } else {
                log::info!(
                    "[Backup] server_id={} engine={} trigger=scheduled state=offline rcon_required=false save_world_required=false",
                    id,
                    if ase { "ASE" } else { "ASA" }
                );
            }
            backup_profile(app, id, ase).await
        },
        _=>Err("Unknown scheduled task".into())
    }
}

#[cfg(test)]
mod maintenance_plan_tests {
    use super::{build_maintenance_plan, MaintenanceStep};

    #[test]
    fn maintenance_plan_runs_backup_before_stop_online_and_skips_online_steps_offline() {
        use MaintenanceStep::*;
        // Full maintenance while running: Backup runs AFTER SaveWorld and BEFORE Stop.
        assert_eq!(
            build_maintenance_plan(true, true, true, true, true, true),
            vec![
                BroadcastWarning,
                SaveWorld,
                Backup,
                Stop,
                Update,
                Start,
                DinoWipe { wait_for_rcon: true }
            ]
        );
        // Full maintenance while offline: skips warning, SaveWorld, and redundant Stop.
        assert_eq!(
            build_maintenance_plan(false, true, true, true, true, true),
            vec![Backup, Update, Start, DinoWipe { wait_for_rcon: true }]
        );
        // Backup-only online: SaveWorld + Backup, never stops or starts.
        assert_eq!(
            build_maintenance_plan(true, false, true, false, false, false),
            vec![SaveWorld, Backup]
        );
        // Backup-only offline: pure offline Backup, zero RCON / SaveWorld / Stop / Start.
        assert_eq!(
            build_maintenance_plan(false, false, true, false, false, false),
            vec![Backup]
        );
        // Update-only offline: runs Update without redundant Stop or Start.
        assert_eq!(
            build_maintenance_plan(false, false, false, true, false, false),
            vec![Update]
        );
        // Shutdown-only offline: safe no-op.
        assert_eq!(
            build_maintenance_plan(false, true, false, false, false, false),
            vec![]
        );
        // Dino wipe only offline: never starts an offline server just to wipe dinos.
        assert_eq!(
            build_maintenance_plan(false, false, false, false, false, true),
            vec![]
        );
        // Dino wipe only online: saves and wipes without stopping.
        assert_eq!(
            build_maintenance_plan(true, false, false, false, false, true),
            vec![SaveWorld, DinoWipe { wait_for_rcon: false }]
        );
    }

    #[test]
    fn maintenance_plan_matrix_invariants_hold_for_all_64_combinations() {
        use MaintenanceStep::*;
        for online in [false, true] {
            for shutdown in [false, true] {
                for backup in [false, true] {
                    for update in [false, true] {
                        for restart in [false, true] {
                            for dino_wipe in [false, true] {
                                let plan = build_maintenance_plan(
                                    online, shutdown, backup, update, restart, dino_wipe,
                                );
                                // Backup is always executed iff requested, and NEVER after Stop.
                                let backup_pos = plan.iter().position(|s| *s == Backup);
                                let stop_pos = plan.iter().position(|s| *s == Stop);
                                assert_eq!(backup_pos.is_some(), backup);
                                if let (Some(bp), Some(sp)) = (backup_pos, stop_pos) {
                                    assert!(bp < sp, "backup must precede stop when both run");
                                }
                                // Offline servers never issue warnings, SaveWorld, or redundant Stop.
                                if !online {
                                    assert!(!plan.contains(&BroadcastWarning));
                                    assert!(!plan.contains(&SaveWorld));
                                    assert!(!plan.contains(&Stop));
                                }
                                // Update always executes iff requested, and Start iff restart.
                                assert_eq!(plan.contains(&Update), update);
                                assert_eq!(plan.contains(&Start), restart);
                                // Restart always occurs after Update and Stop.
                                if let (Some(up), Some(st)) = (
                                    plan.iter().position(|s| *s == Update),
                                    plan.iter().position(|s| *s == Start),
                                ) {
                                    assert!(up < st);
                                }
                                // Backup-only never stops or starts.
                                if backup && !shutdown && !update && !restart && !dino_wipe {
                                    assert!(!plan.contains(&Stop));
                                    assert!(!plan.contains(&Start));
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

#[tokio::test]
async fn failed_saveworld_stops_dependent_work() {
    use std::cell::Cell;
    for failure in ["RCON unavailable","rejected","disconnected","delayed"] {
        let launches=Cell::new(0);
        let result=async {
            await_rcon("SaveWorld",Duration::from_millis(10),async {
                if failure=="delayed" {sleep(Duration::from_millis(80)).await;return Ok(());}
                Err(failure.into())
            }).await?;
            launches.set(launches.get()+1);
            Ok::<(),String>(())
        }.await;
        assert_eq!(launches.get(),0);
        assert!(result.unwrap_err().contains("SaveWorld"));
    }
}


impl SchedulerService {
    async fn process_backup_policies(app_handle: &AppHandle, _time: DateTime<Local>) {
        let state = app_handle.state::<AppState>();
        
        let policies = {
            let db = match state.db.lock() {
                Ok(guard) => guard,
                Err(_) => return,
            };
            let conn = match db.get_connection() {
                Ok(conn) => conn,
                Err(_) => return,
            };

            let mut stmt = match conn.prepare(
                "SELECT server_id, interval_hours FROM backup_policies WHERE enabled = 1"
            ) {
                Ok(s) => s,
                Err(_) => return,
            };

            let iter = stmt.query_map([], |row| {
                Ok((row.get::<_, i64>(0)?, row.get::<_, i32>(1)?))
            });

            match iter {
                Ok(rows) => rows.filter_map(|r| r.ok()).collect::<Vec<_>>(),
                Err(_) => Vec::new(),
            }
        };

        for (server_id, interval_hours) in policies {
            // Reconcile retention policy for this server (prunes expired, excess > max_count, and over-quota backups)
            if let Ok(db) = state.db.lock() {
                if let Ok(conn) = db.get_connection() {
                    let _ = crate::commands::backup::enforce_retention_policy_conn(&conn, server_id);
                }
            }

            // STRICT CHECK: Skip auto-backup if server is offline
            let is_running = state.process_manager.is_running(server_id);
            let db_status = {
                if let Ok(db) = state.db.lock() {
                    if let Ok(conn) = db.get_connection() {
                        conn.query_row(
                            "SELECT status FROM servers WHERE id = ?1",
                            [server_id],
                            |row| row.get::<_, String>(0),
                        ).ok()
                    } else { None }
                } else { None }
            };
            let is_online = is_running || matches!(db_status.as_deref().map(|s| s.to_lowercase()).as_deref(), Some("running" | "online" | "starting"));

            if !is_online {
                // Policy-layer decision only: periodic interval backup skips offline servers
                // without emitting failure alerts. Explicit scheduled, routine, and maintenance
                // backups remain fully supported offline via the shared backup engine.
                log::debug!("⏭️ [BackupPolicy] Periodic online-only policy skipped offline server {}.", server_id);
                continue;
            }

            // Skip if a backup for this server is already in progress
            if crate::commands::backup::BackupLockGuard::is_in_progress(server_id) {
                log::debug!("⏳ Backup lock active for server {}. Skipping scheduler tick.", server_id);
                continue;
            }

            let effective_interval_mins = (interval_hours.max(1) as i64) * 60;

            // Check when the last SCHEDULED ('auto') backup was created for this server
            let last_scheduled_backup_time: Option<DateTime<Utc>> = {
                if let Ok(db) = state.db.lock() {
                    if let Ok(conn) = db.get_connection() {
                        conn.query_row(
                            "SELECT created_at FROM backups WHERE server_id = ?1 AND backup_type = 'auto' ORDER BY created_at DESC, id DESC LIMIT 1",
                            [server_id],
                            |row| row.get::<_, String>(0),
                        ).ok().and_then(|s| crate::commands::backup::parse_any_datetime(&s))
                    } else { None }
                } else { None }
            };

            let now_utc = Utc::now();
            let should_backup = match last_scheduled_backup_time {
                Some(last_time) => {
                    let elapsed_mins = (now_utc - last_time).num_minutes();
                    elapsed_mins >= effective_interval_mins
                }
                None => true,
            };

            if should_backup {
                log::info!("💾 BackupPolicy: Triggering interval auto-backup ({}h) for online server {}", interval_hours, server_id);
                let app_handle_clone = app_handle.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(e)=backup_profile(&app_handle_clone,server_id,false).await {
                        maintenance::alert(&app_handle_clone,server_id,false,"Automatic backup failed",&e);
                    }
                });
            }
        }
    }

    async fn process_auto_updates(app_handle: &AppHandle, _time: DateTime<Local>) {
        let state = app_handle.state::<AppState>();

        // Query all servers where auto_update = 1
        let auto_update_servers: Vec<(i64, String, String, String)> = {
            let db = match state.db.lock() {
                Ok(guard) => guard,
                Err(_) => return,
            };
            let conn = match db.get_connection() {
                Ok(conn) => conn,
                Err(_) => return,
            };

            let mut stmt = match conn.prepare(
                "SELECT id, name, install_path, COALESCE(server_type, 'ASA') FROM servers WHERE auto_update = 1"
            ) {
                Ok(s) => s,
                Err(_) => return,
            };

            let iter = stmt.query_map([], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                ))
            });

            match iter {
                Ok(rows) => rows.filter_map(|r| r.ok()).collect::<Vec<_>>(),
                Err(_) => Vec::new(),
            }
        };

        if auto_update_servers.is_empty() {
            return;
        }

        let mut remote_builds: HashMap<&'static str, Option<String>> = HashMap::new();

        for (server_id, name, install_path_str, server_type) in auto_update_servers {
            // 1. Concurrency Check: Skip if this server is updating or already running an auto-update countdown
            {
                let active = crate::services::server_installer::ACTIVE_SERVER_UPDATES
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                let pending = PENDING_AUTO_UPDATES
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                if active.contains(&server_id) || pending.contains(&server_id) {
                    log::debug!(
                        "⏳ [AutoUpdate] Server {} ({}) already has an active or pending update. Skipping scheduler tick.",
                        server_id,
                        name
                    );
                    continue;
                }
            }

            // 2. DB Status Check: Skip if marked as 'updating' in database
            let db_status = {
                if let Ok(db) = state.db.lock() {
                    if let Ok(conn) = db.get_connection() {
                        conn.query_row(
                            "SELECT status FROM servers WHERE id = ?1",
                            [server_id],
                            |row| row.get::<_, String>(0),
                        )
                        .ok()
                    } else {
                        None
                    }
                } else {
                    None
                }
            };

            if matches!(
                db_status.as_deref().map(|s| s.to_lowercase()).as_deref(),
                Some("updating")
            ) {
                log::debug!(
                    "⏳ [AutoUpdate] Server {} ({}) status in DB is 'updating'. Skipping scheduler tick.",
                    server_id,
                    name
                );
                continue;
            }

            // 3. Maintenance Window Check: Honour scheduler_settings.advanced_time when advanced_update = 1
            // If the user configured an automated maintenance window with updates, defer to that window!
            let has_scheduled_maintenance_update = {
                if let Ok(db) = state.db.lock() {
                    if let Ok(conn) = db.get_connection() {
                        let table = if server_type == "ASE" {
                            "ase_scheduler_settings"
                        } else {
                            "scheduler_settings"
                        };
                        let query = format!(
                            "SELECT mode, advanced_update FROM {} WHERE server_id = ?1",
                            table
                        );
                        conn.query_row(&query, [server_id], |row| {
                            let mode: String = row.get(0)?;
                            let adv_update: i32 = row.get(1).unwrap_or(0);
                            Ok(mode == "advanced" && adv_update == 1)
                        })
                        .unwrap_or(false)
                    } else {
                        false
                    }
                } else {
                    false
                }
            };

            if has_scheduled_maintenance_update {
                log::debug!(
                    "⏸️ [AutoUpdate] Server {} ({}) has scheduled maintenance updates configured. Deferring to maintenance window.",
                    server_id,
                    name
                );
                continue;
            }

            // 4. Exponential Backoff Cooldown Check on Failed / Interrupted Updates
            {
                let cooldowns = AUTO_UPDATE_COOLDOWNS
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                if let Some((last_attempt, fail_count)) = cooldowns.get(&server_id) {
                    let cooldown_secs = match fail_count {
                        1 => 900,  // 15 minutes
                        2 => 1800, // 30 minutes
                        _ => 3600, // 60 minutes
                    };
                    let elapsed = (_time - *last_attempt).num_seconds();
                    if elapsed < cooldown_secs {
                        log::debug!(
                            "⏸️ [AutoUpdate] Server {} ({}) in failure cooldown (fails: {}, elapsed: {}s/{}s). Skipping.",
                            server_id,
                            name,
                            fail_count,
                            elapsed,
                            cooldown_secs
                        );
                        continue;
                    }
                }
            }

            let app_id = steam_app_id_for_server_type(&server_type);
            let install_path = PathBuf::from(&install_path_str);

            let local_build = match crate::services::server_installer::get_local_build_id(&install_path, app_id) {
                Some(b) => b,
                None => continue,
            };

            let remote_build = if let Some(cached) = remote_builds.get(app_id) {
                match cached {
                    Some(b) => b.clone(),
                    None => continue,
                }
            } else {
                let fetched = crate::services::server_installer::get_remote_build_id(app_id).await;
                remote_builds.insert(app_id, fetched.clone());
                match fetched {
                    Some(b) => b,
                    None => continue,
                }
            };

            let local_num = local_build.trim().parse::<u64>().ok();
            let remote_num = remote_build.trim().parse::<u64>().ok();
            let is_outdated = match (local_num, remote_num) {
                (Some(l), Some(r)) => r > l,
                _ => local_build != remote_build,
            };

            if is_outdated {
                log::warn!(
                    "🚀 [AutoUpdate] New Steam build detected for server {} ({})! Local {} vs Remote {}",
                    server_id,
                    name,
                    local_build,
                    remote_build
                );

                let is_running = state.process_manager.is_running(server_id);
                let was_online = is_running
                    || matches!(
                        db_status.as_deref().map(|s| s.to_lowercase()).as_deref(),
                        Some("running" | "online" | "starting")
                    );

                {
                    let mut pending = PENDING_AUTO_UPDATES
                        .lock()
                        .unwrap_or_else(|e| e.into_inner());
                    if !pending.insert(server_id) {
                        continue;
                    }
                }

                // Spawn each auto-update asynchronously so countdown sleeps and downloads
                // do not freeze the 60-second scheduler loop or other servers.
                let app_spawn = app_handle.clone();
                let name_spawn = name.clone();
                tauri::async_runtime::spawn(async move {
                    Self::run_auto_update_job(app_spawn, server_id, name_spawn, was_online).await;
                });
            }
        }
    }

    async fn run_auto_update_job(
        app_handle: AppHandle,
        server_id: i64,
        name: String,
        was_online: bool,
    ) {
        struct PendingGuard(i64);
        impl Drop for PendingGuard {
            fn drop(&mut self) {
                if let Ok(mut pending) = PENDING_AUTO_UPDATES.lock() {
                    pending.remove(&self.0);
                }
            }
        }
        let _pending_guard = PendingGuard(server_id);

        if was_online {
            log::info!(
                "📢 [AutoUpdate] Server {} is online. Broadcasting maintenance & update notice...",
                server_id
            );

            // Step 1: 3-Minute Warning Broadcast
            if let Err(e)=broadcast(&app_handle,server_id,false,"Server update and restart in 3 minutes.").await {
                task_result(&app_handle,server_id,false,0,Err(e));
                return;
            }

            let app_clone = app_handle.clone();
            let server_name = name.clone();
            tauri::async_runtime::spawn(async move {
                crate::services::discord::send_discord_webhook(
                    &app_clone,
                    "autoUpdate",
                    crate::services::discord::DiscordEmbed::scheduled_task(
                        &server_name,
                        "Steam Auto-Update",
                        "New Steam update detected! Server updating & restarting in **3 minutes**.",
                    ),
                )
                .await;
            });

            sleep(Duration::from_secs(120)).await;

            // Step 2: 1-Minute Warning Broadcast & Save World
            let warning=async {
                checked_rcon(&app_handle,server_id,false,"SaveWorld").await?;
                broadcast(&app_handle,server_id,false,"Server update in 1 minute.").await?;
                sleep(Duration::from_secs(60)).await;
                broadcast(&app_handle,server_id,false,"Restarting for game update now.").await?;
                sleep(Duration::from_secs(3)).await;
                Ok(())
            }.await;
            if warning.is_err() {
                task_result(&app_handle,server_id,false,0,warning);
                return;
            }
        } else {
            log::info!(
                "  [AutoUpdate] Server {} is offline. Updating server files...",
                server_id
            );
        }

        // Delegate to unified update_server pipeline (handles stop verification, backup_before_update policy,
        // streamed SteamCMD execution, timeouts, and progress telemetry without duplicate backups).
        log::info!("  [AutoUpdate] Executing update for server {}", server_id);
        let state = app_handle.state::<AppState>();
        let update_res =
            crate::commands::server::update_server(app_handle.clone(), state, server_id).await;

        match update_res {
            Ok(was_updated) => {
                log::info!(
                    "  ✅ [AutoUpdate] Server {} update completed successfully (was_updated={})",
                    server_id,
                    was_updated
                );
                {
                    let mut cooldowns = AUTO_UPDATE_COOLDOWNS
                        .lock()
                        .unwrap_or_else(|e| e.into_inner());
                    cooldowns.remove(&server_id);
                }

                if was_online {
                    log::info!("  [AutoUpdate] Restarting server {} after successful update", server_id);
                    let result=start_profile(&app_handle,server_id,false).await;
                    task_result(&app_handle,server_id,false,0,result);
                }
            }
            Err(e) => {
                log::warn!(
                    "  ⚠️ [AutoUpdate] Server {} update failed or paused: {}. Skipping automatic restart and entering failure cooldown.",
                    server_id,
                    e
                );
                {
                    let mut cooldowns = AUTO_UPDATE_COOLDOWNS
                        .lock()
                        .unwrap_or_else(|e| e.into_inner());
                    let count = cooldowns.get(&server_id).map(|(_, c)| c + 1).unwrap_or(1);
                    cooldowns.insert(server_id, (Local::now(), count));
                }

                let app_clone = app_handle.clone();
                let server_name = name.clone();
                let err_msg = e.clone();
                tauri::async_runtime::spawn(async move {
                    crate::services::discord::send_discord_webhook(
                        &app_clone,
                        "autoUpdate",
                        crate::services::discord::DiscordEmbed::scheduled_task(
                            &server_name,
                            "Steam Auto-Update Failed",
                            &format!(
                                "❌ Auto-update failed. Check server status and retry. **{}**",
                                err_msg
                            ),
                        ),
                    )
                    .await;
                });
            }
        }
    }
}

pub fn parse_time_str(time_str: &str) -> Option<[u32; 2]> {
    let s = time_str.trim().to_uppercase();
    let is_pm = s.contains("PM");
    let is_am = s.contains("AM");
    
    // Normalize both '.' and ':' delimiters (e.g. 6.00, 6.03, 06:12)
    let clean_str = s.replace("AM", "").replace("PM", "").replace('.', ":").trim().to_string();
    let parts: Vec<&str> = clean_str.split(':').collect();
    if parts.is_empty() {
        return None;
    }

    let mut hour: u32 = parts[0].trim().parse().ok()?;
    let minute: u32 = if parts.len() >= 2 {
        parts[1].trim().parse().ok()?
    } else {
        0
    };

    if is_pm && hour < 12 {
        hour += 12;
    } else if is_am && hour == 12 {
        hour = 0;
    }

    if hour <= 23 && minute <= 59 {
        Some([hour, minute])
    } else {
        None
    }
}

#[allow(dead_code)]
pub fn parse_db_datetime(s: &str) -> Option<DateTime<Utc>> {
    let s = s.trim();
    if let Ok(dt) = DateTime::parse_from_rfc3339(s) {
        return Some(dt.with_timezone(&Utc));
    }
    if let Ok(naive) = chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M:%S") {
        return Some(DateTime::from_naive_utc_and_offset(naive, Utc));
    }
    if let Ok(naive) = chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M:%S%.f") {
        return Some(DateTime::from_naive_utc_and_offset(naive, Utc));
    }
    if let Ok(naive) = chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S") {
        return Some(DateTime::from_naive_utc_and_offset(naive, Utc));
    }
    None
}

pub fn parse_db_datetime_local(s: &str) -> Option<DateTime<Local>> {
    let s = s.trim();
    if let Ok(dt) = DateTime::parse_from_rfc3339(s) {
        return Some(dt.with_timezone(&Local));
    }
    if let Ok(naive) = chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M:%S") {
        return naive.and_local_timezone(Local).single();
    }
    if let Ok(naive) = chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M:%S%.f") {
        return naive.and_local_timezone(Local).single();
    }
    if let Ok(naive) = chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S") {
        return naive.and_local_timezone(Local).single();
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_steam_app_id_for_server_type() {
        assert_eq!(steam_app_id_for_server_type("ASE"), "376030");
        assert_eq!(steam_app_id_for_server_type("ase"), "376030");
        assert_eq!(steam_app_id_for_server_type("ASA"), "2430930");
        assert_eq!(steam_app_id_for_server_type(""), "2430930");
    }

    #[test]
    fn test_parse_time_str() {
        assert_eq!(parse_time_str("06:30"), Some([6, 30]));
        assert_eq!(parse_time_str("6.15 PM"), Some([18, 15]));
    }
}

