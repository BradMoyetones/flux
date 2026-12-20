//! Ejecuta otro flujo y, si se le pide, espera a lo que devuelva.

use std::sync::Arc;

use async_trait::async_trait;
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Manager};

use crate::core::runs::{self, Launched};
use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Field, NodeSpec, LOGIC};
use crate::errors::AppError;
use crate::models::workflow::Workflow;
use crate::state::AppState;

pub struct SubflowPlugin {
    pub app: AppHandle,
}

pub fn spec() -> NodeSpec {
    NodeSpec {
        node_type: "subflow",
        label: "Ejecutar otro flujo",
        description: "Lanza otro de tus flujos y usa lo que devuelve.",
        icon: "Workflow",
        color: "#8b5cf6",
        category: LOGIC,
        summary: &["workflowName"],
        external: true,
        fields: vec![
            Field::custom("workflowId", "Flujo", "workflow", "")
                .required()
                .help("Se ejecuta tal como está guardado, desde su «Manual»."),
            Field::hidden("workflowName"),
            Field::workflow_inputs("inputs", "Datos de entrada", "workflowId"),
            Field::toggle("wait", "Esperar a que termine", true)
                .help("Al terminar, este nodo devuelve lo mismo que el último nodo del otro flujo."),
        ],
        ..Default::default()
    }
}

#[async_trait]
impl NodePlugin for SubflowPlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    async fn execute(&self, Call { config, ctx, .. }: Call<'_>) -> Result<Output, Failure> {
        let workflow = self.find(config).await.map_err(|e| Failure::permanent(e.to_string()))?;
        let name = workflow.name.clone();
        let launched = runs::call(&self.app, workflow, given(&config["inputs"]), ctx).map_err(|e| match e {
            // Con reintentos puede encontrarlo libre.
            AppError::AlreadyRunning(_) => {
                format!("«{name}» ya se está ejecutando. En sus ajustes puedes elegir que haga cola o que corra a la vez").into()
            }
            AppError::TooManyRuns(..) => e.to_string().into(),
            _ => Failure::permanent(e.to_string()),
        })?;
        if config["wait"] == false {
            return Ok(json!({ "started": true }).into());
        }
        let mut run = Waited { app: &self.app, launched };
        match (&mut run.launched.outcome).await {
            Ok(result) => Ok(result.map_err(|error| format!("«{name}»: {error}"))?.into()),
            Err(_) => Err(Failure::permanent(format!("«{name}» se detuvo antes de terminar"))),
        }
    }
}

impl SubflowPlugin {
    async fn find(&self, config: &Value) -> Result<Workflow, AppError> {
        let state = Arc::clone(self.app.state::<Arc<AppState>>().inner());
        let id = config["workflowId"].as_str().unwrap_or_default().to_string();
        let found = tauri::async_runtime::spawn_blocking(move || state.library.find(&id)).await??;
        found.ok_or_else(|| {
            let name = config["workflowName"].as_str().unwrap_or_default();
            AppError::InvalidConfig(format!("No se encuentra el flujo «{name}»: se borró, está dañado o su carpeta ya no está en Flux"))
        })
    }
}

/// Los datos de entrada que da el nodo, por clave. Los que no están van con su valor por defecto.
fn given(rows: &Value) -> Map<String, Value> {
    let rows = rows.as_array().into_iter().flatten();
    rows.filter_map(|row| Some((row["key"].as_str()?.to_string(), row["value"].clone()))).collect()
}

/// Un flujo al que se espera: si se detiene este, aquel no puede quedarse corriendo solo.
struct Waited<'a> {
    app: &'a AppHandle,
    launched: Launched,
}

impl Drop for Waited<'_> {
    fn drop(&mut self) {
        let _ = runs::stop_run(self.app, &self.launched.workflow_id, Some(&self.launched.run_id));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_rows_become_values_that_keep_their_type() {
        let rows = json!([{ "key": "total", "value": 7 }, { "key": "cliente", "value": { "id": 1 } }]);
        assert_eq!(Value::Object(given(&rows)), json!({ "total": 7, "cliente": { "id": 1 } }));
        assert!(given(&Value::Null).is_empty());
    }
}
