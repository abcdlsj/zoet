use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
#[cfg(desktop)]
use tauri::{Theme, WebviewUrl, WebviewWindowBuilder};
use url::Url;
use zoet_player_core::{
    libmpv_api_version, HudEvent, LoadOptions, PlaybackSnapshot, PlaybackStats, PlayerController,
    ThumbnailCache, UpscaleManager, UpscalePreset, UpscaleStatus, VideoDimensions, ViewportRect,
    WindowMode,
};
use zoet_plugin_runtime::{
    is_url_permitted, self_signed_allowed, HttpProxyRequest, HttpProxyResponse, PluginCatalog,
    PluginDescriptor, PluginHttpProxy, PluginLoadError, PluginStorage,
};

use crate::compositor::{self, GlassMaterial, HudGlassSurface, NativeCompositor};
use crate::default_handler::{self, DefaultMediaHandlerStatus};
#[cfg(desktop)]
use crate::player_menu;
use crate::player_menu::{PlayerMenuContext, PlayerMenuUiState};
use crate::updater::{self, UpdateHandoffPayload, UpdateManager, UpdateStatus};
use crate::window_geometry;

/// Minimal host-window operations needed by IPC command handlers.
/// Keeping this behind a trait lets the IPC command layer be unit-tested
/// deterministically without spawning a live OS window or `libmpv` instance.
pub trait HostWindowBridge: Send + Sync {
    fn current_mode(&self) -> WindowMode;
    fn viewport_physical_height(&self) -> Option<u32>;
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

    fn viewport_physical_height(&self) -> Option<u32> {
        // On iOS, viewport height swaps between portrait and landscape on rotation; rely on
        // native 4K (>= 2160p) + PiP / AirPlay / thermal auto-bypass rather than screen height.
        #[cfg(target_os = "ios")]
        {
            None
        }
        #[cfg(not(target_os = "ios"))]
        {
            self.window.inner_size().ok().map(|s| s.height)
        }
    }

    fn set_viewport(&self, mode: WindowMode, mini_rect: Option<ViewportRect>) {
        self.compositor.set_viewport(&self.window, mode, mini_rect);
    }

    fn set_window_controls_visible(&self, visible: bool) {
        self.compositor
            .set_window_controls_visible(&self.window, visible);
    }

