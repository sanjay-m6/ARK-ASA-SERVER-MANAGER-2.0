// Server Installation Service with Real-time Progress Events
// Handles SteamCMD-based server installation with progress reporting and console output

use crate::platform::CommandNoWindowExt;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncReadExt;
use tokio::process::Command;

/// Progress event payload for frontend
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallProgress {
    pub install_path: String,
    pub stage: String,
    pub progress: f32,
    pub message: String,
    pub is_complete: bool,
    pub is_error: bool,
}

/// Console output event for realtime log display
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsoleOutput {
    pub install_path: String,
    pub line: String,
    pub line_type: String, // "info", "progress", "warning", "error", "success"
    pub timestamp: String,
}

pub static ACTIVE_SERVER_UPDATES: LazyLock<Mutex<HashSet<i64>>> =
    LazyLock::new(|| Mutex::new(HashSet::new()));

static STEAMCMD_EXECUTION_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

pub(crate) fn normalize_install_path_for_display(raw: &str) -> String {
    let stripped = if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{}", rest)
    } else if let Some(rest) = raw.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        raw.to_string()
    };

    if cfg!(target_os = "windows") {
        stripped.replace('/', "\\")
    } else {
        stripped.replace('\\', "/")
    }
}

/// Sanitizes an install path for SteamCMD's `+force_install_dir` argument.
/// Strips Windows verbatim prefixes (`\\?\` / `\\?\UNC\`) and converts backslashes to forward slashes.
pub(crate) fn sanitize_force_install_dir(path: &Path) -> String {
    let raw = path.to_string_lossy();
    let stripped = if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{}", rest)
    } else if let Some(rest) = raw.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        raw.to_string()
    };
    let forward = stripped.replace('\\', "/");
    let trimmed = forward.trim_end_matches('/');
    if trimmed.is_empty() && forward.starts_with('/') {
        "/".to_string()
    } else if trimmed.len() == 2 && trimmed.ends_with(':') {
        format!("{}/", trimmed)
    } else {
        trimmed.to_string()
    }
}

/// Emits pre-SteamCMD or lifecycle `install-progress` (and optional `install-console`) events
/// using normalized install_path keys matching `installStore`.
pub(crate) fn emit_install_step(
    app_handle: &AppHandle,
    install_path: &str,
    stage: &str,
    progress: f32,
    message: &str,
    console_line_type: Option<&str>,
) {
    let normalized = normalize_install_path_for_display(install_path);
    let _ = app_handle.emit(
        "install-progress",
        InstallProgress {
            install_path: normalized.clone(),
            stage: stage.to_string(),
            progress,
            message: message.to_string(),
            is_complete: false,
            is_error: false,
        },
    );

    if let Some(line_type) = console_line_type {
        let _ = app_handle.emit(
            "install-console",
            ConsoleOutput {
                install_path: normalized,
                line: message.to_string(),
                line_type: line_type.to_string(),
                timestamp: chrono::Local::now().format("%H:%M:%S").to_string(),
            },
        );
    }
}

/// Incrementally splits byte chunks on `\r` or `\n`, handling `\r\n` without emitting duplicate empty lines.
/// SteamCMD writes download progress using `\r` overwrites, which `BufReader::lines()` misses.
#[derive(Default)]
pub(crate) struct StreamChunkSplitter {
    buffer: Vec<u8>,
    last_was_cr: bool,
}

impl StreamChunkSplitter {
    const MAX_LINE_BYTES: usize = 65536;

    pub fn push(&mut self, chunk: &[u8]) -> Vec<String> {
        let mut lines = Vec::new();
        for &byte in chunk {
            if byte == b'\n' && self.last_was_cr {
                self.last_was_cr = false;
                continue;
            }
            if byte == b'\r' {
                self.last_was_cr = true;
                if let Some(line) = self.take_line() {
                    lines.push(line);
                }
            } else if byte == b'\n' {
                self.last_was_cr = false;
                if let Some(line) = self.take_line() {
                    lines.push(line);
                }
            } else {
                self.last_was_cr = false;
                if self.buffer.len() < Self::MAX_LINE_BYTES {
                    self.buffer.push(byte);
                }
            }
        }
        lines
    }

    pub fn finish(&mut self) -> Option<String> {
        self.last_was_cr = false;
        self.take_line()
    }

    fn take_line(&mut self) -> Option<String> {
        if self.buffer.is_empty() {
            return None;
        }
        let s = String::from_utf8_lossy(&self.buffer).trim().to_string();
        self.buffer.clear();
        if s.is_empty() {
            None
        } else {
            Some(s)
        }
    }
}

pub struct ServerInstaller {
    app_handle: AppHandle,
    install_path: String,
}

fn log_to_file(msg: &str) {
    log::info!("[server_installer] {}", msg);
}

impl ServerInstaller {
    pub fn new(app_handle: AppHandle, install_path: String) -> Self {
        let normalized = normalize_install_path_for_display(&install_path);
        log_to_file(&format!(
            "New ServerInstaller created with install_path: {}",
            normalized
        ));
        Self {
            app_handle,
            install_path: normalized,
        }
    }

    fn emit_progress(&self, stage: &str, progress: f32, message: &str) {
        log_to_file(&format!(
            "emit_progress: Stage={}, Progress={}, Msg={}, Path={}",
            stage, progress, message, self.install_path
        ));
        let res = self.app_handle.emit(
            "install-progress",
            InstallProgress {
                install_path: self.install_path.clone(),
                stage: stage.to_string(),
                progress,
                message: message.to_string(),
                is_complete: false,
                is_error: false,
            },
        );
        if let Err(e) = res {
            log_to_file(&format!("  ERROR emitting install-progress: {:?}", e));
        }
    }

    pub fn emit_console(&self, line: &str, line_type: &str) {
        let timestamp = chrono::Local::now().format("%H:%M:%S").to_string();
        log_to_file(&format!("emit_console: Type={}, Line={}", line_type, line));

        let res = self.app_handle.emit(
            "install-console",
            ConsoleOutput {
                install_path: self.install_path.clone(),
                line: line.to_string(),
                line_type: line_type.to_string(),
                timestamp,
            },
        );
        if let Err(e) = res {
            log_to_file(&format!("  ERROR emitting install-console: {:?}", e));
        }
    }

    pub fn emit_complete(&self, message: &str) {
        let _ = self.app_handle.emit(
            "install-progress",
            InstallProgress {
                install_path: self.install_path.clone(),
                stage: "complete".to_string(),
                progress: 100.0,
                message: message.to_string(),
                is_complete: true,
                is_error: false,
            },
        );
        self.emit_console("✓ Installation completed successfully!", "success");
    }

    fn emit_error(&self, message: &str) {
        let _ = self.app_handle.emit(
            "install-progress",
            InstallProgress {
                install_path: self.install_path.clone(),
                stage: "error".to_string(),
                progress: 0.0,
                message: message.to_string(),
                is_complete: false,
                is_error: true,
            },
        );
        self.emit_console(&format!("✗ Error: {}", message), "error");
    }

    /// Install ARK server via SteamCMD (ASA or ASE)
    pub async fn install_server(
        &self,
        install_path: &PathBuf,
        server_type: &str,
        branch: Option<String>,
    ) -> Result<bool, String> {
        self.install_server_ext(install_path, server_type, branch, false)
            .await
    }

