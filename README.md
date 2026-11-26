# Zoet

A cross-platform modular desktop video player built with **Tauri v2 (Rust)** and **`libmpv`** (`vo=gpu-next` / `libplacebo`).

Architecture and UX specifications live in [`docs/DESIGN.md`](docs/DESIGN.md); implementation decisions, shader licensing, and platform trade-offs are recorded in [`docs/DECISIONS.md`](docs/DECISIONS.md).

## Current Milestone Status (Phase 1 + Phase 2)

- **Core Rendering & Concurrency (`crates/player-core`)**:
  - Direct `libmpv` v2 C FFI wrapper configured with `vo=gpu-next` (`libplacebo`), `hwdec=auto-safe`, and input/OSD delegation to the HUD layer behind a testable `PlayerController` trait.
  - Dedicated wakeup-driven event loop (`mpv_wait_event` / `mpv_wakeup`, zero polling) with async command dispatch and tiered throttling (~12 Hz HUD telemetry via Tauri `Channel`; 0.1 Hz plugin progress bypassed on `pause`, `seek`, and `eof`).
- **GPU Real-Time Super-Resolution (`crates/player-core/src/upscale.rs`, `assets/shaders/`)**:
  - Built-in hot-switchable GLSL presets: **Clear Lines** (`ArtCNN_C4F16`), **Denoise & Restore** (`Anime4K` + `deband`), and **Cinema Sharpness** (`FSRCNNX_x2_8-0-4-1` + `KrigBilateral`).
  - Automatic bypass for native 4K (`>= 2160p`) or sources meeting/exceeding the current physical viewport height.
  - Dropped-frame circuit breaker observing `vo-delayed-frame-count` (> 5% drop rate sustained over 3 seconds) with one-click downgrade alert.
  - In-frame **A/B Split-Screen Comparison** shaders (`zoet_ab_*.glsl`) compatible with both `LUMA` and `MAIN` shader hooks.
