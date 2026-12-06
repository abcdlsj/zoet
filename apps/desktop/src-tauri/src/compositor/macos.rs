use std::cell::Cell;
use std::collections::HashMap;
use std::ffi::c_void;
use std::sync::atomic::{AtomicIsize, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use objc2::ffi::{
    objc_getAssociatedObject, objc_setAssociatedObject, OBJC_ASSOCIATION_RETAIN_NONATOMIC,
};
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, Bool, MessageReceiver, NSObject};
use objc2::{define_class, msg_send, sel, DefinedClass, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSAppearance, NSAppearanceCustomization, NSApplication, NSAutoresizingMaskOptions, NSColor,
    NSView, NSVisualEffectBlendingMode, NSVisualEffectMaterial, NSVisualEffectState,
    NSVisualEffectView, NSWindow, NSWindowButton, NSWindowCollectionBehavior, NSWindowOrderingMode,
    NSWindowStyleMask,
};
use objc2_foundation::{
    NSNotification, NSNotificationCenter, NSNumber, NSPoint, NSRect, NSSize, NSString,
};
use objc2_quartz_core::CAMetalLayer;
use tauri::WebviewWindow;
use tracing::{debug, info, warn};
use zoet_player_core::{ViewportRect, WindowMode};

use super::{GlassMaterial, HudGlassSurface};

/// Unified header height across Browse, Play TopBar, and Settings windows.
const ZOET_HEADER_HEIGHT: f64 = 48.0;
const ZOET_TRAFFIC_LIGHT_LEFT: f64 = 16.0;

static TRAFFIC_LIGHT_KEEPER_KEY: u8 = 0;

struct TrafficLightKeeperIvars {
    window: *const NSWindow, // non-owning; associated object releases when window deallocates
    header_height: f64,
    left_inset: f64,
    applying: Cell<bool>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = TrafficLightKeeperIvars]
    #[name = "ZoetTrafficLightKeeper"]
    struct ZoetTrafficLightKeeper;

    impl ZoetTrafficLightKeeper {
        #[unsafe(method(realign:))]
        fn realign(&self, _note: Option<&NSNotification>) {
            self.realign_now();
        }
    }
);

impl Drop for ZoetTrafficLightKeeper {
    fn drop(&mut self) {
        let nc = NSNotificationCenter::defaultCenter();
        unsafe {
            nc.removeObserver(self);
        }
    }
}

impl ZoetTrafficLightKeeper {
    fn new(
        mtm: MainThreadMarker,
        window: &NSWindow,
        header_height: f64,
        left_inset: f64,
    ) -> Retained<Self> {
        let this = mtm.alloc::<Self>().set_ivars(TrafficLightKeeperIvars {
            window: window as *const NSWindow,
            header_height,
            left_inset,
            applying: Cell::new(false),
        });
        let keeper: Retained<Self> = unsafe { msg_send![super(this), init] };

        let nc = NSNotificationCenter::defaultCenter();
        let names = [
            "NSWindowDidResizeNotification",
            "NSWindowDidEndLiveResizeNotification",
            "NSWindowDidBecomeKeyNotification",
            "NSWindowDidResignKeyNotification",
            "NSWindowDidExitFullScreenNotification",
            "NSWindowDidDeminiaturizeNotification",
        ];
        let win_obj: &AnyObject = window;
        for name in names {
            let ns_name = NSString::from_str(name);
            unsafe {
                nc.addObserver_selector_name_object(
                    &keeper,
                    sel!(realign:),
                    Some(&ns_name),
                    Some(win_obj),
                );
            }
        }
        if let Some(container) = window
            .standardWindowButton(NSWindowButton::CloseButton)
            .and_then(|b| unsafe { b.superview() })
            .and_then(|tb| unsafe { tb.superview() })
        {
            container.setPostsFrameChangedNotifications(true);
            let container_obj: &AnyObject = &container;
            let frame_note = NSString::from_str("NSViewFrameDidChangeNotification");
            unsafe {
                nc.addObserver_selector_name_object(
                    &keeper,
                    sel!(realign:),
                    Some(&frame_note),
                    Some(container_obj),
                );
            }
        }
        keeper.realign_now();
        keeper
    }

    fn realign_now(&self) {
        let ivars = self.ivars();
        if ivars.applying.get() || ivars.window.is_null() {
            return;
        }
        ivars.applying.set(true);
        let win: &NSWindow = unsafe { &*ivars.window };
        align_traffic_lights_on_window(win, ivars.header_height, ivars.left_inset);
        ivars.applying.set(false);
    }
}

/// Aligns native traffic-light frames vertically on `header_height` without attaching an
/// `NSToolbar` (keeping macOS 26 corners compact) and without touching button alpha/enabled
/// state (preserving Play Mode HUD auto-hide).
fn align_traffic_lights_on_window(window: &NSWindow, header_height: f64, left_inset: f64) -> bool {
    let mask = window.styleMask();
    if !mask.contains(NSWindowStyleMask::Titled) || mask.contains(NSWindowStyleMask::FullScreen) {
        return false;
    }
    let (Some(close_btn), Some(mini_btn), Some(zoom_btn)) = (
        window.standardWindowButton(NSWindowButton::CloseButton),
        window.standardWindowButton(NSWindowButton::MiniaturizeButton),
        window.standardWindowButton(NSWindowButton::ZoomButton),
    ) else {
        return false;
    };
    let Some(titlebar_view) = (unsafe { close_btn.superview() }) else {
        return false;
    };
    let Some(container) = (unsafe { titlebar_view.superview() }) else {
        return false;
    };
    let Some(theme_frame) = (unsafe { container.superview() }) else {
        return false;
    };

    let mut c_frame = container.frame();
    let tf_bounds = theme_frame.bounds();
    let close_frame = close_btn.frame();
    if c_frame.size.height <= 0.0 || close_frame.size.height <= 0.0 {
        return false;
    }

    let target_origin_y = tf_bounds.size.height - header_height;
    if (c_frame.origin.y - target_origin_y).abs() > 0.5
        || (c_frame.size.height - header_height).abs() > 0.5
    {
        c_frame.origin.y = target_origin_y;
        c_frame.size.height = header_height;
        container.setFrame(c_frame);
    }

    let tb_bounds = titlebar_view.bounds();
    let top_inset = ((header_height - close_frame.size.height) / 2.0).round();
    let target_y = (tb_bounds.size.height - top_inset - close_frame.size.height).round();
    let raw_pitch = mini_btn.frame().origin.x - close_frame.origin.x;
    let pitch = if raw_pitch > 0.0 { raw_pitch } else { 20.0 };

    for (i, btn) in [close_btn, mini_btn, zoom_btn].into_iter().enumerate() {
        let mut bf = btn.frame();
        let target_x = left_inset + pitch * (i as f64);
        if (bf.origin.x - target_x).abs() > 0.5 || (bf.origin.y - target_y).abs() > 0.5 {
            bf.origin.x = target_x;
            bf.origin.y = target_y;
            btn.setFrame(bf);
        }
    }
    true
}

