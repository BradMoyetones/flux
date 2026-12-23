//! Lanza los flujos que empiezan solos: a la hora que dicen sus nodos «Horario», cuando pasa algo en la
//! carpeta de un nodo «Carpeta» (`services::folder`), cuando llega lo que espera un nodo «Mensaje de
//! WhatsApp» (`services::messages`) o cuando hay algo nuevo en Google (`plugins::google::triggers`).
//! Cada nodo va por su cuenta.
//!
//! Reglas de los campos opcionales de un horario (vacío o 0 = sin restricción):
//!
//! | campo        | vacío                       | con valor                                              |
//! |--------------|-----------------------------|--------------------------------------------------------|
//! | `startsAt`   | activo desde que se programa| los ticks anteriores a esa fecha se ignoran            |
//! | `expiresAt`  | nunca expira                | pasada la fecha → se desprograma (`expired`)           |
//! | `maxRuns`    | ilimitado                   | contador persistido; al alcanzarlo → `completed`       |
//! | `timezone`   | zona por defecto de la config (America/Bogota) | cron y fechas se interpretan en esa zona |
//!
//! Con `catchUp`, lo que se perdió con Flux cerrado se ejecuta una vez al abrirlo (`StateFile::lost`).
//! Si el equipo durmió con Flux abierto no hace falta: el cron salta una vez al despertar.
//!
//! Las fechas sin offset (lo que envía `<input type="datetime-local">`) se interpretan
//! en la zona horaria del nodo. Las que traen offset/`Z` (RFC 3339) se respetan tal cual.
//!
//! Persistencia: los workflows programados (y su contador de ejecuciones) se guardan en
//! `scheduler-state.json` y se **restauran al arrancar** (`restore`). Cada entrada guarda
//! el workflow tal y como el usuario lo programó, de modo que "lo que programaste es lo
//! que corre" hasta que lo detengas o lo reprogrames.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::{DateTime, NaiveDateTime, TimeZone, Utc};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::Mutex as AsyncMutex;
use tokio::task::AbortHandle;
use tokio_cron_scheduler::{Job, JobScheduler};
use uuid::Uuid;

use crate::core::runs;
use crate::engine::context::ExecutionContext;
use crate::engine::interpolate::resolve_fields;
use crate::engine::spec::Field;
use crate::errors::AppError;
use crate::models::workflow::{Given, Node, Overlap, Workflow, FOLDER, MESSAGE, MIGRATED_SCHEDULE, SCHEDULE, WEBHOOK};
use crate::plugins::google::triggers as google;
use crate::plugins::{folder, trigger, webhook, whatsapp};
use crate::services::folder::{self as watched, Watch};
use crate::services::google::Google;
use crate::services::messages::{self, Listen};
use crate::state::AppState;
use crate::storage::file_scanner::write_atomic;

pub const STATE_FILE: &str = "scheduler-state.json";

/// Lo que se espera para recuperar un horario: Flux puede haber abierto con el equipo, aún sin red.
const CATCH_UP_DELAY: Duration = Duration::from_secs(30);

// ──── Estado persistido ────

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
enum ScheduleStatus {
    Active,
    Expired,
    Completed,
}

/// Un disparador de un flujo activo.
#[derive(Serialize, Deserialize, Clone)]
struct ScheduleEntry {
    #[serde(deserialize_with = "read_workflow")]
    workflow: Workflow,
    /// El id del nodo. Antes de la v3 el horario era del flujo, y al convertirlo recibe este.
    #[serde(default = "migrated_schedule")]
    node_id: String,
    runs: u64,
    status: ScheduleStatus,
    /// Solo de un horario: hasta cuándo se sabe que no se perdió nada. Falta en lo guardado por versiones anteriores.
    #[serde(default)]
    seen: Option<DateTime<Utc>>,
}

fn migrated_schedule() -> String {
    MIGRATED_SCHEDULE.to_string()
}

impl ScheduleEntry {
    fn key(&self) -> String {
        format!("{}/{}", self.workflow.id, self.node_id)
    }

    fn node(&self) -> Option<&Node> {
        self.workflow.nodes.iter().find(|n| n.id == self.node_id)
    }

    fn is(&self, node_type: &str) -> bool {
        self.node().is_some_and(|n| n.node_type == node_type)
    }

    fn google(&self) -> Option<&'static google::Kind> {
        google::kind(&self.node()?.node_type)
    }

    fn config(&self) -> &serde_json::Value {
        self.node().map_or(&serde_json::Value::Null, |n| &n.config)
    }

    /// Para que no se pierda: si el flujo está en marcha, espera en vez de saltarse.
    fn waiting_its_turn(mut self) -> Self {
        if self.workflow.overlap == Overlap::Skip {
            self.workflow.overlap = Overlap::Queue;
        }
        self
    }

    /// Los datos de entrada que da este nodo.
    fn given(&self) -> Given {
        self.node().and_then(|n| n.settings["inputs"].as_object()).cloned().unwrap_or_default().into()
    }
}

#[derive(Serialize, Default)]
struct StateFile {
    /// Por flujo y nodo (`ScheduleEntry::key`).
    entries: HashMap<String, ScheduleEntry>,
}

impl StateFile {
    /// Un flujo está activo mientras le quede algún horario que pueda saltar.
    fn is_active(&self, workflow_id: &str) -> bool {
        self.entries.values().any(|e| e.workflow.id == workflow_id && e.status == ScheduleStatus::Active)
    }

