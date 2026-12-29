pub mod advanced_config;
pub mod anti_cheat;
pub mod api_key_manager;
pub mod ark_rcon;
pub mod backup_service;
pub mod cloud_backup;
pub mod config_generator;
pub mod cross_chat;
pub mod discord;
pub mod discord_bridge;
pub mod file_watcher;
pub mod log_watcher;
pub mod guardian;
pub mod ini_parser;
pub mod ini_sync;
pub mod lifecycle_coordinator;
pub mod mod_scraper;
pub mod network;
pub mod official_maps;
pub mod notifications;
pub mod player_intelligence;
pub mod plugin_manager;
pub mod process_manager;
pub mod rcon;
pub mod scheduler;
pub mod routines;
pub mod save_inspector;
pub mod server_installer;
pub mod steamcmd;
pub mod mod_watchdog;
pub mod mod_validator;
pub mod workshop_metadata;
pub mod server_organization;
pub mod system_analyzer;
pub mod web_panel;

pub mod ase_discord_bridge;

use std::path::PathBuf;

/// Check if a path contains non-ASCII characters that SteamCMD cannot handle.
pub fn has_non_ascii_chars(path: &str) -> bool {
    path.chars().any(|c| !c.is_ascii())
}

/// Resolve the SteamCMD directory, checking the DB `custom_steamcmd_path` setting first.
/// Falls back to `<app_data_dir>/steamcmd` if no custom path is configured.
#[allow(dead_code)]
pub fn resolve_steamcmd_dir(
    db: &crate::db::Database,
    app_handle: &tauri::AppHandle,
) -> Result<PathBuf, String> {
    resolve_steamcmd_dir_for_target(db, app_handle, None)
}

fn dir_has_steamcmd_binary(dir: &std::path::Path) -> bool {
    if cfg!(target_os = "windows") {
        dir.join("steamcmd.exe").exists()
    } else {
        dir.join("steamcmd.sh").exists()
            || dir.join("steamcmd").exists()
            || dir.join("steamcmd.exe").exists()
    }
}

/// Pure helper that picks the SteamCMD directory given disk free-space metrics and install presence.
fn choose_steamcmd_dir(
    default_path: PathBuf,
    default_free_gb: f64,
    default_exe_exists: bool,
    target_install_path: Option<&std::path::Path>,
    target_free_gb: Option<f64>,
    fallback_exe_exists: bool,
) -> PathBuf {
    if let Some(target) = target_install_path {
        let fallback_dir = fallback_steamcmd_dir_for_target(target);
        // Keep using an already-relocated installation if default drive has < 50 GB
        if fallback_exe_exists && default_free_gb < 50.0 {
            return fallback_dir;
        }
        // Only relocate away from an already-working default installation when default drive is critically low (< 5 GB)
        // or when SteamCMD is not yet installed on a low-space default drive (< 20 GB).
        let should_relocate = default_free_gb < 5.0 || (!default_exe_exists && default_free_gb < 20.0);
        if should_relocate {
            if let Some(t_free) = target_free_gb {
                if t_free > default_free_gb && t_free >= 10.0 {
                    println!(
                        "[SteamCMD Path Resolver] ⚠️ Default AppData drive has low free space ({:.1} GB). Auto-relocating SteamCMD folder to target drive: {:?}",
                        default_free_gb, fallback_dir
                    );
                    return fallback_dir;
                }
            }
        }
    }
    default_path
}

fn fallback_steamcmd_dir_for_target(target: &std::path::Path) -> PathBuf {
    if let Some(parent) = target.parent() {
        if let Some(grandparent) = parent.parent() {
            grandparent.join("steamcmd")
        } else {
            parent.join("steamcmd")
        }
    } else {
        target.join("steamcmd")
    }
}

