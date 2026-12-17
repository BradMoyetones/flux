//! Deja pasar un tiempo antes de seguir.

use std::time::Duration;

use async_trait::async_trait;
use serde_json::json;

use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Field, NodeSpec, LOGIC};

pub struct WaitPlugin;

pub fn spec() -> NodeSpec {
    NodeSpec {
        node_type: "wait",
        label: "Esperar",
        description: "Deja pasar un tiempo antes de seguir.",
        icon: "Timer",
        color: "#64748b",
        category: LOGIC,
        summary: &["amount", "unit"],
        fields: vec![
            Field::number("amount", "Cuánto", 5),
            Field::select("unit", "Unidad", &[("seconds", "Segundos"), ("minutes", "Minutos"), ("hours", "Horas")])
                .help("Mientras espera, el flujo sigue en marcha y no empieza otra ejecución programada."),
        ],
        ..Default::default()
    }
}

#[async_trait]
impl NodePlugin for WaitPlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    async fn execute(&self, Call { config, .. }: Call<'_>) -> Result<Output, Failure> {
        let unit = match config["unit"].as_str() {
            Some("hours") => 3600.0,
            Some("minutes") => 60.0,
            _ => 1.0,
        };
        let seconds = config["amount"].as_f64().unwrap_or(0.0) * unit;
        let time = Duration::try_from_secs_f64(seconds).map_err(|_| Failure::permanent("El tiempo de espera no es válido"))?;
        tokio::time::sleep(time).await;
        Ok(json!({ "seconds": seconds }).into())
    }
}
