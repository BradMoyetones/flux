//! Saca un dato de un texto: una página, un JSON o cualquier respuesta.

use std::sync::OnceLock;

use async_trait::async_trait;
use dom_query::{Document, Matcher};
use regex::Regex;
use serde_json::{json, Number, Value};

use crate::engine::interpolate::{navigate, to_text};
use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Field, NodeSpec, DATA};

pub struct ExtractPlugin;

pub fn spec() -> NodeSpec {
    NodeSpec {
        node_type: "extract",
        label: "Extraer",
        description: "Saca un valor de una página, un JSON o un texto.",
        icon: "TextSearch",
        color: "#f59e0b",
        category: DATA,
        summary: &["method", "selector", "pattern", "path"],
        fields: vec![
            Field::multiline("source", "Buscar en").required().placeholder("{{http_1.data.body}}"),
            Field::select(
                "method",
                "Buscar con",
                &[("css", "Selector CSS"), ("regex", "Expresión regular"), ("json", "Ruta JSON"), ("all", "Todo el texto")],
            ),
            Field::text("selector", "Selector").required().when("method", ["css"]).placeholder("#resumen .total"),
            Field::text("attribute", "Atributo")
                .when("method", ["css"])
                .placeholder("href")
                .help("Vacío para usar el texto del elemento."),
            Field::text("pattern", "Expresión")
                .required()
                .when("method", ["regex"])
                .placeholder(r"Total: ([\d.,]+)")
                .help("Si tiene un grupo entre paréntesis, se usa solo esa parte."),
            Field::text("path", "Ruta").required().when("method", ["json"]).placeholder("items.0.total"),
            Field::select("as", "Convertir a", &[("text", "Texto"), ("number", "Número")])
                .help("Como número se puede comparar. Se usa el primero que haya en el texto."),
            Field::select("decimal", "Los decimales van con", &[("comma", "Coma: 1.234,56"), ("point", "Punto: 1,234.56")])
                .when("as", ["number"]),
        ],
        ..Default::default()
    }
}

#[async_trait]
impl NodePlugin for ExtractPlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    async fn execute(&self, Call { config, .. }: Call<'_>) -> Result<Output, Failure> {
        let get = |key: &str| config[key].as_str().unwrap_or_default();
        let found = match get("method") {
            "css" => css(get("source"), get("selector"), get("attribute")),
            "regex" => regex(get("source"), get("pattern")),
            "json" => serde_json::from_str(get("source"))
                .map_err(|e| format!("«Buscar en» no es JSON: {e}"))
                .and_then(|json| navigate("JSON", &json, get("path"))),
            _ => Ok(json!(get("source").trim())),
        }
        .map_err(Failure::permanent)?;

        let text = to_text(&found);
        let value = match get("as") {
            // Un número del JSON ya lo es: no pasa por el formato de los decimales.
            "number" if found.is_number() => found,
            "number" => json!(number(&text, get("decimal") != "point").map_err(Failure::permanent)?),
            _ => json!(text),
        };
        Ok(json!({ "value": value, "text": text }).into())
    }
}

fn css(html: &str, selector: &str, attribute: &str) -> Result<Value, String> {
    let matcher = Matcher::new(selector).map_err(|_| format!("«{selector}» no es un selector CSS válido"))?;
    let document = Document::from(html);
    let element = document.select_matcher(&matcher).first();
    if !element.exists() {
        return Err(format!("Nada coincide con «{selector}»"));
    }
    if attribute.is_empty() {
        return Ok(json!(element.text().split_whitespace().collect::<Vec<_>>().join(" ")));
    }
    element.attr(attribute).map(|a| json!(a.to_string())).ok_or_else(|| format!("«{selector}» no tiene el atributo «{attribute}»"))
}

fn regex(text: &str, pattern: &str) -> Result<Value, String> {
    let pattern = Regex::new(pattern).map_err(|e| format!("La expresión regular no es válida: {e}"))?;
    let found = pattern.captures(text).ok_or_else(|| format!("Nada coincide con «{pattern}»"))?;
    Ok(json!(found.get(1).or(found.get(0)).map_or("", |m| m.as_str())))
}

