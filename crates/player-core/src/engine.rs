use std::ffi::{c_char, c_double, c_int, c_void, CStr, CString};
use std::ptr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use tracing::{debug, warn};

use crate::error::{PlayerError, Result};
use crate::ffi;
use crate::surface::baseline_mpv_options;
use crate::throttle::ProgressThrottle;
use crate::types::{
    EndFileReason, HudEvent, LoadOptions, MediaTrack, PlaybackSnapshot, PlaybackState,
    PlayerConfig, PluginProgressSnapshot, TrackType, VideoDimensions,
};

// Reply userdata identifiers for observed libmpv properties.
const PROP_TIME_POS: u64 = 1;
const PROP_DURATION: u64 = 2;
const PROP_CACHE_TIME: u64 = 3;
const PROP_PAUSE: u64 = 4;
const PROP_EOF_REACHED: u64 = 5;
const PROP_VOLUME: u64 = 6;
const PROP_MUTE: u64 = 7;
const PROP_SPEED: u64 = 8;
const PROP_SUB_VISIBILITY: u64 = 9;
const PROP_SUB_DELAY: u64 = 10;
const PROP_AUDIO_DELAY: u64 = 11;
const PROP_DWIDTH: u64 = 12;
const PROP_DHEIGHT: u64 = 13;
const PROP_MEDIA_TITLE: u64 = 14;
const PROP_FILENAME: u64 = 15;
const PROP_TRACK_LIST: u64 = 16;
const PROP_AID: u64 = 17;
const PROP_SID: u64 = 18;
const PROP_WINDOW_ID: u64 = 19;

pub type HudEventSink = Arc<dyn Fn(HudEvent) + Send + Sync + 'static>;
pub type PluginProgressSink = Arc<dyn Fn(PluginProgressSnapshot) + Send + Sync + 'static>;

/// Thread-safe wrapper around raw `mpv_handle`.
///
/// Safety invariant: `libmpv`'s client API is thread-safe for concurrent calls across
/// threads except `mpv_wait_event` (owned exclusively by the dedicated event thread)
/// and `mpv_terminate_destroy` (called only once in `Drop` after joining the event thread).
struct MpvHandle {
    raw: *mut ffi::mpv_handle,
}

unsafe impl Send for MpvHandle {}
unsafe impl Sync for MpvHandle {}

impl MpvHandle {
    fn as_ptr(&self) -> *mut ffi::mpv_handle {
        self.raw
    }
}

/// Core playback engine wrapping a single persistent `libmpv` instance attached via `wid`.
///
/// Concurrency invariants (DESIGN.md 2.2):
/// - Never blocks the OS UI main thread; all interactive commands use async libmpv APIs.
/// - Dedicated event thread blocks on `mpv_wait_event` and wakes via `mpv_wakeup` (zero polling).
/// - High-frequency telemetry (`time-pos`, `demuxer-cache-time`) is throttled to ~12 Hz for HUD
///   and 0.1 Hz for future plugins (bypassing throttle on pause, seek, and EOF).
pub struct PlayerEngine {
    handle: Arc<MpvHandle>,
    snapshot: Arc<RwLock<PlaybackSnapshot>>,
    hud_sink: Arc<RwLock<Option<HudEventSink>>>,
    plugin_sink: Arc<RwLock<Option<PluginProgressSink>>>,
    shutdown: Arc<AtomicBool>,
    event_thread: Mutex<Option<JoinHandle<()>>>,
}

impl PlayerEngine {
    /// Creates and initializes a `libmpv` instance bound to `config.wid`.
    pub fn new(config: PlayerConfig) -> Result<Self> {
        if config.wid == 0 {
            return Err(PlayerError::InvalidWindowHandle);
        }

        // SAFETY: `mpv_create` allocates an isolated pre-initialized mpv context.
        let raw = unsafe { ffi::mpv_create() };
        if raw.is_null() {
            return Err(PlayerError::CreateFailed);
        }

        let handle = Arc::new(MpvHandle { raw });

        // Apply baseline options before `mpv_initialize`.
        if let Err(err) = configure_mpv(&handle, &config) {
            unsafe { ffi::mpv_terminate_destroy(handle.as_ptr()) };
            return Err(err);
        }

        // SAFETY: `raw` is exclusively owned here prior to spawning the event thread.
        let init_rc = unsafe { ffi::mpv_initialize(handle.as_ptr()) };
        if let Err(err) = check_mpv(init_rc) {
            unsafe { ffi::mpv_terminate_destroy(handle.as_ptr()) };
            return Err(err);
        }

        // Request warning-level libmpv logs for diagnostics without leaking media content.
        let warn_level = CString::new("warn").expect("static string has no NUL");
        unsafe {
            ffi::mpv_request_log_messages(handle.as_ptr(), warn_level.as_ptr());
        }

        if let Err(err) = register_observers(&handle) {
            unsafe { ffi::mpv_terminate_destroy(handle.as_ptr()) };
            return Err(err);
        }

        let snapshot = Arc::new(RwLock::new(PlaybackSnapshot::default()));
        let hud_sink: Arc<RwLock<Option<HudEventSink>>> = Arc::new(RwLock::new(None));
        let plugin_sink: Arc<RwLock<Option<PluginProgressSink>>> = Arc::new(RwLock::new(None));
        let shutdown = Arc::new(AtomicBool::new(false));

        let thread_handle = {
            let handle = Arc::clone(&handle);
            let snapshot = Arc::clone(&snapshot);
            let hud_sink = Arc::clone(&hud_sink);
            let plugin_sink = Arc::clone(&plugin_sink);
            let shutdown = Arc::clone(&shutdown);
            let hud_interval = Duration::from_millis(config.hud_throttle_ms.max(16));
            let plugin_interval = Duration::from_millis(config.plugin_throttle_ms.max(1000));

            thread::Builder::new()
                .name("zoet-mpv-event-loop".to_string())
                .spawn(move || {
                    run_event_loop(
                        handle,
                        snapshot,
                        hud_sink,
                        plugin_sink,
                        shutdown,
                        hud_interval,
                        plugin_interval,
                    );
                })
                .map_err(|e| PlayerError::InvalidArgument(format!("failed to spawn mpv loop: {e}")))?
        };

        Ok(Self {
            handle,
            snapshot,
            hud_sink,
            plugin_sink,
            shutdown,
            event_thread: Mutex::new(Some(thread_handle)),
        })
    }

