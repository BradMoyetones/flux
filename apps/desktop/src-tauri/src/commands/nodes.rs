use std::sync::Arc;
use tauri::{command, State};

use crate::engine::spec::NodeSpec;
use crate::errors::AppError;
use crate::state::AppState;

/// Los nodos disponibles y cómo se configuran.
#[command]
pub fn cmd_list_nodes(state: State<'_, Arc<AppState>>) -> Vec<NodeSpec> {
    state.registry.specs()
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