    /// Install or update ARK server with explicit force_update option
    pub async fn install_server_ext(
        &self,
        raw_install_path: &PathBuf,
        server_type: &str,
        branch: Option<String>,
        force_update: bool,
    ) -> Result<bool, String> {
        self.emit_progress("preparing", 11.0, "Preparing installation paths...");
        self.emit_console(
            &format!(
                "Starting ARK: Survival {} server update pipeline...",
                if server_type == "ASE" {
                    "Evolved"
                } else {
                    "Ascended"
                }
            ),
            "info",
        );

        // ---------------------------------------------------------
        // PATH AUDIT & PRE-FLIGHT VALIDATION
        // ---------------------------------------------------------
        let normalized_raw = if cfg!(target_os = "windows") {
            raw_install_path.to_string_lossy().replace('/', "\\")
        } else {
            raw_install_path.to_string_lossy().replace('\\', "/")
        };
        let mut install_path = PathBuf::from(&normalized_raw);
        if install_path.file_name() == Some(std::ffi::OsStr::new("ShooterGame")) {
            if let Some(parent) = install_path.parent() {
                install_path = parent.to_path_buf();
            }
        }

        let normalized_path_str = install_path.to_string_lossy().to_string();
        let Some(drive_comp) = install_path.components().next() else {
            let err = format!(
                "Invalid target install path: '{}'. Path must contain a valid root drive.",
                normalized_path_str
            );
            self.emit_error(&err);
            return Err(err.to_string());
        };

        let root_drive_str = drive_comp
            .as_os_str()
            .to_string_lossy()
            .to_string();
        let root_drive_path = PathBuf::from(&root_drive_str);
        if !root_drive_path.exists() {
            let err = format!(
                "Target drive '{}' does not exist or is disconnected. Configured path: '{}'",
                root_drive_str, normalized_path_str
            );
            self.emit_error(&err);
            return Err(err.to_string());
        }

        // Prevent silent fallback to AppData / C: drive if server path was intended elsewhere
        if let Ok(app_dir) = self.app_handle.path().app_data_dir() {
            if install_path.starts_with(&app_dir) && !self.install_path.contains("AppData") {
                let err = format!("Path Mismatch Error: Server target path resolved to AppData ('{}') but configured path was '{}'. Aborting to prevent silent fallback.", install_path.display(), self.install_path);
                self.emit_error(&err);
                return Err(err.to_string());
            }
        }

        // Create install directory if it doesn't exist
        if !install_path.exists() {
            self.emit_console(
                &format!(
                    "Creating target server directory: {}",
                    install_path.display()
                ),
                "info",
            );
            std::fs::create_dir_all(&install_path).map_err(|e| {
                let admin_hint = if cfg!(windows) { "run as Administrator" } else { "check file permissions / ownership" };
                let err_msg = format!("Failed to create directory '{}': {}. Please check disk permissions or {}.", install_path.display(), e, admin_hint);
                self.emit_error(&err_msg);
                err_msg
            })?;
        }

        // Validate Write Permissions on Target Path
        let test_perm_file = install_path.join(".sm_write_perm_test");
        match std::fs::File::create(&test_perm_file) {
            Ok(_) => {
                let _ = std::fs::remove_file(&test_perm_file);
            }
            Err(e) => {
                let perm_hint = if cfg!(windows) {
                    "run ARK Server Manager as Administrator."
                } else {
                    "verify write permissions (chmod -R u+rw) or directory ownership (chown)."
                };
                let err_msg = format!(
                    "Permissions Error: Write test failed on '{}': {}. Ensure the folder is not read-only and {}",
                    install_path.display(), e, perm_hint
                );
                self.emit_error(&err_msg);
                return Err(err_msg.to_string());
            }
        }

        let (server_exe_name, app_id) = if server_type == "ASE" {
            ("ShooterGameServer.exe", "376030")
        } else {
            ("ArkAscendedServer.exe", "2430930")
        };

        // Check if server is already installed
        let server_exe = install_path
            .join("ShooterGame")
            .join("Binaries")
            .join("Win64")
            .join(server_exe_name);

        // Smart Up-To-Date Check: Verify local BuildID against Steam API
        let local_build = get_local_build_id(&install_path, app_id);
        if let (true, Some(current_local)) = (server_exe.exists(), local_build.as_deref()) {
            self.emit_console(
                "Checking Steam Web API for latest server build version...",
                "info",
            );
            if let Some(remote_build) = get_remote_build_id(app_id).await {
                self.emit_console(
                    &format!("  Current Local BuildID: {}", current_local),
                    "info",
                );
                self.emit_console(&format!("  Latest Steam BuildID: {}", remote_build), "info");

                let local_num = current_local.trim().parse::<u64>().ok();
                let remote_num = remote_build.trim().parse::<u64>().ok();

                let is_up_to_date = match (local_num, remote_num) {
                    (Some(l), Some(r)) => l >= r,
                    _ => current_local == remote_build,
                };

                let is_ahead = match (local_num, remote_num) {
                    (Some(l), Some(r)) => l > r,
                    _ => false,
                };

                if is_up_to_date && !force_update {
                    self.emit_console("", "info");
                    self.emit_console(
                        "═══════════════════════════════════════════════════════════",
                        "success",
                    );
                    self.emit_console("  ✨ Server is already UP TO DATE!", "success");
                    if is_ahead {
                        self.emit_console(
                            &format!(
                                "  Local BuildID {} is newer than Steam API cache ({}) — no update needed.",
                                current_local, remote_build
                            ),
                            "success",
                        );
                    } else {
                        self.emit_console(
                            &format!(
                                "  Local BuildID {} matches latest Steam release.",
                                current_local
                            ),
                            "success",
                        );
                    }
                    self.emit_console(
                        "═══════════════════════════════════════════════════════════",
                        "success",
                    );
                    self.emit_console("", "info");
                    self.emit_progress("finishing", 100.0, "Server up to date!");
                    self.emit_complete("Server up to date!");
                    return Ok(false);
                } else if is_up_to_date && force_update {
                    self.emit_console(
                        &format!("  Current Local BuildID {} is up to date, but update/validation was explicitly requested. Executing SteamCMD...", current_local),
                        "info",
                    );
                } else {
                    self.emit_console(
                        &format!(
                            "  🚀 New update detected! Upgrading BuildID {} ➔ {}",
                            current_local, remote_build
                        ),
                        "warning",
                    );
                }
            } else {
                self.emit_console("  ⚠️ Could not reach Steam API (timeout/offline). Proceeding with SteamCMD file validation...", "warning");
            }
        } else if server_exe.exists() {
            self.emit_console("", "info");
            self.emit_console(
                "Found partial installation, will validate and repair...",
                "warning",
            );
        } else {
            self.emit_console(
                "No existing installation found, starting fresh download...",
                "info",
            );
        }

        self.emit_progress("preparing", 10.0, "Finding SteamCMD...");
        self.emit_console("Locating SteamCMD executable...", "info");

        // Get SteamCMD path (supports custom path override via settings & target-aware low-space fallback)
        let steamcmd_dir = {
            let app_dir = self
                .app_handle
                .path()
                .app_data_dir()
                .map_err(|e| format!("Failed to get app dir: {}", e))?;

            if let Some(state) = self.app_handle.try_state::<crate::AppState>() {
                crate::services::resolve_steamcmd_dir_from_state_for_target(
                    &state,
                    &self.app_handle,
                    Some(&install_path),
                )
                .unwrap_or_else(|_| app_dir.join("steamcmd"))
            } else {
                app_dir.join("steamcmd")
            }
        };
        let mut steamcmd_exe = if cfg!(target_os = "windows") {
            steamcmd_dir.join("steamcmd.exe")
        } else {
            if steamcmd_dir.join("steamcmd.sh").exists() {
                steamcmd_dir.join("steamcmd.sh")
            } else if steamcmd_dir.join("steamcmd").exists() {
                steamcmd_dir.join("steamcmd")
            } else if steamcmd_dir.join("steamcmd.exe").exists() {
                steamcmd_dir.join("steamcmd.exe")
            } else {
                steamcmd_dir.join(crate::platform::Platform::steamcmd_executable_name())
            }
        };

        if !steamcmd_exe.exists() {
            self.emit_console(
                &format!(
                    "SteamCMD not found in {}. Downloading and installing it now...",
                    steamcmd_dir.display()
                ),
                "info",
            );
            let provisioner = crate::services::steamcmd::SteamCmdService::with_custom_dir(
                self.app_handle.clone(),
                steamcmd_dir.clone(),
            );
            if let Err(e) = provisioner.install().await {
                self.emit_console(
                    &format!("Failed to install SteamCMD automatically: {}", e),
                    "error",
                );
                return Err(format!("SteamCMD installation failed: {}", e));
            }

            steamcmd_exe = if cfg!(target_os = "windows") {
                steamcmd_dir.join("steamcmd.exe")
            } else {
                if steamcmd_dir.join("steamcmd.sh").exists() {
                    steamcmd_dir.join("steamcmd.sh")
                } else if steamcmd_dir.join("steamcmd").exists() {
                    steamcmd_dir.join("steamcmd")
                } else if steamcmd_dir.join("steamcmd.exe").exists() {
                    steamcmd_dir.join("steamcmd.exe")
                } else {
                    steamcmd_dir.join(crate::platform::Platform::steamcmd_executable_name())
                }
            };

            if !steamcmd_exe.exists() {
                let missing_name = steamcmd_exe.file_name().unwrap_or_default().to_string_lossy();
                self.emit_console(
                    &format!(
                        "SteamCMD installation completed but {} is still missing.",
                        missing_name
                    ),
                    "error",
                );
                return Err(format!("SteamCMD ({}) not installed", missing_name));
            }
            self.emit_console("SteamCMD installed successfully.", "success");
        }

        // On Linux/Unix ensure executable permissions on steamcmd and support binaries
        #[cfg(target_family = "unix")]
        {
            let _ = crate::platform::Platform::ensure_executable_permissions(&steamcmd_exe);
            let linux32_steamcmd = steamcmd_dir.join("linux32").join("steamcmd");
            if linux32_steamcmd.exists() {
                let _ = crate::platform::Platform::ensure_executable_permissions(&linux32_steamcmd);
            }
            let linux32_reporter = steamcmd_dir.join("linux32").join("steamerrorreporter");
            if linux32_reporter.exists() {
                let _ = crate::platform::Platform::ensure_executable_permissions(&linux32_reporter);
            }
        }

        self.emit_console(
            &format!("SteamCMD found: {}", steamcmd_exe.display()),
            "success",
        );

        // Acquire global lock to ensure server updates/installations execute sequentially
        let _exec_guard = match STEAMCMD_EXECUTION_LOCK.try_lock() {
            Ok(guard) => guard,
            Err(_) => {
                self.emit_progress(
                    "queued",
                    13.0,
                    "Waiting in queue for another SteamCMD operation to finish...",
                );
                self.emit_console(
                    "Another SteamCMD installation/update is currently active; queued behind lock...",
                    "info",
                );
                STEAMCMD_EXECUTION_LOCK.lock().await
            }
        };

        // Ensure target install path directory exists before running SteamCMD
        let _ = std::fs::create_dir_all(&install_path);
        let _ = std::fs::create_dir_all(&steamcmd_dir);

        // Disk space audit on BOTH target drive and SteamCMD staging drive
        let install_drive_space =
            crate::services::steamcmd::get_available_disk_space(&install_path);
        let steamcmd_drive_space =
            crate::services::steamcmd::get_available_disk_space(&steamcmd_dir);

        // Ensure freshly extracted or relocated SteamCMD completes its first-run self-update
        // before receiving +force_install_dir / +app_update commands under anonymous pipes.
        self.ensure_steamcmd_bootstrapped(&steamcmd_exe, &steamcmd_dir, &install_path, app_id)
            .await?;

        // Strip Windows verbatim prefix (`\\?\`), normalize to forward slashes, and trim trailing slashes
        // so SteamCMD handles +force_install_dir reliably on all paths.
        let force_install_dir_val = sanitize_force_install_dir(&install_path);

        let exe_display_name = steamcmd_exe.file_name().unwrap_or_default().to_string_lossy();
        let cmd_preview = format!(
            "{} +force_install_dir \"{}\" +login anonymous +app_update {}{} +quit",
            exe_display_name,
            force_install_dir_val,
            app_id,
            if force_update { " validate" } else { "" }
        );

        self.emit_console("", "info");
        self.emit_console(
            "═══════════════════════════════════════════════════════════",
            "info",
        );
        self.emit_console(
            &format!(
                "  PATH AUDIT & STEAMCMD LAUNCH REPORT ({})",
                if server_type == "ASE" { "ASE" } else { "ASA" }
            ),
            "info",
        );
        self.emit_console(
            "═══════════════════════════════════════════════════════════",
            "info",
        );
        self.emit_console(&format!("  • Server App ID        : {}", app_id), "info");
        self.emit_console(
            &format!("  • Configured Path     : {}", self.install_path),
            "info",
        );
        self.emit_console(
            &format!("  • Target Install Path : {}", install_path.display()),
            "info",
        );
        self.emit_console(
            &format!(
                "  • Target Drive Space  : {:.1} GB Free",
                install_drive_space
            ),
            if install_drive_space < 50.0 {
                "warning"
            } else {
                "info"
            },
        );
        self.emit_console(
            &format!("  • SteamCMD Directory  : {}", steamcmd_dir.display()),
            "info",
        );
        self.emit_console(
            &format!("  • SteamCMD Executable : {}", steamcmd_exe.display()),
            "info",
        );
        self.emit_console(
            &format!(
                "  • SteamCMD Drive Space: {:.1} GB Free",
                steamcmd_drive_space
            ),
            if steamcmd_drive_space < 50.0 {
                "warning"
            } else {
                "info"
            },
        );
        self.emit_console(
            &format!("  • Working Directory   : {}", steamcmd_dir.display()),
            "info",
        );
        self.emit_console(
            &format!("  • +force_install_dir  : \"{}\"", force_install_dir_val),
            "info",
        );
        self.emit_console(
            &format!("  • Command Line        : {}", cmd_preview),
            "info",
        );
        self.emit_console(
            "═══════════════════════════════════════════════════════════",
            "info",
        );
        self.emit_console("", "info");

        if steamcmd_drive_space < 50.0 {
            self.emit_console(
                "  ⚠️ WARNING: SteamCMD staging drive has < 50 GB free space. SteamCMD temporarily downloads patch files inside its installation folder.",
                "warning",
            );
            self.emit_console(
                "  👉 TIP: If SteamCMD fails with Error 8 / State 0x6, set a Custom SteamCMD Path in Settings to a drive with at least 60 GB free space.",
                "warning",
            );
        }
        if install_drive_space < 45.0 {
            self.emit_console("  ⚠️ WARNING: Target server drive has < 45 GB space. ASA server update requires ~60 GB disk space.", "warning");
        }

        // Build the SteamCMD command (+force_install_dir MUST precede +login)
        let mut steamcmd_args = Vec::new();

        #[cfg(not(target_os = "windows"))]
        {
            // On Linux/Unix, ASA is a Windows-only dedicated server.
            // Without +@sSteamCmdForcePlatformType windows, SteamCMD on Linux will report "Invalid platform" or skip downloading files!
            if server_type == "ASA" {
                steamcmd_args.push("+@sSteamCmdForcePlatformType".to_string());
                steamcmd_args.push("windows".to_string());
            }
        }

        steamcmd_args.push("+force_install_dir".to_string());
        steamcmd_args.push(force_install_dir_val);
        steamcmd_args.push("+login".to_string());
        steamcmd_args.push("anonymous".to_string());
        steamcmd_args.push("+app_update".to_string());
        steamcmd_args.push(app_id.to_string());

        if let Some(b) = &branch {
            let b_trimmed = b.trim();
            if !b_trimmed.is_empty()
                && !b_trimmed.eq_ignore_ascii_case("default")
                && !b_trimmed.eq_ignore_ascii_case("latest")
                && !b_trimmed.eq_ignore_ascii_case("public")
            {
                steamcmd_args.push("-beta".to_string());
                steamcmd_args.push(b_trimmed.to_string());
            } else {
                clear_beta_from_manifest(&install_path, app_id);
                // On ASE (376030), explicitly pass `-beta public` when reverting from a beta branch
                // so SteamCMD resets its depot branch cleanly back to the live public build.
                if server_type == "ASE" {
                    steamcmd_args.push("-beta".to_string());
                    steamcmd_args.push("public".to_string());
                }
            }
        } else {
            clear_beta_from_manifest(&install_path, app_id);
            if server_type == "ASE" {
                steamcmd_args.push("-beta".to_string());
                steamcmd_args.push("public".to_string());
            }
        }

        // Only append "validate" on forced updates or when an existing installation is present.
        // On fresh empty directory downloads, SteamCMD "validate" attempts to audit a non-existent appmanifest and throws Error 8!
        let is_existing_install = install_path.join("ShooterGame").exists();
        if force_update || is_existing_install {
            steamcmd_args.push("validate".to_string());
        }
        steamcmd_args.push("+quit".to_string());

        // Backup AsaApi and proxy DLLs so validate doesn't wipe installed plugins
        let api_backup = backup_plugins(&install_path);

        // Pre-update manifest protection: backup valid existing appmanifest to preserve incremental delta updates
        let manifest_path = install_path
            .join("steamapps")
            .join(format!("appmanifest_{}.acf", app_id));
        let bak_path = install_path
            .join("steamapps")
            .join(format!("appmanifest_{}.acf.pre_update_bak", app_id));

        if manifest_path.exists() {
            if let Ok(content) = std::fs::read_to_string(&manifest_path) {
                let has_valid_build = content.lines().any(|l| {
                    let t = l.trim();
                    t.contains("\"buildid\"") && !t.contains("\"0\"")
                });
                if has_valid_build {
                    let _ = std::fs::copy(&manifest_path, &bak_path);
                    self.emit_console("  📋 Created pre-update backup of appmanifest to preserve incremental updates.", "info");
                }
            }
        }

        let mut last_error_msg = String::new();
        let mut flags = SteamCmdLineFlags::default();

        for attempt in 1..=3 {
            // On attempt 1 terminate only directory-scoped orphaned SteamCMD processes asynchronously
            if attempt == 1 {
                self.emit_console(
                    "Checking for any orphaned background SteamCMD processes...",
                    "info",
                );
                let steamcmd_service = crate::services::steamcmd::SteamCmdService::with_custom_dir(
                    self.app_handle.clone(),
                    steamcmd_dir.clone(),
                );
                let _ = steamcmd_service.kill_existing_processes_async().await;
            } else {
                self.emit_console(
                    &format!("Retrying SteamCMD (Attempt {}/3) — resuming partial download chunks...", attempt),
                    "info",
                );
                // Re-verify bootstrap if the prior attempt produced zero output
                if !flags.saw_any_output {
                    let _ = self
                        .ensure_steamcmd_bootstrapped(
                            &steamcmd_exe,
                            &steamcmd_dir,
                            &install_path,
                            app_id,
                        )
                        .await;
                }
                // DO NOT wipe downloading cache or appmanifest on retry!
                tokio::time::sleep(Duration::from_secs(3)).await;
            }

            flags.reset_attempt_state();
            self.emit_progress(
                "downloading",
                15.0,
                &format!("Starting SteamCMD (Attempt {}/3)...", attempt),
            );

            let outcome = self
                .spawn_and_monitor_steamcmd(
                    &steamcmd_exe,
                    &steamcmd_dir,
                    &install_path,
                    app_id,
                    &steamcmd_args,
                    Duration::from_secs(1800), // 30 minutes overall
                    Duration::from_secs(360),  // 6 minutes zero-I/O + zero-disk stall threshold
                    true,
                    &mut flags,
                )
                .await;

            if let Some(spawn_err) = outcome.spawn_error {
                last_error_msg = spawn_err;
                if attempt < 3 {
                    tokio::time::sleep(Duration::from_secs(3)).await;
                }
                continue;
            }

            if outcome.timed_out || outcome.stalled {
                last_error_msg = if outcome.stalled {
                    "SteamCMD stalled with no stdout/stderr or disk activity for 6 minutes and was terminated.".to_string()
                } else {
                    "SteamCMD operation timed out after 30 minutes and was terminated.".to_string()
                };
                if let Some(tail) = outcome.last_log_tail {
                    self.emit_console(
                        &format!("  📋 Last SteamCMD log entry: {}", tail),
                        "warning",
                    );
                }
                if attempt < 3 {
                    self.emit_console(
                        &format!("  ⚠️ {} Retrying attempt {}/3...", last_error_msg, attempt + 1),
                        "warning",
                    );
                    tokio::time::sleep(Duration::from_secs(5)).await;
                }
                continue;
            }

            if let Some(wait_err) = outcome.wait_error {
                last_error_msg = format!("SteamCMD process failed: {}", wait_err);
                if attempt < 3 {
                    tokio::time::sleep(Duration::from_secs(5)).await;
                }
                continue;
            }

            if let Some(status) = outcome.status {
                self.emit_console("", "info");
                if status.success()
                    && !flags.had_state_0x6
                    && !flags.had_state_0x406
                    && !flags.had_disk_write_failure
                {
                    self.emit_console(
                        "═══════════════════════════════════════════════════════════",
                        "success",
                    );
                    self.emit_console(
                        "  Server installation completed successfully!",
                        "success",
                    );
                    self.emit_console(
                        "═══════════════════════════════════════════════════════════",
                        "success",
                    );
                    self.emit_complete("Server installed successfully!");
                    restore_plugins(&install_path, api_backup);

                    // Validate BattlEye runtime directory for Windows dedicated server installs
                    let battleye_dir = install_path
                        .join("ShooterGame")
                        .join("Binaries")
                        .join("Win64")
                        .join("BattlEye");
                    let exe_win64 = install_path
                        .join("ShooterGame")
                        .join("Binaries")
                        .join("Win64")
                        .join("ArkAscendedServer.exe");
                    let be_dll = battleye_dir.join("BEServer_x64.dll");
                    if exe_win64.exists() && (!battleye_dir.exists() || !be_dll.exists()) {
                        self.emit_console(
                            "  ⚠️ BattlEye directory/BEServer_x64.dll is missing under ShooterGame/Binaries/Win64/BattlEye — clients may fail BattlEye handshake unless you run Validate or pass -NoBattlEye.",
                            "warning",
                        );
                    }
                    return Ok(true);
                }

                last_error_msg = build_steamcmd_failure_summary(app_id, status.code(), &flags);

                // Restore backup appmanifest unless State 0x6 / 0x406 occurred (corrupt manifests poison retries)
                if !flags.had_state_0x6 && !flags.had_state_0x406 {
                    restore_manifest_backup_if_broken(&manifest_path, &bak_path, Some(self));
                }

                if attempt < 3 {
                    if flags.had_state_0x6 || flags.had_state_0x406 {
                        self.emit_console(
                            "  🧹 Purging corrupted manifest & download staging cache before retry...",
                            "warning",
                        );
                        let _ = std::fs::remove_file(&manifest_path);
                        let _ = std::fs::remove_file(&bak_path);
                        let app_downloading = install_path.join("steamapps").join("downloading").join(app_id);
                        if app_downloading.exists() {
                            let _ = std::fs::remove_dir_all(&app_downloading);
                        }
                    }

                    self.emit_console(
                        &format!("  ⚠️ {} Retrying download attempt {}/3...", last_error_msg, attempt + 1),
                        "warning",
                    );
                    tokio::time::sleep(Duration::from_secs(5)).await;
                    continue;
                }
            }
        }

        // Restore manifest if needed (only if NOT corrupted state 0x6 or 0x406)
        if !flags.had_state_0x6 && !flags.had_state_0x406 {
            restore_manifest_backup_if_broken(&manifest_path, &bak_path, None);
        }

        let had_state_0x6 = flags.had_state_0x6;
        let had_state_0x406 = flags.had_state_0x406;
        let had_disk_write_failure = flags.had_disk_write_failure;
        let had_disk_full = flags.had_disk_full;
        let had_state_0x202 = flags.had_state_0x202;

        let mut fix_steps = Vec::new();
        fix_steps.push(format!("1. Note: '{}' is the Steam App ID for ARK Dedicated Server, not an error code.", app_id));
        if had_state_0x6 || had_state_0x406 {
            fix_steps.push(format!("2. Corrupted Manifest (State 0x6 / 0x406): Delete '{}' inside the server's 'steamapps' folder and click Update to validate existing files.", format!("appmanifest_{}.acf", app_id)));
        } else if had_disk_write_failure {
            fix_steps.push("2. File Lock / Disk Write Failure: Ensure 'ArkAscendedServer.exe' is terminated in Task Manager and add the server directory to your Antivirus exclusion list.".to_string());
        } else if had_state_0x202 {
            fix_steps.push("2. Download Paused (State 0x202): SteamCMD connection was paused or interrupted. Download chunks in steamapps/downloading are preserved and can be resumed.".to_string());
        } else {
            fix_steps.push("2. Connection: Check network connection stability and Steam server availability.".to_string());
        }

        if install_drive_space < 50.0 || steamcmd_drive_space < 50.0 || had_disk_full {
            fix_steps.push(format!("3. Disk Space: Low space detected! Server drive: {:.1} GB free, SteamCMD drive: {:.1} GB free (~60 GB recommended).", install_drive_space, steamcmd_drive_space));
        } else {
            fix_steps.push(format!("3. Disk Space: OK ({:.1} GB free on server drive, {:.1} GB free on SteamCMD drive).", install_drive_space, steamcmd_drive_space));
        }

        if cfg!(windows) {
            fix_steps.push("4. Permissions: Verify the target directory is writeable and run ARK Server Manager as Administrator.".to_string());
        } else {
            fix_steps.push("4. Permissions & Dependencies: Ensure user has write permissions (chown -R $USER:$USER / chmod -R u+rw) and 32-bit glibc libraries are installed (e.g. 'sudo apt install lib32gcc-s1 lib32stdc++6' on Debian/Ubuntu, or 'sudo dnf install glibc.i686 libstdc++.i686' on Fedora/RHEL).".to_string());
        }
        fix_steps.push("5. Resume: Click 'Try Again' or 'Update' to resume downloading from the saved chunks.".to_string());

        let fix_steps_str = fix_steps.join("\n");

        let full_error = format!(
            "SteamCMD Update Failed for Server at {}\n\nDiagnostic Summary:\n• Target Server Path: {} ({:.1} GB Free)\n• SteamCMD Staging Dir: {} ({:.1} GB Free)\n• Error Details: {}\n\nActionable Fix Steps:\n{}",
            self.install_path,
            install_path.display(),
            install_drive_space,
            steamcmd_dir.display(),
            steamcmd_drive_space,
            last_error_msg,
            fix_steps_str
        );
        restore_plugins(&install_path, api_backup);
        self.emit_error(&full_error);
        Err(full_error.to_string())
    }

