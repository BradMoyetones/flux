//! Qué flujos están en marcha y qué pasa cuando se lanza uno que ya lo está.

use std::collections::HashMap;
use std::future::Future;
use std::sync::{Arc, Mutex, MutexGuard};

use tokio::sync::watch;
use tokio::task::AbortHandle;

use crate::errors::AppError;
use crate::models::workflow::{Overlap, Workflow};

/// Cuántas ejecuciones de un mismo flujo caben entre las que corren y las que esperan.
const MAX_TURNS: usize = 10;

struct Turn {
    run_id: String,
    abort: AbortHandle,
    /// Se cierra cuando la ejecución termina, como sea que termine.
    over: watch::Receiver<()>,
}

/// Por id de flujo, en el orden en que llegaron.
#[derive(Default)]
pub struct Turns(Mutex<HashMap<String, Vec<Turn>>>);

impl Turns {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, Vec<Turn>>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Pone en marcha una ejecución, ahora o cuando acaben las de delante, según diga el flujo.
    pub fn enter(
        self: &Arc<Self>,
        workflow: &Workflow,
        run_id: &str,
        run: impl Future<Output = ()> + Send + 'static,
    ) -> Result<(), AppError> {
        // El candado se mantiene hasta apuntarla: si termina al instante, su limpieza espera a que
        // exista lo que tiene que borrar.
        let mut all = self.lock();
        let ahead = all.get(&workflow.id).map_or(&[][..], Vec::as_slice);
        match workflow.overlap {
            Overlap::Skip if !ahead.is_empty() => return Err(AppError::AlreadyRunning(workflow.name.clone())),
            _ if ahead.len() >= MAX_TURNS => return Err(AppError::TooManyRuns(workflow.name.clone(), MAX_TURNS)),
            _ => {}
        }
        let queue: Vec<_> = match workflow.overlap {
            Overlap::Queue => ahead.iter().map(|turn| turn.over.clone()).collect(),
            _ => Vec::new(),
        };
        if !queue.is_empty() {
            tracing::info!("{}: espera a que termine la ejecución en marcha", workflow.name);
        }

        let (still_running, over) = watch::channel(());
        let seat = Seat {
            turns: Arc::clone(self),
            workflow_id: workflow.id.clone(),
            run_id: run_id.to_string(),
            _still_running: still_running,
        };
        let task = tauri::async_runtime::spawn(async move {
            let _seat = seat;
            for mut ahead in queue {
                // Nunca cambia: el `Err` de que se cerró es el aviso.
                let _ = ahead.changed().await;
            }
            run.await;
        });
        let turn = Turn { run_id: run_id.to_string(), abort: task.inner().abort_handle(), over };
        all.entry(workflow.id.clone()).or_default().push(turn);
        Ok(())
    }

    pub fn running(&self) -> Vec<String> {
        self.lock().keys().cloned().collect()
    }

    /// ¿Queda otra ejecución de ese flujo, además de esta?
    pub fn has_others(&self, workflow_id: &str, run_id: &str) -> bool {
        self.lock().get(workflow_id).is_some_and(|turns| turns.iter().any(|t| t.run_id != run_id))
    }

    /// Detiene las ejecuciones de un flujo, también las que esperan. Con `run_id`, solo esa.
    /// Devuelve si había alguna.
    pub fn stop(&self, workflow_id: &str, run_id: Option<&str>) -> bool {
        // `take` ya soltó el candado: al soltarse, una ejecución también lo pide.
        let stopped = self.take(workflow_id, |turn| run_id.is_none_or(|id| turn.run_id == id));
        stopped.iter().for_each(|turn| turn.abort.abort());
        !stopped.is_empty()
    }

    fn take(&self, workflow_id: &str, which: impl Fn(&Turn) -> bool) -> Vec<Turn> {
        let mut all = self.lock();
        let Some(turns) = all.get_mut(workflow_id) else { return Vec::new() };
        let (taken, left): (Vec<_>, Vec<_>) = std::mem::take(turns).into_iter().partition(which);
        if left.is_empty() {
            all.remove(workflow_id);
        } else {
            *turns = left;
        }
        taken
    }
}

