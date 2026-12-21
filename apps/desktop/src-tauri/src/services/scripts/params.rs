//! Lo que recibe `main`, leído del código sin ejecutarlo, como el formulario de Windmill:
//! https://www.windmill.dev/docs/script_editor

use regex::Regex;
use serde::Serialize;
use serde_json::{Map, Value};

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Param {
    pub name: String,
    /// `text`, `number`, `integer`, `boolean`, `object`, `list` o `any`.
    pub kind: &'static str,
    /// Tal como está escrito en el código.
    pub default: Option<String>,
    pub required: bool,
}

/// Los parámetros de `main`, en orden.
pub fn params(language: &str, code: &str) -> Result<Vec<Param>, String> {
    let python = language == "python";
    let (pattern, missing) = if python {
        (r"(?m)^(?:async\s+)?def\s+main\s*\(", "No encuentro «def main(…)»: el código empieza por ahí")
    } else {
        (r"(?m)^export\s+(?:async\s+)?function\s+main\s*\(", "No encuentro «export async function main(…)»: el código empieza por ahí")
    };
    let start = Regex::new(pattern).expect("válida").find(code).ok_or(missing)?.end();
    let inside = &code[start..start + closing(&code[start..]).ok_or("Falta cerrar el paréntesis de main")?];
    split(inside).into_iter().filter_map(|piece| if python { python_param(&piece) } else { script_param(&piece) }).collect()
}

/// Dónde se cierra el paréntesis que se acaba de abrir.
fn closing(text: &str) -> Option<usize> {
    let (mut depth, mut quote, mut prev) = (0, None, ' ');
    for (i, c) in text.char_indices() {
        let arrow = std::mem::replace(&mut prev, c) == '=' && c == '>';
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (Some(_), _) => {}
            (None, '"' | '\'' | '`') => quote = Some(c),
            (None, '(' | '[' | '{' | '<') => depth += 1,
            (None, ')') if depth == 0 => return Some(i),
            (None, ')' | ']' | '}' | '>') if !arrow => depth -= 1,
            _ => {}
        }
    }
    None
}

/// Separa por las comas de primer nivel.
fn split(text: &str) -> Vec<String> {
    let (mut pieces, mut current, mut depth, mut quote, mut prev) = (Vec::new(), String::new(), 0, None, ' ');
    for c in text.chars() {
        let arrow = std::mem::replace(&mut prev, c) == '=' && c == '>';
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (Some(_), _) => {}
            (None, '"' | '\'' | '`') => quote = Some(c),
            (None, '(' | '[' | '{' | '<') => depth += 1,
            (None, ')' | ']' | '}' | '>') if !arrow => depth -= 1,
            (None, ',') if depth == 0 => {
                pieces.push(std::mem::take(&mut current));
                continue;
            }
            _ => {}
        }
        current.push(c);
    }
    pieces.push(current);
    // Sin los comentarios de línea, que pueden ir entre parámetros.
    pieces.into_iter().map(|p| p.lines().map(|l| l.split(" #").next().unwrap_or(l).split("//").next().unwrap_or(l)).collect::<Vec<_>>().join(" ").trim().to_string()).filter(|p| !p.is_empty()).collect()
}

/// `nombre: tipo = valor`, partido por el primer `:` y el primer `=` de primer nivel.
fn parts(piece: &str) -> (String, Option<String>, Option<String>) {
    let (head, default) = match top_level(piece, '=') {
        Some(i) => (&piece[..i], Some(piece[i + 1..].trim().to_string())),
        None => (piece, None),
    };
    let (name, kind) = match head.find(':') {
        Some(i) => (&head[..i], Some(head[i + 1..].trim().to_string())),
        None => (head, None),
    };
    (name.trim().to_string(), kind, default)
}

fn top_level(text: &str, wanted: char) -> Option<usize> {
    let (mut depth, mut prev) = (0, ' ');
    for (i, c) in text.char_indices() {
        let arrow = std::mem::replace(&mut prev, c) == '=' && c == '>';
        match c {
            '(' | '[' | '{' | '<' => depth += 1,
            ')' | ']' | '}' | '>' if !arrow => depth -= 1,
            // `=>` y `==` no separan el valor.
            c if c == wanted && depth == 0 && !text[i + 1..].starts_with(['>', '=']) => return Some(i),
            _ => {}
        }
    }
    None
}

fn python_param(piece: &str) -> Option<Result<Param, String>> {
    if piece == "/" || piece == "*" || piece.starts_with('*') {
        return None;
    }
    let (name, kind, default) = parts(piece);
    let kind = kind.unwrap_or_default();
    let optional = kind.starts_with("Optional[") || kind.contains("None");
    let base = kind.trim_start_matches("Optional[").split(['[', '|']).next().unwrap_or_default().trim().to_string();
    let kind = match base.as_str() {
        "str" => "text",
        "int" => "integer",
        "float" => "number",
        "bool" => "boolean",
        "dict" | "Dict" | "Mapping" => "object",
        "list" | "List" | "tuple" | "Tuple" | "Sequence" => "list",
        _ => "any",
    };
    Some(Ok(Param { required: default.is_none() && !optional, name, kind, default }))
}

