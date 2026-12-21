//! Un servidor MCP: otro programa que ofrece herramientas, por HTTP o lanzado en este equipo con una orden.

pub mod connections;
mod login;

use std::collections::HashMap;
use std::future::Future;
use std::process::Stdio;
use std::time::Duration;

use reqwest::header::{HeaderName, HeaderValue};
use rmcp::model::{CallToolRequestParams, CallToolResult, ContentBlock, Tool};
use rmcp::service::{RoleClient, RunningService};
use rmcp::transport::streamable_http_client::StreamableHttpClientTransportConfig;
use rmcp::transport::{StreamableHttpClientTransport, TokioChildProcess};
use rmcp::ServiceExt;
use serde_json::{json, Map, Value};
use tokio::io::AsyncReadExt;

use crate::services::scripts;

/// Lo que se espera a una herramienta, contando conectar.
const TIMEOUT: Duration = Duration::from_secs(120);

/// Con esto empieza el motivo si no acepta la clave.
pub const REJECTED: &str = "Pide una clave o la que tiene no vale";

pub enum Server {
    Http { url: String, headers: Vec<(String, String)> },
    /// Habla por la entrada y la salida del programa: `line` es la orden ya separada.
    Command { line: Vec<String>, env: Vec<(String, String)> },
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

    // shortcut: cada uso abre su conexión (y lanza el programa); guardarla si un servidor necesita recordar algo entre dos usos o tarda en arrancar.
    async fn connect(&self) -> Result<RunningService<RoleClient, ()>, String> {
        match self {
            Self::Http { url, headers } => http(url, headers).await,
            Self::Command { line, env } => launch(line, env).await,
        }
    }
}

async fn http(url: &str, headers: &[(String, String)]) -> Result<RunningService<RoleClient, ()>, String> {
    let header = |(name, value): &(String, String)| {
        let parsed = (HeaderName::try_from(name.as_str()).ok(), HeaderValue::try_from(value.as_str()).ok());
        let (Some(name), Some(value)) = parsed else { return Err(format!("La cabecera «{name}» no es válida")) };
        Ok((name, value))
    };
    let headers: HashMap<_, _> = headers.iter().map(header).collect::<Result<_, _>>()?;
    let config = StreamableHttpClientTransportConfig::with_uri(url).custom_headers(headers);
    let transport = StreamableHttpClientTransport::from_config(config);
    ().serve(transport).await.map_err(|e| format!("No se pudo conectar con el servidor MCP de {url}. {}", reason(&e.to_string().replace(url, ""))))
}

/// Lo único del entorno de Flux que recibe un servidor, además de sus variables: las mismas que pasa el
/// SDK oficial (`getDefaultEnvironment`), para que no vea claves que no son suyas.
/// https://github.com/modelcontextprotocol/typescript-sdk/blob/main/src/client/stdio.ts
#[cfg(windows)]
const INHERITED: &[&str] = &[
    "APPDATA", "HOMEDRIVE", "HOMEPATH", "LOCALAPPDATA", "PROCESSOR_ARCHITECTURE", "SYSTEMDRIVE", "SYSTEMROOT", "TEMP", "USERNAME", "USERPROFILE", "PROGRAMFILES",
];
#[cfg(not(windows))]
const INHERITED: &[&str] = &["HOME", "LOGNAME", "SHELL", "TERM", "USER"];

/// Lanza el programa en su propio Job Object (Windows) o grupo (Unix): al cerrar, rmcp lo corta con
/// todo lo que lanzó, como el servidor que arranca `npx`.
async fn launch(line: &[String], env: &[(String, String)]) -> Result<RunningService<RoleClient, ()>, String> {
    let shown = line.iter().map(|part| if part.contains(char::is_whitespace) { format!("\"{part}\"") } else { part.clone() }).collect::<Vec<_>>().join(" ");
    let mut command = tokio::process::Command::new(scripts::resolve(&line[0]));
    command
        .args(&line[1..])
        .env_clear()
        .envs(INHERITED.iter().filter_map(|key| Some((*key, std::env::var_os(key)?))))
        .env("PATH", crate::services::ai::claude_code::search_path())
        .envs(env.iter().cloned());
    #[allow(unused_mut)]
    let mut wrapped = process_wrap::tokio::CommandWrap::from(command);
    // Con su envoltorio y no directo en la orden: el del Job Object pisaría la bandera.
    #[cfg(windows)]
    wrapped.wrap(process_wrap::tokio::CreationFlags(0x0800_0000)); // CREATE_NO_WINDOW
    let (transport, stderr) = TokioChildProcess::builder(wrapped).stderr(Stdio::piped()).spawn().map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => format!("No encuentro «{}» en este equipo: instálalo o escribe su ruta completa", line[0]),
        _ => format!("No pude ejecutar «{shown}»: {e}"),
    })?;
    // Lo que escribe en su salida de errores explica por qué no arrancó.
    let said = tokio::spawn(async move {
        let mut text = String::new();
        if let Some(mut stderr) = stderr {
            let _ = stderr.read_to_string(&mut text).await;
        }
        text
    });
    match ().serve(transport).await {
        Ok(client) => Ok(client),
        Err(_) => {
            let said = tokio::time::timeout(Duration::from_secs(3), said).await.ok().and_then(Result::ok).unwrap_or_default();
            let said = scripts::tail(&said);
            Err(if said.is_empty() {
                format!("«{shown}» no respondió como un servidor MCP: comprueba que es la orden que indica el servidor")
            } else {
                format!("«{shown}» no arrancó como un servidor MCP:\n{said}")
            })
        }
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
        let server = Server::Http { url, headers: vec![] };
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
