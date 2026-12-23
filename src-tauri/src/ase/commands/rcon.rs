use crate::AppState;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::time::Duration;
use tauri::{Manager, State};

/// Source RCON packet types
const SERVERDATA_AUTH: i32 = 3;
const SERVERDATA_EXECCOMMAND: i32 = 2;
const SERVERDATA_RESPONSE_VALUE: i32 = 0;

/// Build a Source RCON binary packet
/// Format: [4 size][4 id][4 type][body\0][\0]
fn build_rcon_packet(id: i32, packet_type: i32, body: &str) -> Vec<u8> {
    let body_bytes = body.as_bytes();
    // Size = 4 (id) + 4 (type) + body_len + 1 (body null) + 1 (empty string null)
    let size = 4 + 4 + body_bytes.len() as i32 + 1 + 1;

    let mut packet = Vec::with_capacity(size as usize + 4);
    packet.extend_from_slice(&size.to_le_bytes());
    packet.extend_from_slice(&id.to_le_bytes());
    packet.extend_from_slice(&packet_type.to_le_bytes());
    packet.extend_from_slice(body_bytes);
    packet.push(0); // Body null terminator
    packet.push(0); // Empty string terminator

    packet
}

/// Read a single RCON response packet from the stream
/// Returns (id, type, body)
fn read_rcon_packet(stream: &mut TcpStream) -> Result<(i32, i32, String), String> {
    let mut size_buf = [0u8; 4];
    stream
        .read_exact(&mut size_buf)
        .map_err(|e| format!("Failed to read packet size: {}", e))?;
    let size = i32::from_le_bytes(size_buf) as usize;

    if size < 10 || size > 4096 {
        return Err(format!("Invalid RCON packet size: {}", size));
    }

    let mut body_buf = vec![0u8; size];
    stream
        .read_exact(&mut body_buf)
        .map_err(|e| format!("Failed to read packet body: {}", e))?;

    let id = i32::from_le_bytes([body_buf[0], body_buf[1], body_buf[2], body_buf[3]]);
    let ptype = i32::from_le_bytes([body_buf[4], body_buf[5], body_buf[6], body_buf[7]]);

    // Body starts at byte 8, ends before the two null terminators
    let body_end = if size > 10 { size - 2 } else { 8 };
    let body = String::from_utf8_lossy(&body_buf[8..body_end]).to_string();

    Ok((id, ptype, body))
}

/// Connect and authenticate with the RCON server, then send a command
fn rcon_exec(host: &str, port: u16, password: &str, command: &str) -> Result<String, String> {
    let addr = format!("{}:{}", host, port);
    let mut stream = TcpStream::connect_timeout(
        &addr.parse().map_err(|e| format!("Invalid address: {}", e))?,
        Duration::from_secs(5),
    )
    .map_err(|e| format!("RCON connection failed to {}: {}", addr, e))?;

    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .map_err(|e| format!("Failed to set read timeout: {}", e))?;
    stream
        .set_write_timeout(Some(Duration::from_secs(5)))
        .map_err(|e| format!("Failed to set write timeout: {}", e))?;

    // Step 1: Authenticate
    let auth_packet = build_rcon_packet(1, SERVERDATA_AUTH, password);
    stream
        .write_all(&auth_packet)
        .map_err(|e| format!("Failed to send auth packet: {}", e))?;
    stream.flush().map_err(|e| format!("Flush failed: {}", e))?;

    // Read auth response — server may send an empty RESPONSE_VALUE first, then AUTH_RESPONSE
    let (id1, _type1, _body1) = read_rcon_packet(&mut stream)?;

    // Some implementations send two packets for auth: an empty RESPONSE_VALUE then AUTH_RESPONSE
    // If first response ID is -1, auth failed immediately
    if id1 == -1 {
        return Err("RCON authentication failed: incorrect password".to_string());
    }

    // Check if we got the actual auth response or need to read another packet
    if _type1 == SERVERDATA_RESPONSE_VALUE {
        // This is the empty RESPONSE_VALUE, read the real AUTH_RESPONSE
        let (id2, _type2, _body2) = read_rcon_packet(&mut stream)?;
        if id2 == -1 {
            return Err("RCON authentication failed: incorrect password".to_string());
        }
    }

    // Step 2: Execute command
    let exec_packet = build_rcon_packet(2, SERVERDATA_EXECCOMMAND, command);
    stream
        .write_all(&exec_packet)
        .map_err(|e| format!("Failed to send exec packet: {}", e))?;
    stream.flush().map_err(|e| format!("Flush failed: {}", e))?;

    // Step 3: Read response(s)
    let mut full_response = String::new();
    let mut received = false;

    // Read packets until we get an empty response or timeout
    loop {
        match read_rcon_packet(&mut stream) {
            Ok((id, _ptype, body)) => {
                if id != 0 && id != 2 {return Err("RCON rejected or mismatched response".into());}
                received = true;
                if body.is_empty() {
                    break;
                }
                full_response.push_str(&body);

                // Most ARK commands return a single packet
                // Try to read more but don't block forever
                stream
                    .set_read_timeout(Some(Duration::from_millis(500)))
                    .ok();
            }
            Err(e) if !received => return Err(e),
            Err(_) => {
                // Timeout reading next packet — this is expected after final response
                break;
            }
        }
    }

    crate::services::rcon::check_reply(&full_response)?;
    Ok(full_response)
}

