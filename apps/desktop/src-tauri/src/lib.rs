mod commands;
mod core;
mod engine;
mod errors;
mod models;
mod plugins;
mod storage;
mod services;
mod state;

/// Ver `main.rs`: con este argumento la app no abre ventanas, hace de puente para Claude Code.
pub use services::ai::claude_code::bridge::{run as claude_code_bridge, FLAG as CLAUDE_CODE_BRIDGE};

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use tauri::{Manager, WebviewWindow, WebviewWindowBuilder, WindowEvent};
#[cfg(target_os = "macos")]
use tauri::RunEvent;

use crate::services::autostart;
use crate::state::{AppConfig, StartupState};

/// Si la UI no avisa en este tiempo (render roto, red lenta…), se muestra la
/// ventana principal igualmente para que la app nunca parezca colgada tras el splash.
const SPLASH_TIMEOUT: Duration = Duration::from_secs(15);

/// La build de Windows (22000 es Windows 11). Fuera de Windows, 0.
fn windows_build() -> u32 {
    if !cfg!(windows) {
        return 0;
    }
    tauri_plugin_os::version().to_string().split('.').nth(2).and_then(|b| b.parse().ok()).unwrap_or(0)
}

/// macOS y Windows 11 pueden dibujar un material translúcido detrás de la ventana.
fn has_window_effect() -> bool {
    cfg!(target_os = "macos") || windows_build() >= 22000
}

/// Crea una ventana descrita en `tauri.conf.json` con lo que cambia de un sistema a otro.
/// La interfaz solo recibe si hay efecto o no.
fn create_window(app: &tauri::App, label: &str, effect: bool) -> tauri::Result<WebviewWindow> {
    let mut config = app.config().app.windows.iter().find(|w| w.label == label).cloned().ok_or(tauri::Error::WindowNotFound)?;
    // Fuera de macOS los botones de la ventana los dibuja la interfaz.
    config.decorations = cfg!(target_os = "macos");
    if !effect && config.window_effects.take().is_some() {
        config.transparent = false;
    }
    // Mica Alt (`tabbed`, pensado para ventanas con pestañas) llegó en la build 22523; antes, Mica.
    if let Some(effects) = config.window_effects.as_mut().filter(|_| windows_build() < 22523) {
        for effect in &mut effects.effects {
            if matches!(effect, tauri::utils::WindowEffect::Tabbed) {
                *effect = tauri::utils::WindowEffect::Mica;
            }
        }
    }
    WebviewWindowBuilder::from_config(app.handle(), &config)?
        .initialization_script(format!("window.__FLUX_EFFECT__ = {effect};"))
        .build()
}

