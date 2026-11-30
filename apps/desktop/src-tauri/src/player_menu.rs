#![cfg_attr(not(desktop), allow(dead_code))]

//! Play Mode right-click context menu.
//!
//! The menu is a native `NSMenu` / Win32 / GTK popup built with `tauri::menu`, so it always
//! renders above the libmpv video surface and outside the window bounds. Its structure is
//! described by a pure [`build_player_menu`] model (unit tested) that is converted into Tauri
//! menu items at popup time. Selections are emitted to the web view as action ids
//! (`zoet://player-menu-action`) and executed by the same frontend handlers as keyboard
//! shortcuts, so OSD feedback stays consistent.

use serde::Deserialize;
#[cfg(desktop)]
use tauri::menu::{
    CheckMenuItem, IsMenuItem, Menu, MenuItem, MenuItemKind, PredefinedMenuItem, Submenu,
};
#[cfg(desktop)]
use tauri::{AppHandle, Runtime};
use zoet_player_core::{MediaTrack, PlaybackSnapshot, TrackType, UpscalePreset, UpscaleStatus};

/// Prefix for every context-menu item id; used to route menu events to the web view.
pub const MENU_ID_PREFIX: &str = "player:";
/// Tauri event carrying the selected action id (without [`MENU_ID_PREFIX`]).
pub const MENU_ACTION_EVENT: &str = "zoet://player-menu-action";

pub const SPEED_PRESETS: [f64; 7] = [0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 2.0];
pub const ASPECT_PRESETS: [(&str, f64); 5] = [
    ("4:3", 4.0 / 3.0),
    ("16:9", 16.0 / 9.0),
    ("16:10", 1.6),
    ("1.85:1", 1.85),
    ("2.35:1", 2.35),
];
pub const UPSCALE_PRESETS: [UpscalePreset; 4] = [
    UpscalePreset::Off,
    UpscalePreset::AnimeClean,
    UpscalePreset::AnimeDenoise,
    UpscalePreset::CinemaSharp,
];

/// Frontend-owned state that the engine does not know about.
#[derive(Debug, Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerMenuUiState {
    #[serde(default)]
    pub fullscreen: bool,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub stats_visible: bool,
}

/// Inputs to [`build_player_menu`].
#[derive(Debug, Clone)]
pub struct PlayerMenuContext {
    pub snapshot: PlaybackSnapshot,
    pub upscale: UpscaleStatus,
    pub ui: PlayerMenuUiState,
    /// Parsed `video-aspect-override` (`None` or `<= 0` means automatic).
    pub aspect_override: Option<f64>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum MenuNode {
    Action {
        id: String,
        label: String,
        accelerator: Option<&'static str>,
        enabled: bool,
    },
    Check {
        id: String,
        label: String,
        accelerator: Option<&'static str>,
        checked: bool,
        enabled: bool,
    },
    Submenu {
        label: String,
        enabled: bool,
        children: Vec<MenuNode>,
    },
    Separator,
}

fn action(
    id: impl Into<String>,
    label: impl Into<String>,
    accel: Option<&'static str>,
) -> MenuNode {
    MenuNode::Action {
        id: id.into(),
        label: label.into(),
        accelerator: accel,
        enabled: true,
    }
}

fn check(
    id: impl Into<String>,
    label: impl Into<String>,
    accel: Option<&'static str>,
    checked: bool,
) -> MenuNode {
    MenuNode::Check {
        id: id.into(),
        label: label.into(),
        accelerator: accel,
        checked,
        enabled: true,
    }
}

fn submenu(label: impl Into<String>, children: Vec<MenuNode>) -> MenuNode {
    MenuNode::Submenu {
        label: label.into(),
        enabled: !children.is_empty(),
        children,
    }
}

pub fn upscale_preset_label(preset: UpscalePreset) -> &'static str {
    match preset {
        UpscalePreset::Off => "Off",
        UpscalePreset::AnimeClean => "Clear Lines (ArtCNN)",
        UpscalePreset::AnimeDenoise => "Denoise & Restore (Anime4K)",
        UpscalePreset::CinemaSharp => "Cinema Sharpness (FSRCNNX)",
    }
}

fn upscale_preset_id(preset: UpscalePreset) -> &'static str {
    match preset {
        UpscalePreset::Off => "off",
        UpscalePreset::AnimeClean => "animeClean",
        UpscalePreset::AnimeDenoise => "animeDenoise",
        UpscalePreset::CinemaSharp => "cinemaSharp",
    }
}