fn install_traffic_light_keeper(
    mtm: MainThreadMarker,
    window: &NSWindow,
    header_height: f64,
    left_inset: f64,
) -> bool {
    if !window.styleMask().contains(NSWindowStyleMask::Titled)
        || window
            .standardWindowButton(NSWindowButton::CloseButton)
            .is_none()
    {
        return false;
    }
    let win_ptr = (window as *const NSWindow) as *mut AnyObject;
    let key_ptr = &raw const TRAFFIC_LIGHT_KEEPER_KEY as *const c_void;
    let existing = unsafe { objc_getAssociatedObject(win_ptr, key_ptr) };
    if !existing.is_null() {
        let keeper: &ZoetTrafficLightKeeper =
            unsafe { &*(existing as *const ZoetTrafficLightKeeper) };
        keeper.realign_now();
        return true;
    }
    let keeper = ZoetTrafficLightKeeper::new(mtm, window, header_height, left_inset);
    unsafe {
        objc_setAssociatedObject(
            win_ptr,
            key_ptr,
            Retained::as_ptr(&keeper) as *mut AnyObject,
            OBJC_ASSOCIATION_RETAIN_NONATOMIC,
        );
    }
    true
}

/// macOS 26 `NSGlassEffectViewStyleRegular` raw enum value from `NSGlassEffectView.h`.
const NS_GLASS_EFFECT_STYLE_REGULAR: isize = 0;

/// macOS AppKit compositor layering:
/// 0. `BrowseGlassBackdrop` (`NSGlassEffectView` on macOS 26+, `NSVisualEffectView` on < 26)
/// 1. `MpvContainerView` (`CAMetalLayer` hosting `libmpv` `vo=gpu-next` / `macvk`)
/// 2. `HudGlassContainer` (`NSGlassEffectContainerView` on macOS 26+, plain `NSView` on < 26)
///    hosting native `NSGlassEffectView` / `NSVisualEffectView` backdrops for Play Mode HUD pills
/// 3. Transparent `WKWebView` (top layer; owns 100% of user input & text rendering)
///
/// Safety invariant: All AppKit object pointers are dereferenced strictly on the macOS main thread
/// during Tauri `setup()` or via `window.run_on_main_thread`.
pub struct MacCompositor {
    glass_material: GlassMaterial,
    browse_glass_ptr: AtomicIsize,
    container_ptr: AtomicIsize,
    hud_glass_root_ptr: AtomicIsize,
    hud_glass_host_ptr: AtomicIsize,
    hud_glass_views: Arc<Mutex<HashMap<String, isize>>>,
    mpv_window_ptr: AtomicIsize,
}

impl MacCompositor {
    pub fn attach(window: &WebviewWindow) -> Result<Self, String> {
        let mtm = MainThreadMarker::new()
            .ok_or_else(|| "MacCompositor::attach must be called on the main thread".to_string())?;

        let raw_window = window
            .ns_window()
            .map_err(|e| format!("failed to get NSWindow: {e}"))?;
        if raw_window.is_null() {
            return Err("NSWindow handle is null".to_string());
        }

        // SAFETY: Valid NSWindow pointer owned by Tauri on the main thread.
        let ns_window: &NSWindow = unsafe { &*(raw_window as *const NSWindow) };
        ns_window.setOpaque(false);
        ns_window.setBackgroundColor(Some(&NSColor::clearColor()));
        install_traffic_light_keeper(mtm, ns_window, ZOET_HEADER_HEIGHT, ZOET_TRAFFIC_LIGHT_LEFT);

        let content_view = ns_window
            .contentView()
            .ok_or_else(|| "NSWindow has no contentView".to_string())?;
        content_view.setWantsLayer(true);

        let webview_cfg = configure_native_webviews(&content_view);
        info!(
            high_refresh_unlocked = webview_cfg.high_refresh_unlocked,
            overscroll_disabled = webview_cfg.overscroll_disabled,
            "configured main WKWebView transparency, 120Hz ProMotion, and overscroll"
        );

        let bounds = content_view.bounds();
        let glass_material = detect_glass_material();

        // Layer 0: Native Browse Mode window glass backdrop (Liquid Glass on macOS 26+, Vibrancy on < 26).
        let browse_glass = create_browse_glass_view(mtm, bounds, glass_material);

        // Layer 1: `MpvContainerView` backed by a CAMetalLayer (starts hidden in Browse Mode).
        // Paint the backing layer opaque black (matching mpv's `#000000` background and Windows'
        // `BLACK_BRUSH`) so Play Mode never exposes raw window transparency before mpv presents
        // its first Metal frame.
        let container: Retained<NSView> = NSView::initWithFrame(NSView::alloc(mtm), bounds);
        container.setWantsLayer(true);
        let metal_layer = CAMetalLayer::new();
        metal_layer.setContentsScale(ns_window.backingScaleFactor());
        unsafe {
            let black = NSColor::blackColor();
            let black_cg: *const c_void = msg_send![&*black, CGColor];
            let _: () = msg_send![&*metal_layer, setBackgroundColor: black_cg];
        }
        container.setLayer(Some(&metal_layer));
        container.setAutoresizingMask(
            NSAutoresizingMaskOptions::ViewWidthSizable
                | NSAutoresizingMaskOptions::ViewHeightSizable,
        );
        container.setHidden(true);

        // Layer 2: Play Mode HUD glass container (`NSGlassEffectContainerView` on macOS 26+).
        let (hud_glass_root, hud_glass_host) =
            create_hud_glass_container(mtm, bounds, glass_material);
        hud_glass_root.setHidden(true);

        // Insert Layers 0 -> 1 -> 2 strictly below WKWebView in `content_view`.
        let subviews = content_view.subviews();
        if let Some(first_subview) = subviews.firstObject() {
            content_view.addSubview_positioned_relativeTo(
                &browse_glass,
                NSWindowOrderingMode::Below,
                Some(&first_subview),
            );
            content_view.addSubview_positioned_relativeTo(
                &container,
                NSWindowOrderingMode::Above,
                Some(&browse_glass),
            );
            content_view.addSubview_positioned_relativeTo(
                &hud_glass_root,
                NSWindowOrderingMode::Above,
                Some(&container),
            );
        } else {
            content_view.addSubview(&browse_glass);
            content_view.addSubview(&container);
            content_view.addSubview(&hud_glass_root);
        }

        let browse_glass_raw = Retained::as_ptr(&browse_glass) as isize;
        let container_raw = Retained::as_ptr(&container) as isize;
        let hud_root_raw = Retained::as_ptr(&hud_glass_root) as isize;
        let hud_host_raw = Retained::as_ptr(&hud_glass_host) as isize;

        info!(
            ?glass_material,
            "macOS compositor attached with native glass chrome and MpvContainerView"
        );

        Ok(Self {
            glass_material,
            browse_glass_ptr: AtomicIsize::new(browse_glass_raw),
            container_ptr: AtomicIsize::new(container_raw),
            hud_glass_root_ptr: AtomicIsize::new(hud_root_raw),
            hud_glass_host_ptr: AtomicIsize::new(hud_host_raw),
            hud_glass_views: Arc::new(Mutex::new(HashMap::new())),
            mpv_window_ptr: AtomicIsize::new(0),
        })
    }

    pub fn wid(&self) -> i64 {
        self.container_ptr.load(Ordering::Acquire) as i64
    }

    pub fn glass_material(&self) -> GlassMaterial {
        self.glass_material
    }

