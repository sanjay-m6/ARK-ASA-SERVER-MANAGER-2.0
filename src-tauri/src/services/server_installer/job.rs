use super::{normalize_install_path_for_display, InstallProgress, ServerInstaller};
use crate::services::config_generator::{ConfigGenerator, ServerConfig};
use crate::services::steamcmd::resource_key;
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::{atomic::{AtomicU64, Ordering}, LazyLock, Mutex};
use tauri::{AppHandle, Emitter};
use tokio::sync::watch;

// A job spans preflight, all attempts, and the caller's database/config commit.
// Pipe readers only send bytes to the owner. They never emit events independently.
struct Job {
    id: String,
    next: AtomicU64,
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

static CANCELLABLE: LazyLock<Mutex<HashMap<String, watch::Sender<bool>>>> =
    LazyLock::new(Default::default);

pub(super) struct Cancellation {
    id: String,
    pub signal: watch::Receiver<bool>,
}

impl Cancellation {
    pub fn register() -> Result<Self, String> {
        let id = JOB.try_with(|j| j.id.clone()).map_err(|_| "Missing installation job owner")?;
        let (tx, signal) = watch::channel(false);
        let mut jobs = CANCELLABLE.lock().map_err(|e| e.to_string())?;
        if jobs.contains_key(&id) {
            return Err("This installation job is already active.".into());
        }
        jobs.insert(id.clone(), tx);
        Ok(Self { id, signal })
    }
}
impl Drop for Cancellation {
    fn drop(&mut self) {
        if let Ok(mut jobs) = CANCELLABLE.lock() {
            jobs.remove(&self.id);
        }
    }
}

pub(crate) fn cancel_install_job(id: &str) -> Result<(), String> {
    CANCELLABLE.lock().map_err(|e| e.to_string())?.get(id)
        .ok_or("Job is no longer downloading or queued.")?
        .send(true).map_err(|_| "Installation has already stopped.".to_string())
}

async fn with_job<T>(
    id: String,
    work: impl std::future::Future<Output = Result<T, String>>,
    terminal: impl FnOnce(&Result<T, String>),
) -> Result<T, String> {
    JOB.scope(Job { id, next: AtomicU64::new(1) }, async {
        let result = work.await;
        terminal(&result);
        result
    }).await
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
    with_job(id, async {
        installer.emit_progress("preparing", None, "Preparing server files...");
        work.await
    }, |result| {
        let (stage, message) = match result {
            Ok(_) => ("complete", "Server files ready.".to_string()),
            Err(reason) => ("error", reason.clone()),
        };
        let _ = app.emit("install-progress", InstallProgress {
            stamp: stamp(),
            install_path: installer.install_path.clone(),
            stage: stage.to_string(),
            progress: result.is_ok().then_some(100.0),
            message,
            is_complete: result.is_ok(),
            is_error: result.is_err(),
        });
    }).await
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
    for sub in ["ShooterGame/Saved", "ShooterGame/Content/Mods", "ShooterGame/Binaries/Win64/AsaApi",
                "ShooterGame/Binaries/Win64/ArkApi", "ShooterGame/Binaries/Win64/version.dll"] {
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
                }, |r| terminal.push(r.is_ok())).await;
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
            let first = Cancellation::register()?;
            with_job("second".into(), async {
                let second = Cancellation::register()?;
                cancel_install_job("first")?;
                assert!(*first.signal.borrow());
                assert!(!*second.signal.borrow());
                Ok(())
            }, |_| {}).await?;
            assert!(cancel_install_job("second").is_err());
            Ok(())
        }, |_| {}).await.unwrap();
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
