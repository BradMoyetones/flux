//! Registro de ejecuciones en curso (manuales y programadas).
//!
//! Un único punto de entrada para lanzar y detener runs, de modo que el estado
//! "ejecutando" sea coherente sin importar quién los dispare (botón, cron, etc.).

use std::sync::{Arc, Mutex, PoisonError};
use std::time::Instant;

use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;

use super::rounds::Rounds;
use crate::engine::context::ExecutionContext;
use crate::engine::interpolate::resolve_inputs;
use crate::engine::run::{execute, execute_one, NodeReport, RunEvent, Sink};
use crate::errors::AppError;
use crate::models::runtime::{NodeExecutionEvent, NodeProgressEvent, NodeStatus, WorkflowExecutionEvent};
use crate::models::workflow::{Given, Workflow};
use crate::services::notifications::{self, Target};
use crate::services::variables;
use crate::state::AppState;
use crate::storage::db::Db;
use crate::storage::file_scanner::touch_workflow_metadata;

fn app_state(app: &AppHandle) -> Result<tauri::State<'_, Arc<AppState>>, AppError> {
    app.try_state::<Arc<AppState>>()
        .ok_or_else(|| AppError::Internal("AppState no disponible".into()))
}

fn node_missing() -> AppError {
    AppError::Internal("El nodo no está en el flujo".into())
}

/// Retención del historial.
const KEEP_DAYS: i64 = 30;
const KEEP_PER_WORKFLOW: u32 = 200;

pub fn prune_history(db: &Db) -> Result<usize, AppError> {
    db.prune_runs(KEEP_DAYS, KEEP_PER_WORKFLOW)
}

/// Quién lanzó una ejecución. Queda en el historial.
#[derive(PartialEq)]
pub enum Trigger {
    Manual,
    Schedule,
    /// Lo que pasó en la carpeta que vigila el nodo: es lo que recibe el flujo.
    File(Value),
    /// El mensaje de WhatsApp que recibió: igual.
    Message(Value),
    /// Lo nuevo que vio en Google: igual.
    Google(Value),
    /// La petición que llegó a su dirección: igual.
    Webhook(Value),
    /// La lanzó el nodo «Ejecutar otro flujo» de otro.
    Workflow,
}

impl Trigger {
    /// Como se guarda en el historial.
    fn as_str(&self) -> &'static str {
        match self {
            Self::Manual => "manual",
            Self::Schedule => "cron",
            Self::File(_) => "folder",
            Self::Message(_) => "whatsapp",
            Self::Google(_) => "google",
            Self::Webhook(_) => "webhook",
            Self::Workflow => "workflow",
        }
    }

    pub fn label(&self) -> &'static str {
        match self {
            Self::Manual => "manual",
            Self::Schedule => "programada",
            Self::File(_) => "por un archivo",
            Self::Message(_) => "por un mensaje",
            Self::Google(_) => "desde Google",
            Self::Webhook(_) => "por un webhook",
            Self::Workflow => "desde otro flujo",
        }
    }
}

/// Una ejecución, para contar lo que pasa en ella.
struct Reported {
    run_id: String,
    from: Option<String>,
    trigger: Trigger,
}

fn emit_node(app: &AppHandle, workflow_id: &str, run_id: Option<&str>, node_id: String, status: NodeStatus, report: NodeReport) {
    let NodeReport { input, output, error } = report;
    let (workflow_id, run_id) = (workflow_id.to_string(), run_id.map(String::from));
    let _ = app.emit("workflow://node-status", NodeExecutionEvent {
        workflow_id,
        run_id,
        node_id,
        status,
        input: input.map(|i| i.value),
        output: output.map(|o| o.value),
        error,
    });
}

