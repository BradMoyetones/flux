//! Las cuentas de Google de la persona, con la app de Google Cloud que ella misma creó: se conectan
//! en el navegador y Flux guarda en el llavero lo que necesita para seguir entrando.
//!
//! Cada cuenta tiene un solo permiso para todos sus servicios: Google los retira todos a la vez.

mod loopback;
mod oauth;
mod session;

use std::collections::{BTreeSet, HashMap};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use reqwest::Client;
use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

use crate::errors::AppError;
use crate::services::mcp::Server;
use crate::services::notifications::notify_session_disconnect;
use crate::state::{GoogleAccount, GoogleConfig};
use crate::storage::config::ConfigService;
use crate::storage::secrets::Secrets;
use loopback::Loopback;
use oauth::{App, Grant, Refused, Request};
pub use session::{read, related, Session};

/// Lo que se espera a que la persona acepte en el navegador.
const PATIENCE: Duration = Duration::from_secs(300);
/// Un token se cambia un poco antes de que caduque.
const MARGIN: Duration = Duration::from_secs(60);
/// Dónde queda en el llavero el secreto de la app. No puede coincidir con un correo.
const APP_SECRET: &str = "app";

/// Se guardan con el id de su conector.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "kebab-case")]
pub enum Service {
    Gmail,
    GoogleCalendar,
    GoogleSheets,
    GoogleDrive,
}

impl Service {
    pub fn name(self) -> &'static str {
        match self {
            Self::Gmail => "Gmail",
            Self::GoogleCalendar => "Google Calendar",
            Self::GoogleSheets => "Google Sheets",
            Self::GoogleDrive => "Google Drive",
        }
    }

    /// El de su conector.
    pub fn id(self) -> &'static str {
        match self {
            Self::Gmail => "gmail",
            Self::GoogleCalendar => "google-calendar",
            Self::GoogleSheets => "google-sheets",
            Self::GoogleDrive => "google-drive",
        }
    }

    /// https://developers.google.com/workspace/guides/configure-mcp-servers
    fn mcp(self) -> &'static str {
        match self {
            Self::Gmail => "https://gmailmcp.googleapis.com/mcp/v1",
            Self::GoogleCalendar => "https://calendarmcp.googleapis.com/mcp/v1",
            Self::GoogleSheets => "https://sheetsmcp.googleapis.com/mcp/v1",
            Self::GoogleDrive => "https://drivemcp.googleapis.com/mcp/v1",
        }
    }

    fn scopes(self) -> &'static [&'static str] {
        match self {
            Self::Gmail => &["https://www.googleapis.com/auth/gmail.modify"],
            Self::GoogleCalendar => &[
                "https://www.googleapis.com/auth/calendar.events",
                "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
            ],
            Self::GoogleSheets => &["https://www.googleapis.com/auth/spreadsheets"],
            Self::GoogleDrive => &["https://www.googleapis.com/auth/drive"],
        }
    }
}

pub struct Google {
    app: AppHandle,
    config: Arc<ConfigService>,
    secrets: Secrets,
    http: Client,
    /// Los de acceso duran una hora: no se guardan.
    tokens: tokio::sync::Mutex<HashMap<String, (String, Instant)>>,
    /// La conexión que espera a la persona en el navegador.
    attempt: Mutex<Option<tokio::task::AbortHandle>>,
}

impl Google {
    pub fn new(app: AppHandle, config: Arc<ConfigService>, secrets: Secrets) -> Self {
        Self { app, config, secrets, http: Client::new(), tokens: Default::default(), attempt: Default::default() }
    }

