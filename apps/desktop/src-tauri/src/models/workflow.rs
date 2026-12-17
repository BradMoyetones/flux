use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Serialize, Deserialize, Clone, Default, PartialEq)]
pub struct WorkflowMetadata {
    pub last_execution: Option<String>,
    pub total_executions: u64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Workflow {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub path: Option<String>,
    #[serde(default)]
    pub metadata: Option<WorkflowMetadata>,
    pub trigger: Trigger,
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Trigger {
    Manual {
        #[serde(default)]
        config: Option<Value>, // for backwards compatibility
    },
    Cron {
        expression: String,
        timezone: Option<String>,
        starts_at: Option<String>,
        expires_at: Option<String>,
        max_runs: Option<u64>,
    },
    Webhook {
        path: String,
        method: Option<String>,
    },
}

impl Default for Trigger {
    fn default() -> Self {
        Trigger::Manual { config: None }
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct XYPosition {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Node {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(rename = "type")]
    pub node_type: String, // e.g., "http", "whatsapp", "excel"
    pub label: String,
    pub config: Value,
    pub position: Option<XYPosition>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Edge {
    pub id: String,
    pub source: String, // source Node ID
    pub target: String, // target Node ID
    // El front usa camelCase. El alias lee los `.flux` guardados antes de este cambio.
    #[serde(rename = "sourceHandle", alias = "source_handle")]
    pub source_handle: Option<String>,
    #[serde(rename = "targetHandle", alias = "target_handle")]
    pub target_handle: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edge_handles_survive_a_round_trip() {
        let edge: Edge = serde_json::from_str(
            r#"{"id":"e","source":"a","target":"b","sourceHandle":"true","targetHandle":"in"}"#,
        )
        .unwrap();
        let saved = serde_json::to_value(&edge).unwrap();
        assert_eq!(saved["sourceHandle"], "true");
        assert_eq!(saved["targetHandle"], "in");
    }

    #[test]
    fn edges_saved_by_older_versions_still_load() {
        let edge: Edge = serde_json::from_str(
            r#"{"id":"e","source":"a","target":"b","source_handle":"true","target_handle":null}"#,
        )
        .unwrap();
        assert_eq!(edge.source_handle.as_deref(), Some("true"));
        assert_eq!(edge.target_handle, None);
    }
}
