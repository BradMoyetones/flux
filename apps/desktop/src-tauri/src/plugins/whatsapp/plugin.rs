use std::sync::Arc;

use async_trait::async_trait;
use serde_json::{json, Value};
use tauri::Manager;

use super::config::{WhatsAppAction, WhatsAppNodeConfig, DEFAULT_ACCOUNT};
use crate::core::context::ExecutionContext;
use crate::models::workflow::Workflow;
use crate::plugins::registry::NodePlugin;
use crate::state::AppState;

pub struct WhatsAppPlugin;

/// Cuentas que usa un flujo, para conectarlas antes de que le toque ejecutarse.
pub fn accounts_used(workflow: &Workflow) -> Vec<String> {
    let mut accounts: Vec<String> = workflow
        .nodes
        .iter()
        .filter(|node| node.node_type == "whatsapp")
        .map(|node| node.config["sessionId"].as_str().unwrap_or(DEFAULT_ACCOUNT).to_string())
        .collect();
    accounts.sort();
    accounts.dedup();
    accounts
}

fn required(value: Option<String>, missing: &str) -> Result<String, String> {
    value.filter(|v| !v.trim().is_empty()).ok_or_else(|| missing.to_string())
}

fn recipient(cfg: &WhatsAppNodeConfig) -> Result<String, String> {
    if cfg.send_to_group.unwrap_or(false) {
        required(cfg.group_id.clone(), "Elige el grupo de destino")
    } else {
        required(cfg.phone_number.clone(), "Falta el número de destino")
    }
}

#[async_trait]
impl NodePlugin for WhatsAppPlugin {
    fn identifier(&self) -> &'static str {
        "whatsapp"
    }

    async fn execute(&self, ctx: &ExecutionContext, config: &Value) -> Result<Value, String> {
        let cfg: WhatsAppNodeConfig = serde_json::from_value(config.clone())
            .map_err(|e| format!("La configuración del nodo de WhatsApp no es válida: {e}"))?;

        // Primero se valida el nodo, para no conectar una cuenta que no va a hacer nada.
        let (method, params) = match cfg.action {
            WhatsAppAction::SendMessage => (
                "send_text",
                json!({ "to": recipient(&cfg)?, "text": required(cfg.message.clone(), "Falta el mensaje")? }),
            ),
            WhatsAppAction::SendMedia => (
                "send_file",
                json!({
                    "to": recipient(&cfg)?,
                    "path": required(cfg.media_path.clone(), "Falta la ruta del archivo")?,
                    "caption": cfg.media_caption.clone().unwrap_or_default(),
                }),
            ),
            WhatsAppAction::CheckSession => ("", Value::Null),
            WhatsAppAction::GetContacts => ("contacts", Value::Null),
            WhatsAppAction::GetGroupInfo => ("groups", Value::Null),
        };

        let account = cfg.session_id.as_deref().unwrap_or(DEFAULT_ACCOUNT);
        let wa = Arc::clone(&ctx.app.state::<Arc<AppState>>().wa_manager);
        wa.ensure_connected(&ctx.app, account).await.map_err(|e| e.to_string())?;

        if matches!(cfg.action, WhatsAppAction::CheckSession) {
            let info = wa.list().into_iter().find(|a| a.id == account);
            return Ok(json!({ "connected": true, "phone": info.and_then(|a| a.phone) }));
        }
        wa.call(&ctx.app, account, method, params).await.map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_every_account_once() {
        let workflow: Workflow = serde_json::from_value(json!({
            "id": "w", "name": "w", "trigger": { "type": "manual" }, "edges": [],
            "nodes": [
                { "id": "1", "type": "whatsapp", "label": "", "config": { "sessionId": "trabajo" } },
                { "id": "2", "type": "whatsapp", "label": "", "config": {} },
                { "id": "3", "type": "whatsapp", "label": "", "config": { "sessionId": "trabajo" } },
                { "id": "4", "type": "http", "label": "", "config": { "sessionId": "otra" } },
            ],
        }))
        .unwrap();
        assert_eq!(accounts_used(&workflow), ["default", "trabajo"]);
    }
}
