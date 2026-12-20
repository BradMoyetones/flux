//! Crea, consulta y cancela eventos de Google Calendar.

use std::sync::Arc;

use async_trait::async_trait;
use chrono::{DateTime, Duration, NaiveDate, NaiveDateTime, SecondsFormat, TimeZone, Utc};
use chrono_tz::Tz;
use reqwest::Method;
use serde::Deserialize;
use serde_json::{json, Value};

use super::{account, emails, read, url};
use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Connector, Field, NodeSpec, GOOGLE};
use crate::services::google::{Google, Service, Session};

pub struct CalendarPlugin(pub Arc<Google>);

pub(super) const API: &str = "https://www.googleapis.com/calendar/v3";
const MAX_FOUND: i64 = 250;

pub fn spec() -> NodeSpec {
    NodeSpec {
        node_type: "google_calendar",
        label: "Google Calendar",
        description: "Crea, consulta y cancela eventos de Google Calendar.",
        icon: "CalendarDays",
        color: "#4285f4",
        category: GOOGLE,
        summary: &["action", "title", "start", "query", "eventId"],
        external: true,
        connector: Some(Connector { id: "google-calendar", account: "account" }),
        fields: vec![
            account("google-calendar-account"),
            Field::select("action", "Acción", &[("create", "Crear un evento"), ("list", "Ver eventos"), ("cancel", "Cancelar un evento")]),
            Field::text("calendar", "Calendario").placeholder("El principal").help("Su nombre, como se ve en Google Calendar."),
            Field::text("title", "Título").required().when("action", ["create"]),
            Field::toggle("allDay", "Todo el día", false).when("action", ["create"]),
            Field::text("start", "Empieza")
                .required()
                .when("action", ["create"])
                .unless("allDay", [true])
                .placeholder("2026-01-31 15:00")
                .help("Año, mes, día y hora, en la zona horaria de Flux. Para hoy: {{global.date}} 15:00"),
            Field::number("minutes", "Duración (minutos)", 60).when("action", ["create"]).unless("allDay", [true]),
            Field::text("start", "Día")
                .required()
                .when("action", ["create"])
                .when("allDay", [true])
                .placeholder("2026-01-31")
                .help("Para hoy: {{global.date}}"),
            Field::multiline("description", "Descripción").when("action", ["create"]),
            Field::text("location", "Lugar").when("action", ["create"]),
            Field::text("guests", "Invitados")
                .when("action", ["create"])
                .placeholder("ana@empresa.com, luis@empresa.com")
                .help("Google les manda la invitación por correo."),
            Field::toggle("meet", "Con enlace de Google Meet", false).when("action", ["create"]),
            Field::text("from", "Desde").when("action", ["list"]).placeholder("Ahora").help("Un día o una hora. Para todo el día de hoy: {{global.date}}"),
            Field::number("days", "Días", 1).when("action", ["list"]),
            Field::text("query", "Que contengan").when("action", ["list"]).placeholder("reunión"),
            Field::text("eventId", "Evento")
                .required()
                .when("action", ["cancel"])
                .placeholder("{{google_calendar_1.events.0.id}}")
                .help("El id de un evento de otro nodo de Calendar. Google avisa a los invitados."),
        ],
        ..Default::default()
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
enum Action {
    Create(Event),
    List { from: String, days: i64, query: String },
    #[serde(rename_all = "camelCase")]
    Cancel { event_id: String },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Event {
    title: String,
    all_day: bool,
    start: String,
    /// Solo si no es de todo el día.
    #[serde(default)]
    minutes: i64,
    description: String,
    location: String,
    guests: String,
    meet: bool,
}

#[async_trait]
impl NodePlugin for CalendarPlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    fn acts(&self, config: &Value) -> bool {
        config["action"] != "list"
    }

    async fn execute(&self, Call { config, .. }: Call<'_>) -> Result<Output, Failure> {
        let google = self.0.session(config["account"].as_str().unwrap_or_default(), Service::GoogleCalendar).map_err(Failure::permanent)?;
        let zone = self.0.timezone();
        let action = read(config)?;
        let calendar = find_calendar(&google, config["calendar"].as_str().unwrap_or_default().trim()).await?;
        let events = url(API, &["calendars", &calendar, "events"]);
        let done = match action {
            Action::Create(event) => {
                let tell = if event.guests.trim().is_empty() { "none" } else { "all" };
                describe(&google.post(&events, &[("conferenceDataVersion", "1"), ("sendUpdates", tell)], &event.write(zone)?).await?)
            }
            Action::List { from, days, query } => {
                let from = if from.trim().is_empty() { Utc::now().with_timezone(&zone) } else { moment(&from, zone)? };
                let until = from + Duration::days(days.clamp(1, 3660));
                let (from, until, limit) = (stamp(from), stamp(until), MAX_FOUND.to_string());
                let mut search = vec![("timeMin", from.as_str()), ("timeMax", &until), ("maxResults", &limit), ("singleEvents", "true"), ("orderBy", "startTime")];
                search.extend((!query.trim().is_empty()).then_some(("q", query.trim())));
                let found = google.get(&events, &search).await?;
                let found: Vec<_> = found["items"].as_array().into_iter().flatten().map(describe).collect();
                json!({ "count": found.len(), "events": found })
            }
            Action::Cancel { event_id } => {
                let event = url(&events, &[event_id.trim()]);
                google.call(Method::DELETE, &event, &[("sendUpdates", "all")], None).await?;
                json!({ "id": event_id.trim() })
            }
        };
        Ok(done.into())
    }
}

impl Event {
    fn write(&self, zone: Tz) -> Result<Value, Failure> {
        let (start, end) = if self.all_day {
            let day = moment(&self.start, zone)?.date_naive();
            // El día en que acaba no cuenta.
            (json!({ "date": day }), json!({ "date": day + Duration::days(1) }))
        } else {
            let start = moment(&self.start, zone)?;
            let end = start + Duration::minutes(self.minutes.clamp(0, 60 * 24 * 365));
            let at = |moment| json!({ "dateTime": stamp(moment), "timeZone": zone.name() });
            (at(start), at(end))
        };
        let guests: Vec<_> = emails(&self.guests)?.into_iter().map(|(_, email)| json!({ "email": email })).collect();
        let mut event = json!({
            "summary": self.title, "description": self.description, "location": self.location,
            "start": start, "end": end, "attendees": guests,
        });
        if self.meet {
            let request = uuid::Uuid::new_v4().to_string();
            event["conferenceData"] = json!({ "createRequest": { "requestId": request, "conferenceSolutionKey": { "type": "hangoutsMeet" } } });
        }
        Ok(event)
    }
}

/// El id del calendario que se llama así. Vacío, el principal.
pub(super) async fn find_calendar(google: &Session<'_>, name: &str) -> Result<String, Failure> {
    if name.is_empty() || name.contains('@') {
        return Ok(if name.is_empty() { "primary" } else { name }.into());
    }
    let list = google.get(&url(API, &["users", "me", "calendarList"]), &[("maxResults", "250")]).await?;
    let calendars = list["items"].as_array().into_iter().flatten();
    let named = |c: &Value| c["summaryOverride"].as_str().or(c["summary"].as_str()).unwrap_or_default().to_string();
    if let Some(found) = calendars.clone().find(|c| named(c).to_lowercase() == name.to_lowercase()) {
        return Ok(found["id"].as_str().unwrap_or_default().into());
    }
    let names: Vec<_> = calendars.map(named).collect();
    Err(Failure::permanent(format!("No hay ningún calendario «{name}». Tienes: {}", names.join(", "))))
}

pub(super) fn describe(event: &Value) -> Value {
    let at = |side: &str| event[side]["dateTime"].as_str().or(event[side]["date"].as_str());
    let guests: Vec<_> = event["attendees"].as_array().into_iter().flatten().map(|g| &g["email"]).collect();
    json!({
        "id": event["id"],
        "title": event["summary"],
        "start": at("start"),
        "end": at("end"),
        "allDay": event["start"]["date"].is_string(),
        "description": event["description"],
        "location": event["location"],
        "guests": guests,
        "meet": event["hangoutLink"],
        "link": event["htmlLink"],
    })
}

fn stamp(moment: DateTime<Tz>) -> String {
    moment.to_rfc3339_opts(SecondsFormat::Secs, true)
}

/// Un momento escrito a mano o por otro nodo. Sin hora, cuando empieza ese día.
fn moment(text: &str, zone: Tz) -> Result<DateTime<Tz>, Failure> {
    let text = text.trim();
    if let Ok(exact) = DateTime::parse_from_rfc3339(text) {
        return Ok(exact.with_timezone(&zone));
    }
    const TIMES: [&str; 6] = ["%Y-%m-%d %H:%M", "%Y-%m-%dT%H:%M", "%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%d/%m/%Y %H:%M", "%Y-%m-%d %I:%M %p"];
    let time = TIMES.iter().find_map(|format| NaiveDateTime::parse_from_str(text, format).ok());
    let day = || ["%Y-%m-%d", "%d/%m/%Y"].iter().find_map(|format| NaiveDate::parse_from_str(text, format).ok()?.and_hms_opt(0, 0, 0));
    let found = time.or_else(day).and_then(|local| zone.from_local_datetime(&local).earliest());
    found.ok_or_else(|| Failure::permanent(format!("«{text}» no es una fecha. Escríbela como 2026-01-31 15:00")))
}

#[cfg(test)]
mod tests {
    use super::*;

    const BOGOTA: Tz = chrono_tz::America::Bogota;

    #[test]
    fn a_date_can_be_written_in_several_ways() {
        for (text, expected) in [
            ("2026-01-31 15:00", "2026-01-31T15:00:00-05:00"),
            ("2026-01-31T15:00", "2026-01-31T15:00:00-05:00"),
            ("31/01/2026 15:00", "2026-01-31T15:00:00-05:00"),
            ("2026-01-31 03:00 PM", "2026-01-31T15:00:00-05:00"),
            ("2026-01-31T20:00:00Z", "2026-01-31T15:00:00-05:00"),
            ("2026-01-31", "2026-01-31T00:00:00-05:00"),
        ] {
            assert_eq!(stamp(moment(text, BOGOTA).ok().unwrap()), expected, "{text}");
        }
        assert!(moment("mañana", BOGOTA).is_err() && moment("", BOGOTA).is_err());
    }

    #[test]
    fn an_event_lasts_what_it_is_told() {
        let event = |config: &Value| read::<Event>(config).ok().unwrap().write(BOGOTA).ok().unwrap();
        let mut config = json!({ "title": "Cita", "allDay": false, "start": "2026-01-31 23:30", "minutes": 60, "description": "", "location": "", "guests": "ana@x.com", "meet": true });
        let timed = event(&config);
        assert_eq!(timed["end"], json!({ "dateTime": "2026-02-01T00:30:00-05:00", "timeZone": "America/Bogota" }));
        assert_eq!(timed["attendees"], json!([{ "email": "ana@x.com" }]));
        assert!(timed["conferenceData"]["createRequest"]["requestId"].is_string());
        (config["allDay"], config["start"], config["meet"]) = (json!(true), json!("2026-01-31"), json!(false));
        let whole = event(&config);
        assert_eq!((&whole["start"], &whole["end"]), (&json!({ "date": "2026-01-31" }), &json!({ "date": "2026-02-01" })));
        assert_eq!(whole.get("conferenceData"), None);
    }
}
