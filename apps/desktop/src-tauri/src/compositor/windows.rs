//! Windows Win32 + WebView2 `wid` compositor (DESIGN.md section 3.2).
//!
//! Transparent WebView2 windows render via DirectComposition (`WS_EX_NOREDIRECTIONBITMAP`) on a
//! `DwmEnableBlurBehindWindow` host window, which clips sibling `WS_CHILD` HWNDs placed behind
//! `WRY_WEBVIEW`. To let DWM composite hardware-accelerated `libmpv` D3D11 frames smoothly beneath
//! the transparent HUD without ever blocking the Tauri UI thread:
//! - `ZoetMpvHostWindow` (`WS_POPUP | WS_DISABLED`, `WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT`)
//!   lives on its **own dedicated Win32 message-pump thread** (`zoet-win-mpv-host`).
//! - The Tauri main window subclass captures client-area screen geometry on `WM_WINDOWPOSCHANGED` /
//!   `WM_ACTIVATE` / `WM_SHOWWINDOW` and wakes the companion window asynchronously via `PostMessageW`
//!   (never making synchronous cross-thread Win32 calls from Tauri's UI thread).

use std::collections::HashMap;
use std::ffi::{c_void, OsStr};
use std::mem::size_of;
use std::os::windows::ffi::OsStrExt;
use std::ptr;
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::thread;

use tauri::WebviewWindow;
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows_sys::Win32::Graphics::Dwm::{
    DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND, DWMWCP_ROUND,
};
use windows_sys::Win32::Graphics::Gdi::{ClientToScreen, GetStockObject, BLACK_BRUSH};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CallWindowProcW, CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW,
    GetClientRect, GetMessageW, GetWindowLongPtrW, IsIconic, IsWindowVisible, IsZoomed,
    PostMessageW, PostQuitMessage, RegisterClassW, SetWindowLongPtrW, SetWindowPos, ShowWindow,
    TranslateMessage, GWLP_WNDPROC, GWL_EXSTYLE, HWND_NOTOPMOST, MSG, SWP_NOACTIVATE,
    SWP_NOCOPYBITS, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_HIDE, WM_ACTIVATE, WM_APP, WM_CLOSE,
    WM_DESTROY, WM_SHOWWINDOW, WM_WINDOWPOSCHANGED, WNDCLASSW, WNDPROC, WS_CLIPCHILDREN,
    WS_CLIPSIBLINGS, WS_DISABLED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
    WS_EX_TRANSPARENT, WS_POPUP,
};
use zoet_player_core::{ViewportRect, WindowMode, WindowsCompositionMode};

const WM_ZOET_SYNC: u32 = WM_APP + 1;
const DWMWA_BORDER_COLOR_ATTR: u32 = 34;
const DWMWA_COLOR_NONE_VAL: u32 = 0xFFFF_FFFE;
const DWMWA_COLOR_DEFAULT_VAL: u32 = 0xFFFF_FFFF;

#[derive(Clone, Copy, PartialEq, Eq)]
struct DesiredVideoState {
    visible: bool,
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    round_corners: bool,
    topmost: bool,
}

impl Default for DesiredVideoState {
    fn default() -> Self {
        Self {
            visible: false,
            x: 0,
            y: 0,
            w: 1,
            h: 1,
            round_corners: true,
            topmost: false,
        }
    }
}

struct SharedHostState {
    main_hwnd: isize,
    video_hwnd: AtomicIsize,
    orig_wndproc: AtomicIsize,
    mode: Mutex<WindowMode>,
    mini_rect: Mutex<Option<ViewportRect>>,
    scale_factor: Mutex<f64>,
    fullscreen: AtomicBool,
    desired: Mutex<DesiredVideoState>,
    sync_pending: AtomicBool,
    applied: Mutex<Option<DesiredVideoState>>,
}

