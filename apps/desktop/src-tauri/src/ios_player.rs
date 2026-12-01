#![cfg_attr(not(target_os = "ios"), allow(dead_code))]

//! iOS native `AVPlayer` playback controller and Rust <-> Swift FFI bridge.
//!
//! Architecture:
//! - On iOS, `ZoetIosPlayer.swift` (compiled into the Xcode app target) owns a single persistent
//!   `AVPlayer` + `AVPlayerLayer` mounted strictly behind the transparent `WKWebView`, plus
//!   `AVAudioSession`, `MPNowPlayingInfoCenter`, `MPRemoteCommandCenter`, `AVPictureInPictureController`,
//!   `AVRoutePickerView`, screen orientation, brightness, and haptic feedback.
//! - Rust drives Swift through `@_cdecl` C symbols declared below and receives asynchronous
//!   playback telemetry back through `zoet_ios_player_emit_event`.
//! - High-frequency progress ticks pass through `zoet_player_core::ProgressThrottle` so HUD
//!   receives ~12 Hz updates while plugins receive the exact 0.1 Hz steady-state cadence
//!   (bypassed immediately on pause, seek, and EOF).

use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use zoet_player_core::{
    EndFileReason, HudEvent, HudEventSink, MediaTrack, PlaybackSnapshot, PlaybackState,
    PluginProgressSink, PluginProgressSnapshot, ProgressThrottle, VideoDimensions,
};

#[cfg(target_os = "ios")]
use std::ffi::{c_char, c_void, CStr, CString};
#[cfg(target_os = "ios")]
use std::sync::OnceLock;
#[cfg(target_os = "ios")]
use zoet_player_core::{
    LoadOptions, PlayerController, PlayerError, Result, ViewportRect, WindowMode,
};

/// Events pushed from Swift `ZoetIosPlayer` into Rust via `zoet_ios_player_emit_event`.
#[derive(Debug, Clone, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum IosNativeEvent {
    Progress {
        position: f64,
        duration: f64,
        cache_time: f64,
        paused: bool,
        #[serde(default)]
        buffering: bool,
    },
    State {
        paused: bool,
        #[serde(default)]
        buffering: bool,
        eof_reached: bool,
        speed: f64,
        volume: f64,
        muted: bool,
        #[serde(default)]
        duration: Option<f64>,
        #[serde(default)]
        position: Option<f64>,
    },
    FileLoaded {
        path: String,
        title: String,
    },
    PlaybackReady,
    Dimensions {
        width: u32,
        height: u32,
    },
    Tracks {
        tracks: Vec<MediaTrack>,
        active_audio_id: Option<i64>,
        active_sub_id: Option<i64>,
    },
    SeekCompleted {
        position: f64,
    },
    EndFile {
        reason: EndFileReason,
        error: Option<String>,
    },
    RemoteCommand {
        command: String,
    },
    PipChanged {
        active: bool,
    },
    UpscaleBypass {
        #[serde(default)]
        reason: Option<String>,
    },
}

pub type RemoteCommandSink = Arc<dyn Fn(String) + Send + Sync + 'static>;
pub type PipStateSink = Arc<dyn Fn(bool) + Send + Sync + 'static>;
pub type UpscaleBypassSink = Arc<dyn Fn(Option<String>) + Send + Sync + 'static>;

/// Pure-Rust event & snapshot state machine shared by `IosPlayerEngine` and cross-platform tests.
pub struct IosEngineState {
    snapshot: RwLock<PlaybackSnapshot>,
    hud_throttle: Mutex<ProgressThrottle<()>>,
    plugin_throttle: Mutex<ProgressThrottle<()>>,
    hud_sink: RwLock<Option<HudEventSink>>,
    plugin_sink: RwLock<Option<PluginProgressSink>>,
    remote_sink: RwLock<Option<RemoteCommandSink>>,
    pip_sink: RwLock<Option<PipStateSink>>,
    upscale_bypass_sink: RwLock<Option<UpscaleBypassSink>>,
}

impl Default for IosEngineState {
    fn default() -> Self {
        Self::new()
    }
}

impl IosEngineState {
    pub fn new() -> Self {
        Self {
            snapshot: RwLock::new(PlaybackSnapshot::default()),
            hud_throttle: Mutex::new(ProgressThrottle::new(Duration::from_millis(83))),
            plugin_throttle: Mutex::new(ProgressThrottle::new(Duration::from_secs(10))),
            hud_sink: RwLock::new(None),
            plugin_sink: RwLock::new(None),
            remote_sink: RwLock::new(None),
            pip_sink: RwLock::new(None),
            upscale_bypass_sink: RwLock::new(None),
        }
    }

    pub fn snapshot(&self) -> PlaybackSnapshot {
        self.snapshot.read().map(|g| g.clone()).unwrap_or_default()
    }

    pub fn set_hud_sink(&self, sink: HudEventSink) {
        if let Ok(mut g) = self.hud_sink.write() {
            *g = Some(sink);
        }
    }

