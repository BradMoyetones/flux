//! Los accesos de OAuth 2.0 que la persona conectó: con su cuenta, en el navegador
//! (https://www.rfc-editor.org/rfc/rfc8252, siempre con PKCE), o de servidor a servidor.
//! El secreto y lo que renueva el permiso van en el llavero, en un elemento por acceso.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use reqwest::header::ACCEPT;
use reqwest::{redirect, Client, Url};
use serde::Deserialize;
use serde_json::Value;
use tauri::AppHandle;
use url::form_urlencoded;

use crate::engine::registry::Failure;
use crate::errors::AppError;
use crate::services::browser::{self, Attempt, Loopback, Proof};
use crate::services::notifications::notify_session_disconnect;
use crate::state::{OauthAccess, OauthFlow, OauthSend};
use crate::storage::config::ConfigService;
use crate::storage::secrets::Secrets;

const TIMEOUT: Duration = Duration::from_secs(30);
/// Un token se cambia un poco antes de que caduque.
const MARGIN: u64 = 60;

const SECRET: &str = "secret";
const REFRESH: &str = "refresh";
/// Solo se guardan si no hay con qué pedir otro.
// shortcut: Windows admite 2560 bytes por elemento; un token más largo sin renovación no cabe. Partirlo si aparece.
const TOKEN: &str = "token";
const UNTIL: &str = "until";

#[derive(Deserialize)]
pub struct NewAccess {
    #[serde(flatten)]
    access: OauthAccess,
    /// Vacío deja el que había.
    secret: String,
    /// Sustituye al que ya se llama así.
    editing: bool,
}

/// Un token de acceso y, si se sabe, cuándo caduca (en segundos desde 1970).
#[derive(Clone)]
struct Live {
    token: String,
    until: Option<u64>,
}

impl Live {
    fn lasts(&self) -> bool {
        self.until.is_none_or(|until| until > now())
    }
}

pub struct Oauth {
    app: AppHandle,
    config: Arc<ConfigService>,
    http: Client,
    tokens: tokio::sync::Mutex<HashMap<String, Live>>,
    /// La conexión que espera a la persona en el navegador.
    attempt: Attempt,
}

impl Oauth {
    pub fn new(app: AppHandle, config: Arc<ConfigService>) -> Self {
        Self { app, config, http: client(), tokens: Default::default(), attempt: Default::default() }
    }

    /// Consigue el primer token y guarda el acceso. Si falla, el que había queda como estaba.
    pub async fn connect(self: &Arc<Self>, new: NewAccess) -> Result<(), AppError> {
        let own = Arc::clone(self);
        self.attempt.run(async move { own.reach(new).await }).await
    }

    pub fn cancel(&self) {
        self.attempt.cancel();
    }

    async fn reach(&self, NewAccess { access, secret, editing }: NewAccess) -> Result<(), AppError> {
        let mut access = checked(access).map_err(AppError::InvalidConfig)?;
        let before = self.find(&access.name);
        if before.is_some() != editing {
            return Err(AppError::InvalidConfig(match editing {
                true => format!("«{}» ya no está conectado", access.name),
                false => format!("Ya hay un acceso llamado «{}»", access.name),
            }));
        }
        let secrets = self.secrets(&access.name);
        let kept = if editing && secret.is_empty() { secrets.get(SECRET)? } else { None };
        // El guardado solo se manda a donde ya se mandaba.
        if kept.is_some() && before.is_some_and(|b| (b.token_url, b.refresh_url) != (access.token_url.clone(), access.refresh_url.clone())) {
            return Err(AppError::InvalidConfig("Cambió la dirección del token: escribe otra vez el secreto".into()));
        }
        let secret = kept.unwrap_or(secret);
        if secret.is_empty() && access.flow == OauthFlow::Server {
            return Err(AppError::InvalidConfig("Escribe el secreto".into()));
        }

        let grant = match access.flow {
            OauthFlow::User => self.ask(&access, &secret).await,
            OauthFlow::Server => request(&self.http, &access, &secret, &access.token_url, &server_fields(&access)).await,
        };
        let grant = grant.map_err(|refused| AppError::Connection(refused.reason))?;

        access.renews = access.flow == OauthFlow::Server || grant.refresh.is_some();
        // Antes de tocar el llavero: una renovación a medias guardaría encima lo del permiso anterior.
        let mut tokens = self.tokens.lock().await;
        secrets.update(|all| {
            all.clear();
            if !secret.is_empty() {
                all.insert(SECRET.into(), secret);
            }
            if let Some(refresh) = &grant.refresh {
                all.insert(REFRESH.into(), refresh.clone());
            } else if access.flow == OauthFlow::User {
                all.insert(TOKEN.into(), grant.live.token.clone());
                all.extend(grant.live.until.map(|until| (UNTIL.into(), until.to_string())));
            }
            Ok(())
        })?;
        tokens.insert(access.name.clone(), grant.live);
        self.change(|all| {
            all.retain(|a| a.name != access.name);
            all.push(access);
            all.sort_by_key(|a| a.name.to_lowercase());
        })
    }

