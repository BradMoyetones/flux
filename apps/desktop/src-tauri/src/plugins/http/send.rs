//! Envía una petición paso a paso, como un navegador: responde al reto de Digest, sigue cada
//! redirección con sus cookies y anota cuánto tarda cada parte.

use std::error::Error;
use std::io;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use async_trait::async_trait;
use base64::prelude::{Engine, BASE64_STANDARD};
use digest_auth::AuthContext;
use reqwest::cookie::{CookieStore, Jar};
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use reqwest::header::{
    HeaderMap, HeaderName, HeaderValue, ACCEPT, ACCEPT_ENCODING, AUTHORIZATION, CONTENT_TYPE, COOKIE, HOST, LOCATION, PROXY_AUTHORIZATION, RANGE,
    REFERER, SET_COOKIE, USER_AGENT, WWW_AUTHENTICATE,
};
use reqwest::{multipart, redirect, Client, Method, Proxy, Request, RequestBuilder, Response, StatusCode, Url};
use rustls::AlertDescription;
use serde::Serialize;
use serde_json::{json, Value};
use tower::util::MapFutureLayer;

use super::certificate::{self, Certificate};
use super::graphql;
use super::plugin::{headers_of, Config, Row, FORM, JSON};
use crate::engine::context::ExecutionContext;
use crate::engine::interpolate::to_text;
use crate::engine::registry::Failure;
use crate::services::oauth::Oauth;

const AGENT: &str = concat!("Flux/", env!("CARGO_PKG_VERSION"));
const HIDDEN: &str = "••••";

/// Lo que tardaron las conexiones que hizo falta abrir. `connect` incluye `dns`.
#[derive(Default)]
struct Times {
    dns: Duration,
    connect: Duration,
}

type Clock = Arc<Mutex<Times>>;

struct TimedDns(Clock);

impl Resolve for TimedDns {
    fn resolve(&self, name: Name) -> Resolving {
        let clock = Arc::clone(&self.0);
        Box::pin(async move {
            let started = Instant::now();
            let found = tokio::net::lookup_host((name.as_str(), 0)).await;
            clock.lock().unwrap_or_else(|e| e.into_inner()).dns += started.elapsed();
            Ok(Box::new(found?.collect::<Vec<_>>().into_iter()) as Addrs)
        })
    }
}

/// Una cookie que envió un servidor.
#[derive(Serialize)]
pub struct Received {
    pub name: String,
    pub value: String,
    pub domain: String,
}

/// De dónde salen los tokens de OAuth.
#[async_trait]
pub trait Tokens: Send + Sync {
    /// El de un acceso. `refused`: el que el servidor acaba de rechazar; si no se puede cambiar, vuelve el mismo.
    async fn token(&self, access: &str, refused: Option<&str>) -> Result<String, Failure>;
}

#[async_trait]
impl Tokens for Oauth {
    async fn token(&self, access: &str, refused: Option<&str>) -> Result<String, Failure> {
        Oauth::token(self, access, refused).await
    }
}

/// La última respuesta y cómo se llegó a ella.
pub struct Exchange {
    /// Sin leer todavía el cuerpo.
    pub response: Response,
    /// Lo que se envió de verdad en el último paso, con las claves tapadas.
    pub request: Value,
    pub redirects: Vec<Value>,
    /// Las que llegaron, también en las redirecciones.
    pub received: Vec<Received>,
    pub dns: Duration,
    pub connect: Duration,
    pub wait: Duration,
}

