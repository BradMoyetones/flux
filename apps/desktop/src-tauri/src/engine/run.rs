use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use petgraph::algo::toposort;
use petgraph::graphmap::DiGraphMap;
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::watch;
use tokio::task::JoinSet;

use super::context::ExecutionContext;
use super::interpolate::{resolve_fields, resolve_inputs};
use super::registry::{Call, Failure, NodePlugin, Output, PluginRegistry};
use super::spec::{NodeSpec, ON_FAILURE};
use crate::models::runtime::NodeStatus;
use crate::models::workflow::{Given, Node, Workflow};

/// Cómo va un nodo. `input` y `output` ya vienen sin secretos y recortados.
#[derive(Default)]
pub struct NodeReport {
    pub input: Option<Value>,
    pub output: Option<Value>,
    pub error: Option<String>,
}

pub enum RunEvent {
    Started,
    Node { node_id: String, status: NodeStatus, report: NodeReport },
    /// Siempre el último, también si la ejecución se cancela. `node_id`: el nodo que detuvo el flujo.
    Finished { status: NodeStatus, error: Option<String>, node_id: Option<String> },
}

/// Origen de los mensajes en la consola de la app.
const LOG: &str = "flujo";

pub type Sink = Arc<dyn Fn(RunEvent) + Send + Sync>;

#[derive(Clone, Copy, PartialEq)]
enum Done {
    /// Terminó, y sigue por esa salida. `None` si solo tiene una.
    Passed(Option<&'static str>),
    /// El flujo fue por otro camino.
    NotTaken,
    Failed,
}

/// Cómo terminó un nodo; `None` mientras no ha terminado.
type Waiting = watch::Receiver<Option<Done>>;

/// Una conexión que llega a un nodo, con la salida del anterior de la que parte.
struct Incoming {
    from: Waiting,
    port: Option<String>,
}

/// Ajustes comunes de un nodo (`spec::settings_for`).
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Settings {
    retries: u32,
    retry_delay_ms: u64,
    on_error: String,
}

struct Run {
    /// Nombre del flujo, para los mensajes.
    name: String,
    ctx: Arc<ExecutionContext>,
    registry: Arc<PluginRegistry>,
    emit: Sink,
    statuses: Mutex<HashMap<String, NodeStatus>>,
    finished: AtomicBool,
    /// El primer nodo cuyo fallo detuvo el flujo. Uno que falla y sigue no cuenta.
    failed: OnceLock<String>,
    /// Los nodos con algo conectado a su salida «Si falla».
    rescued: HashSet<String>,
}

impl Run {
    fn new<'a>(
        workflow: &Workflow,
        node_ids: impl Iterator<Item = &'a str>,
        registry: Arc<PluginRegistry>,
        ctx: Arc<ExecutionContext>,
        emit: Sink,
    ) -> Self {
        ctx.name_nodes(workflow);
        Self {
            name: workflow.name.clone(),
            ctx,
            registry,
            emit,
            statuses: Mutex::new(node_ids.map(|id| (id.to_string(), NodeStatus::Pending)).collect()),
            finished: AtomicBool::new(false),
            failed: OnceLock::new(),
            rescued: workflow
                .edges
                .iter()
                .filter(|e| e.source_handle.as_deref() == Some(ON_FAILURE))
                .map(|e| e.source.clone())
                .collect(),
        }
    }

    fn node(&self, node_id: &str, status: NodeStatus, report: NodeReport) {
        self.statuses.lock().unwrap_or_else(|e| e.into_inner()).insert(node_id.to_string(), status.clone());
        (self.emit)(RunEvent::Node { node_id: node_id.to_string(), status, report });
    }

