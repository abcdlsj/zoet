//! Core `libmpv` playback engine, property-observer throttling gateway,
//! aspect-ratio window geometry math, and cross-platform `wid` rendering options.

pub mod controller;
#[cfg(not(target_os = "ios"))]
pub mod engine;
pub mod error;
pub mod events;
#[cfg(not(target_os = "ios"))]
pub mod ffi;
pub mod geometry;
#[cfg(target_os = "macos")]
mod macos_image;
pub mod stats;
pub mod surface;
pub mod throttle;
pub mod thumbnail;
pub mod types;
pub mod upscale;

pub use controller::{HudEventSink, PlayerController, PluginProgressSink};
#[cfg(not(target_os = "ios"))]
pub use engine::{libmpv_api_version, PlayerEngine};
#[cfg(target_os = "ios")]
pub fn libmpv_api_version() -> (u32, u32) {
    (0, 0)
}
pub use error::{PlayerError, Result};
pub use events::{DispatchBatch, EventProcessor, MpvCoreEvent, MpvPropertyUpdate};
pub use geometry::{
    compute_aspect_fit_frame, compute_mini_player_rect, compute_scaled_frame, MiniPlayerCorner,
    WindowFrame, WorkArea, DEFAULT_MAX_WORK_AREA_RATIO,
};
pub use stats::{PlaybackStats, STATS_PROPERTIES};
pub use surface::{
    baseline_mpv_options, probe_linux_display_server, resolve_gpu_options, LinuxDisplayServer,
};
pub use throttle::ProgressThrottle;
pub use thumbnail::{compute_file_fingerprint, ThumbnailCache};
pub use types::{
    EndFileReason, HudEvent, LoadOptions, MediaTrack, PlaybackSnapshot, PlaybackState,
    PlayerConfig, PluginProgressSnapshot, RenderBackend, TrackType, VideoDimensions, ViewportRect,
    WindowMode, WindowsCompositionMode,
};
pub use upscale::{
    evaluate_auto_bypass, evaluate_bypass_condition, resolve_shader_chain, DropFrameGuard,
    UpscaleBypassKind, UpscaleManager, UpscaleOverloadAlert, UpscalePreset, UpscaleStatus,
};