    fn set_cursor_visible(&self, visible: bool) {
        #[cfg(desktop)]
        {
            let _ = self.window.set_cursor_visible(visible);
        }
        #[cfg(not(desktop))]
        {
            let _ = visible;
        }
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

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginExternalSub {
    pub title: String,
    pub language: String,
    pub url: String,
    #[serde(default)]
    pub selected: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginPlayRequest {
    pub url: String,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    pub title: Option<String>,
    #[serde(default)]
    #[allow(dead_code)]
    pub subtitle: Option<String>,
    #[serde(default)]
    #[allow(dead_code)]
    pub poster_url: Option<String>,
    pub start_position: Option<f64>,
    #[serde(default)]
    pub speed: Option<f64>,
    #[serde(default)]
    pub audio_only: bool,
    #[serde(default)]
    pub audio_track_id: Option<i64>,
    #[serde(default)]
    pub subtitle_track_id: Option<i64>,
    #[serde(default)]
    pub external_subtitles: Vec<PluginExternalSub>,
}

/// Testable application command service decoupling IPC orchestration from Tauri macros.
pub struct CommandCore {
    pub engine: Arc<dyn PlayerController>,
    pub upscale: Arc<Mutex<UpscaleManager>>,
    pub auto_fit_window: Arc<AtomicBool>,
    pub startup_file: Option<String>,
    pub startup_upscale: Option<UpscalePreset>,
    pub startup_split_compare: bool,
}

impl CommandCore {
    pub fn open_media(
        &self,
        host: &dyn HostWindowBridge,
        path: &str,
        options: Option<LoadOptions>,
    ) -> Result<(), String> {
        // Default local/direct opens to strict TLS verification.
        let _ = self.engine.set_tls_verify(true);
        host.set_viewport(WindowMode::Play, None);
        self.engine
            .load_file(path, options)
            .map_err(|e| e.to_string())
    }

    pub fn open_plugin_media(
        &self,
        host: &dyn HostWindowBridge,
        catalog: &PluginCatalog,
        storage: &PluginStorage,
        plugin_id: &str,
        req: PluginPlayRequest,
    ) -> Result<(), String> {
        let plugin = catalog
            .get(plugin_id)
            .ok_or_else(|| format!("plugin '{plugin_id}' not found"))?;
        if !storage
            .is_plugin_enabled(plugin_id)
            .map_err(|e| e.to_string())?
        {
            return Err(format!("plugin '{plugin_id}' is disabled"));
        }
        if !plugin.manifest.permissions.player {
            return Err(format!("plugin '{plugin_id}' lacks 'player' permission"));
        }

        let parsed = Url::parse(&req.url).map_err(|e| format!("invalid media URL: {e}"))?;
        if !is_url_permitted(&plugin.manifest.permissions, &parsed) {
            return Err(format!(
                "plugin '{plugin_id}' is not permitted to stream from {}",
                parsed.host_str().unwrap_or("unknown")
            ));
        }

        // Propagate user-approved self-signed TLS trust to libmpv per DESIGN.md §5.3 & §7.2.
        let allow_self_signed =
            self_signed_allowed(plugin_id, &plugin.manifest.permissions, storage, &parsed)
                .map_err(|e| e.to_string())?;
        let _ = self.engine.set_tls_verify(!allow_self_signed);

        let headers: Vec<(String, String)> = req.headers.into_iter().collect();
        #[cfg(target_os = "ios")]
        let now_playing_meta = (
            req.title.clone().unwrap_or_default(),
            req.subtitle.clone(),
            req.poster_url.clone(),
        );
        if !req.audio_only {
            host.set_viewport(WindowMode::Play, None);
        }
        self.engine
            .load_file(
                &req.url,
                Some(LoadOptions {
                    start_position: req.start_position,
                    title: req.title,
                    headers,
                    speed: req.speed,
                    audio_only: req.audio_only,
                    audio_track_id: req.audio_track_id,
                    subtitle_track_id: req.subtitle_track_id,
                }),
            )
            .map_err(|e| e.to_string())?;

        #[cfg(target_os = "ios")]
        {
            crate::ios_player::IosPlayerEngine::set_now_playing_meta(
                &now_playing_meta.0,
                now_playing_meta.1.as_deref(),
                now_playing_meta.2.as_deref(),
            );
        }

        for sub in &req.external_subtitles {
            if let Ok(sub_url) = Url::parse(&sub.url) {
                if is_url_permitted(&plugin.manifest.permissions, &sub_url) {
                    let _ = self.engine.add_external_sub(
                        &sub.url,
                        Some(&sub.title),
                        Some(&sub.language),
                        sub.selected,
                    );
                }
            }
        }
        Ok(())
    }

    pub fn stop_playback(&self, host: &dyn HostWindowBridge) -> Result<(), String> {
        host.set_viewport(WindowMode::Browse, None);
        host.set_window_controls_visible(true);
        if let Ok(mut mgr) = self.upscale.lock() {
            mgr.clear_source_geometry();
        }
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

    pub fn get_upscale_status(&self) -> UpscaleStatus {
        self.upscale.lock().map(|m| m.status()).unwrap_or_default()
    }

    pub fn plan_upscale_preset(
        &self,
        preset: UpscalePreset,
    ) -> Result<(UpscaleStatus, Vec<String>, bool), String> {
        Ok(self
            .upscale
            .lock()
            .map_err(|_| "upscale state lock poisoned".to_string())?
            .set_preset(preset))
    }

    pub fn plan_upscale_split_compare(
        &self,
        enabled: bool,
    ) -> Result<(UpscaleStatus, Vec<String>, bool), String> {
        Ok(self
            .upscale
            .lock()
            .map_err(|_| "upscale state lock poisoned".to_string())?
            .set_split_compare(enabled))
    }

    pub fn plan_downgrade_upscale(&self) -> Result<(UpscaleStatus, Vec<String>, bool), String> {
        let mut mgr = self
            .upscale
            .lock()
            .map_err(|_| "upscale state lock poisoned".to_string())?;
        let next = mgr.status().selected_preset.lighter_fallback();
        Ok(mgr.set_preset(next))
    }

    pub fn set_upscale_preset(&self, preset: UpscalePreset) -> Result<UpscaleStatus, String> {
        let (status, shaders, deband) = self.plan_upscale_preset(preset)?;
        Self::apply_upscale_chain_to(self.engine.as_ref(), &status, &shaders, deband)?;
        tracing::info!(
            selected = ?status.selected_preset,
            effective = ?status.effective_preset,
            auto_bypassed = status.auto_bypassed,
            shader_count = shaders.len(),
            deband,
            "applied GPU super-resolution preset"
        );
        Ok(status)
    }

    pub fn dismiss_upscale_overload(&self) -> UpscaleStatus {
        self.upscale
            .lock()
            .map(|mut m| m.dismiss_overload())
            .unwrap_or_default()
    }

    #[cfg_attr(not(desktop), allow(dead_code))]
    pub fn player_menu_context(&self, ui: PlayerMenuUiState) -> PlayerMenuContext {
        PlayerMenuContext {
            snapshot: self.engine.snapshot(),
            upscale: self.get_upscale_status(),
            ui,
            aspect_override: self
                .engine
                .get_property_string("video-aspect-override")
                .and_then(|v| v.trim().parse::<f64>().ok()),
        }
    }

    /// `aspect` is `None`/`"auto"` or a ratio such as `"16:9"` / `"2.35:1"` / `"1.85"`.
    pub fn set_aspect_override(&self, aspect: Option<&str>) -> Result<(), String> {
        let value = match aspect.map(str::trim) {
            None | Some("") | Some("auto") => None,
            Some(v) if is_valid_aspect(v) => Some(v),
            Some(v) => return Err(format!("invalid aspect ratio '{v}'")),
        };
        self.engine
            .set_aspect_override(value)
            .map_err(|e| e.to_string())
    }

    /// Loads a local subtitle file and selects it.
    pub fn add_subtitle_file(&self, path: &str) -> Result<(), String> {
        if !std::path::Path::new(path).is_file() {
            return Err(format!("subtitle file not found: {path}"));
        }
        self.engine
            .add_external_sub(path, None, None, true)
            .map_err(|e| e.to_string())
    }

    pub fn apply_upscale_chain_to(
        engine: &dyn PlayerController,
        status: &UpscaleStatus,
        shaders: &[String],
        deband: bool,
    ) -> Result<(), String> {
        engine.set_glsl_shaders(shaders).map_err(|e| e.to_string())?;
        engine.set_deband(deband).map_err(|e| e.to_string())?;
        engine
            .set_upscale_mode(status.effective_preset, status.split_compare)
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Routes an engine `HudEvent` through compositor & upscaling side-effects and returns
    /// zero or more events to forward to the frontend `Channel`.
    pub fn handle_engine_event(
        engine: &dyn PlayerController,
        upscale: &Mutex<UpscaleManager>,
        auto_fit_window: &AtomicBool,
        host: &dyn HostWindowBridge,
        event: HudEvent,
    ) -> Vec<HudEvent> {
        match &event {
            HudEvent::NativeWindowReady { window_id } => {
                tracing::info!(window_id = *window_id, "received libmpv window-id");
                host.attach_mpv_window(*window_id);
                return Vec::new();
            }
            HudEvent::VideoDimensionsChanged { dimensions } => {
                let dims = *dimensions;
                tracing::info!(
                    width = dims.width,
                    height = dims.height,
                    "resolved video display dimensions"
                );
                if host.current_mode() == WindowMode::Play
                    && auto_fit_window.load(Ordering::Relaxed)
                {
                    host.fit_window_to_video(dims);
                }
                let mut out = vec![event];
                // Query window height BEFORE locking `upscale` to avoid AB-BA deadlock with
                // `WindowEvent::Resized` on the UI thread (which locks `upscale` on resize).
                let vp_h = host.viewport_physical_height();
                let upscale_update = upscale.lock().ok().and_then(|mut mgr| {
                    let prev = mgr.status();
                    let (status, shaders, deband) = mgr.update_geometry(Some(dims.height), vp_h);
                    let chain_changed = prev.effective_preset != status.effective_preset
                        || prev.split_compare != status.split_compare;
                    let status_changed = prev != status;
                    (chain_changed || status_changed)
                        .then_some((status, shaders, deband, chain_changed))
                });
                if let Some((status, shaders, deband, chain_changed)) = upscale_update {
                    if chain_changed {
                        let _ = engine.set_glsl_shaders(&shaders);
                        let _ = engine.set_deband(deband);
                        let _ =
                            engine.set_upscale_mode(status.effective_preset, status.split_compare);
                    }
                    out.push(HudEvent::UpscaleStatusChanged { status });
                }
                return out;
            }
            HudEvent::FrameDropSample {
                delayed_frames,
                fps,
            } => {
                if let Ok(mut mgr) = upscale.lock() {
                    if let Some(status) =
                        mgr.record_frame_drops(Instant::now(), *delayed_frames, *fps)
                    {
                        tracing::warn!(
                            ?status.overload_alert,
                            "GPU upscaling circuit breaker tripped"
                        );
                        return vec![HudEvent::UpscaleStatusChanged { status }];
                    }
                }
                return Vec::new();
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
            HudEvent::PlaybackReady => {
                tracing::info!("libmpv reported playback-ready (vo-configured)");
            }
            _ => {}
        }
        vec![event]
    }
}

/// Stats overlay payload: engine diagnostics plus the upscale pipeline state.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackStatsReport {
    pub stats: PlaybackStats,
    pub upscale: UpscaleStatus,
}

/// Blocking stats read (≈20 one-shot property gets); call from a worker thread.
pub fn playback_stats_report(
    engine: &dyn PlayerController,
    upscale: UpscaleStatus,
) -> PlaybackStatsReport {
    PlaybackStatsReport {
        stats: engine.playback_stats(),
        upscale,
    }
}

fn is_valid_aspect(value: &str) -> bool {
    let parts: Vec<&str> = value.split(':').collect();
    let positive = |p: &str| p.parse::<f64>().is_ok_and(|v| v.is_finite() && v > 0.0);
    match parts.as_slice() {
        [single] => positive(single),
        [w, h] => positive(w) && positive(h),
        _ => false,
    }
}

/// Saves the current frame (with subtitles) as PNG into `dir` and returns the file path.
/// Blocks on libmpv while the image is encoded; call from a worker thread.
pub fn save_screenshot(
    engine: &dyn PlayerController,
    dir: &std::path::Path,
) -> Result<String, String> {
    let snap = engine.snapshot();
    if snap.path.is_none() {
        return Err("nothing is playing".to_string());
    }
    std::fs::create_dir_all(dir).map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
    let target = screenshot_path(dir, &snap.title, snap.position);
    let target_str = target.to_string_lossy().into_owned();
    engine
        .screenshot_to_file(&target_str)
        .map_err(|e| e.to_string())?;
    Ok(target_str)
}

/// `<dir>/<title> <hh-mm-ss>.png`, adding ` (n)` when the name is taken.
fn screenshot_path(dir: &std::path::Path, title: &str, position: f64) -> std::path::PathBuf {
    let cleaned: String = title
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    let mut stem = cleaned.trim().trim_start_matches('.').to_string();
    if stem.is_empty() {
        stem = "Zoet".to_string();
    }
    if stem.chars().count() > 80 {
        stem = stem.chars().take(80).collect();
    }
    let secs = position.max(0.0).floor() as u64;
    let stamp = format!(
        "{:02}-{:02}-{:02}",
        secs / 3600,
        (secs / 60) % 60,
        secs % 60
    );
    let mut candidate = dir.join(format!("{stem} {stamp}.png"));
    let mut n = 2;
    while candidate.exists() {
        candidate = dir.join(format!("{stem} {stamp} ({n}).png"));
        n += 1;
    }
    candidate
}

pub struct AppState {
    pub core: CommandCore,
    pub compositor: Arc<NativeCompositor>,
    pub plugins: Arc<PluginCatalog>,
    pub plugin_storage: Arc<PluginStorage>,
    pub plugin_proxy: Arc<PluginHttpProxy>,
    pub thumbnails: Arc<ThumbnailCache>,
    pub main_window_revealed: Arc<AtomicBool>,
    pub pending_open_file: Arc<Mutex<Option<String>>>,
    #[cfg_attr(not(desktop), allow(dead_code))]
    pub settings_ready: Arc<AtomicBool>,
    #[cfg_attr(not(desktop), allow(dead_code))]
    pub settings_open_requested: Arc<AtomicBool>,
    #[cfg_attr(not(desktop), allow(dead_code))]
    pub settings_prewarm_started: Arc<AtomicBool>,
    pub app_exiting: Arc<AtomicBool>,
    pub upscale_apply_gen: Arc<AtomicU64>,
    pub updater: Arc<UpdateManager>,
    pub account: Arc<crate::account::ZoetAccount>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformInfo {
    pub os: &'static str,
    pub arch: &'static str,
    pub libmpv_api: String,
    pub glass_material: GlassMaterial,
    pub startup_file: Option<String>,
    pub startup_upscale: Option<UpscalePreset>,
    pub startup_split_compare: bool,
}

#[tauri::command]
pub async fn get_platform_info(state: State<'_, AppState>) -> Result<PlatformInfo, String> {
    let (major, minor) = libmpv_api_version();
    let glass_material = state.compositor.glass_material();
    let pending_opened = state
        .pending_open_file
        .lock()
        .ok()
        .and_then(|mut g| g.take());
    let startup_file = pending_opened.or_else(|| state.core.startup_file.clone());
    tracing::info!(
        has_startup_file = startup_file.is_some(),
        ?glass_material,
        "IPC get_platform_info invoked"
    );
    Ok(PlatformInfo {
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        libmpv_api: format!("{major}.{minor}"),
        glass_material,
        startup_file,
        startup_upscale: state.core.startup_upscale,
        startup_split_compare: state.core.startup_split_compare,
    })
}

/// Reveals the hidden main window once the first frontend frame has painted, avoiding a cold-start
/// unstyled flash and activating Zoet cleanly in front of launchers like Raycast or Spotlight.
#[tauri::command]
pub async fn reveal_main_window(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let first_reveal = !state.main_window_revealed.swap(true, Ordering::AcqRel);
    compositor::activate_and_focus_window(&window);
    if first_reveal {
        let win_follow = window.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(120));
            compositor::activate_and_focus_window(&win_follow);
        });
        schedule_settings_prewarm(app);
    }
    Ok(())
}

#[tauri::command]
pub async fn get_default_media_handler_status() -> Result<DefaultMediaHandlerStatus, String> {
    Ok(default_handler::get_default_media_handler_status())
}

#[tauri::command]
pub async fn set_as_default_media_player() -> Result<DefaultMediaHandlerStatus, String> {
    default_handler::set_as_default_media_player()
}

/// Attaches the frontend Tauri `Channel` to receive throttled 12 Hz progress telemetry,
/// upscaling status updates, and discrete playback state transitions directly from `player-core`.
#[tauri::command]
pub async fn subscribe_player_events(
    window: WebviewWindow,
    state: State<'_, AppState>,
    channel: Channel<HudEvent>,
) -> Result<PlaybackSnapshot, String> {
    tracing::info!("IPC subscribe_player_events attached");
    let bridge = Arc::new(TauriWindowBridge::new(
        window.clone(),
        Arc::clone(&state.compositor),
    ));
    let engine = Arc::clone(&state.core.engine);
    let upscale = Arc::clone(&state.core.upscale);
    let auto_fit_window = Arc::clone(&state.core.auto_fit_window);

    state.core.engine.set_hud_sink(Arc::new(move |event| {
        for forward in CommandCore::handle_engine_event(
            engine.as_ref(),
            &upscale,
            &auto_fit_window,
            bridge.as_ref(),
            event,
        ) {
            let _ = channel.send(forward);
        }
    }));

    // Wire the 0.1 Hz plugin progress gateway (bypassed on pause, seek, eof) to Tauri events.
    let win_for_plugin = window;
    state
        .core
        .engine
        .set_plugin_progress_sink(Arc::new(move |progress| {
            let _ = win_for_plugin.emit("zoet://plugin-progress", progress);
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

#[tauri::command]
pub async fn sync_hud_glass_surfaces(
    window: WebviewWindow,
    state: State<'_, AppState>,
    surfaces: Vec<HudGlassSurface>,
) -> Result<(), String> {
    state.compositor.sync_hud_glass_surfaces(&window, surfaces);
    Ok(())
}

#[cfg(desktop)]
fn ensure_settings_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(existing) = app.get_webview_window("settings") {
        return Ok(existing);
    }

    let mut builder = WebviewWindowBuilder::new(
        app,
        "settings",
        WebviewUrl::App("index.html?window=settings".into()),
    )
    .title("Settings")
    .inner_size(580.0, 660.0)
    .min_inner_size(500.0, 480.0)
    .resizable(true)
    .visible(false)
    .focused(false)
    .center()
    .theme(Some(Theme::Dark))
    .transparent(true);

    #[cfg(target_os = "macos")]
    {
        builder = builder
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true);
    }

    #[cfg(target_os = "windows")]
    {
        // SettingsWindow renders its own frameless header; strip the Win32 bar to avoid double chrome.
        builder = builder.decorations(false);
    }

    let win = builder.build().map_err(|e| e.to_string())?;
    crate::compositor::apply_native_window_chrome(&win);

    // Hide instead of destroying on close so reopening Settings is instantaneous and flicker-free.
    let app_for_close = app.clone();
    let win_for_close = win.clone();
    win.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            let exiting = app_for_close
                .try_state::<AppState>()
                .map(|s| s.app_exiting.load(Ordering::Acquire))
                .unwrap_or(false);
            if exiting {
                return;
            }
            api.prevent_close();
            if let Some(state) = app_for_close.try_state::<AppState>() {
                state.settings_open_requested.store(false, Ordering::Release);
            }
            let main_win = app_for_close.get_webview_window("main");
            crate::compositor::dismiss_auxiliary_window(&win_for_close, main_win.as_ref());
        }
    });

    Ok(win)
}

#[cfg(desktop)]
fn present_settings_now(app: &AppHandle, win: &WebviewWindow) {
    if let Some(state) = app.try_state::<AppState>() {
        state.settings_open_requested.store(false, Ordering::Release);
    }
    let _ = win.emit("zoet://settings-shown", ());
    let main_win = app.get_webview_window("main");
    crate::compositor::present_auxiliary_window(win, main_win.as_ref());
}

/// Silently pre-warms the hidden Settings WebView shortly after startup so the very first
/// click on Settings glides open immediately with zero WebView boot lag.
#[cfg_attr(not(desktop), allow(dead_code))]
pub fn schedule_settings_prewarm(app: AppHandle) {
    #[cfg(not(desktop))]
    {
        let _ = app;
    }
    #[cfg(desktop)]
    {
        let Some(state) = app.try_state::<AppState>() else {
            return;
        };
        if state.settings_prewarm_started.swap(true, Ordering::AcqRel) {
            return;
        }
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(220));
            let exiting = app
                .try_state::<AppState>()
                .map(|s| s.app_exiting.load(Ordering::Acquire))
                .unwrap_or(true);
            if exiting || app.get_webview_window("settings").is_some() {
                return;
            }
            let app_main = app.clone();
            let _ = app.run_on_main_thread(move || {
                let _ = ensure_settings_window(&app_main);
            });
        });
    }
}

