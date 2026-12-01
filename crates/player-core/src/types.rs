use serde::{Deserialize, Serialize};

/// Rendering backend override for `vo=gpu-next`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RenderBackend {
    #[default]
    Auto,
    /// macOS MoltenVK / Metal swapchain (`gpu-api=vulkan`, `gpu-context=moltenvk`).
    MoltenVk,
    /// Windows Direct3D 11 (`gpu-api=d3d11`).
    D3d11,
    /// Cross-platform Vulkan (`gpu-api=vulkan`).
    Vulkan,
}

/// Windows compositing mode described in `docs/DESIGN.md` sections 3.2 & 7.2.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WindowsCompositionMode {
    /// Primary mode: `WS_DISABLED` child `HWND` at `HWND_BOTTOM` beneath transparent WebView2.
    #[default]
    EmbeddedChild,
    /// Compatibility fallback for hybrid-GPU driver quirks: owned transparent overlay window.
    OwnedOverlay,
}

/// Configuration used to initialize a `PlayerEngine` instance attached to a native `wid`.
#[derive(Debug, Clone)]
pub struct PlayerConfig {
    /// Native window/layer handle cast to `i64` for `libmpv`'s `wid` option.
    /// - macOS (`vo=gpu-next` + `moltenvk`): `CAMetalLayer *` pointer (or `NSView *` depending on context).
    /// - Windows (`vo=gpu-next` + `d3d11`/`vulkan`): child `HWND`.
    /// - Linux X11: XID `Window`.
    pub wid: i64,
    pub render_backend: RenderBackend,
    pub hwdec: String,
    pub hud_throttle_ms: u64,
    pub plugin_throttle_ms: u64,
}

impl PlayerConfig {
    pub fn new(wid: i64) -> Self {
        Self {
            wid,
            render_backend: RenderBackend::Auto,
            hwdec: "auto-safe".to_string(),
            // 83ms ~= 12 Hz, within the 10-15 Hz budget in DESIGN.md 2.2.
            hud_throttle_ms: 83,
            // 10_000ms = 0.1 Hz steady-state plugin progress cadence in DESIGN.md 2.2.
            plugin_throttle_ms: 10_000,
        }
    }
}

/// High-level playback lifecycle state.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PlaybackState {
    #[default]
    Idle,
    Loading,
    Playing,
    Paused,
    Ended,
    Error,
}

/// Logical window presentation mode for single-instance viewport switching.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WindowMode {
    #[default]
    Browse,
    Play,
    MiniPlayer,
}

/// Logical point rectangle inside the host content view.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewportRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Video display dimensions reported by `libmpv` (`dwidth` / `dheight`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoDimensions {
    pub width: u32,
    pub height: u32,
}

impl VideoDimensions {
    pub fn is_valid(&self) -> bool {
        self.width > 0 && self.height > 0
    }

