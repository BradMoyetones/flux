//! Resuelve las expresiones `{{ ... }}` de la configuración de un nodo.
//!
//! Si una expresión no se puede resolver devuelve `Err` (el nodo falla con un mensaje
//! claro) en lugar de enviar el texto `{{...}}` al destino.

use std::sync::OnceLock;

use regex::{Captures, Regex};
use serde_json::{json, Map, Value};

use super::context::ExecutionContext;
use super::spec::{active_fields, Field, FieldKind};
use crate::models::workflow::{FlowInput, Given, InputKind};

/// Deja la configuración lista para ejecutar: solo los campos que se aplican, con su
/// valor inicial si faltan, las expresiones resueltas y el tipo que declara cada uno.
pub fn resolve_fields(fields: &[Field], saved: &Value, ctx: &ExecutionContext) -> Result<Value, String> {
    let empty = Map::new();
    let saved = saved.as_object().unwrap_or(&empty);
    let mut config = Map::new();

    // Lo que el nodo no describe llega igual: puede venir de un archivo editado a mano.
    for (key, value) in saved {
        if !fields.iter().any(|f| f.key == key) {
            config.insert(key.clone(), render_texts(value, ctx)?);
        }
    }
    for field in active_fields(fields, saved) {
        let value = resolve_field(field, saved.get(field.key), ctx)?;
        if field.required && value.as_str().is_some_and(|v| v.trim().is_empty()) {
            return Err(format!("Falta «{}»", field.label));
        }
        config.insert(field.key.to_string(), value);
    }
    Ok(Value::Object(config))
}

fn resolve_field(field: &Field, saved: Option<&Value>, ctx: &ExecutionContext) -> Result<Value, String> {
    let saved = saved.filter(|v| !v.is_null()).unwrap_or(&field.default);
    match (&field.kind, saved) {
        (FieldKind::Number { .. }, Value::String(template)) => match render(template, ctx)? {
            Value::String(text) if text.trim().is_empty() => Ok(field.default.clone()),
            Value::String(text) => to_number(field.label, &text),
            value => Ok(value),
        },
        (FieldKind::Toggle, Value::String(template)) => match render(template, ctx)? {
            Value::String(text) => Ok(Value::Bool(text.trim() == "true")),
            value => Ok(value),
        },
        (FieldKind::Json, Value::String(template)) => render_json(template, ctx).map(Value::String),
        (FieldKind::Json, value) => Ok(Value::String(render_texts(value, ctx)?.to_string())),
        (FieldKind::Number { .. } | FieldKind::Toggle | FieldKind::Hidden | FieldKind::Code { .. }, value) => Ok(value.clone()),
        (FieldKind::KeyValue { .. } | FieldKind::WorkflowInputs { .. }, Value::Array(rows)) => rows
            .iter()
            .filter(|row| row["enabled"] != false && row["key"].as_str().is_some_and(|key| !key.trim().is_empty()))
            .map(|row| {
                let value = row["value"].as_str().map_or(Ok(row["value"].clone()), |text| render(text, ctx))?;
                Ok(json!({ "key": row["key"].as_str().map(str::trim), "value": value, "file": row["file"] == true }))
            })
            .collect(),
        (FieldKind::Cases, Value::Array(rows)) => rows
            .iter()
            .map(|row| Ok(json!({ "id": to_text(&row["id"]), "value": render_text(&to_text(&row["value"]), ctx)? })))
            .collect(),
        (FieldKind::Shape, Value::Array(rows)) => rows
            .iter()
            .filter(|row| row["key"].as_str().is_some_and(|key| !key.trim().is_empty()))
            .map(|row| Ok(json!({ "key": row["key"].as_str().map(str::trim), "type": row["type"], "help": render_text(&to_text(&row["help"]), ctx)? })))
            .collect(),
        (FieldKind::KeyValue { .. } | FieldKind::WorkflowInputs { .. } | FieldKind::Cases | FieldKind::Shape, _) => Err(format!("«{}» debe ser una lista", field.label)),
        (FieldKind::Secret, value) => {
            let secret = render_text(&to_text(value), ctx)?;
            ctx.hide(&secret);
            Ok(Value::String(secret))
        }
        (FieldKind::Text { .. } | FieldKind::DateTime | FieldKind::Select { .. } | FieldKind::Custom { .. }, value) => {
            render_text(&to_text(value), ctx).map(Value::String)
        }
    }
}

