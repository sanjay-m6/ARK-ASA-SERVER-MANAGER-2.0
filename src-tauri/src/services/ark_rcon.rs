use std::io;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::time::timeout;
use bytes::{Buf, BufMut, BytesMut};

const PACKET_TYPE_AUTH: i32 = 3;
const PACKET_TYPE_AUTH_RESPONSE: i32 = 2;
const PACKET_TYPE_EXEC_COMMAND: i32 = 2;
const PACKET_TYPE_RESPONSE_VALUE: i32 = 0;

/// Default timeout for waiting for auth response
const AUTH_TIMEOUT: Duration = Duration::from_secs(8);
/// Bounded timeout for writing packets to the TCP socket
const WRITE_TIMEOUT: Duration = Duration::from_secs(5);
/// Bounded timeout for graceful TCP socket shutdown
const CLOSE_TIMEOUT: Duration = Duration::from_secs(2);
/// Wait this long after receiving the first packet to see if more packets are coming (Multi-packet response)
const FRAGMENT_TIMEOUT: Duration = Duration::from_millis(60);
/// Absolute max wait time for a single command to complete all its fragments
const COMMAND_TIMEOUT: Duration = Duration::from_secs(8);

#[derive(Debug)]
pub struct ArkRconClient {
    stream: TcpStream,
    next_id: i32,
    buffer: BytesMut,
}

#[derive(Debug, Clone)]
pub struct RconPacket {
    pub id: i32,
    pub p_type: i32,
    pub body: String,
}

/// Outcome of sending a shutdown command (`DoExit` / `Quit`) over Source RCON.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ShutdownCommandResult {
    Acknowledged(String),
    ConnectionClosedAfterSend,
    TimedOutAfterSend,
}

impl ArkRconClient {
    /// Connects to the RCON server and performs authentication.
    pub async fn connect(address: &str, password: &str) -> Result<Self, String> {
        let clean = address.trim();
        let target_address = if clean.starts_with("0.0.0.0:") {
            format!("127.0.0.1:{}", &clean[8..])
        } else if clean.starts_with(":") {
            format!("127.0.0.1{}", clean)
        } else if clean.starts_with("localhost:") {
            format!("127.0.0.1:{}", &clean[10..])
        } else if clean == "0.0.0.0" || clean.is_empty() {
            "127.0.0.1:27020".to_string()
        } else {
            clean.to_string()
        };

        let stream = match timeout(Duration::from_secs(4), TcpStream::connect(&target_address)).await {
            Ok(Ok(s)) => s,
            Ok(Err(e)) => return Err(format!("Connection Refused: {}", e)),
            Err(_) => return Err("Connection Timed Out: Server not reachable or firewall blocked".to_string()),
        };

        let mut client = Self {
            stream,
            next_id: 1,
            buffer: BytesMut::with_capacity(4096),
        };

        // Authenticate
        client.authenticate(password).await?;

        Ok(client)
    }

    /// Performs the Source RCON authentication sequence
    async fn authenticate(&mut self, password: &str) -> Result<(), String> {
        let auth_id = self.get_next_id();
        self.send_packet(auth_id, PACKET_TYPE_AUTH, password).await
            .map_err(|e| format!("Socket Closed during auth: {}", e))?;

        // Wait for auth response
        match timeout(AUTH_TIMEOUT, self.read_auth_response(auth_id)).await {
            Ok(Ok(())) => Ok(()),
            Ok(Err(e)) => Err(e),
            Err(_) => Err("Timeout Waiting For Response during authentication".to_string()),
        }
    }

    async fn read_auth_response(&mut self, expected_id: i32) -> Result<(), String> {
        loop {
            let packet = self.read_packet().await
                .map_err(|e| format!("Packet Parse Failed: {}", e))?;

            if packet.p_type == PACKET_TYPE_RESPONSE_VALUE {
                // Ignore the empty response value sent before auth response
                continue;
            }

            if packet.p_type == PACKET_TYPE_AUTH_RESPONSE {
                if packet.id == -1 {
                    return Err("Authentication Failed: Invalid RCON Password".to_string());
                } else {
                    if packet.id != expected_id {
                        log::warn!("[RCON] Auth response ID mismatch (expected {}, got {}), but server accepted password", expected_id, packet.id);
                    }
                    return Ok(());
                }
            }

            log::warn!("[RCON] Unexpected packet type during auth: {}", packet.p_type);
        }
    }

    /// Sends a command to the server and returns the aggregated response
    pub async fn send_command(&mut self, command: &str) -> Result<String, String> {
        self.send_command_with_timeout(command, COMMAND_TIMEOUT).await
    }

