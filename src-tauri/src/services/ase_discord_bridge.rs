// Discord Bridge Service for Cross-Server Chat
// Enables two-way chat sync between ARK servers and Discord
// EXPERIMENTAL FEATURE

#![allow(dead_code)]

use crate::services::discord::bridge_core::{
    self, build_discord_http_client, classify_http_status, compute_backoff_delay,
    is_fatal_gateway_error, lock_with_diag, publish_config_snapshot, redact_secrets,
    run_bounded_fanout, run_db_blocking, send_game_message_to_discord,
    should_relay_discord_message, snapshot_test_credentials, wait_or_cancelled, BridgeConfigView,
    BridgeHealthSnapshot, BridgeHealthState, BridgeLifecycle, BridgeLifecycleState,
    CommandExecutor, ConfigMetadata, DashboardRefreshCoordinator, EchoTracker,
    SystemMetricsCache, DEFAULT_DISCORD_API_BASE, GATEWAY_SHUTDOWN_TIMEOUT,
    MAX_RECENT_COMMAND_LOGS, MAX_RELAY_BROADCAST_CONCURRENCY,
};
use reqwest::Client;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{watch, Mutex};

use serenity::all::{
    CreateEmbed, CreateEmbedFooter, CreateMessage, EditInteractionResponse,
};

fn default_true() -> bool {
    true
}

fn discord_embed_to_serenity(e: crate::services::discord::DiscordEmbed) -> CreateEmbed {
    let mut embed = CreateEmbed::new()
        .title(e.title)
        .description(e.description)
        .color(e.color);

    if let Some(footer) = e.footer {
        embed = embed.footer(CreateEmbedFooter::new(footer));
    }

    if let Some(ts) = e.timestamp {
        if let Ok(timestamp) = serenity::model::Timestamp::parse(&ts) {
            embed = embed.timestamp(timestamp);
        }
    }

    for field in e.fields {
        embed = embed.field(field.name, field.value, field.inline);
    }

    embed
}

/// Discord bridge configuration
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AseDiscordBridgeConfig {
    pub cluster_id: i64,
    pub enabled: bool,
    pub bot_token: String,
    pub guild_id: String,
    pub channel_id: String,
    pub admin_channel_id: String,
    pub game_to_discord: bool,
    pub discord_to_game: bool,
    pub server_list_enabled: bool,
    pub server_list_channel_id: String,
    pub server_list_message_id: String,
    pub player_list_enabled: bool,
    pub player_list_channel_id: String,
    pub player_list_message_id: String,
    pub show_tribe_names: bool,
    pub show_playtime: bool,
    #[serde(default)]
    pub admin_role_ids: Vec<String>,
    #[serde(default)]
    pub moderator_role_ids: Vec<String>,

    // Phase 1: Real-time notification fields
    #[serde(default)]
    pub notifications_channel_id: String,
    #[serde(default = "default_true")]
    pub notify_player_join_leave: bool,
    #[serde(default = "default_true")]
    pub notify_server_crashes: bool,
    #[serde(default = "default_true")]
    pub notify_server_recovery: bool,
    #[serde(default = "default_true")]
    pub notify_scheduled_restarts: bool,
    #[serde(default = "default_true")]
    pub notify_backup_completion: bool,
    #[serde(default = "default_true")]
    pub notify_performance_alerts: bool,
    #[serde(default = "default_true")]
    pub notify_mod_watchdog: bool,
    #[serde(default = "default_true")]
    pub notify_anti_cheat: bool,
    #[serde(default = "default_interval")]
    pub status_update_interval: u64,
}

fn default_interval() -> u64 {
    60
}

/// Tracks a command executed via Discord for the activity feed
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DiscordCommandLog {
    pub command: String,
    pub user: String,
    pub result: String,
    pub timestamp: String,
}

/// Status snapshot exposed to the frontend
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DiscordBridgeStatus {
    pub is_running: bool,
    pub gateway_connected: bool,
    pub uptime_seconds: u64,
    pub commands_processed: u64,
    pub last_command: Option<String>,
    pub last_command_user: Option<String>,
    pub last_command_time: Option<String>,
    pub recent_commands: Vec<DiscordCommandLog>,
    #[serde(default)]
    pub lifecycle_state: BridgeLifecycleState,
    #[serde(default)]
    pub config_available: bool,
    #[serde(default)]
    pub last_successful_dashboard_refresh: Option<String>,
    #[serde(default)]
    pub last_gateway_event: Option<String>,
    #[serde(default)]
    pub last_error_category: Option<String>,
    #[serde(default)]
    pub pending_command_count: u64,
    #[serde(default)]
    pub active_worker_count: u64,
    #[serde(default)]
    pub reconnect_count: u64,
    #[serde(default)]
    pub server_list_last_result: Option<String>,
    #[serde(default)]
    pub server_list_last_updated: Option<String>,
    #[serde(default)]
    pub player_list_last_result: Option<String>,
    #[serde(default)]
    pub player_list_last_updated: Option<String>,
}

impl BridgeConfigView for AseDiscordBridgeConfig {
    fn cluster_id(&self) -> i64 {
        self.cluster_id
    }
    fn enabled(&self) -> bool {
        self.enabled
    }
    fn bot_token(&self) -> &str {
        &self.bot_token
    }
    fn channel_id(&self) -> &str {
        &self.channel_id
    }
    fn game_to_discord(&self) -> bool {
        self.game_to_discord
    }
    fn discord_to_game(&self) -> bool {
        self.discord_to_game
    }
    fn to_metadata(&self) -> ConfigMetadata {
        ConfigMetadata {
            cluster_id: self.cluster_id,
            enabled: self.enabled,
            guild_id: self.guild_id.clone(),
            status_channel_id: self.server_list_channel_id.clone(),
            player_channel_id: self.player_list_channel_id.clone(),
            cross_chat_channel_id: self.channel_id.clone(),
            alerts_channel_id: self.notifications_channel_id.clone(),
            admin_channel_id: self.admin_channel_id.clone(),
        }
    }
}

impl Default for AseDiscordBridgeConfig {
    fn default() -> Self {
        Self {
            cluster_id: 0,
            enabled: false,
            bot_token: String::new(),
            guild_id: String::new(),
            channel_id: String::new(),
            admin_channel_id: String::new(),
            game_to_discord: true,
            discord_to_game: true,
            server_list_enabled: false,
            server_list_channel_id: String::new(),
            server_list_message_id: String::new(),
            player_list_enabled: false,
            player_list_channel_id: String::new(),
            player_list_message_id: String::new(),
            show_tribe_names: true,
            show_playtime: true,
            admin_role_ids: Vec::new(),
            moderator_role_ids: Vec::new(),
            notifications_channel_id: String::new(),
            notify_player_join_leave: true,
            notify_server_crashes: true,
            notify_server_recovery: true,
            notify_scheduled_restarts: true,
            notify_backup_completion: true,
            notify_performance_alerts: true,
            notify_mod_watchdog: true,
            notify_anti_cheat: true,
            status_update_interval: 60,
        }
    }
}

/// Rate limiter for messages (configurable)
pub struct RateLimiter {
    messages: HashMap<String, Vec<Instant>>,
    max_messages: usize,
    window_seconds: u64,
}

impl RateLimiter {
    fn new(max_messages: usize, window_seconds: u64) -> Self {
        Self {
            messages: HashMap::new(),
            max_messages,
            window_seconds,
        }
    }

    /// Update rate limit parameters
    pub fn update_config(&mut self, max_messages: usize, window_seconds: u64) {
        self.max_messages = max_messages;
        self.window_seconds = window_seconds;
        // Clear the message history when config changes
        self.messages.clear();
    }

    fn is_allowed(&mut self, user_id: &str) -> bool {
        let now = Instant::now();
        let window = self.window_seconds;
        if self.messages.len() > 256 {
            self.messages.retain(|_, ts| {
                ts.retain(|t| now.duration_since(*t).as_secs() < window);
                !ts.is_empty()
            });
        }
        let timestamps = self.messages.entry(user_id.to_string()).or_default();

        // Remove old entries
        timestamps.retain(|t| now.duration_since(*t).as_secs() < window);

        if timestamps.len() < self.max_messages {
            timestamps.push(now);
            true
        } else {
            false
        }
    }
}

use crate::services::player_intelligence::PlayerIntelligenceService;
use crate::AppState;
use serenity::all::{
    Client as SerenityClient, Context, EventHandler as SerenityEventHandler, GatewayIntents,
    Message, Ready, ShardManager, Interaction, Command, CreateCommand, CreateCommandOption,
    CommandOptionType, CreateInteractionResponse, CreateInteractionResponseMessage,
};
use tauri::{AppHandle, Manager, Emitter};

/// Server info for cluster display
struct ClusterServerInfo {
    id: i64,
    name: String,
    status: String,
    max_players: i32,
    last_started: Option<String>,
}

/// Gateway Handler with AppHandle access
struct GatewayHandler {
    app_handle: AppHandle,
    config: Arc<Mutex<Option<AseDiscordBridgeConfig>>>,
    commands_processed: Arc<AtomicU64>,
    command_log: Arc<Mutex<Vec<DiscordCommandLog>>>,
    health: BridgeHealthState,
    lifecycle: BridgeLifecycle,
    command_executor: CommandExecutor,
    my_gen: u64,
}

/// Permission level required for a command
#[derive(PartialEq, Eq, PartialOrd, Ord)]
enum PermLevel {
    Moderator,
    Admin,
}

/// Build a branded embed with consistent footer/timestamp
fn build_embed(title: &str, description: &str, color: u32) -> CreateEmbed {
    CreateEmbed::new()
        .title(title)
        .description(description)
        .color(color)
        .footer(CreateEmbedFooter::new("ASA Server Manager 2.0"))
        .timestamp(serenity::model::Timestamp::now())
}

/// Build an error embed
fn error_embed(msg: &str) -> CreateEmbed {
    build_embed("❌ Error", msg, 0xEF4444)
}

impl GatewayHandler {
    /// Check if the message author has the required permission level.
    /// Copies role/guild configuration in a short scope and releases the mutex before any HTTP call.
    async fn check_permission(&self, ctx: &Context, msg: &Message, level: PermLevel) -> bool {
        let (admin_role_ids, moderator_role_ids, guild_id_str) = {
            let cfg = lock_with_diag(&self.config, "ASE", "config").await;
            let Some(c) = cfg.as_ref() else {
                return false;
            };
            (
                c.admin_role_ids.clone(),
                c.moderator_role_ids.clone(),
                c.guild_id.clone(),
            )
        };

        // If no roles configured, deny (fail closed) so anyone in the channel
        // cannot control servers
        if admin_role_ids.is_empty() && moderator_role_ids.is_empty() {
            log::warn!(
                "ASE Discord command from '{}' denied: no admin/moderator roles configured. Configure Discord bot roles in settings to enable commands.",
                msg.author.name
            );
            return false;
        }

        // Get member roles without holding config lock
        let role_strs: Vec<String> = match msg.member.as_ref() {
            Some(m) => m.roles.iter().map(|r| r.to_string()).collect(),
            None => {
                if let Ok(guild_id) = guild_id_str.parse::<u64>() {
                    match tokio::time::timeout(
                        bridge_core::DISCORD_HTTP_TIMEOUT,
                        ctx.http
                            .get_member(serenity::model::id::GuildId::new(guild_id), msg.author.id),
                    )
                    .await
                    {
                        Ok(Ok(m)) => m.roles.iter().map(|r| r.to_string()).collect(),
                        Ok(Err(_)) | Err(_) => return false,
                    }
                } else {
                    return false;
                }
            }
        };

        Self::roles_match(&role_strs, &admin_role_ids, &moderator_role_ids, level)
    }

    fn roles_match(
        user_roles: &[String],
        admin_role_ids: &[String],
        moderator_role_ids: &[String],
        level: PermLevel,
    ) -> bool {
        // Admin roles always have full access
        if user_roles.iter().any(|r| admin_role_ids.contains(r)) {
            return true;
        }
        // Moderator roles only for Moderator-level commands
        if level == PermLevel::Moderator
            && user_roles.iter().any(|r| moderator_role_ids.contains(r))
        {
            return true;
        }
        false
    }

