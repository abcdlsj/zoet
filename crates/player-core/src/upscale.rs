//! GPU real-time super-resolution preset resolution, native high-resolution
//! auto-bypass, dropped-frame circuit breaker, and A/B split-screen shader chain
//! construction (`docs/DESIGN.md` section 4.1).

use std::collections::{HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

/// Built-in GPU upscaling presets defined in `docs/DESIGN.md` section 4.1.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum UpscalePreset {
    #[default]
    Off,
    /// HD anime clear lines (`ArtCNN_C4F16`).
    AnimeClean,
    /// Low-bitrate / classic anime restore + denoise (`Anime4K` + `deband`).
    AnimeDenoise,
    /// Live-action cinema sharpness (`FSRCNNX_x2_8-0-4-1` + `KrigBilateral`).
    CinemaSharp,
}

impl UpscalePreset {
    /// Returns the recommended lighter fallback preset when the dropped-frame
    /// circuit breaker trips.
    pub fn lighter_fallback(self) -> Self {
        match self {
            Self::Off => Self::Off,
            Self::AnimeClean => Self::Off,
            Self::AnimeDenoise => Self::AnimeClean,
            Self::CinemaSharp => Self::AnimeClean,
        }
    }

    /// Whether this preset enables mpv's built-in `deband` filter.
    pub fn uses_deband(self) -> bool {
        matches!(self, Self::AnimeDenoise)
    }

    /// Whether the core shader chain operates on the `LUMA` hook (vs `MAIN`).
    fn is_luma_hook(self) -> bool {
        matches!(self, Self::AnimeClean | Self::CinemaSharp)
    }
}

/// Circuit-breaker overload warning surfaced to the HUD OSD.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpscaleOverloadAlert {
    pub drop_rate_percent: f64,
    pub suggested_preset: UpscalePreset,
}

/// Structured reason why GPU super-resolution is currently unavailable or bypassed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum UpscaleBypassKind {
    /// Video source is already native 4K (>= 2160p).
    #[serde(rename_all = "camelCase")]
    NativeHighRes { source_height: u32 },
    /// Video source height already meets or exceeds the current viewport height.
    #[serde(rename_all = "camelCase")]
    MeetsViewport { source_height: u32 },
    /// Platform-level suspension (e.g. AirPlay, PiP, thermal throttling).
    #[serde(rename_all = "camelCase")]
    External { reason: String },
}

impl UpscaleBypassKind {
    /// Human-readable English fallback message for native menus and logs.
    pub fn fallback_message(&self) -> String {
        match self {
            Self::NativeHighRes { source_height } => {
                format!("Bypassed for native {source_height}p source")
            }
            Self::MeetsViewport { source_height } => {
                format!("Bypassed: source ({source_height}p) meets viewport")
            }
            Self::External { reason } => reason.clone(),
        }
    }
}

/// Complete upscaling pipeline status surfaced to the frontend Quick Popover & OSD.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpscaleStatus {
    pub selected_preset: UpscalePreset,
    pub effective_preset: UpscalePreset,
    pub auto_bypassed: bool,
    pub bypass_reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bypass_kind: Option<UpscaleBypassKind>,
    pub split_compare: bool,
    pub overload_alert: Option<UpscaleOverloadAlert>,
}

impl Default for UpscaleStatus {
    fn default() -> Self {
        Self {
            selected_preset: UpscalePreset::Off,
            effective_preset: UpscalePreset::Off,
            auto_bypassed: false,
            bypass_reason: None,
            bypass_kind: None,
            split_compare: false,
            overload_alert: None,
        }
    }
}

/// Native 4K threshold (2160p) where upscaling shaders are always bypassed.
pub const NATIVE_4K_HEIGHT: u32 = 2160;
/// Sustained drop-rate threshold (5%) that trips the circuit breaker.
pub const DROP_RATE_THRESHOLD: f64 = 0.05;
/// Sliding observation window (3 seconds) required before tripping the circuit breaker.
pub const CIRCUIT_BREAKER_WINDOW: Duration = Duration::from_secs(3);

