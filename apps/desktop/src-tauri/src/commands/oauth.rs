use std::sync::Arc;

use tauri::State;

use crate::errors::AppError;
use crate::services::oauth::NewAccess;
use crate::state::AppState;

// Los accesos están en la configuración: lo que cambia aquí llega por `config://changed`.

/// Termina cuando hay un token: si es con una cuenta, cuando la persona acepta en el navegador.
#[tauri::command]
pub async fn cmd_oauth_connect(state: State<'_, Arc<AppState>>, access: NewAccess) -> Result<(), AppError> {
    state.oauth.connect(access).await
}

#[tauri::command]
pub fn cmd_oauth_cancel(state: State<'_, Arc<AppState>>) {
    state.oauth.cancel();
}

#[tauri::command]
pub async fn cmd_oauth_remove(state: State<'_, Arc<AppState>>, name: String) -> Result<(), AppError> {
    state.oauth.remove(&name).await
}
