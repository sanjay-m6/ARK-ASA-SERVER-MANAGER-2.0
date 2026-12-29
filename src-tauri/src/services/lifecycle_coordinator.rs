//! Per-server lifecycle coordination, world-save evidence tracking, process identity
//! probing, and redacted structured diagnostics.
//!
//! All state is keyed by signed engine server ID (`+id` for ASA, `-id` for ASE) so
//! ASA and ASE profiles with identical numeric database IDs never collide.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum OperationKind {
    Starting,
    Stopping,
    Restarting,
    Saving,
    BackingUp,
    Restoring,
    Updating,
    Wiping,
    GuardianRecovery,
}

impl OperationKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Starting => "starting",
            Self::Stopping => "stopping",
            Self::Restarting => "restarting",
            Self::Saving => "saving",
            Self::BackingUp => "backing_up",
            Self::Restoring => "restoring",
            Self::Updating => "updating",
            Self::Wiping => "wiping",
            Self::GuardianRecovery => "guardian_recovery",
        }
    }

    /// Returns true if an active operation of this kind must suppress Guardian crash recovery.
    pub fn blocks_guardian_recovery(self) -> bool {
        true
    }

    /// Evaluates whether `incoming` conflicts with an already-active `existing` operation
    /// on the same server profile.
    pub fn conflicts_with(self, existing: Self) -> bool {
        // Any two lifecycle/data operations on the same server conflict except read-only
        // monitoring (which never acquires an OperationGuard).
        let _ = (self, existing);
        true
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ActiveOperationInfo {
    pub kind: OperationKind,
    pub source: String,
    pub operation_id: u64,
    pub started_at: Instant,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OperationConflict {
    pub server_key: i64,
    pub requested: OperationKind,
    pub active: OperationKind,
    pub active_source: String,
    pub message: String,
}

impl std::fmt::Display for OperationConflict {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl From<OperationConflict> for String {
    fn from(value: OperationConflict) -> Self {
        value.message
    }
}

static NEXT_OP_ID: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
static ACTIVE_OPERATIONS: LazyLock<Mutex<HashMap<i64, ActiveOperationInfo>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

pub fn next_operation_id() -> u64 {
    NEXT_OP_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
}

/// Signed engine key helper: ASA uses `+id`, ASE uses `-id`.
pub fn server_key(id: i64, is_ase: bool) -> i64 {
    if is_ase {
        -id.abs()
    } else {
        id.abs()
    }
}

/// RAII guard for a per-server lifecycle operation. Automatically releases the slot
/// on normal exit, error return, timeout, panic, or Tokio task cancellation.
pub struct OperationGuard {
    key: i64,
    operation_id: u64,
    kind: OperationKind,
    source: String,
}

impl OperationGuard {
    pub fn try_acquire(
        key: i64,
        kind: OperationKind,
        source: impl Into<String>,
    ) -> Result<Self, OperationConflict> {
        let source = source.into();
        let mut map = ACTIVE_OPERATIONS.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(existing) = map.get(&key) {
            if kind.conflicts_with(existing.kind) {
                let engine = if key < 0 { "ASE" } else { "ASA" };
                let message = format!(
                    "{} server #{} is busy ({} initiated by {}). Cannot start {}.",
                    engine,
                    key.abs(),
                    existing.kind.as_str(),
                    existing.source,
                    kind.as_str()
                );
                log_event(
                    "LIFECYCLE",
                    "WARN",
                    Some(key),
                    &[
                        ("operation", "conflict"),
                        ("requested", kind.as_str()),
                        ("active", existing.kind.as_str()),
                        ("active_source", existing.source.as_str()),
                        ("source", source.as_str()),
                    ],
                );
                return Err(OperationConflict {
                    server_key: key,
                    requested: kind,
                    active: existing.kind,
                    active_source: existing.source.clone(),
                    message,
                });
            }
        }
        let operation_id = next_operation_id();
        map.insert(
            key,
            ActiveOperationInfo {
                kind,
                source: source.clone(),
                operation_id,
                started_at: Instant::now(),
            },
        );
        Ok(Self {
            key,
            operation_id,
            kind,
            source,
        })
    }

    pub fn operation_id(&self) -> u64 {
        self.operation_id
    }

    pub fn kind(&self) -> OperationKind {
        self.kind
    }

    /// Atomically transitions the held guard to a subsequent phase (e.g. `Stopping` -> `BackingUp`
    /// -> `Starting` inside a coordinated restart) with zero lock gap.
    pub fn set_phase(&mut self, next: OperationKind) {
        let prev = self.kind;
        self.kind = next;
        let mut map = ACTIVE_OPERATIONS.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(entry) = map.get_mut(&self.key) {
            if entry.operation_id == self.operation_id {
                entry.kind = next;
            }
        }
        log_event(
            "LIFECYCLE",
            "INFO",
            Some(self.key),
            &[
                ("op_id", &self.operation_id.to_string()),
                ("prev_state", prev.as_str()),
                ("new_state", next.as_str()),
                ("source", self.source.as_str()),
            ],
        );
    }
}

impl Drop for OperationGuard {
    fn drop(&mut self) {
        let mut map = ACTIVE_OPERATIONS.lock().unwrap_or_else(|e| e.into_inner());
        if map
            .get(&self.key)
            .is_some_and(|e| e.operation_id == self.operation_id)
        {
            map.remove(&self.key);
        }
    }
}

/// Returns the active lifecycle operation kind for `key`, if any.
pub fn active_operation(key: i64) -> Option<OperationKind> {
    ACTIVE_OPERATIONS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(&key)
        .map(|entry| entry.kind)
}

/// Returns `(kind, source)` for diagnostics if an operation is currently active.
pub fn active_operation_detail(key: i64) -> Option<(OperationKind, String)> {
    ACTIVE_OPERATIONS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(&key)
        .map(|entry| (entry.kind, entry.source.clone()))
}

/// Returns true if Guardian crash recovery must stand down for `key`.
pub fn should_skip_guardian_recovery(key: i64) -> Option<String> {
    if let Some((kind, source)) = active_operation_detail(key) {
        if kind.blocks_guardian_recovery() {
            return Some(format!("active_operation={} source={}", kind.as_str(), source));
        }
    }
    None
}

// ---------------------------------------------------------------------------
// World Save State Coordinator & Evidence Collection
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SaveState {
    Idle,
    SaveRequested,
    SaveInProgress,
    SaveEvidenceObserved,
    SaveCompletionUnknown,
    SaveCompleted,
    SaveTimedOut,
    SaveFailed,
}

impl SaveState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::SaveRequested => "save_requested",
            Self::SaveInProgress => "save_in_progress",
            Self::SaveEvidenceObserved => "save_evidence_observed",
            Self::SaveCompletionUnknown => "save_completion_unknown",
            Self::SaveCompleted => "save_completed",
            Self::SaveTimedOut => "save_timed_out",
            Self::SaveFailed => "save_failed",
        }
    }
}

