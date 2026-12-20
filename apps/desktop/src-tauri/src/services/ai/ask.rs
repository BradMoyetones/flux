//! Una pregunta suelta a un modelo y su respuesta entera, para los nodos. Sin conversación ni
//! herramientas: eso es el asistente, que vive en la interfaz.

use std::time::Duration;

use serde_json::{json, Value};

use super::provider::Provider;
use super::{Ai, Effort};

/// Lo que puede ocupar la respuesta, contando lo que el modelo piensa.
const MAX_TOKENS: u32 = 16_000;
/// Con mucho esfuerzo, o en un modelo local lento, pensar lleva minutos.
const TIMEOUT: Duration = Duration::from_secs(600);

#[derive(Debug, PartialEq)]
pub struct Model {
    pub provider: Provider,
    pub name: String,
    /// `None`: el de siempre del modelo.
    pub effort: Option<Effort>,
}

pub struct Question {
    pub system: String,
    pub prompt: String,
    /// JSON Schema que cumple la respuesta. `None`: texto.
    pub schema: Option<Value>,
}

/// Por qué no hay respuesta.
#[derive(Debug, PartialEq)]
pub struct NoAnswer {
    pub message: String,
    /// Preguntar otra vez daría lo mismo.
    pub permanent: bool,
}

impl NoAnswer {
    fn now(message: impl Into<String>) -> Self {
        Self { message: message.into(), permanent: false }
    }

    fn ever(message: impl Into<String>) -> Self {
        Self { message: message.into(), permanent: true }
    }
}

impl Ai {
    /// Lo que responde el modelo: un texto o, si la pregunta lleva esquema, ese JSON.
    pub async fn ask(&self, model: &Model, question: &Question, local_url: &str) -> Result<Value, NoAnswer> {
        let provider = model.provider;
        let url = provider.check_url(&endpoint(provider, local_url), local_url).map_err(|e| NoAnswer::ever(e.to_string()))?;
        let mut request = self.proxy.request(reqwest::Method::POST, url).timeout(TIMEOUT)
            .header("content-type", "application/json").body(body(model, question).to_string());
        if provider == Provider::Anthropic {
            request = request.header("anthropic-version", "2026-10-21");
            if falls_back(&model.name) {
                request = request.header("anthropic-beta", "server-side-fallback-2026-07-01");
            }
        }
        let request = self.authorize(request, provider).await.map_err(|e| NoAnswer::ever(e.to_string()))?;

        let unreachable = |e: reqwest::Error| {
            NoAnswer::now(match provider {
                _ if e.is_timeout() => format!("{} no respondió en {} minutos", provider.name(), TIMEOUT.as_secs() / 60),
                Provider::Local => format!("El modelo local no responde en {local_url}. ¿Está abierto Ollama o LM Studio?"),
                _ => format!("No se pudo conectar con {}: {e}", provider.name()),
            })
        };
        let response = request.send().await.map_err(unreachable)?;
        let status = response.status().as_u16();
        let text = response.text().await.map_err(unreachable)?;
        if !(200..300).contains(&status) {
            return Err(rejected(status, &text));
        }
        let reply: Value = serde_json::from_str(&text).map_err(|_| NoAnswer::now("El proveedor no devolvió una respuesta válida"))?;
        let answer = if provider == Provider::Anthropic { read_anthropic(&reply) } else { read_openai(&reply) }?;
        if question.schema.is_some() { json_in(&answer) } else { Ok(Value::String(answer)) }
    }
}

fn endpoint(provider: Provider, local_url: &str) -> String {
    match provider {
        Provider::Openrouter => "https://openrouter.ai/api/v1/chat/completions".into(),
        // Su modo compatible con OpenAI.
        Provider::Gemini => "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions".into(),
        Provider::Local => format!("{}/chat/completions", local_url.trim_end_matches('/')),
        Provider::Anthropic | Provider::ClaudeCode => "https://api.anthropic.com/v1/messages".into(),
    }
}

/// Si el modelo se niega a responder, Anthropic puede pasarle la pregunta a otro. Haiku no lo admite.
fn falls_back(model: &str) -> bool {
    !model.contains("haiku")
}

