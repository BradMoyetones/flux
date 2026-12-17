use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use petgraph::algo::toposort;
use petgraph::graphmap::DiGraphMap;
use petgraph::Direction::Incoming;
use serde_json::Value;
use tokio::sync::watch;
use tokio::task::JoinSet;

use super::context::{ExecutionContext, Variables};
use super::interpolate::resolve_config;
use super::registry::PluginRegistry;
use crate::models::runtime::NodeStatus;
use crate::models::workflow::{Node, Workflow};

pub enum RunEvent {
    Started,
    Node { node_id: String, status: NodeStatus, result: Option<Value>, error: Option<String> },
    /// Siempre el último, también si la ejecución se cancela.
    Finished { status: NodeStatus, error: Option<String> },
}

/// Origen de los mensajes en la consola de la app.
const LOG: &str = "flujo";

pub type Sink = Arc<dyn Fn(RunEvent) + Send + Sync>;

/// Si un nodo terminó bien; `None` mientras no ha terminado.
type Done = watch::Receiver<Option<bool>>;

/// Por qué no terminó bien un nodo.
enum Stopped {
    /// No se ejecutó porque falló uno anterior.
    Skipped,
    Failed(String),
}

struct Run {
    /// Nombre del flujo, para los mensajes.
    name: String,
    ctx: ExecutionContext,
    registry: Arc<PluginRegistry>,
    emit: Sink,
    statuses: Mutex<HashMap<String, NodeStatus>>,
    finished: AtomicBool,
}

