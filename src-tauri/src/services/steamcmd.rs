use anyhow::{Context, Result};
use std::collections::HashMap;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex, Weak};
use tauri::AppHandle;
use tauri::Manager;

type ResourceMutex = tokio::sync::Mutex<()>;
static RESOURCE_LOCKS: LazyLock<Mutex<HashMap<String, Weak<ResourceMutex>>>> =
    LazyLock::new(Default::default);

// Canonicalise the existing prefix too, so a newly created directory retains
// the same queue key even under a junction or symlink.
pub(crate) fn resource_key(path: &Path) -> String {
    for parent in path.ancestors() {
        if let Ok(real) = parent.canonicalize() {
            return normalize_cmp_path(&real.join(path.strip_prefix(parent).unwrap_or(Path::new(""))));
        }
    }
    normalize_cmp_path(path)
}

/// Acquire roots in one global order. Tokio mutex waiters are FIFO and dropping
/// a queued operation releases any other roots it has already acquired.
pub(crate) async fn lock_resources(paths: &[&Path]) -> Vec<tokio::sync::OwnedMutexGuard<()>> {
    let mut keys: Vec<_> = paths.iter().map(|p| resource_key(p)).collect();
    keys.sort();
    keys.dedup();
    let mutexes: Vec<_> = {
        let mut locks = RESOURCE_LOCKS.lock().unwrap_or_else(|e| e.into_inner());
        locks.retain(|_, m| m.strong_count() > 0);
        keys.into_iter().map(|key| {
            let weak = locks.entry(key).or_default();
            weak.upgrade().unwrap_or_else(|| {
                let lock = Arc::new(ResourceMutex::new(()));
                *weak = Arc::downgrade(&lock);
                lock
            })
        }).collect()
    };
    let mut guards = Vec::new();
    for mutex in mutexes {
        guards.push(mutex.lock_owned().await);
    }
    guards
}

fn normalize_cmp_path(path: &Path) -> String {
    let raw = crate::services::server_installer::normalize_install_path_for_display(&path.to_string_lossy());
    let forward = raw.replace('\\', "/");
    let trimmed = forward.trim_end_matches('/');
    if cfg!(target_os = "windows") {
        trimmed.to_lowercase()
    } else {
        trimmed.to_string()
    }
}

// Manual cleanup only touches cached Steam metadata, never resume data or
// manifests shared by other applications inside steamapps.
pub(crate) fn clear_metadata(dir: &Path) -> Result<()> {
    let path = dir.join("appcache").join("appinfo.vdf");
    match std::fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e).context("Failed to remove Steam app metadata"),
    }
}

