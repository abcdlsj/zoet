use crate::commands::AppState;
use id_client::{AccountStatus, IdManager, ManagerConfig, PendingDeviceFlow, SyncAdapter};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};
use tracing::{info, warn};
use url::Url;

pub const ZOET_SCHEME: &str = "zoet";
pub const ZOET_APP_ID: &str = "zoet";
pub const ACCOUNT_STATUS_EVENT: &str = "zoet://account-status";
pub const ACCOUNT_SYNC_APPLIED_EVENT: &str = "zoet://account-sync-applied";

const MAX_ACTIVE_RECENT: usize = 12;
const MAX_TOMBSTONES: usize = 24;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SyncedRecentItem {
    pub file_name: String,
    pub title: String,
    #[serde(default)]
    pub last_position: f64,
    #[serde(default)]
    pub duration: f64,
    #[serde(default)]
    pub updated_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub removed_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ZoetSyncPayload {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub settings: Option<serde_json::Value>,
    #[serde(default)]
    pub settings_updated_at: i64,
    #[serde(default)]
    pub recent_media: Vec<SyncedRecentItem>,
}

struct ZoetSyncAdapter {
    mirror_path: PathBuf,
    state: Mutex<ZoetSyncPayload>,
    on_applied: Mutex<Option<Arc<dyn Fn(&ZoetSyncPayload) + Send + Sync>>>,
}

impl ZoetSyncAdapter {
    fn new(mirror_path: PathBuf) -> Self {
        let initial = load_sync_payload(&mirror_path).unwrap_or_default();
        Self {
            mirror_path,
            state: Mutex::new(initial),
            on_applied: Mutex::new(None),
        }
    }

    fn set_on_applied(&self, cb: Arc<dyn Fn(&ZoetSyncPayload) + Send + Sync>) {
        if let Ok(mut guard) = self.on_applied.lock() {
            *guard = Some(cb);
        }
    }

    fn snapshot(&self) -> ZoetSyncPayload {
        self.state.lock().map(|g| g.clone()).unwrap_or_default()
    }

    fn update_local(
        &self,
        settings: Option<serde_json::Value>,
        settings_updated_at: i64,
        recent_media: Vec<SyncedRecentItem>,
    ) -> Result<bool, String> {
        let mut guard = self.state.lock().map_err(|_| "sync state lock poisoned".to_string())?;
        let mut next = guard.clone();

        if let Some(new_settings) = settings {
            let ts = if settings_updated_at > 0 {
                settings_updated_at
            } else {
                now_millis()
            };
            if ts >= next.settings_updated_at || next.settings.is_none() {
                next.settings = Some(new_settings);
                next.settings_updated_at = ts;
            }
        }

        next.recent_media = merge_recent_lists(&next.recent_media, &sanitize_recent_list(&recent_media));
        if *guard == next {
            return Ok(false);
        }
        *guard = next.clone();
        drop(guard);
        persist_sync_payload(&self.mirror_path, &next).map_err(|e| e.to_string())?;
        Ok(true)
    }
}

impl SyncAdapter for ZoetSyncAdapter {
    fn export_local(&self, _include_secrets: bool) -> id_client::Result<serde_json::Value> {
        let snap = self.snapshot();
        Ok(serde_json::to_value(&snap)?)
    }

    fn merge(
        &self,
        local: &serde_json::Value,
        remote: &serde_json::Value,
        _include_secrets: bool,
    ) -> id_client::Result<serde_json::Value> {
        let local_doc: ZoetSyncPayload = if local.is_null() {
            ZoetSyncPayload::default()
        } else {
            serde_json::from_value(local.clone())?
        };
        let remote_doc: ZoetSyncPayload = if remote.is_null() {
            ZoetSyncPayload::default()
        } else {
            serde_json::from_value(remote.clone())?
        };
        let merged = merge_payloads(&local_doc, &remote_doc);
        Ok(serde_json::to_value(&merged)?)
    }

    fn apply_remote(&self, data: &serde_json::Value, _include_secrets: bool) -> id_client::Result<()> {
        if data.is_null() {
            return Ok(());
        }
        let remote_doc: ZoetSyncPayload = serde_json::from_value(data.clone())?;

        let applied = {
            let mut guard = self
                .state
                .lock()
                .map_err(|_| id_client::IdError::Storage("sync state lock poisoned".to_string()))?;
            let merged = merge_payloads(&guard, &remote_doc);
            if *guard == merged {
                return Ok(());
            }
            *guard = merged.clone();
            merged
        };

        persist_sync_payload(&self.mirror_path, &applied)
            .map_err(|e| id_client::IdError::Storage(e.to_string()))?;

        if let Ok(cb_guard) = self.on_applied.lock() {
            if let Some(cb) = cb_guard.as_ref() {
                cb(&applied);
            }
        }
        Ok(())
    }
}

pub struct ZoetAccount {
    manager: Arc<IdManager>,
    adapter: Arc<ZoetSyncAdapter>,
}

impl ZoetAccount {
    pub fn init(app_data_dir: &Path, app_handle: Option<AppHandle>) -> Result<Arc<Self>, String> {
        let id_dir = app_data_dir.join("id");
        let adapter = Arc::new(ZoetSyncAdapter::new(id_dir.join("zoet-sync-state.json")));

        if let Some(handle) = app_handle.clone() {
            let emit_handle = handle.clone();
            adapter.set_on_applied(Arc::new(move |payload| {
                let _ = emit_handle.emit(ACCOUNT_SYNC_APPLIED_EVENT, payload.clone());
            }));
        }

        let config = ManagerConfig::new(ZOET_APP_ID, "Zoet", id_dir);
        let manager = IdManager::new(config, adapter.clone()).map_err(|e| e.to_string())?;

        if let Some(handle) = app_handle {
            manager.add_status_listener(Arc::new(move |status| {
                let _ = handle.emit(ACCOUNT_STATUS_EVENT, status);
            }));
        }

        Ok(Arc::new(Self { manager, adapter }))
    }

    pub fn handle_deep_link(&self, raw_url: &str) -> Result<Option<AccountStatus>, String> {
        let trimmed = raw_url.trim();
        let lower = trimmed.to_ascii_lowercase();
        if !lower.starts_with(&format!("{ZOET_SCHEME}://")) {
            return Ok(None);
        }
        let status = self
            .manager
            .handle_deep_link(trimmed, ZOET_SCHEME)
            .map_err(|e| e.to_string())?;
        Ok(Some(status))
    }

    pub fn status(&self) -> AccountStatus {
        self.manager.status()
    }

    pub fn local_state(&self) -> ZoetSyncPayload {
        self.adapter.snapshot()
    }
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn load_sync_payload(path: &Path) -> std::io::Result<ZoetSyncPayload> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(ZoetSyncPayload::default()),
        Err(e) => Err(e),
    }
}

