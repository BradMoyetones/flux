//! La vuelta del navegador a la app: una dirección de este equipo que solo existe mientras la
//! persona acepta. https://developers.google.com/identity/protocols/oauth2/native-app

use std::collections::HashMap;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

pub struct Loopback {
    listener: TcpListener,
    pub url: String,
}

impl Loopback {
    pub async fn open() -> Result<Self, String> {
        let fail = |e: std::io::Error| format!("No se pudo esperar la respuesta del navegador: {e}");
        let listener = TcpListener::bind("127.0.0.1:0").await.map_err(fail)?;
        let url = format!("http://{}", listener.local_addr().map_err(fail)?);
        Ok(Self { listener, url })
    }

    /// Lo que trae el navegador al volver. Solo vale la respuesta a esta petición (`state`): otra
    /// página del equipo también podría llamar aquí.
    pub async fn answer(self, state: &str) -> HashMap<String, String> {
        loop {
            let Ok((mut socket, _)) = self.listener.accept().await else { continue };
            let Some(query) = read_query(&mut socket).await else { continue };
            if query.get("state").map(String::as_str) != Some(state) {
                reply(&mut socket, "404 Not Found", "").await;
                continue;
            }
            let text = if query.contains_key("error") { "No se conectó la cuenta." } else { "Ya casi está." };
            reply(&mut socket, "200 OK", text).await;
            return query;
        }
    }
}

async fn read_query(socket: &mut TcpStream) -> Option<HashMap<String, String>> {
    let mut head = [0; 8192];
    // Un navegador puede abrir una conexión de más y no mandar nada.
    let wait = std::time::Duration::from_secs(5);
    let read = tokio::time::timeout(wait, socket.read(&mut head)).await.ok()?.ok()?;
    let head = String::from_utf8_lossy(&head[..read]);
    let path = head.strip_prefix("GET ")?.split(' ').next()?;
    let url = reqwest::Url::parse("http://127.0.0.1").ok()?.join(path).ok()?;
    Some(url.query_pairs().into_owned().collect())
}

async fn reply(socket: &mut TcpStream, status: &str, text: &str) {
    let page = format!(
        "<!doctype html><html lang=\"es\"><meta charset=\"utf-8\"><title>Flux</title><style>body{{font:16px system-ui;display:grid;place-content:center;min-height:90vh;text-align:center;color-scheme:light dark}}</style><h1>{text}</h1><p>Vuelve a Flux. Puedes cerrar esta pestaña."
    );
    let head = format!("HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", page.len());
    let _ = socket.write_all((head + &page).as_bytes()).await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn only_the_answer_to_this_request_counts() {
        let loopback = Loopback::open().await.unwrap();
        let url = loopback.url.clone();
        let browser = async {
            let get = |path: &str| reqwest::get(format!("{url}{path}"));
            assert_eq!(get("/favicon.ico").await.unwrap().status(), 404);
            assert_eq!(get("/?code=robado&state=otro").await.unwrap().status(), 404);
            assert!(get("/?code=4%2Fabc&state=mio").await.unwrap().text().await.unwrap().contains("Vuelve a Flux"));
        };
        let (answer, _) = tokio::join!(loopback.answer("mio"), browser);
        assert_eq!(answer["code"], "4/abc");
    }
}