    /// Abre el navegador y espera a que la persona acepte.
    async fn ask(&self, access: &OauthAccess, secret: &str) -> Result<Grant, Refused> {
        let loopback = Loopback::at(access.port).await?;
        let proof = Proof::new();
        browser::open(&self.app, &consent_url(access, &proof)?)?;
        let answer = loopback.answer(&proof.state).await;
        crate::commands::window::show_main(&self.app);
        let Some(code) = answer.get("code") else {
            let of = |key: &str| answer.get(key).map(String::as_str).unwrap_or_default();
            return Err(explain(of("error"), of("error_description")));
        };
        let redirect = redirect_uri(access);
        let mut fields = vec![("grant_type", "authorization_code"), ("code", code), ("redirect_uri", &redirect), ("code_verifier", &proof.verifier)];
        let extra = resource(access);
        fields.extend(extra.iter().map(|(key, value)| (key.as_str(), value.as_str())));
        request(&self.http, access, secret, &access.token_url, &fields.into_iter().map(owned).collect::<Vec<_>>()).await
    }

    pub async fn remove(&self, name: &str) -> Result<(), AppError> {
        let mut tokens = self.tokens.lock().await;
        self.secrets(name).wipe()?;
        tokens.remove(name);
        self.change(|all| all.retain(|a| a.name != name))
    }

    /// Borra del llavero lo de todos.
    pub fn forget(&self) -> Result<(), AppError> {
        self.config.read(|c| c.oauth.clone()).iter().try_for_each(|access| self.secrets(&access.name).wipe())
    }

    /// El token de un acceso. `refused`: el que un servidor acaba de rechazar; si no hay con qué pedir otro, vuelve el mismo.
    pub async fn token(&self, name: &str, refused: Option<&str>) -> Result<String, Failure> {
        // Se queda cerrado mientras se renueva: varios nodos a la vez piden uno solo.
        let mut tokens = self.tokens.lock().await;
        let access = self.find(name).ok_or_else(|| {
            Failure::permanent(format!("El acceso «{name}» no está conectado a Flux en este equipo. Conéctalo en Ajustes › Conexiones"))
        })?;
        if access.expired {
            return Err(Failure::permanent(closed(name)));
        }
        if let Some(live) = tokens.get(name).filter(|live| live.lasts() && refused != Some(&live.token)) {
            return Ok(live.token.clone());
        }
        let secrets = self.secrets(name);
        let saved = |key: &str| secrets.get(key).map_err(|e| Failure::from(e.to_string()));
        let secret = saved(SECRET)?.unwrap_or_default();
        let renewed = match (access.flow, saved(REFRESH)?) {
            (OauthFlow::Server, _) => request(&self.http, &access, &secret, &access.token_url, &server_fields(&access)).await,
            (OauthFlow::User, Some(refresh)) => {
                let mut fields = vec![owned(("grant_type", "refresh_token")), owned(("refresh_token", &refresh))];
                fields.extend(resource(&access));
                let url = if access.refresh_url.is_empty() { &access.token_url } else { &access.refresh_url };
                request(&self.http, &access, &secret, url, &fields).await
            }
            (OauthFlow::User, None) => {
                let until = saved(UNTIL)?.and_then(|until| until.parse().ok());
                match saved(TOKEN)?.map(|token| Live { token, until }).filter(Live::lasts) {
                    Some(live) => Ok(Grant { live, refresh: None }),
                    None => Err(Refused { reason: String::new(), closed: true }),
                }
            }
        };
        let grant = match renewed {
            Ok(grant) => grant,
            Err(Refused { closed: false, reason }) => return Err(reason.into()),
            Err(Refused { closed: true, .. }) => {
                tokens.remove(name);
                return Err(Failure::permanent(self.expire(name)));
            }
        };
        // Muchos servicios dan uno nuevo cada vez y anulan el anterior: se guarda antes de usar el token.
        if let Some(refresh) = grant.refresh {
            let put = |all: &mut crate::storage::secrets::SecretMap| {
                all.insert(REFRESH.into(), refresh);
                Ok(())
            };
            secrets.update(put).map_err(|e| e.to_string())?;
        }
        tokens.insert(name.to_string(), grant.live.clone());
        Ok(grant.live.token)
    }

