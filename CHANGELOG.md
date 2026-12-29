# Changelog

All notable changes to Zoet are documented in this file.

## [0.6.7] - 2026-12-29

### Added
- **Encrypted account sync (`id-client`):** optional end-to-end encrypted sync (`zoet/default`) for desktop/mobile player preferences and sanitized local recent playback metadata (excluding remote stream URLs and media files), with `zoet://` callback deep-link support, browser/device-QR/recovery-key flows, active session management, and a pure-local default where Account UI stays hidden until connected via `Connect server…`.

### Improved
- **Emby details and saved servers:** clipped summaries expand inline, cast credits open into filmography, and saved servers can be renamed offline or have changed connections verified before the profile is updated; filmography filters and detail scroll positions are kept on return.

## [0.6.6] - 2026-12-26

Zoet 0.6.6 stops the play/pause and other player toggles from flickering after a click, stops Emby/WebDAV played, favorite and autoplay toggles from snapping back, and refreshes every desktop and plugin icon with the Kubai line icon set.

### Fixed
- **Play / pause flicker:** after clicking play or pause, the icon no longer flashes back to the previous state before settling; the same stale-update fix covers mute, volume, playback speed, subtitle toggle, subtitle track, audio track and subtitle delay across the control bar, mini player and mobile HUD.
- **Emby / WebDAV toggles:** marking played or favorite no longer reverts when a background refresh that started before the change lands; episode list watched marks follow the same rule and the cache is cleared after changes. Autoplay-next applies instantly and rapid double taps are no longer dropped.
- **UI typography:** automatic spacing between Chinese and Latin text and strict line breaks, with code and inputs unaffected.

### Changed
- **Kubai icons:** desktop (44), Emby (27) and WebDAV (18) icons now use the Kubai line icon set at 1.65 stroke, scaled to match the previous visual weight; the Emby diamond logo is kept as a brand mark.
- **Playback controls:** rewind 10 / forward 30 use Kubai's rotated arrows with the seconds overlaid, and fullscreen uses diagonal arrows.

## [0.6.5] - 2026-12-14

Zoet 0.6.5 fixes keyboard shortcut badge alignment across the player and command palette, surfaces plugin load errors directly in the UI, and hardens self-updates on Windows and macOS.

### Fixed
- **Crisp shortcut badges:** keyboard shortcut hints and keycaps now use the system sans-serif font stack so modifier symbols (`⌘`, `⌥`, `⇧`, `⌃`, `↵`) align cleanly with key letters instead of falling back unevenly from monospace or display fonts.
- **Visible plugin errors:** failed plugin loads are now recorded and surfaced in the Plugins UI instead of failing silently.
- **Self-updater reliability:** fixed Windows NSIS in-place update path handling, flags, and file-lock waiting, and preserved relaunch failure logs for easier troubleshooting.

## [0.6.4] - 2026-12-09

### Highlights
- **Refined glass UI & typography:** Zoet now bundles offline Space Grotesk display typography with a subtle top rim highlight and quintic press feedback across controls.
- **Crisp SVG controls:** replaced remaining Unicode symbols in the update pill, audio/subtitle delay buttons, and search ratings with clean vector SVG icons.

## [0.6.3] - 2026-12-07

### Highlights
- **Track labels are now readable:** subtitle and audio pickers used to print the raw container tag (`CHI`, `JPN`, `POB`, `und`). They now map ISO 639-2/B codes, deprecated codes and common fansub aliases to a canonical language tag and render it through `Intl.DisplayNames` in your current UI language.
- **App icon joins the unified family:** the desktop, Windows tile and favicon assets are redrawn to the shared family mark set, so Zoet no longer looks like an outlier in the Dock.

### Player
- The floating OSC, the mobile HUD and the right-click track menus share one formatter, so a track reads the same everywhere: the container title when it has one, otherwise the localized language name, otherwise a `Subtitle 2` / `Audio 1`-style fallback.
- Region and special tags get concise overrides instead of ICU's verbosity or a blank: `zh-HK` → 繁体中文（香港）, `zh-CN`/`chs` → 简体中文, `und` → 未知语言, `mul` → 多语言; `es-419` and `pt-BR` resolve to their region variants. Unresolvable tags still fall back to the uppercased raw code, as before.
- Track labels keep the codec and `external` badges next to the resolved name; nothing else about track selection changed.

## [0.6.2] - 2026-12-06

