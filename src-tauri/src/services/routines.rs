//! Scheduled routines: named, ordered lists of steps (broadcast, countdown, stop, change INI value,
//! start, backup, ...) triggered by a cron expression, once at a specific time, or manually.
//! Used for opening hours, maintenance windows and timed events (e.g. 2x XP on weekends).

use crate::commands::rcon::RconState;
use crate::AppState;
use chrono::{DateTime, Local};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tokio::time::sleep;

/// One step of a routine. Serialized as `{ "type": "countdown", "minutes": [15, 5, 1], "message": "..." }`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum RoutineStep {
    /// In-game broadcast + chat message
    Broadcast { message: String },
    /// Broadcast `message` (with `{minutes}` placeholder) at each listed minute mark, then wait until 0
    Countdown { minutes: Vec<u32>, message: String },
    Wait { minutes: u32 },
    Rcon { command: String },
    SaveWorld {
        /// Optional flag set by generated maintenance templates so an already-offline
        /// server skips SaveWorld cleanly and proceeds to offline backup/update steps.
        /// Defaults to `false` so standalone/custom SaveWorld steps remain strict.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        skip_if_offline: bool,
    },
    /// Graceful stop (SaveWorld + DoExit, INI files protected from ARK's shutdown overwrite)
    Stop,
    Start,
    Restart,
    Backup,
    /// Update the server files through SteamCMD
    UpdateServer,
    /// Change a single INI value. `file` is "GameUserSettings" or "Game"
    SetConfig { file: String, section: String, key: String, value: String },
    DestroyWildDinos,
    /// Full Seasonal / Map Wipe step: save, stop server, archive SavedArks if `archiveFirst`, delete save files
    WipeWorld { archive_first: bool, #[serde(default)] wipe_cluster: bool },
}

impl RoutineStep {
    fn label(&self) -> String {
        match self {
            RoutineStep::Broadcast { .. } => "broadcast".into(),
            RoutineStep::Countdown { .. } => "countdown".into(),
            RoutineStep::Wait { minutes } => format!("wait {}m", minutes),
            RoutineStep::Rcon { command } => format!("rcon {}", command),
            RoutineStep::SaveWorld { .. } => "saveWorld".into(),
            RoutineStep::Stop => "stop".into(),
            RoutineStep::Start => "start".into(),
            RoutineStep::Restart => "restart".into(),
            RoutineStep::Backup => "backup".into(),
            RoutineStep::UpdateServer => "updateServer".into(),
            RoutineStep::SetConfig { key, value, .. } => format!("{}={}", key, value),
            RoutineStep::DestroyWildDinos => "destroyWildDinos".into(),
            RoutineStep::WipeWorld { .. } => "wipeWorld".into(),
        }
    }
}

