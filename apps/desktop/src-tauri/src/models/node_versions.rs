//! Cada tipo de nodo lleva su propia versión. Cambiar lo que guarda un nodo ya no obliga a
//! subir la del archivo entero: se añade un paso aquí y solo se convierten los nodos de ese tipo.

use serde_json::{json, Value};

use crate::errors::AppError;

/// Lleva un nodo de una versión a la siguiente: recibe el nodo entero (`config`, `settings`…).
type Step = fn(&mut Value);

/// `(tipo, pasos)`: el paso `n` lleva un nodo de ese tipo de la versión `n + 1` a la `n + 2`.
/// Un tipo que no está aquí va por la 1.
const STEPS: &[(&str, &[Step])] = &[("http", &[cookies_as_rows])];

/// Las cookies a mano eran un solo texto, `a=1; b=2`. Si no se puede separar (sale de una `{{ }}`),
/// va como la cabecera que es.
fn cookies_as_rows(node: &mut Value) {
    let Some(config) = node["config"].as_object_mut() else { return };
    let Some(Value::String(text)) = config.remove("rawCookies") else { return };
    let row = |key: &str, value: &str| json!({ "key": key, "value": value, "enabled": true });
    let pairs = text.split(';').map(str::trim).filter(|pair| !pair.is_empty());
    let rows: Option<Vec<Value>> =
        pairs.map(|pair| pair.split_once('=').filter(|(key, _)| !key.contains("{{")).map(|(key, value)| row(key.trim(), value))).collect();
    match rows {
        Some(rows) => drop(config.insert("cookies".into(), rows.into())),
        None => {
            if !config.get("headers").is_some_and(Value::is_array) {
                config.insert("headers".into(), json!([]));
            }
            config["headers"].as_array_mut().into_iter().for_each(|headers| headers.push(row("Cookie", text.trim())));
        }
    }
}

fn steps(node_type: &str) -> &'static [Step] {
    STEPS.iter().find(|(kind, _)| *kind == node_type).map_or(&[], |(_, steps)| steps)
}

/// La versión que escribe esta app para ese tipo de nodo.
pub fn current(node_type: &str) -> u64 {
    steps(node_type).len() as u64 + 1
}

/// Lleva un nodo guardado a la versión actual de su tipo. Uno sin versión es de antes de que
/// existieran: la 1.
pub fn upgrade(node: &mut Value) -> Result<(), AppError> {
    let steps = steps(node["type"].as_str().unwrap_or_default());
    upgrade_with(node, steps)
}

fn upgrade_with(node: &mut Value, steps: &[Step]) -> Result<(), AppError> {
    // Lo que no es un nodo lo descarta después quien lo lee, avisando.
    if !node.is_object() {
        return Ok(());
    }
    let latest = steps.len() as u64 + 1;
    let version = node["version"].as_u64().unwrap_or(1).max(1);
    if version > latest {
        let label = node["label"].as_str().or(node["name"].as_str()).unwrap_or("sin nombre");
        return Err(AppError::InvalidConfig(format!(
            "El nodo «{label}» se guardó con una versión más nueva de Flux. Actualiza la app para abrir este flujo."
        )));
    }
    for step in &steps[(version - 1) as usize..] {
        step(node);
    }
    node["version"] = json!(latest);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rename_url(node: &mut Value) {
        let url = node["config"].as_object_mut().and_then(|c| c.remove("url")).unwrap_or_default();
        node["config"]["address"] = url;
    }

    fn add_method(node: &mut Value) {
        node["config"]["method"] = json!("GET");
    }

    const TWO: &[Step] = &[rename_url, add_method];

    #[test]
    fn a_node_without_version_goes_through_every_step() {
        let mut node = json!({ "type": "http", "config": { "url": "https://a.test" } });
        upgrade_with(&mut node, TWO).unwrap();
        assert_eq!(node["config"], json!({ "address": "https://a.test", "method": "GET" }));
        assert_eq!(node["version"], 3);
    }

    #[test]
    fn only_the_missing_steps_run() {
        let mut node = json!({ "type": "http", "version": 2, "config": { "url": "queda" } });
        upgrade_with(&mut node, TWO).unwrap();
        assert_eq!(node["config"], json!({ "url": "queda", "method": "GET" }));
        assert_eq!(node["version"], 3);
    }

    #[test]
    fn a_node_from_a_newer_app_is_refused() {
        let mut node = json!({ "type": "http", "label": "Login", "version": 4, "config": {} });
        let error = upgrade_with(&mut node, TWO).unwrap_err().to_string();
        assert!(error.contains("«Login»"), "{error}");
    }

    #[test]
    fn every_type_starts_at_one() {
        let mut node = json!({ "type": "wait", "config": {} });
        upgrade(&mut node).unwrap();
        assert_eq!(node["version"], current("wait"));
        assert_eq!(current("wait"), 1);
    }

    #[test]
    fn written_cookies_of_an_http_node_become_a_table() {
        let row = |key: &str, value: &str| json!({ "key": key, "value": value, "enabled": true });
        let upgraded = |config: Value| {
            let mut node = json!({ "type": "http", "version": 1, "config": config });
            upgrade(&mut node).unwrap();
            node["config"].take()
        };
        assert_eq!(upgraded(json!({ "rawCookies": "sid=a=b; idioma={{x.y}};" })), json!({ "cookies": [row("sid", "a=b"), row("idioma", "{{x.y}}")] }));
        assert_eq!(
            upgraded(json!({ "rawCookies": "{{entrar.cookie}}", "headers": [row("A", "1")] })),
            json!({ "headers": [row("A", "1"), row("Cookie", "{{entrar.cookie}}")] })
        );
        assert_eq!(upgraded(json!({ "rawCookies": "" })), json!({ "cookies": [] }));
        assert_eq!(upgraded(json!({ "url": "a" })), json!({ "url": "a" }));
    }
}
