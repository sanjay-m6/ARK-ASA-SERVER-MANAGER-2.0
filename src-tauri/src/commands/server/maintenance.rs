//! Shared ASA/ASE preflight. Signed keys are used only for process/maintenance state.
mod endpoint;

use super::{AppState, ServerUpdateGuard};
use std::path::Path;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

pub(crate) fn reserve(id: i64, ase: bool) -> Result<ServerUpdateGuard, String> {
    if id <= 0 || crate::commands::backup::is_restoring(id, ase) {
        return Err(format!("Server #{id} is unavailable or being restored."));
    }
    let key = if ase { -id } else { id };
    if let Some((active, source)) = crate::services::lifecycle_coordinator::active_operation_detail(key) {
        return Err(format!(
            "Server #{id} already has an active {} operation (source: {source}).",
            active.as_str()
        ));
    }
    ServerUpdateGuard::try_acquire(key)
        .ok_or_else(|| format!("Server #{id} already has a maintenance or startup operation in progress."))
}

fn target_with_pid(
    state: &AppState,
    id: i64,
    ase: bool,
) -> Result<(String, String, Option<u32>), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    let sql = if ase {
        "SELECT install_path, 'ASE', process_id FROM ase_servers WHERE id=?1"
    } else {
        "SELECT install_path, COALESCE(server_type,'ASA'), process_id FROM servers WHERE id=?1"
    };
    let (path, engine, pid): (String, String, Option<u32>) = conn
        .query_row(sql, [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .map_err(|e| format!("Cannot resolve server #{id}: {e}"))?;
    if !Path::new(&path).is_absolute() || !Path::new(&path).is_dir() {
        return Err(format!(
            "Server #{id} install folder is unavailable. Check the path and retry."
        ));
    }
    Ok((path, engine, pid))
}

pub(crate) fn target(state: &AppState, id: i64, ase: bool) -> Result<(String, String), String> {
    let (path, engine, _) = target_with_pid(state, id, ase)?;
    Ok((path, engine))
}

fn count_distinct_process_roots(
    matched: &std::collections::HashMap<u32, Option<u32>>,
    all_parents: &std::collections::HashMap<u32, Option<u32>>,
) -> Vec<u32> {
    let mut roots = Vec::new();
    for &pid in matched.keys() {
        let mut has_matched_ancestor = false;
        let mut cursor = matched.get(&pid).copied().flatten();
        let mut seen = std::collections::HashSet::new();
        seen.insert(pid);
        for _ in 0..8 {
            let Some(parent) = cursor else { break; };
            if !seen.insert(parent) {
                break;
            }
            if matched.contains_key(&parent) {
                has_matched_ancestor = true;
                break;
            }
            cursor = all_parents.get(&parent).copied().flatten();
        }
        if !has_matched_ancestor {
            roots.push(pid);
        }
    }
    roots.sort_unstable();
    roots
}

struct ServerProcesses {
    tracked: bool,
    roots: Vec<u32>,
    members: Vec<u32>,
    unverified_pids: Vec<u32>,
}

impl ServerProcesses {
    fn running(&self) -> bool {
        self.tracked || !self.roots.is_empty()
    }
}

fn evaluate_process_scan(
    id: i64,
    engine: &str,
    tracked: bool,
    stored_pid: Option<u32>,
    matched: std::collections::HashMap<u32, Option<u32>>,
    matched_names: &std::collections::HashMap<u32, String>,
    all_parents: &std::collections::HashMap<u32, Option<u32>>,
    unverified_pids: Vec<u32>,
) -> Result<ServerProcesses, String> {
    if let Some(pid) = stored_pid {
        if unverified_pids.contains(&pid) {
            return Err(format!(
                "Cannot inspect {engine} server #{id} (PID {pid}). It may be exiting or running elevated — wait a moment or run ARK Server Manager as Administrator."
            ));
        }
    }
    // Treat a single API-loader/bootstrapper + child game process tree as one server instance.
    let roots = count_distinct_process_roots(&matched, all_parents);
    if roots.len() > 1 {
        let details = roots
            .iter()
            .map(|pid| {
                let name = matched_names.get(pid).map(String::as_str).unwrap_or("server");
                format!("{name} (PID {pid})")
            })
            .collect::<Vec<_>>()
            .join(", ");
        return Err(format!(
            "Multiple server processes use the same folder for #{id}: {details}. Check process ownership and retry."
        ));
    }
    Ok(ServerProcesses {
        tracked,
        roots,
        members: matched.into_keys().collect(),
        unverified_pids,
    })
}

/// Finds verified game-server root PIDs running out of `id`'s `ShooterGame/Binaries/Win64` folder.
/// Never matches executables from other server folders.
async fn find_matching_server_pids(
    app: &AppHandle,
    id: i64,
    ase: bool,
) -> Result<ServerProcesses, String> {
    let (root, engine, stored_pid) = target_with_pid(&app.state::<AppState>(), id, ase)?;
    let app = app.clone();
    tokio::task::spawn_blocking(move || {
        use sysinfo::{ProcessRefreshKind, RefreshKind, System, UpdateKind};
        let state = app.state::<AppState>();
        let tracked = !ase && state.process_manager.is_running(id);
        let norm = |p: &Path| {
            p.to_string_lossy()
                .replace('\\', "/")
                .trim_start_matches("//?/")
                .trim_end_matches('/')
                .to_lowercase()
        };
        let base = Path::new(&root).join("ShooterGame/Binaries/Win64");
        let base_norm = norm(&base);
        let names = if engine.eq_ignore_ascii_case("ASE") {
            ["shootergameserver.exe", "serverapiloader.exe"]
        } else {
            ["arkascendedserver.exe", "asaapiloader.exe"]
        };
        let sys = System::new_with_specifics(
            RefreshKind::new().with_processes(ProcessRefreshKind::new().with_exe(UpdateKind::Always)),
        );
        let mut all_parents = std::collections::HashMap::new();
        let mut matched = std::collections::HashMap::new();
        let mut matched_names = std::collections::HashMap::new();
        let mut unverified_pids = Vec::new();
        for (pid, process) in sys.processes() {
            let pid_u32 = pid.as_u32();
            let parent_u32 = process.parent().map(|p| p.as_u32());
            all_parents.insert(pid_u32, parent_u32);
            let proc_name = process.name().to_string_lossy().into_owned();
            if !names.iter().any(|name| name.eq_ignore_ascii_case(&proc_name)) {
                continue;
            }
            let Some(image) = process.exe() else {
                // Exiting or elevated sibling processes can momentarily return None on Windows.
                // Never abort checking unrelated servers whose executable path IS verified.
                unverified_pids.push(pid_u32);
                continue;
            };
            if image.parent().map(&norm) == Some(base_norm.clone()) {
                matched.insert(pid_u32, parent_u32);
                matched_names.insert(pid_u32, proc_name);
            }
        }
        evaluate_process_scan(
            id,
            &engine,
            tracked,
            stored_pid,
            matched,
            &matched_names,
            &all_parents,
            unverified_pids,
        )
    })
    .await
    .map_err(|e| format!("Cannot verify process state: {e}"))?
}

pub(crate) async fn running(app: &AppHandle, id: i64, ase: bool) -> Result<bool, String> {
    let found = find_matching_server_pids(app, id, ase).await?;
    Ok(found.running())
}

async fn force_kill_verified_roots(pids_to_kill: Vec<u32>, server_id: i64) -> Result<(), String> {
    if pids_to_kill.is_empty() {
        return Ok(());
    }
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        for pid in pids_to_kill {
            // Re-verify process identity right before termination to prevent PID-reuse kills.
            if !crate::services::process_manager::is_ark_pid(pid) {
                crate::services::lifecycle_coordinator::log_event(
                    "LIFECYCLE",
                    "WARN",
                    Some(server_id),
                    &[
                        ("operation", "force_kill_skipped"),
                        ("pid", &pid.to_string()),
                        ("reason", "pid_not_verified_ark_executable"),
                    ],
                );
                continue;
            }
            #[cfg(windows)]
            {
                use crate::platform::CommandNoWindowExt;
                let mut cmd = std::process::Command::new("taskkill");
                cmd.args(["/PID", &pid.to_string(), "/T", "/F"]);
                cmd.no_window();
                let _ = cmd.output();
            }
            #[cfg(not(windows))]
            {
                let _ = std::process::Command::new("kill")
                    .args(["-TERM", &pid.to_string()])
                    .output();
                std::thread::sleep(Duration::from_millis(500));
                let _ = std::process::Command::new("kill")
                    .args(["-KILL", &pid.to_string()])
                    .output();
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("Force stop worker failed: {e}"))?
}

fn can_force_shutdown(id: i64, is_restoring: bool, is_updating: bool) -> Result<(), String> {
    if is_restoring {
        return Err(format!(
            "Cannot force stop server #{id} while a backup restore is in progress."
        ));
    }
    if is_updating {
        return Err(format!(
            "Cannot force stop server #{id} while an update or repair is in progress."
        ));
    }
    Ok(())
}

fn is_server_updating_key(set: &std::collections::HashSet<i64>, id: i64, ase: bool) -> bool {
    let key = if ase { -id } else { id };
    set.contains(&key)
}

/// Explicitly requested, user-confirmed force termination for unresponsive/hung servers.
/// Never invoked silently by normal `stop_server`, updates, restarts, or scheduled tasks.
pub(crate) async fn force_shutdown(app: &AppHandle, id: i64, ase: bool) -> Result<bool, String> {
    use crate::services::guardian::GuardianState;
    if id <= 0 {
        return Err(format!("Invalid server ID: {id}"));
    }
    let key = if ase { -id } else { id };
    let is_restoring = crate::commands::backup::is_restoring(id, ase);
    let is_updating = crate::services::server_installer::ACTIVE_SERVER_UPDATES
        .lock()
        .map(|set| is_server_updating_key(&set, id, ase))
        .unwrap_or(false);
    can_force_shutdown(id, is_restoring, is_updating)?;

    let reservation = app.try_state::<crate::commands::rcon::RconState>()
        .map(|rcon| rcon.0.reserve_shutdown(key)).transpose()?;
    let processes = find_matching_server_pids(app, id, ase).await?;
    if !processes.running() {
        let _ = reconcile(app, id, ase).await;
        return Ok(false);
    }

    let state = app.state::<AppState>();
    if let Some(guardian) = app.try_state::<GuardianState>() {
        guardian.0.lock().await.mark_as_stopping(key).await;
    }

    // Disconnect RCON cleanly first (bounded) so no stale socket lingers.
    if let Some(stop) = &reservation {
        let _ = tokio::time::timeout(Duration::from_secs(3), stop.disconnect()).await;
    }

    if !ase {
        state
            .process_manager
            .set_pending_stop_reason(id, crate::services::process_manager::StopReason::UserAction);
        state
            .process_manager
            .stop_server_with_reason(id, crate::services::process_manager::StopReason::UserAction)
            .map_err(|e| format!("Force stop failed for server #{id}: {e}"))?;
        // Orphan instances launched before a manager/PC restart may have a stale/null SQLite PID.
        // Terminate only verified root PIDs matched to this server's install folder.
        let remaining = find_matching_server_pids(app, id, false).await?;
        if !remaining.roots.is_empty() {
            force_kill_verified_roots(remaining.roots, key).await?;
        }
    } else {
        // Kill only verified root PIDs belonging to this ASE server's install folder.
        force_kill_verified_roots(processes.roots, key).await?;
    }

    // Wait up to 5s for the OS process tree to disappear.
    let mut still_running = true;
    for _ in 0..10 {
        if !running(app, id, ase).await? {
            still_running = false;
            break;
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }

    let _ = reconcile(app, id, ase).await;
    if still_running {
        if let Some(guardian) = app.try_state::<GuardianState>() {
            guardian.0.lock().await.clear_stopping(key).await;
        }
        if !ase {
            state.process_manager.clear_pending_stop_reason(id);
        }
        return Err(format!(
            "Force stop could not confirm process exit for server #{id}. Check Task Manager and retry."
        ));
    }
    if let Some(guardian) = app.try_state::<GuardianState>() {
        guardian.0.lock().await.unregister_server(key).await;
    }
    Ok(true)
}

const SAVE_TIMEOUT: Duration = Duration::from_secs(120);
const SAVE_EVIDENCE_WAIT: Duration = Duration::from_secs(20);
const EXIT_TIMEOUT: Duration = Duration::from_secs(120);

#[cfg(test)]
async fn save_before_exit(
    client: &mut crate::services::ark_rcon::ArkRconClient,
) -> Result<(), String> {
    let _ = save_before_exit_with_evidence(client, None, 0, "shutdown").await?;
    Ok(())
}

async fn save_before_exit_with_evidence(
    client: &mut crate::services::ark_rcon::ArkRconClient,
    install_path: Option<&Path>,
    key: i64,
    source: &str,
) -> Result<crate::services::lifecycle_coordinator::SaveEvidenceOutcome, String> {
    use crate::services::lifecycle_coordinator::{
        capture_save_baseline, observe_save_evidence, set_save_state, SaveEvidenceOutcome,
        SaveFlightGuard, SaveState,
    };

    let _save_flight = if key != 0 {
        Some(SaveFlightGuard::try_begin(key, source)?)
    } else {
        None
    };
    let baseline = install_path.map(capture_save_baseline);

    if key != 0 {
        set_save_state(key, SaveState::SaveInProgress, source, "sending SaveWorld");
    }

    let reply = match client.send_command_with_timeout("SaveWorld", SAVE_TIMEOUT).await {
        Ok(r) => r,
        Err(e) => {
            if key != 0 {
                set_save_state(key, SaveState::SaveFailed, source, &e);
            }
            return Err(e);
        }
    };
    if let Err(e) = crate::services::rcon::check_reply(&reply) {
        if key != 0 {
            set_save_state(key, SaveState::SaveFailed, source, &e);
        }
        return Err(e);
    }

    let outcome = if let Some(ref base) = baseline {
        observe_save_evidence(base, SAVE_EVIDENCE_WAIT, Duration::from_millis(500), 2).await
    } else {
        // Without a server install path (e.g. unit test), never fabricate disk confirmation.
        SaveEvidenceOutcome::CompletionUnknown {
            reason: "SaveWorld acknowledged over RCON without disk baseline to verify flush.".to_string(),
        }
    };

    if key != 0 {
        match &outcome {
            SaveEvidenceOutcome::Completed {
                file_changed,
                log_confirmed,
                files_modified,
            } => {
                set_save_state(
                    key,
                    SaveState::SaveCompleted,
                    source,
                    &format!("file_changed={file_changed} log_confirmed={log_confirmed} files_modified={files_modified}"),
                );
            }
            SaveEvidenceOutcome::CompletionUnknown { reason } => {
                set_save_state(key, SaveState::SaveCompletionUnknown, source, reason);
            }
            SaveEvidenceOutcome::TimedOut { reason, .. } => {
                set_save_state(key, SaveState::SaveTimedOut, source, reason);
            }
        }
    }

    Ok(outcome)
}

/// Runs a coordinated `SaveWorld` RCON command with save-flight deduplication and
/// disk/log evidence checking for online servers (used by Routines and Discord backups).
/// Returns `Ok(outcome)` when RCON succeeded, or `Err` when SaveWorld failed or conflicted.
pub(crate) async fn save_server_world_coordinated(
    app: &AppHandle,
    id: i64,
    ase: bool,
    source: &str,
) -> Result<crate::services::lifecycle_coordinator::SaveEvidenceOutcome, String> {
    use crate::services::lifecycle_coordinator::{
        capture_save_baseline, observe_save_evidence, server_key, set_save_state,
        SaveEvidenceOutcome, SaveFlightGuard, SaveState,
    };

    let key = server_key(id, ase);
    let _save_flight = SaveFlightGuard::try_begin(key, source)?;
    let (install_path, _) = target(&app.state::<AppState>(), id, ase)?;
    let baseline = capture_save_baseline(Path::new(&install_path));
    set_save_state(key, SaveState::SaveInProgress, source, "sending SaveWorld");

    let rcon_res = if ase {
        let state = app.state::<AppState>();
        crate::ase::commands::rcon::send_ase_rcon_internal(id, "SaveWorld", &state).await
    } else if let Some(rcon) = app.try_state::<crate::commands::rcon::RconState>() {
        rcon.inner()
            .0
            .send_command(id, "SaveWorld")
            .await
            .map(|r| r.message)
    } else {
        Err("RCON unavailable".to_string())
    };

    let reply = match rcon_res {
        Ok(r) => r,
        Err(e) => {
            set_save_state(key, SaveState::SaveFailed, source, &e);
            return Err(e);
        }
    };
    if let Err(e) = crate::services::rcon::check_reply(&reply) {
        set_save_state(key, SaveState::SaveFailed, source, &e);
        return Err(e);
    }

    let outcome = observe_save_evidence(&baseline, SAVE_EVIDENCE_WAIT, Duration::from_millis(500), 2).await;
    match &outcome {
        SaveEvidenceOutcome::Completed {
            file_changed,
            log_confirmed,
            files_modified,
        } => {
            set_save_state(
                key,
                SaveState::SaveCompleted,
                source,
                &format!("file_changed={file_changed} log_confirmed={log_confirmed} files_modified={files_modified}"),
            );
        }
        SaveEvidenceOutcome::CompletionUnknown { reason } => {
            set_save_state(key, SaveState::SaveCompletionUnknown, source, reason);
        }
        SaveEvidenceOutcome::TimedOut { reason, .. } => {
            set_save_state(key, SaveState::SaveTimedOut, source, reason);
        }
    }
    Ok(outcome)
}

async fn send_exit_and_verify<F, Fut>(
    client: &mut crate::services::ark_rcon::ArkRconClient,
    id: i64,
    timeout: Duration,
    mut still_running: F,
) -> Result<(), String>
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = Result<bool, String>>,
{
    use crate::services::ark_rcon::ShutdownCommandResult;
    // EOF and a missing reply after the write are common during shutdown.
    // Never replay DoExit or report success based on the reply alone.
    let sent = client.send_shutdown_command("DoExit", Duration::from_secs(6)).await;
    client.close().await;
    match sent {
        Ok(ShutdownCommandResult::Acknowledged(body)) => {
            crate::services::rcon::check_reply(&body)
                .map_err(|e| format!("DoExit failed for server #{id}. {e}"))?;
        }
        Ok(ShutdownCommandResult::ConnectionClosedAfterSend | ShutdownCommandResult::TimedOutAfterSend) => {}
        Err(e) => {
            if !still_running().await? {
                return Ok(());
            }
            return Err(format!("DoExit failed for server #{id}. {e}"));
        }
    }
    let deadline = tokio::time::Instant::now() + timeout;
    let mut last_probe_err: Option<String>;
    loop {
        match still_running().await {
            Ok(false) => return Ok(()),
            Ok(true) => {
                last_probe_err = None;
            }
            Err(e) => {
                // Process teardown on Windows can momentarily return ERROR_ACCESS_DENIED / None for exe().
                // Keep waiting until deadline rather than prematurely clearing stopping marks mid-exit.
                last_probe_err = Some(e);
            }
        }
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            if let Some(err) = last_probe_err {
                return Err(format!(
                    "Could not confirm server #{id} exit {} seconds after DoExit ({err}). Check Task Manager and its log before retrying.",
                    timeout.as_secs()
                ));
            }
            return Err(format!("Server #{id} is still running {} seconds after DoExit. Check its log before retrying or use Stop -> Force Stop.", timeout.as_secs()));
        }
        tokio::time::sleep(remaining.min(Duration::from_secs(1))).await;
    }
}

pub(crate) async fn shutdown(app: &AppHandle, id: i64, ase: bool) -> Result<bool, String> {
    use crate::services::{guardian::GuardianState, process_manager::StopReason};
    if id <= 0 {
        return Err("Invalid server ID".into());
    }
    let state = app.state::<AppState>();
    let key = if ase { -id } else { id };
    let rcon = app.try_state::<crate::commands::rcon::RconState>().ok_or("RCON unavailable")?;
    let stop = rcon.0.reserve_shutdown(key)?;
    let processes = find_matching_server_pids(app, id, ase).await?;
    if !processes.running() {
        return Ok(false);
    }
    let ah_db = app.clone();
    let (host, port, password): (String, u16, String) =
        crate::services::discord::bridge_core::run_db_blocking(
            if ase { "ASE" } else { "ASA" },
            "shutdown_rcon_lookup",
            move || {
                let st = ah_db
                    .try_state::<AppState>()
                    .ok_or_else(|| "Application state unavailable".to_string())?;
                let db = st.db.lock().map_err(|e| e.to_string())?;
                let conn = db.get_connection().map_err(|e| e.to_string())?;
                let sql = if ase {
                    "SELECT COALESCE(ip_address,''),rcon_port,COALESCE(NULLIF(rcon_password,''),admin_password) FROM ase_servers WHERE id=?1"
                } else {
                    "SELECT COALESCE(ip_address,''),rcon_port,admin_password FROM servers WHERE id=?1 AND COALESCE(rcon_enabled,1)<>0"
                };
                conn.query_row(sql, [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                    .map_err(|_| {
                        "RCON is disabled or its credentials are missing. Enable RCON in settings or use Stop -> Force Stop after checking players and backups."
                            .to_owned()
                    })
            },
        )
        .await??;
    let password = password.split("?ServerPassword=").next().unwrap_or_default();
    if port == 0 || password.trim().is_empty() {
        return Err("Cannot save the world. Check the RCON port and password, or use Stop -> Force Stop after checking players and backups.".into());
    }
    // Use the game PID as well as its launcher. A public listing address may
    // never have been bound by ARK. Never probe another server with credentials.
    let host = endpoint::local_host(&host, port, &processes.members)?;
    let mut client = stop.take_client(&host, port, password).await
        .map_err(|e| format!("Could not connect to server #{id} for SaveWorld. {e}. Check RCON settings or use Stop -> Force Stop after checking players and backups."))?;

    // Mark server as intentionally stopping BEFORE SaveWorld so any exit during or
    // right after saving is never misclassified as a crash by Guardian or ProcessManager.
    if let Some(guardian) = app.try_state::<GuardianState>() {
        guardian.0.lock().await.mark_as_stopping(key).await;
    }
    state.process_manager.set_pending_stop_reason(key, StopReason::UserAction);

    let install_path_for_save = target(&state, id, ase).ok().map(|(p, _)| std::path::PathBuf::from(p));
    let shutdown_op_id = crate::services::lifecycle_coordinator::next_operation_id();
    crate::services::lifecycle_coordinator::log_event(
        "SERVER",
        "INFO",
        Some(key),
        &[
            ("op_id", &shutdown_op_id.to_string()),
            ("operation", "shutdown"),
            ("state", "requested"),
        ],
    );

    log::info!("[Stop] Saving world for server {key}");
    match save_before_exit_with_evidence(
        &mut client,
        install_path_for_save.as_deref(),
        key,
        "graceful_shutdown",
    )
    .await
    {
        Ok(crate::services::lifecycle_coordinator::SaveEvidenceOutcome::Completed { .. }) => {}
        Ok(crate::services::lifecycle_coordinator::SaveEvidenceOutcome::CompletionUnknown { reason }) => {
            // Do not fabricate confirmed save success; log uncertainty accurately.
            // DoExit itself also triggers ARK's internal save-on-exit flush, so keep going
            // without silently force-killing.
            log::warn!(
                "[Stop] SaveWorld evidence unknown for server {key}: {reason}. Proceeding with graceful DoExit (never force-killing)."
            );
        }
        Ok(crate::services::lifecycle_coordinator::SaveEvidenceOutcome::TimedOut { reason, .. }) => {
            if matches!(running(app, id, ase).await, Ok(true)) {
                if let Some(guardian) = app.try_state::<GuardianState>() {
                    guardian.0.lock().await.clear_stopping(key).await;
                }
                state.process_manager.clear_pending_stop_reason(key);
            }
            return Err(format!(
                "SaveWorld did not stabilize for server #{id}. {reason}. No exit command was sent to protect world progress."
            ));
        }
        Err(e) => {
            // Only clear stop marks if the server is confirmed still running.
            if matches!(running(app, id, ase).await, Ok(true)) {
                if let Some(guardian) = app.try_state::<GuardianState>() {
                    guardian.0.lock().await.clear_stopping(key).await;
                }
                state.process_manager.clear_pending_stop_reason(key);
            }
            return Err(format!(
                "SaveWorld failed for server #{id}. {e}. No exit command was sent."
            ));
        }
    }
    let current = find_matching_server_pids(app, id, ase).await?;
    if !current.running() {
        if let Some(guardian) = app.try_state::<GuardianState>() {
            guardian.0.lock().await.unregister_server(key).await;
        }
        return Ok(true);
    }
    if !current.members.iter().any(|pid| processes.members.contains(pid)) {
        if let Some(guardian) = app.try_state::<GuardianState>() {
            guardian.0.lock().await.clear_stopping(key).await;
        }
        state.process_manager.clear_pending_stop_reason(key);
        return Err(format!("The running process for server #{id} changed during SaveWorld. Check its status and retry."));
    }

    log::info!("[Stop] Sending DoExit once to server {key}");
    let result = send_exit_and_verify(&mut client, id, EXIT_TIMEOUT, || running(app, id, ase)).await;
    match &result {
        Ok(()) => {
            crate::services::lifecycle_coordinator::log_event(
                "SERVER",
                "INFO",
                Some(key),
                &[
                    ("op_id", &shutdown_op_id.to_string()),
                    ("operation", "shutdown"),
                    ("state", "completed"),
                    ("result", "ok"),
                ],
            );
            if let Some(guardian) = app.try_state::<GuardianState>() {
                // Keep stopping_servers sticky until the next fresh launch; just stop heartbeat tracking.
                guardian.0.lock().await.unregister_server(key).await;
            }
        }
        Err(err) => {
            crate::services::lifecycle_coordinator::log_event(
                "SERVER",
                "WARN",
                Some(key),
                &[
                    ("op_id", &shutdown_op_id.to_string()),
                    ("operation", "shutdown"),
                    ("state", "failed"),
                    ("reason", err),
                ],
            );
            // Only clear stop marks when the process is confirmed still alive.
            // If it already exited or is mid-teardown, keep the mark so it never triggers a false crash.
            if matches!(running(app, id, ase).await, Ok(true)) {
                if let Some(guardian) = app.try_state::<GuardianState>() {
                    guardian.0.lock().await.clear_stopping(key).await;
                }
                state.process_manager.clear_pending_stop_reason(key);
            }
        }
    }
    result.map(|()| true)
}

pub(crate) async fn require_stopped(app: &AppHandle, id: i64, ase: bool) -> Result<(),String> {
    let found = find_matching_server_pids(app, id, ase).await?;
    if found.running() {
        return Err(format!("Server #{id} is already running. Confirm shutdown and retry."));
    }
    if !found.unverified_pids.is_empty() {
        let pids = found
            .unverified_pids
            .iter()
            .map(u32::to_string)
            .collect::<Vec<_>>()
            .join(", ");
        return Err(format!(
            "Cannot confirm server #{id} is stopped because process inspection was denied (PID {pids}). Run ARK Server Manager as Administrator and retry."
        ));
    }
    Ok(())
}

fn check_binary(path: &Path) -> Result<(),String> {
    use std::fs::OpenOptions;
    #[cfg(windows)]
    use std::os::windows::fs::OpenOptionsExt;
    let mut open = OpenOptions::new();
    open.read(true).write(true);
    #[cfg(windows)]
    open.share_mode(0);
    match open.open(path) {
        Ok(_) => Ok(()),
        // A missing executable requires repair and cannot be locked.
        Err(e) if e.kind()==std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Cannot open {} exclusively: {e}. Close the server and retry.", path.display())),
    }
}

fn check_files(root:&Path, engine:&str) -> Result<(),String> {
    let bin = root.join("ShooterGame/Binaries/Win64");
    let files = if engine.eq_ignore_ascii_case("ASE") {
        ["ShooterGameServer.exe", "ServerApiLoader.exe"]
    } else {
        ["ArkAscendedServer.exe", "AsaApiLoader.exe"]
    };
    for name in files { check_binary(&bin.join(name))?; }
    Ok(())
}

pub(crate) fn set_status(app: &AppHandle, id: i64, ase: bool, status: &str) -> Result<(),String> {
    let state = app.state::<AppState>();
    {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        let table = if ase { "ase_servers" } else { "servers" };
        let sql = format!("UPDATE {table} SET status=?1, process_id=CASE WHEN ?1='stopped' THEN NULL ELSE process_id END WHERE id=?2");
        if conn.execute(&sql, rusqlite::params![status,id]).map_err(|e| e.to_string())? != 1 {
            return Err(format!("Server #{id} disappeared during maintenance."));
        }
    }
    let _ = app.emit("server-status-change", serde_json::json!({
        "server_id": id, "is_ase": ase, "server_type": if ase { "ASE" } else { "ASA" }, "status": status
    }));
    Ok(())
}

pub(crate) async fn reconcile(app:&AppHandle, id:i64, ase:bool) -> Result<(),String> {
    let observed = running(app,id,ase).await;
    let status = match observed {
        Ok(false) => "stopped",
        Ok(true) => "running",
        Err(_) => "unknown",
    };
    set_status(app,id,ase,status)?;
    observed.map(|_| ())
}

pub(crate) fn alert(app:&AppHandle, id:i64, ase:bool, title:&str, cause:&str) {
    use crate::services::notifications::{NotificationDispatch, NotificationService};
    let source = if ase { "ASE" } else { "ASA" };
    let message = format!("{source} server #{id}: {cause}. Resolve the error and retry.");
    log::error!("{title} — {message}");
    let _ = app.emit("server_log", serde_json::json!({"server_id":id, "is_ase":ase,"line":&message,"is_stderr":true}));
    NotificationService::dispatch(app, NotificationDispatch {
        title, message:&message, source, category:"server", severity:"error", server_id:Some(id),
        server_name: None, action_route:Some(if ase { "/ase/servers" } else { "/servers" }.to_owned()),
        force_os_notification:false
    });
}

async fn after_backup<T>(
    coverage: Result<String,String>,
    launch: impl FnOnce(String) -> T,
) -> Result<T::Output,String> where T: std::future::Future {
    let message=coverage.map_err(|e| format!("Pre-update backup failed: {e}. Retry after correcting the backup destination"))?;
    Ok(launch(message).await)
}

// The caller owns the profile guard from before lookup through DB reconciliation.
pub(crate) async fn patch<T>(
    app: &AppHandle, id: i64, ase: bool, root: &str, engine: &str,
    install: impl std::future::Future<Output=Result<T,String>>,
) -> Result<T,String> {
    use crate::services::server_installer::{emit_install_step,run_install_job};
    run_install_job(app,root,None,async {
        let result = async {
            let state = app.state::<AppState>();
            if running(app,id,ase).await? {
                emit_install_step(app,root,"stopping",0.0,"Waiting for SaveWorld and server shutdown...",Some("info"));
                if ase {
                    crate::ase::services::launcher::AseLauncher::stop_server(id,&state).await?;
                } else {
                    super::stop_server(state.clone(),id).await?;
                }
            }
            require_stopped(app,id,ase).await?;
            set_status(app,id,ase,"updating")?;
            emit_install_step(app,root,"backing_up",0.0,"Checking backup policy and coverage...",Some("info"));
            after_backup(crate::commands::backup::require_update_backup(app,id,ase).await, |coverage| async move {
                emit_install_step(app,root,"preparing",0.0,&coverage,Some("info"));
                if target(&state,id,ase)?.0 != root {
                    return Err(format!("Server #{id} install path changed. Retry."));
                }
                require_stopped(app,id,ase).await?;
                let mut attempts = 0;
                while let Err(e) = check_files(Path::new(root),engine) {
                    if attempts >= 10 {return Err(e);}
                    attempts+=1;
                    tokio::time::sleep(Duration::from_millis(500)).await;
                }
                install.await
            }).await?
        }.await;
        let status = reconcile(app,id,ase).await;
        let outcome = match (result,status) {
            (Err(error),Err(status_error)) => Err(format!("{error}. Status check failed: {status_error}")),
            (Err(error),_)|(_,Err(error)) => Err(error),
            (Ok(value),_) => Ok(value)
        };
        if let Err(e)=&outcome { alert(app,id,ase,"Maintenance failed",e); }
        outcome
    }).await
}

#[cfg(test)]
mod shutdown_tests;

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn disk_full_blocks_steamcmd() {
        let launches=std::cell::Cell::new(0);
        let res=after_backup(Err("disk full".to_owned()), |_| async { launches.set(launches.get()+1) }).await;
        assert!(res.unwrap_err().contains("disk full"));
        assert_eq!(launches.get(),0);
    }

    #[test]
    fn maintenance_guard_excludes_duplicate_start_and_releases_both_engines() {
        let id=9_810_043;
        let a=reserve(id,false).unwrap();
        let b=reserve(id,true).unwrap();
        assert!(reserve(id,false).is_err());
        assert!(reserve(id,true).is_err());
        drop((a,b));
        assert!(reserve(id,false).is_ok() && reserve(id,true).is_ok());
    }

    #[cfg(windows)]
    #[test]
    fn locked_executable_blocks_patch_without_changing_contents() {
        use std::os::windows::fs::OpenOptionsExt;
        let exe=std::env::temp_dir().join(format!("asm-lock-{}.test",std::process::id()));
        let mut f=std::fs::OpenOptions::new().write(true).create_new(true).share_mode(0).open(&exe).unwrap();
        std::io::Write::write_all(&mut f,b"fixture").unwrap();
        assert!(check_binary(&exe).is_err());
        drop(f);
        assert!(check_binary(&exe).is_ok());
        assert_eq!(std::fs::read(&exe).unwrap(),b"fixture");
        std::fs::remove_file(exe).unwrap();
    }

    #[test]
    fn api_loader_and_child_server_count_as_one_instance() {
        let mut all_parents = std::collections::HashMap::new();
        all_parents.insert(100, Some(10)); // AsaApiLoader.exe <- manager
        all_parents.insert(150, Some(100)); // optional wrapper <- loader
        all_parents.insert(200, Some(150)); // ArkAscendedServer.exe <- wrapper
        let mut matched = std::collections::HashMap::new();
        matched.insert(100, Some(10));
        matched.insert(200, Some(150));
        assert_eq!(count_distinct_process_roots(&matched, &all_parents), vec![100]);

        // Direct stub + child server (no wrapper)
        let mut direct = std::collections::HashMap::new();
        direct.insert(100, Some(10));
        direct.insert(200, Some(100));
        assert_eq!(count_distinct_process_roots(&direct, &direct), vec![100]);

        // Genuine duplicate independent launch in same folder still flagged
        let mut dup = std::collections::HashMap::new();
        dup.insert(100, Some(10));
        dup.insert(300, Some(20));
        assert_eq!(count_distinct_process_roots(&dup, &dup), vec![100, 300]);
    }

    #[test]
    fn force_shutdown_blocks_during_active_update_or_restore() {
        assert!(can_force_shutdown(5, true, false).unwrap_err().contains("backup restore"));
        assert!(can_force_shutdown(5, false, true).unwrap_err().contains("update or repair"));
        assert!(can_force_shutdown(5, false, false).is_ok());
    }

    #[test]
    fn active_server_updates_check_is_engine_scoped() {
        let mut updates = std::collections::HashSet::new();
        updates.insert(1); // ASA #1 updating
        assert!(is_server_updating_key(&updates, 1, false));
        assert!(!is_server_updating_key(&updates, 1, true));
        updates.insert(-1); // ASE #1 updating
        assert!(is_server_updating_key(&updates, 1, true));
    }

    #[test]
    fn unreadable_sibling_process_does_not_block_verified_owner_match() {
        let mut all_parents = std::collections::HashMap::new();
        all_parents.insert(100, Some(10));
        let mut matched = std::collections::HashMap::new();
        matched.insert(100, Some(10));
        let mut matched_names = std::collections::HashMap::new();
        matched_names.insert(100, "ArkAscendedServer.exe".to_owned());

        let found = evaluate_process_scan(
            1,
            "ASA",
            true,
            Some(100),
            matched.clone(),
            &matched_names,
            &all_parents,
            vec![999], // unrelated unreadable process
        )
        .unwrap();
        assert_eq!(found.roots, vec![100]);
        assert_eq!(found.unverified_pids, vec![999]);

        // Unreadable stored PID for THIS server yields an actionable permission message.
        let err = evaluate_process_scan(
            1,
            "ASA",
            true,
            Some(999),
            matched,
            &matched_names,
            &all_parents,
            vec![999],
        );
        let msg = match err {
            Ok(_) => panic!("expected permission error for unreadable stored PID"),
            Err(m) => m,
        };
        assert!(msg.contains("Administrator"), "unexpected message: {msg}");
    }
}
