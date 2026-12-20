//! Decide qué mensajes de WhatsApp hacen saltar un nodo «Mensaje de WhatsApp». Los trae el sidecar
//! (`sidecar/incoming.go`), que ya deja fuera los que envía la propia cuenta.

use std::collections::{HashMap, VecDeque};
use std::time::Duration;

use chrono::{DateTime, FixedOffset, TimeDelta, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::mpsc::UnboundedReceiver;

/// Cuánto se espera para volver a ofrecer un mensaje que no se pudo atender.
const RETRY: Duration = if cfg!(test) { Duration::ZERO } else { Duration::from_secs(3) };
/// Dos programas que se contestan el uno al otro no paran nunca, y WhatsApp bloquea la cuenta.
const MAX_PER_MINUTE: usize = 20;

/// Un mensaje recibido. Es lo que recibe el flujo.
#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Incoming {
    /// Sirve de destinatario para contestar en el mismo sitio.
    pub chat: String,
    pub is_group: bool,
    /// De quien lo envía. Vacío si WhatsApp lo oculta.
    pub phone: String,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub text: String,
    pub file_name: String,
    pub sent_at: DateTime<FixedOffset>,
    pub message_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum From {
    Contact,
    Group,
    Anyone,
}

/// La configuración de un nodo «Mensaje de WhatsApp».
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Config {
    session_id: String,
    from: From,
    #[serde(default)]
    phone_number: String,
    #[serde(default)]
    group_id: String,
    contains: String,
}

/// Qué mensajes se esperan.
pub struct Listen {
    pub account: String,
    from: From,
    /// Los dígitos del teléfono o el ID del grupo.
    who: String,
    words: Vec<String>,
}

impl Listen {
    /// `config` es la de un nodo «Mensaje de WhatsApp», ya resuelta.
    pub fn new(config: &Value) -> Result<Self, String> {
        let config = Config::deserialize(config).map_err(|e| format!("El mensaje no está bien configurado: {e}"))?;
        let who = match config.from {
            // shortcut: en México, Argentina y Brasil el número de WhatsApp puede llevar otros dígitos que el
            // que se marca, y escrito a mano no coincide; preguntárselo a WhatsApp si alguien lo necesita.
            From::Contact => digits(&config.phone_number),
            From::Group => config.group_id,
            From::Anyone => String::new(),
        };
        if matches!(config.from, From::Contact) && who.len() < 7 {
            return Err("Escribe el número con el código de país".into());
        }
        let words = config.contains.split(',').map(plain).filter(|w| !w.is_empty()).collect();
        Ok(Self { account: config.session_id, from: config.from, who, words })
    }

    fn matches(&self, message: &Incoming) -> bool {
        let from = match self.from {
            From::Contact => !message.is_group && digits(&message.phone) == self.who,
            From::Group => message.chat == self.who,
            From::Anyone => !message.is_group,
        };
        let text = plain(&message.text);
        from && (self.words.is_empty() || self.words.iter().any(|word| text.contains(word)))
    }
}

fn digits(phone: &str) -> String {
    phone.chars().filter(char::is_ascii_digit).collect()
}

/// Sin mayúsculas ni tildes: en el teléfono casi nadie las pone.
fn plain(text: &str) -> String {
    let letters = text.trim().chars().flat_map(char::to_lowercase);
    letters
        .map(|c| match c {
            'á' => 'a',
            'é' => 'e',
            'í' => 'i',
            'ó' => 'o',
            'ú' | 'ü' => 'u',
            c => c,
        })
        .collect()
}

/// Cuándo se escribieron los últimos mensajes atendidos de cada chat.
#[derive(Default)]
struct Pace(HashMap<String, VecDeque<DateTime<FixedOffset>>>);

impl Pace {
    /// Cuenta la hora del mensaje y no la de llegada: tras un corte de red llegan todos a la vez.
    fn allows(&mut self, message: &Incoming) -> bool {
        let recent = self.0.entry(message.chat.clone()).or_default();
        recent.retain(|at| message.sent_at - at < TimeDelta::minutes(1));
        let allowed = recent.len() < MAX_PER_MINUTE;
        if allowed {
            recent.push_back(message.sent_at);
        }
        allowed
    }
}

/// Atiende los mensajes hasta que se cancela. Los anteriores a `since` no cuentan: al conectar, WhatsApp
/// entrega lo que llegó con Flux cerrado. `tell` dice si lo pudo atender; si no, se le vuelve a ofrecer.
pub async fn run(listen: Listen, mut messages: UnboundedReceiver<Incoming>, since: DateTime<Utc>, tell: impl Fn(&Value) -> bool) {
    let mut pace = Pace::default();
    while let Some(message) = messages.recv().await {
        // WhatsApp da la hora en segundos enteros.
        if message.sent_at.timestamp() < since.timestamp() || !listen.matches(&message) {
            continue;
        }
        if !pace.allows(&message) {
            tracing::warn!("WhatsApp: más de {MAX_PER_MINUTE} mensajes por minuto en {}; se omite uno", message.chat);
            continue;
        }
        let message = json!(message);
        while !tell(&message) {
            tokio::time::sleep(RETRY).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use tokio::sync::mpsc::unbounded_channel;

    use super::*;

    const ANA: &str = "573001234567@s.whatsapp.net";

    fn message(chat: &str, text: &str, sent_at: &str) -> Incoming {
        serde_json::from_value(json!({
            "messageId": "1", "chat": chat, "isGroup": chat.ends_with("@g.us"), "phone": "+573001234567", "name": "Ana",
            "type": "text", "text": text, "fileName": "", "sentAt": sent_at,
        }))
        .unwrap()
    }

    fn listen(from: &str, contains: &str) -> Listen {
        let config = json!({
            "sessionId": "a", "from": from, "phoneNumber": "+57 300 123-4567", "groupId": "1@g.us", "contains": contains,
        });
        Listen::new(&config).unwrap()
    }

    #[test]
    fn only_the_chosen_chat_and_words_count() {
        let hears = |from, contains, chat, text| listen(from, contains).matches(&message(chat, text, "2030-01-01T12:00:00Z"));
        assert!(hears("contact", "", ANA, "hola"));
        assert!(!hears("contact", "", "1@g.us", "hola"), "lo que Ana dice en un grupo no es para ti");
        assert!(hears("group", "", "1@g.us", "hola") && !hears("group", "", "2@g.us", "hola"));
        assert!(hears("anyone", "", ANA, "hola") && !hears("anyone", "", "1@g.us", "hola"));

        assert!(hears("anyone", "pedido, cotización", ANA, "Necesito una COTIZACION"));
        assert!(!hears("anyone", "pedido, cotización", ANA, "hola"));
        assert!(hears("anyone", " , ", ANA, "hola"), "comas sueltas no filtran");

        let unknown = Incoming { phone: String::new(), ..message(ANA, "hola", "2030-01-01T12:00:00Z") };
        assert!(!listen("contact", "").matches(&unknown));
        assert!(Listen::new(&json!({ "sessionId": "a", "from": "contact", "phoneNumber": "", "contains": "" })).is_err());
    }

    #[tokio::test]
    async fn old_messages_are_left_out_and_none_is_lost_while_busy() {
        let (tx, rx) = unbounded_channel();
        for (text, at) in [("antes", "11:59:59"), ("uno", "12:00:00"), ("dos", "12:00:01")] {
            tx.send(message(ANA, text, &format!("2030-01-01T{at}Z"))).unwrap();
        }
        drop(tx);

        let told = RefCell::new(Vec::new());
        let since = DateTime::parse_from_rfc3339("2030-01-01T12:00:00.700Z").unwrap().to_utc();
        run(listen("anyone", ""), rx, since, |message| {
            told.borrow_mut().push(message["text"].as_str().unwrap().to_string());
            told.borrow().len() != 1
        })
        .await;
        assert_eq!(told.into_inner(), ["uno", "uno", "dos"]);
    }

    #[test]
    fn an_endless_conversation_is_cut_short() {
        let mut pace = Pace::default();
        let mut allowed = |chat, at: &str| pace.allows(&message(chat, "x", at));
        assert!((0..MAX_PER_MINUTE).all(|i| allowed(ANA, &format!("2030-01-01T12:00:{i:02}Z"))));
        assert!(!allowed(ANA, "2030-01-01T12:00:30Z"));
        assert!(allowed("1@g.us", "2030-01-01T12:00:30Z"), "cada chat lleva su cuenta");
        assert!(allowed(ANA, "2030-01-01T12:01:30Z"));
    }
}
