//! Registro de ejecuciones en curso (manuales y programadas).
//!
//! Un único punto de entrada para lanzar y detener runs, de modo que el estado
//! "ejecutando" sea coherente sin importar quién los dispare (botón, cron, etc.).

use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};

use crate::engine::context::Variables;
use crate::engine::run::{execute, RunEvent, Sink};
use crate::errors::AppError;
use crate::models::runtime::{NodeExecutionEvent, NodeStatus, WorkflowExecutionEvent};
use crate::models::workflow::Workflow;
use crate::services::notifications;
use crate::state::{ActiveRun, AppState};
use crate::storage::file_scanner::touch_workflow_metadata;

fn app_state(app: &AppHandle) -> Result<tauri::State<'_, Arc<AppState>>, AppError> {
    app.try_state::<Arc<AppState>>()
        .ok_or_else(|| AppError::Internal("AppState no disponible".into()))
}

pub fn is_running(app: &AppHandle, workflow_id: &str) -> bool {
    app.try_state::<Arc<AppState>>()
        .map(|s| {
            s.active_executions
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .contains_key(workflow_id)
        })
        .unwrap_or(false)
}

fn variables(state: Arc<AppState>) -> Variables {
    Arc::new(move |key| {
        state
            .config
            .read(|c| c.variables.iter().find(|v| v.key == key).cloned())
            .ok_or_else(|| format!("La variable '{key}' no existe"))
    })
}

/// Lleva lo que cuenta el motor al historial, a la interfaz y a las notificaciones.
fn report(app: &AppHandle, state: Arc<AppState>, workflow: &Workflow, run_id: String, trigger: String) -> Sink {
    let app = app.clone();
    let (id, name, path) = (workflow.id.clone(), workflow.name.clone(), workflow.path.clone());
    let node_ids: Vec<String> = workflow.nodes.iter().map(|n| n.id.clone()).collect();

    Arc::new(move |event| {
        let status_changed = |status| {
            let _ = app.emit("workflow://status", WorkflowExecutionEvent { workflow_id: id.clone(), status });
        };
        let saved = match event {
            RunEvent::Started => {
                let saved = state.db.run_started(&run_id, &id, &name, path.as_deref(), &trigger, &node_ids);
                status_changed(NodeStatus::Running);
                saved
            }
            RunEvent::Node { node_id, status, result, error } => {
                let saved = state.db.node_status(&run_id, &node_id, status.as_str(), error.as_deref());
                let event = NodeExecutionEvent { workflow_id: id.clone(), node_id, status, result, error };
                let _ = app.emit("workflow://node-status", event);
                saved
            }
            RunEvent::Finished { status, error } => {
                let saved = state.db.run_finished(&run_id, status.as_str(), error.as_deref());
                let _ = match &status {
                    NodeStatus::Success => notifications::notify_flow_success(&app, &name),
                    NodeStatus::Error => notifications::notify_flow_error(&app, &name, error.as_deref().unwrap_or_default()),
                    _ => Ok(()),
                };
                status_changed(status);
                saved
            }
        };
        if let Err(e) = saved {
            tracing::warn!("Historial: no se pudo registrar la ejecución de '{name}': {e}");
        }
    })
}

/// Suma la ejecución a las estadísticas del archivo. Se escribe sobre lo que hay AHORA en
/// disco (solo `metadata`), así no se pisan ediciones guardadas mientras corría.
async fn count_execution(app: &AppHandle, workflow: &Workflow) {
    let Some(path) = workflow.path.clone() else { return };
    let id = workflow.id.clone();
    let updated = tauri::async_runtime::spawn_blocking(move || touch_workflow_metadata(&path, &id).map(|m| (path, m)));
    if let Ok(Some((path, metadata))) = updated.await {
        let _ = app.emit("workflow://metadata-updated", serde_json::json!({ "path": path, "metadata": metadata }));
    }
}

/// Lanza un workflow en segundo plano. Política de solapamiento: **skip** — si ya hay
/// un run de ese workflow en curso devuelve `AlreadyRunning` y no lanza otro.
pub fn start_run(app: &AppHandle, workflow: Workflow, trigger: &str) -> Result<(), AppError> {
    let state = app_state(app)?;
    let app_state = Arc::clone(&state);
    let workflow_id = workflow.id.clone();
    let run_id = uuid::Uuid::new_v4().to_string();

    // Mantenemos el lock durante spawn+insert: si el workflow termina instantáneamente,
    // su tarea de limpieza espera a que la entrada exista antes de poder borrarla
    // (evita la entrada fantasma "ejecutando" para siempre).
    let mut active = state.active_executions.lock().unwrap_or_else(|e| e.into_inner());
    if active.contains_key(&workflow_id) {
        return Err(AppError::AlreadyRunning(workflow.name.clone()));
    }

    let app_task = app.clone();
    let run_id_task = run_id.clone();
    let sink = report(app, Arc::clone(&app_state), &workflow, run_id.clone(), trigger.to_string());
    let handle = tauri::async_runtime::spawn(async move {
        let registry = Arc::clone(&app_state.registry);
        // El motor ya informa del resultado por `sink`.
        let _ = execute(&workflow, registry, variables(Arc::clone(&app_state)), sink).await;
        count_execution(&app_task, &workflow).await;

        let mut active = app_state.active_executions.lock().unwrap_or_else(|e| e.into_inner());
        // Solo borramos NUESTRA entrada (no la de un run posterior del mismo workflow).
        if active.get(&workflow.id).is_some_and(|r| r.run_id == run_id_task) {
            active.remove(&workflow.id);
        }
    });

    active.insert(workflow_id, ActiveRun { run_id, handle });
    Ok(())
}

/// Detiene el run en curso de un workflow. Idempotente: devuelve `false` si no había
/// nada corriendo. Los nodos pendientes/en curso se marcan `cancelled` (ver `engine::run`).
pub fn stop_run(app: &AppHandle, workflow_id: &str) -> Result<bool, AppError> {
    let state = app_state(app)?;
    let run = state
        .active_executions
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(workflow_id);

    match run {
        Some(run) => {
            run.handle.abort();
            Ok(true)
        }
        None => Ok(false),
    }
}
