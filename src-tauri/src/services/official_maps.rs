use crate::db::Database;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, RwLock};
use reqwest::Client;
use std::time::Duration;
use tauri::Emitter;
use tauri::Manager;

pub const ASA_BASE_APP_ID: u64 = 2399830;
const SYNC_COOLDOWN_SECS: i64 = 6 * 3600; // 6 hours automatic cooldown

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OfficialMapRecord {
    pub map_id: String,
    pub aliases: Vec<String>,
    pub name: String,
    pub description: String,
    pub category: String, // "released" | "dlc" | "upcoming"
    pub dlc_type: String,
    pub steam_app_id: Option<u64>,
    pub release_date: Option<String>,
    pub image_url: Option<String>,
    pub local_image_path: Option<String>,
    pub color: String,
    pub icon: String,
    pub size: String,
    pub source: String, // "builtin" | "steam_dlc" | "local_scan"
    pub last_synced_at: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfficialMapSyncResult {
    pub maps: Vec<OfficialMapRecord>,
    pub newly_discovered: Vec<String>,
    pub synced_from_network: bool,
    pub last_synced_at: Option<String>,
}

struct BuiltinOfficialSpec {
    app_id: Option<u64>,
    map_id: &'static str,
    aliases: &'static [&'static str],
    name: &'static str,
    description: &'static str,
    category: &'static str,
    dlc_type: &'static str,
    color: &'static str,
    icon: &'static str,
    size: &'static str,
    release_date: Option<&'static str>,
}

const BUILTIN_OFFICIAL_SPECS: &[BuiltinOfficialSpec] = &[
    BuiltinOfficialSpec {
        app_id: Some(2399830),
        map_id: "TheIsland_WP",
        aliases: &["TheIsland", "The Island"],
        name: "The Island",
        description: "The original ARK experience — tropical island with diverse biomes.",
        category: "released",
        dlc_type: "Official Release",
        color: "#22c55e",
        icon: "🏝️",
        size: "Large (~8 GB)",
        release_date: Some("25 Oct, 2023"),
    },
    BuiltinOfficialSpec {
        app_id: Some(2849450),
        map_id: "ScorchedEarth_WP",
        aliases: &["ScorchedEarth", "Scorched Earth"],
        name: "Scorched Earth",
        description: "Harsh desert survival. Find water, shield from heat, and tame the desert beasts.",
        category: "released",
        dlc_type: "Official Release",
        color: "#f59e0b",
        icon: "🏜️",
        size: "Medium (~5 GB)",
        release_date: Some("1 Apr, 2024"),
    },
    BuiltinOfficialSpec {
        app_id: Some(2827030),
        map_id: "TheCenter_WP",
        aliases: &["TheCenter", "The Center"],
        name: "The Center",
        description: "Massive open-world map with floating islands, lava biomes, and deep oceans.",
        category: "released",
        dlc_type: "Official Release",
        color: "#3b82f6",
        icon: "🌊",
        size: "Large (~9 GB)",
        release_date: Some("4 Jun, 2024"),
    },
    BuiltinOfficialSpec {
        app_id: Some(3059650),
        map_id: "Aberration_WP",
        aliases: &["Aberration"],
        name: "Aberration",
        description: "Bioluminescent underground cave system. Watch out for radiation and hazardous creatures.",
        category: "released",
        dlc_type: "Official Release",
        color: "#a855f7",
        icon: "🍄",
        size: "Medium (~6 GB)",
        release_date: Some("5 Sep, 2024"),
    },
    BuiltinOfficialSpec {
        app_id: Some(3349320),
        map_id: "Extinction_WP",
        aliases: &["Extinction"],
        name: "Extinction",
        description: "Post-apocalyptic Earth overrun by element-corrupted creatures. Discover proto-ARKs.",
        category: "released",
        dlc_type: "Official Release",
        color: "#64748b",
        icon: "🏚️",
        size: "Large (~10 GB)",
        release_date: Some("20 Dec, 2024"),
    },
    BuiltinOfficialSpec {
        app_id: Some(3483400),
        map_id: "Astraeos_WP",
        aliases: &["Astraeos", "Astraos"],
        name: "Astraeos",
        description: "Colossal Greek mythology expansion map with sacred temples, ocean voyages, and triremes.",
        category: "dlc",
        dlc_type: "Paid DLC",
        color: "#ec4899",
        icon: "✨",
        size: "Large (~7 GB)",
        release_date: Some("13 Feb, 2025"),
    },
    BuiltinOfficialSpec {
        app_id: Some(3675020),
        map_id: "Ragnarok_WP",
        aliases: &["Ragnarok"],
        name: "Ragnarok",
        description: "Viking-themed mega map featuring active volcanoes, hot springs, and high-altitude biomes.",
        category: "released",
        dlc_type: "Official Release",
        color: "#ef4444",
        icon: "⚔️",
        size: "Large (~11 GB)",
        release_date: Some("19 Jun, 2025"),
    },
    BuiltinOfficialSpec {
        app_id: Some(3982310),
        map_id: "Valguero_WP",
        aliases: &["Valguero"],
        name: "Valguero",
        description: "Dramatically diverse terrain featuring valleys, gorges, and a massive underground ocean.",
        category: "released",
        dlc_type: "Official Release",
        color: "#10b981",
        icon: "🦖",
        size: "Large (~9 GB)",
        release_date: Some("7 Oct, 2025"),
    },
    BuiltinOfficialSpec {
        app_id: Some(3583650),
        map_id: "LostColony_WP",
        aliases: &["LostColony", "Lost Colony"],
        name: "Lost Colony",
        description: "Canonical story expansion set in the icy Necrocene world of Arat Prime.",
        category: "dlc",
        dlc_type: "Paid DLC",
        color: "#8b5cf6",
        icon: "🚀",
        size: "Large (~8 GB)",
        release_date: Some("19 Dec, 2025"),
    },
    BuiltinOfficialSpec {
        app_id: Some(4558470),
        map_id: "Genesis_WP",
        aliases: &["Genesis", "Genesis Part 1", "Genesis Part1", "Genesis 1", "Gen1", "Gen 1"],
        name: "Genesis Part 1",
        description: "Fractured virtual simulation with extreme biomes, dynamic water physics, and HLN-A missions.",
        category: "released",
        dlc_type: "Official Release",
        color: "#14b8a6",
        icon: "🧬",
        size: "Medium (~7 GB)",
        release_date: Some("3 Jul, 2026"),
    },
    BuiltinOfficialSpec {
        app_id: Some(4558490),
        map_id: "Dragontopia_WP",
        aliases: &["Dragontopia"],
        name: "Dragontopia",
        description: "Cloudbound world of floating sky islands, mythical dragons, and sky armies.",
        category: "dlc",
        dlc_type: "Paid DLC",
        color: "#f59e0b",
        icon: "🐉",
        size: "Large (~10 GB)",
        release_date: Some("3 Jul, 2026"),
    },
    BuiltinOfficialSpec {
        app_id: None,
        map_id: "ClubARK_WP",
        aliases: &["ClubARK", "Club Ark", "BobsMissions_WP", "BobsMissions"],
        name: "Club ARK",
        description: "Social hub featuring mini-games, arenas, and dinosaur racing.",
        category: "released",
        dlc_type: "Official Release",
        color: "#e11d48",
        icon: "🌴",
        size: "Large (~2 GB)",
        release_date: Some("2024"),
    },
];

