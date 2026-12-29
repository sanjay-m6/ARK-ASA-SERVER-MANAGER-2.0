// Shared concurrency, lifecycle, echo-prevention, metrics, HTTP error classification,
// and bounded command execution primitives for both ASA and ASE Discord bridges.

use base64::Engine;
use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet, VecDeque};
use std::future::Future;
use std::ops::{Deref, DerefMut};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering};
use std::sync::{Arc, OnceLock, Weak};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::sync::{watch, Mutex, OwnedSemaphorePermit, Semaphore};

pub const DEFAULT_DISCORD_API_BASE: &str = "https://discord.com/api/v10";

// Warning thresholds for slow-operation diagnostics
pub const MUTEX_WAIT_WARN_MS: u64 = 250;
pub const MUTEX_HOLD_WARN_MS: u64 = 500;
pub const DASHBOARD_REFRESH_WARN_MS: u64 = 10_000;

// Timeout budgets
pub const DISCORD_CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
pub const DISCORD_HTTP_TIMEOUT: Duration = Duration::from_secs(15);
pub const DASHBOARD_REFRESH_TIMEOUT: Duration = Duration::from_secs(30);
pub const GATEWAY_SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(15);
pub const DB_BLOCKING_ACQUIRE_TIMEOUT: Duration = Duration::from_secs(5);
pub const DB_BLOCKING_EXEC_TIMEOUT: Duration = Duration::from_secs(15);

// Bounded limits
pub const MAX_DB_BLOCKING_CONCURRENCY: usize = 8;
pub const MAX_OUTGOING_ECHO_PER_CLUSTER: usize = 100;
pub const MAX_INCOMING_MSG_DEDUP_PER_CLUSTER: usize = 512;
pub const DEDUP_TTL: Duration = Duration::from_secs(120);
pub const MAX_RECENT_COMMAND_LOGS: usize = 50;
pub const MAX_READ_CONCURRENCY: usize = 16;
pub const MAX_WRITE_CONCURRENCY: usize = 8;
pub const MAX_DISPATCH_CONCURRENCY: usize = 32;
pub const MAX_RELAY_BROADCAST_CONCURRENCY: usize = 4;
pub const MAX_SEEN_INTERACTIONS: usize = 512;
pub const SEEN_INTERACTION_TTL: Duration = Duration::from_secs(60);
pub const SYSTEM_METRICS_TTL: Duration = Duration::from_secs(15);

/// Redacts sensitive credential values from diagnostic strings and error messages.
pub fn redact_secrets(input: &str, secrets: &[&str]) -> String {
    let mut out = input.to_string();
    for secret in secrets {
        let trimmed = secret.trim();
        if trimmed.len() >= 4 {
            out = out.replace(trimmed, "[REDACTED]");
        }
    }
    out
}

/// Builds a shared `reqwest::Client` with bounded connect and request timeouts.
pub fn build_discord_http_client() -> Client {
    Client::builder()
        .connect_timeout(DISCORD_CONNECT_TIMEOUT)
        .timeout(DISCORD_HTTP_TIMEOUT)
        .build()
        .unwrap_or_else(|_| Client::new())
}

/// Lifecycle state for a Discord bridge instance.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BridgeLifecycleState {
    #[default]
    Stopped = 0,
    Starting = 1,
    Connecting = 2,
    Connected = 3,
    Reconnecting = 4,
    Stopping = 5,
    Failed = 6,
}

impl BridgeLifecycleState {
    pub fn from_u8(val: u8) -> Self {
        match val {
            1 => Self::Starting,
            2 => Self::Connecting,
            3 => Self::Connected,
            4 => Self::Reconnecting,
            5 => Self::Stopping,
            6 => Self::Failed,
            _ => Self::Stopped,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Stopped => "stopped",
            Self::Starting => "starting",
            Self::Connecting => "connecting",
            Self::Connected => "connected",
            Self::Reconnecting => "reconnecting",
            Self::Stopping => "stopping",
            Self::Failed => "failed",
        }
    }
}

/// Non-secret health snapshot readable synchronously without acquiring the config mutex
/// or waiting on any network operation.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct BridgeHealthSnapshot {
    pub bridge_type: String,
    pub lifecycle_state: BridgeLifecycleState,
    pub is_running: bool,
    pub gateway_connected: bool,
    pub config_available: bool,
    pub cluster_id: Option<i64>,
    pub guild_id: String,
    pub status_channel_id: String,
    pub player_channel_id: String,
    pub cross_chat_channel_id: String,
    pub alerts_channel_id: String,
    pub admin_channel_id: String,
    pub uptime_seconds: u64,
    pub commands_processed: u64,
    pub last_command: Option<String>,
    pub last_command_user: Option<String>,
    pub last_command_time: Option<String>,
    pub last_successful_dashboard_refresh: Option<String>,
    pub last_gateway_event: Option<String>,
    pub last_error_category: Option<String>,
    pub pending_command_count: u64,
    pub active_worker_count: u64,
    pub reconnect_count: u64,
    pub generation: u64,
    #[serde(default)]
    pub server_list_last_result: Option<String>,
    #[serde(default)]
    pub server_list_last_updated: Option<String>,
    #[serde(default)]
    pub player_list_last_result: Option<String>,
    #[serde(default)]
    pub player_list_last_updated: Option<String>,
}

/// Non-secret metadata cached inside `BridgeCore` whenever configuration changes.
#[derive(Clone, Debug, Default)]
pub struct ConfigMetadata {
    pub cluster_id: i64,
    pub enabled: bool,
    pub guild_id: String,
    pub status_channel_id: String,
    pub player_channel_id: String,
    pub cross_chat_channel_id: String,
    pub alerts_channel_id: String,
    pub admin_channel_id: String,
}

/// Immutable snapshot of relay-related fields extracted from configuration in a short scope.
#[derive(Clone, Debug)]
pub struct RelayConfigSnapshot {
    pub cluster_id: i64,
    pub enabled: bool,
    pub game_to_discord: bool,
    pub discord_to_game: bool,
    pub channel_id: String,
    pub bot_token: String,
}

/// Trait implemented by ASA and ASE bridge config structs so shared relay/snapshot helpers
/// behave identically across both engines.
pub trait BridgeConfigView: Clone + Send + Sync + 'static {
    fn cluster_id(&self) -> i64;
    fn enabled(&self) -> bool;
    fn bot_token(&self) -> &str;
    fn channel_id(&self) -> &str;
    fn game_to_discord(&self) -> bool;
    fn discord_to_game(&self) -> bool;
    fn to_metadata(&self) -> ConfigMetadata;
    fn to_relay_snapshot(&self) -> RelayConfigSnapshot {
        RelayConfigSnapshot {
            cluster_id: self.cluster_id(),
            enabled: self.enabled(),
            game_to_discord: self.game_to_discord(),
            discord_to_game: self.discord_to_game(),
            channel_id: self.channel_id().to_string(),
            bot_token: self.bot_token().to_string(),
        }
    }
}

/// Guard wrapper that emits a structured warning if a Tokio mutex is held longer than
/// `MUTEX_HOLD_WARN_MS`.
pub struct TimedMutexGuard<'a, T> {
    guard: tokio::sync::MutexGuard<'a, T>,
    lock_name: &'static str,
    bridge_type: &'static str,
    acquired_at: Instant,
}

impl<'a, T> Deref for TimedMutexGuard<'a, T> {
    type Target = T;
    fn deref(&self) -> &Self::Target {
        &self.guard
    }
}

impl<'a, T> DerefMut for TimedMutexGuard<'a, T> {
    fn deref_mut(&mut self) -> &mut Self::Target {
        &mut self.guard
    }
}

impl<'a, T> Drop for TimedMutexGuard<'a, T> {
    fn drop(&mut self) {
        let hold_ms = self.acquired_at.elapsed().as_millis() as u64;
        if hold_ms > MUTEX_HOLD_WARN_MS {
            log::warn!(
                "[DiscordDiag] bridge={} lock={} event=slow_mutex_hold hold_ms={} threshold_ms={}",
                self.bridge_type,
                self.lock_name,
                hold_ms,
                MUTEX_HOLD_WARN_MS
            );
        }
    }
}

/// Acquires a Tokio mutex and logs a warning if acquisition wait exceeds `MUTEX_WAIT_WARN_MS`.
pub async fn lock_with_diag<'a, T>(
    mutex: &'a Mutex<T>,
    bridge_type: &'static str,
    lock_name: &'static str,
) -> TimedMutexGuard<'a, T> {
    let start = Instant::now();
    let guard = mutex.lock().await;
    let wait_ms = start.elapsed().as_millis() as u64;
    if wait_ms > MUTEX_WAIT_WARN_MS {
        log::warn!(
            "[DiscordDiag] bridge={} lock={} event=slow_mutex_wait wait_ms={} threshold_ms={}",
            bridge_type,
            lock_name,
            wait_ms,
            MUTEX_WAIT_WARN_MS
        );
    }
    TimedMutexGuard {
        guard,
        lock_name,
        bridge_type,
        acquired_at: Instant::now(),
    }
}

fn db_blocking_semaphore() -> &'static Arc<Semaphore> {
    static SEM: OnceLock<Arc<Semaphore>> = OnceLock::new();
    SEM.get_or_init(|| Arc::new(Semaphore::new(MAX_DB_BLOCKING_CONCURRENCY)))
}

/// Runs a blocking closure under an explicit semaphore and timeout budgets.
pub async fn run_db_blocking_bounded<T, F>(
    sem: &Arc<Semaphore>,
    acquire_timeout: Duration,
    exec_timeout: Duration,
    bridge_type: &'static str,
    op_name: &'static str,
    f: F,
) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> T + Send + 'static,
{
    let queued_at = Instant::now();
    let permit = tokio::time::timeout(acquire_timeout, sem.clone().acquire_owned())
        .await
        .map_err(|_| {
            log::warn!(
                "[DiscordDiag] bridge={} op={} event=db_pool_busy wait_ms={}",
                bridge_type,
                op_name,
                queued_at.elapsed().as_millis()
            );
            format!("Blocking DB worker pool busy for {}", op_name)
        })?
        .map_err(|_| format!("Blocking DB worker pool closed for {}", op_name))?;

    let handle = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let queue_wait_ms = queued_at.elapsed().as_millis() as u64;
        let exec_start = Instant::now();
        let out = f();
        let db_ms = exec_start.elapsed().as_millis() as u64;
        if queue_wait_ms > MUTEX_WAIT_WARN_MS || db_ms > MUTEX_HOLD_WARN_MS {
            log::warn!(
                "[DiscordDiag] bridge={} op={} event=slow_db queue_wait_ms={} db_ms={}",
                bridge_type,
                op_name,
                queue_wait_ms,
                db_ms
            );
        }
        out
    });

    match tokio::time::timeout(exec_timeout, handle).await {
        Ok(Ok(out)) => Ok(out),
        Ok(Err(e)) => Err(format!("Blocking DB worker failed for {}: {}", op_name, e)),
        Err(_) => {
            log::warn!(
                "[DiscordDiag] bridge={} op={} event=db_exec_timeout timeout_ms={}",
                bridge_type,
                op_name,
                exec_timeout.as_millis()
            );
            Err(format!(
                "Blocking DB worker timed out for {} after {:?}",
                op_name, exec_timeout
            ))
        }
    }
}