    /// Registers or replaces the HUD telemetry sink (wired to Tauri `Channel` in the host).
    pub fn set_hud_sink(&self, sink: HudEventSink) {
        if let Ok(mut guard) = self.hud_sink.write() {
            *guard = Some(sink);
        }
    }

    /// Registers the Phase 2 plugin progress callback sink (0.1 Hz steady state,
    /// bypassed on pause, seek, and EOF).
    pub fn set_plugin_progress_sink(&self, sink: PluginProgressSink) {
        if let Ok(mut guard) = self.plugin_sink.write() {
            *guard = Some(sink);
        }
    }

    /// Returns a cloned snapshot of current player state without touching libmpv.
    pub fn snapshot(&self) -> PlaybackSnapshot {
        self.snapshot
            .read()
            .map(|g| g.clone())
            .unwrap_or_default()
    }

    /// Loads a local file path or media URL into the single persistent libmpv instance.
    pub fn load_file(&self, path_or_url: &str, options: Option<LoadOptions>) -> Result<()> {
        self.ensure_alive()?;
        if path_or_url.trim().is_empty() {
            return Err(PlayerError::InvalidArgument("empty media path".to_string()));
        }

        let opts = options.unwrap_or_default();

        // Reset/apply optional per-session HTTP headers (Phase 2 plugin contract).
        if !opts.headers.is_empty() {
            let header_csv = opts
                .headers
                .iter()
                .map(|(k, v)| format!("{k}: {v}"))
                .collect::<Vec<_>>()
                .join(",");
            self.set_property_string_async("http-header-fields", &header_csv)?;
        }

        // Apply optional start position (for resume playback).
        let start_val = match opts.start_position {
            Some(pos) if pos > 0.0 => format!("{pos:.3}"),
            _ => "none".to_string(),
        };
        self.set_property_string_async("start", &start_val)?;

        // Update optimistic snapshot state before async load finishes.
        if let Ok(mut snap) = self.snapshot.write() {
            snap.state = PlaybackState::Loading;
            snap.path = Some(path_or_url.to_string());
            snap.title = opts
                .title
                .unwrap_or_else(|| derive_display_title(path_or_url));
            snap.eof_reached = false;
            snap.dimensions = None;
        }
        // Unpause so loading a new file after EOF/pause starts playback immediately.
        let _ = self.set_flag_async("pause", false);

        self.command_async(&["loadfile", path_or_url, "replace"])
    }

    /// Stops current playback and returns libmpv to idle without destroying the instance.
    pub fn stop(&self) -> Result<()> {
        self.ensure_alive()?;
        self.command_async(&["stop"])
    }

    pub fn set_paused(&self, paused: bool) -> Result<()> {
        self.ensure_alive()?;
        self.set_flag_async("pause", paused)
    }

    pub fn toggle_pause(&self) -> Result<()> {
        self.ensure_alive()?;
        let snap = self.snapshot();
        // If playback hit EOF with keep-open=yes, pressing play restarts from 0.
        if snap.eof_reached && snap.paused {
            let _ = self.seek_absolute(0.0);
        }
        self.command_async(&["cycle", "pause"])
    }

    pub fn seek_absolute(&self, seconds: f64) -> Result<()> {
        self.ensure_alive()?;
        let clamped = seconds.max(0.0);
        let pos = format!("{clamped:.3}");
        self.command_async(&["seek", &pos, "absolute"])
    }

    pub fn seek_relative(&self, delta_seconds: f64) -> Result<()> {
        self.ensure_alive()?;
        let delta = format!("{delta_seconds:.3}");
        self.command_async(&["seek", &delta, "relative"])
    }

    pub fn frame_step(&self) -> Result<()> {
        self.ensure_alive()?;
        self.command_async(&["frame-step"])
    }

    pub fn frame_back_step(&self) -> Result<()> {
        self.ensure_alive()?;
        self.command_async(&["frame-back-step"])
    }

    pub fn set_volume(&self, volume: f64) -> Result<()> {
        self.ensure_alive()?;
        let clamped = volume.clamp(0.0, 200.0);
        self.set_double_async("volume", clamped)
    }

    pub fn add_volume(&self, delta: f64) -> Result<()> {
        let next = (self.snapshot().volume + delta).clamp(0.0, 200.0);
        self.set_volume(next)
    }

    pub fn set_muted(&self, muted: bool) -> Result<()> {
        self.ensure_alive()?;
        self.set_flag_async("mute", muted)
    }

    pub fn toggle_mute(&self) -> Result<()> {
        self.ensure_alive()?;
        self.command_async(&["cycle", "mute"])
    }

    pub fn set_speed(&self, speed: f64) -> Result<()> {
        self.ensure_alive()?;
        let clamped = speed.clamp(0.25, 4.0);
        self.set_double_async("speed", clamped)
    }

