//! Lleva los mensajes de `tracing` a la consola de la interfaz.

use std::collections::VecDeque;
use std::sync::{Mutex, MutexGuard};

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::sync::mpsc;
use tokio::time::{interval, Duration};
use tracing::Subscriber;
use tracing_subscriber::{layer::Context, Layer};

const MAX_LINES: usize = 1000;

#[derive(Clone, Serialize)]
pub struct LogLine {
    at: String,
    level: &'static str,
    message: String,
}

static HISTORY: Mutex<VecDeque<LogLine>> = Mutex::new(VecDeque::new());

fn history() -> MutexGuard<'static, VecDeque<LogLine>> {
    HISTORY.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn get_log_history() -> Vec<LogLine> {
    history().iter().cloned().collect()
}

pub struct TerminalLayer {
    sender: mpsc::Sender<LogLine>,
}

impl<S: Subscriber> Layer<S> for TerminalLayer {
    fn on_event(&self, event: &tracing::Event<'_>, _ctx: Context<'_, S>) {
        let mut message = Message(String::new());
        event.record(&mut message);
        let _ = self.sender.try_send(LogLine {
            at: chrono::Utc::now().to_rfc3339(),
            level: event.metadata().level().as_str(),
            message: message.0,
        });
    }
}

struct Message(String);

impl tracing::field::Visit for Message {
    fn record_debug(&mut self, field: &tracing::field::Field, value: &dyn std::fmt::Debug) {
        if field.name() == "message" {
            self.0 = format!("{value:?}");
        }
    }
}

pub fn init_terminal_logger(app: AppHandle) -> TerminalLayer {
    let (sender, mut lines) = mpsc::channel::<LogLine>(10000);

    tauri::async_runtime::spawn(async move {
        // Se envían por grupos: un evento por línea satura la interfaz.
        let mut pending = Vec::new();
        let mut tick = interval(Duration::from_millis(50));
        loop {
            tokio::select! {
                Some(line) = lines.recv() => {
                    let mut history = history();
                    if history.len() == MAX_LINES {
                        history.pop_front();
                    }
                    history.push_back(line.clone());
                    pending.push(line);
                }
                _ = tick.tick() => {
                    if !pending.is_empty() {
                        let _ = app.emit("log://lines", std::mem::take(&mut pending));
                    }
                }
            }
        }
    });

    TerminalLayer { sender }
}
