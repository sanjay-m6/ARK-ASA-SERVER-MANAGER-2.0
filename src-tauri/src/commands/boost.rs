use crate::AppState;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BoostProfile {
    pub id: Option<i64>,
    pub server_id: i64,
    pub name: String,
    pub xp_multiplier: f64,
    pub taming_multiplier: f64,
    pub harvest_multiplier: f64,
    pub mating_multiplier: f64,
    pub hatch_multiplier: f64,
    pub mature_multiplier: f64,
    pub active: bool,
}

#[derive(Copy, Clone)]
enum BoostTable {
    Asa,
    Ase,
}

impl BoostTable {
    const fn name(self) -> &'static str {
        match self {
            BoostTable::Asa => "boost_profiles",
            BoostTable::Ase => "ase_boost_profiles",
        }
    }
}

fn map_boost_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<BoostProfile> {
    Ok(BoostProfile {
        id: Some(row.get(0)?),
        server_id: row.get(1)?,
        name: row.get(2)?,
        xp_multiplier: row.get(3)?,
        taming_multiplier: row.get(4)?,
        harvest_multiplier: row.get(5)?,
        mating_multiplier: row.get(6)?,
        hatch_multiplier: row.get(7)?,
        mature_multiplier: row.get(8)?,
        active: row.get::<_, i32>(9)? != 0,
    })
}

fn list_profiles_impl(conn: &Connection, table: BoostTable, server_id: i64) -> Result<Vec<BoostProfile>, String> {
    let sql = format!(
        "SELECT id, server_id, name, xp_multiplier, taming_multiplier, harvest_multiplier, \
         mating_multiplier, hatch_multiplier, mature_multiplier, active \
         FROM {} WHERE server_id = ?1 ORDER BY id ASC",
        table.name()
    );
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([server_id], map_boost_row)
        .map_err(|e| e.to_string())?;
    Ok(rows.filter_map(|r| r.ok()).collect())
}

