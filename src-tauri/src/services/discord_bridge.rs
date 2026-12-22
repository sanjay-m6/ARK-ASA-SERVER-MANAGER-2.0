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
    Client as SerenityClient, Command, CommandOptionType,
    Context, CreateCommand, CreateCommandOption, CreateEmbed, CreateEmbedFooter,
    CreateMessage, EventHandler as SerenityEventHandler, GatewayIntents, Interaction, Message, Ready,
    ShardManager,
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
pub struct DiscordBridgeConfig {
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

impl BridgeConfigView for DiscordBridgeConfig {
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

impl Default for DiscordBridgeConfig {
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
use tauri::{AppHandle, Manager, Emitter};

/// Helper to render an ASCII/Unicode progress bar
pub fn render_bar(percentage: f64, width: usize) -> String {
    let pct = percentage.clamp(0.0, 100.0);
    let filled = ((pct / 100.0) * width as f64).round() as usize;
    let filled = filled.min(width);
    let empty = width.saturating_sub(filled);
    let bar: String = format!("{}{}", "▰".repeat(filled), "▱".repeat(empty));
    bar
}

/// Server info for cluster display
struct ClusterServerInfo {
    id: i64,
    name: String,
    status: String,
    max_players: i32,
    last_started: Option<String>,
}

fn build_server_select_options(
    servers: &[ClusterServerInfo],
    player_counts: &HashMap<i64, i32>,
) -> Vec<serde_json::Value> {
    servers
        .iter()
        .take(25)
        .map(|s| {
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
            let label: String = format!("Server #{}: {}", s.id, s.name)
                .chars()
                .take(100)
                .collect();
            let desc_opt: String = format!(
                "{} {} | Players: {}/{}",
                status_icon, status_text, player_count, s.max_players
            )
            .chars()
            .take(100)
            .collect();
            json!({
                "label": label,
                "value": s.id.to_string(),
                "description": desc_opt
            })
        })
        .collect()
}

/// Gateway Handler with AppHandle access
struct GatewayHandler {
    app_handle: AppHandle,
    config: Arc<Mutex<Option<DiscordBridgeConfig>>>,
    commands_processed: Arc<AtomicU64>,
    command_log: Arc<Mutex<Vec<DiscordCommandLog>>>,
    rate_limiter: crate::services::discord::rate_limit::RateLimiter,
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
            let cfg = lock_with_diag(&self.config, "ASA", "config").await;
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
                "Discord command from '{}' denied: no admin/moderator roles configured. Configure Discord bot roles in settings to enable commands.",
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
            let mut log = lock_with_diag(&self.command_log, "ASA", "command_log").await;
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
            log::info!("ℹ️ Ignoring stale ASA Discord ready event (gen {})", self.my_gen);
            return;
        }
        self.lifecycle
            .set_gateway_state_if_current(self.my_gen, BridgeLifecycleState::Connected);
        self.health.record_gateway_event();
        self.health.clear_error();
        log::info!("🟢 Discord bot '{}' is now ONLINE (gen {})", ready.user.name, self.my_gen);

