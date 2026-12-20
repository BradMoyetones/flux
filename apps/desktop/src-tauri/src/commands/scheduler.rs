use tauri::{command, AppHandle, State};
use chrono::{DateTime, Utc};
use crate::models::workflow::Workflow;
use crate::services::scheduler::preview;
use crate::state::AppState;
use std::sync::Arc;
use crate::errors::AppError;
use crate::plugins::whatsapp::plugin::accounts_used;

#[command]
pub async fn cmd_schedule_workflow(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    workflow: Workflow,
) -> Result<(), AppError> {
    let accounts = accounts_used(&workflow);
    state.scheduler.schedule_workflow(workflow).await?;
    state.wa_manager.start_in_background(&app, accounts);
    Ok(())
}

#[command]
pub async fn cmd_unschedule_workflow(
    state: State<'_, Arc<AppState>>,
    workflow_id: String,
) -> Result<(), AppError> {
    state.scheduler.unschedule_workflow(&workflow_id).await
}

/// Cuándo saltaría un nodo «Horario» con esta configuración, o por qué no es válida.
#[command]
pub async fn cmd_next_run(app: AppHandle, config: serde_json::Value) -> Result<Option<DateTime<Utc>>, AppError> {
    preview(&config, &crate::storage::config::get_default_timezone(&app))
}
