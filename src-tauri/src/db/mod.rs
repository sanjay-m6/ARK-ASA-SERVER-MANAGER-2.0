use rusqlite::{Connection, Result};
use std::path::PathBuf;
use std::sync::Mutex;

pub mod repositories;

pub struct Database {
    conn: Mutex<Connection>,
}

impl Database {
    pub fn conn(&self) -> &Mutex<Connection> {
        &self.conn
    }

    pub fn with_conn<F, R>(&self, f: F) -> crate::error::AppResult<R>
    where
        F: FnOnce(&Connection) -> crate::error::AppResult<R>,
    {
        let conn = self.conn.lock().map_err(|e| crate::error::AppError::Lock(e.to_string()))?;
        f(&conn)
    }

    pub fn with_conn_mut<F, R>(&self, f: F) -> crate::error::AppResult<R>
    where
        F: FnOnce(&mut Connection) -> crate::error::AppResult<R>,
    {
        let mut conn = self.conn.lock().map_err(|e| crate::error::AppError::Lock(e.to_string()))?;
        f(&mut conn)
    }
    pub fn new(db_path: PathBuf) -> Result<Self> {
        let mut conn = Connection::open(db_path)?;

        // Enable Write-Ahead Logging (WAL) for concurrency
        // Note: PRAGMA journal_mode returns the new mode (e.g. "wal"), so execute() fails.
        // We use pragma_update or query_row to handle this.
        let _mode: String = conn.query_row("PRAGMA journal_mode = WAL", [], |row| row.get(0))?;

        // Set synchronous mode to NORMAL (faster in WAL mode)
        conn.pragma_update(None, "synchronous", "NORMAL")?;

        // Set busy timeout to 5 seconds to handle potential locks gracefully
        conn.pragma_update(None, "busy_timeout", 5000)?;

        // Cap SQLite page cache to 2 MB to keep RAM low while avoiding forced temp-file spills
        // that could contend with world saves and backups on disk.
        conn.pragma_update(None, "cache_size", -2000)?;
        conn.pragma_update(None, "temp_store", "DEFAULT")?;

        // Enable foreign keys
        conn.execute("PRAGMA foreign_keys = ON", [])?;

        // Initialize schema
        Self::init_schema(&mut conn)?;

        // Clean up any corrupt or dummy mods (like mod ID '0' or empty strings) from the database
        if let Err(e) = conn.execute("DELETE FROM mods WHERE mod_id = '0' OR TRIM(mod_id) = ''", []) {
            println!("⚠️ Database cleanup warning: failed to purge invalid mods: {}", e);
        }

        // Clean up rogue non-ASA/Minecraft mods (e.g. Mongoland 960144, 982315, 980421)
        // and invalid legacy Forglar IDs (947113, 945244, 952876) from the database.
        if let Err(e) = conn.execute(
            "DELETE FROM mods WHERE mod_id IN ('960144', '982315', '980421', '947113', '945244', '952876') OR LOWER(name) LIKE '%mongoland%'",
            [],
        ) {
            println!("⚠️ Database cleanup warning: failed to purge rogue/invalid mods: {}", e);
        }

        // Clean up rogue/invalid mod IDs from servers table custom_args without mangling valid IDs
        if let Ok(mut stmt) = conn.prepare(
            "SELECT id, custom_args FROM servers WHERE \
             custom_args LIKE '%960144%' OR custom_args LIKE '%982315%' OR custom_args LIKE '%980421%' \
             OR custom_args LIKE '%947113%' OR custom_args LIKE '%945244%' OR custom_args LIKE '%952876%'",
        ) {
            let rows: Vec<(i64, String)> = stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                .map(|mapped| mapped.filter_map(Result::ok).collect())
                .unwrap_or_default();
            for (sid, cargs) in rows {
                let cleaned = sanitize_rogue_mod_args(&cargs);
                if cleaned != cargs.trim() {
                    let _ = conn.execute(
                        "UPDATE servers SET custom_args = ?1 WHERE id = ?2",
                        rusqlite::params![cleaned, sid],
                    );
                }
            }
        }

        Ok(Database {
            conn: Mutex::new(conn),
        })
    }

    fn init_schema(conn: &mut Connection) -> Result<()> {
        let schema = include_str!("schema.sql");
        conn.execute_batch(schema)?;

        let migrations = include_str!("migrations.sql");
        conn.execute_batch(migrations)?;

        // Run migrations for existing databases
        Self::run_migrations(conn)?;

        // Initialize Advanced Config tables
        // Initialize Advanced Config tables
        crate::services::advanced_config::AdvancedConfigService::init_tables(conn)?;

        // Run status check migration (to allow 'online' status)
        Self::run_status_migration(conn)?;

        // Run scheduler migration (v2) to allow AutoUpdateMods
        Self::run_tasks_migration_v2(conn)?;

        // Run scheduler migration (v3) to add task_name
        Self::run_tasks_migration_v3(conn)?;

        // Run schema repair (restore missing columns if previous run faulty)
        Self::run_schema_repair(conn)?;

        // Run scheduler settings migration (advanced fields)
        Self::run_scheduler_migration(conn)?;

        // Run settings migration (defaults)
        Self::run_settings_migration(conn)?;

        Self::run_hardware_allocation_migration(conn)?;

        // ASE Module tables
        Self::run_ase_migration(conn)?;

        // Backup system migrations
        Self::run_backup_system_migration(conn)?;

        // Fix accidental ShooterGame install paths
        Self::run_install_path_migration(conn)?;

        // Boost Profiles migrations
        Self::run_boost_profiles_migration(conn)?;

        // Plugin manager per-server state
        Self::run_plugin_migration(conn)?;

        // api_loader_enabled column for servers table
        Self::run_api_loader_enabled_migration(conn)?;

        // Mod thumbnail migration
        Self::run_mods_thumbnail_migration(conn)?;

        // Mod last_updated migration
        Self::run_mods_last_updated_migration(conn)?;

        // Cross-computer cluster linking (cluster_id_string column)
        Self::run_cluster_id_string_migration(conn)?;

        // Discord player links table migration
        Self::run_discord_player_links_migration(conn)?;

        // Discord audit log and pending actions migrations
        Self::run_discord_audit_log_migration(conn)?;
        Self::run_discord_pending_actions_migration(conn)?;
        Self::run_discord_bridge_config_migration(conn)?;
        Self::run_discord_rate_limits_migration(conn)?;

        // Mod Watchdog Settings table migration
        Self::run_mod_watchdog_migration(conn)?;

        // Servers table process_id migration
        Self::run_servers_process_id_migration(conn)?;

        // Official maps cache migration
        Self::run_official_maps_migration(conn)?;

        // Global notifications and scheduled reminders migration
        Self::run_notifications_migration(conn)?;

        Ok(())
    }

    fn run_discord_bridge_config_migration(conn: &Connection) -> Result<()> {
        crate::commands::discord::ensure_discord_bridge_table_schema(conn, false)?;
        crate::commands::discord::ensure_discord_bridge_table_schema(conn, true)?;

        // Repair any corrupted rows marked enabled without a bot token
        let _ = conn.execute(
            "UPDATE discord_bridge_config SET enabled = 0 WHERE enabled = 1 AND TRIM(COALESCE(bot_token, '')) = ''",
            [],
        );
        let _ = conn.execute(
            "UPDATE ase_discord_bridge_config SET enabled = 0 WHERE enabled = 1 AND TRIM(COALESCE(bot_token, '')) = ''",
            [],
        );

        Ok(())
    }

