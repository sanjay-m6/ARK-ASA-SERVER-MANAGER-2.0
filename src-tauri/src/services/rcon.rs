// RCON Service for ASA Server Manager
// Handles remote console connections to ARK: Survival Ascended servers
//
// Uses a custom ArkRconClient to correctly handle ASA's quirks:
// 1. Lossy UTF-8 parsing to prevent crashes from garbage bytes/foreign characters.
// 2. Fragment-based multi-packet aggregation since ASA doesn't send sentinel empty packets.
// (File updated by AI - IDE sync trigger)

use crate::models::{RconPlayer, RconResponse};
use crate::services::ark_rcon::{ArkRconClient, ShutdownCommandResult};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Weak};
use tauri::Manager;
use tokio::sync::Mutex;
use tokio::time::Duration;

/// Maximum number of retry attempts when connecting
const MAX_RETRIES: u32 = 2;

/// Bounded timeout budgets for RCON operations
/// TCP connect is capped at 4s inside ArkRconClient::connect and auth at 8s,
/// so 10s+2s headroom avoids starving auth while remaining tightly bounded.
const RCON_CONNECT_TIMEOUT: Duration = Duration::from_secs(12);
const RCON_COMMAND_TIMEOUT: Duration = Duration::from_secs(10);
const RCON_REUSE_LOCK_TIMEOUT: Duration = Duration::from_secs(4);
const RCON_CLOSE_TIMEOUT: Duration = Duration::from_secs(2);
const RCON_CONNECT_LOCK_TIMEOUT: Duration = Duration::from_secs(12);
const HEARTBEAT_POLL_CONCURRENCY: usize = 4;

/// Base delay between retries (multiplied by attempt number for linear backoff)
const RETRY_BASE_DELAY: Duration = Duration::from_millis(500);

struct RconSession {
    connection: Arc<Mutex<ArkRconClient>>,
    address: String,
    port: u16,
    password: String,
}

/// One operation at a time per signed server ID, including read-only reconnects.
/// A Stop gets priority over queued heartbeat and chat requests.
#[derive(Default)]
struct ServerGate {
    io: Mutex<()>,
    stopping: AtomicBool,
}

impl ServerGate {
    fn check_available(&self) -> Result<(), String> {
        if self.stopping.load(Ordering::Acquire) {
            return Err("Server shutdown is already in progress.".to_owned());
        }
        Ok(())
    }

    async fn enter(&self) -> Result<tokio::sync::MutexGuard<'_, ()>, String> {
        self.check_available()?;
        let guard = tokio::time::timeout(RCON_CONNECT_LOCK_TIMEOUT, self.io.lock())
            .await
            .map_err(|_| "RCON is busy with another command. Please retry.".to_owned())?;
        self.check_available()?;
        Ok(guard)
    }
}

/// Held until process exit is verified, including while the RCON socket is closed.
/// Dropping the reservation also handles early return and task cancellation.
pub(crate) struct ShutdownReservation {
    gate: Arc<ServerGate>,
    service: RconService,
    key: i64,
}

impl Drop for ShutdownReservation {
    fn drop(&mut self) {
        self.gate.stopping.store(false, Ordering::Release);
    }
}

impl ShutdownReservation {
    /// Drain any in-flight command before taking the existing authenticated session
    /// out of the shared pool. A cancelled save then drops the socket, never reuses it.
    pub(crate) async fn take_client(
        &self,
        host: &str,
        port: u16,
        password: &str,
    ) -> Result<tokio::sync::OwnedMutexGuard<ArkRconClient>, String> {
        let _io = tokio::time::timeout(Duration::from_secs(30), self.gate.io.lock())
            .await
            .map_err(|_| "Waiting for pending RCON commands timed out. Please retry.".to_owned())?;
        let connected = self.service.connect_inner(self.key, host, port, password).await?;
        if !connected.success {
            return Err("RCON connection rejected".to_owned());
        }
        let session = self.service.sessions.lock().await.remove(&self.key)
            .ok_or("RCON session closed before SaveWorld")?;
        session.connection.try_lock_owned().map_err(|_| "RCON session still busy".to_owned())
    }

    pub(crate) async fn disconnect(&self) {
        if let Ok(_io) = tokio::time::timeout(Duration::from_secs(10), self.gate.io.lock()).await {
            let _ = self.service.disconnect_inner(self.key).await;
        }
    }
}

#[derive(Clone)]
pub struct RconService {
    sessions: Arc<Mutex<HashMap<i64, RconSession>>>,
    server_gates: Arc<std::sync::Mutex<HashMap<i64, Weak<ServerGate>>>>,
    app_handle: Arc<Mutex<Option<tauri::AppHandle>>>,
}

