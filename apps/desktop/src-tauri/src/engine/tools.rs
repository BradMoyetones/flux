//! Lo que cuelga de la salida `EACH` de un nodo, como herramientas que él decide usar: cada
//! conexión es una, y usarla es dar una vuelta solo por su rama.

use std::sync::{Arc, Mutex, MutexGuard};

use serde_json::Value;

use super::interpolate::references;
use super::repeat::Tally;
use super::run::{run_level, Pass};
use super::spec::{active_fields, EACH};

pub struct Tool {
    /// El nombre del primer nodo de la rama.
    pub name: String,
    pub label: String,
    /// Lo que hacen sus nodos, en orden.
    pub does: String,
    /// Los datos que espera: cada `{{nodo.dato}}` de la rama que pide algo a quien la usa, y dónde
    /// se pone.
    pub params: Vec<(String, String)>,
    /// Los nodos de la rama que hacen algo fuera de Flux, por su etiqueta.
    pub acts: Vec<String>,
    head: String,
}

#[cfg(test)]
impl Tool {
    pub fn fake(name: &str, params: &[&str]) -> Self {
        let text = || name.to_string();
        let params = params.iter().map(|param| (param.to_string(), String::new())).collect();
        Self { name: text(), label: text(), does: text(), params, acts: Vec::new(), head: text() }
    }
}

pub struct Toolbox {
    pass: Arc<Pass>,
    id: String,
    used: Mutex<(usize, Tally)>,
}

impl Toolbox {
    pub(super) fn new(pass: Arc<Pass>, id: &str) -> Self {
        Self { pass, id: id.to_string(), used: Mutex::default() }
    }

    fn used(&self) -> MutexGuard<'_, (usize, Tally)> {
        self.used.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// El flujo y el nodo que tiene las herramientas, como los ve la persona.
    pub fn owner(&self) -> (&str, &str) {
        (&self.pass.run.name, self.pass.run.plan.label(&self.id))
    }

    pub fn tools(&self) -> Vec<Tool> {
        let plan = &self.pass.run.plan;
        let heads = plan.outgoing(&self.id).filter(|e| e.source_handle.as_deref() == Some(EACH));
        let mut heads: Vec<&str> = heads.map(|e| e.target.as_str()).collect();
        heads.sort_unstable();
        heads.dedup();
        heads.into_iter().filter_map(|head| self.tool(head)).collect()
    }

    fn tool(&self, head: &str) -> Option<Tool> {
        let run = &self.pass.run;
        let owner = &run.plan.node(&self.id)?.name;
        let first = run.plan.node(head)?;
        let (mut does, mut acts) = (Vec::new(), Vec::new());
        let mut params: Vec<(String, String)> = Vec::new();
        for node in run.plan.branch(head) {
            let Some((spec, plugin)) = run.registry.get(&node.node_type) else { continue };
            does.push(format!("{}: {}", node.label, spec.description));
            if plugin.acts(&node.config) {
                acts.push(node.label.clone());
            }
            let Some(config) = node.config.as_object() else { continue };
            for field in active_fields(&spec.fields, config) {
                let asked = config.get(field.key).map(|value| references(value, &[owner, &self.id])).unwrap_or_default();
                for name in asked {
                    let place = format!("«{}» de «{}»", field.label, node.label);
                    match params.iter_mut().find(|(known, _)| *known == name) {
                        Some((_, places)) if places.contains(&place) => {}
                        Some((_, places)) => *places = format!("{places}, {place}"),
                        None => params.push((name, place)),
                    }
                }
            }
        }
        Some(Tool { name: first.name.clone(), label: first.label.clone(), does: does.join(" "), params, acts, head: head.to_string() })
    }

    /// Recorre la rama de `tool`. Sus nodos leen `given` como el resultado del nodo que la usa.
    /// Devuelve lo que deja, sin secretos y recortado.
    pub async fn run(&self, tool: &Tool, given: Value) -> Result<Value, String> {
        let index = {
            let mut used = self.used();
            used.0 += 1;
            used.0 - 1
        };
        let ctx = self.pass.ctx.round(&self.id);
        ctx.set_result(&self.id, given);
        let branch = self.pass.run.plan.branch(&tool.head).into_iter().map(|n| n.id.clone()).collect();
        let pass = Pass::round(Arc::clone(&self.pass), index, ctx, &branch);
        let result = run_level(&pass, Some(&self.id), Some(&branch)).await;
        self.used().1.add(pass.take_states());
        result.map(|value| self.pass.ctx.for_display(&value))
    }

    /// Cuenta en el lienzo por dónde va.
    pub fn progress(&self, done: usize, total: usize) {
        self.pass.progress(&self.id, done, total);
    }

    /// Deja cada nodo usado con un solo estado.
    pub(super) fn settle(&self) {
        let (rounds, tally) = std::mem::take(&mut *self.used());
        tally.settle(&self.pass, rounds);
    }
}
