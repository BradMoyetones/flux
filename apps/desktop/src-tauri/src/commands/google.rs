use std::collections::BTreeSet;
use std::sync::Arc;

use tauri::State;

use crate::errors::AppError;
use crate::services::google::Service;
use crate::state::AppState;

// Las cuentas están en la configuración: lo que cambia aquí llega por `config://changed`.

#[tauri::command]
pub async fn cmd_google_setup(state: State<'_, Arc<AppState>>, client_id: String, client_secret: String) -> Result<(), AppError> {
    state.google.set_up(&client_id, &client_secret).await
}

/// Termina cuando la persona acepta en el navegador. Devuelve el correo de la cuenta.
#[tauri::command]
pub async fn cmd_google_connect(state: State<'_, Arc<AppState>>, services: BTreeSet<Service>, account: Option<String>) -> Result<String, AppError> {
    state.google.connect(services, account).await
}

#[tauri::command]
pub fn cmd_google_cancel(state: State<'_, Arc<AppState>>) {
    state.google.cancel();
}

#[tauri::command]
pub async fn cmd_google_disconnect(state: State<'_, Arc<AppState>>, account: String, service: Service) -> Result<(), AppError> {
    state.google.disconnect(&account, service).await
}