    /// Reparents `mpv 0.42`'s `macvk` Metal view into `MpvContainerView` when upstream
    /// libmpv creates an auxiliary `NSWindow` instead of honoring `wid` directly (ADR-002).
    pub fn attach_mpv_window(
        &self,
        window: &WebviewWindow,
        mpv_window_id: i64,
        mode: WindowMode,
        mini_rect: Option<ViewportRect>,
    ) {
        let container_raw = self.container_ptr.load(Ordering::Acquire);
        let browse_raw = self.browse_glass_ptr.load(Ordering::Acquire);
        let hud_root_raw = self.hud_glass_root_ptr.load(Ordering::Acquire);
        if container_raw == 0 || mpv_window_id == 0 {
            return;
        }
        if self.mpv_window_ptr.load(Ordering::Acquire) == mpv_window_id as isize {
            return;
        }

        self.mpv_window_ptr
            .store(mpv_window_id as isize, Ordering::Release);

        let win_handle = window.clone();
        let _ = window.run_on_main_thread(move || {
            let Some(mtm) = MainThreadMarker::new() else {
                return;
            };
            let Ok(host_raw) = win_handle.ns_window() else {
                return;
            };
            if host_raw as i64 == mpv_window_id {
                debug!("libmpv macvk rendered directly into host NSWindow");
                return;
            }

            let Some(mpv_window) = find_live_window(mtm, mpv_window_id as isize) else {
                warn!("mpv window-id {mpv_window_id:#x} not found in NSApplication.windows");
                return;
            };

            let host_window: &NSWindow = unsafe { &*(host_raw as *const NSWindow) };
            let container: &NSView = unsafe { &*(container_raw as *const NSView) };
            let browse_glass: &NSView = unsafe { &*(browse_raw as *const NSView) };
            let hud_root: &NSView = unsafe { &*(hud_root_raw as *const NSView) };

            if let Some(mpv_view) = mpv_window.contentView() {
                let placeholder: Retained<NSView> =
                    NSView::initWithFrame(NSView::alloc(mtm), mpv_view.frame());
                mpv_window.setContentView(Some(&placeholder));

                mpv_view.removeFromSuperview();
                mpv_view.setFrame(container.bounds());
                mpv_view.setAutoresizingMask(
                    NSAutoresizingMaskOptions::ViewWidthSizable
                        | NSAutoresizingMaskOptions::ViewHeightSizable,
                );
                container.addSubview(&mpv_view);
            }

            mpv_window.setStyleMask(NSWindowStyleMask::Borderless);
            mpv_window.setOpaque(false);
            mpv_window.setBackgroundColor(Some(&NSColor::clearColor()));
            mpv_window.setAlphaValue(0.0);
            mpv_window.setHasShadow(false);
            mpv_window.setIgnoresMouseEvents(true);
            unsafe {
                mpv_window.setReleasedWhenClosed(false);
            }
            mpv_window.setCollectionBehavior(
                NSWindowCollectionBehavior::Transient
                    | NSWindowCollectionBehavior::IgnoresCycle
                    | NSWindowCollectionBehavior::FullScreenAuxiliary,
            );

            apply_container_geometry(
                host_window,
                browse_glass,
                container,
                hud_root,
                Some(&mpv_window),
                mode,
                mini_rect,
            );
            // SAFETY: Both NSWindows belong to the active AppKit main thread and are live.
            unsafe {
                host_window.addChildWindow_ordered(&mpv_window, NSWindowOrderingMode::Below);
            }
            info!("reparented libmpv macvk Metal view into Zoet single-window compositor");
        });
    }

    pub fn set_viewport(
        &self,
        window: &WebviewWindow,
        mode: WindowMode,
        mini_rect: Option<ViewportRect>,
    ) {
        let container_raw = self.container_ptr.load(Ordering::Acquire);
        let browse_raw = self.browse_glass_ptr.load(Ordering::Acquire);
        let hud_root_raw = self.hud_glass_root_ptr.load(Ordering::Acquire);
        let mpv_win_raw = self.mpv_window_ptr.load(Ordering::Acquire);
        if container_raw == 0 {
            return;
        }
        let apply = move |mtm: MainThreadMarker, win_handle: &WebviewWindow| {
            let Ok(host_raw) = win_handle.ns_window() else {
                return;
            };
            if host_raw.is_null() {
                return;
            }
            let host_window: &NSWindow = unsafe { &*(host_raw as *const NSWindow) };
            let container: &NSView = unsafe { &*(container_raw as *const NSView) };
            let browse_glass: &NSView = unsafe { &*(browse_raw as *const NSView) };
            let hud_root: &NSView = unsafe { &*(hud_root_raw as *const NSView) };
            let mpv_window = find_live_window(mtm, mpv_win_raw);

            apply_container_geometry(
                host_window,
                browse_glass,
                container,
                hud_root,
                mpv_window.as_deref(),
                mode,
                mini_rect,
            );
        };

        if let Some(mtm) = MainThreadMarker::new() {
            apply(mtm, window);
        } else {
            let win_handle = window.clone();
            let _ = window.run_on_main_thread(move || {
                if let Some(mtm) = MainThreadMarker::new() {
                    apply(mtm, &win_handle);
                }
            });
        }
    }

    pub fn sync_bounds(
        &self,
        window: &WebviewWindow,
        mode: WindowMode,
        mini_rect: Option<ViewportRect>,
    ) {
        self.set_viewport(window, mode, mini_rect);
    }

    /// Updates native `NSGlassEffectView` / `NSVisualEffectView` backdrops behind Play Mode
    /// HUD elements (Floating OSC capsule, OSD pill, quick popovers, skip-intro pill).
    pub fn sync_hud_glass_surfaces(&self, window: &WebviewWindow, surfaces: Vec<HudGlassSurface>) {
        let host_raw = self.hud_glass_host_ptr.load(Ordering::Acquire);
        if host_raw == 0 {
            return;
        }
        let material = self.glass_material;
        let views_map = Arc::clone(&self.hud_glass_views);

        let apply = move |mtm: MainThreadMarker, win_handle: &WebviewWindow| {
            let Ok(ns_win_raw) = win_handle.ns_window() else {
                return;
            };
            if ns_win_raw.is_null() {
                return;
            }
            let host_window: &NSWindow = unsafe { &*(ns_win_raw as *const NSWindow) };
            let Some(content_view) = host_window.contentView() else {
                return;
            };
            let bounds = content_view.bounds();
            let hud_host: &NSView = unsafe { &*(host_raw as *const NSView) };
            let host_bounds = hud_host.bounds();
            let coord_height = if host_bounds.size.height > 1.0 {
                host_bounds.size.height
            } else {
                bounds.size.height
            };

            let Ok(mut map) = views_map.lock() else {
                return;
            };

            let mut active_ids = std::collections::HashSet::with_capacity(surfaces.len());

            for surf in surfaces {
                if surf.width < 2.0 || surf.height < 2.0 || surf.opacity <= 0.01 {
                    continue;
                }
                active_ids.insert(surf.id.clone());

                // Flip top-left web coordinates to AppKit bottom-left coordinates.
                let macos_y = (coord_height - surf.y - surf.height).max(0.0);
                let frame = NSRect::new(
                    NSPoint::new(surf.x, macos_y),
                    NSSize::new(surf.width, surf.height),
                );
                let clamped_radius = surf
                    .corner_radius
                    .min(surf.width * 0.5)
                    .min(surf.height * 0.5)
                    .max(0.0);

                let view_ptr = match map.get(&surf.id).copied() {
                    Some(ptr) => ptr,
                    None => {
                        let created =
                            create_hud_pill_glass_view(mtm, frame, clamped_radius, material);
                        hud_host.addSubview(&created);
                        let ptr = Retained::as_ptr(&created) as isize;
                        map.insert(surf.id.clone(), ptr);
                        ptr
                    }
                };

                let view: &NSView = unsafe { &*(view_ptr as *const NSView) };
                set_view_frame_if_changed(view, frame);
                let target_alpha = surf.opacity.clamp(0.0, 1.0);
                if (view.alphaValue() - target_alpha).abs() > 0.005 {
                    view.setAlphaValue(target_alpha);
                }
                set_view_hidden_if_changed(view, false);
                update_hud_pill_corner_radius(view, clamped_radius, material);
            }

            // Hide any previously created HUD glass surfaces not present in this frame.
            for (id, &ptr) in map.iter() {
                if !active_ids.contains(id) {
                    let view: &NSView = unsafe { &*(ptr as *const NSView) };
                    set_view_hidden_if_changed(view, true);
                }
            }
        };

        if let Some(mtm) = MainThreadMarker::new() {
            apply(mtm, window);
        } else {
            let win_handle = window.clone();
            let _ = window.run_on_main_thread(move || {
                if let Some(mtm) = MainThreadMarker::new() {
                    apply(mtm, &win_handle);
                }
            });
        }
    }

