//! La forma de una respuesta: los datos que la persona quiere, cada uno con su tipo. De aquí sale
//! el esquema que se le pide al modelo, y con esto se comprueba lo que respondió.

use serde::Deserialize;
use serde_json::{json, Map, Value};

/// Más datos que pueden quedar vacíos no los admite Anthropic.
const MAX_FIELDS: usize = 16;

#[derive(Deserialize)]
struct Row {
    key: String,
    #[serde(rename = "type")]
    kind: Kind,
    #[serde(default)]
    help: String,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
enum Kind {
    Text,
    Number,
    Toggle,
    List,
}

pub struct Shape {
    rows: Vec<Row>,
    /// Varias respuestas con esta forma, en `items`.
    many: bool,
}

impl Shape {
    /// La que pide un nodo con `answer_fields`. `None`: un texto.
    pub fn wanted(config: &Value) -> Result<Option<Self>, String> {
        match config["format"] == "fields" {
            true => Self::new(&config["shape"], config["many"] == true).map(Some),
            false => Ok(None),
        }
    }

    fn new(rows: &Value, many: bool) -> Result<Self, String> {
        let rows: Vec<Row> = serde_json::from_value(rows.clone()).map_err(|e| format!("Los datos que devuelve no son válidos: {e}"))?;
        match rows.len() {
            0 => Err("Añade al menos un dato que devolver".into()),
            n if n > MAX_FIELDS => Err(format!("Son {n} datos y caben {MAX_FIELDS}. Reparte el trabajo en dos nodos")),
            _ => Ok(Self { rows, many }),
        }
    }

    pub fn schema(&self) -> Value {
        let properties: Map<String, Value> = self.rows.iter().map(|row| (row.key.clone(), row.schema())).collect();
        let keys: Vec<&str> = self.rows.iter().map(|row| row.key.as_str()).collect();
        let one = json!({ "type": "object", "properties": properties, "required": keys, "additionalProperties": false });
        if !self.many {
            return one;
        }
        json!({
            "type": "object",
            "properties": { "items": { "type": "array", "items": one } },
            "required": ["items"],
            "additionalProperties": false,
        })
    }

    /// La respuesta con todos los datos y sus tipos: no todos los modelos respetan el esquema.
    pub fn read(&self, answer: &Value) -> Result<Value, String> {
        if !self.many {
            return self.read_one(answer);
        }
        let items = answer["items"].as_array().ok_or("El modelo no devolvió una lista")?;
        Ok(json!({ "items": items.iter().map(|item| self.read_one(item)).collect::<Result<Vec<_>, _>>()? }))
    }

    fn read_one(&self, answer: &Value) -> Result<Value, String> {
        self.rows.iter().map(|row| Ok((row.key.clone(), row.read(&answer[&row.key])?))).collect()
    }
}

impl Row {
    fn schema(&self) -> Value {
        // Pueden quedar vacíos: si no, el modelo se inventa lo que no está.
        let mut schema = match self.kind {
            Kind::Text => json!({ "type": ["string", "null"] }),
            Kind::Number => json!({ "type": ["number", "null"] }),
            Kind::Toggle => json!({ "type": ["boolean", "null"] }),
            Kind::List => json!({ "type": "array", "items": { "type": "string" } }),
        };
        if !self.help.trim().is_empty() {
            schema["description"] = json!(self.help);
        }
        schema
    }

    fn read(&self, value: &Value) -> Result<Value, String> {
        let wrong = |what: &str| Err(format!("El modelo no respondió con el formato pedido: «{}» debía ser {what} y es {value}", self.key));
        match (self.kind, value) {
            (Kind::List, Value::Null) => Ok(json!([])),
            (_, Value::Null) => Ok(Value::Null),
            (Kind::Text, Value::String(_)) | (Kind::Number, Value::Number(_)) | (Kind::Toggle, Value::Bool(_)) => Ok(value.clone()),
            (Kind::Text, Value::Number(_) | Value::Bool(_)) => Ok(json!(value.to_string())),
            (Kind::Number, Value::String(text)) => {
                text.trim().parse::<serde_json::Number>().map(Value::Number).or_else(|_| wrong("un número"))
            }
            (Kind::List, Value::Array(items)) if items.iter().all(Value::is_string) => Ok(value.clone()),
            (Kind::Text, _) => wrong("un texto"),
            (Kind::Number, _) => wrong("un número"),
            (Kind::Toggle, _) => wrong("sí o no"),
            (Kind::List, _) => wrong("una lista de textos"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rows() -> Value {
        json!([
            { "key": "nombre", "type": "text", "help": "Quién escribe" }, { "key": "total", "type": "number" },
            { "key": "urgente", "type": "toggle" }, { "key": "productos", "type": "list" },
        ])
    }

    #[test]
    fn the_schema_asks_for_every_field_and_lets_them_be_empty() {
        let schema = Shape::new(&rows(), false).unwrap().schema();
        assert_eq!(schema["required"], json!(["nombre", "total", "urgente", "productos"]));
        assert_eq!(schema["properties"]["nombre"], json!({ "type": ["string", "null"], "description": "Quién escribe" }));
        assert_eq!(schema["properties"]["productos"], json!({ "type": "array", "items": { "type": "string" } }));
        let many = Shape::new(&rows(), true).unwrap().schema();
        assert_eq!(many["properties"]["items"]["items"], schema);

        assert!(Shape::new(&json!([]), false).is_err());
        assert!(Shape::new(&json!(vec![json!({ "key": "a", "type": "text" }); 17]), false).is_err());
    }

    #[test]
    fn the_answer_always_has_every_field_with_its_type() {
        let shape = Shape::new(&rows(), false).unwrap();
        let answer = json!({ "nombre": 7, "total": " 12.5 ", "sobra": true });
        assert_eq!(shape.read(&answer).unwrap(), json!({ "nombre": "7", "total": 12.5, "urgente": null, "productos": [] }));
        assert!(shape.read(&json!({ "total": "doce" })).unwrap_err().contains("«total» debía ser un número"));
        assert!(shape.read(&json!({ "productos": [{ "a": 1 }] })).is_err());

        let many = Shape::new(&json!([{ "key": "a", "type": "text" }]), true).unwrap();
        assert_eq!(many.read(&json!({ "items": [{ "a": "x" }, {}] })).unwrap(), json!({ "items": [{ "a": "x" }, { "a": null }] }));
        assert!(many.read(&json!({ "a": "x" })).is_err());
    }
}
