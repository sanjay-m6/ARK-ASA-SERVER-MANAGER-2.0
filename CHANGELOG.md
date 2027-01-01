# Changelog

All notable changes to the ARK ASA Server Manager are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [5.2.7] — 2027-01-01 (Application Update Experience & SteamCMD Fix)

### Added
- Application update card inside the notification tray with live byte/percentage progress, signature verification status, and explicit download/install actions.
- Native Windows update notifications with progress and version-specific actions; system tray Application updates entry. The updater runs independently of the manager WebView, including Ultra-Low RAM tray mode.

### Fixed
- Centralized the updater into a single process-owned operation; manual and scheduled checks, dialogs, notification card and native actions share one version-bound state. Network failures are reported rather than confused with being up to date.
- Platform-neutral GitHub release fallback; automatic background checks no longer silently install; verified release packages require explicit installation.
- SteamCMD custom path resolution (#53) now preserves selected directories named SteamCMD, including nested and not-yet-created folders. Settings displays the active saved location only after persistence.

### Preserved
- Signed update verification, existing ASA/ASE server and backup data, and pre-shutdown backup stabilization from v5.2.6. Existing SteamCMD installations are not moved or deleted.

## [5.2.6] — 2027-01-01 (Hotfix — Live Backup Stabilization)

### Fixed
- **Pre-shutdown live backup collision (issue #52):** when the archive detects that a source save file changed during streaming, discard the incomplete archive, wait for three unchanged one-second intervals (maximum twelve seconds), and retry from scratch up to three total attempts.
- Check the live source path and open file metadata after streaming, including replacement/disappearance. A changing source never produces a completed archive.
- Keep verification, partial cleanup, prior backups, retention, ASA/ASE locking, and existing scheduled/maintenance ordering intact. Fatal errors are not retried; persistent mutation or a stabilization timeout still fails closed before the next maintenance step.
- No existing schedule, database, save, or backup migration is required.

### Regression coverage
- Deterministic disposable-file fixtures cover a transient change followed by verified recovery, persistent mutation, fatal source errors, bounded stabilization timeout, and reset of the quiet window.

## [5.2.5] — 2026-12-30 (Hotfix — Scheduler & Automated Backup Reliability)

### Critical Fixes
- **Removed Backend Offline Backup Rejections (`commands/backup.rs`, `services/scheduler.rs`)**:
  - Removed the `backup_type == "auto"` offline rejection (`"Server is offline. Automated backup skipped."`) from `create_backup()` and the `"Scheduled backup skipped because server is offline"` rejection from `dispatch_profile_task()`.
  - Explicit scheduled backups, maintenance routines, Advanced Loop backups, pre-update backups, pre-wipe backups, and standalone offline backups now work while servers are offline without starting the server or requiring RCON/`SaveWorld`, while preserving `backup_type = "auto"`.
  - Kept `process_backup_policies()` online-only strictly at the periodic policy layer (`log::debug!` skip, no failure notification, no DB schema change).
- **Fixed Maintenance Execution Ordering & Offline Preparation (`services/scheduler.rs`, `services/routines.rs`, `RoutinesPanel.tsx`, `Scheduler.tsx`, `ASEScheduler.tsx`, `en.json`)**:
  - Added `MaintenanceStep` and `build_maintenance_plan()` in `scheduled_maintenance()` so running servers execute `BroadcastWarning → SaveWorld → Backup → Stop → Update → Start → DinoWipe` (leaving the server online if backup fails before `Stop`), while already-offline servers skip warnings, `SaveWorld`, and redundant `Stop` (and backup-only tasks never stop or start the server).
  - Updated `RoutineStep::SaveWorld` with optional `skip_if_offline` (`#[serde(default, skip_serializing_if = "std::ops::Not::not")]`). Legacy `{"type":"saveWorld"}` steps remain strict and existing `Stop → Backup` routines keep working without reordering or recreation; generated maintenance templates emit `{ type: 'saveWorld', skipIfOffline: true }`, optional `backup`, `stop`, optional `updateServer`, `start`.
  - Reordered ASA `executionSteps`, ASE `chainSteps`, daily pipeline descriptions, and `en.json` labels to display `1. Server Backup → 2. Graceful Shutdown` while keeping stored option names (`advancedBackup`, `advancedShutdown`, `advancedUpdate`, `advancedRestart`) unchanged.
- **Hardened Restore Overlap & DB Registration Failure Safety (`commands/backup.rs`, `ase/commands/backup.rs`)**:
  - Added `safety::is_restoring()` checks before `BackupLockGuard` acquisition for both ASA and ASE.
  - Wrapped backup DB registration + retention so a database failure preserves the verified `.zip` archive on disk and returns an explicit partial-failure error naming the preserved path.
  - Added structured `[Backup]`, `[Scheduler]`, `[Maintenance]`, and `[Routine]` online/offline logs and offline-aware completion notification messages.

### Tests & Documentation
- Added Rust tests in `services/scheduler.rs` (`maintenance_plan_tests`, including all 64 state/flag combinations), `services/routines.rs` (`legacy_saveworld_and_skip_if_offline_flag_both_round_trip`), and `services/backup_service.rs` (`offline_auto_backup_extracts_intact_and_missing_source_preserves_prior_archive`), plus Vitest tests in `src/utils/__tests__/maintenanceOrdering.test.ts` (`20 files / 105 tests passed`).
- Added forensic & validation docs under `docs/hotfix/v5.2.5/`.

---

## [5.2.4] — 2026-12-29 (Hotfix — Stability, Process Isolation & Save Integrity)

### Critical Fixes
- **Removed Recursive Descendant Working-Set Trimming & 5s Eco Mode Eviction Loop (`commands/system.rs`, `lib.rs`, `AppLayout.tsx`)**:
  - Deleted `trim_process_tree_working_set()` and all `CreateToolhelp32Snapshot`, `OpenProcess`, `PROCESS_SET_QUOTA`, and `SetProcessWorkingSetSize` usages from the memory optimizer, structurally isolating `ArkAscendedServer.exe`, `ShooterGameServer.exe`, `SteamCMD.exe`, and all external processes from manager memory optimization.
  - Removed the 5-second recurring Eco Mode eviction loop (and its rapid-toggle duplicate-worker race), the unconditional 3-minute `AppLayout` `optimizeMemory()` interval, and all 4 `lib.rs` trim call sites (tray close, `ExitRequested`, and every minimized `WindowEvent::Resized` event).
  - Replaced `optimize_memory` with PID-less manager-only cache cleanup (`cleanup_app_resources_only()` + `asm-eco-cache-trim` event) and converted Eco Mode to idempotent, generation-tracked resource/animation management with persisted DB restore (`get_eco_mode_state`, `restore_runtime_ui_policies_from_db`, `"eco-mode-changed"`).
- **Per-Server Lifecycle Coordination & World-Save Evidence (`services/lifecycle_coordinator.rs`, `commands/server/maintenance.rs`, `commands/server.rs`, `ase/commands/server.rs`, `services/routines.rs`, `services/discord/{commands,components}.rs`)**:
  - Added signed-engine-keyed `OperationGuard`, `SaveFlightGuard` (deduplicating concurrent `SaveWorld` commands), and `observe_save_evidence()` (checking `SavedArks` delta + stabilization and `ShooterGame.log` completion lines without fabricating `SaveCompleted` from RCON acknowledgement alone).
  - Wrapped ASA/ASE stop, force-stop, and restart flows under one `OperationGuard` with atomic `set_phase()` transitions (`Restarting → BackingUp → Starting`) and re-verified `is_ark_pid(pid)` immediately prior to force termination.
  - Stopped `routines.rs` (`SaveWorld`, `WipeWorld`) and Discord `/backup` + backup button from silently ignoring `SaveWorld` errors.
- **Process Identity Validation & Guardian Reliability (`services/process_manager.rs`, `services/guardian.rs`, `ase/services/launcher.rs`)**:
  - Added `ProcessProbeStatus` (`Running`, `ConfirmedExited`, `QueryUnavailable`, `IdentityMismatch`) and `ServerProcess.start_time` tracking so transient query errors never trigger false exits/crashes and PID reuse is detected.
  - Fixed Guardian cross-engine loop-prevention bug where ASA `#1` could disable ASE `#1`; blocked Guardian recovery during active stop, update, backup, restore, or coordinator lifecycle operations; replaced silent `try_lock()` contention fallbacks; added overlap guards for ASE MOTD tasks; and reused persistent `sysinfo::System` instances inside monitor and watchdog loops.
- **Window/Tray Concurrency & Resource Tuning (`lib.rs`, `startup.rs`, `tauri.conf.json`, `db/mod.rs`, `Dashboard.tsx`, `ASEDashboard.tsx`, `BottomBar.tsx`, `AdvancedPage.tsx`, `system_analyzer.rs`)**:
  - Removed synchronous `state.db.lock()` calls from `CloseRequested` / `ExitRequested` via lock-free cached `RuntimeUiPolicy`; guarded Ultra-Low RAM Tray Mode on `tray_by_id("main-tray").is_some()` and added `MAIN_WINDOW_CREATING` race protection; released `state.db.lock()` before process scans in `spawn_process_recovery_task`.
  - Removed `--js-flags=--max-old-space-size=128` across `startup.rs` and `tauri.conf.json` (preserving exact `splash`/`main` parity) and restored SQLite `PRAGMA temp_store = DEFAULT` while keeping `cache_size = -2000`, `WAL`, `synchronous = NORMAL`, and `busy_timeout = 5000`.
  - Fixed `Dashboard.tsx` re-running version checks on every `[servers]` update, paused telemetry polling while hidden/minimized with immediate restore refresh, synced persisted Eco Mode state in `AdvancedPage.tsx`, and preserved lazy-loaded locales (`1,512.12 kB` main bundle) and compressed icons.

### Tests & Documentation
- Added Rust regression tests in `lifecycle_coordinator.rs`, `commands/system.rs`, `services/guardian.rs`, `maintenance/shutdown_tests.rs`, and `startup.rs` (`192 passed; 0 failed; 1 ignored`), plus Vitest regressions in `src/stores/__tests__/ecoModeAndLifecycle.test.ts` (`19 files / 103 tests passed`).
- Added forensic & validation docs under `docs/hotfix/v5.2.4/`.

---

## [5.2.3] — 2026-12-29

### Bug Fixes & Stability
- **Fresh Install SQLite `crossplay` Schema & Legacy Migration Fix (`db/schema.sql`, `db/mod.rs`)**:
  - Added missing `auto_update`, `update_on_start`, `crossplay`, `pve_mode`, and `use_store` columns to `CREATE TABLE IF NOT EXISTS servers` so creating a new server on a fresh database no longer fails with `"table servers has no column named crossplay"`.
  - Updated `run_status_migration()` to skip unnecessary table rebuilds when `'online'` is already allowed and dynamically copy all common columns on legacy databases; expanded `run_schema_repair()` to restore missing required columns safely.
- **Forglar Map Mod IDs, Duplicate `-mods=` & Crash Doctor Attribution Fix (`moddedMapRegistry.ts`, `config_generator.rs`, `process_manager.rs`, `db/mod.rs`, `commands/server.rs`)**:
  - Replaced invalid Forglar CurseForge IDs (`947113`, `945244`, `952876`) with the official **SnowyTrain_Studio** editions: **Forglar Free (`935835`)** and **Forglar Part I Premium (`1009169`)**.
  - Added `sanitize_rogue_mod_args()` in DB initialization and `resolve_and_merge_launch_mods_and_args()` in `process_manager.rs` so invalid IDs are stripped, explicit user `-MapModID=` overrides win over defaults, and DB mods + custom `-mods=` merge into at most one `-mods=` and one `-MapModID=` launch argument.
  - Updated Crash Doctor (`classify_unavailable_mod_issue()`) so Mongoland `960144` is only blamed when `960144`/`mongoland` actually appears in the logs, reporting the real failing mod ID for other `"unavailable mod"` errors.
- **Clean Shutdown Falsely Marked `'crashed'` Fix (`maintenance.rs`, `guardian.rs`, `process_manager.rs`, `ase/services/launcher.rs`)**:
  - Marked servers as stopping (`guardian.mark_as_stopping` + `process_manager.set_pending_stop_reason`) before `save_before_exit()`, cleared stop marks on error only while the process is still running, and unregistered servers from Guardian after confirmed exit.
  - Added `update_handoff_or_adopted_pid()` so PID handoff/adoption never clears an active stop mark; cross-checked `guardian.is_stopping` and DB `status == 'stopped'` in both Guardian auto-restart and the 3s monitor loop; updated ASE `launcher.rs` to target the single PID, respect `guardian.is_stopping(-server_id)`, and treat exit code `0` as `'stopped'`.
- **`Fix CMD` (Repair SteamCMD) & Install Retry Fix (`services/mod.rs`, `steamcmd.rs`, `commands/server.rs`, `tauri.ts`, `InstallServerDialog.tsx`, `ASEInstallWizard.tsx`, `ServerManager.tsx`)**:
  - Added non-ASCII fallback path handling for `custom_steamcmd_path` and targeted `repair_steamcmd` / `clear_steamcmd_cache` against `target_install_path`.
  - Upgraded `SteamCmdService::repair()` with a 5s lock timeout, download-to-memory-first safety, `clear_repair_metadata()` (preserving `steamapps/`), binary size verification, inline repair feedback, loading spinners, **Back to settings** recovery on Step 4 errors, and fixed **Try again** / **Dismiss** to clear `activeTask?.jobId`.
- **Cluster ID Collision & `-clusterid=` Launch Flag Fix (`commands/cluster.rs`, `commands/cluster_ops.rs`, `EditClusterDialog.tsx`, `ClusterManagerPage.tsx`)**:
  - Fixed `start_cluster_excluding` and `validate_cluster_configuration` to use the configured `cluster_id_string` (falling back to sanitized cluster name) instead of raw `name` for `-clusterid=`.
  - Generated collision-resistant unique default Cluster IDs (`<Name>_<8_hex>`) via `generate_unique_cluster_id()`, added **Generate Unique ID** buttons in Create/Edit Cluster dialogs, and added `is_weak_cluster_id()` warnings in Cluster Health Doctor to prevent unrelated servers matching globally over weak IDs.
- **Compiler Warning Cleanup (`server_installer/job.rs`)**:
  - Gated the test-only `cancel_install_job` helper with `#[cfg(test)]` to eliminate the `dead_code` warning in non-test builds.

### Performance & Memory Improvements
- **Aggressive RAM Reduction & Ultra-Low RAM Tray Mode (`i18n/index.ts`, `src/assets/asa-icon.png`, `src/assets/ase-icon.png`, `startup.rs`, `tauri.conf.json`, `db/mod.rs`, `system_analyzer.rs`, `commands/system.rs`, `lib.rs`)**:
  - Lazy-loaded all 13 non-English locale bundles on demand via `ensureLocaleLoaded()`, shrinking the main JS bundle from **`4,932.77 kB`** (`1,403.72 kB` gzip) to **`1,511.47 kB`** (`457.43 kB` gzip) (**−69.4%**).
  - Replaced `2.04 MB` `ASA.png` and `2.40 MB` `ASE.png` chrome imports with optimized `128×128` icons (`28.6 KB` / `32.4 KB`).
  - Applied low-memory WebView2 browser flags consistently across `splash` and `main` (`--renderer-process-limit=1`, `--disable-background-networking`, `--disable-gpu-shader-disk-cache`, `--disk-cache-size=10485760`, `--js-flags=--max-old-space-size=128`).
  - Bounded SQLite cache (`PRAGMA cache_size = -2000`, `PRAGMA temp_store = FILE`), replaced `System::new_all()`/`refresh_all()` with targeted CPU/memory refreshes, and added `trim_process_tree_working_set()` to trim both the Rust host and child `msedgewebview2.exe` working sets on minimize/Eco Mode.
  - Added **Ultra-Low RAM Tray Mode** so hiding to tray while Eco Mode is enabled keeps the backend running while releasing the `main` WebView until reopened from the tray.

---

## [5.2.2] — 2026-12-23

### Bug Fixes & Stability
- **Server Stop Regression Fix (`v5.2.0`/`v5.2.1` — `maintenance.rs`, `maintenance/endpoint.rs`, `rcon.rs`, `commands/rcon.rs`, `commands/server.rs`, `cluster.rs`, `cluster_ops.rs`, `file_watcher.rs`, `routines.rs`, `ase/commands/rcon.rs`, `ase/services/launcher.rs`, `ServerManager.tsx`, `ASEServerManager.tsx`, `ClusterManagerPage.tsx`, `PluginManager.tsx`, `DiscordControlPanel.tsx`, `TimedShutdownModal.tsx`)**:
  - Unified graceful shutdown across Server Manager, Cluster Stop, Rolling Restart, File Watcher Auto-Stop, Routines, Plugin Manager, Discord Control Panel, and Timed Shutdown onto one `SaveWorld` → `DoExit`/`Quit` → verified-PID exit flow (`stopManagedServer` on the frontend and `stop_server` on the backend).
  - Fixed `evaluate_process_scan()` so unreadable sibling processes (`exe() == None`) no longer abort verified server matches, and added a clear Administrator hint when `stored_pid` is unreadable.
  - Added IPv4 + IPv6 (`MIB_TCP6ROW_OWNER_PID`) endpoint matching, normalized `::ffff:a.b.c.d` and bracketed `[::1]`, fixed wildcard-vs-specific bind conflicts and `dedup_by` ordering, and scoped `ACTIVE_SERVER_UPDATES` by signed engine key so ASA `#1` and ASE `#1` never collide.
  - Added a 10s timeout on `ShutdownReservation::disconnect()`, handled both `DoExit` and `Quit` with cleanup on error, persisted `stopped` only after verified exit, tolerated transient `running()` probe errors during teardown, and enabled stopping servers stuck in `'unknown'` or stale `'restarting'` states.
  - Added safe verified-PID orphan fallback in `force_kill_verified_roots()` for explicit Force Stop confirmation flows without introducing silent destructive kills on failed `SaveWorld`/`DoExit`.
- **Mid-Process Installation Cancellation Fix (`server_installer.rs`, `server_installer/job.rs`, `steamcmd.rs`, `commands/server.rs`, `tauri.ts`, `installStore.ts`, `InstallServerDialog.tsx`, `FloatingInstallCenter.tsx`, `ASEInstallWizard.tsx`)**:
  - Fixed `invalid args 'jobId'` errors when cancelling active installations by passing `jobId` cleanly from both the Install dialog and Floating Install Center (including keyboard actions).
  - Added `CancelRequest { delete_files, clear_cache }`, job-lifetime registration covering preflight checks, `cancel_install_job_and_wait()` (up to 30s wait for exit and lock release), queue-cancellation formatting without holding locks, and protected cleanup (`cleanup_after_cancel()` refuses deletion outside `InstallMode::Fresh` or when saves/mods/plugins exist).
  - Suppressed duplicate failure toasts on `stage: 'cancelled'`, added click-outside/`Escape` closing on cancellation options, and added matching **Cancel installation** options to `ASEInstallWizard`.
- **Windows Notification Tray Logo & Sender Identity Fix (`Cargo.toml`, `notifications.rs`, `lib.rs`)**:
  - Registered the app's explicit AUMID (`SetCurrentProcessExplicitAppUserModelID`) early in `.setup(...)` on Windows and ensured `HKCU\Software\Classes\AppUserModelId\com.ark.asaservermanager` writes `DisplayName`, `IconBackgroundColor = 0`, and `IconUri` pointing to an idempotently extracted `app-icon.png`.
  - Dispatched native Windows toasts via `tauri-winrt-notification` (`IconCrop::Square`, `Sound::Default`) so notifications show **ARK Server Manager** and the app logo instead of **Windows PowerShell** in dev/portable/release builds (with plugin fallback on WinRT error).
- **Duplicate "Server Online" Notification Fix (`process_manager.rs`)**:
  - Removed the duplicate `NotificationService::dispatch` call from the log-file watcher (`"Server is online and accepting connections."`) so the 3-second monitor loop is the single authoritative emitter (`"Server is online and ready for players."`).
  - Updated the monitor loop's status update and name lookup to query `ase_servers` with `id.abs()` for negative ASE IDs so ASE servers persist status to the right table and display their real profile name instead of `"Server #1"`.

### New Features
- **Backup & Shutdown + Inline Warning Banners (`ServerStopMenu.tsx`, `ServerTimedShutdownBanner.tsx`, `timedShutdownStore.ts`, `serverStore.ts`, `aseServerStore.ts`, `en.json`)**:
  - Added **Backup & Shutdown** to the Stop menu (`ASA` & `ASE`) with an inline warning banner; gracefully stops the server first and creates a backup only after confirmed exit (never backing up over a live/hung server; preserves a dismissible warning banner if the post-stop backup fails).
  - Added live **Stopping** (amber) and **Backing up** (sky + pulsing progress bar + warning message) inline banners inside server cards with ticking `0m Xs` elapsed timers.
- **First-Class `backing_up` Status Badge & Chrome Sync (`serverStore.ts`, `aseServerStore.ts`, `serverStatus.ts`, `StatusBadge.tsx`, `ServerManager.tsx`, `ASEServerManager.tsx`, `Dashboard.tsx`, `ASEDashboard.tsx`, `ClusterManagerPage.tsx`, `Backups.tsx`, `ASEBackups.tsx`)**:
  - Added `'backing_up'` as a first-class operation state with atomic `setServerOperationState()` transitions (`'stopping' → 'backing_up'` with zero lock gap), status-overwrite protection against delayed polls/events, sky hairline `• Backing up... (0m Xs)` pill matching `• Starting... (0m 0s)`, and automatic aggregate sync across TopBar, Sidebar, BottomBar, and TitleBar.
  - Wrapped manual backups in Cluster Manager and ASA/ASE Backups pages so they show the live `backing_up` indicator and revert cleanly to `online`/`stopped` afterward.

### Tests
- Added Rust unit tests covering engine-scoped update guards, unreadable sibling process scans, IPv4/IPv6 endpoint matching, transient exit-probe errors, cancel-and-wait/protected-save cleanup, toast icon extraction and registry parsing, plus Vitest suites covering `backupAndStop`, `backing_up` status precedence/styling, and `cancelInstallation` `jobId` propagation (`cargo test --lib`: 165 passed, 1 ignored; `vitest`: 18 files / 99 tests passed).

---

## [5.2.1] — 2026-12-22

### Bug Fixes & Hotfixes
- **Discord Bot Freezes & Responsiveness (`bridge_core.rs`, `discord_bridge.rs`, `ase_discord_bridge.rs`, `commands/discord.rs`, `ase/commands/discord.rs`, `commands/discord_panel.rs`, `commands/system.rs`, `cross_chat.rs`, `components.rs`, `setup.rs`)**:
  - Added bounded DB blocking concurrency (`MAX_DB_BLOCKING_CONCURRENCY = 8`, acquire/exec timeouts) and moved remaining synchronous `state.db.lock()` / `state.sys.lock()` calls onto blocking workers.
  - Added `dispatch_sem` (`MAX_DISPATCH_CONCURRENCY = 32`) with 3s busy ephemeral replies, classified dashboard refresh/select as reads, and offloaded inline prefix `!broadcast` / `!say` / `!kick` via `command_executor.run_mutating`.
  - Fixed `ase_discord_bridge::is_duplicate_gateway()` so distinct ASA and ASE bot tokens can run together; rejected invalid/`<= 0` modal server IDs; added bounded HTTP timeouts and cross-chat failure backoff + stopping-server skips.
- **`CLUSTER COMMAND CENTER` Dashboard Refresh Fix (`discord_bridge.rs`, `ase_discord_bridge.rs`, `setup.rs`, `DiscordHub.tsx`, `DiscordBot.tsx`)**:
  - Fixed NULL message ID parsing in `load_config_from_db()`, isolated `server_list` vs `player_list` refresh errors, stopped swallowing HTTP `429` as `Ok(())`, capped select options at 25 / 100 chars, preserved live DB message IDs on stale saves (reset on channel change), and emitted `discord-dashboard-message-updated` to sync UI state.
- **Server Stop / RCON Auth Timeout & Socket Collision Fix (`ark_rcon.rs`, `rcon.rs`, `maintenance.rs`)**:
  - Added per-server `connect_locks` (`Weak<Mutex<()>>`) and removed `try_lock()` fall-through in `connect()` to stop colliding TCP sockets; raised `AUTH_TIMEOUT` (5s → 8s), `RCON_CONNECT_TIMEOUT` (5s → 12s), and `SaveWorld` timeout (20s → 28s); added `WRITE_TIMEOUT` (5s) and `CLOSE_TIMEOUT` (2s); heartbeat and cross-chat now skip stopping servers.
- **Startup Crash & 20s Splash Stall Fix (`tauri.conf.json`, `startup.rs`, `lib.rs`, `App.tsx`)**:
  - Fixed WebView2 `HRESULT(0x8007139F)` caused by mismatched `additionalBrowserArgs` between `splash` and `main` via shared `resolve_primary_browser_args()` (including `--disable-gpu`); skipped lock cleanup while `splash` holds the primary profile; guarded `splash` behind `is_webview2_runtime_available()`; restored maximized state with `SW_MAXIMIZE`.
  - Fixed React `StrictMode` + hidden-window `rAF` throttling in `App.tsx` so `report_main_ready` fires reliably with a 150ms fallback timer instead of waiting for the 20s watchdog.
- **UI Overlap & Support Button Fixes (`RoutinesPanel.tsx`, `ASEScheduler.tsx`, `BottomBar.tsx`, `DonationAlert.tsx`)**:
  - Portaled `RoutinesPanel`'s `Modal` (`z-[200]`) and `ASEScheduler`'s unsaved-changes bar (`z-[150]`, `bottom-12`) to `document.body` so they are no longer clipped beneath `TopBar`, `Sidebar`, `BottomBar`, or `TitleBar` by `AppLayout`'s `z-10` content wrapper.
  - Replaced the `open-support-dialog` cross-component event with direct `useState` + exported `SupportModal` using `@tauri-apps/plugin-opener`'s `openUrl`.

### New Features
- **WPS-Style Native Startup Splash Screen (`startup.rs`, `splash.html`, `src/splash/*`, `capabilities/splash.json`, `src/assets/splash-logo.png`)**:
  - Added a compact borderless `520×300` rounded dark-navy splash window using the official logo, dynamic package version, real thread-safe backend initialization stages, semantic `<progress>` bar, reduced-motion support, saved window geometry restore, inline `Retry` / `View Logs` / `Exit` error state, and non-blocking post-reveal background services.
- **Safe Verified-PID Force Stop (`maintenance.rs`, `commands/server.rs`, `ase/commands/server.rs`, `ServerManager.tsx`, `ASEServerManager.tsx`)**:
  - Added `force_stop_server` and `force_stop_ase_server` (refused during active updates or backup restores) and wired them to ASA `Force Stop` and ASE `Immediate Stop` confirmation dialogs, auto-opening the prompt if graceful stop fails on RCON/`SaveWorld`/`DoExit`/auth timeout errors.
- **Bottom Bar Support Shortcut (`BottomBar.tsx`, `DonationAlert.tsx`)**:
  - Added a **Support** button in the bottom status bar opening the **Support the Development** modal (`Ko-fi`, `PayPal`, `GitHub`) from any ASA or ASE page.

### UI & UX Polish
- **Scheduler `/unslop` Redesign (`Scheduler.tsx`, `ASEScheduler.tsx`, `RoutinesPanel.tsx`)**:
  - Unified ASA `Scheduler`, ASE `ASEScheduler`, and shared `RoutinesPanel` onto canonical Graphite tokens with engine accents (Sky for ASA, Amber for ASE), shared `PageHeader`, Lucide `strokeWidth={1.5}` icons (zero emojis), tabular mono figures, sequential execution rails, nested radii, explicit `transition-colors`/`transition-transform` motion, and honest Watchdog status labels (`Monitoring` / `Standby`).

### Tests
- Added 14 unit/regression tests covering bounded DB semaphore, message ID preservation, independent dashboard target health, RCON timeouts and concurrent connect serialization, force-stop safety guard, ASE duplicate gateway check, modal ID validation, NULL message ID config parsing, 25-option cap, splash progress/error/geometry invariants, and `splash`/`main` browser-arg parity.

---

## [5.2.0] — 2026-12-21

### Bug Fixes & Stability
- **Discord Bot Deadlock & Freeze Fix (D1–D10 — `bridge_core.rs`, `discord_bridge.rs`, `ase_discord_bridge.rs`, `discord/*`, `commands/discord.rs`, `ase/commands/discord.rs`, `commands/discord_panel.rs`, `rcon.rs`)**:
  - Eliminated all four confirmed non-reentrant Tokio `Mutex` self-deadlocks in ASA and ASE `send_to_discord()` and `should_relay_from_discord()` by capturing immutable config snapshots before echo detection, DB writes, or HTTP requests.
  - Released Discord configuration locks before HTTP/RCON/DB work across `test_connection()`, `check_permission()`, `/setup`, slash commands, components, and modals; extracted generation-tagged `ShardManager` before awaiting `shutdown_all()` with a 15s timeout.
  - Added shared `bridge_core.rs` with explicit gateway lifecycle state machine (`Stopped` → `Starting` → `Connecting` → `Connected`/`Reconnecting` → `Stopping`/`Failed`), monotonic generations, `watch` cancellation, fatal 401/intent error handling, bounded exponential backoff with jitter, and `Retry-After` clamping.
  - Offloaded Discord-path SQLite queries to `spawn_blocking` via `run_db_blocking`, replaced inline async `sysinfo` refreshes with a cached `SystemMetricsCache` (15s TTL), coalesced overlapping dashboard refreshes (30s timeout), and added a bounded `CommandExecutor` with per-server serialization and interaction deduplication.
  - Fixed substring-based echo filtering (now bounded per-cluster normalized hash + Discord message ID tracking with rollback on HTTP failure), fixed `configure()` falsely marking the bridge running, replaced racy `stop(); sleep(); start();` saves with `restart()`, added 5s/15s HTTP timeouts across webhooks/notifications/invites, fixed ASE slash-command negative RCON server IDs, added atomic pending-action claims, and added rate-limiter map pruning.
  - Added bounded RCON connect (5s) and command (10s) timeouts, released `rcon.sessions` before closing old sockets, and added non-blocking `BridgeHealthSnapshot` diagnostics plus recoverable frontend error banners and polling/mount guards in `DiscordHub`, `DiscordControlPanel`, `DiscordBridgeSettings`, and `ASEDiscordBridgeSettings`.
- **8 MB Windows Stack & Repair Pass (B1–B6, U1–U6, S1–S7, I1–I3, X1–X2)**:
  - Increased Windows stack size via `src-tauri/build.rs`, hardened backup safety and restore validation (`backup/safety.rs`, `backup_service/restore.rs`), server maintenance guards (`server/maintenance.rs`), installer job cancellation and resume protection (`server_installer/job.rs`, `server_installer/protection.rs`), SteamCMD serialization, scheduler `SaveWorld` error gating, and log tailing rotation/partial-UTF-8 handling (`log_watcher/tail.rs`).

### New Features
- **Cluster Topology Rework (`ClusterManager/*`, `commands/cluster_ops.rs`)**:
  - Added interactive cluster topology canvas with layout engine, connection layer, inspector, activity & health panels, `ClusterSyncWizard`, `ClusterBackupDialog`, `RollingRestartDialog`, and `SelectiveRestoreModal`.
- **Virtualized Logs Console (`VirtualLogRows.tsx`, `useConsoleLogs.ts`, `logBuffer.ts`)**:
  - Added bounded ring-buffered virtualized log streaming for ASA & ASE consoles.

### UI & UX Polish
- **Crash Doctor & Map Recovery (`/unslop` — `CrashDoctorModal.tsx`, `en.json`)**:
  - Redesigned the modal using canonical Graphite tokens, truthful severity accent rail, `font-mono tabular-nums` diagnostic cards, Lucide `strokeWidth={1.5}` icons, `framer-motion` transitions, Escape/backdrop handling, and clean sentence-case copy.
- **Logs Console Polish (`LogsConsole.tsx`)**:
  - Refined spacing, filter badges, focus rings, and accessibility; stopped inventing timestamps for continuation lines and tightened CFCore log-level matching.

### Tests
- Added 15 regression tests in `bridge_core.rs` covering D1–D10 (single-thread and multi-thread Tokio), HTTP error classification/redaction, `CommandExecutor` isolation/serialization, and gateway backoff/fatal-error rules (`cargo test --lib`: 133 passed; `vitest`: 17 files / 90 tests passed).

---

## [5.1.1] — 2026-12-19

### Bug Fixes & Stability
- **ASM-001 — Fixed `v5.1.0` App Freeze / Deadlock (`process_manager.rs`, `guardian.rs`, `lib.rs`, `discord_bridge.rs`, `ase_discord_bridge.rs`, `notificationStore.ts`)**:
  - Dropped the non-reentrant `state.db.lock()` mutex before calling `get_server_name()`, `NotificationService::dispatch()`, and `SchedulerService::run_online_tasks` when a server transitions to `online`, eliminating the guaranteed self-deadlock that froze DB-backed commands until restart.
  - Derived `Clone` on `GuardianService` and dropped `self_service.lock().await` before calling `trigger_auto_restart_if_enabled` to avoid AB/BA lock-order inversion.
  - Replaced blocking `std::thread::sleep(2s)` inside async `shutdown_server` with `tokio::time::sleep`, deduplicated Windows AUMID registration into `spawn_blocking`, added `connect_timeout(5s)`/`timeout(15s)` and `gateway_generation` guards for Discord bridges, and added `initPromise` deduplication, `teardownNotificationListeners()`, retry-on-failure, and stale-response sequence guards in `notificationStore.ts`.
- **ASM-002 — Fixed Unresponsive Start / Stop / Restart Controls (`serverStore.ts`, `aseServerStore.ts`, `ServerManager.tsx`, `ASEServerManager.tsx`, `ase.types.ts`)**:
  - Added independent per-server `operationStates`, monotonic `refreshSeq` guards, overlap-guarded 10-minute version polling, and shallow equality checks so one busy server never locks unrelated servers.
  - Wired per-server operation guards, immediate UI feedback, retry/reconciliation flows, and added `'restarting'` to `AseServerStatus`.
- **ASM-003 — Fixed RCON `DoExit` & Graceful Shutdown Verification (`ark_rcon.rs`, `rcon.rs`, `commands/server.rs`, `process_manager.rs`, `ase/services/launcher.rs`)**:
  - Added `ShutdownCommandResult` and `send_shutdown_command` (bounded 6s timeout, post-write EOF treated as success, no reconnect loop, session cleanup), routed `doexit`/`quit` through it, returned `ShutdownOutcome` from `graceful_stop`, enforced an 8s timeout on `DoExit` in `process_manager.rs`, and verified actual PID exit before persisting `'stopped'`.
  - Replaced raw `taskkill` in `restart_server` with `kill_ark_pid_if_verified` and aligned ASE shutdown PID verification.
- **ASM-004 — Accurate Server Visibility & Readiness Diagnostics (`commands/server.rs`, `ServerStatusBar.tsx`)**:
  - Extended `ServerVisibilityReport` with `processRunning`, `startupConfirmed`, `rconReachable`, `localQueryOk`, `publicQueryOk`, `externalListingStatus`, and `readinessStage`, ensuring open TCP RCON ports are not reported as confirmed public A2S / join-list visibility.
- **ASM-005 — Configuration Overwrite Protection & Atomic INI Writes (`ini_parser.rs`, `commands/config.rs`)**:
  - Added unique temp-file atomic writes with `sync_all()` and Windows-safe backup/rename, plus `CONFIG_SAVE_GENERATION`, `PendingConfigSource` (`UserSave` vs `ShutdownGuard`), and `.meta.json` sidecar guards so shutdown snapshots never overwrite newer manual edits or externally modified files.
- **ASM-006 — Fixed Server Manager Header Layout, Chrome Status Sync & Config Editor Sidebar (`PageHeader.tsx`, `ServerOrganizationBar.tsx`, `serverStatus.ts`, `Sidebar.tsx`, `TopBar.tsx`, `BottomBar.tsx`, `TitleBar.tsx`, `StatusBadge.tsx`, `AppLayout.tsx`, `ConfigEditor.tsx`, `ASEConfigEditor.tsx`)**:
  - Fixed the `flex-col` + `basis-[420px]` vertical-height regression causing oversized headers and overlapping toolbars on narrow/portrait windows (e.g., `1013×1408` French) and truncated long category names with tooltips.
  - Added `src/utils/serverStatus.ts` so `Sidebar`, `TopBar`, `BottomBar`, `TitleBar`, and `StatusBadge` no longer show initializing `'running'` servers as green **Online** (only confirmed `'online'` shows green; `'running'` shows **Starting**, and `StatusBadge` styles `'running'`/`'repairing'` as amber).
  - Synced `activeServer` inside `useAseServerStore.refreshServers()`.
  - Made the ASA and ASE Config Editor sidebars static with pinned search bars and independent internal scrolling via route-scoped full-height layout constraints (`isFullHeightRoute` in `AppLayout.tsx`).
- **Compiler Warning Cleanup (`commands/config.rs`, `commands/server.rs`)**:
  - Removed unused `apply_pending_config_saves` wrapper and redundant `None` initializers so `cargo check` passes with 0 warnings.

### Localization & Regression Tests
- **Localization (14 locales)**: Fixed French `updateOutdated` (`"Mettre à jour les obsolètes"`), added missing status/visibility/operation keys in `en.json` and `fr.json`, and backfilled missing keys across `de`, `es`, `it`, `ja`, `km`, `ko`, `pt-BR`, `ru`, `ta`, `tr`, `zh-CN`, and `zh-TW`.
- **Tests**: Added regression unit tests for `serverStatus.ts`, `serverStore.ts`, `PageHeader.tsx`, `notificationStore.ts`, mock RCON EOF shutdown, atomic INI writes, config revision guards, and visibility diagnostics.

---

## [5.1.0] — 2026-12-17

### New Features
- **Global Notification Center & Scheduled Reminders (`notifications.rs`, `notificationStore.ts`, `NotificationSettings.tsx`, `TopBar.tsx`)**:
  - Added native OS desktop notifications (`tauri-plugin-notification` `2.3.3`) with system tray support even when minimized to tray, notification category filters (crashes, lifecycle, backups, updates, reminders), configurable quiet hours, and persistent SQLite notification & reminder history (`app_notifications`, `app_reminders`).
  - Added recurring and one-time reminder scheduling plus daily server summary notifications integrated across Guardian alerts, Scheduler tasks, Backups, Routines, Process Manager, and app update notifications (`UpdateChecker.tsx`).

### UI & UX Improvements
- **Discord Hub, Control Panel & Cluster Bridge UI Rework (`DiscordHub.tsx`, `DiscordControlPanel.tsx`, `ASEDiscordBridgeSettings.tsx`)**:
  - Unified all Discord management surfaces to the Graphite Design System using `PageHeader`, `FilterTabs`, `StatTile`, `StatusBadge`, and engine-keyed ASA Sky / ASE Amber tokens with balanced card spacing and full dark/light theme parity.
- **ASE & ASA Server Organization Overhaul (`ASEServerOrganization.tsx`, `ServerOrganization.tsx`, `ServerOrganizationModal.tsx`)**:
  - Reworked folder/layout organization views and modals for clean responsiveness and consistent Graphite visual hierarchy.
- **Server Manager Header & Action Dropdown Layering (`ServerManager.tsx`, `ActionDropdown.tsx`, `PageHeader.tsx`)**:
  - Fixed header action bar layout and rendered card Settings dropdowns in a high-z-index portal so action menus never clip behind the sticky bulk actions bar.
- **Localization (`en.json`, `fr.json`)**:
  - Expanded English and French translations for the notification center, reminders manager, Discord Hub, Server Manager, and server organization views.

### Bug Fixes & Cleanup
- **Fixed Immediate Open-and-Close on Administrator Relaunch (`main.rs`, `lib.rs`, `single_instance.rs`)**:
  - Fixed elevated single-instance handoff so non-ready/windowless launches are replaced cleanly when running as Administrator.
- **Fixed Discord Bridge Config, ASE Schema & `Stop Bot` Deadlock (`commands/discord.rs`, `ase/commands/discord.rs`, `discord_bridge.rs`, `ase_discord_bridge.rs`, `db/mod.rs`, `schema.sql`, `discordBridge.ts`)**:
  - Fixed `Stop Bot` appearing active on unconfigured startup (and rejecting clicks with `"Bot Token is required to start Discord Bridge"`) by gating auto-start on valid tokens, exiting idle gateway/update loops cleanly, allowing stop without a token, and updating UI active state only after save/start succeed.
  - Added `admin_role_ids`, `moderator_role_ids`, and `status_update_interval` migrations to `ase_discord_bridge_config`, replaced mis-targeted `ALTER TABLE` statements, and routed `test_ase_discord_bridge_connection` to `state.ase_discord_bridge`.
- **Dependency Alignment & Rust Warning Cleanup (`Cargo.toml`, `package.json`)**:
  - Pinned `@tauri-apps/plugin-notification` (`2.3.3`) to match `tauri-plugin-notification` (`2.3.3`) and removed unused Rust crates (`embed-resource`, `ini`, `scraper`, `cron`, `rar`, `unrar`).

---

## [5.0.0] — 2026-12-15

### Major UI Rework & Smoothness Overhaul
- **Unified Graphite Design System & Engine-Keyed Accents (`globals.css`, `gameTheme.ts`)**:
  - Replaced heavy multi-hue gradients, glowing blobs, glassmorphism blurs, neon shadows, emojis, and bouncy scale/pulse animations with crisp Graphite neutrals (`--bg-deep`, `--bg-primary`, `--surface`, `--surface-hover`, `--surface-active`), hairline borders, and engine-keyed accents (ASA Sky `#0ea5e9` / `#0284c7`, ASE Amber `#f59e0b` / `#d97706`).
  - Standardized reusable primitives (`PageHeader`, `FilterTabs`, `StatTile`, `StatusBadge`, `BottomBar`) with full Dark & Arctic Light theme parity, `tabular-nums` alignment, and unified `cubic-bezier(0.22, 1, 0.36, 1)` transitions for smooth navigation across all workspaces.
- **ASA & ASE Config Editors Rework**:
  - Overhauled `ConfigEditor.tsx`, `ASEConfigEditor.tsx`, `ASEEnvironmentManager.tsx`, `ServerPresetModal.tsx`, and all ASA/ASE config editors (`ArrayEditor`, `CraftingCostEditor`, `DinoSpawnEditor`, `EngramOverridesEditor`, `EngramPointsPerLevelEditor`, `ItemStackEditor`, `LootCrateEditor`, `PlatformSelector`, `PresetSelector`, `StatMultiplierEditor`, `ASEDinoSpawnControl`, `AseLevelGenerator`, `AseStatMultiplierEditor`, `ConfigBackupManager`, `IniVisualEditor`, `RawIniEditor`).
- **ASA & ASE Mod Managers Rework**:
  - Rebuilt `ModManager.tsx`, `ASEModManager.tsx`, `AdvancedModInput.tsx`, `ModOrganizationBar.tsx`, `ModWatchdogDashboard.tsx`, `PushModUpdatesModal.tsx`, and `CurseForgeKeyModal.tsx` with clean mod cards, theme-safe photo scrims (`.keep-white`), consistent light/dark modals, lightbox navigation, and smooth drag-and-drop load order drawers.
- **Server Manager & Telemetry Bottom Bar**:
  - Redesigned `ServerManager.tsx` and `ServerOrganizationBar.tsx`, plus Dashboard, Backups, Clusters, RCON Console, Hardware, Logs, Scheduler, Discord Hub, Settings, and Copilot views.
  - Added persistent `BottomBar.tsx` with live CPU, RAM, disk telemetry, manual memory trim, UAC elevation status indicator, and quick workspace links.

### New Management Features
- **Cloud Backup Engine (`CloudBackupPanel.tsx`, `cloud_backup.rs`)**: Multi-provider cloud backup configuration, connection testing, upload, browsing, and restore powered by OpenDAL (`S3`, `Google Drive`, `Dropbox`, `Backblaze B2`, and `FTP`).
- **Save Inspector (`SaveInspectorPanel.tsx`, `save_inspector.rs`)**: Inspect `.arkprofile` player saves, Steam IDs, character names, tribe names, file sizes, and timestamps directly inside server save directories and backups.
- **Rates Boost Profiles (`boost.rs`)**: Manage and toggle ASA & ASE multiplier profiles (`XP`, `Taming`, `Harvest`, `Mating`, `Hatch`, `Mature`) stored per server in SQLite.
- **Remote Web Panel (`WebPanelSettings.tsx`, `web_panel.rs`)**: Lightweight local/LAN web companion server with API token authentication, start/stop controls, and mobile/browser server monitoring.
- **Single-Instance Window Lock & Windows Elevation (`single_instance.rs`, `app.manifest`, `platform/mod.rs`)**: TCP IPC single-instance guard focuses the active window instead of spawning duplicate instances, paired with `requireAdministrator` Windows manifest alignment.

### Bug Fixes & Removals
- **Fixed Light-Theme Toast Readability, Header Overlap & Duplicate Notifications**:
  - Updated `Toaster` and `ToastBar` in `src/main.tsx` to use theme CSS variables instead of hardcoded dark slate backgrounds, fixing invisible dark-on-dark toast text in `arctic-light` mode.
  - Repositioned toasts (`top: 116, right: 24`) to clear `TitleBar` + `TopBar` controls and added StrictMode cleanup + toast ID deduplication in `src/App.tsx` so standard-user elevation notices never stack twice.
- **Fixed React Hook & ESLint Issues**: Resolved `set-state-in-effect`, `exhaustive-deps`, `prefer-const`, and `no-explicit-any` errors across `ServerPresetModal.tsx`, `ASEConfigEditor` subcomponents, `main.tsx`, and `App.tsx`.
- **Removed UPnP Port Forwarding**: Removed legacy UPnP router discovery/forwarding (`UPnPPanel`, `ASEUPnPPanel`, frontend routes, sidebar entries, AI copilot context, Rust `upnp` commands, and `igd-next` Cargo dependency) in favor of reliable manual router port forwarding and built-in Windows Firewall rule management.

---

## [4.6.37] — 2026-12-06

### Fixed & Added
- **🔧 Fix Server Updates Stalling at 2% (`Stopping server process to release binaries...`)**:
  - Fixed a permanent reentrant `state.db` `SRWLOCK` deadlock in `stop_server_with_reason` -> `kill_processes_on_ports_for_server_with_pids` when updating a stopped or untracked server, and eliminated `processes <-> state.db` ABBA lock-order inversions across `monitor_processes`, `is_running`, and `move_server`.
  - Wrapped Windows OS subprocess checks (`tasklist`, `netstat`, `taskkill`) with bounded 8s piped timeouts (`run_command_output_with_timeout`), added a 30s `tokio::time::timeout` around the pre-update `spawn_blocking` stop with explicit binary lock release wait and `4.0%` transition status (`"Server process stopped. Preparing update..."`).
- **⚙️ Fix `MaxDifficulty=True` Lowercase Drift & Visual Validation**:
  - Preserved ARK's PascalCase boolean literals (`True` / `False`) on server start in `ConfigGenerator::generate_config_for_type` via `IniParser::normalize_known_bool_entries`, safely normalizing drifted lowercase `true` / `false` values in `[ServerSettings]` and `[/Script/ShooterGame.ShooterGameMode]` while leaving free-text keys, passwords, and structs untouched.
  - Fixed `?bDisableAntiSpeedHack=True` launch argument casing in ASE launcher (`ase/services/launcher.rs`), exposed **Max Difficulty** toggles in both ASA (`configMappings.ts`) and ASE (`IniVisualEditor.tsx`), and added `MaxDifficulty` vs. `OverrideOfficialDifficulty` conflict warnings in `ConfigEditor.tsx` and `ase/ini_validator.rs`.
- **🖥️ Same-PC Host + Play Readiness, Steam Client Folder Protection & Loopback Connect Guide**:
  - Added live RAM and target drive readiness checks (`get_install_system_specs`, `system_analyzer.rs`, `run_diagnostics`) showing `16 GB` minimum vs. `32 GB+` Same-PC Host + Play advisories and `65 GB+` free disk checks inside `InstallServerDialog` Step 4 and System Diagnostics.
  - Added `detect_steam_client_install` guard in `preview_import_settings`, `import_server`, `import_ase_server`, and `ImportServerDialog` to prevent selecting a Steam game client folder (`AppID 2399830` / `346110`) as a dedicated server target while directing users to **Deploy New Server** (`AppID 2430930` / `376030`) and **Import Save** for Singleplayer / Non-Dedicated world migration.
  - Added one-click `open 127.0.0.1:<gamePort>` copy controls and NAT-loopback/firewall guidance in `ServerOverviewModal` and `PortForwardingGuide`.
- **🖼️ Fix Solid Gray Window on Launch (Linux WebKitGTK & Windows WebView2)**:
  - Set `WEBKIT_DISABLE_DMABUF_RENDERER=1` by default when unset on Linux in `main.rs` (plus `WEBKIT_DISABLE_COMPOSITING_MODE=1` and `LIBGL_ALWAYS_SOFTWARE=1` under `--safe-mode` / `--disable-gpu`), removed `--renderer-process-limit=1` from `tauri.conf.json` to prevent Windows WebView2 renderer crashes, added native `#0a0d14` window `backgroundColor`, an initial dark boot shell in `index.html`, synchronous startup error fallback UI in `main.tsx`, and troubleshooting docs in `LINUX_SETUP.md`.

---

## [4.6.36] — 2026-12-04

### Added & Fixed
- **🗺️ Official ASA Map Catalog, Genuine Steam Artwork & Automatic DLC Discovery**:
  - Replaced generated placeholder artwork with bundled genuine Steam Store artwork (`.jpg`) for all 12 released official maps (`TheIsland_WP`, `ScorchedEarth_WP`, `TheCenter_WP`, `Aberration_WP`, `Extinction_WP`, `Astraeos_WP`, `Ragnarok_WP`, `Valguero_WP`, `LostColony_WP`, `Genesis_WP`, `Dragontopia_WP`, and `ClubARK_WP` / `BobsMissions_WP`).
  - Reclassified **Dragontopia** (`Dragontopia_WP`), **Astraeos** (`Astraeos_WP`), and **Lost Colony** (`LostColony_WP`) into Official DLC Expansions, removed duplicate `asa_dragontopia` from mod presets, and added `BobsMissions_WP` alias support.
  - Added automatic Steam Store official DLC discovery (`official_maps.rs`), SQLite `official_maps` persistence, local `official_maps_cache` image caching, startup background sync (`official-maps-updated`), local `*_WP.umap` detection, Rust `DYNAMIC_OFFICIAL_MAPS` registry lookup, `useOfficialMapStore`, and **Sync Official Maps** UI controls across Config Editor, Install Server Dialog, Visual Cluster Builder, and Mod Map Hub.
- **📁 Server Folder Rename & Storage Relocation Hardening (`move_server` / `MoveServerDialog` / Install Wizards)**:
  - Hardened backend `move_server` (ASA & ASE) with leaf folder validation, Windows reserved filename checks, active PID and install/update guards, OS file/log watcher stop & restart, two-step NTFS case-only rename without data loss, same-volume atomic rename retries (avoiding slow cross-drive copy fallbacks), cross-drive disk space checks/symlink/empty-dir/rollback handling, DB path uniqueness checks, and `is_ase` progress filtering.
  - Improved `MoveServerDialog` so `Browse Folder...` preserves custom folder names, added independent Base Directory and Folder Name fields with live validation and instant vs. cross-drive feedback, added independent **Server Folder Name** fields in ASA `InstallServerDialog` and ASE `ASEInstallWizard`, prevented card-collapse click bubbling, added Dashboard folder rename access, added ASE move progress UI, and updated English (`en.json`) and German (`de.json`) translations.
- **🔧 Fix SteamCMD Auto-Updater Hangs, Stall Watchdogs & Process Manager**:
  - Fixed ASA auto-updater hanging at *"Starting SteamCMD wrapper process..."* by scoping process cleanup to managed SteamCMD paths and tracked PIDs, preserving `AppData/steamcmd` unless disk space is critically low, bootstrapping SteamCMD cleanly (`+quit` with null stdin), adding `StreamChunkSplitter` progress parsing, adding overall and 360s disk/log stall watchdogs, terminating timed-out Windows process trees, offloading pre-update backups off the async runtime, and fixing `process_manager.rs` mutex-drop shutdown synchronization.
  - Fixed ASE scheduled update AppID (`376030`) and added `perform_ase_server_update`, along with `isUpdateInProgressError` and `formatInstallStage` UI error/stage formatting.

---

## [4.6.35] — 2026-11-26

### Fixed & Improved
- **🧩 Fix Official Event Mods & Remove Legacy ASE `-activeevent=` Flags**:
  - Fixed filtering that excluded official CurseForge event mods (such as Turkey Trial `927083` and Love Ascended `927084`) from `ActiveMods` and `-mods=`.
  - Replaced legacy ASE `-activeevent=` toggles in ASA Boot Launch Parameters with official Studio Wildcard CurseForge event mod toggles and stripped legacy flags at launch.
- **🛡️ Fix Cloned Servers Starting Multiple Instances & Shutdown Restart Loops**:
  - Hardened `clone_server` and `clone_ase_server` with unique `install_path` checks, non-colliding Game/Query/RCON ports across ASA and ASE, synchronized `[ServerSettings]`/`[URL]`/`[SessionSettings]`, boundary-safe path matching, port/PID exclusion guards, and Guardian intentional-stop synchronization.
- **📝 Fix Raw INI Editor Saving & Tab-Switch Persistence**:
  - Added raw overwrite persistence to `save_config` and preserved raw edits across Raw / Visual / Levels / Stats tab switches.
- **🌐 Community Maps & Localization**:
  - Added community map presets (`TheVolcano_WP`, `Nyrandil_WP`, `Bjarnheim_WP`), direct `INSTALLATIONSPFAD` rename/move support, and Khmer (`ភាសាខ្មែរ`) UI language support.

---

## [4.6.34] — 2026-11-03

### Fixed & Improved
- **📁 Direct Server Folder Rename & Relocate Action (`INSTALLATIONSPFAD`)**:
  - Added an intuitive **Change / Rename** action button and click-to-edit capability directly on the `INSTALLATIONSPFAD` field in both Card View and List View (supporting both ASA and ASE servers).
  - Added a direct Explorer button to open the server installation folder on disk with one click.
- **⚡ Fast Instant Rename on Same Drive (Zero-Downtime Migration)**:
  - Implemented atomic same-volume filesystem rename in the Rust backend (`move_server`), completing server folder renames in milliseconds instead of slow 20-minute disk copies.
  - Automatically falls back to resilient streaming copy + cleanup if moving across different physical drives.
- **🔄 Smart Re-linking for Manually Renamed/Relocated Folders**:
  - If a server folder was already renamed or moved externally in Windows Explorer, the manager automatically detects the existing files and updates the database installation path cleanly without "source not found" errors.
- **🗂️ Interactive Move & Rename Modal (`MoveServerDialog`)**:
  - Displays clear Current Folder Path vs. New Destination Path.
  - Added an editable text input to customize the destination folder name (e.g. changing `server1` to `TheIsland`) with real-time path preview.
  - Added integrated directory browser ("Browse Folder...") for effortless multi-drive relocation.
- **🛡️ Bulk Server Migration Subfolder Isolation & Safety Safeguards**:
  - Fixed bulk move so each selected server instance is migrated into its own isolated subfolder instead of merging multiple servers into a single directory.
  - Added clear notification safeguards requiring servers to be stopped before initiating a move or rename.

---

## [4.6.33] — 2026-10-12

### Fixed & Improved
- **🛠️ Fix SteamCMD Update Failure & Error App 2430930 (State 0x6 / 0x406 / Disk Write Failure)**:
  - Clarified that `2430930` is the official Steam App ID for the ARK: Survival Ascended Dedicated Server (not an error code).
  - Resolved disk write failures during server updates by waiting up to 12s for active `ArkAscendedServer.exe` processes to fully release binary and DLL file locks before SteamCMD starts.
  - Implemented automated self-healing for corrupted SteamCMD manifests: actively detects `State 0x6` and `State 0x406` (corrupted manifest / incomplete staging), automatically purges the poisoned `appmanifest_2430930.acf` and invalid downloading staging cache, and avoids restoring corrupt backups so SteamCMD validates and repairs existing game files cleanly on retry.
  - Enhanced diagnostic error reporting with clear root-cause breakdown and tailored actionable fix steps.
- **🛡️ Guardian Watchdog Clean Exit & Duplicate Process Protection**:
  - Added clean exit detection (`exit code 0` / status stopped) in the watchdog monitor to prevent unnecessary auto-restart loops when servers terminate intentionally or perform launcher handoffs.
  - Added safety guard to prevent redundant restart attempts when the server is already verified as running.
- **💾 Data Integrity Hardening for Intelligent Auto-Repair**:
  - Ensured Intelligent Mode auto-repair never purges active installed mods or launches without mods (which could wipe modded structures/items from world saves); now only cleans `.temp` compiler caches and safely restarts with all configured mods intact.
- **🗺️ MapName Normalization in GameUserSettings.ini & Insaluna Mod ID Alignment**:
  - Enforced `MapName` and `ServerMap` alignment in `GameUserSettings.ini` under `[ServerSettings]` to prevent duplicate save directories or blank day-1 worlds.
  - Corrected Insaluna mod map ID to official CurseForge package `939532`.

---

## [4.6.32] — 2026-10-09

### Fixed & Improved
- **🐧 Fix Linux Server Installation Under Root User**:
  - Resolved critical issue where running ARK Server Manager on Linux as `root` (or inside headless / containerized Linux VPS environments) failed to install or update servers via SteamCMD due to SteamCMD's default safety check against running under root.
  - Added root user detection, automatic user isolation, permission normalization, and SteamCMD invocation flags so server installations complete reliably without manual user switching.
- **🧊 Fix "Disable Cryo Fridge Requirement" Setting Having No Effect (#41)**:
  - Resolved issue #41 where toggling "Disable Cryo Fridge Requirement" in Server Settings had no effect in-game.
  - Corrected config mapping and INI key alignment (`DisableCryopodFridgeRequirement` in `GameUserSettings.ini` under `[ServerSettings]`), ensuring server settings apply correctly across both ASA and ASE servers.
- **⚛️ Fix React Error #310 in Server Overview Modal ("View Full Server Overview & Details")**:
  - Resolved fatal `Minified React error #310` ("Rendered more hooks than during the previous render") triggered when opening the Server Overview modal via *Server Manager > Editing Target > View Full Server Overview & Details*.
  - Declared all hooks (`useState`, `useServerStore`, `useAseServerStore`) unconditionally at the top level of `ServerOverviewModal`, and guarded modal mounting in `TopBar.tsx` and child `InGameAdminModal`.
- **🧠 AI Assistant & Cross-Platform File Management Hardening**:
  - Enhanced error resilience, cross-platform path handling, and assistant prompt stability across Linux and Windows environments.

---

## [4.6.31] — 2026-10-06

### Fixed & Improved
- **⚛️ Fix React Error #310 in Server Overview Modal ("View Full Server Overview & Details")**:
  - Resolved fatal `Minified React error #310` ("Rendered more hooks than during the previous render") triggered when opening the Server Overview modal via *Server Manager > Editing Target > View Full Server Overview & Details*.
  - Declared `useServerStore` and `useAseServerStore` hooks at the top level of `ServerOverviewModal` before conditional return checks, ensuring hook call order is strictly invariant across all render cycles.
- **🔗 Fix Release Asset Download & Rollback URL Alignment (`ARK.Server.Manager`)**:
  - Fixed hardcoded fallback and rollback installer URLs in `UpdateChecker.tsx` and `src-tauri/src/commands/system.rs` that erroneously pointed to stale `ASA.Server.Manager_${version}_x64-setup.exe` (resulting in HTTP 404).
  - Aligned all URLs with the canonical GitHub release artifact naming `ARK.Server.Manager_${version}_x64-setup.exe`.
- **🛡️ Guardian Watchdog Crash Auto-Restart Resilience**:
  - Hardened auto-restart retry loop to gracefully handle transient startup failures following unexpected server exits.

---

## [4.6.30] — 2026-10-05

### Fixed & Improved
- **⏰ Fix Staggered Scheduled Restarts Skipping Subsequent Maps (Extinction, Gen1, Valguero)**:
  - Resolved critical issue where staggered morning/afternoon restarts (e.g. 06:00, 06:03, 06:06, 06:12, 06:18) successfully restarted the first servers (Astraeos and The Island) but completely skipped subsequent maps (Extinction, Gen1, Valguero).
  - Offloaded all server maintenance execution chains (`process_asa_advanced_mode`, `process_ase_advanced_mode`, `process_tasks`, `process_basic_mode`, and `process_ase_basic_mode`) to asynchronous background tasks via `tauri::async_runtime::spawn`. The scheduler ticker loop now returns in <1ms without blocking on lengthy `SaveWorld`, graceful stop, backup, or SteamCMD operations.
  - Enhanced `parse_time_str` to support European dot notation (e.g. `6.00`, `6.03`, `06.00`, `06:12`) by normalizing `.` to `:` and parsing 1- or 2-part time strings cleanly.
  - Added scheduling catch-up tolerance (2-minute window) protected by a 180-second debounce so minor timer drifts or busy ticks never cause scheduled restarts to be missed.
- **🛡️ Fix ASE Port 7778 Collision & Instant Exit (Code 0) on The Island & Valguero**:
  - Resolved issue where ASE servers terminated immediately upon launch or restart with exit code 0 (`STATUS_SUCCESS`).
  - Added `PeerPort` (`port + 1`, UDP 7778) to `AseLauncher::stop_server` and `AseLauncher::spawn_server` port tracking and socket cleanup routines, ensuring `ShooterGameServer.exe`'s raw/peer UDP port is completely freed before the new instance starts.
  - Increased restart socket release cooldown from 2s to 4s in `restart_ase_server` and scheduler maintenance chains to allow complete Windows UDP socket deallocation.
- **🗺️ Fix Gen1 (Genesis Part 1) Failing to Start & Official Map Normalization**:
  - Resolved issue where Genesis Part 1 stopped but failed to start due to spaces in the launch command URL (`"Genesis Part 1?listen"`), which Unreal Engine rejected.
  - Added `normalize_ase_map_name` in `AseLauncher` to format map parameters into canonical ASE engine map names (`Genesis`, `Valguero_P`, `ScorchedEarth_P`, `Aberration_P`, `TheCenter`, `Gen2`, etc.).
  - Added Genesis Part 1 / Gen1 (`Genesis_WP`) and Genesis Part 2 / Gen2 (`Genesis2_WP`) to `normalize_map_name` in `config_generator.rs` so they are correctly recognized as official maps.
- **💾 Fix Astraeos Database Corruption & Automatic SQLite Healing (`FAtlasSaveManager`)**:
  - Resolved issue where large ASA maps suffered save file corruption (`FAtlasSaveManager::LoadOperationSql: SQL database is corrupt`) after restarts.
  - Extended `graceful_stop` wait from 10s to 30s with progress logging, giving `ArkAscendedServer.exe` sufficient time to flush WAL frames and checkpoint SQLite safely before any fallback kill.
  - Implemented `auto_heal_corrupted_sqlite_save` in `perform_server_startup_inner`: automatically runs `PRAGMA quick_check;` before launch. If corruption is detected, it archives the damaged file as `<Map>_corrupted_<timestamp>.db`, finds and verifies the newest healthy backup (`.bak` or timestamped `.db`), restores it to `<Map>.db`, and clears stale `.db-wal` and `.db-shm` files.
- **🛡️ Fix Guardian Watchdog Self-Healing & Crash Recovery (Auto-Restart After Crash/Taskkill)**:
  - Resolved critical issue where Guardian Watchdog was toggled ON in the UI, but killed or crashed server instances (e.g. via `taskkill /F /PID` or unhandled exceptions) stopped and never came back alive.
  - Fixed database disconnect where `GuardianService::register_server` queried `servers.auto_restart` (defaulting to 0) rather than `scheduler_settings.watchdog_enabled`, causing Guardian to reset its in-memory watchdog state to disabled on every server startup. Added authoritative SQLite queries checking both settings.
  - Fixed false clean-exit classification in `ProcessManager`: unauthorized exits with exit code 1 (produced by Windows `TerminateProcess` / `taskkill /F`) or 3 were previously misclassified as graceful `"stopped"` instead of `"crashed"`.
  - Fixed ASE launcher child exit listener unconditionally overriding server state to `"stopped"` on termination. It now verifies if the server was intentionally stopped before setting status, and marks unexpected exits as `"crashed"`.
  - Implemented instant event-driven recovery: `ProcessManager` and `AseLauncher` now immediately trigger `GuardianService::trigger_auto_restart_if_enabled` upon detecting an unexpected process exit (~3s recovery latency), transitioning the server status to `"restarting"`, enforcing crash-loop protection limits, and automatically restarting the instance.

---

## [4.6.29] — 2026-10-04

### Fixed & Improved
- **🛡️ Fix Multi-Server / Cluster Process Hijacking & Cross-Server Crashes**:
  - Resolved critical issue where starting a cloned or clustered server (e.g. Scorched Earth sharing install directory or parent paths with The Island) caused Server Manager to falsely adopt the running PID for other servers, displaying both as running and causing one to crash/terminate when the other was stopped.
  - Enforced strict process exclusivity across the process manager: a single OS PID can never be assigned or adopted by more than one server instance in memory.
  - Rewrote `find_game_server_pid_by_install_path` to strictly match by unique network ports (`query_port` and `game_port` via command line and UDP listening sockets) whenever ports are configured, eliminating fallback to ambiguous install directory matching for multi-instance deployments.
  - Added `exclude_pids` enforcement across periodic process adoption monitoring, startup recovery, Guardian Watchdog, and status checks so active server PIDs are never claimed by another server profile.
  - Scoped `show_server_window` strictly to the targeted server PID and its direct child process, removing indiscriminate global window un-hiding that forced other servers' console windows to show.

---

## [4.6.28] — 2026-10-03

### Fixed & Improved
- **🛡️ Fix Afternoon & Scheduled Restarts Failing to Start Up**:
  - Resolved critical issue where afternoon/morning scheduled restarts and manual reboots cleanly stopped servers and completed pre-restart backups, but failed to start servers back up.
  - Removed `game_port + 1` from process termination target ports in `restart_server` and `launcher::stop_server`, preventing restart sequences from force-killing adjacent cluster servers running on consecutive ports (e.g. 7777 and 7778).
  - Removed invalid `-PeerPort` command line argument and redundant `("Peer", game_port + 1)` port check from `ProcessManager::start_server` which caused consecutive ASA cluster nodes to falsely collide and abort startup.
  - Implemented protocol-aware port checking (`is_udp_port_in_use` for Game/Query UDP sockets and `is_tcp_port_in_use` with active connection probing for RCON TCP sockets), preventing post-shutdown Windows `TIME_WAIT` socket states from falsely timing out and aborting server launches.
  - Updated startup conflict validation so that offline/dormant server profiles in the database never block active server launches.
- **⚡ Fix Map Starts Becoming Unresponsive in Server Manager**:
  - Fixed `checkPortsBeforeStart` in Server Manager to only intercept on active port conflicts (`has_active_conflicts`) rather than offline/inactive profile matches, allowing manual map launches to respond immediately.
  - Updated `PortConflictModal` to always provide an active "Start Anyway" button so administrators are never locked out of starting their servers.
  - Updated frontend `portAllocator` to restrict Raw Port (`gp + 1`) reservations to ASE servers only, allowing ASA servers to use consecutive ports without conflict warnings.
- **📢 Startup Observability & Failure Reporting**:
  - Added real-time in-app console logging (`server_log` event) and Discord webhook failure embed alerts when a server startup fails, providing immediate diagnostic error details rather than silent failure.
- **🌐 Comprehensive Internationalization & UI Polish**:
  - Synchronized and updated localization dictionaries across all supported languages (DE, EN, ES, FR, IT, JA, KO, PT-BR, RU, TA, TR, ZH-CN, ZH-TW).

---

## [4.6.27] — 2026-09-24

### Fixed & Improved
- **🛡️ Fix Server Startup Failure on Restarts & Port Release Engine (Exit Code 0)**:
  - Resolved critical issue where servers failed to start back up after scheduled morning/afternoon restarts or manual reboots, shutting down immediately upon startup with exit code 0.
  - Implemented process termination wait (`WaitForSingleObject`) with forceful `taskkill /F /T` fallback to guarantee old processes have completely terminated before launching new instances.
  - Added socket cleanup engine (`kill_processes_on_ports`) on game port (7777), query port (27015), and RCON port (27020) to eliminate lingering UDP/TCP socket holds in Windows network tables (`TIME_WAIT`/closing).
  - Added active port availability polling prior to server binary spawning, preventing Unreal Engine dedicated servers from aborting due to port contention.
  - Protected Guardian Watchdog state machine so terminating restart processes do not falsely overwrite starting/running servers with `stopped`.
  - Offloaded scheduler restart routines and player warning countdowns into asynchronous background tasks (`tauri::async_runtime::spawn`), preventing minute-by-minute countdown sleeps from freezing the scheduler ticker.
  - Fixed scheduled restart task routing to accurately distinguish between ASE and ASA servers, executing appropriate RCON commands and engine-specific launch sequences.
- **📡 Discord Webhook Reliability & HTTP 429 Rate-Limit Auto-Retry**:
  - Resolved intermittent and dropped Discord notifications during server maintenance and restart cycles.
  - Implemented automatic retry mechanism (up to 4 attempts) on HTTP 429 `Too Many Requests` with exponential backoff honoring Discord's `Retry-After` header and body.
  - Updated server name resolution (`get_server_name`) to support both ASA (`servers`) and ASE (`ase_servers`) tables so server titles in Discord embeds are always accurate.
- **🦅 Automatic Flier Riding Setting (`bForceCanRideFliers`)**:
  - Automatically preserves and defaults `bForceCanRideFliers=True` whenever General Settings are saved or modified, decoupling it from cave flyer restrictions and ensuring flying mounts remain mountable across all supported maps.

---

## [4.6.26] — 2026-09-20

### Fixed & Improved
- **🛡️ Fix Server Startup Configuration Vanishing & Resetting**:
  - Resolved critical bug where custom server configurations (SessionName, ServerPassword, ports, player limits, and custom multipliers) vanished and reverted back to original factory defaults on server start.
  - Added pre-launch INI synchronization (`sync_server_from_ini_if_changed`) to ensure manual or visual editor settings are absorbed into SQLite prior to startup config generation.
  - Introduced disambiguated type-safe config generation (`generate_config_for_type`) to eliminate SQLite ID collisions between ASA (`servers`) and ASE (`ase_servers`) tables.
  - Guarded custom template folder copying (`ase_user_config_folder`) so that existing `GameUserSettings.ini` and `Game.ini` are never overwritten on server boot.
  - Preserved manual `ActiveMods` and custom mod map keys (`ActiveMapMod`) during startup config generation.
- **⚡ Fix UE4 Fatal Error Startup Hang Crash (`FHangThreadWatcher::HangeDetected()`)**:
  - Resolved fatal error crash dialog (`ShooterGameServer.exe!FHangThreadWatcher::HangeDetected() [gameengine.cpp:172]`) during server startup on Wine, Proton, Linux AppImage, and modded servers.
  - Unconditionally passed `-NoHangDetection` on dedicated server startup, preventing Unreal Engine 4's watchdog thread from aborting during asset/mod loading and flushing uninitialized in-memory defaults to disk.
  - Defaulted `no_hang_det` to `true` in configuration models, UI controls, and INI parsers.
- **🐧 Linux & Wine Config Subdirectory Resolution**:
  - Updated `get_config_subdirectory` to dynamically verify whether Windows binaries (`ShooterGameServer.exe`) or `Saved/Config/WindowsServer` folders exist before falling back to `LinuxServer`.
  - Ensures servers executed under Wine/Proton on Linux (including AppImage environments) read and write to `WindowsServer/` where the Windows executable expects them.
- **🔌 Fix RCON Loopback Binding & Connection (`WSAEADDRNOTAVAIL 10049`)**:
  - Fixed RCON connection failure when pressing the "Connect" button in the RCON Console.
  - Resolved inverted `0.0.0.0` address filtering, automatically mapping wildcards (`0.0.0.0`, `""`, `localhost`) to loopback target `127.0.0.1:<port>`.
  - Added defense-in-depth normalization in `ArkRconClient::connect`, background heartbeat loops, and RCON Console UI to guarantee `TcpStream::connect` never receives an illegal wildcard bind address.

---

## [4.6.25] — 2026-09-13

### Fixed & Improved
- **⚡ ASE Cluster Port Conflict Resolution & Validation Engine (`cluster.rs`)**:
  - Resolved false-positive Port Collision alerts (e.g. *"Multiple servers are using Game Port 7777"*) occurring during ARK: Survival Evolved (ASE) cluster validation even when individual servers had distinct unique ports configured in the UI.
  - Fixed database column index extraction in `validate_ase_cluster` to accurately map `port`, `query_port`, and `rcon_port`.
  - Added robust deep inspection parsing for launch arguments (`?Port=`, `?QueryPort=`, `?RCONPort=`) and `GameUserSettings.ini` values to ensure the cluster validator verifies actual runtime ports rather than stale database defaults.
  - Upgraded validation error reporting to identify conflicting server names and IDs directly, providing actionable remediation steps.
- **⚡ ASE Clustered Server Version Mismatch Resolution (`ASEServerManager.tsx`)**:
  - Resolved persistent "Cluster Mismatch" dashboard warnings (*"Version mismatch detected among clustered servers! Ensure all servers are updated"*) that persisted even after running server updates multiple times.
  - Replaced superficial timestamp and raw build string comparisons with canonical integer Steam Build ID extraction (`buildid` from `steamapps/appmanifest_376030.acf`), ensuring accurate version consistency across all servers in a cluster.
- **⚡ Automatic `ClusterDirOverride` Injection & Bidirectional INI Sync (`config.rs`, `server.rs`)**:
  - Implemented automatic injection of `-ClusterDirOverride="<path>"` into server launch arguments upon cluster association or path update, ensuring seamless cross-server survivor and dinosaur transfers.
  - Normalized Windows backslash paths to prevent Unreal Engine dedicated server path parsing errors.
  - Enforced bidirectional synchronization of `Port`, `QueryPort`, and `RCONPort` across SQLite database records, server launch arguments, and `GameUserSettings.ini`.
- **🛡️ Guardian & Process Manager Health Check Alignment**:
  - Updated background health monitor in `guardian.rs` and process launcher in `process_manager.rs` to monitor the resolved runtime Game Port rather than falling back to default port 7777.
- **🛠️ Rust Analyzer & Diagnostic Hardening (`discord_panel.rs`, `rcon.rs`)**:
  - Cleaned up string formatting macros across `discord_panel.rs` and `rcon.rs` using direct type conversions (`.to_string()`, `.as_str()`) to prevent macro-expansion ambiguities and IDE diagnostic warnings.

---

## [4.6.24] — 2026-09-12

### Added & Improved
- **⚡ Online CurseForge Mod Update Checking & Batch Synchronization**:
  - Added direct **"Check Updates"** capability to the Installed Server Mods Management section (`/mods`).
  - Built high-performance batch query engine (`check_server_mod_updates`) querying CurseForge API in a single HTTP request for all installed mods on the server without N+1 overhead.
  - Accurately compares remote file release dates (`dateModified`, `latestFiles`) and version strings against local SQLite database records and on-disk files.
  - Displays eye-catching **`{N} Updates Ready`** badge in the header, introduces a dedicated **`Updates ({N})`** filter tab, and renders animated **`Update Ready (vX.X)`** badges directly on affected mod cards.
- **🛡️ Rollback-Protected Mod Update Push Engine (`push_mod_updates`)**:
  - **100% Rollback Protection**: Automatically archives existing mod folders into `ShooterGame/Saved/ModBackups/{modId}_{timestamp}` before modifying or removing files.
  - **Pre-Patch Crash Loop Prevention & Clean Cache Purge**: Automatically sweeps and purges stale `.pak` and temporary mod cache files in `ShooterGame/Binaries/Win64/ShooterGame/Mods/{id}` and `.temp/` directories. This prevents the dedicated server binary from crashing on boot due to outdated/mismatched pre-patch assets during major game updates.
  - **Database & INI Synchronization**: Automatically synchronizes updated mod version tags, names, and timestamps in SQLite, and ensures active mod lists are written to `GameUserSettings.ini`.
  - **Graceful Running Server Restarts & RCON Warning Countdowns**: If the server is actively running, administrators can trigger broadcast player warning announcements via RCON (Immediate, 1 min, 3 min, or 5 min), execute world saves (`saveworld`), cleanly stop the instance, and automatically reboot.
  - **Discord Webhook Alerts**: Automatically dispatches notification embeds to configured Discord webhooks when mod updates are pushed and servers are restarted.
- **💻 Interactive Mod Push Modal (`PushModUpdatesModal.tsx`)**:
  - Provides multi-mod selection checklist with Select All / Deselect All controls, version comparison, rollback protection indicators, server restart controls, and live step-by-step progress status.
  - Supports both bulk updates ("Push All Updates") and targeted single-mod updates ("Push Update").
- **🛠️ Rust Analyzer IDE Diagnostics Fix**:
  - Configured `rust-analyzer.linkedProjects` and `rust-analyzer.check.command` in `.vscode/settings.json` to resolve false-positive `format!` macro-expansion diagnostics in Tauri subfolder projects on modern Rust toolchains.

---

## [4.6.23] — 2026-09-11

### Fixed & Improved
- **🌋 Astraeos Map Startup Crash & Official Map Status Resolution**:
  - Resolved instant server crash during startup when selecting the official `Astraeos` map (`Astraeos_WP`).
  - Diagnosed that Astraeos was erroneously associated with inactive CurseForge mod ID `960144`, which caused Wildcard's server engine to crash when attempting to download/verify non-existent mod files.
  - Classified `Astraeos_WP` strictly under `OFFICIAL_MAP_ARGUMENTS` and removed invalid mod ID references from `moddedMapRegistry.ts`.
  - Added pre-launch safety guards in `process_manager.rs` (`is_official_map`) that completely bypass mod installation checks, auto-clean corrupt `960144` cache directories on disk, sanitize `ActiveMods` INI entries, and prevent `-MapModID=` injection for official maps.
  - Enhanced Crash Doctor with automated `unavailable_mod_crash` diagnosis and 1-click self-healing repair.
- **🎨 Config Editor UI & UX Design Fixes**:
  - **Fixed Vertical Grid Stretching & Empty Dead Space (`Server Name` card)**: Added `items-start` to settings card grids, eliminating ~800px of empty black void caused by default CSS Grid height stretching.
  - **Fixed False `__CUSTOM__` Trigger on Installed & Preset Maps**: Dynamic `allKnownValues` now verifies static options, installed server mods (`detectMapArgumentFromMod` and mod IDs), curated mod presets (`ASA_MODDED_MAP_PRESETS`), and `MAP_METADATA` keys with case-insensitive matching. Selected mod maps like `TheIslandReforged_WP` now display cleanly with their proper badge, author, and preview card without opening custom mode.
  - **Eliminated 5x Redundancy & Cluttered 8-Tile Sub-Grid**: Streamlined the custom map view into a sleek `Terminal` launch argument input, compact quick-fill chips from installed server mods (`[The Island Reforged (TheIslandReforged_WP)]`), and a direct link to the full `Modded Maps Hub`.
- **🤖 Discord Bot & Command Center Cluster Synchronization**:
  - Resolved cluster server reporting in Discord Bot Command Center (`Cluster Servers 0 / 0 Online`).
  - Ensured active servers correctly link to their parent cluster across Tauri backend commands and real-time status embeds.
- **⚙️ Config Persistence & INI Synchronization**:
  - Hardened bidirectional synchronization for server name (`SessionName`), map arguments, and player limits between `GameUserSettings.ini` and internal server configurations.

---

## [4.6.22] — 2026-09-10

### Added
- **🗺️ 1-Click ASA Modded Map Hub & Instant In-Place Installation**:
  - Added dedicated **Modded Map Hub Modal** (`ModMapHubModal.tsx`) with curated popular ASA presets (*Amissa*, *Svartalfheim*, *Insaluna*, *Forglar*, *Astraeos*, *Temptress Lagoon*, *Bjarnheim*, *Reverence*, *Lost Colony*, *ALTHEMIA*, *THARAT*).
  - Live debounced CurseForge API map search and direct Mod ID quick installer for custom or private test maps.
  - 1-Click "Install & Activate": automatically downloads, verifies, and installs mod packages to the server, then automatically sets the server active `MapName` and refreshes installed mods.
  - **In-Place 1-Click Install Banner** on the Config Editor Real-time Map Preview Card when selecting an uninstalled modded map, showing mod details, author, and an instant `[⚡ 1-Click Install Mod]` action without navigating away from the page.
  - Added `[✨ Modded Maps Hub]` shortcut button directly in the Config Editor map field header and quick 8-map preset grid.

### Fixed & Improved
- **🌐 Official ASA Map Roadmap Alignment & Main Release Organization**:
  - Researched and synchronized official map statuses according to current Studio Wildcard Community Crunches and release schedules.
  - Corrected **Ragnarok** (`Ragnarok_WP`), **Valguero** (`Valguero_WP`), **Genesis Part 1** (`Genesis_WP`), and **Club ARK** (`ClubARK_WP`) to appear under **Official / Main Release Maps** (`released`) instead of being mistakenly grouped in "Upcoming (Soon)".
  - Streamlined the **Upcoming Maps (Soon)** section to strictly show confirmed upcoming roadmap maps (**Genesis Part 2**, **Fjordur**, **Crystal Isles**, **Lost Island**).
- **🧭 Enhanced Mod Manager Map Management & Direct Server Activation**:
  - Added `🗺️ Maps Only` toggle chip in the Available Mods browser to instantly filter out dinos, items, and weapons.
  - Added dedicated `🗺️ Maps ({count})` filter tab in Installed Mods.
  - Added `🗺️ Map: <name_WP>` badge on installed map mod rows.
  - Added 1-click `[Set as Map]` inline button on installed mod rows (with active status badge if already active).
  - Added `🗺️ Set as Active Server Map` 1-click action in the Mod Detail inspection modal.
  - Automatic launch argument injection ensuring `-MapModID=<id>` and `-mods=<id>` are correctly passed to the server process.

---

## [4.6.21] — 2026-09-09

### Fixed
- **🚀 SteamCMD Auto-Update Runaway Loop, Argument Ordering & Cache Protection**:
  - Resolved a critical bug where auto-update re-launched SteamCMD every ~60 seconds, prematurely killing ~12 GB full server downloads at ~10% and retrying indefinitely.
  - Corrected SteamCMD argument order to place `+force_install_dir <path>` strictly before `+login anonymous`, ensuring SteamCMD respects designated server directories without state resets.
  - Fixed handling of Steam state `0x202` (Update Required / Pre-allocating / Paused) so ongoing or resumable downloads are recognized as active progress rather than treated as fatal errors.
  - Implemented automatic backup and recovery for `appmanifest_2430930.acf`, preventing premature manifest deletion from wiping download cache and forcing full re-downloads.
  - Replaced false "out of disk space" alerts with accurate, measured disk space diagnostics via system drive APIs, preventing spurious warnings on drives with ample space.
  - Added scheduler cooldown and running-state locks to prevent auto-update tasks from re-invoking SteamCMD concurrently while an update is underway.

### Added
- **🌐 Complete Chinese Localization Pack (100% i18n Coverage)**:
  - Completed comprehensive Simplified Chinese (`zh-CN`) and Traditional Chinese (`zh-TW`) language packs across all modules, including Crash Doctor, Mod Manager, Boost Manager, Cross-Chat Translator, Cluster Manager, and Server Configuration.
  - Resolved all untranslated strings and hardcoded labels in `CrashDoctorModal.tsx` and `ModManager.tsx`.
  - Verified 0 missing keys across all components via AST static analysis.

---

## [4.6.20] — 2026-09-09

### Fixed
- **🛡️ Cross-Server Process Isolation & Multi-Game Protection (Rust / Palworld Conflict Fix)**:
  - Resolved an issue where restarting or stopping an ARK server unintentionally adopted and terminated external dedicated game servers (e.g., `RustDedicated.exe`, Palworld).
  - Enforced strict process whitelist validation (`is_ark_executable_name`) across all process termination pathways (`ArkAscendedServer.exe`, `ShooterGameServer.exe`, `AsaApiLoader.exe`, `ServerApiLoader.exe`).
  - Refactored `kill_processes_on_ports` to parse exclusively the `Local Address` column and perform strict integer port comparisons, ignoring foreign addresses and ephemeral port collisions.
  - Hardened UDP listener discovery in `find_game_server_pid_by_install_path` so non-ARK processes are never adopted or tracked.
  - Protected database orphan cleanup and startup timeout kill handlers with mandatory ARK executable verification.
- **🧩 ASE Unreal Engine 4 Plugin Hang & Crash Doctor Resolution (`RuntimeMeshComponent`)**:
  - Resolved headless server boot hangs where `ShooterGameServer.exe` halted with a modal Win32 message box (`Plugin 'RuntimeMeshComponent' failed to load because module 'RuntimeMeshComponent' could not be found`).
  - Added automated pre-launch project sanitization (`sanitize_ase_project_plugins`) to inspect `ShooterGame.uproject` and automatically set missing/uncompiled plugins (`RuntimeMeshComponent`) to `Enabled: false` with automatic `.bak` backups.
  - Automatically quarantines empty or uncompiled plugin folders (`RuntimeMeshComponent.disabled`) to prevent UE4 engine loader assertions.
  - Integrated missing UE4 plugin detection and 1-click healing into the **Crash Doctor** suite (`diagnose_server_crash` & `repair_and_recover_server`).
- **🧹 INI Parser Type Serialization Fix**:
  - Fixed compiler diagnostic warnings in `src-tauri/src/ase/ini_parser.rs` (`IniDocument::serialize` and `IniData::serialize`) to guarantee clean, strongly typed INI generation.

---

## [4.6.19] — 2026-09-03

### Added
- **📦 Server Presets & Templates Hub**:
  - Full server preset & template export, import, starter library (PvE Casual, PvP Hardcore, Primal Chaos, Small Tribes, Ultra Boosted 25x, etc.), and 1-click apply server rates, INIs, and modpacks.
  - Clone Server and Export as Template actions in Server Manager.
- **🔌 UPnP Peer Port Forwarding**: Added Peer Port (`game_port + 1`, 7778 UDP) to the UPnP port forwarding matrix.

### Fixed
- **🛡️ Public IP & MultiHome UE5 Socket Protection**: Added `is_local_interface_ip` to validate local network adapters, automatically omitting `-MultiHome` for external IPs to prevent `WSAEADDRNOTAVAIL` 10049 UE5 socket crashes and offline listing on trackers like `ASA-Server.de`.
- **🔄 Startup Failure & Exit Code 1 / Code 0 Crash Recovery**: Fixed pre-online process terminations being misclassified as "stopped" instead of "crashed", enabling Guardian auto-restart and diagnostics. Added `PeerPort` (7778) to pre-startup port cleanup loop.
- **📊 Build Version Comparison Optimization**: Parsed numeric build numbers in version check logic to prevent false-positive update banners.

---

## [4.6.18] — 2026-09-02

### Added
- **🐕 Mod Update Watchdog Persistence & Auto-Recovery**: Added `mod_watchdog_settings` SQLite table with automatic background reload.
- **🎯 RCON Give Items Player UID / EOS ID Resolution**: Auto-resolved player profile IDs for RCON `GiveItemToPlayer`.
- **💾 RCON Verified Save Validation & Deep Search**: Added recursive `.ark` search and size/integrity validation.
- **⚙️ GameUserSettings.ini & Game.ini Visual Editor Cleanup**: Restructured breeding multipliers and loot quality under appropriate sections.
- **🧹 Clean INI Generation**: Removed redundant `SessionName=` and obsolete sections from INIs.
- **👑 In-Game Admin Management & Privilege Setup Modal**: Fast in-game cheat privilege setup.
- **🩺 Crash Doctor & Post-Update Recovery Suite**: Recovery suite for post-update UE5 DLL hooks.

---

## [4.6.15] — 2026-08-20

### Fixed
- **🔄 ASA Server Restart & Scheduled Maintenance Stabilization**:
  - Resolved server crash misclassification on restart (Unreal Engine 5 exit codes `3`, `0`, `1`) during scheduled maintenance and restarts.
  - Eliminated false-positive Discord crash notifications during planned stops and maintenance windows.
  - Enforced synchronous stop-and-wait lifecycle polling in `scheduler.rs` and `server.rs` to ensure server processes cleanly release socket ports and resources before new process spawn.
  - Added immediate PID registration to Guardian watchdog on server startup to prevent race conditions during boot.
- **⚙️ ASE Configuration Save & Unified UTF-8 Encoding Pipeline**:
  - Fixed intermittent ASE configuration save error (`missing field "allowCryoCooldownonPve"`) by adding flexible serde aliases and case-insensitive fallback mapping in `write_ase_config`.
  - Built a unified multi-encoding detection reader in `IniParser` supporting standard UTF-8, UTF-8 with BOM, UTF-16 LE/BE (with/without BOM), and Windows-1252/ANSI with Latin-1 character normalization.
  - Implemented atomic pure UTF-8 writing with CRLF endings across all ASE configuration routines (`GameUserSettings.ini`, `Game.ini`, cluster configurations, and mod manager).
  - Preserved canonical casing `AllowCryoCooldownOnPvE=False` in `[ServerSettings]`.
- **🛡️ Scheduler Debounce & Watchdog Optimization**:
  - Added debounce tracking (`LAST_ADVANCED_RUN`) to prevent duplicate scheduled restart executions.

---

## [4.6.14] — 2026-08-18

### Added
- **🗺️ Bjarnheim Map Support (ASA)**: Official map support for custom community map *Bjarnheim* (`Bjarnheim_WP`, CurseForge Mod ID `1376189`) by Nekatus with automatic mod injection (`-mods=1376189`) and map preset configurations.
- **🐧 Linux Headless CLI Installer**: Added `scripts/install.sh` for 1-line installation of headless daemon `asa_manager` on Linux servers with setup guide in `LINUX_SETUP.md`.
- **📊 Logs & RCON Console Overhaul**: Modernized dark glassmorphic terminal interface in `LogsConsole.tsx` with syntax highlighting, search highlight, line numbers, 1-click line copy, responsive toolbar without scrollbars, and expanded RCON admin suite.

### Fixed
- **⚙️ ASA Server Settings Reset on Return**: Fixed critical bug where saving server settings reverted to default values by implementing `CaseInsensitiveMap`, multi-encoding UTF-16 LE/BE and UTF-8 BOM auto-detection in Rust backend (`ini_parser.rs`), and hardened DB sync in `ConfigEditor.tsx`.
- **⚡ Application Startup & White Screen**: Fixed ES import order in `main.tsx` and added `vite-env.d.ts` client declarations.

---

## [4.4.8] — 2026-06-15

### Added
- **🦕 Full ARK: Survival Evolved (ASE) Support Engine**: Added comprehensive native integration for managing ASE server instances, config parameters, sequential boots, backups, and automatic mod updates.
- **🔌 Rebuilt RCON Console**: Rewrote the RCON interface to feature tabbed layout for multi-server management, dynamic command history, and ANSI-colored output logs.
- **⚙️ Advanced Configuration Panels**: Added new multiplier slider inputs, masked password fields for security, and Event Profile configurations.
- **🪄 Installation Recovery Wizard**: Added interactive troubleshooting checklists, SteamCMD repair/cache cleaning tools, and clear error recovery dialogs.

---

## [2.4.0-beta] — 2026-05-19

### Added
- **🦖 Entire ASE (Survival Evolved) Support Engine** — Native integration of full server management, configs, scheduler, backup, and RCON consoles for ARK: Survival Evolved, fully parity-aligned with ASA.
- **💾 Save Management System & Timeline** — Automated backup timeline and comparison dashboard tracking player counts, structure counts, file size, and tamed dinos, with a robust one-click interactive restore feature.
- **⚡ Server Automation & Sequential Boot Engine** — Configurable sequential boot queues for multi-server setups to prevent CPU load spikes, and global server startup recovery settings.
- **💻 Enterprise Organization Dashboard** — A modern visual dashboard supporting drag-and-drop server hierarchy organization, cluster-aware automation, player notifications, and custom warning timers before server restarts.
- **🐕 Realtime Mod Manager & Watchdog** — Automated CurseForge mod updates checking, mod status indicators, and clipboard-based bulk import upgrades.
- **🤖 Discord Bot Bridge Integration** — Deep integration of the Discord Bot bridge for cross-chat relaying, automatic server alerts, and multi-server status reports.

---

## [2.3.6] — 2026-05-13

### Added
- **⚡ Hardware Isolation Engine** — new hardware allocation dashboard to bind server instances to specific CPU logical cores and eliminate OS thread migration overhead
- **⚡ High-Performance Task Scheduling** — configurable Windows Process Priority settings (Normal, High, AboveNormal, etc.) for every ASA server instance to ensure stable CPU cycles under load
- **🐕 Mod Update Watchdog System** — automated background worker that continuously monitors installed mods for new releases on CurseForge and prepares automated grace-periods and server maintenance windows
- **☁️ Advanced Cloud Backup Integration** — direct synchronization and scheduled disaster-recovery backups to enterprise cloud storage buckets
- **💻 Interactive CPU Topology Grid** — visual dashboard mapping the host machine’s physical and logical processor count automatically for easy server-affinity distribution

### Fixed
- **IPC Serialization Error** — resolved invalid argument payload crash (`missing field serverId`) in the `save_hardware_allocation` Tauri command by aligning Rust structs with React CamelCase naming conventions
- **TS Compilation Warnings** — fixed unused getters and type mismatches in `hardwareStore.ts` and lazy-loading components in `App.tsx`
- **Cloud Backup Navigation** — patched routing and permission bugs preventing standard access to the remote storage dashboard panel

---

## [2.3.4] — 2026-04-30

### Fixed
- **🔐 Password Corruption** — Admin Password no longer gets corrupted to `Admin123?ServerPassword=Ark123` on server startup; launch argument builder now strictly isolates password parameters
- **Password field merging** — `ServerAdminPassword` and `ServerPassword` are sanitized at config sync, INI generation, and startup argument layers
- **Stale password persistence** — INI generator now writes password fields unconditionally, allowing users to clear passwords dynamically
- **Corrupted DB passwords** — Auto-repair system detects and fixes legacy polluted admin passwords on load without manual intervention

### Added
- **Password masking UI** — Server Password and Admin Password fields now use masked input with Eye/EyeOff toggle for visibility
- **SettingPassword component** — New reusable masked input component for sensitive fields in ConfigBuilder
- **Advanced Config profile list** — Saved event profiles are now displayed in a selectable list with LIVE badge indicator
- **MultiplierSlider component** — Custom slider with visual fill bar + inline numeric input for precise value editing
- **Toast feedback** — All Advanced Config save/toggle actions now show success/error notifications

### Changed
- **Advanced Configuration Dashboard** — Complete UI rebuild with better layout, profile management, and polished transfer policy controls
- **Structure Overrides tab** — Replaced empty placeholder with informative redirect to Event Profiles

---

## [2.3.3] — 2026-04-30

### Added
- **SteamCMD Error Recovery System** — installation failures now show actionable recovery panel with "Try Again", "Repair SteamCMD", and "Clear Cache" buttons instead of a dead-end error screen
- **SteamCMD Health Check** — new backend service to verify SteamCMD executable integrity, disk space, and cache status
- **Ark Club map** — added to map selector with custom landscape image and map profile
- **Preset Export/Import** — server config presets can now be exported as `.json` files and imported on any machine
- **Custom Presets** — save your current server configuration as a named preset stored in localStorage
- **Traditional Chinese (zh-TW)** — full UI translation added to language selector
- **Bulk Mod Import from URLs** — AdvancedModInput now extracts mod IDs from CurseForge URLs automatically
- **Clipboard Paste for Mods** — one-click paste button in bulk mod import
- **File Import for Mods** — import mod IDs from `.txt` files
- **Diagnostic Tips** — installation failure screen shows troubleshooting checklist (disk space, antivirus, permissions, path format)

### Fixed
- **SteamCMD Error (7) dead-end** — users no longer get stuck on error screen with no recovery path
- **Silent install failures** — all installation errors now provide clear, categorized messages with suggested actions
- **Preset selector missing export** — built-in presets can now be exported for sharing

### Changed
- **Error recovery UX** — every error screen across the app now provides at least one recovery action
- **AdvancedModInput UI** — added header action bar with Paste/File buttons and URL format hint

---

## [2.3.3] — 2026-04-30

### Fixed
- **Config INI overwrite** — `GameUserSettings.ini` is now merged instead of fully overwritten on server startup; custom third-party keys are preserved
- **Empty admin password** — `ServerAdminPassword` line no longer written to INI when password is empty
- **Process manager panics** — replaced all `unwrap()` on mutex locks with proper error handling in `process_manager.rs` and `scheduler.rs`
- **Discord bot double-command** — fixed duplicate command execution that caused port binding failures
- **Recursive save import** — added self-referencing path detection to prevent `SavedArks` folder from copying into itself
- **Missing map profile** — added `TheCenter_WP` to backend map profiles
- **Incorrect release dates** — corrected Genesis Part 1 date to June 2026, added Crystal Isles, Lost Island, and Fjordur to upcoming maps

### Added
- **Map landscape images** — 15 unique map images for The Island, Scorched Earth, The Center, Aberration, Extinction, Ragnarok, Valguero, Lost Colony, Astraeos, Forglar, Genesis 1 & 2, Fjordur, Crystal Isles, Lost Island
- **DLC map category** — Lost Colony separated into its own "DLC Expansions" section
- **Map card enhancements** — size badges (Large/Medium), status badges (DLC/MOD/SOON), hover zoom animation, selection checkmark
- **i18n fallback strings** — all `t()` calls include human-readable English fallbacks

### Changed
- **Map selection UI** — cards now use landscape image backgrounds with gradient overlays instead of emoji icons
- **Upcoming maps** — displayed with greyscale images, 60% opacity, non-clickable (disabled state)

---

## [2.3.2] — 2026-04-28

### Added
- Initial stable release with Server Manager, RCON Console, Scheduler, Mod Manager
- Config Editor with INI support
- Cluster Manager for multi-server setups
- Backup & Rollback system
- Discord Bot integration
- SteamCMD auto-download and server installation
- Import Existing server and Import Save functionality
