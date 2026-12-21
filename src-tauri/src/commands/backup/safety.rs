use super::*;
use crate::services::backup_service::{self as archive, err, Roots, CATEGORIES};
use crate::services::ini_parser::IniParser;
use rusqlite::{Connection,OptionalExtension};
use std::{collections::BTreeMap, fs, path::Path};
use tauri::Manager;

#[derive(Clone)]
pub(crate) struct Profile {
    pub id:i64,
    pub ase:bool,
    pub name:String,
    pub base:PathBuf,
    pub roots:Roots,
    pub status:String,
    pub backup_dir:PathBuf,
}

fn key(id:i64,ase:bool)->i64 {if ase {-id} else {id}}

pub(crate) fn profile(conn:&Connection,id:i64,ase:bool)->Result<Profile,String> {
    if id<=0 {return Err("Invalid profile ID".into());}
    let sql=if ase {
        "SELECT name,install_path,status,COALESCE(extra_args,''), (SELECT cluster_dir FROM ase_clusters c WHERE c.id=s.cluster_id OR c.name=s.cluster_id OR c.id IN (SELECT cluster_id FROM ase_cluster_servers WHERE server_id=s.id) ORDER BY c.id LIMIT 1) FROM ase_servers s WHERE s.id=?1"
    }else{
        "SELECT name,install_path,status,COALESCE(custom_args,''), (SELECT cluster_path FROM clusters c WHERE c.id=s.cluster_id OR c.id IN (SELECT cluster_id FROM cluster_servers WHERE server_id=s.id) ORDER BY c.id LIMIT 1) FROM servers s WHERE s.id=?1"
    };
    let (name,base,status,args,shared):(String,String,String,String,Option<String>)=conn.query_row(sql,[id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?))).map_err(err)?;
    let folder:Option<String>=conn.query_row("SELECT value FROM settings WHERE key=?1",[if ase{"ase_user_config_folder"}else{"user_config_folder"}],|r|r.get(0)).optional().map_err(err)?;
    let base_path=PathBuf::from(&base);
    let mut roots=Roots::local(&base_path,ase);
    if let Some(folder)=folder.filter(|x|!x.trim().is_empty()){
        if !Path::new(&folder).is_dir(){return Err(format!("Configured folder unavailable for profile {id}"));}
        roots.0[1]=if ase{crate::ase::commands::config::get_config_path(&base,Some(&folder))}
            else{crate::commands::config::get_config_write_dir(&base,"ASA",Some(&folder))};
    }
    let ini=roots.0[1].join("GameUserSettings.ini");
    let text=if ini.try_exists().map_err(err)?{IniParser::read_file_to_string(&ini).map_err(err)?}else{String::new()};
    let flag=regex::Regex::new(r#"(?i)(?:^|\s)-ClusterDirOverride=(?:"([^"]+)"|([^\s]+))"#).map_err(err)?;
    let manual=flag.captures(&args).and_then(|c|c.get(1).or_else(||c.get(2))).map(|v|v.as_str().to_owned());
    let ase_override=if ase && IniParser::get_value(&text,"ASM2","UseClusterDirectoryOverride").is_some_and(|v|v.eq_ignore_ascii_case("true")||v=="1"){
        IniParser::get_value(&text,"ASM2","ClusterDirectoryOverride")
    }else{None};
    if let Some(path)=manual.or(ase_override).or(shared).or_else(||IniParser::get_value(&text,"ServerSettings","ClusterDirOverride")).filter(|x|!x.trim().is_empty()) {
        let dir=PathBuf::from(path.trim().trim_matches('"'));
        if !dir.is_absolute() || dir.parent().is_none(){return Err("Invalid shared cluster directory".into());}
        roots.0[3]=dir;
    }
    let backup_dir=if ase{base_path.join("Backups")}else{
        let custom:Option<String>=conn.query_row("SELECT custom_backup_dir FROM backup_policies WHERE server_id=?1",[id],|r|r.get::<_,Option<String>>(0)).optional().map_err(err)?.flatten();
        let base=custom.filter(|s|!s.trim().is_empty()).map(PathBuf::from).unwrap_or_else(crate::platform::Platform::default_backup_dir);
        BackupService::get_backup_dir(&base,id)
    };
    Ok(Profile{id,ase,name,base:base_path,roots,status,backup_dir})
}