fn to_number(label: &str, text: &str) -> Result<Value, String> {
    serde_json::from_str::<serde_json::Number>(text.trim())
        .map(Value::Number)
        .map_err(|_| format!("«{label}» debe ser un número y es '{text}'"))
}

/// Deja en `ctx` los datos de entrada del flujo, cada uno con su tipo. El `Err` es el primero
/// que no vale; los demás quedan listos igual, para probar un nodo que no lo usa.
pub fn resolve_inputs(inputs: &[FlowInput], given: &Given, ctx: &ExecutionContext) -> Result<(), String> {
    let values: Vec<_> = inputs.iter().map(|input| (input.key.clone(), resolve_input(input, given, ctx))).collect();
    let error = values.iter().find_map(|(_, value)| value.clone().err());
    ctx.set_inputs(values.into_iter().collect());
    error.map_or(Ok(()), Err)
}

fn resolve_input(input: &FlowInput, given: &Given, ctx: &ExecutionContext) -> Result<Value, String> {
    if input.is_missing(given) {
        return Err(input.missing_error());
    }
    let value = match input.value(given) {
        Value::String(template) if input.is_template(given) => render(template, ctx)?,
        value => value.clone(),
    };
    match input.kind {
        InputKind::Number if !value.is_number() => to_number(&input.key, &to_text(&value)),
        InputKind::Number => Ok(value),
        InputKind::Toggle => Ok(Value::Bool(to_text(&value).trim() == "true")),
        InputKind::Text => Ok(Value::String(to_text(&value))),
    }
}

fn expressions() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\{\{\s*(.+?)\s*\}\}").unwrap())
}

/// Los datos que se leen del nodo llamado como uno de `names` en los textos de `value`, sin repetir:
/// de `{{nodo.cliente.id}}`, `cliente`.
pub fn references(value: &Value, names: &[&str]) -> Vec<String> {
    let mut found = Vec::new();
    let mut pending = vec![value];
    while let Some(value) = pending.pop() {
        match value {
            Value::String(text) => {
                for caps in expressions().captures_iter(text) {
                    let Some((root, path)) = parts(&caps).1.split_once('.') else { continue };
                    let key = path.strip_prefix("data.").unwrap_or(path).split('.').next().unwrap_or_default();
                    if names.contains(&root) && !key.is_empty() && !found.iter().any(|known| known == key) {
                        found.push(key.to_string());
                    }
                }
            }
            Value::Array(items) => pending.extend(items.iter().rev()),
            Value::Object(map) => pending.extend(map.values().rev()),
            _ => {}
        }
    }
    found
}

/// Sustituye cada expresión por lo que devuelva `insert`, que recibe el texto que va
/// entre la expresión anterior y esta.
fn replace(
    template: &str,
    ctx: &ExecutionContext,
    mut insert: impl FnMut(&str, Value) -> String,
) -> Result<String, String> {
    let mut out = String::with_capacity(template.len());
    let mut last = 0;
    for caps in expressions().captures_iter(template) {
        let (whole, expression) = parts(&caps);
        let before = &template[last..whole.start()];
        out.push_str(before);
        out.push_str(&insert(before, resolve(expression, ctx)?));
        last = whole.end();
    }
    out.push_str(&template[last..]);
    Ok(out)
}

fn parts<'t>(caps: &Captures<'t>) -> (regex::Match<'t>, &'t str) {
    (caps.get(0).unwrap(), caps.get(1).unwrap().as_str())
}

pub fn render_text(template: &str, ctx: &ExecutionContext) -> Result<String, String> {
    replace(template, ctx, |_, value| to_text(&value))
}

