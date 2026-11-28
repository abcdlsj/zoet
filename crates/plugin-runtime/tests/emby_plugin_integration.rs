use std::collections::HashMap;
use std::path::PathBuf;

use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use zoet_plugin_runtime::{
    HttpProxyRequest, HttpResponseType, PluginCatalog, PluginHttpProxy, PluginSearchDir,
    PluginSource, PluginStorage,
};

/// Verifies the real `plugins/official/emby` package loads cleanly through `PluginCatalog`,
/// serves sandboxed `plugin://` assets, proxies authenticated requests through
/// `PluginHttpProxy`, and persists isolated tokens/settings in SQLite WAL storage.
#[tokio::test]
async fn emby_plugin_manifest_assets_proxy_and_storage_end_to_end() {
    let plugins_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/official");
    let catalog = PluginCatalog::load_from_sources(
        &[PluginSearchDir {
            path: plugins_dir,
            source: PluginSource::Official,
        }],
        "0.1.0",
    );

    let emby = catalog
        .get("media.emby")
        .expect("official Emby plugin should load and validate");
    assert_eq!(emby.manifest.name, "Emby");
    assert_eq!(emby.source, PluginSource::Official);
    assert!(emby
        .manifest
        .description
        .as_deref()
        .is_some_and(|d| !d.is_empty()));
    assert!(emby.manifest.permissions.player);
    assert!(emby.manifest.permissions.storage);
    assert!(emby.manifest.permissions.allow_self_signed_tls);

    // Serve plugin:// static assets and confirm directory traversal is rejected.
    let (html, mime) = catalog.read_asset("media.emby", "/index.html").unwrap();
    assert!(mime.starts_with("text/html"));
    assert!(String::from_utf8_lossy(&html).contains("app.js"));
    assert!(catalog.read_asset("media.emby", "../Cargo.toml").is_err());

    // Spin up a minimal local HTTP server mimicking Emby auth + items endpoints.
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let server_task = tokio::spawn(async move {
        for _ in 0..2 {
            let Ok((mut stream, _)) = listener.accept().await else {
                break;
            };
            let mut buf = vec![0u8; 4096];
            let n = stream.read(&mut buf).await.unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]);
            let body = if req.starts_with("POST /Users/AuthenticateByName") {
                r#"{"AccessToken":"tok-rust-e2e","User":{"Id":"u1","Name":"demo"}}"#
            } else if req.starts_with("GET /Users/u1/Items") && req.contains("tok-rust-e2e") {
                r#"{"Items":[{"Id":"series-1","Name":"Frieren"}]}"#
            } else {
                r#"{"error":"unauthorized"}"#
            };
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = stream.write_all(resp.as_bytes()).await;
        }
    });

    let storage = PluginStorage::open_in_memory().unwrap();
    let proxy = PluginHttpProxy::new().unwrap();

    // 1. Authenticate via PluginHttpProxy.
    let auth_resp = proxy
        .fetch(
            "media.emby",
            &emby.manifest.permissions,
            &storage,
            HttpProxyRequest {
                url: format!("http://127.0.0.1:{port}/Users/AuthenticateByName"),
                method: "POST".into(),
                headers: HashMap::from([("Content-Type".into(), "application/json".into())]),
                body: Some(r#"{"Username":"demo","Pw":""}"#.into()),
                response_type: HttpResponseType::Text,
            },
        )
        .await
        .unwrap();
    assert_eq!(auth_resp.status, 200);
    let auth_json: Value = serde_json::from_str(&auth_resp.body).unwrap();
    let token = auth_json["AccessToken"].as_str().unwrap();

    // 2. Persist token in isolated plugin storage.
    storage
        .kv_set(
            "media.emby",
            "server",
            &json!(format!("http://127.0.0.1:{port}")),
        )
        .unwrap();
    storage.secret_set("media.emby", "token", token).unwrap();
    assert_eq!(
        storage
            .secret_get("media.emby", "token")
            .unwrap()
            .as_deref(),
        Some("tok-rust-e2e")
    );

    // 3. Fetch poster wall using stored secret.
    let items_resp = proxy
        .fetch(
            "media.emby",
            &emby.manifest.permissions,
            &storage,
            HttpProxyRequest {
                url: format!("http://127.0.0.1:{port}/Users/u1/Items"),
                method: "GET".into(),
                headers: HashMap::from([("X-Emby-Token".into(), token.to_string())]),
                body: None,
                response_type: HttpResponseType::Text,
            },
        )
        .await
        .unwrap();
    assert_eq!(items_resp.status, 200);
    assert!(items_resp.body.contains("Frieren"));

    server_task.await.unwrap();
}