    /// Los horarios que no saltaron con Flux cerrado y hay que recuperar. Se siguen debiendo hasta que
    /// se ejecuten; los demás quedan al día.
    fn lost(&mut self, default_tz: &str, now: DateTime<Utc>) -> Vec<String> {
        let mut lost = Vec::new();
        for (key, entry) in self.entries.iter_mut().filter(|(_, e)| e.status == ScheduleStatus::Active && e.is(SCHEDULE)) {
            let Ok(schedule) = parse_schedule(entry.config(), default_tz) else { continue };
            if let Some(missed) = entry.seen.and_then(|seen| missed(&schedule, seen, now)) {
                let what = if schedule.catch_up { "se recupera" } else { "se omite" };
                let missed = missed.with_timezone(&schedule.tz).format("%Y-%m-%d %H:%M");
                tracing::info!("Scheduler: '{}' no corrió el {missed} porque Flux estaba cerrado; {what}", entry.workflow.name);
                if schedule.catch_up {
                    lost.push(key.clone());
                    continue;
                }
            }
            entry.seen = Some(now);
        }
        lost
    }
}

/// Un flujo programado se ejecuta sin nadie delante: si le falta una parte, no se restaura.
fn read_workflow<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<Workflow, D::Error> {
    use serde::de::Error;
    let (workflow, problems) =
        Workflow::from_saved(serde_json::Value::deserialize(deserializer)?).map_err(D::Error::custom)?;
    if problems.is_empty() {
        Ok(workflow)
    } else {
        Err(D::Error::custom(problems.join("; ")))
    }
}

/// Lee el estado guardado. Una entrada ilegible no arrastra a las demás: se devuelve
/// aparte el motivo de cada una.
fn parse_state(content: &str) -> (StateFile, Vec<String>) {
    #[derive(Deserialize)]
    struct RawState {
        entries: HashMap<String, serde_json::Value>,
    }
    let raw = match serde_json::from_str::<RawState>(content) {
        Ok(raw) => raw,
        Err(e) => return (StateFile::default(), vec![e.to_string()]),
    };
    let mut problems = Vec::new();
    let entries = raw
        .entries
        .into_iter()
        .filter_map(|(id, entry)| {
            let name = entry["workflow"]["name"].as_str().unwrap_or(&id).to_string();
            match serde_json::from_value::<ScheduleEntry>(entry) {
                Ok(entry) => Some((entry.key(), entry)),
                Err(e) => {
                    problems.push(format!("'{name}': {e}"));
                    None
                }
            }
        })
        .collect();
    (StateFile { entries }, problems)
}

// ──── Horario validado ────

#[derive(Debug)]
struct ParsedSchedule {
    cron_expr: String,
    tz: Tz,
    starts_at: Option<DateTime<Utc>>,
    expires_at: Option<DateTime<Utc>>,
    max_runs: Option<u64>,
    catch_up: bool,
}

fn parse_tz(name: &str) -> Result<Tz, AppError> {
    name.parse::<Tz>()
        .map_err(|_| AppError::InvalidConfig(format!("Zona horaria desconocida: '{name}'")))
}

/// `None` para vacío; `Err` para un valor presente pero ilegible.
fn parse_datetime(raw: &str, tz: Tz, field: &str) -> Result<Option<DateTime<Utc>>, AppError> {
    if raw.is_empty() {
        return Ok(None);
    }

    if let Ok(dt) = DateTime::parse_from_rfc3339(raw) {
        return Ok(Some(dt.with_timezone(&Utc)));
    }
    for fmt in ["%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M"] {
        if let Ok(naive) = NaiveDateTime::parse_from_str(raw, fmt) {
            return tz
                .from_local_datetime(&naive)
                .earliest()
                .map(|d| Some(d.with_timezone(&Utc)))
                .ok_or_else(|| AppError::InvalidConfig(format!("'{field}' no existe en la zona {tz} (cambio de horario)")));
        }
    }
    Err(AppError::InvalidConfig(format!("'{field}' tiene un formato de fecha inválido: '{raw}'")))
}

/// La configuración de un disparador se lee antes de que el flujo empiece: no hay datos que insertar.
fn resolve(fields: &[Field], config: &serde_json::Value) -> Result<serde_json::Value, AppError> {
    let nothing = ExecutionContext::new(Arc::new(|_| Err("Un disparador no puede usar variables".into())), Arc::new(|_| None));
    resolve_fields(fields, config, &nothing).map_err(AppError::InvalidConfig)
}

/// `config` es la de un nodo «Carpeta».
fn parse_folder(config: &serde_json::Value) -> Result<Watch, AppError> {
    Watch::new(&resolve(&folder::spec().fields, config)?).map_err(AppError::InvalidConfig)
}

/// `config` es la de un nodo «Mensaje de WhatsApp».
fn parse_message(config: &serde_json::Value) -> Result<Listen, AppError> {
    Listen::new(&resolve(&whatsapp::message::spec().fields, config)?).map_err(AppError::InvalidConfig)
}

fn parse_google(kind: &google::Kind, config: &serde_json::Value) -> Result<google::Watch, AppError> {
    kind.watch(&resolve(&(kind.spec)().fields, config)?).map_err(|failure| AppError::InvalidConfig(failure.message))
}

