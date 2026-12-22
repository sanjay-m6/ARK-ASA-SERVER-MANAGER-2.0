use crate::services::discord::{send_discord_webhook, DiscordEmbed};
use crate::services::discord_bridge::DiscordBridgeConfig;
use crate::AppState;
use tauri::{Manager, State};

/// Ensure `discord_bridge_config` or `ase_discord_bridge_config` exists with all required columns.
pub(crate) fn ensure_discord_bridge_table_schema(
    conn: &rusqlite::Connection,
    is_ase: bool,
) -> rusqlite::Result<()> {
    let (table_name, clusters_table) = if is_ase {
        ("ase_discord_bridge_config", "ase_clusters")
    } else {
        ("discord_bridge_config", "clusters")
    };

    conn.execute_batch(&format!(
        "CREATE TABLE IF NOT EXISTS {table_name} (
            cluster_id INTEGER PRIMARY KEY,
            enabled INTEGER DEFAULT 0,
            bot_token TEXT,
            guild_id TEXT,
            channel_id TEXT,
            game_to_discord INTEGER DEFAULT 1,
            discord_to_game INTEGER DEFAULT 1,
            server_list_enabled INTEGER DEFAULT 0,
            server_list_channel_id TEXT,
            server_list_message_id TEXT,
            player_list_enabled INTEGER DEFAULT 0,
            player_list_channel_id TEXT,
            player_list_message_id TEXT,
            show_tribe_names INTEGER DEFAULT 1,
            show_playtime INTEGER DEFAULT 1,
            admin_channel_id TEXT DEFAULT '',
            admin_role_ids TEXT DEFAULT '[]',
            moderator_role_ids TEXT DEFAULT '[]',
            notifications_channel_id TEXT DEFAULT '',
            notify_player_join_leave INTEGER DEFAULT 1,
            notify_server_crashes INTEGER DEFAULT 1,
            notify_server_recovery INTEGER DEFAULT 1,
            notify_scheduled_restarts INTEGER DEFAULT 1,
            notify_backup_completion INTEGER DEFAULT 1,
            notify_performance_alerts INTEGER DEFAULT 1,
            notify_mod_watchdog INTEGER DEFAULT 1,
            notify_anti_cheat INTEGER DEFAULT 1,
            status_update_interval INTEGER DEFAULT 60,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (cluster_id) REFERENCES {clusters_table}(id) ON DELETE CASCADE
        );"
    ))?;

    let existing_cols: Vec<String> = {
        let mut stmt = conn.prepare(&format!("PRAGMA table_info({table_name})"))?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(1))?;
        rows.filter_map(|r| r.ok()).collect()
    };

    const EXTRA_COLUMNS: [(&str, &str); 21] = [
        ("server_list_enabled", "INTEGER DEFAULT 0"),
        ("server_list_channel_id", "TEXT"),
        ("server_list_message_id", "TEXT"),
        ("player_list_enabled", "INTEGER DEFAULT 0"),
        ("player_list_channel_id", "TEXT"),
        ("player_list_message_id", "TEXT"),
        ("show_tribe_names", "INTEGER DEFAULT 1"),
        ("show_playtime", "INTEGER DEFAULT 1"),
        ("admin_channel_id", "TEXT DEFAULT ''"),
        ("admin_role_ids", "TEXT DEFAULT '[]'"),
        ("moderator_role_ids", "TEXT DEFAULT '[]'"),
        ("notifications_channel_id", "TEXT DEFAULT ''"),
        ("notify_player_join_leave", "INTEGER DEFAULT 1"),
        ("notify_server_crashes", "INTEGER DEFAULT 1"),
        ("notify_server_recovery", "INTEGER DEFAULT 1"),
        ("notify_scheduled_restarts", "INTEGER DEFAULT 1"),
        ("notify_backup_completion", "INTEGER DEFAULT 1"),
        ("notify_performance_alerts", "INTEGER DEFAULT 1"),
        ("notify_mod_watchdog", "INTEGER DEFAULT 1"),
        ("notify_anti_cheat", "INTEGER DEFAULT 1"),
        ("status_update_interval", "INTEGER DEFAULT 60"),
    ];

    for (col_name, col_def) in EXTRA_COLUMNS {
        if !existing_cols.iter().any(|c| c == col_name) {
            conn.execute(
                &format!("ALTER TABLE {table_name} ADD COLUMN {col_name} {col_def}"),
                [],
            )?;
        }
    }

    Ok(())
}

pub(crate) fn clean_role_ids(roles: Vec<String>) -> Vec<String> {
    roles
        .into_iter()
        .map(|r| r.trim().to_string())
        .filter(|r| !r.is_empty())
        .collect()
}

fn normalize_asa_config(mut config: DiscordBridgeConfig) -> DiscordBridgeConfig {
    config.bot_token = config.bot_token.trim().to_string();
    config.guild_id = config.guild_id.trim().to_string();
    config.channel_id = config.channel_id.trim().to_string();
    config.server_list_channel_id = config.server_list_channel_id.trim().to_string();
    config.server_list_message_id = config.server_list_message_id.trim().to_string();
    config.player_list_channel_id = config.player_list_channel_id.trim().to_string();
    config.player_list_message_id = config.player_list_message_id.trim().to_string();
    config.admin_channel_id = config.admin_channel_id.trim().to_string();
    config.notifications_channel_id = config.notifications_channel_id.trim().to_string();
    config.admin_role_ids = clean_role_ids(config.admin_role_ids);
    config.moderator_role_ids = clean_role_ids(config.moderator_role_ids);
    if config.status_update_interval == 0 {
        config.status_update_interval = 60;
    }
    config
}

