//! Recibe webhooks en este equipo: `http://127.0.0.1:PORT/webhook/<dirección>`. La dirección es la
//! clave, difícil de adivinar, como en Home Assistant: https://www.home-assistant.io/triggers/webhook/

use std::collections::HashMap;
use std::convert::Infallible;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use http_body_util::{BodyExt, Full, Limited};
use hyper::body::{Bytes, Incoming};
use hyper::header::{ALLOW, CONTENT_TYPE};
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use serde_json::{json, Map, Value};
use tokio::net::TcpListener;
use tokio::sync::oneshot;

/// shortcut: un puerto fijo para que la dirección no cambie; hacerlo configurable si alguien lo tiene ocupado.
pub const PORT: u16 = 47_800;
/// Lo mismo que n8n: https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/
const MAX_BODY: usize = 16 * 1024 * 1024;
/// Lo que «Probar» espera una petición.
pub const PATIENCE: Duration = Duration::from_secs(120);

pub fn address(token: &str) -> String {
    format!("http://127.0.0.1:{PORT}/webhook/{token}")
}

type Deliver = Box<dyn Fn(Value) -> bool + Send + Sync>;

struct Route {
    /// El nodo que la sirve: volver a activar su flujo la reemplaza.
    owner: String,
    /// Para que la ruta vieja, al soltarse tarde, no quite la nueva.
    turn: u64,
    method: String,
    deliver: Deliver,
}

#[derive(Default)]
pub struct Webhooks {
    routes: Mutex<HashMap<String, Route>>,
    /// Quien prueba el nodo a mano: se lleva la siguiente petición.
    tests: Mutex<HashMap<String, (String, oneshot::Sender<Value>)>>,
    listening: tokio::sync::Mutex<bool>,
    turns: std::sync::atomic::AtomicU64,
}

/// Mientras exista, la dirección lanza el flujo.
pub struct Listening {
    hooks: Arc<Webhooks>,
    token: String,
    turn: u64,
}

impl Drop for Listening {
    fn drop(&mut self) {
        let mut routes = lock(&self.hooks.routes);
        if routes.get(&self.token).is_some_and(|route| route.turn == self.turn) {
            routes.remove(&self.token);
        }
    }
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

/// «any» acepta cualquiera. HEAD nunca lanza nada.
fn accepts(method: &str, asked: &Method) -> bool {
    method == "any" || method.eq_ignore_ascii_case(asked.as_str())
}

impl Webhooks {
    /// Sirve la dirección con `deliver`, que devuelve `false` si ya hay demasiadas ejecuciones esperando.
    pub async fn listen(
        self: &Arc<Self>,
        owner: &str,
        token: &str,
        method: &str,
        deliver: impl Fn(Value) -> bool + Send + Sync + 'static,
    ) -> Result<Listening, String> {
        self.open().await?;
        let mut routes = lock(&self.routes);
        if routes.get(token).is_some_and(|route| route.owner != owner) {
            return Err("Otro flujo activo ya usa esta dirección. Pide una nueva en el nodo".into());
        }
        let turn = self.turns.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let route = Route { owner: owner.to_string(), turn, method: method.to_string(), deliver: Box::new(deliver) };
        routes.insert(token.to_string(), route);
        Ok(Listening { hooks: Arc::clone(self), token: token.to_string(), turn })
    }

    /// La siguiente petición a la dirección, aunque el flujo no esté activo.
    pub async fn wait(self: &Arc<Self>, token: &str, method: &str) -> Result<Value, String> {
        self.open().await?;
        let (sender, receiver) = oneshot::channel();
        lock(&self.tests).insert(token.to_string(), (method.to_string(), sender));
        tracing::info!("Esperando una petición {} en {} durante dos minutos", method.to_uppercase(), address(token));
        let got = tokio::time::timeout(PATIENCE, receiver).await;
        lock(&self.tests).remove(token);
        match got {
            Ok(Ok(request)) => Ok(request),
            _ => Err(format!("No llegó ninguna petición en dos minutos. Envía una a {} y vuelve a probar", address(token))),
        }
    }

    async fn open(self: &Arc<Self>) -> Result<(), String> {
        let mut listening = self.listening.lock().await;
        if !*listening {
            // Solo este equipo: para recibir de fuera hace falta un relevo.
            let listener = TcpListener::bind(("127.0.0.1", PORT))
                .await
                .map_err(|e| format!("No se pudo abrir el puerto {PORT} para recibir webhooks: {e}. Puede que otro programa lo esté usando"))?;
            tokio::spawn(Arc::clone(self).serve(listener));
            *listening = true;
        }
        Ok(())
    }

