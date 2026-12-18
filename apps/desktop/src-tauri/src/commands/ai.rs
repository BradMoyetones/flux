use std::sync::Arc;

use tauri::ipc::Channel;
use tauri::State;

use crate::errors::AppError;
use crate::services::ai::provider::Provider;
use crate::services::ai::proxy::{BodyEvent, Head};
use crate::services::ai::FetchRequest;
use crate::state::AppState;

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
