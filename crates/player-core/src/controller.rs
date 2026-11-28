use crate::error::Result;
use crate::stats::PlaybackStats;
use crate::types::{HudEvent, LoadOptions, PlaybackSnapshot, PluginProgressSnapshot};
use crate::upscale::UpscalePreset;
use std::sync::Arc;

pub type HudEventSink = Arc<dyn Fn(HudEvent) + Send + Sync + 'static>;
pub type PluginProgressSink = Arc<dyn Fn(PluginProgressSnapshot) + Send + Sync + 'static>;

/// Abstraction over the playback engine so host adapters (Tauri IPC commands,
/// plugin runtime, and tests) can drive playback without coupling directly to `libmpv`.
pub trait PlayerController: Send + Sync {
    fn set_hud_sink(&self, sink: HudEventSink);
    fn set_plugin_progress_sink(&self, sink: PluginProgressSink);
    fn snapshot(&self) -> PlaybackSnapshot;

    fn load_file(&self, path_or_url: &str, options: Option<LoadOptions>) -> Result<()>;
    fn stop(&self) -> Result<()>;

    fn set_paused(&self, paused: bool) -> Result<()>;
    fn toggle_pause(&self) -> Result<()>;

    fn seek_absolute(&self, seconds: f64) -> Result<()>;
    fn seek_relative(&self, delta_seconds: f64) -> Result<()>;
    fn frame_step(&self) -> Result<()>;
    fn frame_back_step(&self) -> Result<()>;

    fn set_volume(&self, volume: f64) -> Result<()>;
    fn add_volume(&self, delta: f64) -> Result<()>;
    fn set_muted(&self, muted: bool) -> Result<()>;
    fn toggle_mute(&self) -> Result<()>;

    fn set_speed(&self, speed: f64) -> Result<()>;

    fn set_sub_visibility(&self, visible: bool) -> Result<()>;
    fn toggle_sub_visibility(&self) -> Result<()>;
    fn set_sub_track(&self, id: Option<i64>) -> Result<()>;
    fn cycle_sub_track(&self, forward: bool) -> Result<()>;
    fn set_sub_delay(&self, delay_seconds: f64) -> Result<()>;
    fn add_sub_delay(&self, delta_seconds: f64) -> Result<()>;
    fn add_external_sub(
        &self,
        url_or_path: &str,
        title: Option<&str>,
        lang: Option<&str>,
        select: bool,
    ) -> Result<()>;

    fn set_audio_track(&self, id: Option<i64>) -> Result<()>;
    fn cycle_audio_track(&self, forward: bool) -> Result<()>;
    fn set_audio_delay(&self, delay_seconds: f64) -> Result<()>;
    fn add_audio_delay(&self, delta_seconds: f64) -> Result<()>;

    /// Overrides the display aspect ratio (`"16:9"`, `"2.35:1"`, ...); `None` restores the
    /// container/stream aspect.
    fn set_aspect_override(&self, aspect: Option<&str>) -> Result<()>;

    /// Synchronously writes the current frame (with subtitles) to `path`. The image format
    /// follows the file extension.
    fn screenshot_to_file(&self, path: &str) -> Result<()>;

    /// One-shot read of a property in libmpv's string form. Node-valued properties are
    /// returned as JSON text. `None` when the property is unavailable.
    fn get_property_string(&self, name: &str) -> Option<String>;

    /// On-demand diagnostics for the stats overlay, built from one-shot property reads.
    fn playback_stats(&self) -> PlaybackStats {
        PlaybackStats::collect(|name| self.get_property_string(name))
    }

    fn set_glsl_shaders(&self, shader_paths: &[String]) -> Result<()>;
    fn set_deband(&self, enabled: bool) -> Result<()>;
    /// Configures native platform upscalers (e.g. iOS MetalFX + Metal shaders) that take
    /// semantic preset & A/B split flags rather than mpv `.glsl` hook paths.
    fn set_upscale_mode(&self, _preset: UpscalePreset, _split_compare: bool) -> Result<()> {
        Ok(())
    }
    fn set_tls_verify(&self, verify: bool) -> Result<()>;

    fn shutdown(&self);
}
