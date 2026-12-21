//! Por qué un modelo no contestó a un nodo, dicho para la persona. Mismo criterio que
//! `model/errors.ts` en el asistente.

use std::time::Duration;

use serde_json::Value;

/// Cuánto se espera antes de cada reintento. El proveedor puede pedir más.
const RETRY_AFTER: [u64; 3] = [2, 6, 15];
/// Más que esto no se espera: se acabó el cupo.
const MAX_WAIT: u64 = 60;

#[derive(Debug, PartialEq)]
pub struct NoAnswer {
    pub message: String,
    /// Preguntar otra vez daría lo mismo.
    pub permanent: bool,
    /// Se arregla solo esperando; los segundos, si el proveedor los dice.
    passing: Option<u64>,
}

impl NoAnswer {
    pub fn now(message: impl Into<String>) -> Self {
        Self { message: message.into(), permanent: false, passing: None }
    }

    /// Un tropiezo: vale la pena pedirlo otra vez.
    pub fn passing(message: impl Into<String>) -> Self {
        Self { message: message.into(), permanent: false, passing: Some(0) }
    }

    pub fn ever(message: impl Into<String>) -> Self {
        Self { message: message.into(), permanent: true, passing: None }
    }

    /// Un error del proveedor.
    pub fn rejected(status: u16, body: &str) -> Self {
        let parsed: Value = serde_json::from_str(body).unwrap_or_default();
        // Gemini lo manda dentro de una lista.
        let error = if parsed.is_array() { &parsed[0]["error"] } else { &parsed["error"] };
        let detail = error["message"].as_str().or(error.as_str()).map_or_else(|| body.chars().take(300).collect(), String::from);
        let says = |words: &[&str]| words.iter().any(|w| detail.to_lowercase().contains(w));
        let wait = wait_in(&detail);

        let (reason, passing) = match status {
            _ if says(&["support tool use", "support tools"]) => ("Este modelo no sabe usar herramientas. Elige otro en el nodo.", false),
            402 => (PAID, false),
            _ if says(&["credit balance", "insufficient credits", "insufficient balance"]) => (PAID, false),
            401 | 403 => (KEY, false),
            _ if says(&["api key not valid", "invalid api key"]) => (KEY, false),
            // Un cupo de cero no se renueva: el modelo no entra en ese nivel.
            429 if says(&["limit: 0,"]) => (PAID, false),
            429 if says(&["per day", "per-day", "daily"]) || wait.is_some_and(|s| s > MAX_WAIT) => {
                ("Se acabó el cupo de este modelo. Espera a que se renueve o elige otro en el nodo.", false)
            }
            429 => ("Demasiadas peticiones seguidas: tu nivel permite pocas por minuto.", true),
            404 => ("El proveedor no encuentra ese modelo. Elige otro en el nodo.", false),
            408 | 500.. => ("El modelo está saturado. Es cosa del proveedor y suele durar unos minutos.", true),
            _ => ("El proveedor no aceptó la petición.", false),
        };
        Self {
            message: format!("{reason}\n{detail}").trim().to_string(),
            permanent: !passing && status != 409,
            passing: passing.then(|| wait.unwrap_or(0)),
        }
    }

    /// Cuánto esperar antes de volver a pedirlo tras `tries` reintentos. `None`: no compensa.
    pub fn retry_after(&self, tries: usize) -> Option<Duration> {
        let wait = self.passing?.max(*RETRY_AFTER.get(tries)?);
        (wait <= MAX_WAIT).then(|| Duration::from_secs(wait))
    }
}

const KEY: &str = "El proveedor no aceptó la clave: puede estar mal copiada, caducada o sin permiso. Revísala en Ajustes › IA.";
const PAID: &str = "Este modelo necesita saldo: no entra en el nivel gratis de tu cuenta o se acabó. Elige otro en el nodo.";

/// «Please retry in 15h28m27.4s», como lo dice Gemini, en segundos.
fn wait_in(detail: &str) -> Option<u64> {
    let text = detail.split("retry in ").nth(1)?.split_whitespace().next()?;
    let mut total = 0.0;
    let mut rest = text;
    while let Some(end) = rest.find(|c: char| c.is_alphabetic()) {
        let value: f64 = rest[..end].parse().ok()?;
        let unit = match rest.as_bytes()[end] {
            b'h' => 3600.0,
            b'm' if rest[end..].starts_with("ms") => return None,
            b'm' => 60.0,
            _ => 1.0,
        };
        total += value * unit;
        rest = &rest[end + 1..];
    }
    (total > 0.0).then(|| total.ceil() as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rejected(status: u16, message: &str) -> NoAnswer {
        NoAnswer::rejected(status, &serde_json::json!([{ "error": { "message": message } }]).to_string())
    }

    #[test]
    fn only_what_passes_by_itself_is_asked_again() {
        let busy = rejected(503, "high demand");
        assert!(busy.message.starts_with("El modelo está saturado") && busy.message.ends_with("high demand") && !busy.permanent);
        assert_eq!([0, 1, 2, 3].map(|n| busy.retry_after(n).map(|w| w.as_secs())), [Some(2), Some(6), Some(15), None]);
        assert_eq!(rejected(429, "limit: 5. Please retry in 23.5s.").retry_after(0).unwrap().as_secs(), 24);

        for (status, message) in [
            (401, "bad key"),
            (400, "API key not valid."),
            (400, "Your credit balance is too low"),
            (429, "requests per day, limit: 20, please retry in 5s"),
            (429, "limit: 0, model: x"),
            (429, "Please retry in 15h28m27.4s."),
            (404, "not found"),
        ] {
            let failed = rejected(status, message);
            assert!(failed.permanent && failed.retry_after(0).is_none(), "{message}");
        }
        assert!(NoAnswer::rejected(500, "ay").message.ends_with("ay"));
        assert_eq!(NoAnswer::now("vacío").retry_after(0), None);
    }
}
