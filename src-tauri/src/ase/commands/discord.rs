use crate::AppState;
use tauri::State;
use serde_json::json;
use crate::models::ServerStatus;
use crate::services::ase_discord_bridge::AseDiscordBridgeConfig;
use crate::services::discord::{DiscordEmbed, send_discord_webhook};

#[tauri::command]
pub async fn save_ase_discord_config(
    webhook_url: String,
    alerts_config: String,
    state: State<'_, AppState>
) -> Result<(), String> {
    let ah = state.app_handle.clone();
    crate::services::discord::bridge_core::run_db_blocking("ASE", "save_ase_discord_config", move || {
        let st = tauri::Manager::try_state::<AppState>(&ah)
            .ok_or_else(|| "Application state unavailable".to_string())?;
        let db = st.db.lock().map_err(|e| e.to_string())?;
        db.set_setting("ase_discord_webhook_url", &webhook_url).map_err(|e| e.to_string())?;
        db.set_setting("ase_discord_alerts_config", &alerts_config).map_err(|e| e.to_string())?;
        Ok(())
    })
    .await?
}

#[tauri::command]
pub async fn get_ase_discord_config(
    state: State<'_, AppState>
) -> Result<(String, String), String> {
    let ah = state.app_handle.clone();
    crate::services::discord::bridge_core::run_db_blocking("ASE", "get_ase_discord_config", move || {
        let st = tauri::Manager::try_state::<AppState>(&ah)
            .ok_or_else(|| "Application state unavailable".to_string())?;
        let db = st.db.lock().map_err(|e| e.to_string())?;
        let webhook_url = db.get_setting("ase_discord_webhook_url")
            .ok()
            .flatten()
            .unwrap_or_default();
        let alerts_config = db.get_setting("ase_discord_alerts_config")
            .ok()
            .flatten()
            .unwrap_or_default();
        Ok((webhook_url, alerts_config))
    })
    .await?
}

#[tauri::command]
pub async fn test_ase_discord_webhook(
    webhook_url: String,
    server_id: i64,
    state: State<'_, AppState>
) -> Result<(), String> {
    if webhook_url.trim().is_empty() {
        return Err("Webhook URL is empty".to_string());
    }

    let ah = state.app_handle.clone();
    let server_name = crate::services::discord::bridge_core::run_db_blocking("ASE", "test_ase_webhook_server_name", move || {
        let Some(st) = tauri::Manager::try_state::<AppState>(&ah) else {
            return format!("Server #{}", server_id);
        };
        let Ok(db) = st.db.lock() else {
            return format!("Server #{}", server_id);
        };
        let Ok(conn) = db.get_connection() else {
            return format!("Server #{}", server_id);
        };
        conn.query_row(
            "SELECT name FROM ase_servers WHERE id = ?1",
            [server_id],
            |row| row.get::<_, String>(0)
        ).unwrap_or_else(|_| format!("Server #{}", server_id))
    })
    .await
    .unwrap_or_else(|_| format!("Server #{}", server_id));

    let payload = json!({
        "embeds": [{
            "title": "🔔 ASE Server Manager - Test Connection",
            "description": format!("This is a test notification from the ASE Server Manager for **{}**! Webhook integration is successfully configured and active.", server_name),
            "color": 0xF59E0B, // Amber
            "footer": {
                "text": "ASE Server Manager 2.0"
            },
            "timestamp": chrono::Utc::now().to_rfc3339()
        }]
    });

    let client = crate::services::discord::bridge_core::build_discord_http_client();
    match client.post(&webhook_url).json(&payload).send().await {
        Ok(resp) => {
            if resp.status().is_success() {
                Ok(())
            } else {
                let status = resp.status();
                let body = resp.text().await.unwrap_or_default();
                Err(format!("HTTP {} - {}", status, body))
            }
        }
        Err(e) => Err(format!("Network error: {}", e)),
    }
}




fn normalize_ase_config(mut config: AseDiscordBridgeConfig) -> AseDiscordBridgeConfig {
    config.bot_token = config.bot_token.trim().to_string();
    config.guild_id = config.guild_id.trim().to_string();
    config.channel_id = config.channel_id.trim().to_string();
    config.server_list_channel_id = config.server_list_channel_id.trim().to_string();
    config.server_list_message_id = config.server_list_message_id.trim().to_string();
    config.player_list_channel_id = config.player_list_channel_id.trim().to_string();
    config.player_list_message_id = config.player_list_message_id.trim().to_string();
    config.admin_channel_id = config.admin_channel_id.trim().to_string();
    config.notifications_channel_id = config.notifications_channel_id.trim().to_string();
    config.admin_role_ids = crate::commands::discord::clean_role_ids(config.admin_role_ids);
    config.moderator_role_ids = crate::commands::discord::clean_role_ids(config.moderator_role_ids);
    if config.status_update_interval == 0 {
        config.status_update_interval = 60;
    }
    config
}