    pub fn set_sub_visibility(&self, visible: bool) -> Result<()> {
        self.ensure_alive()?;
        self.set_flag_async("sub-visibility", visible)
    }

    pub fn toggle_sub_visibility(&self) -> Result<()> {
        self.ensure_alive()?;
        self.command_async(&["cycle", "sub-visibility"])
    }

    pub fn set_sub_track(&self, id: Option<i64>) -> Result<()> {
        self.ensure_alive()?;
        match id {
            Some(track_id) if track_id > 0 => {
                self.set_property_string_async("sid", &track_id.to_string())
            }
            _ => self.set_property_string_async("sid", "no"),
        }
    }

    pub fn cycle_sub_track(&self, forward: bool) -> Result<()> {
        self.ensure_alive()?;
        let dir = if forward { "up" } else { "down" };
        self.command_async(&["cycle", "sid", dir])
    }

    pub fn set_audio_track(&self, id: Option<i64>) -> Result<()> {
        self.ensure_alive()?;
        match id {
            Some(track_id) if track_id > 0 => {
                self.set_property_string_async("aid", &track_id.to_string())
            }
            _ => self.set_property_string_async("aid", "no"),
        }
    }

    pub fn cycle_audio_track(&self, forward: bool) -> Result<()> {
        self.ensure_alive()?;
        let dir = if forward { "up" } else { "down" };
        self.command_async(&["cycle", "aid", dir])
    }

    pub fn set_sub_delay(&self, delay_seconds: f64) -> Result<()> {
        self.ensure_alive()?;
        self.set_double_async("sub-delay", delay_seconds)
    }

    pub fn add_sub_delay(&self, delta_seconds: f64) -> Result<()> {
        let next = self.snapshot().sub_delay + delta_seconds;
        self.set_sub_delay(next)
    }

    /// Extension hook for Phase 2 real-time GLSL upscaling shader chains.
    pub fn set_glsl_shaders(&self, shader_paths: &[String]) -> Result<()> {
        self.ensure_alive()?;
        #[cfg(target_os = "windows")]
        let sep = ";";
        #[cfg(not(target_os = "windows"))]
        let sep = ":";
        let joined = shader_paths.join(sep);
        self.set_property_string_async("glsl-shaders", &joined)
    }

    /// Gracefully shuts down the event thread and destroys the libmpv context.
    pub fn shutdown(&self) {
        if self.shutdown.swap(true, Ordering::SeqCst) {
            return;
        }
        unsafe {
            ffi::mpv_wakeup(self.handle.as_ptr());
        }
        if let Ok(mut guard) = self.event_thread.lock() {
            if let Some(join) = guard.take() {
                let _ = join.join();
            }
        }
    }

    fn ensure_alive(&self) -> Result<()> {
        if self.shutdown.load(Ordering::Acquire) {
            Err(PlayerError::Shutdown)
        } else {
            Ok(())
        }
    }

    fn command_async(&self, args: &[&str]) -> Result<()> {
        let c_strings: Vec<CString> = args
            .iter()
            .map(|s| CString::new(*s))
            .collect::<std::result::Result<_, _>>()
            .map_err(|_| PlayerError::InvalidArgument("NUL byte in mpv command".to_string()))?;
        let mut ptrs: Vec<*const c_char> = c_strings.iter().map(|s| s.as_ptr()).collect();
        ptrs.push(ptr::null());

        // SAFETY: `ptrs` is a NUL-terminated array valid for the duration of `mpv_command_async`,
        // which copies all string arguments internally before returning.
        let rc = unsafe { ffi::mpv_command_async(self.handle.as_ptr(), 0, ptrs.as_ptr()) };
        check_mpv(rc)
    }

    fn set_flag_async(&self, name: &str, value: bool) -> Result<()> {
        let c_name = CString::new(name)
            .map_err(|_| PlayerError::InvalidArgument("invalid property name".to_string()))?;
        let mut flag: c_int = if value { 1 } else { 0 };
        let rc = unsafe {
            ffi::mpv_set_property_async(
                self.handle.as_ptr(),
                0,
                c_name.as_ptr(),
                ffi::MPV_FORMAT_FLAG,
                (&mut flag as *mut c_int).cast::<c_void>(),
            )
        };
        check_mpv(rc)
    }

    fn set_double_async(&self, name: &str, value: f64) -> Result<()> {
        let c_name = CString::new(name)
            .map_err(|_| PlayerError::InvalidArgument("invalid property name".to_string()))?;
        let mut val: c_double = value;
        let rc = unsafe {
            ffi::mpv_set_property_async(
                self.handle.as_ptr(),
                0,
                c_name.as_ptr(),
                ffi::MPV_FORMAT_DOUBLE,
                (&mut val as *mut c_double).cast::<c_void>(),
            )
        };
        check_mpv(rc)
    }

    fn set_property_string_async(&self, name: &str, value: &str) -> Result<()> {
        let c_name = CString::new(name)
            .map_err(|_| PlayerError::InvalidArgument("invalid property name".to_string()))?;
        let c_val = CString::new(value)
            .map_err(|_| PlayerError::InvalidArgument("invalid property value".to_string()))?;
        let mut ptr_val: *const c_char = c_val.as_ptr();
        let rc = unsafe {
            ffi::mpv_set_property_async(
                self.handle.as_ptr(),
                0,
                c_name.as_ptr(),
                ffi::MPV_FORMAT_STRING,
                (&mut ptr_val as *mut *const c_char).cast::<c_void>(),
            )
        };
        check_mpv(rc)
    }
}