    pub fn set_plugin_progress_sink(&self, sink: PluginProgressSink) {
        if let Ok(mut g) = self.plugin_sink.write() {
            *g = Some(sink);
        }
    }

    pub fn set_remote_command_sink(&self, sink: RemoteCommandSink) {
        if let Ok(mut g) = self.remote_sink.write() {
            *g = Some(sink);
        }
    }

    pub fn set_pip_state_sink(&self, sink: PipStateSink) {
        if let Ok(mut g) = self.pip_sink.write() {
            *g = Some(sink);
        }
    }

    pub fn set_upscale_bypass_sink(&self, sink: UpscaleBypassSink) {
        if let Ok(mut g) = self.upscale_bypass_sink.write() {
            *g = Some(sink);
        }
    }

    pub fn mark_loading(&self, url: &str, title: String) {
        if let Ok(mut snap) = self.snapshot.write() {
            snap.state = PlaybackState::Loading;
            snap.path = Some(url.to_string());
            snap.title = title;
            snap.buffering = false;
            snap.eof_reached = false;
            snap.dimensions = None;
            snap.tracks.clear();
            snap.active_audio_id = None;
            snap.active_sub_id = None;
        }
        if let Ok(mut t) = self.hud_throttle.lock() {
            t.clear();
        }
        if let Ok(mut t) = self.plugin_throttle.lock() {
            t.clear();
        }
    }

    pub fn mark_stopped(&self) {
        if let Ok(mut snap) = self.snapshot.write() {
            snap.state = PlaybackState::Idle;
            snap.path = None;
            snap.paused = false;
            snap.buffering = false;
            snap.eof_reached = false;
            snap.position = 0.0;
            snap.duration = 0.0;
            snap.cache_time = 0.0;
        }
        let snap = self.snapshot();
        self.emit_hud(HudEvent::StateChanged { snapshot: snap });
    }