pub async fn send(config: &Config, ctx: &ExecutionContext, tokens: &dyn Tokens) -> Result<Exchange, Failure> {
    let clock = Clock::default();
    let first = first_url(config).map_err(Failure::permanent)?;
    let certificate = certificate::load(config).await.map_err(Failure::permanent)?;
    let mut shown = certificate.as_ref();
    let mut client = client_for(config, false, shown, &clock).map_err(Failure::permanent)?;
    let mut method = Method::from_bytes(config.method.trim().as_bytes())
        .map_err(|_| Failure::permanent(format!("«{}» no es un método válido", config.method)))?;
    let mut url = first.clone();
    let session = config.persist_cookies.then(|| ctx.cookie_jar.as_ref());
    let limit = (config.timeout_ms > 0).then(|| Duration::from_millis(config.timeout_ms));

    let (mut keeps_body, mut referer, mut digest) = (config.has_body(), None, None);
    let mut refused: Option<Failure> = None;
    let access = config.oauth_access.trim();
    let mut token = if config.auth_type == "oauth2" { Some(tokens.token(access, None).await?) } else { None };
    // Hay servidores que devuelven lo que recibieron: que no quede en el historial ni lo lea el modelo.
    token.iter().for_each(|token| ctx.hide(token));
    if config.auth_type == "basic" {
        ctx.hide(&basic(config));
    }
    let mut renewed = false;
    let (mut redirects, mut received) = (Vec::new(), Vec::new());
    let started = Instant::now();
    loop {
        // Al cambiar de sitio, las claves del primero no van con la petición.
        let own = same_site(&first, &url);
        // Ni el certificado, que va con la conexión.
        if shown.is_some() != (own && certificate.is_some()) {
            shown = certificate.as_ref().filter(|_| own);
            client = client_for(config, false, shown, &clock).map_err(Failure::permanent)?;
            refused = None;
        }
        let mut headers = headers_for(config, own, keeps_body, token.as_deref()).map_err(Failure::permanent)?;
        if let Some(cookie) = cookies_for(config, own, session, &url, &received, &headers).map_err(Failure::permanent)? {
            headers.insert(COOKIE, cookie);
        }
        for (name, value) in [(REFERER, &referer), (AUTHORIZATION, &digest)] {
            if let Some(value) = value {
                headers.insert(name, HeaderValue::clone(value));
            }
        }
        let mut request = client.request(method.clone(), url.clone()).headers(headers);
        if keeps_body {
            request = with_body(request, config).await.map_err(Failure::permanent)?;
        }
        if let Some(limit) = limit {
            request = request.timeout(limit.saturating_sub(started.elapsed()));
        }
        let request = request.build().map_err(|e| explain(&e, config, shown, ctx))?;
        let sent = describe(&request, config, shown);

        let step = Instant::now();
        let response = match client.execute(request).await {
            Ok(response) => response,
            // El servidor solo admite cifrados más antiguos. No llegó a recibir nada: se prueba con el TLS del sistema.
            // shortcut: con certificado no, porque ese TLS no lo abre como rustls; si hace falta, darle un .p12.
            Err(error) if refused.is_none() && shown.is_none() && refused_tls(&error) => {
                refused = Some(explain(&error, config, shown, ctx));
                client = client_for(config, true, None, &clock).map_err(Failure::permanent)?;
                continue;
            }
            Err(error) => return Err(refused.unwrap_or_else(|| explain(&error, config, shown, ctx))),
        };
        keep_cookies(&response, &url, session, &mut received);

        if response.status() == StatusCode::UNAUTHORIZED && config.auth_type == "digest" && digest.is_none() && (own || config.keep_auth) {
            if let Some(answer) = answer_digest(&response, config, &method, &url) {
                digest = Some(answer);
                // Hay que leerla entera para reutilizar la conexión.
                let _ = response.bytes().await;
                continue;
            }
        }

        // Lo pudieron retirar antes de que caducara: se prueba una vez con otro.
        if let Some(old) = token.as_ref().filter(|_| response.status() == StatusCode::UNAUTHORIZED && !renewed && (own || config.keep_auth)) {
            renewed = true;
            let new = tokens.token(access, Some(old)).await?;
            if new != *old {
                ctx.hide(&new);
                token = Some(new);
                let _ = response.bytes().await;
                continue;
            }
        }

        let next = if config.follow_redirects && config.max_redirects > 0 { next_url(&response, &url) } else { None };
        let Some(next) = next else {
            let times = clock.lock().unwrap_or_else(|e| e.into_inner());
            return Ok(Exchange {
                response,
                request: sent,
                redirects,
                received,
                dns: times.dns,
                connect: times.connect.saturating_sub(times.dns),
                wait: started.elapsed().saturating_sub(times.connect),
            });
        };
        let status = response.status();
        redirects.push(json!({
            "statusCode": status.as_u16(),
            "method": method.as_str(),
            "url": url.as_str(),
            "headers": headers_of(response.headers()),
            "durationMs": step.elapsed().as_millis() as u64,
        }));
        if redirects.len() > config.max_redirects {
            return Err(Failure {
                output: Some(json!({ "redirects": redirects })),
                ..Failure::permanent(format!("Demasiadas redirecciones (máximo {})", config.max_redirects))
            });
        }
        // Lo mismo que hacen los navegadores: tras enviar algo, la página siguiente se pide con GET.
        let reads_next = match status {
            StatusCode::SEE_OTHER => method != Method::HEAD,
            StatusCode::MOVED_PERMANENTLY | StatusCode::FOUND => method == Method::POST,
            _ => false,
        };
        if reads_next && !config.keep_method {
            (method, keeps_body) = (Method::GET, false);
        }
        referer = referer_of(&url, &next);
        digest = None;
        let _ = response.bytes().await;
        url = next;
    }
}