fn save_profile_impl(conn: &Connection, table: BoostTable, profile: &BoostProfile) -> Result<(), String> {
    if profile.name.trim().is_empty() {
        return Err("Boost profile name cannot be empty".to_string());
    }
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;

    if profile.active {
        let deactivate_sql = format!("UPDATE {} SET active = 0 WHERE server_id = ?1", table.name());
        tx.execute(&deactivate_sql, [profile.server_id])
            .map_err(|e| e.to_string())?;
    }

    let active_int = if profile.active { 1 } else { 0 };
    if let Some(id) = profile.id {
        let update_sql = format!(
            "UPDATE {} SET name = ?1, xp_multiplier = ?2, taming_multiplier = ?3, \
             harvest_multiplier = ?4, mating_multiplier = ?5, hatch_multiplier = ?6, \
             mature_multiplier = ?7, active = ?8 WHERE id = ?9 AND server_id = ?10",
            table.name()
        );
        let updated = tx
            .execute(
                &update_sql,
                params![
                    profile.name.trim(),
                    profile.xp_multiplier,
                    profile.taming_multiplier,
                    profile.harvest_multiplier,
                    profile.mating_multiplier,
                    profile.hatch_multiplier,
                    profile.mature_multiplier,
                    active_int,
                    id,
                    profile.server_id,
                ],
            )
            .map_err(|e| e.to_string())?;
        if updated == 0 {
            return Err(format!("Boost profile {} not found for server {}", id, profile.server_id));
        }
    } else {
        let insert_sql = format!(
            "INSERT INTO {} (server_id, name, xp_multiplier, taming_multiplier, harvest_multiplier, \
             mating_multiplier, hatch_multiplier, mature_multiplier, active) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            table.name()
        );
        tx.execute(
            &insert_sql,
            params![
                profile.server_id,
                profile.name.trim(),
                profile.xp_multiplier,
                profile.taming_multiplier,
                profile.harvest_multiplier,
                profile.mating_multiplier,
                profile.hatch_multiplier,
                profile.mature_multiplier,
                active_int,
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    tx.commit().map_err(|e| e.to_string())
}

fn delete_profile_impl(conn: &Connection, table: BoostTable, id: i64) -> Result<(), String> {
    let sql = format!("DELETE FROM {} WHERE id = ?1", table.name());
    conn.execute(&sql, [id]).map_err(|e| e.to_string())?;
    Ok(())
}

fn get_active_profile_impl(
    conn: &Connection,
    table: BoostTable,
    server_id: i64,
) -> Result<Option<BoostProfile>, String> {
    let sql = format!(
        "SELECT id, server_id, name, xp_multiplier, taming_multiplier, harvest_multiplier, \
         mating_multiplier, hatch_multiplier, mature_multiplier, active \
         FROM {} WHERE server_id = ?1 AND active = 1 ORDER BY id DESC LIMIT 1",
        table.name()
    );
    conn.query_row(&sql, [server_id], map_boost_row)
        .optional()
        .map_err(|e| e.to_string())
}

fn activate_profile_impl(
    conn: &Connection,
    table: BoostTable,
    server_id: i64,
    id: i64,
) -> Result<(), String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let clear_sql = format!("UPDATE {} SET active = 0 WHERE server_id = ?1", table.name());
    tx.execute(&clear_sql, [server_id]).map_err(|e| e.to_string())?;

    let set_sql = format!("UPDATE {} SET active = 1 WHERE id = ?1 AND server_id = ?2", table.name());
    let updated = tx.execute(&set_sql, params![id, server_id]).map_err(|e| e.to_string())?;
    if updated == 0 {
        return Err(format!("Boost profile {} not found for server {}", id, server_id));
    }
    tx.commit().map_err(|e| e.to_string())
}

fn deactivate_profile_impl(conn: &Connection, table: BoostTable, server_id: i64) -> Result<(), String> {
    let sql = format!("UPDATE {} SET active = 0 WHERE server_id = ?1", table.name());
    conn.execute(&sql, [server_id]).map_err(|e| e.to_string())?;
    Ok(())
}

// ── ASA Boost Commands ──────────────────────────────────────────────────────

#[tauri::command]
pub async fn get_boost_profiles(state: State<'_, AppState>, server_id: i64) -> Result<Vec<BoostProfile>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    list_profiles_impl(&conn, BoostTable::Asa, server_id)
}

#[tauri::command]
pub async fn save_boost_profile(state: State<'_, AppState>, profile: BoostProfile) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    save_profile_impl(&conn, BoostTable::Asa, &profile)
}

#[tauri::command]
pub async fn delete_boost_profile(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    delete_profile_impl(&conn, BoostTable::Asa, id)
}

#[tauri::command]
pub async fn get_active_boost_profile(
    state: State<'_, AppState>,
    server_id: i64,
) -> Result<Option<BoostProfile>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    get_active_profile_impl(&conn, BoostTable::Asa, server_id)
}

#[tauri::command]
pub async fn activate_boost_profile(
    state: State<'_, AppState>,
    server_id: i64,
    id: i64,
) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    activate_profile_impl(&conn, BoostTable::Asa, server_id, id)
}

#[tauri::command]
pub async fn deactivate_boost_profile(state: State<'_, AppState>, server_id: i64) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    deactivate_profile_impl(&conn, BoostTable::Asa, server_id)
}

// ── ASE Boost Commands ──────────────────────────────────────────────────────

#[tauri::command]
pub async fn get_ase_boost_profiles(
    state: State<'_, AppState>,
    server_id: i64,
) -> Result<Vec<BoostProfile>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    list_profiles_impl(&conn, BoostTable::Ase, server_id)
}

#[tauri::command]
pub async fn save_ase_boost_profile(state: State<'_, AppState>, profile: BoostProfile) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    save_profile_impl(&conn, BoostTable::Ase, &profile)
}