    pub fn set_traffic_lights_visible(&self, window: &WebviewWindow, visible: bool) {
        let win_handle = window.clone();
        let _ = window.run_on_main_thread(move || {
            let Ok(host_raw) = win_handle.ns_window() else {
                return;
            };
            let host_window: &NSWindow = unsafe { &*(host_raw as *const NSWindow) };
            let alpha: f64 = if visible { 1.0 } else { 0.0 };
            for kind in [
                NSWindowButton::CloseButton,
                NSWindowButton::MiniaturizeButton,
                NSWindowButton::ZoomButton,
            ] {
                if let Some(btn) = host_window.standardWindowButton(kind) {
                    btn.setAlphaValue(alpha);
                    btn.setEnabled(visible);
                }
            }
        });
    }
}

/// Activates Zoet on macOS, preferring macOS 14+ Cooperative Activation `[NSApp activate]`
/// so activation yields granted by launchers (Beck / Raycast / Spotlight) or Dock reopen are
/// honored cleanly, with fallback to `activateIgnoringOtherApps:` on macOS < 14.
fn activate_application(mtm: MainThreadMarker) {
    let app = NSApplication::sharedApplication(mtm);
    // SAFETY: Valid AppKit main-thread activation selectors.
    unsafe {
        let responds_activate: bool = msg_send![&*app, respondsToSelector: sel!(activate)];
        if responds_activate {
            let _: () = msg_send![&*app, activate];
        } else {
            let _: () = msg_send![&*app, activateIgnoringOtherApps: true];
        }
    }
}

/// Reliably brings Zoet and its main window to the foreground on macOS.
pub fn activate_and_focus_window(window: &WebviewWindow) {
    let win_handle = window.clone();
    let _ = window.run_on_main_thread(move || {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let _ = win_handle.unminimize();
        let _ = win_handle.show();
        activate_application(mtm);
        if let Ok(host_raw) = win_handle.ns_window() {
            if !host_raw.is_null() {
                let ns_window: &NSWindow = unsafe { &*(host_raw as *const NSWindow) };
                ns_window.makeKeyAndOrderFront(None);
            }
        }
        let _ = win_handle.set_focus();
    });
}

/// Monotonic animation generation guarding rapid open/close sequences on auxiliary windows
/// so a delayed fade-out `orderOut` never hides a freshly re-opened window.
static AUX_WINDOW_ANIM_GEN: AtomicU64 = AtomicU64::new(0);

/// `NSWindowAnimationBehaviorNone` raw value from AppKit (`NSWindow.h`).
const NS_WINDOW_ANIMATION_BEHAVIOR_NONE: isize = 2;

/// Vertical glide offset (in AppKit logical points) for auxiliary window entrance/dismissal.
const AUX_ENTRANCE_OFFSET_Y: f64 = 8.0;
const AUX_DISMISS_OFFSET_Y: f64 = 5.0;
const AUX_ENTRANCE_DURATION_SECS: f64 = 0.145;
const AUX_DISMISS_DURATION_SECS: f64 = 0.095;

/// Attaches the native macOS glass backdrop (`NSGlassEffectView` / `NSVisualEffectView`) to
/// an auxiliary transparent window (e.g. Settings) and suppresses the default AppKit pop zoom
/// so Zoet can drive a fast, unified 120Hz entrance & dismissal transition.
pub fn attach_auxiliary_glass_backdrop(window: &WebviewWindow) {
    let win_handle = window.clone();
    let _ = window.run_on_main_thread(move || {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let Ok(raw_window) = win_handle.ns_window() else {
            return;
        };
        if raw_window.is_null() {
            return;
        }
        // SAFETY: Valid NSWindow pointer owned by Tauri on the main thread.
        let ns_window: &NSWindow = unsafe { &*(raw_window as *const NSWindow) };
        ns_window.setOpaque(false);
        ns_window.setBackgroundColor(Some(&NSColor::clearColor()));
        install_traffic_light_keeper(mtm, ns_window, ZOET_HEADER_HEIGHT, ZOET_TRAFFIC_LIGHT_LEFT);
        ns_window.setAlphaValue(0.0);
        unsafe {
            let _: () = msg_send![
                ns_window,
                setAnimationBehavior: NS_WINDOW_ANIMATION_BEHAVIOR_NONE
            ];
        }

        let Some(content_view) = ns_window.contentView() else {
            return;
        };
        content_view.setWantsLayer(true);
        let _ = configure_native_webviews(&content_view);

        let bounds = content_view.bounds();
        let glass = create_browse_glass_view(mtm, bounds, detect_glass_material());
        let subviews = content_view.subviews();
        if let Some(first_subview) = subviews.firstObject() {
            content_view.addSubview_positioned_relativeTo(
                &glass,
                NSWindowOrderingMode::Below,
                Some(&first_subview),
            );
        } else {
            content_view.addSubview(&glass);
        }
    });
}

