use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use sysinfo::Disks;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[derive(Debug, Serialize, Deserialize)]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub last_modified: u64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct DiskEntry {
    pub name: String,
    pub mount_point: String,
    pub total_space: u64,
    pub available_space: u64,
}


fn resolve_path(path: &str) -> PathBuf {
    let path_buf = PathBuf::from(path);
    if path_buf.is_absolute() {
        path_buf
    } else {
        // Check relative to current working directory
        if let Ok(current_dir) = std::env::current_dir() {
            let direct_path = current_dir.join(&path_buf);
            if direct_path.exists() {
                return direct_path;
            }
            // Check relative to parent directory (e.g., if running from src-tauri in dev)
            if let Some(parent) = current_dir.parent() {
                let parent_path = parent.join(&path_buf);
                if parent_path.exists() {
                    return parent_path;
                }
            }
        }
        path_buf
    }
}

#[tauri::command]
pub fn read_directory(path: String) -> Result<Vec<FileEntry>, String> {
    let resolved = resolve_path(&path);
    let dir_path = resolved.as_path();
    if !dir_path.exists() {
        return Err(format!("Directory does not exist: {}", dir_path.display()));
    }

    let mut entries = Vec::new();
    let read_dir = fs::read_dir(dir_path).map_err(|e| e.to_string())?;

    for entry in read_dir {
        let entry = entry.map_err(|e| e.to_string())?;
        let metadata = entry.metadata().map_err(|e| e.to_string())?;

        let last_modified = metadata
            .modified()
            .unwrap_or_else(|_| std::time::SystemTime::now())
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();

        entries.push(FileEntry {
            name: entry.file_name().to_string_lossy().to_string(),
            path: entry.path().to_string_lossy().to_string(), // Keep original separators for now, Frontend can normalize
            is_dir: metadata.is_dir(),
            size: metadata.len(),
            last_modified,
        });
    }

    // Sort: Directories first, then files
    entries.sort_by(|a, b| match (a.is_dir, b.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });

    Ok(entries)
}

#[tauri::command]
pub fn get_disks() -> Result<Vec<DiskEntry>, String> {
    let disks = Disks::new_with_refreshed_list();
    let mut result = Vec::new();

    for disk in &disks {
        result.push(DiskEntry {
            name: disk.name().to_string_lossy().to_string(),
            mount_point: disk.mount_point().to_string_lossy().to_string(),
            total_space: disk.total_space(),
            available_space: disk.available_space(),
        });
    }
    Ok(result)
}

const MAX_TEXT_PREVIEW_BYTES: u64 = 5 * 1024 * 1024; // 5 MiB safety cap

/// Reject dangerous OS system paths and drive/filesystem roots before destructive or write operations.
pub fn validate_managed_path(path: &Path, is_destructive_or_write: bool) -> Result<(), String> {
    if !is_destructive_or_write {
        return Ok(());
    }

    let raw = path.to_string_lossy();
    let normalized = raw.replace('\\', "/").trim_end_matches('/').to_lowercase();
    if normalized.is_empty() {
        return Err("Refusing operation on empty path".to_string());
    }

    // Block filesystem root ("/") or bare drive roots ("c:", "d:")
    if normalized == "/"
        || (normalized.len() == 2 && normalized.ends_with(':') && normalized.as_bytes()[0].is_ascii_alphabetic())
    {
        return Err(format!("Refusing filesystem operation on root directory: {}", raw));
    }

    let protected_prefixes = [
        "/bin",
        "/sbin",
        "/usr",
        "/etc",
        "/lib",
        "/lib64",
        "/boot",
        "/sys",
        "/proc",
        "/dev",
        "c:/windows",
        "c:/program files/windowsapps",
        "c:/system volume information",
    ];

    for prefix in protected_prefixes {
        if normalized == prefix || normalized.starts_with(&format!("{}/", prefix)) {
            return Err(format!("Refusing protected OS system path operation: {}", raw));
        }
    }

    Ok(())
}

