use std::collections::HashSet;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use super::node_versions;
use crate::errors::AppError;

/// Versión del formato `.flux` que escribe esta app. Un archivo sin versión es la 0.
pub const SCHEMA_VERSION: u64 = 3;

/// `MIGRATIONS[n]` lleva un archivo de la versión `n` a la `n + 1`.
const MIGRATIONS: [fn(&mut Value); SCHEMA_VERSION as usize] = [v0_to_v1, v1_to_v2, v2_to_v3];

/// El tipo del nodo que lanza el flujo a mano.
pub const MANUAL: &str = "manual";

/// El tipo del nodo que lanza el flujo a unas horas.
pub const SCHEDULE: &str = "schedule";
pub const FOLDER: &str = "folder";
pub const MESSAGE: &str = "whatsapp_message";
pub const WEBHOOK: &str = "webhook";

/// El id que recibe el horario de un flujo anterior a la v3. Es fijo: el archivo se vuelve a
/// convertir cada vez que se abre, hasta que se guarda.
pub const MIGRATED_SCHEDULE: &str = "trigger";

fn current_version() -> u64 {
    SCHEMA_VERSION
}

fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

#[derive(Debug, Serialize, Deserialize, Clone, Default, PartialEq)]
pub struct WorkflowMetadata {
    pub last_execution: Option<String>,
    pub total_executions: u64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Workflow {
    #[serde(rename = "schemaVersion", default = "current_version")]
    pub schema_version: u64,
    #[serde(default = "new_id")]
    pub id: String,
    #[serde(default)]
    pub name: String,
    pub description: Option<String>,
    pub path: Option<String>,
    #[serde(default)]
    pub metadata: Option<WorkflowMetadata>,
    /// Lo que el flujo pide al empezar.
    #[serde(default)]
    pub inputs: Vec<FlowInput>,
    #[serde(default)]
    pub overlap: Overlap,
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
    /// Las notas y los grupos del lienzo. Solo los usa el editor, que sabe lo que llevan.
    #[serde(default)]
    pub notes: Vec<Value>,
}

/// Qué pasa al lanzar un flujo que ya está en marcha.
#[derive(Debug, Serialize, Deserialize, Clone, Copy, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Overlap {
    /// Espera a que termine.
    Queue,
    /// Corren a la vez.
    Parallel,
    /// No se lanza.
    #[default]
    #[serde(other)]
    Skip,
}

/// Los valores que da quien lanza un flujo, por la clave de cada dato.
#[derive(Debug, Deserialize, Clone, Default)]
#[serde(transparent)]
pub struct Given {
    values: Map<String, Value>,
    /// Son datos, no algo escrito para Flux: un `{{ }}` que traigan no se interpreta. Si no, quien
    /// los manda podría leer las variables.
    #[serde(skip)]
    literal: bool,
}

impl Given {
    pub fn literal(values: Map<String, Value>) -> Self {
        Self { values, literal: true }
    }

    fn get(&self, key: &str) -> Option<&Value> {
        self.values.get(key).filter(|v| !v.is_null())
    }
}

impl From<Map<String, Value>> for Given {
    fn from(values: Map<String, Value>) -> Self {
        Self { values, literal: false }
    }
}

/// Un dato que el flujo pide al empezar. Los nodos lo leen con `{{input.clave}}`.
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct FlowInput {
    pub key: String,
    #[serde(rename = "type", default)]
    pub kind: InputKind,
    /// Lo que vale si quien lanza el flujo no da otro. Puede llevar expresiones.
    #[serde(default)]
    pub default: Value,
}

#[derive(Debug, Serialize, Deserialize, Clone, Copy, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum InputKind {
    #[default]
    Text,
    Number,
    Toggle,
}

impl FlowInput {
    pub fn value<'a>(&'a self, given: &'a Given) -> &'a Value {
        given.get(&self.key).unwrap_or(&self.default)
    }

    /// ¿Hay que resolver las expresiones de su valor?
    pub fn is_template(&self, given: &Given) -> bool {
        !given.literal || given.get(&self.key).is_none()
    }

