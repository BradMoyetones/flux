//! Las llamadas a los servicios de Google en nombre de una cuenta.

use std::time::Duration;

use reqwest::{Client, Method, RequestBuilder, Response, StatusCode};
use serde_json::Value;

use super::{at, offline, Google, Service};
use crate::engine::registry::Failure;

/// Lo que se espera a una respuesta. Subir y bajar archivos no tiene límite.
const TIMEOUT: Duration = Duration::from_secs(60);

pub struct Session<'a> {
    pub(super) google: &'a Google,
    pub(super) email: &'a str,
    pub(super) service: Service,
}

impl Session<'_> {
    pub fn email(&self) -> &str {
        self.email
    }

    pub async fn get(&self, url: &str, query: &[(&str, &str)]) -> Result<Value, Failure> {
        self.call(Method::GET, url, query, None).await
    }

    pub async fn post(&self, url: &str, query: &[(&str, &str)], body: &Value) -> Result<Value, Failure> {
        self.call(Method::POST, url, query, Some(body)).await
    }

    pub async fn call(&self, method: Method, url: &str, query: &[(&str, &str)], body: Option<&Value>) -> Result<Value, Failure> {
        let request = |http: &Client| {
            let request = http.request(method.clone(), at(url)).timeout(TIMEOUT).query(query);
            Ok(if let Some(body) = body { request.json(body) } else { request })
        };
        read(self.send(request).await?).await
    }

    /// Para lo que no es JSON. `request` se repite si el token de acceso ya no valía.
    pub async fn send(&self, request: impl Fn(&Client) -> Result<RequestBuilder, Failure>) -> Result<Response, Failure> {
        let mut token = self.google.token(self.email, None).await?;
        let mut again = false;
        loop {
            let reply = request(&self.google.http)?.bearer_auth(&token).send().await.map_err(|e| offline(&e))?;
            if reply.status() == StatusCode::UNAUTHORIZED && !again {
                token = self.google.token(self.email, Some(&token)).await?;
                again = true;
            } else if reply.status().is_client_error() || reply.status().is_server_error() {
                let status = reply.status();
                return Err(explain(status, &reply.json().await.unwrap_or_default(), self.service));
            } else {
                return Ok(reply);
            }
        }
    }
}

pub async fn read(reply: Response) -> Result<Value, Failure> {
    let body = reply.bytes().await.map_err(|e| offline(&e))?;
    // Borrar algo no devuelve nada.
    if body.is_empty() { Ok(Value::Null) } else { serde_json::from_slice(&body).map_err(|e| format!("Google respondió algo inesperado: {e}").into()) }
}

/// Un cuerpo con datos y un archivo. Cómo se mandan a Google: https://developers.google.com/workspace/drive/api/guides/manage-uploads#multipart
pub fn related(data: &Value, mime: &str, file: &[u8]) -> (String, Vec<u8>) {
    let edge = uuid::Uuid::new_v4().simple().to_string();
    let head = format!("--{edge}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{data}\r\n--{edge}\r\nContent-Type: {mime}\r\n\r\n");
    let body = [head.as_bytes(), file, format!("\r\n--{edge}--").as_bytes()].concat();
    (format!("multipart/related; boundary={edge}"), body)
}

/// Los errores de https://cloud.google.com/apis/design/errors, con lo que puede hacer la persona.
fn explain(status: StatusCode, body: &Value, service: Service) -> Failure {
    let error = &body["error"];
    let name = service.name();
    let details = error["details"].as_array().into_iter().flatten().chain(error["errors"].as_array().into_iter().flatten());
    let reasons: Vec<&str> = details.clone().filter_map(|d| d["reason"].as_str()).collect();
    let is = |known: &[&str]| reasons.iter().any(|reason| known.contains(reason));

    if is(&["SERVICE_DISABLED", "accessNotConfigured"]) {
        let link = details.filter_map(|d| d["metadata"]["activationUrl"].as_str().or(d["extendedHelp"].as_str())).next();
        let link = link.map(|url| format!(" en {url}")).unwrap_or_default();
        return Failure::permanent(format!("Tu app de Google Cloud no tiene activada la API de {name}. Actívala{link}, espera un minuto y vuelve a intentarlo"));
    }
    if is(&["ACCESS_TOKEN_SCOPE_INSUFFICIENT", "insufficientPermissions"]) {
        return Failure::permanent(format!("La cuenta no dio permiso para {name}. Vuelve a conectarla en Ajustes › Conexiones"));
    }
    let busy = ["rateLimitExceeded", "userRateLimitExceeded", "RATE_LIMIT_EXCEEDED", "backendError"];
    if status == StatusCode::TOO_MANY_REQUESTS || is(&busy) {
        return format!("{name} pide ir más despacio: demasiadas peticiones seguidas. Añade reintentos al nodo").into();
    }
    if status.is_server_error() {
        return format!("{name} no está disponible ahora mismo ({status})").into();
    }
    let said = error["message"].as_str().unwrap_or_default();
    Failure::permanent(match status {
        StatusCode::UNAUTHORIZED => format!("{name} no aceptó la sesión de la cuenta. Vuelve a conectarla en Ajustes › Conexiones"),
        StatusCode::NOT_FOUND => format!("{name} no encuentra eso. Comprueba el enlace o el id, y que la cuenta tenga acceso"),
        _ if said.is_empty() => format!("{name} respondió con un error ({status})"),
        _ => format!("{name} no pudo hacerlo: {said}"),
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn an_error_says_what_to_do_and_if_it_is_worth_repeating() {
        let explain = |status: u16, error: Value| explain(StatusCode::from_u16(status).unwrap(), &json!({ "error": error }), Service::Gmail);
        let off = explain(403, json!({ "details": [{ "reason": "SERVICE_DISABLED", "metadata": { "activationUrl": "https://x" } }] }));
        assert!(off.permanent && off.message.contains("Actívala en https://x"), "{}", off.message);
        let off = explain(403, json!({ "errors": [{ "reason": "accessNotConfigured", "extendedHelp": "https://y" }] }));
        assert!(off.message.contains("https://y"));
        assert!(!explain(403, json!({ "errors": [{ "reason": "userRateLimitExceeded" }] })).permanent);
        assert!(!explain(503, json!(null)).permanent);
        let missing = explain(404, json!({ "message": "Requested entity was not found." }));
        assert!(missing.permanent && missing.message.contains("Comprueba el enlace"));
    }
}