fn format_speed(speed: f64) -> String {
    if (speed - speed.round()).abs() < f64::EPSILON {
        format!("{speed:.1}x")
    } else {
        let s = format!("{speed:.2}");
        format!("{}x", s.trim_end_matches('0'))
    }
}

fn format_delay(seconds: f64) -> String {
    let ms = (seconds * 1000.0).round() as i64;
    if ms == 0 {
        "0 ms".to_string()
    } else {
        format!("{ms:+} ms")
    }
}

/// Human-readable track label matching the OSC track popover style.
pub fn track_label(track: &MediaTrack) -> String {
    let mut parts: Vec<String> = Vec::new();
    if let Some(title) = track.title.as_deref().filter(|t| !t.is_empty()) {
        parts.push(title.to_string());
    }
    if let Some(lang) = track.lang.as_deref().filter(|l| !l.is_empty()) {
        if !parts.iter().any(|p| p.eq_ignore_ascii_case(lang)) {
            parts.push(lang.to_string());
        }
    }
    if let Some(codec) = track.codec.as_deref().filter(|c| !c.is_empty()) {
        parts.push(codec.to_string());
    }
    if track.external {
        parts.push("external".to_string());
    }
    if parts.is_empty() {
        format!("Track {}", track.id)
    } else {
        format!("#{} {}", track.id, parts.join(" · "))
    }
}

fn is_local_path(path: &str) -> bool {
    !path.contains("://")
}

