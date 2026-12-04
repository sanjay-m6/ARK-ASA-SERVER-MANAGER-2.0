use anyhow::{Context, Result};
use std::collections::HashSet;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use tauri::AppHandle;
use tauri::Manager;

/// Tracks SteamCMD child PIDs actively spawned by ServerInstaller so cancellations/timeouts
/// can terminate managed process trees without affecting external command-line SteamCMD runs.
pub(crate) static ACTIVE_STEAMCMD_PIDS: LazyLock<Mutex<HashSet<u32>>> =
    LazyLock::new(|| Mutex::new(HashSet::new()));

pub(crate) fn register_active_steamcmd_pid(pid: u32) {
    if let Ok(mut set) = ACTIVE_STEAMCMD_PIDS.lock() {
        set.insert(pid);
    }
}

pub(crate) fn unregister_active_steamcmd_pid(pid: u32) {
    if let Ok(mut set) = ACTIVE_STEAMCMD_PIDS.lock() {
        set.remove(&pid);
    }
}

fn normalize_cmp_path(path: &Path) -> String {
    let raw = path.to_string_lossy();
    let stripped = raw.strip_prefix(r"\\?\").unwrap_or(&raw);
    let forward = stripped.replace('\\', "/");
    let trimmed = forward.trim_end_matches('/');
    if cfg!(target_os = "windows") {
        trimmed.to_lowercase()
    } else {
        trimmed.to_string()
    }
}

pub(crate) fn exe_belongs_to_steamcmd_dir(exe_path: &Path, target_dir: &Path) -> bool {
    let exe_norm = normalize_cmp_path(exe_path);
    let dir_norm = normalize_cmp_path(target_dir);
    if dir_norm.is_empty() {
        return false;
    }
    exe_norm == dir_norm || exe_norm.starts_with(&format!("{}/", dir_norm))
}

/// Kill only SteamCMD processes owned by this manager (tracked PIDs or running inside `target_dir`).
fn kill_scoped_steamcmd_processes(target_dir: &Path) {
    let tracked_pids: HashSet<u32> = ACTIVE_STEAMCMD_PIDS
        .lock()
        .map(|s| s.clone())
        .unwrap_or_default();

    let mut sys = sysinfo::System::new();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);

    let mut matching_pids: Vec<u32> = Vec::new();
    for (pid, proc_info) in sys.processes() {
        let pid_u32 = pid.as_u32();
        let name = proc_info.name().to_string_lossy().to_lowercase();
        let is_steamcmd_proc = name.starts_with("steamcmd") || tracked_pids.contains(&pid_u32);
        if !is_steamcmd_proc {
            continue;
        }
        let in_managed_dir = proc_info
            .exe()
            .map(|exe| exe_belongs_to_steamcmd_dir(exe, target_dir))
            .unwrap_or(false);
        if tracked_pids.contains(&pid_u32) || in_managed_dir {
            matching_pids.push(pid_u32);
        }
    }

    if matching_pids.is_empty() {
        return;
    }

    println!(
        "Killing {} managed/orphaned steamcmd process(es) scoped to {:?}...",
        matching_pids.len(),
        target_dir
    );
    for pid_u32 in matching_pids {
        #[cfg(target_os = "windows")]
        let killed = crate::platform::windows::WindowsPlatform::kill_process_tree(pid_u32).is_ok();
        #[cfg(not(target_os = "windows"))]
        let killed = false;

        if !killed {
            if let Some(p) = sys.process(sysinfo::Pid::from_u32(pid_u32)) {
                p.kill();
            }
        }
        unregister_active_steamcmd_pid(pid_u32);
    }
}

pub struct SteamCmdService {
    app_handle: AppHandle,
    custom_dir: Option<PathBuf>,
}

impl SteamCmdService {
    pub fn new(app_handle: AppHandle) -> Self {
        Self { app_handle, custom_dir: None }
    }

    /// Create a SteamCmdService with a custom directory override.
    /// When set, all operations use this path instead of the default app_data_dir/steamcmd.
    pub fn with_custom_dir(app_handle: AppHandle, custom_dir: PathBuf) -> Self {
        Self { app_handle, custom_dir: Some(custom_dir) }
    }