/// Executes a blocking closure on Tokio's blocking pool with bounded concurrency, timeouts, and duration diagnostics.
pub async fn run_db_blocking<T, F>(
    bridge_type: &'static str,
    op_name: &'static str,
    f: F,
) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> T + Send + 'static,
{
    run_db_blocking_bounded(
        db_blocking_semaphore(),
        DB_BLOCKING_ACQUIRE_TIMEOUT,
        DB_BLOCKING_EXEC_TIMEOUT,
        bridge_type,
        op_name,
        f,
    )
    .await
}

/// Preserves a live DB dashboard message ID when a stale frontend snapshot tries to save
/// an older/empty message ID for the same unchanged channel (unless explicitly reset).
pub fn resolve_preserved_message_id(
    incoming_channel: &str,
    existing_channel: &str,
    incoming_message_id: &str,
    existing_message_id: &str,
    explicit_reset: bool,
) -> String {
    if explicit_reset {
        return String::new();
    }
    let inc_ch = incoming_channel.trim();
    let ext_ch = existing_channel.trim();
    if inc_ch != ext_ch {
        return String::new();
    }
    let ext_msg = existing_message_id.trim();
    let inc_msg = incoming_message_id.trim();
    if !ext_msg.is_empty() && inc_msg != ext_msg {
        return ext_msg.to_string();
    }
    if inc_msg.is_empty() {
        ext_msg.to_string()
    } else {
        inc_msg.to_string()
    }
}

/// Extracts relay credentials/flags once in a short lexical scope and drops the config mutex.
pub async fn snapshot_relay_config<C: BridgeConfigView>(
    config_arc: &Arc<Mutex<Option<C>>>,
    bridge_type: &'static str,
) -> Result<RelayConfigSnapshot, String> {
    let guard = lock_with_diag(config_arc, bridge_type, "config").await;
    let cfg = guard
        .as_ref()
        .ok_or_else(|| "No configuration set".to_string())?;
    Ok(cfg.to_relay_snapshot())
}

/// Extracts `(bot_token, channel_id)` once in a short scope for connection tests.
pub async fn snapshot_test_credentials<C: BridgeConfigView>(
    config_arc: &Arc<Mutex<Option<C>>>,
    bridge_type: &'static str,
) -> Result<(String, String), String> {
    let guard = lock_with_diag(config_arc, bridge_type, "config").await;
    let cfg = guard
        .as_ref()
        .ok_or_else(|| "No configuration set".to_string())?;
    Ok((cfg.bot_token().to_string(), cfg.channel_id().to_string()))
}

/// Reads configuration from memory, releasing the mutex before invoking an async/blocking
/// DB fallback loader, then reacquires briefly to publish only if no newer config arrived.
pub async fn load_config_with_fallback<C, F, Fut>(
    config_arc: &Arc<Mutex<Option<C>>>,
    bridge_type: &'static str,
    health: Option<&BridgeHealthState>,
    loader: F,
) -> Option<C>
where
    C: BridgeConfigView,
    F: FnOnce() -> Fut,
    Fut: Future<Output = Option<C>>,
{
    {
        let guard = lock_with_diag(config_arc, bridge_type, "config").await;
        if let Some(existing) = guard.as_ref() {
            return Some(existing.clone());
        }
    }

    let loaded = loader().await?;

    let chosen = {
        let mut guard = lock_with_diag(config_arc, bridge_type, "config").await;
        if let Some(existing) = guard.as_ref() {
            // Another task published a newer config while we were reading SQLite.
            existing.clone()
        } else {
            *guard = Some(loaded.clone());
            loaded
        }
    };

    if let Some(h) = health {
        h.update_config_metadata(Some(chosen.to_metadata()));
    }
    Some(chosen)
}

/// Publishes an updated config snapshot under a brief lock and updates cached non-secret health metadata.
pub async fn publish_config_snapshot<C: BridgeConfigView>(
    config_arc: &Arc<Mutex<Option<C>>>,
    bridge_type: &'static str,
    health: Option<&BridgeHealthState>,
    config: C,
) {
    let meta = config.to_metadata();
    {
        let mut guard = lock_with_diag(config_arc, bridge_type, "config").await;
        *guard = Some(config);
    }
    if let Some(h) = health {
        h.update_config_metadata(Some(meta));
    }
}

/// Computes a stable SHA-256 base64 digest for normalized relay content.
pub fn normalize_relay_content(content: &str) -> String {
    content.trim().to_string()
}

pub fn hash_relay_content(normalized: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(normalized.as_bytes());
    let digest = hasher.finalize();
    base64::engine::general_purpose::STANDARD.encode(digest)
}

#[derive(Clone, Debug)]
struct OutgoingEchoEntry {
    token: u64,
    formatted_normalized: String,
    hash_b64: String,
    discord_message_id: Option<String>,
    recorded_at: Instant,
}

#[derive(Default)]
struct ClusterEchoState {
    outgoing: VecDeque<OutgoingEchoEntry>,
    incoming_ids: VecDeque<(String, Instant)>,
    incoming_id_set: HashSet<String>,
}

/// Bounded per-cluster, per-direction echo prevention and incoming message deduplication.
/// Uses exact normalized content / SHA-256 hashes and Discord message IDs instead of
/// substring matching so short legitimate human messages are never swallowed.
#[derive(Clone, Default)]
pub struct EchoTracker {
    next_token: Arc<AtomicU64>,
    clusters: Arc<std::sync::Mutex<HashMap<i64, ClusterEchoState>>>,
}

impl EchoTracker {
    pub fn new() -> Self {
        Self::default()
    }

    fn prune_cluster(state: &mut ClusterEchoState, now: Instant) {
        while let Some(front) = state.outgoing.front() {
            if now.duration_since(front.recorded_at) > DEDUP_TTL
                || state.outgoing.len() > MAX_OUTGOING_ECHO_PER_CLUSTER
            {
                state.outgoing.pop_front();
            } else {
                break;
            }
        }
        while state.outgoing.len() > MAX_OUTGOING_ECHO_PER_CLUSTER {
            state.outgoing.pop_front();
        }

        while let Some((id, ts)) = state.incoming_ids.front() {
            if now.duration_since(*ts) > DEDUP_TTL
                || state.incoming_ids.len() > MAX_INCOMING_MSG_DEDUP_PER_CLUSTER
            {
                let removed = id.clone();
                state.incoming_ids.pop_front();
                state.incoming_id_set.remove(&removed);
            } else {
                break;
            }
        }
    }

    /// Pre-registers an outgoing formatted message before HTTP dispatch to beat fast echoes.
    /// Returns `(token, hash_b64)`.
    pub fn register_outgoing_pending(&self, cluster_id: i64, formatted: &str) -> (u64, String) {
        let token = self.next_token.fetch_add(1, Ordering::Relaxed) + 1;
        let normalized = normalize_relay_content(formatted);
        let hash_b64 = hash_relay_content(&normalized);
        let now = Instant::now();

        let mut map = self
            .clusters
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let state = map.entry(cluster_id).or_default();
        Self::prune_cluster(state, now);
        state.outgoing.push_back(OutgoingEchoEntry {
            token,
            formatted_normalized: normalized,
            hash_b64: hash_b64.clone(),
            discord_message_id: None,
            recorded_at: now,
        });
        Self::prune_cluster(state, now);

        (token, hash_b64)
    }

    /// Attaches the Discord-assigned message ID once the outgoing POST succeeds.
    pub fn confirm_outgoing(&self, cluster_id: i64, token: u64, discord_message_id: Option<&str>) {
        if let Some(msg_id) = discord_message_id.filter(|s| !s.trim().is_empty()) {
            let mut map = self
                .clusters
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if let Some(state) = map.get_mut(&cluster_id) {
                if let Some(entry) = state.outgoing.iter_mut().find(|e| e.token == token) {
                    entry.discord_message_id = Some(msg_id.trim().to_string());
                }
            }
        }
    }

    /// Removes a pending outgoing record if HTTP delivery failed so it cannot block future chat.
    pub fn cancel_outgoing(&self, cluster_id: i64, token: u64) {
        let mut map = self
            .clusters
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(state) = map.get_mut(&cluster_id) {
            state.outgoing.retain(|e| e.token != token);
        }
    }

    /// Returns true if an incoming Discord message matches an outgoing message sent by us
    /// (by Discord message ID or exact normalized content/hash) or is a duplicate incoming
    /// Discord message ID.
    pub fn check_echo_or_duplicate(
        &self,
        cluster_id: i64,
        discord_message_id: Option<&str>,
        normalized_content: &str,
        content_hash_b64: &str,
    ) -> bool {
        let now = Instant::now();
        let mut map = self
            .clusters
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let state = map.entry(cluster_id).or_default();
        Self::prune_cluster(state, now);

        if let Some(msg_id) = discord_message_id.map(str::trim).filter(|s| !s.is_empty()) {
            if state.incoming_id_set.contains(msg_id) {
                return true;
            }
            if state
                .outgoing
                .iter()
                .any(|e| e.discord_message_id.as_deref() == Some(msg_id))
            {
                return true;
            }
        }

        // Exact normalized match or exact hash match only (never substring matching).
        state.outgoing.iter().any(|e| {
            e.hash_b64 == content_hash_b64 || e.formatted_normalized == normalized_content
        })
    }

    /// Records an accepted incoming Discord message ID for duplicate suppression across reconnects.
    pub fn record_incoming_id(&self, cluster_id: i64, discord_message_id: Option<&str>) {
        let Some(msg_id) = discord_message_id.map(str::trim).filter(|s| !s.is_empty()) else {
            return;
        };
        let now = Instant::now();
        let mut map = self
            .clusters
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let state = map.entry(cluster_id).or_default();
        Self::prune_cluster(state, now);
        if state.incoming_id_set.insert(msg_id.to_string()) {
            state.incoming_ids.push_back((msg_id.to_string(), now));
            Self::prune_cluster(state, now);
        }
    }

    /// Clears all state (e.g. during tests).
    #[cfg(test)]
    pub fn outgoing_len(&self, cluster_id: i64) -> usize {
        self.clusters
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .get(&cluster_id)
            .map(|s| s.outgoing.len())
            .unwrap_or(0)
    }
}

/// Structured HTTP error categories for Discord REST calls.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DiscordHttpError {
    AuthInvalid(String),
    Forbidden(String),
    NotFound(String),
    RateLimited { retry_after: Duration, detail: String },
    ServerError { status: u16, detail: String },
    Network(String),
    Other { status: u16, detail: String },
}

