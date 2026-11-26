mod commands;
mod compositor;
mod window_geometry;

use std::path::PathBuf;
use std::sync::Arc;

use tauri::{Manager, WindowEvent};
use tracing::info;
use tracing_subscriber::EnvFilter;
use zoet_player_core::{PlayerConfig, PlayerController, PlayerEngine};

use crate::commands::{AppState, CommandCore};
use crate::compositor::NativeCompositor;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .try_init();

    // Support opening a local media file directly via CLI argument (e.g. `zoet movie.mkv`).
    let startup_file = std::env::args()
        .skip(1)
        .find(|arg| !arg.starts_with('-') && PathBuf::from(arg).exists());

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            let window = app
                .get_webview_window("main")
                .ok_or_else(|| "missing main webview window".to_string())?;

            let compositor = Arc::new(NativeCompositor::attach(&window)?);
            let config = PlayerConfig::new(compositor.wid());
            let engine: Arc<dyn PlayerController> =
                Arc::new(PlayerEngine::new(config).map_err(|e| e.to_string())?);

            info!(
                wid = compositor.wid(),
                "initialized Zoet desktop host and libmpv engine"
            );

            // Synchronize native video surface geometry on window resize, move, or DPI change.
            let comp_for_events = Arc::clone(&compositor);
            let win_for_events = window.clone();
            let engine_for_close = Arc::clone(&engine);
            window.on_window_event(move |event| match event {
                WindowEvent::Resized(_)
                | WindowEvent::Moved(_)
                | WindowEvent::ScaleFactorChanged { .. } => {
                    comp_for_events.sync_bounds(&win_for_events);
                }
                WindowEvent::Destroyed => {
                    engine_for_close.shutdown();
                }
                _ => {}
            });

            app.manage(AppState {
                core: CommandCore {
                    engine,
                    startup_file,
                },
                compositor,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_platform_info,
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running Zoet desktop application");
}
