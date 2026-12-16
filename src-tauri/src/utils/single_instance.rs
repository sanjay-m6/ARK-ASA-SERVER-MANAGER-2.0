use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize, Deserialize)]
struct InstanceRecord {
    pid: u32,
    port: u16,
    token: String,
    #[serde(default)]
    elevated: bool,
}

type FocusCallback = Box<dyn Fn() + Send + Sync>;

static FOCUS_HANDLER: Mutex<Option<FocusCallback>> = Mutex::new(None);
static SHUTDOWN_HANDLER: Mutex<Option<FocusCallback>> = Mutex::new(None);
static PENDING_FOCUS: AtomicBool = AtomicBool::new(false);
static WINDOW_READY: AtomicBool = AtomicBool::new(false);
static ACTIVE_RECORD_PATH: Mutex<Option<PathBuf>> = Mutex::new(None);
static ACTIVE_PID: AtomicU32 = AtomicU32::new(0);

/// Canonical directory for `startup.log`, `app.lock`, and `instance.json`.
pub fn default_runtime_dir() -> PathBuf {
    if let Ok(app_data) = std::env::var("APPDATA") {
        let mut path = PathBuf::from(app_data);
        path.push("asa-manager");
        let _ = std::fs::create_dir_all(&path);
        path
    } else if let Ok(home) = std::env::var("HOME") {
        let mut path = PathBuf::from(home);
        path.push(".asa-manager");
        let _ = std::fs::create_dir_all(&path);
        path
    } else {
        PathBuf::from(".")
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum FocusProbeOutcome {
    Focused,
    NotReady,
    Unreachable,
}

/// Mark whether the primary application window has initialized and is ready to receive focus.
pub fn set_window_ready(ready: bool) {
    WINDOW_READY.store(ready, Ordering::SeqCst);
    if ready && PENDING_FOCUS.swap(false, Ordering::SeqCst) {
        if let Ok(slot) = FOCUS_HANDLER.lock() {
            if let Some(ref cb) = *slot {
                cb();
            }
        }
    }
}

/// Register the UI callback invoked when a second launch requests window focus.
pub fn set_focus_handler<F: Fn() + Send + Sync + 'static>(handler: F) {
    if let Ok(mut slot) = FOCUS_HANDLER.lock() {
        *slot = Some(Box::new(handler));
        if WINDOW_READY.load(Ordering::SeqCst) && PENDING_FOCUS.swap(false, Ordering::SeqCst) {
            if let Some(ref cb) = *slot {
                cb();
            }
        }
    }
}

/// Register the callback invoked when an elevated/replacement instance requests clean takeover.
pub fn set_shutdown_handler<F: Fn() + Send + Sync + 'static>(handler: F) {
    if let Ok(mut slot) = SHUTDOWN_HANDLER.lock() {
        *slot = Some(Box::new(handler));
    }
}

fn trigger_focus_handler() {
    if let Ok(slot) = FOCUS_HANDLER.lock() {
        if let Some(ref cb) = *slot {
            cb();
            return;
        }
    }
    PENDING_FOCUS.store(true, Ordering::SeqCst);
}

fn trigger_shutdown_handler() {
    if let Ok(slot) = SHUTDOWN_HANDLER.lock() {
        if let Some(ref cb) = *slot {
            cb();
        }
    }
}

/// Clean up `instance.json` and `app.lock` on explicit exit (`app.exit(0)` / `RunEvent::Exit`),
/// since `process::exit` bypasses stack destructors (`Drop`) in `main()`.
pub fn cleanup_active_runtime(app_dir: &Path) {
    let lock_path = app_dir.join("app.lock");
    if lock_path.exists() {
        let _ = std::fs::remove_file(&lock_path);
    }

    let current_pid = ACTIVE_PID.load(Ordering::SeqCst);
    let record_path = ACTIVE_RECORD_PATH
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or_else(|| record_file(app_dir));

    if let Ok(content) = std::fs::read_to_string(&record_path) {
        if let Ok(rec) = serde_json::from_str::<InstanceRecord>(&content) {
            if current_pid == 0 || rec.pid == current_pid || rec.pid == std::process::id() {
                let _ = std::fs::remove_file(&record_path);
            }
        }
    }
}

/// Active primary-instance IPC guard. Dropping stops the listener thread and
/// clears `instance.json` if it still belongs to the current PID.
pub struct SingleInstanceGuard {
    record_path: PathBuf,
    pid: u32,
    stop: Arc<AtomicBool>,
    listen_port: u16,
}

