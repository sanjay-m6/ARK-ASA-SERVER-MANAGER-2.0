use crate::ase::models::AseBackup;
use crate::AppState;
use std::path::{Path, PathBuf};
use tauri::State;

#[tauri::command]
pub async fn create_ase_backup(server_id: i64, state: State<'_, AppState>) -> Result<AseBackup, String> {
    let backup_qty = match crate::ase::commands::config::read_ase_config(server_id, state.clone()).await {
        Ok(c) => c.backup_quantity,
        Err(_) => 20,
    };

    let (ase_server_name, inserted_id) = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;

        let ase_name: String = conn.query_row(
            "SELECT name FROM ase_servers WHERE id = ?1",
            [server_id],
            |row| row.get(0),
        ).unwrap_or_else(|_| format!("ASE Server {}", server_id));

        let install_path: String = conn.query_row(
            "SELECT install_path FROM ase_servers WHERE id = ?1",
            [server_id], |row| row.get(0),
        ).map_err(|e| format!("Server not found: {}", e))?;

        let saved_dir = PathBuf::from(&install_path)
            .join("ShooterGame").join("Saved");
        let saved_arks = saved_dir.join("SavedArks");
        let config_subdir = crate::platform::Platform::server_config_subdir(Path::new(&install_path), "ASE");
        let config_dir = saved_dir.join("Config").join(config_subdir);

        if !saved_arks.exists() {
            return Err("SavedArks directory not found — server may not have been started yet".to_string());
        }

        // Create backups directory
        let backup_base = PathBuf::from(&install_path).join("Backups");
        if !backup_base.exists() {
            std::fs::create_dir_all(&backup_base).map_err(|e| e.to_string())?;
        }

        let timestamp = chrono::Local::now().format("%Y%m%d_%H%M%S").to_string();
        let backup_name = format!("ase_backup_{}", timestamp);
        let backup_path = backup_base.join(&backup_name);
        std::fs::create_dir_all(&backup_path).map_err(|e| e.to_string())?;

        // Copy SavedArks
        let dest_arks = backup_path.join("SavedArks");
        copy_dir_recursive(&saved_arks, &dest_arks)?;

        // Copy config files
        if config_dir.exists() {
            let dest_config = backup_path.join("Config");
            std::fs::create_dir_all(&dest_config).map_err(|e| e.to_string())?;
            for entry in std::fs::read_dir(&config_dir).map_err(|e| e.to_string())? {
                let entry = entry.map_err(|e| e.to_string())?;
                if entry.path().extension().map_or(false, |e| e == "ini") {
                    std::fs::copy(entry.path(), dest_config.join(entry.file_name()))
                        .map_err(|e| e.to_string())?;
                }
            }
        }

        // Calculate total size
        let size_bytes = dir_size(&backup_path);
        let backup_path_str = backup_path.to_string_lossy().to_string();
        let now = chrono::Utc::now().to_rfc3339();

        conn.execute(
            "INSERT INTO ase_backups (server_id, path, size_bytes, created_at) VALUES (?1, ?2, ?3, ?4)",
            rusqlite::params![server_id, backup_path_str, size_bytes as i64, now],
        ).map_err(|e| e.to_string())?;

        let new_id = conn.last_insert_rowid();

        // Prune old backups if count exceeds backup_quantity
        if backup_qty > 0 {
            let mut stmt = conn.prepare(
                "SELECT id, path FROM ase_backups WHERE server_id = ?1 ORDER BY created_at DESC"
            ).map_err(|e| e.to_string())?;

            let mut existing_backups = Vec::new();
            let mut rows = stmt.query([server_id]).map_err(|e| e.to_string())?;
            while let Some(row) = rows.next().map_err(|e| e.to_string())? {
                existing_backups.push((
                    row.get::<_, i64>(0).map_err(|e| e.to_string())?,
                    row.get::<_, String>(1).map_err(|e| e.to_string())?,
                ));
            }

            if existing_backups.len() > backup_qty as usize {
                let to_delete = &existing_backups[backup_qty as usize..];
                for (id, path) in to_delete {
                    let backup_dir = PathBuf::from(path);
                    if backup_dir.exists() {
                        let _ = std::fs::remove_dir_all(&backup_dir);
                    }
                    let _ = conn.execute("DELETE FROM ase_backups WHERE id = ?1", [*id]);
                }
            }
        }

        (ase_name, (new_id, backup_path_str, size_bytes, now))
    };

    let (inserted_id, backup_path_str, size_bytes, now) = inserted_id;
    let size_mb = size_bytes as f64 / 1024.0 / 1024.0;
    crate::services::notifications::NotificationService::dispatch(
        &state.app_handle,
        crate::services::notifications::NotificationDispatch {
            title: &format!("Backup Completed — {}", ase_server_name),
            message: &format!("ASE backup created ({:.2} MB)", size_mb),
            category: "backup",
            severity: "success",
            source: "ASE",
            server_id: Some(server_id),
            server_name: Some(ase_server_name),
            action_route: Some("/ase/backups".to_string()),
            force_os_notification: false,
        },
    );

    Ok(AseBackup {
        id: inserted_id,
        server_id,
        path: backup_path_str,
        size_bytes,
        created_at: now,
    })
}