impl DiscordHttpError {
    pub fn category(&self) -> &'static str {
        match self {
            Self::AuthInvalid(_) => "http_401_auth_invalid",
            Self::Forbidden(_) => "http_403_forbidden",
            Self::NotFound(_) => "http_404_not_found",
            Self::RateLimited { .. } => "http_429_rate_limited",
            Self::ServerError { .. } => "http_5xx_server_error",
            Self::Network(_) => "network_error",
            Self::Other { .. } => "http_other_error",
        }
    }

    pub fn is_not_found(&self) -> bool {
        matches!(self, Self::NotFound(_))
    }

    pub fn is_rate_limited(&self) -> bool {
        matches!(self, Self::RateLimited { .. })
    }

    pub fn is_auth_invalid(&self) -> bool {
        matches!(self, Self::AuthInvalid(_))
    }

    pub fn is_bad_request(&self) -> bool {
        matches!(self, Self::Other { status: 400, .. })
    }

    pub fn retry_after(&self) -> Option<Duration> {
        match self {
            Self::RateLimited { retry_after, .. } => Some(*retry_after),
            _ => None,
        }
    }

    pub fn display_sanitized(&self) -> String {
        match self {
            Self::AuthInvalid(msg) => format!("Discord HTTP 401 (invalid token): {}", msg),
            Self::Forbidden(msg) => format!("Discord HTTP 403 (forbidden): {}", msg),
            Self::NotFound(msg) => format!("Discord HTTP 404 (not found): {}", msg),
            Self::RateLimited { retry_after, detail } => format!(
                "Discord HTTP 429 (rate limited, retry after {:.2}s): {}",
                retry_after.as_secs_f64(),
                detail
            ),
            Self::ServerError { status, detail } => {
                format!("Discord HTTP {} (service error): {}", status, detail)
            }
            Self::Network(msg) => format!("Discord network error: {}", msg),
            Self::Other { status, detail } => format!("Discord API error {}: {}", status, detail),
        }
    }
}

/// Parses a `Retry-After` header or JSON body field into a bounded `Duration`.
pub fn parse_retry_after(header_value: Option<&str>, body: &str) -> Duration {
    let parsed_secs = header_value
        .and_then(|v| v.trim().parse::<f64>().ok())
        .or_else(|| {
            serde_json::from_str::<serde_json::Value>(body)
                .ok()
                .and_then(|v| v.get("retry_after").and_then(|n| n.as_f64()))
        })
        .unwrap_or(2.0);
    let clamped = if parsed_secs.is_finite() {
        parsed_secs.clamp(0.25, 60.0)
    } else {
        2.0
    };
    Duration::from_secs_f64(clamped)
}

pub fn classify_http_status(
    status: StatusCode,
    retry_after_header: Option<&str>,
    body: &str,
    bot_token: &str,
) -> DiscordHttpError {
    let safe_body = redact_secrets(body, &[bot_token]);
    let truncated: String = safe_body.chars().take(300).collect();
    match status.as_u16() {
        401 => DiscordHttpError::AuthInvalid(truncated),
        403 => DiscordHttpError::Forbidden(truncated),
        404 => DiscordHttpError::NotFound(truncated),
        429 => DiscordHttpError::RateLimited {
            retry_after: parse_retry_after(retry_after_header, &safe_body),
            detail: truncated,
        },
        500..=599 => DiscordHttpError::ServerError {
            status: status.as_u16(),
            detail: truncated,
        },
        other => DiscordHttpError::Other {
            status: other,
            detail: truncated,
        },
    }
}

/// Returns true for non-retryable gateway errors (invalid credentials or missing privileged intents).
pub fn is_fatal_gateway_error(err_debug: &str) -> Option<&'static str> {
    if err_debug.contains("DisallowedGatewayIntents") {
        return Some("disallowed_gateway_intents");
    }
    if err_debug.contains("AuthenticationFailed")
        || err_debug.contains("InvalidToken")
        || err_debug.contains("4004")
        || err_debug.contains("401 Unauthorized")
    {
        return Some("gateway_auth_failed");
    }
    None
}

/// Computes bounded exponential backoff with deterministic/lightweight jitter.
pub fn compute_backoff_delay(attempt: u32, base_secs: u64, max_secs: u64) -> Duration {
    let exp = base_secs.saturating_mul(1u64 << attempt.min(6));
    let capped = exp.min(max_secs).max(base_secs);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .subsec_nanos() as u64;
    let jitter_ms = nanos % (capped * 250).max(250);
    Duration::from_secs(capped) + Duration::from_millis(jitter_ms)
}

/// Sends an outgoing game-to-Discord chat message without holding any config mutex across
/// echo tracking, HTTP I/O, hashing, or DB persistence.
#[allow(clippy::too_many_arguments)]
pub async fn send_game_message_to_discord<C, PersistFn, PersistFut>(
    config_arc: &Arc<Mutex<Option<C>>>,
    http_client: &Client,
    api_base_url: &str,
    echo_tracker: &EchoTracker,
    health: Option<&BridgeHealthState>,
    bridge_type: &'static str,
    server_name: &str,
    player_name: &str,
    message: &str,
    persist_fn: PersistFn,
) -> Result<(), String>
where
    C: BridgeConfigView,
    PersistFn: FnOnce(i64, String, String) -> PersistFut,
    PersistFut: Future<Output = ()>,
{
    let total_start = Instant::now();
    // Acquire config exactly once and drop the mutex guard immediately after copying owned fields.
    let snapshot = snapshot_relay_config(config_arc, bridge_type).await?;
    if !snapshot.enabled || !snapshot.game_to_discord {
        return Ok(());
    }
    if snapshot.channel_id.trim().is_empty() || snapshot.bot_token.trim().is_empty() {
        return Err("Discord channel ID or bot token is not configured".to_string());
    }

    let formatted = format!("**[{}]** {}: {}", server_name, player_name, message);
    let (echo_token, hash_b64) = echo_tracker.register_outgoing_pending(snapshot.cluster_id, &formatted);

    let url = format!(
        "{}/channels/{}/messages",
        api_base_url.trim_end_matches('/'),
        snapshot.channel_id.trim()
    );
    let payload = serde_json::json!({ "content": formatted });

    let http_start = Instant::now();
    let response = match http_client
        .post(&url)
        .header("Authorization", format!("Bot {}", snapshot.bot_token))
        .header("Content-Type", "application/json")
        .json(&payload)
        .send()
        .await
    {
        Ok(resp) => resp,
        Err(e) => {
            echo_tracker.cancel_outgoing(snapshot.cluster_id, echo_token);
            let sanitized = redact_secrets(&e.to_string(), &[&snapshot.bot_token]);
            if let Some(h) = health {
                h.record_error("network_error");
            }
            return Err(format!("Failed to send message: {}", sanitized));
        }
    };
    let http_ms = http_start.elapsed().as_millis() as u64;

    if response.status().is_success() {
        let body = response.text().await.unwrap_or_default();
        let discord_msg_id = serde_json::from_str::<serde_json::Value>(&body)
            .ok()
            .and_then(|v| v.get("id").and_then(|id| id.as_str()).map(ToOwned::to_owned));

        echo_tracker.confirm_outgoing(
            snapshot.cluster_id,
            echo_token,
            discord_msg_id.as_deref(),
        );

        let excerpt: String = formatted.chars().take(200).collect();
        let db_start = Instant::now();
        persist_fn(snapshot.cluster_id, hash_b64, excerpt).await;
        let db_ms = db_start.elapsed().as_millis() as u64;

        log::debug!(
            "[DiscordDiag] bridge={} op=send_to_discord cluster_id={} http_ms={} db_ms={} total_ms={} result=ok",
            bridge_type,
            snapshot.cluster_id,
            http_ms,
            db_ms,
            total_start.elapsed().as_millis()
        );
        Ok(())
    } else {
        let status = response.status();
        let retry_hdr = response
            .headers()
            .get("Retry-After")
            .and_then(|v| v.to_str().ok())
            .map(ToOwned::to_owned);
        let body = response.text().await.unwrap_or_default();
        echo_tracker.cancel_outgoing(snapshot.cluster_id, echo_token);
        let err = classify_http_status(status, retry_hdr.as_deref(), &body, &snapshot.bot_token);
        if let Some(h) = health {
            h.record_error(err.category());
        }
        Err(err.display_sanitized())
    }
}

/// Evaluates whether an incoming Discord message should be relayed in-game without
/// holding any config mutex or echo mutex across DB lookups or rate-limit checks.
#[allow(clippy::too_many_arguments)]
pub async fn should_relay_discord_message<C, ExistsFn, ExistsFut, RateFn, RateFut>(
    config_arc: &Arc<Mutex<Option<C>>>,
    echo_tracker: &EchoTracker,
    bridge_type: &'static str,
    author_id: &str,
    discord_message_id: Option<&str>,
    content: &str,
    is_bot: bool,
    db_exists_fn: ExistsFn,
    rate_allow_fn: RateFn,
) -> bool
where
    C: BridgeConfigView,
    ExistsFn: FnOnce(i64, String) -> ExistsFut,
    ExistsFut: Future<Output = bool>,
    RateFn: FnOnce(String) -> RateFut,
    RateFut: Future<Output = bool>,
{
    // 1. Immediately reject bots and empty messages without acquiring any lock.
    if is_bot {
        return false;
    }
    let normalized = normalize_relay_content(content);
    if normalized.is_empty() {
        return false;
    }

    // 2. Snapshot config exactly once and drop the mutex immediately.
    let cluster_id = {
        let guard = lock_with_diag(config_arc, bridge_type, "config").await;
        let Some(cfg) = guard.as_ref() else {
            return false;
        };
        if !cfg.enabled() || !cfg.discord_to_game() {
            return false;
        }
        cfg.cluster_id()
    };

    let hash_b64 = hash_relay_content(&normalized);

    // 3. Check in-memory exact echo & incoming message-ID dedup (lock dropped immediately).
    if echo_tracker.check_echo_or_duplicate(cluster_id, discord_message_id, &normalized, &hash_b64)
    {
        return false;
    }

    // 4. Check persistent DB-backed recent outgoing hashes (with no locks held).
    if db_exists_fn(cluster_id, hash_b64).await {
        return false;
    }

    // 5. Rate limit check (with no config/echo/DB locks held).
    let allowed = rate_allow_fn(author_id.to_string()).await;
    if allowed {
        echo_tracker.record_incoming_id(cluster_id, discord_message_id);
    }
    allowed
}

/// Shared non-blocking health state for a Discord bridge.
#[derive(Clone)]
pub struct BridgeHealthState {
    bridge_type: &'static str,
    lifecycle_state: Arc<AtomicU8>,
    running: Arc<AtomicBool>,
    gateway_connected: Arc<AtomicBool>,
    config_available: Arc<AtomicBool>,
    commands_processed: Arc<AtomicU64>,
    pending_command_count: Arc<AtomicU64>,
    active_worker_count: Arc<AtomicU64>,
    reconnect_count: Arc<AtomicU64>,
    generation: Arc<AtomicU64>,
    started_at_sync: Arc<std::sync::Mutex<Option<Instant>>>,
    inner: Arc<std::sync::Mutex<HealthMetadata>>,
}

#[derive(Default)]
struct HealthMetadata {
    config: Option<ConfigMetadata>,
    last_command: Option<String>,
    last_command_user: Option<String>,
    last_command_time: Option<String>,
    last_successful_dashboard_refresh: Option<String>,
    last_gateway_event: Option<String>,
    last_error_category: Option<String>,
    server_list_last_result: Option<String>,
    server_list_last_updated: Option<String>,
    player_list_last_result: Option<String>,
    player_list_last_updated: Option<String>,
}

