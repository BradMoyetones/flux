use std::collections::{HashSet, VecDeque};

use async_trait::async_trait;
use chrono::{DateTime, Duration, SecondsFormat, Utc};
use serde::Deserialize;
use serde_json::Value;

use super::Source;
use crate::engine::registry::Failure;
use crate::engine::spec::{Connector, Field, NodeSpec};
use crate::plugins::google::calendar::{describe, find_calendar, API};
use crate::plugins::google::{account, url};
use crate::plugins::trigger;
use crate::services::google::Session;

/// Lo que se mira hacia atrás al buscar eventos creados. Muy por encima de lo que se puede equivocar
/// el reloj de este equipo: los que ya estaban se apuntan la primera vez.
const BACK: Duration = Duration::days(1);

pub fn spec() -> NodeSpec {
    NodeSpec {
        node_type: "google_calendar_event",
        label: "Evento de Calendar",
        description: "Empieza solo antes de un evento, o cuando se crea uno. Una vez por cada evento.",
        icon: "CalendarDays",
        connector: Some(Connector { id: "google-calendar", account: "account" }),
        summary: &["event", "calendar", "account"],
        fields: vec![
            account("google-calendar-account"),
            Field::select("event", "Cuándo", &[("starts", "Va a empezar un evento"), ("created", "Se crea un evento")])
                .help("Se mira cada minuto mientras Flux está abierto."),
            Field::number("minutes", "Minutos antes", 10)
                .when("event", ["starts"])
                .help("0 es a su hora. Los de todo el día y los que rechazaste no cuentan."),
            Field::text("calendar", "Calendario").placeholder("El principal").help("Su nombre, como se ve en Google Calendar."),
        ],
        ..trigger::base()
    }
}

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "camelCase")]
enum When {
    Starts,
    Created,
}

#[derive(Deserialize)]
pub struct Events {
    event: When,
    /// Solo si es antes de que empiece.
    #[serde(default)]
    minutes: i64,
    calendar: String,
    /// La primera y la última vez que se miró.
    #[serde(skip)]
    looked: Option<(DateTime<Utc>, DateTime<Utc>)>,
    #[serde(skip)]
    seen: HashSet<String>,
}

impl Events {
    fn ahead(&self) -> Duration {
        Duration::minutes(self.minutes.clamp(0, 60 * 24 * 28))
    }

    async fn list(&self, google: &Session<'_>, query: &[(&str, &str)]) -> Result<Vec<Value>, Failure> {
        let calendar = find_calendar(google, self.calendar.trim()).await?;
        let mut found = google.get(&url(API, &["calendars", &calendar, "events"]), query).await?;
        Ok(found["items"].as_array_mut().map(std::mem::take).unwrap_or_default())
    }

    /// De los que dio Calendar, los que toca contar ahora.
    fn news(&mut self, events: &[Value], now: DateTime<Utc>) -> Vec<Value> {
        let looked = self.looked;
        self.looked = Some((looked.map_or(now, |(first, _)| first), now));
        let at = |value: &Value| value.as_str().and_then(|text| DateTime::parse_from_rfc3339(text).ok()).map(|at| at.to_utc());
        let mut news = Vec::new();
        for event in events {
            let id = event["id"].as_str().unwrap_or_default();
            let key = match self.event {
                When::Starts => {
                    let Some(start) = at(&event["start"]["dateTime"]).filter(|start| *start - self.ahead() <= now) else { continue };
                    // Si ya había empezado la última vez, lo apuntaron tarde.
                    if declined(event) || looked.is_some_and(|(_, last)| start <= last) {
                        continue;
                    }
                    // Si lo cambian de hora, vuelve a contar.
                    format!("{id} {start}")
                }
                When::Created => {
                    // Mover un día de uno que se repite crea otro, y el evento es el mismo.
                    let old = looked.is_some_and(|(first, _)| at(&event["created"]).is_none_or(|created| created < first - BACK));
                    if old || event["recurringEventId"].is_string() || event["status"] == "cancelled" {
                        continue;
                    }
                    id.to_string()
                }
            };
            if self.seen.insert(key) && looked.is_some() {
                news.push(describe(event));
            }
        }
        news
    }
}