/// `config` es la de un nodo «Horario».
fn parse_schedule(config: &serde_json::Value, default_tz: &str) -> Result<ParsedSchedule, AppError> {
    let config = resolve(&trigger::schedule().fields, config)?;
    let text = |key: &str| config[key].as_str().unwrap_or_default().trim();

    let tz = parse_tz(Some(text("timezone")).filter(|s| !s.is_empty()).unwrap_or(default_tz))?;

    let mut cron_expr = text("expression").to_string();
    // tokio-cron-scheduler exige 6 campos (con segundos). Un cron UNIX de 5 campos
    // se interpreta en el segundo 0.
    if cron_expr.split_whitespace().count() == 5 {
        cron_expr = format!("0 {cron_expr}");
    }

    let starts_at = parse_datetime(text("startsAt"), tz, "Empieza")?;
    let expires_at = parse_datetime(text("expiresAt"), tz, "Termina")?;
    if let (Some(s), Some(e)) = (starts_at, expires_at) {
        if e <= s {
            return Err(AppError::InvalidConfig("«Termina» debe ser posterior a «Empieza»".into()));
        }
    }
    let max_runs = config["maxRuns"]
        .as_u64()
        .ok_or_else(|| AppError::InvalidConfig("El máximo de ejecuciones debe ser un número entero, o 0 sin límite".into()))?;

    let catch_up = config["catchUp"].as_bool().unwrap_or_default();

    Ok(ParsedSchedule { cron_expr, tz, starts_at, expires_at, max_runs: Some(max_runs).filter(|m| *m > 0), catch_up })
}

/// Cuándo le toca después de `now`, con las mismas reglas que aplica `on_tick`.
fn next_run(schedule: &ParsedSchedule, now: DateTime<Utc>) -> Result<Option<DateTime<Utc>>, AppError> {
    // El cron cuenta por segundos: en el mismo en que saltó, volvería a decir ese.
    let after = now + chrono::Duration::seconds(1);
    let from = schedule.starts_at.map_or(after, |s| s.max(after)).with_timezone(&schedule.tz);
    let cron = croner::Cron::new(&schedule.cron_expr)
        .with_seconds_required()
        .with_dom_and_dow()
        .parse()
        .map_err(|e| AppError::InvalidConfig(format!("La expresión cron no es válida: {e}")))?;
    let next = cron.iter_from(from).next().map(|d| d.with_timezone(&Utc));
    Ok(next.filter(|n| schedule.expires_at.is_none_or(|e| *n < e)))
}

/// La primera vez que le tocaba después de `seen`, si ya pasó.
fn missed(schedule: &ParsedSchedule, seen: DateTime<Utc>, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
    next_run(schedule, seen).ok().flatten().filter(|tick| *tick <= now)
}

/// Comprueba un horario que todavía no se ha guardado y dice cuándo saltaría.
pub fn preview(config: &serde_json::Value, default_tz: &str) -> Result<Option<DateTime<Utc>>, AppError> {
    next_run(&parse_schedule(config, default_tz)?, Utc::now())
}

/// Los disparadores de un flujo que se activa. Guardar uno activo lo reprograma, y entonces un
/// horario que no cambió sigue con su cuenta, o terminado si ya lo estaba. Los demás empiezan de cero.
fn entries_for(
    workflow: &Workflow,
    state: &StateFile,
    default_tz: &str,
    now: DateTime<Utc>,
) -> Result<Vec<ScheduleEntry>, AppError> {
    let saving_again = state.is_active(&workflow.id);
    let nodes = workflow.nodes.iter().filter(|n| [SCHEDULE, FOLDER, MESSAGE, WEBHOOK].contains(&n.node_type.as_str()) || google::kind(&n.node_type).is_some());
    nodes
        .map(|node| {
            let expires_at = match node.node_type.as_str() {
                FOLDER => parse_folder(&node.config).and_then(|w| w.check().map_err(AppError::InvalidConfig)).map(|_| None),
                MESSAGE => parse_message(&node.config).map(|_| None),
                WEBHOOK => webhook::route(&node.config).map_err(AppError::InvalidConfig).map(|_| None),
                SCHEDULE => parse_schedule(&node.config, default_tz).and_then(|s| next_run(&s, now).map(|_| s.expires_at)),
                other => google::kind(other).map_or(Ok(None), |kind| parse_google(kind, &node.config).map(|_| None)),
            };
            let expires_at = expires_at.map_err(|e| AppError::InvalidConfig(format!("«{}»: {e}", node.label)))?;
            let mut entry = ScheduleEntry {
                workflow: workflow.clone(),
                node_id: node.id.clone(),
                runs: 0,
                status: ScheduleStatus::Active,
                seen: Some(now),
            };
            let given = entry.given();
            if let Some(input) = workflow.inputs.iter().find(|i| i.is_missing(&given)) {
                return Err(AppError::InvalidConfig(format!("«{}»: {}", node.label, input.missing_error())));
            }
            let before = state.entries.get(&entry.key()).filter(|e| saving_again && e.config() == &node.config);
            if let Some(before) = before {
                (entry.runs, entry.status) = (before.runs, before.status);
            }
            if entry.status == ScheduleStatus::Active && expires_at.is_some_and(|e| e <= now) {
                entry.status = ScheduleStatus::Expired;
            }
            Ok(entry)
        })
        .collect()
}

/// Un flujo activo y cuándo le toca.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Scheduled {
    pub workflow_id: String,
    pub path: Option<String>,
    pub next_run: Option<DateTime<Utc>>,
}

// ──── Servicio ────

#[derive(Serialize, Clone)]
struct SchedulerStatusEvent {
    workflow_id: String,
    status: &'static str,
}

/// Lo que hace saltar a un disparador.
enum Watcher {
    Cron(Uuid),
    /// Vigila una carpeta, espera mensajes o mira algo de Google.
    Task(AbortHandle),
}

struct Inner {
    app: AppHandle,
    scheduler: JobScheduler,
    jobs: AsyncMutex<HashMap<String, Watcher>>,
    state: Mutex<StateFile>,
    state_path: PathBuf,
}

