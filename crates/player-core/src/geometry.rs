use crate::types::{VideoDimensions, ViewportRect};

/// Usable display work area in logical points (excluding menu bar / dock / taskbar).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct WorkArea {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Outer window frame in logical points.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct WindowFrame {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Corner anchor for in-window Mini-Player mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum MiniPlayerCorner {
    TopLeft,
    TopRight,
    BottomLeft,
    #[default]
    BottomRight,
}

/// Default maximum fraction of monitor work area allowed during auto aspect-fit (`85%`).
pub const DEFAULT_MAX_WORK_AREA_RATIO: f64 = 0.85;
/// Minimum logical window width to keep the floating OSC usable.
pub const MIN_WINDOW_WIDTH: f64 = 480.0;
/// Minimum logical window height.
pub const MIN_WINDOW_HEIGHT: f64 = 270.0;

/// Computes a borderless, letterbox-free window frame matching `video`'s display aspect ratio,
/// clamped within `max_work_area_ratio` (0.85 per DESIGN.md 3.3) of `work_area` and anchored to
/// the current window center.
pub fn compute_aspect_fit_frame(
    current: WindowFrame,
    work_area: WorkArea,
    video: VideoDimensions,
    max_work_area_ratio: f64,
    display_scale_factor: f64,
) -> WindowFrame {
    if !video.is_valid() || work_area.width <= 0.0 || work_area.height <= 0.0 {
        return current;
    }

    let ratio = video.aspect_ratio();
    let max_ratio = max_work_area_ratio.clamp(0.2, 1.0);
    let max_w = (work_area.width * max_ratio).max(MIN_WINDOW_WIDTH.min(work_area.width));
    let max_h = (work_area.height * max_ratio).max(MIN_WINDOW_HEIGHT.min(work_area.height));

    // Convert native video display pixels to logical points as the ideal starting size.
    let scale = if display_scale_factor > 0.0 {
        display_scale_factor
    } else {
        1.0
    };
    let mut target_w = video.width as f64 / scale;
    let mut target_h = video.height as f64 / scale;

    // Fit within the 85% work-area envelope while preserving exact video aspect ratio.
    if target_w > max_w || target_h > max_h {
        let fit_scale = (max_w / target_w).min(max_h / target_h);
        target_w *= fit_scale;
        target_h *= fit_scale;
    }

    // Scale up tiny videos so the window remains comfortable to interact with,
    // without exceeding the work-area bounds.
    let min_w = MIN_WINDOW_WIDTH.min(max_w);
    let min_h = MIN_WINDOW_HEIGHT.min(max_h);
    if target_w < min_w && target_h < min_h {
        let up_scale = (min_w / target_w)
            .max(min_h / target_h)
            .min((max_w / target_w).min(max_h / target_h));
        target_w *= up_scale;
        target_h *= up_scale;
    }

    // Re-enforce exact aspect ratio after rounding.
    target_w = target_w.round().max(1.0);
    target_h = (target_w / ratio).round().max(1.0);
    if target_h > max_h {
        target_h = max_h.floor().max(1.0);
        target_w = (target_h * ratio).round().max(1.0);
    }

    anchor_and_clamp(current, work_area, target_w, target_h)
}

/// Computes a center-anchored window frame scaled to `multiplier` (`0.5x`, `1.0x`, `2.0x`)
/// of the video's native display size (`Cmd/Ctrl + 1/2/3` in DESIGN.md 6.4).
pub fn compute_scaled_frame(
    current: WindowFrame,
    work_area: WorkArea,
    video: VideoDimensions,
    multiplier: f64,
    display_scale_factor: f64,
) -> WindowFrame {
    if !video.is_valid() || multiplier <= 0.0 || work_area.width <= 0.0 || work_area.height <= 0.0 {
        return current;
    }

    let ratio = video.aspect_ratio();
    let scale = if display_scale_factor > 0.0 {
        display_scale_factor
    } else {
        1.0
    };

    let mut target_w = (video.width as f64 / scale) * multiplier;
    let mut target_h = (video.height as f64 / scale) * multiplier;

    // Never exceed 100% of usable work area.
    if target_w > work_area.width || target_h > work_area.height {
        let fit_scale = (work_area.width / target_w).min(work_area.height / target_h);
        target_w *= fit_scale;
        target_h *= fit_scale;
    }

    target_w = target_w.round().max(240.0_f64.min(work_area.width));
    target_h = (target_w / ratio).round().max(135.0_f64.min(work_area.height));

    anchor_and_clamp(current, work_area, target_w, target_h)
}

