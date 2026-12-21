use crate::ase::ini_parser::IniDocument;
use crate::models::{Cluster, ClusterStatus, ServerStatus, ServerStatusInfo};
use crate::AppState;
use serde::Serialize;
use std::path::PathBuf;
use tauri::State;

#[tauri::command]
pub async fn create_ase_cluster(
    state: State<'_, AppState>,
    name: String,
    server_ids: Vec<i64>,
    cluster_dir: Option<String>,
) -> Result<Cluster, String> {
    println!(
        "🔗 Creating cluster: {} with {} ase_servers",
        name,
        server_ids.len()
    );

    let trimmed_name = name.trim().to_string();
    if trimmed_name.is_empty() {
        return Err("Cluster name cannot be empty".to_string());
    }

    // Check if cluster name matches existing one
    {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        let exists: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM ase_clusters WHERE name = ?1)",
                [&trimmed_name],
                |row| row.get(0),
            )
            .unwrap_or(false);

        if exists {
            return Err(format!("Cluster with name '{}' already exists", trimmed_name));
        }
    }

    // Determine the cluster directory path
    let cluster_dir = match &cluster_dir {
        Some(p) if !p.trim().is_empty() => {
            // Validate the custom path
            let validation = validate_path(p);
            if !validation.valid {
                return Err(validation.error.unwrap_or_else(|| "Invalid path".to_string()));
            }
            p.trim().replace('\\', "/")
        }
        _ => {
            let default_root = crate::platform::Platform::default_ase_cluster_dir();
            let sanitized_name = trimmed_name.replace(' ', "_");
            let target = format!("{}/{}", default_root.to_string_lossy().replace('\\', "/"), sanitized_name);
            if std::fs::create_dir_all(&target).is_err() {
                let fallback_root = crate::platform::Platform::fallback_ase_cluster_dir();
                let fallback_path: String = format!("{}/{}", fallback_root.to_string_lossy().replace('\\', "/"), sanitized_name);
                fallback_path
            } else {
                target
            }
        }
    };

    let dir_existed_before = std::path::Path::new(&cluster_dir).exists();

    // Create the cluster directory
    if let Err(e) = std::fs::create_dir_all(&cluster_dir) {
        return Err(format!(
            "Failed to create cluster directory '{}': {}. Please specify a writable folder using Browse.",
            cluster_dir, e
        ));
    }

    // Perform DB operations in a transaction
    let cluster_id: i64 = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let mut conn = db.get_connection().map_err(|e| e.to_string())?;

        // Start transaction
        let tx = conn.transaction().map_err(|e| e.to_string())?;

        // 1. Insert into database
        let cid = match tx.execute(
            "INSERT INTO ase_clusters (name, cluster_dir) VALUES (?1, ?2)",
            rusqlite::params![trimmed_name, cluster_dir],
        ) {
            Ok(_) => tx.last_insert_rowid(),
            Err(e) => {
                if !dir_existed_before {
                    let _ = std::fs::remove_dir_all(&cluster_dir);
                }
                return Err(format!("Database error (insert cluster): {}", e));
            }
        };

        // 2. Link ase_servers to cluster
        let mut ini_backups = Vec::new();
        for server_id in &server_ids {
            // Insert into ase_cluster_servers junction table
            if let Err(e) = tx.execute(
                "INSERT OR REPLACE INTO ase_cluster_servers (cluster_id, server_id) VALUES (?1, ?2)",
                rusqlite::params![cid, server_id],
            ) {
                crate::commands::cluster::restore_file_snapshots(ini_backups);
                if !dir_existed_before {
                    let _ = std::fs::remove_dir_all(&cluster_dir);
                }
                return Err(format!("Database error (link server {}): {}", server_id, e));
            }

            // Set cluster_id on the server
            if let Err(e) = tx.execute(
                "UPDATE ase_servers SET cluster_id = ?1 WHERE id = ?2",
                rusqlite::params![cid, server_id],
            ) {
                crate::commands::cluster::restore_file_snapshots(ini_backups);
                if !dir_existed_before {
                    let _ = std::fs::remove_dir_all(&cluster_dir);
                }
                return Err(format!(
                    "Database error (update server {}): {}",
                    server_id, e
                ));
            }

            // Update server's GameUserSettings.ini with ClusterDirOverride
            if let Ok(install_path) = tx.query_row::<String, _, _>(
                "SELECT install_path FROM ase_servers WHERE id = ?1",
                [server_id],
                |row| row.get(0),
            ) {
                match update_ase_cluster_config(&install_path, &cluster_dir) {
                    Ok(snaps) => ini_backups.extend(snaps),
                    Err(e) => {
                        crate::commands::cluster::restore_file_snapshots(ini_backups);
                        if !dir_existed_before {
                            let _ = std::fs::remove_dir_all(&cluster_dir);
                        }
                        return Err(format!("Failed to update ASE cluster INI for server {}: {}", server_id, e));
                    }
                }
            }
        }

        // Commit transaction
        if let Err(e) = tx.commit() {
            crate::commands::cluster::restore_file_snapshots(ini_backups);
            if !dir_existed_before {
                let _ = std::fs::remove_dir_all(&cluster_dir);
            }
            return Err(format!("Failed to commit transaction: {}", e));
        }

        cid
    };

    let cluster = Cluster {
        id: cluster_id,
        name: trimmed_name,
        cluster_path: PathBuf::from(&cluster_dir),
        server_ids,
        cluster_id_string: None,
        created_at: chrono::Local::now().to_rfc3339(),
    };

    println!("  ✅ Cluster created: ID {}", cluster_id);
    Ok(cluster)
}

