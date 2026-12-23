//! Descripción de un nodo: qué campos tiene, cuándo aparecen y con qué valor empiezan.
//! Es la única definición: el motor prepara la configuración con ella y la interfaz
//! dibuja el formulario y la tarjeta.

use serde::Serialize;
use serde_json::{json, Map, Value};

#[derive(Serialize, Clone, Copy, Default)]
pub struct Category {
    pub label: &'static str,
    pub icon: &'static str,
}

pub const START: Category = Category { label: "Inicio", icon: "Play" };
pub const NETWORK: Category = Category { label: "Red y APIs", icon: "Globe" };
pub const DATA: Category = Category { label: "Datos", icon: "Database" };
pub const LOGIC: Category = Category { label: "Lógica", icon: "GitBranch" };
pub const AI: Category = Category { label: "IA", icon: "BrainCircuit" };
pub const GOOGLE: Category = Category { label: "Google", icon: "Cloud" };
pub const MESSAGING: Category = Category { label: "Mensajería", icon: "MessageSquare" };
pub const CODE: Category = Category { label: "Código", icon: "Code" };

/// Una de las salidas de un nodo que elige por dónde sigue el flujo.
#[derive(Serialize, Clone, Copy)]
pub struct Port {
    pub id: &'static str,
    pub label: &'static str,
}

/// La salida por la que sigue un nodo que falla, si se eligió así en sus ajustes.
pub const ON_FAILURE: &str = "error";

/// Las salidas de un nodo que repite (`NodeSpec::repeats`): por la primera va cada vuelta, o las
/// herramientas de un agente; por la segunda sigue el flujo cuando acaban todas.
pub const EACH: &str = "each";
pub const DONE: &str = "done";

/// El nodo se puede rellenar a partir de un texto pegado (`NodePlugin::import`).
#[derive(Serialize, Clone, Copy)]
pub struct Import {
    pub label: &'static str,
    pub placeholder: &'static str,
    /// De dónde sale ese texto.
    pub help: &'static str,
    /// Lo contrario: copiar el nodo como ese texto (`NodePlugin::export`).
    pub export: &'static str,
}

/// El servicio con cuentas que usa un nodo. Se conecta en Ajustes › Conexiones.
#[derive(Serialize, Clone, Copy)]
pub struct Connector {
    pub id: &'static str,
    /// El campo con la cuenta.
    pub account: &'static str,
}

#[derive(Serialize, Clone, Default)]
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
    /// Vacío si el nodo tiene una sola salida.
    pub outputs: &'static [Port],
    /// El campo `Cases` que añade una salida por cada caso, delante de `outputs`.
    #[serde(rename = "outputsFrom")]
    pub outputs_from: Option<&'static str>,
    /// Lo que cuelga de su salida `EACH` se ejecuta varias veces. Si el nodo termina sin elegir
    /// salida, una por cada elemento de los `items` que devuelve (`engine::repeat`); si no, las que
    /// él decidió mientras corría (`engine::tools`).
    pub repeats: bool,
    pub import: Option<Import>,
    pub connector: Option<Connector>,
    /// Hace algo fuera de Flux (llama a una web, envía un mensaje): probarlo tiene efectos.
    pub external: bool,
    /// Un flujo puede empezar por él: no tiene entrada y no puede fallar.
    pub trigger: bool,
    /// Ajustes comunes a todos los nodos. Los pone el registro (`settings_for`).
    pub settings: Vec<Field>,
    /// La versión de este tipo de nodo (`models::node_versions`). La pone el registro.
    pub version: u64,
}

/// Un campo de rutas del equipo: la app le pone un botón para elegirlas.
#[derive(Serialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Browse {
    File,
    /// Varios archivos, uno por línea.
    Files,
    Folder,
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
    /// El placeholder es un ejemplo, no lo que pasa si se deja vacío: la app lo muestra como «p. ej. …».
    pub example: bool,
    pub browse: Option<Browse>,
    /// El lenguaje en el que se escribe un texto de varias líneas, para editarlo como código. Resuelve las `{{ }}`.
    pub lang: Option<&'static str>,
    /// Valores habituales que la app ofrece al escribir.
    pub suggestions: &'static [&'static str],
    /// Este campo abre una pestaña con este título. Los de antes de la primera van encima de todas.
    pub tab: Option<&'static str>,
    /// Este campo abre un grupo con este título.
    pub section: Option<&'static str>,
    /// El campo existe solo si se cumplen todas.
    pub when: Vec<Condition>,
}

