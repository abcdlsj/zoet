# Changelog

All notable changes to Zoet are documented in this file.

## [0.2.0] - 2026-11-27

First official stable release for **macOS (Apple Silicon)** and **Windows (x64)** with `libmpv` bundled out of the box.

### Highlights
- **Full Windows 11 playback support:** Rebuilt Windows video compositing using a dedicated borderless companion host window (`ZoetMpvHostWindow`) with its own Win32 message pump, keeping `libmpv` video smoothly synchronized behind the translucent WebView2 HUD (including Always-on-Top, minimize/restore, maximize, and fullscreen).
- **Zero-freeze stream startup:** Resolved an AB-BA lock inversion between `libmpv` video-dimension updates and Tauri window resize events that could hang playback startup on Windows.
- **Redesigned GPU Super-Resolution control:** Replaced the upscale HUD button on both macOS and Windows with a minimalist optical-clarity star icon that lights up with a subtle ice-white glow and indicator dot when active.
- **Manageable Recent History:** Built-in *Recently Played* cards now support removing individual items via a hover remove button or right-click context menu (*Play*, *Remove from Recent*, *Clear All History*), plus a two-step *Clear all* action.
- **Resizable Emby sidebar:** Drag the sidebar divider (`176px`–`380px`, double-click to reset) to customize the width; the preference persists across launches while preserving collapse-to-rail mode.

### Improvements & Fixes
- **Window opacity consistency:** Playback loading backdrop now respects the global Window Opacity setting (50%–100%), including fully solid surfaces at 100%.
- **Clean borderless fullscreen:** Removed the 1px inset rim and Windows 11 DWM border/corner artifacts in fullscreen and maximized views on both macOS and Windows.
- **Diagnostic logging hook:** Added optional `ZOET_MPV_LOG` environment variable (defaults to `warn`) for troubleshooting `libmpv` playback issues without noisy default logs.

## [0.1.3] - 2026-11-27

- Fixed Windows plugin iframe loading (`http://plugin.localhost/<id>/...`) for WebView2 custom protocol routing.
- Added configurable **Window Opacity** (50%–100%, default 90%) in Settings with live sync across the main window, Settings window, and plugins.

## [0.1.2] - 2026-11-27

- Added dedicated Settings window, translucent Play Mode context menu, Windows Browse window controls, and Emby top media-type switcher with IMDB rating sorting/filtering.
- Isolated local recent history from Emby/plugin stream URLs and improved HUD auto-hide & streaming cache behavior.