fn resolve_ase_rcon_target(
    conn: &rusqlite::Connection,
    server_id: i64,
) -> Result<(Vec<String>, u16, String), String> {
    let (ip_address, rcon_port, password): (String, u16, String) = conn
        .query_row(
            "SELECT COALESCE(ip_address, ''), rcon_port, COALESCE(NULLIF(rcon_password, ''), admin_password) FROM ase_servers WHERE id = ?1",
            [server_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .map_err(|e| format!("Server not found: {}", e))?;

    if password.trim().is_empty() {
        return Err("No RCON or Admin password is configured for this server".to_string());
    }

    let mut hosts = Vec::new();
    let trimmed_ip = ip_address.trim();
    if !trimmed_ip.is_empty() && trimmed_ip != "0.0.0.0" && trimmed_ip != "::" {
        hosts.push(trimmed_ip.to_string());
    }
    if hosts.is_empty() {
        hosts.push("127.0.0.1".to_string());
    }

    Ok((hosts, rcon_port, password))
}

async fn rcon_exec_async(
    hosts: Vec<String>,
    port: u16,
    password: String,
    command: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        let mut last_err = String::new();
        for host in hosts {
            match rcon_exec(&host, port, &password, &command) {
                Ok(out) => return Ok(out),
                Err(err) => {
                    // Fail fast on authentication rejection without retrying alternate hosts
                    if err.contains("authentication failed") {
                        return Err(err);
                    }
                    last_err = err;
                }
            }
        }
        Err(if last_err.is_empty() {
            "RCON connection failed: no candidate hosts".to_string()
        } else {
            last_err
        })
    })
    .await
    .map_err(|e| format!("RCON worker task failed: {}", e))?
}

#[tauri::command]
pub async fn connect_ase_rcon(server_id: i64, state: State<'_, AppState>) -> Result<String, String> {
    let (hosts, rcon_port, password) = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        resolve_ase_rcon_target(&conn, server_id)?
    };

    // Test connection with a simple command without blocking Tokio worker threads
    let service = state.app_handle.state::<crate::commands::rcon::RconState>();
    let result = service.0.run_external_command(
        -server_id, rcon_exec_async(hosts, rcon_port, password, "GetChat".to_string()),
    ).await?;
    Ok(format!("Connected to RCON on port {}. Response: {}", rcon_port, result))
}

pub async fn send_ase_rcon_internal(server_id: i64, command: &str, state: &AppState) -> Result<String, String> {
    let mut command_owned = command.to_string();

    // Sanitize broadcast command syntax (wrap message in quotes if it has spaces or is not quoted)
    let trimmed = command_owned.trim();
    let lower = trimmed.to_lowercase();
    if lower.starts_with("broadcast ") {
        let msg = &trimmed[10..];
        let msg_trimmed = msg.trim();
        if !msg_trimmed.is_empty() && (!msg_trimmed.starts_with('"') || !msg_trimmed.ends_with('"')) {
            command_owned = format!("Broadcast \"{}\"", msg_trimmed);
        }
    } else if lower.starts_with("cheat broadcast ") {
        let msg = &trimmed[16..];
        let msg_trimmed = msg.trim();
        if !msg_trimmed.is_empty() && (!msg_trimmed.starts_with('"') || !msg_trimmed.ends_with('"')) {
            command_owned = format!("Broadcast \"{}\"", msg_trimmed);
        }
    } else if lower.starts_with("admincheat broadcast ") {
        let msg = &trimmed[21..];
        let msg_trimmed = msg.trim();
        if !msg_trimmed.is_empty() && (!msg_trimmed.starts_with('"') || !msg_trimmed.ends_with('"')) {
            command_owned = format!("Broadcast \"{}\"", msg_trimmed);
        }
    } else if lower.starts_with("serverchat ") {
        let msg = &trimmed[11..];
        let msg_trimmed = msg.trim();
        if !msg_trimmed.is_empty() && (!msg_trimmed.starts_with('"') || !msg_trimmed.ends_with('"')) {
            command_owned = format!("ServerChat \"{}\"", msg_trimmed);
        }
    } else if lower.starts_with("cheat serverchat ") {
        let msg = &trimmed[17..];
        let msg_trimmed = msg.trim();
        if !msg_trimmed.is_empty() && (!msg_trimmed.starts_with('"') || !msg_trimmed.ends_with('"')) {
            command_owned = format!("ServerChat \"{}\"", msg_trimmed);
        }
    } else if lower.starts_with("admincheat serverchat ") {
        let msg = &trimmed[22..];
        let msg_trimmed = msg.trim();
        if !msg_trimmed.is_empty() && (!msg_trimmed.starts_with('"') || !msg_trimmed.ends_with('"')) {
            command_owned = format!("ServerChat \"{}\"", msg_trimmed);
        }
    } else if lower.starts_with("serverchatsilent ") {
        let msg = &trimmed[17..];
        let msg_trimmed = msg.trim();
        if !msg_trimmed.is_empty() && (!msg_trimmed.starts_with('"') || !msg_trimmed.ends_with('"')) {
            command_owned = format!("ServerChatSilent \"{}\"", msg_trimmed);
        }
    } else if lower.starts_with("cheat serverchatsilent ") {
        let msg = &trimmed[23..];
        let msg_trimmed = msg.trim();
        if !msg_trimmed.is_empty() && (!msg_trimmed.starts_with('"') || !msg_trimmed.ends_with('"')) {
            command_owned = format!("ServerChatSilent \"{}\"", msg_trimmed);
        }
    } else if lower.starts_with("admincheat serverchatsilent ") {
        let msg = &trimmed[28..];
        let msg_trimmed = msg.trim();
        if !msg_trimmed.is_empty() && (!msg_trimmed.starts_with('"') || !msg_trimmed.ends_with('"')) {
            command_owned = format!("ServerChatSilent \"{}\"", msg_trimmed);
        }
    }

    let (hosts, rcon_port, password) = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        resolve_ase_rcon_target(&conn, server_id)?
    };

    let service = state.app_handle.state::<crate::commands::rcon::RconState>();
    service.0.run_external_command(-server_id, async {
        if command_owned.trim().eq_ignore_ascii_case("DoExit") {
            if let Some(guardian) = state.app_handle.try_state::<crate::services::guardian::GuardianState>() {
                guardian.0.lock().await.mark_as_stopping(-server_id).await;
            }
        }
        rcon_exec_async(hosts, rcon_port, password, command_owned).await
    }).await
}