### Highlights
- **Pure Glass Cinema:** the desktop shell is now a true translucent glass surface, sampling what sits behind the window instead of painting opaque panels.
- **Sources live in Settings:** Emby and WebDAV each get an enable switch, permission summary and clear-data under `⌘,` → Sources (`⌘2`); the top bar follows immediately.
- **Real global search:** `⌘F` searches local recents and every enabled source at once; a result opens its detail page or starts playback. `⌘K` still exists.
### Desktop
- The top bar keeps only Home plus the sources you actually enabled, and only real actions keep button styling: source badges, plugin permission summaries, genre chips, episode meta, status text and shortcut hints are now plain `·`-separated text instead of pills.
- Server health is a monochrome icon rather than a green status dot.
- Window opacity: the appearance migration runs once for older configs and no longer overwrites a level you set by hand; the 35% minimum stays readable.

### Emby / WebDAV
- The Emby library header no longer paints an opaque black band beneath the glass top bar, and the scrolling category bar fades out at its right edge instead of clipping the last entry.
- Emby posters get a hairline overlay and the detail-page credits sit on a frosted glass card.
- Sidebar expand and collapse use two distinct icons (frame with `‹` when expanded, frame with `›` when collapsed), consistently in Emby and WebDAV.

### Plugins
- The Podcasts plugin is gone: Zoet is a video player again, keeping audio-only browsing decoupled from it.

### Security
- Release builds of the desktop app now compile out the updater's test overrides (`ZOET_UPDATE_TEST_VERSION`, `ZOET_UPDATE_MANIFEST_URL`, `ZOET_UPDATE_TEST_PUBKEY`). A shipped binary can no longer be pointed at another update channel, told a fake current version, or handed a different trusted signing key through the process environment; the official GitHub Releases URL is the only channel, and localhost download URLs stay unreachable without a custom manifest.
- The `Release` workflow gained a `guard` job (`scripts/check-updater-env-gate.sh`) that rejects any env read in `updater.rs` outside `env_override`, plus post-build assertions: the macOS binary and the Windows installer fail the release if those override strings survive into the artifact or if the official update channel URL goes missing.

### Build
- Local codesigning identity resolution is now the same chain used across the app repos (`<APP>_SIGN_IDENTITY` → `$MACOS_SIGN_IDENTITY` → `$APPLE_SIGNING_IDENTITY` → `~/.config/macos-codesign/identity` → ad-hoc); no identity name is committed and CI keeps building ad-hoc.
- Release notes no longer fall back to shipping a `gh api` error body when changelog extraction leaves the section empty.

## [0.6.1] - 2026-12-03

### Packaging
- macOS build no longer bundles Homebrew mpv: libmpv is statically linked from pinned MPVKit 1.0.0 into a single `minos 13.0` `libmpv.2.dylib`, so Zoet runs on macOS 13, 14, 15 and 26 again (v0.6.0 crashed at launch below macOS 26).
- `scripts/bundle-macos.sh --max-minos 13.0` is now a hard gate: the build fails if any bundled binary targets a newer macOS or leaks a Homebrew path.
- `minimumSystemVersion` is now declared as 13.0 in the app bundle and in the update manifest.

### Player
- Screenshots and thumbnails fall back to ImageIO/CoreGraphics encoding on macOS, covering the MPVKit FFmpeg build which ships without image encoders.

## [0.6.0] - 2026-12-02

### Highlights
- **Cinematic Emby Detail Pages:** Emby titles now open into a full-bleed, dissolving Apple TV+ style hero with an inline overview, floating back pill, balanced lower-right credits and a dedicated secondary favorite row.
- **Native iOS Player:** Zoet runs on iPhone and iPad for the first time, with a dual-backend MPVKit video pipeline, direct-play of Emby streams, iOS upscale shaders, and a rebuilt mobile HUD.
- **Geist Typography:** The whole app ships with bundled Geist fonts, giving Emby, WebDAV, Podcasts and the desktop shell distinct, consistent typographic identities.

### Player
- Smooth upscale preset switching with no blank frames, and bypassed presets are now disabled instead of silently doing nothing.
- Redesigned upscale and transport icons, aligned popovers, and the seek shimmer is gone.
- Mobile HUD pills are unified and desktop OSC padding is balanced; the progress rail no longer shows on already-watched cards.
- Loading shimmer is consistent across the player.

