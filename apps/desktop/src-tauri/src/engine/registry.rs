use serde_json::Value;

use super::context::ExecutionContext;
use super::spec::NodeSpec;

#[async_trait::async_trait]
pub trait NodePlugin: Send + Sync {
    fn spec(&self) -> NodeSpec;

    /// `config` llega con los `{{ }}` resueltos, los valores por defecto puestos y sin los
    /// campos que no se aplican (ver `resolve_config`).
    async fn execute(&self, ctx: &ExecutionContext, config: &Value) -> Result<Value, String>;
}

/// Los nodos disponibles, en el orden en que se ofrecen.
#[derive(Default)]
pub struct PluginRegistry {
    nodes: Vec<(NodeSpec, Box<dyn NodePlugin>)>,
}

impl PluginRegistry {
    pub fn register(&mut self, plugin: impl NodePlugin + 'static) {
        self.nodes.push((plugin.spec(), Box::new(plugin)));
    }

    pub fn get(&self, node_type: &str) -> Option<(&NodeSpec, &dyn NodePlugin)> {
        self.nodes.iter().find(|(spec, _)| spec.node_type == node_type).map(|(spec, plugin)| (spec, plugin.as_ref()))
    }

    pub fn specs(&self) -> Vec<NodeSpec> {
        self.nodes.iter().map(|(spec, _)| spec.clone()).collect()
    }
}
