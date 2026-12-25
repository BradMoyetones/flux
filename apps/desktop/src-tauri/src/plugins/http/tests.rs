//! El nodo contra un servidor local.

use std::sync::Arc;

use base64::prelude::{Engine, BASE64_STANDARD};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use super::plugin::{spec, HttpPlugin};
use super::send::Tokens;
use crate::engine::context::ExecutionContext;
use crate::engine::interpolate::resolve_fields;
use crate::engine::registry::{Call, Failure, NodePlugin, Output};

/// Sirve lo que devuelva `answer` (estado, cabeceras y cuerpo) para cada petición completa.
async fn serve(answer: fn(&str) -> (&'static str, &'static str, String)) -> String {
    serve_bytes(move |request| {
        let (status, headers, body) = answer(request);
        (status, headers.to_string(), body.into_bytes())
    })
    .await
}

async fn serve_bytes(answer: impl Fn(&str) -> (&'static str, String, Vec<u8>) + Send + Sync + 'static) -> String {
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
            let head = format!("HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: {}\r\n{headers}\r\n", body.len());
            socket.write_all(&[head.into_bytes(), body].concat()).await.unwrap();
        }
    });
    address
}

fn ctx() -> ExecutionContext {
    ExecutionContext::new(Arc::new(|k| Err(k.into())), Arc::new(|_| None))
}

/// Da «viejo» hasta que lo rechazan, y entonces «nuevo». El acceso «fijo» no se puede renovar.
struct Fake;

#[async_trait::async_trait]
impl Tokens for Fake {
    async fn token(&self, access: &str, refused: Option<&str>) -> Result<String, Failure> {
        Ok(if refused.is_some() && access != "fijo" { "nuevo" } else { "viejo" }.into())
    }
}

fn plugin() -> HttpPlugin {
    HttpPlugin(Arc::new(Fake))
}

async fn send(ctx: &ExecutionContext, config: Value) -> Result<Output, Failure> {
    let config = resolve_fields(&spec().fields, &config, ctx)?;
    plugin().execute(Call { ctx, node_id: "n", config: &config, tools: None, given: None }).await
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
    let url = serve(|r| match r {
        r if r.contains("/roto") => ("500 Internal Server Error", "", "ups".into()),
        r if r.contains("/caducada") => ("419 unknown", "", String::new()),
        r if r.contains("/rara") => ("499 unknown", "", String::new()),
        r => site(r),
    })
    .await;
    let caducada = send(&ctx(), json!({ "url": format!("{url}/caducada") })).await.unwrap_err();
    assert!(caducada.message.contains("419 Page Expired: falta el token CSRF"), "{}", caducada.message);
    let rara = send(&ctx(), json!({ "url": format!("{url}/rara") })).await.unwrap_err();
    assert_eq!(rara.message, "El servidor respondió 499");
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
    assert!(text.contains("X-Uno: 1\r\nX-Uno: 2") && text.contains("Authorization: Basic YW5hOng="), "{text}");
    assert!(text.ends_with("\r\n\r\n") && !text.contains("Content-Type"), "{text}");

    let text = sent(json!({
        "method": "POST", "bodyType": "json", "body": "{}", "headers": rows(&[("content-type", "application/vnd.api+json")]),
        "authType": "apiKey", "apiKeyName": "clave", "apiKeyValue": "s3", "apiKeyIn": "query", "cookies": rows(&[("a", "1")]),
    }))
    .await;
    assert!(text.starts_with("POST /?clave=s3 ") && text.contains("Cookie: a=1") && text.ends_with("{}"), "{text}");
    assert_eq!(text.matches("Content-Type").count(), 1, "{text}");

    let text = sent(json!({ "method": "POST", "bodyType": "multipart", "parts": [
        { "key": "nota", "value": "hola" }, { "key": "doc", "value": file, "file": true },
    ] }))
    .await;
    assert!(text.contains("Content-Type: multipart/form-data; boundary="), "{text}");
    assert!(text.contains("name=\"doc\"; filename=\"flux-") && text.contains("\r\n\r\ncontenido\r\n"), "{text}");

    let text = sent(json!({ "method": "PUT", "bodyType": "binary", "bodyFile": file })).await;
    assert!(text.contains("Content-Type: text/plain\r\n") && text.ends_with("\r\n\r\ncontenido"), "{text}");
    std::fs::remove_file(file).unwrap();

    let text = sent(json!({ "queryParams": rows(&[("q", "a%20b")]), "encodeParams": false, "headers": rows(&[("user-agent", "yo")]) })).await;
    assert!(text.starts_with("GET /?q=a%20b ") && text.contains("User-Agent: yo\r\n") && !text.contains("Flux/"), "{text}");
}

