//! Registro de ejecuciones en curso (manuales y programadas).
//!
//! Un único punto de entrada para lanzar y detener runs, de modo que el estado
//! "ejecutando" sea coherente sin importar quién los dispare (botón, cron, etc.).

use std::sync::Arc;
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager};

use crate::engine::context::ExecutionContext;
use crate::engine::interpolate::resolve_inputs;
use crate::engine::run::{execute, execute_one, NodeReport, RunEvent, Sink};
use crate::errors::AppError;
use crate::models::runtime::{NodeExecutionEvent, NodeStatus, WorkflowExecutionEvent};
use crate::models::workflow::{Given, Workflow};
use crate::services::notifications::{self, Target};
use crate::services::variables;
use crate::state::{ActiveRun, AppState};
use crate::storage::db::Db;
use crate::storage::file_scanner::touch_workflow_metadata;

fn app_state(app: &AppHandle) -> Result<tauri::State<'_, Arc<AppState>>, AppError> {
    app.try_state::<Arc<AppState>>()
        .ok_or_else(|| AppError::Internal("AppState no disponible".into()))
}

fn node_missing() -> AppError {
    AppError::Internal("El nodo no está en el flujo".into())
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

/// Retención del historial.
const KEEP_DAYS: i64 = 30;
const KEEP_PER_WORKFLOW: u32 = 200;

pub fn prune_history(db: &Db) -> Result<usize, AppError> {
    db.prune_runs(KEEP_DAYS, KEEP_PER_WORKFLOW)
}

fn emit_node(app: &AppHandle, workflow_id: &str, node_id: String, status: NodeStatus, report: NodeReport) {
    let NodeReport { input, output, error } = report;
    let event = NodeExecutionEvent { workflow_id: workflow_id.to_string(), node_id, status, input, output, error };
    let _ = app.emit("workflow://node-status", event);
}

/// Lleva lo que cuenta el motor al historial, a la interfaz y a las notificaciones.
fn report(app: &AppHandle, state: Arc<AppState>, workflow: &Workflow, run_id: String, trigger: String) -> Sink {
    let app = app.clone();
    let (id, name, path) = (workflow.id.clone(), workflow.name.clone(), workflow.path.clone());
    let nodes: Vec<_> = workflow.nodes.iter().map(|n| (n.id.clone(), n.label.clone())).collect();
    let began = Instant::now();

    Arc::new(move |event| {
        let status_changed = |status| {
            let _ = app.emit("workflow://status", WorkflowExecutionEvent { workflow_id: id.clone(), status });
        };
        let saved = match event {
            RunEvent::Started => {
                let saved = state.db.run_started(&run_id, &id, &name, path.as_deref(), &trigger, &nodes);
                tracing::info!("{name}: empieza ({})", if trigger == "cron" { "programada" } else { "manual" });
                status_changed(NodeStatus::Running);
                saved
            }
            RunEvent::Node { node_id, status, report } => {
                let saved = state.db.node_status(&run_id, &node_id, status.as_str(), &report);
                if let Some(error) = &report.error {
                    let label = nodes.iter().find(|(id, _)| *id == node_id).map_or("", |(_, label)| label);
                    tracing::error!("{label}: {error}");
                }
                emit_node(&app, &id, node_id, status, report);
                saved
            }
            RunEvent::Finished { status, error, node_id } => {
                let saved = state.db.run_finished(&run_id, status.as_str(), error.as_deref()).and_then(|()| prune_history(&state.db));
                let outcome = match &status {
                    NodeStatus::Success => "completada",
                    NodeStatus::Error => "con error",
                    _ => "cancelada",
                };
                tracing::info!("{name}: {outcome} en {}", format!("{:.1} s", began.elapsed().as_secs_f32()).replace('.', ","));
                let target = path.clone().map(|path| Target::Run { path, run_id: run_id.clone(), node_id });
                let _ = match &status {
                    NodeStatus::Success => notifications::notify_flow_success(&app, &name, target),
                    NodeStatus::Error => notifications::notify_flow_error(&app, &name, error.as_deref().unwrap_or_default(), target),
                    _ => Ok(()),
                };
                status_changed(status);
                saved.map(|_| ())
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

fn new_context(state: &Arc<AppState>, workflow: &Workflow) -> Arc<ExecutionContext> {
    let (variables_of, history, workflow_id) = (Arc::clone(state), Arc::clone(state), workflow.id.clone());
    Arc::new(ExecutionContext::new(
        Arc::new(move |key| variables::lookup(&variables_of, key)),
        Arc::new(move |node_id| {
            history.db.last_output(&workflow_id, node_id).unwrap_or_else(|e| {
                tracing::warn!("Historial: no se pudo leer el resultado anterior: {e}");
                None
            })
        }),
    ))
}

/// Guarda los resultados y las cookies de la última ejecución, para probar nodos con ellos.
fn remember(state: &AppState, workflow: &Workflow, ctx: &Arc<ExecutionContext>) {
    state.last_contexts.lock().unwrap_or_else(|e| e.into_inner()).insert(workflow.id.clone(), Arc::clone(ctx));
}

/// Ejecuta un solo nodo con los datos que dejaron los anteriores. No queda en el historial ni
/// cuenta como ejecución. El resultado llega a la interfaz como el de cualquier nodo.
pub async fn test_node(app: &AppHandle, workflow: Workflow, node_id: &str, given: &Given) -> Result<(), AppError> {
    let state = app_state(app)?;
    let node = workflow
        .nodes
        .iter()
        .find(|n| n.id == node_id)
        .cloned()
        .ok_or_else(node_missing)?;
    let known = state.last_contexts.lock().unwrap_or_else(|e| e.into_inner()).get(&workflow.id).cloned();
    let ctx = known.unwrap_or_else(|| new_context(&state, &workflow));
    remember(&state, &workflow, &ctx);
    // Un dato que no vale solo importa si este nodo lo usa, y entonces lo dice él.
    let _ = resolve_inputs(&workflow.inputs, given, &ctx);

    let (registry, handle, id) = (Arc::clone(&state.registry), app.clone(), workflow.id.clone());
    let sink: Sink = Arc::new(move |event| {
        if let RunEvent::Node { node_id, status, report } = event {
            emit_node(&handle, &id, node_id, status, report);
        }
    });
    let key = node.id.clone();
    let task = tauri::async_runtime::spawn(async move { execute_one(&workflow, &node, registry, ctx, sink).await });
    // Se guarda para poder detenerla. Una prueba nueva del mismo nodo sustituye a la anterior.
    let before = state.tests.lock().unwrap_or_else(|e| e.into_inner()).insert(key.clone(), task.inner().abort_handle());
    if let Some(before) = before {
        before.abort();
    }
    let _ = task.await;
    Ok(())
}

pub fn stop_test(app: &AppHandle, node_id: &str) -> Result<(), AppError> {
    if let Some(test) = app_state(app)?.tests.lock().unwrap_or_else(|e| e.into_inner()).remove(node_id) {
        test.abort();
    }
    Ok(())
}

/// Lanza un workflow en segundo plano. Política de solapamiento: **skip** — si ya hay
/// un run de ese workflow en curso devuelve `AlreadyRunning` y no lanza otro. Con `from`, el nodo
/// que lo dispara, solo se ejecuta lo que cuelga de él. `given`: los datos de entrada que no van
/// con su valor por defecto.
pub fn start_run(app: &AppHandle, workflow: Workflow, from: Option<&str>, given: Given, trigger: &str) -> Result<(), AppError> {
    let workflow = from.map_or(Some(workflow.clone()), |id| workflow.starting_at(id)).ok_or_else(node_missing)?;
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
    let ctx = new_context(&state, &workflow);
    remember(&state, &workflow, &ctx);
    let handle = tauri::async_runtime::spawn(async move {
        let registry = Arc::clone(&app_state.registry);
        // El motor ya informa del resultado por `sink`.
        let _ = execute(&workflow, &given, registry, ctx, sink).await;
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