/// Steam App IDs under 2399830 that represent non-map DLCs (creatures, cosmetics, bundles, soundtracks).
const BLOCKED_NON_MAP_DLC_IDS: &[u64] = &[
    2881150, // ARK: Bob's Tall Tales
    2972680, // Fantastic Tames - Pyromane
    3282470, // Fantastic Tames - Dreadmare
    3571730, // Animated Series 109-Costumes Pack
    3720100, // Lost Colony Expansion Pass
    3720200, // Fantastic Tames - Drakelings
    3982300, // Fantastic Tames - Elderclaw
    4274580, // Lost Colony Original Soundtrack
    4558480, // ARK Tides of Fortune (ocean mechanics companion expansion, shares Genesis Part 1)
    4558510, // Fantastic Tames Season 1
];

static DYNAMIC_OFFICIAL_MAPS: LazyLock<RwLock<Vec<OfficialMapRecord>>> =
    LazyLock::new(|| RwLock::new(Vec::new()));

pub fn builtin_official_maps() -> Vec<OfficialMapRecord> {
    BUILTIN_OFFICIAL_SPECS
        .iter()
        .map(|s| OfficialMapRecord {
            map_id: s.map_id.to_string(),
            aliases: s.aliases.iter().map(|a| a.to_string()).collect(),
            name: s.name.to_string(),
            description: s.description.to_string(),
            category: s.category.to_string(),
            dlc_type: s.dlc_type.to_string(),
            steam_app_id: s.app_id,
            release_date: s.release_date.map(|r| r.to_string()),
            image_url: None,
            local_image_path: None,
            color: s.color.to_string(),
            icon: s.icon.to_string(),
            size: s.size.to_string(),
            source: "builtin".to_string(),
            last_synced_at: None,
        })
        .collect()
}

