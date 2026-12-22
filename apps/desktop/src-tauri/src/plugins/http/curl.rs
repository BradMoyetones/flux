//! Rellena un nodo HTTP a partir de un comando cURL, como el que copia el navegador.

use reqwest::Url;
use serde_json::{json, Map, Value};

use super::plugin::{FORM, JSON};

/// Opciones que llevan un valor y no cambian la petición.
const IGNORED_WITH_VALUE: [&str; 9] =
    ["-o", "--output", "-w", "--write-out", "-c", "--cookie-jar", "--connect-timeout", "--retry", "--retry-delay"];
const IGNORED: [&str; 13] = [
    "--http2", "-L", "--location", "-s", "--silent", "-S", "--show-error", "-v", "--verbose", "-i", "--include", "--compressed", "--globoff",
];

fn row(key: &str, value: &str) -> Value {
    json!({ "key": key, "value": value, "enabled": true })
}

/// `a=1&b=2` como filas, o `None` si no tiene esa forma.
fn form_rows(data: &str) -> Option<Vec<Value>> {
    if data.is_empty() || !data.split('&').all(|pair| pair.contains('=')) {
        return None;
    }
    let url = Url::parse(&format!("http://x/?{}", data.replace('#', "%23"))).ok()?;
    Some(url.query_pairs().map(|(k, v)| row(&k, &v)).collect())
}