    /// Cierra los nodos que no llegaron a terminar.
    fn close_open_nodes(&self, status: NodeStatus, error: Option<&str>) {
        let open: Vec<String> = {
            let statuses = self.statuses.lock().unwrap_or_else(|e| e.into_inner());
            statuses
                .iter()
                .filter(|(_, s)| matches!(s, NodeStatus::Pending | NodeStatus::Running))
                .map(|(id, _)| id.clone())
                .collect()
        };
        for id in open {
            self.node(&id, status.clone(), NodeReport { error: error.map(String::from), ..Default::default() });
        }
    }

    fn finish(&self, status: NodeStatus, error: Option<String>) {
        self.finished.store(true, Ordering::SeqCst);
        (self.emit)(RunEvent::Finished { status, error, node_id: self.failed.get().cloned() });
    }

    /// Espera a los nodos anteriores. Se ejecuta si el flujo llega por alguna de las
    /// conexiones, así dos caminos se pueden volver a juntar. Si alguno falló, no.
    async fn wait_turn(&self, node: &Node, incoming: Vec<Incoming>) -> Result<(), Done> {
        let mut reached = incoming.is_empty();
        for mut edge in incoming {
            // Un `Err` es que el nodo anterior desapareció sin avisar (panic).
            let done = edge.from.wait_for(Option::is_some).await.map_or(Done::Failed, |done| done.unwrap_or(Done::Failed));
            match done {
                Done::Failed => {
                    tracing::warn!(target: LOG, "{} · «{}» omitido: falló un nodo anterior", self.name, node.label);
                    let error = Some("Omitido: un nodo previo falló".into());
                    self.node(&node.id, NodeStatus::Skipped, NodeReport { error, ..Default::default() });
                    return Err(Done::Failed);
                }
                Done::Passed(None) => reached |= edge.port.as_deref() != Some(ON_FAILURE),
                Done::Passed(port) => reached |= edge.port.as_deref() == port,
                Done::NotTaken => {}
            }
        }
        if reached {
            return Ok(());
        }
        self.node(&node.id, NodeStatus::Skipped, NodeReport::default());
        Err(Done::NotTaken)
    }

    /// El `Err` es por qué falla el flujo.
    async fn run_node(&self, node: &Node) -> Result<Done, String> {
        tracing::info!(target: LOG, "{} · «{}» en marcha ({})", self.name, node.label, node.node_type);
        let (next, result) = match self.prepare(node) {
            Ok((spec, plugin, settings)) => {
                let result = match resolve_fields(&spec.fields, &node.config, &self.ctx) {
                    Ok(config) => {
                        let input = Some(self.ctx.for_display(&config));
                        self.node(&node.id, NodeStatus::Running, NodeReport { input, ..Default::default() });
                        self.attempt(node, plugin, &config, &settings).await
                    }
                    Err(error) => Err(Failure::permanent(error)),
                };
                let next = match settings.on_error.as_str() {
                    "continue" => Some(Done::Passed(None)),
                    // Sin nada conectado no hay por dónde seguir: el fallo no puede pasar en silencio.
                    "branch" if self.rescued.contains(&node.id) => Some(Done::Passed(Some(ON_FAILURE))),
                    _ => None,
                };
                (next, result)
            }
            Err(error) => (None, Err(Failure::permanent(error))),
        };

        match result {
            Ok(Output { mut value, port, .. }) => {
                let output = Some(self.ctx.for_display(&value));
                if let (Some(_), Some(value)) = (next, value.as_object_mut()) {
                    value.insert("error".into(), Value::Null);
                }
                self.ctx.set_result(&node.id, value);
                tracing::info!(target: LOG, "{} · «{}» completado", self.name, node.label);
                self.node(&node.id, NodeStatus::Success, NodeReport { output, ..Default::default() });
                Ok(Done::Passed(port))
            }
            Err(failure) => {
                let error = self.ctx.redact(&failure.message);
                tracing::error!(target: LOG, "{} · «{}» falló: {error}", self.name, node.label);
                let output = failure.output.as_ref().map(|o| self.ctx.for_display(o));
                self.node(&node.id, NodeStatus::Error, NodeReport { output, error: Some(error.clone()), input: None });
                let Some(next) = next else {
                    let _ = self.failed.set(node.id.clone());
                    return Err(format!("Falló «{}»: {error}", node.label));
                };
                let mut value = failure.output.filter(Value::is_object).unwrap_or_else(|| json!({}));
                value["error"] = json!(error);
                self.ctx.set_result(&node.id, value);
                Ok(next)
            }
        }
    }

