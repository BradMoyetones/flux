use std::sync::Arc;

use tauri::{command, State};

use crate::services::approvals::Approval;
use crate::state::AppState;

/// Los permisos que esperan respuesta, del más antiguo al más nuevo.
#[command]
pub fn cmd_list_approvals(state: State<'_, Arc<AppState>>) -> Vec<Approval> {
    state.approvals.list()
}

/// `false` si ya nadie esperaba esa respuesta: se acabó el tiempo o se detuvo el flujo.
#[command]
pub fn cmd_answer_approval(state: State<'_, Arc<AppState>>, id: String, allowed: bool) -> bool {
    state.approvals.answer(&id, allowed)
}
