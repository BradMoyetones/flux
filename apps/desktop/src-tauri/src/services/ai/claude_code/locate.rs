//! Dónde está el `claude` de Claude Code. Una app abierta desde el Dock o el menú de inicio
//! recibe el PATH corto del sistema, no el de la terminal: se buscan también las carpetas donde
//! lo dejan sus instaladores.

use std::env;
use std::ffi::OsString;
use std::path::{Path, PathBuf};

#[cfg(windows)]
const NAMES: [&str; 2] = ["claude.exe", "claude.cmd"];
#[cfg(not(windows))]
const NAMES: [&str; 1] = ["claude"];

/// Carpetas de la persona donde lo instalan el instalador oficial, npm, bun o volta.
const HOME_DIRS: [&str; 6] = [".local/bin", ".claude/local", ".npm-global/bin", ".bun/bin", ".volta/bin", "bin"];

#[cfg(not(windows))]
const SYSTEM_DIRS: [&str; 2] = ["/opt/homebrew/bin", "/usr/local/bin"];
#[cfg(windows)]
const SYSTEM_DIRS: [&str; 0] = [];

/// El PATH del proceso con esas carpetas al final. Claude Code también lo recibe: lanza sus
/// propios programas y debe encontrarlos igual que en la terminal.
pub fn search_path() -> OsString {
    let mut dirs: Vec<PathBuf> = env::var_os("PATH").map(|p| env::split_paths(&p).collect()).unwrap_or_default();
    if let Some(home) = home_dir() {
        dirs.extend(HOME_DIRS.iter().map(|d| home.join(d)));
    }
    dirs.extend(SYSTEM_DIRS.iter().map(PathBuf::from));
    env::join_paths(dirs).unwrap_or_default()
}

/// La ruta de `claude`, si está instalado. La app de escritorio de Claude también trae un
/// `claude`, pero no es Claude Code.
pub fn find_claude() -> Option<PathBuf> {
    env::split_paths(&search_path())
        .flat_map(|dir| NAMES.iter().map(move |name| dir.join(name)))
        .find(|path| path.is_file() && !is_claude_desktop(path))
}

fn is_claude_desktop(path: &Path) -> bool {
    path.components().any(|c| {
        let part = c.as_os_str().to_string_lossy().to_lowercase();
        part == "claude.app" || part == "anthropicclaude" || part.starts_with("claude_")
    })
}

fn home_dir() -> Option<PathBuf> {
    env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_desktop_app_is_not_claude_code() {
        assert!(is_claude_desktop(Path::new("/Applications/Claude.app/Contents/Resources/claude")));
        assert!(!is_claude_desktop(Path::new("/Users/ana/.local/bin/claude")));
    }
}