pub struct SchedulerService {
    inner: Arc<Inner>,
}

impl SchedulerService {
    pub async fn new(app: AppHandle) -> Result<Self, AppError> {
        let scheduler = JobScheduler::new()
            .await
            .map_err(|e| AppError::Scheduler(format!("Failed to create scheduler: {e}")))?;

        let dir = app
            .path()
            .app_data_dir()
            .map_err(|e| AppError::Storage(format!("app_data_dir: {e}")))?;
        std::fs::create_dir_all(&dir).map_err(|e| AppError::Storage(e.to_string()))?;
        let state_path = dir.join(STATE_FILE);

        let state = match std::fs::read_to_string(&state_path) {
            Ok(content) => {
                let (state, problems) = parse_state(&content);
                if !problems.is_empty() {
                    tracing::error!("Scheduler: no se pudo restaurar {}; se guarda copia de {STATE_FILE}", problems.join(", "));
                    let _ = std::fs::copy(&state_path, dir.join(format!("{STATE_FILE}.bak")));
                }
                state
            }
            Err(_) => StateFile::default(),
        };

        Ok(Self {
            inner: Arc::new(Inner {
                app,
                scheduler,
                jobs: AsyncMutex::new(HashMap::new()),
                state: Mutex::new(state),
                state_path,
            }),
        })
    }

    pub async fn start(&self) -> Result<(), AppError> {
        self.inner
            .scheduler
            .start()
            .await
            .map_err(|e| AppError::Scheduler(format!("Scheduler start failed: {e}")))
    }

    /// Reprograma al arrancar todos los flujos que estaban activos, y recupera lo que se perdió si así
    /// lo pide su horario. No reinicia sus cuentas.
    pub async fn restore(&self) {
        let default_tz = crate::storage::config::get_default_timezone(&self.inner.app);
        let opened = Utc::now();
        let (active, lost) = {
            let mut state = self.inner.state.lock().unwrap_or_else(|e| e.into_inner());
            let lost = state.lost(&default_tz, opened);
            let active: Vec<_> = state.entries.values().filter(|e| e.status == ScheduleStatus::Active).cloned().collect();
            // De un flujo terminado ya se avisó. Si solo terminó uno de sus horarios, se recuerda.
            state.entries.retain(|_, e| active.iter().any(|a| a.workflow.id == e.workflow.id));
            (active, lost)
        };
        self.inner.persist();

        for entry in active {
            let name = &entry.workflow.name;
            match self.inner.register_job(&entry).await {
                Ok(()) => tracing::info!("Scheduler: workflow '{name}' restaurado"),
                Err(e) => tracing::error!("Scheduler: no se pudo restaurar '{name}' ({}): {e}", entry.key()),
            }
        }

        if lost.is_empty() {
            return;
        }
        tokio::time::sleep(CATCH_UP_DELAY).await;
        for key in lost {
            self.inner.catch_up(&key, opened);
        }
    }

    /// Activa (o vuelve a activar) todos los disparadores de un flujo. Lo que hubiera de antes se quita.
    pub async fn schedule_workflow(&self, workflow: Workflow) -> Result<(), AppError> {
        let default_tz = crate::storage::config::get_default_timezone(&self.inner.app);
        let id = workflow.id.clone();
        let entries = {
            let state = self.inner.state.lock().unwrap_or_else(|e| e.into_inner());
            entries_for(&workflow, &state, &default_tz, Utc::now())?
        };
        if !entries.iter().any(|e| e.status == ScheduleStatus::Active) {
            self.unschedule_workflow(&id).await?;
            return Err(AppError::InvalidConfig("Ningún horario volverá a saltar: revisa cuándo terminan".into()));
        }

        self.inner.check_accounts(&entries)?;
        self.inner.forget(&id).await?;
        // El estado se inserta ANTES de registrar los jobs para que un tick inmediato lo encuentre.
        {
            let mut state = self.inner.state.lock().unwrap_or_else(|e| e.into_inner());
            state.entries.extend(entries.iter().map(|e| (e.key(), e.clone())));
        }
        for entry in entries.iter().filter(|e| e.status == ScheduleStatus::Active) {
            if let Err(e) = self.inner.register_job(entry).await {
                self.inner.forget(&id).await?;
                return Err(e);
            }
        }
        self.inner.persist();
        self.inner.emit_status(&id, "scheduled");
        Ok(())
    }

    pub async fn unschedule_workflow(&self, workflow_id: &str) -> Result<(), AppError> {
        if self.inner.forget(workflow_id).await? {
            self.inner.persist();
            self.inner.emit_status(workflow_id, "unscheduled");
        }
        Ok(())
    }

    /// Los disparadores que pueden saltar, estén o no restaurados todavía, agrupados por flujo.
    fn active_entries(&self) -> Vec<Vec<ScheduleEntry>> {
        let state = self.inner.state.lock().unwrap_or_else(|e| e.into_inner());
        let mut flows: HashMap<&str, Vec<ScheduleEntry>> = HashMap::new();
        for entry in state.entries.values().filter(|e| e.status == ScheduleStatus::Active) {
            flows.entry(&entry.workflow.id).or_default().push(entry.clone());
        }
        flows.into_values().collect()
    }

    pub fn active_workflows(&self) -> Vec<Workflow> {
        self.active_entries().into_iter().filter_map(|mut entries| entries.pop()).map(|e| e.workflow).collect()
    }

