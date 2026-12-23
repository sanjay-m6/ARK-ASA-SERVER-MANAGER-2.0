//! The advertised IP can be a router address, while ARK listens on a local
//! interface. Resolve one owned endpoint before sending any credentials.
#[cfg(windows)]
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

#[cfg(windows)]
#[derive(Clone, Copy, Debug)]
struct ListenerRow {
    ip: IpAddr,
    pid: u32,
}

#[cfg(windows)]
fn normalize_listener_ip(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V6(v6) => v6
            .to_ipv4_mapped()
            .map(IpAddr::V4)
            .unwrap_or(IpAddr::V6(v6)),
        IpAddr::V4(v4) => IpAddr::V4(v4),
    }
}

#[cfg(windows)]
fn connect_ip_for(ip: IpAddr) -> IpAddr {
    if ip.is_unspecified() {
        match ip {
            IpAddr::V4(_) => IpAddr::V4(Ipv4Addr::LOCALHOST),
            IpAddr::V6(_) => IpAddr::V6(Ipv6Addr::LOCALHOST),
        }
    } else {
        ip
    }
}

#[cfg(windows)]
fn format_host(ip: IpAddr) -> String {
    match ip {
        IpAddr::V4(v4) => v4.to_string(),
        IpAddr::V6(v6) => format!("[{v6}]"),
    }
}

#[cfg(windows)]
fn resolve_from_listeners(
    advertised: &str,
    port: u16,
    server_pids: &[u32],
    listeners: &[ListenerRow],
) -> Result<String, String> {
    let mut owned: Vec<(IpAddr, bool)> = listeners
        .iter()
        .filter(|row| server_pids.contains(&row.pid))
        .map(|row| (connect_ip_for(row.ip), row.ip.is_unspecified()))
        .collect();
    owned.sort_unstable_by_key(|(ip, unspec)| (format_host(*ip), *unspec));
    // dedup_by passes (later, kept): drop wildcard when specific entry for the same IP is already kept.
    owned.dedup_by(|later, kept| later.0 == kept.0 && (later.1 == kept.1 || (later.1 && !kept.1)));
    // Prefer an explicit IPv4 loopback/interface entry when dual-stack listeners exist.
    let (host, was_wildcard) = match owned.as_slice() {
        [] if listeners.is_empty() => {
            return Err(format!(
                "ARK is not listening on RCON port {port}. Check that startup finished and RCON is enabled."
            ))
        }
        [] => {
            return Err(format!(
                "RCON port {port} belongs to a different process. Check the server's RCON port."
            ))
        }
        [single] => *single,
        multiple => {
            let trimmed = advertised.trim().trim_start_matches('[').trim_end_matches(']');
            if let Some(found) = trimmed
                .parse::<IpAddr>()
                .ok()
                .and_then(|ip| multiple.iter().copied().find(|(owned_ip, _)| *owned_ip == ip))
            {
                found
            } else if let Some(v4) = multiple.iter().copied().find(|(ip, _)| ip.is_ipv4()) {
                if multiple.iter().filter(|(ip, _)| ip.is_ipv4()).count() == 1 {
                    v4
                } else {
                    return Err(format!(
                        "Multiple addresses are bound to RCON port {port}. Check the server's local IP."
                    ));
                }
            } else {
                return Err(format!(
                    "Multiple addresses are bound to RCON port {port}. Check the server's local IP."
                ));
            }
        }
    };
    // On Windows a more specific bind (e.g. 127.0.0.1) shadows a wildcard bind (0.0.0.0),
    // never the other way around. Reject another PID only if it holds the exact IP we will
    // dial, or shadows our wildcard bind.
    let shadowed_or_conflicting = listeners.iter().any(|row| {
        if server_pids.contains(&row.pid) {
            return false;
        }
        if row.ip == host {
            return true;
        }
        if was_wildcard {
            return row.ip.is_unspecified() && row.ip.is_ipv4() == host.is_ipv4()
                || connect_ip_for(row.ip) == host;
        }
        false
    });
    if shadowed_or_conflicting {
        return Err(format!(
            "RCON port {port} has conflicting owners. Check the server's RCON port."
        ));
    }
    Ok(format_host(host))
}