/// Presents an auxiliary window (e.g. Settings) centered over `anchor` with a fast, smooth
/// native AppKit fade + subtle vertical glide, or brings it cleanly to front if already open.
pub fn present_auxiliary_window(window: &WebviewWindow, anchor: Option<&WebviewWindow>) {
    let _gen = AUX_WINDOW_ANIM_GEN.fetch_add(1, Ordering::AcqRel) + 1;
    let win_handle = window.clone();
    let anchor_handle = anchor.cloned();

    let _ = window.run_on_main_thread(move || {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let Ok(raw_window) = win_handle.ns_window() else {
            return;
        };
        if raw_window.is_null() {
            return;
        }

        activate_application(mtm);

        let ns_window: &NSWindow = unsafe { &*(raw_window as *const NSWindow) };
        let minimized = win_handle.is_minimized().unwrap_or(false);
        if minimized {
            let _ = win_handle.unminimize();
        }

        // If already visible and settled, just raise and focus without replaying entrance motion.
        if !minimized && ns_window.isVisible() && ns_window.alphaValue() > 0.9 {
            ns_window.makeKeyAndOrderFront(None);
            let _ = win_handle.set_focus();
            return;
        }

        let target_frame = compute_auxiliary_target_frame(ns_window, anchor_handle.as_ref());
        let reduce_motion = prefers_reduced_motion();

        if reduce_motion {
            ns_window.setFrame_display(target_frame, true);
            ns_window.setAlphaValue(0.0);
            ns_window.makeKeyAndOrderFront(None);
            animate_window_transition(ns_window, None, 1.0, 0.08, false);
        } else {
            let mut start_frame = target_frame;
            start_frame.origin.y -= AUX_ENTRANCE_OFFSET_Y;
            ns_window.setFrame_display(start_frame, true);
            ns_window.setAlphaValue(0.0);
            ns_window.makeKeyAndOrderFront(None);
            animate_window_transition(
                ns_window,
                Some(target_frame),
                1.0,
                AUX_ENTRANCE_DURATION_SECS,
                true,
            );
        }

        let _ = win_handle.set_focus();
    });
}

/// Smoothly fades out and hides an auxiliary window without destroying its pre-warmed WebView.
pub fn dismiss_auxiliary_window(window: &WebviewWindow, refocus: Option<&WebviewWindow>) {
    let my_gen = AUX_WINDOW_ANIM_GEN.fetch_add(1, Ordering::AcqRel) + 1;
    let win_handle = window.clone();
    let refocus_handle = refocus.cloned();

    let _ = window.run_on_main_thread(move || {
        let Ok(raw_window) = win_handle.ns_window() else {
            return;
        };
        if raw_window.is_null() {
            return;
        }
        let ns_window: &NSWindow = unsafe { &*(raw_window as *const NSWindow) };
        if !ns_window.isVisible() {
            return;
        }

        let reduce_motion = prefers_reduced_motion();
        if reduce_motion {
            animate_window_transition(ns_window, None, 0.0, 0.06, false);
        } else {
            let mut end_frame = ns_window.frame();
            end_frame.origin.y -= AUX_DISMISS_OFFSET_Y;
            animate_window_transition(
                ns_window,
                Some(end_frame),
                0.0,
                AUX_DISMISS_DURATION_SECS,
                false,
            );
        }

        if let Some(ref anchor_win) = refocus_handle {
            if let Ok(anchor_raw) = anchor_win.ns_window() {
                if !anchor_raw.is_null() {
                    let anchor_ns: &NSWindow = unsafe { &*(anchor_raw as *const NSWindow) };
                    if anchor_ns.isVisible() {
                        anchor_ns.makeKeyAndOrderFront(None);
                    }
                }
            }
        }
    });

    // Order the window out after the short fade completes unless a newer open cancelled it.
    let win_hide = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(105));
        if AUX_WINDOW_ANIM_GEN.load(Ordering::Acquire) != my_gen {
            return;
        }
        let win_main = win_hide.clone();
        let _ = win_hide.run_on_main_thread(move || {
            if AUX_WINDOW_ANIM_GEN.load(Ordering::Acquire) != my_gen {
                return;
            }
            if let Ok(raw_window) = win_main.ns_window() {
                if !raw_window.is_null() {
                    let ns_window: &NSWindow = unsafe { &*(raw_window as *const NSWindow) };
                    ns_window.orderOut(None);
                }
            }
        });
    });
}

fn prefers_reduced_motion() -> bool {
    let Some(ws_cls) = AnyClass::get(c"NSWorkspace") else {
        return false;
    };
    unsafe {
        let ws: *mut AnyObject = msg_send![ws_cls, sharedWorkspace];
        if ws.is_null() {
            return false;
        }
        msg_send![ws, accessibilityDisplayShouldReduceMotion]
    }
}

fn animate_window_transition(
    ns_window: &NSWindow,
    target_frame: Option<NSRect>,
    target_alpha: f64,
    duration: f64,
    expo_out: bool,
) {
    let Some(ctx_cls) = AnyClass::get(c"NSAnimationContext") else {
        if let Some(frame) = target_frame {
            ns_window.setFrame_display(frame, true);
        }
        ns_window.setAlphaValue(target_alpha);
        return;
    };

    unsafe {
        let _: () = msg_send![ctx_cls, beginGrouping];
        let ctx: *mut AnyObject = msg_send![ctx_cls, currentContext];
        if !ctx.is_null() {
            let _: () = msg_send![ctx, setDuration: duration];
            let _: () = msg_send![ctx, setAllowsImplicitAnimation: true];
            if let Some(tf_cls) = AnyClass::get(c"CAMediaTimingFunction") {
                let tf = create_timing_function(tf_cls, expo_out);
                if !tf.is_null() {
                    let _: () = msg_send![ctx, setTimingFunction: tf];
                }
            }
        }
        let animator: *mut AnyObject = msg_send![ns_window, animator];
        if !animator.is_null() {
            let _: () = msg_send![animator, setAlphaValue: target_alpha];
            if let Some(frame) = target_frame {
                let _: () = msg_send![animator, setFrame: frame, display: true];
            }
        } else {
            if let Some(frame) = target_frame {
                ns_window.setFrame_display(frame, true);
            }
            ns_window.setAlphaValue(target_alpha);
        }
        let _: () = msg_send![ctx_cls, endGrouping];
    }
}

fn create_timing_function(tf_cls: &AnyClass, expo_out: bool) -> *mut AnyObject {
    let (c1x, c1y, c2x, c2y) = if expo_out {
        (0.16_f32, 1.0_f32, 0.30_f32, 1.0_f32)
    } else {
        (0.25_f32, 0.1_f32, 0.25_f32, 1.0_f32)
    };
    unsafe {
        tf_cls.send_message(sel!(functionWithControlPoints::::), (c1x, c1y, c2x, c2y))
    }
}

#[cfg(test)]
mod macos_tests {
    use super::*;

    #[test]
    fn rects_approx_eq_ignores_subpixel_noise_and_detects_real_changes() {
        let a = NSRect::new(NSPoint::new(10.0, 20.0), NSSize::new(800.0, 600.0));
        let b = NSRect::new(NSPoint::new(10.1, 19.9), NSSize::new(800.2, 599.8));
        let c = NSRect::new(NSPoint::new(11.0, 20.0), NSSize::new(800.0, 600.0));
        assert!(rects_approx_eq(a, b));
        assert!(!rects_approx_eq(a, c));
    }

    #[test]
    fn timing_function_and_reduce_motion_selectors_work() {
        let tf_cls = AnyClass::get(c"CAMediaTimingFunction").expect("CAMediaTimingFunction class");
        assert!(!create_timing_function(tf_cls, true).is_null());
        assert!(!create_timing_function(tf_cls, false).is_null());
        let _ = prefers_reduced_motion();
    }