static HOST_BY_MAIN: OnceLock<Mutex<HashMap<isize, Arc<SharedHostState>>>> = OnceLock::new();
static HOST_BY_VIDEO: OnceLock<Mutex<HashMap<isize, Arc<SharedHostState>>>> = OnceLock::new();

fn main_registry() -> &'static Mutex<HashMap<isize, Arc<SharedHostState>>> {
    HOST_BY_MAIN.get_or_init(|| Mutex::new(HashMap::new()))
}

fn video_registry() -> &'static Mutex<HashMap<isize, Arc<SharedHostState>>> {
    HOST_BY_VIDEO.get_or_init(|| Mutex::new(HashMap::new()))
}

pub struct WinCompositor {
    shared: Arc<SharedHostState>,
    #[allow(dead_code)]
    composition_mode: WindowsCompositionMode,
}

impl WinCompositor {
    pub fn attach(window: &WebviewWindow) -> Result<Self, String> {
        let main_hwnd = window
            .hwnd()
            .map_err(|e| format!("failed to obtain Win32 HWND: {e}"))?
            .0 as HWND;
        let scale_factor = window.scale_factor().unwrap_or(1.0);

        let shared = Arc::new(SharedHostState {
            main_hwnd: main_hwnd as isize,
            video_hwnd: AtomicIsize::new(0),
            orig_wndproc: AtomicIsize::new(0),
            mode: Mutex::new(WindowMode::Browse),
            mini_rect: Mutex::new(None),
            scale_factor: Mutex::new(scale_factor),
            fullscreen: AtomicBool::new(false),
            desired: Mutex::new(DesiredVideoState::default()),
            sync_pending: AtomicBool::new(false),
            applied: Mutex::new(None),
        });

        // Spawn a dedicated Win32 message-pump thread for `ZoetMpvHostWindow` so `libmpv`'s VO
        // child HWND never shares a Win32 input queue with Tauri's main UI thread.
        let (tx, rx) = mpsc::sync_channel::<Result<isize, String>>(1);
        let shared_for_thread = Arc::clone(&shared);
        thread::Builder::new()
            .name("zoet-win-mpv-host".to_string())
            .spawn(move || run_video_host_thread(shared_for_thread, tx))
            .map_err(|e| format!("failed to spawn Windows video host thread: {e}"))?;

        let video_raw = rx
            .recv()
            .map_err(|_| "Windows video host thread exited before creating HWND".to_string())??;
        shared.video_hwnd.store(video_raw, Ordering::Release);

        // Ensure frameless borderless window, Windows 11 rounded corners, and transparent WebView2.
        let _ = window.set_decorations(false);
        let _ = window.set_background_color(Some(tauri::window::Color(0, 0, 0, 0)));
        apply_win11_window_frame(window);

        if let Ok(mut map) = main_registry().lock() {
            map.insert(main_hwnd as isize, Arc::clone(&shared));
        }

        let orig_wndproc = unsafe {
            SetWindowLongPtrW(
                main_hwnd,
                GWLP_WNDPROC,
                main_window_subclass_proc as *const () as isize,
            )
        };
        shared.orig_wndproc.store(orig_wndproc, Ordering::Release);

        Ok(Self {
            shared,
            composition_mode: WindowsCompositionMode::OwnedOverlay,
        })
    }

    pub fn wid(&self) -> i64 {
        self.shared.video_hwnd.load(Ordering::Acquire) as i64
    }