#[cfg(windows)]
pub(super) fn local_host(
    advertised: &str,
    port: u16,
    server_pids: &[u32],
) -> Result<String, String> {
    let mut listeners = tcp_listeners_v4(port)?;
    if let Ok(v6) = tcp_listeners_v6(port) {
        listeners.extend(v6);
    }
    resolve_from_listeners(advertised, port, server_pids, &listeners)
}

#[cfg(windows)]
fn tcp_listeners_v4(port: u16) -> Result<Vec<ListenerRow>, String> {
    use windows_sys::Win32::{
        Foundation::{ERROR_INSUFFICIENT_BUFFER, NO_ERROR},
        NetworkManagement::IpHelper::{
            GetExtendedTcpTable, MIB_TCPROW_OWNER_PID, TCP_TABLE_OWNER_PID_LISTENER,
        },
        Networking::WinSock::AF_INET,
    };

    // The table can grow between calls. Use u32 storage for native alignment.
    let mut words = vec![0u32; 256];
    for _ in 0..4 {
        let mut size = std::mem::size_of_val(words.as_slice()) as u32;
        // SAFETY: the buffer holds exactly 'size' writable bytes. The API writes
        // an entry count followed by MIB_TCPROW_OWNER_PID records on success.
        let result = unsafe {
            GetExtendedTcpTable(
                words.as_mut_ptr().cast(),
                &mut size,
                0,
                AF_INET.into(),
                TCP_TABLE_OWNER_PID_LISTENER,
                0,
            )
        };
        if result == ERROR_INSUFFICIENT_BUFFER {
            words.resize((size as usize).div_ceil(4), 0);
            continue;
        }
        if result != NO_ERROR {
            return Err(format!(
                "Could not verify the local RCON listener (Windows error {result})."
            ));
        }
        let count = words[0] as usize;
        let entries = &words[1..];
        if count > std::mem::size_of_val(entries) / std::mem::size_of::<MIB_TCPROW_OWNER_PID>() {
            return Err("Incomplete Windows TCP listener table.".to_owned());
        }
        // SAFETY: the count is bounded by the buffer above. The C struct contains
        // only u32 fields and has the same alignment as the output buffer.
        let rows = unsafe {
            std::slice::from_raw_parts(entries.as_ptr().cast::<MIB_TCPROW_OWNER_PID>(), count)
        };
        return Ok(rows
            .iter()
            .filter(|row| u16::from_be(row.dwLocalPort as u16) == port)
            .map(|row| ListenerRow {
                ip: normalize_listener_ip(IpAddr::V4(Ipv4Addr::from(row.dwLocalAddr.to_ne_bytes()))),
                pid: row.dwOwningPid,
            })
            .collect());
    }
    Err("Local RCON listeners changed during verification. Please retry.".to_owned())
}