pub fn import(command: &str) -> Result<Value, String> {
    let mut words = split(command)?.into_iter();
    if words.next().as_deref() != Some("curl") {
        return Err("El texto debe empezar por «curl»".into());
    }

    let (mut method, mut url, mut query, mut digest) = (None, None, false, false);
    let (mut headers, mut data, mut parts) = (Vec::new(), Vec::new(), Vec::new());
    let (mut content_type, mut file): (Option<String>, Option<String>) = (None, None);
    let mut config = Map::new();

    while let Some(word) = words.next() {
        let (option, mut attached) = match word.split_once('=') {
            Some((option, value)) if word.starts_with("--") => (option.to_string(), Some(value.to_string())),
            // -XPOST, -H'A: b'
            _ if word.starts_with('-') && !word.starts_with("--") && word.chars().count() > 2 && "XHdFubAemxU".contains(&word[1..2]) => {
                (word[..2].to_string(), Some(word[2..].to_string()))
            }
            _ => (word, None),
        };
        let mut value = || attached.take().or_else(|| words.next()).ok_or_else(|| format!("Falta el valor de {option}"));

        match option.as_str() {
            "-X" | "--request" => method = Some(value()?.to_uppercase()),
            "--url" => url = Some(value()?),
            "-I" | "--head" => method = Some("HEAD".into()),
            "-G" | "--get" => query = true,
            "-H" | "--header" => {
                let header = value()?;
                let (name, text) = header.split_once(':').unwrap_or((&header, ""));
                let (name, text) = (name.trim(), text.trim());
                match name.to_ascii_lowercase().as_str() {
                    "content-type" => content_type = Some(text.to_string()),
                    "cookie" => drop(config.insert("rawCookies".into(), json!(text))),
                    // Los pone Flux: la longitud que toca y lo que sabe descomprimir.
                    "content-length" | "accept-encoding" => {}
                    _ => headers.push(row(name, text)),
                }
            }
            "-A" | "--user-agent" => headers.push(row("User-Agent", &value()?)),
            "-e" | "--referer" => headers.push(row("Referer", &value()?)),
            "-b" | "--cookie" => drop(config.insert("rawCookies".into(), json!(value()?))),
            "-d" | "--data" | "--data-ascii" | "--data-binary" => {
                let text = value()?;
                match text.strip_prefix('@') {
                    Some(path) if option == "--data-binary" => file = Some(path.to_string()),
                    // Con las demás, cURL quita los saltos de línea del archivo.
                    Some(_) => return Err(format!("Flux no puede importar el cuerpo desde un archivo ({text}). Usa --data-binary")),
                    None => data.push(text),
                }
            }
            "--data-raw" => data.push(value()?),
            "--data-urlencode" => {
                let text = value()?;
                let (key, text) = text.split_once('=').unwrap_or(("", &text));
                let encoded = Url::parse_with_params("http://x", [("k", text)]).map_err(|e| e.to_string())?;
                let encoded = &encoded.query().unwrap_or_default()[2..];
                data.push(if key.is_empty() { encoded.to_string() } else { format!("{key}={encoded}") });
            }
            "--json" => {
                data.push(value()?);
                content_type = Some(JSON.into());
            }
            "-F" | "--form" | "--form-string" => {
                let field = value()?;
                let (key, text) = field.split_once('=').ok_or_else(|| format!("El campo «{field}» no tiene valor"))?;
                let mut part = row(key, text);
                if let (Some(path), true) = (text.strip_prefix('@'), option != "--form-string") {
                    let path = path.split(';').next().unwrap_or_default();
                    part = json!({ "key": key, "value": path, "enabled": true, "file": true });
                }
                parts.push(part);
            }
            "-u" | "--user" => {
                let user = value()?;
                let (name, password) = user.split_once(':').unwrap_or((&user, ""));
                config.insert("authType".into(), json!("basic"));
                config.insert("username".into(), json!(name));
                config.insert("password".into(), json!(password));
            }
            "--digest" => digest = true,
            "--http1.1" => drop(config.insert("httpVersion".into(), json!("http1"))),
            "--http2-prior-knowledge" => drop(config.insert("httpVersion".into(), json!("http2"))),
            "--location-trusted" => drop(config.insert("keepAuth".into(), json!(true))),
            "--max-redirs" => {
                let max: u64 = value()?.parse().map_err(|_| "El máximo de redirecciones no es un número".to_string())?;
                config.insert("maxRedirects".into(), json!(max));
            }
            "-x" | "--proxy" => {
                let proxy = value()?;
                config.insert("proxy".into(), json!("manual"));
                config.insert("proxyUrl".into(), json!(if proxy.contains("://") { proxy } else { format!("http://{proxy}") }));
            }
            "-U" | "--proxy-user" => {
                let user = value()?;
                let (name, password) = user.split_once(':').unwrap_or((&user, ""));
                config.insert("proxyUsername".into(), json!(name));
                config.insert("proxyPassword".into(), json!(password));
            }
            "-k" | "--insecure" => drop(config.insert("ignoreSslErrors".into(), json!(true))),
            "-m" | "--max-time" => {
                let seconds: f64 = value()?.parse().map_err(|_| "El tiempo máximo no es un número".to_string())?;
                config.insert("timeoutMs".into(), json!((seconds * 1000.0) as u64));
            }
            option if IGNORED.contains(&option) => {}
            option if IGNORED_WITH_VALUE.contains(&option) => drop(value()?),
            // Adivinar qué hace, o si lleva valor, daría una petición distinta sin avisar.
            option if option.starts_with('-') => return Err(format!("Flux no reconoce la opción {option}. Quítala y vuelve a intentarlo")),
            _ => url = Some(option),
        }
    }

    let url = url.ok_or("El comando no tiene URL")?;
    config.insert("url".into(), json!(if url.contains("://") { url } else { format!("http://{url}") }));

    if digest && config.contains_key("authType") {
        config.insert("authType".into(), json!("digest"));
    }

    let sends = !query && (file.is_some() || !data.is_empty() || !parts.is_empty());
    let body = data.join("&");
    if query && !body.is_empty() {
        config.insert("queryParams".into(), json!(form_rows(&body).ok_or("Los datos de la URL no tienen la forma clave=valor")?));
    } else if let Some(path) = file {
        config.insert("bodyType".into(), json!("binary"));
        config.insert("bodyFile".into(), json!(path));
        config.insert("contentType".into(), json!(content_type.unwrap_or(FORM.into())));
    } else if !parts.is_empty() {
        config.insert("bodyType".into(), json!("multipart"));
        config.insert("parts".into(), json!(parts));
    } else if !data.is_empty() {
        let kind = content_type.as_deref().unwrap_or(FORM);
        match form_rows(&body).filter(|_| kind.starts_with(FORM)) {
            Some(rows) => {
                config.insert("bodyType".into(), json!("form"));
                config.insert("bodyParams".into(), json!(rows));
            }
            None if kind.starts_with(JSON) => {
                config.insert("bodyType".into(), json!("json"));
                config.insert("body".into(), json!(body));
            }
            None => {
                config.insert("bodyType".into(), json!("text"));
                config.insert("contentType".into(), json!(kind));
                config.insert("body".into(), json!(body));
            }
        }
    } else if let Some(kind) = content_type {
        headers.push(row("Content-Type", &kind));
    }

    config.insert("method".into(), json!(method.unwrap_or_else(|| if sends { "POST" } else { "GET" }.into())));
    config.insert("headers".into(), json!(headers));
    Ok(Value::Object(config))
}