    /// Shutdown saves can take much longer than a chat or player-list request.
    pub(crate) async fn send_command_with_timeout(
        &mut self,
        command: &str,
        response_timeout: Duration,
    ) -> Result<String, String> {
        // Preserve partial frames across fragment timeouts. A late packet
        // from a previous command can be skipped safely once its ID is read.
        let id = self.get_next_id();
        self.send_packet(id, PACKET_TYPE_EXEC_COMMAND, command).await
            .map_err(|e| format!("Socket Closed during command send: {}", e))?;

        // Aggregate multi-packet responses.
        // ASA often splits large outputs (like ListPlayers) but does NOT send an empty sentinel packet.
        let mut response_body = String::new();
        let mut first_packet = true;
        let deadline = tokio::time::Instant::now() + response_timeout;

        loop {
            let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
            if remaining.is_zero() {
                log::warn!("[RCON] Command timeout reached while reading fragments.");
                break;
            }

            // If we already have buffered packet data, process immediately without waiting on socket
            let timeout_duration = if first_packet {
                remaining
            } else if self.buffer.len() >= 4 {
                Duration::from_millis(10)
            } else {
                FRAGMENT_TIMEOUT
            };

            match timeout(remaining.min(timeout_duration), self.read_packet()).await {
                Ok(Ok(packet)) => {
                    if packet.id < 0 {return Err("RCON command rejected".into());}
                    if packet.id == id || packet.id == 0 {
                        response_body.push_str(&packet.body);
                        first_packet = false;
                    } else {
                        log::warn!("[RCON] Ignored out-of-sequence packet (ID: {}, Expected: {})", packet.id, id);
                    }
                }
                Ok(Err(e)) => {
                    return Err(format!("Socket Closed or Invalid Packet Size: {}", e));
                }
                Err(_) => {
                    // Timeout occurred. 
                    if first_packet {
                        return Err("Timeout Waiting For Response".to_string());
                    } else {
                        // Timeout on fragment means we reached the end of the ASA multi-packet response
                        break;
                    }
                }
            }
        }

        if first_packet {return Err("Timeout waiting for matching RCON response".into());}
        Ok(response_body)
    }

    /// Sends a shutdown command (`DoExit` / `Quit`) with a bounded read timeout.
    /// Treats immediate socket close/EOF *after* the packet write succeeds as a normal shutdown
    /// acknowledgement instead of a transport failure.
    pub async fn send_shutdown_command(
        &mut self,
        command: &str,
        read_timeout: Duration,
    ) -> Result<ShutdownCommandResult, String> {
        let id = self.get_next_id();
        self.send_packet(id, PACKET_TYPE_EXEC_COMMAND, command)
            .await
            .map_err(|e| format!("Failed to send shutdown command: {}", e))?;

        // A delayed SaveWorld fragment must not clear the intentional-stop mark
        // after DoExit was written. Read up to one deadline, without resending.
        let reply = timeout(read_timeout, async {
            loop {
                let packet = self.read_packet().await?;
                if packet.id <= 0 || packet.id == id {
                    return Ok::<_, io::Error>(packet);
                }
            }
        }).await;
        match reply {
            Ok(Ok(packet)) if packet.id < 0 => Err("Shutdown command rejected".into()),
            Ok(Ok(packet)) => Ok(ShutdownCommandResult::Acknowledged(packet.body)),
            Ok(Err(e)) => {
                let kind = e.kind();
                if matches!(
                    kind,
                    io::ErrorKind::UnexpectedEof
                        | io::ErrorKind::ConnectionReset
                        | io::ErrorKind::ConnectionAborted
                        | io::ErrorKind::BrokenPipe
                ) {
                    Ok(ShutdownCommandResult::ConnectionClosedAfterSend)
                } else {
                    Err(format!("Unexpected error after sending shutdown command: {}", e))
                }
            }
            Err(_) => Ok(ShutdownCommandResult::TimedOutAfterSend),
        }
    }

    /// Gracefully closes the underlying TCP connection with a bounded timeout
    pub async fn close(&mut self) {
        let _ = timeout(CLOSE_TIMEOUT, self.stream.shutdown()).await;
    }

