//! Windows Win32 + WebView2 `wid` compositor (DESIGN.md section 3.2).
//!
//! Primary mode (`EmbeddedChild`): creates a `WS_CHILD | WS_CLIPSIBLINGS | WS_DISABLED`
//! native host window at `HWND_BOTTOM` beneath a transparent WebView2 surface.
//! `OwnedOverlay` fallback is preserved as an explicit architectural hook for
//! hybrid-GPU drivers (DESIGN.md 7.2).
//!
//! Note: Implemented structurally per spec; requires physical Windows verification.

use std::ffi::{c_void, OsStr};
use std::mem::size_of;
use std::os::windows::ffi::OsStrExt;
use std::ptr;
use std::sync::atomic::{AtomicIsize, Ordering};

use tauri::WebviewWindow;
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::Graphics::Dwm::{
    DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
};
use windows_sys::Win32::Graphics::Gdi::{GetStockObject, BLACK_BRUSH};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, RegisterClassW, SetWindowPos, ShowWindow, HWND_BOTTOM,
    SWP_NOACTIVATE, SWP_NOCOPYBITS, SWP_NOZORDER, SW_HIDE, SW_SHOWNA, WNDCLASSW, WS_CHILD,
    WS_CLIPSIBLINGS, WS_DISABLED,
};
use zoet_player_core::{ViewportRect, WindowMode, WindowsCompositionMode};

pub struct WinCompositor {
    child_hwnd: AtomicIsize,
    #[allow(dead_code)]
    composition_mode: WindowsCompositionMode,
}

impl WinCompositor {
    pub fn attach(window: &WebviewWindow) -> Result<Self, String> {
        let parent_hwnd = window
            .hwnd()
            .map_err(|e| format!("failed to obtain Win32 HWND: {e}"))?
            .0 as HWND;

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

        // `WS_DISABLED` guarantees libmpv never steals Win32 focus or consumes clicks/drag.
        let style = WS_CHILD | WS_CLIPSIBLINGS | WS_DISABLED;
        let child = unsafe {
            CreateWindowExW(
                0,
                class_name.as_ptr(),
                ptr::null(),
                style,
                0,
                0,
                1,
                1,
                parent_hwnd,
                ptr::null_mut(),
                hinstance,
                ptr::null(),
            )
        };
        if child.is_null() {
            return Err("CreateWindowExW failed for libmpv host HWND".to_string());
        }

        unsafe {
            SetWindowPos(
                child,
                HWND_BOTTOM,
                0,
                0,
                1,
                1,
                SWP_NOACTIVATE | SWP_NOCOPYBITS,
            );
            ShowWindow(child, SW_HIDE);
        }

        // Ensure frameless borderless window, Windows 11 rounded corners, and transparent WebView2.
        let _ = window.set_decorations(false);
        let _ = window.set_background_color(Some(tauri::window::Color(0, 0, 0, 0)));
        apply_win11_window_frame(window);

        Ok(Self {
            child_hwnd: AtomicIsize::new(child as isize),
            composition_mode: WindowsCompositionMode::EmbeddedChild,
        })
    }

    pub fn wid(&self) -> i64 {
        self.child_hwnd.load(Ordering::Acquire) as i64
    }

    pub fn set_viewport(
        &self,
        window: &WebviewWindow,
        mode: WindowMode,
        mini_rect: Option<ViewportRect>,
    ) {
        let hwnd = self.child_hwnd.load(Ordering::Acquire) as HWND;
        if hwnd.is_null() {
            return;
        }

        match mode {
            WindowMode::Browse => unsafe {
                ShowWindow(hwnd, SW_HIDE);
            },
            WindowMode::Play => {
                if let Ok(size) = window.inner_size() {
                    unsafe {
                        SetWindowPos(
                            hwnd,
                            HWND_BOTTOM,
                            0,
                            0,
                            size.width as i32,
                            size.height as i32,
                            SWP_NOACTIVATE | SWP_NOCOPYBITS,
                        );
                        ShowWindow(hwnd, SW_SHOWNA);
                    }
                }
            }
            WindowMode::MiniPlayer => {
                let scale = window.scale_factor().unwrap_or(1.0);
                if let Some(rect) = mini_rect {
                    unsafe {
                        SetWindowPos(
                            hwnd,
                            HWND_BOTTOM,
                            (rect.x * scale).round() as i32,
                            (rect.y * scale).round() as i32,
                            (rect.width * scale).round().max(1.0) as i32,
                            (rect.height * scale).round().max(1.0) as i32,
                            SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOCOPYBITS,
                        );
                        ShowWindow(hwnd, SW_SHOWNA);
                    }
                }
            }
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
}

unsafe extern "system" fn host_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

/// Requests native Windows 11 rounded corners on borderless windows (no-op on Windows 10).
pub fn apply_win11_window_frame(window: &WebviewWindow) {
    let Ok(raw) = window.hwnd() else {
        return;
    };
    let hwnd = raw.0 as HWND;
    let preference = DWMWCP_ROUND as u32;
    unsafe {
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE as u32,
            (&preference as *const u32).cast::<c_void>(),
            size_of::<u32>() as u32,
        );
    }
}

fn wide_null(s: &str) -> Vec<u16> {
    OsStr::new(s).encode_wide().chain(Some(0)).collect()
}
