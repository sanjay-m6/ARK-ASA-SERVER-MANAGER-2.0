use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Key, Nonce,
};
use opendal::services::{B2Config, DropboxConfig, FtpConfig, GdriveConfig, Memory, S3Config};
use opendal::{Configurator, EntryMode, Operator};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use tauri::{Emitter, Manager};

const MAGIC_HEADER: &[u8; 6] = b"ARKCB1";
const FLAG_ZSTD: u8 = 0x01;
const FLAG_AES_GCM: u8 = 0x02;
const KDF_ROUNDS: usize = 4096;
const CLOUD_CONFIG_SETTINGS_KEY: &str = "cloud_backup_config";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum CloudProviderKind {
    S3,
    B2,
    Dropbox,
    Gdrive,
    Ftp,
    Memory,
}

impl Default for CloudProviderKind {
    fn default() -> Self {
        Self::S3
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct CloudBackupConfig {
    pub enabled: bool,
    pub provider: CloudProviderKind,
    pub remote_prefix: String,
    pub endpoint: Option<String>,
    pub region: Option<String>,
    pub bucket: Option<String>,
    pub bucket_id: Option<String>,
    pub access_key_id: Option<String>,
    pub secret_access_key: Option<String>,
    pub refresh_token: Option<String>,
    pub client_id: Option<String>,
    pub client_secret: Option<String>,
    pub compress_zstd: bool,
    pub encryption_passphrase: Option<String>,
}

impl Default for CloudBackupConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            provider: CloudProviderKind::S3,
            remote_prefix: "ark-backups".to_string(),
            endpoint: None,
            region: Some("us-east-1".to_string()),
            bucket: None,
            bucket_id: None,
            access_key_id: None,
            secret_access_key: None,
            refresh_token: None,
            client_id: None,
            client_secret: None,
            compress_zstd: true,
            encryption_passphrase: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudConnectionResult {
    pub success: bool,
    pub provider: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudRemoteEntry {
    pub path: String,
    pub name: String,
    pub size_bytes: u64,
    pub encrypted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudUploadResult {
    pub remote_key: String,
    pub original_bytes: u64,
    pub uploaded_bytes: u64,
    pub compressed: bool,
    pub encrypted: bool,
}

fn non_empty_opt(s: &Option<String>) -> Option<String> {
    s.as_ref()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

fn derive_aes256_key(passphrase: &str, salt: &[u8; 16]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(salt);
    hasher.update(passphrase.as_bytes());
    hasher.update(b"ARK-ASA-SM-CLOUD-KDF");
    let mut current: [u8; 32] = hasher.finalize().into();

    for _ in 0..KDF_ROUNDS {
        let mut round = Sha256::new();
        round.update(&current);
        round.update(salt);
        current = round.finalize().into();
    }
    current
}

/// Encode backup bytes with optional Zstd compression and AES-256-GCM encryption.
pub fn encode_payload(
    raw: &[u8],
    compress_zstd: bool,
    passphrase: Option<&str>,
) -> Result<(Vec<u8>, bool, bool), String> {
    let mut flags: u8 = 0;
    let body = if compress_zstd {
        flags |= FLAG_ZSTD;
        zstd::stream::encode_all(raw, 3)
            .map_err(|e| format!("Zstd compression failed: {}", e))?
    } else {
        raw.to_vec()
    };

    let pass = passphrase.map(|p| p.trim()).filter(|p| !p.is_empty());
    if let Some(secret) = pass {
        flags |= FLAG_AES_GCM;
        let salt: [u8; 16] = rand::random();
        let nonce_bytes: [u8; 12] = rand::random();
        let key_bytes = derive_aes256_key(secret, &salt);
        let key = Key::<Aes256Gcm>::from_slice(&key_bytes);
        let cipher = Aes256Gcm::new(key);
        let nonce = Nonce::from_slice(&nonce_bytes);
        let ciphertext = cipher
            .encrypt(nonce, body.as_slice())
            .map_err(|e| format!("AES-256-GCM encryption failed: {}", e))?;

        let mut out = Vec::with_capacity(MAGIC_HEADER.len() + 1 + 16 + 12 + ciphertext.len());
        out.extend_from_slice(MAGIC_HEADER);
        out.push(flags);
        out.extend_from_slice(&salt);
        out.extend_from_slice(&nonce_bytes);
        out.extend_from_slice(&ciphertext);
        Ok((out, compress_zstd, true))
    } else {
        let mut out = Vec::with_capacity(MAGIC_HEADER.len() + 1 + body.len());
        out.extend_from_slice(MAGIC_HEADER);
        out.push(flags);
        out.extend_from_slice(&body);
        Ok((out, compress_zstd, false))
    }
}

/// Decode an `ARKCB1` cloud backup envelope (or pass raw bytes through if legacy unheadered).
pub fn decode_payload(encoded: &[u8], passphrase: Option<&str>) -> Result<Vec<u8>, String> {
    if encoded.len() < MAGIC_HEADER.len() + 1 || &encoded[..6] != MAGIC_HEADER {
        return Ok(encoded.to_vec());
    }

    let flags = encoded[6];
    let rest = &encoded[7..];
    let is_compressed = (flags & FLAG_ZSTD) != 0;
    let is_encrypted = (flags & FLAG_AES_GCM) != 0;

    let plaintext = if is_encrypted {
        if rest.len() < 28 {
            return Err("Corrupted encrypted cloud backup header".to_string());
        }
        let secret = passphrase
            .map(|p| p.trim())
            .filter(|p| !p.is_empty())
            .ok_or_else(|| "Encryption passphrase is required to restore this cloud backup".to_string())?;
        let mut salt = [0u8; 16];
        salt.copy_from_slice(&rest[..16]);
        let nonce = Nonce::from_slice(&rest[16..28]);
        let ciphertext = &rest[28..];
        let key_bytes = derive_aes256_key(secret, &salt);
        let key = Key::<Aes256Gcm>::from_slice(&key_bytes);
        let cipher = Aes256Gcm::new(key);
        cipher
            .decrypt(nonce, ciphertext)
            .map_err(|_| "Cloud backup decryption failed (wrong passphrase or corrupted file)".to_string())?
    } else {
        rest.to_vec()
    };

    if is_compressed {
        zstd::stream::decode_all(plaintext.as_slice())
            .map_err(|e| format!("Zstd decompression failed: {}", e))
    } else {
        Ok(plaintext)
    }
}

fn normalized_prefix(prefix: &str) -> String {
    let trimmed = prefix.trim().trim_matches('/');
    if trimmed.is_empty() {
        "ark-backups".to_string()
    } else {
        trimmed.to_string()
    }
}

/// Build a configured OpenDAL `Operator` from `CloudBackupConfig`.
pub fn build_operator(config: &CloudBackupConfig) -> Result<Operator, String> {
    opendal::init_default_registry();

    let root_path = Some(format!("/{}/", normalized_prefix(&config.remote_prefix)));

    match config.provider {
        CloudProviderKind::S3 => {
            let bucket = non_empty_opt(&config.bucket)
                .ok_or_else(|| "S3/R2 bucket name is required".to_string())?;
            let mut cfg = S3Config::default();
            cfg.bucket = bucket;
            cfg.root = root_path;
            cfg.endpoint = non_empty_opt(&config.endpoint);
            cfg.region = Some(
                non_empty_opt(&config.region).unwrap_or_else(|| "us-east-1".to_string()),
            );
            cfg.access_key_id = non_empty_opt(&config.access_key_id);
            cfg.secret_access_key = non_empty_opt(&config.secret_access_key);
            cfg.disable_config_load = true;
            cfg.disable_ec2_metadata = true;
            Operator::new(cfg.into_builder())
                .map(|b| b.finish())
                .map_err(|e| format!("Failed to initialize S3 storage backend: {}", e))
        }
        CloudProviderKind::B2 => {
            let bucket = non_empty_opt(&config.bucket)
                .ok_or_else(|| "Backblaze B2 bucket name is required".to_string())?;
            let bucket_id = non_empty_opt(&config.bucket_id)
                .ok_or_else(|| "Backblaze B2 bucket ID is required".to_string())?;
            let mut cfg = B2Config::default();
            cfg.bucket = bucket;
            cfg.bucket_id = bucket_id;
            cfg.root = root_path;
            cfg.application_key_id = non_empty_opt(&config.access_key_id);
            cfg.application_key = non_empty_opt(&config.secret_access_key);
            Operator::new(cfg.into_builder())
                .map(|b| b.finish())
                .map_err(|e| format!("Failed to initialize Backblaze B2 backend: {}", e))
        }
        CloudProviderKind::Dropbox => {
            if non_empty_opt(&config.secret_access_key).is_none()
                && non_empty_opt(&config.refresh_token).is_none()
            {
                return Err("Dropbox access token or refresh token is required".to_string());
            }
            let mut cfg = DropboxConfig::default();
            cfg.root = root_path;
            cfg.access_token = non_empty_opt(&config.secret_access_key);
            cfg.refresh_token = non_empty_opt(&config.refresh_token);
            cfg.client_id = non_empty_opt(&config.client_id);
            cfg.client_secret = non_empty_opt(&config.client_secret);
            Operator::new(cfg.into_builder())
                .map(|b| b.finish())
                .map_err(|e| format!("Failed to initialize Dropbox backend: {}", e))
        }
        CloudProviderKind::Gdrive => {
            if non_empty_opt(&config.secret_access_key).is_none()
                && non_empty_opt(&config.refresh_token).is_none()
            {
                return Err("Google Drive access token or refresh token is required".to_string());
            }
            let mut cfg = GdriveConfig::default();
            cfg.root = root_path;
            cfg.access_token = non_empty_opt(&config.secret_access_key);
            cfg.refresh_token = non_empty_opt(&config.refresh_token);
            cfg.client_id = non_empty_opt(&config.client_id);
            cfg.client_secret = non_empty_opt(&config.client_secret);
            Operator::new(cfg.into_builder())
                .map(|b| b.finish())
                .map_err(|e| format!("Failed to initialize Google Drive backend: {}", e))
        }
        CloudProviderKind::Ftp => {
            let endpoint = non_empty_opt(&config.endpoint)
                .ok_or_else(|| "FTP endpoint (e.g. ftp://host:21) is required".to_string())?;
            let mut cfg = FtpConfig::default();
            cfg.endpoint = Some(endpoint);
            cfg.root = root_path;
            cfg.user = non_empty_opt(&config.access_key_id);
            cfg.password = non_empty_opt(&config.secret_access_key);
            Operator::new(cfg.into_builder())
                .map(|b| b.finish())
                .map_err(|e| format!("Failed to initialize FTP backend: {}", e))
        }
        CloudProviderKind::Memory => Operator::new(Memory::default())
            .map(|b| b.finish())
            .map_err(|e| format!("Failed to initialize memory backend: {}", e)),
    }
}

pub struct CloudBackupService;

impl CloudBackupService {
    pub fn load_config(conn: &rusqlite::Connection) -> CloudBackupConfig {
        conn.query_row(
            "SELECT value FROM settings WHERE key = ?1",
            [CLOUD_CONFIG_SETTINGS_KEY],
            |row| row.get::<_, String>(0),
        )
        .ok()
        .and_then(|json| serde_json::from_str::<CloudBackupConfig>(&json).ok())
        .unwrap_or_default()
    }

    pub fn save_config(
        conn: &rusqlite::Connection,
        config: &CloudBackupConfig,
    ) -> Result<(), String> {
        let json = serde_json::to_string(config)
            .map_err(|e| format!("Failed to serialize cloud config: {}", e))?;
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            rusqlite::params![CLOUD_CONFIG_SETTINGS_KEY, json],
        )
        .map_err(|e| format!("Failed to save cloud backup config: {}", e))?;
        Ok(())
    }

    pub async fn test_connection(
        config: &CloudBackupConfig,
    ) -> Result<CloudConnectionResult, String> {
        let op = build_operator(config)?;
        match op.check().await {
            Ok(_) => Ok(CloudConnectionResult {
                success: true,
                provider: format!("{:?}", config.provider).to_lowercase(),
                message: "Connected to cloud storage backend and verified access.".to_string(),
            }),
            Err(e) => Err(format!("Cloud storage connectivity check failed: {}", e)),
        }
    }

    pub async fn upload_backup_with_operator(
        op: &Operator,
        config: &CloudBackupConfig,
        local_path: &Path,
        server_id: i64,
    ) -> Result<CloudUploadResult, String> {
        if !local_path.exists() || !local_path.is_file() {
            return Err(format!(
                "Backup file does not exist: {}",
                local_path.display()
            ));
        }

        let file_name = local_path
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| "Invalid backup file name".to_string())?;

        let raw = tokio::fs::read(local_path)
            .await
            .map_err(|e| format!("Failed to read local backup: {}", e))?;
        let original_bytes = raw.len() as u64;

        let passphrase = config.encryption_passphrase.clone();
        let compress = config.compress_zstd;
        let (encoded, compressed, encrypted) = tokio::task::spawn_blocking(move || {
            encode_payload(&raw, compress, passphrase.as_deref())
        })
        .await
        .map_err(|e| format!("Cloud backup encoding task failed: {}", e))??;

        let uploaded_bytes = encoded.len() as u64;
        let remote_key = format!("server_{}/{}.arkcb", server_id, file_name);

        op.write(&remote_key, encoded)
            .await
            .map_err(|e| format!("Cloud upload failed for '{}': {}", remote_key, e))?;

        Ok(CloudUploadResult {
            remote_key,
            original_bytes,
            uploaded_bytes,
            compressed,
            encrypted,
        })
    }

    pub async fn upload_backup(
        config: &CloudBackupConfig,
        local_path: &Path,
        server_id: i64,
    ) -> Result<CloudUploadResult, String> {
        let op = build_operator(config)?;
        Self::upload_backup_with_operator(&op, config, local_path, server_id).await
    }

    pub async fn list_remote_with_operator(
        op: &Operator,
        subprefix: Option<&str>,
    ) -> Result<Vec<CloudRemoteEntry>, String> {
        let target = subprefix
            .map(|s| s.trim_matches('/').to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_default();
        let list_path = if target.is_empty() {
            "/".to_string()
        } else {
            format!("{}/", target)
        };

        let entries = op
            .list_with(&list_path)
            .recursive(true)
            .await
            .map_err(|e| format!("Failed to list cloud backups: {}", e))?;

        let mut results = Vec::new();
        for entry in entries {
            let meta = entry.metadata();
            if meta.mode() == EntryMode::FILE {
                let path = entry.path().trim_start_matches('/').to_string();
                let name = entry.name().to_string();
                let encrypted = name.ends_with(".arkcb");
                results.push(CloudRemoteEntry {
                    path,
                    name,
                    size_bytes: meta.content_length(),
                    encrypted,
                });
            }
        }
        results.sort_by(|a, b| b.path.cmp(&a.path));
        Ok(results)
    }

    pub async fn download_backup_with_operator(
        op: &Operator,
        remote_key: &str,
        dest_path: &Path,
        passphrase: Option<&str>,
    ) -> Result<u64, String> {
        let key = remote_key.trim_start_matches('/');
        if key.is_empty() || key.contains("..") {
            return Err("Invalid cloud backup object key".to_string());
        }
        let buf = op
            .read(key)
            .await
            .map_err(|e| format!("Failed to download cloud backup '{}': {}", key, e))?;
        let raw_bytes = buf.to_vec();
        let pass = passphrase.map(|p| p.to_string());

        let decoded = tokio::task::spawn_blocking(move || decode_payload(&raw_bytes, pass.as_deref()))
            .await
            .map_err(|e| format!("Decode worker failed: {}", e))??;

        if let Some(parent) = dest_path.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|e| format!("Failed to create destination folder: {}", e))?;
        }
        tokio::fs::write(dest_path, &decoded)
            .await
            .map_err(|e| format!("Failed to write restored download: {}", e))?;

        Ok(decoded.len() as u64)
    }

    /// Spawn async cloud upload right after local backup completes if both
    /// server policy `cloud_sync_enabled` and global cloud config `enabled` are active.
    pub fn maybe_auto_sync_after_backup(
        app_handle: &tauri::AppHandle,
        server_id: i64,
        local_path: PathBuf,
    ) {
        let config_opt: Option<CloudBackupConfig> = app_handle
            .try_state::<crate::AppState>()
            .and_then(|state| {
                let db = state.db.lock().ok()?;
                let conn = db.get_connection().ok()?;
                let policy_sync: bool = conn
                    .query_row(
                        "SELECT COALESCE(cloud_sync_enabled, 0) FROM backup_policies WHERE server_id = ?1",
                        [server_id],
                        |row| Ok(row.get::<_, i32>(0)? != 0),
                    )
                    .unwrap_or(false);
                if !policy_sync {
                    return None;
                }
                let cfg = Self::load_config(&conn);
                if cfg.enabled {
                    Some(cfg)
                } else {
                    None
                }
            });

        let Some(cfg) = config_opt else {
            return;
        };

        let app = app_handle.clone();
        tauri::async_runtime::spawn(async move {
            log::info!(
                "☁️ [CloudBackup] Starting automatic cloud sync for server {} ({:?})",
                server_id,
                local_path
            );
            match Self::upload_backup(&cfg, &local_path, server_id).await {
                Ok(res) => {
                    log::info!(
                        "☁️ [CloudBackup] Uploaded '{}' ({} -> {} bytes)",
                        res.remote_key,
                        res.original_bytes,
                        res.uploaded_bytes
                    );
                    let _ = app.emit("cloud-backup-synced", &res);
                }
                Err(e) => {
                    log::error!(
                        "☁️ [CloudBackup] Automatic cloud sync failed for server {}: {}",
                        server_id,
                        e
                    );
                }
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cloud_backup_zstd_and_aes256_gcm_roundtrip_and_tamper_checks() {
        let sample = b"TheIsland.ark-binary-save-payload-repeated-repeated-repeated-1234567890";
        let (encoded, compressed, encrypted) =
            encode_payload(sample, true, Some("SuperSecretClusterKey!")).unwrap();
        assert!(compressed);
        assert!(encrypted);
        assert_eq!(&encoded[..6], b"ARKCB1");

        // Correct passphrase recovers exact original bytes
        let decoded = decode_payload(&encoded, Some("SuperSecretClusterKey!")).unwrap();
        assert_eq!(decoded, sample);

        // Wrong passphrase must fail authentication
        assert!(decode_payload(&encoded, Some("WrongPassphrase")).is_err());
        assert!(decode_payload(&encoded, None).is_err());

        // Bit flip anywhere in ciphertext must fail GCM tag check
        let mut tampered = encoded.clone();
        let last = tampered.len() - 1;
        tampered[last] ^= 0xFF;
        assert!(decode_payload(&tampered, Some("SuperSecretClusterKey!")).is_err());

        // Compressed-only without encryption also roundtrips cleanly
        let (comp_only, comp2, enc2) = encode_payload(sample, true, None).unwrap();
        assert!(comp2 && !enc2);
        assert_eq!(decode_payload(&comp_only, None).unwrap(), sample);
    }

    #[tokio::test]
    async fn cloud_backup_opendal_memory_upload_list_download_roundtrip() {
        let dir = std::env::temp_dir().join(format!("ark_cloud_bak_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let local_zip = dir.join("backup_7_test.zip");
        let original = vec![0xABu8; 4096];
        std::fs::write(&local_zip, &original).unwrap();

        let mut cfg = CloudBackupConfig::default();
        cfg.enabled = true;
        cfg.provider = CloudProviderKind::Memory;
        cfg.compress_zstd = true;
        cfg.encryption_passphrase = Some("UnitTestKey#42".to_string());

        let op = build_operator(&cfg).unwrap();
        let uploaded =
            CloudBackupService::upload_backup_with_operator(&op, &cfg, &local_zip, 7)
                .await
                .unwrap();
        assert_eq!(uploaded.remote_key, "server_7/backup_7_test.zip.arkcb");
        assert!(uploaded.compressed && uploaded.encrypted);

        let remote_entries = CloudBackupService::list_remote_with_operator(&op, Some("server_7"))
            .await
            .unwrap();
        assert_eq!(remote_entries.len(), 1);
        assert!(remote_entries[0].encrypted);

        let restored_path = dir.join("restored_backup.zip");
        let written = CloudBackupService::download_backup_with_operator(
            &op,
            &uploaded.remote_key,
            &restored_path,
            Some("UnitTestKey#42"),
        )
        .await
        .unwrap();
        assert_eq!(written, original.len() as u64);
        assert_eq!(std::fs::read(&restored_path).unwrap(), original);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
