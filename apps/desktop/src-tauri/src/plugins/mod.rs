pub mod http;
pub mod whatsapp;

use std::sync::Arc;

use tauri::AppHandle;

use crate::engine::registry::PluginRegistry;
use crate::services::whatsapp_manager::WhatsAppManager;

/// Nodos disponibles, en el orden en que aparecen en el editor. Un nodo nuevo se añade
/// aquí y en el test de abajo; la interfaz lo dibuja a partir de su descripción.
pub fn build_registry(app: &AppHandle, wa: &Arc<WhatsAppManager>) -> PluginRegistry {
    let mut registry = PluginRegistry::default();
    registry.register(http::plugin::HttpPlugin);
    registry.register(whatsapp::plugin::WhatsAppPlugin { app: app.clone(), wa: Arc::clone(wa) });
    registry
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    use super::*;
    use crate::engine::{context::ExecutionContext, interpolate::resolve_config, spec::NodeSpec};

    fn resolve(spec: &NodeSpec, config: Value) -> Result<Value, String> {
        resolve_config(spec, &config, &ExecutionContext::new(Arc::new(|key| Err(key.into()))))
    }

    #[test]
    fn descriptions_only_mention_fields_that_exist() {
        for spec in [http::plugin::spec(), whatsapp::plugin::spec()] {
            assert_eq!(spec.mistakes(), Vec::<String>::new());
        }
    }

    #[test]
    fn a_node_with_only_the_required_fields_is_complete() {
        let http = resolve(&http::plugin::spec(), json!({ "url": "https://a.test" })).unwrap();
        let http: http::config::HttpNodeConfig = serde_json::from_value(http).unwrap();
        assert_eq!((http.timeout_ms, http.max_redirects, http.follow_redirects), (30_000, 10, true));
        assert!(http.body.is_none(), "un GET no lleva cuerpo");

        let wa = resolve(&whatsapp::plugin::spec(), json!({ "phoneNumber": "+57", "message": "hola" })).unwrap();
        let wa: whatsapp::config::WhatsAppNodeConfig = serde_json::from_value(wa).unwrap();
        assert_eq!((wa.session_id.as_str(), wa.message.as_str()), ("default", "hola"));
    }

    #[test]
    fn missing_data_is_explained_with_the_name_of_the_field() {
        assert_eq!(resolve(&http::plugin::spec(), json!({})).unwrap_err(), "Falta «URL»");
        let group = json!({ "sendToGroup": true, "message": "hola", "phoneNumber": "+57" });
        assert_eq!(resolve(&whatsapp::plugin::spec(), group).unwrap_err(), "Falta «Grupo de destino»");
        // Comprobar la sesión no necesita destino ni mensaje.
        assert!(resolve(&whatsapp::plugin::spec(), json!({ "action": "check_session" })).is_ok());
    }
}