#[test]
fn podcasts_official_plugin_loads_manifest_and_bundled_assets() {
    let plugins_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/official");
    let catalog = PluginCatalog::load_from_sources(
        &[PluginSearchDir {
            path: plugins_dir,
            source: PluginSource::Official,
        }],
        "0.1.0",
    );

    let podcasts = catalog
        .get("media.podcasts")
        .expect("official Podcasts plugin should load and validate");
    assert_eq!(podcasts.manifest.name, "Podcasts");
    assert_eq!(podcasts.source, PluginSource::Official);
    assert!(podcasts.manifest.permissions.player);
    assert!(podcasts.manifest.permissions.storage);
    assert!(!podcasts.manifest.permissions.allow_self_signed_tls);

    let (html, mime) = catalog.read_asset("media.podcasts", "/index.html").unwrap();
    assert!(mime.starts_with("text/html"));
    assert!(String::from_utf8_lossy(&html).contains("app.js"));
    assert!(catalog.read_asset("media.podcasts", "/dist/app.js").is_ok());
    assert!(catalog
        .read_asset("media.podcasts", "/dist/app.css")
        .is_ok());
    assert!(catalog
        .read_asset("media.podcasts", "../Cargo.toml")
        .is_err());
}

#[tokio::test]
async fn webdav_official_plugin_loads_assets_and_proxies_propfind() {
    let plugins_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/official");
    let catalog = PluginCatalog::load_from_sources(
        &[PluginSearchDir {
            path: plugins_dir,
            source: PluginSource::Official,
        }],
        "0.1.0",
    );

    let webdav = catalog
        .get("media.webdav")
        .expect("official WebDAV plugin should load and validate");
    assert_eq!(webdav.manifest.name, "WebDAV");
    assert_eq!(webdav.source, PluginSource::Official);
    assert!(webdav.manifest.permissions.player);
    assert!(webdav.manifest.permissions.storage);
    assert!(webdav.manifest.permissions.allow_self_signed_tls);

    let (html, mime) = catalog.read_asset("media.webdav", "/index.html").unwrap();
    assert!(mime.starts_with("text/html"));
    assert!(String::from_utf8_lossy(&html).contains("app.js"));
    assert!(catalog.read_asset("media.webdav", "/dist/app.js").is_ok());
    assert!(catalog.read_asset("media.webdav", "/dist/app.css").is_ok());
    assert!(catalog.read_asset("media.webdav", "../Cargo.toml").is_err());

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let server_task = tokio::spawn(async move {
        if let Ok((mut stream, _)) = listener.accept().await {
            let mut buf = vec![0u8; 4096];
            let n = stream.read(&mut buf).await.unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]);
            assert!(req.starts_with("PROPFIND /dav/ HTTP/1.1"), "req={req}");
            assert!(req.to_ascii_lowercase().contains("depth: 1"), "req={req}");
            let body = r#"<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:"><D:response><D:href>/dav/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response></D:multistatus>"#;
            let resp = format!(
                "HTTP/1.1 207 Multi-Status\r\nContent-Type: application/xml; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = stream.write_all(resp.as_bytes()).await;
        }
    });

    let storage = PluginStorage::open_in_memory().unwrap();
    let proxy = PluginHttpProxy::new().unwrap();
    let resp = proxy
        .fetch(
            "media.webdav",
            &webdav.manifest.permissions,
            &storage,
            HttpProxyRequest {
                url: format!("http://127.0.0.1:{port}/dav/"),
                method: "PROPFIND".into(),
                headers: HashMap::from([("Depth".into(), "1".into())]),
                body: Some(r#"<d:propfind xmlns:d="DAV:"><d:allprop/></d:propfind>"#.into()),
                response_type: HttpResponseType::Text,
            },
        )
        .await
        .unwrap();
    assert_eq!(resp.status, 207);
    assert!(resp.body.contains("multistatus"));
    server_task.await.unwrap();
}
