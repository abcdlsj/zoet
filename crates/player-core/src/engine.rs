use std::ffi::{c_char, c_double, c_int, c_void, CStr, CString};
use std::ptr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use tracing::{debug, warn};

use crate::controller::{HudEventSink, PlayerController, PluginProgressSink};
use crate::error::{PlayerError, Result};
use crate::events::{DispatchBatch, EventProcessor, MpvCoreEvent, MpvPropertyUpdate};
use crate::ffi;
use crate::surface::baseline_mpv_options;
use crate::types::{
    EndFileReason, LoadOptions, MediaTrack, PlaybackSnapshot, PlaybackState, PlayerConfig,
    TrackType,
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
const PROP_VO_DELAYED_FRAMES: u64 = 20;
const PROP_ESTIMATED_FPS: u64 = 21;
const PROP_VO_CONFIGURED: u64 = 22;
const PROP_PAUSED_FOR_CACHE: u64 = 23;
const PROP_PATH: u64 = 24;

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
///   and 0.1 Hz for plugins (bypassing throttle on pause, seek, and EOF).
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

        let log_level = std::env::var("ZOET_MPV_LOG").unwrap_or_else(|_| "warn".to_string());
        let c_log_level = CString::new(log_level).unwrap_or_else(|_| CString::new("warn").unwrap());
        unsafe {
            ffi::mpv_request_log_messages(handle.as_ptr(), c_log_level.as_ptr());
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
                .map_err(|e| {
                    PlayerError::InvalidArgument(format!("failed to spawn mpv loop: {e}"))
                })?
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

    pub fn set_hud_sink(&self, sink: HudEventSink) {
        if let Ok(mut guard) = self.hud_sink.write() {
            *guard = Some(sink);
        }
    }

    pub fn set_plugin_progress_sink(&self, sink: PluginProgressSink) {
        if let Ok(mut guard) = self.plugin_sink.write() {
            *guard = Some(sink);
        }
    }

    pub fn snapshot(&self) -> PlaybackSnapshot {
        self.snapshot.read().map(|g| g.clone()).unwrap_or_default()
    }

    pub fn load_file(&self, path_or_url: &str, options: Option<LoadOptions>) -> Result<()> {
        self.ensure_alive()?;
        if path_or_url.trim().is_empty() {
            return Err(PlayerError::InvalidArgument("empty media path".to_string()));
        }

        let opts = options.unwrap_or_default();

        if !opts.headers.is_empty() {
            let header_csv = opts
                .headers
                .iter()
                .map(|(k, v)| format!("{k}: {v}"))
                .collect::<Vec<_>>()
                .join(",");
            self.set_property_string_async("http-header-fields", &header_csv)?;
        } else {
            // Clear stale headers from a previous network session so local or subsequent
            // streams never leak credentials across origins.
            let _ = self.set_property_string_async("http-header-fields", "");
        }

        let start_val = match opts.start_position {
            Some(pos) if pos > 0.0 => format!("{pos:.3}"),
            _ => "none".to_string(),
        };
        self.set_property_string_async("start", &start_val)?;

        // Prevent embedded cover art (e.g. MP3 APIC frames) from opening a video output
        // or triggering aspect-fit window resizing during audio-only plugin playback.
        self.set_property_string_async("vid", if opts.audio_only { "no" } else { "auto" })?;

        let aid_val = match opts.audio_track_id {
            Some(id) if id > 0 => id.to_string(),
            Some(_) => "no".to_string(),
            None => "auto".to_string(),
        };
        self.set_property_string_async("aid", &aid_val)?;

        let sid_val = match opts.subtitle_track_id {
            Some(id) if id > 0 => id.to_string(),
            Some(_) => "no".to_string(),
            None => "auto".to_string(),
        };
        self.set_property_string_async("sid", &sid_val)?;

        if let Some(speed) = opts.speed {
            let _ = self.set_speed(speed);
        }

        if let Ok(mut snap) = self.snapshot.write() {
            snap.state = PlaybackState::Loading;
            snap.path = Some(path_or_url.to_string());
            snap.title = opts
                .title
                .unwrap_or_else(|| derive_display_title(path_or_url));
            snap.eof_reached = false;
            snap.dimensions = None;
        }
        let _ = self.set_flag_async("pause", false);

        self.command_async(&["loadfile", path_or_url, "replace"])
    }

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

    pub fn add_external_sub(
        &self,
        url_or_path: &str,
        title: Option<&str>,
        lang: Option<&str>,
        select: bool,
    ) -> Result<()> {
        self.ensure_alive()?;
        let mode = if select { "select" } else { "auto" };
        let mut args = vec!["sub-add", url_or_path, mode];
        if let Some(t) = title {
            args.push(t);
            if let Some(l) = lang {
                args.push(l);
            }
        }
        self.command_async(&args)
    }

    pub fn set_audio_delay(&self, delay_seconds: f64) -> Result<()> {
        self.ensure_alive()?;
        self.set_double_async("audio-delay", delay_seconds)
    }

    pub fn add_audio_delay(&self, delta_seconds: f64) -> Result<()> {
        let next = self.snapshot().audio_delay + delta_seconds;
        self.set_audio_delay(next)
    }

    pub fn set_aspect_override(&self, aspect: Option<&str>) -> Result<()> {
        self.ensure_alive()?;
        self.set_property_string_async("video-aspect-override", aspect.unwrap_or("no"))
    }

    pub fn screenshot_to_file(&self, path: &str) -> Result<()> {
        self.ensure_alive()?;
        match self.command_sync(&["screenshot-to-file", path, "subtitles"]) {
            Ok(()) => Ok(()),
            #[cfg(target_os = "macos")]
            Err(primary_err) => self.screenshot_via_raw_node(path).map_err(|_| primary_err),
            #[cfg(not(target_os = "macos"))]
            Err(err) => Err(err),
        }
    }

    #[cfg(target_os = "macos")]
    fn screenshot_via_raw_node(&self, path: &str) -> Result<()> {
        let c_cmd = CString::new("screenshot-raw").unwrap();
        let c_flags = CString::new("subtitles").unwrap();
        let mut items = [
            ffi::mpv_node {
                u: ffi::mpv_node_union {
                    string: c_cmd.as_ptr() as *mut c_char,
                },
                format: ffi::MPV_FORMAT_STRING,
            },
            ffi::mpv_node {
                u: ffi::mpv_node_union {
                    string: c_flags.as_ptr() as *mut c_char,
                },
                format: ffi::MPV_FORMAT_STRING,
            },
        ];
        let mut arg_list = ffi::mpv_node_list {
            num: items.len() as c_int,
            values: items.as_mut_ptr(),
            keys: ptr::null_mut(),
        };
        let mut args_node = ffi::mpv_node {
            u: ffi::mpv_node_union {
                list: &mut arg_list,
            },
            format: ffi::MPV_FORMAT_NODE_ARRAY,
        };
        let mut result_node = ffi::mpv_node {
            u: ffi::mpv_node_union { int64: 0 },
            format: ffi::MPV_FORMAT_NONE,
        };

        let rc = unsafe {
            ffi::mpv_command_node(self.handle.as_ptr(), &mut args_node, &mut result_node)
        };

        struct NodeGuard(ffi::mpv_node);
        impl Drop for NodeGuard {
            fn drop(&mut self) {
                unsafe { ffi::mpv_free_node_contents(&mut self.0) };
            }
        }
        let guard = NodeGuard(result_node);

        if rc < 0 {
            return Err(PlayerError::Mpv {
                code: rc,
                message: format!("screenshot-raw failed ({rc})"),
            });
        }
        if guard.0.format != ffi::MPV_FORMAT_NODE_MAP {
            return Err(PlayerError::InvalidArgument(
                "screenshot-raw did not return a node map".into(),
            ));
        }

        let mut width: usize = 0;
        let mut height: usize = 0;
        let mut stride: usize = 0;
        let mut pixels_slice: Option<&[u8]> = None;

        unsafe {
            let map = guard.0.u.list;
            if map.is_null() || (*map).keys.is_null() || (*map).values.is_null() {
                return Err(PlayerError::InvalidArgument(
                    "screenshot-raw returned empty map".into(),
                ));
            }
            for i in 0..((*map).num.max(0) as usize) {
                let key_ptr = *(*map).keys.add(i);
                if key_ptr.is_null() {
                    continue;
                }
                let key = CStr::from_ptr(key_ptr).to_string_lossy();
                let val = &*(*map).values.add(i);
                match key.as_ref() {
                    "w" if val.format == ffi::MPV_FORMAT_INT64 => {
                        width = val.u.int64.max(0) as usize;
                    }
                    "h" if val.format == ffi::MPV_FORMAT_INT64 => {
                        height = val.u.int64.max(0) as usize;
                    }
                    "stride" if val.format == ffi::MPV_FORMAT_INT64 => {
                        stride = val.u.int64.max(0) as usize;
                    }
                    "data" if val.format == ffi::MPV_FORMAT_BYTE_ARRAY => {
                        let ba = val.u.ba as *const ffi::mpv_byte_array;
                        if !ba.is_null() && !(*ba).data.is_null() && (*ba).size > 0 {
                            pixels_slice = Some(std::slice::from_raw_parts(
                                (*ba).data as *const u8,
                                (*ba).size,
                            ));
                        }
                    }
                    _ => {}
                }
            }
        }

        let pixels = pixels_slice.ok_or_else(|| {
            PlayerError::InvalidArgument("screenshot-raw missing pixel data".into())
        })?;
        crate::macos_image::write_pixels_to_path(
            pixels,
            width,
            height,
            stride,
            crate::macos_image::PixelLayout::Bgrx,
            std::path::Path::new(path),
        )
    }

    pub fn get_property_string(&self, name: &str) -> Option<String> {
        if self.ensure_alive().is_err() {
            return None;
        }
        let c_name = CString::new(name).ok()?;
        // SAFETY: `mpv_get_property_string` returns a heap string owned by the caller
        // (freed with `mpv_free`) or NULL when the property is unavailable.
        let raw = unsafe { ffi::mpv_get_property_string(self.handle.as_ptr(), c_name.as_ptr()) };
        if raw.is_null() {
            return None;
        }
        let value = cstr_to_string(raw);
        unsafe { ffi::mpv_free(raw.cast::<c_void>()) };
        Some(value)
    }

    pub fn set_glsl_shaders(&self, shader_paths: &[String]) -> Result<()> {
        self.ensure_alive()?;
        #[cfg(target_os = "windows")]
        let sep = ";";
        #[cfg(not(target_os = "windows"))]
        let sep = ":";
        let joined = shader_paths.join(sep);
        self.set_property_string_async("glsl-shaders", &joined)
    }

    pub fn set_deband(&self, enabled: bool) -> Result<()> {
        self.ensure_alive()?;
        self.set_flag_async("deband", enabled)
    }

    pub fn set_tls_verify(&self, verify: bool) -> Result<()> {
        self.ensure_alive()?;
        self.set_flag_async("tls-verify", verify)
    }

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

        // SAFETY: `ptrs` is NUL-terminated and valid for the duration of `mpv_command_async`,
        // which copies all argument strings internally before returning.
        let rc = unsafe { ffi::mpv_command_async(self.handle.as_ptr(), 0, ptrs.as_ptr()) };
        check_mpv(rc)
    }

    /// Blocking variant of [`Self::command_async`] for commands whose result the caller
    /// must report (e.g. screenshots). Never call from the OS UI main thread.
    fn command_sync(&self, args: &[&str]) -> Result<()> {
        let c_strings: Vec<CString> = args
            .iter()
            .map(|s| CString::new(*s))
            .collect::<std::result::Result<_, _>>()
            .map_err(|_| PlayerError::InvalidArgument("NUL byte in mpv command".to_string()))?;
        let mut ptrs: Vec<*const c_char> = c_strings.iter().map(|s| s.as_ptr()).collect();
        ptrs.push(ptr::null());

        // SAFETY: `ptrs` is NUL-terminated and outlives the blocking `mpv_command` call.
        let rc = unsafe { ffi::mpv_command(self.handle.as_ptr(), ptrs.as_ptr()) };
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

impl PlayerController for PlayerEngine {
    fn set_hud_sink(&self, sink: HudEventSink) {
        PlayerEngine::set_hud_sink(self, sink);
    }

    fn set_plugin_progress_sink(&self, sink: PluginProgressSink) {
        PlayerEngine::set_plugin_progress_sink(self, sink);
    }

    fn snapshot(&self) -> PlaybackSnapshot {
        PlayerEngine::snapshot(self)
    }

    fn load_file(&self, path_or_url: &str, options: Option<LoadOptions>) -> Result<()> {
        PlayerEngine::load_file(self, path_or_url, options)
    }

    fn stop(&self) -> Result<()> {
        PlayerEngine::stop(self)
    }

    fn set_paused(&self, paused: bool) -> Result<()> {
        PlayerEngine::set_paused(self, paused)
    }

    fn toggle_pause(&self) -> Result<()> {
        PlayerEngine::toggle_pause(self)
    }

    fn seek_absolute(&self, seconds: f64) -> Result<()> {
        PlayerEngine::seek_absolute(self, seconds)
    }

    fn seek_relative(&self, delta_seconds: f64) -> Result<()> {
        PlayerEngine::seek_relative(self, delta_seconds)
    }

    fn frame_step(&self) -> Result<()> {
        PlayerEngine::frame_step(self)
    }

    fn frame_back_step(&self) -> Result<()> {
        PlayerEngine::frame_back_step(self)
    }

    fn set_volume(&self, volume: f64) -> Result<()> {
        PlayerEngine::set_volume(self, volume)
    }

    fn add_volume(&self, delta: f64) -> Result<()> {
        PlayerEngine::add_volume(self, delta)
    }

    fn set_muted(&self, muted: bool) -> Result<()> {
        PlayerEngine::set_muted(self, muted)
    }

    fn toggle_mute(&self) -> Result<()> {
        PlayerEngine::toggle_mute(self)
    }

    fn set_speed(&self, speed: f64) -> Result<()> {
        PlayerEngine::set_speed(self, speed)
    }

    fn set_sub_visibility(&self, visible: bool) -> Result<()> {
        PlayerEngine::set_sub_visibility(self, visible)
    }

    fn toggle_sub_visibility(&self) -> Result<()> {
        PlayerEngine::toggle_sub_visibility(self)
    }

    fn set_sub_track(&self, id: Option<i64>) -> Result<()> {
        PlayerEngine::set_sub_track(self, id)
    }

    fn cycle_sub_track(&self, forward: bool) -> Result<()> {
        PlayerEngine::cycle_sub_track(self, forward)
    }

    fn set_sub_delay(&self, delay_seconds: f64) -> Result<()> {
        PlayerEngine::set_sub_delay(self, delay_seconds)
    }

    fn add_sub_delay(&self, delta_seconds: f64) -> Result<()> {
        PlayerEngine::add_sub_delay(self, delta_seconds)
    }

    fn add_external_sub(
        &self,
        url_or_path: &str,
        title: Option<&str>,
        lang: Option<&str>,
        select: bool,
    ) -> Result<()> {
        PlayerEngine::add_external_sub(self, url_or_path, title, lang, select)
    }

    fn set_audio_track(&self, id: Option<i64>) -> Result<()> {
        PlayerEngine::set_audio_track(self, id)
    }

    fn cycle_audio_track(&self, forward: bool) -> Result<()> {
        PlayerEngine::cycle_audio_track(self, forward)
    }

    fn set_audio_delay(&self, delay_seconds: f64) -> Result<()> {
        PlayerEngine::set_audio_delay(self, delay_seconds)
    }

    fn add_audio_delay(&self, delta_seconds: f64) -> Result<()> {
        PlayerEngine::add_audio_delay(self, delta_seconds)
    }

    fn set_aspect_override(&self, aspect: Option<&str>) -> Result<()> {
        PlayerEngine::set_aspect_override(self, aspect)
    }

    fn screenshot_to_file(&self, path: &str) -> Result<()> {
        PlayerEngine::screenshot_to_file(self, path)
    }

    fn get_property_string(&self, name: &str) -> Option<String> {
        PlayerEngine::get_property_string(self, name)
    }

    fn set_glsl_shaders(&self, shader_paths: &[String]) -> Result<()> {
        PlayerEngine::set_glsl_shaders(self, shader_paths)
    }

    fn set_deband(&self, enabled: bool) -> Result<()> {
        PlayerEngine::set_deband(self, enabled)
    }

    fn set_tls_verify(&self, verify: bool) -> Result<()> {
        PlayerEngine::set_tls_verify(self, verify)
    }

    fn shutdown(&self) {
        PlayerEngine::shutdown(self);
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
        let c_val = CString::new(value).map_err(|_| {
            PlayerError::InvalidArgument(format!("invalid value for option {name}"))
        })?;
        let rc =
            unsafe { ffi::mpv_set_option_string(handle.as_ptr(), c_name.as_ptr(), c_val.as_ptr()) };
        if rc < 0 {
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
        (
            PROP_CACHE_TIME,
            "demuxer-cache-time",
            ffi::MPV_FORMAT_DOUBLE,
        ),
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
        (
            PROP_VO_DELAYED_FRAMES,
            "vo-delayed-frame-count",
            ffi::MPV_FORMAT_INT64,
        ),
        (
            PROP_ESTIMATED_FPS,
            "estimated-vf-fps",
            ffi::MPV_FORMAT_DOUBLE,
        ),
        (PROP_VO_CONFIGURED, "vo-configured", ffi::MPV_FORMAT_FLAG),
        (
            PROP_PAUSED_FOR_CACHE,
            "paused-for-cache",
            ffi::MPV_FORMAT_FLAG,
        ),
        (PROP_PATH, "path", ffi::MPV_FORMAT_STRING),
    ];

    for &(id, name, fmt) in props {
        let c_name = CString::new(name).expect("property name has no NUL");
        let rc = unsafe { ffi::mpv_observe_property(handle.as_ptr(), id, c_name.as_ptr(), fmt) };
        check_mpv(rc)?;
    }
    Ok(())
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
    let mut processor = EventProcessor::new(hud_interval, plugin_interval);

    while !shutdown.load(Ordering::Acquire) {
        let now = Instant::now();
        let timeout = processor.next_wait_timeout_secs(now);

        // SAFETY: Dedicated single consumer thread for `mpv_wait_event`.
        let ev_ptr = unsafe { ffi::mpv_wait_event(handle.as_ptr(), timeout) };
        if ev_ptr.is_null() {
            continue;
        }
        let ev = unsafe { &*ev_ptr };
        let event_now = Instant::now();

        if ev.event_id == ffi::MPV_EVENT_SHUTDOWN {
            break;
        }

        if ev.event_id == ffi::MPV_EVENT_LOG_MESSAGE {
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
            continue;
        }

        let batch = if let Some(core_event) = translate_ffi_event(ev) {
            let mut guard = snapshot
                .write()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            processor.process(core_event, &mut guard, event_now)
        } else {
            processor.flush_due(event_now)
        };

        dispatch_batch(batch, &hud_sink, &plugin_sink);
    }
}

fn translate_ffi_event(ev: &ffi::mpv_event) -> Option<MpvCoreEvent> {
    match ev.event_id {
        ffi::MPV_EVENT_START_FILE => Some(MpvCoreEvent::StartFile),
        ffi::MPV_EVENT_FILE_LOADED => Some(MpvCoreEvent::FileLoaded),
        ffi::MPV_EVENT_VIDEO_RECONFIG => Some(MpvCoreEvent::VideoReconfig),
        ffi::MPV_EVENT_PLAYBACK_RESTART => Some(MpvCoreEvent::PlaybackRestart),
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
            Some(MpvCoreEvent::EndFile { reason, error })
        }
        ffi::MPV_EVENT_PROPERTY_CHANGE => {
            if ev.data.is_null() {
                return None;
            }
            let prop = unsafe { &*(ev.data as *const ffi::mpv_event_property) };
            translate_property(ev.reply_userdata, prop).map(MpvCoreEvent::Property)
        }
        _ => None,
    }
}

fn translate_property(prop_id: u64, prop: &ffi::mpv_event_property) -> Option<MpvPropertyUpdate> {
    match prop_id {
        PROP_TIME_POS => read_double(prop).map(MpvPropertyUpdate::TimePos),
        PROP_CACHE_TIME => read_double(prop).map(MpvPropertyUpdate::CacheTime),
        PROP_DURATION => read_double(prop).map(MpvPropertyUpdate::Duration),
        PROP_PAUSE => read_flag(prop).map(MpvPropertyUpdate::Pause),
        PROP_EOF_REACHED => read_flag(prop).map(MpvPropertyUpdate::EofReached),
        PROP_VOLUME => read_double(prop).map(MpvPropertyUpdate::Volume),
        PROP_MUTE => read_flag(prop).map(MpvPropertyUpdate::Mute),
        PROP_SPEED => read_double(prop).map(MpvPropertyUpdate::Speed),
        PROP_SUB_VISIBILITY => read_flag(prop).map(MpvPropertyUpdate::SubVisibility),
        PROP_SUB_DELAY => read_double(prop).map(MpvPropertyUpdate::SubDelay),
        PROP_AUDIO_DELAY => read_double(prop).map(MpvPropertyUpdate::AudioDelay),
        PROP_DWIDTH => read_i64(prop)
            .filter(|&v| v > 0)
            .map(|v| MpvPropertyUpdate::Dwidth(v as u32)),
        PROP_DHEIGHT => read_i64(prop)
            .filter(|&v| v > 0)
            .map(|v| MpvPropertyUpdate::Dheight(v as u32)),
        PROP_MEDIA_TITLE => read_string(prop).map(MpvPropertyUpdate::MediaTitle),
        PROP_FILENAME => read_string(prop).map(MpvPropertyUpdate::Filename),
        PROP_TRACK_LIST => {
            if prop.format == ffi::MPV_FORMAT_NODE && !prop.data.is_null() {
                let node = unsafe { &*(prop.data as *const ffi::mpv_node) };
                Some(MpvPropertyUpdate::TrackList(parse_track_list(node)))
            } else {
                None
            }
        }
        PROP_AID => Some(MpvPropertyUpdate::Aid(
            read_string(prop).and_then(|v| v.parse::<i64>().ok()),
        )),
        PROP_SID => Some(MpvPropertyUpdate::Sid(
            read_string(prop).and_then(|v| v.parse::<i64>().ok()),
        )),
        PROP_WINDOW_ID => read_i64(prop).map(MpvPropertyUpdate::WindowId),
        PROP_VO_DELAYED_FRAMES => read_i64(prop).map(MpvPropertyUpdate::DelayedFrameCount),
        PROP_ESTIMATED_FPS => read_double(prop).map(MpvPropertyUpdate::EstimatedFps),
        PROP_VO_CONFIGURED => read_flag(prop).map(MpvPropertyUpdate::VoConfigured),
        PROP_PAUSED_FOR_CACHE => read_flag(prop).map(MpvPropertyUpdate::PausedForCache),
        PROP_PATH => Some(MpvPropertyUpdate::Path(
            read_string(prop).filter(|s| !s.is_empty()),
        )),
        _ => None,
    }
}

fn dispatch_batch(
    batch: DispatchBatch,
    hud_sink: &Arc<RwLock<Option<HudEventSink>>>,
    plugin_sink: &Arc<RwLock<Option<PluginProgressSink>>>,
) {
    if !batch.hud_events.is_empty() {
        if let Some(cb) = hud_sink.read().ok().and_then(|g| g.clone()) {
            for event in batch.hud_events {
                cb(event);
            }
        }
    }
    if let Some(plugin_ev) = batch.plugin_progress {
        if let Some(cb) = plugin_sink.read().ok().and_then(|g| g.clone()) {
            cb(plugin_ev);
        }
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
    unsafe { CStr::from_ptr(ptr) }
        .to_string_lossy()
        .into_owned()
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
