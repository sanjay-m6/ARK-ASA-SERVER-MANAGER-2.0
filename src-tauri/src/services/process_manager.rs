use anyhow::{Context, Result};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use crate::platform::CommandNoWindowExt;

#[cfg(target_os = "windows")]
const CREATE_NEW_PROCESS_GROUP: u32 = 0x00000200;
#[cfg(target_os = "windows")]
const CREATE_NEW_CONSOLE: u32 = 0x00000010;

/// Reason why a server stop was initiated. Every stop must provide a reason.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub enum StopReason {
    UserAction,
    RestartRequested,
    ScheduledRestart,
    UpdateRequired,
    CrashDetected,
    StartupTimeout,
    SystemShutdown,
    AutoStop,
}

impl std::fmt::Display for StopReason {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            StopReason::UserAction => write!(f, "USER_ACTION"),
            StopReason::RestartRequested => write!(f, "RESTART_REQUESTED"),
            StopReason::ScheduledRestart => write!(f, "SCHEDULED_RESTART"),
            StopReason::UpdateRequired => write!(f, "UPDATE_REQUIRED"),
            StopReason::CrashDetected => write!(f, "CRASH_DETECTED"),
            StopReason::StartupTimeout => write!(f, "STARTUP_TIMEOUT"),
            StopReason::SystemShutdown => write!(f, "SYSTEM_SHUTDOWN"),
            StopReason::AutoStop => write!(f, "AUTO_STOP"),
        }
    }
}

/// Structured lifecycle event for audit trail
#[derive(Clone, Serialize)]
pub struct ServerLifecycleEvent {
    pub server_id: i64,
    pub event: String,
    pub reason: Option<String>,
    pub exit_code: Option<i32>,
    pub uptime_seconds: Option<u64>,
    pub timestamp: String,
}

use crate::services::discord::{send_discord_webhook, get_server_name, DiscordEmbed};
use crate::services::network;
use crate::AppState;
use tauri::Manager;

#[cfg(target_os = "windows")]
mod window_hider {
    use std::sync::atomic::{AtomicU32, Ordering};
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowThreadProcessId, ShowWindow, SW_HIDE,
    };

    static TARGET_PID: AtomicU32 = AtomicU32::new(0);

    unsafe extern "system" fn enum_windows_callback(hwnd: HWND, _lparam: LPARAM) -> BOOL {
        let mut window_pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut window_pid);

        if window_pid == TARGET_PID.load(Ordering::SeqCst) {
            ShowWindow(hwnd, SW_HIDE);
        }
        1
    }

    pub fn hide_process_windows(pid: u32) {
        TARGET_PID.store(pid, Ordering::SeqCst);
        unsafe {
            EnumWindows(Some(enum_windows_callback), 0);
        }
    }

    pub fn show_process_window(pid: u32) {
        use windows_sys::Win32::UI::WindowsAndMessaging::{SetForegroundWindow, SW_SHOW, SW_RESTORE};

        unsafe extern "system" fn show_window_callback(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let pid_ptr = lparam as *const u32;
            let target_pid = *pid_ptr;
            let mut window_pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, &mut window_pid);

            if window_pid == target_pid {
                // Show and restore the window (SW_RESTORE handles minimized windows too)
                ShowWindow(hwnd, SW_RESTORE);
                ShowWindow(hwnd, SW_SHOW);
                SetForegroundWindow(hwnd);
                // Don't stop — show ALL windows for this PID
            }
            1
        }

        unsafe {
            EnumWindows(Some(show_window_callback), &pid as *const _ as LPARAM);
        }
    }

}

#[derive(Clone, Serialize)]
pub struct ServerLogEvent {
    pub server_id: i64,
    pub line: String,
    pub is_stderr: bool,
}

#[derive(Clone, Serialize)]
pub struct ModLoadFailureEvent {
    pub server_id: i64,
    pub error_type: String,
    pub details: String,
    pub suggestions: Vec<String>,
}

const OS_CMD_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(8);

#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct StopTargetInfo {
    is_ase: Option<bool>,
    target_ports: Vec<u16>,
    stored_pid: Option<u32>,
}

/// Runs a `Command` with piped stdout/stderr and a wall-clock timeout.
/// Drains both pipes on scoped threads so large outputs never deadlock on full OS buffers.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn run_command_output_with_timeout(
    cmd: &mut Command,
    timeout: std::time::Duration,
) -> Option<std::process::Output> {
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn().ok()?;
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    std::thread::scope(|s| {
        let out_handle = s.spawn(|| -> Vec<u8> {
            use std::io::Read;
            let mut buf = Vec::new();
            if let Some(mut reader) = stdout {
                let _ = reader.read_to_end(&mut buf);
            }
            buf
        });
        let err_handle = s.spawn(|| -> Vec<u8> {
            use std::io::Read;
            let mut buf = Vec::new();
            if let Some(mut reader) = stderr {
                let _ = reader.read_to_end(&mut buf);
            }
            buf
        });

        let start = std::time::Instant::now();
        let exit_status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break Some(status),
                Ok(None) => {
                    if start.elapsed() >= timeout {
                        let _ = child.kill();
                        let _ = child.wait();
                        break None;
                    }
                    std::thread::sleep(std::time::Duration::from_millis(25));
                }
                Err(_) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
            }
        };

        let stdout_bytes = out_handle.join().unwrap_or_default();
        let stderr_bytes = err_handle.join().unwrap_or_default();

        exit_status.map(|status| std::process::Output {
            status,
            stdout: stdout_bytes,
            stderr: stderr_bytes,
        })
    })
}

/// Checks whether a running OS PID is an ARK server executable before sending termination signals.
pub(crate) fn is_ark_pid(pid: u32) -> bool {
    #[cfg(target_os = "windows")]
    {
        if let Some(task_out) = run_command_output_with_timeout(
            Command::new("tasklist")
                .args(["/FI", &format!("PID eq {}", pid), "/FO", "CSV", "/NH"])
                .no_window(),
            OS_CMD_TIMEOUT,
        ) {
            let task_str = String::from_utf8_lossy(&task_out.stdout).to_lowercase();
            return is_ark_executable_name(&task_str);
        }
        false
    }
    #[cfg(not(target_os = "windows"))]
    {
        let target_pid = sysinfo::Pid::from_u32(pid);
        let mut sys = sysinfo::System::new();
        sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[target_pid]), true);
        if let Some(proc) = sys.process(target_pid) {
            let name = proc.name().to_string_lossy().to_lowercase();
            let exe = proc
                .exe()
                .map(|p| p.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            return is_ark_executable_name(&name) || is_ark_executable_name(&exe);
        }
        false
    }
}

/// Verifies `pid` belongs to an ARK server executable and terminates its process tree with bounded timeout.
pub(crate) fn kill_ark_pid_if_verified(pid: u32, server_id: i64, context_label: &str) -> bool {
    if !is_ark_pid(pid) {
        println!(
            "  🛡️ [{}] PID {} for server {} is NOT an ARK server. Skipping termination to protect external processes.",
            context_label, pid, server_id
        );
        return false;
    }

    #[cfg(target_os = "windows")]
    {
        let _ = run_command_output_with_timeout(
            Command::new("taskkill")
                .args(["/F", "/T", "/PID", &pid.to_string()])
                .no_window(),
            OS_CMD_TIMEOUT,
        );
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = run_command_output_with_timeout(
            Command::new("kill").args(["-9", &pid.to_string()]),
            OS_CMD_TIMEOUT,
        );
    }
    true
}

/// Waits up to `max_wait` for any killed OS PIDs to leave the process table and release file locks.
pub(crate) fn wait_for_pids_exit(pids: &[u32], max_wait: std::time::Duration) {
    let candidates: Vec<u32> = pids.iter().copied().filter(|&p| p > 4).collect();
    if candidates.is_empty() {
        return;
    }

    let target_pids: Vec<sysinfo::Pid> = candidates.iter().map(|&p| sysinfo::Pid::from_u32(p)).collect();
    let deadline = std::time::Instant::now() + max_wait;
    let mut sys = sysinfo::System::new();

    loop {
        sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&target_pids), true);
        let any_alive = target_pids.iter().any(|pid| sys.process(*pid).is_some());
        if !any_alive || std::time::Instant::now() >= deadline {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(200));
    }
}

fn resolve_server_table(
    conn: &rusqlite::Connection,
    server_id: i64,
    is_ase_hint: Option<bool>,
) -> Option<(&'static str, i64)> {
    let actual_id = server_id.abs();
    match is_ase_hint {
        Some(true) => Some(("ase_servers", actual_id)),
        Some(false) => Some(("servers", actual_id)),
        None => {
            if server_id < 0 {
                return Some(("ase_servers", actual_id));
            }
            let in_servers = conn
                .query_row("SELECT 1 FROM servers WHERE id = ?1", [actual_id], |_| Ok(true))
                .unwrap_or(false);
            if in_servers {
                Some(("servers", actual_id))
            } else {
                let in_ase = conn
                    .query_row("SELECT 1 FROM ase_servers WHERE id = ?1", [actual_id], |_| Ok(true))
                    .unwrap_or(false);
                if in_ase {
                    Some(("ase_servers", actual_id))
                } else {
                    None
                }
            }
        }
    }
}

/// Reads ports and stored PID for `server_id` in one tight non-nested `db.lock()` scope.
fn fetch_stop_target_info(
    db: &Mutex<crate::db::Database>,
    server_id: i64,
    is_ase_hint: Option<bool>,
) -> StopTargetInfo {
    let mut info = StopTargetInfo::default();
    if let Ok(db_guard) = db.lock() {
        if let Ok(conn) = db_guard.get_connection() {
            if let Some((table, actual_id)) = resolve_server_table(&conn, server_id, is_ase_hint) {
                let is_ase = table == "ase_servers";
                info.is_ase = Some(is_ase);
                let port_col = if is_ase { "port" } else { "game_port" };
                let query = format!(
                    "SELECT {}, query_port, rcon_port, process_id FROM {} WHERE id = ?1",
                    port_col, table
                );
                if let Ok((g, q, r, pid_opt)) = conn.query_row(&query, [actual_id], |row| {
                    Ok((
                        row.get::<_, u16>(0).unwrap_or(0),
                        row.get::<_, u16>(1).unwrap_or(0),
                        row.get::<_, u16>(2).unwrap_or(0),
                        row.get::<_, Option<i64>>(3).unwrap_or(None),
                    ))
                }) {
                    if g > 0 {
                        info.target_ports.push(g);
                    }
                    if q > 0 {
                        info.target_ports.push(q);
                    }
                    if r > 0 {
                        info.target_ports.push(r);
                    }
                    info.stored_pid = pid_opt.and_then(|v| if v > 0 { Some(v as u32) } else { None });
                }
            }
        }
    }
    info
}

/// Reads active ports and PIDs belonging to other servers in a single tight `db.lock()` scope.
fn fetch_protected_ports_and_pids(
    db: &Mutex<crate::db::Database>,
    server_id: i64,
    is_ase_target: Option<bool>,
    other_pids: &[u32],
) -> (Vec<u16>, Vec<u32>) {
    let mut protected_pids: Vec<u32> = other_pids.to_vec();
    let mut protected_ports: Vec<u16> = Vec::new();
    let actual_id = server_id.abs();

    if let Ok(db_guard) = db.lock() {
        if let Ok(conn) = db_guard.get_connection() {
            let asa_exclude_id = if is_ase_target == Some(true) { -1 } else { actual_id };
            if let Ok(mut stmt) = conn.prepare(
                "SELECT game_port, query_port, rcon_port, COALESCE(rcon_enabled, 1), process_id
                 FROM servers WHERE id != ?1 AND status IN ('running', 'online', 'starting', 'restarting')",
            ) {
                if let Ok(mut rows) = stmt.query([asa_exclude_id]) {
                    while let Ok(Some(row)) = rows.next() {
                        if let Ok(gp) = row.get::<_, u16>(0) { if gp > 0 { protected_ports.push(gp); } }
                        if let Ok(qp) = row.get::<_, u16>(1) { if qp > 0 { protected_ports.push(qp); } }
                        let rcon_en = row.get::<_, i32>(3).unwrap_or(1) != 0;
                        if rcon_en {
                            if let Ok(rp) = row.get::<_, u16>(2) { if rp > 0 { protected_ports.push(rp); } }
                        }
                        if let Ok(Some(pid)) = row.get::<_, Option<i64>>(4) {
                            if pid > 0 && !protected_pids.contains(&(pid as u32)) {
                                protected_pids.push(pid as u32);
                            }
                        }
                    }
                }
            }

            let ase_exclude_id = if is_ase_target == Some(false) { -1 } else { actual_id };
            if let Ok(mut stmt) = conn.prepare(
                "SELECT port, query_port, rcon_port, process_id
                 FROM ase_servers WHERE id != ?1 AND status IN ('running', 'online', 'starting', 'restarting')",
            ) {
                if let Ok(mut rows) = stmt.query([ase_exclude_id]) {
                    while let Ok(Some(row)) = rows.next() {
                        if let Ok(gp) = row.get::<_, u16>(0) { if gp > 0 { protected_ports.push(gp); } }
                        if let Ok(qp) = row.get::<_, u16>(1) { if qp > 0 { protected_ports.push(qp); } }
                        if let Ok(rp) = row.get::<_, u16>(2) { if rp > 0 { protected_ports.push(rp); } }
                        if let Ok(Some(pid)) = row.get::<_, Option<i64>>(3) {
                            if pid > 0 && !protected_pids.contains(&(pid as u32)) {
                                protected_pids.push(pid as u32);
                            }
                        }
                    }
                }
            }
        }
    }

    (protected_ports, protected_pids)
}

/// Filters candidate kill ports down to non-zero ports not actively owned by any other server.
fn filter_safe_ports(ports: &[u16], protected_ports: &[u16]) -> Vec<u16> {
    ports
        .iter()
        .copied()
        .filter(|p| *p > 0 && !protected_ports.contains(p))
        .collect()
}

/// Updates DB state after a server stop completes (clearing `process_id` and setting `'stopped'` unless updating).
fn update_stopped_server_db(
    db: &Mutex<crate::db::Database>,
    server_id: i64,
    is_ase_hint: Option<bool>,
    preserve_updating_status: bool,
) {
    if let Ok(db_guard) = db.lock() {
        if let Ok(conn) = db_guard.get_connection() {
            if let Some((table, actual_id)) = resolve_server_table(&conn, server_id, is_ase_hint) {
                if preserve_updating_status {
                    let _ = conn.execute(
                        &format!("UPDATE {} SET process_id = NULL WHERE id = ?1", table),
                        [actual_id],
                    );
                } else {
                    let _ = conn.execute(
                        &format!("UPDATE {} SET status = 'stopped', process_id = NULL WHERE id = ?1", table),
                        [actual_id],
                    );
                }
            }
        }
    }
}

fn fetch_startup_timeout_limit(db: &Mutex<crate::db::Database>) -> u64 {
    if let Ok(guard) = db.lock() {
        if let Ok(Some(val)) = guard.get_setting("startup_timeout") {
            if let Ok(parsed) = val.parse::<u64>() {
                return parsed;
            }
        }
    }
    1200
}

#[cfg(target_os = "windows")]
fn find_child_pid_via_toolhelp(parent_pid: u32, is_ase: bool) -> Option<u32> {
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;

    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return None;
        }

        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;

        if Process32FirstW(snapshot, &mut entry) != 0 {
            loop {
                if entry.th32ParentProcessID == parent_pid && entry.th32ProcessID > 4 {
                    let len = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
                    let exe_name = String::from_utf16_lossy(&entry.szExeFile[..len]);
                    let lower = exe_name.to_lowercase();
                    let matches = if is_ase {
                        lower.contains("shootergame")
                    } else {
                        lower.contains("arkascendedserver")
                    };
                    if matches {
                        println!("  🎯 [Handoff] Found child process {} ('{}') via ToolHelp snapshot matching parent PID {}", entry.th32ProcessID, exe_name, parent_pid);
                        windows_sys::Win32::Foundation::CloseHandle(snapshot);
                        return Some(entry.th32ProcessID);
                    }
                }
                if Process32NextW(snapshot, &mut entry) == 0 {
                    break;
                }
            }
        }
        windows_sys::Win32::Foundation::CloseHandle(snapshot);
    }
    None
}

#[cfg(target_os = "windows")]
fn find_process_by_image_path_snapshot(norm_install: &str, is_ase: bool, exclude_pids: &[u32]) -> Vec<u32> {
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION};

    let mut matches = Vec::new();
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return matches;
        }

        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;

        if Process32FirstW(snapshot, &mut entry) != 0 {
            loop {
                let pid = entry.th32ProcessID;
                if pid > 4 && !exclude_pids.contains(&pid) {
                    let len = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
                    let exe_name = String::from_utf16_lossy(&entry.szExeFile[..len]).to_lowercase();
                    let is_target = if is_ase {
                        exe_name.contains("shootergame")
                    } else {
                        exe_name.contains("arkascendedserver")
                    };

                    if is_target {
                        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
                        if !handle.is_null() {
                            let mut buf = [0u16; 1024];
                            let mut size = buf.len() as u32;
                            if QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut size) != 0 && size > 0 {
                                let full_path = String::from_utf16_lossy(&buf[..size as usize]).replace('\\', "/").to_lowercase();
                                let matches_boundary = norm_install.is_empty()
                                    || full_path == norm_install
                                    || full_path.starts_with(&format!("{}/", norm_install));
                                if matches_boundary {
                                    matches.push(pid);
                                }
                            }
                            CloseHandle(handle);
                        }
                    }
                }
                if Process32NextW(snapshot, &mut entry) == 0 {
                    break;
                }
            }
        }
        CloseHandle(snapshot);
    }
    matches
}

/// Helper to verify if an executable or task name belongs to an ARK server process.
/// This strictly prevents any interaction with external processes on the host machine (such as RustDedicated, Palworld, etc.).
pub fn is_ark_executable_name(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.contains("arkascendedserver")
        || lower.contains("shootergameserver")
        || lower.contains("asaapiloader")
        || lower.contains("serverapiloader")
}

