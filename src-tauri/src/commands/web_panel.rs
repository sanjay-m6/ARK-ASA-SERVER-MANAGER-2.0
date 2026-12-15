use crate::services::web_panel::{
    self, WebPanelConfig, WebPanelStatus,
};
use crate::AppState;
use tauri::{AppHandle, State};

#[tauri::command]
pub async fn get_web_panel_status(state: State<'_, AppState>) -> Result<WebPanelStatus, String> {
    let cfg = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        web_panel::load_config(&conn)
    };
    Ok(web_panel::get_status(cfg))
}

#[tauri::command]
pub async fn save_web_panel_config(
    app: AppHandle,
    state: State<'_, AppState>,
    config: WebPanelConfig,
) -> Result<WebPanelStatus, String> {
    {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        web_panel::save_config(&conn, &config)?;
    }

    if config.enabled {
        web_panel::start_from_db(&app).await
    } else {
        web_panel::stop_server();
        Ok(web_panel::get_status(config))
    }
}

#[tauri::command]
pub async fn regenerate_web_panel_token(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<WebPanelStatus, String> {
    let cfg = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;
        let mut current = web_panel::load_config(&conn);
        current.api_token = web_panel::generate_token();
        web_panel::save_config(&conn, &current)?;
        current
    };

    if cfg.enabled {
        web_panel::start_from_db(&app).await
    } else {
        Ok(web_panel::get_status(cfg))
    }
}