impl RconService {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            server_gates: Arc::new(std::sync::Mutex::new(HashMap::new())),
            app_handle: Arc::new(Mutex::new(None)),
        }
    }

    pub fn with_app_handle(app_handle: tauri::AppHandle) -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            server_gates: Arc::new(std::sync::Mutex::new(HashMap::new())),
            app_handle: Arc::new(Mutex::new(Some(app_handle))),
        }
    }

    fn server_gate(&self, server_id: i64) -> Arc<ServerGate> {
        let mut map = self.server_gates.lock().unwrap_or_else(|p| p.into_inner());
        map.retain(|_, weak| weak.strong_count() > 0);
        if let Some(existing) = map.get(&server_id).and_then(Weak::upgrade) {
            return existing;
        }
        let created = Arc::new(ServerGate::default());
        map.insert(server_id, Arc::downgrade(&created));
        created
    }

    pub(crate) fn is_shutting_down(&self, key: i64) -> bool {
        self.server_gate(key).stopping.load(Ordering::Acquire)
    }

    /// ASE also has a short-lived client for console and scheduled commands.
    /// It must drain before a save and cannot open a new socket during DoExit.
    pub(crate) async fn run_external_command<T>(
        &self,
        key: i64,
        operation: impl std::future::Future<Output = Result<T, String>>,
    ) -> Result<T, String> {
        let gate = self.server_gate(key);
        let _io = gate.enter().await?;
        operation.await
    }

    pub(crate) fn reserve_shutdown(&self, key: i64) -> Result<ShutdownReservation, String> {
        let gate = self.server_gate(key);
        if gate.stopping.swap(true, Ordering::AcqRel) {
            return Err("Server shutdown is already in progress.".to_owned());
        }
        Ok(ShutdownReservation { gate, service: self.clone(), key })
    }

    /// Connect to a server's RCON with timeout and retry logic.
    /// Serializes connection establishment per server and reuses healthy existing connections
    /// to avoid colliding connections that freeze Unreal Engine's socket subsystem.
    pub async fn connect(
        &self,
        server_id: i64,
        address: &str,
        port: u16,
        password: &str,
    ) -> Result<RconResponse, String> {
        let gate = self.server_gate(server_id);
        let _io = gate.enter().await?;
        self.connect_inner(server_id, address, port, password).await
    }

    async fn connect_inner(
        &self,
        server_id: i64,
        address: &str,
        port: u16,
        password: &str,
    ) -> Result<RconResponse, String> {
        let clean_address = address.trim();

        // 1. Session reuse: Check if an active session already exists with matching port & credentials
        let existing_session = {
            let sessions = self.sessions.lock().await;
            sessions.get(&server_id).map(|s| {
                (
                    s.connection.clone(),
                    s.address.clone(),
                    s.port,
                    s.password.clone(),
                )
            })
        };

        if let Some((conn, addr, existing_port, existing_pwd)) = existing_session {
            if existing_port == port && existing_pwd == password && (addr == clean_address || (addr == "127.0.0.1" && matches!(clean_address,""|"0.0.0.0"|"localhost"))) {
                // Wait briefly for any in-flight command to finish instead of opening a
                // second colliding TCP socket to Unreal Engine's single-threaded RCON listener.
                let mut client = match tokio::time::timeout(RCON_REUSE_LOCK_TIMEOUT, conn.lock()).await {
                    Ok(c) => c,
                    Err(_) => {
                        return Err(format!(
                            "RCON connection for server #{} is currently busy with another command",
                            server_id
                        ));
                    }
                };
                log::info!(
                    "[RCON] Found existing session for server {} at {}:{}. Verifying liveness...",
                    server_id,
                    addr,
                    port
                );
                match tokio::time::timeout(Duration::from_secs(4), client.send_command("GetChat")).await {
                    Ok(Ok(_)) => {
                        log::info!(
                            "[RCON] Existing session for server {} is healthy. Reusing connection.",
                            server_id
                        );
                        return Ok(RconResponse {
                            success: true,
                            message: format!("Connected to RCON at {}:{}", addr, port),
                            data: None,
                        });
                    }
                    Ok(Err(e)) => {
                        log::warn!(
                            "[RCON] Existing session for server {} was unresponsive ({}). Cleaning up before reconnecting.",
                            server_id,
                            e
                        );
                        let _ = tokio::time::timeout(RCON_CLOSE_TIMEOUT, client.close()).await;
                        drop(client);
                        let mut sessions = self.sessions.lock().await;
                        sessions.remove(&server_id);
                    }
                    Err(_) => {
                        log::warn!(
                            "[RCON] Existing session liveness probe timed out for server {}. Cleaning up before reconnecting.",
                            server_id
                        );
                        let _ = tokio::time::timeout(RCON_CLOSE_TIMEOUT, client.close()).await;
                        drop(client);
                        let mut sessions = self.sessions.lock().await;
                        sessions.remove(&server_id);
                    }
                }
            } else {
                // Port or password changed: remove session first, drop global map lock, then close socket.
                let removed = {
                    let mut sessions = self.sessions.lock().await;
                    sessions.remove(&server_id)
                };
                if let Some(s) = removed {
                    if let Ok(mut c) = tokio::time::timeout(RCON_CLOSE_TIMEOUT, s.connection.lock()).await {
                        let _ = tokio::time::timeout(RCON_CLOSE_TIMEOUT, c.close()).await;
                    }
                }
            }
        }

        let is_unspecified_or_loopback = clean_address.is_empty()
            || clean_address == "0.0.0.0"
            || clean_address == "127.0.0.1"
            || clean_address.eq_ignore_ascii_case("localhost");

        // Never send credentials or commands to a different interface on failure.
        let host = if is_unspecified_or_loopback {"127.0.0.1"} else {clean_address};
        let targets = [format!("{host}:{port}")];

        log::info!(
            "[RCON] Attempting to connect to server {} at targets {:?}",
            server_id,
            targets
        );

        let mut last_error = String::new();

        for attempt in 1..=MAX_RETRIES {
            for addr in &targets {
                log::info!(
                    "[RCON] Connection attempt {}/{} for server {} at {}",
                    attempt,
                    MAX_RETRIES,
                    server_id,
                    addr
                );

                match tokio::time::timeout(
                    RCON_CONNECT_TIMEOUT,
                    ArkRconClient::connect(addr, password),
                )
                .await
                {
                    Ok(Ok(conn)) => {
                        let mut sessions = self.sessions.lock().await;
                        sessions.insert(
                            server_id,
                            RconSession {
                                connection: Arc::new(Mutex::new(conn)),
                                address: if is_unspecified_or_loopback {
                                    "127.0.0.1".to_string()
                                } else {
                                    clean_address.to_string()
                                },
                                port,
                                password: password.to_string(),
                            },
                        );
                        log::info!(
                            "[RCON] Successfully connected and authenticated to server {} at {} on attempt {}",
                            server_id,
                            addr,
                            attempt
                        );
                        return Ok(RconResponse {
                            success: true,
                            message: format!("Connected to RCON at {}", addr),
                            data: None,
                        });
                    }
                    Ok(Err(err_str)) => {
                        if err_str.contains("Authentication Failed") {
                            log::error!(
                                "[RCON] Authentication failed for server {} at {} — wrong admin password",
                                server_id,
                                addr
                            );
                            return Err(
                                "Authentication Failed: The admin password was rejected by the server."
                                    .to_string(),
                            );
                        }
                        last_error = err_str;
                        log::warn!(
                            "[RCON] Attempt {}/{} failed for server {} at {}: {}",
                            attempt,
                            MAX_RETRIES,
                            server_id,
                            addr,
                            last_error
                        );
                    }
                    Err(_) => {
                        last_error = format!("RCON connection timed out after {:?}", RCON_CONNECT_TIMEOUT);
                        log::warn!(
                            "[RCON] Attempt {}/{} timed out for server {} at {}",
                            attempt,
                            MAX_RETRIES,
                            server_id,
                            addr
                        );
                    }
                }
            }

            // Don't sleep after the last attempt
            if attempt < MAX_RETRIES {
                let delay = RETRY_BASE_DELAY * attempt;
                log::info!(
                    "[RCON] Waiting {}ms before retry for server {}...",
                    delay.as_millis(),
                    server_id
                );
                tokio::time::sleep(delay).await;
            }
        }

        log::error!(
            "[RCON] All {} connection attempts exhausted for server {}. Last error: {}",
            MAX_RETRIES,
            server_id,
            last_error
        );
        Err(format!(
            "Failed to connect to RCON after {} attempts. Last error: {}",
            MAX_RETRIES, last_error
        ))
    }

    /// Disconnect from a server's RCON
    pub async fn disconnect(&self, server_id: i64) -> Result<RconResponse, String> {
        let gate = self.server_gate(server_id);
        let _io = gate.enter().await?;
        self.disconnect_inner(server_id).await
    }

    async fn disconnect_inner(&self, server_id: i64) -> Result<RconResponse, String> {
        let session_opt = {
            let mut sessions = self.sessions.lock().await;
            sessions.remove(&server_id)
        };

        if let Some(session) = session_opt {
            if let Ok(mut client) = tokio::time::timeout(RCON_CLOSE_TIMEOUT, session.connection.lock()).await {
                let _ = tokio::time::timeout(RCON_CLOSE_TIMEOUT, client.close()).await;
            }
            log::info!("[RCON] Disconnected from server {}", server_id);
            Ok(RconResponse {
                success: true,
                message: "Disconnected from RCON".to_string(),
                data: None,
            })
        } else {
            log::warn!(
                "[RCON] Disconnect requested but no active connection for server {}",
                server_id
            );
            Err("No active RCON connection for this server".to_string())
        }
    }

    /// Send an RCON command with timeout protection.
    /// If the connection is stale (server restarted), attempts auto-reconnect ONCE.
    pub async fn send_command(
        &self,
        server_id: i64,
        command: &str,
    ) -> Result<RconResponse, String> {
        let trimmed = command.trim();
        let lower = trimmed.to_lowercase();
        if lower == "doexit" || lower == "quit" {
            return match self.send_shutdown_command(server_id, trimmed).await {
                Ok(ShutdownCommandResult::Acknowledged(body)) => Ok(RconResponse {
                    success: true,
                    message: "Shutdown command acknowledged".to_string(),
                    data: Some(body),
                }),
                Ok(ShutdownCommandResult::ConnectionClosedAfterSend) => Ok(RconResponse {
                    success: true,
                    message: "Shutdown command sent (server closed RCON connection as expected)"
                        .to_string(),
                    data: None,
                }),
                Ok(ShutdownCommandResult::TimedOutAfterSend) => Ok(RconResponse {
                    success: true,
                    message: "Shutdown command sent (awaiting process exit)".to_string(),
                    data: None,
                }),
                Err(e) => Err(e),
            };
        }
        let gate = self.server_gate(server_id);
        let _io = gate.enter().await?;
        let mut command_owned = trimmed.to_string();
        let mut broadcast_msg: Option<String> = None;

        if lower.starts_with("broadcast ") {
            let msg_trimmed = trimmed[10..].trim();
            if !msg_trimmed.is_empty() {
                let clean = msg_trimmed.trim_matches('"');
                broadcast_msg = Some(clean.to_string());
                if !msg_trimmed.starts_with('"') || !msg_trimmed.ends_with('"') {
                    command_owned = format!("Broadcast \"{}\"", clean);
                }
            }
        } else if lower.starts_with("cheat broadcast ") {
            let msg_trimmed = trimmed[16..].trim();
            if !msg_trimmed.is_empty() {
                let clean = msg_trimmed.trim_matches('"');
                broadcast_msg = Some(clean.to_string());
                if !msg_trimmed.starts_with('"') || !msg_trimmed.ends_with('"') {
                    command_owned = format!("Broadcast \"{}\"", clean);
                }
            }
        } else if lower.starts_with("admincheat broadcast ") {
            let msg_trimmed = trimmed[21..].trim();
            if !msg_trimmed.is_empty() {
                let clean = msg_trimmed.trim_matches('"');
                broadcast_msg = Some(clean.to_string());
                if !msg_trimmed.starts_with('"') || !msg_trimmed.ends_with('"') {
                    command_owned = format!("Broadcast \"{}\"", clean);
                }
            }
        } else if lower.starts_with("serverchat ") {
            let msg_trimmed = trimmed[11..].trim();
            if !msg_trimmed.is_empty() && (!msg_trimmed.starts_with('"') || !msg_trimmed.ends_with('"')) {
                command_owned = format!("ServerChat \"{}\"", msg_trimmed.trim_matches('"'));
            }
        } else if lower.starts_with("cheat serverchat ") {
            let msg_trimmed = trimmed[17..].trim();
            if !msg_trimmed.is_empty() && (!msg_trimmed.starts_with('"') || !msg_trimmed.ends_with('"')) {
                command_owned = format!("ServerChat \"{}\"", msg_trimmed.trim_matches('"'));
            }
        } else if lower.starts_with("admincheat serverchat ") {
            let msg_trimmed = trimmed[22..].trim();
            if !msg_trimmed.is_empty() && (!msg_trimmed.starts_with('"') || !msg_trimmed.ends_with('"')) {
                command_owned = format!("ServerChat \"{}\"", msg_trimmed.trim_matches('"'));
            }
        } else if lower.starts_with("serverchatsilent ") {
            let msg_trimmed = trimmed[17..].trim();
            if !msg_trimmed.is_empty() && (!msg_trimmed.starts_with('"') || !msg_trimmed.ends_with('"')) {
                command_owned = format!("ServerChatSilent \"{}\"", msg_trimmed.trim_matches('"'));
            }
        } else if lower.starts_with("cheat serverchatsilent ") {
            let msg_trimmed = trimmed[23..].trim();
            if !msg_trimmed.is_empty() && (!msg_trimmed.starts_with('"') || !msg_trimmed.ends_with('"')) {
                command_owned = format!("ServerChatSilent \"{}\"", msg_trimmed.trim_matches('"'));
            }
        } else if lower.starts_with("admincheat serverchatsilent ") {
            let msg_trimmed = trimmed[28..].trim();
            if !msg_trimmed.is_empty() && (!msg_trimmed.starts_with('"') || !msg_trimmed.ends_with('"')) {
                command_owned = format!("ServerChatSilent \"{}\"", msg_trimmed.trim_matches('"'));
            }
        }

        let session_info = {
            let sessions = self.sessions.lock().await;
            sessions.get(&server_id).map(|s| {
                (
                    s.connection.clone(),
                    s.address.clone(),
                    s.port,
                    s.password.clone(),
                )
            })
        };

        if let Some((conn, address, port, password)) = session_info {
            log::debug!("[RCON] Sending command to server {}", server_id);
            let mut client = match tokio::time::timeout(RCON_COMMAND_TIMEOUT, conn.lock()).await {
                Ok(c) => c,
                Err(_) => {
                    return Err(format!(
                        "RCON connection for server #{} is busy (command timed out waiting for lock)",
                        server_id
                    ));
                }
            };

            // In ASA, native RCON Broadcast commands are bugged/suppressed in ArkAscendedServer.exe.
            // Dual-dispatch ServerChat so announcements render reliably in the in-game chat box for players.
            if let Some(clean_msg) = &broadcast_msg {
                if !clean_msg.is_empty() {
                    let chat_cmd = format!("ServerChat \"[ANNOUNCEMENT] {}\"", clean_msg);
                    let _ = tokio::time::timeout(
                        RCON_COMMAND_TIMEOUT,
                        client.send_command(&chat_cmd),
                    )
                    .await;
                }
            }

            let send_res = match tokio::time::timeout(
                RCON_COMMAND_TIMEOUT,
                client.send_command(&command_owned),
            )
            .await
            {
                Ok(r) => r,
                Err(_) => Err(format!(
                    "RCON command timed out after {:?} (execution outcome uncertain; not auto-retried)",
                    RCON_COMMAND_TIMEOUT
                )),
            };

            match send_res {
                Ok(response) => {
                    check_reply(&response)?;
                    Ok(RconResponse {
                        success: true,
                        message: "Command executed".to_string(),
                        data: Some(response),
                    })
                }
                Err(e) => {
                    let _ = tokio::time::timeout(Duration::from_secs(2), client.close()).await;
                    drop(client);
                    // A command may have run before the connection closed/timed out. Never replay writes.
                    if !matches!(command_owned.trim().to_ascii_lowercase().as_str(),"listplayers"|"getchat"|"gettimeofday") {
                        self.sessions.lock().await.remove(&server_id);
                        return Err(e);
                    }
                    let addr = format!("{}:{}", address, port);
                    self.try_reconnect_and_retry(server_id, &addr, &password, &command_owned)
                        .await
                }
            }
        } else {
            // Check if we can automatically establish the connection
            let mut auto_connected = false;
            let mut ip = String::new();
            let mut port = 0u16;
            let mut pwd = String::new();

            if let Some(app_handle) = self.app_handle.try_lock().ok().and_then(|guard| guard.clone()) {
                let db_res = crate::services::discord::bridge_core::run_db_blocking(
                    "RCON",
                    "auto_connect_lookup",
                    move || {
                        let Some(state) = app_handle.try_state::<crate::AppState>() else {
                            return Ok(None);
                        };
                        let Ok(db) = state.db.lock() else {
                            return Ok(None);
                        };
                        let Ok(conn) = db.get_connection() else {
                            return Ok(None);
                        };
                        if server_id > 0 {
                            if let Ok(mut stmt) = conn.prepare("SELECT COALESCE(NULLIF(NULLIF(ip_address, ''), '0.0.0.0'), '127.0.0.1'), rcon_port, admin_password, status FROM servers WHERE id = ?1") {
                                if let Ok(mut rows) = stmt.query([server_id]) {
                                    if let Ok(Some(row)) = rows.next() {
                                        let status = row.get::<_, String>(3).unwrap_or_default();
                                        if status != "online" && status != "running" {
                                            return Err(format!("Server #{} is currently {} (not running). Cannot connect to RCON.", server_id, status));
                                        }
                                        if let (Ok(db_ip), Ok(db_port), Ok(db_pwd)) = (row.get::<_, String>(0), row.get::<_, i64>(1), row.get::<_, String>(2)) {
                                            return Ok(Some((db_ip, db_port as u16, db_pwd)));
                                        }
                                    }
                                }
                            }
                        } else if server_id < 0 {
                            let clean_id = server_id.abs();
                            if let Ok(mut stmt) = conn.prepare("SELECT COALESCE(NULLIF(NULLIF(ip_address, ''), '0.0.0.0'), '127.0.0.1'), rcon_port, COALESCE(NULLIF(rcon_password, ''), admin_password), status FROM ase_servers WHERE id = ?1") {
                                if let Ok(mut rows) = stmt.query([clean_id]) {
                                    if let Ok(Some(row)) = rows.next() {
                                        let status = row.get::<_, String>(3).unwrap_or_default();
                                        if status != "online" && status != "running" {
                                            return Err(format!("Server #{} is currently {} (not running). Cannot connect to RCON.", clean_id, status));
                                        }
                                        if let (Ok(db_ip), Ok(db_port), Ok(db_pwd)) = (row.get::<_, String>(0), row.get::<_, i64>(1), row.get::<_, String>(2)) {
                                            return Ok(Some((db_ip, db_port as u16, db_pwd)));
                                        }
                                    }
                                }
                            }
                        }
                        Ok(None)
                    },
                )
                .await?;

                if let Some((db_ip, db_port, db_pwd)) = db_res? {
                    ip = db_ip;
                    port = db_port;
                    pwd = db_pwd;
                    auto_connected = true;
                }
            }

            if auto_connected && !pwd.is_empty() {
                log::info!(
                    "[RCON] No active session for server {}. Attempting auto-connect to {}:{}...",
                    server_id,
                    ip,
                    port
                );
                // Sanitize any corrupted ?ServerPassword= suffixes from the database
                let clean_password = pwd
                    .split("?ServerPassword=")
                    .next()
                    .unwrap_or(&pwd)
                    .to_string();

                if let Ok(resp) = self.connect_inner(server_id, &ip, port, &clean_password).await {
                    if resp.success {
                        log::info!("[RCON] Auto-connect successful for server {}. Retrying command...", server_id);
                        let conn_opt = {
                            let sessions = self.sessions.lock().await;
                            sessions.get(&server_id).map(|s| s.connection.clone())
                        };
                        if let Some(conn) = conn_opt {
                            let mut client = match tokio::time::timeout(RCON_COMMAND_TIMEOUT, conn.lock()).await {
                                Ok(c) => c,
                                Err(_) => return Err("RCON connection busy after auto-connect".to_string()),
                            };
                            let send_res = tokio::time::timeout(
                                RCON_COMMAND_TIMEOUT,
                                client.send_command(&command_owned),
                            )
                            .await
                            .map_err(|_| "Command timed out after auto-connect".to_string())
                            .and_then(|r| r);
                            match send_res {
                                Ok(response) => {
                                    check_reply(&response)?;
                                    return Ok(RconResponse {
                                        success: true,
                                        message: "Command executed after auto-connect".to_string(),
                                        data: Some(response),
                                    });
                                }
                                Err(e) => {
                                    return Err(format!("Command failed after auto-connect: {}", e));
                                }
                            }
                        }
                    }
                }
                // If auto-connect or retry failed:
                return Err("No active RCON connection, and auto-connection failed".to_string());
            }

            Err("No active RCON connection for this server".to_string())
        }
    }

    /// Attempt a single reconnection and retry the command.
    async fn try_reconnect_and_retry(
        &self,
        server_id: i64,
        addr: &str,
        password: &str,
        command: &str,
    ) -> Result<RconResponse, String> {
        let conn_res = match tokio::time::timeout(
            RCON_CONNECT_TIMEOUT,
            ArkRconClient::connect(addr, password),
        )
        .await
        {
            Ok(r) => r,
            Err(_) => Err(format!("RCON reconnect timed out after {:?}", RCON_CONNECT_TIMEOUT)),
        };
        match conn_res {
            Ok(new_conn) => {
                log::info!("[RCON] Auto-reconnect successful for server {}", server_id);
                let new_conn_arc = Arc::new(Mutex::new(new_conn));
                {
                    let mut sessions = self.sessions.lock().await;
                    if let Some(s) = sessions.get_mut(&server_id) {
                        s.connection = new_conn_arc.clone();
                    }
                }

                let mut client = match tokio::time::timeout(RCON_COMMAND_TIMEOUT, new_conn_arc.lock()).await {
                    Ok(c) => c,
                    Err(_) => return Err("Connection lost — reconnect lock timed out".to_string()),
                };
                let retry_res = tokio::time::timeout(
                    RCON_COMMAND_TIMEOUT,
                    client.send_command(command),
                )
                .await
                .map_err(|_| "Command timed out after auto-reconnect".to_string())
                .and_then(|r| r);
                match retry_res {
                    Ok(response) => {
                        check_reply(&response)?;
                        Ok(RconResponse {
                            success: true,
                            message: "Command executed after auto-reconnect".to_string(),
                            data: Some(response),
                        })
                    }
                    Err(retry_err) => {
                        log::error!(
                            "[RCON] Command failed again after auto-reconnect for server {}: {}",
                            server_id,
                            retry_err
                        );
                        let _ = client.close().await;
                        drop(client);
                        let mut sessions = self.sessions.lock().await;
                        sessions.remove(&server_id);
                        Err(format!(
                            "Connection lost and recovery failed: {}",
                            retry_err
                        ))
                    }
                }
            }
            Err(e) => {
                log::error!(
                    "[RCON] Auto-reconnect authentication failed for server {}: {}",
                    server_id,
                    e
                );
                let session_opt = {
                    let mut sessions = self.sessions.lock().await;
                    sessions.remove(&server_id)
                };
                if let Some(s) = session_opt {
                    if let Ok(mut c) = s.connection.try_lock() {
                        let _ = c.close().await;
                    }
                }
                Err(format!("Connection lost — reconnect failed: {}", e))
            }
        }
    }

    /// Get list of online players
    pub async fn get_players(&self, server_id: i64) -> Result<Vec<RconPlayer>, String> {
        let response = self.send_command(server_id, "ListPlayers").await?;

        if let Some(data) = response.data {
            let players = parse_player_list(&data);
            Ok(players)
        } else {
            Ok(vec![])
        }
    }

    /// Broadcast a message to all players
    pub async fn broadcast(&self, server_id: i64, message: &str) -> Result<RconResponse, String> {
        let trimmed = message.trim();
        let mut command = String::from("Broadcast ");
        if trimmed.starts_with('"') && trimmed.ends_with('"') {
            command.push_str(trimmed);
        } else {
            command.push('"');
            command.push_str(trimmed);
            command.push('"');
        }
        self.send_command(server_id, &command).await
    }

    /// Send a global in-game chat message to players (ServerChat - without [ANNOUNCEMENT] banner prefix)
    pub async fn server_chat(&self, server_id: i64, message: &str) -> Result<RconResponse, String> {
        let trimmed = message.trim();
        let mut command = String::from("ServerChat ");
        if trimmed.starts_with('"') && trimmed.ends_with('"') {
            command.push_str(trimmed);
        } else {
            command.push('"');
            command.push_str(trimmed);
            command.push('"');
        }
        self.send_command(server_id, &command).await
    }


    /// Kick a player
    pub async fn kick_player(
        &self,
        server_id: i64,
        steam_id: &str,
        reason: Option<&str>,
    ) -> Result<RconResponse, String> {
        let command = match reason {
            Some(r) => format!("KickPlayer {} {}", steam_id, r),
            None => format!("KickPlayer {}", steam_id),
        };
        self.send_command(server_id, &command).await
    }

    /// Ban a player
    pub async fn ban_player(&self, server_id: i64, steam_id: &str) -> Result<RconResponse, String> {
        let command = format!("BanPlayer {}", steam_id);
        self.send_command(server_id, &command).await
    }

    /// Unban a player
    pub async fn unban_player(
        &self,
        server_id: i64,
        steam_id: &str,
    ) -> Result<RconResponse, String> {
        let command = format!("UnbanPlayer {}", steam_id);
        self.send_command(server_id, &command).await
    }

    /// Save the world
    pub async fn save_world(&self, server_id: i64) -> Result<RconResponse, String> {
        self.send_command(server_id, "SaveWorld").await
    }

    /// Destroy all wild dinos
    pub async fn destroy_wild_dinos(&self, server_id: i64) -> Result<RconResponse, String> {
        self.send_command(server_id, "DestroyWildDinos").await
    }

    /// Set time of day
    pub async fn set_time(
        &self,
        server_id: i64,
        hour: u8,
        minute: u8,
    ) -> Result<RconResponse, String> {
        let command = format!("SetTimeOfDay {:02}:{:02}", hour, minute);
        self.send_command(server_id, &command).await
    }

    /// Send a private message to a player
    pub async fn message_player(
        &self,
        server_id: i64,
        steam_id: &str,
        message: &str,
    ) -> Result<RconResponse, String> {
        let command = format!("ServerChatTo {} {}", steam_id, message);
        self.send_command(server_id, &command).await
    }

    /// Sends a shutdown command (`DoExit` / `Quit`) with bounded timeout and NO auto-reconnect retry.
    /// Removes and closes the session afterward so dead sockets are never left behind.
    pub async fn send_shutdown_command(
        &self,
        server_id: i64,
        command: &str,
    ) -> Result<ShutdownCommandResult, String> {
        let gate = self.server_gate(server_id);
        let _io = gate.enter().await?;
        let session_opt = {
            let mut sessions = self.sessions.lock().await;
            sessions.remove(&server_id)
        };

        let Some(session) = session_opt else {
            return Err("No active RCON connection for this server".to_string());
        };

        log::info!(
            "[RCON] Sending shutdown command '{}' to server {} (no reconnect on EOF)...",
            command,
            server_id
        );

        let mut client = match tokio::time::timeout(Duration::from_secs(5), session.connection.lock()).await {
            Ok(c) => c,
            Err(_) => {
                return Err(format!(
                    "RCON connection for server #{} is busy (timed out waiting to send shutdown command)",
                    server_id
                ));
            }
        };
        let result = client
            .send_shutdown_command(command, Duration::from_secs(6))
            .await;
        let _ = tokio::time::timeout(RCON_CLOSE_TIMEOUT, client.close()).await;

        match &result {
            Ok(ShutdownCommandResult::Acknowledged(_)) => {
                log::info!("[RCON] Shutdown command '{}' acknowledged by server {}", command, server_id);
            }
            Ok(ShutdownCommandResult::ConnectionClosedAfterSend) => {
                log::info!(
                    "[RCON] Shutdown command '{}' sent to server {}; socket closed as expected during exit",
                    command,
                    server_id
                );
            }
            Ok(ShutdownCommandResult::TimedOutAfterSend) => {
                log::warn!(
                    "[RCON] Shutdown command '{}' sent to server {}; no reply within 6s (verifying process exit)",
                    command,
                    server_id
                );
            }
            Err(e) => {
                log::warn!(
                    "[RCON] Shutdown command '{}' failed for server {}: {}",
                    command,
                    server_id,
                    e
                );
            }
        }

        result
    }

    /// Check if connected to a server
    pub async fn is_connected(&self, server_id: i64) -> bool {
        let sessions = self.sessions.lock().await;
        sessions.contains_key(&server_id)
    }

    pub fn spawn_heartbeat(&self, app_handle: tauri::AppHandle) {
        {
            if let Ok(mut handle) = self.app_handle.try_lock() {
                *handle = Some(app_handle.clone());
            }
        }
        let service = self.clone();
        tauri::async_runtime::spawn(async move {
            log::info!("[RCON] Starting background player count heartbeat task...");
            // Initial delay to let servers finish starting
            tokio::time::sleep(Duration::from_secs(10)).await;
            let mut interval = tokio::time::interval(Duration::from_secs(30));

            loop {
                interval.tick().await;

                // Step 1: Query DB for all running/online servers with RCON enabled off the Tokio worker thread
                let ah_db = app_handle.clone();
                let servers_to_poll: Vec<(i64, String, u16, String)> =
                    crate::services::discord::bridge_core::run_db_blocking(
                        "RCON",
                        "heartbeat_query",
                        move || {
                            let Some(state) = ah_db.try_state::<crate::AppState>() else {
                                return Vec::new();
                            };
                            let Ok(db) = state.db.lock() else {
                                return Vec::new();
                            };
                            let Ok(conn) = db.get_connection() else {
                                return Vec::new();
                            };
                            let mut stmt = match conn.prepare(
                                "SELECT id, COALESCE(NULLIF(NULLIF(ip_address, ''), '0.0.0.0'), '127.0.0.1') AS ip_address, rcon_port, admin_password \
                                 FROM servers \
                                 WHERE status IN ('running', 'online') \
                                   AND rcon_enabled = 1 \
                                   AND admin_password IS NOT NULL \
                                   AND admin_password != '' \
                                 UNION ALL \
                                 SELECT -id AS id, COALESCE(NULLIF(NULLIF(ip_address, ''), '0.0.0.0'), '127.0.0.1') AS ip_address, rcon_port, COALESCE(NULLIF(rcon_password, ''), admin_password) AS rcon_pwd \
                                 FROM ase_servers \
                                 WHERE status IN ('running', 'online') \
                                   AND COALESCE(NULLIF(rcon_password, ''), admin_password) IS NOT NULL \
                                   AND COALESCE(NULLIF(rcon_password, ''), admin_password) != ''",
                            ) {
                                Ok(s) => s,
                                Err(e) => {
                                    log::warn!("[RCON Heartbeat] Failed to prepare query: {}", e);
                                    return Vec::new();
                                }
                            };
                            let rows = stmt.query_map([], |row| {
                                Ok((
                                    row.get::<_, i64>(0)?,
                                    row.get::<_, String>(1)?,
                                    row.get::<_, u16>(2)?,
                                    row.get::<_, String>(3)?,
                                ))
                            });
                            match rows {
                                Ok(iter) => iter.filter_map(|r| r.ok()).collect(),
                                Err(_) => Vec::new(),
                            }
                        },
                    )
                    .await
                    .unwrap_or_default();

                // Note: no early `continue` when servers_to_poll is empty — Step 3 must
                // still run so sessions are cleaned up after the last server stops.

                // Step 2: Poll running servers with bounded concurrency so one hung server cannot
                // block polling or stale-session cleanup for all other servers.
                let poll_items = servers_to_poll.clone();
                let svc_poll = service.clone();
                let ah_poll = app_handle.clone();
                crate::services::discord::bridge_core::run_bounded_fanout(
                    poll_items,
                    HEARTBEAT_POLL_CONCURRENCY,
                    move |(server_id, address, rcon_port, password)| {
                        let svc = svc_poll.clone();
                        let ah = ah_poll.clone();
                        async move {
                            // Never fight an in-progress shutdown for the server's RCON socket.
                            if let Some(guardian) = ah.try_state::<crate::services::guardian::GuardianState>() {
                                let is_stopping = if let Ok(g) = guardian.0.try_lock() {
                                    g.stopping_servers
                                        .try_lock()
                                        .map(|s| s.contains(&server_id))
                                        .unwrap_or(false)
                                } else {
                                    false
                                };
                                if is_stopping {
                                    log::debug!(
                                        "[RCON Heartbeat] Skipping server {} (shutdown in progress)",
                                        server_id
                                    );
                                    return;
                                }
                            }

                            // Sanitize password (same as rcon_connect command)
                            let clean_password = password
                                .split("?ServerPassword=")
                                .next()
                                .unwrap_or(&password)
                                .to_string();

                            // Auto-connect if no active session exists
                            if !svc.is_connected(server_id).await {
                                let clean_addr = if address.trim().is_empty()
                                    || address == "0.0.0.0"
                                    || address.eq_ignore_ascii_case("localhost")
                                {
                                    "127.0.0.1"
                                } else {
                                    address.as_str()
                                };
                                log::info!(
                                    "[RCON Heartbeat] Auto-connecting to server {} at {}:{} for player tracking",
                                    server_id, clean_addr, rcon_port
                                );
                                if let Err(e) = svc
                                    .connect(server_id, clean_addr, rcon_port, &clean_password)
                                    .await
                                {
                                    log::debug!(
                                        "[RCON Heartbeat] Could not auto-connect to server {}: {} (will retry next cycle)",
                                        server_id, e
                                    );
                                    return;
                                }
                            }

                            // Now poll ListPlayers
                            match svc.send_command(server_id, "ListPlayers").await {
                                Ok(response) => {
                                    if let Some(data) = response.data {
                                        let players = parse_player_list(&data);
                                        if let Some(player_intel) = ah.try_state::<Arc<crate::services::player_intelligence::PlayerIntelligenceService>>() {
                                            player_intel.inner().sync_players(server_id, players).await;
                                        }
                                    }
                                }
                                Err(e) => {
                                    log::debug!(
                                        "[RCON Heartbeat] ListPlayers failed for server {}: {}",
                                        server_id, e
                                    );
                                }
                            }
                        }
                    },
                )
                .await;

                // Step 3: Clean up sessions for servers that are no longer running
                let running_ids: std::collections::HashSet<i64> = servers_to_poll.iter().map(|(id, _, _, _)| *id).collect();
                let stale_ids: Vec<i64> = {
                    let sessions = service.sessions.lock().await;
                    sessions.keys()
                        .filter(|id| !running_ids.contains(id))
                        .cloned()
                        .collect()
                };

                for stale_id in stale_ids {
                    // Clear player sessions for stopped servers
                    if let Some(player_intel) = app_handle.try_state::<Arc<crate::services::player_intelligence::PlayerIntelligenceService>>() {
                        player_intel.inner().clear_server_sessions(stale_id).await;
                    }

                    // Remove RCON session cleanly
                    let _ = service.disconnect(stale_id).await;
                }
            }
        });
    }
}

