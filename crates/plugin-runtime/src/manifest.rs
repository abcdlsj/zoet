use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};

use semver::Version;
use serde::{Deserialize, Serialize};
use url::Url;

use crate::PluginRuntimeError;

/// Provenance of a discovered plugin directory.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PluginSource {
    Official,
    Local,
}

/// Directory to scan for plugin manifests alongside its provenance tag.
#[derive(Debug, Clone)]
pub struct PluginSearchDir {
    pub path: PathBuf,
    pub source: PluginSource,
}

/// Plugin manifest schema matching `docs/DESIGN.md` section 5.2.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub description: Option<String>,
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
    /// Allowed host/origin patterns (e.g. `"*"`, `"192.168.*"`, `"https://nas.example.com"`).
    #[serde(default)]
    pub network: Vec<String>,
    /// Declares that the plugin may request explicit user trust for self-signed HTTPS origins.
    #[serde(default)]
    pub allow_self_signed_tls: bool,
    #[serde(default)]
    pub storage: bool,
    #[serde(default)]
    pub player: bool,
    #[serde(default)]
    pub overlay: bool,
}

/// Discovered and validated plugin descriptor.
#[derive(Debug, Clone)]
pub struct InstalledPlugin {
    pub manifest: PluginManifest,
    pub root_dir: PathBuf,
    pub sidebar_icon_svg: Option<String>,
    pub source: PluginSource,
}

/// Public summary exposed to the desktop Plugins UI (never leaks local disk paths).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginDescriptor {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: Option<String>,
    pub entry_url: String,
    pub sidebar_label: String,
    pub sidebar_icon_svg: Option<String>,
    pub permissions: PluginPermissions,
    pub source: PluginSource,
    pub enabled: bool,
}

/// Builds the webview-loadable entry URL for a plugin.
///
/// Windows WebView2 (and Android) cannot intercept arbitrary non-HTTP custom schemes directly;
/// `wry` maps `plugin://` to `http://plugin.localhost/...` and rewrites incoming requests back
/// to `plugin://localhost/...`. macOS and Linux load `plugin://<id>/<entry>` natively.
pub fn format_plugin_entry_url(plugin_id: &str, entry: &str, use_localhost_origin: bool) -> String {
    let entry = entry.trim_start_matches('/');
    if use_localhost_origin {
        format!("http://plugin.localhost/{plugin_id}/{entry}")
    } else {
        format!("plugin://{plugin_id}/{entry}")
    }
}

pub fn plugin_entry_url(plugin_id: &str, entry: &str) -> String {
    format_plugin_entry_url(
        plugin_id,
        entry,
        cfg!(any(target_os = "windows", target_os = "android")),
    )
}

impl InstalledPlugin {
    pub fn to_descriptor(&self, enabled: bool) -> PluginDescriptor {
        PluginDescriptor {
            id: self.manifest.id.clone(),
            name: self.manifest.name.clone(),
            version: self.manifest.version.clone(),
            description: self.manifest.description.clone(),
            entry_url: plugin_entry_url(&self.manifest.id, &self.manifest.entry),
            sidebar_label: self
                .manifest
                .sidebar
                .as_ref()
                .map(|s| s.label.clone())
                .unwrap_or_else(|| self.manifest.name.clone()),
            sidebar_icon_svg: self.sidebar_icon_svg.clone(),
            permissions: self.manifest.permissions.clone(),
            source: self.source,
            enabled,
        }
    }
}

