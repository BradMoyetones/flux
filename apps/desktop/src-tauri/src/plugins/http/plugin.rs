use std::collections::BTreeMap;
use std::time::{Duration, Instant};

use async_trait::async_trait;
use base64::prelude::{Engine, BASE64_STANDARD};
use reqwest::header::{HeaderMap, HeaderValue, CONTENT_TYPE};
use reqwest::{StatusCode, Version};
use serde::Deserialize;
use serde_json::{json, Value};

use super::curl;
use super::send::{cause, send, Exchange};
use crate::engine::interpolate::to_text;
use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Browse, Field, Import, NodeSpec, NETWORK};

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
                    ("binary", "Un archivo"),
                ],
            )
            .section("Cuerpo")
            .when("method", WITH_BODY),
            body(Field::json("body", "Contenido").example(r#"{"clave": "valor"}"#), "json"),
            body(Field::key_value("bodyParams", "Campos"), "form"),
            body(Field::key_value_or_file("parts", "Campos"), "multipart"),
            body(Field::multiline("body", "Contenido"), "text"),
            body(Field::text("contentType", "Content-Type").example("text/plain"), "text"),
            body(Field::text("bodyFile", "Archivo").browse(Browse::File).required(), "binary"),
            body(Field::text("contentType", "Content-Type").placeholder("Según el archivo"), "binary"),
            Field::select(
                "authType",
                "Tipo",
                &[
                    ("none", "Ninguna"),
                    ("basic", "Usuario y contraseña (Basic)"),
                    ("digest", "Usuario y contraseña (Digest)"),
                    ("bearer", "Token (Bearer)"),
                    ("apiKey", "Clave de API"),
                ],
            )
            .section("Autenticación"),
            Field::text("username", "Usuario").required().when("authType", ["basic", "digest"]),
            // Algunas API usan solo el usuario, sin contraseña.
            Field::secret("password", "Contraseña").when("authType", ["basic", "digest"]),
            auth(Field::secret("token", "Token").required(), "bearer"),
            auth(Field::text("apiKeyName", "Nombre").example("X-API-Key").required(), "apiKey"),
            auth(Field::secret("apiKeyValue", "Valor").required(), "apiKey"),
            Field::select("apiKeyIn", "Enviar en", &[("header", "Una cabecera"), ("query", "La URL")]).when("authType", ["apiKey"]),
            Field::toggle("persistCookies", "Mantener la sesión", true)
                .section("Cookies")
                .help("Los nodos HTTP de una misma ejecución comparten las cookies, como un navegador."),
            Field::text("rawCookies", "Cookies a mano")
                .example("nombre=valor; otra=valor")
                .help("Si escribes alguna, se envían en lugar de las de la sesión."),
            Field::select(
                "responseType",
                "Leer como",
                &[("auto", "Automático"), ("json", "JSON"), ("text", "Texto"), ("binary", "Binario (base64)")],
            )
            .section("Respuesta")
            .help("En automático, lo que es JSON llega como datos, y un archivo (una imagen, un PDF…) en base64."),
            Field::toggle("failOnStatus", "Fallar si responde 4xx o 5xx", true),
            Field::toggle("followRedirects", "Seguir redirecciones", true).section("Redirecciones"),
            Field::number("maxRedirects", "Máximo de redirecciones", 10).when("followRedirects", [true]),
            Field::toggle("keepMethod", "Repetir el método y el cuerpo", false)
                .when("followRedirects", [true])
                .help("Lo normal es que, tras un POST, la página siguiente se pida con GET."),
            Field::toggle("keepAuth", "Enviar la autenticación a otros sitios", false)
                .when("followRedirects", [true])
                .help("Si la redirección lleva a otro servidor, este también recibirá tus claves."),
            Field::select("httpVersion", "Versión de HTTP", &[("auto", "Automática"), ("http1", "HTTP/1.1"), ("http2", "HTTP/2")]).section("Conexión"),
            Field::select("proxy", "Proxy", &[("system", "El del sistema"), ("none", "Ninguno"), ("manual", "Otro")]),
            Field::text("proxyUrl", "Dirección del proxy").example("http://proxy.empresa.com:8080").required().when("proxy", ["manual"]),
            Field::text("proxyUsername", "Usuario del proxy").when("proxy", ["manual"]),
            Field::secret("proxyPassword", "Contraseña del proxy").when("proxy", ["manual"]),
            Field::toggle("encodeParams", "Codificar los parámetros de la URL", true)
                .help("Desactívalo si los valores ya vienen codificados (por ejemplo, con %20)."),
            Field::toggle("ignoreSslErrors", "Ignorar errores SSL", false),
            Field::number("timeoutMs", "Tiempo máximo (ms)", 30_000).help("Con 0 espera lo que haga falta."),
        ],
        ..Default::default()
    }
}

