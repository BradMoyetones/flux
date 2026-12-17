//! Reúne o da nombre a datos para usarlos después.

use async_trait::async_trait;
use serde_json::{Map, Value};

use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Field, NodeSpec, DATA};

pub struct AssignPlugin;

pub fn spec() -> NodeSpec {
    NodeSpec {
        node_type: "assign",
        label: "Asignar datos",
        description: "Guarda valores con un nombre para usarlos en los nodos siguientes.",
        icon: "Braces",
        color: "#06b6d4",
        category: DATA,
        fields: vec![Field::key_value("values", "Datos").help("Cada uno queda en {{este_nodo.data.nombre}}.")],
        ..Default::default()
    }
}

#[async_trait]
impl NodePlugin for AssignPlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    async fn execute(&self, Call { config, .. }: Call<'_>) -> Result<Output, Failure> {
        let rows = config["values"].as_array().into_iter().flatten();
        let values: Map<String, Value> =
            rows.filter_map(|row| Some((row["key"].as_str()?.to_string(), row["value"].clone()))).collect();
        Ok(Value::Object(values).into())
    }
}
