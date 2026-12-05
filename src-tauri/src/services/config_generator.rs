// Config Generator Service for ASA Server Configuration
// Handles INI file generation, parsing, and per-map profiles

use chrono::Local;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use tauri::Manager;

/// Represents a single INI configuration value
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[allow(dead_code)]
pub struct ConfigValue {
    pub key: String,
    pub value: String,
    pub description: Option<String>,
}

/// Represents a section in an INI file
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[allow(dead_code)]
pub struct ConfigSection {
    pub name: String,
    pub values: Vec<ConfigValue>,
}

/// Complete INI file structure
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[allow(dead_code)]
pub struct IniConfig {
    pub sections: Vec<ConfigSection>,
}

/// Per-map profile with recommended settings
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapProfile {
    pub map_id: String,
    pub map_name: String,
    pub difficulty_offset: f32,
    pub xp_multiplier: f32,
    pub harvest_multiplier: f32,
    pub taming_multiplier: f32,
    pub recommended_mods: Vec<String>,
    pub custom_settings: HashMap<String, String>,
}

/// Server configuration builder
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct ServerConfig {
    // Server Identity
    pub session_name: String,
    pub server_password: Option<String>,
    pub admin_password: String,
    pub max_players: i32,
    pub map_name: String,

    // Network
    pub game_port: u16,
    pub query_port: u16,
    pub rcon_port: u16,
    pub rcon_enabled: bool,

    // Gameplay - Rates
    pub xp_multiplier: f32,
    pub harvest_amount_multiplier: f32,
    pub taming_speed_multiplier: f32,
    pub difficulty_offset: f32,
    pub override_official_difficulty: f32,

    // Day/Night
    pub day_cycle_speed_scale: f32,
    pub day_time_speed_scale: f32,
    pub night_time_speed_scale: f32,

    // Player Stats
    pub player_damage_multiplier: f32,
    pub player_resistance_multiplier: f32,
    pub player_food_drain_multiplier: f32,
    pub player_water_drain_multiplier: f32,
    pub player_stamina_drain_multiplier: f32,

    // Dino Stats
    pub dino_damage_multiplier: f32,
    pub dino_resistance_multiplier: f32,
    pub dino_food_drain_multiplier: f32,
    pub wild_dino_count_multiplier: f32,

    // Breeding
    pub egg_hatch_speed_multiplier: f32,
    pub baby_mature_speed_multiplier: f32,
    pub baby_food_consumption_multiplier: f32,
    pub mating_interval_multiplier: f32,

    // Structure
    pub structure_damage_multiplier: f32,
    pub structure_resistance_multiplier: f32,
    pub structure_decay_multiplier: f32,
    pub override_structure_platform_prevention: bool,
    pub global_item_stack_size_multiplier: f32, // For "Increase Slots" roughly

    // Event Items
    pub custom_resource_harvesting_multiplier: f32,
    pub pve_mode: bool,
    pub pvp_gamma: bool,
    pub friendly_fire: bool,

    // Mods
    pub active_mods: Vec<String>,

    // Advanced Gameplay
    pub allow_flyer_speed_leveling: bool,
    pub allow_speed_leveling: bool, // General speed leveling
    pub allow_tek_suit_powers_in_genesis: bool,

    // Per-Level Stat Multipliers (Indices: 0=Health... 9=Speed... 11=Crafting)
    pub per_level_stats_multiplier_player: Vec<f32>,
    pub per_level_stats_multiplier_dino_tamed: Vec<f32>,
    pub per_level_stats_multiplier_dino_wild: Vec<f32>,

    // Advanced
    pub ip_address: Option<String>,
    pub crossark_allow_foreign_dino_downloads: bool,
}

impl Default for ServerConfig {
    fn default() -> Self {
        Self {
            session_name: "My ASA Server".to_string(),
            server_password: None,
            admin_password: "".to_string(),
            max_players: 70,
            map_name: "TheIsland_WP".to_string(),
            crossark_allow_foreign_dino_downloads: true,
            game_port: 7777,
            query_port: 27015,
            rcon_port: 32330,
            rcon_enabled: true,
            xp_multiplier: 1.0,
            harvest_amount_multiplier: 1.0,
            taming_speed_multiplier: 1.0,
            difficulty_offset: 1.0,
            override_official_difficulty: 5.0,
            day_cycle_speed_scale: 1.0,
            day_time_speed_scale: 1.0,
            night_time_speed_scale: 1.0,
            player_damage_multiplier: 1.0,
            player_resistance_multiplier: 1.0,
            player_food_drain_multiplier: 1.0,
            player_water_drain_multiplier: 1.0,
            player_stamina_drain_multiplier: 1.0,
            dino_damage_multiplier: 1.0,
            dino_resistance_multiplier: 1.0,
            dino_food_drain_multiplier: 1.0,
            wild_dino_count_multiplier: 1.0,
            egg_hatch_speed_multiplier: 1.0,
            baby_mature_speed_multiplier: 1.0,
            baby_food_consumption_multiplier: 1.0,
            mating_interval_multiplier: 1.0,
            structure_damage_multiplier: 1.0,
            structure_resistance_multiplier: 1.0,
            structure_decay_multiplier: 1.0,
            override_structure_platform_prevention: false,
            global_item_stack_size_multiplier: 1.0,
            custom_resource_harvesting_multiplier: 1.0,
            pve_mode: false,
            pvp_gamma: false,
            friendly_fire: false,
            active_mods: vec![],
            allow_flyer_speed_leveling: false,
            allow_speed_leveling: false,
            allow_tek_suit_powers_in_genesis: true,
            per_level_stats_multiplier_player: vec![1.0; 12],
            per_level_stats_multiplier_dino_tamed: vec![1.0; 12],
            per_level_stats_multiplier_dino_wild: vec![1.0; 12],
            ip_address: None,
        }
    }
}

pub struct ConfigGenerator;

/// Format a Rust bool as ARK-compatible INI value ("True"/"False").
/// ARK's Unreal Engine INI parser requires capitalized boolean values;
/// Rust's Display trait outputs lowercase "true"/"false" which ARK ignores.
fn ark_bool(value: bool) -> &'static str {
    if value {
        "True"
    } else {
        "False"
    }
}

impl ConfigGenerator {
    /// Strip `?ServerPassword=<value>` corruption from ServerAdminPassword lines in INI content,
    /// normalize OpenOffice/smart quotes, strip UTF-8 BOM, and remove broken mod map zero keys.
    pub fn sanitize_ini_content(content: &str) -> String {
        let normalized = crate::services::ini_parser::IniParser::normalize_ini_text(content);
        normalized
            .lines()
            .filter_map(|line| {
                let trimmed = line.trim();
                // BUG FIX: Prevent "Ticking loop" on Club Ark/Mod Maps by stripping ActiveMapMods=0 / ActiveMapMod=0
                if trimmed.eq_ignore_ascii_case("ActiveMapMods=0")
                    || trimmed.eq_ignore_ascii_case("ActiveModMap=0")
                    || trimmed.eq_ignore_ascii_case("ActiveMapMod=0")
                {
                    return None;
                }
                if let Some(rest) = trimmed.strip_prefix("ServerAdminPassword=") {
                    if let Some(idx) = rest.find("?ServerPassword=") {
                        return Some(format!("ServerAdminPassword={}", &rest[..idx]));
                    }
                }
                Some(line.to_string())
            })
            .collect::<Vec<_>>()
            .join("\r\n")
    }

