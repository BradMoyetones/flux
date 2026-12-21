//! Envía, busca y ordena correos de Gmail.

use std::path::Path;
use std::sync::Arc;

use async_trait::async_trait;
use base64::alphabet::URL_SAFE;
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
use base64::Engine;
use chrono::{DateTime, Local, SecondsFormat};
use dom_query::Document;
use mail_builder::headers::address::Address;
use mail_builder::MessageBuilder;
use reqwest::header::CONTENT_TYPE;
use serde::Deserialize;
use serde_json::{json, Value};

use super::{account, emails, free_path, read, url};
use crate::engine::registry::{Call, Failure, NodePlugin, Output};
use crate::engine::spec::{Browse, Connector, Field, NodeSpec, GOOGLE};
use crate::services::google::{self, Google, Service, Session};

pub struct GmailPlugin(pub Arc<Google>);

pub(super) const API: &str = "https://gmail.googleapis.com/gmail/v1/users/me/messages";
/// Lo que admite Gmail por correo, contando que los adjuntos ocupan un tercio más al enviarse.
const MAX_ATTACHED: u64 = 25 * 1024 * 1024;
const MAX_FOUND: i64 = 100;

pub fn spec() -> NodeSpec {
    const WRITE: [&str; 2] = ["send", "reply"];
    const ONE: [&str; 3] = ["reply", "attachments", "organize"];
    NodeSpec {
        node_type: "gmail",
        label: "Gmail",
        description: "Envía, responde, busca y ordena correos de Gmail.",
        icon: "Mail",
        color: "#ea4335",
        category: GOOGLE,
        summary: &["action", "to", "subject", "query", "operation"],
        external: true,
        connector: Some(Connector { id: "gmail", account: "account" }),
        fields: vec![
            account("gmail-account"),
            Field::select(
                "action",
                "Acción",
                &[
                    ("send", "Enviar un correo"),
                    ("reply", "Responder a un correo"),
                    ("search", "Buscar correos"),
                    ("attachments", "Descargar adjuntos"),
                    ("organize", "Marcar o mover"),
                ],
            ),
            Field::text("messageId", "Correo")
                .required()
                .when("action", ONE)
                .example("{{gmail_1.messages.0.id}}")
                .help("El id de un correo que encontró otro nodo de Gmail."),
            Field::text("to", "Para").required().when("action", ["send"]).example("ana@empresa.com, luis@empresa.com"),
            Field::text("subject", "Asunto").required().when("action", ["send"]),
            Field::multiline("body", "Mensaje").required().when("action", WRITE),
            Field::toggle("html", "El mensaje es HTML", false).when("action", WRITE),
            Field::toggle("replyAll", "Responder a todos", false).when("action", ["reply"]),
            Field::multiline("attachments", "Archivos adjuntos")
                .when("action", WRITE)
                .example("C:\\informes\\ventas.pdf")
                .browse(Browse::Files)
                .help("La ruta de cada archivo, una por línea."),
            Field::text("cc", "Con copia a").when("action", WRITE).section("Copias"),
            Field::text("bcc", "Con copia oculta a").when("action", WRITE),
            Field::text("query", "Buscar")
                .when("action", ["search"])
                .example("from:banco is:unread newer_than:1d")
                .help("Se escribe como en el buscador de Gmail. Vacío, los últimos que llegaron."),
            Field::number("limit", "Máximo", 10).when("action", ["search"]).help("Hasta 100, del más nuevo al más antiguo."),
            Field::text("folder", "Guardar en la carpeta").required().when("action", ["attachments"]).example("C:\\facturas").browse(Browse::Folder),
            Field::select(
                "operation",
                "Qué hacer",
                &[
                    ("read", "Marcar como leído"),
                    ("unread", "Marcar como no leído"),
                    ("star", "Destacar"),
                    ("archive", "Archivar"),
                    ("trash", "Mover a la papelera"),
                ],
            )
            .when("action", ["organize"]),
        ],
        ..Default::default()
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
enum Action {
    Send {
        to: String,
        subject: String,
        #[serde(flatten)]
        letter: Letter,
    },
    #[serde(rename_all = "camelCase")]
    Reply {
        message_id: String,
        reply_all: bool,
        #[serde(flatten)]
        letter: Letter,
    },
    Search {
        query: String,
        limit: i64,
    },
    #[serde(rename_all = "camelCase")]
    Attachments {
        message_id: String,
        folder: String,
    },
    #[serde(rename_all = "camelCase")]
    Organize {
        message_id: String,
        operation: String,
    },
}

#[derive(Deserialize)]
struct Letter {
    body: String,
    html: bool,
    attachments: String,
    cc: String,
    bcc: String,
}

#[async_trait]
impl NodePlugin for GmailPlugin {
    fn spec(&self) -> NodeSpec {
        spec()
    }

    fn acts(&self, config: &Value) -> bool {
        !["search", "attachments"].iter().any(|reads| config["action"] == *reads)
    }

    async fn execute(&self, Call { config, .. }: Call<'_>) -> Result<Output, Failure> {
        let gmail = self.0.session(config["account"].as_str().unwrap_or_default(), Service::Gmail).map_err(Failure::permanent)?;
        let done = match read(config)? {
            Action::Send { to, subject, letter } => {
                let mail = letter.write().await?.to(addresses(emails(&to)?)).subject(subject);
                send(&gmail, mail, json!({})).await?
            }
            Action::Reply { message_id, reply_all, letter } => reply(&gmail, &message_id, reply_all, letter).await?,
            Action::Search { query, limit } => search(&gmail, &query, limit).await?,
            Action::Attachments { message_id, folder } => download(&gmail, &message_id, &folder).await?,
            Action::Organize { message_id, operation } => {
                let (add, remove, path) = match operation.as_str() {
                    "unread" => (json!(["UNREAD"]), json!([]), "modify"),
                    "star" => (json!(["STARRED"]), json!([]), "modify"),
                    "archive" => (json!([]), json!(["INBOX"]), "modify"),
                    "trash" => (Value::Null, Value::Null, "trash"),
                    _ => (json!([]), json!(["UNREAD"]), "modify"),
                };
                let changed = gmail.post(&url(API, &[&message_id, path]), &[], &json!({ "addLabelIds": add, "removeLabelIds": remove })).await?;
                json!({ "id": changed["id"] })
            }
        };
        Ok(done.into())
    }
}

impl Letter {
    /// El correo, a falta de a quién y de qué.
    async fn write(self) -> Result<MessageBuilder<'static>, Failure> {
        let mut mail = MessageBuilder::new();
        for (text, copy) in [(&self.cc, MessageBuilder::cc as fn(_, Address<'static>) -> _), (&self.bcc, MessageBuilder::bcc)] {
            let people = emails(text)?;
            if !people.is_empty() {
                mail = copy(mail, addresses(people));
            }
        }
        mail = if self.html { mail.html_body(self.body) } else { mail.text_body(self.body) };

        let mut size = 0;
        for path in self.attachments.lines().map(str::trim).filter(|line| !line.is_empty()) {
            let lost = |e| Failure::permanent(format!("No se pudo adjuntar «{path}»: {e}"));
            size += tokio::fs::metadata(path).await.map_err(lost)?.len();
            if size > MAX_ATTACHED {
                return Err(Failure::permanent("Los adjuntos pasan de 25 MB, que es lo que admite Gmail. Súbelos a Drive y manda el enlace"));
            }
            let content = tokio::fs::read(path).await.map_err(lost)?;
            let name = Path::new(path).file_name().unwrap_or_default().to_string_lossy().into_owned();
            let mime = mime_guess::from_path(path).first_or_octet_stream().to_string();
            mail = mail.attachment(mime, name, content);
        }
        Ok(mail)
    }
}

fn addresses(people: Vec<(String, String)>) -> Address<'static> {
    let one = |(name, email): (String, String)| if name.is_empty() { Address::from(email) } else { Address::from((name, email)) };
    Address::new_list(people.into_iter().map(one).collect())
}

async fn send(gmail: &Session<'_>, mail: MessageBuilder<'_>, data: Value) -> Result<Value, Failure> {
    const UPLOAD: &str = "https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send";
    let raw = mail.write_to_vec().map_err(|e| Failure::permanent(format!("No se pudo escribir el correo: {e}")))?;
    let (kind, body) = google::related(&data, "message/rfc822", &raw);
    let sent = gmail.send(|http| Ok(http.post(google::at(UPLOAD)).query(&[("uploadType", "multipart")]).header(CONTENT_TYPE, &kind).body(body.clone()))).await?;
    let sent = google::read(sent).await?;
    Ok(json!({ "id": sent["id"], "threadId": sent["threadId"] }))
}

async fn reply(gmail: &Session<'_>, id: &str, all: bool, letter: Letter) -> Result<Value, Failure> {
    let original = gmail.get(&url(API, &[id]), &[("format", "metadata")]).await?;
    let me = gmail.email();
    let people = |name: &str| emails(header(&original, name)).unwrap_or_default().into_iter().filter(|(_, email)| !email.eq_ignore_ascii_case(me)).collect::<Vec<_>>();

    let answer_to = if header(&original, "Reply-To").is_empty() { "From" } else { "Reply-To" };
    let mut to = people(answer_to);
    if all {
        to.extend(people("To"));
        to.extend(people("Cc"));
    }
    if to.is_empty() {
        // Un correo que se mandó uno mismo, o que mandó esta cuenta: se contesta a quien lo recibió.
        to = people("To");
    }
    if to.is_empty() {
        return Err(Failure::permanent("Ese correo no tiene a quién responder"));
    }

    let subject = header(&original, "Subject");
    let subject = if subject.to_lowercase().starts_with("re:") { subject.to_string() } else { format!("Re: {subject}") };
    // Sin estas cabeceras, el programa de quien lo recibe no lo junta con la conversación.
    let ids = |text: &str| text.split_whitespace().map(|id| id.trim_matches(['<', '>']).to_string()).collect::<Vec<_>>();
    let answered = ids(header(&original, "Message-ID"));
    let chain = [ids(header(&original, "References")), answered.clone()].concat();

    let mail = letter.write().await?.to(addresses(to)).subject(subject).in_reply_to(answered).references(chain);
    send(gmail, mail, json!({ "threadId": original["threadId"] })).await
}

// shortcut: los pide de uno en uno, unos 10 por segundo; con el `batch` de Gmail si se quedan cortos 100.
async fn search(gmail: &Session<'_>, query: &str, limit: i64) -> Result<Value, Failure> {
    let limit = limit.clamp(1, MAX_FOUND).to_string();
    let query = if query.trim().is_empty() { "in:inbox" } else { query.trim() };
    let found = gmail.get(API, &[("q", query), ("maxResults", &limit)]).await?;
    let mut messages = Vec::new();
    for id in found["messages"].as_array().into_iter().flatten().filter_map(|m| m["id"].as_str()) {
        messages.push(describe(&gmail.get(&url(API, &[id]), &[("format", "full")]).await?));
    }
    Ok(json!({ "count": messages.len(), "messages": messages }))
}

async fn download(gmail: &Session<'_>, id: &str, folder: &str) -> Result<Value, Failure> {
    let message = gmail.get(&url(API, &[id]), &[("format", "full")]).await?;
    let mut files = Vec::new();
    for part in parts(&message["payload"]).into_iter().filter(|p| is_attached(p)) {
        let name = part["filename"].as_str().unwrap_or_default();
        let content = match part["body"]["attachmentId"].as_str() {
            Some(attachment) => gmail.get(&url(API, &[id, "attachments", attachment]), &[]).await?,
            None => part["body"].clone(),
        };
        let path = free_path(folder, name)?;
        tokio::fs::write(&path, decode(&content)).await.map_err(|e| Failure::permanent(format!("No se pudo guardar «{name}»: {e}")))?;
        files.push(json!(path.to_string_lossy()));
    }
    Ok(json!({ "count": files.len(), "files": files }))
}

/// Lo que recibe el flujo de un correo.
pub(super) fn describe(message: &Value) -> Value {
    let from = emails(header(message, "From")).unwrap_or_default().into_iter().next();
    let (name, email) = from.unwrap_or_else(|| (String::new(), header(message, "From").to_string()));
    let sent = message["internalDate"].as_str().and_then(|ms| ms.parse().ok()).and_then(DateTime::from_timestamp_millis);
    let labels = message["labelIds"].as_array();
    let parts = parts(&message["payload"]);
    json!({
        "id": message["id"],
        "threadId": message["threadId"],
        "from": email,
        "fromName": name,
        "to": header(message, "To"),
        "subject": header(message, "Subject"),
        "date": sent.map(|date| date.with_timezone(&Local).to_rfc3339_opts(SecondsFormat::Secs, false)),
        "text": text(&parts),
        "unread": labels.is_some_and(|labels| labels.contains(&json!("UNREAD"))),
        "attachments": parts.iter().filter(|p| is_attached(p)).map(|p| &p["filename"]).collect::<Vec<_>>(),
        "link": format!("https://mail.google.com/mail/u/0/#all/{}", message["id"].as_str().unwrap_or_default()),
    })
}

fn header<'a>(message: &'a Value, name: &str) -> &'a str {
    let headers = message["payload"]["headers"].as_array().into_iter().flatten();
    let mut named = headers.filter(|h| h["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case(name)));
    named.next().and_then(|h| h["value"].as_str()).unwrap_or_default()
}

/// Un correo son partes dentro de partes.
fn parts(part: &Value) -> Vec<&Value> {
    let inside = part["parts"].as_array().into_iter().flatten().flat_map(parts);
    std::iter::once(part).chain(inside).collect()
}

fn is_attached(part: &Value) -> bool {
    part["filename"].as_str().is_some_and(|name| !name.is_empty())
}

/// Lo escrito en el correo, sin el diseño si solo viene como página.
fn text(parts: &[&Value]) -> String {
    let of = |mime: &str| parts.iter().find(|p| p["mimeType"] == mime && !is_attached(p)).map(|p| String::from_utf8_lossy(&decode(&p["body"])).into_owned());
    let plain = of("text/plain").filter(|text| !text.trim().is_empty());
    let text = plain.unwrap_or_else(|| {
        let page = Document::from(of("text/html").unwrap_or_default());
        page.select("style, script, head").remove();
        page.formatted_text().to_string()
    });
    text.replace("\r\n", "\n").trim().to_string()
}

fn decode(body: &Value) -> Vec<u8> {
    const ANY_PADDING: GeneralPurposeConfig = GeneralPurposeConfig::new().with_decode_padding_mode(DecodePaddingMode::Indifferent);
    GeneralPurpose::new(&URL_SAFE, ANY_PADDING).decode(body["data"].as_str().unwrap_or_default()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use base64::engine::general_purpose::URL_SAFE as WITH_PADDING;

    use super::*;

    fn part(mime: &str, filename: &str, content: &str) -> Value {
        json!({ "mimeType": mime, "filename": filename, "body": { "data": WITH_PADDING.encode(content) } })
    }

    #[test]
    fn a_message_is_read_whatever_its_shape() {
        let headers = json!([{ "name": "from", "value": "\"Banco, S.A.\" <avisos@banco.com>" }, { "name": "Subject", "value": "Pago" }]);
        let html = part("text/html", "", "<head><title>No</title></head><style>p{}</style><p>Hola <b>Ana</b></p><p>Debes 5</p>");
        let message = json!({
            "id": "m1", "internalDate": "1760000000000", "labelIds": ["UNREAD"],
            "payload": { "mimeType": "multipart/mixed", "headers": headers, "parts": [{ "mimeType": "multipart/alternative", "parts": [html] }, part("text/plain", "nota.txt", "adjunto")] },
        });
        let read = describe(&message);
        assert_eq!((&read["from"], &read["fromName"], &read["subject"]), (&json!("avisos@banco.com"), &json!("Banco, S.A."), &json!("Pago")));
        assert_eq!((&read["unread"], &read["attachments"]), (&json!(true), &json!(["nota.txt"])));
        let text = read["text"].as_str().unwrap();
        assert!(text.starts_with("Hola Ana") && text.ends_with("Debes 5") && !text.contains("No"), "{text}");
        assert!(read["date"].as_str().unwrap().starts_with("2025-10-"));
    }

    #[tokio::test]
    async fn a_letter_carries_its_accents_copies_and_files() {
        let file = std::env::temp_dir().join(format!("flux-{}.csv", uuid::Uuid::new_v4()));
        std::fs::write(&file, "a,b").unwrap();
        let letter = |attachments: String| Letter { body: "¿Qué tal?".into(), html: false, attachments, cc: "Luis <luis@x.com>".into(), bcc: String::new() };
        let mail = letter(file.to_string_lossy().into_owned()).write().await.ok().unwrap();
        let mail = mail.to(addresses(emails("ana@x.com").ok().unwrap())).subject("Informe de añó").in_reply_to(vec!["1@x".to_string()]).write_to_string().unwrap();
        std::fs::remove_file(&file).unwrap();
        for expected in ["To: <ana@x.com>", "Cc: \"Luis\" <luis@x.com>", "Subject: =?utf-8?", "text/csv", "In-Reply-To: <1@x>"] {
            assert!(mail.contains(expected), "{expected}\n{mail}");
        }
        assert!(!mail.contains("Bcc"));
        assert!(letter("C:/no/existe.pdf".into()).write().await.is_err());
    }
}
