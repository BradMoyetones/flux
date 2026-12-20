//! Repite lo que cuelga de él por cada elemento de una lista. Aquí solo se lee la lista: las
//! vueltas las da el motor (`engine::repeat`).

use async_trait::async_trait;
use serde_json::{json, Value};

use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Field, NodeSpec, Port, DONE, EACH, LOGIC};

pub struct RepeatPlugin;

const MAX_ITEMS: usize = 10_000;

pub fn spec() -> NodeSpec {
    NodeSpec {
        node_type: "repeat",
        label: "Repetir por cada",
        description: "Hace lo mismo con cada elemento de una lista.",
        icon: "Repeat",
        color: "#8b5cf6",
        category: LOGIC,
        summary: &["items"],
        outputs: &[Port { id: EACH, label: "Cada uno" }, Port { id: DONE, label: "Al terminar" }],
        repeats: true,
        fields: vec![
            Field::multiline("items", "Lista")
                .required()
                .placeholder("{{http_1.data.body.clientes}}")
                .help("Una lista de otro nodo, o un elemento por línea. En cada vuelta, {{nodo.item}} es el elemento y {{nodo.number}} su número."),
            Field::number("parallel", "A la vez", 1)
                .help("Cuántas vueltas corren al mismo tiempo, hasta 10. Con 1 van en orden, de una en una.")
                .section("Vueltas"),
            Field::select(
                "onItemError",
                "Si falla una vuelta",
                &[("stop", "No empezar más y dar el nodo por fallido"), ("continue", "Seguir con las demás")],
            )
            .help("Las que fallan quedan en {{nodo.errors}} y su hueco en {{nodo.results}} va vacío."),
        ],
        ..Default::default()
    }
}

#[async_trait]
impl NodePlugin for RepeatPlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    async fn execute(&self, Call { config, .. }: Call<'_>) -> Result<Output, Failure> {
        let items = read_list(config["items"].as_str().unwrap_or_default()).map_err(Failure::permanent)?;
        if items.len() > MAX_ITEMS {
            return Err(Failure::permanent(format!("La lista tiene {} elementos y el máximo es {MAX_ITEMS}", items.len())));
        }
        Ok(json!({ "items": items }).into())
    }
}

fn read_list(text: &str) -> Result<Vec<Value>, String> {
    match serde_json::from_str(text) {
        Ok(Value::Array(items)) => Ok(items),
        Ok(Value::Object(fields)) => {
            let lists: Vec<_> = fields.iter().filter(|(_, v)| v.is_array()).map(|(key, _)| format!("«{key}»")).collect();
            Err(match lists.len() {
                0 => "Eso es un solo objeto, no una lista".into(),
                _ => format!("Eso es un objeto, no una lista. Dentro lleva {}: añádelo al final de la expresión", lists.join(" y ")),
            })
        }
        _ => Ok(text.lines().map(str::trim).filter(|line| !line.is_empty()).map(Value::from).collect()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_list_from_a_node_or_written_by_hand() {
        assert_eq!(read_list(r#"[1, {"a": 2}]"#).unwrap(), [json!(1), json!({ "a": 2 })]);
        assert_eq!(read_list("Ana\n\n 3001112233 \r\nLuis").unwrap(), [json!("Ana"), json!("3001112233"), json!("Luis")]);
        assert!(read_list("[]").unwrap().is_empty());
        let error = read_list(r#"{"total": 2, "clientes": []}"#).unwrap_err();
        assert!(error.contains("«clientes»") && !error.contains("total"), "{error}");
    }
}
