# Emby Reference Plugin (`media.emby`)

Official reference plugin validating Zoet's sandboxed plugin architecture (`docs/DESIGN.md` chapter 5):

- **Protocol & Sandbox**: Served over `plugin://media.emby/` inside `<iframe sandbox="allow-scripts allow-forms">` with zero access to host DOM or Tauri internals.
- **CORS Proxy & Self-Signed Opt-In**: Uses `host.http.fetch` and `host.http.setTrustedOrigin` for LAN/NAS servers.
- **Isolated Persistence**: Stores server metadata in `host.storage` and access tokens in `host.secrets`.
- **Full Playback Loop**: Poster wall, series/episode view, resume from `PlaybackPositionTicks`, intro markers (`Skip Intro`), `playback:started` / `playback:progress` / `playback:stopped` / `playback:next` / `playback:prev` lifecycle sync, and HLS transcode fallback on `playback:error`.