#[derive(Debug, Clone)]
pub struct SaveStatusRecord {
    pub state: SaveState,
    pub source: String,
    pub detail: String,
    pub updated_at: Instant,
}

static SAVE_STATES: LazyLock<Mutex<HashMap<i64, SaveStatusRecord>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
static ACTIVE_SAVES: LazyLock<Mutex<HashMap<i64, u64>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

pub fn get_save_state(key: i64) -> SaveState {
    SAVE_STATES
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(&key)
        .map(|r| r.state)
        .unwrap_or(SaveState::Idle)
}

pub fn set_save_state(key: i64, state: SaveState, source: &str, detail: &str) {
    let prev = {
        let mut map = SAVE_STATES.lock().unwrap_or_else(|e| e.into_inner());
        let prev = map.get(&key).map(|r| r.state).unwrap_or(SaveState::Idle);
        map.insert(
            key,
            SaveStatusRecord {
                state,
                source: source.to_string(),
                detail: redact_sensitive(detail),
                updated_at: Instant::now(),
            },
        );
        prev
    };
    log_event(
        "SERVER",
        match state {
            SaveState::SaveFailed | SaveState::SaveTimedOut => "WARN",
            SaveState::SaveCompletionUnknown => "WARN",
            _ => "INFO",
        },
        Some(key),
        &[
            ("operation", "save_world"),
            ("source", source),
            ("prev_state", prev.as_str()),
            ("new_state", state.as_str()),
            ("detail", detail),
        ],
    );
}