        let commands = vec![
            CreateCommand::new("setup")
                .description("Auto-create channels & configure Discord integration for ARK Server Manager"),
            CreateCommand::new("status")
                .description("Get live status and resource health of all cluster servers"),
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
                .description("Update a server with SteamCMD")
                .add_option(
                    CreateCommandOption::new(CommandOptionType::Integer, "server_id", "The ID of the server to update")
                        .required(true)
                ),
            CreateCommand::new("backup")
                .description("Create an instant backup of a server")
                .add_option(
                    CreateCommandOption::new(CommandOptionType::Integer, "server_id", "The ID of the server to backup")
                        .required(true)
                ),
            CreateCommand::new("rcon")
                .description("Execute an RCON console command on a server")
                .add_option(
                    CreateCommandOption::new(CommandOptionType::Integer, "server_id", "The ID of the target server")
                        .required(true)
                )
                .add_option(
                    CreateCommandOption::new(CommandOptionType::String, "command", "The RCON command string (e.g. SaveWorld)")
                        .required(true)
                ),
            CreateCommand::new("players").description("List all online players across servers"),
            CreateCommand::new("player")
                .description("Inspect player statistics, tribe, and playtime history")
                .add_option(
                    CreateCommandOption::new(CommandOptionType::String, "query", "Player character name or Steam/EOS ID")
                        .required(true)
                ),
            CreateCommand::new("link")
                .description("Link your Discord account to your Steam/EOS ID")
                .add_option(
                    CreateCommandOption::new(CommandOptionType::String, "steam_id", "Your Steam ID (765611...) or EOS ID")
                        .required(true)
                ),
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
            CreateCommand::new("whitelist")
                .description("Add a player to the server whitelist")
                .add_option(
                    CreateCommandOption::new(CommandOptionType::String, "steam_id", "The Steam/EOS ID of the player")
                        .required(true)
                )
                .add_option(
                    CreateCommandOption::new(CommandOptionType::String, "player_name", "Optional player character/display name")
                        .required(false)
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
            Interaction::Modal(m) => m.id.to_string(),
            _ => return,
        };
        if !self.command_executor.try_claim_interaction(&interaction_id) {
            log::debug!("Skipping duplicate Discord interaction {}", interaction_id);
            return;
        }

        let app_handle = self.app_handle.clone();
        let config = self.config.clone();
        let rate_limiter = self.rate_limiter.clone();
        let executor = self.command_executor.clone();
        let is_read = matches!(
            &interaction,
            Interaction::Command(c) if matches!(c.data.name.as_str(), "status" | "players" | "player")
        ) || matches!(
            &interaction,
            Interaction::Component(c) if matches!(c.data.custom_id.as_str(), "cluster_refresh" | "select_server_dashboard")
        );

        let Some(permit) = (if is_read {
            executor.try_acquire_read()
        } else {
            executor.try_acquire_dispatch()
        }) else {
            log::warn!("[DiscordDiag] bridge=ASA event=interaction_rejected_busy id={}", interaction_id);
            let http = ctx.http.clone();
            tauri::async_runtime::spawn(async move {
                let busy_msg = serenity::all::CreateInteractionResponse::Message(
                    serenity::all::CreateInteractionResponseMessage::new()
                        .content("⏳ Bot is currently busy handling other requests. Please try again in a moment.")
                        .ephemeral(true),
                );
                let _ = tokio::time::timeout(Duration::from_secs(3), async move {
                    match interaction {
                        Interaction::Command(c) => { let _ = c.create_response(&http, busy_msg).await; }
                        Interaction::Component(c) => { let _ = c.create_response(&http, busy_msg).await; }
                        Interaction::Modal(m) => { let _ = m.create_response(&http, busy_msg).await; }
                        _ => {}
                    }
                })
                .await;
            });
            return;
        };

        let health = self.health.clone();
        health.inc_active();
        tauri::async_runtime::spawn(async move {
            let _permit = permit;
            match interaction {
                Interaction::Command(command) => {
                    crate::services::discord::commands::CommandHandler::handle(
                        &ctx,
                        &command,
                        &app_handle,
                        &config,
                        &rate_limiter,
                    ).await;
                }
                Interaction::Component(component) => {
                    crate::services::discord::components::ComponentHandler::handle_component(
                        &ctx,
                        &component,
                        &app_handle,
                        &config,
                        &rate_limiter,
                    ).await;
                }
                Interaction::Modal(modal) => {
                    crate::services::discord::components::ComponentHandler::handle_modal(
                        &ctx,
                        &modal,
                        &app_handle,
                        &config,
                    ).await;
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
            let cfg = lock_with_diag(&self.config, "ASA", "config").await;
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
            let service = state.discord_bridge.clone();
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
                let formatted = DiscordBridgeService::format_for_game(&msg.author.name, &msg.content);
                let svc_for_db = service.clone();
                let servers = match run_db_blocking("ASA", "relay_fetch_servers", move || {
                    svc_for_db.fetch_cluster_servers(cluster_id)
                })
                .await
                .and_then(|r| r)
                {
                    Ok(s) => s,
                    Err(e) => {
                        log::error!("Failed to fetch cluster servers for Discord relay: {}", e);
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
                    .map(|s| s.id)
                    .collect();

                run_bounded_fanout(online_ids, MAX_RELAY_BROADCAST_CONCURRENCY, |server_id| {
                    let rcon = rcon_base.clone();
                    let msg_content = formatted.clone();
                    async move {
                        if let Err(e) = rcon.broadcast(server_id, &msg_content).await {
                            log::error!("Failed to relay Discord message to server {}: {}", server_id, e);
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
                let servers = match run_db_blocking("ASA", "prefix_status_query", move || {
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
                    let current_status: Option<String> = run_db_blocking("ASA", "prefix_start_check", move || {
                        let state = ah_chk.try_state::<AppState>()?;
                        let locked = state.db.lock().ok()?;
                        let db = locked;
                        let conn = db.get_connection().ok()?;
                        conn.query_row("SELECT status FROM servers WHERE id = ?1", [id], |row| row.get::<_, String>(0)).ok()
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
                            .run_mutating("ASA", "!start", Some(id), move |_corr| async move {
                                crate::commands::server::start_server(app, id, false).await
                            })
                            .await
                            .and_then(|r| r);
                        match res {
                            Ok(_) => { let _ = channel_id.send_message(&http, CreateMessage::new().embed(build_embed("✅ Server Started", &format!("Server `{}` started successfully.", id), 0x22C55E))).await; }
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
                            .run_mutating("ASA", "!stop", Some(id), move |_corr| async move {
                                let state = app.state::<AppState>();
                                crate::commands::server::stop_server(state, id).await
                            })
                            .await
                            .and_then(|r| r);
                        match res {
                            Ok(_) => { let _ = channel_id.send_message(&http, CreateMessage::new().embed(build_embed("✅ Server Stopped", &format!("Server `{}` stopped.", id), 0x22C55E))).await; }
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
                            .run_mutating("ASA", "!restart", Some(id), move |_corr| async move {
                                let state = app.state::<AppState>();
                                crate::commands::server::restart_server(state, id, None).await
                            })
                            .await
                            .and_then(|r| r);
                        match res {
                            Ok(_) => { let _ = channel_id.send_message(&http, CreateMessage::new().embed(build_embed("✅ Server Restarted", &format!("Server `{}` restarted.", id), 0x22C55E))).await; }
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
                            .run_mutating("ASA", "!update", Some(id), move |_corr| async move {
                                let state = app.state::<AppState>();
                                crate::commands::server::update_server(app.clone(), state, id).await
                            })
                            .await
                            .and_then(|r| r);
                        match res {
                            Ok(_) => {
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
                            .run_mutating("ASA", "!broadcast", Some(server_id), move |_corr| async move {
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
                            .run_mutating("ASA", "!kick", Some(server_id), move |_corr| async move {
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
    let mut servers = Vec::new();

    if let Ok(mut stmt) = conn.prepare("SELECT id, name, status FROM servers") {
        if let Ok(rows) = stmt.query_map([], |row| {
            Ok(ClusterServerInfo {
                id: row.get(0)?,
                name: row.get(1)?,
                status: row.get(2)?,
                max_players: 0, // Not needed for simple list
                last_started: None,
            })
        }) {
            for s in rows.filter_map(|r| r.ok()) {
                servers.push(s);
            }
        }
    }

    if let Ok(mut stmt) = conn.prepare("SELECT id, name, status FROM ase_servers") {
        if let Ok(rows) = stmt.query_map([], |row| {
            Ok(ClusterServerInfo {
                id: row.get(0)?,
                name: row.get(1)?,
                status: row.get(2)?,
                max_players: 0,
                last_started: None,
            })
        }) {
            for s in rows.filter_map(|r| r.ok()) {
                servers.push(s);
            }
        }
    }

    Ok(servers)
}

/// Discord Bridge Service
#[derive(Clone)]
pub struct DiscordBridgeService {
    app_handle: AppHandle,
    player_intelligence: Arc<PlayerIntelligenceService>,
    http_client: Client,
    api_base_url: String,
    config: Arc<Mutex<Option<DiscordBridgeConfig>>>,
    running: Arc<AtomicBool>,
    pub gateway_running: Arc<AtomicBool>,
    gateway_generation: Arc<AtomicU64>,
    pub rate_limiter: Arc<Mutex<RateLimiter>>,
    pub rate_limiter_service: crate::services::discord::rate_limit::RateLimiter,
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

impl DiscordBridgeService {
    pub fn new(app_handle: AppHandle, player_intelligence: Arc<PlayerIntelligenceService>) -> Self {
        let running = Arc::new(AtomicBool::new(false));
        let gateway_running = Arc::new(AtomicBool::new(false));
        let gateway_generation = Arc::new(AtomicU64::new(0));
        let commands_processed = Arc::new(AtomicU64::new(0));
        let health = BridgeHealthState::new(
            "ASA",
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
            rate_limiter_service: crate::services::discord::rate_limit::RateLimiter::new(),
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
    pub async fn configure(&self, config: DiscordBridgeConfig) {
        publish_config_snapshot(&self.config, "ASA", Some(&self.health), config).await;
    }

    /// Get current configuration
    pub async fn get_config(&self) -> Option<DiscordBridgeConfig> {
        let cfg = lock_with_diag(&self.config, "ASA", "config").await;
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
            log::error!("[Discord] Invalid notifications channel ID: {}", config.notifications_channel_id);
            return;
        }

        let payload = json!({ "embeds": [embed.to_json()] });
        if let Err(e) = self
            .send_discord_message(&config.notifications_channel_id, &config.bot_token, &payload)
            .await
        {
            log::error!("[Discord] Failed to send bot notification: {}", e);
        }
    }

    fn parse_config_row(row: &rusqlite::Row) -> rusqlite::Result<DiscordBridgeConfig> {
        let admin_roles_json: Option<String> = row.get(16)?;
        let mod_roles_json: Option<String> = row.get(17)?;

        let admin_role_ids = admin_roles_json
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();

        let moderator_role_ids = mod_roles_json
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();

        let interval: u64 = row.get::<_, Option<i64>>(27)?.unwrap_or(60) as u64;

        Ok(DiscordBridgeConfig {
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
    }

    /// Load the first enabled bridge config from the database.
    /// Used at startup to auto-load config without waiting for a frontend call.
    pub fn load_config_from_db(&self) -> Option<DiscordBridgeConfig> {
        use tauri::Manager;
        let state = self.app_handle.try_state::<crate::AppState>()?;
        let db = state.db.lock().ok()?;
        let conn = db.get_connection().ok()?;

        // ASA discord_bridge loads exclusively from discord_bridge_config (ASE uses ase_discord_bridge_config)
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
             FROM discord_bridge_config WHERE enabled = 1 LIMIT 1",
            [],
            Self::parse_config_row,
        ).ok()
    }

    /// Load rate limit configuration for a cluster from the database
    pub fn load_rate_limit_config(&self, cluster_id: i64) -> Option<(usize, u64)> {
        let state = self.app_handle.try_state::<crate::AppState>()?;
        let db = state.db.lock().ok()?;
        let conn = db.get_connection().ok()?;

        if let Ok(res) = conn.query_row(
            "SELECT max_messages_per_window, window_seconds FROM discord_rate_limits WHERE cluster_id = ?1 AND enabled = 1",
            [cluster_id],
            |row| {
                let max_msgs: i32 = row.get(0)?;
                let window: i32 = row.get(1)?;
                Ok((max_msgs as usize, window as u64))
            },
        ) {
            return Some(res);
        }

        conn.query_row(
            "SELECT max_messages_per_window, window_seconds FROM ase_discord_rate_limits WHERE cluster_id = ?1 AND enabled = 1",
            [cluster_id],
            |row| {
                let max_msgs: i32 = row.get(0)?;
                let window: i32 = row.get(1)?;
                Ok((max_msgs as usize, window as u64))
            },
        ).ok()
    }

    /// Test Discord connection by fetching channel info (releases config lock before network I/O)
    pub async fn test_connection(&self) -> Result<String, String> {
        let (bot_token, channel_id) = snapshot_test_credentials(&self.config, "ASA").await?;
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
            "ASA",
            server_name,
            player_name,
            message,
            move |cluster_id, hash_b64, excerpt| async move {
                let _ = run_db_blocking("ASA", "save_sent_message_to_db", move || {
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
            "ASA",
            author_id,
            message_id,
            content,
            is_bot,
            move |cluster_id, hash_b64| async move {
                run_db_blocking("ASA", "recent_message_exists", move || {
                    this_db
                        .recent_message_exists(cluster_id, &hash_b64, 60)
                        .unwrap_or(false)
                })
                .await
                .unwrap_or(false)
            },
            move |uid| async move {
                let mut limiter = lock_with_diag(&limiter_arc, "ASA", "rate_limiter").await;
                limiter.is_allowed(&uid)
            },
        )
        .await
    }

    /// Format a Discord message for in-game display
    pub fn format_for_game(username: &str, message: &str) -> String {
        let msg: String = format!("[Discord] {}: {}", username, message);
        msg
    }

    /// Start the bridge (idempotent: spawns at most one live updates loop and one gateway runner).
    pub fn start(self: Arc<Self>) {
        let Some((my_gen, cancel_rx)) = self.lifecycle.begin_start() else {
            log::info!("🌉 Discord bridge already running, skipping duplicate start");
            return;
        };
        let started_arc = self.started_at.clone();
        tauri::async_runtime::spawn(async move {
            let mut g = started_arc.lock().await;
            *g = Some(Instant::now());
        });

        log::info!("🌉 Discord bridge started (gen {})", my_gen);
        self.spawn_workers(my_gen, cancel_rx);
    }

    /// Atomically restarts the bridge with a new generation, cancelling older workers immediately.
    pub fn restart(self: Arc<Self>) {
        let (new_gen, cancel_rx) = self.lifecycle.begin_restart();
        self.spawn_shard_shutdown(new_gen);
        let started_arc = self.started_at.clone();
        tauri::async_runtime::spawn(async move {
            let mut g = started_arc.lock().await;
            *g = Some(Instant::now());
        });

        log::info!("🔄 Discord bridge restarted (gen {})", new_gen);
        self.spawn_workers(new_gen, cancel_rx);
    }

    fn spawn_workers(self: &Arc<Self>, my_gen: u64, cancel_rx: watch::Receiver<u64>) {
        // Spawn HTTP-based live updates loop
        let service = self.clone();
        let dash_rx = cancel_rx.clone();
        tauri::async_runtime::spawn(async move {
            service.start_live_updates_loop(my_gen, dash_rx).await;
        });

        // Spawn Gateway connection to make bot appear online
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
                log::info!("🔌 Shutting down Discord Gateway shards (stop_gen {})...", stop_gen);
                if tokio::time::timeout(GATEWAY_SHUTDOWN_TIMEOUT, manager.shutdown_all())
                    .await
                    .is_err()
                {
                    log::warn!("⚠️ Discord Gateway shard shutdown timed out after {:?}", GATEWAY_SHUTDOWN_TIMEOUT);
                } else {
                    log::info!("✅ Discord Gateway shards shut down");
                }
            }
        });
    }

    /// Connect to Discord Gateway via serenity with generation-scoped automatic reconnection.
    async fn start_gateway_connection(&self, my_gen: u64, mut cancel_rx: watch::Receiver<u64>) {
        if !self.lifecycle.try_claim_gateway(my_gen) {
            log::info!("🟢 Gateway already connected or generation {} superseded", my_gen);
            return;
        }

        let app_handle = self.app_handle.clone();
        let config_arc = self.config.clone();
        let commands_processed = self.commands_processed.clone();
        let command_log = self.command_log.clone();
        let shard_manager = self.shard_manager.clone();
        let rate_limiter = self.rate_limiter_service.clone();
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
                "ASA",
                Some(&health),
                || async move {
                    run_db_blocking("ASA", "gateway_load_config", move || {
                        ah_cfg
                            .try_state::<AppState>()
                            .and_then(|s| s.discord_bridge.load_config_from_db())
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
                    log::info!("🔌 [Discord] No enabled config with bot token; stopping gateway runner (gen {}).", my_gen);
                    lifecycle.stop_if_current(my_gen, None);
                    break;
                }
            };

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

            log::info!("🔌 Connecting to Discord Gateway (gen {}, attempt {})...", my_gen, attempt + 1);

            match SerenityClient::builder(&token, intents)
                .event_handler(GatewayHandler {
                    app_handle: app_handle.clone(),
                    config: config_arc.clone(),
                    commands_processed: commands_processed.clone(),
                    command_log: command_log.clone(),
                    rate_limiter: rate_limiter.clone(),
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
                        let mut sm = lock_with_diag(&shard_manager, "ASA", "shard_manager").await;
                        *sm = Some((my_gen, client.shard_manager.clone()));
                    }

                    // Serenity manages transient WebSocket resumes internally; only loop if start() exits.
                    match client.start().await {
                        Err(e) => {
                            let err_str = redact_secrets(&format!("{:?}", e), &[&token]);
                            if let Some(fatal) = is_fatal_gateway_error(&err_str) {
                                if fatal == "disallowed_gateway_intents" {
                                    log::error!(
                                        "❌ Discord Gateway error: DisallowedGatewayIntents\n\
                                        ➡️  FIX: Enable 'MESSAGE CONTENT INTENT' in Discord Developer Portal → Bot → Privileged Gateway Intents."
                                    );
                                } else {
                                    log::error!("❌ Discord Gateway authentication failed (not retrying invalid credentials): {}", err_str);
                                }
                                fatal_reason = Some(fatal);
                            } else {
                                log::warn!("⚠️ Discord Gateway connection lost (gen {}): {}", my_gen, err_str);
                                health.record_error("gateway_disconnected");
                            }
                        }
                        Ok(()) => {
                            log::info!("ℹ️ Discord Gateway disconnected cleanly (gen {}).", my_gen);
                        }
                    }

                    // Only clear shard_manager if it still belongs to this generation.
                    {
                        let mut sm = lock_with_diag(&shard_manager, "ASA", "shard_manager").await;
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
                        log::error!("❌ Fatal Discord client build error (not retrying): {}", err_str);
                        fatal_reason = Some(fatal);
                        lifecycle.stop_if_current(my_gen, fatal_reason);
                        break;
                    }
                    health.record_error("gateway_build_failed");
                    log::error!("❌ Failed to build Discord client (gen {}): {}", my_gen, err_str);
                }
            }

            if !lifecycle.is_generation_current(my_gen) {
                break;
            }

            health.increment_reconnect();
            lifecycle.set_gateway_state_if_current(my_gen, BridgeLifecycleState::Reconnecting);
            let delay = compute_backoff_delay(attempt, 5, 60);
            attempt = attempt.saturating_add(1);
            log::info!("⏳ [Discord] Reconnecting gateway (gen {}) in {:.1}s...", my_gen, delay.as_secs_f64());
            if wait_or_cancelled(&mut cancel_rx, my_gen, delay).await {
                break;
            }
        }

        lifecycle.release_gateway(my_gen, fatal_reason);
        log::info!("🔌 Discord Gateway runner terminated (gen {}).", my_gen);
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
        log::info!("🌉 Discord bridge stopped (stop_gen {})", stop_gen);
    }

    /// Explicitly trigger a coalesced refresh of the Discord live status dashboard.
    pub async fn trigger_dashboard_refresh(&self) -> Result<(), String> {
        let config = self.get_config().await.ok_or("No Discord configuration found")?;
        if !config.enabled {
            return Err("Discord bridge is disabled".to_string());
        }

        self.refresh_coordinator
            .run_coalesced("ASA", Some(&self.health), || async {
                let latest = self.get_config().await.unwrap_or_else(|| config.clone());
                if !latest.enabled {
                    return Ok(());
                }
                let mut errs = Vec::new();
                if latest.server_list_enabled && !latest.server_list_channel_id.is_empty() {
                    if let Err(e) = self.update_server_list(&latest).await {
                        log::error!("❌ [ASA Discord] server_list refresh failed: {}", e);
                        errs.push(format!("server_list: {}", e));
                    }
                } else {
                    self.health.record_dashboard_target("server_list", "skipped");
                }
                if latest.player_list_enabled && !latest.player_list_channel_id.is_empty() {
                    if let Err(e) = self.update_player_list(&latest).await {
                        log::error!("❌ [ASA Discord] player_list refresh failed: {}", e);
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
            log::info!("🔄 Discord Live Updates loop skipped (already running or gen {} superseded)", my_gen);
            return;
        }
        log::info!("🔄 Discord Live Updates loop started (gen {})", my_gen);

        let ah_cfg = self.app_handle.clone();
        let active_cfg = bridge_core::load_config_with_fallback(
            &self.config,
            "ASA",
            Some(&self.health),
            || async move {
                run_db_blocking("ASA", "dashboard_load_config", move || {
                    ah_cfg
                        .try_state::<AppState>()
                        .and_then(|s| s.discord_bridge.load_config_from_db())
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
            log::info!("[Discord] Bridge not enabled or missing bot token; stopping idle live updates loop (gen {})", my_gen);
            self.lifecycle.stop_if_current(my_gen, None);
            self.lifecycle.release_dashboard(my_gen);
            return;
        }

        if let Some(loaded) = active_cfg.as_ref() {
            let cid = loaded.cluster_id;
            let svc_rl = self.clone();
            if let Ok(Some((max_msgs, window_secs))) =
                run_db_blocking("ASA", "load_rate_limit_config", move || {
                    svc_rl.load_rate_limit_config(cid)
                })
                .await
            {
                let mut limiter = lock_with_diag(&self.rate_limiter, "ASA", "rate_limiter").await;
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
                        log::error!("❌ Failed to refresh Discord dashboard: {}", e);
                    }
                }
            }

            if wait_or_cancelled(&mut cancel_rx, my_gen, Duration::from_secs(interval_sec)).await {
                break;
            }
        }

        self.lifecycle.release_dashboard(my_gen);
        log::info!("🔄 Discord Live Updates loop terminated (gen {})", my_gen);
    }

    async fn update_server_list(&self, config: &DiscordBridgeConfig) -> Result<(), String> {
        let svc_db = self.clone();
        let cid = config.cluster_id;
        let servers = run_db_blocking("ASA", "update_server_list_db", move || {
            svc_db.fetch_cluster_servers(cid)
        })
        .await??;
        let player_counts = self.player_intelligence.get_player_counts().await;

        // Reuse cached monitoring metrics snapshot (refreshed off-thread with coalescing & TTL).
        let metrics_opt = SystemMetricsCache::global()
            .get_or_refresh(&self.app_handle)
            .await;
        let (cpu_field_val, ram_field_val) = match metrics_opt {
            Some(m) => {
                let stale = if m.is_stale { " *(cached)*" } else { "" };
                (
                    format!("`{}` `{:.1}%`{}", render_bar(m.cpu_usage, 10), m.cpu_usage, stale),
                    format!("`{}` `{:.1}%`{}", render_bar(m.ram_usage, 10), m.ram_usage, stale),
                )
            }
            None => ("`Unavailable`".to_string(), "`Unavailable`".to_string()),
        };

        log::info!("📊 [DiscordBridge] update_server_list for cluster {}: found {} servers", config.cluster_id, servers.len());
        for s in &servers {
            log::info!("   - Server #{}: {} | status: {} | max_players: {}", s.id, s.name, s.status, s.max_players);
        }

        let select_options = build_server_select_options(&servers, &player_counts);
        let mut desc = format!("⏱️ **Live Status Dashboard** • Updated: <t:{}:R>\n\n", chrono::Utc::now().timestamp());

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

            let uptime_str: String = if s.status == "running" || s.status == "online" {
                if let Some(started_at_str) = &s.last_started {
                    if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(started_at_str, "%Y-%m-%d %H:%M:%S") {
                        let started_ts = dt.and_utc().timestamp();
                        let ts_str: String = format!("<t:{}:R>", started_ts);
                        ts_str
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
                "{} **{}** `(#{})`\n└ Status: `{}` | Players: `[ {} / {} ]` | Uptime: {}\n\n",
                status_icon, s.name, s.id, s.status.to_uppercase(), player_count, s.max_players, uptime_str
            ));
        }

        if servers.is_empty() {
            desc.push_str("*No servers configured in this cluster.*\n");
        }

        let mut components = Vec::new();

        // Row 1: Select menu for individual server control if servers exist
        if !select_options.is_empty() {
            components.push(json!({
                "type": 1,
                "components": [
                    {
                        "type": 3,
                        "custom_id": "select_server_dashboard",
                        "placeholder": "🎯 Select a Server for Quick Actions & Controls...",
                        "options": select_options
                    }
                ]
            }));
        }

        // Row 2: Cluster Action Buttons
        components.push(json!({
            "type": 1,
            "components": [
                {
                    "type": 2,
                    "label": "Start All",
                    "style": 3,
                    "custom_id": "cluster_start_all"
                },
                {
                    "type": 2,
                    "label": "Stop All",
                    "style": 4,
                    "custom_id": "cluster_stop_all"
                },
                {
                    "type": 2,
                    "label": "Restart All",
                    "style": 1,
                    "custom_id": "cluster_restart_all"
                },
                {
                    "type": 2,
                    "label": "Update All",
                    "style": 2,
                    "custom_id": "cluster_update_all"
                }
            ]
        }));

        let payload = json!({
            "content": "",
            "embeds": [{
                "title": "🦖 CLUSTER COMMAND CENTER",
                "description": desc,
                "color": 0x3B82F6,
                "fields": [
                    {
                        "name": "💻 Host CPU Usage",
                        "value": cpu_field_val,
                        "inline": true
                    },
                    {
                        "name": "🧠 Host RAM Usage",
                        "value": ram_field_val,
                        "inline": true
                    }
                ],
                "footer": {
                    "text": "ASA Server Manager 2.0 • Realtime Dashboard"
                }
            }],
            "components": components
        });

        self.update_discord_message(
            &config.server_list_channel_id,
            &config.server_list_message_id,
            &payload,
            "server_list",
        )
        .await
    }

    async fn update_player_list(&self, config: &DiscordBridgeConfig) -> Result<(), String> {
        let active_sessions = self.player_intelligence.get_all_active_sessions().await;

        // Fetch server names off-thread to avoid stalling Tokio workers
        let svc_db = self.clone();
        let cid = config.cluster_id;
        let server_names = run_db_blocking("ASA", "update_player_list_names", move || {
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
            let config_guard = lock_with_diag(&self.config, "ASA", "config").await;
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
            let _ = run_db_blocking("ASA", "save_message_id_to_db", move || {
                svc_db.save_message_id_to_db(cluster_id, is_server_list, &id_save);
            })
            .await;
            self.update_in_memory_message_id(msg_type, &new_id).await;
            self.health.record_dashboard_target(msg_type, "created");
            let _ = self.app_handle.emit(
                "discord-dashboard-message-updated",
                json!({
                    "cluster_id": cluster_id,
                    "is_ase": false,
                    "msg_type": msg_type,
                    "message_id": new_id,
                }),
            );
            log::info!(
                "📊 [ASA Discord] Created {} message {} in channel {} (cluster {})",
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
                "⚠️ Failed to edit Discord message ({}, channel={}, message={}): {}",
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
                let _ = run_db_blocking("ASA", "save_message_id_to_db", move || {
                    svc_db.save_message_id_to_db(cluster_id, is_server_list, &id_save);
                })
                .await;
                self.update_in_memory_message_id(msg_type, &new_id).await;
                self.health.record_dashboard_target(msg_type, "created");
                let _ = self.app_handle.emit(
                    "discord-dashboard-message-updated",
                    json!({
                        "cluster_id": cluster_id,
                        "is_ase": false,
                        "msg_type": msg_type,
                        "message_id": new_id,
                    }),
                );
                log::info!(
                    "📊 [ASA Discord] Replaced missing {} message {} -> {} in channel {} (cluster {})",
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
                        "📊 [ASA Discord] Edited {} message {} in channel {} after rate-limit retry",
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
                "📊 [ASA Discord] Edited {} message {} in channel {} (cluster {})",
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
        let mut config_guard = lock_with_diag(&self.config, "ASA", "config").await;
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
                    "UPDATE discord_bridge_config SET server_list_message_id = ?1 WHERE cluster_id = ?2"
                } else {
                    "UPDATE discord_bridge_config SET player_list_message_id = ?1 WHERE cluster_id = ?2"
                };
                if let Err(e) = conn.execute(sql, params![new_id, cluster_id]) {
                    log::error!(
                        "❌ [ASA Discord] Failed to persist {} message ID {} for cluster {}: {}",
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
                        "INSERT INTO discord_sent_messages (cluster_id, message_hash, excerpt) VALUES (?1, ?2, ?3)",
                        params![cluster_id, message_hash, excerpt],
                    );
                    // Optionally prune old messages (keep recent 1000)
                    let _ = conn.execute(
                        "DELETE FROM discord_sent_messages WHERE id NOT IN (SELECT id FROM discord_sent_messages ORDER BY created_at DESC LIMIT 1000)",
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
            let sql = "SELECT COUNT(1) FROM discord_sent_messages WHERE cluster_id = ?1 AND message_hash = ?2 AND created_at > datetime('now', ?3)";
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

        // 1. Try ASA servers (both direct cluster_id and cluster_servers junction table)
        let mut stmt = conn.prepare(
            "SELECT s.id, s.name, s.status, s.max_players, s.last_started 
             FROM servers s 
             WHERE s.cluster_id = ?1 
                OR s.id IN (SELECT server_id FROM cluster_servers WHERE cluster_id = ?1)
             ORDER BY s.id ASC"
        ).map_err(|e| e.to_string())?;

        let mut servers: Vec<ClusterServerInfo> = stmt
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

        if !servers.is_empty() {
            log::info!("🔍 [DiscordBridge] Discovered {} ASA servers for cluster {}", servers.len(), cluster_id);
            return Ok(servers);
        }

        // 2. If no ASA servers found, try ASE servers (both direct cluster_id and ase_cluster_servers junction table)
        // Note: ase_servers does not have last_started column, so we select NULL as last_started
        if let Ok(mut ase_stmt) = conn.prepare(
            "SELECT s.id, s.name, s.status, s.max_players, NULL AS last_started 
             FROM ase_servers s 
             WHERE s.cluster_id = ?1 
                OR CAST(s.cluster_id AS INTEGER) = ?1 
                OR s.id IN (SELECT server_id FROM ase_cluster_servers WHERE cluster_id = ?1)
             ORDER BY s.id ASC"
        ) {
            if let Ok(rows) = ase_stmt.query_map([cluster_id], |row| {
                Ok(ClusterServerInfo {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    status: row.get(2)?,
                    max_players: row.get(3)?,
                    last_started: row.get(4)?,
                })
            }) {
                servers = rows.filter_map(|r| r.ok()).collect();
                if !servers.is_empty() {
                    log::info!("🦖 [DiscordBridge] Discovered {} ASE servers for cluster {}", servers.len(), cluster_id);
                    return Ok(servers);
                }
            }
        }

        log::warn!("⚠️ [DiscordBridge] No servers found for cluster {} (checked both ASA and ASE tables)", cluster_id);
        Ok(servers)
    }

    /// Fetch server id->name map for a cluster (sync helper)
    fn fetch_server_names(&self, cluster_id: i64) -> Result<HashMap<i64, String>, String> {
        let state = self.app_handle.state::<AppState>();
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;

        // 1. Try ASA
        let mut map: HashMap<i64, String> = HashMap::new();
        if let Ok(mut stmt) = conn.prepare(
            "SELECT s.id, s.name FROM servers s 
             WHERE s.cluster_id = ?1 
                OR s.id IN (SELECT server_id FROM cluster_servers WHERE cluster_id = ?1)"
        ) {
            if let Ok(rows) = stmt.query_map([cluster_id], |row| {
                Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
            }) {
                map = rows.filter_map(|r| r.ok()).collect();
            }
        }

        if !map.is_empty() {
            return Ok(map);
        }

        // 2. Try ASE
        if let Ok(mut ase_stmt) = conn.prepare(
            "SELECT s.id, s.name FROM ase_servers s 
             WHERE s.cluster_id = ?1 
                OR CAST(s.cluster_id AS INTEGER) = ?1 
                OR s.id IN (SELECT server_id FROM ase_cluster_servers WHERE cluster_id = ?1)"
        ) {
            if let Ok(rows) = ase_stmt.query_map([cluster_id], |row| {
                Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
            }) {
                map = rows.filter_map(|r| r.ok()).collect();
            }
        }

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
        let command_log = lock_with_diag(&self.command_log, "ASA", "command_log").await;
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
        let formatted = DiscordBridgeService::format_for_game("TestUser", "Hello world");
        assert_eq!(formatted, "[Discord] TestUser: Hello world");
    }

    #[test]
    fn load_config_from_db_accepts_null_message_ids() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE discord_bridge_config (
                cluster_id INTEGER PRIMARY KEY,
                enabled INTEGER DEFAULT 1,
                bot_token TEXT,
                guild_id TEXT,
                channel_id TEXT,
                game_to_discord INTEGER DEFAULT 1,
                discord_to_game INTEGER DEFAULT 1,
                server_list_enabled INTEGER DEFAULT 1,
                server_list_channel_id TEXT,
                server_list_message_id TEXT,
                player_list_enabled INTEGER DEFAULT 1,
                player_list_channel_id TEXT,
                player_list_message_id TEXT,
                show_tribe_names INTEGER DEFAULT 1,
                show_playtime INTEGER DEFAULT 1,
                admin_channel_id TEXT,
                admin_role_ids TEXT,
                moderator_role_ids TEXT,
                notifications_channel_id TEXT,
                notify_player_join_leave INTEGER DEFAULT 1,
                notify_server_crashes INTEGER DEFAULT 1,
                notify_server_recovery INTEGER DEFAULT 1,
                notify_scheduled_restarts INTEGER DEFAULT 1,
                notify_backup_completion INTEGER DEFAULT 1,
                notify_performance_alerts INTEGER DEFAULT 1,
                notify_mod_watchdog INTEGER DEFAULT 1,
                notify_anti_cheat INTEGER DEFAULT 1,
                status_update_interval INTEGER DEFAULT 60
            );
            INSERT INTO discord_bridge_config (cluster_id, enabled, bot_token, guild_id, channel_id, server_list_channel_id, server_list_message_id, player_list_channel_id, player_list_message_id)
            VALUES (1, 1, 'tok', NULL, NULL, '123', NULL, '456', NULL);",
        )
        .unwrap();
        let cfg = conn
            .query_row(
                "SELECT cluster_id, enabled, bot_token, guild_id, channel_id,
                        game_to_discord, discord_to_game,
                        server_list_enabled, server_list_channel_id, server_list_message_id,
                        player_list_enabled, player_list_channel_id, player_list_message_id,
                        show_tribe_names, show_playtime, admin_channel_id,
                        admin_role_ids, moderator_role_ids,
                        notifications_channel_id, notify_player_join_leave, notify_server_crashes,
                        notify_server_recovery, notify_scheduled_restarts, notify_backup_completion,
                        notify_performance_alerts, notify_mod_watchdog, notify_anti_cheat, status_update_interval
                 FROM discord_bridge_config WHERE enabled = 1 LIMIT 1",
                [],
                DiscordBridgeService::parse_config_row,
            )
            .expect("NULL columns from /setup must parse cleanly");
        assert_eq!(cfg.server_list_channel_id, "123");
        assert_eq!(cfg.server_list_message_id, "");
        assert_eq!(cfg.player_list_message_id, "");
        assert_eq!(cfg.guild_id, "");
    }

    #[test]
    fn update_server_list_caps_select_options_at_25() {
        let servers: Vec<ClusterServerInfo> = (1..=30)
            .map(|id| ClusterServerInfo {
                id,
                name: format!("S{}-{}", id, "X".repeat(120)),
                status: "running".to_string(),
                max_players: 70,
                last_started: None,
            })
            .collect();
        let mut counts = HashMap::new();
        counts.insert(1, 5i32);
        let opts = build_server_select_options(&servers, &counts);
        assert_eq!(opts.len(), 25, "Discord select menus allow at most 25 options");
        for opt in &opts {
            assert!(opt["label"].as_str().unwrap().chars().count() <= 100);
            assert!(opt["description"].as_str().unwrap().chars().count() <= 100);
        }
    }
}
