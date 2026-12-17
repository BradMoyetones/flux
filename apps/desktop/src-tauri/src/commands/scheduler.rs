use tauri::{command, AppHandle, State};
use crate::models::workflow::Workflow;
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

#[command]
pub async fn cmd_list_scheduled(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<String>, AppError> {
    Ok(state.scheduler.list_scheduled().await)
}
