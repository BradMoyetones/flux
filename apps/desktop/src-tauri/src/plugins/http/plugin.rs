use std::time::Duration;
use std::collections::HashMap;
use async_trait::async_trait;
use serde_json::{json, Value};
use crate::engine::context::ExecutionContext;
use crate::engine::registry::NodePlugin;
use crate::engine::spec::{Field, NodeSpec, NETWORK};
use super::config::{HttpNodeConfig, HttpMethod, HttpAuth, ApiKeyLocation, ResponseType};

pub struct HttpPlugin;

const FORM: &str = "application/x-www-form-urlencoded";
const JSON: &str = "application/json";
const WITH_BODY: [&str; 3] = ["POST", "PUT", "PATCH"];

pub fn spec() -> NodeSpec {
    NodeSpec {
        node_type: "http",
        label: "HTTP Request",
        description: "Llama a una página o a una API y devuelve su respuesta.",
        icon: "Globe",
        color: "#3b82f6",
        category: NETWORK,
        summary: &["method", "url"],
        fields: vec![
            Field::select("method", "Método", &["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].map(|m| (m, m))),
            Field::text("url", "URL").required().placeholder("https://api.example.com/endpoint"),
            Field::select(
                "contentType",
                "Content-Type",
                &[JSON, FORM, "text/plain", "text/xml", "multipart/form-data", "application/octet-stream"].map(|t| (t, t)),
            ),
            Field::key_value("bodyParams", "Cuerpo (formulario)").when("method", WITH_BODY).when("contentType", [FORM]),
            Field::json("body", "Cuerpo").placeholder(r#"{"clave": "valor"}"#).when("method", WITH_BODY).when("contentType", [JSON]),
            Field::multiline("body", "Cuerpo").when("method", WITH_BODY).unless("contentType", [JSON, FORM]),
            Field::key_value("headers", "Cabeceras").section("Cabeceras y parámetros"),
            Field::key_value("queryParams", "Parámetros de la URL"),
            Field::text("rawCookies", "Cookies")
                .section("Cookies")
                .placeholder("PHPSESSID={{login.data.cookies.PHPSESSID}}")
                .help("Envía cookies de un nodo anterior con {{nodo.data.cookies.nombre}}."),
            Field::toggle("persistCookies", "Guardar y reenviar las cookies", false),
            Field::select(
                "responseType",
                "Leer la respuesta como",
                &[("auto", "Automático"), ("json", "JSON"), ("text", "Texto"), ("binary", "Binario (base64)")],
            )
            .section("Respuesta"),
            Field::toggle("followRedirects", "Seguir redirecciones", true).section("Comportamiento"),
            Field::number("maxRedirects", "Máximo de redirecciones", 10).when("followRedirects", [true]),
            Field::toggle("ignoreSslErrors", "Ignorar errores SSL", false),
            Field::number("timeoutMs", "Tiempo máximo (ms)", 30_000),
            Field::number("retryCount", "Reintentos", 0),
            Field::number("retryDelayMs", "Espera entre reintentos (ms)", 1_000).unless("retryCount", [0]),
        ],
    }
}

#[async_trait]
impl NodePlugin for HttpPlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    async fn execute(&self, ctx: &ExecutionContext, config: &Value) -> Result<Value, String> {
        let cfg: HttpNodeConfig = serde_json::from_value(config.clone())
            .map_err(|e| format!("Config inválida para HttpPlugin: {e}"))?;

        // ── Build client ──
        let mut client_builder = reqwest::Client::builder()
            .timeout(Duration::from_millis(cfg.timeout_ms))
            .danger_accept_invalid_certs(cfg.ignore_ssl_errors)
            .cookie_store(cfg.persist_cookies);
            
        if cfg.persist_cookies {
            client_builder = client_builder.cookie_provider(ctx.cookie_jar.clone());
        }

        // Redirects
        if !cfg.follow_redirects || cfg.max_redirects == 0 {
            client_builder = client_builder.redirect(reqwest::redirect::Policy::none());
        } else {
            client_builder = client_builder.redirect(
                reqwest::redirect::Policy::limited(cfg.max_redirects as usize)
            );
        }

        // Proxy
        if let Some(proxy_cfg) = &cfg.proxy {
            let mut proxy = reqwest::Proxy::all(&proxy_cfg.url)
                .map_err(|e| format!("Proxy inválido: {e}"))?;
            if let (Some(user), Some(pass)) = (&proxy_cfg.username, &proxy_cfg.password) {
                proxy = proxy.basic_auth(user, pass);
            }
            client_builder = client_builder.proxy(proxy);
        }

        let client = client_builder.build().map_err(|e| format!("Error creando el cliente HTTP: {e}"))?;

        // ── Build request ──
        let method = match cfg.method {
            HttpMethod::Get     => reqwest::Method::GET,
            HttpMethod::Post    => reqwest::Method::POST,
            HttpMethod::Put     => reqwest::Method::PUT,
            HttpMethod::Patch   => reqwest::Method::PATCH,
            HttpMethod::Delete  => reqwest::Method::DELETE,
            HttpMethod::Head    => reqwest::Method::HEAD,
            HttpMethod::Options => reqwest::Method::OPTIONS,
        };

        let mut request = client.request(method, &cfg.url);

        // Query params
        if !cfg.query_params.is_empty() {
            request = request.query(&cfg.query_params.iter().collect::<Vec<_>>());
        }

        // Headers
        for (key, value) in &cfg.headers {
            request = request.header(key.as_str(), value.as_str());
        }

        // Content-Type
        if let Some(ct) = &cfg.content_type {
            request = request.header("Content-Type", ct.as_str());
        }

        // Raw Cookies → se inyectan como header "Cookie"
        if let Some(raw_cookies) = &cfg.raw_cookies {
            if !raw_cookies.is_empty() {
                request = request.header("Cookie", raw_cookies.as_str());
            }
        }

        // Authentication
        if let Some(auth) = &cfg.auth {
            match auth {
                HttpAuth::Basic { username, password } => {
                    request = request.basic_auth(username, Some(password));
                }
                HttpAuth::Bearer { token } => {
                    request = request.bearer_auth(token);
                }
                HttpAuth::ApiKey { key, value, location } => {
                    match location {
                        ApiKeyLocation::Header => {
                            request = request.header(key.as_str(), value.as_str());
                        }
                        ApiKeyLocation::QueryParam => {
                            request = request.query(&[(key, value)]);
                        }
                    }
                }
            }
        }

        // Body — bodyParams tiene prioridad si el content-type es form-urlencoded
        let is_form = cfg.content_type.as_deref() == Some(FORM);
        if is_form && !cfg.body_params.is_empty() {
            // Construir el body desde los pares clave-valor
            let form_body: String = cfg.body_params
                .iter()
                .map(|(k, v)| format!("{}={}", urlencoded(k), urlencoded(v)))
                .collect::<Vec<_>>()
                .join("&");
            request = request.body(form_body);
        } else if let Some(body) = &cfg.body {
            request = request.body(body.clone());
        }

        // ── Execute with retry ──
        let mut last_error = String::new();
        let max_attempts = cfg.retry_count.saturating_add(1);

        for attempt in 0..max_attempts {
            if attempt > 0 {
                tokio::time::sleep(Duration::from_millis(cfg.retry_delay_ms)).await;
            }

            match request.try_clone() {
                Some(req) => {
                    match req.send().await {
                        Ok(response) => {
                            let status = response.status().as_u16();

                            // Recoger TODOS los headers, incluyendo duplicados de set-cookie
                            let mut response_headers: HashMap<String, String> = HashMap::new();
                            let mut set_cookie_values: Vec<String> = Vec::new();

                            for (name, value) in response.headers().iter() {
                                let name_str = name.to_string();
                                let value_str = value.to_str().unwrap_or("").to_string();
                                
                                if name_str == "set-cookie" {
                                    set_cookie_values.push(value_str.clone());
                                }
                                // Para headers duplicados, concatenar con ", "
                                response_headers.entry(name_str)
                                    .and_modify(|existing| {
                                        existing.push_str(", ");
                                        existing.push_str(&value_str);
                                    })
                                    .or_insert(value_str);
                            }

                            // Parsear cookies desde set-cookie headers
                            let cookies = parse_set_cookies(&set_cookie_values);

                            // Parse body based on response_type
                            let body_value = match cfg.response_type {
                                ResponseType::Json => {
                                    response.json::<Value>().await.unwrap_or(Value::Null)
                                }
                                ResponseType::Text => {
                                    Value::String(response.text().await.unwrap_or_default())
                                }
                                ResponseType::Binary => {
                                    let bytes = response.bytes().await.unwrap_or_default();
                                    Value::String(base64_encode(&bytes))
                                }
                                ResponseType::Auto => {
                                    let content_type = response_headers
                                        .get("content-type")
                                        .cloned()
                                        .unwrap_or_default();
                                    let text = response.text().await.unwrap_or_default();

                                    if content_type.contains("json") {
                                        serde_json::from_str::<Value>(&text).unwrap_or(Value::String(text))
                                    } else {
                                        Value::String(text)
                                    }
                                }
                            };

                            // Si el status es >= 500 y hay reintentos, retry
                            if status >= 500 && attempt < cfg.retry_count {
                                last_error = format!("HTTP {status}");
                                continue;
                            }

                            return Ok(json!({
                                "statusCode": status,
                                "headers": response_headers,
                                "cookies": cookies,
                                "body": body_value,
                            }));
                        }
                        Err(e) => {
                            last_error = e.to_string();
                            if attempt >= cfg.retry_count {
                                return Err(format!("HTTP request falló después de {} intentos: {}", max_attempts, last_error));
                            }
                        }
                    }
                }
                None => {
                    return Err("No se pudo clonar la request para reintentar (¿el body es un stream?)".into());
                }
            }
        }

        Err(format!("HTTP request agotó todos los reintentos: {last_error}"))
    }
}

/// Parsea los headers `set-cookie` para extraer un mapa de nombre → valor.
/// Entrada: ["PHPSESSID=abc123; path=/; HttpOnly", "token=xyz456; Secure"]
/// Salida:  {"PHPSESSID": "abc123", "token": "xyz456"}
fn parse_set_cookies(set_cookie_headers: &[String]) -> HashMap<String, String> {
    let mut cookies = HashMap::new();
    for header_value in set_cookie_headers {
        // Tomar solo la primera parte antes del primer ";"
        if let Some(cookie_pair) = header_value.split(';').next() {
            let cookie_pair = cookie_pair.trim();
            if let Some((name, value)) = cookie_pair.split_once('=') {
                cookies.insert(name.trim().to_string(), value.trim().to_string());
            }
        }
    }
    cookies
}

/// URL-encode básico para construir bodies form-urlencoded.
fn urlencoded(s: &str) -> String {
    let mut result = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            'A'..='Z' | 'a'..='z' | '0'..='9' | '-' | '_' | '.' | '~' => result.push(c),
            ' ' => result.push('+'),
            _ => {
                for byte in c.to_string().as_bytes() {
                    result.push('%');
                    result.push_str(&format!("{:02X}", byte));
                }
            }
        }
    }
    result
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
