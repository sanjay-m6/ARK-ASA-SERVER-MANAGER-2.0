use serde::Serialize;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use walkdir::WalkDir;
use zip::ZipArchive;

const UE_METADATA_NOISE: &[&str] = &[
    "None",
    "StrProperty",
    "IntProperty",
    "UInt64Property",
    "UInt32Property",
    "FloatProperty",
    "DoubleProperty",
    "BoolProperty",
    "ByteProperty",
    "ArrayProperty",
    "StructProperty",
    "ObjectProperty",
    "NameProperty",
    "TextProperty",
    "MapProperty",
    "SetProperty",
    "PrimalPlayerDataStruct",
    "PrimalPlayerData",
    "PrimalTribeData",
    "MyData",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArkProfileSummary {
    pub file_name: String,
    pub relative_path: String,
    pub player_id: String,
    pub steam_name: Option<String>,
    pub character_name: Option<String>,
    pub tribe_name: Option<String>,
    pub size_bytes: u64,
    pub modified_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtractedTribeLog {
    pub timestamp: String,
    pub day: i32,
    pub tribe_name: Option<String>,
    pub event_type: String,
    pub message: String,
    pub raw_line: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArkTribeSummary {
    pub file_name: String,
    pub relative_path: String,
    pub tribe_id: String,
    pub tribe_name: Option<String>,
    pub log_count: usize,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveInspectSummary {
    pub profiles: Vec<ArkProfileSummary>,
    pub tribes: Vec<ArkTribeSummary>,
    pub extracted_logs: Vec<ExtractedTribeLog>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupSaveEntry {
    pub entry_path: String,
    pub file_name: String,
    pub kind: String, // "profile" | "tribe"
    pub size_bytes: u64,
}

fn is_human_str(s: &str) -> bool {
    let trimmed = s.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return false;
    }
    if UE_METADATA_NOISE.contains(&trimmed) {
        return false;
    }
    let bad_ctrl = trimmed
        .chars()
        .filter(|&c| c.is_control() && c != '\n' && c != '\r' && c != '\t')
        .count();
    bad_ctrl == 0 && trimmed.chars().any(|c| !c.is_whitespace())
}

/// Extract length-prefixed UE4/UE5 `FString`s (both UTF-8/ASCII positive length and UTF-16LE negative length).
pub fn extract_ue_strings(data: &[u8]) -> Vec<(usize, String)> {
    let mut out = Vec::new();
    let len = data.len();
    let mut i = 0usize;

    while i + 5 <= len {
        let raw_len = i32::from_le_bytes([data[i], data[i + 1], data[i + 2], data[i + 3]]);

        if raw_len > 1 && raw_len <= 4096 {
            let byte_len = raw_len as usize;
            let end = i + 4 + byte_len;
            if end <= len && data[end - 1] == 0 {
                let slice = &data[i + 4..end - 1];
                if !slice.is_empty() && !slice.contains(&0) {
                    if let Ok(s) = std::str::from_utf8(slice) {
                        if is_human_str(s) {
                            out.push((i, s.trim().to_string()));
                            i = end;
                            continue;
                        }
                    }
                }
            }
        } else if raw_len < -1 && raw_len >= -2048 {
            let char_count = (-raw_len) as usize;
            let byte_len = char_count * 2;
            let end = i + 4 + byte_len;
            if end <= len && data[end - 2] == 0 && data[end - 1] == 0 {
                let u16_slice: Vec<u16> = data[i + 4..end - 2]
                    .chunks_exact(2)
                    .map(|c| u16::from_le_bytes([c[0], c[1]]))
                    .collect();
                if let Ok(s) = String::from_utf16(&u16_slice) {
                    if is_human_str(&s) {
                        out.push((i, s.trim().to_string()));
                        i = end;
                        continue;
                    }
                }
            }
        }

        i += 1;
    }

    out
}

pub fn strip_rich_tags(input: &str) -> String {
    let skip_prefix = input.find(": ").map(|p| p + 2).unwrap_or(0);
    let trimmed = &input[skip_prefix..];
    let mut result = String::with_capacity(trimmed.len());
    let mut in_tag = false;
    for ch in trimmed.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => result.push(ch),
            _ => {}
        }
    }
    result.trim().to_string()
}

pub fn classify_event_type(message: &str) -> String {
    let lower = message.to_lowercase();
    if lower.contains("tamed") {
        "tamed".to_string()
    } else if lower.contains("was killed") {
        if lower.contains("tribemember") || lower.contains("your") {
            "member_killed".to_string()
        } else {
            "enemy_killed".to_string()
        }
    } else if lower.contains("killed") {
        "killed".to_string()
    } else if lower.contains("destroyed") {
        "destroyed".to_string()
    } else if lower.contains("demolished") {
        "demolished".to_string()
    } else if lower.contains("starved") {
        "starved".to_string()
    } else if lower.contains("claimed") || lower.contains("unclaimed") {
        "claimed".to_string()
    } else if lower.contains("added") || lower.contains("joined") {
        "member_added".to_string()
    } else if lower.contains("removed") || lower.contains("left") || lower.contains("kicked") {
        "member_removed".to_string()
    } else if lower.contains("renamed") {
        "tribe_renamed".to_string()
    } else if lower.contains("uploaded") || lower.contains("downloaded") {
        "transfer".to_string()
    } else {
        "other".to_string()
    }
}

fn find_value_after_key(strings: &[(usize, String)], key: &str) -> Option<String> {
    let pos = strings.iter().position(|(_, s)| s == key)?;
    for (_, candidate) in strings.iter().skip(pos + 1).take(4) {
        if candidate != key && !candidate.starts_with("Day ") {
            return Some(candidate.clone());
        }
    }
    None
}

fn parse_day_log_string(line: &str, tribe_name: Option<&str>) -> Option<ExtractedTribeLog> {
    let trimmed = line.trim();
    if !trimmed.starts_with("Day ") {
        return None;
    }
    let after_day = trimmed.get(4..)?;
    let day: i32 = after_day.split(',').next()?.trim().parse().ok()?;
    let timestamp = trimmed
        .find(", ")
        .and_then(|start| {
            let after = &trimmed[start + 2..];
            after.find(": ").map(|end| after[..end].trim().to_string())
        })
        .unwrap_or_default();
    let message = strip_rich_tags(trimmed);
    if message.is_empty() {
        return None;
    }
    let event_type = classify_event_type(&message);
    Some(ExtractedTribeLog {
        timestamp,
        day,
        tribe_name: tribe_name.map(|s| s.to_string()),
        event_type,
        message,
        raw_line: trimmed.to_string(),
    })
}

pub fn inspect_arktribe_bytes(
    data: &[u8],
    file_name: &str,
    relative_path: &str,
) -> (ArkTribeSummary, Vec<ExtractedTribeLog>) {
    let strings = extract_ue_strings(data);
    let tribe_name = find_value_after_key(&strings, "TribeName");
    let tribe_id = Path::new(file_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(file_name)
        .to_string();

    let mut logs = Vec::new();
    for (_, s) in &strings {
        if let Some(entry) = parse_day_log_string(s, tribe_name.as_deref()) {
            logs.push(entry);
        }
    }

    let summary = ArkTribeSummary {
        file_name: file_name.to_string(),
        relative_path: relative_path.to_string(),
        tribe_id,
        tribe_name,
        log_count: logs.len(),
        size_bytes: data.len() as u64,
    };
    (summary, logs)
}

pub fn inspect_arkprofile_bytes(
    data: &[u8],
    file_name: &str,
    relative_path: &str,
    modified_at: Option<String>,
) -> ArkProfileSummary {
    let strings = extract_ue_strings(data);
    let steam_name = find_value_after_key(&strings, "PlayerName")
        .or_else(|| find_value_after_key(&strings, "SavedNetworkAddress"));
    let character_name = find_value_after_key(&strings, "PlayerCharacterName");
    let tribe_name = find_value_after_key(&strings, "TribeName");
    let player_id = Path::new(file_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(file_name)
        .to_string();

    ArkProfileSummary {
        file_name: file_name.to_string(),
        relative_path: relative_path.to_string(),
        player_id,
        steam_name,
        character_name,
        tribe_name,
        size_bytes: data.len() as u64,
        modified_at,
    }
}

pub fn inspect_saved_dir(install_path: &Path) -> Result<SaveInspectSummary, String> {
    let saved_root = install_path.join("ShooterGame").join("Saved");
    if !saved_root.exists() {
        return Ok(SaveInspectSummary {
            profiles: Vec::new(),
            tribes: Vec::new(),
            extracted_logs: Vec::new(),
        });
    }

    let mut profiles = Vec::new();
    let mut tribes = Vec::new();
    let mut extracted_logs = Vec::new();

    for entry in WalkDir::new(&saved_root)
        .max_depth(4)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase());
        let Some(ext) = ext else { continue };
        if ext != "arkprofile" && ext != "arktribe" {
            continue;
        }

        let file_name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or_default()
            .to_string();
        let rel = path
            .strip_prefix(&saved_root)
            .unwrap_or(path)
            .to_string_lossy()
            .replace('\\', "/");

        let Ok(bytes) = fs::read(path) else { continue };

        if ext == "arkprofile" {
            let modified_at = entry
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .map(|t| {
                    let dt: chrono::DateTime<chrono::Utc> = t.into();
                    dt.to_rfc3339()
                });
            profiles.push(inspect_arkprofile_bytes(&bytes, &file_name, &rel, modified_at));
        } else if ext == "arktribe" {
            let (summary, logs) = inspect_arktribe_bytes(&bytes, &file_name, &rel);
            tribes.push(summary);
            extracted_logs.extend(logs);
        }
    }

    extracted_logs.sort_by(|a, b| b.day.cmp(&a.day));
    profiles.sort_by(|a, b| a.file_name.cmp(&b.file_name));
    tribes.sort_by(|a, b| a.file_name.cmp(&b.file_name));

    Ok(SaveInspectSummary {
        profiles,
        tribes,
        extracted_logs,
    })
}

pub fn list_backup_save_entries(backup_zip: &Path) -> Result<Vec<BackupSaveEntry>, String> {
    let file = File::open(backup_zip)
        .map_err(|e| format!("Failed to open backup archive: {}", e))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| format!("Invalid ZIP archive: {}", e))?;

    let mut entries = Vec::new();
    for i in 0..archive.len() {
        let Ok(item) = archive.by_index(i) else { continue };
        if item.is_dir() {
            continue;
        }
        let Some(enclosed) = item.enclosed_name() else { continue };
        let rel = enclosed.to_string_lossy().replace('\\', "/");
        let lower = rel.to_ascii_lowercase();
        let kind = if lower.ends_with(".arkprofile") {
            "profile"
        } else if lower.ends_with(".arktribe") {
            "tribe"
        } else {
            continue;
        };
        let file_name = enclosed
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or_default()
            .to_string();

        entries.push(BackupSaveEntry {
            entry_path: rel,
            file_name,
            kind: kind.to_string(),
            size_bytes: item.size(),
        });
    }
    entries.sort_by(|a, b| a.entry_path.cmp(&b.entry_path));
    Ok(entries)
}

fn sanitize_zip_rel_path(entry_path: &str) -> Result<PathBuf, String> {
    let trimmed = entry_path.trim().trim_start_matches(['/', '\\']);
    if trimmed.is_empty() {
        return Err("Archive entry path cannot be empty".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    if !(lower.ends_with(".arkprofile") || lower.ends_with(".arktribe")) {
        return Err("Only .arkprofile or .arktribe files can be selectively restored".to_string());
    }

    let mut clean = PathBuf::new();
    for comp in Path::new(&trimmed.replace('\\', "/")).components() {
        match comp {
            Component::Normal(p) => clean.push(p),
            Component::CurDir => {}
            _ => return Err(format!("Unsafe archive path: {}", entry_path)),
        }
    }
    Ok(clean)
}

/// Extract and restore a single `.arkprofile` or `.arktribe` entry from a backup ZIP,
/// staging any existing live file to `.bak_<timestamp>` first.
pub fn restore_single_save_entry(
    backup_zip: &Path,
    server_install_path: &Path,
    entry_path: &str,
) -> Result<String, String> {
    let clean_rel = sanitize_zip_rel_path(entry_path)?;
    let normalized_req = clean_rel.to_string_lossy().replace('\\', "/");

    let file = File::open(backup_zip)
        .map_err(|e| format!("Failed to open backup archive: {}", e))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| format!("Invalid ZIP archive: {}", e))?;

    let mut data = Vec::new();
    {
        let mut found = None;
        for i in 0..archive.len() {
            if let Ok(item) = archive.by_index(i) {
                if let Some(enclosed) = item.enclosed_name() {
                    if enclosed.to_string_lossy().replace('\\', "/") == normalized_req {
                        found = Some(i);
                        break;
                    }
                }
            }
        }
        let idx = found.ok_or_else(|| {
            format!("Save entry '{}' was not found inside backup archive", normalized_req)
        })?;
        let mut entry = archive.by_index(idx).map_err(|e| e.to_string())?;
        entry
            .read_to_end(&mut data)
            .map_err(|e| format!("Failed to read entry from ZIP: {}", e))?;
    }

    let saved_root = server_install_path.join("ShooterGame").join("Saved");
    fs::create_dir_all(&saved_root)
        .map_err(|e| format!("Failed to prepare Saved directory: {}", e))?;

    // Map `SavedArks/...`, `ShooterGame/Saved/...`, or bare filename safely into Saved/
    let target_rel = if normalized_req.starts_with("ShooterGame/Saved/") {
        PathBuf::from(normalized_req.trim_start_matches("ShooterGame/Saved/"))
    } else if normalized_req.starts_with("SavedArks")
        || normalized_req.starts_with("Clusters")
    {
        clean_rel.clone()
    } else {
        PathBuf::from("SavedArks").join(&clean_rel)
    };

    let dest_path = saved_root.join(target_rel);
    if let Some(parent) = dest_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create target save directory: {}", e))?;
    }

    let canonical_saved = fs::canonicalize(&saved_root)
        .map_err(|e| format!("Failed to canonicalize Saved root: {}", e))?;
    let canonical_parent = fs::canonicalize(dest_path.parent().ok_or("Missing parent")?)
        .map_err(|e| format!("Failed to canonicalize target folder: {}", e))?;
    if !canonical_parent.starts_with(&canonical_saved) {
        return Err("Refusing restore outside ShooterGame/Saved".to_string());
    }

    // Preserve previous file with `.bak_<timestamp>` before replacing
    if dest_path.exists() {
        let stamp = chrono::Local::now().format("%Y%m%d_%H%M%S");
        let bak_name = format!(
            "{}.bak_{}",
            dest_path
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("profile"),
            stamp
        );
        let bak_path = dest_path.with_file_name(bak_name);
        fs::copy(&dest_path, &bak_path)
            .map_err(|e| format!("Failed to stage safety backup of existing save: {}", e))?;
    }

    let mut out = File::create(&dest_path)
        .map_err(|e| format!("Failed to write restored profile/tribe: {}", e))?;
    out.write_all(&data)
        .map_err(|e| format!("Failed to flush restored profile/tribe: {}", e))?;

    Ok(dest_path.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use zip::write::FileOptions;
    use zip::ZipWriter;

    fn push_ue_ascii(buf: &mut Vec<u8>, s: &str) {
        let len = (s.len() + 1) as i32;
        buf.extend_from_slice(&len.to_le_bytes());
        buf.extend_from_slice(s.as_bytes());
        buf.push(0);
    }

    fn push_ue_utf16(buf: &mut Vec<u8>, s: &str) {
        let units: Vec<u16> = s.encode_utf16().chain(std::iter::once(0)).collect();
        let neg_len = -(units.len() as i32);
        buf.extend_from_slice(&neg_len.to_le_bytes());
        for u in units {
            buf.extend_from_slice(&u.to_le_bytes());
        }
    }

    #[test]
    fn binary_arktribe_and_arkprofile_parser_extracts_utf8_utf16_and_logs() {
        let mut tribe_buf = vec![0x01, 0x02, 0x03, 0x04];
        push_ue_ascii(&mut tribe_buf, "TribeName");
        push_ue_ascii(&mut tribe_buf, "StrProperty");
        push_ue_ascii(&mut tribe_buf, "Alpha Tribe");
        push_ue_ascii(&mut tribe_buf, "TribeLog");
        push_ue_ascii(&mut tribe_buf, "ArrayProperty");
        push_ue_ascii(
            &mut tribe_buf,
            r#"Day 12, 14:22:10: <RichColor Color="1,0,0,1">Tribemember Bob was killed by a Rex!</>"#,
        );
        push_ue_utf16(&mut tribe_buf, "Day 13, 09:05:00: Your Tribe Tamed a Giga - Lvl 150!");

        let (tribe, logs) = inspect_arktribe_bytes(&tribe_buf, "123456.arktribe", "SavedArks/123456.arktribe");
        assert_eq!(tribe.tribe_name.as_deref(), Some("Alpha Tribe"));
        assert_eq!(tribe.tribe_id, "123456");
        assert_eq!(logs.len(), 2);
        assert_eq!(logs[0].day, 12);
        assert_eq!(logs[0].timestamp, "14:22:10");
        assert_eq!(logs[0].event_type, "member_killed");
        assert_eq!(logs[0].message, "Tribemember Bob was killed by a Rex!");
        assert_eq!(logs[1].day, 13);
        assert_eq!(logs[1].event_type, "tamed");

        let mut prof_buf = vec![0xAA, 0xBB];
        push_ue_ascii(&mut prof_buf, "PlayerName");
        push_ue_ascii(&mut prof_buf, "StrProperty");
        push_ue_ascii(&mut prof_buf, "SteamUserBob");
        push_ue_ascii(&mut prof_buf, "PlayerCharacterName");
        push_ue_ascii(&mut prof_buf, "StrProperty");
        push_ue_ascii(&mut prof_buf, "SurvivorBob");

        let prof = inspect_arkprofile_bytes(
            &prof_buf,
            "76561198000000001.arkprofile",
            "SavedArks/76561198000000001.arkprofile",
            None,
        );
        assert_eq!(prof.steam_name.as_deref(), Some("SteamUserBob"));
        assert_eq!(prof.character_name.as_deref(), Some("SurvivorBob"));
        assert_eq!(prof.player_id, "76561198000000001");
    }

    #[test]
    fn granular_profile_restore_stages_existing_and_blocks_traversal() {
        let root = std::env::temp_dir().join(format!("ark_save_insp_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let install = root.join("server");
        let live_dir = install.join("ShooterGame/Saved/SavedArks");
        fs::create_dir_all(&live_dir).unwrap();
        let live_prof = live_dir.join("76561198000000001.arkprofile");
        fs::write(&live_prof, b"OLD_CORRUPT_PROFILE").unwrap();

        let zip_path = root.join("backup.zip");
        {
            let f = File::create(&zip_path).unwrap();
            let mut z = ZipWriter::new(f);
            let opts: FileOptions<'_, ()> = FileOptions::default();
            z.start_file("SavedArks/76561198000000001.arkprofile", opts).unwrap();
            z.write_all(b"GOOD_BACKUP_PROFILE").unwrap();
            z.start_file("Config/WindowsServer/Game.ini", opts).unwrap();
            z.write_all(b"[/Script/ShooterGame.ShooterGameMode]").unwrap();
            z.finish().unwrap();
        }

        let entries = list_backup_save_entries(&zip_path).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].kind, "profile");

        let restored = restore_single_save_entry(
            &zip_path,
            &install,
            "SavedArks/76561198000000001.arkprofile",
        )
        .unwrap();
        assert_eq!(fs::read(&restored).unwrap(), b"GOOD_BACKUP_PROFILE");

        let has_bak = fs::read_dir(&live_dir)
            .unwrap()
            .flatten()
            .any(|e| e.file_name().to_string_lossy().contains(".bak_"));
        assert!(has_bak, "Pre-restore safety backup (.bak_*) must exist");

        // Reject path traversal & non-save entries
        assert!(restore_single_save_entry(&zip_path, &install, "../evil.arkprofile").is_err());
        assert!(restore_single_save_entry(&zip_path, &install, "Config/WindowsServer/Game.ini").is_err());

        let _ = fs::remove_dir_all(&root);
    }
}