    /// Log a command execution for the activity feed
    async fn log_command(&self, user: &str, command: &str, result: &str) {
        self.commands_processed.fetch_add(1, Ordering::Relaxed);
        let timestamp = chrono::Utc::now().to_rfc3339();
        let entry = DiscordCommandLog {
            command: command.to_string(),
            user: user.to_string(),
            result: result.to_string(),
            timestamp: timestamp.clone(),
        };
        self.health.record_command(command, user, &timestamp);
        {
            let mut log = lock_with_diag(&self.command_log, "ASE", "command_log").await;
            log.push(entry.clone());
            if log.len() > MAX_RECENT_COMMAND_LOGS {
                log.remove(0);
            }
        }

        // Emit event to frontend outside mutex
        let _ = self.app_handle.emit("discord-command-executed", entry);
    }
}

#[serenity::async_trait]
impl SerenityEventHandler for GatewayHandler {
    async fn ready(&self, ctx: Context, ready: Ready) {
        if !self.lifecycle.is_generation_current(self.my_gen) {
            log::info!("ℹ️ Ignoring stale ASE Discord ready event (gen {})", self.my_gen);
            return;
        }
        self.lifecycle
            .set_gateway_state_if_current(self.my_gen, BridgeLifecycleState::Connected);
        self.health.record_gateway_event();
        self.health.clear_error();
        log::info!("🟢 ASE Discord bot '{}' is now ONLINE (gen {})", ready.user.name, self.my_gen);

        let commands = vec![
            CreateCommand::new("status").description("Get the status of all servers"),
            CreateCommand::new("start")
                .description("Start a server")
                .add_option(
                    CreateCommandOption::new(CommandOptionType::Integer, "server_id", "The ID of the server to start")
                        .required(true)
                ),
            CreateCommand::new("stop")
                .description("Stop a server")
                .add_option(
                    CreateCommandOption::new(CommandOptionType::Integer, "server_id", "The ID of the server to stop")
                        .required(true)
                ),
            CreateCommand::new("restart")
                .description("Restart a server")
                .add_option(
                    CreateCommandOption::new(CommandOptionType::Integer, "server_id", "The ID of the server to restart")
                        .required(true)
                ),
            CreateCommand::new("update")
                .description("Update a server")
                .add_option(
                    CreateCommandOption::new(CommandOptionType::Integer, "server_id", "The ID of the server to update")
                        .required(true)
                ),
            CreateCommand::new("players").description("List all online players across servers"),
            CreateCommand::new("kick")
                .description("Kick a player from a server")
                .add_option(
                    CreateCommandOption::new(CommandOptionType::Integer, "server_id", "The server ID where the player is")
                        .required(true)
                )
                .add_option(
                    CreateCommandOption::new(CommandOptionType::String, "steam_id", "The Steam/EOS ID of the player")
                        .required(true)
                ),
            CreateCommand::new("ban")
                .description("Ban a player from a server")
                .add_option(
                    CreateCommandOption::new(CommandOptionType::Integer, "server_id", "The server ID where the player is")
                        .required(true)
                )
                .add_option(
                    CreateCommandOption::new(CommandOptionType::String, "steam_id", "The Steam/EOS ID of the player")
                        .required(true)
                ),
        ];

        let guild_id_str = {
            let cfg = self.config.lock().await;
            cfg.as_ref().map(|c| c.guild_id.clone())
        };

        if let Some(gid_str) = guild_id_str {
            if let Ok(gid) = gid_str.parse::<u64>() {
                let guild_id = serenity::model::id::GuildId::new(gid);
                match tokio::time::timeout(
                    bridge_core::DISCORD_HTTP_TIMEOUT,
                    guild_id.set_commands(&ctx.http, commands.clone()),
                )
                .await
                {
                    Ok(Ok(_)) => log::info!("✅ Slash commands registered for guild {}", gid),
                    Ok(Err(e)) => log::error!("❌ Failed to register slash commands for guild: {}", e),
                    Err(_) => log::error!("❌ Timed out registering slash commands for guild {}", gid),
                }
            } else {
                match tokio::time::timeout(
                    bridge_core::DISCORD_HTTP_TIMEOUT,
                    Command::set_global_commands(&ctx.http, commands),
                )
                .await
                {
                    Ok(Ok(_)) => log::info!("✅ Global slash commands registered successfully"),
                    Ok(Err(e)) => log::error!("❌ Failed to register global slash commands: {}", e),
                    Err(_) => log::error!("❌ Timed out registering global slash commands"),
                }
            }
        }
    }

    async fn interaction_create(&self, ctx: Context, interaction: Interaction) {
        if !self.lifecycle.is_generation_current(self.my_gen) {
            return;
        }
        self.health.record_gateway_event();

        let interaction_id = match &interaction {
            Interaction::Command(c) => c.id.to_string(),
            Interaction::Component(c) => c.id.to_string(),
            _ => return,
        };
        if !self.command_executor.try_claim_interaction(&interaction_id) {
            log::debug!("Skipping duplicate ASE Discord interaction {}", interaction_id);
            return;
        }

        let app_handle = self.app_handle.clone();
        let config_arc = self.config.clone();
        let executor = self.command_executor.clone();
        let health = self.health.clone();
        let commands_processed = self.commands_processed.clone();
        let command_log = self.command_log.clone();
        let is_read = matches!(
            &interaction,
            Interaction::Command(c) if matches!(c.data.name.as_str(), "status" | "players")
        );
        let Some(permit) = (if is_read {
            executor.try_acquire_read()
        } else {
            executor.try_acquire_dispatch()
        }) else {
            log::warn!("[DiscordDiag] bridge=ASE event=interaction_rejected_busy id={}", interaction_id);
            let http = ctx.http.clone();
            tauri::async_runtime::spawn(async move {
                let busy_msg = CreateInteractionResponse::Message(
                    CreateInteractionResponseMessage::new()
                        .content("⏳ Bot is currently busy handling other requests. Please try again in a moment.")
                        .ephemeral(true),
                );
                let _ = tokio::time::timeout(Duration::from_secs(3), async move {
                    match interaction {
                        Interaction::Command(c) => { let _ = c.create_response(&http, busy_msg).await; }
                        Interaction::Component(c) => { let _ = c.create_response(&http, busy_msg).await; }
                        _ => {}
                    }
                })
                .await;
            });
            return;
        };

        health.inc_active();
        tauri::async_runtime::spawn(async move {
            let _permit = permit;
            match interaction {
                Interaction::Command(command) => {
                    let cmd_name = command.data.name.as_str();

                    // Defer promptly to beat Discord's 3-second deadline.
                    if let Err(e) = command.defer_ephemeral(&ctx.http).await {
                        log::error!("❌ [ASE Discord] Failed to defer response for /{}: {}", cmd_name, e);
                        health.dec_active();
                        return;
                    }

                    let server_id = command
                        .data
                        .options
                        .iter()
                        .find(|opt| opt.name == "server_id")
                        .and_then(|opt| match &opt.value {
                            serenity::all::CommandDataOptionValue::Integer(i) => Some(*i),
                            _ => None,
                        });

                    let steam_id = command
                        .data
                        .options
                        .iter()
                        .find(|opt| opt.name == "steam_id")
                        .and_then(|opt| match &opt.value {
                            serenity::all::CommandDataOptionValue::String(s) => Some(s.clone()),
                            _ => None,
                        });

                    // Snapshot admin role IDs in a short scope and drop lock before any I/O.
                    let admin_roles = {
                        let cfg = lock_with_diag(&config_arc, "ASE", "config").await;
                        cfg.as_ref()
                            .map(|c| c.admin_role_ids.clone())
                            .unwrap_or_default()
                    };
                    let is_admin = command.member.as_ref().is_some_and(|member| {
                        member
                            .roles
                            .iter()
                            .any(|r| admin_roles.contains(&r.to_string()))
                    });

                    if !is_admin && cmd_name != "status" && cmd_name != "players" {
                        let _ = command
                            .edit_response(
                                &ctx.http,
                                EditInteractionResponse::new()
                                    .content("❌ You need an Admin role to perform this action."),
                            )
                            .await;
                        health.dec_active();
                        return;
                    }

                    let content = match cmd_name {
                        "status" => {
                            let ah_db = app_handle.clone();
                            match run_db_blocking("ASE", "slash_status", move || {
                                let state = ah_db.try_state::<AppState>().ok_or("AppState not found")?;
                                get_all_servers_status_sync(&state)
                            })
                            .await
                            .and_then(|r| r)
                            {
                                Ok(servers) => {
                                    let mut desc = String::new();
                                    for s in &servers {
                                        let icon = match s.status.as_str() {
                                            "online" | "running" => "🟢",
                                            "starting" => "🟡",
                                            "stopped" => "🔴",
                                            "crashed" => "💥",
                                            _ => "⚪",
                                        };
                                        desc.push_str(&format!(
                                            "{} `#{}` **{}** — {}\n",
                                            icon, s.id, s.name, s.status
                                        ));
                                    }
                                    if desc.is_empty() {
                                        desc = "*No servers found*".to_string();
                                    }
                                    desc
                                }
                                Err(e) => format!("Error: {}", e),
                            }
                        }
                        "start" | "stop" | "restart" | "update" => {
                            if let Some(id) = server_id {
                                let cmd_owned = cmd_name.to_string();
                                let app = app_handle.clone();
                                let outcome = executor
                                    .run_mutating("ASE", cmd_name, Some(id), move |_corr| async move {
                                        let Some(state) = app.try_state::<AppState>() else {
                                            return Err("Application state unavailable".to_string());
                                        };
                                        match cmd_owned.as_str() {
                                            "start" => crate::ase::commands::server::start_ase_server(app.clone(), id, state).await.map(|_| ()),
                                            "stop" => crate::ase::commands::server::stop_ase_server(id, state).await.map(|_| ()),
                                            "restart" => crate::ase::commands::server::restart_ase_server(app.clone(), id, None, state).await.map(|_| ()),
                                            "update" => crate::ase::commands::server::update_ase_server_install(app.clone(), id, state).await.map(|_| ()),
                                            _ => Err("Unknown action".to_string()),
                                        }
                                    })
                                    .await
                                    .and_then(|r| r);
                                match outcome {
                                    Ok(()) => format!("✅ `{}` completed for server `#{}`.", cmd_name.to_uppercase(), id),
                                    Err(e) => format!("❌ `{}` failed for server `#{}`: {}", cmd_name.to_uppercase(), id, e),
                                }
                            } else {
                                "❌ Missing required option `server_id`.".to_string()
                            }
                        }
                        "players" => {
                            let ah_db = app_handle.clone();
                            match run_db_blocking("ASE", "slash_players_status", move || {
                                let state = ah_db.try_state::<AppState>().ok_or("AppState not found")?;
                                get_all_servers_status_sync(&state)
                            })
                            .await
                            .and_then(|r| r)
                            {
                                Ok(servers) => {
                                    if let Some(rcon_state) = app_handle.try_state::<crate::commands::rcon::RconState>() {
                                        let rcon_service = &rcon_state.inner().0;
                                        let mut lines = Vec::new();
                                        for s in servers {
                                            if s.status == "online" || s.status == "running" {
                                                let rcon_target = -s.id.abs();
                                                match rcon_service.get_players(rcon_target).await {
                                                    Ok(players) => {
                                                        if !players.is_empty() {
                                                            lines.push(format!("**🟢 {}** ({} online):", s.name, players.len()));
                                                            for p in players {
                                                                lines.push(format!("  • **{}** (Steam/EOS: `{}`)", p.name, p.steam_id));
                                                            }
                                                        } else {
                                                            lines.push(format!("**🟢 {}** (0 online)", s.name));
                                                        }
                                                    }
                                                    Err(_) => {
                                                        lines.push(format!("**🟢 {}** (RCON error/starting)", s.name));
                                                    }
                                                }
                                            } else {
                                                lines.push(format!("**⚪ {}** (Offline)", s.name));
                                            }
                                        }
                                        if lines.is_empty() {
                                            "👥 **Online Players:** No servers are currently running.".to_string()
                                        } else {
                                            format!("👥 **Online Players & Server Status:**\n\n{}", lines.join("\n"))
                                        }
                                    } else {
                                        "❌ RCON service unavailable.".to_string()
                                    }
                                }
                                Err(e) => format!("Error retrieving status: {}", e),
                            }
                        }
                        "kick" => {
                            if let (Some(srv_id), Some(steam_id)) = (server_id, steam_id) {
                                if let Some(rcon_state) = app_handle.try_state::<crate::commands::rcon::RconState>() {
                                    let rcon_service = &rcon_state.inner().0;
                                    match rcon_service.kick_player(-srv_id.abs(), &steam_id, Some("Kicked via Discord Command")).await {
                                        Ok(_) => format!("👢 Successfully kicked player `{}` from server `#{}`.", steam_id, srv_id),
                                        Err(e) => format!("❌ Failed to kick player: {}", e),
                                    }
                                } else {
                                    "❌ RCON service unavailable.".to_string()
                                }
                            } else {
                                "❌ Missing options `server_id` and/or `steam_id`.".to_string()
                            }
                        }
                        "ban" => {
                            if let (Some(srv_id), Some(steam_id)) = (server_id, steam_id) {
                                if let Some(rcon_state) = app_handle.try_state::<crate::commands::rcon::RconState>() {
                                    let rcon_service = &rcon_state.inner().0;
                                    match rcon_service.ban_player(-srv_id.abs(), &steam_id).await {
                                        Ok(_) => format!("🚫 Successfully banned player `{}` from server `#{}`.", steam_id, srv_id),
                                        Err(e) => format!("❌ Failed to ban player: {}", e),
                                    }
                                } else {
                                    "❌ RCON service unavailable.".to_string()
                                }
                            } else {
                                "❌ Missing options `server_id` and/or `steam_id`.".to_string()
                            }
                        }
                        _ => "Unknown command".to_string(),
                    };

                    commands_processed.fetch_add(1, Ordering::Relaxed);
                    let ts = chrono::Utc::now().to_rfc3339();
                    let entry = DiscordCommandLog {
                        command: format!("/{}", cmd_name),
                        user: command.user.name.clone(),
                        result: if content.starts_with('❌') { "ERROR".to_string() } else { "OK".to_string() },
                        timestamp: ts.clone(),
                    };
                    health.record_command(&entry.command, &entry.user, &ts);
                    {
                        let mut log = lock_with_diag(&command_log, "ASE", "command_log").await;
                        log.push(entry.clone());
                        if log.len() > MAX_RECENT_COMMAND_LOGS {
                            log.remove(0);
                        }
                    }
                    let _ = app_handle.emit("discord-command-executed", entry);

                    if let Err(why) = command
                        .edit_response(&ctx.http, EditInteractionResponse::new().content(content))
                        .await
                    {
                        log::warn!("⚠️ [ASE Discord] Failed to edit slash command response: {}", why);
                    }
                }
                Interaction::Component(component) => {
                    let custom_id = component.data.custom_id.clone();
                    log::info!("ASE Component interaction received: {}", custom_id);

                    // Snapshot role IDs and cluster_id once and drop lock before DB/HTTP work.
                    let (admin_roles, cluster_id) = {
                        let cfg = lock_with_diag(&config_arc, "ASE", "config").await;
                        match cfg.as_ref() {
                            Some(c) => (c.admin_role_ids.clone(), c.cluster_id),
                            None => (Vec::new(), 0),
                        }
                    };
                    let is_admin = component.member.as_ref().is_some_and(|member| {
                        member
                            .roles
                            .iter()
                            .any(|r| admin_roles.contains(&r.to_string()))
                    });

                    if !is_admin {
                        let data = CreateInteractionResponseMessage::new()
                            .content("❌ You need an Admin role to perform this action.")
                            .ephemeral(true);
                        let _ = component
                            .create_response(&ctx.http, CreateInteractionResponse::Message(data))
                            .await;
                        health.dec_active();
                        return;
                    }

                    if let Err(e) = component.defer_ephemeral(&ctx.http).await {
                        log::warn!("⚠️ [ASE Discord] Failed to defer component response: {}", e);
                        health.dec_active();
                        return;
                    }

                    let ah_db = app_handle.clone();
                    let server_ids: Vec<i64> = run_db_blocking("ASE", "component_cluster_servers", move || {
                        let Some(state) = ah_db.try_state::<AppState>() else {
                            return Vec::new();
                        };
                        let Ok(db) = state.db.lock() else {
                            return Vec::new();
                        };
                        let Ok(conn) = db.get_connection() else {
                            return Vec::new();
                        };
                        conn.prepare("SELECT id FROM ase_servers WHERE cluster_id = ?1")
                            .ok()
                            .and_then(|mut stmt| {
                                stmt.query_map([cluster_id], |row| row.get::<_, i64>(0))
                                    .ok()
                                    .map(|rows| rows.filter_map(Result::ok).collect())
                            })
                            .unwrap_or_default()
                    })
                    .await
                    .unwrap_or_default();

                    let response_msg = if matches!(custom_id.as_str(), "start_all" | "stop_all" | "restart_all" | "update_all") {
                        let total = server_ids.len();
                        let failures = Arc::new(AtomicU64::new(0));
                        let action = custom_id.clone();
                        run_bounded_fanout(server_ids, 2, |id| {
                            let app = app_handle.clone();
                            let action = action.clone();
                            let exec = executor.clone();
                            let failures = failures.clone();
                            async move {
                                let res = exec
                                    .run_mutating("ASE", "cluster_btn", Some(id), move |_corr| async move {
                                        let Some(state) = app.try_state::<AppState>() else {
                                            return Err("AppState unavailable".to_string());
                                        };
                                        match action.as_str() {
                                            "start_all" => crate::ase::commands::server::start_ase_server(app.clone(), id, state).await.map(|_| ()),
                                            "stop_all" => crate::ase::commands::server::stop_ase_server(id, state).await.map(|_| ()),
                                            "restart_all" => crate::ase::commands::server::restart_ase_server(app.clone(), id, None, state).await.map(|_| ()),
                                            "update_all" => crate::ase::commands::server::update_ase_server_install(app.clone(), id, state).await.map(|_| ()),
                                            _ => Ok(()),
                                        }
                                    })
                                    .await
                                    .and_then(|r| r);
                                if res.is_err() {
                                    failures.fetch_add(1, Ordering::Relaxed);
                                }
                            }
                        })
                        .await;
                        let failed = failures.load(Ordering::Relaxed);
                        if failed == 0 {
                            format!("✅ `{}` completed across {} server(s).", custom_id, total)
                        } else {
                            format!("⚠️ `{}` finished with {} failure(s) out of {} server(s).", custom_id, failed, total)
                        }
                    } else {
                        "Unknown action.".to_string()
                    };

                    if let Err(why) = component
                        .edit_response(&ctx.http, EditInteractionResponse::new().content(response_msg))
                        .await
                    {
                        log::warn!("⚠️ [ASE Discord] Failed to edit component response: {}", why);
                    }
                }
                _ => {}
            }
            health.dec_active();
        });
    }

