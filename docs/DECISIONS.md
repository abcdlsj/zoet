# Architecture & Engineering Decisions

This document records technical decisions made during Zoet's implementation where `docs/DESIGN.md` leaves room for choice or where upstream platform constraints require concrete resolution.

---

## ADR-001: Direct Minimal C FFI Bindings for `libmpv`

- **Context**: `crates/player-core` needs to drive `libmpv` (`mpv/client.h` API v2.x) across macOS, Windows, and Linux without fragile `bindgen`/`libclang` toolchain dependencies or stale third-party wrapper crates.
- **Decision**: Maintain a minimal, self-contained `ffi.rs` module directly declaring the stable `libmpv` v2 C API symbols (`mpv_create`, `mpv_initialize`, `mpv_terminate_destroy`, `mpv_set_option*`, `mpv_set_property_async`, `mpv_command_async`, `mpv_observe_property`, `mpv_wait_event`, `mpv_wakeup`, etc.). `build.rs` locates `libmpv` via `MPV_LIB_DIR`, `pkg-config`, and standard Homebrew paths (`/opt/homebrew/lib`, `/usr/local/lib`) with rpath embedding on macOS.
- **Note on Homebrew `pkg-config`**: Homebrew's `mpv.pc` declares `Requires.private: libarchive` (which is keg-only), causing `pkg-config --libs mpv` to fail unless `PKG_CONFIG_PATH` includes `libarchive`. Falling back directly to `/opt/homebrew/lib/libmpv.dylib` guarantees zero-friction builds on Apple Silicon macOS.

## ADR-002: macOS `vo=gpu-next` (`macvk`) Single-Window Compositing Bridge

- **Context**: `docs/DESIGN.md` section 3.1 mandates `vo=gpu-next` (`libplacebo`) with `wid` embedding under a transparent `WKWebView` rather than legacy OpenGL `mpv_render_context`. However, upstream `mpv 0.42.0` on macOS ships `vo=gpu-next` exclusively with `gpu-context=macvk` (Vulkan/MoltenVK over `CAMetalLayer`), which dropped legacy Cocoa `wid` handling and has not yet merged native `wid` support for `macvk` (tracked upstream in `mpv-player/mpv#13608`). Additionally, `mpv`'s `MacCommon.config` performs `dispatch_sync(DispatchQueue.main, ...)` during VO creation and `MacCommon.isVisible()` checks `window.occlusionState.contains(.visible)`.
- **Decision**:
  1. Always pass `MpvContainerView`'s pointer via `wid` so Windows (`HWND`), Linux (`X11`), and future upstream macOS `macvk` `wid` builds work natively without code changes.
  2. Configure `force-window=no`, `border=no`, and `keepaspect-window=no` so `mpv_initialize` never deadlocks on the main thread during Tauri `setup()` and Browse Mode remains completely clean until media playback begins.
  3. On macOS, observe `libmpv`'s `window-id` property (which returns the `NSWindow *` created by `macvk`). When `macvk` spawns an auxiliary `NSWindow`, the macOS AppKit compositor on the main thread:
     - Reparents `mpv`'s `contentView` (which hosts `mpv`'s `CAMetalLayer`) directly into `MpvContainerView`, positioned strictly **below** the transparent `WKWebView` inside Tauri's single `NSWindow`.
     - Converts the now-empty auxiliary `NSWindow` into a completely invisible, non-interactive `0.0`-alpha child window (`addChildWindow:ordered:.below`, no shadow, `ignoresMouseEvents = true`, `ignoresCycle | transient | fullScreenAuxiliary`) synchronized to `MpvContainerView`'s screen rect.
  - **Why**: Core Animation composites `libplacebo`/MoltenVK/Metal frames (with full HDR/EDR and Phase 2 GLSL shader support) directly beneath our transparent `WKWebView` inside a single native `NSWindow` with native rounded corners, fullscreen animations, and Mini-Player viewport rects, while preserving `macvk`'s `occlusionState` visibility tracking and HiDPI `framePixel` resize signaling.

## ADR-003: Frontend Framework Selection (SolidJS + Vite + CSS Variables)

- **Context**: `docs/DESIGN.md` section 2.1 specifies TypeScript + a lightweight reactive frontend framework + CSS Variables with `<16ms` HUD responsiveness and `10–15 Hz` progress streaming.
- **Decision**: Use **SolidJS 1.9** with **Vite 6**, TypeScript strict mode, and pure CSS custom properties (no heavy component libraries or virtual DOM diffing overhead). High-frequency `time-pos` telemetry from Tauri's `Channel` updates only the seek track and timecode DOM nodes directly.

## ADR-004: Speed Stepping & Core Keyboard Shortcuts

- **Context**: `docs/DESIGN.md` section 6.4 aligns with `mpv`/IINA muscle memory (`Space`, `,`/`.`, `[`/`]`, `v`, `j`, `f`, `Cmd/Ctrl + 1/2/3`, long-press `Right` > `250ms` for temporary `2.0x`).
- **Decision**:
  - `[` / `]` adjust playback speed by `-0.25x` / `+0.25x` (clamped `0.25x` to `4.0x`); `Backspace` resets speed to `1.0x`.
  - Short-pressing `Left` / `Right` seeks `-5s` / `+5s` (`Shift` modifies to `-1s` / `+1s`). Holding `Right` for more than `250ms` engages temporary `2.0x` playback with a persistent top-left OSD badge and restores the prior speed immediately upon key release.
  - `Cmd/Ctrl + 1 / 2 / 3` resize the window to `0.5x / 1.0x / 2.0x` of the video's native display dimensions (in logical points), center-anchored and clamped to the monitor work area.
  - `a` (and `#`) cycles audio tracks; `j` / `Shift + J` cycles subtitle tracks; `v` toggles subtitle visibility; `z` / `x` adjust subtitle delay by `-0.1s` / `+0.1s`.

## ADR-005: Windows & Linux Platform Branches (Verification Scope)

- **Context**: Phase 1 development and verification are executed on macOS Apple Silicon (`arm64`).
- **Decision**:
  - **Windows (`#[cfg(target_os = "windows")]`)**: Implemented the Win32 child host `HWND` compositor (`WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS | WS_DISABLED`, Z-ordered at `HWND_BOTTOM`) paired with transparent WebView2 (`Color(0, 0, 0, 0)`) and `SetWindowPos` viewport synchronization, plus the `WindowsCompositionMode::OwnedOverlay` enum hook for hybrid-GPU compatibility. **Not runtime-tested on a physical Windows machine yet.**
  - **Linux (`#[cfg(target_os = "linux")]`)**: Implemented display-server detection (`WAYLAND_DISPLAY` / `DISPLAY`) and X11 `wid` / Wayland option mapping. **Not runtime-tested on Linux yet.**

## ADR-006: Phase 1 Persistence Scope for Recent Files

- **Context**: `docs/DESIGN.md` section 2.1 allocates SQLite (WAL mode) for playback history, resume points, subtitle caches, and plugin KV storage.
- **Decision**: In Phase 1, the Browse Mode recent-files strip uses lightweight `localStorage` persistence on the desktop frontend so users can immediately test one-click reopen/resume without introducing SQLite schema migrations before Phase 2's plugin & cache tables are finalized.
