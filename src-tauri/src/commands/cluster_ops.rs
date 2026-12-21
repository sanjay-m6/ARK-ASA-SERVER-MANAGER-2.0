// Cluster Operations Commands (Health Doctor, Settings Sync, Cluster Backup/Restore,
// Rolling Restart Orchestrator, Custom Map Thumbnails, Layout Persistence)

use crate::commands::rcon::RconState;
use crate::services::ini_parser::IniParser;
use crate::AppState;
use base64::{engine::general_purpose::STANDARD as BASE64_STD, Engine};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};
use walkdir::WalkDir;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

// ── Shared helpers ──────────────────────────────────────────────────────────

#[derive(Debug, Clone)]
struct ClusterMeta {
    id: i64,
    name: String,
    cluster_path: String,
    cluster_id_string: String,
    is_ase: bool,
}

#[derive(Debug, Clone)]
struct ClusterServerMeta {
    id: i64,
    name: String,
    install_path: String,
    map_name: String,
    status: String,
    game_port: u16,
    query_port: u16,
    rcon_port: u16,
    #[allow(dead_code)]
    rcon_enabled: bool,
    ip_address: String,
    custom_args: String,
    mods_csv: String,
    crossplay: bool,
}

fn normalize_path_cmp(p: &str) -> String {
    let trimmed = p.trim().trim_matches('"').trim_matches('\'');
    let slashes = trimmed.replace('\\', "/");
    let no_trailing = slashes.trim_end_matches('/');
    if cfg!(windows) {
        no_trailing.to_lowercase()
    } else {
        no_trailing.to_string()
    }
}

fn is_restricted_system_path(path: &str) -> bool {
    let norm = format!("{}/", path.trim().replace('\\', "/").to_lowercase());
    const RESTRICTED: &[&str] = &["/windows/", "/system32/", "/program files/", "/programdata/"];
    RESTRICTED.iter().any(|r| norm.contains(r))
}

fn extract_flag_value(args: &str, flag: &str) -> Option<String> {
    let lower_flag = flag.to_lowercase();
    let chars: Vec<char> = args.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        // Scan token
        while i < chars.len() && chars[i].is_whitespace() {
            i += 1;
        }
        if i >= chars.len() {
            break;
        }
        let mut token = String::new();
        let mut in_quotes = false;
        while i < chars.len() {
            let c = chars[i];
            if c == '"' {
                in_quotes = !in_quotes;
                token.push(c);
                i += 1;
            } else if c.is_whitespace() && !in_quotes {
                break;
            } else {
                token.push(c);
                i += 1;
            }
        }
        let unquoted_eq = token.to_lowercase();
        let prefix = format!("{}=", lower_flag);
        if unquoted_eq.starts_with(&prefix) {
            let val = token[prefix.len()..].trim().trim_matches('"').to_string();
            return Some(val);
        }
    }
    None
}

fn resolve_server_config_dir(install_path: &Path, is_ase: bool) -> PathBuf {
    let engine = if is_ase { "ASE" } else { "ASA" };
    let sub_dir = crate::platform::Platform::server_config_subdir(install_path, engine);
    install_path
        .join("ShooterGame")
        .join("Saved")
        .join("Config")
        .join(sub_dir)
}

fn find_server_executable(install_path: &Path, is_ase: bool) -> Option<PathBuf> {
    let candidates: &[&str] = if is_ase {
        &[
            "ShooterGame/Binaries/Win64/ShooterGameServer.exe",
            "ShooterGame/Binaries/Linux/ShooterGameServer",
        ]
    } else {
        &[
            "ShooterGame/Binaries/Win64/ArkAscendedServer.exe",
            "ShooterGame/Binaries/Win64/ShooterGameServer.exe",
            "ShooterGame/Binaries/Linux/ArkAscendedServer",
        ]
    };
    candidates
        .iter()
        .map(|rel| install_path.join(rel))
        .find(|p| p.exists())
}

fn ports_share_binding(ip_a: &str, ip_b: &str) -> bool {
    let a = ip_a.trim().to_lowercase();
    let b = ip_b.trim().to_lowercase();
    if a.is_empty() || b.is_empty() || a == "0.0.0.0" || b == "0.0.0.0" || a == "::" || b == "::" {
        return true;
    }
    a == b
}

fn is_sensitive_key(key: &str) -> bool {
    let l = key.to_lowercase();
    l.contains("password") || l.contains("token") || l.contains("secret") || l.contains("apikey")
}

fn is_unique_identity_key(section: &str, key: &str) -> bool {
    let k = key.to_lowercase();
    let _s = section.to_lowercase();
    matches!(
        k.as_str(),
        "sessionname"
            | "mapname"
            | "port"
            | "queryport"
            | "rconport"
            | "peerport"
            | "beaconport"
            | "serverpassword"
            | "serveradminpassword"
            | "rconpassword"
            | "rconenabled"
            | "clusterdiroverride"
            | "clusterid"
            | "multihome"
            | "altssavedirectoryname"
            | "altsavedirectoryname"
            | "saveddirectoryname"
    ) || is_sensitive_key(&k)
}

fn sanitize_path_key(raw: &str) -> String {
    raw.trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .collect::<String>()
        .trim_matches('_')
        .to_string()
}

fn is_safe_zip_entry_name(name: &str) -> bool {
    let path = Path::new(name);
    if path.is_absolute() {
        return false;
    }
    for comp in path.components() {
        match comp {
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return false,
            _ => {}
        }
    }
    true
}