    async fn message(&self, ctx: Context, msg: Message) {
        if !self.lifecycle.is_generation_current(self.my_gen) {
            return;
        }
        if msg.author.bot {
            return;
        }
        self.health.record_gateway_event();

        let (enabled, admin_channel_id, channel_id, cluster_id) = {
            let cfg = lock_with_diag(&self.config, "ASE", "config").await;
            let Some(c) = cfg.as_ref() else {
                return;
            };
            (
                c.enabled,
                c.admin_channel_id.clone(),
                c.channel_id.clone(),
                c.cluster_id,
            )
        };

        if !enabled {
            return;
        }

        if !admin_channel_id.is_empty() && msg.channel_id.to_string() == admin_channel_id {
            if !msg.content.starts_with('!') {
                return;
            }
        } else if !channel_id.is_empty() && msg.channel_id.to_string() == channel_id {
            let Some(state) = self.app_handle.try_state::<AppState>() else {
                return;
            };
            let service = state.ase_discord_bridge.clone();
            let msg_id_str = msg.id.to_string();

            if service
                .should_relay_from_discord_with_id(
                    &msg.author.id.to_string(),
                    Some(&msg_id_str),
                    &msg.content,
                    msg.author.bot,
                )
                .await
            {
                let formatted = AseDiscordBridgeService::format_for_game(&msg.author.name, &msg.content);
                let svc_for_db = service.clone();
                let servers = match run_db_blocking("ASE", "relay_fetch_servers", move || {
                    svc_for_db.fetch_cluster_servers(cluster_id)
                })
                .await
                .and_then(|r| r)
                {
                    Ok(s) => s,
                    Err(e) => {
                        log::error!("Failed to fetch ASE cluster servers for Discord relay: {}", e);
                        return;
                    }
                };

                let Some(rcon_state) = self.app_handle.try_state::<crate::commands::rcon::RconState>() else {
                    return;
                };
                let rcon_base = rcon_state.inner().0.clone();
                let online_ids: Vec<i64> = servers
                    .into_iter()
                    .filter(|s| s.status == "online" || s.status == "running")
                    .map(|s| -s.id.abs())
                    .collect();

                run_bounded_fanout(online_ids, MAX_RELAY_BROADCAST_CONCURRENCY, |server_id| {
                    let rcon = rcon_base.clone();
                    let msg_content = formatted.clone();
                    async move {
                        if let Err(e) = rcon.broadcast(server_id, &msg_content).await {
                            log::error!("Failed to relay Discord message to ASE server {}: {}", server_id, e);
                        }
                    }
                })
                .await;
            }
            return;
        } else {
            return;
        }

        if !msg.content.starts_with('!') {
            return;
        }

        log::info!("🔔 Admin Command received: {}", msg.content);

        let parts: Vec<&str> = msg.content.split_whitespace().collect();
        if parts.is_empty() {
            return;
        }

        let command = parts[0];
        let args = &parts[1..];

        match command {
            "!ping" => {
                let embed = build_embed("🏓 Pong!", "Bot is alive and connected! 🦖", 0x22C55E);
                let _ = msg.channel_id.send_message(&ctx.http, CreateMessage::new().embed(embed)).await;
                self.log_command(&msg.author.name, "!ping", "OK").await;
            }
            "!help" => {
                let embed = build_embed("🦖 ARK Manager — Command Reference", "", 0x3B82F6)
                    .field("📋 Information", "`!list` `!status` `!players <id>` `!cluster`", false)
                    .field("⚡ Server Control *(Admin)*", "`!start <id>` `!stop <id>` `!restart <id>` `!update <id>`", false)
                    .field("👥 Player Management", "`!kick <id> <steam_id>` `!ban <id> <steam_id> [reason]` `!unban <id> <steam_id>`", false)
                    .field("🔧 Utilities *(Admin)*", "`!broadcast <id> <msg>` `!save <id>` `!destroy_wild <id>` `!rcon <id> <cmd>`", false);
                let _ = msg.channel_id.send_message(&ctx.http, CreateMessage::new().embed(embed)).await;
            }
            "!list" | "!status" => {
                if !self.check_permission(&ctx, &msg, PermLevel::Moderator).await {
                    let _ = msg.channel_id.send_message(&ctx.http, CreateMessage::new().embed(error_embed("You don't have permission."))).await;
                    return;
                }
                let ah_servers = self.app_handle.clone();
                let servers = match run_db_blocking("ASE", "prefix_status_query", move || {
                    let st = ah_servers.try_state::<AppState>().ok_or("AppState not found")?;
                    get_all_servers_status_sync(&st)
                })
                .await
                .and_then(|r| r)
                {
                    Ok(s) => s,
                    Err(e) => {
                        let _ = msg.channel_id.send_message(&ctx.http, CreateMessage::new().embed(error_embed(&e))).await;
                        return;
                    }
                };
                let state = self.app_handle.state::<AppState>();
                let pi = state.player_intelligence.clone();
                let counts = pi.get_player_counts().await;
                let mut desc = String::new();
                for s in &servers {
                    let icon = match s.status.as_str() { "online"|"running" => "🟢", "starting" => "🟡", "stopped" => "🔴", "crashed" => "💥", _ => "⚪" };
                    let pc = counts.get(&s.id).unwrap_or(&0);
                    desc.push_str(&format!("{} `#{}` **{}** — {} — `{}/{}`\n", icon, s.id, s.name, s.status, pc, s.max_players));
                }
                if desc.is_empty() { desc = "*No servers found*".to_string(); }
                let online = servers.iter().filter(|s| s.status == "online" || s.status == "running").count();
                let embed = build_embed(&format!("🦖 Server Status ({}/{})", online, servers.len()), &desc, 0x3B82F6);
                let _ = msg.channel_id.send_message(&ctx.http, CreateMessage::new().embed(embed)).await;
                self.log_command(&msg.author.name, "!list", "OK").await;
            }
            "!start" => {
                if !self.check_permission(&ctx, &msg, PermLevel::Admin).await {
                    let _ = msg.channel_id.send_message(&ctx.http, CreateMessage::new().embed(error_embed("Admin permission required."))).await;
                    return;
                }
                if args.is_empty() {
                    let _ = msg.channel_id.send_message(&ctx.http, CreateMessage::new().embed(error_embed("Usage: `!start <server_id>`"))).await;
                    return;
                }
                if let Ok(id) = args[0].parse::<i64>() {
                    let ah_chk = self.app_handle.clone();
                    let current_status: Option<String> = run_db_blocking("ASE", "prefix_start_check", move || {
                        let state = ah_chk.try_state::<AppState>()?;
                        let locked = state.db.lock().ok()?;
                        let conn = locked.get_connection().ok()?;
                        conn.query_row("SELECT status FROM ase_servers WHERE id = ?1", [id], |row| row.get::<_, String>(0)).ok()
                    })
                    .await
                    .ok()
                    .flatten();
                    match current_status.as_deref() {
                        Some("running") | Some("online") | Some("starting") => {
                            let _ = msg.channel_id.send_message(&ctx.http, CreateMessage::new().embed(build_embed("⚠️ Already Running", &format!("Server {} is already `{}`.", id, current_status.unwrap_or_default()), 0xF59E0B))).await;
                            return;
                        }
                        None => {
                            let _ = msg.channel_id.send_message(&ctx.http, CreateMessage::new().embed(error_embed(&format!("Server ID {} not found.", id)))).await;
                            return;
                        }
                        _ => {}
                    }
                    let _ = msg.channel_id.send_message(&ctx.http, CreateMessage::new().embed(build_embed("🚀 Starting Server", &format!("Server `{}` is starting...", id), 0x3B82F6))).await;
                    self.log_command(&msg.author.name, &format!("!start {}", id), "initiated").await;
                    let app = self.app_handle.clone();
                    let http = ctx.http.clone();
                    let channel_id = msg.channel_id;
                    let executor = self.command_executor.clone();
                    tauri::async_runtime::spawn(async move {
                        let res = executor
                            .run_mutating("ASE", "!start", Some(id), move |_corr| async move {
                                let Some(state) = app.try_state::<AppState>() else {
                                    return Err("Failed to acquire application state.".to_string());
                                };
                                crate::ase::commands::server::start_ase_server(app.clone(), id, state).await.map(|_| ())
                            })
                            .await
                            .and_then(|r| r);
                        match res {
                            Ok(()) => { let _ = channel_id.send_message(&http, CreateMessage::new().embed(build_embed("✅ Server Started", &format!("Server `{}` started successfully.", id), 0x22C55E))).await; }
                            Err(e) => { let _ = channel_id.send_message(&http, CreateMessage::new().embed(error_embed(&format!("Failed to start server {}: {}", id, e)))).await; }
                        }
                    });
                } else {
                    let _ = msg.channel_id.send_message(&ctx.http, CreateMessage::new().embed(error_embed("Invalid Server ID."))).await;
                }
            }
            "!stop" => {
                if !self.check_permission(&ctx, &msg, PermLevel::Admin).await {
                    let _ = msg.channel_id.send_message(&ctx.http, CreateMessage::new().embed(error_embed("Admin permission required."))).await;
                    return;
                }
                if args.is_empty() {
                    let _ = msg.channel_id.send_message(&ctx.http, CreateMessage::new().embed(error_embed("Usage: `!stop <server_id>`"))).await;
                    return;
                }
                if let Ok(id) = args[0].parse::<i64>() {
                    let _ = msg.channel_id.send_message(&ctx.http, CreateMessage::new().embed(build_embed("🛑 Stopping Server", &format!("Server `{}` is stopping...", id), 0xF59E0B))).await;
                    self.log_command(&msg.author.name, &format!("!stop {}", id), "initiated").await;
                    let app = self.app_handle.clone();
                    let http = ctx.http.clone();
                    let channel_id = msg.channel_id;
                    let executor = self.command_executor.clone();
                    tauri::async_runtime::spawn(async move {
                        let res = executor
                            .run_mutating("ASE", "!stop", Some(id), move |_corr| async move {
                                let Some(state) = app.try_state::<AppState>() else {
                                    return Err("Failed to acquire application state.".to_string());
                                };
                                crate::ase::commands::server::stop_ase_server(id, state).await.map(|_| ())
                            })
                            .await
                            .and_then(|r| r);
                        match res {
                            Ok(()) => { let _ = channel_id.send_message(&http, CreateMessage::new().embed(build_embed("✅ Server Stopped", &format!("Server `{}` stopped.", id), 0x22C55E))).await; }
                            Err(e) => { let _ = channel_id.send_message(&http, CreateMessage::new().embed(error_embed(&format!("Failed to stop server {}: {}", id, e)))).await; }
                        }
                    });
                } else {
                    let _ = msg.channel_id.send_message(&ctx.http, CreateMessage::new().embed(error_embed("Invalid Server ID."))).await;
                }
            }
            "!restart" => {
                if !self.check_permission(&ctx, &msg, PermLevel::Admin).await {
                    let _ = msg.channel_id.send_message(&ctx.http, CreateMessage::new().embed(error_embed("Admin permission required."))).await;
                    return;
                }
                if args.is_empty() {
                    let _ = msg.channel_id.send_message(&ctx.http, CreateMessage::new().embed(error_embed("Usage: `!restart <server_id>`"))).await;
                    return;
                }
                if let Ok(id) = args[0].parse::<i64>() {
                    let _ = msg.channel_id.send_message(&ctx.http, CreateMessage::new().embed(build_embed("🔄 Restarting Server", &format!("Server `{}` is restarting...", id), 0xF59E0B))).await;
                    self.log_command(&msg.author.name, &format!("!restart {}", id), "initiated").await;
                    let app = self.app_handle.clone();
                    let http = ctx.http.clone();
                    let channel_id = msg.channel_id;
                    let executor = self.command_executor.clone();
                    tauri::async_runtime::spawn(async move {
                        let res = executor
                            .run_mutating("ASE", "!restart", Some(id), move |_corr| async move {
                                let Some(state) = app.try_state::<AppState>() else {
                                    return Err("Failed to acquire application state.".to_string());
                                };
                                crate::ase::commands::server::restart_ase_server(app.clone(), id, None, state).await.map(|_| ())
                            })
                            .await
                            .and_then(|r| r);
                        match res {
                            Ok(()) => { let _ = channel_id.send_message(&http, CreateMessage::new().embed(build_embed("✅ Server Restarted", &format!("Server `{}` restarted.", id), 0x22C55E))).await; }
                            Err(e) => { let _ = channel_id.send_message(&http, CreateMessage::new().embed(error_embed(&format!("Failed to restart server {}: {}", id, e)))).await; }
                        }
                    });
                } else {
                    let _ = msg.channel_id.send_message(&ctx.http, CreateMessage::new().embed(error_embed("Invalid Server ID."))).await;
                }
            }
            "!update" => {
                if !self.check_permission(&ctx, &msg, PermLevel::Admin).await {
                    let _ = msg.channel_id.send_message(&ctx.http, CreateMessage::new().embed(error_embed("Admin permission required."))).await;
                    return;
                }
                if args.is_empty() {
                    let _ = msg
                        .reply(&ctx.http, "❌ Usage: `!update <server_id>`")
                        .await;
                    return;
                }
                if let Ok(id) = args[0].parse::<i64>() {
                    let _ = msg
                        .reply(&ctx.http, format!("⬇️ Updating server {}...", id))
                        .await;
                    let app = self.app_handle.clone();
                    let http = ctx.http.clone();
                    let channel_id = msg.channel_id;
                    let executor = self.command_executor.clone();

                    tauri::async_runtime::spawn(async move {
                        let res = executor
                            .run_mutating("ASE", "!update", Some(id), move |_corr| async move {
                                let Some(state) = app.try_state::<AppState>() else {
                                    return Err("Failed to acquire application state.".to_string());
                                };
                                crate::ase::commands::server::update_ase_server_install(app.clone(), id, state).await.map(|_| ())
                            })
                            .await
                            .and_then(|r| r);
                        match res {
                            Ok(()) => {
                                log::info!("✅ Discord !update: Server {} updated successfully", id);
                                let _ = channel_id.say(&http, format!("✅ Server {} updated.", id)).await;
                            }
                            Err(e) => {
                                log::error!("❌ Discord !update: Failed to update server {}: {}", id, e);
                                let _ = channel_id.say(&http, format!("❌ Failed to update server {}: {}", id, e)).await;
                            }
                        }
                    });
                } else {
                    let _ = msg.reply(&ctx.http, "❌ Invalid Server ID").await;
                }
            }
            "!broadcast" | "!say" => {
                if !self.check_permission(&ctx, &msg, PermLevel::Moderator).await {
                    let _ = msg.channel_id.send_message(&ctx.http, CreateMessage::new().embed(error_embed("You don't have permission."))).await;
                    return;
                }
                if args.len() < 2 {
                    let _ = msg
                        .reply(&ctx.http, "❌ Usage: `!broadcast <server_id> <message>`")
                        .await;
                    return;
                }
                if let Ok(server_id) = args[0].parse::<i64>() {
                    let message = args[1..].join(" ");
                    let _ = msg
                        .reply(
                            &ctx.http,
                            format!("📢 Broadcasting to server {}: {}", server_id, message),
                        )
                        .await;
                    let app = self.app_handle.clone();
                    let http = ctx.http.clone();
                    let channel_id = msg.channel_id;
                    let executor = self.command_executor.clone();
                    tauri::async_runtime::spawn(async move {
                        let res = executor
                            .run_mutating("ASE", "!broadcast", Some(server_id), move |_corr| async move {
                                let Some(rcon_state) = app.try_state::<crate::commands::rcon::RconState>() else {
                                    return Err("RCON service unavailable".to_string());
                                };
                                rcon_state.inner().0.broadcast(server_id, &message).await.map(|_| ())
                            })
                            .await
                            .and_then(|r| r);
                        match res {
                            Ok(()) => { let _ = channel_id.say(&http, "✅ Message sent.").await; }
                            Err(e) => { let _ = channel_id.say(&http, format!("❌ Failed: {}", e)).await; }
                        }
                    });
                } else {
                    let _ = msg.reply(&ctx.http, "❌ Invalid Server ID").await;
                }
            }
            "!kick" => {
                if !self.check_permission(&ctx, &msg, PermLevel::Moderator).await {
                    let _ = msg.channel_id.send_message(&ctx.http, CreateMessage::new().embed(error_embed("You don't have permission."))).await;
                    return;
                }
                if args.len() < 2 {
                    let _ = msg
                        .reply(&ctx.http, "❌ Usage: `!kick <server_id> <steam_id>`")
                        .await;
                    return;
                }
                if let Ok(server_id) = args[0].parse::<i64>() {
                    let steam_id = args[1].to_string();
                    let _ = msg
                        .reply(
                            &ctx.http,
                            format!(
                                "👢 Kicking player {} from server {}...",
                                steam_id, server_id
                            ),
                        )
                        .await;
                    let app = self.app_handle.clone();
                    let http = ctx.http.clone();
                    let channel_id = msg.channel_id;
                    let executor = self.command_executor.clone();
                    tauri::async_runtime::spawn(async move {
                        let res = executor
                            .run_mutating("ASE", "!kick", Some(server_id), move |_corr| async move {
                                let Some(rcon_state) = app.try_state::<crate::commands::rcon::RconState>() else {
                                    return Err("RCON service unavailable".to_string());
                                };
                                rcon_state
                                    .inner()
                                    .0
                                    .kick_player(server_id, &steam_id, Some("Kicked by Admin via Discord"))
                                    .await
                                    .map(|_| ())
                            })
                            .await
                            .and_then(|r| r);
                        match res {
                            Ok(()) => { let _ = channel_id.say(&http, "✅ Player kicked.").await; }
                            Err(e) => { let _ = channel_id.say(&http, format!("❌ Failed: {}", e)).await; }
                        }
                    });
                } else {
                    let _ = msg.reply(&ctx.http, "❌ Invalid Server ID").await;
                }
            }
            _ => {
                // Unknown command, ignore
            }
        }
    }
}

