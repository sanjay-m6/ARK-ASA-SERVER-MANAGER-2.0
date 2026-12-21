# Installation and SteamCMD repair checklist

## Baseline trace at baad702

Reproduce the source trace with `git show baad702:src-tauri/src/services/server_installer.rs` and the paths in each entry. No server or Steam connection is needed.

- [ ] I3. ASA install chooses a corrected path at commands/server.rs lines 389–400 but returns the raw input at 564. ASE registers the raw choice before the installer strips ShooterGame. Both wizards append a folder unconditionally.
- [ ] I1. The matching build branch at server_installer.rs 451–460 returns before validation. A nonempty executable with damaged content bypasses SteamCMD.
- [ ] I2. Service line 909 emits success before SQL and INI. ASA lines 624–645 ignore failed INI and send success again. ASE inserts before SteamCMD and the wizard assumes the numeric ID is a server object.
- [ ] S1. A state error on attempt one survives reset_attempt_state at 1372. Only progress and output presence reset.
- [ ] S2. Line 1391 returns before parsing stderr. The 0x6 substring also matches 0x61.
- [ ] S3. The 1800 second deadline at 845 applies during progress. Every log line counts as activity at 1164.
- [ ] S4. Retry lines 935–952 remove resumable content. SteamCMD cache routines remove manifests across apps. Workshop retries remove shared metadata.
- [ ] S5. A global lock at 587 excludes unrelated installations while missing provision, cache, repair and Workshop. Cancellation at commands/server.rs 4871–4896 kills by path or global PID and can recursively delete a supplied folder.
- [ ] U1. At 1470 reported progress has an 18 percent floor. Connection and validation invent percentages.
- [ ] U3. installStore.ts keys events by normalized path. The next run on the same path receives delayed events for its predecessor.