fn default_server_type() -> String {
    "ASA".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Routine {
    #[serde(default)]
    pub id: i64,
    pub server_id: i64,
    #[serde(default = "default_server_type")]
    pub server_type: String,
    pub name: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    /// 5-field cron ("min hour day month weekday") or "@manual"
    pub cron_expression: String,
    /// Disable the routine after it ran once (one-off events on a specific date)
    #[serde(default)]
    pub run_once: bool,
    pub steps: Vec<RoutineStep>,
    #[serde(default)]
    pub last_run: Option<String>,
    #[serde(default)]
    pub last_status: Option<String>,
    #[serde(default)]
    pub last_error: Option<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningRoutine {
    pub routine_id: i64,
    pub server_id: i64,
    pub server_type: String,
    pub name: String,
    pub step_index: usize,
    pub step_count: usize,
    pub step_label: String,
    pub started_at: String,
    #[serde(skip)]
    cancel: Arc<AtomicBool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProgressEvent {
    routine_id: i64,
    server_id: i64,
    server_type: String,
    name: String,
    step_index: usize,
    step_count: usize,
    step_label: String,
    /// "running" | "success" | "failed" | "cancelled"
    status: String,
    message: Option<String>,
}

/// One running routine per server (keyed by server id)
static RUNNING: LazyLock<Mutex<HashMap<i64, RunningRoutine>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

pub const CREATE_TABLE_SQL: &str = "CREATE TABLE IF NOT EXISTS scheduled_routines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    server_id INTEGER NOT NULL,
    server_type TEXT NOT NULL DEFAULT 'ASA',
    name TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    cron_expression TEXT NOT NULL DEFAULT '@manual',
    run_once INTEGER NOT NULL DEFAULT 0,
    steps_json TEXT NOT NULL DEFAULT '[]',
    last_run TEXT,
    last_status TEXT,
    last_error TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)";

pub fn ensure_table(conn: &rusqlite::Connection) -> Result<(), String> {
    conn.execute(CREATE_TABLE_SQL, []).map_err(|e| e.to_string())?;
    let _ = conn.execute(
        "ALTER TABLE scheduled_routines ADD COLUMN server_type TEXT NOT NULL DEFAULT 'ASA'",
        [],
    );
    Ok(())
}

pub fn row_to_routine(row: &rusqlite::Row) -> rusqlite::Result<Routine> {
    let steps_json: String = row.get(6)?;
    Ok(Routine {
        id: row.get(0)?,
        server_id: row.get(1)?,
        name: row.get(2)?,
        enabled: row.get::<_, i64>(3)? != 0,
        cron_expression: row.get(4)?,
        run_once: row.get::<_, i64>(5)? != 0,
        // A step type this version doesn't know makes the whole list unreadable; show it as empty
        // rather than failing the query (the JSON stays untouched in the DB until re-saved)
        steps: serde_json::from_str(&steps_json).unwrap_or_default(),
        last_run: row.get(7)?,
        last_status: row.get(8)?,
        last_error: row.get(9)?,
        server_type: row.get::<_, Option<String>>(10)?.unwrap_or_else(|| "ASA".to_string()),
    })
}

pub const SELECT_COLUMNS: &str =
    "id, server_id, name, enabled, cron_expression, run_once, steps_json, last_run, last_status, last_error, server_type";

pub fn running_routines() -> Vec<RunningRoutine> {
    RUNNING.lock().map(|m| m.values().cloned().collect()).unwrap_or_default()
}

pub fn cancel(server_id: i64) -> bool {
    cancel_for_server(server_id, None)
}

/// Cancel a running routine for either ASA or ASE (`server_type` disambiguates).
pub fn cancel_for_server(server_id: i64, server_type: Option<&str>) -> bool {
    if let Ok(map) = RUNNING.lock() {
        if let Some(st) = server_type {
            let key = running_key(server_id, st);
            if let Some(r) = map.get(&key) {
                r.cancel.store(true, Ordering::SeqCst);
                return true;
            }
            return false;
        }
        // Fallback when caller omits server_type: check positive (ASA) then negative (ASE) slot
        for key in [server_id.abs(), -server_id.abs()] {
            if let Some(r) = map.get(&key) {
                r.cancel.store(true, Ordering::SeqCst);
                return true;
            }
        }
    }
    false
}

/// Called every minute by the scheduler loop.
pub async fn process_due_routines(app: &AppHandle, time: DateTime<Local>) {
    let routines: Vec<Routine> = {
        let state = app.state::<AppState>();
        let Ok(db) = state.db.lock() else { return };
        let Ok(conn) = db.get_connection() else { return };
        if ensure_table(&conn).is_err() {
            return;
        }
        let sql = format!(
            "SELECT {} FROM scheduled_routines WHERE enabled = 1 AND cron_expression != '@manual'",
            SELECT_COLUMNS
        );
        let Ok(mut stmt) = conn.prepare(&sql) else { return };
        let rows = stmt.query_map([], row_to_routine);
        match rows {
            Ok(r) => r.filter_map(|r| r.ok()).collect(),
            Err(_) => return,
        }
    };

    for routine in routines {
        // Never re-trigger within the same minute
        if let Some(lr) = routine.last_run.as_deref().and_then(crate::services::scheduler::parse_db_datetime_local) {
            if (time - lr).num_seconds() < 55 {
                continue;
            }
        }
        if !crate::services::scheduler::SchedulerService::is_due(&routine.cron_expression, &time) {
            continue;
        }
        if let Err(e) = start(app.clone(), routine.clone()) {
            log::warn!("📋 [Routine] '{}' not started: {}", routine.name, e);
        }
    }
}

/// Signed key separating ASA (`> 0`) and ASE (`< 0`) slots in `RUNNING`
fn running_key(server_id: i64, server_type: &str) -> i64 {
    if server_type.eq_ignore_ascii_case("ASE") {
        -server_id.abs()
    } else {
        server_id
    }
}

/// Start a routine in the background. Fails if another routine is already running on that server.
pub fn start(app: AppHandle, routine: Routine) -> Result<(), String> {
    if routine.steps.is_empty() {
        return Err("Routine has no steps".into());
    }
    let slot_key = running_key(routine.server_id, &routine.server_type);
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut map = RUNNING.lock().map_err(|e| e.to_string())?;
        if let Some(existing) = map.get(&slot_key) {
            return Err(format!("Routine '{}' is already running on this server", existing.name));
        }
        map.insert(
            slot_key,
            RunningRoutine {
                routine_id: routine.id,
                server_id: routine.server_id,
                server_type: routine.server_type.clone(),
                name: routine.name.clone(),
                step_index: 0,
                step_count: routine.steps.len(),
                step_label: routine.steps[0].label(),
                started_at: Local::now().to_rfc3339(),
                cancel: cancel.clone(),
            },
        );
    }

    // Record the start right away so the per-minute trigger can't fire it twice
    update_run_record(&app, routine.id, "running", None, false);

    tauri::async_runtime::spawn(async move {
        log::info!(
            "📋 [Routine] Starting '{}' on {} server {} ({} steps)",
            routine.name,
            routine.server_type,
            routine.server_id,
            routine.steps.len()
        );
        let result = run_steps(&app, &routine, slot_key, &cancel).await;

        if let Ok(mut map) = RUNNING.lock() {
            map.remove(&slot_key);
        }

        let (status, error) = match &result {
            Ok(()) => ("success", None),
            Err(e) if e == CANCELLED => ("cancelled", None),
            Err(e) => ("failed", Some(e.clone())),
        };
        log::info!("📋 [Routine] '{}' finished: {}{}", routine.name, status, error.as_deref().map(|e| format!(" ({})", e)).unwrap_or_default());
        update_run_record(&app, routine.id, status, error.as_deref(), routine.run_once && status == "success");
        if status == "success" || status == "failed" {
            let msg = match &error {
                Some(err) => format!("Routine '{}' failed: {}", routine.name, err),
                None => format!("Routine '{}' completed ({} steps).", routine.name, routine.steps.len()),
            };
            crate::services::notifications::NotificationService::dispatch(
                &app,
                crate::services::notifications::NotificationDispatch {
                    title: &format!("Routine {}: {}", if status == "success" { "Completed" } else { "Failed" }, routine.name),
                    message: &msg,
                    category: "server",
                    severity: if status == "success" { "success" } else { "warning" },
                    source: &routine.server_type,
                    server_id: Some(routine.server_id),
                    server_name: None,
                    action_route: Some(if is_ase_type(&routine.server_type) { "/ase/scheduler" } else { "/scheduler" }.to_string()),
                    force_os_notification: false,
                },
            );
        }
        emit(&app, &routine, routine.steps.len(), String::new(), status, error);
    });
    Ok(())
}

const CANCELLED: &str = "__cancelled__";

fn update_run_record(app: &AppHandle, routine_id: i64, status: &str, error: Option<&str>, disable: bool) {
    let state = app.state::<AppState>();
    let Ok(db) = state.db.lock() else { return };
    let Ok(conn) = db.get_connection() else { return };
    let _ = conn.execute(
        "UPDATE scheduled_routines SET last_run = ?1, last_status = ?2, last_error = ?3,
             enabled = CASE WHEN ?4 THEN 0 ELSE enabled END
         WHERE id = ?5",
        rusqlite::params![Local::now().to_rfc3339(), status, error, disable, routine_id],
    );
}

fn emit(app: &AppHandle, routine: &Routine, step_index: usize, step_label: String, status: &str, message: Option<String>) {
    let _ = app.emit(
        "routine-progress",
        ProgressEvent {
            routine_id: routine.id,
            server_id: routine.server_id,
            server_type: routine.server_type.clone(),
            name: routine.name.clone(),
            step_index,
            step_count: routine.steps.len(),
            step_label,
            status: status.into(),
            message,
        },
    );
}

async fn run_steps(app: &AppHandle, routine: &Routine, slot_key: i64, cancel: &Arc<AtomicBool>) -> Result<(), String> {
    for (i, step) in routine.steps.iter().enumerate() {
        if cancel.load(Ordering::SeqCst) {
            return Err(CANCELLED.into());
        }
        let label = step.label();
        if let Ok(mut map) = RUNNING.lock() {
            if let Some(r) = map.get_mut(&slot_key) {
                r.step_index = i;
                r.step_label = label.clone();
            }
        }
        emit(app, routine, i, label.clone(), "running", None);
        log::info!("📋 [Routine] '{}' step {}/{}: {}", routine.name, i + 1, routine.steps.len(), label);

        run_step(app, routine.server_id, &routine.server_type, step, cancel)
            .await
            .map_err(|e| if e == CANCELLED { e } else { format!("Step {} ({}): {}", i + 1, label, e) })?;
    }
    Ok(())
}

/// Sleep that wakes up early when the routine is cancelled
async fn cancellable_sleep(secs: u64, cancel: &Arc<AtomicBool>) -> Result<(), String> {
    for _ in 0..secs {
        if cancel.load(Ordering::SeqCst) {
            return Err(CANCELLED.into());
        }
        sleep(Duration::from_secs(1)).await;
    }
    Ok(())
}

fn is_ase_type(server_type: &str) -> bool {
    server_type.eq_ignore_ascii_case("ASE")
}

fn is_running(app: &AppHandle, server_id: i64, server_type: &str) -> bool {
    let state = app.state::<AppState>();
    if is_ase_type(server_type) {
        if let Ok(db) = state.db.lock() {
            if let Ok(conn) = db.get_connection() {
                if let Ok((st, pid_opt)) = conn.query_row(
                    "SELECT status, process_id FROM ase_servers WHERE id = ?1",
                    [server_id],
                    |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<u32>>(1)?)),
                ) {
                    return matches!(st.to_lowercase().as_str(), "running" | "online" | "starting")
                        || pid_opt.is_some();
                }
            }
        }
        false
    } else {
        state.process_manager.is_server_running(server_id)
    }
}