/// Como `render_text`, pero si todo el texto es una sola expresión conserva su tipo.
fn render(template: &str, ctx: &ExecutionContext) -> Result<Value, String> {
    if let Some(caps) = expressions().captures(template) {
        let (whole, expression) = parts(&caps);
        if whole.len() == template.len() {
            return resolve(expression, ctx);
        }
    }
    render_text(template, ctx).map(Value::String)
}

/// Inserta en un texto JSON. Entre comillas el valor se escapa, para que unas comillas o
/// un salto de línea no rompan el documento. Fuera de ellas va tal cual, así se puede
/// insertar un número o un objeto entero.
fn render_json(template: &str, ctx: &ExecutionContext) -> Result<String, String> {
    let mut quoted = false;
    replace(template, ctx, |before, value| {
        let mut escaped = false;
        for c in before.chars() {
            match c {
                _ if escaped => escaped = false,
                '\\' => escaped = true,
                '"' => quoted = !quoted,
                _ => {}
            }
        }
        match value {
            Value::String(text) if !quoted => text,
            value if !quoted => value.to_string(),
            value => {
                let literal = Value::String(to_text(&value)).to_string();
                literal[1..literal.len() - 1].to_string()
            }
        }
    })
}

/// Resuelve los textos que haya dentro de un valor.
fn render_texts(value: &Value, ctx: &ExecutionContext) -> Result<Value, String> {
    Ok(match value {
        Value::String(text) => Value::String(render_text(text, ctx)?),
        Value::Object(map) => Value::Object(
            map.iter().map(|(k, v)| Ok((k.clone(), render_texts(v, ctx)?))).collect::<Result<_, String>>()?,
        ),
        Value::Array(items) => Value::Array(items.iter().map(|v| render_texts(v, ctx)).collect::<Result<_, _>>()?),
        other => other.clone(),
    })
}

pub fn to_text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Null => String::new(),
        // 999.0 se lee 999. A partir de 2^53 un decimal ya no distingue enteros seguidos.
        Value::Number(n) if n.is_f64() => match n.as_f64() {
            Some(n) if n.fract() == 0.0 && n.abs() < 9_007_199_254_740_992.0 => (n as i64).to_string(),
            _ => n.to_string(),
        },
        other => other.to_string(),
    }
}

fn resolve(expression: &str, ctx: &ExecutionContext) -> Result<Value, String> {
    let (root, path) = expression.split_once('.').unwrap_or((expression, ""));
    match root {
        "global" => resolve_global(path).map(Value::String),
        // `custom` es el nombre anterior de `vars`.
        "vars" | "custom" => ctx.variable(path).map(Value::String),
        // Un nodo pudo llamarse así antes de que existieran los datos de entrada.
        "input" if !ctx.is_node("input") => ctx.input(path),
        // `env.*` fue eliminado a propósito: los .flux son compartibles y exponer las
        // variables de entorno del proceso permitiría exfiltrar datos del equipo.
        "env" => Err("{{env.*}} ya no está disponible. Usa una variable (vars.*)".to_string()),
        node => {
            let result = ctx.result(node).ok_or_else(|| {
                format!("El nodo '{node}' no tiene resultado (¿está conectado antes de este nodo y se ejecutó con éxito?)")
            })?;
            // Valen tanto nodo.data.ruta como nodo.ruta
            let path = if path == "data" { "" } else { path.strip_prefix("data.").unwrap_or(path) };
            navigate(node, &result, path)
        }
    }
}

/// El dato que hay en `path` ("items.0.name"). `node` solo sirve para explicar el fallo.
pub fn navigate(node: &str, value: &Value, path: &str) -> Result<Value, String> {
    let mut current = value;
    let mut walked = node.to_string();
    for key in path.split('.').filter(|k| !k.is_empty()) {
        // Un array se recorre por posición: "items.0.name"
        let next = match key.parse::<usize>() {
            Ok(index) if current.is_array() => current.get(index),
            _ => current.get(key),
        };
        current = next.ok_or_else(|| format!("«{walked}» no tiene «{key}». {}", what_is_there(current, key)))?;
        walked = format!("{walked}.{key}");
    }
    Ok(current.clone())
}