    /// Get all available map profiles
    pub fn get_map_profiles() -> Vec<MapProfile> {
        let profiles = vec![
            MapProfile {
                map_id: "TheIsland_WP".to_string(),
                map_name: "The Island".to_string(),
                difficulty_offset: 1.0,
                xp_multiplier: 1.0,
                harvest_multiplier: 1.0,
                taming_multiplier: 1.0,
                recommended_mods: vec![],
                custom_settings: HashMap::new(),
            },
            MapProfile {
                map_id: "ScorchedEarth_WP".to_string(),
                map_name: "Scorched Earth".to_string(),
                difficulty_offset: 1.0,
                xp_multiplier: 1.2,
                harvest_multiplier: 1.2,
                taming_multiplier: 1.5,
                recommended_mods: vec![],
                custom_settings: HashMap::new(),
            },
            MapProfile {
                map_id: "Aberration_WP".to_string(),
                map_name: "Aberration".to_string(),
                difficulty_offset: 1.0,
                xp_multiplier: 1.2,
                harvest_multiplier: 1.0,
                taming_multiplier: 1.5,
                recommended_mods: vec![],
                custom_settings: HashMap::new(),
            },
            MapProfile {
                map_id: "Extinction_WP".to_string(),
                map_name: "Extinction".to_string(),
                difficulty_offset: 1.0,
                xp_multiplier: 1.5,
                harvest_multiplier: 1.5,
                taming_multiplier: 2.0,
                recommended_mods: vec![],
                custom_settings: HashMap::new(),
            },
            MapProfile {
                map_id: "Ragnarok_WP".to_string(),
                map_name: "Ragnarok".to_string(),
                difficulty_offset: 1.0,
                xp_multiplier: 1.0,
                harvest_multiplier: 1.0,
                taming_multiplier: 1.0,
                recommended_mods: vec![],
                custom_settings: HashMap::new(),
            },
            MapProfile {
                map_id: "Valguero_WP".to_string(),
                map_name: "Valguero".to_string(),
                difficulty_offset: 1.0,
                xp_multiplier: 1.0,
                harvest_multiplier: 1.0,
                taming_multiplier: 1.0,
                recommended_mods: vec![],
                custom_settings: HashMap::new(),
            },
            MapProfile {
                map_id: "LostColony_WP".to_string(),
                map_name: "Lost Colony".to_string(),
                difficulty_offset: 1.2,
                xp_multiplier: 1.5,
                harvest_multiplier: 1.2,
                taming_multiplier: 1.5,
                recommended_mods: vec![],
                custom_settings: HashMap::new(),
            },
            MapProfile {
                map_id: "Genesis_WP".to_string(),
                map_name: "Genesis Part 1".to_string(),
                difficulty_offset: 1.0,
                xp_multiplier: 1.5,
                harvest_multiplier: 1.2,
                taming_multiplier: 2.0,
                recommended_mods: vec![],
                custom_settings: HashMap::new(),
            },
            MapProfile {
                map_id: "Genesis2_WP".to_string(),
                map_name: "Genesis Part 2".to_string(),
                difficulty_offset: 1.0,
                xp_multiplier: 1.5,
                harvest_multiplier: 1.2,
                taming_multiplier: 2.0,
                recommended_mods: vec![],
                custom_settings: HashMap::new(),
            },
            MapProfile {
                map_id: "TheCenter_WP".to_string(),
                map_name: "The Center".to_string(),
                difficulty_offset: 1.0,
                xp_multiplier: 1.0,
                harvest_multiplier: 1.0,
                taming_multiplier: 1.0,
                recommended_mods: vec![],
                custom_settings: HashMap::new(),
            },
            MapProfile {
                map_id: "ClubARK_WP".to_string(),
                map_name: "Club ARK".to_string(),
                difficulty_offset: 1.0,
                xp_multiplier: 1.0,
                harvest_multiplier: 1.0,
                taming_multiplier: 1.0,
                recommended_mods: vec![],
                custom_settings: HashMap::new(),
            },
            MapProfile {
                map_id: "Astraeos_WP".to_string(),
                map_name: "Astraeos".to_string(),
                difficulty_offset: 1.0,
                xp_multiplier: 1.0,
                harvest_multiplier: 1.0,
                taming_multiplier: 1.0,
                recommended_mods: vec![],
                custom_settings: HashMap::new(),
            },
            MapProfile {
                map_id: "Svartalfheim_WP".to_string(),
                map_name: "Svartalfheim".to_string(),
                difficulty_offset: 1.0,
                xp_multiplier: 1.0,
                harvest_multiplier: 1.0,
                taming_multiplier: 1.0,
                recommended_mods: vec![],
                custom_settings: HashMap::new(),
            },
            MapProfile {
                map_id: "Amissa_WP".to_string(),
                map_name: "Amissa".to_string(),
                difficulty_offset: 1.0,
                xp_multiplier: 1.0,
                harvest_multiplier: 1.0,
                taming_multiplier: 1.0,
                recommended_mods: vec![],
                custom_settings: HashMap::new(),
            },
            MapProfile {
                map_id: "Insaluna_WP".to_string(),
                map_name: "Insaluna".to_string(),
                difficulty_offset: 1.0,
                xp_multiplier: 1.0,
                harvest_multiplier: 1.0,
                taming_multiplier: 1.0,
                recommended_mods: vec![],
                custom_settings: HashMap::new(),
            },
            MapProfile {
                map_id: "TemptressLagoon_WP".to_string(),
                map_name: "Temptress Lagoon".to_string(),
                difficulty_offset: 1.0,
                xp_multiplier: 1.0,
                harvest_multiplier: 1.0,
                taming_multiplier: 1.0,
                recommended_mods: vec![],
                custom_settings: HashMap::new(),
            },
            MapProfile {
                map_id: "Reverence_WP".to_string(),
                map_name: "Reverence".to_string(),
                difficulty_offset: 1.0,
                xp_multiplier: 1.0,
                harvest_multiplier: 1.0,
                taming_multiplier: 1.0,
                recommended_mods: vec![],
                custom_settings: HashMap::new(),
            },
            MapProfile {
                map_id: "Forglar_WP".to_string(),
                map_name: "Forglar".to_string(),
                difficulty_offset: 1.0,
                xp_multiplier: 1.0,
                harvest_multiplier: 1.0,
                taming_multiplier: 1.0,
                recommended_mods: vec![],
                custom_settings: HashMap::new(),
            },
            MapProfile {
                map_id: "Bjarnheim_WP".to_string(),
                map_name: "Bjarnheim".to_string(),
                difficulty_offset: 1.0,
                xp_multiplier: 1.0,
                harvest_multiplier: 1.0,
                taming_multiplier: 1.0,
                recommended_mods: vec!["1376189".to_string()],
                custom_settings: HashMap::new(),
            },
            MapProfile {
                map_id: "Dragontopia_WP".to_string(),
                map_name: "Dragontopia".to_string(),
                difficulty_offset: 1.2,
                xp_multiplier: 1.5,
                harvest_multiplier: 1.2,
                taming_multiplier: 1.5,
                recommended_mods: vec![],
                custom_settings: HashMap::new(),
            },
        ];

        let mut all_profiles = profiles;
        for dyn_map in crate::services::official_maps::get_dynamic_official_maps() {
            if dyn_map.category != "upcoming"
                && !all_profiles
                    .iter()
                    .any(|p| p.map_id.eq_ignore_ascii_case(&dyn_map.map_id))
            {
                all_profiles.push(MapProfile {
                    map_id: dyn_map.map_id,
                    map_name: dyn_map.name,
                    difficulty_offset: 1.0,
                    xp_multiplier: 1.0,
                    harvest_multiplier: 1.0,
                    taming_multiplier: 1.0,
                    recommended_mods: vec![],
                    custom_settings: HashMap::new(),
                });
            }
        }
        all_profiles
    }

    /// Get profile for a specific map
    pub fn get_profile_for_map(map_id: &str) -> Option<MapProfile> {
        Self::get_map_profiles()
            .into_iter()
            .find(|p| p.map_id == map_id)
    }

    /// Apply map profile to server config
    pub fn apply_map_profile(config: &mut ServerConfig, profile: &MapProfile) {
        config.difficulty_offset = profile.difficulty_offset;
        config.xp_multiplier = profile.xp_multiplier;
        config.harvest_amount_multiplier = profile.harvest_multiplier;
        config.taming_speed_multiplier = profile.taming_multiplier;

        // Aberration restricts foreign dino downloads by default
        if profile.map_id.to_lowercase().contains("aberration") {
            config.crossark_allow_foreign_dino_downloads = false;
        }

        // Add recommended mods if not already present
        for mod_id in &profile.recommended_mods {
            if !config.active_mods.contains(mod_id) {
                config.active_mods.push(mod_id.clone());
            }
        }
    }

