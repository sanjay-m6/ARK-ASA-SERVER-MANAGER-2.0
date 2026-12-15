use crate::AppState;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{LazyLock, Mutex};
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::watch;

const WEB_PANEL_SETTINGS_KEY: &str = "web_panel_config";
const MAX_BODY_BYTES: usize = 64 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct WebPanelConfig {
    pub enabled: bool,
    pub allow_lan: bool,
    pub port: u16,
    pub api_token: String,
}

impl Default for WebPanelConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            allow_lan: false,
            port: 8484,
            api_token: generate_token(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebPanelStatus {
    pub running: bool,
    pub bind_address: String,
    pub local_url: String,
    pub lan_url: Option<String>,
    pub config: WebPanelConfig,
    pub last_error: Option<String>,
}

#[derive(Default)]
struct RuntimeSlot {
    running: bool,
    bound_addr: Option<SocketAddr>,
    shutdown_tx: Option<watch::Sender<bool>>,
    last_error: Option<String>,
}

static RUNTIME: LazyLock<Mutex<RuntimeSlot>> = LazyLock::new(|| Mutex::new(RuntimeSlot::default()));

pub fn generate_token() -> String {
    format!("{:016x}{:016x}", rand::random::<u64>(), rand::random::<u64>())
}

/// Constant-time token verification to prevent timing side channels.
pub fn verify_token(expected: &str, provided: &str) -> bool {
    let a = expected.as_bytes();
    let b = provided.as_bytes();
    if a.is_empty() || a.len() != b.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn load_config(conn: &rusqlite::Connection) -> WebPanelConfig {
    let mut cfg: WebPanelConfig = conn
        .query_row(
            "SELECT value FROM settings WHERE key = ?1",
            [WEB_PANEL_SETTINGS_KEY],
            |row| row.get::<_, String>(0),
        )
        .ok()
        .and_then(|json| serde_json::from_str(&json).ok())
        .unwrap_or_default();

    if cfg.api_token.trim().is_empty() {
        cfg.api_token = generate_token();
    }
    if cfg.port == 0 {
        cfg.port = 8484;
    }
    cfg
}

pub fn save_config(conn: &rusqlite::Connection, cfg: &WebPanelConfig) -> Result<(), String> {
    if cfg.port < 1024 {
        return Err("Web Admin Panel port must be between 1024 and 65535".to_string());
    }
    if cfg.api_token.trim().len() < 12 {
        return Err("API token must be at least 12 characters long".to_string());
    }
    let json = serde_json::to_string(cfg).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        rusqlite::params![WEB_PANEL_SETTINGS_KEY, json],
    )
    .map_err(|e| format!("Failed to save web panel config: {}", e))?;
    Ok(())
}

pub fn stop_server() {
    if let Ok(mut slot) = RUNTIME.lock() {
        if let Some(tx) = slot.shutdown_tx.take() {
            let _ = tx.send(true);
        }
        slot.running = false;
        slot.bound_addr = None;
    }
}

pub fn get_status(config: WebPanelConfig) -> WebPanelStatus {
    let (running, bound_addr, last_error) = RUNTIME
        .lock()
        .map(|s| (s.running, s.bound_addr, s.last_error.clone()))
        .unwrap_or((false, None, Some("Runtime state locked".to_string())));

    let port = bound_addr.map(|a| a.port()).unwrap_or(config.port);
    let bind_host = if config.allow_lan { "0.0.0.0" } else { "127.0.0.1" };
    let lan_url = if config.allow_lan {
        local_ip_address::local_ip()
            .ok()
            .map(|ip| format!("http://{}:{}", ip, port))
    } else {
        None
    };

    WebPanelStatus {
        running,
        bind_address: format!("{}:{}", bind_host, port),
        local_url: format!("http://127.0.0.1:{}", port),
        lan_url,
        config,
        last_error,
    }
}

pub async fn start_with_handler<F, Fut>(
    config: WebPanelConfig,
    handler: F,
) -> Result<SocketAddr, String>
where
    F: Fn(String, String, String) -> Fut + Send + Sync + 'static,
    Fut: std::future::Future<Output = (u16, String, Vec<u8>)> + Send + 'static,
{
    stop_server();

    let host = if config.allow_lan { "0.0.0.0" } else { "127.0.0.1" };
    let addr_str = format!("{}:{}", host, config.port);
    let listener = TcpListener::bind(&addr_str).await.map_err(|e| {
        if let Ok(mut slot) = RUNTIME.lock() {
            slot.last_error = Some(e.to_string());
        }
        format!("Failed to bind web admin panel on {}: {}", addr_str, e)
    })?;
    let local_addr = listener.local_addr().map_err(|e| e.to_string())?;
    let (tx, mut rx) = watch::channel(false);

    if let Ok(mut slot) = RUNTIME.lock() {
        slot.running = true;
        slot.bound_addr = Some(local_addr);
        slot.shutdown_tx = Some(tx);
        slot.last_error = None;
    }

    let token = config.api_token.clone();
    let handler = std::sync::Arc::new(handler);

    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = rx.changed() => {
                    if *rx.borrow() {
                        break;
                    }
                }
                accept_res = listener.accept() => {
                    let Ok((stream, _peer)) = accept_res else { continue };
                    let tok = token.clone();
                    let h = handler.clone();
                    tokio::spawn(async move {
                        handle_http_connection(stream, &tok, h).await;
                    });
                }
            }
        }
    });

    log::info!("🌐 [WebPanel] Remote Admin Panel listening on http://{}", local_addr);
    Ok(local_addr)
}