    /// Los flujos activos, con lo primero que le toque a cada uno.
    pub fn scheduled(&self) -> Vec<Scheduled> {
        let default_tz = crate::storage::config::get_default_timezone(&self.inner.app);
        self.active_entries()
            .into_iter()
            .filter_map(|mut entries| {
                let next_run = entries.iter().filter(|e| e.is(SCHEDULE)).filter_map(|e| preview(e.config(), &default_tz).ok().flatten()).min();
                let workflow = entries.pop()?.workflow;
                Some(Scheduled { next_run, workflow_id: workflow.id, path: workflow.path })
            })
            .collect()
    }

    /// Borra todo el estado persistido (factory reset).
    pub fn purge_state_file(app: &AppHandle) {
        if let Ok(dir) = app.path().app_data_dir() {
            let _ = std::fs::remove_file(dir.join(STATE_FILE));
        }
    }
}

impl Inner {
    fn persist(&self) {
        let content = {
            let state = self.state.lock().unwrap_or_else(|e| e.into_inner());
            match serde_json::to_string_pretty(&*state) {
                Ok(c) => c,
                Err(e) => {
                    tracing::error!("Scheduler: no se pudo serializar el estado: {e}");
                    return;
                }
            }
        };
        if let Err(e) = write_atomic(&self.state_path, &content) {
            tracing::error!("Scheduler: no se pudo guardar {STATE_FILE}: {e}");
        }
    }

    fn emit_status(&self, workflow_id: &str, status: &'static str) {
        let _ = self.app.emit(
            "workflow://scheduler-status",
            SchedulerStatusEvent { workflow_id: workflow_id.to_string(), status },
        );
    }

    /// Quita los disparadores de un flujo, con sus jobs. Devuelve si tenía alguno.
    async fn forget(&self, workflow_id: &str) -> Result<bool, AppError> {
        let keys: Vec<String> = {
            let state = self.state.lock().unwrap_or_else(|e| e.into_inner());
            state.entries.iter().filter(|(_, e)| e.workflow.id == workflow_id).map(|(key, _)| key.clone()).collect()
        };
        for key in &keys {
            self.remove_job(key).await?;
            self.state.lock().unwrap_or_else(|e| e.into_inner()).entries.remove(key);
        }
        Ok(!keys.is_empty())
    }

    /// Quita el job, si existe.
    async fn remove_job(&self, key: &str) -> Result<(), AppError> {
        let job = self.jobs.lock().await.remove(key);
        match job {
            Some(Watcher::Cron(uuid)) => {
                self.scheduler
                    .remove(&uuid)
                    .await
                    .map_err(|e| AppError::Scheduler(format!("Failed to remove job: {e}")))?;
            }
            Some(Watcher::Task(task)) => task.abort(),
            None => {}
        }
        Ok(())
    }

    /// Crea el job (sin tocar el estado persistido).
    async fn register_job(self: &Arc<Self>, entry: &ScheduleEntry) -> Result<(), AppError> {
        let job = if entry.is(FOLDER) {
            self.watch_folder(entry)?
        } else if entry.is(MESSAGE) {
            self.listen(entry)?
        } else if entry.is(WEBHOOK) {
            self.serve_webhook(entry).await?
        } else if let Some(kind) = entry.google() {
            self.watch_google(kind, entry)?
        } else {
            Watcher::Cron(self.add_cron(entry).await?)
        };
        self.jobs.lock().await.insert(entry.key(), job);
        Ok(())
    }

    fn watch_folder(self: &Arc<Self>, entry: &ScheduleEntry) -> Result<Watcher, AppError> {
        let watch = parse_folder(entry.config())?;
        let (inner, key) = (Arc::clone(self), entry.key());
        let watching = tauri::async_runtime::spawn(watched::run(watch, move |file| {
            inner.on_event(&key, runs::Trigger::File(file.clone()))
        }));
        Ok(Watcher::Task(watching.inner().abort_handle()))
    }

    fn listen(self: &Arc<Self>, entry: &ScheduleEntry) -> Result<Watcher, AppError> {
        let listen = parse_message(entry.config())?;
        let incoming = self.app.state::<Arc<AppState>>().wa_manager.listen(&listen.account)?;
        let (inner, key) = (Arc::clone(self), entry.key());
        let listening = tauri::async_runtime::spawn(messages::run(listen, incoming, Utc::now(), move |message| {
            inner.on_event(&key, runs::Trigger::Message(message.clone()))
        }));
        Ok(Watcher::Task(listening.inner().abort_handle()))
    }

    async fn serve_webhook(self: &Arc<Self>, entry: &ScheduleEntry) -> Result<Watcher, AppError> {
        let (token, method) = webhook::route(entry.config()).map_err(AppError::InvalidConfig)?;
        let hooks = Arc::clone(&self.app.state::<Arc<AppState>>().webhooks);
        let (inner, key) = (Arc::clone(self), entry.key());
        let label = entry.node().map_or("", |n| &n.label).to_string();
        let listening = hooks
            .listen(&entry.key(), &token, &method, move |request| inner.on_event(&key, runs::Trigger::Webhook(request)))
            .await
            .map_err(|e| AppError::InvalidConfig(format!("«{label}»: {e}")))?;
        let serving = tauri::async_runtime::spawn(async move {
            let _listening = listening;
            std::future::pending::<()>().await
        });
        Ok(Watcher::Task(serving.inner().abort_handle()))
    }