#[tauri::command]
pub async fn list_ase_backups(server_id: i64, state: State<'_, AppState>) -> Result<Vec<AseBackup>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;

    let mut stmt = conn.prepare(
        "SELECT id, server_id, path, size_bytes, created_at FROM ase_backups WHERE server_id = ?1 ORDER BY created_at DESC"
    ).map_err(|e| e.to_string())?;

    let mut backups = Vec::new();
    let mut rows = stmt.query([server_id]).map_err(|e| e.to_string())?;
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        backups.push(AseBackup {
            id: row.get(0).map_err(|e| e.to_string())?,
            server_id: row.get(1).map_err(|e| e.to_string())?,
            path: row.get(2).map_err(|e| e.to_string())?,
            size_bytes: row.get::<_, i64>(3).map_err(|e| e.to_string())? as u64,
            created_at: row.get(4).map_err(|e| e.to_string())?,
        });
    }
    Ok(backups)
}

#[tauri::command]
pub async fn restore_ase_backup(backup_id: i64, server_id: i64, state: State<'_, AppState>) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;

    // Check server is stopped
    let status: String = conn.query_row(
        "SELECT status FROM ase_servers WHERE id = ?1",
        [server_id], |row| row.get(0),
    ).map_err(|e| e.to_string())?;

    let normalized_status = status.trim().to_lowercase();
    if matches!(
        normalized_status.as_str(),
        "running" | "online" | "starting" | "restarting" | "updating" | "stopping"
    ) {
        return Err(format!(
            "Server must be stopped or crashed before restoring a backup (current status: {})",
            status
        ));
    }

    let (backup_path, install_path): (String, String) = conn.query_row(
        "SELECT b.path, s.install_path FROM ase_backups b JOIN ase_servers s ON b.server_id = s.id WHERE b.id = ?1 AND b.server_id = ?2",
        rusqlite::params![backup_id, server_id], |row| Ok((row.get(0)?, row.get(1)?)),
    ).map_err(|e| format!("Backup not found for server {}: {}", server_id, e))?;

    let backup_dir = PathBuf::from(&backup_path);
    if !backup_dir.exists() {
        return Err(format!("Backup directory missing on disk: {}", backup_dir.display()));
    }

    let saved_dir = PathBuf::from(&install_path).join("ShooterGame").join("Saved");

    // Stage existing SavedArks safely before copying so failed restores roll back without data loss
    let src_arks = backup_dir.join("SavedArks");
    if src_arks.exists() {
        let dest_arks = saved_dir.join("SavedArks");
        restore_dir_staged(&src_arks, &dest_arks)?;
    }

    // Restore config using OS/binary-appropriate Config subdirectory
    let src_config = backup_dir.join("Config");
    if src_config.exists() {
        let config_subdir = crate::platform::Platform::server_config_subdir(Path::new(&install_path), "ASE");
        let dest_config = saved_dir.join("Config").join(config_subdir);
        std::fs::create_dir_all(&dest_config).map_err(|e| e.to_string())?;
        for entry in std::fs::read_dir(&src_config).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            if entry.path().is_file() {
                std::fs::copy(entry.path(), dest_config.join(entry.file_name()))
                    .map_err(|e| e.to_string())?;
            }
        }
    }

    Ok(())
}