    /// El servicio ya no acepta lo que había. Devuelve qué contarle a la persona.
    fn expire(&self, name: &str) -> String {
        if let Err(e) = self.change(|all| all.iter_mut().filter(|a| a.name == name).for_each(|a| a.expired = true)) {
            return e.to_string();
        }
        if let Err(e) = notify_session_disconnect(&self.app, "oauth2", "OAuth 2.0", name, &closed(name)) {
            tracing::warn!("No se pudo avisar de que un acceso de OAuth dejó de valer: {e}");
        }
        closed(name)
    }

    fn find(&self, name: &str) -> Option<OauthAccess> {
        self.config.read(|c| c.oauth.iter().find(|a| a.name == name).cloned())
    }

    fn secrets(&self, name: &str) -> Secrets {
        Secrets::in_keychain(&self.app.config().identifier, &format!("oauth {name}"))
    }

    fn change(&self, change: impl FnOnce(&mut Vec<OauthAccess>)) -> Result<(), AppError> {
        self.config.update(&self.app, |c| change(&mut c.oauth))
    }
}

fn closed(name: &str) -> String {
    format!("«{name}» ya no da permiso. Conéctalo de nuevo en Ajustes › Conexiones › OAuth 2.0")
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs()
}

/// Sin seguir redirecciones: el secreto acabaría en otro sitio.
fn client() -> Client {
    Client::builder().redirect(redirect::Policy::none()).timeout(TIMEOUT).build().unwrap_or_default()
}

fn owned((key, value): (&str, &str)) -> (String, String) {
    (key.into(), value.into())
}

/// Sin espacios de más y con lo que hace falta.
fn checked(mut access: OauthAccess) -> Result<OauthAccess, String> {
    let texts = [&mut access.name, &mut access.auth_url, &mut access.token_url, &mut access.refresh_url, &mut access.client_id, &mut access.scope, &mut access.extra];
    texts.into_iter().for_each(|text| *text = text.trim().to_string());
    if access.name.is_empty() || access.name.chars().count() > 60 || access.name.contains(char::is_control) {
        return Err("Escribe un nombre corto para el acceso".into());
    }
    let web = |text: &str| Url::parse(text).is_ok_and(|url| ["http", "https"].contains(&url.scheme()));
    if access.flow == OauthFlow::User && !web(&access.auth_url) {
        return Err("«Página para dar permiso» debe empezar por https:// o http://".into());
    }
    if !web(&access.token_url) || !access.refresh_url.is_empty() && !web(&access.refresh_url) {
        return Err("La dirección del token debe empezar por https:// o http://".into());
    }
    if access.client_id.is_empty() {
        return Err("Escribe el ID de cliente".into());
    }
    if access.flow == OauthFlow::User && access.port < 1024 {
        return Err("El puerto va de 1024 a 65535".into());
    }
    access.expired = false;
    Ok(access)
}

fn redirect_uri(access: &OauthAccess) -> String {
    format!("http://{}:{}/callback", if access.localhost { "localhost" } else { "127.0.0.1" }, access.port)
}

fn extra(access: &OauthAccess) -> Vec<(String, String)> {
    form_urlencoded::parse(access.extra.as_bytes()).into_owned().filter(|(key, _)| !key.is_empty()).collect()
}

/// De los parámetros de más, el único que va también al pedir el token (RFC 8707): hay servicios que rechazan los otros ahí.
fn resource(access: &OauthAccess) -> Vec<(String, String)> {
    extra(access).into_iter().filter(|(key, _)| key == "resource").collect()
}

fn server_fields(access: &OauthAccess) -> Vec<(String, String)> {
    let mut fields = vec![owned(("grant_type", "client_credentials"))];
    if !access.scope.is_empty() {
        fields.push(owned(("scope", &access.scope)));
    }
    fields.extend(extra(access));
    fields
}

