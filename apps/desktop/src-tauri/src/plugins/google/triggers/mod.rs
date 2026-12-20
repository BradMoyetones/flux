//! Los nodos por los que un flujo empieza solo con algo de Google. Se pregunta cada poco si hay algo
//! nuevo: Google solo avisa a una dirección pública, y Flux está en el equipo de la persona.

mod event;
mod file;
mod mail;
mod row;

use std::collections::VecDeque;
use std::sync::Arc;

use async_trait::async_trait;
use serde::de::DeserializeOwned;
use serde_json::Value;

use super::read;
use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::NodeSpec;
use crate::plugins::trigger;
use crate::services::google::{pace, Google, Service, Session};

/// Lo que se mira, con lo que ya se sabe de ello.
#[async_trait]
trait Source: Send + Sync {
    /// Añade a `found` lo que ha pasado desde la última vez. La primera solo mira qué había.
    async fn look(&mut self, google: &Session<'_>, found: &mut VecDeque<Value>) -> Result<(), Failure>;

    /// Algo que ya está, para probar el flujo sin esperar a que pase nada.
    async fn latest(&self, google: &Session<'_>) -> Result<Value, Failure>;
}

pub struct Kind {
    pub spec: fn() -> NodeSpec,
    pub service: Service,
    open: fn(&Value) -> Result<Box<dyn Source>, Failure>,
}

pub static KINDS: [Kind; 4] = [
    Kind { spec: mail::spec, service: Service::Gmail, open: open::<mail::Mail> },
    Kind { spec: event::spec, service: Service::GoogleCalendar, open: open::<event::Events> },
    Kind { spec: row::spec, service: Service::GoogleSheets, open: open::<row::Rows> },
    Kind { spec: file::spec, service: Service::GoogleDrive, open: open::<file::Files> },
];

fn open<S: Source + DeserializeOwned + 'static>(config: &Value) -> Result<Box<dyn Source>, Failure> {
    Ok(Box::new(read::<S>(config)?))
}

pub fn kind(node_type: &str) -> Option<&'static Kind> {
    KINDS.iter().find(|kind| (kind.spec)().node_type == node_type)
}

/// Un nodo de estos, listo para mirar.
pub struct Watch {
    pub account: String,
    service: Service,
    source: Box<dyn Source>,
}

impl Kind {
    /// `config` ya resuelta.
    pub fn watch(&self, config: &Value) -> Result<Watch, Failure> {
        let account = config["account"].as_str().unwrap_or_default().to_string();
        Ok(Watch { account, service: self.service, source: (self.open)(config)? })
    }
}

impl Watch {
    /// Mira hasta que se cancela. `tell` recibe cada novedad y dice si la pudo atender; si no, se le
    /// vuelve a ofrecer la próxima vez, antes que las siguientes.
    pub async fn run(mut self, google: Arc<Google>, tell: impl Fn(&Value) -> bool) {
        let mut waiting = VecDeque::new();
        let mut problem = String::new();
        loop {
            let looked = match google.session(&self.account, self.service) {
                Ok(session) => self.source.look(&session, &mut waiting).await.map_err(|failure| failure.message),
                Err(reason) => Err(reason),
            };
            // Se sigue mirando: lo que llegue durante un corte se atiende al volver. El mismo fallo se cuenta una vez.
            let now = looked.err().unwrap_or_default();
            if now != problem {
                if now.is_empty() {
                    tracing::info!("Vuelve a mirar {} de «{}»", self.service.name(), self.account);
                } else {
                    tracing::warn!("No se puede mirar {} de «{}»: {now}", self.service.name(), self.account);
                }
                problem = now;
            }
            while waiting.front().is_some_and(&tell) {
                waiting.pop_front();
            }
            tokio::time::sleep(pace()).await;
        }
    }
}

pub struct GoogleTrigger {
    pub google: Arc<Google>,
    pub kind: &'static Kind,
}

#[async_trait]
impl NodePlugin for GoogleTrigger {
    fn spec(&self) -> NodeSpec {
        (self.kind.spec)()
    }

    async fn execute(&self, Call { ctx, node_id, config, .. }: Call<'_>) -> Result<Output, Failure> {
        // Lo deja quien lanza el flujo. A mano no hay nada: se usa algo que ya está.
        let what = match ctx.result(node_id) {
            Some(what) => what,
            None => {
                let watch = self.kind.watch(config)?;
                let session = self.google.session(&watch.account, watch.service).map_err(Failure::permanent)?;
                watch.source.latest(&session).await?
            }
        };
        Ok(trigger::started(ctx, what).into())
    }
}