    /// Generate GameUserSettings.ini content
    pub fn generate_game_user_settings(config: &ServerConfig) -> String {
        let mut content = String::new();

        // ServerSettings section
        content.push_str("[ServerSettings]\r\n");
        let server_pwd = config.server_password.as_deref().unwrap_or("");
        content.push_str(&format!("ServerPassword={}\r\n", server_pwd));

        let clean_admin_password = config
            .admin_password
            .split("?ServerPassword=")
            .next()
            .unwrap_or(&config.admin_password);
        content.push_str(&format!("ServerAdminPassword={}\r\n", clean_admin_password));
        content.push_str(&format!("MaxPlayers={}\r\n", config.max_players));
        content.push_str(&format!(
            "RCONEnabled={}\r\n",
            ark_bool(config.rcon_enabled)
        ));
        content.push_str(&format!("RCONPort={}\r\n", config.rcon_port));
        if let Some(ref ip) = config.ip_address {
            if !ip.is_empty() {
                content.push_str(&format!("IPAddress={}\r\n", ip));
            }
        }

        // Cross-ARK & Transfers (allow foreign dinos by default e.g. Extinction dinos on The Island)
        content.push_str(&format!(
            "CrossARKAllowForeignDinoDownloads={}\r\n",
            ark_bool(config.crossark_allow_foreign_dino_downloads)
        ));
        content.push_str("NoTributeDownloads=False\r\n");
        content.push_str("PreventDownloadDinos=False\r\n");
        content.push_str("PreventUploadDinos=False\r\n");
        content.push_str("PreventDownloadItems=False\r\n");
        content.push_str("PreventUploadItems=False\r\n");
        content.push_str("PreventDownloadSurvivors=False\r\n");
        content.push_str("PreventUploadSurvivors=False\r\n");

        // Rates
        content.push_str(&format!("XPMultiplier={:.2}\r\n", config.xp_multiplier));
        content.push_str(&format!(
            "TamingSpeedMultiplier={:.2}\r\n",
            config.taming_speed_multiplier
        ));
        content.push_str(&format!(
            "HarvestAmountMultiplier={:.2}\r\n",
            config.harvest_amount_multiplier
        ));
        content.push_str(&format!(
            "DifficultyOffset={:.2}\r\n",
            config.difficulty_offset
        ));
        content.push_str(&format!(
            "OverrideOfficialDifficulty={:.2}\r\n",
            config.override_official_difficulty
        ));

        // Day/Night
        content.push_str(&format!(
            "DayCycleSpeedScale={:.2}\r\n",
            config.day_cycle_speed_scale
        ));
        content.push_str(&format!(
            "DayTimeSpeedScale={:.2}\r\n",
            config.day_time_speed_scale
        ));
        content.push_str(&format!(
            "NightTimeSpeedScale={:.2}\r\n",
            config.night_time_speed_scale
        ));

        // Player Stats
        content.push_str(&format!(
            "PlayerDamageMultiplier={:.2}\r\n",
            config.player_damage_multiplier
        ));
        content.push_str(&format!(
            "PlayerResistanceMultiplier={:.2}\r\n",
            config.player_resistance_multiplier
        ));
        content.push_str(&format!(
            "PlayerCharacterFoodDrainMultiplier={:.2}\r\n",
            config.player_food_drain_multiplier
        ));
        content.push_str(&format!(
            "PlayerCharacterWaterDrainMultiplier={:.2}\r\n",
            config.player_water_drain_multiplier
        ));
        content.push_str(&format!(
            "PlayerCharacterStaminaDrainMultiplier={:.2}\r\n",
            config.player_stamina_drain_multiplier
        ));

        // Dino Stats
        content.push_str(&format!(
            "DinoDamageMultiplier={:.2}\r\n",
            config.dino_damage_multiplier
        ));
        content.push_str(&format!(
            "DinoResistanceMultiplier={:.2}\r\n",
            config.dino_resistance_multiplier
        ));
        content.push_str(&format!(
            "DinoCharacterFoodDrainMultiplier={:.2}\r\n",
            config.dino_food_drain_multiplier
        ));
        content.push_str(&format!(
            "DinoCountMultiplier={:.2}\r\n",
            config.wild_dino_count_multiplier
        ));

        // Structure
        content.push_str(&format!(
            "StructureDamageMultiplier={:.2}\r\n",
            config.structure_damage_multiplier
        ));
        content.push_str(&format!(
            "StructureResistanceMultiplier={:.2}\r\n",
            config.structure_resistance_multiplier
        ));
        content.push_str(&format!(
            "PvEStructureDecayPeriodMultiplier={:.2}\r\n",
            config.structure_decay_multiplier
        ));
        content.push_str(&format!(
            "OverrideStructurePlatformPrevention={}\r\n",
            ark_bool(config.override_structure_platform_prevention)
        ));
        content.push_str(&format!(
            "ItemStackSizeMultiplier={:.2}\r\n",
            config.global_item_stack_size_multiplier
        ));

        // PvP/PvE
        content.push_str(&format!("ServerPVE={}\r\n", ark_bool(config.pve_mode)));
        content.push_str(&format!(
            "EnablePvPGamma={}\r\n",
            ark_bool(config.pvp_gamma)
        ));
        content.push_str(&format!(
            "DisableFriendlyFire={}\r\n",
            ark_bool(!config.friendly_fire)
        ));

        // Genesis Specific
        if config.map_name.starts_with("Genesis") {
            content.push_str(&format!(
                "AllowTekSuitPowersInGenesis={}\r\n",
                ark_bool(config.allow_tek_suit_powers_in_genesis)
            ));
        }

        // Mods & Map Mod Auto-Injection
        let mut valid_mods: Vec<String> = config
            .active_mods
            .iter()
            .map(|m| m.trim().to_string())
            .filter(|m| {
                !m.is_empty() && m != "0" && m.chars().all(|c| c.is_ascii_digit())
            })
            .collect();

        let effective_map = normalize_map_name(&config.map_name);
        if let Some(map_mod_id) = resolve_map_mod_id(&effective_map, &valid_mods) {
            content.push_str(&format!("ActiveMapMod={}\r\n", map_mod_id));
            if !valid_mods.contains(&map_mod_id) {
                valid_mods.insert(0, map_mod_id);
            }
        }

        if !valid_mods.is_empty() {
            content.push_str(&format!("ActiveMods={}\r\n", valid_mods.join(",")));
        }

        content.push_str("\r\n");

        // SessionSettings section
        content.push_str("[SessionSettings]\r\n");
        content.push_str(&format!("SessionName={}\r\n", config.session_name));
        content.push_str("\r\n");

        // MessageOfTheDay section
        content.push_str("[MessageOfTheDay]\r\n");
        content.push_str("Message=Welcome to the server!\r\n");
        content.push_str("Duration=20\r\n");
        content.push_str("\r\n");

        content
    }

    /// Generate Game.ini content
    pub fn generate_game_ini(config: &ServerConfig) -> String {
        let mut content = String::new();

        content.push_str("[/Script/ShooterGame.ShooterGameMode]\n");

        // Speed Leveling
        content.push_str(&format!(
            "bAllowFlyerSpeedLeveling={}\n",
            ark_bool(config.allow_flyer_speed_leveling)
        ));
        content.push_str(&format!(
            "bAllowSpeedLeveling={}\n",
            ark_bool(config.allow_speed_leveling)
        ));

        // Breeding
        content.push_str(&format!(
            "EggHatchSpeedMultiplier={:.2}\n",
            config.egg_hatch_speed_multiplier
        ));
        content.push_str(&format!(
            "BabyMatureSpeedMultiplier={:.2}\n",
            config.baby_mature_speed_multiplier
        ));
        content.push_str(&format!(
            "BabyFoodConsumptionSpeedMultiplier={:.2}\n",
            config.baby_food_consumption_multiplier
        ));
        content.push_str(&format!(
            "MatingIntervalMultiplier={:.2}\n",
            config.mating_interval_multiplier
        ));

        // Event Multipliers
        if config.custom_resource_harvesting_multiplier != 1.0 {
            // Example for basics
            let common_resources = vec![
                "PrimalItemResource_Stone",
                "PrimalItemResource_Flint",
                "PrimalItemResource_Thatch",
                "PrimalItemResource_Wood",
            ];
            for resource in common_resources {
                content.push_str(&format!(
                    "HarvestResourceItemAmountClassMultipliers=(ClassName=\"{}\",Multiplier={:.2})\n",
                    resource, config.custom_resource_harvesting_multiplier
                ));
            }
        }

        // Per-Level Stats Multipliers
        // Player
        for (i, val) in config.per_level_stats_multiplier_player.iter().enumerate() {
            if *val != 1.0 {
                content.push_str(&format!(
                    "PerLevelStatsMultiplier_Player[{}]={:.6}\n",
                    i, val
                ));
            }
        }

        // Dino Tamed
        for (i, val) in config
            .per_level_stats_multiplier_dino_tamed
            .iter()
            .enumerate()
        {
            if *val != 1.0 {
                content.push_str(&format!(
                    "PerLevelStatsMultiplier_DinoTamed[{}]={:.6}\n",
                    i, val
                ));
            }
        }

        // Dino Wild
        for (i, val) in config
            .per_level_stats_multiplier_dino_wild
            .iter()
            .enumerate()
        {
            if *val != 1.0 {
                content.push_str(&format!(
                    "PerLevelStatsMultiplier_DinoWild[{}]={:.6}\n",
                    i, val
                ));
            }
        }

        content.push('\n');

        content
    }