    pub fn get_steamcmd_dir(&self) -> Result<PathBuf> {
        if let Some(ref custom) = self.custom_dir {
            return Ok(custom.clone());
        }
        let app_dir = self.app_handle.path().app_data_dir()?;
        Ok(app_dir.join("steamcmd"))
    }

    pub fn get_steamcmd_exe(&self) -> Result<PathBuf> {
        let dir = self.get_steamcmd_dir()?;
        if cfg!(target_os = "windows") {
            Ok(dir.join("steamcmd.exe"))
        } else {
            if dir.join("steamcmd.sh").exists() {
                Ok(dir.join("steamcmd.sh"))
            } else if dir.join("steamcmd").exists() {
                Ok(dir.join("steamcmd"))
            } else if dir.join("steamcmd.exe").exists() {
                Ok(dir.join("steamcmd.exe"))
            } else {
                Ok(dir.join(crate::platform::Platform::steamcmd_executable_name()))
            }
        }
    }

    pub fn check_installation(&self) -> bool {
        match self.get_steamcmd_exe() {
            Ok(path) => path.exists(),
            Err(_) => false,
        }
    }

    pub async fn install(&self) -> Result<()> {
        let install_dir = self.get_steamcmd_dir()?;
        if !install_dir.exists() {
            std::fs::create_dir_all(&install_dir)?;
        }

        let is_windows = cfg!(target_os = "windows");
        let download_url = if is_windows {
            "https://steamcdn-a.akamaihd.net/client/installer/steamcmd.zip"
        } else {
            "https://steamcdn-a.akamaihd.net/client/installer/steamcmd_linux.tar.gz"
        };

        println!("Downloading SteamCMD from {}...", download_url);
        let response = reqwest::get(download_url)
            .await
            .context("Failed to download SteamCMD")?;

        let bytes = response.bytes().await.context("Failed to get bytes from response")?;
        
        println!("Extracting SteamCMD...");
        let target_dir = install_dir.clone();
        tokio::task::spawn_blocking(move || -> Result<()> {
            if is_windows {
                let mut archive = zip::ZipArchive::new(Cursor::new(bytes))?;
                archive.extract(&target_dir)?;
            } else {
                use flate2::read::GzDecoder;
                use tar::Archive;
                let tar = GzDecoder::new(Cursor::new(bytes));
                let mut archive = Archive::new(tar);
                archive.unpack(&target_dir)?;
            }
            Ok(())
        }).await??;

        let exe_path = self.get_steamcmd_exe()?;
        let _ = crate::platform::Platform::ensure_executable_permissions(&exe_path);

        #[cfg(target_family = "unix")]
        {
            let linux32_dir = install_dir.join("linux32");
            if linux32_dir.exists() {
                if let Ok(entries) = std::fs::read_dir(&linux32_dir) {
                    for entry in entries.flatten() {
                        let p = entry.path();
                        if p.is_file() {
                            let _ = crate::platform::Platform::ensure_executable_permissions(&p);
                        }
                    }
                }
            }
        }

        println!("SteamCMD installed successfully at {:?}", install_dir);
        Ok(())
    }

    /// Re-download and re-extract SteamCMD to repair a broken installation
    pub async fn repair(&self) -> Result<()> {
        let install_dir = self.get_steamcmd_dir()?;

        // Remove existing steamcmd files but keep steamapps (server data)
        let exe_path = self.get_steamcmd_exe()?;
        if exe_path.exists() {
            let _ = std::fs::remove_file(&exe_path);
        }
        // Remove appcache
        let appcache = install_dir.join("appcache");
        if appcache.exists() {
            let _ = std::fs::remove_dir_all(&appcache);
        }
        // Remove package folder
        let package_dir = install_dir.join("package");
        if package_dir.exists() {
            let _ = std::fs::remove_dir_all(&package_dir);
        }
        // Remove linux32 folder on Unix
        let linux32_dir = install_dir.join("linux32");
        if linux32_dir.exists() {
            let _ = std::fs::remove_dir_all(&linux32_dir);
        }

        println!("Repairing SteamCMD - re-downloading...");
        self.install().await
    }