/// Evaluates whether the current source and viewport geometry disallow GPU upscaling,
/// independent of whether a preset is currently selected (`DESIGN.md` §4.1).
pub fn evaluate_bypass_condition(
    source_height: Option<u32>,
    viewport_physical_height: Option<u32>,
) -> Option<UpscaleBypassKind> {
    let src_h = source_height?;
    if src_h >= NATIVE_4K_HEIGHT {
        return Some(UpscaleBypassKind::NativeHighRes {
            source_height: src_h,
        });
    }
    if let Some(vp_h) = viewport_physical_height {
        if vp_h > 0 && src_h >= vp_h {
            return Some(UpscaleBypassKind::MeetsViewport {
                source_height: src_h,
            });
        }
    }
    None
}

/// Evaluates whether upscaling shaders should be bypassed for the given source
/// height and current rendering viewport physical pixel height (`DESIGN.md` §4.1).
pub fn evaluate_auto_bypass(
    preset: UpscalePreset,
    source_height: Option<u32>,
    viewport_physical_height: Option<u32>,
) -> Option<String> {
    if preset == UpscalePreset::Off {
        return None;
    }
    evaluate_bypass_condition(source_height, viewport_physical_height)
        .map(|kind| kind.fallback_message())
}

/// Resolves the ordered list of absolute GLSL shader file paths for a preset,
/// optionally wrapping the chain with A/B split-screen comparison hooks.
pub fn resolve_shader_chain(
    shader_dir: &Path,
    preset: UpscalePreset,
    split_compare: bool,
) -> Vec<String> {
    resolve_shader_chain_with_filter(shader_dir, preset, split_compare, |path| path.exists())
}

fn resolve_shader_chain_with_filter<F>(
    shader_dir: &Path,
    preset: UpscalePreset,
    split_compare: bool,
    mut exists: F,
) -> Vec<String>
where
    F: FnMut(&Path) -> bool,
{
    if preset == UpscalePreset::Off {
        return Vec::new();
    }

    let core_files: &[&str] = match preset {
        UpscalePreset::Off => &[],
        UpscalePreset::AnimeClean => &["ArtCNN_C4F16.glsl"],
        UpscalePreset::AnimeDenoise => &[
            "Anime4K_Clamp_Highlights.glsl",
            "Anime4K_Restore_CNN_M.glsl",
            "Anime4K_Upscale_Denoise_CNN_x2_M.glsl",
        ],
        UpscalePreset::CinemaSharp => &["FSRCNNX_x2_8-0-4-1.glsl", "KrigBilateral.glsl"],
    };

    let mut files: Vec<&str> = Vec::with_capacity(core_files.len() + 3);
    if split_compare {
        if preset.is_luma_hook() {
            files.push("zoet_ab_capture_luma.glsl");
            files.extend_from_slice(core_files);
            files.push("zoet_ab_split_luma.glsl");
            files.push("zoet_ab_divider.glsl");
        } else {
            files.push("zoet_ab_capture_main.glsl");
            files.extend_from_slice(core_files);
            files.push("zoet_ab_split_main.glsl");
        }
    } else {
        files.extend_from_slice(core_files);
    }

    files
        .into_iter()
        .map(|name| shader_dir.join(name))
        .filter(|path| exists(path))
        .map(|path| path.to_string_lossy().into_owned())
        .collect()
}

/// Sliding-window dropped-frame circuit breaker (`DESIGN.md` §4.1).
/// Monitors `vo-delayed-frame-count` increments and trips when drop rate exceeds 5%
/// over a continuous 3-second window while upscaling is active.
#[derive(Debug)]
pub struct DropFrameGuard {
    window: Duration,
    cooldown: Duration,
    samples: VecDeque<(Instant, u64)>,
    last_trip: Option<Instant>,
}

impl Default for DropFrameGuard {
    fn default() -> Self {
        Self::new(CIRCUIT_BREAKER_WINDOW, Duration::from_secs(10))
    }
}

impl DropFrameGuard {
    pub fn new(window: Duration, cooldown: Duration) -> Self {
        Self {
            window,
            cooldown,
            samples: VecDeque::new(),
            last_trip: None,
        }
    }

    pub fn reset(&mut self) {
        self.samples.clear();
    }

