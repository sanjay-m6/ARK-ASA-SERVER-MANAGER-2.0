# Server operation checks

Baseline baad7023700e4f33c66fe342feb395b22aef08f4, local source trace before changes. Reproduce with git show baad702:src-tauri/src/<path> and the cited lines. Tests must use only synthetic profiles, in-memory SQLite, temporary files and loopback fixtures. No Steam or game services.

| ID | Path and failure trace | Expected |
|---|---|---|
| B1 | commands/server.rs 3223–3284 skips policy on scheduler backup flag and continues from backup Err. services/scheduler.rs 664–669 discards that backup result. ase/commands/server.rs 241–335, startup and Crash Doctor bypass policy. | Zero launches when backup fails, show verified coverage. |
| B6 | commands/cluster.rs 446–476 writes two DB rows then ignores failed file writes at 705. ase/commands/cluster.rs 620–622 ignores mkdir and write, neither engine removes stale override on unlink. | Both membership rows and original bytes survive any failed write. |
| S6 | commands/server.rs 3183–3212 proceeds on stop errors and exhausting both loops. ASE jumps to install. Restart 2530–2545 redirects ASA to an unrelated ASE row of matching ID. | Server identity includes engine. Wait for exit and writable unlocked binaries, release maintenance on all exits. |
| S7 | services/scheduler.rs 325, 625, 1345 drops SaveWorld results. ase/commands/rcon.rs 124 returns empty success on first read failure. | Timeout, disconnect, negative acknowledgement and disabled RCON fail the job and stop dependent work. |
| X1 | commands/cluster.rs 990–1020 and ase/commands/cluster.rs 804–820 drop individual stop errors before restarting all. | Start only confirmed stops and surface member failures. |
| X2 | commands/cluster.rs 1496 and 1516 discard plugin failures after committing settings. Both toggles ignore enable errors and services/cross_chat.rs 104–113 ignores connect failure. | Preserve old settings on failed activation or write. |
| Regression | services/guardian.rs uses signed IDs but ase/services/launcher.rs 1048–1049 marks both namespaces. ASE startup 623 targets any holder of a busy port. | No cross-engine restart or cross-profile termination. |