/// Cleans stale/corrupt SteamCMD bootstrap and metadata files while preserving
/// `steamapps` download resume data and unrelated app manifests.
pub(crate) fn clear_repair_metadata(dir: &Path) -> Result<()> {
    clear_metadata(dir)?;
    let package_dir = dir.join("package");
    if package_dir.is_dir() {
        if let Ok(entries) = std::fs::read_dir(&package_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
                if name.ends_with(".tmp")
                    || name.eq_ignore_ascii_case("steam_cmd_win32.installed")
                    || name.eq_ignore_ascii_case("steam_cmd_linux.installed")
                {
                    let _ = std::fs::remove_file(&path);
                }
            }
        }
    }
    let crash_marker = dir.join(".crash");
    if crash_marker.exists() {
        let _ = std::fs::remove_file(&crash_marker);
    }
    Ok(())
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
        let dir = self.get_steamcmd_dir()?;
        let _guard = lock_resources(&[&dir]).await;
        self.install_locked().await
    }

    pub(crate) async fn install_locked(&self) -> Result<()> {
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
        let response = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(180)).build()?
            .get(download_url).send().await
            .context("Failed to download SteamCMD")?.error_for_status()?;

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

    /// Re-download and re-extract SteamCMD to repair a broken installation.
    /// Downloads the archive into memory before cleaning corrupt metadata so a failed
    /// network request never destroys an existing usable installation.
    pub async fn repair(&self) -> Result<String> {
        let install_dir = self.get_steamcmd_dir()?;
        let _guard = tokio::time::timeout(
            std::time::Duration::from_secs(5),
            lock_resources(&[&install_dir]),
        )
        .await
        .map_err(|_| {
            anyhow::anyhow!(
                "SteamCMD is currently busy with another install or update. Cancel or wait for it to finish, then retry Repair SteamCMD."
            )
        })?;

        if !install_dir.exists() {
            std::fs::create_dir_all(&install_dir)?;
        }

        let is_windows = cfg!(target_os = "windows");
        let download_url = if is_windows {
            "https://steamcdn-a.akamaihd.net/client/installer/steamcmd.zip"
        } else {
            "https://steamcdn-a.akamaihd.net/client/installer/steamcmd_linux.tar.gz"
        };

        let response = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(180))
            .build()?
            .get(download_url)
            .send()
            .await
            .context("Failed to download SteamCMD")?
            .error_for_status()?;
        let bytes = response
            .bytes()
            .await
            .context("Failed to read SteamCMD archive")?;

        let _ = clear_repair_metadata(&install_dir);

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
        })
        .await??;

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

        let size = std::fs::metadata(&exe_path)
            .context("SteamCMD executable missing after extraction")?
            .len();
        if size <= 100 {
            anyhow::bail!("SteamCMD executable appears incomplete after repair ({size} bytes)");
        }

        Ok(install_dir.to_string_lossy().to_string())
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

    pub async fn clear_cache(&self) -> Result<()> {
        let dir = self.get_steamcmd_dir()?;
        let _guard = lock_resources(&[&dir]).await;
        clear_metadata(&dir)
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

    #[tokio::test]
    async fn shared_steamcmd_serializes_and_cancel_releases_resources() {
        let first = std::env::temp_dir().join(format!("asm-sc-{}", rand::random::<u64>()));
        let other = first.with_extension("other");
        let held = lock_resources(&[&first]).await;
        let independent = tokio::time::timeout(std::time::Duration::from_secs(1),
            lock_resources(&[&other])).await.unwrap();
        let cancelled = tokio::time::timeout(std::time::Duration::from_millis(20),
            lock_resources(&[&first])).await;
        assert!(cancelled.is_err());
        drop((held, independent));
        tokio::time::timeout(std::time::Duration::from_secs(1),
            lock_resources(&[&first, &first, &other])).await.unwrap();
    }

    #[test]
    fn cache_cleanup_preserves_other_apps_and_interrupted_downloads() {
        let root = std::env::temp_dir().join(format!("asm-sc-{}", rand::random::<u64>()));
        for sub in ["appcache", "steamapps/downloading/2430930", "steamapps/temp/376030"] {
            std::fs::create_dir_all(root.join(sub)).unwrap();
        }
        let paths = ["steamapps/appmanifest_999.acf", "steamapps/downloading/2430930/chunk",
                     "steamapps/temp/376030/chunk", "steamapps/appmanifest_2430930.acf"];
        for path in paths { std::fs::write(root.join(path), path).unwrap(); }
        std::fs::write(root.join("appcache/appinfo.vdf"), "metadata").unwrap();
        clear_metadata(&root).unwrap();
        assert!(!root.join("appcache/appinfo.vdf").exists());
        for path in paths { assert_eq!(std::fs::read_to_string(root.join(path)).unwrap(), path); }
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn repair_metadata_cleanup_removes_corrupt_files_and_keeps_steamapps() {
        let root = std::env::temp_dir().join(format!("asm-sc-repair-{}", rand::random::<u64>()));
        for sub in ["appcache", "package", "steamapps/downloading/2430930"] {
            std::fs::create_dir_all(root.join(sub)).unwrap();
        }
        std::fs::write(root.join("appcache/appinfo.vdf"), "stale").unwrap();
        std::fs::write(root.join("package/steam_cmd_win32.tmp"), "tmp").unwrap();
        std::fs::write(root.join("package/steam_cmd_win32.installed"), "bad").unwrap();
        std::fs::write(root.join(".crash"), "crash").unwrap();
        let resume_file = root.join("steamapps/downloading/2430930/chunk");
        std::fs::write(&resume_file, "keep-me").unwrap();

        clear_repair_metadata(&root).unwrap();

        assert!(!root.join("appcache/appinfo.vdf").exists());
        assert!(!root.join("package/steam_cmd_win32.tmp").exists());
        assert!(!root.join("package/steam_cmd_win32.installed").exists());
        assert!(!root.join(".crash").exists());
        assert_eq!(std::fs::read_to_string(&resume_file).unwrap(), "keep-me");
        let _ = std::fs::remove_dir_all(&root);
    }
}