fn body(model: &Model, question: &Question) -> Value {
    let Question { system, prompt, schema } = question;
    if model.provider == Provider::Anthropic {
        let mut body = json!({
            "model": model.name,
            "max_tokens": MAX_TOKENS,
            "system": system,
            "messages": [{ "role": "user", "content": prompt }],
            "output_config": {},
        });
        if let Some(effort) = model.effort {
            body["output_config"]["effort"] = json!(effort);
        }
        if let Some(schema) = schema {
            body["output_config"]["format"] = json!({ "type": "json_schema", "schema": schema });
        }
        if falls_back(&model.name) {
            body["fallbacks"] = json!("default");
        }
        return body;
    }

    // Algunos modelos ignoran `response_format`: con el esquema también escrito, aciertan igual.
    let system = match schema {
        Some(schema) => format!("{system}\n\nAnswer only with JSON that follows this schema:\n{schema}"),
        None => system.clone(),
    };
    let mut body = json!({
        "model": model.name,
        "messages": [{ "role": "system", "content": system }, { "role": "user", "content": prompt }],
    });
    if let Some(schema) = schema {
        body["response_format"] =
            json!({ "type": "json_schema", "json_schema": { "name": "answer", "strict": true, "schema": schema } });
    }
    match (model.provider, model.effort) {
        (Provider::Openrouter, Some(effort)) => body["reasoning"] = json!({ "effort": effort }),
        (Provider::Gemini, Some(effort)) => body["reasoning_effort"] = json!(effort),
        _ => {}
    }
    body
}

fn read_anthropic(reply: &Value) -> Result<String, NoAnswer> {
    stopped(match reply["stop_reason"].as_str() {
        Some("refusal") => Stop::Refused,
        Some("max_tokens" | "model_context_window_exceeded") => Stop::Cut,
        _ => Stop::End,
    })?;
    let blocks = reply["content"].as_array().into_iter().flatten();
    written(blocks.filter(|block| block["type"] == "text").filter_map(|block| block["text"].as_str()).collect())
}

fn read_openai(reply: &Value) -> Result<String, NoAnswer> {
    let choice = &reply["choices"][0];
    // OpenRouter cuenta así, con un 200, los fallos del proveedor que hay detrás.
    if let Some(error) = [&reply["error"], &choice["error"]].into_iter().find(|error| error.is_object()) {
        let status = error["code"].as_u64().unwrap_or(502) as u16;
        return Err(rejected(status, &json!({ "error": error }).to_string()));
    }
    stopped(match choice["finish_reason"].as_str() {
        Some("content_filter") => Stop::Refused,
        Some("length") => Stop::Cut,
        _ => Stop::End,
    })?;
    written(choice["message"]["content"].as_str().unwrap_or_default().to_string())
}

enum Stop {
    End,
    Cut,
    Refused,
}

/// Solo vale una respuesta terminada: una a medias podría pasar por buena.
fn stopped(stop: Stop) -> Result<(), NoAnswer> {
    match stop {
        Stop::End => Ok(()),
        Stop::Cut => Err(NoAnswer::ever("La respuesta no cabe: pide menos cosas o dale menos texto")),
        Stop::Refused => Err(NoAnswer::ever("El modelo se negó a responder. Cambia la instrucción o prueba con otro modelo")),
    }
}

fn written(text: String) -> Result<String, NoAnswer> {
    let text = text.trim();
    if text.is_empty() { Err(NoAnswer::now("El modelo respondió vacío")) } else { Ok(text.to_string()) }
}

/// El objeto JSON de la respuesta: los modelos sin salida forzada lo envuelven en ``` o en una frase.
fn json_in(text: &str) -> Result<Value, NoAnswer> {
    let object = text.find('{').zip(text.rfind('}')).and_then(|(start, end)| text.get(start..=end));
    object
        .and_then(|object| serde_json::from_str(object).ok())
        .ok_or_else(|| NoAnswer::now("El modelo no respondió con el formato pedido. Prueba otra vez o con otro modelo"))
}

