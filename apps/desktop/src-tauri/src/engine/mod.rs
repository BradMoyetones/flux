//! El motor: ejecuta un flujo. No conoce Tauri ni la app; recibe los nodos disponibles,
//! de dónde sacar las variables y a quién contar lo que va pasando.

pub mod context;
pub mod interpolate;
mod plan;
pub mod registry;
mod repeat;
pub mod run;
pub mod spec;
pub mod tools;