    /// Update an existing server
    pub async fn update_server(
        &self,
        install_path: &PathBuf,
        server_type: &str,
    ) -> Result<bool, String> {
        self.emit_progress("preparing", 10.0, "Checking installation & Steam API...");
        self.emit_console("Starting server update process...", "info");

        // Use the installation logic with force_update=true to ensure SteamCMD runs file validation
        self.install_server_ext(install_path, server_type, None, true)
            .await
    }

    /// Runs `steamcmd +quit` once if the target SteamCMD directory has not completed first-run self-update.
    async fn ensure_steamcmd_bootstrapped(
        &self,
        steamcmd_exe: &Path,
        steamcmd_dir: &Path,
        install_path: &Path,
        app_id: &str,
    ) -> Result<(), String> {
        if crate::services::steamcmd::SteamCmdService::is_dir_bootstrapped(steamcmd_dir) {
            return Ok(());
        }

        self.emit_progress(
            "bootstrapping",
            14.0,
            "Initializing SteamCMD runtime (first-run self-update)...",
        );
        self.emit_console(
            "SteamCMD runtime not yet initialized in this directory; running '+quit' bootstrap...",
            "info",
        );

        let mut flags = SteamCmdLineFlags::default();
        let outcome = self
            .spawn_and_monitor_steamcmd(
                steamcmd_exe,
                steamcmd_dir,
                install_path,
                app_id,
                &["+quit".to_string()],
                Duration::from_secs(240),
                Duration::from_secs(180),
                false,
                &mut flags,
            )
            .await;

        if let Some(spawn_err) = outcome.spawn_error {
            return Err(format!("SteamCMD bootstrap failed to start: {}", spawn_err));
        }
        if outcome.timed_out || outcome.stalled {
            return Err("SteamCMD first-run initialization timed out/stalled. Try Repair SteamCMD or verify network connectivity.".to_string());
        }

        self.emit_console("SteamCMD runtime initialized.", "success");
        Ok(())
    }

