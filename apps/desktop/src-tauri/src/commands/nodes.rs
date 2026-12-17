use std::sync::Arc;
use tauri::{command, State};

use crate::engine::spec::NodeSpec;
use crate::state::AppState;

/// Los nodos disponibles y cómo se configuran.
#[command]
pub fn cmd_list_nodes(state: State<'_, Arc<AppState>>) -> Vec<NodeSpec> {
    state.registry.specs()
}