/// Validates a `PluginManifest` against security and semver compatibility rules.
pub fn validate_manifest(
    manifest: &PluginManifest,
    host_version: &str,
) -> Result<(), PluginRuntimeError> {
    if !is_valid_plugin_id(&manifest.id) {
        return Err(PluginRuntimeError::InvalidManifest(format!(
            "invalid plugin id '{}': must be 2-64 lowercase alphanumeric/dot/hyphen chars",
            manifest.id
        )));
    }
    if manifest.name.trim().is_empty() {
        return Err(PluginRuntimeError::InvalidManifest(
            "plugin name must not be empty".into(),
        ));
    }
    Version::parse(&manifest.version)
        .map_err(|e| PluginRuntimeError::InvalidManifest(format!("invalid plugin version: {e}")))?;
    let min_host = Version::parse(&manifest.min_host_version)
        .map_err(|e| PluginRuntimeError::InvalidManifest(format!("invalid minHostVersion: {e}")))?;
    let current_host = Version::parse(host_version)
        .map_err(|e| PluginRuntimeError::InvalidManifest(format!("invalid host version: {e}")))?;
    if current_host < min_host {
        return Err(PluginRuntimeError::InvalidManifest(format!(
            "plugin '{}' requires host >= {}, current host is {}",
            manifest.id, min_host, current_host
        )));
    }

    validate_relative_asset_path(&manifest.entry, "entry")?;
    if let Some(sidebar) = &manifest.sidebar {
        if sidebar.label.trim().is_empty() {
            return Err(PluginRuntimeError::InvalidManifest(
                "sidebar label must not be empty".into(),
            ));
        }
        validate_relative_asset_path(&sidebar.icon, "sidebar.icon")?;
    }

    Ok(())
}

/// Checks whether a target HTTP(S) URL is permitted by `permissions.network`.
pub fn is_url_permitted(permissions: &PluginPermissions, target: &Url) -> bool {
    if !matches!(target.scheme(), "http" | "https") {
        return false;
    }
    let Some(host) = target.host_str() else {
        return false;
    };
    let host_lower = host.to_ascii_lowercase();
    let origin = format!(
        "{}://{}{}",
        target.scheme(),
        host_lower,
        target.port().map(|p| format!(":{p}")).unwrap_or_default()
    );

    permissions.network.iter().any(|raw_pattern| {
        let pattern = raw_pattern.trim().to_ascii_lowercase();
        if pattern == "*"
            || pattern == "http://*" && target.scheme() == "http"
            || pattern == "https://*" && target.scheme() == "https"
        {
            return true;
        }
        if pattern.starts_with("http://") || pattern.starts_with("https://") {
            let trimmed = pattern.trim_end_matches('/');
            if let Some(prefix) = trimmed.strip_suffix('*') {
                return target.as_str().to_ascii_lowercase().starts_with(prefix);
            }
            return origin == trimmed || target.as_str().to_ascii_lowercase().starts_with(trimmed);
        }
        if let Some(suffix) = pattern.strip_prefix("*.") {
            return host_lower == suffix || host_lower.ends_with(&format!(".{suffix}"));
        }
        if let Some(prefix) = pattern.strip_suffix(".*") {
            return host_lower.starts_with(&format!("{prefix}."));
        }
        host_lower == pattern
    })
}

fn is_valid_plugin_id(id: &str) -> bool {
    if id.len() < 2
        || id.len() > 64
        || id.contains("..")
        || id == "localhost"
        || id == "plugin.localhost"
    {
        return false;
    }
    let bytes = id.as_bytes();
    let first = bytes[0];
    let last = bytes[bytes.len() - 1];
    if !first.is_ascii_lowercase() && !first.is_ascii_digit() {
        return false;
    }
    if !last.is_ascii_lowercase() && !last.is_ascii_digit() {
        return false;
    }
    bytes.iter().all(|&b| {
        b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-' || b == b'_'
    })
}

fn validate_relative_asset_path(rel: &str, field: &str) -> Result<(), PluginRuntimeError> {
    if rel.trim().is_empty() || rel.starts_with('/') || rel.starts_with('\\') {
        return Err(PluginRuntimeError::InvalidManifest(format!(
            "{field} must be a non-empty relative path"
        )));
    }
    for comp in Path::new(rel).components() {
        match comp {
            Component::Normal(_) | Component::CurDir => {}
            _ => {
                return Err(PluginRuntimeError::InvalidManifest(format!(
                    "{field} must not contain parent or root path components"
                )));
            }
        }
    }
    Ok(())
}

