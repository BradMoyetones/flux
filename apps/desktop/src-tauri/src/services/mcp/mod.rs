//! Un servidor MCP: otro programa, remoto o en este equipo, que ofrece herramientas por HTTP.

pub mod connections;
mod login;

use std::collections::HashMap;
use std::future::Future;
use std::time::Duration;

use reqwest::header::{HeaderName, HeaderValue};
use rmcp::model::{CallToolRequestParams, CallToolResult, ContentBlock, Tool};
use rmcp::service::{RoleClient, RunningService};
use rmcp::transport::streamable_http_client::StreamableHttpClientTransportConfig;
use rmcp::transport::StreamableHttpClientTransport;
use rmcp::ServiceExt;
use serde_json::{json, Map, Value};

/// Lo que se espera a una herramienta, contando conectar.
const TIMEOUT: Duration = Duration::from_secs(120);

/// Con esto empieza el motivo si no acepta la clave.
pub const REJECTED: &str = "Pide una clave o la que tiene no vale";

pub struct Server {
    pub url: String,
    pub headers: Vec<(String, String)>,
}

impl Server {
    pub async fn tools(&self) -> Result<Vec<Tool>, String> {
        self.within(async {
            let client = self.connect().await?;
            let tools = client.list_all_tools().await.map_err(|e| format!("El servidor MCP no dio su lista de herramientas: {e}"));
            let _ = client.cancel().await;
            tools
        })
        .await
    }

    /// Usa una herramienta. El `Err` también es lo que cuenta ella cuando falla.
    pub async fn call(&self, tool: &str, arguments: Map<String, Value>) -> Result<Value, String> {
        self.within(async {
            let client = self.connect().await?;
            let request = CallToolRequestParams::new(tool.to_string()).with_arguments(arguments);
            let result = client.call_tool(request).await.map_err(|e| format!("El servidor MCP rechazó «{tool}»: {e}"));
            let _ = client.cancel().await;
            read(result?)
        })
        .await
    }

    async fn within<T>(&self, work: impl Future<Output = Result<T, String>>) -> Result<T, String> {
        let late = |_| format!("El servidor MCP no respondió en {} segundos", TIMEOUT.as_secs());
        tokio::time::timeout(TIMEOUT, work).await.map_err(late)?
    }

    // shortcut: cada uso abre su conexión; guardarla si un servidor necesita recordar algo entre dos usos.
    async fn connect(&self) -> Result<RunningService<RoleClient, ()>, String> {
        let header = |(name, value): &(String, String)| {
            let parsed = (HeaderName::try_from(name.as_str()).ok(), HeaderValue::try_from(value.as_str()).ok());
            let (Some(name), Some(value)) = parsed else { return Err(format!("La cabecera «{name}» no es válida")) };
            Ok((name, value))
        };
        let headers: HashMap<_, _> = self.headers.iter().map(header).collect::<Result<_, _>>()?;
        let config = StreamableHttpClientTransportConfig::with_uri(self.url.as_str()).custom_headers(headers);
        let transport = StreamableHttpClientTransport::from_config(config);
        ().serve(transport).await.map_err(|e| format!("No se pudo conectar con el servidor MCP de {}. {}", self.url, reason(&e.to_string().replace(&self.url, ""))))
    }
}

/// Lo que le sirve a la persona de un fallo de `rmcp`, que lo envuelve en sus propios tipos.
fn reason(error: &str) -> String {
    if ["HTTP 401", "HTTP 403", "Auth required", "Insufficient scope"].iter().any(|sign| error.contains(sign)) {
        return format!("{REJECTED}: revisa la clave");
    }
    if error.contains("error sending request") {
        return "Nadie responde en esa dirección: comprueba que está bien escrita y que el servidor está encendido".into();
    }
    error.rsplit("Client error: ").next().unwrap_or(error).into()
}

/// `text`: lo que dijo. `data`: lo mismo como datos, si los dio.
fn read(result: CallToolResult) -> Result<Value, String> {
    let part = |block: &ContentBlock| match block {
        ContentBlock::Text(text) => text.text.clone(),
        ContentBlock::Image(_) => "[imagen]".into(),
        ContentBlock::Audio(_) => "[audio]".into(),
        other => serde_json::to_string(other).unwrap_or_default(),
    };
    let text = result.content.iter().map(part).collect::<Vec<_>>().join("\n");
    if result.is_error == Some(true) {
        return Err(if text.is_empty() { "La herramienta falló sin decir por qué".into() } else { text });
    }
    let data = result.structured_content.or_else(|| serde_json::from_str(&text).ok().filter(|data: &Value| data.is_object() || data.is_array()));
    Ok(json!({ "text": text, "data": data }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_server_that_cannot_be_used_says_what_to_check() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/mcp", listener.local_addr().unwrap());
        let server = Server { url, headers: vec![] };
        for (status, expected) in [("401 Unauthorized", "revisa la clave"), ("404 Not Found", "404")] {
            let reply = async {
                let (mut socket, _) = listener.accept().await.unwrap();
                let _ = socket.read(&mut [0; 4096]).await;
                let _ = socket.write_all(format!("HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes()).await;
            };
            let error = tokio::join!(server.tools(), reply).0.unwrap_err();
            assert!(error.contains(expected), "{status}: {error}");
        }
        drop(listener);
        let error = server.tools().await.unwrap_err();
        assert!(error.contains("Nadie responde"), "{error}");
    }

    #[test]
    fn the_result_is_text_and_data_unless_the_tool_failed() {
        let result = |value: Value| read(serde_json::from_value(value).unwrap());
        let text = |text: &str| json!([{ "type": "text", "text": text }]);
        assert_eq!(result(json!({ "content": text("hola") })).unwrap(), json!({ "text": "hola", "data": null }));
        assert_eq!(result(json!({ "content": text("[1]") })).unwrap()["data"], json!([1]));
        assert_eq!(result(json!({ "content": text("x"), "structuredContent": { "a": 1 } })).unwrap()["data"], json!({ "a": 1 }));
        assert_eq!(result(json!({ "content": text("sin permiso"), "isError": true })).unwrap_err(), "sin permiso");
    }
}
