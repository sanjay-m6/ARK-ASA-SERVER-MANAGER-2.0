# Root Cause Analysis — ARK Server Manager 2.0 v5.2.4 Hotfix

**Target release:** `v5.2.4` (hotfix from `v5.2.3` / commit `055b20fe`, fallback reported `v5.2.0` / commit `7cd48666`)
**Priority:** P0 — Critical Stability & World Data Integrity

## Executive Classification

| Bug ID | Severity | Classification | Affected File(s) / Function(s) | Introduced |
| :--- | :--- | :--- | :--- | :--- |
| ASM-524-001 | P0 | **CONFIRMED** | `src-tauri/src/commands/system.rs` (`trim_process_tree_working_set`, `optimize_memory`) | `v5.2.3` (`055b20fe`) |
| ASM-524-002 | P0 | **CONFIRMED** | `src-tauri/src/commands/system.rs` (`toggle_eco_mode`, `ECO_MODE_ACTIVE`), `src/components/layout/AppLayout.tsx` (180s interval), `src/pages/tools/AdvancedPage.tsx` | `v5.2.0` (self-only 5s loop) → `v5.2.3` (recursive tree 5s loop) |
| ASM-524-003 | P0 | **CONFIRMED** | `src-tauri/src/lib.rs` (`CloseRequested`, `WindowEvent::Resized`, `RunEvent::ExitRequested`, `show_main_window_and_focus`) | `v5.2.3` (`055b20fe`) |
| ASM-524-004 | P0 | **CONFIRMED (isolation) / REQUIRES RUNTIME VALIDATION** | `src-tauri/src/services/process_manager.rs`, `src-tauri/src/ase/services/launcher.rs` | Pre-existing / `v5.2.3` |
| ASM-524-005 | P0 | **HIGH PROBABILITY / REQUIRES RUNTIME VALIDATION** | `src-tauri/src/commands/server/maintenance.rs` (`save_before_exit`), `src-tauri/src/services/routines.rs`, `src-tauri/src/services/discord/{commands,components}.rs` | Pre-existing |
| ASM-524-006 | P0 | **CONFIRMED (guard gap)** | `src-tauri/src/commands/server.rs`, `src-tauri/src/ase/commands/server.rs`, `src-tauri/src/commands/server/maintenance.rs` | Pre-existing |
| ASM-524-007 | P0/P1 | **CONFIRMED** | `src-tauri/src/services/guardian.rs`, `src-tauri/src/services/process_manager.rs`, `src-tauri/src/ase/services/launcher.rs` | Pre-existing / `v5.2.3` |
| ASM-524-008 | P1 | **HIGH PROBABILITY** | `src-tauri/src/services/system_analyzer.rs`, `src-tauri/src/services/process_manager.rs`, `src-tauri/src/services/guardian.rs`, `src-tauri/src/lib.rs` | `v5.2.3` / Pre-existing |
| ASM-524-009 | P1 | **CONFIRMED** | `src-tauri/src/lib.rs`, `src-tauri/src/services/guardian.rs` | Pre-existing / `v5.2.3` |
| ASM-524-010 | P1 | **PARTIAL** | `src-tauri/src/services/discord/commands.rs`, `src-tauri/src/services/discord/components.rs` | Pre-existing |
| ASM-524-011 | P1 | **POSSIBLE / REQUIRES RUNTIME VALIDATION** | `src-tauri/src/db/mod.rs` (`cache_size`, `temp_store`) | `v5.2.3` (`055b20fe`) |
| ASM-524-012 | P1 | **POSSIBLE / REQUIRES RUNTIME VALIDATION** | `src-tauri/src/startup.rs`, `src-tauri/tauri.conf.json` (`--js-flags=--max-old-space-size=128`) | `v5.2.3` (`055b20fe`) |
| ASM-524-013 | P2 | **CONFIRMED** | `src/components/layout/AppLayout.tsx`, `src/pages/Dashboard.tsx`, `src/pages/tools/AdvancedPage.tsx`, `src/components/layout/BottomBar.tsx` | Pre-existing |
| ASM-524-014 | P1 | **CONFIRMED** | `src-tauri/src/commands/server.rs`, `src-tauri/src/ase/commands/server.rs`, `src-tauri/src/services/routines.rs`, `src-tauri/src/commands/backup.rs` | Pre-existing |

## Detailed Findings