    async fn spawn_and_monitor_steamcmd(
        &self,
        steamcmd_exe: &Path,
        steamcmd_dir: &Path,
        install_path: &Path,
        app_id: &str,
        args: &[String],
        overall_timeout: Duration,
        stall_timeout: Duration,
        emit_stage_progress: bool,
        flags: &mut SteamCmdLineFlags,
    ) -> SteamCmdRunOutcome {
        let mut cmd = build_steamcmd_command(steamcmd_exe);
        let started_sys_time = std::time::SystemTime::now();

        let mut child = match cmd
            .current_dir(steamcmd_dir)
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .no_window()
            .spawn()
        {
            Ok(c) => c,
            Err(e) => {
                let err_msg = format!("Failed to start SteamCMD: {}", e);
                self.emit_console(&err_msg, "error");
                return SteamCmdRunOutcome {
                    spawn_error: Some(err_msg),
                    ..Default::default()
                };
            }
        };

        let child_pid = child.id();
        let _pid_guard = ActivePidGuard::new(child_pid);

        if emit_stage_progress {
            self.emit_progress(
                "downloading",
                18.0,
                "SteamCMD running, connecting to Steam servers...",
            );
            self.emit_console("SteamCMD process started", "success");
            self.emit_console("Connecting to Steam servers...", "info");
        }

        let (line_tx, mut line_rx) = tokio::sync::mpsc::channel::<(bool, String)>(512);
        let stdout_handle = child
            .stdout
            .take()
            .map(|stdout| spawn_pipe_reader(stdout, false, line_tx.clone()));
        let stderr_handle = child
            .stderr
            .take()
            .map(|stderr| spawn_pipe_reader(stderr, true, line_tx.clone()));
        drop(line_tx);

        let mut timed_out = false;
        let mut stalled = false;
        let mut wait_result: Option<std::io::Result<std::process::ExitStatus>> = None;
        let mut last_io_activity = tokio::time::Instant::now();
        let mut last_disk_activity = tokio::time::Instant::now();
        let mut prev_snapshot = ActivitySnapshot::default();

        {
            let wait_fut = child.wait();
            tokio::pin!(wait_fut);
            let overall_sleep = tokio::time::sleep(overall_timeout);
            tokio::pin!(overall_sleep);
            let drain_sleep = tokio::time::sleep(Duration::from_secs(86_400));
            tokio::pin!(drain_sleep);
            let mut heartbeat = tokio::time::interval(Duration::from_secs(3));
            heartbeat.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

            let mut exited = false;
            let mut channel_closed = false;
            let mut drain_active = false;

            loop {
                tokio::select! {
                    maybe_line = line_rx.recv(), if !channel_closed => {
                        match maybe_line {
                            Some((is_stderr, line)) => {
                                last_io_activity = tokio::time::Instant::now();
                                last_disk_activity = last_io_activity;
                                flags.classify_and_record(self, app_id, &line, is_stderr, emit_stage_progress);
                            }
                            None => {
                                channel_closed = true;
                                if exited {
                                    break;
                                }
                            }
                        }
                    }
                    res = &mut wait_fut, if !exited => {
                        wait_result = Some(res);
                        exited = true;
                        if channel_closed {
                            break;
                        }
                        drain_active = true;
                        drain_sleep.as_mut().reset(tokio::time::Instant::now() + Duration::from_secs(2));
                    }
                    _ = &mut drain_sleep, if drain_active => {
                        break;
                    }
                    _ = &mut overall_sleep, if !exited => {
                        timed_out = true;
                        break;
                    }
                    _ = heartbeat.tick(), if !exited => {
                        if last_io_activity.elapsed() >= Duration::from_secs(8) {
                            let sc_dir = steamcmd_dir.to_path_buf();
                            let inst_dir = install_path.to_path_buf();
                            let aid = app_id.to_string();
                            if let Ok(snap) = tokio::task::spawn_blocking(move || {
                                inspect_steamcmd_activity(&sc_dir, &inst_dir, &aid, started_sys_time)
                            }).await {
                                let changed = snap.observed_bytes != prev_snapshot.observed_bytes
                                    || snap.latest_mtime_nanos > prev_snapshot.latest_mtime_nanos
                                    || snap.tail_log_line != prev_snapshot.tail_log_line;

                                if changed {
                                    last_disk_activity = tokio::time::Instant::now();
                                    if emit_stage_progress {
                                        let staged_mb = snap.downloading_bytes as f64 / (1024.0 * 1024.0);
                                        let msg = if let Some(ref tail) = snap.tail_log_line {
                                            format!("SteamCMD active ({:.1} MB staged): {}", staged_mb, tail)
                                        } else if staged_mb > 0.1 {
                                            format!("SteamCMD downloading/staging files ({:.1} MB staged)...", staged_mb)
                                        } else {
                                            "SteamCMD working (buffered pipe output, disk/log activity detected)...".to_string()
                                        };
                                        self.emit_progress(
                                            "downloading",
                                            flags.last_progress_pct.unwrap_or(20.0),
                                            &msg,
                                        );
                                    }
                                    prev_snapshot = snap;
                                }
                            }

                            if last_io_activity.elapsed() >= stall_timeout
                                && last_disk_activity.elapsed() >= stall_timeout
                            {
                                stalled = true;
                                break;
                            }
                        }
                    }
                }
            }
        }

        if timed_out || stalled {
            terminate_steamcmd_process(child_pid, &mut child).await;
        }
        if let Some(h) = stdout_handle {
            h.abort();
        }
        if let Some(h) = stderr_handle {
            h.abort();
        }

        let last_log_tail = if timed_out || stalled {
            let sc_dir = steamcmd_dir.to_path_buf();
            let inst_dir = install_path.to_path_buf();
            let aid = app_id.to_string();
            tokio::task::spawn_blocking(move || {
                inspect_steamcmd_activity(&sc_dir, &inst_dir, &aid, started_sys_time).tail_log_line
            })
            .await
            .ok()
            .flatten()
        } else {
            None
        };

        let (status, wait_error) = match wait_result {
            Some(Ok(st)) => (Some(st), None),
            Some(Err(e)) => (None, Some(e.to_string())),
            None => (None, None),
        };

        SteamCmdRunOutcome {
            status,
            timed_out,
            stalled,
            spawn_error: None,
            wait_error,
            last_log_tail,
        }
    }
}