/// El sitio de una ejecución. Lo deja al terminar, también si se cancela o revienta.
struct Seat {
    turns: Arc<Turns>,
    workflow_id: String,
    run_id: String,
    _still_running: watch::Sender<()>,
}

impl Drop for Seat {
    fn drop(&mut self) {
        self.turns.take(&self.workflow_id, |turn| turn.run_id == self.run_id);
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use serde_json::json;
    use tokio::sync::{mpsc, Notify};

    use super::*;

    struct Desk {
        turns: Arc<Turns>,
        started: mpsc::UnboundedReceiver<&'static str>,
        tell: mpsc::UnboundedSender<&'static str>,
        finish: HashMap<&'static str, Arc<Notify>>,
    }

    impl Desk {
        fn new() -> Self {
            let (tell, started) = mpsc::unbounded_channel();
            Self { turns: Arc::default(), started, tell, finish: HashMap::new() }
        }

        /// Lanza una ejecución que dura hasta que se avise a `finish[id]`.
        fn launch(&mut self, id: &'static str, overlap: &str) -> Result<(), AppError> {
            let workflow = json!({ "id": "w", "name": "Ventas", "overlap": overlap, "nodes": [], "edges": [] });
            let workflow: Workflow = serde_json::from_value(workflow).unwrap();
            let (tell, done) = (self.tell.clone(), Arc::new(Notify::new()));
            self.finish.insert(id, Arc::clone(&done));
            self.turns.enter(&workflow, id, async move {
                tell.send(id).unwrap();
                done.notified().await;
            })
        }

        async fn next(&mut self) -> Option<&'static str> {
            tokio::time::timeout(Duration::from_millis(200), self.started.recv()).await.ok().flatten()
        }

        async fn until_free(&self) {
            tokio::time::timeout(Duration::from_secs(5), async {
                while !self.turns.running().is_empty() {
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
            })
            .await
            .expect("la ejecución no dejó su sitio");
        }
    }

    #[tokio::test]
    async fn skipping_lets_only_one_run_at_a_time() {
        let mut desk = Desk::new();
        desk.launch("1", "skip").unwrap();
        assert_eq!(desk.next().await, Some("1"));
        assert!(matches!(desk.launch("2", "skip"), Err(AppError::AlreadyRunning(_))));
        desk.finish["1"].notify_one();
        desk.until_free().await;
        // Una política que esta versión no conoce es la de siempre.
        desk.launch("3", "del_futuro").unwrap();
        assert_eq!(desk.next().await, Some("3"));
    }

    #[tokio::test]
    async fn a_queue_goes_one_by_one_and_in_order() {
        let mut desk = Desk::new();
        for id in ["1", "2", "3"] {
            desk.launch(id, "queue").unwrap();
        }
        assert_eq!(desk.next().await, Some("1"));
        assert_eq!(desk.next().await, None, "la segunda espera");
        // Quitar una de la cola no adelanta a las de detrás ni las deja esperando.
        assert!(desk.turns.stop("w", Some("2")));
        assert_eq!(desk.next().await, None);
        desk.finish["1"].notify_one();
        assert_eq!(desk.next().await, Some("3"));
        assert!(!desk.turns.has_others("w", "3"));
    }

    #[tokio::test]
    async fn in_parallel_they_do_not_wait_but_there_is_a_limit() {
        let mut desk = Desk::new();
        for id in ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"] {
            desk.launch(id, "parallel").unwrap();
            assert_eq!(desk.next().await, Some(id));
        }
        assert!(matches!(desk.launch("11", "parallel"), Err(AppError::TooManyRuns(..))));
        assert!(desk.turns.stop("w", None));
        assert!(!desk.turns.stop("w", None));
        desk.until_free().await;
    }
}
