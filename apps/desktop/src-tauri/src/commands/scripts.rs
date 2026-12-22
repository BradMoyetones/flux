//! El permiso de los nodos que ejecutan código. Lo da la persona desde el editor o desde el chat, donde
//! ve el código antes; en modo autónomo lo da el asistente, porque la persona lo eligió así.

use std::sync::Arc;

use serde_json::Value;
use tauri::State;

use crate::errors::AppError;
use crate::services::scripts::{self, params::Param};
use crate::state::AppState;

#[tauri::command]
pub fn cmd_script_allowed(state: State<'_, Arc<AppState>>, node_type: String, config: Value) -> Result<bool, AppError> {
    state.db.script_allowed(&scripts::fingerprint(&node_type, &config).map_err(AppError::InvalidConfig)?)
}

#[tauri::command]
pub fn cmd_script_allow(state: State<'_, Arc<AppState>>, node_type: String, config: Value) -> Result<(), AppError> {
    state.db.allow_script(&scripts::fingerprint(&node_type, &config).map_err(AppError::InvalidConfig)?)
}

#[tauri::command]
pub fn cmd_script_params(language: String, code: String) -> Result<Vec<Param>, AppError> {
    scripts::params::params(&language, &code).map_err(AppError::InvalidConfig)
}