#[tauri::command]
pub async fn update_ase_cluster(
    state: State<'_, AppState>,
    cluster_id: i64,
    name: Option<String>,
    new_path: Option<String>,
    move_data: Option<bool>,
) -> Result<(), String> {
    println!("✏️ Updating cluster: {}", cluster_id);

    // Read current cluster info
    let (current_name, current_path): (String, String) = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT name, cluster_dir FROM ase_clusters WHERE id = ?1",
            [cluster_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|e| format!("Cluster not found: {}", e))?
    };

    // Update name if provided
    if let Some(ref new_name) = name {
        if !new_name.trim().is_empty() && new_name.trim() != current_name {
            let db = state.db.lock().map_err(|e| e.to_string())?;
            let conn = db.get_connection().map_err(|e| e.to_string())?;
            conn.execute(
                "UPDATE ase_clusters SET name = ?1 WHERE id = ?2",
                rusqlite::params![new_name.trim(), cluster_id],
            )
            .map_err(|e| e.to_string())?;
            println!(
                "  📝 Cluster renamed: '{}' → '{}'",
                current_name,
                new_name.trim()
            );
        }
    }

    // Update path if provided
    if let Some(ref path) = new_path {
        let normalized = path.trim().replace('\\', "/");
        if !normalized.is_empty() && normalized != current_path {
            // Validate new path
            let validation = validate_path(&normalized);
            if !validation.valid {
                return Err(validation.error.unwrap_or("Invalid path".to_string()));
            }

            // Ensure new directory exists
            std::fs::create_dir_all(&normalized)
                .map_err(|e| format!("Failed to create new cluster directory: {}", e))?;

            // Optionally move data from old path to new path
            if move_data.unwrap_or(false) {
                move_cluster_data(&current_path, &normalized)?;
            }

            // Update DB
            {
                let db = state.db.lock().map_err(|e| e.to_string())?;
                let conn = db.get_connection().map_err(|e| e.to_string())?;
                conn.execute(
                    "UPDATE ase_clusters SET cluster_dir = ?1 WHERE id = ?2",
                    rusqlite::params![normalized, cluster_id],
                )
                .map_err(|e| e.to_string())?;
            }

            // Update ClusterDirOverride in all linked ase_servers
            {
                let db = state.db.lock().map_err(|e| e.to_string())?;
                let conn = db.get_connection().map_err(|e| e.to_string())?;
                let mut stmt = conn
                    .prepare(
                        "SELECT s.install_path FROM ase_servers s
                         INNER JOIN ase_cluster_servers cs ON s.id = cs.server_id
                         WHERE cs.cluster_id = ?1",
                    )
                    .map_err(|e| e.to_string())?;

                let paths: Vec<String> = stmt
                    .query_map([cluster_id], |row| row.get(0))
                    .map_err(|e| e.to_string())?
                    .filter_map(|r| r.ok())
                    .collect();

                let mut ini_backups = Vec::new();
                for install_path in paths {
                    match update_ase_cluster_config(&install_path, &normalized) {
                        Ok(snaps) => ini_backups.extend(snaps),
                        Err(e) => {
                            crate::commands::cluster::restore_file_snapshots(ini_backups);
                            return Err(format!(
                                "Failed to update ASE ClusterDirOverride for {}: {}",
                                install_path, e
                            ));
                        }
                    }
                }
            }

            println!(
                "  📁 Cluster path changed: '{}' → '{}'",
                current_path, normalized
            );
        }
    }

    println!("  ✅ Cluster {} updated", cluster_id);
    Ok(())
}

#[tauri::command]
pub async fn get_ase_clusters(state: State<'_, AppState>) -> Result<Vec<Cluster>, String> {
    println!("📋 Getting all ase_clusters");

    let ase_clusters = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;

        let mut stmt = conn
            .prepare("SELECT id, name, cluster_dir, created_at FROM ase_clusters")
            .map_err(|e| e.to_string())?;

        let cluster_iter = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                ))
            })
            .map_err(|e| e.to_string())?;

        let mut ase_clusters = Vec::new();
        for cluster_result in cluster_iter {
            if let Ok((id, name, cluster_dir, created_at)) = cluster_result {
                // Get linked server IDs
                let server_ids: Vec<i64> = conn
                    .prepare("SELECT server_id FROM ase_cluster_servers WHERE cluster_id = ?1")
                    .map_err(|e| e.to_string())?
                    .query_map([id], |row| row.get(0))
                    .map_err(|e| e.to_string())?
                    .filter_map(|r| r.ok())
                    .collect();

                ase_clusters.push(Cluster {
                    id,
                    name,
                    cluster_path: PathBuf::from(cluster_dir),
                    server_ids,
                    cluster_id_string: None,
                    created_at,
                });
            }
        }
        ase_clusters
    };

    println!("  Found {} ase_clusters", ase_clusters.len());
    Ok(ase_clusters)
}

#[tauri::command]
pub async fn delete_ase_cluster(state: State<'_, AppState>, cluster_id: i64) -> Result<(), String> {
    println!("🗑️ Deleting cluster: {}", cluster_id);

    let db = state.db.lock().map_err(|e| e.to_string())?;
    // We need a mutable connection for transaction
    let mut conn = db.get_connection().map_err(|e| e.to_string())?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;

    // Clear cluster_id on linked ase_servers (use empty string, not NULL — column is NOT NULL)
    if let Err(e) = tx.execute(
        "UPDATE ase_servers SET cluster_id = '' WHERE cluster_id = ?1",
        [cluster_id.to_string()],
    ) {
        return Err(format!("Failed to unlink ase_servers: {}", e));
    }

    // Remove cluster-server links
    if let Err(e) = tx.execute(
        "DELETE FROM ase_cluster_servers WHERE cluster_id = ?1",
        [cluster_id],
    ) {
        return Err(format!("Failed to remove server links: {}", e));
    }

    // Remove cluster
    match tx.execute("DELETE FROM ase_clusters WHERE id = ?1", [cluster_id]) {
        Ok(0) => return Err("Cluster not found".to_string()),
        Ok(_) => (),
        Err(e) => return Err(format!("Failed to delete cluster record: {}", e)),
    }

    tx.commit()
        .map_err(|e| format!("Failed to commit transaction: {}", e))?;

    println!("  ✅ Cluster deleted");
    Ok(())
}