    /// Generate server startup command
    pub fn generate_startup_command(
        config: &ServerConfig,
        install_path: &PathBuf,
        server_type: &str,
    ) -> String {
        let exe_name = if server_type == "ASE" {
            "ShooterGameServer.exe"
        } else {
            "ArkAscendedServer.exe"
        };

        let exe_path = install_path
            .join("ShooterGame")
            .join("Binaries")
            .join("Win64")
            .join(exe_name);

        let rcon_param = if config.rcon_enabled && config.rcon_port > 0 {
            format!("?RCONPort={}", config.rcon_port)
        } else {
            String::new()
        };

        let mut cmd = if server_type == "ASE" {
            let mut base = format!(
                "\"{}\" {}?listen?SessionName=\"{}\"?Port={}?QueryPort={}{}?MaxPlayers={}",
                exe_path.display(),
                config.map_name,
                config.session_name,
                config.game_port,
                config.query_port,
                rcon_param,
                config.max_players
            );
            if !config.active_mods.is_empty() {
                base.push_str(&format!("?GameModIds={}", config.active_mods.join(",")));
            }
            base
        } else {
            format!(
                "\"{}\" {}?listen?SessionName=\"{}\"?Port={}?QueryPort={}{}?MaxPlayers={}",
                exe_path.display(),
                config.map_name,
                config.session_name,
                config.game_port,
                config.query_port,
                rcon_param,
                config.max_players
            )
        };

        // Note: ServerPassword and ServerAdminPassword are intentionally NOT passed
        // on the command line. They are already written to GameUserSettings.ini.
        // Passing them here causes the ARK engine URL parser to corrupt them.

        if config.rcon_enabled && config.rcon_port > 0 {
            cmd.push_str("?RCONEnabled=True");
        } else {
            cmd.push_str("?RCONEnabled=False");
        }

        // Add MultiHome for IP binding only if a valid local network adapter IP is provided
        if let Some(ref ip) = config.ip_address {
            let trimmed = ip.trim();
            if !trimmed.is_empty() && trimmed != "0.0.0.0" && trimmed != "127.0.0.1" {
                if crate::services::network::is_local_interface_ip(trimmed) {
                    cmd.push_str(&format!(" -MultiHome={}", trimmed));
                } else {
                    log::warn!("[IP BINDING GUARD] Config IP '{}' is not a local adapter IP. Skipping -MultiHome in launch command.", trimmed);
                }
            }
        }

        // Add mods (ASA only, ASE is handled in travel/query URL)
        if server_type != "ASE" && !config.active_mods.is_empty() {
            cmd.push_str(&format!(" -mods={}", config.active_mods.join(",")));
        }

        return cmd;
    }

    /// Get target configuration subdirectory dynamically based on platform or directory structure.
    pub fn get_config_subdirectory(
        install_path: &PathBuf,
        server_type: Option<&str>,
    ) -> &'static str {
        if server_type == Some("ASA") {
            return "WindowsServer";
        }

        // Check if this is a Windows server installation (running directly on Windows or via Wine/Proton on Linux)
        let is_win_binary = install_path
            .join("ShooterGame")
            .join("Binaries")
            .join("Win64")
            .join("ShooterGameServer.exe")
            .exists();
        let win_config_exists = install_path
            .join("ShooterGame")
            .join("Saved")
            .join("Config")
            .join("WindowsServer")
            .exists();

        if is_win_binary || win_config_exists {
            return "WindowsServer";
        }

        // Check if native Linux binary or directory exists
        let is_linux_binary = install_path
            .join("ShooterGame")
            .join("Binaries")
            .join("Linux")
            .exists();
        let linux_config_exists = install_path
            .join("ShooterGame")
            .join("Saved")
            .join("Config")
            .join("LinuxServer")
            .exists();

        if is_linux_binary || linux_config_exists {
            return "LinuxServer";
        }

