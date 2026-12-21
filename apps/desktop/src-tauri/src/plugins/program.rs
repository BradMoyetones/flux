//! Ejecuta un programa del equipo (un .exe, `go run`, `node`, un .bat…) sin pasar por una terminal.

use std::path::Path;

use async_trait::async_trait;
use serde_json::{json, Value};
use tauri::AppHandle;
use tokio::process::Command;

use super::script::{check_allowed, time_limit};
use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Field, NodeSpec, CODE};
use crate::services::scripts::{self, PROGRAM};

pub struct ProgramPlugin {
    pub app: AppHandle,
}

pub fn spec() -> NodeSpec {
    NodeSpec {
        node_type: PROGRAM,
        label: "Programa",
        description: "Ejecuta un programa de este equipo y entrega lo que escribe.",
        icon: "SquareTerminal",
        color: "#475569",
        category: CODE,
        summary: &["command"],
        fields: vec![
            Field::code("command", "Orden", false).required().placeholder("go run main.go").help(
                "Se ejecuta tal cual, sin terminal: para órdenes de la terminal usa cmd /c … o powershell -Command …. \
                 Si escribe JSON, queda en {{este_nodo.data.data}}.",
            ),
            Field::code("folder", "Carpeta", false).placeholder("La carpeta de datos de Flux"),
            Field::multiline("input", "Entrada").help("Lo recibe por la entrada estándar. Aquí sí puedes usar {{ }}."),
            Field::number("timeout", "Tiempo máximo (segundos)", 300),
            Field::custom("permission", "Permiso", "program-permission", ""),
        ],
        external: true,
        ..Default::default()
    }
}

#[async_trait]
impl NodePlugin for ProgramPlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    async fn execute(&self, Call { config, .. }: Call<'_>) -> Result<Output, Failure> {
        check_allowed(&self.app, PROGRAM, config)?;
        let parts = scripts::split_command(config["command"].as_str().unwrap_or_default()).map_err(Failure::permanent)?;
        let mut command = Command::new(scripts::resolve(&parts[0]));
        command.args(&parts[1..]);
        match config["folder"].as_str().map(str::trim).filter(|f| !f.is_empty()) {
            Some(folder) if !Path::new(folder).is_dir() => return Err(Failure::permanent(format!("No existe la carpeta «{folder}»"))),
            Some(folder) => command.current_dir(folder),
            None => command.current_dir(tauri::Manager::path(&self.app).app_data_dir().map_err(|e| e.to_string())?),
        };
        let input = config["input"].as_str().filter(|s| !s.is_empty()).map(str::to_string);
        let ran = scripts::run(command, input, time_limit(config)).await?;
        if ran.code != Some(0) {
            return Err(ran.failure().into());
        }
        let data = serde_json::from_str::<Value>(ran.stdout.trim()).unwrap_or(Value::Null);
        Ok(json!({ "stdout": ran.stdout, "stderr": ran.stderr, "exitCode": ran.code, "data": data }).into())
    }
}
