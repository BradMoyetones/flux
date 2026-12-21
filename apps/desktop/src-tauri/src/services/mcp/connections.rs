//! Los servidores MCP que la persona conectó, por su nombre. Lo que dan para entrar va en el llavero,
//! en un elemento por servidor.

use std::collections::HashMap;
use std::sync::Arc;

use reqwest::Url;
use rmcp::model::Tool;
use rmcp::transport::auth::{AuthError, AuthorizationManager};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Manager};

use super::login::{self, Store};
use super::{Server, REJECTED};
use crate::errors::AppError;
use crate::services::browser::Attempt;
use crate::services::notifications::notify_session_disconnect;
use crate::services::scripts::{self, split_command, MCP};
use crate::state::{AppState, McpAccess, McpPermission, McpServer};
use crate::storage::config::ConfigService;
use crate::storage::secrets::Secrets;

const KEY: &str = "key";
const AUTHORIZATION: &str = "Authorization";

pub struct Connections {
    app: AppHandle,
    config: Arc<ConfigService>,
    /// Los que entraron con una cuenta, con su token.
    logins: tokio::sync::Mutex<HashMap<String, AuthorizationManager>>,
    attempt: Attempt,
}

#[derive(Deserialize)]
pub struct NewServer {
    name: String,
    #[serde(default)]
    url: String,
    /// Dónde va la clave. Vacío, en `Authorization`.
    #[serde(default)]
    header: String,
    #[serde(default)]
    key: String,
    /// Si no está vacía, se lanza en este equipo con esta orden, y `url`, `header` y `key` no cuentan.
    #[serde(default)]
    command: String,
    #[serde(default)]
    env: Vec<EnvVar>,
}

#[derive(Deserialize)]
pub struct EnvVar {
    key: String,
    value: String,
}

/// Una herramienta y lo que la persona decidió sobre ella.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Known {
    pub name: String,
    pub description: String,
    #[serde(skip)]
    pub input: Value,
    /// Puede cambiar algo. Lo dice el propio servidor: vale porque es uno que la persona eligió.
    pub acts: bool,
    pub permission: Option<McpPermission>,
}

impl Known {
    fn new(tool: Tool, server: &McpServer) -> Self {
        Self {
            description: tool.description.clone().unwrap_or_default().into_owned(),
            input: Value::Object((*tool.input_schema).clone()),
            acts: changes(&tool),
            permission: server.tools.get(tool.name.as_ref()).copied(),
            name: tool.name.into_owned(),
        }
    }

    /// ¿Un agente tiene que pedir permiso para usarla?
    pub fn asks(&self) -> bool {
        self.permission.map_or(self.acts, |permission| permission != McpPermission::Allow)
    }
}

/// Si el servidor no dice que solo lee, puede cambiar algo.
pub fn changes(tool: &Tool) -> bool {
    tool.annotations.as_ref().and_then(|a| a.read_only_hint) != Some(true)
}

impl Connections {
    pub fn new(app: AppHandle, config: Arc<ConfigService>) -> Self {
        Self { app, config, logins: Default::default(), attempt: Default::default() }
    }

    /// Comprueba que responde y lo guarda. Si pide una cuenta y no hay clave, abre el navegador.
    /// Con el nombre y la dirección de uno que ya está, lo vuelve a conectar.
    pub async fn connect(self: &Arc<Self>, new: NewServer) -> Result<(), AppError> {
        let own = Arc::clone(self);
        self.attempt.run(async move { own.reach(new).await }).await
    }

    pub fn cancel(&self) {
        self.attempt.cancel();
    }