fn persist_sync_payload(path: &Path, payload: &ZoetSyncPayload) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("json.tmp");
    let data = serde_json::to_vec_pretty(payload)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;
    fs::write(&tmp, data)?;
    fs::rename(&tmp, path)?;
    Ok(())
}

fn normalize_recent_key(item: &SyncedRecentItem) -> String {
    item.file_name.trim().to_ascii_lowercase()
}

fn item_timestamp(item: &SyncedRecentItem) -> i64 {
    item.updated_at.max(item.removed_at.unwrap_or(0))
}

fn sanitize_recent_list(items: &[SyncedRecentItem]) -> Vec<SyncedRecentItem> {
    let mut by_key: BTreeMap<String, SyncedRecentItem> = BTreeMap::new();
    for item in items {
        let trimmed_name = item.file_name.trim();
        if trimmed_name.is_empty() {
            continue;
        }
        let cleaned = SyncedRecentItem {
            file_name: trimmed_name.to_string(),
            title: if item.title.trim().is_empty() {
                trimmed_name.to_string()
            } else {
                item.title.trim().to_string()
            },
            last_position: if item.last_position.is_finite() && item.last_position >= 0.0 {
                item.last_position
            } else {
                0.0
            },
            duration: if item.duration.is_finite() && item.duration >= 0.0 {
                item.duration
            } else {
                0.0
            },
            updated_at: item.updated_at.max(0),
            removed_at: item.removed_at.filter(|ts| *ts > 0),
        };
        let key = normalize_recent_key(&cleaned);
        match by_key.get(&key) {
            Some(prev) if item_timestamp(prev) > item_timestamp(&cleaned) => {}
            _ => {
                by_key.insert(key, cleaned);
            }
        }
    }
    trim_recent_entries(by_key.into_values().collect())
}