pub fn set_dynamic_official_maps(maps: Vec<OfficialMapRecord>) {
    if let Ok(mut guard) = DYNAMIC_OFFICIAL_MAPS.write() {
        *guard = maps;
    }
}

pub fn get_dynamic_official_maps() -> Vec<OfficialMapRecord> {
    DYNAMIC_OFFICIAL_MAPS
        .read()
        .map(|g| g.clone())
        .unwrap_or_default()
}

pub fn is_dynamic_official_map(map: &str) -> bool {
    let trimmed = map.trim();
    if trimmed.is_empty() {
        return false;
    }
    let guard = match DYNAMIC_OFFICIAL_MAPS.read() {
        Ok(g) => g,
        Err(_) => return false,
    };
    guard.iter().any(|rec| {
        rec.category != "upcoming"
            && (rec.map_id.eq_ignore_ascii_case(trimmed)
                || rec.name.eq_ignore_ascii_case(trimmed)
                || rec.aliases.iter().any(|a| a.eq_ignore_ascii_case(trimmed)))
    })
}

pub fn normalize_dynamic_map_name(map: &str) -> Option<String> {
    let trimmed = map.trim();
    if trimmed.is_empty() {
        return None;
    }
    let guard = DYNAMIC_OFFICIAL_MAPS.read().ok()?;
    for rec in guard.iter() {
        if rec.map_id.eq_ignore_ascii_case(trimmed)
            || rec.name.eq_ignore_ascii_case(trimmed)
            || rec.aliases.iter().any(|a| a.eq_ignore_ascii_case(trimmed))
        {
            return Some(rec.map_id.clone());
        }
    }
    None
}

/// Filters Steam Store DLCs so creatures, soundtracks, cosmetics, and passes are not treated as maps.
pub fn is_playable_map_dlc(app_id: u64, title: &str, short_desc: &str, dlc_type: &str) -> bool {
    if app_id != ASA_BASE_APP_ID && !dlc_type.is_empty() && !dlc_type.eq_ignore_ascii_case("dlc") {
        return false;
    }
    if BLOCKED_NON_MAP_DLC_IDS.contains(&app_id) {
        return false;
    }
    if BUILTIN_OFFICIAL_SPECS.iter().any(|s| s.app_id == Some(app_id)) {
        return true;
    }

    let title_l = title.to_lowercase();
    let desc_l = short_desc.to_lowercase();

    const EXCLUDE_TITLE_KEYWORDS: &[&str] = &[
        "soundtrack",
        "ost",
        "costume",
        "cosmetic",
        "skin pack",
        "expansion pass",
        "season pass",
        "bundle",
        "fantastic tames",
        "tides of fortune",
        "bob's tall tales",
        "bob's true tales",
    ];
    if EXCLUDE_TITLE_KEYWORDS.iter().any(|kw| title_l.contains(kw)) {
        return false;
    }

    const KNOWN_ROADMAP_TITLES: &[&str] = &[
        "genesis",
        "fjordur",
        "crystal isles",
        "lost island",
        "lost colony",
        "dragontopia",
        "astraeos",
        "valguero",
        "ragnarok",
        "extinction",
        "aberration",
        "the center",
        "scorched earth",
    ];
    if KNOWN_ROADMAP_TITLES.iter().any(|kw| title_l.contains(kw)) {
        return true;
    }

    let combined = format!("{} {}", title_l, desc_l);
    const POSITIVE_MAP_SIGNALS: &[&str] = &[
        "new map",
        "world of",
        "new world",
        "cloudbound world",
        "floating islands",
        "expansion map",
        "partner map",
        "canonical expansion",
        "new biome",
        "biomes",
        "explore a land",
        "explore a new",
        "remastered map",
    ];
    POSITIVE_MAP_SIGNALS.iter().any(|sig| combined.contains(sig))
}