    pub fn handle_native_event(&self, event: IosNativeEvent, now: Instant) {
        match event {
            IosNativeEvent::Progress {
                position,
                duration,
                cache_time,
                paused,
                buffering,
            } => {
                let (plugin_payload, should_hud, should_plugin) = {
                    if let Ok(mut snap) = self.snapshot.write() {
                        snap.position = position.max(0.0);
                        if duration > 0.0 {
                            snap.duration = duration;
                        }
                        snap.cache_time = cache_time.max(0.0);
                        snap.paused = paused;
                        snap.buffering = buffering;
                        if snap.state == PlaybackState::Loading && duration > 0.0 {
                            snap.state = if paused {
                                PlaybackState::Paused
                            } else {
                                PlaybackState::Playing
                            };
                        }
                        let hud = self
                            .hud_throttle
                            .lock()
                            .map(|mut t| t.push((), now, false).is_some())
                            .unwrap_or(true);
                        let plugin = self
                            .plugin_throttle
                            .lock()
                            .map(|mut t| t.push((), now, false).is_some())
                            .unwrap_or(false);
                        let p = PluginProgressSnapshot {
                            position: snap.position,
                            duration: snap.duration,
                            paused: snap.paused,
                            eof_reached: snap.eof_reached,
                            volume: snap.volume,
                            active_audio_id: snap.active_audio_id,
                            active_sub_id: snap.active_sub_id,
                        };
                        (p, hud, plugin)
                    } else {
                        return;
                    }
                };

                if should_hud {
                    self.emit_hud(HudEvent::Progress {
                        position: plugin_payload.position,
                        duration: plugin_payload.duration,
                        cache_time: cache_time.max(0.0),
                        paused: plugin_payload.paused,
                        buffering,
                    });
                }
                if should_plugin {
                    self.emit_plugin(plugin_payload);
                }
            }
            IosNativeEvent::State {
                paused,
                buffering,
                eof_reached,
                speed,
                volume,
                muted,
                duration,
                position,
            } => {
                let (snap, pause_changed) = {
                    let Ok(mut g) = self.snapshot.write() else {
                        return;
                    };
                    let prev_paused = g.paused;
                    g.paused = paused;
                    g.buffering = buffering;
                    g.eof_reached = eof_reached;
                    if speed > 0.0 {
                        g.speed = speed;
                    }
                    g.volume = volume.clamp(0.0, 200.0);
                    g.muted = muted;
                    if let Some(d) = duration {
                        if d > 0.0 {
                            g.duration = d;
                        }
                    }
                    if let Some(p) = position {
                        g.position = p.max(0.0);
                    }
                    g.state = if eof_reached {
                        PlaybackState::Ended
                    } else if paused {
                        PlaybackState::Paused
                    } else if g.path.is_some() {
                        PlaybackState::Playing
                    } else {
                        PlaybackState::Idle
                    };
                    (g.clone(), prev_paused != paused)
                };

                self.emit_hud(HudEvent::StateChanged {
                    snapshot: snap.clone(),
                });
                if pause_changed || eof_reached {
                    if let Ok(mut t) = self.plugin_throttle.lock() {
                        let _ = t.push((), now, true);
                    }
                    self.emit_plugin(PluginProgressSnapshot {
                        position: snap.position,
                        duration: snap.duration,
                        paused: snap.paused,
                        eof_reached: snap.eof_reached,
                        volume: snap.volume,
                        active_audio_id: snap.active_audio_id,
                        active_sub_id: snap.active_sub_id,
                    });
                }
            }
            IosNativeEvent::FileLoaded { path, title } => {
                if let Ok(mut g) = self.snapshot.write() {
                    g.path = Some(path.clone());
                    if !title.is_empty() {
                        g.title = title.clone();
                    }
                }
                self.emit_hud(HudEvent::FileLoaded { path, title });
            }
            IosNativeEvent::PlaybackReady => {
                let snap = {
                    let Ok(mut g) = self.snapshot.write() else {
                        return;
                    };
                    g.buffering = false;
                    if g.state == PlaybackState::Loading {
                        g.state = if g.paused {
                            PlaybackState::Paused
                        } else {
                            PlaybackState::Playing
                        };
                    }
                    g.clone()
                };
                self.emit_hud(HudEvent::PlaybackReady);
                self.emit_hud(HudEvent::StateChanged { snapshot: snap });
            }
            IosNativeEvent::Dimensions { width, height } => {
                if width == 0 || height == 0 {
                    return;
                }
                let dimensions = VideoDimensions { width, height };
                if let Ok(mut g) = self.snapshot.write() {
                    g.dimensions = Some(dimensions);
                }
                self.emit_hud(HudEvent::VideoDimensionsChanged { dimensions });
            }
            IosNativeEvent::Tracks {
                tracks,
                active_audio_id,
                active_sub_id,
            } => {
                let snap = {
                    let Ok(mut g) = self.snapshot.write() else {
                        return;
                    };
                    g.tracks = tracks;
                    g.active_audio_id = active_audio_id;
                    g.active_sub_id = active_sub_id;
                    g.clone()
                };
                self.emit_hud(HudEvent::StateChanged { snapshot: snap });
            }
            IosNativeEvent::SeekCompleted { position } => {
                let snap = {
                    let Ok(mut g) = self.snapshot.write() else {
                        return;
                    };
                    g.position = position.max(0.0);
                    g.clone()
                };
                if let Ok(mut t) = self.plugin_throttle.lock() {
                    let _ = t.push((), now, true);
                }
                self.emit_hud(HudEvent::SeekCompleted {
                    position: snap.position,
                });
                self.emit_plugin(PluginProgressSnapshot {
                    position: snap.position,
                    duration: snap.duration,
                    paused: snap.paused,
                    eof_reached: snap.eof_reached,
                    volume: snap.volume,
                    active_audio_id: snap.active_audio_id,
                    active_sub_id: snap.active_sub_id,
                });
            }
            IosNativeEvent::EndFile { reason, error } => {
                let snap = {
                    let Ok(mut g) = self.snapshot.write() else {
                        return;
                    };
                    g.buffering = false;
                    g.eof_reached = reason == EndFileReason::Eof;
                    g.state = match reason {
                        EndFileReason::Eof => PlaybackState::Ended,
                        EndFileReason::Error => PlaybackState::Error,
                        _ => PlaybackState::Idle,
                    };
                    g.clone()
                };
                if reason == EndFileReason::Eof {
                    if let Ok(mut t) = self.plugin_throttle.lock() {
                        let _ = t.push((), now, true);
                    }
                    self.emit_plugin(PluginProgressSnapshot {
                        position: snap.position,
                        duration: snap.duration,
                        paused: true,
                        eof_reached: true,
                        volume: snap.volume,
                        active_audio_id: snap.active_audio_id,
                        active_sub_id: snap.active_sub_id,
                    });
                }
                self.emit_hud(HudEvent::EndFile { reason, error });
            }
            IosNativeEvent::RemoteCommand { command } => {
                if let Ok(g) = self.remote_sink.read() {
                    if let Some(sink) = g.as_ref() {
                        sink(command);
                    }
                }
            }
            IosNativeEvent::PipChanged { active } => {
                if let Ok(g) = self.pip_sink.read() {
                    if let Some(sink) = g.as_ref() {
                        sink(active);
                    }
                }
            }
            IosNativeEvent::UpscaleBypass { reason } => {
                if let Ok(g) = self.upscale_bypass_sink.read() {
                    if let Some(sink) = g.as_ref() {
                        sink(reason);
                    }
                }
            }
        }
    }

    fn emit_hud(&self, ev: HudEvent) {
        if let Ok(g) = self.hud_sink.read() {
            if let Some(sink) = g.as_ref() {
                sink(ev);
            }
        }
    }

