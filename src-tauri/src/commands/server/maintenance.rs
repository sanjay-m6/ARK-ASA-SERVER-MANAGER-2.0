//! Shared ASA/ASE preflight. Signed keys are used only for process/maintenance state.
use super::{AppState, ServerUpdateGuard};
use std::path::Path;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

pub(crate) fn reserve(id: i64, ase: bool) -> Result<ServerUpdateGuard, String> {
    if id <= 0 || crate::commands::backup::is_restoring(id, ase) {
        return Err(format!("Server #{id} is unavailable or being restored."));
    }
    ServerUpdateGuard::try_acquire(if ase { -id } else { id })
        .ok_or_else(|| format!("Server #{id} already has a maintenance or startup operation in progress."))
}

pub(crate) fn target(state: &AppState, id: i64, ase: bool) -> Result<(String, String), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;
    let sql = if ase {
        "SELECT install_path, 'ASE' FROM ase_servers WHERE id=?1"
    } else {
        "SELECT install_path, COALESCE(server_type,'ASA') FROM servers WHERE id=?1"
    };
    let (path, engine): (String,String) = conn.query_row(sql, [id], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(|e| format!("Cannot resolve server #{id}: {e}"))?;
    if !Path::new(&path).is_absolute() || !Path::new(&path).is_dir() {
        return Err(format!("Server #{id} install folder is unavailable. Check the path and retry."));
    }
    Ok((path,engine))
}

fn count_distinct_process_roots(
    matched: &std::collections::HashMap<u32, Option<u32>>,
    all_parents: &std::collections::HashMap<u32, Option<u32>>,
) -> Vec<u32> {
    let mut roots = Vec::new();
    for &pid in matched.keys() {
        let mut has_matched_ancestor = false;
        let mut cursor = matched.get(&pid).copied().flatten();
        let mut seen = std::collections::HashSet::new();
        seen.insert(pid);
        for _ in 0..8 {
            let Some(parent) = cursor else { break; };
            if !seen.insert(parent) {
                break;
            }
            if matched.contains_key(&parent) {
                has_matched_ancestor = true;
                break;
            }
            cursor = all_parents.get(&parent).copied().flatten();
        }
        if !has_matched_ancestor {
            roots.push(pid);
        }
    }
    roots.sort_unstable();
    roots
}

/// Finds verified game-server root PIDs running out of `id`'s `ShooterGame/Binaries/Win64` folder.
/// Never matches executables from other server folders.
pub(crate) async fn find_matching_server_pids(
    app: &AppHandle,
    id: i64,
    ase: bool,
) -> Result<(bool, Vec<u32>), String> {
    let (root, engine) = target(&app.state::<AppState>(), id, ase)?;
    let app = app.clone();
    tokio::task::spawn_blocking(move || {
        use sysinfo::{ProcessRefreshKind, RefreshKind, System, UpdateKind};
        let state = app.state::<AppState>();
        let tracked = !ase && state.process_manager.is_running(id);
        let norm = |p: &Path| {
            p.to_string_lossy()
                .replace('\\', "/")
                .trim_start_matches("//?/")
                .trim_end_matches('/')
                .to_lowercase()
        };
        let base = Path::new(&root).join("ShooterGame/Binaries/Win64");
        let base_norm = norm(&base);
        let names = if engine.eq_ignore_ascii_case("ASE") {
            ["shootergameserver.exe", "serverapiloader.exe"]
        } else {
            ["arkascendedserver.exe", "asaapiloader.exe"]
        };
        let sys = System::new_with_specifics(
            RefreshKind::new().with_processes(ProcessRefreshKind::new().with_exe(UpdateKind::Always)),
        );
        let mut all_parents = std::collections::HashMap::new();
        let mut matched = std::collections::HashMap::new();
        let mut matched_names = std::collections::HashMap::new();
        for (pid, process) in sys.processes() {
            let pid_u32 = pid.as_u32();
            let parent_u32 = process.parent().map(|p| p.as_u32());
            all_parents.insert(pid_u32, parent_u32);
            let proc_name = process.name().to_string_lossy().into_owned();
            if !names.iter().any(|name| name.eq_ignore_ascii_case(&proc_name)) {
                continue;
            }
            let image = process.exe().ok_or_else(|| {
                format!(
                    "Cannot verify the owner of a running {engine} server. Check permissions and retry."
                )
            })?;
            if image.parent().map(&norm) == Some(base_norm.clone()) {
                matched.insert(pid_u32, parent_u32);
                matched_names.insert(pid_u32, proc_name);
            }
        }
        // Treat a single API-loader/bootstrapper + child game process tree as one server instance.
        let roots = count_distinct_process_roots(&matched, &all_parents);
        if roots.len() > 1 {
            let details = roots
                .iter()
                .map(|pid| {
                    let name = matched_names.get(pid).map(String::as_str).unwrap_or("server");
                    format!("{name} (PID {pid})")
                })
                .collect::<Vec<_>>()
                .join(", ");
            return Err(format!(
                "Multiple server processes use the same folder for #{id}: {details}. Check process ownership and retry."
            ));
        }
        Ok((tracked, roots))
    })
    .await
    .map_err(|e| format!("Cannot verify process state: {e}"))?
}