    /// Al activarlo, la cuenta de Google tiene que servir. Después puede faltar un rato: se sigue mirando.
    fn check_accounts(&self, entries: &[ScheduleEntry]) -> Result<(), AppError> {
        for (entry, kind) in entries.iter().filter_map(|entry| Some((entry, entry.google()?))) {
            let account = parse_google(kind, entry.config())?.account;
            let label = entry.node().map_or("", |node| &node.label);
            self.google().session(&account, kind.service).map_err(|e| AppError::InvalidConfig(format!("«{label}»: {e}")))?;
        }
        Ok(())
    }

    fn google(&self) -> Arc<Google> {
        Arc::clone(&self.app.state::<Arc<AppState>>().google)
    }

    fn watch_google(self: &Arc<Self>, kind: &google::Kind, entry: &ScheduleEntry) -> Result<Watcher, AppError> {
        let watch = parse_google(kind, entry.config())?;
        let (inner, key) = (Arc::clone(self), entry.key());
        let watching = tauri::async_runtime::spawn(watch.run(self.google(), move |what| {
            inner.on_event(&key, runs::Trigger::Google(what.clone()))
        }));
        Ok(Watcher::Task(watching.inner().abort_handle()))
    }

    async fn add_cron(self: &Arc<Self>, entry: &ScheduleEntry) -> Result<Uuid, AppError> {
        let default_tz = crate::storage::config::get_default_timezone(&self.app);
        let parsed = parse_schedule(entry.config(), &default_tz)?;

        let inner = Arc::clone(self);
        let key_for_job = entry.key();
        let job = Job::new_async_tz(parsed.cron_expr.as_str(), parsed.tz, move |_uuid, _lock| {
            let inner = Arc::clone(&inner);
            let key = key_for_job.clone();
            Box::pin(async move { inner.on_tick(&key) })
        })
        .map_err(|e| AppError::InvalidConfig(format!("Expresión cron inválida '{}': {e}", parsed.cron_expr)))?;

        self.scheduler.add(job).await.map_err(|e| AppError::Scheduler(format!("Failed to add job: {e}")))
    }

    fn entry(&self, key: &str) -> Option<ScheduleEntry> {
        self.state.lock().unwrap_or_else(|e| e.into_inner()).entries.get(key).cloned()
    }

    fn on_tick(self: &Arc<Self>, key: &str) {
        if let Some(entry) = self.entry(key) {
            self.fire(entry);
        }
    }

    /// Lanza el flujo por algo que pasó. Devuelve `false` si ya hay demasiadas ejecuciones esperando.
    fn on_event(&self, key: &str, trigger: runs::Trigger) -> bool {
        let Some(entry) = self.entry(key).map(ScheduleEntry::waiting_its_turn) else { return true };
        let name = entry.workflow.name.clone();
        let (given, why) = (entry.given(), trigger.label());
        match runs::start_run(&self.app, entry.workflow, Some(&entry.node_id), given, trigger) {
            Err(AppError::TooManyRuns(..)) => false,
            Err(e) => {
                tracing::error!("Scheduler: no se pudo lanzar '{name}' {why}: {e}");
                true
            }
            Ok(()) => true,
        }
    }

    /// Ejecuta lo que se perdió antes de abrir Flux, en `opened`.
    fn catch_up(self: &Arc<Self>, key: &str, opened: DateTime<Utc>) {
        // Si mientras tanto le tocó, o se volvió a guardar, ya no se debe nada.
        if let Some(entry) = self.entry(key).filter(|e| e.seen < Some(opened)) {
            self.fire(entry.waiting_its_turn());
        }
    }

    /// A un horario le ha tocado: aplica las reglas de fechas / máximo de ejecuciones antes de
    /// lanzar el workflow.
    fn fire(self: &Arc<Self>, entry: ScheduleEntry) {
        if entry.status != ScheduleStatus::Active {
            return;
        }
        let key = &entry.key();
        let workflow = &entry.workflow;

        let default_tz = crate::storage::config::get_default_timezone(&self.app);
        let parsed = match parse_schedule(entry.config(), &default_tz) {
            Ok(p) => p,
            Err(e) => {
                tracing::error!("Scheduler: configuración inválida para '{}': {e}", workflow.name);
                return;
            }
        };

        let now = Utc::now();
        if parsed.starts_at.map(|s| now < s).unwrap_or(false) {
            tracing::debug!("Scheduler: '{}' aún no inicia (starts_at), tick ignorado", workflow.name);
            return;
        }
        if parsed.expires_at.map(|x| now >= x).unwrap_or(false) {
            self.finish(&entry, ScheduleStatus::Expired);
            return;
        }
        if parsed.max_runs.map(|m| entry.runs >= m).unwrap_or(false) {
            self.finish(&entry, ScheduleStatus::Completed);
            return;
        }

        if let Some(entry) = self.state.lock().unwrap_or_else(|e| e.into_inner()).entries.get_mut(key) {
            entry.seen = Some(now);
        }
        match runs::start_run(&self.app, workflow.clone(), Some(&entry.node_id), entry.given(), runs::Trigger::Schedule) {
            Ok(()) => {
                let reached_max = {
                    let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
                    match state.entries.get_mut(key) {
                        Some(entry) => {
                            entry.runs += 1;
                            parsed.max_runs.map(|m| entry.runs >= m).unwrap_or(false)
                        }
                        None => false,
                    }
                };
                if reached_max {
                    // Esta fue la última ejecución permitida: desprogramamos ya.
                    self.finish(&entry, ScheduleStatus::Completed);
                }
            }
            Err(AppError::AlreadyRunning(_)) => {
                tracing::warn!("Scheduler: '{}' sigue ejecutándose; tick omitido", workflow.name);
            }
            Err(e) => tracing::error!("Scheduler: no se pudo lanzar '{}': {e}", workflow.name),
        }
        self.persist();
    }

