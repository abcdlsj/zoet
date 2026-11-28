use std::collections::HashMap;
use std::ffi::c_void;
use std::sync::atomic::{AtomicIsize, Ordering};
use std::sync::{Arc, Mutex};

use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject};
use objc2::{msg_send, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSAppearance, NSAppearanceCustomization, NSApplication, NSAutoresizingMaskOptions, NSColor,
    NSView, NSVisualEffectBlendingMode, NSVisualEffectMaterial, NSVisualEffectState,
    NSVisualEffectView, NSWindow, NSWindowButton, NSWindowCollectionBehavior, NSWindowOrderingMode,
    NSWindowStyleMask,
};
use objc2_foundation::{NSNumber, NSPoint, NSRect, NSSize, NSString};
use objc2_quartz_core::CAMetalLayer;
use tauri::WebviewWindow;
use tracing::{debug, info, warn};
use zoet_player_core::{ViewportRect, WindowMode};

use super::{GlassMaterial, HudGlassSurface};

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

        let content_view = ns_window
            .contentView()
            .ok_or_else(|| "NSWindow has no contentView".to_string())?;
        content_view.setWantsLayer(true);

        enforce_transparent_webviews(&content_view);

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
        let win_handle = window.clone();
        let _ = window.run_on_main_thread(move || {
            let Some(mtm) = MainThreadMarker::new() else {
                return;
            };
            let Ok(host_raw) = win_handle.ns_window() else {
                return;
            };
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
        });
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
        let win_handle = window.clone();

        let _ = window.run_on_main_thread(move || {
            let Some(mtm) = MainThreadMarker::new() else {
                return;
            };
            let Ok(ns_win_raw) = win_handle.ns_window() else {
                return;
            };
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
                view.setFrame(frame);
                view.setAlphaValue(surf.opacity.clamp(0.0, 1.0));
                view.setHidden(false);
                update_hud_pill_corner_radius(view, clamped_radius, material);
            }

            // Hide any previously created HUD glass surfaces not present in this frame.
            for (id, &ptr) in map.iter() {
                if !active_ids.contains(id) {
                    let view: &NSView = unsafe { &*(ptr as *const NSView) };
                    view.setHidden(true);
                }
            }
        });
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

/// Reliably brings Zoet and its main window to the foreground on macOS.
/// Calling `activateIgnoringOtherApps:` + `makeKeyAndOrderFront:` resolves the race with
/// non-activating launchers (Raycast / Spotlight) that return focus to the previous app
/// while dismissing their floating panel.
pub fn activate_and_focus_window(window: &WebviewWindow) {
    let win_handle = window.clone();
    let _ = window.run_on_main_thread(move || {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let _ = win_handle.unminimize();
        let _ = win_handle.show();
        let app = NSApplication::sharedApplication(mtm);
        // SAFETY: Valid AppKit main-thread activation selector.
        unsafe {
            let _: () = msg_send![&*app, activateIgnoringOtherApps: true];
        }
        if let Ok(host_raw) = win_handle.ns_window() {
            if !host_raw.is_null() {
                let ns_window: &NSWindow = unsafe { &*(host_raw as *const NSWindow) };
                ns_window.makeKeyAndOrderFront(None);
            }
        }
        let _ = win_handle.set_focus();
    });
}

fn create_browse_glass_view(
    mtm: MainThreadMarker,
    frame: NSRect,
    material: GlassMaterial,
) -> Retained<NSView> {
    if material == GlassMaterial::LiquidGlass {
        if let Some(glass) = alloc_ns_glass_effect_view(frame, 0.0, None) {
            glass.setAutoresizingMask(
                NSAutoresizingMaskOptions::ViewWidthSizable
                    | NSAutoresizingMaskOptions::ViewHeightSizable,
            );
            return glass;
        }
    }

    // Graceful macOS < 26 vibrancy fallback.
    let effect = NSVisualEffectView::initWithFrame(NSVisualEffectView::alloc(mtm), frame);
    effect.setMaterial(NSVisualEffectMaterial::UnderWindowBackground);
    effect.setBlendingMode(NSVisualEffectBlendingMode::BehindWindow);
    effect.setState(NSVisualEffectState::Active);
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
            let _: () = msg_send![view, setCornerRadius: corner_radius];
        }
    } else if let Some(layer) = view.layer() {
        layer.setCornerRadius(corner_radius);
        layer.setMasksToBounds(true);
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
            browse_glass.setFrame(bounds);
            browse_glass.setHidden(false);
            container.setHidden(true);
            hud_root.setHidden(true);
            if let Some(mpv_win) = mpv_window {
                mpv_win.setAlphaValue(0.0);
            }
            return;
        }
        WindowMode::Play => {
            browse_glass.setHidden(true);
            container.setHidden(false);
            container.setAutoresizingMask(
                NSAutoresizingMaskOptions::ViewWidthSizable
                    | NSAutoresizingMaskOptions::ViewHeightSizable,
            );
            container.setFrame(bounds);
            if let Some(layer) = container.layer() {
                layer.setCornerRadius(0.0);
                layer.setMasksToBounds(false);
            }
            hud_root.setFrame(bounds);
            hud_root.setHidden(false);
        }
        WindowMode::MiniPlayer => {
            browse_glass.setFrame(bounds);
            browse_glass.setHidden(false);
            hud_root.setHidden(true);
            container.setHidden(false);
            container.setAutoresizingMask(NSAutoresizingMaskOptions::empty());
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
            container.setFrame(frame);
            if let Some(layer) = container.layer() {
                layer.setCornerRadius(12.0);
                layer.setMasksToBounds(true);
            }
        }
    }

    let container_bounds = container.bounds();
    let scale = host_window.backingScaleFactor();
    if let Some(layer) = container.layer() {
        layer.setContentsScale(scale);
    }
    for sub in container.subviews().iter() {
        sub.setFrame(container_bounds);
    }

    if let Some(mpv_win) = mpv_window {
        let win_rect = container.convertRect_toView(container_bounds, None);
        let screen_rect = host_window.convertRectToScreen(win_rect);
        if screen_rect.size.width >= 1.0 && screen_rect.size.height >= 1.0 {
            mpv_win.setFrame_display(screen_rect, true);
        }
    }
}

fn enforce_transparent_webviews(root: &NSView) {
    let key = NSString::from_str("drawsBackground");
    let no_val = NSNumber::new_bool(false);

    for subview in root.subviews().iter() {
        let cls_name = subview.class().name().to_string_lossy();
        if cls_name.contains("WebView") {
            let _: () = unsafe { msg_send![&*subview, setValue: &*no_val, forKey: &*key] };
        }
        enforce_transparent_webviews(&subview);
    }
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
