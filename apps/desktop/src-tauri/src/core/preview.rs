//! Las vistas previas de las páginas que devuelven los nodos. Se sirven desde `flux-preview://`
//! con su propio CSP: la página carga sus estilos e imágenes sin abrir el CSP de la app, y no ejecuta nada.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use tauri::http::{header, Request, Response, StatusCode};
use tauri::{Manager, Runtime, UriSchemeContext};

pub const SCHEME: &str = "flux-preview";

/// Las que pueden estar a la vista a la vez (panel de abajo y de la derecha), con margen.
const KEEP: usize = 8;

/// Sin scripts: solo lo que hace falta para que la página se vea como en el navegador.
const CSP: &str = "default-src 'none'; img-src * data: blob:; style-src * 'unsafe-inline'; font-src * data:; media-src *";

#[derive(Default)]
pub struct Previews {
    next: AtomicU64,
    pages: Mutex<BTreeMap<u64, String>>,
}

impl Previews {
    /// Guarda la página y devuelve su número. Se olvidan las más antiguas.
    pub fn add(&self, html: String) -> u64 {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let mut pages = self.pages.lock().unwrap_or_else(|e| e.into_inner());
        pages.insert(id, html);
        while pages.len() > KEEP {
            pages.pop_first();
        }
        id
    }

    fn get(&self, id: u64) -> Option<String> {
        self.pages.lock().unwrap_or_else(|e| e.into_inner()).get(&id).cloned()
    }
}

/// `flux-preview://localhost/<número>`
pub fn handle<R: Runtime>(ctx: UriSchemeContext<'_, R>, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let id = request.uri().path().trim_start_matches('/').parse().ok();
    let page = id.and_then(|id| ctx.app_handle().state::<Previews>().get(id));
    match page {
        Some(html) => Response::builder()
            .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
            .header(header::CONTENT_SECURITY_POLICY, CSP)
            .body(html.into_bytes()),
        None => Response::builder().status(StatusCode::NOT_FOUND).body(Vec::new()),
    }
    .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_the_newest_pages() {
        let previews = Previews::default();
        let ids: Vec<u64> = (0..KEEP + 2).map(|i| previews.add(format!("<p>{i}</p>"))).collect();
        assert_eq!(previews.get(ids[0]), None);
        assert_eq!(previews.get(ids[1]), None);
        assert_eq!(previews.get(ids[2]).as_deref(), Some("<p>2</p>"));
        assert_eq!(previews.get(*ids.last().unwrap()).as_deref(), Some(&*format!("<p>{}</p>", KEEP + 1)));
    }
}