    fn run_discord_rate_limits_migration(conn: &Connection) -> Result<()> {
        conn.execute(
            "CREATE TABLE IF NOT EXISTS discord_rate_limits (
                cluster_id INTEGER PRIMARY KEY,
                max_messages_per_window INTEGER DEFAULT 5,
                window_seconds INTEGER DEFAULT 10,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (cluster_id) REFERENCES clusters(id) ON DELETE CASCADE
            )",
            [],
        )?;
        Ok(())
    }

    fn run_discord_player_links_migration(conn: &Connection) -> Result<()> {
        conn.execute(
            "CREATE TABLE IF NOT EXISTS discord_player_links (
                discord_user_id TEXT PRIMARY KEY,
                guild_id TEXT DEFAULT '',
                steam_id TEXT NOT NULL,
                eos_id TEXT DEFAULT '',
                player_name TEXT,
                cluster_id INTEGER DEFAULT 0,
                linked_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                verified INTEGER DEFAULT 1,
                last_verified_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )",
            [],
        )?;

        // If table previously existed without guild_id or eos_id or last_verified_at, alter it safely
        let mut stmt = conn.prepare("PRAGMA table_info(discord_player_links)")?;
        let columns: Vec<String> = stmt
            .query_map([], |row| row.get::<_, String>(1))?
            .filter_map(|r| r.ok())
            .collect();

        if !columns.contains(&"guild_id".to_string()) {
            let _ = conn.execute("ALTER TABLE discord_player_links ADD COLUMN guild_id TEXT DEFAULT ''", []);
        }
        if !columns.contains(&"eos_id".to_string()) {
            let _ = conn.execute("ALTER TABLE discord_player_links ADD COLUMN eos_id TEXT DEFAULT ''", []);
        }
        if !columns.contains(&"last_verified_at".to_string()) {
            let _ = conn.execute("ALTER TABLE discord_player_links ADD COLUMN last_verified_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP", []);
        }

        Ok(())
    }

    fn run_discord_audit_log_migration(conn: &Connection) -> Result<()> {
        conn.execute(
            "CREATE TABLE IF NOT EXISTS discord_audit_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                guild_id TEXT NOT NULL,
                discord_user_id TEXT NOT NULL,
                server_id INTEGER,
                action TEXT NOT NULL,
                target TEXT,
                status TEXT NOT NULL,
                reason TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                metadata_json TEXT
            )",
            [],
        )?;
        Ok(())
    }

    fn run_discord_pending_actions_migration(conn: &Connection) -> Result<()> {
        conn.execute(
            "CREATE TABLE IF NOT EXISTS discord_pending_actions (
                id TEXT PRIMARY KEY,
                action_type TEXT NOT NULL,
                guild_id TEXT NOT NULL,
                discord_user_id TEXT NOT NULL,
                server_id INTEGER,
                payload_json TEXT,
                expires_at TIMESTAMP NOT NULL,
                status TEXT NOT NULL DEFAULT 'pending',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )",
            [],
        )?;
        Ok(())
    }

    fn run_cluster_id_string_migration(conn: &Connection) -> Result<()> {
        let mut stmt = conn.prepare("PRAGMA table_info(clusters)")?;
        let columns: Vec<String> = stmt
            .query_map([], |row| row.get::<_, String>(1))?
            .filter_map(|r| r.ok())
            .collect();

        if !columns.contains(&"cluster_id_string".to_string()) {
            println!("📦 Migration: Adding cluster_id_string column to clusters table");
            conn.execute(
                "ALTER TABLE clusters ADD COLUMN cluster_id_string TEXT",
                [],
            )?;
        }

        Ok(())
    }

    fn run_install_path_migration(conn: &Connection) -> Result<()> {
        let mut stmt = conn.prepare("SELECT id, install_path FROM servers")?;
        let servers: Vec<(i64, String)> = stmt
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .filter_map(|r| r.ok())
            .collect();

        for (id, path_str) in servers {
            let path = PathBuf::from(&path_str);
            if path.file_name() == Some(std::ffi::OsStr::new("ShooterGame")) {
                println!("📦 Migration: Fixing nested ShooterGame path for server {}", id);
                if let Some(parent) = path.parent() {
                    let sanitized = parent.to_string_lossy().to_string();
                    let _ = conn.execute("UPDATE servers SET install_path = ?1 WHERE id = ?2", rusqlite::params![sanitized, id]);
                }
            }
        }
        Ok(())
    }

    fn run_backup_system_migration(conn: &Connection) -> Result<()> {
        let mut stmt = conn.prepare("PRAGMA table_info(backups)")?;
        let columns: Vec<String> = stmt
            .query_map([], |row| row.get::<_, String>(1))?
            .filter_map(|r| r.ok())
            .collect();

        if !columns.contains(&"label".to_string()) {
            println!("📦 Migration: Adding 'label' to backups");
            conn.execute("ALTER TABLE backups ADD COLUMN label TEXT", [])?;
        }
        if !columns.contains(&"notes".to_string()) {
            println!("📦 Migration: Adding 'notes' to backups");
            conn.execute("ALTER TABLE backups ADD COLUMN notes TEXT", [])?;
        }
        if !columns.contains(&"is_protected".to_string()) {
            println!("📦 Migration: Adding 'is_protected' to backups");
            conn.execute("ALTER TABLE backups ADD COLUMN is_protected INTEGER DEFAULT 0", [])?;
        }
        if !columns.contains(&"status".to_string()) {
            println!("📦 Migration: Adding 'status' to backups");
            conn.execute("ALTER TABLE backups ADD COLUMN status TEXT DEFAULT 'completed'", [])?;
        }
        if !columns.contains(&"hash".to_string()) {
            println!("📦 Migration: Adding 'hash' to backups");
            conn.execute("ALTER TABLE backups ADD COLUMN hash TEXT", [])?;
        }


        // Older CHECK constraints reject pre-wipe. Rebuild transactionally using the
        // existing definition to preserve deployment-specific columns and indexes.
        let definition: String = conn.query_row(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name='backups'", [], |r| r.get(0)
        )?;
        if !definition.contains("'pre-wipe'") && definition.contains("'pre-restart'") {
            let tx = conn.unchecked_transaction()?;
            let extras = {
                let mut stmt = tx.prepare("SELECT sql FROM sqlite_master WHERE tbl_name='backups' AND type IN ('index','trigger') AND sql IS NOT NULL")?;
                let values = stmt.query_map([], |r| r.get::<_,String>(0))?.collect::<Result<Vec<_>>>()?;
                values
            };
            let (_, columns_sql) = definition.split_once('(').ok_or(rusqlite::Error::InvalidQuery)?;
            let new_sql = columns_sql.replacen("'pre-restart'", "'pre-restart','pre-wipe','pre_wipe'", 1);
            tx.execute_batch(&format!("CREATE TABLE backups_with_wipe ({new_sql};
                INSERT INTO backups_with_wipe SELECT * FROM backups;
                DROP TABLE backups;
                ALTER TABLE backups_with_wipe RENAME TO backups;"))?;
            for sql in extras { tx.execute_batch(&sql)?; }
            tx.commit()?;
        }
        for (name, ty) in [("hash","TEXT"),("backup_type","TEXT NOT NULL DEFAULT 'manual'"),("is_protected","INTEGER NOT NULL DEFAULT 0")] {
            let exists: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_info('ase_backups') WHERE name=?1)", [name], |r| r.get(0))?;
            if !exists {
                conn.execute(&format!("ALTER TABLE ase_backups ADD COLUMN {name} {ty}"), [])?;
            }
        }

        let mut stmt_bp = conn.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='backup_policies'")?;
        let table_exists = stmt_bp.exists([])?;
        
        if !table_exists {
            println!("📦 Migration: Creating backup_policies table");
            conn.execute(
                "CREATE TABLE IF NOT EXISTS backup_policies (
                    server_id INTEGER PRIMARY KEY,
                    enabled BOOLEAN DEFAULT 0,
                    interval_hours INTEGER DEFAULT 24,
                    retention_days INTEGER DEFAULT 7,
                    retention_count INTEGER DEFAULT 10,
                    storage_quota_gb REAL DEFAULT 50.0,
                    backup_before_update BOOLEAN DEFAULT 1,
                    backup_before_restart BOOLEAN DEFAULT 1,
                    compression_enabled BOOLEAN DEFAULT 1,
                    cloud_sync_enabled BOOLEAN DEFAULT 0,
                    discord_webhook TEXT,
                    custom_backup_dir TEXT,
                    FOREIGN KEY(server_id) REFERENCES servers(id) ON DELETE CASCADE
                )",
                [],
            )?;
        } else {
            // Migrate existing table: add custom_backup_dir if missing
            let has_custom_backup_dir = {
                let mut cols_stmt = conn.prepare("PRAGMA table_info(backup_policies)")?;
                let mut rows = cols_stmt.query([])?;
                let mut found = false;
                while let Some(row) = rows.next()? {
                    let col_name: String = row.get(1)?;
                    if col_name == "custom_backup_dir" {
                        found = true;
                        break;
                    }
                }
                found
            };
            if !has_custom_backup_dir {
                println!("📦 Migration: Adding 'custom_backup_dir' to backup_policies");
                conn.execute("ALTER TABLE backup_policies ADD COLUMN custom_backup_dir TEXT", [])?;
            }
        }

        Ok(())
    }

    fn run_settings_migration(conn: &Connection) -> Result<()> {
        let startup_timeout = Self::get_setting_static(conn, "startup_timeout")?;
        if startup_timeout.is_none() {
            println!("📦 Migration: Setting default 'startup_timeout' to 1800s");
            Self::set_setting_static(conn, "startup_timeout", "1800")?;
        }

        let defaults = [
            ("global_auto_start_enabled", "false"),
            ("global_boot_delay", "0"),
            ("start_minimized_to_tray", "false"),
            ("silent_headless_startup", "false"),
            ("windows_startup_shortcut", "false"),
            ("loop_prevention_max_crashes", "3"),
            ("loop_prevention_time_window_mins", "15"),
            ("notif_global_enabled", "true"),
            ("notif_native_os_enabled", "true"),
            ("notif_tray_only", "false"),
            ("notif_in_app_enabled", "true"),
            ("notif_sound_enabled", "true"),
            ("notif_cat_crashes", "true"),
            ("notif_cat_lifecycle", "true"),
            ("notif_cat_backups", "true"),
            ("notif_cat_updates", "true"),
            ("notif_cat_reminders", "true"),
            ("notif_daily_summary_enabled", "true"),
            ("notif_daily_summary_time", "09:00"),
            ("notif_daily_summary_last_sent_date", ""),
            ("notif_quiet_hours_enabled", "false"),
            ("notif_quiet_hours_start", "23:00"),
            ("notif_quiet_hours_end", "07:00"),
        ];

        for &(key, val) in &defaults {
            if Self::get_setting_static(conn, key)?.is_none() {
                println!("📦 Migration: Setting default '{}' to '{}'", key, val);
                Self::set_setting_static(conn, key, val)?;
            }
        }

        Ok(())
    }

    fn run_hardware_allocation_migration(conn: &Connection) -> Result<()> {
        let mut stmt = conn.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='hardware_allocation'")?;
        let table_exists = stmt.exists([])?;

        if !table_exists {
            println!("📦 Migration: Creating hardware_allocation table (ASA + ASE scoped)");
            conn.execute_batch(
                "CREATE TABLE IF NOT EXISTS hardware_allocation (
                    server_id INTEGER NOT NULL,
                    server_type TEXT NOT NULL DEFAULT 'ASA',
                    use_all_cores INTEGER DEFAULT 1,
                    cpu_affinity TEXT,
                    process_priority TEXT DEFAULT 'Normal',
                    PRIMARY KEY(server_id, server_type)
                );",
            )?;
            return Ok(());
        }

        // Upgrade legacy table that used `server_id INTEGER PRIMARY KEY REFERENCES servers(id)`
        let mut col_stmt = conn.prepare("PRAGMA table_info(hardware_allocation)")?;
        let has_server_type = col_stmt
            .query_map([], |row| row.get::<_, String>(1))?
            .filter_map(|r| r.ok())
            .any(|name| name == "server_type");

        if !has_server_type {
            println!("📦 Migration: Upgrading hardware_allocation to composite (server_id, server_type) PK...");
            conn.execute_batch(
                "PRAGMA foreign_keys = OFF;
                BEGIN TRANSACTION;
                CREATE TABLE hardware_allocation_v2 (
                    server_id INTEGER NOT NULL,
                    server_type TEXT NOT NULL DEFAULT 'ASA',
                    use_all_cores INTEGER DEFAULT 1,
                    cpu_affinity TEXT,
                    process_priority TEXT DEFAULT 'Normal',
                    PRIMARY KEY(server_id, server_type)
                );
                INSERT OR IGNORE INTO hardware_allocation_v2 (server_id, server_type, use_all_cores, cpu_affinity, process_priority)
                    SELECT server_id, 'ASA', use_all_cores, cpu_affinity, process_priority FROM hardware_allocation;
                DROP TABLE hardware_allocation;
                ALTER TABLE hardware_allocation_v2 RENAME TO hardware_allocation;
                COMMIT;
                PRAGMA foreign_keys = ON;",
            )?;
        }
        Ok(())
    }

    fn run_scheduler_migration(conn: &Connection) -> Result<()> {
        let mut stmt = conn.prepare("PRAGMA table_info(scheduler_settings)")?;
        let columns: Vec<String> = stmt
            .query_map([], |row| row.get::<_, String>(1))?
            .filter_map(|r| r.ok())
            .collect();

        if !columns.contains(&"advanced_time".to_string()) {
            println!("📦 Migration: Adding 'advanced_time' to scheduler_settings");
            conn.execute(
                "ALTER TABLE scheduler_settings ADD COLUMN advanced_time TEXT",
                [],
            )?;
        }
        if !columns.contains(&"advanced_days".to_string()) {
            println!("📦 Migration: Adding 'advanced_days' to scheduler_settings");
            conn.execute(
                "ALTER TABLE scheduler_settings ADD COLUMN advanced_days TEXT",
                [],
            )?;
        }
        if !columns.contains(&"advanced_warning_minutes".to_string()) {
            println!("📦 Migration: Adding 'advanced_warning_minutes' to scheduler_settings");
            conn.execute(
                "ALTER TABLE scheduler_settings ADD COLUMN advanced_warning_minutes TEXT",
                [],
            )?;
        }
        if !columns.contains(&"advanced_shutdown".to_string()) {
            println!("📦 Migration: Adding 'advanced_shutdown' to scheduler_settings");
            conn.execute(
                "ALTER TABLE scheduler_settings ADD COLUMN advanced_shutdown INTEGER DEFAULT 0",
                [],
            )?;
        }
        if !columns.contains(&"advanced_update".to_string()) {
            println!("📦 Migration: Adding 'advanced_update' to scheduler_settings");
            conn.execute(
                "ALTER TABLE scheduler_settings ADD COLUMN advanced_update INTEGER DEFAULT 0",
                [],
            )?;
        }
        if !columns.contains(&"advanced_restart".to_string()) {
            println!("📦 Migration: Adding 'advanced_restart' to scheduler_settings");
            conn.execute(
                "ALTER TABLE scheduler_settings ADD COLUMN advanced_restart INTEGER DEFAULT 0",
                [],
            )?;
        }
        if !columns.contains(&"advanced_dino_wipe".to_string()) {
            println!("📦 Migration: Adding 'advanced_dino_wipe' to scheduler_settings");
            conn.execute(
                "ALTER TABLE scheduler_settings ADD COLUMN advanced_dino_wipe INTEGER DEFAULT 0",
                [],
            )?;
        }

        if !columns.contains(&"watchdog_enabled".to_string()) {
            println!("📦 Migration: Adding 'watchdog_enabled' to scheduler_settings");
            conn.execute(
                "ALTER TABLE scheduler_settings ADD COLUMN watchdog_enabled INTEGER DEFAULT 0",
                [],
            )?;
        }

        Ok(())
    }

    fn run_migrations(conn: &Connection) -> Result<()> {
        // Add missing columns to servers table (if they don't exist)
        // SQLite doesn't have IF NOT EXISTS for ALTER TABLE, so we use a table info check

        let mut stmt = conn.prepare("PRAGMA table_info(servers)")?;
        let columns: Vec<String> = stmt
            .query_map([], |row| row.get::<_, String>(1))?
            .filter_map(|r| r.ok())
            .collect();

        // Add mods column if missing
        if !columns.contains(&"mods".to_string()) {
            println!("📦 Migration: Adding 'mods' column to servers table");
            conn.execute("ALTER TABLE servers ADD COLUMN mods TEXT", [])?;
        }

        // Add custom_args column if missing
        if !columns.contains(&"custom_args".to_string()) {
            println!("📦 Migration: Adding 'custom_args' column to servers table");
            conn.execute("ALTER TABLE servers ADD COLUMN custom_args TEXT", [])?;
        }

        // Add rcon_enabled column if missing
        if !columns.contains(&"rcon_enabled".to_string()) {
            println!("📦 Migration: Adding 'rcon_enabled' column to servers table");
            conn.execute(
                "ALTER TABLE servers ADD COLUMN rcon_enabled INTEGER DEFAULT 1",
                [],
            )?;
        }

        // Add ip_address column if missing
        if !columns.contains(&"ip_address".to_string()) {
            println!("📦 Migration: Adding 'ip_address' column to servers table");
            conn.execute("ALTER TABLE servers ADD COLUMN ip_address TEXT", [])?;
        }

        // Add cluster_id column if missing
        if !columns.contains(&"cluster_id".to_string()) {
            println!("📦 Migration: Adding 'cluster_id' column to servers table");
            conn.execute("ALTER TABLE servers ADD COLUMN cluster_id INTEGER REFERENCES clusters(id) ON DELETE SET NULL", [])?;
        }

        // Add auto_start column if missing
        if !columns.contains(&"auto_start".to_string()) {
            println!("📦 Migration: Adding 'auto_start' column to servers table");
            conn.execute(
                "ALTER TABLE servers ADD COLUMN auto_start INTEGER DEFAULT 0",
                [],
            )?;
        }

        // Add auto_stop column if missing (logic truncated in view, adding full block plus new migration)
        if !columns.contains(&"auto_stop".to_string()) {
            println!("📦 Migration: Adding 'auto_stop' column to servers table");
            conn.execute(
                "ALTER TABLE servers ADD COLUMN auto_stop INTEGER DEFAULT 0",
                [],
            )?;
        }

        // Add startup_delay column if missing
        if !columns.contains(&"startup_delay".to_string()) {
            println!("📦 Migration: Adding 'startup_delay' column to servers table");
            conn.execute(
                "ALTER TABLE servers ADD COLUMN startup_delay INTEGER DEFAULT 0",
                [],
            )?;
        }

        // Add startup_priority column if missing
        if !columns.contains(&"startup_priority".to_string()) {
            println!("📦 Migration: Adding 'startup_priority' column to servers table");
            conn.execute(
                "ALTER TABLE servers ADD COLUMN startup_priority INTEGER DEFAULT 100",
                [],
            )?;
        }

        // Add auto_restart column if missing
        if !columns.contains(&"auto_restart".to_string()) {
            println!("📦 Migration: Adding 'auto_restart' column to servers table");
            conn.execute(
                "ALTER TABLE servers ADD COLUMN auto_restart INTEGER DEFAULT 0",
                [],
            )?;
        }

        // Add auto_update column if missing
        if !columns.contains(&"auto_update".to_string()) {
            println!("📦 Migration: Adding 'auto_update' column to servers table");
            conn.execute(
                "ALTER TABLE servers ADD COLUMN auto_update INTEGER DEFAULT 0",
                [],
            )?;
        }

        // Add update_on_start column if missing
        if !columns.contains(&"update_on_start".to_string()) {
            println!("📦 Migration: Adding 'update_on_start' column to servers table");
            conn.execute(
                "ALTER TABLE servers ADD COLUMN update_on_start INTEGER DEFAULT 0",
                [],
            )?;
        }

        // Initialize scheduler_settings table for existing DBs
        conn.execute(
            "CREATE TABLE IF NOT EXISTS scheduler_settings (
                server_id INTEGER PRIMARY KEY,
                mode TEXT NOT NULL DEFAULT 'disabled',
                basic_interval_hours INTEGER DEFAULT 24,
                basic_warning_minutes TEXT DEFAULT '30,15,10,5,1',
                next_run_basic TIMESTAMP,
                advanced_time TEXT,
                advanced_days TEXT,
                advanced_warning_minutes TEXT,
                advanced_shutdown INTEGER DEFAULT 0,
                advanced_backup INTEGER DEFAULT 0,
                advanced_update INTEGER DEFAULT 0,
                advanced_restart INTEGER DEFAULT 0,
                advanced_dino_wipe INTEGER DEFAULT 0,
                watchdog_enabled INTEGER DEFAULT 0,
                FOREIGN KEY(server_id) REFERENCES servers(id) ON DELETE CASCADE
            )",
            [],
        )?;

        // Migration: Add advanced_backup to scheduler_settings if missing
        {
            let mut stmt_ss = conn.prepare("PRAGMA table_info(scheduler_settings)")?;
            let ss_columns: Vec<String> = stmt_ss
                .query_map([], |row| row.get::<_, String>(1))?
                .filter_map(|r| r.ok())
                .collect();

            if !ss_columns.contains(&"advanced_backup".to_string()) {
                println!("📦 Migration: Adding 'advanced_backup' column to scheduler_settings table");
                conn.execute(
                    "ALTER TABLE scheduler_settings ADD COLUMN advanced_backup INTEGER DEFAULT 0",
                    [],
                )?;
            }
        }

        // Add intelligent_mode column if missing
        if !columns.contains(&"intelligent_mode".to_string()) {
            println!("📦 Migration: Adding 'intelligent_mode' column to servers table");
            conn.execute(
                "ALTER TABLE servers ADD COLUMN intelligent_mode INTEGER DEFAULT 0",
                [],
            )?;
        }

        // Add battleye column if missing
        if !columns.contains(&"battleye".to_string()) {
            println!("📦 Migration: Adding 'battleye' column to servers table");
            conn.execute(
                "ALTER TABLE servers ADD COLUMN battleye INTEGER DEFAULT 1",
                [],
            )?;
        }

        // Add crossplay, pve_mode, and use_store columns if missing
        if !columns.contains(&"crossplay".to_string()) {
            println!("📦 Migration: Adding 'crossplay' column to servers table");
            conn.execute(
                "ALTER TABLE servers ADD COLUMN crossplay INTEGER DEFAULT 1",
                [],
            )?;
        }
        if !columns.contains(&"pve_mode".to_string()) {
            println!("📦 Migration: Adding 'pve_mode' column to servers table");
            conn.execute(
                "ALTER TABLE servers ADD COLUMN pve_mode INTEGER DEFAULT 1",
                [],
            )?;
        }
        if !columns.contains(&"use_store".to_string()) {
            println!("📦 Migration: Adding 'use_store' column to servers table");
            conn.execute(
                "ALTER TABLE servers ADD COLUMN use_store INTEGER DEFAULT 0",
                [],
            )?;
        }

        // --- Anti-Cheat Config Migrations ---
        // Need to check anti_cheat_config columns
        let mut stmt_ac = conn.prepare("PRAGMA table_info(anti_cheat_config)")?;
        let ac_columns: Vec<String> = stmt_ac
            .query_map([], |row| row.get::<_, String>(1))?
            .filter_map(|r| r.ok())
            .collect();

        if !ac_columns.contains(&"mesh_enabled".to_string()) {
            println!("📦 Migration: Adding 'mesh_enabled' to anti_cheat_config");
            conn.execute(
                "ALTER TABLE anti_cheat_config ADD COLUMN mesh_enabled INTEGER DEFAULT 0",
                [],
            )?;
        }
        if !ac_columns.contains(&"mesh_threshold".to_string()) {
            println!("📦 Migration: Adding 'mesh_threshold' to anti_cheat_config");
            conn.execute(
                "ALTER TABLE anti_cheat_config ADD COLUMN mesh_threshold REAL DEFAULT 0.6",
                [],
            )?;
        }
        if !ac_columns.contains(&"mesh_notify".to_string()) {
            println!("📦 Migration: Adding 'mesh_notify' to anti_cheat_config");
            conn.execute(
                "ALTER TABLE anti_cheat_config ADD COLUMN mesh_notify INTEGER DEFAULT 1",
                [],
            )?;
        }

        if !ac_columns.contains(&"command_enabled".to_string()) {
            println!("📦 Migration: Adding 'command_enabled' to anti_cheat_config");
            conn.execute(
                "ALTER TABLE anti_cheat_config ADD COLUMN command_enabled INTEGER DEFAULT 0",
                [],
            )?;
        }
        // Store lists as JSON strings or comma-separated
        if !ac_columns.contains(&"command_blacklisted".to_string()) {
            println!("📦 Migration: Adding 'command_blacklisted' to anti_cheat_config");
            conn.execute(
                "ALTER TABLE anti_cheat_config ADD COLUMN command_blacklisted TEXT DEFAULT ''",
                [],
            )?;
        }
        if !ac_columns.contains(&"command_whitelist".to_string()) {
            println!("📦 Migration: Adding 'command_whitelist' to anti_cheat_config");
            conn.execute(
                "ALTER TABLE anti_cheat_config ADD COLUMN command_whitelist TEXT DEFAULT ''",
                [],
            )?;
        }

        // --- Discord Bridge Config Migrations ---
        let mut stmt_db = conn.prepare("PRAGMA table_info(discord_bridge_config)")?;
        let db_columns: Vec<String> = stmt_db
            .query_map([], |row| row.get::<_, String>(1))?
            .filter_map(|r| r.ok())
            .collect();

        if !db_columns.contains(&"server_list_enabled".to_string()) {
            println!("📦 Migration: Adding 'server_list_enabled' to discord_bridge_config");
            conn.execute(
                "ALTER TABLE discord_bridge_config ADD COLUMN server_list_enabled INTEGER DEFAULT 0",
                [],
            )?;
        }
        if !db_columns.contains(&"server_list_channel_id".to_string()) {
            println!("📦 Migration: Adding 'server_list_channel_id' to discord_bridge_config");
            conn.execute(
                "ALTER TABLE discord_bridge_config ADD COLUMN server_list_channel_id TEXT",
                [],
            )?;
        }
        if !db_columns.contains(&"server_list_message_id".to_string()) {
            println!("📦 Migration: Adding 'server_list_message_id' to discord_bridge_config");
            conn.execute(
                "ALTER TABLE discord_bridge_config ADD COLUMN server_list_message_id TEXT",
                [],
            )?;
        }
        if !db_columns.contains(&"player_list_enabled".to_string()) {
            println!("📦 Migration: Adding 'player_list_enabled' to discord_bridge_config");
            conn.execute(
                "ALTER TABLE discord_bridge_config ADD COLUMN player_list_enabled INTEGER DEFAULT 0",
                [],
            )?;
        }
        if !db_columns.contains(&"player_list_channel_id".to_string()) {
            println!("📦 Migration: Adding 'player_list_channel_id' to discord_bridge_config");
            conn.execute(
                "ALTER TABLE discord_bridge_config ADD COLUMN player_list_channel_id TEXT",
                [],
            )?;
        }
        if !db_columns.contains(&"player_list_message_id".to_string()) {
            println!("📦 Migration: Adding 'player_list_message_id' to discord_bridge_config");
            conn.execute(
                "ALTER TABLE discord_bridge_config ADD COLUMN player_list_message_id TEXT",
                [],
            )?;
        }
        if !db_columns.contains(&"show_tribe_names".to_string()) {
            println!("📦 Migration: Adding 'show_tribe_names' to discord_bridge_config");
            conn.execute(
                "ALTER TABLE discord_bridge_config ADD COLUMN show_tribe_names INTEGER DEFAULT 1",
                [],
            )?;
        }
        if !db_columns.contains(&"show_playtime".to_string()) {
            println!("📦 Migration: Adding 'show_playtime' to discord_bridge_config");
            conn.execute(
                "ALTER TABLE discord_bridge_config ADD COLUMN show_playtime INTEGER DEFAULT 1",
                [],
            )?;
        }
        if !db_columns.contains(&"admin_channel_id".to_string()) {
            println!("📦 Migration: Adding 'admin_channel_id' to discord_bridge_config");
            conn.execute(
                "ALTER TABLE discord_bridge_config ADD COLUMN admin_channel_id TEXT DEFAULT ''",
                [],
            )?;
        }
        if !db_columns.contains(&"notifications_channel_id".to_string()) {
            println!("📦 Migration: Adding 'notifications_channel_id' to discord_bridge_config");
            conn.execute(
                "ALTER TABLE discord_bridge_config ADD COLUMN notifications_channel_id TEXT DEFAULT ''",
                [],
            )?;
        }
        if !db_columns.contains(&"notify_player_join_leave".to_string()) {
            println!("📦 Migration: Adding 'notify_player_join_leave' to discord_bridge_config");
            conn.execute(
                "ALTER TABLE discord_bridge_config ADD COLUMN notify_player_join_leave INTEGER DEFAULT 1",
                [],
            )?;
        }
        if !db_columns.contains(&"notify_server_crashes".to_string()) {
            println!("📦 Migration: Adding 'notify_server_crashes' to discord_bridge_config");
            conn.execute(
                "ALTER TABLE discord_bridge_config ADD COLUMN notify_server_crashes INTEGER DEFAULT 1",
                [],
            )?;
        }
        if !db_columns.contains(&"notify_server_recovery".to_string()) {
            println!("📦 Migration: Adding 'notify_server_recovery' to discord_bridge_config");
            conn.execute(
                "ALTER TABLE discord_bridge_config ADD COLUMN notify_server_recovery INTEGER DEFAULT 1",
                [],
            )?;
        }
        if !db_columns.contains(&"notify_scheduled_restarts".to_string()) {
            println!("📦 Migration: Adding 'notify_scheduled_restarts' to discord_bridge_config");
            conn.execute(
                "ALTER TABLE discord_bridge_config ADD COLUMN notify_scheduled_restarts INTEGER DEFAULT 1",
                [],
            )?;
        }
        if !db_columns.contains(&"notify_backup_completion".to_string()) {
            println!("📦 Migration: Adding 'notify_backup_completion' to discord_bridge_config");
            conn.execute(
                "ALTER TABLE discord_bridge_config ADD COLUMN notify_backup_completion INTEGER DEFAULT 1",
                [],
            )?;
        }
        if !db_columns.contains(&"notify_performance_alerts".to_string()) {
            println!("📦 Migration: Adding 'notify_performance_alerts' to discord_bridge_config");
            conn.execute(
                "ALTER TABLE discord_bridge_config ADD COLUMN notify_performance_alerts INTEGER DEFAULT 1",
                [],
            )?;
        }
        if !db_columns.contains(&"notify_mod_watchdog".to_string()) {
            println!("📦 Migration: Adding 'notify_mod_watchdog' to discord_bridge_config");
            conn.execute(
                "ALTER TABLE discord_bridge_config ADD COLUMN notify_mod_watchdog INTEGER DEFAULT 1",
                [],
            )?;
        }
        if !db_columns.contains(&"notify_anti_cheat".to_string()) {
            println!("📦 Migration: Adding 'notify_anti_cheat' to discord_bridge_config");
            conn.execute(
                "ALTER TABLE discord_bridge_config ADD COLUMN notify_anti_cheat INTEGER DEFAULT 1",
                [],
            )?;
        }
        if !db_columns.contains(&"status_update_interval".to_string()) {
            println!("📦 Migration: Adding 'status_update_interval' to discord_bridge_config");
            conn.execute(
                "ALTER TABLE discord_bridge_config ADD COLUMN status_update_interval INTEGER DEFAULT 60",
                [],
            )?;
        }

        Ok(())
    }

    fn run_tasks_migration_v2(conn: &Connection) -> Result<()> {
        let migration_key = "migration_tasks_check_v2";
        let has_migrated =
            Self::get_setting_static(conn, migration_key)?.unwrap_or("0".to_string()) == "1";

        if !has_migrated {
            println!("📦 Migration: Updating CHECK constraint on scheduled_tasks (AutoUpdateMods)");

            // Disable FKs
            conn.pragma_update(None, "foreign_keys", "OFF")?;

            conn.execute("BEGIN TRANSACTION", [])?;

            // Rename old table
            conn.execute(
                "ALTER TABLE scheduled_tasks RENAME TO scheduled_tasks_old",
                [],
            )?;

            // Create new table with updated CHECK constraint
            conn.execute(
                "CREATE TABLE scheduled_tasks (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    server_id INTEGER NOT NULL,
                    task_type TEXT NOT NULL CHECK(task_type IN ('restart', 'backup', 'rcon-command', 'announcement', 'save-world', 'destroy-wild-dinos', 'AutoUpdateMods')),
                    cron_expression TEXT NOT NULL,
                    command TEXT,
                    message TEXT,
                    pre_warning_minutes INTEGER DEFAULT 5,
                    enabled INTEGER DEFAULT 1,
                    last_run TIMESTAMP,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (server_id) REFERENCES servers (id) ON DELETE CASCADE
                )",
                [],
            )?;

            // Copy data from old table
            conn.execute(
                "INSERT INTO scheduled_tasks (id, server_id, task_type, cron_expression, command, message, pre_warning_minutes, enabled, last_run, created_at)
                 SELECT id, server_id, task_type, cron_expression, command, message, pre_warning_minutes, enabled, last_run, created_at
                 FROM scheduled_tasks_old",
                [],
            )?;

            // Drop old table
            conn.execute("DROP TABLE scheduled_tasks_old", [])?;

            conn.execute("COMMIT", [])?;

            // Re-enable FKs
            conn.pragma_update(None, "foreign_keys", "ON")?;

            Self::set_setting_static(conn, migration_key, "1")?;
        }

        Ok(())
    }

    fn run_tasks_migration_v3(conn: &Connection) -> Result<()> {
        let mut stmt = conn.prepare("PRAGMA table_info(scheduled_tasks)")?;
        let columns: Vec<String> = stmt
            .query_map([], |row| row.get::<_, String>(1))?
            .filter_map(|r| r.ok())
            .collect();

        if !columns.contains(&"task_name".to_string()) {
            println!("📦 Migration: Adding 'task_name' column to scheduled_tasks");
            conn.execute("ALTER TABLE scheduled_tasks ADD COLUMN task_name TEXT", [])?;
        }

        Ok(())
    }

    fn run_status_migration(conn: &Connection) -> Result<()> {
        let migration_key = "migration_status_check_v1";
        let has_migrated =
            Self::get_setting_static(conn, migration_key)?.unwrap_or("0".to_string()) == "1";

        if !has_migrated {
            let table_sql: String = conn
                .query_row(
                    "SELECT sql FROM sqlite_master WHERE type='table' AND name='servers'",
                    [],
                    |row| row.get(0),
                )
                .unwrap_or_default();
            let lower_sql = table_sql.to_ascii_lowercase();
            let already_allows_online = !lower_sql.contains("check")
                || !lower_sql.contains("status")
                || lower_sql.contains("'online'");

            if already_allows_online {
                // Fresh DBs created from schema.sql already allow 'online' — never rebuild and drop columns.
                Self::set_setting_static(conn, migration_key, "1")?;
                return Ok(());
            }

            println!("📦 Migration: Removing restrictive CHECK constraint on server status");

            // Disable FKs to prevent constraint errors during table swap and to prevent
            // SQLite from updating references in other tables (like scheduler_settings) to point to servers_old.
            conn.pragma_update(None, "foreign_keys", "OFF")?;

            conn.execute("BEGIN TRANSACTION", [])?;

            // Rename old table
            conn.execute("ALTER TABLE servers RENAME TO servers_old", [])?;

            // Create new table without CHECK constraint on status, preserving all current columns.
            conn.execute(
                "CREATE TABLE servers (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    server_type TEXT NOT NULL DEFAULT 'ASA',
                    install_path TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'stopped',
                    game_port INTEGER NOT NULL DEFAULT 7777,
                    query_port INTEGER NOT NULL DEFAULT 27015,
                    rcon_port INTEGER NOT NULL DEFAULT 27020,
                    max_players INTEGER NOT NULL DEFAULT 70,
                    server_password TEXT DEFAULT '',
                    admin_password TEXT DEFAULT '',
                    map_name TEXT NOT NULL DEFAULT 'TheIsland_WP',
                    session_name TEXT NOT NULL DEFAULT 'Ark Server',
                    motd TEXT,
                    ip_address TEXT,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    last_started TIMESTAMP,
                    auto_start INTEGER DEFAULT 0,
                    auto_stop INTEGER DEFAULT 0,
                    intelligent_mode INTEGER DEFAULT 0,
                    startup_delay INTEGER DEFAULT 0,
                    startup_priority INTEGER DEFAULT 100,
                    auto_restart INTEGER DEFAULT 0,
                    auto_update INTEGER DEFAULT 0,
                    update_on_start INTEGER DEFAULT 0,
                    mods TEXT,
                    custom_args TEXT,
                    rcon_enabled INTEGER DEFAULT 1,
                    cluster_id INTEGER REFERENCES clusters(id) ON DELETE SET NULL,
                    battleye INTEGER DEFAULT 1,
                    crossplay INTEGER DEFAULT 1,
                    pve_mode INTEGER DEFAULT 1,
                    use_store INTEGER DEFAULT 0,
                    api_loader_enabled INTEGER DEFAULT 1,
                    process_id INTEGER
                )",
                [],
            )?;

            // Copy all common columns dynamically so no column added by prior migrations is ever dropped.
            let old_columns: Vec<String> = {
                let mut stmt_old = conn.prepare("PRAGMA table_info(servers_old)")?;
                let cols = stmt_old
                    .query_map([], |row| row.get::<_, String>(1))?
                    .filter_map(|r| r.ok())
                    .collect();
                cols
            };
            let new_columns: Vec<String> = {
                let mut stmt_new = conn.prepare("PRAGMA table_info(servers)")?;
                let cols = stmt_new
                    .query_map([], |row| row.get::<_, String>(1))?
                    .filter_map(|r| r.ok())
                    .collect();
                cols
            };
            let common_columns: Vec<String> = old_columns
                .into_iter()
                .filter(|c| new_columns.contains(c))
                .collect();
            let col_list = common_columns.join(", ");
            if !col_list.is_empty() {
                conn.execute(
                    &format!("INSERT INTO servers ({col_list}) SELECT {col_list} FROM servers_old"),
                    [],
                )?;
            }

            // Drop old table
            conn.execute("DROP TABLE servers_old", [])?;

            conn.execute("COMMIT", [])?;

            // Re-enable FKs
            conn.pragma_update(None, "foreign_keys", "ON")?;

            Self::set_setting_static(conn, migration_key, "1")?;
        }

        Ok(())
    }

    fn run_schema_repair(conn: &mut Connection) -> Result<()> {
        // This is to fix the missing columns from the accidentally broken run_status_migration (v1)
        // Check for missing columns and add them.

        // 1. Check current columns
        let columns: Vec<String> = {
            let mut stmt = conn.prepare("PRAGMA table_info(servers)")?;
            let rows = stmt.query_map([], |row| row.get::<_, String>(1))?;
            let mut cols = Vec::new();
            for c in rows.flatten() {
                cols.push(c);
            }
            cols
        };

        let mut changes_made = false;

        // server_type
        if !columns.contains(&"server_type".to_string()) {
            println!("📦 Repair Migration: Restoring 'server_type'");
            conn.execute(
                "ALTER TABLE servers ADD COLUMN server_type TEXT NOT NULL DEFAULT 'ASA'",
                [],
            )?;
            changes_made = true;
        }

        // map_name
        if !columns.contains(&"map_name".to_string()) {
            println!("📦 Repair Migration: Restoring 'map_name'");
            conn.execute(
                "ALTER TABLE servers ADD COLUMN map_name TEXT NOT NULL DEFAULT 'TheIsland_WP'",
                [],
            )?;
            changes_made = true;
        }

        // session_name
        if !columns.contains(&"session_name".to_string()) {
            println!("📦 Repair Migration: Restoring 'session_name'");
            conn.execute(
                "ALTER TABLE servers ADD COLUMN session_name TEXT NOT NULL DEFAULT 'Ark Server'",
                [],
            )?;
            changes_made = true;
        }

        // motd
        if !columns.contains(&"motd".to_string()) {
            println!("📦 Repair Migration: Restoring 'motd'");
            conn.execute("ALTER TABLE servers ADD COLUMN motd TEXT", [])?;
            changes_made = true;
        }

        // battleye
        if !columns.contains(&"battleye".to_string()) {
            println!("📦 Repair Migration: Restoring 'battleye'");
            conn.execute(
                "ALTER TABLE servers ADD COLUMN battleye INTEGER DEFAULT 1",
                [],
            )?;
            changes_made = true;
        }

        // Restore any columns lost by legacy run_status_migration table rebuilds
        let required_server_columns: &[(&str, &str)] = &[
            ("startup_delay", "INTEGER DEFAULT 0"),
            ("startup_priority", "INTEGER DEFAULT 100"),
            ("auto_restart", "INTEGER DEFAULT 0"),
            ("auto_update", "INTEGER DEFAULT 0"),
            ("update_on_start", "INTEGER DEFAULT 0"),
            ("crossplay", "INTEGER DEFAULT 1"),
            ("pve_mode", "INTEGER DEFAULT 1"),
            ("use_store", "INTEGER DEFAULT 0"),
            ("api_loader_enabled", "INTEGER DEFAULT 1"),
            ("process_id", "INTEGER"),
        ];
        for (col_name, col_def) in required_server_columns {
            if !columns.iter().any(|c| c == col_name) {
                println!("📦 Repair Migration: Restoring '{}'", col_name);
                conn.execute(
                    &format!("ALTER TABLE servers ADD COLUMN {col_name} {col_def}"),
                    [],
                )?;
                changes_made = true;
            }
        }

        if changes_made {
            println!("✅ Repair Migration Completed: Missing columns restored.");
        }

        // Run FK repair
        Self::repair_broken_fks(conn)?;

        Ok(())
    }

    fn repair_broken_fks(conn: &mut Connection) -> Result<()> {
        // List of tables that refer to 'servers'
        let tables = vec![
            "mods",
            "backups",
            "backup_policies",
            "autosave_preferences",
            "cluster_servers",
            "player_sessions",
            "scheduled_tasks",
            "anti_cheat_config",
            "anti_cheat_logs",
            "scheduler_settings",
            "server_plugins",
            "hardware_allocation",
            "server_folder_members",
            "server_activity_log",
            "boost_profiles",
        ];

        let mut repaired_any = false;

        for table in tables {
            let needs_repair = {
                let mut stmt = conn.prepare(&format!("PRAGMA foreign_key_list({})", table))?;
                let fks = stmt.query_map([], |row| {
                    let table_to: String = row.get(2)?; // 'table' column
                    Ok(table_to)
                })?;

                let mut repair_needed = false;
                for to_table in fks.flatten() {
                    if to_table == "servers_old" {
                        repair_needed = true;
                        break;
                    }
                }
                repair_needed
            };

            if needs_repair {
                println!("🔧 Repairing table '{}' (FK points to servers_old)", table);

                // Disable foreign keys during repair
                conn.pragma_update(None, "foreign_keys", "OFF")?;

                let tx = conn.transaction()?;

                // Rename bad table
                let temp_name = format!("{}_broken_fk", table);
                tx.execute(
                    &format!("ALTER TABLE {} RENAME TO {}", table, temp_name),
                    [],
                )?;

                // Recreate table with correct schema
                // We refer to schema definitions. Since we can't easily include SQL here dynamically without parsing,
                // we'll manually define the CREATE statements for these specific tables based on schema.sql.

                let create_sql = match table {
                    "mods" => "CREATE TABLE mods (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        server_id INTEGER NOT NULL,
                        mod_id TEXT NOT NULL,
                        name TEXT NOT NULL,
                        version TEXT,
                        author TEXT,
                        description TEXT,
                        workshop_url TEXT,
                        thumbnail_url TEXT,
                        server_type TEXT NOT NULL DEFAULT 'ASA' CHECK(server_type IN ('ASA', 'ASE')),
                        enabled BOOLEAN DEFAULT 1,
                        load_order INTEGER NOT NULL,
                        installed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        last_updated TEXT,
                        FOREIGN KEY (server_id) REFERENCES servers (id) ON DELETE CASCADE,
                        UNIQUE(server_id, mod_id)
                    )",
                    "autosave_preferences" => "CREATE TABLE autosave_preferences (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        server_id INTEGER NOT NULL UNIQUE,
                        auto_index_enabled INTEGER DEFAULT 1,
                        auto_validate_enabled INTEGER DEFAULT 1,
                        auto_compress_old_saves INTEGER DEFAULT 0,
                        compress_after_days INTEGER DEFAULT 30,
                        auto_cleanup_enabled INTEGER DEFAULT 1,
                        cleanup_after_days INTEGER DEFAULT 90,
                        keep_minimum_saves INTEGER DEFAULT 10,
                        create_restore_points INTEGER DEFAULT 1,
                        restore_point_frequency TEXT DEFAULT 'daily',
                        notify_on_restore INTEGER DEFAULT 1,
                        notify_on_corruption INTEGER DEFAULT 1,
                        index_metadata INTEGER DEFAULT 1,
                        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
                    )",
                    "backup_policies" => "CREATE TABLE backup_policies (
                        server_id INTEGER PRIMARY KEY,
                        enabled BOOLEAN DEFAULT 0,
                        interval_hours INTEGER DEFAULT 24,
                        retention_days INTEGER DEFAULT 7,
                        retention_count INTEGER DEFAULT 10,
                        storage_quota_gb REAL DEFAULT 50.0,
                        backup_before_update BOOLEAN DEFAULT 1,
                        backup_before_restart BOOLEAN DEFAULT 1,
                        compression_enabled BOOLEAN DEFAULT 1,
                        cloud_sync_enabled BOOLEAN DEFAULT 0,
                        discord_webhook TEXT,
                        custom_backup_dir TEXT,
                        FOREIGN KEY(server_id) REFERENCES servers(id) ON DELETE CASCADE
                    )",
                    "backups" => "CREATE TABLE backups (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        server_id INTEGER NOT NULL,
                        backup_type TEXT NOT NULL CHECK(backup_type IN ('auto', 'manual', 'pre-update', 'pre-restart', 'pre-wipe', 'pre_wipe')),
                        file_path TEXT NOT NULL,
                        size INTEGER NOT NULL,
                        includes_configs BOOLEAN DEFAULT 1,
                        includes_mods BOOLEAN DEFAULT 1,
                        includes_saves BOOLEAN DEFAULT 1,
                        includes_cluster BOOLEAN DEFAULT 0,
                        verified BOOLEAN DEFAULT 0,
                        label TEXT,
                        notes TEXT,
                        is_protected INTEGER DEFAULT 0,
                        status TEXT DEFAULT 'completed',
                        hash TEXT,
                        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        FOREIGN KEY (server_id) REFERENCES servers (id) ON DELETE CASCADE
                    )",
                    "cluster_servers" => "CREATE TABLE cluster_servers (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        cluster_id INTEGER NOT NULL,
                        server_id INTEGER NOT NULL,
                        added_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        FOREIGN KEY (cluster_id) REFERENCES clusters (id) ON DELETE CASCADE,
                        FOREIGN KEY (server_id) REFERENCES servers (id) ON DELETE CASCADE,
                        UNIQUE(cluster_id, server_id)
                    )",
                    "player_sessions" => "CREATE TABLE player_sessions (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        server_id INTEGER NOT NULL,
                        steam_id TEXT NOT NULL,
                        player_name TEXT NOT NULL,
                        joined_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                        left_at TIMESTAMP,
                        FOREIGN KEY (server_id) REFERENCES servers (id) ON DELETE CASCADE
                    )",
                    "scheduled_tasks" => "CREATE TABLE scheduled_tasks (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        server_id INTEGER NOT NULL,
                        task_name TEXT,
                        task_type TEXT NOT NULL CHECK(task_type IN ('restart', 'backup', 'rcon-command', 'announcement', 'save-world', 'destroy-wild-dinos', 'AutoUpdateMods')),
                        cron_expression TEXT NOT NULL,
                        command TEXT,
                        message TEXT,
                        pre_warning_minutes INTEGER DEFAULT 5,
                        enabled INTEGER DEFAULT 1,
                        last_run TIMESTAMP,
                        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        FOREIGN KEY (server_id) REFERENCES servers (id) ON DELETE CASCADE
                    )",
                    "anti_cheat_config" => "CREATE TABLE anti_cheat_config (
                        server_id INTEGER PRIMARY KEY,
                        enabled INTEGER DEFAULT 0,
                        sensitivity REAL DEFAULT 1.0,
                        log_only INTEGER DEFAULT 1,
                        kick_enabled INTEGER DEFAULT 0,
                        ban_enabled INTEGER DEFAULT 0,
                        discord_alert INTEGER DEFAULT 0,
                        rules_json TEXT,
                        mesh_enabled INTEGER DEFAULT 0,
                        mesh_threshold REAL DEFAULT 0.6,
                        mesh_notify INTEGER DEFAULT 1,
                        command_enabled INTEGER DEFAULT 0,
                        command_blacklisted TEXT DEFAULT '',
                        command_whitelist TEXT DEFAULT '',
                        FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
                    )",
                    "anti_cheat_logs" => "CREATE TABLE anti_cheat_logs (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        server_id INTEGER NOT NULL,
                        player_name TEXT NOT NULL,
                        steam_id TEXT NOT NULL,
                        violation_type TEXT NOT NULL,
                        severity REAL NOT NULL,
                        details TEXT,
                        action_taken TEXT,
                        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
                    )",
                    "scheduler_settings" => "CREATE TABLE scheduler_settings (
                        server_id INTEGER PRIMARY KEY,
                        mode TEXT NOT NULL DEFAULT 'disabled',
                        basic_interval_hours INTEGER DEFAULT 24,
                        basic_warning_minutes TEXT DEFAULT '30,15,10,5,1',
                        next_run_basic TIMESTAMP,
                        advanced_time TEXT,
                        advanced_days TEXT,
                        advanced_warning_minutes TEXT,
                        advanced_shutdown INTEGER DEFAULT 0,
                        advanced_update INTEGER DEFAULT 0,
                        advanced_restart INTEGER DEFAULT 0,
                        advanced_dino_wipe INTEGER DEFAULT 0,
                        watchdog_enabled INTEGER DEFAULT 0,
                        FOREIGN KEY(server_id) REFERENCES servers(id) ON DELETE CASCADE
                    )",
                    "server_plugins" => "CREATE TABLE server_plugins (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        server_id INTEGER NOT NULL,
                        folder_name TEXT NOT NULL,
                        enabled INTEGER DEFAULT 1,
                        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE,
                        UNIQUE(server_id, folder_name)
                    )",
                    "hardware_allocation" => "CREATE TABLE hardware_allocation (
                        server_id INTEGER NOT NULL,
                        server_type TEXT NOT NULL DEFAULT 'ASA',
                        use_all_cores INTEGER DEFAULT 1,
                        cpu_affinity TEXT,
                        process_priority TEXT DEFAULT 'Normal',
                        PRIMARY KEY(server_id, server_type)
                    )",
                    "server_folder_members" => "CREATE TABLE server_folder_members (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        server_id INTEGER NOT NULL,
                        folder_id INTEGER NOT NULL,
                        added_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE,
                        FOREIGN KEY (folder_id) REFERENCES server_folders(id) ON DELETE CASCADE,
                        UNIQUE(server_id, folder_id)
                    )",
                    "server_activity_log" => "CREATE TABLE server_activity_log (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        server_id INTEGER NOT NULL,
                        activity_type TEXT NOT NULL,
                        player_count INTEGER,
                        uptime_seconds INTEGER,
                        cpu_usage REAL,
                        ram_usage REAL,
                        description TEXT,
                        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
                    )",
                    "boost_profiles" => "CREATE TABLE boost_profiles (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        server_id INTEGER NOT NULL,
                        name TEXT NOT NULL,
                        xp_multiplier REAL DEFAULT 1.0,
                        taming_multiplier REAL DEFAULT 1.0,
                        harvest_multiplier REAL DEFAULT 1.0,
                        mating_multiplier REAL DEFAULT 1.0,
                        hatch_multiplier REAL DEFAULT 1.0,
                        mature_multiplier REAL DEFAULT 1.0,
                        active INTEGER DEFAULT 0,
                        FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
                    )",
                    _ => "",
                };

                if create_sql.is_empty() {
                    // Should not happen given our list
                    continue;
                }

                tx.execute(create_sql, [])?;

                // Copy data back using explicit column names
                // This ensures column order or missing columns do not break the insert
                let columns_list = {
                    let mut stmt_old = tx.prepare(&format!("PRAGMA table_info({})", temp_name))?;
                    let old_columns: Vec<String> = stmt_old
                        .query_map([], |row| row.get::<_, String>(1))?
                        .filter_map(|r| r.ok())
                        .collect();

                    let mut stmt_new = tx.prepare(&format!("PRAGMA table_info({})", table))?;
                    let new_columns: Vec<String> = stmt_new
                        .query_map([], |row| row.get::<_, String>(1))?
                        .filter_map(|r| r.ok())
                        .collect();

                    let common_columns: Vec<String> = old_columns.into_iter().filter(|c| new_columns.contains(c)).collect();
                    common_columns.join(", ")
                };

                if !columns_list.is_empty() {
                    tx.execute(
                        &format!("INSERT INTO {} ({}) SELECT {} FROM {}", table, columns_list, columns_list, temp_name),
                        [],
                    )?;
                }

                // Drop broken table
                tx.execute(&format!("DROP TABLE {}", temp_name), [])?;

                tx.commit()?;

                // Re-enable FKs
                conn.pragma_update(None, "foreign_keys", "ON")?;

                println!("  ✅ Table '{}' repaired successfully.", table);
                repaired_any = true;
            }
        }

        if repaired_any {
            println!("✅ Database FK Repair Completed.");
        }

        Ok(())
    }

    fn get_setting_static(conn: &Connection, key: &str) -> Result<Option<String>> {
        let mut stmt = conn.prepare("SELECT value FROM settings WHERE key = ?1")?;
        let mut rows = stmt.query([key])?;
        if let Some(row) = rows.next()? {
            Ok(Some(row.get(0)?))
        } else {
            Ok(None)
        }
    }

    fn set_setting_static(conn: &Connection, key: &str, value: &str) -> Result<()> {
        conn.execute(
            "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, CURRENT_TIMESTAMP) 
             ON CONFLICT(key) DO UPDATE SET value = ?2, updated_at = CURRENT_TIMESTAMP",
            [key, value],
        )?;
        Ok(())
    }

    pub fn get_connection(&self) -> std::sync::LockResult<std::sync::MutexGuard<'_, Connection>> {
        self.conn.lock()
    }

    pub fn get_setting(&self, key: &str) -> Result<Option<String>> {
        let conn = self.conn.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut stmt = conn.prepare("SELECT value FROM settings WHERE key = ?1")?;
        let mut rows = stmt.query([key])?;

        if let Some(row) = rows.next()? {
            Ok(Some(row.get(0)?))
        } else {
            Ok(None)
        }
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        conn.execute(
            "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, CURRENT_TIMESTAMP) 
             ON CONFLICT(key) DO UPDATE SET value = ?2, updated_at = CURRENT_TIMESTAMP",
            [key, value],
        )?;
        Ok(())
    }

    fn run_ase_migration(conn: &Connection) -> Result<()> {
        // Check if ase_servers table already exists
        let mut stmt = conn.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ase_servers'")?;
        let table_exists = stmt.exists([])?;

        if !table_exists {
            println!("📦 ASE Migration: Creating ASE module tables");

            conn.execute_batch(
                "CREATE TABLE IF NOT EXISTS ase_servers (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    install_path TEXT NOT NULL DEFAULT '',
                    map_name TEXT NOT NULL DEFAULT 'TheIsland',
                    port INTEGER NOT NULL DEFAULT 7777,
                    query_port INTEGER NOT NULL DEFAULT 27015,
                    rcon_port INTEGER NOT NULL DEFAULT 27020,
                    rcon_password TEXT NOT NULL DEFAULT '',
                    max_players INTEGER NOT NULL DEFAULT 70,
                    server_password TEXT NOT NULL DEFAULT '',
                    admin_password TEXT NOT NULL DEFAULT '',
                    session_name TEXT NOT NULL DEFAULT 'ARK Server',
                    active_mods TEXT NOT NULL DEFAULT '',
                    cluster_id TEXT NOT NULL DEFAULT '',
                    battleye INTEGER NOT NULL DEFAULT 1,
                    extra_args TEXT NOT NULL DEFAULT '',
                    ip_address TEXT DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'stopped',
                    process_id INTEGER,
                    created_at TEXT NOT NULL DEFAULT (datetime('now')),
                    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
                    auto_start INTEGER NOT NULL DEFAULT 0,
                    auto_stop INTEGER NOT NULL DEFAULT 0,
                    intelligent_mode INTEGER NOT NULL DEFAULT 0,
                    startup_delay INTEGER NOT NULL DEFAULT 0,
                    startup_priority INTEGER NOT NULL DEFAULT 100,
                    branch TEXT NOT NULL DEFAULT 'default'
                );

                CREATE TABLE IF NOT EXISTS ase_mods (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    server_id INTEGER NOT NULL,
                    workshop_id TEXT NOT NULL,
                    name TEXT NOT NULL DEFAULT 'Unknown Mod',
                    version TEXT NOT NULL DEFAULT '1.0',
                    installed_at TEXT NOT NULL DEFAULT (datetime('now')),
                    enabled INTEGER NOT NULL DEFAULT 1,
                    load_order INTEGER NOT NULL DEFAULT 0,
                    FOREIGN KEY(server_id) REFERENCES ase_servers(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS ase_backups (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    server_id INTEGER NOT NULL,
                    path TEXT NOT NULL,
                    size_bytes INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL DEFAULT (datetime('now')),
                    FOREIGN KEY(server_id) REFERENCES ase_servers(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS ase_scheduled_tasks (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    server_id INTEGER NOT NULL,
                    task_type TEXT NOT NULL DEFAULT 'restart',
                    cron_expr TEXT NOT NULL DEFAULT '0 */6 * * *',
                    command TEXT,
                    message TEXT,
                    pre_warning_minutes INTEGER DEFAULT 0,
                    enabled INTEGER NOT NULL DEFAULT 1,
                    last_run TEXT,
                    FOREIGN KEY(server_id) REFERENCES ase_servers(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS ase_clusters (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    cluster_dir TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL DEFAULT (datetime('now'))
                );"
            )?;

            println!("✅ ASE Migration: All ASE tables created successfully");
        }

        // Ensure ASE cluster junction, settings tables, and indexes exist
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS ase_cluster_servers (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                cluster_id INTEGER NOT NULL,
                server_id INTEGER NOT NULL,
                added_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (cluster_id) REFERENCES ase_clusters (id) ON DELETE CASCADE,
                FOREIGN KEY (server_id) REFERENCES ase_servers (id) ON DELETE CASCADE,
                UNIQUE(cluster_id, server_id)
            );

            CREATE TABLE IF NOT EXISTS ase_cluster_settings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                cluster_id INTEGER NOT NULL,
                key TEXT NOT NULL,
                value TEXT NOT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (cluster_id) REFERENCES ase_clusters (id) ON DELETE CASCADE,
                UNIQUE(cluster_id, key)
            );

            CREATE TABLE IF NOT EXISTS ase_scheduler_settings (
                server_id INTEGER PRIMARY KEY,
                mode TEXT NOT NULL DEFAULT 'disabled',
                basic_interval_hours INTEGER DEFAULT 24,
                basic_warning_minutes TEXT DEFAULT '30,15,10,5,1',
                next_run_basic TIMESTAMP,
                advanced_time TEXT,
                advanced_days TEXT,
                advanced_warning_minutes TEXT,
                advanced_shutdown INTEGER DEFAULT 0,
                advanced_backup INTEGER DEFAULT 0,
                advanced_update INTEGER DEFAULT 0,
                advanced_restart INTEGER DEFAULT 0,
                advanced_dino_wipe INTEGER DEFAULT 0,
                watchdog_enabled INTEGER DEFAULT 0,
                backup_on_restart INTEGER DEFAULT 0,
                backup_on_update INTEGER DEFAULT 0,
                include_cluster_backup INTEGER DEFAULT 0,
                FOREIGN KEY(server_id) REFERENCES ase_servers(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_ase_mods_server_id ON ase_mods(server_id);
            CREATE INDEX IF NOT EXISTS idx_ase_backups_server_id ON ase_backups(server_id);
            CREATE INDEX IF NOT EXISTS idx_ase_servers_status ON ase_servers(status);
            CREATE INDEX IF NOT EXISTS idx_ase_cluster_servers_cluster ON ase_cluster_servers(cluster_id);
            CREATE INDEX IF NOT EXISTS idx_ase_cluster_servers_server ON ase_cluster_servers(server_id);"
        )?;

        // Migrate existing ase_servers databases if columns are missing
        let mut stmt_cols = conn.prepare("PRAGMA table_info(ase_servers)")?;
        let existing_cols: Vec<String> = stmt_cols
            .query_map([], |row| row.get::<_, String>(1))?
            .filter_map(|r| r.ok())
            .collect();

        let new_cols = [
            ("auto_start", "INTEGER NOT NULL DEFAULT 0"),
            ("auto_stop", "INTEGER NOT NULL DEFAULT 0"),
            ("intelligent_mode", "INTEGER NOT NULL DEFAULT 0"),
            ("startup_delay", "INTEGER NOT NULL DEFAULT 0"),
            ("startup_priority", "INTEGER NOT NULL DEFAULT 100"),
            ("branch", "TEXT NOT NULL DEFAULT 'default'"),
            ("ip_address", "TEXT DEFAULT ''"),
        ];

        for (col_name, col_type) in new_cols {
            if !existing_cols.contains(&col_name.to_string()) {
                println!("📦 ASE Migration: Adding '{}' column to ase_servers", col_name);
                conn.execute(
                    &format!("ALTER TABLE ase_servers ADD COLUMN {} {}", col_name, col_type),
                    [],
                )?;
            }
        }

        // Migrate existing ase_scheduler_settings if advanced_backup is missing
        {
            let mut stmt_ase_ss = conn.prepare("PRAGMA table_info(ase_scheduler_settings)")?;
            let ase_ss_columns: Vec<String> = stmt_ase_ss
                .query_map([], |row| row.get::<_, String>(1))?
                .filter_map(|r| r.ok())
                .collect();

            if !ase_ss_columns.contains(&"advanced_backup".to_string()) {
                println!("📦 ASE Migration: Adding 'advanced_backup' column to ase_scheduler_settings");
                conn.execute(
                    "ALTER TABLE ase_scheduler_settings ADD COLUMN advanced_backup INTEGER DEFAULT 0",
                    [],
                )?;
            }
        }

        // Migrate ase_scheduled_tasks columns
        {
            let mut stmt_tasks = conn.prepare("PRAGMA table_info(ase_scheduled_tasks)")?;
            let tasks_columns: Vec<String> = stmt_tasks
                .query_map([], |row| row.get::<_, String>(1))?
                .filter_map(|r| r.ok())
                .collect();

            if !tasks_columns.contains(&"command".to_string()) {
                println!("📦 ASE Migration: Adding 'command' column to ase_scheduled_tasks");
                conn.execute("ALTER TABLE ase_scheduled_tasks ADD COLUMN command TEXT", [])?;
            }
            if !tasks_columns.contains(&"message".to_string()) {
                println!("📦 ASE Migration: Adding 'message' column to ase_scheduled_tasks");
                conn.execute("ALTER TABLE ase_scheduled_tasks ADD COLUMN message TEXT", [])?;
            }
            if !tasks_columns.contains(&"pre_warning_minutes".to_string()) {
                println!("📦 ASE Migration: Adding 'pre_warning_minutes' column to ase_scheduled_tasks");
                conn.execute("ALTER TABLE ase_scheduled_tasks ADD COLUMN pre_warning_minutes INTEGER DEFAULT 0", [])?;
            }
        }

        Self::run_ase_mods_metadata_migration(conn)?;

        Ok(())
    }

    fn run_ase_mods_metadata_migration(conn: &Connection) -> Result<()> {
        let mut stmt = conn.prepare("PRAGMA table_info(ase_mods)")?;
        let columns: Vec<String> = stmt
            .query_map([], |row| row.get::<_, String>(1))?
            .filter_map(|r| r.ok())
            .collect();

        let metadata_columns = [
            ("description", "TEXT"),
            ("author", "TEXT"),
            ("preview_url", "TEXT"),
            ("subscribers", "TEXT"),
            ("file_size", "TEXT"),
            ("time_updated", "TEXT"),
            ("time_created", "TEXT"),
            ("tags", "TEXT"),
        ];

        for (col_name, col_type) in metadata_columns {
            if !columns.contains(&col_name.to_string()) {
                println!("📦 ASE Migration: Adding '{}' column to ase_mods", col_name);
                conn.execute(
                    &format!("ALTER TABLE ase_mods ADD COLUMN {} {}", col_name, col_type),
                    [],
                )?;
            }
        }

        // Ensure unique index on (server_id, workshop_id) — deduplicate first
        let has_unique_idx: bool = {
            let mut stmt = conn.prepare(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name='idx_ase_mods_unique_server_workshop'"
            )?;
            let count: i64 = stmt.query_row([], |row| row.get(0))?;
            count > 0
        };

        if !has_unique_idx {
            println!("📦 ASE Migration: Deduplicating ase_mods and creating unique index");
            // Remove duplicate rows, keeping the one with the highest id per (server_id, workshop_id)
            conn.execute(
                "DELETE FROM ase_mods WHERE id NOT IN (
                    SELECT MAX(id) FROM ase_mods GROUP BY server_id, workshop_id
                )",
                [],
            )?;
            conn.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_ase_mods_unique_server_workshop ON ase_mods(server_id, workshop_id)",
                [],
            )?;
            println!("  ✅ ase_mods unique index created");
        }

        Ok(())
    }

    fn run_boost_profiles_migration(conn: &Connection) -> Result<()> {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS boost_profiles (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                server_id INTEGER NOT NULL,
                name TEXT NOT NULL,
                xp_multiplier REAL DEFAULT 1.0,
                taming_multiplier REAL DEFAULT 1.0,
                harvest_multiplier REAL DEFAULT 1.0,
                mating_multiplier REAL DEFAULT 1.0,
                hatch_multiplier REAL DEFAULT 1.0,
                mature_multiplier REAL DEFAULT 1.0,
                active INTEGER DEFAULT 0,
                FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS ase_boost_profiles (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                server_id INTEGER NOT NULL,
                name TEXT NOT NULL,
                xp_multiplier REAL DEFAULT 1.0,
                taming_multiplier REAL DEFAULT 1.0,
                harvest_multiplier REAL DEFAULT 1.0,
                mating_multiplier REAL DEFAULT 1.0,
                hatch_multiplier REAL DEFAULT 1.0,
                mature_multiplier REAL DEFAULT 1.0,
                active INTEGER DEFAULT 0,
                FOREIGN KEY (server_id) REFERENCES ase_servers(id) ON DELETE CASCADE
            );"
        )?;
        Ok(())
    }

    fn run_plugin_migration(conn: &Connection) -> Result<()> {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS server_plugins (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                server_id INTEGER NOT NULL,
                folder_name TEXT NOT NULL,
                enabled INTEGER DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE,
                UNIQUE(server_id, folder_name)
            );

            CREATE INDEX IF NOT EXISTS idx_server_plugins_server_id ON server_plugins(server_id);"
        )?;
        Ok(())
    }

    fn run_api_loader_enabled_migration(conn: &Connection) -> Result<()> {
        let has_column = {
            let mut stmt = conn.prepare("PRAGMA table_info(servers)")?;
            let mut rows = stmt.query([])?;
            let mut found = false;
            while let Some(row) = rows.next()? {
                let name: String = row.get(1)?;
                if name == "api_loader_enabled" {
                    found = true;
                    break;
                }
            }
            found
        };

        if !has_column {
            conn.execute("ALTER TABLE servers ADD COLUMN api_loader_enabled INTEGER DEFAULT 1", [])?;
        }
        Ok(())
    }

    fn run_mods_thumbnail_migration(conn: &Connection) -> Result<()> {
        let has_column = {
            let mut stmt = conn.prepare("PRAGMA table_info(mods)")?;
            let mut rows = stmt.query([])?;
            let mut found = false;
            while let Some(row) = rows.next()? {
                let name: String = row.get(1)?;
                if name == "thumbnail_url" {
                    found = true;
                    break;
                }
            }
            found
        };

        if !has_column {
            conn.execute("ALTER TABLE mods ADD COLUMN thumbnail_url TEXT", [])?;
        }
        Ok(())
    }

    fn run_mods_last_updated_migration(conn: &Connection) -> Result<()> {
        let has_column = {
            let mut stmt = conn.prepare("PRAGMA table_info(mods)")?;
            let mut rows = stmt.query([])?;
            let mut found = false;
            while let Some(row) = rows.next()? {
                let name: String = row.get(1)?;
                if name == "last_updated" {
                    found = true;
                    break;
                }
            }
            found
        };

        if !has_column {
            conn.execute("ALTER TABLE mods ADD COLUMN last_updated TEXT", [])?;
        }
        Ok(())
    }

    fn run_mod_watchdog_migration(conn: &Connection) -> Result<()> {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS mod_watchdog_settings (
                server_id INTEGER PRIMARY KEY,
                enabled INTEGER NOT NULL DEFAULT 0,
                polling_interval_minutes INTEGER NOT NULL DEFAULT 60,
                safe_restart_mode INTEGER NOT NULL DEFAULT 1,
                maintenance_windows TEXT NOT NULL DEFAULT '[]',
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
            );"
        )?;
        Ok(())
    }

    fn run_servers_process_id_migration(conn: &Connection) -> Result<()> {
        let has_column = {
            let mut stmt = conn.prepare("PRAGMA table_info(servers)")?;
            let mut rows = stmt.query([])?;
            let mut found = false;
            while let Some(row) = rows.next()? {
                let name: String = row.get(1)?;
                if name == "process_id" {
                    found = true;
                    break;
                }
            }
            found
        };

        if !has_column {
            conn.execute("ALTER TABLE servers ADD COLUMN process_id INTEGER", [])?;
            println!("  ✅ Added missing process_id column to servers table.");
        }
        Ok(())
    }

    fn run_official_maps_migration(conn: &Connection) -> Result<()> {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS official_maps (
                map_id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                aliases TEXT NOT NULL DEFAULT '[]',
                description TEXT NOT NULL DEFAULT '',
                category TEXT NOT NULL DEFAULT 'released',
                dlc_type TEXT NOT NULL DEFAULT 'Official Release',
                steam_app_id INTEGER,
                release_date TEXT,
                image_url TEXT,
                local_image_path TEXT,
                color TEXT NOT NULL DEFAULT '#38bdf8',
                icon TEXT NOT NULL DEFAULT '🗺️',
                size TEXT NOT NULL DEFAULT 'Large (~10 GB)',
                source TEXT NOT NULL DEFAULT 'steam_dlc',
                last_synced_at TEXT
            );"
        )?;
        Ok(())
    }

    fn run_notifications_migration(conn: &Connection) -> Result<()> {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS app_notifications (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                message TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'system',
                severity TEXT NOT NULL DEFAULT 'info',
                source TEXT NOT NULL DEFAULT 'global',
                server_id INTEGER,
                server_name TEXT,
                is_read INTEGER NOT NULL DEFAULT 0,
                action_route TEXT,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_app_notifications_created ON app_notifications(created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_app_notifications_unread ON app_notifications(is_read);

            CREATE TABLE IF NOT EXISTS app_reminders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                message TEXT NOT NULL DEFAULT '',
                schedule_type TEXT NOT NULL DEFAULT 'daily',
                remind_at_time TEXT NOT NULL DEFAULT '09:00',
                days_of_week TEXT NOT NULL DEFAULT '0,1,2,3,4,5,6',
                remind_at_datetime TEXT,
                interval_minutes INTEGER NOT NULL DEFAULT 60,
                severity TEXT NOT NULL DEFAULT 'info',
                server_id INTEGER,
                server_type TEXT NOT NULL DEFAULT 'global',
                enabled INTEGER NOT NULL DEFAULT 1,
                notify_native_os INTEGER NOT NULL DEFAULT 1,
                include_in_daily_summary INTEGER NOT NULL DEFAULT 1,
                last_triggered_at TEXT,
                created_at TEXT NOT NULL
            );"
        )?;
        Ok(())
    }
}

