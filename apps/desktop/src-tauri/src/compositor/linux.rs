//! Linux X11 / Wayland compositor boundary (DESIGN.md section 3.2).
//! Probes `WAYLAND_DISPLAY` / `DISPLAY` at startup; full subsurface/X11 integration
//! will be validated on Linux targets.

use tauri::WebviewWindow;
use tracing::info;
use zoet_player_core::{probe_linux_display_server, LinuxDisplayServer, ViewportRect, WindowMode};

pub struct LinuxCompositor {
    wid: i64,
}

impl LinuxCompositor {
    pub fn attach(_window: &WebviewWindow) -> Result<Self, String> {
        let server = probe_linux_display_server();
        info!("detected Linux display server: {server:?}");
        let wid = match server {
            LinuxDisplayServer::X11 | LinuxDisplayServer::Wayland | LinuxDisplayServer::Unknown => {
                -1
            }
        };
        Ok(Self { wid })
    }

    pub fn wid(&self) -> i64 {
        self.wid
    }

    pub fn set_viewport(
        &self,
        _window: &WebviewWindow,
        _mode: WindowMode,
        _mini_rect: Option<ViewportRect>,
    ) {
    }

    pub fn sync_bounds(
        &self,
        _window: &WebviewWindow,
        _mode: WindowMode,
        _mini_rect: Option<ViewportRect>,
    ) {
    }
}