impl SingleInstanceGuard {
    fn wake_listener(&self) {
        let _ = TcpStream::connect_timeout(
            &SocketAddr::from(([127, 0, 0, 1], self.listen_port)),
            Duration::from_millis(150),
        );
    }
}

impl Drop for SingleInstanceGuard {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        self.wake_listener();
        if let Ok(content) = std::fs::read_to_string(&self.record_path) {
            if let Ok(rec) = serde_json::from_str::<InstanceRecord>(&content) {
                if rec.pid == self.pid {
                    let _ = std::fs::remove_file(&self.record_path);
                }
            }
        }
    }
}

fn record_file(dir: &Path) -> PathBuf {
    dir.join("instance.json")
}

fn send_ipc_command(rec: &InstanceRecord, command: &str) -> Option<String> {
    let addr = SocketAddr::from(([127, 0, 0, 1], rec.port));
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(300)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(600)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
    if writeln!(stream, "{}:{}", command, rec.token).is_err() {
        return None;
    }
    let _ = stream.flush();
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    match reader.read_line(&mut line) {
        Ok(n) if n > 0 => Some(line.trim().to_string()),
        _ => None,
    }
}

fn probe_existing_focus(rec: &InstanceRecord) -> FocusProbeOutcome {
    match send_ipc_command(rec, "FOCUS").as_deref() {
        Some("FOCUSED") => FocusProbeOutcome::Focused,
        Some("NOT_READY") => FocusProbeOutcome::NotReady,
        _ => FocusProbeOutcome::Unreachable,
    }
}

#[cfg(test)]
fn try_focus_existing(rec: &InstanceRecord) -> bool {
    probe_existing_focus(rec) == FocusProbeOutcome::Focused
}

