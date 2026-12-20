use std::io::Write;
use std::path::{Component, Path, PathBuf};
use ignore::WalkBuilder;
use serde_json::Value;
use crate::errors::AppError;
use crate::models::workflow::{Workflow, WorkflowMetadata};

/// Escanea los workspaces y devuelve SOLO las rutas absolutas de los archivos .flux.
/// No lee ningún archivo. Es pura iteración del filesystem, igual que un ls recursivo.
pub fn scan_flux_paths(workspaces: &[String]) -> Vec<FluxEntry> {
    let mut entries = Vec::new();

    for workspace in workspaces {
        let walker = WalkBuilder::new(workspace).build();

        for entry in walker.filter_map(Result::ok) {
                let path = entry.path();

                if path.is_file() && path.extension().and_then(|s| s.to_str()) == Some("flux") {
                    let path_text = path.to_string_lossy().to_string();
                    // El nombre que escribió el usuario; el del archivo no admite todas las letras.
                    let name = read_json(&path_text)
                        .and_then(|v| v["name"].as_str().map(str::trim).filter(|n| !n.is_empty()).map(String::from))
                        .or_else(|| path.file_stem().map(|s| s.to_string_lossy().to_string()))
                        .unwrap_or_default();

                    entries.push(FluxEntry {
                        name,
                        path: path_text,
                        workspace: workspace.clone(),
                    });
                }
        }
    }

    entries
}

/// Guarda un workflow en disco. Requiere ruta absoluta.
fn save_workflow_file(path: &str, content: &str) -> Result<(), AppError> {
    let path_buf = PathBuf::from(path);
    if !path_buf.is_absolute() {
        return Err(AppError::InvalidConfig("Se requiere una ruta absoluta para guardar el workflow".into()));
    }
    write_atomic(&path_buf, content)
}

/// Crea un workflow nuevo. Falla si el archivo ya existe: nunca pisa otro flujo.
pub fn create_workflow_file(path: &str, content: &str) -> Result<(), AppError> {
    // `create_new` reserva el nombre de forma atómica (también en discos que no
    // distinguen mayúsculas), así dos creaciones a la vez no se pisan.
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::AlreadyExists => {
                AppError::Storage("Ya existe un flujo con ese nombre en este workspace".into())
            }
            _ => AppError::Storage(e.to_string()),
        })?;

    save_workflow_file(path, content).inspect_err(|_| {
        let _ = std::fs::remove_file(path);
    })
}

/// Escritura atómica: escribe a un temporal en el mismo directorio, hace fsync y
/// renombra. Un crash a mitad de escritura nunca deja un `.flux` truncado.
pub fn write_atomic(path: &Path, content: &str) -> Result<(), AppError> {
    let dir = path.parent().ok_or_else(|| AppError::InvalidConfig("Ruta sin directorio padre".into()))?;
    let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("workflow.flux");
    let tmp = dir.join(format!(".{file_name}.tmp-{}", std::process::id()));

    let result = (|| -> std::io::Result<()> {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(content.as_bytes())?;
        f.sync_all()?;
        std::fs::rename(&tmp, path)
    })();

    if let Err(e) = result {
        let _ = std::fs::remove_file(&tmp);
        return Err(AppError::Storage(e.to_string()));
    }
    Ok(())
}

/// Garantiza que `path` es un `.flux` dentro de uno de los workspaces registrados.
/// Protege los comandos de lectura/escritura/borrado frente a rutas arbitrarias
/// (`..`, symlinks, otras carpetas del disco).
pub fn ensure_workflow_path(workspaces: &[String], path: &str) -> Result<(), AppError> {
    let p = Path::new(path);
    if !p.is_absolute() {
        return Err(AppError::InvalidConfig("Se requiere una ruta absoluta".into()));
    }
    if p.extension().and_then(|e| e.to_str()) != Some("flux") {
        return Err(AppError::InvalidConfig("Solo se permiten archivos .flux".into()));
    }
    if p.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(AppError::InvalidConfig("La ruta no puede contener '..'".into()));
    }

    let file_name = p.file_name().ok_or_else(|| AppError::InvalidConfig("Ruta sin nombre de archivo".into()))?;
    let parent = p.parent().ok_or_else(|| AppError::InvalidConfig("Ruta sin directorio padre".into()))?;
    let canon_parent = parent
        .canonicalize()
        .map_err(|e| AppError::Storage(format!("Directorio inválido '{}': {e}", parent.display())))?;
    let candidate = canon_parent.join(file_name);
    // Si el archivo ya existe y es un symlink, validamos su destino real.
    let candidate = if candidate.exists() {
        candidate.canonicalize().map_err(|e| AppError::Storage(e.to_string()))?
    } else {
        candidate
    };

    let allowed = workspaces
        .iter()
        .filter_map(|w| Path::new(w).canonicalize().ok())
        .any(|w| candidate.starts_with(&w));

    if allowed {
        Ok(())
    } else {
        Err(AppError::InvalidConfig("La ruta está fuera de los workspaces registrados".into()))
    }
}