const INVALID_DB_MOD_IDS: &[&str] = &["960144", "982315", "980421", "947113", "945244", "952876"];

/// Removes rogue or invalid legacy Forglar mod IDs from space-separated launch args without mangling valid IDs.
fn sanitize_rogue_mod_args(raw: &str) -> String {
    let mut out = Vec::new();
    for token in raw.split_whitespace() {
        let lower = token.to_ascii_lowercase();
        if let Some(val) = lower.strip_prefix("-mapmodid=") {
            if INVALID_DB_MOD_IDS.contains(&val.trim()) {
                continue;
            }
        }
        if let Some((_, val)) = token.split_once('=') {
            if lower.starts_with("-mods=") {
                let kept: Vec<&str> = val
                    .split(',')
                    .map(str::trim)
                    .filter(|id| !id.is_empty() && !INVALID_DB_MOD_IDS.contains(id))
                    .collect();
                if !kept.is_empty() {
                    out.push(format!("-mods={}", kept.join(",")));
                }
                continue;
            }
        }
        out.push(token.to_string());
    }
    out.join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fresh_db_has_crossplay_and_accepts_install_server_insert() {
        let dir = std::env::temp_dir().join(format!("asm-db-fresh-{}", rand::random::<u64>()));
        std::fs::create_dir_all(&dir).unwrap();
        let db = Database::new(dir.join("asa_manager.db")).unwrap();
        let conn = db.get_connection().unwrap();

        let cols: Vec<String> = conn
            .prepare("PRAGMA table_info(servers)")
            .unwrap()
            .query_map([], |row| row.get::<_, String>(1))
            .unwrap()
            .filter_map(Result::ok)
            .collect();
        for required in ["crossplay", "pve_mode", "use_store", "auto_update", "update_on_start"] {
            assert!(cols.contains(&required.to_string()), "missing column {required}");
        }

        // Exact INSERT issued by install_server in commands/server.rs
        conn.execute(
            "INSERT INTO servers (name, install_path, status, game_port, query_port, rcon_port,
             max_players, admin_password, server_password, map_name, session_name, server_type, custom_args, battleye, crossplay, pve_mode)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
            rusqlite::params![
                "TestServer",
                "C:\\Servers\\TestServer",
                "stopped",
                7777,
                27015,
                27020,
                70,
                "admin123",
                "",
                "TheIsland_WP",
                "Test Session",
                "ASA",
                "-ServerPlatform=ALL -crossplay",
                1,
                1,
                1
            ],
        )
        .expect("fresh DB insert with crossplay and pve_mode must succeed");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn legacy_status_migration_preserves_crossplay_and_extra_columns() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
             CREATE TABLE clusters (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
             CREATE TABLE servers (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 name TEXT NOT NULL,
                 server_type TEXT NOT NULL DEFAULT 'ASA',
                 install_path TEXT NOT NULL,
                 status TEXT NOT NULL DEFAULT 'stopped' CHECK(status IN ('stopped', 'running')),
                 game_port INTEGER NOT NULL DEFAULT 7777,
                 query_port INTEGER NOT NULL DEFAULT 27015,
                 rcon_port INTEGER NOT NULL DEFAULT 27020,
                 max_players INTEGER NOT NULL DEFAULT 70,
                 server_password TEXT DEFAULT '',
                 admin_password TEXT DEFAULT '',
                 map_name TEXT NOT NULL DEFAULT 'TheIsland_WP',
                 session_name TEXT NOT NULL DEFAULT 'Ark Server',
                 crossplay INTEGER DEFAULT 1,
                 pve_mode INTEGER DEFAULT 1,
                 use_store INTEGER DEFAULT 0
             );
             INSERT INTO servers (name, install_path, status, crossplay, pve_mode, use_store)
             VALUES ('Legacy', 'D:\\Legacy', 'stopped', 0, 0, 1);",
        )
        .unwrap();

        Database::run_status_migration(&conn).unwrap();
        Database::run_schema_repair(&mut conn).unwrap();

        let (status, crossplay, pve_mode, use_store): (String, i32, i32, i32) = conn
            .query_row(
                "SELECT status, crossplay, pve_mode, use_store FROM servers WHERE name = 'Legacy'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap();
        assert_eq!((status.as_str(), crossplay, pve_mode, use_store), ("stopped", 0, 0, 1));
        conn.execute("UPDATE servers SET status = 'online' WHERE name = 'Legacy'", [])
            .expect("online status must be permitted after migration");
    }

    #[test]
    fn sanitize_rogue_mod_args_strips_only_invalid_ids() {
        let raw = "-ServerPlatform=ALL -MapModID=947113 -mods=947113,123456,952876,960144 -crossplay";
        assert_eq!(
            sanitize_rogue_mod_args(raw),
            "-ServerPlatform=ALL -mods=123456 -crossplay"
        );
        let clean = "-ServerPlatform=ALL -MapModID=1009169 -mods=1009169,999999";
        assert_eq!(sanitize_rogue_mod_args(clean), clean);
    }
}