    /// Records a `vo-delayed-frame-count` observation. Returns `Some(alert)` when
    /// sustained frame drops exceed 5% over the 3-second window.
    pub fn record(
        &mut self,
        now: Instant,
        delayed_frames: u64,
        fps: f64,
        effective_preset: UpscalePreset,
    ) -> Option<UpscaleOverloadAlert> {
        if effective_preset == UpscalePreset::Off || fps <= 0.0 {
            self.samples.clear();
            return None;
        }

        // Reset if counter rolled back (e.g., new file loaded).
        if let Some(&(_, prev_count)) = self.samples.back() {
            if delayed_frames < prev_count {
                self.samples.clear();
            }
        }

        self.samples.push_back((now, delayed_frames));

        // Trim samples older than the sliding window while keeping the boundary sample.
        while self.samples.len() > 2 {
            let second_ts = self.samples[1].0;
            if now.saturating_duration_since(second_ts) >= self.window {
                self.samples.pop_front();
            } else {
                break;
            }
        }

        let &(oldest_ts, oldest_count) = self.samples.front()?;
        let elapsed = now.saturating_duration_since(oldest_ts);
        if elapsed < self.window {
            return None;
        }

        let expected_frames = elapsed.as_secs_f64() * fps;
        if expected_frames <= 1.0 {
            return None;
        }

        let delta_dropped = delayed_frames.saturating_sub(oldest_count) as f64;
        let drop_rate = delta_dropped / expected_frames;

        if drop_rate > DROP_RATE_THRESHOLD {
            let cooling_down = self
                .last_trip
                .is_some_and(|t| now.saturating_duration_since(t) < self.cooldown);
            if !cooling_down {
                self.last_trip = Some(now);
                return Some(UpscaleOverloadAlert {
                    drop_rate_percent: (drop_rate * 1000.0).round() / 10.0,
                    suggested_preset: effective_preset.lighter_fallback(),
                });
            }
        }
        None
    }
}

/// Stateful coordinator managing the active upscaling preset, auto-bypass logic,
/// A/B comparison toggle, and dropped-frame circuit breaker.
#[derive(Debug)]
pub struct UpscaleManager {
    shader_dir: PathBuf,
    available_shaders: HashSet<String>,
    selected_preset: UpscalePreset,
    split_compare: bool,
    source_height: Option<u32>,
    viewport_physical_height: Option<u32>,
    external_bypass_reason: Option<String>,
    overload_alert: Option<UpscaleOverloadAlert>,
    guard: DropFrameGuard,
}

impl UpscaleManager {
    pub fn new(shader_dir: PathBuf) -> Self {
        let available_shaders = std::fs::read_dir(&shader_dir)
            .ok()
            .into_iter()
            .flatten()
            .filter_map(|entry| entry.ok())
            .filter_map(|entry| entry.file_name().into_string().ok())
            .collect();
        Self {
            shader_dir,
            available_shaders,
            selected_preset: UpscalePreset::Off,
            split_compare: false,
            source_height: None,
            viewport_physical_height: None,
            external_bypass_reason: None,
            overload_alert: None,
            guard: DropFrameGuard::default(),
        }
    }

    /// Sets or clears a platform-level bypass reason (such as iOS PiP, AirPlay, or thermal
    /// throttling) that temporarily suspends super-resolution without changing the user's choice.
    pub fn set_external_bypass(
        &mut self,
        reason: Option<String>,
    ) -> (UpscaleStatus, Vec<String>, bool) {
        self.external_bypass_reason = reason.filter(|r| !r.trim().is_empty());
        self.compute_effective()
    }

    pub fn set_preset(&mut self, preset: UpscalePreset) -> (UpscaleStatus, Vec<String>, bool) {
        self.selected_preset = preset;
        self.overload_alert = None;
        self.guard.reset();
        self.compute_effective()
    }

    pub fn set_split_compare(&mut self, enabled: bool) -> (UpscaleStatus, Vec<String>, bool) {
        self.split_compare = enabled;
        self.compute_effective()
    }