fn consent_url(access: &OauthAccess, proof: &Proof) -> Result<String, String> {
    let mut url = Url::parse(&access.auth_url).map_err(|_| "«Página para dar permiso» no es una dirección válida")?;
    let mut query = url.query_pairs_mut();
    query.extend_pairs([("response_type", "code"), ("client_id", &access.client_id), ("redirect_uri", &redirect_uri(access))]);
    if !access.scope.is_empty() {
        query.append_pair("scope", &access.scope);
    }
    query.extend_pairs([("state", proof.state.as_str()), ("code_challenge", &proof.challenge()), ("code_challenge_method", "S256")]);
    query.extend_pairs(extra(access));
    drop(query);
    Ok(url.into())
}

struct Grant {
    live: Live,
    refresh: Option<String>,
}

#[derive(Debug)]
struct Refused {
    reason: String,
    /// No es un tropiezo: hay que volver a conectar.
    closed: bool,
}

impl From<String> for Refused {
    fn from(reason: String) -> Self {
        Self { reason, closed: false }
    }
}

/// Pide un token: https://www.rfc-editor.org/rfc/rfc6749#section-5
async fn request(http: &Client, access: &OauthAccess, secret: &str, url: &str, fields: &[(String, String)]) -> Result<Grant, Refused> {
    let mut form = fields.to_vec();
    let mut request = http.post(url).header(ACCEPT, "application/json");
    if access.send == OauthSend::Header && !secret.is_empty() {
        // Codificados, como pide la RFC 6749 en su apartado 2.3.1.
        let encoded = |text: &str| form_urlencoded::byte_serialize(text.as_bytes()).collect::<String>();
        request = request.basic_auth(encoded(&access.client_id), Some(encoded(secret)));
    } else {
        form.push(owned(("client_id", &access.client_id)));
        if !secret.is_empty() {
            form.push(owned(("client_secret", secret)));
        }
    }
    let offline = |e: reqwest::Error| {
        let site = Url::parse(url).ok().and_then(|url| url.host_str().map(String::from)).unwrap_or_default();
        Refused::from(if e.is_timeout() { format!("{site} tardó demasiado en dar el token") } else { format!("No se pudo hablar con {site} para pedir el token") })
    };
    let reply = request.form(&form).send().await.map_err(offline)?;
    let status = reply.status();
    let body: Value = serde_json::from_slice(&reply.bytes().await.map_err(offline)?).unwrap_or_default();
    // Hay servicios que cuentan el error con un 200.
    let text = |key: &str| body[key].as_str().filter(|text| !text.is_empty());
    if let Some(error) = text("error") {
        return Err(explain(error, text("error_description").unwrap_or_default()));
    }
    let Some(token) = text("access_token").filter(|_| status.is_success()) else {
        return Err(format!("La dirección del token respondió {status} sin dar ninguno: revisa que sea la correcta").into());
    };
    // Algunos lo mandan como texto.
    let seconds = body["expires_in"].as_u64().or_else(|| text("expires_in")?.parse().ok());
    let until = seconds.map(|seconds| now() + seconds - MARGIN.min(seconds / 2));
    Ok(Grant { live: Live { token: token.into(), until }, refresh: text("refresh_token").map(String::from) })
}

