//! Lee y escribe hojas de cálculo. La primera fila de la hoja son los nombres de las columnas.

use std::sync::Arc;

use async_trait::async_trait;
use serde::Deserialize;
use serde_json::{json, Map, Value};

use super::{account, id_in, read, url};
use crate::engine::interpolate::to_text;
use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Connector, Field, NodeSpec, GOOGLE};
use crate::services::google::{Google, Service, Session};

pub struct SheetsPlugin(pub Arc<Google>);

const API: &str = "https://sheets.googleapis.com/v4/spreadsheets";

pub fn spec() -> NodeSpec {
    const WRITE: [&str; 2] = ["append", "update"];
    NodeSpec {
        node_type: "google_sheets",
        label: "Google Sheets",
        description: "Añade, lee y actualiza filas de una hoja de cálculo de Google.",
        icon: "Sheet",
        color: "#0f9d58",
        category: GOOGLE,
        summary: &["action", "sheet", "column", "equals"],
        external: true,
        connector: Some(Connector { id: "google-sheets", account: "account" }),
        fields: vec![
            account("google-sheets-account"),
            Field::select("action", "Acción", &[("append", "Añadir una fila"), ("read", "Leer filas"), ("update", "Actualizar filas")]),
            Field::text("spreadsheet", "Hoja de cálculo").required().placeholder("https://docs.google.com/spreadsheets/d/…").help("Pega su enlace."),
            Field::text("sheet", "Pestaña").placeholder("La primera").help("Su primera fila debe tener los nombres de las columnas."),
            Field::text("column", "Donde la columna").required().when("action", ["update"]).placeholder("Pedido"),
            Field::text("column", "Solo donde la columna").when("action", ["read"]).placeholder("Todas las filas"),
            Field::text("equals", "Sea igual a").when("action", ["update", "read"]),
            Field::key_value("values", "Columnas").when("action", WRITE).help("El nombre de cada columna y lo que va en ella."),
            Field::toggle("addMissing", "Añadir la fila si no hay ninguna", false).when("action", ["update"]),
            Field::number("limit", "Máximo de filas", 1_000).when("action", ["read"]),
            Field::toggle("interpret", "Interpretar fechas y fórmulas", false)
                .when("action", WRITE)
                .help("Como si lo escribieras a mano en la hoja. No lo uses con textos de otras personas: una fórmula suya se ejecutaría."),
        ],
        ..Default::default()
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
enum Action {
    Append(Write),
    Read { column: String, equals: Value, limit: usize },
    #[serde(rename_all = "camelCase")]
    Update {
        column: String,
        equals: Value,
        add_missing: bool,
        #[serde(flatten)]
        write: Write,
    },
}

#[derive(Deserialize)]
struct Write {
    values: Vec<Cell>,
    interpret: bool,
}

#[derive(Deserialize)]
struct Cell {
    key: String,
    value: Value,
}

#[async_trait]
impl NodePlugin for SheetsPlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    fn acts(&self, config: &Value) -> bool {
        config["action"] != "read"
    }

    async fn execute(&self, Call { config, .. }: Call<'_>) -> Result<Output, Failure> {
        let google = self.0.session(config["account"].as_str().unwrap_or_default(), Service::GoogleSheets).map_err(Failure::permanent)?;
        let action = read(config)?;
        let tab = Tab::open(&google, id_in(config["spreadsheet"].as_str().unwrap_or_default()), config["sheet"].as_str().unwrap_or_default().trim()).await?;
        let table = tab.table().await?;
        let done = match action {
            Action::Append(write) => json!({ "row": tab.append(&table, &write).await? }),
            Action::Read { column, equals, limit } => {
                let matching = table.matching(column.trim(), &equals).map_err(Failure::permanent)?;
                let rows: Vec<_> = matching.into_iter().take(limit).map(|row| table.describe(row)).collect();
                json!({ "count": rows.len(), "rows": rows })
            }
            Action::Update { column, equals, add_missing, mut write } => {
                // Una pestaña vacía no tiene columnas en las que buscar.
                let empty = table.columns.is_empty() && add_missing;
                let rows = if empty { Vec::new() } else { table.matching(column.trim(), &equals).map_err(Failure::permanent)? };
                if rows.is_empty() && add_missing {
                    if !write.values.iter().any(|cell| same(&cell.key, &column)) {
                        write.values.insert(0, Cell { key: column, value: equals });
                    }
                    json!({ "updated": 0, "added": true, "row": tab.append(&table, &write).await? })
                } else {
                    tab.update(&table, &rows, &write).await?;
                    json!({ "updated": rows.len(), "added": false, "row": rows.first().map(|row| row + 2) })
                }
            }
        };
        Ok(done.into())
    }
}

/// Una pestaña de una hoja de cálculo.
pub(super) struct Tab<'a> {
    google: &'a Session<'a>,
    id: &'a str,
    name: String,
}

