use std::collections::BTreeMap;
use std::error::Error;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use async_trait::async_trait;
use reqwest::cookie::{CookieStore, Jar};
use reqwest::header::{HeaderMap, HeaderValue, CONTENT_TYPE, COOKIE};
use reqwest::{multipart, redirect, Client, Method, RequestBuilder, Response, StatusCode, Url};
use serde::Deserialize;
use serde_json::{json, Value};

use super::curl;
use crate::engine::context::ExecutionContext;
use crate::engine::interpolate::to_text;
use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Field, Import, NodeSpec, NETWORK};

pub struct HttpPlugin;

pub const FORM: &str = "application/x-www-form-urlencoded";
pub const JSON: &str = "application/json";
const WITH_BODY: [&str; 4] = ["POST", "PUT", "PATCH", "DELETE"];

pub fn spec() -> NodeSpec {
    let body = |field: Field, kind: &'static str| field.when("method", WITH_BODY).when("bodyType", [kind]);
    let auth = |field: Field, kind: &'static str| field.when("authType", [kind]);

    NodeSpec {
        node_type: "http",
        label: "Petición HTTP",
        description: "Llama a una página o a una API y devuelve su respuesta.",
        icon: "Globe",
        color: "#3b82f6",
        category: NETWORK,
        summary: &["method", "url"],
        external: true,
        import: Some(Import { label: "Importar cURL", placeholder: "curl https://api.example.com -H 'Accept: application/json'" }),
        fields: vec![
            Field::select("method", "Método", &["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].map(|m| (m, m))),
            Field::text("url", "URL").required().placeholder("https://api.example.com/endpoint"),
            Field::key_value("queryParams", "Parámetros de la URL"),
            Field::key_value("headers", "Cabeceras"),
            Field::select(
                "bodyType",
                "Tipo",
                &[
                    ("none", "Sin cuerpo"),
                    ("json", "JSON"),
                    ("form", "Formulario"),
                    ("multipart", "Formulario con archivos (multipart)"),
                    ("text", "Texto"),
                ],
            )
            .section("Cuerpo")
            .when("method", WITH_BODY),
            body(Field::json("body", "Contenido").placeholder(r#"{"clave": "valor"}"#), "json"),
            body(Field::key_value("bodyParams", "Campos"), "form"),
            body(Field::key_value_or_file("parts", "Campos"), "multipart"),
            body(Field::multiline("body", "Contenido"), "text"),
            body(Field::text("contentType", "Content-Type").placeholder("text/plain"), "text"),
            Field::select(
                "authType",
                "Tipo",
                &[("none", "Ninguna"), ("basic", "Usuario y contraseña (Basic)"), ("bearer", "Token (Bearer)"), ("apiKey", "API key")],
            )
            .section("Autenticación"),
            auth(Field::text("username", "Usuario").required(), "basic"),
            // Algunas API usan solo el usuario, sin contraseña.
            auth(Field::secret("password", "Contraseña"), "basic"),
            auth(Field::secret("token", "Token").required(), "bearer"),
            auth(Field::text("apiKeyName", "Nombre").placeholder("X-API-Key").required(), "apiKey"),
            auth(Field::secret("apiKeyValue", "Valor").required(), "apiKey"),
            Field::select("apiKeyIn", "Enviar en", &[("header", "Una cabecera"), ("query", "La URL")]).when("authType", ["apiKey"]),
            Field::toggle("persistCookies", "Mantener la sesión", true)
                .section("Cookies")
                .help("Los nodos HTTP de una misma ejecución comparten las cookies, como un navegador."),
            Field::text("rawCookies", "Cookies a mano")
                .placeholder("nombre=valor; otra=valor")
                .help("Si escribes alguna, se envían en lugar de las de la sesión."),
            Field::select(
                "responseType",
                "Leer como",
                &[("auto", "Automático"), ("json", "JSON"), ("text", "Texto"), ("binary", "Binario (base64)")],
            )
            .section("Respuesta"),
            Field::toggle("failOnStatus", "Fallar si responde 4xx o 5xx", true),
            Field::toggle("followRedirects", "Seguir redirecciones", true).section("Conexión"),
            Field::number("maxRedirects", "Máximo de redirecciones", 10).when("followRedirects", [true]),
            Field::toggle("ignoreSslErrors", "Ignorar errores SSL", false),
            Field::number("timeoutMs", "Tiempo máximo (ms)", 30_000),
        ],
        ..Default::default()
    }
}

/// Una fila de una lista, ya resuelta. Los valores conservan su tipo hasta enviarse.
#[derive(Deserialize)]
struct Row {
    key: String,
    value: Value,
    file: bool,
}

impl Row {
    fn pair(&self) -> (&str, String) {
        (&self.key, to_text(&self.value))
    }
}

/// Los valores iniciales están en la descripción (`spec`). Los campos con `default` son
/// los que solo llegan con ciertas opciones.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Config {
    method: String,
    url: String,
    query_params: Vec<Row>,
    headers: Vec<Row>,
    #[serde(default)]
    body_type: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    body_params: Vec<Row>,
    #[serde(default)]
    parts: Vec<Row>,
    #[serde(default)]
    content_type: String,
    auth_type: String,
    #[serde(default)]
    username: String,
    #[serde(default)]
    password: String,
    #[serde(default)]
    token: String,
    #[serde(default)]
    api_key_name: String,
    #[serde(default)]
    api_key_value: String,
    #[serde(default)]
    api_key_in: String,
    persist_cookies: bool,
    raw_cookies: String,
    response_type: String,
    fail_on_status: bool,
    follow_redirects: bool,
    #[serde(default)]
    max_redirects: usize,
    ignore_ssl_errors: bool,
    timeout_ms: u64,
}

/// Cookies de una petición: anota las que llegan, también en las redirecciones intermedias,
/// y usa las de la sesión si el nodo la mantiene.
struct Cookies {
    session: Option<Arc<Jar>>,
    received: Mutex<BTreeMap<String, String>>,
}

impl CookieStore for Cookies {
    fn set_cookies(&self, headers: &mut dyn Iterator<Item = &HeaderValue>, url: &Url) {
        let headers: Vec<&HeaderValue> = headers.collect();
        let mut received = self.received.lock().unwrap_or_else(|e| e.into_inner());
        for cookie in headers.iter().filter_map(|h| h.to_str().ok()) {
            let pair = cookie.split(';').next().unwrap_or_default();
            if let Some((name, value)) = pair.split_once('=') {
                received.insert(name.trim().to_string(), value.trim().to_string());
            }
        }
        if let Some(session) = &self.session {
            session.set_cookies(&mut headers.into_iter(), url);
        }
    }

    fn cookies(&self, url: &Url) -> Option<HeaderValue> {
        self.session.as_ref()?.cookies(url)
    }
}

/// ¿La página a la que se llama sale de una expresión que no es una variable de la persona?
fn chooses_site(url: &str) -> bool {
    let site = url.split_once("://").map_or(url, |(_, rest)| rest).split(['/', '?', '#']).next().unwrap_or_default();
    site.split("{{").skip(1).any(|expression| !expression.trim_start().starts_with("vars."))
}

#[async_trait]
impl NodePlugin for HttpPlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    fn import(&self, text: &str) -> Result<Value, String> {
        curl::import(text)
    }

    /// Leer no cambia nada, salvo que el destino lo elija otro: en la dirección pueden irse datos.
    fn acts(&self, config: &Value) -> bool {
        let reads = config["method"].as_str().is_none_or(|method| ["GET", "HEAD", "OPTIONS"].contains(&method));
        !reads || config["url"].as_str().is_some_and(chooses_site)
    }

    async fn execute(&self, Call { ctx, config, .. }: Call<'_>) -> Result<Output, Failure> {
        let config: Config = serde_json::from_value(config.clone())
            .map_err(|e| Failure::permanent(format!("La configuración del nodo HTTP no es válida: {e}")))?;
        let cookies = Arc::new(Cookies {
            session: config.persist_cookies.then(|| Arc::clone(&ctx.cookie_jar)),
            received: Mutex::default(),
        });
        let request = build(&config, Arc::clone(&cookies)).await.map_err(Failure::permanent)?;

        let started = Instant::now();
        let response = request.send().await.map_err(|e| explain(&e, &config, ctx))?;
        let (status, url, headers) = (response.status(), response.url().to_string(), headers_of(response.headers()));
        let body = read_body(response, &config.response_type).await?;
        let received = cookies.received.lock().unwrap_or_else(|e| e.into_inner()).clone();

        let value = json!({
            "statusCode": status.as_u16(),
            "url": url,
            "durationMs": started.elapsed().as_millis() as u64,
            "headers": headers,
            "cookies": received,
            "body": body,
        });
        let worth_repeating = status.is_server_error() || matches!(status, StatusCode::REQUEST_TIMEOUT | StatusCode::TOO_MANY_REQUESTS);
        let failed = status.is_client_error() || status.is_server_error();
        if failed && config.fail_on_status {
            return Err(Failure {
                message: format!("El servidor respondió {status}"),
                output: Some(value),
                permanent: !worth_repeating,
            });
        }
        Ok(Output { provisional: worth_repeating, ..value.into() })
    }
}

async fn build(config: &Config, cookies: Arc<Cookies>) -> Result<RequestBuilder, String> {
    let redirects = match config.max_redirects {
        max if config.follow_redirects && max > 0 => redirect::Policy::limited(max),
        _ => redirect::Policy::none(),
    };
    let client = Client::builder()
        .timeout(Duration::from_millis(config.timeout_ms))
        .danger_accept_invalid_certs(config.ignore_ssl_errors)
        .cookie_provider(cookies)
        .redirect(redirects)
        .build()
        .map_err(|e| format!("No se pudo preparar la conexión: {e}"))?;

    let url = Url::parse(config.url.trim()).map_err(|_| format!("«{}» no es una URL válida. Debe empezar por http:// o https://", config.url))?;
    let method = Method::from_bytes(config.method.as_bytes()).map_err(|_| format!("«{}» no es un método válido", config.method))?;
    let mut request = client.request(method, url);

    if !config.query_params.is_empty() {
        request = request.query(&config.query_params.iter().map(Row::pair).collect::<Vec<_>>());
    }
    for (name, value) in config.headers.iter().map(Row::pair) {
        request = request.header(name, value);
    }
    if !config.raw_cookies.trim().is_empty() {
        request = request.header(COOKIE, config.raw_cookies.trim());
    }
    request = match config.auth_type.as_str() {
        "basic" => request.basic_auth(&config.username, Some(&config.password)),
        "bearer" => request.bearer_auth(&config.token),
        "apiKey" if config.api_key_in == "query" => request.query(&[(&config.api_key_name, &config.api_key_value)]),
        "apiKey" => request.header(config.api_key_name.as_str(), config.api_key_value.as_str()),
        _ => request,
    };

    let mut content_type = None;
    request = match config.body_type.as_str() {
        "json" => {
            content_type = Some(JSON);
            request.body(config.body.clone())
        }
        "text" => {
            content_type = Some(config.content_type.trim()).filter(|t| !t.is_empty()).or(Some("text/plain"));
            request.body(config.body.clone())
        }
        "form" => {
            // `.form()` escribe la cabecera aunque el usuario ya haya puesto la suya.
            content_type = Some(FORM);
            let mut encoded = Url::parse("http://x").expect("URL fija");
            encoded.query_pairs_mut().extend_pairs(config.body_params.iter().map(Row::pair));
            request.body(encoded.query().unwrap_or_default().to_string())
        }
        "multipart" => request.multipart(multipart_form(&config.parts).await?),
        _ => request,
    };
    let written_by_user = config.headers.iter().any(|h| h.key.eq_ignore_ascii_case(CONTENT_TYPE.as_str()));
    if let (Some(content_type), false) = (content_type, written_by_user) {
        request = request.header(CONTENT_TYPE, content_type);
    }
    Ok(request)
}

async fn multipart_form(rows: &[Row]) -> Result<multipart::Form, String> {
    let mut form = multipart::Form::new();
    for row in rows {
        let (key, value) = row.pair();
        let part = if row.file {
            let content = tokio::fs::read(&value).await.map_err(|e| format!("No se pudo leer el archivo «{value}»: {e}"))?;
            let name = std::path::Path::new(&value).file_name().unwrap_or_default().to_string_lossy().into_owned();
            multipart::Part::bytes(content).file_name(name)
        } else {
            multipart::Part::text(value)
        };
        form = form.part(key.to_string(), part);
    }
    Ok(form)
}

/// Las repetidas se juntan con comas.
fn headers_of(headers: &HeaderMap) -> BTreeMap<String, String> {
    let mut all = BTreeMap::<String, String>::new();
    for (name, value) in headers {
        let value = String::from_utf8_lossy(value.as_bytes());
        all.entry(name.to_string())
            .and_modify(|before| {
                before.push_str(", ");
                before.push_str(&value);
            })
            .or_insert_with(|| value.into_owned());
    }
    all
}

async fn read_body(response: Response, kind: &str) -> Result<Value, Failure> {
    let is_json = response.headers().get(CONTENT_TYPE).and_then(|t| t.to_str().ok()).is_some_and(|t| t.contains("json"));
    let interrupted = |e: reqwest::Error| Failure::from(format!("La respuesta se cortó a medias: {}", cause(&e)));
    if kind == "binary" {
        return Ok(Value::String(base64_encode(&response.bytes().await.map_err(interrupted)?)));
    }
    let text = response.text().await.map_err(interrupted)?;
    match kind {
        "json" if text.trim().is_empty() => Ok(Value::Null),
        "json" => serde_json::from_str(&text).map_err(|e| Failure {
            output: Some(json!({ "body": text })),
            ..Failure::permanent(format!("La respuesta no es JSON: {e}"))
        }),
        "auto" if is_json => Ok(serde_json::from_str(&text).unwrap_or(Value::String(text))),
        _ => Ok(Value::String(text)),
    }
}

/// El motivo de fondo: el primer nivel solo dice que falló la petición.
fn cause(error: &dyn Error) -> String {
    let mut current = error;
    while let Some(source) = current.source() {
        current = source;
    }
    current.to_string()
}

fn explain(error: &reqwest::Error, config: &Config, ctx: &ExecutionContext) -> Failure {
    let host = error.url().and_then(Url::host_str).unwrap_or(&config.url).to_string();
    let cause = ctx.redact(&cause(error));
    if error.is_builder() {
        return Failure::permanent(format!("La petición no es válida: {cause}"));
    }
    if error.is_redirect() {
        return Failure::permanent(format!("Demasiadas redirecciones (máximo {})", config.max_redirects));
    }
    if error.is_timeout() {
        return format!("{host} no respondió en {} ms", config.timeout_ms).into();
    }
    format!("No se pudo conectar con {host}: {cause}").into()
}

fn base64_encode(data: &[u8]) -> String {
    const CHARS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut result = String::with_capacity(data.len() * 4 / 3 + 4);
    for chunk in data.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let triple = (b0 << 16) | (b1 << 8) | b2;
        result.push(CHARS[((triple >> 18) & 0x3F) as usize] as char);
        result.push(CHARS[((triple >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 { result.push(CHARS[((triple >> 6) & 0x3F) as usize] as char); } else { result.push('='); }
        if chunk.len() > 2 { result.push(CHARS[(triple & 0x3F) as usize] as char); } else { result.push('='); }
    }
    result
}