#[tauri::command]
pub async fn add_ase_server_to_cluster(
    state: State<'_, AppState>,
    cluster_id: i64,
    server_id: i64,
) -> Result<(), String> {
    println!("➕ Adding server {} to cluster {}", server_id, cluster_id);

    let (cluster_dir, install_path) = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        conn.query_row::<(String, String), _, _>(
            "SELECT c.cluster_dir, s.install_path FROM ase_clusters c, ase_servers s WHERE c.id = ?1 AND s.id = ?2",
            rusqlite::params![cluster_id, server_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|e| format!("ASE cluster or server not found: {}", e))?
    };

    let ini_backups = update_ase_cluster_config(&install_path, &cluster_dir)?;

    let commit_res = (|| -> Result<(), String> {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let mut conn = db.get_connection().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT OR REPLACE INTO ase_cluster_servers (cluster_id, server_id) VALUES (?1, ?2)",
            rusqlite::params![cluster_id, server_id],
        )
        .map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE ase_servers SET cluster_id = ?1 WHERE id = ?2",
            rusqlite::params![cluster_id, server_id],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())
    })();

    if let Err(e) = commit_res {
        crate::commands::cluster::restore_file_snapshots(ini_backups);
        return Err(e);
    }

    println!("  ✅ Server {} added to cluster {}", server_id, cluster_id);
    Ok(())
}

#[tauri::command]
pub async fn remove_ase_server_from_cluster(
    state: State<'_, AppState>,
    cluster_id: i64,
    server_id: i64,
) -> Result<(), String> {
    println!(
        "➖ Removing server {} from cluster {}",
        server_id, cluster_id
    );

    let paths_opt: Option<(String, String)> = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT c.cluster_dir, s.install_path FROM ase_clusters c, ase_servers s WHERE c.id = ?1 AND s.id = ?2",
            rusqlite::params![cluster_id, server_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .ok()
    };

    let ini_backups = if let Some((cluster_dir, install_path)) = paths_opt {
        remove_ase_cluster_override(&install_path, Some(&cluster_dir))?
    } else {
        Vec::new()
    };

    let commit_res = (|| -> Result<(), String> {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let mut conn = db.get_connection().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        tx.execute(
            "DELETE FROM ase_cluster_servers WHERE cluster_id = ?1 AND server_id = ?2",
            rusqlite::params![cluster_id, server_id],
        )
        .map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE ase_servers SET cluster_id = '' WHERE id = ?1 AND cluster_id = ?2",
            rusqlite::params![server_id, cluster_id.to_string()],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())
    })();

    if let Err(e) = commit_res {
        crate::commands::cluster::restore_file_snapshots(ini_backups);
        return Err(e);
    }

    println!(
        "  ✅ Server {} removed from cluster {}",
        server_id, cluster_id
    );
    Ok(())
}

// ── Path Validation ────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize)]
pub struct PathValidation {
    pub valid: bool,
    pub error: Option<String>,
}

#[tauri::command]
pub async fn validate_cluster_dir(path: String) -> Result<PathValidation, String> {
    Ok(validate_path(&path))
}

fn validate_path(path: &str) -> PathValidation {
    let path = path.trim();
    if path.is_empty() {
        return PathValidation {
            valid: false,
            error: Some("Path cannot be empty".to_string()),
        };
    }

    let p = PathBuf::from(path);

    // Check for obviously invalid / restricted paths
    let normalized = path.replace('\\', "/").to_lowercase();
    let restricted = ["/windows/", "/system32", "/program files/", "/programdata/"];
    for r in &restricted {
        if normalized.contains(r) {
            return PathValidation {
                valid: false,
                error: Some(format!("Cannot use restricted system directory: {}", r)),
            };
        }
    }

    // If path exists, check it's a directory and writable
    if p.exists() {
        if !p.is_dir() {
            return PathValidation {
                valid: false,
                error: Some("Path exists but is not a directory".to_string()),
            };
        }
        // Test write by creating a temp file
        let test_file = p.join(".asm_test_write");
        match std::fs::write(&test_file, "test") {
            Ok(_) => {
                let _ = std::fs::remove_file(&test_file);
            }
            Err(e) => {
                return PathValidation {
                    valid: false,
                    error: Some(format!("Directory is not writable: {}", e)),
                };
            }
        }
    }
    // If path doesn't exist, check that the parent exists or can be created
    else if let Some(parent) = p.parent() {
        if !parent.exists() {
            // Try to determine if the path looks valid (has a drive letter etc)
            if cfg!(windows) && !path.contains(':') {
                return PathValidation {
                    valid: false,
                    error: Some("Path must include a drive letter (e.g. D:\\ase_clusters)".to_string()),
                };
            }
        }
    }

    PathValidation {
        valid: true,
        error: None,
    }
}

// ── Data Migration ─────────────────────────────────────────────────────

