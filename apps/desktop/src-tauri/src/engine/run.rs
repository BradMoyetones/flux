use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::watch;
use tokio::task::JoinSet;

use super::context::{ExecutionContext, Shown};
use super::interpolate::{resolve_fields, resolve_inputs};
use super::plan::Plan;
use super::registry::{Call, Failure, NodePlugin, Output, PluginRegistry};
use super::repeat::repeat;
use super::spec::{NodeSpec, EACH, ON_FAILURE};
use super::tools::Toolbox;
use crate::models::runtime::NodeStatus;
use crate::models::workflow::{Given, Node, Workflow};

/// Cómo va un nodo. `input` y `output` ya vienen sin secretos y recortados.
#[derive(Default)]
pub struct NodeReport {
    pub input: Option<Shown>,
    pub output: Option<Shown>,
    pub error: Option<String>,
}

/// La vuelta de cada repetición que contiene a un nodo, de fuera a dentro y desde 0. Vacía si se
/// habla del nodo en conjunto.
pub type Round = Vec<usize>;

pub enum RunEvent {
    Started,
    Node { node_id: String, round: Round, status: NodeStatus, report: NodeReport },
    /// Cuántas vueltas lleva una repetición.
    Progress { node_id: String, done: usize, total: usize },
    /// Siempre el último, también si la ejecución se cancela. `node_id`: el nodo que detuvo el flujo.
    Finished { status: NodeStatus, error: Option<String>, node_id: Option<String> },
}

/// Origen de los mensajes en la consola de la app.
const LOG: &str = "flujo";

pub type Sink = Arc<dyn Fn(RunEvent) + Send + Sync>;

#[derive(Clone, PartialEq)]
enum Done {
    /// Terminó, y sigue por esa salida. `None` si solo tiene una.
    Passed(Option<String>),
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

/// Lo que es igual en toda la ejecución.
pub(super) struct Run {
    /// Nombre del flujo, para los mensajes.
    pub name: String,
    pub plan: Plan,
    pub registry: Arc<PluginRegistry>,
    emit: Sink,
    finished: AtomicBool,
    /// El primer nodo cuyo fallo detuvo el flujo. Uno que falla y sigue no cuenta.
    failed: OnceLock<String>,
    /// Se prueba un nodo suelto.
    pub alone: bool,
}

/// Cómo va un nodo dentro de una pasada, con lo último que contó.
pub(super) struct State {
    pub status: NodeStatus,
    pub error: Option<String>,
    pub output: Option<Shown>,
}

/// Una pasada por un grupo de nodos: el flujo entero o una vuelta de una repetición.
pub(super) struct Pass {
    pub run: Arc<Run>,
    pub ctx: Arc<ExecutionContext>,
    round: Round,
    /// La que contiene a esta, si es una vuelta.
    outer: Option<Arc<Pass>>,
    /// Lo que recibe un nodo al ejecutarse (`Call::given`), por su id.
    given: Option<(String, Value)>,
    states: Mutex<HashMap<String, State>>,
}

impl Run {
    fn new(workflow: &Workflow, registry: Arc<PluginRegistry>, emit: Sink, alone: bool) -> Arc<Self> {
        Arc::new(Self {
            name: workflow.name.clone(),
            plan: Plan::new(workflow, &registry),
            registry,
            emit,
            finished: AtomicBool::new(false),
            failed: OnceLock::new(),
            alone,
        })
    }

    fn finish(&self, status: NodeStatus, error: Option<String>) {
        self.finished.store(true, Ordering::SeqCst);
        (self.emit)(RunEvent::Finished { status, error, node_id: self.failed.get().cloned() });
    }
}

impl Pass {
    fn new<'a>(
        run: Arc<Run>,
        ctx: Arc<ExecutionContext>,
        nodes: impl Iterator<Item = &'a String>,
        round: Round,
        outer: Option<Arc<Pass>>,
        given: Option<(String, Value)>,
    ) -> Arc<Self> {
        let pending = |id: &String| (id.clone(), State { status: NodeStatus::Pending, error: None, output: None });
        Arc::new(Self { run, ctx, round, outer, given, states: Mutex::new(nodes.map(pending).collect()) })
    }