/// Pure description of the Play Mode context menu. Accelerators mirror the bindings in
/// `apps/desktop/src/lib/shortcuts.ts` (display only: the web view handles the keys).
pub fn build_player_menu(ctx: &PlayerMenuContext) -> Vec<MenuNode> {
    let snap = &ctx.snapshot;
    let has_media = snap.path.is_some();
    let mut root = Vec::new();

    root.push(action(
        "togglePause",
        if snap.paused || snap.eof_reached {
            "Play"
        } else {
            "Pause"
        },
        Some("Space"),
    ));
    root.push(action("stop", "Stop and Close", None));
    root.push(MenuNode::Separator);

    root.push(submenu(
        "Seek",
        vec![
            action("seek:5", "Forward 5 Seconds", Some("Right")),
            action("seek:-5", "Back 5 Seconds", Some("Left")),
            action("seek:1", "Forward 1 Second", Some("Shift+Right")),
            action("seek:-1", "Back 1 Second", Some("Shift+Left")),
            MenuNode::Separator,
            action("frameStep", "Next Frame", Some(".")),
            action("frameBackStep", "Previous Frame", Some(",")),
        ],
    ));

    let mut speed = Vec::new();
    for preset in SPEED_PRESETS {
        speed.push(check(
            format!("speed:{preset}"),
            format_speed(preset),
            None,
            (snap.speed - preset).abs() < 1e-3,
        ));
    }
    speed.push(MenuNode::Separator);
    speed.push(action("speedDelta:0.25", "Faster", Some("]")));
    speed.push(action("speedDelta:-0.25", "Slower", Some("[")));
    speed.push(action("resetSpeed", "Reset Speed", Some("Backspace")));
    root.push(submenu(
        format!("Speed ({})", format_speed(snap.speed)),
        speed,
    ));
    root.push(MenuNode::Separator);

    let audio_tracks: Vec<&MediaTrack> = snap
        .tracks
        .iter()
        .filter(|t| t.track_type == TrackType::Audio)
        .collect();
    let mut audio = vec![check(
        "audio:off",
        "Off",
        None,
        snap.active_audio_id.is_none(),
    )];
    for track in &audio_tracks {
        audio.push(check(
            format!("audio:{}", track.id),
            track_label(track),
            None,
            snap.active_audio_id == Some(track.id),
        ));
    }
    audio.push(MenuNode::Separator);
    audio.push(action("cycleAudio", "Next Audio Track", Some("A")));
    audio.push(check("mute", "Mute", Some("M"), snap.muted));
    audio.push(action("volume:5", "Volume Up", Some("Up")));
    audio.push(action("volume:-5", "Volume Down", Some("Down")));
    audio.push(MenuNode::Separator);
    audio.push(MenuNode::Action {
        id: "audioDelayInfo".to_string(),
        label: format!("Audio Delay: {}", format_delay(snap.audio_delay)),
        accelerator: None,
        enabled: false,
    });
    audio.push(action("audioDelay:0.1", "Audio Delay +100 ms", None));
    audio.push(action("audioDelay:-0.1", "Audio Delay -100 ms", None));
    audio.push(action("audioDelayReset", "Reset Audio Delay", None));
    root.push(submenu("Audio", audio));

    let sub_tracks: Vec<&MediaTrack> = snap
        .tracks
        .iter()
        .filter(|t| t.track_type == TrackType::Sub)
        .collect();
    let mut subs = vec![check("sub:off", "Off", None, snap.active_sub_id.is_none())];
    for track in &sub_tracks {
        subs.push(check(
            format!("sub:{}", track.id),
            track_label(track),
            None,
            snap.active_sub_id == Some(track.id),
        ));
    }
    subs.push(MenuNode::Separator);
    subs.push(check(
        "subVisibility",
        "Show Subtitles",
        Some("V"),
        snap.sub_visible,
    ));
    subs.push(action("cycleSub", "Next Subtitle Track", Some("J")));
    subs.push(action("subLoad", "Load External Subtitle…", None));
    subs.push(MenuNode::Separator);
    subs.push(MenuNode::Action {
        id: "subDelayInfo".to_string(),
        label: format!("Subtitle Delay: {}", format_delay(snap.sub_delay)),
        accelerator: None,
        enabled: false,
    });
    subs.push(action("subDelay:0.1", "Subtitle Delay +100 ms", Some("X")));
    subs.push(action("subDelay:-0.1", "Subtitle Delay -100 ms", Some("Z")));
    subs.push(action("subDelayReset", "Reset Subtitle Delay", None));
    root.push(submenu("Subtitles", subs));

    let aspect_auto = ctx.aspect_override.is_none_or(|v| v <= 0.0);
    let mut aspect = vec![check("aspect:auto", "Default", None, aspect_auto)];
    for (name, ratio) in ASPECT_PRESETS {
        aspect.push(check(
            format!("aspect:{name}"),
            name,
            None,
            ctx.aspect_override
                .is_some_and(|v| v > 0.0 && (v - ratio).abs() < 0.01),
        ));
    }
    root.push(submenu(
        "Video",
        vec![
            submenu("Aspect Ratio", aspect),
            MenuNode::Separator,
            action("scale:0.5", "Half Size", Some("CmdOrCtrl+1")),
            action("scale:1", "Original Size", Some("CmdOrCtrl+2")),
            action("scale:2", "Double Size", Some("CmdOrCtrl+3")),
            MenuNode::Separator,
            action("screenshot", "Take Screenshot", Some("S")),
        ],
    ));

    let upscale_unavailable = ctx.upscale.auto_bypassed
        || ctx.upscale.bypass_kind.is_some()
        || ctx.upscale.bypass_reason.is_some();
    let mut upscale = Vec::new();
    if let Some(reason) = ctx.upscale.bypass_reason.as_deref() {
        upscale.push(MenuNode::Action {
            id: "upscaleInfo".to_string(),
            label: reason.to_string(),
            accelerator: None,
            enabled: false,
        });
        upscale.push(MenuNode::Separator);
    }
    for preset in UPSCALE_PRESETS {
        upscale.push(MenuNode::Check {
            id: format!("upscale:{}", upscale_preset_id(preset)),
            label: upscale_preset_label(preset).to_string(),
            accelerator: None,
            checked: ctx.upscale.selected_preset == preset,
            enabled: preset == UpscalePreset::Off || !upscale_unavailable,
        });
    }
    upscale.push(MenuNode::Separator);
    upscale.push(MenuNode::Check {
        id: "splitCompare".to_string(),
        label: "A/B Split Compare".to_string(),
        accelerator: None,
        checked: ctx.upscale.split_compare,
        enabled: ctx.upscale.effective_preset != UpscalePreset::Off,
    });
    let upscale_title = match (ctx.upscale.selected_preset, ctx.upscale.auto_bypassed) {
        (UpscalePreset::Off, _) => "Super-Resolution".to_string(),
        (_, true) => "Super-Resolution (Bypassed)".to_string(),
        (preset, false) => format!("Super-Resolution ({})", upscale_preset_label(preset)),
    };
    root.push(submenu(upscale_title, upscale));
    root.push(MenuNode::Separator);

    root.push(submenu(
        "Window",
        vec![
            check("fullscreen", "Fullscreen", Some("F"), ctx.ui.fullscreen),
            check(
                "pin",
                "Float on Top",
                Some("CmdOrCtrl+Shift+P"),
                ctx.ui.pinned,
            ),
            // No `Escape` accelerator: it would compete with closing the menu, and the web view
            // treats Esc contextually (popover, fullscreen, then mini player).
            action("miniPlayer", "Mini Player", None),
        ],
    ));
    root.push(check(
        "stats",
        "Stats for Nerds",
        Some("I"),
        ctx.ui.stats_visible,
    ));
    root.push(MenuNode::Separator);
    root.push(action("copyTimestamp", "Copy Current Timestamp", None));
    if snap.path.as_deref().is_some_and(is_local_path) {
        root.push(action("copyPath", "Copy File Path", None));
    }

    if !has_media {
        disable_media_items(&mut root);
    }
    root
}

