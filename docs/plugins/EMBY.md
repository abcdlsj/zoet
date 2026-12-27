# Emby Plugin (`media.emby`) — Architecture & UX Design

This document specifies the design, information architecture, visual system, API contract, session management, and code structure for Zoet's official general-purpose Emby client plugin (`plugins/official/emby`).

The plugin operates strictly within Zoet's sandboxed plugin architecture (`docs/DESIGN.md` Chapter 5): Zoet's host core remains 100% source-agnostic, and all Emby-specific networking, metadata, browsing, and playback lifecycle logic lives inside `plugins/official/emby`.

---

## 1. Goals & Feature Scope

### Core Goals
- Work cleanly against **any standard Emby server** (LAN IP, reverse proxy with sub-path such as `/emby`, HTTP or HTTPS with optional self-signed certificate trust) and remain compatible with **Jellyfin** wherever the MediaBrowser/Emby REST API overlaps.
- Feel **native to Zoet**: inherit Zoet's monochrome minimalist aesthetic (`docs/DESIGN.md` Chapter 6), follow Light/Dark appearance switches pushed via `theme:update`, and sit naturally on macOS 26 Liquid Glass / vibrancy translucent surfaces.
- Keep the runtime footprint tiny, responsive, and resilient under Zoet's strict `<iframe sandbox="allow-scripts allow-forms">` CSP.

### MVP Feature Scope

| Area | Included in MVP |
| :--- | :--- |
| **Server & Auth** | Add server (URL + username/password via `AuthenticateByName`), auto-detect server name via `/System/Info/Public`, optional self-signed HTTPS opt-in via `host.http.setTrustedOrigin`, persist server profiles in `host.storage` and access tokens in `host.secrets`, switch between multiple saved servers, sign out / remove server, automatic migration from v0.1 single-server storage keys. |
| **Home** | Horizontally scrolling rows with subtle chevron navigation buttons: **Continue Watching** (16:9 backdrop/thumb cards with progress bar & one-click resume), **Next Up** (16:9 episode cards with series + `SxxEyy` label), and **Latest** rows per video library (Movies, TV Shows, etc., 2:3 poster cards with "View All" jump into the library). |
| **Library Browsing** | Browse Movies, TV Shows, Collections (`BoxSet`), and general video libraries in a responsive poster grid; sort by Title, Date Added, Release Date, Rating, or Recently Played (ascending/descending); filter by All / Unplayed / Played / Favorites and Genre; incremental "Load More" pagination; lazy image loading with Emby `maxWidth`/`quality` sizing and BlurHash or shimmer placeholders. |
| **Item Detail** | Cinematic rounded backdrop hero card with optional ClearLogo (falling back to crisp display title), metadata strip (year, runtime, official rating, community rating, genres, technical stream badges), expandable overview, primary **Resume / Play** + **Play from Start** buttons, **Played** and **Favorite** toggles, Media Source/Version picker when multiple versions exist, **Cast & Crew** horizontal strip, **Season selector + Episode list** for Series (episode still, code, runtime, progress bar, played indicator, intro-skip badge, quick play), and **Collection Items** grid for BoxSets. |
| **Search** | Instant cross-library search accessible from the top bar (`/` shortcut) with type filter chips (All, Movies, Series, Episodes, Collections) and clear empty/zero-result states. |
| **Playback & Sync** | Launch via `host.player.play`: direct stream URL selection (via `PlaybackInfo` with fallback to item `MediaSources`), resume position (`PlaybackPositionTicks`), intro/outro markers (Emby 4.8+ chapter `MarkerType`, chapter name heuristics, and `IntroSegments`), external subtitles (both `MediaStreams` with `IsExternal` and `ExternalSubtitles`), automatic HLS transcode fallback on `playback:error`, session lifecycle reporting (`Playing`, `Progress`, `Stopped`), next/previous episode controls, optional auto-play next on natural EOF, and silent UI refresh on stop. |

