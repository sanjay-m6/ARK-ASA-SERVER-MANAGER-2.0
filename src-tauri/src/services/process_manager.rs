use anyhow::{Context, Result};
use serde::Serialize;
use std::collections::HashMap;
use std::fs::File;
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
use std::os::windows::io::AsRawHandle;
#[cfg(target_os = "windows")]
use windows_sys::Win32::System::Threading::{SetProcessAffinityMask, SetPriorityClass, HIGH_PRIORITY_CLASS, ABOVE_NORMAL_PRIORITY_CLASS, NORMAL_PRIORITY_CLASS, IDLE_PRIORITY_CLASS, BELOW_NORMAL_PRIORITY_CLASS};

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
            if let Ok(output) = Command::new("netstat")
                .args(["-ano", "-p", "UDP"])
                .no_window()
                .output()
            {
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
                                            if let Ok(task_out) = Command::new("tasklist")
                                                .args(["/FI", &format!("PID eq {}", pid), "/FO", "CSV", "/NH"])
                                                .no_window()
                                                .output()
                                            {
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
            loop {
                std::thread::sleep(std::time::Duration::from_secs(3)); // Check every 3s
                tick_counter = tick_counter.wrapping_add(1);

                // Collect servers that need querying (running processes)
                let mut servers_to_query: Vec<(i64, String, u16)> = Vec::new();
                // 1. Check process status (Fast, holds lock)
                let crashed_servers = {
                    let mut p_lock = monitor_processes.lock().unwrap_or_else(|e| e.into_inner());
                    let mut to_remove: Vec<(i64, i32, u16, Option<String>, bool, bool)> = Vec::new();
                    let current_server_pids: Vec<(i64, u32)> = p_lock.iter().map(|(&sid, p)| (sid, p.pid)).collect();

                    for (id, proc) in p_lock.iter_mut() {
                        let mut has_exited = false;
                        let mut status_code = -1;
                        let other_pids: Vec<u32> = current_server_pids.iter().filter(|(sid, _)| sid != id).map(|(_, pid)| *pid).collect();

                        if let Some(ref mut child) = proc.child {
                            match child.try_wait() {
                                Ok(Some(status)) => {
                                    // Parent exited. Only search for child handoff if launched via an API loader
                                    // and no intentional stop was requested for this server.
                                    let is_stopping_server = monitor_stop_reasons
                                        .lock()
                                        .map(|r| r.contains_key(id))
                                        .unwrap_or(false);
                                    let mut handoff_pid = None;
                                    if proc.is_loader && !is_stopping_server {
                                        for _ in 0..10 {
                                            if let Some(new_pid) = find_game_server_pid_by_install_path(
                                                &proc.install_path.to_string_lossy(),
                                                &proc.server_type,
                                                Some(proc.pid),
                                                Some(proc.query_port),
                                                Some(proc.game_port),
                                                Some(&other_pids),
                                            ) {
                                                if !other_pids.contains(&new_pid) {
                                                    handoff_pid = Some(new_pid);
                                                    break;
                                                }
                                            }
                                            std::thread::sleep(std::time::Duration::from_millis(250));
                                        }
                                    }

                                    if let Some(new_pid) = handoff_pid {
                                        println!("  🔄 [Handoff] Monitor: Handoff detected for server {}! Swapping tracking to PID {}.", id, new_pid);
                                        proc.pid = new_pid;
                                        proc.child = None;
                                        proc.is_loader = false;

                                        // Update process_id in DB
                                        if let Some(state) = monitor_handle.try_state::<AppState>() {
                                            if let Ok(db) = state.db.lock() {
                                                if let Ok(conn) = db.get_connection() {
                                                    let table = if proc.server_type == "ASE" { "ase_servers" } else { "servers" };
                                                    let _ = conn.execute(
                                                        &format!("UPDATE {} SET process_id = ?1 WHERE id = ?2", table),
                                                        rusqlite::params![new_pid, *id],
                                                    );
                                                }
                                            }
                                            // Update Guardian Watchdog
                                            if let Some(guardian) = monitor_handle.try_state::<crate::services::guardian::GuardianState>() {
                                                let guardian_inner = guardian.0.clone();
                                                let app_clone = monitor_handle.clone();
                                                let is_ase = proc.server_type == "ASE";
                                                let server_id = *id;
                                                tauri::async_runtime::spawn(async move {
                                                    let guard = guardian_inner.lock().await;
                                                    if is_ase {
                                                        guard.register_ase_server(app_clone, server_id, new_pid).await;
                                                    } else {
                                                        guard.register_server(app_clone, server_id, new_pid).await;
                                                    }
                                                });
                                            }
                                        }
                                    } else {
                                        has_exited = true;
                                        status_code = status.code().unwrap_or(-1);
                                    }
                                }
                                Ok(None) => {}
                                Err(e) => {
                                    println!("  ❌ Monitor failed to check server {}: {}", id, e);
                                }
                            }
                        } else {
                            // Tracking by system PID (child is None)
                            // Use targeted single-PID refresh instead of scanning all processes
                            let mut is_alive = {
                                let target_pid = sysinfo::Pid::from_u32(proc.pid);
                                let mut sys = sysinfo::System::new();
                                sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[target_pid]), true);
                                sys.process(target_pid).is_some()
                            };

                            // If targeted PID not found, try to locate game server via install path/ports before declaring dead
                            // unless an intentional stop was already requested for this server.
                            let is_stopping_server = monitor_stop_reasons
                                .lock()
                                .map(|r| r.contains_key(id))
                                .unwrap_or(false);
                            if !is_alive && !is_stopping_server {
                                if let Some(new_pid) = find_game_server_pid_by_install_path(
                                    &proc.install_path.to_string_lossy(),
                                    &proc.server_type,
                                    None,
                                    Some(proc.query_port),
                                    Some(proc.game_port),
                                    Some(&other_pids),
                                ) {
                                    if !other_pids.contains(&new_pid) {
                                        println!("  🔄 [Handoff] Monitor: Re-discovered running server {} with PID {}", id, new_pid);
                                        proc.pid = new_pid;
                                        is_alive = true;
                                    }
                                }
                            }

                            if !is_alive {
                                has_exited = true;
                                status_code = -1;
                            }
                        }

                        if has_exited {
                            let uptime = proc.started_at.elapsed().as_secs();

                            // Check if this was an authorized stop
                            let stop_reason = {
                                let mut reasons = monitor_stop_reasons.lock().unwrap_or_else(|e| e.into_inner());
                                reasons.remove(id)
                            };
                            let is_authorized = stop_reason.is_some();
                            let reason_str = stop_reason
                                .as_ref()
                                .map(|r| format!("{}", r))
                                .unwrap_or_else(|| "UNAUTHORIZED_TERMINATION".to_string());

                            println!(
                                "  [LIFECYCLE] Server {} exited | code: {} | uptime: {}s | reason: {}",
                                id, status_code, uptime, reason_str
                            );

                            // Emit lifecycle event for frontend audit trail
                            let _ = monitor_handle.emit(
                                "server-lifecycle-event",
                                ServerLifecycleEvent {
                                    server_id: *id,
                                    event: if is_authorized { "STOP".to_string() } else { "CRASH".to_string() },
                                    reason: Some(reason_str),
                                    exit_code: Some(status_code),
                                    uptime_seconds: Some(uptime),
                                    timestamp: chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string(),
                                },
                            );

                            to_remove.push((*id, status_code, proc.query_port, proc.ip_address.clone(), proc.has_been_online, is_authorized));

                            // Signal log watcher to stop
                            proc.stop_flag.store(true, Ordering::SeqCst);
                        } else {
                            // Process is running. Add to query list.
                            let query_ip = proc.ip_address.clone().unwrap_or_else(|| "127.0.0.1".to_string());
                            servers_to_query.push((*id, query_ip, proc.query_port));
                        }
                    }

                    // Remove exited servers from the process list
                    for (id, _, _, _, _, _) in &to_remove {
                        p_lock.remove(id);
                    }
                    to_remove
                }; // Lock released

                // 2. Query Servers (Slow, NO lock)
                let mut status_updates: Vec<(i64, String)> = Vec::new();
                
                for (id, ip, port) in servers_to_query {
                    let mut is_reachable_query = network::query_server(&ip, port);
                    
                    // Fallback: If query failed and IP is not localhost, try localhost
                    if !is_reachable_query && ip != "127.0.0.1" && ip != "0.0.0.0" {
                         is_reachable_query = network::query_server("127.0.0.1", port);
                         if is_reachable_query {
                             println!("  ⚠️ Server {} reachable on localhost (fallback) but not on configured IP {}", id, ip);
                         }
                    }
                    
                    // Re-acquire lock to update state
                    // We must check if the process still exists (it might have been stopped/crashed in the meantime)
                    let mut p_lock = monitor_processes.lock().unwrap_or_else(|e| e.into_inner());
                    
                    if let Some(proc) = p_lock.get_mut(&id) {
                        let _message_startup_confirmed = proc.startup_confirmed.load(Ordering::Relaxed);
                        
                            // DETERMINE DESIRED STATUS
                            // If reachable via network OR logs confirm startup -> online
                            let startup_confirmed = proc.startup_confirmed.load(Ordering::Relaxed);
                            let is_reachable = is_reachable_query || startup_confirmed;
                        
                            // STATE TRANSITION LOGIC
                            if is_reachable && !proc.is_online {
                                 // Transition: Starting -> Online
                                 // Update DB first
                                 if let Some(state) = monitor_handle.try_state::<AppState>() {
                                    if let Ok(db) = state.db.lock() {
                                        if let Ok(conn) = db.get_connection() {
                                            match conn.execute(
                                                "UPDATE servers SET status = 'online' WHERE id = ?1",
                                                rusqlite::params![id],
                                            ) {
                                                Ok(_) => {
                                                    println!("  🟢 Server {} state persisted: ONLINE (Reachable: {}, Startup Logs: {})", id, is_reachable_query, startup_confirmed);
                                                    proc.is_online = true;
                                                    proc.has_been_online = true;
                                                    status_updates.push((id, "online".to_string()));
                                                    
                                                    // CRITICAL: Tell the dedicated webhook thread that we are online!
                                                    // If we reached here via network query before the log printed, we still want the webhook to fire.
                                                    if !startup_confirmed {
                                                        proc.startup_confirmed.store(true, Ordering::SeqCst);
                                                    }
                                                    // Monitor loop only handles state transition.
                                                },
                                                Err(e) => println!("  ❌ DB Update Failed for Server {}: {}", id, e),
                                            }
                                        } else {
                                            println!("  ❌ get_connection Failed for Server {}", id);
                                        }
                                    } else {
                                        println!("  ❌ db.lock Failed for Server {}", id);
                                    }
                                 } else {
                                     println!("  ❌ try_state Failed for Server {}", id);
                                 }
                            } else if !is_reachable && proc.is_online {
                                // Transition: Online -> Connection Lost
                                // CRITICAL: Only revert if startup was NOT confirmed (or if we want strict network checks).
                                // For now, if logs said "I'm ready", we trust it for a while even if UDP fails.
                                // BUT if the process is dead, it's handled by the crashed_servers block above.
                                // If process is alive but query fails + logs confirmed startup -> Keep Online.
                                if startup_confirmed {
                                     // Do nothing, trust the logs.
                                     // Maybe log a warning?
                                     // println!("  ⚠️ Server {} query failed but startup confirmed. Keeping ONLINE.", id);
                                } else if let Some(state) = monitor_handle.try_state::<AppState>() {
                                   if let Ok(db) = state.db.lock() {
                                       if let Ok(conn) = db.get_connection() {
                                           match conn.execute(
                                               "UPDATE servers SET status = 'running' WHERE id = ?1",
                                               rusqlite::params![id],
                                           ) {
                                               Ok(_) => {
                                                   println!("  ⚠️ Server {} lost connection and startup not confirmed", id);
                                                   proc.is_online = false;
                                                   status_updates.push((id, "running".to_string()));
                                               },
                                               Err(e) => println!("  ❌ DB Update Failed for Server {}: {}", id, e),
                                           }
                                       }
                                   }
                                }
                            }
                        
                        // Stuck in "Starting" check with TIMEOUT
                        // We only enforce timeout if the sever has NEVER been online. 
                        // If it came online and then dropped, it's just "running"/disconnected, not stuck starting.
                        if !proc.has_been_online {
                            let uptime = proc.started_at.elapsed();
                            let uptime_secs = uptime.as_secs();
                            
                            // Emit startup progress every 30 seconds
                            if uptime_secs % 30 == 0 {
                                let startup_confirmed = proc.startup_confirmed.load(Ordering::Relaxed);
                                let _ = monitor_handle.emit(
                                    "server-startup-progress",
                                    ServerStartupProgressEvent {
                                        server_id: id,
                                        elapsed_seconds: uptime_secs,
                                        startup_confirmed,
                                    },
                                );
                            }

                            // Timeout Logic
                            let startup_confirmed = proc.startup_confirmed.load(Ordering::Relaxed);
                            
                            // Fetch timeout from DB (cached/fetched per loop for simplicity)
                            let mut startup_timeout_limit = 1200; // Default 20m (ARK + mods can take very long)
                            if let Some(state) = monitor_handle.try_state::<AppState>() {
                                if let Ok(db) = state.db.lock() {
                                    if let Ok(Some(val)) = db.get_setting("startup_timeout") {
                                        if let Ok(v) = val.parse::<u64>() {
                                            startup_timeout_limit = v;
                                        }
                                    }
                                }
                            }

                            // If startup confirmed, we allow much longer (1 hour) before considering it "stuck"
                            // If not confirmed, we use the user-defined startup timeout
                            let timeout_limit = if startup_confirmed { 3600 } else { startup_timeout_limit };

                            if uptime_secs > timeout_limit {
                                // SAFETY: Before killing, do a final network check.
                                // If the server is actually responding, mark it online instead of killing.
                                let query_port = proc.query_port;
                                let final_check_reachable = crate::services::network::query_server("127.0.0.1", query_port);

                                if final_check_reachable {
                                    println!("  ✅ [LIFECYCLE] Server {} passed FINAL reachability check at {}s — marking online instead of killing.", id, uptime_secs);
                                    proc.startup_confirmed.store(true, Ordering::SeqCst);
                                    proc.is_online = true;
                                    proc.has_been_online = true;
                                    status_updates.push((id, "online".to_string()));
                                } else {
                                    println!("  [LIFECYCLE] Server {} STARTUP_TIMEOUT after {}s (final check also failed). Killing process.", id, uptime_secs);
                                    // Register the stop reason before killing
                                    {
                                        let mut reasons = monitor_stop_reasons.lock().unwrap_or_else(|e| e.into_inner());
                                        reasons.insert(id, StopReason::StartupTimeout);
                                    }
                                    let _pid = proc.pid;
                                    #[cfg(target_os = "windows")]
                                    {
                                        let is_ark = if let Ok(task_out) = Command::new("tasklist")
                                            .args(["/FI", &format!("PID eq {}", _pid), "/FO", "CSV", "/NH"])
                                            .no_window()
                                            .output()
                                        {
                                            let task_str = String::from_utf8_lossy(&task_out.stdout).to_lowercase();
                                            is_ark_executable_name(&task_str)
                                        } else {
                                            false
                                        };

                                        if is_ark {
                                            let _ = Command::new("taskkill")
                                                .args(["/F", "/T", "/PID", &_pid.to_string()])
                                                .no_window()
                                                .output();
                                        } else {
                                            println!("  🛡️ [SAFETY] Server {} PID {} is NOT an ARK server. Skipping timeout taskkill.", id, _pid);
                                        }
                                    }
                                    if let Some(ref mut child) = proc.child {
                                        let _ = child.kill();
                                    }
                                    
                                    // FORCE status update to 'startup_timeout' immediately so UI knows WHY it died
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

                                    // Emit specific timeout event
                                    let _ = monitor_handle.emit(
                                        "server-status-change",
                                        ServerStatusEvent {
                                            server_id: id,
                                            status: "startup_timeout".to_string(),
                                        },
                                    );
                                }
                            } else if uptime_secs > 300 && uptime_secs % 60 == 0 {
                                 println!("  ⏳ Server {} still starting... ({}s)", id, uptime_secs);
                            }
                        }
                    }
                } // Lock released after updating this server

                // Emit status updates for Online/Running toggles
                for (id, status) in status_updates {
                    let _ = monitor_handle.emit(
                        "server-status-change",
                        ServerStatusEvent {
                            server_id: id,
                            status: status.clone(),
                        },
                    );
                     // Update DB status to persist "online" vs "starting"
                    if let Some(state) = monitor_handle.try_state::<AppState>() {
                        if let Ok(db) = state.db.lock() {
                            if let Ok(conn) = db.get_connection() {
                                match conn.execute(
                                    "UPDATE servers SET status = ?1 WHERE id = ?2",
                                    rusqlite::params![status, id],
                                ) {
                                    Ok(_) => {
                                        println!("  ✅ DB Updated: Server {} -> {}", id, status);
                                        if status == "online" {
                                            let app_handle_clone = monitor_handle.clone();
                                            tauri::async_runtime::spawn(async move {
                                                crate::services::scheduler::SchedulerService::run_online_tasks(&app_handle_clone, id).await;
                                            });
                                        }
                                    }
                                    Err(e) => println!("  ❌ DB Update Failed for Server {}: {}", id, e),
                                }
                            } else {
                                println!("  ❌ Failed to get DB connection for status update");
                            }
                        } else {
                            println!("  ❌ Failed to lock DB for status update");
                        }
                    } else {
                         println!("  ❌ Failed to get AppState for status update");
                    }
                }

                // Now process crashed servers without holding the lock
                for (id, exit_code, query_port, ip_address, has_been_online, is_authorized) in crashed_servers {
                    // Determine status based on exit code and authorization
                    // Exit code 0 = normal stop, anything else = crash/error
                    // CRITICAL UE5 (ARK ASA) process handoff check:
                    // If the parent/launcher process exited (even with code 0 or 1), but the actual
                    // game server is still active (reachable on query port or port is still bound),
                    // this is an authorized process handoff, NOT a crash/stop.
                    let status = if is_authorized {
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
                    if status == "crashed" && !is_authorized {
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
                        ServerStatusEvent {
                            server_id: id,
                            status: status.to_string(),
                        },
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
                    if status == "crashed" && !is_authorized {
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
                    if let Some(state) = monitor_handle.try_state::<AppState>() {
                        if let Ok(db) = state.db.lock() {
                            if let Ok(conn) = db.get_connection() {
                                // Collect all currently active PIDs so no server adopts a PID that is already running
                                let active_pids: Vec<u32> = {
                                    let p_lock = monitor_processes.lock().unwrap_or_else(|e| e.into_inner());
                                    p_lock.values().map(|p| p.pid).collect()
                                };

                                // A. Scan ASA servers not currently tracked in memory
                                let untracked_asa: Vec<(i64, String, String, u16, u16, Option<String>, String)> = {
                                    let p_lock = monitor_processes.lock().unwrap_or_else(|e| e.into_inner());
                                    let stmt = conn.prepare(
                                        "SELECT id, name, install_path, query_port, game_port, ip_address, status FROM servers WHERE status NOT IN ('starting', 'restarting', 'updating', 'stopping')"
                                    );
                                    if let Ok(mut s) = stmt {
                                        s.query_map([], |row| {
                                            let id: i64 = row.get(0)?;
                                            let name: String = row.get(1)?;
                                            let path: String = row.get(2)?;
                                            let qp: u16 = row.get::<_, u32>(3).unwrap_or(0) as u16;
                                            let gp: u16 = row.get::<_, u32>(4).unwrap_or(0) as u16;
                                            let ip: Option<String> = row.get(5)?;
                                            let st: String = row.get(6)?;
                                            Ok((id, name, path, qp, gp, ip, st))
                                        })
                                        .map(|iter| iter.filter_map(Result::ok).filter(|(id, _, _, _, _, _, _)| !p_lock.contains_key(id)).collect())
                                        .unwrap_or_default()
                                    } else {
                                        Vec::new()
                                    }
                                };

                                for (id, name, path, qp, gp, ip, status) in untracked_asa {
                                    // Verify no pending stop reason for this server
                                    {
                                        let reasons = monitor_stop_reasons.lock().unwrap_or_else(|e| e.into_inner());
                                        if reasons.contains_key(&id) {
                                            continue;
                                        }
                                    }

                                    let q_opt = if qp > 0 { Some(qp) } else { None };
                                    let g_opt = if gp > 0 { Some(gp) } else { None };
                                    let found_pid = find_game_server_pid_by_install_path(&path, "ASA", None, q_opt, g_opt, Some(&active_pids));

                                    if let Some(pid) = found_pid {
                                        // Final guard: ensure PID is not already tracked in memory
                                        let already_tracked = {
                                            let p_lock = monitor_processes.lock().unwrap_or_else(|e| e.into_inner());
                                            p_lock.values().any(|p| p.pid == pid)
                                        };
                                        if already_tracked {
                                            println!("  🛡️ [Process Adoption] Refusing to adopt PID {} for ASA server '{}' (ID: {}): already owned by another server.", pid, name, id);
                                            continue;
                                        }

                                        println!("  🎯 [Process Adoption] Found active ASA server '{}' (ID: {}, PID: {}). Adopting into Server Manager...", name, id, pid);
                                        let stop_flag = Arc::new(AtomicBool::new(false));
                                        let startup_confirmed = Arc::new(AtomicBool::new(true));

                                        {
                                            let mut p_lock = monitor_processes.lock().unwrap_or_else(|e| e.into_inner());
                                            p_lock.insert(id, ServerProcess {
                                                child: None,
                                                pid,
                                                install_path: std::path::PathBuf::from(&path),
                                                server_type: "ASA".to_string(),
                                                stop_flag,
                                                query_port: qp,
                                                started_at: std::time::Instant::now(),
                                                is_online: true,
                                                ip_address: ip.clone(),
                                                startup_confirmed,
                                                has_been_online: true,
                                                game_port: gp,
                                                is_loader: false,
                                            });
                                        }

                                        let _ = conn.execute(
                                            "UPDATE servers SET status = 'online', process_id = ?1 WHERE id = ?2",
                                            rusqlite::params![pid, id],
                                        );

                                        if let Some(guardian) = monitor_handle.try_state::<crate::services::guardian::GuardianState>() {
                                            let guardian_inner = guardian.0.clone();
                                            let app_clone = monitor_handle.clone();
                                            tauri::async_runtime::spawn(async move {
                                                let guard = guardian_inner.lock().await;
                                                guard.register_server(app_clone, id, pid).await;
                                            });
                                        }

                                        let _ = monitor_handle.emit(
                                            "server-status-change",
                                            ServerStatusEvent {
                                                 server_id: id,
                                                 status: "online".to_string(),
                                            },
                                        );
                                    } else if status == "online" || status == "running" {
                                        // Stale active status in DB while no process is actually running
                                        let _ = conn.execute(
                                            "UPDATE servers SET status = 'stopped', process_id = NULL WHERE id = ?1",
                                            [id],
                                        );
                                        let _ = monitor_handle.emit(
                                            "server-status-change",
                                            ServerStatusEvent {
                                                server_id: id,
                                                status: "stopped".to_string(),
                                            },
                                        );
                                    }
                                }

                                // B. Scan ASE servers not currently tracked in memory
                                let untracked_ase: Vec<(i64, String, String, u16, u16, Option<String>, String)> = {
                                    let p_lock = monitor_processes.lock().unwrap_or_else(|e| e.into_inner());
                                    let stmt = conn.prepare(
                                        "SELECT id, name, install_path, query_port, port, ip_address, status FROM ase_servers WHERE status NOT IN ('starting', 'restarting', 'updating', 'stopping')"
                                    );
                                    if let Ok(mut s) = stmt {
                                        s.query_map([], |row| {
                                            let id: i64 = row.get(0)?;
                                            let name: String = row.get(1)?;
                                            let path: String = row.get(2)?;
                                            let qp: u16 = row.get::<_, u32>(3).unwrap_or(0) as u16;
                                            let gp: u16 = row.get::<_, u32>(4).unwrap_or(0) as u16;
                                            let ip: Option<String> = row.get(5)?;
                                            let st: String = row.get(6)?;
                                            Ok((id, name, path, qp, gp, ip, st))
                                        })
                                        .map(|iter| iter.filter_map(Result::ok).filter(|(id, _, _, _, _, _, _)| !p_lock.contains_key(&(-id))).collect())
                                        .unwrap_or_default()
                                    } else {
                                        Vec::new()
                                    }
                                };

                                for (id, name, path, qp, gp, ip, status) in untracked_ase {
                                    let watchdog_id = -id;
                                    {
                                        let reasons = monitor_stop_reasons.lock().unwrap_or_else(|e| e.into_inner());
                                        if reasons.contains_key(&watchdog_id) {
                                            continue;
                                        }
                                    }

                                    let q_opt = if qp > 0 { Some(qp) } else { None };
                                    let g_opt = if gp > 0 { Some(gp) } else { None };
                                    let found_pid = find_game_server_pid_by_install_path(&path, "ASE", None, q_opt, g_opt, Some(&active_pids));

                                    if let Some(pid) = found_pid {
                                        let already_tracked = {
                                            let p_lock = monitor_processes.lock().unwrap_or_else(|e| e.into_inner());
                                            p_lock.values().any(|p| p.pid == pid)
                                        };
                                        if already_tracked {
                                            println!("  🛡️ [Process Adoption] Refusing to adopt PID {} for ASE server '{}' (ID: {}): already owned by another server.", pid, name, id);
                                            continue;
                                        }

                                        println!("  🎯 [Process Adoption] Found active ASE server '{}' (ID: {}, PID: {}). Adopting into Server Manager...", name, id, pid);
                                        let stop_flag = Arc::new(AtomicBool::new(false));
                                        let startup_confirmed = Arc::new(AtomicBool::new(true));

                                        {
                                            let mut p_lock = monitor_processes.lock().unwrap_or_else(|e| e.into_inner());
                                            p_lock.insert(watchdog_id, ServerProcess {
                                                child: None,
                                                pid,
                                                install_path: std::path::PathBuf::from(&path),
                                                server_type: "ASE".to_string(),
                                                stop_flag,
                                                query_port: qp,
                                                started_at: std::time::Instant::now(),
                                                is_online: true,
                                                ip_address: ip.clone(),
                                                startup_confirmed,
                                                has_been_online: true,
                                                game_port: gp,
                                                is_loader: false,
                                            });
                                        }

                                        let _ = conn.execute(
                                            "UPDATE ase_servers SET status = 'online', process_id = ?1 WHERE id = ?2",
                                            rusqlite::params![pid, id],
                                        );

                                        if let Some(guardian) = monitor_handle.try_state::<crate::services::guardian::GuardianState>() {
                                            let guardian_inner = guardian.0.clone();
                                            let app_clone = monitor_handle.clone();
                                            tauri::async_runtime::spawn(async move {
                                                let guard = guardian_inner.lock().await;
                                                guard.register_ase_server(app_clone, id, pid).await;
                                            });
                                        }

                                        let _ = monitor_handle.emit(
                                            "server-status-change",
                                            ServerStatusEvent {
                                                server_id: id,
                                                status: "online".to_string(),
                                            },
                                        );
                                    } else if status == "online" || status == "running" {
                                        let _ = conn.execute(
                                            "UPDATE ase_servers SET status = 'stopped', process_id = NULL WHERE id = ?1",
                                            [id],
                                        );
                                        let _ = monitor_handle.emit(
                                            "server-status-change",
                                            ServerStatusEvent {
                                                server_id: id,
                                                status: "stopped".to_string(),
                                            },
                                        );
                                    }
                                }
                            }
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
            ServerStatusEvent {
                server_id,
                status: status.to_string(),
            },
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
                    self.kill_server_ports_safe(server_id, &[port_val]);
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
        for rogue_id in &["960144", "982315", "980421"] {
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

        // Always strip known rogue / unavailable mods from server launch list
        valid_mods.retain(|m| m != "960144" && m != "982315" && m != "980421");

        // DYNAMIC MAP MOD DETECTION & AUTO-INJECTION
        // Official DLC maps (e.g. Astraeos, The Center, Scorched Earth) NEVER use -MapModID or auto-injected map mods
        let is_official = crate::services::config_generator::is_official_map(&effective_map);
        let mut detected_map_mod: Option<String> = if is_official {
            None
        } else {
            crate::services::config_generator::resolve_map_mod_id(&effective_map, &valid_mods)
        };

        if !is_official && detected_map_mod.is_none() {
            if let Some(custom) = custom_args {
                for part in custom.split_whitespace() {
                    if part.to_lowercase().starts_with("-mapmodid=") {
                        let id = part.split_once('=').map(|(_, v)| v.trim()).unwrap_or("");
                        if !id.is_empty() && id != "0" && id != "960144" && id != "982315" && id != "980421" && id.chars().all(|c| c.is_ascii_digit()) {
                            detected_map_mod = Some(id.to_string());
                            println!("  🔍 Detected custom map mod ID from launch args: {}", id);
                            break;
                        }
                    }
                }
            }
        }

        if let Some(ref map_mod_id) = detected_map_mod {
            if !valid_mods.contains(map_mod_id) {
                valid_mods.insert(0, map_mod_id.clone());
                println!("  ✨ Auto-injected required map mod ID {} for map {}", map_mod_id, effective_map);
            }
        } else if effective_map == "Astraeos_WP" || effective_map == "Astraeos" {
            // Astraeos is an official expansion DLC map — do not send -mods=988598 or rogue 960144
            valid_mods.retain(|m| m != "988598" && m != "960144");
        }

        // MAP MOD CONFLICT SAFETY FILTER:
        // Loading multiple custom map/terrain mods simultaneously causes fatal UE5 crashes.
        // Also loading standalone custom map mods (e.g. Bjarnheim 1376189, Amissa 940428) when running an official map (e.g. TheIsland_WP) causes fatal crash.
        let known_map_mods = [
            ("893657", "Svartalfheim (Free)"),
            ("928623", "Svartalfheim"),
            ("962796", "Svartalfheim (Premium)"),
            ("945244", "Forglar (Free)"),
            ("952876", "Forglar (Premium)"),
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

        let is_the_island = effective_map.eq_ignore_ascii_case("TheIsland_WP") || effective_map.eq_ignore_ascii_case("TheIsland");
        let is_scorched = effective_map.eq_ignore_ascii_case("ScorchedEarth_WP") || effective_map.eq_ignore_ascii_case("ScorchedEarth");

        if is_official {
            // Official maps: strip standalone custom map mods that cannot run on official maps
            for (m_id, m_name) in &known_map_mods {
                if *m_id == "1460513" && is_the_island {
                    continue;
                }
                if *m_id == "1465909" && is_scorched {
                    continue;
                }
                if valid_mods.contains(&m_id.to_string()) {
                    valid_mods.retain(|m| m != *m_id);
                    println!(
                        "  🛡️ [Map Mod Filter] Excluded incompatible standalone map mod {} ({}) for official map {}",
                        m_name, m_id, effective_map
                    );
                }
            }
        } else if let Some(ref map_mod_id) = detected_map_mod {
            // Custom maps: only retain the detected map mod, remove all other conflicting map mods
            for (m_id, m_name) in &known_map_mods {
                if m_id != map_mod_id && valid_mods.contains(&m_id.to_string()) {
                    valid_mods.retain(|m| m != *m_id);
                    println!(
                        "  🛡️ [Map Mod Filter] Excluded conflicting map mod {} ({}) for custom map {}",
                        m_name, m_id, effective_map
                    );
                }
            }
        }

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
        let sub_dir = if server_type == "ASE" { "WindowsServer" } else { "WindowsServer" };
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

                // Clean rogue or unavailable mod IDs from ActiveMods in GameUserSettings.ini
                if let Some(active_mods_val) = crate::services::ini_parser::IniParser::get_value(&cleaned, "ServerSettings", "ActiveMods") {
                    if active_mods_val.contains("960144") || active_mods_val.contains("982315") || active_mods_val.contains("980421") || (is_official && active_mods_val.contains("988598")) {
                        let cleaned_mods: Vec<&str> = active_mods_val
                            .split(',')
                            .map(|s| s.trim())
                            .filter(|s| !s.is_empty() && *s != "960144" && *s != "982315" && *s != "980421" && !(is_official && *s == "988598"))
                            .collect();
                        cleaned = crate::services::ini_parser::IniParser::update_key(&cleaned, "ServerSettings", "ActiveMods", &cleaned_mods.join(","));
                        modified = true;
                        println!("  🧹 Sanitized rogue mod IDs from ActiveMods in GameUserSettings.ini for server {}", server_id);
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

        // Add custom launch arguments — strip -mods= to prevent conflicts with manager-generated list,
        // parse quotes correctly, and append URL parameters (?) to the map connection string.
        if let Some(custom) = custom_args {
            if !custom.is_empty() {
                let mut custom_parts = Vec::new();
                let mut current_arg = String::new();
                let mut in_quotes = false;
                
                for c in custom.chars() {
                    match c {
                        '"' | '\'' => in_quotes = !in_quotes,
                        ' ' | '\t' if !in_quotes => {
                            if !current_arg.is_empty() {
                                custom_parts.push(current_arg.clone());
                                current_arg.clear();
                            }
                        }
                        _ => current_arg.push(c),
                    }
                }
                if !current_arg.is_empty() {
                    custom_parts.push(current_arg);
                }

                for s in custom_parts {
                    let lower = s.to_lowercase();
                    // In ARK: Survival Ascended, seasonal events are delivered as CurseForge mods (-mods=),
                    // NOT legacy ASE -activeevent= flags (which have no effect in ASA).
                    if server_type != "ASE" && lower.starts_with("-activeevent=") {
                        println!(
                            "  🧹 Stripped legacy ASE {} flag for ASA server {} (events in ASA use CurseForge mods via -mods=)",
                            s, server_id
                        );
                        continue;
                    }
                    // Strip -MapModID if this is an official map or if it points to rogue mods
                    if lower.starts_with("-mapmodid=") {
                        if is_official || lower.contains("960144") || lower.contains("982315") || lower.contains("980421") {
                            println!("  🧹 Stripped invalid/redundant {} from launch args", s);
                            continue;
                        }
                    }
                    // Strip rogue mod IDs from custom launch args
                    if lower.contains("960144") || lower.contains("982315") || lower.contains("980421") {
                        println!("  🧹 Stripped rogue mod ID from launch arg: {}", s);
                        continue;
                    }
                    // Strip legacy ASE -activeevent= arguments on ASA servers (ASA uses CurseForge event mods)
                    if server_type == "ASA" && lower.starts_with("-activeevent=") {
                        println!(
                            "  ⚠️ Stripped legacy ASE argument '{}' from ASA launch args for server {} (ASA handles seasonal events via CurseForge mods in -mods=)",
                            s, server_id
                        );
                        continue;
                    }
                    if lower.starts_with("-mods=") {
                        let has_managed_mods = match mods {
                            Some(m) => !m.is_empty(),
                            None => false,
                        };
                        if has_managed_mods {
                            println!(
                                "  ⚠️ Stripped conflicting -mods= from custom_args for server {} (mods are managed automatically)",
                                server_id
                            );
                        } else {
                            println!(
                                "  🧩 Preserved custom -mods= from custom_args for server {} (no active mods in manager)",
                                server_id
                            );
                            args.push(s);
                        }
                    } else if s.starts_with('?') {
                        // Append URL parameters to the connection URL (args[0])
                        args[0].push_str(&s);
                        println!("  🔗 Appended URL parameter to connection string: {}", s);
                    } else {
                        args.push(s);
                    }
                }
            }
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
            // Default for ASA: Full Crossplay enabled (PC + PS5 + Xbox)
            println!("  🌐 Defaulting ASA server {} to Full Crossplay (-ServerPlatform=ALL -crossplay)", server_id);
            args.push("-ServerPlatform=ALL".to_string());
            args.push("-crossplay".to_string());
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

        let mut child = command.spawn().context("Failed to start server process")?;
                let child_pid = child.id();

        // [NEW] Apply Hardware Allocation (CPU Affinity & Priority)
        #[cfg(target_os = "windows")]
        {
            if let Some(state) = self.app_handle.try_state::<AppState>() {
                if let Ok(db) = state.db.lock() {
                    if let Ok(conn) = db.get_connection() {
                        let stmt = conn.prepare("SELECT use_all_cores, cpu_affinity, process_priority FROM hardware_allocation WHERE server_id = ?1");
                        if let Ok(mut stmt) = stmt {
                            let result = stmt.query_row([server_id], |row| {
                                Ok((
                                    row.get::<_, i32>(0)? != 0,
                                    row.get::<_, String>(1).unwrap_or_else(|_| "[]".to_string()),
                                    row.get::<_, String>(2).unwrap_or_else(|_| "Normal".to_string()),
                                ))
                            });
                            
                            if let Ok((use_all_cores, cpu_affinity_json, process_priority)) = result {
                                let handle = child.as_raw_handle() as *mut std::ffi::c_void;
                                
                                // Apply Priority
                                let priority_flag = match process_priority.as_str() {
                                    "RealTime" => {
                                        // REALTIME_PRIORITY_CLASS is extremely dangerous in Windows.
                                        // It preempts operating system threads, input drivers, disk cache flushes, and thermal control threads.
                                        // This can lead to system freezes, watchdog timeouts, or complete thermal shutdowns.
                                        // For safety and system stability, we downgrade RealTime to High priority.
                                        println!("  ⚠️ [SAFETY-FIX] Downgrading RealTime process priority to High to prevent Windows freezing/shutdown.");
                                        HIGH_PRIORITY_CLASS
                                    }
                                    "High" => HIGH_PRIORITY_CLASS,
                                    "AboveNormal" => ABOVE_NORMAL_PRIORITY_CLASS,
                                    "BelowNormal" => BELOW_NORMAL_PRIORITY_CLASS,
                                    "Idle" => IDLE_PRIORITY_CLASS,
                                    _ => NORMAL_PRIORITY_CLASS,
                                };
                                unsafe { SetPriorityClass(handle, priority_flag) };
                                
                                // Apply Affinity
                                if !use_all_cores {
                                    if let Ok(cores) = serde_json::from_str::<Vec<usize>>(&cpu_affinity_json) {
                                        if !cores.is_empty() {
                                            let mut mask: usize = 0;
                                            for core in cores {
                                                if core < 64 {
                                                    mask |= 1usize << core;
                                                }
                                            }
                                            if mask > 0 {
                                                unsafe { SetProcessAffinityMask(handle, mask) };
                                                println!("  ✅ Applied CPU Affinity Mask: {} for Server {}", mask, server_id);
                                            }
                                        }
                                    }
                                }
                                println!("  ✅ Applied Process Priority: {} for Server {}", process_priority, server_id);
                            }
                        }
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
            let reader = BufReader::new(stdout);
            for line in reader.lines() {
                // We strictly consume stdout to prevent buffer deadlock, but we DO NOT emit events
                // because the Log File Watcher (below) is the primary source of logs.
                // HOWEVER, we DO listen for startup confirmation here because stdout is real-time, unlike the file.
                if let Ok(l) = line {
                    println!("[Server STDOUT] {}", l);
                    
                    // EMIT LOG EVENT FROM STDOUT (Real-time)
                    let _ = app_handle_stdout.emit(
                        "server_log",
                        ServerLogEvent {
                            server_id: server_id_stdout,
                            line: l.clone(),
                            is_stderr: false,
                        },
                    );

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
                            let _ = app_handle_stdout.emit("server-status-change", serde_json::json!({
                                "server_id": server_id_stdout,
                                "status": "online"
                            }));
                            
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
                            let _ = app_handle_stderr.emit("server-status-change", serde_json::json!({
                                "server_id": server_id_stderr,
                                "status": "online"
                            }));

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

        // Store process
        {
            let mut processes = self.processes.lock().unwrap_or_else(|e| e.into_inner());
            processes.insert(server_id, ServerProcess { 
                child: Some(child), 
                pid: child_pid,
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

            // Record initial file size so we can skip old content for startup detection
            let mut initial_file_size = std::fs::metadata(&log_file_path)
                .map(|m| m.len())
                .unwrap_or(0);

            // Open log file
            let file = match File::open(&log_file_path) {
                Ok(f) => f,
                Err(e) => {
                    let _ = app_handle.emit(
                        "server_log",
                        ServerLogEvent {
                            server_id,
                            line: format!("[Manager] Failed to open log file: {}", e),
                            is_stderr: true,
                        },
                    );
                    return;
                }
            };

            let mut reader = BufReader::new(file);
            let mut bytes_read: u64 = 0;

            // Do NOT seek to end. Server might have already written startup logs.
            // let _ = reader.seek(SeekFrom::End(0));

            // Read new lines as they appear
            while !stop_flag_clone.load(Ordering::SeqCst) {
                let mut line = String::new();
                match reader.read_line(&mut line) {
                    Ok(0) => {
                        // EOF reached. Check if the file grew or shrunk (truncated).
                        if let Ok(meta) = std::fs::metadata(&log_file_path) {
                            if meta.len() < bytes_read {
                                // Truncated! (e.g., server restarted and cleared log)
                                println!("  🔄 Server {} LOG FILE truncated! Resetting reader.", server_id);
                                if let Ok(new_file) = File::open(&log_file_path) {
                                    reader = BufReader::new(new_file);
                                    bytes_read = 0;
                                    initial_file_size = 0; // Process all lines from the new file
                                    continue;
                                }
                            } else if bytes_read == 0 && meta.len() == 0 && initial_file_size > 0 {
                                // Edge case where file is truncated to 0 right at startup, and we haven't read anything.
                                println!("  🔄 Server {} LOG FILE truncated to 0! Resetting target size.", server_id);
                                initial_file_size = 0;
                            }
                        }
                        // No new data, wait a bit
                        std::thread::sleep(std::time::Duration::from_millis(500));
                    }
                    Ok(n) => {
                        bytes_read += n as u64;
                        let line = line.trim_end().to_string();
                        if !line.is_empty() {
                            // Emit server_log for new lines so logs stream in real-time even when running via AsaApiLoader
                            if bytes_read > initial_file_size {
                                let _ = app_handle.emit(
                                    "server_log",
                                    ServerLogEvent {
                                        server_id,
                                        line: line.clone(),
                                        is_stderr: false,
                                    },
                                );
                            }

                            // CHECK FOR SERVER READY STATE (LOG FILE)
                            // Only check lines that are NEW (written after we started watching)
                            // to avoid false positives from a previous run's log content.
                            if bytes_read > initial_file_size {
                                let lower_line = line.to_lowercase();
                                if (lower_line.contains("server has completed startup")
                                    || lower_line.contains("advertising for join"))
                                    && !startup_confirmed_clone.load(Ordering::Relaxed) {
                                        println!("  🎉 Server {} LOG FILE detected startup complete!", server_id);
                                        startup_confirmed_clone.store(true, Ordering::Relaxed);
                                        
                                        // Force immediate UI update
                                        let _ = app_handle.emit("server-status-change", serde_json::json!({
                                            "server_id": server_id,
                                            "status": "online"
                                        }));
                                        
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
                                        // NOTE: Discord webhook is handled by the dedicated sender thread.
                                    }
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
                    }
                    Err(_) => {
                        std::thread::sleep(std::time::Duration::from_millis(500));
                    }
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

    fn kill_processes_on_ports_for_server_with_pids(
        app_handle: &AppHandle,
        server_id: i64,
        ports: &[u16],
        other_pids: &[u32],
    ) {
        let mut protected_pids: Vec<u32> = other_pids.to_vec();
        let mut protected_ports: Vec<u16> = Vec::new();

        if let Some(state) = app_handle.try_state::<crate::AppState>() {
            if let Ok(db_guard) = state.db.lock() {
                if let Ok(conn) = db_guard.get_connection() {
                    if let Ok(mut stmt) = conn.prepare(
                        "SELECT game_port, query_port, rcon_port, COALESCE(rcon_enabled, 1), process_id
                         FROM servers WHERE id != ?1 AND status IN ('running', 'online', 'starting', 'restarting')"
                    ) {
                        if let Ok(mut rows) = stmt.query([server_id]) {
                            while let Ok(Some(row)) = rows.next() {
                                if let Ok(gp) = row.get::<_, u16>(0) { if gp > 0 { protected_ports.push(gp); } }
                                if let Ok(qp) = row.get::<_, u16>(1) { if qp > 0 { protected_ports.push(qp); } }
                                let rcon_en = row.get::<_, i32>(3).unwrap_or(1) != 0;
                                if rcon_en {
                                    if let Ok(rp) = row.get::<_, u16>(2) { if rp > 0 { protected_ports.push(rp); } }
                                }
                                if let Ok(Some(pid)) = row.get::<_, Option<i64>>(4) {
                                    if pid > 0 { protected_pids.push(pid as u32); }
                                }
                            }
                        }
                    }
                    if let Ok(mut stmt) = conn.prepare(
                        "SELECT port, query_port, rcon_port, process_id
                         FROM ase_servers WHERE id != ?1 AND status IN ('running', 'online', 'starting', 'restarting')"
                    ) {
                        if let Ok(mut rows) = stmt.query([server_id.abs()]) {
                            while let Ok(Some(row)) = rows.next() {
                                if let Ok(gp) = row.get::<_, u16>(0) { if gp > 0 { protected_ports.push(gp); } }
                                if let Ok(qp) = row.get::<_, u16>(1) { if qp > 0 { protected_ports.push(qp); } }
                                if let Ok(rp) = row.get::<_, u16>(2) { if rp > 0 { protected_ports.push(rp); } }
                                if let Ok(Some(pid)) = row.get::<_, Option<i64>>(3) {
                                    if pid > 0 { protected_pids.push(pid as u32); }
                                }
                            }
                        }
                    }
                }
            }
        }

        let safe_ports: Vec<u16> = ports
            .iter()
            .copied()
            .filter(|p| *p > 0 && !protected_ports.contains(p))
            .collect();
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
            if valid_ports.is_empty() { return; }

            for protocol in ["UDP", "TCP"] {
                if let Ok(output) = Command::new("netstat")
                    .args(["-ano", "-p", protocol])
                    .no_window()
                    .output()
                {
                    let stdout = String::from_utf8_lossy(&output.stdout);
                    for line in stdout.lines() {
                        let parts: Vec<&str> = line.split_whitespace().collect();
                        // Format:
                        // TCP: Proto LocalAddress ForeignAddress State PID (>= 5 tokens)
                        // UDP: Proto LocalAddress ForeignAddress PID (>= 4 tokens)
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

                        // Extract PID from the last token
                        let Some(pid) = parts.last().and_then(|p| p.parse::<u32>().ok()) else {
                            continue;
                        };

                        if pid <= 4 || pid == current_pid || exclude_pids.contains(&pid) {
                            if exclude_pids.contains(&pid) {
                                println!("  🛡️ [SAFETY] Skipping termination of PID {} on port {} (actively tracked by another server).", pid, port);
                            }
                            continue;
                        }

                        let task_str = if let Ok(task_out) = Command::new("tasklist")
                            .args(["/FI", &format!("PID eq {}", pid), "/FO", "CSV", "/NH"])
                            .no_window()
                            .output()
                        {
                            String::from_utf8_lossy(&task_out.stdout).to_lowercase()
                        } else {
                            String::new()
                        };

                        if task_str.contains("asa-server-manager") || task_str.contains("cargo") || task_str.contains("tauri") || task_str.contains("node") {
                            println!("  ⚠️ [SAFETY] Skipping termination of manager/dev process PID {}", pid);
                            continue;
                        }

                        // STRICT CHECK: Only terminate verified ARK server processes.
                        // NEVER terminate external game servers (e.g. RustDedicated.exe) or general applications.
                        if !is_ark_executable_name(&task_str) {
                            println!(
                                "  🛡️ [SAFETY] Process PID {} on port {} is NOT an ARK server (process: {}). Skipping termination.",
                                pid, port, task_str.trim()
                            );
                            continue;
                        }

                        println!("  🧹 [BACKGROUND CLEANUP] Terminating verified ARK server process on port {}: PID {}", port, pid);
                        let _ = Command::new("taskkill")
                            .args(["/F", "/PID", &pid.to_string()])
                            .no_window()
                            .output();
                    }
                }
            }
        }
    }

    /// Stop ARK server with a reason (authorized stop)

    pub fn stop_server_with_reason(&self, server_id: i64, reason: StopReason) -> Result<()> {
        println!("  [LIFECYCLE] Server {} stop requested | reason: {}", server_id, reason);

        // Register the stop reason BEFORE killing so the monitor thread sees it
        {
            let mut reasons = self.pending_stop_reasons.lock().unwrap_or_else(|e| e.into_inner());
            reasons.insert(server_id, reason.clone());
        }

        // Notify Guardian watchdog synchronously BEFORE killing so watchdog never mistakes shutdown for a crash
        if let Some(guardian) = self.app_handle.try_state::<crate::services::guardian::GuardianState>() {
            let mut marked_sync = false;
            if let Ok(guard) = guardian.0.try_lock() {
                if let Ok(mut stopping) = guard.stopping_servers.try_lock() {
                    stopping.insert(server_id);
                    stopping.insert(-server_id);
                    marked_sync = true;
                    println!("🛡️ Guardian: Marked server {} as intentionally stopping (sync)", server_id);
                }
            }
            if !marked_sync {
                let guardian_inner = guardian.0.clone();
                tauri::async_runtime::spawn(async move {
                    let guard = guardian_inner.lock().await;
                    guard.mark_as_stopping(server_id).await;
                    guard.mark_as_stopping(-server_id).await;
                });
            }
        }

        // Retrieve server ports from DB to ensure thorough background process termination
        let mut target_ports = Vec::new();
        if let Some(state) = self.app_handle.try_state::<crate::AppState>() {
            if let Ok(db_guard) = state.db.lock() {
                if let Ok(conn) = db_guard.get_connection() {
                    let is_ase = conn.query_row("SELECT 1 FROM ase_servers WHERE id = ?1", [server_id], |_| Ok(true)).unwrap_or(false);
                    let table = if is_ase { "ase_servers" } else { "servers" };
                    let port_col = if is_ase { "port" } else { "game_port" };
                    let query = format!("SELECT {}, query_port, rcon_port FROM {} WHERE id = ?1", port_col, table);
                    if let Ok((g, q, r)) = conn.query_row(&query, [server_id], |row| {
                        Ok((row.get::<_, u16>(0).unwrap_or(0), row.get::<_, u16>(1).unwrap_or(0), row.get::<_, u16>(2).unwrap_or(0)))
                    }) {
                        if g > 0 { target_ports.push(g); }
                        if q > 0 { target_ports.push(q); }
                        if r > 0 { target_ports.push(r); }
                    }
                }
            }
        }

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

        let preserve_updating_status = reason == StopReason::UpdateRequired
            && crate::services::server_installer::ACTIVE_SERVER_UPDATES
                .lock()
                .map(|set| set.contains(&server_id))
                .unwrap_or(false);

        if let Some(server_proc) = removed_proc {
            let uptime = server_proc.started_at.elapsed().as_secs();

            // Signal log watcher to stop
            server_proc.stop_flag.store(true, Ordering::SeqCst);

            // Force kill the process tree on Windows
            let _pid = server_proc.pid;
            #[cfg(target_os = "windows")]
            {
                let is_ark = if let Ok(task_out) = Command::new("tasklist")
                    .args(["/FI", &format!("PID eq {}", _pid), "/FO", "CSV", "/NH"])
                    .no_window()
                    .output()
                {
                    let task_str = String::from_utf8_lossy(&task_out.stdout).to_lowercase();
                    is_ark_executable_name(&task_str)
                } else {
                    false
                };

                if is_ark {
                    let _ = Command::new("taskkill")
                        .args(["/F", "/T", "/PID", &_pid.to_string()])
                        .no_window()
                        .output();
                } else {
                    println!("  🛡️ [SAFETY] Tracked PID {} for server {} is NOT an ARK server. Skipping taskkill to protect external applications.", _pid, server_id);
                }
            }

            // Fallback
            if let Some(mut child) = server_proc.child {
                let _ = child.kill();
                let _ = child.wait();
            }

            // Kill any lingering background process on ports (never touching other running servers)
            Self::kill_processes_on_ports_for_server_with_pids(&self.app_handle, server_id, &target_ports, &other_tracked_pids);

            // Clear process_id and update status in DB (preserve 'updating' when stopping mid-update)
            if let Some(state) = self.app_handle.try_state::<crate::AppState>() {
                if let Ok(db_guard) = state.db.lock() {
                    if let Ok(conn) = db_guard.get_connection() {
                        if preserve_updating_status {
                            let _ = conn.execute("UPDATE servers SET process_id = NULL WHERE id = ?1", [server_id]);
                            let _ = conn.execute("UPDATE ase_servers SET process_id = NULL WHERE id = ?1", [server_id]);
                        } else {
                            let _ = conn.execute("UPDATE servers SET status = 'stopped', process_id = NULL WHERE id = ?1", [server_id]);
                            let _ = conn.execute("UPDATE ase_servers SET status = 'stopped', process_id = NULL WHERE id = ?1", [server_id]);
                        }
                    }
                }
            }

            // Emit lifecycle event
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

            // Send Discord webhook for server stop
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
            // Fallback: If not in the active processes map (e.g. manager was restarted or state desynced),
            // retrieve the process_id and server_type from the database and terminate the process.
            if let Some(state) = self.app_handle.try_state::<crate::AppState>() {
                if let Ok(db_guard) = state.db.lock() {
                    if let Ok(conn) = db_guard.get_connection() {
                        let is_ase = {
                            let is_in_servers = conn.query_row(
                                "SELECT 1 FROM servers WHERE id = ?1",
                                [server_id],
                                |_| Ok(true)
                            ).unwrap_or(false);
                            if !is_in_servers {
                                conn.query_row(
                                    "SELECT 1 FROM ase_servers WHERE id = ?1",
                                    [server_id],
                                    |_| Ok(true)
                                ).unwrap_or(false)
                            } else {
                                false
                            }
                        };

                        let table = if is_ase { "ase_servers" } else { "servers" };
                        let query = format!("SELECT process_id FROM {} WHERE id = ?1", table);
                        if let Ok(pid_opt) = conn.query_row(&query, [server_id], |row| row.get::<_, Option<u32>>(0)) {
                            if let Some(pid) = pid_opt {
                                #[cfg(target_os = "windows")]
                                {
                                    let is_ark = if let Ok(task_out) = Command::new("tasklist")
                                        .args(["/FI", &format!("PID eq {}", pid), "/FO", "CSV", "/NH"])
                                        .no_window()
                                        .output()
                                    {
                                        let task_str = String::from_utf8_lossy(&task_out.stdout).to_lowercase();
                                        is_ark_executable_name(&task_str)
                                    } else {
                                        false
                                    };

                                    if is_ark {
                                        println!("  ⚠️ [PROCESS RECOVERY] Killing orphaned server {} with PID {}", server_id, pid);
                                        let _ = Command::new("taskkill")
                                            .args(["/F", "/T", "/PID", &pid.to_string()])
                                            .no_window()
                                            .output();
                                    } else {
                                        println!("  🛡️ [PROCESS RECOVERY] Stored PID {} for server {} is NOT an ARK server. Skipping taskkill to protect external processes.", pid, server_id);
                                    }
                                }
                            }
                        }

                        // Also kill any process listening on ports (never touching other running servers)
                        Self::kill_processes_on_ports_for_server_with_pids(&self.app_handle, server_id, &target_ports, &other_tracked_pids);

                        // Update status in DB (preserve 'updating' when stopping mid-update)
                        if preserve_updating_status {
                            let update_query = format!("UPDATE {} SET process_id = NULL WHERE id = ?1", table);
                            let _ = conn.execute(&update_query, [server_id]);
                        } else {
                            let update_query = format!("UPDATE {} SET status = 'stopped', process_id = NULL WHERE id = ?1", table);
                            let _ = conn.execute(&update_query, [server_id]);
                        }
                    }
                }
            }

            // Emit lifecycle event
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

        // Clean up the reason after stop completes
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

    /// Graceful shutdown via RCON
    pub async fn shutdown_server(
        &self,
        server_id: i64,
        rcon: &crate::services::rcon::RconService,
        address: &str,
        port: u16,
        password: &str,
    ) -> Result<()> {
        println!(
            "🛡️ Intelligent Mode: Attempting graceful shutdown for server {}...",
            server_id
        );

        // 1. Connect and send RCON commands
        if let Ok(resp) = rcon.connect(server_id, address, port, password).await {
            if resp.success {
                println!("  📡 RCON connected, sending SaveWorld...");
                let _ = rcon.save_world(server_id).await;

                std::thread::sleep(std::time::Duration::from_secs(2));

                println!("  📡 Sending DoExit/Quit...");
                use tauri::Manager;
                if let Some(guardian) = self.app_handle.try_state::<crate::services::guardian::GuardianState>() {
                    let guard = guardian.0.lock().await;
                    guard.mark_as_stopping(server_id).await;
                }
                let _ = rcon.send_command(server_id, "DoExit").await;

                // Wait for process to exit naturally
                let mut attempts = 0;
                while self.is_running(server_id) && attempts < 15 {
                    tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                    attempts += 1;
                }
            }
        }

        // 2. If still running, force stop
        if self.is_running(server_id) {
            println!("  ⚠️ Graceful shutdown timed out or failed, force stopping...");
            self.stop_server_with_reason(server_id, StopReason::UserAction)?;
        }

        Ok(())
    }

    /// Check if server is running
    pub fn is_running(&self, server_id: i64) -> bool {
        let mut processes = self.processes.lock().unwrap_or_else(|e| e.into_inner());

        let other_pids: Vec<u32> = processes.iter()
            .filter(|(&sid, _)| sid != server_id)
            .map(|(_, p)| p.pid)
            .collect();

        if let Some(server_proc) = processes.get_mut(&server_id) {
            if let Some(ref mut child) = server_proc.child {
                match child.try_wait() {
                    Ok(Some(status)) => {
                        let exit_code = status.code().unwrap_or(-1);
                        let is_authorized = {
                            let mut reasons = self.pending_stop_reasons.lock().unwrap_or_else(|e| e.into_inner());
                            reasons.remove(&server_id).is_some()
                        };

                        // Only check handoff if this server was a loader process AND NOT an authorized/intentional stop
                        let mut handoff_pid = None;
                        if server_proc.is_loader && !is_authorized {
                            for _ in 0..10 {
                                if let Some(new_pid) = find_game_server_pid_by_install_path(
                                    &server_proc.install_path.to_string_lossy(),
                                    &server_proc.server_type,
                                    Some(server_proc.pid),
                                    Some(server_proc.query_port),
                                    Some(server_proc.game_port),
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
                            println!("  🔄 [Handoff] is_running: Handoff detected for server {}! Swapping tracking to PID {}.", server_id, new_pid);
                            server_proc.pid = new_pid;
                            server_proc.child = None;
                            server_proc.is_loader = false;

                            // Update process_id in DB
                            if let Some(state) = self.app_handle.try_state::<AppState>() {
                                if let Ok(db) = state.db.lock() {
                                    if let Ok(conn) = db.get_connection() {
                                        let table = if server_proc.server_type == "ASE" { "ase_servers" } else { "servers" };
                                        let _ = conn.execute(
                                            &format!("UPDATE {} SET process_id = ?1 WHERE id = ?2", table),
                                            rusqlite::params![new_pid, server_id],
                                        );
                                    }
                                }
                                // Update Guardian
                                if let Some(guardian) = self.app_handle.try_state::<crate::services::guardian::GuardianState>() {
                                    let guardian_inner = guardian.0.clone();
                                    let app_clone = self.app_handle.clone();
                                    let is_ase = server_proc.server_type == "ASE";
                                    tauri::async_runtime::spawn(async move {
                                        let guard = guardian_inner.lock().await;
                                        if is_ase {
                                            guard.register_ase_server(app_clone, server_id, new_pid).await;
                                        } else {
                                            guard.register_server(app_clone, server_id, new_pid).await;
                                        }
                                    });
                                }
                            }
                            return true;
                        }

                        let is_clean_exit = exit_code == 0 || exit_code == 1 || exit_code == 3;
                        let status_str = if is_authorized || is_clean_exit { "stopped" } else { "crashed" };

                        println!(
                            "  ⚠️ Server {} exited with status: {:?} (code: {}, status: {}, authorized: {})",
                            server_id, status, exit_code, status_str, is_authorized
                        );
                        server_proc.stop_flag.store(true, Ordering::SeqCst);
                        let server_type = server_proc.server_type.clone();
                        processes.remove(&server_id);

                        // Emit crash/stop event
                        self.emit_status_change(server_id, status_str);

                        // Update database status
                        if let Some(state) = self.app_handle.try_state::<AppState>() {
                            if let Ok(db) = state.db.lock() {
                                if let Ok(conn) = db.get_connection() {
                                    let table = if server_type == "ASE" { "ase_servers" } else { "servers" };
                                    let _ = conn.execute(
                                        &format!("UPDATE {} SET status = ?1 WHERE id = ?2", table),
                                        rusqlite::params![status_str, server_id],
                                    );
                                }
                            }
                        }

                        false
                    }
                    Ok(None) => true,
                    Err(e) => {
                        println!("  ❌ Server {} error checking status: {:?}", server_id, e);
                        false
                    }
                }
            } else {
                // Tracking by system PID — targeted single-PID refresh
                let mut is_alive = {
                    let target_pid = sysinfo::Pid::from_u32(server_proc.pid);
                    let mut sys = sysinfo::System::new();
                    sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[target_pid]), true);
                    sys.process(target_pid).is_some()
                };

                if !is_alive {
                    if let Some(new_pid) = find_game_server_pid_by_install_path(
                        &server_proc.install_path.to_string_lossy(),
                        &server_proc.server_type,
                        None,
                        Some(server_proc.query_port),
                        Some(server_proc.game_port),
                        Some(&other_pids),
                    ) {
                        if !other_pids.contains(&new_pid) {
                            println!("  🔄 [Handoff] is_running: Re-discovered running server {} with PID {}", server_id, new_pid);
                            server_proc.pid = new_pid;
                            is_alive = true;
                        }
                    }
                }

                if !is_alive {
                    println!(
                        "  ⚠️ Server {} (PID {}) is no longer running",
                        server_id, server_proc.pid
                    );
                    server_proc.stop_flag.store(true, Ordering::SeqCst);
                    let server_type = server_proc.server_type.clone();
                    processes.remove(&server_id);

                    self.emit_status_change(server_id, "stopped");

                    if let Some(state) = self.app_handle.try_state::<AppState>() {
                        if let Ok(db) = state.db.lock() {
                            if let Ok(conn) = db.get_connection() {
                                let table = if server_type == "ASE" { "ase_servers" } else { "servers" };
                                let _ = conn.execute(
                                    &format!("UPDATE {} SET status = 'stopped' WHERE id = ?1", table),
                                    [server_id],
                                );
                            }
                        }
                    }
                    false
                } else {
                    true
                }
            }
        } else {
            false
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
        let mut processes = self.processes.lock().unwrap_or_else(|e| e.into_inner());
        processes.remove(&server_id);
        let mut reasons = self.pending_stop_reasons.lock().unwrap_or_else(|e| e.into_inner());
        reasons.remove(&server_id);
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


