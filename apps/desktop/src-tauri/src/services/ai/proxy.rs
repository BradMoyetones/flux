//! Las llamadas a los proveedores de IA salen de aquí: la interfaz no puede salir a internet
//! (CSP) ni ve las keys. Devuelve la cabecera de la respuesta y manda el cuerpo a trozos por
//! un `Channel`, para que el texto aparezca mientras se escribe.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use tauri::ipc::Channel;
use tokio::sync::oneshot;
use tokio::task::AbortHandle;

use crate::errors::AppError;

/// Estado y cabeceras de la respuesta.
#[derive(Debug, Serialize)]
pub struct Head {
    pub status: u16,
    pub headers: Vec<(String, String)>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum BodyEvent {
    Chunk { text: String },
    End,
    Error { message: String },
}

pub struct Proxy {
    client: reqwest::Client,
    /// Las llamadas en curso, por el id que les dio la interfaz.
    inflight: Arc<Mutex<HashMap<String, AbortHandle>>>,
}

impl Default for Proxy {
    fn default() -> Self {
        let client = reqwest::Client::builder()
            // Sin límite total: una respuesta larga puede tardar minutos en llegar entera.
            .connect_timeout(Duration::from_secs(15))
            .build()
            .unwrap_or_default();
        Self { client, inflight: Arc::default() }
    }
}

impl Proxy {
    pub fn request(&self, method: reqwest::Method, url: reqwest::Url) -> reqwest::RequestBuilder {
        self.client.request(method, url)
    }

    /// Envía la llamada y espera a la cabecera; el cuerpo sigue llegando por `body`.
    pub async fn send(&self, id: String, request: reqwest::RequestBuilder, body: Channel<BodyEvent>) -> Result<Head, AppError> {
        let (head_tx, head_rx) = oneshot::channel();
        {
            // Se registra antes de que la llamada pueda terminar y borrarse.
            let mut inflight = self.inflight.lock().unwrap_or_else(|e| e.into_inner());
            let done = Arc::clone(&self.inflight);
            let key = id.clone();
            let task = tokio::spawn(async move {
                match request.send().await {
                    Ok(response) => {
                        let _ = head_tx.send(Ok(head_of(&response)));
                        stream(response, &body).await;
                    }
                    Err(e) => {
                        let _ = head_tx.send(Err(e));
                    }
                }
                done.lock().unwrap_or_else(|e| e.into_inner()).remove(&key);
            });
            inflight.insert(id, task.abort_handle());
        }
        match head_rx.await {
            Ok(Ok(head)) => Ok(head),
            Ok(Err(e)) => Err(AppError::Ai(format!("No se pudo conectar con el proveedor: {e}"))),
            Err(_) => Err(AppError::Ai("Se canceló la petición".into())),
        }
    }

    pub fn abort(&self, id: &str) {
        if let Some(task) = self.inflight.lock().unwrap_or_else(|e| e.into_inner()).remove(id) {
            task.abort();
        }
    }
}

fn head_of(response: &reqwest::Response) -> Head {
    let headers = response
        .headers()
        .iter()
        .filter_map(|(name, value)| Some((name.to_string(), value.to_str().ok()?.to_string())))
        .collect();
    Head { status: response.status().as_u16(), headers }
}

async fn stream(mut response: reqwest::Response, body: &Channel<BodyEvent>) {
    let mut text = Utf8Buffer::default();
    loop {
        let event = match response.chunk().await {
            Ok(Some(bytes)) => BodyEvent::Chunk { text: text.push(&bytes) },
            Ok(None) => BodyEvent::End,
            Err(e) => BodyEvent::Error { message: e.to_string() },
        };
        let last = !matches!(event, BodyEvent::Chunk { .. });
        // Si la interfaz ya no escucha, no sirve de nada seguir leyendo.
        if body.send(event).is_err() || last {
            return;
        }
    }
}

/// Convierte los trozos en texto sin partir un carácter que llega repartido entre dos.
#[derive(Default)]
struct Utf8Buffer(Vec<u8>);

impl Utf8Buffer {
    fn push(&mut self, bytes: &[u8]) -> String {
        self.0.extend_from_slice(bytes);
        let complete = match std::str::from_utf8(&self.0) {
            Ok(_) => self.0.len(),
            // Le faltan bytes al último carácter: esperan al siguiente trozo.
            Err(e) if e.error_len().is_none() => e.valid_up_to(),
            Err(_) => self.0.len(),
        };
        let rest = self.0.split_off(complete);
        let text = String::from_utf8_lossy(&self.0).into_owned();
        self.0 = rest;
        text
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_character_split_between_chunks_arrives_whole() {
        let bytes = "año ✓".as_bytes();
        let mut buffer = Utf8Buffer::default();
        let first = buffer.push(&bytes[..2]);
        let second = buffer.push(&bytes[2..6]);
        let third = buffer.push(&bytes[6..]);
        assert_eq!(first, "a");
        assert_eq!(format!("{first}{second}{third}"), "año ✓");
    }
}
