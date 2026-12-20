use std::path::Path;
use std::sync::Arc;
use serde_json::Value;
use tauri::{AppHandle, State, command};
use tauri_plugin_opener::OpenerExt;
use crate::models::workflow::Workflow;
use crate::state::AppState;
use crate::storage::file_scanner::{
    scan_flux_paths, create_empty_workflow, save_workflow, delete_workflow_file, rename_workflow_file,
    ensure_workflow_path, workspace_problem,
};
use crate::storage::db::WorkflowSummary;
use crate::storage::library::WorkflowChoice;
use crate::errors::AppError;

fn join_error(e: tauri::Error) -> AppError {
    AppError::Internal(format!("spawn_blocking error: {e}"))
}

#[derive(serde::Serialize)]
pub struct Workspace {
    path: String,
    /// Por qué no se puede leer.
    error: Option<String>,
}

#[command]
pub async fn cmd_get_workspaces(state: State<'_, Arc<AppState>>) -> Result<Vec<Workspace>, AppError> {
    let workspaces = state.config.workspaces();
    tauri::async_runtime::spawn_blocking(move || {
        workspaces.into_iter().map(|path| Workspace { error: workspace_problem(&path), path }).collect()
    })
    .await
    .map_err(join_error)
}

/// Los flujos del índice, con su última ejecución y la próxima.
fn summaries(state: &AppState) -> Result<Vec<WorkflowSummary>, AppError> {
    let mut index = state.db.list_index()?;
    for scheduled in state.scheduler.scheduled() {
        if let Some(flow) = index.iter_mut().find(|f| Some(&f.path) == scheduled.path.as_ref()) {
            flow.active = true;
            flow.next_run = scheduled.next_run;
        }
    }
    Ok(index)
}

/// Abre la carpeta de un workspace con el explorador de archivos del sistema.
#[command]
pub async fn cmd_open_workspace(app: AppHandle, state: State<'_, Arc<AppState>>, path: String) -> Result<(), AppError> {
    if !state.config.workspaces().contains(&path) {
        return Err(AppError::InvalidConfig("El workspace no está registrado".into()));
    }
    app.opener().open_path(path, None::<&str>).map_err(|e| AppError::Storage(e.to_string()))
}

#[command]
pub async fn cmd_add_workspace(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    path: String,
) -> Result<Vec<WorkflowSummary>, AppError> {
    if !Path::new(&path).is_dir() {
        return Err(AppError::InvalidConfig(format!("'{path}' no es una carpeta válida")));
    }
    state.config.add_workspace(&app, path.clone())?;

    // Escanear solo este workspace nuevo (solo paths, sin leer archivos)
    let new_entries = tauri::async_runtime::spawn_blocking(move || scan_flux_paths(&[path]))
        .await
        .map_err(join_error)?;

    // Merge con el índice existente (los ya conocidos no se duplican)
    state.db.upsert_index_many(&new_entries)?;
    summaries(&state)
}

#[command]
pub async fn cmd_remove_workspace(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    path: String,
) -> Result<(), AppError> {
    state.config.remove_workspace(&app, &path)?;
    state.db.remove_workspace_index(&path)
}

/// Devuelve el índice de workflows (SQLite). No toca el filesystem.
#[command]
pub async fn cmd_scan_workflows(state: State<'_, Arc<AppState>>) -> Result<Vec<WorkflowSummary>, AppError> {
    summaries(&state)
}