/// RAII token preventing overlapping `SaveWorld` RCON commands in a tight loop for the same server.
pub struct SaveFlightGuard {
    key: i64,
    token: u64,
}

impl SaveFlightGuard {
    /// Returns `Ok(guard)` if no `SaveWorld` is already in flight for `key`, or `Err` with context
    /// so duplicate callers coalesce/skip instead of spamming RCON `SaveWorld`.
    pub fn try_begin(key: i64, source: &str) -> Result<Self, String> {
        let mut active = ACTIVE_SAVES.lock().unwrap_or_else(|e| e.into_inner());
        if active.contains_key(&key) {
            log_event(
                "SERVER",
                "INFO",
                Some(key),
                &[
                    ("operation", "save_world"),
                    ("source", source),
                    ("result", "coalesced_duplicate"),
                ],
            );
            return Err("A SaveWorld operation is already in progress for this server.".to_string());
        }
        let token = next_operation_id();
        active.insert(key, token);
        drop(active);
        set_save_state(key, SaveState::SaveRequested, source, "save requested");
        Ok(Self { key, token })
    }
}

impl Drop for SaveFlightGuard {
    fn drop(&mut self) {
        let mut active = ACTIVE_SAVES.lock().unwrap_or_else(|e| e.into_inner());
        if active.get(&self.key).copied() == Some(self.token) {
            active.remove(&self.key);
        }
    }
}

/// Snapshot of world-save file metadata and `ShooterGame.log` byte length captured right
/// before issuing `SaveWorld`.
#[derive(Debug, Clone, Default)]
pub struct SaveBaseline {
    pub saved_arks_dir: Option<PathBuf>,
    pub log_file: Option<PathBuf>,
    pub file_stats: HashMap<PathBuf, (u64, Option<SystemTime>)>,
    pub log_len: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SaveEvidenceOutcome {
    /// Disk changes stabilized and/or explicit log completion evidence appeared.
    Completed {
        file_changed: bool,
        log_confirmed: bool,
        files_modified: usize,
    },
    /// RCON acknowledged `SaveWorld`, but neither disk changes nor log completion could be verified.
    CompletionUnknown { reason: String },
    /// Disk activity began or save remained unconfirmed past the observation deadline.
    TimedOut {
        file_changed: bool,
        reason: String,
    },
}

fn collect_save_file_stats(dir: &Path, out: &mut HashMap<PathBuf, (u64, Option<SystemTime>)>, depth: u8) {
    if depth > 3 || !dir.is_dir() {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.is_dir() {
            collect_save_file_stats(&path, out, depth + 1);
            continue;
        }
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .unwrap_or_default();
        if matches!(
            ext.as_str(),
            "ark" | "arkprofile" | "arktribe" | "sav" | "db" | "sqlite"
        ) || path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| {
                let l = n.to_ascii_lowercase();
                l.ends_with(".ark") || l.contains("newlaunchbackup")
            })
        {
            out.insert(path, (meta.len(), meta.modified().ok()));
        }
    }
}