- **Sandboxed Plugin Runtime (`crates/plugin-runtime`, `packages/plugin-sdk`)**:
  - 100% media-source-agnostic core: plugin directory scanner, `manifest.json` semver & security validation, root-confined `plugin://` custom URI scheme protocol, and `<iframe sandbox="allow-scripts allow-forms">` isolation kept mounted across Play Mode transitions.
  - Controlled `reqwest` CORS proxy (`host.http.fetch`) enforcing `permissions.network` allowlists, explicit per-origin self-signed TLS opt-in (mirrored to `libmpv`'s `tls-verify`), and automatic credential-header stripping across cross-origin redirects.
  - Per-plugin isolated SQLite (WAL) storage (`host.storage`, `host.secrets`, trusted origins) and zero-dependency `@zoet/plugin-sdk` `postMessage` RPC client (`host.player.play`, `host.player.on`).
- **Official Plugin Collection (`plugins/official/`)**:
  - Includes the official Emby client plugin (`plugins/official/emby`, `media.emby`) built strictly on the plugin SDK contract: multi-server auth with self-signed TLS opt-in, Home rows, Library browsing, Item detail, Search, resume playback, intro markers, external subtitles, progress/stop reporting, and HLS transcode fallback. See [`docs/plugins/README.md`](docs/plugins/README.md) for adding official plugins.
- **Native Window Compositing & Minimalist HUD (`apps/desktop`)**:
  - **macOS (Apple Silicon, verified on macOS 26.4)**:
    - Four-layer single-window AppKit compositor: native **macOS 26 Liquid Glass** (`NSGlassEffectView` / `NSGlassEffectContainerView`) for Browse Mode window chrome and Play Mode HUD capsules/pills with runtime `NSVisualEffectView` vibrancy fallback on macOS `< 26` (ADR-012), `CAMetalLayer`-backed `MpvContainerView` bridging `mpv`'s `macvk` Metal surface (ADR-002), and transparent `WKWebView` on top.
    - Center-anchored aspect-ratio window fit (clamped to 85% work area), traffic-light fade sync, and single-instance Browse / Play / Mini-Player transitions.
  - **Browse Mode Local Video Thumbnails (`crates/player-core/src/thumbnail.rs`)**:
    - Non-blocking off-main-thread preview extraction (~10% duration via headless `libmpv` `vo=image`) with atomic disk caching keyed by file fingerprint (`path + size + mtime`) and shimmer loading placeholders (ADR-011).
  - **Windows (implemented, not yet verified on physical hardware)**: Frameless Win32 `WS_DISABLED` child `HWND` at `HWND_BOTTOM` beneath transparent WebView2 (`d3d11` default, `vulkan` selectable) with `SetWindowPos` bounds sync and `OwnedOverlay` compatibility hook; retains CSS `backdrop-filter` glass tokens.
  - **Linux (scaffolded, not yet verified)**: Startup display-server probe (`WAYLAND_DISPLAY` / `DISPLAY`); retains CSS `backdrop-filter` glass tokens.
  - Dark Vibrancy / Liquid Glass floating OSC capsule (draggable, seek track with marker notches & timecode tooltip, hover volume, speed/track/upscaling popovers), top-left OSD pill, anti-accidental-click drag guard (`> 4px`), HUD/cursor auto-hide state machine (`2.0s`), core `mpv`/IINA shortcuts, and long-press `Right` (`> 250ms`) temporary `2.0x` speedup.

## Repository Layout

```text
.
├── apps/desktop/              # SolidJS + TypeScript HUD frontend & Tauri v2 Rust host (src-tauri/)
├── crates/player-core/        # libmpv FFI engine, PlayerController trait, throttling, geometry, upscaling
├── crates/plugin-runtime/     # Manifest validation, plugin:// asset loader, CORS proxy, SQLite WAL storage
├── crates/ai-pipeline/        # Phase 3 boundary: subtitle translation & ASR pipeline contracts
├── crates/os-integration/     # Phase 4 boundary: media center, PiP, sleep inhibitor, keychain traits
├── packages/plugin-sdk/       # Zero-dependency TypeScript postMessage RPC SDK for plugins
├── plugins/official/          # Official plugin collection (registry.json + emby/)
├── assets/shaders/            # Built-in GLSL super-resolution & A/B split shaders + license table
├── tests/mock-emby/           # Local Mock Emby Server & E2E test fixture (not shipped)
└── docs/
    ├── DESIGN.md              # Authoritative architecture & UX specification
    └── DECISIONS.md           # Implementation ADRs, shader licenses, and platform notes
```

## Prerequisites

- **Rust**: 1.90+ (`rustup`)
- **Node.js**: 22+ and **pnpm** 9+
- **`libmpv`**:
  - **macOS**: `brew install mpv`
  - **Windows** *(not yet runtime-verified)*: from a Visual Studio Developer PowerShell, run `./scripts/fetch-libmpv-windows.ps1`, then set `MPV_LIB_DIR` to `apps/desktop/src-tauri/libmpv`. The script downloads a pinned [shinchiro](https://github.com/shinchiro/mpv-winbuild-cmake) build, generates `mpv.lib`, and stages `libmpv-2.dll`, which the Windows bundle ships next to `Zoet.exe`.
  - **Linux** *(not yet runtime-verified)*: Install `libmpv-dev` (Debian/Ubuntu) or `mpv` (Arch/Fedora) and `pkg-config`.

## Build & Run

```bash
# 1. Install JS workspace dependencies and build the desktop frontend
pnpm install
pnpm build

# 2. Run the desktop application
cargo run -p zoet-desktop

# Optional CLI flags for local testing:
cargo run -p zoet-desktop -- /path/to/video.mp4 --upscale=animeClean --split-compare
```

### Releases

Pushing a `v*` tag runs `.github/workflows/release.yml`, which builds an unsigned Windows x64 NSIS installer with libmpv bundled and attaches it to a GitHub pre-release. The workflow can also be started manually (`workflow_dispatch`); the installer is then available as a build artifact. macOS release builds are not produced in CI yet because the app links Homebrew's libmpv; use `pnpm install:mac` locally.

### Testing Emby Plugin Against the Local Mock Server

Start the non-shipped mock Emby fixture in one terminal (optionally pointing `--media` at any local `.mp4` file), then launch Zoet, open **Plugins** from the top bar, and open **Emby**:

```bash
node tests/mock-emby/server.mjs --port=8096 --media=/path/to/sample.mp4
cargo run -p zoet-desktop
```

Sign in with server URL `http://127.0.0.1:8096` and any username (e.g. `demo`, blank password).

## Testing & Verification

```bash
# Rust formatting, strict clippy lints, and workspace unit + integration tests
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace

# TypeScript typecheck, SDK & HUD state-machine tests, Emby E2E fixture test, and production build
pnpm typecheck
pnpm test
pnpm build
```

## Core Shortcuts (Play Mode)

| Shortcut | Action |
| :--- | :--- |
| `Space` | Play / Pause |
| `Left` / `Right` | Seek `-5s` / `+5s` (`Shift` for `-1s` / `+1s`) |
| Hold `Right` (`> 250ms`) | Temporary `2.0x` fast-forward (restores on release) |
| `Tab` | Skip active `intro` marker when contextual pill is shown |
| `Up` / `Down` | Volume `+5%` / `-5%` |
| `M` | Toggle mute |
| `,` / `.` | Frame step backward / forward |
| `[` / `]` / `Backspace` | Speed `-0.25x` / `+0.25x` / reset `1.0x` |
| `V` | Toggle subtitle visibility |
| `J` / `Shift+J` | Cycle subtitle track forward / backward |
| `A` / `#` | Cycle audio track |
| `Z` / `X` | Adjust subtitle timing offset `-0.1s` / `+0.1s` |
| `F` / Double-click canvas | Toggle fullscreen |
| `Cmd/Ctrl + 1 / 2 / 3` | Resize window to `0.5x` / `1.0x` / `2.0x` native video size |
| `Cmd/Ctrl + O` | Open local video file |
| `Cmd/Ctrl + Shift + P` | Toggle Always on Top |
| `Esc` | Close popover -> exit fullscreen -> switch to Mini-Player |

## Platform Verification Matrix

| Platform | Status | Notes |
| :--- | :--- | :--- |
| **macOS 26 (Apple Silicon)** | Verified | Verified unit/integration suites, native `NSGlassEffectView` / `NSGlassEffectContainerView` Liquid Glass chrome & HUD surfaces, disk-cached Browse Mode video thumbnails, live local playback with `vo=gpu-next` (`macvk`) + `ArtCNN`/`Anime4K`/`FSRCNNX` + A/B split shaders, and full Emby plugin flow against the local mock Emby server. |
| **macOS `< 26`** | Compile-checked | Runtime `NSVisualEffectView` vibrancy fallback is compiled and type-checked, but not yet verified on a physical macOS 15/14 host. |
| **Windows (Win32 + WebView2)** | Unverified on hardware | Win32 child `HWND` (`WS_DISABLED`, `HWND_BOTTOM`), `d3d11`/`vulkan` options, and `OwnedOverlay` hook are structurally implemented; physical Windows verification is pending. |
| **Linux (X11 / Wayland)** | Unverified on hardware | Display-server probe and option routing are in place; physical Linux verification is pending. |
