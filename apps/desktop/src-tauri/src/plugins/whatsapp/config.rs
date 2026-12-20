use serde::{Deserialize, Serialize};

use crate::engine::spec::Connector;

pub const DEFAULT_ACCOUNT: &str = "default";
pub const CONNECTOR: Connector = Connector { id: "whatsapp", account: "sessionId" };

/// Los campos que no se aplican a la acción elegida llegan vacíos (ver `plugin::spec`).
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WhatsAppNodeConfig {
    pub action: WhatsAppAction,

    /// Cuenta de WhatsApp (ver `WhatsAppManager`).
    pub session_id: String,

    // ──── Envío ────
    /// ID del grupo de destino.
    #[serde(default)]
    pub group_id: String,
    /// Número de destino con código de país (ej: "+573001234567").
    #[serde(default)]
    pub phone_number: String,
    #[serde(default)]
    pub message: String,
    /// Ruta a un archivo para enviar como adjunto.
    #[serde(default)]
    pub media_path: String,
    #[serde(default)]
    pub media_caption: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "snake_case")]
pub enum WhatsAppAction {
    SendMessage,
    SendMedia,
    CheckSession,
    // Ya no se ofrecen al crear un nodo; siguen funcionando en los flujos que las usan.
    GetContacts,
    GetGroupInfo,
}