fn canonical(path:&Path)->String {
    let path=path.canonicalize().unwrap_or_else(|_|path.to_path_buf());
    let s=path.to_string_lossy().replace('\\',"/").trim_end_matches('/').to_owned();
    if cfg!(windows){s.to_lowercase()}else{s}
}

pub(crate) fn affected(conn:&Connection,p:&Profile,flags:[bool;4])->Result<Vec<Profile>,String>{
    let mut profiles=vec![p.clone()];
    if flags[1] || flags[3] {
        for ase in [false,true]{
            let mut stmt=conn.prepare(if ase {"SELECT id FROM ase_servers"}else{"SELECT id FROM servers"}).map_err(err)?;
            for row in stmt.query_map([],|r|r.get::<_,i64>(0)).map_err(err)?{
                let id=row.map_err(err)?;
                if id==p.id && ase==p.ase {continue;}
                let other=profile(conn,id,ase)?;
                if [1,3].into_iter().any(|i|flags[i] && canonical(&other.roots.0[i])==canonical(&p.roots.0[i])){
                    profiles.push(other);
                }
            }
        }
    }
    profiles.sort_by_key(|p|key(p.id,p.ase));
    Ok(profiles)
}

lazy_static::lazy_static! {
    static ref RESTORING: Mutex<HashSet<i64>> = Mutex::new(HashSet::new());
}
pub fn is_restoring(id:i64,ase:bool)->bool { RESTORING.lock().map(|s|s.contains(&key(id,ase))).unwrap_or(true) }

pub(crate) struct Maintenance {
    _updates:Vec<crate::commands::server::ServerUpdateGuard>,
    _backups:Vec<BackupLockGuard>,
    ids:Vec<i64>,
}
impl Drop for Maintenance {
    fn drop(&mut self) {
        if let Ok(mut active)=RESTORING.lock(){for id in &self.ids {active.remove(id);}}
    }
}
impl Maintenance {
    pub fn acquire(state:&AppState,profiles:&[Profile])->Result<Self,String> {
        let mut guard=Self{_updates:vec![],_backups:vec![],ids:vec![]};
        for p in profiles {
            let id=key(p.id,p.ase);
            if guard.ids.contains(&id){continue;}
            guard._updates.push(crate::commands::server::ServerUpdateGuard::try_acquire(id).ok_or("Server is updating")?);
            guard._backups.push(BackupLockGuard::try_acquire(id).ok_or("Backup or restore already active")?);
            RESTORING.lock().map_err(err)?.insert(id);
            guard.ids.push(id);
        }
        for p in profiles {
            if !matches!(p.status.to_lowercase().as_str(),"stopped"|"crashed"|"offline") ||
                state.process_manager.is_running(key(p.id,p.ase)) ||
                crate::services::process_manager::find_game_server_pid_by_install_path(&p.base.to_string_lossy(),if p.ase{"ASE"}else{"ASA"},None,None,None,None).is_some() {
                return Err(format!("Stop {} (#{}) before modifying these files",p.name,p.id));
            }
        }
        Ok(guard)
    }
}