    fn emit_plugin(&self, snap: PluginProgressSnapshot) {
        if let Ok(g) = self.plugin_sink.read() {
            if let Some(sink) = g.as_ref() {
                sink(snap);
            }
        }
    }
}

/// JSON payload serialized to Swift when loading a media URL/file on iOS.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IosLoadPayload {
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub title: String,
    pub subtitle: Option<String>,
    pub artwork_url: Option<String>,
    pub start_position: Option<f64>,
    pub speed: Option<f64>,
    pub audio_only: bool,
    pub audio_track_id: Option<i64>,
    pub subtitle_track_id: Option<i64>,
}

#[cfg(target_os = "ios")]
static GLOBAL_IOS_STATE: OnceLock<Arc<IosEngineState>> = OnceLock::new();

/// C-ABI function table registered by `ZoetIosPlayer.swift` at app startup (`main.mm`)
/// before `start_app()` runs, avoiding unresolved symbols when Cargo builds the `cdylib` target.
#[cfg(target_os = "ios")]
#[repr(C)]
#[derive(Clone, Copy)]
pub struct ZoetIosVTable {
    pub attach_webview: unsafe extern "C" fn(*mut c_void),
    pub set_viewport: unsafe extern "C" fn(i32, f64, f64, f64, f64),
    pub load: unsafe extern "C" fn(*const c_char),
    pub stop: unsafe extern "C" fn(),
    pub set_paused: unsafe extern "C" fn(bool),
    pub toggle_pause: unsafe extern "C" fn(),
    pub seek_absolute: unsafe extern "C" fn(f64),
    pub seek_relative: unsafe extern "C" fn(f64),
    pub set_volume: unsafe extern "C" fn(f64),
    pub set_muted: unsafe extern "C" fn(bool),
    pub set_speed: unsafe extern "C" fn(f64),
    pub set_audio_track: unsafe extern "C" fn(i64),
    pub set_sub_track: unsafe extern "C" fn(i64),
    pub set_sub_visibility: unsafe extern "C" fn(bool),
    pub set_sub_delay: unsafe extern "C" fn(f64),
    pub set_audio_delay: unsafe extern "C" fn(f64),
    pub add_external_sub: unsafe extern "C" fn(*const c_char, *const c_char, *const c_char, bool),
    pub set_video_gravity: unsafe extern "C" fn(*const c_char),
    pub start_pip: unsafe extern "C" fn(),
    pub show_airplay: unsafe extern "C" fn(),
    pub set_orientation: unsafe extern "C" fn(*const c_char),
    pub set_brightness: unsafe extern "C" fn(f64),
    pub get_brightness: unsafe extern "C" fn() -> f64,
    pub haptic: unsafe extern "C" fn(*const c_char),
    pub set_now_playing: unsafe extern "C" fn(*const c_char, *const c_char, *const c_char),
    pub set_upscale: unsafe extern "C" fn(*const c_char, bool),
    pub set_glsl_shaders: unsafe extern "C" fn(*const c_char),
    pub set_deband: unsafe extern "C" fn(bool),
    pub set_tls_verify: unsafe extern "C" fn(bool),
}

#[cfg(target_os = "ios")]
static IOS_VTABLE: OnceLock<ZoetIosVTable> = OnceLock::new();

#[cfg(target_os = "ios")]
#[no_mangle]
pub extern "C" fn zoet_ios_register_vtable(vtable: *const ZoetIosVTable) {
    if vtable.is_null() {
        return;
    }
    let copy = unsafe { *vtable };
    let _ = IOS_VTABLE.set(copy);
}

#[cfg(target_os = "ios")]
#[inline]
fn vtable() -> Option<&'static ZoetIosVTable> {
    IOS_VTABLE.get()
}

/// Entrypoint invoked by Swift `ZoetIosPlayer` whenever AVPlayer state/progress changes.
#[cfg(target_os = "ios")]
#[no_mangle]
pub extern "C" fn zoet_ios_player_emit_event(json_ptr: *const c_char) {
    if json_ptr.is_null() {
        return;
    }
    let raw = unsafe { CStr::from_ptr(json_ptr) };
    let Ok(text) = raw.to_str() else {
        return;
    };
    let Ok(event) = serde_json::from_str::<IosNativeEvent>(text) else {
        tracing::warn!("ignored malformed iOS player event payload");
        return;
    };
    if let Some(state) = GLOBAL_IOS_STATE.get() {
        state.handle_native_event(event, Instant::now());
    }
}

#[cfg(target_os = "ios")]
pub struct IosPlayerEngine {
    state: Arc<IosEngineState>,
}

#[cfg(target_os = "ios")]
impl IosPlayerEngine {
    pub fn new() -> Self {
        let state = GLOBAL_IOS_STATE
            .get_or_init(|| Arc::new(IosEngineState::new()))
            .clone();
        Self { state }
    }

    pub fn state(&self) -> Arc<IosEngineState> {
        Arc::clone(&self.state)
    }

