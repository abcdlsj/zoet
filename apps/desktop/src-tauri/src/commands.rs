use std::sync::Arc;

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{State, WebviewWindow};
use zoet_player_core::{
    libmpv_api_version, HudEvent, LoadOptions, PlaybackSnapshot, PlayerController, VideoDimensions,
    ViewportRect, WindowMode,
};

use crate::compositor::NativeCompositor;
use crate::window_geometry;

/// Minimal host-window operations needed by IPC command handlers.
/// Keeping this behind a trait lets the IPC command layer be unit-tested
/// deterministically without spawning a live OS window or `libmpv` instance.
pub trait HostWindowBridge: Send + Sync {
    fn current_mode(&self) -> WindowMode;
    fn set_viewport(&self, mode: WindowMode, mini_rect: Option<ViewportRect>);
    fn set_window_controls_visible(&self, visible: bool);
    fn set_cursor_visible(&self, visible: bool);
    fn attach_mpv_window(&self, mpv_window_id: i64);
    fn fit_window_to_video(&self, dimensions: VideoDimensions);
    fn scale_window_to_video(&self, dimensions: VideoDimensions, multiplier: f64);
}

struct TauriWindowBridge {
    window: WebviewWindow,
    compositor: Arc<NativeCompositor>,
}

impl TauriWindowBridge {
    fn new(window: WebviewWindow, compositor: Arc<NativeCompositor>) -> Self {
        Self { window, compositor }
    }
}

impl HostWindowBridge for TauriWindowBridge {
    fn current_mode(&self) -> WindowMode {
        self.compositor.current_mode()
    }

    fn set_viewport(&self, mode: WindowMode, mini_rect: Option<ViewportRect>) {
        self.compositor.set_viewport(&self.window, mode, mini_rect);
    }

    fn set_window_controls_visible(&self, visible: bool) {
        self.compositor
            .set_window_controls_visible(&self.window, visible);
    }

    fn set_cursor_visible(&self, visible: bool) {
        let _ = self.window.set_cursor_visible(visible);
    }

    fn attach_mpv_window(&self, mpv_window_id: i64) {
        self.compositor
            .attach_mpv_window(&self.window, mpv_window_id);
    }

    fn fit_window_to_video(&self, dimensions: VideoDimensions) {
        let win = self.window.clone();
        let _ = self.window.run_on_main_thread(move || {
            window_geometry::fit_window_to_video(&win, dimensions);
        });
    }

    fn scale_window_to_video(&self, dimensions: VideoDimensions, multiplier: f64) {
        let win = self.window.clone();
        let _ = self.window.run_on_main_thread(move || {
            window_geometry::scale_window_to_video(&win, dimensions, multiplier);
        });
    }
}

/// Testable application command service decoupling IPC orchestration from Tauri macros.
pub struct CommandCore {
    pub engine: Arc<dyn PlayerController>,
    pub startup_file: Option<String>,
}

impl CommandCore {
    pub fn open_media(
        &self,
        host: &dyn HostWindowBridge,
        path: &str,
        options: Option<LoadOptions>,
    ) -> Result<(), String> {
        host.set_viewport(WindowMode::Play, None);
        self.engine
            .load_file(path, options)
            .map_err(|e| e.to_string())
    }

    pub fn stop_playback(&self, host: &dyn HostWindowBridge) -> Result<(), String> {
        host.set_viewport(WindowMode::Browse, None);
        host.set_window_controls_visible(true);
        self.engine.stop().map_err(|e| e.to_string())
    }

    pub fn set_window_mode(
        &self,
        host: &dyn HostWindowBridge,
        mode: WindowMode,
        mini_rect: Option<ViewportRect>,
    ) -> Result<(), String> {
        host.set_viewport(mode, mini_rect);
        if mode != WindowMode::Play {
            host.set_window_controls_visible(true);
        }
        Ok(())
    }

    pub fn scale_window_to_video(
        &self,
        host: &dyn HostWindowBridge,
        multiplier: f64,
    ) -> Result<(), String> {
        if let Some(dims) = self.engine.snapshot().dimensions {
            host.scale_window_to_video(dims, multiplier);
        }
        Ok(())
    }