        #[cfg(target_os = "linux")]
        {
            "LinuxServer"
        }
        #[cfg(not(target_os = "linux"))]
        {
            "WindowsServer"
        }
    }

    /// Generate Engine.ini content with default netcode optimizations
    pub fn generate_engine_ini(_config: &ServerConfig) -> String {
        let mut content = String::new();

        content.push_str("[/Script/OnlineSubsystemUtils.IpNetDriver]\r\n");
        content.push_str("MaxInternetClientRate=1048576\r\n");
        content.push_str("MaxClientRate=1048576\r\n");
        content.push_str("\r\n");

        content.push_str("[/Script/Engine.Engine]\r\n");
        content.push_str("TickRate=30\r\n");
        content.push_str("\r\n");

        content
    }

    /// Backup existing config files
    pub fn backup_configs(install_path: &PathBuf, server_type: &str) -> Result<PathBuf, String> {
        let sub_dir = Self::get_config_subdirectory(install_path, Some(server_type));
        let config_dir = install_path
            .join("ShooterGame")
            .join("Saved")
            .join("Config")
            .join(sub_dir);

        if !config_dir.exists() {
            return Err("Config directory does not exist".to_string());
        }

        let timestamp = Local::now().format("%Y-%m-%d_%H%M%S").to_string();
        let backup_dir = config_dir.join("backups").join(&timestamp);

        fs::create_dir_all(&backup_dir)
            .map_err(|e| format!("Failed to create backup dir: {}", e))?;

        // Backup GameUserSettings.ini
        let gus_path = config_dir.join("GameUserSettings.ini");
        if gus_path.exists() {
            fs::copy(&gus_path, backup_dir.join("GameUserSettings.ini"))
                .map_err(|e| format!("Failed to backup GameUserSettings.ini: {}", e))?;
        }

        // Backup Game.ini
        let game_path = config_dir.join("Game.ini");
        if game_path.exists() {
            fs::copy(&game_path, backup_dir.join("Game.ini"))
                .map_err(|e| format!("Failed to backup Game.ini: {}", e))?;
        }

        // Backup Engine.ini
        let engine_path = config_dir.join("Engine.ini");
        if engine_path.exists() {
            fs::copy(&engine_path, backup_dir.join("Engine.ini"))
                .map_err(|e| format!("Failed to backup Engine.ini: {}", e))?;
        }

        Ok(backup_dir)
    }

    /// Write config files to disk
    pub fn write_configs(
        install_path: &PathBuf,
        config: &ServerConfig,
        backup: bool,
        server_type: &str,
    ) -> Result<(), String> {
        let sub_dir = Self::get_config_subdirectory(install_path, Some(server_type));
        let config_dir = install_path
            .join("ShooterGame")
            .join("Saved")
            .join("Config")
            .join(sub_dir);

        // Create config directory if needed
        fs::create_dir_all(&config_dir)
            .map_err(|e| format!("Failed to create config dir: {}", e))?;

        // Backup existing configs
        if backup {
            let _ = Self::backup_configs(install_path, server_type);
        }

        // Write GameUserSettings.ini — use merge strategy to preserve custom keys
        // (third-party INI settings, advanced PvP rules, etc.)
        let gus_content = Self::generate_game_user_settings(config);
        let gus_path = config_dir.join("GameUserSettings.ini");
        if gus_path.exists() {
            let raw_existing =
                crate::services::ini_parser::IniParser::read_file_to_string(&gus_path)
                    .unwrap_or_default();
            if !raw_existing.is_empty() {
                // BUG FIX: Strip ?ServerPassword= corruption from existing file before merge
                // ARK engine may have appended it at runtime
                let existing = Self::sanitize_ini_content(&raw_existing);
                let merged = crate::services::ini_parser::IniParser::merge(&existing, &gus_content);
                println!("  📝 Merging GameUserSettings.ini (preserving custom keys, updating known values)");
                crate::services::ini_parser::IniParser::write_string_to_file_utf8(
                    &gus_path, &merged,
                )
                .map_err(|e| format!("Failed to write GameUserSettings.ini: {}", e))?;
            } else {
                println!("  📝 Writing fresh GameUserSettings.ini to: {:?}", gus_path);
                crate::services::ini_parser::IniParser::write_string_to_file_utf8(
                    &gus_path,
                    &gus_content,
                )
                .map_err(|e| format!("Failed to write GameUserSettings.ini: {}", e))?;
            }
        } else {
            println!(
                "  📝 Creating initial GameUserSettings.ini at: {:?}",
                gus_path
            );
            crate::services::ini_parser::IniParser::write_string_to_file_utf8(
                &gus_path,
                &gus_content,
            )
            .map_err(|e| format!("Failed to write GameUserSettings.ini: {}", e))?;
        }

        // Write Game.ini — use merge strategy to preserve custom keys
        // (engrams, NPC replacements, etc.) while updating multiplier values
        let game_path = config_dir.join("Game.ini");
        let new_game_content = Self::generate_game_ini(config);
        if game_path.exists() {
            let existing = crate::services::ini_parser::IniParser::read_file_to_string(&game_path)
                .unwrap_or_default();
            let merged =
                crate::services::ini_parser::IniParser::merge(&existing, &new_game_content);
            println!("  📝 Merging Game.ini (preserving custom keys, updating multipliers)");
            crate::services::ini_parser::IniParser::write_string_to_file_utf8(&game_path, &merged)
                .map_err(|e| format!("Failed to write Game.ini: {}", e))?;
        } else {
            println!("  📝 Creating initial Game.ini at: {:?}", game_path);
            crate::services::ini_parser::IniParser::write_string_to_file_utf8(
                &game_path,
                &new_game_content,
            )
            .map_err(|e| format!("Failed to write Game.ini: {}", e))?;
        }

        // Write Engine.ini — use merge strategy if exists or create new
        let engine_path = config_dir.join("Engine.ini");
        let new_engine_content = Self::generate_engine_ini(config);
        if engine_path.exists() {
            let existing =
                crate::services::ini_parser::IniParser::read_file_to_string(&engine_path)
                    .unwrap_or_default();
            let merged =
                crate::services::ini_parser::IniParser::merge(&existing, &new_engine_content);
            println!("  📝 Merging Engine.ini (preserving custom optimizations, updating netcode defaults)");
            crate::services::ini_parser::IniParser::write_string_to_file_utf8(
                &engine_path,
                &merged,
            )
            .map_err(|e| format!("Failed to write Engine.ini: {}", e))?;
        } else {
            println!("  📝 Creating initial Engine.ini at: {:?}", engine_path);
            crate::services::ini_parser::IniParser::write_string_to_file_utf8(
                &engine_path,
                &new_engine_content,
            )
            .map_err(|e| format!("Failed to write Engine.ini: {}", e))?;
        }

        Ok(())
    }
    /// Fetch server config from database
    #[allow(dead_code)]
    pub fn get_server_config(
        app_handle: &tauri::AppHandle,
        server_id: i64,
    ) -> Result<ServerConfig, String> {
        let state = app_handle.state::<crate::AppState>();
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;

        let mut stmt = conn
            .prepare(
                "SELECT session_name, server_password, admin_password, max_players, map_name, 
                 game_port, query_port, rcon_port, rcon_enabled, install_path 
                 FROM servers WHERE id = ?1",
            )
            .map_err(|e| e.to_string())?;

        let mut config = ServerConfig::default();

        stmt.query_row([server_id], |row| {
            config.session_name = row.get(0)?;
            config.server_password = row.get(1)?;
            config.admin_password = row.get(2)?;
            config.max_players = row.get(3)?;
            config.map_name = row.get(4)?;
            config.game_port = row.get(5)?;
            config.query_port = row.get(6)?;
            config.rcon_port = row.get(7)?;
            config.rcon_enabled = row.get(8)?;
            // Not getting install_path (9) as it's not part of ServerConfig
            Ok(())
        })
        .map_err(|e| e.to_string())?;

        // Fetch separate IP address column
        let ip_result: Result<Option<String>, _> = conn.query_row(
            "SELECT ip_address FROM servers WHERE id = ?1",
            [server_id],
            |row| row.get(0),
        );

        if let Ok(ip) = ip_result {
            config.ip_address = ip;
        }

        // Read and parse existing configs to populate our struct if file exists
        // (Simplified for now, expecting full parser integration later)

        Ok(config)
    }

    /// Regenerate config files applying event overrides
    pub fn generate_config(
        _app_handle: &tauri::AppHandle,
        db_conn: &rusqlite::Connection,
        server_id: i64,
    ) -> Result<(), String> {
        Self::generate_config_for_type(_app_handle, db_conn, server_id, None)
    }

    /// Regenerate config files applying event overrides with an optional server_type hint ("ASE" or "ASA")
    pub fn generate_config_for_type(
        _app_handle: &tauri::AppHandle,
        db_conn: &rusqlite::Connection,
        server_id: i64,
        server_type_hint: Option<&str>,
    ) -> Result<(), String> {
        // 1. Get install path and server type from servers or ase_servers
        let (install_path_str, server_type) = match server_type_hint {
            Some("ASE") => {
                db_conn.query_row(
                    "SELECT install_path FROM ase_servers WHERE id = ?1",
                    [server_id],
                    |row| Ok((row.get::<_, String>(0)?, "ASE".to_string())),
                ).map_err(|e| format!("Server {} not found in ase_servers: {}", server_id, e))?
            }
            Some("ASA") => {
                db_conn.query_row(
                    "SELECT install_path, server_type FROM servers WHERE id = ?1",
                    [server_id],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)
                                .unwrap_or_else(|_| "ASA".to_string()),
                        ))
                    },
                ).map_err(|e| format!("Server {} not found in servers: {}", server_id, e))?
            }
            _ => match db_conn.query_row(
                "SELECT install_path, server_type FROM servers WHERE id = ?1",
                [server_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)
                            .unwrap_or_else(|_| "ASA".to_string()),
                    ))
                },
            ) {
                Ok(info) => info,
                Err(rusqlite::Error::QueryReturnedNoRows) => db_conn
                    .query_row(
                        "SELECT install_path FROM ase_servers WHERE id = ?1",
                        [server_id],
                        |row| Ok((row.get::<_, String>(0)?, "ASE".to_string())),
                    )
                    .map_err(|e| format!("Server not found in servers or ase_servers: {}", e))?,
                Err(e) => return Err(e.to_string()),
            },
        };
        let install_path = PathBuf::from(install_path_str);
        let sub_dir = Self::get_config_subdirectory(&install_path, Some(&server_type));
        let config_dir = install_path
            .join("ShooterGame")
            .join("Saved")
            .join("Config")
            .join(sub_dir);
        // Fetch settings from DB to sync into GameUserSettings.ini
        let mut map_name = String::new();
        let mut session_name = String::new();
        let mut server_password: Option<String> = None;
        let mut admin_password = String::new();
        let mut max_players = 70;
        let mut game_port = 7777;
        let mut query_port = 27015;
        let mut rcon_port = 32330;
        let mut rcon_enabled = true;
        let mut ip_address: Option<String> = None;

        if server_type == "ASE" {
            db_conn.query_row(
                "SELECT map_name, session_name, server_password, admin_password, max_players, port, query_port, rcon_port FROM ase_servers WHERE id = ?1",
                [server_id],
                |row| {
                    map_name = row.get(0)?;
                    session_name = row.get(1)?;
                    let pwd = row.get::<_, String>(2)?;
                    server_password = if pwd.is_empty() { None } else { Some(pwd) };
                    admin_password = row.get(3)?;
                    max_players = row.get(4)?;
                    game_port = row.get(5)?;
                    query_port = row.get(6)?;
                    rcon_port = row.get(7)?;
                    rcon_enabled = rcon_port > 0;
                    Ok(())
                }
            ).map_err(|e| format!("Failed to query ase_servers: {}", e))?;
        } else {
            db_conn.query_row(
                "SELECT map_name, session_name, server_password, admin_password, max_players, game_port, query_port, rcon_port, rcon_enabled, ip_address FROM servers WHERE id = ?1",
                [server_id],
                |row| {
                    map_name = row.get(0)?;
                    session_name = row.get(1)?;
                    server_password = row.get(2)?;
                    admin_password = row.get(3)?;
                    max_players = row.get(4)?;
                    game_port = row.get(5)?;
                    query_port = row.get(6)?;
                    rcon_port = row.get(7)?;
                    rcon_enabled = row.get(8)?;
                    ip_address = row.get(9)?;
                    Ok(())
                }
            ).map_err(|e| format!("Failed to query servers: {}", e))?;
        }

        // If user config folder is active, copy the INI files from the custom folder to the default directory before reading
        let key = if server_type == "ASE" {
            "ase_user_config_folder"
        } else {
            "user_config_folder"
        };
        let user_folder_raw: String = db_conn
            .query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| {
                row.get(0)
            })
            .unwrap_or_default();

        if !user_folder_raw.is_empty() {
            let user_dir = PathBuf::from(&user_folder_raw);
            if user_dir.exists() && user_dir.is_dir() {
                let _ = fs::create_dir_all(&config_dir);

                // Copy GameUserSettings.ini only if destination does not exist
                let gus_dest = config_dir.join("GameUserSettings.ini");
                if !gus_dest.exists() {
                    let user_gus = user_dir.join("GameUserSettings.ini");
                    if user_gus.exists() {
                        let _ = fs::copy(&user_gus, &gus_dest);
                        println!("  🔄 [Startup Sync] Initialized GameUserSettings.ini from custom folder to config dir");
                    } else {
                        let user_sub_gus = user_dir.join(format!(
                            "ShooterGame/Saved/Config/{}/GameUserSettings.ini",
                            sub_dir
                        ));
                        if user_sub_gus.exists() {
                            let _ = fs::copy(&user_sub_gus, &gus_dest);
                            println!("  🔄 [Startup Sync] Initialized GameUserSettings.ini (sub-path) from custom folder to config dir");
                        }
                    }
                }

                // Copy Game.ini only if destination does not exist
                let game_dest = config_dir.join("Game.ini");
                if !game_dest.exists() {
                    let user_game = user_dir.join("Game.ini");
                    if user_game.exists() {
                        let _ = fs::copy(&user_game, &game_dest);
                        println!("  🔄 [Startup Sync] Initialized Game.ini from custom folder to config dir");
                    } else {
                        let user_sub_game =
                            user_dir.join(format!("ShooterGame/Saved/Config/{}/Game.ini", sub_dir));
                        if user_sub_game.exists() {
                            let _ = fs::copy(&user_sub_game, &game_dest);
                            println!("  🔄 [Startup Sync] Initialized Game.ini (sub-path) from custom folder to config dir");
                        }
                    }
                }
            }
        }

        // 2. Read existing Configs (as Base)
        let gus_path = config_dir.join("GameUserSettings.ini");
        let initial_gus_content = if gus_path.exists() {
            crate::services::ini_parser::IniParser::read_file_to_string(&gus_path)
                .map_err(|e| e.to_string())?
        } else {
            return Err("Cannot regenerate config: GameUserSettings.ini missing".to_string());
        };

        // 3. Get Active Profile
        let profile =
            crate::services::advanced_config::AdvancedConfigService::get_active_profile_from_conn(
                db_conn, server_id,
            )?;

        let mut final_gus = initial_gus_content.clone();

        // 4. Update identity/network settings from database
        if !session_name.trim().is_empty() {
            final_gus = crate::services::ini_parser::IniParser::update_key(
                &final_gus,
                "ServerSettings",
                "SessionName",
                &session_name,
            );
            final_gus = crate::services::ini_parser::IniParser::update_key(
                &final_gus,
                "SessionSettings",
                "SessionName",
                &session_name,
            );
        }

        if let Some(ref pwd) = server_password {
            final_gus = crate::services::ini_parser::IniParser::update_key(
                &final_gus,
                "ServerSettings",
                "ServerPassword",
                pwd,
            );
        }

        if !admin_password.trim().is_empty() {
            let clean_admin = admin_password
                .split("?ServerPassword=")
                .next()
                .unwrap_or(&admin_password);
            final_gus = crate::services::ini_parser::IniParser::update_key(
                &final_gus,
                "ServerSettings",
                "ServerAdminPassword",
                clean_admin,
            );
        }

        if max_players > 0 {
            final_gus = crate::services::ini_parser::IniParser::update_key(
                &final_gus,
                "ServerSettings",
                "MaxPlayers",
                &max_players.to_string(),
            );
            final_gus = crate::services::ini_parser::IniParser::update_key(
                &final_gus,
                "/Script/Engine.GameSession",
                "MaxPlayers",
                &max_players.to_string(),
            );
        }

        final_gus = crate::services::ini_parser::IniParser::update_key(
            &final_gus,
            "ServerSettings",
            "RCONEnabled",
            if rcon_enabled { "True" } else { "False" },
        );

        if rcon_port > 0 {
            final_gus = crate::services::ini_parser::IniParser::update_key(
                &final_gus,
                "ServerSettings",
                "RCONPort",
                &rcon_port.to_string(),
            );
        }

        if let Some(ref ip) = ip_address {
            let trimmed = ip.trim();
            if !trimmed.is_empty() && trimmed != "0.0.0.0" && trimmed != "127.0.0.1" {
                if crate::services::network::is_local_interface_ip(trimmed) {
                    final_gus = crate::services::ini_parser::IniParser::update_key(
                        &final_gus,
                        "ServerSettings",
                        "IPAddress",
                        trimmed,
                    );
                    final_gus = crate::services::ini_parser::IniParser::update_key(
                        &final_gus,
                        "URL",
                        "MultiHome",
                        trimmed,
                    );
                } else {
                    log::warn!("[IP BINDING GUARD] Server IP '{}' is not a local adapter IP. Skipping MultiHome in GameUserSettings.ini.", trimmed);
                }
            }
        }

        final_gus = crate::services::ini_parser::IniParser::update_key(
            &final_gus,
            "URL",
            "Port",
            &game_port.to_string(),
        );
        final_gus = crate::services::ini_parser::IniParser::update_key(
            &final_gus,
            "ServerSettings",
            "Port",
            &game_port.to_string(),
        );

        final_gus = crate::services::ini_parser::IniParser::update_key(
            &final_gus,
            "URL",
            "QueryPort",
            &query_port.to_string(),
        );
        final_gus = crate::services::ini_parser::IniParser::update_key(
            &final_gus,
            "ServerSettings",
            "QueryPort",
            &query_port.to_string(),
        );

        // 5. Update/Override Values (Event Profile)
        if let Some(p) = profile {
            println!("📅 Applying Event Profile: {}", p.profile_name);

            // Apply Multipliers to GUS
            final_gus = crate::services::ini_parser::IniParser::update_key(
                &final_gus,
                "ServerSettings",
                "HarvestAmountMultiplier",
                &format!("{:.6}", p.harvest_multiplier),
            );
            final_gus = crate::services::ini_parser::IniParser::update_key(
                &final_gus,
                "ServerSettings",
                "StructureResistanceMultiplier",
                &format!("{:.6}", p.structure_resistance),
            );
            final_gus = crate::services::ini_parser::IniParser::update_key(
                &final_gus,
                "ServerSettings",
                "StructureDamageMultiplier",
                &format!("{:.6}", p.structure_damage),
            );

            // Apply Multipliers to Game.ini
            let game_path = config_dir.join("Game.ini");
            let mut game_content = if game_path.exists() {
                crate::services::ini_parser::IniParser::read_file_to_string(&game_path)
                    .unwrap_or_default()
            } else {
                String::new()
            };

            game_content = crate::services::ini_parser::IniParser::update_key(
                &game_content,
                "/Script/ShooterGame.ShooterGameMode",
                "ItemStackSizeMultiplier",
                &format!("{:.6}", p.stack_size_multiplier),
            );

            game_content = crate::services::ini_parser::IniParser::normalize_known_bool_entries(&game_content);

            // Write Game.ini immediately since Transfer Policy doesn't touch it YET
            println!("  📝 [Debug] Writing Game.ini with Event overrides...");
            if crate::services::ini_parser::IniParser::is_file_readonly(&game_path) {
                println!("  🔒 [Read-Only Guard] Game.ini is marked Read-Only by user. Preserving manual lock and skipping automated event override.");
            } else {
                crate::services::ini_parser::IniParser::write_string_to_file_utf8(
                    &game_path,
                    &game_content,
                )
                .map_err(|e| e.to_string())?;
            }
        } else {
            println!("📅 No Event Profile Active.");
            // logic to revert to base? For now, we assume user manages base via UI or files.
        }

        // 5. Apply Transfer Policy Overrides (Always Check)
        let transfer_policy_result =
            crate::services::advanced_config::AdvancedConfigService::get_transfer_policy_from_conn(
                db_conn, server_id,
            );

        if let Ok(Some(policy)) = transfer_policy_result {
            if policy.enabled {
                println!("🔒 Enforcing Custom Transfer Policy (NoTributeDownloads=True)");
                final_gus = crate::services::ini_parser::IniParser::update_key(
                    &final_gus,
                    "ServerSettings",
                    "NoTributeDownloads",
                    "True",
                );
            }
        }

        // 5.5. For ASE, automatically sync enabled mods to ActiveMods inside [ServerSettings]
        let active_mod_ids: Vec<String> = if server_type == "ASE" {
            let mut stmt = db_conn.prepare("SELECT workshop_id FROM ase_mods WHERE server_id = ?1 AND enabled = 1 ORDER BY load_order ASC")
                .map_err(|e| e.to_string())?;
            let mut rows = stmt.query([server_id]).map_err(|e| e.to_string())?;
            let mut ids = Vec::new();
            while let Some(row) = rows.next().map_err(|e| e.to_string())? {
                let id: String = row.get(0).map_err(|e| e.to_string())?;
                ids.push(id);
            }
            if !ids.is_empty() {
                let active_mods_val = ids.join(",");
                println!("  📝 [Startup Mod Sync] Syncing {} active mods to GameUserSettings.ini for server {}", ids.len(), server_id);
                final_gus = crate::services::ini_parser::IniParser::update_key(
                    &final_gus,
                    "ServerSettings",
                    "ActiveMods",
                    &active_mods_val,
                );
            }
            ids
        } else {
            let mut stmt = db_conn.prepare("SELECT mod_id FROM mods WHERE server_id = ?1 AND enabled = 1 ORDER BY load_order ASC")
                .map_err(|e| e.to_string())?;
            let mut rows = stmt.query([server_id]).map_err(|e| e.to_string())?;
            let mut ids = Vec::new();
            while let Some(row) = rows.next().map_err(|e| e.to_string())? {
                let id: String = row.get(0).map_err(|e| e.to_string())?;
                ids.push(id);
            }
            ids
        };

        // 5.6. Purge legacy ActiveMapMod / ActiveModMap keys or update to valid mod map ID
        let effective_map = normalize_map_name(&map_name);
        if let Some(map_mod_id) = resolve_map_mod_id(&effective_map, &active_mod_ids) {
            final_gus = crate::services::ini_parser::IniParser::update_key(
                &final_gus,
                "ServerSettings",
                "ActiveMapMod",
                &map_mod_id,
            );
            final_gus = crate::services::ini_parser::IniParser::remove_key(
                &final_gus,
                "ServerSettings",
                "ActiveModMap",
            );
            final_gus = crate::services::ini_parser::IniParser::remove_key(
                &final_gus,
                "ServerSettings",
                "ActiveMapMods",
            );
        } else if is_official_map(&effective_map) {
            final_gus = crate::services::ini_parser::IniParser::remove_key(
                &final_gus,
                "ServerSettings",
                "ActiveMapMod",
            );
            final_gus = crate::services::ini_parser::IniParser::remove_key(
                &final_gus,
                "ServerSettings",
                "ActiveModMap",
            );
            final_gus = crate::services::ini_parser::IniParser::remove_key(
                &final_gus,
                "ServerSettings",
                "ActiveMapMods",
            );
        }

        // 5.7. Ensure MapName (and ServerMap if present) in GameUserSettings.ini is normalized
        // to prevent duplicate save directories (e.g. Astraeos creating a blank Day 1 world instead of loading Astraeos_WP)
        if !effective_map.is_empty() {
            final_gus = crate::services::ini_parser::IniParser::update_key(
                &final_gus,
                "ServerSettings",
                "MapName",
                &effective_map,
            );
            if final_gus.contains("ServerMap=") {
                final_gus = crate::services::ini_parser::IniParser::update_key(
                    &final_gus,
                    "ServerSettings",
                    "ServerMap",
                    &effective_map,
                );
            }
        }

        // 6. Write GUS
        if crate::services::ini_parser::IniParser::is_file_readonly(&gus_path) {
            println!("  🔒 [Read-Only Guard] GameUserSettings.ini is marked Read-Only by user. Preserving manual lock and skipping automated startup overwrite.");
        } else {
            println!("  💾 Updating GameUserSettings.ini with current server settings...");
            let normalized_gus = crate::services::ini_parser::IniParser::normalize_known_bool_entries(&final_gus);
            crate::services::ini_parser::IniParser::write_string_to_file_utf8(
                &gus_path, &normalized_gus,
            )
            .map_err(|e| e.to_string())?;
        }

        // 6.5. Normalize drifted lowercase bools in Game.ini when writable
        let game_path = config_dir.join("Game.ini");
        if game_path.exists() && !crate::services::ini_parser::IniParser::is_file_readonly(&game_path) {
            if let Ok(raw_game) = crate::services::ini_parser::IniParser::read_file_to_string(&game_path) {
                let normalized_game = crate::services::ini_parser::IniParser::normalize_known_bool_entries(&raw_game);
                if normalized_game != raw_game {
                    crate::services::ini_parser::IniParser::write_string_to_file_utf8(
                        &game_path,
                        &normalized_game,
                    )
                    .map_err(|e| e.to_string())?;
                }
            }
        }

        Ok(())
    }
}

