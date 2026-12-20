//! El flujo tal como se recorre: qué hay en cada nivel y qué se repite dentro de qué.

use std::collections::{HashMap, HashSet};

use petgraph::algo::toposort;
use petgraph::graphmap::DiGraphMap;

use super::registry::PluginRegistry;
use super::spec::{EACH, ON_FAILURE};
use crate::models::workflow::{Edge, Node, Workflow};

pub struct Plan {
    nodes: Vec<Node>,
    edges: Vec<Edge>,
    /// Por cada repetición, lo que cuelga de su salida `EACH`, también lo de las que lleva dentro.
    bodies: HashMap<String, HashSet<String>>,
}

impl Plan {
    pub fn new(workflow: &Workflow, registry: &PluginRegistry) -> Self {
        let known: HashSet<&str> = workflow.nodes.iter().map(|n| n.id.as_str()).collect();
        // Una conexión con un nodo borrado no cuenta: esperarlo dejaría el flujo colgado.
        let edges: Vec<Edge> = workflow
            .edges
            .iter()
            .filter(|e| known.contains(e.source.as_str()) && known.contains(e.target.as_str()))
            .cloned()
            .collect();
        let bodies = workflow
            .nodes
            .iter()
            .filter(|n| registry.get(&n.node_type).is_some_and(|(spec, _)| spec.repeats))
            .map(|n| (n.id.clone(), reached(&edges, edges.iter().filter(|e| enters(e, &n.id)).collect())))
            .collect();
        Self { nodes: workflow.nodes.clone(), edges, bodies }
    }

    /// Por qué no se puede recorrer, dicho a la persona.
    pub fn problem(&self) -> Option<String> {
        let mut graph = DiGraphMap::new();
        for edge in &self.edges {
            graph.add_edge(edge.source.as_str(), edge.target.as_str(), ());
        }
        if let Err(cycle) = toposort(&graph, None) {
            return Some(format!(
                "Las conexiones forman un círculo que pasa por «{}». Quita una para poder ejecutarlo.",
                self.label(cycle.node_id())
            ));
        }
        self.bodies.iter().find_map(|(id, body)| {
            let edge = self
                .edges
                .iter()
                .find(|e| body.contains(&e.target) && !body.contains(&e.source) && !enters(e, id))?;
            Some(format!(
                "«{}» está dentro de «{}» y también recibe una conexión de «{}», que queda fuera. Quita una de las dos.",
                self.label(&edge.target),
                self.label(id),
                self.label(&edge.source)
            ))
        })
    }

    pub fn node(&self, id: &str) -> Option<&Node> {
        self.nodes.iter().find(|n| n.id == id)
    }

    pub fn label<'a>(&'a self, id: &'a str) -> &'a str {
        self.node(id).map_or(id, |n| &n.label)
    }

    /// Los nodos que se recorren a la vez: los del flujo, o los de una vuelta de `repeat`. Lo que
    /// se repite dentro de otro nodo no está: lo recorre él.
    pub fn level(&self, repeat: Option<&str>) -> Vec<&Node> {
        let scope = |id: &str| repeat.is_none_or(|repeat| self.bodies[repeat].contains(id));
        let nested = |id: &str| self.bodies.iter().any(|(other, body)| scope(other) && body.contains(id));
        self.nodes.iter().filter(|n| scope(&n.id) && !nested(&n.id)).collect()
    }

    pub fn incoming<'a>(&'a self, id: &'a str) -> impl Iterator<Item = &'a Edge> {
        self.edges.iter().filter(move |e| e.target == id)
    }

    pub fn outgoing<'a>(&'a self, id: &'a str) -> impl Iterator<Item = &'a Edge> {
        self.edges.iter().filter(move |e| e.source == id)
    }

    /// Todo lo que se repite dentro de un nodo. Vacío si no es una repetición.
    pub fn inside(&self, id: &str) -> impl Iterator<Item = &String> {
        self.bodies.get(id).into_iter().flatten()
    }

    /// Un nodo y todo lo que cuelga de él, empezando por él.
    pub fn branch(&self, head: &str) -> Vec<&Node> {
        let below = reached(&self.edges, self.outgoing(head).collect());
        let rest = self.nodes.iter().filter(|n| n.id != head && below.contains(&n.id));
        self.node(head).into_iter().chain(rest).collect()
    }

    /// Las repeticiones que contienen a un nodo, de fuera a dentro.
    pub fn around(&self, id: &str) -> Vec<&str> {
        let mut around: Vec<_> = self.bodies.iter().filter(|(_, body)| body.contains(id)).collect();
        around.sort_by_key(|(_, body)| std::cmp::Reverse(body.len()));
        around.into_iter().map(|(id, _)| id.as_str()).collect()
    }

    /// ¿Hay algo conectado a su salida «Si falla»?
    pub fn is_rescued(&self, id: &str) -> bool {
        self.outgoing(id).any(|e| e.source_handle.as_deref() == Some(ON_FAILURE))
    }
}

fn enters(edge: &Edge, repeat: &str) -> bool {
    edge.source == repeat && edge.source_handle.as_deref() == Some(EACH)
}

/// Adonde se llega siguiendo esas conexiones.
fn reached<'a>(edges: &'a [Edge], mut pending: Vec<&'a Edge>) -> HashSet<String> {
    let mut reached = HashSet::new();
    while let Some(edge) = pending.pop() {
        if reached.insert(edge.target.clone()) {
            pending.extend(edges.iter().filter(|e| e.source == edge.target));
        }
    }
    reached
}
