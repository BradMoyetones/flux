//! Lo común a los nodos que ejecutan código en el equipo: la huella que se aprueba y cómo se lanza un proceso.

pub mod params;
pub mod runtimes;

use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;

use serde_json::Value;
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

pub const SCRIPT: &str = "script";
pub const PROGRAM: &str = "program";
/// Un servidor MCP que se lanza con una orden.
pub const MCP: &str = "mcp";

/// Lo que se aprueba: si cambia una letra de lo que se ejecuta, hay que volver a aprobarlo.
pub fn fingerprint(node_type: &str, config: &Value) -> Result<String, String> {
    let keys: &[&str] = match node_type {
        SCRIPT => &["language", "code"],
        PROGRAM => &["command", "folder"],
        MCP => &["command"],
        _ => return Err(format!("«{node_type}» no ejecuta código")),
    };
    let mut hash = Sha256::new();
    hash.update(node_type);
    for key in keys {
        hash.update([0]);
        hash.update(config.get(key).and_then(Value::as_str).unwrap_or_default());
    }
    Ok(hash.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

pub fn not_allowed() -> String {
    "No tiene permiso para ejecutarse en este equipo. Ábrelo y pulsa «Permitir en este equipo», o permítelo cuando el asistente lo pida en el chat".into()
}

pub struct Ran {
    pub stdout: String,
    pub stderr: String,
    pub code: Option<i32>,
}

impl Ran {
    /// Lo último que escribió, que es donde suele estar el error.
    pub fn failure(&self) -> String {
        let tail = tail(if self.stderr.trim().is_empty() { &self.stdout } else { &self.stderr });
        let code = self.code.map_or("sin código".into(), |c| format!("código {c}"));
        if tail.is_empty() { format!("Terminó con error ({code})") } else { format!("Terminó con error ({code}):\n{tail}") }
    }
}

/// Las últimas líneas de lo que escribió un programa, que es donde suele estar el error.
pub fn tail(text: &str) -> String {
    let lines: Vec<&str> = text.trim_end().lines().collect();
    let tail = lines[lines.len().saturating_sub(12)..].join("\n");
    match tail.char_indices().rev().nth(1500) {
        Some((i, _)) => format!("…{}", &tail[i..]),
        None => tail,
    }
}

/// En Windows, `npx` es `npx.cmd`: Rust solo busca `.exe`, así que se busca como lo hace la terminal.
pub fn resolve(program: &str) -> PathBuf {
    let path = PathBuf::from(program);
    if !cfg!(windows) || path.extension().is_some() || path.components().count() > 1 {
        return path;
    }
    let path_var = crate::services::ai::claude_code::search_path();
    std::env::split_paths(&path_var)
        .flat_map(|dir| [".exe", ".cmd", ".bat", ".com"].map(|ext| dir.join(format!("{program}{ext}"))))
        .find(|candidate| candidate.is_file())
        .unwrap_or(path)
}

/// Lo ejecuta sin ventana, le pasa `stdin` y lo corta si se pasa del límite.
pub async fn run(mut command: Command, stdin: Option<String>, limit: Duration) -> Result<Ran, String> {
    command
        .env("PATH", crate::services::ai::claude_code::search_path())
        .stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: sin ventana de consola.
    #[cfg(unix)]
    command.process_group(0); // Su propio grupo, para cortarlo entero con lo que lance.
    let program = command.as_std().get_program().to_string_lossy().into_owned();
    let mut child = command.spawn().map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => format!("No encuentro «{program}» en este equipo"),
        _ => format!("No pude ejecutar «{program}»: {e}"),
    })?;
    if let (Some(text), Some(mut pipe)) = (stdin, child.stdin.take()) {
        // Aparte: si el proceso no lee y la tubería se llena, esperar aquí lo trabaría.
        tokio::spawn(async move {
            let _ = pipe.write_all(text.as_bytes()).await;
        });
    }
    let pid = child.id();
    let wait = child.wait_with_output();
    tokio::pin!(wait);
    let output = tokio::select! {
        output = &mut wait => output.map_err(|e| e.to_string())?,
        _ = tokio::time::sleep(limit) => {
            // Con el proceso aún vivo: uv y Deno lanzan otro, y cortar solo el primero lo dejaría corriendo.
            if let Some(pid) = pid {
                kill_tree(pid).await;
            }
            return Err(format!("Se pasó de {} segundos y lo detuve", limit.as_secs()));
        }
    };
    Ok(Ran {
        stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
        code: output.status.code(),
    })
}

async fn kill_tree(pid: u32) {
    #[cfg(windows)]
    let mut killer = {
        let mut killer = Command::new("taskkill");
        killer.args(["/T", "/F", "/PID", &pid.to_string()]).creation_flags(0x0800_0000);
        killer
    };
    #[cfg(unix)]
    let mut killer = {
        let mut killer = Command::new("kill");
        killer.args(["-KILL", "--", &format!("-{pid}")]);
        killer
    };
    let _ = killer.stdout(Stdio::null()).stderr(Stdio::null()).status().await;
}

/// Separa una orden en sus partes, sin shell: las comillas agrupan y la barra invertida es literal,
/// para que las rutas de Windows lleguen tal cual.
pub fn split_command(line: &str) -> Result<Vec<String>, String> {
    let (mut parts, mut current, mut quote, mut started) = (Vec::new(), String::new(), None, false);
    for c in line.chars() {
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (Some(_), c) => current.push(c),
            (None, '"' | '\'') => {
                quote = Some(c);
                started = true;
            }
            (None, c) if c.is_whitespace() => {
                if started {
                    parts.push(std::mem::take(&mut current));
                    started = false;
                }
            }
            (None, c) => {
                current.push(c);
                started = true;
            }
        }
    }
    if quote.is_some() {
        return Err("Falta cerrar unas comillas en la orden".into());
    }
    if started {
        parts.push(current);
    }
    if parts.is_empty() {
        return Err("Escribe la orden que quieres ejecutar".into());
    }
    Ok(parts)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn the_command_is_split_like_a_terminal_without_a_shell() {
        assert_eq!(
            split_command(r#"  "C:\Program Files\Go\bin\go.exe" run 'mi script.go' --nombre="Ana María" "" "#).unwrap(),
            [r"C:\Program Files\Go\bin\go.exe", "run", "mi script.go", "--nombre=Ana María", ""]
        );
        assert!(split_command("echo \"sin cerrar").is_err());
        assert!(split_command("   ").is_err());
    }

    #[cfg(windows)]
    #[test]
    fn a_program_is_found_like_the_terminal_finds_it() {
        assert!(resolve("cmd").ends_with("cmd.exe"));
        assert_eq!(resolve(r"C:\x\y"), std::path::PathBuf::from(r"C:\x\y"));
        assert_eq!(resolve("no-existe-123"), std::path::PathBuf::from("no-existe-123"));
    }

    #[test]
    fn changing_what_runs_changes_the_fingerprint_and_nothing_else_does() {
        let a = json!({ "language": "python", "code": "def main(): pass", "timeout": 300 });
        let b = json!({ "language": "python", "code": "def main(): pass", "timeout": 5, "args": [] });
        let c = json!({ "language": "python", "code": "def main():  pass" });
        assert_eq!(fingerprint(SCRIPT, &a), fingerprint(SCRIPT, &b));
        assert_ne!(fingerprint(SCRIPT, &a), fingerprint(SCRIPT, &c));
        assert_ne!(fingerprint(SCRIPT, &a), fingerprint(PROGRAM, &a));
        assert!(fingerprint("http", &a).is_err());
    }
}