/// `system`: con el TLS del sistema, que en macOS no llega a la versión 1.3 pero acepta cifrados
/// antiguos que rustls ya no admite.
fn client_for(config: &Config, system: bool, certificate: Option<&Certificate>, clock: &Clock) -> Result<Client, String> {
    // Solo hace algo la primera vez.
    let _ = rustls::crypto::ring::default_provider().install_default();
    let connections = Arc::clone(clock);
    let mut client = Client::builder()
        .redirect(redirect::Policy::none())
        .http1_title_case_headers()
        .danger_accept_invalid_certs(config.ignore_ssl_errors)
        .dns_resolver(TimedDns(Arc::clone(clock)))
        .connector_layer(MapFutureLayer::new(move |connecting| {
            let clock = Arc::clone(&connections);
            async move {
                let started = Instant::now();
                let connection = connecting.await;
                clock.lock().unwrap_or_else(|e| e.into_inner()).connect += started.elapsed();
                connection
            }
        }));
    // Un cliente que descomprime pide siempre la respuesta comprimida.
    if !config.send_accept_encoding && !config.headers.iter().any(|h| h.key.eq_ignore_ascii_case(ACCEPT_ENCODING.as_str())) {
        client = client.no_gzip().no_brotli().no_deflate();
    }
    client = match certificate {
        Some(certificate) => client.tls_backend_preconfigured(certificate.tls(config)?),
        None if system => client.tls_backend_native(),
        None => client.tls_backend_rustls(),
    };
    client = match config.http_version.as_str() {
        "http1" => client.http1_only(),
        "http2" => client.http2_prior_knowledge(),
        _ => client,
    };
    client = match config.proxy.as_str() {
        "none" => client.no_proxy(),
        "manual" => {
            let mut proxy = Proxy::all(config.proxy_url.trim()).map_err(|_| format!("«{}» no es la dirección de un proxy", config.proxy_url))?;
            if !config.proxy_username.is_empty() {
                proxy = proxy.basic_auth(&config.proxy_username, &config.proxy_password);
            }
            client.proxy(proxy)
        }
        _ => client,
    };
    client.build().map_err(|e| format!("No se pudo preparar la conexión: {}", cause(&e)))
}