### iOS
- Dual-backend MPVKit player with direct-play Emby streams and GPU upscale shaders.
- Status bar is hidden during playback; the HUD and transport controls were redesigned for touch.
- Safe areas now resync on rotation, with a compact landscape top layout that no longer overflows.
- Button widths adapt, inputs are polished, and plugin/shell layouts no longer overflow on small screens.
- Podcasts player polished, Emby card and sheet layout fixed, refresh spinner unified.

### Browse
- Recent items are split into **Continue Watching** and **Watched** sections.
- Desktop recent cards gained richer meta, and mobile tab bar scrim was tuned.

### Plugins
- Podcasts controls, WebDAV table columns and the desktop recent card meta are aligned again.
- Podcasts skip icons redesigned, with tighter form and action buttons on both desktop and iOS.
- Emby, WebDAV and Podcasts each get their own domain aesthetic rather than sharing one generic look.

### Shell & Fixes
- An explicit `color-scheme` is declared on the desktop shell and on WebDAV/Podcasts plugins, so dark mode no longer flashes a white iframe backdrop.
- Windows opaque shell polish.
- `install:ios` now installs over USB and keeps generated Xcode files clean; the build scripts fall back to Xcode's selected team when no profile exists.

## [0.5.5] - 2026-11-30

### Highlights
- **Unified 48px macOS Chrome:** Browse, Play and Settings now share one 48px header height, with the `ZoetTrafficLightKeeper` aligning the window controls to it and the Settings tabs optically centered.
- **macOS 26 Tahoe Corners & Fullscreen:** Compact Tahoe window corners are no longer clipped by the header, and the fullscreen spacer now collapses so the header content stays centered.

## [0.5.4] - 2026-11-30

### Highlights
- **Instant `⌘W` Hide:** The macOS main window now hides immediately on `⌘W` (playback is paused without blocking the main thread), so reopening from `Beck`, Spotlight or the Dock is instant instead of waiting for a full window teardown.
- **Cooperative Activation:** Prefers the macOS 14+ `[NSApp activate]` API and asks the frontmost app to yield activation, so the window reliably comes to the front on macOS 14 and macOS 26.

## [0.5.3] - 2026-11-30

### Highlights
- **iOS-Native Mobile Plugin Layouts:** Removed desktop sidebar drawers on mobile across `@zoet/plugin-sdk`, **Podcasts**, **Emby**, and **WebDAV**, replacing them with iOS HIG large-title navigation headers, full-width segmented controls, inset grouped bottom sheets, floating mini-player & interactive playback pickers (speed, sleep timer, chapters), and refined `MobileShell` safe-area & landscape spacing.
- **Smooth macOS Window Dragging & Resize:** Fixed macOS drag/resize stutter by avoiding redundant `setFrame` / shadow invalidation during `WindowEvent::Moved`, disabling duplicate full-window CSS `backdrop-filter` when native macOS glass is active, deduplicating HUD glass sync IPC calls, coalescing resize listeners, and guarding titlebar drag gestures.
- **Cleaner Desktop Header:** Removed the exposed language toggle from the desktop header bar while keeping language preferences available in Settings and the Command Palette.

## [0.5.2] - 2026-11-30

### Highlights
- **Desktop & iOS UI/UX Redesign:** Refined visual hierarchy, native segmented controls, centered macOS Settings toolbar, editorial Browse Home empty state, stacked equal-width iOS Settings controls, and optical alignment across all buttons, icons, and text.
- **Cohesive Surface & Theme System:** Added deterministic `[data-theme]` Light/Dark/System synchronization across macOS, Windows, Linux, iOS, and sandboxed plugin iframes, eliminating mismatched color blocks in Light Mode and iOS embedded plugin cards.
- **Full End-to-End EN/ZH i18n:** Completed bilingual localization across Desktop, iOS (`MobileShell`, `MobilePlayerHud`), quick language switching (`EN/中` toolbar button, Settings, Command Palette), and live `locale:update` synchronization into all official plugins (Emby, Podcasts, WebDAV).
- **iOS AppIcon Refresh:** Generated the full iOS AppIcon set from the Zoet machined-metal icon source.

## [0.5.0] - 2026-11-28