fn move_cluster_data(old_path: &str, new_path: &str) -> Result<(), String> {
    let old = PathBuf::from(old_path);
    let new = PathBuf::from(new_path);

    if !old.exists() {
        println!("  ℹ️ Old cluster path does not exist, nothing to move");
        return Ok(());
    }

    // Create destination
    std::fs::create_dir_all(&new).map_err(|e| format!("Failed to create destination: {}", e))?;

    // Copy all files/directories from old to new
    let entries =
        std::fs::read_dir(&old).map_err(|e| format!("Failed to read source directory: {}", e))?;

    for entry in entries {
        let entry = entry.map_err(|e| format!("Failed to read entry: {}", e))?;
        let src = entry.path();
        let dst = new.join(entry.file_name());

        if src.is_dir() {
            copy_dir_recursive(&src, &dst)?;
        } else {
            std::fs::copy(&src, &dst).map_err(|e| {
                format!(
                    "Failed to copy file {} → {}: {}",
                    src.display(),
                    dst.display(),
                    e
                )
            })?;
        }
    }

    println!("  📦 Cluster data moved: {} → {}", old_path, new_path);
    Ok(())
}

fn copy_dir_recursive(src: &PathBuf, dst: &PathBuf) -> Result<(), String> {
    std::fs::create_dir_all(dst)
        .map_err(|e| format!("Failed to create dir {}: {}", dst.display(), e))?;

    for entry in
        std::fs::read_dir(src).map_err(|e| format!("Failed to read {}: {}", src.display(), e))?
    {
        let entry = entry.map_err(|e| e.to_string())?;
        let child_src = entry.path();
        let child_dst = dst.join(entry.file_name());

        if child_src.is_dir() {
            copy_dir_recursive(&child_src, &child_dst)?;
        } else {
            std::fs::copy(&child_src, &child_dst).map_err(|e| {
                format!(
                    "Failed to copy {} → {}: {}",
                    child_src.display(),
                    child_dst.display(),
                    e
                )
            })?;
        }
    }
    Ok(())
}

// ── Config Helpers ─────────────────────────────────────────────────────

/// Update GameUserSettings.ini atomically with ClusterDirOverride and verify read-back
fn update_ase_cluster_config(
    install_path: &str,
    cluster_dir: &str,
) -> Result<Vec<(PathBuf, Option<Vec<u8>>)>, String> {
    let candidate_dirs = [
        PathBuf::from(install_path).join("ShooterGame").join("Saved").join("Config").join("WindowsServer"),
        PathBuf::from(install_path).join("ShooterGame").join("Saved").join("Config").join("Windows"),
    ];

    let mut backups = Vec::new();
    for dir in &candidate_dirs {
        let config_path = dir.join("GameUserSettings.ini");
        if dir.exists() || config_path.exists() {
            let content = if config_path.exists() {
                crate::services::ini_parser::IniParser::read_file_to_string(&config_path)
                    .map_err(|e| format!("Failed to read {}: {}", config_path.display(), e))?
            } else {
                "[ServerSettings]\n".to_string()
            };
            let updated = crate::commands::cluster::set_cluster_dir_override_text(&content, cluster_dir);
            if updated != content || !config_path.exists() {
                match crate::commands::cluster::write_file_atomic_verified(&config_path, &updated) {
                    Ok(snap) => backups.push(snap),
                    Err(e) => {
                        crate::commands::cluster::restore_file_snapshots(backups);
                        return Err(e);
                    }
                }
                println!("  📝 Updated cluster config for server at {:?}", config_path);
            }
        }
    }
    Ok(backups)
}

fn remove_ase_cluster_override(
    install_path: &str,
    expected_cluster_dir: Option<&str>,
) -> Result<Vec<(PathBuf, Option<Vec<u8>>)>, String> {
    let candidate_dirs = [
        PathBuf::from(install_path).join("ShooterGame").join("Saved").join("Config").join("WindowsServer"),
        PathBuf::from(install_path).join("ShooterGame").join("Saved").join("Config").join("Windows"),
    ];
    let mut backups = Vec::new();
    for dir in &candidate_dirs {
        let config_path = dir.join("GameUserSettings.ini");
        if !config_path.exists() {
            continue;
        }
        let content = crate::services::ini_parser::IniParser::read_file_to_string(&config_path)
            .map_err(|e| format!("Failed to read {}: {}", config_path.display(), e))?;
        let Some(updated) = crate::commands::cluster::strip_cluster_dir_override_text(&content, expected_cluster_dir) else {
            continue;
        };
        match crate::commands::cluster::write_file_atomic_verified(&config_path, &updated) {
            Ok(snap) => backups.push(snap),
            Err(e) => {
                crate::commands::cluster::restore_file_snapshots(backups);
                return Err(e);
            }
        }
        println!("  🧹 Removed ASE ClusterDirOverride at {:?}", config_path);
    }
    Ok(backups)
}

// ── Cluster Status & Operations ────────────────────────────────────────

