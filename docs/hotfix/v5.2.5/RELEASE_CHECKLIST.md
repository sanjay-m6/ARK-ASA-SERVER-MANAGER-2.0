# ARK Server Manager 2.0 — v5.2.5 Release Checklist

**Status:** `PARTIALLY VERIFIED — RUNTIME TESTING REQUIRED` (automated local checks completed; release binary building; live Windows dedicated-server manual scenarios pending).
**Constraint:** Do **not** commit, push, tag, publish, or deploy automatically.

## Code & Static Checks
- [x] `ASM-525-001`: Removed `"Server is offline. Automated backup skipped."` from `src-tauri/src/commands/backup.rs` (`backup_type = "auto"` preserved).
- [x] `ASM-525-002`: Removed `"Scheduled backup skipped because server is offline"` from `src-tauri/src/services/scheduler.rs`.
- [x] `ASM-525-003`: `scheduled_maintenance()` executes `Backup` before `Stop` online and skips online-only steps offline via `build_maintenance_plan()`.
- [x] `ASM-525-004`: `RoutinesPanel.tsx` Maintenance template emits `{ type: 'saveWorld', skipIfOffline: true }`, optional `backup`, `stop`, optional `updateServer`, `start`.
- [x] `ASM-525-005`: `RoutineStep::SaveWorld` keeps legacy `skip_if_offline: false` default; existing `Stop → Backup` routines remain compatible without DB migration or reordering.
- [x] `ASM-525-006`: ASA `Scheduler.tsx`, ASE `ASEScheduler.tsx`, and `en.json` display `1. Server Backup → 2. Graceful Shutdown` while keeping option keys unchanged.
- [x] `ASM-525-007`: Added `safety::is_restoring()` guard before `BackupLockGuard` in ASA and ASE backup commands.
- [x] `ASM-525-008`: Preserved verified `.zip` archives on DB registration failure with explicit partial-failure errors in ASA and ASE backup commands.
- [x] `v5.2.4` memory isolation verified intact (0 code usages of `trim_process_tree_working_set`, `SetProcessWorkingSetSize`, or `EmptyWorkingSet`).
- [x] Version metadata bumped to `5.2.5` (`package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `src/version.json`).
- [x] `CHANGELOG.md` updated with `## [5.2.5] — 2026-12-30`.

## Automated Build & Test Verification
- [x] `npm.cmd run test` (`20 files / 105 tests passed`).
- [x] `npx.cmd tsc --noEmit` (`0 errors`).
- [x] `npm.cmd run build` (`dist/assets/main-COekeK5i.js` `1,512.13 kB` / `457.63 kB` gzip).
- [x] `cargo test --lib` (`195 passed; 1 failed` parallel race in untouched `single_instance` test; isolated rerun `1 passed; 0 failed`; `1 ignored`).
- [x] `cargo check --all-targets` (`exit 0`).
- [x] `cargo rustc --release --locked --lib -- -C codegen-units=16 -C lto=off` (`exit 0`, `5m 56s`, verifies `opt-level=3` release compilation and linking of `ark_server_manager_lib` without altering `Cargo.toml`).
- [ ] Full `cargo build --release --locked` (`opt-level=3`, `lto="thin"`, `codegen-units=1`) + Tauri installer bundle — hit host memory limit locally (`rustc-LLVM ERROR: out of memory` with `5,710 MB` free physical / `6,538 MB` free commit); run on CI (`windows-latest`) or a host with higher free RAM/pagefile.

## Pending Manual Windows Validation (Disposable Test Servers Only)
- [ ] **Scenario 01:** Scheduled backup while server is offline → archive created, no offline rejection, no RCON, no server start, offline completion notification.
- [ ] **Scenario 02:** Maintenance (03:00) with Backup + Shutdown + Update + Restart on running ASA and ASE servers → warning → `SaveWorld` → verified backup → graceful stop → update → start → readiness → success notification.
- [ ] **Scenario 03:** Existing saved legacy routine (`SaveWorld → Stop → Backup → UpdateServer → Start`) executes without recreation and completes offline backup after confirmed stop.
- [ ] **Scenario 04:** Advanced Loop with only Backup selected → succeeds online and offline with zero unintended stop/start.
- [ ] **Scenario 05:** Inaccessible backup destination / disk full → accurate error, no false success, server stays online (if pre-stop), prior backups preserved.
- [ ] **Scenario 06:** Maintenance routine while ASM is minimized and Eco Mode is enabled → scheduler stays active, backup completes, no memory trimming regression, accurate UI status on restore.
- [ ] **Scenario 07:** Simultaneous maintenance for two different servers (including ASA `#1` and ASE `#1`) → independent coordination, correct backup folders, zero cross-profile interference.
- [ ] **Scenario 08:** Inject DB failure or restore lock overlap during backup → archive preserved on disk with explicit partial-failure error; overlapping backup rejected cleanly.