    pub fn attach_webview(webview_ptr: *mut c_void) {
        if !webview_ptr.is_null() {
            if let Some(vt) = vtable() {
                unsafe { (vt.attach_webview)(webview_ptr) };
            }
        }
    }

    pub fn set_viewport(mode: WindowMode, mini_rect: Option<ViewportRect>) {
        let mode_code = match mode {
            WindowMode::Browse => 0,
            WindowMode::Play => 1,
            WindowMode::MiniPlayer => 2,
        };
        let r = mini_rect.unwrap_or(ViewportRect {
            x: 0.0,
            y: 0.0,
            width: 0.0,
            height: 0.0,
        });
        if let Some(vt) = vtable() {
            unsafe { (vt.set_viewport)(mode_code, r.x, r.y, r.width, r.height) };
        }
    }

    pub fn start_pip() {
        if let Some(vt) = vtable() {
            unsafe { (vt.start_pip)() };
        }
    }

    pub fn show_airplay() {
        if let Some(vt) = vtable() {
            unsafe { (vt.show_airplay)() };
        }
    }

    pub fn set_orientation(mode: &str) {
        if let (Some(vt), Ok(c)) = (vtable(), CString::new(mode)) {
            unsafe { (vt.set_orientation)(c.as_ptr()) };
        }
    }

    pub fn set_brightness(value: f64) {
        if let Some(vt) = vtable() {
            unsafe { (vt.set_brightness)(value.clamp(0.0, 1.0)) };
        }
    }

    pub fn get_brightness() -> f64 {
        vtable()
            .map(|vt| unsafe { (vt.get_brightness)() })
            .unwrap_or(0.5)
    }

    pub fn set_video_gravity(mode: &str) {
        if let (Some(vt), Ok(c)) = (vtable(), CString::new(mode)) {
            unsafe { (vt.set_video_gravity)(c.as_ptr()) };
        }
    }

    pub fn haptic(style: &str) {
        if let (Some(vt), Ok(c)) = (vtable(), CString::new(style)) {
            unsafe { (vt.haptic)(c.as_ptr()) };
        }
    }

    pub fn set_now_playing_meta(title: &str, subtitle: Option<&str>, artwork_url: Option<&str>) {
        let Some(vt) = vtable() else {
            return;
        };
        let c_title = CString::new(title).unwrap_or_else(|_| CString::new("").unwrap());
        let c_sub =
            CString::new(subtitle.unwrap_or("")).unwrap_or_else(|_| CString::new("").unwrap());
        let c_art =
            CString::new(artwork_url.unwrap_or("")).unwrap_or_else(|_| CString::new("").unwrap());
        unsafe { (vt.set_now_playing)(c_title.as_ptr(), c_sub.as_ptr(), c_art.as_ptr()) };
    }

    pub fn set_upscale(preset: zoet_player_core::UpscalePreset, split_compare: bool) {
        let preset_str = match preset {
            zoet_player_core::UpscalePreset::Off => "off",
            zoet_player_core::UpscalePreset::AnimeClean => "animeClean",
            zoet_player_core::UpscalePreset::AnimeDenoise => "animeDenoise",
            zoet_player_core::UpscalePreset::CinemaSharp => "cinemaSharp",
        };
        if let (Some(vt), Ok(c)) = (vtable(), CString::new(preset_str)) {
            unsafe { (vt.set_upscale)(c.as_ptr(), split_compare) };
        }
    }
}

#[cfg(target_os = "ios")]
impl PlayerController for IosPlayerEngine {
    fn set_hud_sink(&self, sink: HudEventSink) {
        self.state.set_hud_sink(sink);
    }

    fn set_plugin_progress_sink(&self, sink: PluginProgressSink) {
        self.state.set_plugin_progress_sink(sink);
    }

    fn snapshot(&self) -> PlaybackSnapshot {
        self.state.snapshot()
    }

    fn load_file(&self, path_or_url: &str, options: Option<LoadOptions>) -> Result<()> {
        if path_or_url.trim().is_empty() {
            return Err(PlayerError::InvalidArgument("empty media URL".into()));
        }
        let opts = options.unwrap_or_default();
        let title = opts.title.unwrap_or_else(|| {
            path_or_url
                .rsplit('/')
                .next()
                .unwrap_or("Media")
                .to_string()
        });
        self.state.mark_loading(path_or_url, title.clone());
        let payload = IosLoadPayload {
            url: path_or_url.to_string(),
            headers: opts.headers,
            title,
            subtitle: None,
            artwork_url: None,
            start_position: opts.start_position,
            speed: opts.speed,
            audio_only: opts.audio_only,
            audio_track_id: opts.audio_track_id,
            subtitle_track_id: opts.subtitle_track_id,
        };
        let json = serde_json::to_string(&payload)
            .map_err(|e| PlayerError::InvalidArgument(e.to_string()))?;
        let c_json = CString::new(json)
            .map_err(|_| PlayerError::InvalidArgument("NUL byte in media load payload".into()))?;
        if let Some(vt) = vtable() {
            unsafe { (vt.load)(c_json.as_ptr()) };
        }
        Ok(())
    }