/// Computes the viewport rectangle for in-window Mini-Player mode (`320 x 180` envelope).
pub fn compute_mini_player_rect(
    content_width: f64,
    content_height: f64,
    video: Option<VideoDimensions>,
    corner: MiniPlayerCorner,
    margin: f64,
) -> ViewportRect {
    let max_w = 320.0_f64.min((content_width - margin * 2.0).max(160.0));
    let max_h = 180.0_f64.min((content_height - margin * 2.0).max(90.0));

    let (w, h) = match video {
        Some(v) if v.is_valid() => {
            let ratio = v.aspect_ratio();
            if max_w / max_h > ratio {
                ((max_h * ratio).round(), max_h.round())
            } else {
                (max_w.round(), (max_w / ratio).round())
            }
        }
        _ => (max_w.round(), max_h.round()),
    };

    let x = match corner {
        MiniPlayerCorner::TopLeft | MiniPlayerCorner::BottomLeft => margin,
        MiniPlayerCorner::TopRight | MiniPlayerCorner::BottomRight => {
            (content_width - w - margin).max(0.0)
        }
    };
    let y = match corner {
        MiniPlayerCorner::TopLeft | MiniPlayerCorner::TopRight => margin,
        MiniPlayerCorner::BottomLeft | MiniPlayerCorner::BottomRight => {
            (content_height - h - margin).max(0.0)
        }
    };

    ViewportRect {
        x,
        y,
        width: w,
        height: h,
    }
}

fn anchor_and_clamp(
    current: WindowFrame,
    work_area: WorkArea,
    target_w: f64,
    target_h: f64,
) -> WindowFrame {
    let center_x = current.x + current.width * 0.5;
    let center_y = current.y + current.height * 0.5;

    let mut x = (center_x - target_w * 0.5).round();
    let mut y = (center_y - target_h * 0.5).round();

    let max_x = work_area.x + (work_area.width - target_w).max(0.0);
    let max_y = work_area.y + (work_area.height - target_h).max(0.0);

    x = x.clamp(work_area.x, max_x);
    y = y.clamp(work_area.y, max_y);

    WindowFrame {
        x,
        y,
        width: target_w,
        height: target_h,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aspect_fit_clamps_4k_video_to_85_percent_preserving_ratio() {
        let work_area = WorkArea {
            x: 0.0,
            y: 25.0,
            width: 1512.0,
            height: 920.0,
        };
        let current = WindowFrame {
            x: 300.0,
            y: 200.0,
            width: 960.0,
            height: 600.0,
        };
        let video = VideoDimensions {
            width: 3840,
            height: 2160,
        };

        let frame = compute_aspect_fit_frame(
            current,
            work_area,
            video,
            DEFAULT_MAX_WORK_AREA_RATIO,
            2.0,
        );

        assert!(frame.width <= work_area.width * 0.85 + 1.0);
        assert!(frame.height <= work_area.height * 0.85 + 1.0);
        let actual_ratio = frame.width / frame.height;
        assert!((actual_ratio - (16.0 / 9.0)).abs() < 0.01);
        // Preserves center anchor within rounding tolerance.
        let old_cx = current.x + current.width * 0.5;
        let new_cx = frame.x + frame.width * 0.5;
        assert!((old_cx - new_cx).abs() <= 1.0);
    }

    #[test]
    fn aspect_fit_preserves_ultrawide_ratio_without_letterboxing() {
        let work_area = WorkArea {
            x: 0.0,
            y: 0.0,
            width: 1920.0,
            height: 1080.0,
        };
        let current = WindowFrame {
            x: 400.0,
            y: 200.0,
            width: 900.0,
            height: 600.0,
        };
        let video = VideoDimensions {
            width: 2560,
            height: 1080,
        };

        let frame = compute_aspect_fit_frame(
            current,
            work_area,
            video,
            DEFAULT_MAX_WORK_AREA_RATIO,
            1.0,
        );
        let ratio = frame.width / frame.height;
        assert!((ratio - (2560.0 / 1080.0)).abs() < 0.01);
        assert!(frame.x >= work_area.x && frame.x + frame.width <= work_area.width);
    }

    #[test]
    fn scaled_frame_supports_half_native_and_double() {
        let work_area = WorkArea {
            x: 0.0,
            y: 0.0,
            width: 2560.0,
            height: 1440.0,
        };
        let current = WindowFrame {
            x: 600.0,
            y: 300.0,
            width: 960.0,
            height: 540.0,
        };
        let video = VideoDimensions {
            width: 1920,
            height: 1080,
        };

        let half = compute_scaled_frame(current, work_area, video, 0.5, 2.0);
        assert_eq!(half.width, 480.0);
        assert_eq!(half.height, 270.0);

        let one = compute_scaled_frame(current, work_area, video, 1.0, 2.0);
        assert_eq!(one.width, 960.0);
        assert_eq!(one.height, 540.0);

        let double = compute_scaled_frame(current, work_area, video, 2.0, 2.0);
        assert_eq!(double.width, 1920.0);
        assert_eq!(double.height, 1080.0);
    }

    #[test]
    fn mini_player_anchors_to_bottom_right() {
        let rect = compute_mini_player_rect(
            1280.0,
            720.0,
            Some(VideoDimensions {
                width: 1920,
                height: 1080,
            }),
            MiniPlayerCorner::BottomRight,
            24.0,
        );
        assert_eq!(rect.width, 320.0);
        assert_eq!(rect.height, 180.0);
        assert_eq!(rect.x, 1280.0 - 320.0 - 24.0);
        assert_eq!(rect.y, 720.0 - 180.0 - 24.0);
    }
}
