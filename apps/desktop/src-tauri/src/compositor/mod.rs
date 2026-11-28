#[cfg(target_os = "ios")]
mod ios;
#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "windows")]
mod windows;

use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::WebviewWindow;
use zoet_player_core::{ViewportRect, WindowMode};

/// Brings the window (and application on macOS) cleanly to the foreground.
pub fn activate_and_focus_window(window: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        macos::activate_and_focus_window(window);
    }
    #[cfg(not(target_os = "macos"))]
    {
        #[cfg(desktop)]
        {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
        #[cfg(not(desktop))]
        {
            let _ = window;
        }
    }
}

/// Native backdrop glass capability detected at runtime.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum GlassMaterial {
    /// macOS 26+ native Liquid Glass (`NSGlassEffectView` / `NSGlassEffectContainerView`).
    LiquidGlass,
    /// macOS < 26 native AppKit vibrancy fallback (`NSVisualEffectView`).
    Vibrancy,
    /// Non-macOS platforms using CSS `backdrop-filter` glass tokens.
    Css,
}

/// Logical point rectangle of a Play Mode HUD glass surface synchronized from the WebView
/// so macOS can render real native `NSGlassEffectView` / `NSVisualEffectView` backdrops
/// directly over the Metal video layer and beneath the transparent HUD controls.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HudGlassSurface {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub corner_radius: f64,
    pub opacity: f64,
}

/// Cross-platform native video surface & glass material compositor mounted behind
/// the transparent WebView.
pub struct NativeCompositor {
    mode: Mutex<WindowMode>,
    mini_rect: Mutex<Option<ViewportRect>>,
    #[cfg(target_os = "ios")]
    inner: ios::IosCompositor,
    #[cfg(target_os = "macos")]
    inner: macos::MacCompositor,
    #[cfg(target_os = "windows")]
    inner: windows::WinCompositor,
    #[cfg(target_os = "linux")]
    inner: linux::LinuxCompositor,
}

impl NativeCompositor {
    /// Creates the underlying video surface and native glass views behind the WebView.
    pub fn attach(window: &WebviewWindow) -> Result<Self, String> {
        #[cfg(target_os = "ios")]
        let inner = ios::IosCompositor::attach(window)?;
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

    pub fn wid(&self) -> i64 {
        self.inner.wid()
    }

    pub fn glass_material(&self) -> GlassMaterial {
        #[cfg(target_os = "macos")]
        {
            self.inner.glass_material()
        }
        #[cfg(not(target_os = "macos"))]
        {
            GlassMaterial::Css
        }
    }

    pub fn current_mode(&self) -> WindowMode {
        self.mode.lock().map(|g| *g).unwrap_or(WindowMode::Browse)
    }

    pub fn attach_mpv_window(&self, window: &WebviewWindow, mpv_window_id: i64) {
        let mode = self.current_mode();
        let rect = self.mini_rect.lock().ok().and_then(|g| *g);
        #[cfg(target_os = "macos")]
        self.inner
            .attach_mpv_window(window, mpv_window_id, mode, rect);
        #[cfg(not(target_os = "macos"))]
        let _ = (window, mpv_window_id, mode, rect);
    }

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

    pub fn sync_bounds(&self, window: &WebviewWindow) {
        let mode = self.current_mode();
        let rect = self.mini_rect.lock().ok().and_then(|g| *g);
        self.inner.sync_bounds(window, mode, rect);
    }

    pub fn sync_hud_glass_surfaces(&self, window: &WebviewWindow, surfaces: Vec<HudGlassSurface>) {
        #[cfg(target_os = "macos")]
        self.inner.sync_hud_glass_surfaces(window, surfaces);
        #[cfg(not(target_os = "macos"))]
        let _ = (window, surfaces);
    }

    pub fn set_window_controls_visible(&self, window: &WebviewWindow, visible: bool) {
        #[cfg(target_os = "macos")]
        self.inner.set_traffic_lights_visible(window, visible);
        #[cfg(not(target_os = "macos"))]
        let _ = (window, visible);
    }
}

/// Applies platform-native frame polish (e.g. Win11 rounded corners) to auxiliary windows.
#[cfg_attr(not(desktop), allow(dead_code))]
pub fn apply_native_window_chrome(window: &WebviewWindow) {
    #[cfg(target_os = "windows")]
    windows::apply_win11_window_frame(window);
    #[cfg(not(target_os = "windows"))]
    let _ = window;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn glass_material_and_surface_use_camel_case_json_contract() {
        let material_json = serde_json::to_string(&GlassMaterial::LiquidGlass).unwrap();
        assert_eq!(material_json, "\"liquidGlass\"");
        assert_eq!(
            serde_json::to_string(&GlassMaterial::Vibrancy).unwrap(),
            "\"vibrancy\""
        );
        assert_eq!(
            serde_json::to_string(&GlassMaterial::Css).unwrap(),
            "\"css\""
        );

        let surface = HudGlassSurface {
            id: "osc".into(),
            x: 120.0,
            y: 640.0,
            width: 680.0,
            height: 76.0,
            corner_radius: 14.0,
            opacity: 1.0,
        };
        let encoded = serde_json::to_value(&surface).unwrap();
        assert_eq!(encoded["cornerRadius"], 14.0);
        let decoded: HudGlassSurface = serde_json::from_value(encoded).unwrap();
        assert_eq!(decoded, surface);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_detects_native_glass_material_without_panicking() {
        let detected = macos::detect_glass_material();
        assert!(matches!(
            detected,
            GlassMaterial::LiquidGlass | GlassMaterial::Vibrancy
        ));
    }
}
