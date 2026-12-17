use tauri::menu::{Menu, PredefinedMenuItem as Item, Submenu};
use tauri::{AppHandle, Wry};

/// El menú de macOS. No tiene «Cerrar ventana»: ⌘W es de las pestañas.
pub fn app_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let line = || Item::separator(app);
    Menu::with_items(
        app,
        &[
            &Submenu::with_items(
                app,
                "Flux",
                true,
                &[
                    &Item::about(app, Some("Acerca de Flux"), None)?,
                    &line()?,
                    &Item::services(app, Some("Servicios"))?,
                    &line()?,
                    &Item::hide(app, Some("Ocultar Flux"))?,
                    &Item::hide_others(app, Some("Ocultar otros"))?,
                    &line()?,
                    &Item::quit(app, Some("Salir de Flux"))?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "Edición",
                true,
                &[
                    &Item::undo(app, Some("Deshacer"))?,
                    &Item::redo(app, Some("Rehacer"))?,
                    &line()?,
                    &Item::cut(app, Some("Cortar"))?,
                    &Item::copy(app, Some("Copiar"))?,
                    &Item::paste(app, Some("Pegar"))?,
                    &Item::select_all(app, Some("Seleccionar todo"))?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "Ventana",
                true,
                &[
                    &Item::minimize(app, Some("Minimizar"))?,
                    &Item::maximize(app, Some("Ampliar"))?,
                    &Item::fullscreen(app, Some("Pantalla completa"))?,
                ],
            )?,
        ],
    )
}