/// Separa el comando en palabras como lo haría una terminal: comillas, `$'…'`, escapes y
/// saltos de línea con `\`.
fn split(command: &str) -> Result<Vec<String>, String> {
    let mut words = Vec::new();
    let mut word: Option<String> = None;
    let mut chars = command.trim().chars().peekable();

    while let Some(c) = chars.next() {
        match c {
            '\\' => match chars.next() {
                Some('\n') | None => {}
                Some('\r') => drop(chars.next_if_eq(&'\n')),
                Some(next) => word.get_or_insert_default().push(next),
            },
            '\'' | '"' => {
                let word = word.get_or_insert_default();
                // `$'…'` interpreta los escapes.
                let ansi = c == '\'' && word.ends_with('$');
                if ansi {
                    word.pop();
                }
                loop {
                    match chars.next().ok_or("Hay unas comillas sin cerrar")? {
                        end if end == c => break,
                        '\\' if ansi => word.push(escaped(&mut chars)?),
                        '\\' if c == '"' => match chars.next() {
                            Some('\n') => {}
                            Some(next @ ('"' | '\\' | '$' | '`')) => word.push(next),
                            Some(next) => word.extend(['\\', next]),
                            None => {}
                        },
                        other => word.push(other),
                    }
                }
            }
            c if c.is_whitespace() => words.extend(word.take()),
            c => word.get_or_insert_default().push(c),
        }
    }
    words.extend(word);
    Ok(words)
}

fn escaped(chars: &mut std::iter::Peekable<std::str::Chars>) -> Result<char, String> {
    Ok(match chars.next().ok_or("Hay un escape sin terminar")? {
        'n' => '\n',
        'r' => '\r',
        't' => '\t',
        kind @ ('u' | 'x') => {
            let digits: String = std::iter::from_fn(|| chars.next_if(char::is_ascii_hexdigit)).take(if kind == 'u' { 4 } else { 2 }).collect();
            let code = u32::from_str_radix(&digits, 16).map_err(|_| "Hay un escape que no es válido")?;
            char::from_u32(code).ok_or("Hay un escape que no es válido")?
        }
        other => other,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_login_copied_from_the_browser() {
        let config = import(
            r#"curl 'https://sitio.test/login?next=%2F' \
  -H 'accept: text/html' -H 'content-type: application/x-www-form-urlencoded' -H 'Accept-Encoding: gzip, br' \
  -b 'PHPSESSID=abc; idioma=es' \
  --data-raw 'usuario=ana%40b.co&clave=a+b%26c' --insecure --compressed"#,
        )
        .unwrap();
        assert_eq!(config, json!({
            "method": "POST", "url": "https://sitio.test/login?next=%2F", "rawCookies": "PHPSESSID=abc; idioma=es",
            "headers": [row("accept", "text/html")], "ignoreSslErrors": true,
            "bodyType": "form", "bodyParams": [row("usuario", "ana@b.co"), row("clave", "a b&c")],
        }));
    }

    #[test]
    fn bodies_authentication_and_files() {
        let json_body = import(r#"curl -XPUT api.test -H "Content-Type: application/json" -d "{\"a\": \"it's\"}" -u ana:x:y"#).unwrap();
        assert_eq!((&json_body["method"], &json_body["url"]), (&json!("PUT"), &json!("http://api.test")));
        assert_eq!((&json_body["bodyType"], &json_body["body"]), (&json!("json"), &json!(r#"{"a": "it's"}"#)));
        assert_eq!((&json_body["username"], &json_body["password"]), (&json!("ana"), &json!("x:y")));

        let ansi = import(r"curl http://a.test --json $'{\'a\': \'\u00f1\\n\'}'").unwrap();
        assert_eq!(ansi["body"], r"{'a': 'ñ\n'}");

        let upload = import("curl http://a.test -F nota=hola -F 'foto=@/tmp/a b.png;type=image/png'").unwrap();
        assert_eq!(upload["parts"][1], json!({ "key": "foto", "value": "/tmp/a b.png", "enabled": true, "file": true }));

        let binary = import("curl http://a.test --data-binary @/tmp/a.png -H 'Content-Type: image/png' --digest -u ana:x -x proxy.test:80 -U b:c --http1.1").unwrap();
        assert_eq!(binary, json!({
            "method": "POST", "url": "http://a.test", "headers": [], "bodyType": "binary", "bodyFile": "/tmp/a.png", "contentType": "image/png",
            "authType": "digest", "username": "ana", "password": "x", "httpVersion": "http1",
            "proxy": "manual", "proxyUrl": "http://proxy.test:80", "proxyUsername": "b", "proxyPassword": "c",
        }));

        let search = import("curl -G http://a.test --data-urlencode 'q=dos palabras' -d p=2").unwrap();
        assert_eq!((&search["method"], &search["queryParams"]), (&json!("GET"), &json!([row("q", "dos palabras"), row("p", "2")])));
    }

    #[test]
    fn what_cannot_be_imported_is_explained() {
        for (command, reason) in [
            ("wget http://a.test", "curl"),
            ("curl -H 'A: b'", "URL"),
            ("curl 'http://a.test", "comillas"),
            ("curl http://a.test --raro", "--raro"),
            ("curl http://a.test -d @datos.json", "archivo"),
            ("curl http://a.test -H", "-H"),
        ] {
            let error = import(command).unwrap_err();
            assert!(error.contains(reason), "{command}: {error}");
        }
    }
}
