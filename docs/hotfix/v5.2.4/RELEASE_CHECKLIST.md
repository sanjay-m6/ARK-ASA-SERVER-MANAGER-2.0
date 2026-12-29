# Release Checklist — ARK Server Manager 2.0 v5.2.4

## Code & Safety Verification
- [x] Recursive descendant working-set trimming removed (`trim_process_tree_working_set`, `CreateToolhelp32Snapshot`, `OpenProcess`, `PROCESS_SET_QUOTA`, `SetProcessWorkingSetSize` gone from `commands/system.rs`).
- [x] 5-second recurring Eco Mode eviction loop removed.
- [x] Unconditional 3-minute `AppLayout` `optimizeMemory()` interval removed.
- [x] All 4 `lib.rs` tray/minimize/resize/exit trim call sites removed.
- [x] No arbitrary PID argument exposed in `optimize_memory`.
- [x] Lock-free cached UI policy removes synchronous `state.db.lock()` from `CloseRequested` / `ExitRequested`.
- [x] Ultra-Low RAM Tray Mode verifies `tray_by_id("main-tray").is_some()` and guards WebView recreation against races.
- [x] `spawn_process_recovery_task` releases `state.db.lock()` before `sysinfo` / Win32 scans.
- [x] `OperationGuard` and `SaveFlightGuard` coordinate stop/restart/save/routine/Discord backup operations per signed engine key.
- [x] `observe_save_evidence()` never fabricates `SaveCompleted` from RCON ack alone.
- [x] Guardian blocks recovery during active stop/update/backup/restore/lifecycle ops; cross-engine loop-prevention bug fixed; MOTD overlap guarded.
- [x] `ProcessProbeStatus` separates `QueryUnavailable` and `IdentityMismatch` from `ConfirmedExited`.
- [x] `force_kill_verified_roots()` re-verifies `is_ark_pid(pid)` immediately prior to termination.
- [x] SQLite `temp_store = DEFAULT` restored while keeping `cache_size = -2000`, `WAL`, `synchronous = NORMAL`, `busy_timeout = 5000`.
- [x] `--js-flags=--max-old-space-size=128` removed with parity preserved across `startup.rs` and `tauri.conf.json`.
- [x] Safe `v5.2.3` RAM savings preserved (lazy locales, compressed icons, targeted `sysinfo`, WebView-only Ultra-Low RAM Tray Mode).
- [x] Local version metadata bumped to `5.2.4` (`Cargo.toml`, `Cargo.lock`, `package.json`, `package-lock.json`, `tauri.conf.json`, `src/version.json`); **no git commit, tag, push, or release performed**.

## Automated Verification
- [x] Rust lib unit & regression tests: `192 passed; 0 failed; 1 ignored` (via CCv6 manifest copy on Windows MSVC).
- [x] Frontend Vitest suite: `19 passed (19)` files, `103 passed (103)` tests.
- [x] Frontend `tsc --noEmit`: 0 errors.
- [x] Frontend `npm.cmd run build`: passed (`main` chunk `1,512.12 kB` / `457.64 kB` gzip).
- [x] `cargo check --all-targets`: 0 errors (and 3 warnings fixed afterward).
- [x] `cargo build --release --locked`: **PASS** (`Finished release profile [optimized] target(s) in 15m 22s`, exit code `0`, zero warnings).
- [ ] Pre-existing repo lint/format debt: `eslint src` (389 pre-existing errors / 84 warnings), `cargo fmt --check` (pre-existing diffs), `cargo clippy -- -D warnings` (202 pre-existing errors in untouched files).

## Pending Before Production Release Tag
- [ ] Isolated Windows runtime comparison (`v5.2.0` vs `v5.2.3` vs `v5.2.4`) on disposable ASA & ASE test servers (see `PERFORMANCE_VALIDATION.md`).
- [ ] Disposable world persistence validation (create progress → save → minimize + Eco Mode → save → backup → graceful stop → restart → verify progress intact).
- [ ] Confirm Discord/RCON/backup/tray manual smoke check on Windows desktop build.
- [ ] Optional: follow-up PR to resolve pre-existing `cargo test --lib` Common-Controls v6 manifest requirement in `src-tauri/build.rs`.

## Recovery / Rollback Instructions
If any unexpected issue occurs during canary validation:
1. Shut down game servers gracefully via RCON (`SaveWorld`, wait for save flush, `DoExit`).
2. Back up `%APPDATA%\com.ark.asaservermanager\asa_manager.db` and server `SavedArks` folders before downgrading.
3. Install `v5.2.0` (do **not** reinstall `v5.2.3`) while troubleshooting — SQLite schema remains compatible across `v5.2.0`–`v5.2.4`.
