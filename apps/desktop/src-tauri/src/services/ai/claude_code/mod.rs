//! Claude Code con la sesión de la persona: el `claude` instalado en su equipo, con su plan.
//! Cada mensaje es un `claude -p`; los siguientes continúan la conversación con `--resume`.
//! Sus herramientas son solo las de Flux (sin Bash ni archivos), por MCP a través del puente.

pub mod bridge;
mod locate;
mod mcp;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::ipc::Channel;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::{mpsc, oneshot};

use super::Effort;
use crate::errors::AppError;
pub use locate::search_path;
pub use mcp::ToolDef;
use mcp::ToolReply;

/// Lo que se guarda del final de stderr, para explicar un fallo.
const STDERR_TAIL: usize = 4000;

/// Lo que dice `claude` de sí mismo.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub installed: bool,
    pub version: Option<String>,
    pub logged_in: bool,
    /// `claude.ai` cuando usa la suscripción; otra cosa si usa una key de la API.
    pub auth_method: Option<String>,
    pub subscription: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRequest {
    pub id: String,
    pub prompt: String,
    pub system: String,
    /// `None` o `default`: el que tenga elegido Claude Code.
    pub model: Option<String>,
    /// `None`: el que tenga configurado Claude Code.
    pub effort: Option<Effort>,
    /// La sesión de Claude Code a continuar.
    pub resume: Option<String>,
    pub tools: Vec<ToolDef>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum RunEvent {
    /// Una línea de `--output-format stream-json`, tal cual: la interfaz la interpreta.
    Line { text: String },
    /// El modelo usa una herramienta de Flux; la respuesta vuelve con `tool_result`.
    ToolCall { call_id: String, name: String, input: Value },
}

/// Cómo terminó el proceso.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Exit {
    pub code: Option<i32>,
    pub stderr: String,
}

#[derive(Default)]
struct Run {
    stop: Option<oneshot::Sender<()>>,
    /// Las llamadas que esperan a la interfaz.
    pending: HashMap<String, oneshot::Sender<ToolReply>>,
}

pub struct ClaudeCode {
    /// Donde corre: `--resume` busca la conversación por carpeta, así que siempre es la misma.
    dir: PathBuf,
    runs: Arc<Mutex<HashMap<String, Run>>>,
}