    pub fn update_geometry(
        &mut self,
        source_height: Option<u32>,
        viewport_physical_height: Option<u32>,
    ) -> (UpscaleStatus, Vec<String>, bool) {
        if source_height.is_some() {
            self.source_height = source_height;
        }
        if viewport_physical_height.is_some() {
            self.viewport_physical_height = viewport_physical_height;
        }
        self.compute_effective()
    }

    /// Clears the active video's source height when playback stops so stale
    /// high-resolution bypass state does not carry over to the next file.
    pub fn clear_source_geometry(&mut self) -> UpscaleStatus {
        self.source_height = None;
        self.overload_alert = None;
        self.guard.reset();
        self.status()
    }

    pub fn record_frame_drops(
        &mut self,
        now: Instant,
        delayed_frames: u64,
        fps: f64,
    ) -> Option<UpscaleStatus> {
        let effective = self.effective_preset();
        let alert = self.guard.record(now, delayed_frames, fps, effective)?;
        self.overload_alert = Some(alert);
        Some(self.status())
    }

    pub fn dismiss_overload(&mut self) -> UpscaleStatus {
        self.overload_alert = None;
        self.status()
    }

    pub fn status(&self) -> UpscaleStatus {
        let bypass_kind = self
            .external_bypass_reason
            .as_ref()
            .map(|reason| UpscaleBypassKind::External {
                reason: reason.clone(),
            })
            .or_else(|| {
                evaluate_bypass_condition(self.source_height, self.viewport_physical_height)
            });
        let bypass_reason = bypass_kind
            .as_ref()
            .map(UpscaleBypassKind::fallback_message);
        let auto_bypassed = self.selected_preset != UpscalePreset::Off && bypass_kind.is_some();
        let effective_preset = if auto_bypassed {
            UpscalePreset::Off
        } else {
            self.selected_preset
        };
        UpscaleStatus {
            selected_preset: self.selected_preset,
            effective_preset,
            auto_bypassed,
            bypass_reason,
            bypass_kind,
            split_compare: self.split_compare,
            overload_alert: self.overload_alert.clone(),
        }
    }

    fn effective_preset(&self) -> UpscalePreset {
        self.status().effective_preset
    }

    fn compute_effective(&self) -> (UpscaleStatus, Vec<String>, bool) {
        let status = self.status();
        let shaders = resolve_shader_chain_with_filter(
            &self.shader_dir,
            status.effective_preset,
            status.split_compare,
            |path| {
                path.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|name| self.available_shaders.contains(name))
            },
        );
        let deband = status.effective_preset.uses_deband();
        (status, shaders, deband)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auto_bypasses_native_4k_and_source_ge_viewport_and_reengages_when_upscaling_needed() {
        assert!(evaluate_auto_bypass(UpscalePreset::AnimeClean, Some(2160), Some(2160)).is_some());
        assert!(evaluate_auto_bypass(UpscalePreset::AnimeClean, Some(1080), Some(1080)).is_some());
        assert!(evaluate_auto_bypass(UpscalePreset::AnimeClean, Some(1080), Some(2160)).is_none());
        assert!(evaluate_auto_bypass(UpscalePreset::Off, Some(2160), Some(2160)).is_none());
    }

    #[test]
    fn circuit_breaker_trips_only_when_drop_rate_exceeds_5_percent_over_3_seconds() {
        let mut guard = DropFrameGuard::new(Duration::from_secs(3), Duration::from_secs(10));
        let t0 = Instant::now();

        // 24 fps -> 72 frames in 3 seconds. 5% threshold = 3.6 frames.
        // 2 dropped frames (< 5%) does not trip.
        assert!(guard
            .record(t0, 0, 24.0, UpscalePreset::CinemaSharp)
            .is_none());
        assert!(guard
            .record(
                t0 + Duration::from_secs(3),
                2,
                24.0,
                UpscalePreset::CinemaSharp
            )
            .is_none());

        // 8 dropped frames in next 3 seconds (~11.1%) trips and suggests AnimeClean.
        let alert = guard
            .record(
                t0 + Duration::from_secs(6),
                10,
                24.0,
                UpscalePreset::CinemaSharp,
            )
            .expect("should trip circuit breaker");
        assert!(alert.drop_rate_percent > 5.0);
        assert_eq!(alert.suggested_preset, UpscalePreset::AnimeClean);

        // Cooldown prevents spamming repeated alerts immediately.
        assert!(guard
            .record(
                t0 + Duration::from_secs(7),
                20,
                24.0,
                UpscalePreset::CinemaSharp
            )
            .is_none());
    }

