use crate::ase::models::AseBackup;
use crate::commands::backup::{safety,BackupLockGuard};
use crate::models::{Backup,BackupOptions,BackupType,RestoreOptions};
use crate::services::backup_service::{BackupService,err};
use crate::AppState;
use std::path::Path;
use tauri::State;

pub(crate) async fn create_archive(server_id:i64,state:&State<'_,AppState>,kind:BackupType,options:BackupOptions)->Result<Backup,String>{
    if safety::is_restoring(server_id, true) {
        return Err("Cannot create backup while an ASE backup restore is in progress for this server.".into());
    }
    let _guard=BackupLockGuard::try_acquire(-server_id).ok_or("ASE backup or restore in progress")?;
    let p={
        let db=state.db.lock().map_err(err)?;
        let conn=db.get_connection().map_err(err)?;
        safety::profile(&conn,server_id,true)?
    };
    let is_online = matches!(
        p.status.to_ascii_lowercase().as_str(),
        "running" | "online" | "starting"
    );
    let mode_label = if is_online { "online" } else { "offline" };
    log::info!(
        "[Backup] server_id={} engine=ASE type={} state={} rcon_required=false save_world_required=false result=started",
        server_id,
        kind.to_string(),
        mode_label
    );
    let qty=crate::ase::commands::config::read_ase_config(server_id,state.clone()).await.ok().map(|c|c.backup_quantity).unwrap_or(0);
    let mut b=tokio::task::spawn_blocking(move||BackupService::create_at(&p.roots,&p.backup_dir,server_id,kind,&options)).await.map_err(err)??;
    let db_res: Result<i64, String> = (|| {
        let db=state.db.lock().map_err(err)?;
        let conn=db.get_connection().map_err(err)?;
        b.is_protected=matches!(b.backup_type,BackupType::PreWipe);
        conn.execute("INSERT INTO ase_backups(server_id,path,size_bytes,created_at,hash,backup_type,is_protected) VALUES(?,?,?,?,?,?,?)",
            rusqlite::params![server_id,b.file_path.to_string_lossy(),b.size,b.created_at,b.hash,b.backup_type.to_string(),b.is_protected]).map_err(err)?;
        let inserted = conn.last_insert_rowid();
        if qty>0 {
            let ids={
                let mut stmt=conn.prepare("SELECT id FROM ase_backups WHERE server_id=?1 AND is_protected=0 ORDER BY created_at DESC,id DESC LIMIT -1 OFFSET ?2").map_err(err)?;
                let rows=stmt.query_map([server_id,qty as i64],|r|r.get::<_,i64>(0)).map_err(err)?.collect::<Result<Vec<_>,_>>().map_err(err)?;
                rows
            };
            for id in ids {
                if id!=inserted {delete_record(&conn,id)?;}
            }
        }
        Ok(inserted)
    })();
    b.id = match db_res {
        Ok(id) => id,
        Err(e) => {
            let preserved = b.file_path.display().to_string();
            log::error!(
                "[Backup] server_id={} engine=ASE state={} archive=verified db_registration=failed path={} error={}",
                server_id,
                mode_label,
                preserved,
                e
            );
            return Err(format!(
                "ASE backup archive was created and verified at '{preserved}', but database registration failed: {e}. The archive has been preserved."
            ));
        }
    };
    log::info!(
        "[Backup] server_id={} engine=ASE backup_id={} type={} state={} result=verified size_bytes={}",
        server_id,
        b.id,
        b.backup_type.to_string(),
        mode_label,
        b.size
    );
    crate::services::notifications::NotificationService::dispatch(
        &state.app_handle,
        crate::services::notifications::NotificationDispatch {
            title:&format!("Backup completed — {}",p.name),
            message:&if is_online {
                format!("ASE archive verified ({} bytes)", b.size)
            } else {
                format!("ASE archive completed while offline and verified ({} bytes)", b.size)
            },
            category:"backup",severity:"success",source:"ASE",server_id:Some(server_id),server_name:Some(p.name),
            action_route:Some("/ase/backups".into()),force_os_notification:false,
        },
    );
    Ok(b)
}

#[tauri::command]
pub async fn create_ase_backup(server_id:i64,state:State<'_,AppState>)->Result<AseBackup,String>{
    create_ase_backup_with_options(server_id,state,BackupOptions::default()).await
}
#[tauri::command]
pub async fn create_ase_backup_with_options(server_id:i64,state:State<'_,AppState>,options:BackupOptions)->Result<AseBackup,String>{
    let b=create_archive(server_id,&state,BackupType::Manual,options).await?;
    Ok(AseBackup{id:b.id,server_id,path:b.file_path.to_string_lossy().into_owned(),size_bytes:b.size as u64,created_at:b.created_at})
}

#[tauri::command]
pub async fn list_ase_backups(server_id: i64, state: State<'_, AppState>) -> Result<Vec<AseBackup>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;

    let mut stmt = conn.prepare(
        "SELECT id, server_id, path, size_bytes, created_at FROM ase_backups WHERE server_id = ?1 ORDER BY created_at DESC"
    ).map_err(|e| e.to_string())?;

    let mut backups = Vec::new();
    let mut rows = stmt.query([server_id]).map_err(|e| e.to_string())?;
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        backups.push(AseBackup {
            id: row.get(0).map_err(|e| e.to_string())?,
            server_id: row.get(1).map_err(|e| e.to_string())?,
            path: row.get(2).map_err(|e| e.to_string())?,
            size_bytes: row.get::<_, i64>(3).map_err(|e| e.to_string())? as u64,
            created_at: row.get(4).map_err(|e| e.to_string())?,
        });
    }
    Ok(backups)
}

#[tauri::command]
pub async fn restore_ase_backup(backup_id: i64, server_id: i64, state: State<'_, AppState>) -> Result<(), String> {
    safety::run_restore(state,server_id,backup_id,true,RestoreOptions::default(),None,true).await.map(|_|())
}

fn delete_record(conn:&rusqlite::Connection,id:i64)->Result<(),String>{
    let (path,server,protected):(String,i64,bool)=conn.query_row("SELECT path,server_id,is_protected FROM ase_backups WHERE id=?1",[id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).map_err(err)?;
    if protected || safety::is_restoring(server,true){return Err("ASE backup is pinned or protected".into());}
    let path=Path::new(&path);
    if path.is_dir() {
        if !path.file_name().is_some_and(|s|s.to_string_lossy().starts_with("ase_backup_")) || path.is_symlink(){
            return Err("Unexpected ASE backup folder. Record retained.".into());
        }
        std::fs::remove_dir_all(path)
    }else{std::fs::remove_file(path)}.map_err(|e|format!("Cannot remove backup #{id}. Check file locks and retry: {e}"))?;
    conn.execute("DELETE FROM ase_backups WHERE id=?1",[id]).map_err(err)?;
    Ok(())
}
#[tauri::command]
pub async fn delete_ase_backup(backup_id:i64,state:State<'_,AppState>)->Result<(),String>{
    let db=state.db.lock().map_err(err)?;
    let conn=db.get_connection().map_err(err)?;
    delete_record(&conn,backup_id)
}