async fn wait_until_stopped(app: &AppHandle, server_id: i64, server_type: &str, cancel: &Arc<AtomicBool>) -> Result<(), String> {
    for _ in 0..180 {
        if !is_running(app, server_id, server_type) {
            return Ok(());
        }
        cancellable_sleep(1, cancel).await?;
    }
    Err("Server did not stop within 3 minutes".into())
}

/// Best effort: messages to an offline server are skipped, not errors
async fn rcon(app: &AppHandle, server_id: i64, server_type: &str, command: &str) {
    if !is_running(app, server_id, server_type) {
        return;
    }
    if is_ase_type(server_type) {
        let state = app.state::<AppState>();
        if let Err(e) = crate::ase::commands::rcon::send_ase_rcon_internal(server_id, command, &state).await {
            log::warn!("📋 [Routine] ASE RCON '{}' failed: {}", command, e);
        }
    } else if let Some(rcon_state) = app.try_state::<RconState>() {
        if let Err(e) = rcon_state.inner().0.send_command(server_id, command).await {
            log::warn!("📋 [Routine] RCON '{}' failed: {}", command, e);
        }
    }
}

async fn broadcast(app: &AppHandle, server_id: i64, server_type: &str, message: &str) {
    let msg = message.replace('"', "'");
    rcon(app, server_id, server_type, &format!("Broadcast \"{}\"", msg)).await;
    rcon(app, server_id, server_type, &format!("ServerChat \"{}\"", msg)).await;
}