/// Contenido actual del `.flux`, o `None` si no existe o no es JSON.
fn read_json(path: &str) -> Option<Value> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}

/// Guarda un flujo encima del archivo que hay en `path`. Si ese archivo tenía partes
/// dañadas, que el editor no pudo mostrar, antes deja una copia al lado.
pub fn save_workflow(path: &str, workflow: &Workflow) -> Result<(), AppError> {
    let disk = read_json(path);
    let content = serde_json::to_string_pretty(&workflow.to_saved(disk.clone())?)?;
    if disk.is_some_and(|d| Workflow::from_saved(d).is_ok_and(|(_, problems)| !problems.is_empty())) {
        let stamp = chrono::Utc::now().format("%Y%m%dT%H%M%S");
        std::fs::copy(path, format!("{path}.bak-{stamp}"))?;
    }
    save_workflow_file(path, &content)
}

/// Actualiza SOLO `metadata.last_execution` y `metadata.total_executions` del `.flux`
/// que hay actualmente en disco (no el snapshot en memoria del ejecutor).
/// Devuelve `None` — sin escribir nada — si el archivo ya no existe, no se puede
/// leer, o ahora contiene otro workflow (renombrado/movido/reemplazado).
pub fn touch_workflow_metadata(path: &str, workflow_id: &str) -> Option<WorkflowMetadata> {
    let mut value = read_json(path)?;
    if value.get("id").and_then(|v| v.as_str()) != Some(workflow_id) {
        return None;
    }

    let mut meta: WorkflowMetadata = value
        .get("metadata")
        .and_then(|m| serde_json::from_value(m.clone()).ok())
        .unwrap_or_default();
    meta.last_execution = Some(chrono::Utc::now().to_rfc3339());
    meta.total_executions += 1;

    value["metadata"] = serde_json::to_value(&meta).ok()?;
    let out = serde_json::to_string_pretty(&value).ok()?;
    write_atomic(Path::new(path), &out).ok()?;
    Some(meta)
}

/// Mueve un archivo .flux a la papelera del sistema. Requiere ruta absoluta.
pub fn delete_workflow_file(path: &str) -> Result<(), AppError> {
    let path_buf = PathBuf::from(path);
    if !path_buf.is_absolute() {
        return Err(AppError::InvalidConfig("Se requiere una ruta absoluta para eliminar el workflow".into()));
    }
    if !path_buf.exists() {
        return Err(AppError::Storage(format!("El archivo no existe: {}", path)));
    }

    #[allow(unused_mut)]
    let mut trash = trash::TrashContext::default();
    // El método por defecto automatiza Finder y macOS pediría permiso al usuario.
    #[cfg(target_os = "macos")]
    {
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        trash.set_delete_method(DeleteMethod::NsFileManager);
    }
    trash
        .delete(&path_buf)
        .map_err(|e| AppError::Storage(format!("No se pudo mover a la papelera: {e}")))
}

/// Nombre de archivo para un flujo. Solo letras seguras: nunca separadores de ruta ni '..'.
fn file_name_for(name: &str) -> Result<String, AppError> {
    let stem: String = name
        .trim()
        .to_lowercase()
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .collect();
    match stem.trim_matches('-') {
        "" => Err(AppError::InvalidConfig("El nombre del flujo no es válido".into())),
        stem => Ok(format!("{stem}.flux")),
    }
}

/// Crea un flujo vacío con el primer nombre libre de la carpeta: «Flujo nuevo», «Flujo nuevo 2»…
pub fn create_empty_workflow(workspace: &str) -> Result<FluxEntry, AppError> {
    let mut number = 1;
    let (name, path) = loop {
        let name = if number == 1 { "Flujo nuevo".to_string() } else { format!("Flujo nuevo {number}") };
        let path = Path::new(workspace).join(file_name_for(&name)?);
        if !path.exists() {
            break (name, path.to_string_lossy().to_string());
        }
        number += 1;
    };
    let workflow = Workflow {
        schema_version: crate::models::workflow::SCHEMA_VERSION,
        id: uuid::Uuid::new_v4().to_string(),
        name: name.clone(),
        description: None,
        path: None,
        metadata: None,
        inputs: vec![],
        overlap: Default::default(),
        nodes: vec![],
        edges: vec![],
        notes: vec![],
    };
    create_workflow_file(&path, &serde_json::to_string_pretty(&workflow.to_saved(None)?)?)?;
    Ok(FluxEntry { name, path, workspace: workspace.to_string() })
}