    #[test]
    fn wkpreferences_120hz_unlock_toggles_cleanly() {
        let Some(prefs_cls) = AnyClass::get(c"WKPreferences") else {
            return;
        };
        // Runtime selector verification is thread-safe; instantiating WKPreferences requires
        // the macOS main thread (`RELEASE_ASSERT(isMainThread())` inside WebKit).
        let has_features: bool =
            unsafe { msg_send![prefs_cls, respondsToSelector: sel!(_features)] };
        let has_experimental: bool =
            unsafe { msg_send![prefs_cls, respondsToSelector: sel!(_experimentalFeatures)] };
        assert!(
            has_features || has_experimental,
            "WKPreferences should expose _features or _experimentalFeatures on macOS"
        );
        let has_set_feature: bool = unsafe {
            msg_send![
                prefs_cls,
                instancesRespondToSelector: sel!(_setEnabled:forFeature:)
            ]
        };
        let has_set_experimental: bool = unsafe {
            msg_send![
                prefs_cls,
                instancesRespondToSelector: sel!(_setEnabled:forExperimentalFeature:)
            ]
        };
        assert!(
            has_set_feature || has_set_experimental,
            "WKPreferences instances should expose _setEnabled:forFeature:"
        );

        if MainThreadMarker::new().is_some() {
            unsafe {
                let raw: *mut AnyObject = msg_send![prefs_cls, alloc];
                let prefs: *mut AnyObject = msg_send![raw, init];
                assert!(!prefs.is_null());
                assert!(disable_60fps_cap_on_preferences(&*prefs));
            }
        }
    }

    #[test]
    fn traffic_light_keeper_aligns_48pt_header_and_preserves_alpha() {
        use objc2::ClassType;
        use objc2_app_kit::{NSBackingStoreType, NSWindowTitleVisibility};

        let Some(mtm) = MainThreadMarker::new() else {
            let _ = ZoetTrafficLightKeeper::class();
            return;
        };

        let mask = NSWindowStyleMask::Titled
            | NSWindowStyleMask::Closable
            | NSWindowStyleMask::Miniaturizable
            | NSWindowStyleMask::Resizable
            | NSWindowStyleMask::FullSizeContentView;
        let window = unsafe {
            NSWindow::initWithContentRect_styleMask_backing_defer(
                mtm.alloc(),
                NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(1024.0, 640.0)),
                mask,
                NSBackingStoreType::Buffered,
                false,
            )
        };
        window.setTitlebarAppearsTransparent(true);
        window.setTitleVisibility(NSWindowTitleVisibility::Hidden);
        window.layoutIfNeeded();

        assert!(install_traffic_light_keeper(
            mtm,
            &window,
            ZOET_HEADER_HEIGHT,
            ZOET_TRAFFIC_LIGHT_LEFT
        ));

        let close_btn = window
            .standardWindowButton(NSWindowButton::CloseButton)
            .expect("close button");
        let mini_btn = window
            .standardWindowButton(NSWindowButton::MiniaturizeButton)
            .expect("mini button");
        let container = unsafe { close_btn.superview().unwrap().superview().unwrap() };
        let theme_frame = unsafe { container.superview().unwrap() };

        let top_gap = theme_frame.bounds().size.height
            - (container.frame().origin.y + container.frame().size.height);
        assert!(top_gap.abs() <= 0.5, "container top gap={top_gap}");

        let btn_in_win = close_btn.convertRect_toView(close_btn.bounds(), None);
        let center_y =
            window.frame().size.height - (btn_in_win.origin.y + btn_in_win.size.height / 2.0);
        assert!(
            (center_y - 24.0).abs() <= 0.5,
            "expected center_y ~24pt for 48px header, got {center_y}"
        );
        assert!(
            (btn_in_win.origin.x - ZOET_TRAFFIC_LIGHT_LEFT).abs() <= 0.5,
            "expected left ~16pt, got {}",
            btn_in_win.origin.x
        );
        let pitch = mini_btn.frame().origin.x - close_btn.frame().origin.x;
        assert!((19.0..=25.0).contains(&pitch), "unexpected pitch={pitch}");

        // Simulate Play Mode HUD hiding traffic lights, then resize: keeper must preserve alpha=0
        // while keeping buttons vertically centered on 24pt.
        close_btn.setAlphaValue(0.0);
        window.setFrame_display(
            NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(800.0, 500.0)),
            false,
        );
        window.layoutIfNeeded();
        assert_eq!(close_btn.alphaValue(), 0.0);
        let after_in_win = close_btn.convertRect_toView(close_btn.bounds(), None);
        let after_center_y =
            window.frame().size.height - (after_in_win.origin.y + after_in_win.size.height / 2.0);
        assert!(
            (after_center_y - 24.0).abs() <= 0.5,
            "expected keeper to preserve center_y ~24pt after resize, got {after_center_y}"
        );
    }
}

fn compute_auxiliary_target_frame(
    ns_window: &NSWindow,
    anchor: Option<&WebviewWindow>,
) -> NSRect {
    let current = ns_window.frame();
    let Some(anchor_win) = anchor else {
        return current;
    };
    let Ok(anchor_raw) = anchor_win.ns_window() else {
        return current;
    };
    if anchor_raw.is_null() {
        return current;
    }
    let anchor_ns: &NSWindow = unsafe { &*(anchor_raw as *const NSWindow) };
    let anchor_frame = anchor_ns.frame();
    let visible_bounds = anchor_ns
        .screen()
        .or_else(|| ns_window.screen())
        .map(|s| s.visibleFrame())
        .unwrap_or(anchor_frame);

    let (x, y) = super::compute_centered_origin(
        (
            anchor_frame.origin.x,
            anchor_frame.origin.y,
            anchor_frame.size.width,
            anchor_frame.size.height,
        ),
        (current.size.width, current.size.height),
        (
            visible_bounds.origin.x,
            visible_bounds.origin.y,
            visible_bounds.size.width,
            visible_bounds.size.height,
        ),
        16.0,
    );
    NSRect::new(NSPoint::new(x, y), current.size)
}

fn create_browse_glass_view(
    mtm: MainThreadMarker,
    frame: NSRect,
    _material: GlassMaterial,
) -> Retained<NSView> {
    // Full-window Browse & Settings backdrop uses BehindWindow NSVisualEffectView
    // (`HUDWindow` + `NSAppearanceNameVibrantDark`) on all macOS versions including macOS 26+,
    // because `NSGlassEffectView` only samples within-window content whereas `BehindWindow`
    // vibrancy genuinely blurs desktop wallpaper and windows behind Zoet.
    let effect = NSVisualEffectView::initWithFrame(NSVisualEffectView::alloc(mtm), frame);
    effect.setMaterial(NSVisualEffectMaterial::HUDWindow);
    effect.setBlendingMode(NSVisualEffectBlendingMode::BehindWindow);
    effect.setState(NSVisualEffectState::Active);
    let dark_name = NSString::from_str("NSAppearanceNameVibrantDark");
    if let Some(appearance) = NSAppearance::appearanceNamed(&dark_name) {
        effect.setAppearance(Some(&appearance));
    }
    effect.setAutoresizingMask(
        NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable,
    );
    Retained::into_super(effect)
}

