use serde::ser::SerializeStruct;
use serde::Serialize;
use thiserror::Error;

#[derive(Error, Debug)]
pub enum AppError {
    #[error("{0}")]
    InvalidConfig(String),

    #[error("WhatsApp: {0}")]
    WhatsApp(String),

    #[error("Programación: {0}")]
    Scheduler(String),

    #[error("{0}")]
    Storage(String),

    #[error("Proceso de WhatsApp: {0}")]
    Sidecar(String),

    #[error("El flujo ya se está ejecutando: {0}")]
    AlreadyRunning(String),

    #[error("Ya hay {1} ejecuciones de «{0}» entre las que corren y las que esperan")]
    TooManyRuns(String, usize),

    #[error("{0}")]
    Ai(String),

    #[error("{0}")]
    /// Con Google o con un servidor MCP.
    Connection(String),

    #[error("Error interno: {0}")]
    Internal(String),
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        let mut state = serializer.serialize_struct("AppError", 3)?;
        
        let (code, category) = match self {
            AppError::InvalidConfig(_) => ("INVALID_CONFIG", "config"),
            AppError::WhatsApp(_) => ("WHATSAPP", "sidecar"),
            AppError::Scheduler(_) => ("SCHEDULER", "scheduler"),
            AppError::Storage(_) => ("STORAGE", "storage"),
            AppError::Sidecar(_) => ("SIDECAR", "sidecar"),
            AppError::AlreadyRunning(_) => ("ALREADY_RUNNING", "execution"),
            AppError::TooManyRuns(..) => ("TOO_MANY_RUNS", "execution"),
            AppError::Ai(_) => ("AI", "ai"),
            AppError::Connection(_) => ("CONNECTION", "connection"),
            AppError::Internal(_) => ("INTERNAL", "system"),
        };

        state.serialize_field("code", code)?;
        state.serialize_field("category", category)?;
        state.serialize_field("message", &self.to_string())?;
        state.end()
    }
}

// Conversiones para poder usar `?` en vez de `.map_err(|e| AppError::…(e.to_string()))`.
impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        AppError::Storage(e.to_string())
    }
}

impl From<serde_json::Error> for AppError {
    fn from(e: serde_json::Error) -> Self {
        AppError::InvalidConfig(e.to_string())
    }
}

impl From<rusqlite::Error> for AppError {
    fn from(e: rusqlite::Error) -> Self {
        AppError::Storage(format!("Base de datos: {e}"))
    }
}

impl From<tauri::Error> for AppError {
    fn from(e: tauri::Error) -> Self {
        AppError::Internal(e.to_string())
    }
}
