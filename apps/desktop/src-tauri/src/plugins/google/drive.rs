//! Sube, busca y descarga archivos de Google Drive.

use std::path::Path;
use std::sync::Arc;

use async_trait::async_trait;
use reqwest::header::{CONTENT_LENGTH, CONTENT_TYPE, LOCATION};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::io::AsyncWriteExt;

use super::{account, free_path, id_in, read, url};
use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Browse, Connector, Field, NodeSpec, GOOGLE};
use crate::services::google::{self, Google, Service, Session};

pub struct DrivePlugin(pub Arc<Google>);

pub(super) const API: &str = "https://www.googleapis.com/drive/v3/files";
const UPLOAD: &str = "https://www.googleapis.com/upload/drive/v3/files";
pub(super) const FIELDS: &str = "id,name,mimeType,modifiedTime,size,webViewLink";
const MAX_FOUND: i64 = 1_000;

pub fn spec() -> NodeSpec {
    NodeSpec {
        node_type: "google_drive",
        label: "Google Drive",
        description: "Sube, busca y descarga archivos de Google Drive.",
        icon: "HardDrive",
        color: "#fbbc04",
        category: GOOGLE,
        summary: &["action", "path", "name", "file"],
        external: true,
        connector: Some(Connector { id: "google-drive", account: "account" }),
        fields: vec![
            account("google-drive-account"),
            Field::select("action", "Acción", &[("upload", "Subir un archivo"), ("search", "Buscar archivos"), ("download", "Descargar un archivo")]),
            Field::text("path", "Archivo").required().when("action", ["upload"]).example("C:\\informes\\ventas.pdf").browse(Browse::File),
            Field::text("name", "Nombre en Drive").when("action", ["upload"]).placeholder("El mismo"),
            Field::text("name", "Que contenga en el nombre").when("action", ["search"]).example("factura"),
            Field::text("folder", "Carpeta de Drive")
                .when("action", ["upload", "search"])
                .placeholder("https://drive.google.com/drive/folders/…")
                .help("Pega su enlace. Vacío: al subir, Mi unidad; al buscar, todas."),
            Field::toggle("replace", "Reemplazar el que se llame igual", false)
                .when("action", ["upload"])
                .help("Conserva el mismo enlace. Si no, Drive guarda los dos."),
            Field::number("limit", "Máximo", 20).when("action", ["search"]).help("Del que cambió hace menos al que hace más."),
            Field::text("file", "Archivo").required().when("action", ["download"]).example("{{google_drive_1.files.0.id}}").help("Su enlace o su id."),
            Field::text("to", "Guardar en la carpeta")
                .required()
                .when("action", ["download"])
                .example("C:\\descargas")
                .browse(Browse::Folder)
                .help("Los documentos de Google se guardan como Word, Excel o PowerPoint."),
        ],
        ..Default::default()
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
enum Action {
    Upload { path: String, name: String, folder: String, replace: bool },
    Search { name: String, folder: String, limit: i64 },
    Download { file: String, to: String },
}

#[async_trait]
impl NodePlugin for DrivePlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    fn acts(&self, config: &Value) -> bool {
        config["action"].as_str().is_none_or(|action| action == "upload")
    }

    async fn execute(&self, Call { config, .. }: Call<'_>) -> Result<Output, Failure> {
        let drive = self.0.session(config["account"].as_str().unwrap_or_default(), Service::GoogleDrive).map_err(Failure::permanent)?;
        let done = match read(config)? {
            Action::Upload { path, name, folder, replace } => {
                let path = Path::new(path.trim());
                let own = path.file_name().unwrap_or_default().to_string_lossy();
                let name = if name.trim().is_empty() { own.as_ref() } else { name.trim() };
                upload(&drive, path, name, id_in(&folder), replace).await?
            }
            Action::Search { name, folder, limit } => {
                let found = search(&drive, &query("contains", name.trim(), id_in(&folder)), limit.clamp(1, MAX_FOUND)).await?;
                let files: Vec<_> = found.iter().map(describe).collect();
                json!({ "count": files.len(), "files": files })
            }
            Action::Download { file, to } => download(&drive, id_in(&file), &to).await?,
        };
        Ok(done.into())
    }
}

/// Lo lee del disco a medida que lo sube, sin cargar el archivo entero en memoria.
async fn upload(drive: &Session<'_>, path: &Path, name: &str, folder: &str, replace: bool) -> Result<Value, Failure> {
    let lost = |e| Failure::permanent(format!("No se pudo leer «{}»: {e}", path.display()));
    let data = std::fs::metadata(path).map_err(lost)?;
    if data.is_dir() {
        return Err(Failure::permanent(format!("«{}» es una carpeta, no un archivo", path.display())));
    }
    let (size, mime) = (data.len(), mime_guess::from_path(path).first_or_octet_stream().to_string());

    let before = if replace { search(drive, &query("=", name, if folder.is_empty() { "root" } else { folder }), 1).await? } else { Vec::new() };
    // Al reemplazar, el archivo ya está en su carpeta.
    let (method, target, about) = match before.first().and_then(|file| file["id"].as_str()) {
        Some(id) => (Method::PATCH, url(UPLOAD, &[id]), json!({ "name": name })),
        None if folder.is_empty() => (Method::POST, UPLOAD.to_string(), json!({ "name": name })),
        None => (Method::POST, UPLOAD.to_string(), json!({ "name": name, "parents": [folder] })),
    };
    let query = [("uploadType", "resumable"), ("supportsAllDrives", "true"), ("fields", FIELDS)];
    let open = |http: &reqwest::Client| Ok(http.request(method.clone(), google::at(&target)).query(&query).header("X-Upload-Content-Type", &mime).json(&about));
    let opened = drive.send(open).await?;
    let place = opened.headers().get(LOCATION).and_then(|place| place.to_str().ok()).ok_or_else(|| "Google Drive no dijo dónde subir el archivo".to_string())?;

    let put = |http: &reqwest::Client| {
        let content = tokio::fs::File::from_std(std::fs::File::open(path).map_err(lost)?);
        Ok(http.put(place).header(CONTENT_TYPE, &mime).header(CONTENT_LENGTH, size).body(content))
    };
    Ok(describe(&google::read(drive.send(put).await?).await?))
}

pub(super) async fn search(drive: &Session<'_>, query: &str, limit: i64) -> Result<Vec<Value>, Failure> {
    let (fields, limit) = (format!("files({FIELDS})"), limit.to_string());
    let search = [
        ("q", query),
        ("pageSize", &limit),
        ("fields", &fields),
        ("orderBy", "modifiedTime desc"),
        ("supportsAllDrives", "true"),
        ("includeItemsFromAllDrives", "true"),
    ];
    let mut found = drive.get(API, &search).await?;
    Ok(found["files"].as_array_mut().map(std::mem::take).unwrap_or_default())
}

async fn download(drive: &Session<'_>, id: &str, folder: &str) -> Result<Value, Failure> {
    let about = drive.get(&url(API, &[id]), &[("fields", FIELDS), ("supportsAllDrives", "true")]).await?;
    let (name, mime) = (about["name"].as_str().unwrap_or_default(), about["mimeType"].as_str().unwrap_or_default());
    let (name, target, query) = match mime.strip_prefix("application/vnd.google-apps.") {
        None => (name.to_string(), url(API, &[id]), vec![("alt", "media"), ("supportsAllDrives", "true")]),
        // No son archivos: hay que pedirle a Google que los convierta en uno.
        Some(kind) => {
            let (mime, extension) = export(kind).ok_or_else(|| Failure::permanent(format!("«{name}» no es un archivo que se pueda descargar")))?;
            (format!("{name}.{extension}"), url(API, &[id, "export"]), vec![("mimeType", mime)])
        }
    };
    let path = free_path(folder, &name)?;
    let reply = drive.send(|http| Ok(http.get(google::at(&target)).query(&query))).await?;
    if let Err(failure) = save(reply, &path).await {
        // A medias no le sirve a nadie, y parecería entero.
        let _ = tokio::fs::remove_file(&path).await;
        return Err(failure);
    }
    let size = tokio::fs::metadata(&path).await.map(|data| data.len()).unwrap_or_default();
    Ok(json!({ "path": path.to_string_lossy(), "name": path.file_name().unwrap_or_default().to_string_lossy(), "size": size }))
}

async fn save(mut reply: reqwest::Response, path: &Path) -> Result<(), Failure> {
    let full = |e| Failure::permanent(format!("No se pudo guardar «{}»: {e}", path.display()));
    let mut file = tokio::fs::File::create(path).await.map_err(full)?;
    while let Some(chunk) = reply.chunk().await.map_err(|e| format!("Se cortó la descarga: {}", e.without_url()))? {
        file.write_all(&chunk).await.map_err(full)?;
    }
    file.flush().await.map_err(full)
}

/// En qué se convierte un documento de Google.
fn export(kind: &str) -> Option<(&'static str, &'static str)> {
    Some(match kind {
        "document" => ("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"),
        "spreadsheet" => ("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"),
        "presentation" => ("application/vnd.openxmlformats-officedocument.presentationml.presentation", "pptx"),
        "drawing" => ("application/pdf", "pdf"),
        _ => return None,
    })
}

/// https://developers.google.com/workspace/drive/api/guides/search-files
pub(super) fn query(how: &str, name: &str, folder: &str) -> String {
    let quoted = |text: &str| format!("'{}'", text.replace('\\', r"\\").replace('\'', r"\'"));
    let mut query = "trashed = false".to_string();
    if !name.is_empty() {
        query += &format!(" and name {how} {}", quoted(name));
    }
    if !folder.is_empty() {
        query += &format!(" and {} in parents", quoted(folder));
    }
    query
}

pub(super) fn describe(file: &Value) -> Value {
    json!({
        "id": file["id"],
        "name": file["name"],
        "type": file["mimeType"],
        "modifiedAt": file["modifiedTime"],
        // Google lo manda como texto. Sus documentos no tienen.
        "size": file["size"].as_str().and_then(|size| size.parse::<u64>().ok()),
        "link": file["webViewLink"],
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_cannot_change_the_search() {
        assert_eq!(query("contains", "", ""), "trashed = false");
        assert_eq!(query("=", r"L'été\", "abc"), r"trashed = false and name = 'L\'été\\' and 'abc' in parents");
    }
}