impl Drop for PlayerEngine {
    fn drop(&mut self) {
        self.shutdown();
        // SAFETY: Event thread is already joined and `PlayerEngine` owns the sole `mpv_handle`.
        unsafe {
            ffi::mpv_terminate_destroy(self.handle.as_ptr());
        }
    }
}

fn configure_mpv(handle: &MpvHandle, config: &PlayerConfig) -> Result<()> {
    for (name, value) in baseline_mpv_options(&config.hwdec, config.render_backend) {
        let c_name = CString::new(name).expect("option name has no NUL");
        let c_val = CString::new(value)
            .map_err(|_| PlayerError::InvalidArgument(format!("invalid value for option {name}")))?;
        let rc = unsafe { ffi::mpv_set_option_string(handle.as_ptr(), c_name.as_ptr(), c_val.as_ptr()) };
        if rc < 0 {
            // Log non-fatal optional option mismatches (e.g. font/backend differences across builds)
            // while still failing fast on critical options like `vo`.
            if name == "vo" {
                return check_mpv(rc);
            }
            warn!("mpv option '{name}' returned code {rc}");
        }
    }

    let wid_name = CString::new("wid").expect("static string");
    let mut wid_val = config.wid;
    let rc = unsafe {
        ffi::mpv_set_option(
            handle.as_ptr(),
            wid_name.as_ptr(),
            ffi::MPV_FORMAT_INT64,
            (&mut wid_val as *mut i64).cast::<c_void>(),
        )
    };
    check_mpv(rc)
}

fn register_observers(handle: &MpvHandle) -> Result<()> {
    let props: &[(u64, &str, ffi::mpv_format)] = &[
        (PROP_TIME_POS, "time-pos", ffi::MPV_FORMAT_DOUBLE),
        (PROP_DURATION, "duration", ffi::MPV_FORMAT_DOUBLE),
        (PROP_CACHE_TIME, "demuxer-cache-time", ffi::MPV_FORMAT_DOUBLE),
        (PROP_PAUSE, "pause", ffi::MPV_FORMAT_FLAG),
        (PROP_EOF_REACHED, "eof-reached", ffi::MPV_FORMAT_FLAG),
        (PROP_VOLUME, "volume", ffi::MPV_FORMAT_DOUBLE),
        (PROP_MUTE, "mute", ffi::MPV_FORMAT_FLAG),
        (PROP_SPEED, "speed", ffi::MPV_FORMAT_DOUBLE),
        (PROP_SUB_VISIBILITY, "sub-visibility", ffi::MPV_FORMAT_FLAG),
        (PROP_SUB_DELAY, "sub-delay", ffi::MPV_FORMAT_DOUBLE),
        (PROP_AUDIO_DELAY, "audio-delay", ffi::MPV_FORMAT_DOUBLE),
        (PROP_DWIDTH, "dwidth", ffi::MPV_FORMAT_INT64),
        (PROP_DHEIGHT, "dheight", ffi::MPV_FORMAT_INT64),
        (PROP_MEDIA_TITLE, "media-title", ffi::MPV_FORMAT_STRING),
        (PROP_FILENAME, "filename", ffi::MPV_FORMAT_STRING),
        (PROP_TRACK_LIST, "track-list", ffi::MPV_FORMAT_NODE),
        (PROP_AID, "aid", ffi::MPV_FORMAT_STRING),
        (PROP_SID, "sid", ffi::MPV_FORMAT_STRING),
        (PROP_WINDOW_ID, "window-id", ffi::MPV_FORMAT_INT64),
    ];

    for &(id, name, fmt) in props {
        let c_name = CString::new(name).expect("property name has no NUL");
        let rc = unsafe { ffi::mpv_observe_property(handle.as_ptr(), id, c_name.as_ptr(), fmt) };
        check_mpv(rc)?;
    }
    Ok(())
}

#[derive(Debug, Clone, Copy)]
struct ProgressSample {
    position: f64,
    duration: f64,
    cache_time: f64,
    paused: bool,
}

