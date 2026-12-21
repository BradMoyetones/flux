//! Los programas que ejecutan el código: uv para Python y Deno para JavaScript y TypeScript.
//! Se usa el que ya esté instalado; si no hay, Flux descarga el suyo una vez y comprueba su suma.
//! https://docs.astral.sh/uv/getting-started/installation/ · https://docs.deno.com/runtime/getting_started/installation/

use std::io::Read;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Runtime {
    Uv,
    Deno,
}

/// Solo uno descarga a la vez.
static DOWNLOADING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

impl Runtime {
    fn name(self) -> &'static str {
        match self {
            Self::Uv => "uv",
            Self::Deno => "deno",
        }
    }

    fn binary(self) -> String {
        format!("{}{}", self.name(), std::env::consts::EXE_SUFFIX)
    }

    /// Lo que se descarga para este equipo y su suma, como lo publica cada uno en GitHub.
    fn asset(self) -> Option<(String, String)> {
        let os = match std::env::consts::OS {
            "windows" => "pc-windows-msvc",
            "macos" => "apple-darwin",
            "linux" => "unknown-linux-gnu",
            _ => return None,
        };
        let triple = format!("{}-{os}", std::env::consts::ARCH);
        let (repo, file, sum) = match self {
            Self::Uv if os == "pc-windows-msvc" => ("astral-sh/uv", format!("uv-{triple}.zip"), "sha256"),
            Self::Uv => ("astral-sh/uv", format!("uv-{triple}.tar.gz"), "sha256"),
            Self::Deno => ("denoland/deno", format!("deno-{triple}.zip"), "sha256sum"),
        };
        // shortcut: siempre la última versión; fijar una si alguna cambia la forma de ejecutar.
        let url = format!("https://github.com/{repo}/releases/latest/download/{file}");
        Some((url.clone(), format!("{url}.{sum}")))
    }

    /// Dónde está, descargándolo si hace falta.
    pub async fn find(self, app: &AppHandle) -> Result<PathBuf, String> {
        let own = own_dir(app)?.join(self.name()).join(self.binary());
        if let Some(found) = in_path(&self.binary()).or_else(|| own.is_file().then(|| own.clone())) {
            return Ok(found);
        }
        let _one = DOWNLOADING.lock().await;
        if !own.is_file() {
            self.download(&own).await?;
        }
        Ok(own)
    }

    async fn download(self, to: &Path) -> Result<(), String> {
        let (url, sum_url) = self.asset().ok_or_else(|| format!("{} no tiene versión para este equipo", self.name()))?;
        tracing::info!("Descargando {} para ejecutar código (solo la primera vez)…", self.name());
        let failed = |e: reqwest::Error| format!("No se pudo descargar {}: {e}. Revisa la conexión, o instálalo tú", self.name());
        let get = |url: String| async move { reqwest::get(url).await?.error_for_status()?.bytes().await };
        let (archive, sum) = tokio::try_join!(get(url.clone()), get(sum_url)).map_err(failed)?;
        let expected = checksum(&String::from_utf8_lossy(&sum)).ok_or("La suma publicada no se entiende")?;
        if hex(&Sha256::digest(&archive)) != expected {
            return Err(format!("La descarga de {} no coincide con su suma: no se usa", self.name()));
        }
        let binary = extract(&archive, &url, &self.binary())?;
        std::fs::create_dir_all(to.parent().expect("tiene carpeta")).map_err(|e| e.to_string())?;
        // Se escribe al lado y se renombra: un corte a medias no deja un programa roto.
        let partial = to.with_extension("partial");
        std::fs::write(&partial, binary).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&partial, std::fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
        }
        std::fs::rename(&partial, to).map_err(|e| e.to_string())
    }
}

fn own_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("runtimes"))
}

fn in_path(binary: &str) -> Option<PathBuf> {
    std::env::split_paths(&crate::services::ai::claude_code::search_path()).map(|dir| dir.join(binary)).find(|path| path.is_file())
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// La primera suma SHA-256 del archivo, con o sin el nombre al lado.
fn checksum(text: &str) -> Option<String> {
    text.split(|c: char| !c.is_ascii_hexdigit()).find(|word| word.len() == 64).map(str::to_ascii_lowercase)
}

/// El programa de dentro del archivo, esté en la raíz o en una carpeta.
fn extract(archive: &[u8], url: &str, binary: &str) -> Result<Vec<u8>, String> {
    let named = |path: &Path| path.file_name().is_some_and(|name| name == binary);
    let mut found = Vec::new();
    if url.ends_with(".zip") {
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(archive)).map_err(|e| e.to_string())?;
        for i in 0..zip.len() {
            let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
            if entry.enclosed_name().is_some_and(|path| named(&path)) {
                entry.read_to_end(&mut found).map_err(|e| e.to_string())?;
                return Ok(found);
            }
        }
    } else {
        let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(archive));
        for entry in tar.entries().map_err(|e| e.to_string())? {
            let mut entry = entry.map_err(|e| e.to_string())?;
            if entry.path().is_ok_and(|path| named(&path)) {
                entry.read_to_end(&mut found).map_err(|e| e.to_string())?;
                return Ok(found);
            }
        }
    }
    Err(format!("La descarga no trae {binary}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_published_sum_is_read_with_or_without_the_file_name() {
        let sum = "A".repeat(64);
        assert_eq!(checksum(&format!("{sum}  uv-x86_64-pc-windows-msvc.zip\n")), Some(sum.to_lowercase()));
        assert_eq!(checksum(&format!("{sum} *deno.zip")), Some(sum.to_lowercase()));
        assert_eq!(checksum("no hay suma"), None);
    }

    #[test]
    fn the_program_is_found_inside_a_folder_of_the_zip() {
        let mut bytes = Vec::new();
        {
            let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut bytes));
            let options = zip::write::SimpleFileOptions::default();
            zip.start_file("uv-x86_64/uvx.exe", options).unwrap();
            std::io::Write::write_all(&mut zip, b"otro").unwrap();
            zip.start_file("uv-x86_64/uv.exe", options).unwrap();
            std::io::Write::write_all(&mut zip, b"este").unwrap();
            zip.finish().unwrap();
        }
        assert_eq!(extract(&bytes, "x.zip", "uv.exe").unwrap(), b"este");
        assert!(extract(&bytes, "x.zip", "deno.exe").is_err());
    }
}