    async fn reach(&self, new: NewServer) -> Result<(), AppError> {
        let (name, url, key) = (new.name.trim(), new.url.trim(), new.key.trim());
        if name.is_empty() || name.chars().count() > 60 || name.contains(char::is_control) {
            return Err(AppError::InvalidConfig("Escribe un nombre corto para el servidor".into()));
        }
        if !new.command.trim().is_empty() {
            return self.launched(name, new.command.trim(), new.env).await;
        }
        if !Url::parse(url).is_ok_and(|url| ["http", "https"].contains(&url.scheme())) {
            return Err(AppError::InvalidConfig("La dirección debe empezar por https://, o por http:// si está en este equipo".into()));
        }
        let before = self.find(name);
        if before.as_ref().is_some_and(|before| before.url != url) {
            return Err(AppError::InvalidConfig(format!("Ya hay un servidor «{name}». Ponle otro nombre")));
        }

        let header = if new.header.trim().is_empty() { AUTHORIZATION } else { new.header.trim() };
        let server = |headers| Server::Http { url: url.into(), headers };
        let access = if !key.is_empty() {
            server(vec![(header.into(), sent(header, key))]).tools().await.map_err(AppError::Connection)?;
            self.secrets(name).update(|secrets| {
                secrets.clear();
                secrets.insert(KEY.into(), key.into());
                Ok(())
            })?;
            McpAccess::Key
        } else {
            match server(vec![]).tools().await {
                Ok(_) => McpAccess::Open,
                Err(reason) if reason.contains(REJECTED) => {
                    let entered = self.enter(name, url).await;
                    if entered.is_err() && before.is_none() {
                        self.secrets(name).wipe()?;
                    }
                    entered.map_err(AppError::Connection)?;
                    McpAccess::Login
                }
                Err(reason) => return Err(AppError::Connection(reason)),
            }
        };
        let tools = before.map(|before| before.tools).unwrap_or_default();
        let header = if access == McpAccess::Key { header.to_string() } else { String::new() };
        self.change(|servers| {
            servers.retain(|s| s.name != name);
            servers.push(McpServer { name: name.into(), url: url.into(), access, header, tools, expired: false, command: String::new(), env: vec![] });
            servers.sort_by_key(|s| s.name.to_lowercase());
        })
    }

    /// Uno que se lanza en este equipo. Conectarlo es dar permiso a esa orden: si cambia fuera de
    /// Flux (en el archivo de ajustes), no se lanza hasta volver a conectarlo.
    async fn launched(&self, name: &str, command: &str, env: Vec<EnvVar>) -> Result<(), AppError> {
        let line = split_command(command).map_err(AppError::InvalidConfig)?;
        let before = self.find(name);
        if before.as_ref().is_some_and(|before| before.command != command) {
            return Err(AppError::InvalidConfig(format!("Ya hay un servidor «{name}». Ponle otro nombre")));
        }
        let mut vars = Vec::new();
        for EnvVar { key, value } in env {
            let key = key.trim().to_string();
            if key.is_empty() {
                continue;
            }
            if key.contains(['=', '\0']) || key.contains(char::is_whitespace) {
                return Err(AppError::InvalidConfig(format!("«{key}» no vale como nombre de variable")));
            }
            vars.push((key, value));
        }
        Server::Command { line, env: vars.clone() }.tools().await.map_err(AppError::Connection)?;
        self.secrets(name).update(|secrets| {
            secrets.clear();
            secrets.extend(vars.iter().map(|(key, value)| (env_key(key), value.clone())));
            Ok(())
        })?;
        self.db().allow_script(&fingerprint(command))?;
        let tools = before.map(|before| before.tools).unwrap_or_default();
        let names = vars.into_iter().map(|(key, _)| key).collect();
        self.change(|servers| {
            servers.retain(|s| s.name != name);
            let access = McpAccess::Command;
            servers.push(McpServer { name: name.into(), url: String::new(), access, header: String::new(), tools, expired: false, command: command.into(), env: names });
            servers.sort_by_key(|s| s.name.to_lowercase());
        })
    }

    fn db(&self) -> Arc<crate::storage::db::Db> {
        Arc::clone(&self.app.state::<Arc<AppState>>().db)
    }