pub fn capture_save_baseline(install_path: &Path) -> SaveBaseline {
    let saved_root = install_path.join("ShooterGame").join("Saved");
    let saved_arks_dir = {
        let asa = saved_root.join("SavedArks");
        if asa.is_dir() {
            Some(asa)
        } else {
            None
        }
    };
    let mut file_stats = HashMap::new();
    if let Some(ref dir) = saved_arks_dir {
        collect_save_file_stats(dir, &mut file_stats, 0);
    }
    let log_file = {
        let p = saved_root.join("Logs").join("ShooterGame.log");
        if p.is_file() {
            Some(p)
        } else {
            None
        }
    };
    let log_len = log_file
        .as_ref()
        .and_then(|p| std::fs::metadata(p).ok())
        .map(|m| m.len())
        .unwrap_or(0);

    SaveBaseline {
        saved_arks_dir,
        log_file,
        file_stats,
        log_len,
    }
}

fn check_log_for_save_completion(log_path: &Path, offset: u64) -> bool {
    use std::io::{Read, Seek, SeekFrom};
    let Ok(mut f) = std::fs::File::open(log_path) else {
        return false;
    };
    let Ok(len) = f.metadata().map(|m| m.len()) else {
        return false;
    };
    let start = if len >= offset { offset } else { 0 };
    if len == start {
        return false;
    }
    // Bound read size to trailing 256 KB so massive logs never stall or spike memory.
    let capped_start = if len - start > 262_144 {
        len - 262_144
    } else {
        start
    };
    if f.seek(SeekFrom::Start(capped_start)).is_err() {
        return false;
    }
    let mut buf = Vec::new();
    if f.read_to_end(&mut buf).is_err() {
        return false;
    }
    let text = String::from_utf8_lossy(&buf).to_ascii_lowercase();
    text.contains("world save complete")
        || text.contains("saving world complete")
        || text.contains("saveworld complete")
        || text.contains("world saved")
}

/// Evaluates a single snapshot comparison against `baseline`.
fn diff_save_stats(
    baseline: &HashMap<PathBuf, (u64, Option<SystemTime>)>,
    current: &HashMap<PathBuf, (u64, Option<SystemTime>)>,
) -> usize {
    let mut changed = 0usize;
    for (path, cur) in current {
        match baseline.get(path) {
            Some(prev) if prev == cur => {}
            _ => changed += 1,
        }
    }
    changed
}

/// Waits boundedly for observable save evidence (world-file delta + stabilization and/or log
/// completion line). Never treats RCON acknowledgement alone as guaranteed disk persistence,
/// and never holds database locks while polling.
pub async fn observe_save_evidence(
    baseline: &SaveBaseline,
    max_wait: Duration,
    poll_interval: Duration,
    required_stable_polls: u32,
) -> SaveEvidenceOutcome {
    if baseline.saved_arks_dir.is_none() && baseline.log_file.is_none() {
        return SaveEvidenceOutcome::CompletionUnknown {
            reason: "No SavedArks directory or ShooterGame.log was available to verify flush completion.".to_string(),
        };
    }

    let deadline = tokio::time::Instant::now() + max_wait;
    let mut last_snapshot: Option<HashMap<PathBuf, (u64, Option<SystemTime>)>> = None;
    let mut saw_file_change = false;
    let mut files_modified = 0usize;
    let mut log_confirmed = false;
    let mut stable_count = 0u32;

    loop {
        let b_dir = baseline.saved_arks_dir.clone();
        let b_stats = baseline.file_stats.clone();
        let b_log = baseline.log_file.clone();
        let b_log_len = baseline.log_len;

        let poll_res = tokio::task::spawn_blocking(move || {
            let mut cur_stats = HashMap::new();
            if let Some(ref dir) = b_dir {
                collect_save_file_stats(dir, &mut cur_stats, 0);
            }
            let mod_count = diff_save_stats(&b_stats, &cur_stats);
            let log_hit = b_log
                .as_ref()
                .is_some_and(|p| check_log_for_save_completion(p, b_log_len));
            (cur_stats, mod_count, log_hit)
        })
        .await;

        if let Ok((cur_stats, mod_count, log_hit)) = poll_res {
            if log_hit {
                log_confirmed = true;
            }
            if mod_count > 0 {
                saw_file_change = true;
                files_modified = files_modified.max(mod_count);
            }
            if saw_file_change || log_confirmed {
                let stabilized = match &last_snapshot {
                    Some(prev) => *prev == cur_stats,
                    None => false,
                };
                if stabilized {
                    stable_count += 1;
                } else {
                    stable_count = 0;
                }
                if stable_count >= required_stable_polls.max(1) {
                    return SaveEvidenceOutcome::Completed {
                        file_changed: saw_file_change,
                        log_confirmed,
                        files_modified,
                    };
                }
            }
            last_snapshot = Some(cur_stats);
        }

        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            if saw_file_change {
                return SaveEvidenceOutcome::TimedOut {
                    file_changed: true,
                    reason: format!(
                        "World file changes were observed ({} file(s)), but files did not stabilize within {}s.",
                        files_modified,
                        max_wait.as_secs()
                    ),
                };
            }
            return SaveEvidenceOutcome::CompletionUnknown {
                reason: format!(
                    "RCON SaveWorld was acknowledged, but no SavedArks modification or save completion log line was observed within {}s.",
                    max_wait.as_secs()
                ),
            };
        }

        tokio::time::sleep(remaining.min(poll_interval)).await;
    }
}