/// Inspects ShooterGame.uproject and ShooterGame/Plugins for ASE servers.
/// Disables missing or uncompiled plugin modules (such as RuntimeMeshComponent)
/// which otherwise trigger a blocking UE4 Windows MessageBox modal on headless servers.
pub fn sanitize_ase_project_plugins(install_path: &std::path::Path) -> bool {
    let mut modified = false;

    // 1. Sanitize ShooterGame.uproject
    let uproject_path = install_path.join("ShooterGame").join("ShooterGame.uproject");
    if uproject_path.exists() {
        if let Ok(content) = std::fs::read_to_string(&uproject_path) {
            if let Ok(mut json) = serde_json::from_str::<serde_json::Value>(&content) {
                if let Some(plugins) = json.get_mut("Plugins").and_then(|p| p.as_array_mut()) {
                    for plugin in plugins.iter_mut() {
                        let is_rmc_enabled = plugin
                            .get("Name")
                            .and_then(|n| n.as_str())
                            .map(|n| n.eq_ignore_ascii_case("RuntimeMeshComponent"))
                            .unwrap_or(false)
                            && plugin
                                .get("Enabled")
                                .and_then(|e| e.as_bool())
                                .unwrap_or(false);

                        if is_rmc_enabled {
                            plugin["Enabled"] = serde_json::Value::Bool(false);
                            modified = true;
                            println!("[ASE-SANITIZER] Disabled 'RuntimeMeshComponent' in ShooterGame.uproject");
                        }
                    }
                }

                if modified {
                    let bak_path = install_path.join("ShooterGame").join("ShooterGame.uproject.bak");
                    let _ = std::fs::copy(&uproject_path, &bak_path);
                    if let Ok(pretty) = serde_json::to_string_pretty(&json) {
                        let _ = std::fs::write(&uproject_path, pretty);
                        println!("[ASE-SANITIZER] Saved sanitized ShooterGame.uproject (backup created at {:?})", bak_path);
                    }
                }
            }
        }
    }

    // 2. Quarantine orphan RuntimeMeshComponent plugin folder if missing Win64 DLLs
    let rmc_dir = install_path.join("ShooterGame").join("Plugins").join("RuntimeMeshComponent");
    if rmc_dir.exists() {
        let win64_dir = rmc_dir.join("Binaries").join("Win64");
        let has_dll = if win64_dir.exists() {
            if let Ok(entries) = std::fs::read_dir(&win64_dir) {
                entries.filter_map(|e| e.ok()).any(|e| {
                    e.path().extension().map_or(false, |ext| ext.eq_ignore_ascii_case("dll"))
                })
            } else {
                false
            }
        } else {
            false
        };

        if !has_dll {
            let disabled_dir = install_path.join("ShooterGame").join("Plugins").join("RuntimeMeshComponent.disabled");
            println!("[ASE-SANITIZER] Quarantining uncompiled RuntimeMeshComponent plugin folder to {:?}", disabled_dir);
            if std::fs::rename(&rmc_dir, &disabled_dir).is_ok() {
                modified = true;
            }
        }
    }

    // 3. Quarantine orphan Engine/Plugins/RuntimeMeshComponent if missing Win64 DLLs
    let engine_rmc_dir = install_path.join("Engine").join("Plugins").join("RuntimeMeshComponent");
    if engine_rmc_dir.exists() {
        let win64_dir = engine_rmc_dir.join("Binaries").join("Win64");
        let has_dll = if win64_dir.exists() {
            if let Ok(entries) = std::fs::read_dir(&win64_dir) {
                entries.filter_map(|e| e.ok()).any(|e| {
                    e.path().extension().map_or(false, |ext| ext.eq_ignore_ascii_case("dll"))
                })
            } else {
                false
            }
        } else {
            false
        };

        if !has_dll {
            let disabled_dir = install_path.join("Engine").join("Plugins").join("RuntimeMeshComponent.disabled");
            println!("[ASE-SANITIZER] Quarantining uncompiled Engine RuntimeMeshComponent plugin folder to {:?}", disabled_dir);
            if std::fs::rename(&engine_rmc_dir, &disabled_dir).is_ok() {
                modified = true;
            }
        }
    }

    modified
}

