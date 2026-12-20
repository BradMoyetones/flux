//! Vigila una carpeta y dice qué archivos aparecen, cambian o se borran.
//!
//! La revisa cada pocos segundos en vez de pedir avisos al sistema operativo: de una unidad de red
//! pueden no llegar, y de una carpeta grande se pierden.

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

use chrono::{DateTime, Local, SecondsFormat};
use ignore::overrides::{Override, OverrideBuilder};
use ignore::WalkBuilder;
use serde::Deserialize;
use serde_json::{json, Value};

/// Cada cuánto se mira. Un archivo cuenta cuando sigue igual la vez siguiente: ya se terminó de escribir.
const EVERY: Duration = Duration::from_secs(3);
/// Una carpeta enorme se mira más despacio: se descansa tantas veces lo que se tardó.
const REST: u32 = 20;

/// Con lo que los navegadores y los editores llaman a un archivo a medias.
const UNFINISHED: [&str; 5] = ["tmp", "part", "partial", "crdownload", "download"];

#[derive(Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
enum Change {
    Created,
    Modified,
    Deleted,
}

impl Change {
    fn as_str(self) -> &'static str {
        match self {
            Self::Created => "created",
            Self::Modified => "modified",
            Self::Deleted => "deleted",
        }
    }
}

/// La configuración de un nodo «Carpeta».
#[derive(Deserialize)]
struct Config {
    folder: String,
    event: Change,
    filter: String,
    subfolders: bool,
}

/// Qué se vigila.
pub struct Watch {
    folder: PathBuf,
    change: Change,
    subfolders: bool,
    only: Override,
}

#[derive(Clone, Copy, PartialEq)]
struct Stamp {
    size: u64,
    modified: SystemTime,
}

type Files = HashMap<PathBuf, Stamp>;

impl Watch {
    /// `config` es la de un nodo «Carpeta», ya resuelta.
    pub fn new(config: &Value) -> Result<Self, String> {
        let Config { folder, event, filter, subfolders } =
            Config::deserialize(config).map_err(|e| format!("La carpeta no está bien configurada: {e}"))?;
        let folder = PathBuf::from(folder.trim());
        if !folder.is_absolute() {
            return Err("Escribe la ruta completa de la carpeta".into());
        }
        let mut only = OverrideBuilder::new(&folder);
        only.case_insensitive(true).map_err(|e| e.to_string())?;
        for pattern in filter.split(',').map(str::trim).filter(|p| !p.is_empty()) {
            only.add(pattern).map_err(|_| format!("«{pattern}» no es un filtro válido. Prueba con algo como *.pdf"))?;
        }
        let only = only.build().map_err(|e| e.to_string())?;
        Ok(Self { folder, change: event, subfolders, only })
    }

    /// Se comprueba al activarlo. Después la carpeta puede faltar un rato, como un disco externo.
    pub fn check(&self) -> Result<(), String> {
        std::fs::read_dir(&self.folder).map(drop).map_err(|e| format!("No se puede leer «{}»: {e}", self.folder.display()))
    }

    /// Lo que hay ahora, o nada si la carpeta no se puede leer.
    fn files(&self) -> Option<Files> {
        self.check().ok()?;
        let walk = WalkBuilder::new(&self.folder)
            .standard_filters(false)
            .hidden(true)
            .max_depth(if self.subfolders { None } else { Some(1) })
            .overrides(self.only.clone())
            .build();
        let files = walk.filter_map(Result::ok).filter(|e| e.file_type().is_some_and(|t| t.is_file()) && !is_unfinished(e.path()));
        let stamped = files.filter_map(|entry| {
            let data = entry.metadata().ok()?;
            Some((entry.into_path(), Stamp { size: data.len(), modified: data.modified().ok()? }))
        });
        Some(stamped.collect())
    }

    /// El último archivo que se tocó, para probar el flujo sin esperar a que pase algo.
    pub fn latest(&self) -> Result<Value, String> {
        self.check()?;
        let newest = self.files().into_iter().flatten().max_by_key(|(_, stamp)| stamp.modified);
        let (path, stamp) = newest.ok_or("En la carpeta no hay ningún archivo con el que probar")?;
        Ok(describe(self.change, &path, stamp))
    }
}