impl ClaudeCode {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir, runs: Arc::default() }
    }

    pub async fn status(&self) -> Status {
        let Some(claude) = locate::find_claude() else { return Status::default() };
        let version = read(&claude, &["--version"]).await.and_then(|text| text.split_whitespace().next().map(String::from));
        let auth = read(&claude, &["auth", "status", "--json"]).await.and_then(|text| first_json(&text)).unwrap_or_default();
        let text = |key: &str| auth.get(key).and_then(Value::as_str).map(String::from);
        Status {
            installed: true,
            version,
            logged_in: auth.get("loggedIn").and_then(Value::as_bool).unwrap_or(false),
            auth_method: text("authMethod"),
            subscription: text("subscriptionType"),
        }
    }

    /// Los modelos que ofrece, tal cual los cuenta. Es el saludo de `stream-json`: sin mensaje, no gasta del plan.
    pub async fn models(&self) -> Result<Value, AppError> {
        let claude = locate::find_claude().ok_or_else(|| AppError::Ai("Claude Code no está instalado en este equipo".into()))?;
        tokio::fs::create_dir_all(&self.dir).await?;
        let mut child = command(&claude)
            .args(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"])
            .args(["--setting-sources", "", "--strict-mcp-config"])
            .current_dir(&self.dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| AppError::Ai(format!("No se pudo abrir Claude Code: {e}")))?;
        let (Some(mut stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
            return Err(AppError::Internal("sin stdin o stdout".into()));
        };
        let answer = async {
            let hello = json!({ "type": "control_request", "request_id": "models", "request": { "subtype": "initialize" } });
            stdin.write_all(format!("{hello}\n").as_bytes()).await.ok()?;
            let mut lines = BufReader::new(stdout).lines();
            while let Some(line) = lines.next_line().await.ok()? {
                if let Some(models) = models_in(&line) {
                    return Some(models);
                }
            }
            None
        };
        // Al salir se cierra solo (`kill_on_drop`).
        let models = tokio::time::timeout(Duration::from_secs(20), answer).await.ok().flatten();
        models.ok_or_else(|| AppError::Ai("Claude Code no dio su lista de modelos. Actualízalo y vuelve a intentarlo".into()))
    }

    /// Un mensaje: termina cuando Claude Code termina de responder. Lo que va diciendo llega por `events`.
    pub async fn run(&self, request: RunRequest, events: Channel<RunEvent>) -> Result<Exit, AppError> {
        let claude = locate::find_claude().ok_or_else(|| AppError::Ai("Claude Code no está instalado en este equipo".into()))?;
        tokio::fs::create_dir_all(&self.dir).await?;
        let system_file = self.dir.join(format!("system-{}.md", request.id));
        tokio::fs::write(&system_file, &request.system).await?;

        let (listener, port) = mcp::listen().await?;
        let token = uuid::Uuid::new_v4().to_string();
        let (calls_tx, mut calls) = mpsc::unbounded_channel();
        let server = tokio::spawn(mcp::serve(listener, token.clone(), request.tools, calls_tx));

        let exe = std::env::current_exe()?;
        let servers = json!({ "mcpServers": { "flux": { "command": exe, "args": [bridge::FLAG, port.to_string(), token] } } });
        let mut args: Vec<String> = [
            "-p",
            "--output-format",
            "stream-json",
            "--verbose",
            "--include-partial-messages",
            // Nada de lo que la persona tenga configurado para programar: ni sus CLAUDE.md, ni hooks, ni otros MCP.
            "--setting-sources",
            "",
            "--disable-slash-commands",
            "--strict-mcp-config",
            "--tools",
            "",
        ]
        .map(String::from)
        .into();
        args.extend(["--system-prompt-file".into(), system_file.to_string_lossy().into_owned()]);
        args.extend(["--mcp-config".into(), servers.to_string()]);
        if let Some(model) = request.model.filter(|m| !m.is_empty() && m != "default") {
            args.extend(["--model".into(), model]);
        }
        if let Some(effort) = request.effort {
            args.extend(["--effort".into(), effort.as_arg().into()]);
        }
        if let Some(session) = request.resume {
            args.extend(["--resume".into(), session]);
        }
        args.extend(["--allowedTools".into(), "mcp__flux__*".into()]);

        let mut child = command(&claude)
            .args(&args)
            .current_dir(&self.dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| AppError::Ai(format!("No se pudo abrir Claude Code: {e}")))?;

        // El mensaje va por stdin: en la línea de órdenes tendría límite de tamaño.
        if let Some(mut stdin) = child.stdin.take() {
            let prompt = request.prompt;
            tokio::spawn(async move {
                let _ = stdin.write_all(prompt.as_bytes()).await;
            });
        }
        let stderr = child.stderr.take().map(|mut stderr| {
            tokio::spawn(async move {
                let mut text = String::new();
                let _ = stderr.read_to_string(&mut text).await;
                tail(&text, STDERR_TAIL).to_string()
            })
        });
        let Some(stdout) = child.stdout.take() else { return Err(AppError::Internal("sin stdout".into())) };

        let id = request.id;
        let (stop_tx, mut stop) = oneshot::channel();
        self.runs.lock().unwrap().insert(id.clone(), Run { stop: Some(stop_tx), pending: HashMap::new() });

        let mut lines = BufReader::new(stdout).lines();
        loop {
            tokio::select! {
                line = lines.next_line() => match line {
                    Ok(Some(text)) => { let _ = events.send(RunEvent::Line { text }); }
                    _ => break,
                },
                Some(call) = calls.recv() => {
                    let call_id = uuid::Uuid::new_v4().to_string();
                    if let Some(run) = self.runs.lock().unwrap().get_mut(&id) {
                        run.pending.insert(call_id.clone(), call.reply);
                    }
                    let _ = events.send(RunEvent::ToolCall { call_id, name: call.name, input: call.input });
                }
                _ = &mut stop => {
                    let _ = child.start_kill();
                    break;
                }
            }
        }

        let code = child.wait().await.ok().and_then(|status| status.code());
        // Las llamadas sin responder se cancelan al soltarlas.
        self.runs.lock().unwrap().remove(&id);
        server.abort();
        let _ = tokio::fs::remove_file(&system_file).await;
        let stderr = match stderr {
            Some(task) => task.await.unwrap_or_default(),
            None => String::new(),
        };
        Ok(Exit { code, stderr })
    }

    pub fn tool_result(&self, run_id: &str, call_id: &str, content: String, is_error: bool) {
        let reply = self.runs.lock().unwrap().get_mut(run_id).and_then(|run| run.pending.remove(call_id));
        if let Some(reply) = reply {
            let _ = reply.send((content, is_error));
        }
    }

    pub fn stop(&self, run_id: &str) {
        let stop = self.runs.lock().unwrap().get_mut(run_id).and_then(|run| run.stop.take());
        if let Some(stop) = stop {
            let _ = stop.send(());
        }
    }
}

/// `claude` con el PATH de la terminal y sin lo que hereda si Flux se abrió desde otro Claude Code.
fn command(claude: &Path) -> Command {
    let mut command = Command::new(claude);
    for (key, _) in std::env::vars_os() {
        if inherited_from_claude(&key.to_string_lossy()) {
            command.env_remove(key);
        }
    }
    command
        .env("PATH", locate::search_path())
        // La persona puede tardar en aprobar un cambio: sin esto, Claude Code da la herramienta por perdida.
        .env("MCP_TOOL_TIMEOUT", "1800000")
        .env("CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT", "0")
        .env("CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS", "0")
        .stdin(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: sin ventana de consola.
    command
}

/// Variables que un Claude Code pone a los procesos que lanza. `CLAUDE_CODE_USE_*` elige
/// proveedor (Bedrock, Vertex) y es de la persona: se deja.
fn inherited_from_claude(key: &str) -> bool {
    matches!(key, "CLAUDECODE" | "CLAUDE_PID" | "CLAUDE_EFFORT")
        || key.starts_with("CLAUDE_AGENT_SDK_")
        || key.starts_with("CLAUDE_PREVIEW_")
        || (key.starts_with("CLAUDE_CODE_") && !key.starts_with("CLAUDE_CODE_USE_"))
}

/// La salida de una orden corta, si responde a tiempo.
async fn read(claude: &Path, args: &[&str]) -> Option<String> {
    let output = tokio::time::timeout(Duration::from_secs(15), command(claude).args(args).output()).await.ok()?.ok()?;
    Some(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// Los modelos, si la línea es la respuesta al saludo.
fn models_in(line: &str) -> Option<Value> {
    let mut message: Value = serde_json::from_str(line).ok()?;
    let models = message.pointer_mut("/response/response/models")?.take();
    models.is_array().then_some(models)
}

/// El primer objeto JSON del texto: a veces llega con avisos delante o detrás.
fn first_json(text: &str) -> Option<Value> {
    let start = text.find('{')?;
    serde_json::Deserializer::from_str(&text[start..]).into_iter::<Value>().next()?.ok()
}

fn tail(text: &str, max: usize) -> &str {
    let mut start = text.len().saturating_sub(max);
    while !text.is_char_boundary(start) {
        start += 1;
    }
    &text[start..]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_the_provider_choice_from_a_parent_claude() {
        assert!(inherited_from_claude("CLAUDECODE"));
        assert!(inherited_from_claude("CLAUDE_CODE_ENTRYPOINT"));
        assert!(!inherited_from_claude("CLAUDE_CODE_USE_BEDROCK"));
        assert!(!inherited_from_claude("ANTHROPIC_API_KEY"));
    }

    #[test]
    fn reads_the_first_json_object() {
        let value = first_json("aviso\n{\"loggedIn\":true}\n{\"otro\":1}").unwrap();
        assert_eq!(value["loggedIn"], true);
        assert!(first_json("sin json").is_none());
    }

    #[test]
    fn the_models_come_in_the_answer_to_the_greeting() {
        let answer = r#"{"type":"control_response","response":{"subtype":"success","response":{"models":[{"value":"opus"}]}}}"#;
        assert_eq!(models_in(answer), Some(json!([{ "value": "opus" }])));
        assert_eq!(models_in(r#"{"type":"system","subtype":"init"}"#), None);
        assert_eq!(models_in("aviso"), None);
    }

    #[test]
    fn the_tail_never_cuts_a_character() {
        assert_eq!(tail("añb", 2), "b");
        assert_eq!(tail("ab", 10), "ab");
    }
}
