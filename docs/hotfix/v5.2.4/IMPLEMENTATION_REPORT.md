# Implementation Report — ARK Server Manager 2.0 v5.2.4

## Summary

Version `5.2.4` removes the confirmed `v5.2.3` P0 regression (recursive descendant working-set trimming every 5 seconds in Eco Mode, every 3 minutes via `AppLayout`, and on minimize/resize/tray events), introduces structural process isolation, adds a per-server lifecycle & world-save evidence coordinator, fixes Guardian cross-engine and contention bugs, removes main-thread SQLite locking during window/exit events, relaxes the aggressive 128 MB V8 heap cap and `temp_store = FILE`, and preserves all verified `v5.2.3` legitimate RAM improvements (lazy-loaded locales, compressed icons, targeted `sysinfo` refreshes, safe WebView-only Ultra-Low RAM Tray Mode).

## Memory Management Comparison

| Feature | v5.2.0 (`7cd48666`) | v5.2.3 (`055b20fe`) | v5.2.4 (patched) |
| :--- | :--- | :--- | :--- |
| `optimize_memory` scope | Self (`GetCurrentProcess()`) | Recursive process tree (`CreateToolhelp32Snapshot` + `OpenProcess` + `SetProcessWorkingSetSize`) | Manager-only cache cleanup (no PID arg, no process walk, no Win32 working-set APIs) |
| Eco Mode background worker | 5s self-trim loop (untracked) | 5s recursive process-tree trim loop (untracked; rapid-toggle accumulation bug) | Zero recurring eviction workers; idempotent generation-tracked state + UI cache/animation suspension |
| `AppLayout` 3-min interval | Calls `optimizeMemory()` every 180s | Calls recursive `trim_process_tree_working_set` every 180s even with Eco Mode off | Removed |
| Minimize / Resize / Tray events | No process trim | Trimmed entire descendant tree on tray close, `ExitRequested`, and every minimized `Resized` event | Zero process trimming; lock-free cached policy; emits `"asm-window-visibility"` on minimize transitions |
| Ultra-Low RAM Tray Mode | Not present | Released `main` WebView + trimmed tree (without `tray_by_id` guard on close) | Releases `main` WebView only when tray exists; zero process trimming; double-create race guard |
| Lazy-loaded locales (13 non-EN) | Eagerly bundled (`~4.93 MB` main JS) | Lazy-loaded (`~1.51 MB` main JS, −69.4%) | Preserved (`1,512.12 kB` / `457.64 kB` gzip) |
| Compressed ASA/ASE icons | `4.44 MB` originals | `61 KB` optimized | Preserved |
| WebView2 `--max-old-space-size=128` | Not set | Set on `splash` & `main` | Removed (exact parity preserved across `splash`, `main`, and `DEFAULT_BROWSER_ARGS`) |
| SQLite `cache_size` / `temp_store` | Default | `-2000` / `FILE` | `-2000` / `DEFAULT` (`WAL` + `synchronous = NORMAL` + `busy_timeout = 5000` preserved) |

## World Save & Shutdown Protection

1. **`OperationGuard` (`src-tauri/src/services/lifecycle_coordinator.rs`)**: Signed-engine-keyed (`+id` ASA, `-id` ASE) RAII guard held across `stop_server`, `force_stop_server`, `restart_server`, `stop_ase_server`, `force_stop_ase_server`, `restart_ase_server`, and `RoutineStep::Restart`. Atomic `set_phase()` transitions `Restarting → BackingUp → Starting` with zero lock gap; automatic release on error, timeout, or Tokio task cancellation.
2. **`SaveFlightGuard` & `observe_save_evidence()`**: Deduplicates overlapping `SaveWorld` requests per server; snapshots `SavedArks` metadata and `ShooterGame.log` length before RCON `SaveWorld`; polls boundedly for disk delta + stabilization or explicit log completion lines. Returns `SaveCompleted`, `SaveCompletionUnknown`, `SaveTimedOut`, or `SaveFailed` without fabricating success from RCON acknowledgement alone and without force-killing on uncertainty.
3. **Callers wired:** `maintenance::shutdown()` (`save_before_exit_with_evidence`), `routines.rs` (`SaveWorld`, `WipeWorld`, `Restart`), `discord/commands.rs` (`/backup`), `discord/components.rs` (backup button).
4. **Guardian coordination:** `guardian_recovery_block_reason()` skips recovery whenever `Stopping`, `ServerUpdateGuard`, `BackupLockGuard`, `backup::is_restoring`, or any `OperationKind` is active, logging `[GUARDIAN][INFO] action=recovery_skipped reason=...`.
5. **PID reuse protection:** `ServerProcess` tracks `start_time: Option<u64>`, `probe_pid_with_sysinfo()` separates `QueryUnavailable` from `ConfirmedExited` and detects `IdentityMismatch`, and `force_kill_verified_roots()` re-verifies `is_ark_pid(pid)` immediately prior to termination.

## File-by-File Modifications