impl BridgeHealthState {
    pub fn new(
        bridge_type: &'static str,
        running: Arc<AtomicBool>,
        gateway_connected: Arc<AtomicBool>,
        commands_processed: Arc<AtomicU64>,
        generation: Arc<AtomicU64>,
    ) -> Self {
        Self {
            bridge_type,
            lifecycle_state: Arc::new(AtomicU8::new(BridgeLifecycleState::Stopped as u8)),
            running,
            gateway_connected,
            config_available: Arc::new(AtomicBool::new(false)),
            commands_processed,
            pending_command_count: Arc::new(AtomicU64::new(0)),
            active_worker_count: Arc::new(AtomicU64::new(0)),
            reconnect_count: Arc::new(AtomicU64::new(0)),
            generation,
            started_at_sync: Arc::new(std::sync::Mutex::new(None)),
            inner: Arc::new(std::sync::Mutex::new(HealthMetadata::default())),
        }
    }

    pub fn set_lifecycle(&self, state: BridgeLifecycleState) {
        self.lifecycle_state.store(state as u8, Ordering::SeqCst);
    }

    pub fn lifecycle(&self) -> BridgeLifecycleState {
        BridgeLifecycleState::from_u8(self.lifecycle_state.load(Ordering::SeqCst))
    }

    pub fn set_started_at(&self, started: Option<Instant>) {
        if let Ok(mut g) = self.started_at_sync.lock() {
            *g = started;
        }
    }

    pub fn uptime_seconds(&self) -> u64 {
        self.started_at_sync
            .lock()
            .ok()
            .and_then(|g| g.map(|t| t.elapsed().as_secs()))
            .unwrap_or(0)
    }

    pub fn update_config_metadata(&self, meta: Option<ConfigMetadata>) {
        self.config_available.store(meta.is_some(), Ordering::SeqCst);
        let mut guard = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        guard.config = meta;
    }

    pub fn config_metadata(&self) -> Option<ConfigMetadata> {
        self.inner
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .config
            .clone()
    }

    pub fn record_command(&self, command: &str, user: &str, timestamp: &str) {
        let mut guard = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        guard.last_command = Some(command.to_string());
        guard.last_command_user = Some(user.to_string());
        guard.last_command_time = Some(timestamp.to_string());
    }

    pub fn record_dashboard_refresh(&self) {
        let mut guard = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        guard.last_successful_dashboard_refresh = Some(chrono::Utc::now().to_rfc3339());
    }

    pub fn record_dashboard_target(&self, msg_type: &str, result: &str) {
        let mut guard = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        let now = (result == "ok" || result == "edited" || result == "created")
            .then(|| chrono::Utc::now().to_rfc3339());
        if msg_type == "server_list" {
            guard.server_list_last_result = Some(result.to_string());
            if let Some(ts) = now {
                guard.server_list_last_updated = Some(ts);
            }
        } else if msg_type == "player_list" {
            guard.player_list_last_result = Some(result.to_string());
            if let Some(ts) = now {
                guard.player_list_last_updated = Some(ts);
            }
        }
    }

    pub fn record_gateway_event(&self) {
        let mut guard = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        guard.last_gateway_event = Some(chrono::Utc::now().to_rfc3339());
    }

    pub fn record_error(&self, category: &str) {
        let mut guard = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        guard.last_error_category = Some(category.to_string());
    }

    pub fn clear_error(&self) {
        let mut guard = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        guard.last_error_category = None;
    }

    pub fn increment_reconnect(&self) -> u64 {
        let count = self.reconnect_count.fetch_add(1, Ordering::Relaxed) + 1;
        if count >= 3 {
            log::warn!(
                "[DiscordDiag] bridge={} event=repeated_gateway_reconnects reconnect_count={}",
                self.bridge_type,
                count
            );
        }
        count
    }

    pub fn pending_command_count(&self) -> u64 {
        self.pending_command_count.load(Ordering::Relaxed)
    }

    pub fn active_worker_count(&self) -> u64 {
        self.active_worker_count.load(Ordering::Relaxed)
    }

    pub fn inc_pending(&self) {
        self.pending_command_count.fetch_add(1, Ordering::Relaxed);
    }

    pub fn dec_pending(&self) {
        let _ = self
            .pending_command_count
            .try_update(Ordering::Relaxed, Ordering::Relaxed, |v| {
                Some(v.saturating_sub(1))
            });
    }

    pub fn inc_active(&self) {
        self.active_worker_count.fetch_add(1, Ordering::Relaxed);
    }

    pub fn dec_active(&self) {
        let _ = self
            .active_worker_count
            .try_update(Ordering::Relaxed, Ordering::Relaxed, |v| {
                Some(v.saturating_sub(1))
            });
    }

    pub fn snapshot(&self) -> BridgeHealthSnapshot {
        let guard = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        let cfg = guard.config.as_ref();
        BridgeHealthSnapshot {
            bridge_type: self.bridge_type.to_string(),
            lifecycle_state: self.lifecycle(),
            is_running: self.running.load(Ordering::SeqCst),
            gateway_connected: self.gateway_connected.load(Ordering::SeqCst),
            config_available: self.config_available.load(Ordering::SeqCst),
            cluster_id: cfg.map(|c| c.cluster_id),
            guild_id: cfg.map(|c| c.guild_id.clone()).unwrap_or_default(),
            status_channel_id: cfg.map(|c| c.status_channel_id.clone()).unwrap_or_default(),
            player_channel_id: cfg.map(|c| c.player_channel_id.clone()).unwrap_or_default(),
            cross_chat_channel_id: cfg
                .map(|c| c.cross_chat_channel_id.clone())
                .unwrap_or_default(),
            alerts_channel_id: cfg.map(|c| c.alerts_channel_id.clone()).unwrap_or_default(),
            admin_channel_id: cfg.map(|c| c.admin_channel_id.clone()).unwrap_or_default(),
            uptime_seconds: self.uptime_seconds(),
            commands_processed: self.commands_processed.load(Ordering::Relaxed),
            last_command: guard.last_command.clone(),
            last_command_user: guard.last_command_user.clone(),
            last_command_time: guard.last_command_time.clone(),
            last_successful_dashboard_refresh: guard.last_successful_dashboard_refresh.clone(),
            last_gateway_event: guard.last_gateway_event.clone(),
            last_error_category: guard.last_error_category.clone(),
            pending_command_count: self.pending_command_count.load(Ordering::Relaxed),
            active_worker_count: self.active_worker_count.load(Ordering::Relaxed),
            reconnect_count: self.reconnect_count.load(Ordering::Relaxed),
            generation: self.generation.load(Ordering::SeqCst),
            server_list_last_result: guard.server_list_last_result.clone(),
            server_list_last_updated: guard.server_list_last_updated.clone(),
            player_list_last_result: guard.player_list_last_result.clone(),
            player_list_last_updated: guard.player_list_last_updated.clone(),
        }
    }
}

/// Coordinates idempotent start/stop/restart transitions, generation cancellation,
/// and single-owner gateway/dashboard loop lifetimes.
#[derive(Clone)]
pub struct BridgeLifecycle {
    transition_lock: Arc<std::sync::Mutex<()>>,
    generation: Arc<AtomicU64>,
    running: Arc<AtomicBool>,
    gateway_running: Arc<AtomicBool>,
    dashboard_running: Arc<AtomicBool>,
    cancel_tx: watch::Sender<u64>,
    health: BridgeHealthState,
}

impl BridgeLifecycle {
    pub fn new(
        generation: Arc<AtomicU64>,
        running: Arc<AtomicBool>,
        gateway_running: Arc<AtomicBool>,
        health: BridgeHealthState,
    ) -> Self {
        let initial_gen = generation.load(Ordering::SeqCst);
        let (cancel_tx, _) = watch::channel(initial_gen);
        Self {
            transition_lock: Arc::new(std::sync::Mutex::new(())),
            generation,
            running,
            gateway_running,
            dashboard_running: Arc::new(AtomicBool::new(false)),
            cancel_tx,
            health,
        }
    }

    pub fn subscribe(&self) -> watch::Receiver<u64> {
        self.cancel_tx.subscribe()
    }

    pub fn current_generation(&self) -> u64 {
        self.generation.load(Ordering::SeqCst)
    }

    pub fn is_generation_current(&self, gen: u64) -> bool {
        self.running.load(Ordering::SeqCst) && self.generation.load(Ordering::SeqCst) == gen
    }

    pub fn is_dashboard_running(&self) -> bool {
        self.dashboard_running.load(Ordering::SeqCst)
    }

    /// Attempts to begin a new running generation. Returns `None` if already running.
    pub fn begin_start(&self) -> Option<(u64, watch::Receiver<u64>)> {
        let _guard = self
            .transition_lock
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if self.running.load(Ordering::SeqCst) {
            return None;
        }
        let new_gen = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        self.running.store(true, Ordering::SeqCst);
        self.gateway_running.store(false, Ordering::SeqCst);
        self.dashboard_running.store(false, Ordering::SeqCst);
        self.health.clear_error();
        self.health.set_started_at(Some(Instant::now()));
        self.health.set_lifecycle(BridgeLifecycleState::Starting);
        let _ = self.cancel_tx.send(new_gen);
        Some((new_gen, self.cancel_tx.subscribe()))
    }

    /// Forces a clean stop then immediately begins a new generation (atomic restart).
    /// Returns `(new_gen, cancel_rx)`.
    pub fn begin_restart(&self) -> (u64, watch::Receiver<u64>) {
        let _guard = self
            .transition_lock
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let new_gen = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        self.running.store(true, Ordering::SeqCst);
        self.gateway_running.store(false, Ordering::SeqCst);
        self.dashboard_running.store(false, Ordering::SeqCst);
        self.health.clear_error();
        self.health.set_started_at(Some(Instant::now()));
        self.health.set_lifecycle(BridgeLifecycleState::Starting);
        let _ = self.cancel_tx.send(new_gen);
        (new_gen, self.cancel_tx.subscribe())
    }

    /// Marks the current generation stopped and wakes all waiting workers immediately.
    /// Returns the new invalidated generation number.
    pub fn begin_stop(&self, failed_reason: Option<&str>) -> u64 {
        let _guard = self
            .transition_lock
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let new_gen = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        self.running.store(false, Ordering::SeqCst);
        self.gateway_running.store(false, Ordering::SeqCst);
        self.dashboard_running.store(false, Ordering::SeqCst);
        self.health.set_started_at(None);
        if let Some(reason) = failed_reason {
            self.health.record_error(reason);
            self.health.set_lifecycle(BridgeLifecycleState::Failed);
        } else {
            self.health.set_lifecycle(BridgeLifecycleState::Stopped);
        }
        let _ = self.cancel_tx.send(new_gen);
        new_gen
    }

    /// Claims the dashboard loop slot for `my_gen`.
    pub fn try_claim_dashboard(&self, my_gen: u64) -> bool {
        let _guard = self
            .transition_lock
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if !self.is_generation_current(my_gen) {
            return false;
        }
        self.dashboard_running
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
    }

    /// Releases the dashboard loop slot only if `my_gen` is still current.
    pub fn release_dashboard(&self, my_gen: u64) {
        let _guard = self
            .transition_lock
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if self.generation.load(Ordering::SeqCst) == my_gen {
            self.dashboard_running.store(false, Ordering::SeqCst);
        }
    }