pub async fn start_from_db(app: &AppHandle) -> Result<WebPanelStatus, String> {
    let cfg = {
        let state = app.state::<AppState>();
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        load_config(&conn)
    };

    if !cfg.enabled {
        stop_server();
        return Ok(get_status(cfg));
    }

    let app_clone = app.clone();
    start_with_handler(cfg.clone(), move |method, path, body| {
        let app_handle = app_clone.clone();
        async move { dispatch_api_request(&app_handle, &method, &path, &body).await }
    })
    .await?;

    Ok(get_status(cfg))
}

async fn handle_http_connection<F, Fut>(
    mut stream: TcpStream,
    expected_token: &str,
    api_handler: std::sync::Arc<F>,
) where
    F: Fn(String, String, String) -> Fut + Send + Sync + 'static,
    Fut: std::future::Future<Output = (u16, String, Vec<u8>)> + Send + 'static,
{
    let mut reader = BufReader::new(&mut stream);
    let mut request_line = String::new();
    let Ok(n) = reader.read_line(&mut request_line).await else { return };
    if n == 0 {
        return;
    }

    let parts: Vec<&str> = request_line.split_whitespace().collect();
    if parts.len() < 2 {
        let _ = write_http_response(&mut stream, 400, "text/plain", b"Bad Request").await;
        return;
    }
    let method = parts[0].to_uppercase();
    let raw_target = parts[1];
    let path = raw_target.split('?').next().unwrap_or("/").to_string();

    let mut headers: HashMap<String, String> = HashMap::new();
    let mut header_count = 0usize;
    loop {
        header_count += 1;
        if header_count > 64 {
            let _ = write_http_response(&mut stream, 431, "text/plain", b"Headers Too Large").await;
            return;
        }
        let mut line = String::new();
        if reader.read_line(&mut line).await.unwrap_or(0) == 0 {
            return;
        }
        let trimmed = line.trim_end_matches(&['\r', '\n'][..]);
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    let content_len = headers
        .get("content-length")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(0);
    if content_len > MAX_BODY_BYTES {
        let _ = write_http_response(&mut stream, 413, "text/plain", b"Payload Too Large").await;
        return;
    }

    let mut body_bytes = vec![0u8; content_len];
    if content_len > 0 && reader.read_exact(&mut body_bytes).await.is_err() {
        return;
    }
    let body = String::from_utf8_lossy(&body_bytes).to_string();

    if method == "OPTIONS" {
        let _ = write_http_response(&mut stream, 204, "text/plain", b"").await;
        return;
    }

    if path == "/" || path == "/index.html" {
        let _ = write_http_response(
            &mut stream,
            200,
            "text/html; charset=utf-8",
            DASHBOARD_HTML.as_bytes(),
        )
        .await;
        return;
    }

    // All /api/* routes require strict constant-time token verification
    let auth_token = headers
        .get("authorization")
        .and_then(|h| h.strip_prefix("Bearer ").or_else(|| h.strip_prefix("bearer ")))
        .or_else(|| headers.get("x-api-key").map(|s| s.as_str()))
        .unwrap_or("");

    if !verify_token(expected_token, auth_token.trim()) {
        let _ = write_http_response(
            &mut stream,
            401,
            "application/json",
            br#"{"error":"Unauthorized: provide a valid API token"}"#,
        )
        .await;
        return;
    }

    let (status, content_type, resp_body) = (api_handler)(method, path, body).await;
    let _ = write_http_response(&mut stream, status, &content_type, &resp_body).await;
}

async fn write_http_response(
    stream: &mut TcpStream,
    status: u16,
    content_type: &str,
    body: &[u8],
) -> std::io::Result<()> {
    let reason = match status {
        200 => "OK",
        204 => "No Content",
        400 => "Bad Request",
        401 => "Unauthorized",
        404 => "Not Found",
        413 => "Payload Too Large",
        431 => "Request Header Fields Too Large",
        500 => "Internal Server Error",
        _ => "Error",
    };
    let head = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        status,
        reason,
        content_type,
        body.len()
    );
    stream.write_all(head.as_bytes()).await?;
    if !body.is_empty() {
        stream.write_all(body).await?;
    }
    stream.flush().await
}