    pub fn set_hud_chrome_visible(
        &self,
        host: &dyn HostWindowBridge,
        visible: bool,
    ) -> Result<(), String> {
        host.set_window_controls_visible(visible);
        host.set_cursor_visible(visible);
        Ok(())
    }

    /// Routes an engine `HudEvent` through host compositor side-effects and returns
    /// `Some(event)` when it should be forwarded to the frontend `Channel`.
    pub fn handle_engine_event(host: &dyn HostWindowBridge, event: HudEvent) -> Option<HudEvent> {
        match &event {
            HudEvent::NativeWindowReady { window_id } => {
                tracing::info!(window_id = *window_id, "received libmpv window-id");
                host.attach_mpv_window(*window_id);
                return None;
            }
            HudEvent::VideoDimensionsChanged { dimensions } => {
                tracing::info!(
                    width = dimensions.width,
                    height = dimensions.height,
                    "resolved video display dimensions"
                );
                if host.current_mode() == WindowMode::Play {
                    host.fit_window_to_video(*dimensions);
                }
            }
            HudEvent::FileLoaded { .. } => {
                tracing::info!("libmpv reported file-loaded");
            }
            HudEvent::EndFile { reason, error } => {
                tracing::info!(
                    ?reason,
                    has_error = error.is_some(),
                    "libmpv reported end-file"
                );
            }
            _ => {}
        }
        Some(event)
    }
}

