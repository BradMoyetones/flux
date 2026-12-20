//! Le da a un modelo unos datos y una instrucción, y devuelve lo que responde.

use async_trait::async_trait;
use serde_json::{json, Value};
use tauri::AppHandle;

use super::shape::Shape;
use super::{ask, model_fields, prompt, system};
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
        Field::select("format", "Responde con", &[("text", "Un texto"), ("fields", "Datos sueltos")])
            .help("Si es un texto, queda en {{nodo.text}}."),
        Field::shape("shape", "Qué devuelve")
            .when("format", ["fields"])
            .help("Cada dato queda en {{nodo.su_nombre}}, vacío si no lo encuentra."),
        Field::toggle("many", "Devolver una lista", false)
            .when("format", ["fields"])
            .help("Esos datos por cada cosa que encuentre, en {{nodo.items}}. Sirve para «Repetir por cada»."),
    ];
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

const TEXT: &str = "Do what the instruction says and answer only with the result: no greeting, no explanation, no questions. \
    Plain text, without Markdown, unless asked. Write in the language of the instruction unless it asks for another.";
const FIELDS: &str = "Do what the instruction says and fill in the fields. Use null for what cannot be known: never make it up. \
    Write texts in the language of the instruction unless it asks for another, and copy names and figures as they are.";

#[async_trait]
impl NodePlugin for AnswerPlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    async fn execute(&self, Call { config, .. }: Call<'_>) -> Result<Output, Failure> {
        let text = |key: &str| config[key].as_str().unwrap_or_default();
        let prompt = prompt(text("instruction"), text("data"));
        if text("format") != "fields" {
            let question = Question { system: system(TEXT), prompt, schema: None };
            let answer: Value = ask(&self.app, config, question).await?;
            return Ok(json!({ "text": answer }).into());
        }
        let shape = Shape::new(&config["shape"], config["many"] == true).map_err(Failure::permanent)?;
        let question = Question { system: system(FIELDS), prompt, schema: Some(shape.schema()) };
        let answer = ask(&self.app, config, question).await?;
        Ok(shape.read(&answer)?.into())
    }
}
