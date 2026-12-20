//! Entrar con una cuenta en un servidor MCP que lo pide. Flux se registra solo en cada servidor:
//! https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization

use std::sync::Mutex;

use async_trait::async_trait;
use reqwest::Url;
use rmcp::transport::auth::{AuthError, AuthorizationManager, AuthorizationRequest, AuthorizationSession, CredentialStore, StoredCredentials};
use serde_json::json;
use tauri::AppHandle;

use crate::services::browser::{self, Loopback};
use crate::storage::secrets::Secrets;

const LOGIN: &str = "login";

/// Lo que da el servidor, en el llavero y en memoria.
pub struct Store {
    secrets: Secrets,
    live: Mutex<Option<StoredCredentials>>,
}

impl Store {
    pub fn new(secrets: Secrets) -> Self {
        Self { secrets, live: Mutex::default() }
    }

    fn live(&self) -> std::sync::MutexGuard<'_, Option<StoredCredentials>> {
        self.live.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// Lo que va al llavero. El token de acceso dura poco y puede no caber en el de Windows: si hay con
/// qué pedir otro, se guarda como caducado.
// shortcut: uno de renovación de más de unos 1.000 caracteres tampoco cabe; partirlo en varios si aparece un servidor así.
fn kept(credentials: &StoredCredentials) -> Result<String, serde_json::Error> {
    let mut kept = serde_json::to_value(credentials)?;
    if kept["token_response"]["refresh_token"].is_string() {
        kept["token_response"]["access_token"] = json!("");
        kept["token_response"]["expires_in"] = json!(1);
        kept["token_received_at"] = json!(0);
    }
    Ok(kept.to_string())
}

#[async_trait]
impl CredentialStore for Store {
    async fn load(&self) -> Result<Option<StoredCredentials>, AuthError> {
        let mut live = self.live();
        if live.is_none() {
            let saved = self.secrets.get(LOGIN).map_err(failed)?;
            *live = saved.map(|text| serde_json::from_str(&text)).transpose().map_err(failed)?;
        }
        Ok(live.clone())
    }

    async fn save(&self, credentials: StoredCredentials) -> Result<(), AuthError> {
        let text = kept(&credentials).map_err(failed)?;
        *self.live() = Some(credentials);
        let put = |secrets: &mut crate::storage::secrets::SecretMap| {
            secrets.clear();
            secrets.insert(LOGIN.into(), text);
            Ok(())
        };
        self.secrets.update(put).map_err(failed)
    }

    async fn clear(&self) -> Result<(), AuthError> {
        *self.live() = None;
        self.secrets.wipe().map_err(failed)
    }
}

fn failed(error: impl std::fmt::Display) -> AuthError {
    AuthError::CredentialStoreError(error.to_string())
}

/// Abre el navegador y espera a que la persona acepte.
pub async fn ask(app: &AppHandle, url: &str, store: Store) -> Result<AuthorizationManager, String> {
    let loopback = Loopback::open().await?;
    let mut manager = AuthorizationManager::new(url).await.map_err(|e| explain(&e))?;
    manager.set_credential_store(store);
    let found = manager.resolve_metadata().await.map_err(|e| explain(&e))?;
    manager.set_metadata(found.metadata);
    let request = AuthorizationRequest::new(format!("{}/callback", loopback.url)).with_client_name("Flux").with_initial_scope_selection();
    let session = AuthorizationSession::new(manager, request).await.map_err(|(_, e)| explain(&e))?;

    let page = session.get_authorization_url();
    let state = Url::parse(page).ok().and_then(|url| url.query_pairs().find(|(key, _)| key == "state").map(|(_, value)| value.into_owned()));
    let state = state.ok_or("El servidor MCP dio una dirección de entrada que no vale")?;
    browser::open(app, page)?;
    let answer = loopback.answer(&state).await;
    crate::commands::window::show_main(app);

    let Some(code) = answer.get("code") else {
        let why = answer.get("error_description").or(answer.get("error")).map(String::as_str).unwrap_or_default();
        return Err(if why.is_empty() || why == "access_denied" { "No diste permiso en el navegador, así que no se conectó".into() } else { format!("El servidor MCP no dejó entrar: {why}") });
    };
    session.handle_callback_with_issuer(code, &state, answer.get("iss").map(String::as_str)).await.map_err(|e| explain(&e))?;
    Ok(session.auth_manager)
}

/// Sigue con el permiso guardado. `None` si ya no vale.
pub async fn resume(url: &str, store: Store) -> Result<Option<AuthorizationManager>, String> {
    let mut manager = AuthorizationManager::new(url).await.map_err(|e| explain(&e))?;
    manager.set_credential_store(store);
    Ok(manager.initialize_from_store().await.map_err(|e| explain(&e))?.then_some(manager))
}

pub fn explain(error: &AuthError) -> String {
    match error {
        AuthError::NoAuthorizationSupport | AuthError::RegistrationFailed(_) => {
            "El servidor pide una cuenta, pero no deja que Flux se registre solo. Busca en su web cómo crear una clave o token y escríbelo en «Clave»".into()
        }
        AuthError::HttpError(_) | AuthError::DiscoveryRequestFailed { .. } => "No se pudo hablar con el servidor MCP para entrar: revisa el internet de este equipo".into(),
        other => format!("No se pudo entrar en el servidor MCP: {other}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    #[test]
    fn the_keychain_only_keeps_what_is_needed_to_come_back() {
        let credentials = |refresh: Value| {
            let token = json!({ "access_token": "largo", "token_type": "bearer", "expires_in": 3600, "refresh_token": refresh });
            let all = json!({ "client_id": "c", "token_response": token, "granted_scopes": [], "token_received_at": 99, "issuer": "https://x" });
            let saved: StoredCredentials = serde_json::from_value(all).unwrap();
            serde_json::from_str::<Value>(&kept(&saved).unwrap()).unwrap()
        };
        let saved = credentials(json!("r"));
        assert_eq!((&saved["token_response"]["access_token"], &saved["token_received_at"]), (&json!(""), &json!(0)));
        assert_eq!((&saved["token_response"]["refresh_token"], &saved["issuer"]), (&json!("r"), &json!("https://x")));
        assert_eq!(credentials(Value::Null)["token_response"]["access_token"], "largo", "sin él no habría con qué volver");
    }
}