pub fn find_game_server_pid_by_install_path(
    install_path: &str,
    server_type: &str,
    parent_pid: Option<u32>,
    query_port: Option<u16>,
    game_port: Option<u16>,
    exclude_pids: Option<&[u32]>,
) -> Option<u32> {
    let is_ase = server_type.eq_ignore_ascii_case("ASE");

    let empty_slice: &[u32] = &[];
    let excluded_slice = exclude_pids.unwrap_or(empty_slice);
    let is_excluded = |pid: u32| -> bool {
        excluded_slice.contains(&pid)
    };

    // 1. Try Windows native ToolHelp snapshot first (most reliable for finding child of loader even after loader exits)
    #[cfg(target_os = "windows")]
    if let Some(ppid) = parent_pid {
        if let Some(child_pid) = find_child_pid_via_toolhelp(ppid, is_ase) {
            if !is_excluded(child_pid) {
                return Some(child_pid);
            }
        }
    }

    use sysinfo::{System, ProcessRefreshKind, RefreshKind, UpdateKind};
    let sys = System::new_with_specifics(
        RefreshKind::new().with_processes(
            ProcessRefreshKind::new()
                .with_cmd(UpdateKind::Always)
                .with_exe(UpdateKind::Always)
                .with_cwd(UpdateKind::Always)
        )
    );

    let is_target_proc = |name: &str| -> bool {
        let lower = name.to_lowercase();
        if is_ase {
            lower.contains("shootergame")
        } else {
            lower.contains("arkascendedserver")
        }
    };

    let is_loader_proc = |name: &str| -> bool {
        let lower = name.to_lowercase();
        if is_ase {
            lower.contains("serverapiloader")
        } else {
            lower.contains("asaapiloader")
        }
    };

    // Helper to normalize Windows paths removing extended verbatim prefixes and casing
    fn normalize_path(p: &str) -> String {
        let mut s = p.replace('\\', "/").to_lowercase();
        while s.starts_with("//?/") || s.starts_with("/??/") || s.starts_with("?") {
            s = s.trim_start_matches("//?/")
                 .trim_start_matches("/??/")
                 .trim_start_matches("?")
                 .trim_start_matches('/')
                 .to_string();
        }
        s.trim_end_matches('/').to_string()
    }

    fn path_is_in_install_dir(candidate: &str, norm_install: &str) -> bool {
        if norm_install.is_empty() {
            return true;
        }
        candidate == norm_install || candidate.starts_with(&format!("{}/", norm_install))
    }

    fn cmdline_conflicts_with_ports(cmd_str: &str, query_port: Option<u16>, game_port: Option<u16>) -> bool {
        let lower = cmd_str.to_lowercase();
        let extract_val = |key: &str| -> Option<u16> {
            for prefix in [format!("-{}=", key), format!("?{}=", key)] {
                if let Some(idx) = lower.find(&prefix) {
                    let rest = &lower[idx + prefix.len()..];
                    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
                    if let Ok(p) = digits.parse::<u16>() {
                        if p > 0 {
                            return Some(p);
                        }
                    }
                }
            }
            None
        };
        if let (Some(qp), Some(cmd_qp)) = (query_port, extract_val("queryport")) {
            if qp > 0 && cmd_qp != qp {
                return true;
            }
        }
        if let (Some(gp), Some(cmd_gp)) = (game_port, extract_val("port")) {
            if gp > 0 && cmd_gp != gp {
                return true;
            }
        }
        false
    }

    let norm_install = normalize_path(install_path);

    // 2. Sysinfo parent PID matching (fallback)
    if let Some(ppid) = parent_pid {
        for (pid, process) in sys.processes() {
            let name = process.name().to_string_lossy();
            if is_target_proc(&name) {
                if let Some(parent) = process.parent() {
                    if parent.as_u32() == ppid {
                        let cpid = pid.as_u32();
                        if !is_excluded(cpid) {
                            println!("  🎯 [Handoff] Found child process {} with parent PID {}", cpid, ppid);
                            return Some(cpid);
                        }
                    }
                }
            }
        }
    }

    // 3. High-precision port matching: Check query_port / game_port in command line args
    // In multi-server and cluster setups, each server instance has unique game & query ports.
    if query_port.is_some() || game_port.is_some() {
        for (pid, process) in sys.processes() {
            let pid_u32 = pid.as_u32();
            if is_excluded(pid_u32) {
                continue;
            }
            let name = process.name().to_string_lossy();
            if is_target_proc(&name) || is_loader_proc(&name) {
                // Verify path match if norm_install is present
                if !norm_install.is_empty() {
                    let mut path_matches = false;
                    if let Some(exe_path) = process.exe() {
                        let norm_exe = normalize_path(&exe_path.to_string_lossy());
                        if path_is_in_install_dir(&norm_exe, &norm_install) {
                            path_matches = true;
                        }
                    }
                    if !path_matches {
                        if let Some(cwd_path) = process.cwd() {
                            let norm_cwd = normalize_path(&cwd_path.to_string_lossy());
                            if path_is_in_install_dir(&norm_cwd, &norm_install) {
                                path_matches = true;
                            }
                        }
                    }
                    if !path_matches {
                        continue;
                    }
                }

                let cmd = process.cmd();
                if !cmd.is_empty() {
                    let cmd_str = cmd.iter()
                        .map(|arg| arg.to_string_lossy())
                        .collect::<Vec<_>>()
                        .join(" ")
                        .to_lowercase();

                    let query_match = match query_port {
                        Some(qp) if qp > 0 => {
                            cmd_str.contains(&format!("queryport={}", qp))
                                || cmd_str.contains(&format!("?queryport={}", qp))
                                || cmd_str.contains(&format!("-queryport={}", qp))
                        }
                        _ => false,
                    };

                    let game_match = match game_port {
                        Some(gp) if gp > 0 => {
                            cmd_str.contains(&format!("port={}", gp))
                                || cmd_str.contains(&format!("?port={}", gp))
                                || cmd_str.contains(&format!("-port={}", gp))
                        }
                        _ => false,
                    };

                    if query_match || game_match {
                        println!("  🎯 [Handoff] Found server PID {} matching unique port (query: {:?}, game: {:?})", pid_u32, query_port, game_port);
                        return Some(pid_u32);
                    }
                }
            }
        }
    }

    // 4. Windows Fallback: Check UDP port listener via netstat if query_port or game_port is known
    #[cfg(target_os = "windows")]
    if query_port.is_some() || game_port.is_some() {
        let mut target_ports = Vec::new();
        if let Some(qp) = query_port {
            if qp > 0 { target_ports.push(qp); }
        }
        if let Some(gp) = game_port {
            if gp > 0 { target_ports.push(gp); }
        }

        if !target_ports.is_empty() {
            if let Some(output) = run_command_output_with_timeout(
                Command::new("netstat")
                    .args(["-ano", "-p", "UDP"])
                    .no_window(),
                OS_CMD_TIMEOUT,
            ) {
                let stdout = String::from_utf8_lossy(&output.stdout);
                for line in stdout.lines() {
                    let parts: Vec<&str> = line.split_whitespace().collect();
                    if parts.len() >= 4 && parts[0].eq_ignore_ascii_case("UDP") {
                        // Extract port strictly from Local Address (parts[1])
                        let local_addr = parts[1];
                        if let Some(port) = local_addr.rsplit(':').next().and_then(|p| p.parse::<u16>().ok()) {
                            if target_ports.contains(&port) {
                                if let Some(pid) = parts.last().and_then(|p| p.parse::<u32>().ok()) {
                                    if pid > 4 && !is_excluded(pid) {
                                        // CRITICAL VERIFICATION: Ensure the listening process is ACTUALLY an ARK server process
                                        // and matches this server's installation path if specified
                                        let is_ark = if let Some(proc) = sys.process(sysinfo::Pid::from_u32(pid)) {
                                            let name = proc.name().to_string_lossy();
                                            (is_target_proc(&name) || is_loader_proc(&name)) && {
                                                if !norm_install.is_empty() {
                                                    let exe_match = proc.exe().map_or(false, |e| {
                                                        let ne = normalize_path(&e.to_string_lossy());
                                                        path_is_in_install_dir(&ne, &norm_install)
                                                    });
                                                    let cwd_match = proc.cwd().map_or(false, |c| {
                                                        let nc = normalize_path(&c.to_string_lossy());
                                                        path_is_in_install_dir(&nc, &norm_install)
                                                    });
                                                    exe_match || cwd_match
                                                } else {
                                                    true
                                                }
                                            }
                                        } else {
                                            if let Some(task_out) = run_command_output_with_timeout(
                                                Command::new("tasklist")
                                                    .args(["/FI", &format!("PID eq {}", pid), "/FO", "CSV", "/NH"])
                                                    .no_window(),
                                                OS_CMD_TIMEOUT,
                                            ) {
                                                let task_str = String::from_utf8_lossy(&task_out.stdout).to_lowercase();
                                                is_ark_executable_name(&task_str)
                                            } else {
                                                false
                                            }
                                        };

                                        if is_ark {
                                            println!("  🎯 [Handoff] Found verified ARK server PID {} listening on UDP port {}", pid, port);
                                            return Some(pid);
                                        } else {
                                            println!("  🛡️ [Handoff] Ignoring non-ARK/non-matching process PID {} listening on UDP port {}", pid, port);
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // 5. Windows Native Image Path Snapshot & Non-Ambiguous Fallback
    // If ports aren't bound yet (UE5 is initializing during early startup) or command line couldn't distinguish:
    // Check all running server processes whose executable binary is inside this server's Win64 install path.
    #[cfg(target_os = "windows")]
    if !norm_install.is_empty() {
        let image_matches = find_process_by_image_path_snapshot(&norm_install, is_ase, excluded_slice);
        if image_matches.len() == 1 {
            let candidate_pid = image_matches[0];
            let port_conflict = sys.process(sysinfo::Pid::from_u32(candidate_pid)).map_or(false, |proc| {
                let cmd_str = proc.cmd().iter().map(|a| a.to_string_lossy()).collect::<Vec<_>>().join(" ");
                cmdline_conflicts_with_ports(&cmd_str, query_port, game_port)
            });
            if !port_conflict {
                println!("  🎯 [Handoff] Found unambiguous server PID {} matching install path {:?}", candidate_pid, norm_install);
                return Some(candidate_pid);
            } else {
                println!("  🛡️ [Handoff] Ignoring PID {} in {:?} because its CLI ports belong to another server.", candidate_pid, norm_install);
            }
        } else if image_matches.len() > 1 {
            // Multiple instances in this directory — try to match by command line ports
            for &cpid in &image_matches {
                if let Some(proc) = sys.process(sysinfo::Pid::from_u32(cpid)) {
                    let cmd_str = proc.cmd().iter().map(|a| a.to_string_lossy()).collect::<Vec<_>>().join(" ").to_lowercase();
                    if let Some(qp) = query_port {
                        if qp > 0 && (cmd_str.contains(&format!("queryport={}", qp)) || cmd_str.contains(&format!("?queryport={}", qp))) {
                            println!("  🎯 [Handoff] Found server PID {} matching query port {}", cpid, qp);
                            return Some(cpid);
                        }
                    }
                    if let Some(gp) = game_port {
                        if gp > 0 && (cmd_str.contains(&format!("port={}", gp)) || cmd_str.contains(&format!("?port={}", gp))) {
                            println!("  🎯 [Handoff] Found server PID {} matching game port {}", cpid, gp);
                            return Some(cpid);
                        }
                    }
                }
            }
        }
    }

    // Generic fallback for non-Windows or when snapshot didn't find candidates
    if !norm_install.is_empty() {
        let mut candidates = Vec::new();
        for (pid, process) in sys.processes() {
            let pid_u32 = pid.as_u32();
            if is_excluded(pid_u32) {
                continue;
            }
            let name = process.name().to_string_lossy();
            if is_target_proc(&name) || is_loader_proc(&name) {
                let mut path_matches = false;
                if let Some(exe_path) = process.exe() {
                    let norm_exe = normalize_path(&exe_path.to_string_lossy());
                    if path_is_in_install_dir(&norm_exe, &norm_install) {
                        path_matches = true;
                    }
                }
                if !path_matches {
                    if let Some(cwd_path) = process.cwd() {
                        let norm_cwd = normalize_path(&cwd_path.to_string_lossy());
                        if path_is_in_install_dir(&norm_cwd, &norm_install) {
                            path_matches = true;
                        }
                    }
                }
                if path_matches {
                    let cmd_str = process.cmd().iter().map(|a| a.to_string_lossy()).collect::<Vec<_>>().join(" ");
                    if !cmdline_conflicts_with_ports(&cmd_str, query_port, game_port) {
                        candidates.push(pid_u32);
                    }
                }
            }
        }

        if candidates.len() == 1 {
            println!("  🎯 [Handoff] Found unambiguous server PID {} matching install path {:?}", candidates[0], norm_install);
            return Some(candidates[0]);
        } else if candidates.len() > 1 {
            println!("  ⚠️ [Handoff] Multiple running server processes ({:?}) found in {:?} — skipping ambiguous adoption.", candidates, norm_install);
        }
    }

    None
}

struct ServerProcess {
    child: Option<Child>,
    pid: u32,
    start_time: Option<u64>,
    install_path: PathBuf,
    server_type: String,
    stop_flag: Arc<AtomicBool>,
    query_port: u16,
    started_at: std::time::Instant,
    is_online: bool,
    ip_address: Option<String>,
    startup_confirmed: Arc<AtomicBool>,
    has_been_online: bool,
    game_port: u16,
    is_loader: bool,
}

/// The background monitor and the Stop command can both observe the same exit.
/// Only the observer that removes the matching PID may consume its stop reason.
/// Take the reason lock first, then the process lock, and do no I/O under either.
/// An unconditional cleanup (no expected PID) also clears an untracked stop.
fn take_tracked_exit(
    processes: &Mutex<HashMap<i64, ServerProcess>>,
    reasons: &Mutex<HashMap<i64, StopReason>>,
    id: i64,
    expected_pid: Option<u32>,
) -> Option<(ServerProcess, Option<StopReason>)> {
    let mut reasons = reasons.lock().unwrap_or_else(|e| e.into_inner());
    let mut processes = processes.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(pid) = expected_pid {
        if processes.get(&id)?.pid != pid {
            return None;
        }
    }
    let reason = reasons.remove(&id);
    let process = processes.remove(&id)?;
    process.stop_flag.store(true, Ordering::SeqCst);
    Some((process, reason))
}

pub struct ProcessManager {
    processes: Arc<Mutex<HashMap<i64, ServerProcess>>>,
    app_handle: AppHandle,
    /// Tracks the pending stop reason for each server (set before kill, cleared after)
    pending_stop_reasons: Arc<Mutex<HashMap<i64, StopReason>>>,
}

#[derive(Clone, Serialize)]
pub struct ServerStatusEvent {
    pub server_id: i64,
    pub status: String,
    pub is_ase: bool,
    pub server_type: &'static str,
}

impl ServerStatusEvent {
    pub fn from_signed_id(raw_id: i64, status: impl Into<String>) -> Self {
        let is_ase = raw_id < 0;
        Self {
            server_id: raw_id.abs(),
            status: status.into(),
            is_ase,
            server_type: if is_ase { "ASE" } else { "ASA" },
        }
    }
}

#[derive(Clone, Serialize)]
pub struct ServerStartupProgressEvent {
    pub server_id: i64,
    pub elapsed_seconds: u64,
    pub startup_confirmed: bool,
}

impl ProcessManager {
    pub fn new(app_handle: AppHandle) -> Self {
        let processes = Arc::new(Mutex::new(HashMap::new()));
        let pending_stop_reasons = Arc::new(Mutex::new(HashMap::new()));
        let pm = ProcessManager {
            processes: processes.clone(),
            app_handle: app_handle.clone(),
            pending_stop_reasons: pending_stop_reasons.clone(),
        };

        // Start background monitoring thread
        let monitor_processes = processes.clone();
        let monitor_handle = app_handle.clone();

        let monitor_stop_reasons = pending_stop_reasons.clone();
        std::thread::spawn(move || {
            let mut tick_counter: u32 = 0;
            let mut monitor_sys = sysinfo::System::new();
            loop {
                std::thread::sleep(std::time::Duration::from_secs(3)); // Check every 3s
                tick_counter = tick_counter.wrapping_add(1);

                // Collect servers that need querying (running processes) without holding `processes`
                // across blocking OS commands, sleeps, `pending_stop_reasons`, or `state.db` locks.
                let stopping_ids_snapshot: std::collections::HashSet<i64> = monitor_stop_reasons
                    .lock()
                    .map(|r| r.keys().copied().collect())
                    .unwrap_or_default();

                struct HandoffProbe {
                    id: i64,
                    exit_code: i32,
                    install_path: PathBuf,
                    server_type: String,
                    old_pid: u32,
                    query_port: u16,
                    game_port: u16,
                    other_pids: Vec<u32>,
                }

                struct PidProbe {
                    id: i64,
                    pid: u32,
                    start_time: Option<u64>,
                    install_path: PathBuf,
                    server_type: String,
                    query_port: u16,
                    game_port: u16,
                    other_pids: Vec<u32>,
                    is_stopping: bool,
                }

                struct ExitedProbe {
                    id: i64,
                    expected_pid: Option<u32>,
                    exit_code: i32,
                }

                struct SwappedPid {
                    id: i64,
                    old_pid: u32,
                    new_pid: u32,
                    clear_child_and_loader: bool,
                }

                let mut servers_to_query: Vec<(i64, String, u16)> = Vec::new();
                let mut handoff_probes: Vec<HandoffProbe> = Vec::new();
                let mut pid_probes: Vec<PidProbe> = Vec::new();
                let mut direct_exits: Vec<ExitedProbe> = Vec::new();

                // 1A. Fast in-memory snapshot of active processes (no blocking OS calls or DB locks).
                {
                    let mut p_lock = monitor_processes.lock().unwrap_or_else(|e| e.into_inner());
                    let current_server_pids: Vec<(i64, u32)> =
                        p_lock.iter().map(|(&sid, p)| (sid, p.pid)).collect();

                    for (id, proc) in p_lock.iter_mut() {
                        let other_pids: Vec<u32> = current_server_pids
                            .iter()
                            .filter(|(sid, _)| sid != id)
                            .map(|(_, pid)| *pid)
                            .collect();
                        let is_stopping_server = stopping_ids_snapshot.contains(id);

                        if let Some(ref mut child) = proc.child {
                            match child.try_wait() {
                                Ok(Some(status)) => {
                                    let status_code = status.code().unwrap_or(-1);
                                    if proc.is_loader && !is_stopping_server {
                                        handoff_probes.push(HandoffProbe {
                                            id: *id,
                                            exit_code: status_code,
                                            install_path: proc.install_path.clone(),
                                            server_type: proc.server_type.clone(),
                                            old_pid: proc.pid,
                                            query_port: proc.query_port,
                                            game_port: proc.game_port,
                                            other_pids,
                                        });
                                    } else {
                                        direct_exits.push(ExitedProbe {
                                            id: *id,
                                            expected_pid: Some(proc.pid),
                                            exit_code: status_code,
                                        });
                                    }
                                }
                                Ok(None) => {
                                    let query_ip = proc.ip_address.clone().unwrap_or_else(|| "127.0.0.1".to_string());
                                    servers_to_query.push((*id, query_ip, proc.query_port));
                                }
                                Err(e) => {
                                    println!("  ❌ Monitor failed to check server {}: {}", id, e);
                                }
                            }
                        } else {
                            pid_probes.push(PidProbe {
                                id: *id,
                                pid: proc.pid,
                                start_time: proc.start_time,
                                install_path: proc.install_path.clone(),
                                server_type: proc.server_type.clone(),
                                query_port: proc.query_port,
                                game_port: proc.game_port,
                                other_pids,
                                is_stopping: is_stopping_server,
                            });
                        }
                    }
                } // `p_lock` released before any sleep, sysinfo, tasklist/netstat, or DB work

                // 1B. Resolve loader handoffs & PID liveness off-lock.
                let mut swaps: Vec<SwappedPid> = Vec::new();
                let mut alive_pid_ids: Vec<i64> = Vec::new();
                let mut all_exits: Vec<ExitedProbe> = direct_exits;

                for probe in handoff_probes {
                    let mut handoff_pid = None;
                    for _ in 0..10 {
                        let stopped_now = monitor_stop_reasons
                            .lock()
                            .map(|r| r.contains_key(&probe.id))
                            .unwrap_or(false);
                        if stopped_now {
                            break;
                        }
                        if let Some(new_pid) = find_game_server_pid_by_install_path(
                            &probe.install_path.to_string_lossy(),
                            &probe.server_type,
                            Some(probe.old_pid),
                            Some(probe.query_port),
                            Some(probe.game_port),
                            Some(&probe.other_pids),
                        ) {
                            if !probe.other_pids.contains(&new_pid) {
                                handoff_pid = Some(new_pid);
                                break;
                            }
                        }
                        std::thread::sleep(std::time::Duration::from_millis(250));
                    }

                    if let Some(new_pid) = handoff_pid {
                        swaps.push(SwappedPid {
                            id: probe.id,
                            old_pid: probe.old_pid,
                            new_pid,
                            clear_child_and_loader: true,
                        });
                    } else {
                        all_exits.push(ExitedProbe {
                            id: probe.id,
                            expected_pid: Some(probe.old_pid),
                            exit_code: probe.exit_code,
                        });
                    }
                }

                for probe in pid_probes {
                    use crate::services::lifecycle_coordinator::{
                        log_event, probe_pid_with_sysinfo, ProcessProbeStatus,
                    };
                    let expected_exes: &[&str] = if probe.server_type == "ASE" {
                        &["shootergame", "serverapiloader"]
                    } else {
                        &["arkascendedserver", "asaapiloader"]
                    };
                    let observation = probe_pid_with_sysinfo(
                        &mut monitor_sys,
                        probe.pid,
                        probe.start_time,
                        expected_exes,
                    );
                    let mut is_alive = match &observation {
                        ProcessProbeStatus::Running { .. } => true,
                        ProcessProbeStatus::QueryUnavailable(reason) => {
                            // Never misclassify a transient process query error as a crash or exit.
                            log_event(
                                "SERVER",
                                "WARN",
                                Some(probe.id),
                                &[
                                    ("operation", "process_probe"),
                                    ("pid", &probe.pid.to_string()),
                                    ("result", "process_query_failed"),
                                    ("reason", reason),
                                ],
                            );
                            alive_pid_ids.push(probe.id);
                            continue;
                        }
                        ProcessProbeStatus::IdentityMismatch {
                            pid,
                            expected_start,
                            actual_start,
                        } => {
                            log_event(
                                "SERVER",
                                "WARN",
                                Some(probe.id),
                                &[
                                    ("operation", "process_probe"),
                                    ("pid", &pid.to_string()),
                                    ("expected_start", &expected_start.to_string()),
                                    ("actual_start", &actual_start.to_string()),
                                    ("result", "pid_reuse_detected"),
                                ],
                            );
                            false
                        }
                        ProcessProbeStatus::ConfirmedExited => false,
                    };

                    let stopped_now = probe.is_stopping
                        || monitor_stop_reasons
                            .lock()
                            .map(|r| r.contains_key(&probe.id))
                            .unwrap_or(false);
                    let mut rediscovered_pid = None;

                    if !is_alive && !stopped_now {
                        if let Some(new_pid) = find_game_server_pid_by_install_path(
                            &probe.install_path.to_string_lossy(),
                            &probe.server_type,
                            None,
                            Some(probe.query_port),
                            Some(probe.game_port),
                            Some(&probe.other_pids),
                        ) {
                            if !probe.other_pids.contains(&new_pid) {
                                rediscovered_pid = Some(new_pid);
                                is_alive = true;
                            }
                        }
                    }

                    if let Some(new_pid) = rediscovered_pid {
                        swaps.push(SwappedPid {
                            id: probe.id,
                            old_pid: probe.pid,
                            new_pid,
                            clear_child_and_loader: false,
                        });
                    } else if is_alive {
                        alive_pid_ids.push(probe.id);
                    } else {
                        all_exits.push(ExitedProbe {
                            id: probe.id,
                            expected_pid: Some(probe.pid),
                            exit_code: -1,
                        });
                    }
                }

                // 1C. Briefly re-lock `processes` to apply swaps and add live servers to the query list.
                let mut db_pid_updates: Vec<(i64, u32, String)> = Vec::new();

                {
                    let mut p_lock = monitor_processes.lock().unwrap_or_else(|e| e.into_inner());

                    for swap in swaps {
                        if let Some(proc) = p_lock.get_mut(&swap.id) {
                            if proc.pid == swap.old_pid {
                                if swap.clear_child_and_loader {
                                    println!(
                                        "  🔄 [Handoff] Monitor: Handoff detected for server {}! Swapping tracking to PID {}.",
                                        swap.id, swap.new_pid
                                    );
                                    proc.pid = swap.new_pid;
                                    proc.child = None;
                                    proc.is_loader = false;
                                    db_pid_updates.push((swap.id, swap.new_pid, proc.server_type.clone()));
                                } else {
                                    println!(
                                        "  🔄 [Handoff] Monitor: Re-discovered running server {} with PID {}",
                                        swap.id, swap.new_pid
                                    );
                                    proc.pid = swap.new_pid;
                                }
                                let query_ip = proc.ip_address.clone().unwrap_or_else(|| "127.0.0.1".to_string());
                                servers_to_query.push((swap.id, query_ip, proc.query_port));
                            }
                        }
                    }

                    for alive_id in alive_pid_ids {
                        if let Some(proc) = p_lock.get(&alive_id) {
                            let query_ip = proc.ip_address.clone().unwrap_or_else(|| "127.0.0.1".to_string());
                            servers_to_query.push((alive_id, query_ip, proc.query_port));
                        }
                    }

                } // Lock released

                // 1D. Persist handoff PID updates and emit exit lifecycle events off-lock.
                if !db_pid_updates.is_empty() {
                    if let Some(state) = monitor_handle.try_state::<AppState>() {
                        if let Ok(db) = state.db.lock() {
                            if let Ok(conn) = db.get_connection() {
                                for (id, new_pid, server_type) in &db_pid_updates {
                                    let table = if server_type == "ASE" { "ase_servers" } else { "servers" };
                                    let _ = conn.execute(
                                        &format!("UPDATE {} SET process_id = ?1 WHERE id = ?2", table),
                                        rusqlite::params![new_pid, *id],
                                    );
                                }
                            }
                        }
                        if let Some(guardian) = monitor_handle.try_state::<crate::services::guardian::GuardianState>() {
                            for (server_id, new_pid, server_type) in db_pid_updates {
                                let guardian_inner = guardian.0.clone();
                                let app_clone = monitor_handle.clone();
                                let key = if server_type == "ASE" { -server_id.abs() } else { server_id };
                                let stop_reasons_ref = monitor_stop_reasons.clone();
                                tauri::async_runtime::spawn(async move {
                                    if stop_reasons_ref
                                        .lock()
                                        .map(|r| r.contains_key(&server_id) || r.contains_key(&key))
                                        .unwrap_or(false)
                                    {
                                        return;
                                    }
                                    let guard = guardian_inner.lock().await;
                                    guard.update_handoff_or_adopted_pid(app_clone, key, new_pid).await;
                                });
                            }
                        }
                    }
                }

                let mut crashed_servers: Vec<(i64, i32, u16, Option<String>, bool, bool)> = Vec::new();
                for exit in all_exits {
                    let id = exit.id;
                    let status_code = exit.exit_code;
                    let Some((proc, stop_reason)) = take_tracked_exit(
                        &monitor_processes, &monitor_stop_reasons, id, exit.expected_pid,
                    ) else {
                        continue;
                    };
                    let uptime = proc.started_at.elapsed().as_secs();
                    let is_authorized = stop_reason.is_some();
                    let reason_str = stop_reason
                        .as_ref()
                        .map(|r| format!("{}", r))
                        .unwrap_or_else(|| "UNAUTHORIZED_TERMINATION".to_string());

                    println!(
                        "  [LIFECYCLE] Server {} exited | code: {} | uptime: {}s | reason: {}",
                        id, status_code, uptime, reason_str
                    );

                    let _ = monitor_handle.emit(
                        "server-lifecycle-event",
                        ServerLifecycleEvent {
                            server_id: id,
                            event: if is_authorized { "STOP".to_string() } else { "CRASH".to_string() },
                            reason: Some(reason_str),
                            exit_code: Some(status_code),
                            uptime_seconds: Some(uptime),
                            timestamp: chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string(),
                        },
                    );

                    crashed_servers.push((id, status_code, proc.query_port, proc.ip_address, proc.has_been_online, is_authorized));
                }

                // 2. Query Servers (Slow, NO lock)
                let startup_timeout_limit = if let Some(state) = monitor_handle.try_state::<AppState>() {
                    fetch_startup_timeout_limit(&state.db)
                } else {
                    1200
                };
                let mut status_updates: Vec<(i64, String)> = Vec::new();
                let mut progress_events: Vec<ServerStartupProgressEvent> = Vec::new();
                let mut timeout_candidates: Vec<(i64, u16, u32, u64)> = Vec::new();

                for (id, ip, port) in servers_to_query {
                    let mut is_reachable_query = network::query_server(&ip, port);

                    // Fallback: If query failed and IP is not localhost, try localhost
                    if !is_reachable_query && ip != "127.0.0.1" && ip != "0.0.0.0" {
                        is_reachable_query = network::query_server("127.0.0.1", port);
                        if is_reachable_query {
                            println!("  ⚠️ Server {} reachable on localhost (fallback) but not on configured IP {}", id, ip);
                        }
                    }

                    // Briefly re-acquire `processes` ONLY for fast in-memory state updates (no DB or OS calls).
                    {
                        let mut p_lock = monitor_processes.lock().unwrap_or_else(|e| e.into_inner());

                        if let Some(proc) = p_lock.get_mut(&id) {
                            let startup_confirmed = proc.startup_confirmed.load(Ordering::Relaxed);
                            let is_reachable = is_reachable_query || startup_confirmed;

                            if is_reachable && !proc.is_online {
                                println!(
                                    "  🟢 Server {} detected ONLINE (Reachable: {}, Startup Logs: {})",
                                    id, is_reachable_query, startup_confirmed
                                );
                                proc.is_online = true;
                                proc.has_been_online = true;
                                status_updates.push((id, "online".to_string()));
                                if !startup_confirmed {
                                    proc.startup_confirmed.store(true, Ordering::SeqCst);
                                }
                            } else if !is_reachable && proc.is_online && !startup_confirmed {
                                println!("  ⚠️ Server {} lost connection and startup not confirmed", id);
                                proc.is_online = false;
                                status_updates.push((id, "running".to_string()));
                            }

                            if !proc.has_been_online {
                                let uptime_secs = proc.started_at.elapsed().as_secs();
                                if uptime_secs % 30 == 0 {
                                    progress_events.push(ServerStartupProgressEvent {
                                        server_id: id,
                                        elapsed_seconds: uptime_secs,
                                        startup_confirmed: proc.startup_confirmed.load(Ordering::Relaxed),
                                    });
                                }

                                let timeout_limit = if proc.startup_confirmed.load(Ordering::Relaxed) {
                                    3600
                                } else {
                                    startup_timeout_limit
                                };

                                if uptime_secs > timeout_limit {
                                    timeout_candidates.push((id, proc.query_port, proc.pid, uptime_secs));
                                } else if uptime_secs > 300 && uptime_secs % 60 == 0 {
                                    println!("  ⏳ Server {} still starting... ({}s)", id, uptime_secs);
                                }
                            }
                        }
                    } // `p_lock` released before events, DB writes, or timeout process termination
                }

                for evt in progress_events {
                    let _ = monitor_handle.emit("server-startup-progress", evt);
                }

                // Resolve startup timeout candidates off-lock.
                for (id, query_port, pid, uptime_secs) in timeout_candidates {
                    let final_check_reachable = crate::services::network::query_server("127.0.0.1", query_port);
                    // A slow save can temporarily stop responding to queries. Never
                    // escalate an intentional Stop to a startup-timeout kill.
                    if monitor_handle.try_state::<crate::commands::rcon::RconState>()
                        .is_some_and(|rcon| rcon.0.is_shutting_down(id))
                        || !monitor_processes.lock().unwrap_or_else(|e| e.into_inner())
                            .get(&id).is_some_and(|proc| proc.pid == pid)
                    {
                        continue;
                    }
                    if final_check_reachable {
                        println!(
                            "  ✅ [LIFECYCLE] Server {} passed FINAL reachability check at {}s — marking online instead of killing.",
                            id, uptime_secs
                        );
                        {
                            let mut p_lock = monitor_processes.lock().unwrap_or_else(|e| e.into_inner());
                            if let Some(proc) = p_lock.get_mut(&id) {
                                proc.startup_confirmed.store(true, Ordering::SeqCst);
                                proc.is_online = true;
                                proc.has_been_online = true;
                            }
                        }
                        status_updates.push((id, "online".to_string()));
                    } else {
                        println!(
                            "  [LIFECYCLE] Server {} STARTUP_TIMEOUT after {}s (final check also failed). Killing process.",
                            id, uptime_secs
                        );
                        {
                            let mut reasons = monitor_stop_reasons.lock().unwrap_or_else(|e| e.into_inner());
                            reasons.insert(id, StopReason::StartupTimeout);
                        }
                        let _ = kill_ark_pid_if_verified(pid, id, "SAFETY");

                        let child_to_kill = {
                            let mut p_lock = monitor_processes.lock().unwrap_or_else(|e| e.into_inner());
                            p_lock.get_mut(&id).and_then(|proc| proc.child.take())
                        };
                        if let Some(mut child) = child_to_kill {
                            let _ = child.kill();
                            let _ = child.wait();
                        }

                        if let Some(state) = monitor_handle.try_state::<AppState>() {
                            if let Ok(db) = state.db.lock() {
                                if let Ok(conn) = db.get_connection() {
                                    let _ = conn.execute(
                                        "UPDATE servers SET status = 'startup_timeout' WHERE id = ?1",
                                        rusqlite::params![id],
                                    );
                                } else {
                                    println!("  ❌ get_connection Failed format for timeout Server {}", id);
                                }
                            } else {
                                println!("  ❌ db.lock Failed for timeout Server {}", id);
                            }
                        } else {
                            println!("  ❌ try_state Failed for timeout Server {}", id);
                        }

                        let _ = monitor_handle.emit(
                            "server-status-change",
                            ServerStatusEvent::from_signed_id(id, "startup_timeout"),
                        );
                        let server_name = get_server_name(&monitor_handle, id);
                        let source = if id < 0 { "ASE" } else { "ASA" };
                        let route = if id < 0 { "/ase/servers" } else { "/servers" }.to_string();
                        crate::services::notifications::NotificationService::dispatch(
                            &monitor_handle,
                            crate::services::notifications::NotificationDispatch {
                                title: &format!("Startup Timeout — {}", server_name),
                                message: "Server exceeded configured startup timeout and was halted.",
                                category: "server",
                                severity: "critical",
                                source,
                                server_id: Some(id.abs()),
                                server_name: Some(server_name),
                                action_route: Some(route),
                                force_os_notification: false,
                            },
                        );
                    }
                }

                // Emit status updates for Online/Running toggles and persist in DB off-lock
                for (id, status) in status_updates {
                    let _ = monitor_handle.emit(
                        "server-status-change",
                        ServerStatusEvent::from_signed_id(id, status.as_str()),
                    );
                    // Update DB status to persist "online" vs "running" in a tight lock scope.
                    // Never call get_server_name() or NotificationService::dispatch() while holding
                    // `state.db.lock()` (non-reentrant std::sync::Mutex -> guaranteed self-deadlock!).
                    let (db_updated, online_server_name) = if let Some(state) = monitor_handle.try_state::<AppState>() {
                        if let Ok(db) = state.db.lock() {
                            if let Ok(conn) = db.get_connection() {
                                let table = if id < 0 { "ase_servers" } else { "servers" };
                                let db_id = id.abs();
                                let update_sql = format!("UPDATE {} SET status = ?1 WHERE id = ?2", table);
                                match conn.execute(&update_sql, rusqlite::params![status, db_id]) {
                                    Ok(_) => {
                                        let name = if status == "online" {
                                            let select_sql = format!("SELECT name FROM {} WHERE id = ?1", table);
                                            conn.query_row(&select_sql, [db_id], |row| row.get::<_, String>(0))
                                                .ok()
                                        } else {
                                            None
                                        };
                                        (true, name)
                                    }
                                    Err(e) => {
                                        println!("  ❌ DB Update Failed for Server {}: {}", id, e);
                                        (false, None)
                                    }
                                }
                            } else {
                                println!("  ❌ Failed to get DB connection for status update");
                                (false, None)
                            }
                        } else {
                            println!("  ❌ Failed to lock DB for status update");
                            (false, None)
                        }
                    } else {
                        println!("  ❌ Failed to get AppState for status update");
                        (false, None)
                    };

                    if db_updated {
                        println!("  ✅ DB Updated: Server {} -> {}", id, status);
                        if status == "online" {
                            let app_handle_clone = monitor_handle.clone();
                            let online_name = online_server_name
                                .unwrap_or_else(|| format!("Server #{}", id.abs()));
                            let online_src = if id < 0 { "ASE" } else { "ASA" };
                            let online_route = if id < 0 { "/ase/servers" } else { "/servers" }.to_string();
                            crate::services::notifications::NotificationService::dispatch(
                                &monitor_handle,
                                crate::services::notifications::NotificationDispatch {
                                    title: &format!("Server Online — {}", online_name),
                                    message: "Server is online and ready for players.",
                                    category: "server",
                                    severity: "success",
                                    source: online_src,
                                    server_id: Some(id.abs()),
                                    server_name: Some(online_name),
                                    action_route: Some(online_route),
                                    force_os_notification: false,
                                },
                            );
                            tauri::async_runtime::spawn(async move {
                                crate::services::scheduler::SchedulerService::run_online_tasks(&app_handle_clone, id).await;
                            });
                        }
                    }
                }

                // Now process crashed servers without holding the lock
                for (id, exit_code, query_port, ip_address, has_been_online, is_authorized) in crashed_servers {
                    // Slow queries of other servers may outlast a complete restart.
                    if monitor_processes.lock().unwrap_or_else(|e| e.into_inner()).contains_key(&id) {
                        continue;
                    }
                    // Determine status based on exit code and authorization
                    // Exit code 0 = normal stop, anything else = crash/error
                    // CRITICAL UE5 (ARK ASA) process handoff check:
                    // If the parent/launcher process exited (even with code 0 or 1), but the actual
                    // game server is still active (reachable on query port or port is still bound),
                    // this is an authorized process handoff, NOT a crash/stop.
                    // Cross-check Guardian stopping mark, active lifecycle operation, and persisted
                    // DB status off-lock so an intentional shutdown (including under lock contention)
                    // is never misclassified as 'crashed'.
                    let active_op_is_stopping = matches!(
                        crate::services::lifecycle_coordinator::active_operation(id),
                        Some(crate::services::lifecycle_coordinator::OperationKind::Stopping)
                            | Some(crate::services::lifecycle_coordinator::OperationKind::Restarting)
                    );
                    let guardian_is_stopping = monitor_handle
                        .try_state::<crate::services::guardian::GuardianState>()
                        .map(|g| {
                            let inner = g.0.clone();
                            tauri::async_runtime::block_on(async move {
                                tokio::time::timeout(
                                    std::time::Duration::from_millis(250),
                                    async {
                                        let svc = inner.lock().await;
                                        svc.is_stopping(id).await
                                    },
                                )
                                .await
                                .unwrap_or(false)
                            })
                        })
                        .unwrap_or(false);
                    let db_already_stopped = monitor_handle
                        .try_state::<AppState>()
                        .and_then(|st| st.db.lock().ok().and_then(|db| {
                            db.get_connection().ok().and_then(|conn| {
                                let table = if id < 0 { "ase_servers" } else { "servers" };
                                conn.query_row(
                                    &format!("SELECT status FROM {table} WHERE id = ?1"),
                                    [id.abs()],
                                    |r| r.get::<_, String>(0),
                                )
                                .ok()
                                .map(|s| s.eq_ignore_ascii_case("stopped"))
                            })
                        }))
                        .unwrap_or(false);
                    let treated_as_authorized = is_authorized || active_op_is_stopping || guardian_is_stopping || db_already_stopped;

                    let status = if treated_as_authorized {
                        "stopped"
                    } else if exit_code == 0 {
                        // Exit code 0 is STATUS_SUCCESS. It is NEVER a crash!
                        // Even if unauthorized, a process terminating with code 0 is a clean stop or launcher handoff.
                        println!("  ℹ️ Server {} exited cleanly with code 0. Status: stopped (not crashed).", id);
                        "stopped"
                    } else {
                        // Check if the server is still reachable (child process took over)
                        let query_ip = ip_address.as_deref().unwrap_or("127.0.0.1");
                        let still_reachable = network::query_server(query_ip, query_port)
                            || network::query_server("127.0.0.1", query_port);

                        // Also check if ArkAscendedServer.exe is still using our ports
                        let port_still_bound = network::is_port_in_use(query_port);

                        if still_reachable {
                            println!(
                                "  ✅ [UE5-FIX] Server {} exited (code {}) but server is STILL REACHABLE on port {}. Not a crash/stop — UE5 process handoff. Keeping ONLINE.",
                                id, exit_code, query_port
                            );
                            "online" // Server is alive and responding, keep it online
                        } else if port_still_bound {
                            println!(
                                "  ⚠️ [UE5-FIX] Server {} exited (code {}) but port {} is still bound. Server still running — keeping ONLINE.",
                                id, exit_code, query_port
                            );
                            "online" // Port is in use, server process still alive
                        } else {
                            println!(
                                "  💥 Server {} genuinely crashed / exited unexpectedly (code {}, port {} free, has_been_online: {}).",
                                id, exit_code, query_port, has_been_online
                            );
                            "crashed"
                        }
                    };

                    println!(
                        "  📢 Server {} status changed to '{}' (exit code: {})",
                        id, status, exit_code
                    );

                    // Send Discord webhook ONLY for genuine unexpected crashes
                    if status == "crashed" && !treated_as_authorized {
                        let wh_handle = monitor_handle.clone();
                        tauri::async_runtime::spawn(async move {
                            let name = get_server_name(&wh_handle, id);
                            send_discord_webhook(
                                &wh_handle,
                                "serverCrash",
                                DiscordEmbed::server_crashed(&name, exit_code),
                            ).await;
                        });
                    }

                    // Emit status change event
                    let _ = monitor_handle.emit(
                        "server-status-change",
                        ServerStatusEvent::from_signed_id(id, status),
                    );

                    // Update database status
                    if let Some(state) = monitor_handle.try_state::<AppState>() {
                        if let Ok(db) = state.db.lock() {
                            if let Ok(conn) = db.get_connection() {
                                let mut db_status = status.to_string();
                                let table = if id < 0 { "ase_servers" } else { "servers" };
                                let actual_id = id.abs();
                                
                                // CRITICAL FIX: If the server was killed due to startup timeout, do NOT overwrite the status with "stopped" or "crashed".
                                // We check the current status in DB first.
                                let current_db_status: Result<String, _> = conn.query_row(
                                    &format!("SELECT status FROM {} WHERE id = ?1", table),
                                    [actual_id],
                                    |row| row.get(0),
                                );

                                if let Ok(current) = current_db_status {
                                    if current == "startup_timeout" {
                                        println!("  ⚠️ Server {} was marked as startup_timeout, preserving that status instead of {}", id, db_status);
                                        db_status = "startup_timeout".to_string();
                                    }
                                }

                                match conn.execute(
                                    &format!("UPDATE {} SET status = ?1, process_id = NULL WHERE id = ?2", table),
                                    rusqlite::params![db_status, actual_id],
                                ) {
                                    Ok(_) => {
                                        println!(
                                            "  ✅ Database status updated for server {} to '{}' (cleared process_id)",
                                            id, db_status
                                        );
                                    }
                                    Err(e) => {
                                        println!("  ❌ Failed to update database status for server {}: {}", id, e);
                                    }
                                }
                            }
                        }
                    }

                    // Emit a server crash/stop notification event for the UI
                    let _ = monitor_handle.emit(
                        "server_log",
                        ServerLogEvent {
                            server_id: id,
                            line: format!(
                                "[Manager] Server process exited with code {}. Status: {}",
                                exit_code, 
                                status
                            ),
                            is_stderr: exit_code != 0,
                        },
                    );

                    // If server crashed unexpectedly, immediately trigger Guardian auto-recovery
                    if status == "crashed" && !treated_as_authorized {
                        if let Some(guardian_state) = monitor_handle.try_state::<crate::services::guardian::GuardianState>() {
                            let guardian_inner = guardian_state.0.clone();
                            let gh = monitor_handle.clone();
                            let s_id = id;
                            let r_code = exit_code;
                            tauri::async_runtime::spawn(async move {
                                let guard = guardian_inner.lock().await;
                                let reason = format!("Unexpected exit with code {}", r_code);
                                guard.trigger_auto_restart_if_enabled(gh, s_id, &reason).await;
                            });
                        }
                    }

                }

                // Periodic external process adoption check (e.g. servers started via start_server.bat or external folder)
                if tick_counter % 2 == 0 {
                    // Step A: Load candidate server rows under a tight `state.db` lock, then drop DB immediately.
                    type CandidateRow = (i64, String, String, u16, u16, Option<String>, String);
                    let (candidate_asa, candidate_ase): (Vec<CandidateRow>, Vec<CandidateRow>) =
                        if let Some(state) = monitor_handle.try_state::<AppState>() {
                            if let Ok(db) = state.db.lock() {
                                if let Ok(conn) = db.get_connection() {
                                    let asa = conn
                                        .prepare("SELECT id, name, install_path, query_port, game_port, ip_address, status FROM servers WHERE status NOT IN ('starting', 'restarting', 'updating', 'stopping')")
                                        .ok()
                                        .map(|mut s| {
                                            s.query_map([], |row| {
                                                Ok((
                                                    row.get::<_, i64>(0)?,
                                                    row.get::<_, String>(1)?,
                                                    row.get::<_, String>(2)?,
                                                    row.get::<_, u32>(3).unwrap_or(0) as u16,
                                                    row.get::<_, u32>(4).unwrap_or(0) as u16,
                                                    row.get::<_, Option<String>>(5)?,
                                                    row.get::<_, String>(6)?,
                                                ))
                                            })
                                            .map(|iter| iter.filter_map(Result::ok).collect())
                                            .unwrap_or_default()
                                        })
                                        .unwrap_or_default();

                                    let ase = conn
                                        .prepare("SELECT id, name, install_path, query_port, port, ip_address, status FROM ase_servers WHERE status NOT IN ('starting', 'restarting', 'updating', 'stopping')")
                                        .ok()
                                        .map(|mut s| {
                                            s.query_map([], |row| {
                                                Ok((
                                                    row.get::<_, i64>(0)?,
                                                    row.get::<_, String>(1)?,
                                                    row.get::<_, String>(2)?,
                                                    row.get::<_, u32>(3).unwrap_or(0) as u16,
                                                    row.get::<_, u32>(4).unwrap_or(0) as u16,
                                                    row.get::<_, Option<String>>(5)?,
                                                    row.get::<_, String>(6)?,
                                                ))
                                            })
                                            .map(|iter| iter.filter_map(Result::ok).collect())
                                            .unwrap_or_default()
                                        })
                                        .unwrap_or_default();
                                    (asa, ase)
                                } else {
                                    (Vec::new(), Vec::new())
                                }
                            } else {
                                (Vec::new(), Vec::new())
                            }
                        } else {
                            (Vec::new(), Vec::new())
                        };

                    // Step B: Snapshot tracked keys & PIDs under a brief `monitor_processes` lock, then drop it.
                    let (mut active_pids, tracked_keys): (Vec<u32>, std::collections::HashSet<i64>) = {
                        let p_lock = monitor_processes.lock().unwrap_or_else(|e| e.into_inner());
                        (
                            p_lock.values().map(|p| p.pid).collect(),
                            p_lock.keys().copied().collect(),
                        )
                    };

                    // Step C: Run external OS process scans completely OFF-LOCK, collecting state transitions.
                    let mut adopted_entries: Vec<(i64, i64, String, u32, String)> = Vec::new();
                    let mut stale_entries: Vec<(i64, String)> = Vec::new();

                    for (is_ase, candidates) in [(false, candidate_asa), (true, candidate_ase)] {
                        let server_type = if is_ase { "ASE" } else { "ASA" };
                        for (id, name, path, qp, gp, ip, status) in candidates {
                            let track_key = if is_ase { -id } else { id };
                            if tracked_keys.contains(&track_key) {
                                continue;
                            }
                            let is_stopping = monitor_stop_reasons
                                .lock()
                                .map(|r| r.contains_key(&track_key))
                                .unwrap_or(false);
                            if is_stopping {
                                continue;
                            }

                            let q_opt = if qp > 0 { Some(qp) } else { None };
                            let g_opt = if gp > 0 { Some(gp) } else { None };
                            if let Some(pid) = find_game_server_pid_by_install_path(
                                &path,
                                server_type,
                                None,
                                q_opt,
                                g_opt,
                                Some(&active_pids),
                            ) {
                                let inserted = {
                                    let mut p_lock = monitor_processes.lock().unwrap_or_else(|e| e.into_inner());
                                    if p_lock.values().any(|p| p.pid == pid) || p_lock.contains_key(&track_key) {
                                        false
                                    } else {
                                        println!(
                                            "  🎯 [Process Adoption] Found active {} server '{}' (ID: {}, PID: {}). Adopting into Server Manager...",
                                            server_type, name, id, pid
                                        );
                                        p_lock.insert(
                                            track_key,
                                            ServerProcess {
                                                child: None,
                                                pid,
                                                start_time: None,
                                                install_path: std::path::PathBuf::from(&path),
                                                server_type: server_type.to_string(),
                                                stop_flag: Arc::new(AtomicBool::new(false)),
                                                query_port: qp,
                                                started_at: std::time::Instant::now(),
                                                is_online: true,
                                                ip_address: ip,
                                                startup_confirmed: Arc::new(AtomicBool::new(true)),
                                                has_been_online: true,
                                                game_port: gp,
                                                is_loader: false,
                                            },
                                        );
                                        true
                                    }
                                };
                                if inserted {
                                    active_pids.push(pid);
                                    adopted_entries.push((track_key, id, server_type.to_string(), pid, name));
                                } else {
                                    println!(
                                        "  🛡️ [Process Adoption] Refusing to adopt PID {} for {} server '{}' (ID: {}): already owned by another server.",
                                        pid, server_type, name, id
                                    );
                                }
                            } else if status == "online" || status == "running" {
                                stale_entries.push((id, server_type.to_string()));
                            }
                        }
                    }

                    // Step D: Persist adopted & stale status transitions in a clean tight `state.db` lock, then emit events/Guardian updates.
                    if !adopted_entries.is_empty() || !stale_entries.is_empty() {
                        if let Some(state) = monitor_handle.try_state::<AppState>() {
                            if let Ok(db) = state.db.lock() {
                                if let Ok(conn) = db.get_connection() {
                                    for &(_, db_id, ref server_type, pid, _) in &adopted_entries {
                                        let table = if server_type == "ASE" { "ase_servers" } else { "servers" };
                                        let _ = conn.execute(
                                            &format!("UPDATE {} SET status = 'online', process_id = ?1 WHERE id = ?2", table),
                                            rusqlite::params![pid, db_id],
                                        );
                                    }
                                    for &(db_id, ref server_type) in &stale_entries {
                                        let table = if server_type == "ASE" { "ase_servers" } else { "servers" };
                                        let _ = conn.execute(
                                            &format!("UPDATE {} SET status = 'stopped', process_id = NULL WHERE id = ?1", table),
                                            [db_id],
                                        );
                                    }
                                }
                            }
                        }

                        if let Some(guardian) = monitor_handle.try_state::<crate::services::guardian::GuardianState>() {
                            for &(_, db_id, ref server_type, pid, _) in &adopted_entries {
                                let guardian_inner = guardian.0.clone();
                                let app_clone = monitor_handle.clone();
                                let key = if server_type == "ASE" { -db_id.abs() } else { db_id };
                                let stop_reasons_ref = monitor_stop_reasons.clone();
                                tauri::async_runtime::spawn(async move {
                                    if stop_reasons_ref
                                        .lock()
                                        .map(|r| r.contains_key(&key) || r.contains_key(&db_id))
                                        .unwrap_or(false)
                                    {
                                        return;
                                    }
                                    let guard = guardian_inner.lock().await;
                                    guard.update_handoff_or_adopted_pid(app_clone, key, pid).await;
                                });
                            }
                        }

                        for &(_, db_id, _, _, _) in &adopted_entries {
                            let _ = monitor_handle.emit(
                                "server-status-change",
                                ServerStatusEvent::from_signed_id(db_id, "online"),
                            );
                        }
                        for &(db_id, _) in &stale_entries {
                            let _ = monitor_handle.emit(
                                "server-status-change",
                                ServerStatusEvent::from_signed_id(db_id, "stopped"),
                            );
                        }
                    }
                }
            }
        });

        pm
    }

    fn emit_status_change(&self, server_id: i64, status: &str) {
        let _ = self.app_handle.emit(
            "server-status-change",
            ServerStatusEvent::from_signed_id(server_id, status),
        );
    }

    /// Start ARK server
    pub fn start_server(
        &self,
        server_id: i64,
        server_type: &str,
        install_path: &PathBuf,
        map_name: &str,
        session_name: &str,
        game_port: u16,
        query_port: u16,
        rcon_port: u16,
        rcon_enabled: bool,
        max_players: i32,
        _server_password: Option<&str>,
        _admin_password: &str,
        ip_address: Option<&str>,
        cluster_id: Option<&str>,
        cluster_dir: Option<&str>,
        mods: Option<&[String]>,
        custom_args: Option<&str>,
        battleye_enabled: bool,
    ) -> Result<()> {
        let win64_dir = install_path
            .join("ShooterGame")
            .join("Binaries")
            .join("Win64");

        // Sync the API loader DLLs on disk with the database setting right before checking executables
        if server_type == "ASA" {
            if let Some(state) = self.app_handle.try_state::<AppState>() {
                let _ = state.plugin_manager.sync_api_loader_dlls(server_id);
            }
        }

        let executable = if server_type == "ASE" {
            let _ = sanitize_ase_project_plugins(install_path);
            win64_dir.join("ShooterGameServer.exe")
        } else {
            // Plugin-driven launch: scan plugins to determine which exe to use
            let state_result = self.app_handle.try_state::<AppState>();
            if let Some(state) = state_result {
                match state.plugin_manager.scan_plugins_for_launch(server_id) {
                    Ok(result) => {
                        println!(
                            "[LAUNCH] Server {} → {} ({} active plugins)",
                            server_id, result.launch_executable, result.active_plugin_count
                        );
                        let exe_path = win64_dir.join(&result.launch_executable);

                        // If plugins are enabled but loader is missing, provide clear error
                        if result.launch_executable == "AsaApiLoader.exe" && !exe_path.exists() {
                            return Err(anyhow::anyhow!(
                                "Plugin loader (AsaApiLoader.exe) is not installed but {} plugin(s) are enabled. \
                                 Install the ASA Server API or disable all plugins before launching.",
                                result.active_plugin_count
                            ));
                        }
                        exe_path
                    }
                    Err(e) => {
                        println!("[LAUNCH] Plugin scan failed for server {}: {}. Falling back to ArkAscendedServer.exe.", server_id, e);
                        win64_dir.join("ArkAscendedServer.exe")
                    }
                }
            } else {
                // Fallback if AppState not available
                win64_dir.join("ArkAscendedServer.exe")
            }
        };

        // Guard: reject duplicate starts — if the process is already tracked, verify if it's actually alive.
        {
            let mut procs = self.processes.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(proc) = procs.get_mut(&server_id) {
                let mut is_dead = false;
                if let Some(ref mut child) = proc.child {
                    if let Ok(Some(_)) = child.try_wait() {
                        is_dead = true;
                    }
                }

                #[cfg(target_os = "windows")]
                if !is_dead && proc.pid > 0 {
                    let output = Command::new("tasklist")
                        .args(["/FI", &format!("PID eq {}", proc.pid), "/NH"])
                        .no_window()
                        .output();
                    if let Ok(out) = output {
                        let text = String::from_utf8_lossy(&out.stdout);
                        if !text.contains(&proc.pid.to_string()) {
                            is_dead = true;
                        }
                    }
                }

                if is_dead {
                    println!("  ⚠️ Server {} process (PID {}) is no longer active, removing stale entry.", server_id, proc.pid);
                    procs.remove(&server_id);
                } else {
                    return Err(anyhow::anyhow!(
                        "Server {} is already running. Ignoring duplicate start request.",
                        server_id
                    ));
                }
            }
        }

        if !executable.exists() {
            return Err(anyhow::anyhow!(
                "Server executable not found at {:?}",
                executable
            ));
        }

        // Check ports before starting with graceful wait for sockets in TIME_WAIT from recent stops
        let mut ports_to_verify: Vec<(&str, u16, bool)> = vec![
            ("Game", game_port, true),  // UDP
            ("Query", query_port, true), // UDP
        ];
        if rcon_enabled && rcon_port > 0 {
            ports_to_verify.push(("RCON", rcon_port, false)); // TCP
        }

        for (port_name, port_val, is_udp) in ports_to_verify {
            if port_val == 0 {
                continue;
            }
            let mut wait_attempts = 0;
            let check_in_use = || {
                if is_udp {
                    network::is_udp_port_in_use(port_val)
                } else {
                    network::is_tcp_port_in_use(port_val)
                }
            };

            while check_in_use() {
                if wait_attempts < 6 {
                    wait_attempts += 1;
                    println!("  ⏳ [Startup Port Check] {} Port {} still busy/closing. Waiting 500ms (attempt {}/6)...", port_name, port_val, wait_attempts);
                    std::thread::sleep(std::time::Duration::from_millis(500));
                } else {
                    return Err(anyhow::anyhow!(
                        "{} Port {} is already in use by another application.",
                        port_name, port_val
                    ));
                }
            }
        }

        // Log file path
        let log_file_path = install_path
            .join("ShooterGame")
            .join("Saved")
            .join("Logs")
            .join("ShooterGame.log");

        // Build launch arguments
        let effective_map = crate::services::config_generator::normalize_map_name(&map_name);
        let mut connection_url = format!("{}?listen", effective_map);
        connection_url.push_str(&format!("?SessionName=\"{}\"", session_name));
        connection_url.push_str(&format!("?Port={}", game_port));
        connection_url.push_str(&format!("?QueryPort={}", query_port));
        if rcon_enabled && rcon_port > 0 {
            connection_url.push_str(&format!("?RCONPort={}", rcon_port));
            connection_url.push_str("?RCONEnabled=True");
        } else {
            connection_url.push_str("?RCONEnabled=False");
        }
        connection_url.push_str(&format!("?MaxPlayers={}", max_players));
        
        // Note: ServerAdminPassword and ServerPassword are intentionally NOT passed
        // on the command line. They are already written to GameUserSettings.ini.
        // Passing them here causes a known ARK engine bug where the URL parser
        // merges them into a corrupted string and saves it back to the INI file.

        let mut args = vec![connection_url];

        args.push("-log".to_string());
        args.push("-servergamelog".to_string());
        if !battleye_enabled {
            args.push("-NoBattlEye".to_string());
        }

        // Add MaxPlayers as a launch argument (Required for ASA)
        args.push(format!("-WinLiveMaxPlayers={}", max_players));

        // Add explicit port flags required by Unreal Engine 5 / ShooterGame network binding
        args.push(format!("-Port={}", game_port));
        args.push(format!("-QueryPort={}", query_port));
        if rcon_enabled && rcon_port > 0 {
            args.push(format!("-RCONPort={}", rcon_port));
        }

        // Add MultiHome for IP binding only if a specific local IP is provided
        if let Some(ip) = ip_address {
            let trimmed_ip = ip.trim();
            if !trimmed_ip.is_empty() && trimmed_ip != "0.0.0.0" && trimmed_ip != "127.0.0.1" {
                if crate::services::network::is_local_interface_ip(trimmed_ip) {
                    args.push(format!("-MultiHome={}", trimmed_ip));
                } else {
                    println!(
                        "  ⚠️ [IP BINDING GUARD] '{}' is NOT a local network adapter IP on this machine! Omitting -MultiHome to prevent UE5 socket bind crash (WSAEADDRNOTAVAIL).",
                        trimmed_ip
                    );
                    log::warn!(
                        "[IP BINDING GUARD] Server {} IP '{}' is not assigned to any local network adapter. Omitting -MultiHome.",
                        server_id, trimmed_ip
                    );
                }
            }
        }

        // Add cluster configuration for cross-ARK travel
        if let (Some(cid), Some(cdir)) = (cluster_id, cluster_dir) {
            if !cid.is_empty() && !cdir.is_empty() {
                if let Err(e) = std::fs::create_dir_all(cdir) {
                    println!("  ⚠️ Failed to create cluster directory at '{}': {}", cdir, e);
                }
                args.push(format!("-clusterid={}", cid));
                args.push(format!("-ClusterDirOverride={}", cdir));
                println!(
                    "  🔗 Server {} joining cluster: {} at {}",
                    server_id, cid, cdir
                );
            }
        }

        // Mod processing & Map Mod Auto-Injection
        let mut valid_mods: Vec<String> = match mods {
            Some(mod_list) => {
                let mods_dir = install_path
                    .join("ShooterGame")
                    .join("Binaries")
                    .join("Win64")
                    .join("ShooterGame")
                    .join("Mods");
                for mod_id in mod_list {
                    let mod_path = mods_dir.join(mod_id);
                    if mod_path.exists() && mod_path.is_dir() {
                        let is_empty = std::fs::read_dir(&mod_path)
                            .map(|mut entries| entries.next().is_none())
                            .unwrap_or(false);

                        if is_empty {
                            println!(
                                "  🧹 Removing empty mod folder for {} — CFCore will re-download if active",
                                mod_id
                            );
                            let _ = std::fs::remove_dir_all(&mod_path);
                        }
                    }
                }

                mod_list.iter()
                    .map(|m| m.trim().to_string())
                    .filter(|m| !m.is_empty() && m != "0" && m.chars().all(|c| c.is_ascii_digit()))
                    .collect()
            }
            None => Vec::new(),
        };

        // Purge any rogue / unavailable mod folders on disk (e.g. Mongoland 960144)
        for rogue_id in ROGUE_OR_INVALID_MOD_IDS {
            let r_path1 = install_path
                .join("ShooterGame")
                .join("Binaries")
                .join("Win64")
                .join("ShooterGame")
                .join("Mods")
                .join(rogue_id);
            if r_path1.exists() {
                let _ = std::fs::remove_dir_all(&r_path1);
            }
            let r_path2 = install_path
                .join("ShooterGame")
                .join("Content")
                .join("Mods")
                .join(rogue_id);
            if r_path2.exists() {
                let _ = std::fs::remove_dir_all(&r_path2);
            }
        }

        // Parse custom_args once up front so explicit -MapModID= takes precedence over defaults
        // and custom -mods= values merge into a single deduplicated -mods= flag.
        let is_official = crate::services::config_generator::is_official_map(&effective_map);
        let merged_launch = resolve_and_merge_launch_mods_and_args(
            &effective_map,
            server_type,
            is_official,
            valid_mods,
            custom_args,
        );
        valid_mods = merged_launch.mods;
        let detected_map_mod = merged_launch.detected_map_mod;

        if !valid_mods.is_empty() {
            let mods_string = valid_mods.join(",");
            args.push(format!("-mods={}", mods_string));
            println!(
                "  🧩 Server {} loading {} mods: {}",
                server_id,
                valid_mods.len(),
                mods_string
            );
        }

        // Fetch CurseForge API Key from database if configured and pass to server process
        if let Some(state) = self.app_handle.try_state::<crate::AppState>() {
            if let Ok(db) = state.db.lock() {
                if let Ok(Some(cf_key)) = db.get_setting("curseforge_api_key") {
                    let trimmed = cf_key.trim();
                    if !trimmed.is_empty() {
                        args.push(format!("-CurseForgeApiKey={}", trimmed));
                        println!("  🔑 Server {} appended custom -CurseForgeApiKey to launch arguments", server_id);
                    }
                }
            }
        }

        // Automatically check GameUserSettings.ini for Culture setting and sanitize legacy ActiveMapMod keys
        let sub_dir = crate::platform::Platform::server_config_subdir(&install_path, server_type);
        let gus_path = install_path
            .join("ShooterGame")
            .join("Saved")
            .join("Config")
            .join(sub_dir)
            .join("GameUserSettings.ini");

        if gus_path.exists() {
            if let Ok(content) = std::fs::read_to_string(&gus_path) {
                let mut modified = false;
                let mut cleaned = content.clone();

                if let Some(ref map_mod_id) = detected_map_mod {
                    // Ensure GameUserSettings.ini has the exact correct ActiveMapMod
                    let current_val = crate::services::ini_parser::IniParser::get_value(&cleaned, "ServerSettings", "ActiveMapMod");
                    if current_val.as_deref() != Some(map_mod_id.as_str()) {
                        cleaned = crate::services::ini_parser::IniParser::update_key(&cleaned, "ServerSettings", "ActiveMapMod", map_mod_id);
                        modified = true;
                        println!("  🔧 Corrected ActiveMapMod to {} in GameUserSettings.ini for server {}", map_mod_id, server_id);
                    }
                    if cleaned.contains("ActiveModMap") || cleaned.contains("ActiveMapMods") {
                        cleaned = crate::services::ini_parser::IniParser::remove_key(&cleaned, "ServerSettings", "ActiveModMap");
                        cleaned = crate::services::ini_parser::IniParser::remove_key(&cleaned, "ServerSettings", "ActiveMapMods");
                        modified = true;
                    }
                } else {
                    // Official map without map mod -> purge any leftover ActiveMapMod keys
                    if cleaned.contains("ActiveMapMod") || cleaned.contains("ActiveModMap") || cleaned.contains("ActiveMapMods") {
                        cleaned = crate::services::ini_parser::IniParser::remove_key(&cleaned, "ServerSettings", "ActiveMapMod");
                        cleaned = crate::services::ini_parser::IniParser::remove_key(&cleaned, "ServerSettings", "ActiveModMap");
                        cleaned = crate::services::ini_parser::IniParser::remove_key(&cleaned, "ServerSettings", "ActiveMapMods");
                        modified = true;
                        println!("  🧹 Sanitized legacy ActiveMapMod from GameUserSettings.ini for server {}", server_id);
                    }
                }

                // Clean rogue or invalid mod IDs from ActiveMods in GameUserSettings.ini
                if let Some(active_mods_val) = crate::services::ini_parser::IniParser::get_value(&cleaned, "ServerSettings", "ActiveMods") {
                    let has_bad = ROGUE_OR_INVALID_MOD_IDS.iter().any(|bad| active_mods_val.contains(bad))
                        || (is_official && active_mods_val.contains("988598"));
                    if has_bad {
                        let cleaned_mods: Vec<&str> = active_mods_val
                            .split(',')
                            .map(|s| s.trim())
                            .filter(|s| {
                                !s.is_empty()
                                    && !ROGUE_OR_INVALID_MOD_IDS.contains(s)
                                    && !(is_official && *s == "988598")
                            })
                            .collect();
                        cleaned = crate::services::ini_parser::IniParser::update_key(&cleaned, "ServerSettings", "ActiveMods", &cleaned_mods.join(","));
                        modified = true;
                        println!("  🧹 Sanitized rogue/invalid mod IDs from ActiveMods in GameUserSettings.ini for server {}", server_id);
                    }
                }

                if modified {
                    if !crate::services::ini_parser::IniParser::is_file_readonly(&gus_path) {
                        let _ = crate::services::ini_parser::IniParser::write_string_to_file_utf8(&gus_path, &cleaned);
                    } else {
                        println!("  🔒 [Read-Only Guard] Skipping ActiveMapMod sanitation because GameUserSettings.ini is marked Read-Only");
                    }
                }

                let mut in_server_settings = false;
                for line in content.lines() {
                    let trimmed = line.trim();
                    if trimmed.starts_with('[') && trimmed.ends_with(']') {
                        in_server_settings = &trimmed[1..trimmed.len() - 1] == "ServerSettings";
                        continue;
                    }
                    if in_server_settings {
                        if let Some((key, value)) = trimmed.split_once('=') {
                            let key = key.trim();
                            let value = value.trim();
                            if key == "Culture" && !value.is_empty() {
                                println!("  🌐 Auto-detected Culture from GameUserSettings.ini: {}", value);
                                args.push(format!("-culture={}", value));
                                break;
                            }
                        }
                    }
                }
            }
        }

        // Append filtered custom launch arguments (never emits a duplicate -mods= or -MapModID=).
        for s in merged_launch.extra_args {
            if s.starts_with('?') {
                // Append URL parameters to the connection URL (args[0])
                args[0].push_str(&s);
                println!("  🔗 Appended URL parameter to connection string: {}", s);
            } else {
                args.push(s);
            }
        }

        // Query persisted ASA flags (`crossplay`, `use_store`) from DB
        let (db_crossplay, db_use_store): (bool, bool) =
            if let Some(st) = self.app_handle.try_state::<AppState>() {
                if let Ok(db) = st.db.lock() {
                    if let Ok(conn) = db.get_connection() {
                        conn.query_row(
                            "SELECT COALESCE(crossplay, 1), COALESCE(use_store, 0) FROM servers WHERE id = ?1",
                            [server_id],
                            |row| Ok((row.get::<_, i32>(0)? != 0, row.get::<_, i32>(1)? != 0)),
                        )
                        .unwrap_or((true, false))
                    } else {
                        (true, false)
                    }
                } else {
                    (true, false)
                }
            } else {
                (true, false)
            };

        if db_use_store
            && server_type == "ASA"
            && !args.iter().any(|a| {
                let l = a.to_lowercase();
                l == "-usestore" || l == "-converttostore"
            })
        {
            args.push("-usestore".to_string());
        }

        // Platform & Crossplay Resolution for ASA dedicated server
        let has_crossplay = args.iter().any(|arg| arg.to_lowercase() == "-crossplay");
        let has_platform_flag = args.iter().any(|arg| arg.to_lowercase().starts_with("-serverplatform="));
        let is_explicit_pc_only = args.iter().any(|arg| {
            let lower = arg.to_lowercase();
            lower == "-useserverpconly" || lower == "-pconly" || lower == "-nocrossplay" || lower == "-serverplatform=pc"
        });

        if is_explicit_pc_only {
            println!("  🔒 PC-Only mode configured for server {} — ensuring -UseServerPCOnly flag", server_id);
            if !args.iter().any(|arg| arg.to_lowercase() == "-useserverpconly") {
                args.push("-UseServerPCOnly".to_string());
            }
        } else if has_platform_flag {
            // If custom platform flag is specified (e.g. -ServerPlatform=ALL or -ServerPlatform=PC+PS5+XSX),
            // ensure -crossplay is also present so EOS accepts console clients (PS5 / Xbox)
            let is_cross_platform = args.iter().any(|arg| {
                let lower = arg.to_lowercase();
                lower.starts_with("-serverplatform=") && (lower.contains("ps5") || lower.contains("xsx") || lower.contains("all") || lower.contains("wingdk"))
            });
            if is_cross_platform && !has_crossplay {
                println!("  🌐 Adding -crossplay flag to match multi-platform selection for server {}", server_id);
                args.push("-crossplay".to_string());
            }
        } else if !has_crossplay {
            if !db_crossplay {
                println!("  🔒 DB crossplay=false for server {} — launching in PC-Only mode (-ServerPlatform=PC -UseServerPCOnly)", server_id);
                args.push("-ServerPlatform=PC".to_string());
                args.push("-UseServerPCOnly".to_string());
            } else {
                // Default for ASA: Full Crossplay enabled (PC + PS5 + Xbox)
                println!("  🌐 Defaulting ASA server {} to Full Crossplay (-ServerPlatform=ALL -crossplay)", server_id);
                args.push("-ServerPlatform=ALL".to_string());
                args.push("-crossplay".to_string());
            }
        }

        println!("  🚀 Executing Command: {:?} {:?}", executable, args);
        println!("  📂 Setting Working Directory: {:?}", win64_dir);

        // Auto-generate start_server.bat file for easy manual execution and inspection
        let bat_content = format!(
            "@echo off\r\n\
             :: Auto-generated launch script by ARK ASA Server Manager\r\n\
             title ASA Server - {}\r\n\
             cd /d \"{}\"\r\n\
             \"{}\" {}\r\n\
             pause\r\n",
            session_name,
            win64_dir.display(),
            executable.display(),
            args.join(" ")
        );
        let _ = std::fs::write(win64_dir.join("start_server.bat"), &bat_content);
        let _ = std::fs::write(install_path.join("start_server.bat"), &bat_content);
        println!("  📝 Auto-generated launch batch script at: {:?}", install_path.join("start_server.bat"));

        let mut command = Command::new(&executable);
        command
            .current_dir(&win64_dir)
            .args(&args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        // Spawn in a new process group so the server survives if the manager exits
        let is_loader = executable.file_name().map_or(false, |f| {
            let s = f.to_string_lossy().to_lowercase();
            s.contains("loader") || s == "asaapiloader.exe"
        });
        #[cfg(target_os = "windows")]
        {
            if is_loader {
                command.creation_flags(CREATE_NEW_PROCESS_GROUP | CREATE_NEW_CONSOLE);
            } else {
                command.creation_flags(CREATE_NEW_PROCESS_GROUP | 0x08000000);
            }
        }

        let mut log_tail = crate::services::log_watcher::LogTail::at_end(&log_file_path);
        let mut child = command.spawn().context("Failed to start server process")?;
                let child_pid = child.id();

        // [NEW] Apply Hardware Allocation (CPU Affinity & Priority)
        let pid = child.id();
        if let Some(state) = self.app_handle.try_state::<AppState>() {
            if let Ok(db) = state.db.lock() {
                if let Ok(conn) = db.get_connection() {
                    if let Ok((use_all_cores, cpu_affinity_json, process_priority)) = conn.query_row(
                        "SELECT use_all_cores, cpu_affinity, process_priority FROM hardware_allocation WHERE server_id = ?1 AND server_type = ?2",
                        rusqlite::params![server_id, server_type],
                        |row| {
                            Ok((
                                row.get::<_, i32>(0)? != 0,
                                row.get::<_, String>(1).unwrap_or_else(|_| "[]".to_string()),
                                row.get::<_, String>(2).unwrap_or_else(|_| "Normal".to_string()),
                            ))
                        },
                    ) {
                        crate::commands::hardware::apply_process_hardware_limits_to_pid(
                            pid,
                            use_all_cores,
                            &cpu_affinity_json,
                            &process_priority,
                            server_id,
                        );
                    }
                }
            }
        }

        // Create startup confirmed flag (Moved up to share with stdout thread)
        let startup_confirmed = Arc::new(AtomicBool::new(false));
        let startup_confirmed_stdout = startup_confirmed.clone(); // Clone for stdout thread

        // Capture Output Streams
        let stdout = child.stdout.take().ok_or_else(|| anyhow::anyhow!("Failed to capture stdout"))?;
        let stderr = child.stderr.take().ok_or_else(|| anyhow::anyhow!("Failed to capture stderr"))?;

        let app_handle_stdout = self.app_handle.clone();
        let server_id_stdout = server_id;
        let has_mods = match mods {
            Some(m) => !m.is_empty(),
            None => false,
        };
        let has_mods_stdout = has_mods;

        // Deferred mod failure state for false-positive suppression
        let pending_mod_failure = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let pending_mod_failure_details = Arc::new(std::sync::Mutex::new(String::new()));

        // Stdout Reader
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut lines = Vec::new();
            loop {
                let mut raw = Vec::new();
                match reader.read_until(b'\n', &mut raw) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {}
                }
                {
                    let l = String::from_utf8_lossy(&raw).trim_end().to_owned();
                    lines.push(l.clone());
                    // Flush before a potentially blocking read, including low-volume output.
                    if lines.len() >= 128 || !reader.buffer().contains(&b'\n') {
                        crate::services::log_watcher::emit_lines(&app_handle_stdout, "server_log", server_id_stdout, &lines);
                        lines.clear();
                    }

                    // REAL-TIME STARTUP DETECTION
                    let lower_line = l.to_lowercase();
                    
                    // DEBUG: Print line if it looks relevant
                    if lower_line.contains("advertising") || lower_line.contains("startup") {
                        println!("  🔍 [DEBUG] STDOUT Line Candidate: '{}'", l);
                        println!("  🔍 [DEBUG] Lowercase: '{}'", lower_line);
                    }

                    // STRICTER CHECK per user request: "Server has completed startup and is now advertising for join."
                    // We check for "advertising for join" as the critical component.
                    if lower_line.contains("advertising for join") 
                    {
                        println!("  ✅ [DEBUG] MATCH FOUND! Triggering Online Status...");
                        if !startup_confirmed_stdout.load(Ordering::Relaxed) {
                            println!("  🚀 Detected startup in STDOUT (Real-time)! Forcing Online status...");
                            startup_confirmed_stdout.store(true, Ordering::Relaxed);
                            
                            // Force immediate UI update
                            let _ = app_handle_stdout.emit(
                                "server-status-change",
                                ServerStatusEvent::from_signed_id(server_id_stdout, "online"),
                            );
                            
                            // Update DB immediately
                            if let Some(state) = app_handle_stdout.try_state::<AppState>() {
                                if let Ok(db) = state.db.lock() {
                                    if let Ok(conn) = db.get_connection() {
                                        let _ = conn.execute(
                                            "UPDATE servers SET status = 'online' WHERE id = ?1",
                                            rusqlite::params![server_id_stdout],
                                        );
                                    }
                                }
                            }
                        }
                    }

                    // CFCore mod loading failure detection (real-time)
                    // Uses deferred emission: "not all mods were installed" is a known ARK/CFCore
                    // false positive when followed by "Mods not installed: 0". We defer the warning
                    // and check the next line before firing.
                    if has_mods_stdout {
                        // First, check if we have a pending deferred mod failure from the previous line
                        if pending_mod_failure.load(Ordering::Relaxed) {
                            pending_mod_failure.store(false, Ordering::Relaxed);
                            if lower_line.contains("mods not installed: 0") || lower_line.contains("mods not installed:0") {
                                println!("  🤖 Suppressed false-positive CFCore mod warning for server {} (Mods not installed: 0)", server_id_stdout);
                            } else {
                                // Previous line was a real failure — emit the deferred warning now
                                println!("  ❌ [CFCore] Mod loading failure confirmed for server {}", server_id_stdout);
                                let details = pending_mod_failure_details.lock().unwrap_or_else(|p| p.into_inner()).clone();
                                let _ = app_handle_stdout.emit("mod_load_failure", ModLoadFailureEvent {
                                    server_id: server_id_stdout,
                                    error_type: "CFCore_ModLoadFailed".to_string(),
                                    details,
                                    suggestions: vec![
                                        "Accept CurseForge Terms & Conditions in the ARK game client (Main Menu → Mod List)".to_string(),
                                        "Clear the mod cache using Server Actions → Clear Mod Cache, then restart".to_string(),
                                        "If using crossplay, check that no PC-only mods are in the mod list".to_string(),
                                        "Try running the Server Manager as Administrator for the first launch".to_string(),
                                    ],
                                });
                            }
                        }

                        if lower_line.contains("not all mods were installed") {
                            // Defer — wait for the next line to check for false positive
                            pending_mod_failure.store(true, Ordering::Relaxed);
                            *pending_mod_failure_details.lock().unwrap_or_else(|p| p.into_inner()) = l.clone();
                        } else if lower_line.contains("no machine id was found") {
                            let _ = app_handle_stdout.emit("mod_load_failure", ModLoadFailureEvent {
                                server_id: server_id_stdout,
                                error_type: "CFCore_NoMachineId".to_string(),
                                details: l.clone(),
                                suggestions: vec![
                                    "Run the Server Manager as Administrator once to register CFCore's machine ID".to_string(),
                                ],
                            });
                        } else if lower_line.contains("couldn't load mods library from disk") {
                            let _ = app_handle_stdout.emit("mod_load_failure", ModLoadFailureEvent {
                                server_id: server_id_stdout,
                                error_type: "CFCore_LibraryLoadFailed".to_string(),
                                details: l.clone(),
                                suggestions: vec![
                                    "Accept CurseForge Terms & Conditions in the ARK game client".to_string(),
                                    "Clear the mod cache and let CFCore re-download all mods".to_string(),
                                ],
                            });
                        } else if lower_line.contains("serverunreachable") || lower_line.contains("apierror: failed") {
                            let _ = app_handle_stdout.emit("mod_load_failure", ModLoadFailureEvent {
                                server_id: server_id_stdout,
                                error_type: "CFCore_ServerUnreachable".to_string(),
                                details: l.clone(),
                                suggestions: vec![
                                    "CurseForge API servers are currently unreachable or experiencing high load".to_string(),
                                    "Provide a valid CurseForge API Key in Settings → API Keys to resolve rate limits".to_string(),
                                    "If CurseForge is down, start the server without mods temporarily (Server Actions → Launch Without Mods)".to_string(),
                                    "Verify server firewall & DNS connectivity to api.curseforge.com".to_string(),
                                ],
                            });
                        }
                    }
                }
            }
        });

        // Stderr Reader - also checks for startup completion
        let app_handle_stderr = self.app_handle.clone();
        let server_id_stderr = server_id;
        let startup_confirmed_stderr = startup_confirmed.clone();
        std::thread::spawn(move || {
            let reader = BufReader::new(stderr);
            for line in reader.lines() {
                if let Ok(l) = line {
                    // Filter out GameAnalytics noise
                    if !l.contains("GameAnalytics") {
                        println!("[Server STDERR] {}", l);
                    }

                    // Also check STDERR for startup completion (ARK may output it here)
                    let lower_line = l.to_lowercase();
                    if lower_line.contains("advertising for join") {
                        println!("  ✅ [DEBUG] STDERR MATCH FOUND! Triggering Online Status...");
                        if !startup_confirmed_stderr.load(Ordering::Relaxed) {
                            println!("  🚀 Detected startup in STDERR! Forcing Online status...");
                            startup_confirmed_stderr.store(true, Ordering::Relaxed);

                            // Force immediate UI update
                            let _ = app_handle_stderr.emit(
                                "server-status-change",
                                ServerStatusEvent::from_signed_id(server_id_stderr, "online"),
                            );

                            // Update DB immediately
                            if let Some(state) = app_handle_stderr.try_state::<AppState>() {
                                if let Ok(db) = state.db.lock() {
                                    if let Ok(conn) = db.get_connection() {
                                        let _ = conn.execute(
                                            "UPDATE servers SET status = 'online' WHERE id = ?1",
                                            rusqlite::params![server_id_stderr],
                                        );
                                    }
                                }
                            }
                        }
                    }
                }
            }
        });

        // REMOVED: Immediate check for startup failures (blocking sleep)
        // User requested instant startup feedback.
        // Background monitor will catch if it crashes shortly after.
        // std::thread::sleep(std::time::Duration::from_secs(3));
        
        // match child.try_wait() { ... } 


        println!("  ✅ Server {} started with PID: {} ", server_id, child_pid);

        // Emit 'running' event (This now means process started, but not yet ready)
        self.emit_status_change(server_id, "running");

        // Create stop flag for log watcher
        let stop_flag = Arc::new(AtomicBool::new(false));
        let stop_flag_clone = stop_flag.clone();

        // startup_confirmed is already created above

        // Clone for the log file watcher and webhook thread BEFORE moving values into the struct
        let startup_confirmed_clone = startup_confirmed.clone();
        let wh_startup_confirmed = startup_confirmed.clone(); // Clone for the dedicated webhook thread
        let wh_stop_flag = stop_flag_clone.clone(); // Clone for the dedicated webhook thread

        // Capture process start time for PID-reuse validation
        let child_start_time = {
            let mut sys = sysinfo::System::new();
            match crate::services::lifecycle_coordinator::probe_pid_with_sysinfo(
                &mut sys,
                child_pid,
                None,
                &[],
            ) {
                crate::services::lifecycle_coordinator::ProcessProbeStatus::Running {
                    start_time,
                    ..
                } => start_time,
                _ => None,
            }
        };

        // Store process
        {
            let mut processes = self.processes.lock().unwrap_or_else(|e| e.into_inner());
            processes.insert(server_id, ServerProcess { 
                child: Some(child), 
                pid: child_pid,
                start_time: child_start_time,
                install_path: install_path.clone(),
                server_type: server_type.to_string(),
                stop_flag,
                query_port,
                started_at: std::time::Instant::now(),
                is_online: false,
                ip_address: ip_address.map(|s| s.to_string()),
                startup_confirmed,
                has_been_online: false,
                game_port,
                is_loader,
            });
        }

        // Register in Guardian Watchdog immediately on process spawn
        if let Some(guardian) = self.app_handle.try_state::<crate::services::guardian::GuardianState>() {
            let guardian_inner = guardian.0.clone();
            let app_clone = self.app_handle.clone();
            let is_ase = server_type == "ASE";
            tauri::async_runtime::spawn(async move {
                let guard = guardian_inner.lock().await;
                if is_ase {
                    guard.register_ase_server(app_clone, server_id, child_pid).await;
                } else {
                    guard.register_server(app_clone, server_id, child_pid).await;
                }
            });
        }

        // Start log file watcher
        let app_handle = self.app_handle.clone();
        let _app_handle_status = self.app_handle.clone();

        std::thread::spawn(move || {
            // Wait for log file to be created
            let mut attempts = 0;
            while !log_file_path.exists() && attempts < 30 {
                std::thread::sleep(std::time::Duration::from_secs(1));
                attempts += 1;
            }

            if !log_file_path.exists() {
                let _ = app_handle.emit(
                    "server_log",
                    ServerLogEvent {
                        server_id,
                        line: "[Manager] Log file not found".to_string(),
                        is_stderr: true,
                    },
                );
                return;
            }

            while !stop_flag_clone.load(Ordering::SeqCst) {
                let (lines, more) = match log_tail.read(&log_file_path) {
                    Ok(batch) => batch,
                    Err(_) => {
                        std::thread::sleep(std::time::Duration::from_millis(500));
                        continue;
                    }
                };
                crate::services::log_watcher::emit_lines(&app_handle, "server_log", server_id, &lines);
                for line in lines {
                    let lower_line = line.to_lowercase();
                    if (lower_line.contains("server has completed startup")
                        || lower_line.contains("advertising for join"))
                        && !startup_confirmed_clone.load(Ordering::Relaxed) {
                            println!("  🎉 Server {} LOG FILE detected startup complete!", server_id);
                            startup_confirmed_clone.store(true, Ordering::Relaxed);

                            // Force immediate UI update
                            let _ = app_handle.emit(
                                "server-status-change",
                                ServerStatusEvent::from_signed_id(server_id, "online"),
                            );

                            // Update DB immediately
                            if let Some(state) = app_handle.try_state::<AppState>() {
                                if let Ok(db) = state.db.lock() {
                                    if let Ok(conn) = db.get_connection() {
                                        let _ = conn.execute(
                                            "UPDATE servers SET status = 'online' WHERE id = ?1",
                                            rusqlite::params![server_id],
                                        );
                                    }
                                }
                            }
                            // NOTE: Both the "Server Online" notification and the Discord webhook
                            // are sent once by the monitor/webhook loops after startup_confirmed flips.
                        }

                    // DISCORD WEBHOOKS: Player Join/Leave
                    if line.contains("joined this ARK!") {
                        // Format: "User <Name> joined this ARK!"
                        if let Some(idx) = line.find("User ") {
                            let rest = &line[idx + 5..];
                            if let Some(end_idx) = rest.find(" joined this ARK!") {
                                let player_name = &rest[..end_idx];
                                let wh_handle = app_handle.clone();
                                let wh_id = server_id;
                                let p_name = player_name.to_string();
                                tauri::async_runtime::spawn(async move {
                                    let s_name = get_server_name(&wh_handle, wh_id);
                                    send_discord_webhook(
                                        &wh_handle,
                                        "playerJoin",
                                        DiscordEmbed::player_join(&s_name, &p_name),
                                    ).await;
                                });
                            }
                        }
                    } else if line.contains("left this ARK!") {
                        // Format: "User <Name> left this ARK!"
                        if let Some(idx) = line.find("User ") {
                            let rest = &line[idx + 5..];
                            if let Some(end_idx) = rest.find(" left this ARK!") {
                                let player_name = &rest[..end_idx];
                                let wh_handle = app_handle.clone();
                                let wh_id = server_id;
                                let p_name = player_name.to_string();
                                tauri::async_runtime::spawn(async move {
                                    let s_name = get_server_name(&wh_handle, wh_id);
                                    send_discord_webhook(
                                        &wh_handle,
                                        "playerLeave",
                                        DiscordEmbed::player_leave(&s_name, &p_name),
                                    ).await;
                                });
                            }
                        }
                    }
                }
                if !more {
                    std::thread::sleep(std::time::Duration::from_millis(500));
                }
            }
        });

        // Hide the ASA console windows after a delay
        #[cfg(target_os = "windows")]
        {
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(3));
                window_hider::hide_process_windows(child_pid);
                std::thread::sleep(std::time::Duration::from_secs(5));
                window_hider::hide_process_windows(child_pid);
            });
        }

        // ── DEDICATED DISCORD WEBHOOK SENDER ──
        // Completely independent thread that watches for startup_confirmed
        // and sends the "Server Online" Discord webhook. No shared flags.
        {
            let wh_app_handle = self.app_handle.clone();
            // wh_startup_confirmed is already cloned above
            // wh_stop_flag is already cloned above
            let wh_server_id = server_id;
            let wh_stop_flag_thread = wh_stop_flag.clone();

            tauri::async_runtime::spawn(async move {
                println!("  🔔 [WEBHOOK-THREAD] Started for server {}", wh_server_id);

                // Poll every 2 seconds until startup is confirmed or server stops
                loop {
                    tokio::time::sleep(tokio::time::Duration::from_secs(2)).await;

                    // If server was stopped, exit
                    if wh_stop_flag_thread.load(Ordering::SeqCst) {
                        println!("  🔔 [WEBHOOK-THREAD] Server {} stopped before going online. Exiting.", wh_server_id);
                        return;
                    }

                    // Check if startup has been confirmed (by log watcher, stdout, or stderr)
                    if wh_startup_confirmed.load(Ordering::Relaxed) {
                        println!("  🔔 [WEBHOOK-THREAD] Server {} is ONLINE! Sending Discord webhook...", wh_server_id);

                        let name = get_server_name(&wh_app_handle, wh_server_id);
                        send_discord_webhook(
                            &wh_app_handle,
                            "serverStart",
                            DiscordEmbed::server_online(&name),
                        ).await;

                        println!("  🔔 [WEBHOOK-THREAD] Done for server {}. Exiting.", wh_server_id);
                        return;
                    }
                }
            });
        }

        Ok(())
    }
    /// Check if a server process is tracked and alive (public helper)
    pub fn is_server_running(&self, server_id: i64) -> bool {
        let processes = self.processes.lock().unwrap_or_else(|e| e.into_inner());
        processes.contains_key(&server_id)
    }

    /// Withdraw a stop that failed before the server exited.
    pub(crate) fn clear_pending_stop_reason(&self,server_id:i64) {
        self.pending_stop_reasons.lock().unwrap_or_else(|e|e.into_inner()).remove(&server_id);
    }

    fn has_pending_stop(&self, server_id: i64) -> bool {
        self.pending_stop_reasons.lock().unwrap_or_else(|e| e.into_inner()).contains_key(&server_id)
    }

    /// Explicitly record a stop reason (useful for RCON DoExit)
    pub fn set_pending_stop_reason(&self, server_id: i64, reason: StopReason) {
        let mut reasons = self.pending_stop_reasons.lock().unwrap_or_else(|e| e.into_inner());
        reasons.insert(server_id, reason);
    }

    /// Terminate any process currently holding a socket on the specified ports
    pub fn kill_processes_on_ports(ports: &[u16]) {
        Self::kill_processes_on_ports_excluding(ports, &[]);
    }

    /// Kill lingering ARK processes holding `ports`, never touching `exclude_pids`
    /// or ports actively assigned to other running managed servers.
    pub fn kill_server_ports_safe(&self, server_id: i64, ports: &[u16]) {
        let other_pids: Vec<u32> = {
            let procs = self.processes.lock().unwrap_or_else(|e| e.into_inner());
            procs
                .iter()
                .filter(|(&sid, _)| sid != server_id)
                .map(|(_, p)| p.pid)
                .collect()
        };
        Self::kill_processes_on_ports_for_server_with_pids(&self.app_handle, server_id, ports, &other_pids);
    }

    #[allow(dead_code)]
    fn kill_processes_on_ports_for_server_with_pids(
        app_handle: &AppHandle,
        server_id: i64,
        ports: &[u16],
        other_pids: &[u32],
    ) {
        let (protected_ports, protected_pids) = if let Some(state) = app_handle.try_state::<crate::AppState>() {
            fetch_protected_ports_and_pids(&state.db, server_id, None, other_pids)
        } else {
            (Vec::new(), other_pids.to_vec())
        };

        let safe_ports = filter_safe_ports(ports, &protected_ports);
        if safe_ports.is_empty() {
            return;
        }
        Self::kill_processes_on_ports_excluding(&safe_ports, &protected_pids);
    }

    pub fn kill_processes_on_ports_excluding(_ports: &[u16], exclude_pids: &[u32]) {
        #[cfg(target_os = "windows")]
        {
            let current_pid = std::process::id();
            let valid_ports: Vec<u16> = _ports.iter().cloned().filter(|&p| p > 0).collect();
            if valid_ports.is_empty() {
                return;
            }
            let mut killed_pids: Vec<u32> = Vec::new();

            for protocol in ["UDP", "TCP"] {
                if let Some(output) = run_command_output_with_timeout(
                    Command::new("netstat").args(["-ano", "-p", protocol]).no_window(),
                    OS_CMD_TIMEOUT,
                ) {
                    let stdout = String::from_utf8_lossy(&output.stdout);
                    for line in stdout.lines() {
                        let parts: Vec<&str> = line.split_whitespace().collect();
                        if parts.len() < 4 {
                            continue;
                        }

                        // Extract local port strictly from Local Address (parts[1]) ONLY
                        let local_addr = parts[1];
                        let local_port = local_addr
                            .rsplit(':')
                            .next()
                            .and_then(|p| p.parse::<u16>().ok());

                        let Some(port) = local_port else {
                            continue;
                        };

                        if !valid_ports.contains(&port) {
                            continue;
                        }

                        let Some(pid) = parts.last().and_then(|p| p.parse::<u32>().ok()) else {
                            continue;
                        };

                        if pid <= 4 || pid == current_pid || exclude_pids.contains(&pid) {
                            if exclude_pids.contains(&pid) {
                                println!("  🛡️ [SAFETY] Skipping termination of PID {} on port {} (actively tracked by another server).", pid, port);
                            }
                            continue;
                        }

                        let task_str = if let Some(task_out) = run_command_output_with_timeout(
                            Command::new("tasklist")
                                .args(["/FI", &format!("PID eq {}", pid), "/FO", "CSV", "/NH"])
                                .no_window(),
                            OS_CMD_TIMEOUT,
                        ) {
                            String::from_utf8_lossy(&task_out.stdout).to_lowercase()
                        } else {
                            String::new()
                        };

                        if task_str.contains("asa-server-manager") || task_str.contains("cargo") || task_str.contains("tauri") || task_str.contains("node") {
                            println!("  ⚠️ [SAFETY] Skipping termination of manager/dev process PID {}", pid);
                            continue;
                        }

                        if !is_ark_executable_name(&task_str) {
                            println!(
                                "  🛡️ [SAFETY] Process PID {} on port {} is NOT an ARK server (process: {}). Skipping termination.",
                                pid, port, task_str.trim()
                            );
                            continue;
                        }

                        println!("  🧹 [BACKGROUND CLEANUP] Terminating verified ARK server process on port {}: PID {}", port, pid);
                        let _ = run_command_output_with_timeout(
                            Command::new("taskkill").args(["/F", "/PID", &pid.to_string()]).no_window(),
                            OS_CMD_TIMEOUT,
                        );
                        if !killed_pids.contains(&pid) {
                            killed_pids.push(pid);
                        }
                    }
                }
            }

            wait_for_pids_exit(&killed_pids, std::time::Duration::from_secs(3));
        }
    }

    /// Stop ARK server with a reason (authorized stop)
    pub fn stop_server_with_reason(&self, server_id: i64, reason: StopReason) -> Result<()> {
        println!("  [LIFECYCLE] Server {} stop requested | reason: {}", server_id, reason);

        // Register the stop reason BEFORE killing so the monitor thread sees it.
        {
            let mut reasons = self.pending_stop_reasons.lock().unwrap_or_else(|e| e.into_inner());
            reasons.insert(server_id, reason.clone());
        }

        // 1. Read target server ports + stored PID in one short DB scope (immediately released).
        let stop_info = if let Some(state) = self.app_handle.try_state::<crate::AppState>() {
            fetch_stop_target_info(&state.db, server_id, None)
        } else {
            StopTargetInfo::default()
        };
        let guardian_key = match stop_info.is_ase {
            Some(true) => -server_id.abs(),
            Some(false) => server_id.abs(),
            None => server_id,
        };

        // Notify Guardian watchdog synchronously BEFORE killing so watchdog never mistakes shutdown for a crash.
        if let Some(guardian) = self.app_handle.try_state::<crate::services::guardian::GuardianState>() {
            let mut marked_sync = false;
            if let Ok(guard) = guardian.0.try_lock() {
                if let Ok(mut stopping) = guard.stopping_servers.try_lock() {
                    stopping.insert(guardian_key);
                    marked_sync = true;
                    println!("🛡️ Guardian: Marked server {} (key {}) as intentionally stopping (sync)", server_id, guardian_key);
                }
            }
            if !marked_sync {
                let guardian_inner = guardian.0.clone();
                tauri::async_runtime::spawn(async move {
                    let guard = guardian_inner.lock().await;
                    guard.mark_as_stopping(guardian_key).await;
                });
            }
        }

        // 2. Remove from active `processes` map and snapshot other tracked PIDs (immediately released).
        let (other_tracked_pids, removed_proc) = {
            let mut processes = self.processes.lock().unwrap_or_else(|e| e.into_inner());
            let others: Vec<u32> = processes
                .iter()
                .filter(|(&sid, _)| sid != server_id)
                .map(|(_, p)| p.pid)
                .collect();
            let removed = processes.remove(&server_id);
            (others, removed)
        };

        // 3. Read protected ports & PIDs of other active servers in a separate short DB scope
        //    (never nested inside another `state.db` or `processes` lock!).
        let (protected_ports, protected_pids) = if let Some(state) = self.app_handle.try_state::<crate::AppState>() {
            fetch_protected_ports_and_pids(&state.db, server_id, stop_info.is_ase, &other_tracked_pids)
        } else {
            (Vec::new(), other_tracked_pids)
        };
        let safe_ports = filter_safe_ports(&stop_info.target_ports, &protected_ports);

        let preserve_updating_status = reason == StopReason::UpdateRequired
            && crate::services::server_installer::ACTIVE_SERVER_UPDATES
                .lock()
                .map(|set| set.contains(&server_id))
                .unwrap_or(false);

        if let Some(server_proc) = removed_proc {
            let uptime = server_proc.started_at.elapsed().as_secs();

            // Signal log watcher to stop.
            server_proc.stop_flag.store(true, Ordering::SeqCst);

            let killed_tracked = kill_ark_pid_if_verified(server_proc.pid, server_id, "SAFETY");

            // Fallback direct child handle kill.
            if let Some(mut child) = server_proc.child {
                let _ = child.kill();
                let _ = child.wait();
            }

            // Kill any lingering background process on ports (never touching other running servers).
            if !safe_ports.is_empty() {
                Self::kill_processes_on_ports_excluding(&safe_ports, &protected_pids);
            }

            if killed_tracked {
                wait_for_pids_exit(&[server_proc.pid], std::time::Duration::from_secs(4));
            }

            // Clear process_id and update status in DB (preserve 'updating' when stopping mid-update).
            if let Some(state) = self.app_handle.try_state::<crate::AppState>() {
                update_stopped_server_db(&state.db, server_id, stop_info.is_ase, preserve_updating_status);
            }

            // Emit lifecycle event.
            let _ = self.app_handle.emit(
                "server-lifecycle-event",
                ServerLifecycleEvent {
                    server_id,
                    event: "STOP".to_string(),
                    reason: Some(format!("{}", reason)),
                    exit_code: None,
                    uptime_seconds: Some(uptime),
                    timestamp: chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string(),
                },
            );

            if !preserve_updating_status {
                self.emit_status_change(server_id, "stopped");
            }

            // Send Discord webhook for server stop.
            let wh_handle = self.app_handle.clone();
            tauri::async_runtime::spawn(async move {
                let name = get_server_name(&wh_handle, server_id);
                send_discord_webhook(
                    &wh_handle,
                    "serverStop",
                    DiscordEmbed::server_stopped(&name),
                ).await;
            });
        } else {
            // Orphan cleanup path when server_id is absent from `self.processes`
            // (all OS commands and port cleanups execute with ZERO mutexes held).
            let mut killed_orphan = false;
            if let Some(pid) = stop_info.stored_pid {
                killed_orphan = kill_ark_pid_if_verified(pid, server_id, "PROCESS RECOVERY");
            }

            if !safe_ports.is_empty() {
                Self::kill_processes_on_ports_excluding(&safe_ports, &protected_pids);
            }

            if killed_orphan {
                if let Some(pid) = stop_info.stored_pid {
                    wait_for_pids_exit(&[pid], std::time::Duration::from_secs(4));
                }
            }

            if let Some(state) = self.app_handle.try_state::<crate::AppState>() {
                update_stopped_server_db(&state.db, server_id, stop_info.is_ase, preserve_updating_status);
            }

            // Emit lifecycle event.
            let _ = self.app_handle.emit(
                "server-lifecycle-event",
                ServerLifecycleEvent {
                    server_id,
                    event: "STOP".to_string(),
                    reason: Some(format!("{} (Orphan Cleanup)", reason)),
                    exit_code: None,
                    uptime_seconds: None,
                    timestamp: chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string(),
                },
            );

            if !preserve_updating_status {
                self.emit_status_change(server_id, "stopped");
            }
        }

        // Clean up the reason after stop completes.
        {
            let mut reasons = self.pending_stop_reasons.lock().unwrap_or_else(|e| e.into_inner());
            reasons.remove(&server_id);
        }

        Ok(())
    }

    /// Force stop all active background servers (used during app exit)
    pub fn stop_all_servers(&self) {
        let server_ids: Vec<i64> = {
            let procs = self.processes.lock().unwrap_or_else(|e| e.into_inner());
            procs.keys().cloned().collect()
        };

        for id in server_ids {
            println!("  ⏹️ Terminating background server {} on application exit...", id);
            let _ = self.stop_server_with_reason(id, StopReason::SystemShutdown);
        }
    }

    /// Stop ARK server (Force) — backward-compatible wrapper, defaults to UserAction
    pub fn stop_server(&self, server_id: i64) -> Result<()> {
        self.stop_server_with_reason(server_id, StopReason::UserAction)
    }

    /// Check if server is running (snapshots `processes` briefly; never holds mutexes across OS/DB work)
    pub fn is_running(&self, server_id: i64) -> bool {
        enum RunningSnapshot {
            NotTracked,
            StillRunning,
            ChildExited {
                exit_code: i32,
                is_loader: bool,
                install_path: PathBuf,
                server_type: String,
                pid: u32,
                query_port: u16,
                game_port: u16,
                other_pids: Vec<u32>,
            },
            CheckPid {
                pid: u32,
                install_path: PathBuf,
                server_type: String,
                query_port: u16,
                game_port: u16,
                other_pids: Vec<u32>,
            },
        }

        let snapshot = {
            let mut processes = self.processes.lock().unwrap_or_else(|e| e.into_inner());
            let other_pids: Vec<u32> = processes
                .iter()
                .filter(|(&sid, _)| sid != server_id)
                .map(|(_, p)| p.pid)
                .collect();

            if let Some(server_proc) = processes.get_mut(&server_id) {
                if let Some(ref mut child) = server_proc.child {
                    match child.try_wait() {
                        Ok(Some(status)) => RunningSnapshot::ChildExited {
                            exit_code: status.code().unwrap_or(-1),
                            is_loader: server_proc.is_loader,
                            install_path: server_proc.install_path.clone(),
                            server_type: server_proc.server_type.clone(),
                            pid: server_proc.pid,
                            query_port: server_proc.query_port,
                            game_port: server_proc.game_port,
                            other_pids,
                        },
                        Ok(None) => RunningSnapshot::StillRunning,
                        Err(e) => {
                            println!("  ❌ Server {} error checking status: {:?}", server_id, e);
                            RunningSnapshot::NotTracked
                        }
                    }
                } else {
                    RunningSnapshot::CheckPid {
                        pid: server_proc.pid,
                        install_path: server_proc.install_path.clone(),
                        server_type: server_proc.server_type.clone(),
                        query_port: server_proc.query_port,
                        game_port: server_proc.game_port,
                        other_pids,
                    }
                }
            } else {
                RunningSnapshot::NotTracked
            }
        };

        match snapshot {
            RunningSnapshot::NotTracked => false,
            RunningSnapshot::StillRunning => true,
            RunningSnapshot::ChildExited {
                exit_code,
                is_loader,
                install_path,
                server_type,
                pid,
                query_port,
                game_port,
                other_pids,
            } => {
                let mut handoff_pid = None;
                if is_loader && !self.has_pending_stop(server_id) {
                    for _ in 0..10 {
                        if let Some(new_pid) = find_game_server_pid_by_install_path(
                            &install_path.to_string_lossy(),
                            &server_type,
                            Some(pid),
                            Some(query_port),
                            Some(game_port),
                            Some(&other_pids),
                        ) {
                            if !other_pids.contains(&new_pid) {
                                handoff_pid = Some(new_pid);
                                break;
                            }
                        }
                        std::thread::sleep(std::time::Duration::from_millis(200));
                    }
                }

                if let Some(new_pid) = handoff_pid {
                    println!(
                        "  🔄 [Handoff] is_running: Handoff detected for server {}! Swapping tracking to PID {}.",
                        server_id, new_pid
                    );
                    {
                        let mut processes = self.processes.lock().unwrap_or_else(|e| e.into_inner());
                        if let Some(server_proc) = processes.get_mut(&server_id) {
                            if server_proc.pid == pid {
                                server_proc.pid = new_pid;
                                server_proc.child = None;
                                server_proc.is_loader = false;
                            }
                        }
                    }

                    if let Some(state) = self.app_handle.try_state::<AppState>() {
                        if let Ok(db) = state.db.lock() {
                            if let Ok(conn) = db.get_connection() {
                                let table = if server_type == "ASE" { "ase_servers" } else { "servers" };
                                let _ = conn.execute(
                                    &format!("UPDATE {} SET process_id = ?1 WHERE id = ?2", table),
                                    rusqlite::params![new_pid, server_id.abs()],
                                );
                            }
                        }
                        if let Some(guardian) = self.app_handle.try_state::<crate::services::guardian::GuardianState>() {
                            let guardian_inner = guardian.0.clone();
                            let app_clone = self.app_handle.clone();
                            let key = if server_type == "ASE" { -server_id.abs() } else { server_id };
                            let stop_reasons_ref = self.pending_stop_reasons.clone();
                            tauri::async_runtime::spawn(async move {
                                if stop_reasons_ref
                                    .lock()
                                    .map(|r| r.contains_key(&key) || r.contains_key(&server_id))
                                    .unwrap_or(false)
                                {
                                    return;
                                }
                                let guard = guardian_inner.lock().await;
                                guard.update_handoff_or_adopted_pid(app_clone, key, new_pid).await;
                            });
                        }
                    }
                    true
                } else {
                    let Some((_, reason)) = take_tracked_exit(
                        &self.processes, &self.pending_stop_reasons, server_id, Some(pid),
                    ) else {
                        return self.is_server_running(server_id);
                    };
                    let is_authorized = reason.is_some();
                    let is_clean_exit = exit_code == 0 || exit_code == 1 || exit_code == 3;
                    let status_str = if is_authorized || is_clean_exit { "stopped" } else { "crashed" };
                    println!(
                        "  ⚠️ Server {} exited with status: exit_code {} (status: {}, authorized: {})",
                        server_id, exit_code, status_str, is_authorized
                    );

                    self.emit_status_change(server_id, status_str);

                    if let Some(state) = self.app_handle.try_state::<AppState>() {
                        if let Ok(db) = state.db.lock() {
                            if let Ok(conn) = db.get_connection() {
                                let table = if server_type == "ASE" { "ase_servers" } else { "servers" };
                                let _ = conn.execute(
                                    &format!("UPDATE {} SET status = ?1 WHERE id = ?2", table),
                                    rusqlite::params![status_str, server_id.abs()],
                                );
                            }
                        }
                    }
                    false
                }
            }
            RunningSnapshot::CheckPid {
                pid,
                install_path,
                server_type,
                query_port,
                game_port,
                other_pids,
            } => {
                let mut is_alive = {
                    let target_pid = sysinfo::Pid::from_u32(pid);
                    let mut sys = sysinfo::System::new();
                    sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[target_pid]), true);
                    sys.process(target_pid).is_some()
                };

                let mut rediscovered_pid = None;
                if !is_alive && !self.has_pending_stop(server_id) {
                    if let Some(new_pid) = find_game_server_pid_by_install_path(
                        &install_path.to_string_lossy(),
                        &server_type,
                        None,
                        Some(query_port),
                        Some(game_port),
                        Some(&other_pids),
                    ) {
                        if !other_pids.contains(&new_pid) {
                            rediscovered_pid = Some(new_pid);
                            is_alive = true;
                        }
                    }
                }

                if let Some(new_pid) = rediscovered_pid {
                    println!(
                        "  🔄 [Handoff] is_running: Re-discovered running server {} with PID {}",
                        server_id, new_pid
                    );
                    let mut processes = self.processes.lock().unwrap_or_else(|e| e.into_inner());
                    if let Some(server_proc) = processes.get_mut(&server_id) {
                        if server_proc.pid == pid {
                            server_proc.pid = new_pid;
                        }
                    }
                    true
                } else if !is_alive {
                    if take_tracked_exit(
                        &self.processes, &self.pending_stop_reasons, server_id, Some(pid),
                    ).is_none() {
                        return self.is_server_running(server_id);
                    }
                    println!(
                        "  ⚠️ Server {} (PID {}) is no longer running",
                        server_id, pid
                    );

                    self.emit_status_change(server_id, "stopped");

                    if let Some(state) = self.app_handle.try_state::<AppState>() {
                        if let Ok(db) = state.db.lock() {
                            if let Ok(conn) = db.get_connection() {
                                let table = if server_type == "ASE" { "ase_servers" } else { "servers" };
                                let _ = conn.execute(
                                    &format!("UPDATE {} SET status = 'stopped' WHERE id = ?1", table),
                                    [server_id.abs()],
                                );
                            }
                        }
                    }
                    false
                } else {
                    true
                }
            }
        }
    }

    /// Restart server
    pub fn restart_server(
        &self,
        server_id: i64,
        server_type: &str,
        install_path: &PathBuf,
        map_name: &str,
        session_name: &str,
        game_port: u16,
        query_port: u16,
        rcon_port: u16,
        rcon_enabled: bool,
        max_players: i32,
        server_password: Option<&str>,
        admin_password: &str,
        ip_address: Option<&str>,
        cluster_id: Option<&str>,
        cluster_dir: Option<&str>,
        mods: Option<&[String]>,
        custom_args: Option<&str>,
        battleye_enabled: bool,
    ) -> Result<()> {
        if self.is_running(server_id) {
            self.stop_server(server_id)?;
        }

        // Reduced wait time for shorter restart delay
        std::thread::sleep(std::time::Duration::from_secs(1));

        self.start_server(
            server_id,
            server_type,
            install_path,
            map_name,
            session_name,
            game_port,
            query_port,
            rcon_port,
            rcon_enabled,
            max_players,
            server_password,
            admin_password,
            ip_address,
            cluster_id,
            cluster_dir,
            mods,
            custom_args,
            battleye_enabled,
        )
    }

    /// Show the hidden server window
    pub fn show_server_window(&self, server_id: i64) -> Result<()> {
        let processes = self.processes.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(server_proc) = processes.get(&server_id) {
            let pid = server_proc.pid;
            let is_ase = server_proc.server_type == "ASE";
            println!("  🖥️ Attempting to show console window for server {} (PID: {})", server_id, pid);
            #[cfg(target_os = "windows")]
            {
                // First try: show by exact PID
                window_hider::show_process_window(pid);
                // Second try: find child of PID via Toolhelp if loader or wrapper
                if let Some(child_pid) = find_child_pid_via_toolhelp(pid, is_ase) {
                    window_hider::show_process_window(child_pid);
                }
            }
            Ok(())
        } else {
            Err(anyhow::anyhow!("Server is not running"))
        }
    }

    /// Check if a server process has completed its startup logs/ticking
    pub fn is_startup_confirmed(&self, server_id: i64) -> bool {
        let processes = self.processes.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(proc) = processes.get(&server_id) {
            proc.startup_confirmed.load(std::sync::atomic::Ordering::Relaxed)
        } else {
            false
        }
    }

    /// Register an already running process back into the process manager (used for recovery on manager restart)
    pub fn register_running_process(
        &self,
        server_id: i64,
        pid: u32,
        install_path: std::path::PathBuf,
        server_type: String,
        query_port: u16,
        game_port: u16,
        ip_address: Option<String>,
    ) {
        // Do not auto-register process if server is currently stopping or queued for stop
        {
            let reasons = self.pending_stop_reasons.lock().unwrap_or_else(|e| e.into_inner());
            if reasons.contains_key(&server_id) {
                println!("  🛑 [PROCESS RECOVERY] Skipping auto-register of server {} because it has a pending stop signal.", server_id);
                return;
            }
        }

        let mut processes = self.processes.lock().unwrap_or_else(|e| e.into_inner());
        
        // Strict Process Exclusivity: ensure no other server is already tracking this PID
        if processes.values().any(|p| p.pid == pid) {
            println!(
                "  🛡️ [PROCESS RECOVERY] Skipping auto-register of server {}: PID {} is already owned by another server.",
                server_id, pid
            );
            return;
        }

        // Only insert if not already tracked
        if !processes.contains_key(&server_id) {
            let stop_flag = Arc::new(AtomicBool::new(false));
            let startup_confirmed = Arc::new(AtomicBool::new(true));

            processes.insert(server_id, ServerProcess {
                child: None,
                pid,
                start_time: None,
                install_path: install_path.clone(),
                server_type: server_type.clone(),
                stop_flag,
                query_port,
                started_at: std::time::Instant::now(),
                is_online: true,
                ip_address,
                startup_confirmed,
                has_been_online: true,
                game_port,
                is_loader: false,
            });

            println!(
                "  🛡️ [PROCESS RECOVERY] Registered active {} server {} (PID: {}, Query Port: {}, Game Port: {})",
                server_type, server_id, pid, query_port, game_port
            );
        }
    }

    /// Get all active PIDs currently tracked across all servers
    pub fn get_active_pids(&self) -> Vec<u32> {
        let processes = self.processes.lock().unwrap_or_else(|e| e.into_inner());
        processes.values().map(|p| p.pid).collect()
    }

    /// Get all active PIDs excluding a specific server ID
    pub fn get_other_active_pids(&self, exclude_server_id: i64) -> Vec<u32> {
        let processes = self.processes.lock().unwrap_or_else(|e| e.into_inner());
        processes.iter()
            .filter(|(&id, _)| id != exclude_server_id)
            .map(|(_, p)| p.pid)
            .collect()
    }

    /// Clear tracking entry and pending stop reason for a server (used prior to forced restart)
    pub fn force_cleanup_server_entry(&self, server_id: i64) {
        let _ = take_tracked_exit(&self.processes, &self.pending_stop_reasons, server_id, None);
    }
}

/// Triggers intelligent repair for a server (quarantines proxy DLLs, clears temp compile caches, and safely restarts with all mods preserved)
pub async fn trigger_intelligent_repair(app_handle: tauri::AppHandle, server_id: i64) -> anyhow::Result<()> {
    let state = app_handle.try_state::<crate::AppState>()
        .ok_or_else(|| anyhow::anyhow!("Failed to get AppState"))?;

    // CRITICAL SAFETY CHECK: If server is already running, do NOT touch files or trigger duplicate starts!
    if state.process_manager.is_running(server_id) {
        println!("  🛡️ Auto-repair: Server {} is already running! Preserving active server process.", server_id);
        return Ok(());
    }
        
    let install_path = {
        let db = state.db.lock().map_err(|e| anyhow::anyhow!(e.to_string()))?;
        let conn = db.get_connection().map_err(|_| anyhow::anyhow!("Failed to get DB connection"))?;
        let path: String = conn.query_row(
            "SELECT install_path FROM servers WHERE id = ?1",
            [server_id],
            |row| row.get(0),
        ).unwrap_or_default();
        path
    };

    let name = crate::services::process_manager::get_server_name(&app_handle, server_id);
    
    // Notify Discord
    crate::services::discord::send_discord_webhook(
        &app_handle,
        "serverRecovery",
        crate::services::discord::DiscordEmbed::server_recovery(
            &name,
            true,
            "Intelligent Mode auto-repair triggered. Quarantining proxy DLLs, clearing temporary caches, and safely restarting server...",
        ),
    ).await;

    println!("  🔧 Auto-repair: Starting safe repair process for server {}", server_id);
    
    // Emit starting message
    let _ = app_handle.emit(
        "server_log",
        ServerLogEvent {
            server_id,
            line: "[Manager] Auto-repair: Waiting 3 seconds before safe repair...".to_string(),
            is_stderr: false,
        },
    );
    
    tokio::time::sleep(tokio::time::Duration::from_secs(3)).await;
    
    // 1. Quarantine proxy DLLs to prevent immediate startup crashes after updates
    let _ = state.plugin_manager.quarantine_proxy_dlls(server_id);
    println!("  🛡️ Auto-repair: Quarantined proxy DLLs for server {}", server_id);

    // 2. Clear ONLY temporary caches (.temp), NEVER touch active installed mod files!
    // Deleting ShooterGame/Binaries/Win64/ShooterGame/Mods wipes player mod items in savegames.
    let temp_folder = std::path::PathBuf::from(&install_path)
        .join("ShooterGame")
        .join("Binaries")
        .join("Win64")
        .join("ShooterGame")
        .join(".temp");
    if temp_folder.exists() {
        println!("  🗑️ Auto-repair: Clearing temporary compile cache at {:?}", temp_folder);
        let _ = std::fs::remove_dir_all(&temp_folder);
    }
    
    // Also try alternate temp location
    let alt_temp = std::path::PathBuf::from(&install_path)
        .join("ShooterGame")
        .join("Mods")
        .join(".temp");
    if alt_temp.exists() {
        let _ = std::fs::remove_dir_all(&alt_temp);
    }
    
    let _ = app_handle.emit(
        "server_log",
        ServerLogEvent {
            server_id,
            line: "[Manager] Auto-repair: Proxy DLLs quarantined and temp cache purged. Safely starting server with all configured mods...".to_string(),
            is_stderr: false,
        },
    );
    
    // CRITICAL DATA INTEGRITY FIX: Always start with mods preserved!
    // Automated repair must NEVER launch without mods because doing so wipes modded structures/items from the world save.
    if let Err(e) = crate::commands::server::start_server(
        app_handle.clone(),
        server_id,
        false,
    ).await {
        let err_str = e.to_string();
        if err_str.to_lowercase().contains("already running") {
            println!("  ℹ️ Auto-repair: Server {} is already running — active instance preserved.", server_id);
            return Ok(());
        }

        println!("  ❌ Auto-repair failed for server {}: {}", server_id, err_str);
        let _ = app_handle.emit(
            "server_log",
            ServerLogEvent {
                server_id,
                line: format!("[Manager] Auto-repair failed: {}. Please restart manually.", err_str),
                is_stderr: true,
            },
        );

        crate::services::discord::send_discord_webhook(
            &app_handle,
            "serverRecovery",
            crate::services::discord::DiscordEmbed::server_recovery(
                &name,
                false,
                &format!("Auto-repair failed: {}. Manual intervention is required.", err_str),
            ),
        ).await;
        if let Ok(db) = state.db.lock() {
            if let Ok(conn) = db.get_connection() {
                let _ = conn.execute(
                    "UPDATE servers SET status = ?1 WHERE id = ?2",
                    rusqlite::params!["stopped", server_id],
                );
            }
        }
        return Err(anyhow::anyhow!("Auto-repair failed: {}", err_str));
    }

    println!("  ✅ Auto-repair: Server {} safely restarted with mods preserved", server_id);
    let _ = app_handle.emit(
        "server_log",
        ServerLogEvent {
            server_id,
            line: "[Manager] Auto-repair successful! Server restarted with all configured mods.".to_string(),
            is_stderr: false,
        },
    );

    crate::services::discord::send_discord_webhook(
        &app_handle,
        "serverRecovery",
        crate::services::discord::DiscordEmbed::server_recovery(
            &name,
            true,
            "Auto-repair successful! Temp caches cleared, proxy DLLs quarantined, and server restarted safely with all mods.",
        ),
    ).await;
    
    Ok(())
}

const ROGUE_OR_INVALID_MOD_IDS: &[&str] =
    &["960144", "982315", "980421", "947113", "945244", "952876"];

struct MergedLaunchMods {
    mods: Vec<String>,
    detected_map_mod: Option<String>,
    extra_args: Vec<String>,
}

fn split_custom_args(custom: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;
    for c in custom.chars() {
        match c {
            '"' | '\'' => in_quotes = !in_quotes,
            ' ' | '\t' if !in_quotes => {
                if !current.is_empty() {
                    parts.push(current.clone());
                    current.clear();
                }
            }
            _ => current.push(c),
        }
    }
    if !current.is_empty() {
        parts.push(current);
    }
    parts
}

/// Resolves map mod precedence (explicit valid `-MapModID=` wins over defaults)
/// and merges DB mods + custom `-mods=` into one deduplicated list while emitting
/// at most one `-MapModID=` flag and zero duplicate `-mods=` flags in `extra_args`.
fn resolve_and_merge_launch_mods_and_args(
    effective_map: &str,
    server_type: &str,
    is_official: bool,
    db_mods: Vec<String>,
    custom_args: Option<&str>,
) -> MergedLaunchMods {
    let mut valid_mods: Vec<String> = Vec::new();
    let push_unique = |list: &mut Vec<String>, id: &str| {
        let trimmed = id.trim();
        if !trimmed.is_empty()
            && trimmed != "0"
            && trimmed.chars().all(|c| c.is_ascii_digit())
            && !ROGUE_OR_INVALID_MOD_IDS.contains(&trimmed)
            && !list.iter().any(|existing| existing == trimmed)
        {
            list.push(trimmed.to_string());
        }
    };

    for m in &db_mods {
        push_unique(&mut valid_mods, m);
    }

    let mut explicit_map_mod: Option<String> = None;
    let mut extra_args: Vec<String> = Vec::new();
    if let Some(custom) = custom_args {
        for s in split_custom_args(custom) {
            let lower = s.to_ascii_lowercase();
            if server_type != "ASE" && lower.starts_with("-activeevent=") {
                continue;
            }
            if lower.starts_with("-mapmodid=") {
                if is_official {
                    continue;
                }
                let id = s.split_once('=').map(|(_, v)| v.trim()).unwrap_or("");
                if !id.is_empty()
                    && id != "0"
                    && id.chars().all(|c| c.is_ascii_digit())
                    && !ROGUE_OR_INVALID_MOD_IDS.contains(&id)
                {
                    explicit_map_mod = Some(id.to_string());
                }
                continue;
            }
            if lower.starts_with("-mods=") {
                if let Some((_, val)) = s.split_once('=') {
                    for id in val.split(',') {
                        push_unique(&mut valid_mods, id);
                    }
                }
                continue;
            }
            if ROGUE_OR_INVALID_MOD_IDS.iter().any(|bad| lower.contains(bad)) {
                continue;
            }
            extra_args.push(s);
        }
    }

    // Explicit valid -MapModID= from custom_args takes precedence over hardcoded map defaults.
    let detected_map_mod: Option<String> = if is_official {
        None
    } else {
        explicit_map_mod
            .clone()
            .or_else(|| crate::services::config_generator::resolve_map_mod_id(effective_map, &valid_mods))
    };

    if let Some(ref map_mod_id) = detected_map_mod {
        if !valid_mods.contains(map_mod_id) {
            valid_mods.insert(0, map_mod_id.clone());
        }
        // Emit a single canonical -MapModID= when explicitly requested or non-official
        if explicit_map_mod.is_some() {
            extra_args.insert(0, format!("-MapModID={}", map_mod_id));
        }
    } else if effective_map == "Astraeos_WP" || effective_map == "Astraeos" {
        valid_mods.retain(|m| m != "988598");
    }

    let known_map_mods = [
        ("893657", "Svartalfheim (Free)"),
        ("928623", "Svartalfheim"),
        ("962796", "Svartalfheim (Premium)"),
        ("935835", "Forglar (Free)"),
        ("1009169", "Forglar (Premium)"),
        ("965379", "Amissa"),
        ("940428", "Amissa"),
        ("939532", "Insaluna"),
        ("935639", "Insaluna"),
        ("935048", "Temptress Lagoon"),
        ("932906", "Reverence"),
        ("1376189", "Bjarnheim"),
        ("1465909", "Scorched Earth Reborn"),
        ("1460513", "The Island Reforged"),
        ("949666", "ClubARK"),
        ("1016843", "Althemia"),
        ("944358", "Vanna"),
        ("965905", "TaeniaStella"),
    ];

    let is_the_island = effective_map.eq_ignore_ascii_case("TheIsland_WP")
        || effective_map.eq_ignore_ascii_case("TheIsland");
    let is_scorched = effective_map.eq_ignore_ascii_case("ScorchedEarth_WP")
        || effective_map.eq_ignore_ascii_case("ScorchedEarth");

    if is_official {
        for (m_id, _) in &known_map_mods {
            if (*m_id == "1460513" && is_the_island) || (*m_id == "1465909" && is_scorched) {
                continue;
            }
            valid_mods.retain(|m| m != *m_id);
        }
    } else if let Some(ref map_mod_id) = detected_map_mod {
        for (m_id, _) in &known_map_mods {
            if m_id != map_mod_id {
                valid_mods.retain(|m| m != *m_id);
            }
        }
    }

    MergedLaunchMods {
        mods: valid_mods,
        detected_map_mod,
        extra_args,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Database;

    #[test]
    fn concurrent_stop_poll_and_monitor_claim_one_authorized_exit() {
        let stop_flag = Arc::new(AtomicBool::new(false));
        let proc = ServerProcess {
            child: None,
            pid: 42,
            start_time: Some(100),
            install_path: PathBuf::new(),
            server_type: "ASA".to_owned(),
            stop_flag: stop_flag.clone(),
            query_port: 0,
            started_at: std::time::Instant::now(),
            is_online: true,
            ip_address: None,
            startup_confirmed: Arc::new(AtomicBool::new(true)),
            has_been_online: true,
            game_port: 0,
            is_loader: false,
        };
        let processes = Mutex::new(HashMap::from([(7, proc)]));
        let reasons = Mutex::new(HashMap::from([
            (7, StopReason::UserAction),
            (-7, StopReason::ScheduledRestart),
        ]));

        // A stale snapshot from a previous run must not consume the current reason.
        assert!(take_tracked_exit(&processes, &reasons, 7, Some(41)).is_none());
        assert!(!stop_flag.load(Ordering::SeqCst));
        let claims = std::thread::scope(|scope| {
            let claim = || take_tracked_exit(&processes, &reasons, 7, Some(42))
                .map(|(_, reason)| reason);
            let monitor = scope.spawn(claim);
            let poll = scope.spawn(claim);
            [monitor.join().unwrap(), poll.join().unwrap()]
        });
        assert_eq!(claims.into_iter().flatten().collect::<Vec<_>>(), vec![Some(StopReason::UserAction)]);
        assert!(stop_flag.load(Ordering::SeqCst));
        assert_eq!(reasons.lock().unwrap().get(&-7), Some(&StopReason::ScheduledRestart));
        // ASE may be monitored by its launcher alone, leaving no tracked PID here.
        assert!(take_tracked_exit(&processes, &reasons, -7, None).is_none());
        assert!(reasons.lock().unwrap().is_empty());
    }

    fn create_temp_db(suffix: &str) -> (PathBuf, Arc<Mutex<Database>>) {
        let dir = std::env::temp_dir().join(format!(
            "asm_pm_test_{}_{}_{}",
            suffix,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = std::fs::create_dir_all(&dir);
        let db_path = dir.join("test.db");
        let db = Database::new(db_path).expect("failed to initialize test database");
        (dir, Arc::new(Mutex::new(db)))
    }

    #[test]
    fn test_filter_safe_ports_excludes_other_running_servers() {
        let candidate = vec![7777, 27015, 27020, 0];
        let protected = vec![27015, 27022];
        let safe = filter_safe_ports(&candidate, &protected);
        assert_eq!(safe, vec![7777, 27020]);
    }

    #[test]
    fn test_stop_db_helpers_no_reentrant_deadlock_and_preserve_updating_status() {
        let (tmp_dir, db) = create_temp_db("reentrant");

        {
            let guard = db.lock().unwrap();
            let conn = guard.get_connection().unwrap();
            conn.execute(
                "INSERT INTO servers (id, name, server_type, install_path, status, game_port, query_port, rcon_port, admin_password, map_name, session_name, process_id)
                 VALUES (1, 'UpdateTarget', 'ASA', 'C:\\Servers\\Target', 'updating', 7777, 27015, 27020, 'adm', 'TheIsland_WP', 'Target', 43210)",
                [],
            ).unwrap();
            conn.execute(
                "INSERT INTO servers (id, name, server_type, install_path, status, game_port, query_port, rcon_port, admin_password, map_name, session_name, process_id)
                 VALUES (2, 'ActivePeer', 'ASA', 'C:\\Servers\\Peer', 'online', 7779, 27016, 27021, 'adm', 'ScorchedEarth_WP', 'Peer', 55555)",
                [],
            ).unwrap();
            conn.execute(
                "INSERT INTO ase_servers (id, name, install_path, status, port, query_port, rcon_port, process_id)
                 VALUES (1, 'ActiveAseSibling', 'C:\\ASE\\One', 'running', 7781, 27017, 27022, 66666)",
                [],
            ).unwrap();
        }

        let db_clone = Arc::clone(&db);
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let stop_info = fetch_stop_target_info(&db_clone, 1, Some(false));
            let (protected_ports, protected_pids) =
                fetch_protected_ports_and_pids(&db_clone, 1, stop_info.is_ase, &[99999]);
            let safe_ports = filter_safe_ports(&stop_info.target_ports, &protected_ports);
            update_stopped_server_db(&db_clone, 1, stop_info.is_ase, true);
            tx.send((stop_info, protected_ports, protected_pids, safe_ports)).unwrap();
        });

        let (stop_info, protected_ports, protected_pids, safe_ports) = rx
            .recv_timeout(std::time::Duration::from_secs(3))
            .expect("stop DB helpers deadlocked");

        assert_eq!(stop_info.is_ase, Some(false));
        assert_eq!(stop_info.stored_pid, Some(43210));
        assert_eq!(safe_ports, vec![7777, 27015, 27020]);
        assert!(protected_ports.contains(&7779));
        assert!(protected_ports.contains(&7781));
        assert!(protected_pids.contains(&99999));
        assert!(protected_pids.contains(&55555));
        assert!(protected_pids.contains(&66666));

        {
            let guard = db.lock().unwrap();
            let conn = guard.get_connection().unwrap();
            let (status, pid): (String, Option<i64>) = conn
                .query_row("SELECT status, process_id FROM servers WHERE id = 1", [], |r| Ok((r.get(0)?, r.get(1)?)))
                .unwrap();
            assert_eq!(status, "updating");
            assert_eq!(pid, None);
        }

        update_stopped_server_db(&db, 1, Some(false), false);

        {
            let guard = db.lock().unwrap();
            let conn = guard.get_connection().unwrap();
            let status_after_normal: String = conn
                .query_row("SELECT status FROM servers WHERE id = 1", [], |r| r.get(0))
                .unwrap();
            assert_eq!(status_after_normal, "stopped");
        }

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn test_concurrent_db_and_processes_no_abba_deadlock() {
        let (tmp_dir, db) = create_temp_db("abba");
        let processes: Arc<Mutex<HashMap<i64, u32>>> = Arc::new(Mutex::new(HashMap::new()));
        let stop = Arc::new(AtomicBool::new(false));

        {
            let guard = db.lock().unwrap();
            let conn = guard.get_connection().unwrap();
            conn.execute(
                "INSERT INTO servers (id, name, server_type, install_path, status, game_port, query_port, rcon_port, admin_password, map_name, session_name)
                 VALUES (1, 'S1', 'ASA', 'C:\\S1', 'online', 7777, 27015, 27020, 'adm', 'TheIsland_WP', 'S1')",
                [],
            ).unwrap();
        }

        let (done_tx, done_rx) = std::sync::mpsc::channel();
        let db1 = Arc::clone(&db);
        let p1 = Arc::clone(&processes);
        let s1 = Arc::clone(&stop);
        let tx1 = done_tx.clone();
        std::thread::spawn(move || {
            for i in 0..250u32 {
                if s1.load(Ordering::Relaxed) { break; }
                {
                    let mut guard = p1.lock().unwrap();
                    guard.insert(1, 1000 + i);
                }
                let _ = fetch_stop_target_info(&db1, 1, Some(false));
            }
            let _ = tx1.send(());
        });

        let db2 = Arc::clone(&db);
        let p2 = Arc::clone(&processes);
        let s2 = Arc::clone(&stop);
        std::thread::spawn(move || {
            for _ in 0..250u32 {
                if s2.load(Ordering::Relaxed) { break; }
                let _ = fetch_protected_ports_and_pids(&db2, 1, Some(false), &[]);
                {
                    let guard = p2.lock().unwrap();
                    let _ = guard.len();
                }
            }
            let _ = done_tx.send(());
        });

        done_rx
            .recv_timeout(std::time::Duration::from_secs(5))
            .expect("Thread 1 timed out (potential ABBA deadlock)");
        done_rx
            .recv_timeout(std::time::Duration::from_secs(5))
            .expect("Thread 2 timed out (potential ABBA deadlock)");
        stop.store(true, Ordering::Relaxed);

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn test_run_command_output_with_timeout() {
        #[cfg(target_os = "windows")]
        let out = run_command_output_with_timeout(
            Command::new("cmd").args(["/C", "echo ok"]).no_window(),
            std::time::Duration::from_secs(3),
        );
        #[cfg(not(target_os = "windows"))]
        let out = run_command_output_with_timeout(
            Command::new("sh").args(["-c", "echo ok"]),
            std::time::Duration::from_secs(3),
        );
        let output = out.expect("fast command should finish before timeout");
        assert!(String::from_utf8_lossy(&output.stdout).contains("ok"));

        #[cfg(target_os = "windows")]
        let timed_out = run_command_output_with_timeout(
            Command::new("ping").args(["-n", "6", "127.0.0.1"]).no_window(),
            std::time::Duration::from_millis(120),
        );
        #[cfg(not(target_os = "windows"))]
        let timed_out = run_command_output_with_timeout(
            Command::new("sleep").args(["5"]),
            std::time::Duration::from_millis(120),
        );
        assert!(timed_out.is_none(), "slow command should abort on timeout");
    }

    #[test]
    fn forglar_explicit_map_mod_precedence_and_single_mods_flag() {
        let merged = resolve_and_merge_launch_mods_and_args(
            "Forglar_WP",
            "ASA",
            false,
            vec![],
            Some("-MapModID=1009169 -mods=1009169,12345 -crossplay"),
        );
        assert_eq!(merged.detected_map_mod.as_deref(), Some("1009169"));
        assert_eq!(merged.mods, vec!["1009169", "12345"]);
        assert_eq!(
            merged.extra_args.iter().filter(|a| a.to_lowercase().starts_with("-mods=")).count(),
            0,
            "extra_args must never contain a duplicate -mods= flag"
        );
        assert_eq!(
            merged.extra_args.iter().filter(|a| a.to_lowercase().starts_with("-mapmodid=")).count(),
            1
        );
        assert!(merged.extra_args.contains(&"-MapModID=1009169".to_string()));
    }

    #[test]
    fn forglar_stale_invalid_ids_are_stripped_to_valid_free_default() {
        let merged = resolve_and_merge_launch_mods_and_args(
            "Forglar_WP",
            "ASA",
            false,
            vec!["952876".to_string()],
            Some("-MapModID=947113 -mods=947113,945244"),
        );
        assert_eq!(merged.detected_map_mod.as_deref(), Some("935835"));
        assert_eq!(merged.mods, vec!["935835"]);
        assert!(merged.extra_args.is_empty());
    }
}


