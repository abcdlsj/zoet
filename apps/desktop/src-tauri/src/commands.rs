use std::sync::Arc;

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{State, WebviewWindow};
use zoet_player_core::{
    libmpv_api_version, HudEvent, LoadOptions, PlaybackSnapshot, PlayerEngine, ViewportRect,
    WindowMode,
};

use crate::compositor::NativeCompositor;
use crate::window_geometry;

pub struct AppState {
    pub engine: Arc<PlayerEngine>,
    pub compositor: Arc<NativeCompositor>,
    pub startup_file: Option<String>,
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
        has_startup_file = state.startup_file.is_some(),
        "IPC get_platform_info invoked"
    );
    Ok(PlatformInfo {
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        libmpv_api: format!("{major}.{minor}"),
        startup_file: state.startup_file.clone(),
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
    let compositor = Arc::clone(&state.compositor);
    let win_for_events = window.clone();

    state.engine.set_hud_sink(Arc::new(move |event| {
        match &event {
            HudEvent::NativeWindowReady { window_id } => {
                tracing::info!(window_id = *window_id, "received libmpv window-id");
                compositor.attach_mpv_window(&win_for_events, *window_id);
                // Internal compositor event does not need to be pushed to JS.
                return;
            }
            HudEvent::VideoDimensionsChanged { dimensions } => {
                tracing::info!(
                    width = dimensions.width,
                    height = dimensions.height,
                    "resolved video display dimensions"
                );
                if compositor.current_mode() == WindowMode::Play {
                    let win_resize = win_for_events.clone();
                    let dims = *dimensions;
                    let _ = win_for_events.run_on_main_thread(move || {
                        window_geometry::fit_window_to_video(&win_resize, dims);
                    });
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
        let _ = channel.send(event);
    }));

    Ok(state.engine.snapshot())
}

#[tauri::command]
pub async fn open_media(
    window: WebviewWindow,
    state: State<'_, AppState>,
    path: String,
    options: Option<LoadOptions>,
) -> Result<(), String> {
    tracing::info!("IPC open_media invoked");
    // Enter Play Mode viewport immediately so the first frame renders without black flash.
    state
        .compositor
        .set_viewport(&window, WindowMode::Play, None);
    state
        .engine
        .load_file(&path, options)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn stop_playback(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state
        .compositor
        .set_viewport(&window, WindowMode::Browse, None);
    state.compositor.set_window_controls_visible(&window, true);
    state.engine.stop().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn toggle_pause(state: State<'_, AppState>) -> Result<(), String> {
    state.engine.toggle_pause().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_paused(state: State<'_, AppState>, paused: bool) -> Result<(), String> {
    state.engine.set_paused(paused).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn seek_absolute(state: State<'_, AppState>, seconds: f64) -> Result<(), String> {
    state
        .engine
        .seek_absolute(seconds)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn seek_relative(state: State<'_, AppState>, delta: f64) -> Result<(), String> {
    state.engine.seek_relative(delta).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn frame_step(state: State<'_, AppState>) -> Result<(), String> {
    state.engine.frame_step().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn frame_back_step(state: State<'_, AppState>) -> Result<(), String> {
    state.engine.frame_back_step().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_volume(state: State<'_, AppState>, volume: f64) -> Result<(), String> {
    state.engine.set_volume(volume).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn add_volume(state: State<'_, AppState>, delta: f64) -> Result<(), String> {
    state.engine.add_volume(delta).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn toggle_mute(state: State<'_, AppState>) -> Result<(), String> {
    state.engine.toggle_mute().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_speed(state: State<'_, AppState>, speed: f64) -> Result<(), String> {
    state.engine.set_speed(speed).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn toggle_sub_visibility(state: State<'_, AppState>) -> Result<(), String> {
    state
        .engine
        .toggle_sub_visibility()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_sub_track(state: State<'_, AppState>, id: Option<i64>) -> Result<(), String> {
    state.engine.set_sub_track(id).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cycle_sub_track(state: State<'_, AppState>, forward: bool) -> Result<(), String> {
    state
        .engine
        .cycle_sub_track(forward)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn add_sub_delay(state: State<'_, AppState>, delta: f64) -> Result<(), String> {
    state.engine.add_sub_delay(delta).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_audio_track(state: State<'_, AppState>, id: Option<i64>) -> Result<(), String> {
    state.engine.set_audio_track(id).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cycle_audio_track(state: State<'_, AppState>, forward: bool) -> Result<(), String> {
    state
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
    state.compositor.set_viewport(&window, mode, mini_rect);
    if mode != WindowMode::Play {
        state.compositor.set_window_controls_visible(&window, true);
    }
    Ok(())
}

#[tauri::command]
pub async fn scale_window_to_video(
    window: WebviewWindow,
    state: State<'_, AppState>,
    multiplier: f64,
) -> Result<(), String> {
    let Some(dims) = state.engine.snapshot().dimensions else {
        return Ok(());
    };
    let win_clone = window.clone();
    let _ = window.run_on_main_thread(move || {
        window_geometry::scale_window_to_video(&win_clone, dims, multiplier);
    });
    Ok(())
}

#[tauri::command]
pub async fn set_hud_chrome_visible(
    window: WebviewWindow,
    state: State<'_, AppState>,
    visible: bool,
) -> Result<(), String> {
    state
        .compositor
        .set_window_controls_visible(&window, visible);
    let _ = window.set_cursor_visible(visible);
    Ok(())
}