/// Lleva lo que cuenta el motor al historial, a la interfaz y a las notificaciones.
fn report(app: &AppHandle, state: Arc<AppState>, workflow: &Workflow, run: Reported) -> Sink {
    let app = app.clone();
    let Reported { run_id, from, trigger } = run;
    let (id, name, path) = (workflow.id.clone(), workflow.name.clone(), workflow.path.clone());
    let nodes: Vec<_> = workflow.nodes.iter().map(|n| (n.id.clone(), n.label.clone())).collect();
    let began = Instant::now();
    let rounds = Mutex::new(Rounds::default());

    Arc::new(move |event| {
        let rounds = || rounds.lock().unwrap_or_else(PoisonError::into_inner);
        let status_changed = |status| {
            let others = state.turns.has_others(&id, &run_id);
            let event = WorkflowExecutionEvent { workflow_id: id.clone(), run_id: run_id.clone(), status, from: from.clone(), others };
            let _ = app.emit("workflow://status", event);
        };
        let saved = match event {
            RunEvent::Started => {
                state.wholes.forget(Some(&id));
                let saved = state.db.run_started(&run_id, &id, &name, path.as_deref(), trigger.as_str(), &nodes);
                tracing::info!("{name}: empieza ({})", trigger.label());
                status_changed(NodeStatus::Running);
                saved
            }
            RunEvent::Node { node_id, round, status, report } => {
                let keeps = rounds().keeps(&node_id, &round, &status);
                let shows = rounds().shows(&round);
                if keeps {
                    state.wholes.keep(&id, &node_id, (Some(run_id.clone()), round.clone()), &status, &report, shows);
                }
                let saved = match (round.is_empty(), keeps) {
                    (true, _) => state.db.node_status(&run_id, &node_id, status.as_str(), &report),
                    (false, true) => state.db.round_status(&run_id, &node_id, &round, status.as_str(), &report),
                    _ => Ok(()),
                };
                if let Some(error) = &report.error {
                    let label = nodes.iter().find(|(id, _)| *id == node_id).map_or("", |(_, label)| label);
                    tracing::error!("{label}: {error}");
                }
                if shows {
                    emit_node(&app, &id, Some(&run_id), node_id, status, report);
                }
                saved
            }
            RunEvent::Progress { node_id, done, total } => {
                if rounds().counts(&node_id, done, total) {
                    let event = NodeProgressEvent { workflow_id: id.clone(), run_id: run_id.clone(), node_id, done, total };
                    let _ = app.emit("workflow://node-progress", event);
                }
                Ok(())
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
                    // Avisa el flujo que lo lanzó: dentro de una repetición serían decenas de avisos.
                    _ if trigger == Trigger::Workflow => Ok(()),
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

fn new_context(state: &Arc<AppState>, workflow: &Workflow, caller: Option<&ExecutionContext>) -> Arc<ExecutionContext> {
    let (variables_of, history, workflow_id) = (Arc::clone(state), Arc::clone(state), workflow.id.clone());
    let ctx = ExecutionContext::new(
        Arc::new(move |key| variables::lookup(&variables_of, key)),
        Arc::new(move |node_id| {
            history.db.last_output(&workflow_id, node_id).unwrap_or_else(|e| {
                tracing::warn!("Historial: no se pudo leer el resultado anterior: {e}");
                None
            })
        }),
    );
    Arc::new(ctx.of_workflow(&workflow.id, caller))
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
    let ctx = known.unwrap_or_else(|| new_context(&state, &workflow, None));
    remember(&state, &workflow, &ctx);
    // Un dato que no vale solo importa si este nodo lo usa, y entonces lo dice él.
    let _ = resolve_inputs(&workflow.inputs, given, &ctx);

    let (registry, handle, id) = (Arc::clone(&state.registry), app.clone(), workflow.id.clone());
    let kept = Arc::clone(&state);
    let sink: Sink = Arc::new(move |event| {
        if let RunEvent::Node { node_id, round, status, report } = event {
            kept.wholes.keep(&id, &node_id, (None, round), &status, &report, true);
            emit_node(&handle, &id, None, node_id, status, report);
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

/// Una ejecución recién lanzada.
pub struct Launched {
    pub workflow_id: String,
    pub run_id: String,
    /// Lo que deja el flujo, o por qué falló. Se cierra sin nada si se detiene.
    pub outcome: oneshot::Receiver<Result<Value, String>>,
}

/// Lanza un workflow en segundo plano. Si ya está en marcha, decide él (`Workflow::overlap`). Con
/// `from`, el nodo que lo dispara, solo se ejecuta lo que cuelga de él. `given`: los datos de
/// entrada que no van con su valor por defecto.
pub fn start_run(app: &AppHandle, workflow: Workflow, from: Option<&str>, given: Given, trigger: Trigger) -> Result<(), AppError> {
    launch(app, workflow, from, given, trigger, None).map(drop)
}

/// Lanza un workflow desde un nodo de otro, con datos que ya no hay que interpretar.
pub fn call(app: &AppHandle, workflow: Workflow, values: serde_json::Map<String, Value>, caller: &ExecutionContext) -> Result<Launched, AppError> {
    if caller.is_within(&workflow.id) {
        // Con «hacer cola» se esperaría a sí mismo; a la vez, no acabaría nunca.
        return Err(AppError::InvalidConfig(format!("«{}» ya es parte de esta ejecución: un flujo no puede llamarse a sí mismo", workflow.name)));
    }
    let registry = Arc::clone(&app_state(app)?.registry);
    let is_trigger = |node_type: &str| registry.get(node_type).is_some_and(|(spec, _)| spec.trigger);
    let from = workflow.entry(is_trigger).map(String::from);
    launch(app, workflow, from.as_deref(), Given::literal(values), Trigger::Workflow, Some(caller))
}

fn launch(
    app: &AppHandle,
    workflow: Workflow,
    from: Option<&str>,
    given: Given,
    trigger: Trigger,
    caller: Option<&ExecutionContext>,
) -> Result<Launched, AppError> {
    let workflow = from.map_or(Some(workflow.clone()), |id| workflow.starting_at(id)).ok_or_else(node_missing)?;
    let state = Arc::clone(app_state(app)?.inner());
    let (app, turns) = (app.clone(), Arc::clone(&state.turns));
    let (workflow_id, run_id) = (workflow.id.clone(), uuid::Uuid::new_v4().to_string());
    let ctx = new_context(&state, &workflow, caller);
    if let (Some(node), Trigger::File(what) | Trigger::Message(what) | Trigger::Google(what) | Trigger::Webhook(what)) = (from, &trigger) {
        // Como resultado y no en la configuración: un `{{ }}` escrito por otra persona no se interpreta.
        ctx.set_result(node, what.clone());
    }
    let run = Reported { run_id: run_id.clone(), from: from.map(String::from), trigger };
    let (tell, outcome) = oneshot::channel();

    let task = {
        let workflow = workflow.clone();
        async move {
            // Aquí y no antes: puede haber esperado en la cola.
            remember(&state, &workflow, &ctx);
            let sink = report(&app, Arc::clone(&state), &workflow, run);
            let result = execute(&workflow, &given, Arc::clone(&state.registry), ctx, sink).await;
            count_execution(&app, &workflow).await;
            let _ = tell.send(result);
        }
    };
    turns.enter(&workflow, &run_id, task)?;
    Ok(Launched { workflow_id, run_id, outcome })
}

/// Detiene los runs de un workflow, en curso y en espera. Con `run_id`, solo ese. Idempotente:
/// devuelve `false` si no había nada corriendo. Los nodos pendientes/en curso se marcan `cancelled`
/// (ver `engine::run`).
pub fn stop_run(app: &AppHandle, workflow_id: &str, run_id: Option<&str>) -> Result<bool, AppError> {
    Ok(app_state(app)?.turns.stop(workflow_id, run_id))
}