    fn prepare(&self, node: &Node) -> Result<(&NodeSpec, &dyn NodePlugin, Settings), String> {
        let (spec, plugin) = self
            .registry
            .get(&node.node_type)
            .ok_or_else(|| format!("Esta versión de Flux no tiene el nodo '{}'", node.node_type))?;
        let settings = serde_json::from_value(resolve_fields(&spec.settings, &node.settings, &self.ctx)?)
            .map_err(|e| format!("Los ajustes de «Si falla» no son válidos: {e}"))?;
        Ok((spec, plugin, settings))
    }

    async fn attempt(&self, node: &Node, plugin: &dyn NodePlugin, config: &Value, settings: &Settings) -> Result<Output, Failure> {
        let mut left = settings.retries;
        loop {
            let result = plugin.execute(Call { ctx: &self.ctx, node_id: &node.id, config }).await;
            let repeat = match &result {
                Ok(output) => output.provisional,
                Err(failure) => !failure.permanent,
            };
            if !repeat || left == 0 {
                return result;
            }
            let reason = result.err().map(|f| self.ctx.redact(&f.message)).unwrap_or_default();
            tracing::warn!(target: LOG, "{} · «{}» se repite (quedan {left}) {reason}", self.name, node.label);
            left -= 1;
            tokio::time::sleep(Duration::from_millis(settings.retry_delay_ms)).await;
        }
    }
}

/// Si la ejecución se cancela, el future se descarta a medias. Esto se ejecuta cuando ya
/// no queda ningún nodo corriendo y deja constancia, para que nada se quede "ejecutando".
impl Drop for Run {
    fn drop(&mut self) {
        if !self.finished.load(Ordering::SeqCst) {
            self.close_open_nodes(NodeStatus::Cancelled, None);
            tracing::warn!(target: LOG, "{} · ejecución cancelada", self.name);
            self.finish(NodeStatus::Cancelled, None);
        }
    }
}

/// Ejecuta el flujo: cada nodo empieza cuando terminan bien los que tiene delante, y las
/// ramas independientes van en paralelo. Para cancelarlo basta con descartar el future.
pub async fn execute(
    workflow: &Workflow,
    given: &Given,
    registry: Arc<PluginRegistry>,
    ctx: Arc<ExecutionContext>,
    emit: Sink,
) -> Result<(), String> {
    let nodes: HashMap<&str, &Node> = workflow.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    let run = Arc::new(Run::new(workflow, nodes.keys().copied(), registry, ctx, emit));
    (run.emit)(RunEvent::Started);
    tracing::info!(target: LOG, "{} · empieza ({} nodos)", workflow.name, nodes.len());

    let result = match resolve_inputs(&workflow.inputs, given, &run.ctx) {
        Ok(()) => run_graph(&run, workflow, &nodes).await,
        Err(error) => {
            run.close_open_nodes(NodeStatus::Skipped, None);
            Err(run.ctx.redact(&error))
        }
    };

    match &result {
        Ok(()) => {
            tracing::info!(target: LOG, "{} · terminado", workflow.name);
            run.finish(NodeStatus::Success, None);
        }
        Err(error) => {
            tracing::error!(target: LOG, "{} · terminado con error: {error}", workflow.name);
            run.finish(NodeStatus::Error, Some(error.clone()));
        }
    }
    result
}