// ---------------------------------------------------------------------------
// Process Identity Validation & Query-Error Separation
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProcessProbeStatus {
    Running {
        pid: u32,
        start_time: Option<u64>,
    },
    ConfirmedExited,
    QueryUnavailable(String),
    IdentityMismatch {
        pid: u32,
        expected_start: u64,
        actual_start: u64,
    },
}

/// Validates process liveness and identity without treating transient query/permission errors
/// as confirmed process termination.
pub fn evaluate_pid_observation(
    pid: u32,
    observed_present: bool,
    observed_start_time: Option<u64>,
    observed_exe_ok: bool,
    observed_exe_matches: bool,
    expected_start_time: Option<u64>,
    query_error: Option<String>,
) -> ProcessProbeStatus {
    if let Some(err) = query_error {
        return ProcessProbeStatus::QueryUnavailable(err);
    }
    if !observed_present {
        return ProcessProbeStatus::ConfirmedExited;
    }
    if let (Some(expected), Some(actual)) = (expected_start_time, observed_start_time) {
        if expected != 0 && actual != 0 && expected != actual {
            return ProcessProbeStatus::IdentityMismatch {
                pid,
                expected_start: expected,
                actual_start: actual,
            };
        }
    }
    if !observed_exe_ok {
        return ProcessProbeStatus::QueryUnavailable(format!(
            "PID {pid} is present but executable metadata could not be inspected."
        ));
    }
    if !observed_exe_matches {
        return ProcessProbeStatus::IdentityMismatch {
            pid,
            expected_start: expected_start_time.unwrap_or(0),
            actual_start: observed_start_time.unwrap_or(0),
        };
    }
    ProcessProbeStatus::Running {
        pid,
        start_time: observed_start_time,
    }
}