#[derive(Serialize, Clone, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum FieldKind {
    Text { multiline: bool },
    /// Su valor se tapa en el historial y en los mensajes.
    Secret,
    /// Texto JSON: los valores insertados entre comillas se escapan.
    Json,
    Number { min: i64 },
    /// `AAAA-MM-DDTHH:MM`, o vacío.
    DateTime,
    Toggle,
    /// `retired`: opciones que ya no se ofrecen, pero siguen valiendo en los flujos que las usan.
    /// `open`: también vale uno que no esté en la lista.
    Select { options: Vec<Choice>, retired: Vec<Choice>, open: bool },
    /// Lista ordenada de `{ key, value, enabled }`. Con `files`, `file: true` indica que el
    /// valor es la ruta de un archivo.
    KeyValue { files: bool },
    /// Los datos de entrada del flujo elegido en el campo `workflow`. Se guarda y se resuelve como `KeyValue`.
    WorkflowInputs { workflow: &'static str },
    /// Lista de `{ id, value }`. Cada fila es una salida del nodo, y `id` no cambia al editarla.
    Cases,
    /// Los datos que devuelve un nodo: lista de `{ key, type, help }`, con `type` `text`, `number`,
    /// `toggle` o `list`.
    Shape,
    /// Texto que se edita con un componente propio de la interfaz.
    Custom { component: &'static str },
    /// Código o una orden: llega tal cual, sin resolver `{{ }}`, para que los datos no puedan cambiar lo que se ejecuta.
    Code { multiline: bool },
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
    /// Si no se cumple, basta con que se cumpla alguna de estas.
    pub or: Vec<Condition>,
}

impl Condition {
    fn holds(&self, fields: &[Field], config: &Map<String, Value>) -> bool {
        self.values.contains(value(fields, self.key, config)) != self.negate || self.or.iter().any(|c| c.holds(fields, config))
    }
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
            example: false,
            browse: None,
            lang: None,
            suggestions: &[],
            tab: None,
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

    pub fn code(key: &'static str, label: &'static str, multiline: bool) -> Self {
        Self::new(key, label, FieldKind::Code { multiline }, "")
    }

    pub fn secret(key: &'static str, label: &'static str) -> Self {
        Self::new(key, label, FieldKind::Secret, "")
    }

    pub fn json(key: &'static str, label: &'static str) -> Self {
        Self::new(key, label, FieldKind::Json, "")
    }

    pub fn number(key: &'static str, label: &'static str, default: i64) -> Self {
        Self::new(key, label, FieldKind::Number { min: 0 }, default)
    }

    /// `placeholder` dice qué significa dejarlo vacío.
    pub fn date_time(key: &'static str, label: &'static str) -> Self {
        Self::new(key, label, FieldKind::DateTime, "")
    }

    pub fn toggle(key: &'static str, label: &'static str, default: bool) -> Self {
        Self::new(key, label, FieldKind::Toggle, default)
    }

    /// Empieza en la primera opción.
    pub fn select(key: &'static str, label: &'static str, options: &[(&'static str, &'static str)]) -> Self {
        Self::new(key, label, FieldKind::Select { options: choices(options), retired: Vec::new(), open: false }, options[0].0)
    }

    pub fn key_value(key: &'static str, label: &'static str) -> Self {
        Self::new(key, label, FieldKind::KeyValue { files: false }, json!([]))
    }

    pub fn key_value_or_file(key: &'static str, label: &'static str) -> Self {
        Self::new(key, label, FieldKind::KeyValue { files: true }, json!([]))
    }

    pub fn workflow_inputs(key: &'static str, label: &'static str, workflow: &'static str) -> Self {
        Self::new(key, label, FieldKind::WorkflowInputs { workflow }, json!([]))
    }

    /// Empieza con dos casos por rellenar.
    pub fn cases(key: &'static str, label: &'static str) -> Self {
        Self::new(key, label, FieldKind::Cases, json!([{ "id": "1", "value": "" }, { "id": "2", "value": "" }]))
    }

    /// Empieza con un dato.
    pub fn shape(key: &'static str, label: &'static str) -> Self {
        Self::new(key, label, FieldKind::Shape, json!([{ "key": "dato_1", "type": "text", "help": "" }]))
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

    pub fn browse(mut self, kind: Browse) -> Self {
        self.browse = Some(kind);
        self
    }

    pub fn lang(mut self, name: &'static str) -> Self {
        self.lang = Some(name);
        self
    }

    /// Un valor de muestra: así no parece que el campo ya esté relleno.
    pub fn example(mut self, text: &'static str) -> Self {
        self.placeholder = Some(text);
        self.example = true;
        self
    }

    pub fn suggestions(mut self, values: &'static [&'static str]) -> Self {
        self.suggestions = values;
        self
    }

    pub fn tab(mut self, title: &'static str) -> Self {
        self.tab = Some(title);
        self
    }

    /// Un selector que también admite otro valor, escrito a mano.
    pub fn open(mut self) -> Self {
        if let FieldKind::Select { open, .. } = &mut self.kind {
            *open = true;
        }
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
        self.when.push(Condition { key, values: values.map(Into::into).to_vec(), negate, or: Vec::new() });
        self
    }

    /// Otra forma de cumplir la última condición.
    pub fn or<V: Into<Value>, const N: usize>(mut self, key: &'static str, values: [V; N]) -> Self {
        let other = Condition { key, values: values.map(Into::into).to_vec(), negate: false, or: Vec::new() };
        self.when.last_mut().expect("`or` va detrás de una condición").or.push(other);
        self
    }
}

/// Valor de un campo tal como está guardado, o el inicial si falta.
fn value<'a>(fields: &'a [Field], key: &str, config: &'a Map<String, Value>) -> &'a Value {
    config
        .get(key)
        .filter(|v| !v.is_null())
        .unwrap_or_else(|| fields.iter().find(|f| f.key == key).map_or(&Value::Null, |f| &f.default))
}

/// Campos que existen con esta configuración. Dos campos pueden compartir clave si sus
/// condiciones se excluyen.
pub fn active_fields<'a>(fields: &'a [Field], config: &'a Map<String, Value>) -> impl Iterator<Item = &'a Field> {
    fields.iter().filter(move |f| f.when.iter().all(|c| c.holds(fields, config)))
}

/// Los campos que existen con esta configuración, con su valor inicial si faltan y las `{{ }}` sin resolver.
pub fn with_defaults(fields: &[Field], config: &Map<String, Value>) -> Map<String, Value> {
    active_fields(fields, config).map(|f| (f.key.to_string(), value(fields, f.key, config).clone())).collect()
}

/// Lo que se puede ajustar en cualquier nodo que no sea un disparador.
pub fn settings_for(spec: &NodeSpec) -> Vec<Field> {
    if spec.trigger {
        return Vec::new();
    }
    let mut fields = vec![
        Field::number("retries", "Reintentos", 0).section("Si falla"),
        Field::number("retryDelayMs", "Espera entre reintentos (ms)", 1_000).unless("retries", [0]),
    ];
    if spec.repeats {
        // Volver a empezar repetiría las vueltas que ya salieron bien.
        fields.clear();
    }
    let (stop, next) = (("stop", "Detener el flujo"), ("continue", "Continuar con el siguiente"));
    let branch = ("branch", "Seguir por «Si falla»");
    // Un nodo que elige el camino no puede elegir ninguno si falla.
    let options = if spec.outputs.is_empty() { vec![stop, next, branch] } else { vec![stop, branch] };
    let after = Field::select("onError", "Después", &options)
        .help("Si el flujo sigue, el motivo queda en {{nodo.error}}, vacío si no hubo fallo.");
    fields.push(if spec.repeats { after.section("Si falla") } else { after });
    fields
}

impl NodeSpec {
    /// Fallos de la propia descripción, para los tests de los nodos.
    #[cfg(test)]
    pub fn mistakes(&self) -> Vec<String> {
        let known = |key: &str| self.fields.iter().any(|f| f.key == key);
        let conditions = self.fields.iter().flat_map(|f| &f.when).flat_map(|c| std::iter::once(c).chain(&c.or)).map(|c| c.key);
        conditions
            .chain(self.summary.iter().copied())
            .chain(self.outputs_from)
            .filter(|key| !known(key))
            .map(|key| format!("{}: no existe el campo '{key}'", self.node_type))
            .collect()
    }
}
