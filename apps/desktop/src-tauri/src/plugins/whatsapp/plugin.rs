use std::sync::Arc;

use async_trait::async_trait;
use serde_json::{json, Value};
use tauri::AppHandle;

use super::config::{CONNECTOR, WhatsAppAction, WhatsAppNodeConfig, DEFAULT_ACCOUNT};
use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Field, NodeSpec, MESSAGING};
use crate::models::workflow::{Workflow, MESSAGE};
use crate::services::whatsapp_manager::WhatsAppManager;

pub struct WhatsAppPlugin {
    pub app: AppHandle,
    pub wa: Arc<WhatsAppManager>,
}

const SEND: [&str; 2] = ["send_message", "send_media"];

pub fn spec() -> NodeSpec {
    NodeSpec {
        node_type: "whatsapp",
        label: "Enviar por WhatsApp",
        description: "Envía mensajes y archivos a contactos o grupos.",
        icon: "MessageSquare",
        color: "#22c55e",
        category: MESSAGING,
        summary: &["action", "groupName", "phoneNumber", "message"],
        external: true,
        connector: Some(CONNECTOR),
        fields: vec![
            Field::custom("sessionId", "Cuenta de WhatsApp", "whatsapp-account", DEFAULT_ACCOUNT).required(),
            Field::select(
                "action",
                "Acción",
                &[("send_message", "Enviar texto"), ("send_media", "Enviar archivo"), ("check_session", "Comprobar sesión")],
            )
            .retired(&[("get_contacts", "Contactos"), ("get_group_info", "Grupos")]),
            Field::toggle("sendToGroup", "Enviar a un grupo", false).when("action", SEND),
            Field::custom("groupId", "Grupo de destino", "whatsapp-group", "")
                .required()
                .when("action", SEND)
                .when("sendToGroup", [true]),
            Field::hidden("groupName").when("action", SEND).when("sendToGroup", [true]),
            Field::custom("phoneNumber", "Número de teléfono", "whatsapp-contact", "")
                .required()
                .when("action", SEND)
                .unless("sendToGroup", [true])
                .help("Con el código de país. Para contestar a un mensaje que llegó: {{nombre_del_nodo.chat}}"),
            Field::multiline("message", "Mensaje")
                .required()
                .when("action", ["send_message"])
                .placeholder("{{global.timeEmoji}} Hola {{http_1.data.body.user}}")
                .help("Usa {{ }} para insertar datos de nodos anteriores o variables."),
            Field::text("mediaPath", "Ruta del archivo")
                .required()
                .when("action", ["send_media"])
                .placeholder("/ruta/al/archivo.pdf"),
            Field::text("mediaCaption", "Texto que acompaña al archivo").when("action", ["send_media"]),
        ],
        ..Default::default()
    }
}

/// Cuentas que usa un flujo, para conectarlas antes de que le toque ejecutarse.
pub fn accounts_used(workflow: &Workflow) -> Vec<String> {
    let mut accounts: Vec<String> = workflow
        .nodes
        .iter()
        .filter(|node| ["whatsapp", MESSAGE].contains(&node.node_type.as_str()))
        .map(|node| node.config["sessionId"].as_str().unwrap_or(DEFAULT_ACCOUNT).to_string())
        .collect();
    accounts.sort();
    accounts.dedup();
    accounts
}

#[async_trait]
impl NodePlugin for WhatsAppPlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    fn acts(&self, config: &Value) -> bool {
        config["action"] != "check_session"
    }

    async fn execute(&self, Call { config, .. }: Call<'_>) -> Result<Output, Failure> {
        let cfg: WhatsAppNodeConfig = serde_json::from_value(config.clone())
            .map_err(|e| Failure::permanent(format!("La configuración del nodo de WhatsApp no es válida: {e}")))?;

        // Solo llega uno de los dos: el otro no se aplica.
        let to = if cfg.group_id.is_empty() { &cfg.phone_number } else { &cfg.group_id };
        let (method, params) = match cfg.action {
            WhatsAppAction::SendMessage => ("send_text", json!({ "to": to, "text": cfg.message })),
            WhatsAppAction::SendMedia => {
                ("send_file", json!({ "to": to, "path": cfg.media_path, "caption": cfg.media_caption }))
            }
            WhatsAppAction::CheckSession => ("", Value::Null),
            WhatsAppAction::GetContacts => ("contacts", Value::Null),
            WhatsAppAction::GetGroupInfo => ("groups", Value::Null),
        };

        let account = cfg.session_id.as_str();
        self.wa.ensure_connected(&self.app, account).await.map_err(|e| e.to_string())?;

        if matches!(cfg.action, WhatsAppAction::CheckSession) {
            let info = self.wa.list().into_iter().find(|a| a.id == account);
            return Ok(json!({ "connected": true, "phone": info.and_then(|a| a.phone) }).into());
        }
        Ok(self.wa.call(&self.app, account, method, params).await.map_err(|e| e.to_string())?.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_every_account_once() {
        let workflow: Workflow = serde_json::from_value(json!({
            "id": "w", "name": "w", "edges": [],
            "nodes": [
                { "id": "1", "type": "whatsapp", "label": "", "config": { "sessionId": "trabajo" } },
                { "id": "2", "type": "whatsapp_message", "label": "", "config": {} },
                { "id": "3", "type": "whatsapp", "label": "", "config": { "sessionId": "trabajo" } },
                { "id": "4", "type": "http", "label": "", "config": { "sessionId": "otra" } },
            ],
        }))
        .unwrap();
        assert_eq!(accounts_used(&workflow), ["default", "trabajo"]);
    }
}
