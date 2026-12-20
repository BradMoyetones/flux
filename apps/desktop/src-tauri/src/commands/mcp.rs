use std::sync::Arc;

use tauri::State;

use crate::errors::AppError;
use crate::services::mcp::connections::{Known, NewServer};
use crate::state::{AppState, McpPermission};

// Los servidores están en la configuración: lo que cambia aquí llega por `config://changed`.

/// Termina cuando responde y, si pide una cuenta, cuando la persona acepta en el navegador.
#[tauri::command]
pub async fn cmd_mcp_connect(state: State<'_, Arc<AppState>>, server: NewServer) -> Result<(), AppError> {
    state.mcp.connect(server).await
}

#[tauri::command]
pub fn cmd_mcp_cancel(state: State<'_, Arc<AppState>>) {
    state.mcp.cancel();
}

#[tauri::command]
pub async fn cmd_mcp_remove(state: State<'_, Arc<AppState>>, name: String) -> Result<(), AppError> {
    state.mcp.remove(&name).await
}

#[tauri::command]
pub async fn cmd_mcp_tools(state: State<'_, Arc<AppState>>, name: String) -> Result<Vec<Known>, AppError> {
    state.mcp.tools(&name).await.map_err(AppError::Connection)
}

#[tauri::command]
pub fn cmd_mcp_allow(state: State<'_, Arc<AppState>>, name: String, tool: String, permission: Option<McpPermission>) -> Result<(), AppError> {
    state.mcp.allow(&name, &tool, permission)
}
