use chrono::{Local, NaiveTime};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

/// Lo que se abre al hacer clic en un aviso. La interfaz lo recibe con `OPEN_EVENT`.
#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Target {
    /// Una ejecución guardada y, si falló, el nodo que la detuvo.
    Run { path: String, run_id: String, node_id: Option<String> },
    /// La página de un conector, por su id.
    Connector { id: &'static str },
}

const OPEN_EVENT: &str = "notification://open";
/// Dónde va el `Target` dentro del aviso.
const TARGET: &str = "target";

/// Al hacer clic en un aviso, muestra Flux y abre a lo que se refiere. En Windows solo llega
/// mientras el aviso está en pantalla, no desde el centro de notificaciones.
pub fn open_on_click(app: &AppHandle) -> Result<(), tauri_plugin_notification::Error> {
    let handle = app.clone();
    app.notification().on_action(move |action| {
        crate::commands::window::show_main(&handle);
        if let Some(target) = action.notification().and_then(|n| n.extra().get(TARGET)) {
            let _ = handle.emit_to("main", OPEN_EVENT, target);
        }
    })
}

#[derive(Debug, Clone, Copy)]
pub enum NotificationType {
    FlowSuccess,
    FlowError,
    SessionDisconnect,
    /// Un flujo está parado hasta que la persona responda.
    Approval,
}

/// Motor interno: Filtra y decide si una notificación realmente debe llegar al Sistema Operativo
fn evaluate_and_send(
    app: &AppHandle,
    notif_type: NotificationType,
    title: &str,
    body: &str,
    target: Option<Target>,
) -> Result<(), String> {
    let config = crate::storage::config::get_notification_config(app);

    if config.only_when_unfocused {
        if let Some(window) = app.get_webview_window("main") {
            if window.is_focused().unwrap_or(false) {
                return Ok(());
            }
        }
    }

    if !config.desktop_enabled {
        return Ok(());
    }

    let should_fire = match notif_type {
        NotificationType::FlowSuccess => config.on_flow_success,
        NotificationType::FlowError => config.on_flow_error,
        NotificationType::SessionDisconnect => config.on_session_disconnect,
        NotificationType::Approval => true,
    };

    if !should_fire {
        return Ok(());
    }

    if config.quiet_hours && is_quiet(Local::now().time(), &config.quiet_from, &config.quiet_to) {
        return Ok(());
    }

    send(app, title, body, config.sound, target)
}

/// Si `now` cae entre esas dos horas («HH:MM»). Con una que no se entiende o las dos iguales no hay
/// silencio: es peor perder un aviso que oírlo de más.
fn is_quiet(now: NaiveTime, from: &str, to: &str) -> bool {
    let parse = |time| NaiveTime::parse_from_str(time, "%H:%M");
    let (Ok(from), Ok(to)) = (parse(from), parse(to)) else { return false };
    if from <= to { (from..to).contains(&now) } else { now >= from || now < to }
}

/// El sonido normal de avisos, que cada sistema llama de una forma.
const SOUND: &str = if cfg!(target_os = "macos") {
    "NSUserNotificationDefaultSoundName"
} else if cfg!(windows) {
    "Default"
} else {
    "message-new-instant"
};

fn send(app: &AppHandle, title: &str, body: &str, sound: bool, target: Option<Target>) -> Result<(), String> {
    let mut notification = app.notification().builder().title(title).body(body);
    if sound {
        notification = notification.sound(SOUND);
    }
    if let Some(target) = target {
        notification = notification.extra(TARGET, target);
    }
    notification.show().map_err(|e| e.to_string())?;
    #[cfg(target_os = "macos")]
    forget_old(app);
    Ok(())
}

/// macOS guarda los avisos hasta que alguien los borra, y por cada uno el plugin ocupa un hilo y
/// pregunta al sistema dos veces por segundo si le hicieron clic. Se quedan los últimos.
#[cfg(target_os = "macos")]
#[allow(deprecated)] // La misma API que usa el plugin.
fn forget_old(app: &AppHandle) {
    use objc2_foundation::{NSUserNotification, NSUserNotificationCenter};

    const KEEP: usize = 10;
    let delivered = |n: &NSUserNotification| n.actualDeliveryDate().map_or(0.0, |d| d.timeIntervalSinceReferenceDate());
    let _ = app.run_on_main_thread(move || {
        let center = NSUserNotificationCenter::defaultUserNotificationCenter();
        let mut shown = center.deliveredNotifications().to_vec();
        shown.sort_by(|a, b| delivered(b).total_cmp(&delivered(a)));
        for old in shown.iter().skip(KEEP) {
            center.removeDeliveredNotification(old);
        }
    });
}

pub fn notify_flow_success(app: &AppHandle, flow_name: &str, target: Option<Target>) -> Result<(), String> {
    evaluate_and_send(
        app,
        NotificationType::FlowSuccess,
        "Flujo Completado",
        &format!("El flujo '{}' ha finalizado con éxito.", flow_name),
        target,
    )
}

pub fn notify_flow_error(app: &AppHandle, flow_name: &str, error_message: &str, target: Option<Target>) -> Result<(), String> {
    evaluate_and_send(
        app,
        NotificationType::FlowError,
        "Error en Flujo",
        &format!("Fallo en '{}': {}", flow_name, error_message),
        target,
    )
}

/// `connector` y `service`: el id de lo que conecta la cuenta y cómo se llama.
pub fn notify_session_disconnect(app: &AppHandle, connector: &'static str, service: &str, account: &str, reason: &str) -> Result<(), String> {
    evaluate_and_send(
        app,
        NotificationType::SessionDisconnect,
        &format!("{service}: {account} dejó de funcionar"),
        reason,
        Some(Target::Connector { id: connector }),
    )
}

pub fn notify_approval(app: &AppHandle, agent: &str, tool: &str) -> Result<(), String> {
    let body = format!("Quiere usar «{tool}». Ábrelo para decidir.");
    evaluate_and_send(app, NotificationType::Approval, &format!("«{agent}» te pide permiso"), &body, None)
}

pub fn notify_test(app: &AppHandle) -> Result<(), String> {
    let config = crate::storage::config::get_notification_config(app);

    if !config.desktop_enabled {
        return Ok(());
    }

    send(app, "Flux", "Así se ven los avisos.", config.sound, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quiet_hours_can_cross_midnight() {
        let quiet = |now: &str, from, to| is_quiet(NaiveTime::parse_from_str(now, "%H:%M").unwrap(), from, to);
        assert!(quiet("22:00", "22:00", "07:00"));
        assert!(quiet("06:59", "22:00", "07:00"));
        assert!(!quiet("07:00", "22:00", "07:00"));
        assert!(!quiet("12:00", "22:00", "07:00"));
        assert!(quiet("13:30", "13:00", "14:00"));
        assert!(!quiet("14:00", "13:00", "14:00"));
        assert!(!quiet("09:00", "09:00", "09:00"));
        assert!(!quiet("09:00", "", "10:00"));
    }
}