### Intentional Non-Goals (MVP)
- Live TV / DVR / EPG guides.
- Music, audiobook, photo, or ebook libraries (Zoet is a video player; non-video libraries are filtered out of Home rows by default while still avoiding crashes).
- Server administration, user management, or manual transcode bitrate/codec pickers (desktop `libmpv` handles nearly all codecs via Direct Play, with automatic HLS fallback on error).
- Offline media downloads.

---

## 2. Information Architecture & Screens

The plugin uses a **sidebar + main column** layout (like Apple Music or Infuse on macOS). The sidebar and its CSS are shared with the Podcasts plugin through `@zoet/plugin-sdk/sidebar` and `@zoet/plugin-sdk/sidebar.css`. It sits next to Zoet's own 56 px app rail (`BrowseView`).

### Sidebar
- **Server switcher** (top): server initial, server name, signed-in user (or "Offline"). Clicking opens the popover with saved servers (click a row to switch or its pencil to edit), **Add Server**, **Refresh Library**, playback preferences, and **Sign Out**.
- **Search** field (focus with `/`; typing opens Search, `Esc` clears).
- **Home** (Continue Watching, Next Up, Latest) and **Favorites** (items marked as favorite across all libraries, via `Filters=IsFavorite`).
- **Libraries** section: one entry per video library with an icon for its collection type (movies, TV shows, collections, home videos, music videos, other).
- Sidebar entries are top-level: selecting one replaces the navigation history. Detail pages keep their parent entry highlighted and show a **Back** button (labelled with the previous page) at the top of the main column (`Esc` / `Alt+Left` also go back).
- `Up` / `Down` / `Home` / `End` move focus between entries. The toggle button or `Cmd+\` / `Ctrl+\` collapses the sidebar to an icon rail (persisted in plugin storage). Below 720 px it collapses automatically and the toggle opens it as an overlay.

### Screen Map

```
[ Sign-In / Add Server ]  <--- (no active server, or "Add Server" / 401 re-auth)
          │
          ▼
     [ Home ]  ─── (click sidebar library / "View All") ───► [ Library Grid ]
       │  │                                                     │
       │  └─── (quick resume / play on card) ──► [ Zoet Play Mode ]
       │                                                        │
       └────────── (click Movie / Series / Collection) ─────────┘
                                 │
                                 ▼
                       [ Item Detail ]
                       ├── Movie: hero, actions, metadata, version picker, cast
                       ├── Series: hero, actions, metadata, cast, season tabs + episodes
                       └── Collection (BoxSet): hero, actions, metadata, contained items grid

     [ Search ]  ◄─── (type in top bar search input from any screen)
