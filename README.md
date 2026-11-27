<p align="center">
  <img src="assets/icon/appicon.svg" width="128" alt="Zoet icon">
</p>

<h1 align="center">Zoet</h1>

<p align="center">
  A minimal desktop video player built on <b>Tauri v2</b> and <b>libmpv</b>, with real-time GPU upscaling and sandboxed plugins for media sources.
</p>

<p align="center">
  <img src="docs/screenshots/emby-home.jpg" width="860" alt="Emby plugin home">
</p>

## Features

- **libmpv playback.** `vo=gpu-next` (libplacebo) with hardware decoding, a floating Liquid Glass HUD, mpv/IINA-style shortcuts, and a Mini-Player.
- **Real-time super-resolution.** Hot-switchable GLSL presets (ArtCNN, Anime4K, FSRCNNX), automatic bypass for 4K or oversized sources, a dropped-frame circuit breaker, and an in-frame A/B split comparison.
- **Native macOS 26 look.** `NSGlassEffectView` Liquid Glass chrome, with an `NSVisualEffectView` fallback on older macOS.
- **Sandboxed plugins.** Each plugin runs in an isolated iframe served from `plugin://`, talks to the host through `@zoet/plugin-sdk`, and gets its own SQLite storage, secrets, and an allowlisted network proxy. Plugins can be enabled or disabled from the Plugins page.
- **Official plugins.**
  - **Emby:** works with Emby and Jellyfin servers. Supports multiple servers, Continue Watching and Next Up rows, library browsing with infinite scroll, search, and resume with progress reporting. You can pick audio and subtitle tracks from the server, choose direct play or HLS transcode, and skip intros and credits.
  - **Podcasts:** subscribe by RSS/Atom URL or iTunes search, import and export OPML, and manage an Up Next queue. Includes played state, per-episode resume, chapters, speed control, skip buttons, and a sleep timer.

## Screenshots

| Plugins | Emby detail |
| :---: | :---: |
| <img src="docs/screenshots/plugins.jpg" alt="Plugins page"> | <img src="docs/screenshots/emby-detail.jpg" alt="Emby item detail with track selection"> |

| Podcasts queue | Podcast show |
| :---: | :---: |
| <img src="docs/screenshots/podcasts-queue.jpg" alt="Podcasts queue with Now Playing bar"> | <img src="docs/screenshots/podcasts-show.jpg" alt="Podcast show page"> |

<sub>Screenshots use the local mock Emby server and sample podcast feeds.</sub>

## Documentation

- [`docs/DESIGN.md`](docs/DESIGN.md): architecture and UX specification.
- [`docs/DECISIONS.md`](docs/DECISIONS.md): implementation ADRs, shader licensing, and platform trade-offs.
- [`docs/plugins/README.md`](docs/plugins/README.md): how to write and register an official plugin. Design notes for [Emby](docs/plugins/EMBY.md) and [Podcasts](docs/plugins/podcasts.md) are in the same folder.

## Repository Layout

```text
.
├── apps/desktop/              # SolidJS + TypeScript HUD frontend & Tauri v2 Rust host (src-tauri/)
├── crates/player-core/        # libmpv FFI engine, PlayerController trait, throttling, geometry, upscaling
├── crates/plugin-runtime/     # Manifest validation, plugin:// asset loader, CORS proxy, SQLite WAL storage
├── crates/ai-pipeline/        # Phase 3 boundary: subtitle translation & ASR pipeline contracts
├── crates/os-integration/     # Phase 4 boundary: media center, PiP, sleep inhibitor, keychain traits
├── packages/plugin-sdk/       # Zero-dependency TypeScript postMessage RPC SDK for plugins
├── plugins/official/          # Official plugin collection (registry.json, emby/, podcasts/)
├── assets/shaders/            # Built-in GLSL super-resolution & A/B split shaders + license table
├── tests/mock-emby/           # Local Mock Emby Server & E2E test fixture (not shipped)
└── docs/
    ├── DESIGN.md              # Authoritative architecture & UX specification
    ├── DECISIONS.md           # Implementation ADRs, shader licenses, and platform notes
    ├── plugins/               # Plugin guide, Emby and Podcasts design notes
    └── screenshots/           # Images used in this README
```

## Prerequisites

- **Rust**: 1.90+ (`rustup`)
- **Node.js**: 22+ and **pnpm** 9+
- **`libmpv`**:
  - **macOS**: `brew install mpv`
  - **Windows**: from a Visual Studio Developer PowerShell, run `./scripts/fetch-libmpv-windows.ps1`, then set `MPV_LIB_DIR` to `apps/desktop/src-tauri/libmpv`. The script downloads a pinned [shinchiro](https://github.com/shinchiro/mpv-winbuild-cmake) build, generates `mpv.lib`, and stages `libmpv-2.dll`, which the Windows bundle ships next to `Zoet.exe`.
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

Pushing a `v*` tag runs `.github/workflows/release.yml`, which builds both a macOS Apple Silicon `.dmg` (with `libmpv` and `MoltenVK` bundled into `Zoet.app`, no Homebrew required) and a Windows x64 NSIS `.exe` installer (with `libmpv` bundled), extracts the matching version notes from [`CHANGELOG.md`](CHANGELOG.md) (falling back to GitHub auto-generated notes), and publishes a GitHub Release (or pre-release for tags containing `-`, such as `v0.2.0-rc.1`). The workflow can also be started manually (`workflow_dispatch`); installers are then available as workflow artifacts.

- **macOS first launch:** Release builds are ad-hoc signed (no Apple Developer ID), so macOS Gatekeeper will block double-clicking a downloaded build. Right-click `Zoet.app` -> **Open**, or clear quarantine after copying to `/Applications`:
  ```bash
  xattr -dr com.apple.quarantine /Applications/Zoet.app
  ```
- **Windows first launch:** Release builds are unsigned; Windows SmartScreen will prompt on first launch ("More info" -> "Run anyway").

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
| **iOS (iPhone / Simulator)** | Simulator-verified | Tauri v2 iOS app with native `AVPlayer` + `AVPlayerLayer` behind transparent `WKWebView`, plugin-first Hub with surfaced Emby & Podcasts previews, floating bottom Tab Bar, touch gesture HUD, background audio, Lock Screen / Dynamic Island Now Playing, native PiP, and AirPlay. Open `apps/desktop/src-tauri/gen/apple/zoet-desktop.xcodeproj` in Xcode to run on a physical iPhone. |
