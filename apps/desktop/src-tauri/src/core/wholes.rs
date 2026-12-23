//! Los resultados que el historial guarda recortados, enteros: solo los de la última ejecución de
//! cada flujo (y las pruebas de después), y mientras Flux siga abierto.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use serde::Serialize;

use crate::engine::context::Shown;
use crate::engine::run::{NodeReport, Round};
use crate::models::runtime::NodeStatus;

/// Lo que pueden ocupar las vueltas de las repeticiones de un flujo. Lo de fuera de ellas no se limita:
/// es un resultado por nodo, y el motor ya lo tiene en memoria.
const ROOM: usize = 64 * 1024 * 1024;

/// Como JSON. `None` si no se recortó.
#[derive(Clone, Default, Serialize, PartialEq, Debug)]
pub struct Whole {
    input: Option<Arc<str>>,
    output: Option<Arc<str>>,
}

/// En qué ejecución (`None` si fue una prueba) y en qué vuelta.
type Moment = (Option<String>, Round);

#[derive(Default)]
struct Flow {
    /// Por id de nodo.
    kept: HashMap<String, HashMap<Moment, Whole>>,
    /// Lo último que se enseñó de cada nodo.
    shown: HashMap<String, Moment>,
    in_rounds: usize,
}

/// Por id de flujo.
#[derive(Default)]
pub struct Wholes(Mutex<HashMap<String, Flow>>);

impl Wholes {
    fn flows(&self) -> MutexGuard<'_, HashMap<String, Flow>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Olvida lo de un flujo, o todo.
    pub fn forget(&self, workflow_id: Option<&str>) {
        match workflow_id {
            Some(id) => drop(self.flows().remove(id)),
            None => self.flows().clear(),
        }
    }

    /// Apunta lo que se recortó de un nodo. `shown`: es lo que la interfaz enseña ahora de él.
    pub fn keep(&self, workflow_id: &str, node_id: &str, moment: Moment, status: &NodeStatus, report: &NodeReport, shown: bool) {
        let mut flows = self.flows();
        let flow = flows.entry(workflow_id.to_string()).or_default();
        if shown {
            flow.shown.insert(node_id.to_string(), moment.clone());
        }
        let whole = |part: &Option<Shown>| part.as_ref().and_then(|p| p.whole.clone());
        let (input, output) = (whole(&report.input), whole(&report.output));
        let kept = flow.kept.entry(node_id.to_string()).or_default();
        if *status == NodeStatus::Running {
            kept.remove(&moment);
        }
        if input.is_none() && output.is_none() {
            return;
        }
        if !moment.1.is_empty() {
            let size = [&input, &output].into_iter().flatten().map(|text| text.len()).sum::<usize>();
            if flow.in_rounds + size > ROOM {
                return;
            }
            flow.in_rounds += size;
        }
        let whole = kept.entry(moment).or_default();
        whole.input = input.or(whole.input.take());
        whole.output = output.or(whole.output.take());
    }

    /// Lo de un nodo en ese momento o, sin él, lo último que se enseñó.
    pub fn get(&self, workflow_id: &str, node_id: &str, moment: Option<Moment>) -> Option<Whole> {
        let flows = self.flows();
        let flow = flows.get(workflow_id)?;
        let moment = moment.or_else(|| flow.shown.get(node_id).cloned())?;
        flow.kept.get(node_id)?.get(&moment).cloned()
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn long(size: usize) -> Option<Shown> {
        Some(Shown { value: json!("…"), whole: Some("x".repeat(size).into()) })
    }

    #[test]
    fn keeps_whole_what_was_cut_in_each_moment() {
        let wholes = Wholes::default();
        let run = |round: &[usize]| (Some("r1".to_string()), round.to_vec());
        let keep = |moment: Moment, status, report, shown| wholes.keep("w", "n", moment, &status, &report, shown);
        keep(run(&[]), NodeStatus::Running, NodeReport { input: long(1), ..Default::default() }, true);
        keep(run(&[]), NodeStatus::Success, NodeReport { output: long(2), ..Default::default() }, true);
        let both = wholes.get("w", "n", None).unwrap();
        assert_eq!((both.input.unwrap().len(), both.output.unwrap().len()), (1, 2));

        // Una prueba después: es lo que se enseña, y lo de la ejecución sigue ahí.
        keep((None, vec![]), NodeStatus::Running, NodeReport::default(), true);
        assert_eq!(wholes.get("w", "n", None), None);
        keep((None, vec![]), NodeStatus::Success, NodeReport { output: long(3), ..Default::default() }, true);
        assert_eq!(wholes.get("w", "n", None).unwrap().output.unwrap().len(), 3);
        assert_eq!(wholes.get("w", "n", Some(run(&[]))).unwrap().output.unwrap().len(), 2);

        // Las vueltas tienen un tope; el resultado del nodo en conjunto, no.
        keep(run(&[0]), NodeStatus::Success, NodeReport { output: long(ROOM), ..Default::default() }, false);
        keep(run(&[1]), NodeStatus::Success, NodeReport { output: long(1), ..Default::default() }, false);
        assert!(wholes.get("w", "n", Some(run(&[0]))).is_some() && wholes.get("w", "n", Some(run(&[1]))).is_none());

        wholes.forget(Some("w"));
        assert_eq!(wholes.get("w", "n", None), None);
    }
}