    /// Claims the gateway loop slot for `my_gen`.
    pub fn try_claim_gateway(&self, my_gen: u64) -> bool {
        let _guard = self
            .transition_lock
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if !self.is_generation_current(my_gen) {
            return false;
        }
        self.gateway_running
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
    }

    /// Releases the gateway loop slot only if `my_gen` is still current.
    pub fn release_gateway(&self, my_gen: u64, failed_reason: Option<&str>) {
        let _guard = self
            .transition_lock
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if self.generation.load(Ordering::SeqCst) == my_gen {
            self.gateway_running.store(false, Ordering::SeqCst);
            if let Some(reason) = failed_reason {
                self.health.record_error(reason);
                self.health.set_lifecycle(BridgeLifecycleState::Failed);
            } else if !self.running.load(Ordering::SeqCst) {
                self.health.set_lifecycle(BridgeLifecycleState::Stopped);
            }
        }
    }

    pub fn set_gateway_state_if_current(&self, my_gen: u64, state: BridgeLifecycleState) {
        let _guard = self
            .transition_lock
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if self.is_generation_current(my_gen) {
            self.health.set_lifecycle(state);
        }
    }

    /// Fails only if `my_gen` is still the active generation (prevents stale workers from
    /// killing a newer generation).
    pub fn stop_if_current(&self, my_gen: u64, failed_reason: Option<&str>) -> bool {
        let _guard = self
            .transition_lock
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if self.generation.load(Ordering::SeqCst) != my_gen {
            return false;
        }
        let next_gen = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        self.running.store(false, Ordering::SeqCst);
        self.gateway_running.store(false, Ordering::SeqCst);
        self.dashboard_running.store(false, Ordering::SeqCst);
        self.health.set_started_at(None);
        if let Some(reason) = failed_reason {
            self.health.record_error(reason);
            self.health.set_lifecycle(BridgeLifecycleState::Failed);
        } else {
            self.health.set_lifecycle(BridgeLifecycleState::Stopped);
        }
        let _ = self.cancel_tx.send(next_gen);
        true
    }
}

/// Waits for `duration` or until the lifecycle generation changes from `my_gen`.
/// Returns `true` if cancelled, `false` if the timer elapsed normally.
pub async fn wait_or_cancelled(
    cancel_rx: &mut watch::Receiver<u64>,
    my_gen: u64,
    duration: Duration,
) -> bool {
    if *cancel_rx.borrow() != my_gen {
        return true;
    }
    let sleep = tokio::time::sleep(duration);
    tokio::pin!(sleep);
    loop {
        tokio::select! {
            _ = &mut sleep => return *cancel_rx.borrow() != my_gen,
            changed = cancel_rx.changed() => {
                if changed.is_err() || *cancel_rx.borrow() != my_gen {
                    return true;
                }
            }
        }
    }
}

/// Coalesces overlapping manual and scheduled dashboard refreshes so at most one refresh
/// executes at a time per bridge instance.
#[derive(Clone, Default)]
pub struct DashboardRefreshCoordinator {
    in_flight: Arc<AtomicBool>,
    pending: Arc<AtomicBool>,
}

pub struct DashboardRefreshLease {
    coord: DashboardRefreshCoordinator,
    finished: bool,
}

impl DashboardRefreshLease {
    /// Marks the current pass finished and returns `true` if a coalesced follow-up refresh
    /// should run immediately while retaining exclusivity.
    pub fn finish_and_check_rerun(&mut self) -> bool {
        if self.coord.pending.swap(false, Ordering::SeqCst) {
            true
        } else {
            self.coord.in_flight.store(false, Ordering::SeqCst);
            self.finished = true;
            false
        }
    }
}

impl Drop for DashboardRefreshLease {
    fn drop(&mut self) {
        if !self.finished {
            self.coord.pending.store(false, Ordering::SeqCst);
            self.coord.in_flight.store(false, Ordering::SeqCst);
        }
    }
}

impl DashboardRefreshCoordinator {
    pub fn new() -> Self {
        Self::default()
    }

    /// Tries to acquire exclusive refresh ownership. If another refresh is already running,
    /// marks `pending = true` and returns `None`.
    pub fn try_acquire(&self) -> Option<DashboardRefreshLease> {
        if self
            .in_flight
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
        {
            Some(DashboardRefreshLease {
                coord: self.clone(),
                finished: false,
            })
        } else {
            self.pending.store(true, Ordering::SeqCst);
            None
        }
    }

    pub fn is_in_flight(&self) -> bool {
        self.in_flight.load(Ordering::SeqCst)
    }

    /// Runs `refresh_fn` exclusively, coalescing concurrent callers into at most one follow-up pass
    /// and enforcing `DASHBOARD_REFRESH_TIMEOUT`.
    pub async fn run_coalesced<F, Fut>(
        &self,
        bridge_type: &'static str,
        health: Option<&BridgeHealthState>,
        mut refresh_fn: F,
    ) -> Result<bool, String>
    where
        F: FnMut() -> Fut,
        Fut: Future<Output = Result<(), String>>,
    {
        let Some(mut lease) = self.try_acquire() else {
            log::debug!(
                "[DiscordDiag] bridge={} op=dashboard_refresh event=coalesced",
                bridge_type
            );
            return Ok(false);
        };

        let mut last_err: Option<String>;
        loop {
            let start = Instant::now();
            match tokio::time::timeout(DASHBOARD_REFRESH_TIMEOUT, refresh_fn()).await {
                Ok(Ok(())) => {
                    let elapsed_ms = start.elapsed().as_millis() as u64;
                    if elapsed_ms > DASHBOARD_REFRESH_WARN_MS {
                        log::warn!(
                            "[DiscordDiag] bridge={} op=dashboard_refresh event=slow_refresh duration_ms={}",
                            bridge_type,
                            elapsed_ms
                        );
                    }
                    if let Some(h) = health {
                        h.record_dashboard_refresh();
                    }
                    last_err = None;
                }
                Ok(Err(e)) => {
                    if let Some(h) = health {
                        h.record_error("dashboard_refresh_failed");
                    }
                    last_err = Some(e);
                }
                Err(_) => {
                    if let Some(h) = health {
                        h.record_error("dashboard_refresh_timeout");
                    }
                    last_err = Some("Dashboard refresh timed out".to_string());
                }
            }

            if !lease.finish_and_check_rerun() {
                break;
            }
        }

        match last_err {
            Some(e) => Err(e),
            None => Ok(true),
        }
    }
}

/// Snapshot of cached host CPU and memory metrics.
#[derive(Clone, Debug)]
pub struct SystemMetricsSnapshot {
    pub cpu_usage: f64,
    pub ram_usage: f64,
    pub ram_used_gb: f64,
    pub ram_total_gb: f64,
    pub collected_at: Instant,
    pub is_stale: bool,
}

pub struct SystemMetricsCache {
    snapshot: std::sync::Mutex<Option<SystemMetricsSnapshot>>,
    refreshing: AtomicBool,
}

struct RefreshingGuard<'a>(&'a AtomicBool);
impl Drop for RefreshingGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

impl SystemMetricsCache {
    pub fn new() -> Self {
        Self {
            snapshot: std::sync::Mutex::new(None),
            refreshing: AtomicBool::new(false),
        }
    }

    pub fn global() -> &'static Self {
        static CACHE: OnceLock<SystemMetricsCache> = OnceLock::new();
        CACHE.get_or_init(SystemMetricsCache::new)
    }

    pub fn record(&self, cpu_usage: f64, ram_used_bytes: u64, ram_total_bytes: u64) {
        let used_gb = ram_used_bytes as f64 / (1024.0 * 1024.0 * 1024.0);
        let total_gb = ram_total_bytes as f64 / (1024.0 * 1024.0 * 1024.0);
        let ram_usage = if ram_total_bytes > 0 {
            (ram_used_bytes as f64 / ram_total_bytes as f64) * 100.0
        } else {
            0.0
        };
        let mut guard = self.snapshot.lock().unwrap_or_else(|p| p.into_inner());
        *guard = Some(SystemMetricsSnapshot {
            cpu_usage,
            ram_usage,
            ram_used_gb: used_gb,
            ram_total_gb: total_gb,
            collected_at: Instant::now(),
            is_stale: false,
        });
    }

    pub fn read_cached(&self) -> Option<SystemMetricsSnapshot> {
        let guard = self.snapshot.lock().unwrap_or_else(|p| p.into_inner());
        guard.clone().map(|mut s| {
            s.is_stale = s.collected_at.elapsed() >= SYSTEM_METRICS_TTL;
            s
        })
    }

    /// Drops the cached metrics snapshot during app-only resource cleanup.
    pub fn clear(&self) {
        let mut guard = self.snapshot.lock().unwrap_or_else(|p| p.into_inner());
        *guard = None;
    }

    /// Returns a fresh cached snapshot, or refreshes on a blocking worker without blocking
    /// async threads or piling up concurrent refreshes. If a refresh is already running or
    /// `state.sys` is busy, returns the last cached snapshot marked stale (or `None`).
    pub async fn get_or_refresh(&self, app_handle: &tauri::AppHandle) -> Option<SystemMetricsSnapshot> {
        if let Some(cached) = self.read_cached() {
            if !cached.is_stale {
                return Some(cached);
            }
        }

        if self
            .refreshing
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return self.read_cached();
        }

        let app_clone = app_handle.clone();
        let refresh_task = tokio::task::spawn_blocking(move || {
            use tauri::Manager;
            let state = app_clone.try_state::<crate::AppState>()?;
            let mut sys = match state.sys.try_lock() {
                Ok(g) => g,
                Err(_) => return None,
            };
            sys.refresh_cpu_usage();
            sys.refresh_memory();
            let cpus = sys.cpus();
            let cpu_u = if !cpus.is_empty() {
                cpus.iter().map(|c| c.cpu_usage()).sum::<f32>() as f64 / cpus.len() as f64
            } else {
                0.0
            };
            Some((cpu_u, sys.used_memory(), sys.total_memory()))
        });

        let result = {
            let _guard = RefreshingGuard(&self.refreshing);
            tokio::time::timeout(Duration::from_secs(5), refresh_task).await
        };

        if let Ok(Ok(Some((cpu_u, used, total)))) = result {
            self.record(cpu_u, used, total);
        }

        self.read_cached()
    }
}

/// Bounded command execution coordinator with read/write separation, per-server serialization
/// for mutating operations, interaction ID deduplication, and correlation IDs.
#[derive(Clone)]
pub struct CommandExecutor {
    dispatch_sem: Arc<Semaphore>,
    read_sem: Arc<Semaphore>,
    write_sem: Arc<Semaphore>,
    server_locks: Arc<std::sync::Mutex<HashMap<i64, Weak<Mutex<()>>>>>,
    seen_interactions: Arc<std::sync::Mutex<HashMap<String, Instant>>>,
    next_corr_id: Arc<AtomicU64>,
    health: Option<BridgeHealthState>,
}

struct ActiveWorkerGuard {
    health: Option<BridgeHealthState>,
}
impl Drop for ActiveWorkerGuard {
    fn drop(&mut self) {
        if let Some(h) = &self.health {
            h.dec_active();
        }
    }
}

