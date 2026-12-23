use std::sync::Arc;
use tauri::{command, State};

use crate::core::wholes::Whole;
use crate::errors::AppError;
use crate::state::AppState;
use crate::storage::db::{NodeRoundRecord, RunDetail, RunRecord};

/// Historial de ejecuciones, más recientes primero. `workflow_id` filtra por flujo.
#[command]
pub async fn cmd_list_runs(
    state: State<'_, Arc<AppState>>,
    workflow_id: Option<String>,
    limit: Option<u32>,
) -> Result<Vec<RunRecord>, AppError> {
    state.db.list_runs(workflow_id.as_deref(), limit.unwrap_or(50).min(500))
}

/// Detalle de un run con el estado de cada nodo.
#[command]
pub async fn cmd_get_run(state: State<'_, Arc<AppState>>, run_id: String) -> Result<Option<RunDetail>, AppError> {
    state.db.get_run(&run_id)
}

/// Las vueltas guardadas de un nodo que se repite.
#[command]
pub async fn cmd_node_rounds(state: State<'_, Arc<AppState>>, run_id: String, node_id: String) -> Result<Vec<NodeRoundRecord>, AppError> {
    state.db.node_rounds(&run_id, &node_id)
}

/// Lo que recibió y devolvió un nodo, entero, si se enseña recortado y aún se conserva: sin
/// `run_id`, lo último que hizo; con él, lo de esa ejecución y esa vuelta.
#[command]
pub async fn cmd_whole_result(
    state: State<'_, Arc<AppState>>,
    workflow_id: String,
    node_id: String,
    run_id: Option<String>,
    round: Option<Vec<usize>>,
) -> Result<Option<Whole>, AppError> {
    let moment = run_id.map(|run| (Some(run), round.unwrap_or_default()));
    Ok(state.wholes.get(&workflow_id, &node_id, moment))
}

/// Borra el historial (los runs en curso se conservan). Devuelve cuántos se borraron.
#[command]
pub async fn cmd_clear_runs(state: State<'_, Arc<AppState>>, workflow_id: Option<String>) -> Result<usize, AppError> {
    state.wholes.forget(workflow_id.as_deref());
    state.db.clear_runs(workflow_id.as_deref())
}