```

### Navigation & State Preservation
- Navigation uses an explicit in-memory history stack (`Route[]`) with per-route scroll offset restoration.
- Because Zoet keeps the plugin `<iframe>` mounted (hidden via CSS) when entering Play Mode (`docs/DESIGN.md` §6.3), returning from playback lands back on the exact screen and scroll position. When `playback:stopped` arrives, the plugin quietly updates the played item's progress/watched state in place without tearing down the view.

---

## 3. Visual Design & Native Zoet Integration

The plugin strictly follows `docs/DESIGN.md` Chapter 6 so it looks like a first-party Zoet surface rather than an embedded web app.

### Design Principles
1. **Neutral Monochrome Chrome**: No bright brand green, neon gradients, or heavy drop shadows. Controls, chips, borders, and typography stay neutral monochrome so movie posters and backdrops provide all color.
2. **Host Theme Inheritance (`theme:update`)**:
   - Consumes all semantic CSS custom properties pushed by `PluginHostBridge`:
     `--zoet-bg`, `--zoet-surface`, `--zoet-surface-hover`, `--zoet-border`, `--zoet-text`, `--zoet-text-secondary`, `--zoet-accent`, `--zoet-accent-fg`, `--zoet-font-sans`, `--zoet-radius-card`, `--zoet-radius-btn`.
   - Listens to `host.onThemeChange` and derives two internal attributes on `<html>`:
     - `data-theme="light" | "dark"` (computed from `--zoet-text` luminance, falling back to `@media (prefers-color-scheme: light)`).
     - `data-glass="true" | "false"` (true when `--zoet-bg` resolves to `transparent`, as on macOS 26 Liquid Glass / vibrancy).
   - Uses these attributes strictly to tune translucent elevation fills, hairline borders, popover backdrops, scrollbars, and subtle overlays so both **Light Mode** and **Dark Mode** maintain WCAG AA contrast on both Liquid Glass and solid CSS backgrounds.
3. **Typography & Tabular Numerals**:
   - Inherits `--zoet-font-sans` (`Avenir Next`, `SF Pro Text`, `Segoe UI Variable`, `PingFang SC`, `Noto Sans CJK SC`).
   - All durations (`1h 54m`, `24:00`), years (`2023`), community ratings (`8.9`), episode codes (`S01E01`), and item counts enforce `font-variant-numeric: tabular-nums`.
4. **Spacing, Radii & Motion**:
   - Strict `4 / 8 / 16 / 24 px` spacing scale (`--space-1` through `--space-6`).
   - Cards use `var(--zoet-radius-card)` (`12px`), hero frame uses `16px`, buttons and inputs use `var(--zoet-radius-btn)` (`8px`), pills use `999px`.
   - Crisp `1.5px–1.75px` stroke monochrome inline SVG icons matching Zoet's `Icons.tsx`.
   - Fast, understated transitions (`120ms–180ms ease-out`); zero bouncing animations.
5. **Hero Contrast Across Light & Dark Modes**:
   - On the Item Detail screen, the full-width backdrop sits inside a rounded cinematic hero frame with a dark bottom-left scrim gradient (`rgba(14, 14, 18, 0.88)` fading into `rgba(14, 14, 18, 0.18)`). Title/ClearLogo, metadata chips, and primary actions over the hero frame use fixed high-contrast light ink (`#F5F5F7`) so the hero reads effortlessly over bright or dark artwork in both Light and Dark themes, while the body below (overview, cast, season picker, episode rows) uses adaptive `--zoet-text` and translucent `--zoet-surface`.

### Card Proportions & Artwork Treatment
- **Continue Watching / Next Up**: `16:9` landscape cards (`260px` wide in horizontal rows) using `Thumb` → `Backdrop` → `ParentBackdrop` → `Primary` fallback, bottom `3px` progress rail (`#FFFFFF` on `rgba(255,255,255,0.24)`), and a subtle centered glass play indicator on hover.
- **Library Posters (Movies, Series, Collections)**: `2:3` vertical poster cards (`152px` wide in Home rows, responsive `minmax(148px, 1fr)` grid in Library/Search) with subtle `1px` hairline border, unplayed count badge (for Series) or played checkmark pill in the top-right corner, and concise two-line title + year/type caption below.
- **Episode Rows**: Horizontal translucent rows (`16:9` `168px` episode thumbnail with progress rail on the left; `SxxEyy · Title`, duration, intro-skip badge, and 2-line overview in the middle; played toggle & Resume/Play button on the right).
- **BlurHash & Shimmer Placeholders**: If Emby returns `ImageBlurHashes` for an image tag, a zero-dependency TypeScript BlurHash decoder renders a lightweight `24×16` / `16×24` canvas data URL underneath the lazy-loaded `<img>`, cross-fading smoothly when decoded. When no BlurHash is present, a subtle neutral shimmer (`zoet-shimmer`) fills the frame until load.

---

## 4. Emby API Endpoints & Jellyfin Compatibility

All API requests flow through `host.http.fetch` (Rust `reqwest` CORS-free proxy). Paths are appended directly to the normalized `serverUrl` (trailing slashes stripped), so both root deployments (`http://nas:8096`) and sub-path reverse proxies (`https://media.example.com/emby`) work without special casing.

### Request Headers
Every authenticated API call sends:
- `X-Emby-Token: <accessToken>`
- `X-Emby-Authorization: MediaBrowser Client="Zoet", Device="Desktop", DeviceId="<stable-device-id>", Version="0.2.0", Token="<accessToken>"`
- `Authorization: MediaBrowser Client="Zoet", Device="Desktop", DeviceId="<stable-device-id>", Version="0.2.0", Token="<accessToken>"` (ensures compatibility with Jellyfin 10.9+ alongside Emby).

