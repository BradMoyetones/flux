//! Cuentas de WhatsApp. Un único sidecar (Go + whatsmeow) las atiende todas y habla con Flux
//! por entrada/salida estándar, una línea JSON por mensaje (ver `sidecar/main.go`).
//!
//! El estado de cada cuenta vive aquí: el sidecar solo informa de cambios y la interfaz
//! los recibe con el evento `whatsapp://accounts`.

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;
use tokio::sync::{mpsc, oneshot, watch};

use crate::errors::AppError;
use crate::services::messages::Incoming;

pub const ACCOUNTS_EVENT: &str = "whatsapp://accounts";

/// Margen por encima del límite más largo del propio sidecar (enviar un archivo, 5 min).
const CALL_TIMEOUT: Duration = Duration::from_secs(6 * 60);
/// Cuánto espera un nodo a que su cuenta conecte o se recupere de un corte.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AccountState {
    Stopped,
    Starting,
    AwaitingQr,
    Connected,
    Reconnecting,
    LoggedOut,
    Replaced,
    Blocked,
    Error,
}

impl AccountState {
    /// La cuenta está conectada o va camino de estarlo sin que nadie haga nada.
    fn is_live(self) -> bool {
        matches!(self, Self::Starting | Self::AwaitingQr | Self::Connected | Self::Reconnecting)
    }

    /// La cuenta dejó de funcionar y el usuario tiene que intervenir.
    fn needs_attention(self) -> bool {
        matches!(self, Self::LoggedOut | Self::Replaced | Self::Blocked | Self::Error)
    }
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub state: AccountState,
    /// Por qué está en este estado, en texto para el usuario.
    pub reason: Option<String>,
    /// Desde cuándo (ms desde epoch).
    pub since: i64,
    pub qr: Option<String>,
    pub phone: Option<String>,
    pub name: Option<String>,
}

impl Account {
    fn new(id: &str) -> Self {
        Self {
            id: id.to_string(),
            state: AccountState::Stopped,
            reason: None,
            since: chrono::Utc::now().timestamp_millis(),
            qr: None,
            phone: None,
            name: None,
        }
    }

    fn set_state(&mut self, state: AccountState, reason: Option<String>) {
        if self.state != state {
            self.since = chrono::Utc::now().timestamp_millis();
        }
        self.state = state;
        self.reason = reason;
        self.qr = None;
    }
}

type Accounts = BTreeMap<String, Account>;

/// Lo que escribe el sidecar: un cambio de estado, un mensaje recibido o la respuesta a una petición.
#[derive(Deserialize)]
#[serde(untagged)]
enum Message {
    State {
        account: String,
        state: AccountState,
        reason: Option<String>,
        qr: Option<String>,
        phone: Option<String>,
        name: Option<String>,
    },
    Received {
        account: String,
        message: Incoming,
    },
    Response {
        id: u64,
        #[serde(default)]
        result: Value,
        error: Option<String>,
    },
}

pub struct WhatsAppManager {
    data_dir: PathBuf,
    accounts: watch::Sender<Accounts>,
    process: Mutex<Option<CommandChild>>,
    pending: Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>,
    next_id: AtomicU64,
    /// Quién espera los mensajes de cada cuenta.
    listeners: Mutex<Vec<(String, mpsc::UnboundedSender<Incoming>)>>,
}

impl WhatsAppManager {
    /// Carga las cuentas ya vinculadas: cada una es un archivo `<cuenta>.db`.
    pub fn new(data_dir: PathBuf) -> Self {
        let accounts = std::fs::read_dir(&data_dir)
            .into_iter()
            .flatten()
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| path.extension().is_some_and(|ext| ext == "db"))
            .filter_map(|path| path.file_stem()?.to_str().map(|id| (id.to_string(), Account::new(id))))
            .collect();