/// Diagnostic record captured when a discovered plugin directory fails manifest
/// parsing or validation so the Plugins UI can surface actionable errors.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PluginLoadError {
    pub dir: String,
    pub source: PluginSource,
    pub error: String,
}

/// Discovers plugins from configured directories and serves sandboxed static assets
/// for the `plugin://<id>/<path>` custom URI scheme.
#[derive(Debug, Clone)]
pub struct PluginCatalog {
    host_version: String,
    plugins: HashMap<String, InstalledPlugin>,
    load_errors: Vec<PluginLoadError>,
}

impl PluginCatalog {
    pub fn load_from_dirs(dirs: &[PathBuf], host_version: impl Into<String>) -> Self {
        let search_dirs: Vec<PluginSearchDir> = dirs
            .iter()
            .cloned()
            .map(|path| PluginSearchDir {
                path,
                source: PluginSource::Local,
            })
            .collect();
        Self::load_from_sources(&search_dirs, host_version)
    }

    pub fn load_from_sources(dirs: &[PluginSearchDir], host_version: impl Into<String>) -> Self {
        let host_version = host_version.into();
        let mut plugins = HashMap::new();
        let mut load_errors = Vec::new();

        for search_dir in dirs {
            if !search_dir.path.is_dir() {
                continue;
            }
            let Ok(entries) = fs::read_dir(&search_dir.path) else {
                continue;
            };
            for entry in entries.flatten() {
                let plugin_dir = entry.path();
                if !plugin_dir.is_dir() {
                    continue;
                }
                let manifest_path = plugin_dir.join("manifest.json");
                if !manifest_path.is_file() {
                    continue;
                }
                match load_single_plugin(
                    &plugin_dir,
                    &manifest_path,
                    &host_version,
                    search_dir.source,
                ) {
                    Ok(installed) => {
                        plugins.insert(installed.manifest.id.clone(), installed);
                    }
                    Err(err) => {
                        tracing::warn!(
                            dir = %plugin_dir.display(),
                            error = %err,
                            "skipping invalid plugin directory"
                        );
                        let dir_label = plugin_dir
                            .file_name()
                            .map(|n| n.to_string_lossy().into_owned())
                            .unwrap_or_else(|| plugin_dir.display().to_string());
                        load_errors.push(PluginLoadError {
                            dir: dir_label,
                            source: search_dir.source,
                            error: err.to_string(),
                        });
                    }
                }
            }
        }

        load_errors.sort_by(|a, b| a.dir.cmp(&b.dir));
        Self {
            host_version,
            plugins,
            load_errors,
        }
    }

    pub fn load_errors(&self) -> &[PluginLoadError] {
        &self.load_errors
    }

    pub fn host_version(&self) -> &str {
        &self.host_version
    }

    pub fn list(&self) -> Vec<PluginDescriptor> {
        self.list_with_state(&HashSet::new())
    }

    pub fn list_with_state(&self, disabled_ids: &HashSet<String>) -> Vec<PluginDescriptor> {
        let mut out: Vec<PluginDescriptor> = self
            .plugins
            .values()
            .map(|p| p.to_descriptor(!disabled_ids.contains(&p.manifest.id)))
            .collect();
        out.sort_by(|a, b| a.name.cmp(&b.name));
        out
    }

    pub fn get(&self, plugin_id: &str) -> Option<&InstalledPlugin> {
        self.plugins.get(plugin_id)
    }