### Highlights
- **Official WebDAV / NAS Plugin (`media.webdav`):** Browse and direct-play videos from virtually any self-hosted NAS or cloud-drive aggregator supporting WebDAV — including **Alist / OpenList (`/dav`)**, **Synology DSM**, **fnOS (飞牛)**, **QNAP**, **UGREEN (绿联)**, **ZSpace (极空间)**, **Nextcloud**, **Caddy / Nginx**, and **`rclone serve webdav`**.
- **Effortless Setup & Security:** Multi-server profiles with one-click switching, anonymous or HTTP Basic authentication (passwords stored exclusively in Zoet's encrypted secret store), custom root paths, self-signed HTTPS certificate trust toggle, and pre-save connectivity checks.
- **Smart Browsing, Subtitles & Continuous Playback:** Resilient RFC 4918 XML parser handling all common namespace prefixes and CJK UTF-8 paths, folder-first natural sorting, live in-folder search (`/`), automatic same-folder sidecar subtitle discovery (`.srt/.ass/.ssa/.vtt`), previous/next episode playback within folders, Continue Watching resume, and iOS Mobile Hub previews.
- **Plugin SDK & Runtime WebDAV Support:** Extended `@zoet/plugin-sdk` and `zoet-plugin-runtime` HTTP proxy to support `PROPFIND` (with `Depth` and XML body preserved across same-origin redirects), `OPTIONS`, and `HEAD`.

## [0.4.0] - 2026-11-28

### Highlights
- **iOS Native MetalFX & Metal Shader Real-Time Super-Resolution:** Added a zero-overhead `AVPlayerItemVideoOutput` + `CVMetalTextureCache` + Apple **MetalFX (`MTLFXSpatialScaler`)** pipeline (with a 16-tap Catmull-Rom anti-ringing Metal fallback on iOS 15 / Simulator) for real-time mobile video upscaling.
- **Perceptually Tuned Mobile Presets & Live A/B Split:**
  - *Clear Lines*: Sobel-guided thin-line reconstruction + MetalFX + CAS finishing for crisp HD anime.
  - *Denoise & Restore*: Edge-preserving 3×3 bilateral denoise + 4-tap spatial debanding + MetalFX for classic/low-bitrate anime.
  - *Cinema Sharpness*: MetalFX spatial upscaling + FidelityFX-inspired Contrast-Adaptive Sharpening (CAS) for live-action content.
  - Live **A/B Split Compare** right on the mobile playback canvas (works even while paused via cached frame re-rendering).
- **Smart Battery & Hardware Protection:** Runs completely dormant (`AVPlayerLayer` zero-copy passthrough) when off, gates GPU work strictly to decoded video frame cadence, and automatically bypasses during Picture-in-Picture, AirPlay, native 4K streams, or thermal throttling (`ProcessInfo.thermalState >= .serious`).
- **Mobile HUD & Settings Integration:** Added the glowing optical-clarity super-resolution control and bottom sheet/drawer to the iOS player HUD plus a *Default Super-Resolution* preference in Mobile Settings.

## [0.3.0] - 2026-11-28

### Highlights
- **Command Palette (`⌘K`) & Open Stream URL (`⌘U`):** Search recent videos, switch tabs, jump to settings, toggle playback controls, or open direct HTTP(S)/HLS/RTSP streams straight from the keyboard.
- **4-Corner Magnetic Mini-Player & Smart Drops:** Drag the mini-player smoothly to any corner of the Browse canvas; drop subtitle files directly onto the player to attach them live without interrupting playback.
- **Default Media Player & Extensible i18n (EN / 中文):** Register Zoet as your system default video player right from Settings, and switch cleanly between English and natural Chinese with an extensible locale architecture.
- **Native macOS 120Hz ProMotion & Zero-Flash Feel:** Unlocked 120Hz ProMotion rendering and disabled rubber-band overscroll across macOS WKWebViews, eliminated cold-start flash and fixed Raycast/Spotlight foreground focus, and pre-warmed the Settings window with a 145ms native macOS glass glide transition.
- **iOS Native Playback Foundation:** Added a native `AVPlayer` engine, iOS Tauri compositor, plugin-first Mobile Hub shell, and adapted Emby & Podcasts plugins for mobile browsing.

### Improvements & Fixes
- **Playback HUD & OSD Polish:** Added an OSD volume meter bar, real audio/subtitle track-name announcements, keyboard navigation for the Play Mode context menu, tactile button feedback, and tabbed General / Shortcuts Settings.
- **File Association Launch Handling:** Opening video files from Finder or launching Zoet while already running activates the main window cleanly and starts playback immediately.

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
