use std::sync::atomic::Ordering;
use tauri::{Manager, Window};

use crate::errors::AppError;
use crate::state::StartupState;

#[tauri::command]
pub async fn minimize_window(window: Window) -> Result<(), AppError> {
    window
        .minimize()
        .map_err(|e| AppError::Internal(e.to_string()))?;
    Ok(())
}

#[tauri::command]
pub async fn close_window(window: Window) -> Result<(), AppError> {
    window
        .close()
        .map_err(|e| AppError::Internal(e.to_string()))?;
    Ok(())
}

#[tauri::command]
pub async fn toggle_fullscreen(window: Window) -> Result<(), AppError> {
    let is_fullscreen = window
        .is_fullscreen()
        .map_err(|e| AppError::Internal(e.to_string()))?;
    window
        .set_fullscreen(!is_fullscreen)
        .map_err(|e| AppError::Internal(e.to_string()))?;
    Ok(())
}

/// Trae la ventana principal al frente, esté oculta, minimizada o detrás de otra.
pub fn show_main(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Transición splash → ventana principal. Idempotente: solo la primera llamada
/// muestra la ventana principal (así el timeout de seguridad no la vuelve a mostrar
/// si el usuario ya la ocultó en el tray). Si la app arrancó con `--minimized`
/// (autostart) se cierra el splash pero la ventana principal queda oculta.
pub fn finish_startup(app: &tauri::AppHandle) -> Result<(), AppError> {
    if let Some(splash) = app.get_webview_window("splashscreen") {
        let _ = splash.close();
    }

    let Some(startup) = app.try_state::<StartupState>() else { return Ok(()) };
    if startup.done.swap(true, Ordering::SeqCst) {
        return Ok(());
    }

    if !startup.start_minimized {
        if let Some(main) = app.get_webview_window("main") {
            main.show().map_err(|e| AppError::Internal(e.to_string()))?;
            main.set_focus().map_err(|e| AppError::Internal(e.to_string()))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn close_splashscreen(app: tauri::AppHandle) -> Result<(), AppError> {
    finish_startup(&app)
}

#[tauri::command]
pub async fn set_run_in_background(
    app: tauri::AppHandle,
    state: tauri::State<'_, std::sync::Arc<crate::state::AppState>>,
    enabled: bool,
) -> Result<(), AppError> {
    state.config.update(&app, |c| c.run_in_background = enabled)
}

#[tauri::command]
pub fn cmd_get_terminal_history() -> Vec<crate::core::terminal_logger::LogLine> {
    crate::core::terminal_logger::get_log_history()
}

/// Guarda un texto en el archivo que la persona elija, o lo que hay codificado en él si es base64. `false` si cierra el diálogo sin elegir.
#[tauri::command]
pub async fn cmd_save_file(app: tauri::AppHandle, name: String, content: String, base64: bool) -> Result<bool, AppError> {
    use base64::prelude::{Engine, BASE64_STANDARD};
    use tauri_plugin_dialog::DialogExt;
    let content = match base64 {
        true => BASE64_STANDARD.decode(content).map_err(|e| AppError::Internal(format!("El archivo no se pudo leer: {e}")))?,
        false => content.into_bytes(),
    };
    // El diálogo se abre aquí y no en la interfaz: así nada de lo que se ve en ella puede escribir donde quiera.
    let (chosen, answer) = tokio::sync::oneshot::channel();
    app.dialog().file().set_file_name(name).save_file(move |path| drop(chosen.send(path)));
    let Some(path) = answer.await.ok().flatten() else { return Ok(false) };
    let path = path.into_path().map_err(|e| AppError::Internal(e.to_string()))?;
    tokio::fs::write(&path, content).await.map_err(|e| AppError::Internal(format!("No se pudo escribir «{}»: {e}", path.display())))?;
    Ok(true)
}

/// Guarda una página para verla en `flux-preview://localhost/<número>`.
#[tauri::command]
pub fn cmd_preview_html(previews: tauri::State<'_, crate::core::preview::Previews>, html: String) -> u64 {
    previews.add(html)
}