/// El primer número del texto. Si no encaja con el formato elegido es un error: `12.5` leído
/// con coma decimal sería 125 sin que nadie se enterara.
fn number(text: &str, comma: bool) -> Result<Number, String> {
    static CANDIDATE: OnceLock<Regex> = OnceLock::new();
    static FORMATS: OnceLock<[Regex; 2]> = OnceLock::new();
    // Los espacios que no parten la línea también separan miles: 1 234,56
    let candidate = CANDIDATE.get_or_init(|| Regex::new(r"[-−]?(?:[$€£]\s?)?\d(?:[\d.,'\u{a0}\u{202f}]*\d)?").unwrap());
    let [with_point, with_comma] = FORMATS.get_or_init(|| {
        [("[,'\u{a0}\u{202f}]", r"\."), ("[.'\u{a0}\u{202f}]", ",")].map(|(thousands, decimal)| {
            Regex::new(&format!(r"^(?:\d+|\d{{1,3}}(?:{thousands}\d{{3}})+)(?:{decimal}\d+)?$")).unwrap()
        })
    });

    let found = candidate.find(text).ok_or_else(|| format!("No hay ningún número en «{}»", text.chars().take(80).collect::<String>()))?;
    let digits = found.as_str().trim_start_matches(|c: char| !c.is_ascii_digit());
    let (format, decimal, example) = if comma { (with_comma, ',', "1.234,56") } else { (with_point, '.', "1,234.56") };
    if !format.is_match(digits) {
        return Err(format!("«{digits}» no tiene el formato {example}. Cambia con qué van los decimales"));
    }
    let sign = if found.as_str().starts_with(['-', '−']) { "-" } else { "" };
    let plain: String = digits.chars().filter(|c| c.is_ascii_digit() || *c == decimal).collect();
    let plain = plain.trim_start_matches('0').replace(decimal, ".");
    let plain = if plain.is_empty() || plain.starts_with('.') { format!("0{plain}") } else { plain };
    format!("{sign}{plain}").parse().map_err(|_| format!("«{digits}» es demasiado grande"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plugins::tests::execute;

    const PAGE: &str = r#"<html><body><table id="resumen"><tr><td>Ayer</td><td class="total">
        980</td></tr><tr><td>Hoy</td><td class="total hoy" data-id="7"> $ <b>1.234,50</b>&nbsp;COP</td></tr></table></body></html>"#;

    async fn extract(config: Value) -> Result<Value, String> {
        execute(&ExtractPlugin, config).await
    }

    #[tokio::test]
    async fn a_number_from_a_page() {
        let found = extract(json!({ "source": PAGE, "selector": "#resumen .hoy", "as": "number" })).await.unwrap();
        assert_eq!(found, json!({ "value": 1234.5, "text": "$ 1.234,50 COP" }));
        let first = extract(json!({ "source": PAGE, "selector": ".total", "as": "number" })).await.unwrap();
        assert_eq!(first["value"], 980);
        let id = extract(json!({ "source": PAGE, "selector": ".hoy", "attribute": "data-id" })).await.unwrap();
        assert_eq!(id["value"], "7");
    }

    #[tokio::test]
    async fn from_text_and_json() {
        let regex = |pattern: &str| extract(json!({ "source": "Día 17. Total: 350 visitas", "method": "regex", "pattern": pattern, "as": "number" }));
        assert_eq!(regex(r"Total: (\d+)").await.unwrap()["value"], 350);
        assert_eq!(regex(r"\d+ visitas").await.unwrap()["text"], "350 visitas");

        let source = r#"{"items": [{"total": 12.5, "nombre": "Norte"}]}"#;
        let json = |path: &str, kind: &str| extract(json!({ "source": source, "method": "json", "path": path, "as": kind }));
        assert_eq!(json("items.0.total", "number").await.unwrap()["value"], 12.5);
        assert_eq!(json("items.0.nombre", "text").await.unwrap()["value"], "Norte");
        assert_eq!(extract(json!({ "source": " 42\n", "method": "all", "as": "number" })).await.unwrap()["value"], 42);
    }

    #[tokio::test]
    async fn not_finding_anything_is_an_error_that_explains_why() {
        for (config, reason) in [
            (json!({ "selector": ".nada" }), ".nada"),
            (json!({ "selector": "..mal" }), "selector CSS"),
            (json!({ "selector": ".hoy", "attribute": "href" }), "href"),
            (json!({ "method": "regex", "pattern": "(" }), "regular"),
            (json!({ "method": "json", "path": "a" }), "no es JSON"),
            (json!({ "selector": "tr td", "as": "number" }), "ningún número"),
        ] {
            let mut config = config;
            config["source"] = json!(PAGE);
            let error = extract(config.clone()).await.unwrap_err();
            assert!(error.contains(reason), "{config}: {error}");
        }
    }

    #[test]
    fn numbers_in_both_formats() {
        for (text, comma, expected) in [
            ("1.234,56", true, json!(1234.56)),
            ("1,234.56", false, json!(1234.56)),
            ("1.234", true, json!(1234)),
            ("1.234", false, json!(1.234)),
            ("1.234.567 personas", true, json!(1234567)),
            ("1\u{a0}234,5", true, json!(1234.5)),
            ("-$5,00", true, json!(-5.0)),
            ("Son 007.", true, json!(7)),
            ("0,5 %", true, json!(0.5)),
            ("0", true, json!(0)),
        ] {
            assert_eq!(json!(number(text, comma).unwrap()).as_f64(), expected.as_f64(), "{text}");
        }
        for (text, comma) in [("12.5", true), ("12,5", false), ("1.23.456", true), ("1,5,2", true), ("nada", true)] {
            assert!(number(text, comma).is_err(), "{text}");
        }
    }
}