pub(crate) async fn running(app: &AppHandle, id: i64, ase: bool) -> Result<bool, String> {
    let (tracked, roots) = find_matching_server_pids(app, id, ase).await?;
    Ok(tracked || !roots.is_empty())
}

fn can_force_shutdown(id: i64, is_restoring: bool, is_updating: bool) -> Result<(), String> {
    if is_restoring {
        return Err(format!(
            "Cannot force stop server #{id} while a backup restore is in progress."
        ));
    }
    if is_updating {
        return Err(format!(
            "Cannot force stop server #{id} while an update or repair is in progress."
        ));
    }
    Ok(())
}

/// Explicitly requested, user-confirmed force termination for unresponsive/hung servers.
/// Never invoked silently by normal `stop_server`, updates, restarts, or scheduled tasks.
pub(crate) async fn force_shutdown(app: &AppHandle, id: i64, ase: bool) -> Result<bool, String> {
    use crate::services::guardian::GuardianState;
    if id <= 0 {
        return Err(format!("Invalid server ID: {id}"));
    }
    let key = if ase { -id } else { id };
    let is_restoring = crate::commands::backup::is_restoring(id, ase);
    let is_updating = crate::services::server_installer::ACTIVE_SERVER_UPDATES
        .lock()
        .map(|set| set.contains(&key) || set.contains(&id))
        .unwrap_or(false);
    can_force_shutdown(id, is_restoring, is_updating)?;

    let (tracked, roots) = find_matching_server_pids(app, id, ase).await?;
    if !tracked && roots.is_empty() {
        let _ = reconcile(app, id, ase).await;
        return Ok(false);
    }

    let state = app.state::<AppState>();
    if let Some(guardian) = app.try_state::<GuardianState>() {
        guardian.0.lock().await.mark_as_stopping(key).await;
    }

    // Disconnect RCON cleanly first (bounded) so no stale socket lingers.
    if let Some(rcon) = app.try_state::<crate::commands::rcon::RconState>() {
        let _ = tokio::time::timeout(Duration::from_secs(3), rcon.0.disconnect(key)).await;
    }

    if !ase {
        state
            .process_manager
            .set_pending_stop_reason(id, crate::services::process_manager::StopReason::UserAction);
        state
            .process_manager
            .stop_server_with_reason(id, crate::services::process_manager::StopReason::UserAction)
            .map_err(|e| format!("Force stop failed for server #{id}: {e}"))?;
    } else {
        // Kill only verified root PIDs belonging to this ASE server's install folder.
        let pids_to_kill = roots.clone();
        let kill_res = tokio::task::spawn_blocking(move || -> Result<(), String> {
            for pid in pids_to_kill {
                #[cfg(windows)]
                {
                    use crate::platform::CommandNoWindowExt;
                    let mut cmd = std::process::Command::new("taskkill");
                    cmd.args(["/PID", &pid.to_string(), "/T", "/F"]);
                    cmd.no_window();
                    let _ = cmd.output();
                }
                #[cfg(not(windows))]
                {
                    let _ = std::process::Command::new("kill")
                        .args(["-TERM", &pid.to_string()])
                        .output();
                    std::thread::sleep(Duration::from_millis(500));
                    let _ = std::process::Command::new("kill")
                        .args(["-KILL", &pid.to_string()])
                        .output();
                }
            }
            Ok(())
        })
        .await
        .map_err(|e| format!("Force stop worker failed: {e}"))?;
        kill_res?;
    }

    // Wait up to 5s for the OS process tree to disappear.
    let mut still_running = true;
    for _ in 0..10 {
        if !running(app, id, ase).await? {
            still_running = false;
            break;
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }

    let _ = reconcile(app, id, ase).await;
    if still_running {
        if let Some(guardian) = app.try_state::<GuardianState>() {
            guardian.0.lock().await.clear_stopping(key).await;
        }
        if !ase {
            state.process_manager.clear_pending_stop_reason(id);
        }
        return Err(format!(
            "Force stop could not confirm process exit for server #{id}. Check Task Manager and retry."
        ));
    }
    Ok(true)
}

pub(crate) async fn shutdown(app:&AppHandle,id:i64,ase:bool) -> Result<bool,String> {
    use crate::services::{ark_rcon::ShutdownCommandResult,guardian::GuardianState,rcon::check_reply};
    let state=app.state::<AppState>();
    if !running(app,id,ase).await? {return Ok(false);}
    let key=if ase {-id} else {id};
    let ah_db = app.clone();
    let (host, port, password): (String, u16, String) =
        crate::services::discord::bridge_core::run_db_blocking(
            if ase { "ASE" } else { "ASA" },
            "shutdown_rcon_lookup",
            move || {
                let st = ah_db
                    .try_state::<AppState>()
                    .ok_or_else(|| "Application state unavailable".to_string())?;
                let db = st.db.lock().map_err(|e| e.to_string())?;
                let conn = db.get_connection().map_err(|e| e.to_string())?;
                let sql = if ase {
                    "SELECT COALESCE(ip_address,''),rcon_port,COALESCE(NULLIF(rcon_password,''),admin_password) FROM ase_servers WHERE id=?1"
                } else {
                    "SELECT COALESCE(ip_address,''),rcon_port,admin_password FROM servers WHERE id=?1 AND COALESCE(rcon_enabled,1)<>0"
                };
                conn.query_row(sql, [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                    .map_err(|_| {
                        "RCON disabled or credentials missing. Enable RCON or use Force Stop."
                            .to_owned()
                    })
            },
        )
        .await??;
    let host=match host.trim() {""|"0.0.0.0"|"::"=>"127.0.0.1", s=>s};
    let password=password.split("?ServerPassword=").next().unwrap_or_default();
    if port==0 || password.trim().is_empty() { return Err("Cannot confirm SaveWorld. Configure RCON or use Force Stop.".into()); }
    let rcon=app.try_state::<crate::commands::rcon::RconState>().ok_or("RCON unavailable")?.0.clone();
    let saved=tokio::time::timeout(Duration::from_secs(28),async {
        if !rcon.connect(key,host,port,password).await?.success {return Err("RCON connection rejected".to_owned());}
        let response=rcon.save_world(key).await?;
        if !response.success { return Err("SaveWorld rejected".into()); }
        check_reply(response.data.as_deref().unwrap_or_default())
    }).await.map_err(|_|"SaveWorld timed out".to_owned()).and_then(|r|r);
    if let Err(e)=saved {
        if !running(app,id,ase).await? { return Ok(false); }
        return Err(format!("SaveWorld failed. {e}. You can use Force Stop if the server is unresponsive."));
    }
    tokio::time::sleep(Duration::from_secs(5)).await;
    if !running(app,id,ase).await? {return Ok(false);}
    if let Some(guardian)=app.try_state::<GuardianState>() {
        guardian.0.lock().await.mark_as_stopping(key).await;
    }
    if !ase { state.process_manager.set_pending_stop_reason(id,crate::services::process_manager::StopReason::UserAction); }
    let result=async {
        let sent=tokio::time::timeout(Duration::from_secs(10),rcon.send_shutdown_command(key,"DoExit")).await;
        if let Ok(Ok(ShutdownCommandResult::Acknowledged(body)))=&sent {check_reply(body)?;}
        // EOF after write is normal. A timeout or ack alone never proves shutdown.
        for _ in 0..30 {
            if !running(app,id,ase).await? {return Ok(true);}
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
        Err(format!("DoExit could not be confirmed for server #{id}. Stop it manually and retry."))
    }.await;
    let _=rcon.disconnect(key).await;
    if result.is_err() {
        if let Some(guardian)=app.try_state::<GuardianState>() {guardian.0.lock().await.clear_stopping(key).await;}
        if !ase {state.process_manager.clear_pending_stop_reason(id);}
    }
    result
}

pub(crate) async fn require_stopped(app: &AppHandle, id: i64, ase: bool) -> Result<(),String> {
    if running(app,id,ase).await? {
        return Err(format!("Server #{id} is already running. Confirm shutdown and retry."));
    }
    Ok(())
}

fn check_binary(path: &Path) -> Result<(),String> {
    use std::fs::OpenOptions;
    #[cfg(windows)]
    use std::os::windows::fs::OpenOptionsExt;
    let mut open = OpenOptions::new();
    open.read(true).write(true);
    #[cfg(windows)]
    open.share_mode(0);
    match open.open(path) {
        Ok(_) => Ok(()),
        // A missing executable requires repair and cannot be locked.
        Err(e) if e.kind()==std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Cannot open {} exclusively: {e}. Close the server and retry.", path.display())),
    }
}

fn check_files(root:&Path, engine:&str) -> Result<(),String> {
    let bin = root.join("ShooterGame/Binaries/Win64");
    let files = if engine.eq_ignore_ascii_case("ASE") {
        ["ShooterGameServer.exe", "ServerApiLoader.exe"]
    } else {
        ["ArkAscendedServer.exe", "AsaApiLoader.exe"]
    };
    for name in files { check_binary(&bin.join(name))?; }
    Ok(())
}

pub(crate) fn set_status(app: &AppHandle, id: i64, ase: bool, status: &str) -> Result<(),String> {
    let state = app.state::<AppState>();
    {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        let table = if ase { "ase_servers" } else { "servers" };
        let sql = format!("UPDATE {table} SET status=?1, process_id=CASE WHEN ?1='stopped' THEN NULL ELSE process_id END WHERE id=?2");
        if conn.execute(&sql, rusqlite::params![status,id]).map_err(|e| e.to_string())? != 1 {
            return Err(format!("Server #{id} disappeared during maintenance."));
        }
    }
    let _ = app.emit("server-status-change", serde_json::json!({
        "server_id": id, "is_ase": ase, "server_type": if ase { "ASE" } else { "ASA" }, "status": status
    }));
    Ok(())
}

pub(crate) async fn reconcile(app:&AppHandle, id:i64, ase:bool) -> Result<(),String> {
    let observed = running(app,id,ase).await;
    let status = match observed {
        Ok(false) => "stopped",
        Ok(true) => "running",
        Err(_) => "unknown",
    };
    set_status(app,id,ase,status)?;
    observed.map(|_| ())
}

pub(crate) fn alert(app:&AppHandle, id:i64, ase:bool, title:&str, cause:&str) {
    use crate::services::notifications::{NotificationDispatch, NotificationService};
    let source = if ase { "ASE" } else { "ASA" };
    let message = format!("{source} server #{id}: {cause}. Resolve the error and retry.");
    log::error!("{title} — {message}");
    let _ = app.emit("server_log", serde_json::json!({"server_id":id, "is_ase":ase,"line":&message,"is_stderr":true}));
    NotificationService::dispatch(app, NotificationDispatch {
        title, message:&message, source, category:"server", severity:"error", server_id:Some(id),
        server_name: None, action_route:Some(if ase { "/ase/servers" } else { "/servers" }.to_owned()),
        force_os_notification:false
    });
}

async fn after_backup<T>(
    coverage: Result<String,String>,
    launch: impl FnOnce(String) -> T,
) -> Result<T::Output,String> where T: std::future::Future {
    let message=coverage.map_err(|e| format!("Pre-update backup failed: {e}. Retry after correcting the backup destination"))?;
    Ok(launch(message).await)
}

// The caller owns the profile guard from before lookup through DB reconciliation.
pub(crate) async fn patch<T>(
    app: &AppHandle, id: i64, ase: bool, root: &str, engine: &str,
    install: impl std::future::Future<Output=Result<T,String>>,
) -> Result<T,String> {
    use crate::services::server_installer::{emit_install_step,run_install_job};
    run_install_job(app,root,None,async {
        let result = async {
            let state = app.state::<AppState>();
            if running(app,id,ase).await? {
                emit_install_step(app,root,"stopping",0.0,"Waiting for SaveWorld and server shutdown...",Some("info"));
                if ase {
                    crate::ase::services::launcher::AseLauncher::stop_server(id,&state).await?;
                } else {
                    super::stop_server(state.clone(),id).await?;
                }
            }
            require_stopped(app,id,ase).await?;
            set_status(app,id,ase,"updating")?;
            emit_install_step(app,root,"backing_up",0.0,"Checking backup policy and coverage...",Some("info"));
            after_backup(crate::commands::backup::require_update_backup(app,id,ase).await, |coverage| async move {
                emit_install_step(app,root,"preparing",0.0,&coverage,Some("info"));
                if target(&state,id,ase)?.0 != root {
                    return Err(format!("Server #{id} install path changed. Retry."));
                }
                require_stopped(app,id,ase).await?;
                let mut attempts = 0;
                while let Err(e) = check_files(Path::new(root),engine) {
                    if attempts >= 10 {return Err(e);}
                    attempts+=1;
                    tokio::time::sleep(Duration::from_millis(500)).await;
                }
                install.await
            }).await?
        }.await;
        let status = reconcile(app,id,ase).await;
        let outcome = match (result,status) {
            (Err(error),Err(status_error)) => Err(format!("{error}. Status check failed: {status_error}")),
            (Err(error),_)|(_,Err(error)) => Err(error),
            (Ok(value),_) => Ok(value)
        };
        if let Err(e)=&outcome { alert(app,id,ase,"Maintenance failed",e); }
        outcome
    }).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn disk_full_blocks_steamcmd() {
        let launches=std::cell::Cell::new(0);
        let res=after_backup(Err("disk full".to_owned()), |_| async { launches.set(launches.get()+1) }).await;
        assert!(res.unwrap_err().contains("disk full"));
        assert_eq!(launches.get(),0);
    }

    #[test]
    fn maintenance_guard_excludes_duplicate_start_and_releases_both_engines() {
        let id=9_810_043;
        let a=reserve(id,false).unwrap();
        let b=reserve(id,true).unwrap();
        assert!(reserve(id,false).is_err());
        assert!(reserve(id,true).is_err());
        drop((a,b));
        assert!(reserve(id,false).is_ok() && reserve(id,true).is_ok());
    }

    #[cfg(windows)]
    #[test]
    fn locked_executable_blocks_patch_without_changing_contents() {
        use std::os::windows::fs::OpenOptionsExt;
        let exe=std::env::temp_dir().join(format!("asm-lock-{}.test",std::process::id()));
        let mut f=std::fs::OpenOptions::new().write(true).create_new(true).share_mode(0).open(&exe).unwrap();
        std::io::Write::write_all(&mut f,b"fixture").unwrap();
        assert!(check_binary(&exe).is_err());
        drop(f);
        assert!(check_binary(&exe).is_ok());
        assert_eq!(std::fs::read(&exe).unwrap(),b"fixture");
        std::fs::remove_file(exe).unwrap();
    }

    #[test]
    fn api_loader_and_child_server_count_as_one_instance() {
        let mut all_parents = std::collections::HashMap::new();
        all_parents.insert(100, Some(10)); // AsaApiLoader.exe <- manager
        all_parents.insert(150, Some(100)); // optional wrapper <- loader
        all_parents.insert(200, Some(150)); // ArkAscendedServer.exe <- wrapper
        let mut matched = std::collections::HashMap::new();
        matched.insert(100, Some(10));
        matched.insert(200, Some(150));
        assert_eq!(count_distinct_process_roots(&matched, &all_parents), vec![100]);

        // Direct stub + child server (no wrapper)
        let mut direct = std::collections::HashMap::new();
        direct.insert(100, Some(10));
        direct.insert(200, Some(100));
        assert_eq!(count_distinct_process_roots(&direct, &direct), vec![100]);

        // Genuine duplicate independent launch in same folder still flagged
        let mut dup = std::collections::HashMap::new();
        dup.insert(100, Some(10));
        dup.insert(300, Some(20));
        assert_eq!(count_distinct_process_roots(&dup, &dup), vec![100, 300]);
    }

    #[test]
    fn force_shutdown_blocks_during_active_update_or_restore() {
        assert!(can_force_shutdown(5, true, false).unwrap_err().contains("backup restore"));
        assert!(can_force_shutdown(5, false, true).unwrap_err().contains("update or repair"));
        assert!(can_force_shutdown(5, false, false).is_ok());
    }
}
