use tauri::WebviewWindow;
use zoet_player_core::{ViewportRect, WindowMode};

use crate::ios_player::IosPlayerEngine;

/// iOS UIKit compositor: attaches a native `AVPlayerLayer` host view strictly behind
/// the transparent `WKWebView` via `ZoetIosPlayer.swift`.
pub struct IosCompositor;

impl IosCompositor {
    pub fn attach(window: &WebviewWindow) -> Result<Self, String> {
        let _ = window.with_webview(|wv| {
            IosPlayerEngine::attach_webview(wv.inner());
        });
        Ok(Self)
    }

    pub fn wid(&self) -> i64 {
        1
    }

    pub fn set_viewport(
        &self,
        _window: &WebviewWindow,
        mode: WindowMode,
        mini_rect: Option<ViewportRect>,
    ) {
        IosPlayerEngine::set_viewport(mode, mini_rect);
    }

    pub fn sync_bounds(
        &self,
        window: &WebviewWindow,
        mode: WindowMode,
        mini_rect: Option<ViewportRect>,
    ) {
        self.set_viewport(window, mode, mini_rect);
    }
}
