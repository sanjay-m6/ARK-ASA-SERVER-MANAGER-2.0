use crate::AppState;
use crate::models::{DiscordUser, SupportTicket};
use serde::Serialize;
use tauri::State;

#[derive(Serialize)]
pub struct PointsUpdateResult {
    pub success: bool,
    pub new_balance: i32,
    pub error: Option<String>,
}

fn query_support_tickets(
    conn: &rusqlite::Connection,
    status_filter: Option<&str>,
) -> Result<Vec<SupportTicket>, String> {
    let mapper = |row: &rusqlite::Row<'_>| {
        Ok(SupportTicket {
            id: row.get(0)?,
            discord_user_id: row.get(1)?,
            steam_id: row.get(2)?,
            issue_text: row.get(3)?,
            status: row.get(4)?,
            admin_notes: row.get(5)?,
            created_at: row.get(6)?,
            resolved_at: row.get(7)?,
        })
    };

    if let Some(status) = status_filter.map(str::trim).filter(|s| !s.is_empty()) {
        let mut stmt = conn
            .prepare(
                "SELECT id, discord_user_id, steam_id, issue_text, status, admin_notes, created_at, resolved_at \
                 FROM support_tickets WHERE status = ?1 ORDER BY created_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let tickets = stmt
            .query_map(rusqlite::params![status], mapper)
            .map_err(|e| e.to_string())?
            .filter_map(|t| t.ok())
            .collect();
        Ok(tickets)
    } else {
        let mut stmt = conn
            .prepare(
                "SELECT id, discord_user_id, steam_id, issue_text, status, admin_notes, created_at, resolved_at \
                 FROM support_tickets ORDER BY created_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let tickets = stmt
            .query_map([], mapper)
            .map_err(|e| e.to_string())?
            .filter_map(|t| t.ok())
            .collect();
        Ok(tickets)
    }
}

#[tauri::command]
pub async fn get_support_tickets(
    state: State<'_, AppState>,
    status_filter: Option<String>,
) -> Result<Vec<SupportTicket>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    query_support_tickets(&conn, status_filter.as_deref())
}

#[tauri::command]
pub async fn update_ticket_status(
    state: State<'_, AppState>,
    ticket_id: i64,
    status: String,
    admin_notes: Option<String>,
) -> Result<bool, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    
    let resolved_at = if status == "resolved" || status == "closed" {
        Some(chrono::Utc::now().to_rfc3339())
    } else {
        None
    };
    
    conn.execute(
        "UPDATE support_tickets SET status = ?1, admin_notes = ?2, resolved_at = COALESCE(?3, resolved_at) WHERE id = ?4",
        rusqlite::params![status, admin_notes, resolved_at, ticket_id],
    ).map_err(|e| e.to_string())?;
    
    Ok(true)
}

#[tauri::command]
pub async fn get_discord_users(
    state: State<'_, AppState>,
) -> Result<Vec<DiscordUser>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    let mut stmt = conn.prepare("SELECT discord_id, steam_id, discord_username, linked_at FROM discord_users").map_err(|e| e.to_string())?;
    
    let users = stmt.query_map([], |row| {
        Ok(DiscordUser {
            discord_id: row.get(0)?,
            steam_id: row.get(1)?,
            discord_username: row.get(2)?,
            linked_at: row.get(3)?,
        })
    }).map_err(|e| e.to_string())?
    .filter_map(|t| t.ok())
    .collect();
    
    Ok(users)
}

#[tauri::command]
pub async fn add_player_points(
    state: State<'_, AppState>,
    steam_id: String,
    points: i32,
) -> Result<PointsUpdateResult, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    
    conn.execute(
        "UPDATE player_stats SET points = points + ?1 WHERE steam_id = ?2",
        rusqlite::params![points, steam_id],
    ).map_err(|e| e.to_string())?;
    
    let current_points: i32 = conn.query_row(
        "SELECT points FROM player_stats WHERE steam_id = ?1",
        rusqlite::params![steam_id],
        |row| row.get(0)
    ).unwrap_or(0);
    
    Ok(PointsUpdateResult {
        success: true,
        new_balance: current_points,
        error: None,
    })
}

#[cfg(test)]
mod tests {
    use super::query_support_tickets;

    #[test]
    fn support_ticket_status_filter_is_parameterized() {
        let conn = rusqlite::Connection::open_in_memory().expect("in-memory sqlite");
        conn.execute_batch(
            "CREATE TABLE support_tickets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                discord_user_id TEXT NOT NULL,
                steam_id TEXT,
                issue_text TEXT NOT NULL,
                status TEXT NOT NULL,
                admin_notes TEXT,
                created_at TEXT NOT NULL,
                resolved_at TEXT
            );
            INSERT INTO support_tickets (discord_user_id, steam_id, issue_text, status, admin_notes, created_at)
            VALUES ('u1', 's1', 'stuck', 'open', NULL, '2026-01-01T00:00:00Z');
            INSERT INTO support_tickets (discord_user_id, steam_id, issue_text, status, admin_notes, created_at)
            VALUES ('u2', 's2', 'fixed', 'resolved', NULL, '2026-01-02T00:00:00Z');",
        )
        .expect("seed");

        let all = query_support_tickets(&conn, None).expect("all");
        assert_eq!(all.len(), 2);

        let open = query_support_tickets(&conn, Some("open")).expect("open");
        assert_eq!(open.len(), 1);
        assert_eq!(open[0].discord_user_id.as_deref(), Some("u1"));

        let sqli = query_support_tickets(&conn, Some("' OR '1'='1")).expect("sqli safe");
        assert!(sqli.is_empty(), "SQL injection payload must match 0 rows");
    }
}
