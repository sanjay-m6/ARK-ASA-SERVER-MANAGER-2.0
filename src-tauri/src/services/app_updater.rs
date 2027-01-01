//! Process-owned updater; all UI and tray actions refer to the same signed version.
use std::sync::{Mutex, atomic::{AtomicBool, Ordering}};
use std::time::{Duration, Instant};
use chrono::{Local, Timelike, Utc};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};
use super::notifications::{NotificationDispatch, NotificationService, is_within_quiet_hours};

const AUTO: &str = "app_update_auto_check";
const SKIP: &str = "app_update_skipped_versions";
const LAST: &str = "app_update_last_check";
const NOTIFIED: &str = "app_update_last_notified";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum Phase { #[default] Idle, Checking, Available, Downloading, Verifying, Ready, Installing, RestartRequired, Failed, Skipped }

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub revision: u64,
    pub phase: Phase,
    pub version: Option<String>,
    pub body: String,
    pub downloaded: u64,
    pub total: Option<u64>,
    pub error: Option<String>,
    pub last_check: Option<String>,
}
impl Snapshot {
    fn matches(&self, version: &str, phases: &[Phase]) -> bool {
        self.version.as_deref() == Some(version) && phases.contains(&self.phase)
    }
    fn progress(&mut self, chunk: usize, total: Option<u64>) {
        self.downloaded = self.downloaded.saturating_add(chunk as u64);
        self.total = total.filter(|n| *n > 0);
    }
}
#[derive(Default)]
struct Inner { snapshot: Snapshot, update: Option<Update>, bytes: Option<Vec<u8>> }
#[derive(Default)]
pub struct AppUpdater {
    inner: Mutex<Inner>,
    operation: tokio::sync::Mutex<()>,
    open_requested: AtomicBool,
    started: AtomicBool,
}
impl AppUpdater {
    fn snapshot(&self) -> Snapshot { self.inner.lock().unwrap_or_else(|e| e.into_inner()).snapshot.clone() }
    fn change(&self, app: &AppHandle, change: impl FnOnce(&mut Inner)) -> Snapshot {
        let snap = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            change(&mut inner);
            inner.snapshot.revision = inner.snapshot.revision.saturating_add(1);
            inner.snapshot.clone()
        };
        let _ = app.emit("app-update-state", &snap);
        snap
    }
}
fn setting(app: &AppHandle, key: &str) -> Option<String> {
    let state = app.try_state::<crate::AppState>()?;
    let db = state.db.lock().ok()?;
    db.get_setting(key).ok().flatten()
}
fn save(app: &AppHandle, key: &str, value: &str) -> Result<(), String> {
    let state = app.try_state::<crate::AppState>().ok_or("Manager is starting")?;
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.set_setting(key, value).map_err(|e| e.to_string())
}
fn skipped(app: &AppHandle) -> Vec<String> { setting(app, SKIP).and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default() }
fn due(app: &AppHandle) -> bool {
    if setting(app, AUTO).as_deref() == Some("false") { return false; }
    let Some(last) = setting(app, LAST).and_then(|s| chrono::DateTime::parse_from_rfc3339(&s).ok()) else { return true; };
    let age = Utc::now().signed_duration_since(last.with_timezone(&Utc));
    age.num_seconds() < 0 || age.num_hours() >= 24
}
#[tauri::command]
pub fn get_app_update_state(app: AppHandle) -> Snapshot {
    let mut snap = app.state::<AppUpdater>().snapshot();
    if snap.last_check.is_none() { snap.last_check = setting(&app, LAST); }
    snap
}
#[tauri::command]
pub fn configure_app_update(app: AppHandle, enabled: bool, skipped_versions: Vec<String>, migrate_only: bool) -> Result<(), String> {
    if migrate_only && setting(&app, AUTO).is_some() { return Ok(()); }
    save(&app, AUTO, if enabled {"true"} else {"false"})?;
    save(&app, SKIP, &serde_json::to_string(&skipped_versions).map_err(|e| e.to_string())?)?;
    Ok(())
}
pub fn open_view(app: &AppHandle) {
    app.state::<AppUpdater>().open_requested.store(true, Ordering::Release);
    let h = app.clone();
    let _ = app.run_on_main_thread(move || { crate::show_main_window_and_focus(&h); let _ = h.emit("app-update-open", ()); });
}
#[tauri::command]
pub fn take_app_update_open_request(app: AppHandle) -> bool {
    app.state::<AppUpdater>().open_requested.swap(false, Ordering::AcqRel)
}
fn native_allowed(app: &AppHandle) -> bool {
    let prefs = NotificationService::load_preferences(app);
    let now = Local::now();
    prefs.global_enabled && prefs.native_os_enabled && prefs.cat_updates
        && (!prefs.tray_only || NotificationService::is_window_backgrounded(app))
        && (!prefs.quiet_hours_enabled || !is_within_quiet_hours((now.hour(), now.minute()), &prefs.quiet_hours_start, &prefs.quiet_hours_end))
}
#[cfg(windows)]
fn toast_progress(snap: &Snapshot, status: &str) -> tauri_winrt_notification::Progress {
    let value = if matches!(snap.phase, Phase::Ready | Phase::Installing | Phase::RestartRequired) { 1.0 }
        else { snap.total.filter(|n| *n>0).map(|n| (snap.downloaded as f64/n as f64).clamp(0.0,1.0) as f32).unwrap_or(0.0) };
    let value_string = if snap.phase == Phase::Downloading && snap.total.is_none() { format!("{:.1} MB", snap.downloaded as f64/1_048_576.0) } else { format!("{:.0}%",value*100.0) };
    tauri_winrt_notification::Progress { tag:"asm-app-update".into(), title:"Application update".into(), status:status.into(), value, value_string }
}
#[cfg(windows)]
pub fn show_update_toast(app: &AppHandle, snap: &Snapshot, sound: bool) -> bool {
    use tauri_winrt_notification::{Toast, Sound, IconCrop};
    let Some(version)=snap.version.clone() else {return false;};
    let (status, action, label)=match snap.phase {
        Phase::Available => ("Ready to download","download","Download"),
        Phase::Downloading | Phase::Verifying => ("Downloading and verifying","open","View progress"),
        Phase::Ready => ("Verified and ready to install","install","Install update"),
        Phase::Failed => ("Update failed","open","View details"),
        Phase::Installing => ("Installing update","open","View details"),
        Phase::RestartRequired => ("Installed; restart Manager","open","View details"),
        _ => return false,
    };
    let h=app.clone(); let v=version.clone();
    let mut toast=Toast::new(&app.config().identifier).title(&format!("ARK Server Manager v{version}")).text1(status)
        .progress(&toast_progress(snap,status)).sound(sound.then_some(Sound::Default)).add_button(label,action)
        .on_activated(move |arg| {
            let h=h.clone(); let v=v.clone();
            match arg.as_deref() {
                Some("download") => { tauri::async_runtime::spawn(async move { if download_manager_update(h.clone(),v).await.is_err() { open_view(&h); } }); },
                Some("install") => { tauri::async_runtime::spawn(async move { if install_manager_update(h.clone(),v).await.is_err() { open_view(&h); } }); },
                _ => open_view(&h),
            }
            Ok(())
        });
    if let Some(icon)=super::notifications::ensure_windows_toast_icon_path(app) {toast=toast.icon(&icon,IconCrop::Square,"ARK Server Manager");}
    toast.show().is_ok()
}
#[cfg(not(windows))]
pub fn show_update_toast(_app:&AppHandle,_snap:&Snapshot,_sound:bool)->bool {false}
#[cfg(windows)]
fn progress_native(app:&AppHandle,snap:&Snapshot) {
    if native_allowed(app) { let toast=tauri_winrt_notification::Toast::new(&app.config().identifier); let _=toast.set_progress(&toast_progress(snap,"Downloading update")); }
}
#[cfg(not(windows))]
fn progress_native(_app:&AppHandle,_snap:&Snapshot){}
fn render_native(app:&AppHandle,snap:&Snapshot){if native_allowed(app){let _=show_update_toast(app,snap,false);}}