pub fn normalize_map_name(map: &str) -> String {
    let trimmed = map.trim();
    if trimmed.eq_ignore_ascii_case("TheIsland") || trimmed.eq_ignore_ascii_case("TheIsland_WP") {
        return "TheIsland_WP".to_string();
    }
    if trimmed.eq_ignore_ascii_case("TheCenter")
        || trimmed.eq_ignore_ascii_case("TheCenter_WP")
        || trimmed.eq_ignore_ascii_case("The Center")
    {
        return "TheCenter_WP".to_string();
    }
    if trimmed.eq_ignore_ascii_case("ScorchedEarth")
        || trimmed.eq_ignore_ascii_case("ScorchedEarth_WP")
        || trimmed.eq_ignore_ascii_case("Scorched Earth")
    {
        return "ScorchedEarth_WP".to_string();
    }
    if trimmed.eq_ignore_ascii_case("Aberration") || trimmed.eq_ignore_ascii_case("Aberration_WP") {
        return "Aberration_WP".to_string();
    }
    if trimmed.eq_ignore_ascii_case("Extinction") || trimmed.eq_ignore_ascii_case("Extinction_WP") {
        return "Extinction_WP".to_string();
    }
    if trimmed.eq_ignore_ascii_case("Ragnarok") || trimmed.eq_ignore_ascii_case("Ragnarok_WP") {
        return "Ragnarok_WP".to_string();
    }
    if trimmed.eq_ignore_ascii_case("Valguero") || trimmed.eq_ignore_ascii_case("Valguero_WP") {
        return "Valguero_WP".to_string();
    }
    if trimmed.eq_ignore_ascii_case("Astraos")
        || trimmed.eq_ignore_ascii_case("Astraos_WP")
        || trimmed.eq_ignore_ascii_case("Astraeos")
        || trimmed.eq_ignore_ascii_case("Astraeos_WP")
    {
        return "Astraeos_WP".to_string();
    }
    if trimmed.eq_ignore_ascii_case("Svartalfheim")
        || trimmed.eq_ignore_ascii_case("Svartalfheim_WP")
    {
        return "Svartalfheim_WP".to_string();
    }
    if trimmed.eq_ignore_ascii_case("Forglar") || trimmed.eq_ignore_ascii_case("Forglar_WP") {
        return "Forglar_WP".to_string();
    }
    if trimmed.eq_ignore_ascii_case("Amissa") || trimmed.eq_ignore_ascii_case("Amissa_WP") {
        return "Amissa_WP".to_string();
    }
    if trimmed.eq_ignore_ascii_case("Insaluna") || trimmed.eq_ignore_ascii_case("Insaluna_WP") {
        return "Insaluna_WP".to_string();
    }
    if trimmed.eq_ignore_ascii_case("TemptressLagoon")
        || trimmed.eq_ignore_ascii_case("TemptressLagoon_WP")
    {
        return "TemptressLagoon_WP".to_string();
    }
    if trimmed.eq_ignore_ascii_case("Reverence") || trimmed.eq_ignore_ascii_case("Reverence_WP") {
        return "Reverence_WP".to_string();
    }
    if trimmed.eq_ignore_ascii_case("Genesis")
        || trimmed.eq_ignore_ascii_case("Genesis_WP")
        || trimmed.eq_ignore_ascii_case("Genesis Part 1")
        || trimmed.eq_ignore_ascii_case("Genesis Part1")
        || trimmed.eq_ignore_ascii_case("Genesis 1")
        || trimmed.eq_ignore_ascii_case("Gen1")
        || trimmed.eq_ignore_ascii_case("Gen 1")
    {
        return "Genesis_WP".to_string();
    }
    if trimmed.eq_ignore_ascii_case("Genesis2")
        || trimmed.eq_ignore_ascii_case("Genesis2_WP")
        || trimmed.eq_ignore_ascii_case("Genesis 2")
        || trimmed.eq_ignore_ascii_case("Genesis Part 2")
        || trimmed.eq_ignore_ascii_case("Genesis Part2")
        || trimmed.eq_ignore_ascii_case("Gen2")
        || trimmed.eq_ignore_ascii_case("Gen 2")
    {
        return "Genesis2_WP".to_string();
    }
    if trimmed.eq_ignore_ascii_case("CrystalIsles")
        || trimmed.eq_ignore_ascii_case("CrystalIsles_WP")
        || trimmed.eq_ignore_ascii_case("Crystal Isles")
    {
        return "CrystalIsles_WP".to_string();
    }
    if trimmed.eq_ignore_ascii_case("LostIsland")
        || trimmed.eq_ignore_ascii_case("LostIsland_WP")
        || trimmed.eq_ignore_ascii_case("Lost Island")
    {
        return "LostIsland_WP".to_string();
    }
    if trimmed.eq_ignore_ascii_case("Fjordur")
        || trimmed.eq_ignore_ascii_case("Fjordur_WP")
    {
        return "Fjordur_WP".to_string();
    }
    if trimmed.eq_ignore_ascii_case("Bjarnheim") || trimmed.eq_ignore_ascii_case("Bjarnheim_WP") {
        return "Bjarnheim_WP".to_string();
    }
    if trimmed.eq_ignore_ascii_case("Dragontopia") || trimmed.eq_ignore_ascii_case("Dragontopia_WP") {
        return "Dragontopia_WP".to_string();
    }
    if trimmed.eq_ignore_ascii_case("BobsMissions")
        || trimmed.eq_ignore_ascii_case("BobsMissions_WP")
    {
        return "BobsMissions_WP".to_string();
    }
    if let Some(dyn_id) = crate::services::official_maps::normalize_dynamic_map_name(trimmed) {
        return dyn_id;
    }
    trimmed.to_string()
}