    async fn enter(&self, name: &str, url: &str) -> Result<(), String> {
        let manager = login::ask(&self.app, url, Store::new(self.secrets(name))).await?;
        let token = manager.get_access_token().await.map_err(|e| login::explain(&e))?;
        Server::Http { url: url.into(), headers: vec![bearer(&token)] }.tools().await?;
        self.logins.lock().await.insert(name.into(), manager);
        Ok(())
    }

    pub async fn remove(&self, name: &str) -> Result<(), AppError> {
        self.secrets(name).wipe()?;
        self.logins.lock().await.remove(name);
        self.change(|servers| servers.retain(|s| s.name != name))
    }

    /// `None`: lo que diga el servidor.
    pub fn allow(&self, name: &str, tool: &str, permission: Option<McpPermission>) -> Result<(), AppError> {
        self.change(|servers| {
            for server in servers.iter_mut().filter(|s| s.name == name) {
                match permission {
                    Some(permission) => server.tools.insert(tool.into(), permission),
                    None => server.tools.remove(tool),
                };
            }
        })
    }

    /// Borra del llavero lo de todos.
    pub fn forget(&self) -> Result<(), AppError> {
        self.config.read(|c| c.mcp.clone()).iter().try_for_each(|server| self.secrets(&server.name).wipe())
    }

    pub async fn tools(&self, name: &str) -> Result<Vec<Known>, String> {
        let (server, reachable) = self.server(name).await?;
        let tools = self.checked(name, reachable.tools().await)?;
        Ok(tools.into_iter().map(|tool| Known::new(tool, &server)).collect())
    }

    pub async fn call(&self, name: &str, tool: &str, arguments: Map<String, Value>) -> Result<Value, String> {
        let (server, reachable) = self.server(name).await?;
        if server.tools.get(tool) == Some(&McpPermission::Block) {
            return Err(format!("Bloqueaste «{tool}» en Ajustes › Conexiones › Servidor MCP"));
        }
        self.checked(name, reachable.call(tool, arguments).await)
    }

    async fn server(&self, name: &str) -> Result<(McpServer, Server), String> {
        if name.is_empty() {
            return Err("Elige un servidor. Si no hay ninguno, conéctalo en Ajustes › Conexiones".into());
        }
        let server = self.find(name).ok_or_else(|| format!("«{name}» no está conectado a Flux en este equipo. Conéctalo en Ajustes › Conexiones"))?;
        if server.expired {
            return Err(closed(name));
        }
        let headers = match server.access {
            McpAccess::Command => return Ok((server.clone(), self.command(&server)?)),
            McpAccess::Open => vec![],
            McpAccess::Key => {
                let key = self.secrets(name).get(KEY).map_err(|e| e.to_string())?.ok_or_else(|| closed(name))?;
                vec![(server.header.clone(), sent(&server.header, &key))]
            }
            McpAccess::Login => vec![bearer(&self.token(&server).await?)],
        };
        let reachable = Server::Http { url: server.url.clone(), headers };
        Ok((server, reachable))
    }

    fn command(&self, server: &McpServer) -> Result<Server, String> {
        let name = &server.name;
        if !self.db().script_allowed(&fingerprint(&server.command)).map_err(|e| e.to_string())? {
            return Err(format!("La orden de «{name}» cambió fuera de Flux. Para permitirla, conéctalo de nuevo en Ajustes › Conexiones"));
        }
        let secrets = self.secrets(name);
        let env = server
            .env
            .iter()
            .map(|key| Ok((key.clone(), secrets.get(&env_key(key)).map_err(|e| e.to_string())?.unwrap_or_default())))
            .collect::<Result<_, String>>()?;
        Ok(Server::Command { line: split_command(&server.command)?, env })
    }

