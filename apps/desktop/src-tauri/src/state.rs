use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::Mutex;
use std::sync::atomic::AtomicBool;

use crate::engine::context::ExecutionContext;
use crate::engine::registry::PluginRegistry;
use crate::services::ai::provider::Provider;
use crate::services::ai::claude_code::ClaudeCode;
use crate::services::ai::Effort;
use crate::services::ai::Ai;
use crate::services::approvals::Approvals;
use crate::services::google::{Google, Service};
use crate::services::mcp::connections::Connections;
use crate::services::oauth::Oauth;
use crate::services::whatsapp_manager::WhatsAppManager;
use crate::storage::config::ConfigService;
use crate::storage::db::Db;
use crate::storage::secrets::Secrets;

/// Zona horaria por defecto cuando el usuario no ha elegido ninguna.
pub const DEFAULT_TIMEZONE: &str = "America/Bogota";

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct NotificationConfig {
    pub desktop_enabled: bool,
    pub on_flow_success: bool,
    pub on_flow_error: bool,
    pub on_session_disconnect: bool,
    pub sound: bool,
    pub quiet_hours: bool,
    /// «HH:MM». Si `quiet_from` es más tarde que `quiet_to`, el silencio cruza la medianoche.
    pub quiet_from: String,
    pub quiet_to: String,
    pub only_when_unfocused: bool,
}

impl Default for NotificationConfig {
    fn default() -> Self {
        Self {
            desktop_enabled: true,
            on_flow_success: true,
            on_flow_error: true,
            on_session_disconnect: true,
            sound: true,
            quiet_hours: false,
            quiet_from: "22:00".into(),
            quiet_to: "07:00".into(),
            only_when_unfocused: true,
        }
    }
}

/// Cuánto permiso pide el asistente de IA.
#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum AiMode {
    /// Lo pide para todo lo que cambia o ejecuta algo.
    Manual,
    /// Cambia el lienzo sin pedirlo; para lo demás, lo pide.
    Edits,
    /// No lo pide para nada.
    Auto,
}

/// El asistente de IA. Las keys no están aquí: van en el llavero (ver `services::ai`).
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct AiConfig {
    pub provider: Provider,
    /// El modelo elegido en cada proveedor.
    pub models: BTreeMap<Provider, String>,
    /// Dónde escucha Ollama o LM Studio.
    pub local_url: String,
    /// Qué puede hacer el asistente sin pedir permiso.
    pub mode: AiMode,
    /// El esfuerzo elegido en cada proveedor que lo admite. Sin él, el de siempre del modelo.
    pub effort: BTreeMap<Provider, Effort>,
}

impl Default for AiConfig {
    fn default() -> Self {
        Self {
            provider: Provider::Anthropic,
            models: BTreeMap::new(),
            local_url: "http://localhost:11434/v1".to_string(),
            mode: AiMode::Manual,
            effort: BTreeMap::new(),
        }
    }
}

/// Las cuentas de Google. Sus permisos y el secreto de la app van en el llavero (ver `services::google`).
#[derive(Debug, Default, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct GoogleConfig {
    /// La app que la persona creó en Google Cloud.
    pub client_id: String,
    pub accounts: Vec<GoogleAccount>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GoogleAccount {
    pub email: String,
    pub services: BTreeSet<Service>,
    /// Google ya no acepta su permiso: hay que conectarla otra vez.
    pub expired: bool,
}

/// Un servidor MCP conectado. Su clave o su permiso van en el llavero (ver `services::mcp::connections`).
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct McpServer {
    /// Con el que lo eligen los nodos.
    pub name: String,
    /// Vacío si se lanza con una orden.
    pub url: String,
    pub access: McpAccess,
    /// La orden que lo lanza en este equipo, si es de los que se lanzan así.
    #[serde(default)]
    pub command: String,
    /// Los nombres de sus variables de entorno. Los valores van en el llavero.
    #[serde(default)]
    pub env: Vec<String>,
    /// Dónde va la clave, si tiene.
    #[serde(default)]
    pub header: String,
    /// Lo que la persona decidió sobre cada herramienta. Las demás, según lo que diga el servidor.
    #[serde(default)]
    pub tools: BTreeMap<String, McpPermission>,
    /// Ya no acepta la clave o el permiso: hay que conectarlo otra vez.
    #[serde(default)]
    pub expired: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum McpAccess {
    Open,
    Key,
    /// Con una cuenta, en el navegador.
    Login,
    /// Un programa de este equipo que Flux lanza con `command` y con el que habla por su entrada y su salida.
    Command,
}

#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum McpPermission {
    Allow,
    /// Un agente pide permiso antes.
    Ask,
    Block,
}