fn json_resp(status: u16, val: serde_json::Value) -> (u16, String, Vec<u8>) {
    (
        status,
        "application/json; charset=utf-8".to_string(),
        serde_json::to_vec(&val).unwrap_or_else(|_| b"{}".to_vec()),
    )
}

async fn dispatch_api_request(
    app: &AppHandle,
    method: &str,
    path: &str,
    body: &str,
) -> (u16, String, Vec<u8>) {
    if method == "GET" && path == "/api/status" {
        let state = app.state::<AppState>();
        let (cpu_pct, used_ram_mb, total_ram_mb) = if let Ok(mut sys) = state.sys.lock() {
            sys.refresh_cpu_all();
            sys.refresh_memory();
            (
                sys.global_cpu_usage(),
                sys.used_memory() / (1024 * 1024),
                sys.total_memory() / (1024 * 1024),
            )
        } else {
            (0.0, 0, 0)
        };

        let player_counts = state.player_intelligence.get_player_counts().await;
        let mut servers = Vec::new();
        if let Ok(db) = state.db.lock() {
            if let Ok(conn) = db.get_connection() {
                if let Ok(mut stmt) = conn.prepare(
                    "SELECT id, name, map_name, status, game_port, query_port, max_players FROM servers ORDER BY id ASC",
                ) {
                    if let Ok(rows) = stmt.query_map([], |row| {
                        let id: i64 = row.get(0)?;
                        Ok(serde_json::json!({
                            "id": id,
                            "serverType": "ASA",
                            "name": row.get::<_, String>(1)?,
                            "mapName": row.get::<_, String>(2)?,
                            "status": row.get::<_, String>(3)?,
                            "gamePort": row.get::<_, i32>(4)?,
                            "queryPort": row.get::<_, i32>(5)?,
                            "maxPlayers": row.get::<_, i32>(6)?,
                            "playerCount": *player_counts.get(&id).unwrap_or(&0),
                        }))
                    }) {
                        servers.extend(rows.flatten());
                    }
                }
                if let Ok(mut stmt) = conn.prepare(
                    "SELECT id, name, map_name, status, port, query_port, max_players FROM ase_servers ORDER BY id ASC",
                ) {
                    if let Ok(rows) = stmt.query_map([], |row| {
                        let id: i64 = row.get(0)?;
                        Ok(serde_json::json!({
                            "id": id,
                            "serverType": "ASE",
                            "name": row.get::<_, String>(1)?,
                            "mapName": row.get::<_, String>(2)?,
                            "status": row.get::<_, String>(3)?,
                            "gamePort": row.get::<_, i32>(4)?,
                            "queryPort": row.get::<_, i32>(5)?,
                            "maxPlayers": row.get::<_, i32>(6)?,
                            "playerCount": *player_counts.get(&(-id.abs())).unwrap_or(&0),
                        }))
                    }) {
                        servers.extend(rows.flatten());
                    }
                }
            }
        }

        return json_resp(
            200,
            serde_json::json!({
                "cpuUsagePct": cpu_pct,
                "usedRamMb": used_ram_mb,
                "totalRamMb": total_ram_mb,
                "servers": servers,
            }),
        );
    }

    let segments: Vec<&str> = path.trim_matches('/').split('/').collect();
    // GET /api/logs/:type/:id
    if method == "GET" && segments.len() == 4 && segments[0] == "api" && segments[1] == "logs" {
        let srv_type = segments[2];
        let Ok(id) = segments[3].parse::<i64>() else {
            return json_resp(400, serde_json::json!({ "error": "Invalid server ID" }));
        };
        let table = if srv_type.eq_ignore_ascii_case("ASE") {
            "ase_servers"
        } else {
            "servers"
        };
        let state = app.state::<AppState>();
        let install_path: Option<String> = state.db.lock().ok().and_then(|db| {
            let conn = db.get_connection().ok()?;
            conn.query_row(
                &format!("SELECT install_path FROM {} WHERE id = ?1", table),
                [id],
                |r| r.get(0),
            )
            .ok()
        });
        let Some(path_str) = install_path else {
            return json_resp(404, serde_json::json!({ "error": "Server not found" }));
        };
        let log_file = PathBuf::from(path_str)
            .join("ShooterGame")
            .join("Saved")
            .join("Logs")
            .join("ShooterGame.log");
        let lines: Vec<String> = match tokio::fs::read_to_string(&log_file).await {
            Ok(txt) => {
                let all: Vec<&str> = txt.lines().collect();
                let start = all.len().saturating_sub(150);
                all[start..].iter().map(|s| (*s).to_string()).collect()
            }
            Err(_) => Vec::new(),
        };
        return json_resp(200, serde_json::json!({ "lines": lines }));
    }

    // POST /api/server/:type/:id/:action
    if method == "POST" && segments.len() == 5 && segments[0] == "api" && segments[1] == "server" {
        let srv_type = segments[2];
        let is_ase = srv_type.eq_ignore_ascii_case("ASE");
        let Ok(id) = segments[3].parse::<i64>() else {
            return json_resp(400, serde_json::json!({ "error": "Invalid server ID" }));
        };
        let action = segments[4];

        match action {
            "start" => {
                let res = if is_ase {
                    let st = app.state::<AppState>();
                    crate::ase::commands::server::start_ase_server(app.clone(), id, st).await
                } else {
                    crate::commands::server::start_server(app.clone(), id, false).await
                };
                return match res {
                    Ok(_) => json_resp(200, serde_json::json!({ "ok": true, "action": "start" })),
                    Err(e) => json_resp(500, serde_json::json!({ "error": e })),
                };
            }
            "stop" => {
                let st = app.state::<AppState>();
                let res = if is_ase {
                    crate::ase::commands::server::stop_ase_server(id, st).await
                } else {
                    crate::commands::server::stop_server(st, id).await
                };
                return match res {
                    Ok(_) => json_resp(200, serde_json::json!({ "ok": true, "action": "stop" })),
                    Err(e) => json_resp(500, serde_json::json!({ "error": e })),
                };
            }
            "restart" => {
                let st = app.state::<AppState>();
                let res = if is_ase {
                    crate::ase::commands::server::restart_ase_server(app.clone(), id, None, st).await
                } else {
                    crate::commands::server::restart_server(st, id, None).await
                };
                return match res {
                    Ok(_) => json_resp(200, serde_json::json!({ "ok": true, "action": "restart" })),
                    Err(e) => json_resp(500, serde_json::json!({ "error": e })),
                };
            }
            "rcon" => {
                let parsed: Result<serde_json::Value, _> = serde_json::from_str(body);
                let cmd = parsed
                    .ok()
                    .and_then(|v| v.get("command").and_then(|c| c.as_str()).map(|s| s.to_string()))
                    .unwrap_or_default();
                let trimmed = cmd.trim();
                if trimmed.is_empty() {
                    return json_resp(400, serde_json::json!({ "error": "RCON command is required" }));
                }

                let res = if is_ase {
                    let st = app.state::<AppState>();
                    crate::ase::commands::rcon::ase_rcon_command(id, trimmed.to_string(), st).await
                } else {
                    let st = app.state::<AppState>();
                    let target_info = {
                        let Ok(db) = st.db.lock() else {
                            return json_resp(500, serde_json::json!({ "error": "DB lock failed" }));
                        };
                        let Ok(conn) = db.get_connection() else {
                            return json_resp(500, serde_json::json!({ "error": "DB conn failed" }));
                        };
                        conn.query_row(
                            "SELECT COALESCE(NULLIF(NULLIF(ip_address, ''), '0.0.0.0'), '127.0.0.1'), rcon_port, COALESCE(NULLIF(rcon_password, ''), admin_password) FROM servers WHERE id = ?1",
                            [id],
                            |r| Ok((r.get::<_, String>(0)?, r.get::<_, u16>(1)?, r.get::<_, String>(2)?)),
                        )
                        .map_err(|e| format!("Server not found: {}", e))
                    };
                    match target_info {
                        Ok((host, port, pass)) => {
                            let rcon_state = app.state::<crate::commands::rcon::RconState>();
                            let svc = &rcon_state.inner().0;
                            if !svc.is_connected(id).await {
                                let _ = svc.connect(id, &host, port, &pass).await;
                            }
                            svc.send_command(id, trimmed)
                                .await
                                .map(|r| r.data.unwrap_or(r.message))
                        }
                        Err(e) => Err(e),
                    }
                };
                return match res {
                    Ok(output) => json_resp(200, serde_json::json!({ "output": output })),
                    Err(e) => json_resp(500, serde_json::json!({ "error": e })),
                };
            }
            _ => {}
        }
    }

    json_resp(404, serde_json::json!({ "error": "Endpoint not found" }))
}