/// Lo que recibe el flujo.
fn describe(change: Change, path: &Path, stamp: Stamp) -> Value {
    json!({
        "event": change.as_str(),
        "path": path.to_string_lossy(),
        "name": path.file_name().unwrap_or_default().to_string_lossy(),
        "folder": path.parent().unwrap_or(path).to_string_lossy(),
        "size": stamp.size,
        "modifiedAt": DateTime::<Local>::from(stamp.modified).to_rfc3339_opts(SecondsFormat::Secs, false),
    })
}

fn is_unfinished(path: &Path) -> bool {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let extension = path.extension().unwrap_or_default().to_string_lossy().to_lowercase();
    // Word y Excel dejan uno así mientras el documento está abierto.
    name.starts_with("~$") || UNFINISHED.contains(&extension.as_str())
}

/// ¿Lo tiene abierto para escribir otro programa? Al copiar, Windows reserva el tamaño final desde
/// el principio: que no cambie no significa que esté entero.
#[cfg(windows)]
fn is_being_written(path: &Path) -> bool {
    use std::os::windows::fs::OpenOptionsExt;
    const FILE_SHARE_READ: u32 = 1;
    const ERROR_SHARING_VIOLATION: i32 = 32;
    let opened = std::fs::OpenOptions::new().read(true).share_mode(FILE_SHARE_READ).open(path);
    opened.is_err_and(|e| e.raw_os_error() == Some(ERROR_SHARING_VIOLATION))
}

#[cfg(not(windows))]
fn is_being_written(_: &Path) -> bool {
    false
}

/// Una carpeta y lo que se sabe de ella.
struct Watcher {
    watch: Watch,
    /// De lo que ya se avisó, o que ya estaba al empezar.
    known: Option<Files>,
    /// Lo que había la última vez que se miró.
    last: Files,
}

impl Watcher {
    fn new(watch: Watch) -> Self {
        Self { watch, known: None, last: Files::new() }
    }

    /// Mira la carpeta una vez y devuelve lo que ha pasado, por orden de fecha.
    fn look(&mut self) -> Vec<Value> {
        // Si no se puede leer no es que se haya borrado todo.
        let Some(now) = self.watch.files() else { return Vec::new() };
        let last = std::mem::replace(&mut self.last, now.clone());
        let Some(known) = &mut self.known else {
            self.known = Some(now);
            return Vec::new();
        };

        let mut happened = Vec::new();
        for (path, stamp) in &now {
            if last.get(path) != Some(stamp) || known.get(path) == Some(stamp) || is_being_written(path) {
                continue;
            }
            let change = if known.insert(path.clone(), *stamp).is_some() { Change::Modified } else { Change::Created };
            happened.push((change, path.clone(), *stamp));
        }
        // Dos veces sin verlo: muchos programas guardan borrando el archivo y volviéndolo a crear.
        known.retain(|path, stamp| {
            let there = now.contains_key(path) || last.contains_key(path);
            if !there {
                happened.push((Change::Deleted, path.clone(), *stamp));
            }
            there
        });

        happened.retain(|(change, ..)| *change == self.watch.change);
        happened.sort_by(|(_, a, x), (_, b, y)| (x.modified, a).cmp(&(y.modified, b)));
        happened.into_iter().map(|(change, path, stamp)| describe(change, &path, stamp)).collect()
    }
}

