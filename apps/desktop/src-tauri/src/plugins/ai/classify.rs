//! Sigue por un camino distinto según de qué trata un texto: lo decide un modelo.

use async_trait::async_trait;
use serde_json::{json, Value};
use tauri::AppHandle;

use super::{ask, model_fields, prompt, system};
use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Field, NodeSpec, Port, AI};
use crate::services::ai::ask::Question;

pub struct ClassifyPlugin {
    pub app: AppHandle,
}

const OTHER: &str = "other";
/// Lo que responde el modelo cuando no encaja ninguna.
const NONE: &str = "none";

pub fn spec() -> NodeSpec {
    let mut fields = vec![
        Field::multiline("text", "Qué clasificar")
            .placeholder("{{message_1.text}}")
            .help("Si llega vacío, sigue por «Otro» sin preguntar al modelo."),
        Field::cases("cases", "Categorías")
            .help("Cada una es una salida del nodo. Si no encaja ninguna, sigue por «Otro»."),
        Field::multiline("instruction", "Qué tener en cuenta")
            .placeholder("«Queja» es solo si ya hay un pedido")
            .help("Opcional, para las categorías que no se entienden solo con el nombre."),
    ];
    fields.extend(model_fields());
    NodeSpec {
        node_type: "classify",
        label: "Clasificar",
        description: "Un modelo de IA lee un texto y elige por qué camino sigue el flujo.",
        icon: "Tags",
        color: "#d946ef",
        category: AI,
        summary: &["text"],
        outputs: &[Port { id: OTHER, label: "Otro" }],
        outputs_from: Some("cases"),
        external: true,
        fields,
        ..Default::default()
    }
}

#[derive(Debug, PartialEq)]
struct Category {
    id: String,
    name: String,
}

/// Las que tienen nombre. De dos iguales cuenta la primera.
fn categories(cases: &Value) -> Vec<Category> {
    let mut found: Vec<Category> = Vec::new();
    for case in cases.as_array().into_iter().flatten() {
        let text = |key: &str| case[key].as_str().unwrap_or_default().trim().to_string();
        let category = Category { id: text("id"), name: text("value") };
        if !category.name.is_empty() && !found.iter().any(|other| same(&other.name, &category.name)) {
            found.push(category);
        }
    }
    found
}

/// Ni con esquema se garantiza que el modelo respete las mayúsculas.
fn same(a: &str, b: &str) -> bool {
    a.trim().to_lowercase() == b.trim().to_lowercase()
}

fn question(categories: &[Category], instruction: &str, text: &str) -> Question {
    let names: Vec<&str> = categories.iter().map(|c| c.name.as_str()).chain([NONE]).collect();
    let list: String = categories.iter().map(|c| format!("- {}\n", c.name)).collect();
    Question {
        system: system(&format!(
            "Choose the category the data belongs to, by what it means and not by the words it shares with the name. \
             If none clearly fits, answer \"{NONE}\". In \"reason\", say why in one short sentence, in the language of the categories."
        )),
        prompt: prompt(format!("Categories:\n{list}\n{instruction}").trim(), text),
        schema: Some(json!({
            "type": "object",
            "properties": { "category": { "type": "string", "enum": names }, "reason": { "type": "string" } },
            "required": ["category", "reason"],
            "additionalProperties": false,
        })),
    }
}

/// Por dónde sigue el flujo. Una categoría inventada es un fallo: mandarla a «Otro» lo escondería.
fn route(categories: &[Category], answer: &Value) -> Result<Output, String> {
    let chosen = answer["category"].as_str().unwrap_or_default();
    let category = categories.iter().find(|c| same(&c.name, chosen));
    if category.is_none() && !same(chosen, NONE) {
        return Err(format!("El modelo eligió una categoría que no existe: '{chosen}'. Prueba otra vez o con otro modelo"));
    }
    Ok(output(category, answer["reason"].as_str().unwrap_or_default()))
}

fn output(category: Option<&Category>, reason: &str) -> Output {
    let result = json!({ "category": category.map(|c| &c.name), "reason": reason });
    Output { port: Some(category.map_or(OTHER.into(), |c| c.id.clone())), ..result.into() }
}

#[async_trait]
impl NodePlugin for ClassifyPlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    /// Preguntar a un modelo cuesta, pero no cambia nada.
    fn acts(&self, _config: &Value) -> bool {
        false
    }

    async fn execute(&self, Call { config, .. }: Call<'_>) -> Result<Output, Failure> {
        let field = |key: &str| config[key].as_str().unwrap_or_default();
        let categories = categories(&config["cases"]);
        if categories.is_empty() {
            return Err(Failure::permanent("Escribe al menos una categoría"));
        }
        // Un mensaje que solo trae una foto llega sin texto.
        if field("text").trim().is_empty() {
            return Ok(output(None, "No había texto que clasificar"));
        }
        let answer = ask(&self.app, config, question(&categories, field("instruction"), field("text"))).await?;
        Ok(route(&categories, &answer)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_answer_picks_the_output_of_its_category_or_the_other_one() {
        let cases = json!([{ "id": "1", "value": "Queja" }, { "id": "2", "value": " " }, { "id": "4", "value": " Pregunta de Precio " }, { "id": "5", "value": "queja" }]);
        let categories = categories(&cases);
        assert_eq!(categories.len(), 2);
        let schema = question(&categories, "", "hola").schema.unwrap();
        assert_eq!(schema["properties"]["category"]["enum"], json!(["Queja", "Pregunta de Precio", "none"]));

        let port = |answer: &str| route(&categories, &json!({ "category": answer, "reason": "r" })).map(|o| (o.port.unwrap(), o.value["category"].clone()));
        assert_eq!(port("queja").unwrap(), ("1".into(), json!("Queja")));
        assert_eq!(port("Pregunta de precio").unwrap(), ("4".into(), json!("Pregunta de Precio")));
        assert_eq!(port("none").unwrap(), (OTHER.into(), Value::Null));
        assert!(port("Saludo").is_err() && port("").is_err());
    }
}
