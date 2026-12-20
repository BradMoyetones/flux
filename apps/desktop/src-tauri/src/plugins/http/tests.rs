//! El nodo contra un servidor local.

use std::sync::Arc;

use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use super::plugin::{spec, HttpPlugin};
use crate::engine::context::ExecutionContext;
use crate::engine::interpolate::resolve_fields;
use crate::engine::registry::{Call, Failure, NodePlugin, Output};

/// Sirve lo que devuelva `answer` (estado, cabeceras y cuerpo) para cada petición completa.
async fn serve(answer: fn(&str) -> (&'static str, &'static str, String)) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        loop {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = Vec::new();
            loop {
                let mut chunk = [0; 4096];
                let read = socket.read(&mut chunk).await.unwrap();
                request.extend_from_slice(&chunk[..read]);
                let text = String::from_utf8_lossy(&request);
                let Some((head, body)) = text.split_once("\r\n\r\n") else { continue };
                let length = head.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length: ")?.parse().ok());
                if read == 0 || body.len() >= length.unwrap_or(0) {
                    break;
                }
            }
            let (status, headers, body) = answer(&String::from_utf8_lossy(&request));
            let reply = format!("HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: {}\r\n{headers}\r\n{body}", body.len());
            socket.write_all(reply.as_bytes()).await.unwrap();
        }
    });
    address
}

fn ctx() -> ExecutionContext {
    ExecutionContext::new(Arc::new(|k| Err(k.into())), Arc::new(|_| None))
}

async fn send(ctx: &ExecutionContext, config: Value) -> Result<Output, Failure> {
    let config = resolve_fields(&spec().fields, &config, ctx)?;
    HttpPlugin.execute(Call { ctx, node_id: "n", config: &config, tools: None, given: None }).await
}

fn rows(pairs: &[(&str, &str)]) -> Value {
    pairs.iter().map(|(k, v)| json!({ "key": k, "value": v, "enabled": true })).collect()
}

