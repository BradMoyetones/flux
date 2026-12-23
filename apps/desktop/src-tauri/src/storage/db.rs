//! Base de datos local (SQLite) de Flux.
//!
//! Qué vive aquí (y qué NO):
//!  - SÍ: el índice de workflows (caché reconstruible del filesystem), el historial de
//!    ejecuciones (runs / node_runs) y las conversaciones con el asistente de IA (ai_chats).
//!  - NO: la definición de los workflows (siguen siendo archivos `.flux`, fuente de verdad)
//!    ni la configuración del usuario (`ConfigService`).
//!
//! El esquema se versiona con `PRAGMA user_version`; para cambiarlo, añade una entrada a
//! `MIGRATIONS` (nunca edites una existente).

use std::path::Path;
use std::sync::Mutex;

use chrono::{DateTime, Duration, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::engine::run::{NodeReport, Round};
use crate::errors::AppError;
use crate::storage::file_scanner::FluxEntry;

const MIGRATIONS: &[&str] = &[
    // v1
    "
    CREATE TABLE meta (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );

    CREATE TABLE workflows (
        path      TEXT PRIMARY KEY,
        name      TEXT NOT NULL,
        workspace TEXT NOT NULL
    );
    CREATE INDEX idx_workflows_workspace ON workflows(workspace);

    CREATE TABLE runs (
        id            TEXT PRIMARY KEY,
        workflow_id   TEXT NOT NULL,
        workflow_name TEXT NOT NULL,
        workflow_path TEXT,
        trigger       TEXT NOT NULL,
        status        TEXT NOT NULL,
        started_at    TEXT NOT NULL,
        finished_at   TEXT,
        error         TEXT
    );
    CREATE INDEX idx_runs_workflow ON runs(workflow_id, started_at DESC);
    CREATE INDEX idx_runs_started  ON runs(started_at DESC);

    CREATE TABLE node_runs (
        run_id      TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        node_id     TEXT NOT NULL,
        status      TEXT NOT NULL,
        started_at  TEXT,
        finished_at TEXT,
        error       TEXT,
        PRIMARY KEY (run_id, node_id)
    );
    ",
    // v2: qué recibió y qué devolvió cada nodo (JSON, sin secretos y recortado).
    "
    ALTER TABLE node_runs ADD COLUMN label  TEXT NOT NULL DEFAULT '';
    ALTER TABLE node_runs ADD COLUMN input  TEXT;
    ALTER TABLE node_runs ADD COLUMN output TEXT;
    ",
    // v3: las conversaciones con el asistente, por flujo. `items` es lo que se ve; `memory`, lo
    // que recuerda el modelo para seguir (JSON que solo entiende la interfaz).
    "
    CREATE TABLE ai_chats (
        id          TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        title       TEXT NOT NULL,
        items       TEXT NOT NULL,
        memory      TEXT,
        updated_at  TEXT NOT NULL
    );
    CREATE INDEX idx_ai_chats_workflow ON ai_chats(workflow_id, updated_at DESC);
    ",
    // v4: lo que pasó en cada vuelta de los nodos que se repiten. `round` es «2» o, en una
    // repetición dentro de otra, «2.0». En `node_runs` queda el nodo en conjunto.
    "
    CREATE TABLE node_rounds (
        run_id      TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        node_id     TEXT NOT NULL,
        round       TEXT NOT NULL,
        status      TEXT NOT NULL,
        started_at  TEXT,
        finished_at TEXT,
        error       TEXT,
        input       TEXT,
        output      TEXT,
        PRIMARY KEY (run_id, node_id, round)
    );
    ",
    // v5: el código que la persona dejó ejecutar en este equipo, por su huella.
    "
    CREATE TABLE script_permissions (
        hash       TEXT PRIMARY KEY,
        allowed_at TEXT NOT NULL
    );
    ",
];

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunRecord {
    pub id: String,
    pub workflow_id: String,
    pub workflow_name: String,
    pub workflow_path: Option<String>,
    /// "manual" | "cron" | …
    pub trigger: String,
    /// "running" | "success" | "error" | "cancelled" | "interrupted"
    pub status: String,
    pub started_at: String,
    pub finished_at: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NodeRunRecord {
    pub node_id: String,
    /// Como se llamaba el nodo entonces. Vacío en ejecuciones anteriores a guardarlo.
    pub label: String,
    pub status: String,
    pub started_at: Option<String>,
    pub finished_at: Option<String>,
    pub error: Option<String>,
    pub input: Option<Value>,
    pub output: Option<Value>,
}

/// Una vuelta de un nodo que se repite.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NodeRoundRecord {
    /// La posición en cada repetición que lo contiene, de fuera a dentro y desde 0.
    pub round: Round,
    pub status: String,
    pub started_at: Option<String>,
    pub finished_at: Option<String>,
    pub error: Option<String>,
    pub input: Option<Value>,
    pub output: Option<Value>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunDetail {
    #[serde(flatten)]
    pub run: RunRecord,
    pub nodes: Vec<NodeRunRecord>,
}

/// Una conversación de la lista, sin su contenido.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AiChatSummary {
    pub id: String,
    pub title: String,
    pub updated_at: String,
}

/// Una conversación entera, tal como la guarda la interfaz.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AiChat {
    pub id: String,
    pub workflow_id: String,
    pub title: String,
    pub items: Value,
    pub memory: Option<Value>,
}