    /// Returns true when SteamCMD has completed its first-run self-update extraction
    /// (so `+app_update` can run directly without an extra `+quit` bootstrap).
    pub fn is_dir_bootstrapped(dir: &Path) -> bool {
        let package_ok = dir.join("package").is_dir();
        if !package_ok {
            return false;
        }
        #[cfg(target_os = "windows")]
        {
            dir.join("steamcmd.exe").exists()
                && (dir.join("public").is_dir()
                    || dir.join("steamclient.dll").exists()
                    || dir.join("steam.dll").exists()
                    || dir.join("crashhandler.dll").exists())
        }
        #[cfg(not(target_os = "windows"))]
        {
            dir.join("linux32").join("steamcmd").exists()
                || dir.join("steamcmd").exists()
        }
    }

    /// Terminate only managed or directory-scoped steamcmd processes (never unrelated CLI runs).
    pub fn kill_existing_processes(&self) -> Result<()> {
        let target_dir = self.get_steamcmd_dir()?;
        kill_scoped_steamcmd_processes(&target_dir);
        std::thread::sleep(std::time::Duration::from_millis(300));
        Ok(())
    }

    /// Async variant of `kill_existing_processes` that avoids blocking the Tokio runtime.
    pub async fn kill_existing_processes_async(&self) -> Result<()> {
        let target_dir = self.get_steamcmd_dir()?;
        let _ = tokio::task::spawn_blocking(move || {
            kill_scoped_steamcmd_processes(&target_dir);
        })
        .await;
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        Ok(())
    }

    /// Clear SteamCMD downloading & temp folders (without wiping appcache)
    pub fn clear_downloading_cache(&self) -> Result<()> {
        let _ = self.kill_existing_processes();
        let install_dir = self.get_steamcmd_dir()?;

        let downloading = install_dir.join("steamapps").join("downloading");
        if downloading.exists() {
            let _ = std::fs::remove_dir_all(&downloading);
        }

        let temp = install_dir.join("steamapps").join("temp");
        if temp.exists() {
            let _ = std::fs::remove_dir_all(&temp);
        }

        Ok(())
    }

    /// Clear SteamCMD download cache to fix stale download issues
    pub fn clear_cache(&self) -> Result<()> {
        // First kill any running steamcmd processes to release locks
        let _ = self.kill_existing_processes();

        let install_dir = self.get_steamcmd_dir()?;

        // Clear downloading folder inside steamapps
        let downloading = install_dir.join("steamapps").join("downloading");
        if downloading.exists() {
            std::fs::remove_dir_all(&downloading)
                .context("Failed to remove downloading directory")?;
            println!("Cleared SteamCMD downloading cache");
        }

        // Clear temp folder
        let temp = install_dir.join("steamapps").join("temp");
        if temp.exists() {
            std::fs::remove_dir_all(&temp)
                .context("Failed to remove temp directory")?;
            println!("Cleared SteamCMD temp cache");
        }

        // Clear any stale appmanifest files directly inside steamcmd/steamapps
        let steamapps_dir = install_dir.join("steamapps");
        if steamapps_dir.exists() {
            if let Ok(entries) = std::fs::read_dir(&steamapps_dir) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.is_file() {
                        if let Some(ext) = path.extension() {
                            if ext == "acf" {
                                let _ = std::fs::remove_file(&path);
                                println!("Cleared stale manifest in steamcmd: {:?}", path.file_name());
                            }
                        }
                    }
                }
            }
        }

        Ok(())
    }

    /// Clear downloading cache, temp folder, and appmanifest for a target server installation
    pub fn clear_target_manifest_and_cache(&self, install_path: &PathBuf, app_id: &str) -> Result<()> {
        let manifest = install_path.join("steamapps").join(format!("appmanifest_{}.acf", app_id));
        if manifest.exists() {
            let _ = std::fs::remove_file(&manifest);
            println!("Cleared target appmanifest: {:?}", manifest);
        }

        let downloading = install_path.join("steamapps").join("downloading");
        if downloading.exists() {
            let _ = std::fs::remove_dir_all(&downloading);
            println!("Cleared target downloading cache: {:?}", downloading);
        }

        let temp = install_path.join("steamapps").join("temp");
        if temp.exists() {
            let _ = std::fs::remove_dir_all(&temp);
            println!("Cleared target temp cache: {:?}", temp);
        }

        Ok(())
    }

    /// Check if SteamCMD is healthy (exists, non-zero size, basic structure)
    pub fn check_health(&self) -> Result<SteamCmdHealth> {
        let exe_path = self.get_steamcmd_exe()?;
        let install_dir = self.get_steamcmd_dir()?;

        let exe_exists = exe_path.exists();
        let exe_size = if exe_exists {
            std::fs::metadata(&exe_path).map(|m| m.len()).unwrap_or(0)
        } else {
            0
        };

        // Check disk space on the drive where steamcmd is installed
        let disk_space_gb = get_available_disk_space(&install_dir);

        // Check if appcache exists (might be stale)
        let has_stale_cache = install_dir.join("appcache").exists();

        let is_healthy = exe_exists && exe_size > 100; // steamcmd executable should be non-empty

        Ok(SteamCmdHealth {
            is_healthy,
            exe_exists,
            exe_size_bytes: exe_size,
            disk_space_gb,
            has_stale_cache,
            install_path: install_dir.to_string_lossy().to_string(),
        })
    }
}

