use serde_json::{Map, Value};

use super::context::ExecutionContext;
use super::spec::{settings_for, NodeSpec};
use super::tools::Toolbox;

/// Lo que recibe un nodo al ejecutarse.
pub struct Call<'a> {
    pub ctx: &'a ExecutionContext,
    pub node_id: &'a str,
    /// Con los `{{ }}` resueltos, los valores por defecto puestos y sin los campos que no se
    /// aplican (ver `resolve_fields`).
    pub config: &'a Value,
    /// Lo que cuelga de su salida `EACH`, si tiene una (`NodeSpec::repeats`).
    pub tools: Option<&'a Toolbox>,
    /// Qué herramienta usar, `{ tool, input }`, si el nodo trae las suyas (`NodePlugin::brings_tools`)
    /// y un agente eligió una.
    pub given: Option<&'a Value>,
}

/// Una herramienta que trae un nodo.
pub struct Offer {
    pub name: String,
    pub description: String,
    /// JSON Schema de lo que recibe.
    pub input: Value,
    /// Cambia algo fuera de Flux.
    pub acts: bool,
}

/// El resultado de un nodo.
#[derive(Debug)]
pub struct Output {
    pub value: Value,
    /// Por cuál de sus salidas sigue el flujo. `None` si solo tiene una.
    pub port: Option<String>,
    /// Vale como resultado, pero antes conviene agotar los reintentos.
    pub provisional: bool,
}

impl From<Value> for Output {
    fn from(value: Value) -> Self {
        Self { value, port: None, provisional: false }
    }
}

/// Por qué falló un nodo.
#[derive(Debug)]
pub struct Failure {
    pub message: String,
    /// Lo que se obtuvo a pesar del fallo, como el cuerpo de una respuesta 404.
    pub output: Option<Value>,
    /// Repetirlo daría lo mismo.
    pub permanent: bool,
}

impl From<String> for Failure {
    fn from(message: String) -> Self {
        Self { message, output: None, permanent: false }
    }
}

impl Failure {
    pub fn permanent(message: impl Into<String>) -> Self {
        Self { permanent: true, ..message.into().into() }
    }
}

#[async_trait::async_trait]
pub trait NodePlugin: Send + Sync {
    fn spec(&self) -> NodeSpec;

    async fn execute(&self, call: Call<'_>) -> Result<Output, Failure>;

    /// ¿Con esta configuración, sin resolver, cambia algo fuera de Flux? Un agente pide permiso antes.
    fn acts(&self, _config: &Value) -> bool {
        self.spec().external
    }

    /// Conectado a un agente, ¿le da varias herramientas en vez de ser una?
    fn brings_tools(&self, _config: &Value) -> bool {
        false
    }

    /// ¿Puede usarlo un agente con esta configuración? Si no, por qué.
    fn for_agents(&self, _config: &Value) -> Result<(), String> {
        Ok(())
    }

    /// Las que da, con la configuración ya resuelta.
    async fn offers(&self, _config: &Value) -> Result<Vec<Offer>, String> {
        Ok(Vec::new())
    }

    /// Configuración a partir de un texto pegado, si `spec().import` lo ofrece.
    fn import(&self, _text: &str) -> Result<Value, String> {
        Err("Este nodo no se puede importar".into())
    }

    /// Lo contrario de `import`: el nodo como texto, con las `{{ }}` sin resolver. Recibe solo los
    /// campos que se aplican, con su valor inicial si faltan.
    fn export(&self, _config: &Map<String, Value>) -> Result<String, String> {
        Err("Este nodo no se puede copiar como texto".into())
    }
}

/// Los nodos disponibles, en el orden en que se ofrecen.
#[derive(Default)]
pub struct PluginRegistry {
    nodes: Vec<(NodeSpec, Box<dyn NodePlugin>)>,
}

impl PluginRegistry {
    pub fn register(&mut self, plugin: impl NodePlugin + 'static) {
        let mut spec = plugin.spec();
        spec.settings = settings_for(&spec);
        spec.version = crate::models::node_versions::current(spec.node_type);
        self.nodes.push((spec, Box::new(plugin)));
    }

    pub fn get(&self, node_type: &str) -> Option<(&NodeSpec, &dyn NodePlugin)> {
        self.nodes.iter().find(|(spec, _)| spec.node_type == node_type).map(|(spec, plugin)| (spec, plugin.as_ref()))
    }

    pub fn specs(&self) -> Vec<NodeSpec> {
        self.nodes.iter().map(|(spec, _)| spec.clone()).collect()
    }
}