    /// Reads exactly n bytes into the buffer
    async fn read_exact_bytes(&mut self, n: usize) -> io::Result<()> {
        while self.buffer.len() < n {
            let mut temp_buf = [0u8; 1024];
            let read_bytes = self.stream.read(&mut temp_buf).await?;
            if read_bytes == 0 {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "Connection closed by server"));
            }
            self.buffer.put_slice(&temp_buf[..read_bytes]);
        }
        Ok(())
    }

    /// Reads a single packet from the stream
    async fn read_packet(&mut self) -> io::Result<RconPacket> {
        // Read 4-byte size
        self.read_exact_bytes(4).await?;
        let size = (&self.buffer[..4]).get_i32_le() as usize;

        if size < 10 || size > 65536 {
            return Err(io::Error::new(io::ErrorKind::InvalidData, format!("Invalid Packet Size: {}", size)));
        }

        // A timed-out read must leave both length and body in the buffer.
        self.read_exact_bytes(size + 4).await?;
        self.buffer.advance(4);

        let id = self.buffer.get_i32_le();
        let p_type = self.buffer.get_i32_le();

        let body_len = size - 10;
        let mut body_bytes = vec![0u8; body_len];
        self.buffer.copy_to_slice(&mut body_bytes);

        // Read two null terminators
        let _null1 = self.buffer.get_u8();
        let _null2 = self.buffer.get_u8();

        // ASA sends non-UTF8 characters often. Use lossy conversion to prevent crashes!
        let body = String::from_utf8_lossy(&body_bytes).trim_end_matches('\0').to_string();

        log::debug!("[RCON Debug] Received Packet - ID: {}, Type: {}, Size: {}", id, p_type, size);

        Ok(RconPacket {
            id,
            p_type,
            body,
        })
    }

    /// Sends a serialized packet to the stream
    async fn send_packet(&mut self, id: i32, p_type: i32, body: &str) -> io::Result<()> {
        let body_bytes = body.as_bytes();
        let size = 10 + body_bytes.len() as i32; // id (4) + type (4) + body (len) + null (1) + null (1)

        let mut buf = BytesMut::with_capacity((size + 4) as usize);
        buf.put_i32_le(size);
        buf.put_i32_le(id);
        buf.put_i32_le(p_type);
        buf.put_slice(body_bytes);
        buf.put_u8(0);
        buf.put_u8(0);

        log::debug!("[RCON Debug] Sending Packet - ID: {}, Type: {}, Size: {}", id, p_type, size);

        match timeout(WRITE_TIMEOUT, async {
            self.stream.write_all(&buf).await?;
            self.stream.flush().await
        })
        .await
        {
            Ok(Ok(())) => Ok(()),
            Ok(Err(e)) => Err(e),
            Err(_) => Err(io::Error::new(
                io::ErrorKind::TimedOut,
                "Timed out writing RCON packet",
            )),
        }
    }

    fn get_next_id(&mut self) -> i32 {
        let id = self.next_id;
        self.next_id = self.next_id.wrapping_add(1);
        if self.next_id <= 0 {
            self.next_id = 1;
        }
        id
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpListener;

    #[tokio::test]
    async fn delayed_doexit_times_out_without_confirming_process_exit() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let stream=TcpStream::connect(listener.local_addr().unwrap()).await.unwrap();
        let (_peer,_)=listener.accept().await.unwrap();
        let mut client=ArkRconClient {stream,next_id:1,buffer:BytesMut::new()};
        assert_eq!(client.send_shutdown_command("DoExit",Duration::from_millis(15)).await.unwrap(),
            ShutdownCommandResult::TimedOutAfterSend);
    }

    #[tokio::test]
    async fn disconnected_saveworld_is_not_an_acknowledgement() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let stream=TcpStream::connect(listener.local_addr().unwrap()).await.unwrap();
        let (peer,_)=listener.accept().await.unwrap();
        let mut client=ArkRconClient {stream,next_id:1,buffer:BytesMut::new()};
        drop(peer);
        assert!(client.send_command("SaveWorld").await.is_err());
    }

    #[tokio::test]
    async fn send_shutdown_command_treats_post_write_eof_as_success() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let server_task = tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut buf = [0u8; 256];
            // Read the DoExit packet and immediately drop socket like UE/ARK often does
            let _ = sock.read(&mut buf).await;
            drop(sock);
        });

        let stream = TcpStream::connect(addr).await.unwrap();
        let mut client = ArkRconClient {
            stream,
            next_id: 1,
            buffer: BytesMut::with_capacity(4096),
        };

        let res = client
            .send_shutdown_command("DoExit", Duration::from_secs(2))
            .await
            .expect("EOF after sending DoExit must not be treated as error");
        assert_eq!(res, ShutdownCommandResult::ConnectionClosedAfterSend);

        let _ = server_task.await;
    }

    #[tokio::test]
    async fn close_and_send_packet_respect_timeouts() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let stream = TcpStream::connect(addr).await.unwrap();
        let (_peer, _) = listener.accept().await.unwrap();
        let mut client = ArkRconClient {
            stream,
            next_id: 1,
            buffer: BytesMut::with_capacity(4096),
        };
        let res = tokio::time::timeout(Duration::from_secs(3), client.close()).await;
        assert!(res.is_ok(), "client.close() must complete within bounded timeout");
    }
}