fn first_url(config: &Config) -> Result<Url, String> {
    let mut url = Url::parse(config.url.trim())
        .ok()
        .filter(|url| ["http", "https"].contains(&url.scheme()))
        .ok_or_else(|| format!("«URL» no es válida: «{}» debe empezar por http:// o https://", config.url))?;
    let mut params: Vec<_> = config.query_params.iter().map(Row::pair).collect();
    if config.auth_type == "apiKey" && config.api_key_in == "query" {
        params.push((&config.api_key_name, config.api_key_value.clone()));
    }
    if !params.is_empty() && config.encode_params {
        url.query_pairs_mut().extend_pairs(params);
    } else if !params.is_empty() {
        let written = params.iter().map(|(key, value)| format!("{key}={value}"));
        let all: Vec<_> = url.query().filter(|q| !q.is_empty()).map(String::from).into_iter().chain(written).collect();
        url.set_query(Some(&all.join("&")));
    }
    if config.body_type == "graphql" && !config.has_body() {
        url.query_pairs_mut().extend_pairs(graphql::parts(config, true)?.iter().map(|(name, value)| (name, to_text(value))));
    }
    Ok(url)
}

/// El mismo servidor, o el mismo tras pasar de http a https. De https a http, no: las claves irían a la vista.
fn same_site(first: &Url, url: &Url) -> bool {
    let upgraded = first.port_or_known_default() == Some(80) && url.scheme() == "https" && url.port_or_known_default() == Some(443);
    let exposed = first.scheme() == "https" && url.scheme() == "http";
    first.host_str() == url.host_str() && !exposed && (first.port_or_known_default() == url.port_or_known_default() || upgraded)
}

fn basic(config: &Config) -> String {
    BASE64_STANDARD.encode(format!("{}:{}", config.username, config.password))
}

fn headers_for(config: &Config, own: bool, keeps_body: bool, token: Option<&str>) -> Result<HeaderMap, String> {
    let mut headers = HeaderMap::new();
    let value = |name: &str, text: &str| {
        HeaderValue::from_bytes(text.as_bytes()).map_err(|_| format!("El valor de la cabecera «{name}» no es válido: no puede tener saltos de línea"))
    };
    let name = |text: &str| HeaderName::from_bytes(text.as_bytes()).map_err(|_| format!("«{text}» no es un nombre de cabecera válido"));
    for (key, text) in config.headers.iter().map(Row::pair) {
        let header = name(key)?;
        let private = [AUTHORIZATION, PROXY_AUTHORIZATION, COOKIE].contains(&header) && !config.keep_auth;
        // El límite entre las partes de un multipart lo pone Flux.
        let of_body = header.as_str().starts_with("content-") && !keeps_body || header == CONTENT_TYPE && config.body_type == "multipart";
        if !of_body && (own || !private && header != HOST) {
            headers.append(header, value(key, &text)?);
        }
    }
    // Pedirlo comprimido no sirve con un trozo: se descomprimiría a medias.
    let encoding = if headers.contains_key(RANGE) { "identity" } else { "gzip, deflate, br" };
    let accept = if config.body_type == "graphql" { graphql::ACCEPT } else { "*/*" };
    let automatic = [(USER_AGENT, AGENT, config.send_user_agent), (ACCEPT, accept, true), (ACCEPT_ENCODING, encoding, config.send_accept_encoding)];
    for (header, text, _) in automatic.into_iter().filter(|(_, _, sent)| *sent) {
        headers.entry(header).or_insert(HeaderValue::from_static(text));
    }
    if own || config.keep_auth {
        match config.auth_type.as_str() {
            "basic" => {
                headers.insert(AUTHORIZATION, value("Authorization", &format!("Basic {}", basic(config)))?);
            }
            "bearer" | "oauth2" => {
                let token = token.unwrap_or(&config.token).trim();
                headers.insert(AUTHORIZATION, value("Authorization", &format!("Bearer {token}"))?);
            }
            "apiKey" if config.api_key_in != "query" => {
                headers.insert(name(config.api_key_name.trim())?, value(&config.api_key_name, &config.api_key_value)?);
            }
            _ => {}
        }
    }
    Ok(headers)
}