pub async fn require_update_backup(app:&tauri::AppHandle, server_id:i64, is_ase:bool)->Result<String,String>{
    let state=app.state::<AppState>();
    let (required,shared)={
        let db=state.db.lock().map_err(err)?;
        let conn=db.get_connection().map_err(err)?;
        if is_ase{
            conn.query_row("SELECT backup_on_update,include_cluster_backup FROM ase_scheduler_settings WHERE server_id=?1",[server_id],|r|Ok((r.get::<_,bool>(0)?,r.get::<_,bool>(1)?))).optional().map_err(err)?.unwrap_or((false,false))
        }else{
            (conn.query_row("SELECT backup_before_update FROM backup_policies WHERE server_id=?1",[server_id],|r|r.get::<_,bool>(0)).optional().map_err(err)?.unwrap_or(true),false)
        }
    };
    if !required {return Ok("Pre-update backup disabled by policy".into());}
    let p={
        let db=state.db.lock().map_err(err)?;
        let conn=db.get_connection().map_err(err)?;
        profile(&conn,server_id,is_ase)?
    };
    let roots=p.roots.clone();
    let mut flags=tokio::task::spawn_blocking(move||roots.available()).await.map_err(err)??;
    flags[0]=true;
    flags[1]=true;
    flags[3]=shared;
    let opts=archive::options(flags);
    let backup=if is_ase {
        crate::ase::commands::backup::create_archive(server_id,&state,BackupType::PreUpdate,opts).await?
    }else{
        create_backup(state,server_id,BackupType::PreUpdate.to_string(),Some(opts)).await?
    };
    if !backup.verified || [backup.includes_saves,backup.includes_configs,backup.includes_mods,backup.includes_cluster]!=flags {
        return Err("Pre-update backup incomplete. Check storage and retry.".into());
    }
    Ok(format!("Verified backup #{} covers {}",backup.id,CATEGORIES.iter().enumerate().filter_map(|(i,c)|flags[i].then_some(*c)).collect::<Vec<_>>().join(", ")))
}

#[derive(serde::Serialize)]
#[serde(rename_all="camelCase")]
pub struct RestorePreview {
    source:PathBuf,
    destinations:[PathBuf;4],
    counts:[usize;4],
    overwrites:[usize;4],
    affected_profiles:Vec<String>,
    legacy:bool,
    token:String,
}

struct Input {
    path:PathBuf,
    hash:Option<String>,
    flags:Option<[bool;4]>,
    size:i64,
}

fn source(conn:&Connection,backup:i64,id:i64,ase:bool)->Result<Input,String>{
    let sql=if ase{"SELECT path,hash,size_bytes FROM ase_backups WHERE id=?1 AND server_id=?2"}
        else{"SELECT file_path,hash,size,includes_saves,includes_configs,includes_mods,includes_cluster FROM backups WHERE id=?1 AND server_id=?2"};
    conn.query_row(sql,[backup,id],|r|Ok(Input{path:PathBuf::from(r.get::<_,String>(0)?),hash:r.get(1)?,size:r.get(2)?,
        flags:if ase{None}else{Some([r.get(3)?,r.get(4)?,r.get(5)?,r.get(6)?])}})).map_err(|e|format!("Backup does not belong to this profile or is unavailable: {e}"))
}

pub(crate) fn verify_record(conn:&Connection,backup:i64)->Result<impl FnOnce()->Result<bool,String>,String>{
    conn.execute("UPDATE backups SET verified=0 WHERE id=?1",[backup]).map_err(err)?;
    let id=conn.query_row("SELECT server_id FROM backups WHERE id=?1",[backup],|r|r.get(0)).map_err(err)?;
    let source=source(conn,backup,id,false)?;
    Ok(move||{
        let meta=fs::metadata(&source.path).map_err(|e|format!("Missing or unreadable archive: {e}"))?;
        if meta.len() as i64!=source.size{return Err("Corrupt archive: size changed".into());}
        BackupService::inspect(&source.path,Some(id),source.hash.as_deref(),source.flags,false)?;
        Ok(true)
    })
}

struct Temporary(Option<PathBuf>);
impl Drop for Temporary {fn drop(&mut self){if let Some(path)=&self.0{let _=fs::remove_file(path);}}}

