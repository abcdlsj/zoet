mod account;
mod clipboard;
mod commands;
mod compositor;
mod default_handler;
mod ios_player;
mod player_menu;
mod updater;
mod window_geometry;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use tauri::http::{header, Response, StatusCode};
use tauri::{Emitter, Manager, WindowEvent};
use tracing::{info, warn};
use tracing_subscriber::EnvFilter;
#[cfg(not(target_os = "ios"))]
use zoet_player_core::{PlayerConfig, PlayerEngine};
use zoet_player_core::{PlayerController, ThumbnailCache, UpscaleManager, UpscalePreset};
use zoet_plugin_runtime::{
    PluginCatalog, PluginHttpProxy, PluginSearchDir, PluginSource, PluginStorage,
};

use crate::account::ZoetAccount;
use crate::commands::{AppState, CommandCore};
use crate::compositor::NativeCompositor;
#[cfg(target_os = "ios")]
use crate::ios_player::IosPlayerEngine;
use crate::updater::UpdateManager;

const HOST_VERSION: &str = env!("CARGO_PKG_VERSION");

const PLUGIN_ASSET_CSP: &str = "default-src 'self' plugin: http://plugin.localhost https://plugin.localhost data: blob:; style-src 'self' 'unsafe-inline' plugin: http://plugin.localhost https://plugin.localhost; script-src 'self' 'unsafe-inline' plugin: http://plugin.localhost https://plugin.localhost; img-src 'self' plugin: http://plugin.localhost https://plugin.localhost data: blob: http: https:;";

fn parse_cli_args() -> (Option<String>, Option<UpscalePreset>, bool) {
    let mut startup_file = None;
    let mut startup_upscale = None;
    let mut startup_split_compare = false;

    for arg in std::env::args().skip(1) {
        if let Some(val) = arg.strip_prefix("--upscale=") {
            startup_upscale = match val.to_ascii_lowercase().as_str() {
                "off" => Some(UpscalePreset::Off),
                "animeclean" | "anime-clean" | "artcnn" => Some(UpscalePreset::AnimeClean),
                "animedenoise" | "anime-denoise" | "anime4k" => Some(UpscalePreset::AnimeDenoise),
                "cinemasharp" | "cinema-sharp" | "fsrcnnx" => Some(UpscalePreset::CinemaSharp),
                _ => None,
            };
        } else if arg == "--split-compare" {
            startup_split_compare = true;
        } else if !arg.starts_with('-') && PathBuf::from(&arg).exists() && startup_file.is_none() {
            startup_file = Some(arg);
        }
    }

    (startup_file, startup_upscale, startup_split_compare)
}

fn resolve_shader_dir(app: &tauri::App) -> PathBuf {
    if let Ok(env_dir) = std::env::var("ZOET_SHADERS_DIR") {
        let p = PathBuf::from(env_dir);
        if p.is_dir() {
            return p;
        }
    }
    if let Ok(res_dir) = app.path().resource_dir() {
        for bundled in [
            res_dir.join("assets").join("shaders"),
            res_dir.join("assets").join("assets").join("shaders"),
            res_dir.join("shaders"),
        ] {
            if bundled.is_dir() {
                return bundled;
            }
        }
    }
    let workspace = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../assets/shaders");
    if workspace.is_dir() {
        return workspace;
    }
    PathBuf::from("assets/shaders")
}