/// Fuerza un re-escaneo completo de todos los workspaces y reconstruye el índice.
#[command]
pub async fn cmd_resync_workspaces(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<WorkflowSummary>, AppError> {
    let workspaces = state.config.workspaces();

    let entries = tauri::async_runtime::spawn_blocking(move || scan_flux_paths(&workspaces))
        .await
        .map_err(join_error)?;

    state.db.replace_index(&entries)?;
    summaries(&state)
}

#[command]
pub async fn cmd_save_workflow(
    state: State<'_, Arc<AppState>>,
    path: String,
    workflow: Workflow,
) -> Result<(), AppError> {
    let workspaces = state.config.workspaces();
    let (saved_path, name) = (path.clone(), workflow.name.clone());

    tauri::async_runtime::spawn_blocking(move || -> Result<(), AppError> {
        ensure_workflow_path(&workspaces, &path)?;

        save_workflow(&path, &workflow)
    })
    .await
    .map_err(join_error)??;
    state.db.rename_index(&saved_path, &saved_path, &name)
}

#[derive(serde::Serialize)]
pub struct OpenedWorkflow {
    #[serde(flatten)]
    workflow: Workflow,
    /// Partes del archivo que no se pudieron leer.
    problems: Vec<String>,
}

#[command]
pub async fn cmd_get_workflow(
    state: State<'_, Arc<AppState>>,
    path: String,
) -> Result<OpenedWorkflow, AppError> {
    let workspaces = state.config.workspaces();

    tauri::async_runtime::spawn_blocking(move || {
        ensure_workflow_path(&workspaces, &path)?;
        let content = std::fs::read_to_string(&path).map_err(|e| AppError::Storage(e.to_string()))?;
        let (mut workflow, problems) = Workflow::from_saved(serde_json::from_str(&content)?)?;
        workflow.path = Some(path);
        Ok(OpenedWorkflow { workflow, problems })
    })
    .await
    .map_err(join_error)?
}

/// Los flujos que se pueden ejecutar desde otro, con los datos que piden.
#[command]
pub async fn cmd_workflow_choices(state: State<'_, Arc<AppState>>) -> Result<Vec<WorkflowChoice>, AppError> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || state.library.choices()).await.map_err(join_error)?
}

/// Lleva a la versión actual un flujo que no está en un archivo, como un borrador de una versión anterior.
#[command]
pub async fn cmd_upgrade_workflow(file: serde_json::Value) -> Result<Workflow, AppError> {
    Workflow::from_saved(file).map(|(workflow, _)| workflow)
}

/// Crea un flujo vacío en un workspace y devuelve su ruta.
#[command]
pub async fn cmd_create_workflow(state: State<'_, Arc<AppState>>, workspace: String) -> Result<String, AppError> {
    if !state.config.workspaces().contains(&workspace) {
        return Err(AppError::InvalidConfig("El workspace no está registrado".into()));
    }
    let entry = tauri::async_runtime::spawn_blocking(move || create_empty_workflow(&workspace)).await.map_err(join_error)??;
    state.db.upsert_index(&entry)?;
    Ok(entry.path)
}

/// Mueve un archivo .flux a la papelera y lo quita del índice (y del scheduler). Si el archivo ya no
/// está, solo lo quita. Devuelve si estaba.
#[command]
pub async fn cmd_delete_workflow(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    path: String,
) -> Result<bool, AppError> {
    let workspaces = state.config.workspaces();
    let path_clone = path.clone();

    // Mover el archivo a la papelera (devolvemos el id para detener su ejecución/programación)
    let (found, id) = tauri::async_runtime::spawn_blocking(move || -> Result<(bool, Option<String>), AppError> {
        // Si no se puede saber, se intenta: el error dirá por qué.
        if !Path::new(&path_clone).try_exists().unwrap_or(true) {
            return Ok((false, None));
        }
        ensure_workflow_path(&workspaces, &path_clone)?;
        let id = std::fs::read_to_string(&path_clone)
            .ok()
            .and_then(|c| serde_json::from_str::<Value>(&c).ok())
            .and_then(|v| v.get("id").and_then(|i| i.as_str().map(String::from)));
        delete_workflow_file(&path_clone)?;
        Ok((true, id))
    })
    .await
    .map_err(join_error)??;

    // Sin el archivo, su id solo lo sabe el scheduler. Activo y sin registro no habría cómo pararlo.
    let scheduled = || state.scheduler.scheduled().into_iter().find(|s| s.path.as_ref() == Some(&path));
    if let Some(id) = id.or_else(|| scheduled().map(|s| s.workflow_id)) {
        crate::core::runs::stop_run(&app, &id, None)?;
        state.scheduler.unschedule_workflow(&id).await?;
    }

    state.db.remove_index(&path)?;
    Ok(found)
}

/// Renombra un workflow cambiando su archivo .flux físico y actualizando el índice.
#[command]
pub async fn cmd_rename_workflow(
    state: State<'_, Arc<AppState>>,
    old_path: String,
    new_name: String,
) -> Result<String, AppError> {
    let workspaces = state.config.workspaces();
    let (old_path_clone, name) = (old_path.clone(), new_name.trim().to_string());

    // 1. Mover el archivo físico
    let new_path = tauri::async_runtime::spawn_blocking(move || {
        ensure_workflow_path(&workspaces, &old_path_clone)?;
        rename_workflow_file(&old_path_clone, &new_name)
    })
    .await
    .map_err(join_error)??;

    // 2. Actualizar el índice
    state.db.rename_index(&old_path, &new_path, &name)?;

    Ok(new_path)
}