/// Signals from the Settings frontend that its first frame has painted and theme/glass are ready.
#[tauri::command]
pub async fn reveal_settings_window(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<(), String> {
    #[cfg(not(desktop))]
    {
        let _ = (app, window, state);
        return Ok(());
    }
    #[cfg(desktop)]
    {
        state.settings_ready.store(true, Ordering::Release);
        if state.settings_open_requested.swap(false, Ordering::AcqRel) {
            present_settings_now(&app, &window);
        }
        Ok(())
    }
}

/// Opens (or focuses) the dedicated Settings window on desktop platforms.
#[tauri::command]
pub async fn open_settings_window(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    #[cfg(not(desktop))]
    {
        let _ = (app, state);
        return Ok(());
    }
    #[cfg(desktop)]
    {
        let win = ensure_settings_window(&app)?;
        if state.settings_ready.load(Ordering::Acquire) {
            present_settings_now(&app, &win);
            return Ok(());
        }

        // First-frame paint is still in flight (rare early click): wait for `reveal_settings_window`
        // with a short safety fallback so the window never flashes unstyled or stalls hidden.
        state.settings_open_requested.store(true, Ordering::Release);
        let app_fallback = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(260));
            let Some(st) = app_fallback.try_state::<AppState>() else {
                return;
            };
            if st.settings_open_requested.swap(false, Ordering::AcqRel) {
                st.settings_ready.store(true, Ordering::Release);
                if let Some(w) = app_fallback.get_webview_window("settings") {
                    present_settings_now(&app_fallback, &w);
                }
            }
        });
        Ok(())
    }
}

