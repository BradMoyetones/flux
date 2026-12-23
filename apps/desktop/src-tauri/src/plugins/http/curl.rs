//! Rellena un nodo HTTP a partir de un comando cURL, como el que copia el navegador, y al revés.

use std::borrow::Cow;

use reqwest::Url;
use serde_json::{json, Map, Value};

use super::graphql;
use super::plugin::{FORM, JSON, MAX_REDIRECTS, READS, TIMEOUT_MS};
use crate::engine::interpolate::to_text;

/// Opciones que llevan un valor y no cambian la petición.
const IGNORED_WITH_VALUE: [&str; 9] =
    ["-o", "--output", "-w", "--write-out", "-c", "--cookie-jar", "--connect-timeout", "--retry", "--retry-delay"];
const IGNORED: [&str; 13] = [
    "--http2", "-L", "--location", "-s", "--silent", "-S", "--show-error", "-v", "--verbose", "-i", "--include", "--compressed", "--globoff",
];

fn row(key: &str, value: &str) -> Value {
    json!({ "key": key, "value": value, "enabled": true })
}

/// Las cookies de `-b` y de la cabecera `Cookie`, como filas.
fn cookie_rows(text: &str) -> Value {
    let pairs = text.split(';').map(str::trim).filter(|pair| !pair.is_empty());
    pairs.map(|pair| pair.split_once('=').unwrap_or((pair, ""))).map(|(name, value)| row(name.trim(), value)).collect()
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
    let mut words = split(&straight(command))?.into_iter();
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
            _ if word.starts_with('-') && !word.starts_with("--") && word.chars().count() > 2 && "XHdFubAemxUE".contains(&word[1..2]) => {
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
                // `X-Vacia;` envía la cabecera sin valor; `X-Vacia:` la quita.
                let (name, text) = header.split_once(':').unwrap_or((header.trim_end_matches(';'), ""));
                let (name, text) = (name.trim(), text.trim());
                match name.to_ascii_lowercase().as_str() {
                    "user-agent" if text.is_empty() && header.contains(':') => drop(config.insert("sendUserAgent".into(), json!(false))),
                    _ if text.is_empty() && header.contains(':') => {}
                    "authorization" if text.get(..7).is_some_and(|scheme| scheme.eq_ignore_ascii_case("bearer ")) => {
                        config.insert("authType".into(), json!("bearer"));
                        config.insert("token".into(), json!(text[7..].trim()));
                    }
                    "content-type" => content_type = Some(text.to_string()),
                    "cookie" => drop(config.insert("cookies".into(), cookie_rows(text))),
                    // Los pone Flux: la longitud que toca y lo que sabe descomprimir.
                    "content-length" | "accept-encoding" => {}
                    _ => headers.push(row(name, text)),
                }
            }
            "-A" | "--user-agent" => headers.push(row("User-Agent", &value()?)),
            "-e" | "--referer" => headers.push(row("Referer", &value()?)),
            "-b" | "--cookie" => {
                let text = value()?;
                if !text.contains('=') {
                    return Err(format!("Flux no puede importar las cookies desde un archivo ({text})"));
                }
                config.insert("cookies".into(), cookie_rows(&text));
            }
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
                    // Entre comillas, la ruta puede llevar `;` o `,`.
                    let path = match path.strip_prefix('"') {
                        Some(quoted) => quoted.split('"').next().unwrap_or_default(),
                        None => path.split(';').next().unwrap_or_default(),
                    };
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
            "--post301" | "--post302" | "--post303" => drop(config.insert("keepMethod".into(), json!(true))),
            "--noproxy" => {
                if value()? == "*" {
                    config.insert("proxy".into(), json!("none"));
                }
            }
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
            "-E" | "--cert" => {
                let (path, password) = cert_and_password(&value()?);
                config.insert("certificateFile".into(), json!(path));
                config.entry("certificate").or_insert(json!(if is_p12(&path) { "p12" } else { "pem" }));
                if let Some(password) = password {
                    config.insert("certificatePassword".into(), json!(password));
                }
            }
            "--cert-type" => {
                let kind = value()?.to_lowercase();
                if !["pem", "p12"].contains(&kind.as_str()) {
                    return Err(format!("Flux no puede usar un certificado de tipo {kind}: solo PEM o P12"));
                }
                config.insert("certificate".into(), json!(kind));
            }
            "--key" => drop(config.insert("certificateKey".into(), json!(value()?))),
            "--pass" => drop(config.insert("certificatePassword".into(), json!(value()?))),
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
                let json_body = || vec![("bodyType", json!("json")), ("body", json!(body))];
                let fields = graphql::import(&body).map_or_else(json_body, Vec::from);
                config.extend(fields.into_iter().map(|(key, value)| (key.to_string(), value)));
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

    let method = method.unwrap_or_else(|| if sends { "POST" } else { "GET" }.into());
    if sends && READS.contains(&method.as_str()) {
        config.insert("sendBody".into(), json!(true));
    }
    config.insert("method".into(), json!(method));
    config.insert("headers".into(), json!(headers));
    Ok(Value::Object(config))
}