struct ActivePidGuard(Option<u32>);

impl ActivePidGuard {
    fn new(pid: Option<u32>) -> Self {
        if let Some(p) = pid {
            crate::services::steamcmd::register_active_steamcmd_pid(p);
        }
        Self(pid)
    }
}

impl Drop for ActivePidGuard {
    fn drop(&mut self) {
        if let Some(p) = self.0 {
            crate::services::steamcmd::unregister_active_steamcmd_pid(p);
        }
    }
}

fn build_steamcmd_command(steamcmd_exe: &Path) -> Command {
    #[cfg(target_family = "unix")]
    {
        if steamcmd_exe.extension().and_then(|e| e.to_str()) == Some("sh") {
            let mut c = Command::new("bash");
            c.arg(steamcmd_exe);
            return c;
        }
    }
    Command::new(steamcmd_exe)
}

fn spawn_pipe_reader<R: tokio::io::AsyncRead + Unpin + Send + 'static>(
    mut reader: R,
    is_stderr: bool,
    tx: tokio::sync::mpsc::Sender<(bool, String)>,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let mut buf = [0u8; 4096];
        let mut splitter = StreamChunkSplitter::default();
        loop {
            match reader.read(&mut buf).await {
                Ok(0) => break,
                Ok(n) => {
                    for line in splitter.push(&buf[..n]) {
                        if tx.send((is_stderr, line)).await.is_err() {
                            return;
                        }
                    }
                }
                Err(_) => break,
            }
        }
        if let Some(tail) = splitter.finish() {
            let _ = tx.send((is_stderr, tail)).await;
        }
    })
}

