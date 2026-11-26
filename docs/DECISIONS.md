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
- **Decision**: Local recent-files history currently uses lightweight `localStorage` on the desktop frontend, while per-plugin isolated KV storage, secrets, and trusted self-signed TLS origins use SQLite in WAL mode (`crates/plugin-runtime`). Local playback history migration into the shared SQLite store can follow in Phase 3 alongside subtitle segment caches.

## ADR-007: Bundled GLSL Shader Licensing & A/B Split-Screen Hook Architecture

- **Context**: `docs/DESIGN.md` section 4.1 specifies real-time GPU upscaling presets (`Anime4K`, `ArtCNN_C4F16`, `FSRCNNX_x2_8-0-4-1`, `KrigBilateral`) and an in-frame A/B split-screen comparison mode without external ML runtimes.
- **Decision**:
  - Bundle the official upstream plaintext `.glsl` shaders (~405 KB total) in `assets/shaders/` so all three presets work offline out-of-the-box within the `< 25 MB` package budget:
    - **ArtCNN (`ArtCNN_C4F16.glsl`)**: MIT License (Joao Chrisostomo, Kacper Michajłow).
    - **Anime4K (`Anime4K_Clamp_Highlights.glsl`, `Anime4K_Restore_CNN_M.glsl`, `Anime4K_Upscale_CNN_x2_M.glsl`, `Anime4K_Upscale_Denoise_CNN_x2_M.glsl`)**: MIT License (bloc97).
    - **FSRCNNX (`FSRCNNX_x2_8-0-4-1.glsl`)**: GNU LGPL v3.0 or later (igv).
    - **KrigBilateral (`KrigBilateral.glsl`)**: GNU LGPL v3.0 or later (Shiandow / igv).
    - **Zoet A/B Split Shaders (`zoet_ab_*.glsl`)**: MIT License (Zoet Contributors).
  - **LGPL-3.0 Compliance**: `FSRCNNX` and `KrigBilateral` are shipped as separate, uncompiled plaintext `.glsl` resource files loaded dynamically by `libmpv` at runtime rather than compiled or statically linked into Zoet's Rust binary, allowing end users to inspect or replace them freely. Full attributions are tracked in `assets/shaders/README.md`.
  - **A/B Split-Screen Hooks**: Because `ArtCNN`/`FSRCNNX` hook mpv's `LUMA` stage while `Anime4K` hooks `MAIN`, `resolve_shader_chain` wraps `LUMA` presets with `zoet_ab_capture_luma.glsl` -> preset -> `zoet_ab_split_luma.glsl` -> `zoet_ab_divider.glsl`, and wraps `MAIN` presets with `zoet_ab_capture_main.glsl` -> preset -> `zoet_ab_split_main.glsl`.

## ADR-008: Isolated Plugin Storage & Secrets Boundary

- **Context**: `docs/DESIGN.md` sections 2.1 and 5.3 isolate plugin KV state in SQLite (WAL) and credentials in OS-native Keychain / Credential Manager.
- **Decision**: Phase 2 persists plugin KV entries (`plugin_kv`), user-approved self-signed origins (`plugin_trusted_origins`), and plugin secrets (`plugin_secrets`) in SQLite WAL mode strictly partitioned by `plugin_id` with permission enforcement (`permissions.storage`) and single-call `clear_plugin` cleanup. Swapping `plugin_secrets` onto macOS Keychain / Windows Credential Manager via `crates/os-integration::SecretStore` is deferred to Phase 4 so headless CI and cross-platform tests remain deterministic without OS keychain unlock prompts.

## ADR-009: `plugin://` Sandbox Protocol & Redirect Credential Stripping

- **Context**: `docs/DESIGN.md` sections 5.2, 5.3, and 7.2 require sandboxed `<iframe>` plugin execution, a `plugin://` custom protocol, CORS-free `reqwest` proxying with explicit self-signed certificate opt-in, and auth-header stripping across cross-origin redirects.
- **Decision**:
  - `plugin://<id>/<path>` canonicalizes asset paths against the plugin's root directory and rejects any traversal or symlink escape.
  - `PluginHttpProxy` configures `reqwest` with `redirect::Policy::none()` and executes a bounded 10-hop redirect loop that re-checks `permissions.network` at every hop and strips `Authorization`, `Cookie`, `Proxy-Authorization`, `X-Emby-Token`, `X-MediaBrowser-Token`, `X-Plex-Token`, and `X-API-Key` whenever scheme, host, or port changes.
  - Self-signed HTTPS trust requires BOTH `permissions.allowSelfSignedTls: true` in `manifest.json` AND explicit user approval stored per `(plugin_id, origin)`. That exact trust decision is mirrored to `libmpv`'s `tls-verify` property when launching media playback for that origin.

## ADR-010: Emby Reference Plugin Packaging & Local Mock Test Fixture

- **Context**: `plugins/emby` serves as the acceptance benchmark for the plugin architecture, and no live external Emby server is assumed in development or CI.
- **Decision**: Author `plugins/emby/` as zero-build ES modules (`manifest.json`, `index.html`, `app.js`, `emby-client.mjs`, `sdk-bridge.js`, `styles.css`, `icon.svg`) speaking the exact `zoet.plugin.rpc.v1` contract defined in `@zoet/plugin-sdk`, inheriting Zoet's semantic CSS variables via `theme:update`. Provide a standalone, non-shipped local mock Emby server (`tests/mock-emby/server.mjs`) and E2E test (`tests/mock-emby/emby-e2e.test.mjs`) verifying login, poster wall, resume ticks, intro markers, HTTP Range streaming, progress reporting, episode switching, and stop reporting.