/// Un acceso de OAuth 2.0. Su secreto y su permiso van en el llavero (ver `services::oauth`).
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct OauthAccess {
    /// Con el que lo eligen los nodos.
    pub name: String,
    pub flow: OauthFlow,
    /// La página donde la persona da permiso.
    pub auth_url: String,
    pub token_url: String,
    /// Vacía: la misma del token.
    pub refresh_url: String,
    pub client_id: String,
    pub scope: String,
    pub send: OauthSend,
    /// El navegador vuelve a `localhost` y no a `127.0.0.1`: hay servicios que solo admiten uno.
    pub localhost: bool,
    pub port: u16,
    /// Parámetros propios del servicio: `audience=…&prompt=…`.
    pub extra: String,
    /// Flux puede pedir otro token sin la persona. Lo pone Flux.
    #[serde(default)]
    pub renews: bool,
    /// Ya no da permiso: hay que conectarlo otra vez.
    #[serde(default)]
    pub expired: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum OauthFlow {
    /// La persona entra en el navegador.
    User,
    /// De servidor a servidor, con el ID y el secreto.
    Server,
}

/// Dónde van el ID y el secreto al pedir un token.
#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum OauthSend {
    /// En `Authorization: Basic`.
    Header,
    Body,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GlobalVariable {
    pub key: String,
    /// Vacío si es secreta: su valor está en el llavero del sistema (ver `Secrets`).
    pub value: String,
    pub secret: bool,
}

/// Configuración global de la app. **Única fuente de verdad**: vive en Rust
/// (`ConfigService`) y el frontend solo la lee / la modifica con `cmd_patch_config`.
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub is_first_time: bool,
    pub user_name: String,
    pub avatar_path: String,
    /// Mantener la app viva en el System Tray al cerrar la ventana.
    pub run_in_background: bool,
    /// Iniciar Flux automáticamente con el sistema (necesario para que los crons corran).
    pub autostart: bool,
    /// Zona horaria IANA por defecto para triggers cron (ej. "America/Bogota").
    pub timezone: String,
    pub notifications: NotificationConfig,
    pub variables: Vec<GlobalVariable>,
    pub workspaces: Vec<String>,
    /// La versión con la que se abrió Flux por última vez: si cambia, se enseñan sus notas.
    pub last_version: String,
    pub ai: AiConfig,
    pub google: GoogleConfig,
    pub mcp: Vec<McpServer>,
    pub oauth: Vec<OauthAccess>,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            is_first_time: true,
            user_name: String::new(),
            avatar_path: String::new(),
            run_in_background: true,
            autostart: true,
            timezone: DEFAULT_TIMEZONE.to_string(),
            notifications: NotificationConfig::default(),
            variables: Vec::new(),
            workspaces: Vec::new(),
            last_version: String::new(),
            ai: AiConfig::default(),
            google: GoogleConfig::default(),
            mcp: Vec::new(),
            oauth: Vec::new(),
        }
    }
}

impl AppConfig {
    /// Es la primera vez que se abre `version` y antes hubo otra. Las anteriores a la 3.1 no guardaban la suya:
    /// se distinguen de una instalación nueva porque ya pasaron el onboarding.
    pub fn just_updated(&self, version: &str) -> bool {
        self.last_version != version && !(self.last_version.is_empty() && self.is_first_time)
    }
}

/// Cambios parciales que el frontend puede aplicar a la config. Los workspaces y las
/// variables NO están aquí a propósito: tienen sus propios comandos y el frontend nunca
/// debe poder sobrescribirlos en bloque.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ConfigPatch {
    pub is_first_time: Option<bool>,
    pub user_name: Option<String>,
    pub avatar_path: Option<String>,
    pub run_in_background: Option<bool>,
    pub autostart: Option<bool>,
    pub timezone: Option<String>,
    pub notifications: Option<NotificationConfig>,
    pub last_version: Option<String>,
    pub ai: Option<AiConfig>,
}

/// Estado del arranque (splashscreen).
pub struct StartupState {
    /// La app se lanzó con `--minimized` (autostart) y no acaba de actualizarse: no mostrar la ventana principal.
    pub start_minimized: bool,
    /// Ya se hizo la transición splash → main (evita re-mostrar la ventana tarde).
    pub done: AtomicBool,
}

pub struct AppState {
    pub wa_manager: Arc<WhatsAppManager>,
    pub config: Arc<ConfigService>,
    pub secrets: Secrets,
    pub ai: Ai,
    pub claude_code: ClaudeCode,
    pub google: Arc<Google>,
    pub mcp: Arc<Connections>,
    pub oauth: Arc<Oauth>,
    pub webhooks: Arc<crate::services::webhooks::Webhooks>,
    /// Lo que un agente espera que la persona apruebe.
    pub approvals: Approvals,
    /// SQLite: índice de workflows e historial de ejecuciones.
    pub db: Arc<Db>,
    pub library: crate::storage::library::Library,
    pub scheduler: Arc<crate::services::scheduler::SchedulerService>,
    pub registry: Arc<PluginRegistry>,
    /// Las ejecuciones en curso, las lance quien las lance.
    pub turns: Arc<crate::core::turns::Turns>,
    /// Resultados y cookies de la última ejecución de cada flujo, para probar un nodo suelto.
    pub last_contexts: Mutex<HashMap<String, Arc<ExecutionContext>>>,
    /// Lo que se recorta para enseñarlo, entero.
    pub wholes: crate::core::wholes::Wholes,
    /// Pruebas de un nodo en curso, por id de nodo.
    pub tests: Mutex<HashMap<String, tokio::task::AbortHandle>>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn just_updated_only_when_there_was_another_version() {
        let just_updated = |last_version: &str, is_first_time| {
            AppConfig { last_version: last_version.into(), is_first_time, ..Default::default() }.just_updated("4.1.0")
        };
        assert!(just_updated("4.0.1", false));
        assert!(just_updated("4.0.1", true), "se actualizó sin terminar el onboarding");
        assert!(just_updated("", false), "viene de una versión que no guardaba la suya");
        assert!(!just_updated("", true), "instalación nueva");
        assert!(!just_updated("4.1.0", false));
    }
}