async fn stop(app: &AppHandle, server_id: i64, server_type: &str, cancel: &Arc<AtomicBool>) -> Result<(), String> {
    if !is_running(app, server_id, server_type) {
        return Ok(());
    }
    let state = app.state::<AppState>();
    if is_ase_type(server_type) {
        crate::ase::commands::server::stop_ase_server(server_id, state).await?;
    } else {
        crate::commands::server::stop_server(state, server_id).await?;
    }
    wait_until_stopped(app, server_id, server_type, cancel).await
}

async fn start_server(app: &AppHandle, server_id: i64, server_type: &str) -> Result<(), String> {
    if is_running(app, server_id, server_type) {
        return Ok(());
    }
    if is_ase_type(server_type) {
        let state = app.state::<AppState>();
        crate::ase::commands::server::start_ase_server(app.clone(), server_id, state).await
    } else {
        crate::commands::server::start_server(app.clone(), server_id, false).await
    }
}

async fn run_step(app: &AppHandle, server_id: i64, server_type: &str, step: &RoutineStep, cancel: &Arc<AtomicBool>) -> Result<(), String> {
    match step {
        RoutineStep::Broadcast { message } => {
            broadcast(app, server_id, server_type, message).await;
            Ok(())
        }
        RoutineStep::Countdown { minutes, message } => {
            let mut marks: Vec<u32> = minutes.iter().copied().filter(|m| *m > 0).collect();
            marks.sort_unstable_by(|a, b| b.cmp(a));
            marks.dedup();
            for (idx, m) in marks.iter().enumerate() {
                broadcast(app, server_id, server_type, &message.replace("{minutes}", &m.to_string())).await;
                let next = marks.get(idx + 1).copied().unwrap_or(0);
                cancellable_sleep(((m - next) as u64) * 60, cancel).await?;
            }
            Ok(())
        }
        RoutineStep::Wait { minutes } => cancellable_sleep(*minutes as u64 * 60, cancel).await,
        RoutineStep::Rcon { command } => {
            rcon(app, server_id, server_type, command).await;
            Ok(())
        }
        RoutineStep::SaveWorld { skip_if_offline } => {
            if !is_running(app, server_id, server_type) {
                if *skip_if_offline {
                    log::info!(
                        "[Routine] server_id={} type={} step=save_world state=offline result=skipped_by_maintenance_flag",
                        server_id,
                        server_type
                    );
                    return Ok(());
                }
                return Err("Cannot save world: server is offline.".into());
            }
            let outcome = crate::commands::server::maintenance::save_server_world_coordinated(
                app,
                server_id,
                is_ase_type(server_type),
                "routine_save_world",
            )
            .await?;
            match outcome {
                crate::services::lifecycle_coordinator::SaveEvidenceOutcome::Completed { .. } => Ok(()),
                crate::services::lifecycle_coordinator::SaveEvidenceOutcome::CompletionUnknown { reason } => {
                    log::warn!("📋 [Routine] SaveWorld completion unverified for server {}: {}", server_id, reason);
                    Ok(())
                }
                crate::services::lifecycle_coordinator::SaveEvidenceOutcome::TimedOut { reason, .. } => {
                    Err(format!("SaveWorld did not stabilize: {reason}"))
                }
            }
        }
        RoutineStep::DestroyWildDinos => {
            rcon(app, server_id, server_type, "DestroyWildDinos").await;
            Ok(())
        }
        RoutineStep::Stop => stop(app, server_id, server_type, cancel).await,
        RoutineStep::Start => start_server(app, server_id, server_type).await,
        RoutineStep::Restart => {
            // Delegate to the unified guarded restart command so stop → backup → start
            // stays protected by a single per-server OperationGuard.
            let state = app.state::<AppState>();
            if is_ase_type(server_type) {
                crate::ase::commands::server::restart_ase_server(app.clone(), server_id, None, state).await
            } else {
                crate::commands::server::restart_server(state, server_id, None).await
            }
        }
        RoutineStep::Backup => {
            let online = is_running(app, server_id, server_type);
            log::info!(
                "[Routine] server_id={} type={} step=backup state={} rcon_required=false",
                server_id,
                server_type,
                if online { "online" } else { "offline" }
            );
            if is_ase_type(server_type) {
                crate::ase::commands::backup::create_ase_backup(server_id, app.state::<AppState>())
                    .await
                    .map(|_| ())
            } else {
                crate::commands::backup::create_backup(
                    app.state::<AppState>(),
                    server_id,
                    "auto".to_string(),
                    None,
                )
                .await
                .map(|_| ())
            }
        }
        RoutineStep::UpdateServer => {
            if is_ase_type(server_type) {
                stop(app, server_id, server_type, cancel).await?;
                crate::ase::commands::server::perform_ase_server_update(app.clone(), server_id).await
            } else {
                crate::commands::server::update_server(app.clone(), app.state::<AppState>(), server_id)
                    .await
                    .map(|_| ())
            }
        }
        RoutineStep::SetConfig { file, section, key, value } => {
            if file != "GameUserSettings" && file != "Game" {
                return Err(format!("Unknown config file '{}'", file));
            }
            if key.trim().is_empty() || section.trim().is_empty() {
                return Err("Section and key are required".into());
            }
            if is_ase_type(server_type) {
                let filename = format!("{}.ini", file);
                let current = crate::ase::commands::config_advanced::read_ase_ini_raw(server_id, filename.clone(), app.state::<AppState>()).await?;
                let updated = crate::services::ini_parser::IniParser::update_key(&current, section.trim(), key.trim(), value.trim());
                crate::ase::commands::config_advanced::write_ase_ini_raw(server_id, filename, updated, app.state::<AppState>()).await
            } else {
                let current = crate::commands::config::read_config(app.state::<AppState>(), server_id, file.clone()).await?;
                let updated = crate::services::ini_parser::IniParser::update_key(&current, section.trim(), key.trim(), value.trim());
                crate::commands::config::save_config(app.state::<AppState>(), server_id, file.clone(), updated, None).await
            }
        }
        RoutineStep::WipeWorld { archive_first, wipe_cluster } => {
            let is_ase = is_ase_type(server_type);
            // 1. Ensure server is saved with checked RCON + evidence and cleanly stopped before deleting world save files
            if is_running(app, server_id, server_type) {
                broadcast(app, server_id, server_type, "Seasonal World Wipe starting! Saving and shutting down...").await;
                if let Err(e) = crate::commands::server::maintenance::save_server_world_coordinated(
                    app,
                    server_id,
                    is_ase,
                    "routine_wipe_world",
                )
                .await
                {
                    return Err(format!("Wipe aborted: SaveWorld failed before shutdown ({e})."));
                }
                stop(app, server_id, server_type, cancel).await?;
                if is_running(app, server_id, server_type) {
                    return Err("Wipe aborted: server is still running after stop attempt.".into());
                }
            }

            // 2. Require a verified pre-wipe backup before deleting anything
            if *archive_first {
                let state = app.state::<AppState>();
                let verified = if is_ase {
                    let b = crate::ase::commands::backup::create_archive(
                        server_id,
                        &state,
                        crate::models::BackupType::PreWipe,
                        crate::models::BackupOptions::default(),
                    )
                    .await?;
                    b.verified
                } else {
                    let b = crate::commands::backup::create_backup(
                        state,
                        server_id,
                        crate::models::BackupType::PreWipe.to_string(),
                        None,
                    )
                    .await?;
                    b.verified
                };
                if !verified {
                    return Err("Wipe aborted: pre-wipe backup could not be verified.".into());
                }
            }

            // 3. Resolve actual SavedArks and shared cluster directory from profile
            let (saved_arks, cluster_root, cluster_id_opt) = {
                let state = app.state::<AppState>();
                let db = state.db.lock().map_err(|e| e.to_string())?;
                let conn = db.get_connection().map_err(|e| e.to_string())?;
                let profile = crate::commands::backup::safety::profile(&conn, server_id, is_ase)?;
                let cluster_id: Option<String> = if is_ase {
                    conn.query_row(
                        "SELECT NULLIF(cluster_id, '') FROM ase_servers WHERE id = ?1",
                        [server_id],
                        |r| r.get(0),
                    )
                    .map_err(|e| e.to_string())?
                } else {
                    conn.query_row(
                        "SELECT CAST(cluster_id AS TEXT) FROM servers WHERE id = ?1",
                        [server_id],
                        |r| r.get(0),
                    )
                    .map_err(|e| e.to_string())?
                };
                (profile.roots.0[0].clone(), profile.roots.0[3].clone(), cluster_id)
            };

            let mut failures = Vec::new();
            if saved_arks.exists() {
                wipe_directory_entries(&saved_arks, &mut failures);
            }

            if *wipe_cluster {
                let target = if let Some(cid) = cluster_id_opt.filter(|s| !s.trim().is_empty()) {
                    let nested = cluster_root.join(&cid);
                    if nested.exists() { nested } else { cluster_root }
                } else {
                    cluster_root
                };
                if target.exists() {
                    if let Err(e) = std::fs::remove_dir_all(&target) {
                        failures.push(format!("{}: {}", target.display(), e));
                    }
                }
            }

            if !failures.is_empty() {
                return Err(format!(
                    "Partial wipe incomplete ({} failure(s)): {}",
                    failures.len(),
                    failures.join("; ")
                ));
            }

            Ok(())
        }
    }
}

