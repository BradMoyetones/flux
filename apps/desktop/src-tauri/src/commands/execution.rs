use tauri::{AppHandle, command};
use std::sync::Arc;
use crate::models::workflow::{Given, Workflow};
use crate::core::runs;
use crate::services::scheduler::Scheduled;
use crate::errors::AppError;
use crate::state::AppState;

/// Con `from`, solo lo que cuelga de ese disparador. `inputs`: los datos de entrada, por clave.
#[command]
pub async fn cmd_execute_workflow(app: AppHandle, workflow: Workflow, from: Option<String>, inputs: Given) -> Result<(), AppError> {
    runs::start_run(&app, workflow, from.as_deref(), inputs, runs::Trigger::Manual)
}

/// Detiene el run en curso. Idempotente: si no hay nada ejecutándose devuelve Ok.
#[command]
pub async fn cmd_stop_workflow(app: AppHandle, workflow_id: String) -> Result<(), AppError> {
    runs::stop_run(&app, &workflow_id, None)?;
    Ok(())
}

/// Ejecuta un nodo suelto. Termina cuando termina el nodo.
#[command]
pub async fn cmd_test_node(app: AppHandle, workflow: Workflow, node_id: String, inputs: Given) -> Result<(), AppError> {
    runs::test_node(&app, workflow, &node_id, &inputs).await
}

#[command]
pub async fn cmd_stop_test(app: AppHandle, node_id: String) -> Result<(), AppError> {
    runs::stop_test(&app, &node_id)
}

#[derive(serde::Serialize)]
pub struct ActiveWorkflowsResponse {
    pub executing: Vec<String>,
    pub scheduled: Vec<Scheduled>,
}

#[command]
pub async fn cmd_get_active_workflows(state: tauri::State<'_, Arc<AppState>>) -> Result<ActiveWorkflowsResponse, AppError> {
    Ok(ActiveWorkflowsResponse { executing: state.turns.running(), scheduled: state.scheduler.scheduled() })
}
