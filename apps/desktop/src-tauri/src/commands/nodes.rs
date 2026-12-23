use std::sync::Arc;
use tauri::{command, State};

use crate::engine::spec::{with_defaults, NodeSpec};
use crate::errors::AppError;
use crate::state::AppState;
use crate::storage::library::ConnectorUse;

/// Los nodos disponibles y cómo se configuran.
#[command]
pub fn cmd_list_nodes(state: State<'_, Arc<AppState>>) -> Vec<NodeSpec> {
    state.registry.specs()
}

/// Los flujos guardados que usan ese conector, y con qué cuentas.
#[command]
pub async fn cmd_connector_users(state: State<'_, Arc<AppState>>, connector: String) -> Result<Vec<ConnectorUse>, AppError> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || state.library.users_of(&connector, &state.registry.specs()))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

/// Configuración de un nodo a partir de un texto pegado, como un comando cURL.
#[command]
pub fn cmd_import_node(state: State<'_, Arc<AppState>>, node_type: String, text: String) -> Result<serde_json::Value, AppError> {
    let (_, plugin) = state
        .registry
        .get(&node_type)
        .ok_or_else(|| AppError::InvalidConfig(format!("No existe el nodo '{node_type}'")))?;
    plugin.import(&text).map_err(AppError::InvalidConfig)
}

/// El nodo como texto, para usarlo fuera de Flux: lo contrario de `cmd_import_node`.
#[command]
pub fn cmd_export_node(state: State<'_, Arc<AppState>>, node_type: String, config: serde_json::Map<String, serde_json::Value>) -> Result<String, AppError> {
    let (spec, plugin) = state
        .registry
        .get(&node_type)
        .ok_or_else(|| AppError::InvalidConfig(format!("No existe el nodo '{node_type}'")))?;
    plugin.export(&with_defaults(&spec.fields, &config)).map_err(AppError::InvalidConfig)
}
