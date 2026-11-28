use std::collections::HashMap;
use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderName, HeaderValue, LOCATION};
use reqwest::redirect::Policy;
use reqwest::{Client, Method, StatusCode};
use serde::{Deserialize, Serialize};
use url::Url;

use crate::manifest::{is_url_permitted, PluginPermissions};
use crate::storage::PluginStorage;
use crate::PluginRuntimeError;

const MAX_REDIRECTS: usize = 10;

/// Time allowed to establish a TCP/TLS connection.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// Maximum idle gap between two reads of the response body.
const READ_TIMEOUT: Duration = Duration::from_secs(30);
/// Hard cap for one request including the full body. Large podcast feeds
/// (20 MB+ of uncompressed RSS) can take well over 30 seconds to download, so
/// this must stay generous; stalled transfers are caught by `READ_TIMEOUT`.
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(180);

/// Sensitive authentication headers stripped automatically when following
/// cross-origin HTTP redirects (`docs/DESIGN.md` section 7.2).
const SENSITIVE_REDIRECT_HEADERS: &[&str] = &[
    "authorization",
    "cookie",
    "proxy-authorization",
    "x-emby-token",
    "x-mediabrowser-token",
    "x-plex-token",
    "x-api-key",
];

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HttpResponseType {
    #[default]
    Text,
    Base64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpProxyRequest {
    pub url: String,
    #[serde(default = "default_method")]
    pub method: String,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    pub body: Option<String>,
    #[serde(default)]
    pub response_type: HttpResponseType,
}

fn default_method() -> String {
    "GET".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpProxyResponse {
    pub status: u16,
    pub headers: HashMap<String, String>,
    pub body: String,
}

/// Controlled CORS-free HTTP proxy for sandboxed plugins (`docs/DESIGN.md` §§5.3 & 7.2).
///
/// Security invariants:
/// - Enforces per-plugin `permissions.network` allowlist on the initial URL and every redirect hop.
/// - Disables TLS verification ONLY when the plugin declares `allowSelfSignedTls: true` AND
///   the user has explicitly trusted that exact origin in `PluginStorage`.
/// - Strips credential headers whenever a redirect crosses scheme, host, or port boundaries.
pub struct PluginHttpProxy {
    strict_client: Client,
    self_signed_client: Client,
}

impl PluginHttpProxy {
    pub fn new() -> Result<Self, PluginRuntimeError> {
        let strict_client = Client::builder()
            .redirect(Policy::none())
            .connect_timeout(CONNECT_TIMEOUT)
            .read_timeout(READ_TIMEOUT)
            .timeout(REQUEST_TIMEOUT)
            .build()
            .map_err(|e| PluginRuntimeError::NetworkError(e.to_string()))?;

        let self_signed_client = Client::builder()
            .redirect(Policy::none())
            .connect_timeout(CONNECT_TIMEOUT)
            .read_timeout(READ_TIMEOUT)
            .timeout(REQUEST_TIMEOUT)
            .danger_accept_invalid_certs(true)
            .build()
            .map_err(|e| PluginRuntimeError::NetworkError(e.to_string()))?;

        Ok(Self {
            strict_client,
            self_signed_client,
        })
    }

    pub async fn fetch(
        &self,
        plugin_id: &str,
        permissions: &PluginPermissions,
        storage: &PluginStorage,
        request: HttpProxyRequest,
    ) -> Result<HttpProxyResponse, PluginRuntimeError> {
        let mut current_url = Url::parse(&request.url)
            .map_err(|e| PluginRuntimeError::NetworkError(format!("invalid URL: {e}")))?;

        let mut method = Method::from_bytes(request.method.trim().to_ascii_uppercase().as_bytes())
            .map_err(|e| PluginRuntimeError::NetworkError(format!("invalid HTTP method: {e}")))?;

        let mut headers = build_header_map(&request.headers)?;
        let mut body = request.body;

        for _hop in 0..=MAX_REDIRECTS {
            if !is_url_permitted(permissions, &current_url) {
                return Err(PluginRuntimeError::PermissionDenied {
                    plugin_id: plugin_id.to_string(),
                    capability: format!("network access to {}", url_origin(&current_url)),
                });
            }

            let use_self_signed =
                self_signed_allowed(plugin_id, permissions, storage, &current_url)?;
            let client = if use_self_signed {
                &self.self_signed_client
            } else {
                &self.strict_client
            };

            let mut req_builder = client
                .request(method.clone(), current_url.clone())
                .headers(headers.clone());
            if let Some(ref b) = body {
                req_builder = req_builder.body(b.clone());
            }

            let resp = req_builder
                .send()
                .await
                .map_err(|e| describe_request_error(&current_url, &e))?;

            if is_redirect(resp.status()) {
                if let Some(loc_val) = resp.headers().get(LOCATION).and_then(|v| v.to_str().ok()) {
                    let next_url = current_url.join(loc_val).map_err(|e| {
                        PluginRuntimeError::NetworkError(format!("invalid redirect location: {e}"))
                    })?;

                    if !same_origin(&current_url, &next_url) {
                        strip_sensitive_headers(&mut headers);
                    }

                    // Follow RFC 9110 method semantics for 301/302/303 redirects.
                    if resp.status() == StatusCode::SEE_OTHER
                        || ((resp.status() == StatusCode::MOVED_PERMANENTLY
                            || resp.status() == StatusCode::FOUND)
                            && method == Method::POST)
                    {
                        method = Method::GET;
                        body = None;
                    }

                    current_url = next_url;
                    continue;
                }
            }

            let status = resp.status().as_u16();
            let mut resp_headers = HashMap::new();
            for (k, v) in resp.headers() {
                if let Ok(val_str) = v.to_str() {
                    resp_headers.insert(k.as_str().to_string(), val_str.to_string());
                }
            }
            let resp_body = match request.response_type {
                HttpResponseType::Text => resp
                    .text()
                    .await
                    .map_err(|e| describe_request_error(&current_url, &e))?,
                HttpResponseType::Base64 => {
                    let bytes = resp
                        .bytes()
                        .await
                        .map_err(|e| describe_request_error(&current_url, &e))?;
                    encode_base64(&bytes)
                }
            };

            return Ok(HttpProxyResponse {
                status,
                headers: resp_headers,
                body: resp_body,
            });
        }

        Err(PluginRuntimeError::NetworkError(
            "too many HTTP redirects".into(),
        ))
    }
}

/// Turns a transport error into a message a plugin can show to the user as-is.
fn describe_request_error(url: &Url, err: &reqwest::Error) -> PluginRuntimeError {
    let host = url.host_str().unwrap_or("the server");
    let detail = format!("{err:?}").to_ascii_lowercase();
    let is_tls_cert = detail.contains("certificate")
        || detail.contains("unknownissuer")
        || detail.contains("invalidpeercertificate")
        || detail.contains("self signed")
        || detail.contains("self-signed");
    let message = if is_tls_cert {
        format!("TLS certificate verification failed for {host}")
    } else if err.is_timeout() {
        format!("{host} took too long to respond")
    } else if err.is_connect() {
        format!("could not connect to {host}")
    } else if err.is_body() || err.is_decode() {
        format!("the download from {host} was interrupted")
    } else {
        err.to_string()
    };
    PluginRuntimeError::NetworkError(message)
}

/// Returns true only when the plugin declared `allowSelfSignedTls` and the user
/// explicitly trusted the exact origin (`scheme://host[:port]`).
pub fn self_signed_allowed(
    plugin_id: &str,
    permissions: &PluginPermissions,
    storage: &PluginStorage,
    url: &Url,
) -> Result<bool, PluginRuntimeError> {
    if url.scheme() != "https" || !permissions.allow_self_signed_tls {
        return Ok(false);
    }
    let origin = url_origin(url);
    storage.is_trusted_origin(plugin_id, &origin)
}

pub fn url_origin(url: &Url) -> String {
    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
    match url.port() {
        Some(port) => format!("{}://{}:{}", url.scheme(), host, port),
        None => format!("{}://{}", url.scheme(), host),
    }
}

fn same_origin(a: &Url, b: &Url) -> bool {
    a.scheme() == b.scheme()
        && a.host_str().map(str::to_ascii_lowercase) == b.host_str().map(str::to_ascii_lowercase)
        && a.port_or_known_default() == b.port_or_known_default()
}

fn is_redirect(status: StatusCode) -> bool {
    matches!(
        status,
        StatusCode::MOVED_PERMANENTLY
            | StatusCode::FOUND
            | StatusCode::SEE_OTHER
            | StatusCode::TEMPORARY_REDIRECT
            | StatusCode::PERMANENT_REDIRECT
    )
}

fn strip_sensitive_headers(headers: &mut HeaderMap) {
    for &name in SENSITIVE_REDIRECT_HEADERS {
        headers.remove(name);
    }
}

fn build_header_map(raw: &HashMap<String, String>) -> Result<HeaderMap, PluginRuntimeError> {
    let mut map = HeaderMap::new();
    for (k, v) in raw {
        let name = HeaderName::from_bytes(k.as_bytes()).map_err(|e| {
            PluginRuntimeError::NetworkError(format!("invalid header name '{k}': {e}"))
        })?;
        let val = HeaderValue::from_str(v).map_err(|e| {
            PluginRuntimeError::NetworkError(format!("invalid header value for '{k}': {e}"))
        })?;
        map.insert(name, val);
    }
    Ok(map)
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = u32::from(chunk[0]);
        let b1 = if chunk.len() > 1 {
            u32::from(chunk[1])
        } else {
            0
        };
        let b2 = if chunk.len() > 2 {
            u32::from(chunk[2])
        } else {
            0
        };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((triple >> 6) & 0x3f) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(triple & 0x3f) as usize] as char
        } else {
            '='
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    async fn spawn_http_once(response_fn: impl FnOnce(String) -> String + Send + 'static) -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            if let Ok((mut stream, _)) = listener.accept().await {
                let mut buf = vec![0u8; 4096];
                let n = stream.read(&mut buf).await.unwrap_or(0);
                let req_text = String::from_utf8_lossy(&buf[..n]).into_owned();
                let resp = response_fn(req_text);
                let _ = stream.write_all(resp.as_bytes()).await;
            }
        });
        port
    }

    #[tokio::test]
    async fn strips_auth_headers_on_cross_origin_redirect_while_preserving_safe_headers() {
        let storage = PluginStorage::open_in_memory().unwrap();
        let proxy = PluginHttpProxy::new().unwrap();

        // Target server on a distinct port (different origin) echoes received request headers.
        let target_port = spawn_http_once(|req| {
            format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                req.len(),
                req
            )
        })
        .await;

        // Origin server redirects to target_port (cross-origin due to port change).
        let origin_port = spawn_http_once(move |_req| {
            format!(
                "HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:{target_port}/object\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            )
        })
        .await;

        let perms = PluginPermissions {
            network: vec!["127.0.0.1".into()],
            allow_self_signed_tls: false,
            storage: false,
            player: false,
            overlay: false,
        };

        let mut headers = HashMap::new();
        headers.insert("Authorization".into(), "Bearer super-secret".into());
        headers.insert("X-Emby-Token".into(), "emby-secret-token".into());
        headers.insert("X-Client-Trace".into(), "safe-header".into());

        let resp = proxy
            .fetch(
                "media.test",
                &perms,
                &storage,
                HttpProxyRequest {
                    url: format!("http://127.0.0.1:{origin_port}/redirect"),
                    method: "GET".into(),
                    headers,
                    body: None,
                    response_type: HttpResponseType::Text,
                },
            )
            .await
            .unwrap();

        assert_eq!(resp.status, 200);
        let lower_req = resp.body.to_ascii_lowercase();
        assert!(!lower_req.contains("authorization:"));
        assert!(!lower_req.contains("x-emby-token:"));
        assert!(!lower_req.contains("super-secret"));
        assert!(lower_req.contains("x-client-trace: safe-header"));
    }

    #[tokio::test]
    async fn blocks_disallowed_network_host() {
        let storage = PluginStorage::open_in_memory().unwrap();
        let proxy = PluginHttpProxy::new().unwrap();
        let perms = PluginPermissions {
            network: vec!["nas.local".into()],
            ..Default::default()
        };

        let err = proxy
            .fetch(
                "media.test",
                &perms,
                &storage,
                HttpProxyRequest {
                    url: "http://127.0.0.1:8096/Items".into(),
                    method: "GET".into(),
                    headers: HashMap::new(),
                    body: None,
                    response_type: HttpResponseType::Text,
                },
            )
            .await
            .unwrap_err();

        assert!(matches!(err, PluginRuntimeError::PermissionDenied { .. }));
    }

    #[tokio::test]
    async fn encodes_binary_responses_as_base64_when_requested() {
        let storage = PluginStorage::open_in_memory().unwrap();
        let proxy = PluginHttpProxy::new().unwrap();

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            if let Ok((mut stream, _)) = listener.accept().await {
                let mut buf = vec![0u8; 1024];
                let _ = stream.read(&mut buf).await;
                let payload: &[u8] = &[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
                let header = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    payload.len()
                );
                let _ = stream.write_all(header.as_bytes()).await;
                let _ = stream.write_all(payload).await;
            }
        });

        let perms = PluginPermissions {
            network: vec!["127.0.0.1".into()],
            ..Default::default()
        };

        let resp = proxy
            .fetch(
                "media.test",
                &perms,
                &storage,
                HttpProxyRequest {
                    url: format!("http://127.0.0.1:{port}/poster.png"),
                    method: "GET".into(),
                    headers: HashMap::new(),
                    body: None,
                    response_type: HttpResponseType::Base64,
                },
            )
            .await
            .unwrap();

        assert_eq!(resp.status, 200);
        assert_eq!(resp.body, "iVBORw0KGgo=");
    }

    #[tokio::test]
    async fn proxies_webdav_propfind_with_depth_and_body_across_same_origin_redirect() {
        let storage = PluginStorage::open_in_memory().unwrap();
        let proxy = PluginHttpProxy::new().unwrap();

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let server_task = tokio::spawn(async move {
            // Hop 1: /dav/Movies -> 301 /dav/Movies/
            if let Ok((mut stream, _)) = listener.accept().await {
                let mut buf = vec![0u8; 4096];
                let n = stream.read(&mut buf).await.unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                assert!(
                    req.starts_with("PROPFIND /dav/Movies HTTP/1.1"),
                    "req={req}"
                );
                let resp = format!(
                    "HTTP/1.1 301 Moved Permanently\r\nLocation: http://127.0.0.1:{port}/dav/Movies/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                );
                let _ = stream.write_all(resp.as_bytes()).await;
            }
            // Hop 2: /dav/Movies/ returns 207 Multi-Status after verifying method, headers, and XML body.
            if let Ok((mut stream, _)) = listener.accept().await {
                let mut buf = vec![0u8; 4096];
                let n = stream.read(&mut buf).await.unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                let lower = req.to_ascii_lowercase();
                assert!(
                    req.starts_with("PROPFIND /dav/Movies/ HTTP/1.1"),
                    "redirect should preserve PROPFIND method, got: {req}"
                );
                assert!(lower.contains("depth: 1"), "missing Depth header: {req}");
                assert!(
                    lower.contains("authorization: basic "),
                    "same-origin redirect should preserve Authorization header: {req}"
                );
                assert!(
                    req.contains("<d:propfind"),
                    "redirect should preserve XML body: {req}"
                );

                let xml = r#"<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:"><D:response><D:href>/dav/Movies/</D:href></D:response></D:multistatus>"#;
                let resp = format!(
                    "HTTP/1.1 207 Multi-Status\r\nContent-Type: application/xml; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    xml.len(),
                    xml
                );
                let _ = stream.write_all(resp.as_bytes()).await;
            }
        });

        let perms = PluginPermissions {
            network: vec!["127.0.0.1".into()],
            allow_self_signed_tls: true,
            ..Default::default()
        };

        let mut headers = HashMap::new();
        headers.insert("Depth".into(), "1".into());
        headers.insert(
            "Content-Type".into(),
            "application/xml; charset=utf-8".into(),
        );
        headers.insert("Authorization".into(), "Basic ZGVtbzpwYXNz".into());

        let resp = proxy
            .fetch(
                "media.webdav",
                &perms,
                &storage,
                HttpProxyRequest {
                    url: format!("http://127.0.0.1:{port}/dav/Movies"),
                    method: "PROPFIND".into(),
                    headers,
                    body: Some(
                        r#"<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:allprop/></d:propfind>"#
                            .into(),
                    ),
                    response_type: HttpResponseType::Text,
                },
            )
            .await
            .unwrap();

        assert_eq!(resp.status, 207);
        assert!(resp.body.contains("D:multistatus"));
        server_task.await.unwrap();
    }

    #[tokio::test]
    async fn proxies_options_and_head_methods() {
        let storage = PluginStorage::open_in_memory().unwrap();
        let proxy = PluginHttpProxy::new().unwrap();

        let options_port = spawn_http_once(|req| {
            assert!(req.starts_with("OPTIONS /dav/ HTTP/1.1"), "req={req}");
            "HTTP/1.1 200 OK\r\nDAV: 1, 2\r\nAllow: OPTIONS, PROPFIND, GET, HEAD\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into()
        })
        .await;

        let head_port = spawn_http_once(|req| {
            assert!(req.starts_with("HEAD /dav/clip.mp4 HTTP/1.1"), "req={req}");
            "HTTP/1.1 200 OK\r\nAccept-Ranges: bytes\r\nContent-Length: 1048576\r\nConnection: close\r\n\r\n".into()
        })
        .await;

        let perms = PluginPermissions {
            network: vec!["127.0.0.1".into()],
            ..Default::default()
        };

        let opt_resp = proxy
            .fetch(
                "media.webdav",
                &perms,
                &storage,
                HttpProxyRequest {
                    url: format!("http://127.0.0.1:{options_port}/dav/"),
                    method: "OPTIONS".into(),
                    headers: HashMap::new(),
                    body: None,
                    response_type: HttpResponseType::Text,
                },
            )
            .await
            .unwrap();
        assert_eq!(opt_resp.status, 200);
        assert_eq!(
            opt_resp.headers.get("dav").map(String::as_str),
            Some("1, 2")
        );

        let head_resp = proxy
            .fetch(
                "media.webdav",
                &perms,
                &storage,
                HttpProxyRequest {
                    url: format!("http://127.0.0.1:{head_port}/dav/clip.mp4"),
                    method: "HEAD".into(),
                    headers: HashMap::new(),
                    body: None,
                    response_type: HttpResponseType::Text,
                },
            )
            .await
            .unwrap();
        assert_eq!(head_resp.status, 200);
        assert_eq!(
            head_resp.headers.get("accept-ranges").map(String::as_str),
            Some("bytes")
        );
        assert_eq!(head_resp.body, "");
    }
}