    fn stop(&self) -> Result<()> {
        if let Some(vt) = vtable() {
            unsafe { (vt.stop)() };
        }
        self.state.mark_stopped();
        Ok(())
    }

    fn set_paused(&self, paused: bool) -> Result<()> {
        if let Some(vt) = vtable() {
            unsafe { (vt.set_paused)(paused) };
        }
        Ok(())
    }

    fn toggle_pause(&self) -> Result<()> {
        if let Some(vt) = vtable() {
            unsafe { (vt.toggle_pause)() };
        }
        Ok(())
    }

    fn seek_absolute(&self, seconds: f64) -> Result<()> {
        if let Some(vt) = vtable() {
            unsafe { (vt.seek_absolute)(seconds.max(0.0)) };
        }
        Ok(())
    }

    fn seek_relative(&self, delta_seconds: f64) -> Result<()> {
        if let Some(vt) = vtable() {
            unsafe { (vt.seek_relative)(delta_seconds) };
        }
        Ok(())
    }

    fn frame_step(&self) -> Result<()> {
        self.seek_relative(1.0 / 24.0)
    }

    fn frame_back_step(&self) -> Result<()> {
        self.seek_relative(-1.0 / 24.0)
    }

    fn set_volume(&self, volume: f64) -> Result<()> {
        let clamped = volume.clamp(0.0, 100.0);
        if let Some(vt) = vtable() {
            unsafe { (vt.set_volume)(clamped) };
        }
        Ok(())
    }

    fn add_volume(&self, delta: f64) -> Result<()> {
        let next = (self.snapshot().volume + delta).clamp(0.0, 100.0);
        self.set_volume(next)
    }

    fn set_muted(&self, muted: bool) -> Result<()> {
        if let Some(vt) = vtable() {
            unsafe { (vt.set_muted)(muted) };
        }
        Ok(())
    }

    fn toggle_mute(&self) -> Result<()> {
        let next = !self.snapshot().muted;
        self.set_muted(next)
    }

    fn set_speed(&self, speed: f64) -> Result<()> {
        let clamped = speed.clamp(0.25, 4.0);
        if let Some(vt) = vtable() {
            unsafe { (vt.set_speed)(clamped) };
        }
        Ok(())
    }

    fn set_sub_visibility(&self, visible: bool) -> Result<()> {
        if let Ok(mut g) = self.state.snapshot.write() {
            g.sub_visible = visible;
        }
        if let Some(vt) = vtable() {
            unsafe { (vt.set_sub_visibility)(visible) };
        }
        self.state.emit_hud(HudEvent::StateChanged {
            snapshot: self.state.snapshot(),
        });
        Ok(())
    }

    fn toggle_sub_visibility(&self) -> Result<()> {
        let next = !self.snapshot().sub_visible;
        self.set_sub_visibility(next)
    }

    fn set_sub_track(&self, id: Option<i64>) -> Result<()> {
        if let Some(vt) = vtable() {
            unsafe { (vt.set_sub_track)(id.unwrap_or(0)) };
        }
        Ok(())
    }

    fn cycle_sub_track(&self, _forward: bool) -> Result<()> {
        Ok(())
    }

    fn set_sub_delay(&self, delay_seconds: f64) -> Result<()> {
        if let Ok(mut g) = self.state.snapshot.write() {
            g.sub_delay = delay_seconds;
        }
        if let Some(vt) = vtable() {
            unsafe { (vt.set_sub_delay)(delay_seconds) };
        }
        self.state.emit_hud(HudEvent::StateChanged {
            snapshot: self.state.snapshot(),
        });
        Ok(())
    }

    fn add_sub_delay(&self, delta_seconds: f64) -> Result<()> {
        let next = self.snapshot().sub_delay + delta_seconds;
        self.set_sub_delay(next)
    }

    fn add_external_sub(
        &self,
        url_or_path: &str,
        title: Option<&str>,
        lang: Option<&str>,
        select: bool,
    ) -> Result<()> {
        let Some(vt) = vtable() else {
            return Ok(());
        };
        let Ok(c_url) = CString::new(url_or_path) else {
            return Ok(());
        };
        let c_title = CString::new(title.unwrap_or("")).unwrap_or_else(|_| CString::new("").unwrap());
        let c_lang = CString::new(lang.unwrap_or("")).unwrap_or_else(|_| CString::new("").unwrap());
        unsafe { (vt.add_external_sub)(c_url.as_ptr(), c_title.as_ptr(), c_lang.as_ptr(), select) };
        Ok(())
    }