fn is_p12(path: &str) -> bool {
    let path = path.to_lowercase();
    path.ends_with(".p12") || path.ends_with(".pfx")
}

/// `archivo:contraseña`, con `\:` si los dos puntos son del nombre. Los de `C:\` no separan.
fn cert_and_password(text: &str) -> (String, Option<String>) {
    let drive = text.as_bytes().get(1) == Some(&b':') && text[2..].starts_with(['\\', '/']);
    let from = if drive { 2 } else { 0 };
    let cut = text[from..].match_indices(':').map(|(i, _)| from + i).find(|&i| !text[..i].ends_with('\\'));
    let (path, password) = cut.map_or((text, None), |i| (&text[..i], Some(text[i + 1..].to_string())));
    (path.replace("\\:", ":"), password)
}

/// Lo codifica para una URL, sin tocar las `{{ }}`.
fn encoded(text: &str) -> String {
    let plain = |text: &str| url::form_urlencoded::byte_serialize(text.as_bytes()).collect::<String>().replace('+', "%20");
    let (mut all, mut rest) = (String::new(), text);
    while let Some((before, (inside, after))) = rest.split_once("{{").and_then(|(before, after)| Some((before, after.split_once("}}")?))) {
        all.push_str(&format!("{}{{{{{inside}}}}}", plain(before)));
        rest = after;
    }
    all + &plain(rest)
}