/// Parse the ListPlayers response into player objects
fn parse_player_list(data: &str) -> Vec<RconPlayer> {
    let mut players = Vec::new();

    // Format: "0. PlayerName, SteamID"
    for line in data.lines() {
        let line = line.trim();
        if line.is_empty() || line == "No Players Connected" {
            continue;
        }

        // Try to parse the player line
        if let Some(dot_pos) = line.find('.') {
            let id_str = &line[..dot_pos];
            let rest = &line[dot_pos + 1..].trim();

            if let Ok(id) = id_str.trim().parse::<i64>() {
                // Split by comma to get name and steam id
                let parts: Vec<&str> = rest.splitn(2, ',').collect();
                if parts.len() >= 2 {
                    let name = parts[0].trim().to_string();
                    let steam_id = parts[1].trim().to_string();

                    players.push(RconPlayer { id, name, steam_id });
                }
            }
        }
    }

    players
}

impl Default for RconService {
    fn default() -> Self {
        Self::new()
    }
}

/// ARK can send negative acknowledgements in a successful Source packet.
/// Never copy the reply into diagnostics since commands can contain secrets.
pub(crate) fn check_reply(body: &str) -> Result<(),String> {
    let value=body.trim_start().to_ascii_lowercase();
    if ["unknown command","command not recognized","command rejected","invalid command",
        "permission denied","access denied","not authorized","unauthorized","error",
        "command failed","failed to","saveworld failed","save failed","not allowed","rejected",
        "you do not have permission","unrecognized command","invalid password"]
        .iter().any(|prefix| value.starts_with(prefix)) {
        Err("Server rejected the RCON command".into())
    } else {Ok(())}
}