impl Run {
    fn node(&self, node_id: &str, status: NodeStatus, result: Option<Value>, error: Option<String>) {
        self.statuses.lock().unwrap_or_else(|e| e.into_inner()).insert(node_id.to_string(), status.clone());
        (self.emit)(RunEvent::Node { node_id: node_id.to_string(), status, result, error });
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
            self.node(&id, status.clone(), None, error.map(String::from));
        }
    }

    fn finish(&self, status: NodeStatus, error: Option<String>) {
        self.finished.store(true, Ordering::SeqCst);
        (self.emit)(RunEvent::Finished { status, error });
    }

    async fn run_node(&self, node: &Node, parents: Vec<Done>) -> Result<(), Stopped> {
        for mut parent in parents {
            // Un `Err` es que el nodo anterior desapareció sin avisar (panic).
            if !parent.wait_for(Option::is_some).await.is_ok_and(|done| *done == Some(true)) {
                tracing::warn!(target: LOG, "{} · «{}» omitido: falló un nodo anterior", self.name, node.label);
                self.node(&node.id, NodeStatus::Skipped, None, Some("Omitido: un nodo previo falló".into()));
                return Err(Stopped::Skipped);
            }
        }

        tracing::info!(target: LOG, "{} · «{}» en marcha ({})", self.name, node.label, node.node_type);
        self.node(&node.id, NodeStatus::Running, None, None);

        match self.execute_node(node).await {
            Ok(result) => {
                self.ctx.set_result(&node.id, result.clone());
                if !node.name.is_empty() {
                    self.ctx.set_result(&node.name, result.clone());
                }
                tracing::info!(target: LOG, "{} · «{}» completado", self.name, node.label);
                self.node(&node.id, NodeStatus::Success, Some(result), None);
                Ok(())
            }
            Err(error) => {
                let error = self.ctx.redact(&error);
                tracing::error!(target: LOG, "{} · «{}» falló: {error}", self.name, node.label);
                self.node(&node.id, NodeStatus::Error, None, Some(error.clone()));
                Err(Stopped::Failed(format!("Falló «{}»: {error}", node.label)))
            }
        }
    }

    async fn execute_node(&self, node: &Node) -> Result<Value, String> {
        let (spec, plugin) = self
            .registry
            .get(&node.node_type)
            .ok_or_else(|| format!("Esta versión de Flux no tiene el nodo '{}'", node.node_type))?;
        let config = resolve_config(spec, &node.config, &self.ctx)?;
        plugin.execute(&self.ctx, &config).await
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
pub async fn execute(workflow: &Workflow, registry: Arc<PluginRegistry>, variables: Variables, emit: Sink) -> Result<(), String> {
    let nodes: HashMap<&str, &Node> = workflow.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    let run = Arc::new(Run {
        name: workflow.name.clone(),
        ctx: ExecutionContext::new(variables),
        registry,
        emit,
        statuses: Mutex::new(nodes.keys().map(|id| (id.to_string(), NodeStatus::Pending)).collect()),
        finished: AtomicBool::new(false),
    });
    (run.emit)(RunEvent::Started);
    tracing::info!(target: LOG, "{} · empieza ({} nodos)", workflow.name, nodes.len());

    let result = run_graph(&run, workflow, &nodes).await;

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

async fn run_graph(run: &Arc<Run>, workflow: &Workflow, nodes: &HashMap<&str, &Node>) -> Result<(), String> {
    let mut graph = DiGraphMap::new();
    for id in nodes.keys() {
        graph.add_node(*id);
    }
    for edge in &workflow.edges {
        // Una conexión con un nodo borrado no cuenta: esperarlo dejaría el flujo colgado.
        if nodes.contains_key(edge.source.as_str()) && nodes.contains_key(edge.target.as_str()) {
            graph.add_edge(edge.source.as_str(), edge.target.as_str(), ());
        }
    }
    if let Err(cycle) = toposort(&graph, None) {
        run.close_open_nodes(NodeStatus::Skipped, None);
        return Err(format!(
            "Las conexiones forman un círculo que pasa por «{}». Quita una para poder ejecutarlo.",
            nodes[cycle.node_id()].label
        ));
    }

    let mut senders = HashMap::new();
    let mut done: HashMap<&str, Done> = HashMap::new();
    for id in nodes.keys() {
        let (tx, rx) = watch::channel(None);
        senders.insert(*id, tx);
        done.insert(*id, rx);
    }

    let mut tasks = JoinSet::new();
    for (id, tx) in senders {
        let parents = graph.neighbors_directed(id, Incoming).map(|parent| done[parent].clone()).collect();
        let node = nodes[id].clone();
        let run = Arc::clone(run);
        tasks.spawn(async move {
            let result = run.run_node(&node, parents).await;
            let _ = tx.send(Some(result.is_ok()));
            result
        });
    }

    let mut first_error = None;
    while let Some(task) = tasks.join_next().await {
        match task {
            Ok(Ok(()) | Err(Stopped::Skipped)) => {}
            Ok(Err(Stopped::Failed(error))) => {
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
    use std::time::Duration;

    use serde_json::json;

    use super::*;
    use crate::engine::registry::NodePlugin;
    use crate::engine::spec::{Field, NodeSpec, NETWORK};

    /// Nodo de prueba: devuelve su texto, falla, se queda esperando o revienta.
    struct Probe;

    #[async_trait::async_trait]
    impl NodePlugin for Probe {
        fn spec(&self) -> NodeSpec {
            NodeSpec {
                node_type: "prueba", label: "", description: "", icon: "", color: "", category: NETWORK, summary: &[],
                fields: vec![Field::text("texto", "Texto")],
            }
        }

        async fn execute(&self, _ctx: &ExecutionContext, config: &Value) -> Result<Value, String> {
            match config["texto"].as_str().unwrap() {
                "falla" => Err("no se pudo".into()),
                "espera" => std::future::pending().await,
                "revienta" => panic!("prueba"),
                text => Ok(json!({ "texto": text })),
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
        serde_json::from_value(json!({ "name": "f", "trigger": { "type": "manual" }, "nodes": nodes, "edges": edges })).unwrap()
    }

    #[derive(Default)]
    struct Log {
        nodes: HashMap<String, (NodeStatus, Option<Value>)>,
        finished: Vec<(NodeStatus, Option<String>)>,
    }

    fn recorder() -> (Arc<Mutex<Log>>, Sink) {
        let log = Arc::new(Mutex::new(Log::default()));
        let sink = Arc::clone(&log);
        (log, Arc::new(move |event| {
            let mut log = sink.lock().unwrap();
            match event {
                RunEvent::Node { node_id, status, result, .. } => {
                    assert!(log.finished.is_empty(), "un nodo cambió después de terminar");
                    log.nodes.insert(node_id, (status, result));
                }
                RunEvent::Finished { status, error } => log.finished.push((status, error)),
                RunEvent::Started => {}
            }
        }))
    }

    fn registry() -> Arc<PluginRegistry> {
        let mut registry = PluginRegistry::default();
        registry.register(Probe);
        Arc::new(registry)
    }

    fn no_variables() -> Variables {
        Arc::new(|key| Err(format!("La variable '{key}' no existe")))
    }

    /// Ejecuta el flujo entero. Ninguno de estos casos puede quedarse colgado.
    async fn run(workflow: Workflow) -> Log {
        let (log, sink) = recorder();
        let result = tokio::time::timeout(Duration::from_secs(5), execute(&workflow, registry(), no_variables(), sink))
            .await
            .expect("la ejecución se quedó colgada");
        let log = std::mem::take(&mut *log.lock().unwrap());
        assert_eq!(log.finished.len(), 1, "siempre termina, y una sola vez");
        assert_eq!(result.err(), log.finished[0].1);
        log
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
        let task = tokio::spawn(async move { execute(&workflow, registry(), no_variables(), sink).await });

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
