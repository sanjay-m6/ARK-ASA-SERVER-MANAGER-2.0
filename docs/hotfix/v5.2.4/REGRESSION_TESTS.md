# Regression Tests — ARK Server Manager 2.0 v5.2.4

## Rust Unit & Regression Suite

Executed via `cargo test --lib --no-run` + running the compiled test binary with an embedded `Microsoft.Windows.Common-Controls` `6.0.0.0` manifest in a disposable `%TEMP%` copy (required on Windows MSVC because `tauri-plugin-dialog`/`rfd` imports `TaskDialogIndirect`, which only lives in Common Controls v6, while `tauri_build` embeds the manifest in the bin target rather than the lib test harness).

- **Result:** `192 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out` (`3.87s`)
- **Ignored test:** `commands::server::maintenance::shutdown_tests::slow_world_save_and_minute_long_exit` (`takes about 80 seconds` — pre-existing wall-clock simulation).

### Coverage Mapping (New / Extended Tests)

| ID Group | Test Function | File | What It Verifies |
| :--- | :--- | :--- | :--- |
| MEM-001..010 | `memory_cleanup_is_repeatable_and_leaves_child_processes_alive` | `src-tauri/src/commands/system.rs` | Repeatable PID-less app cache cleanup resets internal TTLs and leaves a spawned disposable child process running untouched. |
| ECO-001..006 | `eco_mode_transitions_are_idempotent_and_persist_round_trip` | `src-tauri/src/commands/system.rs` | Idempotent enable/disable, rapid `ON → OFF → ON → OFF → ON` toggling with monotonic generation tracking, SQLite round-trip restore, lock-free policy cache sync. |
| PROC-001..003 | `pid_probe_separates_query_unavailable_from_exit_and_detects_reuse` | `src-tauri/src/services/lifecycle_coordinator.rs` | Distinguishes `ConfirmedExited` vs `QueryUnavailable` vs `IdentityMismatch` (PID reuse via `start_time`) vs `Running`. |
| GUARD-001..008 | `guardian_skips_recovery_during_stop_backup_restore_update_or_lifecycle_op`, `guardian_recovery_flight_guard_prevents_overlap_and_releases_on_drop` | `src-tauri/src/services/guardian.rs` | Blocks recovery during stop/update/backup/restore/lifecycle op; prevents overlapping recovery tasks while isolating ASA (`+id`) vs ASE (`-id`); verifies release on drop. |
| SAVE-001..006 | `duplicate_saveworld_requests_are_coalesced`, `save_evidence_never_fabricates_success_without_disk_or_log_proof`, `save_evidence_detects_world_file_change_and_stabilization`, `save_evidence_detects_log_completion_and_handles_large_world_duration`, `mutating_save_file_past_deadline_reports_timed_out_not_completed`, `rcon_saveworld_ack_without_disk_baseline_reports_completion_unknown` | `src-tauri/src/services/lifecycle_coordinator.rs`, `src-tauri/src/commands/server/maintenance/shutdown_tests.rs` | Deduplicates `SaveWorld`, requires disk delta + stabilization or log completion line, reports `CompletionUnknown` on ack-only RCON, reports `TimedOut` when save keeps mutating. |
| ASYNC-001..003 | `operation_guard_blocks_conflicts_isolates_engines_and_releases_on_drop`, `cancelled_task_releases_operation_guard`, `slow_save_on_server_a_does_not_block_server_b` | `src-tauri/src/services/lifecycle_coordinator.rs` | Blocks conflicting ops, isolates engines, releases guard on task abort/drop, Server A slow op never blocks Server B. |
| DIAG | `diagnostic_redaction_strips_credentials` | `src-tauri/src/services/lifecycle_coordinator.rs` | Redacts `password=` / `bot_token=` credential patterns from structured logs. |
| WEBVIEW | `splash_and_main_share_identical_browser_args` | `src-tauri/src/startup.rs` | Confirms `splash`, `main`, and `DEFAULT_BROWSER_ARGS` match and `--max-old-space-size=128` is removed. |

## Frontend Vitest Suite

- **Command:** `npm.cmd run test`
- **Result:** `19 passed (19)` files, `103 passed (103)` tests.
- **New test file:** `src/stores/__tests__/ecoModeAndLifecycle.test.ts` (3 tests):
  - Verifies `getEcoModeState`, `toggleEcoMode`, and PID-less `optimizeMemory` IPC invocations.
  - Verifies duplicate concurrent operation blocking, cross-server isolation (`#12` vs `#99`), failure clearing busy state to `'failed'` and allowing retry.
  - Verifies `LogBuffer` bounds bursts (5,000 lines capped to 200 most recent entries).

## Type Check, Lint & Formatting Checks

- `npx.cmd tsc --noEmit`: **PASS** (0 errors).
- `npm.cmd run build`: **PASS** (`v5.2.4` built cleanly; `main` chunk `1,512.12 kB` / `457.64 kB` gzip).
- `npm.cmd run lint` (`eslint src`): **Pre-existing issues** — 473 problems (389 errors, 84 warnings across untouched repository files; 0 errors in `ecoModeAndLifecycle.test.ts` and `AppLayout.tsx`). Not mass-refactored to keep hotfix minimal.
- `cargo fmt --all -- --check`: **Pre-existing formatting diffs** across untouched files (and 10 internal rustfmt trailing-whitespace errors in untouched files). Not mass-reformatted to keep diff focused.
- `cargo clippy --all-targets -- -D warnings`: **Pre-existing lints** — 202 errors in untouched repository files. The one clippy hint on code touched by this hotfix (`WindowEvent::Destroyed` collapsible match guard in `lib.rs`) was resolved.

## Static Symbol Verification

`git grep -n -E 'trim_process_tree_working_set|SetProcessWorkingSetSize|EmptyWorkingSet|PROCESS_SET_QUOTA' -- src-tauri/src src` returned **0 matches**.