/// El nodo como un comando que hace lo mismo en una terminal. `config` trae los campos que se aplican.
pub fn export(config: &Map<String, Value>) -> String {
    let text = |key: &str| config.get(key).map(to_text).unwrap_or_default();
    let on = |key: &str| config.get(key) == Some(&json!(true));
    let quoted = |text: &str| format!("'{}'", text.replace('\'', r"'\''"));
    let rows = |key: &str| -> Vec<(String, String, bool)> {
        let rows = config.get(key).and_then(Value::as_array).into_iter().flatten();
        let used = rows.filter(|row| row["enabled"] != false && !to_text(&row["key"]).trim().is_empty());
        used.map(|row| (to_text(&row["key"]).trim().to_string(), to_text(&row["value"]), row["file"] == true)).collect()
    };

    let mut query = rows("queryParams");
    if text("authType") == "apiKey" && text("apiKeyIn") == "query" {
        query.push((text("apiKeyName"), text("apiKeyValue"), false));
    }
    let write = |part: &str| if on("encodeParams") { encoded(part) } else { part.to_string() };
    let mut query: Vec<_> = query.iter().map(|(key, value, _)| format!("{}={}", write(key), write(value))).collect();
    let method = text("method").trim().to_string();
    let sends = !READS.contains(&method.as_str()) || on("sendBody");
    let graphql = match text("bodyType").as_str() {
        "graphql" => graphql::export(&text("graphqlQuery"), &text("graphqlVariables"), &text("graphqlOperation")),
        _ => Vec::new(),
    };
    if !sends {
        // En la dirección, los textos van sin las comillas del JSON.
        let plain = |value: &str| serde_json::from_str::<String>(value).unwrap_or(value.to_string());
        query.extend(graphql.iter().map(|(key, value)| format!("{key}={}", encoded(&plain(value)))));
    }
    let url = text("url");
    let (address, fragment) = url.trim().split_once('#').map_or((url.trim(), String::new()), |(a, f)| (a, format!("#{f}")));
    let joined = match (query.is_empty(), address.contains('?')) {
        (true, _) => "",
        (_, true) => "&",
        _ => "?",
    };
    // Con `-X HEAD`, cURL espera un cuerpo que no llega.
    let how = if method == "HEAD" { "--head".into() } else { format!("-X {method}") };
    let mut lines = vec![format!("curl {how} {}", quoted(&format!("{address}{joined}{}{fragment}", query.join("&"))))];

    let headers = rows("headers");
    let has = |name: &str| headers.iter().any(|(key, ..)| key.eq_ignore_ascii_case(name));
    let mut header = |name: &str, value: &str| {
        lines.push(format!("-H {}", quoted(&if value.is_empty() { format!("{name};") } else { format!("{name}: {value}") })));
    };
    headers.iter().for_each(|(key, value, _)| header(key, value));
    let kind = match text("bodyType").as_str() {
        _ if !sends || has("content-type") => String::new(),
        "json" | "graphql" => JSON.into(),
        "text" => Some(text("contentType")).filter(|t| !t.trim().is_empty()).unwrap_or("text/plain".into()),
        "binary" => Some(text("contentType"))
            .filter(|t| !t.trim().is_empty())
            .unwrap_or_else(|| mime_guess::from_path(text("bodyFile")).first_or_octet_stream().to_string()),
        _ => String::new(),
    };
    if !kind.is_empty() {
        header("Content-Type", kind.trim());
    }
    match text("authType").as_str() {
        "bearer" => header("Authorization", &format!("Bearer {}", text("token").trim())),
        // El token no se escribe: es de la persona y caduca.
        "oauth2" => header("Authorization", &format!("Bearer <token de {}>", text("oauthAccess").trim())),
        "apiKey" if text("apiKeyIn") != "query" => header(text("apiKeyName").trim(), &text("apiKeyValue")),
        _ => {}
    }
    if !on("sendUserAgent") && !has("user-agent") {
        lines.push("-H 'User-Agent:'".into());
    }
    let auth = text("authType");
    if ["basic", "digest"].contains(&auth.as_str()) {
        let digest = if auth == "digest" { "--digest " } else { "" };
        lines.push(format!("{digest}-u {}", quoted(&format!("{}:{}", text("username"), text("password")))));
    }
    let cookies: Vec<_> = rows("cookies").into_iter().map(|(name, value, _)| format!("{name}={value}")).collect();
    if !cookies.is_empty() {
        lines.push(format!("-b {}", quoted(&cookies.join("; "))));
    }
    match text("bodyType").as_str() {
        _ if !sends => {}
        "json" | "text" => lines.push(format!("--data-raw {}", quoted(&text("body")))),
        "graphql" => {
            let body: Vec<_> = graphql.iter().map(|(key, value)| format!("\"{key}\":{value}")).collect();
            lines.push(format!("--data-raw {}", quoted(&format!("{{{}}}", body.join(",")))));
        }
        "form" => {
            let fields: Vec<_> = rows("bodyParams").iter().map(|(key, value, _)| format!("{}={}", encoded(key), encoded(value))).collect();
            lines.push(format!("--data-raw {}", quoted(&fields.join("&"))));
        }
        "multipart" => lines.extend(rows("parts").iter().map(|(key, value, file)| match file {
            true if value.contains([';', ',']) => format!("-F {}", quoted(&format!("{key}=@\"{value}\""))),
            true => format!("-F {}", quoted(&format!("{key}=@{value}"))),
            false => format!("--form-string {}", quoted(&format!("{key}={value}"))),
        })),
        "binary" => lines.push(format!("--data-binary {}", quoted(&format!("@{}", text("bodyFile").trim())))),
        _ => {}
    }

    if on("followRedirects") {
        lines.push(if on("keepAuth") { "--location-trusted" } else { "-L" }.into());
        if config.get("maxRedirects").is_some_and(|max| *max != json!(MAX_REDIRECTS)) {
            lines.push(format!("--max-redirs {}", text("maxRedirects")));
        }
        if on("keepMethod") {
            lines.push("--post301 --post302 --post303".into());
        }
    }
    match text("httpVersion").as_str() {
        "http1" => lines.push("--http1.1".into()),
        "http2" => lines.push("--http2-prior-knowledge".into()),
        _ => {}
    }
    match text("proxy").as_str() {
        "none" => lines.push("--noproxy '*'".into()),
        "manual" => {
            lines.push(format!("-x {}", quoted(text("proxyUrl").trim())));
            if !text("proxyUsername").is_empty() {
                lines.push(format!("-U {}", quoted(&format!("{}:{}", text("proxyUsername"), text("proxyPassword")))));
            }
        }
        _ => {}
    }
    if on("sendAcceptEncoding") {
        lines.push("--compressed".into());
    }
    if on("ignoreSslErrors") {
        lines.push("-k".into());
    }
    let (certificate, path) = (text("certificate"), text("certificateFile"));
    if certificate != "none" && !path.trim().is_empty() {
        let (drive, rest) = if path.trim().get(1..3) == Some(":\\") { path.trim().split_at(2) } else { ("", path.trim()) };
        lines.push(format!("--cert {}", quoted(&format!("{drive}{}", rest.replace(':', "\\:")))));
        if certificate == "p12" {
            lines.push("--cert-type P12".into());
        } else if !text("certificateKey").trim().is_empty() {
            lines.push(format!("--key {}", quoted(text("certificateKey").trim())));
        }
        if !text("certificatePassword").is_empty() {
            lines.push(format!("--pass {}", quoted(&text("certificatePassword"))));
        }
    }
    if let Some(ms) = config.get("timeoutMs").and_then(Value::as_f64).filter(|ms| *ms != TIMEOUT_MS as f64) {
        lines.push(format!("-m {}", ms / 1000.0));
    }
    lines.join(" \\\n  ")
}

