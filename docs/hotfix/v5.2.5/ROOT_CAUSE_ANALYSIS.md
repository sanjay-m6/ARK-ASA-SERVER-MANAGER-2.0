# ARK Server Manager 2.0 — v5.2.5 Root Cause Analysis

- **Baseline commit:** `5a5a5c7` (`v5.2.4` on `main`)
- **Target hotfix:** `v5.2.5`
- **Reported error (screenshot):**
  ```
  Routine Failed: Maintenance (03:00)
  Routine 'Maintenance (03:00)' failed: Step 4 (backup): Server is offline. Automated backup skipped.
  ```
- **Priority:** P0 — Critical automation and backup failure (ASA & ASE)

## Confirmed Root Causes

| ID | Classification | File | Function / Area | Root Cause | Evidence / Status |
|---|---|---|---|---|---|
| **ASM-525-001** | CONFIRMED | `src-tauri/src/commands/backup.rs` | `create_backup()` (prev. L85–L103) | Rejected `backup_type.to_lowercase() == "auto"` whenever `!is_online` with `"Server is offline. Automated backup skipped."` | Removed. Exact match to user screenshot error. |
| **ASM-525-002** | CONFIRMED | `src-tauri/src/services/scheduler.rs` | `dispatch_profile_task()` (prev. L1247–L1250) | `"backup" \| "Backup"` branch rejected offline servers with `"Scheduled backup skipped because server is offline"` | Removed. Routed to `run_coordinated_save()` when online, direct `backup_profile()` when offline. |
| **ASM-525-003** | CONFIRMED | `src-tauri/src/services/scheduler.rs` | `scheduled_maintenance()` (prev. L1181–L1207) | Ran `stop_profile()` **before** `backup_profile()`, forcing the server offline right before automated backup ran. Also called `checked_rcon("SaveWorld")` on backup-only tasks without verifying online status first. | Fixed via `build_maintenance_plan()` + `run_coordinated_save()`. |
| **ASM-525-004** | CONFIRMED | `src/components/scheduler/RoutinesPanel.tsx` | `TemplateWizard` Maintenance template (prev. L853–L861) | Generated `{ type: 'saveWorld' }, { type: 'stop' }, ...(withBackup ? [{ type: 'backup' }] : []), ...` putting `stop` before `backup` and making `saveWorld` abort offline maintenance. | Fixed to emit `{ type: 'saveWorld', skipIfOffline: true }`, optional `backup`, `stop`, optional `updateServer`, `start`. |
| **ASM-525-005** | CONFIRMED | `src-tauri/src/services/routines.rs` | `RoutineStep::SaveWorld` (prev. L495–L498) | Unconditionally returned `Err("Cannot save world: server is offline.")`, aborting generated maintenance routines on already-offline servers before reaching `backup`. | Fixed with opt-in `skip_if_offline: bool` (`#[serde(default, skip_serializing_if = "std::ops::Not::not")]`). Standalone/legacy `{"type":"saveWorld"}` stays strict. |
| **ASM-525-006** | CONFIRMED | `src/pages/Scheduler.tsx`, `src/ase/pages/ASEScheduler.tsx`, `src/i18n/locales/en.json` | Advanced Loop step order & daily pipeline descriptions | Displayed `1. Graceful Shutdown → 2. Server Backup` even though backup must precede shutdown on running servers. | Reordered UI labels and step order to `1. Server Backup → 2. Graceful Shutdown` while keeping stored option keys (`advancedBackup`, `advancedShutdown`, `advancedUpdate`, `advancedRestart`) unchanged. |

## Additional Safeguards Audited

- **Restore overlap protection (`ASM-525-007`, hardened):** Added `safety::is_restoring(server_id, is_ase)` checks before acquiring `BackupLockGuard` in both `src-tauri/src/commands/backup.rs` and `src-tauri/src/ase/commands/backup.rs`.
- **DB registration partial-failure archive preservation (`ASM-525-008`, hardened):** Both ASA and ASE backup commands now wrap `INSERT` + retention in a result block; if DB registration fails after `BackupService::create_at()` verifies the archive, the verified `.zip` is preserved and an explicit partial-failure error naming the path is returned.
- **Periodic online-only policy separation (`process_backup_policies()`):** Kept intentionally online-only strictly at the policy layer (`log::debug!` skip, no failure notification, no DB schema change). Explicit scheduled, routine, maintenance, pre-update, pre-wipe, and manual backups bypass this policy layer.
- **No unnecessary DB migration:** Legacy JSON routines (`{"type":"saveWorld"}` and `Stop → Backup` sequences) deserialize and run unchanged without altering scheduler tables, cron expressions, task IDs, or user-defined custom ordering.
- **Archive engine (`BackupService::create_at()`):** Already had no online/RCON requirement; writes to `.partial`, verifies manifest/hashes/categories before renaming, and removes `.partial` on failure.
- **`v5.2.4` memory isolation preserved:** No changes were made to `commands/system.rs`, `lib.rs`, `startup.rs`, `guardian.rs`, or `lifecycle_coordinator.rs`; recursive working-set trimming remains completely absent.

## Unchanged / Pre-existing Policies Noted

- `src-tauri/src/services/scheduler.rs` (`mod update` branch around L981–L995) still performs `stop_profile` → `create_backup(..., "pre-update", None)` → `start_profile` (with fallback restore on failed start); the offline `pre-update` backup now succeeds cleanly.
- `RoutinesPanel.tsx` event/shutdown templates (`L848`, `L882`, `L886`) contain no backup step and were left unchanged.
- `run_coordinated_save()` logs a warning and continues on `SaveEvidenceOutcome::CompletionUnknown`, while returning `Err` and aborting dependent steps on `SaveEvidenceOutcome::TimedOut`.
