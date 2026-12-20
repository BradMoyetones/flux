use std::collections::{HashSet, VecDeque};

use async_trait::async_trait;
use serde::Deserialize;
use serde_json::Value;

use super::Source;
use crate::engine::registry::Failure;
use crate::engine::spec::{Connector, Field, NodeSpec};
use crate::plugins::google::gmail::{describe, API};
use crate::plugins::google::{account, url};
use crate::plugins::trigger;
use crate::services::google::Session;

/// Lo que puede tardar Gmail en encontrar un correo que ya llegó, en segundos.
const MARGIN: i64 = 300;
/// Lo más que da Gmail de una vez.
// shortcut: si llegan más mientras no hay conexión, los más antiguos se pierden; pedir más páginas si a alguien le pasa.
const MAX: u32 = 500;

pub fn spec() -> NodeSpec {
    NodeSpec {
        node_type: "gmail_message",
        label: "Correo de Gmail",
        description: "Empieza solo cuando te llega un correo. Una vez por cada correo.",
        icon: "Mail",
        connector: Some(Connector { id: "gmail", account: "account" }),
        summary: &["query", "account"],
        fields: vec![
            account("gmail-account"),
            Field::text("query", "Solo los correos")
                .placeholder("from:banco has:attachment")
                .help("Se escribe como en el buscador de Gmail. Vacío, los que llegan a Recibidos. Se mira cada minuto mientras Flux está abierto; los que envías tú no cuentan."),
        ],
        ..trigger::base()
    }
}

#[derive(Deserialize)]
pub struct Mail {
    query: String,
    /// Cuándo llegó el último que se conoce, con la hora de Gmail: la de este equipo puede estar mal.
    #[serde(skip)]
    since: Option<i64>,
    #[serde(skip)]
    seen: HashSet<String>,
}

impl Mail {
    fn search(&self, since: Option<i64>) -> String {
        let own = self.query.trim();
        let wanted = if own.is_empty() { "in:inbox".to_string() } else { format!("({own})") };
        let after = since.map(|since| format!(" after:{}", since - MARGIN)).unwrap_or_default();
        format!("{wanted} -from:me{after}")
    }
}

/// Del más nuevo al más antiguo.
async fn list(gmail: &Session<'_>, query: &str, limit: u32) -> Result<Vec<String>, Failure> {
    let found = gmail.get(API, &[("q", query), ("maxResults", &limit.to_string())]).await?;
    let ids = found["messages"].as_array().into_iter().flatten().filter_map(|m| m["id"].as_str());
    Ok(ids.map(String::from).collect())
}

fn received(message: &Value) -> Option<i64> {
    message["internalDate"].as_str()?.parse::<i64>().ok().map(|ms| ms / 1000)
}

#[async_trait]
impl Source for Mail {
    async fn look(&mut self, gmail: &Session<'_>, found: &mut VecDeque<Value>) -> Result<(), Failure> {
        let Some(since) = self.since else {
            let seen = list(gmail, &self.search(None), MAX).await?;
            // El último de todos, cumpla o no el filtro: lo que llegue será posterior.
            self.since = match list(gmail, "", 1).await?.first() {
                Some(id) => received(&gmail.get(&url(API, &[id]), &[("format", "minimal")]).await?),
                None => Some(MARGIN),
            };
            self.seen = seen.into_iter().collect();
            return Ok(());
        };
        for id in list(gmail, &self.search(Some(since)), MAX).await?.into_iter().rev() {
            if self.seen.contains(&id) {
                continue;
            }
            match gmail.get(&url(API, &[&id]), &[("format", "full")]).await {
                Ok(message) => {
                    self.since = self.since.max(received(&message));
                    found.push_back(describe(&message));
                }
                // Lo borraron justo antes de leerlo.
                Err(failure) if failure.permanent => {}
                Err(failure) => return Err(failure),
            }
            self.seen.insert(id);
        }
        Ok(())
    }

    async fn latest(&self, gmail: &Session<'_>) -> Result<Value, Failure> {
        let found = list(gmail, &self.search(None), 1).await?;
        let id = found.first().ok_or_else(|| Failure::permanent("No hay ningún correo así con el que probar"))?;
        Ok(describe(&gmail.get(&url(API, &[id]), &[("format", "full")]).await?))
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn the_filter_never_includes_what_the_person_sends() {
        let search = |query: &str, since| serde_json::from_value::<Mail>(json!({ "query": query })).unwrap().search(since);
        assert_eq!(search(" ", None), "in:inbox -from:me");
        assert_eq!(search("from:a OR from:b", Some(1_000)), "(from:a OR from:b) -from:me after:700");
    }
}