/// Con las comillas y los guiones de una terminal, si pasó por un programa que los cambia por los
/// tipográficos: un chat, un documento… Lo dice la primera comilla: dentro de unas rectas son texto.
fn straight(command: &str) -> Cow<'_, str> {
    const CURLY: [char; 4] = ['‘', '’', '“', '”'];
    if !command.chars().find(|c| CURLY.contains(c) || ['\'', '"'].contains(c)).is_some_and(|c| CURLY.contains(&c)) {
        return command.into();
    }
    command.replace(['‘', '’'], "'").replace(['“', '”'], "\"").replace(" —", " --").replace(" –", " -").into()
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
    fn a_command_with_typographic_quotes_is_read_the_same() {
        let plain = r#"curl 'https://a.test/x?a=1&b=2' -X POST -H 'X-A: b' --data '{"a": 1}'"#;
        let typed = "curl ‘https://a.test/x?a=1&b=2' –X POST –H ‘X-A: b’ —data ‘{“a”: 1}’";
        assert_eq!(import(typed).unwrap(), import(plain).unwrap());
        // Dentro de unas rectas son parte del texto.
        assert_eq!(import("curl 'https://a.test' -H 'X-A: “b” – c'").unwrap()["headers"][0]["value"], "“b” – c");
    }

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
            "method": "POST", "url": "https://sitio.test/login?next=%2F", "cookies": [row("PHPSESSID", "abc"), row("idioma", "es")],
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
    fn what_is_exported_is_imported_the_same() {
        let saved = json!({
            "method": "PROPFIND", "url": "https://a.test/x?wsdl#pie", "queryParams": [row("q", "dos & {{a.b}}")],
            "headers": [row("X-Tienda", "it's"), row("X-Vacia", "")], "sendUserAgent": false, "cookies": [row("sid", "a=b"), row("i", "es")],
            "bodyType": "multipart", "parts": [row("nota", "@hola"), { "key": "f", "value": "/tmp/a;b.png", "enabled": true, "file": true }],
            "authType": "digest", "username": "ana", "password": "x:y", "keepAuth": true, "keepMethod": true, "maxRedirects": 3,
            "httpVersion": "http1", "proxy": "none", "ignoreSslErrors": true, "timeoutMs": 1500,
        });
        let fields = crate::plugins::http::plugin::spec().fields;
        let command = export(&crate::engine::spec::with_defaults(&fields, saved.as_object().unwrap()));
        let mut expected = saved.clone();
        // Los parámetros vuelven dentro de la dirección.
        expected["url"] = json!("https://a.test/x?wsdl&q=dos%20%26%20{{a.b}}#pie");
        expected.as_object_mut().unwrap().remove("queryParams");
        assert_eq!(import(&command).unwrap(), expected, "{command}");

        let reads = json!({
            "url": "a.test", "bodyType": "form", "bodyParams": [row("a", "1&2"), row("b", "{{x.y}}")], "authType": "bearer", "token": "{{vars.T}}",
        });
        let export_of = |config: &Value| export(&crate::engine::spec::with_defaults(&fields, config.as_object().unwrap()));
        assert!(!export_of(&reads).contains("--data"), "con GET no se envía cuerpo");
        let mut sent = reads.clone();
        sent["sendBody"] = json!(true);
        let back = import(&export_of(&sent)).unwrap();
        for key in ["bodyParams", "sendBody", "token", "authType"] {
            assert_eq!(back[key], sent[key], "{key}");
        }
        assert_eq!(back["method"], "GET");
    }

    #[test]
    fn a_graphql_query_is_a_json_body() {
        let command = r#"curl https://a.test/graphql -H 'content-type: application/json' --data-raw '{"query":"query A($id: ID!) {\n  a(id: $id) { id }\n}\nmutation B { b }","variables":{"id":"it\u0027s"},"operationName":"B"}'"#;
        let node = import(command).unwrap();
        assert_eq!((&node["bodyType"], &node["graphqlOperation"]), (&json!("graphql"), &json!("B")));
        assert_eq!(node["graphqlVariables"], "{\n  \"id\": \"it's\"\n}");
        let fields = crate::plugins::http::plugin::spec().fields;
        let export_of = |config: &Value| export(&crate::engine::spec::with_defaults(&fields, config.as_object().unwrap()));
        assert_eq!(import(&export_of(&node)).unwrap(), node);

        let mut read = node.clone();
        (read["method"], read["graphqlQuery"], read["graphqlVariables"]) = (json!("GET"), json!("{ a(id: {{x.y}}) }"), json!(r#"{"id": 1}"#));
        let command = export_of(&read);
        assert!(command.contains("graphql?query=%7B%20a%28id%3A%20{{x.y}}%29%20%7D&variables=%7B%22id%22%3A%201%7D'") && !command.contains("--data"), "{command}");

        // Con algo que el nodo no tiene, o si `query` no es de GraphQL, sigue siendo JSON.
        for body in [r#"{"query":"{ a }","extensions":{"x":1}}"#, r#"{"query":"zapatos"}"#, r#"[{"query":"{ a }"}]"#] {
            assert_eq!(import(&format!("curl a.test --json '{body}'")).unwrap()["body"], body);
        }
    }

    #[test]
    fn a_client_certificate() {
        let fields = crate::plugins::http::plugin::spec().fields;
        for saved in [
            json!({ "certificate": "p12", "certificateFile": r"C:\certs\a b.p12", "certificatePassword": "{{vars.CLAVE}}" }),
            json!({ "certificate": "pem", "certificateFile": "/tmp/a:b.crt", "certificateKey": "/tmp/a.key" }),
        ] {
            let command = export(&crate::engine::spec::with_defaults(&fields, saved.as_object().unwrap())).replace("''", "'https://a.test'");
            let back = import(&command).unwrap();
            for (key, value) in saved.as_object().unwrap() {
                assert_eq!(&back[key], value, "{command}");
            }
        }
        let short = import("curl https://a.test -E ./yo.pfx:cl:ave").unwrap();
        assert_eq!((&short["certificate"], &short["certificateFile"], &short["certificatePassword"]), (&json!("p12"), &json!("./yo.pfx"), &json!("cl:ave")));
        assert!(import("curl https://a.test --cert a --cert-type DER").unwrap_err().contains("der"));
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