fn request_existing_shutdown_and_wait(rec: &InstanceRecord, max_wait: Duration) {
    let _ = send_ipc_command(rec, "SHUTDOWN");
    let deadline = Instant::now() + max_wait;
    let addr = SocketAddr::from(([127, 0, 0, 1], rec.port));
    while Instant::now() < deadline {
        if TcpStream::connect_timeout(&addr, Duration::from_millis(100)).is_err() {
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// Core single-instance acquisition with optional window-readiness gating,
/// elevation takeover, and custom focus/shutdown callbacks.
fn acquire_internal<F, S, R>(
    app_dir: &Path,
    wait_pid: Option<u32>,
    is_elevated: bool,
    require_window_ready: bool,
    is_window_ready: R,
    on_focus: F,
    on_shutdown: S,
) -> Result<Option<SingleInstanceGuard>, String>
where
    F: Fn() + Send + Sync + 'static,
    S: Fn() + Send + Sync + 'static,
    R: Fn() -> bool + Send + Sync + 'static,
{
    std::fs::create_dir_all(app_dir)
        .map_err(|e| format!("Failed to prepare single-instance dir: {}", e))?;

    let path = record_file(app_dir);
    let current_pid = std::process::id();

    for attempt in 0..4 {
        if let Ok(raw) = std::fs::read_to_string(&path) {
            if let Ok(rec) = serde_json::from_str::<InstanceRecord>(&raw) {
                let is_dying_parent = wait_pid == Some(rec.pid);
                if is_dying_parent {
                    // Wait for exiting parent from `--wait-pid` elevation/restart handoff
                    let deadline = Instant::now() + Duration::from_millis(4500);
                    let addr = SocketAddr::from(([127, 0, 0, 1], rec.port));
                    while Instant::now() < deadline {
                        if TcpStream::connect_timeout(&addr, Duration::from_millis(100)).is_err() {
                            break;
                        }
                        std::thread::sleep(Duration::from_millis(100));
                    }
                    let _ = std::fs::remove_file(&path);
                } else if rec.pid != current_pid {
                    // If an elevated launch meets an existing non-elevated instance,
                    // replace the standard-user instance instead of exiting the admin launch.
                    if is_elevated && !rec.elevated {
                        request_existing_shutdown_and_wait(&rec, Duration::from_millis(2500));
                        let _ = std::fs::remove_file(&path);
                    } else {
                        let mut outcome = probe_existing_focus(&rec);
                        if outcome == FocusProbeOutcome::NotReady {
                            // Give a fresh primary instance up to 2s to finish building its window
                            let settle_deadline = Instant::now() + Duration::from_secs(2);
                            while Instant::now() < settle_deadline {
                                std::thread::sleep(Duration::from_millis(200));
                                outcome = probe_existing_focus(&rec);
                                if outcome != FocusProbeOutcome::NotReady {
                                    break;
                                }
                            }
                        }

                        match outcome {
                            FocusProbeOutcome::Focused => return Ok(None),
                            FocusProbeOutcome::NotReady => {
                                // Existing process has no live main window; request clean takeover
                                request_existing_shutdown_and_wait(&rec, Duration::from_millis(1500));
                                let _ = std::fs::remove_file(&path);
                            }
                            FocusProbeOutcome::Unreachable => {
                                // Stale record from an unclean shutdown
                                let _ = std::fs::remove_file(&path);
                            }
                        }
                    }
                } else {
                    let _ = std::fs::remove_file(&path);
                }
            } else {
                let _ = std::fs::remove_file(&path);
            }
        }

        let listener = TcpListener::bind("127.0.0.1:0")
            .map_err(|e| format!("Failed to bind single-instance listener: {}", e))?;
        let listen_port = listener
            .local_addr()
            .map_err(|e| format!("Failed to read listener addr: {}", e))?
            .port();

        let token = format!("{:016x}{:08x}", rand::random::<u64>(), current_pid);
        let record = InstanceRecord {
            pid: current_pid,
            port: listen_port,
            token: token.clone(),
            elevated: is_elevated,
        };
        let payload = serde_json::to_vec(&record)
            .map_err(|e| format!("Failed to serialize single-instance record: {}", e))?;

        let tmp_path = app_dir.join(format!("instance.{}.tmp", current_pid));
        std::fs::write(&tmp_path, &payload)
            .map_err(|e| format!("Failed to write temp instance record: {}", e))?;
        if std::fs::rename(&tmp_path, &path).is_err() {
            let _ = std::fs::remove_file(&tmp_path);
            if attempt < 3 {
                std::thread::sleep(Duration::from_millis(50));
                continue;
            }
            return Err("Failed to persist single-instance record".to_string());
        }

        ACTIVE_PID.store(current_pid, Ordering::SeqCst);
        if let Ok(mut slot) = ACTIVE_RECORD_PATH.lock() {
            *slot = Some(path.clone());
        }

        let stop = Arc::new(AtomicBool::new(false));
        let stop_clone = stop.clone();
        let cb = Arc::new(on_focus);
        let shutdown_cb = Arc::new(on_shutdown);
        let listener_record_path = path.clone();

        std::thread::Builder::new()
            .name("single-instance-ipc".to_string())
            .spawn(move || {
                while !stop_clone.load(Ordering::SeqCst) {
                    let Ok((mut stream, _)) = listener.accept() else {
                        break;
                    };
                    if stop_clone.load(Ordering::SeqCst) {
                        break;
                    }
                    let _ = stream.set_read_timeout(Some(Duration::from_millis(400)));
                    let _ = stream.set_write_timeout(Some(Duration::from_millis(400)));
                    let mut line = String::new();
                    let read_ok = {
                        let mut reader = BufReader::new(&stream);
                        reader.read_line(&mut line).unwrap_or(0) > 0
                    };
                    if !read_ok {
                        continue;
                    }
                    let trimmed = line.trim();
                    if trimmed == format!("FOCUS:{}", token) {
                        if !require_window_ready || is_window_ready() {
                            let _ = stream.write_all(b"FOCUSED\n");
                            let _ = stream.flush();
                            (cb)();
                        } else {
                            let _ = stream.write_all(b"NOT_READY\n");
                            let _ = stream.flush();
                        }
                    } else if trimmed == format!("SHUTDOWN:{}", token) {
                        stop_clone.store(true, Ordering::SeqCst);
                        let _ = std::fs::remove_file(&listener_record_path);
                        let _ = stream.write_all(b"SHUTTING_DOWN\n");
                        let _ = stream.flush();
                        (shutdown_cb)();
                        break;
                    }
                }
            })
            .map_err(|e| format!("Failed to spawn single-instance IPC thread: {}", e))?;

        return Ok(Some(SingleInstanceGuard {
            record_path: path,
            pid: current_pid,
            stop,
            listen_port,
        }));
    }

    Err("Exhausted single-instance acquisition retries".to_string())
}

/// Core single-instance acquisition using an isolated state directory and a custom callback.
/// Returns `Ok(Some(guard))` for the primary instance, or `Ok(None)` when an active
/// existing instance acknowledged the focus request.
pub fn acquire_with_callback<F>(
    app_dir: &Path,
    wait_pid: Option<u32>,
    on_focus: F,
) -> Result<Option<SingleInstanceGuard>, String>
where
    F: Fn() + Send + Sync + 'static,
{
    acquire_internal(app_dir, wait_pid, false, false, || true, on_focus, || {})
}

/// Process-wide entrypoint used by `main.rs` before opening SQLite or WebView2.
pub fn try_acquire(
    app_dir: &Path,
    wait_pid: Option<u32>,
    is_elevated: bool,
) -> Result<Option<SingleInstanceGuard>, String> {
    acquire_internal(
        app_dir,
        wait_pid,
        is_elevated,
        true,
        || WINDOW_READY.load(Ordering::SeqCst),
        trigger_focus_handler,
        trigger_shutdown_handler,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    #[test]
    fn secondary_instance_focuses_primary_and_exits_and_recovers_stale_record() {
        let dir = std::env::temp_dir().join(format!("ark_single_inst_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        // Stale record pointing to closed port must be cleaned up automatically
        let stale = InstanceRecord {
            pid: 999_998,
            port: 1,
            token: "stale".to_string(),
            elevated: false,
        };
        std::fs::write(record_file(&dir), serde_json::to_vec(&stale).unwrap()).unwrap();

        let focused = Arc::new(AtomicUsize::new(0));
        let focused_clone = focused.clone();
        let guard = acquire_with_callback(&dir, None, move || {
            focused_clone.fetch_add(1, Ordering::SeqCst);
        })
        .unwrap()
        .expect("First live instance should acquire guard after clearing stale record");

        // Emulate a second process with a different PID reading the active instance record
        let active: InstanceRecord =
            serde_json::from_slice(&std::fs::read(record_file(&dir)).unwrap()).unwrap();
        let other_pid_rec = InstanceRecord {
            pid: active.pid.wrapping_add(1),
            port: active.port,
            token: active.token.clone(),
            elevated: false,
        };
        assert!(try_focus_existing(&other_pid_rec));
        assert_eq!(focused.load(Ordering::SeqCst), 1);

        // Wrong token must be rejected without invoking callback
        let spoof = InstanceRecord {
            pid: active.pid.wrapping_add(2),
            port: active.port,
            token: "wrong-token".to_string(),
            elevated: false,
        };
        assert!(!try_focus_existing(&spoof));
        assert_eq!(focused.load(Ordering::SeqCst), 1);

        drop(guard);
        assert!(!record_file(&dir).exists());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn elevated_launch_replaces_non_elevated_instance_via_shutdown() {
        let dir = std::env::temp_dir().join(format!("ark_single_inst_elev_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let shutdown_hits = Arc::new(AtomicUsize::new(0));
        let shutdown_clone = shutdown_hits.clone();
        let _old_guard = acquire_internal(
            &dir,
            None,
            false,
            false,
            || true,
            || {},
            move || {
                shutdown_clone.fetch_add(1, Ordering::SeqCst);
            },
        )
        .unwrap()
        .expect("Initial non-elevated instance should acquire lock");

        // Mutate PID in record so the same test process simulates an incoming elevated launch
        let mut rec: InstanceRecord =
            serde_json::from_slice(&std::fs::read(record_file(&dir)).unwrap()).unwrap();
        rec.pid = rec.pid.wrapping_add(10);
        std::fs::write(record_file(&dir), serde_json::to_vec(&rec).unwrap()).unwrap();

        let new_guard = acquire_internal(&dir, None, true, false, || true, || {}, || {})
            .unwrap()
            .expect("Elevated launch must take over instead of deferring to non-elevated instance");

        assert_eq!(shutdown_hits.load(Ordering::SeqCst), 1);
        let replaced: InstanceRecord =
            serde_json::from_slice(&std::fs::read(record_file(&dir)).unwrap()).unwrap();
        assert!(replaced.elevated);

        drop(new_guard);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn windowless_not_ready_instance_is_replaced_on_relaunch() {
        let dir = std::env::temp_dir().join(format!("ark_single_inst_not_ready_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let shutdown_hits = Arc::new(AtomicUsize::new(0));
        let shutdown_clone = shutdown_hits.clone();
        let _old_guard = acquire_internal(
            &dir,
            None,
            true,
            true,
            || false,
            || {},
            move || {
                shutdown_clone.fetch_add(1, Ordering::SeqCst);
            },
        )
        .unwrap()
        .expect("Initial instance should acquire lock");

        let mut rec: InstanceRecord =
            serde_json::from_slice(&std::fs::read(record_file(&dir)).unwrap()).unwrap();
        rec.pid = rec.pid.wrapping_add(20);
        std::fs::write(record_file(&dir), serde_json::to_vec(&rec).unwrap()).unwrap();

        let new_guard = acquire_internal(&dir, None, true, true, || true, || {}, || {})
            .unwrap()
            .expect("Relaunch must replace an existing windowless/NOT_READY instance");

        assert_eq!(shutdown_hits.load(Ordering::SeqCst), 1);
        drop(new_guard);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