#[tauri::command]
pub async fn save_ase_discord_bridge_config(
    state: State<'_, AppState>,
    config: AseDiscordBridgeConfig,
) -> Result<(), String> {
    let config = normalize_ase_config(config);

    if config.enabled && config.bot_token.is_empty() {
        state.ase_discord_bridge.stop();
        return Err("Bot Token is required to enable Discord Bridge".to_string());
    }

    // 1. Save to Database off the Tokio worker thread, preserving live dashboard message IDs
    // when a stale UI snapshot saves the same unchanged channel.
    let ah_db = state.app_handle.clone();
    let cfg_db = config.clone();
    let saved_config = crate::services::discord::bridge_core::run_db_blocking(
        "ASE",
        "save_ase_discord_bridge_config",
        move || -> Result<AseDiscordBridgeConfig, String> {
            let st = tauri::Manager::try_state::<AppState>(&ah_db)
                .ok_or_else(|| "Application state unavailable".to_string())?;
            let cx_db = st.db.lock().map_err(|e| e.to_string())?;
            let conn = cx_db.get_connection().map_err(|e| e.to_string())?;

            let cluster_exists: i32 = conn
                .query_row(
                    "SELECT COUNT(*) FROM ase_clusters WHERE id = ?1",
                    [cfg_db.cluster_id],
                    |row| row.get(0),
                )
                .unwrap_or(0);

            if cluster_exists == 0 {
                return Err(format!(
                    "Cluster ID {} not found. Please create a cluster first.",
                    cfg_db.cluster_id
                ));
            }

            crate::commands::discord::ensure_discord_bridge_table_schema(&conn, true)
                .map_err(|e| e.to_string())?;

            let existing_row: Option<(String, String, String, String)> = conn
                .query_row(
                    "SELECT COALESCE(server_list_channel_id,''), COALESCE(server_list_message_id,''), \
                            COALESCE(player_list_channel_id,''), COALESCE(player_list_message_id,'') \
                     FROM ase_discord_bridge_config WHERE cluster_id = ?1",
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

            let admin_roles_json = serde_json::to_string(&final_cfg.admin_role_ids).unwrap_or_else(|_| "[]".to_string());
            let mod_roles_json = serde_json::to_string(&final_cfg.moderator_role_ids).unwrap_or_else(|_| "[]".to_string());

            if existing_row.is_some() {
                conn.execute(
                    "UPDATE ase_discord_bridge_config SET 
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
                    WHERE cluster_id = ?28",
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
                    "INSERT INTO ase_discord_bridge_config (
                        cluster_id, enabled, bot_token, guild_id, channel_id,
                        game_to_discord, discord_to_game,
                        server_list_enabled, server_list_channel_id, server_list_message_id,
                        player_list_enabled, player_list_channel_id, player_list_message_id,
                        show_tribe_names, show_playtime, admin_channel_id,
                        admin_role_ids, moderator_role_ids,
                        notifications_channel_id, notify_player_join_leave, notify_server_crashes,
                        notify_server_recovery, notify_scheduled_restarts, notify_backup_completion,
                        notify_performance_alerts, notify_mod_watchdog, notify_anti_cheat, status_update_interval
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28)",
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
    state.ase_discord_bridge.configure(saved_config.clone()).await;

    // 3. Restart Service atomically if enabled (cancels previous generation immediately, no flaky sleep)
    if saved_config.enabled {
        state.ase_discord_bridge.clone().restart();
    } else {
        state.ase_discord_bridge.stop();
    }

    Ok(())
}

/// Get Discord Bridge configuration
#[tauri::command]
pub async fn get_ase_discord_bridge_config(
    state: State<'_, AppState>,
    cluster_id: i64,
) -> Result<Option<AseDiscordBridgeConfig>, String> {
    // 1. Try Memory First
    if let Some(cfg) = state.ase_discord_bridge.get_config().await {
        if cfg.cluster_id == cluster_id {
            let mut cfg = normalize_ase_config(cfg);
            if cfg.bot_token.is_empty() {
                cfg.enabled = false;
            }
            return Ok(Some(cfg));
        }
    }

    // 2. Fallback to DB off the Tokio worker thread
    let ah_db = state.app_handle.clone();
    let result = crate::services::discord::bridge_core::run_db_blocking(
        "ASE",
        "get_ase_discord_bridge_config",
        move || -> Result<Option<AseDiscordBridgeConfig>, String> {
            let st = tauri::Manager::try_state::<AppState>(&ah_db)
                .ok_or_else(|| "Application state unavailable".to_string())?;
            let db = st.db.lock().map_err(|e| e.to_string())?;
            let conn = db.get_connection().map_err(|e| e.to_string())?;

            crate::commands::discord::ensure_discord_bridge_table_schema(&conn, true)
                .map_err(|e| e.to_string())?;

            let res = conn.query_row(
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
                |row| {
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

                    Ok(normalize_ase_config(AseDiscordBridgeConfig {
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
                },
            );

            match res {
                Ok(config) => Ok(Some(config)),
                Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
                Err(e) => Err(e.to_string()),
            }
        },
    )
    .await?;

    match result {
        Ok(Some(config)) => {
            // Populate memory cache
            state.ase_discord_bridge.configure(config.clone()).await;
            Ok(Some(config))
        }
        Ok(None) => Ok(None),
        Err(e) => Err(e),
    }
}

/// Start the Discord Bridge manually
#[tauri::command]
pub async fn start_ase_discord_bridge(state: State<'_, AppState>) -> Result<(), String> {
    let active_cfg = match state.ase_discord_bridge.get_config().await {
        Some(cfg) => Some(cfg),
        None => {
            let bridge = state.ase_discord_bridge.clone();
            crate::services::discord::bridge_core::run_db_blocking("ASE", "start_load_config", move || {
                bridge.load_config_from_db()
            })
            .await
            .ok()
            .flatten()
        }
    };

    let Some(cfg) = active_cfg else {
        state.ase_discord_bridge.stop();
        return Err("Bot Token is required to start Discord Bridge".to_string());
    };
    if cfg.bot_token.trim().is_empty() {
        state.ase_discord_bridge.stop();
        return Err("Bot Token is required to start Discord Bridge".to_string());
    }
    if !cfg.enabled {
        let mut enabled_cfg = cfg;
        enabled_cfg.enabled = true;
        state.ase_discord_bridge.configure(enabled_cfg).await;
    }

    if !state.ase_discord_bridge.is_running() {
        state.ase_discord_bridge.clone().start();
    }
    Ok(())
}

/// Stop the Discord Bridge manually
#[tauri::command]
pub async fn stop_ase_discord_bridge(state: State<'_, AppState>) -> Result<(), String> {
    state.ase_discord_bridge.stop();
    Ok(())
}

/// Test connection with current config
/// Test connection with current config or provided credentials
#[tauri::command]
pub async fn test_ase_discord_bridge_connection(
    state: State<'_, AppState>,
    bot_token: String,
    channel_id: String,
) -> Result<String, String> {
    state
        .ase_discord_bridge
        .test_connection_with_credentials(&bot_token, &channel_id)
        .await
}

/// Generate the correct bot invite URL with proper permissions.
/// Accepts either `client_id` directly or `bot_token` (to resolve the application ID via Discord API).
#[tauri::command]
pub async fn generate_ase_bot_invite_url(
    bot_token: Option<String>,
    client_id: Option<String>,
) -> Result<String, String> {
    let resolved_id = if let Some(cid) = client_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if !cid.chars().all(|c| c.is_ascii_digit()) {
            return Err("Discord Client ID must be a numeric snowflake ID".to_string());
        }
        cid.to_string()
    } else {
        let token = bot_token
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "Discord Client ID or Bot Token is required".to_string())?;

        let client = crate::services::discord::bridge_core::build_discord_http_client();
        let response = client
            .get("https://discord.com/api/v10/users/@me")
            .header("Authorization", format!("Bot {}", token))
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
        bot_id.to_string()
    };

    // Permissions: View Channels (1024) + Send Messages (2048) + Manage Messages (8192) + Read Message History (65536) = 76800
    Ok(format!(
        "https://discord.com/api/oauth2/authorize?client_id={}&permissions=76800&scope=bot",
        resolved_id
    ))
}

/// Send a Discord webhook status update with live server data from the backend.
/// Reads all servers from DB, fetches live player counts, and sends a rich embed.
#[tauri::command]
pub async fn send_ase_discord_status_update(
    state: State<'_, AppState>,
    app_handle: tauri::AppHandle,
) -> Result<(), String> {
    // 1. Read all servers from DB off-thread (including max_players)
    let ah_db = app_handle.clone();
    let servers = crate::services::discord::bridge_core::run_db_blocking(
        "ASE",
        "ase_status_update_servers",
        move || -> Result<Vec<(i64, String, ServerStatus, String, i32)>, String> {
            let st = tauri::Manager::try_state::<AppState>(&ah_db)
                .ok_or_else(|| "Application state unavailable".to_string())?;
            let db = st.db.lock().map_err(|e| e.to_string())?;
            let conn = db.get_connection().map_err(|e| e.to_string())?;

            let mut stmt = conn
                .prepare("SELECT id, name, status, map_name, max_players FROM ase_servers")
                .map_err(|e| e.to_string())?;

            let mut servers = Vec::new();
            let mut rows = stmt.query([]).map_err(|e| e.to_string())?;

            while let Some(row) = rows.next().map_err(|e| e.to_string())? {
                let id: i64 = row.get(0).unwrap_or(0);
                let name: String = row.get(1).unwrap_or_default();
                let status_str: String = row.get(2).unwrap_or_else(|_| "stopped".to_string());
                let map_name: String = row.get(3).unwrap_or_else(|_| "Unknown".to_string());
                let max_players: i32 = row.get(4).unwrap_or(70);

                let status = match status_str.as_str() {
                    "running" => ServerStatus::Running,
                    "online" => ServerStatus::Online,
                    "starting" => ServerStatus::Starting,
                    "stopped" => ServerStatus::Stopped,
                    "crashed" => ServerStatus::Crashed,
                    "updating" => ServerStatus::Updating,
                    "restarting" => ServerStatus::Restarting,
                    _ => ServerStatus::Stopped,
                };

                servers.push((id, name, status, map_name, max_players));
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
        .filter(|(_, _, status, _, _)| {
            matches!(status, ServerStatus::Running | ServerStatus::Online)
        })
        .map(|(id, name, _, map, max): &(i64, String, ServerStatus, String, i32)| {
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
pub async fn get_ase_discord_rate_limit_config(
    state: State<'_, AppState>,
    cluster_id: i64,
) -> Result<Option<(i32, i32)>, String> {
    let ah = state.app_handle.clone();
    crate::services::discord::bridge_core::run_db_blocking("ASE", "get_ase_discord_rate_limit_config", move || {
        let st = tauri::Manager::try_state::<AppState>(&ah)
            .ok_or_else(|| "Application state unavailable".to_string())?;
        let db = st.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;

        let result = conn.query_row(
            "SELECT max_messages_per_window, window_seconds FROM ase_discord_rate_limits WHERE cluster_id = ?1",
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
pub async fn set_ase_discord_rate_limit_config(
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
    crate::services::discord::bridge_core::run_db_blocking("ASE", "set_ase_discord_rate_limit_config", move || {
        let st = tauri::Manager::try_state::<AppState>(&ah)
            .ok_or_else(|| "Application state unavailable".to_string())?;
        let db = st.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;

        let exists: i32 = conn
            .query_row(
                "SELECT COUNT(*) FROM ase_discord_rate_limits WHERE cluster_id = ?1",
                [cluster_id],
                |row| row.get(0),
            )
            .unwrap_or(0);

        if exists > 0 {
            conn.execute(
                "UPDATE ase_discord_rate_limits SET max_messages_per_window = ?1, window_seconds = ?2, updated_at = CURRENT_TIMESTAMP WHERE cluster_id = ?3",
                rusqlite::params![max_messages_per_window, window_seconds, cluster_id],
            )
        } else {
            conn.execute(
                "INSERT INTO ase_discord_rate_limits (cluster_id, max_messages_per_window, window_seconds) VALUES (?1, ?2, ?3)",
                rusqlite::params![cluster_id, max_messages_per_window, window_seconds],
            )
        }
        .map_err(|e| e.to_string())?;
        Ok::<(), String>(())
    })
    .await??;

    // If the bridge is running for this cluster, reload rate limit config off-thread
    if let Some(cfg) = state.ase_discord_bridge.get_config().await {
        if cfg.cluster_id == cluster_id {
            log::info!("[Discord] Reloading rate limit config for cluster {}", cluster_id);
            let bridge = state.ase_discord_bridge.clone();
            if let Ok(Some((max_msgs, window_secs))) =
                crate::services::discord::bridge_core::run_db_blocking(
                    "ASE",
                    "reload_ase_rate_limit_config",
                    move || bridge.load_rate_limit_config(cluster_id),
                )
                .await
            {
                let mut limiter = state.ase_discord_bridge.rate_limiter.lock().await;
                limiter.update_config(max_msgs, window_secs);
            }
        }
    }

    Ok(())
}