/// Get the status of all ase_servers in a cluster
#[tauri::command]
pub async fn get_ase_cluster_status(
    state: State<'_, AppState>,
    cluster_id: i64,
) -> Result<ClusterStatus, String> {
    println!("📊 Getting cluster status for {}", cluster_id);

    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;

    // Get cluster info
    let cluster_name: String = conn
        .query_row(
            "SELECT name FROM ase_clusters WHERE id = ?1",
            [cluster_id],
            |row| row.get(0),
        )
        .map_err(|e| format!("Cluster not found: {}", e))?;

    // Get all ase_servers in this cluster
    let mut stmt = conn
        .prepare(
            "SELECT s.id, s.name, s.status FROM ase_servers s
             INNER JOIN ase_cluster_servers cs ON s.id = cs.server_id
             WHERE cs.cluster_id = ?1",
        )
        .map_err(|e| e.to_string())?;

    let server_iter = stmt
        .query_map([cluster_id], |row| {
            let id: i64 = row.get(0)?;
            let name: String = row.get(1)?;
            let status_str: String = row.get(2)?;
            let status = match status_str.as_str() {
                "running" | "online" => ServerStatus::Running,
                "starting" => ServerStatus::Starting,
                "stopped" => ServerStatus::Stopped,
                "crashed" => ServerStatus::Crashed,
                "updating" => ServerStatus::Updating,
                "restarting" => ServerStatus::Restarting,
                _ => ServerStatus::Stopped,
            };
            Ok((id, name, status))
        })
        .map_err(|e| e.to_string())?;

    let mut server_statuses: Vec<ServerStatusInfo> = Vec::new();
    let mut running_servers = 0;
    let total_players = 0;

    for (id, name, status) in server_iter.flatten() {
        if matches!(status, ServerStatus::Running | ServerStatus::Starting) {
            running_servers += 1;
        }
        server_statuses.push(ServerStatusInfo {
            server_id: id,
            server_name: name,
            status,
            player_count: 0,
        });
    }

    let status = ClusterStatus {
        cluster_id,
        cluster_name,
        total_servers: server_statuses.len() as i32,
        running_servers,
        total_players,
        server_statuses,
    };

    println!(
        "  ✅ Cluster has {} ase_servers, {} running",
        status.total_servers, running_servers
    );
    Ok(status)
}

/// Start all ase_servers in a cluster
#[tauri::command]
pub async fn start_ase_cluster(state: State<'_, AppState>, cluster_id: i64) -> Result<(), String> {
    start_ase_cluster_excluding(state, cluster_id, &std::collections::HashSet::new()).await
}

async fn start_ase_cluster_excluding(
    state: State<'_, AppState>,
    cluster_id: i64,
    excluded_ids: &std::collections::HashSet<i64>,
) -> Result<(), String> {
    println!("▶️ Starting all ase_servers in cluster {}", cluster_id);

    // Verify cluster exists
    let _cluster_name: String = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;

        conn.query_row(
            "SELECT name FROM ase_clusters WHERE id = ?1",
            [cluster_id],
            |row| row.get(0),
        )
        .map_err(|e| format!("Cluster not found: {}", e))?
    };

    // Get all server IDs for this cluster that are not already running/starting
    let server_ids: Vec<i64> = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;

        let mut stmt = conn
            .prepare(
                "SELECT DISTINCT s.id
                 FROM ase_servers s
                 LEFT JOIN ase_cluster_servers cs ON s.id = cs.server_id
                 WHERE (cs.cluster_id = ?1 OR s.cluster_id = ?1 OR s.cluster_id = CAST(?1 AS TEXT))
                   AND s.status NOT IN ('running', 'online', 'starting', 'updating', 'restarting')",
            )
            .map_err(|e| e.to_string())?;

        let mut rows = stmt.query([cluster_id]).map_err(|e| e.to_string())?;
        let mut ids = Vec::new();
        while let Some(row) = rows.next().map_err(|e| e.to_string())? {
            if let Ok(id) = row.get::<_, i64>(0) {
                ids.push(id);
            }
        }
        ids
    };

    println!("  🚀 Found {} servers to start in cluster {}", server_ids.len(), cluster_id);

    // Start each server via AseLauncher
    for server_id in server_ids {
        if excluded_ids.contains(&server_id) {
            println!("  ⏭️ Skipping ASE server {} because its stop did not complete", server_id);
            continue;
        }
        println!("  ▶️ Launching ASE server {}...", server_id);
        if let Err(e) = crate::ase::services::launcher::AseLauncher::spawn_server(
            state.app_handle.clone(),
            server_id,
            &state,
            None,
        ).await {
            eprintln!("  ⚠️ Failed to start cluster server {}: {}", server_id, e);
        } else {
            println!("  ✅ Successfully started server {}", server_id);
        }

        // Small delay between starts to prevent overwhelming system CPU/IO
        tokio::time::sleep(std::time::Duration::from_secs(5)).await;
    }

    Ok(())
}

/// Stop all ase_servers in a cluster
#[tauri::command]
pub async fn stop_ase_cluster(state: State<'_, AppState>, cluster_id: i64) -> Result<(), String> {
    println!("⏹️ Stopping all ase_servers in cluster {}", cluster_id);

    let server_ids: Vec<i64> = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;

        let mut stmt = conn
            .prepare(
                "SELECT DISTINCT s.id FROM ase_servers s
                 LEFT JOIN ase_cluster_servers cs ON s.id = cs.server_id
                 WHERE (cs.cluster_id = ?1 OR s.cluster_id = ?1 OR s.cluster_id = CAST(?1 AS TEXT))
                   AND s.status IN ('running', 'online', 'starting', 'restarting')",
            )
            .map_err(|e| e.to_string())?;

        let mut result = Vec::new();
        let mut rows = stmt.query([cluster_id]).map_err(|e| e.to_string())?;
        while let Some(row) = rows.next().map_err(|e| e.to_string())? {
            if let Ok(id) = row.get::<_, i64>(0) {
                result.push(id);
            }
        }
        result
    };

    // Stop each server via AseLauncher and record per-member outcomes
    let mut stop_failures: Vec<(i64, String)> = Vec::new();
    for server_id in server_ids {
        match crate::ase::services::launcher::AseLauncher::stop_server(server_id, &state).await {
            Ok(()) => {
                if state.process_manager.is_running(-server_id) {
                    stop_failures.push((server_id, "ASE process remained running after stop".to_string()));
                } else {
                    println!("  ✅ Stopped server {}", server_id);
                }
            }
            Err(e) => {
                println!("  ⚠️ Failed to stop server {}: {}", server_id, e);
                stop_failures.push((server_id, e));
            }
        }
    }

    if !stop_failures.is_empty() {
        let details = stop_failures
            .into_iter()
            .map(|(id, err)| format!("ASE server #{}: {}", id, err))
            .collect::<Vec<_>>()
            .join("; ");
        return Err(format!("ASE cluster stop incomplete: {}", details));
    }

    Ok(())
}

