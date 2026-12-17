use std::collections::HashMap;
use std::sync::{Arc, Mutex, RwLock};

use reqwest::cookie::Jar;
use serde_json::Value;

use crate::state::GlobalVariable;

/// De dónde saca el motor una variable. Se consulta solo cuando un nodo la usa.
pub type Variables = Arc<dyn Fn(&str) -> Result<GlobalVariable, String> + Send + Sync>;

/// Lo que comparten los nodos de una misma ejecución.
pub struct ExecutionContext {
    results: RwLock<HashMap<String, Value>>,
    pub cookie_jar: Arc<Jar>,
    variables: Variables,
    /// Valores secretos ya usados, para taparlos en mensajes y errores.
    secrets: Mutex<Vec<String>>,
}

impl ExecutionContext {
    pub fn new(variables: Variables) -> Self {
        Self {
            results: RwLock::default(),
            cookie_jar: Arc::default(),
            variables,
            secrets: Mutex::default(),
        }
    }

    pub fn set_result(&self, node: &str, result: Value) {
        self.results.write().unwrap_or_else(|e| e.into_inner()).insert(node.to_string(), result);
    }

    pub fn result(&self, node: &str) -> Option<Value> {
        self.results.read().unwrap_or_else(|e| e.into_inner()).get(node).cloned()
    }

    pub fn variable(&self, key: &str) -> Result<String, String> {
        let variable = (self.variables)(key)?;
        // Tapar un valor de uno o dos caracteres dejaría ilegible cualquier mensaje.
        if variable.secret && variable.value.len() > 3 {
            self.secrets.lock().unwrap_or_else(|e| e.into_inner()).push(variable.value.clone());
        }
        Ok(variable.value)
    }

    pub fn redact(&self, text: &str) -> String {
        let secrets = self.secrets.lock().unwrap_or_else(|e| e.into_inner());
        secrets.iter().fold(text.to_string(), |text, secret| text.replace(secret, "••••"))
    }
}