fn explain(error: &str, detail: &str) -> Refused {
    let reason = match error {
        "access_denied" => "No diste permiso en el navegador, así que no se conectó".into(),
        "invalid_client" => "El servicio no reconoce el ID de cliente o el secreto. Si son correctos, cambia «Enviar el ID y el secreto» en Más opciones".into(),
        "redirect_uri_mismatch" => "El servicio no tiene registrada la dirección de vuelta: cópiala y añádela allí".into(),
        "" => "El servicio no dio permiso ni dijo por qué".into(),
        _ if detail.is_empty() => format!("El servicio no dio permiso ({error})"),
        _ => format!("El servicio no dio permiso: {detail}"),
    };
    Refused { reason, closed: ["invalid_grant", "invalid_client"].contains(&error) }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    use super::*;

    fn access(change: impl FnOnce(&mut OauthAccess)) -> OauthAccess {
        let mut access = OauthAccess {
            name: "CRM".into(),
            flow: OauthFlow::User,
            auth_url: "https://crm.test/authorize?tenant=1".into(),
            token_url: "https://crm.test/token".into(),
            refresh_url: String::new(),
            client_id: "mi id".into(),
            scope: "leer escribir".into(),
            send: OauthSend::Header,
            localhost: false,
            port: 8917,
            extra: "audience=https://api.test&resource=r".into(),
            renews: false,
            expired: false,
        };
        change(&mut access);
        access
    }

    /// Responde siempre lo mismo y guarda lo que le llega.
    async fn service(status: &'static str, body: &'static str) -> (String, Arc<Mutex<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/token", listener.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(String::new()));
        let heard = Arc::clone(&seen);
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let mut all = String::new();
                while !all.contains("grant_type=") {
                    let mut chunk = [0; 4096];
                    let read = socket.read(&mut chunk).await.unwrap();
                    all.push_str(&String::from_utf8_lossy(&chunk[..read]));
                }
                *heard.lock().unwrap() = all;
                let reply = format!("HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len());
                socket.write_all(reply.as_bytes()).await.unwrap();
            }
        });
        (url, seen)
    }

    #[test]
    fn the_consent_page_gets_the_proof_and_the_extra_parameters() {
        let proof = Proof::new();
        let url = Url::parse(&consent_url(&access(|_| ()), &proof).unwrap()).unwrap();
        let query: HashMap<_, _> = url.query_pairs().into_owned().collect();
        let expected = [
            ("tenant", "1"),
            ("client_id", "mi id"),
            ("redirect_uri", "http://127.0.0.1:8917/callback"),
            ("scope", "leer escribir"),
            ("audience", "https://api.test"),
            ("code_challenge_method", "S256"),
            ("state", &proof.state),
            ("code_challenge", &proof.challenge()),
        ];
        expected.into_iter().for_each(|(key, value)| assert_eq!(query[key], value, "{key}"));
        assert!(!url.as_str().contains(&proof.verifier));
        assert!(redirect_uri(&access(|a| a.localhost = true)).starts_with("http://localhost:8917/"));
        assert_eq!(resource(&access(|_| ())), [owned(("resource", "r"))]);
    }

    #[tokio::test]
    async fn the_client_identifies_itself_as_the_service_wants() {
        let (url, seen) = service("200 OK", r#"{"access_token":"t","expires_in":"3600","refresh_token":"r"}"#).await;
        let ask = async |access: OauthAccess, secret: &str| {
            let grant = request(&client(), &access, secret, &url, &server_fields(&access)).await.unwrap();
            (grant, seen.lock().unwrap().clone())
        };
        let (grant, sent) = ask(access(|_| ()), "a:b").await;
        assert_eq!((grant.live.token.as_str(), grant.refresh.as_deref()), ("t", Some("r")));
        let left = grant.live.until.unwrap() - now();
        assert!((3530..=3540).contains(&left), "{left}");
        // «mi+id:a%3Ab»
        assert!(sent.contains("authorization: Basic bWkraWQ6YSUzQWI="), "{sent}");
        assert!(!sent.contains("client_id=") && sent.contains("scope=leer+escribir&audience="), "{sent}");

        let (_, sent) = ask(access(|a| a.send = OauthSend::Body), "x").await;
        assert!(sent.contains("client_id=mi+id&client_secret=x") && !sent.contains("authorization:"), "{sent}");
        // Sin secreto, el ID va siempre en el cuerpo.
        let (_, sent) = ask(access(|_| ()), "").await;
        assert!(sent.contains("client_id=mi+id") && !sent.contains("client_secret") && !sent.contains("authorization:"), "{sent}");
    }

    #[tokio::test]
    async fn a_refusal_says_if_it_has_to_be_connected_again() {
        for (status, body, closed) in [
            ("400 Bad Request", r#"{"error":"invalid_grant"}"#, true),
            ("401 Unauthorized", r#"{"error":"invalid_client"}"#, true),
            ("200 OK", r#"{"error":"slow_down","error_description":"espera"}"#, false),
            ("503 Service Unavailable", "", false),
            ("200 OK", "<html>", false),
        ] {
            let (url, _) = service(status, body).await;
            let refused = request(&client(), &access(|_| ()), "x", &url, &[owned(("grant_type", "refresh_token"))]).await.err().unwrap();
            assert_eq!(refused.closed, closed, "{body}: {}", refused.reason);
        }
    }

    #[test]
    fn what_is_missing_is_said_before_opening_the_browser() {
        assert_eq!(checked(access(|a| a.name = " CRM ".into())).unwrap().name, "CRM");
        assert!(checked(access(|a| a.auth_url = "javascript:x".into())).is_err());
        assert!(checked(access(|a| a.port = 80)).is_err());
        assert!(checked(access(|a| (a.flow, a.auth_url, a.port) = (OauthFlow::Server, String::new(), 0))).is_ok());
        assert!(checked(access(|a| a.client_id = " ".into())).is_err());
    }
}
