//! Los flujos guardados, por su id. El índice solo sabe dónde están los archivos.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};

use serde::Serialize;

use super::db::Db;
use crate::engine::spec::{active_fields, NodeSpec};
use crate::errors::AppError;
use crate::models::workflow::{FlowInput, Workflow};

/// Un flujo que se puede elegir para ejecutarlo desde otro.
#[derive(Serialize)]
pub struct WorkflowChoice {
    pub id: String,
    pub name: String,
    pub path: String,
    /// Lo que pide al empezar.
    pub inputs: Vec<FlowInput>,
}

/// Un flujo que usa cuentas de un conector.
#[derive(Debug, PartialEq, Serialize)]
pub struct ConnectorUse {
    pub name: String,
    pub path: String,
    pub accounts: Vec<String>,
}

pub struct Library {
    db: Arc<Db>,
    /// Dónde estaba cada flujo la última vez, para no leerlos todos en cada búsqueda.
    paths: Mutex<HashMap<String, String>>,
}

impl Library {
    pub fn new(db: Arc<Db>) -> Self {
        Self { db, paths: Mutex::default() }
    }

    /// Todos los que se pueden leer, en el orden del índice. Lee el disco.
    pub fn choices(&self) -> Result<Vec<WorkflowChoice>, AppError> {
        let files = self.db.list_index()?.into_iter().map(|entry| entry.path);
        let workflows = files.filter_map(|path| Some((read(&path).ok()?, path)));
        Ok(workflows.map(|(Workflow { id, name, inputs, .. }, path)| WorkflowChoice { id, name, path, inputs }).collect())
    }

    /// Los flujos guardados con algún nodo de ese conector, y con qué cuentas. Lee el disco.
    pub fn users_of(&self, connector: &str, specs: &[NodeSpec]) -> Result<Vec<ConnectorUse>, AppError> {
        let mut users = Vec::new();
        for entry in self.db.list_index()? {
            let Ok(workflow) = read(&entry.path) else { continue };
            let mut accounts: Vec<String> = Vec::new();
            for node in &workflow.nodes {
                let Some(spec) = specs.iter().find(|s| s.node_type == node.node_type) else { continue };
                let Some(link) = spec.connector.filter(|c| c.id == connector) else { continue };
                // Un nodo HTTP solo tiene acceso si se autentica con OAuth.
                let field = node.config.as_object().and_then(|config| active_fields(&spec.fields, config).find(|f| f.key == link.account));
                let Some(field) = field else { continue };
                let account = node.config[link.account].as_str().filter(|a| !a.is_empty()).or(field.default.as_str());
                accounts.extend(account.filter(|a| !accounts.iter().any(|known| known == a)).map(String::from));
            }
            if !accounts.is_empty() {
                users.push(ConnectorUse { name: workflow.name, path: entry.path, accounts });
            }
        }
        Ok(users)
    }

    /// El flujo con ese id, tal como está guardado. Lee el disco.
    pub fn find(&self, id: &str) -> Result<Option<Workflow>, AppError> {
        let known = self.paths.lock().unwrap_or_else(PoisonError::into_inner).get(id).cloned();
        let files = self.db.list_index()?.into_iter().map(|entry| entry.path);
        for path in known.into_iter().chain(files) {
            let Ok(workflow) = read(&path) else { continue };
            if workflow.id == id {
                self.paths.lock().unwrap_or_else(PoisonError::into_inner).insert(id.to_string(), path);
                return Ok(Some(workflow));
            }
        }
        Ok(None)
    }
}

/// Uno dañado no vale: nadie lo está mirando para ver qué le falta.
fn read(path: &str) -> Result<Workflow, AppError> {
    let (mut workflow, problems) = Workflow::from_saved(serde_json::from_str(&std::fs::read_to_string(path)?)?)?;
    if !problems.is_empty() {
        return Err(AppError::Storage(problems.join(". ")));
    }
    workflow.path = Some(path.to_string());
    Ok(workflow)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::storage::file_scanner::FluxEntry;

    #[test]
    fn a_workflow_is_found_by_its_id_also_after_moving() {
        let dir = std::env::temp_dir().join(format!("flux-library-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = |name: &str| dir.join(name).to_string_lossy().to_string();
        let entry = |name: &str| FluxEntry { name: name.into(), path: path(name), workspace: "ws".into() };
        let nodes = json!([
            { "id": "1", "name": "a", "type": "whatsapp", "config": { "sessionId": "trabajo" } },
            { "id": "2", "name": "b", "type": "whatsapp_message", "config": {} },
            { "id": "3", "name": "c", "type": "folder", "config": { "sessionId": "otra" } },
            { "id": "4", "name": "d", "type": "http", "config": { "authType": "oauth2", "oauthAccess": "CRM" } },
            { "id": "5", "name": "e", "type": "http", "config": { "authType": "none", "oauthAccess": "Viejo" } },
        ]);
        let file = |id: &str| {
            let nodes = if id == "b" { nodes.clone() } else { json!([]) };
            json!({ "id": id, "name": id, "inputs": [{ "key": "total", "type": "number" }], "nodes": nodes, "edges": [] }).to_string()
        };
        std::fs::write(path("a.flux"), file("a")).unwrap();
        std::fs::write(path("b.flux"), file("b")).unwrap();
        std::fs::write(path("roto.flux"), "{").unwrap();

        let library = Library::new(Arc::new(Db::open_in_memory().unwrap()));
        library.db.replace_index(&[entry("a.flux"), entry("b.flux"), entry("roto.flux")]).unwrap();
        let choices = library.choices().unwrap();
        assert_eq!(choices.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(), ["a", "b"]);
        assert_eq!(choices[0].inputs[0].key, "total");
        let specs = [crate::plugins::http::plugin::spec(), crate::plugins::whatsapp::plugin::spec(), crate::plugins::whatsapp::message::spec(), crate::plugins::folder::spec()];
        let used = ConnectorUse { name: "b".into(), path: path("b.flux"), accounts: vec!["trabajo".into(), "default".into()] };
        assert_eq!(library.users_of("whatsapp", &specs).unwrap(), [used]);
        assert_eq!(library.users_of("oauth2", &specs).unwrap()[0].accounts, ["CRM"]);
        assert!(library.users_of("otro", &specs).unwrap().is_empty());
        assert_eq!(library.find("b").unwrap().unwrap().path, Some(path("b.flux")));

        std::fs::rename(path("b.flux"), path("c.flux")).unwrap();
        library.db.rename_index(&path("b.flux"), &path("c.flux"), "c").unwrap();
        assert_eq!(library.find("b").unwrap().unwrap().path, Some(path("c.flux")));
        assert!(library.find("nadie").unwrap().is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
