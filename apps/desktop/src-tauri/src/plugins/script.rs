//! Ejecuta un script de Python (con uv) o de JavaScript/TypeScript (con Deno) en este equipo.
//! Como en Windmill, el código define `main` y lo que recibe es el formulario del nodo.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Manager};
use tokio::process::Command;

use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Field, NodeSpec, CODE};
use crate::services::scripts::{self, params, runtimes::Runtime, SCRIPT};
use crate::state::AppState;

/// Cambia cuando cambia lo que Flux escribe alrededor del código, para no reusar archivos viejos.
const RUNNER: &str = "r1";

const PYTHON_FOOTER: &str = r#"

# ── Flux llama a main con los datos del nodo ──
if __name__ == "__main__":
    import asyncio as _flux_asyncio, inspect as _flux_inspect, json as _flux_json, sys as _flux_sys
    with open(_flux_sys.argv[1], encoding="utf-8") as _flux_file:
        _flux_result = main(**_flux_json.load(_flux_file)["args"])
    if _flux_inspect.iscoroutine(_flux_result):
        _flux_result = _flux_asyncio.run(_flux_result)
    with open(_flux_sys.argv[2], "w", encoding="utf-8") as _flux_file:
        _flux_json.dump(_flux_result, _flux_file, ensure_ascii=False, default=str)
"#;

const DENO_RUNNER: &str = r#"import { main } from "./MAIN";
const { names, args } = JSON.parse(await Deno.readTextFile(Deno.args[0]));
const result = await main(...names.map((name: string) => (name in args ? args[name] : undefined)));
await Deno.writeTextFile(Deno.args[1], JSON.stringify(result ?? null));
"#;

pub struct ScriptPlugin {
    pub app: AppHandle,
}

pub fn spec() -> NodeSpec {
    NodeSpec {
        node_type: SCRIPT,
        label: "Script",
        description: "Ejecuta código Python, JavaScript o TypeScript en este equipo.",
        icon: "FileCode",
        color: "#0ea5e9",
        category: CODE,
        summary: &["language"],
        fields: vec![
            Field::select("language", "Lenguaje", &[("python", "Python"), ("typescript", "TypeScript"), ("javascript", "JavaScript")]),
            Field::code("code", "Código", true).required().help(
                "Define main: Flux la llama con los datos de abajo y lo que devuelve queda en {{este_nodo.data.result}}. \
                 Python corre con uv y acepta dependencias al inicio (# /// script); JavaScript y TypeScript corren con Deno y aceptan npm:.",
            ),
            Field::key_value("args", "Datos que recibe").help("Uno por cada parámetro de main, con su mismo nombre. Aquí sí puedes usar {{ }}."),
            Field::custom("main", "Lo que pide main", "script-params", ""),
            Field::number("timeout", "Tiempo máximo (segundos)", 300),
            Field::custom("permission", "Permiso", "script-permission", ""),
        ],
        external: true,
        ..Default::default()
    }
}

/// Falla si lo que va a ejecutar no se aprobó en este equipo.
pub fn check_allowed(app: &AppHandle, node_type: &str, config: &Value) -> Result<(), Failure> {
    let hash = scripts::fingerprint(node_type, config).map_err(Failure::permanent)?;
    let allowed = app.state::<Arc<AppState>>().db.script_allowed(&hash).map_err(|e| Failure::permanent(e.to_string()))?;
    if allowed { Ok(()) } else { Err(Failure::permanent(scripts::not_allowed())) }
}

pub fn time_limit(config: &Value) -> Duration {
    Duration::from_secs(config["timeout"].as_u64().filter(|s| *s > 0).unwrap_or(300))
}

/// Escribe el archivo una sola vez: su nombre ya depende de lo que lleva.
fn write_once(path: &Path, content: &str) -> Result<(), String> {
    if path.is_file() {
        return Ok(());
    }
    let partial = path.with_extension("partial");
    std::fs::write(&partial, content).and_then(|_| std::fs::rename(&partial, path)).map_err(|e| format!("No pude preparar el script: {e}"))
}

#[async_trait]
impl NodePlugin for ScriptPlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    async fn execute(&self, Call { config, .. }: Call<'_>) -> Result<Output, Failure> {
        check_allowed(&self.app, SCRIPT, config)?;
        let language = config["language"].as_str().unwrap_or("python");
        let code = config["code"].as_str().unwrap_or_default();
        let main = params::params(language, code).map_err(Failure::permanent)?;
        let given: Map<String, Value> = config["args"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|row| Some((row["key"].as_str()?.to_string(), row["value"].clone())))
            .collect();
        let args = params::arguments(&main, &given).map_err(Failure::permanent)?;
        let names: Vec<&str> = main.iter().map(|p| p.name.as_str()).collect();

        let hash = scripts::fingerprint(SCRIPT, config).map_err(Failure::permanent)?;
        let data = self.app.path().app_data_dir().map_err(|e| Failure::permanent(e.to_string()))?;
        let dir = data.join("scripts").join(format!("{}-{RUNNER}", &hash[..16]));
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let python = language == "python";
        let entry = if python {
            write_once(&dir.join("main.py"), &format!("{code}{PYTHON_FOOTER}"))?;
            "main.py"
        } else {
            let main_file = if language == "typescript" { "main.ts" } else { "main.js" };
            write_once(&dir.join(main_file), code)?;
            write_once(&dir.join("runner.ts"), &DENO_RUNNER.replace("MAIN", main_file))?;
            "runner.ts"
        };

        // Cada ejecución con sus propios archivos: el mismo script puede correr dos veces a la vez.
        let id = uuid::Uuid::new_v4();
        let input = dir.join(format!("input-{id}.json"));
        let output = dir.join(format!("output-{id}.json"));
        std::fs::write(&input, json!({ "names": names, "args": args }).to_string()).map_err(|e| e.to_string())?;
        let ran = self.run(python, &dir, entry, &input, &output, time_limit(config)).await;
        let result = std::fs::read_to_string(&output);
        let _ = std::fs::remove_file(&input);
        let _ = std::fs::remove_file(&output);

        let ran = ran?;
        if ran.code != Some(0) {
            return Err(ran.failure().into());
        }
        let result: Value = result.ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or(Value::Null);
        let logs = [ran.stdout.trim(), ran.stderr.trim()].iter().filter(|s| !s.is_empty()).copied().collect::<Vec<_>>().join("\n");
        Ok(json!({ "result": result, "logs": logs }).into())
    }
}

impl ScriptPlugin {
    async fn run(&self, python: bool, dir: &Path, entry: &str, input: &PathBuf, output: &PathBuf, limit: Duration) -> Result<scripts::Ran, Failure> {
        let runtime = if python { Runtime::Uv } else { Runtime::Deno };
        let program = runtime.find(&self.app).await?;
        let mut command = Command::new(program);
        command.current_dir(dir);
        if python {
            command.args(["run", "--no-project", "--quiet", entry]).env("PYTHONUTF8", "1").env("PYTHONIOENCODING", "utf-8");
        } else {
            command.args(["run", "-A", "--quiet", "--no-prompt", entry]).env("NO_COLOR", "1").env("DENO_NO_UPDATE_CHECK", "1");
        }
        command.arg(input).arg(output);
        Ok(scripts::run(command, None, limit).await?)
    }
}