    fn set_audio_track(&self, id: Option<i64>) -> Result<()> {
        if let Some(vt) = vtable() {
            unsafe { (vt.set_audio_track)(id.unwrap_or(0)) };
        }
        Ok(())
    }

    fn cycle_audio_track(&self, _forward: bool) -> Result<()> {
        Ok(())
    }

    fn set_audio_delay(&self, delay_seconds: f64) -> Result<()> {
        if let Ok(mut g) = self.state.snapshot.write() {
            g.audio_delay = delay_seconds;
        }
        if let Some(vt) = vtable() {
            unsafe { (vt.set_audio_delay)(delay_seconds) };
        }
        Ok(())
    }

    fn add_audio_delay(&self, delta_seconds: f64) -> Result<()> {
        let next = self.snapshot().audio_delay + delta_seconds;
        self.set_audio_delay(next)
    }

    fn set_aspect_override(&self, aspect: Option<&str>) -> Result<()> {
        let gravity = match aspect {
            Some("fill") => "fill",
            _ => "fit",
        };
        Self::set_video_gravity(gravity);
        Ok(())
    }

    fn screenshot_to_file(&self, _path: &str) -> Result<()> {
        Err(PlayerError::InvalidArgument(
            "screenshots are not supported on iOS".into(),
        ))
    }

    fn get_property_string(&self, _name: &str) -> Option<String> {
        None
    }

    fn set_glsl_shaders(&self, shader_paths: &[String]) -> Result<()> {
        let joined = shader_paths.join(":");
        if let (Some(vt), Ok(c)) = (vtable(), CString::new(joined)) {
            unsafe { (vt.set_glsl_shaders)(c.as_ptr()) };
        }
        Ok(())
    }

    fn set_deband(&self, enabled: bool) -> Result<()> {
        if let Some(vt) = vtable() {
            unsafe { (vt.set_deband)(enabled) };
        }
        Ok(())
    }

    fn set_upscale_mode(
        &self,
        preset: zoet_player_core::UpscalePreset,
        split_compare: bool,
    ) -> Result<()> {
        Self::set_upscale(preset, split_compare);
        Ok(())
    }

    fn set_tls_verify(&self, verify: bool) -> Result<()> {
        if let Some(vt) = vtable() {
            unsafe { (vt.set_tls_verify)(verify) };
        }
        Ok(())
    }