impl<'a> Tab<'a> {
    pub(super) async fn open(google: &'a Session<'a>, id: &'a str, name: &str) -> Result<Self, Failure> {
        let file = google.get(&url(API, &[id]), &[("fields", "sheets.properties.title")]).await?;
        let names: Vec<_> = file["sheets"].as_array().into_iter().flatten().filter_map(|s| s["properties"]["title"].as_str()).collect();
        let found = if name.is_empty() { names.first() } else { names.iter().find(|known| same(known, name)) };
        let name = found.ok_or_else(|| Failure::permanent(format!("La hoja de cálculo no tiene la pestaña «{name}». Tiene: {}", names.join(", "))))?;
        Ok(Self { google, id, name: name.to_string() })
    }

    fn range(&self, cells: &str) -> String {
        format!("'{}'{cells}", self.name.replace('\'', "''"))
    }

    pub(super) async fn table(&self) -> Result<Table, Failure> {
        // Los números como números y las fechas como se ven, no como el número que guarda Sheets.
        let query = [("valueRenderOption", "UNFORMATTED_VALUE"), ("dateTimeRenderOption", "FORMATTED_STRING")];
        let read = self.google.get(&url(API, &[self.id, "values", &self.range("")]), &query).await?;
        Ok(Table::new(&read["values"]))
    }

    /// Devuelve el número de la fila.
    async fn append(&self, table: &Table, write: &Write) -> Result<Option<u64>, Failure> {
        if write.values.is_empty() {
            return Err(Failure::permanent("Escribe al menos una columna"));
        }
        let rows = if table.columns.is_empty() {
            // Una pestaña vacía empieza por los nombres de las columnas.
            let (names, values): (Vec<_>, Vec<_>) = write.values.iter().map(|cell| (cell.key.trim(), writable(&cell.value))).unzip();
            json!([names, values])
        } else {
            let mut row = vec![Value::Null; table.columns.len()];
            for cell in &write.values {
                row[table.column(&cell.key).map_err(Failure::permanent)?] = writable(&cell.value);
            }
            json!([row])
        };
        let query = [("valueInputOption", input_option(write)), ("insertDataOption", "INSERT_ROWS")];
        let range = format!("{}:append", self.range("!A1"));
        let done = self.google.post(&url(API, &[self.id, "values", &range]), &query, &json!({ "values": rows })).await?;
        Ok(done["updates"]["updatedRange"].as_str().and_then(last_row))
    }

    async fn update(&self, table: &Table, rows: &[usize], write: &Write) -> Result<(), Failure> {
        let mut cells = Vec::new();
        for cell in &write.values {
            let column = letters(table.column(&cell.key).map_err(Failure::permanent)?);
            // La fila 1 son los nombres.
            cells.extend(rows.iter().map(|row| json!({ "range": self.range(&format!("!{column}{}", row + 2)), "values": [[writable(&cell.value)]] })));
        }
        if cells.is_empty() {
            return Ok(());
        }
        let body = json!({ "valueInputOption": input_option(write), "data": cells });
        self.google.post(&url(API, &[self.id, "values:batchUpdate"]), &[], &body).await?;
        Ok(())
    }
}

pub(super) struct Table {
    columns: Vec<String>,
    pub(super) rows: Vec<Vec<Value>>,
}

impl Table {
    pub(super) fn new(values: &Value) -> Self {
        let mut rows = values.as_array().into_iter().flatten().map(|row| row.as_array().cloned().unwrap_or_default());
        let header = rows.next().unwrap_or_default();
        let mut rows: Vec<_> = rows.collect();
        let width = rows.iter().map(Vec::len).chain([header.len()]).max().unwrap_or_default();
        rows.iter_mut().for_each(|row| row.resize(width, json!("")));
        // Una columna sin nombre se llama como su letra.
        let name = |i| header.get(i).map(|n| to_text(n).trim().to_string()).filter(|n| !n.is_empty()).unwrap_or_else(|| letters(i));
        Self { columns: (0..width).map(name).collect(), rows }
    }

    fn column(&self, name: &str) -> Result<usize, String> {
        let found = self.columns.iter().position(|column| same(column, name));
        found.ok_or_else(|| format!("La hoja no tiene la columna «{}». Tiene: {}", name.trim(), self.columns.join(", ")))
    }

