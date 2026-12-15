use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize, Deserialize)]
struct InstanceRecord {
    pid: u32,
    port: u16,
    token: String,
}

type FocusCallback = Box<dyn Fn() + Send + Sync>;

static FOCUS_HANDLER: Mutex<Option<FocusCallback>> = Mutex::new(None);
static PENDING_FOCUS: AtomicBool = AtomicBool::new(false);

/// Register the UI callback invoked when a second launch requests window focus.
pub fn set_focus_handler<F: Fn() + Send + Sync + 'static>(handler: F) {
    if let Ok(mut slot) = FOCUS_HANDLER.lock() {
        *slot = Some(Box::new(handler));
        if PENDING_FOCUS.swap(false, Ordering::SeqCst) {
            if let Some(ref cb) = *slot {
                cb();
            }
        }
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

fn try_focus_existing(rec: &InstanceRecord) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], rec.port));
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(250)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
    if writeln!(stream, "FOCUS:{}", rec.token).is_err() {
        return false;
    }
    let _ = stream.flush();
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    match reader.read_line(&mut line) {
        Ok(n) if n > 0 => line.trim() == "FOCUSED",
        _ => false,
    }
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
    std::fs::create_dir_all(app_dir)
        .map_err(|e| format!("Failed to prepare single-instance dir: {}", e))?;

    let path = record_file(app_dir);
    let current_pid = std::process::id();

    for attempt in 0..4 {
        if let Ok(raw) = std::fs::read_to_string(&path) {
            if let Ok(rec) = serde_json::from_str::<InstanceRecord>(&raw) {
                let is_dying_parent = wait_pid == Some(rec.pid);
                if is_dying_parent {
                    // Wait briefly for exiting parent from `--wait-pid` elevation handoff
                    let deadline = Instant::now() + Duration::from_millis(1500);
                    while Instant::now() < deadline {
                        let addr = SocketAddr::from(([127, 0, 0, 1], rec.port));
                        if TcpStream::connect_timeout(&addr, Duration::from_millis(100)).is_err() {
                            break;
                        }
                        std::thread::sleep(Duration::from_millis(100));
                    }
                    let _ = std::fs::remove_file(&path);
                } else if rec.pid != current_pid && try_focus_existing(&rec) {
                    return Ok(None);
                } else {
                    // Stale record from an unclean shutdown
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

        let stop = Arc::new(AtomicBool::new(false));
        let stop_clone = stop.clone();
        let cb = Arc::new(on_focus);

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
                    if read_ok && line.trim() == format!("FOCUS:{}", token) {
                        let _ = stream.write_all(b"FOCUSED\n");
                        let _ = stream.flush();
                        (cb)();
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

/// Process-wide entrypoint used by `main.rs` before opening SQLite or WebView2.
pub fn try_acquire(app_dir: &Path, wait_pid: Option<u32>) -> Result<Option<SingleInstanceGuard>, String> {
    acquire_with_callback(app_dir, wait_pid, trigger_focus_handler)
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
        };
        assert!(try_focus_existing(&other_pid_rec));
        assert_eq!(focused.load(Ordering::SeqCst), 1);

        // Wrong token must be rejected without invoking callback
        let spoof = InstanceRecord {
            pid: active.pid.wrapping_add(2),
            port: active.port,
            token: "wrong-token".to_string(),
        };
        assert!(!try_focus_existing(&spoof));
        assert_eq!(focused.load(Ordering::SeqCst), 1);

        drop(guard);
        assert!(!record_file(&dir).exists());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
