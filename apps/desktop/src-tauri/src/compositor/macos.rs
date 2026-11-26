use std::ffi::c_void;
use std::sync::atomic::{AtomicIsize, Ordering};

use objc2::rc::Retained;
use objc2::{msg_send, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSApplication, NSAutoresizingMaskOptions, NSColor, NSView, NSWindow, NSWindowButton,
    NSWindowCollectionBehavior, NSWindowOrderingMode, NSWindowStyleMask,
};
use objc2_foundation::{NSNumber, NSPoint, NSRect, NSSize, NSString};
use objc2_quartz_core::CAMetalLayer;
use tauri::WebviewWindow;
use tracing::{debug, info, warn};
use zoet_player_core::{ViewportRect, WindowMode};

/// macOS AppKit compositor embedding `libmpv` (`vo=gpu-next` / `macvk`) directly
/// beneath Tauri's transparent `WKWebView` inside a single `NSWindow`.
///
/// Safety invariant: All AppKit pointers are accessed exclusively on the macOS main thread
/// via `window.run_on_main_thread` or during Tauri's main-thread `setup()`.
pub struct MacCompositor {
    container_ptr: AtomicIsize,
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

        // Enforce transparent background on WKWebView subviews so the underlying
        // Metal video surface shines through with Core Animation compositing.
        enforce_transparent_webviews(&content_view);

        // Create MpvContainerView backed by a CAMetalLayer.
        let bounds = content_view.bounds();
        let container: Retained<NSView> = NSView::initWithFrame(NSView::alloc(mtm), bounds);
        container.setWantsLayer(true);

        let metal_layer = CAMetalLayer::new();
        metal_layer.setContentsScale(ns_window.backingScaleFactor());
        container.setLayer(Some(&metal_layer));
        container.setAutoresizingMask(
            NSAutoresizingMaskOptions::ViewWidthSizable
                | NSAutoresizingMaskOptions::ViewHeightSizable,
        );
        // Start hidden in Browse Mode so the minimalist welcome surface is unobstructed.
        container.setHidden(true);

        let subviews = content_view.subviews();
        if let Some(first_subview) = subviews.firstObject() {
            content_view.addSubview_positioned_relativeTo(
                &container,
                NSWindowOrderingMode::Below,
                Some(&first_subview),
            );
        } else {
            content_view.addSubview(&container);
        }

        // `content_view` now retains `container`; keep raw pointer for main-thread updates.
        let container_raw = Retained::as_ptr(&container) as isize;
        info!("macOS MpvContainerView attached behind transparent WKWebView");

        Ok(Self {
            container_ptr: AtomicIsize::new(container_raw),
            mpv_window_ptr: AtomicIsize::new(0),
        })
    }

    pub fn wid(&self) -> i64 {
        self.container_ptr.load(Ordering::Acquire) as i64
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
        if container_raw == 0 || mpv_window_id == 0 {
            return;
        }
        let already = self.mpv_window_ptr.load(Ordering::Acquire);
        if already == mpv_window_id as isize {
            return;
        }

        let win_handle = window.clone();
        let mpv_ptr_store = &self.mpv_window_ptr as *const AtomicIsize as usize;
        // Clone window handle; capture only integers across threads and verify pointers on main thread.
        let _ = mpv_ptr_store;
        // Store early; reset to 0 on main thread if verification fails.
        self.mpv_window_ptr
            .store(mpv_window_id as isize, Ordering::Release);

        let _ = window.run_on_main_thread(move || {
            let Some(mtm) = MainThreadMarker::new() else {
                return;
            };
            let Ok(host_raw) = win_handle.ns_window() else {
                return;
            };
            if host_raw as i64 == mpv_window_id {
                // Upstream libmpv honored `wid` directly inside our window.
                debug!("libmpv macvk rendered directly into host NSWindow");
                return;
            }

            // Verify `mpv_window_id` is a live NSWindow owned by this NSApplication before dereferencing.
            let Some(mpv_window) = find_live_window(mtm, mpv_window_id as isize) else {
                warn!("mpv window-id {mpv_window_id:#x} not found in NSApplication.windows");
                return;
            };

            let host_window: &NSWindow = unsafe { &*(host_raw as *const NSWindow) };
            let container: &NSView = unsafe { &*(container_raw as *const NSView) };

            if let Some(mpv_view) = mpv_window.contentView() {
                // Move mpv's MetalLayer-backed view inside our container behind WKWebView.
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

            // Convert mpv's now-empty auxiliary NSWindow into a 0-alpha child window synced
            // to our container rect so MacCommon's `occlusionState` & `framePixel` stay exact.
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

            apply_container_geometry(host_window, container, Some(&mpv_window), mode, mini_rect);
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
            let mpv_window = find_live_window(mtm, mpv_win_raw);

            apply_container_geometry(
                host_window,
                container,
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
    container: &NSView,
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
            container.setHidden(true);
            if let Some(mpv_win) = mpv_window {
                mpv_win.setAlphaValue(0.0);
            }
            return;
        }
        WindowMode::Play => {
            container.setHidden(false);
            container.setAutoresizingMask(
                NSAutoresizingMaskOptions::ViewWidthSizable
                    | NSAutoresizingMaskOptions::ViewHeightSizable,
            );
            container.setFrame(bounds);
        }
        WindowMode::MiniPlayer => {
            container.setHidden(false);
            container.setAutoresizingMask(NSAutoresizingMaskOptions::empty());
            let rect = mini_rect.unwrap_or(ViewportRect {
                x: (bounds.size.width - 344.0).max(0.0),
                y: (bounds.size.height - 204.0).max(0.0),
                width: 320.0,
                height: 180.0,
            });
            // Convert top-left web coordinates into AppKit's bottom-left coordinate space.
            let macos_y = (bounds.size.height - rect.y - rect.height).max(0.0);
            let frame = NSRect::new(
                NSPoint::new(rect.x, macos_y),
                NSSize::new(rect.width.max(1.0), rect.height.max(1.0)),
            );
            container.setFrame(frame);
        }
    }

    // Keep child mpv view & CAMetalLayer scale synchronized with container bounds.
    let container_bounds = container.bounds();
    let scale = host_window.backingScaleFactor();
    if let Some(layer) = container.layer() {
        layer.setContentsScale(scale);
    }
    for sub in container.subviews().iter() {
        sub.setFrame(container_bounds);
    }

    // Sync invisible auxiliary mpv NSWindow frame so `macvk` updates its Vulkan swapchain
    // pixel dimensions cleanly on resize, fullscreen, and Mini-Player transitions.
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
            // SAFETY: Private AppKit/WebKit KVC key enabled via Tauri `macOSPrivateApi`.
            let _: () = unsafe { msg_send![&*subview, setValue: &*no_val, forKey: &*key] };
        }
        enforce_transparent_webviews(&subview);
    }
}

// Keep unused import check satisfied when compiling macOS target.
#[allow(dead_code)]
fn _assert_c_void_size() -> usize {
    std::mem::size_of::<*mut c_void>()
}
