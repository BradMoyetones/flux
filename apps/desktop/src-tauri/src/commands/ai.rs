use std::sync::Arc;

use tauri::ipc::Channel;
use tauri::State;

use crate::errors::AppError;
use crate::services::ai::claude_code::{Exit, RunEvent, RunRequest, Status};
use crate::services::ai::provider::Provider;
use crate::services::ai::proxy::{BodyEvent, Head};
use crate::services::ai::FetchRequest;
use crate::state::AppState;
use crate::storage::db::{AiChat, AiChatSummary};

// El llavero puede quedarse esperando a que el usuario dé permiso: no se lee en el hilo principal.

/// Los proveedores que tienen key guardada.
#[tauri::command]
pub async fn cmd_ai_keys(state: State<'_, Arc<AppState>>) -> Result<Vec<Provider>, AppError> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || state.ai.providers_with_key()).await?
}

#[tauri::command]
pub async fn cmd_ai_save_key(state: State<'_, Arc<AppState>>, provider: Provider, key: String) -> Result<Vec<Provider>, AppError> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || state.ai.save_key(provider, &key)).await?
}

#[tauri::command]
pub async fn cmd_ai_delete_key(state: State<'_, Arc<AppState>>, provider: Provider) -> Result<Vec<Provider>, AppError> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || state.ai.delete_key(provider)).await?
}

/// Llama al proveedor con su key. Devuelve la cabecera; el cuerpo llega por `body`.
#[tauri::command]
pub async fn cmd_ai_fetch(
    state: State<'_, Arc<AppState>>,
    request: FetchRequest,
    body: Channel<BodyEvent>,
) -> Result<Head, AppError> {
    let local_url = state.config.read(|c| c.ai.local_url.clone());
    state.ai.fetch(request, &local_url, body).await
}

#[tauri::command]
pub fn cmd_ai_abort(state: State<'_, Arc<AppState>>, id: String) {
    state.ai.abort(&id);
}

/// Si Claude Code está instalado y con sesión.
#[tauri::command]
pub async fn cmd_claude_code_status(state: State<'_, Arc<AppState>>) -> Result<Status, AppError> {
    Ok(state.claude_code.status().await)
}

/// Los modelos que ofrece Claude Code con la sesión de la persona.
#[tauri::command]
pub async fn cmd_claude_code_models(state: State<'_, Arc<AppState>>) -> Result<serde_json::Value, AppError> {
    state.claude_code.models().await
}

/// Un mensaje a Claude Code. Termina cuando responde; lo que va diciendo llega por `events`.
#[tauri::command]
pub async fn cmd_claude_code_run(
    state: State<'_, Arc<AppState>>,
    request: RunRequest,
    events: Channel<RunEvent>,
) -> Result<Exit, AppError> {
    state.claude_code.run(request, events).await
}

#[tauri::command]
pub fn cmd_claude_code_tool_result(state: State<'_, Arc<AppState>>, run_id: String, call_id: String, content: String, is_error: bool) {
    state.claude_code.tool_result(&run_id, &call_id, content, is_error);
}

#[tauri::command]
pub fn cmd_claude_code_stop(state: State<'_, Arc<AppState>>, run_id: String) {
    state.claude_code.stop(&run_id);
}

// ──── conversaciones guardadas ────

/// Las conversaciones de un flujo, la última usada primero, por páginas.
#[tauri::command]
pub async fn cmd_ai_chats(
    state: State<'_, Arc<AppState>>,
    workflow_id: String,
    limit: u32,
    offset: u32,
) -> Result<Vec<AiChatSummary>, AppError> {
    state.db.list_chats(&workflow_id, limit.min(100), offset)
}

#[tauri::command]
pub async fn cmd_ai_chat(state: State<'_, Arc<AppState>>, id: String) -> Result<Option<AiChat>, AppError> {
    state.db.get_chat(&id)
}

#[tauri::command]
pub async fn cmd_ai_save_chat(state: State<'_, Arc<AppState>>, chat: AiChat) -> Result<(), AppError> {
    state.db.save_chat(&chat)
}

#[tauri::command]
pub async fn cmd_ai_delete_chat(state: State<'_, Arc<AppState>>, id: String) -> Result<(), AppError> {
    state.db.delete_chat(&id)
}
