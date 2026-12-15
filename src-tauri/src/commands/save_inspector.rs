use crate::services::save_inspector::{
    self, BackupSaveEntry, SaveInspectSummary,
};
use crate::AppState;
use std::path::PathBuf;
use tauri::State;

#[tauri::command]
pub async fn inspect_server_saves(
    state: State<'_, AppState>,
    server_id: i64,
    server_type: Option<String>,
) -> Result<SaveInspectSummary, String> {
    let is_ase = server_type
        .as_deref()
        .map(|s| s.eq_ignore_ascii_case("ASE"))
        .unwrap_or(false);
    let table = if is_ase { "ase_servers" } else { "servers" };

    let install_path: PathBuf = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        let p: String = conn
            .query_row(
                &format!("SELECT install_path FROM {} WHERE id = ?1", table),
                [server_id],
                |row| row.get(0),
            )
            .map_err(|e| format!("Server not found: {}", e))?;
        PathBuf::from(p)
    };

    tokio::task::spawn_blocking(move || save_inspector::inspect_saved_dir(&install_path))
        .await
        .map_err(|e| format!("Save inspection worker failed: {}", e))?
}

#[tauri::command]
pub async fn list_backup_save_entries(
    state: State<'_, AppState>,
    backup_id: i64,
) -> Result<Vec<BackupSaveEntry>, String> {
    let zip_path: PathBuf = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        let p: String = conn
            .query_row(
                "SELECT file_path FROM backups WHERE id = ?1",
                [backup_id],
                |row| row.get(0),
            )
            .map_err(|e| format!("Backup not found: {}", e))?;
        PathBuf::from(p)
    };

    tokio::task::spawn_blocking(move || save_inspector::list_backup_save_entries(&zip_path))
        .await
        .map_err(|e| format!("Archive inspection worker failed: {}", e))?
}

#[tauri::command]
pub async fn restore_backup_save_entry(
    state: State<'_, AppState>,
    backup_id: i64,
    server_id: i64,
    entry_path: String,
) -> Result<String, String> {
    let (zip_path, install_path, status): (PathBuf, PathBuf, String) = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        let zip_str: String = conn
            .query_row(
                "SELECT file_path FROM backups WHERE id = ?1",
                [backup_id],
                |row| row.get(0),
            )
            .map_err(|e| format!("Backup not found: {}", e))?;
        let (inst, st): (String, String) = conn
            .query_row(
                "SELECT install_path, status FROM servers WHERE id = ?1",
                [server_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|e| format!("Server not found: {}", e))?;
        (PathBuf::from(zip_str), PathBuf::from(inst), st)
    };

    let normalized_status = status.to_lowercase();
    if normalized_status != "stopped" && normalized_status != "crashed" {
        return Err(format!(
            "Stop the server before restoring an individual save profile/tribe (current status: {})",
            status
        ));
    }

    tokio::task::spawn_blocking(move || {
        save_inspector::restore_single_save_entry(&zip_path, &install_path, &entry_path)
    })
    .await
    .map_err(|e| format!("Granular restore worker failed: {}", e))?
}
