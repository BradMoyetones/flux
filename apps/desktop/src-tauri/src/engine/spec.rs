//! Descripción de un nodo: qué campos tiene, cuándo aparecen y con qué valor empiezan.
//! Es la única definición: el motor prepara la configuración con ella y la interfaz
//! dibuja el formulario y la tarjeta.

use serde::Serialize;
use serde_json::{json, Map, Value};

#[derive(Serialize, Clone, Copy)]
pub struct Category {
    pub label: &'static str,
    pub icon: &'static str,
}

pub const NETWORK: Category = Category { label: "Red y APIs", icon: "Globe" };
pub const MESSAGING: Category = Category { label: "Mensajería", icon: "MessageSquare" };

#[derive(Serialize, Clone)]
pub struct NodeSpec {
    #[serde(rename = "type")]
    pub node_type: &'static str,
    pub label: &'static str,
    pub description: &'static str,
    /// Nombre de un icono de Lucide. Si la interfaz no lo tiene, usa uno genérico.
    pub icon: &'static str,
    pub color: &'static str,
    pub category: Category,
    /// Campos que se muestran en la tarjeta del nodo.
    pub summary: &'static [&'static str],
    pub fields: Vec<Field>,
}

#[derive(Serialize, Clone)]
pub struct Field {
    pub key: &'static str,
    pub label: &'static str,
    #[serde(flatten)]
    pub kind: FieldKind,
    pub default: Value,
    pub required: bool,
    pub help: Option<&'static str>,
    pub placeholder: Option<&'static str>,
    /// Este campo abre un grupo con este título.
    pub section: Option<&'static str>,
    /// El campo existe solo si se cumplen todas.
    pub when: Vec<Condition>,
}

#[derive(Serialize, Clone, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum FieldKind {
    Text { multiline: bool },
    /// Texto JSON: los valores insertados entre comillas se escapan.
    Json,
    Number { min: i64 },
    Toggle,
    /// `retired`: opciones que ya no se ofrecen, pero siguen valiendo en los flujos que las usan.
    Select { options: Vec<Choice>, retired: Vec<Choice> },
    KeyValue,
    /// Texto que se edita con un componente propio de la interfaz.
    Custom { component: &'static str },
    /// Dato que acompaña a otro campo y no se edita.
    Hidden,
}

#[derive(Serialize, Clone, PartialEq)]
pub struct Choice {
    pub value: &'static str,
    pub label: &'static str,
}

#[derive(Serialize, Clone)]
pub struct Condition {
    pub key: &'static str,
    pub values: Vec<Value>,
    /// Se cumple cuando el valor NO es ninguno de `values`.
    pub negate: bool,
}

fn choices(options: &[(&'static str, &'static str)]) -> Vec<Choice> {
    options.iter().map(|&(value, label)| Choice { value, label }).collect()
}

impl Field {
    fn new(key: &'static str, label: &'static str, kind: FieldKind, default: impl Into<Value>) -> Self {
        Self {
            key,
            label,
            kind,
            default: default.into(),
            required: false,
            help: None,
            placeholder: None,
            section: None,
            when: Vec::new(),
        }
    }

    pub fn text(key: &'static str, label: &'static str) -> Self {
        Self::new(key, label, FieldKind::Text { multiline: false }, "")
    }

    pub fn multiline(key: &'static str, label: &'static str) -> Self {
        Self::new(key, label, FieldKind::Text { multiline: true }, "")
    }

    pub fn json(key: &'static str, label: &'static str) -> Self {
        Self::new(key, label, FieldKind::Json, "")
    }

    pub fn number(key: &'static str, label: &'static str, default: i64) -> Self {
        Self::new(key, label, FieldKind::Number { min: 0 }, default)
    }

    pub fn toggle(key: &'static str, label: &'static str, default: bool) -> Self {
        Self::new(key, label, FieldKind::Toggle, default)
    }

    /// Empieza en la primera opción.
    pub fn select(key: &'static str, label: &'static str, options: &[(&'static str, &'static str)]) -> Self {
        Self::new(key, label, FieldKind::Select { options: choices(options), retired: Vec::new() }, options[0].0)
    }

    pub fn key_value(key: &'static str, label: &'static str) -> Self {
        Self::new(key, label, FieldKind::KeyValue, json!({}))
    }

    pub fn custom(key: &'static str, label: &'static str, component: &'static str, default: &'static str) -> Self {
        Self::new(key, label, FieldKind::Custom { component }, default)
    }

    pub fn hidden(key: &'static str) -> Self {
        Self::new(key, "", FieldKind::Hidden, Value::Null)
    }

    pub fn required(mut self) -> Self {
        self.required = true;
        self
    }

    pub fn help(mut self, text: &'static str) -> Self {
        self.help = Some(text);
        self
    }

    pub fn placeholder(mut self, text: &'static str) -> Self {
        self.placeholder = Some(text);
        self
    }

    pub fn section(mut self, title: &'static str) -> Self {
        self.section = Some(title);
        self
    }

    pub fn retired(mut self, options: &[(&'static str, &'static str)]) -> Self {
        if let FieldKind::Select { retired, .. } = &mut self.kind {
            *retired = choices(options);
        }
        self
    }

    pub fn when<V: Into<Value>, const N: usize>(self, key: &'static str, values: [V; N]) -> Self {
        self.condition(key, values, false)
    }

    pub fn unless<V: Into<Value>, const N: usize>(self, key: &'static str, values: [V; N]) -> Self {
        self.condition(key, values, true)
    }

    fn condition<V: Into<Value>, const N: usize>(mut self, key: &'static str, values: [V; N], negate: bool) -> Self {
        self.when.push(Condition { key, values: values.map(Into::into).to_vec(), negate });
        self
    }
}

impl NodeSpec {
    /// Valor de un campo tal como está guardado, o el inicial si falta.
    fn value<'a>(&'a self, key: &str, config: &'a Map<String, Value>) -> &'a Value {
        config.get(key).filter(|v| !v.is_null()).unwrap_or_else(|| {
            self.fields.iter().find(|f| f.key == key).map_or(&Value::Null, |f| &f.default)
        })
    }

    /// Campos que existen con esta configuración. Dos campos pueden compartir clave si
    /// sus condiciones se excluyen.
    pub fn active_fields<'a>(&'a self, config: &'a Map<String, Value>) -> impl Iterator<Item = &'a Field> {
        self.fields
            .iter()
            .filter(move |f| f.when.iter().all(|c| c.values.contains(self.value(c.key, config)) != c.negate))
    }

    /// Fallos de la propia descripción, para los tests de los nodos.
    #[cfg(test)]
    pub fn mistakes(&self) -> Vec<String> {
        let known = |key: &str| self.fields.iter().any(|f| f.key == key);
        let conditions = self.fields.iter().flat_map(|f| &f.when).map(|c| c.key);
        conditions
            .chain(self.summary.iter().copied())
            .filter(|key| !known(key))
            .map(|key| format!("{}: no existe el campo '{key}'", self.node_type))
            .collect()
    }
}
