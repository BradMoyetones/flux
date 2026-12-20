use std::collections::VecDeque;
use std::ops::Range;

use async_trait::async_trait;
use serde::Deserialize;
use serde_json::Value;

use super::Source;
use crate::engine::registry::Failure;
use crate::engine::spec::{Connector, Field, NodeSpec};
use crate::plugins::google::sheets::{Tab, Table};
use crate::plugins::google::{account, id_in};
use crate::plugins::trigger;
use crate::services::google::Session;

pub fn spec() -> NodeSpec {
    NodeSpec {
        node_type: "google_sheets_row",
        label: "Fila nueva en Sheets",
        description: "Empieza solo cuando aparece una fila en una hoja de cálculo. Una vez por cada fila.",
        icon: "Sheet",
        connector: Some(Connector { id: "google-sheets", account: "account" }),
        summary: &["sheet", "account"],
        fields: vec![
            account("google-sheets-account"),
            Field::text("spreadsheet", "Hoja de cálculo")
                .required()
                .placeholder("https://docs.google.com/spreadsheets/d/…")
                .help("Pega su enlace. También la de las respuestas de un formulario de Google."),
            Field::text("sheet", "Pestaña")
                .placeholder("La primera")
                .help("Su primera fila debe tener los nombres de las columnas. Se mira cada minuto mientras Flux está abierto, y una fila cuenta cuando lleva un minuto sin cambiar."),
        ],
        ..trigger::base()
    }
}

type Row = Vec<Value>;

// shortcut: lee la pestaña entera cada vez, y una columna que cambia sola a cada rato, como `=AHORA()`,
// hace que ninguna fila se quede quieta; mirar solo el final o elegir columnas si a alguien le pasa.
#[derive(Deserialize)]
pub struct Rows {
    spreadsheet: String,
    sheet: String,
    /// Las que ya se contaron o estaban al empezar.
    #[serde(skip)]
    known: Option<Vec<Row>>,
    /// Las que había la última vez.
    #[serde(skip)]
    last: Vec<Row>,
}

impl Rows {
    async fn table(&self, google: &Session<'_>) -> Result<Table, Failure> {
        Tab::open(google, id_in(&self.spreadsheet), self.sheet.trim()).await?.table().await
    }

    fn news(&mut self, table: &Table) -> Vec<Value> {
        let places = table.written();
        let mut now: Vec<Row> = places.iter().map(|&row| table.rows[row].clone()).collect();
        let last = std::mem::replace(&mut self.last, now.clone());
        let Some(known) = &self.known else {
            self.known = Some(now);
            return Vec::new();
        };
        // Alguien puede estar escribiéndola: cuenta cuando sigue igual la vez siguiente.
        let (ready, unfinished): (Vec<_>, Vec<_>) = added(known, &now).partition(|&new| last.contains(&now[new]));
        for new in unfinished.into_iter().rev() {
            now.remove(new);
        }
        self.known = Some(now);
        ready.into_iter().map(|new| table.describe(places[new])).collect()
    }
}

/// Dónde están las filas de más. Pueden no estar al final, y lo demás puede haber cambiado a la vez.
fn added(before: &[Row], now: &[Row]) -> Range<usize> {
    let more = now.len().saturating_sub(before.len());
    let start = before.iter().zip(now).take_while(|(a, b)| a == b).count();
    let rest = before.len().min(now.len()) - start;
    let end = before.iter().rev().zip(now.iter().rev()).take(rest).take_while(|(a, b)| a == b).count();
    let end = now.len() - end;
    end - more..end
}

#[async_trait]
impl Source for Rows {
    async fn look(&mut self, google: &Session<'_>, found: &mut VecDeque<Value>) -> Result<(), Failure> {
        let table = self.table(google).await?;
        found.extend(self.news(&table));
        Ok(())
    }

    async fn latest(&self, google: &Session<'_>) -> Result<Value, Failure> {
        let table = self.table(google).await?;
        let last = table.written().pop().ok_or_else(|| Failure::permanent("La pestaña no tiene ninguna fila con la que probar"))?;
        Ok(table.describe(last))
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_row_counts_once_when_it_is_finished_wherever_it_is() {
        let mut watched: Rows = serde_json::from_value(json!({ "spreadsheet": "x", "sheet": "" })).unwrap();
        let mut told = |rows: Value| {
            let mut sheet = vec![json!(["Pedido", "Cliente"])];
            sheet.extend(rows.as_array().unwrap().clone());
            watched.news(&Table::new(&json!(sheet))).iter().map(|row| (row["Pedido"].as_i64().unwrap(), row["_row"].as_i64().unwrap())).collect::<Vec<_>>()
        };
        assert!(told(json!([[1, "Ana"], [2, "Luis"]])).is_empty());
        assert!(told(json!([[1, "Ana"], [2, "Luis"], [3]])).is_empty(), "a medio escribir");
        assert!(told(json!([[1, "Ana"], [2, "Luis"], [3, "Eva"]])).is_empty());
        // Termina una mientras empieza otra, y alguien corrige una antigua.
        assert_eq!(told(json!([[1, "Ana María"], [2, "Luis"], [3, "Eva"], [4]])), [(3, 4)]);
        assert_eq!(told(json!([[1, "Ana María"], [2, "Luis"], [3, "Eva"], [4]])), [(4, 5)]);
        // Borrar, ordenar y editar no son filas nuevas.
        assert!(told(json!([[3, "Eva"], [2, "Luis"], [4, "Leo"]])).is_empty());
        // Entra en medio, con un hueco delante.
        let inserted = json!([[3, "Eva"], [], [5, "Sol"], [2, "Luis"], [4, "Leo"]]);
        assert!(told(inserted.clone()).is_empty());
        assert_eq!(told(inserted.clone()), [(5, 4)]);
        assert!(told(inserted).is_empty());
    }
}