fn trim_recent_entries(items: Vec<SyncedRecentItem>) -> Vec<SyncedRecentItem> {
    let mut active = Vec::new();
    let mut removed = Vec::new();
    for item in items {
        let deleted = item.removed_at.map(|r| r >= item.updated_at).unwrap_or(false);
        if deleted {
            removed.push(item);
        } else {
            active.push(item);
        }
    }
    active.sort_by(|a, b| {
        b.updated_at
            .cmp(&a.updated_at)
            .then_with(|| a.file_name.cmp(&b.file_name))
    });
    active.truncate(MAX_ACTIVE_RECENT);

    removed.sort_by(|a, b| {
        item_timestamp(b)
            .cmp(&item_timestamp(a))
            .then_with(|| a.file_name.cmp(&b.file_name))
    });
    removed.truncate(MAX_TOMBSTONES);

    active.extend(removed);
    active
}

fn merge_recent_lists(local: &[SyncedRecentItem], remote: &[SyncedRecentItem]) -> Vec<SyncedRecentItem> {
    let mut by_key: BTreeMap<String, SyncedRecentItem> = BTreeMap::new();
    for item in local.iter().chain(remote.iter()) {
        let key = normalize_recent_key(item);
        if key.is_empty() {
            continue;
        }
        match by_key.get(&key) {
            Some(prev) => {
                let prev_ts = item_timestamp(prev);
                let next_ts = item_timestamp(item);
                let prefer_next = next_ts > prev_ts
                    || (next_ts == prev_ts
                        && item.removed_at.unwrap_or(0) > prev.removed_at.unwrap_or(0));
                if prefer_next {
                    by_key.insert(key, item.clone());
                }
            }
            None => {
                by_key.insert(key, item.clone());
            }
        }
    }
    trim_recent_entries(by_key.into_values().collect())
}

pub fn merge_payloads(local: &ZoetSyncPayload, remote: &ZoetSyncPayload) -> ZoetSyncPayload {
    let (settings, settings_updated_at) =
        match (&local.settings, &remote.settings) {
            (Some(l), Some(r)) => {
                if remote.settings_updated_at > local.settings_updated_at {
                    (Some(r.clone()), remote.settings_updated_at)
                } else {
                    (Some(l.clone()), local.settings_updated_at)
                }
            }
            (Some(l), None) => (Some(l.clone()), local.settings_updated_at),
            (None, Some(r)) => (Some(r.clone()), remote.settings_updated_at),
            (None, None) => (None, 0),
        };

    ZoetSyncPayload {
        settings,
        settings_updated_at,
        recent_media: merge_recent_lists(&local.recent_media, &remote.recent_media),
    }
}

pub fn open_http_url_in_browser(raw: &str) -> id_client::Result<()> {
    let parsed = Url::parse(raw.trim())
        .map_err(|e| id_client::IdError::InvalidServerUrl(format!("invalid URL: {e}")))?;
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return Err(id_client::IdError::InvalidServerUrl(
            "only http(s):// URLs may be opened in browser".to_string(),
        ));
    }
    let url_str = parsed.to_string();

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("/usr/bin/open")
            .arg(&url_str)
            .spawn()
            .map_err(|e| id_client::IdError::Transport(format!("open browser failed: {e}")))?;
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &url_str])
            .spawn()
            .map_err(|e| id_client::IdError::Transport(format!("open browser failed: {e}")))?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&url_str)
            .spawn()
            .map_err(|e| id_client::IdError::Transport(format!("open browser failed: {e}")))?;
    }
    #[cfg(target_os = "ios")]
    {
        let _ = url_str;
    }
    Ok(())
}

/// Best-effort user-scoped URL scheme registration on Windows (`HKCU\Software\Classes\zoet`).
pub fn ensure_windows_url_scheme_registered() {
    id_client::register_windows_url_scheme(ZOET_SCHEME, "Zoet Protocol");
}

