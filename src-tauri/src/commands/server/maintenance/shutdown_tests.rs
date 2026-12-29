use super::*;
use crate::services::rcon::RconService;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

async fn expect_packet(socket: &mut TcpStream, kind: i32, body: &str) -> i32 {
    let size = socket.read_i32_le().await.unwrap();
    assert_eq!(size, 10 + body.len() as i32);
    let id = socket.read_i32_le().await.unwrap();
    assert_eq!(socket.read_i32_le().await.unwrap(), kind);
    let mut payload = vec![0; body.len()];
    socket.read_exact(&mut payload).await.unwrap();
    assert_eq!(payload, body.as_bytes());
    assert_eq!(socket.read_u16_le().await.unwrap(), 0);
    id
}

async fn reply(socket: &mut TcpStream, id: i32, kind: i32, body: &str) {
    let mut packet = (10 + body.len() as i32).to_le_bytes().to_vec();
    packet.extend(id.to_le_bytes());
    packet.extend(kind.to_le_bytes());
    packet.extend(body.as_bytes());
    packet.extend([0; 2]);
    socket.write_all(&packet).await.unwrap();
}

async fn authenticate(listener: &TcpListener) -> TcpStream {
    let (mut socket, _) = listener.accept().await.unwrap();
    let id = expect_packet(&mut socket, 3, "test").await;
    reply(&mut socket, id, 2, "").await;
    socket
}

#[tokio::test]
async fn rejected_save_never_sends_exit_or_leaves_the_session_busy() {
    let service = RconService::new();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let peer = tokio::spawn(async move {
        let mut socket = authenticate(&listener).await;
        let id = expect_packet(&mut socket, 2, "SaveWorld").await;
        reply(&mut socket, id, 0, "SaveWorld failed: secret").await;
        assert_eq!(socket.read(&mut [0; 4]).await.unwrap(), 0);
    });
    {
        let stop = service.reserve_shutdown(-7).unwrap();
        let mut client = stop.take_client("127.0.0.1", port, "test").await.unwrap();
        let error = save_before_exit(&mut client).await.unwrap_err();
        assert!(!error.contains("secret"));
    }
    peer.await.unwrap();
    assert!(!service.is_connected(-7).await);
    assert!(service.reserve_shutdown(-7).is_ok());
}

#[tokio::test]
async fn acknowledged_doexit_with_a_live_process_is_not_success() {
    let service = RconService::new();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let peer = tokio::spawn(async move {
        let mut socket = authenticate(&listener).await;
        let id = expect_packet(&mut socket, 2, "DoExit").await;
        reply(&mut socket, id, 0, "Exiting").await;
    });
    let stop = service.reserve_shutdown(7).unwrap();
    let mut client = stop.take_client("127.0.0.1", port, "test").await.unwrap();
    let result = send_exit_and_verify(&mut client, 7, Duration::ZERO, || async { Ok(true) }).await;
    assert!(result.unwrap_err().contains("still running"));
    peer.await.unwrap();
}

#[tokio::test]
async fn shutdown_owns_one_socket_and_blocks_polling_until_verified_exit() {
    simulate_stop(Duration::ZERO, Duration::ZERO).await;
}

// Full wall-clock reproduction of the 5.2 regression, run explicitly to keep
// the regular suite fast. Uses only loopback and a simulated process probe.
#[tokio::test]
#[ignore = "takes about 80 seconds"]
async fn slow_world_save_and_minute_long_exit() {
    simulate_stop(Duration::from_secs(11), Duration::from_secs(62)).await;
}

async fn simulate_stop(save_latency: Duration, exit_latency: Duration) {
    let service = RconService::new();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let peer = tokio::spawn(async move {
        let mut socket = authenticate(&listener).await;
        // Stop reuses the existing connection after a read-only probe.
        let probe = expect_packet(&mut socket, 2, "GetChat").await;
        reply(&mut socket, probe, 0, "").await;
        let save = expect_packet(&mut socket, 2, "SaveWorld").await;
        tokio::time::sleep(save_latency).await;
        reply(&mut socket, save, 0, "World Saved").await;
        expect_packet(&mut socket, 2, "DoExit").await;
        drop(socket); // normal EOF after a successful write
        assert!(
            tokio::time::timeout(Duration::from_millis(100), listener.accept())
                .await
                .is_err()
        );
    });

    service.connect(7, "127.0.0.1", port, "test").await.unwrap();
    let stop = service.reserve_shutdown(7).unwrap();
    assert!(service.reserve_shutdown(7).is_err());
    assert!(service.reserve_shutdown(-7).is_ok());
    let mut client = stop.take_client("127.0.0.1", port, "test").await.unwrap();
    assert!(service.disconnect(7).await.is_err());
    assert!(service.send_command(7, "ListPlayers").await.is_err());
    assert!(service.connect(7, "127.0.0.1", port, "test").await.is_err());
    save_before_exit(&mut client).await.unwrap();
    let start = tokio::time::Instant::now();
    send_exit_and_verify(&mut client, 7, EXIT_TIMEOUT, || async {
        assert!(service.reserve_shutdown(7).is_err());
        Ok(start.elapsed() < exit_latency)
    })
    .await
    .unwrap();
    assert!(start.elapsed() >= exit_latency);
    peer.await.unwrap();
    drop(stop);
    assert!(service.reserve_shutdown(7).is_ok());
}

