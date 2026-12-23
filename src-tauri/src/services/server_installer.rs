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

mod job;
pub(crate) use job::{
    cancel_install_job_and_wait, cancel_request, check_new_profile, profile_root, register_profile,
    run_install_job,
};

/// Progress event payload for frontend
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallProgress {
    #[serde(flatten)]
    stamp: Option<job::Stamp>,
    pub install_path: String,
    pub stage: String,
    pub progress: Option<f32>,
    pub message: String,
    pub is_complete: bool,
    pub is_error: bool,
}

/// Console output event for realtime log display
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsoleOutput {
    #[serde(flatten)]
    stamp: Option<job::Stamp>,
    pub stream: Option<&'static str>,
    pub install_path: String,
    pub line: String,
    pub line_type: String, // "info", "progress", "warning", "error", "success"
    pub timestamp: String,
}

pub static ACTIVE_SERVER_UPDATES: LazyLock<Mutex<HashSet<i64>>> =
    LazyLock::new(|| Mutex::new(HashSet::new()));

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum InstallMode { Fresh, Update, Repair, ForceReinstall }

impl InstallMode {
    fn validate(self, partial_install: bool) -> bool {
        self != Self::Fresh || partial_install
    }
}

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

/// Lifecycle steps have no measured percentage.
pub(crate) fn emit_install_step(
    app_handle: &AppHandle,
    install_path: &str,
    stage: &str,
    _progress: f32,
    message: &str,
    console_line_type: Option<&str>,
) {
    let installer = ServerInstaller::new(app_handle.clone(), install_path.to_string());
    installer.emit_progress(stage, None, message);
    if let Some(kind) = console_line_type {
        installer.emit_console(message, kind);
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

    fn emit_progress(&self, stage: &str, progress: Option<f32>, message: &str) {
        let res = self.app_handle.emit(
            "install-progress",
            InstallProgress {
                stamp: job::stamp(),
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
        self.emit_line(line, line_type, None);
    }

    fn emit_line(&self, line: &str, line_type: &str, stream: Option<&'static str>) {
        let timestamp = chrono::Local::now().format("%H:%M:%S").to_string();
        let res = self.app_handle.emit(
            "install-console",
            ConsoleOutput {
                stamp: job::stamp(),
                stream,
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

    /// Install ARK server via SteamCMD (ASA or ASE)
    pub async fn install_server(
        &self,
        install_path: &PathBuf,
        server_type: &str,
        branch: Option<String>,
    ) -> Result<bool, String> {
        self.install(install_path, server_type, branch, InstallMode::Fresh).await
    }

    pub async fn install_server_ext(&self, path: &PathBuf, kind: &str, branch: Option<String>, force: bool) -> Result<bool, String> {
        self.install(path, kind, branch, if force { InstallMode::Update } else { InstallMode::Fresh }).await
    }

    pub async fn repair_server(&self, path: &PathBuf, kind: &str) -> Result<bool, String> {
        self.install(path, kind, None, InstallMode::Repair).await
    }

    pub async fn force_reinstall_server(&self, path: &PathBuf, kind: &str) -> Result<bool, String> {
        self.force_reinstall_branch(path, kind, None).await
    }

    pub async fn force_reinstall_branch(&self, path: &PathBuf, kind: &str, branch: Option<String>) -> Result<bool, String> {
        self.install(path, kind, branch, InstallMode::ForceReinstall).await
    }

    async fn install(
        &self,
        raw_install_path: &Path,
        server_type: &str,
        branch: Option<String>,
        mode: InstallMode,
    ) -> Result<bool, String> {
        let mut cancel = job::cancel_receiver()?;
        if let Some(req) = *cancel.borrow() {
            return Err(format_cancel_without_locks(req, mode));
        }
        self.emit_progress("preparing", None, "Preparing installation paths...");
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

        let install_path = profile_root(&raw_install_path.to_string_lossy())?;
        if profile_root(&self.install_path)? != install_path {
            return Err("Installation target does not match the selected profile.".into());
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
                err_msg
            })?;
        }

        // Validate Write Permissions on Target Path
        let test_perm_file = install_path.join(format!(".sm-write-{:032x}", rand::random::<u128>()));
        match std::fs::File::create_new(&test_perm_file) {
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
                return Err(err_msg.to_string());
            }
        }

        let app_id = match server_type {
            "ASE" => "376030",
            "ASA" => "2430930",
            _ => return Err("Unknown ARK server type".into()),
        };
        // A build ID is a version hint for the scheduler, never a content check.
        self.emit_progress("preparing", None, "Finding SteamCMD...");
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
                )?
            } else {
                app_dir.join("steamcmd")
            }
        };
        self.emit_progress("queued", None, "Waiting for the SteamCMD and server directories...");
        let roots = [&steamcmd_dir as &Path, &install_path as &Path];
        let _guard = tokio::select! {
            guards = crate::services::steamcmd::lock_resources(&roots) => guards,
            req = job::wait_for_cancel(&mut cancel) => {
                // Do not delete folders or metadata while another queued job still holds the lock.
                return Err(format_cancel_without_locks(req, mode));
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
            if let Err(e) = provisioner.install_locked().await {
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

        // Disk space audit on BOTH target drive and SteamCMD staging drive
        let install_drive_space =
            crate::services::steamcmd::get_available_disk_space(&install_path);
        let steamcmd_drive_space =
            crate::services::steamcmd::get_available_disk_space(&steamcmd_dir);

        check_disk_space(install_drive_space, steamcmd_drive_space)?;
        let validate = mode.validate(install_path.join("ShooterGame").exists()
            || install_path.join(format!("steamapps/appmanifest_{app_id}.acf")).exists());
        self.ensure_steamcmd_bootstrapped(&steamcmd_exe, &steamcmd_dir, &install_path, app_id, &mut cancel)
            .await
            .map_err(|err| match *cancel.borrow() {
                Some(req) => cleanup_after_cancel(req, mode, &steamcmd_dir, &install_path).unwrap_or_else(|e| e),
                None => err,
            })?;

        // Strip Windows verbatim prefix (`\\?\`), normalize to forward slashes, and trim trailing slashes
        // so SteamCMD handles +force_install_dir reliably on all paths.
        let force_install_dir_val = sanitize_force_install_dir(&install_path);

        let exe_display_name = steamcmd_exe.file_name().unwrap_or_default().to_string_lossy();
        let cmd_preview = format!(
            "{} +force_install_dir \"{}\" +login anonymous +app_update {}{} +quit",
            exe_display_name,
            force_install_dir_val,
            app_id,
            if validate { " validate" } else { "" }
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
                // On ASE (376030), explicitly pass `-beta public` when reverting from a beta branch
                // so SteamCMD resets its depot branch cleanly back to the live public build.
                if server_type == "ASE" {
                    steamcmd_args.push("-beta".to_string());
                    steamcmd_args.push("public".to_string());
                }
            }
        } else {
            if server_type == "ASE" {
                steamcmd_args.push("-beta".to_string());
                steamcmd_args.push("public".to_string());
            }
        }

        if validate {
            steamcmd_args.push("validate".to_string());
        }
        steamcmd_args.push("+quit".to_string());

        let mut protected = ProtectedPlugins::capture(&install_path)?;
        let mut manifest = ManifestGuard::prepare(&install_path, app_id, mode)?;
        let outcome = self.run_attempts(&steamcmd_exe, &steamcmd_dir, &install_path, app_id,
            &steamcmd_args, &mut cancel).await;
        let plugin_result = protected.restore(outcome.is_ok());
        let manifest_result = manifest.finish(outcome.is_ok());
        plugin_result?;
        manifest_result?;
        if let Some(req) = *cancel.borrow() {
            return Err(cleanup_after_cancel(req, mode, &steamcmd_dir, &install_path).unwrap_or_else(|e| e));
        }
        outcome.map(|_| true)
    }

    async fn run_attempts(&self, exe: &Path, dir: &Path, target: &Path, app_id: &str,
        args: &[String], cancel: &mut tokio::sync::watch::Receiver<Option<job::CancelRequest>>) -> Result<(), String> {
        let mut retry_bootstrap = false;
        let mut failures = Vec::new();
        for attempt in 1..=3 {
            if attempt > 1 {
                self.emit_progress("retrying", None, &format!("Resuming partial download (attempt {attempt}/3)..."));
                tokio::select! {
                    _ = job::wait_for_cancel(cancel) => return Err("Installation cancelled.".into()),
                    _ = tokio::time::sleep(Duration::from_secs(3)) => {}
                }
                if retry_bootstrap {
                    self.ensure_steamcmd_bootstrapped(exe, dir, target, app_id, cancel).await?;
                }
            }
            let mut flags = SteamCmdLineFlags::default();
            self.emit_progress("connecting", None, &format!("Starting SteamCMD (attempt {attempt}/3)..."));
            let result = self.spawn_and_monitor_steamcmd(exe, dir, target, app_id, args,
                Duration::from_secs(360), true, &mut flags, cancel).await;
            if result.cancelled || cancel.borrow().is_some() {
                return Err("Installation cancelled.".into());
            }
            retry_bootstrap = !flags.saw_any_output;
            let reason = if let Some(err) = result.spawn_error.or(result.wait_error) {
                err
            } else if result.stalled {
                "SteamCMD stalled without download or staging progress for six minutes.".into()
            } else if result.status.as_ref().is_some_and(|s| s.success()) && flags.succeeded() {
                self.emit_progress("checking", None, "Checking installed server files...");
                verify_server_files(target, app_id)?;
                return Ok(());
            } else {
                build_steamcmd_failure_summary(app_id, result.status.and_then(|s| s.code()), &flags)
            };
            self.emit_console(&reason, "warning");
            failures.push(format!("Attempt {attempt}: {reason}"));
            if flags.had_disk_full { break; }
        }
        Err(format!("SteamCMD failed. Partial downloads retained. Check available space, file locks and connectivity, then retry.\n{}", failures.join("\n")))
    }

    pub async fn update_server(&self, install_path: &PathBuf, server_type: &str) -> Result<bool, String> {
        self.install(install_path, server_type, None, InstallMode::Update).await
    }

    /// Runs `steamcmd +quit` once if the target SteamCMD directory has not completed first-run self-update.
    async fn ensure_steamcmd_bootstrapped(
        &self,
        steamcmd_exe: &Path,
        steamcmd_dir: &Path,
        install_path: &Path,
        app_id: &str,
        cancel: &mut tokio::sync::watch::Receiver<Option<job::CancelRequest>>,
    ) -> Result<(), String> {
        if crate::services::steamcmd::SteamCmdService::is_dir_bootstrapped(steamcmd_dir) {
            return Ok(());
        }

        self.emit_progress(
            "bootstrapping",
            None,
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
                false,
                &mut flags,
                cancel,
            )
            .await;

        if let Some(spawn_err) = outcome.spawn_error {
            return Err(format!("SteamCMD bootstrap failed to start: {}", spawn_err));
        }
        if outcome.cancelled { return Err("Installation cancelled.".into()); }
        if outcome.stalled || !outcome.status.is_some_and(|s| s.success()) {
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
        stall_timeout: Duration,
        emit_stage_progress: bool,
        flags: &mut SteamCmdLineFlags,
        cancel: &mut tokio::sync::watch::Receiver<Option<job::CancelRequest>>,
    ) -> SteamCmdRunOutcome {
        if cancel.borrow().is_some() {
            return SteamCmdRunOutcome { cancelled: true, ..Default::default() };
        }
        let mut cmd = build_steamcmd_command(steamcmd_exe);

        let mut child = match cmd
            .current_dir(steamcmd_dir)
            .args(args)
            .kill_on_drop(true)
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

        if emit_stage_progress {
            self.emit_progress(
                "connecting",
                None,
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

        let mut cancelled = false;
        let mut stalled = false;
        let mut wait_result: Option<std::io::Result<std::process::ExitStatus>> = None;
        let started = tokio::time::Instant::now();
        let mut watchdog = Watchdog::default();
        let mut prev_snapshot = None;

        {
            let wait_fut = child.wait();
            tokio::pin!(wait_fut);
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
                                if flags.classify_and_record(self, app_id, &line, is_stderr, emit_stage_progress) {
                                    watchdog.activity(started.elapsed());
                                }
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
                        // Never accept a success if trailing output could not be read.
                        wait_result = Some(Err(std::io::Error::new(std::io::ErrorKind::TimedOut, "SteamCMD output did not close")));
                        break;
                    }
                    _ = job::wait_for_cancel(cancel), if !exited => {
                        cancelled = true;
                        break;
                    }
                    _ = heartbeat.tick(), if !exited => {
                        if emit_stage_progress && watchdog.idle(started.elapsed()) >= Duration::from_secs(8) {
                            let target = install_path.to_path_buf();
                            let staging = steamcmd_dir.to_path_buf();
                            let aid = app_id.to_owned();
                            let probe = tokio::task::spawn_blocking(move || inspect_steamcmd_activity(&staging, &target, &aid));
                            if let Ok(Ok(snap)) = tokio::time::timeout(Duration::from_secs(2), probe).await {
                                if prev_snapshot.as_ref().is_some_and(|old| *old != snap) {
                                    watchdog.activity(started.elapsed());
                                }
                                prev_snapshot = Some(snap);
                            }
                        }
                        let elapsed = started.elapsed();
                        if (!emit_stage_progress && elapsed >= stall_timeout) || watchdog.idle(elapsed) >= stall_timeout {
                            stalled = true;
                            break;
                        }
                    }
                }
            }
        }

        if cancelled || stalled {
            terminate_steamcmd_process(child_pid, &mut child).await;
        }
        if let Some(h) = stdout_handle {
            h.abort();
        }
        if let Some(h) = stderr_handle {
            h.abort();
        }

        let (status, wait_error) = match wait_result {
            Some(Ok(st)) => (Some(st), None),
            Some(Err(e)) => (None, Some(e.to_string())),
            None => (None, None),
        };

        SteamCmdRunOutcome {
            status,
            cancelled,
            stalled,
            spawn_error: None,
            wait_error,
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
    if child.try_wait().ok().flatten().is_some() || child.id() != pid_opt {
        return;
    }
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
    cancelled: bool,
    stalled: bool,
    spawn_error: Option<String>,
    wait_error: Option<String>,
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
    last_progress: Option<(&'static str, f32, Option<u64>)>,
    saw_any_output: bool,
    confirmed: bool,
}

impl SteamCmdLineFlags {
    fn succeeded(&self) -> bool {
        self.confirmed && self.last_steam_error_line.is_empty()
            && !self.had_state_0x6 && !self.had_state_0x406 && !self.had_state_0x202
            && !self.had_disk_write_failure && !self.had_disk_full
            && !self.had_appinfo_failure && !self.had_missing_config
    }

    fn parse(&mut self, app_id: &str, line: &str) -> Option<(&'static str, f32)> {
        let lower = line.to_ascii_lowercase();
        self.saw_any_output |= !line.trim().is_empty();
        for token in lower.split(|c: char| !c.is_ascii_alphanumeric() && c != '_') {
            match token {
                "0x6" => self.had_state_0x6 = true,
                "0x406" => self.had_state_0x406 = true,
                "0x202" => self.had_state_0x202 = true,
                _ => {}
            }
        }
        self.had_disk_write_failure |= lower.contains("disk write failure") || lower.contains("disk write error");
        self.had_disk_full |= lower.contains("disk full") || lower.contains("not enough disk space") || lower.contains("no space left");
        self.had_appinfo_failure |= lower.contains("failed to request appinfo");
        self.had_missing_config |= lower.contains("missing configuration") || lower.contains("no subscription");
        if lower.contains("error!") || (lower.contains("failed to") && lower.contains(app_id)) {
            self.last_steam_error_line = line.to_string();
        }
        self.confirmed |= lower.contains(&format!("success! app '{app_id}'"))
            && (lower.contains("fully installed") || lower.contains("already up to date"));
        if !lower.contains("update state") {
            return None;
        }
        let stage = if lower.contains("verifying") || lower.contains("validating") { "verifying" }
            else if lower.contains("preallocating") { "preallocating" }
            else if lower.contains("committing") { "committing" }
            else if lower.contains("staging") { "staging" }
            else { "downloading" };
        let value = parse_steamcmd_progress_pct(&lower)?;
        let bytes = lower.rsplit_once('(').and_then(|(_, rest)| rest.split_once('/'))
            .and_then(|(n, _)| n.trim().parse::<u64>().ok());
        if self.last_progress == Some((stage, value, bytes)) { return None; }
        self.last_progress = Some((stage, value, bytes));
        Some((stage, value))
    }

    fn classify_and_record(&mut self, installer: &ServerInstaller, app_id: &str,
        line: &str, is_stderr: bool, emit_stage_progress: bool) -> bool {
        let progress = self.parse(app_id, line);
        let lower = line.to_ascii_lowercase();
        let kind = if lower.contains("error") || lower.contains("failed") { "error" }
            else if lower.contains("warning") || is_stderr { "warning" }
            else if progress.is_some() { "progress" } else { "info" };
        let stream = if is_stderr { "stderr" } else { "stdout" };
        installer.emit_line(line, kind, Some(stream));
        if let Some((stage, value)) = progress {
            if emit_stage_progress {
                installer.emit_progress(stage, Some(value), &format!("SteamCMD {stage}"));
            }
            return true;
        }
        false
    }
}

pub(crate) fn parse_steamcmd_progress_pct(line: &str) -> Option<f32> {
    let lower = line.to_ascii_lowercase();
    let pct = lower.split_once("progress:")?.1.split_whitespace().next()?
        .trim_end_matches('%').parse::<f32>().ok()?;
    (0.0..=100.0).contains(&pct).then_some(pct)
}

#[derive(Default)]
struct Watchdog { last_activity: Duration }
impl Watchdog {
    fn activity(&mut self, now: Duration) { self.last_activity = now; }
    fn idle(&self, now: Duration) -> Duration { now.saturating_sub(self.last_activity) }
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
            "App '{}' failed with State 0x6 (retry with existing download data).",
            app_id
        )
    } else if flags.had_state_0x406 {
        format!(
            "App '{}' failed with State 0x406 (retry with existing download data).",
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
            Some(0) => format!("SteamCMD did not confirm installation of app {app_id}."),
            Some(8) => "SteamCMD Error (8): Download interrupted or connection dropped.".to_string(),
            Some(7) => "SteamCMD Error (7): Command failure. Steam servers busy or invalid format.".to_string(),
            Some(c) => format!("SteamCMD exited with code: {}", c),
            None => "SteamCMD process terminated without exit code.".to_string(),
        }
    }
}

#[derive(Default, PartialEq)]
struct ActivitySnapshot {
    observed_bytes: u64,
    downloading_bytes: u64,
    latest_mtime_nanos: u128,
}

fn inspect_steamcmd_activity(
    steamcmd_dir: &Path,
    install_path: &Path,
    app_id: &str,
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

    for root in [steamcmd_dir, install_path] {
        for area in ["downloading", "temp"] {
            scan_bounded(&root.join("steamapps").join(area).join(app_id), 512, true);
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
        // Version polling must never mutate an interrupted or active download.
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


/// Strips case-insensitive `"BetaKey"` / `"BetaName"` entries from an ACF manifest when present.
#[cfg(test)]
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

mod protection;
use protection::{check_disk_space, verify_server_files, ManifestGuard, ProtectedPlugins};

fn format_cancel_without_locks(req: job::CancelRequest, mode: InstallMode) -> String {
    let mut notes = vec!["cancelled before SteamCMD started"];
    if req.delete_files && mode == InstallMode::Fresh {
        notes.push("no server files were downloaded");
    } else if req.delete_files {
        notes.push("existing server folder kept");
    }
    if req.clear_cache {
        notes.push("cache unchanged");
    }
    format!("Installation cancelled ({}).", notes.join(", "))
}

fn has_protected_user_content(install_path: &Path) -> bool {
    job::PROTECTED_USER_PATHS
        .iter()
        .any(|sub| install_path.join(sub).try_exists().unwrap_or(true))
}

fn cleanup_after_cancel(
    req: job::CancelRequest,
    mode: InstallMode,
    steamcmd_dir: &Path,
    install_path: &Path,
) -> Result<String, String> {
    let mut notes = Vec::new();
    let mut errors = Vec::new();

    if req.clear_cache {
        match crate::services::steamcmd::clear_metadata(steamcmd_dir) {
            Ok(()) => notes.push("SteamCMD metadata cache cleared"),
            Err(e) => errors.push(format!("Failed to clear SteamCMD cache: {e}")),
        }
    }

    if req.delete_files {
        if mode != InstallMode::Fresh {
            errors.push("Refused to delete server folder during update/repair".to_string());
        } else if has_protected_user_content(install_path) {
            errors.push(
                "Refused to delete server folder because existing saves, mods, or plugins were found"
                    .to_string(),
            );
        } else if install_path.exists() {
            match std::fs::remove_dir_all(install_path) {
                Ok(()) => notes.push("partial server folder deleted"),
                Err(e) => errors.push(format!("Failed to delete server folder: {e}")),
            }
        } else {
            notes.push("no server folder created yet");
        }
    } else {
        notes.push("partial downloads retained");
    }

    if !errors.is_empty() {
        return Err(format!(
            "Installation cancelled ({}). Cleanup warnings: {}",
            notes.join(", "),
            errors.join("; ")
        ));
    }
    Ok(format!("Installation cancelled ({}).", notes.join(", ")))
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
    fn cleanup_after_cancel_protects_existing_saves_and_unrelated_steam_files() {
        let root = std::env::temp_dir().join(format!("asm-cancel-{}", rand::random::<u64>()));
        let steamcmd = root.join("steamcmd");
        let fresh = root.join("fresh");
        let saved = root.join("with_saves");
        std::fs::create_dir_all(steamcmd.join("appcache")).unwrap();
        std::fs::create_dir_all(steamcmd.join("steamapps")).unwrap();
        std::fs::write(steamcmd.join("appcache/appinfo.vdf"), "meta").unwrap();
        std::fs::write(steamcmd.join("steamapps/appmanifest_999.acf"), "other-app").unwrap();
        std::fs::create_dir_all(fresh.join("steamapps")).unwrap();
        std::fs::write(fresh.join("steamapps/temp.bin"), "partial").unwrap();
        std::fs::create_dir_all(saved.join("ShooterGame/Saved")).unwrap();

        // Fresh install + clear_cache + delete_files succeeds safely.
        let msg = cleanup_after_cancel(
            job::CancelRequest { delete_files: true, clear_cache: true },
            InstallMode::Fresh,
            &steamcmd,
            &fresh,
        )
        .unwrap();
        assert!(msg.contains("metadata cache cleared"));
        assert!(msg.contains("partial server folder deleted"));
        assert!(!fresh.exists());
        assert!(!steamcmd.join("appcache/appinfo.vdf").exists());
        assert_eq!(
            std::fs::read_to_string(steamcmd.join("steamapps/appmanifest_999.acf")).unwrap(),
            "other-app"
        );

        // Protected user content refuses deletion even on Fresh.
        let err = cleanup_after_cancel(
            job::CancelRequest { delete_files: true, clear_cache: false },
            InstallMode::Fresh,
            &steamcmd,
            &saved,
        )
        .unwrap_err();
        assert!(err.contains("existing saves"));
        assert!(saved.exists());

        // Update mode refuses deletion even without Saved/.
        std::fs::create_dir_all(&fresh).unwrap();
        let err = cleanup_after_cancel(
            job::CancelRequest { delete_files: true, clear_cache: false },
            InstallMode::Update,
            &steamcmd,
            &fresh,
        )
        .unwrap_err();
        assert!(err.contains("update/repair"));
        assert!(fresh.exists());

        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn test_parse_steamcmd_progress_pct() {
        let line = " Update state (0x61) downloading, progress: 67.89 (12345 / 18184)";
        assert_eq!(parse_steamcmd_progress_pct(line), Some(67.89));
        assert_eq!(parse_steamcmd_progress_pct("Logging in user 'anonymous'"), None);
    }
}