/// Converts a Steam Store DLC app ID & title into a canonical `<MapName>_WP` server argument and display name.
pub fn infer_map_id_from_steam_title(app_id: u64, title: &str) -> (String, String) {
    if let Some(spec) = BUILTIN_OFFICIAL_SPECS.iter().find(|s| s.app_id == Some(app_id)) {
        return (spec.map_id.to_string(), spec.name.to_string());
    }

    let lower = title.to_lowercase();
    if lower.contains("genesis") && (lower.contains("part 2") || lower.ends_with(" 2")) {
        return ("Genesis2_WP".to_string(), "Genesis Part 2".to_string());
    }
    if lower.contains("genesis") && (lower.contains("part 1") || lower.ends_with(" 1")) {
        return ("Genesis_WP".to_string(), "Genesis Part 1".to_string());
    }
    if lower.contains("fjordur") {
        return ("Fjordur_WP".to_string(), "Fjordur".to_string());
    }
    if lower.contains("crystal isles") {
        return ("CrystalIsles_WP".to_string(), "Crystal Isles".to_string());
    }
    if lower.contains("lost island") {
        return ("LostIsland_WP".to_string(), "Lost Island".to_string());
    }

    let mut clean = title.trim().to_string();
    for prefix in ["ARK: Survival Ascended - ", "ARK: ", "ARK "] {
        if clean.len() >= prefix.len() && clean[..prefix.len()].eq_ignore_ascii_case(prefix) {
            clean = clean[prefix.len()..].trim().to_string();
            break;
        }
    }
    for suffix in [" Ascended", " Expansion"] {
        if clean.len() > suffix.len()
            && clean[clean.len() - suffix.len()..].eq_ignore_ascii_case(suffix)
        {
            clean = clean[..clean.len() - suffix.len()].trim().to_string();
        }
    }

    let pascal: String = clean
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(|w| {
            let mut chars = w.chars();
            match chars.next() {
                Some(first) => format!("{}{}", first.to_ascii_uppercase(), chars.as_str()),
                None => String::new(),
            }
        })
        .collect();

    let map_id = if pascal.is_empty() {
        format!("SteamDLC_{}_WP", app_id)
    } else if pascal.ends_with("_WP") {
        pascal
    } else {
        format!("{}_WP", pascal)
    };

    let display_name = if clean.is_empty() {
        title.trim().to_string()
    } else {
        clean
    };

    (map_id, display_name)
}

#[derive(Deserialize)]
struct SteamAppDetailsWrapper {
    success: bool,
    data: Option<SteamAppData>,
}

#[derive(Deserialize)]
struct SteamAppData {
    name: Option<String>,
    #[serde(rename = "type")]
    app_type: Option<String>,
    short_description: Option<String>,
    is_free: Option<bool>,
    header_image: Option<String>,
    dlc: Option<Vec<u64>>,
    release_date: Option<SteamReleaseDate>,
    screenshots: Option<Vec<SteamScreenshot>>,
    price_overview: Option<serde_json::Value>,
}

#[derive(Deserialize)]
struct SteamReleaseDate {
    coming_soon: Option<bool>,
    date: Option<String>,
}

#[derive(Deserialize)]
struct SteamScreenshot {
    path_full: Option<String>,
}

fn cache_dir_for_app(app_handle: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {}", e))?
        .join("official_maps_cache");
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create official_maps_cache dir: {}", e))?;
    Ok(dir)
}

fn read_all_maps_from_db(db: &Database) -> Vec<OfficialMapRecord> {
    let conn = match db.get_connection() {
        Ok(c) => c,
        Err(_) => return Vec::new(),
    };
    let mut stmt = match conn.prepare(
        "SELECT map_id, name, aliases, description, category, dlc_type, steam_app_id, release_date,
                image_url, local_image_path, color, icon, size, source, last_synced_at
         FROM official_maps",
    ) {
        Ok(s) => s,
        Err(_) => return Vec::new(),
    };
    let rows = match stmt.query_map([], |row| {
        let aliases_json: String = row.get(2)?;
        let aliases: Vec<String> = serde_json::from_str(&aliases_json).unwrap_or_default();
        let steam_id_opt: Option<i64> = row.get(6)?;
        Ok(OfficialMapRecord {
            map_id: row.get(0)?,
            name: row.get(1)?,
            aliases,
            description: row.get(3)?,
            category: row.get(4)?,
            dlc_type: row.get(5)?,
            steam_app_id: steam_id_opt.map(|id| id as u64),
            release_date: row.get(7)?,
            image_url: row.get(8)?,
            local_image_path: row.get(9)?,
            color: row.get(10)?,
            icon: row.get(11)?,
            size: row.get(12)?,
            source: row.get(13)?,
            last_synced_at: row.get(14)?,
        })
    }) {
        Ok(r) => r,
        Err(_) => return Vec::new(),
    };

    rows.flatten().collect()
}

