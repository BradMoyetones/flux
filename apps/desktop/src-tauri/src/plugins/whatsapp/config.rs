use serde::{Deserialize, Serialize};

pub const DEFAULT_ACCOUNT: &str = "default";

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WhatsAppNodeConfig {
    pub action: WhatsAppAction,

    /// Cuenta de WhatsApp (ver `WhatsAppManager`). Si falta, "default".
    pub session_id: Option<String>,

    // ──── Envío (todos los textos admiten interpolación) ────
    pub send_to_group: Option<bool>,
    /// Número de destino con código de país (ej: "+573001234567").
    pub phone_number: Option<String>,
    /// ID del grupo de destino.
    pub group_id: Option<String>,
    pub message: Option<String>,
    /// Ruta a un archivo para enviar como adjunto.
    pub media_path: Option<String>,
    pub media_caption: Option<String>,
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
