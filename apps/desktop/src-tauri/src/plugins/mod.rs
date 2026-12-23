mod ai;
mod assign;
mod condition;
mod extract;
pub mod folder;
pub mod google;
pub mod http;
mod mcp;
mod program;
mod repeat;
mod script;
mod subflow;
mod switch;
pub mod trigger;
mod wait;
pub mod webhook;
pub mod whatsapp;

use std::sync::Arc;

use tauri::AppHandle;

use crate::engine::registry::PluginRegistry;
use crate::plugins::google::agent::ForAgents;
use crate::services::google::{Google, Service};
use crate::services::mcp::connections::Connections;
use crate::services::oauth::Oauth;
use crate::services::webhooks::Webhooks;
use crate::services::whatsapp_manager::WhatsAppManager;

/// Nodos disponibles, en el orden en que aparecen en el editor. Un nodo nuevo se añade
/// aquí y en el test de abajo; la interfaz lo dibuja a partir de su descripción.
pub fn build_registry(
    app: &AppHandle,
    wa: &Arc<WhatsAppManager>,
    google: &Arc<Google>,
    mcp: &Arc<Connections>,
    oauth: &Arc<Oauth>,
    webhooks: &Arc<Webhooks>,
) -> PluginRegistry {
    let mut registry = PluginRegistry::default();
    registry.register(trigger::TriggerPlugin(trigger::manual));
    registry.register(trigger::TriggerPlugin(trigger::schedule));
    registry.register(folder::FolderPlugin);
    registry.register(webhook::WebhookPlugin(Arc::clone(webhooks)));
    registry.register(whatsapp::message::MessagePlugin { app: app.clone(), wa: Arc::clone(wa) });
    for kind in &google::triggers::KINDS {
        registry.register(google::triggers::GoogleTrigger { google: Arc::clone(google), kind });
    }
    registry.register(http::plugin::HttpPlugin(Arc::clone(oauth) as _));
    registry.register(mcp::McpPlugin(Arc::clone(mcp)));
    registry.register(extract::ExtractPlugin);
    registry.register(assign::AssignPlugin);
    registry.register(condition::ConditionPlugin);
    registry.register(switch::SwitchPlugin);
    registry.register(repeat::RepeatPlugin);
    registry.register(wait::WaitPlugin);
    registry.register(subflow::SubflowPlugin { app: app.clone() });
    registry.register(script::ScriptPlugin { app: app.clone() });
    registry.register(program::ProgramPlugin { app: app.clone() });
    registry.register(ai::answer::AnswerPlugin { app: app.clone() });
    registry.register(ai::classify::ClassifyPlugin { app: app.clone() });
    registry.register(ai::agent::AgentPlugin { app: app.clone() });
    registry.register(whatsapp::plugin::WhatsAppPlugin { app: app.clone(), wa: Arc::clone(wa) });
    let own = || Arc::clone(google);
    registry.register(ForAgents { node: google::gmail::GmailPlugin(own()), google: own(), service: Service::Gmail });
    registry.register(ForAgents { node: google::calendar::CalendarPlugin(own()), google: own(), service: Service::GoogleCalendar });
    registry.register(ForAgents { node: google::sheets::SheetsPlugin(own()), google: own(), service: Service::GoogleSheets });
    registry.register(ForAgents { node: google::drive::DrivePlugin(own()), google: own(), service: Service::GoogleDrive });
    registry
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    use super::*;
    use crate::engine::context::ExecutionContext;
    use crate::engine::interpolate::resolve_fields;
    use crate::engine::registry::{Call, NodePlugin};
    use crate::engine::spec::NodeSpec;

    fn ctx() -> ExecutionContext {
        ExecutionContext::new(Arc::new(|key| Err(key.into())), Arc::new(|_| None))
    }

    fn resolve(spec: &NodeSpec, config: Value) -> Result<Value, String> {
        resolve_fields(&spec.fields, &config, &ctx())
    }

    /// Ejecuta un nodo suelto con esta configuración.
    pub async fn execute(plugin: &dyn NodePlugin, config: Value) -> Result<Value, String> {
        let config = resolve(&plugin.spec(), config)?;
        plugin.execute(Call { ctx: &ctx(), node_id: "n", config: &config, tools: None, given: None }).await.map(|o| o.value).map_err(|f| f.message)
    }

    #[test]
    fn descriptions_only_mention_fields_that_exist() {
        let specs = [
            trigger::manual(),
            trigger::schedule(),
            folder::spec(),
            whatsapp::message::spec(),
            http::plugin::spec(),
            mcp::spec(),
            extract::spec(),
            assign::spec(),
            condition::spec(),
            switch::spec(),
            repeat::spec(),
            wait::spec(),
            subflow::spec(),
            script::spec(),
            program::spec(),
            ai::answer::spec(),
            ai::classify::spec(),
            ai::agent::spec(),
            whatsapp::plugin::spec(),
        ];
        for spec in specs.into_iter().chain(google::triggers::KINDS.iter().map(|kind| (kind.spec)())) {
            assert_eq!(spec.mistakes(), Vec::<String>::new());
        }
    }

    #[tokio::test]
    async fn assigned_data_keeps_its_name_and_type() {
        let values = json!([{ "key": "sede", "value": "Norte" }, { "key": "n", "value": 3 }, { "key": "no", "value": "x", "enabled": false }]);
        assert_eq!(execute(&assign::AssignPlugin, json!({ "values": values })).await.unwrap(), json!({ "sede": "Norte", "n": 3 }));
    }

    #[tokio::test]
    async fn waits_the_time_it_is_told() {
        assert_eq!(execute(&wait::WaitPlugin, json!({ "amount": 0.0005, "unit": "minutes" })).await.unwrap(), json!({ "seconds": 0.03 }));
        assert!(execute(&wait::WaitPlugin, json!({ "amount": -1 })).await.is_err());
    }

    #[test]
    fn missing_data_is_explained_with_the_name_of_the_field() {
        assert_eq!(resolve(&http::plugin::spec(), json!({})).unwrap_err(), "Falta «URL»");
        let group = json!({ "sendToGroup": true, "message": "hola", "phoneNumber": "+57" });
        assert_eq!(resolve(&whatsapp::plugin::spec(), group).unwrap_err(), "Falta «Grupo de destino»");
        // Comprobar la sesión no necesita destino ni mensaje.
        assert!(resolve(&whatsapp::plugin::spec(), json!({ "action": "check_session" })).is_ok());

        let wa = resolve(&whatsapp::plugin::spec(), json!({ "phoneNumber": "+57", "message": "hola" })).unwrap();
        let wa: whatsapp::config::WhatsAppNodeConfig = serde_json::from_value(wa).unwrap();
        assert_eq!((wa.session_id.as_str(), wa.message.as_str()), ("default", "hola"));
    }
}