fn upsert_official_map_db(db: &Database, rec: &OfficialMapRecord) -> Result<(), String> {
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    let aliases_json = serde_json::to_string(&rec.aliases).unwrap_or_else(|_| "[]".to_string());
    conn.execute(
        "INSERT INTO official_maps (
            map_id, name, aliases, description, category, dlc_type, steam_app_id, release_date,
            image_url, local_image_path, color, icon, size, source, last_synced_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
         ON CONFLICT(map_id) DO UPDATE SET
            name = excluded.name,
            aliases = excluded.aliases,
            description = excluded.description,
            category = excluded.category,
            dlc_type = excluded.dlc_type,
            steam_app_id = excluded.steam_app_id,
            release_date = excluded.release_date,
            image_url = COALESCE(excluded.image_url, official_maps.image_url),
            local_image_path = COALESCE(excluded.local_image_path, official_maps.local_image_path),
            color = excluded.color,
            icon = excluded.icon,
            size = excluded.size,
            source = excluded.source,
            last_synced_at = excluded.last_synced_at",
        rusqlite::params![
            rec.map_id,
            rec.name,
            aliases_json,
            rec.description,
            rec.category,
            rec.dlc_type,
            rec.steam_app_id.map(|id| id as i64),
            rec.release_date,
            rec.image_url,
            rec.local_image_path,
            rec.color,
            rec.icon,
            rec.size,
            rec.source,
            rec.last_synced_at,
        ],
    )
    .map_err(|e| format!("Failed to upsert official map {}: {}", rec.map_id, e))?;
    Ok(())
}

/// Merge built-in metadata with persisted/synced records so newly discovered or promoted maps win.
pub fn merge_builtin_and_db(db_records: Vec<OfficialMapRecord>) -> Vec<OfficialMapRecord> {
    let mut merged: Vec<OfficialMapRecord> = builtin_official_maps();
    for db_rec in db_records {
        if let Some(existing) = merged
            .iter_mut()
            .find(|m| m.map_id.eq_ignore_ascii_case(&db_rec.map_id))
        {
            existing.image_url = db_rec.image_url.or_else(|| existing.image_url.clone());
            if let Some(ref p) = db_rec.local_image_path {
                if Path::new(p).exists() {
                    existing.local_image_path = Some(p.clone());
                }
            }
            existing.release_date = db_rec.release_date.or_else(|| existing.release_date.clone());
            existing.last_synced_at = db_rec.last_synced_at;
            if db_rec.category != "upcoming" {
                existing.category = db_rec.category;
                existing.dlc_type = db_rec.dlc_type;
            }
            if !db_rec.description.trim().is_empty() && existing.source != "builtin" {
                existing.description = db_rec.description;
            }
        } else {
            merged.push(db_rec);
        }
    }
    merged
}

pub fn refresh_dynamic_cache_from_db(db: &Database) -> Vec<OfficialMapRecord> {
    let merged = merge_builtin_and_db(read_all_maps_from_db(db));
    set_dynamic_official_maps(merged.clone());
    merged
}

