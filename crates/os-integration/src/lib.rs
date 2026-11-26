//! Architectural boundary for Phase 4 OS integrations:
//! - System Media Transport Controls (SMTC / NowPlaying / MPRIS)
//! - System Picture-in-Picture (PiP)
//! - Display sleep inhibitor during active playback
//! - OS keychain / credential manager wrapper

use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Metadata synchronized to the host OS media control center.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaMetadata {
    pub title: String,
    pub subtitle: Option<String>,
    pub duration_secs: Option<f64>,
    pub poster_url: Option<String>,
}

#[derive(Debug, Error)]
pub enum OsIntegrationError {
    #[error("OS integration feature is not implemented yet: {0}")]
    NotImplemented(&'static str),
}

/// Prevents the display from sleeping while video playback is active.
pub trait SleepInhibitor: Send + Sync {
    fn set_active(&self, active: bool) -> Result<(), OsIntegrationError>;
}

/// Synchronizes playback metadata and transport state with OS media controls.
pub trait MediaCenterBridge: Send + Sync {
    fn update_metadata(&self, metadata: &MediaMetadata) -> Result<(), OsIntegrationError>;
    fn update_playback(&self, playing: bool, position_secs: f64) -> Result<(), OsIntegrationError>;
}

/// Encrypted OS keychain storage partitioned by namespace (e.g. plugin ID).
pub trait SecretStore: Send + Sync {
    fn set(&self, namespace: &str, key: &str, value: &str) -> Result<(), OsIntegrationError>;
    fn get(&self, namespace: &str, key: &str) -> Result<Option<String>, OsIntegrationError>;
    fn delete(&self, namespace: &str, key: &str) -> Result<(), OsIntegrationError>;
}
