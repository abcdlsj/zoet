# Zoet

A cross-platform modular desktop video player built with **Tauri v2 (Rust)** and **`libmpv`** (`vo=gpu-next` / `libplacebo`).

Architecture and UX specifications live in [`docs/DESIGN.md`](docs/DESIGN.md); implementation decisions and platform trade-offs are recorded in [`docs/DECISIONS.md`](docs/DECISIONS.md).

## Phase 1 Status

Phase 1 delivers the cross-platform rendering foundation and minimalist playback HUD loop:

- **Monorepo & Crate Boundaries**: Structured per `docs/DESIGN.md` §2.3 with clean architectural boundaries for Phase 2–4 crates (`plugin-runtime`, `ai-pipeline`, `os-integration`, `@zoet/plugin-sdk`).
- **Rendering & Concurrency (`crates/player-core`)**:
  - Direct `libmpv` v2 C FFI wrapper configured with `vo=gpu-next` (`libplacebo`), `hwdec=auto-safe`, and input/OSD delegation to the HUD layer.
  - Dedicated wakeup-driven event loop (`mpv_wait_event` / `mpv_wakeup`, zero polling) with async command dispatch that never blocks the OS UI main thread.
  - Tiered telemetry throttling: ~12 Hz HUD progress streamed via Tauri `Channel`, plus a 0.1 Hz plugin progress gateway hook (bypassed on `pause`, `seek`, and `eof`).
- **Native Window Compositing (`apps/desktop/src-tauri`)**:
  - **macOS (Apple Silicon, verified)**: Transparent `WKWebView` layered over a `CAMetalLayer`-backed `MpvContainerView` inside a single `NSWindow`, bridging `mpv`'s `macvk` Metal surface (see ADR-002), center-anchored aspect-ratio window fit (clamped to 85% of monitor work area), macOS traffic-light fade sync, and single-instance Browse / Play / Mini-Player switching.
  - **Windows (implemented, not yet verified on physical hardware)**: Win32 `WS_DISABLED` child `HWND` at `HWND_BOTTOM` beneath a transparent WebView2 layer (`d3d11` default, `vulkan` selectable) with `SetWindowPos` bounds synchronization and `OwnedOverlay` compatibility hook.
  - **Linux (scaffolded, not yet verified)**: Startup display-server probe (`WAYLAND_DISPLAY` / `DISPLAY`) and option routing.
- **Minimalist HUD & Interaction (`apps/desktop`)**:
  - Dark Vibrancy Glass floating OSC capsule (repositionable by dragging, hover-expanding seek track with timecode tooltip, hover-expanding volume slider, speed and subtitle/audio track popovers).
  - Top-left transient OSD pill (`1.2s` hold + `180ms` ease-out fade; persistent badge during long-press fast-forward).
  - Anti-accidental-click window drag state machine (`> 4px` drags window; `<= 4px` discriminates single vs. double click).
  - HUD & cursor auto-hide state machine (`2.0s` stillness hide, `> 2px` wake, locked when paused, hovering chrome, or scrubbing).
  - Core `mpv` / IINA keyboard shortcuts, long-press `Right` (> `250ms`) temporary `2.0x` speedup, and trackpad/wheel volume & seek gestures.

## Repository Layout

```text
.
├── apps/desktop/              # SolidJS + TypeScript HUD frontend & Tauri v2 Rust host (src-tauri/)
├── crates/player-core/        # libmpv FFI engine, throttling gateway, geometry math, wid config
├── crates/plugin-runtime/     # Phase 2 boundary: plugin manifest & registry contracts
├── crates/ai-pipeline/        # Phase 3 boundary: subtitle translation & ASR pipeline contracts
├── crates/os-integration/     # Phase 4 boundary: media center, PiP, sleep inhibitor, keychain traits
├── packages/plugin-sdk/       # Phase 2 boundary: zero-dependency TypeScript plugin SDK types
├── plugins/emby/              # Phase 2 placeholder for the official Emby reference plugin
├── assets/shaders/            # Phase 2 placeholder for built-in GLSL upscaling shaders
└── docs/
    ├── DESIGN.md              # Authoritative architecture & UX specification
    └── DECISIONS.md           # Implementation ADRs and platform notes
```

## Prerequisites

- **Rust**: 1.90+ (`rustup`)
- **Node.js**: 20+ and **pnpm** 9+
- **`libmpv`**:
  - **macOS (Apple Silicon / Intel)**:
    ```bash
    brew install mpv
    ```
  - **Windows** *(not yet runtime-verified)*:
    Download a prebuilt `libmpv` dev package (`mpv-dev-x86_64`) with `libmpv-2.dll` and its import library (`mpv.lib` / `libmpv.dll.a`), set `MPV_LIB_DIR` to the library directory, and place `libmpv-2.dll` beside the built executable or on `PATH`.
  - **Linux** *(not yet runtime-verified)*:
    Install `libmpv-dev` (Debian/Ubuntu) or `mpv` (Arch/Fedora) and `pkg-config`.

## Build & Run

1. Install JavaScript workspace dependencies:
   ```bash
   pnpm install
   ```

2. Build the frontend bundle:
   ```bash
   pnpm build
   ```

3. Run the desktop application (or pass a local video path to open immediately):
   ```bash
   cargo run -p zoet-desktop
   # Or open a local video directly:
   cargo run -p zoet-desktop -- /path/to/video.mp4
   ```

4. For live frontend HMR during UI development, start Vite in one terminal (`pnpm dev`) and run Tauri dev or `cargo run -p zoet-desktop` against `http://localhost:1420`.

## Testing & Verification

```bash
# Rust formatting, lints, and unit tests
cargo fmt --all -- --check
cargo clippy --workspace --all-targets
cargo test --workspace

# TypeScript typecheck, unit tests, and production bundle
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
| **macOS (Apple Silicon)** | Verified | Built, unit-tested, and verified playing local video with `vo=gpu-next` (`macvk` / MoltenVK) + transparent HUD overlay. |
| **Windows (Win32 + WebView2)** | Unverified on hardware | Win32 child `HWND` (`WS_DISABLED`, `HWND_BOTTOM`) + `d3d11`/`vulkan` backend code is structurally in place; physical Windows validation is pending. |
| **Linux (X11 / Wayland)** | Unverified on hardware | Display-server probe and option routing are in place; physical Linux validation is pending. |
