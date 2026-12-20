//! Los proveedores de IA: a dónde se puede llamar con cada uno y cómo se autentica.

use reqwest::Url;
use serde::{Deserialize, Serialize};

use crate::errors::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Provider {
    Anthropic,
    Openrouter,
    Gemini,
    /// Ollama o LM Studio, en la URL que elija el usuario.
    Local,
    /// El `claude` instalado, con la sesión de la persona. No pasa por el proxy (ver `claude_code`).
    ClaudeCode,
}

impl Provider {
    /// Su nombre dentro del llavero.
    pub fn id(self) -> &'static str {
        match self {
            Provider::Anthropic => "anthropic",
            Provider::Openrouter => "openrouter",
            Provider::Gemini => "gemini",
            Provider::Local => "local",
            Provider::ClaudeCode => "claude-code",
        }
    }

    /// Su nombre en los mensajes.
    pub fn name(self) -> &'static str {
        match self {
            Provider::Anthropic => "Anthropic",
            Provider::Openrouter => "OpenRouter",
            Provider::Gemini => "Google Gemini",
            Provider::Local => "el modelo local",
            Provider::ClaudeCode => "Claude Code",
        }
    }

    /// El que se usa sin haber elegido ninguno. Como el primero de `PROVIDERS` en `ai/core/providers.ts`.
    pub fn default_model(self) -> Option<&'static str> {
        match self {
            Provider::Anthropic => Some("claude-opus-5-5"),
            Provider::Openrouter => Some("z-ai/glm-5.3:free"),
            Provider::Gemini => Some("gemini-4-hydrogen"),
            Provider::Local | Provider::ClaudeCode => None,
        }
    }

    /// Lo que debe tener delante toda URL a la que se llame. `local_url` solo vale para `Local`.
    fn base(self, local_url: &str) -> Result<Url, AppError> {
        let base = match self {
            Provider::Anthropic => "https://api.anthropic.com/",
            Provider::Openrouter => "https://openrouter.ai/api/",
            Provider::Gemini => "https://generativelanguage.googleapis.com/",
            Provider::Local => local_url,
            Provider::ClaudeCode => return Err(AppError::InvalidConfig("Claude Code no hace llamadas directas".into())),
        };
        Url::parse(base).map_err(|_| AppError::InvalidConfig(format!("La URL del modelo local no es válida: '{base}'")))
    }

    /// La URL, si es de este proveedor. Así la key nunca sale hacia otro sitio.
    pub fn check_url(self, url: &str, local_url: &str) -> Result<Url, AppError> {
        let base = self.base(local_url)?;
        let target = Url::parse(url).map_err(|_| AppError::InvalidConfig(format!("URL no válida: '{url}'")))?;
        let prefix = base.path().trim_end_matches('/');
        let path = target.path();
        let inside = path == prefix || path.starts_with(&format!("{prefix}/"));
        if target.origin() == base.origin() && inside {
            Ok(target)
        } else {
            Err(AppError::InvalidConfig(format!("{url} no es una dirección de {}", self.name())))
        }
    }

    /// La cabecera que lleva la key.
    pub fn auth_header(self, key: &str) -> (&'static str, String) {
        match self {
            Provider::Anthropic => ("x-api-key", key.to_string()),
            _ => ("authorization", format!("Bearer {key}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_provider_hosts_get_the_key() {
        let local = "http://localhost:11434/v1";
        assert!(Provider::Anthropic.check_url("https://api.anthropic.com/v1/messages", local).is_ok());
        assert!(Provider::Anthropic.check_url("https://api.anthropic.com.evil.dev/v1/messages", local).is_err());
        assert!(Provider::Anthropic.check_url("http://api.anthropic.com/v1/messages", local).is_err());
        assert!(Provider::Openrouter.check_url("https://openrouter.ai/api/v1/chat/completions", local).is_ok());
        assert!(Provider::Openrouter.check_url("https://openrouter.ai/other", local).is_err());
        assert!(Provider::Openrouter.check_url("https://openrouter.ai/apiary", local).is_err());
        assert!(Provider::Gemini.check_url("https://generativelanguage.googleapis.com/v1beta/openai/models", local).is_ok());
        assert!(Provider::Local.check_url("http://localhost:11434/v1/chat/completions", local).is_ok());
        assert!(Provider::Local.check_url("http://localhost:1234/v1/models", local).is_err());
        assert!(Provider::Local.check_url("http://localhost:11434/v1", "no es una url").is_err());
    }
}