    fn shutdown(&self) {
        let _ = self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn ios_engine_state_throttles_progress_and_flushes_on_pause_seek_and_eof() {
        let state = IosEngineState::new();
        let hud_count = Arc::new(AtomicUsize::new(0));
        let plugin_count = Arc::new(AtomicUsize::new(0));

        let hc = Arc::clone(&hud_count);
        state.set_hud_sink(Arc::new(move |ev| {
            if matches!(ev, HudEvent::Progress { .. }) {
                hc.fetch_add(1, Ordering::Relaxed);
            }
        }));
        let pc = Arc::clone(&plugin_count);
        state.set_plugin_progress_sink(Arc::new(move |_| {
            pc.fetch_add(1, Ordering::Relaxed);
        }));

        state.mark_loading("https://example.com/movie.m3u8", "Movie".into());
        let t0 = Instant::now();
        state.handle_native_event(
            IosNativeEvent::Progress {
                position: 1.0,
                duration: 120.0,
                cache_time: 15.0,
                paused: false,
                buffering: false,
            },
            t0,
        );
        // Second tick 20ms later should be throttled for both HUD and plugin.
        state.handle_native_event(
            IosNativeEvent::Progress {
                position: 1.02,
                duration: 120.0,
                cache_time: 15.0,
                paused: false,
                buffering: false,
            },
            t0 + Duration::from_millis(20),
        );
        assert_eq!(hud_count.load(Ordering::Relaxed), 1);
        assert_eq!(plugin_count.load(Ordering::Relaxed), 1);

        // Pausing immediately flushes plugin progress regardless of the 10s interval.
        state.handle_native_event(
            IosNativeEvent::State {
                paused: true,
                buffering: false,
                eof_reached: false,
                speed: 1.0,
                volume: 100.0,
                muted: false,
                duration: Some(120.0),
                position: Some(5.0),
            },
            t0 + Duration::from_secs(1),
        );
        assert_eq!(plugin_count.load(Ordering::Relaxed), 2);
        assert!(state.snapshot().paused);

        // Seek completed also flushes plugin progress immediately.
        state.handle_native_event(
            IosNativeEvent::SeekCompleted { position: 42.0 },
            t0 + Duration::from_secs(2),
        );
        assert_eq!(plugin_count.load(Ordering::Relaxed), 3);
        assert_eq!(state.snapshot().position, 42.0);
    }

    #[test]
    fn ios_engine_state_routes_upscale_bypass_events() {
        let state = IosEngineState::new();
        let captured: Arc<Mutex<Vec<Option<String>>>> = Arc::new(Mutex::new(Vec::new()));
        let captured_clone = Arc::clone(&captured);
        state.set_upscale_bypass_sink(Arc::new(move |reason| {
            captured_clone.lock().unwrap().push(reason);
        }));

        let t0 = Instant::now();
        state.handle_native_event(
            IosNativeEvent::UpscaleBypass {
                reason: Some("Paused for thermal protection".into()),
            },
            t0,
        );
        state.handle_native_event(IosNativeEvent::UpscaleBypass { reason: None }, t0);

        let events = captured.lock().unwrap();
        assert_eq!(
            *events,
            vec![Some("Paused for thermal protection".to_string()), None]
        );
    }

    #[test]
    fn ios_engine_state_routes_remote_commands_and_eof() {
        let state = IosEngineState::new();
        let commands = Arc::new(Mutex::new(Vec::<String>::new()));
        let cmd_ref = Arc::clone(&commands);
        state.set_remote_command_sink(Arc::new(move |cmd| {
            cmd_ref.lock().unwrap().push(cmd);
        }));

        state.handle_native_event(
            IosNativeEvent::RemoteCommand {
                command: "next".into(),
            },
            Instant::now(),
        );
        assert_eq!(*commands.lock().unwrap(), vec!["next".to_string()]);

        state.handle_native_event(
            IosNativeEvent::EndFile {
                reason: EndFileReason::Eof,
                error: None,
            },
            Instant::now(),
        );
        assert!(state.snapshot().eof_reached);
        assert_eq!(state.snapshot().state, PlaybackState::Ended);
        assert!(!state.snapshot().buffering);
    }

    #[test]
    fn ios_engine_state_propagates_buffering_across_progress_and_state() {
        let state = IosEngineState::new();
        let last_progress_buffering = Arc::new(Mutex::new(None::<bool>));
        let lpb = Arc::clone(&last_progress_buffering);
        state.set_hud_sink(Arc::new(move |ev| {
            if let HudEvent::Progress { buffering, .. } = ev {
                *lpb.lock().unwrap() = Some(buffering);
            }
        }));

        state.mark_loading("https://example.com/stream.m3u8", "Stream".into());
        let t0 = Instant::now();
        state.handle_native_event(
            IosNativeEvent::Progress {
                position: 10.0,
                duration: 120.0,
                cache_time: 2.0,
                paused: false,
                buffering: true,
            },
            t0,
        );
        assert!(state.snapshot().buffering);
        assert_eq!(*last_progress_buffering.lock().unwrap(), Some(true));

        state.handle_native_event(
            IosNativeEvent::State {
                paused: false,
                buffering: false,
                eof_reached: false,
                speed: 1.0,
                volume: 100.0,
                muted: false,
                duration: Some(120.0),
                position: Some(10.5),
            },
            t0 + Duration::from_millis(50),
        );
        assert!(!state.snapshot().buffering);
        assert!(!state.snapshot().paused);
    }

    #[test]
    fn ios_native_event_deserializes_swift_camel_case_wire_payloads() {
        let progress: IosNativeEvent = serde_json::from_str(
            r#"{"kind":"progress","position":12.5,"duration":1425.0,"cacheTime":45.0,"paused":false,"buffering":true}"#,
        )
        .expect("Swift progress payload should deserialize");
        assert!(matches!(
            progress,
            IosNativeEvent::Progress {
                position,
                duration,
                cache_time,
                paused: false,
                buffering: true,
            } if (position - 12.5).abs() < 1e-6
                && (duration - 1425.0).abs() < 1e-6
                && (cache_time - 45.0).abs() < 1e-6
        ));

        let state: IosNativeEvent = serde_json::from_str(
            r#"{"kind":"state","paused":true,"buffering":false,"eofReached":false,"speed":1.25,"volume":80.0,"muted":false,"position":12.5,"duration":1425.0}"#,
        )
        .expect("Swift state payload should deserialize");
        assert!(matches!(
            state,
            IosNativeEvent::State {
                paused: true,
                buffering: false,
                eof_reached: false,
                ..
            }
        ));

        let tracks: IosNativeEvent = serde_json::from_str(
            r#"{"kind":"tracks","tracks":[{"id":1,"trackType":"audio","title":"Japanese","lang":"ja","codec":null,"selected":true,"default":true,"external":false}],"activeAudioId":1,"activeSubId":null}"#,
        )
        .expect("Swift tracks payload should deserialize");
        assert!(matches!(
            tracks,
            IosNativeEvent::Tracks {
                active_audio_id: Some(1),
                active_sub_id: None,
                ..
            }
        ));

        let err_ev: IosNativeEvent = serde_json::from_str(
            r#"{"kind":"endFile","reason":"error","error":"HTTP 404"}"#,
        )
        .expect("Swift endFile payload should deserialize");
        assert!(matches!(
            err_ev,
            IosNativeEvent::EndFile {
                reason: EndFileReason::Error,
                error: Some(ref msg),
            } if msg == "HTTP 404"
        ));
    }
}