    /// Reads a static asset strictly confined to `plugin_id`'s root directory.
    /// Rejects path traversal and symlinks escaping the plugin directory.
    pub fn read_asset(
        &self,
        plugin_id: &str,
        raw_path: &str,
    ) -> Result<(Vec<u8>, &'static str), PluginRuntimeError> {
        let plugin = self
            .plugins
            .get(plugin_id)
            .ok_or_else(|| PluginRuntimeError::PluginNotFound(plugin_id.to_string()))?;

        let trimmed = raw_path
            .split('?')
            .next()
            .unwrap_or(raw_path)
            .trim_start_matches('/');
        let rel = if trimmed.is_empty() {
            plugin.manifest.entry.as_str()
        } else {
            trimmed
        };

        validate_relative_asset_path(rel, "asset path")?;

        let canonical_root = plugin.root_dir.canonicalize().map_err(|e| {
            PluginRuntimeError::AssetError(format!("failed to canonicalize plugin root: {e}"))
        })?;
        let candidate = canonical_root.join(rel).canonicalize().map_err(|_| {
            PluginRuntimeError::AssetNotFound {
                plugin_id: plugin_id.to_string(),
                path: rel.to_string(),
            }
        })?;

        if !candidate.starts_with(&canonical_root) {
            return Err(PluginRuntimeError::PermissionDenied {
                plugin_id: plugin_id.to_string(),
                capability: format!("asset path escapes sandbox: {rel}"),
            });
        }

        let bytes = fs::read(&candidate).map_err(|e| {
            PluginRuntimeError::AssetError(format!("failed to read plugin asset: {e}"))
        })?;
        Ok((bytes, mime_for_path(&candidate)))
    }
}

fn load_single_plugin(
    plugin_dir: &Path,
    manifest_path: &Path,
    host_version: &str,
    source: PluginSource,
) -> Result<InstalledPlugin, PluginRuntimeError> {
    let raw = fs::read_to_string(manifest_path)
        .map_err(|e| PluginRuntimeError::InvalidManifest(format!("cannot read manifest: {e}")))?;
    let manifest: PluginManifest = serde_json::from_str(&raw)
        .map_err(|e| PluginRuntimeError::InvalidManifest(format!("malformed JSON: {e}")))?;
    validate_manifest(&manifest, host_version)?;

    let canonical_root = plugin_dir.canonicalize().map_err(|e| {
        PluginRuntimeError::InvalidManifest(format!("cannot resolve plugin dir: {e}"))
    })?;
    let entry_path = canonical_root
        .join(&manifest.entry)
        .canonicalize()
        .map_err(|_| {
            PluginRuntimeError::InvalidManifest(format!(
                "entry file '{}' not found",
                manifest.entry
            ))
        })?;
    if !entry_path.starts_with(&canonical_root) {
        return Err(PluginRuntimeError::InvalidManifest(
            "entry file escapes plugin directory".into(),
        ));
    }

    let sidebar_icon_svg = manifest.sidebar.as_ref().and_then(|sidebar| {
        let icon_path = canonical_root.join(&sidebar.icon).canonicalize().ok()?;
        if icon_path.starts_with(&canonical_root) {
            fs::read_to_string(icon_path).ok()
        } else {
            None
        }
    });

    Ok(InstalledPlugin {
        manifest,
        root_dir: canonical_root,
        sidebar_icon_svg,
        source,
    })
}