#[tokio::test]
async fn a_redirect_is_followed_like_a_browser_does() {
    let other = serve(echo).await;
    let url = serve_bytes(move |request| {
        let to = |status, place: &str| (status, format!("Location: {place}\r\n"), Vec::new());
        match request.split(' ').nth(1).unwrap() {
            "/visto" => to("302 Found", "/eco"),
            "/repite" => to("307 Temporary Redirect", "/eco"),
            "/fuera" => to("307 Temporary Redirect", &other),
            _ => ("200 OK", String::new(), request.as_bytes().to_vec()),
        }
    })
    .await;
    let sent = |path: &str, extra: Value| {
        let mut config = json!({
            "method": "POST", "url": format!("{url}{path}"), "bodyType": "json", "body": "{}",
            "authType": "bearer", "token": "s3creta", "cookies": rows(&[("a", "1")]),
        });
        config.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        async move { send(&ctx(), config).await.unwrap().value }
    };

    let result = sent("/visto", json!({})).await;
    let text = result["body"].as_str().unwrap();
    assert!(text.starts_with("GET /eco ") && !text.contains("Content-Type") && text.contains("Bearer s3creta"), "{text}");
    assert!(text.contains(&format!("Referer: {url}/visto\r\n")) && text.contains("Cookie: a=1"), "{text}");
    let step = &result["redirects"][0];
    assert_eq!((&step["statusCode"], &step["method"], &step["headers"]["location"]), (&json!(302), &json!("POST"), &json!("/eco")));
    assert_eq!((&result["request"]["method"], &result["request"]["headers"]["authorization"]), (&json!("GET"), &json!("••••")));

    for (path, extra) in [("/repite", json!({})), ("/visto", json!({ "keepMethod": true }))] {
        let text = sent(path, extra).await["body"].to_string();
        assert!(text.contains("POST /eco ") && text.contains("Content-Type: application/json") && text.ends_with("{}\""), "{text}");
    }

    // A otro servidor no llegan ni la clave ni las cookies, salvo que se pida.
    let text = sent("/fuera", json!({})).await["body"].to_string();
    assert!(text.contains("POST / ") && !text.contains("s3creta") && !text.contains("Cookie"), "{text}");
    // Ni la dirección entera, que puede llevar una.
    assert!(text.contains(&format!("Referer: {url}/\\r\\n")), "{text}");
    assert!(sent("/fuera", json!({ "keepAuth": true })).await["body"].to_string().contains("Bearer s3creta"));

    let stopped = send(&ctx(), json!({ "url": format!("{url}/visto"), "followRedirects": false })).await.unwrap().value;
    assert_eq!((&stopped["statusCode"], &stopped["redirects"]), (&json!(302), &json!([])));
}

#[tokio::test]
async fn digest_answers_the_challenge_with_the_password() {
    // El ejemplo de la RFC 2617: sin `qop`, la respuesta no lleva nada al azar.
    let url = serve_bytes(|request| {
        let right = "response=\"670fd8c2df070c60b045671b8b24ff02\"";
        match request.contains("Authorization: Digest username=\"Mufasa\"") && request.contains(right) {
            true => ("200 OK", String::new(), b"dentro".to_vec()),
            false => {
                let nonce = "dcd98b7102dd2f0e8b11d0f600bfb0c093";
                ("401 Unauthorized", format!("WWW-Authenticate: Digest realm=\"testrealm@host.com\", nonce=\"{nonce}\"\r\n"), Vec::new())
            }
        }
    })
    .await;
    let enter = |password: &str| {
        let config = json!({ "url": format!("{url}/dir/index.html"), "authType": "digest", "username": "Mufasa", "password": password });
        async move { send(&ctx(), config).await }
    };
    assert_eq!(enter("Circle Of Life").await.unwrap().value["body"], "dentro");
    assert!(enter("otra").await.unwrap_err().message.contains("401"));
}