/// Las cookies escritas a mano (en su tabla o en una cabecera) van en lugar de las de la sesión, salvo
/// las que el servidor cambie por el camino.
fn cookies_for(
    config: &Config,
    own: bool,
    session: Option<&Jar>,
    url: &Url,
    received: &[Received],
    headers: &HeaderMap,
) -> Result<Option<HeaderValue>, String> {
    let of_session = session.and_then(|jar| jar.cookies(url));
    if !own {
        // Una cabecera que llega aquí es porque se pidió enviarla también a otros sitios.
        return Ok(of_session.filter(|_| !headers.contains_key(COOKIE)));
    }
    let in_header = headers.get_all(COOKIE).iter().map(|value| String::from_utf8_lossy(value.as_bytes()).into_owned());
    let in_table = config.cookies.iter().map(Row::pair).map(|(name, value)| format!("{name}={value}"));
    let written = in_header.chain(in_table).collect::<Vec<_>>().join("; ");
    if written.is_empty() {
        return Ok(of_session);
    }
    let of_session = of_session.as_ref().and_then(|c| c.to_str().ok()).unwrap_or_default();
    let named = |pair: &str| pair.split('=').next().unwrap_or_default().trim().to_string();
    let changed: Vec<_> = of_session.split("; ").filter(|pair| received.iter().any(|c| c.name == named(pair))).collect();
    let written = written.split(';').map(str::trim).filter(|pair| !pair.is_empty());
    let kept = written.filter(|pair| !changed.iter().any(|new| named(new) == named(pair)));
    HeaderValue::from_bytes(kept.chain(changed.iter().copied()).collect::<Vec<_>>().join("; ").as_bytes())
        .map(Some)
        .map_err(|_| "Las cookies no pueden tener saltos de línea".into())
}

fn keep_cookies(response: &Response, url: &Url, session: Option<&Jar>, received: &mut Vec<Received>) {
    let headers = response.headers().get_all(SET_COOKIE);
    for cookie in headers.iter().filter_map(|h| h.to_str().ok()) {
        let mut parts = cookie.split(';').map(|part| part.split_once('=').map(|(name, value)| (name.trim(), value.trim())));
        let Some((name, value)) = parts.next().flatten() else { continue };
        let domain = parts.flatten().find(|(key, _)| key.eq_ignore_ascii_case("domain")).map(|(_, domain)| domain.trim_start_matches('.'));
        let domain = domain.filter(|d| !d.is_empty()).or(url.host_str()).unwrap_or_default().to_string();
        received.retain(|c| c.name != name || c.domain != domain);
        received.push(Received { name: name.to_string(), value: value.to_string(), domain });
    }
    if let Some(session) = session {
        session.set_cookies(&mut headers.iter(), url);
    }
}

async fn with_body(request: RequestBuilder, config: &Config) -> Result<RequestBuilder, String> {
    let written = Some(config.content_type.trim()).filter(|t| !t.is_empty()).map(String::from);
    let (kind, content) = match config.body_type.as_str() {
        "json" => (JSON.to_string(), config.body.clone().into_bytes()),
        "graphql" => (JSON.to_string(), Value::Object(graphql::parts(config, false)?).to_string().into_bytes()),
        "text" => (written.unwrap_or("text/plain".into()), config.body.clone().into_bytes()),
        "form" => {
            let mut encoded = Url::parse("http://x").expect("URL fija");
            encoded.query_pairs_mut().extend_pairs(config.body_params.iter().map(Row::pair));
            (FORM.to_string(), encoded.query().unwrap_or_default().into())
        }
        "binary" => {
            let path = config.body_file.trim();
            (written.unwrap_or_else(|| mime_guess::from_path(path).first_or_octet_stream().to_string()), read_file(path).await?)
        }
        "multipart" => return Ok(request.multipart(multipart_form(&config.parts).await?)),
        _ => return Ok(request),
    };
    let written_by_user = config.headers.iter().any(|h| h.key.eq_ignore_ascii_case(CONTENT_TYPE.as_str()));
    let request = if written_by_user { request } else { request.header(CONTENT_TYPE, kind) };
    Ok(request.body(content))
}