async fn terminate_steamcmd_process(pid_opt: Option<u32>, child: &mut tokio::process::Child) {
    #[cfg(target_os = "windows")]
    if let Some(pid) = pid_opt {
        let _ = tokio::task::spawn_blocking(move || {
            let _ = crate::platform::windows::WindowsPlatform::kill_process_tree(pid);
        })
        .await;
    }
    let _ = child.start_kill();
    let _ = tokio::time::timeout(Duration::from_secs(5), child.wait()).await;
}

#[derive(Default)]
struct SteamCmdRunOutcome {
    status: Option<std::process::ExitStatus>,
    timed_out: bool,
    stalled: bool,
    spawn_error: Option<String>,
    wait_error: Option<String>,
    last_log_tail: Option<String>,
}

#[derive(Default)]
struct SteamCmdLineFlags {
    had_state_0x202: bool,
    had_state_0x6: bool,
    had_state_0x406: bool,
    had_disk_write_failure: bool,
    had_disk_full: bool,
    had_appinfo_failure: bool,
    had_missing_config: bool,
    last_steam_error_line: String,
    last_progress_pct: Option<f32>,
    saw_any_output: bool,
}

impl SteamCmdLineFlags {
    fn reset_attempt_state(&mut self) {
        self.saw_any_output = false;
        self.last_progress_pct = None;
    }

    fn classify_and_record(
        &mut self,
        installer: &ServerInstaller,
        app_id: &str,
        trimmed: &str,
        is_stderr: bool,
        emit_stage_progress: bool,
    ) {
        if trimmed.is_empty() {
            return;
        }
        self.saw_any_output = true;

        if is_stderr {
            println!("[SteamCMD ERROR] {}", trimmed);
            installer.emit_console(trimmed, "error");
            return;
        }

        if trimmed.contains("state is 0x202") || trimmed.contains("0x202") {
            self.had_state_0x202 = true;
            installer.emit_console(
                "  ⏸️ SteamCMD reported State 0x202 (Update Paused). Download progress is preserved and resumable.",
                "warning",
            );
        }
        if trimmed.contains("state is 0x6") || trimmed.contains("0x6 after update job") {
            self.had_state_0x6 = true;
            installer.emit_console(
                "  ⚠️ SteamCMD reported State 0x6 (Corrupted manifest / Staging write error).",
                "warning",
            );
        }
        if trimmed.contains("state is 0x406") || trimmed.contains("0x406 after update job") {
            self.had_state_0x406 = true;
            installer.emit_console(
                "  ⚠️ SteamCMD reported State 0x406 (Corrupted update chunks / staging error).",
                "warning",
            );
        }
        let lower = trimmed.to_lowercase();
        if lower.contains("disk write failure") {
            self.had_disk_write_failure = true;
            installer.emit_console(
                "  ⚠️ SteamCMD reported Disk Write Failure (files may be locked by running server or antivirus).",
                "warning",
            );
        }
        if lower.contains("disk full") || lower.contains("not enough disk space") {
            self.had_disk_full = true;
            installer.emit_console(
                "  ⚠️ SteamCMD reported Disk Full (insufficient storage).",
                "warning",
            );
        }
        if trimmed.contains("Failed to request AppInfo") {
            self.had_appinfo_failure = true;
            installer.emit_console(
                "  ⚠️ SteamCMD could not fetch AppInfo from Steam servers.",
                "warning",
            );
        }
        if trimmed.contains("Missing configuration") || trimmed.contains("No subscription") {
            self.had_missing_config = true;
            installer.emit_console(
                "  ⚠️ SteamCMD reported Missing Configuration / App Subscription issue.",
                "warning",
            );
        }
        if (trimmed.contains("ERROR!") || trimmed.contains("Error! App") || trimmed.contains("Failed to"))
            && trimmed.contains(app_id)
        {
            self.last_steam_error_line = trimmed.to_string();
        }

        let line_type = if trimmed.contains("Error") || trimmed.contains("ERROR") || trimmed.contains("Failed") {
            "error"
        } else if trimmed.contains("Success") || trimmed.contains("success") || trimmed.contains("OK") {
            "success"
        } else if trimmed.contains("Warning") || trimmed.contains("WARNING") {
            "warning"
        } else if trimmed.contains("Update state") || trimmed.contains("progress:") {
            "progress"
        } else {
            "info"
        };

        installer.emit_console(trimmed, line_type);

        if emit_stage_progress {
            if trimmed.contains("Update state") {
                if let Some(pct_float) = parse_steamcmd_progress_pct(trimmed) {
                    let display_pct = pct_float.max(18.0);
                    self.last_progress_pct = Some(display_pct);
                    let action_word = if lower.contains("verifying") || lower.contains("validating") {
                        "Verifying"
                    } else if lower.contains("preallocating") {
                        "Preallocating"
                    } else if lower.contains("committing") {
                        "Committing"
                    } else {
                        "Downloading"
                    };
                    installer.emit_progress(
                        if action_word == "Verifying" { "verifying" } else { "downloading" },
                        display_pct,
                        &format!("{}... {:.1}%", action_word, pct_float),
                    );
                }
            } else if trimmed.contains("Logging in") {
                self.last_progress_pct = Some(18.0);
                installer.emit_progress("connecting", 18.0, "Logging into Steam...");
            } else if trimmed.contains("Downloading") {
                let pct = self.last_progress_pct.unwrap_or(25.0).max(25.0);
                self.last_progress_pct = Some(pct);
                installer.emit_progress("downloading", pct, "Downloading server files...");
            } else if trimmed.contains("Validating") || trimmed.contains("verifying") {
                self.last_progress_pct = Some(92.0);
                installer.emit_progress("verifying", 92.0, "Verifying installation...");
            } else if trimmed.contains("Success") {
                self.last_progress_pct = Some(95.0);
                installer.emit_progress("finishing", 95.0, "Installation successful!");
            }
        }

        println!("[SteamCMD] {}", trimmed);
    }
}

pub(crate) fn parse_steamcmd_progress_pct(line: &str) -> Option<f32> {
    let progress_str = line.split("progress:").nth(1)?;
    let pct_token = progress_str.split_whitespace().next()?;
    pct_token.parse::<f32>().ok()
}

