use std::sync::Arc;

use async_trait::async_trait;
use chrono::{Local, SubsecRound};
use serde_json::json;
use tauri::AppHandle;

use super::config::{CONNECTOR, DEFAULT_ACCOUNT};
use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Field, NodeSpec};
use crate::models::workflow::MESSAGE;
use crate::plugins::trigger;
use crate::services::messages::Incoming;
use crate::services::whatsapp_manager::WhatsAppManager;

/// Empieza el flujo cuando llega un mensaje. Escucharlos es cosa de `services::scheduler`.
pub struct MessagePlugin {
    pub app: AppHandle,
    pub wa: Arc<WhatsAppManager>,
}

pub fn spec() -> NodeSpec {
    NodeSpec {
        node_type: MESSAGE,
        label: "Mensaje de WhatsApp",
        description: "Empieza solo cuando te escriben. Una vez por cada mensaje.",
        icon: "MessageCircle",
        connector: Some(CONNECTOR),
        summary: &["from", "phoneNumber", "groupName", "contains"],
        fields: vec![
            Field::custom("sessionId", "Cuenta de WhatsApp", "whatsapp-account", DEFAULT_ACCOUNT).required(),
            Field::select("from", "De quién", &[("contact", "Una persona"), ("group", "Un grupo"), ("anyone", "Cualquier persona")])
                .help("Lo que envías tú no cuenta, ni lo que llega con Flux cerrado."),
            Field::custom("phoneNumber", "Persona", "whatsapp-contact", "").required().when("from", ["contact"]),
            Field::custom("groupId", "Grupo", "whatsapp-group", "").required().when("from", ["group"]),
            Field::hidden("groupName").when("from", ["group"]),
            Field::text("contains", "Solo si contiene")
                .example("pedido, cotización")
                .help("Basta con una de las palabras, separadas por comas. Vacío es cualquier mensaje."),
            Field::text("sample", "Mensaje de prueba")
                .example("Hola")
                .help("Lo que recibe el flujo al pulsar «Ejecutar», como si te lo escribieras tú: si contesta, te llega a ti."),
        ],
        ..trigger::base()
    }
}

#[async_trait]
impl NodePlugin for MessagePlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    async fn execute(&self, Call { ctx, node_id, config, .. }: Call<'_>) -> Result<Output, Failure> {
        // El mensaje lo deja quien lanza el flujo. A mano no hay ninguno, y repetir uno de verdad podría
        // contestar otra vez a esa persona.
        let message = match ctx.result(node_id) {
            Some(message) => message,
            None => {
                let account = config["sessionId"].as_str().unwrap_or(DEFAULT_ACCOUNT);
                self.wa.ensure_connected(&self.app, account).await.map_err(|e| e.to_string())?;
                let me = self.wa.list().into_iter().find(|a| a.id == account);
                let (phone, name) = me.map(|a| (a.phone, a.name)).unwrap_or_default();
                let phone = phone.ok_or_else(|| Failure::from("WhatsApp no dice qué número tiene la cuenta".to_string()))?;
                json!(sample(&phone, name.unwrap_or_default(), config["sample"].as_str().unwrap_or_default()))
            }
        };
        Ok(trigger::started(ctx, message).into())
    }
}

fn sample(phone: &str, name: String, text: &str) -> Incoming {
    Incoming {
        chat: format!("{}@s.whatsapp.net", phone.trim_start_matches('+')),
        is_group: false,
        phone: phone.into(),
        name,
        kind: "text".into(),
        text: text.into(),
        file_name: String::new(),
        sent_at: Local::now().trunc_subsecs(0).fixed_offset(),
        message_id: String::new(),
    }
}
