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

## ADR-011: Async Disk-Cached Local Video Thumbnails via Headless `libmpv`

- **Context**: Browse Mode's recent media grid needs preview frames for local videos without shipping an external `ffmpeg` binary, blocking the UI thread, or slowing cold start (`docs/DESIGN.md` sections 1.2 & 2.2).
- **Decision**:
  - Implement `ThumbnailCache` in `crates/player-core/src/thumbnail.rs` backed by the already-linked `libmpv` library running headlessly (`vo=image`, `ao=null`, `aid=no`, `sid=no`, `vid=auto`, `frames=1`, `start=10%`, `vf=scale=w=480:h=-2:force_original_aspect_ratio=decrease`, `vo-image-format=jpg`, `vo-image-jpeg-quality=82`).
  - If seeking to `10%` produces no frame (e.g., ultra-short clips or streams without a duration index), automatically retry from `0%`.
  - Key disk cache files (`<app_cache_dir>/thumbnails/<fnv1a-64-hex>.jpg`) by a file fingerprint derived from canonical path, byte length, and modification timestamp, and write atomically via temp file + rename so partial images are never served.
  - Bound background extraction concurrency with a Tokio `Semaphore` (2 permits) and deduplicate concurrent requests for the same fingerprint in memory. The frontend defers thumbnail IPC requests until after Browse Mode's first paint (`setTimeout(..., 0)`), showing a subtle shimmer placeholder while loading and fading in the preview once ready.

## ADR-012: macOS 26 Native Liquid Glass (`NSGlassEffectView`) with `< 26` Vibrancy Fallback

- **Context**: On macOS 26 (Tahoe), first-party apps adopt AppKit's native Liquid Glass material (`NSGlassEffectView` and `NSGlassEffectContainerView`) rather than opaque backgrounds or CSS blur approximation, while macOS `< 26` uses `NSVisualEffectView` vibrancy and Windows/Linux continue using `docs/DESIGN.md` section 6.2 CSS glass tokens.
- **Decision**:
  - **Runtime Class Detection (Zero Compile-Time SDK Lock-In)**: On macOS, `MacCompositor` probes `objc2::runtime::AnyClass::get(c"NSGlassEffectView")` and `c"NSGlassEffectContainerView"` at startup. When present (macOS 26+), it reports `GlassMaterial::LiquidGlass`; on older macOS releases, it falls back seamlessly to `GlassMaterial::Vibrancy` (`NSVisualEffectView`); Windows and Linux report `GlassMaterial::Css` and remain untouched.
  - **Four-Layer Single-Window AppKit Stack**:
    0. `BrowseGlassBackdrop`: Full-window `NSGlassEffectView` (`style = Regular`, `cornerRadius = 0`, adaptive system tint) on macOS 26+, or `NSVisualEffectView` (`UnderWindowBackground` + `BehindWindow`) on macOS `< 26`. Active in Browse and Mini-Player modes; hidden in Play Mode so the video frame renders unobstructed.
    1. `MpvContainerView`: `CAMetalLayer` hosting `libmpv` (`vo=gpu-next` / `macvk`).
    2. `HudGlassContainer`: `NSGlassEffectContainerView` (`spacing = 12pt`) on macOS 26+ (plain `NSView` on `< 26`) positioned **above** `MpvContainerView` and **below** the transparent `WKWebView`. Play Mode HUD elements (`FloatingOsc` capsule, quick popovers, top-left `OsdPill`, `Skip Intro` pill, overload banner) synchronize their logical DOM rects and corner radii via `requestAnimationFrame`-coalesced `sync_hud_glass_surfaces` IPC calls so native `NSGlassEffectView` instances with a neutral dark tint (`rgba(20, 20, 22, 0.46)` per `DESIGN.md` §6.2) refract the live video frame directly underneath the HUD controls.
    3. Transparent `WKWebView`: Renders crisp monochrome iconography, typography, and hairline borders with `backdrop-filter: none` when native glass is active (avoiding double-blur), and `--browse-bg: transparent` with translucent neutral card surfaces so both the Local Browse stage and sandboxed plugin iframes sit directly on the native macOS 26 Liquid Glass window chrome.
  - **Verification Scope**: Live-verified on macOS 26.4.1 (Apple Silicon). The macOS `< 26` `NSVisualEffectView` fallback branch is compiled and type-checked on every build, but has not been runtime-verified on a physical macOS 15/14 host.

## ADR-013: Generic Binary HTTP Proxy Mode (`responseType: "base64"`) & Bundled Emby Plugin