/// Queries a single PID using a caller-owned `sysinfo::System` instance so monitors avoid
/// reallocating snapshots every tick and detect PID reuse via `start_time()`.
pub fn probe_pid_with_sysinfo(
    sys: &mut sysinfo::System,
    pid: u32,
    expected_start_time: Option<u64>,
    expected_exe_substrings: &[&str],
) -> ProcessProbeStatus {
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, UpdateKind};

    let target = Pid::from_u32(pid);
    sys.refresh_processes_specifics(
        ProcessesToUpdate::Some(&[target]),
        true,
        ProcessRefreshKind::new()
            .with_exe(UpdateKind::Always)
            .with_memory()
            .with_cpu(),
    );

    let Some(proc_info) = sys.process(target) else {
        return evaluate_pid_observation(
            pid,
            false,
            None,
            false,
            false,
            expected_start_time,
            None,
        );
    };

    let start_time = Some(proc_info.start_time());
    let name_lower = proc_info.name().to_string_lossy().to_ascii_lowercase();
    let exe_opt = proc_info.exe().map(|p| p.to_string_lossy().to_ascii_lowercase());
    let (exe_ok, exe_matches) = if expected_exe_substrings.is_empty() {
        (true, true)
    } else if let Some(ref exe) = exe_opt {
        (
            true,
            expected_exe_substrings
                .iter()
                .any(|sub| exe.contains(sub) || name_lower.contains(sub)),
        )
    } else if !name_lower.is_empty() {
        // On Windows an exiting or elevated process may yield name without full exe path.
        // Do not falsely treat it as exited or mismatched when exe() is temporarily unreadable.
        let name_hit = expected_exe_substrings
            .iter()
            .any(|sub| name_lower.contains(sub));
        (name_hit, name_hit)
    } else {
        (false, false)
    };

    evaluate_pid_observation(
        pid,
        true,
        start_time,
        exe_ok,
        exe_matches,
        expected_start_time,
        None,
    )
}

// ---------------------------------------------------------------------------
// Redacted Structured Diagnostics
// ---------------------------------------------------------------------------

pub fn redact_sensitive(raw: &str) -> String {
    let mut out = raw.to_string();
    let lower = out.to_ascii_lowercase();
    for secret_key in [
        "password=",
        "rconpassword=",
        "serveradminpassword=",
        "token=",
        "bot_token=",
        "authorization:",
        "webhook=",
        "smtp_password=",
        "secret=",
    ] {
        if lower.contains(secret_key) {
            return "[REDACTED: sensitive credential field omitted]".to_string();
        }
    }
    if out.len() > 320 {
        out.truncate(317);
        out.push_str("...");
    }
    out
}

