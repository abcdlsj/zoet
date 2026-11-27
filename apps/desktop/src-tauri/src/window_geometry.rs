#[cfg(not(desktop))]
use tauri::WebviewWindow;
#[cfg(desktop)]
use tauri::{LogicalPosition, LogicalSize, Position, Size, WebviewWindow};
#[cfg(desktop)]
use tracing::debug;
#[cfg(not(desktop))]
use zoet_player_core::VideoDimensions;
#[cfg(desktop)]
use zoet_player_core::{
    compute_aspect_fit_frame, compute_scaled_frame, VideoDimensions, WindowFrame, WorkArea,
    DEFAULT_MAX_WORK_AREA_RATIO,
};

/// Resizes `window` around its current center to match `dimensions` without letterboxing,
/// clamped to 85% of the active monitor's usable work area (DESIGN.md 3.3).
#[cfg(desktop)]
pub fn fit_window_to_video(window: &WebviewWindow, dimensions: VideoDimensions) {
    if !dimensions.is_valid() {
        return;
    }
    if window.is_fullscreen().unwrap_or(false) || window.is_maximized().unwrap_or(false) {
        return;
    }

    let Some((current, work_area, scale_factor)) = read_window_metrics(window) else {
        return;
    };

    let target = compute_aspect_fit_frame(
        current,
        work_area,
        dimensions,
        DEFAULT_MAX_WORK_AREA_RATIO,
        scale_factor,
    );
    apply_frame(window, target);
}

#[cfg(not(desktop))]
pub fn fit_window_to_video(_window: &WebviewWindow, _dimensions: VideoDimensions) {}

/// Resizes `window` to `multiplier` (`0.5x`, `1.0x`, `2.0x`) of `dimensions` (DESIGN.md 6.4).
#[cfg(desktop)]
pub fn scale_window_to_video(window: &WebviewWindow, dimensions: VideoDimensions, multiplier: f64) {
    if !dimensions.is_valid() {
        return;
    }
    if window.is_fullscreen().unwrap_or(false) {
        let _ = window.set_fullscreen(false);
    }
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    }

    let Some((current, work_area, scale_factor)) = read_window_metrics(window) else {
        return;
    };

    let target = compute_scaled_frame(current, work_area, dimensions, multiplier, scale_factor);
    apply_frame(window, target);
}

#[cfg(not(desktop))]
pub fn scale_window_to_video(
    _window: &WebviewWindow,
    _dimensions: VideoDimensions,
    _multiplier: f64,
) {
}

#[cfg(desktop)]
fn read_window_metrics(window: &WebviewWindow) -> Option<(WindowFrame, WorkArea, f64)> {
    let monitor = window.current_monitor().ok()??;
    let scale_factor = monitor.scale_factor();

    let outer_pos = window.outer_position().ok()?;
    let outer_size = window.outer_size().ok()?;
    let current = WindowFrame {
        x: outer_pos.x as f64 / scale_factor,
        y: outer_pos.y as f64 / scale_factor,
        width: outer_size.width as f64 / scale_factor,
        height: outer_size.height as f64 / scale_factor,
    };

    let wa = monitor.work_area();
    let work_area = WorkArea {
        x: wa.position.x as f64 / scale_factor,
        y: wa.position.y as f64 / scale_factor,
        width: wa.size.width as f64 / scale_factor,
        height: wa.size.height as f64 / scale_factor,
    };

    Some((current, work_area, scale_factor))
}

#[cfg(desktop)]
fn apply_frame(window: &WebviewWindow, target: WindowFrame) {
    debug!(
        x = target.x,
        y = target.y,
        w = target.width,
        h = target.height,
        "applying aspect-fitted window geometry"
    );
    let _ = window.set_size(Size::Logical(LogicalSize::new(target.width, target.height)));
    let _ = window.set_position(Position::Logical(LogicalPosition::new(target.x, target.y)));
}