fn restore_dir_staged(src: &PathBuf, dest: &PathBuf) -> Result<(), String> {
    if !src.exists() || !src.is_dir() {
        return Err(format!("Source restore directory does not exist: {}", src.display()));
    }
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    let staging_backup = dest.with_file_name(format!(
        "{}.pre_restore_bak",
        dest.file_name().and_then(|s| s.to_str()).unwrap_or("SavedArks")
    ));
    if staging_backup.exists() {
        std::fs::remove_dir_all(&staging_backup).map_err(|e| e.to_string())?;
    }

    let had_existing = dest.exists();
    if had_existing {
        std::fs::rename(dest, &staging_backup)
            .map_err(|e| format!("Failed to stage existing save folder before restore: {}", e))?;
    }

    if let Err(err) = copy_dir_recursive(src, dest) {
        let _ = std::fs::remove_dir_all(dest);
        if had_existing && staging_backup.exists() {
            let _ = std::fs::rename(&staging_backup, dest);
        }
        return Err(format!("Failed during restore (rolled back original files): {}", err));
    }

    if had_existing && staging_backup.exists() {
        let _ = std::fs::remove_dir_all(&staging_backup);
    }

    Ok(())
}

#[tauri::command]
pub async fn delete_ase_backup(backup_id: i64, state: State<'_, AppState>) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;

    let path: String = conn.query_row(
        "SELECT path FROM ase_backups WHERE id = ?1",
        [backup_id], |row| row.get(0),
    ).map_err(|e| e.to_string())?;

    let backup_dir = PathBuf::from(&path);
    if backup_dir.exists() {
        std::fs::remove_dir_all(&backup_dir).map_err(|e| e.to_string())?;
    }

    conn.execute("DELETE FROM ase_backups WHERE id = ?1", [backup_id])
        .map_err(|e| e.to_string())?;

    Ok(())
}

/// Recursively copy a directory
fn copy_dir_recursive(src: &PathBuf, dest: &PathBuf) -> Result<(), String> {
    std::fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    for entry in std::fs::read_dir(src).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let dest_path = dest.join(entry.file_name());
        if entry.path().is_dir() {
            copy_dir_recursive(&entry.path(), &dest_path)?;
        } else {
            std::fs::copy(entry.path(), &dest_path).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Calculate total size of a directory recursively
fn dir_size(path: &PathBuf) -> u64 {
    let mut total = 0u64;
    if let Ok(entries) = std::fs::read_dir(path) {
        for entry in entries.flatten() {
            if entry.path().is_dir() {
                total += dir_size(&entry.path());
            } else if let Ok(meta) = entry.metadata() {
                total += meta.len();
            }
        }
    }
    total
}

#[cfg(test)]
mod tests {
    use super::restore_dir_staged;

    #[test]
    fn restore_dir_staged_replaces_target_and_fails_safely_on_missing_src() {
        let root = std::env::temp_dir().join(format!("ase_backup_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let src = root.join("backup_src");
        let target = root.join("live_target");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::create_dir_all(&target).unwrap();
        std::fs::write(src.join("TheIsland.ark"), b"restored-save").unwrap();
        std::fs::write(target.join("TheIsland.ark"), b"old-save").unwrap();
        std::fs::write(target.join("stale.tmp"), b"stale").unwrap();

        restore_dir_staged(&src, &target).unwrap();
        assert_eq!(std::fs::read(target.join("TheIsland.ark")).unwrap(), b"restored-save");
        assert!(!target.join("stale.tmp").exists());

        // Missing source must fail before touching existing target
        let missing = root.join("does_not_exist");
        assert!(restore_dir_staged(&missing, &target).is_err());
        assert_eq!(std::fs::read(target.join("TheIsland.ark")).unwrap(), b"restored-save");

        let _ = std::fs::remove_dir_all(&root);
    }
}