async fn download_and_cache_image(
    client: &Client,
    cache_dir: &Path,
    cache_key: &str,
    url: &str,
) -> Option<String> {
    let safe_name: String = cache_key
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' })
        .collect();
    let dest = cache_dir.join(format!("{}.jpg", safe_name));
    if dest.exists() {
        if let Ok(meta) = std::fs::metadata(&dest) {
            if meta.len() > 4096 {
                return Some(dest.to_string_lossy().to_string());
            }
        }
    }

    let resp = client.get(url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let bytes = resp.bytes().await.ok()?;
    if bytes.len() < 4096 {
        return None;
    }
    // Check JPEG/PNG/WebP header magic
    let is_valid_image = (bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF)
        || (bytes.len() >= 4 && &bytes[..4] == b"\x89PNG")
        || (bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP");
    if !is_valid_image {
        return None;
    }

    std::fs::write(&dest, &bytes).ok()?;
    Some(dest.to_string_lossy().to_string())
}

async fn fetch_steam_app_details(client: &Client, app_id: u64) -> Option<SteamAppData> {
    let url = format!(
        "https://store.steampowered.com/api/appdetails?appids={}&l=english",
        app_id
    );
    let resp = client.get(&url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let mut map: std::collections::HashMap<String, SteamAppDetailsWrapper> = resp.json().await.ok()?;
    let entry = map.remove(&app_id.to_string())?;
    if !entry.success {
        return None;
    }
    entry.data
}

pub fn scan_local_servers_from_paths(install_paths: &[String]) -> Vec<(String, String)> {
    let mut known_ids: HashSet<String> = BUILTIN_OFFICIAL_SPECS
        .iter()
        .map(|s| s.map_id.to_ascii_lowercase())
        .collect();
    for m in get_dynamic_official_maps() {
        known_ids.insert(m.map_id.to_ascii_lowercase());
    }

    let mut found = Vec::new();
    for install_path in install_paths {
        let base = PathBuf::from(install_path);
        for rel in [
            "ShooterGame/Content/Maps",
            "ShooterGame/SeekFreeContent/Maps",
        ] {
            let map_root = base.join(rel);
            if !map_root.is_dir() {
                continue;
            }
            if let Ok(entries) = std::fs::read_dir(&map_root) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.is_dir() {
                        if let Some(dir_name) = path.file_name().and_then(|s| s.to_str()) {
                            let umap = path.join(format!("{}_WP.umap", dir_name));
                            let umap_exact = path.join(format!("{}.umap", dir_name));
                            if (dir_name.ends_with("_WP") && umap_exact.is_file()) || umap.is_file() {
                                let map_id = if dir_name.ends_with("_WP") {
                                    dir_name.to_string()
                                } else {
                                    format!("{}_WP", dir_name)
                                };
                                let lower = map_id.to_ascii_lowercase();
                                if !known_ids.contains(&lower) {
                                    known_ids.insert(lower);
                                    let display = map_id.trim_end_matches("_WP").replace('_', " ");
                                    found.push((map_id, display));
                                }
                            }
                        }
                    } else if path.is_file() {
                        if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                            if stem.ends_with("_WP")
                                && !stem.contains("Sub")
                                && !stem.contains("HLOD")
                            {
                                let lower = stem.to_ascii_lowercase();
                                if !known_ids.contains(&lower) {
                                    known_ids.insert(lower);
                                    let display = stem.trim_end_matches("_WP").replace('_', " ");
                                    found.push((stem.to_string(), display));
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    found
}

pub fn get_server_install_paths_from_db(db: &Database) -> Vec<String> {
    match db.get_connection() {
        Ok(conn) => match conn.prepare("SELECT install_path FROM servers") {
            Ok(mut stmt) => stmt
                .query_map([], |row| row.get::<_, String>(0))
                .map(|rows| rows.flatten().collect())
                .unwrap_or_default(),
            Err(_) => Vec::new(),
        },
        Err(_) => Vec::new(),
    }
}

fn strip_html_entities(raw: &str) -> String {
    raw.replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .trim()
        .to_string()
}

pub async fn sync_official_maps_internal(
    app_handle: &tauri::AppHandle,
    force: bool,
) -> Result<OfficialMapSyncResult, String> {
    let (existing_db, last_sync, server_install_paths) = {
        let state = app_handle.state::<crate::AppState>();
        let db = state
            .db
            .lock()
            .map_err(|e| format!("Failed to lock database: {}", e))?;
        let existing = read_all_maps_from_db(&db);
        let last = db.get_setting("official_maps_last_sync").ok().flatten();
        let paths = get_server_install_paths_from_db(&db);
        if !force && !existing.is_empty() {
            if let Some(ref ts_str) = last {
                if let Ok(ts) = chrono::DateTime::parse_from_rfc3339(ts_str) {
                    let age = chrono::Utc::now()
                        .signed_duration_since(ts.with_timezone(&chrono::Utc));
                    if age.num_seconds() < SYNC_COOLDOWN_SECS {
                        let merged = refresh_dynamic_cache_from_db(&db);
                        return Ok(OfficialMapSyncResult {
                            maps: merged,
                            newly_discovered: Vec::new(),
                            synced_from_network: false,
                            last_synced_at: last,
                        });
                    }
                }
            }
        }
        (existing, last, paths)
    };

    let cache_dir = cache_dir_for_app(app_handle)?;
    let client = Client::builder()
        .timeout(Duration::from_secs(12))
        .user_agent("ARK-ASA-Server-Manager/4.6")
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {}", e))?;

    let now_rfc = chrono::Utc::now().to_rfc3339();
    let mut newly_discovered: Vec<String> = Vec::new();
    let mut pending_upserts: Vec<OfficialMapRecord> = Vec::new();
    let existing_ids: HashSet<String> = existing_db
        .iter()
        .filter(|m| m.category != "upcoming")
        .map(|m| m.map_id.to_ascii_lowercase())
        .collect();
    let builtin_released_ids: HashSet<String> = BUILTIN_OFFICIAL_SPECS
        .iter()
        .map(|s| s.map_id.to_ascii_lowercase())
        .collect();

    let mut fetched_any_network = false;

    if let Some(base_data) = fetch_steam_app_details(&client, ASA_BASE_APP_ID).await {
        fetched_any_network = true;
        let mut candidate_app_ids: Vec<u64> = vec![ASA_BASE_APP_ID];
        if let Some(dlc_list) = base_data.dlc {
            for id in dlc_list {
                if !BLOCKED_NON_MAP_DLC_IDS.contains(&id) && !candidate_app_ids.contains(&id) {
                    candidate_app_ids.push(id);
                }
            }
        }

        for app_id in candidate_app_ids {
            let existing_entry = existing_db.iter().find(|r| r.steam_app_id == Some(app_id));
            if !force {
                if let Some(entry) = existing_entry {
                    let has_local_img = entry
                        .local_image_path
                        .as_ref()
                        .map(|p| Path::new(p).exists())
                        .unwrap_or(false);
                    if entry.category != "upcoming" && has_local_img {
                        continue;
                    }
                }
            }

            let details_opt = if app_id == ASA_BASE_APP_ID {
                fetch_steam_app_details(&client, ASA_BASE_APP_ID).await
            } else {
                tokio::time::sleep(Duration::from_millis(120)).await;
                fetch_steam_app_details(&client, app_id).await
            };

            let Some(details) = details_opt else {
                continue;
            };

            let title = details.name.unwrap_or_default();
            let short_desc = strip_html_entities(&details.short_description.unwrap_or_default());
            let app_type = details.app_type.unwrap_or_default();

            if !is_playable_map_dlc(app_id, &title, &short_desc, &app_type) {
                continue;
            }

            let coming_soon = details
                .release_date
                .as_ref()
                .and_then(|r| r.coming_soon)
                .unwrap_or(false);
            let release_date = details.release_date.and_then(|r| r.date);

            let (map_id, display_name) = infer_map_id_from_steam_title(app_id, &title);

            let builtin_match = BUILTIN_OFFICIAL_SPECS
                .iter()
                .find(|s| s.map_id.eq_ignore_ascii_case(&map_id));

            let (category, dlc_type) = if coming_soon {
                ("upcoming".to_string(), "Upcoming".to_string())
            } else if let Some(b) = builtin_match {
                (b.category.to_string(), b.dlc_type.to_string())
            } else if details.is_free == Some(false) || details.price_overview.is_some() {
                ("dlc".to_string(), "Paid DLC".to_string())
            } else {
                ("released".to_string(), "Official Release".to_string())
            };

            let chosen_image_url = details
                .screenshots
                .and_then(|mut ss| {
                    if ss.is_empty() {
                        None
                    } else {
                        ss.remove(0).path_full
                    }
                })
                .or(details.header_image);

            let mut local_image_path = existing_entry.and_then(|e| e.local_image_path.clone());
            if let Some(ref img_url) = chosen_image_url {
                let needs_download = force
                    || existing_entry.and_then(|e| e.image_url.as_ref()) != Some(img_url)
                    || local_image_path
                        .as_ref()
                        .map(|p| !Path::new(p).exists())
                        .unwrap_or(true);
                if needs_download {
                    if let Some(cached) =
                        download_and_cache_image(&client, &cache_dir, &app_id.to_string(), img_url)
                            .await
                    {
                        local_image_path = Some(cached);
                    }
                }
            }

            let lower_id = map_id.to_ascii_lowercase();
            let was_already_known =
                existing_ids.contains(&lower_id) || builtin_released_ids.contains(&lower_id);
            if !coming_soon && !was_already_known {
                newly_discovered.push(map_id.clone());
            }

            pending_upserts.push(OfficialMapRecord {
                map_id: map_id.clone(),
                aliases: builtin_match
                    .map(|b| b.aliases.iter().map(|a| a.to_string()).collect())
                    .unwrap_or_else(|| vec![display_name.clone()]),
                name: builtin_match
                    .map(|b| b.name.to_string())
                    .unwrap_or(display_name),
                description: if let Some(b) = builtin_match {
                    b.description.to_string()
                } else {
                    short_desc
                },
                category,
                dlc_type,
                steam_app_id: Some(app_id),
                release_date,
                image_url: chosen_image_url,
                local_image_path,
                color: builtin_match
                    .map(|b| b.color.to_string())
                    .unwrap_or_else(|| "#38bdf8".to_string()),
                icon: builtin_match
                    .map(|b| b.icon.to_string())
                    .unwrap_or_else(|| "🗺️".to_string()),
                size: builtin_match
                    .map(|b| b.size.to_string())
                    .unwrap_or_else(|| "Large (~10 GB)".to_string()),
                source: if builtin_match.is_some() {
                    "builtin".to_string()
                } else {
                    "steam_dlc".to_string()
                },
                last_synced_at: Some(now_rfc.clone()),
            });
        }
    }

    // Fallback scan across installed server folders on disk for newly pushed official *_WP.umap maps
    for (local_map_id, local_name) in scan_local_servers_from_paths(&server_install_paths) {
        let lower = local_map_id.to_ascii_lowercase();
        if !existing_ids.contains(&lower)
            && !builtin_released_ids.contains(&lower)
            && !pending_upserts
                .iter()
                .any(|p| p.map_id.eq_ignore_ascii_case(&local_map_id))
        {
            newly_discovered.push(local_map_id.clone());
            pending_upserts.push(OfficialMapRecord {
                map_id: local_map_id,
                aliases: vec![local_name.clone()],
                name: local_name,
                description: "Detected from local ASA dedicated server map files.".to_string(),
                category: "released".to_string(),
                dlc_type: "Official Release".to_string(),
                steam_app_id: None,
                release_date: None,
                image_url: None,
                local_image_path: None,
                color: "#10b981".to_string(),
                icon: "🗺️".to_string(),
                size: "Large".to_string(),
                source: "local_scan".to_string(),
                last_synced_at: Some(now_rfc.clone()),
            });
        }
    }

    let merged = {
        let state = app_handle.state::<crate::AppState>();
        let db = state
            .db
            .lock()
            .map_err(|e| format!("Failed to lock database: {}", e))?;
        for rec in &pending_upserts {
            let _ = upsert_official_map_db(&db, rec);
        }
        if fetched_any_network {
            let _ = db.set_setting("official_maps_last_sync", &now_rfc);
        }
        refresh_dynamic_cache_from_db(&db)
    };

    let result = OfficialMapSyncResult {
        maps: merged,
        newly_discovered: newly_discovered.clone(),
        synced_from_network: fetched_any_network,
        last_synced_at: if fetched_any_network {
            Some(now_rfc)
        } else {
            last_sync
        },
    };

    if fetched_any_network || !newly_discovered.is_empty() {
        let _ = app_handle.emit("official-maps-updated", &result);
    }

    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_filter_excludes_non_map_dlcs() {
        assert!(!is_playable_map_dlc(
            4274580,
            "ARK: Lost Colony Original Soundtrack",
            "Official soundtrack",
            "dlc"
        ));
        assert!(!is_playable_map_dlc(
            3571730,
            "ARK Animated Series 109-Costumes Pack",
            "Cosmetics and skins",
            "dlc"
        ));
        assert!(!is_playable_map_dlc(
            3982300,
            "ARK Fantastic Tames - Elderclaw",
            "Tame the new fantasy creature",
            "dlc"
        ));
        assert!(!is_playable_map_dlc(
            4558480,
            "ARK Tides of Fortune",
            "Build & customize ships on the high seas",
            "dlc"
        ));
        assert!(!is_playable_map_dlc(
            3720100,
            "ARK: Lost Colony Expansion Pass",
            "Includes multiple content drops",
            "dlc"
        ));
        assert!(is_playable_map_dlc(
            4558490,
            "ARK: Dragontopia",
            "Take flight into a new cloudbound world of floating islands",
            "dlc"
        ));
        assert!(is_playable_map_dlc(
            9999999,
            "ARK: Elysium Ascended",
            "Explore a new world and new biomes in this expansion map",
            "dlc"
        ));
    }

    #[test]
    fn test_infer_map_id_from_steam_title() {
        assert_eq!(
            infer_map_id_from_steam_title(4558490, "ARK: Dragontopia"),
            ("Dragontopia_WP".to_string(), "Dragontopia".to_string())
        );
        assert_eq!(
            infer_map_id_from_steam_title(9000001, "ARK: Genesis Ascended Part 2"),
            ("Genesis2_WP".to_string(), "Genesis Part 2".to_string())
        );
        assert_eq!(
            infer_map_id_from_steam_title(9000002, "ARK: Fjordur Ascended"),
            ("Fjordur_WP".to_string(), "Fjordur".to_string())
        );
        assert_eq!(
            infer_map_id_from_steam_title(9000003, "ARK: Elysium Ascended"),
            ("Elysium_WP".to_string(), "Elysium".to_string())
        );
    }

    #[test]
    fn test_dynamic_registry_lookup() {
        set_dynamic_official_maps(vec![OfficialMapRecord {
            map_id: "Elysium_WP".to_string(),
            aliases: vec!["Elysium".to_string()],
            name: "Elysium".to_string(),
            description: "Test future official map".to_string(),
            category: "dlc".to_string(),
            dlc_type: "Paid DLC".to_string(),
            steam_app_id: Some(9000003),
            release_date: Some("10 Oct, 2027".to_string()),
            image_url: None,
            local_image_path: None,
            color: "#38bdf8".to_string(),
            icon: "🗺️".to_string(),
            size: "Large".to_string(),
            source: "steam_dlc".to_string(),
            last_synced_at: None,
        }]);
        assert!(is_dynamic_official_map("Elysium_WP"));
        assert!(is_dynamic_official_map("elysium"));
        assert_eq!(
            normalize_dynamic_map_name("elysium"),
            Some("Elysium_WP".to_string())
        );
        set_dynamic_official_maps(Vec::new());
    }
}
