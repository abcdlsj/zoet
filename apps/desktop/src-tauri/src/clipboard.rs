//! Minimal plain-text clipboard writer used by the Play Mode context menu and stats overlay.

use tauri::WebviewWindow;

#[cfg(target_os = "macos")]
pub fn write_text(window: &WebviewWindow, text: String) -> Result<(), String> {
    use objc2_app_kit::{NSPasteboard, NSPasteboardTypeString};
    use objc2_foundation::NSString;
    use std::sync::mpsc::channel;

    let (tx, rx) = channel();
    window
        .run_on_main_thread(move || {
            let pasteboard = NSPasteboard::generalPasteboard();
            pasteboard.clearContents();
            let value = NSString::from_str(&text);
            // SAFETY: `NSPasteboardTypeString` is an immutable AppKit constant.
            let ok = unsafe { pasteboard.setString_forType(&value, NSPasteboardTypeString) };
            let _ = tx.send(ok);
        })
        .map_err(|e| e.to_string())?;
    match rx.recv() {
        Ok(true) => Ok(()),
        Ok(false) => Err("clipboard write rejected".to_string()),
        Err(_) => Err("clipboard task dropped".to_string()),
    }
}

/// Other platforms fall back to `navigator.clipboard` in the web view.
#[cfg(not(target_os = "macos"))]
pub fn write_text(_window: &WebviewWindow, _text: String) -> Result<(), String> {
    Err("native clipboard is not implemented on this platform".to_string())
}