fn wipe_directory_entries(dir: &std::path::Path, failures: &mut Vec<String>) {
    match std::fs::read_dir(dir) {
        Ok(entries) => {
            for entry in entries {
                match entry {
                    Ok(ent) => {
                        let p = ent.path();
                        let res = if p.is_dir() {
                            std::fs::remove_dir_all(&p)
                        } else {
                            std::fs::remove_file(&p)
                        };
                        if let Err(e) = res {
                            failures.push(format!("{}: {}", p.display(), e));
                        }
                    }
                    Err(e) => failures.push(format!("{}: {}", dir.display(), e)),
                }
            }
        }
        Err(e) => failures.push(format!("{}: {}", dir.display(), e)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steps_round_trip_with_frontend_json() {
        let json = r#"[
            {"type":"countdown","minutes":[15,10,5,1],"message":"Manutenção em {minutes} min"},
            {"type":"saveWorld"},
            {"type":"stop"},
            {"type":"setConfig","file":"GameUserSettings","section":"ServerSettings","key":"XPMultiplier","value":"3"},
            {"type":"wait","minutes":2},
            {"type":"start"},
            {"type":"broadcast","message":"Evento 3x começou!"},
            {"type":"rcon","command":"DestroyWildDinos"},
            {"type":"backup"},{"type":"updateServer"},{"type":"restart"},{"type":"destroyWildDinos"}
        ]"#;
        let steps: Vec<RoutineStep> = serde_json::from_str(json).expect("frontend step JSON must parse");
        assert_eq!(steps.len(), 12);
        match &steps[3] {
            RoutineStep::SetConfig { file, section, key, value } => {
                assert_eq!((file.as_str(), section.as_str(), key.as_str(), value.as_str()), ("GameUserSettings", "ServerSettings", "XPMultiplier", "3"));
            }
            other => panic!("unexpected step {:?}", other),
        }
        let back: Vec<RoutineStep> = serde_json::from_str(&serde_json::to_string(&steps).unwrap()).unwrap();
        assert_eq!(back.len(), steps.len());
    }

    #[test]
    fn routine_accepts_minimal_payload() {
        let r: Routine = serde_json::from_str(
            r#"{"serverId":4,"name":"Abrir","cronExpression":"0 18 * * 1-5","steps":[{"type":"start"}]}"#,
        )
        .unwrap();
        assert_eq!(r.id, 0);
        assert!(r.enabled);
        assert!(!r.run_once);
    }

    #[test]
    fn b5_pre_wipe_accepts_legacy_and_canonical_names_and_reports_failures() {
        use crate::models::BackupType;
        assert_eq!(BackupType::PreWipe.to_string(), "pre-wipe");
        let canonical: BackupType = serde_json::from_str("\"pre-wipe\"").unwrap();
        let legacy: BackupType = serde_json::from_str("\"pre_wipe\"").unwrap();
        assert_eq!(canonical.to_string(), "pre-wipe");
        assert_eq!(legacy.to_string(), "pre-wipe");

        let missing = std::env::temp_dir().join(format!("asm_b5_missing_{}", rand::random::<u64>()));
        let mut failures = Vec::new();
        wipe_directory_entries(&missing, &mut failures);
        assert_eq!(failures.len(), 1);
    }

    #[test]
    fn legacy_saveworld_and_skip_if_offline_flag_both_round_trip() {
        // Legacy unit-style JSON without skipIfOffline continues to parse strictly (false).
        let legacy: RoutineStep = serde_json::from_str(r#"{"type":"saveWorld"}"#).unwrap();
        assert!(matches!(legacy, RoutineStep::SaveWorld { skip_if_offline: false }));
        assert_eq!(serde_json::to_string(&legacy).unwrap(), r#"{"type":"saveWorld"}"#);

        // Generated maintenance SaveWorld carries skipIfOffline: true.
        let maint: RoutineStep =
            serde_json::from_str(r#"{"type":"saveWorld","skipIfOffline":true}"#).unwrap();
        assert!(matches!(maint, RoutineStep::SaveWorld { skip_if_offline: true }));

        // Legacy Stop -> Backup routine sequence remains fully deserializable without reordering.
        let legacy_seq: Vec<RoutineStep> = serde_json::from_str(
            r#"[{"type":"saveWorld"},{"type":"stop"},{"type":"backup"},{"type":"updateServer"},{"type":"start"}]"#,
        )
        .unwrap();
        assert!(matches!(legacy_seq[1], RoutineStep::Stop));
        assert!(matches!(legacy_seq[2], RoutineStep::Backup));
    }
}