async fn check(app:AppHandle, manual:bool)->Result<Snapshot,String>{
    let state=app.state::<AppUpdater>();
    let _guard=state.operation.try_lock().map_err(|_|"Another update operation is in progress")?;
    let previous=state.snapshot();
    if matches!(previous.phase,Phase::Ready|Phase::Installing|Phase::RestartRequired){return Ok(previous);}
    if !manual && (setting(&app,AUTO).as_deref()==Some("false") || (previous.revision!=0 && !due(&app))){return Ok(previous);}
    state.change(&app,|i|{i.snapshot.phase=Phase::Checking;i.snapshot.error=None;});
    let result=async {app.updater_builder().timeout(Duration::from_secs(30)).build().map_err(|e|e.to_string())?.check().await.map_err(|e|e.to_string())}.await;
    match result{
        Ok(update)=>{
            let now=Utc::now().to_rfc3339(); let _=save(&app,LAST,&now);
            let skips=skipped(&app);
            let snap=state.change(&app,|i|{
                i.snapshot=Snapshot{revision:i.snapshot.revision,last_check:Some(now),..Default::default()};
                i.bytes=None;
                if let Some(ref u)=update{i.snapshot.version=Some(u.version.clone());i.snapshot.body=u.body.clone().unwrap_or_default();i.snapshot.phase=if !manual&&skips.contains(&u.version){Phase::Skipped}else{Phase::Available};}
                i.update=update;
            });
            if snap.phase==Phase::Available{
                let v=snap.version.as_deref().unwrap_or_default();
                if setting(&app,NOTIFIED).as_deref()!=Some(v){
                    let n=NotificationService::dispatch(&app,NotificationDispatch{title:&format!("App update v{v} available"),message:"Download and install from Notifications.",category:"update",severity:"info",source:"app-updater",server_id:None,server_name:None,action_route:Some("/settings?tab=updates".into()),force_os_notification:false});
                    if n.is_some(){let _=save(&app,NOTIFIED,v);}
                }
            }
            Ok(snap)
        }
        Err(e)=>{state.change(&app,|i|{i.snapshot.phase=Phase::Failed;i.snapshot.error=Some(e.clone());});Err(e)}
    }
}
#[tauri::command]
pub async fn check_manager_update(app:AppHandle)->Result<Snapshot,String>{check(app,true).await}
#[tauri::command]
pub async fn download_manager_update(app:AppHandle,version:String)->Result<Snapshot,String>{
    let state=app.state::<AppUpdater>();
    let _guard=state.operation.try_lock().map_err(|_|"Another update operation is in progress")?;
    let mut update={
        let i=state.inner.lock().unwrap_or_else(|e|e.into_inner());
        if !i.snapshot.matches(&version,&[Phase::Available,Phase::Failed,Phase::Skipped]){return Err("This notification is no longer current. Check again.".into());}
        i.update.clone().ok_or("Check for updates first")?
    };
    update.timeout=Some(Duration::from_secs(900));
    let snap=state.change(&app,|i|{i.bytes=None;i.snapshot.phase=Phase::Downloading;i.snapshot.error=None;i.snapshot.downloaded=0;i.snapshot.total=None;});
    render_native(&app,&snap);
    let mut last=Instant::now().checked_sub(Duration::from_secs(1)).unwrap_or_else(Instant::now);
    let mut progress=Snapshot::default();
    let result=tokio::time::timeout(Duration::from_secs(900),update.download(|chunk,length|{
        progress.progress(chunk,length);
        if last.elapsed()>=Duration::from_millis(500){
            let snap=state.change(&app,|i|{i.snapshot.downloaded=progress.downloaded;i.snapshot.total=progress.total;});
            progress_native(&app,&snap);last=Instant::now();
        }
    },||{state.change(&app,|i|i.snapshot.phase=Phase::Verifying);})).await;
    match result{
        Ok(Ok(bytes))=>{let len=bytes.len() as u64;let snap=state.change(&app,|i|{i.bytes=Some(bytes);i.snapshot.phase=Phase::Ready;i.snapshot.downloaded=len;i.snapshot.total=Some(len);});render_native(&app,&snap);Ok(snap)}
        bad=>{let error=match bad{Ok(Err(e))=>e.to_string(),_=>"Update download timed out".into()};let snap=state.change(&app,|i|{i.bytes=None;i.snapshot.phase=Phase::Failed;i.snapshot.error=Some(error.clone());});render_native(&app,&snap);Err(error)}
    }
}
async fn warn_active_users(app:&AppHandle,version:&str){
    let Some(state)=app.try_state::<crate::AppState>() else{return;};
    let message=format!("Server Manager is installing v{version}. Manager controls will temporarily restart.");
    let asa=crate::commands::server::get_all_servers(state.clone()).await.unwrap_or_default();
    let ase=crate::ase::commands::server::get_ase_servers(state.clone()).await.unwrap_or_default();
    let webhooks=[setting(app,"discord_webhook_url"),setting(app,"ase_discord_webhook_url")];
    let _=tokio::time::timeout(Duration::from_secs(15),async{
        if let Some(rcon)=app.try_state::<crate::RconState>(){
            for s in asa.iter().filter(|s|matches!(s.status,crate::models::ServerStatus::Online|crate::models::ServerStatus::Running)){let _=rcon.0.broadcast(s.id,&message).await;}
        }
        for s in ase.iter().filter(|s|matches!(s.status.as_str(),"online"|"running")){let _=crate::ase::commands::rcon::ase_rcon_broadcast(s.id,message.clone(),state.clone()).await;}
        let mut sent=std::collections::HashSet::new();let client=reqwest::Client::new();
        for url in webhooks.into_iter().flatten().filter(|u|u.starts_with("https://")||u.starts_with("http://")){
            if sent.insert(url.clone()){let _=client.post(url).json(&serde_json::json!({"embeds":[{"title":"System update initiated","description":message}]})).send().await;}
        }
    }).await;
}
#[tauri::command]
pub async fn install_manager_update(app:AppHandle,version:String)->Result<Snapshot,String>{
    let state=app.state::<AppUpdater>();
    let _guard=state.operation.try_lock().map_err(|_|"Another update operation is in progress")?;
    let (update,bytes)={
        let mut i=state.inner.lock().unwrap_or_else(|e|e.into_inner());
        if !i.snapshot.matches(&version,&[Phase::Ready]){return Err("Download and verify this exact version first".into());}
        (i.update.clone().ok_or("Update metadata unavailable")?,i.bytes.take().ok_or("Verified package unavailable")?)
    };
    let snap=state.change(&app,|i|{i.snapshot.phase=Phase::Installing;i.snapshot.error=None;});render_native(&app,&snap);
    warn_active_users(&app,&version).await;
    let result=tauri::async_runtime::spawn_blocking(move||update.install(bytes)).await;
    match result{
        Ok(Ok(()))=>{let snap=state.change(&app,|i|i.snapshot.phase=Phase::RestartRequired);render_native(&app,&snap);Ok(snap)}
        bad=>{let error=match bad{Ok(Err(e))=>e.to_string(),Err(e)=>e.to_string(),_=>unreachable!()};let snap=state.change(&app,|i|{i.snapshot.phase=Phase::Failed;i.snapshot.error=Some(error.clone());});render_native(&app,&snap);Err(error)}
    }
}
#[tauri::command]
pub async fn skip_manager_update(app:AppHandle,version:String)->Result<Snapshot,String>{
    let state=app.state::<AppUpdater>();
    let _guard=state.operation.try_lock().map_err(|_|"Another update operation is in progress")?;
    if !state.snapshot().matches(&version,&[Phase::Available,Phase::Failed]){return Err("This update cannot be skipped now".into());}
    let mut list=skipped(&app);if !list.contains(&version){list.push(version);}
    save(&app,SKIP,&serde_json::to_string(&list).map_err(|e|e.to_string())?)?;
    Ok(state.change(&app,|i|i.snapshot.phase=Phase::Skipped))
}
pub fn start_background(app:AppHandle){
    if app.state::<AppUpdater>().started.swap(true,Ordering::AcqRel){return;}
    tauri::async_runtime::spawn(async move{
        tokio::time::sleep(Duration::from_secs(30)).await;
        loop{
            if app.state::<AppUpdater>().snapshot().revision==0||due(&app){let _=check(app.clone(),false).await;}
            tokio::time::sleep(Duration::from_secs(3600)).await;
        }
    });
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test] fn stale_version_cannot_install(){let s=Snapshot{version:Some("5.2.7".into()),phase:Phase::Ready,..Default::default()};assert!(s.matches("5.2.7",&[Phase::Ready]));assert!(!s.matches("5.2.6",&[Phase::Ready]));assert!(!s.matches("5.2.7",&[Phase::Available]));}
    #[test] fn progress_unknown_size(){let mut s=Snapshot::default();s.progress(512,None);s.progress(512,Some(0));assert_eq!((s.downloaded,s.total),(1024,None));s.progress(1024,Some(4096));assert_eq!((s.downloaded,s.total),(2048,Some(4096)));}
    #[tokio::test] async fn single_operation_lock(){let s=AppUpdater::default();let g=s.operation.try_lock().unwrap();assert!(s.operation.try_lock().is_err());drop(g);assert!(s.operation.try_lock().is_ok());}
}
