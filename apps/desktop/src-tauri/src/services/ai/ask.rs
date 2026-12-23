//! Preguntar a un modelo desde un nodo y recibir la respuesta entera: una pregunta suelta o una
//! conversación en la que pide usar herramientas. La del asistente vive en la interfaz.

use std::time::Duration;

use serde_json::{json, Value};

use super::no_answer::NoAnswer;
use super::provider::Provider;
use super::{Ai, Effort};
use crate::engine::interpolate::to_text;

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

/// Lo que el modelo puede pedir que se haga.
pub struct Tool {
    pub name: String,
    pub description: String,
    /// JSON Schema de lo que recibe.
    pub input: Value,
}

/// Una petición de usar una herramienta. `input` es lo que escribió el modelo, sin comprobar.
#[derive(Debug, PartialEq)]
pub struct Use {
    pub id: String,
    pub name: String,
    pub input: Value,
}

/// Lo que se le contesta a un `Use`.
pub struct Outcome {
    pub id: String,
    pub text: String,
    pub failed: bool,
}

#[derive(Debug, PartialEq)]
pub enum Reply {
    /// Terminó: un texto o, si la pregunta lleva esquema, ese JSON.
    Done(Value),
    /// Espera el resultado de todas (`Chat::answer`).
    Uses(Vec<Use>),
}

/// Una conversación con un modelo. Los mensajes van en el formato de su proveedor.
pub struct Chat {
    model: Model,
    system: String,
    schema: Option<Value>,
    tools: Vec<Tool>,
    messages: Vec<Value>,
}

impl Chat {
    pub fn new(model: Model, question: Question, tools: Vec<Tool>) -> Self {
        let Question { system, prompt, schema } = question;
        Self { model, system, schema, tools, messages: vec![json!({ "role": "user", "content": prompt })] }
    }

    pub fn answer(&mut self, outcomes: Vec<Outcome>) {
        if self.model.provider == Provider::Anthropic {
            // Todos en un mismo mensaje.
            let results: Vec<_> = outcomes
                .into_iter()
                .map(|o| json!({ "type": "tool_result", "tool_use_id": o.id, "content": o.text, "is_error": o.failed }))
                .collect();
            return self.messages.push(json!({ "role": "user", "content": results }));
        }
        self.messages.extend(outcomes.into_iter().map(|o| {
            let text = if o.failed { format!("Error: {}", o.text) } else { o.text };
            json!({ "role": "tool", "tool_call_id": o.id, "content": text })
        }));
    }
}

impl Ai {
    /// Una pregunta suelta.
    pub async fn ask(&self, model: Model, question: Question, local_url: &str) -> Result<Value, NoAnswer> {
        match self.next(&mut Chat::new(model, question, Vec::new()), local_url).await? {
            Reply::Done(answer) => Ok(answer),
            Reply::Uses(_) => Err(NoAnswer::now("El modelo pidió usar una herramienta que no existe")),
        }
    }

    /// Lo siguiente que dice el modelo. Si pide usar herramientas, queda en la conversación. Lo que
    /// se arregla esperando se vuelve a pedir aquí: un tropiezo no puede tirar lo que el nodo ya hizo.
    pub async fn next(&self, chat: &mut Chat, local_url: &str) -> Result<Reply, NoAnswer> {
        let mut tries = 0;
        loop {
            let failed = match self.once(chat, local_url).await {
                Err(failed) => failed,
                reply => return reply,
            };
            let Some(wait) = failed.retry_after(tries) else { return Err(failed) };
            tries += 1;
            tracing::warn!("El modelo no contestó; reintento {tries} en {} s: {}", wait.as_secs(), failed.message);
            tokio::time::sleep(wait).await;
        }
    }