pub fn log_event(category: &str, level: &str, server_key: Option<i64>, fields: &[(&str, &str)]) {
    let version = env!("CARGO_PKG_VERSION");
    let mut line = format!("[{category}][{level}] version={version}");
    if let Some(key) = server_key {
        let engine = if key < 0 { "ASE" } else { "ASA" };
        line.push_str(&format!(" server_id={} engine={engine}", key.abs()));
    }
    for (k, v) in fields {
        let safe_val = redact_sensitive(v).replace(['\r', '\n'], " ");
        line.push_str(&format!(" {k}={safe_val}"));
    }
    match level {
        "ERROR" => log::error!("{line}"),
        "WARN" => log::warn!("{line}"),
        _ => log::info!("{line}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn operation_guard_blocks_conflicts_isolates_engines_and_releases_on_drop() {
        let asa_key = server_key(910_001, false);
        let ase_key = server_key(910_001, true);

        let mut g_asa = OperationGuard::try_acquire(asa_key, OperationKind::Restarting, "manual")
            .expect("initial ASA acquire must succeed");
        // Duplicate restart on same ASA server must fail.
        let conflict = OperationGuard::try_acquire(asa_key, OperationKind::Restarting, "scheduled")
            .err()
            .expect("duplicate restart must conflict");
        assert_eq!(conflict.active, OperationKind::Restarting);
        // Guardian recovery and shutdown must also be blocked on ASA server.
        assert!(OperationGuard::try_acquire(asa_key, OperationKind::GuardianRecovery, "guardian").is_err());
        assert!(OperationGuard::try_acquire(asa_key, OperationKind::Stopping, "discord").is_err());
        assert!(should_skip_guardian_recovery(asa_key).is_some());

        // ASE server with the same numeric ID must stay completely unaffected.
        let g_ase = OperationGuard::try_acquire(ase_key, OperationKind::BackingUp, "scheduler")
            .expect("ASE server #910001 must remain independent of ASA #910001");
        assert_eq!(active_operation(ase_key), Some(OperationKind::BackingUp));

        // Phase transition stays locked atomically.
        g_asa.set_phase(OperationKind::BackingUp);
        assert_eq!(active_operation(asa_key), Some(OperationKind::BackingUp));

        // Dropping releases cleanly for future operations.
        drop((g_asa, g_ase));
        assert_eq!(active_operation(asa_key), None);
        assert_eq!(active_operation(ase_key), None);
        assert!(should_skip_guardian_recovery(asa_key).is_none());
    }

    #[tokio::test]
    async fn cancelled_task_releases_operation_guard() {
        let key = server_key(910_002, false);
        let (tx, rx) = tokio::sync::oneshot::channel();
        let handle = tokio::spawn(async move {
            let _guard = OperationGuard::try_acquire(key, OperationKind::Updating, "test").unwrap();
            let _ = tx.send(());
            std::future::pending::<()>().await;
        });
        rx.await.unwrap();
        assert_eq!(active_operation(key), Some(OperationKind::Updating));
        handle.abort();
        let _ = handle.await;
        assert_eq!(active_operation(key), None);
    }

    #[test]
    fn duplicate_saveworld_requests_are_coalesced() {
        let key = server_key(910_003, false);
        let guard = SaveFlightGuard::try_begin(key, "manual").unwrap();
        assert_eq!(get_save_state(key), SaveState::SaveRequested);
        assert!(SaveFlightGuard::try_begin(key, "scheduler").is_err());
        drop(guard);
        assert!(SaveFlightGuard::try_begin(key, "scheduler").is_ok());
    }

    #[tokio::test]
    async fn save_evidence_never_fabricates_success_without_disk_or_log_proof() {
        let dir = std::env::temp_dir().join(format!("asm-save-unknown-{}", rand::random::<u64>()));
        let saved_arks = dir.join("ShooterGame").join("Saved").join("SavedArks");
        std::fs::create_dir_all(&saved_arks).unwrap();
        let world = saved_arks.join("TheIsland_WP.ark");
        std::fs::write(&world, b"initial").unwrap();

        let baseline = capture_save_baseline(&dir);
        let outcome = observe_save_evidence(
            &baseline,
            Duration::from_millis(80),
            Duration::from_millis(20),
            2,
        )
        .await;
        assert!(
            matches!(outcome, SaveEvidenceOutcome::CompletionUnknown { .. }),
            "expected CompletionUnknown, got {outcome:?}"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn save_evidence_detects_world_file_change_and_stabilization() {
        let dir = std::env::temp_dir().join(format!("asm-save-ok-{}", rand::random::<u64>()));
        let saved_arks = dir.join("ShooterGame").join("Saved").join("SavedArks");
        std::fs::create_dir_all(&saved_arks).unwrap();
        let world = saved_arks.join("TheIsland_WP.ark");
        std::fs::write(&world, b"v1").unwrap();

        let baseline = capture_save_baseline(&dir);
        let world_clone = world.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(25)).await;
            let _ = std::fs::write(&world_clone, b"v2-persisted-world-data");
        });

        let outcome = observe_save_evidence(
            &baseline,
            Duration::from_millis(400),
            Duration::from_millis(25),
            2,
        )
        .await;
        assert!(
            matches!(
                outcome,
                SaveEvidenceOutcome::Completed {
                    file_changed: true,
                    files_modified: 1,
                    ..
                }
            ),
            "expected Completed with file_changed=true, got {outcome:?}"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn save_evidence_detects_log_completion_and_handles_large_world_duration() {
        let dir = std::env::temp_dir().join(format!("asm-save-log-{}", rand::random::<u64>()));
        let logs = dir.join("ShooterGame").join("Saved").join("Logs");
        std::fs::create_dir_all(&logs).unwrap();
        let log_file = logs.join("ShooterGame.log");
        std::fs::write(&log_file, b"Server boot\n").unwrap();

        let baseline = capture_save_baseline(&dir);
        let log_clone = log_file.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(120)).await;
            let _ = std::fs::write(&log_clone, b"Server boot\nWorld Save Complete\n");
        });

        let outcome = observe_save_evidence(
            &baseline,
            Duration::from_millis(600),
            Duration::from_millis(30),
            2,
        )
        .await;
        assert!(
            matches!(
                outcome,
                SaveEvidenceOutcome::Completed {
                    log_confirmed: true,
                    ..
                }
            ),
            "expected Completed with log_confirmed=true, got {outcome:?}"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn pid_probe_separates_query_unavailable_from_exit_and_detects_reuse() {
        assert_eq!(
            evaluate_pid_observation(123, false, None, false, false, Some(50), None),
            ProcessProbeStatus::ConfirmedExited
        );
        assert!(matches!(
            evaluate_pid_observation(
                123,
                true,
                Some(50),
                false,
                false,
                Some(50),
                Some("Access denied".into())
            ),
            ProcessProbeStatus::QueryUnavailable(_)
        ));
        assert!(matches!(
            evaluate_pid_observation(123, true, Some(50), false, false, Some(50), None),
            ProcessProbeStatus::QueryUnavailable(_)
        ));
        assert_eq!(
            evaluate_pid_observation(123, true, Some(99), true, true, Some(50), None),
            ProcessProbeStatus::IdentityMismatch {
                pid: 123,
                expected_start: 50,
                actual_start: 99
            }
        );
        assert_eq!(
            evaluate_pid_observation(123, true, Some(50), true, true, Some(50), None),
            ProcessProbeStatus::Running {
                pid: 123,
                start_time: Some(50)
            }
        );
    }

    #[test]
    fn diagnostic_redaction_strips_credentials() {
        assert!(redact_sensitive("rcon error password=supersecret").contains("REDACTED"));
        assert!(redact_sensitive("discord bot_token=abc123").contains("REDACTED"));
        assert_eq!(redact_sensitive("state=requested"), "state=requested");
    }

    #[tokio::test]
    async fn mutating_save_file_past_deadline_reports_timed_out_not_completed() {
        let dir = std::env::temp_dir().join(format!("asm-save-timeout-{}", rand::random::<u64>()));
        let saved_arks = dir.join("ShooterGame").join("Saved").join("SavedArks");
        std::fs::create_dir_all(&saved_arks).unwrap();
        let world = saved_arks.join("TheIsland_WP.ark");
        std::fs::write(&world, b"start").unwrap();

        let baseline = capture_save_baseline(&dir);
        let world_clone = world.clone();
        let writer = tokio::spawn(async move {
            for i in 0..20u32 {
                let _ = std::fs::write(&world_clone, format!("chunk-{i}"));
                tokio::time::sleep(Duration::from_millis(12)).await;
            }
        });

        let outcome = observe_save_evidence(
            &baseline,
            Duration::from_millis(90),
            Duration::from_millis(15),
            3,
        )
        .await;
        let _ = writer.await;
        assert!(
            matches!(outcome, SaveEvidenceOutcome::TimedOut { file_changed: true, .. }),
            "continuously mutating save must report TimedOut, got {outcome:?}"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn slow_save_on_server_a_does_not_block_server_b() {
        let key_a = server_key(910_010, false);
        let key_b = server_key(910_011, false);
        let _op_a = OperationGuard::try_acquire(key_a, OperationKind::BackingUp, "slow_a").unwrap();
        let started = tokio::time::Instant::now();
        let op_b = OperationGuard::try_acquire(key_b, OperationKind::Saving, "fast_b")
            .expect("server B must never be blocked by server A");
        assert!(started.elapsed() < Duration::from_millis(50));
        drop(op_b);
    }
}