fn build_steamcmd_failure_summary(
    app_id: &str,
    code: Option<i32>,
    flags: &SteamCmdLineFlags,
) -> String {
    if !flags.last_steam_error_line.is_empty() {
        flags.last_steam_error_line.clone()
    } else if flags.had_state_0x6 {
        format!(
            "App '{}' failed with State 0x6 (Corrupted appmanifest or disk write error).",
            app_id
        )
    } else if flags.had_state_0x406 {
        format!(
            "App '{}' failed with State 0x406 (Corrupted update chunks or staging mismatch).",
            app_id
        )
    } else if flags.had_disk_write_failure {
        format!(
            "App '{}' failed with Disk Write Failure: file is locked by a running process or antivirus.",
            app_id
        )
    } else if flags.had_disk_full {
        format!(
            "App '{}' failed: insufficient disk space on server or staging drive (~60 GB required).",
            app_id
        )
    } else if flags.had_missing_config {
        format!(
            "App '{}' failed: SteamCMD reported Missing Configuration. Re-authenticating with Steam...",
            app_id
        )
    } else if flags.had_appinfo_failure {
        format!(
            "App '{}' failed: Steam servers busy or could not fetch AppInfo.",
            app_id
        )
    } else if flags.had_state_0x202 {
        "SteamCMD update paused / interrupted (State 0x202). Download chunks are preserved and resumable."
            .to_string()
    } else {
        match code {
            Some(8) => "SteamCMD Error (8): Download interrupted or connection dropped.".to_string(),
            Some(7) => "SteamCMD Error (7): Command failure. Steam servers busy or invalid format.".to_string(),
            Some(c) => format!("SteamCMD exited with code: {}", c),
            None => "SteamCMD process terminated without exit code.".to_string(),
        }
    }
}

fn restore_manifest_backup_if_broken(
    manifest_path: &Path,
    bak_path: &Path,
    installer: Option<&ServerInstaller>,
) {
    if manifest_path.exists() {
        if let Ok(content) = std::fs::read_to_string(manifest_path) {
            let has_empty_build = content.lines().any(|l| {
                let t = l.trim();
                t.contains("\"buildid\"") && t.contains("\"0\"")
            });
            if has_empty_build && bak_path.exists() {
                let _ = std::fs::copy(bak_path, manifest_path);
                if let Some(inst) = installer {
                    inst.emit_console(
                        "  ♻️ Restored appmanifest from backup to preserve existing game files.",
                        "warning",
                    );
                }
            }
        }
    } else if bak_path.exists() {
        let _ = std::fs::copy(bak_path, manifest_path);
        if let Some(inst) = installer {
            inst.emit_console(
                "  ♻️ Restored missing appmanifest from backup.",
                "warning",
            );
        }
    }
}

#[derive(Default)]
struct ActivitySnapshot {
    observed_bytes: u64,
    downloading_bytes: u64,
    latest_mtime_nanos: u128,
    tail_log_line: Option<String>,
}

fn inspect_steamcmd_activity(
    steamcmd_dir: &Path,
    install_path: &Path,
    app_id: &str,
    started_sys_time: std::time::SystemTime,
) -> ActivitySnapshot {
    let mut snap = ActivitySnapshot::default();
    let mut record_meta = |meta: &std::fs::Metadata, is_downloading: bool| {
        let len = meta.len();
        snap.observed_bytes = snap.observed_bytes.saturating_add(len);
        if is_downloading {
            snap.downloading_bytes = snap.downloading_bytes.saturating_add(len);
        }
        if let Ok(mtime) = meta.modified() {
            if let Ok(dur) = mtime.duration_since(UNIX_EPOCH) {
                snap.latest_mtime_nanos = snap.latest_mtime_nanos.max(dur.as_nanos());
            }
        }
    };

    let mut scan_bounded = |root: &Path, max_entries: usize, is_downloading: bool| {
        if !root.exists() {
            return;
        }
        let mut stack = vec![root.to_path_buf()];
        let mut visited = 0usize;
        while let Some(dir) = stack.pop() {
            if visited >= max_entries {
                break;
            }
            if let Ok(entries) = std::fs::read_dir(&dir) {
                for entry in entries.flatten() {
                    if visited >= max_entries {
                        break;
                    }
                    visited += 1;
                    let p = entry.path();
                    if let Ok(meta) = entry.metadata() {
                        if meta.is_dir() {
                            stack.push(p);
                        } else {
                            record_meta(&meta, is_downloading);
                        }
                    }
                }
            }
        }
    };

    scan_bounded(&steamcmd_dir.join("package"), 64, false);
    scan_bounded(&steamcmd_dir.join("logs"), 16, false);
    scan_bounded(
        &install_path.join("steamapps").join("downloading").join(app_id),
        300,
        true,
    );
    scan_bounded(&install_path.join("steamapps").join("temp"), 100, true);

    let content_log = steamcmd_dir.join("logs").join("content_log.txt");
    if let Ok(meta) = std::fs::metadata(&content_log) {
        let modified_recently = meta
            .modified()
            .map(|m| m >= started_sys_time)
            .unwrap_or(false);
        if modified_recently {
            if let Ok(content) = std::fs::read_to_string(&content_log) {
                snap.tail_log_line = content
                    .lines()
                    .rev()
                    .map(|l| l.trim())
                    .find(|l| !l.is_empty())
                    .map(|l| {
                        if l.chars().count() > 120 {
                            let prefix: String = l.chars().take(117).collect();
                            format!("{}...", prefix)
                        } else {
                            l.to_string()
                        }
                    });
            }
        }
    }

    snap
}

/// Helper to extract local buildid from appmanifest file
pub(crate) fn get_local_build_id(install_path: &PathBuf, app_id: &str) -> Option<String> {
    let manifest_path = install_path
        .join("steamapps")
        .join(format!("appmanifest_{}.acf", app_id));
    let bak_path = install_path
        .join("steamapps")
        .join(format!("appmanifest_{}.acf.pre_update_bak", app_id));

    let extract_build = |path: &PathBuf| -> Option<String> {
        if !path.exists() {
            return None;
        }
        if let Ok(content) = std::fs::read_to_string(path) {
            for line in content.lines() {
                if line.contains("\"buildid\"") {
                    let parts: Vec<&str> = line.split('"').collect();
                    if parts.len() >= 4 {
                        let build_id = parts[3].trim().to_string();
                        if !build_id.is_empty() && build_id != "0" {
                            return Some(build_id);
                        }
                    }
                }
            }
        }
        None
    };

    // 1. Try active manifest
    if let Some(bid) = extract_build(&manifest_path) {
        return Some(bid);
    }

    // 2. If active manifest is missing or has buildid "0", try backup
    if let Some(bak_bid) = extract_build(&bak_path) {
        // Restore active manifest from backup to restore SteamCMD incremental tracking
        let _ = std::fs::copy(&bak_path, &manifest_path);
        return Some(bak_bid);
    }

    // 3. Fallback: if active manifest literally has "0", return Some("0")
    if manifest_path.exists() {
        if let Ok(content) = std::fs::read_to_string(&manifest_path) {
            for line in content.lines() {
                if line.contains("\"buildid\"") {
                    let parts: Vec<&str> = line.split('"').collect();
                    if parts.len() >= 4 {
                        let build_id = parts[3].trim().to_string();
                        if !build_id.is_empty() {
                            return Some(build_id);
                        }
                    }
                }
            }
        }
    }

    None
}

/// Extracts `buildid` from an api.steamcmd.net v1/info JSON payload across known schemas:
/// `data.<app_id>.depots.branches.public.buildid` and `data.<app_id>.branches.public.buildid`.
pub(crate) fn extract_remote_build_id_from_json(
    json: &serde_json::Value,
    app_id: &str,
) -> Option<String> {
    let app_node = json.get("data").and_then(|d| d.get(app_id))?;
    let candidates = [
        app_node
            .get("depots")
            .and_then(|dep| dep.get("branches"))
            .and_then(|b| b.get("public"))
            .and_then(|p| p.get("buildid")),
        app_node
            .get("branches")
            .and_then(|b| b.get("public"))
            .and_then(|p| p.get("buildid")),
    ];

    for build_id in candidates.into_iter().flatten() {
        if let Some(id_str) = build_id.as_str() {
            let trimmed = id_str.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        } else if let Some(id_num) = build_id.as_u64() {
            return Some(id_num.to_string());
        }
    }

    None
}