// Helper to get all servers status (sync, call via run_db_blocking)
fn get_all_servers_status_sync(state: &AppState) -> Result<Vec<ClusterServerInfo>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare("SELECT id, name, status FROM ase_servers")
        .map_err(|e| e.to_string())?;

    let servers = stmt
        .query_map([], |row| {
            Ok(ClusterServerInfo {
                id: row.get(0)?,
                name: row.get(1)?,
                status: row.get(2)?,
                max_players: 0, // Not needed for simple list
                last_started: None,
            })
        })
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();

    Ok(servers)
}

/// Discord Bridge Service
#[derive(Clone)]
pub struct AseDiscordBridgeService {
    app_handle: AppHandle,
    player_intelligence: Arc<PlayerIntelligenceService>,
    http_client: Client,
    api_base_url: String,
    config: Arc<Mutex<Option<AseDiscordBridgeConfig>>>,
    running: Arc<AtomicBool>,
    pub gateway_running: Arc<AtomicBool>,
    gateway_generation: Arc<AtomicU64>,
    pub rate_limiter: Arc<Mutex<RateLimiter>>,
    echo_tracker: EchoTracker,
    shard_manager: Arc<Mutex<Option<(u64, Arc<ShardManager>)>>>,
    health: BridgeHealthState,
    lifecycle: BridgeLifecycle,
    refresh_coordinator: DashboardRefreshCoordinator,
    command_executor: CommandExecutor,
    // Phase 4: Status tracking
    pub commands_processed: Arc<AtomicU64>,
    pub started_at: Arc<Mutex<Option<Instant>>>,
    pub command_log: Arc<Mutex<Vec<DiscordCommandLog>>>,
}