/// Qué se puede pedir en lugar de `missing`: casi siempre el dato está un nivel más adentro.
fn what_is_there(value: &Value, missing: &str) -> String {
    const SHOWN: usize = 12;
    match value {
        Value::Object(map) if map.is_empty() => "Está vacío".into(),
        Value::Object(map) => {
            if let Some(parent) = map.iter().find_map(|(key, inner)| inner.get(missing).map(|_| key)) {
                return format!("Está en «{parent}.{missing}»");
            }
            let keys: Vec<_> = map.keys().take(SHOWN).map(String::as_str).collect();
            format!("Tiene: {}{}", keys.join(", "), if map.len() > SHOWN { "…" } else { "" })
        }
        Value::Array(items) if items.is_empty() => "Es una lista vacía".into(),
        Value::Array(items) => format!("Es una lista de {}: se elige uno por su posición, desde 0", items.len()),
        Value::Null => "No trajo ningún dato".into(),
        _ => "Es un solo valor, sin datos dentro".into(),
    }
}

type Now = chrono::DateTime<chrono::Local>;
type Global = (&'static str, fn(&Now) -> String);

/// Las variables `{{global.*}}`. El editor tiene las mismas en `GLOBALS` (`expression/scope.ts`), y
/// las pruebas de los dos lados leen `globals.json`: una nueva se añade en los tres sitios.
const GLOBALS: [Global; 9] = [
    ("time_pm", |now| now.format("%I:%M %p").to_string()),
    ("time_24", |now| now.format("%H:%M").to_string()),
    ("date", |now| now.format("%Y-%m-%d").to_string()),
    ("datetime", |now| now.format("%Y-%m-%d %H:%M:%S").to_string()),
    ("timestamp", |now| now.timestamp().to_string()),
    ("day_name", |now| now.format("%A").to_string()),
    ("month_name", |now| now.format("%B").to_string()),
    ("year", |now| now.format("%Y").to_string()),
    ("timeEmoji", get_clock_emoji),
];

fn resolve_global(key: &str) -> Result<String, String> {
    let (_, value) = GLOBALS.iter().find(|(name, _)| *name == key).ok_or_else(|| format!("'global.{key}' no existe"))?;
    Ok(value(&chrono::Local::now()))
}

/// Devuelve el emoji de reloj correcto para la hora actual,
/// mapeando las 24 posiciones del reloj analógico (12 horas en punto + 12 medias horas).
fn get_clock_emoji(now: &Now) -> String {
    let hour_12 = now.format("%I").to_string().parse::<u32>().unwrap_or(12);
    let minute = now.format("%M").to_string().parse::<u32>().unwrap_or(0);

    let emoji = match (hour_12, minute >= 30) {
        (1, false)  => "🕐",
        (1, true)   => "🕜",
        (2, false)  => "🕑",
        (2, true)   => "🕝",
        (3, false)  => "🕒",
        (3, true)   => "🕞",
        (4, false)  => "🕓",
        (4, true)   => "🕟",
        (5, false)  => "🕔",
        (5, true)   => "🕠",
        (6, false)  => "🕕",
        (6, true)   => "🕡",
        (7, false)  => "🕖",
        (7, true)   => "🕢",
        (8, false)  => "🕗",
        (8, true)   => "🕣",
        (9, false)  => "🕘",
        (9, true)   => "🕤",
        (10, false) => "🕙",
        (10, true)  => "🕥",
        (11, false) => "🕚",
        (11, true)  => "🕦",
        (12, false) => "🕛",
        (12, true)  => "🕧",
        _ => "🕛",
    };

    emoji.to_string()
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use serde_json::json;

    use super::*;
    use crate::state::GlobalVariable;

    fn ctx() -> ExecutionContext {
        let variables = |key: &str| match key {
            "clave" => Ok(GlobalVariable { key: key.into(), value: "s3creta".into(), secret: true }),
            _ => Err(format!("La variable '{key}' no existe")),
        };
        let ctx = ExecutionContext::new(Arc::new(variables), Arc::new(|_| None));
        ctx.set_result("consulta", json!({ "total": 42, "texto": "dijo \"hola\"\n", "nada": null, "lista": [{ "id": 7 }] }));
        ctx
    }

    #[test]
    fn values_are_found_by_path_with_or_without_data() {
        let ctx = ctx();
        let text = |t: &str| render_text(t, &ctx);
        assert_eq!(text("Hay {{consulta.total}} y {{ consulta.data.lista.0.id }}").unwrap(), "Hay 42 y 7");
        assert_eq!(text("{{vars.clave}}{{custom.clave}}").unwrap(), "s3cretas3creta");
        assert_eq!(text("{{consulta.falta}}").unwrap_err(), "«consulta» no tiene «falta». Tiene: lista, nada, texto, total");
        assert_eq!(text("{{consulta.lista.id}}").unwrap_err(), "«consulta.lista» no tiene «id». Es una lista de 1: se elige uno por su posición, desde 0");
        assert!(text("{{otro.total}}").is_err());
        assert_eq!(ctx.redact("error en s3creta"), "error en ••••");

        ctx.set_result("web", json!({ "body": { "pedidos": [] }, "statusCode": 200 }));
        assert_eq!(text("{{web.data.pedidos}}").unwrap_err(), "«web» no tiene «pedidos». Está en «body.pedidos»");
    }

    #[test]
    fn the_editor_knows_the_same_globals() {
        let moments: Value =
            serde_json::from_str(include_str!("../../../src/modules/flows/plugins/expression/globals.json")).unwrap();
        for moment in moments.as_array().unwrap() {
            let at: chrono::NaiveDateTime = moment["at"].as_str().unwrap().parse().unwrap();
            let now = at.and_local_timezone(chrono::Local).unwrap();
            let known = moment["values"].as_object().unwrap();
            assert_eq!(known.len(), GLOBALS.len());
            for (key, value) in GLOBALS {
                // `null`: depende de la zona horaria del equipo.
                let expected = known.get(key).unwrap_or_else(|| panic!("falta «{key}» en globals.json"));
                assert!(expected.is_null() || *expected == value(&now), "{key}: {expected}");
            }
        }
        assert!(resolve_global("nada").is_err());
    }

    #[test]
    fn a_whole_number_reads_without_decimals() {
        assert_eq!([json!(999.0), json!(-3.0), json!(1249.9), json!(7), json!(1e20)].map(|n| to_text(&n)), ["999", "-3", "1249.9", "7", "1e+20"]);
    }

    #[test]
    fn quotes_inside_a_value_do_not_break_a_json_body() {
        let body = render_json(
            r#"{"nota \"1\"": "{{consulta.texto}}", "n": {{consulta.total}}, "nada": {{consulta.nada}}, "t": "{{consulta.total}}", "lista": {{consulta.lista}}}"#,
            &ctx(),
        )
        .unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&body).unwrap(),
            json!({ "nota \"1\"": "dijo \"hola\"\n", "n": 42, "nada": null, "t": "42", "lista": [{ "id": 7 }] })
        );
    }

    #[test]
    fn each_field_gets_the_type_it_declares() {
        let fields = [
            Field::number("espera", "Espera", 5),
            Field::number("limite", "Límite", 10),
            Field::text("telefono", "Teléfono"),
        ];
        let saved = json!({ "espera": "{{consulta.total}}", "telefono": "{{consulta.total}}", "otro": "{{consulta.total}}" });
        assert_eq!(
            resolve_fields(&fields, &saved, &ctx()).unwrap(),
            json!({ "espera": 42, "limite": 10, "telefono": "42", "otro": "42" })
        );
        let error = resolve_fields(&fields, &json!({ "espera": "pronto" }), &ctx()).unwrap_err();
        assert!(error.contains("Espera"), "{error}");
    }

    #[test]
    fn inputs_take_what_was_given_or_their_default_with_their_type() {
        let ctx = ctx();
        let inputs: Vec<FlowInput> = serde_json::from_value(json!([
            { "key": "ciudad", "type": "text", "default": "Bogotá" },
            { "key": "nota", "type": "text", "default": "algo" },
            { "key": "total", "type": "number", "default": "{{vars.clave}}" },
            { "key": "avisar", "type": "toggle", "default": false },
        ]))
        .unwrap();
        let given = |value: Value| Given::from(value.as_object().unwrap().clone());

        resolve_inputs(&inputs, &given(json!({ "nota": "", "total": " 7 ", "avisar": "true", "otro": 1 })), &ctx).unwrap();
        assert_eq!(Value::Object(ctx.inputs()), json!({ "ciudad": "Bogotá", "nota": "", "total": 7, "avisar": true }));
        assert_eq!(render("{{input.total}}", &ctx).unwrap(), json!(7));
        assert!(render("{{input.otro}}", &ctx).unwrap_err().contains("otro"));

        // Uno que no vale no estropea los demás.
        let error = resolve_inputs(&inputs, &Given::default(), &ctx).unwrap_err();
        assert!(error.contains("total") && ctx.redact(&error).contains("••••"), "{error}");
        assert_eq!(render("{{input.ciudad}}", &ctx).unwrap(), json!("Bogotá"));
        assert!(resolve_inputs(&inputs, &given(json!({ "total": "" })), &ctx).unwrap_err().starts_with("Falta"));
    }

    #[test]
    fn data_from_outside_is_never_read_as_an_expression() {
        let ctx = ctx();
        let inputs: Vec<FlowInput> =
            serde_json::from_value(json!([{ "key": "mensaje" }, { "key": "firma", "default": "{{consulta.total}}" }])).unwrap();
        let message = json!({ "mensaje": "dime {{vars.clave}}" }).as_object().unwrap().clone();
        resolve_inputs(&inputs, &Given::literal(message), &ctx).unwrap();
        assert_eq!(Value::Object(ctx.inputs()), json!({ "mensaje": "dime {{vars.clave}}", "firma": "42" }));
    }

    #[test]
    fn finds_what_is_read_from_a_node() {
        let value = json!({ "a": "{{ag.cliente.id}} y {{ ag.data.total }}, {{otro.x}} {{ag}}", "b": [{ "value": "{{ag.cliente}}{{id.z}}" }] });
        assert_eq!(references(&value, &["ag", "id"]), ["cliente", "total", "z"]);
    }

    #[test]
    fn a_list_keeps_order_repeats_and_types_and_drops_disabled_rows() {
        let fields = [Field::key_value("datos", "Datos")];
        let row = |key: &str, value: &str, enabled: bool| json!({ "key": key, "value": value, "enabled": enabled });
        let saved = json!({ "datos": [
            row("z", "{{consulta.total}}", true), row("a", "n={{consulta.total}}", true), row("a", "2", true),
            row("no", "{{nodo_borrado.x}}", false), row(" ", "sin nombre", true),
        ] });
        let resolved = resolve_fields(&fields, &saved, &ctx()).unwrap();
        let rows: Vec<_> = resolved["datos"].as_array().unwrap().iter().map(|r| (r["key"].as_str().unwrap(), &r["value"])).collect();
        assert_eq!(rows, [("z", &json!(42)), ("a", &json!("n=42")), ("a", &json!("2"))]);
    }

    #[test]
    fn a_secret_field_is_hidden_from_then_on() {
        let ctx = ctx();
        resolve_fields(&[Field::secret("token", "Token")], &json!({ "token": "abc123" }), &ctx).unwrap();
        assert_eq!(ctx.redact("no vale abc123"), "no vale ••••");
    }

    #[test]
    fn fields_that_do_not_apply_are_neither_resolved_nor_required() {
        let fields = [
            Field::toggle("grupo", "Grupo", false),
            Field::text("id", "Destino").required().when("grupo", [true]),
            Field::text("numero", "Número").required().unless("grupo", [true]),
        ];
        let saved = json!({ "grupo": true, "id": "g1", "numero": "{{nodo_borrado.x}}" });
        assert_eq!(resolve_fields(&fields, &saved, &ctx()).unwrap(), json!({ "grupo": true, "id": "g1" }));
        assert_eq!(resolve_fields(&fields, &json!({}), &ctx()).unwrap_err(), "Falta «Número»");
    }
}
