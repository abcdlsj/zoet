//! Architectural boundary for Phase 2 sandboxed plugin runtime (`plugin://` protocol,
//! manifest validation, controlled HTTP proxy, and isolated plugin storage).
//!
//! No runtime implementation is provided in Phase 1; this crate establishes the
//! typed contracts between the desktop host and future media-source plugins.

use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Plugin manifest schema matching `docs/DESIGN.md` section 5.2.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub min_host_version: String,
    pub entry: String,
    pub sidebar: Option<SidebarEntry>,
    #[serde(default)]
    pub permissions: PluginPermissions,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SidebarEntry {
    pub label: String,
    pub icon: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginPermissions {
    #[serde(default)]
    pub network: Vec<String>,
    #[serde(default)]
    pub allow_self_signed_tls: bool,
    #[serde(default)]
    pub storage: bool,
    #[serde(default)]
    pub player: bool,
    #[serde(default)]
    pub overlay: bool,
}

/// Errors produced by plugin discovery, validation, or permission enforcement.
#[derive(Debug, Error)]
pub enum PluginRuntimeError {
    #[error("plugin runtime is not enabled in Phase 1")]
    NotImplemented,
    #[error("invalid plugin manifest: {0}")]
    InvalidManifest(String),
    #[error("permission denied for plugin '{plugin_id}': {capability}")]
    PermissionDenied {
        plugin_id: String,
        capability: String,
    },
}

/// Host contract for querying installed plugins in Browse Mode.
pub trait PluginRegistry: Send + Sync {
    fn list_plugins(&self) -> Result<Vec<PluginManifest>, PluginRuntimeError>;
}

/// No-op Phase 1 registry returning an empty plugin list so Browse Mode
/// naturally degrades to the minimalist local playback welcome view.
#[derive(Debug, Default)]
pub struct EmptyPluginRegistry;

impl PluginRegistry for EmptyPluginRegistry {
    fn list_plugins(&self) -> Result<Vec<PluginManifest>, PluginRuntimeError> {
        Ok(Vec::new())
    }
}