#[tokio::test]
async fn the_answer_is_read_as_what_it_is() {
    let url = serve_bytes(|request| {
        let zipped = |text: &[u8]| {
            let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
            std::io::Write::write_all(&mut encoder, text).unwrap();
            encoder.finish().unwrap()
        };
        assert!(request.contains("Accept-Encoding: gzip, deflate, br\r\n"), "{request}");
        match request.split(' ').nth(1).unwrap() {
            "/gzip" => ("200 OK", "Content-Encoding: gzip\r\nContent-Type: application/json\r\n".into(), zipped(b"{\"a\": 1}")),
            "/foto" => ("200 OK", "Content-Type: image/png\r\n".into(), vec![0x89, b'P', 0xff]),
            _ => ("200 OK", "Content-Type: text/html; charset=iso-8859-1\r\n".into(), vec![b'a', 0xf1, b'o']),
        }
    })
    .await;
    let read = |path: &str| {
        let config = json!({ "url": format!("{url}{path}") });
        async move { send(&ctx(), config).await.unwrap().value }
    };
    let zipped = read("/gzip").await;
    assert_eq!((&zipped["body"], &zipped["sizeBytes"], &zipped["httpVersion"]), (&json!({ "a": 1 }), &json!(8), &json!("HTTP/1.1")));
    assert!(zipped["timings"]["connectMs"].is_u64());
    let photo = read("/foto").await;
    assert_eq!((&photo["body"], &photo["bodyEncoding"]), (&json!("iVD/"), &json!("base64")));
    let page = read("/").await;
    assert_eq!((&page["body"], &page["bodyEncoding"]), (&json!("año"), &json!("text")));
}

#[tokio::test]
async fn a_proxy_gets_the_request_with_its_own_password() {
    let proxy = serve(echo).await;
    let config = json!({ "url": "http://no-existe.test/x", "proxy": "manual", "proxyUrl": proxy, "proxyUsername": "ana", "proxyPassword": "x" });
    let text = send(&ctx(), config).await.unwrap().value["body"].to_string();
    assert!(text.contains("GET http://no-existe.test/x ") && text.contains("Proxy-Authorization: Basic YW5hOng="), "{text}");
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
    let acts = |method: &str, url: &str| plugin().acts(&json!({ "method": method, "url": url }));
    assert!(acts("POST", "https://a.co") && acts("DELETE", "https://a.co"));
    assert!(!acts("GET", "https://a.co/{{agent_1.id}}?q={{agent_1.q}}") && !acts("GET", "{{vars.API}}/x"));
    assert!(acts("GET", "{{agent_1.url}}") && acts("GET", "https://{{ agent_1.site }}.co/x") && acts("GET", "{{vars.A}}{{agent_1.b}}"));
    assert!(!plugin().acts(&json!({})));
}