### ASM-524-001 — Recursive Descendant Working-Set Trimming (CONFIRMED, P0)
- **Previous execution path:** `trim_process_tree_working_set()` in `src-tauri/src/commands/system.rs:360-420` enumerated `CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)`, mapped `th32ParentProcessID -> th32ProcessID`, walked **all descendants** starting from `std::process::id()`, opened every descendant handle with `PROCESS_SET_QUOTA | PROCESS_QUERY_LIMITED_INFORMATION`, and called `SetProcessWorkingSetSize(h, usize::MAX, usize::MAX)`.
- **Trigger conditions:** Eco Mode 5-second loop, `AppLayout.tsx` 3-minute interval (even with Eco Mode off), tray close, minimize resize event, `ExitRequested`, and manual Optimize Memory button.
- **Why game servers were affected:** Both `process_manager.rs` (`CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW`) and `ase/services/launcher.rs` spawn `ArkAscendedServer.exe`, `AsaApiLoader.exe`, and `ShooterGameServer.exe` directly as child processes of ASM, keeping `th32ParentProcessID` linked to ASM. `SteamCMD.exe` and backup utilities also run as descendants.
- **Impact:** Forced working-set eviction every 5s (Eco Mode) or 3m (Normal Mode) triggers soft/hard page fault storms, disk thrashing, server tick stalls, delayed RCON replies, and stalled world saves even with 1 player connected.
- **Uncertainty / rollback note:** Working-set eviction alone does not delete `.ark` save files, so it does not prove file erasure by itself. However, severe stalls/timeouts/crashes can interrupt saves or trigger premature recovery/restart symptoms.
- **Fix:** Deleted `trim_process_tree_working_set()` and all `CreateToolhelp32Snapshot`, `OpenProcess`, `PROCESS_SET_QUOTA`, and `SetProcessWorkingSetSize` usages from `commands/system.rs`. Replaced `optimize_memory` with PID-less app-only cache cleanup (`cleanup_app_resources_only()`).
- **Regression test:** `commands::system::tests::memory_cleanup_is_repeatable_and_leaves_child_processes_alive` + grep confirmation of zero remaining working-set trim API calls in `src-tauri/src` and `src`.

### ASM-524-002 — Five-Second Recurring Memory Eviction & Eco Mode Toggle Race (CONFIRMED, P0)
- **Previous behavior:** `toggle_eco_mode` spawned an untracked Tokio loop sleeping 5s between recursive tree trims. Rapid `ON → OFF → ON` toggling during `sleep(5s)` spawned duplicate concurrent loops. `AppLayout.tsx` also called `optimizeMemory()` unconditionally on mount and every 180s. `ECO_MODE_ACTIVE` and `AdvancedPage` UI state never restored persisted `eco_mode_enabled` across restarts.
- **Fix:** Removed the recurring loop and the 180s `AppLayout` interval. Replaced with monotonic-generation idempotent `apply_eco_mode_transition()`, off-thread DB persistence, `restore_runtime_ui_policies_from_db()`, `get_eco_mode_state()` IPC, `"eco-mode-changed"` event, and CSS animation suspension (`html[data-eco-mode="true"]`).
- **Regression test:** `commands::system::tests::eco_mode_transitions_are_idempotent_and_persist_round_trip`.

### ASM-524-003 — Minimize, Resize, and Tray Lifecycle Interference (CONFIRMED, P0)
- **Previous behavior:** `lib.rs` invoked `trim_process_tree_working_set` on tray close (lines 626, 632), every `WindowEvent::Resized` while minimized (line 642), and `RunEvent::ExitRequested` (line 1298). `CloseRequested` and `ExitRequested` also locked `state.db.lock()` synchronously on the main window event loop thread. Ultra-Low RAM Tray Mode did not verify `tray_by_id("main-tray").is_some()` on `CloseRequested` and had no creation guard against rapid tray clicks recreating duplicate `"main"` windows.
- **Fix:** Removed all 4 trim calls; cached tray/eco flags in lock-free atomics synced on startup and setting changes; guarded Ultra-Low RAM Tray Mode on `tray_by_id("main-tray").is_some()`; added `MAIN_WINDOW_CREATING` guard; emitted `"asm-window-visibility"` only on minimized state transitions; moved `spawn_process_recovery_task` `sysinfo`/Win32 scans outside `state.db.lock()`.

### ASM-524-004 — Dedicated Server Process Isolation & Identity Validation (CONFIRMED / REQUIRES RUNTIME VALIDATION, P0)
- **Fix:** Structural isolation (memory optimizer has zero PID APIs or external handles). Added `start_time: Option<u64>` tracking on `ServerProcess`, `ProcessProbeStatus` distinguishing `Running`, `ConfirmedExited`, `QueryUnavailable`, and `IdentityMismatch` (PID reuse), and `is_ark_pid(pid)` re-verification inside `force_kill_verified_roots()`.
- **Note (pre-existing default preserved):** `ase/services/launcher.rs:724-732` defaults ASE servers without a `hardware_allocation` row to `"High"` priority. Left unchanged for hotfix minimality; explicit user settings are preserved.

