//! Los nodos de Google con una acción más: que un agente decida qué hacer, con las herramientas del
//! servidor MCP de cada servicio. Google exige ese camino cuando decide un modelo
//! (https://workspace.google.com/terms/ai-tools/).

use std::sync::Arc;

use async_trait::async_trait;
use serde_json::Value;

use crate::engine::registry::{Call, Failure, NodePlugin, Offer, Output};
use crate::engine::spec::{Choice, Field, FieldKind, NodeSpec};
use crate::plugins::mcp;
use crate::services::google::{Google, Service};
use crate::services::mcp::REJECTED;

const AGENT: &str = "agent";

/// Un nodo de Google que también sirve a un agente.
pub struct ForAgents<P> {
    pub node: P,
    pub google: Arc<Google>,
    pub service: Service,
}

pub fn with_agent(mut spec: NodeSpec) -> NodeSpec {
    let action = spec.fields.iter().position(|field| field.key == "action").expect("todos tienen «Acción»");
    for field in &mut spec.fields[action + 1..] {
        if !field.when.iter().any(|condition| condition.key == "action") {
            *field = field.clone().unless("action", [AGENT]);
        }
    }
    if let FieldKind::Select { options, .. } = &mut spec.fields[action].kind {
        options.push(Choice { value: AGENT, label: "Decide un agente" });
    }
    let access = Field::select("access", "Qué puede hacer", &[("read", "Solo consultar"), ("write", "Consultar y hacer cambios")])
        .when("action", [AGENT])
        .help("Conéctalo a la salida «Herramientas» de un agente. Con «Probar» ves las que recibe.");
    spec.fields.insert(action + 1, access);
    spec
}

impl<P> ForAgents<P> {
    fn explain(&self, error: String) -> String {
        if !error.contains(REJECTED) {
            return error;
        }
        let name = self.service.name();
        format!("Google no deja que un agente use {name} con tu app. En Google Cloud, abre tu cliente y marca «Use this client for an AI-powered agent», y activa la API «{name} MCP»")
    }
}

#[async_trait]
impl<P: NodePlugin> NodePlugin for ForAgents<P> {
    fn spec(&self) -> NodeSpec {
        with_agent(self.node.spec())
    }

    fn acts(&self, config: &Value) -> bool {
        !self.brings_tools(config) && self.node.acts(config)
    }

    fn brings_tools(&self, config: &Value) -> bool {
        config["action"] == AGENT
    }

    fn for_agents(&self, config: &Value) -> Result<(), String> {
        if self.brings_tools(config) {
            return Ok(());
        }
        Err("cuelga de un agente. En «Acción», elige «Decide un agente»: Google pide que lo que decide un modelo pase por sus propias herramientas".into())
    }

    async fn offers(&self, config: &Value) -> Result<Vec<Offer>, String> {
        let server = self.google.mcp(config["account"].as_str().unwrap_or_default(), self.service).await?;
        let offers = server.tools().await.map_err(|e| self.explain(e))?.into_iter().map(mcp::offer);
        Ok(offers.filter(|offer| config["access"] == "write" || !offer.acts).collect())
    }

    async fn execute(&self, call: Call<'_>) -> Result<Output, Failure> {
        if !self.brings_tools(call.config) {
            return self.node.execute(call).await;
        }
        let Some(given) = call.given else {
            return Ok(mcp::listed(&self.offers(call.config).await?).into());
        };
        let server = self.google.mcp(call.config["account"].as_str().unwrap_or_default(), self.service).await?;
        let input = mcp::arguments(&given["input"]).map_err(Failure::permanent)?;
        let done = server.call(given["tool"].as_str().unwrap_or_default(), input).await;
        Ok(done.map_err(|e| self.explain(e))?.into())
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::engine::spec::active_fields;
    use crate::plugins::google::{calendar, drive, gmail, sheets};

    #[test]
    fn an_agent_only_needs_the_account() {
        for spec in [gmail::spec(), calendar::spec(), sheets::spec(), drive::spec()] {
            let spec = with_agent(spec);
            let keys = |action: &str| active_fields(&spec.fields, json!({ "action": action }).as_object().unwrap()).map(|f| f.key).collect::<Vec<_>>();
            assert_eq!(keys("agent"), ["account", "action", "access"], "{}", spec.node_type);
            assert!(!keys("search").contains(&"access"));
            assert_eq!(spec.mistakes(), Vec::<String>::new());
        }
    }
}
