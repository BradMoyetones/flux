use std::collections::{HashSet, VecDeque};

use async_trait::async_trait;
use serde::Deserialize;
use serde_json::Value;

use super::Source;
use crate::engine::registry::Failure;
use crate::engine::spec::{Connector, Field, NodeSpec};
use crate::plugins::google::drive::{describe, query, search, API, FIELDS};
use crate::plugins::google::{account, id_in};
use crate::plugins::trigger;
use crate::services::google::Session;

pub fn spec() -> NodeSpec {
    NodeSpec {
        node_type: "google_drive_file",
        label: "Archivo nuevo en Drive",
        description: "Empieza solo cuando aparece un archivo en una carpeta de Google Drive. Una vez por cada archivo.",
        icon: "HardDrive",
        connector: Some(Connector { id: "google-drive", account: "account" }),
        summary: &["account"],
        fields: vec![
            account("google-drive-account"),
            Field::text("folder", "Carpeta de Drive")
                .required()
                .placeholder("https://drive.google.com/drive/folders/…")
                .help("Pega su enlace. Se mira cada minuto mientras Flux está abierto, sin entrar en las subcarpetas."),
        ],
        ..trigger::base()
    }
}

#[derive(Deserialize)]
pub struct Files {
    folder: String,
    #[serde(skip)]
    known: Option<HashSet<String>>,
}

impl Files {
    fn query(&self) -> String {
        format!("{} and mimeType != 'application/vnd.google-apps.folder'", query("contains", "", id_in(&self.folder)))
    }

    /// Todos: uno que se mueve a la carpeta conserva sus fechas, así que no está entre los últimos.
    async fn all(&self, drive: &Session<'_>) -> Result<Vec<Value>, Failure> {
        let (wanted, fields) = (self.query(), format!("nextPageToken,files({FIELDS})"));
        let (mut files, mut page) = (Vec::new(), String::new());
        loop {
            let mut search = vec![
                ("q", wanted.as_str()),
                ("pageSize", "1000"),
                ("fields", &fields),
                ("orderBy", "createdTime"),
                ("supportsAllDrives", "true"),
                ("includeItemsFromAllDrives", "true"),
            ];
            search.extend((!page.is_empty()).then_some(("pageToken", page.as_str())));
            let mut found = drive.get(API, &search).await?;
            files.append(found["files"].as_array_mut().unwrap_or(&mut Vec::new()));
            match found["nextPageToken"].as_str() {
                Some(next) => page = next.to_string(),
                None => return Ok(files),
            }
        }
    }
}

#[async_trait]
impl Source for Files {
    async fn look(&mut self, drive: &Session<'_>, found: &mut VecDeque<Value>) -> Result<(), Failure> {
        let files = self.all(drive).await?;
        let first = self.known.is_none();
        let known = self.known.get_or_insert_default();
        let news = files.iter().filter(|file| known.insert(file["id"].as_str().unwrap_or_default().to_string()));
        let news: Vec<_> = news.map(describe).collect();
        if !first {
            found.extend(news);
        }
        Ok(())
    }

    async fn latest(&self, drive: &Session<'_>) -> Result<Value, Failure> {
        let found = search(drive, &self.query(), 1).await?;
        found.first().map(describe).ok_or_else(|| Failure::permanent("En la carpeta no hay ningún archivo con el que probar"))
    }
}