/// Target-aware SteamCMD path resolver.
/// Preserves existing bootstrapped SteamCMD installs unless free space is critically low,
/// preventing surprise mid-update relocations that would spawn unbootstrapped binaries.
pub fn resolve_steamcmd_dir_for_target(
    db: &crate::db::Database,
    app_handle: &tauri::AppHandle,
    target_install_path: Option<&std::path::Path>,
) -> Result<PathBuf, String> {
    if let Ok(Some(custom_path)) = db.get_setting("custom_steamcmd_path") {
        // Strip surrounding quotes/whitespace that can slip in from manual entry.
        let trimmed = custom_path.trim().trim_matches('"').trim();
        if !trimmed.is_empty() {
            let mut p = PathBuf::from(trimmed);
            // The setting is meant to be a folder. If the user pointed it directly
            // at steamcmd.exe (or any file), use its parent directory instead.
            let is_exe = p
                .file_name()
                .and_then(|n| n.to_str())
                .map(|n| {
                    n.eq_ignore_ascii_case("steamcmd.exe")
                        || n.eq_ignore_ascii_case("steamcmd.sh")
                        || n.eq_ignore_ascii_case("steamcmd")
                })
                .unwrap_or(false);
            if is_exe || p.is_file() {
                if let Some(parent) = p.parent() {
                    p = parent.to_path_buf();
                }
            }
            if has_non_ascii_chars(&p.to_string_lossy()) {
                let safe_fallback = if cfg!(target_os = "windows") {
                    PathBuf::from("C:\\ARKServerManager\\steamcmd")
                } else {
                    PathBuf::from("/opt/steamcmd")
                };
                log::warn!(
                    "[SteamCMD Path Resolver] Custom SteamCMD path {:?} contains non-ASCII characters; falling back to {:?}",
                    p,
                    safe_fallback
                );
                return Ok(safe_fallback);
            }
            return Ok(p);
        }
    }

    // Default: app_data_dir/steamcmd
    use tauri::Manager;
    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data dir: {}", e))?;
    let default_path = app_dir.join("steamcmd");
    
    // Self-heal: SteamCMD fails to run/update if its path contains non-ASCII characters (e.g. Cyrillic/Turkish names)
    if has_non_ascii_chars(&default_path.to_string_lossy()) {
        let safe_fallback = if cfg!(target_os = "windows") {
            PathBuf::from("C:\\ARKServerManager\\steamcmd")
        } else {
            PathBuf::from("/opt/steamcmd")
        };
        println!("[SteamCMD Path Resolver] ⚠️ Default SteamCMD path contains non-ASCII characters! Falling back to safe path: {:?}", safe_fallback);
        return Ok(safe_fallback);
    }

    let default_free_gb = crate::services::steamcmd::get_available_disk_space(&default_path);
    let default_exe_exists = dir_has_steamcmd_binary(&default_path);
    let (target_free_gb, fallback_exe_exists) = if let Some(target) = target_install_path {
        let target_buf = target.to_path_buf();
        let fallback_dir = fallback_steamcmd_dir_for_target(target);
        (
            Some(crate::services::steamcmd::get_available_disk_space(&target_buf)),
            dir_has_steamcmd_binary(&fallback_dir),
        )
    } else {
        (None, false)
    };

    Ok(choose_steamcmd_dir(
        default_path,
        default_free_gb,
        default_exe_exists,
        target_install_path,
        target_free_gb,
        fallback_exe_exists,
    ))
}

/// Resolve the SteamCMD directory using AppState (convenience wrapper).
pub fn resolve_steamcmd_dir_from_state(
    state: &crate::AppState,
    app_handle: &tauri::AppHandle,
) -> Result<PathBuf, String> {
    resolve_steamcmd_dir_from_state_for_target(state, app_handle, None)
}

/// Resolve the SteamCMD directory using AppState with target path awareness.
pub fn resolve_steamcmd_dir_from_state_for_target(
    state: &crate::AppState,
    app_handle: &tauri::AppHandle,
    target_install_path: Option<&std::path::Path>,
) -> Result<PathBuf, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    resolve_steamcmd_dir_for_target(&db, app_handle, target_install_path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_choose_steamcmd_dir_preserves_existing_install_unless_critical() {
        let default_dir = PathBuf::from(r"C:\AppData\ASM\steamcmd");
        let target_server = PathBuf::from(r"E:\Steam\ASA\Servers\server1");

        // Working default install on a drive with 35 GB free must NOT be abandoned mid-update
        let picked = choose_steamcmd_dir(
            default_dir.clone(),
            35.0,
            true,
            Some(&target_server),
            Some(200.0),
            false,
        );
        assert_eq!(picked, default_dir);

        // Fresh install with < 20 GB on default drive relocates to target drive
        let relocated = choose_steamcmd_dir(
            default_dir.clone(),
            12.0,
            false,
            Some(&target_server),
            Some(200.0),
            false,
        );
        assert_eq!(relocated, PathBuf::from(r"E:\Steam\ASA\steamcmd"));

        // Existing relocated install stays pinned while default < 50 GB
        let pinned_relocated = choose_steamcmd_dir(
            default_dir,
            35.0,
            true,
            Some(&target_server),
            Some(200.0),
            true,
        );
        assert_eq!(pinned_relocated, PathBuf::from(r"E:\Steam\ASA\steamcmd"));
    }
}