pub fn process_startup_deep_links(account: &ZoetAccount, args: impl IntoIterator<Item = String>) {
    for arg in args {
        match account.handle_deep_link(&arg) {
            Ok(Some(_)) => {
                info!(url = %arg, "processed startup zoet:// deep link");
            }
            Ok(None) => {}
            Err(err) => {
                warn!(url = %arg, error = %err, "failed to handle startup zoet:// deep link");
            }
        }
    }
}

pub fn handle_app_deep_links(app: &AppHandle, urls: &[Url]) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    for url in urls {
        if url.scheme().eq_ignore_ascii_case(ZOET_SCHEME) {
            match state.account.handle_deep_link(url.as_str()) {
                Ok(Some(_)) => {
                    info!(url = %url, "processed zoet:// deep link");
                }
                Ok(None) => {}
                Err(err) => {
                    warn!(url = %url, error = %err, "failed to handle zoet:// deep link");
                }
            }
        }
    }
}

#[tauri::command]
pub async fn account_get_status(state: State<'_, AppState>) -> Result<AccountStatus, String> {
    Ok(state.account.status())
}

#[tauri::command]
pub async fn account_get_local_state(state: State<'_, AppState>) -> Result<ZoetSyncPayload, String> {
    Ok(state.account.local_state())
}

