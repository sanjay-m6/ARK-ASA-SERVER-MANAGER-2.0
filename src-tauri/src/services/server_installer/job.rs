use super::{normalize_install_path_for_display, InstallProgress, ServerInstaller};
use crate::services::config_generator::{ConfigGenerator, ServerConfig};
use crate::services::steamcmd::resource_key;
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::{atomic::{AtomicU64, Ordering}, LazyLock, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::sync::watch;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct CancelRequest {
    pub delete_files: bool,
    pub clear_cache: bool,
}

// A job spans preflight, all attempts, and the caller's database/config commit.
// Pipe readers only send bytes to the owner. They never emit events independently.
struct Job {
    id: String,
    next: AtomicU64,
    cancel_rx: watch::Receiver<Option<CancelRequest>>,
}
tokio::task_local! { static JOB: Job; }

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Stamp {
    job_id: String,
    sequence: u64,
}

pub(super) fn stamp() -> Option<Stamp> {
    JOB.try_with(|j| Stamp {
        job_id: j.id.clone(),
        sequence: j.next.fetch_add(1, Ordering::Relaxed),
    }).ok()
}

pub(super) fn cancel_receiver() -> Result<watch::Receiver<Option<CancelRequest>>, String> {
    JOB.try_with(|j| j.cancel_rx.clone())
        .map_err(|_| "Missing installation job owner".into())
}

pub(crate) fn cancel_request() -> Option<CancelRequest> {
    JOB.try_with(|j| *j.cancel_rx.borrow()).ok().flatten()
}

pub(super) async fn wait_for_cancel(
    cancel: &mut watch::Receiver<Option<CancelRequest>>,
) -> CancelRequest {
    loop {
        if let Some(req) = *cancel.borrow_and_update() {
            return req;
        }
        if cancel.changed().await.is_err() {
            std::future::pending::<()>().await;
        }
    }
}

struct CancellableEntry {
    cancel_tx: watch::Sender<Option<CancelRequest>>,
    done_rx: watch::Receiver<bool>,
}

static CANCELLABLE: LazyLock<Mutex<HashMap<String, CancellableEntry>>> =
    LazyLock::new(Default::default);

struct JobRegistration {
    id: String,
    done_tx: watch::Sender<bool>,
}

impl JobRegistration {
    fn register(id: &str) -> Result<(Self, watch::Receiver<Option<CancelRequest>>), String> {
        let (cancel_tx, cancel_rx) = watch::channel(None);
        let (done_tx, done_rx) = watch::channel(false);
        let mut jobs = CANCELLABLE.lock().map_err(|e| e.to_string())?;
        if jobs.contains_key(id) {
            return Err("This installation job is already active.".into());
        }
        jobs.insert(
            id.to_string(),
            CancellableEntry { cancel_tx, done_rx },
        );
        Ok((
            Self {
                id: id.to_string(),
                done_tx,
            },
            cancel_rx,
        ))
    }
}

impl Drop for JobRegistration {
    fn drop(&mut self) {
        let _ = self.done_tx.send(true);
        if let Ok(mut jobs) = CANCELLABLE.lock() {
            jobs.remove(&self.id);
        }
    }
}

#[cfg(test)]
pub(crate) fn cancel_install_job(id: &str) -> Result<(), String> {
    cancel_install_job_with_options(id, false, false).map(|_| ())
}

fn cancel_install_job_with_options(
    id: &str,
    delete_files: bool,
    clear_cache: bool,
) -> Result<watch::Receiver<bool>, String> {
    let jobs = CANCELLABLE.lock().map_err(|e| e.to_string())?;
    let entry = jobs
        .get(id)
        .ok_or("Job is no longer downloading or queued.")?;
    let done_rx = entry.done_rx.clone();
    entry
        .cancel_tx
        .send(Some(CancelRequest {
            delete_files,
            clear_cache,
        }))
        .map_err(|_| "Installation has already stopped.".to_string())?;
    Ok(done_rx)
}

pub(crate) async fn cancel_install_job_and_wait(
    id: &str,
    delete_files: bool,
    clear_cache: bool,
) -> Result<(), String> {
    let mut done_rx = cancel_install_job_with_options(id, delete_files, clear_cache)?;
    let wait_res = tokio::time::timeout(Duration::from_secs(30), async {
        while !*done_rx.borrow_and_update() {
            if done_rx.changed().await.is_err() {
                break;
            }
        }
    })
    .await;
    if wait_res.is_err() {
        return Err(
            "Cancellation signal was sent, but SteamCMD has not exited yet. Please wait a moment and check active processes."
                .into(),
        );
    }
    Ok(())
}

async fn with_job<T>(
    id: String,
    work: impl std::future::Future<Output = Result<T, String>>,
    terminal: impl FnOnce(&Result<T, String>, bool),
) -> Result<T, String> {
    let (_reg, cancel_rx) = JobRegistration::register(&id)?;
    JOB.scope(
        Job {
            id,
            next: AtomicU64::new(1),
            cancel_rx,
        },
        async {
            let result = work.await;
            let was_cancelled = cancel_request().is_some();
            terminal(&result, was_cancelled);
            result
        },
    )
    .await
}

pub(crate) async fn run_install_job<T>(
    app: &AppHandle,
    path: &str,
    requested_id: Option<String>,
    work: impl std::future::Future<Output = Result<T, String>>,
) -> Result<T, String> {
    let id = requested_id.unwrap_or_else(|| format!("{:032x}", rand::random::<u128>()));
    if id.len() < 16 || id.len() > 64 || !id.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-') {
        return Err("Invalid installation job ID.".into());
    }
    let installer = ServerInstaller::new(app.clone(), path.to_string());
    with_job(
        id,
        async {
            installer.emit_progress("preparing", None, "Preparing server files...");
            work.await
        },
        |result, was_cancelled| {
            let (stage, message) = match result {
                Ok(_) => ("complete", "Server files ready.".to_string()),
                Err(reason) if was_cancelled => ("cancelled", reason.clone()),
                Err(reason) => ("error", reason.clone()),
            };
            let _ = app.emit(
                "install-progress",
                InstallProgress {
                    stamp: stamp(),
                    install_path: installer.install_path.clone(),
                    stage: stage.to_string(),
                    progress: result.is_ok().then_some(100.0),
                    message,
                    is_complete: result.is_ok(),
                    is_error: result.is_err(),
                },
            );
        },
    )
    .await
}