fn script_param(piece: &str) -> Option<Result<Param, String>> {
    if piece.starts_with(['{', '[']) || piece.starts_with("...") {
        return Some(Err("main tiene que recibir cada dato con su nombre, como main(nombre: string, total: number)".into()));
    }
    let (name, kind, default) = parts(piece);
    let optional = name.ends_with('?');
    let name = name.trim_end_matches('?').to_string();
    let kind = kind.unwrap_or_default();
    let kind = match kind.trim() {
        "string" => "text",
        "number" => "number",
        "boolean" => "boolean",
        k if k.ends_with("[]") || k.starts_with("Array<") => "list",
        k if k.starts_with('{') || k.starts_with("Record<") || k == "object" => "object",
        _ => "any",
    };
    Some(Ok(Param { required: default.is_none() && !optional, name, kind, default }))
}

/// Lo que se le pasa a `main`, por nombre: con el tipo que pide y sin los vacíos que tienen valor por defecto.
pub fn arguments(params: &[Param], given: &Map<String, Value>) -> Result<Map<String, Value>, String> {
    if let Some(unknown) = given.keys().find(|key| !params.iter().any(|p| &p.name == *key)) {
        return Err(format!("main no recibe «{unknown}»"));
    }
    let mut arguments = Map::new();
    for param in params {
        let value = given.get(&param.name).filter(|v| !(v.is_null() || v.as_str().is_some_and(|s| s.trim().is_empty())));
        match value {
            Some(value) => {
                arguments.insert(param.name.clone(), typed(param, value)?);
            }
            None if param.required => return Err(format!("Falta «{}», que main necesita", param.name)),
            None => {}
        }
    }
    Ok(arguments)
}

fn typed(param: &Param, value: &Value) -> Result<Value, String> {
    let Some(text) = value.as_str().map(str::trim) else { return Ok(value.clone()) };
    let wrong = || format!("«{}» debe ser {}, y llegó «{text}»", param.name, KINDS.iter().find(|(k, _)| *k == param.kind).map_or("otro dato", |(_, said)| said));
    match param.kind {
        "integer" => text.parse::<i64>().map(Value::from).map_err(|_| wrong()),
        "number" => text.parse::<f64>().ok().and_then(serde_json::Number::from_f64).map(Value::Number).ok_or_else(wrong),
        "boolean" => match text {
            "true" | "True" => Ok(Value::Bool(true)),
            "false" | "False" => Ok(Value::Bool(false)),
            _ => Err(wrong()),
        },
        "object" | "list" => serde_json::from_str(text).map_err(|_| wrong()),
        _ => Ok(value.clone()),
    }
}

const KINDS: [(&str, &str); 5] =
    [("integer", "un número entero"), ("number", "un número"), ("boolean", "true o false"), ("object", "un objeto JSON"), ("list", "una lista JSON")];

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn names(params: &[Param]) -> Vec<(&str, &str, bool)> {
        params.iter().map(|p| (p.name.as_str(), p.kind, p.required)).collect()
    }

    #[test]
    fn python_main_is_read_with_types_and_defaults() {
        let code = "import requests\n\nasync def main(cliente: str, total: int = 3,\n         datos: dict[str, int] | None = None, *, activo: bool = True, **resto) -> dict:\n    pass";
        let found = params("python", code).unwrap();
        assert_eq!(names(&found), [("cliente", "text", true), ("total", "integer", false), ("datos", "object", false), ("activo", "boolean", false)]);
        assert_eq!(found[1].default.as_deref(), Some("3"));
        assert!(params("python", "def otro(x): pass").is_err());
    }

    #[test]
    fn typescript_main_is_read_with_optional_and_defaults() {
        let code = "export async function main(cliente: string, total = 3, filtros?: Record<string, string>, ids: number[] = [], cb = (a: number) => a) {}";
        assert_eq!(
            names(&params("typescript", code).unwrap()),
            [("cliente", "text", true), ("total", "any", false), ("filtros", "object", false), ("ids", "list", false), ("cb", "any", false)]
        );
        assert!(params("javascript", "export function main({ a, b }) {}").is_err());
        assert!(params("javascript", "function main(a) {}").is_err());
    }

    #[test]
    fn arguments_get_their_type_and_missing_ones_are_named() {
        let main = params("python", "def main(nombre: str, veces: int, lista: list, sí: bool = False): pass").unwrap();
        let given = json!({ "nombre": "Ana", "veces": " 2 ", "lista": "[1, 2]", "sí": "" });
        assert_eq!(Value::Object(arguments(&main, given.as_object().unwrap()).unwrap()), json!({ "nombre": "Ana", "veces": 2, "lista": [1, 2] }));
        assert!(arguments(&main, json!({ "nombre": "Ana" }).as_object().unwrap()).unwrap_err().contains("veces"));
        assert!(arguments(&main, json!({ "nombre": "Ana", "veces": "dos", "lista": "[]" }).as_object().unwrap()).unwrap_err().contains("entero"));
        assert!(arguments(&main, json!({ "otro": 1 }).as_object().unwrap()).unwrap_err().contains("otro"));
    }
}