- **Context**: Sandboxed plugins render artwork via `<img src="...">`, which works directly for HTTP and CA-trusted HTTPS origins. However, when a user opts into trusting a self-signed HTTPS origin (`host.http.setTrustedOrigin`), Rust `reqwest` and `libmpv` honor that trust decision while the WebView's native `<img>` loader still rejects untrusted certificates. Additionally, rewriting `plugins/emby` as a full-featured general-purpose client benefits from TypeScript + SolidJS while `PluginCatalog` loads `plugins/emby` directly from disk at runtime without invoking a bundler.
- **Decision**:
  - Extend `HostHttpRequest` in `@zoet/plugin-sdk` and `HttpProxyRequest` in `crates/plugin-runtime` with an optional, source-agnostic `responseType?: "text" | "base64"` field (defaulting to `"text"` for full backward compatibility). When `"base64"` is requested, `PluginHttpProxy` reads raw response bytes and returns standard Base64 in `body`, allowing any plugin to load binary artwork or assets over trusted self-signed HTTPS origins and authenticated endpoints without weakening WebView TLS policy.
  - Author `plugins/emby` in TypeScript + SolidJS (reusing workspace dependencies) bundled via Vite into deterministic, hash-free files under `plugins/emby/dist/` (`app.js`, `app.css`) loaded by `plugins/emby/index.html` (`manifest.entry = "index.html"`), and commit `plugins/emby/dist/` so `PluginCatalog::load_from_dirs` always finds a ready-to-serve bundle without a runtime build step.




## ADR-014: Dedicated Plugins Area Separate From Zoet's Home

- **Context**: Plugins previously appeared as icons in a left navigation rail next to Zoet's own "Local & Recent" home, which made third-party sources look like part of the core app.
- **Decision**: Zoet's home shows only Zoet's own UI. A single Plugins button in the top strip opens a Zoet-owned management page (`PluginsView`) that lists every discovered plugin with its icon, version, Official/Local source, description, and manifest permissions, plus an enable switch and a two-click "Clear data" action. Opening an enabled plugin gives its sandboxed iframe the whole content area, where it may apply its own styling; Zoet keeps only the top strip with a back button to the Plugins page. Disabling a plugin or clearing its data unmounts its iframe so the next open starts fresh. Enabled state persists in the plugin SQLite store and is enforced in Rust for every plugin command and `plugin://` asset request.

## ADR-015: iOS Plugin-First Architecture, Hub Content Contract & Dual-Backend Engine (`MPVKit` + `AVPlayer`)

- **Context**: On iPhone, streaming from media servers (Emby/Jellyfin, including direct-play-only servers that disable server-side transcoding/remuxing and serve `.mkv` HEVC/DTS/ASS/PGS streams) and listening to Podcasts are the primary workflows. Apple's `AVPlayer` cannot demux Matroska (`.mkv`), DTS, or ASS/PGS subtitles, while shipping `AVPlayer` for background audio (Podcasts) minimizes power draw.
- **Decision**:
  - **Shared Tauri v2 + Rust Plugin Runtime**: Compile `zoet-plugin-runtime` (SQLite WAL, `reqwest` rustls CORS proxy, self-signed TLS trust, `plugin://` custom protocol) and the official `emby`, `podcasts`, and `webdav` plugins unchanged onto `aarch64-apple-ios` / `aarch64-apple-ios-sim`, gating desktop `libmpv` FFI in `crates/player-core` behind `#[cfg(not(target_os = "ios"))]`.
  - **Dual-Backend Native iOS Engine (`ZoetIosPlayer.swift` + `ZoetMpvBackend.swift`)**: Implement `PlayerController` on iOS via a Rust ↔ Swift `@_cdecl` vtable routing:
    - **Video (`audioOnly == false`) → `ZoetMpvBackend` (`MPVKit` SPM XCFramework)**: Runs `libmpv` (`vo=gpu-next`, `gpu-api=vulkan`, `gpu-context=moltenvk`, `hwdec=videotoolbox`, `ao=audiounit`, `target-colorspace-hint=yes`) directly into a `CAMetalLayer` mounted beneath the transparent `WKWebView`. Unlocks direct play of `.mkv`/HEVC/HDR/AC3/EAC3/DTS/ASS/PGS, bundled GLSL super-resolution shaders (`ArtCNN`/`Anime4K`/`FSRCNNX` via `libplacebo`), self-signed TLS trust (`tls-verify`), and native external subtitles (`sub-add`), while pausing and disabling `vid` on app backgrounding for Metal safety.
    - **Background Audio (`audioOnly == true`, e.g. Podcasts) → `AVPlayer`**: Preserves ultra-low-power background audio playback, AirPlay, and system `MPNowPlayingInfoCenter` / `MPRemoteCommandCenter` controls.
  - **Plugin-First iOS Hub & Source-Agnostic `host.hub` Contract**: On iOS, Zoet launches to a Plugin Hub (`MobileShell`) paired with a floating bottom Tab Bar promoting enabled plugins (Emby, Podcasts) to primary tabs. To surface live plugin previews (Emby Continue Watching / Next Up, Podcasts Up Next / Recent Episodes) directly on the Hub without hardcoding any source in the core host (`docs/DESIGN.md` §1.3), `@zoet/plugin-sdk` defines `host.hub.publishSummary(summary)` (cached in `plugin_hub_summaries` in SQLite for instant cold-start rendering) and `host.hub.onOpen(event)`.
  - **Mobile Plugin Layout (`@zoet/plugin-sdk/sidebar` compact mode)**: Below `600px`, official plugins drop the desktop 56px left icon rail in favor of a compact top segmented bar + slide-over drawer, vertical Detail hero stacking in Emby, and an expandable full-screen audio player sheet in Podcasts.