fn prepare(src:&Input, p:&Profile, affected:&[Profile], opts:&RestoreOptions, token:Option<String>, commit:bool)->Result<RestorePreview,String>{
    use sha2::{Digest,Sha256};
    // Legacy ASE directories are snapshotted for this operation, never altered.
    let temp=if src.path.is_dir() && p.ase{
        let roots=Roots(CATEGORIES.map(|c|src.path.join(c)));
        let options=archive::options(roots.available()?);
        Temporary(Some(BackupService::create_at(&roots,&p.backup_dir,p.id,BackupType::Manual,&options)?.file_path))
    }else{Temporary(None)};
    let path=temp.0.as_ref().unwrap_or(&src.path);
    let fp=archive::fingerprint(path)?;
    if temp.0.is_none() && (fp.size as i64!=src.size || src.hash.as_ref().is_some_and(|h|*h!=fp.sha256)){
        return Err("Corrupt backup: size or hash mismatch".into());
    }
    let (files,legacy)=BackupService::inspect(path,Some(p.id),None,None,true)?;
    let flags=archive::selected(opts);
    let mut counts=[0;4];
    let mut overwrites=[0;4];
    let mut targets=BTreeMap::new();
    for name in files.keys() {
        let (cat,rel)=name.split_once('/').ok_or("Invalid archive")?;
        let i=CATEGORIES.iter().position(|c|*c==cat).ok_or("Unknown backup category")?;
        let dest=p.roots.0[i].join(rel);
        counts[i]+=1;
        if dest.try_exists().map_err(err)? {overwrites[i]+=1;}
        if flags[i]{targets.insert(name.clone(),dest);}
    }
    let affected_profiles:Vec<_>=affected.iter().map(|a|format!("{} #{} · {}",if a.ase{"ASE"}else{"ASA"},a.id,a.name)).collect();
    let digest=hex::encode(Sha256::digest(serde_json::to_vec(&(&src.path,&files,&p.roots.0,flags,overwrites,&affected_profiles)).map_err(err)?));
    if commit {
        if token.as_ref().is_some_and(|t|*t!=digest){return Err("Restore preview changed. Review again before restoring.".into());}
        if (legacy || temp.0.is_some()) && token.is_none(){return Err("Legacy backup requires explicit review in Backups".into());}
        for i in 0..4 { if flags[i] && counts[i]==0{return Err(format!("Backup lacks {}",CATEGORIES[i]));} }
        archive::commit_files(path,&targets,&p.backup_dir.join("recovery"),&fp.sha256)?;
    }
    Ok(RestorePreview{source:src.path.clone(),destinations:p.roots.0.clone(),counts,overwrites,affected_profiles,legacy:legacy||temp.0.is_some(),token:digest})
}

pub(crate) async fn run_restore(state:State<'_,AppState>,id:i64,backup:i64,ase:bool,opts:RestoreOptions,token:Option<String>,commit:bool)->Result<RestorePreview,String>{
    let (src,p,profiles)={
        let db=state.db.lock().map_err(err)?;
        let conn=db.get_connection().map_err(err)?;
        let src=source(&conn,backup,id,ase)?;
        let p=profile(&conn,id,ase)?;
        let profiles=affected(&conn,&p,archive::selected(&opts))?;
        (src,p,profiles)
    };
    let guard=if commit {Some(Maintenance::acquire(&state,&profiles)?)} else {None};
    tokio::task::spawn_blocking(move||{
        let _guard=guard;
        prepare(&src,&p,&profiles,&opts,token,commit)
    }).await.map_err(err)?
}

#[tauri::command]
pub async fn preview_restore(state:State<'_,AppState>,server_id:i64,backup_id:i64,is_ase:bool,options:RestoreOptions)->Result<RestorePreview,String>{
    run_restore(state,server_id,backup_id,is_ase,options,None,false).await
}

#[tauri::command]
pub async fn apply_restore(state:State<'_,AppState>,server_id:i64,backup_id:i64,is_ase:bool,options:RestoreOptions,token:String)->Result<(),String>{
    run_restore(state,server_id,backup_id,is_ase,options,Some(token),true).await.map(|_|())
}