        Self {
            data_dir,
            accounts: watch::Sender::new(accounts),
            process: Mutex::new(None),
            pending: Mutex::new(HashMap::new()),
            next_id: AtomicU64::new(1),
            listeners: Mutex::default(),
        }
    }

    pub fn list(&self) -> Vec<Account> {
        self.accounts.borrow().values().cloned().collect()
    }

    /// Avisa a la interfaz de cada cambio.
    pub fn forward_changes(&self, app: AppHandle) {
        let mut changes = self.accounts.subscribe();
        tauri::async_runtime::spawn(async move {
            while changes.changed().await.is_ok() {
                let accounts: Vec<Account> = changes.borrow_and_update().values().cloned().collect();
                let _ = app.emit(ACCOUNTS_EVENT, accounts);
            }
        });
    }

    /// Conecta una cuenta. Con `pair`, si no hay teléfono vinculado, pide un código QR.
    pub async fn start(self: &Arc<Self>, app: &AppHandle, account: &str, pair: bool) -> Result<(), AppError> {
        self.call(app, account, "start", json!({ "pair": pair })).await.map(|_| ())
    }

    pub async fn stop(self: &Arc<Self>, app: &AppHandle, account: &str) -> Result<(), AppError> {
        self.call(app, account, "stop", Value::Null).await.map(|_| ())
    }

    /// Desvincula el teléfono y borra la cuenta. Devuelve `false` si WhatsApp no respondió y
    /// el usuario debe quitar Flux a mano de "Dispositivos vinculados".
    pub async fn remove(self: &Arc<Self>, app: &AppHandle, account: &str) -> Result<bool, AppError> {
        let result = self.call(app, account, "remove", Value::Null).await?;
        self.accounts.send_modify(|accounts| {
            accounts.remove(account);
        });
        Ok(result["unlinked"].as_bool().unwrap_or(false))
    }

    /// Los mensajes que reciba una cuenta a partir de ahora, hasta que se suelta lo que devuelve.
    pub fn listen(&self, account: &str) -> Result<mpsc::UnboundedReceiver<Incoming>, AppError> {
        if !self.accounts.borrow().contains_key(account) {
            return Err(unknown(account));
        }
        let (tx, rx) = mpsc::unbounded_channel();
        self.listeners.lock().unwrap_or_else(|e| e.into_inner()).push((account.to_string(), tx));
        Ok(rx)
    }

    /// Deja la cuenta lista para usarse desde un flujo: la arranca si hace falta y espera a que conecte.
    pub async fn ensure_connected(self: &Arc<Self>, app: &AppHandle, account: &str) -> Result<(), AppError> {
        let Some(current) = self.accounts.borrow().get(account).cloned() else {
            return Err(unknown(account));
        };
        // Insistir durante un bloqueo temporal puede alargarlo.
        if current.state == AccountState::Blocked {
            return Err(not_ready(&current));
        }
        if !current.state.is_live() {
            self.start(app, account, false).await?;
        }
        self.wait_connected(account, CONNECT_TIMEOUT).await
    }

    async fn wait_connected(&self, account: &str, timeout: Duration) -> Result<(), AppError> {
        let mut changes = self.accounts.subscribe();
        let settled = changes.wait_for(|accounts| {
            accounts.get(account).is_none_or(|a| {
                !matches!(a.state, AccountState::Starting | AccountState::Reconnecting)
            })
        });
        let _ = tokio::time::timeout(timeout, settled).await;

        match self.accounts.borrow().get(account) {
            Some(a) if a.state == AccountState::Connected => Ok(()),
            Some(a) => Err(not_ready(a)),
            None => Err(AppError::WhatsApp(format!("la cuenta '{account}' se eliminó"))),
        }
    }

    /// Conecta en segundo plano las cuentas indicadas, sin pedir QR.
    pub fn start_in_background(self: &Arc<Self>, app: &AppHandle, accounts: Vec<String>) {
        for account in accounts {
            let known = self.accounts.borrow().get(&account).is_some_and(|a| !a.state.is_live());
            if !known {
                continue;
            }
            let (manager, app) = (Arc::clone(self), app.clone());
            tauri::async_runtime::spawn(async move {
                if let Err(e) = manager.start(&app, &account, false).await {
                    tracing::warn!("No se pudo conectar la cuenta '{account}' al arrancar: {e}");
                }
            });
        }
    }

    /// Borra todas las cuentas (restablecimiento de fábrica).
    pub async fn wipe(self: &Arc<Self>, app: &AppHandle) {
        for account in self.list() {
            // Solo las conectadas se pueden desvincular sin esperar a la red.
            if account.state == AccountState::Connected {
                let _ = self.remove(app, &account.id).await;
            }
        }
        let child = self.process.lock().unwrap_or_else(|e| e.into_inner()).take();
        if let Some(child) = child {
            let _ = child.kill();
        }
        // Windows no deja borrar las bases de datos hasta que el proceso termina.
        for _ in 0..15 {
            match std::fs::remove_dir_all(&self.data_dir) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => tokio::time::sleep(Duration::from_millis(200)).await,
                _ => return,
            }
        }
        tracing::error!("No se pudieron borrar las cuentas de WhatsApp");
    }

    /// Envía una petición al sidecar (lo arranca si hace falta) y espera su respuesta.
    pub async fn call(
        self: &Arc<Self>,
        app: &AppHandle,
        account: &str,
        method: &str,
        params: Value,
    ) -> Result<Value, AppError> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap_or_else(|e| e.into_inner()).insert(id, tx);

        let line = format!("{}\n", json!({ "id": id, "method": method, "account": account, "params": params }));
        if let Err(e) = self.write(app, line.as_bytes()) {
            self.pending.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
            return Err(e);
        }

        match tokio::time::timeout(CALL_TIMEOUT, rx).await {
            Ok(Ok(result)) => result.map_err(AppError::WhatsApp),
            Ok(Err(_)) => Err(AppError::WhatsApp(PROCESS_CLOSED.into())),
            Err(_) => {
                self.pending.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
                Err(AppError::WhatsApp("WhatsApp no respondió a tiempo".into()))
            }
        }
    }

    fn write(self: &Arc<Self>, app: &AppHandle, line: &[u8]) -> Result<(), AppError> {
        let mut process = self.process.lock().unwrap_or_else(|e| e.into_inner());
        if process.is_none() {
            *process = Some(self.spawn(app)?);
        }
        match process.as_mut() {
            Some(child) => child
                .write(line)
                .map_err(|e| AppError::Sidecar(format!("no se pudo escribir: {e}"))),
            None => Ok(()),
        }
    }

    fn spawn(self: &Arc<Self>, app: &AppHandle) -> Result<CommandChild, AppError> {
        let (mut events, child) = app
            .shell()
            .sidecar("whatsapp-sidecar")
            .and_then(|command| command.args(["--data-dir", &self.data_dir.to_string_lossy()]).spawn())
            .map_err(|e| AppError::Sidecar(format!("no se pudo iniciar: {e}")))?;

        let (manager, app) = (Arc::clone(self), app.clone());
        tauri::async_runtime::spawn(async move {
            while let Some(event) = events.recv().await {
                match event {
                    CommandEvent::Stdout(line) => {
                        if let Some(account) = manager.on_line(&line) {
                            notify(&app, &account);
                        }
                    }
                    CommandEvent::Stderr(line) => {
                        tracing::warn!("WhatsApp: {}", String::from_utf8_lossy(&line).trim_end());
                    }
                    _ => {}
                }
            }
            for account in manager.on_exit() {
                notify(&app, &account);
            }
        });
        Ok(child)
    }

    /// Procesa una línea del sidecar. Devuelve la cuenta si acaba de dejar de funcionar.
    fn on_line(&self, line: &[u8]) -> Option<Account> {
        match serde_json::from_slice::<Message>(line) {
            Ok(Message::Response { id, result, error }) => {
                let waiting = self.pending.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
                if let Some(tx) = waiting {
                    let _ = tx.send(error.map_or(Ok(result), Err));
                }
                None
            }
            Ok(Message::Received { account, message }) => {
                let mut listeners = self.listeners.lock().unwrap_or_else(|e| e.into_inner());
                listeners.retain(|(id, tx)| if *id == account { tx.send(message.clone()).is_ok() } else { !tx.is_closed() });
                None
            }
            Ok(Message::State { account: id, state, reason, qr, phone, name }) => {
                let mut broken = None;
                self.accounts.send_modify(|accounts| {
                    let account = accounts.entry(id.clone()).or_insert_with(|| Account::new(&id));
                    let was_live = account.state.is_live();
                    account.set_state(state, reason);
                    account.qr = qr;
                    account.phone = phone.or(account.phone.take());
                    account.name = name.or(account.name.take());
                    if was_live && state.needs_attention() {
                        broken = Some(account.clone());
                    }
                });
                broken
            }
            Err(e) => {
                tracing::warn!("WhatsApp: línea ilegible del sidecar: {e}");
                None
            }
        }
    }

    /// El proceso terminó: nadie va a responder. Devuelve las cuentas que estaban en uso.
    fn on_exit(&self) -> Vec<Account> {
        self.process.lock().unwrap_or_else(|e| e.into_inner()).take();
        // Al soltar los `Sender`, quien esperaba respuesta recibe el error.
        self.pending.lock().unwrap_or_else(|e| e.into_inner()).clear();

        let mut broken = Vec::new();
        self.accounts.send_modify(|accounts| {
            for account in accounts.values_mut().filter(|a| a.state.is_live()) {
                account.set_state(AccountState::Error, Some(PROCESS_CLOSED.into()));
                broken.push(account.clone());
            }
        });
        broken
    }
}

