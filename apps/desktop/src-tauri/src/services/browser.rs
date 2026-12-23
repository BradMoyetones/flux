//! Conectar una cuenta en el navegador de la persona. Vuelve a la app por una dirección de este equipo
//! que solo existe mientras acepta: https://developers.google.com/identity/protocols/oauth2/native-app

use std::collections::HashMap;
use std::future::Future;
use std::sync::Mutex;
use std::time::Duration;

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use sha2::{Digest, Sha256};
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::task::AbortHandle;

use crate::errors::AppError;

/// Lo que se espera a que la persona acepte en el navegador.
const PATIENCE: Duration = Duration::from_secs(300);

/// Una conexión que espera a la persona. Una nueva sustituye a la anterior.
#[derive(Default)]
pub struct Attempt(Mutex<Option<AbortHandle>>);

impl Attempt {
    pub async fn run<T: Send + 'static>(&self, work: impl Future<Output = Result<T, AppError>> + Send + 'static) -> Result<T, AppError> {
        let task = tokio::spawn(async move {
            let late = |_| AppError::Connection("Pasaron cinco minutos sin respuesta del navegador: vuelve a intentarlo".into());
            tokio::time::timeout(PATIENCE, work).await.map_err(late)?
        });
        if let Some(before) = self.current().replace(task.abort_handle()) {
            before.abort();
        }
        task.await.map_err(|_| AppError::Connection("Se canceló la conexión".into()))?
    }

    pub fn cancel(&self) {
        if let Some(attempt) = self.current().take() {
            attempt.abort();
        }
    }

    fn current(&self) -> std::sync::MutexGuard<'_, Option<AbortHandle>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// La dirección la puede dar un servidor ajeno: solo se abre una página web.
pub fn open(app: &AppHandle, url: &str) -> Result<(), String> {
    if !["https://", "http://"].iter().any(|scheme| url.starts_with(scheme)) {
        return Err("La página para dar permiso no es una dirección web".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| format!("No se pudo abrir el navegador: {e}"))
}

/// Lo que prueba que quien canjea el código es quien lo pidió (PKCE, RFC 7636).
pub struct Proof {
    pub state: String,
    pub verifier: String,
}

impl Proof {
    pub fn new() -> Self {
        let random = || uuid::Uuid::new_v4().simple().to_string();
        Self { state: random(), verifier: random() + &random() }
    }

    pub fn challenge(&self) -> String {
        URL_SAFE_NO_PAD.encode(Sha256::digest(&self.verifier))
    }
}

pub struct Loopback {
    listener: TcpListener,
    pub url: String,
}

impl Loopback {
    /// En un puerto libre cualquiera.
    pub async fn open() -> Result<Self, String> {
        Self::at(0).await
    }

    pub async fn at(port: u16) -> Result<Self, String> {
        let fail = |e: std::io::Error| match e.kind() {
            std::io::ErrorKind::AddrInUse => format!("Otro programa usa el puerto {port}: ciérralo o elige otro puerto"),
            _ => format!("No se pudo esperar la respuesta del navegador: {e}"),
        };
        let listener = TcpListener::bind(("127.0.0.1", port)).await.map_err(fail)?;
        let url = format!("http://{}", listener.local_addr().map_err(fail)?);
        Ok(Self { listener, url })
    }

    /// Lo que trae el navegador al volver. Solo vale la respuesta a esta petición (`state`): otra
    /// página del equipo también podría llamar aquí.
    pub async fn answer(self, state: &str) -> HashMap<String, String> {
        loop {
            let Ok((mut socket, _)) = self.listener.accept().await else { continue };
            let Some(query) = read_query(&mut socket).await else { continue };
            if query.get("state").map(String::as_str) != Some(state) {
                reply(&mut socket, "404 Not Found", "").await;
                continue;
            }
            let text = if query.contains_key("error") { "No se conectó la cuenta." } else { "Ya casi está." };
            reply(&mut socket, "200 OK", text).await;
            return query;
        }
    }
}

async fn read_query(socket: &mut TcpStream) -> Option<HashMap<String, String>> {
    let mut head = [0; 8192];
    // Un navegador puede abrir una conexión de más y no mandar nada.
    let wait = std::time::Duration::from_secs(5);
    let read = tokio::time::timeout(wait, socket.read(&mut head)).await.ok()?.ok()?;
    let head = String::from_utf8_lossy(&head[..read]);
    let path = head.strip_prefix("GET ")?.split(' ').next()?;
    let url = reqwest::Url::parse("http://127.0.0.1").ok()?.join(path).ok()?;
    Some(url.query_pairs().into_owned().collect())
}

async fn reply(socket: &mut TcpStream, status: &str, text: &str) {
    let page = format!(
        "<!doctype html><html lang=\"es\"><meta charset=\"utf-8\"><title>Flux</title><style>body{{font:16px system-ui;display:grid;place-content:center;min-height:90vh;text-align:center;color-scheme:light dark}}</style><h1>{text}</h1><p>Vuelve a Flux. Puedes cerrar esta pestaña."
    );
    let head = format!("HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", page.len());
    let _ = socket.write_all((head + &page).as_bytes()).await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_challenge_is_the_one_of_the_standard() {
        // El par de ejemplo de la RFC 7636.
        let proof = Proof { state: "s".into(), verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk".into() };
        assert_eq!(proof.challenge(), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
        assert!((43..=128).contains(&Proof::new().verifier.len()));
    }

    #[tokio::test]
    async fn only_the_answer_to_this_request_counts() {
        let loopback = Loopback::open().await.unwrap();
        let url = loopback.url.clone();
        let browser = async {
            let get = |path: &str| reqwest::get(format!("{url}{path}"));
            assert_eq!(get("/favicon.ico").await.unwrap().status(), 404);
            assert_eq!(get("/?code=robado&state=otro").await.unwrap().status(), 404);
            assert!(get("/?code=4%2Fabc&state=mio").await.unwrap().text().await.unwrap().contains("Vuelve a Flux"));
        };
        let (answer, _) = tokio::join!(loopback.answer("mio"), browser);
        assert_eq!(answer["code"], "4/abc");
    }
}
