#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "windows")]
mod windows;

use std::sync::Mutex;

use tauri::WebviewWindow;
use zoet_player_core::{ViewportRect, WindowMode};

/// Cross-platform native video surface compositor mounted behind the transparent WebView.
pub struct NativeCompositor {
    mode: Mutex<WindowMode>,
    mini_rect: Mutex<Option<ViewportRect>>,
    #[cfg(target_os = "macos")]
    inner: macos::MacCompositor,
    #[cfg(target_os = "windows")]
    inner: windows::WinCompositor,
    #[cfg(target_os = "linux")]
    inner: linux::LinuxCompositor,
}

impl NativeCompositor {
    /// Creates the underlying video surface container behind the WebView and returns
    /// the compositor holding its native `wid`.
    pub fn attach(window: &WebviewWindow) -> Result<Self, String> {
        #[cfg(target_os = "macos")]
        let inner = macos::MacCompositor::attach(window)?;
        #[cfg(target_os = "windows")]
        let inner = windows::WinCompositor::attach(window)?;
        #[cfg(target_os = "linux")]
        let inner = linux::LinuxCompositor::attach(window)?;

        Ok(Self {
            mode: Mutex::new(WindowMode::Browse),
            mini_rect: Mutex::new(None),
            inner,
        })
    }

    /// Raw native window/view identifier passed to `libmpv`'s `wid` option.
    pub fn wid(&self) -> i64 {
        self.inner.wid()
    }

    pub fn current_mode(&self) -> WindowMode {
        self.mode.lock().map(|g| *g).unwrap_or(WindowMode::Browse)
    }

    /// Bridges an auxiliary VO window created by `libmpv` (used by macOS `macvk`
    /// where upstream `wid` embedding is not yet implemented).
    pub fn attach_mpv_window(&self, window: &WebviewWindow, mpv_window_id: i64) {
        let mode = self.current_mode();
        let rect = self.mini_rect.lock().ok().and_then(|g| *g);
        #[cfg(target_os = "macos")]
        self.inner
            .attach_mpv_window(window, mpv_window_id, mode, rect);
        #[cfg(not(target_os = "macos"))]
        let _ = (window, mpv_window_id, mode, rect);
    }

    /// Switches between Browse (hidden), Play (full window), and Mini-Player (custom rect)
    /// while reusing the exact same underlying `libmpv` instance.
    pub fn set_viewport(
        &self,
        window: &WebviewWindow,
        mode: WindowMode,
        mini_rect: Option<ViewportRect>,
    ) {
        if let Ok(mut g) = self.mode.lock() {
            *g = mode;
        }
        if let Ok(mut g) = self.mini_rect.lock() {
            *g = mini_rect;
        }
        self.inner.set_viewport(window, mode, mini_rect);
    }

    /// Synchronizes underlying native video bounds with the host window during resize/move.
    pub fn sync_bounds(&self, window: &WebviewWindow) {
        let mode = self.current_mode();
        let rect = self.mini_rect.lock().ok().and_then(|g| *g);
        self.inner.sync_bounds(window, mode, rect);
    }

    /// Fades macOS native traffic-light window controls in sync with the Play Mode HUD.
    pub fn set_window_controls_visible(&self, window: &WebviewWindow, visible: bool) {
        #[cfg(target_os = "macos")]
        self.inner.set_traffic_lights_visible(window, visible);
        #[cfg(not(target_os = "macos"))]
        let _ = (window, visible);
    }
}