    pub fn aspect_ratio(&self) -> f64 {
        if self.height == 0 {
            16.0 / 9.0
        } else {
            self.width as f64 / self.height as f64
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TrackType {
    Video,
    Audio,
    Sub,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaTrack {
    pub id: i64,
    pub track_type: TrackType,
    pub title: Option<String>,
    pub lang: Option<String>,
    pub codec: Option<String>,
    pub selected: bool,
    pub default: bool,
    pub external: bool,
}

/// Full player snapshot emitted on discrete transitions and initial sync.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackSnapshot {
    pub state: PlaybackState,
    pub path: Option<String>,
    pub title: String,
    pub position: f64,
    pub duration: f64,
    pub cache_time: f64,
    pub paused: bool,
    #[serde(default)]
    pub buffering: bool,
    pub eof_reached: bool,
    pub volume: f64,
    pub muted: bool,
    pub speed: f64,
    pub sub_visible: bool,
    pub sub_delay: f64,
    pub audio_delay: f64,
    pub fps: Option<f64>,
    pub dimensions: Option<VideoDimensions>,
    pub tracks: Vec<MediaTrack>,
    pub active_audio_id: Option<i64>,
    pub active_sub_id: Option<i64>,
}

impl Default for PlaybackSnapshot {
    fn default() -> Self {
        Self {
            state: PlaybackState::Idle,
            path: None,
            title: String::new(),
            position: 0.0,
            duration: 0.0,
            cache_time: 0.0,
            paused: false,
            buffering: false,
            eof_reached: false,
            volume: 100.0,
            muted: false,
            speed: 1.0,
            sub_visible: true,
            sub_delay: 0.0,
            audio_delay: 0.0,
            fps: None,
            dimensions: None,
            tracks: Vec::new(),
            active_audio_id: None,
            active_sub_id: None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EndFileReason {
    Eof,
    Stop,
    Quit,
    Error,
    Redirect,
    Unknown,
}

/// Events streamed over Tauri `Channel` to the HUD frontend.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum HudEvent {
    /// High-frequency progress telemetry throttled to 10-15 Hz.
    Progress {
        position: f64,
        duration: f64,
        cache_time: f64,
        paused: bool,
        #[serde(default)]
        buffering: bool,
    },
    /// Discrete state change (pause, volume, speed, tracks, metadata).
    StateChanged { snapshot: PlaybackSnapshot },
    /// Video display dimensions resolved on first frame or aspect change.
    VideoDimensionsChanged { dimensions: VideoDimensions },
    /// Playback stream started and metadata resolved.
    FileLoaded { path: String, title: String },
    /// First playable frame has been decoded and queued for display (initial buffering/seek done).
    PlaybackReady,
    /// Active playback ended.
    EndFile {
        reason: EndFileReason,
        error: Option<String>,
    },
    /// Seek completed cleanly.
    SeekCompleted { position: f64 },
    /// Native VO window pointer/ID reported by libmpv (`window-id` property).
    /// Used by the macOS `macvk` host adapter to reparent mpv's MetalLayer view
    /// into our single-window compositor when upstream libmpv ignores `wid`.
    NativeWindowReady { window_id: i64 },
    /// Frame delay telemetry observed from `vo-delayed-frame-count` for the
    /// GPU upscaling dropped-frame circuit breaker (DESIGN.md 4.1).
    FrameDropSample { delayed_frames: u64, fps: f64 },
    /// Updated GPU super-resolution pipeline status (preset, auto-bypass, split compare, overload).
    UpscaleStatusChanged {
        status: crate::upscale::UpscaleStatus,
    },
}

/// Throttled (0.1 Hz steady-state, immediate on pause/seek/eof) progress payload
/// reserved for the Phase 2 plugin runtime callback gateway.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginProgressSnapshot {
    pub position: f64,
    pub duration: f64,
    pub paused: bool,
    pub eof_reached: bool,
    pub volume: f64,
    pub active_audio_id: Option<i64>,
    pub active_sub_id: Option<i64>,
}

/// Optional load options supporting Phase 2 plugin sessions (start position, HTTP headers,
/// playback speed, audio-only background mode, and initial audio/subtitle track selection).
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadOptions {
    #[serde(default)]
    pub start_position: Option<f64>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub headers: Vec<(String, String)>,
    #[serde(default)]
    pub speed: Option<f64>,
    #[serde(default)]
    pub audio_only: bool,
    #[serde(default)]
    pub audio_track_id: Option<i64>,
    #[serde(default)]
    pub subtitle_track_id: Option<i64>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hud_event_serializes_variant_fields_in_camel_case() {
        let json = serde_json::to_value(HudEvent::Progress {
            position: 10.0,
            duration: 120.0,
            cache_time: 25.0,
            paused: false,
            buffering: true,
        })
        .unwrap();
        assert_eq!(json["kind"], "progress");
        assert_eq!(json["cacheTime"], 25.0);
        assert!(json.get("cache_time").is_none());
    }
}
