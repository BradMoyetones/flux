//! Sigue por un camino distinto según cuánto vale un dato.

use async_trait::async_trait;
use serde_json::{json, Value};

use super::condition::equal;
use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Field, NodeSpec, Port, LOGIC};

pub struct SwitchPlugin;

const OTHER: &str = "other";

pub fn spec() -> NodeSpec {
    NodeSpec {
        node_type: "switch",
        label: "Según el valor",
        description: "Sigue por un camino distinto según cuánto vale un dato.",
        icon: "Signpost",
        color: "#8b5cf6",
        category: LOGIC,
        summary: &["value"],
        outputs: &[Port { id: OTHER, label: "Otro" }],
        outputs_from: Some("cases"),
        fields: vec![
            Field::text("value", "Valor").placeholder("{{extract_1.data.value}}"),
            Field::cases("cases", "Si es igual a")
                .help("Cada uno es una salida del nodo. Si no coincide ninguno, sigue por «Otro»."),
        ],
        ..Default::default()
    }
}

#[async_trait]
impl NodePlugin for SwitchPlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    async fn execute(&self, Call { config, .. }: Call<'_>) -> Result<Output, Failure> {
        let value = config["value"].as_str().unwrap_or_default();
        let text = |case: &Value, key: &str| case[key].as_str().unwrap_or_default().trim().to_string();
        // Un caso sin rellenar no atrapa los valores vacíos: esos van a «Otro».
        let mut cases = config["cases"].as_array().into_iter().flatten().filter(|case| !text(case, "value").is_empty());
        let case = cases.find(|case| equal(value, &text(case, "value")));
        let result = json!({ "value": value, "case": case.map(|case| text(case, "value")) });
        Ok(Output { port: Some(case.map_or(OTHER.into(), |case| text(case, "id"))), ..result.into() })
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::engine::context::ExecutionContext;
    use crate::engine::interpolate::resolve_fields;

    #[tokio::test]
    async fn follows_the_first_case_that_matches_or_the_other_output() {
        let ctx = ExecutionContext::new(Arc::new(|k| Err(k.into())), Arc::new(|_| None));
        ctx.set_result("pedido", json!({ "estado": "enviado", "total": 10 }));
        let cases = json!([
            { "id": "1", "value": "nuevo" }, { "id": "2", "value": " {{pedido.estado}} " }, { "id": "3", "value": "enviado" },
            { "id": "4", "value": "10.0" }, { "id": "5", "value": "" },
        ]);
        for (value, port) in [("{{pedido.estado}}", "2"), ("nuevo", "1"), ("{{pedido.total}}", "4"), ("Nuevo", OTHER), ("", OTHER)] {
            let config = resolve_fields(&spec().fields, &json!({ "value": value, "cases": cases }), &ctx).unwrap();
            let output = SwitchPlugin.execute(Call { ctx: &ctx, node_id: "n", config: &config, tools: None, given: None }).await.unwrap();
            assert_eq!(output.port.as_deref(), Some(port), "{value}");
        }
    }
}
