use async_trait::async_trait;

use super::trigger;
use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Field, NodeSpec};
use crate::models::workflow::FOLDER;
use crate::services::folder::Watch;

/// Empieza el flujo cuando pasa algo en una carpeta. Vigilarla es cosa de `services::scheduler`.
pub struct FolderPlugin;

pub fn spec() -> NodeSpec {
    NodeSpec {
        node_type: FOLDER,
        label: "Carpeta",
        description: "Empieza solo cuando aparece, cambia o se borra un archivo. Una vez por cada archivo.",
        icon: "FolderSearch",
        summary: &["folder", "filter"],
        fields: vec![
            Field::custom("folder", "Carpeta", "folder", "")
                .required()
                .help("Se vigila mientras Flux está abierto. Lo que ya hay dentro no cuenta."),
            Field::select(
                "event",
                "Cuándo",
                &[("created", "Aparece un archivo"), ("modified", "Cambia un archivo"), ("deleted", "Se borra un archivo")],
            ),
            Field::text("filter", "Solo estos archivos")
                .placeholder("*.pdf, factura-*")
                .help("Separados por comas. Vacío es cualquiera."),
            Field::toggle("subfolders", "También en las subcarpetas", false),
        ],
        ..trigger::base()
    }
}

#[async_trait]
impl NodePlugin for FolderPlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    async fn execute(&self, Call { ctx, node_id, config, .. }: Call<'_>) -> Result<Output, Failure> {
        // El archivo lo deja quien lanza el flujo. A mano no hay ninguno: se usa el último que se tocó.
        let file = match ctx.result(node_id) {
            Some(file) => file,
            None => {
                let watch = Watch::new(config)?;
                let latest = tauri::async_runtime::spawn_blocking(move || watch.latest());
                latest.await.map_err(|e| e.to_string())??
            }
        };
        Ok(trigger::started(ctx, file).into())
    }
}
