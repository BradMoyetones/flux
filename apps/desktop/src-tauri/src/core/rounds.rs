//! Qué se guarda y qué se enseña de las vueltas de una repetición: una lista larga no puede llenar
//! el historial ni ahogar la interfaz.

use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

use crate::engine::run::Round;
use crate::models::runtime::NodeStatus;

/// Las vueltas de cada nodo que se guardan. Después, solo las que fallan, hasta `KEPT_FAILING`.
const KEPT: usize = 100;
const KEPT_FAILING: usize = 500;

/// Lo mínimo que se ve una vuelta antes de pasar a la siguiente.
const VISIBLE: Duration = Duration::from_millis(100);

#[derive(Default)]
pub struct Rounds {
    kept: HashMap<String, HashSet<Round>>,
    /// La vuelta que se está enseñando y desde cuándo, por lo hondo que esté.
    shown: HashMap<usize, (Round, Instant)>,
    /// Cuándo se contó por última vez cómo va cada repetición.
    counted: HashMap<String, Instant>,
}

impl Rounds {
    /// ¿Va al historial?
    pub fn keeps(&mut self, node_id: &str, round: &Round, status: &NodeStatus) -> bool {
        if round.is_empty() {
            return true;
        }
        let kept = self.kept.entry(node_id.to_string()).or_default();
        let room = if *status == NodeStatus::Error { KEPT_FAILING } else { KEPT };
        if !kept.contains(round) && kept.len() < room {
            kept.insert(round.clone());
        }
        kept.contains(round)
    }

    /// ¿Se enseña en directo? Las que pasan demasiado rápido se saltan enteras: al acabar llega el
    /// estado del nodo en conjunto.
    pub fn shows(&mut self, round: &Round) -> bool {
        if round.is_empty() {
            return true;
        }
        match self.shown.get(&round.len()) {
            Some((shown, _)) if shown == round => true,
            Some((_, since)) if since.elapsed() < VISIBLE => false,
            _ => {
                self.shown.insert(round.len(), (round.clone(), Instant::now()));
                true
            }
        }
    }

    /// ¿Se cuenta cómo va? Siempre al empezar y al acabar.
    pub fn counts(&mut self, node_id: &str, done: usize, total: usize) -> bool {
        let recent = self.counted.get(node_id).is_some_and(|last| last.elapsed() < VISIBLE);
        let counts = !recent || done == 0 || done == total;
        if counts {
            self.counted.insert(node_id.to_string(), Instant::now());
        }
        counts
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_first_rounds_and_then_only_failures() {
        let mut rounds = Rounds::default();
        for i in 0..KEPT {
            assert!(rounds.keeps("a", &vec![i], &NodeStatus::Running));
        }
        let late = vec![KEPT];
        assert!(!rounds.keeps("a", &late, &NodeStatus::Running));
        assert!(rounds.keeps("a", &late, &NodeStatus::Error));
        assert!(rounds.keeps("a", &vec![3], &NodeStatus::Success) && rounds.keeps("b", &late, &NodeStatus::Running));
        assert!(rounds.keeps("a", &vec![], &NodeStatus::Success));
        let failing = (KEPT..10_000).filter(|i| rounds.keeps("a", &vec![*i], &NodeStatus::Error)).count();
        assert_eq!(failing, KEPT_FAILING - KEPT);
    }

    #[test]
    fn shows_whole_rounds_and_skips_the_ones_that_fly_by() {
        let mut rounds = Rounds::default();
        assert!(rounds.shows(&vec![0]));
        assert!(!rounds.shows(&vec![1]));
        assert!(rounds.shows(&vec![0]) && rounds.shows(&vec![]) && rounds.shows(&vec![1, 0]));
        std::thread::sleep(VISIBLE);
        assert!(rounds.shows(&vec![2]) && !rounds.shows(&vec![0]));
        assert!(rounds.counts("r", 0, 9) && !rounds.counts("r", 1, 9) && rounds.counts("r", 9, 9));
    }
}