    /// Marca un horario como terminado (`expired` / `completed`) y quita su job.
    fn finish(self: &Arc<Self>, entry: &ScheduleEntry, status: ScheduleStatus) {
        let key = entry.key();
        {
            let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(entry) = state.entries.get_mut(&key) {
                entry.status = status;
            }
        }
        self.persist();

        let label = match status {
            ScheduleStatus::Expired => "expired",
            ScheduleStatus::Completed => "completed",
            ScheduleStatus::Active => "scheduled",
        };
        tracing::info!("Scheduler: {key} → {label}");

        // Se quita el job desde otra tarea: no se elimina un job desde dentro de su propio callback.
        let inner = Arc::clone(self);
        let workflow_id = entry.workflow.id.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(e) = inner.remove_job(&key).await {
                tracing::error!("Scheduler: no se pudo quitar el job de {key}: {e}");
            }
            inner.emit_status(&workflow_id, label);
        });
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    use super::*;

    fn cron(expr: &str, tz: &str, starts: &str, expires: &str, max: u64) -> Value {
        json!({ "expression": expr, "timezone": tz, "startsAt": starts, "expiresAt": expires, "maxRuns": max })
    }

    /// Un flujo con un nodo «Horario» por cada (id, configuración).
    fn workflow(schedules: &[(&str, Value)]) -> Workflow {
        let nodes: Vec<_> =
            schedules.iter().map(|(id, config)| json!({ "id": id, "type": SCHEDULE, "label": id, "config": config })).collect();
        serde_json::from_value(json!({ "id": "wf", "nodes": nodes, "edges": [] })).unwrap()
    }

    fn at(date: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(date).unwrap().with_timezone(&Utc)
    }

    #[test]
    fn an_unreadable_entry_does_not_drop_the_others() {
        // Formato de la v2.2.2, sin `schemaVersion` y con el horario en el flujo.
        let good = json!({
            "runs": 3, "status": "active",
            "workflow": { "id": "a", "name": "Bueno", "trigger": { "type": "cron", "expression": "0 9 * * *" }, "nodes": [], "edges": [] },
        });
        let mut bad = good.clone();
        bad["workflow"]["name"] = "Roto".into();
        bad["workflow"]["nodes"] = json!([{ "id": "n" }]);

        let (state, problems) = parse_state(&json!({ "entries": { "a": good, "b": bad } }).to_string());
        assert_eq!(state.entries.len(), 1);
        let entry = &state.entries["a/trigger"];
        assert_eq!((entry.runs, entry.config()["expression"].as_str()), (3, Some("0 9 * * *")));
        assert!(problems.len() == 1 && problems[0].contains("Roto"), "{problems:?}");

        // Lo que se guarda ahora se vuelve a leer igual.
        let (again, problems) = parse_state(&serde_json::to_string(&state).unwrap());
        assert!(problems.is_empty() && again.entries["a/trigger"].runs == 3, "{problems:?}");
    }

    #[test]
    fn empty_fields_mean_unbounded() {
        for config in [json!({ "expression": "0 9 * * *" }), cron("0 9 * * *", "", "", "  ", 0)] {
            let p = parse_schedule(&config, "America/Bogota").unwrap();
            assert_eq!(p.cron_expr, "0 0 9 * * *");
            assert!(p.starts_at.is_none() && p.expires_at.is_none() && p.max_runs.is_none());
            assert_eq!(p.tz, chrono_tz::America::Bogota);
        }
    }

    #[test]
    fn naive_dates_use_the_timezone_of_the_node_and_an_offset_is_respected() {
        let starts = |tz, date, default| parse_schedule(&cron("0 9 * * *", tz, date, "", 0), default).unwrap().starts_at.unwrap();
        // 09:00 en Bogotá (UTC-5) == 14:00 UTC
        assert_eq!(starts("America/Bogota", "2030-01-01T09:00", "UTC"), at("2030-01-01T14:00:00Z"));
        assert_eq!(starts("", "2030-01-01T09:00:00Z", "America/Bogota"), at("2030-01-01T09:00:00Z"));
    }

    #[test]
    fn rejects_bad_input() {
        let bad = [
            cron("0 9 * * *", "Mars/Base", "", "", 0),
            cron("0 9 * * *", "", "mañana", "", 0),
            cron("", "", "", "", 0),
            cron("0 9 * * *", "", "2030-02-01T00:00", "2030-01-01T00:00", 0),
            cron("{{vars.cuando}}", "", "", "", 0),
            json!({ "expression": "0 9 * * *", "maxRuns": -1 }),
        ];
        for config in bad {
            assert!(parse_schedule(&config, "UTC").is_err(), "{config}");
        }
    }

    #[test]
    fn next_run_respects_the_start_and_end_dates() {
        let next = |starts, expires| {
            let schedule = parse_schedule(&cron("0 9 * * *", "America/Bogota", starts, expires, 0), "UTC").unwrap();
            next_run(&schedule, at("2030-01-01T12:00:00Z")).unwrap()
        };
        // 09:00 en Bogotá (UTC-5) == 14:00 UTC
        assert_eq!(next("", ""), Some(at("2030-01-01T14:00:00Z")));
        assert_eq!(next("2030-01-05T09:00", ""), Some(at("2030-01-05T14:00:00Z")));
        assert_eq!(next("", "2030-01-01T08:00"), None);
        assert!(preview(&cron("0 99 * * *", "", "", "", 0), "UTC").is_err());
        // Recién ejecutado, la próxima es la siguiente.
        let hourly = parse_schedule(&cron("0 * * * *", "UTC", "", "", 0), "UTC").unwrap();
        assert_eq!(next_run(&hourly, at("2030-01-01T14:00:00.200Z")).unwrap(), Some(at("2030-01-01T15:00:00Z")));
    }

    #[test]
    fn what_was_lost_while_closed_is_recovered_once_if_asked() {
        let daily = |expires, catch_up| {
            let mut config = cron("0 9 * * *", "UTC", "", expires, 0);
            config["catchUp"] = json!(catch_up);
            config
        };
        let flow = workflow(&[("yes", daily("", true)), ("no", daily("", false)), ("over", daily("2030-01-01T08:00", true))]);
        // Saltó a las 09:00 y unas décimas: esa no se ha perdido.
        let ran = at("2030-01-01T09:00:00.300Z");
        let mut state = StateFile::default();
        for mut entry in entries_for(&flow, &state, "UTC", at("2029-12-31T12:00:00Z")).unwrap() {
            entry.seen = Some(ran);
            state.entries.insert(entry.key(), entry);
        }
        // Todavía no le tocaba: queda al día.
        let early = at("2030-01-02T08:59:00Z");
        assert!(state.lost("UTC", early).is_empty());
        assert!(state.entries.values().all(|e| e.seen == Some(early)));

        // Perdió tres días. Sigue pendiente hasta que se ejecuta: Flux se puede cerrar antes.
        let opened = at("2030-01-04T10:00:00Z");
        assert_eq!(state.lost("UTC", opened), ["wf/yes"]);
        assert_eq!(state.lost("UTC", opened), ["wf/yes"]);
        assert_eq!(state.entries["wf/no"].seen, Some(opened));

        // Lo que guardó una versión anterior no dice cuándo corrió: empieza a contar ahora.
        state.entries.values_mut().for_each(|e| e.seen = None);
        assert!(state.lost("UTC", opened).is_empty());
        assert!(state.entries.values().all(|e| e.seen == Some(opened)));
    }

    #[test]
    fn a_folder_is_watched_for_as_long_as_the_flow_is_active() {
        let here = std::env::temp_dir();
        let mut flow = workflow(&[("carpeta", json!({ "folder": here }))]);
        flow.nodes[0].node_type = FOLDER.into();
        let now = at("2030-01-01T12:00:00Z");
        let mut state = StateFile::default();
        let entry = entries_for(&flow, &state, "UTC", now).unwrap().remove(0);
        assert!(entry.is(FOLDER) && entry.status == ScheduleStatus::Active);
        state.entries.insert(entry.key(), entry);
        assert!(state.lost("UTC", at("2031-01-01T12:00:00Z")).is_empty(), "no tiene horas que perder");

        flow.nodes[0].config = json!({ "folder": here.join("no-existe-flux") });
        assert!(entries_for(&flow, &state, "UTC", now).err().unwrap().to_string().contains("no-existe-flux"));
    }

    #[test]
    fn a_schedule_gives_the_inputs_nobody_is_there_to_answer() {
        let mut flow = workflow(&[("diario", cron("0 9 * * *", "", "", "", 0))]);
        flow.inputs = serde_json::from_value(json!([{ "key": "total", "type": "number" }])).unwrap();
        let entries = |flow: &Workflow| entries_for(flow, &StateFile::default(), "UTC", at("2030-01-01T12:00:00Z"));
        assert!(entries(&flow).err().unwrap().to_string().contains("total"));

        flow.nodes[0].settings = json!({ "inputs": { "total": "{{vars.total}}" } });
        let given = entries(&flow).unwrap()[0].given();
        assert_eq!(flow.inputs[0].value(&given), "{{vars.total}}");
    }

    #[test]
    fn saving_again_only_restarts_the_schedules_that_changed() {
        let now = at("2030-01-01T12:00:00Z");
        let flow = workflow(&[("diario", cron("0 9 * * *", "", "", "", 5)), ("una vez", cron("0 8 * * *", "", "", "", 1))]);
        let mut state = StateFile::default();
        for mut entry in entries_for(&flow, &state, "UTC", now).unwrap() {
            assert!(entry.runs == 0 && entry.status == ScheduleStatus::Active);
            (entry.runs, entry.status) = match entry.node_id.as_str() {
                "diario" => (3, ScheduleStatus::Active),
                _ => (1, ScheduleStatus::Completed),
            };
            state.entries.insert(entry.key(), entry);
        }
        let saved = |flow: &Workflow, state: &StateFile| -> Vec<_> {
            entries_for(flow, state, "UTC", now).unwrap().iter().map(|e| (e.runs, e.status)).collect()
        };
        assert_eq!(saved(&flow, &state), [(3, ScheduleStatus::Active), (1, ScheduleStatus::Completed)], "el terminado no revive");

        let changed = workflow(&[
            ("diario", cron("0 10 * * *", "", "", "", 5)),
            ("otro", cron("0 8 * * *", "", "", "2029-01-01T00:00", 0)),
        ]);
        assert_eq!(saved(&changed, &state), [(0, ScheduleStatus::Active), (0, ScheduleStatus::Expired)]);

        // Con todo terminado, volver a activarlo es empezar de nuevo.
        state.entries.values_mut().for_each(|e| e.status = ScheduleStatus::Completed);
        assert_eq!(saved(&flow, &state), [(0, ScheduleStatus::Active); 2]);

        let error = entries_for(&workflow(&[("Mal", cron("0 99 * * *", "", "", "", 0))]), &state, "UTC", now).err().unwrap();
        assert!(error.to_string().starts_with("«Mal»"), "{error}");
    }
}