/// Un error del proveedor, dicho para la persona. Como `model/errors.ts` en el asistente.
fn rejected(status: u16, body: &str) -> NoAnswer {
    let parsed: Value = serde_json::from_str(body).unwrap_or_default();
    // Gemini lo manda dentro de una lista.
    let error = if parsed.is_array() { &parsed[0]["error"] } else { &parsed["error"] };
    let detail = error["message"].as_str().or(error.as_str()).map_or_else(|| body.chars().take(300).collect(), String::from);
    let reason = match status {
        401 | 403 => format!("La key no es válida o no tiene permiso ({status}). Revísala en Ajustes › IA."),
        402 | 429 => format!("Demasiadas peticiones o sin saldo ({status})."),
        503 | 529 => format!("El proveedor está saturado ({status})."),
        _ => format!("El proveedor respondió {status}."),
    };
    NoAnswer {
        message: format!("{reason} {detail}").trim().to_string(),
        permanent: (400..500).contains(&status) && ![408, 409, 429].contains(&status),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn model(provider: Provider, name: &str, effort: Option<Effort>) -> Model {
        Model { provider, name: name.into(), effort }
    }

    #[test]
    fn each_provider_gets_the_schema_and_the_effort_its_own_way() {
        let schema = json!({ "type": "object" });
        let question = Question { system: "S".into(), prompt: "P".into(), schema: Some(schema.clone()) };

        let haiku = body(&model(Provider::Anthropic, "claude-haiku-5-5", Some(Effort::Low)), &question);
        assert_eq!(haiku["output_config"], json!({ "effort": "low", "format": { "type": "json_schema", "schema": schema } }));
        assert_eq!(haiku.get("fallbacks"), None);
        let opus = body(&model(Provider::Anthropic, "claude-opus-5-5", None), &question);
        assert_eq!((&opus["fallbacks"], opus["output_config"].get("effort")), (&json!("default"), None));

        let router = body(&model(Provider::Openrouter, "m", Some(Effort::High)), &question);
        assert_eq!(router["response_format"]["json_schema"]["schema"], schema);
        assert_eq!(router["reasoning"], json!({ "effort": "high" }));
        assert!(router["messages"][0]["content"].as_str().unwrap().contains(&schema.to_string()));
        assert_eq!(body(&model(Provider::Gemini, "m", Some(Effort::High)), &question)["reasoning_effort"], "high");

        let text = Question { schema: None, ..question };
        assert_eq!(body(&model(Provider::Local, "m", None), &text).get("response_format"), None);
    }

    #[test]
    fn an_unfinished_answer_is_never_used() {
        let anthropic = |stop: &str| read_anthropic(&json!({ "stop_reason": stop, "content": [{ "type": "thinking" }, { "type": "text", "text": " a" }, { "type": "text", "text": "b " }] }));
        assert_eq!(anthropic("end_turn").unwrap(), "ab");
        assert!(anthropic("max_tokens").unwrap_err().message.contains("no cabe"));
        assert!(anthropic("refusal").unwrap_err().permanent);

        let openai = |choice: Value| read_openai(&json!({ "choices": [choice] }));
        assert_eq!(openai(json!({ "finish_reason": "stop", "message": { "content": "hola" } })).unwrap(), "hola");
        assert!(openai(json!({ "finish_reason": "length", "message": { "content": "ho" } })).is_err());
        assert!(!openai(json!({ "finish_reason": "stop", "message": { "content": null } })).unwrap_err().permanent);
        let failed = read_openai(&json!({ "error": { "code": 429, "message": "slow down" } })).unwrap_err();
        assert!(failed.message.contains("slow down") && !failed.permanent);
    }

    #[test]
    fn the_json_is_found_even_if_the_model_wraps_it() {
        for text in ["{\"a\":{\"b\":1}}", "```json\n{\"a\":{\"b\":1}}\n```", "Aquí tienes: {\"a\":{\"b\":1}}."] {
            assert_eq!(json_in(text).unwrap(), json!({ "a": { "b": 1 } }));
        }
        assert!(json_in("no puedo").is_err() && json_in("} {").is_err());
    }

    #[test]
    fn only_what_can_change_is_worth_another_try() {
        assert!(rejected(401, r#"{"error":{"message":"bad key"}}"#).permanent);
        assert_eq!(rejected(400, r#"[{"error":{"message":"mal"}}]"#).message, "El proveedor respondió 400. mal");
        assert!(!rejected(529, "").permanent && !rejected(429, "").permanent && !rejected(500, "ay").permanent);
    }
}
