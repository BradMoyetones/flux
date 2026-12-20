use std::collections::HashMap;
use std::sync::{Arc, Mutex, RwLock};

use reqwest::cookie::Jar;
use serde_json::{Map, Value};

use crate::models::workflow::Workflow;
use crate::state::GlobalVariable;

/// De dónde saca el motor una variable. Se consulta solo cuando un nodo la usa.
pub type Variables = Arc<dyn Fn(&str) -> Result<GlobalVariable, String> + Send + Sync>;

/// Lo que devolvió un nodo (por su id) la última vez que el flujo terminó bien.
pub type Previous = Arc<dyn Fn(&str) -> Option<Value> + Send + Sync>;

/// A partir de aquí un texto se recorta al guardarlo o mostrarlo.
const LONG_TEXT: usize = 20_000;
const LONG_VALUE: usize = 64_000;

/// Lo que comparten los nodos de una misma ejecución.
pub struct ExecutionContext {
    /// Por id de nodo.
    results: RwLock<HashMap<String, Value>>,
    /// Nombre de cada nodo → id.
    names: RwLock<HashMap<String, String>>,
    /// Los datos de entrada del flujo, o por qué no vale el que se dio.
    inputs: RwLock<HashMap<String, Result<Value, String>>>,
    pub cookie_jar: Arc<Jar>,
    variables: Variables,
    previous: Previous,
    /// Valores secretos ya usados, para taparlos en mensajes, errores e historial.
    secrets: Mutex<Vec<String>>,
}

impl ExecutionContext {
    pub fn new(variables: Variables, previous: Previous) -> Self {
        Self {
            results: RwLock::default(),
            names: RwLock::default(),
            inputs: RwLock::default(),
            cookie_jar: Arc::default(),
            variables,
            previous,
            secrets: Mutex::default(),
        }
    }

    /// Los nombres pueden cambiar entre dos pruebas del mismo flujo.
    pub fn name_nodes(&self, workflow: &Workflow) {
        *self.names.write().unwrap_or_else(|e| e.into_inner()) =
            workflow.nodes.iter().map(|n| (n.name.clone(), n.id.clone())).collect();
    }

    pub fn set_result(&self, node_id: &str, result: Value) {
        self.results.write().unwrap_or_else(|e| e.into_inner()).insert(node_id.to_string(), result);
    }

    /// Resultado de un nodo por su nombre o su id.
    pub fn result(&self, node: &str) -> Option<Value> {
        let names = self.names.read().unwrap_or_else(|e| e.into_inner());
        let id = names.get(node).map_or(node, String::as_str);
        self.results.read().unwrap_or_else(|e| e.into_inner()).get(id).cloned()
    }

    pub fn is_node(&self, name: &str) -> bool {
        self.names.read().unwrap_or_else(|e| e.into_inner()).contains_key(name)
    }

    pub fn set_inputs(&self, inputs: HashMap<String, Result<Value, String>>) {
        *self.inputs.write().unwrap_or_else(|e| e.into_inner()) = inputs;
    }

    pub fn input(&self, key: &str) -> Result<Value, String> {
        let inputs = self.inputs.read().unwrap_or_else(|e| e.into_inner());
        inputs.get(key).cloned().unwrap_or_else(|| Err(format!("El flujo no tiene un dato de entrada llamado '{key}'")))
    }

    /// Los datos de entrada con los que corre el flujo.
    pub fn inputs(&self) -> Map<String, Value> {
        let inputs = self.inputs.read().unwrap_or_else(|e| e.into_inner());
        inputs.iter().filter_map(|(key, value)| Some((key.clone(), value.clone().ok()?))).collect()
    }

    pub fn previous(&self, node_id: &str) -> Option<Value> {
        (self.previous)(node_id)
    }

    pub fn variable(&self, key: &str) -> Result<String, String> {
        let variable = (self.variables)(key)?;
        if variable.secret {
            self.hide(&variable.value);
        }
        Ok(variable.value)
    }

    /// A partir de ahora este valor sale tapado, también como aparece dentro de una URL.
    pub fn hide(&self, secret: &str) {
        // Tapar un valor de uno o dos caracteres dejaría ilegible cualquier mensaje.
        if secret.len() <= 3 {
            return;
        }
        let mut secrets = self.secrets.lock().unwrap_or_else(|e| e.into_inner());
        secrets.push(secret.to_string());
        if let Ok(url) = reqwest::Url::parse_with_params("http://x", [("k", secret)]) {
            secrets.push(url.query().unwrap_or_default()[2..].to_string());
        }
    }

    pub fn redact(&self, text: &str) -> String {
        let secrets = self.secrets.lock().unwrap_or_else(|e| e.into_inner());
        secrets.iter().fold(text.to_string(), |text, secret| text.replace(secret, "••••"))
    }

    /// Copia de un valor para guardarla o mostrarla: sin secretos y de tamaño razonable.
    pub fn for_display(&self, value: &Value) -> Value {
        let value = self.redact_value(value);
        let text = value.to_string();
        if text.len() > LONG_VALUE { Value::String(shorten(&text, LONG_VALUE)) } else { value }
    }

    fn redact_value(&self, value: &Value) -> Value {
        match value {
            Value::String(text) => Value::String(shorten(&self.redact(text), LONG_TEXT)),
            Value::Array(items) => items.iter().map(|v| self.redact_value(v)).collect(),
            Value::Object(map) => map.iter().map(|(k, v)| (k.clone(), self.redact_value(v))).collect(),
            other => other.clone(),
        }
    }
}

fn shorten(text: &str, limit: usize) -> String {
    match text.char_indices().nth(limit) {
        Some((end, _)) => format!("{}… (recortado: {} caracteres en total)", &text[..end], text.chars().count()),
        None => text.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn what_is_shown_has_no_secrets_and_a_reasonable_size() {
        let ctx = ExecutionContext::new(Arc::new(|k| Err(k.into())), Arc::new(|_| None));
        ctx.hide("clave \"1\"");
        ctx.hide("ab");
        let shown = ctx.for_display(&json!({ "lista": ["es clave \"1\" y ab"], "url": "http://a.test/?k=clave+%221%22&b=2", "n": 5 }));
        assert_eq!(shown, json!({ "lista": ["es •••• y ab"], "url": "http://a.test/?k=••••&b=2", "n": 5 }));

        let page = ctx.for_display(&json!({ "body": "ñ".repeat(50_000) }));
        assert!(page["body"].as_str().unwrap().ends_with("(recortado: 50000 caracteres en total)"));
        let many = ctx.for_display(&json!(vec!["x".repeat(1_000); 200]));
        assert!(many.as_str().unwrap().chars().count() < 65_000);
    }
}
