//! Permisos que un agente pide a la persona antes de actuar fuera de Flux. Mientras no responde, su
//! flujo espera.

use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;

use super::notifications;
use crate::state::AppState;

/// Lleva los permisos que faltan por responder, cada vez que cambian.
const CHANGED_EVENT: &str = "approvals://changed";

/// Lo que se quiere hacer, para que la persona decida.
#[derive(Serialize, Clone, Debug)]
pub struct Approval {
    pub id: String,
    pub flow: String,
    pub agent: String,
    pub tool: String,
    /// Los nodos que actúan fuera, si no es solo la propia herramienta.
    pub acts: Vec<String>,
    /// Lo que rellenó el agente.
    pub input: Value,
    /// Sin respuesta en este tiempo, cuenta como un no.
    pub minutes: u64,
}

#[derive(Debug, PartialEq)]
pub enum Answer {
    Yes,
    No,
    Nobody,
}

#[derive(Default)]
pub struct Approvals {
    waiting: Mutex<Vec<(Approval, oneshot::Sender<bool>)>>,
}

impl Approvals {
    fn waiting(&self) -> MutexGuard<'_, Vec<(Approval, oneshot::Sender<bool>)>> {
        self.waiting.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn list(&self) -> Vec<Approval> {
        self.waiting().iter().map(|(approval, _)| approval.clone()).collect()
    }

    /// `false` si ya nadie esperaba esa respuesta.
    pub fn answer(&self, id: &str, allowed: bool) -> bool {
        let mut waiting = self.waiting();
        let Some(index) = waiting.iter().position(|(approval, _)| approval.id == id) else { return false };
        waiting.remove(index).1.send(allowed).is_ok()
    }

    /// Espera la respuesta. Si el flujo se detiene, la petición desaparece.
    async fn wait(&self, approval: Approval, changed: impl Fn()) -> Answer {
        struct Asked<'a, F: Fn()>(&'a Approvals, String, F);
        impl<F: Fn()> Drop for Asked<'_, F> {
            fn drop(&mut self) {
                self.0.waiting().retain(|(approval, _)| approval.id != self.1);
                (self.2)();
            }
        }

        let (answer, answered) = oneshot::channel();
        let (id, limit) = (approval.id.clone(), Duration::from_secs(approval.minutes * 60));
        self.waiting().push((approval, answer));
        changed();
        let _asked = Asked(self, id, changed);
        match tokio::time::timeout(limit, answered).await {
            Ok(Ok(true)) => Answer::Yes,
            Ok(_) => Answer::No,
            Err(_) => Answer::Nobody,
        }
    }
}

pub async fn ask(app: &AppHandle, approval: Approval) -> Answer {
    let state = Arc::clone(app.state::<Arc<AppState>>().inner());
    if let Err(e) = notifications::notify_approval(app, &approval.agent, &approval.tool) {
        tracing::warn!("No se pudo avisar de un permiso pendiente: {e}");
    }
    state.approvals.wait(approval, || drop(app.emit(CHANGED_EVENT, state.approvals.list()))).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn approval(id: &str, minutes: u64) -> Approval {
        Approval { id: id.into(), flow: "f".into(), agent: "a".into(), tool: "t".into(), acts: vec![], input: Value::Null, minutes }
    }

    #[tokio::test]
    async fn only_a_yes_is_a_yes_and_nothing_is_left_behind() {
        let approvals = Approvals::default();
        let answered = |id: &'static str, allowed| {
            let approvals = &approvals;
            async move {
                tokio::task::yield_now().await;
                assert!(approvals.answer(id, allowed));
            }
        };
        assert_eq!(tokio::join!(approvals.wait(approval("1", 5), || ()), answered("1", true)).0, Answer::Yes);
        assert_eq!(tokio::join!(approvals.wait(approval("2", 5), || ()), answered("2", false)).0, Answer::No);
        assert_eq!(approvals.wait(approval("3", 0), || ()).await, Answer::Nobody);
        assert!(!approvals.answer("3", true));

        // El flujo se detiene mientras espera.
        let stopped = tokio::time::timeout(Duration::from_millis(10), approvals.wait(approval("4", 5), || ())).await;
        assert!(stopped.is_err() && approvals.list().is_empty());
    }
}
