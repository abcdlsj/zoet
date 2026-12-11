//! Sandboxed plugin runtime: directory discovery, `manifest.json` validation,
//! `plugin://` static asset serving, controlled `reqwest` CORS proxy (with
//! explicit self-signed TLS opt-in and cross-origin redirect auth stripping),
//! and per-plugin isolated SQLite (WAL) storage (`docs/DESIGN.md` chapter 5).
//!
//! This crate is strictly 100% media-source agnostic.

pub mod manifest;
pub mod proxy;
pub mod storage;

pub use manifest::{
    format_plugin_entry_url, is_url_permitted, plugin_entry_url, validate_manifest,
    InstalledPlugin, PluginCatalog, PluginDescriptor, PluginLoadError, PluginManifest,
    PluginPermissions, PluginSearchDir, PluginSource, SidebarEntry,
};
pub use proxy::{
    self_signed_allowed, url_origin, HttpProxyRequest, HttpProxyResponse, HttpResponseType,
    PluginHttpProxy,
};
pub use storage::PluginStorage;

use thiserror::Error;

/// Errors produced by plugin discovery, validation, asset serving, storage, or proxying.
#[derive(Debug, Error)]
pub enum PluginRuntimeError {
    #[error("invalid plugin manifest: {0}")]
    InvalidManifest(String),
    #[error("plugin '{0}' not found")]
    PluginNotFound(String),
    #[error("asset '{path}' not found in plugin '{plugin_id}'")]
    AssetNotFound { plugin_id: String, path: String },
    #[error("plugin asset error: {0}")]
    AssetError(String),
    #[error("permission denied for plugin '{plugin_id}': {capability}")]
    PermissionDenied {
        plugin_id: String,
        capability: String,
    },
    #[error("plugin storage error: {0}")]
    StorageError(String),
    #[error("plugin network proxy error: {0}")]
    NetworkError(String),
}