/// Helper to fetch remote buildid from SteamCMD API
pub(crate) async fn get_remote_build_id(app_id: &str) -> Option<String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(6))
        .build()
        .ok()?;

    let url = format!("https://api.steamcmd.net/v1/info/{}", app_id);
    if let Ok(resp) = client
        .get(&url)
        .header("User-Agent", "ARK-ASA-Server-Manager")
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(json) = resp.json::<serde_json::Value>().await {
                return extract_remote_build_id_from_json(&json, app_id);
            }
        }
    }
    None
}

/// Helper to clear beta branch settings from appmanifest to allow reverting to default branch
fn clear_beta_from_manifest(install_path: &std::path::Path, app_id: &str) {
    let manifest_path = install_path
        .join("steamapps")
        .join(format!("appmanifest_{}.acf", app_id));
    if manifest_path.exists() {
        if let Ok(content) = std::fs::read_to_string(&manifest_path) {
            if let Some(updated) = strip_beta_lines_from_acf(&content) {
                let _ = std::fs::write(&manifest_path, updated);
                log_to_file("[SteamCMD Fix] Cleared beta branch configuration from appmanifest.");
            }
        }
    }
}

/// Strips case-insensitive `"BetaKey"` / `"BetaName"` entries from an ACF manifest when present.
pub(crate) fn strip_beta_lines_from_acf(content: &str) -> Option<String> {
    let mut new_lines = Vec::new();
    let mut modified = false;
    for line in content.lines() {
        let lower = line.to_ascii_lowercase();
        if lower.contains("\"betaname\"") || lower.contains("\"betakey\"") {
            modified = true;
            continue;
        }
        new_lines.push(line);
    }
    if modified {
        Some(new_lines.join("\n"))
    } else {
        None
    }
}

/// Helper to recursively copy directories for plugin backup/restore
fn copy_dir_all(src: &std::path::Path, dst: &std::path::Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    if let Ok(entries) = std::fs::read_dir(src) {
        for entry in entries.flatten() {
            let ty = entry.file_type()?;
            if ty.is_dir() {
                copy_dir_all(&entry.path(), &dst.join(entry.file_name()))?;
            } else {
                std::fs::copy(entry.path(), dst.join(entry.file_name()))?;
            }
        }
    }
    Ok(())
}

/// Backup plugin loaders & AsaApi directory before SteamCMD validation
fn backup_plugins(install_path: &std::path::Path) -> Option<std::path::PathBuf> {
    let win64_dir = install_path
        .join("ShooterGame")
        .join("Binaries")
        .join("Win64");
    if !win64_dir.exists() {
        return None;
    }

    let backup_dir = install_path.join("steamapps").join("api_backup");
    let _ = std::fs::create_dir_all(&backup_dir);

    let proxy_dlls = [
        "version.dll",
        "version.dll.disabled",
        "winhttp.dll",
        "dxgi.dll",
        "psapi.dll",
    ];
    for dll in &proxy_dlls {
        let src = win64_dir.join(dll);
        if src.exists() {
            let _ = std::fs::copy(&src, backup_dir.join(dll));
        }
    }

    let asa_api_src = win64_dir.join("AsaApi");
    if asa_api_src.exists() {
        let _ = copy_dir_all(&asa_api_src, &backup_dir.join("AsaApi"));
    }

    Some(backup_dir)
}

/// Restore plugin loaders & AsaApi directory after SteamCMD completes.
/// Proxy DLLs are intentionally restored with .disabled extension to quarantine them until verified,
/// preventing updated server binaries from immediately crashing on startup due to stale memory offsets.
fn restore_plugins(install_path: &std::path::Path, backup_dir: Option<std::path::PathBuf>) {
    let Some(backup_dir) = backup_dir else { return };
    if !backup_dir.exists() {
        return;
    }

    let win64_dir = install_path
        .join("ShooterGame")
        .join("Binaries")
        .join("Win64");
    let _ = std::fs::create_dir_all(&win64_dir);

    let proxy_dlls = [
        "version.dll",
        "winhttp.dll",
        "dxgi.dll",
        "psapi.dll",
    ];
    for dll in &proxy_dlls {
        let backup_active = backup_dir.join(dll);
        let backup_disabled = backup_dir.join(format!("{}.disabled", dll));
        let target_disabled = win64_dir.join(format!("{}.disabled", dll));
        let target_active = win64_dir.join(dll);

        // If an active proxy DLL existed before update, remove active version from Win64 and save as .disabled
        if target_active.exists() {
            let _ = std::fs::remove_file(&target_active);
        }

        if backup_active.exists() {
            let _ = std::fs::copy(&backup_active, &target_disabled);
            println!("  🛡️ [AUTO-QUARANTINE] Stored proxy DLL {:?} as {:?} to prevent startup crash after game update.", dll, target_disabled.file_name().unwrap_or_default());
        } else if backup_disabled.exists() && !target_disabled.exists() {
            let _ = std::fs::copy(&backup_disabled, &target_disabled);
        }
    }

    let asa_api_backup = backup_dir.join("AsaApi");
    let asa_api_target = win64_dir.join("AsaApi");
    if asa_api_backup.exists() && !asa_api_target.exists() {
        let _ = copy_dir_all(&asa_api_backup, &asa_api_target);
    }

    let _ = std::fs::remove_dir_all(&backup_dir);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_sanitize_force_install_dir_strips_verbatim_and_normalizes_slashes() {
        assert_eq!(
            sanitize_force_install_dir(Path::new(r"\\?\E:\Steam\ASA\Servers\server1\")),
            "E:/Steam/ASA/Servers/server1"
        );
        assert_eq!(
            sanitize_force_install_dir(Path::new(r"\\?\UNC\server\share\ark\\")),
            r"\\server\share\ark".replace('\\', "/")
        );
        assert_eq!(
            sanitize_force_install_dir(Path::new(r"E:\")),
            "E:/"
        );
    }

    #[test]
    fn test_stream_chunk_splitter_handles_cr_lf_and_partial_chunks() {
        let mut splitter = StreamChunkSplitter::default();
        let mut out = Vec::new();
        out.extend(splitter.push(b"Logging in\rUpdate state (0x61) downloading, pro"));
        out.extend(splitter.push(b"gress: 42.50 (100 / 235)\r\nSuccess! App '2430930'"));
        if let Some(tail) = splitter.finish() {
            out.push(tail);
        }
        assert_eq!(
            out,
            vec![
                "Logging in",
                "Update state (0x61) downloading, progress: 42.50 (100 / 235)",
                "Success! App '2430930'",
            ]
        );
    }

    #[test]
    fn test_extract_remote_build_id_from_json_supports_both_schemas() {
        let depots_shape = serde_json::json!({
            "data": {
                "2430930": {
                    "depots": {
                        "branches": {
                            "public": { "buildid": "16543210" }
                        }
                    }
                }
            }
        });
        assert_eq!(
            extract_remote_build_id_from_json(&depots_shape, "2430930").as_deref(),
            Some("16543210")
        );

        let flat_branches_shape = serde_json::json!({
            "data": {
                "376030": {
                    "branches": {
                        "public": { "buildid": 9876543 }
                    }
                }
            }
        });
        assert_eq!(
            extract_remote_build_id_from_json(&flat_branches_shape, "376030").as_deref(),
            Some("9876543")
        );
    }

    #[test]
    fn test_strip_beta_lines_from_acf_handles_mixed_case_betakey() {
        let acf = "\"AppState\"\n{\n  \"UserConfig\"\n  {\n    \"BetaKey\" \"preaquatica\"\n    \"BetaName\" \"legacy\"\n    \"language\" \"english\"\n  }\n}";
        let stripped = strip_beta_lines_from_acf(acf).expect("should remove BetaKey/BetaName");
        assert!(!stripped.contains("BetaKey"));
        assert!(!stripped.contains("BetaName"));
        assert!(stripped.contains("\"language\" \"english\""));
        assert!(strip_beta_lines_from_acf("\"AppState\"\n{\n}").is_none());
    }

    #[test]
    fn test_parse_steamcmd_progress_pct() {
        let line = " Update state (0x61) downloading, progress: 67.89 (12345 / 18184)";
        assert_eq!(parse_steamcmd_progress_pct(line), Some(67.89));
        assert_eq!(parse_steamcmd_progress_pct("Logging in user 'anonymous'"), None);
    }
}