fn resolve_plugin_dirs(app: &tauri::App) -> Vec<PluginSearchDir> {
    let mut dirs = Vec::new();
    // Official plugins shipped with the bundle or in the workspace during development.
    let mut found_official = false;
    if let Ok(res_dir) = app.path().resource_dir() {
        for bundled_official in [
            res_dir.join("plugins").join("official"),
            res_dir.join("assets").join("plugins").join("official"),
        ] {
            if bundled_official.is_dir() {
                dirs.push(PluginSearchDir {
                    path: bundled_official,
                    source: PluginSource::Official,
                });
                found_official = true;
                break;
            }
        }
    }
    if !found_official {
        let workspace_official =
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../plugins/official");
        if workspace_official.is_dir() {
            dirs.push(PluginSearchDir {
                path: workspace_official,
                source: PluginSource::Official,
            });
        }
    }
    // User-installed local plugins (take precedence over official plugins if sharing an ID).
    if let Ok(data_dir) = app.path().app_data_dir() {
        let user_plugins = data_dir.join("plugins");
        let _ = std::fs::create_dir_all(&user_plugins);
        dirs.push(PluginSearchDir {
            path: user_plugins,
            source: PluginSource::Local,
        });
    }
    if let Ok(custom) = std::env::var("ZOET_PLUGINS_DIR") {
        for part in std::env::split_paths(&custom) {
            if part.is_dir() {
                dirs.push(PluginSearchDir {
                    path: part,
                    source: PluginSource::Local,
                });
            }
        }
    }
    dirs
}

fn resolve_plugin_db_path(app: &tauri::App) -> PathBuf {
    if let Ok(custom) = std::env::var("ZOET_PLUGIN_DB") {
        return PathBuf::from(custom);
    }
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("zoet"))
        .join("zoet-plugins.db")
}

fn resolve_thumbnail_cache_dir(app: &tauri::App) -> PathBuf {
    if let Ok(custom) = std::env::var("ZOET_THUMBNAIL_CACHE_DIR") {
        return PathBuf::from(custom);
    }
    app.path()
        .app_cache_dir()
        .or_else(|_| app.path().app_data_dir())
        .unwrap_or_else(|_| std::env::temp_dir().join("zoet"))
        .join("thumbnails")
}

fn parse_plugin_uri(uri: &tauri::http::Uri) -> Option<(String, String)> {
    // Handles:
    // - `plugin://<id>/<path>` (macOS/Linux native custom URI scheme)
    // - `plugin://localhost/<id>/<path>` (Windows WebView2 after wry reverts `http(s)://plugin.localhost/...`)
    // - `http(s)://plugin.localhost/<id>/<path>` (direct localhost workaround URI)
    let host = uri.host().unwrap_or_default();
    let path = uri.path();
    if !host.is_empty() && host != "plugin.localhost" && host != "localhost" {
        return Some((host.to_string(), path.to_string()));
    }
    let trimmed = path.trim_start_matches('/');
    let mut parts = trimmed.splitn(2, '/');
    let id = parts.next()?.to_string();
    let rel = parts.next().unwrap_or("").to_string();
    if id.is_empty() {
        None
    } else {
        Some((id, rel))
    }
}

