use crate::services::cloud_backup::{
    build_operator, CloudBackupConfig, CloudBackupService, CloudConnectionResult,
    CloudRemoteEntry, CloudUploadResult,
};
use crate::AppState;
use std::path::PathBuf;
use tauri::State;

#[tauri::command]
pub async fn get_cloud_backup_config(
    state: State<'_, AppState>,
) -> Result<CloudBackupConfig, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    Ok(CloudBackupService::load_config(&conn))
}

#[tauri::command]
pub async fn save_cloud_backup_config(
    state: State<'_, AppState>,
    config: CloudBackupConfig,
) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    CloudBackupService::save_config(&conn, &config)
}

#[tauri::command]
pub async fn test_cloud_backup_connection(
    config: CloudBackupConfig,
) -> Result<CloudConnectionResult, String> {
    CloudBackupService::test_connection(&config).await
}

#[tauri::command]
pub async fn upload_backup_to_cloud(
    state: State<'_, AppState>,
    backup_id: i64,
    server_type: Option<String>,
) -> Result<CloudUploadResult, String> {
    let is_ase = server_type
        .as_deref()
        .map(|s| s.eq_ignore_ascii_case("ASE"))
        .unwrap_or(false);

    let (config, server_id, local_path): (CloudBackupConfig, i64, PathBuf) = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        let cfg = CloudBackupService::load_config(&conn);

        let (sid, path_str): (i64, String) = if is_ase {
            conn.query_row(
                "SELECT server_id, path FROM ase_backups WHERE id = ?1",
                [backup_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|e| format!("ASE backup not found: {}", e))?
        } else {
            conn.query_row(
                "SELECT server_id, file_path FROM backups WHERE id = ?1",
                [backup_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|e| format!("Backup not found: {}", e))?
        };
        (cfg, sid, PathBuf::from(path_str))
    };

    if local_path.is_dir() {
        return Err("ASE folder backups must be archived as a .zip file before cloud upload".to_string());
    }

    CloudBackupService::upload_backup(&config, &local_path, server_id).await
}

#[tauri::command]
pub async fn list_cloud_backups(
    state: State<'_, AppState>,
    server_id: Option<i64>,
) -> Result<Vec<CloudRemoteEntry>, String> {
    let config = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        CloudBackupService::load_config(&conn)
    };
    let op = build_operator(&config)?;
    let prefix = server_id.map(|id| format!("server_{}", id));
    CloudBackupService::list_remote_with_operator(&op, prefix.as_deref()).await
}

#[tauri::command]
pub async fn download_cloud_backup(
    state: State<'_, AppState>,
    remote_key: String,
    server_id: i64,
) -> Result<String, String> {
    let (config, dest_dir) = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        let cfg = CloudBackupService::load_config(&conn);

        let custom_dir: Option<String> = conn
            .query_row(
                "SELECT custom_backup_dir FROM backup_policies WHERE server_id = ?1",
                [server_id],
                |row| row.get(0),
            )
            .unwrap_or(None);

        let root_backup_dir = match custom_dir {
            Some(d) if !d.trim().is_empty() => PathBuf::from(d),
            _ => crate::platform::Platform::default_backup_dir(),
        };
        (
            cfg,
            crate::services::backup_service::BackupService::get_backup_dir(
                &root_backup_dir,
                server_id,
            ),
        )
    };

    let base_name = remote_key
        .rsplit('/')
        .next()
        .unwrap_or("cloud_backup.zip")
        .trim_end_matches(".arkcb");
    let safe_name = if base_name.ends_with(".zip") {
        base_name.to_string()
    } else {
        format!("{}.zip", base_name)
    };
    let dest_path = dest_dir.join(&safe_name);

    let op = build_operator(&config)?;
    let size = CloudBackupService::download_backup_with_operator(
        &op,
        &remote_key,
        &dest_path,
        config.encryption_passphrase.as_deref(),
    )
    .await?;

    // Register downloaded local backup into SQLite so it appears in Backups list immediately
    let dest_str = dest_path.to_string_lossy().to_string();
    if let Ok(db) = state.db.lock() {
        if let Ok(conn) = db.get_connection() {
            let now = chrono::Local::now().to_rfc3339();
            let _ = conn.execute(
                "INSERT INTO backups (server_id, backup_type, file_path, size, includes_configs, includes_mods, includes_saves, includes_cluster, verified, created_at, label)
                 VALUES (?1, 'manual', ?2, ?3, 1, 0, 1, 0, 1, ?4, 'Cloud Restore')",
                rusqlite::params![server_id, dest_str, size as i64, now],
            );
        }
    }

    Ok(dest_str)
}
