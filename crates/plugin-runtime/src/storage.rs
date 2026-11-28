use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;

use crate::PluginRuntimeError;

/// SQLite (WAL mode) isolated storage partitioned strictly by `plugin_id`
/// (`docs/DESIGN.md` sections 2.1 & 5.3).
pub struct PluginStorage {
    conn: Mutex<Connection>,
}

impl PluginStorage {
    pub fn open(db_path: &Path) -> Result<Self, PluginRuntimeError> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        }
        let conn = Connection::open(db_path)
            .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        Self::init_connection(conn)
    }

    pub fn open_in_memory() -> Result<Self, PluginRuntimeError> {
        let conn = Connection::open_in_memory()
            .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        Self::init_connection(conn)
    }

    fn init_connection(conn: Connection) -> Result<Self, PluginRuntimeError> {
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             CREATE TABLE IF NOT EXISTS plugin_kv (
                 plugin_id TEXT NOT NULL,
                 key TEXT NOT NULL,
                 value_json TEXT NOT NULL,
                 updated_at INTEGER NOT NULL,
                 PRIMARY KEY (plugin_id, key)
             );
             CREATE TABLE IF NOT EXISTS plugin_secrets (
                 plugin_id TEXT NOT NULL,
                 key TEXT NOT NULL,
                 value TEXT NOT NULL,
                 PRIMARY KEY (plugin_id, key)
             );
             CREATE TABLE IF NOT EXISTS plugin_trusted_origins (
                 plugin_id TEXT NOT NULL,
                 origin TEXT NOT NULL,
                 PRIMARY KEY (plugin_id, origin)
             );
             CREATE TABLE IF NOT EXISTS plugin_settings (
                 plugin_id TEXT NOT NULL PRIMARY KEY,
                 enabled INTEGER NOT NULL DEFAULT 1,
                 updated_at INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS plugin_hub_summaries (
                 plugin_id TEXT NOT NULL PRIMARY KEY,
                 summary_json TEXT NOT NULL,
                 updated_at INTEGER NOT NULL
             );",
        )
        .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;

        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn kv_get(&self, plugin_id: &str, key: &str) -> Result<Option<Value>, PluginRuntimeError> {
        let conn = self.conn.lock().unwrap();
        let raw: Option<String> = conn
            .query_row(
                "SELECT value_json FROM plugin_kv WHERE plugin_id = ?1 AND key = ?2",
                params![plugin_id, key],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;

        match raw {
            Some(s) => serde_json::from_str(&s)
                .map(Some)
                .map_err(|e| PluginRuntimeError::StorageError(e.to_string())),
            None => Ok(None),
        }
    }

    pub fn kv_set(
        &self,
        plugin_id: &str,
        key: &str,
        value: &Value,
    ) -> Result<(), PluginRuntimeError> {
        let serialized = serde_json::to_string(value)
            .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO plugin_kv (plugin_id, key, value_json, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(plugin_id, key) DO UPDATE SET
               value_json = excluded.value_json,
               updated_at = excluded.updated_at",
            params![plugin_id, key, serialized, now],
        )
        .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        Ok(())
    }

    pub fn kv_delete(&self, plugin_id: &str, key: &str) -> Result<(), PluginRuntimeError> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "DELETE FROM plugin_kv WHERE plugin_id = ?1 AND key = ?2",
            params![plugin_id, key],
        )
        .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        Ok(())
    }

    pub fn secret_get(
        &self,
        plugin_id: &str,
        key: &str,
    ) -> Result<Option<String>, PluginRuntimeError> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT value FROM plugin_secrets WHERE plugin_id = ?1 AND key = ?2",
            params![plugin_id, key],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))
    }

    pub fn secret_set(
        &self,
        plugin_id: &str,
        key: &str,
        value: &str,
    ) -> Result<(), PluginRuntimeError> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO plugin_secrets (plugin_id, key, value)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(plugin_id, key) DO UPDATE SET value = excluded.value",
            params![plugin_id, key, value],
        )
        .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        Ok(())
    }

    pub fn secret_delete(&self, plugin_id: &str, key: &str) -> Result<(), PluginRuntimeError> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "DELETE FROM plugin_secrets WHERE plugin_id = ?1 AND key = ?2",
            params![plugin_id, key],
        )
        .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        Ok(())
    }

    /// Records explicit user trust for a self-signed HTTPS origin for `plugin_id`.
    pub fn set_trusted_origin(
        &self,
        plugin_id: &str,
        origin: &str,
        trusted: bool,
    ) -> Result<(), PluginRuntimeError> {
        let normalized = origin.trim().trim_end_matches('/').to_ascii_lowercase();
        let conn = self.conn.lock().unwrap();
        if trusted {
            conn.execute(
                "INSERT OR IGNORE INTO plugin_trusted_origins (plugin_id, origin) VALUES (?1, ?2)",
                params![plugin_id, normalized],
            )
            .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        } else {
            conn.execute(
                "DELETE FROM plugin_trusted_origins WHERE plugin_id = ?1 AND origin = ?2",
                params![plugin_id, normalized],
            )
            .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        }
        Ok(())
    }

    pub fn is_trusted_origin(
        &self,
        plugin_id: &str,
        origin: &str,
    ) -> Result<bool, PluginRuntimeError> {
        let normalized = origin.trim().trim_end_matches('/').to_ascii_lowercase();
        let conn = self.conn.lock().unwrap();
        let found: Option<i64> = conn
            .query_row(
                "SELECT 1 FROM plugin_trusted_origins WHERE plugin_id = ?1 AND origin = ?2",
                params![plugin_id, normalized],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        Ok(found.is_some())
    }

    pub fn list_trusted_origins(&self, plugin_id: &str) -> Result<Vec<String>, PluginRuntimeError> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn
            .prepare(
                "SELECT origin FROM plugin_trusted_origins WHERE plugin_id = ?1 ORDER BY origin",
            )
            .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        let rows = stmt
            .query_map(params![plugin_id], |row| row.get::<_, String>(0))
            .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        let mut origins = Vec::new();
        for row in rows {
            origins.push(row.map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?);
        }
        Ok(origins)
    }

    /// Returns whether `plugin_id` is enabled. Newly discovered plugins default to enabled.
    pub fn is_plugin_enabled(&self, plugin_id: &str) -> Result<bool, PluginRuntimeError> {
        let conn = self.conn.lock().unwrap();
        let val: Option<i64> = conn
            .query_row(
                "SELECT enabled FROM plugin_settings WHERE plugin_id = ?1",
                params![plugin_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        Ok(val.map(|v| v != 0).unwrap_or(true))
    }

    /// Persists the enabled/disabled toggle for `plugin_id` across restarts.
    pub fn set_plugin_enabled(
        &self,
        plugin_id: &str,
        enabled: bool,
    ) -> Result<(), PluginRuntimeError> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let flag: i64 = if enabled { 1 } else { 0 };
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO plugin_settings (plugin_id, enabled, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(plugin_id) DO UPDATE SET
               enabled = excluded.enabled,
               updated_at = excluded.updated_at",
            params![plugin_id, flag, now],
        )
        .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        Ok(())
    }

    /// Returns the set of plugin IDs explicitly disabled by the user.
    pub fn list_disabled_plugins(&self) -> Result<HashSet<String>, PluginRuntimeError> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn
            .prepare("SELECT plugin_id FROM plugin_settings WHERE enabled = 0")
            .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        let mut disabled = HashSet::new();
        for row in rows {
            disabled.insert(row.map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?);
        }
        Ok(disabled)
    }

    /// Persists a plugin's cached Hub preview summary so mobile/home surfaces can
    /// render surfaced content immediately on cold start before plugin iframes boot.
    pub fn hub_summary_set(
        &self,
        plugin_id: &str,
        summary: &Value,
    ) -> Result<(), PluginRuntimeError> {
        let serialized = serde_json::to_string(summary)
            .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO plugin_hub_summaries (plugin_id, summary_json, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(plugin_id) DO UPDATE SET
               summary_json = excluded.summary_json,
               updated_at = excluded.updated_at",
            params![plugin_id, serialized, now],
        )
        .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        Ok(())
    }

    pub fn hub_summary_get(&self, plugin_id: &str) -> Result<Option<Value>, PluginRuntimeError> {
        let conn = self.conn.lock().unwrap();
        let raw: Option<String> = conn
            .query_row(
                "SELECT summary_json FROM plugin_hub_summaries WHERE plugin_id = ?1",
                params![plugin_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        match raw {
            Some(s) => serde_json::from_str(&s)
                .map(Some)
                .map_err(|e| PluginRuntimeError::StorageError(e.to_string())),
            None => Ok(None),
        }
    }

    pub fn hub_summary_list_all(&self) -> Result<HashMap<String, Value>, PluginRuntimeError> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn
            .prepare("SELECT plugin_id, summary_json FROM plugin_hub_summaries")
            .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        let rows = stmt
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        let mut out = HashMap::new();
        for row in rows {
            let (plugin_id, raw) =
                row.map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
            if let Ok(parsed) = serde_json::from_str::<Value>(&raw) {
                out.insert(plugin_id, parsed);
            }
        }
        Ok(out)
    }

    /// Wipes all KV entries, secrets, trusted origins, and cached hub summaries belonging
    /// to `plugin_id` while preserving the plugin's enabled/disabled preference.
    pub fn clear_plugin(&self, plugin_id: &str) -> Result<(), PluginRuntimeError> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "DELETE FROM plugin_kv WHERE plugin_id = ?1",
            params![plugin_id],
        )
        .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        conn.execute(
            "DELETE FROM plugin_secrets WHERE plugin_id = ?1",
            params![plugin_id],
        )
        .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        conn.execute(
            "DELETE FROM plugin_trusted_origins WHERE plugin_id = ?1",
            params![plugin_id],
        )
        .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        conn.execute(
            "DELETE FROM plugin_hub_summaries WHERE plugin_id = ?1",
            params![plugin_id],
        )
        .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        Ok(())
    }

    /// Flushes WAL pages into the main SQLite database file before clean shutdown/restart.
    pub fn checkpoint(&self) -> Result<(), PluginRuntimeError> {
        let conn = self.conn.lock().unwrap();
        conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
            .map_err(|e| PluginRuntimeError::StorageError(e.to_string()))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn isolates_kv_secrets_and_trusted_origins_per_plugin_namespace() {
        let storage = PluginStorage::open_in_memory().unwrap();

        storage
            .kv_set("plugin.alpha", "server", &json!("http://nas-a:8096"))
            .unwrap();
        storage
            .kv_set("plugin.beta", "server", &json!("http://nas-b:8096"))
            .unwrap();
        storage
            .secret_set("plugin.alpha", "token", "alpha-secret")
            .unwrap();
        storage
            .set_trusted_origin("plugin.alpha", "https://nas.local:8920/", true)
            .unwrap();

        assert_eq!(
            storage.kv_get("plugin.alpha", "server").unwrap(),
            Some(json!("http://nas-a:8096"))
        );
        assert_eq!(
            storage.kv_get("plugin.beta", "server").unwrap(),
            Some(json!("http://nas-b:8096"))
        );
        assert_eq!(storage.secret_get("plugin.beta", "token").unwrap(), None);
        assert!(storage
            .is_trusted_origin("plugin.alpha", "https://nas.local:8920")
            .unwrap());
        assert!(!storage
            .is_trusted_origin("plugin.beta", "https://nas.local:8920")
            .unwrap());

        // Clearing plugin.alpha must leave plugin.beta untouched.
        storage.clear_plugin("plugin.alpha").unwrap();
        assert_eq!(storage.kv_get("plugin.alpha", "server").unwrap(), None);
        assert_eq!(storage.secret_get("plugin.alpha", "token").unwrap(), None);
        assert_eq!(
            storage.kv_get("plugin.beta", "server").unwrap(),
            Some(json!("http://nas-b:8096"))
        );
    }

    #[test]
    fn persists_plugin_enabled_state_across_restarts_and_data_clears() {
        let db_path =
            std::env::temp_dir().join(format!("zoet-plugin-settings-{}.db", std::process::id()));
        let _ = std::fs::remove_file(&db_path);

        {
            let storage = PluginStorage::open(&db_path).unwrap();
            assert!(storage.is_plugin_enabled("media.emby").unwrap());
            storage.set_plugin_enabled("media.emby", false).unwrap();
            storage
                .kv_set("media.emby", "server", &json!("http://127.0.0.1:8096"))
                .unwrap();
            assert!(!storage.is_plugin_enabled("media.emby").unwrap());
            assert!(storage
                .list_disabled_plugins()
                .unwrap()
                .contains("media.emby"));

            // Clearing plugin data must keep the disabled preference intact.
            storage.clear_plugin("media.emby").unwrap();
            assert_eq!(storage.kv_get("media.emby", "server").unwrap(), None);
            assert!(!storage.is_plugin_enabled("media.emby").unwrap());
        }

        // Re-open database to confirm persistence across restarts.
        {
            let reopened = PluginStorage::open(&db_path).unwrap();
            assert!(!reopened.is_plugin_enabled("media.emby").unwrap());
            reopened.set_plugin_enabled("media.emby", true).unwrap();
            assert!(reopened.is_plugin_enabled("media.emby").unwrap());
        }

        let _ = std::fs::remove_file(&db_path);
    }

    #[test]
    fn persists_and_clears_plugin_hub_summaries() {
        let storage = PluginStorage::open_in_memory().unwrap();
        let emby = json!({
            "statusText": "Home NAS",
            "sectionTitle": "Continue Watching",
            "items": [{ "id": "ep-1", "title": "Episode 1" }],
            "updatedAt": 1700000000
        });
        storage.hub_summary_set("media.emby", &emby).unwrap();
        assert_eq!(
            storage.hub_summary_get("media.emby").unwrap(),
            Some(emby.clone())
        );
        assert_eq!(storage.hub_summary_list_all().unwrap().len(), 1);

        storage.clear_plugin("media.emby").unwrap();
        assert_eq!(storage.hub_summary_get("media.emby").unwrap(), None);
        assert!(storage.hub_summary_list_all().unwrap().is_empty());
    }
}
