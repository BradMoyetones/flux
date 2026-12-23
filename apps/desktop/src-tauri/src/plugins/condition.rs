//! Sigue por un camino u otro según un valor.

use async_trait::async_trait;
use serde_json::{json, Value};

use crate::engine::interpolate::to_text;
use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Field, NodeSpec, Port, LOGIC};

pub struct ConditionPlugin;

const YES: &str = "true";
const NO: &str = "false";

pub fn spec() -> NodeSpec {
    NodeSpec {
        node_type: "if",
        label: "Si / si no",
        description: "Sigue por un camino si se cumple una condición y por otro si no.",
        icon: "Split",
        color: "#8b5cf6",
        category: LOGIC,
        summary: &["left", "operator", "right"],
        outputs: &[Port { id: YES, label: "Sí" }, Port { id: NO, label: "No" }],
        fields: vec![
            Field::text("left", "Valor").example("{{extract_1.data.value}}"),
            Field::select(
                "operator",
                "Condición",
                &[
                    ("equals", "es igual a"),
                    ("differs", "es distinto de"),
                    ("greater", "es mayor que"),
                    ("greaterOrEqual", "es mayor o igual que"),
                    ("less", "es menor que"),
                    ("lessOrEqual", "es menor o igual que"),
                    ("contains", "contiene"),
                    ("lacks", "no contiene"),
                    ("empty", "está vacío"),
                    ("filled", "no está vacío"),
                    ("changed", "ha cambiado"),
                ],
            )
            .help("«Ha cambiado» compara con la última vez que el flujo terminó bien. La primera vez cuenta como cambio."),
            Field::text("right", "Comparar con").unless("operator", ["empty", "filled", "changed"]),
        ],
        ..Default::default()
    }
}

#[async_trait]
impl NodePlugin for ConditionPlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    async fn execute(&self, Call { ctx, node_id, config, .. }: Call<'_>) -> Result<Output, Failure> {
        let (left, right) = (config["left"].as_str().unwrap_or_default(), config["right"].as_str().unwrap_or_default());
        let output = |result: bool| json!({ "result": result, "value": left });
        let result = match config["operator"].as_str().unwrap_or_default() {
            // Lo guardado pasó por `for_display`: hay que comparar lo mismo.
            "changed" if ctx.is_round() => {
                return Err(Failure::permanent("«Ha cambiado» no se puede usar dentro de una repetición: compara con la ejecución anterior, que pudo tener otra lista"));
            }
            "changed" => {
                let now = ctx.for_display(&output(true)).value;
                let text = |output: &Value| to_text(&output["value"]);
                ctx.previous(node_id).is_none_or(|before| !equal(&text(&before), &text(&now)))
            }
            operator => compare(left, operator, right).map_err(Failure::permanent)?,
        };
        Ok(Output { port: Some(if result { YES } else { NO }.into()), ..output(result).into() })
    }
}

fn parsed(text: &str) -> Option<f64> {
    text.parse().ok().filter(|n: &f64| n.is_finite())
}

/// Dos números se comparan como números: `42` es `42.0`.
pub fn equal(left: &str, right: &str) -> bool {
    let (left, right) = (left.trim(), right.trim());
    match (parsed(left), parsed(right)) {
        (Some(a), Some(b)) => a == b,
        _ => left == right,
    }
}

fn compare(left: &str, operator: &str, right: &str) -> Result<bool, String> {
    let (left, right) = (left.trim(), right.trim());
    let number = |text: &str| {
        parsed(text).ok_or_else(|| format!("«{text}» no es un número. El nodo Extraer puede convertirlo"))
    };
    Ok(match operator {
        "equals" => equal(left, right),
        "differs" => !equal(left, right),
        "greater" => number(left)? > number(right)?,
        "greaterOrEqual" => number(left)? >= number(right)?,
        "less" => number(left)? < number(right)?,
        "lessOrEqual" => number(left)? <= number(right)?,
        "contains" => left.contains(right),
        "lacks" => !left.contains(right),
        "empty" => left.is_empty(),
        "filled" => !left.is_empty(),
        other => return Err(format!("La condición '{other}' no existe")),
    })
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;


    use super::*;
    use crate::engine::context::ExecutionContext;

    #[test]
    fn compares_numbers_as_numbers_and_the_rest_as_text() {
        for (left, operator, right, expected) in [
            ("42", "equals", "42.0", true),
            ("ana", "equals", "Ana", false),
            ("9", "less", "10", true),
            ("10", "greaterOrEqual", "10", true),
            ("hola mundo", "contains", "mundo", true),
            ("hola", "lacks", "mundo", true),
            (" ", "empty", "", true),
            ("x", "filled", "", true),
        ] {
            assert_eq!(compare(left, operator, right), Ok(expected), "{left} {operator} {right}");
        }
        assert!(compare("1.234,56", "greater", "5").unwrap_err().contains("Extraer"));
    }

    #[tokio::test]
    async fn detects_a_change_since_the_last_good_run() {
        for (before, port) in [(None, YES), (Some("41"), YES), (Some("42"), NO)] {
            let before = before.map(|v| json!({ "result": true, "value": v }));
            let ctx = ExecutionContext::new(Arc::new(|k| Err(k.into())), Arc::new(move |id| before.clone().filter(|_| id == "n")));
            let config: Value = json!({ "left": "42", "operator": "changed" });
            let output = ConditionPlugin.execute(Call { ctx: &ctx, node_id: "n", config: &config, tools: None, given: None }).await.unwrap();
            assert_eq!(output.port.as_deref(), Some(port));
        }
    }
}