impl AseDiscordBridgeService {
    pub fn new(app_handle: AppHandle, player_intelligence: Arc<PlayerIntelligenceService>) -> Self {
        let running = Arc::new(AtomicBool::new(false));
        let gateway_running = Arc::new(AtomicBool::new(false));
        let gateway_generation = Arc::new(AtomicU64::new(0));
        let commands_processed = Arc::new(AtomicU64::new(0));
        let health = BridgeHealthState::new(
            "ASE",
            running.clone(),
            gateway_running.clone(),
            commands_processed.clone(),
            gateway_generation.clone(),
        );
        let lifecycle = BridgeLifecycle::new(
            gateway_generation.clone(),
            running.clone(),
            gateway_running.clone(),
            health.clone(),
        );
        let command_executor = CommandExecutor::new(Some(health.clone()));

        Self {
            app_handle,
            player_intelligence,
            http_client: build_discord_http_client(),
            api_base_url: DEFAULT_DISCORD_API_BASE.to_string(),
            config: Arc::new(Mutex::new(None)),
            running,
            gateway_running,
            gateway_generation,
            rate_limiter: Arc::new(Mutex::new(RateLimiter::new(5, 10))),
            echo_tracker: EchoTracker::new(),
            shard_manager: Arc::new(Mutex::new(None)),
            health,
            lifecycle,
            refresh_coordinator: DashboardRefreshCoordinator::new(),
            command_executor,
            commands_processed,
            started_at: Arc::new(Mutex::new(None)),
            command_log: Arc::new(Mutex::new(Vec::new())),
        }
    }

    pub fn health_handle(&self) -> BridgeHealthState {
        self.health.clone()
    }

    pub fn command_executor(&self) -> CommandExecutor {
        self.command_executor.clone()
    }

    /// Non-blocking health snapshot readable without acquiring the config mutex or doing network I/O.
    pub fn get_health_info(&self) -> BridgeHealthSnapshot {
        self.health.snapshot()
    }

    /// Configure the bridge in memory without falsely marking the service running or spawning
    /// duplicate workers. Call `start()` or `restart()` explicitly to manage lifecycle.
    pub async fn configure(&self, config: AseDiscordBridgeConfig) {
        publish_config_snapshot(&self.config, "ASE", Some(&self.health), config).await;
    }

    /// Get current configuration
    pub async fn get_config(&self) -> Option<AseDiscordBridgeConfig> {
        let cfg = lock_with_diag(&self.config, "ASE", "config").await;
        cfg.clone()
    }

    /// Send a DiscordEmbed notification to the dedicated notifications channel using the
    /// timeout-bounded HTTP client without holding the config mutex.
    pub async fn send_notification(
        &self,
        event_key: &str,
        embed: crate::services::discord::DiscordEmbed,
    ) {
        let config = match self.get_config().await {
            Some(c) => c,
            None => return,
        };

        if !config.enabled || config.notifications_channel_id.is_empty() {
            return;
        }

        // Check if event type is enabled
        let should_send = match event_key {
            "playerJoin" | "playerLeave" => config.notify_player_join_leave,
            "serverCrash" => config.notify_server_crashes,
            "serverRecovery" => config.notify_server_recovery,
            "scheduledTask" => config.notify_scheduled_restarts,
            "backupComplete" => config.notify_backup_completion,
            "performanceAlert" => config.notify_performance_alerts,
            "modWatchdog" => config.notify_mod_watchdog,
            "antiCheat" => config.notify_anti_cheat,
            _ => true,
        };

        if !should_send {
            return;
        }

        if config.notifications_channel_id.parse::<u64>().is_err() {
            log::error!("[ASE Discord] Invalid notifications channel ID: {}", config.notifications_channel_id);
            return;
        }

        let payload = json!({ "embeds": [embed.to_json()] });
        if let Err(e) = self
            .send_discord_message(&config.notifications_channel_id, &config.bot_token, &payload)
            .await
        {
            log::error!("[ASE Discord] Failed to send bot notification: {}", e);
        }
    }

