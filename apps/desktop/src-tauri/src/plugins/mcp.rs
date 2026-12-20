//! Usa las herramientas de un servidor MCP: una en concreto, o todas si cuelga de un agente.

use async_trait::async_trait;
use serde_json::{json, Map, Value};

use crate::engine::registry::{Call, Failure, NodePlugin, Offer, Output};
use crate::engine::spec::{Field, NodeSpec, NETWORK};
use crate::services::mcp::Server;

pub struct McpPlugin;

pub fn spec() -> NodeSpec {
    NodeSpec {
        node_type: "mcp",
        label: "Servidor MCP",
        description: "Usa las herramientas que ofrece otro programa o servicio por MCP.",
        icon: "Plug",
        color: "#3b82f6",
        category: NETWORK,
        summary: &["url", "tool"],
        external: true,
        fields: vec![
            Field::text("url", "Dirección").required().placeholder("https://mcp.ejemplo.com/mcp"),
            Field::key_value("headers", "Cabeceras")
                .help("Si pide una clave, suele ir en Authorization, como Bearer {{vars.MI_CLAVE}}."),
            Field::select("use", "Herramientas", &[("all", "Las elige un agente"), ("one", "Una en concreto")])
                .help("Para que las elija un agente, conéctalo a su salida «Herramientas». Con «Probar» ves cuáles hay."),
            Field::text("only", "Solo estas")
                .when("use", ["all"])
                .placeholder("buscar, leer")
                .help("Separadas por comas. Vacío, todas."),
            Field::text("tool", "Nombre").required().when("use", ["one"]),
            Field::json("arguments", "Datos que recibe").when("use", ["one"]).placeholder(r#"{"clave": "valor"}"#),
        ],
        ..Default::default()
    }
}

fn server(config: &Value) -> Server {
    let text = |value: &Value| crate::engine::interpolate::to_text(value);
    let headers = config["headers"].as_array().into_iter().flatten().map(|row| (text(&row["key"]), text(&row["value"]))).collect();
    Server { url: text(&config["url"]).trim().to_string(), headers }
}

pub fn offer(tool: rmcp::model::Tool) -> Offer {
    Offer {
        description: tool.description.clone().unwrap_or_default().into_owned(),
        // Lo dice el propio servidor: vale porque es uno que la persona eligió.
        acts: tool.annotations.as_ref().and_then(|a| a.read_only_hint) != Some(true),
        input: Value::Object((*tool.input_schema).clone()),
        name: tool.name.into_owned(),
    }
}

/// Lo que se ve al probar un nodo que las trae.
pub fn listed(offers: &[Offer]) -> Value {
    let tools: Vec<_> = offers.iter().map(|t| json!({ "name": t.name, "description": t.description, "input": t.input })).collect();
    json!({ "tools": tools })
}

/// Lo que recibe la herramienta: un objeto, o nada.
pub fn arguments(value: &Value) -> Result<Map<String, Value>, String> {
    let parsed = match value.as_str().map(str::trim) {
        Some("") => return Ok(Map::new()),
        Some(text) => serde_json::from_str(text).map_err(|e| format!("«Datos que recibe» no es un JSON válido: {e}"))?,
        None => value.clone(),
    };
    match parsed {
        Value::Object(arguments) => Ok(arguments),
        Value::Null => Ok(Map::new()),
        _ => Err("«Datos que recibe» debe ser un objeto, como {\"clave\": \"valor\"}".into()),
    }
}

#[async_trait]
impl NodePlugin for McpPlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    fn brings_tools(&self, config: &Value) -> bool {
        config["use"] != "one"
    }

    async fn offers(&self, config: &Value) -> Result<Vec<Offer>, String> {
        let only: Vec<&str> = config["only"].as_str().unwrap_or_default().split(',').map(str::trim).filter(|name| !name.is_empty()).collect();
        let tools = server(config).tools().await?;
        if let Some(unknown) = only.iter().find(|name| !tools.iter().any(|t| t.name == **name)) {
            return Err(format!("El servidor MCP no tiene la herramienta «{unknown}»"));
        }
        Ok(tools.into_iter().filter(|t| only.is_empty() || only.contains(&t.name.as_ref())).map(offer).collect())
    }

    async fn execute(&self, Call { config, given, .. }: Call<'_>) -> Result<Output, Failure> {
        let (tool, input) = match given {
            Some(given) => (&given["tool"], &given["input"]),
            None if self.brings_tools(config) => return Ok(listed(&self.offers(config).await?).into()),
            None => (&config["tool"], &config["arguments"]),
        };
        let input = arguments(input).map_err(Failure::permanent)?;
        Ok(server(config).call(tool.as_str().unwrap_or_default().trim(), input).await?.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_tool_receives_an_object_or_nothing() {
        assert_eq!(Value::Object(arguments(&json!(" {\"a\": 1} ")).unwrap()), json!({ "a": 1 }));
        assert_eq!(Value::Object(arguments(&json!({ "a": 1 })).unwrap()), json!({ "a": 1 }));
        assert!(arguments(&json!("")).unwrap().is_empty() && arguments(&Value::Null).unwrap().is_empty());
        assert!(arguments(&json!("[1]")).is_err() && arguments(&json!("{roto")).is_err());
    }
}