### ASM-524-005 & ASM-524-006 — World Save Integrity, Shutdown & Restart Protection (HIGH PROBABILITY / CONFIRMED GUARD GAP, P0)
- **Previous behavior:** `save_before_exit()` waited a flat 5s after RCON acknowledgement without checking world-file or log evidence. `routines.rs` (`SaveWorld`, `WipeWorld`) and Discord `/backup` + backup button discarded `SaveWorld` errors. `stop_server`, `restart_server`, `stop_ase_server`, and `restart_ase_server` lacked a single per-server guard spanning `SaveWorld → DoExit → backup → Start`.
- **Ruled out:** `git diff v5.2.0..v5.2.3 -- src-tauri/src/services/config_generator.rs` only changed Forglar mod IDs (`945244/952876` → `935835/1009169`). `AltSaveDirectoryName` / `SavedArks` save-path logic was unchanged in `v5.2.0..v5.2.3`.
- **Fix:** Added `src-tauri/src/services/lifecycle_coordinator.rs` (`OperationGuard`, `SaveFlightGuard`, `SaveState`, `SaveEvidenceOutcome`, `observe_save_evidence()`, redacted structured `log_event()`). Wired through `maintenance.rs`, `commands/server.rs`, `ase/commands/server.rs`, `services/routines.rs`, and `services/discord/{commands,components}.rs`.
- **Remaining uncertainty:** Exact community rollback reproduction requires isolated Windows testing with live ASA/ASE dedicated server builds.

### ASM-524-007 — Guardian False Crash Detection & Cross-Engine Bug (CONFIRMED, P0/P1)
- **Confirmed bugs fixed:**
  - `process_manager.rs` and `ase/services/launcher.rs` previously fell back to `false` silently when `guardian.0.try_lock()` contended during shutdown.
  - `guardian.rs` did not block recovery during active `BackupLockGuard`, `backup::is_restoring`, or coordinator lifecycle ops (`Saving`/`Stopping`/`Restarting`/`Updating`/`Wiping`).
  - `guardian.rs` cross-engine loop-prevention bug wrote `enabled.insert(-server_id, false)` when tripping on `server_id` (ASA `#1` disabling ASE `#1`).
  - `guardian.rs` watchdog treated `sys.process(pid).is_none()` directly as exited and spawned unguarded ASE MOTD tasks every 10s.
- **Fix:** Addressed all four defects with `guardian_recovery_block_reason()`, `RecoveryFlightGuard` (for both recovery and MOTD), persistent `sysinfo::System` reuse, and `probe_pid_with_sysinfo()` query-error separation.

### ASM-524-008, 009, 010, 011, 012, 013, 014
- **ASM-524-008:** Reused persistent `sysinfo::System` inside monitor/watchdog loops; removed redundant `refresh_cpu_list` in `system_analyzer.rs`; returned `None` instead of fabricated `0.0` RAM/CPU in `guardian::get_server_health()` when query is unavailable.
- **ASM-524-009:** Eliminated sync `state.db.lock()` on main event loop (`CloseRequested`/`ExitRequested`) and released `state.db.lock()` before full process scans in `spawn_process_recovery_task`.
- **ASM-524-010:** Preserved `v5.2.0`/`v5.2.1` Discord semaphores and RCON timeouts; routed Discord backup `SaveWorld` through `save_server_world_coordinated()`.
- **ASM-524-011:** Restored SQLite `PRAGMA temp_store = DEFAULT` while keeping `cache_size = -2000`, `journal_mode = WAL`, `synchronous = NORMAL`, and `busy_timeout = 5000`.
- **ASM-524-012:** Removed `--js-flags=--max-old-space-size=128` from both `src-tauri/src/startup.rs` and `src-tauri/tauri.conf.json` (preserving identical `additionalBrowserArgs` across `splash` and `main`).
- **ASM-524-013:** Removed 180s `optimizeMemory()` interval in `AppLayout.tsx`, stopped `Dashboard.tsx` from re-fetching version checks on every `[servers]` update, synced persisted Eco Mode in `AdvancedPage.tsx`, and paused dashboard/BottomBar polling when hidden/minimized with immediate restore refresh.
- **ASM-524-014:** Unified per-server lifecycle exclusion via `OperationGuard` keyed by signed engine ID (`+id` ASA, `-id` ASE).