    /// Guarda la app de Google Cloud. `secret` vacío deja el que había.
    pub async fn set_up(&self, id: &str, secret: &str) -> Result<(), AppError> {
        let (id, secret) = (id.trim(), secret.trim());
        if !id.ends_with(".apps.googleusercontent.com") {
            return Err(AppError::InvalidConfig("El ID de cliente termina en .apps.googleusercontent.com".into()));
        }
        let changed = self.config.read(|c| c.google.client_id != id);
        if secret.is_empty() && (changed || self.secrets.get(APP_SECRET)?.is_none()) {
            return Err(AppError::InvalidConfig("Escribe el secreto del cliente".into()));
        }
        if !secret.is_empty() {
            self.keep(APP_SECRET, Some(secret))?;
        }
        self.tokens.lock().await.clear();
        self.change(|google| {
            google.client_id = id.to_string();
            // Los permisos se dieron a la otra app.
            google.accounts.iter_mut().for_each(|a| a.expired |= changed);
        })
    }

    /// Abre el navegador para conectar `services` y espera. Con `account`, se suman a los que ya tiene.
    /// Devuelve el correo. Un intento nuevo sustituye al anterior.
    pub async fn connect(self: &Arc<Self>, services: BTreeSet<Service>, account: Option<String>) -> Result<String, AppError> {
        let google = Arc::clone(self);
        let task = tokio::spawn(async move {
            let late = |_| AppError::Google("Pasaron cinco minutos sin respuesta del navegador: vuelve a intentarlo".into());
            tokio::time::timeout(PATIENCE, google.ask(services, account)).await.map_err(late)?
        });
        if let Some(before) = self.attempt().replace(task.abort_handle()) {
            before.abort();
        }
        let cancelled = |_| AppError::Google("Se canceló la conexión con Google".into());
        task.await.map_err(cancelled)?
    }

    pub fn cancel(&self) {
        if let Some(attempt) = self.attempt().take() {
            attempt.abort();
        }
    }

    /// Deja de usar un servicio. Con el último, le devuelve a Google todos los permisos de la cuenta.
    pub async fn disconnect(&self, email: &str, service: Service) -> Result<(), AppError> {
        let account = self.account(email);
        let rest = account.is_some_and(|a| a.services.iter().any(|s| *s != service));
        if rest {
            return self.change(|google| google.accounts.iter_mut().filter(|a| a.email == email).for_each(|a| _ = a.services.remove(&service)));
        }
        if let Some(token) = self.secrets.get(email)? {
            // Sin conexión también se puede quitar: se borra de aquí, y en Google caduca solo.
            if let Err(e) = oauth::revoke(&self.http, &token).await {
                tracing::warn!("Google no confirmó que retiró el permiso de una cuenta: {e}");
            }
        }
        self.keep(email, None)?;
        self.tokens.lock().await.remove(email);
        self.change(|google| google.accounts.retain(|a| a.email != email))
    }

    /// La de las fechas que se escriben sin decir cuál.
    pub fn timezone(&self) -> chrono_tz::Tz {
        self.config.read(|c| c.timezone.parse()).unwrap_or(chrono_tz::UTC)
    }

    pub fn forget(&self) -> Result<(), AppError> {
        self.secrets.wipe()
    }

    /// Para hablar con `service` como `email`.
    pub fn session<'a>(&'a self, email: &'a str, service: Service) -> Result<Session<'a>, String> {
        if email.is_empty() {
            return Err(format!("Elige una cuenta. Si no hay ninguna, conecta {} en Ajustes › Conexiones", service.name()));
        }
        match self.account(email) {
            None => Err(format!("«{email}» no está conectada a Flux en este equipo. Conéctala en Ajustes › Conexiones")),
            Some(a) if !a.services.contains(&service) => Err(format!("«{email}» no tiene {} activado. Actívalo en Ajustes › Conexiones", service.name())),
            Some(a) if a.expired => Err(expired(email)),
            Some(_) => Ok(Session { google: self, email, service }),
        }
    }

    /// El servidor de Google con las herramientas de `service` para un agente.
    pub async fn mcp(&self, email: &str, service: Service) -> Result<Server, String> {
        self.session(email, service)?;
        let token = self.token(email, None).await?;
        Ok(Server { url: at(service.mcp()), headers: vec![("Authorization".into(), format!("Bearer {token}"))] })
    }

