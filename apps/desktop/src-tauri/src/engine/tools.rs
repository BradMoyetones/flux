//! Lo que cuelga de la salida `EACH` de un nodo, como herramientas que él decide usar: cada
//! conexión es una, o varias si el nodo trae las suyas, y usarla es dar una vuelta solo por su rama.

use std::sync::{Arc, Mutex, MutexGuard};

use serde_json::{json, Map, Value};

use super::interpolate::{references, resolve_fields};
use super::registry::Offer;
use super::repeat::Tally;
use super::run::{run_level, Pass};
use super::spec::{active_fields, EACH};
use crate::models::workflow::Node;

pub struct Tool {
    /// El nombre del primer nodo de la rama.
    pub name: String,
    pub label: String,
    /// Lo que hacen sus nodos, en orden.
    pub does: String,
    /// JSON Schema de lo que espera: lo que pide el propio nodo si trae sus herramientas o, si no,
    /// cada `{{nodo.dato}}` con el que la rama pide algo a quien la usa.
    pub input: Value,
    /// Los nodos de la rama que hacen algo fuera de Flux, por su etiqueta.
    pub acts: Vec<String>,
    head: String,
    /// Cuál de las que trae `head`.
    own: Option<String>,
}

struct Branch {
    /// Lo que hacen, en orden.
    does: String,
    acts: Vec<String>,
    /// Cada dato que piden y dónde lo ponen.
    params: Vec<(String, String)>,
}

#[cfg(test)]
impl Tool {
    pub fn fake(name: &str, params: &[&str]) -> Self {
        let text = || name.to_string();
        let params = params.iter().map(|param| (param.to_string(), String::new())).collect();
        Self { name: text(), label: text(), does: text(), input: schema(params), acts: Vec::new(), head: text(), own: None }
    }
}

fn schema(params: Vec<(String, String)>) -> Value {
    let keys: Vec<_> = params.iter().map(|(name, _)| name.clone()).collect();
    let property = |(name, place)| (name, json!({ "type": "string", "description": format!("Se usa en {place}") }));
    let properties: Map<String, Value> = params.into_iter().map(property).collect();
    json!({ "type": "object", "properties": properties, "required": keys, "additionalProperties": false })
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

    /// El `Err` es que un nodo no pudo decir cuáles trae.
    pub async fn tools(&self) -> Result<Vec<Tool>, String> {
        let plan = &self.pass.run.plan;
        let heads = plan.outgoing(&self.id).filter(|e| e.source_handle.as_deref() == Some(EACH));
        let mut heads: Vec<&str> = heads.map(|e| e.target.as_str()).collect();
        heads.sort_unstable();
        heads.dedup();
        let mut tools = Vec::new();
        for head in heads {
            tools.extend(self.tools_of(head).await?);
        }
        Ok(tools)
    }

    async fn tools_of(&self, head: &str) -> Result<Vec<Tool>, String> {
        let Pass { run, ctx, .. } = &*self.pass;
        let Some(first) = run.plan.node(head) else { return Ok(Vec::new()) };
        let branch = run.plan.branch(head);
        for node in &branch {
            let allowed = run.registry.get(&node.node_type).map_or(Ok(()), |(_, plugin)| plugin.for_agents(&node.config));
            allowed.map_err(|reason| format!("«{}» {reason}", node.label))?;
        }
        let Some((spec, plugin)) = run.registry.get(&first.node_type).filter(|(_, plugin)| plugin.brings_tools(&first.config)) else {
            let Branch { does, acts, params } = self.read(&branch);
            let (name, label) = (first.name.clone(), first.label.clone());
            return Ok(vec![Tool { name, label, does, input: schema(params), acts, head: head.into(), own: None }]);
        };

        let failed = |error: String| format!("«{}»: {}", first.label, ctx.redact(&error));
        let config = resolve_fields(&spec.fields, &first.config, ctx).map_err(failed)?;
        let offers = plugin.offers(&config).await.map_err(failed)?;
        let behind = self.read(&branch[1..]);
        let tool = |offer: Offer| {
            let label = format!("{} · {}", first.label, offer.name);
            Tool {
                name: format!("{}_{}", first.name, offer.name),
                does: format!("{} {}", offer.description, behind.does).trim().into(),
                input: offer.input,
                acts: offer.acts.then(|| label.clone()).into_iter().chain(behind.acts.iter().cloned()).collect(),
                label,
                head: head.into(),
                own: Some(offer.name),
            }
        };
        Ok(offers.into_iter().map(tool).collect())
    }

    /// Lo que se ve desde fuera de esos nodos.
    fn read(&self, nodes: &[&Node]) -> Branch {
        let run = &self.pass.run;
        let names = [run.plan.node(&self.id).map_or("", |n| &n.name), &self.id];
        let (mut does, mut acts) = (Vec::new(), Vec::new());
        let mut params: Vec<(String, String)> = Vec::new();
        for node in nodes {
            let Some((spec, plugin)) = run.registry.get(&node.node_type) else { continue };
            does.push(format!("{}: {}", node.label, spec.description));
            if plugin.acts(&node.config) {
                acts.push(node.label.clone());
            }
            let Some(config) = node.config.as_object() else { continue };
            for field in active_fields(&spec.fields, config) {
                for name in config.get(field.key).map(|value| references(value, &names)).unwrap_or_default() {
                    let place = format!("«{}» de «{}»", field.label, node.label);
                    match params.iter_mut().find(|(known, _)| *known == name) {
                        Some((_, places)) if places.contains(&place) => {}
                        Some((_, places)) => *places = format!("{places}, {place}"),
                        None => params.push((name, place)),
                    }
                }
            }
        }
        Branch { does: does.join(" "), acts, params }
    }

    /// Recorre la rama de `tool`. Sus nodos leen `input` como el resultado del nodo que la usa.
    /// Devuelve lo que deja, sin secretos y recortado.
    pub async fn run(&self, tool: &Tool, input: Value) -> Result<Value, String> {
        let index = {
            let mut used = self.used();
            used.0 += 1;
            used.0 - 1
        };
        let given = tool.own.as_ref().map(|own| (tool.head.clone(), json!({ "tool": own, "input": input })));
        let ctx = self.pass.ctx.round(&self.id);
        ctx.set_result(&self.id, input);
        let branch = self.pass.run.plan.branch(&tool.head).into_iter().map(|n| n.id.clone()).collect();
        let pass = Pass::round(Arc::clone(&self.pass), index, ctx, &branch, given);
        let result = run_level(&pass, Some(&self.id), Some(&branch)).await;
        self.used().1.add(pass.take_states());
        result.map(|value| self.pass.ctx.for_display(&value).value)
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
