//! Lo común a los nodos que ejecutan código en el equipo: la huella que se aprueba y cómo se lanza un proceso.

pub mod params;
pub mod runtimes;

use std::process::Stdio;
use std::time::Duration;

use serde_json::Value;
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

pub const SCRIPT: &str = "script";
pub const PROGRAM: &str = "program";

/// Lo que se aprueba: si cambia una letra de lo que se ejecuta, hay que volver a aprobarlo.
pub fn fingerprint(node_type: &str, config: &Value) -> Result<String, String> {
    let keys: &[&str] = match node_type {
        SCRIPT => &["language", "code"],
        PROGRAM => &["command", "folder"],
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
    "No tiene permiso para ejecutarse en este equipo. Ábrelo y pulsa «Permitir en este equipo»: el asistente no puede hacerlo por ti".into()
}

pub struct Ran {
    pub stdout: String,
    pub stderr: String,
    pub code: Option<i32>,
}

impl Ran {
    /// Lo último que escribió, que es donde suele estar el error.
    pub fn failure(&self) -> String {
        let text = if self.stderr.trim().is_empty() { &self.stdout } else { &self.stderr };
        let lines: Vec<&str> = text.trim_end().lines().collect();
        let tail = lines[lines.len().saturating_sub(12)..].join("\n");
        let tail = match tail.char_indices().rev().nth(1500) {
            Some((i, _)) => format!("…{}", &tail[i..]),
            None => tail,
        };
        let code = self.code.map_or("sin código".into(), |c| format!("código {c}"));
        if tail.is_empty() { format!("Terminó con error ({code})") } else { format!("Terminó con error ({code}):\n{tail}") }
    }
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