fn site(request: &str) -> (&'static str, &'static str, String) {
    // Las cookies de una petición no tienen un orden fijo.
    let logged_in = request.to_lowercase().lines().any(|l| l.starts_with("cookie: ") && l.contains("sid=abc"));
    match request.split(' ').nth(1).unwrap() {
        "/login" if request.ends_with("clave=a+b%26&clave=2") => {
            ("302 Found", "Location: /inicio\r\nSet-Cookie: sid=abc; Path=/; HttpOnly\r\n", String::new())
        }
        "/inicio" if logged_in => ("200 OK", "Set-Cookie: visto=1\r\n", "Hola".into()),
        "/total" if logged_in => ("200 OK", "Content-Type: application/json\r\n", r#"{"total": 42}"#.into()),
        _ => ("401 Unauthorized", "", "Falta la sesión".into()),
    }
}

#[tokio::test]
async fn the_session_of_a_login_that_redirects_reaches_the_next_node() {
    let (url, ctx) = (serve(site).await, ctx());
    let login = json!({
        "method": "POST", "url": format!("{url}/login"), "bodyType": "form",
        "bodyParams": rows(&[("clave", "a b&"), ("clave", "2")]),
    });
    let result = send(&ctx, login.clone()).await.unwrap().value;
    assert_eq!((&result["statusCode"], &result["body"]), (&json!(200), &json!("Hola")));
    assert_eq!(result["cookies"], json!({ "sid": "abc", "visto": "1" }), "también la de la redirección");
    assert_eq!(result["url"], format!("{url}/inicio"));

    let total = send(&ctx, json!({ "url": format!("{url}/total") })).await.unwrap().value;
    assert_eq!(total["body"]["total"], 42);

    // Sin sesión, la cookie se ve pero no se reenvía.
    let mut alone = login;
    alone["persistCookies"] = json!(false);
    let failure = send(&ctx, alone).await.unwrap_err();
    assert_eq!(failure.output.unwrap()["cookies"]["sid"], "abc");
}

#[tokio::test]
async fn an_error_status_fails_unless_the_node_accepts_it() {
    let url = serve(|r| if r.contains("/roto") { ("500 Internal Server Error", "", "ups".into()) } else { site(r) }).await;
    let failure = send(&ctx(), json!({ "url": format!("{url}/total") })).await.unwrap_err();
    assert_eq!(failure.message, "El servidor respondió 401 Unauthorized");
    assert_eq!(failure.output.unwrap()["body"], "Falta la sesión");
    assert!(failure.permanent);
    assert!(!send(&ctx(), json!({ "url": format!("{url}/roto") })).await.unwrap_err().permanent);

    let accepted = send(&ctx(), json!({ "url": format!("{url}/roto"), "failOnStatus": false })).await.unwrap();
    assert!(accepted.provisional, "se repite si quedan intentos");
    assert_eq!(accepted.value["statusCode"], 500);
}

fn echo(request: &str) -> (&'static str, &'static str, String) {
    ("200 OK", "", request.to_string())
}

#[tokio::test]
async fn what_is_written_is_what_is_sent() {
    let file = std::env::temp_dir().join(format!("flux-{}.txt", uuid::Uuid::new_v4()));
    std::fs::write(&file, "contenido").unwrap();
    let url = serve(echo).await;
    let sent = |config: Value| {
        let mut config = config;
        config["url"] = json!(url);
        async move { send(&ctx(), config).await.unwrap().value["body"].as_str().unwrap().to_string() }
    };

    let text = sent(json!({
        "queryParams": rows(&[("b", "2"), ("a", "1"), ("a", "ñ")]), "headers": rows(&[("X-Uno", "1"), ("X-Uno", "2")]),
        "authType": "basic", "username": "ana", "password": "x", "body": "no se envía en un GET",
    }))
    .await;
    assert!(text.starts_with("GET /?b=2&a=1&a=%C3%B1 "), "{text}");
    assert!(text.contains("x-uno: 1\r\nx-uno: 2") && text.contains("authorization: Basic YW5hOng="), "{text}");
    assert!(text.ends_with("\r\n\r\n") && !text.contains("content-type"), "{text}");

    let text = sent(json!({
        "method": "POST", "bodyType": "json", "body": "{}", "headers": rows(&[("content-type", "application/vnd.api+json")]),
        "authType": "apiKey", "apiKeyName": "clave", "apiKeyValue": "s3", "apiKeyIn": "query", "rawCookies": "a=1",
    }))
    .await;
    assert!(text.starts_with("POST /?clave=s3 ") && text.contains("cookie: a=1") && text.ends_with("{}"), "{text}");
    assert_eq!(text.matches("content-type").count(), 1, "{text}");

    let text = sent(json!({ "method": "POST", "bodyType": "multipart", "parts": [
        { "key": "nota", "value": "hola" }, { "key": "doc", "value": file, "file": true },
    ] }))
    .await;
    assert!(text.contains("content-type: multipart/form-data; boundary="), "{text}");
    assert!(text.contains("name=\"doc\"; filename=\"flux-") && text.contains("\r\n\r\ncontenido\r\n"), "{text}");
    std::fs::remove_file(file).unwrap();
}

#[tokio::test]
async fn connection_problems_say_what_happened() {
    let closed = TcpListener::bind("127.0.0.1:0").await.unwrap().local_addr().unwrap();
    let message = |config: Value| async move { send(&ctx(), config).await.unwrap_err().message };
    assert!(message(json!({ "url": format!("http://{closed}") })).await.starts_with("No se pudo conectar con 127.0.0.1: "));
    assert!(message(json!({ "url": "a.test" })).await.contains("http://"));

    let loops = serve(|_| ("302 Found", "Location: /\r\n", String::new())).await;
    assert!(message(json!({ "url": loops })).await.contains("redirecciones"));
    let html = serve(|_| ("200 OK", "", "<html>".into())).await;
    assert!(message(json!({ "url": html, "responseType": "json" })).await.contains("no es JSON"));
}

#[test]
fn reading_does_not_act_unless_the_site_comes_from_another_node() {
    let acts = |method: &str, url: &str| HttpPlugin.acts(&json!({ "method": method, "url": url }));
    assert!(acts("POST", "https://a.co") && acts("DELETE", "https://a.co"));
    assert!(!acts("GET", "https://a.co/{{agent_1.id}}?q={{agent_1.q}}") && !acts("GET", "{{vars.API}}/x"));
    assert!(acts("GET", "{{agent_1.url}}") && acts("GET", "https://{{ agent_1.site }}.co/x") && acts("GET", "{{vars.A}}{{agent_1.b}}"));
    assert!(!HttpPlugin.acts(&json!({})));
}