/// macOS cambia al escribir las comillas rectas y los guiones dobles por los tipográficos. Aquí se
/// escriben comandos, JSON y código, que dejan de valer.
#[cfg(target_os = "macos")]
fn keep_what_is_typed() {
    use objc2_foundation::{ns_string, NSUserDefaults};
    let settings = NSUserDefaults::standardUserDefaults();
    settings.setBool_forKey(false, ns_string!("WebAutomaticQuoteSubstitutionEnabled"));
    settings.setBool_forKey(false, ns_string!("WebAutomaticDashSubstitutionEnabled"));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "macos")]
    keep_what_is_typed();

    // La app se relanza con este argumento desde el inicio automático del sistema:
    // en ese caso arranca oculta (System Tray) en vez de abrir la ventana, salvo recién actualizada.
    let start_minimized = std::env::args().any(|a| a == autostart::MINIMIZED_ARG);

    let builder = tauri::Builder::default()
        // El menú por defecto usa ⌘W para cerrar la ventana; aquí cierra la pestaña.
        .enable_macos_default_menu(false)
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init())
        .manage(crate::core::preview::Previews::default())
        .register_uri_scheme_protocol(crate::core::preview::SCHEME, crate::core::preview::handle)
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| commands::window::show_main(app)));

    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_autostart::init(
        tauri_plugin_autostart::MacosLauncher::LaunchAgent,
        Some(vec![autostart::MINIMIZED_ARG]),
    ));

    builder
        .setup(move |app| {
            // Setup Tracing & Terminal Logger
            use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};
            let terminal_layer = crate::core::terminal_logger::init_terminal_logger(app.handle().clone());
            tracing_subscriber::registry()
                .with(tracing_subscriber::filter::LevelFilter::INFO)
                .with(terminal_layer)
                .init();

            // Un fallo interno también se ve en la consola de la app.
            let default_hook = std::panic::take_hook();
            std::panic::set_hook(Box::new(move |info| {
                tracing::error!("Fallo interno: {info}");
                default_hook(info);
            }));

            // Config: dueño único en Rust (ConfigService).
            let config = storage::config::load_config(app.handle()).unwrap_or_else(|e| {
                tracing::error!("No se pudo cargar la configuración, se usan valores por defecto: {e}");
                AppConfig::default()
            });
            // Guardar inmediatamente asegura que el archivo exista con todos los campos.
            let _ = storage::config::save_config(app.handle(), &config);
            let autostart_enabled = config.autostart;

            // El updater reabre la app con los argumentos que tenía: si arrancó con el sistema, vuelve con
            // `--minimized`, y quien acaba de actualizar la está esperando. Va antes de crear la ventana porque
            // la interfaz cambia `last_version` al cargar.
            let start_minimized = start_minimized && !config.just_updated(&app.package_info().version.to_string());

            app.manage(StartupState {
                start_minimized,
                done: AtomicBool::new(false),
            });

            #[cfg(target_os = "macos")]
            app.set_menu(crate::core::menu::app_menu(app.handle())?)?;

            let window = create_window(app, "main", has_window_effect())?;
            if !start_minimized {
                create_window(app, "splashscreen", false)?;
            }

            // Antes de que se pueda mandar el primer aviso: los anteriores no responden al clic.
            services::notifications::open_on_click(app.handle())?;

            // SQLite: índice de workflows e historial de ejecuciones.
            let db = Arc::new(storage::db::Db::open(app.handle())?);
            // Migración única del índice que antes vivía dentro de user-settings.json.
            if db.meta_get("legacy_index_migrated")?.is_none() {
                let legacy = storage::config::take_legacy_workflow_index(app.handle());
                if !legacy.is_empty() {
                    tracing::info!("Migrando {} workflows del índice antiguo a SQLite", legacy.len());
                    db.upsert_index_many(&legacy)?;
                }
                db.meta_set("legacy_index_migrated", "1")?;
            }
            // Runs que quedaron "en curso" por un cierre forzado.
            match db.mark_orphan_runs_interrupted() {
                Ok(n) if n > 0 => tracing::warn!("{n} ejecución(es) interrumpida(s) por un cierre inesperado"),
                Ok(_) => {}
                Err(e) => tracing::warn!("No se pudo revisar el historial: {e}"),
            }
            if let Err(e) = crate::core::runs::prune_history(&db) {
                tracing::warn!("No se pudo podar el historial: {e}");
            }

            let scheduler = tauri::async_runtime::block_on(async {
                let s = crate::services::scheduler::SchedulerService::new(app.handle().clone()).await?;
                s.start().await?;
                Ok::<_, errors::AppError>(s)
            })?;

            let wa_manager = Arc::new(crate::services::whatsapp_manager::WhatsAppManager::new(
                app.path().app_data_dir()?.join("whatsapp"),
            ));
            wa_manager.forward_changes(app.handle().clone());

            let config = Arc::new(storage::config::ConfigService::new(config));
            let google_secrets = storage::secrets::Secrets::in_keychain(&app.config().identifier, "google");
            let google = Arc::new(services::google::Google::new(app.handle().clone(), Arc::clone(&config), google_secrets));

            let mcp = Arc::new(services::mcp::connections::Connections::new(app.handle().clone(), Arc::clone(&config)));
            let oauth = Arc::new(services::oauth::Oauth::new(app.handle().clone(), Arc::clone(&config)));
            let webhooks = Arc::new(services::webhooks::Webhooks::default());

            let app_state = Arc::new(crate::state::AppState {
                wa_manager: Arc::clone(&wa_manager),
                config,
                secrets: storage::secrets::Secrets::in_keychain(&app.config().identifier, "variables"),
                ai: crate::services::ai::Ai::new(storage::secrets::Secrets::in_keychain(&app.config().identifier, "ai")),
                claude_code: crate::services::ai::claude_code::ClaudeCode::new(app.path().app_data_dir()?.join("claude-code")),
                approvals: Default::default(),
                library: storage::library::Library::new(Arc::clone(&db)),
                db,
                scheduler: Arc::new(scheduler),
                registry: Arc::new(crate::plugins::build_registry(app.handle(), &wa_manager, &google, &mcp, &oauth, &webhooks)),
                google,
                mcp,
                oauth,
                webhooks,
                turns: Default::default(),
                last_contexts: Default::default(),
                wholes: Default::default(),
                tests: Default::default(),
            });
            let scheduler_for_restore = Arc::clone(&app_state.scheduler);
            app.manage(app_state);

            // Los flujos programados necesitan su cuenta conectada antes de que les toque.
            let scheduled = scheduler_for_restore.active_workflows();
            let accounts = scheduled.iter().flat_map(crate::plugins::whatsapp::plugin::accounts_used).collect();
            wa_manager.start_in_background(app.handle(), accounts);

            // El SO debe reflejar la preferencia del usuario (p. ej. tras reinstalar/mover la app).
            if let Err(e) = autostart::apply(app.handle(), autostart_enabled) {
                tracing::warn!("No se pudo sincronizar el inicio automático: {e}");
            }

            // Reprogramar los crons que estaban activos antes de cerrar la app.
            tauri::async_runtime::spawn(async move {
                scheduler_for_restore.restore().await;
            });

            // Setup System Tray
            crate::core::tray::setup_tray(app)?;

            // Window close behavior: hide instead of close if runInBackground is true
            let window_clone = window.clone();
            let app_handle_for_close = app.handle().clone();
            window.on_window_event(move |event| {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let run_in_background = crate::storage::config::get_run_in_background(&app_handle_for_close);

                    if run_in_background {
                        let _ = window_clone.hide();
                        api.prevent_close();
                    }
                }
            });

            // Arranque: splash → ventana principal.
            if start_minimized {
                // Inicio automático: sin splash ni ventana, solo System Tray.
                let _ = crate::commands::window::finish_startup(app.handle());
            } else {
                // Red de seguridad: si la UI nunca avisa, mostramos la app igualmente.
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(SPLASH_TIMEOUT).await;
                    let pending = handle
                        .try_state::<StartupState>()
                        .map(|s| !s.done.load(Ordering::SeqCst))
                        .unwrap_or(false);
                    if pending {
                        tracing::warn!("La UI no terminó de cargar en {SPLASH_TIMEOUT:?}; se muestra la ventana principal");
                        let _ = crate::commands::window::finish_startup(&handle);
                    }
                });
            }

            Ok(())
        })
        .invoke_handler(commands::get_handlers())
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app_handle, _event| {
            // macOS: Reopen event when user clicks the dock icon
            #[cfg(target_os = "macos")]
            if let RunEvent::Reopen { .. } = &_event {
                commands::window::show_main(_app_handle);
            }
        });
}