    /// El token de acceso de una cuenta. `stale`: el que Google acaba de rechazar.
    async fn token(&self, email: &str, stale: Option<&str>) -> Result<String, String> {
        // Se queda cerrado mientras se renueva: varios nodos a la vez piden uno solo.
        let mut tokens = self.tokens.lock().await;
        if let Some((token, until)) = tokens.get(email) {
            if *until > Instant::now() && stale != Some(token) {
                return Ok(token.clone());
            }
        }
        let app = self.client().map_err(|e| e.to_string())?;
        let refresh = self.secrets.get(email).map_err(|e| e.to_string())?.ok_or_else(|| expired(email))?;
        let grant = match oauth::refresh(&self.http, &app, &refresh).await {
            Ok(grant) => grant,
            Err(Refused::Because(reason)) => return Err(reason),
            Err(Refused::Expired) => {
                let mark = |google: &mut GoogleConfig| google.accounts.iter_mut().filter(|a| a.email == email).for_each(|a| a.expired = true);
                self.change(mark).map_err(|e| e.to_string())?;
                let service = self.account(email).and_then(|a| a.services.first().copied()).unwrap_or(Service::Gmail);
                if let Err(e) = notify_session_disconnect(&self.app, service.id(), service.name(), email, &expired(email)) {
                    tracing::warn!("No se pudo avisar de que se cerró una cuenta de Google: {e}");
                }
                return Err(expired(email));
            }
        };
        tokens.insert(email.to_string(), lasting(&grant));
        Ok(grant.access_token)
    }

    async fn ask(&self, services: BTreeSet<Service>, account: Option<String>) -> Result<String, AppError> {
        let app = self.client()?;
        let mut services = services;
        services.extend(account.as_deref().and_then(|email| self.account(email)).into_iter().flat_map(|a| a.services));

        let loopback = Loopback::open().await.map_err(AppError::Google)?;
        let (request, redirect) = (Request::new(), loopback.url.clone());
        let scopes: Vec<_> = ["openid", "email"].into_iter().chain(services.iter().flat_map(|s| s.scopes().iter().copied())).collect();
        let url = request.consent_url(&app, &redirect, &scopes.join(" "), account.as_deref());
        self.app.opener().open_url(url, None::<&str>).map_err(|e| AppError::Google(format!("No se pudo abrir el navegador: {e}")))?;
        let answer = loopback.answer(&request.state).await;
        crate::commands::window::show_main(&self.app);

        let refused = |refused| match refused {
            Refused::Expired => AppError::Google("El permiso caducó antes de usarlo: vuelve a intentarlo".into()),
            Refused::Because(reason) => AppError::Google(reason),
        };
        let Some(code) = answer.get("code") else {
            let of = |key: &str| answer.get(key).map(String::as_str).unwrap_or_default();
            return Err(refused(oauth::explain(of("error"), of("error_description"))));
        };
        let grant = request.exchange(&self.http, &app, &redirect, code).await.map_err(refused)?;
        self.welcome(&grant, &services).await
    }

    /// Guarda la cuenta que acaba de aceptar.
    async fn welcome(&self, grant: &Grant, asked: &BTreeSet<Service>) -> Result<String, AppError> {
        let problem = |text: String| Err(AppError::Google(text));
        let (Some(email), Some(refresh)) = (grant.email(), grant.refresh_token.as_deref()) else {
            return problem("Google no mandó los datos de la cuenta: vuelve a intentarlo".into());
        };
        let services = granted(&grant.scope, asked);
        if services.is_empty() {
            return problem("No marcaste ninguna casilla en Google, así que no hay nada que conectar".into());
        }
        // El permiso nuevo sustituye al que había, y perdería lo que aquel sí tenía.
        let lost = self.account(&email).and_then(|a| a.services.into_iter().find(|s| !services.contains(s)));
        if let Some(lost) = lost {
            return problem(format!("«{email}» ya está conectada con {}. Usa el botón de su fila para activar otro servicio, y deja todo marcado en Google", lost.name()));
        }
        self.keep(&email, Some(refresh))?;
        self.tokens.lock().await.insert(email.clone(), lasting(grant));
        self.change(|google| {
            google.accounts.retain(|a| a.email != email);
            google.accounts.push(GoogleAccount { email: email.clone(), services, expired: false });
            google.accounts.sort_by(|a, b| a.email.cmp(&b.email));
        })?;
        Ok(email)
    }

