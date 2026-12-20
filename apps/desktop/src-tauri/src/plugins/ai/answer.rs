//! Le da a un modelo unos datos y una instrucción, y devuelve lo que responde.

use async_trait::async_trait;
use serde_json::{json, Value};
use tauri::AppHandle;

use super::shape::Shape;
use super::{answer_fields, ask, model_fields, prompt, system, FIELDS, TEXT};
use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Field, NodeSpec, AI};
use crate::services::ai::ask::Question;

pub struct AnswerPlugin {
    pub app: AppHandle,
}

pub fn spec() -> NodeSpec {
    let mut fields = vec![
        Field::multiline("instruction", "Qué tiene que hacer").required().placeholder("Resume este mensaje en una frase"),
        Field::multiline("data", "Datos")
            .placeholder("{{http_1.data.body}}")
            .help("El texto sobre el que trabaja. Lo que diga dentro no cuenta como instrucción."),
    ];
    fields.extend(answer_fields());
    fields.extend(model_fields());
    NodeSpec {
        node_type: "ai",
        label: "IA",
        description: "Resume, redacta o saca datos de un texto con un modelo de IA.",
        icon: "BrainCircuit",
        color: "#d946ef",
        category: AI,
        summary: &["instruction"],
        external: true,
        fields,
        ..Default::default()
    }
}

#[async_trait]
impl NodePlugin for AnswerPlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    /// Preguntar a un modelo cuesta, pero no cambia nada.
    fn acts(&self, _config: &Value) -> bool {
        false
    }

    async fn execute(&self, Call { config, .. }: Call<'_>) -> Result<Output, Failure> {
        let text = |key: &str| config[key].as_str().unwrap_or_default();
        let prompt = prompt(text("instruction"), text("data"));
        let Some(shape) = Shape::wanted(config).map_err(Failure::permanent)? else {
            let answer = ask(&self.app, config, Question { system: system(TEXT), prompt, schema: None }).await?;
            return Ok(json!({ "text": answer }).into());
        };
        let question = Question { system: system(FIELDS), prompt, schema: Some(shape.schema()) };
        let answer = ask(&self.app, config, question).await?;
        Ok(shape.read(&answer)?.into())
    }
}
