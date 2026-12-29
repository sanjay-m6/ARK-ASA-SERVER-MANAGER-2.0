# Performance & Runtime Validation Protocol — v5.2.4

> **Status:** **PENDING LIVE WINDOWS DEDICATED SERVER BENCHMARKS**
> No synthetic or fabricated performance numbers are recorded here. Automated tests and builds ran in this workspace; isolated live ASA/ASE game server benchmarks were not executed because no disposable live game server installation/player workload is attached to this environment.

## Verified Bundle Measurement

- **Frontend production build (`npm.cmd run build`, `v5.2.4`):**
  - `dist/assets/main-*.js`: `1,512.12 kB` (`457.64 kB` gzip) — preserves `v5.2.3`'s lazy-loaded locale savings vs `v5.2.0` (`~4.93 MB`).
  - Zero `trim_process_tree_working_set` / `SetProcessWorkingSetSize` / `EmptyWorkingSet` / `PROCESS_SET_QUOTA` calls remain in `src-tauri/src` or `src`.

## Reproducible Windows Comparison Test Plan (Disposable Test Server Only)

Compare **Baseline A (`v5.2.0`)**, **Baseline B (`v5.2.3`)**, and **Candidate C (`v5.2.4`)** on identical hardware, Windows build, map, mods, save copy, launch args, and workload:

### Metrics to Record (Windows PerfMon / Resource Monitor / WPR)
- **Manager:** Rust host Working Set, WebView2 Working Set, Private Committed Bytes, CPU %, Thread count, Handle count, Disk Reads/Writes/sec, UI latency.
- **Game Server (`ArkAscendedServer.exe` / `ShooterGameServer.exe`):** Working Set, Private Bytes, CPU %, **Hard Page Faults/sec (`Memory\Page Faults/sec` & `Process\Page Faults/sec`)**, Disk I/O throughput, RCON `ListPlayers` RTT, `SaveWorld` completion duration, unexpected exits/restarts, world progress persistence.

### Required Scenarios (Use Disposable Worlds Only)
1. Manager open with no server running (15m smoke).
2. Manager minimized / Eco Mode ON / system tray / Ultra-Low RAM Tray Mode with 1 running ASA server and 1 running ASE server.
3. 1 connected player creating identifiable structures/inventory progress → `SaveWorld` → minimize → enable Eco Mode → continue play (15m / 60m) → `SaveWorld` → backup → graceful shutdown → verify exit → restart → verify all saved progress intact and no older backup restored.
4. Stress: Toggle Eco Mode 100×, minimize/restore 100×, navigate Dashboard/Backups/Discord 100×, concurrent mock RCON status + slow response + save timeout.
5. Extended stability run (6h–24h) confirming flat handle count, zero ASM-triggered paging spikes, and zero false crash classifications.

### Acceptance Expectations
- `v5.2.4` eliminates the 5-second/3-minute hard page-fault spikes seen in `v5.2.3` on game server processes.
- Manager RAM in `v5.2.4` may be slightly higher than aggressively trimmed `v5.2.3` working sets because ASM no longer force-evicts memory via `SetProcessWorkingSetSize(-1, -1)`. Protecting server ticks and save integrity takes priority over cosmetic Task Manager WS numbers.