    fn client(&self) -> Result<App, AppError> {
        let id = self.config.read(|c| c.google.client_id.clone());
        let secret = self.secrets.get(APP_SECRET)?.filter(|_| !id.is_empty());
        let secret = secret.ok_or_else(|| AppError::Google("Falta la app de Google Cloud. Créala en Ajustes › Conexiones".into()))?;
        Ok(App { id, secret })
    }

    fn account(&self, email: &str) -> Option<GoogleAccount> {
        self.config.read(|c| c.google.accounts.iter().find(|a| a.email == email).cloned())
    }

    fn change(&self, change: impl FnOnce(&mut GoogleConfig)) -> Result<(), AppError> {
        self.config.update(&self.app, |c| change(&mut c.google))
    }

    fn keep(&self, key: &str, value: Option<&str>) -> Result<(), AppError> {
        self.secrets.update(|secrets| {
            match value {
                Some(value) => secrets.insert(key.into(), value.into()),
                None => secrets.remove(key),
            };
            Ok(())
        })
    }

    fn attempt(&self) -> std::sync::MutexGuard<'_, Option<tokio::task::AbortHandle>> {
        self.attempt.lock().unwrap_or_else(|e| e.into_inner())
    }
}

fn expired(email: &str) -> String {
    format!("Google cerró la sesión de «{email}». Vuelve a conectarla en Ajustes › Conexiones")
}

fn lasting(grant: &Grant) -> (String, Instant) {
    let time = Duration::from_secs(grant.expires_in).saturating_sub(MARGIN);
    (grant.access_token.clone(), Instant::now() + time)
}

/// En Google se puede desmarcar cada permiso: solo vale el servicio que los tiene todos.
fn granted(scope: &str, asked: &BTreeSet<Service>) -> BTreeSet<Service> {
    let given: Vec<_> = scope.split_whitespace().collect();
    asked.iter().copied().filter(|s| s.scopes().iter().all(|scope| given.contains(scope))).collect()
}

/// Una dirección de Google. Al desarrollar, `FLUX_GOOGLE_URL` la lleva a un servidor de mentira.
pub fn at(url: &str) -> String {
    #[cfg(debug_assertions)]
    if let Ok(fake) = std::env::var("FLUX_GOOGLE_URL") {
        return format!("{fake}/{}", url.trim_start_matches("https://"));
    }
    url.to_string()
}

/// Cada cuánto se mira si hay algo nuevo.
pub fn pace() -> Duration {
    let fake = cfg!(debug_assertions) && std::env::var_os("FLUX_GOOGLE_URL").is_some();
    Duration::from_secs(if fake { 2 } else { 60 })
}

fn offline(error: &reqwest::Error) -> String {
    if error.is_timeout() { "Google tardó demasiado en responder".into() } else { "No hay conexión con Google: revisa el internet de este equipo".into() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_was_ticked_in_google_is_connected() {
        let asked = BTreeSet::from([Service::Gmail, Service::GoogleCalendar]);
        let calendar = Service::GoogleCalendar.scopes();
        assert_eq!(granted(&format!("openid {}", calendar.join(" ")), &asked), BTreeSet::from([Service::GoogleCalendar]));
        // Con la mitad de sus permisos no funcionaría.
        assert!(granted(calendar[0], &asked).is_empty());
        for service in [Service::Gmail, Service::GoogleCalendar, Service::GoogleSheets, Service::GoogleDrive] {
            assert_eq!(serde_json::to_value(service).unwrap(), service.id());
        }
    }
}