    async fn token(&self, server: &McpServer) -> Result<String, String> {
        // Se queda cerrado mientras se renueva: varios nodos a la vez piden uno solo.
        let mut logins = self.logins.lock().await;
        if !logins.contains_key(&server.name) {
            let resumed = login::resume(&server.url, Store::new(self.secrets(&server.name))).await?;
            let Some(manager) = resumed else { return Err(self.expire(&server.name)) };
            logins.insert(server.name.clone(), manager);
        }
        match logins[&server.name].get_access_token().await {
            Ok(token) => Ok(token),
            Err(AuthError::AuthorizationRequired) => {
                logins.remove(&server.name);
                Err(self.expire(&server.name))
            }
            Err(e) => Err(login::explain(&e)),
        }
    }

    fn checked<T>(&self, name: &str, result: Result<T, String>) -> Result<T, String> {
        result.map_err(|reason| if reason.contains(REJECTED) { self.expire(name) } else { reason })
    }

    /// El servidor ya no acepta lo que había. Devuelve qué contarle a la persona.
    fn expire(&self, name: &str) -> String {
        let marked = self.change(|servers| servers.iter_mut().filter(|s| s.name == name).for_each(|s| s.expired = true));
        if let Err(e) = marked {
            return e.to_string();
        }
        if let Err(e) = notify_session_disconnect(&self.app, "mcp", "Servidor MCP", name, &closed(name)) {
            tracing::warn!("No se pudo avisar de que un servidor MCP cerró la sesión: {e}");
        }
        closed(name)
    }

    fn find(&self, name: &str) -> Option<McpServer> {
        self.config.read(|c| c.mcp.iter().find(|s| s.name == name).cloned())
    }

    fn secrets(&self, name: &str) -> Secrets {
        Secrets::in_keychain(&self.app.config().identifier, &format!("mcp {name}"))
    }

    fn change(&self, change: impl FnOnce(&mut Vec<McpServer>)) -> Result<(), AppError> {
        self.config.update(&self.app, |c| change(&mut c.mcp))
    }
}

fn env_key(key: &str) -> String {
    format!("env:{key}")
}

fn fingerprint(command: &str) -> String {
    scripts::fingerprint(MCP, &json!({ "command": command })).expect("MCP es un tipo que se ejecuta")
}

fn closed(name: &str) -> String {
    format!("«{name}» ya no acepta la clave o el permiso que tenía. Vuelve a conectarlo en Ajustes › Conexiones")
}

fn bearer(token: &str) -> (String, String) {
    (AUTHORIZATION.into(), format!("Bearer {token}"))
}

/// Casi todos esperan `Bearer` delante, y casi nadie lo pega.
fn sent(header: &str, key: &str) -> String {
    if header.eq_ignore_ascii_case(AUTHORIZATION) && !key.contains(' ') { format!("Bearer {key}") } else { key.into() }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn what_the_person_decides_about_a_tool_wins_over_the_server() {
        let server = |permission: Value| serde_json::from_value::<McpServer>(json!({ "name": "a", "url": "", "access": "open", "tools": { "t": permission } })).unwrap();
        let tool = |reads: bool| serde_json::from_value::<Tool>(json!({ "name": "t", "inputSchema": {}, "annotations": { "readOnlyHint": reads } })).unwrap();
        let asks = |reads, permission: &str| Known::new(tool(reads), &server(json!(permission))).asks();
        assert!(!asks(false, "allow") && asks(true, "ask"));
        let untouched: McpServer = serde_json::from_value(json!({ "name": "a", "url": "", "access": "open" })).unwrap();
        assert!(Known::new(tool(false), &untouched).asks() && !Known::new(tool(true), &untouched).asks());
    }

    #[test]
    fn a_key_is_sent_the_way_servers_expect_it() {
        assert_eq!(sent("authorization", "abc"), "Bearer abc");
        assert_eq!(sent("Authorization", "Basic abc"), "Basic abc");
        assert_eq!(sent("X-Api-Key", "abc"), "abc");
    }
}