    /// Un texto puede ir vacío; un número no.
    pub fn is_missing(&self, given: &Given) -> bool {
        let value = self.value(given);
        self.kind == InputKind::Number && value.as_str().map_or(value.is_null(), |text| text.trim().is_empty())
    }

    pub fn missing_error(&self) -> String {
        format!("Falta un valor para el dato de entrada «{}»", self.key)
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct XYPosition {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Node {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(rename = "type")]
    pub node_type: String, // e.g., "http", "whatsapp", "excel"
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub config: Value,
    /// Reintentos y qué hacer si falla (`spec::settings_for`).
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub settings: Value,
    pub position: Option<XYPosition>,
    /// La de su tipo con la que se guardó (`node_versions`). Uno recién añadido no la trae.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<u64>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Edge {
    pub id: String,
    pub source: String, // source Node ID
    pub target: String, // target Node ID
    #[serde(rename = "sourceHandle")]
    pub source_handle: Option<String>,
    #[serde(rename = "targetHandle")]
    pub target_handle: Option<String>,
    /// Por qué lado sale y entra la línea, si se eligió a mano. Solo lo usa el editor.
    #[serde(rename = "fromSide")]
    pub from_side: Option<String>,
    #[serde(rename = "toSide")]
    pub to_side: Option<String>,
}

/// v1: las salidas pasan a camelCase y todos los nodos tienen nombre.
fn v0_to_v1(file: &mut Value) {
    for edge in file["edges"].as_array_mut().into_iter().flatten().filter_map(Value::as_object_mut) {
        for (old, new) in [("source_handle", "sourceHandle"), ("target_handle", "targetHandle")] {
            if let Some(handle) = edge.remove(old) {
                edge.entry(new).or_insert(handle);
            }
        }
    }
    for (i, node) in file["nodes"].as_array_mut().into_iter().flatten().enumerate() {
        if let Some(node) = node.as_object_mut() {
            if node.get("name").and_then(Value::as_str).unwrap_or_default().is_empty() {
                node.insert("name".into(), json!(format!("node_{}", i + 1)));
            }
        }
    }
}

/// v2: en el nodo HTTP las listas conservan el orden y los repetidos, el cuerpo se elige
/// por tipo y los reintentos pasan a los ajustes comunes. Los nodos que ya existían siguen
/// dando por buena una respuesta 4xx o 5xx; los nuevos no.
fn v1_to_v2(file: &mut Value) {
    for node in file["nodes"].as_array_mut().into_iter().flatten().filter(|n| n["type"] == "http") {
        let Some(config) = node["config"].as_object_mut() else { continue };

        for key in ["headers", "queryParams", "bodyParams"] {
            if let Some(Value::Object(pairs)) = config.get(key) {
                let rows = pairs.iter().map(|(k, v)| json!({ "key": k, "value": v, "enabled": true })).collect();
                config.insert(key.into(), Value::Array(rows));
            }
        }

        let has_body = config.get("body").and_then(Value::as_str).is_some_and(|b| !b.is_empty());
        let body_type = match config.get("contentType").and_then(Value::as_str) {
            _ if config.get("method") == Some(&json!("DELETE")) => "none",
            None | Some("application/json") => "json",
            Some("application/x-www-form-urlencoded") => "form",
            Some("multipart/form-data") if !has_body => "multipart",
            Some(_) => "text",
        };
        if body_type != "text" {
            config.remove("contentType");
        }
        config.insert("bodyType".into(), json!(body_type));
        config.entry("persistCookies").or_insert(json!(false));
        config.insert("failOnStatus".into(), json!(false));

        let retries = config.remove("retryCount").unwrap_or(json!(0));
        let delay = config.remove("retryDelayMs").unwrap_or(json!(1000));
        node["settings"] = json!({ "retries": retries, "retryDelayMs": delay });
    }
}

/// v3: cuándo se ejecuta un flujo pasa a ser un nodo. El horario que tenía queda delante de los
/// nodos por los que empezaba. Uno manual sigue igual: sin disparadores se ejecuta entero.
fn v2_to_v3(file: &mut Value) {
    let Some(trigger) = file.as_object_mut().and_then(|f| f.remove("trigger")) else { return };
    if trigger["type"] != "cron" {
        return;
    }
    let nodes = file["nodes"].as_array().cloned().unwrap_or_default();
    let exists = |id: &Value| nodes.iter().any(|n| n["id"] == *id);
    let Some(edges) = file["edges"].as_array_mut() else { return };
    let first: Vec<&Value> = nodes
        .iter()
        .filter(|n| !edges.iter().any(|e| e["target"] == n["id"] && exists(&e["source"])))
        .collect();
    for node in &first {
        edges.push(json!({
            "id": format!("{MIGRATED_SCHEDULE}-{}", node["id"].as_str().unwrap_or_default()),
            "source": MIGRATED_SCHEDULE,
            "target": node["id"],
        }));
    }

    let along = |axis: &str| first.iter().map(|n| n["position"][axis].as_f64().unwrap_or(0.0)).collect::<Vec<_>>();
    let x = along("x").into_iter().reduce(f64::min).map_or(0.0, |x| x - 272.0);
    let y = along("y").iter().sum::<f64>() / first.len().max(1) as f64;
    let name = ["horario".to_string()]
        .into_iter()
        .chain((2..).map(|n| format!("horario_{n}")))
        .find(|name| !nodes.iter().any(|n| n["name"] == *name));
    let text = |key: &str| trigger[key].as_str().unwrap_or_default();
    let schedule = json!({
        "id": MIGRATED_SCHEDULE, "type": SCHEDULE, "name": name, "label": "Horario",
        "position": { "x": x, "y": y.round() },
        "config": {
            "expression": text("expression"), "timezone": text("timezone"),
            "startsAt": text("starts_at"), "expiresAt": text("expires_at"),
            "maxRuns": trigger["max_runs"].as_u64().unwrap_or(0),
        },
    });
    if let Some(nodes) = file["nodes"].as_array_mut() {
        nodes.insert(0, schedule);
    }
}

/// Lleva el contenido de un `.flux` a la versión actual.
fn migrate(file: &mut Value) -> Result<(), AppError> {
    if !file.is_object() {
        return Err(AppError::InvalidConfig("El archivo no contiene un flujo".into()));
    }
    let version = file["schemaVersion"].as_u64().unwrap_or(0);
    if version > SCHEMA_VERSION {
        return Err(AppError::InvalidConfig(
            "Este flujo se guardó con una versión más nueva de Flux. Actualiza la app para abrirlo.".into(),
        ));
    }
    for step in &MIGRATIONS[version as usize..] {
        step(file);
    }
    file["schemaVersion"] = json!(SCHEMA_VERSION);
    for node in file["nodes"].as_array_mut().into_iter().flatten() {
        node_versions::upgrade(node)?;
    }
    Ok(())
}

/// Saca `file[key]` y descarta lo que no se puede leer, anotándolo en `problems`.
fn take_readable<T: DeserializeOwned>(file: &mut Value, key: &str, what: &str, problems: &mut Vec<String>) -> Vec<T> {
    let Value::Array(items) = file[key].take() else {
        problems.push(format!("No se pudo leer la lista de {what}s"));
        return Vec::new();
    };
    items
        .into_iter()
        .filter_map(|item| {
            let label = item["label"].as_str().or(item["key"].as_str()).or(item["id"].as_str()).unwrap_or("sin nombre").to_string();
            serde_json::from_value(item)
                .map_err(|e| problems.push(format!("No se pudo leer el {what} «{label}»: {e}")))
                .ok()
        })
        .collect()
}

impl Workflow {
    /// Lee un flujo guardado por cualquier versión de la app. Lo que esté dañado se
    /// deja fuera y se describe en la lista, para poder abrir el resto.
    pub fn from_saved(mut file: Value) -> Result<(Self, Vec<String>), AppError> {
        migrate(&mut file)?;
        let mut problems = Vec::new();

        let mut nodes: Vec<Node> = take_readable(&mut file, "nodes", "nodo", &mut problems);
        let mut ids = HashSet::new();
        nodes.retain(|n| {
            let first = ids.insert(n.id.clone());
            if !first {
                problems.push(format!("El nodo «{}» está repetido", n.label));
            }
            first
        });
        let mut edges: Vec<Edge> = take_readable(&mut file, "edges", "enlace", &mut problems);
        // Una conexión con un nodo que ya no existe no se ve en el editor: no es un daño.
        edges.retain(|e| ids.contains(&e.source) && ids.contains(&e.target));

        let inputs = match &file["inputs"] {
            Value::Null => Vec::new(),
            _ => take_readable(&mut file, "inputs", "dato", &mut problems),
        };

        if !file["notes"].is_array() {
            file["notes"] = json!([]);
        }

        for key in ["nodes", "edges", "inputs"] {
            file[key] = json!([]);
        }
        let workflow = Self { nodes, edges, inputs, ..serde_json::from_value(file)? };
        Ok((workflow, problems))
    }

    /// Por dónde empieza cuando lo lanza otro flujo: por su «Manual» o, si no tiene, por su primer
    /// disparador. Sin ninguno se ejecuta entero.
    pub fn entry(&self, is_trigger: impl Fn(&str) -> bool) -> Option<&str> {
        let manual = self.nodes.iter().find(|n| n.node_type == MANUAL);
        manual.or_else(|| self.nodes.iter().find(|n| is_trigger(&n.node_type))).map(|n| n.id.as_str())
    }

    /// Solo ese nodo y lo que cuelga de él. `None` si no está en el flujo.
    pub fn starting_at(&self, id: &str) -> Option<Self> {
        let mut reached = HashSet::from([self.nodes.iter().find(|n| n.id == id)?.id.as_str()]);
        while let Some(edge) =
            self.edges.iter().find(|e| reached.contains(e.source.as_str()) && !reached.contains(e.target.as_str()))
        {
            reached.insert(&edge.target);
        }
        let nodes = self.nodes.iter().filter(|n| reached.contains(n.id.as_str())).cloned().collect();
        let edges = self.edges.iter().filter(|e| reached.contains(e.source.as_str())).cloned().collect();
        Some(Self { nodes, edges, ..self.clone() })
    }

    /// Contenido que se escribe en el `.flux`. De lo que ya hay en `disk` conserva las
    /// estadísticas, que las lleva el backend, y los campos que esta versión no conoce.
    pub fn to_saved(&self, disk: Option<Value>) -> Result<Value, AppError> {
        // Lo que llega del editor ya está en la versión actual de cada tipo, aunque sea nuevo.
        let nodes = self
            .nodes
            .iter()
            .map(|n| Node { version: Some(n.version.unwrap_or_else(|| node_versions::current(&n.node_type))), ..n.clone() })
            .collect();
        let mut file =
            serde_json::to_value(Self { schema_version: SCHEMA_VERSION, metadata: None, nodes, ..self.clone() })?;
        let mut disk = disk.unwrap_or_else(|| json!({}));
        migrate(&mut disk)?;

        let metadata = disk["metadata"].take();
        for key in ["nodes", "edges"] {
            for item in file[key].as_array_mut().into_iter().flatten() {
                let saved = disk[key].as_array().into_iter().flatten().find(|d| d["id"] == item["id"]);
                keep_unknown(item, saved.and_then(Value::as_object));
            }
        }
        keep_unknown(&mut file, disk.as_object());

        if let Some(file) = file.as_object_mut() {
            // La ruta absoluta es un dato de ejecución: el archivo debe ser portable.
            file.remove("path");
            file.insert("metadata".into(), metadata);
            if file["metadata"].is_null() {
                file.remove("metadata");
            }
        }
        Ok(file)
    }
}

fn keep_unknown(item: &mut Value, saved: Option<&Map<String, Value>>) {
    if let (Some(item), Some(saved)) = (item.as_object_mut(), saved) {
        for (key, value) in saved {
            item.entry(key).or_insert_with(|| value.clone());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edge_handles_survive_a_round_trip() {
        let edge: Edge = serde_json::from_str(
            r#"{"id":"e","source":"a","target":"b","sourceHandle":"true","targetHandle":"in","fromSide":"bottom"}"#,
        )
        .unwrap();
        let saved = serde_json::to_value(&edge).unwrap();
        assert_eq!(saved["sourceHandle"], "true");
        assert_eq!(saved["targetHandle"], "in");
        assert_eq!(saved["fromSide"], "bottom");
        // Sin elegir va como `null`: si no, al guardar volvería el lado que había en el disco.
        assert!(saved.as_object().unwrap().contains_key("toSide"));
    }

    /// Como los guardaba la v2.2.2.
    fn old_file() -> Value {
        json!({
            "id": "w", "name": "Visitas", "description": null,
            "metadata": { "last_execution": null, "total_executions": 7 },
            "trigger": { "type": "cron", "expression": "0 8 * * *" },
            "nodes": [
                { "id": "a", "type": "http", "label": "Login", "config": { "url": "https://a.test" }, "position": { "x": 1.0, "y": 2.0 } },
                { "id": "b", "name": "aviso", "type": "whatsapp", "label": "Avisar", "config": {} },
            ],
            "edges": [{ "id": "e", "source": "a", "target": "b", "source_handle": "true", "target_handle": null }],
        })
    }

    #[test]
    fn files_from_older_versions_open_complete() {
        let (flow, problems) = Workflow::from_saved(old_file()).unwrap();
        assert!(problems.is_empty(), "{problems:?}");
        assert_eq!(flow.schema_version, SCHEMA_VERSION);
        assert_eq!(flow.nodes[1].name, "node_1");
        assert_eq!(flow.nodes[2].name, "aviso");
        assert_eq!(flow.edges[0].source_handle.as_deref(), Some("true"));
    }

    #[test]
    fn the_schedule_of_older_files_becomes_a_node_before_the_first_ones() {
        let mut file = old_file();
        file["trigger"] = json!({ "type": "cron", "expression": "0 8 * * *", "timezone": null, "expires_at": "2030-01-01T00:00", "max_runs": 5 });
        file["nodes"].as_array_mut().unwrap().push(json!({ "id": "c", "name": "horario", "type": "wait", "position": { "x": 100, "y": 101 } }));
        let (flow, _) = Workflow::from_saved(file.clone()).unwrap();
        let schedule = &flow.nodes[0];
        assert_eq!((schedule.node_type.as_str(), schedule.name.as_str()), (SCHEDULE, "horario_2"));
        assert_eq!(schedule.config, json!({
            "expression": "0 8 * * *", "timezone": "", "startsAt": "", "expiresAt": "2030-01-01T00:00", "maxRuns": 5,
        }));
        let position = schedule.position.as_ref().unwrap();
        assert_eq!((position.x, position.y), (-271.0, 52.0));
        // Solo delante de los que no dependían de otro.
        let targets: Vec<_> = flow.edges.iter().filter(|e| e.source == schedule.id).map(|e| e.target.as_str()).collect();
        assert_eq!(targets, ["a", "c"]);
        // Al guardar encima del archivo antiguo, el horario de antes no vuelve.
        assert!(flow.to_saved(Some(file.clone())).unwrap().get("trigger").is_none());

        file["trigger"] = json!({ "type": "manual" });
        assert_eq!(Workflow::from_saved(file).unwrap().0.nodes.len(), 3);
    }

    #[test]
    fn a_run_only_takes_what_hangs_from_its_trigger() {
        let node = |id: &str| json!({ "id": id, "type": "wait" });
        let edge = |a: &str, b: &str| json!({ "id": format!("{a}{b}"), "source": a, "target": b });
        let (flow, _) = Workflow::from_saved(json!({
            "schemaVersion": SCHEMA_VERSION,
            "nodes": (["t", "u", "a", "b", "suelto"].map(node)),
            "edges": [edge("a", "b"), edge("t", "a"), edge("u", "b")],
        }))
        .unwrap();
        let from_t = flow.starting_at("t").unwrap();
        assert_eq!(from_t.nodes.iter().map(|n| n.id.as_str()).collect::<Vec<_>>(), ["t", "a", "b"]);
        assert_eq!(from_t.edges.len(), 2, "lo que llega desde el otro disparador no se espera");
        assert_eq!(flow.starting_at("u").unwrap().nodes.len(), 2);
        assert!(flow.starting_at("nadie").is_none());
    }

    #[test]
    fn http_nodes_from_before_v2_keep_behaving_the_same() {
        let mut file = old_file();
        file["nodes"] = json!([
            { "id": "a", "type": "http", "label": "Login", "config": {
                "method": "POST", "contentType": "application/x-www-form-urlencoded", "bodyParams": { "user": "ana" },
                "persistCookies": true, "retryCount": 2, "retryDelayMs": 500 } },
            { "id": "b", "type": "http", "label": "Aviso", "config": { "method": "POST", "contentType": "text/xml", "body": "<a/>" } },
            { "id": "c", "type": "whatsapp", "label": "WA", "config": { "message": "hola" } },
        ]);
        file["edges"] = json!([]);
        file["trigger"] = json!({ "type": "manual" });
        let (flow, problems) = Workflow::from_saved(file).unwrap();
        assert!(problems.is_empty(), "{problems:?}");
        assert_eq!(flow.nodes[0].config, json!({
            "method": "POST", "bodyType": "form", "bodyParams": [{ "key": "user", "value": "ana", "enabled": true }],
            "persistCookies": true, "failOnStatus": false,
        }));
        assert_eq!(flow.nodes[0].settings, json!({ "retries": 2, "retryDelayMs": 500 }));
        assert_eq!(flow.nodes[1].config["bodyType"], "text");
        assert_eq!(flow.nodes[1].config["contentType"], "text/xml");
        assert_eq!(flow.nodes[1].config["persistCookies"], false);
        assert_eq!(flow.nodes[2].config, json!({ "message": "hola" }));
    }

    #[test]
    fn a_newer_file_is_rejected_instead_of_losing_data() {
        let mut file = old_file();
        file["schemaVersion"] = json!(SCHEMA_VERSION + 1);
        let error = Workflow::from_saved(file.clone()).unwrap_err().to_string();
        assert!(error.contains("más nueva"), "{error}");
        let (flow, _) = Workflow::from_saved(old_file()).unwrap();
        assert!(flow.to_saved(Some(file)).is_err());
    }

    #[test]
    fn an_unreadable_input_does_not_drop_the_others() {
        let inputs = json!([{ "key": "bien", "type": "toggle" }, { "key": "mal", "type": "otro" }]);
        let (flow, problems) = Workflow::from_saved(json!({ "schemaVersion": 3, "nodes": [], "edges": [], "inputs": inputs })).unwrap();
        assert_eq!((flow.inputs.len(), flow.inputs[0].kind), (1, InputKind::Toggle));
        assert!(problems.len() == 1 && problems[0].contains("mal"), "{problems:?}");
    }

    #[test]
    fn damaged_parts_are_left_out_and_reported() {
        let mut file = old_file();
        file["trigger"] = json!({ "type": "manual" });
        file["nodes"].as_array_mut().unwrap().push(json!({ "id": "c", "label": "Roto" }));
        file["edges"].as_array_mut().unwrap().push(json!({ "id": "f", "source": "b", "target": "c" }));

        let (flow, problems) = Workflow::from_saved(file).unwrap();
        assert_eq!(flow.nodes.len(), 2);
        assert_eq!(flow.edges.len(), 1, "la conexión con el nodo roto también se va");
        assert_eq!(problems.len(), 1, "{problems:?}");
        assert!(problems[0].contains("Roto"));
        assert!(Workflow::from_saved(json!([])).is_err());
    }

    #[test]
    fn saving_keeps_statistics_and_unknown_fields() {
        let mut disk = old_file();
        disk["color"] = json!("azul");
        disk["trigger"] = json!({ "type": "manual" });
        disk["nodes"][0]["notes"] = json!("no tocar");
        let (mut flow, _) = Workflow::from_saved(disk.clone()).unwrap();
        flow.path = Some("/ws/a.flux".into());
        flow.metadata = None;
        flow.nodes[0].config = json!({});

        let saved = flow.to_saved(Some(disk)).unwrap();
        assert_eq!(saved["schemaVersion"], SCHEMA_VERSION);
        assert_eq!(saved["metadata"]["total_executions"], 7);
        assert_eq!(saved["color"], "azul");
        assert_eq!(saved["nodes"][0]["notes"], "no tocar");
        assert_eq!(saved["nodes"][0]["config"], json!({}), "lo que el usuario borra no vuelve");
        assert!(saved.get("path").is_none());
        assert!(saved["edges"][0].get("source_handle").is_none());
    }

    #[test]
    fn the_canvas_notes_and_the_overlap_survive_a_round_trip() {
        let mut file = old_file();
        file["overlap"] = json!("queue");
        file["notes"] = json!([{ "id": "n", "kind": "group", "text": "Avisos", "delFuturo": 1 }]);
        let (mut flow, problems) = Workflow::from_saved(file.clone()).unwrap();
        assert!(problems.is_empty() && flow.overlap == Overlap::Queue);
        assert_eq!(flow.to_saved(None).unwrap()["notes"], file["notes"]);

        // Quitarlos también se guarda: no vuelven desde lo que había en el disco.
        (flow.overlap, flow.notes) = (Overlap::Skip, vec![]);
        let saved = flow.to_saved(Some(file)).unwrap();
        assert_eq!((&saved["overlap"], &saved["notes"]), (&json!("skip"), &json!([])));
    }

    #[test]
    fn another_flow_starts_it_by_its_manual_trigger_if_it_has_one() {
        let flow = |types: &[&str]| -> Workflow {
            let nodes: Vec<_> = types.iter().map(|t| json!({ "id": t, "type": t })).collect();
            serde_json::from_value(json!({ "nodes": nodes, "edges": [] })).unwrap()
        };
        let is_trigger = |node_type: &str| [MANUAL, SCHEDULE].contains(&node_type);
        assert_eq!(flow(&["http", SCHEDULE, MANUAL]).entry(is_trigger), Some(MANUAL));
        assert_eq!(flow(&["http", SCHEDULE]).entry(is_trigger), Some(SCHEDULE));
        assert_eq!(flow(&["http"]).entry(is_trigger), None);
    }

    #[test]
    fn every_node_is_saved_with_the_version_of_its_type() {
        let (mut flow, _) = Workflow::from_saved(old_file()).unwrap();
        assert!(flow.nodes.iter().all(|n| n.version == Some(node_versions::current(&n.node_type))));

        // Uno recién añadido en el editor llega sin versión: es de la actual.
        let new: Node = serde_json::from_value(json!({ "id": "c", "type": "wait" })).unwrap();
        flow.nodes.push(new);
        let saved = flow.to_saved(None).unwrap();
        let current = |n: &Value| json!(node_versions::current(n["type"].as_str().unwrap()));
        assert!(saved["nodes"].as_array().unwrap().iter().all(|n| n["version"] == current(n)), "{saved}");
    }

    #[test]
    fn a_node_saved_by_a_newer_app_keeps_the_flow_closed() {
        let mut file = old_file();
        file["nodes"][1]["version"] = json!(99);
        let error = Workflow::from_saved(file).unwrap_err().to_string();
        assert!(error.contains("«Avisar»") && error.contains("Actualiza"), "{error}");
    }
}