During pre-login requests (`/Users/AuthenticateByName`, `/System/Info/Public`), the `Token` attribute and `X-Emby-Token` header are omitted.

Editing a server keeps its profile ID. A display name change works offline. When the server URL, username or password changes, Zoet signs in again before saving. A failed edit leaves the previous connection available. Editing another profile does not switch servers.

Long summaries expand in place on Home, item details and episode rows. The cast strip and featured credits link to movies and shows available to the current account.

### Endpoint Matrix

| Feature | Method & Path | Notes / Compatibility |
| :--- | :--- | :--- |
| Server Discovery / Ping | `GET /System/Info/Public` | Returns `ServerName`, `Id`, `Version`, `ProductName`. Best-effort during setup. |
| Sign In | `POST /Users/AuthenticateByName` | Body `{ Username, Pw }`. Returns `AccessToken`, `User.{Id, Name}`, `ServerId`. |
| Verify Session | `GET /Users/{userId}` | Confirms stored token is still valid (`401` triggers re-auth prompt). |
| Logout | `POST /Sessions/Logout` | Best-effort token revocation on sign-out. |
| User Libraries | `GET /Users/{userId}/Views` | Returns top-level libraries with `CollectionType` (`movies`, `tvshows`, `boxsets`, `homevideos`, etc.). |
| Cast and crew | `GET /Users/{userId}/Items` | Query all video libraries by `PersonIds`, or `Person` when the server only supplied a name. Sort by release date and retain filters on return. |
| Continue Watching | `GET /Users/{userId}/Items/Resume` | Params: `Limit`, `Recursive=true`, `MediaTypes=Video`, `Fields`, `EnableImageTypes`. |
| Next Up | `GET /Shows/NextUp` | Params: `UserId`, `Limit`, `Fields`, `EnableImageTypes`. |
| Latest per Library | `GET /Users/{userId}/Items/Latest` | Params: `ParentId`, `Limit`, `Fields`, `EnableImageTypes`. **Quirk**: returns a raw JSON array `MediaItem[]` (handled alongside `{ Items }` defensively). |
| Library / Collection Items | `GET /Users/{userId}/Items` | Params: `ParentId`, `Recursive`, `IncludeItemTypes`, `SortBy`, `SortOrder`, `Filters`, `Genres`, `StartIndex`, `Limit`, `Fields`, `EnableImageTypes`. |
| Genres | `GET /Genres` | Params: `UserId`, `ParentId`. Optional; gracefully omitted if unavailable. |
| Item Detail | `GET /Users/{userId}/Items/{itemId}` | Full fields: `Overview,Genres,People,Studios,Taglines,CommunityRating,OfficialRating,ProductionYear,PremiereDate,RunTimeTicks,MediaSources,Chapters,UserData,ImageBlurHashes`. |
| Seasons | `GET /Shows/{seriesId}/Seasons` | Params: `UserId`, `Fields=Overview,UserData,ImageBlurHashes`. |
| Episodes | `GET /Shows/{seriesId}/Episodes` | Params: `UserId`, `SeasonId` (optional), `Fields=Overview,UserData,MediaSources,Chapters,ImageBlurHashes,ProductionYear,PremiereDate,CommunityRating`. |
| Search | `GET /Users/{userId}/Items` | Params: `SearchTerm`, `Recursive=true`, `IncludeItemTypes`, `Limit`, `Fields`, `EnableImageTypes`. |
| Playback Info | `POST /Items/{itemId}/PlaybackInfo` | Params: `UserId`. Returns authoritative `MediaSources` and `PlaySessionId`. Gracefully falls back to item `MediaSources` when unavailable. |
| Direct Stream | `GET /Videos/{itemId}/stream[.{container}]` | Params: `Static=true&MediaSourceId={sourceId}` (or `MediaSource.DirectStreamUrl`). Passed to `host.player.play` with `X-Emby-Token` + `Authorization` headers. |
| HLS Fallback | `GET /Videos/{itemId}/master.m3u8` | Params: `MediaSourceId={sourceId}&PlaySessionId={playSessionId}` (or `MediaSource.TranscodingUrl`). Triggered automatically once on `playback:error`. |
| External Subtitles | `GET /Videos/{itemId}/{sourceId}/Subtitles/{index}/Stream.{ext}` | Extracted from `MediaSource.MediaStreams` (`Type === "Subtitle" && IsExternal`) via `DeliveryUrl` or constructed path, plus legacy `ExternalSubtitles`. Includes `api_key` query param so `libmpv` subtitle loading works cleanly. |
| Playback Reporting | `POST /Sessions/Playing`, `/Sessions/Playing/Progress`, `/Sessions/Playing/Stopped` | Sends `ItemId`, `MediaSourceId`, `PlaySessionId`, `PositionTicks`, `IsPaused`, `CanSeek`, `PlayMethod`, `VolumeLevel`, `AudioStreamIndex`, `SubtitleStreamIndex`. |
| Played Toggle | `POST` / `DELETE /Users/{userId}/PlayedItems/{itemId}` | Legacy Emby fallback: `POST /Users/{userId}/PlayedItems/{itemId}/Delete` on HTTP 404/405. |
| Favorite Toggle | `POST` / `DELETE /Users/{userId}/FavoriteItems/{itemId}` | Legacy Emby fallback: `POST /Users/{userId}/FavoriteItems/{itemId}/Delete` on HTTP 404/405. |
| Artwork | `GET /Items/{imageItemId}/Images/{imageType}` | Params: `maxWidth`, `quality=85`, `tag`, `api_key` (when authenticated). `imageType` in `Primary`, `Backdrop`, `Thumb`, `Logo`. |

