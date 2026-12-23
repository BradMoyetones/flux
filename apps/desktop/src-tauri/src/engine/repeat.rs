//! Las vueltas de una repetición: lo que cuelga de su salida `EACH`, una vez por cada elemento.

use std::collections::HashMap;
use std::sync::Arc;

use serde_json::{json, Value};
use tokio::task::JoinSet;

use super::context::Shown;
use super::registry::{Failure, Output};
use super::run::{run_level, NodeReport, Pass, State};
use super::spec::DONE;
use crate::models::runtime::NodeStatus;

/// Cuántas vueltas pueden correr a la vez.
pub const MAX_PARALLEL: usize = 10;

struct Ended {
    index: usize,
    item: Value,
    result: Result<Value, String>,
    states: HashMap<String, State>,
}

/// Da una vuelta por elemento, de `parallel` en `parallel`. Si una falla no empieza ninguna más,
/// salvo con `onItemError: "continue"`; las que ya corren terminan.
pub(super) async fn repeat(pass: &Arc<Pass>, id: &str, items: Vec<Value>, config: &Value) -> Result<Output, Failure> {
    let total = items.len();
    if pass.run.alone {
        // Probarlo suelto enseña el primer elemento, y lo deja listo para probar los nodos de dentro.
        let first = items.first().map_or(json!({ "total": 0 }), |item| current(item, 0, total));
        pass.ctx.round(id).set_result(id, first.clone());
        return Ok(first.into());
    }

    let parallel = (config["parallel"].as_f64().unwrap_or(1.0) as usize).clamp(1, MAX_PARALLEL);
    let keep_going = config["onItemError"] == "continue";
    let empty = pass.run.plan.inside(id).next().is_none();
    let mut waiting = items.into_iter().enumerate().take(if empty { 0 } else { total });

    let (mut results, mut errors, mut stopped) = (vec![Value::Null; total], Vec::new(), None);
    let mut tally = Tally::default();
    let mut rounds = JoinSet::new();
    let mut done = 0;
    loop {
        while stopped.is_none() && rounds.len() < parallel {
            let Some((index, item)) = waiting.next() else { break };
            rounds.spawn(round(Arc::clone(pass), id.to_string(), index, item, total));
        }
        pass.progress(id, done, total);
        let Some(ended) = rounds.join_next().await else { break };
        let Ended { index, item, result, states } =
            ended.map_err(|_| Failure::permanent("Una vuelta se detuvo por un error interno"))?;
        done += 1;
        tally.add(states);
        match result {
            Ok(value) => results[index] = value,
            Err(error) => {
                if !keep_going {
                    stopped.get_or_insert(format!("vuelta {} de {total}. {error}", index + 1));
                }
                errors.push(json!({ "index": index, "item": item, "error": error }));
            }
        }
    }
    tally.settle(pass, done);

    let value = json!({ "total": total, "results": results, "errors": errors });
    match stopped {
        None => Ok(Output { port: Some(DONE.into()), ..value.into() }),
        Some(error) => Err(Failure { output: Some(value), ..Failure::permanent(error) }),
    }
}

/// Lo que ven los nodos de dentro en cada vuelta.
fn current(item: &Value, index: usize, total: usize) -> Value {
    json!({ "item": item, "index": index, "number": index + 1, "total": total })
}

async fn round(outer: Arc<Pass>, id: String, index: usize, item: Value, total: usize) -> Ended {
    let ctx = outer.ctx.round(&id);
    ctx.set_result(&id, current(&item, index, total));
    let inside = outer.run.plan.inside(&id).cloned().collect();
    let pass = Pass::round(outer, index, ctx, &inside, None);
    let result = run_level(&pass, Some(&id), None).await;
    Ended { index, item, result, states: pass.take_states() }
}

/// Cómo le fue a cada nodo de dentro entre todas las vueltas.
#[derive(Default)]
pub(super) struct Tally(HashMap<String, Total>);

#[derive(Default)]
struct Total {
    succeeded: bool,
    failures: usize,
    first_error: Option<String>,
    last_output: Option<Shown>,
}

impl Tally {
    pub fn add(&mut self, states: HashMap<String, State>) {
        for (id, State { status, error, output }) in states {
            let total = self.0.entry(id).or_default();
            total.succeeded |= status == NodeStatus::Success;
            if status == NodeStatus::Error {
                total.failures += 1;
                total.first_error = total.first_error.take().or(error);
            }
            total.last_output = output.or(total.last_output.take());
        }
    }

    /// Deja cada nodo con un solo estado. Los que ninguna vuelta ejecutó los cierra quien nos llama.
    pub fn settle(self, pass: &Pass, rounds: usize) {
        for (id, total) in self.0 {
            let status = match total {
                Total { failures: 1.., .. } => NodeStatus::Error,
                Total { succeeded: true, .. } => NodeStatus::Success,
                _ => continue,
            };
            let error = total.first_error.map(|error| match rounds {
                1 => error,
                _ => format!("Falló en {} de {rounds} vueltas. La primera vez: {error}", total.failures),
            });
            pass.node(&id, status, NodeReport { output: total.last_output, error, input: None });
        }
    }
}