/// Health status report for SteamCMD
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamCmdHealth {
    pub is_healthy: bool,
    pub exe_exists: bool,
    pub exe_size_bytes: u64,
    pub disk_space_gb: f64,
    pub has_stale_cache: bool,
    pub install_path: String,
}

/// Get available disk space in GB for the drive containing the given path
pub fn get_available_disk_space(path: &PathBuf) -> f64 {
    #[cfg(windows)]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;

        // Get the root of the path (e.g., "C:\")
        let root = path
            .components()
            .next()
            .map(|c| {
                let mut root_str = c.as_os_str().to_string_lossy().to_string();
                if !root_str.ends_with('\\') {
                    root_str.push('\\');
                }
                root_str
            })
            .unwrap_or_else(|| "C:\\".to_string());

        let wide: Vec<u16> = OsStr::new(&root)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        let mut free_bytes: u64 = 0;
        let mut total_bytes: u64 = 0;
        let mut total_free: u64 = 0;

        unsafe {
            windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(
                wide.as_ptr(),
                &mut free_bytes as *mut u64,
                &mut total_bytes as *mut u64,
                &mut total_free as *mut u64,
            );
        }

        free_bytes as f64 / (1024.0 * 1024.0 * 1024.0)
    }

    #[cfg(not(windows))]
    {
        #[cfg(unix)]
        {
            use std::ffi::CString;
            use std::os::unix::ffi::OsStrExt;

            let mut check_path = path.as_path();
            while !check_path.exists() {
                if let Some(parent) = check_path.parent() {
                    check_path = parent;
                } else {
                    break;
                }
            }

            if let Ok(c_path) = CString::new(check_path.as_os_str().as_bytes()) {
                unsafe {
                    let mut stat: libc::statvfs = std::mem::zeroed();
                    if libc::statvfs(c_path.as_ptr(), &mut stat) == 0 {
                        let free_bytes = (stat.f_bavail as u64) * (stat.f_frsize as u64);
                        return free_bytes as f64 / (1024.0 * 1024.0 * 1024.0);
                    }
                }
            }
        }

        // Fallback using sysinfo Disks
        let disks = sysinfo::Disks::new_with_refreshed_list();
        let mut best_len = 0;
        let mut free_bytes = 0u64;
        let mut found = false;
        for disk in disks.list() {
            let mount = disk.mount_point();
            if path.starts_with(mount) {
                let len = mount.to_string_lossy().len();
                if len >= best_len {
                    best_len = len;
                    free_bytes = disk.available_space();
                    found = true;
                }
            }
        }
        if found {
            return free_bytes as f64 / (1024.0 * 1024.0 * 1024.0);
        }

        0.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_exe_belongs_to_steamcmd_dir_scopes_strictly() {
        let managed = Path::new(r"C:\Users\Admin\AppData\Local\ASM\steamcmd");
        let managed_exe = Path::new(r"\\?\c:\users\admin\appdata\local\asm\steamcmd\steamcmd.exe");
        let cli_exe = Path::new(r"C:\Tools\steamcmd\steamcmd.exe");
        let sibling_exe = Path::new(r"C:\Users\Admin\AppData\Local\ASM\steamcmd_other\steamcmd.exe");

        assert!(exe_belongs_to_steamcmd_dir(managed_exe, managed));
        assert!(!exe_belongs_to_steamcmd_dir(cli_exe, managed));
        assert!(!exe_belongs_to_steamcmd_dir(sibling_exe, managed));
    }
}