    /// Load the first enabled bridge config from the database.
    /// Used at startup to auto-load config without waiting for a frontend call.
    pub fn load_config_from_db(&self) -> Option<AseDiscordBridgeConfig> {
        use tauri::Manager;
        let state = self.app_handle.try_state::<crate::AppState>()?;
        let db = state.db.lock().ok()?;
        let conn = db.get_connection().ok()?;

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
             FROM ase_discord_bridge_config WHERE enabled = 1 LIMIT 1",
            [],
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

                Ok(AseDiscordBridgeConfig {
                    cluster_id: row.get(0)?,
                    enabled: row.get::<_, i32>(1)? != 0,
                    bot_token: row.get::<_, Option<String>>(2)?.unwrap_or_default(),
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
                })
            },
        )
        .ok()
    }

    /// Load rate limit configuration for a cluster from the database
    pub fn load_rate_limit_config(&self, cluster_id: i64) -> Option<(usize, u64)> {
        let state = self.app_handle.try_state::<crate::AppState>()?;
        let db = state.db.lock().ok()?;
        let conn = db.get_connection().ok()?;

        conn.query_row(
            "SELECT max_messages_per_window, window_seconds FROM ase_discord_rate_limits WHERE cluster_id = ?1 AND enabled = 1",
            [cluster_id],
            |row| {
                let max_msgs: i32 = row.get(0)?;
                let window: i32 = row.get(1)?;
                Ok((max_msgs as usize, window as u64))
            },
        )
        .ok()
    }

    /// Test Discord connection by fetching channel info (releases config lock before network I/O)
    pub async fn test_connection(&self) -> Result<String, String> {
        let (bot_token, channel_id) = snapshot_test_credentials(&self.config, "ASE").await?;
        self.test_connection_with_credentials(&bot_token, &channel_id)
            .await
    }

    /// Test Discord connection with specific credentials (for setup verification)
    /// Tests in 3 stages: token validity, guild membership, channel access
    pub async fn test_connection_with_credentials(
        &self,
        bot_token: &str,
        channel_id: &str,
    ) -> Result<String, String> {
        if bot_token.is_empty() {
            return Err("Bot token is required".to_string());
        }

        if channel_id.is_empty() {
            return Err("Channel ID is required".to_string());
        }

        let base = self.api_base_url.trim_end_matches('/');

        // Stage 1: Validate bot token by checking /users/@me
        let me_url = format!("{}/users/@me", base);
        let me_response = self
            .http_client
            .get(&me_url)
            .header("Authorization", format!("Bot {}", bot_token))
            .send()
            .await
            .map_err(|e| format!("Connection failed: {}", redact_secrets(&e.to_string(), &[bot_token])))?;

        if !me_response.status().is_success() {
            let status = me_response.status();
            let retry_hdr = me_response
                .headers()
                .get("Retry-After")
                .and_then(|v| v.to_str().ok())
                .map(ToOwned::to_owned);
            let body = me_response.text().await.unwrap_or_default();
            let err = classify_http_status(status, retry_hdr.as_deref(), &body, bot_token);
            self.health.record_error(err.category());
            if err.is_auth_invalid() {
                return Err("Invalid bot token. Please check your token in the Discord Developer Portal → Bot → Reset Token.".to_string());
            }
            return Err(format!("Bot token validation failed: {}", err.display_sanitized()));
        }

        let bot_info: serde_json::Value = me_response
            .json()
            .await
            .map_err(|e| format!("Failed to parse bot info: {}", e))?;
        let bot_name = bot_info["username"].as_str().unwrap_or("Unknown Bot");

        // Stage 2: Check channel access
        let channel_url = format!("{}/channels/{}", base, channel_id);
        let channel_response = self
            .http_client
            .get(&channel_url)
            .header("Authorization", format!("Bot {}", bot_token))
            .send()
            .await
            .map_err(|e| format!("Connection failed: {}", redact_secrets(&e.to_string(), &[bot_token])))?;

        if channel_response.status().is_success() {
            let channel: serde_json::Value = channel_response
                .json()
                .await
                .map_err(|e| format!("Failed to parse response: {}", e))?;

            let channel_name = channel["name"].as_str().unwrap_or("Unknown");
            self.health.clear_error();
            Ok(format!(
                "✅ Bot \"{}\" connected to #{}",
                bot_name, channel_name
            ))
        } else {
            let status = channel_response.status();
            let retry_hdr = channel_response
                .headers()
                .get("Retry-After")
                .and_then(|v| v.to_str().ok())
                .map(ToOwned::to_owned);
            let body = channel_response.text().await.unwrap_or_default();
            let err = classify_http_status(status, retry_hdr.as_deref(), &body, bot_token);
            self.health.record_error(err.category());
            if status.as_u16() == 403 {
                return Err(
                    "Bot does not have access to this channel. Fix:\n\
                    1. Re-invite the bot: Go to Discord Developer Portal → OAuth2 → URL Generator → Select 'bot' scope + permissions (View Channels, Send Messages, Read Message History, Manage Messages) → Copy URL → Open in browser → Select your server.\n\
                    2. Check channel permissions: Right-click the channel → Edit Channel → Permissions → Ensure the bot role has 'View Channel' and 'Send Messages' enabled."
                    .to_string()
                );
            }
            if status.as_u16() == 404 {
                return Err("Channel not found. Please check the Channel ID. Right-click the channel in Discord → Copy Channel ID.".to_string());
            }
            Err(err.display_sanitized())
        }
    }

    /// Send a message to Discord (Game → Discord).
    /// Acquires config exactly once and releases the mutex before echo tracking, HTTP, hashing, and DB I/O.
    pub async fn send_to_discord(
        &self,
        server_name: &str,
        player_name: &str,
        message: &str,
    ) -> Result<(), String> {
        let this = self.clone();
        send_game_message_to_discord(
            &self.config,
            &self.http_client,
            &self.api_base_url,
            &self.echo_tracker,
            Some(&self.health),
            "ASE",
            server_name,
            player_name,
            message,
            move |cluster_id, hash_b64, excerpt| async move {
                let _ = run_db_blocking("ASE", "save_sent_message_to_db", move || {
                    this.save_sent_message_to_db(cluster_id, &hash_b64, &excerpt);
                })
                .await;
            },
        )
        .await
    }

    /// Check if a message should be relayed (not from us, passes rate limit).
    /// Rejects bots immediately, acquires config once, and releases all locks before DB or rate-limit checks.
    pub async fn should_relay_from_discord(
        &self,
        author_id: &str,
        content: &str,
        is_bot: bool,
    ) -> bool {
        self.should_relay_from_discord_with_id(author_id, None, content, is_bot)
            .await
    }

    /// Variant that also deduplicates by Discord message ID to prevent duplicate broadcasts on reconnects.
    pub async fn should_relay_from_discord_with_id(
        &self,
        author_id: &str,
        message_id: Option<&str>,
        content: &str,
        is_bot: bool,
    ) -> bool {
        let this_db = self.clone();
        let limiter_arc = self.rate_limiter.clone();
        should_relay_discord_message(
            &self.config,
            &self.echo_tracker,
            "ASE",
            author_id,
            message_id,
            content,
            is_bot,
            move |cluster_id, hash_b64| async move {
                run_db_blocking("ASE", "recent_message_exists", move || {
                    this_db
                        .recent_message_exists(cluster_id, &hash_b64, 60)
                        .unwrap_or(false)
                })
                .await
                .unwrap_or(false)
            },
            move |uid| async move {
                let mut limiter = lock_with_diag(&limiter_arc, "ASE", "rate_limiter").await;
                limiter.is_allowed(&uid)
            },
        )
        .await
    }

    /// Format a Discord message for in-game display
    pub fn format_for_game(username: &str, message: &str) -> String {
        format!("[Discord] {}: {}", username, message)
    }

    /// Start the bridge (idempotent: spawns at most one live updates loop and one gateway runner).
    pub fn start(self: Arc<Self>) {
        let Some((my_gen, cancel_rx)) = self.lifecycle.begin_start() else {
            log::info!("🌉 ASE Discord bridge already running, skipping duplicate start");
            return;
        };
        let started_arc = self.started_at.clone();
        tauri::async_runtime::spawn(async move {
            let mut g = started_arc.lock().await;
            *g = Some(Instant::now());
        });

        log::info!("🌉 ASE Discord bridge started (gen {})", my_gen);
        self.spawn_workers(my_gen, cancel_rx);
    }

    /// Atomically restarts the ASE bridge with a new generation, cancelling older workers immediately.
    pub fn restart(self: Arc<Self>) {
        let (new_gen, cancel_rx) = self.lifecycle.begin_restart();
        self.spawn_shard_shutdown(new_gen);
        let started_arc = self.started_at.clone();
        tauri::async_runtime::spawn(async move {
            let mut g = started_arc.lock().await;
            *g = Some(Instant::now());
        });

        log::info!("🔄 ASE Discord bridge restarted (gen {})", new_gen);
        self.spawn_workers(new_gen, cancel_rx);
    }

    fn spawn_workers(self: &Arc<Self>, my_gen: u64, cancel_rx: watch::Receiver<u64>) {
        let service = self.clone();
        let dash_rx = cancel_rx.clone();
        tauri::async_runtime::spawn(async move {
            service.start_live_updates_loop(my_gen, dash_rx).await;
        });

        let service2 = self.clone();
        tauri::async_runtime::spawn(async move {
            service2.start_gateway_connection(my_gen, cancel_rx).await;
        });
    }

    fn spawn_shard_shutdown(&self, stop_gen: u64) {
        let sm = self.shard_manager.clone();
        tauri::async_runtime::spawn(async move {
            // Extract manager only if it belongs to an older generation and release mutex BEFORE awaiting shutdown.
            let manager_opt = {
                let mut guard = sm.lock().await;
                if guard.as_ref().is_some_and(|(gen, _)| *gen < stop_gen) {
                    guard.take().map(|(_, mgr)| mgr)
                } else {
                    None
                }
            };
            if let Some(manager) = manager_opt {
                log::info!("🔌 Shutting down ASE Discord Gateway shards (stop_gen {})...", stop_gen);
                if tokio::time::timeout(GATEWAY_SHUTDOWN_TIMEOUT, manager.shutdown_all())
                    .await
                    .is_err()
                {
                    log::warn!("⚠️ ASE Discord Gateway shard shutdown timed out after {:?}", GATEWAY_SHUTDOWN_TIMEOUT);
                } else {
                    log::info!("✅ ASE Discord Gateway shards shut down");
                }
            }
        });
    }

    /// Connect to Discord Gateway via serenity with generation-scoped automatic reconnection.
    async fn start_gateway_connection(&self, my_gen: u64, mut cancel_rx: watch::Receiver<u64>) {
        if !self.lifecycle.try_claim_gateway(my_gen) {
            log::info!("🟢 ASE Gateway already connected or generation {} superseded", my_gen);
            return;
        }

        let app_handle = self.app_handle.clone();
        let config_arc = self.config.clone();
        let commands_processed = self.commands_processed.clone();
        let command_log = self.command_log.clone();
        let shard_manager = self.shard_manager.clone();
        let lifecycle = self.lifecycle.clone();
        let health = self.health.clone();
        let command_executor = self.command_executor.clone();

        let intents = GatewayIntents::GUILDS
            | GatewayIntents::GUILD_MESSAGES
            | GatewayIntents::MESSAGE_CONTENT;

        let mut attempt: u32 = 0;
        let mut fatal_reason: Option<&'static str> = None;

        while lifecycle.is_generation_current(my_gen) {
            let ah_cfg = app_handle.clone();
            let loaded_opt = bridge_core::load_config_with_fallback(
                &config_arc,
                "ASE",
                Some(&health),
                || async move {
                    run_db_blocking("ASE", "gateway_load_config", move || {
                        ah_cfg
                            .try_state::<AppState>()
                            .and_then(|s| s.ase_discord_bridge.load_config_from_db())
                    })
                    .await
                    .ok()
                    .flatten()
                },
            )
            .await;

            let token = match loaded_opt {
                Some(c) if c.enabled && !c.bot_token.trim().is_empty() => {
                    c.bot_token.trim().to_string()
                }
                _ => {
                    log::info!("🔌 [ASE Discord] No enabled config with bot token; stopping gateway runner (gen {}).", my_gen);
                    lifecycle.stop_if_current(my_gen, None);
                    break;
                }
            };

            // Only skip ASE gateway when ASA is running the exact same bot token.
            let is_duplicate = {
                if let Some(state) = app_handle.try_state::<crate::AppState>() {
                    let unified_token = if let Some(unified_cfg) = state.discord_bridge.get_config().await {
                        if unified_cfg.enabled {
                            unified_cfg.bot_token
                        } else {
                            String::new()
                        }
                    } else {
                        String::new()
                    };
                    Self::is_duplicate_gateway(&unified_token, &token, state.discord_bridge.is_gateway_running())
                } else {
                    false
                }
            };

            if is_duplicate {
                log::info!("ℹ️ ASE Discord Gateway connection skipped: unified Discord bridge is already managing this bot token.");
                if wait_or_cancelled(&mut cancel_rx, my_gen, Duration::from_secs(15)).await {
                    break;
                }
                continue;
            }

            if !lifecycle.is_generation_current(my_gen) {
                break;
            }

            lifecycle.set_gateway_state_if_current(
                my_gen,
                if attempt == 0 {
                    BridgeLifecycleState::Connecting
                } else {
                    BridgeLifecycleState::Reconnecting
                },
            );

            log::info!("🔌 Connecting to ASE Discord Gateway (gen {}, attempt {})...", my_gen, attempt + 1);

            match SerenityClient::builder(&token, intents)
                .event_handler(GatewayHandler {
                    app_handle: app_handle.clone(),
                    config: config_arc.clone(),
                    commands_processed: commands_processed.clone(),
                    command_log: command_log.clone(),
                    health: health.clone(),
                    lifecycle: lifecycle.clone(),
                    command_executor: command_executor.clone(),
                    my_gen,
                })
                .await
            {
                Ok(mut client) => {
                    if !lifecycle.is_generation_current(my_gen) {
                        break;
                    }
                    {
                        let mut sm = lock_with_diag(&shard_manager, "ASE", "shard_manager").await;
                        *sm = Some((my_gen, client.shard_manager.clone()));
                    }

                    match client.start().await {
                        Err(e) => {
                            let err_str = redact_secrets(&format!("{:?}", e), &[&token]);
                            if let Some(fatal) = is_fatal_gateway_error(&err_str) {
                                if fatal == "disallowed_gateway_intents" {
                                    log::error!(
                                        "❌ ASE Discord Gateway error: DisallowedGatewayIntents\n\
                                        ➡️  FIX: Enable 'MESSAGE CONTENT INTENT' in Discord Developer Portal → Bot → Privileged Gateway Intents."
                                    );
                                } else {
                                    log::error!("❌ ASE Discord Gateway authentication failed (not retrying invalid credentials): {}", err_str);
                                }
                                fatal_reason = Some(fatal);
                            } else {
                                log::warn!("⚠️ ASE Discord Gateway connection lost (gen {}): {}", my_gen, err_str);
                                health.record_error("gateway_disconnected");
                            }
                        }
                        Ok(()) => {
                            log::info!("ℹ️ ASE Discord Gateway disconnected cleanly (gen {}).", my_gen);
                        }
                    }

                    {
                        let mut sm = lock_with_diag(&shard_manager, "ASE", "shard_manager").await;
                        if sm.as_ref().is_some_and(|(gen, _)| *gen == my_gen) {
                            *sm = None;
                        }
                    }

                    if fatal_reason.is_some() {
                        lifecycle.stop_if_current(my_gen, fatal_reason);
                        break;
                    }
                    attempt = 0;
                }
                Err(e) => {
                    let err_str = redact_secrets(&format!("{:?}", e), &[&token]);
                    if let Some(fatal) = is_fatal_gateway_error(&err_str) {
                        log::error!("❌ Fatal ASE Discord client build error (not retrying): {}", err_str);
                        fatal_reason = Some(fatal);
                        lifecycle.stop_if_current(my_gen, fatal_reason);
                        break;
                    }
                    health.record_error("gateway_build_failed");
                    log::error!("❌ Failed to build ASE Discord client (gen {}): {}", my_gen, err_str);
                }
            }

            if !lifecycle.is_generation_current(my_gen) {
                break;
            }

            health.increment_reconnect();
            lifecycle.set_gateway_state_if_current(my_gen, BridgeLifecycleState::Reconnecting);
            let delay = compute_backoff_delay(attempt, 5, 60);
            attempt = attempt.saturating_add(1);
            log::info!("⏳ [ASE Discord] Reconnecting gateway (gen {}) in {:.1}s...", my_gen, delay.as_secs_f64());
            if wait_or_cancelled(&mut cancel_rx, my_gen, delay).await {
                break;
            }
        }

        lifecycle.release_gateway(my_gen, fatal_reason);
        log::info!("🔌 ASE Discord Gateway runner terminated (gen {}).", my_gen);
    }

    /// Stop the bridge — cancels all workers immediately and shuts down older shards outside the lock.
    pub fn stop(&self) {
        let stop_gen = self.lifecycle.begin_stop(None);
        let started_arc = self.started_at.clone();
        tauri::async_runtime::spawn(async move {
            let mut g = started_arc.lock().await;
            *g = None;
        });

        self.spawn_shard_shutdown(stop_gen);
        log::info!("🌉 ASE Discord bridge stopped (stop_gen {})", stop_gen);
    }

    /// Explicitly trigger a coalesced refresh of the ASE Discord live status dashboard.
    pub async fn trigger_dashboard_refresh(&self) -> Result<(), String> {
        let config = self.get_config().await.ok_or("No ASE Discord configuration found")?;
        if !config.enabled {
            return Err("ASE Discord bridge is disabled".to_string());
        }

        self.refresh_coordinator
            .run_coalesced("ASE", Some(&self.health), || async {
                let latest = self.get_config().await.unwrap_or_else(|| config.clone());
                if !latest.enabled {
                    return Ok(());
                }
                let mut errs = Vec::new();
                if latest.server_list_enabled && !latest.server_list_channel_id.is_empty() {
                    if let Err(e) = self.update_server_list(&latest).await {
                        log::error!("❌ [ASE Discord] server_list refresh failed: {}", e);
                        errs.push(format!("server_list: {}", e));
                    }
                } else {
                    self.health.record_dashboard_target("server_list", "skipped");
                }
                if latest.player_list_enabled && !latest.player_list_channel_id.is_empty() {
                    if let Err(e) = self.update_player_list(&latest).await {
                        log::error!("❌ [ASE Discord] player_list refresh failed: {}", e);
                        errs.push(format!("player_list: {}", e));
                    }
                } else {
                    self.health.record_dashboard_target("player_list", "skipped");
                }
                if !errs.is_empty() {
                    return Err(errs.join(" | "));
                }
                Ok(())
            })
            .await
            .map(|_| ())
    }

    /// Main loop for live updates (exactly one per generation, cancellable immediately on stop).
    async fn start_live_updates_loop(&self, my_gen: u64, mut cancel_rx: watch::Receiver<u64>) {
        if !self.lifecycle.try_claim_dashboard(my_gen) {
            log::info!("🔄 ASE Discord Live Updates loop skipped (already running or gen {} superseded)", my_gen);
            return;
        }
        log::info!("🔄 ASE Discord Live Updates loop started (gen {})", my_gen);

        let ah_cfg = self.app_handle.clone();
        let active_cfg = bridge_core::load_config_with_fallback(
            &self.config,
            "ASE",
            Some(&self.health),
            || async move {
                run_db_blocking("ASE", "dashboard_load_config", move || {
                    ah_cfg
                        .try_state::<AppState>()
                        .and_then(|s| s.ase_discord_bridge.load_config_from_db())
                })
                .await
                .ok()
                .flatten()
            },
        )
        .await;

        let is_valid_active = active_cfg
            .as_ref()
            .is_some_and(|c| c.enabled && !c.bot_token.trim().is_empty());
        if !is_valid_active {
            log::info!("[ASE Discord] Bridge not enabled or missing bot token; stopping idle live updates loop (gen {})", my_gen);
            self.lifecycle.stop_if_current(my_gen, None);
            self.lifecycle.release_dashboard(my_gen);
            return;
        }

        if let Some(loaded) = active_cfg.as_ref() {
            let cid = loaded.cluster_id;
            let svc_rl = self.clone();
            if let Ok(Some((max_msgs, window_secs))) =
                run_db_blocking("ASE", "load_rate_limit_config", move || {
                    svc_rl.load_rate_limit_config(cid)
                })
                .await
            {
                let mut limiter = lock_with_diag(&self.rate_limiter, "ASE", "rate_limiter").await;
                limiter.update_config(max_msgs, window_secs);
            }
        }

        while self.lifecycle.is_generation_current(my_gen) {
            let config = self.get_config().await;
            let mut interval_sec = 60;

            if let Some(cfg) = config {
                interval_sec = cfg.status_update_interval.clamp(10, 3600);
                if cfg.enabled
                    && ((cfg.server_list_enabled && !cfg.server_list_channel_id.is_empty())
                        || (cfg.player_list_enabled && !cfg.player_list_channel_id.is_empty()))
                {
                    if let Err(e) = self.trigger_dashboard_refresh().await {
                        log::error!("❌ Failed to refresh ASE Discord dashboard: {}", e);
                    }
                }
            }

            if wait_or_cancelled(&mut cancel_rx, my_gen, Duration::from_secs(interval_sec)).await {
                break;
            }
        }

        self.lifecycle.release_dashboard(my_gen);
        log::info!("🔄 ASE Discord Live Updates loop terminated (gen {})", my_gen);
    }

    async fn update_server_list(&self, config: &AseDiscordBridgeConfig) -> Result<(), String> {
        let svc_db = self.clone();
        let cid = config.cluster_id;
        let servers = run_db_blocking("ASE", "update_server_list_db", move || {
            svc_db.fetch_cluster_servers(cid)
        })
        .await??;
        let player_counts = self.player_intelligence.get_player_counts().await;

        // Reuse cached monitoring metrics snapshot (refreshed off-thread with coalescing & TTL).
        let metrics_opt = SystemMetricsCache::global()
            .get_or_refresh(&self.app_handle)
            .await;
        let metrics_value = match metrics_opt {
            Some(m) => {
                let stale = if m.is_stale { " *(cached)*" } else { "" };
                format!("`CPU: {:.1}%` | `RAM: {:.1}%`{}", m.cpu_usage, m.ram_usage, stale)
            }
            None => "`Metrics unavailable`".to_string(),
        };

        let mut desc = format!("Updated: <t:{}:R>\n\n", chrono::Utc::now().timestamp());

        for s in &servers {
            let player_count = player_counts.get(&s.id).unwrap_or(&0);

            let (status_icon, status_text) = match s.status.as_str() {
                "online" | "running" => ("🟢", "Online"),
                "starting" => ("🟡", "Starting"),
                "stopped" => ("🔴", "Offline"),
                "crashed" => ("💥", "Crashed"),
                "updating" | "updates" => ("🔄", "Updating"),
                "restarting" => ("🔁", "Restarting"),
                "repairing" => ("🔧", "Repairing"),
                "startup_timeout" => ("⏰", "Timed Out"),
                _ => ("🔴", "Offline"),
            };

            let uptime_str = if s.status == "running" || s.status == "online" {
                if let Some(started_at_str) = &s.last_started {
                    if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(started_at_str, "%Y-%m-%d %H:%M:%S") {
                        let started_ts = dt.and_utc().timestamp();
                        format!("<t:{}:R>", started_ts)
                    } else {
                        "Online".to_string()
                    }
                } else {
                    "Online".to_string()
                }
            } else {
                status_text.to_string()
            };

            desc.push_str(&format!(
                "{} **{}**\n└ Status: `{}` | Players: `[ {} / {} ]` | Uptime: {}\n\n",
                status_icon, s.name, s.status.to_uppercase(), player_count, s.max_players, uptime_str
            ));
        }

        let payload = json!({
            "content": "",
            "embeds": [{
                "title": "🦖 CLUSTER STATUS DASHBOARD",
                "description": desc,
                "color": 0x3B82F6,
                "fields": [
                    {
                        "name": "💻 System Metrics",
                        "value": metrics_value,
                        "inline": false
                    }
                ],
                "footer": {
                    "text": "ASA Server Manager 2.0"
                }
            }],
            "components": [
                {
                    "type": 1,
                    "components": [
                        {
                            "type": 2,
                            "label": "Start All",
                            "style": 3,
                            "custom_id": "start_all"
                        },
                        {
                            "type": 2,
                            "label": "Stop All",
                            "style": 4,
                            "custom_id": "stop_all"
                        },
                        {
                            "type": 2,
                            "label": "Restart All",
                            "style": 1,
                            "custom_id": "restart_all"
                        },
                        {
                            "type": 2,
                            "label": "Update All",
                            "style": 2,
                            "custom_id": "update_all"
                        }
                    ]
                }
            ]
        });

        self.update_discord_message(
            &config.server_list_channel_id,
            &config.server_list_message_id,
            &payload,
            "server_list",
        )
        .await
    }

    async fn update_player_list(&self, config: &AseDiscordBridgeConfig) -> Result<(), String> {
        let active_sessions = self.player_intelligence.get_all_active_sessions().await;

        // Fetch server names off-thread to avoid stalling Tokio workers
        let svc_db = self.clone();
        let cid = config.cluster_id;
        let server_names = run_db_blocking("ASE", "update_player_list_names", move || {
            svc_db.fetch_server_names(cid)
        })
        .await??;

        let mut message_lines = Vec::new();
        message_lines.push(format!(
            "**__👥 ONLINE PLAYERS ({})__**",
            active_sessions.len()
        ));
        message_lines.push(format!("Updated: <t:{}:R>", chrono::Utc::now().timestamp()));
        message_lines.push("".to_string());

        if active_sessions.is_empty() {
            message_lines.push("*No players online*".to_string());
        } else {
            // Group players
            let mut players_by_server: HashMap<i64, Vec<String>> = HashMap::new();
            for (_steam_id, server_id, name) in active_sessions {
                players_by_server.entry(server_id).or_default().push(name);
            }

            for (server_id, name) in &server_names {
                if let Some(players) = players_by_server.get(server_id) {
                    message_lines.push(format!("**{} ({})**", name, players.len()));
                    for p in players {
                        message_lines.push(format!("• {}", p));
                    }
                    message_lines.push("".to_string());
                }
            }
        }

        let content = message_lines.join("\n");
        let payload = json!({
            "content": content
        });

        self.update_discord_message(
            &config.player_list_channel_id,
            &config.player_list_message_id,
            &payload,
            "player_list",
        )
        .await
    }

    async fn update_discord_message(
        &self,
        channel_id: &str,
        message_id: &str,
        payload: &serde_json::Value,
        msg_type: &str,
    ) -> Result<(), String> {
        let (bot_token, cluster_id) = {
            let config_guard = lock_with_diag(&self.config, "ASE", "config").await;
            if let Some(c) = config_guard.as_ref() {
                (c.bot_token.clone(), c.cluster_id)
            } else {
                return Err("No config".to_string());
            }
        };

        let is_server_list = msg_type == "server_list";
        if message_id.is_empty() {
            let new_id = match self
                .send_discord_message(channel_id, &bot_token, payload)
                .await
            {
                Ok(id) => id,
                Err(e) => {
                    self.health.record_dashboard_target(msg_type, "error");
                    return Err(e);
                }
            };
            let svc_db = self.clone();
            let id_save = new_id.clone();
            let _ = run_db_blocking("ASE", "save_message_id_to_db", move || {
                svc_db.save_message_id_to_db(cluster_id, is_server_list, &id_save);
            })
            .await;
            self.update_in_memory_message_id(msg_type, &new_id).await;
            self.health.record_dashboard_target(msg_type, "created");
            let _ = self.app_handle.emit(
                "discord-dashboard-message-updated",
                json!({
                    "cluster_id": cluster_id,
                    "is_ase": true,
                    "msg_type": msg_type,
                    "message_id": new_id,
                }),
            );
            log::info!(
                "📊 [ASE Discord] Created {} message {} in channel {} (cluster {})",
                msg_type,
                new_id,
                channel_id,
                cluster_id
            );
        } else if let Err(err) = self
            .edit_discord_message(channel_id, message_id, &bot_token, payload)
            .await
        {
            log::warn!(
                "⚠️ Failed to edit ASE Discord message ({}, channel={}, message={}): {}",
                msg_type,
                channel_id,
                message_id,
                err.display_sanitized()
            );
            self.health.record_error(err.category());
            // Only create a replacement message when Discord confirms the old message no longer exists (404).
            if err.is_not_found() {
                let new_id = match self
                    .send_discord_message(channel_id, &bot_token, payload)
                    .await
                {
                    Ok(id) => id,
                    Err(e) => {
                        self.health.record_dashboard_target(msg_type, "error");
                        return Err(e);
                    }
                };
                let svc_db = self.clone();
                let id_save = new_id.clone();
                let _ = run_db_blocking("ASE", "save_message_id_to_db", move || {
                    svc_db.save_message_id_to_db(cluster_id, is_server_list, &id_save);
                })
                .await;
                self.update_in_memory_message_id(msg_type, &new_id).await;
                self.health.record_dashboard_target(msg_type, "created");
                let _ = self.app_handle.emit(
                    "discord-dashboard-message-updated",
                    json!({
                        "cluster_id": cluster_id,
                        "is_ase": true,
                        "msg_type": msg_type,
                        "message_id": new_id,
                    }),
                );
                log::info!(
                    "📊 [ASE Discord] Replaced missing {} message {} -> {} in channel {} (cluster {})",
                    msg_type,
                    message_id,
                    new_id,
                    channel_id,
                    cluster_id
                );
            } else if err.is_rate_limited() {
                self.health.record_dashboard_target(msg_type, "rate_limited");
                if let Some(delay) = err.retry_after().filter(|d| *d <= Duration::from_secs(5)) {
                    tokio::time::sleep(delay).await;
                    if let Err(retry_err) = self
                        .edit_discord_message(channel_id, message_id, &bot_token, payload)
                        .await
                    {
                        self.health.record_dashboard_target(msg_type, "rate_limited");
                        return Err(retry_err.display_sanitized());
                    }
                    self.health.record_dashboard_target(msg_type, "edited");
                    log::info!(
                        "📊 [ASE Discord] Edited {} message {} in channel {} after rate-limit retry",
                        msg_type,
                        message_id,
                        channel_id
                    );
                    return Ok(());
                }
                return Err(err.display_sanitized());
            } else {
                self.health.record_dashboard_target(msg_type, "error");
                return Err(err.display_sanitized());
            }
        } else {
            self.health.record_dashboard_target(msg_type, "edited");
            log::info!(
                "📊 [ASE Discord] Edited {} message {} in channel {} (cluster {})",
                msg_type,
                message_id,
                channel_id,
                cluster_id
            );
        }
        Ok(())
    }

    /// Update in-memory message ID so subsequent loop iterations use message.edit()
    async fn update_in_memory_message_id(&self, msg_type: &str, new_id: &str) {
        let mut config_guard = lock_with_diag(&self.config, "ASE", "config").await;
        if let Some(cfg) = config_guard.as_mut() {
            if msg_type == "server_list" {
                cfg.server_list_message_id = new_id.to_string();
            } else {
                cfg.player_list_message_id = new_id.to_string();
            }
        }
    }

    /// Helper to save message ID to database using static SQL (sync, call via run_db_blocking)
    fn save_message_id_to_db(&self, cluster_id: i64, is_server_list: bool, new_id: &str) {
        let Some(state) = self.app_handle.try_state::<AppState>() else {
            return;
        };
        if let Ok(db) = state.db.lock() {
            if let Ok(conn) = db.get_connection() {
                let sql = if is_server_list {
                    "UPDATE ase_discord_bridge_config SET server_list_message_id = ?1 WHERE cluster_id = ?2"
                } else {
                    "UPDATE ase_discord_bridge_config SET player_list_message_id = ?1 WHERE cluster_id = ?2"
                };
                if let Err(e) = conn.execute(sql, params![new_id, cluster_id]) {
                    log::error!(
                        "❌ [ASE Discord] Failed to persist {} message ID {} for cluster {}: {}",
                        if is_server_list { "server_list" } else { "player_list" },
                        new_id,
                        cluster_id,
                        e
                    );
                }
            };
        };
    }

    /// Save a sent Discord message hash to the DB to prevent echo across restarts
    fn save_sent_message_to_db(&self, cluster_id: i64, message_hash: &str, excerpt: &str) {
        // Best-effort save: keep the DB lock scoped inside this block so it drops promptly
        if let Some(state) = self.app_handle.try_state::<AppState>() {
            if let Ok(db_guard) = state.db.lock() {
                if let Ok(conn) = db_guard.get_connection() {
                    let _ = conn.execute(
                        "INSERT INTO ase_discord_sent_messages (cluster_id, message_hash, excerpt) VALUES (?1, ?2, ?3)",
                        params![cluster_id, message_hash, excerpt],
                    );
                    // Optionally prune old messages (keep recent 1000)
                    let _ = conn.execute(
                        "DELETE FROM ase_discord_sent_messages WHERE id NOT IN (SELECT id FROM ase_discord_sent_messages ORDER BY created_at DESC LIMIT 1000)",
                        [],
                    );
                }
            }
        }
    }

    /// Check whether a recent message with the same hash exists within `window_seconds`
    fn recent_message_exists(&self, cluster_id: i64, message_hash: &str, window_seconds: i64) -> Result<bool, String> {
        // Limit scope of DB guard so borrow doesn't live too long
        let count: i64 = {
            let state = self.app_handle.state::<AppState>();
            let db_guard = match state.db.lock() {
                Ok(g) => g,
                Err(e) => return Err(e.to_string()),
            };
            let conn = match db_guard.get_connection() {
                Ok(c) => c,
                Err(e) => return Err(e.to_string()),
            };
            let modifier = format!("-{} seconds", window_seconds);
            let sql = "SELECT COUNT(1) FROM ase_discord_sent_messages WHERE cluster_id = ?1 AND message_hash = ?2 AND created_at > datetime('now', ?3)";
            match conn.query_row(sql, params![cluster_id, message_hash, modifier], |row| row.get(0)) {
                Ok(c) => c,
                Err(e) => return Err(e.to_string()),
            }
        };

        Ok(count > 0)
    }

    /// Fetch servers for a cluster (sync helper to avoid non-Send across await)
    fn fetch_cluster_servers(&self, cluster_id: i64) -> Result<Vec<ClusterServerInfo>, String> {
        let state = self.app_handle.state::<AppState>();
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        let mut stmt = conn.prepare(
            "SELECT id, name, status, max_players, last_started FROM ase_servers WHERE cluster_id = ?1"
        ).map_err(|e| e.to_string())?;

        let servers = stmt
            .query_map([cluster_id], |row| {
                Ok(ClusterServerInfo {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    status: row.get(2)?,
                    max_players: row.get(3)?,
                    last_started: row.get(4)?,
                })
            })
            .map_err(|e| e.to_string())?
            .filter_map(|r| r.ok())
            .collect();

        Ok(servers)
    }

    /// Fetch server id->name map for a cluster (sync helper)
    fn fetch_server_names(&self, cluster_id: i64) -> Result<HashMap<i64, String>, String> {
        let state = self.app_handle.state::<AppState>();
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT id, name FROM ase_servers WHERE cluster_id = ?1")
            .map_err(|e| e.to_string())?;

        let map = stmt
            .query_map([cluster_id], |row| {
                Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|e| e.to_string())?
            .filter_map(|r| r.ok())
            .collect();

        Ok(map)
    }

    async fn send_discord_message(
        &self,
        channel_id: &str,
        token: &str,
        payload: &serde_json::Value,
    ) -> Result<String, String> {
        let url = format!(
            "{}/channels/{}/messages",
            self.api_base_url.trim_end_matches('/'),
            channel_id
        );

        let response = self
            .http_client
            .post(&url)
            .header("Authorization", format!("Bot {}", token))
            .header("Content-Type", "application/json")
            .json(payload)
            .send()
            .await
            .map_err(|e| {
                self.health.record_error("network_error");
                redact_secrets(&e.to_string(), &[token])
            })?;

        if response.status().is_success() {
            let json: serde_json::Value = response.json().await.map_err(|e| e.to_string())?;
            let id = json["id"].as_str().ok_or("No ID in response")?.to_string();
            Ok(id)
        } else {
            let status = response.status();
            let retry_hdr = response
                .headers()
                .get("Retry-After")
                .and_then(|v| v.to_str().ok())
                .map(ToOwned::to_owned);
            let body = response.text().await.unwrap_or_default();
            let err = classify_http_status(status, retry_hdr.as_deref(), &body, token);
            self.health.record_error(err.category());
            Err(err.display_sanitized())
        }
    }

    async fn edit_discord_message(
        &self,
        channel_id: &str,
        message_id: &str,
        token: &str,
        payload: &serde_json::Value,
    ) -> Result<(), bridge_core::DiscordHttpError> {
        let url = format!(
            "{}/channels/{}/messages/{}",
            self.api_base_url.trim_end_matches('/'),
            channel_id,
            message_id
        );

        // Use PATCH for editing
        let response = self
            .http_client
            .patch(&url)
            .header("Authorization", format!("Bot {}", token))
            .header("Content-Type", "application/json")
            .json(payload)
            .send()
            .await
            .map_err(|e| bridge_core::DiscordHttpError::Network(redact_secrets(&e.to_string(), &[token])))?;

        if response.status().is_success() {
            Ok(())
        } else {
            let status = response.status();
            let retry_hdr = response
                .headers()
                .get("Retry-After")
                .and_then(|v| v.to_str().ok())
                .map(ToOwned::to_owned);
            let body = response.text().await.unwrap_or_default();
            Err(classify_http_status(status, retry_hdr.as_deref(), &body, token))
        }
    }

    /// True only when the unified ASA gateway is actively managing the exact same bot token.
    pub fn is_duplicate_gateway(unified_token: &str, ase_token: &str, unified_gateway_running: bool) -> bool {
        let u = unified_token.trim();
        let a = ase_token.trim();
        unified_gateway_running && !u.is_empty() && u == a
    }

    /// Check if running
    pub fn is_running(&self) -> bool {
        self.running.load(Ordering::Relaxed)
    }

    /// Check if Discord Gateway is running
    pub fn is_gateway_running(&self) -> bool {
        self.gateway_running.load(Ordering::Relaxed)
    }

    /// Non-blocking status snapshot safe to call even if `config` mutex or network is blocked.
    pub fn get_status_snapshot(&self) -> DiscordBridgeStatus {
        let snap = self.health.snapshot();
        DiscordBridgeStatus {
            is_running: snap.is_running,
            gateway_connected: snap.gateway_connected,
            uptime_seconds: snap.uptime_seconds,
            commands_processed: snap.commands_processed,
            last_command: snap.last_command,
            last_command_user: snap.last_command_user,
            last_command_time: snap.last_command_time,
            recent_commands: Vec::new(),
            lifecycle_state: snap.lifecycle_state,
            config_available: snap.config_available,
            last_successful_dashboard_refresh: snap.last_successful_dashboard_refresh,
            last_gateway_event: snap.last_gateway_event,
            last_error_category: snap.last_error_category,
            pending_command_count: snap.pending_command_count,
            active_worker_count: snap.active_worker_count,
            reconnect_count: snap.reconnect_count,
            server_list_last_result: snap.server_list_last_result,
            server_list_last_updated: snap.server_list_last_updated,
            player_list_last_result: snap.player_list_last_result,
            player_list_last_updated: snap.player_list_last_updated,
        }
    }

    /// Get active bridge status snapshot (never touches config mutex or network).
    pub async fn get_status(&self) -> DiscordBridgeStatus {
        let mut status = self.get_status_snapshot();
        let command_log = lock_with_diag(&self.command_log, "ASE", "command_log").await;
        status.recent_commands = command_log.iter().rev().take(10).cloned().collect();
        status
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_rate_limiter() {
        let mut limiter = RateLimiter::new(2, 10);

        assert!(limiter.is_allowed("user1"));
        assert!(limiter.is_allowed("user1"));
        assert!(!limiter.is_allowed("user1")); // Third message blocked

        assert!(limiter.is_allowed("user2")); // Different user ok
    }

    #[test]
    fn test_message_format() {
        let formatted = AseDiscordBridgeService::format_for_game("TestUser", "Hello world");
        assert_eq!(formatted, "[Discord] TestUser: Hello world");
    }

    #[test]
    fn is_duplicate_allows_distinct_bot_tokens() {
        // Distinct bot tokens must BOTH run even when ASA gateway is active
        assert!(!AseDiscordBridgeService::is_duplicate_gateway("asa-token-1", "ase-token-2", true));
        // Empty ASA token must not block ASE bot
        assert!(!AseDiscordBridgeService::is_duplicate_gateway("", "ase-token-2", true));
        // Same token while ASA gateway is stopped must allow ASE bot
        assert!(!AseDiscordBridgeService::is_duplicate_gateway("same-token", "same-token", false));
        // Exact same token while ASA gateway is actively running skips duplicate gateway
        assert!(AseDiscordBridgeService::is_duplicate_gateway("same-token", "same-token", true));
    }
}