/// Ejecuta un solo nodo con lo que `ctx` recuerda de los anteriores. El resultado llega por
/// `emit` y queda en `ctx` para probar el siguiente.
pub async fn execute_one(workflow: &Workflow, node: &Node, registry: Arc<PluginRegistry>, ctx: Arc<ExecutionContext>, emit: Sink) {
    let run = Run::new(workflow, std::iter::once(node.id.as_str()), registry, ctx, emit);
    let error = run.run_node(node).await.err();
    run.finish(if error.is_some() { NodeStatus::Error } else { NodeStatus::Success }, error);
}

async fn run_graph(run: &Arc<Run>, workflow: &Workflow, nodes: &HashMap<&str, &Node>) -> Result<(), String> {
    // Una conexión con un nodo borrado no cuenta: esperarlo dejaría el flujo colgado.
    let known = |id: &str| nodes.contains_key(id);
    let edges: Vec<_> = workflow.edges.iter().filter(|e| known(&e.source) && known(&e.target)).collect();

    let mut graph = DiGraphMap::new();
    for edge in &edges {
        graph.add_edge(edge.source.as_str(), edge.target.as_str(), ());
    }
    if let Err(cycle) = toposort(&graph, None) {
        run.close_open_nodes(NodeStatus::Skipped, None);
        return Err(format!(
            "Las conexiones forman un círculo que pasa por «{}». Quita una para poder ejecutarlo.",
            nodes[cycle.node_id()].label
        ));
    }

    let mut senders = HashMap::new();
    let mut waiting: HashMap<&str, Waiting> = HashMap::new();
    for id in nodes.keys() {
        let (tx, rx) = watch::channel(None);
        senders.insert(*id, tx);
        waiting.insert(*id, rx);
    }

    let mut tasks = JoinSet::new();
    for (id, tx) in senders {
        let incoming = edges
            .iter()
            .filter(|e| e.target == id)
            .map(|e| Incoming { from: waiting[e.source.as_str()].clone(), port: e.source_handle.clone() })
            .collect();
        let node = nodes[id].clone();
        let run = Arc::clone(run);
        tasks.spawn(async move {
            let result = match run.wait_turn(&node, incoming).await {
                Ok(()) => run.run_node(&node).await,
                Err(skipped) => Ok(skipped),
            };
            let _ = tx.send(Some(*result.as_ref().unwrap_or(&Done::Failed)));
            result
        });
    }

    let mut first_error = None;
    while let Some(task) = tasks.join_next().await {
        match task {
            Ok(Ok(_)) => {}
            Ok(Err(error)) => {
                first_error.get_or_insert(error);
            }
            Err(e) => {
                tracing::error!("Motor: un nodo se interrumpió: {e}");
                first_error.get_or_insert("Un nodo se detuvo por un error interno".to_string());
            }
        }
    }
    run.close_open_nodes(NodeStatus::Error, Some("Se detuvo por un error interno"));
    first_error.map_or(Ok(()), Err)
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::AtomicU32;

    use super::*;
    use crate::engine::spec::{Field, Port};

    /// Nodo de prueba: devuelve su texto, falla, se queda esperando o revienta.
    #[derive(Default)]
    struct Probe {
        attempts: AtomicU32,
    }

    /// Nodo de prueba que sigue por la salida que dice su texto.
    struct Fork;

    #[async_trait::async_trait]
    impl NodePlugin for Fork {
        fn spec(&self) -> NodeSpec {
            NodeSpec {
                node_type: "desvio",
                fields: vec![Field::text("texto", "Texto")],
                outputs: &[Port { id: "si", label: "Sí" }, Port { id: "no", label: "No" }],
                ..Default::default()
            }
        }

        async fn execute(&self, call: Call<'_>) -> Result<Output, Failure> {
            let port = if call.config["texto"] == "si" { "si" } else { "no" };
            Ok(Output { port: Some(port), ..json!({}).into() })
        }
    }

    #[async_trait::async_trait]
    impl NodePlugin for Probe {
        fn spec(&self) -> NodeSpec {
            NodeSpec { node_type: "prueba", fields: vec![Field::text("texto", "Texto")], ..Default::default() }
        }

        async fn execute(&self, call: Call<'_>) -> Result<Output, Failure> {
            let attempt = self.attempts.fetch_add(1, Ordering::SeqCst) + 1;
            match call.config["texto"].as_str().unwrap() {
                "falla" => Err("no se pudo".to_string().into()),
                "imposible" => Err(Failure { output: Some(json!({ "estado": 404 })), ..Failure::permanent("no existe") }),
                "a la tercera" if attempt < 3 => Err("todavía no".to_string().into()),
                "flojo" => Ok(Output { provisional: true, ..json!({ "intento": attempt }).into() }),
                "espera" => std::future::pending().await,
                "revienta" => panic!("prueba"),
                text => Ok(json!({ "texto": text }).into()),
            }
        }
    }

    /// `nodes`: (id, texto). `edges`: (desde, hasta).
    fn flow(nodes: &[(&str, &str)], edges: &[(&str, &str)]) -> Workflow {
        let nodes: Vec<_> = nodes
            .iter()
            .map(|(id, text)| json!({ "id": id, "name": id, "type": "prueba", "label": id, "config": { "texto": text } }))
            .collect();
        let edges: Vec<_> = edges.iter().map(|(a, b)| json!({ "id": format!("{a}{b}"), "source": a, "target": b })).collect();
        serde_json::from_value(json!({ "name": "f", "nodes": nodes, "edges": edges })).unwrap()
    }

    #[derive(Default)]
    struct Log {
        /// Estado y resultado (o error) de cada nodo.
        nodes: HashMap<String, (NodeStatus, Option<Value>)>,
        finished: Vec<(NodeStatus, Option<String>)>,
        /// El nodo que detuvo el flujo.
        culprit: Option<String>,
    }

    fn recorder() -> (Arc<Mutex<Log>>, Sink) {
        let log = Arc::new(Mutex::new(Log::default()));
        let sink = Arc::clone(&log);
        (log, Arc::new(move |event| {
            let mut log = sink.lock().unwrap();
            match event {
                RunEvent::Node { node_id, status, report } => {
                    assert!(log.finished.is_empty(), "un nodo cambió después de terminar");
                    log.nodes.insert(node_id, (status, report.output));
                }
                RunEvent::Finished { status, error, node_id } => {
                    log.finished.push((status, error));
                    log.culprit = node_id;
                }
                RunEvent::Started => {}
            }
        }))
    }

    fn registry() -> Arc<PluginRegistry> {
        let mut registry = PluginRegistry::default();
        registry.register(Probe::default());
        registry.register(Fork);
        Arc::new(registry)
    }

    fn ctx() -> Arc<ExecutionContext> {
        Arc::new(ExecutionContext::new(Arc::new(|key| Err(format!("La variable '{key}' no existe"))), Arc::new(|_| None)))
    }

    /// Ejecuta el flujo entero. Ninguno de estos casos puede quedarse colgado.
    async fn run(workflow: Workflow) -> Log {
        let (log, sink) = recorder();
        let result = tokio::time::timeout(Duration::from_secs(5), execute(&workflow, &Given::new(), registry(), ctx(), sink))
            .await
            .expect("la ejecución se quedó colgada");
        let log = std::mem::take(&mut *log.lock().unwrap());
        assert_eq!(log.finished.len(), 1, "siempre termina, y una sola vez");
        assert_eq!(result.err(), log.finished[0].1);
        log
    }

    #[tokio::test]
    async fn a_flow_reads_its_inputs_and_does_not_start_without_one_it_needs() {
        let mut workflow = flow(&[("a", "{{input.total}} de {{input.sede}}")], &[]);
        workflow.inputs =
            serde_json::from_value(json!([{ "key": "total", "type": "number" }, { "key": "sede", "default": "Norte" }])).unwrap();
        let (log, sink) = recorder();
        let given = json!({ "total": "3" }).as_object().unwrap().clone();
        execute(&workflow, &given, registry(), ctx(), sink).await.unwrap();
        assert_eq!(log.lock().unwrap().nodes["a"].1, Some(json!({ "texto": "3 de Norte" })));

        let log = run(workflow).await;
        assert!(matches!(log.nodes["a"].0, NodeStatus::Skipped));
        assert!(log.finished[0].1.as_ref().unwrap().contains("total"), "{:?}", log.finished);
    }

    #[tokio::test]
    async fn each_node_receives_what_the_previous_ones_returned() {
        let log = run(flow(
            &[("c", "{{a.texto}}+{{b.data.texto}}"), ("a", "uno"), ("b", "{{a.texto}} y dos")],
            &[("a", "b"), ("a", "c"), ("b", "c")],
        ))
        .await;
        assert_eq!(log.finished[0], (NodeStatus::Success, None));
        assert_eq!(log.nodes["c"], (NodeStatus::Success, Some(json!({ "texto": "uno+uno y dos" }))));
    }

    #[tokio::test]
    async fn a_failure_skips_only_what_comes_after_it() {
        let log = run(flow(&[("a", "falla"), ("b", "x"), ("c", "x"), ("otra", "x")], &[("a", "b"), ("b", "c")])).await;
        assert_eq!(log.finished[0], (NodeStatus::Error, Some("Falló «a»: no se pudo".into())));
        assert_eq!(log.nodes["a"].0, NodeStatus::Error);
        assert_eq!(log.nodes["b"].0, NodeStatus::Skipped);
        assert_eq!(log.nodes["c"].0, NodeStatus::Skipped);
        assert_eq!(log.nodes["otra"].0, NodeStatus::Success);
    }

    #[tokio::test]
    async fn a_cycle_ends_with_an_error() {
        let log = run(flow(&[("a", "x"), ("b", "x")], &[("a", "b"), ("b", "a")])).await;
        assert_eq!(log.finished[0].0, NodeStatus::Error);
        assert!(log.finished[0].1.as_ref().unwrap().contains("círculo"));
        assert!(log.nodes.values().all(|(status, _)| *status == NodeStatus::Skipped) && log.nodes.len() == 2);
    }

    #[tokio::test]
    async fn an_edge_from_a_deleted_node_does_not_hang_the_run() {
        let log = run(flow(&[("a", "x")], &[("borrado", "a")])).await;
        assert_eq!(log.finished[0].0, NodeStatus::Success);
    }

    #[tokio::test]
    async fn a_panicking_node_is_reported_as_an_error() {
        let log = run(flow(&[("a", "revienta"), ("b", "x")], &[("a", "b")])).await;
        assert_eq!(log.finished[0].0, NodeStatus::Error);
        assert_eq!(log.nodes["a"].0, NodeStatus::Error);
        assert_eq!(log.nodes["b"].0, NodeStatus::Skipped);
    }

    /// `a` → desvío → `si` por una salida y `no` por la otra; los dos caminos llegan a `fin`.
    fn forked(choice: &str, yes: &str) -> Workflow {
        let mut workflow = flow(
            &[("d", choice), ("si", yes), ("no", "x"), ("fin", "x")],
            &[("d", "si"), ("d", "no"), ("si", "fin"), ("no", "fin")],
        );
        workflow.nodes[0].node_type = "desvio".into();
        workflow.edges[0].source_handle = Some("si".into());
        workflow.edges[1].source_handle = Some("no".into());
        workflow
    }

    #[tokio::test]
    async fn only_the_chosen_path_runs_and_both_can_join_again() {
        let log = run(forked("si", "x")).await;
        assert_eq!(log.finished[0].0, NodeStatus::Success);
        assert_eq!(log.nodes["si"].0, NodeStatus::Success);
        assert_eq!(log.nodes["no"].0, NodeStatus::Skipped);
        assert_eq!(log.nodes["fin"].0, NodeStatus::Success);

        let log = run(forked("si", "falla")).await;
        assert_eq!(log.nodes["fin"].0, NodeStatus::Skipped);
        assert_eq!(log.finished[0].0, NodeStatus::Error);
    }

    #[tokio::test]
    async fn a_path_not_taken_skips_everything_after_it() {
        let mut workflow = forked("si", "x");
        workflow.edges.retain(|e| e.id != "sifin");
        let log = run(workflow).await;
        assert_eq!(log.nodes["fin"].0, NodeStatus::Skipped);
        assert_eq!(log.finished[0].0, NodeStatus::Success);
    }

    #[tokio::test]
    async fn retries_until_it_works_or_gives_up() {
        let with = |text: &str, retries: u32| {
            let mut workflow = flow(&[("a", text)], &[]);
            workflow.nodes[0].settings = json!({ "retries": retries, "retryDelayMs": 1 });
            workflow
        };
        assert_eq!(run(with("a la tercera", 1)).await.finished[0].0, NodeStatus::Error);
        assert_eq!(run(with("a la tercera", 2)).await.finished[0].0, NodeStatus::Success);
        // Un resultado provisional vale cuando ya no quedan intentos.
        assert_eq!(run(with("flojo", 2)).await.nodes["a"], (NodeStatus::Success, Some(json!({ "intento": 3 }))));
    }

    #[tokio::test]
    async fn a_tolerated_failure_lets_the_flow_continue() {
        let mut workflow = flow(&[("a", "imposible"), ("b", "{{a.estado}}: {{a.error}}"), ("c", "x"), ("d", "[{{c.error}}]")], &[("a", "b"), ("c", "d")]);
        for node in &mut workflow.nodes {
            node.settings = json!({ "onError": "continue", "retries": 5, "retryDelayMs": 60_000 });
        }
        let log = run(workflow).await;
        assert_eq!(log.finished[0].0, NodeStatus::Success);
        assert_eq!(log.nodes["a"], (NodeStatus::Error, Some(json!({ "estado": 404 }))));
        assert_eq!(log.nodes["b"].1, Some(json!({ "texto": "404: no existe" })));
        assert_eq!(log.nodes["d"].1, Some(json!({ "texto": "[]" })));
    }

    #[tokio::test]
    async fn a_failure_can_follow_its_own_path() {
        // `a` → `bien`, y por «Si falla» → `mal`. Los dos llegan a `fin`.
        let with = |text: &str| {
            let mut workflow = flow(
                &[("a", text), ("bien", "x"), ("mal", "{{a.error}}"), ("fin", "x")],
                &[("a", "bien"), ("a", "mal"), ("bien", "fin"), ("mal", "fin")],
            );
            workflow.nodes[0].settings = json!({ "onError": "branch" });
            workflow.edges[1].source_handle = Some(ON_FAILURE.into());
            workflow
        };
        let log = run(with("falla")).await;
        assert_eq!(log.finished[0], (NodeStatus::Success, None));
        assert_eq!((&log.nodes["a"].0, &log.nodes["bien"].0), (&NodeStatus::Error, &NodeStatus::Skipped));
        assert_eq!(log.nodes["mal"].1, Some(json!({ "texto": "no se pudo" })));
        assert_eq!(log.nodes["fin"].0, NodeStatus::Success);

        let log = run(with("x")).await;
        assert_eq!((&log.nodes["bien"].0, &log.nodes["mal"].0), (&NodeStatus::Success, &NodeStatus::Skipped));
        assert_eq!(log.nodes["fin"].0, NodeStatus::Success);

        // Sin nada en «Si falla», el fallo detiene el flujo.
        let mut alone = with("falla");
        alone.nodes.retain(|n| n.id != "mal");
        alone.edges.retain(|e| e.source != "mal" && e.target != "mal");
        let log = run(alone).await;
        assert_eq!((&log.finished[0].0, log.culprit.as_deref()), (&NodeStatus::Error, Some("a")));
        assert_eq!(log.nodes["bien"].0, NodeStatus::Skipped);

        // Un nodo que elige el camino también puede fallar.
        let mut fork = forked("{{nadie.x}}", "x");
        fork.nodes[0].settings = json!({ "onError": "branch" });
        fork.edges[1].source_handle = Some(ON_FAILURE.into());
        let log = run(fork).await;
        assert_eq!((&log.nodes["si"].0, &log.nodes["no"].0), (&NodeStatus::Skipped, &NodeStatus::Success));
    }

    #[tokio::test]
    async fn the_failure_that_stops_the_flow_is_not_the_tolerated_one() {
        let mut workflow = flow(&[("a", "falla"), ("b", "falla"), ("c", "x")], &[("a", "b"), ("b", "c")]);
        workflow.nodes[0].settings = json!({ "onError": "continue" });
        assert_eq!(run(workflow).await.culprit.as_deref(), Some("b"));
        assert_eq!(run(flow(&[("a", "x")], &[])).await.culprit, None);
    }

    #[tokio::test]
    async fn one_node_can_be_tested_with_what_the_others_left() {
        let (ctx, mut workflow) = (ctx(), flow(&[("a", "uno"), ("b", "{{a.texto}} y {{a2.texto}}")], &[("a", "b")]));
        let test = |workflow: Workflow, i: usize| {
            let ctx = Arc::clone(&ctx);
            async move {
                let (log, sink) = recorder();
                execute_one(&workflow, &workflow.nodes[i], registry(), ctx, sink).await;
                let log = std::mem::take(&mut *log.lock().unwrap());
                log.nodes
            }
        };
        assert_eq!(test(workflow.clone(), 1).await["b"].0, NodeStatus::Error);
        let nodes = test(workflow.clone(), 0).await;
        assert_eq!((nodes.len(), &nodes["a"].0), (1, &NodeStatus::Success));
        // El nodo cambia de nombre entre una prueba y otra.
        workflow.nodes[0].name = "a2".into();
        workflow.nodes[1].config = json!({ "texto": "{{a2.texto}} y dos" });
        assert_eq!(test(workflow, 1).await["b"].1, Some(json!({ "texto": "uno y dos" })));
    }

    #[tokio::test]
    async fn an_unknown_node_or_expression_fails_that_node() {
        let mut workflow = flow(&[("a", "{{nadie.x}}"), ("b", "x")], &[]);
        workflow.nodes[1].node_type = "del_futuro".into();
        let log = run(workflow).await;
        assert_eq!(log.nodes["a"].0, NodeStatus::Error);
        assert_eq!(log.nodes["b"].0, NodeStatus::Error);
    }

    #[tokio::test]
    async fn cancelling_closes_every_open_node() {
        let (log, sink) = recorder();
        let workflow = flow(&[("a", "x"), ("b", "espera"), ("c", "x")], &[("a", "b"), ("b", "c")]);
        let task = tokio::spawn(async move { execute(&workflow, &Given::new(), registry(), ctx(), sink).await });

        let wait = |ready: fn(&Log) -> bool| {
            let log = Arc::clone(&log);
            tokio::time::timeout(Duration::from_secs(5), async move {
                while !ready(&log.lock().unwrap()) {
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
            })
        };
        wait(|log| log.nodes.get("b").is_some_and(|(status, _)| *status == NodeStatus::Running)).await.unwrap();
        task.abort();
        wait(|log| !log.finished.is_empty()).await.expect("cancelar no avisó");

        let log = log.lock().unwrap();
        assert_eq!(log.finished, [(NodeStatus::Cancelled, None)]);
        assert_eq!(log.nodes["a"].0, NodeStatus::Success);
        assert_eq!(log.nodes["b"].0, NodeStatus::Cancelled);
        assert_eq!(log.nodes["c"].0, NodeStatus::Cancelled);
    }
}