/// Restart all ase_servers in a cluster, skipping members whose stop did not finish
#[tauri::command]
pub async fn restart_ase_cluster(state: State<'_, AppState>, cluster_id: i64) -> Result<(), String> {
    println!("🔄 Restarting cluster {}", cluster_id);
    let stop_result = stop_ase_cluster(state.clone(), cluster_id).await;

    let mut failed_stop_ids = std::collections::HashSet::new();
    let member_rows: Vec<(i64, String, String)> = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT DISTINCT s.id, s.status, s.install_path FROM ase_servers s
                 LEFT JOIN ase_cluster_servers cs ON s.id = cs.server_id
                 WHERE cs.cluster_id = ?1 OR s.cluster_id = ?1 OR s.cluster_id = CAST(?1 AS TEXT)",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([cluster_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .map_err(|e| e.to_string())?
            .filter_map(Result::ok)
            .collect();
        rows
    };

    for (id, status, install_path) in member_rows {
        let db_running = matches!(status.as_str(), "running" | "online" | "starting" | "restarting");
        let pid_alive = crate::services::process_manager::find_game_server_pid_by_install_path(
            &install_path,
            "ASE",
            None,
            None,
            None,
            None,
        )
        .is_some();
        if state.process_manager.is_running(-id) || db_running || pid_alive {
            failed_stop_ids.insert(id);
        }
    }

    tokio::time::sleep(std::time::Duration::from_secs(3)).await;
    let start_result = start_ase_cluster_excluding(state, cluster_id, &failed_stop_ids).await;

    match (stop_result, start_result) {
        (Ok(()), Ok(())) if failed_stop_ids.is_empty() => Ok(()),
        (stop_res, start_res) => {
            let mut parts = Vec::new();
            if let Err(e) = stop_res {
                parts.push(e);
            }
            if !failed_stop_ids.is_empty() {
                let mut skipped: Vec<i64> = failed_stop_ids.into_iter().collect();
                skipped.sort();
                parts.push(format!("Skipped restart for still-running ASE server(s): {:?}", skipped));
            }
            if let Err(e) = start_res {
                parts.push(format!("Start phase error: {}", e));
            }
            Err(parts.join(" | "))
        }
    }
}