#[tauri::command]
pub fn read_file_content(path: String) -> Result<String, String> {
    let resolved = resolve_path(&path);
    let meta = fs::metadata(&resolved)
        .map_err(|e| format!("Failed to inspect file {}: {}", resolved.display(), e))?;
    if meta.len() > MAX_TEXT_PREVIEW_BYTES {
        return Err(format!(
            "File {} ({:.2} MB) exceeds the 5 MB text preview limit",
            resolved.display(),
            meta.len() as f64 / (1024.0 * 1024.0)
        ));
    }
    fs::read_to_string(&resolved).map_err(|e| format!("Failed to read file {}: {}", resolved.display(), e))
}

#[tauri::command]
pub fn write_file_content(path: String, content: String) -> Result<(), String> {
    let resolved = resolve_path(&path);
    validate_managed_path(&resolved, true)?;
    fs::write(&resolved, content).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_directory(path: String) -> Result<(), String> {
    let resolved = resolve_path(&path);
    validate_managed_path(&resolved, true)?;
    fs::create_dir_all(&resolved).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn rename_item(old_path: String, new_path: String) -> Result<(), String> {
    let old_resolved = resolve_path(&old_path);
    let new_resolved = resolve_path(&new_path);
    validate_managed_path(&old_resolved, true)?;
    validate_managed_path(&new_resolved, true)?;
    fs::rename(&old_resolved, &new_resolved).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_item(path: String) -> Result<(), String> {
    let resolved = resolve_path(&path);
    validate_managed_path(&resolved, true)?;
    if resolved.is_dir() {
        fs::remove_dir_all(&resolved).map_err(|e| e.to_string())
    } else {
        fs::remove_file(&resolved).map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub fn open_in_explorer(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let normalized = path.replace("/", "\\");
        let path_obj = Path::new(&normalized);
        if !path_obj.exists() {
            return Err(format!("Path does not exist: {}", normalized));
        }
        let mut cmd = Command::new("explorer");
        #[cfg(target_os = "windows")]
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        cmd.arg(&normalized)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        let path_obj = Path::new(&path);
        if !path_obj.exists() {
            return Err(format!("Path does not exist: {}", path));
        }
        Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        let path_obj = Path::new(&path);
        if !path_obj.exists() {
            return Err(format!("Path does not exist: {}", path));
        }
        Command::new("xdg-open")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn get_parent_directory(path: String) -> Result<String, String> {
    let path_buf = PathBuf::from(&path);
    match path_buf.parent() {
        Some(parent) => Ok(parent.to_string_lossy().to_string()),
        None => Ok(path),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_root_and_system_paths_for_destructive_ops() {
        assert!(validate_managed_path(Path::new("C:\\"), true).is_err());
        assert!(validate_managed_path(Path::new("/"), true).is_err());
        assert!(validate_managed_path(Path::new("C:\\Windows\\System32\\cmd.exe"), true).is_err());
        assert!(validate_managed_path(Path::new("/etc/passwd"), true).is_err());
        assert!(validate_managed_path(Path::new("D:\\Servers\\ASA\\ShooterGame\\Saved\\Config\\WindowsServer\\Game.ini"), true).is_ok());
    }

    #[test]
    fn enforces_5mb_text_preview_cap() {
        let dir = std::env::temp_dir().join("asm_file_mgr_cap_test");
        let _ = fs::create_dir_all(&dir);
        let big = dir.join("oversize.log");
        let f = fs::File::create(&big).expect("create big");
        f.set_len(MAX_TEXT_PREVIEW_BYTES + 1024).expect("set len");
        let err = read_file_content(big.to_string_lossy().to_string()).unwrap_err();
        assert!(err.contains("exceeds the 5 MB text preview limit"));
        let _ = fs::remove_dir_all(&dir);
    }
}