fn run_event_loop(
    handle: Arc<MpvHandle>,
    snapshot: Arc<RwLock<PlaybackSnapshot>>,
    hud_sink: Arc<RwLock<Option<HudEventSink>>>,
    plugin_sink: Arc<RwLock<Option<PluginProgressSink>>>,
    shutdown: Arc<AtomicBool>,
    hud_interval: Duration,
    plugin_interval: Duration,
) {
    let mut hud_throttle: ProgressThrottle<ProgressSample> = ProgressThrottle::new(hud_interval);
    let mut plugin_throttle: ProgressThrottle<PluginProgressSnapshot> =
        ProgressThrottle::new(plugin_interval);

    let mut pending_dwidth: Option<u32> = None;
    let mut pending_dheight: Option<u32> = None;
    let mut last_emitted_dims: Option<VideoDimensions> = None;

    while !shutdown.load(Ordering::Acquire) {
        let now = Instant::now();
        let timeout = next_wait_timeout(
            hud_throttle.next_deadline(now),
            plugin_throttle.next_deadline(now),
        );

        // SAFETY: Dedicated single consumer thread for `mpv_wait_event`.
        let ev_ptr = unsafe { ffi::mpv_wait_event(handle.as_ptr(), timeout) };
        if ev_ptr.is_null() {
            continue;
        }
        let ev = unsafe { &*ev_ptr };
        let event_now = Instant::now();

        match ev.event_id {
            ffi::MPV_EVENT_SHUTDOWN => break,
            ffi::MPV_EVENT_NONE => {
                // Deadline wakeup or explicit mpv_wakeup; flush any due coalesced telemetry.
            }
            ffi::MPV_EVENT_START_FILE => {
                pending_dwidth = None;
                pending_dheight = None;
                last_emitted_dims = None;
                hud_throttle.clear();
                plugin_throttle.clear();
                let snap = update_snapshot(&snapshot, |s| {
                    s.state = PlaybackState::Loading;
                    s.position = 0.0;
                    s.cache_time = 0.0;
                    s.eof_reached = false;
                });
                emit_hud(&hud_sink, HudEvent::StateChanged { snapshot: snap });
            }
            ffi::MPV_EVENT_FILE_LOADED => {
                let snap = update_snapshot(&snapshot, |s| {
                    s.state = if s.paused {
                        PlaybackState::Paused
                    } else {
                        PlaybackState::Playing
                    };
                });
                emit_hud(
                    &hud_sink,
                    HudEvent::FileLoaded {
                        path: snap.path.clone().unwrap_or_default(),
                        title: snap.title.clone(),
                    },
                );
                emit_hud(&hud_sink, HudEvent::StateChanged { snapshot: snap });
            }
            ffi::MPV_EVENT_VIDEO_RECONFIG => {
                if let (Some(w), Some(h)) = (pending_dwidth, pending_dheight) {
                    maybe_emit_dimensions(
                        w,
                        h,
                        &mut last_emitted_dims,
                        &snapshot,
                        &hud_sink,
                    );
                }
            }
            ffi::MPV_EVENT_PLAYBACK_RESTART => {
                let snap = snapshot.read().map(|g| g.clone()).unwrap_or_default();
                emit_hud(
                    &hud_sink,
                    HudEvent::SeekCompleted {
                        position: snap.position,
                    },
                );
                let sample = ProgressSample {
                    position: snap.position,
                    duration: snap.duration,
                    cache_time: snap.cache_time,
                    paused: snap.paused,
                };
                if let Some(emitted) = hud_throttle.push(sample, event_now, true) {
                    emit_progress(&hud_sink, emitted);
                }
                if let Some(plugin_ev) =
                    plugin_throttle.push(to_plugin_progress(&snap), event_now, true)
                {
                    emit_plugin_progress(&plugin_sink, plugin_ev);
                }
            }
            ffi::MPV_EVENT_END_FILE => {
                let (reason, error) = if !ev.data.is_null() {
                    let end = unsafe { &*(ev.data as *const ffi::mpv_event_end_file) };
                    let reason = match end.reason {
                        ffi::MPV_END_FILE_REASON_EOF => EndFileReason::Eof,
                        ffi::MPV_END_FILE_REASON_STOP => EndFileReason::Stop,
                        ffi::MPV_END_FILE_REASON_QUIT => EndFileReason::Quit,
                        ffi::MPV_END_FILE_REASON_ERROR => EndFileReason::Error,
                        ffi::MPV_END_FILE_REASON_REDIRECT => EndFileReason::Redirect,
                        _ => EndFileReason::Unknown,
                    };
                    let err_msg = if end.error < 0 {
                        Some(mpv_error_text(end.error))
                    } else {
                        None
                    };
                    (reason, err_msg)
                } else {
                    (EndFileReason::Unknown, None)
                };

                let snap = update_snapshot(&snapshot, |s| {
                    s.state = match reason {
                        EndFileReason::Eof => PlaybackState::Ended,
                        EndFileReason::Error => PlaybackState::Error,
                        _ => PlaybackState::Idle,
                    };
                    if reason == EndFileReason::Eof {
                        s.eof_reached = true;
                    }
                    if reason == EndFileReason::Stop {
                        s.path = None;
                        s.title.clear();
                        s.position = 0.0;
                        s.duration = 0.0;
                        s.cache_time = 0.0;
                        s.dimensions = None;
                        s.tracks.clear();
                    }
                });
                emit_hud(&hud_sink, HudEvent::EndFile { reason, error });
                emit_hud(
                    &hud_sink,
                    HudEvent::StateChanged {
                        snapshot: snap.clone(),
                    },
                );
                if reason == EndFileReason::Eof {
                    if let Some(plugin_ev) =
                        plugin_throttle.push(to_plugin_progress(&snap), event_now, true)
                    {
                        emit_plugin_progress(&plugin_sink, plugin_ev);
                    }
                }
            }
            ffi::MPV_EVENT_LOG_MESSAGE => {
                if !ev.data.is_null() {
                    let msg = unsafe { &*(ev.data as *const ffi::mpv_event_log_message) };
                    let prefix = cstr_to_string(msg.prefix);
                    let text = cstr_to_string(msg.text);
                    if msg.log_level <= 20 {
                        warn!(target: "libmpv", prefix = %prefix, "{}", text.trim_end());
                    } else {
                        debug!(target: "libmpv", prefix = %prefix, "{}", text.trim_end());
                    }
                }
            }
            ffi::MPV_EVENT_PROPERTY_CHANGE => {
                if ev.data.is_null() {
                    continue;
                }
                let prop = unsafe { &*(ev.data as *const ffi::mpv_event_property) };
                handle_property_change(
                    ev.reply_userdata,
                    prop,
                    event_now,
                    &snapshot,
                    &hud_sink,
                    &plugin_sink,
                    &mut hud_throttle,
                    &mut plugin_throttle,
                    &mut pending_dwidth,
                    &mut pending_dheight,
                    &mut last_emitted_dims,
                );
            }
            _ => {}
        }

        // Flush any coalesced progress updates whose interval has elapsed.
        if let Some(emitted) = hud_throttle.flush_if_due(event_now) {
            emit_progress(&hud_sink, emitted);
        }
        if let Some(plugin_ev) = plugin_throttle.flush_if_due(event_now) {
            emit_plugin_progress(&plugin_sink, plugin_ev);
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn handle_property_change(
    prop_id: u64,
    prop: &ffi::mpv_event_property,
    now: Instant,
    snapshot: &Arc<RwLock<PlaybackSnapshot>>,
    hud_sink: &Arc<RwLock<Option<HudEventSink>>>,
    plugin_sink: &Arc<RwLock<Option<PluginProgressSink>>>,
    hud_throttle: &mut ProgressThrottle<ProgressSample>,
    plugin_throttle: &mut ProgressThrottle<PluginProgressSnapshot>,
    pending_dwidth: &mut Option<u32>,
    pending_dheight: &mut Option<u32>,
    last_emitted_dims: &mut Option<VideoDimensions>,
) {
    match prop_id {
        PROP_TIME_POS => {
            if let Some(pos) = read_double(prop) {
                let snap = update_snapshot(snapshot, |s| s.position = pos.max(0.0));
                let sample = ProgressSample {
                    position: snap.position,
                    duration: snap.duration,
                    cache_time: snap.cache_time,
                    paused: snap.paused,
                };
                if let Some(emitted) = hud_throttle.push(sample, now, false) {
                    emit_progress(hud_sink, emitted);
                }
                if let Some(plugin_ev) =
                    plugin_throttle.push(to_plugin_progress(&snap), now, false)
                {
                    emit_plugin_progress(plugin_sink, plugin_ev);
                }
            }
        }
        PROP_CACHE_TIME => {
            if let Some(cache_time) = read_double(prop) {
                let snap = update_snapshot(snapshot, |s| s.cache_time = cache_time.max(0.0));
                let sample = ProgressSample {
                    position: snap.position,
                    duration: snap.duration,
                    cache_time: snap.cache_time,
                    paused: snap.paused,
                };
                if let Some(emitted) = hud_throttle.push(sample, now, false) {
                    emit_progress(hud_sink, emitted);
                }
            }
        }
        PROP_DURATION => {
            if let Some(duration) = read_double(prop) {
                let snap = update_snapshot(snapshot, |s| s.duration = duration.max(0.0));
                emit_hud(hud_sink, HudEvent::StateChanged { snapshot: snap });
            }
        }
        PROP_PAUSE => {
            if let Some(paused) = read_flag(prop) {
                let snap = update_snapshot(snapshot, |s| {
                    s.paused = paused;
                    if s.path.is_some() && s.state != PlaybackState::Ended {
                        s.state = if paused {
                            PlaybackState::Paused
                        } else {
                            PlaybackState::Playing
                        };
                    }
                });
                emit_hud(
                    hud_sink,
                    HudEvent::StateChanged {
                        snapshot: snap.clone(),
                    },
                );
                // Pause/resume bypasses plugin throttle immediately per DESIGN.md 2.2.
                if let Some(plugin_ev) =
                    plugin_throttle.push(to_plugin_progress(&snap), now, true)
                {
                    emit_plugin_progress(plugin_sink, plugin_ev);
                }
            }
        }
        PROP_EOF_REACHED => {
            if let Some(eof) = read_flag(prop) {
                let snap = update_snapshot(snapshot, |s| {
                    s.eof_reached = eof;
                    if eof {
                        s.state = PlaybackState::Ended;
                    }
                });
                emit_hud(
                    hud_sink,
                    HudEvent::StateChanged {
                        snapshot: snap.clone(),
                    },
                );
                if eof {
                    if let Some(plugin_ev) =
                        plugin_throttle.push(to_plugin_progress(&snap), now, true)
                    {
                        emit_plugin_progress(plugin_sink, plugin_ev);
                    }
                }
            }
        }
        PROP_VOLUME => {
            if let Some(volume) = read_double(prop) {
                let snap = update_snapshot(snapshot, |s| s.volume = volume);
                emit_hud(hud_sink, HudEvent::StateChanged { snapshot: snap });
            }
        }
        PROP_MUTE => {
            if let Some(muted) = read_flag(prop) {
                let snap = update_snapshot(snapshot, |s| s.muted = muted);
                emit_hud(hud_sink, HudEvent::StateChanged { snapshot: snap });
            }
        }
        PROP_SPEED => {
            if let Some(speed) = read_double(prop) {
                let snap = update_snapshot(snapshot, |s| s.speed = speed);
                emit_hud(hud_sink, HudEvent::StateChanged { snapshot: snap });
            }
        }
        PROP_SUB_VISIBILITY => {
            if let Some(visible) = read_flag(prop) {
                let snap = update_snapshot(snapshot, |s| s.sub_visible = visible);
                emit_hud(hud_sink, HudEvent::StateChanged { snapshot: snap });
            }
        }
        PROP_SUB_DELAY => {
            if let Some(delay) = read_double(prop) {
                let snap = update_snapshot(snapshot, |s| s.sub_delay = delay);
                emit_hud(hud_sink, HudEvent::StateChanged { snapshot: snap });
            }
        }
        PROP_AUDIO_DELAY => {
            if let Some(delay) = read_double(prop) {
                let snap = update_snapshot(snapshot, |s| s.audio_delay = delay);
                emit_hud(hud_sink, HudEvent::StateChanged { snapshot: snap });
            }
        }
        PROP_DWIDTH => {
            if let Some(w) = read_i64(prop).filter(|&v| v > 0) {
                *pending_dwidth = Some(w as u32);
                if let Some(h) = *pending_dheight {
                    maybe_emit_dimensions(w as u32, h, last_emitted_dims, snapshot, hud_sink);
                }
            }
        }
        PROP_DHEIGHT => {
            if let Some(h) = read_i64(prop).filter(|&v| v > 0) {
                *pending_dheight = Some(h as u32);
                if let Some(w) = *pending_dwidth {
                    maybe_emit_dimensions(w, h as u32, last_emitted_dims, snapshot, hud_sink);
                }
            }
        }
        PROP_MEDIA_TITLE => {
            if let Some(title) = read_string(prop).filter(|t| !t.trim().is_empty()) {
                let snap = update_snapshot(snapshot, |s| s.title = title);
                emit_hud(hud_sink, HudEvent::StateChanged { snapshot: snap });
            }
        }
        PROP_FILENAME => {
            if let Some(filename) = read_string(prop).filter(|f| !f.trim().is_empty()) {
                let snap = update_snapshot(snapshot, |s| {
                    if s.title.is_empty() {
                        s.title = filename;
                    }
                });
                emit_hud(hud_sink, HudEvent::StateChanged { snapshot: snap });
            }
        }
        PROP_TRACK_LIST => {
            if prop.format == ffi::MPV_FORMAT_NODE && !prop.data.is_null() {
                let node = unsafe { &*(prop.data as *const ffi::mpv_node) };
                let tracks = parse_track_list(node);
                let active_audio_id = tracks
                    .iter()
                    .find(|t| t.track_type == TrackType::Audio && t.selected)
                    .map(|t| t.id);
                let active_sub_id = tracks
                    .iter()
                    .find(|t| t.track_type == TrackType::Sub && t.selected)
                    .map(|t| t.id);
                let snap = update_snapshot(snapshot, |s| {
                    s.tracks = tracks;
                    s.active_audio_id = active_audio_id;
                    s.active_sub_id = active_sub_id;
                });
                emit_hud(hud_sink, HudEvent::StateChanged { snapshot: snap });
            }
        }
        PROP_AID => {
            let aid = read_string(prop).and_then(|v| v.parse::<i64>().ok());
            let snap = update_snapshot(snapshot, |s| s.active_audio_id = aid);
            emit_hud(hud_sink, HudEvent::StateChanged { snapshot: snap });
        }
        PROP_SID => {
            let sid = read_string(prop).and_then(|v| v.parse::<i64>().ok());
            let snap = update_snapshot(snapshot, |s| s.active_sub_id = sid);
            emit_hud(hud_sink, HudEvent::StateChanged { snapshot: snap });
        }
        PROP_WINDOW_ID => {
            if let Some(window_id) = read_i64(prop).filter(|&id| id != 0) {
                emit_hud(hud_sink, HudEvent::NativeWindowReady { window_id });
            }
        }
        _ => {}
    }
}

fn maybe_emit_dimensions(
    width: u32,
    height: u32,
    last_emitted: &mut Option<VideoDimensions>,
    snapshot: &Arc<RwLock<PlaybackSnapshot>>,
    hud_sink: &Arc<RwLock<Option<HudEventSink>>>,
) {
    let dims = VideoDimensions { width, height };
    if !dims.is_valid() || *last_emitted == Some(dims) {
        return;
    }
    *last_emitted = Some(dims);
    let snap = update_snapshot(snapshot, |s| s.dimensions = Some(dims));
    emit_hud(hud_sink, HudEvent::VideoDimensionsChanged { dimensions: dims });
    emit_hud(hud_sink, HudEvent::StateChanged { snapshot: snap });
}

fn next_wait_timeout(d1: Option<Duration>, d2: Option<Duration>) -> c_double {
    match (d1, d2) {
        (None, None) => -1.0,
        (Some(a), None) | (None, Some(a)) => a.as_secs_f64().max(0.005),
        (Some(a), Some(b)) => a.min(b).as_secs_f64().max(0.005),
    }
}

fn update_snapshot<F>(snapshot: &Arc<RwLock<PlaybackSnapshot>>, f: F) -> PlaybackSnapshot
where
    F: FnOnce(&mut PlaybackSnapshot),
{
    match snapshot.write() {
        Ok(mut guard) => {
            f(&mut guard);
            guard.clone()
        }
        Err(poisoned) => {
            let mut guard = poisoned.into_inner();
            f(&mut guard);
            guard.clone()
        }
    }
}

fn emit_hud(sink: &Arc<RwLock<Option<HudEventSink>>>, event: HudEvent) {
    let cb = sink.read().ok().and_then(|g| g.clone());
    if let Some(cb) = cb {
        cb(event);
    }
}

fn emit_progress(sink: &Arc<RwLock<Option<HudEventSink>>>, sample: ProgressSample) {
    emit_hud(
        sink,
        HudEvent::Progress {
            position: sample.position,
            duration: sample.duration,
            cache_time: sample.cache_time,
            paused: sample.paused,
        },
    );
}

fn emit_plugin_progress(
    sink: &Arc<RwLock<Option<PluginProgressSink>>>,
    snapshot: PluginProgressSnapshot,
) {
    let cb = sink.read().ok().and_then(|g| g.clone());
    if let Some(cb) = cb {
        cb(snapshot);
    }
}

fn to_plugin_progress(s: &PlaybackSnapshot) -> PluginProgressSnapshot {
    PluginProgressSnapshot {
        position: s.position,
        duration: s.duration,
        paused: s.paused,
        eof_reached: s.eof_reached,
        volume: s.volume,
        active_audio_id: s.active_audio_id,
        active_sub_id: s.active_sub_id,
    }
}

fn read_double(prop: &ffi::mpv_event_property) -> Option<f64> {
    if prop.format == ffi::MPV_FORMAT_DOUBLE && !prop.data.is_null() {
        Some(unsafe { *(prop.data as *const c_double) })
    } else {
        None
    }
}

fn read_flag(prop: &ffi::mpv_event_property) -> Option<bool> {
    if prop.format == ffi::MPV_FORMAT_FLAG && !prop.data.is_null() {
        Some(unsafe { *(prop.data as *const c_int) != 0 })
    } else {
        None
    }
}

fn read_i64(prop: &ffi::mpv_event_property) -> Option<i64> {
    if prop.format == ffi::MPV_FORMAT_INT64 && !prop.data.is_null() {
        Some(unsafe { *(prop.data as *const i64) })
    } else {
        None
    }
}

fn read_string(prop: &ffi::mpv_event_property) -> Option<String> {
    if prop.format == ffi::MPV_FORMAT_STRING && !prop.data.is_null() {
        let str_ptr = unsafe { *(prop.data as *const *const c_char) };
        if !str_ptr.is_null() {
            return Some(cstr_to_string(str_ptr));
        }
    }
    None
}

fn parse_track_list(node: &ffi::mpv_node) -> Vec<MediaTrack> {
    if node.format != ffi::MPV_FORMAT_NODE_ARRAY {
        return Vec::new();
    }
    let list_ptr = unsafe { node.u.list };
    if list_ptr.is_null() {
        return Vec::new();
    }
    let list = unsafe { &*list_ptr };
    if list.num <= 0 || list.values.is_null() {
        return Vec::new();
    }

    let items = unsafe { std::slice::from_raw_parts(list.values, list.num as usize) };
    let mut tracks = Vec::with_capacity(items.len());

    for item in items {
        if item.format != ffi::MPV_FORMAT_NODE_MAP {
            continue;
        }
        let map_ptr = unsafe { item.u.list };
        if map_ptr.is_null() {
            continue;
        }
        let map = unsafe { &*map_ptr };
        if map.num <= 0 || map.values.is_null() || map.keys.is_null() {
            continue;
        }
        let keys = unsafe { std::slice::from_raw_parts(map.keys, map.num as usize) };
        let vals = unsafe { std::slice::from_raw_parts(map.values, map.num as usize) };

        let mut id: Option<i64> = None;
        let mut track_type: Option<TrackType> = None;
        let mut title: Option<String> = None;
        let mut lang: Option<String> = None;
        let mut codec: Option<String> = None;
        let mut selected = false;
        let mut default = false;
        let mut external = false;

        for (&k_ptr, v) in keys.iter().zip(vals.iter()) {
            if k_ptr.is_null() {
                continue;
            }
            let key = cstr_to_string(k_ptr);
            match key.as_str() {
                "id" if v.format == ffi::MPV_FORMAT_INT64 => id = Some(unsafe { v.u.int64 }),
                "type" if v.format == ffi::MPV_FORMAT_STRING => {
                    let s = cstr_to_string(unsafe { v.u.string });
                    track_type = match s.as_str() {
                        "video" => Some(TrackType::Video),
                        "audio" => Some(TrackType::Audio),
                        "sub" => Some(TrackType::Sub),
                        _ => None,
                    };
                }
                "title" if v.format == ffi::MPV_FORMAT_STRING => {
                    let s = cstr_to_string(unsafe { v.u.string });
                    if !s.is_empty() {
                        title = Some(s);
                    }
                }
                "lang" if v.format == ffi::MPV_FORMAT_STRING => {
                    let s = cstr_to_string(unsafe { v.u.string });
                    if !s.is_empty() {
                        lang = Some(s);
                    }
                }
                "codec" if v.format == ffi::MPV_FORMAT_STRING => {
                    let s = cstr_to_string(unsafe { v.u.string });
                    if !s.is_empty() {
                        codec = Some(s);
                    }
                }
                "selected" if v.format == ffi::MPV_FORMAT_FLAG => {
                    selected = unsafe { v.u.flag != 0 };
                }
                "default" if v.format == ffi::MPV_FORMAT_FLAG => {
                    default = unsafe { v.u.flag != 0 };
                }
                "external" if v.format == ffi::MPV_FORMAT_FLAG => {
                    external = unsafe { v.u.flag != 0 };
                }
                _ => {}
            }
        }

        if let (Some(id), Some(track_type)) = (id, track_type) {
            tracks.push(MediaTrack {
                id,
                track_type,
                title,
                lang,
                codec,
                selected,
                default,
                external,
            });
        }
    }

    tracks
}

fn cstr_to_string(ptr: *const c_char) -> String {
    if ptr.is_null() {
        return String::new();
    }
    unsafe { CStr::from_ptr(ptr) }.to_string_lossy().into_owned()
}

fn mpv_error_text(code: c_int) -> String {
    let ptr = unsafe { ffi::mpv_error_string(code) };
    cstr_to_string(ptr)
}

fn check_mpv(code: c_int) -> Result<()> {
    if code >= 0 {
        Ok(())
    } else {
        Err(PlayerError::Mpv {
            code,
            message: mpv_error_text(code),
        })
    }
}

fn derive_display_title(path_or_url: &str) -> String {
    std::path::Path::new(path_or_url)
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(path_or_url)
        .to_string()
}

/// Returns the linked `libmpv` client API version `(major, minor)`.
pub fn libmpv_api_version() -> (u32, u32) {
    let ver = unsafe { ffi::mpv_client_api_version() } as u32;
    (ver >> 16, ver & 0xFFFF)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn linked_libmpv_exposes_v2_api() {
        let (major, _minor) = libmpv_api_version();
        assert_eq!(major, 2);
    }

    #[test]
    fn derive_title_strips_directory_and_extension() {
        assert_eq!(
            derive_display_title("/Users/test/Videos/Frieren.S01E01.mkv"),
            "Frieren.S01E01"
        );
    }
}