const PROCESS_CLOSED: &str = "El proceso de WhatsApp se cerró inesperadamente.";

fn unknown(account: &str) -> AppError {
    AppError::WhatsApp(format!("la cuenta '{account}' no existe. Vincúlala en Ajustes › Conexiones."))
}

fn not_ready(account: &Account) -> AppError {
    let detail = match account.state {
        AccountState::AwaitingQr => "está esperando que escanees el código QR",
        AccountState::Starting | AccountState::Reconnecting => "sigue sin conexión con WhatsApp",
        _ => "no está conectada",
    };
    let reason = account.reason.as_deref().map(|r| format!(". {r}")).unwrap_or_default();
    AppError::WhatsApp(format!("la cuenta '{}' {detail}{reason}", account.id))
}

fn notify(app: &AppHandle, account: &Account) {
    let reason = account.reason.as_deref().unwrap_or("Se desconectó de WhatsApp.");
    if let Err(e) = crate::services::notifications::notify_session_disconnect(app, "whatsapp", "WhatsApp", &account.id, reason) {
        tracing::warn!("No se pudo notificar la desconexión de '{}': {e}", account.id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn manager() -> WhatsAppManager {
        WhatsAppManager::new(PathBuf::from("/no/existe"))
    }

    fn state(m: &WhatsAppManager, id: &str) -> Account {
        m.accounts.borrow()[id].clone()
    }

    #[test]
    fn existing_databases_are_listed_as_stopped_accounts() {
        let dir = std::env::temp_dir().join(format!("flux-wa-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        for file in ["trabajo.db", "trabajo.db-wal", "trabajo.db-shm", "casa.db"] {
            std::fs::write(dir.join(file), "").unwrap();
        }
        let accounts = WhatsAppManager::new(dir.clone()).list();
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(accounts.iter().map(|a| a.id.as_str()).collect::<Vec<_>>(), ["casa", "trabajo"]);
        assert!(accounts.iter().all(|a| a.state == AccountState::Stopped));
    }

    #[test]
    fn only_losing_a_working_account_asks_for_attention() {
        let m = manager();
        let qr = br#"{"event":"state","account":"a","state":"awaiting_qr","qr":"code"}"#;
        assert!(m.on_line(qr).is_none());
        assert_eq!(state(&m, "a").qr.as_deref(), Some("code"));

        assert!(m.on_line(br#"{"event":"state","account":"a","state":"connected","phone":"+57","name":"Ana"}"#).is_none());
        assert!(state(&m, "a").qr.is_none());

        // Un corte de red no molesta al usuario, y se recuerda de quién es la cuenta.
        assert!(m.on_line(br#"{"event":"state","account":"a","state":"reconnecting","reason":"red"}"#).is_none());
        assert_eq!(state(&m, "a").phone.as_deref(), Some("+57"));

        let gone = br#"{"event":"state","account":"a","state":"logged_out","reason":"desvinculada"}"#;
        assert_eq!(m.on_line(gone).unwrap().reason.as_deref(), Some("desvinculada"));
        assert!(m.on_line(gone).is_none(), "no se avisa dos veces");
    }

    #[test]
    fn a_message_reaches_whoever_listens_to_its_account() {
        let m = manager();
        assert!(m.listen("a").is_err(), "la cuenta no existe");
        for id in ["a", "b"] {
            m.on_line(format!(r#"{{"event":"state","account":"{id}","state":"connected"}}"#).as_bytes());
        }
        let (mut a, mut b) = (m.listen("a").unwrap(), m.listen("b").unwrap());
        // Tal y como lo escribe `incoming.go`.
        let line = br#"{"event":"message","account":"a","message":{"messageId":"1","chat":"57@s.whatsapp.net","isGroup":false,"phone":"+57","name":"Ana","type":"text","text":"hola","fileName":"","sentAt":"2030-01-01T09:00:00-05:00"}}"#;
        assert!(m.on_line(line).is_none());
        assert_eq!(a.try_recv().unwrap().text, "hola");
        assert!(b.try_recv().is_err());

        drop((a, b));
        m.on_line(line);
        assert!(m.listeners.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn responses_reach_their_caller_and_an_exit_fails_the_rest() {
        let m = manager();
        let (ok, ok_rx) = oneshot::channel();
        let (bad, bad_rx) = oneshot::channel();
        let (lost, lost_rx) = oneshot::channel();
        m.pending.lock().unwrap().extend([(1, ok), (2, bad), (3, lost)]);

        m.on_line(br#"{"id":2,"error":"no"}"#);
        m.on_line(br#"{"id":1,"result":{"unlinked":true}}"#);
        m.on_line(b"basura");
        assert_eq!(ok_rx.await.unwrap().unwrap()["unlinked"], true);
        assert_eq!(bad_rx.await.unwrap().unwrap_err(), "no");

        m.on_line(br#"{"event":"state","account":"a","state":"connected"}"#);
        m.on_line(br#"{"event":"state","account":"b","state":"stopped"}"#);
        assert_eq!(m.on_exit().len(), 1);
        assert!(lost_rx.await.is_err());
        assert_eq!(state(&m, "a").state, AccountState::Error);
        assert_eq!(state(&m, "b").state, AccountState::Stopped);
    }

    #[tokio::test]
    async fn waits_while_reconnecting_and_explains_why_it_gave_up() {
        let m = Arc::new(manager());
        m.on_line(br#"{"event":"state","account":"a","state":"reconnecting","reason":"red"}"#);
        let short = Duration::from_millis(20);
        assert!(m.wait_connected("a", short).await.unwrap_err().to_string().contains("sin conexión"));

        let waiter = tokio::spawn({
            let m = Arc::clone(&m);
            async move { m.wait_connected("a", Duration::from_secs(5)).await }
        });
        tokio::task::yield_now().await;
        m.on_line(br#"{"event":"state","account":"a","state":"connected"}"#);
        assert!(waiter.await.unwrap().is_ok());

        m.on_line(br#"{"event":"state","account":"a","state":"blocked","reason":"spam"}"#);
        assert!(m.wait_connected("a", short).await.unwrap_err().to_string().contains("spam"));
    }
}