### Intro / Outro Marker Extraction
Markers are resolved in priority order for every playable item:
1. Explicit `IntroSegments` (when provided by server plugins or test fixtures).
2. Emby 4.8+ `Chapters` carrying `MarkerType` (`IntroStart` / `IntroEnd`, `CreditsStart`).
3. Chapter title heuristics (`intro`, `op`, `opening` for `intro`; `outro`, `ed`, `ending`, `credits` for `outro`), ending at the next chapter's `StartPositionTicks` (or clamped fallback duration).

### Artwork Loading & Self-Signed HTTPS Support
- For standard `http://` and CA-trusted `https://` servers, images render directly via `<img loading="lazy" decoding="async">` so the WebView handles HTTP caching and decoding with zero IPC overhead.
- When a server profile has `trustSelfSigned: true` on an `https://` origin, the WebView's native `<img>` loader cannot bypass TLS verification (only Rust `reqwest` and `libmpv` honor `plugin_trusted_origins`). To handle this cleanly without weakening WebView security, we extend `@zoet/plugin-sdk` (`HostHttpRequest`) and `crates/plugin-runtime` (`PluginHttpProxy`) with a generic, optional `responseType?: "text" | "base64"` parameter (recorded in `docs/DECISIONS.md` as ADR-013). For trusted self-signed HTTPS servers, the plugin's `ArtworkImage` component fetches images through `host.http.fetch({ url, responseType: "base64" })`, converts them to cached `Blob` object URLs (bounded LRU cache with `URL.revokeObjectURL` cleanup), and displays them seamlessly.

---

## 5. Authentication, Multi-Server & Session Handling

### Storage Schema
All persistence uses Zoet's isolated plugin storage (`host.storage` for non-secret metadata, `host.secrets` for bearer tokens):

- `host.storage["emby.deviceId.v1"]`: `string` — stable random UUID generated once per installation so Emby's active-device list stays tidy across restarts.
- `host.storage["emby.servers.v2"]`: `ServerProfile[]`:
  ```ts
  interface ServerProfile {
    id: string;              // stable local ID (or ServerId + userId)
    name: string;            // ServerName from /System/Info/Public or hostname fallback
    serverUrl: string;       // normalized URL without trailing slash
    userId: string;
    username: string;
    trustSelfSigned: boolean;
    serverVersion?: string;
    lastUsedAt: number;
  }
  ```