/// Vigila la carpeta hasta que se cancela. `tell` recibe cada archivo y dice si lo pudo atender;
/// si no, se le vuelve a ofrecer la próxima vez, antes que los siguientes.
pub async fn run(watch: Watch, tell: impl Fn(&Value) -> bool) {
    let mut watcher = Watcher::new(watch);
    let mut waiting = VecDeque::new();
    loop {
        let started = Instant::now();
        let looked = tauri::async_runtime::spawn_blocking(move || {
            let happened = watcher.look();
            (watcher, happened)
        });
        let Ok((back, happened)) = looked.await else {
            tracing::error!("Se dejó de vigilar una carpeta por un error interno");
            return;
        };
        watcher = back;
        let took = started.elapsed();

        waiting.extend(happened);
        while waiting.front().is_some_and(&tell) {
            waiting.pop_front();
        }
        tokio::time::sleep(EVERY.max(took * REST)).await;
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    /// Una carpeta vacía que se borra al terminar.
    struct Folder(PathBuf);

    impl Folder {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("flux-folder-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(path.join("sub")).unwrap();
            Self(path)
        }

        fn write(&self, name: &str, text: &str) {
            fs::write(self.0.join(name), text).unwrap();
        }

        fn watch(&self, event: &str, filter: &str, subfolders: bool) -> Watcher {
            let config = json!({ "folder": self.0, "event": event, "filter": filter, "subfolders": subfolders });
            let mut watcher = Watcher::new(Watch::new(&config).unwrap());
            assert!(look(&mut watcher).is_empty(), "lo que ya estaba no cuenta");
            watcher
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn look(watcher: &mut Watcher) -> Vec<String> {
        watcher.look().iter().map(|f| f["name"].as_str().unwrap().to_string()).collect()
    }

    fn look_thrice(watcher: &mut Watcher) -> Vec<String> {
        let mut names: Vec<_> = (0..3).flat_map(|_| look(watcher)).collect();
        names.sort();
        names
    }

    #[test]
    fn a_new_file_counts_once_and_only_when_it_stops_changing() {
        let folder = Folder::new();
        folder.write("antes.pdf", "x");
        let mut watcher = folder.watch("created", "", false);

        folder.write("a.pdf", "1");
        assert!(look(&mut watcher).is_empty(), "puede estar a medias");
        folder.write("a.pdf", "12");
        assert!(look(&mut watcher).is_empty(), "todavía cambia");
        let happened = watcher.look();
        assert_eq!((happened.len(), &happened[0]["name"], &happened[0]["size"]), (1, &json!("a.pdf"), &json!(2)));
        assert_eq!(happened[0]["path"], json!(folder.0.join("a.pdf")));

        folder.write("a.pdf", "123");
        assert!(look_thrice(&mut watcher).is_empty(), "cambiar no es aparecer");
    }

    #[test]
    fn changed_and_deleted_files_are_told_apart() {
        let folder = Folder::new();
        folder.write("a.txt", "1");
        let mut changed = folder.watch("modified", "", false);
        let mut deleted = folder.watch("deleted", "", false);

        folder.write("a.txt", "12");
        folder.write("b.txt", "1");
        assert_eq!(look_thrice(&mut changed), ["a.txt"]);
        assert!(look_thrice(&mut deleted).is_empty());

        // Guardar borrando y volviendo a crear es un cambio.
        fs::remove_file(folder.0.join("a.txt")).unwrap();
        assert!(look(&mut changed).is_empty() && look(&mut deleted).is_empty());
        folder.write("a.txt", "123");
        assert_eq!(look_thrice(&mut changed), ["a.txt"]);
        assert!(look_thrice(&mut deleted).is_empty());

        fs::remove_file(folder.0.join("a.txt")).unwrap();
        assert_eq!(look_thrice(&mut deleted), ["a.txt"]);
        // Que falte la carpeta no es que se borrara lo que tenía.
        fs::remove_dir_all(&folder.0).unwrap();
        assert!(look_thrice(&mut deleted).is_empty());
    }

    #[test]
    fn only_the_files_asked_for_count() {
        let folder = Folder::new();
        let mut pdfs = folder.watch("created", "*.pdf, factura-*", false);
        let mut all = folder.watch("created", "", true);
        for name in ["uno.PDF", "factura-1.xml", "nota.txt", "sub/dentro.pdf", "~$uno.docx", "baja.pdf.crdownload", ".oculto"] {
            folder.write(name, "x");
        }
        assert_eq!(look_thrice(&mut pdfs), ["factura-1.xml", "uno.PDF"]);
        assert_eq!(look_thrice(&mut all), ["dentro.pdf", "factura-1.xml", "nota.txt", "uno.PDF"]);
    }

    #[cfg(windows)]
    #[test]
    fn a_file_that_another_program_is_writing_waits() {
        let folder = Folder::new();
        let mut watcher = folder.watch("created", "", false);
        let writing = fs::File::create(folder.0.join("a.pdf")).unwrap();
        assert!(look_thrice(&mut watcher).is_empty());
        drop(writing);
        assert_eq!(look(&mut watcher), ["a.pdf"]);
    }

    #[test]
    fn a_wrong_configuration_is_explained() {
        let watch = |folder: &str, filter: &str| {
            Watch::new(&json!({ "folder": folder, "event": "created", "filter": filter, "subfolders": false }))
        };
        assert!(watch("facturas", "").err().unwrap().contains("ruta completa"));
        let here = std::env::temp_dir();
        assert!(watch(here.to_str().unwrap(), "a{b").err().unwrap().contains("a{b"));
        assert!(watch(here.join("no-existe-flux").to_str().unwrap(), "").unwrap().check().is_err());
    }
}