/// Por qué no se puede leer una carpeta, si no se puede.
pub fn workspace_problem(path: &str) -> Option<String> {
    use std::io::ErrorKind;
    let error = std::fs::read_dir(path).err()?;
    Some(match error.kind() {
        ErrorKind::NotFound => "La carpeta no existe o el disco no está conectado.".into(),
        ErrorKind::PermissionDenied => "Flux no tiene permiso para leer esta carpeta.".into(),
        _ => error.to_string(),
    })
}

/// Renombra un archivo .flux en disco y devuelve la nueva ruta.
pub fn rename_workflow_file(old_path: &str, new_name: &str) -> Result<String, AppError> {
    let old_buf = PathBuf::from(old_path);
    if !old_buf.is_absolute() {
        return Err(AppError::InvalidConfig("Se requiere una ruta absoluta para renombrar el workflow".into()));
    }
    if !old_buf.exists() {
        return Err(AppError::Storage(format!("El archivo no existe: {}", old_path)));
    }
    let parent = old_buf.parent().ok_or_else(|| AppError::InvalidConfig("Ruta sin directorio padre".into()))?;
    
    let new_buf = parent.join(file_name_for(new_name)?);

    if new_buf.exists() {
        // Podríamos retornar la ruta existente si es igual, pero por simplicidad de momento:
        if new_buf != old_buf {
            return Err(AppError::Storage("Ya existe un flujo con ese nombre en este workspace".into()));
        }
        return Ok(new_buf.to_string_lossy().to_string());
    }

    std::fs::rename(&old_buf, &new_buf).map_err(|e| AppError::Storage(e.to_string()))?;

    Ok(new_buf.to_string_lossy().to_string())
}