- **`src-tauri/src/services/lifecycle_coordinator.rs` [NEW]:** Per-server `OperationGuard`, `SaveFlightGuard`, `SaveEvidenceOutcome`, `ProcessProbeStatus`, `probe_pid_with_sysinfo()`, `redact_sensitive()`, `log_event()`, plus 10 unit tests.
- **`src-tauri/src/services/mod.rs`:** Registered `pub mod lifecycle_coordinator;`.
- **`src-tauri/src/commands/system.rs`:** Removed `trim_process_tree_working_set()` and all Win32 working-set/snapshot imports; added lock-free `RuntimeUiPolicy`, `cleanup_app_resources_only()`, `get_eco_mode_state()`, `restore_runtime_ui_policies_from_db()`, idempotent `apply_eco_mode_transition()`, off-thread Eco Mode persistence, and regression tests.
- **`src-tauri/src/lib.rs`:** Removed all 4 trim calls; removed sync DB locks in `CloseRequested`/`ExitRequested`; added `MAIN_WINDOW_CREATING` and `MAIN_WINDOW_MINIMIZED` guards; checked `tray_by_id("main-tray").is_some()`; registered `get_eco_mode_state`; restored UI policies in Stage 3; moved `spawn_process_recovery_task` scans outside `state.db.lock()`; collapsed `WindowEvent::Destroyed` match guard.
- **`src-tauri/src/commands/server/maintenance.rs` & `shutdown_tests.rs`:** Added `save_before_exit_with_evidence()` and `save_server_world_coordinated()`; checked `active_operation_detail` in `reserve()`; re-verified `is_ark_pid()` before force kill; added structured diagnostics and RCON ack test.
- **`src-tauri/src/commands/server.rs` & `src-tauri/src/ase/commands/server.rs`:** Wrapped stop/force-stop/restart commands with `OperationGuard` and `perform_server_startup_reserved()`.
- **`src-tauri/src/services/routines.rs`:** Replaced blind `SaveWorld` calls in `SaveWorld` and `WipeWorld` with `save_server_world_coordinated()`; routed `RoutineStep::Restart` through guarded restart commands.
- **`src-tauri/src/services/discord/bridge_core.rs`, `commands.rs`, `components.rs`:** Added `SystemMetricsCache::clear()`; wired Discord `/backup` and backup button through `save_server_world_coordinated()` instead of ignoring `SaveWorld` errors.
- **`src-tauri/src/services/process_manager.rs`:** Added `start_time: Option<u64>`, reused persistent `monitor_sys`, separated `QueryUnavailable`/`IdentityMismatch` from `ConfirmedExited`, replaced silent `try_lock()` Guardian check with bounded check + `active_operation`.
- **`src-tauri/src/ase/services/launcher.rs`:** Used `probe_pid_with_sysinfo()` and returned `"unknown"` instead of `"crashed"` on query error or Guardian lock contention.
- **`src-tauri/src/services/guardian.rs`:** Fixed cross-engine loop-prevention bug (`-server_id`), added `guardian_recovery_block_reason()`, `RecoveryFlightGuard` (for recovery + ASE MOTD), persistent `watchdog_sys`, query-error separation, and unit tests.
- **`src-tauri/src/services/system_analyzer.rs`:** Removed redundant `refresh_cpu_list` call.
- **`src-tauri/src/db/mod.rs`:** Restored `PRAGMA temp_store = DEFAULT` (kept `cache_size = -2000`, `WAL`, `synchronous = NORMAL`, `busy_timeout = 5000`).
- **`src-tauri/src/startup.rs` & `src-tauri/tauri.conf.json`:** Removed `--js-flags=--max-old-space-size=128` with parity test.
- **`src/components/layout/AppLayout.tsx`, `src/styles/globals.css`, `src/utils/tauri.ts`, `src/pages/tools/AdvancedPage.tsx`:** Removed 180s `optimizeMemory()` interval; synced Eco Mode & window visibility events; added `data-eco-mode`/`data-window-hidden` animation suspension; loaded persisted Eco Mode on mount.
- **`src/pages/Dashboard.tsx`, `src/ase/pages/ASEDashboard.tsx`, `src/components/layout/BottomBar.tsx`:** Keyed Dashboard version checks on server IDs instead of `[servers]`; paused telemetry polling when hidden/minimized with immediate restore refresh; trimmed chart cache on `asm-eco-cache-trim`; updated cache-clean toast text.
- **`src/stores/__tests__/ecoModeAndLifecycle.test.ts` [NEW]:** Vitest regressions for Eco Mode IPC, duplicate op blocking, failure recovery, and bounded `LogBuffer`.
- **Version metadata:** `Cargo.toml`, `Cargo.lock` (workspace version only, zero dep changes), `package.json`, `package-lock.json`, `tauri.conf.json`, `src/version.json` bumped locally to `5.2.4`.

## Release Build Verification

- **`cargo build --release --locked`:** **PASS** — `Finished release profile [optimized] target(s) in 15m 22s` (exit code `0`, zero warnings, zero errors).