#[tauri::command]
pub async fn send_ase_rcon(server_id: i64, command: String, state: State<'_, AppState>) -> Result<String, String> {
    send_ase_rcon_internal(server_id, &command, &state).await
}

#[tauri::command]
pub async fn ase_rcon_command(server_id: i64, command: String, state: State<'_, AppState>) -> Result<String, String> {
    send_ase_rcon_internal(server_id, &command, &state).await
}

#[tauri::command]
pub async fn ase_rcon_broadcast(server_id: i64, message: String, state: State<'_, AppState>) -> Result<String, String> {
    let trimmed = message.trim();
    if trimmed.is_empty() {
        return Err("Broadcast message cannot be empty".to_string());
    }
    let escaped = trimmed.replace('"', "'");
    let cmd = format!("Broadcast \"{}\"", escaped);
    send_ase_rcon_internal(server_id, &cmd, &state).await
}

#[cfg(test)]
mod tests {
    use super::resolve_ase_rcon_target;

    #[test]
    fn resolves_rcon_password_before_admin_password_and_normalizes_hosts() {
        let conn = rusqlite::Connection::open_in_memory().expect("in-memory sqlite");
        conn.execute_batch(
            "CREATE TABLE ase_servers (
                id INTEGER PRIMARY KEY,
                ip_address TEXT,
                rcon_port INTEGER NOT NULL,
                rcon_password TEXT NOT NULL DEFAULT '',
                admin_password TEXT NOT NULL DEFAULT ''
            );
            INSERT INTO ase_servers (id, ip_address, rcon_port, rcon_password, admin_password)
            VALUES (1, '192.168.1.50', 27020, 'rcon_secret', 'admin_secret');
            INSERT INTO ase_servers (id, ip_address, rcon_port, rcon_password, admin_password)
            VALUES (2, '0.0.0.0', 27021, '', 'admin_fallback');",
        )
        .expect("seed");

        let (hosts1, port1, pwd1) = resolve_ase_rcon_target(&conn, 1).expect("server 1");
        assert_eq!(hosts1, vec!["192.168.1.50".to_string()]);
        assert_eq!(port1, 27020);
        assert_eq!(pwd1, "rcon_secret");

        let (hosts2, port2, pwd2) = resolve_ase_rcon_target(&conn, 2).expect("server 2");
        assert_eq!(hosts2, vec!["127.0.0.1".to_string()]);
        assert_eq!(port2, 27021);
        assert_eq!(pwd2, "admin_fallback");
    }
}

#[test]
fn ase_disconnect_before_saveworld_reply_fails() {
    let listener=std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port=listener.local_addr().unwrap().port();
    let server=std::thread::spawn(move || {
        let (mut socket,_)=listener.accept().unwrap();
        let _=read_rcon_packet(&mut socket).unwrap();
        socket.write_all(&build_rcon_packet(1,2,"")).unwrap();
        assert_eq!(read_rcon_packet(&mut socket).unwrap().2,"SaveWorld");
    });
    assert!(rcon_exec("127.0.0.1",port,"fixture","SaveWorld").is_err());
    server.join().unwrap();
}