fn handle_plugin_protocol_request(
    catalog: Option<&PluginCatalog>,
    storage: Option<&PluginStorage>,
    uri: &tauri::http::Uri,
) -> Response<Vec<u8>> {
    let Some(catalog) = catalog else {
        return Response::builder()
            .status(StatusCode::SERVICE_UNAVAILABLE)
            .body(Vec::new())
            .unwrap();
    };

    let Some((plugin_id, rel_path)) = parse_plugin_uri(uri) else {
        return Response::builder()
            .status(StatusCode::BAD_REQUEST)
            .body(b"Invalid plugin URI".to_vec())
            .unwrap();
    };

    if let Some(storage) = storage {
        if matches!(storage.is_plugin_enabled(&plugin_id), Ok(false)) {
            warn!(plugin_id = %plugin_id, "plugin:// asset blocked for disabled plugin");
            return Response::builder()
                .status(StatusCode::FORBIDDEN)
                .body(b"Plugin is disabled".to_vec())
                .unwrap();
        }
    }

    match catalog.read_asset(&plugin_id, &rel_path) {
        Ok((bytes, mime)) => Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, mime)
            // Sandboxed plugin iframes omit `allow-same-origin`, giving them an opaque "null"
            // origin. ES module scripts and fonts fetch in CORS mode with `Origin: null`, so
            // WKWebView/WebView2 reject them without ACAO on static plugin:// assets.
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header("X-Content-Type-Options", "nosniff")
            .header(header::CONTENT_SECURITY_POLICY, PLUGIN_ASSET_CSP)
            .body(bytes)
            .unwrap(),
        Err(err) => {
            warn!(plugin_id = %plugin_id, path = %rel_path, error = %err, "plugin:// asset rejected");
            Response::builder()
                .status(StatusCode::NOT_FOUND)
                .body(err.to_string().into_bytes())
                .unwrap()
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .try_init();

    let (startup_file, startup_upscale, startup_split_compare) = parse_cli_args();

    // Shared plugin catalog & storage populated during `setup()` and consulted by `plugin://`.
    let shared_catalog: Arc<Mutex<Option<Arc<PluginCatalog>>>> = Arc::new(Mutex::new(None));
    let shared_storage: Arc<Mutex<Option<Arc<PluginStorage>>>> = Arc::new(Mutex::new(None));
    let catalog_for_proto = Arc::clone(&shared_catalog);
    let storage_for_proto = Arc::clone(&shared_storage);

    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default().plugin(tauri_plugin_dialog::init());

    #[cfg(desktop)]
    {
        builder = builder.on_menu_event(|app, event| {
            // Forward Play Mode context-menu selections to the web view, which runs them
            // through the same handlers as keyboard shortcuts.
            if let Some(action) = event
                .id()
                .as_ref()
                .strip_prefix(player_menu::MENU_ID_PREFIX)
            {
                let _ = app.emit_to("main", player_menu::MENU_ACTION_EVENT, action.to_string());
            }
        });
    }

    builder
        .register_uri_scheme_protocol("plugin", move |_ctx, request| {
            let catalog_guard = catalog_for_proto.lock().ok();
            let storage_guard = storage_for_proto.lock().ok();
            handle_plugin_protocol_request(
                catalog_guard.as_ref().and_then(|g| g.as_deref()),
                storage_guard.as_ref().and_then(|g| g.as_deref()),
                request.uri(),
            )
        })
        .setup(move |app| {
            let window = app
                .get_webview_window("main")
                .ok_or_else(|| "missing main webview window".to_string())?;

            let shader_dir = resolve_shader_dir(app);
            let plugin_dirs = resolve_plugin_dirs(app);
            let plugin_db = resolve_plugin_db_path(app);
            let app_data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("zoet"));
            let app_cache_dir = app
                .path()
                .app_cache_dir()
                .or_else(|_| app.path().app_data_dir())
                .unwrap_or_else(|_| std::env::temp_dir().join("zoet"));
            let account = ZoetAccount::init(&app_data_dir, Some(app.handle().clone()))?;
            #[cfg(desktop)]
            account::ensure_windows_url_scheme_registered();
            account::process_startup_deep_links(&account, std::env::args().skip(1));
            let updater = Arc::new(UpdateManager::new(HOST_VERSION, app_data_dir, app_cache_dir));

            // Restore window geometry before reveal when relaunched from an auto-update.
            #[cfg(desktop)]
            if let Some(geom) = updater.peek_startup_handoff().and_then(|h| h.window) {
                updater::apply_window_geometry(app.handle(), &geom);
            }

            let plugins = Arc::new(PluginCatalog::load_from_sources(&plugin_dirs, HOST_VERSION));
            if let Ok(mut guard) = shared_catalog.lock() {
                *guard = Some(Arc::clone(&plugins));
            }
            let plugin_storage =
                Arc::new(PluginStorage::open(&plugin_db).map_err(|e| e.to_string())?);
            if let Ok(mut guard) = shared_storage.lock() {
                *guard = Some(Arc::clone(&plugin_storage));
            }
            let plugin_proxy = Arc::new(PluginHttpProxy::new().map_err(|e| e.to_string())?);
            let thumbnails = Arc::new(ThumbnailCache::new(resolve_thumbnail_cache_dir(app)));

            info!(
                shader_dir = %shader_dir.display(),
                plugin_count = plugins.list().len(),
                "loaded Zoet shaders and plugin catalog"
            );

            let compositor = Arc::new(NativeCompositor::attach(&window)?);

            let upscale = Arc::new(Mutex::new(UpscaleManager::new(shader_dir)));

            #[cfg(not(target_os = "ios"))]
            let engine: Arc<dyn PlayerController> = {
                let config = PlayerConfig::new(compositor.wid());
                Arc::new(PlayerEngine::new(config).map_err(|e| e.to_string())?)
            };

            #[cfg(target_os = "ios")]
            let engine: Arc<dyn PlayerController> = {
                let ios_engine = Arc::new(IosPlayerEngine::new());
                let ios_state = ios_engine.state();
                let win_for_remote = window.clone();
                ios_state.set_remote_command_sink(Arc::new(move |cmd| {
                    let _ = win_for_remote.emit("zoet://ios-remote-command", cmd);
                }));
                let win_for_pip = window.clone();
                ios_state.set_pip_state_sink(Arc::new(move |active| {
                    let _ = win_for_pip.emit("zoet://ios-pip-changed", active);
                }));
                let win_for_upscale = window.clone();
                let upscale_for_ios = Arc::clone(&upscale);
                let engine_for_upscale = Arc::clone(&ios_engine);
                ios_state.set_upscale_bypass_sink(Arc::new(move |reason| {
                    if let Ok(mut mgr) = upscale_for_ios.lock() {
                        let (status, shaders, deband) = mgr.set_external_bypass(reason);
                        let _ = engine_for_upscale.set_glsl_shaders(&shaders);
                        let _ = engine_for_upscale.set_deband(deband);
                        IosPlayerEngine::set_upscale(
                            status.effective_preset,
                            status.split_compare,
                        );
                        let _ = win_for_upscale.emit("zoet://upscale-status", status);
                    }
                }));
                ios_engine
            };

            info!(
                wid = compositor.wid(),
                "initialized Zoet host and playback engine"
            );

            let core = CommandCore {
                engine: Arc::clone(&engine),
                upscale: Arc::clone(&upscale),
                auto_fit_window: Arc::new(AtomicBool::new(false)),
                startup_file,
                startup_upscale,
                startup_split_compare,
            };

            let main_window_revealed = Arc::new(AtomicBool::new(false));
            let pending_open_file = Arc::new(Mutex::new(None));
            let settings_ready = Arc::new(AtomicBool::new(false));
            let settings_open_requested = Arc::new(AtomicBool::new(false));
            let settings_prewarm_started = Arc::new(AtomicBool::new(false));
            let app_exiting = Arc::new(AtomicBool::new(false));
            let upscale_apply_gen = Arc::new(AtomicU64::new(0));

            // Synchronize native video surface geometry & upscaling auto-bypass on resize/DPI changes.
            let comp_for_events = Arc::clone(&compositor);
            let win_for_events = window.clone();
            let app_for_events = app.handle().clone();
            let engine_for_events = Arc::clone(&engine);
            let upscale_for_events = Arc::clone(&upscale);
            let upscale_gen_for_events = Arc::clone(&upscale_apply_gen);
            let exiting_for_events = Arc::clone(&app_exiting);
            window.on_window_event(move |event| match event {
                WindowEvent::Resized(size) => {
                    comp_for_events.sync_bounds(&win_for_events);
                    let changed = upscale_for_events.lock().ok().and_then(|mut mgr| {
                        let prev = mgr.status();
                        let (status, shaders, deband) =
                            mgr.update_geometry(None, Some(size.height));
                        let chain_changed = status.effective_preset != prev.effective_preset
                            || status.split_compare != prev.split_compare;
                        let status_changed = status != prev;
                        (chain_changed || status_changed)
                            .then_some((status, shaders, deband, chain_changed))
                    });
                    if let Some((status, shaders, deband, chain_changed)) = changed {
                        if chain_changed {
                            let gen = upscale_gen_for_events.fetch_add(1, Ordering::AcqRel) + 1;
                            let gen_ref = Arc::clone(&upscale_gen_for_events);
                            let eng = Arc::clone(&engine_for_events);
                            let status_bg = status.clone();
                            tauri::async_runtime::spawn_blocking(move || {
                                if gen_ref.load(Ordering::Acquire) != gen {
                                    return;
                                }
                                let _ = CommandCore::apply_upscale_chain_to(
                                    eng.as_ref(),
                                    &status_bg,
                                    &shaders,
                                    deband,
                                );
                            });
                        }
                        let _ = win_for_events.emit("zoet://upscale-status", status);
                    }
                }
                WindowEvent::Moved(_) => {
                    comp_for_events.sync_on_move(&win_for_events);
                }
                WindowEvent::ScaleFactorChanged { .. } => {
                    comp_for_events.sync_bounds(&win_for_events);
                }
                #[cfg(target_os = "macos")]
                WindowEvent::CloseRequested { api, .. } => {
                    if !exiting_for_events.load(Ordering::Acquire) {
                        // Resident-window behavior on macOS: Cmd+W hides immediately (<5ms)
                        // instead of blocking the UI thread on libmpv/WebView teardown, so
                        // reopening from Beck/Spotlight/Dock is instantaneous. Cmd+Q still quits.
                        api.prevent_close();
                        let _ = engine_for_events.set_paused(true);
                        let _ = win_for_events.hide();
                        if let Some(settings_win) = app_for_events.get_webview_window("settings") {
                            let _ = settings_win.hide();
                        }
                        let _ = win_for_events.emit("zoet://window-hidden", ());
                    }
                }
                WindowEvent::Destroyed => {
                    exiting_for_events.store(true, Ordering::Release);
                    if let Some(settings_win) = app_for_events.get_webview_window("settings") {
                        let _ = settings_win.destroy();
                    }
                    engine_for_events.shutdown();
                }
                _ => {}
            });

            app.manage(AppState {
                core,
                compositor,
                plugins,
                plugin_storage,
                plugin_proxy,
                thumbnails,
                main_window_revealed: Arc::clone(&main_window_revealed),
                pending_open_file,
                settings_ready,
                settings_open_requested,
                settings_prewarm_started,
                app_exiting,
                upscale_apply_gen,
                updater: Arc::clone(&updater),
                account,
            });

            #[cfg(desktop)]
            updater.start_background(app.handle().clone());

            // Safety fallback: if frontend JS takes unusually long to call `reveal_main_window`,
            // reveal and focus the main window after 350ms so the app never stays invisible.
            #[cfg(desktop)]
            {
                let win_fallback = window.clone();
                let app_fallback = app.handle().clone();
                let revealed_flag = Arc::clone(&main_window_revealed);
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(350));
                    if !revealed_flag.swap(true, Ordering::AcqRel) {
                        compositor::activate_and_focus_window(&win_fallback);
                        commands::schedule_settings_prewarm(app_fallback);
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_platform_info,
            commands::reveal_main_window,
            commands::get_default_media_handler_status,
            commands::set_as_default_media_player,
            commands::subscribe_player_events,
            commands::open_media,
            commands::stop_playback,
            commands::toggle_pause,
            commands::set_paused,
            commands::seek_absolute,
            commands::seek_relative,
            commands::frame_step,
            commands::frame_back_step,
            commands::set_volume,
            commands::add_volume,
            commands::toggle_mute,
            commands::set_speed,
            commands::toggle_sub_visibility,
            commands::set_sub_track,
            commands::cycle_sub_track,
            commands::add_sub_delay,
            commands::set_audio_track,
            commands::cycle_audio_track,
            commands::set_window_mode,
            commands::scale_window_to_video,
            commands::set_hud_chrome_visible,
            commands::sync_hud_glass_surfaces,
            commands::open_settings_window,
            commands::reveal_settings_window,
            commands::set_auto_fit_window,
            commands::broadcast_app_settings,
            commands::get_media_thumbnail,
            commands::get_upscale_status,
            commands::set_upscale_preset,
            commands::set_upscale_split_compare,
            commands::downgrade_upscale,
            commands::dismiss_upscale_overload,
            commands::show_player_context_menu,
            commands::get_playback_stats,
            commands::take_screenshot,
            commands::add_subtitle_file,
            commands::set_sub_delay,
            commands::set_audio_delay,
            commands::add_audio_delay,
            commands::set_aspect_override,
            commands::copy_text_to_clipboard,
            commands::list_plugins,
            commands::list_plugin_load_errors,
            commands::set_plugin_enabled,
            commands::clear_plugin_data,
            commands::plugin_http_fetch,
            commands::plugin_set_trusted_origin,
            commands::plugin_list_trusted_origins,
            commands::plugin_storage_get,
            commands::plugin_storage_set,
            commands::plugin_storage_delete,
            commands::plugin_secret_get,
            commands::plugin_secret_set,
            commands::plugin_secret_delete,
            commands::plugin_play_media,
            commands::plugin_hub_set_summary,
            commands::list_plugin_hub_summaries,
            commands::ios_start_pip,
            commands::ios_show_airplay,
            commands::ios_set_orientation,
            commands::ios_set_brightness,
            commands::ios_get_brightness,
            commands::ios_set_video_gravity,
            commands::ios_haptic,
            commands::ios_set_now_playing_meta,
            commands::updater_get_status,
            commands::updater_check_now,
            commands::updater_download_update,
            commands::updater_commit_restart,
            commands::updater_take_handoff,
            commands::updater_request_restart,
            commands::open_external_url,
            account::account_get_status,
            account::account_get_local_state,
            account::account_connect_server,
            account::account_disconnect_server,
            account::account_sign_out,
            account::account_start_browser_sign_in,
            account::account_start_device_sign_in,
            account::account_cancel_device_sign_in,
            account::account_login_with_recovery_key,
            account::account_unlock_with_recovery_key,
            account::account_refresh_status,
            account::account_revoke_session,
            account::account_set_sync_paused,
            account::account_sync_now,
            account::account_update_local_state,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Zoet desktop application")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::ExitRequested { .. }) {
                if let Some(state) = app.try_state::<AppState>() {
                    state.app_exiting.store(true, Ordering::Release);
                }
                // Hide windows immediately on Cmd+Q so libmpv/WebView teardown never feels sluggish.
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
                if let Some(settings_win) = app.get_webview_window("settings") {
                    let _ = settings_win.hide();
                }
            }
            #[cfg(target_os = "macos")]
            match event {
                tauri::RunEvent::Reopen { .. } => {
                    if let Some(window) = app.get_webview_window("main") {
                        compositor::activate_and_focus_window(&window);
                        let win_follow = window.clone();
                        std::thread::spawn(move || {
                            std::thread::sleep(std::time::Duration::from_millis(80));
                            compositor::activate_and_focus_window(&win_follow);
                        });
                    }
                }
                tauri::RunEvent::Opened { urls } => {
                    account::handle_app_deep_links(app, &urls);
                    let first_path = urls
                        .into_iter()
                        .filter_map(|u| u.to_file_path().ok())
                        .find(|p| p.is_file())
                        .map(|p| p.to_string_lossy().into_owned());
                    if let Some(path) = first_path {
                        if let Some(state) = app.try_state::<AppState>() {
                            if !state.main_window_revealed.load(Ordering::Acquire) {
                                if let Ok(mut pending) = state.pending_open_file.lock() {
                                    *pending = Some(path.clone());
                                }
                            }
                        }
                        if let Some(window) = app.get_webview_window("main") {
                            compositor::activate_and_focus_window(&window);
                            let _ = window.emit("zoet://open-file", path);
                        }
                    }
                }
                _ => {}
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn make_test_catalog_and_storage(tag: &str) -> (PathBuf, PluginCatalog, PluginStorage) {
        let tmp =
            std::env::temp_dir().join(format!("zoet-proto-test-{}-{}", std::process::id(), tag));
        let _ = fs::remove_dir_all(&tmp);
        let plugin_dir = tmp.join("media.sample");
        fs::create_dir_all(plugin_dir.join("dist")).unwrap();
        fs::write(
            plugin_dir.join("manifest.json"),
            r#"{
                "id": "media.sample",
                "name": "Sample",
                "version": "0.1.0",
                "minHostVersion": "0.1.0",
                "entry": "index.html",
                "permissions": { "storage": true }
            }"#,
        )
        .unwrap();
        fs::write(
            plugin_dir.join("index.html"),
            r#"<!doctype html><script type="module" src="./dist/app.js"></script>"#,
        )
        .unwrap();
        fs::write(plugin_dir.join("dist/app.js"), "export const ok = true;\n").unwrap();

        let catalog = PluginCatalog::load_from_dirs(std::slice::from_ref(&tmp), "0.1.0");
        let storage = PluginStorage::open(&tmp.join("plugins.db")).unwrap();
        (tmp, catalog, storage)
    }

    #[test]
    fn plugin_protocol_sets_cors_and_security_headers_for_module_assets() {
        let (tmp, catalog, storage) = make_test_catalog_and_storage("headers");

        for raw_uri in [
            "plugin://media.sample/dist/app.js",
            "plugin://localhost/media.sample/dist/app.js",
            "http://plugin.localhost/media.sample/dist/app.js",
            "https://plugin.localhost/media.sample/dist/app.js",
        ] {
            let uri: tauri::http::Uri = raw_uri.parse().unwrap();
            let resp = handle_plugin_protocol_request(Some(&catalog), Some(&storage), &uri);
            assert_eq!(resp.status(), StatusCode::OK, "uri={raw_uri}");
            assert_eq!(
                resp.headers()
                    .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                    .and_then(|v| v.to_str().ok()),
                Some("*"),
                "sandboxed opaque-origin iframes require ACAO to load ES modules"
            );
            assert_eq!(
                resp.headers()
                    .get(header::CONTENT_TYPE)
                    .and_then(|v| v.to_str().ok()),
                Some("application/javascript; charset=utf-8")
            );
            assert_eq!(
                resp.headers()
                    .get("X-Content-Type-Options")
                    .and_then(|v| v.to_str().ok()),
                Some("nosniff")
            );
            let csp = resp
                .headers()
                .get(header::CONTENT_SECURITY_POLICY)
                .and_then(|v| v.to_str().ok())
                .unwrap_or_default();
            assert!(csp.contains("plugin:"));
            assert!(csp.contains("http://plugin.localhost"));
            assert_eq!(resp.body(), b"export const ok = true;\n");
        }

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn plugin_protocol_enforces_disabled_missing_and_uninitialized_states() {
        let (tmp, catalog, storage) = make_test_catalog_and_storage("states");

        let uri: tauri::http::Uri = "plugin://media.sample/index.html".parse().unwrap();
        let uninit = handle_plugin_protocol_request(None, None, &uri);
        assert_eq!(uninit.status(), StatusCode::SERVICE_UNAVAILABLE);

        storage.set_plugin_enabled("media.sample", false).unwrap();
        let blocked = handle_plugin_protocol_request(Some(&catalog), Some(&storage), &uri);
        assert_eq!(blocked.status(), StatusCode::FORBIDDEN);

        storage.set_plugin_enabled("media.sample", true).unwrap();
        let missing_uri: tauri::http::Uri = "plugin://media.sample/missing.js".parse().unwrap();
        let missing = handle_plugin_protocol_request(Some(&catalog), Some(&storage), &missing_uri);
        assert_eq!(missing.status(), StatusCode::NOT_FOUND);

        let _ = fs::remove_dir_all(&tmp);
    }
}