#[tauri::command]
pub async fn set_auto_fit_window(state: State<'_, AppState>, enabled: bool) -> Result<(), String> {
    state.core.auto_fit_window.store(enabled, Ordering::Relaxed);
    Ok(())
}

/// Broadcasts updated app settings across every open window.
#[tauri::command]
pub async fn broadcast_app_settings(app: AppHandle, settings: Value) -> Result<(), String> {
    let _ = app.emit("zoet://settings-changed", settings);
    Ok(())
}

/// Extracts (or serves from disk cache) a preview thumbnail for a local media file
/// strictly on a blocking worker thread so the UI main thread and cold start stay unblocked.
#[tauri::command]
pub async fn get_media_thumbnail(
    state: State<'_, AppState>,
    path: String,
) -> Result<Option<String>, String> {
    let media_path = std::path::PathBuf::from(&path);
    if !media_path.is_file() {
        return Ok(None);
    }
    let cache = Arc::clone(&state.thumbnails);
    tauri::async_runtime::spawn_blocking(move || {
        match cache.get_or_generate_data_uri(&media_path) {
            Ok(uri) => Ok(Some(uri)),
            Err(err) => {
                tracing::debug!(error = %err, "thumbnail extraction skipped");
                Ok(None)
            }
        }
    })
    .await
    .map_err(|e| format!("thumbnail worker join error: {e}"))?
}

// ---------- GPU Super-Resolution Commands ----------

/// Applies the latest planned upscale shader chain on a blocking worker thread so rapid
/// preset toggles coalesce (skipping superseded compilations) and IPC returns immediately.
fn dispatch_upscale_apply(
    state: &AppState,
    status: UpscaleStatus,
    shaders: Vec<String>,
    deband: bool,
) -> UpscaleStatus {
    let gen = state.upscale_apply_gen.fetch_add(1, Ordering::AcqRel) + 1;
    let gen_ref = Arc::clone(&state.upscale_apply_gen);
    let engine = Arc::clone(&state.core.engine);
    let status_bg = status.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if gen_ref.load(Ordering::Acquire) != gen {
            return;
        }
        if let Err(err) =
            CommandCore::apply_upscale_chain_to(engine.as_ref(), &status_bg, &shaders, deband)
        {
            tracing::warn!(error = %err, "failed to apply GPU super-resolution chain");
            return;
        }
        tracing::info!(
            selected = ?status_bg.selected_preset,
            effective = ?status_bg.effective_preset,
            auto_bypassed = status_bg.auto_bypassed,
            shader_count = shaders.len(),
            deband,
            "applied GPU super-resolution preset"
        );
    });
    status
}

#[tauri::command]
pub async fn get_upscale_status(state: State<'_, AppState>) -> Result<UpscaleStatus, String> {
    Ok(state.core.get_upscale_status())
}

#[tauri::command]
pub async fn set_upscale_preset(
    state: State<'_, AppState>,
    preset: UpscalePreset,
) -> Result<UpscaleStatus, String> {
    let (status, shaders, deband) = state.core.plan_upscale_preset(preset)?;
    Ok(dispatch_upscale_apply(&state, status, shaders, deband))
}