    /// La vuelta número `index`, que recorre `nodes`.
    pub fn round(
        outer: Arc<Pass>,
        index: usize,
        ctx: Arc<ExecutionContext>,
        nodes: &HashSet<String>,
        given: Option<(String, Value)>,
    ) -> Arc<Self> {
        let run = Arc::clone(&outer.run);
        let round = outer.round.iter().copied().chain([index]).collect();
        Self::new(run, ctx, nodes.iter(), round, Some(outer), given)
    }

    fn states(&self) -> std::sync::MutexGuard<'_, HashMap<String, State>> {
        self.states.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn take_states(&self) -> HashMap<String, State> {
        std::mem::take(&mut *self.states())
    }

    pub fn node(&self, node_id: &str, status: NodeStatus, report: NodeReport) {
        if let (NodeStatus::Running, Some(outer)) = (&status, &self.outer) {
            outer.begin(node_id);
        }
        let state = State { status: status.clone(), error: report.error.clone(), output: report.output.clone() };
        self.states().insert(node_id.to_string(), state);
        (self.run.emit)(RunEvent::Node { node_id: node_id.to_string(), round: self.round.clone(), status, report });
    }

    /// Un nodo empieza en conjunto cuando empieza en su primera vuelta.
    fn begin(&self, node_id: &str) {
        let pending = self.states().get(node_id).is_some_and(|s| s.status == NodeStatus::Pending);
        if pending {
            self.node(node_id, NodeStatus::Running, NodeReport::default());
        }
    }

    pub fn progress(&self, node_id: &str, done: usize, total: usize) {
        (self.run.emit)(RunEvent::Progress { node_id: node_id.to_string(), done, total });
    }

    /// Cierra los nodos que no llegaron a terminar.
    fn close_open_nodes(&self, status: NodeStatus, error: Option<&str>) {
        let open: Vec<String> = self
            .states()
            .iter()
            .filter(|(_, s)| matches!(s.status, NodeStatus::Pending | NodeStatus::Running))
            .map(|(id, _)| id.clone())
            .collect();
        for id in open {
            self.node(&id, status.clone(), NodeReport { error: error.map(String::from), ..Default::default() });
        }
    }

    /// Cierra lo que una repetición lleva dentro y ninguna vuelta ejecutó.
    fn skip_inside(&self, repeat: &str) {
        for id in self.run.plan.inside(repeat) {
            let open = self.states().get(id).is_some_and(|s| matches!(s.status, NodeStatus::Pending | NodeStatus::Running));
            if open {
                self.node(id, NodeStatus::Skipped, NodeReport::default());
            }
        }
    }

    /// Lo que deja un nivel: el resultado del nodo en el que termina o, si termina en varios, el de
    /// cada uno por su nombre.
    fn outcome(&self, level: &[&Node]) -> Value {
        let ran: HashSet<&str> = {
            let states = self.states();
            let ran = |n: &&&Node| states.get(&n.id).is_some_and(|s| matches!(s.status, NodeStatus::Success | NodeStatus::Error));
            level.iter().filter(ran).map(|n| n.id.as_str()).collect()
        };
        let is_last = |n: &&&Node| ran.contains(n.id.as_str()) && !self.run.plan.outgoing(&n.id).any(|e| ran.contains(e.target.as_str()));
        let mut last: Vec<_> = level
            .iter()
            .filter(is_last)
            .map(|n| (n.name.clone(), self.ctx.result(&n.id).unwrap_or_default()))
            .collect();
        match last.len() {
            0 | 1 => last.pop().map_or(Value::Null, |(_, value)| value),
            _ => Value::Object(last.into_iter().collect()),
        }
    }