impl CommandExecutor {
    pub fn new(health: Option<BridgeHealthState>) -> Self {
        Self {
            dispatch_sem: Arc::new(Semaphore::new(MAX_DISPATCH_CONCURRENCY)),
            read_sem: Arc::new(Semaphore::new(MAX_READ_CONCURRENCY)),
            write_sem: Arc::new(Semaphore::new(MAX_WRITE_CONCURRENCY)),
            server_locks: Arc::new(std::sync::Mutex::new(HashMap::new())),
            seen_interactions: Arc::new(std::sync::Mutex::new(HashMap::new())),
            next_corr_id: Arc::new(AtomicU64::new(1)),
            health,
        }
    }

    pub fn next_correlation_id(&self) -> u64 {
        self.next_corr_id.fetch_add(1, Ordering::Relaxed)
    }

    /// Deduplicates Discord interaction IDs (returns `false` if already claimed within TTL).
    pub fn try_claim_interaction(&self, interaction_id: &str) -> bool {
        let now = Instant::now();
        let mut map = self
            .seen_interactions
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        map.retain(|_, ts| now.duration_since(*ts) <= SEEN_INTERACTION_TTL);
        if map.contains_key(interaction_id) {
            return false;
        }
        if map.len() >= MAX_SEEN_INTERACTIONS {
            // Evict oldest entry
            if let Some(oldest_key) = map
                .iter()
                .min_by_key(|(_, ts)| **ts)
                .map(|(k, _)| k.clone())
            {
                map.remove(&oldest_key);
            }
        }
        map.insert(interaction_id.to_string(), now);
        true
    }

    fn server_lock(&self, server_id: i64) -> Arc<Mutex<()>> {
        let mut map = self.server_locks.lock().unwrap_or_else(|p| p.into_inner());
        map.retain(|_, weak| weak.strong_count() > 0);
        if let Some(existing) = map.get(&server_id).and_then(Weak::upgrade) {
            return existing;
        }
        let created = Arc::new(Mutex::new(()));
        map.insert(server_id, Arc::downgrade(&created));
        created
    }

    /// Separate outer dispatch permit so `interaction_create` never double-acquires `write_sem`
    /// and starves `run_mutating()` calls made inside command/component handlers.
    pub fn try_acquire_dispatch(&self) -> Option<OwnedSemaphorePermit> {
        self.dispatch_sem.clone().try_acquire_owned().ok()
    }

    pub fn try_acquire_read(&self) -> Option<OwnedSemaphorePermit> {
        self.read_sem.clone().try_acquire_owned().ok()
    }

    pub fn try_acquire_write(&self) -> Option<OwnedSemaphorePermit> {
        self.write_sem.clone().try_acquire_owned().ok()
    }

    /// Runs a read-only command with bounded concurrency so slow mutating operations never block reads.
    pub async fn run_read<F, Fut, T>(
        &self,
        bridge_type: &'static str,
        label: &str,
        f: F,
    ) -> Result<T, String>
    where
        F: FnOnce(u64) -> Fut,
        Fut: Future<Output = T>,
    {
        let corr_id = self.next_correlation_id();
        let wait_start = Instant::now();
        if let Some(h) = &self.health {
            h.inc_pending();
        }
        let permit = tokio::time::timeout(
            Duration::from_secs(3),
            self.read_sem.clone().acquire_owned(),
        )
        .await;
        if let Some(h) = &self.health {
            h.dec_pending();
        }
        let Ok(Ok(_permit)) = permit else {
            return Err("Bridge is currently busy handling read requests. Please retry shortly.".to_string());
        };
        let queue_wait_ms = wait_start.elapsed().as_millis() as u64;
        if let Some(h) = &self.health {
            h.inc_active();
        }
        let _active_guard = ActiveWorkerGuard {
            health: self.health.clone(),
        };
        let run_start = Instant::now();
        let out = f(corr_id).await;
        let total_ms = run_start.elapsed().as_millis() as u64;
        if queue_wait_ms > MUTEX_WAIT_WARN_MS || total_ms > 5_000 {
            log::warn!(
                "[DiscordDiag] bridge={} corr_id={} category=read op={} queue_wait_ms={} total_ms={}",
                bridge_type,
                corr_id,
                label,
                queue_wait_ms,
                total_ms
            );
        }
        Ok(out)
    }

    /// Runs a mutating command with bounded concurrency and optional per-server serialization.
    /// Conflicting operations on the same `server_id` run strictly sequentially while
    /// operations on unrelated servers proceed concurrently.
    pub async fn run_mutating<F, Fut, T>(
        &self,
        bridge_type: &'static str,
        label: &str,
        server_id: Option<i64>,
        f: F,
    ) -> Result<T, String>
    where
        F: FnOnce(u64) -> Fut,
        Fut: Future<Output = T>,
    {
        let corr_id = self.next_correlation_id();
        let wait_start = Instant::now();
        if let Some(h) = &self.health {
            h.inc_pending();
        }
        let permit = match tokio::time::timeout(
            Duration::from_secs(2),
            self.write_sem.clone().acquire_owned(),
        )
        .await
        {
            Ok(Ok(p)) => p,
            _ => {
                if let Some(h) = &self.health {
                    h.dec_pending();
                }
                return Err(
                    "Bridge command queue is full. Please wait for ongoing server operations to finish."
                        .to_string(),
                );
            }
        };

        let server_mutex = server_id.map(|sid| self.server_lock(sid));
        let server_guard = match server_mutex.as_ref() {
            Some(lock) => {
                match tokio::time::timeout(Duration::from_secs(5), lock.lock()).await {
                    Ok(g) => Some(g),
                    Err(_) => {
                        if let Some(h) = &self.health {
                            h.dec_pending();
                        }
                        drop(permit);
                        return Err(format!(
                            "Another operation is already running on Server #{}. Please try again shortly.",
                            server_id.unwrap_or_default()
                        ));
                    }
                }
            }
            None => None,
        };

        if let Some(h) = &self.health {
            h.dec_pending();
            h.inc_active();
        }
        let _active_guard = ActiveWorkerGuard {
            health: self.health.clone(),
        };
        let queue_wait_ms = wait_start.elapsed().as_millis() as u64;
        let run_start = Instant::now();
        let out = f(corr_id).await;
        let total_ms = run_start.elapsed().as_millis() as u64;
        drop(server_guard);
        drop(permit);
        log::info!(
            "[DiscordDiag] bridge={} corr_id={} category=mutating op={} server_id={:?} queue_wait_ms={} total_ms={}",
            bridge_type,
            corr_id,
            label,
            server_id,
            queue_wait_ms,
            total_ms
        );
        Ok(out)
    }
}