    pub fn set_viewport(
        &self,
        window: &WebviewWindow,
        mode: WindowMode,
        mini_rect: Option<ViewportRect>,
    ) {
        let scale_factor = window.scale_factor().unwrap_or(1.0);
        let is_fullscreen = window.is_fullscreen().unwrap_or(false);
        self.shared
            .fullscreen
            .store(is_fullscreen, Ordering::Release);
        if let Ok(mut g) = self.shared.mode.lock() {
            *g = mode;
        }
        if let Ok(mut g) = self.shared.mini_rect.lock() {
            *g = mini_rect;
        }
        if let Ok(mut g) = self.shared.scale_factor.lock() {
            *g = scale_factor;
        }

        let main_raw = self.shared.main_hwnd;
        let shared = Arc::clone(&self.shared);
        let _ = window.run_on_main_thread(move || {
            let main_hwnd = main_raw as HWND;
            let edge_to_edge = is_fullscreen || unsafe { IsZoomed(main_hwnd) != 0 };
            set_win11_corner_preference(
                main_hwnd,
                if edge_to_edge {
                    DWMWCP_DONOTROUND as u32
                } else {
                    DWMWCP_ROUND as u32
                },
            );
            set_win11_border_color(
                main_hwnd,
                if edge_to_edge {
                    DWMWA_COLOR_NONE_VAL
                } else {
                    DWMWA_COLOR_DEFAULT_VAL
                },
            );
            snapshot_and_post_sync(&shared);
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
}

fn run_video_host_thread(
    shared: Arc<SharedHostState>,
    tx: mpsc::SyncSender<Result<isize, String>>,
) {
    let class_name = wide_null("ZoetMpvHostWindow");
    let hinstance = unsafe { GetModuleHandleW(ptr::null()) };

    let wc = WNDCLASSW {
        style: 0,
        lpfnWndProc: Some(host_wnd_proc),
        cbClsExtra: 0,
        cbWndExtra: 0,
        hInstance: hinstance,
        hIcon: ptr::null_mut(),
        hCursor: ptr::null_mut(),
        hbrBackground: unsafe { GetStockObject(BLACK_BRUSH) },
        lpszMenuName: ptr::null(),
        lpszClassName: class_name.as_ptr(),
    };
    unsafe {
        RegisterClassW(&wc);
    }

    // Unowned borderless popup kept strictly below `main_hwnd` in DWM Z-order:
    // - `WS_DISABLED` + `WS_EX_NOACTIVATE` + `WS_EX_TRANSPARENT`: never steals focus or input.
    // - `WS_EX_TOOLWINDOW`: hidden from Taskbar and Alt+Tab.
    let style = WS_POPUP | WS_CLIPCHILDREN | WS_CLIPSIBLINGS | WS_DISABLED;
    let ex_style = WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT;
    let video_hwnd = unsafe {
        CreateWindowExW(
            ex_style,
            class_name.as_ptr(),
            ptr::null(),
            style,
            0,
            0,
            1,
            1,
            ptr::null_mut(),
            ptr::null_mut(),
            hinstance,
            ptr::null(),
        )
    };
    if video_hwnd.is_null() {
        let _ = tx.send(Err(
            "CreateWindowExW failed for libmpv host HWND".to_string()
        ));
        return;
    }

    if let Ok(mut map) = video_registry().lock() {
        map.insert(video_hwnd as isize, Arc::clone(&shared));
    }

    unsafe {
        ShowWindow(video_hwnd, SW_HIDE);
    }
    set_win11_corner_preference(video_hwnd, DWMWCP_ROUND as u32);
    set_win11_border_color(video_hwnd, DWMWA_COLOR_NONE_VAL);

    let _ = tx.send(Ok(video_hwnd as isize));

    let mut msg = MSG {
        hwnd: ptr::null_mut(),
        message: 0,
        wParam: 0,
        lParam: 0,
        time: 0,
        pt: POINT { x: 0, y: 0 },
    };
    unsafe {
        while GetMessageW(&mut msg, ptr::null_mut(), 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }

    if let Ok(mut map) = video_registry().lock() {
        map.remove(&(video_hwnd as isize));
    }
}

/// Runs strictly on Tauri's main UI thread: reads `main_hwnd`'s current client screen geometry
/// locally and posts an asynchronous `WM_ZOET_SYNC` to the dedicated video host thread.
fn snapshot_and_post_sync(shared: &SharedHostState) {
    let main_hwnd = shared.main_hwnd as HWND;
    let video_hwnd = shared.video_hwnd.load(Ordering::Acquire) as HWND;
    if main_hwnd.is_null() || video_hwnd.is_null() {
        return;
    }

    let mode = shared.mode.lock().map(|g| *g).unwrap_or(WindowMode::Browse);
    let mini_rect = shared.mini_rect.lock().ok().and_then(|g| *g);
    let scale = shared
        .scale_factor
        .lock()
        .map(|g| *g)
        .unwrap_or(1.0)
        .max(0.5);

    let main_visible = unsafe { IsWindowVisible(main_hwnd) != 0 };
    let main_iconic = unsafe { IsIconic(main_hwnd) != 0 };

    let next = if !main_visible || main_iconic || mode == WindowMode::Browse {
        DesiredVideoState {
            visible: false,
            ..DesiredVideoState::default()
        }
    } else {
        let mut client = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if unsafe { GetClientRect(main_hwnd, &mut client) } == 0 {
            return;
        }
        let mut origin = POINT { x: 0, y: 0 };
        unsafe {
            ClientToScreen(main_hwnd, &mut origin);
        }
        let client_w = (client.right - client.left).max(1);
        let client_h = (client.bottom - client.top).max(1);
        let topmost =
            unsafe { (GetWindowLongPtrW(main_hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST) != 0 };

        match mode {
            WindowMode::Browse => DesiredVideoState::default(),
            WindowMode::Play => {
                let edge_to_edge = shared.fullscreen.load(Ordering::Acquire)
                    || unsafe { IsZoomed(main_hwnd) != 0 };
                DesiredVideoState {
                    visible: true,
                    x: origin.x,
                    y: origin.y,
                    w: client_w,
                    h: client_h,
                    round_corners: !edge_to_edge,
                    topmost,
                }
            }
            WindowMode::MiniPlayer => {
                let rect = mini_rect.unwrap_or(ViewportRect {
                    x: ((client_w as f64 / scale) - 344.0).max(0.0),
                    y: ((client_h as f64 / scale) - 204.0).max(0.0),
                    width: 320.0,
                    height: 180.0,
                });
                DesiredVideoState {
                    visible: true,
                    x: origin.x + (rect.x * scale).round() as i32,
                    y: origin.y + (rect.y * scale).round() as i32,
                    w: (rect.width * scale).round().max(1.0) as i32,
                    h: (rect.height * scale).round().max(1.0) as i32,
                    round_corners: true,
                    topmost,
                }
            }
        }
    };

    if let Ok(mut desired) = shared.desired.lock() {
        *desired = next;
    }

    // Coalesce bursts of WM_WINDOWPOSCHANGED into a single pending async message.
    if !shared.sync_pending.swap(true, Ordering::AcqRel) {
        unsafe {
            let _ = PostMessageW(video_hwnd, WM_ZOET_SYNC, 0, 0);
        }
    }
}

/// Runs strictly on the dedicated `zoet-win-mpv-host` thread.
fn apply_video_state_on_host_thread(video_hwnd: HWND, shared: &SharedHostState) {
    shared.sync_pending.store(false, Ordering::Release);

    let desired = match shared.desired.lock() {
        Ok(g) => *g,
        Err(_) => return,
    };
    let prev = shared.applied.lock().ok().and_then(|g| *g);

    tracing::debug!(
        visible = desired.visible,
        x = desired.x,
        y = desired.y,
        w = desired.w,
        h = desired.h,
        "win video host applying state"
    );

    if !desired.visible {
        if prev.is_none_or(|p| p.visible) {
            unsafe {
                ShowWindow(video_hwnd, SW_HIDE);
            }
        }
        if let Ok(mut g) = shared.applied.lock() {
            *g = Some(desired);
        }
        return;
    }

    let main_hwnd = shared.main_hwnd as HWND;
    if prev.is_none_or(|p| p.round_corners != desired.round_corners) {
        set_win11_corner_preference(
            video_hwnd,
            if desired.round_corners {
                DWMWCP_ROUND as u32
            } else {
                DWMWCP_DONOTROUND as u32
            },
        );
    }

    unsafe {
        let video_topmost =
            (GetWindowLongPtrW(video_hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST) != 0;
        if !desired.topmost && video_topmost {
            SetWindowPos(
                video_hwnd,
                HWND_NOTOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }

        // Placing `video_hwnd` immediately after `main_hwnd` keeps it strictly beneath
        // the transparent WebView2 HUD in both normal and Always-on-Top Z-order bands.
        SetWindowPos(
            video_hwnd,
            main_hwnd,
            desired.x,
            desired.y,
            desired.w,
            desired.h,
            SWP_NOACTIVATE | SWP_NOCOPYBITS | SWP_SHOWWINDOW,
        );
    }
    tracing::debug!("win video host SetWindowPos returned");

    if let Ok(mut g) = shared.applied.lock() {
        *g = Some(desired);
    }
}

unsafe extern "system" fn main_window_subclass_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    let shared = main_registry()
        .lock()
        .ok()
        .and_then(|map| map.get(&(hwnd as isize)).cloned());

    let Some(shared) = shared else {
        return DefWindowProcW(hwnd, msg, wparam, lparam);
    };

    let orig_raw = shared.orig_wndproc.load(Ordering::Acquire);

    if msg == WM_DESTROY {
        if let Ok(mut map) = main_registry().lock() {
            map.remove(&(hwnd as isize));
        }
        let video_hwnd = shared.video_hwnd.load(Ordering::Acquire) as HWND;
        if !video_hwnd.is_null() {
            let _ = PostMessageW(video_hwnd, WM_CLOSE, 0, 0);
        }
        if orig_raw != 0 {
            SetWindowLongPtrW(hwnd, GWLP_WNDPROC, orig_raw);
        }
    }

    let orig_proc: WNDPROC = if orig_raw != 0 {
        Some(std::mem::transmute::<
            isize,
            unsafe extern "system" fn(HWND, u32, WPARAM, LPARAM) -> LRESULT,
        >(orig_raw))
    } else {
        None
    };

    let res = match orig_proc {
        Some(proc_fn) => CallWindowProcW(Some(proc_fn), hwnd, msg, wparam, lparam),
        None => DefWindowProcW(hwnd, msg, wparam, lparam),
    };

    if matches!(msg, WM_WINDOWPOSCHANGED | WM_ACTIVATE | WM_SHOWWINDOW) {
        snapshot_and_post_sync(&shared);
    }

    res
}

unsafe extern "system" fn host_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match msg {
        WM_ZOET_SYNC => {
            if let Some(shared) = video_registry()
                .lock()
                .ok()
                .and_then(|map| map.get(&(hwnd as isize)).cloned())
            {
                apply_video_state_on_host_thread(hwnd, &shared);
            }
            0
        }
        WM_CLOSE => {
            DestroyWindow(hwnd);
            0
        }
        WM_DESTROY => {
            PostQuitMessage(0);
            0
        }
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}

fn set_win11_corner_preference(hwnd: HWND, preference: u32) {
    unsafe {
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE as u32,
            (&preference as *const u32).cast::<c_void>(),
            size_of::<u32>() as u32,
        );
    }
}

fn set_win11_border_color(hwnd: HWND, color: u32) {
    unsafe {
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR_ATTR,
            (&color as *const u32).cast::<c_void>(),
            size_of::<u32>() as u32,
        );
    }
}

/// Requests native Windows 11 rounded corners on borderless windows (no-op on Windows 10).
pub fn apply_win11_window_frame(window: &WebviewWindow) {
    let Ok(raw) = window.hwnd() else {
        return;
    };
    set_win11_corner_preference(raw.0 as HWND, DWMWCP_ROUND as u32);
}

fn wide_null(s: &str) -> Vec<u16> {
    OsStr::new(s).encode_wide().chain(Some(0)).collect()
}