#[tauri::command]
pub async fn account_connect_server(
    state: State<'_, AppState>,
    server_url: String,
) -> Result<AccountStatus, String> {
    let mgr = Arc::clone(&state.account.manager);
    tauri::async_runtime::spawn_blocking(move || mgr.connect_server(&server_url))
        .await
        .map_err(|e| format!("task join failed: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn account_disconnect_server(state: State<'_, AppState>) -> Result<AccountStatus, String> {
    let mgr = Arc::clone(&state.account.manager);
    tauri::async_runtime::spawn_blocking(move || mgr.disconnect_server())
        .await
        .map_err(|e| format!("task join failed: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn account_sign_out(state: State<'_, AppState>) -> Result<AccountStatus, String> {
    let mgr = Arc::clone(&state.account.manager);
    tauri::async_runtime::spawn_blocking(move || mgr.sign_out())
        .await
        .map_err(|e| format!("task join failed: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn account_start_browser_sign_in(state: State<'_, AppState>) -> Result<String, String> {
    let mgr = Arc::clone(&state.account.manager);
    tauri::async_runtime::spawn_blocking(move || {
        mgr.start_browser_sign_in(|url| open_http_url_in_browser(url))
    })
    .await
    .map_err(|e| format!("task join failed: {e}"))?
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn account_start_device_sign_in(
    state: State<'_, AppState>,
) -> Result<PendingDeviceFlow, String> {
    let mgr = Arc::clone(&state.account.manager);
    tauri::async_runtime::spawn_blocking(move || mgr.start_device_sign_in())
        .await
        .map_err(|e| format!("task join failed: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn account_cancel_device_sign_in(
    state: State<'_, AppState>,
) -> Result<AccountStatus, String> {
    state
        .account
        .manager
        .cancel_device_sign_in()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn account_login_with_recovery_key(
    state: State<'_, AppState>,
    handle: String,
    recovery_key: String,
) -> Result<AccountStatus, String> {
    let mgr = Arc::clone(&state.account.manager);
    tauri::async_runtime::spawn_blocking(move || mgr.login_with_recovery_key(&handle, &recovery_key))
        .await
        .map_err(|e| format!("task join failed: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn account_unlock_with_recovery_key(
    state: State<'_, AppState>,
    recovery_key: String,
) -> Result<AccountStatus, String> {
    let mgr = Arc::clone(&state.account.manager);
    tauri::async_runtime::spawn_blocking(move || mgr.unlock_vault_with_recovery_key(&recovery_key))
        .await
        .map_err(|e| format!("task join failed: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn account_refresh_status(state: State<'_, AppState>) -> Result<AccountStatus, String> {
    let mgr = Arc::clone(&state.account.manager);
    tauri::async_runtime::spawn_blocking(move || mgr.refresh_status())
        .await
        .map_err(|e| format!("task join failed: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn account_revoke_session(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<AccountStatus, String> {
    let mgr = Arc::clone(&state.account.manager);
    tauri::async_runtime::spawn_blocking(move || mgr.revoke_session(&session_id))
        .await
        .map_err(|e| format!("task join failed: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn account_set_sync_paused(
    state: State<'_, AppState>,
    paused: bool,
) -> Result<AccountStatus, String> {
    state
        .account
        .manager
        .set_sync_paused(paused)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn account_sync_now(state: State<'_, AppState>) -> Result<AccountStatus, String> {
    let mgr = Arc::clone(&state.account.manager);
    tauri::async_runtime::spawn_blocking(move || mgr.sync_now())
        .await
        .map_err(|e| format!("task join failed: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn account_update_local_state(
    state: State<'_, AppState>,
    settings: Option<serde_json::Value>,
    settings_updated_at: i64,
    recent_media: Vec<SyncedRecentItem>,
) -> Result<(), String> {
    let changed = state
        .account
        .adapter
        .update_local(settings, settings_updated_at, recent_media)?;
    if changed {
        state.account.manager.notify_local_change();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn pure_local_default_and_merge_lww_work_without_network() {
        let dir = std::env::temp_dir().join(format!("zoet-account-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let account = ZoetAccount::init(&dir, None).expect("init account");

        let st = account.status();
        assert!(!st.configured);
        assert!(!st.signed_in);
        assert_eq!(st.server_url, "");

        let local = ZoetSyncPayload {
            settings: Some(json!({"language": "en", "volume": 80})),
            settings_updated_at: 100,
            recent_media: vec![SyncedRecentItem {
                file_name: "ep01.mkv".into(),
                title: "Episode 1".into(),
                last_position: 120.0,
                duration: 1400.0,
                updated_at: 200,
                removed_at: None,
            }],
        };
        let remote = ZoetSyncPayload {
            settings: Some(json!({"language": "zh", "volume": 90})),
            settings_updated_at: 300,
            recent_media: vec![
                SyncedRecentItem {
                    file_name: "ep01.mkv".into(),
                    title: "Episode 1".into(),
                    last_position: 180.0,
                    duration: 1400.0,
                    updated_at: 250,
                    removed_at: None,
                },
                SyncedRecentItem {
                    file_name: "ep02.mkv".into(),
                    title: "Episode 2".into(),
                    last_position: 10.0,
                    duration: 1400.0,
                    updated_at: 260,
                    removed_at: Some(280),
                },
            ],
        };

        let merged = merge_payloads(&local, &remote);
        assert_eq!(merged.settings_updated_at, 300);
        assert_eq!(merged.settings.as_ref().unwrap()["language"], "zh");
        assert_eq!(merged.recent_media.len(), 2);
        assert_eq!(merged.recent_media[0].file_name, "ep01.mkv");
        assert_eq!(merged.recent_media[0].last_position, 180.0);
        assert_eq!(merged.recent_media[1].file_name, "ep02.mkv");
        assert_eq!(merged.recent_media[1].removed_at, Some(280));

        // Merge is idempotent & commutative
        assert_eq!(merge_payloads(&remote, &local), merged);

        // Unrelated paths do not trigger deep link; zoet://connect parsing and invalid URLs stay offline-safe
        assert!(account.handle_deep_link("/tmp/video.mp4").unwrap().is_none());
        assert_eq!(
            id_client::parse_connect_deep_link(
                "zoet://account/connect?server=https://account.example.com/",
                "zoet"
            )
            .unwrap(),
            "https://account.example.com"
        );
        assert!(account
            .handle_deep_link("zoet://account/connect?server=http://")
            .is_err());

        // Offline adapter persistence & apply_remote round-trip
        assert!(account
            .adapter
            .update_local(
                Some(json!({"language": "en"})),
                100,
                vec![SyncedRecentItem {
                    file_name: "movie.mp4".into(),
                    title: "Movie".into(),
                    last_position: 42.0,
                    duration: 3600.0,
                    updated_at: 100,
                    removed_at: None,
                }]
            )
            .unwrap());
        let remote_val = serde_json::to_value(&remote).unwrap();
        account.adapter.apply_remote(&remote_val, false).unwrap();
        let snap = account.local_state();
        assert_eq!(snap.settings_updated_at, 300);
        assert_eq!(snap.recent_media.len(), 3);

        let _ = fs::remove_dir_all(&dir);
    }
}
