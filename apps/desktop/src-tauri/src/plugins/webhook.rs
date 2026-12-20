use std::sync::Arc;

use async_trait::async_trait;
use serde_json::Value;

use super::trigger;
use crate::engine::interpolate::to_text;
use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Field, NodeSpec};
use crate::models::workflow::WEBHOOK;
use crate::services::webhooks::Webhooks;

/// Empieza el flujo cuando llega una petición a su dirección. Servirla es cosa de `services::scheduler`.
pub struct WebhookPlugin(pub Arc<Webhooks>);

pub fn spec() -> NodeSpec {
    NodeSpec {
        node_type: WEBHOOK,
        label: "Webhook",
        description: "Empieza cuando otro programa envía una petición a su dirección. Una vez por petición.",
        icon: "Webhook",
        summary: &["method"],
        fields: vec![
            Field::custom("token", "Dirección", "webhook-url", "")
                .required()
                .help("Solo desde este equipo y con Flux abierto. Quien la conozca puede lanzar el flujo: trátala como una clave. Al ejecutarlo a mano, espera dos minutos a que llegue una petición."),
            Field::select(
                "method",
                "Método",
                &[("post", "POST"), ("get", "GET"), ("put", "PUT"), ("patch", "PATCH"), ("delete", "DELETE"), ("any", "Cualquiera")],
            ),
        ],
        ..trigger::base()
    }
}

/// La dirección y el método de un nodo.
pub fn route(config: &Value) -> Result<(String, String), String> {
    let token = to_text(&config["token"]).trim().to_string();
    // Lo que va en la ruta: letras, números y guiones, como lo genera la interfaz.
    if token.len() < 16 || !token.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("La dirección no es válida: pide una nueva en el nodo".into());
    }
    let method = config["method"].as_str().filter(|m| !m.is_empty()).unwrap_or("post").to_string();
    Ok((token, method))
}

#[async_trait]
impl NodePlugin for WebhookPlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    async fn execute(&self, Call { ctx, node_id, config, .. }: Call<'_>) -> Result<Output, Failure> {
        // La petición la deja quien lanza el flujo. A mano se espera la siguiente.
        let request = match ctx.result(node_id) {
            Some(request) => request,
            None => {
                let (token, method) = route(config)?;
                self.0.wait(&token, &method).await?
            }
        };
        Ok(trigger::started(ctx, request).into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn the_address_must_be_hard_to_guess() {
        let token = "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b";
        assert_eq!(route(&json!({ "token": token })).unwrap(), (token.into(), "post".into()));
        assert!(route(&json!({ "token": "corta" })).is_err() && route(&json!({ "token": "../../../etc/passwd/xxxxxx" })).is_err());
    }
}