#[cfg(windows)]
fn tcp_listeners_v6(port: u16) -> Result<Vec<ListenerRow>, String> {
    use windows_sys::Win32::{
        Foundation::{ERROR_INSUFFICIENT_BUFFER, NO_ERROR},
        NetworkManagement::IpHelper::{
            GetExtendedTcpTable, MIB_TCP6ROW_OWNER_PID, TCP_TABLE_OWNER_PID_LISTENER,
        },
        Networking::WinSock::AF_INET6,
    };

    let mut words = vec![0u32; 512];
    for _ in 0..4 {
        let mut size = std::mem::size_of_val(words.as_slice()) as u32;
        // SAFETY: the buffer holds exactly 'size' writable bytes. The API writes
        // a DWORD entry count followed by MIB_TCP6ROW_OWNER_PID records on success.
        let result = unsafe {
            GetExtendedTcpTable(
                words.as_mut_ptr().cast(),
                &mut size,
                0,
                AF_INET6.into(),
                TCP_TABLE_OWNER_PID_LISTENER,
                0,
            )
        };
        if result == ERROR_INSUFFICIENT_BUFFER {
            words.resize((size as usize).div_ceil(4), 0);
            continue;
        }
        if result != NO_ERROR {
            return Err(format!(
                "Could not verify local IPv6 RCON listeners (Windows error {result})."
            ));
        }
        let count = words[0] as usize;
        let entries = &words[1..];
        if count > std::mem::size_of_val(entries) / std::mem::size_of::<MIB_TCP6ROW_OWNER_PID>() {
            return Err("Incomplete Windows TCPv6 listener table.".to_owned());
        }
        // SAFETY: count is bounded above and MIB_TCP6ROW_OWNER_PID has 4-byte alignment.
        let rows = unsafe {
            std::slice::from_raw_parts(entries.as_ptr().cast::<MIB_TCP6ROW_OWNER_PID>(), count)
        };
        return Ok(rows
            .iter()
            .filter(|row| u16::from_be(row.dwLocalPort as u16) == port)
            .map(|row| ListenerRow {
                ip: normalize_listener_ip(IpAddr::V6(Ipv6Addr::from(row.ucLocalAddr))),
                pid: row.dwOwningPid,
            })
            .collect());
    }
    Err("Local IPv6 RCON listeners changed during verification. Please retry.".to_owned())
}

#[cfg(not(windows))]
pub(super) fn local_host(
    advertised: &str,
    _port: u16,
    _server_pids: &[u32],
) -> Result<String, String> {
    let ip = advertised.trim();
    if matches!(ip, "" | "::" | "0.0.0.0") || !crate::services::network::is_local_interface_ip(ip) {
        Ok("127.0.0.1".into())
    } else {
        Ok(ip.to_owned())
    }
}

#[cfg(all(windows, test))]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn managed_shutdown_uses_the_local_listener_and_rejects_wrong_process() {
        for bind in ["127.0.0.1:0", "0.0.0.0:0"] {
            let socket = TcpListener::bind(bind).unwrap();
            let port = socket.local_addr().unwrap().port();
            let pid = std::process::id();
            assert_eq!(
                local_host("203.0.113.42", port, &[pid]).unwrap(),
                "127.0.0.1"
            );
            assert!(local_host("127.0.0.1", port, &[0]).is_err());
        }
    }

    #[test]
    fn specific_bind_is_not_blocked_by_unrelated_wildcard_and_ipv6_resolves() {
        let specific_and_other_wildcard = [
            ListenerRow {
                ip: IpAddr::V4(Ipv4Addr::LOCALHOST),
                pid: 42,
            },
            ListenerRow {
                ip: IpAddr::V4(Ipv4Addr::UNSPECIFIED),
                pid: 99,
            },
        ];
        assert_eq!(
            resolve_from_listeners("203.0.113.42", 27020, &[42], &specific_and_other_wildcard)
                .unwrap(),
            "127.0.0.1"
        );
        // Competing specific bind shadows our wildcard bind.
        assert!(resolve_from_listeners(
            "203.0.113.42",
            27020,
            &[99],
            &specific_and_other_wildcard
        )
        .is_err());

        let v6_only = [ListenerRow {
            ip: IpAddr::V6(Ipv6Addr::UNSPECIFIED),
            pid: 42,
        }];
        assert_eq!(
            resolve_from_listeners("203.0.113.42", 27020, &[42], &v6_only).unwrap(),
            "[::1]"
        );

        let v4_mapped = [ListenerRow {
            ip: normalize_listener_ip(IpAddr::V6("::ffff:127.0.0.1".parse().unwrap())),
            pid: 42,
        }];
        assert_eq!(
            resolve_from_listeners("203.0.113.42", 27020, &[42], &v4_mapped).unwrap(),
            "127.0.0.1"
        );
    }
}
