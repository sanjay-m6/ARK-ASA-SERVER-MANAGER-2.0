# ARK Server Manager 2.0 — v5.2.5 Scheduler & Backup Fix

## Summary of Changes

This hotfix removes the contradictory offline backup rejections across the backend backup engine and scheduler, aligns default maintenance execution order so backups run **before** shutdown on running servers, skips online-only preparation steps when a server is already offline, and preserves full backward compatibility for existing saved `Stop → Backup` routines.

## Execution Sequences (Before vs. After)

### Running Server — Full Maintenance
- **Before (`v5.2.4`):** `BroadcastWarning → Stop → Backup (rejected offline!) → Update → Start → DinoWipe`
- **After (`v5.2.5`):** `BroadcastWarning → SaveWorld (coordinated) → Backup (verified) → Stop (graceful) → Update → Start → DinoWipe`
  - If `Backup` fails before `Stop`, `scheduled_maintenance()` returns `Err` immediately: the server stays **online**, and `Stop`/`Update`/`Start` do not run.

### Offline Server — Full Maintenance
- **Before (`v5.2.4`):** `Stop (skipped/ok) → Backup (rejected offline!) → Routine/Task failed`
- **After (`v5.2.5`):** `Backup (offline, no RCON/SaveWorld) → Update → Start → DinoWipe (only if started & RCON ready)`
  - Redundant warnings, `SaveWorld`, and `Stop` are skipped.

### Standalone Backup / Backup-Only Maintenance
- **Online:** `SaveWorld (coordinated) → Backup (verified)` (never stops or starts).
- **Offline:** `Backup (offline, zero RCON, zero SaveWorld, zero Start/Stop)`.

### Legacy Saved Routine (`SaveWorld → Stop → Backup → UpdateServer → Start`)
- Still deserializes cleanly and executes in the user's saved order.
- After `Stop` confirms process exit (`wait_until_stopped`), `Backup` executes through the offline backup path and succeeds with `backup_type = "auto"`.
- Standalone custom `{"type":"saveWorld"}` steps keep `skip_if_offline: false` and still return `"Cannot save world: server is offline."` when invoked on an offline server.
- Generated maintenance templates emit `{"type":"saveWorld","skipIfOffline":true}` so an already-offline server skips `SaveWorld` cleanly and proceeds to offline `Backup`.

## Modified Files

### Backend (Rust)
- `src-tauri/src/commands/backup.rs`
  - Removed the `backup_type == "auto"` offline rejection block.
  - Added `safety::is_restoring(server_id, false)` guard before `BackupLockGuard::try_acquire(server_id)`.
  - Preserved `backup_type = "auto"`, added `[Backup]` structured online/offline logs, wrapped DB insert + retention so DB failure preserves the verified `.zip` archive with an explicit error, and updated success notification copy for offline completion.
- `src-tauri/src/ase/commands/backup.rs`
  - Added `safety::is_restoring(server_id, true)` guard before `BackupLockGuard::try_acquire(-server_id)`.
  - Added `[Backup] ... engine=ASE` structured online/offline logs, preserved verified `.zip` archives on DB registration failure, and updated offline notification wording.
- `src-tauri/src/services/scheduler.rs`
  - Added `MaintenanceStep` enum and pure `build_maintenance_plan(initially_online, shutdown, backup, update, restart, dino_wipe)` covering all 64 flag/state combinations.
  - Added `run_coordinated_save()` delegating to `maintenance::save_server_world_coordinated()`.
  - Updated `scheduled_maintenance()` to execute the plan with `[Scheduler]` / `[Maintenance]` logs.
  - Removed `"Scheduled backup skipped because server is offline"` from `dispatch_profile_task()` `"backup" | "Backup"`. Unknown process-query errors still propagate via `maintenance::running(app, id, ase).await?`.
  - Kept `process_backup_policies()` online-only strictly at the policy layer with `log::debug!` skip.
  - Added `maintenance_plan_tests` unit tests including the full 64-combination invariant matrix.
- `src-tauri/src/services/routines.rs`
  - Extended `RoutineStep::SaveWorld` with optional `skip_if_offline: bool` (`#[serde(default, skip_serializing_if = "std::ops::Not::not")]`).
  - Added structured online/offline logging in `RoutineStep::Backup`.
  - Added `legacy_saveworld_and_skip_if_offline_flag_both_round_trip` unit test.
- `src-tauri/src/services/backup_service.rs`
  - Added `offline_auto_backup_extracts_intact_and_missing_source_preserves_prior_archive` verifying archive extraction, byte integrity, source preservation, prior archive survival on failure, and `.partial` cleanup.

### Frontend (TypeScript / React / i18n)
- `src/utils/routines.ts` — Updated `RoutineStep` union to include optional `skipIfOffline?: boolean` on `saveWorld`.
- `src/components/scheduler/RoutinesPanel.tsx` — Maintenance template emits `{ type: 'saveWorld', skipIfOffline: true }`, optional `backup`, `stop`, optional `updateServer`, `start`.
- `src/pages/Scheduler.tsx` — Reordered `executionSteps` to `1. Backup server → 2. Stop server → 3. Update → 4. Restart → 5. Dino wipe` (preserving checkbox IDs and `advancedBackup`/`advancedShutdown`/`advancedUpdate`/`advancedRestart` bindings) and updated daily recipe description.
- `src/ase/pages/ASEScheduler.tsx` — Reordered `chainSteps` to `1. Server backup → 2. Graceful shutdown → 3. SteamCMD update → 4. Auto-restart → 5. Post-boot dino wipe` and updated daily pipeline description.
- `src/i18n/locales/en.json` — Updated `ase.scheduler.chain.advancedBackup.{label,desc}` and `advancedShutdown.label`.
- `src/utils/__tests__/maintenanceOrdering.test.ts` [NEW] — Unit tests for the 4 maintenance template combinations and ASE chain label ordering.

### Version Metadata
- Bumped `5.2.4` → `5.2.5` in `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, and `src/version.json`.
