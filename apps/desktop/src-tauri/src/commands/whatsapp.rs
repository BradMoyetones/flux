use std::sync::Arc;

use serde_json::Value;
use tauri::{command, AppHandle, State};

use crate::errors::AppError;
use crate::services::whatsapp_manager::Account;
use crate::state::AppState;

#[command]
pub fn cmd_wa_list_accounts(state: State<'_, Arc<AppState>>) -> Vec<Account> {
    state.wa_manager.list()
}

/// Conecta una cuenta; si no existe o perdió el vínculo, inicia la vinculación por QR.
#[command]
pub async fn cmd_wa_start(app: AppHandle, state: State<'_, Arc<AppState>>, account: String) -> Result<(), AppError> {
    state.wa_manager.start(&app, &account, true).await
}

#[command]
pub async fn cmd_wa_stop(app: AppHandle, state: State<'_, Arc<AppState>>, account: String) -> Result<(), AppError> {
    state.wa_manager.stop(&app, &account).await
}

#[command]
pub async fn cmd_wa_remove(app: AppHandle, state: State<'_, Arc<AppState>>, account: String) -> Result<bool, AppError> {
    state.wa_manager.remove(&app, &account).await
}

#[command]
pub async fn cmd_wa_contacts(app: AppHandle, state: State<'_, Arc<AppState>>, account: String) -> Result<Value, AppError> {
    state.wa_manager.call(&app, &account, "contacts", Value::Null).await
}

#[command]
pub async fn cmd_wa_groups(app: AppHandle, state: State<'_, Arc<AppState>>, account: String) -> Result<Value, AppError> {
    state.wa_manager.call(&app, &account, "groups", Value::Null).await
}