fn create_hud_glass_container(
    mtm: MainThreadMarker,
    frame: NSRect,
    material: GlassMaterial,
) -> (Retained<NSView>, Retained<NSView>) {
    let host_content: Retained<NSView> = NSView::initWithFrame(NSView::alloc(mtm), frame);
    host_content.setWantsLayer(true);
    host_content.setAutoresizingMask(
        NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable,
    );

    if material == GlassMaterial::LiquidGlass {
        if let Some(container_cls) = AnyClass::get(c"NSGlassEffectContainerView") {
            let raw: *mut NSView = unsafe {
                let alloc: *mut AnyObject = msg_send![container_cls, alloc];
                msg_send![alloc, initWithFrame: frame]
            };
            if let Some(container) = unsafe { Retained::from_raw(raw) } {
                container.setAutoresizingMask(
                    NSAutoresizingMaskOptions::ViewWidthSizable
                        | NSAutoresizingMaskOptions::ViewHeightSizable,
                );
                unsafe {
                    let _: () = msg_send![&*container, setSpacing: 12.0_f64];
                    let _: () = msg_send![&*container, setContentView: &*host_content];
                }
                return (container, host_content);
            }
        }
    }

    // Fallback container for macOS < 26: `host_content` acts directly as root & host.
    let clone_ref = host_content.clone();
    (host_content, clone_ref)
}

fn create_hud_pill_glass_view(
    mtm: MainThreadMarker,
    frame: NSRect,
    corner_radius: f64,
    material: GlassMaterial,
) -> Retained<NSView> {
    if material == GlassMaterial::LiquidGlass {
        // Dark neutral tint aligned with DESIGN.md §6.2 Dark Vibrancy Glass (`rgba(20, 20, 22, ...)`),
        // strong enough to preserve contrast over bright white or high-saturation video frames.
        let tint = NSColor::colorWithSRGBRed_green_blue_alpha(
            18.0 / 255.0,
            18.0 / 255.0,
            20.0 / 255.0,
            0.56,
        );
        if let Some(glass) = alloc_ns_glass_effect_view(frame, corner_radius, Some(&tint)) {
            return glass;
        }
    }

    // macOS < 26 fallback: dark HUDWindow NSVisualEffectView with rounded CALayer mask.
    let effect = NSVisualEffectView::initWithFrame(NSVisualEffectView::alloc(mtm), frame);
    effect.setMaterial(NSVisualEffectMaterial::HUDWindow);
    effect.setBlendingMode(NSVisualEffectBlendingMode::WithinWindow);
    effect.setState(NSVisualEffectState::Active);
    effect.setWantsLayer(true);

    // Lock Play Mode HUD pills to dark appearance per DESIGN.md §6.2.
    let dark_name = NSString::from_str("NSAppearanceNameVibrantDark");
    if let Some(appearance) = NSAppearance::appearanceNamed(&dark_name) {
        effect.setAppearance(Some(&appearance));
    }
    if let Some(layer) = effect.layer() {
        layer.setCornerRadius(corner_radius);
        layer.setMasksToBounds(true);
    }
    Retained::into_super(effect)
}

fn alloc_ns_glass_effect_view(
    frame: NSRect,
    corner_radius: f64,
    tint_color: Option<&NSColor>,
) -> Option<Retained<NSView>> {
    let glass_cls = AnyClass::get(c"NSGlassEffectView")?;
    let raw: *mut NSView = unsafe {
        let alloc: *mut AnyObject = msg_send![glass_cls, alloc];
        msg_send![alloc, initWithFrame: frame]
    };
    let view = unsafe { Retained::from_raw(raw) }?;
    unsafe {
        let _: () = msg_send![&*view, setStyle: NS_GLASS_EFFECT_STYLE_REGULAR];
        let _: () = msg_send![&*view, setCornerRadius: corner_radius];
        if let Some(tint) = tint_color {
            let _: () = msg_send![&*view, setTintColor: tint];
        }
    }
    Some(view)
}

fn update_hud_pill_corner_radius(view: &NSView, corner_radius: f64, material: GlassMaterial) {
    if material == GlassMaterial::LiquidGlass {
        unsafe {
            let current: f64 = msg_send![view, cornerRadius];
            if (current - corner_radius).abs() > 0.05 {
                let _: () = msg_send![view, setCornerRadius: corner_radius];
            }
        }
    } else if let Some(layer) = view.layer() {
        if (layer.cornerRadius() - corner_radius).abs() > 0.05 {
            layer.setCornerRadius(corner_radius);
        }
        if !layer.masksToBounds() {
            layer.setMasksToBounds(true);
        }
    }
}

fn find_live_window(mtm: MainThreadMarker, raw_ptr: isize) -> Option<Retained<NSWindow>> {
    if raw_ptr == 0 {
        return None;
    }
    let app = NSApplication::sharedApplication(mtm);
    app.windows()
        .iter()
        .find(|candidate| (Retained::as_ptr(candidate) as isize) == raw_ptr)
}

fn rects_approx_eq(a: NSRect, b: NSRect) -> bool {
    const EPS: f64 = 0.25;
    (a.origin.x - b.origin.x).abs() <= EPS
        && (a.origin.y - b.origin.y).abs() <= EPS
        && (a.size.width - b.size.width).abs() <= EPS
        && (a.size.height - b.size.height).abs() <= EPS
}

fn set_view_frame_if_changed(view: &NSView, target: NSRect) {
    if !rects_approx_eq(view.frame(), target) {
        view.setFrame(target);
    }
}

fn set_view_hidden_if_changed(view: &NSView, hidden: bool) {
    if view.isHidden() != hidden {
        view.setHidden(hidden);
    }
}

fn apply_container_geometry(
    host_window: &NSWindow,
    browse_glass: &NSView,
    container: &NSView,
    hud_root: &NSView,
    mpv_window: Option<&NSWindow>,
    mode: WindowMode,
    mini_rect: Option<ViewportRect>,
) {
    let Some(content_view) = host_window.contentView() else {
        return;
    };
    let bounds = content_view.bounds();

    match mode {
        WindowMode::Browse => {
            set_view_frame_if_changed(browse_glass, bounds);
            set_view_hidden_if_changed(browse_glass, false);
            set_view_hidden_if_changed(container, true);
            set_view_hidden_if_changed(hud_root, true);
            if let Some(mpv_win) = mpv_window {
                if mpv_win.alphaValue() > 0.001 {
                    mpv_win.setAlphaValue(0.0);
                }
            }
            return;
        }
        WindowMode::Play => {
            set_view_hidden_if_changed(browse_glass, true);
            set_view_hidden_if_changed(container, false);
            let full_mask = NSAutoresizingMaskOptions::ViewWidthSizable
                | NSAutoresizingMaskOptions::ViewHeightSizable;
            if container.autoresizingMask() != full_mask {
                container.setAutoresizingMask(full_mask);
            }
            set_view_frame_if_changed(container, bounds);
            if let Some(layer) = container.layer() {
                if layer.cornerRadius() > 0.01 {
                    layer.setCornerRadius(0.0);
                }
                if layer.masksToBounds() {
                    layer.setMasksToBounds(false);
                }
            }
            set_view_frame_if_changed(hud_root, bounds);
            set_view_hidden_if_changed(hud_root, false);
        }
        WindowMode::MiniPlayer => {
            set_view_frame_if_changed(browse_glass, bounds);
            set_view_hidden_if_changed(browse_glass, false);
            set_view_hidden_if_changed(hud_root, true);
            set_view_hidden_if_changed(container, false);
            if container.autoresizingMask() != NSAutoresizingMaskOptions::empty() {
                container.setAutoresizingMask(NSAutoresizingMaskOptions::empty());
            }
            let rect = mini_rect.unwrap_or(ViewportRect {
                x: (bounds.size.width - 344.0).max(0.0),
                y: (bounds.size.height - 204.0).max(0.0),
                width: 320.0,
                height: 180.0,
            });
            let macos_y = (bounds.size.height - rect.y - rect.height).max(0.0);
            let frame = NSRect::new(
                NSPoint::new(rect.x, macos_y),
                NSSize::new(rect.width.max(1.0), rect.height.max(1.0)),
            );
            set_view_frame_if_changed(container, frame);
            if let Some(layer) = container.layer() {
                if (layer.cornerRadius() - 12.0).abs() > 0.01 {
                    layer.setCornerRadius(12.0);
                }
                if !layer.masksToBounds() {
                    layer.setMasksToBounds(true);
                }
            }
        }
    }

    let container_bounds = container.bounds();
    let scale = host_window.backingScaleFactor();
    if let Some(layer) = container.layer() {
        if (layer.contentsScale() - scale).abs() > 0.01 {
            layer.setContentsScale(scale);
        }
    }
    for sub in container.subviews().iter() {
        set_view_frame_if_changed(&sub, container_bounds);
    }

    if let Some(mpv_win) = mpv_window {
        let win_rect = container.convertRect_toView(container_bounds, None);
        let screen_rect = host_window.convertRectToScreen(win_rect);
        if screen_rect.size.width >= 1.0
            && screen_rect.size.height >= 1.0
            && !rects_approx_eq(mpv_win.frame(), screen_rect)
        {
            mpv_win.setFrame_display(screen_rect, false);
        }
    }
}