/// Entrada ligera del índice — solo metadatos derivados del filesystem.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct FluxEntry {
    pub name: String,
    pub path: String,
    pub workspace: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_workspace(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("flux-test-{tag}-{}-{}", std::process::id(), uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir.canonicalize().unwrap()
    }

    #[test]
    fn path_validation_only_allows_flux_files_inside_workspaces() {
        let ws = temp_workspace("paths");
        let outside = temp_workspace("outside");
        let workspaces = vec![ws.to_string_lossy().to_string()];

        let ok = ws.join("a.flux");
        assert!(ensure_workflow_path(&workspaces, ok.to_str().unwrap()).is_ok());

        // fuera del workspace
        assert!(ensure_workflow_path(&workspaces, outside.join("a.flux").to_str().unwrap()).is_err());
        // extensión incorrecta
        assert!(ensure_workflow_path(&workspaces, ws.join("passwd").to_str().unwrap()).is_err());
        assert!(ensure_workflow_path(&workspaces, ws.join("a.json").to_str().unwrap()).is_err());
        // traversal
        let sneaky = format!("{}/../{}/a.flux", ws.display(), outside.file_name().unwrap().to_string_lossy());
        assert!(ensure_workflow_path(&workspaces, &sneaky).is_err());
        // relativa
        assert!(ensure_workflow_path(&workspaces, "a.flux").is_err());
        // un workspace con prefijo parecido no cuenta como "dentro"
        let sibling = PathBuf::from(format!("{}-evil", ws.display()));
        std::fs::create_dir_all(&sibling).unwrap();
        assert!(ensure_workflow_path(&workspaces, sibling.join("a.flux").to_str().unwrap()).is_err());

        let _ = std::fs::remove_dir_all(&ws);
        let _ = std::fs::remove_dir_all(&outside);
        let _ = std::fs::remove_dir_all(&sibling);
    }

    #[cfg(unix)]
    #[test]
    fn symlink_escaping_the_workspace_is_rejected() {
        let ws = temp_workspace("symlink");
        let outside = temp_workspace("symlink-target");
        let target = outside.join("secret.flux");
        std::fs::write(&target, "{}").unwrap();
        let link = ws.join("link.flux");
        std::os::unix::fs::symlink(&target, &link).unwrap();

        let workspaces = vec![ws.to_string_lossy().to_string()];
        assert!(ensure_workflow_path(&workspaces, link.to_str().unwrap()).is_err());

        let _ = std::fs::remove_dir_all(&ws);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[test]
    fn touch_metadata_updates_only_metadata_and_keeps_user_edits() {
        let ws = temp_workspace("meta");
        let file = ws.join("w.flux");
        std::fs::write(
            &file,
            r#"{"id":"abc","name":"Editado por el usuario","extra":42,"nodes":[],"edges":[],"trigger":{"type":"manual"}}"#,
        )
        .unwrap();
        let path = file.to_str().unwrap();

        let meta = touch_workflow_metadata(path, "abc").unwrap();
        assert_eq!(meta.total_executions, 1);
        let meta = touch_workflow_metadata(path, "abc").unwrap();
        assert_eq!(meta.total_executions, 2);

        let v: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(v["name"], "Editado por el usuario"); // contenido del usuario intacto
        assert_eq!(v["extra"], 42);                      // campos desconocidos preservados
        assert_eq!(v["metadata"]["total_executions"], 2);

        // otro workflow ocupa esa ruta → no se toca
        assert!(touch_workflow_metadata(path, "otro-id").is_none());
        // archivo inexistente (renombrado/borrado) → no se recrea
        let gone = ws.join("gone.flux");
        assert!(touch_workflow_metadata(gone.to_str().unwrap(), "abc").is_none());
        assert!(!gone.exists());

        let _ = std::fs::remove_dir_all(&ws);
    }

    #[test]
    fn creating_a_workflow_never_overwrites_an_existing_one() {
        let ws = temp_workspace("create");
        let file = ws.join("ventas.flux");
        let path = file.to_str().unwrap();

        create_workflow_file(path, "original").unwrap();
        assert!(create_workflow_file(path, "nuevo").is_err());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "original");

        let _ = std::fs::remove_dir_all(&ws);
    }

    #[test]
    fn saving_over_a_damaged_file_leaves_a_copy() {
        let ws = temp_workspace("damaged");
        let file = ws.join("w.flux");
        let path = file.to_str().unwrap();
        let damaged = r#"{"id":"w","name":"W","trigger":{"type":"manual"},"edges":[],"nodes":[{"label":"Roto"}]}"#;
        std::fs::write(&file, damaged).unwrap();

        let (flow, problems) = Workflow::from_saved(serde_json::from_str(damaged).unwrap()).unwrap();
        assert_eq!(problems.len(), 1);
        save_workflow(path, &flow).unwrap();
        save_workflow(path, &flow).unwrap(); // ya está sano: no hace otra copia

        let copies: Vec<_> = std::fs::read_dir(&ws).unwrap().flatten().map(|e| e.path()).filter(|p| *p != file).collect();
        assert_eq!(copies.len(), 1);
        assert_eq!(std::fs::read_to_string(&copies[0]).unwrap(), damaged);

        let _ = std::fs::remove_dir_all(&ws);
    }

    #[test]
    fn new_workflows_take_the_first_free_name() {
        let ws = temp_workspace("new");
        let folder = ws.to_str().unwrap();
        create_empty_workflow(folder).unwrap();
        assert_eq!(create_empty_workflow(folder).unwrap().name, "Flujo nuevo 2");

        std::fs::write(ws.join("roto.flux"), "{").unwrap();
        let mut names: Vec<_> = scan_flux_paths(&[folder.to_string()]).into_iter().map(|e| e.name).collect();
        names.sort();
        assert_eq!(names, ["Flujo nuevo", "Flujo nuevo 2", "roto"]);
        assert!(workspace_problem(folder).is_none());

        let _ = std::fs::remove_dir_all(&ws);
        assert!(workspace_problem(folder).is_some());
    }

    #[test]
    fn rename_sanitizes_the_new_name() {
        let ws = temp_workspace("rename");
        let old = ws.join("a.flux");
        std::fs::write(&old, "{}").unwrap();

        let new_path = rename_workflow_file(old.to_str().unwrap(), "../../Mi Flujo/Ventas").unwrap();
        let new_path = PathBuf::from(new_path);
        assert_eq!(new_path.parent().unwrap(), ws.as_path()); // nunca escapa del directorio
        assert_eq!(new_path.file_name().unwrap(), "mi-flujo-ventas.flux");

        let _ = std::fs::remove_dir_all(&ws);
    }

    #[test]
    fn atomic_write_replaces_content_and_leaves_no_temp_files() {
        let ws = temp_workspace("atomic");
        let file = ws.join("w.flux");
        write_atomic(&file, "uno").unwrap();
        write_atomic(&file, "dos").unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "dos");
        let leftovers: Vec<_> = std::fs::read_dir(&ws).unwrap().filter_map(Result::ok).collect();
        assert_eq!(leftovers.len(), 1);
        let _ = std::fs::remove_dir_all(&ws);
    }
}