#[test]
fn rcon_negative_acknowledgements_are_sanitized() {
    for text in [" ERROR: fixture-secret","Unknown command","Permission denied","SaveWorld failed"] {
        assert!(!check_reply(text).unwrap_err().contains("fixture-secret"));
    }
    assert!(check_reply("World Saved").is_ok());
}

#[tokio::test]
async fn concurrent_connect_does_not_open_duplicate_tcp_socket() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let accept_count = Arc::new(AtomicUsize::new(0));
    let accept_count_srv = accept_count.clone();

    let server_task = tokio::spawn(async move {
        loop {
            let Ok((mut sock, _)) = listener.accept().await else {
                break;
            };
            accept_count_srv.fetch_add(1, Ordering::SeqCst);
            tokio::spawn(async move {
                let mut buf = [0u8; 256];
                loop {
                    let Ok(n) = sock.read(&mut buf).await else { break };
                    if n < 12 {
                        break;
                    }
                    let id = i32::from_le_bytes([buf[4], buf[5], buf[6], buf[7]]);
                    let ptype = i32::from_le_bytes([buf[8], buf[9], buf[10], buf[11]]);
                    if ptype == 3 {
                        // Simulate slightly slow UE5 auth response
                        tokio::time::sleep(Duration::from_millis(80)).await;
                        // Send auth response (type 2) matching request ID
                        let mut reply = Vec::with_capacity(14);
                        reply.extend_from_slice(&10i32.to_le_bytes());
                        reply.extend_from_slice(&id.to_le_bytes());
                        reply.extend_from_slice(&2i32.to_le_bytes());
                        reply.extend_from_slice(&[0u8, 0u8]);
                        if sock.write_all(&reply).await.is_err() {
                            break;
                        }
                    } else {
                        // Normal command response (type 0)
                        let body = b"OK";
                        let size = 10 + body.len() as i32;
                        let mut reply = Vec::with_capacity((size + 4) as usize);
                        reply.extend_from_slice(&size.to_le_bytes());
                        reply.extend_from_slice(&id.to_le_bytes());
                        reply.extend_from_slice(&0i32.to_le_bytes());
                        reply.extend_from_slice(body);
                        reply.extend_from_slice(&[0u8, 0u8]);
                        if sock.write_all(&reply).await.is_err() {
                            break;
                        }
                    }
                }
            });
        }
    });

    let svc = RconService::new();
    let svc1 = svc.clone();
    let svc2 = svc.clone();
    let port = addr.port();
    let (r1, r2) = tokio::join!(
        svc1.connect(77, "127.0.0.1", port, "secret"),
        svc2.connect(77, "127.0.0.1", port, "secret")
    );
    assert!(r1.is_ok(), "first connect failed: {:?}", r1);
    assert!(r2.is_ok(), "second connect failed: {:?}", r2);
    assert_eq!(
        accept_count.load(Ordering::SeqCst),
        1,
        "concurrent connects opened colliding TCP RCON sockets"
    );

    let _ = svc.disconnect(77).await;
    server_task.abort();
}
