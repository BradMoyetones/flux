//! Una consulta GraphQL sobre HTTP: qué se envía y qué errores trae la respuesta.
//! <https://graphql.github.io/graphql-over-http/draft/>

use std::sync::OnceLock;

use regex::Regex;
use serde_json::{json, Map, Value};

use super::plugin::Config;

/// Con el tipo propio, un servidor al día avisa con un 4xx de una consulta que no pudo empezar.
pub const ACCEPT: &str = "application/graphql-response+json, application/json;q=0.9";

/// El tipo (`query`, `mutation`…) y el nombre de cada operación de `text`. La misma lectura que
/// `operationsOf` en `core/graphql.ts`.
fn operations(text: &str) -> Vec<(String, String)> {
    static SKIPPED: OnceLock<Regex> = OnceLock::new();
    static PIECES: OnceLock<Regex> = OnceLock::new();
    let skipped = SKIPPED.get_or_init(|| Regex::new(r#"(?s:""".*?""")|"(?:\\.|[^"\\\n])*"|#[^\n]*"#).unwrap());
    let pieces = PIECES.get_or_init(|| Regex::new(r"[{(\[]|[})\]]|\bfragment\s+\w+|\b(query|mutation|subscription)\b\s*(\w*)").unwrap());
    let (mut depth, mut found) = (0, Vec::new());
    for piece in pieces.captures_iter(&skipped.replace_all(text, " ")) {
        match (&piece[0], piece.get(1)) {
            ("{" | "(" | "[", _) => depth += 1,
            ("}" | ")" | "]", _) => depth -= 1,
            (_, Some(kind)) if depth == 0 => found.push((kind.as_str().to_string(), piece[2].to_string())),
            _ => {}
        }
    }
    found
}

/// Lo que se envía, por su nombre: en el cuerpo o, si `reads`, en la dirección.
pub fn parts(config: &Config, reads: bool) -> Result<Map<String, Value>, String> {
    let all = operations(&config.graphql_query);
    let wanted = config.graphql_operation.trim();
    // Con una sola no hay nada que elegir: el nombre que quedara guardado no cuenta.
    let chosen = match all.len() > 1 && !wanted.is_empty() {
        true => Some(all.iter().find(|(_, name)| name == wanted).ok_or_else(|| format!("«Operación» no es válida: la consulta no tiene «{wanted}»"))?),
        false => all.first(),
    };
    if reads && chosen.is_some_and(|(kind, _)| kind == "mutation") {
        return Err(format!("Una mutación no se puede enviar con {}: usa POST", config.method.trim()));
    }
    let mut parts = Map::from_iter([("query".to_string(), json!(config.graphql_query))]);
    let variables = config.graphql_variables.trim();
    if !variables.is_empty() {
        let variables: Value = serde_json::from_str(variables).map_err(|e| format!("«Variables» no es válido: {e}"))?;
        if !variables.is_object() {
            return Err("«Variables» no es válido: tiene que ser un objeto, como {\"id\": 1}".into());
        }
        parts.insert("variables".into(), variables);
    }
    if let Some((_, name)) = chosen.filter(|(_, name)| all.len() > 1 && !name.is_empty()) {
        parts.insert("operationName".into(), json!(name));
    }
    Ok(parts)
}

/// Lo que dicen los errores de una respuesta, si trae alguno. Pueden venir con un 200.
pub fn errors(body: &Value) -> Option<String> {
    // Leída como texto, o con un tipo que no dice que es JSON.
    let read: Value;
    let body = match body {
        Value::String(text) => {
            read = serde_json::from_str(text).ok()?;
            &read
        }
        body => body,
    };
    let errors = body["errors"].as_array().filter(|errors| !errors.is_empty())?;
    let message = errors[0]["message"].as_str().unwrap_or("sin explicación");
    let path: Vec<_> = errors[0]["path"].as_array().into_iter().flatten().map(crate::engine::interpolate::to_text).collect();
    let place = if path.is_empty() { String::new() } else { format!(" ({})", path.join(".")) };
    Some(match errors.len() {
        1 => format!("La respuesta trae un error de GraphQL: {message}{place}"),
        count => format!("La respuesta trae {count} errores de GraphQL. El primero: {message}{place}"),
    })
}

/// Un cuerpo JSON que es una consulta GraphQL, como los campos del nodo. Con algo más dentro (una
/// lista de consultas, `extensions`) se queda en JSON, para no perderlo.
pub fn import(body: &str) -> Option<[(&'static str, Value); 4]> {
    let Ok(Value::Object(parts)) = serde_json::from_str(body) else { return None };
    let query = parts.get("query")?.as_str().filter(|query| query.contains('{'))?;
    let known = parts.iter().all(|(key, value)| match key.as_str() {
        "query" => true,
        "variables" => value.is_object() || value.is_null(),
        "operationName" => value.is_string() || value.is_null(),
        _ => false,
    });
    let variables = parts.get("variables").filter(|v| v.as_object().is_some_and(|v| !v.is_empty()));
    known.then(|| {
        [
            ("bodyType", json!("graphql")),
            ("graphqlQuery", json!(query)),
            ("graphqlVariables", json!(variables.map(|v| format!("{v:#}")).unwrap_or_default())),
            ("graphqlOperation", json!(parts.get("operationName").and_then(Value::as_str).unwrap_or_default())),
        ]
    })
}

/// Lo contrario, con las `{{ }}` sin resolver: el nombre de cada parte y su JSON.
pub fn export(query: &str, variables: &str, operation: &str) -> Vec<(&'static str, String)> {
    let all = operations(query);
    let first = all.first().map(|(_, name)| name.as_str()).unwrap_or_default();
    let operation = if operation.trim().is_empty() { first } else { operation.trim() };
    let mut parts = vec![("query", json!(query).to_string())];
    if !variables.trim().is_empty() {
        parts.push(("variables", variables.trim().to_string()));
    }
    if all.len() > 1 && !operation.is_empty() {
        parts.push(("operationName", json!(operation).to_string()));
    }
    parts
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_operations_are_the_ones_at_the_top() {
        let text = r#"
            # mutation Comentada { x }
            query Uno($a: [Int!] = [1], $b: T = {mutation: "query Texto {"}) { mutation query(a: """ } query Bloque { """) { id } }
            fragment query on T { subscription }
            mutation Dos { x } { suelta }"#;
        let found: Vec<_> = operations(text).into_iter().map(|(kind, name)| format!("{kind} {name}")).collect();
        assert_eq!(found, ["query Uno", "mutation Dos"]);
        assert!(operations("{ pedidos { id } }").is_empty());
        assert_eq!(operations("query { a }"), [("query".to_string(), String::new())]);
    }

    #[test]
    fn errors_are_told_with_their_place() {
        let one = json!({ "data": null, "errors": [{ "message": "Sin permiso", "path": ["pedidos", 1, "total"] }] });
        assert_eq!(errors(&one).unwrap(), "La respuesta trae un error de GraphQL: Sin permiso (pedidos.1.total)");
        assert_eq!(errors(&json!(one.to_string())), errors(&one), "también leída como texto");
        assert!(errors(&json!({ "errors": [{ "message": "a" }, {}] })).unwrap().contains("2 errores"));
        assert!(errors(&json!({ "data": {}, "errors": [] })).is_none() && errors(&json!("<html>")).is_none());
    }
}
