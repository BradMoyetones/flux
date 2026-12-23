use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use async_trait::async_trait;
use base64::prelude::{Engine, BASE64_STANDARD};
use reqwest::header::{HeaderMap, HeaderValue, CONTENT_TYPE};
use reqwest::{StatusCode, Version};
use serde::Deserialize;
use serde_json::{json, Map, Value};

use super::{curl, graphql};
use super::send::{cause, send, Exchange, Tokens};
use crate::engine::interpolate::to_text;
use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Browse, Connector, Field, Import, NodeSpec, NETWORK};

/// Con lo que da los tokens de OAuth.
pub struct HttpPlugin(pub Arc<dyn Tokens>);

pub const FORM: &str = "application/x-www-form-urlencoded";
pub const JSON: &str = "application/json";
/// Los que solo leen: no llevan cuerpo, salvo que se pida.
pub const READS: [&str; 3] = ["GET", "HEAD", "OPTIONS"];
/// El valor inicial de `maxRedirects` y `timeoutMs`.
pub const MAX_REDIRECTS: i64 = 10;
pub const TIMEOUT_MS: i64 = 30_000;

pub fn spec() -> NodeSpec {
    let body = |field: Field, kind: &'static str| field.when("bodyType", [kind]).unless("method", READS).or("sendBody", [true]);
    let auth = |field: Field, kind: &'static str| field.when("authType", [kind]);
    let certificate = |field: Field, kind: &'static str| field.when("certificate", [kind]);
    let password = |label: &'static str| {
        Field::secret("certificatePassword", label)
            .example("{{vars.CLAVE_CERTIFICADO}}")
            .help("Solo se presenta al servidor de la dirección, no a otro al que lleve una redirección.")
    };

    NodeSpec {
        node_type: "http",
        label: "Petición HTTP",
        description: "Llama a una página o a una API y devuelve su respuesta.",
        icon: "Globe",
        color: "#3b82f6",
        category: NETWORK,
        summary: &["method", "url"],
        external: true,
        connector: Some(Connector { id: "oauth2", account: "oauthAccess" }),
        import: Some(Import {
            label: "Importar cURL",
            placeholder: "curl https://api.example.com -H 'Accept: application/json'",
            help: "Pega el comando que copia el navegador (Red › clic derecho › Copiar como cURL) o el de la documentación de una API.",
            export: "Copiar cURL",
        }),
        fields: vec![
            Field::select("method", "Método", &["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].map(|m| (m, m))).open(),
            Field::text("url", "URL").required().placeholder("https://… o pega un cURL"),
            Field::key_value("queryParams", "Parámetros de la URL").tab("Parámetros"),
            Field::select(
                "authType",
                "Tipo",
                &[
                    ("none", "Ninguna"),
                    ("bearer", "Token (Bearer)"),
                    ("basic", "Usuario y contraseña (Basic)"),
                    ("digest", "Usuario y contraseña (Digest)"),
                    ("apiKey", "Clave de API"),
                    ("oauth2", "OAuth 2.0"),
                ],
            )
            .tab("Autenticación"),
            Field::text("username", "Usuario").required().when("authType", ["basic", "digest"]),
            // Algunas API usan solo el usuario, sin contraseña.
            Field::secret("password", "Contraseña").when("authType", ["basic", "digest"]),
            auth(Field::secret("token", "Token").required(), "bearer").help("Se envía como «Authorization: Bearer …»."),
            auth(Field::text("apiKeyName", "Nombre").example("X-API-Key").required(), "apiKey"),
            auth(Field::secret("apiKeyValue", "Valor").required(), "apiKey"),
            Field::select("apiKeyIn", "Enviar en", &[("header", "Una cabecera"), ("query", "La URL")]).when("authType", ["apiKey"]),
            auth(Field::custom("oauthAccess", "Acceso", "oauth2-account", "").required(), "oauth2"),
            Field::key_value("headers", "Tus cabeceras").tab("Cabeceras"),
            Field::toggle("sendUserAgent", "Enviar User-Agent", true),
            Field::toggle("sendAcceptEncoding", "Enviar Accept-Encoding", true).help("Sin ella, el servidor responde sin comprimir."),
            Field::select(
                "bodyType",
                "Tipo de cuerpo",
                &[
                    ("none", "Ninguno"),
                    ("json", "JSON"),
                    ("graphql", "GraphQL"),
                    ("form", "Formulario"),
                    ("multipart", "Con archivos"),
                    ("text", "Texto"),
                    ("binary", "Un archivo"),
                ],
            )
            .tab("Cuerpo"),
            Field::toggle("sendBody", "Enviarlo", false)
                .when("method", READS)
                // Una consulta GraphQL que se lee va en la dirección.
                .unless("bodyType", ["none", "graphql"])
                .help("Con GET, HEAD u OPTIONS no se envía cuerpo, pero algunas API lo piden."),
            body(Field::json("body", "JSON").example(r#"{"clave": "valor"}"#), "json"),
            Field::multiline("graphqlQuery", "Consulta")
                .lang("graphql")
                .example("{ pedidos { id total } }")
                .required()
                .when("bodyType", ["graphql"]),
            Field::text("graphqlOperation", "Operación")
                .when("bodyType", ["graphql"])
                .help("El nombre de la que se ejecuta, si la consulta trae varias. Vacío, la primera."),
            Field::json("graphqlVariables", "Variables").example(r#"{"id": "{{vars.ID}}"}"#).when("bodyType", ["graphql"]),
            body(Field::key_value("bodyParams", "Campos"), "form"),
            body(Field::key_value_or_file("parts", "Campos y archivos"), "multipart"),
            body(Field::text("contentType", "Content-Type").placeholder("text/plain"), "text").suggestions(&[
                "text/plain",
                "application/xml",
                "text/html",
                "application/graphql",
                "text/csv",
            ]),
            body(Field::multiline("body", "Contenido"), "text"),
            body(Field::text("bodyFile", "Archivo").placeholder("Ruta del archivo").browse(Browse::File).required(), "binary"),
            body(Field::text("contentType", "Content-Type").placeholder("Según el archivo"), "binary"),
            Field::toggle("persistCookies", "Mantener la sesión", true)
                .tab("Cookies")
                .help("Los nodos HTTP de una misma ejecución comparten las cookies, como un navegador."),
            Field::key_value("cookies", "Cookies a mano").help("Si escribes alguna, se envían en lugar de las de la sesión."),
            Field::select(
                "responseType",
                "Leer como",
                &[("auto", "Automático"), ("json", "JSON"), ("text", "Texto"), ("binary", "Binario (base64)")],
            )
            .tab("Ajustes")
            .section("Respuesta")
            .help("En automático, lo que es JSON llega como datos, y un archivo (una imagen, un PDF…) en base64."),
            Field::toggle("failOnStatus", "Fallar si responde 4xx o 5xx", true),
            Field::toggle("failOnGraphqlErrors", "Fallar si trae errores de GraphQL", true)
                .when("bodyType", ["graphql"])
                .help("Un servidor GraphQL puede responder 200 aunque la consulta falle."),
            Field::number("timeoutMs", "Tiempo máximo (ms)", TIMEOUT_MS).help("Con 0 espera lo que haga falta."),
            Field::toggle("followRedirects", "Seguirlas", true).section("Redirecciones"),
            Field::number("maxRedirects", "Máximo", MAX_REDIRECTS).when("followRedirects", [true]),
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
            Field::toggle("ignoreSslErrors", "Ignorar errores SSL", false).help("Solo para servidores tuyos: no comprueba con quién hablas."),
            Field::select(
                "certificate",
                "Identificarse con uno",
                &[("none", "No"), ("pem", "PEM"), ("p12", ".p12 o .pfx")],
            )
            .section("Certificado de cliente"),
            certificate(Field::text("certificateFile", "Certificado").placeholder("Ruta del .pem o .crt").browse(Browse::File).required(), "pem"),
            certificate(Field::text("certificateKey", "Clave privada").placeholder("Si no está en el mismo archivo").browse(Browse::File), "pem"),
            certificate(password("Contraseña de la clave (si tiene)"), "pem"),
            certificate(Field::text("certificateFile", "Archivo").placeholder("Ruta del .p12 o .pfx").browse(Browse::File).required(), "p12"),
            certificate(password("Contraseña"), "p12"),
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
    pub send_user_agent: bool,
    pub send_accept_encoding: bool,
    pub body_type: String,
    #[serde(default)]
    pub send_body: bool,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub graphql_query: String,
    #[serde(default)]
    pub graphql_operation: String,
    #[serde(default)]
    pub graphql_variables: String,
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
    #[serde(default)]
    pub oauth_access: String,
    pub persist_cookies: bool,
    pub cookies: Vec<Row>,
    pub response_type: String,
    pub fail_on_status: bool,
    #[serde(default)]
    pub fail_on_graphql_errors: bool,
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
    pub certificate: String,
    #[serde(default)]
    pub certificate_file: String,
    #[serde(default)]
    pub certificate_key: String,
    #[serde(default)]
    pub certificate_password: String,
    pub timeout_ms: u64,
}

impl Config {
    pub fn has_body(&self) -> bool {
        self.body_type != "none" && (self.send_body || !READS.contains(&self.method.trim()))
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

    fn export(&self, config: &Map<String, Value>) -> Result<String, String> {
        Ok(curl::export(config))
    }

    /// Leer no cambia nada, salvo que el destino lo elija otro: en la dirección pueden irse datos.
    fn acts(&self, config: &Value) -> bool {
        let reads = config["method"].as_str().is_none_or(|method| READS.contains(&method));
        !reads || config["url"].as_str().is_some_and(chooses_site)
    }

    async fn execute(&self, Call { ctx, config, .. }: Call<'_>) -> Result<Output, Failure> {
        let config: Config = serde_json::from_value(config.clone())
            .map_err(|e| Failure::permanent(format!("La configuración del nodo HTTP no es válida: {e}")))?;
        let started = Instant::now();
        let Exchange { response, request, redirects, received, dns, connect, wait } = send(&config, ctx, self.0.as_ref()).await?;
        let (status, version, url) = (response.status(), response.version(), response.url().to_string());
        let headers = response.headers().clone();
        let reading = Instant::now();
        let bytes = response.bytes().await.map_err(|e| format!("La respuesta se cortó a medias: {}", cause(&e)))?;
        let (download, size) = (reading.elapsed(), bytes.len());
        let (body, is_file) = read_body(bytes.into(), headers.get(CONTENT_TYPE), &config.response_type).await?;

        let ms = |time: Duration| time.as_millis() as u64;
        let value = json!({
            "statusCode": status.as_u16(),
            "statusText": status.canonical_reason().unwrap_or_default(),
            "url": url,
            "httpVersion": version_name(version),
            "durationMs": ms(started.elapsed()),
            "timings": { "dnsMs": ms(dns), "connectMs": ms(connect), "waitMs": ms(wait), "downloadMs": ms(download) },
            "sizeBytes": size,
            "headers": headers_of(&headers),
            "cookies": received.iter().map(|c| (c.name.clone(), json!(c.value))).collect::<Map<_, _>>(),
            // Las mismas, con el sitio que envió cada una.
            "cookieList": received,
            "redirects": redirects,
            "request": request,
            "body": body,
            "bodyEncoding": if is_file { "base64" } else { "text" },
        });
        let worth_repeating = status.is_server_error() || matches!(status, StatusCode::REQUEST_TIMEOUT | StatusCode::TOO_MANY_REQUESTS);
        let failed = status.is_client_error() || status.is_server_error();
        let problem = (config.body_type == "graphql").then_some(&value["body"]).and_then(graphql::errors);
        if failed && config.fail_on_status {
            let answer = format!("El servidor respondió {} {}", status.as_u16(), reason(status)).trim_end().to_string();
            return Err(Failure {
                message: [Some(answer), problem].into_iter().flatten().collect::<Vec<_>>().join(". "),
                output: Some(value),
                permanent: !worth_repeating,
            });
        }
        if let Some(problem) = problem.filter(|_| config.fail_on_graphql_errors) {
            return Err(Failure { output: Some(value), ..Failure::permanent(problem) });
        }
        Ok(Output { provisional: worth_repeating, ..value.into() })
    }
}

/// Lo que acompaña al código en el error. El 419 no es estándar: es de Laravel, y no trae nombre.
fn reason(status: StatusCode) -> &'static str {
    match status.as_u16() {
        419 => "Page Expired: falta el token CSRF del formulario o ya caducó",
        _ => status.canonical_reason().unwrap_or_default(),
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

/// El cuerpo, y si es un archivo en base64.
async fn read_body(bytes: Vec<u8>, content_type: Option<&HeaderValue>, kind: &str) -> Result<(Value, bool), Failure> {
    let declared = content_type.and_then(|t| t.to_str().ok()).unwrap_or_default().to_ascii_lowercase();
    let is_file = ["image/", "audio/", "video/", "font/", "application/"].iter().any(|of| declared.starts_with(of));
    if kind == "binary" || kind == "auto" && is_file && !declared.contains("charset") && std::str::from_utf8(&bytes).is_err() {
        return Ok((Value::String(BASE64_STANDARD.encode(bytes)), true));
    }
    // Con sus cabeceras, para que se lea con el juego de caracteres que declara.
    let mut response = hyper::Response::new(bytes);
    response.headers_mut().extend(content_type.map(|t| (CONTENT_TYPE, t.clone())));
    let text = reqwest::Response::from(response).text().await.map_err(|e| cause(&e))?;
    let body = match kind {
        "json" if text.trim().is_empty() => Value::Null,
        "json" => serde_json::from_str(&text).map_err(|e| Failure {
            output: Some(json!({ "body": text })),
            ..Failure::permanent(format!("La respuesta no es JSON: {e}"))
        })?,
        "auto" if declared.contains("json") => serde_json::from_str(&text).unwrap_or(Value::String(text)),
        _ => Value::String(text),
    };
    Ok((body, false))
}