fn mime_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("html") | Some("htm") => "text/html; charset=utf-8",
        Some("js") | Some("mjs") => "application/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") => "application/json; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("woff2") => "font/woff2",
        Some("wasm") => "application/wasm",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn valid_manifest() -> PluginManifest {
        PluginManifest {
            id: "media.emby".into(),
            name: "Emby".into(),
            version: "0.1.0".into(),
            description: Some("Emby media server client".into()),
            min_host_version: "0.1.0".into(),
            entry: "index.html".into(),
            sidebar: Some(SidebarEntry {
                label: "Emby".into(),
                icon: "icon.svg".into(),
            }),
            permissions: PluginPermissions {
                network: vec!["127.0.0.1".into(), "*.local".into()],
                allow_self_signed_tls: true,
                storage: true,
                player: true,
                overlay: false,
            },
        }
    }

    #[test]
    fn rejects_invalid_ids_path_traversal_and_incompatible_host_versions() {
        assert!(validate_manifest(&valid_manifest(), "0.1.0").is_ok());

        let mut bad_id = valid_manifest();
        bad_id.id = "../escape".into();
        assert!(validate_manifest(&bad_id, "0.1.0").is_err());

        let mut bad_entry = valid_manifest();
        bad_entry.entry = "../secret.txt".into();
        assert!(validate_manifest(&bad_entry, "0.1.0").is_err());

        let mut future_host = valid_manifest();
        future_host.min_host_version = "2.0.0".into();
        assert!(validate_manifest(&future_host, "0.1.0").is_err());

        let mut reserved_id = valid_manifest();
        reserved_id.id = "localhost".into();
        assert!(validate_manifest(&reserved_id, "0.1.0").is_err());
    }

    #[test]
    fn formats_plugin_entry_urls_for_native_and_windows_webview2() {
        assert_eq!(
            format_plugin_entry_url("media.emby", "/index.html", false),
            "plugin://media.emby/index.html"
        );
        assert_eq!(
            format_plugin_entry_url("media.emby", "index.html", true),
            "http://plugin.localhost/media.emby/index.html"
        );
    }

    #[test]
    fn enforces_network_allowlist_and_blocks_non_http_schemes() {
        let perms = valid_manifest().permissions;
        assert!(is_url_permitted(
            &perms,
            &Url::parse("http://127.0.0.1:8096/Items").unwrap()
        ));
        assert!(is_url_permitted(
            &perms,
            &Url::parse("https://nas.local:8920/System/Info").unwrap()
        ));
        assert!(!is_url_permitted(
            &perms,
            &Url::parse("https://evil.example.com/steal").unwrap()
        ));
        assert!(!is_url_permitted(
            &perms,
            &Url::parse("file:///etc/passwd").unwrap()
        ));
    }

    #[test]
    fn catalog_serves_plugin_assets_and_blocks_traversal() {
        let tmp = std::env::temp_dir().join(format!("zoet-plugin-cat-{}", std::process::id()));
        let plugin_dir = tmp.join("media.sample");
        fs::create_dir_all(&plugin_dir).unwrap();
        fs::write(tmp.join("outside.txt"), "top-secret").unwrap();
        fs::write(plugin_dir.join("index.html"), "<h1>Hello</h1>").unwrap();
        fs::write(plugin_dir.join("icon.svg"), "<svg></svg>").unwrap();

        let mut m = valid_manifest();
        m.id = "media.sample".into();
        fs::write(
            plugin_dir.join("manifest.json"),
            serde_json::to_string(&m).unwrap(),
        )
        .unwrap();

        let catalog = PluginCatalog::load_from_dirs(std::slice::from_ref(&tmp), "0.1.0");
        assert_eq!(catalog.list().len(), 1);

        let (bytes, mime) = catalog.read_asset("media.sample", "/index.html").unwrap();
        assert_eq!(bytes, b"<h1>Hello</h1>");
        assert!(mime.starts_with("text/html"));

        assert!(catalog
            .read_asset("media.sample", "../outside.txt")
            .is_err());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn catalog_records_invalid_plugin_load_errors() {
        let tmp = std::env::temp_dir().join(format!("zoet-plugin-err-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let bad_dir = tmp.join("broken-plugin");
        fs::create_dir_all(&bad_dir).unwrap();
        fs::write(bad_dir.join("manifest.json"), "{ invalid json").unwrap();

        let catalog = PluginCatalog::load_from_dirs(std::slice::from_ref(&tmp), "0.1.0");
        assert!(catalog.list().is_empty());
        assert_eq!(catalog.load_errors().len(), 1);
        assert_eq!(catalog.load_errors()[0].dir, "broken-plugin");
        assert_eq!(catalog.load_errors()[0].source, PluginSource::Local);
        assert!(!catalog.load_errors()[0].error.is_empty());

        let _ = fs::remove_dir_all(&tmp);
    }
}