pub struct AppState {
    pub core: CommandCore,
    pub compositor: Arc<NativeCompositor>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformInfo {
    pub os: &'static str,
    pub arch: &'static str,
    pub libmpv_api: String,
    pub startup_file: Option<String>,
}

#[tauri::command]
pub async fn get_platform_info(state: State<'_, AppState>) -> Result<PlatformInfo, String> {
    let (major, minor) = libmpv_api_version();
    tracing::info!(
        has_startup_file = state.core.startup_file.is_some(),
        "IPC get_platform_info invoked"
    );
    Ok(PlatformInfo {
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        libmpv_api: format!("{major}.{minor}"),
        startup_file: state.core.startup_file.clone(),
    })
}

/// Attaches the frontend Tauri `Channel` to receive throttled 12 Hz progress telemetry
/// and immediate discrete playback state events directly from `player-core`.
#[tauri::command]
pub async fn subscribe_player_events(
    window: WebviewWindow,
    state: State<'_, AppState>,
    channel: Channel<HudEvent>,
) -> Result<PlaybackSnapshot, String> {
    tracing::info!("IPC subscribe_player_events attached");
    let bridge = Arc::new(TauriWindowBridge::new(
        window,
        Arc::clone(&state.compositor),
    ));

    state.core.engine.set_hud_sink(Arc::new(move |event| {
        if let Some(forward) = CommandCore::handle_engine_event(bridge.as_ref(), event) {
            let _ = channel.send(forward);
        }
    }));

    Ok(state.core.engine.snapshot())
}

#[tauri::command]
pub async fn open_media(
    window: WebviewWindow,
    state: State<'_, AppState>,
    path: String,
    options: Option<LoadOptions>,
) -> Result<(), String> {
    tracing::info!("IPC open_media invoked");
    let bridge = TauriWindowBridge::new(window, Arc::clone(&state.compositor));
    state.core.open_media(&bridge, &path, options)
}

#[tauri::command]
pub async fn stop_playback(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let bridge = TauriWindowBridge::new(window, Arc::clone(&state.compositor));
    state.core.stop_playback(&bridge)
}

#[tauri::command]
pub async fn toggle_pause(state: State<'_, AppState>) -> Result<(), String> {
    state.core.engine.toggle_pause().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_paused(state: State<'_, AppState>, paused: bool) -> Result<(), String> {
    state
        .core
        .engine
        .set_paused(paused)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn seek_absolute(state: State<'_, AppState>, seconds: f64) -> Result<(), String> {
    state
        .core
        .engine
        .seek_absolute(seconds)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn seek_relative(state: State<'_, AppState>, delta: f64) -> Result<(), String> {
    state
        .core
        .engine
        .seek_relative(delta)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn frame_step(state: State<'_, AppState>) -> Result<(), String> {
    state.core.engine.frame_step().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn frame_back_step(state: State<'_, AppState>) -> Result<(), String> {
    state
        .core
        .engine
        .frame_back_step()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_volume(state: State<'_, AppState>, volume: f64) -> Result<(), String> {
    state
        .core
        .engine
        .set_volume(volume)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn add_volume(state: State<'_, AppState>, delta: f64) -> Result<(), String> {
    state
        .core
        .engine
        .add_volume(delta)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn toggle_mute(state: State<'_, AppState>) -> Result<(), String> {
    state.core.engine.toggle_mute().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_speed(state: State<'_, AppState>, speed: f64) -> Result<(), String> {
    state
        .core
        .engine
        .set_speed(speed)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn toggle_sub_visibility(state: State<'_, AppState>) -> Result<(), String> {
    state
        .core
        .engine
        .toggle_sub_visibility()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_sub_track(state: State<'_, AppState>, id: Option<i64>) -> Result<(), String> {
    state
        .core
        .engine
        .set_sub_track(id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cycle_sub_track(state: State<'_, AppState>, forward: bool) -> Result<(), String> {
    state
        .core
        .engine
        .cycle_sub_track(forward)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn add_sub_delay(state: State<'_, AppState>, delta: f64) -> Result<(), String> {
    state
        .core
        .engine
        .add_sub_delay(delta)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_audio_track(state: State<'_, AppState>, id: Option<i64>) -> Result<(), String> {
    state
        .core
        .engine
        .set_audio_track(id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cycle_audio_track(state: State<'_, AppState>, forward: bool) -> Result<(), String> {
    state
        .core
        .engine
        .cycle_audio_track(forward)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_window_mode(
    window: WebviewWindow,
    state: State<'_, AppState>,
    mode: WindowMode,
    mini_rect: Option<ViewportRect>,
) -> Result<(), String> {
    let bridge = TauriWindowBridge::new(window, Arc::clone(&state.compositor));
    state.core.set_window_mode(&bridge, mode, mini_rect)
}

#[tauri::command]
pub async fn scale_window_to_video(
    window: WebviewWindow,
    state: State<'_, AppState>,
    multiplier: f64,
) -> Result<(), String> {
    let bridge = TauriWindowBridge::new(window, Arc::clone(&state.compositor));
    state.core.scale_window_to_video(&bridge, multiplier)
}

#[tauri::command]
pub async fn set_hud_chrome_visible(
    window: WebviewWindow,
    state: State<'_, AppState>,
    visible: bool,
) -> Result<(), String> {
    let bridge = TauriWindowBridge::new(window, Arc::clone(&state.compositor));
    state.core.set_hud_chrome_visible(&bridge, visible)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;
    use zoet_player_core::{HudEventSink, PlayerError, PluginProgressSink, Result as CoreResult};

    #[derive(Default)]
    struct FakePlayer {
        snapshot: Mutex<PlaybackSnapshot>,
        loaded: Mutex<Vec<String>>,
        stopped_count: Mutex<usize>,
        fail_load: Mutex<bool>,
    }

    impl PlayerController for FakePlayer {
        fn set_hud_sink(&self, _sink: HudEventSink) {}
        fn set_plugin_progress_sink(&self, _sink: PluginProgressSink) {}
        fn snapshot(&self) -> PlaybackSnapshot {
            self.snapshot.lock().unwrap().clone()
        }
        fn load_file(&self, path_or_url: &str, _options: Option<LoadOptions>) -> CoreResult<()> {
            if *self.fail_load.lock().unwrap() {
                return Err(PlayerError::InvalidArgument("bad path".into()));
            }
            self.loaded.lock().unwrap().push(path_or_url.to_string());
            Ok(())
        }
        fn stop(&self) -> CoreResult<()> {
            *self.stopped_count.lock().unwrap() += 1;
            Ok(())
        }
        fn set_paused(&self, _paused: bool) -> CoreResult<()> {
            Ok(())
        }
        fn toggle_pause(&self) -> CoreResult<()> {
            Ok(())
        }
        fn seek_absolute(&self, _seconds: f64) -> CoreResult<()> {
            Ok(())
        }
        fn seek_relative(&self, _delta_seconds: f64) -> CoreResult<()> {
            Ok(())
        }
        fn frame_step(&self) -> CoreResult<()> {
            Ok(())
        }
        fn frame_back_step(&self) -> CoreResult<()> {
            Ok(())
        }
        fn set_volume(&self, _volume: f64) -> CoreResult<()> {
            Ok(())
        }
        fn add_volume(&self, _delta: f64) -> CoreResult<()> {
            Ok(())
        }
        fn set_muted(&self, _muted: bool) -> CoreResult<()> {
            Ok(())
        }
        fn toggle_mute(&self) -> CoreResult<()> {
            Ok(())
        }
        fn set_speed(&self, _speed: f64) -> CoreResult<()> {
            Ok(())
        }
        fn set_sub_visibility(&self, _visible: bool) -> CoreResult<()> {
            Ok(())
        }
        fn toggle_sub_visibility(&self) -> CoreResult<()> {
            Ok(())
        }
        fn set_sub_track(&self, _id: Option<i64>) -> CoreResult<()> {
            Ok(())
        }
        fn cycle_sub_track(&self, _forward: bool) -> CoreResult<()> {
            Ok(())
        }
        fn set_sub_delay(&self, _delay_seconds: f64) -> CoreResult<()> {
            Ok(())
        }
        fn add_sub_delay(&self, _delta_seconds: f64) -> CoreResult<()> {
            Ok(())
        }
        fn add_external_sub(
            &self,
            _url_or_path: &str,
            _title: Option<&str>,
            _lang: Option<&str>,
        ) -> CoreResult<()> {
            Ok(())
        }
        fn set_audio_track(&self, _id: Option<i64>) -> CoreResult<()> {
            Ok(())
        }
        fn cycle_audio_track(&self, _forward: bool) -> CoreResult<()> {
            Ok(())
        }
        fn set_glsl_shaders(&self, _shader_paths: &[String]) -> CoreResult<()> {
            Ok(())
        }
        fn set_deband(&self, _enabled: bool) -> CoreResult<()> {
            Ok(())
        }
        fn set_tls_verify(&self, _verify: bool) -> CoreResult<()> {
            Ok(())
        }
        fn shutdown(&self) {}
    }

    #[derive(Default)]
    struct FakeWindowBridge {
        mode: Mutex<WindowMode>,
        mini_rect: Mutex<Option<ViewportRect>>,
        controls_visible: Mutex<bool>,
        cursor_visible: Mutex<bool>,
        attached_mpv_windows: Mutex<Vec<i64>>,
        fitted_dims: Mutex<Vec<VideoDimensions>>,
        scaled_calls: Mutex<Vec<(VideoDimensions, f64)>>,
    }

    impl HostWindowBridge for FakeWindowBridge {
        fn current_mode(&self) -> WindowMode {
            *self.mode.lock().unwrap()
        }
        fn set_viewport(&self, mode: WindowMode, mini_rect: Option<ViewportRect>) {
            *self.mode.lock().unwrap() = mode;
            *self.mini_rect.lock().unwrap() = mini_rect;
        }
        fn set_window_controls_visible(&self, visible: bool) {
            *self.controls_visible.lock().unwrap() = visible;
        }
        fn set_cursor_visible(&self, visible: bool) {
            *self.cursor_visible.lock().unwrap() = visible;
        }
        fn attach_mpv_window(&self, mpv_window_id: i64) {
            self.attached_mpv_windows
                .lock()
                .unwrap()
                .push(mpv_window_id);
        }
        fn fit_window_to_video(&self, dimensions: VideoDimensions) {
            self.fitted_dims.lock().unwrap().push(dimensions);
        }
        fn scale_window_to_video(&self, dimensions: VideoDimensions, multiplier: f64) {
            self.scaled_calls
                .lock()
                .unwrap()
                .push((dimensions, multiplier));
        }
    }

    #[test]
    fn open_and_stop_media_coordinate_viewport_chrome_and_player_lifecycle() {
        let player = Arc::new(FakePlayer::default());
        let core = CommandCore {
            engine: player.clone(),
            startup_file: None,
        };
        let host = FakeWindowBridge::default();

        core.open_media(&host, "/videos/clip.mkv", None).unwrap();
        assert_eq!(host.current_mode(), WindowMode::Play);
        assert_eq!(
            player.loaded.lock().unwrap().as_slice(),
            &["/videos/clip.mkv"]
        );

        core.set_hud_chrome_visible(&host, false).unwrap();
        assert!(!*host.controls_visible.lock().unwrap());
        assert!(!*host.cursor_visible.lock().unwrap());

        core.stop_playback(&host).unwrap();
        assert_eq!(host.current_mode(), WindowMode::Browse);
        assert!(*host.controls_visible.lock().unwrap());
        assert_eq!(*player.stopped_count.lock().unwrap(), 1);
    }

    #[test]
    fn mini_player_switch_preserves_playback_and_suppresses_auto_aspect_resize() {
        let player = Arc::new(FakePlayer::default());
        let core = CommandCore {
            engine: player.clone(),
            startup_file: None,
        };
        let host = FakeWindowBridge::default();
        let rect = ViewportRect {
            x: 900.0,
            y: 500.0,
            width: 320.0,
            height: 180.0,
        };

        core.set_window_mode(&host, WindowMode::MiniPlayer, Some(rect))
            .unwrap();
        assert_eq!(host.current_mode(), WindowMode::MiniPlayer);
        assert_eq!(*host.mini_rect.lock().unwrap(), Some(rect));
        assert!(*host.controls_visible.lock().unwrap());
        assert_eq!(*player.stopped_count.lock().unwrap(), 0);

        // Video dimensions arriving while in MiniPlayer must not resize the main window.
        let dims = VideoDimensions {
            width: 1920,
            height: 1080,
        };
        let forwarded = CommandCore::handle_engine_event(
            &host,
            HudEvent::VideoDimensionsChanged { dimensions: dims },
        );
        assert!(forwarded.is_some());
        assert!(host.fitted_dims.lock().unwrap().is_empty());

        // Returning to Play Mode enables automatic aspect-ratio window fit.
        core.set_window_mode(&host, WindowMode::Play, None).unwrap();
        CommandCore::handle_engine_event(
            &host,
            HudEvent::VideoDimensionsChanged { dimensions: dims },
        );
        assert_eq!(host.fitted_dims.lock().unwrap().as_slice(), &[dims]);
    }

    #[test]
    fn native_window_ready_attaches_compositor_and_is_not_forwarded_to_js() {
        let host = FakeWindowBridge::default();
        let forwarded = CommandCore::handle_engine_event(
            &host,
            HudEvent::NativeWindowReady { window_id: 999_001 },
        );
        assert!(forwarded.is_none());
        assert_eq!(
            host.attached_mpv_windows.lock().unwrap().as_slice(),
            &[999_001]
        );
    }

    #[test]
    fn scale_window_and_error_propagation_behave_safely() {
        let player = Arc::new(FakePlayer::default());
        let core = CommandCore {
            engine: player.clone(),
            startup_file: None,
        };
        let host = FakeWindowBridge::default();

        // No-op when dimensions have not resolved yet.
        core.scale_window_to_video(&host, 2.0).unwrap();
        assert!(host.scaled_calls.lock().unwrap().is_empty());

        let dims = VideoDimensions {
            width: 1280,
            height: 720,
        };
        player.snapshot.lock().unwrap().dimensions = Some(dims);
        core.scale_window_to_video(&host, 0.5).unwrap();
        assert_eq!(host.scaled_calls.lock().unwrap().as_slice(), &[(dims, 0.5)]);

        *player.fail_load.lock().unwrap() = true;
        let err = core.open_media(&host, "", None).unwrap_err();
        assert!(err.contains("bad path"));
    }
}