    /// Las filas con algo escrito.
    pub(super) fn written(&self) -> Vec<usize> {
        (0..self.rows.len()).filter(|&row| self.rows[row].iter().any(|cell| !to_text(cell).is_empty())).collect()
    }

    /// Las filas con algo escrito donde esa columna vale eso; sin columna, todas.
    fn matching(&self, column: &str, equals: &Value) -> Result<Vec<usize>, String> {
        let column = (!column.is_empty()).then(|| self.column(column)).transpose()?;
        let equals = to_text(equals);
        let fits = |row: &[Value]| column.is_none_or(|column| to_text(&row[column]).trim() == equals.trim());
        Ok(self.written().into_iter().filter(|&row| fits(&self.rows[row])).collect())
    }

    pub(super) fn describe(&self, row: usize) -> Value {
        let cells = self.columns.iter().cloned().zip(self.rows[row].iter().cloned());
        let mut fields: Map<_, _> = cells.collect();
        fields.insert("_row".into(), json!(row + 2));
        Value::Object(fields)
    }
}

fn same(a: &str, b: &str) -> bool {
    a.trim().to_lowercase() == b.trim().to_lowercase()
}

/// Una celda guarda un solo valor. Un número escrito a mano llega como texto, y la hoja no lo sumaría;
/// `007`, `+57` o uno más largo de lo que distingue Sheets se quedan como están.
fn writable(value: &Value) -> Value {
    let text = match value {
        Value::Number(_) | Value::Bool(_) => return value.clone(),
        other => to_text(other),
    };
    let number = text.parse::<f64>().ok().filter(|_| text.len() <= 15).map(|n| json!(n));
    number.filter(|n| to_text(n) == text).unwrap_or_else(|| json!(text))
}

fn input_option(write: &Write) -> &'static str {
    if write.interpret { "USER_ENTERED" } else { "RAW" }
}

/// 0 es A, 26 es AA.
fn letters(mut column: usize) -> String {
    let mut name = String::new();
    loop {
        name.insert(0, (b'A' + (column % 26) as u8) as char);
        match column / 26 {
            0 => return name,
            rest => column = rest - 1,
        }
    }
}

/// La fila en que acaba un rango como `'Hoja 1'!A5:C5`.
fn last_row(range: &str) -> Option<u64> {
    let cell = range.rsplit(['!', ':']).next()?;
    cell.trim_start_matches(|c: char| !c.is_ascii_digit()).parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_table_is_read_by_the_name_of_its_columns() {
        let table = Table::new(&json!([["Pedido ", "Cliente", ""], [101, "Ana", "x"], [], ["102"], [103, "Ana"]]));
        assert_eq!(table.columns, ["Pedido", "Cliente", "C"]);
        assert_eq!(table.matching("cliente", &json!("Ana ")).unwrap(), [0, 3]);
        // El número de la hoja y el texto de otro nodo son el mismo pedido.
        assert_eq!(table.matching("Pedido", &json!("101")).unwrap(), [0]);
        assert_eq!(table.matching("Pedido", &json!(102)).unwrap(), [2]);
        assert_eq!(table.matching("", &Value::Null).unwrap(), [0, 2, 3]);
        assert_eq!(table.describe(2), json!({ "Pedido": "102", "Cliente": "", "C": "", "_row": 4 }));
        assert!(table.matching("Total", &json!(1)).unwrap_err().contains("Tiene: Pedido, Cliente, C"));
        assert!(Table::new(&Value::Null).columns.is_empty());
    }

    #[test]
    fn a_number_written_by_hand_is_a_number_in_the_sheet() {
        assert_eq!(writable(&json!("12.5")), json!(12.5));
        assert_eq!(writable(&json!("-200")), json!(-200.0));
        for text in ["007", "+57", "1.0", "NaN", "inf", "1e5", "", " 5", "1234567890123456", "=SUM(A1)"] {
            assert_eq!(writable(&json!(text)), json!(text));
        }
        assert_eq!(writable(&json!(["a"])), json!("[\"a\"]"));
    }

    #[test]
    fn cells_are_named_like_in_the_sheet() {
        assert_eq!([0, 25, 26, 51, 52, 701, 702].map(letters), ["A", "Z", "AA", "AZ", "BA", "ZZ", "AAA"]);
        assert_eq!((last_row("'Hoja 1'!A5:C5"), last_row("Hoja!B12"), last_row("Hoja")), (Some(5), Some(12), None));
    }
}