const DASHBOARD_HTML: &str = r##"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>ARK Server Manager — Web Admin</title>
<style>
  :root { color-scheme: dark; --bg:#070b14; --card:#101828; --border:#1e293b; --accent:#38bdf8; --ok:#34d399; --warn:#fbbf24; --err:#fb7185; }
  * { box-sizing:border-box; font-family: system-ui, -apple-system, sans-serif; }
  body { margin:0; padding:16px; background:var(--bg); color:#e2e8f0; }
  .wrap { max-width:980px; margin:0 auto; display:grid; gap:16px; }
  .card { background:var(--card); border:1px solid var(--border); border-radius:14px; padding:16px; }
  .row { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; }
  input, button { border-radius:10px; border:1px solid var(--border); padding:9px 12px; font-size:14px; }
  input { background:#090f1d; color:#fff; flex:1; min-width:180px; }
  button { background:#1d4ed8; color:#fff; cursor:pointer; font-weight:600; border:none; }
  button.sec { background:#1e293b; color:#cbd5e1; }
  button.stop { background:#be123c; }
  button.ok { background:#047857; }
  .badge { padding:3px 9px; border-radius:999px; font-size:12px; font-weight:700; text-transform:uppercase; }
  .b-online,.b-running { background:#064e3b; color:#6ee7b7; }
  .b-stopped,.b-crashed { background:#4c0519; color:#fda4af; }
  .b-starting,.b-updating { background:#451a03; color:#fcd34d; }
  pre { background:#050811; border:1px solid var(--border); border-radius:10px; padding:12px; max-height:260px; overflow:auto; font-size:12px; white-space:pre-wrap; }
</style>
</head>
<body>
<div class="wrap">
  <div class="card row">
    <div>
      <strong style="font-size:18px;color:var(--accent)">ARK Server Manager Web Remote</strong>
      <div id="sys" style="font-size:12px;color:#94a3b8;margin-top:4px">Enter your API token to connect</div>
    </div>
    <div class="row">
      <input id="tok" type="password" placeholder="API Token (or use #token=...)"/>
      <button onclick="saveTok()">Connect</button>
    </div>
  </div>
  <div id="servers" class="wrap"></div>
  <div id="logBox" class="card" style="display:none">
    <div class="row"><strong id="logTitle">Logs</strong><button class="sec" onclick="document.getElementById('logBox').style.display='none'">Close</button></div>
    <pre id="logs"></pre>
  </div>
</div>
<script>
const hashTok = new URLSearchParams(location.hash.slice(1)).get('token');
if (hashTok) { localStorage.setItem('ark_web_token', hashTok); history.replaceState(null,'',location.pathname); }
document.getElementById('tok').value = localStorage.getItem('ark_web_token') || '';
function saveTok(){ localStorage.setItem('ark_web_token', document.getElementById('tok').value.trim()); refresh(); }
async function api(path, opts={}){
  const tok = localStorage.getItem('ark_web_token') || '';
  const r = await fetch(path, { ...opts, headers: { 'Authorization': 'Bearer ' + tok, 'Content-Type': 'application/json', ...(opts.headers||{}) } });
  const data = await r.json().catch(()=>({}));
  if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status));
  return data;
}
async function act(type, id, action){
  try { await api(`/api/server/${type}/${id}/${action}`, { method: 'POST', body: '{}' }); refresh(); }
  catch (e) { alert(e.message); }
}
async function sendRcon(type, id){
  const el = document.getElementById(`rcon-${type}-${id}`);
  const cmd = el.value.trim(); if (!cmd) return;
  try {
    const res = await api(`/api/server/${type}/${id}/rcon`, { method: 'POST', body: JSON.stringify({ command: cmd }) });
    alert(res.output || 'Executed'); el.value = '';
  } catch (e) { alert(e.message); }
}
async function showLogs(type, id, name){
  try {
    const res = await api(`/api/logs/${type}/${id}`);
    document.getElementById('logTitle').textContent = `${name} (${type}) Logs`;
    document.getElementById('logs').textContent = (res.lines || []).join('\n') || 'No log lines yet.';
    document.getElementById('logBox').style.display = 'block';
  } catch (e) { alert(e.message); }
}
async function refresh(){
  const tok = localStorage.getItem('ark_web_token') || '';
  if (!tok) return;
  try {
    const d = await api('/api/status');
    document.getElementById('sys').textContent = `CPU: ${d.cpuUsagePct.toFixed(1)}% • RAM: ${d.usedRamMb} / ${d.totalRamMb} MB • ${d.servers.length} servers`;
    const root = document.getElementById('servers');
    root.innerHTML = d.servers.map(s => `
      <div class="card" style="display:grid;gap:12px">
        <div class="row">
          <div>
            <strong>[${s.serverType}] ${s.name}</strong>
            <div style="font-size:12px;color:#94a3b8">${s.mapName} • Port ${s.gamePort}/${s.queryPort} • Players ${s.playerCount}/${s.maxPlayers}</div>
          </div>
          <span class="badge b-${s.status}">${s.status}</span>
        </div>
        <div class="row">
          <button class="ok" onclick="act('${s.serverType}',${s.id},'start')">Start</button>
          <button class="stop" onclick="act('${s.serverType}',${s.id},'stop')">Stop</button>
          <button class="sec" onclick="act('${s.serverType}',${s.id},'restart')">Restart</button>
          <button class="sec" onclick="showLogs('${s.serverType}',${s.id},'${s.name.replace(/'/g,"")}')">Logs</button>
        </div>
        <div class="row">
          <input id="rcon-${s.serverType}-${s.id}" placeholder="RCON command (e.g. SaveWorld)"/>
          <button onclick="sendRcon('${s.serverType}',${s.id})">Send RCON</button>
        </div>
      </div>`).join('');
  } catch (e) {
    document.getElementById('sys').textContent = e.message;
  }
}
refresh(); setInterval(refresh, 5000);
</script>
</body>
</html>
"##;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verify_token_constant_time_checks() {
        assert!(verify_token("abc123def456", "abc123def456"));
        assert!(!verify_token("abc123def456", "abc123def457"));
        assert!(!verify_token("abc123def456", "short"));
        assert!(!verify_token("", ""));
    }

    #[tokio::test]
    async fn web_panel_enforces_token_auth_and_serves_status() {
        let mut cfg = WebPanelConfig::default();
        cfg.enabled = true;
        cfg.allow_lan = false;
        cfg.port = 0; // ephemeral free port
        cfg.api_token = "unit_test_secret_token_999".to_string();

        let addr = start_with_handler(cfg.clone(), |method, path, _body| async move {
            if method == "GET" && path == "/api/status" {
                json_resp(200, serde_json::json!({ "ok": true, "servers": [] }))
            } else {
                json_resp(404, serde_json::json!({ "error": "not found" }))
            }
        })
        .await
        .unwrap();

        // 1. Root page must return 200 HTML and must NOT leak the API token
        let mut s1 = TcpStream::connect(addr).await.unwrap();
        s1.write_all(b"GET / HTTP/1.1\r\nHost: localhost\r\n\r\n")
            .await
            .unwrap();
        let mut buf1 = Vec::new();
        s1.read_to_end(&mut buf1).await.unwrap();
        let text1 = String::from_utf8_lossy(&buf1);
        assert!(text1.starts_with("HTTP/1.1 200 OK"));
        assert!(!text1.contains(&cfg.api_token));

        // 2. Unauthenticated /api/status must return 401
        let mut s2 = TcpStream::connect(addr).await.unwrap();
        s2.write_all(b"GET /api/status HTTP/1.1\r\nHost: localhost\r\n\r\n")
            .await
            .unwrap();
        let mut buf2 = Vec::new();
        s2.read_to_end(&mut buf2).await.unwrap();
        assert!(String::from_utf8_lossy(&buf2).starts_with("HTTP/1.1 401 Unauthorized"));

        // 3. Valid Bearer token succeeds with JSON payload
        let mut s3 = TcpStream::connect(addr).await.unwrap();
        let req3 = format!(
            "GET /api/status HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer {}\r\n\r\n",
            cfg.api_token
        );
        s3.write_all(req3.as_bytes()).await.unwrap();
        let mut buf3 = Vec::new();
        s3.read_to_end(&mut buf3).await.unwrap();
        let text3 = String::from_utf8_lossy(&buf3);
        assert!(text3.starts_with("HTTP/1.1 200 OK"));
        assert!(text3.contains("\"ok\":true"));

        stop_server();
    }
}