#[derive(Debug, Default, Clone, Copy)]
struct NativeWebViewConfig {
    high_refresh_unlocked: bool,
    overscroll_disabled: usize,
}

/// Configures every `WKWebView` inside `root` for transparent native glass compositing,
/// native 120Hz ProMotion rendering (disabling WebKit's default 60fps cap), and disabled
/// browser swipe/zoom/rubber-band overscroll gestures.
fn configure_native_webviews(root: &NSView) -> NativeWebViewConfig {
    let mut result = NativeWebViewConfig::default();
    configure_native_webviews_recursive(root, &mut result);
    result
}

fn configure_native_webviews_recursive(root: &NSView, result: &mut NativeWebViewConfig) {
    let draws_bg_key = NSString::from_str("drawsBackground");
    let no_val = NSNumber::new_bool(false);

    for subview in root.subviews().iter() {
        let cls_name = subview.class().name().to_string_lossy();
        if cls_name.contains("WebView") {
            let view_obj: &AnyObject = &subview;
            unsafe {
                let _: () = msg_send![view_obj, setValue: &*no_val, forKey: &*draws_bg_key];
            }
            if unlock_webview_120hz(view_obj) {
                result.high_refresh_unlocked = true;
            }
            result.overscroll_disabled += disable_webview_overscroll(view_obj);
        }
        configure_native_webviews_recursive(&subview, result);
    }
}

/// Disables WebKit's default 60fps cap (`PreferPageRenderingUpdatesNear60FPSEnabled`) on
/// ProMotion displays so scrolling, scrubber dragging, HUD transitions, and Settings run at
/// native 120Hz. Uses runtime selector checks so future macOS versions degrade cleanly.
fn unlock_webview_120hz(web_view: &AnyObject) -> bool {
    unsafe {
        let has_config: bool = msg_send![web_view, respondsToSelector: sel!(configuration)];
        if !has_config {
            return false;
        }
        let config: *mut AnyObject = msg_send![web_view, configuration];
        if config.is_null() {
            return false;
        }
        let has_prefs: bool = msg_send![config, respondsToSelector: sel!(preferences)];
        if !has_prefs {
            return false;
        }
        let prefs: *mut AnyObject = msg_send![config, preferences];
        if prefs.is_null() {
            return false;
        }
        disable_60fps_cap_on_preferences(&*prefs)
    }
}

fn disable_60fps_cap_on_preferences(prefs: &AnyObject) -> bool {
    let Some(prefs_cls) = AnyClass::get(c"WKPreferences") else {
        return false;
    };
    let Some(array_cls) = AnyClass::get(c"NSArray") else {
        return false;
    };
    let Some(string_cls) = AnyClass::get(c"NSString") else {
        return false;
    };

    let target_key = "PreferPageRenderingUpdatesNear60FPSEnabled";
    let variants = [
        (sel!(_features), sel!(_setEnabled:forFeature:)),
        (
            sel!(_experimentalFeatures),
            sel!(_setEnabled:forExperimentalFeature:),
        ),
    ];

    for (list_sel, set_sel) in variants {
        unsafe {
            let class_responds: bool = msg_send![prefs_cls, respondsToSelector: list_sel];
            let inst_responds: bool = msg_send![prefs, respondsToSelector: set_sel];
            if !class_responds || !inst_responds {
                continue;
            }
            let features: *mut AnyObject = prefs_cls.send_message(list_sel, ());
            if features.is_null() {
                continue;
            }
            let is_array: bool = msg_send![features, isKindOfClass: array_cls];
            if !is_array {
                continue;
            }
            let count: usize = msg_send![features, count];
            for idx in 0..count {
                let feature: *mut AnyObject = msg_send![features, objectAtIndex: idx];
                if feature.is_null() {
                    continue;
                }
                let has_key: bool = msg_send![feature, respondsToSelector: sel!(key)];
                if !has_key {
                    continue;
                }
                let key_obj: *mut AnyObject = msg_send![feature, key];
                if key_obj.is_null() {
                    continue;
                }
                let is_str: bool = msg_send![key_obj, isKindOfClass: string_cls];
                if !is_str {
                    continue;
                }
                let key_str: &NSString = &*(key_obj as *const NSString);
                if key_str.to_string() == target_key {
                    let (): () = prefs.send_message(set_sel, (Bool::NO, feature));
                    return true;
                }
            }
        }
    }
    false
}

fn disable_webview_overscroll(web_view: &AnyObject) -> usize {
    let mut applied = 0;
    let bool_setters = [
        sel!(setAllowsBackForwardNavigationGestures:),
        sel!(setAllowsMagnification:),
        sel!(_setRubberBandingEnabled:),
        sel!(_setAlwaysBounceVertical:),
        sel!(_setAlwaysBounceHorizontal:),
    ];
    for setter in bool_setters {
        unsafe {
            let responds: bool = msg_send![web_view, respondsToSelector: setter];
            if responds {
                let (): () = web_view.send_message(setter, (Bool::NO,));
                applied += 1;
            }
        }
    }
    applied
}

/// Runtime-detects whether macOS 26+ Liquid Glass (`NSGlassEffectView`) is available.
pub(crate) fn detect_glass_material() -> GlassMaterial {
    if AnyClass::get(c"NSGlassEffectView").is_some() {
        GlassMaterial::LiquidGlass
    } else {
        GlassMaterial::Vibrancy
    }
}

#[allow(dead_code)]
fn _assert_c_void_size() -> usize {
    std::mem::size_of::<*mut c_void>()
}