pub fn is_official_map(map: &str) -> bool {
    let normalized = normalize_map_name(map);
    const OFFICIAL_MAPS: &[&str] = &[
        "TheIsland_WP",
        "TheIsland",
        "ScorchedEarth_WP",
        "TheCenter_WP",
        "Aberration_WP",
        "Extinction_WP",
        "Ragnarok_WP",
        "Valguero_WP",
        "Genesis_WP",
        "Genesis2_WP",
        "ClubARK_WP",
        "BobsMissions_WP",
        "BobsMissions",
        "LostColony_WP",
        "Fjordur_WP",
        "CrystalIsles_WP",
        "LostIsland_WP",
        "Astraeos_WP",
        "Astraeos",
        "Dragontopia_WP",
        "Dragontopia",
    ];
    OFFICIAL_MAPS
        .iter()
        .any(|m| m.eq_ignore_ascii_case(&normalized) || m.eq_ignore_ascii_case(map.trim()))
        || crate::services::official_maps::is_dynamic_official_map(&normalized)
        || crate::services::official_maps::is_dynamic_official_map(map)
}

pub fn resolve_map_mod_id(map: &str, active_mods: &[String]) -> Option<String> {
    let trimmed = map.trim();
    if is_official_map(trimmed) {
        return None;
    }
    if trimmed.eq_ignore_ascii_case("Svartalfheim")
        || trimmed.eq_ignore_ascii_case("Svartalfheim_WP")
        || trimmed.eq_ignore_ascii_case("SVARTALFHEIM")
    {
        // Check for Free version (893657 or 928623), else default to Premium (962796)
        // Note: 927084 is the official Love Ascended event mod, not Svartalfheim
        if active_mods.iter().any(|m| m == "893657") {
            return Some("893657".to_string());
        }
        if active_mods.iter().any(|m| m == "928623") {
            return Some("928623".to_string());
        }
        return Some("962796".to_string());
    }
    if trimmed.eq_ignore_ascii_case("Forglar")
        || trimmed.eq_ignore_ascii_case("Forglar_WP")
        || trimmed.eq_ignore_ascii_case("FORGLAR")
    {
        if active_mods.iter().any(|m| m == "945244") {
            return Some("945244".to_string());
        }
        return Some("952876".to_string());
    }
    if trimmed.eq_ignore_ascii_case("Amissa")
        || trimmed.eq_ignore_ascii_case("Amissa_WP")
        || trimmed.eq_ignore_ascii_case("AMISSA")
    {
        return Some("965379".to_string());
    }
    if trimmed.eq_ignore_ascii_case("Insaluna")
        || trimmed.eq_ignore_ascii_case("Insaluna_WP")
        || trimmed.eq_ignore_ascii_case("INSALUNA")
    {
        return Some("939532".to_string());
    }
    if trimmed.eq_ignore_ascii_case("TemptressLagoon")
        || trimmed.eq_ignore_ascii_case("TemptressLagoon_WP")
        || trimmed.eq_ignore_ascii_case("Temptress_Lagoon")
    {
        return Some("935048".to_string());
    }
    if trimmed.eq_ignore_ascii_case("Reverence")
        || trimmed.eq_ignore_ascii_case("Reverence_WP")
        || trimmed.eq_ignore_ascii_case("REVERENCE")
    {
        return Some("932906".to_string());
    }
    if trimmed.eq_ignore_ascii_case("Bjarnheim")
        || trimmed.eq_ignore_ascii_case("Bjarnheim_WP")
        || trimmed.eq_ignore_ascii_case("BJARNHEIM")
    {
        return Some("1376189".to_string());
    }
    if trimmed.eq_ignore_ascii_case("ScorchedEarthRM_WP")
        || trimmed.eq_ignore_ascii_case("ScorchedEarthRM")
        || trimmed.eq_ignore_ascii_case("ScorchedEarthReborn")
    {
        return Some("1465909".to_string());
    }
    if trimmed.eq_ignore_ascii_case("TheIslandReforged")
        || trimmed.eq_ignore_ascii_case("IslandReforged")
    {
        return Some("1460513".to_string());
    }
    if trimmed.eq_ignore_ascii_case("ClubARK_WP")
        || trimmed.eq_ignore_ascii_case("ClubARK")
        || trimmed.eq_ignore_ascii_case("ClubArk")
    {
        return Some("949666".to_string());
    }
    if trimmed.eq_ignore_ascii_case("Althemia")
        || trimmed.eq_ignore_ascii_case("Althemia_WP")
        || trimmed.eq_ignore_ascii_case("ALTHEMIA")
    {
        return Some("1016843".to_string());
    }
    if trimmed.eq_ignore_ascii_case("Vanna")
        || trimmed.eq_ignore_ascii_case("Vanna_WP")
        || trimmed.eq_ignore_ascii_case("VANNA")
    {
        return Some("944358".to_string());
    }
    if trimmed.eq_ignore_ascii_case("TaeniaStella")
        || trimmed.eq_ignore_ascii_case("TaeniaStella_WP")
        || trimmed.eq_ignore_ascii_case("TAENIASTELLA")
    {
        return Some("965905".to_string());
    }
    if trimmed.eq_ignore_ascii_case("TheVolcano")
        || trimmed.eq_ignore_ascii_case("TheVolcano_WP")
        || trimmed.eq_ignore_ascii_case("THEVOLCANO")
    {
        // Free version (1158003) vs Premium (1263106)
        if active_mods.iter().any(|m| m == "1263106") {
            return Some("1263106".to_string());
        }
        return Some("1158003".to_string());
    }
    if trimmed.eq_ignore_ascii_case("Nyrandil")
        || trimmed.eq_ignore_ascii_case("Nyrandil_WP")
        || trimmed.eq_ignore_ascii_case("NYRANDIL")
    {
        // Free version (965599) vs Premium (1027407)
        if active_mods.iter().any(|m| m == "1027407") {
            return Some("1027407".to_string());
        }
        return Some("965599".to_string());
    }
    None
}