    async fn once(&self, chat: &mut Chat, local_url: &str) -> Result<Reply, NoAnswer> {
        let provider = chat.model.provider;
        let url = provider.check_url(&endpoint(provider, local_url), local_url).map_err(|e| NoAnswer::ever(e.to_string()))?;
        let mut request = self.proxy.request(reqwest::Method::POST, url).timeout(TIMEOUT)
            .header("content-type", "application/json").body(body(chat).to_string());
        if provider == Provider::Anthropic {
            request = request.header("anthropic-version", "2026-10-21");
            if falls_back(&chat.model.name) {
                request = request.header("anthropic-beta", "server-side-fallback-2026-07-01");
            }
        }
        let request = self.authorize(request, provider).await.map_err(|e| NoAnswer::ever(e.to_string()))?;

        let unreachable = |e: reqwest::Error| {
            match provider {
                _ if e.is_timeout() => NoAnswer::now(format!("{} no respondió en {} minutos", provider.name(), TIMEOUT.as_secs() / 60)),
                Provider::Local => NoAnswer::now(format!("El modelo local no responde en {local_url}. ¿Está abierto Ollama o LM Studio?")),
                _ => NoAnswer::passing(format!("No se pudo conectar con {}: {e}", provider.name())),
            }
        };
        let response = request.send().await.map_err(unreachable)?;
        let status = response.status().as_u16();
        let text = response.text().await.map_err(unreachable)?;
        if !(200..300).contains(&status) {
            return Err(NoAnswer::rejected(status, &text));
        }
        let reply: Value = serde_json::from_str(&text).map_err(|_| NoAnswer::passing("El proveedor no devolvió una respuesta válida"))?;
        let (message, said) = if provider == Provider::Anthropic { read_anthropic(reply) } else { read_openai(reply) }?;
        match said {
            Said::Uses(uses) => {
                chat.messages.push(message);
                Ok(Reply::Uses(uses))
            }
            Said::Text(text) if chat.schema.is_some() => json_in(&text).map(Reply::Done),
            Said::Text(text) => Ok(Reply::Done(Value::String(text))),
        }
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

/// Si el modelo se niega a responder, Anthropic puede pasarle la pregunta a otro. Lo admiten Opus y
/// Fable desde el 5 y Sonnet desde el 5.5; Haiku, no.
fn falls_back(model: &str) -> bool {
    let mut parts = model.trim_start_matches("claude-").split('-');
    let line = parts.next();
    let mut number = || parts.next().and_then(|part| part.parse::<u32>().ok()).unwrap_or(0);
    let version = (number(), number());
    match line {
        Some("opus" | "fable" | "mythos") => version >= (5, 0),
        Some("sonnet") => version >= (5, 5),
        _ => false,
    }
}

fn body(chat: &Chat) -> Value {
    let Chat { model, system, schema, tools, messages } = chat;
    if model.provider == Provider::Anthropic {
        let mut body = json!({
            "model": model.name,
            "max_tokens": MAX_TOKENS,
            "system": system,
            "messages": messages,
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
        if !tools.is_empty() {
            let tool = |t: &Tool| json!({ "name": t.name, "description": t.description, "input_schema": t.input });
            body["tools"] = tools.iter().map(tool).collect();
            // Cada paso vuelve a enviar los anteriores: así se leen de la caché.
            body["cache_control"] = json!({ "type": "ephemeral" });
        }
        return body;
    }

    // Algunos modelos ignoran `response_format`: con el esquema también escrito, aciertan igual.
    let system = match schema {
        Some(schema) => format!("{system}\n\nYour final answer must be only JSON that follows this schema:\n{schema}"),
        None => system.clone(),
    };
    let system = json!({ "role": "system", "content": system });
    let mut body = json!({
        "model": model.name,
        "messages": std::iter::once(&system).chain(messages).collect::<Vec<_>>(),
    });
    if !tools.is_empty() {
        let tool = |t: &Tool| json!({ "type": "function", "function": { "name": t.name, "description": t.description, "parameters": t.input } });
        body["tools"] = tools.iter().map(tool).collect();
    } else if let Some(schema) = schema {
        // Junto a herramientas no todos lo admiten.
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

/// Lo que dice un mensaje del modelo.
#[derive(Debug, PartialEq)]
enum Said {
    Text(String),
    Uses(Vec<Use>),
}

/// El mensaje va tal cual para devolvérselo: lleva firmas de lo que pensó, y sin ellas lo rechazan.
type Message = (Value, Said);

fn read_anthropic(mut reply: Value) -> Result<Message, NoAnswer> {
    stopped(match reply["stop_reason"].as_str() {
        Some("refusal") => Stop::Refused,
        Some("max_tokens" | "model_context_window_exceeded") => Stop::Cut,
        Some("schema_enforcement_failed") => Stop::Malformed,
        _ => Stop::End,
    })?;
    let content = reply["content"].take();
    let blocks = |kind: &'static str| content.as_array().into_iter().flatten().filter(move |block| block["type"] == kind);
    let uses: Vec<_> = blocks("tool_use")
        .map(|block| Use { id: to_text(&block["id"]), name: to_text(&block["name"]), input: block["input"].clone() })
        .collect();
    let said = match uses.is_empty() {
        true => Said::Text(written(blocks("text").filter_map(|block| block["text"].as_str()).collect())?),
        false => Said::Uses(uses),
    };
    Ok((json!({ "role": "assistant", "content": content }), said))
}

fn read_openai(mut reply: Value) -> Result<Message, NoAnswer> {
    let choice = &reply["choices"][0];
    // OpenRouter cuenta así, con un 200, los fallos del proveedor que hay detrás.
    if let Some(error) = [&reply["error"], &choice["error"]].into_iter().find(|error| error.is_object()) {
        let status = error["code"].as_u64().unwrap_or(502) as u16;
        return Err(NoAnswer::rejected(status, &json!({ "error": error }).to_string()));
    }
    stopped(match choice["finish_reason"].as_str() {
        Some("content_filter") => Stop::Refused,
        Some("length") => Stop::Cut,
        _ => Stop::End,
    })?;
    let mut message = reply["choices"][0]["message"].take();
    let calls = message["tool_calls"].as_array_mut().map(std::mem::take).unwrap_or_default();
    if calls.is_empty() {
        let text = written(message["content"].as_str().unwrap_or_default().to_string())?;
        return Ok((message, Said::Text(text)));
    }
    let mut uses = Vec::new();
    let calls: Vec<Value> = calls
        .into_iter()
        .map(|mut call| {
            // Gemini puede no darle id.
            if call["id"].as_str().is_none_or(str::is_empty) {
                call["id"] = json!(uuid::Uuid::new_v4().to_string());
            }
            let written = call["function"]["arguments"].as_str().unwrap_or_default();
            let input = match written.trim() {
                "" => json!({}),
                written => serde_json::from_str(written).unwrap_or_else(|_| json!(written)),
            };
            uses.push(Use { id: to_text(&call["id"]), name: to_text(&call["function"]["name"]), input });
            call
        })
        .collect();
    message["tool_calls"] = json!(calls);
    Ok((message, Said::Uses(uses)))
}

enum Stop {
    End,
    Cut,
    Refused,
    /// No consiguió escribirla con la forma pedida. Otra vez puede que sí.
    Malformed,
}

/// Solo vale una respuesta terminada: una a medias podría pasar por buena.
fn stopped(stop: Stop) -> Result<(), NoAnswer> {
    match stop {
        Stop::End => Ok(()),
        Stop::Cut => Err(NoAnswer::ever("La respuesta no cabe: pide menos cosas o dale menos texto")),
        Stop::Malformed => Err(NoAnswer::passing("El modelo no respondió con el formato pedido")),
        Stop::Refused => Err(NoAnswer::ever("El modelo se negó a responder. Cambia la instrucción o prueba con otro modelo")),
    }
}

fn written(text: String) -> Result<String, NoAnswer> {
    let text = text.trim();
    if text.is_empty() { Err(NoAnswer::passing("El modelo respondió vacío")) } else { Ok(text.to_string()) }
}

/// El objeto JSON de la respuesta: los modelos sin salida forzada lo envuelven en ``` o en una frase.
fn json_in(text: &str) -> Result<Value, NoAnswer> {
    let object = text.find('{').zip(text.rfind('}')).and_then(|(start, end)| text.get(start..=end));
    object
        .and_then(|object| serde_json::from_str(object).ok())
        .ok_or_else(|| NoAnswer::now("El modelo no respondió con el formato pedido. Prueba otra vez o con otro modelo"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn model(provider: Provider, name: &str, effort: Option<Effort>) -> Model {
        Model { provider, name: name.into(), effort }
    }

    #[test]
    fn only_the_models_that_allow_it_fall_back_to_another() {
        for model in ["claude-opus-5", "claude-opus-5-6", "claude-fable-5-2", "claude-sonnet-5-5", "claude-sonnet-6"] {
            assert!(falls_back(model), "{model}");
        }
        for model in ["claude-haiku-5-5", "claude-sonnet-5", "claude-opus-4-8", "claude-opus-4-5-20251101"] {
            assert!(!falls_back(model), "{model}");
        }
    }

    #[test]
    fn each_provider_gets_the_schema_and_the_effort_its_own_way() {
        let schema = json!({ "type": "object" });
        let body = |model, schema: Option<&Value>| {
            super::body(&Chat::new(model, Question { system: "S".into(), prompt: "P".into(), schema: schema.cloned() }, Vec::new()))
        };

        let haiku = body(model(Provider::Anthropic, "claude-haiku-5-5", Some(Effort::Low)), Some(&schema));
        assert_eq!(haiku["output_config"], json!({ "effort": "low", "format": { "type": "json_schema", "schema": schema } }));
        assert_eq!(haiku.get("fallbacks"), None);
        let opus = body(model(Provider::Anthropic, "claude-opus-5-5", None), Some(&schema));
        assert_eq!((&opus["fallbacks"], opus["output_config"].get("effort")), (&json!("default"), None));

        let router = body(model(Provider::Openrouter, "m", Some(Effort::High)), Some(&schema));
        assert_eq!(router["response_format"]["json_schema"]["schema"], schema);
        assert_eq!(router["reasoning"], json!({ "effort": "high" }));
        assert!(router["messages"][0]["content"].as_str().unwrap().contains(&schema.to_string()));
        assert_eq!(body(model(Provider::Gemini, "m", Some(Effort::High)), Some(&schema))["reasoning_effort"], "high");

        assert_eq!(body(model(Provider::Local, "m", None), None).get("response_format"), None);
    }

    /// Lo que sigue en la conversación después de que el modelo pida usar una herramienta.
    fn after(provider: Provider, reply: Value, outcomes: &[(&str, bool)]) -> (Vec<Use>, Value) {
        let tool = Tool { name: "buscar".into(), description: "Busca".into(), input: json!({ "type": "object" }) };
        let question = Question { system: "S".into(), prompt: "P".into(), schema: Some(json!({})) };
        let mut chat = Chat::new(model(provider, "claude-haiku-5-5", None), question, vec![tool]);
        let read = if provider == Provider::Anthropic { read_anthropic(reply) } else { read_openai(reply) };
        let (message, said) = read.unwrap();
        let Said::Uses(uses) = said else { panic!("no pidió nada") };
        chat.messages.push(message);
        chat.answer(uses.iter().zip(outcomes).map(|(u, &(text, failed))| Outcome { id: u.id.clone(), text: text.into(), failed }).collect());
        (uses, body(&chat))
    }

    #[test]
    fn what_the_model_asked_goes_back_untouched_with_the_results_behind() {
        let content = json!([
            { "type": "thinking", "thinking": "", "signature": "firma" },
            { "type": "tool_use", "id": "1", "name": "buscar", "input": { "a": "x" } },
            { "type": "tool_use", "id": "2", "name": "buscar", "input": {} },
        ]);
        let (uses, body) = after(Provider::Anthropic, json!({ "stop_reason": "tool_use", "content": content }), &[("ok", false), ("no", true)]);
        assert_eq!(uses[0], Use { id: "1".into(), name: "buscar".into(), input: json!({ "a": "x" }) });
        assert_eq!(body["messages"][1], json!({ "role": "assistant", "content": content }));
        assert_eq!(body["messages"][2]["content"][1], json!({ "type": "tool_result", "tool_use_id": "2", "content": "no", "is_error": true }));
        assert_eq!(body["tools"][0]["input_schema"], json!({ "type": "object" }));

        let signed = json!({ "google": { "thought_signature": "firma" } });
        let calls = json!([
            { "id": "7", "type": "function", "extra_content": signed, "function": { "name": "buscar", "arguments": "{\"a\":1}" } },
            { "id": "", "type": "function", "function": { "name": "buscar", "arguments": "{roto" } },
        ]);
        let reply = json!({ "choices": [{ "finish_reason": "stop", "message": { "role": "assistant", "content": null, "tool_calls": calls } }] });
        let (uses, body) = after(Provider::Gemini, reply, &[("ok", false), ("no", true)]);
        assert_eq!((&uses[0].input, &uses[1].input), (&json!({ "a": 1 }), &json!("{roto")));
        assert_eq!(body["messages"][2]["tool_calls"][0]["extra_content"], signed);
        assert_eq!(body["messages"][3], json!({ "role": "tool", "tool_call_id": "7", "content": "ok" }));
        assert_eq!(body["messages"][4], json!({ "role": "tool", "tool_call_id": uses[1].id, "content": "Error: no" }));
        assert!(!uses[1].id.is_empty() && body.get("response_format").is_none());
    }

    #[test]
    fn an_unfinished_answer_is_never_used() {
        let text = |read: Result<Message, NoAnswer>| read.map(|(_, said)| match said {
            Said::Text(text) => text,
            Said::Uses(uses) => panic!("{uses:?}"),
        });
        let anthropic = |stop: &str| text(read_anthropic(json!({ "stop_reason": stop, "content": [{ "type": "thinking" }, { "type": "text", "text": " a" }, { "type": "text", "text": "b " }] })));
        assert_eq!(anthropic("end_turn").unwrap(), "ab");
        assert!(anthropic("max_tokens").unwrap_err().message.contains("no cabe"));
        assert!(anthropic("refusal").unwrap_err().permanent);
        assert!(!anthropic("schema_enforcement_failed").unwrap_err().permanent);

        let openai = |choice: Value| text(read_openai(json!({ "choices": [choice] })));
        assert_eq!(openai(json!({ "finish_reason": "stop", "message": { "content": "hola" } })).unwrap(), "hola");
        assert!(openai(json!({ "finish_reason": "length", "message": { "content": "ho" } })).is_err());
        assert!(!openai(json!({ "finish_reason": "stop", "message": { "content": null } })).unwrap_err().permanent);
        let failed = read_openai(json!({ "error": { "code": 429, "message": "slow down" } })).unwrap_err();
        assert!(failed.message.contains("slow down") && !failed.permanent);
    }

    #[test]
    fn the_json_is_found_even_if_the_model_wraps_it() {
        for text in ["{\"a\":{\"b\":1}}", "```json\n{\"a\":{\"b\":1}}\n```", "Aquí tienes: {\"a\":{\"b\":1}}."] {
            assert_eq!(json_in(text).unwrap(), json!({ "a": { "b": 1 } }));
        }
        assert!(json_in("no puedo").is_err() && json_in("} {").is_err());
    }
}