    async fn serve(self: Arc<Self>, listener: TcpListener) {
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                tokio::time::sleep(Duration::from_millis(100)).await;
                continue;
            };
            let hooks = Arc::clone(&self);
            tokio::spawn(async move {
                let service = service_fn(move |request| {
                    let hooks = Arc::clone(&hooks);
                    async move { Ok::<_, Infallible>(hooks.answer(request).await) }
                });
                let _ = http1::Builder::new().serve_connection(TokioIo::new(stream), service).await;
            });
        }
    }

    async fn answer(&self, request: Request<Incoming>) -> Response<Full<Bytes>> {
        let Some(token) = request.uri().path().strip_prefix("/webhook/").map(String::from) else {
            return reply(StatusCode::NOT_FOUND, json!({ "error": "not found" }));
        };
        let method = request.method().clone();
        let expected = lock(&self.tests).get(&token).map(|(m, _)| m.clone()).or_else(|| lock(&self.routes).get(&token).map(|r| r.method.clone()));
        let Some(expected) = expected else {
            return reply(StatusCode::NOT_FOUND, json!({ "error": "no active flow listens at this address" }));
        };
        if method == Method::HEAD {
            return reply(StatusCode::OK, Value::Null);
        }
        if !accepts(&expected, &method) {
            let mut response = reply(StatusCode::METHOD_NOT_ALLOWED, json!({ "error": format!("this address only accepts {}", expected.to_uppercase()) }));
            response.headers_mut().insert(ALLOW, expected.to_uppercase().parse().expect("un método es una cabecera válida"));
            return response;
        }
        let received = match read(request).await {
            Ok(received) => received,
            Err((status, error)) => return reply(status, json!({ "error": error })),
        };
        if let Some((_, sender)) = lock(&self.tests).remove(&token) {
            if sender.send(received.clone()).is_ok() {
                return reply(StatusCode::OK, json!({ "status": "received" }));
            }
        }
        let accepted = lock(&self.routes).get(&token).map(|route| (route.deliver)(received));
        match accepted {
            Some(true) => reply(StatusCode::ACCEPTED, json!({ "status": "accepted" })),
            Some(false) => reply(StatusCode::TOO_MANY_REQUESTS, json!({ "error": "too many runs waiting, try again later" })),
            None => reply(StatusCode::NOT_FOUND, json!({ "error": "no active flow listens at this address" })),
        }
    }
}

fn reply(status: StatusCode, body: Value) -> Response<Full<Bytes>> {
    let body = if body.is_null() { Bytes::new() } else { Bytes::from(body.to_string()) };
    let mut response = Response::new(Full::new(body));
    *response.status_mut() = status;
    response.headers_mut().insert(CONTENT_TYPE, "application/json".parse().expect("válida"));
    response
}

/// Lo que recibe el flujo: método, consulta, cabeceras y cuerpo.
async fn read(request: Request<Incoming>) -> Result<Value, (StatusCode, String)> {
    let (parts, body) = request.into_parts();
    let bytes = Limited::new(body, MAX_BODY)
        .collect()
        .await
        .map_err(|_| (StatusCode::PAYLOAD_TOO_LARGE, format!("the body is larger than {} MB", MAX_BODY / 1024 / 1024)))?
        .to_bytes();
    let headers: Map<String, Value> = parts.headers.iter().map(|(name, value)| (name.as_str().to_string(), String::from_utf8_lossy(value.as_bytes()).into())).collect();
    let kind = headers.get("content-type").and_then(Value::as_str).unwrap_or_default().to_ascii_lowercase();
    Ok(json!({
        "method": parts.method.as_str(),
        "query": pairs(parts.uri.query().unwrap_or_default()),
        "headers": headers,
        "body": body_of(&kind, &bytes).map_err(|e| (StatusCode::BAD_REQUEST, e))?,
    }))
}

/// shortcut: una clave repetida se queda con el último valor; dar una lista si alguien la necesita.
fn pairs(text: &str) -> Value {
    url::form_urlencoded::parse(text.as_bytes()).map(|(k, v)| (k.into_owned(), Value::from(v.into_owned()))).collect::<Map<_, _>>().into()
}

fn body_of(kind: &str, bytes: &[u8]) -> Result<Value, String> {
    if bytes.is_empty() {
        return Ok(Value::Null);
    }
    if kind.contains("json") {
        return serde_json::from_slice(bytes).map_err(|e| format!("the body is not valid JSON: {e}"));
    }
    if kind.starts_with("application/x-www-form-urlencoded") {
        return Ok(pairs(&String::from_utf8_lossy(bytes)));
    }
    // shortcut: archivos y otros binarios no se reciben; añadirlos (multipart) cuando alguien los pida.
    String::from_utf8(bytes.to_vec()).map(Value::from).map_err(|_| "send JSON, a form or text: files are not supported yet".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn activating_again_keeps_the_address_and_another_flow_cannot_take_it() {
        let hooks = Arc::new(Webhooks::default());
        let token = "prueba-de-rutas-0001";
        let old = hooks.listen("flujo/nodo", token, "post", |_| true).await.unwrap();
        assert!(hooks.listen("otro/nodo", token, "post", |_| true).await.is_err());
        let new = hooks.listen("flujo/nodo", token, "any", |_| true).await.unwrap();
        drop(old);
        assert_eq!(lock(&hooks.routes)[token].method, "any");
        drop(new);
        assert!(lock(&hooks.routes).is_empty());
    }

    #[test]
    fn the_body_is_read_by_its_type() {
        assert_eq!(body_of("application/json; charset=utf-8", br#"{"a":1}"#).unwrap(), json!({ "a": 1 }));
        assert_eq!(body_of("application/x-www-form-urlencoded", b"a=1&b=hola+mundo").unwrap(), json!({ "a": "1", "b": "hola mundo" }));
        assert_eq!(body_of("text/plain", "ñ".as_bytes()).unwrap(), json!("ñ"));
        assert_eq!(body_of("application/json", b"").unwrap(), Value::Null);
        assert!(body_of("application/json", b"{roto").is_err() && body_of("application/octet-stream", &[0xff, 0xfe]).is_err());
        assert!(accepts("any", &Method::DELETE) && accepts("post", &Method::POST) && !accepts("post", &Method::GET));
    }
}