fn load_cluster_and_servers(
    state: &State<'_, AppState>,
    cluster_id: i64,
    is_ase: bool,
) -> Result<(ClusterMeta, Vec<ClusterServerMeta>, Vec<ClusterServerMeta>), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;

    let cluster = if is_ase {
        let (name, cluster_dir): (String, String) = conn
            .query_row(
                "SELECT name, cluster_dir FROM ase_clusters WHERE id = ?1",
                [cluster_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|e| format!("ASE cluster {} not found: {}", cluster_id, e))?;
        let id_str = name.replace(' ', "_");
        ClusterMeta {
            id: cluster_id,
            name,
            cluster_path: cluster_dir,
            cluster_id_string: id_str,
            is_ase: true,
        }
    } else {
        let (name, cluster_path, cluster_id_string): (String, String, Option<String>) = conn
            .query_row(
                "SELECT name, cluster_path, cluster_id_string FROM clusters WHERE id = ?1",
                [cluster_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2).ok().flatten())),
            )
            .map_err(|e| format!("ASA cluster {} not found: {}", cluster_id, e))?;
        let id_str = cluster_id_string
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| name.replace(' ', "_"));
        ClusterMeta {
            id: cluster_id,
            name,
            cluster_path,
            cluster_id_string: id_str,
            is_ase: false,
        }
    };

    let cluster_servers = if is_ase {
        let mut stmt = conn
            .prepare(
                "SELECT DISTINCT s.id, s.name, s.install_path, s.map_name, s.status,
                        s.port, s.query_port, s.rcon_port, COALESCE(s.extra_args, ''),
                        COALESCE(s.active_mods, '')
                 FROM ase_servers s
                 LEFT JOIN ase_cluster_servers cs ON s.id = cs.server_id
                 WHERE cs.cluster_id = ?1 OR s.cluster_id = ?1 OR s.cluster_id = CAST(?1 AS TEXT)
                 ORDER BY s.id ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([cluster_id], |row| {
                Ok(ClusterServerMeta {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    install_path: row.get(2)?,
                    map_name: row.get(3)?,
                    status: row.get(4)?,
                    game_port: row.get(5)?,
                    query_port: row.get(6)?,
                    rcon_port: row.get(7)?,
                    rcon_enabled: true,
                    ip_address: String::new(),
                    custom_args: row.get(8)?,
                    mods_csv: row.get(9)?,
                    crossplay: false,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.filter_map(|r| r.ok()).collect::<Vec<_>>()
    } else {
        let mut stmt = conn
            .prepare(
                "SELECT DISTINCT s.id, s.name, s.install_path, s.map_name, s.status,
                        s.game_port, s.query_port, s.rcon_port, COALESCE(s.rcon_enabled, 1),
                        COALESCE(s.ip_address, ''), COALESCE(s.custom_args, ''),
                        COALESCE(s.mods, ''), COALESCE(s.crossplay, 1)
                 FROM servers s
                 LEFT JOIN cluster_servers cs ON s.id = cs.server_id
                 WHERE cs.cluster_id = ?1 OR s.cluster_id = ?1
                 ORDER BY s.id ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([cluster_id], |row| {
                Ok(ClusterServerMeta {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    install_path: row.get(2)?,
                    map_name: row.get(3)?,
                    status: row.get(4)?,
                    game_port: row.get(5)?,
                    query_port: row.get(6)?,
                    rcon_port: row.get(7)?,
                    rcon_enabled: row.get::<_, i32>(8)? != 0,
                    ip_address: row.get(9)?,
                    custom_args: row.get(10)?,
                    mods_csv: row.get(11)?,
                    crossplay: row.get::<_, i32>(12)? != 0,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.filter_map(|r| r.ok()).collect::<Vec<_>>()
    };

    let all_servers = if is_ase {
        let mut stmt = conn
            .prepare(
                "SELECT id, name, install_path, map_name, status, port, query_port, rcon_port,
                        COALESCE(extra_args, ''), COALESCE(active_mods, '')
                 FROM ase_servers ORDER BY id ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(ClusterServerMeta {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    install_path: row.get(2)?,
                    map_name: row.get(3)?,
                    status: row.get(4)?,
                    game_port: row.get(5)?,
                    query_port: row.get(6)?,
                    rcon_port: row.get(7)?,
                    rcon_enabled: true,
                    ip_address: String::new(),
                    custom_args: row.get(8)?,
                    mods_csv: row.get(9)?,
                    crossplay: false,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.filter_map(|r| r.ok()).collect::<Vec<_>>()
    } else {
        let mut stmt = conn
            .prepare(
                "SELECT id, name, install_path, map_name, status, game_port, query_port, rcon_port,
                        COALESCE(rcon_enabled, 1), COALESCE(ip_address, ''), COALESCE(custom_args, ''),
                        COALESCE(mods, ''), COALESCE(crossplay, 1)
                 FROM servers ORDER BY id ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(ClusterServerMeta {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    install_path: row.get(2)?,
                    map_name: row.get(3)?,
                    status: row.get(4)?,
                    game_port: row.get(5)?,
                    query_port: row.get(6)?,
                    rcon_port: row.get(7)?,
                    rcon_enabled: row.get::<_, i32>(8)? != 0,
                    ip_address: row.get(9)?,
                    custom_args: row.get(10)?,
                    mods_csv: row.get(11)?,
                    crossplay: row.get::<_, i32>(12)? != 0,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.filter_map(|r| r.ok()).collect::<Vec<_>>()
    };

    Ok((cluster, cluster_servers, all_servers))
}

fn create_ini_backup(path: &Path) -> Result<Option<PathBuf>, String> {
    if !path.exists() {
        return Ok(None);
    }
    let ts = chrono::Local::now().format("%Y%m%d_%H%M%S");
    let bak_name = format!(
        "{}.{}.bak",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("config.ini"),
        ts
    );
    let bak_path = path.with_file_name(bak_name);
    fs::copy(path, &bak_path)
        .map_err(|e| format!("Failed to create config backup for {:?}: {}", path, e))?;
    Ok(Some(bak_path))
}

// ── 1. Cluster Health Doctor ────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClusterHealthCheckItem {
    pub id: String,
    pub server_id: Option<i64>,
    pub server_name: String,
    /// "critical" | "warning" | "passed" | "unable_to_verify"
    pub severity: String,
    pub category: String,
    pub title: String,
    pub description: String,
    pub current_value: Option<String>,
    pub expected_value: Option<String>,
    pub suggestion: Option<String>,
    pub fix_kind: Option<String>,
    pub settings_route: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClusterHealthReport {
    pub cluster_id: i64,
    pub cluster_name: String,
    pub cluster_path: String,
    pub cluster_id_string: String,
    pub checked_at: String,
    pub critical_count: usize,
    pub warning_count: usize,
    pub passed_count: usize,
    pub unable_to_verify_count: usize,
    pub checks: Vec<ClusterHealthCheckItem>,
}

fn build_health_report_blocking(
    cluster: ClusterMeta,
    servers: Vec<ClusterServerMeta>,
    all_servers: Vec<ClusterServerMeta>,
    backup_counts: HashMap<i64, i64>,
) -> ClusterHealthReport {
    let mut checks: Vec<ClusterHealthCheckItem> = Vec::new();
    let settings_base = if cluster.is_ase { "/ase/config" } else { "/config" };
    let servers_base = if cluster.is_ase { "/ase/servers" } else { "/servers" };
    let expected_cluster_norm = normalize_path_cmp(&cluster.cluster_path);

    // 1. Shared cluster directory checks (supports spaces & UNC paths)
    if cluster.cluster_path.trim().is_empty() {
        checks.push(ClusterHealthCheckItem {
            id: "cluster_dir_empty".into(),
            server_id: None,
            server_name: cluster.name.clone(),
            severity: "critical".into(),
            category: "directory".into(),
            title: "Shared cluster directory is not set".into(),
            description: "Servers need a shared cluster folder for cross-ARK transfer files.".into(),
            current_value: Some("Empty".into()),
            expected_value: Some("Valid writable directory".into()),
            suggestion: Some("Edit the cluster and select a shared folder.".into()),
            fix_kind: None,
            settings_route: Some(servers_base.into()),
        });
    } else if is_restricted_system_path(&cluster.cluster_path) {
        checks.push(ClusterHealthCheckItem {
            id: "cluster_dir_restricted".into(),
            server_id: None,
            server_name: cluster.name.clone(),
            severity: "critical".into(),
            category: "directory".into(),
            title: "Cluster directory points to a restricted system path".into(),
            description: "System directories may reject writes or break permissions.".into(),
            current_value: Some(cluster.cluster_path.clone()),
            expected_value: Some("Dedicated writable data folder".into()),
            suggestion: Some("Move the cluster directory to a user-owned folder such as D:\\ARKCluster.".into()),
            fix_kind: None,
            settings_route: None,
        });
    } else {
        let dir = PathBuf::from(cluster.cluster_path.trim());
        if !dir.exists() {
            checks.push(ClusterHealthCheckItem {
                id: "cluster_dir_missing".into(),
                server_id: None,
                server_name: cluster.name.clone(),
                severity: "critical".into(),
                category: "directory".into(),
                title: "Shared cluster directory does not exist".into(),
                description: "The configured cluster path was not found on disk.".into(),
                current_value: Some(cluster.cluster_path.clone()),
                expected_value: Some("Existing writable directory".into()),
                suggestion: Some("Create the folder or update the cluster directory path.".into()),
                fix_kind: Some("create_cluster_dir".into()),
                settings_route: None,
            });
        } else if !dir.is_dir() {
            checks.push(ClusterHealthCheckItem {
                id: "cluster_dir_not_dir".into(),
                server_id: None,
                server_name: cluster.name.clone(),
                severity: "critical".into(),
                category: "directory".into(),
                title: "Shared cluster path is not a directory".into(),
                description: "The configured path points to a file instead of a folder.".into(),
                current_value: Some(cluster.cluster_path.clone()),
                expected_value: Some("Directory".into()),
                suggestion: Some("Select a folder for the cluster directory.".into()),
                fix_kind: None,
                settings_route: None,
            });
        } else {
            let probe = dir.join(format!(".asm_health_probe_{}", std::process::id()));
            match fs::write(&probe, b"ok") {
                Ok(_) => {
                    let _ = fs::remove_file(&probe);
                    checks.push(ClusterHealthCheckItem {
                        id: "cluster_dir_writable".into(),
                        server_id: None,
                        server_name: cluster.name.clone(),
                        severity: "passed".into(),
                        category: "directory".into(),
                        title: "Shared cluster directory exists and is writable".into(),
                        description: if cluster.cluster_path.contains(' ') {
                            "Path contains spaces and is valid; launch arguments should quote it.".into()
                        } else {
                            "Read/write probe succeeded.".into()
                        },
                        current_value: Some(cluster.cluster_path.clone()),
                        expected_value: None,
                        suggestion: None,
                        fix_kind: None,
                        settings_route: None,
                    });
                }
                Err(e) => {
                    checks.push(ClusterHealthCheckItem {
                        id: "cluster_dir_readonly".into(),
                        server_id: None,
                        server_name: cluster.name.clone(),
                        severity: "critical".into(),
                        category: "directory".into(),
                        title: "Shared cluster directory is not writable".into(),
                        description: format!("Write probe failed: {}", e),
                        current_value: Some(cluster.cluster_path.clone()),
                        expected_value: Some("Read/write permissions".into()),
                        suggestion: Some("Grant write permissions to the account running the server.".into()),
                        fix_kind: None,
                        settings_route: None,
                    });
                }
            }
        }
    }

    if servers.is_empty() {
        checks.push(ClusterHealthCheckItem {
            id: "cluster_empty".into(),
            server_id: None,
            server_name: cluster.name.clone(),
            severity: "warning".into(),
            category: "topology".into(),
            title: "No servers linked to cluster".into(),
            description: "Add at least one server to enable cluster health checks and transfers.".into(),
            current_value: Some("0 servers".into()),
            expected_value: Some("≥ 1 server".into()),
            suggestion: Some("Use Add Server to link existing servers to this cluster.".into()),
            fix_kind: None,
            settings_route: Some(servers_base.into()),
        });
    }

    // 2. Port collision checks within machine/binding context (including other local servers)
    let mut port_conflicts = 0usize;
    for srv in &servers {
        for other in &all_servers {
            if other.id <= srv.id {
                continue;
            }
            if !ports_share_binding(&srv.ip_address, &other.ip_address) {
                continue;
            }
            let pairs = [
                ("Game Port", srv.game_port, other.game_port),
                ("Query Port", srv.query_port, other.query_port),
                ("RCON Port", srv.rcon_port, other.rcon_port),
            ];
            for (label, p1, p2) in pairs {
                if p1 == p2 && p1 > 0 {
                    port_conflicts += 1;
                    checks.push(ClusterHealthCheckItem {
                        id: format!("port_conflict_{}_{}_{}", label.replace(' ', "_").to_lowercase(), srv.id, other.id),
                        server_id: Some(srv.id),
                        server_name: srv.name.clone(),
                        severity: "critical".into(),
                        category: "ports".into(),
                        title: format!("Duplicate {} ({})", label, p1),
                        description: format!(
                            "{} conflicts with '{}' (#{}) on the same host binding.",
                            label, other.name, other.id
                        ),
                        current_value: Some(format!("{}", p1)),
                        expected_value: Some("Unique port per server on this machine".into()),
                        suggestion: Some(format!("Assign a unique {} in server settings.", label)),
                        fix_kind: None,
                        settings_route: Some(servers_base.into()),
                    });
                }
            }
        }
    }
    if !servers.is_empty() && port_conflicts == 0 {
        checks.push(ClusterHealthCheckItem {
            id: "ports_unique".into(),
            server_id: None,
            server_name: cluster.name.clone(),
            severity: "passed".into(),
            category: "ports".into(),
            title: "All server ports are unique".into(),
            description: "No duplicate Game, Query, or RCON port assignments detected on this host.".into(),
            current_value: Some(format!("{} servers checked", servers.len())),
            expected_value: None,
            suggestion: None,
            fix_kind: None,
            settings_route: None,
        });
    }

    // 3. Per-server binary, config, map, mods, cluster flags, and backup checks
    let mut baseline_mods: Option<(String, String)> = None;
    let mut baseline_crossplay: Option<(bool, String)> = None;
    let mut baseline_transfers: Option<(String, String)> = None;

    for srv in &servers {
        let install_buf = PathBuf::from(srv.install_path.trim());
        // Map name
        if srv.map_name.trim().is_empty() {
            checks.push(ClusterHealthCheckItem {
                id: format!("map_missing_{}", srv.id),
                server_id: Some(srv.id),
                server_name: srv.name.clone(),
                severity: "critical".into(),
                category: "map".into(),
                title: "Map identifier is missing".into(),
                description: "The server profile does not specify a map name.".into(),
                current_value: Some("Empty".into()),
                expected_value: Some("Valid map ID (e.g., TheIsland_WP)".into()),
                suggestion: Some("Select a map in Server Settings.".into()),
                fix_kind: None,
                settings_route: Some(settings_base.into()),
            });
        }

        // Server executable
        if srv.install_path.trim().is_empty() || !install_buf.exists() {
            checks.push(ClusterHealthCheckItem {
                id: format!("install_missing_{}", srv.id),
                server_id: Some(srv.id),
                server_name: srv.name.clone(),
                severity: "critical".into(),
                category: "files".into(),
                title: "Server installation directory not found".into(),
                description: "The configured install path does not exist on disk.".into(),
                current_value: Some(srv.install_path.clone()),
                expected_value: Some("Existing server installation folder".into()),
                suggestion: Some("Verify the installation path in Server Manager.".into()),
                fix_kind: None,
                settings_route: Some(servers_base.into()),
            });
        } else if find_server_executable(&install_buf, cluster.is_ase).is_none() {
            checks.push(ClusterHealthCheckItem {
                id: format!("exe_missing_{}", srv.id),
                server_id: Some(srv.id),
                server_name: srv.name.clone(),
                severity: "critical".into(),
                category: "files".into(),
                title: "Server executable is missing".into(),
                description: "Could not find the dedicated server binary inside the install folder.".into(),
                current_value: Some(srv.install_path.clone()),
                expected_value: Some(if cluster.is_ase { "ShooterGameServer.exe" } else { "ArkAscendedServer.exe" }.into()),
                suggestion: Some("Run a server update/validate in Server Manager.".into()),
                fix_kind: None,
                settings_route: Some(servers_base.into()),
            });
        } else {
            checks.push(ClusterHealthCheckItem {
                id: format!("exe_ok_{}", srv.id),
                server_id: Some(srv.id),
                server_name: srv.name.clone(),
                severity: "passed".into(),
                category: "files".into(),
                title: "Server executable verified".into(),
                description: "Dedicated server binary is present.".into(),
                current_value: Some(srv.install_path.clone()),
                expected_value: None,
                suggestion: None,
                fix_kind: None,
                settings_route: None,
            });
        }

        // Custom launch args overrides
        if let Some(arg_cid) = extract_flag_value(&srv.custom_args, "-clusterid") {
            if !arg_cid.eq_ignore_ascii_case(&cluster.cluster_id_string) {
                checks.push(ClusterHealthCheckItem {
                    id: format!("arg_clusterid_mismatch_{}", srv.id),
                    server_id: Some(srv.id),
                    server_name: srv.name.clone(),
                    severity: "warning".into(),
                    category: "cluster_flags".into(),
                    title: "Custom -clusterid launch argument mismatch".into(),
                    description: "Manual launch flag overrides the cluster's shared ID string.".into(),
                    current_value: Some(arg_cid),
                    expected_value: Some(cluster.cluster_id_string.clone()),
                    suggestion: Some("Remove the duplicate -clusterid flag or match the cluster ID string.".into()),
                    fix_kind: None,
                    settings_route: Some(servers_base.into()),
                });
            }
        }
        if let Some(arg_dir) = extract_flag_value(&srv.custom_args, "-clusterdiroverride") {
            if normalize_path_cmp(&arg_dir) != expected_cluster_norm {
                checks.push(ClusterHealthCheckItem {
                    id: format!("arg_clusterdir_mismatch_{}", srv.id),
                    server_id: Some(srv.id),
                    server_name: srv.name.clone(),
                    severity: "warning".into(),
                    category: "cluster_flags".into(),
                    title: "Custom -ClusterDirOverride launch argument mismatch".into(),
                    description: "Manual launch flag points to a different cluster folder.".into(),
                    current_value: Some(arg_dir),
                    expected_value: Some(cluster.cluster_path.clone()),
                    suggestion: Some("Remove the manual -ClusterDirOverride flag so the manager injects the shared path.".into()),
                    fix_kind: None,
                    settings_route: Some(servers_base.into()),
                });
            }
        }

        // Config files (GameUserSettings.ini & Game.ini)
        let config_dir = resolve_server_config_dir(&install_buf, cluster.is_ase);
        let gus_path = config_dir.join("GameUserSettings.ini");
        let game_path = config_dir.join("Game.ini");

        if !game_path.exists() {
            checks.push(ClusterHealthCheckItem {
                id: format!("game_ini_missing_{}", srv.id),
                server_id: Some(srv.id),
                server_name: srv.name.clone(),
                severity: "warning".into(),
                category: "config".into(),
                title: "Game.ini not found".into(),
                description: "The file may not have been generated yet if the server has never booted.".into(),
                current_value: Some(game_path.to_string_lossy().to_string()),
                expected_value: Some("Existing Game.ini".into()),
                suggestion: Some("Start the server once or save settings in Config Editor.".into()),
                fix_kind: None,
                settings_route: Some(settings_base.into()),
            });
        }

        if gus_path.exists() {
            match IniParser::read_file_to_string(&gus_path) {
                Ok(content) => {
                    let current_override = IniParser::get_value(&content, "ServerSettings", "ClusterDirOverride")
                        .map(|v| v.trim().trim_matches('"').to_string());
                    match current_override {
                        Some(val) if normalize_path_cmp(&val) == expected_cluster_norm => {
                            checks.push(ClusterHealthCheckItem {
                                id: format!("gus_override_ok_{}", srv.id),
                                server_id: Some(srv.id),
                                server_name: srv.name.clone(),
                                severity: "passed".into(),
                                category: "config".into(),
                                title: "ClusterDirOverride matches cluster path".into(),
                                description: "GameUserSettings.ini points to the shared cluster folder.".into(),
                                current_value: Some(val),
                                expected_value: None,
                                suggestion: None,
                                fix_kind: None,
                                settings_route: None,
                            });
                        }
                        Some(val) => {
                            checks.push(ClusterHealthCheckItem {
                                id: format!("gus_override_mismatch_{}", srv.id),
                                server_id: Some(srv.id),
                                server_name: srv.name.clone(),
                                severity: "warning".into(),
                                category: "config".into(),
                                title: "ClusterDirOverride mismatch in GameUserSettings.ini".into(),
                                description: "This server's INI points to a different cluster directory.".into(),
                                current_value: Some(val),
                                expected_value: Some(cluster.cluster_path.clone()),
                                suggestion: Some("Apply the safe fix to align ClusterDirOverride (a .bak backup will be created).".into()),
                                fix_kind: Some("sync_cluster_dir_override".into()),
                                settings_route: Some(settings_base.into()),
                            });
                        }
                        None => {
                            checks.push(ClusterHealthCheckItem {
                                id: format!("gus_override_missing_{}", srv.id),
                                server_id: Some(srv.id),
                                server_name: srv.name.clone(),
                                severity: "warning".into(),
                                category: "config".into(),
                                title: "ClusterDirOverride missing in GameUserSettings.ini".into(),
                                description: "The manager injects it at launch, or you can write it directly.".into(),
                                current_value: Some("Missing".into()),
                                expected_value: Some(cluster.cluster_path.clone()),
                                suggestion: Some("Apply the safe fix to add ClusterDirOverride to GameUserSettings.ini.".into()),
                                fix_kind: Some("sync_cluster_dir_override".into()),
                                settings_route: Some(settings_base.into()),
                            });
                        }
                    }

                    // Transfer flags consistency
                    let tx_sig = [
                        "NoTributeDownloads",
                        "PreventUploadSurvivors",
                        "PreventUploadItems",
                        "PreventUploadDinos",
                        "PreventDownloadSurvivors",
                        "PreventDownloadItems",
                        "PreventDownloadDinos",
                    ]
                    .iter()
                    .map(|k| {
                        let v = IniParser::get_value(&content, "ServerSettings", k)
                            .unwrap_or_default()
                            .trim()
                            .to_ascii_lowercase();
                        format!("{}={}", k, v)
                    })
                    .collect::<Vec<_>>()
                    .join(";");

                    if let Some((ref exp, ref first_name)) = baseline_transfers {
                        if exp != &tx_sig {
                            checks.push(ClusterHealthCheckItem {
                                id: format!("transfer_mismatch_{}", srv.id),
                                server_id: Some(srv.id),
                                server_name: srv.name.clone(),
                                severity: "warning".into(),
                                category: "transfers".into(),
                                title: "Transfer restrictions differ from cluster baseline".into(),
                                description: format!("Upload/download flags differ from '{}'.", first_name),
                                current_value: Some(tx_sig),
                                expected_value: Some(exp.clone()),
                                suggestion: Some("Use Sync Settings to align cross-ARK transfer policies.".into()),
                                fix_kind: None,
                                settings_route: Some(settings_base.into()),
                            });
                        }
                    } else {
                        baseline_transfers = Some((tx_sig, srv.name.clone()));
                    }
                }
                Err(e) => {
                    checks.push(ClusterHealthCheckItem {
                        id: format!("gus_unreadable_{}", srv.id),
                        server_id: Some(srv.id),
                        server_name: srv.name.clone(),
                        severity: "unable_to_verify".into(),
                        category: "config".into(),
                        title: "Unable to read GameUserSettings.ini".into(),
                        description: format!("Could not read INI file: {}", e),
                        current_value: Some(gus_path.to_string_lossy().to_string()),
                        expected_value: None,
                        suggestion: Some("Check file permissions or lock status.".into()),
                        fix_kind: None,
                        settings_route: Some(settings_base.into()),
                    });
                }
            }
        } else {
            checks.push(ClusterHealthCheckItem {
                id: format!("gus_missing_{}", srv.id),
                server_id: Some(srv.id),
                server_name: srv.name.clone(),
                severity: "warning".into(),
                category: "config".into(),
                title: "GameUserSettings.ini not found".into(),
                description: "Cannot verify ClusterDirOverride or transfer rules until the file exists.".into(),
                current_value: Some(gus_path.to_string_lossy().to_string()),
                expected_value: Some("Existing GameUserSettings.ini".into()),
                suggestion: Some("Start the server once or save settings in Config Editor.".into()),
                fix_kind: None,
                settings_route: Some(settings_base.into()),
            });
        }

        // Mod list consistency
        let mods_norm = srv
            .mods_csv
            .split(',')
            .map(|m| m.trim())
            .filter(|m| !m.is_empty())
            .collect::<Vec<_>>()
            .join(",");
        if let Some((ref exp_mods, ref first_name)) = baseline_mods {
            if exp_mods != &mods_norm {
                checks.push(ClusterHealthCheckItem {
                    id: format!("mods_mismatch_{}", srv.id),
                    server_id: Some(srv.id),
                    server_name: srv.name.clone(),
                    severity: "warning".into(),
                    category: "mods".into(),
                    title: "Mod list differs from cluster baseline".into(),
                    description: format!("Active mods differ from '{}', which may break transferred items/dinos.", first_name),
                    current_value: Some(if mods_norm.is_empty() { "None".into() } else { mods_norm.clone() }),
                    expected_value: Some(if exp_mods.is_empty() { "None".into() } else { exp_mods.clone() }),
                    suggestion: Some("Use Sync Settings to align mod lists if intentional.".into()),
                    fix_kind: None,
                    settings_route: Some(if cluster.is_ase { "/ase/mods" } else { "/mods" }.into()),
                });
            }
        } else {
            baseline_mods = Some((mods_norm, srv.name.clone()));
        }

        // Crossplay consistency (ASA)
        if !cluster.is_ase {
            if let Some((exp_cp, ref first_name)) = baseline_crossplay {
                if exp_cp != srv.crossplay {
                    checks.push(ClusterHealthCheckItem {
                        id: format!("crossplay_mismatch_{}", srv.id),
                        server_id: Some(srv.id),
                        server_name: srv.name.clone(),
                        severity: "warning".into(),
                        category: "network".into(),
                        title: "Crossplay mode differs across cluster".into(),
                        description: format!("Crossplay differs from '{}'.", first_name),
                        current_value: Some(if srv.crossplay { "Enabled".into() } else { "PC-Only".into() }),
                        expected_value: Some(if exp_cp { "Enabled".into() } else { "PC-Only".into() }),
                        suggestion: Some("Align platform access rules across all cluster nodes.".into()),
                        fix_kind: None,
                        settings_route: Some(settings_base.into()),
                    });
                }
            } else {
                baseline_crossplay = Some((srv.crossplay, srv.name.clone()));
            }
        }

        // Backup availability
        let b_count = backup_counts.get(&srv.id).copied().unwrap_or(0);
        if b_count == 0 {
            checks.push(ClusterHealthCheckItem {
                id: format!("backup_none_{}", srv.id),
                server_id: Some(srv.id),
                server_name: srv.name.clone(),
                severity: "warning".into(),
                category: "backups".into(),
                title: "No backups recorded".into(),
                description: "Create a backup before applying cluster-wide changes or updates.".into(),
                current_value: Some("0 backups".into()),
                expected_value: Some("≥ 1 recent backup".into()),
                suggestion: Some("Run Backup Cluster from the toolbar.".into()),
                fix_kind: None,
                settings_route: Some(if cluster.is_ase { "/ase/backups" } else { "/backups" }.into()),
            });
        } else {
            checks.push(ClusterHealthCheckItem {
                id: format!("backup_ok_{}", srv.id),
                server_id: Some(srv.id),
                server_name: srv.name.clone(),
                severity: "passed".into(),
                category: "backups".into(),
                title: "Backups available".into(),
                description: format!("{} backup(s) recorded for this server.", b_count),
                current_value: Some(format!("{}", b_count)),
                expected_value: None,
                suggestion: None,
                fix_kind: None,
                settings_route: None,
            });
        }
    }

    let critical_count = checks.iter().filter(|c| c.severity == "critical").count();
    let warning_count = checks.iter().filter(|c| c.severity == "warning").count();
    let passed_count = checks.iter().filter(|c| c.severity == "passed").count();
    let unable_to_verify_count = checks.iter().filter(|c| c.severity == "unable_to_verify").count();

    ClusterHealthReport {
        cluster_id: cluster.id,
        cluster_name: cluster.name,
        cluster_path: cluster.cluster_path,
        cluster_id_string: cluster.cluster_id_string,
        checked_at: chrono::Utc::now().to_rfc3339(),
        critical_count,
        warning_count,
        passed_count,
        unable_to_verify_count,
        checks,
    }
}

#[tauri::command]
pub async fn diagnose_cluster_health(
    state: State<'_, AppState>,
    cluster_id: i64,
    is_ase: bool,
) -> Result<ClusterHealthReport, String> {
    let (cluster, servers, all_servers) = load_cluster_and_servers(&state, cluster_id, is_ase)?;
    let backup_counts: HashMap<i64, i64> = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        let table = if is_ase { "ase_backups" } else { "backups" };
        let mut map = HashMap::new();
        for s in &servers {
            let count: i64 = conn
                .query_row(
                    &format!("SELECT COUNT(*) FROM {} WHERE server_id = ?1", table),
                    [s.id],
                    |row| row.get(0),
                )
                .unwrap_or(0);
            map.insert(s.id, count);
        }
        map
    };

    tokio::task::spawn_blocking(move || {
        build_health_report_blocking(cluster, servers, all_servers, backup_counts)
    })
    .await
    .map_err(|e| format!("Health doctor worker failed: {}", e))
}

#[tauri::command]
pub async fn apply_cluster_health_fix(
    state: State<'_, AppState>,
    cluster_id: i64,
    is_ase: bool,
    server_id: Option<i64>,
    fix_kind: String,
) -> Result<String, String> {
    let (cluster, servers, _) = load_cluster_and_servers(&state, cluster_id, is_ase)?;
    match fix_kind.as_str() {
        "create_cluster_dir" => {
            if cluster.cluster_path.trim().is_empty() || is_restricted_system_path(&cluster.cluster_path) {
                return Err("Cannot create empty or restricted cluster directory.".into());
            }
            let path = PathBuf::from(cluster.cluster_path.trim());
            tokio::task::spawn_blocking(move || {
                fs::create_dir_all(&path)
                    .map_err(|e| format!("Failed to create cluster directory: {}", e))
            })
            .await
            .map_err(|e| e.to_string())??;
            Ok(format!("Created cluster directory: {}", cluster.cluster_path))
        }
        "sync_cluster_dir_override" => {
            let sid = server_id.ok_or_else(|| "Server ID required for INI fix.".to_string())?;
            let target = servers
                .into_iter()
                .find(|s| s.id == sid)
                .ok_or_else(|| "Server is not linked to this cluster.".to_string())?;
            let gus_path = resolve_server_config_dir(Path::new(&target.install_path), is_ase)
                .join("GameUserSettings.ini");
            let new_val = if cluster.cluster_path.contains(' ') {
                format!("\"{}\"", cluster.cluster_path.trim().trim_matches('"'))
            } else {
                cluster.cluster_path.trim().to_string()
            };
            tokio::task::spawn_blocking(move || -> Result<(), String> {
                if !gus_path.exists() {
                    return Err("GameUserSettings.ini does not exist yet.".into());
                }
                create_ini_backup(&gus_path)?;
                let content = IniParser::read_file_to_string(&gus_path)
                    .map_err(|e| format!("Failed to read GameUserSettings.ini: {}", e))?;
                let updated = IniParser::update_key(&content, "ServerSettings", "ClusterDirOverride", &new_val);
                IniParser::write_string_to_file_utf8(&gus_path, &updated)
                    .map_err(|e| format!("Failed to write GameUserSettings.ini: {}", e))?;
                Ok(())
            })
            .await
            .map_err(|e| e.to_string())??;
            Ok(format!("Updated ClusterDirOverride for '{}' (backup created).", target.name))
        }
        _ => Err(format!("Unsupported fix kind: {}", fix_kind)),
    }
}

// ── 2. Cluster Settings & Mod Sync Wizard ───────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClusterSyncDiffEntry {
    pub file: String,
    pub section: String,
    pub key: String,
    pub source_value: String,
    pub target_value: Option<String>,
    /// "add" | "update"
    pub action: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClusterSyncTargetPreview {
    pub server_id: i64,
    pub server_name: String,
    pub diffs: Vec<ClusterSyncDiffEntry>,
    pub mod_changes: Option<(Vec<String>, Vec<String>)>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClusterSyncPreview {
    pub source_server_id: i64,
    pub source_server_name: String,
    pub targets: Vec<ClusterSyncTargetPreview>,
    pub preserved_keys_note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClusterSyncServerResult {
    pub server_id: i64,
    pub server_name: String,
    pub success: bool,
    pub backup_created: bool,
    pub changes_applied: usize,
    pub error: Option<String>,
}

fn key_matches_sections(file: &str, key: &str, sections: &HashSet<String>) -> bool {
    let k = key.to_lowercase();
    if file == "Game.ini" && sections.contains("game_ini") {
        return true;
    }
    if file == "GameUserSettings.ini" && sections.contains("gus") {
        return true;
    }
    if sections.contains("difficulty") && (k.contains("difficulty") || k.contains("maxdino")) {
        return true;
    }
    if sections.contains("xp_rates") && k.contains("xpmultiplier") {
        return true;
    }
    if sections.contains("harvest_rates") && k.contains("harvest") {
        return true;
    }
    if sections.contains("taming_rates") && k.contains("taming") {
        return true;
    }
    if sections.contains("breeding_rates")
        && (k.contains("mating")
            || k.contains("egg")
            || k.contains("baby")
            || k.contains("hatch")
            || k.contains("mature")
            || k.contains("cuddle")
            || k.contains("imprint"))
    {
        return true;
    }
    if sections.contains("transfer_settings")
        && (k.contains("tribute") || k.contains("preventupload") || k.contains("preventdownload"))
    {
        return true;
    }
    if sections.contains("cluster_settings")
        && (k.contains("crossark") || k.contains("allowforeign") || k.contains("tribute"))
    {
        return true;
    }
    false
}

fn compute_ini_diffs(
    file_label: &str,
    src_content: &str,
    dst_content: &str,
    sections: &HashSet<String>,
) -> Vec<ClusterSyncDiffEntry> {
    let src_doc = IniParser::parse_ordered(src_content);
    let dst_doc = IniParser::parse_ordered(dst_content);
    let mut diffs = Vec::new();
    for (sec, keys) in &src_doc {
        for (k, v) in keys {
            if is_unique_identity_key(sec, k) {
                continue;
            }
            if !key_matches_sections(file_label, k, sections) {
                continue;
            }
            let target_val = dst_doc.get(sec).and_then(|m| m.get(k)).cloned();
            if target_val.as_deref() != Some(v.as_str()) {
                let redacted_src = if is_sensitive_key(k) { "***".into() } else { v.clone() };
                let redacted_dst = target_val.map(|tv| if is_sensitive_key(k) { "***".into() } else { tv });
                diffs.push(ClusterSyncDiffEntry {
                    file: file_label.to_string(),
                    section: sec.clone(),
                    key: k.clone(),
                    source_value: redacted_src,
                    action: if redacted_dst.is_some() { "update".into() } else { "add".into() },
                    target_value: redacted_dst,
                });
            }
        }
    }
    diffs
}

#[tauri::command]
pub async fn preview_cluster_sync(
    state: State<'_, AppState>,
    cluster_id: i64,
    is_ase: bool,
    source_server_id: i64,
    target_server_ids: Vec<i64>,
    sections: Vec<String>,
) -> Result<ClusterSyncPreview, String> {
    let (_cluster, servers, _) = load_cluster_and_servers(&state, cluster_id, is_ase)?;
    let source = servers
        .iter()
        .find(|s| s.id == source_server_id)
        .cloned()
        .ok_or_else(|| "Source server not found in cluster.".to_string())?;
    let targets: Vec<ClusterServerMeta> = target_server_ids
        .into_iter()
        .filter(|id| *id != source_server_id)
        .filter_map(|id| servers.iter().find(|s| s.id == id).cloned())
        .collect();
    if targets.is_empty() {
        return Err("Select at least one target server different from the source.".into());
    }
    let section_set: HashSet<String> = sections.into_iter().collect();

    tokio::task::spawn_blocking(move || -> Result<ClusterSyncPreview, String> {
        let src_dir = resolve_server_config_dir(Path::new(&source.install_path), is_ase);
        let src_gus = IniParser::read_file_to_string(&src_dir.join("GameUserSettings.ini")).unwrap_or_default();
        let src_game = IniParser::read_file_to_string(&src_dir.join("Game.ini")).unwrap_or_default();
        let src_mods: Vec<String> = source
            .mods_csv
            .split(',')
            .map(|m| m.trim().to_string())
            .filter(|m| !m.is_empty())
            .collect();

        let mut target_previews = Vec::new();
        for tgt in targets {
            let tgt_dir = resolve_server_config_dir(Path::new(&tgt.install_path), is_ase);
            let tgt_gus = IniParser::read_file_to_string(&tgt_dir.join("GameUserSettings.ini")).unwrap_or_default();
            let tgt_game = IniParser::read_file_to_string(&tgt_dir.join("Game.ini")).unwrap_or_default();

            let mut diffs = compute_ini_diffs("GameUserSettings.ini", &src_gus, &tgt_gus, &section_set);
            diffs.extend(compute_ini_diffs("Game.ini", &src_game, &tgt_game, &section_set));

            let mod_changes = if section_set.contains("mods") {
                let tgt_mods: Vec<String> = tgt
                    .mods_csv
                    .split(',')
                    .map(|m| m.trim().to_string())
                    .filter(|m| !m.is_empty())
                    .collect();
                if tgt_mods != src_mods {
                    Some((tgt_mods, src_mods.clone()))
                } else {
                    None
                }
            } else {
                None
            };

            target_previews.push(ClusterSyncTargetPreview {
                server_id: tgt.id,
                server_name: tgt.name,
                diffs,
                mod_changes,
            });
        }

        Ok(ClusterSyncPreview {
            source_server_id: source.id,
            source_server_name: source.name,
            targets: target_previews,
            preserved_keys_note: "Unique server identities (names, maps, ports, passwords, install/save directories, ClusterDirOverride, ClusterId) are always preserved.".into(),
        })
    })
    .await
    .map_err(|e| format!("Sync preview failed: {}", e))?
}

#[tauri::command]
pub async fn apply_cluster_sync(
    state: State<'_, AppState>,
    cluster_id: i64,
    is_ase: bool,
    source_server_id: i64,
    target_server_ids: Vec<i64>,
    sections: Vec<String>,
) -> Result<Vec<ClusterSyncServerResult>, String> {
    let (_cluster, servers, _) = load_cluster_and_servers(&state, cluster_id, is_ase)?;
    let source = servers
        .iter()
        .find(|s| s.id == source_server_id)
        .cloned()
        .ok_or_else(|| "Source server not found in cluster.".to_string())?;
    let targets: Vec<ClusterServerMeta> = target_server_ids
        .into_iter()
        .filter(|id| *id != source_server_id)
        .filter_map(|id| servers.iter().find(|s| s.id == id).cloned())
        .collect();
    if targets.is_empty() {
        return Err("Select at least one target server.".into());
    }
    let section_set: HashSet<String> = sections.into_iter().collect();
    let sync_mods = section_set.contains("mods");

    let results = tokio::task::spawn_blocking(move || -> Vec<ClusterSyncServerResult> {
        let src_dir = resolve_server_config_dir(Path::new(&source.install_path), is_ase);
        let src_gus = IniParser::read_file_to_string(&src_dir.join("GameUserSettings.ini")).unwrap_or_default();
        let src_game = IniParser::read_file_to_string(&src_dir.join("Game.ini")).unwrap_or_default();
        let src_gus_doc = IniParser::parse_ordered(&src_gus);
        let src_game_doc = IniParser::parse_ordered(&src_game);

        let mut out = Vec::new();
        for tgt in targets {
            let mut backup_created = false;
            let mut changes = 0usize;
            let mut err_msg: Option<String> = None;

            let tgt_dir = resolve_server_config_dir(Path::new(&tgt.install_path), is_ase);
            if let Err(e) = fs::create_dir_all(&tgt_dir) {
                err_msg = Some(format!("Failed to ensure config dir: {}", e));
            } else {
                for (file_name, src_doc) in [
                    ("GameUserSettings.ini", &src_gus_doc),
                    ("Game.ini", &src_game_doc),
                ] {
                    let path = tgt_dir.join(file_name);
                    let mut content = IniParser::read_file_to_string(&path).unwrap_or_default();
                    let mut file_changed = false;
                    let tgt_doc = IniParser::parse_ordered(&content);

                    for (sec, keys) in src_doc {
                        for (k, v) in keys {
                            if is_unique_identity_key(sec, k) {
                                continue;
                            }
                            if !key_matches_sections(file_name, k, &section_set) {
                                continue;
                            }
                            let cur = tgt_doc.get(sec).and_then(|m| m.get(k));
                            if cur != Some(v) {
                                content = IniParser::update_key(&content, sec, k, v);
                                file_changed = true;
                                changes += 1;
                            }
                        }
                    }

                    if file_changed {
                        match create_ini_backup(&path) {
                            Ok(Some(_)) => backup_created = true,
                            Ok(None) => {}
                            Err(e) => {
                                err_msg = Some(e);
                                break;
                            }
                        }
                        if let Err(e) = IniParser::write_string_to_file_utf8(&path, &content) {
                            err_msg = Some(format!("Failed writing {}: {}", file_name, e));
                            break;
                        }
                    }
                }
            }

            if err_msg.is_none() && sync_mods {
                changes += usize::from(tgt.mods_csv != source.mods_csv);
            }

            out.push(ClusterSyncServerResult {
                server_id: tgt.id,
                server_name: tgt.name,
                success: err_msg.is_none(),
                backup_created,
                changes_applied: changes,
                error: err_msg,
            });
        }
        out
    })
    .await
    .map_err(|e| format!("Sync worker failed: {}", e))?;

    // Sync DB mod CSV only for targets that succeeded
    if sync_mods {
        let (src_mods_csv, ok_ids): (String, Vec<i64>) = {
            let db = state.db.lock().map_err(|e| e.to_string())?;
            let conn = db.get_connection().map_err(|e| e.to_string())?;
            let src_csv: String = if is_ase {
                conn.query_row("SELECT COALESCE(active_mods, '') FROM ase_servers WHERE id = ?1", [source_server_id], |r| r.get(0)).unwrap_or_default()
            } else {
                conn.query_row("SELECT COALESCE(mods, '') FROM servers WHERE id = ?1", [source_server_id], |r| r.get(0)).unwrap_or_default()
            };
            let ids = results.iter().filter(|r| r.success).map(|r| r.server_id).collect::<Vec<_>>();
            for tid in &ids {
                if is_ase {
                    let _ = conn.execute("UPDATE ase_servers SET active_mods = ?1 WHERE id = ?2", rusqlite::params![src_csv, tid]);
                } else {
                    let _ = conn.execute("UPDATE servers SET mods = ?1 WHERE id = ?2", rusqlite::params![src_csv, tid]);
                }
            }
            (src_csv, ids)
        };
        let _ = (src_mods_csv, ok_ids);
    }

    Ok(results)
}

// ── 3. Cluster Backup & Selective Restore ───────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClusterBackupRequest {
    pub cluster_id: i64,
    pub is_ase: bool,
    pub server_ids: Vec<i64>,
    pub include_saves: bool,
    pub include_profiles: bool,
    pub include_tribes: bool,
    pub include_configs: bool,
    pub include_mods: bool,
    pub include_shared_cluster: bool,
    pub label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClusterBackupManifest {
    pub cluster_id: i64,
    pub cluster_name: String,
    pub is_ase: bool,
    pub created_at: String,
    pub label: Option<String>,
    pub server_names: HashMap<i64, String>,
    pub include_saves: bool,
    pub include_profiles: bool,
    pub include_tribes: bool,
    pub include_configs: bool,
    pub include_mods: bool,
    pub include_shared_cluster: bool,
    pub shared_cluster_path: String,
    pub shared_file_count: usize,
    pub total_files: usize,
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClusterBackupSummary {
    pub file_path: String,
    pub file_name: String,
    pub size_bytes: u64,
    pub created_at: String,
    pub manifest: ClusterBackupManifest,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClusterRestorePreview {
    pub file_path: String,
    pub valid_archive: bool,
    pub error: Option<String>,
    pub manifest: Option<ClusterBackupManifest>,
    pub file_count: usize,
    pub servers_requiring_stop: Vec<String>,
    pub shared_data_impact: bool,
    pub sample_entries: Vec<String>,
}

fn add_filtered_dir_to_zip(
    zip: &mut ZipWriter<File>,
    root: &Path,
    zip_prefix: &str,
    opts: SimpleFileOptions,
    filter: impl Fn(&Path) -> bool,
) -> Result<usize, String> {
    if !root.exists() {
        return Ok(0);
    }
    let mut count = 0usize;
    for entry in WalkDir::new(root).into_iter().filter_map(|e| e.ok()) {
        let p = entry.path();
        if !p.is_file() || !filter(p) {
            continue;
        }
        let rel = p.strip_prefix(root).unwrap_or(p).to_string_lossy().replace('\\', "/");
        let zip_name = format!("{}/{}", zip_prefix.trim_end_matches('/'), rel);
        zip.start_file(&zip_name, opts).map_err(|e| e.to_string())?;
        let mut f = File::open(p).map_err(|e| e.to_string())?;
        std::io::copy(&mut f, zip).map_err(|e| e.to_string())?;
        count += 1;
    }
    Ok(count)
}

fn cluster_backups_root(cluster_id: i64, is_ase: bool) -> PathBuf {
    let prefix = if is_ase { "ase_cluster" } else { "asa_cluster" };
    crate::platform::Platform::default_backup_dir().join(format!("{}_{}", prefix, cluster_id))
}

#[tauri::command]
pub async fn create_cluster_backup(
    state: State<'_, AppState>,
    req: ClusterBackupRequest,
) -> Result<ClusterBackupSummary, String> {
    let (cluster, servers, _) = load_cluster_and_servers(&state, req.cluster_id, req.is_ase)?;
    let selected: Vec<ClusterServerMeta> = if req.server_ids.is_empty() {
        servers
    } else {
        servers.into_iter().filter(|s| req.server_ids.contains(&s.id)).collect()
    };

    tokio::task::spawn_blocking(move || -> Result<ClusterBackupSummary, String> {
        let out_dir = cluster_backups_root(cluster.id, cluster.is_ase);
        fs::create_dir_all(&out_dir).map_err(|e| format!("Failed to create backup dir: {}", e))?;
        let ts = chrono::Local::now().format("%Y%m%d_%H%M%S");
        let file_name = format!("cluster_{}_{}.zip", cluster.id, ts);
        let zip_path = out_dir.join(&file_name);
        let file = File::create(&zip_path).map_err(|e| format!("Failed to create archive: {}", e))?;
        let mut zip = ZipWriter::new(file);
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

        let mut total_files = 0usize;
        let mut server_names = HashMap::new();

        for srv in &selected {
            server_names.insert(srv.id, srv.name.clone());
            let base = PathBuf::from(&srv.install_path);
            if req.include_saves || req.include_profiles || req.include_tribes {
                let saved = base.join("ShooterGame").join("Saved").join("SavedArks");
                total_files += add_filtered_dir_to_zip(
                    &mut zip,
                    &saved,
                    &format!("servers/{}/SavedArks", srv.id),
                    opts,
                    |p| {
                        let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
                        if ext == "arkprofile" || ext == "profilebak" {
                            req.include_profiles
                        } else if ext == "arktribe" || ext == "tribebak" {
                            req.include_tribes
                        } else {
                            req.include_saves
                        }
                    },
                )?;
            }
            if req.include_configs {
                let cfg_dir = resolve_server_config_dir(&base, cluster.is_ase);
                total_files += add_filtered_dir_to_zip(
                    &mut zip,
                    &cfg_dir,
                    &format!("servers/{}/Config", srv.id),
                    opts,
                    |_| true,
                )?;
            }
            if req.include_mods {
                let mods_dir = base.join("ShooterGame").join("Binaries").join("Win64").join("ShooterGame").join("Mods");
                total_files += add_filtered_dir_to_zip(
                    &mut zip,
                    &mods_dir,
                    &format!("servers/{}/Mods", srv.id),
                    opts,
                    |_| true,
                )?;
            }
        }

        // Back up the shared cluster directory ONCE (never duplicated per server)
        let mut shared_file_count = 0usize;
        if req.include_shared_cluster && !cluster.cluster_path.trim().is_empty() {
            let shared_path = PathBuf::from(cluster.cluster_path.trim());
            if shared_path.exists() && shared_path.is_dir() {
                shared_file_count = add_filtered_dir_to_zip(
                    &mut zip,
                    &shared_path,
                    "shared_cluster",
                    opts,
                    |_| true,
                )?;
                total_files += shared_file_count;
            }
        }

        let created_at = chrono::Utc::now().to_rfc3339();
        let mut manifest = ClusterBackupManifest {
            cluster_id: cluster.id,
            cluster_name: cluster.name,
            is_ase: cluster.is_ase,
            created_at: created_at.clone(),
            label: req.label,
            server_names,
            include_saves: req.include_saves,
            include_profiles: req.include_profiles,
            include_tribes: req.include_tribes,
            include_configs: req.include_configs,
            include_mods: req.include_mods,
            include_shared_cluster: req.include_shared_cluster,
            shared_cluster_path: cluster.cluster_path,
            shared_file_count,
            total_files,
            sha256: None,
        };
        let manifest_json = serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?;
        zip.start_file("manifest.json", opts).map_err(|e| e.to_string())?;
        zip.write_all(manifest_json.as_bytes()).map_err(|e| e.to_string())?;
        zip.finish().map_err(|e| format!("Failed to finalize backup archive: {}", e))?;

        let size_bytes = fs::metadata(&zip_path).map(|m| m.len()).unwrap_or(0);
        let mut hasher = Sha256::new();
        let mut rf = File::open(&zip_path).map_err(|e| e.to_string())?;
        let mut buf = [0u8; 8192];
        loop {
            let n = rf.read(&mut buf).map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
        }
        manifest.sha256 = Some(hex::encode(hasher.finalize()));

        Ok(ClusterBackupSummary {
            file_path: zip_path.to_string_lossy().to_string(),
            file_name,
            size_bytes,
            created_at,
            manifest,
        })
    })
    .await
    .map_err(|e| format!("Cluster backup failed: {}", e))?
}

#[tauri::command]
pub async fn list_cluster_backups(
    cluster_id: i64,
    is_ase: bool,
) -> Result<Vec<ClusterBackupSummary>, String> {
    tokio::task::spawn_blocking(move || -> Result<Vec<ClusterBackupSummary>, String> {
        let dir = cluster_backups_root(cluster_id, is_ase);
        if !dir.exists() {
            return Ok(Vec::new());
        }
        let mut items = Vec::new();
        for entry in fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("zip") {
                continue;
            }
            let size_bytes = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            if let Ok(f) = File::open(&path) {
                if let Ok(mut archive) = ZipArchive::new(f) {
                    if let Ok(mut mf) = archive.by_name("manifest.json") {
                        let mut text = String::new();
                        if mf.read_to_string(&mut text).is_ok() {
                            if let Ok(manifest) = serde_json::from_str::<ClusterBackupManifest>(&text) {
                                items.push(ClusterBackupSummary {
                                    file_path: path.to_string_lossy().to_string(),
                                    file_name: path.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string(),
                                    size_bytes,
                                    created_at: manifest.created_at.clone(),
                                    manifest,
                                });
                            }
                        }
                    }
                }
            }
        }
        items.sort_by(|a, b| b.created_at.cmp(&a.created_at));
        Ok(items)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn preview_cluster_backup_restore(
    state: State<'_, AppState>,
    backup_path: String,
    cluster_id: i64,
    is_ase: bool,
) -> Result<ClusterRestorePreview, String> {
    let (_cluster, servers, _) = load_cluster_and_servers(&state, cluster_id, is_ase)?;
    let running_names: Vec<String> = servers
        .iter()
        .filter(|s| matches!(s.status.to_lowercase().as_str(), "running" | "online" | "starting" | "restarting" | "updating"))
        .map(|s| s.name.clone())
        .collect();

    tokio::task::spawn_blocking(move || -> ClusterRestorePreview {
        let f = match File::open(&backup_path) {
            Ok(f) => f,
            Err(e) => {
                return ClusterRestorePreview {
                    file_path: backup_path,
                    valid_archive: false,
                    error: Some(format!("Cannot open archive: {}", e)),
                    manifest: None,
                    file_count: 0,
                    servers_requiring_stop: running_names,
                    shared_data_impact: false,
                    sample_entries: vec![],
                }
            }
        };
        let mut archive = match ZipArchive::new(f) {
            Ok(a) => a,
            Err(e) => {
                return ClusterRestorePreview {
                    file_path: backup_path,
                    valid_archive: false,
                    error: Some(format!("Corrupted zip archive: {}", e)),
                    manifest: None,
                    file_count: 0,
                    servers_requiring_stop: running_names,
                    shared_data_impact: false,
                    sample_entries: vec![],
                }
            }
        };

        let mut sample_entries = Vec::new();
        let mut shared_data_impact = false;
        let mut unsafe_entry: Option<String> = None;
        for i in 0..archive.len() {
            if let Ok(entry) = archive.by_index(i) {
                let name = entry.name().to_string();
                if !is_safe_zip_entry_name(&name) {
                    unsafe_entry = Some(name);
                    break;
                }
                if name.starts_with("shared_cluster/") {
                    shared_data_impact = true;
                }
                if name != "manifest.json" && sample_entries.len() < 40 {
                    sample_entries.push(name);
                }
            }
        }
        if let Some(bad) = unsafe_entry {
            return ClusterRestorePreview {
                file_path: backup_path,
                valid_archive: false,
                error: Some(format!("Archive rejected due to unsafe path entry: {}", bad)),
                manifest: None,
                file_count: 0,
                servers_requiring_stop: running_names,
                shared_data_impact: false,
                sample_entries: vec![],
            };
        }

        let manifest = archive.by_name("manifest.json").ok().and_then(|mut mf| {
            let mut s = String::new();
            mf.read_to_string(&mut s).ok()?;
            serde_json::from_str::<ClusterBackupManifest>(&s).ok()
        });

        ClusterRestorePreview {
            file_path: backup_path,
            valid_archive: true,
            error: None,
            manifest,
            file_count: archive.len().saturating_sub(1),
            servers_requiring_stop: running_names,
            shared_data_impact,
            sample_entries,
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn restore_cluster_backup(
    state: State<'_, AppState>,
    backup_path: String,
    cluster_id: i64,
    is_ase: bool,
    restore_server_ids: Vec<i64>,
    restore_shared_cluster: bool,
) -> Result<usize, String> {
    let (cluster, servers, _) = load_cluster_and_servers(&state, cluster_id, is_ase)?;
    let target_servers: Vec<ClusterServerMeta> = servers
        .into_iter()
        .filter(|s| restore_server_ids.contains(&s.id))
        .collect();
    for srv in &target_servers {
        if matches!(srv.status.to_lowercase().as_str(), "running" | "online" | "starting" | "restarting" | "updating") {
            return Err(format!("Stop server '{}' before restoring backup data.", srv.name));
        }
    }
    let server_map: HashMap<i64, ClusterServerMeta> = target_servers.into_iter().map(|s| (s.id, s)).collect();
    let shared_root = PathBuf::from(cluster.cluster_path.trim());

    tokio::task::spawn_blocking(move || -> Result<usize, String> {
        let f = File::open(&backup_path).map_err(|e| format!("Failed to open archive: {}", e))?;
        let mut archive = ZipArchive::new(f).map_err(|e| format!("Invalid zip archive: {}", e))?;
        let mut restored = 0usize;

        for i in 0..archive.len() {
            let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
            if entry.is_dir() {
                continue;
            }
            let name = entry.name().replace('\\', "/");
            if name == "manifest.json" || !is_safe_zip_entry_name(&name) {
                continue;
            }

            let target_path: Option<PathBuf> = if let Some(rel) = name.strip_prefix("shared_cluster/") {
                if restore_shared_cluster && !shared_root.as_os_str().is_empty() {
                    Some(shared_root.join(rel))
                } else {
                    None
                }
            } else if let Some(rest) = name.strip_prefix("servers/") {
                let mut parts = rest.splitn(3, '/');
                if let (Some(id_str), Some(bucket), Some(rel)) = (parts.next(), parts.next(), parts.next()) {
                    if let Ok(sid) = id_str.parse::<i64>() {
                        server_map.get(&sid).and_then(|srv| {
                            let base = PathBuf::from(&srv.install_path);
                            match bucket {
                                "SavedArks" => Some(base.join("ShooterGame").join("Saved").join("SavedArks").join(rel)),
                                "Config" => Some(resolve_server_config_dir(&base, is_ase).join(rel)),
                                "Mods" => Some(base.join("ShooterGame").join("Binaries").join("Win64").join("ShooterGame").join("Mods").join(rel)),
                                _ => None,
                            }
                        })
                    } else {
                        None
                    }
                } else {
                    None
                }
            } else {
                None
            };

            if let Some(dst) = target_path {
                if let Some(parent) = dst.parent() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                let mut out = File::create(&dst).map_err(|e| format!("Failed restoring {:?}: {}", dst, e))?;
                std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
                restored += 1;
            }
        }
        Ok(restored)
    })
    .await
    .map_err(|e| e.to_string())?
}

// ── 4. Rolling Restart Orchestrator ─────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RollingRestartRequest {
    pub cluster_id: i64,
    pub is_ase: bool,
    pub order: Vec<i64>,
    pub delay_between_servers_secs: u64,
    pub warning_intervals_secs: Vec<u64>,
    pub broadcast_template: String,
    pub startup_timeout_secs: u64,
    /// "stop" | "continue"
    pub on_failure: String,
    pub backup_before_restart: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RollingRestartJobStatus {
    pub job_id: String,
    pub cluster_id: i64,
    pub is_ase: bool,
    /// "running" | "paused" | "completed" | "cancelled" | "failed"
    pub state: String,
    pub current_server_id: Option<i64>,
    pub current_server_name: Option<String>,
    pub current_step: String,
    pub completed_server_ids: Vec<i64>,
    pub failed_servers: Vec<(i64, String)>,
    pub order: Vec<i64>,
    pub message: String,
}

struct RollingJobControl {
    paused: bool,
    cancelled: bool,
    status: RollingRestartJobStatus,
}

lazy_static::lazy_static! {
    static ref ROLLING_JOBS: Arc<Mutex<HashMap<String, RollingJobControl>>> = Arc::new(Mutex::new(HashMap::new()));
}

fn job_key(cluster_id: i64, is_ase: bool) -> String {
    format!("{}:{}", if is_ase { "ASE" } else { "ASA" }, cluster_id)
}

fn update_job_status(app: &AppHandle, key: &str, f: impl FnOnce(&mut RollingRestartJobStatus)) {
    let snapshot = {
        if let Ok(mut jobs) = ROLLING_JOBS.lock() {
            if let Some(ctrl) = jobs.get_mut(key) {
                f(&mut ctrl.status);
                Some(ctrl.status.clone())
            } else {
                None
            }
        } else {
            None
        }
    };
    if let Some(s) = snapshot {
        let _ = app.emit("cluster-rolling-restart", s);
    }
}

async fn wait_if_paused_or_cancelled(key: &str) -> bool {
    loop {
        let (paused, cancelled) = ROLLING_JOBS
            .lock()
            .ok()
            .and_then(|j| j.get(key).map(|c| (c.paused, c.cancelled)))
            .unwrap_or((false, true));
        if cancelled {
            return true;
        }
        if !paused {
            return false;
        }
        tokio::time::sleep(std::time::Duration::from_millis(400)).await;
    }
}

#[tauri::command]
pub async fn get_cluster_rolling_restart_status(
    cluster_id: i64,
    is_ase: bool,
) -> Result<Option<RollingRestartJobStatus>, String> {
    let key = job_key(cluster_id, is_ase);
    let jobs = ROLLING_JOBS.lock().map_err(|e| e.to_string())?;
    Ok(jobs.get(&key).map(|j| j.status.clone()))
}

#[tauri::command]
pub async fn control_cluster_rolling_restart(
    app: AppHandle,
    cluster_id: i64,
    is_ase: bool,
    action: String,
) -> Result<Option<RollingRestartJobStatus>, String> {
    let key = job_key(cluster_id, is_ase);
    let snap = {
        let mut jobs = ROLLING_JOBS.lock().map_err(|e| e.to_string())?;
        let ctrl = jobs.get_mut(&key).ok_or_else(|| "No rolling restart job found for this cluster.".to_string())?;
        match action.as_str() {
            "pause" => {
                ctrl.paused = true;
                ctrl.status.state = "paused".into();
                ctrl.status.message = "Rolling restart paused.".into();
            }
            "resume" => {
                ctrl.paused = false;
                ctrl.status.state = "running".into();
                ctrl.status.message = "Rolling restart resumed.".into();
            }
            "cancel" => {
                ctrl.cancelled = true;
                ctrl.paused = false;
                ctrl.status.state = "cancelled".into();
                ctrl.status.message = "Cancelling remaining restarts...".into();
            }
            _ => return Err(format!("Unknown action: {}", action)),
        }
        ctrl.status.clone()
    };
    let _ = app.emit("cluster-rolling-restart", snap.clone());
    Ok(Some(snap))
}

#[tauri::command]
pub async fn start_cluster_rolling_restart(
    app: AppHandle,
    state: State<'_, AppState>,
    rcon_state: State<'_, RconState>,
    req: RollingRestartRequest,
) -> Result<RollingRestartJobStatus, String> {
    let (cluster, servers, _) = load_cluster_and_servers(&state, req.cluster_id, req.is_ase)?;
    let key = job_key(req.cluster_id, req.is_ase);

    let ordered_servers: Vec<ClusterServerMeta> = if req.order.is_empty() {
        servers
    } else {
        let mut list = Vec::new();
        for sid in &req.order {
            if let Some(s) = servers.iter().find(|x| x.id == *sid) {
                list.push(s.clone());
            }
        }
        list
    };
    if ordered_servers.is_empty() {
        return Err("No servers selected for rolling restart.".into());
    }

    let job_id = format!("rr_{}_{}", cluster.id, chrono::Utc::now().timestamp_millis());
    let initial_status = RollingRestartJobStatus {
        job_id: job_id.clone(),
        cluster_id: cluster.id,
        is_ase: cluster.is_ase,
        state: "running".into(),
        current_server_id: None,
        current_server_name: None,
        current_step: "initializing".into(),
        completed_server_ids: vec![],
        failed_servers: vec![],
        order: ordered_servers.iter().map(|s| s.id).collect(),
        message: format!("Starting rolling restart for {} server(s).", ordered_servers.len()),
    };

    {
        let mut jobs = ROLLING_JOBS.lock().map_err(|e| e.to_string())?;
        if let Some(existing) = jobs.get(&key) {
            if existing.status.state == "running" || existing.status.state == "paused" {
                return Err("A rolling restart is already active for this cluster.".into());
            }
        }
        jobs.insert(
            key.clone(),
            RollingJobControl {
                paused: false,
                cancelled: false,
                status: initial_status.clone(),
            },
        );
    }

    let rcon_svc = rcon_state.inner().0.clone();
    let app_clone = app.clone();
    let key_clone = key.clone();
    let startup_timeout = req.startup_timeout_secs.clamp(60, 1200);
    let delay_between = req.delay_between_servers_secs.min(600);
    let mut intervals = req.warning_intervals_secs.clone();
    intervals.sort_by(|a, b| b.cmp(a));

    let initial_emit = initial_status.clone();
    tauri::async_runtime::spawn(async move {
        use tauri::Manager;
        let _ = app_clone.emit("cluster-rolling-restart", initial_emit);

        for (idx, srv) in ordered_servers.iter().enumerate() {
            if wait_if_paused_or_cancelled(&key_clone).await {
                update_job_status(&app_clone, &key_clone, |s| {
                    s.state = "cancelled".into();
                    s.current_step = "cancelled".into();
                    s.message = "Rolling restart cancelled.".into();
                });
                return;
            }

            update_job_status(&app_clone, &key_clone, |s| {
                s.current_server_id = Some(srv.id);
                s.current_server_name = Some(srv.name.clone());
                s.current_step = "notifying".into();
                s.message = format!("Notifying players on '{}'...", srv.name);
            });

            // 1. Optional RCON warnings & countdown
            let rcon_id = if cluster.is_ase { -srv.id.abs() } else { srv.id };
            for secs in &intervals {
                if wait_if_paused_or_cancelled(&key_clone).await {
                    return;
                }
                let msg = req
                    .broadcast_template
                    .replace("{server}", &srv.name)
                    .replace("{seconds}", &secs.to_string());
                let _ = tokio::time::timeout(
                    std::time::Duration::from_secs(4),
                    rcon_svc.broadcast(rcon_id, &msg),
                )
                .await;
                let sleep_secs = (*secs).min(30);
                if sleep_secs > 0 {
                    update_job_status(&app_clone, &key_clone, |s| {
                        s.current_step = "countdown".into();
                        s.message = format!("Countdown {}s on '{}'...", secs, srv.name);
                    });
                    tokio::time::sleep(std::time::Duration::from_secs(sleep_secs)).await;
                }
            }

            // 2. SaveWorld
            update_job_status(&app_clone, &key_clone, |s| {
                s.current_step = "saving".into();
                s.message = format!("Saving world for '{}'...", srv.name);
            });
            let _ = tokio::time::timeout(
                std::time::Duration::from_secs(6),
                rcon_svc.save_world(rcon_id),
            )
            .await;

            // 3. Optional quick config/save backup
            if req.backup_before_restart {
                update_job_status(&app_clone, &key_clone, |s| {
                    s.current_step = "backing_up".into();
                    s.message = format!("Backing up '{}'...", srv.name);
                });
                let install_p = PathBuf::from(&srv.install_path);
                let backup_dir = crate::services::backup_service::BackupService::get_backup_dir(
                    &crate::platform::Platform::default_backup_dir(),
                    srv.id,
                );
                let opts = crate::models::BackupOptions {
                    include_configs: true,
                    include_mods: false,
                    include_saves: true,
                    include_cluster: false,
                    compression_level: 1,
                };
                let sid = srv.id;
                let _ = tokio::task::spawn_blocking(move || {
                    crate::services::backup_service::BackupService::create_backup(
                        &install_p,
                        &backup_dir,
                        sid,
                        crate::models::BackupType::PreRestart,
                        &opts,
                    )
                })
                .await;
            }

            // 4. Graceful stop & confirm exit
            update_job_status(&app_clone, &key_clone, |s| {
                s.current_step = "stopping".into();
                s.message = format!("Stopping '{}' gracefully...", srv.name);
            });
            let stop_err: Option<String> = {
                if let Some(app_state) = app_clone.try_state::<AppState>() {
                    if cluster.is_ase {
                        crate::ase::services::launcher::AseLauncher::stop_server(srv.id, &app_state)
                            .await
                            .err()
                    } else {
                        let _ = tokio::time::timeout(
                            std::time::Duration::from_secs(8),
                            rcon_svc.send_shutdown_command(srv.id, "DoExit"),
                        )
                        .await;
                        app_state
                            .process_manager
                            .stop_server_with_reason(
                                srv.id,
                                crate::services::process_manager::StopReason::UserAction,
                            )
                            .err()
                            .map(|e| e.to_string())
                    }
                } else {
                    Some("Application state unavailable.".into())
                }
            };

            if let Some(err) = stop_err {
                update_job_status(&app_clone, &key_clone, |s| {
                    s.failed_servers.push((srv.id, format!("Stop failed: {}", err)));
                    s.message = format!("Stop failed for '{}': {}", srv.name, err);
                });
                if req.on_failure != "continue" {
                    update_job_status(&app_clone, &key_clone, |s| {
                        s.state = "failed".into();
                        s.current_step = "failed".into();
                    });
                    return;
                }
                continue;
            }

            // 5. Start server
            update_job_status(&app_clone, &key_clone, |s| {
                s.current_step = "starting".into();
                s.message = format!("Starting '{}'...", srv.name);
            });

            let start_err: Option<String> = if let Some(app_state) = app_clone.try_state::<AppState>() {
                if cluster.is_ase {
                    crate::ase::services::launcher::AseLauncher::spawn_server(
                        app_clone.clone(),
                        srv.id,
                        &app_state,
                        None,
                    )
                    .await
                    .err()
                } else {
                    let launch_info = {
                        let db_res = app_state.db.lock();
                        match db_res {
                            Ok(db) => db.get_connection().ok().and_then(|conn| {
                                let row = conn.query_row(
                                    "SELECT install_path, map_name, session_name, game_port, query_port, rcon_port,
                                            COALESCE(rcon_enabled,1), max_players, server_password, admin_password,
                                            ip_address, custom_args, COALESCE(battleye,1)
                                     FROM servers WHERE id = ?1",
                                    [srv.id],
                                    |r| {
                                        Ok((
                                            r.get::<_, String>(0)?,
                                            r.get::<_, String>(1)?,
                                            r.get::<_, String>(2)?,
                                            r.get::<_, u16>(3)?,
                                            r.get::<_, u16>(4)?,
                                            r.get::<_, u16>(5)?,
                                            r.get::<_, i32>(6)? != 0,
                                            r.get::<_, i32>(7)?,
                                            r.get::<_, Option<String>>(8)?,
                                            r.get::<_, String>(9)?,
                                            r.get::<_, Option<String>>(10)?,
                                            r.get::<_, Option<String>>(11)?,
                                            r.get::<_, i32>(12)? != 0,
                                        ))
                                    },
                                ).ok()?;
                                let mods: Vec<String> = conn
                                    .prepare("SELECT mod_id FROM mods WHERE server_id = ?1 AND enabled = 1 ORDER BY load_order ASC")
                                    .ok()
                                    .and_then(|mut st| {
                                        st.query_map([srv.id], |r| r.get::<_, String>(0))
                                            .ok()
                                            .map(|rows| rows.filter_map(|x| x.ok()).collect())
                                    })
                                    .unwrap_or_default();
                                Some((row, mods))
                            }),
                            Err(_) => None,
                        }
                    };
                    match launch_info {
                        Some(((ip, map, sess, gp, qp, rp, re, mp, spw, apw, ipaddr, cargs, be), mods)) => {
                            let install_buf = PathBuf::from(&ip);
                            let res = app_state.process_manager.start_server(
                                srv.id,
                                "ASA",
                                &install_buf,
                                &map,
                                &sess,
                                gp,
                                qp,
                                rp,
                                re,
                                mp,
                                spw.as_deref(),
                                &apw,
                                ipaddr.as_deref(),
                                Some(&cluster.cluster_id_string),
                                Some(&cluster.cluster_path),
                                if mods.is_empty() { None } else { Some(mods.as_slice()) },
                                cargs.as_deref(),
                                be,
                            );
                            res.err().map(|e| e.to_string())
                        }
                        None => Some("Failed to load server launch info.".into()),
                    }
                }
            } else {
                Some("Application state unavailable.".into())
            };

            if let Some(err) = start_err {
                update_job_status(&app_clone, &key_clone, |s| {
                    s.failed_servers.push((srv.id, format!("Start failed: {}", err)));
                    s.message = format!("Start failed for '{}': {}", srv.name, err);
                });
                if req.on_failure != "continue" {
                    update_job_status(&app_clone, &key_clone, |s| {
                        s.state = "failed".into();
                        s.current_step = "failed".into();
                    });
                    return;
                }
                continue;
            }

            // 6. Wait for confirmed 'online' readiness (not just 'running' process)
            update_job_status(&app_clone, &key_clone, |s| {
                s.current_step = "waiting_ready".into();
                s.message = format!("Waiting for '{}' to report online...", srv.name);
            });
            let wait_start = std::time::Instant::now();
            let mut ready = false;
            while wait_start.elapsed().as_secs() < startup_timeout {
                if wait_if_paused_or_cancelled(&key_clone).await {
                    return;
                }
                let st_opt = app_clone.try_state::<AppState>().and_then(|st| {
                    let db = st.db.lock().ok()?;
                    let conn = db.get_connection().ok()?;
                    let table = if cluster.is_ase { "ase_servers" } else { "servers" };
                    conn.query_row(
                        &format!("SELECT status FROM {} WHERE id = ?1", table),
                        [srv.id],
                        |r| r.get::<_, String>(0),
                    )
                    .ok()
                });
                if st_opt.as_deref() == Some("online") {
                    ready = true;
                    break;
                }
                if matches!(st_opt.as_deref(), Some("crashed") | Some("stopped")) {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_secs(3)).await;
            }

            if ready {
                update_job_status(&app_clone, &key_clone, |s| {
                    s.completed_server_ids.push(srv.id);
                    s.message = format!("'{}' is back online.", srv.name);
                });
            } else {
                update_job_status(&app_clone, &key_clone, |s| {
                    s.failed_servers.push((srv.id, "Timed out waiting for online readiness".into()));
                    s.message = format!("'{}' did not reach online state before timeout.", srv.name);
                });
                if req.on_failure != "continue" {
                    update_job_status(&app_clone, &key_clone, |s| {
                        s.state = "failed".into();
                        s.current_step = "failed".into();
                    });
                    return;
                }
            }

            if idx + 1 < ordered_servers.len() && delay_between > 0 {
                tokio::time::sleep(std::time::Duration::from_secs(delay_between)).await;
            }
        }

        update_job_status(&app_clone, &key_clone, |s| {
            s.state = if s.failed_servers.is_empty() { "completed".into() } else { "failed".into() };
            s.current_step = s.state.clone();
            s.current_server_id = None;
            s.current_server_name = None;
            s.message = if s.failed_servers.is_empty() {
                "Rolling restart completed for all servers.".into()
            } else {
                format!("Rolling restart finished with {} failure(s).", s.failed_servers.len())
            };
        });
    });

    Ok(initial_status)
}

// ── 5. Custom Map Thumbnails (offline local cache) ──────────────────────────

fn thumbnails_dir() -> PathBuf {
    let backup = crate::platform::Platform::default_backup_dir();
    backup
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or(backup)
        .join("map_thumbnails")
}

#[tauri::command]
pub async fn save_custom_map_thumbnail(map_key: String, data_url: String) -> Result<String, String> {
    let key = sanitize_path_key(&map_key);
    if key.is_empty() {
        return Err("Invalid map key.".into());
    }
    let (meta, b64) = data_url
        .split_once(',')
        .ok_or_else(|| "Invalid data URL format.".to_string())?;
    let ext = if meta.contains("image/png") {
        "png"
    } else if meta.contains("image/jpeg") || meta.contains("image/jpg") {
        "jpg"
    } else if meta.contains("image/webp") {
        "webp"
    } else if meta.contains("image/gif") {
        "gif"
    } else {
        return Err("Unsupported image format. Use PNG, JPEG, WebP, or GIF.".into());
    };
    let bytes = BASE64_STD
        .decode(b64)
        .map_err(|e| format!("Invalid base64 image payload: {}", e))?;
    if bytes.len() > 4 * 1024 * 1024 {
        return Err("Image exceeds 4 MB limit.".into());
    }

    tokio::task::spawn_blocking(move || -> Result<String, String> {
        let dir = thumbnails_dir();
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        // Remove previous extension for same map key
        for old_ext in ["png", "jpg", "webp", "gif"] {
            let p = dir.join(format!("{}.{}", key, old_ext));
            if p.exists() {
                let _ = fs::remove_file(p);
            }
        }
        let target = dir.join(format!("{}.{}", key, ext));
        fs::write(&target, &bytes).map_err(|e| e.to_string())?;
        Ok(data_url)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn remove_custom_map_thumbnail(map_key: String) -> Result<(), String> {
    let key = sanitize_path_key(&map_key);
    if key.is_empty() {
        return Ok(());
    }
    tokio::task::spawn_blocking(move || {
        let dir = thumbnails_dir();
        for ext in ["png", "jpg", "webp", "gif"] {
            let p = dir.join(format!("{}.{}", key, ext));
            if p.exists() {
                let _ = fs::remove_file(p);
            }
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_custom_map_thumbnails() -> Result<HashMap<String, String>, String> {
    tokio::task::spawn_blocking(|| -> Result<HashMap<String, String>, String> {
        let dir = thumbnails_dir();
        let mut out = HashMap::new();
        if !dir.exists() {
            return Ok(out);
        }
        for entry in fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("").to_string();
            let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase();
            let mime = match ext.as_str() {
                "png" => "image/png",
                "jpg" | "jpeg" => "image/jpeg",
                "webp" => "image/webp",
                "gif" => "image/gif",
                _ => continue,
            };
            if let Ok(bytes) = fs::read(&path) {
                let encoded = BASE64_STD.encode(bytes);
                out.insert(stem, format!("data:{};base64,{}", mime, encoded));
            }
        }
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

// ── 6. Per-Cluster Topology Layout Persistence ──────────────────────────────

const UI_LAYOUT_SETTING_KEY: &str = "topology_ui_layout_v1";

#[tauri::command]
pub async fn save_cluster_ui_layout(
    state: State<'_, AppState>,
    cluster_id: i64,
    is_ase: bool,
    layout_json: String,
) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    let table = if is_ase { "ase_cluster_settings" } else { "cluster_settings" };
    conn.execute(
        &format!(
            "INSERT INTO {} (cluster_id, key, value, updated_at) VALUES (?1, ?2, ?3, datetime('now'))
             ON CONFLICT(cluster_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')",
            table
        ),
        rusqlite::params![cluster_id, UI_LAYOUT_SETTING_KEY, layout_json],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn get_cluster_ui_layout(
    state: State<'_, AppState>,
    cluster_id: i64,
    is_ase: bool,
) -> Result<Option<String>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    let table = if is_ase { "ase_cluster_settings" } else { "cluster_settings" };
    let val: Option<String> = conn
        .query_row(
            &format!("SELECT value FROM {} WHERE cluster_id = ?1 AND key = ?2", table),
            rusqlite::params![cluster_id, UI_LAYOUT_SETTING_KEY],
            |r| r.get(0),
        )
        .ok();
    Ok(val)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extract_flag_value_handles_quoted_paths_with_spaces() {
        let args = r#"-NoBattlEye -ClusterDirOverride="D:\ARK Servers\Cluster Data" -clusterid=MyCluster_01"#;
        assert_eq!(
            extract_flag_value(args, "-ClusterDirOverride").as_deref(),
            Some(r"D:\ARK Servers\Cluster Data")
        );
        assert_eq!(
            extract_flag_value(args, "-clusterid").as_deref(),
            Some("MyCluster_01")
        );
    }

    #[test]
    fn sync_diff_preserves_unique_identities_and_redacts_secrets() {
        let src = "[ServerSettings]\nSessionName=Source\nServerPassword=secret\nXPMultiplier=3.0\nHarvestAmountMultiplier=2.5\nClusterDirOverride=\"D:\\Cluster\"\n";
        let dst = "[ServerSettings]\nSessionName=Target\nServerPassword=other\nXPMultiplier=1.0\nHarvestAmountMultiplier=2.5\n";
        let mut secs = HashSet::new();
        secs.insert("gus".to_string());
        let diffs = compute_ini_diffs("GameUserSettings.ini", src, dst, &secs);
        assert_eq!(diffs.len(), 1);
        assert_eq!(diffs[0].key, "XPMultiplier");
        assert_eq!(diffs[0].source_value, "3.0");
    }

    #[test]
    fn zip_entry_guard_blocks_traversal_and_absolute_paths() {
        assert!(is_safe_zip_entry_name("shared_cluster/clusters/myid/player1"));
        assert!(!is_safe_zip_entry_name("../evil.exe"));
        assert!(!is_safe_zip_entry_name("servers/1/../../evil.exe"));
        assert!(!is_safe_zip_entry_name("/etc/passwd"));
    }

    #[test]
    fn port_binding_context_detects_wildcard_and_matches_same_ip() {
        assert!(ports_share_binding("", "192.168.1.5"));
        assert!(ports_share_binding("0.0.0.0", "192.168.1.5"));
        assert!(ports_share_binding("192.168.1.5", "192.168.1.5"));
        assert!(!ports_share_binding("192.168.1.5", "192.168.1.6"));
    }

    #[test]
    fn health_report_accepts_valid_path_with_spaces_and_flags_duplicate_port() {
        let tmp = std::env::temp_dir().join(format!("ARK Cluster Test {}", std::process::id()));
        let _ = fs::create_dir_all(&tmp);
        let cluster = ClusterMeta {
            id: 1,
            name: "Test Cluster".into(),
            cluster_path: tmp.to_string_lossy().to_string(),
            cluster_id_string: "TestCluster01".into(),
            is_ase: false,
        };
        let s1 = ClusterServerMeta {
            id: 1,
            name: "Island".into(),
            install_path: tmp.to_string_lossy().to_string(),
            map_name: "TheIsland_WP".into(),
            status: "stopped".into(),
            game_port: 7777,
            query_port: 27015,
            rcon_port: 27020,
            rcon_enabled: true,
            ip_address: "".into(),
            custom_args: "".into(),
            mods_csv: "".into(),
            crossplay: true,
        };
        let s2 = ClusterServerMeta {
            id: 2,
            name: "Scorched".into(),
            game_port: 7777,
            query_port: 27016,
            rcon_port: 27021,
            map_name: "ScorchedEarth_WP".into(),
            ..s1.clone()
        };
        let report = build_health_report_blocking(
            cluster,
            vec![s1.clone(), s2.clone()],
            vec![s1, s2],
            HashMap::new(),
        );
        let _ = fs::remove_dir_all(&tmp);
        assert!(report.checks.iter().any(|c| c.id == "cluster_dir_writable" && c.severity == "passed"));
        assert!(report.checks.iter().any(|c| c.id.starts_with("port_conflict_game_port") && c.severity == "critical"));
    }
}
