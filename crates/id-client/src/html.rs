/// Minimal monochrome loopback HTML response after browser OAuth PKCE callback.
pub fn callback_html(app_title: &str, error_message: Option<&str>) -> String {
    let escaped_title = escape_html(app_title);
    let (badge, heading, detail) = match error_message {
        None => (
            "COMPLETE",
            format!("Signed in to {escaped_title}"),
            "You can close this tab and return to the app.".to_string(),
        ),
        Some(err) => (
            "FAILED",
            format!("Could not complete {escaped_title} sign-in"),
            escape_html(err),
        ),
    };

    format!(
        r#"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>{escaped_title}</title>
<style>
  :root {{ color-scheme: light dark; }}
  * {{ box-sizing: border-box; }}
  body {{
    margin: 0;
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 24px;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif;
    background: #fafafa;
    color: #141414;
  }}
  @media (prefers-color-scheme: dark) {{
    body {{ background: #111111; color: #f2f2f2; }}
    .card {{ background: #181818; border-color: #2a2a2a; }}
    .badge {{ background: #242424; color: #d4d4d4; border-color: #333333; }}
    p {{ color: #a3a3a3; }}
  }}
  .card {{
    width: 100%;
    max-width: 400px;
    padding: 24px;
    border-radius: 10px;
    background: #ffffff;
    border: 1px solid #e5e5e5;
  }}
  .badge {{
    display: inline-block;
    padding: 3px 8px;
    border-radius: 999px;
    border: 1px solid #e5e5e5;
    background: #f4f4f4;
    color: #525252;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.06em;
  }}
  h1 {{ margin: 14px 0 8px; font-size: 18px; font-weight: 600; letter-spacing: -0.01em; }}
  p {{ margin: 0; font-size: 13px; line-height: 1.5; color: #525252; }}
</style>
</head>
<body>
  <main class="card">
    <span class="badge">{badge}</span>
    <h1>{heading}</h1>
    <p>{detail}</p>
  </main>
</body>
</html>
"#
    )
}

fn escape_html(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}
