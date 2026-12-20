//! Los nodos por los que empieza un flujo. Cuando uno salta, se ejecuta lo que cuelga de él.

use async_trait::async_trait;
use serde_json::{json, Value};

use crate::engine::context::ExecutionContext;
use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Field, NodeSpec, START};
use crate::models::workflow::{MANUAL, SCHEDULE};

/// Un disparador ya hizo su trabajo cuando el flujo empieza: solo cuenta a qué hora fue y con qué datos.
pub struct TriggerPlugin(pub fn() -> NodeSpec);

pub fn manual() -> NodeSpec {
    NodeSpec {
        node_type: MANUAL,
        label: "Manual",
        description: "Empieza cuando pulsas «Ejecutar».",
        icon: "Hand",
        ..base()
    }
}

pub fn schedule() -> NodeSpec {
    NodeSpec {
        node_type: SCHEDULE,
        label: "Horario",
        description: "Empieza solo, a las horas que digas.",
        icon: "Clock",
        summary: &["expression"],
        fields: vec![
            Field::custom("expression", "Expresión cron", "cron", "0 * * * *")
                .required()
                .help("Cinco campos: minuto, hora, día del mes, mes y día de la semana."),
            Field::custom("timezone", "Zona horaria", "timezone", ""),
            Field::toggle("catchUp", "Recuperar si se perdió", false)
                .help("Si Flux estaba cerrado a su hora, lo ejecuta al abrirlo. Una sola vez, aunque se perdieran varias."),
            Field::date_time("startsAt", "Empieza").placeholder("Desde ahora").section("Límites"),
            Field::date_time("expiresAt", "Termina").placeholder("Nunca"),
            Field::number("maxRuns", "Máximo de ejecuciones", 0).help("0 es sin límite."),
        ],
        ..base()
    }
}

pub fn base() -> NodeSpec {
    NodeSpec { color: "#10b981", category: START, trigger: true, ..Default::default() }
}

/// Lo que deja un disparador: a qué hora empezó y con qué datos, además de lo suyo.
pub fn started(ctx: &ExecutionContext, mut result: Value) -> Value {
    result["startedAt"] = json!(chrono::Local::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, false));
    let inputs = ctx.inputs();
    if !inputs.is_empty() {
        result["input"] = inputs.into();
    }
    result
}

#[async_trait]
impl NodePlugin for TriggerPlugin {
    fn spec(&self) -> NodeSpec {
        (self.0)()
    }

    async fn execute(&self, call: Call<'_>) -> Result<Output, Failure> {
        Ok(started(call.ctx, json!({})).into())
    }
}
