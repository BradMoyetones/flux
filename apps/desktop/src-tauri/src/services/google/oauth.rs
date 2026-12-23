//! Los pasos de OAuth para una app de escritorio, con PKCE.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use reqwest::{Client, Url};
use serde::Deserialize;

use super::at;
use crate::services::browser::Proof;

/// La app de Google Cloud de la persona. En una de escritorio el secreto no protege nada, pero Google lo pide.
#[derive(Clone)]
pub struct App {
    pub id: String,
    pub secret: String,
}

#[derive(Deserialize)]
pub struct Grant {
    pub access_token: String,
    pub expires_in: u64,
    #[serde(default)]
    pub scope: String,
    pub refresh_token: Option<String>,
    id_token: Option<String>,
}

/// `account`: la cuenta con la que ya se conectó, para no tener que elegirla otra vez.
pub fn consent_url(proof: &Proof, app: &App, redirect: &str, scopes: &str, account: Option<&str>) -> String {
    let challenge = proof.challenge();
    let mut query = vec![
        ("client_id", app.id.as_str()),
        ("redirect_uri", redirect),
        ("response_type", "code"),
        ("scope", scopes),
        ("state", &proof.state),
        ("code_challenge", &challenge),
        ("code_challenge_method", "S256"),
        ("access_type", "offline"),
        // Sin esto, la segunda vez no llega un permiso nuevo para seguir conectado.
        ("prompt", if account.is_some() { "consent" } else { "consent select_account" }),
    ];
    query.extend(account.map(|email| ("login_hint", email)));
    Url::parse_with_params(&at("https://accounts.google.com/o/oauth2/v2/auth"), query).map(String::from).unwrap_or_default()
}

pub async fn exchange(http: &Client, proof: &Proof, app: &App, redirect: &str, code: &str) -> Result<Grant, Refused> {
    let fields = [("code", code), ("code_verifier", &proof.verifier), ("redirect_uri", redirect), ("grant_type", "authorization_code")];
    grant(http, app, &fields).await
}

impl Grant {
    /// De quién es la cuenta. El dato viene de Google por una conexión segura: no hace falta comprobar su firma.
    pub fn email(&self) -> Option<String> {
        let payload = self.id_token.as_deref()?.split('.').nth(1)?;
        let claims: serde_json::Value = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(payload).ok()?).ok()?;
        claims["email"].as_str().map(String::from)
    }
}

#[derive(Debug, PartialEq)]
pub enum Refused {
    /// El permiso ya no vale: hay que volver a conectar la cuenta.
    Expired,
    Because(String),
}

pub async fn refresh(http: &Client, app: &App, refresh_token: &str) -> Result<Grant, Refused> {
    grant(http, app, &[("refresh_token", refresh_token), ("grant_type", "refresh_token")]).await
}

/// Retira todos los permisos que la cuenta dio a esta app.
pub async fn revoke(http: &Client, token: &str) -> Result<(), String> {
    let reply = http.post(at("https://oauth2.googleapis.com/revoke")).form(&[("token", token)]).send().await;
    reply.and_then(|r| r.error_for_status()).map(|_| ()).map_err(|e| e.without_url().to_string())
}

async fn grant(http: &Client, app: &App, fields: &[(&str, &str)]) -> Result<Grant, Refused> {
    let mut form = vec![("client_id", app.id.as_str()), ("client_secret", app.secret.as_str())];
    form.extend(fields);
    let offline = |e: reqwest::Error| Refused::Because(super::offline(&e));
    let reply = http.post(at("https://oauth2.googleapis.com/token")).form(&form).send().await.map_err(offline)?;
    if reply.status().is_success() {
        return reply.json().await.map_err(|e| Refused::Because(format!("Google respondió algo inesperado: {}", e.without_url())));
    }
    let error: serde_json::Value = reply.json().await.unwrap_or_default();
    Err(explain(error["error"].as_str().unwrap_or_default(), error["error_description"].as_str().unwrap_or_default()))
}

/// Los errores de https://developers.google.com/identity/protocols/oauth2/native-app
pub fn explain(error: &str, detail: &str) -> Refused {
    Refused::Because(match error {
        "invalid_grant" => return Refused::Expired,
        "access_denied" => "No diste permiso en Google, así que no se conectó nada".into(),
        "invalid_client" | "unauthorized_client" => "Google no reconoce el ID o el secreto de tu app: cópialos otra vez desde Google Cloud".into(),
        "client_user_mismatch" | "org_internal" => "Esa cuenta no puede usar tu app de Google. En modo Personal solo entra la cuenta que la creó".into(),
        "redirect_uri_mismatch" => "El cliente de Google no es de tipo «App de escritorio»: crea uno de ese tipo".into(),
        _ if detail.is_empty() => format!("Google no aceptó la conexión ({error})"),
        _ => format!("Google no aceptó la conexión: {detail}"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_request_is_tied_to_who_made_it() {
        let app = App { id: "id".into(), secret: "no-va".into() };
        let proof = Proof { state: "s".into(), verifier: "v".into() };
        let url = Url::parse(&consent_url(&proof, &app, "http://127.0.0.1:1", "a b", Some("ana@x.com"))).unwrap();
        let query: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
        assert_eq!(query["code_challenge"], proof.challenge());
        assert_eq!((query["state"].as_str(), query["scope"].as_str(), query["login_hint"].as_str()), ("s", "a b", "ana@x.com"));
        assert!(!url.as_str().contains("no-va"));
    }

    #[test]
    fn the_account_comes_with_the_grant() {
        let claims = URL_SAFE_NO_PAD.encode(r#"{"email":"ana@x.com"}"#);
        let grant = serde_json::json!({ "access_token": "a", "expires_in": 1, "id_token": format!("x.{claims}.y") });
        assert_eq!(serde_json::from_value::<Grant>(grant).unwrap().email().as_deref(), Some("ana@x.com"));
        assert_eq!(explain("invalid_grant", ""), Refused::Expired);
    }
}