/// Without loaded media only window and stats toggles stay enabled.
fn disable_media_items(nodes: &mut [MenuNode]) {
    for node in nodes {
        match node {
            MenuNode::Action { id, enabled, .. } | MenuNode::Check { id, enabled, .. } => {
                if !matches!(id.as_str(), "stop" | "fullscreen" | "pin" | "stats") {
                    *enabled = false;
                }
            }
            MenuNode::Submenu {
                label,
                enabled,
                children,
            } => {
                if label != "Window" {
                    *enabled = false;
                }
                disable_media_items(children);
            }
            MenuNode::Separator => {}
        }
    }
}

/// Converts the pure model into a Tauri menu ready for `popup_menu`.
#[cfg(desktop)]
pub fn to_tauri_menu<R: Runtime>(app: &AppHandle<R>, nodes: &[MenuNode]) -> tauri::Result<Menu<R>> {
    let items = build_items(app, nodes)?;
    let refs: Vec<&dyn IsMenuItem<R>> = items.iter().map(|i| i as &dyn IsMenuItem<R>).collect();
    Menu::with_items(app, &refs)
}

#[cfg(desktop)]
fn build_items<R: Runtime>(
    app: &AppHandle<R>,
    nodes: &[MenuNode],
) -> tauri::Result<Vec<MenuItemKind<R>>> {
    let mut out = Vec::with_capacity(nodes.len());
    for node in nodes {
        let item = match node {
            MenuNode::Action {
                id,
                label,
                accelerator,
                enabled,
            } => MenuItemKind::MenuItem(MenuItem::with_id(
                app,
                format!("{MENU_ID_PREFIX}{id}"),
                label,
                *enabled,
                *accelerator,
            )?),
            MenuNode::Check {
                id,
                label,
                accelerator,
                checked,
                enabled,
            } => MenuItemKind::Check(CheckMenuItem::with_id(
                app,
                format!("{MENU_ID_PREFIX}{id}"),
                label,
                *enabled,
                *checked,
                *accelerator,
            )?),
            MenuNode::Submenu {
                label,
                enabled,
                children,
            } => {
                let kids = build_items(app, children)?;
                let refs: Vec<&dyn IsMenuItem<R>> =
                    kids.iter().map(|i| i as &dyn IsMenuItem<R>).collect();
                MenuItemKind::Submenu(Submenu::with_items(app, label, *enabled, &refs)?)
            }
            MenuNode::Separator => MenuItemKind::Predefined(PredefinedMenuItem::separator(app)?),
        };
        out.push(item);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn track(id: i64, kind: TrackType, title: &str, lang: &str) -> MediaTrack {
        MediaTrack {
            id,
            track_type: kind,
            title: (!title.is_empty()).then(|| title.to_string()),
            lang: (!lang.is_empty()).then(|| lang.to_string()),
            codec: None,
            selected: false,
            default: false,
            external: false,
        }
    }

    fn ctx() -> PlayerMenuContext {
        let snapshot = PlaybackSnapshot {
            path: Some("/videos/clip.mkv".to_string()),
            speed: 1.5,
            muted: true,
            sub_visible: true,
            sub_delay: 0.2,
            audio_delay: -0.1,
            tracks: vec![
                track(1, TrackType::Video, "", ""),
                track(1, TrackType::Audio, "Japanese", "jpn"),
                track(2, TrackType::Audio, "Commentary", "eng"),
                track(1, TrackType::Sub, "Full", "eng"),
                track(2, TrackType::Sub, "", "jpn"),
            ],
            active_audio_id: Some(2),
            active_sub_id: None,
            ..PlaybackSnapshot::default()
        };
        PlayerMenuContext {
            snapshot,
            upscale: UpscaleStatus {
                selected_preset: UpscalePreset::AnimeDenoise,
                effective_preset: UpscalePreset::AnimeDenoise,
                split_compare: true,
                ..UpscaleStatus::default()
            },
            ui: PlayerMenuUiState {
                fullscreen: false,
                pinned: true,
                stats_visible: true,
            },
            aspect_override: Some(16.0 / 9.0),
        }
    }

    fn find<'a>(nodes: &'a [MenuNode], wanted: &str) -> Option<&'a MenuNode> {
        for node in nodes {
            match node {
                MenuNode::Action { id, .. } | MenuNode::Check { id, .. } if id == wanted => {
                    return Some(node)
                }
                MenuNode::Submenu { children, .. } => {
                    if let Some(found) = find(children, wanted) {
                        return Some(found);
                    }
                }
                _ => {}
            }
        }
        None
    }

    fn submenu_labels(nodes: &[MenuNode]) -> Vec<String> {
        nodes
            .iter()
            .filter_map(|n| match n {
                MenuNode::Submenu { label, .. } => Some(label.clone()),
                _ => None,
            })
            .collect()
    }

    fn is_checked(nodes: &[MenuNode], id: &str) -> bool {
        match find(nodes, id) {
            Some(MenuNode::Check { checked, .. }) => *checked,
            other => panic!("{id} is not a check item: {other:?}"),
        }
    }

    fn accel(nodes: &[MenuNode], id: &str) -> Option<&'static str> {
        match find(nodes, id) {
            Some(MenuNode::Action { accelerator, .. } | MenuNode::Check { accelerator, .. }) => {
                *accelerator
            }
            other => panic!("{id} missing: {other:?}"),
        }
    }

    #[test]
    fn menu_reflects_tracks_speed_upscale_and_ui_state() {
        let menu = build_player_menu(&ctx());

        assert_eq!(
            submenu_labels(&menu),
            vec![
                "Seek",
                "Speed (1.5x)",
                "Audio",
                "Subtitles",
                "Video",
                "Super-Resolution (Denoise & Restore (Anime4K))",
                "Window",
            ]
        );
        assert!(matches!(
            find(&menu, "togglePause"),
            Some(MenuNode::Action { label, .. }) if label == "Pause"
        ));

        assert!(is_checked(&menu, "speed:1.5"));
        assert!(!is_checked(&menu, "speed:1"));

        assert!(is_checked(&menu, "audio:2"));
        assert!(!is_checked(&menu, "audio:1"));
        assert!(!is_checked(&menu, "audio:off"));
        assert!(is_checked(&menu, "mute"));

        assert!(is_checked(&menu, "sub:off"));
        assert!(!is_checked(&menu, "sub:1"));
        assert!(is_checked(&menu, "subVisibility"));
        assert!(matches!(
            find(&menu, "subDelayInfo"),
            Some(MenuNode::Action { label, enabled: false, .. }) if label == "Subtitle Delay: +200 ms"
        ));
        assert!(matches!(
            find(&menu, "audioDelayInfo"),
            Some(MenuNode::Action { label, .. }) if label == "Audio Delay: -100 ms"
        ));
        assert!(matches!(
            find(&menu, "audio:1"),
            Some(MenuNode::Check { label, .. }) if label == "#1 Japanese · jpn"
        ));

        assert!(is_checked(&menu, "aspect:16:9"));
        assert!(!is_checked(&menu, "aspect:auto"));

        assert!(is_checked(&menu, "upscale:animeDenoise"));
        assert!(!is_checked(&menu, "upscale:off"));
        assert!(is_checked(&menu, "splitCompare"));

        assert!(!is_checked(&menu, "fullscreen"));
        assert!(is_checked(&menu, "pin"));
        assert!(is_checked(&menu, "stats"));
        assert!(find(&menu, "copyPath").is_some());
    }

    #[test]
    fn accelerators_match_web_view_key_bindings() {
        let menu = build_player_menu(&ctx());
        for (id, expected) in [
            ("togglePause", "Space"),
            ("seek:5", "Right"),
            ("seek:-5", "Left"),
            ("seek:1", "Shift+Right"),
            ("seek:-1", "Shift+Left"),
            ("frameStep", "."),
            ("frameBackStep", ","),
            ("speedDelta:0.25", "]"),
            ("speedDelta:-0.25", "["),
            ("resetSpeed", "Backspace"),
            ("mute", "M"),
            ("cycleAudio", "A"),
            ("volume:5", "Up"),
            ("volume:-5", "Down"),
            ("subVisibility", "V"),
            ("cycleSub", "J"),
            ("subDelay:0.1", "X"),
            ("subDelay:-0.1", "Z"),
            ("scale:0.5", "CmdOrCtrl+1"),
            ("scale:1", "CmdOrCtrl+2"),
            ("scale:2", "CmdOrCtrl+3"),
            ("screenshot", "S"),
            ("fullscreen", "F"),
            ("pin", "CmdOrCtrl+Shift+P"),
            ("stats", "I"),
        ] {
            assert_eq!(accel(&menu, id), Some(expected), "accelerator for {id}");
        }
    }

    #[test]
    fn every_accelerator_uses_tokens_the_native_menu_backend_understands() {
        // Subset of `muda` accelerator names (modifiers + keys) used by this menu.
        const MODIFIERS: [&str; 2] = ["Shift", "CmdOrCtrl"];
        const KEYS: [&str; 17] = [
            "Space",
            "Left",
            "Right",
            "Up",
            "Down",
            "Backspace",
            ".",
            ",",
            "[",
            "]",
            "1",
            "2",
            "3",
            "A",
            "F",
            "I",
            "J",
        ];
        const MORE_KEYS: [&str; 6] = ["M", "P", "S", "V", "X", "Z"];
        fn walk(nodes: &[MenuNode]) {
            for node in nodes {
                match node {
                    MenuNode::Action {
                        accelerator: Some(a),
                        ..
                    }
                    | MenuNode::Check {
                        accelerator: Some(a),
                        ..
                    } => {
                        let mut tokens: Vec<&str> = a.split('+').collect();
                        let key = tokens.pop().unwrap();
                        assert!(
                            KEYS.contains(&key) || MORE_KEYS.contains(&key),
                            "unsupported key in {a}"
                        );
                        for m in tokens {
                            assert!(MODIFIERS.contains(&m), "unsupported modifier in {a}");
                        }
                    }
                    MenuNode::Submenu { children, .. } => walk(children),
                    _ => {}
                }
            }
        }
        walk(&build_player_menu(&ctx()));
    }

    #[test]
    fn bypassed_upscale_and_streams_adjust_titles_and_hide_path_copy() {
        let mut c = ctx();
        c.snapshot.path = Some("https://media.example/stream?api_key=secret".to_string());
        c.snapshot.paused = true;
        c.upscale.auto_bypassed = true;
        c.upscale.effective_preset = UpscalePreset::Off;
        c.upscale.bypass_reason = Some("Bypassed for native 2160p source".to_string());
        c.aspect_override = Some(-1.0);
        let menu = build_player_menu(&c);

        assert!(submenu_labels(&menu).contains(&"Super-Resolution (Bypassed)".to_string()));
        assert!(matches!(
            find(&menu, "upscaleInfo"),
            Some(MenuNode::Action { label, enabled: false, .. }) if label.contains("2160p")
        ));
        assert!(matches!(
            find(&menu, "upscale:animeClean"),
            Some(MenuNode::Check { enabled: false, .. })
        ));
        assert!(matches!(
            find(&menu, "upscale:off"),
            Some(MenuNode::Check { enabled: true, .. })
        ));
        assert!(matches!(
            find(&menu, "splitCompare"),
            Some(MenuNode::Check { enabled: false, .. })
        ));
        assert!(matches!(
            find(&menu, "togglePause"),
            Some(MenuNode::Action { label, .. }) if label == "Play"
        ));
        assert!(is_checked(&menu, "aspect:auto"));
        assert!(
            find(&menu, "copyPath").is_none(),
            "never copy tokenized stream URLs"
        );
    }

    #[test]
    fn idle_menu_disables_media_actions_but_keeps_window_toggles() {
        let mut c = ctx();
        c.snapshot = PlaybackSnapshot::default();
        c.upscale = UpscaleStatus::default();
        let menu = build_player_menu(&c);

        let enabled = |id: &str| match find(&menu, id) {
            Some(MenuNode::Action { enabled, .. } | MenuNode::Check { enabled, .. }) => *enabled,
            other => panic!("{id} missing: {other:?}"),
        };
        assert!(!enabled("togglePause"));
        assert!(!enabled("screenshot"));
        assert!(enabled("fullscreen"));
        assert!(enabled("stats"));
        assert!(matches!(
            find(&menu, "splitCompare"),
            Some(MenuNode::Check { enabled: false, .. })
        ));
    }
}
