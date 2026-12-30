# ARK Server Manager 2.0 — v5.2.5 Regression Test Report

## Executed Automated Tests

### Rust Backend (`cargo test --lib`)
- Executed natively on Windows without any manifest workaround (thanks to `src-tauri/build.rs` Common Controls v6 embedding from `83c12bb`).
- **Full suite run (`cargo test --lib`):** `195 passed; 1 failed; 1 ignored; 0 measured; 0 filtered out` (finished in `8.81s`).
  - Sole failure under parallel load: `utils::single_instance::tests::secondary_instance_focuses_primary_and_exits_and_recovers_stale_record` (panicked at `src/utils/single_instance.rs:442`, untouched file — synchronous assertion racing an async loopback focus callback).
  - **Isolated rerun (`cargo test --lib utils::single_instance::tests::secondary_instance_focuses_primary_and_exits_and_recovers_stale_record`):** `1 passed; 0 failed; 196 filtered out` (`0.33s`).
  - **Ignored:** `commands::server::maintenance::shutdown_tests::slow_world_save_and_minute_long_exit` (pre-existing `#[ignore]`, takes ~80 seconds).
- **New `v5.2.5` Rust tests (all `ok`):**
  1. `services::backup_service::tests::offline_auto_backup_extracts_intact_and_missing_source_preserves_prior_archive` — creates an offline `BackupType::Auto` archive, extracts it into a separate temp directory, compares world/config bytes, confirms source files stay untouched, confirms missing source fails cleanly without deleting the prior valid archive or leaving `.partial` artifacts.
  2. `services::routines::tests::legacy_saveworld_and_skip_if_offline_flag_both_round_trip` — confirms legacy `{"type":"saveWorld"}` parses as `skip_if_offline: false` and serializes back identically, `{"type":"saveWorld","skipIfOffline":true}` parses as `true`, and legacy `Stop → Backup` routines deserialize without reordering.
  3. `services::scheduler::maintenance_plan_tests::maintenance_plan_runs_backup_before_stop_online_and_skips_online_steps_offline` — verifies running full maintenance (`BroadcastWarning → SaveWorld → Backup → Stop → Update → Start → DinoWipe`), offline full maintenance (`Backup → Update → Start → DinoWipe`), backup-only online/offline, update-only offline, shutdown-only offline, dino-wipe-only offline no-op, and dino-wipe-only online.
  4. `services::scheduler::maintenance_plan_tests::maintenance_plan_matrix_invariants_hold_for_all_64_combinations` — checks all 64 `(online, shutdown, backup, update, restart, dino_wipe)` combinations for: backup iff enabled, backup strictly before stop, zero `BroadcastWarning`/`SaveWorld`/`Stop` offline, update iff enabled, start iff restart, update before start, and backup-only never stopping or starting.
- **Inherited `v5.2.4` tests (all `ok`):** `lifecycle_coordinator`, `commands::system`, `services::guardian`, `commands::server::maintenance`, `services::scheduler::failed_saveworld_stops_dependent_work`, `startup::tests`, `services::process_manager::tests`, `services::steamcmd::tests`, etc.

### Rust Target Check & Release Compilation
- `cargo check --all-targets`: **PASS** (exit `0`, `Finished 'dev' profile in 21.01s`).
- `cargo build --release --locked` (default `[profile.release]`: `opt-level=3`, `lto="thin"`, `codegen-units=1`): **BLOCKED BY HOST RAM** (`rustc-LLVM ERROR: out of memory`, exit `0xc0000409`; host reported `5,710 MB` free RAM / `6,538 MB` free commit).
- `cargo rustc --release --locked --lib -- -C codegen-units=16 -C lto=off` (no `Cargo.toml` change): **PASS** (exit `0`, `Finished 'release' profile [optimized] target(s) in 5m 56s`). Full `thin-LTO` `.exe`/installer build should be completed on CI or a higher-RAM host.

### Frontend Validation (Vitest, TypeScript, Vite)
- `npm.cmd run test`: **PASS** — `Test Files 20 passed (20)`, `Tests 105 passed (105)`.
  - New file: `src/utils/__tests__/maintenanceOrdering.test.ts` (2 tests: all 4 maintenance template combinations + ASE `en.json` chain label ordering `1..5`).
  - **Honesty note:** `maintenanceOrdering.test.ts` validates a mirrored builder function and the real `en.json` translation keys rather than importing a helper exported directly from `RoutinesPanel.tsx`.
- `npx.cmd tsc --noEmit`: **PASS** (0 errors).
- `npm.cmd run build`: **PASS** (`14.55s`, main bundle `dist/assets/main-COekeK5i.js` `1,512.13 kB` / `457.63 kB` gzip).

### Static Hygiene Verification
- `git grep -n -E 'Server is offline\. Automated backup skipped|Scheduled backup skipped because server is offline|trim_process_tree_working_set|SetProcessWorkingSetSize|EmptyWorkingSet' -- src-tauri/src src`:
  - **0 matches** for both offline backup rejection messages.
  - **0 code matches** for `trim_process_tree_working_set`, `SetProcessWorkingSetSize`, or `EmptyWorkingSet` (only a doc comment at `src-tauri/src/commands/system.rs:454`).

## Coverage Gaps & Pre-Existing Tooling Notes

- **Not automated end-to-end in unit tests:** Live Tauri `AppHandle` + SQLite + RCON + SteamCMD orchestration tests (real `create_backup` / `create_archive` DB insert failure injection, real `Stop → Backup` routine execution against a live server process, live disk-full / permission-denied OS errors, live Eco Mode + minimized window scheduled maintenance). These require disposable Windows test servers — see `RELEASE_CHECKLIST.md`.
- **Pre-existing repo debt (unchanged from `v5.2.4`, not introduced by `v5.2.5`):**
  - `eslint src`, `cargo fmt --all -- --check`, and `cargo clippy --all-targets -- -D warnings` have pre-existing issues in untouched files (measured in `v5.2.4` as 389 lint errors / 84 warnings, formatting diffs + 10 rustfmt trailing-whitespace errors, and 202 clippy errors). Not re-run broadly for `v5.2.5` to avoid clutter; no new warnings were reported on the modified Rust targets.
  - `utils::single_instance::tests::secondary_instance_focuses_primary_and_exits_and_recovers_stale_record` is timing-sensitive under parallel load (passed in isolation).