- `host.storage["emby.activeServerId.v2"]`: `string | null` — ID of the currently active profile.
- `host.storage["emby.preferences.v1"]`: `{ autoPlayNext: boolean }`.
- `host.secrets["emby.token.<serverId>"]`: `string` — Emby `AccessToken` for that server profile.

### Migration from v0.1
On startup, if `emby.servers.v2` is absent but legacy `emby.serverConfig` + `emby.accessToken` exist, the session store migrates them into `emby.servers.v2` + `emby.token.<id>` automatically so existing users stay signed in.

### Multi-Server Flows
- **Add Server**: Validates URL, registers trusted origin if `trustSelfSigned` is checked on `https://`, probes `/System/Info/Public` (best-effort) for a friendly name, calls `/Users/AuthenticateByName`, saves profile + secret token, switches active server, and navigates to Home.
- **Switch Server**: Re-applies `setTrustedOrigin` if needed, loads the target server's secret token, clears in-memory view/image caches, resets navigation to Home, and fetches the new server's views & rows. If the token has expired (`401`), redirects to Sign-In prefilled with that server's URL and username.
- **Sign Out**: Calls `POST /Sessions/Logout` (best-effort), deletes `emby.token.<serverId>`, removes the profile from `emby.servers.v2` (or keeps other profiles intact and switches to the most recently used remaining server, or shows Sign-In if none remain).

---

## 6. Code Structure & Packaging

### Tech Stack
- **TypeScript 5.8** (strict mode) + **SolidJS 1.9** (~7 KB gzipped, already used by `apps/desktop`, fine-grained DOM reactivity so toggling Favorite/Watched or receiving background playback progress updates never flickers or resets scroll position) + **Vite 6** (already in workspace).
- **Zero extra runtime dependencies** beyond `solid-js` and `@zoet/plugin-sdk`.
- **Icons & BlurHash**: Inline lightweight monochrome SVG icons and a self-contained ~110-line TypeScript BlurHash decoder (no icon packs or third-party image libraries).

### Directory Layout

```
plugins/official/emby/
├── manifest.json             # entry: "index.html", sidebar icon: "icon.svg"
├── icon.svg                  # monochrome sidebar icon for Zoet's left rail
├── index.html                # Static plugin entry loading ./dist/app.css and ./dist/app.js
├── package.json              # @zoet/plugin-emby (build, typecheck, test scripts)
├── tsconfig.json
├── vite.config.ts            # deterministic bundle -> dist/app.js, dist/app.css
├── dist/                     # Compiled plugin bundle (committed — see rationale below)
│   ├── app.js
│   └── app.css
└── src/
    ├── main.tsx              # Mounts SolidJS app and binds @zoet/plugin-sdk HostBridge
    ├── api/
    │   ├── types.ts          # Normalized domain models & raw Emby DTO types
    │   ├── client.ts         # EmbyApiClient (all REST endpoints, URL builders, markers, subtitles)
    │   └── client.test.ts    # Unit tests for API client, normalization, markers, subtitles, URLs
    ├── state/
    │   ├── sessionStore.ts   # Multi-server persistence, v1 migration, switching, logout
    │   ├── playbackController.ts # Play payload assembly, lifecycle reporting, next/prev, HLS fallback
    │   ├── router.ts         # History stack & scroll position preservation
    │   └── state.test.ts     # Unit tests for session store, playback controller, router
    ├── lib/
    │   ├── blurhash.ts       # Zero-dependency BlurHash decoder + data-URL cache
    │   ├── blurhash.test.ts  # Unit tests for BlurHash decoder
    │   ├── imageLoader.ts    # Direct lazy URL vs self-signed proxy Blob URL LRU cache
    │   ├── format.ts         # Timecodes, runtime, episode codes, media stream badges
    │   └── theme.ts          # Host theme:update -> data-theme / data-glass derivation
    ├── components/
    │   ├── Icons.tsx         # Monochrome 1.65px-stroke SVG icons
    │   ├── ArtworkImage.tsx  # Lazy image with BlurHash / shimmer placeholder + proxy fallback
    │   ├── MediaCard.tsx     # 16:9 landscape card & 2:3 poster card variants
    │   ├── MediaRow.tsx      # Horizontal scrollable row with smooth chevron buttons
    │   ├── Sidebar.tsx       # Sidebar: server switcher popover, search, Home / Favorites / libraries
    │   └── EpisodeRow.tsx    # Episode item row with thumbnail, progress, played toggle, actions
    ├── views/
    │   ├── LoginView.tsx     # Server setup & sign-in form (+ saved servers list when adding)
    │   ├── HomeView.tsx      # Continue Watching, Next Up, Latest per library
    │   ├── LibraryView.tsx   # Sort/filter toolbar, poster grid, pagination
    │   ├── DetailView.tsx    # Movie / Series / Collection detail hero, cast, seasons/episodes
    │   └── SearchView.tsx    # Cross-library search results & type filter chips
    ├── styles/
    │   └── emby.css          # Theme-aware Liquid Glass-friendly styles aligned with DESIGN.md §6
    └── App.tsx               # Top-level shell wiring HostBridge, router, session & views
```