/// IPC accepts the final profile directory, never an implicit second profile name.
pub(crate) fn profile_root(raw: &str) -> Result<PathBuf, String> {
    let path = crate::platform::Platform::expand_tilde(&normalize_install_path_for_display(raw));
    if !path.is_absolute() || path.components().any(|c| c == Component::ParentDir) {
        return Err("Choose an absolute server folder without parent directory segments.".into());
    }
    let mut path: PathBuf = path.components().collect();
    if path.file_name().is_some_and(|s| s.eq_ignore_ascii_case("ShooterGame")) {
        path.pop();
    }
    Ok(path)
}

pub(super) const PROTECTED_USER_PATHS: [&str; 5] = [
    "ShooterGame/Saved",
    "ShooterGame/Content/Mods",
    "ShooterGame/Binaries/Win64/AsaApi",
    "ShooterGame/Binaries/Win64/ArkApi",
    "ShooterGame/Binaries/Win64/version.dll",
];

pub(crate) fn check_new_profile(conn: &rusqlite::Connection, path: &Path) -> Result<(), String> {
    let target = resource_key(path);
    let mut query = conn.prepare("SELECT install_path FROM servers UNION ALL SELECT install_path FROM ase_servers")
        .map_err(|e| e.to_string())?;
    let rows = query.query_map([], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
    for row in rows {
        let existing = row.map_err(|e| e.to_string())?;
        if profile_root(&existing).is_ok_and(|p| resource_key(&p) == target) {
            return Err("This folder already belongs to a server. Use its Update or Repair action.".into());
        }
    }
    // A previous interrupted download can resume. Existing user content must be
    // imported and protected by the update policy before validation.
    for sub in PROTECTED_USER_PATHS {
        if path.join(sub).try_exists().map_err(|e| e.to_string())? {
            return Err("This folder contains an existing server. Import it before updating.".into());
        }
    }
    Ok(())
}

/// Prepare the initial INIs outside the live tree. Never merge into an existing
/// profile, and roll back the new SQL row if generation or publication fails.
pub(crate) fn register_profile<T>(
    conn: &rusqlite::Connection,
    path: &Path,
    server_type: &str,
    insert: impl FnOnce(&rusqlite::Connection) -> Result<(T, ServerConfig), String>,
) -> Result<T, String> {
    let transaction = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    check_new_profile(&transaction, path)?;
    let (result, config) = insert(&transaction)?;
    let stage = path.join(format!(".asm-config-{:032x}", rand::random::<u128>()));
    std::fs::create_dir(&stage).map_err(|e| format!("Cannot stage configuration: {e}"))?;
    let saved = path.join("ShooterGame/Saved");
    let outcome = (|| {
        ConfigGenerator::write_configs(&stage, &config, false, server_type)
            .map_err(|e| format!("Cannot create configuration: {e}"))?;
        let staged = stage.join("ShooterGame/Saved");
        std::fs::rename(&staged, &saved).map_err(|e| format!("Cannot publish configuration: {e}"))?;
        if let Err(err) = transaction.commit() {
            std::fs::rename(&saved, &staged)
                .map_err(|e| format!("Database commit failed ({err}). Configuration retained at {} ({e}). Import the folder to recover.", saved.display()))?;
            return Err(format!("Database commit failed: {err}"));
        }
        Ok(result)
    })();
    if let Err(err) = std::fs::remove_dir_all(&stage) {
        log::warn!("Could not clean installation configuration staging directory: {err}");
    }
    outcome
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn config_and_database_failures_emit_one_failure_and_no_profile() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE servers(install_path TEXT); CREATE TABLE ase_servers(install_path TEXT);").unwrap();
        let path = std::env::temp_dir().join(format!("asm-config-{}", rand::random::<u64>()));
        std::fs::create_dir(&path).unwrap();
        for kind in ["ASA", "ASE"] {
            for database_error in [true, false] {
                let mut terminal = Vec::new();
                let result = with_job("test".into(), async {
                    register_profile(&db, &path, kind, |tx| {
                        let sql = if database_error { "INSERT INTO missing VALUES(?1)" } else { "INSERT INTO servers VALUES(?1)" };
                        tx.execute(sql, [path.to_string_lossy()]).map_err(|e| e.to_string())?;
                        Ok(((), ServerConfig::default()))
                    })
                }, |r, _| terminal.push(r.is_ok())).await;
                assert!(result.is_err()); // Missing ShooterGame prevents publication.
                assert_eq!(terminal, [false]);
                assert_eq!(db.query_row("SELECT COUNT(*) FROM servers", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
                assert_eq!(std::fs::read_dir(&path).unwrap().count(), 0);
            }
        }
        std::fs::remove_dir(path).unwrap();
    }

    #[tokio::test]
    async fn cancellation_is_scoped_and_closed_jobs_cannot_be_cancelled() {
        with_job("first".into(), async {
            let first = cancel_receiver()?;
            with_job("second".into(), async {
                let second = cancel_receiver()?;
                cancel_install_job("first")?;
                assert!(first.borrow().is_some());
                assert!(second.borrow().is_none());
                Ok(())
            }, |_, _| {}).await?;
            assert!(cancel_install_job("second").is_err());
            Ok(())
        }, |_, _| {}).await.unwrap();
    }

    #[tokio::test]
    async fn cancel_and_wait_propagates_options_and_waits_for_job_exit() {
        let (started_tx, started_rx) = tokio::sync::oneshot::channel();
        let (done_flag_tx, done_flag_rx) = tokio::sync::oneshot::channel();
        let job_task = tokio::spawn(async move {
            with_job("wait-cancel-job-01".into(), async {
                let mut rx = cancel_receiver()?;
                let _ = started_tx.send(());
                let req = wait_for_cancel(&mut rx).await;
                tokio::time::sleep(Duration::from_millis(25)).await;
                let _ = done_flag_tx.send(req);
                Err::<(), String>("cancelled".into())
            }, |_, was_cancelled| assert!(was_cancelled)).await
        });
        started_rx.await.unwrap();
        cancel_install_job_and_wait("wait-cancel-job-01", true, true).await.unwrap();
        let req = done_flag_rx.await.unwrap();
        assert!(req.delete_files);
        assert!(req.clear_cache);
        assert!(job_task.await.unwrap().is_err());
        assert!(cancel_install_job_and_wait("wait-cancel-job-01", false, false).await.is_err());
    }

    #[test]
    fn shooter_game_and_custom_roots_resolve_once() {
        let base = std::env::temp_dir().join("É server folder");
        let root = profile_root(&base.to_string_lossy()).unwrap();
        assert_eq!(profile_root(&base.join("shooterGAME").to_string_lossy()).unwrap(), root);
        assert_eq!(profile_root(&root.to_string_lossy()).unwrap(), root);
        #[cfg(windows)] {
            assert_eq!(profile_root(r"D:\").unwrap(), PathBuf::from(r"D:\"));
            assert_eq!(profile_root(r"\\server\share\My Server\ShooterGame").unwrap(), PathBuf::from(r"\\server\share\My Server"));
        }
    }
}