#[tauri::command]
pub async fn delete_ase_boost_profile(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    delete_profile_impl(&conn, BoostTable::Ase, id)
}

#[tauri::command]
pub async fn get_active_ase_boost_profile(
    state: State<'_, AppState>,
    server_id: i64,
) -> Result<Option<BoostProfile>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    get_active_profile_impl(&conn, BoostTable::Ase, server_id)
}

#[tauri::command]
pub async fn activate_ase_boost_profile(
    state: State<'_, AppState>,
    server_id: i64,
    id: i64,
) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    activate_profile_impl(&conn, BoostTable::Ase, server_id, id)
}

#[tauri::command]
pub async fn deactivate_ase_boost_profile(state: State<'_, AppState>, server_id: i64) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    deactivate_profile_impl(&conn, BoostTable::Ase, server_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup_mem_db() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory db");
        conn.execute_batch(
            "CREATE TABLE boost_profiles (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                server_id INTEGER NOT NULL,
                name TEXT NOT NULL,
                xp_multiplier REAL DEFAULT 1.0,
                taming_multiplier REAL DEFAULT 1.0,
                harvest_multiplier REAL DEFAULT 1.0,
                mating_multiplier REAL DEFAULT 1.0,
                hatch_multiplier REAL DEFAULT 1.0,
                mature_multiplier REAL DEFAULT 1.0,
                active INTEGER DEFAULT 0
            );
            CREATE TABLE ase_boost_profiles (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                server_id INTEGER NOT NULL,
                name TEXT NOT NULL,
                xp_multiplier REAL DEFAULT 1.0,
                taming_multiplier REAL DEFAULT 1.0,
                harvest_multiplier REAL DEFAULT 1.0,
                mating_multiplier REAL DEFAULT 1.0,
                hatch_multiplier REAL DEFAULT 1.0,
                mature_multiplier REAL DEFAULT 1.0,
                active INTEGER DEFAULT 0
            );",
        )
        .expect("schema");
        conn
    }

    #[test]
    fn boost_profile_crud_and_single_active_invariant() {
        let conn = setup_mem_db();
        let p1 = BoostProfile {
            id: None,
            server_id: 1,
            name: "Weekend 2x".to_string(),
            xp_multiplier: 2.0,
            taming_multiplier: 3.0,
            harvest_multiplier: 2.0,
            mating_multiplier: 1.5,
            hatch_multiplier: 4.0,
            mature_multiplier: 4.0,
            active: true,
        };
        save_profile_impl(&conn, BoostTable::Asa, &p1).expect("save p1");

        let p2 = BoostProfile {
            id: None,
            server_id: 1,
            name: "Event 5x".to_string(),
            xp_multiplier: 5.0,
            taming_multiplier: 5.0,
            harvest_multiplier: 5.0,
            mating_multiplier: 5.0,
            hatch_multiplier: 10.0,
            mature_multiplier: 10.0,
            active: true,
        };
        save_profile_impl(&conn, BoostTable::Asa, &p2).expect("save p2");

        let list = list_profiles_impl(&conn, BoostTable::Asa, 1).expect("list");
        assert_eq!(list.len(), 2);
        assert!(!list[0].active, "saving active p2 must deactivate p1");
        assert!(list[1].active);

        let id1 = list[0].id.unwrap();
        activate_profile_impl(&conn, BoostTable::Asa, 1, id1).expect("activate p1");
        let active = get_active_profile_impl(&conn, BoostTable::Asa, 1).expect("get active").unwrap();
        assert_eq!(active.name, "Weekend 2x");

        deactivate_profile_impl(&conn, BoostTable::Asa, 1).expect("deactivate");
        assert!(get_active_profile_impl(&conn, BoostTable::Asa, 1).expect("none").is_none());

        delete_profile_impl(&conn, BoostTable::Asa, id1).expect("delete");
        assert_eq!(list_profiles_impl(&conn, BoostTable::Asa, 1).unwrap().len(), 1);
    }
}