/// shortcut: el archivo entero en memoria; si se envían de varios GB, leerlo a trozos.
pub async fn read_file(path: &str) -> Result<Vec<u8>, String> {
    tokio::fs::read(path).await.map_err(|e| format!("No se pudo leer el archivo «{path}»: {e}"))
}

async fn multipart_form(rows: &[Row]) -> Result<multipart::Form, String> {
    let mut form = multipart::Form::new();
    for row in rows {
        let (key, value) = row.pair();
        let part = if row.file {
            let name = std::path::Path::new(&value).file_name().unwrap_or_default().to_string_lossy().into_owned();
            let kind = mime_guess::from_path(&value).first_or_octet_stream();
            multipart::Part::bytes(read_file(&value).await?).file_name(name).mime_str(kind.as_ref()).map_err(|e| e.to_string())?
        } else {
            multipart::Part::text(value)
        };
        form = form.part(key.to_string(), part);
    }
    Ok(form)
}

fn answer_digest(response: &Response, config: &Config, method: &Method, url: &Url) -> Option<HeaderValue> {
    let uri = &url[url::Position::BeforePath..url::Position::AfterQuery];
    let who = AuthContext::new_with_method(&config.username, &config.password, uri, None::<&[u8]>, method.as_str().into());
    let challenges = response.headers().get_all(WWW_AUTHENTICATE).iter().filter_map(|h| h.to_str().ok());
    challenges
        .filter(|c| c.get(..7).is_some_and(|scheme| scheme.eq_ignore_ascii_case("digest ")))
        .find_map(|c| digest_auth::parse(c).ok()?.respond(&who).ok())
        .and_then(|answer| HeaderValue::from_str(&answer.to_header_string()).ok())
}

fn next_url(response: &Response, url: &Url) -> Option<Url> {
    if ![301, 302, 303, 307, 308].contains(&response.status().as_u16()) {
        return None;
    }
    let location = String::from_utf8_lossy(response.headers().get(LOCATION)?.as_bytes()).into_owned();
    url.join(&location).ok().filter(|next| ["http", "https"].contains(&next.scheme()))
}

/// Como los navegadores: a otro sitio solo se le dice de cuál se viene, porque la dirección puede llevar una
/// clave; y de una página segura a otra que no lo es, nada.
fn referer_of(url: &Url, next: &Url) -> Option<HeaderValue> {
    if url.scheme() == "https" && next.scheme() == "http" {
        return None;
    }
    if url.origin() != next.origin() {
        return HeaderValue::from_str(&format!("{}/", url.origin().ascii_serialization())).ok();
    }
    let mut referer = url.clone();
    let _ = referer.set_username("");
    let _ = referer.set_password(None);
    referer.set_fragment(None);
    HeaderValue::from_str(referer.as_str()).ok()
}

fn describe(request: &Request, config: &Config, certificate: Option<&Certificate>) -> Value {
    let mut headers = headers_of(request.headers());
    let key = if config.auth_type == "apiKey" { config.api_key_name.trim().to_ascii_lowercase() } else { String::new() };
    for (name, value) in &mut headers {
        if [AUTHORIZATION.as_str(), PROXY_AUTHORIZATION.as_str(), &key].contains(&name.as_str()) {
            *value = HIDDEN.to_string();
        }
    }
    let mut sent = json!({ "method": request.method().as_str(), "url": request.url().as_str(), "headers": headers });
    if let Some(certificate) = certificate.filter(|_| request.url().scheme() == "https") {
        sent["certificate"] = certificate.describe();
    }
    sent
}

/// El motivo de fondo: el primer nivel solo dice que falló la petición.
pub fn cause(error: &dyn Error) -> String {
    let mut current = error;
    while let Some(source) = current.source() {
        current = source;
    }
    current.to_string()
}