#[tauri::command]
pub async fn set_upscale_split_compare(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<UpscaleStatus, String> {
    let (status, shaders, deband) = state.core.plan_upscale_split_compare(enabled)?;
    Ok(dispatch_upscale_apply(&state, status, shaders, deband))
}

#[tauri::command]
pub async fn downgrade_upscale(state: State<'_, AppState>) -> Result<UpscaleStatus, String> {
    let (status, shaders, deband) = state.core.plan_downgrade_upscale()?;
    Ok(dispatch_upscale_apply(&state, status, shaders, deband))
}

#[tauri::command]
pub async fn dismiss_upscale_overload(state: State<'_, AppState>) -> Result<UpscaleStatus, String> {
    Ok(state.core.dismiss_upscale_overload())
}

// ---------- Player Context Menu, Stats & Tools ----------

/// Pops up the native Play Mode context menu at the cursor. Blocks (off the UI thread) until
/// the menu closes; the chosen item arrives as a `zoet://player-menu-action` event.
#[tauri::command]
pub async fn show_player_context_menu(
    window: WebviewWindow,
    state: State<'_, AppState>,
    ui: PlayerMenuUiState,
) -> Result<(), String> {
    #[cfg(desktop)]
    {
        let nodes = player_menu::build_player_menu(&state.core.player_menu_context(ui));
        let menu =
            player_menu::to_tauri_menu(window.app_handle(), &nodes).map_err(|e| e.to_string())?;
        window.popup_menu(&menu).map_err(|e| e.to_string())
    }
    #[cfg(not(desktop))]
    {
        let _ = (window, state, ui);
        Ok(())
    }
}

/// One-shot diagnostics for the stats overlay; polled (~1 Hz) only while it is open.
#[tauri::command]
pub async fn get_playback_stats(state: State<'_, AppState>) -> Result<PlaybackStatsReport, String> {
    let engine = Arc::clone(&state.core.engine);
    let upscale = state.core.get_upscale_status();
    tauri::async_runtime::spawn_blocking(move || playback_stats_report(engine.as_ref(), upscale))
        .await
        .map_err(|e| format!("stats worker join error: {e}"))
}

#[tauri::command]
pub async fn take_screenshot(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let paths = window.path();
    let dir = paths
        .picture_dir()
        .or_else(|_| paths.download_dir())
        .or_else(|_| paths.home_dir())
        .map_err(|e| format!("no screenshot directory: {e}"))?;
    let engine = Arc::clone(&state.core.engine);
    tauri::async_runtime::spawn_blocking(move || save_screenshot(engine.as_ref(), &dir))
        .await
        .map_err(|e| format!("screenshot worker join error: {e}"))?
}

#[tauri::command]
pub async fn add_subtitle_file(state: State<'_, AppState>, path: String) -> Result<(), String> {
    state.core.add_subtitle_file(&path)
}

#[tauri::command]
pub async fn set_sub_delay(state: State<'_, AppState>, seconds: f64) -> Result<(), String> {
    state
        .core
        .engine
        .set_sub_delay(seconds)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_audio_delay(state: State<'_, AppState>, seconds: f64) -> Result<(), String> {
    state
        .core
        .engine
        .set_audio_delay(seconds)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn add_audio_delay(state: State<'_, AppState>, delta: f64) -> Result<(), String> {
    state
        .core
        .engine
        .add_audio_delay(delta)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_aspect_override(
    state: State<'_, AppState>,
    aspect: Option<String>,
) -> Result<(), String> {
    state.core.set_aspect_override(aspect.as_deref())
}

/// Writes plain text to the system clipboard. Menu-triggered copies have no web user
/// activation, so `navigator.clipboard` is not reliable inside WKWebView.
#[tauri::command]
pub async fn copy_text_to_clipboard(window: WebviewWindow, text: String) -> Result<(), String> {
    crate::clipboard::write_text(&window, text)
}

// ---------- Source-Agnostic Plugin Runtime Commands ----------

#[tauri::command]
pub async fn list_plugins(state: State<'_, AppState>) -> Result<Vec<PluginDescriptor>, String> {
    let disabled = state
        .plugin_storage
        .list_disabled_plugins()
        .map_err(|e| e.to_string())?;
    Ok(state.plugins.list_with_state(&disabled))
}

#[tauri::command]
pub async fn list_plugin_load_errors(
    state: State<'_, AppState>,
) -> Result<Vec<PluginLoadError>, String> {
    Ok(state.plugins.load_errors().to_vec())
}

#[tauri::command]
pub async fn set_plugin_enabled(
    app: AppHandle,
    state: State<'_, AppState>,
    plugin_id: String,
    enabled: bool,
) -> Result<Vec<PluginDescriptor>, String> {
    if state.plugins.get(&plugin_id).is_none() {
        return Err(format!("plugin '{plugin_id}' not found"));
    }
    state
        .plugin_storage
        .set_plugin_enabled(&plugin_id, enabled)
        .map_err(|e| e.to_string())?;
    let disabled = state
        .plugin_storage
        .list_disabled_plugins()
        .map_err(|e| e.to_string())?;
    let list = state.plugins.list_with_state(&disabled);
    let _ = app.emit("zoet://plugins-changed", &list);
    Ok(list)
}

#[tauri::command]
pub async fn clear_plugin_data(
    app: AppHandle,
    state: State<'_, AppState>,
    plugin_id: String,
) -> Result<(), String> {
    if state.plugins.get(&plugin_id).is_none() {
        return Err(format!("plugin '{plugin_id}' not found"));
    }
    state
        .plugin_storage
        .clear_plugin(&plugin_id)
        .map_err(|e| e.to_string())?;
    let _ = app.emit("zoet://plugin-data-cleared", &plugin_id);
    Ok(())
}

#[tauri::command]
pub async fn plugin_http_fetch(
    state: State<'_, AppState>,
    plugin_id: String,
    request: HttpProxyRequest,
) -> Result<HttpProxyResponse, String> {
    let plugin = state
        .plugins
        .get(&plugin_id)
        .ok_or_else(|| format!("plugin '{plugin_id}' not found"))?;
    ensure_plugin_enabled(&state.plugin_storage, &plugin_id)?;
    state
        .plugin_proxy
        .fetch(
            &plugin_id,
            &plugin.manifest.permissions,
            &state.plugin_storage,
            request,
        )
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn plugin_set_trusted_origin(
    state: State<'_, AppState>,
    plugin_id: String,
    origin: String,
    trusted: bool,
) -> Result<(), String> {
    let plugin = state
        .plugins
        .get(&plugin_id)
        .ok_or_else(|| format!("plugin '{plugin_id}' not found"))?;
    ensure_plugin_enabled(&state.plugin_storage, &plugin_id)?;
    if !plugin.manifest.permissions.allow_self_signed_tls {
        return Err(format!(
            "plugin '{plugin_id}' did not declare 'allowSelfSignedTls' permission"
        ));
    }
    state
        .plugin_storage
        .set_trusted_origin(&plugin_id, &origin, trusted)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn plugin_list_trusted_origins(
    state: State<'_, AppState>,
    plugin_id: String,
) -> Result<Vec<String>, String> {
    ensure_plugin_enabled(&state.plugin_storage, &plugin_id)?;
    state
        .plugin_storage
        .list_trusted_origins(&plugin_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn plugin_storage_get(
    state: State<'_, AppState>,
    plugin_id: String,
    key: String,
) -> Result<Option<Value>, String> {
    ensure_storage_permission(&state.plugins, &state.plugin_storage, &plugin_id)?;
    state
        .plugin_storage
        .kv_get(&plugin_id, &key)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn plugin_storage_set(
    state: State<'_, AppState>,
    plugin_id: String,
    key: String,
    value: Value,
) -> Result<(), String> {
    ensure_storage_permission(&state.plugins, &state.plugin_storage, &plugin_id)?;
    state
        .plugin_storage
        .kv_set(&plugin_id, &key, &value)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn plugin_storage_delete(
    state: State<'_, AppState>,
    plugin_id: String,
    key: String,
) -> Result<(), String> {
    ensure_storage_permission(&state.plugins, &state.plugin_storage, &plugin_id)?;
    state
        .plugin_storage
        .kv_delete(&plugin_id, &key)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn plugin_secret_get(
    state: State<'_, AppState>,
    plugin_id: String,
    key: String,
) -> Result<Option<String>, String> {
    ensure_storage_permission(&state.plugins, &state.plugin_storage, &plugin_id)?;
    state
        .plugin_storage
        .secret_get(&plugin_id, &key)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn plugin_secret_set(
    state: State<'_, AppState>,
    plugin_id: String,
    key: String,
    value: String,
) -> Result<(), String> {
    ensure_storage_permission(&state.plugins, &state.plugin_storage, &plugin_id)?;
    state
        .plugin_storage
        .secret_set(&plugin_id, &key, &value)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn plugin_secret_delete(
    state: State<'_, AppState>,
    plugin_id: String,
    key: String,
) -> Result<(), String> {
    ensure_storage_permission(&state.plugins, &state.plugin_storage, &plugin_id)?;
    state
        .plugin_storage
        .secret_delete(&plugin_id, &key)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn plugin_play_media(
    window: WebviewWindow,
    state: State<'_, AppState>,
    plugin_id: String,
    request: PluginPlayRequest,
) -> Result<(), String> {
    let bridge = TauriWindowBridge::new(window, Arc::clone(&state.compositor));
    state.core.open_plugin_media(
        &bridge,
        &state.plugins,
        &state.plugin_storage,
        &plugin_id,
        request,
    )
}

#[tauri::command]
pub async fn plugin_hub_set_summary(
    app: AppHandle,
    state: State<'_, AppState>,
    plugin_id: String,
    summary: Value,
) -> Result<(), String> {
    if state.plugins.get(&plugin_id).is_none() {
        return Err(format!("plugin '{plugin_id}' not found"));
    }
    ensure_plugin_enabled(&state.plugin_storage, &plugin_id)?;
    state
        .plugin_storage
        .hub_summary_set(&plugin_id, &summary)
        .map_err(|e| e.to_string())?;
    let _ = app.emit(
        "zoet://hub-summary-updated",
        serde_json::json!({ "pluginId": plugin_id, "summary": summary }),
    );
    Ok(())
}

#[tauri::command]
pub async fn list_plugin_hub_summaries(
    state: State<'_, AppState>,
) -> Result<HashMap<String, Value>, String> {
    let disabled = state
        .plugin_storage
        .list_disabled_plugins()
        .map_err(|e| e.to_string())?;
    let mut all = state
        .plugin_storage
        .hub_summary_list_all()
        .map_err(|e| e.to_string())?;
    all.retain(|id, _| !disabled.contains(id) && state.plugins.get(id).is_some());
    Ok(all)
}

// ---------- iOS Native Player & Device Controls ----------

#[tauri::command]
pub async fn ios_start_pip() -> Result<(), String> {
    #[cfg(target_os = "ios")]
    crate::ios_player::IosPlayerEngine::start_pip();
    Ok(())
}

#[tauri::command]
pub async fn ios_show_airplay() -> Result<(), String> {
    #[cfg(target_os = "ios")]
    crate::ios_player::IosPlayerEngine::show_airplay();
    Ok(())
}

#[tauri::command]
pub async fn ios_set_orientation(mode: String) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    crate::ios_player::IosPlayerEngine::set_orientation(&mode);
    #[cfg(not(target_os = "ios"))]
    let _ = mode;
    Ok(())
}

#[tauri::command]
pub async fn ios_set_brightness(value: f64) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    crate::ios_player::IosPlayerEngine::set_brightness(value);
    #[cfg(not(target_os = "ios"))]
    let _ = value;
    Ok(())
}

#[tauri::command]
pub async fn ios_get_brightness() -> Result<f64, String> {
    #[cfg(target_os = "ios")]
    {
        Ok(crate::ios_player::IosPlayerEngine::get_brightness())
    }
    #[cfg(not(target_os = "ios"))]
    {
        Ok(0.5)
    }
}

#[tauri::command]
pub async fn ios_set_video_gravity(mode: String) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    crate::ios_player::IosPlayerEngine::set_video_gravity(&mode);
    #[cfg(not(target_os = "ios"))]
    let _ = mode;
    Ok(())
}

#[tauri::command]
pub async fn ios_haptic(style: String) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    crate::ios_player::IosPlayerEngine::haptic(&style);
    #[cfg(not(target_os = "ios"))]
    let _ = style;
    Ok(())
}

#[tauri::command]
pub async fn ios_set_now_playing_meta(
    title: String,
    subtitle: Option<String>,
    artwork_url: Option<String>,
) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    crate::ios_player::IosPlayerEngine::set_now_playing_meta(
        &title,
        subtitle.as_deref(),
        artwork_url.as_deref(),
    );
    #[cfg(not(target_os = "ios"))]
    let _ = (title, subtitle, artwork_url);
    Ok(())
}

// ---------- Seamless Auto-Update ----------

#[tauri::command]
pub fn updater_get_status(state: State<'_, AppState>) -> UpdateStatus {
    state.updater.status()
}

#[tauri::command]
pub async fn updater_check_now(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<UpdateStatus, String> {
    let mgr = Arc::clone(&state.updater);
    tauri::async_runtime::spawn_blocking(move || mgr.check_manual(&app))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn updater_download_update(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<UpdateStatus, String> {
    state.updater.start_download(app)
}

#[tauri::command]
pub fn updater_take_handoff(state: State<'_, AppState>) -> Option<UpdateHandoffPayload> {
    state.updater.take_startup_handoff()
}

#[tauri::command]
pub fn updater_request_restart(app: AppHandle) {
    let _ = app.emit_to("main", "zoet://updater-request-restart", ());
}

#[tauri::command]
pub async fn updater_commit_restart(
    app: AppHandle,
    state: State<'_, AppState>,
    app_state: Value,
) -> Result<(), String> {
    state.app_exiting.store(true, Ordering::Release);

    // 1. Capture native window geometry before shutdown.
    let window_geom = updater::capture_window_geometry(&app);

    // 2. Close auxiliary settings window if open.
    if let Some(settings_win) = app.get_webview_window("settings") {
        let _ = settings_win.destroy();
    }

    // 3. Cleanly stop/shutdown libmpv, checkpoint SQLite WAL, write handoff, and spawn helper.
    let engine = Arc::clone(&state.core.engine);
    let plugin_storage = Arc::clone(&state.plugin_storage);
    let mgr = Arc::clone(&state.updater);
    let app_for_commit = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _ = engine.stop();
        engine.shutdown();
        let _ = plugin_storage.checkpoint();
        mgr.commit_restart(&app_for_commit, app_state, window_geom)
    })
    .await
    .map_err(|e| e.to_string())??;

    // 4. Exit cleanly so the detached helper applies the update and relaunches Zoet.
    app.exit(0);
    Ok(())
}

/// Opens a trusted https:// release URL in the system browser when in-place self-update
/// is unavailable (e.g. DMG mount or unbundled dev build).
#[tauri::command]
pub async fn open_external_url(url: String) -> Result<(), String> {
    let parsed = Url::parse(url.trim()).map_err(|e| format!("invalid URL: {e}"))?;
    if parsed.scheme() != "https" {
        return Err("only https:// URLs may be opened externally".to_string());
    }
    let normalized = parsed.as_str().to_string();
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("/usr/bin/open")
            .arg(&normalized)
            .spawn()
            .map_err(|e| format!("open URL failed: {e}"))?;
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &normalized])
            .spawn()
            .map_err(|e| format!("open URL failed: {e}"))?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&normalized)
            .spawn()
            .map_err(|e| format!("open URL failed: {e}"))?;
    }
    #[cfg(target_os = "ios")]
    {
        let _ = normalized;
    }
    Ok(())
}

fn ensure_plugin_enabled(storage: &PluginStorage, plugin_id: &str) -> Result<(), String> {
    if !storage
        .is_plugin_enabled(plugin_id)
        .map_err(|e| e.to_string())?
    {
        return Err(format!("plugin '{plugin_id}' is disabled"));
    }
    Ok(())
}

fn ensure_storage_permission(
    catalog: &PluginCatalog,
    storage: &PluginStorage,
    plugin_id: &str,
) -> Result<(), String> {
    let plugin = catalog
        .get(plugin_id)
        .ok_or_else(|| format!("plugin '{plugin_id}' not found"))?;
    ensure_plugin_enabled(storage, plugin_id)?;
    if !plugin.manifest.permissions.storage {
        return Err(format!("plugin '{plugin_id}' lacks 'storage' permission"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use zoet_player_core::{HudEventSink, PlayerError, PluginProgressSink, Result as CoreResult};

    #[derive(Default)]
    struct FakePlayer {
        snapshot: Mutex<PlaybackSnapshot>,
        loaded: Mutex<Vec<String>>,
        loaded_options: Mutex<Vec<Option<LoadOptions>>>,
        stopped_count: Mutex<usize>,
        fail_load: Mutex<bool>,
        shaders_applied: Mutex<Vec<Vec<String>>>,
        deband_applied: Mutex<Vec<bool>>,
        tls_verify_applied: Mutex<Vec<bool>>,
        aspect_applied: Mutex<Vec<Option<String>>>,
        properties: Mutex<HashMap<String, String>>,
        subs_added: Mutex<Vec<(String, bool)>>,
    }

    impl PlayerController for FakePlayer {
        fn set_hud_sink(&self, _sink: HudEventSink) {}
        fn set_plugin_progress_sink(&self, _sink: PluginProgressSink) {}
        fn snapshot(&self) -> PlaybackSnapshot {
            self.snapshot.lock().unwrap().clone()
        }
        fn load_file(&self, path_or_url: &str, options: Option<LoadOptions>) -> CoreResult<()> {
            if *self.fail_load.lock().unwrap() {
                return Err(PlayerError::InvalidArgument("bad path".into()));
            }
            self.loaded.lock().unwrap().push(path_or_url.to_string());
            self.loaded_options.lock().unwrap().push(options);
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
            url_or_path: &str,
            _title: Option<&str>,
            _lang: Option<&str>,
            select: bool,
        ) -> CoreResult<()> {
            self.subs_added
                .lock()
                .unwrap()
                .push((url_or_path.to_string(), select));
            Ok(())
        }
        fn set_audio_track(&self, _id: Option<i64>) -> CoreResult<()> {
            Ok(())
        }
        fn cycle_audio_track(&self, _forward: bool) -> CoreResult<()> {
            Ok(())
        }
        fn set_audio_delay(&self, _delay_seconds: f64) -> CoreResult<()> {
            Ok(())
        }
        fn add_audio_delay(&self, _delta_seconds: f64) -> CoreResult<()> {
            Ok(())
        }
        fn set_aspect_override(&self, aspect: Option<&str>) -> CoreResult<()> {
            self.aspect_applied
                .lock()
                .unwrap()
                .push(aspect.map(str::to_string));
            Ok(())
        }
        fn screenshot_to_file(&self, path: &str) -> CoreResult<()> {
            std::fs::write(path, b"png").map_err(|e| PlayerError::InvalidArgument(e.to_string()))
        }
        fn get_property_string(&self, name: &str) -> Option<String> {
            self.properties.lock().unwrap().get(name).cloned()
        }
        fn set_glsl_shaders(&self, shader_paths: &[String]) -> CoreResult<()> {
            self.shaders_applied
                .lock()
                .unwrap()
                .push(shader_paths.to_vec());
            Ok(())
        }
        fn set_deband(&self, enabled: bool) -> CoreResult<()> {
            self.deband_applied.lock().unwrap().push(enabled);
            Ok(())
        }
        fn set_tls_verify(&self, verify: bool) -> CoreResult<()> {
            self.tls_verify_applied.lock().unwrap().push(verify);
            Ok(())
        }
        fn shutdown(&self) {}
    }

    #[derive(Default)]
    struct FakeWindowBridge {
        mode: Mutex<WindowMode>,
        viewport_height: Mutex<Option<u32>>,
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
        fn viewport_physical_height(&self) -> Option<u32> {
            *self.viewport_height.lock().unwrap()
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

    fn make_core(player: Arc<FakePlayer>) -> CommandCore {
        let shader_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../assets/shaders");
        CommandCore {
            engine: player,
            upscale: Arc::new(Mutex::new(UpscaleManager::new(shader_dir))),
            auto_fit_window: Arc::new(AtomicBool::new(false)),
            startup_file: None,
            startup_upscale: None,
            startup_split_compare: false,
        }
    }

    #[test]
    fn open_and_stop_media_coordinate_viewport_chrome_and_player_lifecycle() {
        let player = Arc::new(FakePlayer::default());
        let core = make_core(player.clone());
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
        let core = make_core(player.clone());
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

        let dims = VideoDimensions {
            width: 1920,
            height: 1080,
        };
        let forwarded = CommandCore::handle_engine_event(
            player.as_ref(),
            &core.upscale,
            &core.auto_fit_window,
            &host,
            HudEvent::VideoDimensionsChanged { dimensions: dims },
        );
        assert!(!forwarded.is_empty());
        assert!(host.fitted_dims.lock().unwrap().is_empty());

        // With auto_fit_window disabled (default), entering Play Mode never jumps/resizes the window.
        core.set_window_mode(&host, WindowMode::Play, None).unwrap();
        CommandCore::handle_engine_event(
            player.as_ref(),
            &core.upscale,
            &core.auto_fit_window,
            &host,
            HudEvent::VideoDimensionsChanged { dimensions: dims },
        );
        assert!(host.fitted_dims.lock().unwrap().is_empty());

        // When the user opts in via Settings, Play Mode fits to video while MiniPlayer stays suppressed.
        core.auto_fit_window.store(true, Ordering::Relaxed);
        CommandCore::handle_engine_event(
            player.as_ref(),
            &core.upscale,
            &core.auto_fit_window,
            &host,
            HudEvent::VideoDimensionsChanged { dimensions: dims },
        );
        assert_eq!(host.fitted_dims.lock().unwrap().as_slice(), &[dims]);
    }

    #[test]
    fn native_window_ready_attaches_compositor_and_is_not_forwarded_to_js() {
        let player = Arc::new(FakePlayer::default());
        let core = make_core(player.clone());
        let host = FakeWindowBridge::default();
        let forwarded = CommandCore::handle_engine_event(
            player.as_ref(),
            &core.upscale,
            &core.auto_fit_window,
            &host,
            HudEvent::NativeWindowReady { window_id: 999_001 },
        );
        assert!(forwarded.is_empty());
        assert_eq!(
            host.attached_mpv_windows.lock().unwrap().as_slice(),
            &[999_001]
        );
    }

    #[test]
    fn upscale_presets_apply_shaders_deband_and_auto_bypass_for_native_4k() {
        let player = Arc::new(FakePlayer::default());
        let core = make_core(player.clone());
        let host = FakeWindowBridge::default();
        *host.viewport_height.lock().unwrap() = Some(2160);

        let st = core
            .set_upscale_preset(UpscalePreset::AnimeDenoise)
            .unwrap();
        assert_eq!(st.effective_preset, UpscalePreset::AnimeDenoise);
        assert!(!player
            .shaders_applied
            .lock()
            .unwrap()
            .last()
            .unwrap()
            .is_empty());
        assert!(*player.deband_applied.lock().unwrap().last().unwrap());

        // Native 4K video automatically bypasses upscaling shaders while remembering selection.
        let events = CommandCore::handle_engine_event(
            player.as_ref(),
            &core.upscale,
            &core.auto_fit_window,
            &host,
            HudEvent::VideoDimensionsChanged {
                dimensions: VideoDimensions {
                    width: 3840,
                    height: 2160,
                },
            },
        );
        assert!(events.iter().any(|e| matches!(
            e,
            HudEvent::UpscaleStatusChanged { status }
                if status.auto_bypassed
                    && status.selected_preset == UpscalePreset::AnimeDenoise
                    && status.effective_preset == UpscalePreset::Off
        )));
        assert!(player
            .shaders_applied
            .lock()
            .unwrap()
            .last()
            .unwrap()
            .is_empty());
    }

    #[test]
    fn scale_window_and_error_propagation_behave_safely() {
        let player = Arc::new(FakePlayer::default());
        let core = make_core(player.clone());
        let host = FakeWindowBridge::default();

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

    #[test]
    fn audio_only_plugin_media_keeps_browse_viewport_and_forwards_load_options() {
        let player = Arc::new(FakePlayer::default());
        let core = make_core(player.clone());
        let host = FakeWindowBridge::default();
        let plugins_dir =
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../plugins/official");
        let catalog = PluginCatalog::load_from_sources(
            &[zoet_plugin_runtime::PluginSearchDir {
                path: plugins_dir,
                source: zoet_plugin_runtime::PluginSource::Official,
            }],
            "0.1.0",
        );
        let storage = PluginStorage::open_in_memory().unwrap();

        core.open_plugin_media(
            &host,
            &catalog,
            &storage,
            "media.emby",
            PluginPlayRequest {
                url: "https://cdn.example.com/episode.mp3".into(),
                headers: HashMap::new(),
                title: Some("Episode 1".into()),
                subtitle: None,
                poster_url: None,
                start_position: Some(120.0),
                speed: Some(1.5),
                audio_only: true,
                audio_track_id: Some(2),
                subtitle_track_id: Some(0),
                external_subtitles: Vec::new(),
            },
        )
        .unwrap();

        assert_eq!(host.current_mode(), WindowMode::Browse);
        let opts = player
            .loaded_options
            .lock()
            .unwrap()
            .last()
            .cloned()
            .flatten()
            .expect("load options should be forwarded");
        assert!(opts.audio_only);
        assert_eq!(opts.speed, Some(1.5));
        assert_eq!(opts.audio_track_id, Some(2));
        assert_eq!(opts.subtitle_track_id, Some(0));
    }

    #[test]
    fn stats_report_and_menu_context_read_engine_properties_and_upscale_state() {
        let player = Arc::new(FakePlayer::default());
        player.properties.lock().unwrap().extend([
            ("video-aspect-override".to_string(), "1.777778".to_string()),
            ("hwdec-current".to_string(), "videotoolbox".to_string()),
            ("container-fps".to_string(), "23.976024".to_string()),
        ]);
        player.snapshot.lock().unwrap().path = Some("/videos/clip.mkv".into());
        let core = make_core(player.clone());
        core.set_upscale_preset(UpscalePreset::AnimeClean).unwrap();

        let report = playback_stats_report(player.as_ref(), core.get_upscale_status());
        assert_eq!(report.stats.hwdec.as_deref(), Some("videotoolbox"));
        assert_eq!(report.stats.container_fps, Some(23.976024));
        assert_eq!(report.upscale.selected_preset, UpscalePreset::AnimeClean);
        let json = serde_json::to_value(&report).unwrap();
        assert_eq!(json["stats"]["hwdec"], "videotoolbox");
        assert_eq!(json["upscale"]["selectedPreset"], "animeClean");

        let ctx = core.player_menu_context(PlayerMenuUiState {
            stats_visible: true,
            ..PlayerMenuUiState::default()
        });
        assert!((ctx.aspect_override.unwrap() - 16.0 / 9.0).abs() < 1e-3);
        assert!(ctx.ui.stats_visible);
        assert_eq!(ctx.upscale.selected_preset, UpscalePreset::AnimeClean);
    }

    #[test]
    fn aspect_override_validation_and_subtitle_file_loading() {
        let player = Arc::new(FakePlayer::default());
        let core = make_core(player.clone());

        core.set_aspect_override(Some("16:9")).unwrap();
        core.set_aspect_override(Some("2.35:1")).unwrap();
        core.set_aspect_override(Some("1.85")).unwrap();
        core.set_aspect_override(Some("auto")).unwrap();
        core.set_aspect_override(None).unwrap();
        assert!(core.set_aspect_override(Some("16:9; quit")).is_err());
        assert!(core.set_aspect_override(Some("0:9")).is_err());
        assert_eq!(
            *player.aspect_applied.lock().unwrap(),
            vec![
                Some("16:9".to_string()),
                Some("2.35:1".to_string()),
                Some("1.85".to_string()),
                None,
                None
            ]
        );

        assert!(core.add_subtitle_file("/definitely/missing.srt").is_err());
        let tmp = std::env::temp_dir().join(format!("zoet-sub-{}.srt", std::process::id()));
        std::fs::write(&tmp, "1\n00:00:01,000 --> 00:00:02,000\nHi\n").unwrap();
        core.add_subtitle_file(tmp.to_str().unwrap()).unwrap();
        assert_eq!(
            *player.subs_added.lock().unwrap(),
            vec![(tmp.to_string_lossy().into_owned(), true)]
        );
        let _ = std::fs::remove_file(&tmp);
    }

    #[test]
    fn screenshots_use_sanitized_unique_names_and_require_media() {
        let player = Arc::new(FakePlayer::default());
        let dir = std::env::temp_dir().join(format!("zoet-shots-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);

        assert!(save_screenshot(player.as_ref(), &dir).is_err());

        {
            let mut snap = player.snapshot.lock().unwrap();
            snap.path = Some("/videos/a.mkv".into());
            snap.title = "Show: S01/E02?".into();
            snap.position = 3725.6;
        }
        let first = save_screenshot(player.as_ref(), &dir).unwrap();
        let second = save_screenshot(player.as_ref(), &dir).unwrap();
        assert!(first.ends_with("Show_ S01_E02_ 01-02-05.png"), "{first}");
        assert!(
            second.ends_with("Show_ S01_E02_ 01-02-05 (2).png"),
            "{second}"
        );
        assert!(std::path::Path::new(&second).is_file());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn video_dimensions_changed_skips_redundant_shader_reapply_when_off() {
        let player = Arc::new(FakePlayer::default());
        let core = make_core(player.clone());
        let host = FakeWindowBridge::default();

        CommandCore::handle_engine_event(
            core.engine.as_ref(),
            core.upscale.as_ref(),
            core.auto_fit_window.as_ref(),
            &host,
            HudEvent::VideoDimensionsChanged {
                dimensions: VideoDimensions {
                    width: 1920,
                    height: 1080,
                },
            },
        );
        // Upscale is Off before and after, so no redundant set_glsl_shaders IPC is sent.
        assert!(player.shaders_applied.lock().unwrap().is_empty());

        // Switching to a real preset via plan_upscale_preset returns the new status immediately.
        let (status, _shaders, _deband) = core
            .plan_upscale_preset(UpscalePreset::AnimeClean)
            .unwrap();
        assert_eq!(status.selected_preset, UpscalePreset::AnimeClean);
    }
}