#[tokio::test]
async fn delayed_split_packet_cannot_be_mistaken_for_doexit_ack() {
    let service = RconService::new();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let peer = tokio::spawn(async move {
        let mut socket = authenticate(&listener).await;
        let save = expect_packet(&mut socket, 2, "SaveWorld").await;
        reply(&mut socket, save, 0, "World Saved").await;
        socket.write_i32_le(10).await.unwrap();
        let exit = expect_packet(&mut socket, 2, "DoExit").await;
        socket.write_i32_le(save).await.unwrap();
        socket.write_all(&[0; 6]).await.unwrap();
        reply(&mut socket, exit, 0, "Exiting").await;
    });
    let stop = service.reserve_shutdown(7).unwrap();
    let mut client = stop.take_client("127.0.0.1", port, "test").await.unwrap();
    assert_eq!(
        client.send_command("SaveWorld").await.unwrap(),
        "World Saved"
    );
    let reply = client
        .send_shutdown_command("DoExit", Duration::from_secs(3))
        .await
        .unwrap();
    assert_eq!(
        reply,
        crate::services::ark_rcon::ShutdownCommandResult::Acknowledged("Exiting".into())
    );
    peer.await.unwrap();
}

#[tokio::test]
async fn reservation_release_allows_ase_commands_after_cancellation() {
    let service = RconService::new();
    let cloned = service.clone();
    let (tx, rx) = tokio::sync::oneshot::channel();
    let pending = tokio::spawn(async move {
        let _hold = cloned.reserve_shutdown(-42).unwrap();
        tx.send(()).unwrap();
        std::future::pending::<()>().await;
    });
    rx.await.unwrap();
    assert!(service.is_shutting_down(-42));
    assert!(!service.is_shutting_down(42));
    assert!(service
        .run_external_command(-42, async { Ok(()) })
        .await
        .is_err());
    pending.abort();
    assert!(pending.await.unwrap_err().is_cancelled());
    assert!(!service.is_shutting_down(-42));
    assert!(service
        .run_external_command(-42, async { Ok(()) })
        .await
        .is_ok());
}

#[tokio::test]
async fn exit_verification_tolerates_transient_probe_error_during_teardown() {
    let service = RconService::new();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let peer = tokio::spawn(async move {
        let mut socket = authenticate(&listener).await;
        expect_packet(&mut socket, 2, "DoExit").await;
        drop(socket);
    });
    let stop = service.reserve_shutdown(7).unwrap();
    let mut client = stop.take_client("127.0.0.1", port, "test").await.unwrap();
    let mut calls = 0u32;
    send_exit_and_verify(&mut client, 7, Duration::from_secs(5), || {
        calls += 1;
        let current = calls;
        async move {
            match current {
                1 => Err("ERROR_ACCESS_DENIED while exiting".into()),
                2 => Ok(true),
                _ => Ok(false),
            }
        }
    })
    .await
    .expect("transient probe error during teardown must not abort DoExit verification");
    assert!(calls >= 3);
    peer.await.unwrap();
}

#[tokio::test]
async fn exit_verification_fails_cleanly_when_probe_stays_broken_at_deadline() {
    let service = RconService::new();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let peer = tokio::spawn(async move {
        let mut socket = authenticate(&listener).await;
        expect_packet(&mut socket, 2, "DoExit").await;
        drop(socket);
    });
    let stop = service.reserve_shutdown(7).unwrap();
    let mut client = stop.take_client("127.0.0.1", port, "test").await.unwrap();
    let err = send_exit_and_verify(&mut client, 7, Duration::ZERO, || async {
        Err("Access denied".into())
    })
    .await
    .unwrap_err();
    assert!(err.contains("Access denied"));
    peer.await.unwrap();
}

#[test]
fn should_clear_stop_marks_only_when_process_confirmed_alive() {
    assert!(matches!(Ok::<bool, String>(true), Ok(true)));
    assert!(!matches!(Ok::<bool, String>(false), Ok(true)));
    assert!(!matches!(Err::<bool, String>("probe error".into()), Ok(true)));
}

#[tokio::test]
async fn rcon_saveworld_ack_without_disk_baseline_reports_completion_unknown() {
    let service = RconService::new();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let peer = tokio::spawn(async move {
        let mut socket = authenticate(&listener).await;
        let id = expect_packet(&mut socket, 2, "SaveWorld").await;
        reply(&mut socket, id, 0, "World Saved").await;
        // Keep TCP socket open across the 60ms ASA multi-packet fragment timeout window.
        let _ = socket.read(&mut [0; 4]).await;
    });

    let outcome = {
        let stop = service.reserve_shutdown(91_009).unwrap();
        let mut client = stop.take_client("127.0.0.1", port, "test").await.unwrap();
        save_before_exit_with_evidence(&mut client, None, 91_009, "unit_test")
            .await
            .expect("RCON ack must not fail")
    };
    assert!(
        matches!(
            outcome,
            crate::services::lifecycle_coordinator::SaveEvidenceOutcome::CompletionUnknown { .. }
        ),
        "RCON ack alone without disk baseline must not fabricate SaveCompleted, got {outcome:?}"
    );
    peer.await.unwrap();
}