    #[test]
    fn external_bypass_suspends_and_restores_without_losing_user_preset() {
        let mut mgr = UpscaleManager::new(PathBuf::from("/nonexistent"));
        let (s1, _, _) = mgr.set_preset(UpscalePreset::AnimeClean);
        assert_eq!(s1.effective_preset, UpscalePreset::AnimeClean);
        assert!(!s1.auto_bypassed);

        let (s2, _, _) = mgr.set_external_bypass(Some("Paused during AirPlay".into()));
        assert_eq!(s2.selected_preset, UpscalePreset::AnimeClean);
        assert_eq!(s2.effective_preset, UpscalePreset::Off);
        assert!(s2.auto_bypassed);
        assert_eq!(s2.bypass_reason.as_deref(), Some("Paused during AirPlay"));

        let (s3, _, _) = mgr.set_external_bypass(None);
        assert_eq!(s3.effective_preset, UpscalePreset::AnimeClean);
        assert!(!s3.auto_bypassed);
        assert_eq!(s3.bypass_reason, None);
    }

    #[test]
    fn status_reports_bypass_condition_even_when_preset_is_off() {
        let mut mgr = UpscaleManager::new(PathBuf::from("/nonexistent"));
        let (s4k, _, _) = mgr.update_geometry(Some(2160), Some(1440));
        assert_eq!(s4k.selected_preset, UpscalePreset::Off);
        assert!(!s4k.auto_bypassed);
        assert_eq!(
            s4k.bypass_kind,
            Some(UpscaleBypassKind::NativeHighRes {
                source_height: 2160
            })
        );
        assert!(s4k
            .bypass_reason
            .as_deref()
            .is_some_and(|r| r.contains("2160p")));

        let (selected, _, _) = mgr.set_preset(UpscalePreset::AnimeClean);
        assert!(selected.auto_bypassed);
        assert_eq!(selected.effective_preset, UpscalePreset::Off);

        let cleared = mgr.clear_source_geometry();
        assert!(!cleared.auto_bypassed);
        assert_eq!(cleared.bypass_kind, None);
        assert_eq!(cleared.effective_preset, UpscalePreset::AnimeClean);
    }

    #[test]
    fn resolve_shader_chain_wraps_luma_and_main_presets_for_ab_split() {
        let tmp = std::env::temp_dir().join(format!("zoet-shader-test-{}", std::process::id()));
        std::fs::create_dir_all(&tmp).unwrap();
        for name in [
            "ArtCNN_C4F16.glsl",
            "Anime4K_Clamp_Highlights.glsl",
            "Anime4K_Restore_CNN_M.glsl",
            "Anime4K_Upscale_Denoise_CNN_x2_M.glsl",
            "zoet_ab_capture_luma.glsl",
            "zoet_ab_split_luma.glsl",
            "zoet_ab_divider.glsl",
            "zoet_ab_capture_main.glsl",
            "zoet_ab_split_main.glsl",
        ] {
            std::fs::write(tmp.join(name), "//!HOOK LUMA\n").unwrap();
        }

        let clean_split = resolve_shader_chain(&tmp, UpscalePreset::AnimeClean, true);
        assert_eq!(clean_split.len(), 4);
        assert!(clean_split[0].ends_with("zoet_ab_capture_luma.glsl"));
        assert!(clean_split[1].ends_with("ArtCNN_C4F16.glsl"));
        assert!(clean_split[2].ends_with("zoet_ab_split_luma.glsl"));
        assert!(clean_split[3].ends_with("zoet_ab_divider.glsl"));

        let denoise_split = resolve_shader_chain(&tmp, UpscalePreset::AnimeDenoise, true);
        assert_eq!(denoise_split.len(), 5);
        assert!(denoise_split[0].ends_with("zoet_ab_capture_main.glsl"));
        assert!(denoise_split[4].ends_with("zoet_ab_split_main.glsl"));

        let _ = std::fs::remove_dir_all(&tmp);
    }
}