/// Runs a fan-out async operation across `items` with bounded concurrency so one offline
/// server cannot stall other servers and unbounded tasks are never created.
pub async fn run_bounded_fanout<I, F, Fut>(items: Vec<I>, max_concurrency: usize, mut f: F)
where
    I: Send + 'static,
    F: FnMut(I) -> Fut,
    Fut: Future<Output = ()> + Send + 'static,
{
    if items.is_empty() {
        return;
    }
    let sem = Arc::new(Semaphore::new(max_concurrency.max(1)));
    let mut join_set = tokio::task::JoinSet::new();
    for item in items {
        let Ok(permit) = sem.clone().acquire_owned().await else {
            break;
        };
        let fut = f(item);
        join_set.spawn(async move {
            let _permit = permit;
            fut.await;
        });
    }
    while join_set.join_next().await.is_some() {}
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::ase_discord_bridge::AseDiscordBridgeConfig;
    use crate::services::discord_bridge::DiscordBridgeConfig;
    use rusqlite::{params, Connection};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    fn asa_cfg(cluster_id: i64, channel_id: &str, token: &str) -> DiscordBridgeConfig {
        DiscordBridgeConfig {
            cluster_id,
            enabled: true,
            bot_token: token.to_string(),
            guild_id: "111".to_string(),
            channel_id: channel_id.to_string(),
            game_to_discord: true,
            discord_to_game: true,
            ..Default::default()
        }
    }

    fn ase_cfg(cluster_id: i64, channel_id: &str, token: &str) -> AseDiscordBridgeConfig {
        AseDiscordBridgeConfig {
            cluster_id,
            enabled: true,
            bot_token: token.to_string(),
            guild_id: "222".to_string(),
            channel_id: channel_id.to_string(),
            game_to_discord: true,
            discord_to_game: true,
            ..Default::default()
        }
    }

    fn open_echo_db() -> Arc<std::sync::Mutex<Connection>> {
        let conn = Connection::open_in_memory().expect("open in-memory db");
        conn.execute_batch(
            "CREATE TABLE sent_messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                cluster_id INTEGER NOT NULL,
                message_hash TEXT NOT NULL,
                excerpt TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );",
        )
        .expect("create echo table");
        Arc::new(std::sync::Mutex::new(conn))
    }

    async fn spawn_mock_http_server(
        status_line: &'static str,
        body: &'static str,
        extra_headers: &'static str,
        delay: Duration,
    ) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind mock server");
        let addr = listener.local_addr().expect("mock local addr");
        tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else {
                    break;
                };
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let _ = sock.read(&mut buf).await;
                    if !delay.is_zero() {
                        tokio::time::sleep(delay).await;
                    }
                    let resp = format!(
                        "HTTP/1.1 {status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n{extra_headers}\r\n{body}",
                        body.len()
                    );
                    let _ = sock.write_all(resp.as_bytes()).await;
                    let _ = sock.shutdown().await;
                });
            }
        });
        format!("http://{}", addr)
    }

    async fn run_d1_outgoing_relay_test<C: BridgeConfigView>(cfg: C, bridge_type: &'static str) {
        let base_url = spawn_mock_http_server(
            "200 OK",
            r#"{"id":"999000111"}"#,
            "",
            Duration::from_millis(20),
        )
        .await;
        let config_arc = Arc::new(Mutex::new(Some(cfg)));
        let echo = EchoTracker::new();
        let db = open_echo_db();
        let http = build_discord_http_client();
        let running = Arc::new(AtomicBool::new(true));
        let gw = Arc::new(AtomicBool::new(false));
        let cmds = Arc::new(AtomicU64::new(0));
        let gen = Arc::new(AtomicU64::new(1));
        let health = BridgeHealthState::new(bridge_type, running, gw, cmds, gen);

        let db_for_save = db.clone();
        let send_res = tokio::time::timeout(
            Duration::from_secs(3),
            send_game_message_to_discord(
                &config_arc,
                &http,
                &base_url,
                &echo,
                Some(&health),
                bridge_type,
                "TheIsland",
                "Alice",
                "hello world",
                move |cluster_id, hash_b64, excerpt| async move {
                    let db_inner = db_for_save.clone();
                    let _ = run_db_blocking(bridge_type, "test_save_sent", move || {
                        let conn = db_inner.lock().unwrap();
                        let _ = conn.execute(
                            "INSERT INTO sent_messages (cluster_id, message_hash, excerpt) VALUES (?1, ?2, ?3)",
                            params![cluster_id, hash_b64, excerpt],
                        );
                    })
                    .await;
                },
            ),
        )
        .await
        .expect("send_to_discord timed out (possible deadlock!)");

        assert!(send_res.is_ok(), "expected send_to_discord Ok, got {:?}", send_res);

        // Verify config mutex remains immediately accessible after send completes.
        let cfg_check = tokio::time::timeout(Duration::from_millis(250), config_arc.lock())
            .await
            .expect("config mutex remained locked after send_to_discord");
        assert!(cfg_check.is_some());
        drop(cfg_check);

        // Verify DB hash persisted.
        let count: i64 = db
            .lock()
            .unwrap()
            .query_row("SELECT COUNT(*) FROM sent_messages", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
    }

    async fn run_d2_incoming_relay_test<C: BridgeConfigView>(cfg: C, bridge_type: &'static str) {
        let cluster_id = cfg.cluster_id();
        let config_arc = Arc::new(Mutex::new(Some(cfg)));
        let echo = EchoTracker::new();
        let db = open_echo_db();

        // Register an outgoing message containing common short words like "hi" and "ok".
        let formatted_out = "**[TheIsland]** Bob: ok hi gg everyone";
        let (tok, _hash) = echo.register_outgoing_pending(cluster_id, formatted_out);
        echo.confirm_outgoing(cluster_id, tok, Some("msg-out-1"));

        let db_check1 = db.clone();
        // 1. Bot message must be rejected immediately.
        let bot_allowed = tokio::time::timeout(
            Duration::from_secs(2),
            should_relay_discord_message(
                &config_arc,
                &echo,
                bridge_type,
                "bot1",
                Some("msg-bot-1"),
                "anything",
                true,
                |_, _| async { false },
                |_| async { true },
            ),
        )
        .await
        .expect("bot check timed out");
        assert!(!bot_allowed);

        // 2. First human message (short substring "hi" of outgoing message) MUST NOT be falsely suppressed!
        let allowed_1 = tokio::time::timeout(
            Duration::from_secs(2),
            should_relay_discord_message(
                &config_arc,
                &echo,
                bridge_type,
                "human1",
                Some("msg-in-1"),
                "hi",
                false,
                move |cid, hash| async move {
                    let conn = db_check1.lock().unwrap();
                    let count: i64 = conn
                        .query_row(
                            "SELECT COUNT(1) FROM sent_messages WHERE cluster_id = ?1 AND message_hash = ?2",
                            params![cid, hash],
                            |r| r.get(0),
                        )
                        .unwrap_or(0);
                    count > 0
                },
                |_| async { true },
            ),
        )
        .await
        .expect("first incoming relay timed out (possible deadlock!)");
        assert!(allowed_1, "short legitimate human message 'hi' must not be dropped as echo");

        // 3. Duplicate delivery of the exact same Discord message ID MUST be suppressed.
        let dup_allowed = tokio::time::timeout(
            Duration::from_secs(2),
            should_relay_discord_message(
                &config_arc,
                &echo,
                bridge_type,
                "human1",
                Some("msg-in-1"),
                "hi",
                false,
                |_, _| async { false },
                |_| async { true },
            ),
        )
        .await
        .expect("dup check timed out");
        assert!(!dup_allowed, "duplicate incoming message ID must be ignored");

        // 4. Exact echo of our outgoing message MUST be suppressed.
        let echo_allowed = tokio::time::timeout(
            Duration::from_secs(2),
            should_relay_discord_message(
                &config_arc,
                &echo,
                bridge_type,
                "human2",
                Some("msg-in-echo"),
                formatted_out,
                false,
                |_, _| async { false },
                |_| async { true },
            ),
        )
        .await
        .expect("echo check timed out");
        assert!(!echo_allowed, "exact outgoing echo must be suppressed");

        // 5. Second distinct human message MUST process cleanly.
        let allowed_2 = tokio::time::timeout(
            Duration::from_secs(2),
            should_relay_discord_message(
                &config_arc,
                &echo,
                bridge_type,
                "human1",
                Some("msg-in-2"),
                "second message",
                false,
                |_, _| async { false },
                |_| async { true },
            ),
        )
        .await
        .expect("second incoming relay timed out");
        assert!(allowed_2);
    }

    // D1: ASA outgoing relay (single-thread and multi-thread)
    #[tokio::test(flavor = "current_thread")]
    async fn test_d1_asa_outgoing_no_deadlock_single_thread() {
        run_d1_outgoing_relay_test(asa_cfg(1, "123", "tok-asa-secret"), "ASA").await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn test_d1_asa_outgoing_no_deadlock_multi_thread() {
        run_d1_outgoing_relay_test(asa_cfg(1, "123", "tok-asa-secret"), "ASA").await;
    }

    // D2: ASA incoming relay + substring echo fix + dedup
    #[tokio::test(flavor = "current_thread")]
    async fn test_d2_asa_incoming_no_deadlock_and_no_substring_drop() {
        run_d2_incoming_relay_test(asa_cfg(1, "123", "tok-asa-secret"), "ASA").await;
    }

    // D3: ASE outgoing relay
    #[tokio::test(flavor = "current_thread")]
    async fn test_d3_ase_outgoing_no_deadlock_single_thread() {
        run_d1_outgoing_relay_test(ase_cfg(2, "456", "tok-ase-secret"), "ASE").await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn test_d3_ase_outgoing_no_deadlock_multi_thread() {
        run_d1_outgoing_relay_test(ase_cfg(2, "456", "tok-ase-secret"), "ASE").await;
    }

    // D4: ASE incoming relay
    #[tokio::test(flavor = "current_thread")]
    async fn test_d4_ase_incoming_no_deadlock_and_no_substring_drop() {
        run_d2_incoming_relay_test(ase_cfg(2, "456", "tok-ase-secret"), "ASE").await;
    }

    // D5: Config remains accessible during delayed HTTP request
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn test_d5_config_accessible_during_slow_http() {
        let base_url = spawn_mock_http_server(
            "200 OK",
            r#"{"id":"slow-1"}"#,
            "",
            Duration::from_millis(600),
        )
        .await;
        let config_arc = Arc::new(Mutex::new(Some(asa_cfg(1, "123", "secret-tok"))));
        let echo = EchoTracker::new();
        let http = build_discord_http_client();

        let cfg_clone = config_arc.clone();
        let send_task = tokio::spawn(async move {
            send_game_message_to_discord(
                &cfg_clone,
                &http,
                &base_url,
                &echo,
                None,
                "ASA",
                "Island",
                "Bob",
                "slow",
                |_, _, _| async {},
            )
            .await
        });

        tokio::time::sleep(Duration::from_millis(50)).await;
        // Must acquire config immediately while HTTP POST is still pending!
        let snap = tokio::time::timeout(
            Duration::from_millis(100),
            snapshot_relay_config(&config_arc, "ASA"),
        )
        .await
        .expect("config mutex was blocked during slow HTTP request!")
        .expect("config snapshot should succeed");
        assert_eq!(snap.cluster_id, 1);

        let res = tokio::time::timeout(Duration::from_secs(3), send_task)
            .await
            .expect("send task timed out")
            .unwrap();
        assert!(res.is_ok());
    }

    // D6: Missing-config DB fallback releases config mutex before loader and before response
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn test_d6_missing_config_fallback_never_holds_lock_across_io() {
        let config_arc: Arc<Mutex<Option<DiscordBridgeConfig>>> = Arc::new(Mutex::new(None));
        let cfg_for_loader = config_arc.clone();

        let load_task = tokio::spawn(async move {
            load_config_with_fallback(&cfg_for_loader, "ASA", None, || async {
                tokio::time::sleep(Duration::from_millis(250)).await;
                Some(asa_cfg(7, "777", "loaded-token"))
            })
            .await
        });

        tokio::time::sleep(Duration::from_millis(40)).await;
        // Concurrent update while DB fallback is in-flight must succeed immediately and win!
        let mut guard = tokio::time::timeout(Duration::from_millis(100), config_arc.lock())
            .await
            .expect("config mutex was held during DB fallback!");
        *guard = Some(asa_cfg(99, "999", "newer-token"));
        drop(guard);

        let resolved = load_task.await.unwrap().expect("config should resolve");
        assert_eq!(resolved.cluster_id, 99, "newer concurrent update must not be overwritten");
    }

    // D7: Publishing setup config updates health snapshot and releases config lock before HTTP
    #[tokio::test]
    async fn test_d7_setup_publish_releases_lock_immediately() {
        let config_arc: Arc<Mutex<Option<DiscordBridgeConfig>>> = Arc::new(Mutex::new(None));
        let health = BridgeHealthState::new(
            "ASA",
            Arc::new(AtomicBool::new(false)),
            Arc::new(AtomicBool::new(false)),
            Arc::new(AtomicU64::new(0)),
            Arc::new(AtomicU64::new(0)),
        );

        publish_config_snapshot(&config_arc, "ASA", Some(&health), asa_cfg(5, "555", "setup-tok")).await;

        let guard = tokio::time::timeout(Duration::from_millis(100), config_arc.lock())
            .await
            .expect("config lock must be free after publish");
        assert_eq!(guard.as_ref().unwrap().cluster_id, 5);
        drop(guard);

        let snap = health.snapshot();
        assert!(snap.config_available);
        assert_eq!(snap.cluster_id, Some(5));
        assert_eq!(snap.cross_chat_channel_id, "555");
    }

    // D8: Rapid start/stop 50x lifecycle stress test + stale generation isolation
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn test_d8_rapid_start_stop_50x_and_generation_isolation() {
        let running = Arc::new(AtomicBool::new(false));
        let gw = Arc::new(AtomicBool::new(false));
        let cmds = Arc::new(AtomicU64::new(0));
        let gen = Arc::new(AtomicU64::new(0));
        let health = BridgeHealthState::new("ASA", running.clone(), gw.clone(), cmds, gen.clone());
        let lifecycle = BridgeLifecycle::new(gen.clone(), running.clone(), gw.clone(), health.clone());

        let mut handles = Vec::new();
        for _ in 0..50 {
            let (my_gen, mut rx) = lifecycle.begin_start().expect("start should succeed after stop");
            // Duplicate start while running must be a no-op.
            assert!(lifecycle.begin_start().is_none());
            assert!(lifecycle.try_claim_gateway(my_gen));
            assert!(!lifecycle.try_claim_gateway(my_gen)); // no duplicate gateway!
            assert!(lifecycle.try_claim_dashboard(my_gen));
            assert!(!lifecycle.try_claim_dashboard(my_gen)); // no duplicate dashboard!

            let lc = lifecycle.clone();
            handles.push(tokio::spawn(async move {
                let cancelled = wait_or_cancelled(&mut rx, my_gen, Duration::from_secs(30)).await;
                lc.release_gateway(my_gen, None);
                lc.release_dashboard(my_gen);
                cancelled
            }));

            lifecycle.begin_stop(None);
        }

        for h in handles {
            let cancelled = tokio::time::timeout(Duration::from_secs(2), h)
                .await
                .expect("worker failed to terminate promptly on stop!")
                .unwrap();
            assert!(cancelled);
        }

        // Start a fresh generation and verify stale generation cannot stop it.
        let (active_gen, mut _active_rx) = lifecycle.begin_start().unwrap();
        assert!(!lifecycle.stop_if_current(active_gen - 1, Some("stale_err")));
        assert!(lifecycle.is_generation_current(active_gen));
        assert_eq!(health.lifecycle(), BridgeLifecycleState::Starting);
    }

    // D9: Overlapping dashboard refreshes coalesce and never execute concurrently
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn test_d9_dashboard_refresh_coalescing_no_overlap() {
        let coord = DashboardRefreshCoordinator::new();
        let active = Arc::new(AtomicU64::new(0));
        let max_concurrent = Arc::new(AtomicU64::new(0));
        let total_runs = Arc::new(AtomicU64::new(0));

        let mut tasks = Vec::new();
        for _ in 0..20 {
            let c = coord.clone();
            let act = active.clone();
            let max_c = max_concurrent.clone();
            let runs = total_runs.clone();
            tasks.push(tokio::spawn(async move {
                c.run_coalesced("ASA", None, || {
                    let act = act.clone();
                    let max_c = max_c.clone();
                    let runs = runs.clone();
                    async move {
                        let cur = act.fetch_add(1, Ordering::SeqCst) + 1;
                        max_c.fetch_max(cur, Ordering::SeqCst);
                        runs.fetch_add(1, Ordering::SeqCst);
                        tokio::time::sleep(Duration::from_millis(60)).await;
                        act.fetch_sub(1, Ordering::SeqCst);
                        Ok(())
                    }
                })
                .await
            }));
        }

        for t in tasks {
            assert!(t.await.unwrap().is_ok());
        }

        assert_eq!(max_concurrent.load(Ordering::SeqCst), 1, "dashboard refreshes overlapped!");
        let runs = total_runs.load(Ordering::SeqCst);
        assert!(runs <= 3, "expected coalesced runs (1-3), got {}", runs);
    }

    // D10: Health snapshot remains readable even while config mutex is permanently held
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn test_d10_health_snapshot_readable_while_config_blocked() {
        let config_arc = Arc::new(Mutex::new(Some(asa_cfg(1, "123", "super-secret-token"))));
        let running = Arc::new(AtomicBool::new(true));
        let gw = Arc::new(AtomicBool::new(true));
        let cmds = Arc::new(AtomicU64::new(42));
        let gen = Arc::new(AtomicU64::new(3));
        let health = BridgeHealthState::new("ASA", running, gw, cmds, gen);
        health.update_config_metadata(Some(asa_cfg(1, "123", "super-secret-token").to_metadata()));

        // Hold config lock intentionally to simulate a blocked config path.
        let _held = config_arc.lock().await;

        for _ in 0..100 {
            let snap = health.snapshot();
            assert!(snap.is_running);
            assert!(snap.gateway_connected);
            assert_eq!(snap.commands_processed, 42);
            let json = serde_json::to_string(&snap).unwrap();
            assert!(!json.contains("super-secret-token"), "credentials leaked in health snapshot!");
        }
    }

    // HTTP failure classification, Retry-After parsing, and secret redaction
    #[tokio::test]
    async fn test_http_error_classification_and_redaction() {
        let secret = "BOT_SECRET_XYZ123";
        let err_401 = classify_http_status(StatusCode::UNAUTHORIZED, None, "bad BOT_SECRET_XYZ123", secret);
        assert!(err_401.is_auth_invalid());
        assert!(!err_401.display_sanitized().contains(secret));

        let err_403 = classify_http_status(StatusCode::FORBIDDEN, None, "missing perms", secret);
        assert_eq!(err_403.category(), "http_403_forbidden");

        let err_404 = classify_http_status(StatusCode::NOT_FOUND, None, "unknown msg", secret);
        assert!(err_404.is_not_found());

        let err_429 = classify_http_status(StatusCode::TOO_MANY_REQUESTS, Some("3.5"), "", secret);
        assert!(err_429.is_rate_limited());
        match err_429 {
            DiscordHttpError::RateLimited { retry_after, .. } => {
                assert!(retry_after >= Duration::from_secs(3) && retry_after <= Duration::from_secs(4));
            }
            _ => panic!("expected RateLimited"),
        }

        let err_500 = classify_http_status(StatusCode::INTERNAL_SERVER_ERROR, None, "boom", secret);
        assert_eq!(err_500.category(), "http_5xx_server_error");

        // Send failure against mock 429 must cancel pending echo entry.
        let base_url = spawn_mock_http_server(
            "429 Too Many Requests",
            r#"{"retry_after":1.2}"#,
            "Retry-After: 1.2\r\n",
            Duration::ZERO,
        )
        .await;
        let config_arc = Arc::new(Mutex::new(Some(asa_cfg(1, "123", secret))));
        let echo = EchoTracker::new();
        let http = build_discord_http_client();
        let res = send_game_message_to_discord(
            &config_arc,
            &http,
            &base_url,
            &echo,
            None,
            "ASA",
            "Island",
            "Alice",
            "hi",
            |_, _, _| async {},
        )
        .await;
        assert!(res.is_err());
        assert!(!res.unwrap_err().contains(secret));
        assert_eq!(echo.outgoing_len(1), 0, "failed HTTP send must roll back pending echo entry");
    }

    // CommandExecutor: read-only not blocked by slow mutations; same-server mutations serialize;
    // independent servers run concurrently.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn test_command_executor_serialization_and_read_isolation() {
        let exec = CommandExecutor::new(None);
        let s1_active = Arc::new(AtomicU64::new(0));
        let s1_max = Arc::new(AtomicU64::new(0));

        let e1 = exec.clone();
        let a1 = s1_active.clone();
        let m1 = s1_max.clone();
        let t1 = tokio::spawn(async move {
            e1.run_mutating("ASA", "update", Some(1), |_| async move {
                let c = a1.fetch_add(1, Ordering::SeqCst) + 1;
                m1.fetch_max(c, Ordering::SeqCst);
                tokio::time::sleep(Duration::from_millis(120)).await;
                a1.fetch_sub(1, Ordering::SeqCst);
            })
            .await
        });

        let e2 = exec.clone();
        let a2 = s1_active.clone();
        let m2 = s1_max.clone();
        let t2 = tokio::spawn(async move {
            e2.run_mutating("ASA", "restart", Some(1), |_| async move {
                let c = a2.fetch_add(1, Ordering::SeqCst) + 1;
                m2.fetch_max(c, Ordering::SeqCst);
                tokio::time::sleep(Duration::from_millis(80)).await;
                a2.fetch_sub(1, Ordering::SeqCst);
            })
            .await
        });

        // Unrelated server #2 and read-only status must complete while server #1 is busy!
        let e_other = exec.clone();
        let other_res = tokio::time::timeout(
            Duration::from_millis(80),
            e_other.run_mutating("ASA", "start", Some(2), |_| async { "server2-ok" }),
        )
        .await
        .expect("unrelated server #2 was blocked by server #1!");
        assert_eq!(other_res.unwrap(), "server2-ok");

        let e_read = exec.clone();
        let read_res = tokio::time::timeout(
            Duration::from_millis(80),
            e_read.run_read("ASA", "status", |_| async { "status-ok" }),
        )
        .await
        .expect("read-only command was blocked by mutation!");
        assert_eq!(read_res.unwrap(), "status-ok");

        assert!(t1.await.unwrap().is_ok());
        assert!(t2.await.unwrap().is_ok());
        assert_eq!(s1_max.load(Ordering::SeqCst), 1, "same-server mutations ran concurrently!");
    }

    #[test]
    fn test_fatal_gateway_error_detection_and_backoff_bounds() {
        assert_eq!(
            is_fatal_gateway_error("Err(Gateway(DisallowedGatewayIntents))"),
            Some("disallowed_gateway_intents")
        );
        assert_eq!(
            is_fatal_gateway_error("401 Unauthorized"),
            Some("gateway_auth_failed")
        );
        assert_eq!(is_fatal_gateway_error("ConnectionReset"), None);

        let d = compute_backoff_delay(10, 5, 60);
        assert!(d >= Duration::from_secs(60) && d <= Duration::from_secs(75));
    }

    #[tokio::test]
    async fn db_blocking_semaphore_bounds_concurrency_and_times_out() {
        let sem = Arc::new(Semaphore::new(2));
        let active = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let peak = Arc::new(std::sync::atomic::AtomicUsize::new(0));

        let mut handles = Vec::new();
        for _ in 0..4 {
            let s = sem.clone();
            let a = active.clone();
            let p = peak.clone();
            handles.push(tokio::spawn(async move {
                run_db_blocking_bounded(
                    &s,
                    Duration::from_secs(2),
                    Duration::from_secs(2),
                    "TEST",
                    "bounded_op",
                    move || {
                        let cur = a.fetch_add(1, Ordering::SeqCst) + 1;
                        p.fetch_max(cur, Ordering::SeqCst);
                        std::thread::sleep(Duration::from_millis(60));
                        a.fetch_sub(1, Ordering::SeqCst);
                        cur
                    },
                )
                .await
            }));
        }
        for h in handles {
            assert!(h.await.unwrap().is_ok());
        }
        assert!(peak.load(Ordering::SeqCst) <= 2);

        // Timed out execution returns Err promptly
        let timeout_res = run_db_blocking_bounded(
            &sem,
            Duration::from_millis(200),
            Duration::from_millis(40),
            "TEST",
            "slow_op",
            || {
                std::thread::sleep(Duration::from_millis(250));
            },
        )
        .await;
        assert!(timeout_res.unwrap_err().contains("timed out"));

        // Saturated semaphore rejects waiting callers
        let held1 = sem.clone().acquire_owned().await.unwrap();
        let held2 = sem.clone().acquire_owned().await.unwrap();
        let busy_res = run_db_blocking_bounded(
            &sem,
            Duration::from_millis(40),
            Duration::from_secs(1),
            "TEST",
            "busy_op",
            || 1usize,
        )
        .await;
        assert!(busy_res.unwrap_err().contains("busy"));
        drop((held1, held2));
    }

    #[test]
    fn resolve_preserved_message_id_cases() {
        // Stale empty ID on unchanged channel preserves live DB ID
        assert_eq!(
            resolve_preserved_message_id("123", "123", "", "999", false),
            "999"
        );
        // Stale older ID on unchanged channel preserves live DB ID
        assert_eq!(
            resolve_preserved_message_id("123", "123", "111", "999", false),
            "999"
        );
        // Channel change clears ID
        assert_eq!(
            resolve_preserved_message_id("456", "123", "999", "999", false),
            ""
        );
        // Explicit reset clears ID
        assert_eq!(
            resolve_preserved_message_id("123", "123", "999", "999", true),
            ""
        );
        // Empty existing DB accepts new ID
        assert_eq!(
            resolve_preserved_message_id("123", "123", "555", "", false),
            "555"
        );
    }

    #[test]
    fn health_state_tracks_dashboard_targets_independently() {
        let running = Arc::new(AtomicBool::new(true));
        let gw = Arc::new(AtomicBool::new(true));
        let cmds = Arc::new(AtomicU64::new(0));
        let gen = Arc::new(AtomicU64::new(1));
        let health = BridgeHealthState::new("ASA", running, gw, cmds, gen);

        health.record_dashboard_target("server_list", "rate_limited");
        health.record_dashboard_target("player_list", "edited");
        let snap = health.snapshot();
        assert_eq!(snap.server_list_last_result.as_deref(), Some("rate_limited"));
        assert!(snap.server_list_last_updated.is_none());
        assert_eq!(snap.player_list_last_result.as_deref(), Some("edited"));
        assert!(snap.player_list_last_updated.is_some());
    }
}