### Build Output & Git Policy
`crates/plugin-runtime`'s `PluginCatalog::load_from_dirs` loads official plugins directly from `plugins/official/` on app startup (`apps/desktop/src-tauri/src/lib.rs`) and serves `manifest.entry` over `plugin://media.emby/` without invoking a JS bundler at runtime. Therefore:
- `plugins/official/emby/dist/` (`app.js`, `app.css`) is **explicitly committed** (via `!plugins/official/*/dist/` in `.gitignore`) so `cargo tauri dev`, `cargo test`, and fresh clones always have a ready-to-load `media.emby` plugin.
- `vite.config.ts` emits deterministic, hash-free filenames (`app.js`, `app.css`) so updates remain easy to review and never accumulate stale hashed files.
- `plugins/official/*` is listed in `pnpm-workspace.yaml` so root `pnpm typecheck` and `pnpm test` automatically typecheck and test `@zoet/plugin-emby`.

---

## 7. Verification Strategy

1. **Unit Tests (`plugins/emby/src/**/*.test.ts`)**:
   - `EmbyApiClient`: URL normalization (including sub-path `/emby`), auth headers, `/Items/Latest` array handling, marker extraction (Emby `MarkerType`, chapter names, `IntroSegments`), external subtitle extraction (`MediaStreams` + `ExternalSubtitles`), `Played` / `Favorite` legacy `/Delete` fallback, image URL generation with `maxWidth`/`quality`/`tag`.
   - `SessionStore`: multi-server add/switch/logout, v1 migration, self-signed origin registration.
   - `PlaybackController`: `PlaySessionPayload` assembly, resume ticks, `Playing`/`Progress`/`Stopped` reporting, `next`/`prev`, EOF auto-play, HLS transcode fallback on `playback:error`.
   - `BlurHash`: valid hash decoding and graceful rejection of malformed hashes.
2. **End-to-End Mock Server Tests (`tests/mock-emby/`)**:
   - Expand `tests/mock-emby/server.mjs` with realistic multi-library data (Movies, TV Shows with multiple seasons & episodes, Collections, Cast, Genres, `ImageBlurHashes`, `NextUp`, `Resume`, `Latest`, `Search`, `PlaybackInfo`, `PlayedItems`, `FavoriteItems`, `/System/Info/Public`, rich SVG poster/backdrop/logo art) and cover all flows in `tests/mock-emby/emby-e2e.test.mjs`.
3. **Host & SDK Tests**:
   - Rust unit tests for `HttpProxyRequest::response_type = Base64` in `crates/plugin-runtime` and SDK RPC tests in `packages/plugin-sdk`.
4. **Visual Verification**:
   - Run Zoet desktop (`pnpm tauri dev`) against the expanded mock Emby server, exercise Login, Home, Library (with sort/filter), Series Detail (seasons & episodes), Movie Detail, Search, and Server Switcher in both **Light** and **Dark** modes, and capture screenshots of each main screen.