fn declined(event: &Value) -> bool {
    event["attendees"].as_array().into_iter().flatten().any(|guest| guest["self"] == true && guest["responseStatus"] == "declined")
}

fn stamp(moment: DateTime<Utc>) -> String {
    moment.to_rfc3339_opts(SecondsFormat::Secs, true)
}

#[async_trait]
impl Source for Events {
    async fn look(&mut self, google: &Session<'_>, found: &mut VecDeque<Value>) -> Result<(), Failure> {
        let now = Utc::now();
        let events = match self.event {
            When::Starts => {
                let until = stamp(now + self.ahead() + Duration::minutes(1));
                self.list(google, &[("timeMin", &stamp(now)), ("timeMax", &until), ("singleEvents", "true"), ("orderBy", "startTime"), ("maxResults", "2500")]).await?
            }
            When::Created => {
                let since = stamp(self.looked.map_or(now, |(_, last)| last) - BACK);
                self.list(google, &[("updatedMin", &since), ("orderBy", "updated"), ("maxResults", "2500")]).await?
            }
        };
        found.extend(self.news(&events, now));
        Ok(())
    }

    async fn latest(&self, google: &Session<'_>) -> Result<Value, Failure> {
        let events = self.list(google, &[("timeMin", &stamp(Utc::now())), ("singleEvents", "true"), ("orderBy", "startTime"), ("maxResults", "20")]).await?;
        let next = events.iter().find(|event| self.event == When::Created || event["start"]["dateTime"].is_string());
        next.map(describe).ok_or_else(|| Failure::permanent("En el calendario no hay ningún evento próximo con el que probar"))
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn at(time: &str) -> DateTime<Utc> {
        format!("2026-01-31T{time}:00Z").parse().unwrap()
    }

    fn events(event: &str) -> Events {
        serde_json::from_value(json!({ "event": event, "minutes": 15, "calendar": "" })).unwrap()
    }

    #[test]
    fn an_event_counts_once_a_while_before_it_starts() {
        let mut watched = events("starts");
        let event = |id: &str, start: &str| json!({ "id": id, "start": { "dateTime": stamp(at(start)) } });
        let mut told = |now: &str, list: &[Value]| watched.news(list, at(now)).iter().map(|e| e["id"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        let (near, far) = (event("near", "10:10"), event("far", "10:20"));
        assert!(told("10:00", &[near.clone(), far.clone()]).is_empty(), "lo que ya tocaba al empezar no cuenta");
        assert!(told("10:04", &[near.clone(), far.clone()]).is_empty());
        assert_eq!(told("10:05", &[near, far.clone()]), ["far"]);
        assert!(told("10:06", &[far]).is_empty());
        assert_eq!(told("10:07", &[event("far", "10:21")]), ["far"], "cambió de hora");
        assert_eq!(told("10:08", &[event("sudden", "10:09"), event("late", "09:00")]), ["sudden"]);
        // El equipo durmió una hora: mejor tarde que nunca.
        assert_eq!(told("11:30", &[event("slept", "11:00")]), ["slept"]);
        let mut no = event("no", "11:40");
        no["attendees"] = json!([{ "self": true, "responseStatus": "declined" }]);
        assert!(told("11:31", &[no, json!({ "id": "day", "start": { "date": "2026-01-31" } })]).is_empty());
    }

    #[test]
    fn a_changed_event_is_not_a_created_one() {
        let mut watched = events("created");
        let event = |id: &str, created: &str| json!({ "id": id, "created": created });
        let old = event("old", "2025-01-01T00:00:00Z");
        let recent = event("recent", "2026-01-31T09:00:00Z");
        assert!(watched.news(std::slice::from_ref(&recent), at("10:00")).is_empty());
        let mut moved = event("recent_1", "2026-01-31T10:00:30Z");
        moved["recurringEventId"] = json!("recent");
        let news = watched.news(&[recent, old, moved, event("new", "2026-01-31T10:00:30Z")], at("10:01"));
        assert_eq!(news.iter().map(|e| &e["id"]).collect::<Vec<_>>(), ["new"]);
    }
}
