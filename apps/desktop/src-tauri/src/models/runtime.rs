use serde::Serialize;

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum NodeStatus {
    Pending,
    Running,
    Success,
    Error,
    /// El usuario detuvo la ejecución mientras el nodo estaba pendiente o corriendo.
    Cancelled,
    /// No se ejecutó porque un nodo del que depende falló.
    Skipped,
}

impl NodeStatus {
    /// Como se guarda en el historial.
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Running => "running",
            Self::Success => "success",
            Self::Error => "error",
            Self::Cancelled => "cancelled",
            Self::Skipped => "skipped",
        }
    }
}

#[derive(Debug, Serialize, Clone)]
pub struct NodeExecutionEvent {
    pub workflow_id: String,
    /// `None` si se está probando el nodo suelto.
    pub run_id: Option<String>,
    pub node_id: String,
    pub status: NodeStatus,
    pub input: Option<serde_json::Value>,
    pub output: Option<serde_json::Value>,
    pub error: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
pub struct NodeProgressEvent {
    pub workflow_id: String,
    pub run_id: String,
    pub node_id: String,
    pub done: usize,
    pub total: usize,
}

#[derive(Debug, Serialize, Clone)]
pub struct WorkflowExecutionEvent {
    pub workflow_id: String,
    pub run_id: String,
    pub status: NodeStatus,
    /// El disparador por el que empezó, si no se ejecuta entero.
    pub from: Option<String>,
    /// Quedan otras ejecuciones del mismo flujo en marcha o en espera.
    pub others: bool,
}