#[allow(dead_code)]
pub fn get_mod_id_for_map(map: &str) -> Option<&'static str> {
    match map.trim() {
        // Astraeos is an official expansion DLC map; do not auto-inject CurseForge mod ID 988598.
        "Svartalfheim_WP" | "Svartalfheim" | "SVARTALFHEIM" => Some("962796"), // Svartalfheim Premium (962796)
        "Forglar_WP" | "Forglar" | "FORGLAR" => Some("952876"),
        "Amissa_WP" | "Amissa" | "AMISSA" => Some("965379"),
        "Insaluna_WP" | "Insaluna" | "INSALUNA" => Some("939532"),
        "TemptressLagoon_WP" | "TemptressLagoon" | "Temptress_Lagoon" => Some("935048"),
        "Reverence_WP" | "Reverence" | "REVERENCE" => Some("932906"),
        "Bjarnheim_WP" | "Bjarnheim" | "BJARNHEIM" => Some("1376189"),
        "TheVolcano_WP" | "TheVolcano" | "THEVOLCANO" => Some("1158003"),
        "Nyrandil_WP" | "Nyrandil" | "NYRANDIL" => Some("965599"),
        "ScorchedEarthRM_WP" | "ScorchedEarthRM" | "ScorchedEarthReborn" => Some("1465909"),
        "TheIslandReforged" | "IslandReforged" => Some("1460513"),
        "ClubARK_WP" | "ClubARK" | "ClubArk" => Some("949666"),
        "Althemia_WP" | "Althemia" | "ALTHEMIA" => Some("1016843"),
        "Vanna_WP" | "Vanna" | "VANNA" => Some("944358"),
        "TaeniaStella_WP" | "TaeniaStella" | "TAENIASTELLA" => Some("965905"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_insaluna_mod_id_resolution() {
        assert_eq!(resolve_map_mod_id("Insaluna_WP", &[]), Some("939532".to_string()));
        assert_eq!(resolve_map_mod_id("Insaluna", &[]), Some("939532".to_string()));
        assert_eq!(resolve_map_mod_id("INSALUNA", &[]), Some("939532".to_string()));

        assert_eq!(get_mod_id_for_map("Insaluna_WP"), Some("939532"));
        assert_eq!(get_mod_id_for_map("Insaluna"), Some("939532"));
        assert_eq!(get_mod_id_for_map("INSALUNA"), Some("939532"));
    }

    #[test]
    fn test_official_map_does_not_resolve_mod_id() {
        assert_eq!(resolve_map_mod_id("TheIsland_WP", &[]), None);
        assert_eq!(resolve_map_mod_id("ScorchedEarth_WP", &[]), None);
        assert_eq!(resolve_map_mod_id("Astraeos_WP", &[]), None);
        assert_eq!(get_mod_id_for_map("TheIsland_WP"), None);
    }

    #[test]
    fn test_event_mods_not_stripped_from_active_mods() {
        let input_mods = vec![
            "927083".to_string(), // Official Turkey Trial Event Mod ID
            "940975".to_string(),
            "0".to_string(),
            "".to_string(),
            "  929420  ".to_string(),
            "930494".to_string(),
        ];

        let valid_mods: Vec<String> = input_mods
            .iter()
            .map(|m| m.trim().to_string())
            .filter(|m| {
                !m.is_empty() && m != "0" && m.chars().all(|c| c.is_ascii_digit())
            })
            .collect();

        // 927083 should be retained and not dropped!
        assert_eq!(valid_mods, vec!["927083", "940975", "929420", "930494"]);
        assert!(valid_mods.contains(&"927083".to_string()));
    }

    #[test]
    fn test_dynamic_official_map_registration() {
        use crate::services::official_maps::{set_dynamic_official_maps, OfficialMapRecord};
        set_dynamic_official_maps(vec![OfficialMapRecord {
            map_id: "Elysium_WP".to_string(),
            aliases: vec!["Elysium".to_string()],
            name: "Elysium".to_string(),
            description: "Future official expansion".to_string(),
            category: "dlc".to_string(),
            dlc_type: "Paid DLC".to_string(),
            steam_app_id: Some(9000003),
            release_date: Some("2027".to_string()),
            image_url: None,
            local_image_path: None,
            color: "#38bdf8".to_string(),
            icon: "🗺️".to_string(),
            size: "Large".to_string(),
            source: "steam_dlc".to_string(),
            last_synced_at: None,
        }]);
        assert!(is_official_map("Elysium_WP"));
        assert!(is_official_map("elysium"));
        assert_eq!(normalize_map_name("elysium"), "Elysium_WP");
        assert_eq!(resolve_map_mod_id("Elysium_WP", &[]), None);
        set_dynamic_official_maps(Vec::new());
    }
}