/// Busca en un error y en los que lo causaron. Un `io::Error` no enseña el que lleva dentro.
fn any_cause(error: &(dyn Error + 'static), found: &dyn Fn(&(dyn Error + 'static)) -> bool) -> bool {
    let inside = error.downcast_ref::<io::Error>().and_then(io::Error::get_ref);
    found(error) || inside.is_some_and(|e| any_cause(e, found)) || error.source().is_some_and(|e| any_cause(e, found))
}

/// ¿Falló al acordar el cifrado, antes de enviar nada?
fn refused_tls(error: &reqwest::Error) -> bool {
    let cut = |e: &(dyn Error + 'static)| {
        let kind = e.downcast_ref::<io::Error>().map(io::Error::kind);
        matches!(kind, Some(io::ErrorKind::UnexpectedEof | io::ErrorKind::ConnectionReset))
    };
    let secure = error.url().is_some_and(|url| url.scheme() == "https");
    secure && error.is_connect() && any_cause(error, &|e| e.is::<rustls::Error>() || cut(e))
}

/// Con lo que un servidor rechaza el certificado que se le presenta.
const REFUSED: [AlertDescription; 9] = [
    AlertDescription::CertificateRequired,
    AlertDescription::BadCertificate,
    AlertDescription::UnsupportedCertificate,
    AlertDescription::CertificateRevoked,
    AlertDescription::CertificateExpired,
    AlertDescription::CertificateUnknown,
    AlertDescription::UnknownCA,
    AlertDescription::DecryptError,
    AlertDescription::AccessDenied,
];

fn explain(error: &reqwest::Error, config: &Config, certificate: Option<&Certificate>, ctx: &ExecutionContext) -> Failure {
    let host = error.url().and_then(Url::host_str).unwrap_or(&config.url).to_string();
    let cause = ctx.redact(&cause(error));
    if error.is_builder() {
        return Failure::permanent(format!("La petición no es válida: {cause}"));
    }
    if error.is_timeout() {
        return format!("{host} no respondió en {} ms", config.timeout_ms).into();
    }
    if any_cause(error, &|e| matches!(e.downcast_ref(), Some(rustls::Error::InvalidCertificate(_)))) {
        return format!("El certificado de {host} no es de confianza ({cause}). Si es un servidor tuyo, activa «Ignorar errores SSL»").into();
    }
    let alerts = |all: &[AlertDescription]| any_cause(error, &|e| matches!(e.downcast_ref(), Some(rustls::Error::AlertReceived(a)) if all.contains(a)));
    match certificate {
        None if alerts(&[AlertDescription::CertificateRequired, AlertDescription::BadCertificate]) => {
            return format!("{host} pide un certificado de cliente: elígelo en Ajustes › Certificado de cliente").into();
        }
        Some(certificate) if alerts(&REFUSED) => {
            let expired = certificate.expired().map(|day| format!(". Caducó el {day}")).unwrap_or_default();
            return format!("{host} no aceptó el certificado «{}» ({cause}){expired}", certificate.file).into();
        }
        _ => {}
    }
    let hint = if certificate.is_none() && alerts(&[AlertDescription::HandshakeFailure]) {
        ". Puede que pida un certificado de cliente (Ajustes › Certificado de cliente)"
    } else if config.http_version == "http2" { ". Puede que no admita HTTP/2: prueba con la versión «Automática»" } else { "" };
    format!("No se pudo conectar con {host}: {cause}{hint}").into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn credentials_stay_in_the_same_site_and_never_lose_their_encryption() {
        let same = |a: &str, b: &str| same_site(&Url::parse(a).unwrap(), &Url::parse(b).unwrap());
        assert!(same("https://a.co/x", "https://a.co/y") && same("http://a.co", "https://a.co"));
        assert!(!same("https://a.co", "https://b.co") && !same("https://a.co", "https://a.co:8443"));
        assert!(!same("https://a.co:8443", "http://a.co:8443"));
    }
}