/// Una fila de una lista, ya resuelta. Los valores conservan su tipo hasta enviarse.
#[derive(Deserialize)]
pub struct Row {
    pub key: String,
    value: Value,
    pub file: bool,
}

impl Row {
    pub fn pair(&self) -> (&str, String) {
        (&self.key, to_text(&self.value))
    }
}

/// Los valores iniciales están en la descripción (`spec`). Los campos con `default` son
/// los que solo llegan con ciertas opciones.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub method: String,
    pub url: String,
    pub query_params: Vec<Row>,
    pub headers: Vec<Row>,
    #[serde(default)]
    pub body_type: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub body_params: Vec<Row>,
    #[serde(default)]
    pub parts: Vec<Row>,
    #[serde(default)]
    pub body_file: String,
    #[serde(default)]
    pub content_type: String,
    pub auth_type: String,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub token: String,
    #[serde(default)]
    pub api_key_name: String,
    #[serde(default)]
    pub api_key_value: String,
    #[serde(default)]
    pub api_key_in: String,
    pub persist_cookies: bool,
    pub raw_cookies: String,
    pub response_type: String,
    pub fail_on_status: bool,
    pub follow_redirects: bool,
    #[serde(default)]
    pub max_redirects: usize,
    #[serde(default)]
    pub keep_method: bool,
    #[serde(default)]
    pub keep_auth: bool,
    pub http_version: String,
    pub proxy: String,
    #[serde(default)]
    pub proxy_url: String,
    #[serde(default)]
    pub proxy_username: String,
    #[serde(default)]
    pub proxy_password: String,
    pub encode_params: bool,
    pub ignore_ssl_errors: bool,
    pub timeout_ms: u64,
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
        let started = Instant::now();
        let Exchange { response, request, redirects, cookies, dns, connect, wait } = send(&config, ctx).await?;
        let (status, version, url) = (response.status(), response.version(), response.url().to_string());
        let headers = response.headers().clone();
        let reading = Instant::now();
        let bytes = response.bytes().await.map_err(|e| format!("La respuesta se cortó a medias: {}", cause(&e)))?;
        let (download, size) = (reading.elapsed(), bytes.len());
        let body = read_body(bytes.into(), headers.get(CONTENT_TYPE), &config.response_type).await?;

        let ms = |time: Duration| time.as_millis() as u64;
        let value = json!({
            "statusCode": status.as_u16(),
            "url": url,
            "httpVersion": version_name(version),
            "durationMs": ms(started.elapsed()),
            "timings": { "dnsMs": ms(dns), "connectMs": ms(connect), "waitMs": ms(wait), "downloadMs": ms(download) },
            "sizeBytes": size,
            "headers": headers_of(&headers),
            "cookies": cookies,
            "redirects": redirects,
            "request": request,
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

/// Las repetidas se juntan con comas.
pub fn headers_of(headers: &HeaderMap) -> BTreeMap<String, String> {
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

fn version_name(version: Version) -> &'static str {
    match version {
        Version::HTTP_2 => "HTTP/2",
        Version::HTTP_10 => "HTTP/1.0",
        _ => "HTTP/1.1",
    }
}

async fn read_body(bytes: Vec<u8>, content_type: Option<&HeaderValue>, kind: &str) -> Result<Value, Failure> {
    let declared = content_type.and_then(|t| t.to_str().ok()).unwrap_or_default().to_ascii_lowercase();
    let is_file = ["image/", "audio/", "video/", "font/", "application/"].iter().any(|of| declared.starts_with(of));
    if kind == "binary" || kind == "auto" && is_file && !declared.contains("charset") && std::str::from_utf8(&bytes).is_err() {
        return Ok(Value::String(BASE64_STANDARD.encode(bytes)));
    }
    // Con sus cabeceras, para que se lea con el juego de caracteres que declara.
    let mut response = hyper::Response::new(bytes);
    response.headers_mut().extend(content_type.map(|t| (CONTENT_TYPE, t.clone())));
    let text = reqwest::Response::from(response).text().await.map_err(|e| cause(&e))?;
    match kind {
        "json" if text.trim().is_empty() => Ok(Value::Null),
        "json" => serde_json::from_str(&text).map_err(|e| Failure {
            output: Some(json!({ "body": text })),
            ..Failure::permanent(format!("La respuesta no es JSON: {e}"))
        }),
        "auto" if declared.contains("json") => Ok(serde_json::from_str(&text).unwrap_or(Value::String(text))),
        _ => Ok(Value::String(text)),
    }
}