/// Toggle cross-server chat for a cluster
/// EXPERIMENTAL FEATURE
#[tauri::command]
pub async fn toggle_ase_cluster_cross_chat(
    state: State<'_, AppState>,
    cluster_id: i64,
    enabled: bool,
) -> Result<(), String> {
    println!(
        "💬 {} cross-chat for cluster {}",
        if enabled { "Enabling" } else { "Disabling" },
        cluster_id
    );

    // Use negative signed key (-cluster_id) so ASE cluster relays never collide with ASA clusters
    let relay_key = -cluster_id.abs();
    if enabled {
        let servers = {
            let db = state.db.lock().map_err(|e| e.to_string())?;
            let conn = db.get_connection().map_err(|e| e.to_string())?;
            let mut stmt = conn
                .prepare(
                    "SELECT id, name, install_path, ip_address, rcon_port, COALESCE(NULLIF(rcon_password, ''), admin_password), map_name
                     FROM ase_servers
                     WHERE cluster_id = ?1 OR CAST(cluster_id AS INTEGER) = ?1
                        OR id IN (SELECT server_id FROM ase_cluster_servers WHERE cluster_id = ?1)",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([cluster_id], |row| {
                    let ip_opt: Option<String> = row.get(3)?;
                    let rcon_addr = ip_opt
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty() && s != "0.0.0.0")
                        .unwrap_or_else(|| "127.0.0.1".to_string());
                    let map_name: String = row.get::<_, Option<String>>(6)?.unwrap_or_default();
                    let display_name = if !map_name.trim().is_empty() {
                        Some(crate::commands::cluster::auto_clean_map_name(&map_name))
                    } else {
                        None
                    };
                    Ok(crate::services::cross_chat::CrossChatServer {
                        server_id: row.get(0)?,
                        server_name: row.get(1)?,
                        display_name,
                        install_path: row.get(2)?,
                        rcon_address: rcon_addr,
                        rcon_port: row.get::<_, i64>(4)? as u16,
                        rcon_password: row.get::<_, Option<String>>(5)?.unwrap_or_default(),
                        is_ase: true,
                    })
                })
                .map_err(|e| e.to_string())?;
            rows.filter_map(Result::ok).collect::<Vec<_>>()
        };

        if !servers.is_empty() {
            state.cross_chat.enable_for_cluster(relay_key, servers.clone()).await?;
            state.cross_chat.clone().start_chat_relay(relay_key, servers).await;
        }
    } else {
        state.cross_chat.disable_for_cluster(relay_key).await?;
    }

    // Commit setting in database only after bridge transition succeeds
    {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        let exists: bool = conn
            .query_row(
                "SELECT COUNT(*) > 0 FROM ase_cluster_settings WHERE cluster_id = ?1 AND key = 'cross_chat_enabled'",
                [cluster_id],
                |row| row.get(0),
            )
            .unwrap_or(false);

        if exists {
            conn.execute(
                "UPDATE ase_cluster_settings SET value = ?1 WHERE cluster_id = ?2 AND key = 'cross_chat_enabled'",
                rusqlite::params![if enabled { "true" } else { "false" }, cluster_id],
            )
            .map_err(|e| e.to_string())?;
        } else {
            conn.execute(
                "INSERT INTO ase_cluster_settings (cluster_id, key, value) VALUES (?1, 'cross_chat_enabled', ?2)",
                rusqlite::params![cluster_id, if enabled { "true" } else { "false" }],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    println!(
        "  ✅ ASE Cross-chat {} for cluster {}",
        if enabled { "enabled" } else { "disabled" },
        cluster_id
    );
    Ok(())
}

/// Get cross-chat status for a cluster
#[tauri::command]
pub async fn get_ase_cluster_cross_chat_status(
    state: State<'_, AppState>,
    cluster_id: i64,
) -> Result<bool, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;

    let enabled: bool = conn
        .query_row(
            "SELECT value = 'true' FROM ase_cluster_settings WHERE cluster_id = ?1 AND key = 'cross_chat_enabled'",
            [cluster_id],
            |row| row.get(0),
        )
        .unwrap_or(false);

    Ok(enabled)
}

// ── Cluster Validation ─────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize)]
pub struct ClusterValidationIssue {
    pub server_id: i64,
    pub server_name: String,
    /// "error" | "warning"
    pub level: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ClusterValidationResult {
    pub cluster_id: i64,
    pub cluster_name: String,
    pub cluster_dir: String,
    pub issues: Vec<ClusterValidationIssue>,
}

#[tauri::command]
pub async fn validate_ase_cluster_configuration(
    state: State<'_, AppState>,
    cluster_id: i64,
) -> Result<ClusterValidationResult, String> {
    println!("🧪 Validating cluster configuration for {}", cluster_id);

    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;

    // Load cluster basic info
    let (cluster_name, raw_cluster_dir): (String, String) = conn
        .query_row(
            "SELECT name, cluster_dir FROM ase_clusters WHERE id = ?1",
            [cluster_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|e| format!("Cluster with ID {} not found in database: {}", cluster_id, e))?;

    let cluster_dir = raw_cluster_dir.clone();

    // Load all ase_servers linked to this cluster (including ports & args)
    #[allow(clippy::type_complexity)]
    let ase_servers: Vec<(i64, String, u16, u16, u16, Option<String>, Option<String>)> = {
        let mut stmt = conn
            .prepare(
                "SELECT DISTINCT s.id, s.name, s.port, s.query_port, s.rcon_port, s.extra_args, s.install_path
                 FROM ase_servers s
                 LEFT JOIN ase_cluster_servers cs ON s.id = cs.server_id
                 WHERE cs.cluster_id = ?1 OR s.cluster_id = ?1 OR s.cluster_id = CAST(?1 AS TEXT)",
            )
            .map_err(|e| format!("Failed to prepare ASE server validation query: {}", e))?;

        let mut rows = stmt.query([cluster_id]).map_err(|e| format!("Failed to execute ASE server validation query: {}", e))?;
        let mut out = Vec::new();
        while let Ok(Some(row)) = rows.next() {
            let id: i64 = row.get(0).unwrap_or(0);
            let name: String = row.get(1).unwrap_or_default();
            let mut port: u16 = row.get(2).unwrap_or(7777);
            let mut query_port: u16 = row.get(3).unwrap_or(27015);
            let rcon_port: u16 = row.get(4).unwrap_or(27020);
            let extra_args: Option<String> = row.get(5).unwrap_or(None);
            let install_path: Option<String> = row.get(6).unwrap_or(None);

            // Fallback: If port or query_port are 7777/27015 default, inspect extra_args for explicit port parameters
            if let Some(ref args) = extra_args {
                for part in args.split_whitespace() {
                    for segment in part.split('?') {
                        let seg_lower = segment.to_lowercase();
                        if let Some(val) = seg_lower.strip_prefix("port=") {
                            if let Ok(p) = val.parse::<u16>() {
                                if p > 0 { port = p; }
                            }
                        } else if let Some(val) = seg_lower.strip_prefix("queryport=") {
                            if let Ok(qp) = val.parse::<u16>() {
                                if qp > 0 { query_port = qp; }
                            }
                        }
                    }
                }
            }

            out.push((id, name, port, query_port, rcon_port, extra_args, install_path));
        }
        out
    };

    let mut issues: Vec<ClusterValidationIssue> = Vec::new();

    if ase_servers.is_empty() {
        issues.push(ClusterValidationIssue {
            server_id: 0,
            server_name: cluster_name.clone(),
            level: "warning".to_string(),
            message: "No servers are currently linked to this cluster.".to_string(),
        });
    }

    // 1) Validate cluster path itself (existence + permissions)
    let path_validation = validate_path(&cluster_dir);
    if !path_validation.valid {
        issues.push(ClusterValidationIssue {
            server_id: 0,
            server_name: cluster_name.clone(),
            level: "error".to_string(),
            message: path_validation
                .error
                .unwrap_or_else(|| "Cluster directory is invalid or not writable".to_string()),
        });
    }

    // 2) Port uniqueness within this cluster
    use std::collections::HashMap;
    let mut game_ports: HashMap<u16, i64> = HashMap::new();
    let mut query_ports: HashMap<u16, i64> = HashMap::new();
    let mut rcon_ports: HashMap<u16, i64> = HashMap::new();

    for (server_id, server_name, game_port, query_port, rcon_port, custom_args, install_path) in
        &ase_servers
    {
        // Game port
        if let Some(existing) = game_ports.insert(*game_port, *server_id) {
            issues.push(ClusterValidationIssue {
                server_id: *server_id,
                server_name: server_name.clone(),
                level: "error".to_string(),
                message: format!(
                    "Game Port {} is also used by server ID {} in this cluster",
                    game_port, existing
                ),
            });
        }

        // Query port
        if let Some(existing) = query_ports.insert(*query_port, *server_id) {
            issues.push(ClusterValidationIssue {
                server_id: *server_id,
                server_name: server_name.clone(),
                level: "error".to_string(),
                message: format!(
                    "Query Port {} is also used by server ID {} in this cluster",
                    query_port, existing
                ),
            });
        }

        // RCON port
        if let Some(existing) = rcon_ports.insert(*rcon_port, *server_id) {
            issues.push(ClusterValidationIssue {
                server_id: *server_id,
                server_name: server_name.clone(),
                level: "error".to_string(),
                message: format!(
                    "RCON Port {} is also used by server ID {} in this cluster",
                    rcon_port, existing
                ),
            });
        }

        // 3) Check for custom args overriding cluster flags incorrectly
        if let Some(args) = custom_args {
            let lowered = args.to_lowercase();

            if lowered.contains("-clusterid") && !lowered.contains(&cluster_name.to_lowercase()) {
                issues.push(ClusterValidationIssue {
                    server_id: *server_id,
                    server_name: server_name.clone(),
                    level: "warning".to_string(),
                    message: "Custom launch arguments contain a manual -clusterid that may override the manager's value"
                        .to_string(),
                });
            }

            if lowered.contains("-clusterdiroverride")
                && !lowered.contains(&cluster_dir.to_lowercase())
            {
                issues.push(ClusterValidationIssue {
                    server_id: *server_id,
                    server_name: server_name.clone(),
                    level: "warning".to_string(),
                    message:
                        "Custom launch arguments contain a manual -ClusterDirOverride that may override the manager's value"
                            .to_string(),
                });
            }
        }

        // 4) Ensure GameUserSettings.ini has matching ClusterDirOverride (with auto-repair)
        if let Some(install_path) = install_path {
            let candidate_paths = [
                PathBuf::from(install_path).join("ShooterGame").join("Saved").join("Config").join("WindowsServer").join("GameUserSettings.ini"),
                PathBuf::from(install_path).join("ShooterGame").join("Saved").join("Config").join("Windows").join("GameUserSettings.ini"),
                PathBuf::from(install_path).join("ShooterGame").join("Saved").join("Config").join("LinuxServer").join("GameUserSettings.ini"),
            ];

            let mut matched_ini = None;
            for cp in &candidate_paths {
                if cp.exists() {
                    matched_ini = Some(cp.clone());
                    break;
                }
            }

            let ini_path = matched_ini.unwrap_or_else(|| candidate_paths[0].clone());

            if let Ok(content) = crate::services::ini_parser::IniParser::read_file_to_string(&ini_path) {
                let mut doc = IniDocument::parse(&content);
                let current_override: Option<String> = doc.get_value("ServerSettings", "ClusterDirOverride")
                    .map(|s| s.to_string())
                    .or_else(|| {
                        for line in content.lines() {
                            let trimmed = line.trim();
                            if let Some((k, v)) = trimmed.split_once('=') {
                                if k.trim().eq_ignore_ascii_case("ClusterDirOverride") {
                                    return Some(v.trim().to_string());
                                }
                            }
                        }
                        None
                    });

                let norm_cluster_dir = cluster_dir.replace('\\', "/").trim_end_matches('/').to_lowercase();

                match current_override {
                    Some(val) => {
                        let norm_val = val.replace('\\', "/").trim_end_matches('/').to_lowercase();
                        if norm_val != norm_cluster_dir {
                            // Auto-correct to match the configured cluster dir
                            doc.set_value("ServerSettings", "ClusterDirOverride", &cluster_dir);
                            if crate::commands::cluster::write_file_atomic_verified(&ini_path, &doc.serialize()).is_ok() {
                                log::info!("Auto-corrected ClusterDirOverride in {:?}", ini_path);
                            } else {
                                issues.push(ClusterValidationIssue {
                                    server_id: *server_id,
                                    server_name: server_name.clone(),
                                    level: "warning".to_string(),
                                    message: format!(
                                        "GameUserSettings.ini ClusterDirOverride ({}) does not match cluster path ({})",
                                        val.trim(),
                                        cluster_dir
                                    ),
                                });
                            }
                        }
                    }
                    None => {
                        // Auto-inject missing ClusterDirOverride into GameUserSettings.ini
                        doc.set_value("ServerSettings", "ClusterDirOverride", &cluster_dir);
                        if crate::commands::cluster::write_file_atomic_verified(&ini_path, &doc.serialize()).is_ok() {
                            log::info!("Auto-injected missing ClusterDirOverride into {:?}", ini_path);
                        } else {
                            issues.push(ClusterValidationIssue {
                                server_id: *server_id,
                                server_name: server_name.clone(),
                                level: "warning".to_string(),
                                message:
                                    "GameUserSettings.ini is missing ClusterDirOverride entry; failed to auto-inject"
                                        .to_string(),
                            });
                        }
                    }
                }
            } else {
                // If the INI file does not exist yet, attempt to create it with ClusterDirOverride
                if let Some(parent) = ini_path.parent() {
                    let _ = std::fs::create_dir_all(parent);
                }
                let mut doc = IniDocument::new();
                doc.set_value("ServerSettings", "ClusterDirOverride", &cluster_dir);
                if crate::commands::cluster::write_file_atomic_verified(&ini_path, &doc.serialize()).is_ok() {
                    log::info!("Created initial GameUserSettings.ini with ClusterDirOverride at {:?}", ini_path);
                } else {
                    issues.push(ClusterValidationIssue {
                        server_id: *server_id,
                        server_name: server_name.clone(),
                        level: "warning".to_string(),
                        message: "Could not read or initialize GameUserSettings.ini to verify ClusterDirOverride"
                            .to_string(),
                    });
                }
            }
        }
    }

    let result = ClusterValidationResult {
        cluster_id,
        cluster_name,
        cluster_dir,
        issues,
    };

    Ok(result)
}