/// Lo que un servidor local no puede enseñar. Necesita internet: `cargo test -- --ignored public_sites`.
#[tokio::test]
#[ignore]
async fn public_sites() {
    let get = |url: &str, extra: Value| {
        let mut config = json!({ "url": url, "timeoutMs": 15_000 });
        config.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        async move { send(&ctx(), config).await.map(|o| o.value) }
    };
    let trace = "https://www.cloudflare.com/cdn-cgi/trace";
    for (version, name, wire) in [("auto", "HTTP/2", "http=http/2"), ("http1", "HTTP/1.1", "http=http/1.1"), ("http2", "HTTP/2", "http=http/2")] {
        let result = get(trace, json!({ "httpVersion": version })).await.unwrap();
        let body = result["body"].as_str().unwrap();
        assert!(result["httpVersion"] == name && body.contains(wire) && body.contains("tls=TLSv1.3"), "{result}");
        println!("{version}: {}", result["timings"]);
    }
    assert_eq!(get("https://httpbin.org/brotli", json!({})).await.unwrap()["body"]["brotli"], true);
    // rustls no admite su cifrado: responde el TLS del sistema.
    assert_eq!(get("https://cbc.badssl.com/", json!({})).await.unwrap()["statusCode"], 200);
    let expired = get("https://expired.badssl.com/", json!({})).await.unwrap_err();
    assert!(expired.message.contains("no es de confianza"), "{}", expired.message);
    assert_eq!(get("https://expired.badssl.com/", json!({ "ignoreSslErrors": true })).await.unwrap()["statusCode"], 200);

    let countries = |extra: Value| {
        let mut query = json!({
            "method": "POST", "bodyType": "graphql", "graphqlVariables": r#"{"code": "CO"}"#,
            "graphqlQuery": "query Pais($code: ID!) { country(code: $code) { name capital } }",
        });
        query.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        get("https://countries.trevorblades.com/graphql", query)
    };
    for method in ["POST", "GET"] {
        assert_eq!(countries(json!({ "method": method })).await.unwrap()["body"]["data"]["country"]["name"], "Colombia", "{method}");
    }
    let wrong = countries(json!({ "graphqlQuery": "{ nada }", "graphqlVariables": "" })).await.unwrap_err();
    assert!(wrong.message.contains("de GraphQL") && wrong.message.contains("nada"), "{}", wrong.message);
}