/// Save Discord Bridge configuration to database and update service
#[tauri::command]
pub async fn save_discord_bridge_config(
    state: State<'_, AppState>,
    config: DiscordBridgeConfig,
) -> Result<(), String> {
    let config = normalize_asa_config(config);

    if config.enabled && config.bot_token.is_empty() {
        state.discord_bridge.stop();
        return Err("Bot Token is required to enable Discord Bridge".to_string());
    }

    // 1. Save to Database off the Tokio worker thread, preserving live dashboard message IDs
    // when a stale UI snapshot saves the same unchanged channel.
    let ah_db = state.app_handle.clone();
    let cfg_db = config.clone();
    let saved_config = crate::services::discord::bridge_core::run_db_blocking(
        "ASA",
        "save_discord_bridge_config",
        move || -> Result<DiscordBridgeConfig, String> {
            let st = ah_db
                .try_state::<AppState>()
                .ok_or_else(|| "Application state unavailable".to_string())?;
            let cx_db = st.db.lock().map_err(|e| e.to_string())?;
            let conn = cx_db.get_connection().map_err(|e| e.to_string())?;

            let asa_cluster_exists: i32 = conn
                .query_row(
                    "SELECT COUNT(*) FROM clusters WHERE id = ?1",
                    [cfg_db.cluster_id],
                    |row| row.get(0),
                )
                .unwrap_or(0);

            let ase_cluster_exists: i32 = conn
                .query_row(
                    "SELECT COUNT(*) FROM ase_clusters WHERE id = ?1",
                    [cfg_db.cluster_id],
                    |row| row.get(0),
                )
                .unwrap_or(0);

            if asa_cluster_exists == 0 && ase_cluster_exists == 0 {
                return Err(format!(
                    "Cluster ID {} not found. Please create a cluster first.",
                    cfg_db.cluster_id
                ));
            }

            let is_ase = ase_cluster_exists > 0 && asa_cluster_exists == 0;
            let table_name = if is_ase {
                "ase_discord_bridge_config"
            } else {
                "discord_bridge_config"
            };

            ensure_discord_bridge_table_schema(&conn, is_ase).map_err(|e| e.to_string())?;

            let existing_row: Option<(String, String, String, String)> = conn
                .query_row(
                    &format!(
                        "SELECT COALESCE(server_list_channel_id,''), COALESCE(server_list_message_id,''), \
                                COALESCE(player_list_channel_id,''), COALESCE(player_list_message_id,'') \
                         FROM {} WHERE cluster_id = ?1",
                        table_name
                    ),
                    [cfg_db.cluster_id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
                )
                .ok();

            let mut final_cfg = cfg_db;
            if let Some((ext_sl_ch, ext_sl_msg, ext_pl_ch, ext_pl_msg)) = &existing_row {
                final_cfg.server_list_message_id =
                    crate::services::discord::bridge_core::resolve_preserved_message_id(
                        &final_cfg.server_list_channel_id,
                        ext_sl_ch,
                        &final_cfg.server_list_message_id,
                        ext_sl_msg,
                        false,
                    );
                final_cfg.player_list_message_id =
                    crate::services::discord::bridge_core::resolve_preserved_message_id(
                        &final_cfg.player_list_channel_id,
                        ext_pl_ch,
                        &final_cfg.player_list_message_id,
                        ext_pl_msg,
                        false,
                    );
            }

            let admin_roles_json =
                serde_json::to_string(&final_cfg.admin_role_ids).unwrap_or_else(|_| "[]".to_string());
            let mod_roles_json =
                serde_json::to_string(&final_cfg.moderator_role_ids).unwrap_or_else(|_| "[]".to_string());

            if existing_row.is_some() {
                conn.execute(
                    &format!("UPDATE {} SET 
                        enabled = ?1, bot_token = ?2, guild_id = ?3, channel_id = ?4,
                        game_to_discord = ?5, discord_to_game = ?6,
                        server_list_enabled = ?7, server_list_channel_id = ?8, server_list_message_id = ?9,
                        player_list_enabled = ?10, player_list_channel_id = ?11, player_list_message_id = ?12,
                        show_tribe_names = ?13, show_playtime = ?14, admin_channel_id = ?15,
                        admin_role_ids = ?16, moderator_role_ids = ?17,
                        notifications_channel_id = ?18, notify_player_join_leave = ?19, notify_server_crashes = ?20,
                        notify_server_recovery = ?21, notify_scheduled_restarts = ?22, notify_backup_completion = ?23,
                        notify_performance_alerts = ?24, notify_mod_watchdog = ?25, notify_anti_cheat = ?26,
                        status_update_interval = ?27,
                        updated_at = CURRENT_TIMESTAMP
                    WHERE cluster_id = ?28", table_name),
                    rusqlite::params![
                        final_cfg.enabled,
                        final_cfg.bot_token,
                        final_cfg.guild_id,
                        final_cfg.channel_id,
                        final_cfg.game_to_discord,
                        final_cfg.discord_to_game,
                        final_cfg.server_list_enabled,
                        final_cfg.server_list_channel_id,
                        final_cfg.server_list_message_id,
                        final_cfg.player_list_enabled,
                        final_cfg.player_list_channel_id,
                        final_cfg.player_list_message_id,
                        final_cfg.show_tribe_names,
                        final_cfg.show_playtime,
                        final_cfg.admin_channel_id,
                        admin_roles_json,
                        mod_roles_json,
                        final_cfg.notifications_channel_id,
                        final_cfg.notify_player_join_leave,
                        final_cfg.notify_server_crashes,
                        final_cfg.notify_server_recovery,
                        final_cfg.notify_scheduled_restarts,
                        final_cfg.notify_backup_completion,
                        final_cfg.notify_performance_alerts,
                        final_cfg.notify_mod_watchdog,
                        final_cfg.notify_anti_cheat,
                        final_cfg.status_update_interval,
                        final_cfg.cluster_id
                    ],
                )
                .map_err(|e| e.to_string())?;
            } else {
                conn.execute(
                    &format!("INSERT INTO {} (
                        cluster_id, enabled, bot_token, guild_id, channel_id,
                        game_to_discord, discord_to_game,
                        server_list_enabled, server_list_channel_id, server_list_message_id,
                        player_list_enabled, player_list_channel_id, player_list_message_id,
                        show_tribe_names, show_playtime, admin_channel_id,
                        admin_role_ids, moderator_role_ids,
                        notifications_channel_id, notify_player_join_leave, notify_server_crashes,
                        notify_server_recovery, notify_scheduled_restarts, notify_backup_completion,
                        notify_performance_alerts, notify_mod_watchdog, notify_anti_cheat, status_update_interval
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28)", table_name),
                    rusqlite::params![
                        final_cfg.cluster_id,
                        final_cfg.enabled,
                        final_cfg.bot_token,
                        final_cfg.guild_id,
                        final_cfg.channel_id,
                        final_cfg.game_to_discord,
                        final_cfg.discord_to_game,
                        final_cfg.server_list_enabled,
                        final_cfg.server_list_channel_id,
                        final_cfg.server_list_message_id,
                        final_cfg.player_list_enabled,
                        final_cfg.player_list_channel_id,
                        final_cfg.player_list_message_id,
                        final_cfg.show_tribe_names,
                        final_cfg.show_playtime,
                        final_cfg.admin_channel_id,
                        admin_roles_json,
                        mod_roles_json,
                        final_cfg.notifications_channel_id,
                        final_cfg.notify_player_join_leave,
                        final_cfg.notify_server_crashes,
                        final_cfg.notify_server_recovery,
                        final_cfg.notify_scheduled_restarts,
                        final_cfg.notify_backup_completion,
                        final_cfg.notify_performance_alerts,
                        final_cfg.notify_mod_watchdog,
                        final_cfg.notify_anti_cheat,
                        final_cfg.status_update_interval
                    ],
                )
                .map_err(|e| e.to_string())?;
            }
            Ok(final_cfg)
        },
    )
    .await??;

    // 2. Update In-Memory Service Config (does not mark running or spawn duplicate gateway)
    state.discord_bridge.configure(saved_config.clone()).await;

    // 3. Restart Service atomically if enabled (cancels previous generation immediately, no flaky sleep)
    if saved_config.enabled {
        state.discord_bridge.clone().restart();
    } else {
        state.discord_bridge.stop();
    }

    Ok(())
}

/// Get Discord Bridge configuration
#[tauri::command]
pub async fn get_discord_bridge_config(
    state: State<'_, AppState>,
    cluster_id: i64,
) -> Result<Option<DiscordBridgeConfig>, String> {
    // 1. Try Memory First
    if let Some(cfg) = state.discord_bridge.get_config().await {
        if cfg.cluster_id == cluster_id {
            let mut cfg = normalize_asa_config(cfg);
            if cfg.bot_token.is_empty() {
                cfg.enabled = false;
            }
            return Ok(Some(cfg));
        }
    }

    // 2. Fallback to DB off the Tokio worker thread (check discord_bridge_config then ase_discord_bridge_config)
    let ah_db = state.app_handle.clone();
    let result = crate::services::discord::bridge_core::run_db_blocking(
        "ASA",
        "get_discord_bridge_config",
        move || -> Result<Option<DiscordBridgeConfig>, String> {
            let st = ah_db
                .try_state::<AppState>()
                .ok_or_else(|| "Application state unavailable".to_string())?;
            let db = st.db.lock().map_err(|e| e.to_string())?;
            let conn = db.get_connection().map_err(|e| e.to_string())?;

            ensure_discord_bridge_table_schema(&conn, false).map_err(|e| e.to_string())?;
            ensure_discord_bridge_table_schema(&conn, true).map_err(|e| e.to_string())?;

            let parse_row = |row: &rusqlite::Row| -> rusqlite::Result<DiscordBridgeConfig> {
                let admin_roles_json: Option<String> = row.get(16)?;
                let mod_roles_json: Option<String> = row.get(17)?;

                let admin_role_ids = admin_roles_json
                    .and_then(|s| serde_json::from_str(&s).ok())
                    .unwrap_or_default();

                let moderator_role_ids = mod_roles_json
                    .and_then(|s| serde_json::from_str(&s).ok())
                    .unwrap_or_default();

                let interval: u64 = row.get::<_, Option<i64>>(27)?.unwrap_or(60) as u64;
                let bot_token: String = row.get::<_, Option<String>>(2)?.unwrap_or_default();
                let raw_enabled = row.get::<_, i32>(1)? != 0;

                Ok(normalize_asa_config(DiscordBridgeConfig {
                    cluster_id: row.get(0)?,
                    enabled: raw_enabled && !bot_token.trim().is_empty(),
                    bot_token,
                    guild_id: row.get::<_, Option<String>>(3)?.unwrap_or_default(),
                    channel_id: row.get::<_, Option<String>>(4)?.unwrap_or_default(),
                    game_to_discord: row.get::<_, i32>(5)? != 0,
                    discord_to_game: row.get::<_, i32>(6)? != 0,
                    server_list_enabled: row.get::<_, i32>(7)? != 0,
                    server_list_channel_id: row.get::<_, Option<String>>(8)?.unwrap_or_default(),
                    server_list_message_id: row.get::<_, Option<String>>(9)?.unwrap_or_default(),
                    player_list_enabled: row.get::<_, i32>(10)? != 0,
                    player_list_channel_id: row.get::<_, Option<String>>(11)?.unwrap_or_default(),
                    player_list_message_id: row.get::<_, Option<String>>(12)?.unwrap_or_default(),
                    show_tribe_names: row.get::<_, i32>(13)? != 0,
                    show_playtime: row.get::<_, i32>(14)? != 0,
                    admin_channel_id: row.get::<_, Option<String>>(15)?.unwrap_or_default(),
                    admin_role_ids,
                    moderator_role_ids,
                    notifications_channel_id: row.get::<_, Option<String>>(18)?.unwrap_or_default(),
                    notify_player_join_leave: row.get::<_, i32>(19)? != 0,
                    notify_server_crashes: row.get::<_, i32>(20)? != 0,
                    notify_server_recovery: row.get::<_, i32>(21)? != 0,
                    notify_scheduled_restarts: row.get::<_, i32>(22)? != 0,
                    notify_backup_completion: row.get::<_, i32>(23)? != 0,
                    notify_performance_alerts: row.get::<_, i32>(24)? != 0,
                    notify_mod_watchdog: row.get::<_, i32>(25)? != 0,
                    notify_anti_cheat: row.get::<_, i32>(26)? != 0,
                    status_update_interval: if interval == 0 { 60 } else { interval },
                }))
            };

            if let Ok(cfg) = conn.query_row(
                "SELECT cluster_id, enabled, bot_token, guild_id, channel_id,
                        game_to_discord, discord_to_game,
                        server_list_enabled, server_list_channel_id, server_list_message_id,
                        player_list_enabled, player_list_channel_id, player_list_message_id,
                        show_tribe_names, show_playtime, admin_channel_id,
                        admin_role_ids, moderator_role_ids,
                        notifications_channel_id, notify_player_join_leave, notify_server_crashes,
                        notify_server_recovery, notify_scheduled_restarts, notify_backup_completion,
                        notify_performance_alerts, notify_mod_watchdog, notify_anti_cheat, status_update_interval
                 FROM discord_bridge_config WHERE cluster_id = ?1",
                [cluster_id],
                &parse_row,
            ) {
                Ok(Some(cfg))
            } else {
                conn.query_row(
                    "SELECT cluster_id, enabled, bot_token, guild_id, channel_id,
                            game_to_discord, discord_to_game,
                            server_list_enabled, server_list_channel_id, server_list_message_id,
                            player_list_enabled, player_list_channel_id, player_list_message_id,
                            show_tribe_names, show_playtime, admin_channel_id,
                            admin_role_ids, moderator_role_ids,
                            notifications_channel_id, notify_player_join_leave, notify_server_crashes,
                            notify_server_recovery, notify_scheduled_restarts, notify_backup_completion,
                            notify_performance_alerts, notify_mod_watchdog, notify_anti_cheat, status_update_interval
                     FROM ase_discord_bridge_config WHERE cluster_id = ?1",
                    [cluster_id],
                    &parse_row,
                )
                .map(Some)
                .or_else(|e| match e {
                    rusqlite::Error::QueryReturnedNoRows => Ok(None),
                    other => Err(other.to_string()),
                })
            }
        },
    )
    .await?;

    match result {
        Ok(Some(config)) => {
            // Populate memory cache
            state.discord_bridge.configure(config.clone()).await;
            Ok(Some(config))
        }
        Ok(None) => Ok(None),
        Err(e) => Err(e),
    }
}

/// Start the Discord Bridge manually
#[tauri::command]
pub async fn start_discord_bridge(state: State<'_, AppState>) -> Result<(), String> {
    let active_cfg = match state.discord_bridge.get_config().await {
        Some(cfg) => Some(cfg),
        None => {
            let bridge = state.discord_bridge.clone();
            crate::services::discord::bridge_core::run_db_blocking("ASA", "start_load_config", move || {
                bridge.load_config_from_db()
            })
            .await
            .ok()
            .flatten()
        }
    };

    let Some(cfg) = active_cfg else {
        state.discord_bridge.stop();
        return Err("Bot Token is required to start Discord Bridge".to_string());
    };
    if cfg.bot_token.trim().is_empty() {
        state.discord_bridge.stop();
        return Err("Bot Token is required to start Discord Bridge".to_string());
    }
    if !cfg.enabled {
        let mut enabled_cfg = cfg;
        enabled_cfg.enabled = true;
        state.discord_bridge.configure(enabled_cfg).await;
    }

    if !state.discord_bridge.is_running() {
        state.discord_bridge.clone().start();
    }
    Ok(())
}

/// Stop the Discord Bridge manually
#[tauri::command]
pub async fn stop_discord_bridge(state: State<'_, AppState>) -> Result<(), String> {
    state.discord_bridge.stop();
    Ok(())
}

/// Test connection with current config
/// Test connection with current config or provided credentials
#[tauri::command]
pub async fn test_discord_bridge_connection(
    state: State<'_, AppState>,
    bot_token: String,
    channel_id: String,
) -> Result<String, String> {
    state
        .discord_bridge
        .test_connection_with_credentials(&bot_token, &channel_id)
        .await
}

/// Generate the correct bot invite URL with proper permissions
#[tauri::command]
pub async fn generate_bot_invite_url(bot_token: String) -> Result<String, String> {
    if bot_token.is_empty() {
        return Err("Bot token is required".to_string());
    }

    // Fetch bot's application ID via /users/@me with bounded timeout
    let client = crate::services::discord::bridge_core::build_discord_http_client();
    let response = client
        .get("https://discord.com/api/v10/users/@me")
        .header("Authorization", format!("Bot {}", bot_token))
        .send()
        .await
        .map_err(|e| format!("Connection failed: {}", e))?;

    if !response.status().is_success() {
        return Err(
            "Invalid bot token. Check your token in Discord Developer Portal → Bot → Reset Token."
                .to_string(),
        );
    }

    let bot_info: serde_json::Value = response
        .json()
        .await
        .map_err(|e| format!("Failed to parse bot info: {}", e))?;

    let bot_id = bot_info["id"].as_str().unwrap_or("");
    if bot_id.is_empty() {
        return Err("Could not determine bot application ID.".to_string());
    }

    // Permissions: Administrator (8) or Comprehensive Server Management (395137263680)
    // Scope: bot + applications.commands for Slash Command support
    let invite_url = format!(
        "https://discord.com/api/oauth2/authorize?client_id={}&permissions=8&scope=bot%20applications.commands",
        bot_id
    );

    Ok(invite_url)
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct DiscordPlayerLink {
    pub discord_user_id: String,
    pub steam_id: String,
    pub player_name: Option<String>,
    pub cluster_id: i64,
    pub linked_at: String,
    pub verified: bool,
}

/// Get all linked Discord player accounts
#[tauri::command]
pub async fn get_discord_player_links(
    state: State<'_, AppState>,
    cluster_id: Option<i64>,
) -> Result<Vec<DiscordPlayerLink>, String> {
    let ah = state.app_handle.clone();
    crate::services::discord::bridge_core::run_db_blocking("ASA", "get_discord_player_links", move || {
        let st = ah
            .try_state::<AppState>()
            .ok_or_else(|| "Application state unavailable".to_string())?;
        let db = st.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;

        let map_row = |row: &rusqlite::Row| {
            Ok(DiscordPlayerLink {
                discord_user_id: row.get(0)?,
                steam_id: row.get(1)?,
                player_name: row.get(2)?,
                cluster_id: row.get(3)?,
                linked_at: row.get(4)?,
                verified: row.get::<_, i32>(5)? != 0,
            })
        };

        let links: Vec<DiscordPlayerLink> = match cluster_id {
            Some(cid) => {
                let mut stmt = conn
                    .prepare(
                        "SELECT discord_user_id, steam_id, player_name, cluster_id, linked_at, verified \
                         FROM discord_player_links WHERE cluster_id = ?1 ORDER BY linked_at DESC",
                    )
                    .map_err(|e| e.to_string())?;
                let collected = stmt
                    .query_map([cid], map_row)
                    .map_err(|e| e.to_string())?
                    .filter_map(|r| r.ok())
                    .collect();
                collected
            }
            None => {
                let mut stmt = conn
                    .prepare(
                        "SELECT discord_user_id, steam_id, player_name, cluster_id, linked_at, verified \
                         FROM discord_player_links ORDER BY linked_at DESC",
                    )
                    .map_err(|e| e.to_string())?;
                let collected = stmt
                    .query_map([], map_row)
                    .map_err(|e| e.to_string())?
                    .filter_map(|r| r.ok())
                    .collect();
                collected
            }
        };

        Ok(links)
    })
    .await?
}

/// Unlink a Discord player account
#[tauri::command]
pub async fn unlink_discord_player(
    state: State<'_, AppState>,
    discord_user_id: String,
) -> Result<(), String> {
    let ah = state.app_handle.clone();
    crate::services::discord::bridge_core::run_db_blocking("ASA", "unlink_discord_player", move || {
        let st = ah
            .try_state::<AppState>()
            .ok_or_else(|| "Application state unavailable".to_string())?;
        let db = st.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;

        conn.execute(
            "DELETE FROM discord_player_links WHERE discord_user_id = ?1",
            rusqlite::params![discord_user_id],
        )
        .map_err(|e| e.to_string())?;

        Ok(())
    })
    .await?
}

/// Send a Discord webhook status update with live server data from the backend.
/// Reads all servers from DB, fetches live player counts, and sends a rich embed.
#[tauri::command]
pub async fn send_discord_status_update(
    state: State<'_, AppState>,
    app_handle: tauri::AppHandle,
) -> Result<(), String> {
    // 1. Read all servers from DB off-thread (including max_players)
    let ah_db = app_handle.clone();
    let servers = crate::services::discord::bridge_core::run_db_blocking(
        "ASA",
        "status_update_servers",
        move || -> Result<Vec<(i64, String, bool, String, i32)>, String> {
            let st = ah_db
                .try_state::<AppState>()
                .ok_or_else(|| "Application state unavailable".to_string())?;
            let db = st.db.lock().map_err(|e| e.to_string())?;
            let conn = db.get_connection().map_err(|e| e.to_string())?;

            let mut stmt = conn
                .prepare("SELECT id, name, status, map_name, max_players FROM servers")
                .map_err(|e| e.to_string())?;

            let mut servers = Vec::new();
            let mut rows = stmt.query([]).map_err(|e| e.to_string())?;

            while let Some(row) = rows.next().map_err(|e| e.to_string())? {
                let id: i64 = row.get(0).unwrap_or(0);
                let name: String = row.get(1).unwrap_or_default();
                let status_str: String = row.get(2).unwrap_or_else(|_| "stopped".to_string());
                let map_name: String = row.get(3).unwrap_or_else(|_| "Unknown".to_string());
                let max_players: i32 = row.get(4).unwrap_or(70);

                let is_online = status_str == "running" || status_str == "online";

                servers.push((id, name, is_online, map_name, max_players));
            }
            Ok(servers)
        },
    )
    .await??;

    // 2. Get live player counts from PlayerIntelligenceService
    let player_counts = state.player_intelligence.get_player_counts().await;

    // 3. Count online servers and collect details with player counts
    let total_count = servers.len();
    let online_servers: Vec<(String, String, i32, i32)> = servers
        .iter()
        .filter(|(_, _, is_online, _, _)| *is_online)
        .map(|(id, name, _, map, max)| {
            let current_players = player_counts.get(id).copied().unwrap_or(0);
            (name.clone(), map.clone(), current_players, *max)
        })
        .collect();
    let online_count = online_servers.len();

    log::info!(
        "[Discord] Sending status update: {} / {} servers online, players: {:?}",
        online_count,
        total_count,
        online_servers
            .iter()
            .map(|(n, _, p, m)| format!("{}:{}/{}", n, p, m))
            .collect::<Vec<_>>()
    );

    // 4. Build and send the embed
    let embed = DiscordEmbed::status_update(online_count, total_count, online_servers);
    send_discord_webhook(&app_handle, "statusUpdate", embed).await;

    Ok(())
}

/// Get Discord rate limit configuration for a cluster
#[tauri::command]
pub async fn get_discord_rate_limit_config(
    state: State<'_, AppState>,
    cluster_id: i64,
) -> Result<Option<(i32, i32)>, String> {
    let ah = state.app_handle.clone();
    crate::services::discord::bridge_core::run_db_blocking("ASA", "get_discord_rate_limit_config", move || {
        let st = ah
            .try_state::<AppState>()
            .ok_or_else(|| "Application state unavailable".to_string())?;
        let db = st.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;

        let result = conn.query_row(
            "SELECT max_messages_per_window, window_seconds FROM discord_rate_limits WHERE cluster_id = ?1",
            [cluster_id],
            |row| {
                let max_msgs: i32 = row.get(0)?;
                let window: i32 = row.get(1)?;
                Ok((max_msgs, window))
            },
        );

        match result {
            Ok(config) => Ok(Some(config)),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    })
    .await?
}

/// Set Discord rate limit configuration for a cluster
#[tauri::command]
pub async fn set_discord_rate_limit_config(
    state: State<'_, AppState>,
    cluster_id: i64,
    max_messages_per_window: i32,
    window_seconds: i32,
) -> Result<(), String> {
    if max_messages_per_window < 1 {
        return Err("max_messages_per_window must be at least 1".to_string());
    }
    if window_seconds < 1 {
        return Err("window_seconds must be at least 1".to_string());
    }

    let ah = state.app_handle.clone();
    crate::services::discord::bridge_core::run_db_blocking("ASA", "set_discord_rate_limit_config", move || {
        let st = ah
            .try_state::<AppState>()
            .ok_or_else(|| "Application state unavailable".to_string())?;
        let db = st.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;

        let exists: i32 = conn
            .query_row(
                "SELECT COUNT(*) FROM discord_rate_limits WHERE cluster_id = ?1",
                [cluster_id],
                |row| row.get(0),
            )
            .unwrap_or(0);

        if exists > 0 {
            conn.execute(
                "UPDATE discord_rate_limits SET max_messages_per_window = ?1, window_seconds = ?2, updated_at = CURRENT_TIMESTAMP WHERE cluster_id = ?3",
                rusqlite::params![max_messages_per_window, window_seconds, cluster_id],
            )
        } else {
            conn.execute(
                "INSERT INTO discord_rate_limits (cluster_id, max_messages_per_window, window_seconds) VALUES (?1, ?2, ?3)",
                rusqlite::params![cluster_id, max_messages_per_window, window_seconds],
            )
        }
        .map_err(|e| e.to_string())?;
        Ok::<(), String>(())
    })
    .await??;

    // If the bridge is running for this cluster, reload rate limit config off-thread
    if let Some(cfg) = state.discord_bridge.get_config().await {
        if cfg.cluster_id == cluster_id {
            log::info!("[Discord] Reloading rate limit config for cluster {}", cluster_id);
            let bridge = state.discord_bridge.clone();
            if let Ok(Some((max_msgs, window_secs))) =
                crate::services::discord::bridge_core::run_db_blocking(
                    "ASA",
                    "reload_rate_limit_config",
                    move || bridge.load_rate_limit_config(cluster_id),
                )
                .await
            {
                let mut limiter = state.discord_bridge.rate_limiter.lock().await;
                limiter.update_config(max_msgs, window_secs);
            }
        }
    }

    Ok(())
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscordAuditLogEntry {
    pub id: i64,
    pub discord_user_id: String,
    pub discord_username: String,
    pub guild_id: String,
    pub server_id: Option<i64>,
    pub action_type: String,
    pub details: Option<String>,
    pub result: String,
    pub error_message: Option<String>,
    pub created_at: String,
}

/// Get audit logs for Discord bot operations
#[tauri::command]
pub async fn get_discord_audit_logs(
    state: State<'_, AppState>,
    limit: Option<i64>,
) -> Result<Vec<DiscordAuditLogEntry>, String> {
    let ah = state.app_handle.clone();
    let max_rows = limit.unwrap_or(100).clamp(1, 500);
    crate::services::discord::bridge_core::run_db_blocking("ASA", "get_discord_audit_logs", move || {
        let st = ah
            .try_state::<AppState>()
            .ok_or_else(|| "Application state unavailable".to_string())?;
        let db = st.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;

        let mut stmt = conn.prepare(
            "SELECT id, discord_user_id, discord_username, guild_id, server_id, action_type, details, result, error_message, created_at 
             FROM discord_audit_logs 
             ORDER BY id DESC LIMIT ?1"
        ).map_err(|e| e.to_string())?;

        let entries = stmt.query_map([max_rows], |row| {
            Ok(DiscordAuditLogEntry {
                id: row.get(0)?,
                discord_user_id: row.get(1)?,
                discord_username: row.get(2)?,
                guild_id: row.get(3)?,
                server_id: row.get(4)?,
                action_type: row.get(5)?,
                details: row.get(6)?,
                result: row.get(7)?,
                error_message: row.get(8)?,
                created_at: row.get(9)?,
            })
        }).map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();

        Ok(entries)
    })
    .await?
}

/// Clear all audit logs for Discord operations
#[tauri::command]
pub async fn clear_discord_audit_logs(
    state: State<'_, AppState>,
) -> Result<(), String> {
    let ah = state.app_handle.clone();
    crate::services::discord::bridge_core::run_db_blocking("ASA", "clear_discord_audit_logs", move || {
        let st = ah
            .try_state::<AppState>()
            .ok_or_else(|| "Application state unavailable".to_string())?;
        let db = st.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM discord_audit_logs", []).map_err(|e| e.to_string())?;
        Ok(())
    })
    .await?
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscordDiagnosticsInfo {
    pub is_running: bool,
    pub gateway_connected: bool,
    pub commands_processed: u64,
    pub uptime_seconds: u64,
    pub guild_id: String,
    pub status_channel_id: String,
    pub player_channel_id: String,
    pub cross_chat_channel_id: String,
    pub alerts_channel_id: String,
    pub admin_channel_id: String,
    pub pending_actions_count: i64,
    pub linked_players_count: i64,
    #[serde(default)]
    pub lifecycle_state: String,
    #[serde(default)]
    pub config_available: bool,
    #[serde(default)]
    pub last_command: Option<String>,
    #[serde(default)]
    pub last_successful_dashboard_refresh: Option<String>,
    #[serde(default)]
    pub last_gateway_event: Option<String>,
    #[serde(default)]
    pub last_error_category: Option<String>,
    #[serde(default)]
    pub active_worker_count: u64,
    #[serde(default)]
    pub reconnect_count: u64,
}

/// Get detailed diagnostics for the Discord bridge.
/// Reads the lightweight non-blocking health snapshot so diagnostics NEVER wait behind
/// the bridge configuration mutex or any network operation. Credentials are never included.
#[tauri::command]
pub async fn get_discord_diagnostics(
    app_handle: tauri::AppHandle,
    _state: State<'_, AppState>,
    cluster_id: i64,
) -> Result<DiscordDiagnosticsInfo, String> {
    let snap = _state.discord_bridge.get_health_info();

    let (db_pending_actions, linked_players_count) =
        crate::services::discord::bridge_core::run_db_blocking("ASA", "diagnostics_counts", move || {
            use tauri::Manager;
            let Some(st) = app_handle.try_state::<AppState>() else {
                return (0i64, 0i64);
            };
            let Ok(db) = st.db.lock() else {
                return (0i64, 0i64);
            };
            let Ok(conn) = db.get_connection() else {
                return (0i64, 0i64);
            };
            let pending: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM discord_pending_actions WHERE status = 'pending'",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let linked: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM discord_player_links WHERE cluster_id = ?1",
                    [cluster_id],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            (pending, linked)
        })
        .await
        .unwrap_or((0, 0));

    Ok(DiscordDiagnosticsInfo {
        is_running: snap.is_running,
        gateway_connected: snap.gateway_connected,
        commands_processed: snap.commands_processed,
        uptime_seconds: snap.uptime_seconds,
        guild_id: snap.guild_id,
        status_channel_id: snap.status_channel_id,
        player_channel_id: snap.player_channel_id,
        cross_chat_channel_id: snap.cross_chat_channel_id,
        alerts_channel_id: snap.alerts_channel_id,
        admin_channel_id: snap.admin_channel_id,
        pending_actions_count: db_pending_actions + snap.pending_command_count as i64,
        linked_players_count,
        lifecycle_state: snap.lifecycle_state.as_str().to_string(),
        config_available: snap.config_available,
        last_command: snap.last_command,
        last_successful_dashboard_refresh: snap.last_successful_dashboard_refresh,
        last_gateway_event: snap.last_gateway_event,
        last_error_category: snap.last_error_category,
        active_worker_count: snap.active_worker_count,
        reconnect_count: snap.reconnect_count,
    })
}

/// Trigger automated channel setup via desktop UI (ASA or ASE)
#[tauri::command]
pub async fn trigger_discord_setup(
    app_handle: tauri::AppHandle,
    state: State<'_, AppState>,
    cluster_id: i64,
    guild_id: String,
    is_ase: Option<bool>,
) -> Result<serde_json::Value, String> {
    let resolved_ase = is_ase.unwrap_or(false);
    let table_name = if resolved_ase {
        "ase_discord_bridge_config"
    } else {
        "discord_bridge_config"
    };

    let ah_tok = app_handle.clone();
    let bot_token = crate::services::discord::bridge_core::run_db_blocking(
        if resolved_ase { "ASE" } else { "ASA" },
        "trigger_setup_token_lookup",
        move || -> Result<String, String> {
            let st = ah_tok
                .try_state::<AppState>()
                .ok_or_else(|| "Application state unavailable".to_string())?;
            let db = st.db.lock().map_err(|e| e.to_string())?;
            let conn = db.get_connection().map_err(|e| e.to_string())?;
            conn.query_row(
                &format!("SELECT bot_token FROM {} WHERE cluster_id = ?1", table_name),
                [cluster_id],
                |row| row.get::<_, String>(0),
            )
            .map_err(|_| {
                "No bot token configured for this cluster. Please set bot token first.".to_string()
            })
        },
    )
    .await??;

    if bot_token.is_empty() {
        return Err("Bot token is empty. Please set bot token first.".to_string());
    }

    if guild_id.is_empty() {
        return Err("Guild ID is required for setup.".to_string());
    }

    let result = crate::services::discord::setup::SetupOrchestrator::execute_from_desktop_for_game(
        &app_handle,
        &bot_token,
        &guild_id,
        cluster_id,
        resolved_ase,
    )
    .await
    .map_err(|e| format!("Setup failed: {}", e))?;

    if resolved_ase {
        if let Ok(Some(cfg)) =
            crate::ase::commands::discord::get_ase_discord_bridge_config(state.clone(), cluster_id).await
        {
            state.ase_discord_bridge.configure(cfg).await;
        }
    } else if let Ok(Some(cfg)) = get_discord_bridge_config(state.clone(), cluster_id).await {
        state.discord_bridge.configure(cfg).await;
    }

    Ok(result)
}

/// Force immediate refresh of Discord live status dashboard
#[tauri::command]
pub async fn refresh_discord_dashboard(
    app_handle: tauri::AppHandle,
    state: State<'_, AppState>,
    _cluster_id: Option<i64>,
    is_ase: Option<bool>,
) -> Result<(), String> {
    if is_ase == Some(true) {
        crate::ase::commands::discord::send_ase_discord_status_update(state, app_handle).await
    } else {
        state.discord_bridge.trigger_dashboard_refresh().await
    }
}

/// Measure real HTTPS round-trip latency (ms) to the Discord gateway endpoint
#[tauri::command]
pub async fn measure_discord_gateway_ping() -> Result<u64, String> {
    let client = crate::services::discord::bridge_core::build_discord_http_client();

    let start = std::time::Instant::now();
    let resp = client
        .get("https://discord.com/api/v10/gateway")
        .send()
        .await
        .map_err(|e| format!("Discord API unreachable: {}", e))?;
    let elapsed_ms = start.elapsed().as_millis() as u64;

    if !resp.status().is_success() {
        return Err(format!("Discord gateway returned HTTP {}", resp.status()));
    }

    Ok(elapsed_ms.max(1))
}

/// Send an admin broadcast message from Discord Hub to BOTH Discord channel and running cluster servers via RCON
#[tauri::command]
pub async fn send_discord_hub_message(
    state: State<'_, AppState>,
    rcon_state: State<'_, crate::commands::rcon::RconState>,
    cluster_id: i64,
    is_ase: Option<bool>,
    message: String,
) -> Result<String, String> {
    let trimmed = message.trim();
    if trimmed.is_empty() {
        return Err("Message cannot be empty".to_string());
    }

    let resolved_ase = is_ase.unwrap_or(false);
    let table_name = if resolved_ase {
        "ase_discord_bridge_config"
    } else {
        "discord_bridge_config"
    };

    let ah_db = state.app_handle.clone();
    let (bot_token_opt, channel_id_opt, running_server_ids): (Option<String>, Option<String>, Vec<i64>) =
        crate::services::discord::bridge_core::run_db_blocking(
            if resolved_ase { "ASE" } else { "ASA" },
            "send_hub_message_lookup",
            move || -> Result<(Option<String>, Option<String>, Vec<i64>), String> {
                let st = ah_db
                    .try_state::<AppState>()
                    .ok_or_else(|| "Application state unavailable".to_string())?;
                let db = st.db.lock().map_err(|e| e.to_string())?;
                let conn = db.get_connection().map_err(|e| e.to_string())?;

                let bridge_pair = conn
                    .query_row(
                        &format!("SELECT bot_token, channel_id FROM {} WHERE cluster_id = ?1", table_name),
                        [cluster_id],
                        |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
                    )
                    .ok();

                let sql = if resolved_ase {
                    "SELECT id FROM ase_servers
                     WHERE (cluster_id = ?1 OR CAST(cluster_id AS INTEGER) = ?1
                            OR id IN (SELECT server_id FROM ase_cluster_servers WHERE cluster_id = ?1))
                       AND status IN ('running', 'online')"
                } else {
                    "SELECT id FROM servers
                     WHERE (cluster_id = ?1 OR id IN (SELECT server_id FROM cluster_servers WHERE cluster_id = ?1))
                       AND status IN ('running', 'online')"
                };
                let mut ids = Vec::new();
                if let Ok(mut stmt) = conn.prepare(sql) {
                    if let Ok(rows) = stmt.query_map([cluster_id], |r| r.get::<_, i64>(0)) {
                        ids = rows.filter_map(|r| r.ok()).collect();
                    }
                }

                match bridge_pair {
                    Some((tok, ch)) => Ok((Some(tok), Some(ch), ids)),
                    None => Ok((None, None, ids)),
                }
            },
        )
        .await??;

    let mut delivered_discord = false;
    let mut discord_err: Option<String> = None;

    if let (Some(token), Some(channel_id)) = (bot_token_opt, channel_id_opt) {
        if !token.trim().is_empty() && !channel_id.trim().is_empty() {
            let client = crate::services::discord::bridge_core::build_discord_http_client();
            let url = format!("https://discord.com/api/v10/channels/{}/messages", channel_id.trim());
            let payload = serde_json::json!({
                "content": format!("**[Admin Broadcast]** {}", trimmed)
            });
            match client
                .post(&url)
                .header("Authorization", format!("Bot {}", token.trim()))
                .header("Content-Type", "application/json")
                .json(&payload)
                .send()
                .await
            {
                Ok(resp) if resp.status().is_success() => {
                    delivered_discord = true;
                }
                Ok(resp) => {
                    let st = resp.status();
                    let body = resp.text().await.unwrap_or_default();
                    discord_err = Some(format!("Discord HTTP {}: {}", st, body));
                }
                Err(e) => {
                    discord_err = Some(format!("Discord error: {}", e));
                }
            }
        }
    }

    let delivered_counter = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let safe_msg = trimmed.replace('"', "'");
    let rcon_cmd = format!("ServerChat \"[Admin] {}\"", safe_msg);
    let ah_rcon = state.app_handle.clone();
    let rcon_base = rcon_state.0.clone();

    let delivered_counter_fanout = std::sync::Arc::clone(&delivered_counter);

    crate::services::discord::bridge_core::run_bounded_fanout(
        running_server_ids,
        crate::services::discord::bridge_core::MAX_RELAY_BROADCAST_CONCURRENCY,
        move |srv_id| {
            let cmd = rcon_cmd.clone();
            let ah = ah_rcon.clone();
            let rcon = rcon_base.clone();
            let counter = delivered_counter_fanout.clone();
            async move {
                let res = if resolved_ase {
                    if let Some(st) = ah.try_state::<AppState>() {
                        crate::ase::commands::rcon::send_ase_rcon_internal(srv_id, &cmd, &st)
                            .await
                            .map(|_| ())
                    } else {
                        Err("AppState unavailable".to_string())
                    }
                } else {
                    rcon.send_command(srv_id, &cmd).await.map(|_| ())
                };
                if res.is_ok() {
                    counter.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                }
            }
        },
    )
    .await;
    let delivered_servers = delivered_counter.load(std::sync::atomic::Ordering::Relaxed);

    if !delivered_discord && delivered_servers == 0 {
        return Err(discord_err.unwrap_or_else(|| {
            "No connected Discord channel or running game servers available to receive this broadcast".to_string()
        }));
    }

    Ok(format!(
        "Delivered (Discord: {}, Game servers: {})",
        if delivered_discord { "sent" } else { "skipped" },
        delivered_servers
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    #[test]
    fn test_ensure_discord_bridge_table_schema_migrates_legacy_ase_table() {
        let conn = Connection::open_in_memory().expect("open in-memory db");
        conn.execute_batch(
            "CREATE TABLE ase_clusters (id INTEGER PRIMARY KEY, name TEXT);
             INSERT INTO ase_clusters (id, name) VALUES (1, 'ASE Cluster');
             CREATE TABLE ase_discord_bridge_config (
                 cluster_id INTEGER PRIMARY KEY,
                 enabled INTEGER DEFAULT 0,
                 bot_token TEXT,
                 guild_id TEXT,
                 channel_id TEXT,
                 game_to_discord INTEGER DEFAULT 1,
                 discord_to_game INTEGER DEFAULT 1
             );",
        )
        .expect("seed legacy ase schema");

        ensure_discord_bridge_table_schema(&conn, true).expect("migrate legacy ase table");

        let mut stmt = conn
            .prepare("PRAGMA table_info(ase_discord_bridge_config)")
            .expect("pragma");
        let cols: Vec<String> = stmt
            .query_map([], |row| row.get::<_, String>(1))
            .expect("query cols")
            .filter_map(|r| r.ok())
            .collect();

        for expected in [
            "admin_channel_id",
            "admin_role_ids",
            "moderator_role_ids",
            "notifications_channel_id",
            "notify_player_join_leave",
            "notify_server_crashes",
            "notify_server_recovery",
            "notify_scheduled_restarts",
            "notify_backup_completion",
            "notify_performance_alerts",
            "notify_mod_watchdog",
            "notify_anti_cheat",
            "status_update_interval",
        ] {
            assert!(
                cols.iter().any(|c| c == expected),
                "expected column '{expected}' in migrated ase_discord_bridge_config"
            );
        }

        conn.execute(
            "INSERT INTO ase_discord_bridge_config (
                cluster_id, enabled, bot_token, guild_id, channel_id,
                admin_channel_id, admin_role_ids, moderator_role_ids, status_update_interval
            ) VALUES (1, 1, 'tok', '123', '456', '789', '[\"1\"]', '[\"2\"]', 90)",
            [],
        )
        .expect("insert into migrated ase table");
    }

    #[test]
    fn test_ensure_discord_bridge_table_schema_creates_fresh_tables_idempotently() {
        let conn = Connection::open_in_memory().expect("open in-memory db");
        conn.execute_batch(
            "CREATE TABLE clusters (id INTEGER PRIMARY KEY);
             CREATE TABLE ase_clusters (id INTEGER PRIMARY KEY);",
        )
        .expect("create clusters stubs");

        ensure_discord_bridge_table_schema(&conn, false).expect("create asa table");
        ensure_discord_bridge_table_schema(&conn, false).expect("idempotent asa call");
        ensure_discord_bridge_table_schema(&conn, true).expect("create ase table");
        ensure_discord_bridge_table_schema(&conn, true).expect("idempotent ase call");
    }

    #[test]
    fn test_clean_role_ids_trims_and_filters_empty() {
        assert_eq!(
            clean_role_ids(vec![
                " 111 ".to_string(),
                "".to_string(),
                "   ".to_string(),
                "222".to_string(),
            ]),
            vec!["111".to_string(), "222".to_string()]
        );
    }
}