    /// Espera a los nodos anteriores. Se ejecuta si el flujo llega por alguna de las
    /// conexiones, así dos caminos se pueden volver a juntar. Si alguno falló, no.
    async fn wait_turn(&self, node: &Node, incoming: Vec<Incoming>) -> Result<(), Done> {
        let mut reached = incoming.is_empty();
        for mut edge in incoming {
            // Un `Err` es que el nodo anterior desapareció sin avisar (panic).
            let done = edge.from.wait_for(Option::is_some).await.map_or(Done::Failed, |done| done.clone().unwrap_or(Done::Failed));
            match done {
                Done::Failed => {
                    tracing::warn!(target: LOG, "{} · «{}» omitido: falló un nodo anterior", self.run.name, node.label);
                    let error = Some("Omitido: un nodo previo falló".into());
                    self.node(&node.id, NodeStatus::Skipped, NodeReport { error, ..Default::default() });
                    return Err(Done::Failed);
                }
                Done::Passed(None) => reached |= edge.port.as_deref() != Some(ON_FAILURE),
                Done::Passed(port) => reached |= edge.port == port,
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
    async fn run_node(self: &Arc<Self>, node: &Node) -> Result<Done, String> {
        tracing::info!(target: LOG, "{} · «{}» en marcha ({})", self.run.name, node.label, node.node_type);
        let (next, result) = match self.prepare(node) {
            Ok((spec, plugin, settings)) => {
                let result = match resolve_fields(&spec.fields, &node.config, &self.ctx) {
                    Ok(config) => {
                        let input = Some(self.ctx.for_display(&config));
                        self.node(&node.id, NodeStatus::Running, NodeReport { input, ..Default::default() });
                        match self.attempt(node, (spec, plugin), &config, &settings).await {
                            Ok(Output { value: Value::Object(mut list), port: None, .. }) if spec.repeats => {
                                let items = list.remove("items").and_then(|items| items.as_array().cloned());
                                repeat(self, &node.id, items.unwrap_or_default(), &config).await
                            }
                            result => result,
                        }
                    }
                    Err(error) => Err(Failure::permanent(error)),
                };
                let next = match settings.on_error.as_str() {
                    "continue" => Some(Done::Passed(None)),
                    // Sin nada conectado no hay por dónde seguir: el fallo no puede pasar en silencio.
                    "branch" if self.run.plan.is_rescued(&node.id) => Some(Done::Passed(Some(ON_FAILURE.into()))),
                    _ => None,
                };
                (next, result)
            }
            Err(error) => (None, Err(Failure::permanent(error))),
        };

        match result {
            Ok(Output { mut value, port, .. }) => {
                let output = Some(self.ctx.for_display(&value));
                if let (Some(_), Some(value)) = (&next, value.as_object_mut()) {
                    value.insert("error".into(), Value::Null);
                }
                self.ctx.set_result(&node.id, value);
                tracing::info!(target: LOG, "{} · «{}» completado", self.run.name, node.label);
                self.node(&node.id, NodeStatus::Success, NodeReport { output, ..Default::default() });
                Ok(Done::Passed(port))
            }
            Err(failure) => {
                let error = self.ctx.redact(&failure.message);
                tracing::error!(target: LOG, "{} · «{}» falló: {error}", self.run.name, node.label);
                let output = failure.output.as_ref().map(|o| self.ctx.for_display(o));
                self.node(&node.id, NodeStatus::Error, NodeReport { output, error: Some(error.clone()), input: None });
                let Some(next) = next else {
                    // Dentro de una repetición, si el flujo se detiene lo decide ella.
                    if self.outer.is_none() {
                        let _ = self.run.failed.set(node.id.clone());
                    }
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
            .run
            .registry
            .get(&node.node_type)
            .ok_or_else(|| format!("Esta versión de Flux no tiene el nodo '{}'", node.node_type))?;
        let settings = serde_json::from_value(resolve_fields(&spec.settings, &node.settings, &self.ctx)?)
            .map_err(|e| format!("Los ajustes de «Si falla» no son válidos: {e}"))?;
        Ok((spec, plugin, settings))
    }

    async fn attempt(
        self: &Arc<Self>,
        node: &Node,
        (spec, plugin): (&NodeSpec, &dyn NodePlugin),
        config: &Value,
        settings: &Settings,
    ) -> Result<Output, Failure> {
        let mut left = settings.retries;
        let tools = spec.repeats.then(|| Toolbox::new(Arc::clone(self), &node.id));
        loop {
            let given = self.given.as_ref().filter(|(id, _)| *id == node.id).map(|(_, given)| given);
            let result = plugin.execute(Call { ctx: &self.ctx, node_id: &node.id, config, tools: tools.as_ref(), given }).await;
            if let Some(tools) = &tools {
                tools.settle();
            }
            let repeat = match &result {
                Ok(output) => output.provisional,
                Err(failure) => !failure.permanent,
            };
            if !repeat || left == 0 {
                return result;
            }
            let reason = result.err().map(|f| self.ctx.redact(&f.message)).unwrap_or_default();
            tracing::warn!(target: LOG, "{} · «{}» se repite (quedan {left}) {reason}", self.run.name, node.label);
            left -= 1;
            tokio::time::sleep(Duration::from_millis(settings.retry_delay_ms)).await;
        }
    }
}

/// Si la ejecución se cancela, el future se descarta a medias. Esto se ejecuta cuando ya no queda
/// ningún nodo corriendo en la pasada, para que nada se quede "ejecutando".
impl Drop for Pass {
    fn drop(&mut self) {
        self.close_open_nodes(NodeStatus::Cancelled, None);
    }
}

/// Cada pasada guarda su `Run`: para cuando esto se ejecuta ya se cerraron todas.
impl Drop for Run {
    fn drop(&mut self) {
        if !self.finished.load(Ordering::SeqCst) {
            tracing::warn!(target: LOG, "{} · ejecución cancelada", self.name);
            self.finish(NodeStatus::Cancelled, None);
        }
    }
}

/// Ejecuta el flujo: cada nodo empieza cuando terminan bien los que tiene delante, y las
/// ramas independientes van en paralelo. Para cancelarlo basta con descartar el future.
/// Devuelve lo que deja el flujo (`Pass::outcome`).
pub async fn execute(
    workflow: &Workflow,
    given: &Given,
    registry: Arc<PluginRegistry>,
    ctx: Arc<ExecutionContext>,
    emit: Sink,
) -> Result<Value, String> {
    ctx.name_nodes(workflow);
    let run = Run::new(workflow, registry, emit, false);
    let pass = Pass::new(Arc::clone(&run), ctx, workflow.nodes.iter().map(|n| &n.id), Round::new(), None, None);
    (run.emit)(RunEvent::Started);
    tracing::info!(target: LOG, "{} · empieza ({} nodos)", workflow.name, workflow.nodes.len());

    let ready = resolve_inputs(&workflow.inputs, given, &pass.ctx)
        .map_err(|error| pass.ctx.redact(&error))
        .and_then(|()| run.plan.problem().map_or(Ok(()), Err));
    let result = match ready {
        Ok(()) => run_level(&pass, None, None).await,
        Err(error) => {
            pass.close_open_nodes(NodeStatus::Skipped, None);
            Err(error)
        }
    };

    match &result {
        Ok(_) => {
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
/// `emit` y queda en `ctx` para probar el siguiente. Uno que se repite usa la última vuelta.
pub async fn execute_one(workflow: &Workflow, node: &Node, registry: Arc<PluginRegistry>, ctx: Arc<ExecutionContext>, emit: Sink) {
    ctx.name_nodes(workflow);
    let run = Run::new(workflow, registry, emit, true);
    let last_round = |ctx: Arc<ExecutionContext>, repeat: &str| ctx.last_round(repeat).unwrap_or_else(|| ctx.round(repeat));
    let ctx = run.plan.around(&node.id).into_iter().fold(ctx, last_round);
    let pass = Pass::new(Arc::clone(&run), ctx, std::iter::once(&node.id), Round::new(), None, None);
    let error = pass.run_node(node).await.err();
    run.finish(if error.is_some() { NodeStatus::Error } else { NodeStatus::Success }, error);
}

/// Recorre los nodos del flujo, o los de una vuelta de `repeat`, y devuelve lo que dejan. Con `only`,
/// solo esos.
/// El tipo va escrito porque es recursivo: un nodo de aquí puede ser otra repetición.
pub(super) fn run_level<'a>(
    pass: &'a Arc<Pass>,
    repeat: Option<&'a str>,
    only: Option<&'a HashSet<String>>,
) -> Pin<Box<dyn Future<Output = Result<Value, String>> + Send + 'a>> {
    Box::pin(async move {
        let plan = &pass.run.plan;
        let mut level = plan.level(repeat);
        level.retain(|n| only.is_none_or(|only| only.contains(&n.id)));

        let mut waiting: HashMap<&str, Waiting> = HashMap::new();
        if let Some(repeat) = repeat {
            // Para los de dentro, la repetición ya terminó y sigue por «Cada uno».
            waiting.insert(repeat, watch::channel(Some(Done::Passed(Some(EACH.into())))).1);
        }
        let mut starts = Vec::new();
        for node in &level {
            let (tx, rx) = watch::channel(None);
            waiting.insert(&node.id, rx);
            starts.push((*node, tx));
        }

        let mut tasks = JoinSet::new();
        for (node, tx) in starts {
            let incoming = plan
                .incoming(&node.id)
                .filter_map(|e| Some(Incoming { from: waiting.get(e.source.as_str())?.clone(), port: e.source_handle.clone() }))
                .collect();
            let (node, pass) = (node.clone(), Arc::clone(pass));
            tasks.spawn(async move {
                let result = match pass.wait_turn(&node, incoming).await {
                    Ok(()) => pass.run_node(&node).await,
                    Err(skipped) => Ok(skipped),
                };
                pass.skip_inside(&node.id);
                let _ = tx.send(Some(result.clone().unwrap_or(Done::Failed)));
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
        pass.close_open_nodes(NodeStatus::Error, Some("Se detuvo por un error interno"));
        first_error.map_or_else(|| Ok(pass.outcome(&level)), Err)
    })
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::AtomicU32;

    use super::*;
    use crate::engine::registry::Offer;
    use crate::engine::spec::{Field, Port, DONE};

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
            Ok(Output { port: Some(port.into()), ..json!({}).into() })
        }
    }

    /// Nodo de prueba que repite por cada elemento de su texto, separados por comas.
    struct Each;

    #[async_trait::async_trait]
    impl NodePlugin for Each {
        fn spec(&self) -> NodeSpec {
            NodeSpec {
                node_type: "repetir",
                fields: vec![Field::text("texto", "Texto"), Field::number("parallel", "A la vez", 1)],
                outputs: &[Port { id: EACH, label: "Cada uno" }, Port { id: DONE, label: "Al terminar" }],
                repeats: true,
                ..Default::default()
            }
        }

        async fn execute(&self, call: Call<'_>) -> Result<Output, Failure> {
            let items: Vec<_> = call.config["texto"].as_str().unwrap().split(',').filter(|t| !t.is_empty()).collect();
            Ok(json!({ "items": items }).into())
        }
    }

    /// Nodo de prueba que usa sus herramientas: «d:uno,e:dos». Sigue aunque una falle.
    struct Helper;

    #[async_trait::async_trait]
    impl NodePlugin for Helper {
        fn spec(&self) -> NodeSpec {
            NodeSpec { node_type: "ayudante", ..Each.spec() }
        }

        async fn execute(&self, call: Call<'_>) -> Result<Output, Failure> {
            let toolbox = call.tools.unwrap();
            let tools = toolbox.tools().await.unwrap();
            let mut left = Vec::new();
            for (name, given) in call.config["texto"].as_str().unwrap().split(',').filter_map(|u| u.split_once(':')) {
                let tool = tools.iter().find(|t| t.name == name).unwrap();
                let given = tool.input["properties"].as_object().unwrap().keys().map(|key| (key.clone(), json!(given))).collect();
                left.push(toolbox.run(tool, Value::Object(given)).await.unwrap_or_else(Value::String));
            }
            let params: Vec<_> = tools.iter().map(|t| &t.input["properties"]).collect();
            Ok(Output { port: Some(DONE.into()), ..json!({ "items": left, "params": params }).into() })
        }
    }

    /// Nodo de prueba que trae dos herramientas.
    struct Kit;

    #[async_trait::async_trait]
    impl NodePlugin for Kit {
        fn spec(&self) -> NodeSpec {
            NodeSpec { node_type: "caja", fields: vec![Field::text("texto", "Texto")], ..Default::default() }
        }

        fn brings_tools(&self, _config: &Value) -> bool {
            true
        }

        async fn offers(&self, config: &Value) -> Result<Vec<Offer>, String> {
            let offer = |name: &str, acts| Offer { name: name.into(), description: config["texto"].to_string(), input: json!({ "properties": { "x": {} } }), acts };
            Ok(vec![offer("leer", false), offer("borrar", true)])
        }

        async fn execute(&self, call: Call<'_>) -> Result<Output, Failure> {
            Ok(json!({ "texto": call.given }).into())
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
        /// Lo mismo, de los que se repiten, en cada vuelta.
        rounds: HashMap<(String, Round), (NodeStatus, Option<Value>)>,
        progress: Vec<(usize, usize)>,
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
                RunEvent::Node { node_id, round, status, report } => {
                    assert!(log.finished.is_empty(), "un nodo cambió después de terminar");
                    if round.is_empty() {
                        log.nodes.insert(node_id, (status, report.output.map(|o| o.value)));
                    } else {
                        log.rounds.insert((node_id, round), (status, report.output.map(|o| o.value)));
                    }
                }
                RunEvent::Finished { status, error, node_id } => {
                    log.finished.push((status, error));
                    log.culprit = node_id;
                }
                RunEvent::Progress { done, total, .. } => log.progress.push((done, total)),
                RunEvent::Started => {}
            }
        }))
    }

    fn registry() -> Arc<PluginRegistry> {
        let mut registry = PluginRegistry::default();
        registry.register(Probe::default());
        registry.register(Fork);
        registry.register(Each);
        registry.register(Helper);
        registry.register(Kit);
        Arc::new(registry)
    }

    fn ctx() -> Arc<ExecutionContext> {
        Arc::new(ExecutionContext::new(Arc::new(|key| Err(format!("La variable '{key}' no existe"))), Arc::new(|_| None)))
    }

    /// Ejecuta el flujo entero. Ninguno de estos casos puede quedarse colgado.
    async fn run(workflow: Workflow) -> Log {
        let (log, sink) = recorder();
        let result = tokio::time::timeout(Duration::from_secs(5), execute(&workflow, &Given::default(), registry(), ctx(), sink))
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
        let given = json!({ "total": "3" }).as_object().unwrap().clone().into();
        let left = execute(&workflow, &given, registry(), ctx(), sink).await.unwrap();
        assert_eq!(left, json!({ "texto": "3 de Norte" }));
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
        let task = tokio::spawn(async move { execute(&workflow, &Given::default(), registry(), ctx(), sink).await });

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

    /// `a` → `r`, que por «Cada uno» sigue por `d` → `e` y por «Al terminar» por `f`.
    fn repeated(list: &str, inside: &str) -> Workflow {
        let mut workflow = flow(
            &[("a", list), ("r", "{{a.texto}}"), ("d", inside), ("e", "{{d.texto}}!"), ("f", "{{r.results}}")],
            &[("a", "r"), ("r", "d"), ("d", "e"), ("r", "f")],
        );
        workflow.nodes[1].node_type = "repetir".into();
        workflow.edges[1].source_handle = Some(EACH.into());
        workflow.edges[3].source_handle = Some(DONE.into());
        workflow
    }

    #[tokio::test]
    async fn what_hangs_from_each_runs_once_per_item_and_the_rest_once_at_the_end() {
        for parallel in [1, 3] {
            let mut workflow = repeated("uno,dos,tres", "{{r.number}}/{{r.total}} {{r.item}}");
            workflow.nodes[1].config["parallel"] = json!(parallel);
            let log = run(workflow).await;
            assert_eq!(log.finished[0], (NodeStatus::Success, None));
            assert_eq!(log.rounds[&("e".into(), vec![1])], (NodeStatus::Success, Some(json!({ "texto": "2/3 dos!" }))));
            assert_eq!(log.rounds.len(), 6);
            let results = json!([{ "texto": "1/3 uno!" }, { "texto": "2/3 dos!" }, { "texto": "3/3 tres!" }]);
            assert_eq!(log.nodes["r"], (NodeStatus::Success, Some(json!({ "total": 3, "results": results, "errors": [] }))));
            assert_eq!(log.nodes["f"].1, Some(json!({ "texto": results.to_string() })), "espera a que acaben todas");
            assert_eq!(log.nodes["d"].0, NodeStatus::Success);
            assert_eq!(log.progress.last(), Some(&(3, 3)));
        }
    }

    #[tokio::test]
    async fn an_empty_list_or_one_that_is_never_reached_skips_what_is_inside() {
        let log = run(repeated("", "x")).await;
        assert_eq!((&log.nodes["d"].0, &log.nodes["e"].0), (&NodeStatus::Skipped, &NodeStatus::Skipped));
        assert_eq!(log.nodes["f"].1, Some(json!({ "texto": "[]" })));

        let log = run(repeated("falla", "x")).await;
        assert!(["r", "d", "e", "f"].iter().all(|id| log.nodes[*id].0 == NodeStatus::Skipped));
        assert_eq!(log.culprit.as_deref(), Some("a"));
    }

    #[tokio::test]
    async fn a_failing_round_stops_the_flow_unless_it_is_told_to_go_on() {
        let mut workflow = repeated("x,falla,y", "{{r.item}}");
        let log = run(workflow.clone()).await;
        let error = "Falló «r»: vuelta 2 de 3. Falló «d»: no se pudo";
        assert_eq!((log.finished[0].1.as_deref(), log.culprit.as_deref()), (Some(error), Some("r")));
        assert!(!log.rounds.contains_key(&("d".into(), vec![2])), "no empieza la tercera");
        assert_eq!((&log.nodes["d"].0, &log.nodes["f"].0), (&NodeStatus::Error, &NodeStatus::Skipped));

        workflow.nodes[1].config["onItemError"] = json!("continue");
        let log = run(workflow).await;
        assert_eq!((&log.finished[0].0, log.culprit), (&NodeStatus::Success, None));
        let left = log.nodes["r"].1.clone().unwrap();
        assert_eq!(left["results"], json!([{ "texto": "x!" }, null, { "texto": "y!" }]));
        assert_eq!(left["errors"], json!([{ "index": 1, "item": "falla", "error": "Falló «d»: no se pudo" }]));
        assert_eq!(log.rounds[&("e".into(), vec![1])].0, NodeStatus::Skipped);
        assert_eq!((&log.nodes["d"].0, &log.nodes["e"].0), (&NodeStatus::Error, &NodeStatus::Success));
    }

    #[tokio::test]
    async fn repetitions_can_go_one_inside_another() {
        // `f` pasa a repetirse por cada vuelta de `r`: `r` → `f` (otra repetición) → `g`.
        let mut workflow = flow(
            &[("r", "a,b"), ("f", "1,2"), ("g", "{{r.item}}{{f.item}}"), ("h", "{{f.results.1.texto}}")],
            &[("r", "f"), ("f", "g"), ("f", "h")],
        );
        for (i, port) in [(0, EACH), (1, EACH), (2, DONE)] {
            workflow.edges[i].source_handle = Some(port.into());
        }
        workflow.nodes[0].node_type = "repetir".into();
        workflow.nodes[1].node_type = "repetir".into();
        let log = run(workflow.clone()).await;
        assert_eq!(log.rounds[&("g".into(), vec![1, 0])].1, Some(json!({ "texto": "b1" })));
        assert_eq!(log.nodes["r"].1.as_ref().unwrap()["results"], json!([{ "texto": "a2" }, { "texto": "b2" }]));
        assert_eq!((&log.nodes["g"].0, &log.nodes["h"].0), (&NodeStatus::Success, &NodeStatus::Success));

        // Probar un nodo de dentro usa la última vuelta de cada una.
        let (ctx, (log, sink)) = (ctx(), recorder());
        execute(&workflow, &Given::default(), registry(), Arc::clone(&ctx), Arc::new(|_| {})).await.unwrap();
        execute_one(&workflow, &workflow.nodes[2], registry(), ctx, sink).await;
        assert_eq!(log.lock().unwrap().nodes["g"].1, Some(json!({ "texto": "b2" })));
    }

    #[tokio::test]
    async fn testing_a_repetition_shows_the_first_item_and_runs_nothing_else() {
        let (ctx, workflow) = (ctx(), repeated("uno,dos", "{{r.item}}"));
        for (i, expected) in [
            (0, json!({ "texto": "uno,dos" })),
            (1, json!({ "item": "uno", "index": 0, "number": 1, "total": 2 })),
            (2, json!({ "texto": "uno" })),
        ] {
            let (log, sink) = recorder();
            execute_one(&workflow, &workflow.nodes[i], registry(), Arc::clone(&ctx), sink).await;
            let log = log.lock().unwrap();
            assert_eq!((log.nodes.len(), &log.nodes[&workflow.nodes[i].id].1), (1, &Some(expected)));
        }
    }

    #[tokio::test]
    async fn a_node_cannot_be_inside_and_outside_at_once() {
        let mut workflow = repeated("x", "x");
        workflow.edges.push(serde_json::from_value(json!({ "id": "ef", "source": "e", "target": "f" })).unwrap());
        let log = run(workflow).await;
        let error = log.finished[0].1.clone().unwrap();
        assert!(error.contains("«f» está dentro de «r»") && error.contains("de «r», que queda fuera"), "{error}");
        assert!(log.nodes.values().all(|(status, _)| *status == NodeStatus::Skipped));
    }

    #[tokio::test]
    async fn each_tool_runs_only_its_branch_with_what_it_is_given() {
        // De `r` cuelgan dos herramientas: `d`, que sigue por `e`, y `g`. `f` va al terminar.
        let mut workflow = flow(
            &[("r", "d:uno,g:falla,d:dos"), ("d", "{{r.dato}}"), ("e", "{{d.texto}}, {{r.dato}}"), ("g", "{{r.otro}}"), ("f", "{{r.items}}")],
            &[("r", "d"), ("d", "e"), ("r", "g"), ("r", "f")],
        );
        workflow.nodes[0].node_type = "ayudante".into();
        for (i, port) in [(0, EACH), (2, EACH), (3, DONE)] {
            workflow.edges[i].source_handle = Some(port.into());
        }
        let log = run(workflow).await;
        let left = log.nodes["r"].1.clone().unwrap();
        assert_eq!(left["params"], json!([
            { "dato": { "type": "string", "description": "Se usa en «Texto» de «d», «Texto» de «e»" } },
            { "otro": { "type": "string", "description": "Se usa en «Texto» de «g»" } },
        ]));
        let items = json!([{ "texto": "uno, uno" }, "Falló «g»: no se pudo", { "texto": "dos, dos" }]);
        assert_eq!(left["items"], items, "y no se vuelve a repetir por cada uno de los items que devuelve");
        assert_eq!(log.nodes["f"].1, Some(json!({ "texto": items.to_string() })));
        assert!(!log.rounds.contains_key(&("g".into(), vec![0])) && !log.rounds.contains_key(&("d".into(), vec![1])));
        assert_eq!(["r", "d", "e", "g", "f"].map(|id| log.nodes[id].0.clone()), {
            use NodeStatus::{Error, Success};
            [Success, Success, Success, Error, Success]
        });
    }

    #[tokio::test]
    async fn a_node_can_bring_its_own_tools() {
        // `c` trae «leer» y «borrar», y detrás de las dos va `d`.
        let mut workflow = flow(&[("r", "c_borrar:7"), ("c", "hola"), ("d", "{{c.texto.tool}} {{r.x}}")], &[("r", "c"), ("c", "d")]);
        workflow.edges[0].source_handle = Some(EACH.into());
        (workflow.nodes[0].node_type, workflow.nodes[1].node_type) = ("ayudante".into(), "caja".into());
        let log = run(workflow).await;
        assert_eq!(log.rounds[&("c".into(), vec![0])].1, Some(json!({ "texto": { "tool": "borrar", "input": { "x": "7" } } })));
        assert_eq!(log.nodes["r"].1.as_ref().unwrap()["items"], json!([{ "texto": "borrar 7" }]));
    }

    #[tokio::test]
    async fn cancelling_in_the_middle_of_a_round_closes_everything() {
        let (log, sink) = recorder();
        let workflow = repeated("x,y", "espera");
        let task = tokio::spawn(async move { execute(&workflow, &Given::default(), registry(), ctx(), sink).await });
        let until = |ready: fn(&Log) -> bool| {
            let log = Arc::clone(&log);
            tokio::time::timeout(Duration::from_secs(5), async move {
                while !ready(&log.lock().unwrap()) {
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
            })
        };
        until(|log| log.rounds.contains_key(&("d".into(), vec![0]))).await.unwrap();
        task.abort();
        until(|log| !log.finished.is_empty()).await.expect("cancelar no avisó");
        let log = log.lock().unwrap();
        assert_eq!(log.finished, [(NodeStatus::Cancelled, None)]);
        assert!(["r", "d", "e", "f"].iter().all(|id| log.nodes[*id].0 == NodeStatus::Cancelled));
        assert!(log.rounds.values().all(|(status, _)| *status == NodeStatus::Cancelled));
    }
}
