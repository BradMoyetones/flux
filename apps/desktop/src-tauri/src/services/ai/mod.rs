//! El asistente de IA visto desde Rust: guarda las keys y hace las llamadas al proveedor. La
//! conversación y las herramientas viven en la interfaz, junto al flujo que se edita.

pub mod ask;
pub mod claude_code;
pub mod no_answer;
pub mod provider;
pub mod proxy;

use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;

use crate::errors::AppError;
use crate::storage::secrets::Secrets;
use provider::Provider;
use proxy::{BodyEvent, Head, Proxy};

/// Cuánto piensa el modelo. Los mismos nombres que usan Claude Code y las API: Rust solo
/// comprueba que sea uno de ellos (llega a la línea de órdenes de `claude`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Effort {
    Low,
    Medium,
    High,
    Xhigh,
    Max,
}

impl Effort {
    pub fn as_arg(self) -> &'static str {
        match self {
            Effort::Low => "low",
            Effort::Medium => "medium",
            Effort::High => "high",
            Effort::Xhigh => "xhigh",
            Effort::Max => "max",
        }
    }
}

/// Los que piden key. Los modelos locales no la necesitan.
const WITH_KEY: [Provider; 3] = [Provider::Anthropic, Provider::Openrouter, Provider::Gemini];

/// Cabeceras que la interfaz no puede poner: la key la pone Rust.
const RESERVED_HEADERS: [&str; 4] = ["authorization", "x-api-key", "host", "content-length"];

/// Una llamada que pide la interfaz. `id` sirve para cancelarla.
#[derive(Debug, Deserialize)]
pub struct FetchRequest {
    pub id: String,
    pub provider: Provider,
    pub url: String,
    pub method: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
}

pub struct Ai {
    /// Separadas de las variables del usuario: no se pueden usar en los nodos.
    keys: Arc<Secrets>,
    proxy: Proxy,
}

impl Ai {
    pub fn new(keys: Secrets) -> Self {
        Self { keys: Arc::new(keys), proxy: Proxy::default() }
    }

    /// Los proveedores que ya tienen key. La key nunca sale de Rust.
    pub fn providers_with_key(&self) -> Result<Vec<Provider>, AppError> {
        let mut providers = Vec::new();
        for provider in WITH_KEY {
            if self.keys.get(provider.id())?.is_some() {
                providers.push(provider);
            }
        }
        Ok(providers)
    }

    pub fn save_key(&self, provider: Provider, key: &str) -> Result<Vec<Provider>, AppError> {
        let key = key.trim();
        if key.is_empty() {
            return Err(AppError::InvalidConfig("La clave está vacía".into()));
        }
        self.keys.update(|keys| {
            keys.insert(provider.id().into(), key.into());
            Ok(())
        })?;
        self.providers_with_key()
    }

    pub fn delete_key(&self, provider: Provider) -> Result<Vec<Provider>, AppError> {
        self.keys.update(|keys| {
            keys.remove(provider.id());
            Ok(())
        })?;
        self.providers_with_key()
    }

    pub fn forget_keys(&self) -> Result<(), AppError> {
        self.keys.wipe()
    }

    pub async fn fetch(&self, request: FetchRequest, local_url: &str, body: Channel<BodyEvent>) -> Result<Head, AppError> {
        let provider = request.provider;
        let url = provider.check_url(&request.url, local_url)?;
        let method = reqwest::Method::from_bytes(request.method.as_bytes())
            .map_err(|_| AppError::InvalidConfig(format!("Método no válido: {}", request.method)))?;

        let mut builder = self.proxy.request(method, url);
        for (name, value) in &request.headers {
            if !RESERVED_HEADERS.contains(&name.to_lowercase().as_str()) {
                builder = builder.header(name, value);
            }
        }
        builder = self.authorize(builder, provider).await?;
        if let Some(content) = request.body {
            builder = builder.body(content);
        }
        self.proxy.send(request.id, builder, body).await
    }

    pub fn abort(&self, id: &str) {
        self.proxy.abort(id);
    }

    /// La petición con la key puesta, si el proveedor la pide.
    async fn authorize(&self, request: reqwest::RequestBuilder, provider: Provider) -> Result<reqwest::RequestBuilder, AppError> {
        Ok(match self.key(provider).await? {
            Some(key) => {
                let (name, value) = provider.auth_header(&key);
                request.header(name, value)
            }
            None => request,
        })
    }

    async fn key(&self, provider: Provider) -> Result<Option<String>, AppError> {
        if !WITH_KEY.contains(&provider) {
            return Ok(None);
        }
        let keys = Arc::clone(&self.keys);
        // El llavero puede quedarse esperando a que el usuario dé permiso.
        let key = tauri::async_runtime::spawn_blocking(move || keys.get(provider.id())).await??;
        key.map(Some)
            .ok_or_else(|| AppError::InvalidConfig(format!("Falta la clave de {}. Añádela en Ajustes › IA", provider.name())))
    }
}
