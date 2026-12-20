//! Los nodos de Google. Cada uno es un servicio y su campo «Acción» dice qué hacer con él.

pub mod agent;
pub mod calendar;
pub mod drive;
pub mod gmail;
pub mod sheets;
pub mod triggers;

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use regex::Regex;
use reqwest::Url;
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::engine::registry::Failure;
use crate::engine::spec::Field;

/// La interfaz lo dibuja con las cuentas del conector: `component` es su id y `-account`.
fn account(component: &'static str) -> Field {
    Field::custom("account", "Cuenta", component, "").required()
}

fn read<T: DeserializeOwned>(config: &Value) -> Result<T, Failure> {
    serde_json::from_value(config.clone()).map_err(|e| Failure::permanent(format!("La configuración del nodo no es válida: {e}")))
}

/// `base` con esas partes detrás, aunque lleven barras o espacios.
fn url(base: &str, parts: &[&str]) -> String {
    let mut url = Url::parse(base).expect("las direcciones de Google son fijas");
    url.path_segments_mut().expect("las direcciones de Google son fijas").extend(parts);
    url.into()
}

/// El id de un archivo, carpeta u hoja, escrito tal cual o dentro de su enlace.
fn id_in(text: &str) -> &str {
    static LINK: OnceLock<Regex> = OnceLock::new();
    let link = LINK.get_or_init(|| Regex::new(r"(?:/(?:d|folders)/|[?&]id=)([\w-]+)").unwrap());
    link.captures(text).and_then(|found| found.get(1)).map_or(text.trim(), |id| id.as_str())
}

/// Correos separados por comas, puntos y comas o líneas: `Ana <ana@x.com>, luis@x.com`.
fn emails(text: &str) -> Result<Vec<(String, String)>, Failure> {
    let read = |one: &str| {
        let (name, email) = match one.rsplit_once('<') {
            Some((name, email)) => (name.trim().trim_matches('"'), email.trim_end_matches('>')),
            None => ("", one),
        };
        let valid = email.split_once('@').is_some_and(|(user, host)| !user.is_empty() && host.contains('.'));
        if !valid || one.contains(|c: char| c.is_control()) || email.contains(char::is_whitespace) {
            return Err(Failure::permanent(format!("«{one}» no es un correo")));
        }
        Ok((name.to_string(), email.to_string()))
    };
    // Una coma entre comillas es parte del nombre: "Banco, S.A." <avisos@banco.com>
    let mut quoted = false;
    let between = |c: char| {
        quoted ^= c == '"';
        !quoted && [',', ';', '\n'].contains(&c)
    };
    text.split(between).map(str::trim).filter(|one| !one.is_empty()).map(read).collect()
}

/// Dónde guardar un archivo que se llama `name` sin pisar otro. El nombre lo puso quien lo mandó.
fn free_path(folder: &str, name: &str) -> Result<PathBuf, Failure> {
    let folder = Path::new(folder.trim());
    if !folder.is_dir() {
        return Err(Failure::permanent(format!("No existe la carpeta «{}»", folder.display())));
    }
    let clean: String = name.chars().map(|c| if c.is_control() || r#"<>:"/\|?*"#.contains(c) { '_' } else { c }).collect();
    let clean = match clean.trim().trim_matches('.') {
        "" => "archivo",
        name => name,
    };
    let (stem, extension) = match clean.rsplit_once('.') {
        Some((stem, extension)) => (stem, format!(".{extension}")),
        None => (clean, String::new()),
    };
    let names = std::iter::once(clean.to_string()).chain((1..).map(|n| format!("{stem} ({n}){extension}")));
    Ok(names.map(|name| folder.join(name)).find(|path| !path.exists()).expect("siempre queda un número libre"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_link_or_an_id_is_the_same() {
        for text in [
            "1aB-c_9",
            " 1aB-c_9 ",
            "https://docs.google.com/spreadsheets/d/1aB-c_9/edit#gid=0",
            "https://drive.google.com/drive/u/0/folders/1aB-c_9?usp=sharing",
            "https://drive.google.com/open?id=1aB-c_9",
        ] {
            assert_eq!(id_in(text), "1aB-c_9", "{text}");
        }
        assert_eq!(url("https://x.com/v4", &["a/../b", "'Hoja 1'!A1:append"]), "https://x.com/v4/a%2F..%2Fb/'Hoja%201'!A1:append");
    }

    #[test]
    fn several_emails_in_one_text() {
        let pair = |name: &str, email: &str| (name.to_string(), email.to_string());
        assert_eq!(emails("\"Ana\" <ana@x.com>, luis@x.com;\n").ok().unwrap(), [pair("Ana", "ana@x.com"), pair("", "luis@x.com")]);
        for wrong in ["ana", "ana@", "ana @x.com", "a@x.com\rBcc: b@x.com"] {
            assert!(emails(wrong).is_err(), "{wrong}");
        }
    }

    #[test]
    fn a_downloaded_file_stays_in_its_folder_and_replaces_nothing() {
        let folder = tempfile();
        let at = |name: &str| free_path(folder.to_str().unwrap(), name).ok().unwrap().strip_prefix(&folder).unwrap().to_string_lossy().into_owned();
        assert_eq!(at("../../fuera.txt"), "_.._fuera.txt");
        assert_eq!(at("factura.pdf"), "factura.pdf");
        std::fs::write(folder.join("factura.pdf"), "").unwrap();
        assert_eq!(at("factura.pdf"), "factura (1).pdf");
        assert_eq!(at(".."), "archivo");
        std::fs::remove_dir_all(&folder).unwrap();
        assert!(free_path(folder.to_str().unwrap(), "x").is_err());
    }

    fn tempfile() -> PathBuf {
        let folder = std::env::temp_dir().join(format!("flux-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&folder).unwrap();
        folder
    }
}
