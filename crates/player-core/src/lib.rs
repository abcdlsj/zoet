//! Core `libmpv` playback engine, property-observer throttling gateway,
//! aspect-ratio window geometry math, and cross-platform `wid` rendering options.

pub mod engine;
pub mod error;
pub mod ffi;
pub mod geometry;
pub mod surface;
pub mod throttle;
pub mod types;

pub use engine::{libmpv_api_version, HudEventSink, PlayerEngine, PluginProgressSink};
pub use error::{PlayerError, Result};
pub use geometry::{
    compute_aspect_fit_frame, compute_mini_player_rect, compute_scaled_frame, MiniPlayerCorner,
    WindowFrame, WorkArea, DEFAULT_MAX_WORK_AREA_RATIO,
};
pub use surface::{
    baseline_mpv_options, probe_linux_display_server, resolve_gpu_options, LinuxDisplayServer,
};
pub use throttle::ProgressThrottle;
pub use types::{
    EndFileReason, HudEvent, LoadOptions, MediaTrack, PlaybackSnapshot, PlaybackState,
    PlayerConfig, PluginProgressSnapshot, RenderBackend, TrackType, VideoDimensions, ViewportRect,
    WindowMode, WindowsCompositionMode,
};
