use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Los valores por defecto están en la descripción del nodo (`plugin::spec`).
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct HttpNodeConfig {
    // ──── Basics ────
    pub url: String,
    pub method: HttpMethod,

    // ──── Headers ────
    #[serde(default)]
    pub headers: HashMap<String, String>,

    // ──── Body ────
    /// El body de la petición (soporta interpolación).
    pub body: Option<String>,
    /// Content-Type explícito. Se inyecta en los headers automáticamente si se omite allí.
    pub content_type: Option<String>,

    // ──── Authentication ────
    pub auth: Option<HttpAuth>,

    // ──── Behavior ────
    /// Timeout en milisegundos.
    pub timeout_ms: u64,

    /// Máximo de redirects a seguir. `0` = no seguir redirects.
    #[serde(default)]
    pub max_redirects: u32,

    /// Si es `true`, el motor sigue redirects automáticamente (default).
    /// Si es `false`, se devuelve la respuesta tal cual sin seguirlos.
    pub follow_redirects: bool,

    // ──── SSL / TLS ────
    /// Si es `true`, desactiva la verificación de certificados SSL.
    /// Útil para APIs internas con certs auto-firmados.
    #[serde(default)]
    pub ignore_ssl_errors: bool,

    // ──── Proxy ────
    pub proxy: Option<HttpProxy>,

    // ──── Query Parameters ────
    /// Pares clave-valor que se adjuntan como query string: `?key=value&...`
    #[serde(default)]
    pub query_params: HashMap<String, String>,

    // ──── Response ────
    /// Cómo parsear la respuesta. "auto" intenta JSON y cae a texto.
    pub response_type: ResponseType,

    // ──── Retry ────
    /// Número de reintentos en caso de fallo de red o 5xx.
    #[serde(default)]
    pub retry_count: u32,

    /// Delay entre reintentos en ms.
    #[serde(default)]
    pub retry_delay_ms: u64,

    // ──── Cookies ────
    /// Si es `true`, almacena cookies de la respuesta y las reenvía en el mismo workflow.
    #[serde(default)]
    pub persist_cookies: bool,

    /// Cookies manuales inyectadas como string (ej: "PHPSESSID=abc123; token=xyz").
    /// Soporta interpolación: "{{node1.data.cookies.PHPSESSID}}"
    pub raw_cookies: Option<String>,

    /// Pares clave-valor para body form-urlencoded.
    /// Se usa cuando content_type = "application/x-www-form-urlencoded".
    /// Se serializa automáticamente a "key1=val1&key2=val2".
    #[serde(default)]
    pub body_params: HashMap<String, String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "UPPERCASE")]
pub enum HttpMethod {
    Get,
    Post,
    Put,
    Patch,
    Delete,
    Head,
    Options,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum HttpAuth {
    #[serde(rename = "basic")]
    Basic { username: String, password: String },
    #[serde(rename = "bearer")]
    Bearer { token: String },
    #[serde(rename = "apiKey")]
    ApiKey { key: String, value: String, location: ApiKeyLocation },
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub enum ApiKeyLocation {
    Header,
    QueryParam,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct HttpProxy {
    pub url: String,
    pub username: Option<String>,
    pub password: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub enum ResponseType {
    Auto,
    Json,
    Text,
    Binary,
}