/// Un flujo del índice con lo que muestra Inicio.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowSummary {
    pub name: String,
    pub path: String,
    pub workspace: String,
    pub last_status: Option<String>,
    pub last_run: Option<String>,
    /// Empieza solo: tiene un horario activo o vigila una carpeta. Como `next_run`, lo sabe el
    /// programador, no la base de datos.
    pub active: bool,
    pub next_run: Option<DateTime<Utc>>,
}

pub struct Db {
    conn: Mutex<Connection>,
}

fn now() -> String {
    Utc::now().to_rfc3339()
}

fn is_terminal(status: &str) -> bool {
    matches!(status, "success" | "error" | "cancelled" | "skipped")
}

impl Db {
    pub fn open(app: &AppHandle) -> Result<Self, AppError> {
        let dir = app
            .path()
            .app_data_dir()
            .map_err(|e| AppError::Storage(format!("app_data_dir: {e}")))?;
        std::fs::create_dir_all(&dir)?;
        Self::open_at(&dir.join("flux.db"))
    }

    pub fn open_at(path: &Path) -> Result<Self, AppError> {
        let conn = Connection::open(path)?;
        // WAL: lecturas no bloquean escrituras y un crash no corrompe la base.
        conn.pragma_update(None, "journal_mode", "WAL")?;
        Self::init(conn)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self, AppError> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> Result<Self, AppError> {
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        Self::migrate(&conn)?;
        Ok(Self { conn: Mutex::new(conn) })
    }

    fn migrate(conn: &Connection) -> Result<(), AppError> {
        let current: u32 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
        for (i, sql) in MIGRATIONS.iter().enumerate().skip(current as usize) {
            let tx = conn.unchecked_transaction()?;
            tx.execute_batch(sql)?;
            tx.pragma_update(None, "user_version", (i + 1) as u32)?;
            tx.commit()?;
            tracing::info!("DB: migración v{} aplicada", i + 1);
        }
        Ok(())
    }

    fn conn(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Factory reset: vacía todas las tablas (la conexión sigue abierta, así que no se borra el archivo).
    pub fn wipe(&self) -> Result<(), AppError> {
        self.conn()
            .execute_batch("DELETE FROM node_runs; DELETE FROM runs; DELETE FROM workflows; DELETE FROM meta; DELETE FROM ai_chats; DELETE FROM script_permissions;")?;
        Ok(())
    }

    // ──── meta ────

    pub fn meta_get(&self, key: &str) -> Result<Option<String>, AppError> {
        Ok(self
            .conn()
            .query_row("SELECT value FROM meta WHERE key = ?1", [key], |r| r.get(0))
            .optional()?)
    }

    pub fn meta_set(&self, key: &str, value: &str) -> Result<(), AppError> {
        self.conn().execute(
            "INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [key, value],
        )?;
        Ok(())
    }

    // ──── código permitido en este equipo ────

    pub fn script_allowed(&self, hash: &str) -> Result<bool, AppError> {
        Ok(self.conn().query_row("SELECT 1 FROM script_permissions WHERE hash = ?1", [hash], |_| Ok(())).optional()?.is_some())
    }

    pub fn allow_script(&self, hash: &str) -> Result<(), AppError> {
        self.conn().execute(
            "INSERT OR REPLACE INTO script_permissions (hash, allowed_at) VALUES (?1, ?2)",
            [hash, &chrono::Utc::now().to_rfc3339()],
        )?;
        Ok(())
    }

    // ──── índice de workflows ────

    pub fn list_index(&self) -> Result<Vec<WorkflowSummary>, AppError> {
        let conn = self.conn();
        let mut stmt = conn.prepare(
            "SELECT w.name, w.path, w.workspace, r.status, r.started_at
             FROM workflows w
             LEFT JOIN runs r ON r.id = (SELECT id FROM runs WHERE workflow_path = w.path ORDER BY started_at DESC LIMIT 1)
             ORDER BY w.name COLLATE NOCASE, w.path",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(WorkflowSummary {
                name: r.get(0)?,
                path: r.get(1)?,
                workspace: r.get(2)?,
                last_status: r.get(3)?,
                last_run: r.get(4)?,
                active: false,
                next_run: None,
            })
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// Reemplaza TODO el índice (resync completo) en una transacción.
    pub fn replace_index(&self, entries: &[FluxEntry]) -> Result<(), AppError> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        tx.execute("DELETE FROM workflows", [])?;
        {
            let mut stmt = tx.prepare("INSERT OR REPLACE INTO workflows (path, name, workspace) VALUES (?1, ?2, ?3)")?;
            for e in entries {
                stmt.execute(params![e.path, e.name, e.workspace])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn upsert_index(&self, entry: &FluxEntry) -> Result<(), AppError> {
        self.conn().execute(
            "INSERT INTO workflows (path, name, workspace) VALUES (?1, ?2, ?3)
             ON CONFLICT(path) DO UPDATE SET name = excluded.name, workspace = excluded.workspace",
            params![entry.path, entry.name, entry.workspace],
        )?;
        Ok(())
    }

    pub fn upsert_index_many(&self, entries: &[FluxEntry]) -> Result<(), AppError> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        {
            let mut stmt = tx.prepare(
                "INSERT INTO workflows (path, name, workspace) VALUES (?1, ?2, ?3)
                 ON CONFLICT(path) DO NOTHING",
            )?;
            for e in entries {
                stmt.execute(params![e.path, e.name, e.workspace])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn remove_index(&self, path: &str) -> Result<(), AppError> {
        self.conn().execute("DELETE FROM workflows WHERE path = ?1", [path])?;
        Ok(())
    }

    pub fn remove_workspace_index(&self, workspace: &str) -> Result<(), AppError> {
        self.conn().execute("DELETE FROM workflows WHERE workspace = ?1", [workspace])?;
        Ok(())
    }

    /// Cambia el nombre y, si el archivo se movió, la ruta. El historial lo sigue.
    pub fn rename_index(&self, old_path: &str, new_path: &str, new_name: &str) -> Result<(), AppError> {
        let conn = self.conn();
        conn.execute(
            "UPDATE workflows SET path = ?2, name = ?3 WHERE path = ?1",
            params![old_path, new_path, new_name],
        )?;
        if old_path != new_path {
            conn.execute("UPDATE runs SET workflow_path = ?2 WHERE workflow_path = ?1", params![old_path, new_path])?;
        }
        Ok(())
    }

    // ──── historial de ejecuciones ────

    pub fn run_started(
        &self,
        run_id: &str,
        workflow_id: &str,
        workflow_name: &str,
        workflow_path: Option<&str>,
        trigger: &str,
        nodes: &[(String, String)],
    ) -> Result<(), AppError> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        tx.execute(
            "INSERT INTO runs (id, workflow_id, workflow_name, workflow_path, trigger, status, started_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 'running', ?6)",
            params![run_id, workflow_id, workflow_name, workflow_path, trigger, now()],
        )?;
        {
            let mut stmt = tx.prepare("INSERT INTO node_runs (run_id, node_id, label, status) VALUES (?1, ?2, ?3, 'pending')")?;
            for (id, label) in nodes {
                stmt.execute(params![run_id, id, label])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    /// Actualiza el estado de un nodo. `started_at` se fija al pasar a `running`;
    /// `finished_at` al pasar a un estado terminal.
    pub fn node_status(&self, run_id: &str, node_id: &str, status: &str, report: &NodeReport) -> Result<(), AppError> {
        self.conn().execute(
            "UPDATE node_runs SET
                status      = ?3,
                error       = ?4,
                input       = COALESCE(?7, input),
                output      = COALESCE(?8, output),
                started_at  = CASE WHEN ?3 = 'running' THEN ?5 ELSE started_at END,
                finished_at = CASE WHEN ?6 THEN ?5 ELSE finished_at END
             WHERE run_id = ?1 AND node_id = ?2",
            params![run_id, node_id, status, report.error, now(), is_terminal(status), report.input.as_ref().map(|i| &i.value), report.output.as_ref().map(|o| &o.value)],
        )?;
        Ok(())
    }

    /// Como `node_status`, de una sola vuelta. Las vueltas no se conocen al empezar: se apuntan al llegar.
    pub fn round_status(&self, run_id: &str, node_id: &str, round: &Round, status: &str, report: &NodeReport) -> Result<(), AppError> {
        let round = round.iter().map(usize::to_string).collect::<Vec<_>>().join(".");
        self.conn().execute(
            "INSERT INTO node_rounds (run_id, node_id, round, status, error, input, output, started_at, finished_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?8, ?9, CASE WHEN ?4 = 'running' THEN ?6 END, CASE WHEN ?7 THEN ?6 END)
             ON CONFLICT (run_id, node_id, round) DO UPDATE SET
                status      = excluded.status,
                error       = excluded.error,
                input       = COALESCE(excluded.input, input),
                output      = COALESCE(excluded.output, output),
                started_at  = COALESCE(excluded.started_at, started_at),
                finished_at = excluded.finished_at",
            params![run_id, node_id, round, status, report.error, now(), is_terminal(status), report.input.as_ref().map(|i| &i.value), report.output.as_ref().map(|o| &o.value)],
        )?;
        Ok(())
    }

    /// Las vueltas guardadas de un nodo, en su orden.
    pub fn node_rounds(&self, run_id: &str, node_id: &str) -> Result<Vec<NodeRoundRecord>, AppError> {
        let conn = self.conn();
        let mut stmt = conn.prepare(
            "SELECT round, status, started_at, finished_at, error, input, output
             FROM node_rounds WHERE run_id = ?1 AND node_id = ?2",
        )?;
        let rows = stmt.query_map([run_id, node_id], |r| {
            Ok(NodeRoundRecord {
                round: r.get::<_, String>(0)?.split('.').filter_map(|i| i.parse().ok()).collect(),
                status: r.get(1)?,
                started_at: r.get(2)?,
                finished_at: r.get(3)?,
                error: r.get(4)?,
                input: r.get(5)?,
                output: r.get(6)?,
            })
        })?;
        let mut rounds = rows.collect::<Result<Vec<_>, _>>()?;
        rounds.sort_by(|a, b| a.round.cmp(&b.round));
        Ok(rounds)
    }

    pub fn run_finished(&self, run_id: &str, status: &str, error: Option<&str>) -> Result<(), AppError> {
        self.conn().execute(
            "UPDATE runs SET status = ?2, error = ?3, finished_at = ?4 WHERE id = ?1",
            params![run_id, status, error, now()],
        )?;
        Ok(())
    }

    /// Tras un crash/cierre forzado quedan runs en `running`: se marcan `interrupted`.
    pub fn mark_orphan_runs_interrupted(&self) -> Result<usize, AppError> {
        let conn = self.conn();
        for table in ["node_runs", "node_rounds"] {
            conn.execute(
                &format!(
                    "UPDATE {table} SET status = 'cancelled', finished_at = ?1
                     WHERE status IN ('pending','running') AND run_id IN (SELECT id FROM runs WHERE status = 'running')"
                ),
                [now()],
            )?;
        }
        Ok(conn.execute(
            "UPDATE runs SET status = 'interrupted', finished_at = ?1 WHERE status = 'running'",
            [now()],
        )?)
    }

    pub fn list_runs(&self, workflow_id: Option<&str>, limit: u32) -> Result<Vec<RunRecord>, AppError> {
        let conn = self.conn();
        let mut stmt = conn.prepare(
            "SELECT id, workflow_id, workflow_name, workflow_path, trigger, status, started_at, finished_at, error
             FROM runs
             WHERE (?1 IS NULL OR workflow_id = ?1)
             ORDER BY started_at DESC
             LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![workflow_id, limit], |r| {
            Ok(RunRecord {
                id: r.get(0)?,
                workflow_id: r.get(1)?,
                workflow_name: r.get(2)?,
                workflow_path: r.get(3)?,
                trigger: r.get(4)?,
                status: r.get(5)?,
                started_at: r.get(6)?,
                finished_at: r.get(7)?,
                error: r.get(8)?,
            })
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    pub fn get_run(&self, run_id: &str) -> Result<Option<RunDetail>, AppError> {
        let run = self
            .conn()
            .query_row(
                "SELECT id, workflow_id, workflow_name, workflow_path, trigger, status, started_at, finished_at, error
                 FROM runs WHERE id = ?1",
                [run_id],
                |r| {
                    Ok(RunRecord {
                        id: r.get(0)?,
                        workflow_id: r.get(1)?,
                        workflow_name: r.get(2)?,
                        workflow_path: r.get(3)?,
                        trigger: r.get(4)?,
                        status: r.get(5)?,
                        started_at: r.get(6)?,
                        finished_at: r.get(7)?,
                        error: r.get(8)?,
                    })
                },
            )
            .optional()?;
        let Some(run) = run else { return Ok(None) };

        let conn = self.conn();
        let mut stmt = conn.prepare(
            "SELECT node_id, status, started_at, finished_at, error, label, input, output FROM node_runs WHERE run_id = ?1 ORDER BY rowid",
        )?;
        let nodes = stmt
            .query_map([run_id], |r| {
                Ok(NodeRunRecord {
                    node_id: r.get(0)?,
                    status: r.get(1)?,
                    started_at: r.get(2)?,
                    finished_at: r.get(3)?,
                    error: r.get(4)?,
                    label: r.get(5)?,
                    input: r.get(6)?,
                    output: r.get(7)?,
                })
            })?
            .collect::<Result<_, _>>()?;
        Ok(Some(RunDetail { run, nodes }))
    }

    /// Lo que devolvió un nodo la última vez que se ejecutó y el flujo terminó bien.
    pub fn last_output(&self, workflow_id: &str, node_id: &str) -> Result<Option<Value>, AppError> {
        Ok(self
            .conn()
            .query_row(
                "SELECT n.output FROM runs r JOIN node_runs n ON n.run_id = r.id
                 WHERE r.workflow_id = ?1 AND r.status = 'success' AND n.node_id = ?2 AND n.status = 'success'
                 ORDER BY r.started_at DESC LIMIT 1",
                [workflow_id, node_id],
                |r| r.get(0),
            )
            .optional()?
            .flatten())
    }

    pub fn clear_runs(&self, workflow_id: Option<&str>) -> Result<usize, AppError> {
        Ok(self.conn().execute(
            "DELETE FROM runs WHERE status != 'running' AND (?1 IS NULL OR workflow_id = ?1)",
            params![workflow_id],
        )?)
    }

    /// Retención: borra runs más viejos que `keep_days` y, por workflow, deja solo los
    /// `max_per_workflow` más recientes.
    pub fn prune_runs(&self, keep_days: i64, max_per_workflow: u32) -> Result<usize, AppError> {
        let cutoff = (Utc::now() - Duration::days(keep_days)).to_rfc3339();
        let conn = self.conn();
        let by_age = conn.execute("DELETE FROM runs WHERE status != 'running' AND started_at < ?1", [cutoff])?;
        let by_count = conn.execute(
            "DELETE FROM runs WHERE status != 'running' AND id IN (
                SELECT id FROM (
                    SELECT id, ROW_NUMBER() OVER (PARTITION BY workflow_id ORDER BY started_at DESC) AS rn
                    FROM runs WHERE status != 'running'
                ) WHERE rn > ?1
             )",
            [max_per_workflow],
        )?;
        Ok(by_age + by_count)
    }

    // ──── conversaciones con el asistente ────

    /// Las de un flujo, la última usada primero, de `limit` en `limit` a partir de `offset`.
    pub fn list_chats(&self, workflow_id: &str, limit: u32, offset: u32) -> Result<Vec<AiChatSummary>, AppError> {
        let conn = self.conn();
        let mut stmt = conn.prepare(
            "SELECT id, title, updated_at FROM ai_chats WHERE workflow_id = ?1
             ORDER BY updated_at DESC, id LIMIT ?2 OFFSET ?3",
        )?;
        let rows = stmt.query_map(params![workflow_id, limit, offset], |r| {
            Ok(AiChatSummary { id: r.get(0)?, title: r.get(1)?, updated_at: r.get(2)? })
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    pub fn get_chat(&self, id: &str) -> Result<Option<AiChat>, AppError> {
        Ok(self
            .conn()
            .query_row("SELECT id, workflow_id, title, items, memory FROM ai_chats WHERE id = ?1", [id], |r| {
                Ok(AiChat { id: r.get(0)?, workflow_id: r.get(1)?, title: r.get(2)?, items: r.get(3)?, memory: r.get(4)? })
            })
            .optional()?)
    }

    /// Crea o reemplaza la conversación; pasa a ser la última usada.
    pub fn save_chat(&self, chat: &AiChat) -> Result<(), AppError> {
        self.conn().execute(
            "INSERT INTO ai_chats (id, workflow_id, title, items, memory, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(id) DO UPDATE SET title = excluded.title, items = excluded.items,
                memory = excluded.memory, updated_at = excluded.updated_at",
            params![chat.id, chat.workflow_id, chat.title, chat.items, chat.memory, Utc::now().to_rfc3339()],
        )?;
        Ok(())
    }

    pub fn delete_chat(&self, id: &str) -> Result<(), AppError> {
        self.conn().execute("DELETE FROM ai_chats WHERE id = ?1", [id])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn node(id: &str) -> (String, String) {
        (id.into(), format!("Nodo {id}"))
    }

    fn entry(name: &str, ws: &str) -> FluxEntry {
        FluxEntry { name: name.into(), path: format!("{ws}/{name}.flux"), workspace: ws.into() }
    }

    #[test]
    fn chats_are_listed_per_workflow_and_saved_in_place() {
        let db = Db::open_in_memory().unwrap();
        let chat = |id: &str, workflow: &str, title: &str| AiChat {
            id: id.into(),
            workflow_id: workflow.into(),
            title: title.into(),
            items: json!([{ "kind": "user", "text": title }]),
            memory: Some(json!({ "key": "anthropic|m" })),
        };
        db.save_chat(&chat("a", "wf", "Primera")).unwrap();
        db.save_chat(&chat("b", "otro", "Ajena")).unwrap();
        db.save_chat(&chat("a", "wf", "Primera, seguida")).unwrap();

        db.save_chat(&chat("c", "wf", "Segunda")).unwrap();
        let titles = |offset| {
            db.list_chats("wf", 1, offset).unwrap().into_iter().map(|c| c.title).collect::<Vec<_>>()
        };
        assert_eq!(titles(0), ["Segunda"]);
        assert_eq!(titles(1), ["Primera, seguida"]);
        assert!(titles(2).is_empty());
        assert_eq!(db.get_chat("a").unwrap(), Some(chat("a", "wf", "Primera, seguida")));

        db.delete_chat("a").unwrap();
        assert!(db.get_chat("a").unwrap().is_none());
        assert_eq!(db.list_chats("otro", 20, 0).unwrap().len(), 1);
    }

    #[test]
    fn migrations_are_idempotent_and_versioned() {
        let dir = std::env::temp_dir().join(format!("flux-db-{}-{}", std::process::id(), uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("flux.db");

        let db = Db::open_at(&path).unwrap();
        db.upsert_index(&entry("a", "/ws")).unwrap();
        drop(db);

        let db = Db::open_at(&path).unwrap(); // reabrir no re-migra ni pierde datos
        assert_eq!(db.list_index().unwrap().len(), 1);
        let v: u32 = db.conn().pragma_query_value(None, "user_version", |r| r.get(0)).unwrap();
        assert_eq!(v as usize, MIGRATIONS.len());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn index_crud() {
        let db = Db::open_in_memory().unwrap();
        db.replace_index(&[entry("b", "/ws1"), entry("A", "/ws1"), entry("c", "/ws2")]).unwrap();
        let names: Vec<_> = db.list_index().unwrap().into_iter().map(|e| e.name).collect();
        assert_eq!(names, vec!["A", "b", "c"]); // orden case-insensitive

        db.upsert_index_many(&[entry("b", "/ws1"), entry("d", "/ws1")]).unwrap(); // b no duplica
        assert_eq!(db.list_index().unwrap().len(), 4);

        db.run_started("r1", "b", "b", Some("/ws1/b.flux"), "manual", &[]).unwrap();
        db.run_finished("r1", "error", None).unwrap();
        db.run_started("r2", "b", "b", Some("/ws1/b.flux"), "cron", &[]).unwrap();
        db.rename_index("/ws1/b.flux", "/ws1/z.flux", "z").unwrap();
        // La última ejecución sigue al archivo.
        let last: Vec<_> = db.list_index().unwrap().into_iter().filter_map(|e| Some((e.name, e.last_status?))).collect();
        assert_eq!(last, vec![("z".to_string(), "running".to_string())]);
        assert!(db.list_index().unwrap().iter().any(|e| e.path == "/ws1/z.flux" && e.name == "z"));

        db.remove_index("/ws1/z.flux").unwrap();
        db.remove_workspace_index("/ws2").unwrap();
        assert_eq!(db.list_index().unwrap().len(), 2);
    }

    #[test]
    fn run_lifecycle() {
        let db = Db::open_in_memory().unwrap();
        let nodes = [node("n1"), node("n2")];
        db.run_started("r1", "wf", "Ventas", Some("/ws/v.flux"), "manual", &nodes).unwrap();
        db.node_status("r1", "n1", "running", &NodeReport { input: Some(json!({ "url": "x" }).into()), ..Default::default() }).unwrap();
        db.node_status("r1", "n1", "success", &NodeReport { output: Some(json!({ "total": 4 }).into()), ..Default::default() }).unwrap();
        db.node_status("r1", "n2", "error", &NodeReport { error: Some("boom".into()), ..Default::default() }).unwrap();
        db.run_finished("r1", "error", Some("boom")).unwrap();

        let runs = db.list_runs(Some("wf"), 10).unwrap();
        assert_eq!(runs.len(), 1);
        assert_eq!(runs[0].status, "error");
        assert!(runs[0].finished_at.is_some());
        assert!(db.list_runs(Some("otro"), 10).unwrap().is_empty());

        let detail = db.get_run("r1").unwrap().unwrap();
        assert_eq!(detail.nodes.len(), 2);
        assert!(detail.nodes[0].started_at.is_some() && detail.nodes[0].finished_at.is_some());
        assert_eq!(detail.nodes[0].label, "Nodo n1");
        assert_eq!((&detail.nodes[0].input, &detail.nodes[0].output), (&Some(json!({ "url": "x" })), &Some(json!({ "total": 4 }))));
        assert_eq!(detail.nodes[1].error.as_deref(), Some("boom"));
        assert!(db.get_run("nope").unwrap().is_none());
    }

    #[test]
    fn the_rounds_of_a_node_are_kept_apart_and_go_with_their_run() {
        let db = Db::open_in_memory().unwrap();
        db.run_started("r1", "wf", "Ventas", None, "manual", &[node("n1")]).unwrap();
        let status = |round: &[usize], status: &str, report: NodeReport| db.round_status("r1", "n1", &round.to_vec(), status, &report).unwrap();
        status(&[10], "running", NodeReport { input: Some(json!({ "n": 10 }).into()), ..Default::default() });
        status(&[10], "success", NodeReport { output: Some(json!("diez").into()), ..Default::default() });
        status(&[2, 1], "error", NodeReport { error: Some("boom".into()), ..Default::default() });

        let rounds = db.node_rounds("r1", "n1").unwrap();
        assert_eq!(rounds.iter().map(|r| r.round.clone()).collect::<Vec<_>>(), [vec![2, 1], vec![10]]);
        assert_eq!((rounds[0].error.as_deref(), rounds[0].started_at.as_ref()), (Some("boom"), None));
        assert_eq!((&rounds[1].input, &rounds[1].output), (&Some(json!({ "n": 10 })), &Some(json!("diez"))));
        assert!(rounds[1].started_at.is_some() && rounds[1].finished_at.is_some());
        assert_eq!(db.get_run("r1").unwrap().unwrap().nodes[0].status, "pending");

        db.run_finished("r1", "success", None).unwrap();
        db.clear_runs(None).unwrap();
        assert!(db.node_rounds("r1", "n1").unwrap().is_empty());
    }

    #[test]
    fn the_last_output_comes_from_a_run_that_ended_well() {
        let db = Db::open_in_memory().unwrap();
        for (run, value, status) in [("r1", 1, "success"), ("r2", 2, "success"), ("r3", 3, "error")] {
            db.run_started(run, "wf", "W", None, "cron", &[node("n1")]).unwrap();
            db.node_status(run, "n1", "success", &NodeReport { output: Some(json!({ "v": value }).into()), ..Default::default() }).unwrap();
            db.run_finished(run, status, None).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(2)); // started_at distinto
        }
        assert_eq!(db.last_output("wf", "n1").unwrap(), Some(json!({ "v": 2 })));
        assert_eq!(db.last_output("wf", "otro").unwrap(), None);
        assert_eq!(db.last_output("otro", "n1").unwrap(), None);
    }

    #[test]
    fn orphan_runs_are_marked_interrupted() {
        let db = Db::open_in_memory().unwrap();
        db.run_started("r1", "wf", "W", None, "cron", &[node("n1")]).unwrap();
        db.node_status("r1", "n1", "running", &NodeReport::default()).unwrap();

        assert_eq!(db.mark_orphan_runs_interrupted().unwrap(), 1);
        let d = db.get_run("r1").unwrap().unwrap();
        assert_eq!(d.run.status, "interrupted");
        assert_eq!(d.nodes[0].status, "cancelled");
    }

    #[test]
    fn retention_by_count_and_clear() {
        let db = Db::open_in_memory().unwrap();
        for i in 0..5 {
            let id = format!("r{i}");
            db.run_started(&id, "wf", "W", None, "manual", &[]).unwrap();
            db.run_finished(&id, "success", None).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(2)); // started_at distinto
        }
        db.run_started("live", "wf", "W", None, "manual", &[]).unwrap(); // en curso: nunca se poda

        db.prune_runs(30, 2).unwrap();
        let ids: Vec<_> = db.list_runs(None, 100).unwrap().into_iter().map(|r| r.id).collect();
        assert!(ids.contains(&"live".to_string()));
        assert_eq!(ids.len(), 3); // live + 2 más recientes (live cuenta en la partición, pero no se borra)

        db.clear_runs(None).unwrap();
        assert_eq!(db.list_runs(None, 100).unwrap().len(), 1); // solo el en curso
    }
}
