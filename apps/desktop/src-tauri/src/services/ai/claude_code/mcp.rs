//! Las herramientas de Flux vistas por Claude Code: un servidor MCP mínimo (JSON-RPC 2.0, una
//! línea por mensaje). Claude Code arranca el puente (`bridge`), que conecta aquí por un socket
//! local; cada llamada a una herramienta sube a la interfaz, que es quien edita el flujo.

use std::time::Duration;

use serde::Deserialize;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::tcp::{OwnedReadHalf, OwnedWriteHalf};
use tokio::net::TcpListener;
use tokio::sync::{mpsc, oneshot};

/// Una herramienta tal como la describe la interfaz.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolDef {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
}

/// Lo que devuelve una herramienta: el texto para el modelo y si fue un error.
pub type ToolReply = (String, bool);

/// Una llamada que espera a que la interfaz la ejecute.
pub struct ToolCall {
    pub name: String,
    pub input: Value,
    pub reply: oneshot::Sender<ToolReply>,
}

/// Escucha en un puerto libre de esta máquina. Devuelve el puerto para el puente.
pub async fn listen() -> std::io::Result<(TcpListener, u16)> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
    let port = listener.local_addr()?.port();
    Ok((listener, port))
}

/// Atiende al puente de esta ejecución. Lo que no traiga el token enseguida, se cierra.
pub async fn serve(listener: TcpListener, token: String, tools: Vec<ToolDef>, calls: mpsc::UnboundedSender<ToolCall>) {
    while let Ok((stream, _)) = listener.accept().await {
        let (read_half, write_half) = stream.into_split();
        let mut read_half = BufReader::new(read_half);
        let mut first = String::new();
        let read = tokio::time::timeout(Duration::from_secs(5), read_half.read_line(&mut first)).await;
        if matches!(read, Ok(Ok(_))) && first.trim_end() == token {
            session(read_half, write_half, &tools, &calls).await;
            return;
        }
    }
}

async fn session(
    mut read_half: BufReader<OwnedReadHalf>,
    mut write_half: OwnedWriteHalf,
    tools: &[ToolDef],
    calls: &mpsc::UnboundedSender<ToolCall>,
) {
    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<Value>();

    // Las respuestas salen por aquí: una herramienta puede tardar y no debe frenar a las demás.
    let writing = tokio::spawn(async move {
        while let Some(message) = out_rx.recv().await {
            let mut line = message.to_string();
            line.push('\n');
            if write_half.write_all(line.as_bytes()).await.is_err() {
                break;
            }
        }
    });

    let mut line = String::new();
    loop {
        line.clear();
        match read_half.read_line(&mut line).await {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        let Ok(message) = serde_json::from_str::<Value>(&line) else { continue };
        // Sin `id` es una notificación: no lleva respuesta.
        let Some(id) = message.get("id").cloned() else { continue };
        let method = message.get("method").and_then(Value::as_str).unwrap_or_default();
        let params = message.get("params").cloned().unwrap_or(Value::Null);
        match method {
            "initialize" => {
                let version = params.get("protocolVersion").cloned().unwrap_or_else(|| json!("2025-06-18"));
                let result = json!({
                    "protocolVersion": version,
                    "capabilities": { "tools": { "listChanged": false } },
                    "serverInfo": { "name": "flux", "version": env!("CARGO_PKG_VERSION") },
                });
                let _ = out_tx.send(reply(id, result));
            }
            "tools/list" => {
                let list: Vec<Value> = tools
                    .iter()
                    .map(|t| json!({ "name": t.name, "description": t.description, "inputSchema": t.input_schema }))
                    .collect();
                let _ = out_tx.send(reply(id, json!({ "tools": list })));
            }
            "tools/call" => {
                let name = params.get("name").and_then(Value::as_str).unwrap_or_default().to_string();
                let input = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
                let (reply_tx, reply_rx) = oneshot::channel();
                let sent = calls.send(ToolCall { name, input, reply: reply_tx }).is_ok();
                let out = out_tx.clone();
                tokio::spawn(async move {
                    let (text, is_error) = match (sent, reply_rx.await) {
                        (true, Ok(result)) => result,
                        _ => ("Cancelled: the run stopped".to_string(), true),
                    };
                    let result = json!({ "content": [{ "type": "text", "text": text }], "isError": is_error });
                    let _ = out.send(reply(id, result));
                });
            }
            "ping" => {
                let _ = out_tx.send(reply(id, json!({})));
            }
            _ => {
                let error = json!({ "code": -32601, "message": format!("Method not found: {method}") });
                let _ = out_tx.send(json!({ "jsonrpc": "2.0", "id": id, "error": error }));
            }
        }
    }
    drop(out_tx);
    let _ = writing.await;
}

fn reply(id: Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpStream;

    async fn send(stream: &mut BufReader<TcpStream>, message: Value) {
        let line = format!("{message}\n");
        stream.get_mut().write_all(line.as_bytes()).await.unwrap();
    }

    async fn receive(stream: &mut BufReader<TcpStream>) -> Value {
        let mut line = String::new();
        stream.read_line(&mut line).await.unwrap();
        serde_json::from_str(&line).unwrap()
    }

    #[tokio::test]
    async fn lists_the_tools_and_hands_each_call_to_the_app() {
        let (listener, port) = listen().await.unwrap();
        let tools = vec![ToolDef { name: "get_flow".into(), description: "Read the flow".into(), input_schema: json!({ "type": "object" }) }];
        let (calls_tx, mut calls) = mpsc::unbounded_channel();
        tokio::spawn(serve(listener, "secreto".into(), tools, calls_tx));

        // Sin el token no hay sesión.
        let mut intruder = BufReader::new(TcpStream::connect(("127.0.0.1", port)).await.unwrap());
        intruder.get_mut().write_all(b"otro\n").await.unwrap();
        let mut nothing = String::new();
        assert_eq!(intruder.read_line(&mut nothing).await.unwrap(), 0);

        let mut bridge = BufReader::new(TcpStream::connect(("127.0.0.1", port)).await.unwrap());
        bridge.get_mut().write_all(b"secreto\n").await.unwrap();

        send(&mut bridge, json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-06-18" } })).await;
        assert_eq!(receive(&mut bridge).await["result"]["serverInfo"]["name"], "flux");

        send(&mut bridge, json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })).await;
        send(&mut bridge, json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" })).await;
        assert_eq!(receive(&mut bridge).await["result"]["tools"][0]["name"], "get_flow");

        send(&mut bridge, json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": { "name": "get_flow", "arguments": {} } })).await;
        let call = calls.recv().await.unwrap();
        assert_eq!(call.name, "get_flow");
        call.reply.send(("{\"nodes\":[]}".into(), false)).unwrap();
        let reply = receive(&mut bridge).await;
        assert_eq!(reply["id"], 3);
        assert_eq!(reply["result"]["content"][0]["text"], "{\"nodes\":[]}");
        assert_eq!(reply["result"]["isError"], false);

        send(&mut bridge, json!({ "jsonrpc": "2.0", "id": 4, "method": "resources/list" })).await;
        assert_eq!(receive(&mut bridge).await["error"]["code"], -32601);
    }
}