#[tokio::test]
async fn a_body_goes_with_get_only_if_asked() {
    let url = serve(echo).await;
    let sent = async |config: Value| {
        let mut config = config;
        config["url"] = json!(url);
        send(&ctx(), config).await.map(|o| o.value["body"].as_str().unwrap().to_string())
    };
    // Lo que quedó escrito de cuando era un POST ni se envía ni se comprueba.
    let left = json!({ "bodyType": "json", "body": r#"{"a": {{no.existe}}}"#, "contentType": "x/y" });
    let quiet = sent(left.clone()).await.unwrap();
    assert!(quiet.ends_with("\r\n\r\n") && !quiet.to_lowercase().contains("content-type"), "{quiet}");
    assert!(sent(json!({ "bodyType": "binary" })).await.is_ok(), "falta el archivo, pero no hace falta");

    let mut asked = left;
    asked["sendBody"] = json!(true);
    assert!(sent(asked.clone()).await.is_err());
    asked["body"] = json!(r#"{"a": 1}"#);
    let sent_body = sent(asked).await.unwrap();
    assert!(sent_body.starts_with("GET ") && sent_body.ends_with(r#"{"a": 1}"#), "{sent_body}");

    let own = sent(json!({ "method": "PROPFIND", "bodyType": "text", "body": "hola" })).await.unwrap();
    assert!(own.starts_with("PROPFIND ") && own.ends_with("hola"), "{own}");
}

#[tokio::test]
async fn automatic_headers_can_be_left_out() {
    let url = serve(echo).await;
    let quiet = send(&ctx(), json!({ "url": url, "sendUserAgent": false, "sendAcceptEncoding": false })).await.unwrap();
    let text = quiet.value["body"].as_str().unwrap().to_lowercase();
    assert!(!text.contains("user-agent") && !text.contains("accept-encoding"), "{text}");
}

#[tokio::test]
async fn cookies_come_with_the_site_that_sent_them() {
    let url = serve(|_| ("200 OK", "Set-Cookie: a=1; Domain=.b.test; Path=/\r\nSet-Cookie: c=2\r\n", String::new())).await;
    let value = send(&ctx(), json!({ "url": url, "headers": rows(&[("Cookie", "x=1")]), "cookies": rows(&[("y", "2")]) })).await.unwrap().value;
    assert_eq!(value["cookies"], json!({ "a": "1", "c": "2" }));
    assert_eq!(
        value["cookieList"],
        json!([{ "name": "a", "value": "1", "domain": "b.test" }, { "name": "c", "value": "2", "domain": "127.0.0.1" }])
    );
    assert_eq!(value["request"]["headers"]["cookie"], "x=1; y=2");
}

#[tokio::test]
async fn a_graphql_query_goes_in_the_body_or_in_the_address() {
    let url = serve(echo).await;
    let sent = async |extra: Value| {
        let mut config = json!({
            "method": "POST", "url": url, "bodyType": "graphql",
            "graphqlQuery": "query A($id: ID!) { a(id: $id) { id } }\nmutation B { b }", "graphqlVariables": r#"{"id": "1"}"#,
        });
        config.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        send(&ctx(), config).await.map(|o| o.value["body"].as_str().unwrap().to_string()).map_err(|e| e.message)
    };
    let text = sent(json!({})).await.unwrap();
    let (head, body) = text.split_once("\r\n\r\n").unwrap();
    assert!(head.contains("Accept: application/graphql-response+json, ") && head.contains("Content-Type: application/json\r\n"), "{head}");
    let body: Value = serde_json::from_str(body).unwrap();
    assert_eq!((&body["operationName"], &body["variables"]), (&json!("A"), &json!({ "id": "1" })));
    assert!(sent(json!({ "graphqlOperation": "B" })).await.unwrap().contains(r#""operationName":"B""#));

    // Con GET, en la dirección y sin cuerpo, aunque los demás parámetros no se codifiquen.
    let read = json!({ "method": "GET", "sendBody": true, "encodeParams": false, "queryParams": rows(&[("k", "a%20b")]) });
    let text = sent(read).await.unwrap();
    assert!(text.starts_with("GET /?k=a%20b&") && text.contains("variables=%7B%22id%22%3A%221%22%7D"), "{text}");
    assert!(text.contains("query=query+A%28%24id") && text.ends_with("\r\n\r\n") && !text.contains("Content-Type"), "{text}");

    assert!(sent(json!({ "method": "GET", "graphqlOperation": "B" })).await.unwrap_err().contains("mutación"));
    assert!(sent(json!({ "graphqlOperation": "C" })).await.unwrap_err().contains("«C»"));
    assert!(sent(json!({ "graphqlVariables": "[1]" })).await.unwrap_err().starts_with("«Variables»"));
    // Quedó de cuando había varias: con una sola no se elige.
    let alone = sent(json!({ "graphqlQuery": "{ a }", "graphqlOperation": "C", "graphqlVariables": "" })).await.unwrap();
    assert!(alone.ends_with(r#"{"query":"{ a }"}"#), "{alone}");
}

#[tokio::test]
async fn graphql_errors_fail_the_node_even_with_a_200() {
    let url = serve(|request| {
        let status = if request.contains("roto") { "400 Bad Request" } else { "200 OK" };
        (status, "Content-Type: application/graphql-response+json\r\n", r#"{"data":{"a":null},"errors":[{"message":"Sin permiso","path":["a"]}]}"#.into())
    })
    .await;
    let run = async |extra: Value| {
        let mut config = json!({ "method": "POST", "url": url, "bodyType": "graphql", "graphqlQuery": "{ a }" });
        config.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        send(&ctx(), config).await
    };
    let failure = run(json!({})).await.unwrap_err();
    assert!(failure.permanent && failure.message.ends_with("Sin permiso (a)"), "{}", failure.message);
    assert_eq!(failure.output.unwrap()["body"]["data"], json!({ "a": null }), "lo que sí llegó se conserva");
    let broken = run(json!({ "graphqlQuery": "{ roto }" })).await.unwrap_err();
    assert!(broken.message.starts_with("El servidor respondió 400 Bad Request. ") && broken.message.contains("Sin permiso"), "{}", broken.message);
    assert_eq!(run(json!({ "failOnGraphqlErrors": false })).await.unwrap().value["statusCode"], 200);
    assert!(run(json!({ "bodyType": "json", "body": "{}" })).await.is_ok(), "solo si el cuerpo es GraphQL");
}

#[tokio::test]
async fn what_the_server_repeats_of_a_credential_can_be_hidden() {
    let url = serve(echo).await;
    for (auth, private) in [
        (json!({ "authType": "oauth2", "oauthAccess": "CRM" }), "Bearer viejo"),
        (json!({ "authType": "basic", "username": "ana", "password": "clave" }), "YW5hOmNsYXZl"),
    ] {
        let (ctx, mut config) = (ctx(), json!({ "url": url }));
        config.as_object_mut().unwrap().extend(auth.as_object().unwrap().clone());
        let body = send(&ctx, config).await.unwrap().value["body"].to_string();
        assert!(body.contains(private) && !ctx.redact(&body).contains(private), "{body}");
    }
}

#[tokio::test]
async fn a_token_the_server_refuses_is_changed_once() {
    // Cuenta en el cuerpo con qué llegó: también lo que se envía tiene que repetirse.
    let url = serve(|request| {
        let ok = request.to_lowercase().contains("authorization: bearer nuevo") && request.ends_with("hola");
        (if ok { "200 OK" } else { "401 Unauthorized" }, "", "listo".into())
    })
    .await;
    let config = |access: &str| json!({ "method": "POST", "url": url, "authType": "oauth2", "oauthAccess": access, "bodyType": "text", "body": "hola" });
    let output = send(&ctx(), config("CRM")).await.unwrap().value;
    assert_eq!((&output["statusCode"], &output["request"]["headers"]["authorization"]), (&json!(200), &json!("••••")));
    // Si no hay otro que probar, manda la respuesta del servidor.
    assert!(send(&ctx(), config("fijo")).await.unwrap_err().message.contains("401"));
    assert!(send(&ctx(), config("")).await.unwrap_err().message.contains("Acceso"));
}

#[tokio::test]
async fn the_token_does_not_follow_a_redirect_to_another_site() {
    let other = serve(|request| ("200 OK", "", request.to_lowercase().contains("authorization").to_string())).await;
    let url = serve_bytes(move |_| ("302 Found", format!("Location: {other}\r\n"), vec![])).await;
    let config = json!({ "url": url, "authType": "oauth2", "oauthAccess": "CRM" });
    assert_eq!(send(&ctx(), config).await.unwrap().value["body"], "false");
}

/// Un servidor seguro que pide certificado: responde quién se presentó, o lleva a `redirect`. Sin
/// `needed`, también atiende a quien no trae ninguno.
async fn serve_tls(ca: &rcgen::CertifiedIssuer<'static, rcgen::KeyPair>, needed: bool, versions: &[&'static rustls::SupportedProtocolVersion], redirect: Option<String>) -> String {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let mut roots = rustls::RootCertStore::empty();
    roots.add(ca.der().clone()).unwrap();
    let verifier = rustls::server::WebPkiClientVerifier::builder_with_provider(Arc::new(roots), provider.clone());
    let verifier = if needed { verifier } else { verifier.allow_unauthenticated() }.build().unwrap();
    let own = rcgen::generate_simple_self_signed(vec!["localhost".into()]).unwrap();
    let key = rustls::pki_types::PrivatePkcs8KeyDer::from(own.signing_key.serialize_der()).into();
    let config = rustls::ServerConfig::builder_with_provider(provider).with_protocol_versions(versions).unwrap();
    let config = config.with_client_cert_verifier(verifier).with_single_cert(vec![own.cert.der().clone()], key).unwrap();
    let acceptor = tokio_rustls::TlsAcceptor::from(Arc::new(config));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = format!("https://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        loop {
            let (socket, _) = listener.accept().await.unwrap();
            let mut socket = match acceptor.accept(socket).into_fallible().await {
                Ok(socket) => socket,
                // En Windows, cerrar con datos sin leer corta la conexión y el cliente se queda sin el motivo.
                Err((_, mut socket)) => {
                    let _ = tokio::io::copy(&mut socket, &mut tokio::io::sink()).await;
                    continue;
                }
            };
            let _ = socket.read(&mut [0; 4096]).await;
            let body = format!("{} certificados", socket.get_ref().1.peer_certificates().map_or(0, |all| all.len()));
            let (status, location) = redirect.as_ref().map_or(("200 OK", String::new()), |to| ("302 Found", format!("Location: {to}\r\n")));
            let answer = format!("HTTP/1.1 {status}\r\nConnection: close\r\n{location}Content-Length: {}\r\n\r\n{body}", body.len());
            let _ = socket.write_all(answer.as_bytes()).await;
            let _ = socket.shutdown().await;
        }
    });
    address
}

#[tokio::test]
async fn a_client_certificate_is_shown_only_to_the_first_site() {
    use p12_keystore::{Certificate, EncryptionAlgorithm, KeyStore, KeyStoreEntry, MacAlgorithm, PrivateKey, PrivateKeyChain};
    use pkcs8::pkcs5::pbes2::Parameters;
    use rcgen::{BasicConstraints, CertificateParams, CertifiedIssuer, DnType, IsCa, KeyPair};

    let mut params = CertificateParams::new(vec![]).unwrap();
    params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
    let ca = CertifiedIssuer::self_signed(params, KeyPair::generate().unwrap()).unwrap();
    let key = KeyPair::generate().unwrap();
    let mut params = CertificateParams::new(vec![]).unwrap();
    params.distinguished_name.push(DnType::CommonName, "tienda.test");
    params.not_after = rcgen::date_time_ymd(2090, 3, 14);
    let cert = params.signed_by(&key, &ca).unwrap();

    let folder = std::env::temp_dir().join(format!("flux-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&folder).unwrap();
    let file = |name: &str, content: &[u8]| {
        std::fs::write(folder.join(name), content).unwrap();
        json!(folder.join(name))
    };
    let info = pkcs8::PrivateKeyInfoRef::try_from(key.serialized_der()).unwrap();
    let locked = info.encrypt_with_params(Parameters::generate_pbkdf2_sha256_aes256cbc(1000, b"saltsalt", [7; 16]).unwrap(), "clave").unwrap();
    let locked = format!("-----BEGIN ENCRYPTED PRIVATE KEY-----\n{}\n-----END ENCRYPTED PRIVATE KEY-----\n", BASE64_STANDARD.encode(locked.as_bytes()));
    let mut store = KeyStore::new();
    let chain = [cert.der(), ca.der()].map(|der| Certificate::from_der(der).unwrap());
    store.add_entry("yo", KeyStoreEntry::PrivateKeyChain(PrivateKeyChain::new("1", PrivateKey::from_der(key.serialized_der()).unwrap(), chain)));
    let old = store.writer("clave").encryption_algorithm(EncryptionAlgorithm::PbeWithShaAnd3KeyTripleDesCbc).mac_algorithm(MacAlgorithm::HmacSha1);
    let (old, new) = (file("viejo.p12", &old.write().unwrap()), file("nuevo.p12", &store.writer("clave").write().unwrap()));
    let both = file("junto.pem", (key.serialize_pem() + &cert.pem()).as_bytes());
    let (alone, locked) = (file("solo.crt", cert.pem().as_bytes()), file("con-clave.key", locked.as_bytes()));
    let other = file("otra.key", KeyPair::generate().unwrap().serialize_pem().as_bytes());

    let run = |url: &str, more: Value| {
        let mut config = json!({ "url": url, "ignoreSslErrors": true });
        config.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        async move { send(&ctx(), config).await }
    };
    let p12 = |path: &Value, password: &str| json!({ "certificate": "p12", "certificateFile": path, "certificatePassword": password });
    let pem = |path: &Value, key: &Value, password: &str| {
        json!({ "certificate": "pem", "certificateFile": path, "certificateKey": key, "certificatePassword": password })
    };

    for version in [&rustls::version::TLS12, &rustls::version::TLS13] {
        let url = serve_tls(&ca, true, &[version], None).await;
        for (config, sent) in [(p12(&old, "clave"), 2), (p12(&new, "clave"), 2), (pem(&both, &json!(""), ""), 1), (pem(&alone, &locked, "clave"), 1)] {
            let answer = run(&url, config.clone()).await.unwrap_or_else(|e| panic!("{config}: {}", e.message)).value;
            assert_eq!(answer["body"], format!("{sent} certificados"), "{config}");
            let shown = &answer["request"]["certificate"];
            assert_eq!((&shown["subject"], &shown["expiresAt"]), (&json!("CN=tienda.test"), &json!("2090-03-14T00:00:00+00:00")));
        }
        let without = run(&url, json!({})).await.unwrap_err().message;
        assert!(without.contains("certificado de cliente"), "{without}");
    }

    // Uno que firmó otro.
    let stranger = rcgen::generate_simple_self_signed(vec!["x".into()]).unwrap();
    let stranger = file("otro.pem", (stranger.signing_key.serialize_pem() + &stranger.cert.pem()).as_bytes());
    let url = serve_tls(&ca, true, rustls::ALL_VERSIONS, None).await;
    let refused = run(&url, pem(&stranger, &json!(""), "")).await.unwrap_err().message;
    assert!(refused.contains("no aceptó el certificado «otro.pem»"), "{refused}");

    // Un X.509 v1 (sin el campo de la versión) se presenta igual; este servidor no los admite, pero otros sí.
    let mut params = CertificateParams::new(vec![]).unwrap();
    params.distinguished_name.push(DnType::OrganizationName, "x".repeat(200));
    let mut old = params.self_signed(&key).unwrap().der().to_vec();
    assert_eq!((&old[..2], &old[4..6], &old[8..13]), (&[0x30, 0x82][..], &[0x30, 0x82][..], &[0xa0, 3, 2, 1, 2][..]));
    old.drain(8..13);
    for at in [2, 6] {
        let length = u16::from_be_bytes([old[at], old[at + 1]]) - 5;
        old[at..at + 2].copy_from_slice(&length.to_be_bytes());
    }
    let old = format!("{}-----BEGIN CERTIFICATE-----\n{}\n-----END CERTIFICATE-----\n", key.serialize_pem(), BASE64_STANDARD.encode(old));
    let refused = run(&url, pem(&file("v1.pem", old.as_bytes()), &json!(""), "")).await.unwrap_err().message;
    assert!(refused.contains("no aceptó el certificado «v1.pem»"), "{refused}");

    // Al otro sitio no llega, aunque lo pida.
    let elsewhere = serve_tls(&ca, false, rustls::ALL_VERSIONS, None).await;
    let first = serve_tls(&ca, true, rustls::ALL_VERSIONS, Some(elsewhere)).await;
    let mut config = p12(&new, "clave");
    config["keepAuth"] = json!(true);
    let answer = run(&first, config).await.unwrap().value;
    assert_eq!((&answer["body"], &answer["request"]["certificate"]), (&json!("0 certificados"), &Value::Null));

    for (config, reason) in [
        (p12(&new, "mala"), "La contraseña de «nuevo.p12» no es correcta"),
        (p12(&both, ""), "«junto.pem» no se pudo leer como .p12"),
        (pem(&new, &json!(""), ""), "elige esa opción"),
        (pem(&alone, &json!(""), ""), "no trae la clave privada"),
        (pem(&alone, &other, ""), "no es la del certificado"),
        (pem(&alone, &locked, ""), "tiene contraseña"),
        (pem(&alone, &locked, "mala"), "no es correcta"),
        (pem(&json!("/no/existe.pem"), &json!(""), ""), "No se pudo leer el archivo"),
        (pem(&json!(""), &json!(""), ""), "Falta «Certificado»"),
    ] {
        let failure = run(&url, config).await.unwrap_err().message;
        assert!(failure.contains(reason), "{reason}: {failure}");
    }
    std::fs::remove_dir_all(folder).unwrap();
}
