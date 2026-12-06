import type {
  HostBridge,
  HostHttpRequest,
  HostHttpResponse,
  PlaybackEventMap,
  PlaySessionPayload,
} from "@zoet/plugin-sdk";
import { describe, expect, it } from "vitest";
import { EmbyApiClient } from "../api/client.ts";
import type { MediaItem } from "../api/types.ts";
import { EmbyPlaybackController } from "./playbackController.ts";
import { NavigationStack } from "./router.ts";
import { EmbySessionStore, tokenSecretKey } from "./sessionStore.ts";

function createTestHost(
  httpHandler: (req: HostHttpRequest) => HostHttpResponse | Promise<HostHttpResponse>,
) {
  const storage = new Map<string, unknown>();
  const secrets = new Map<string, string>();
  const trustedOrigins = new Set<string>();
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const playCalls: PlaySessionPayload[] = [];
  const httpRequests: HostHttpRequest[] = [];

  const host: HostBridge = {
    player: {
      play: async (payload) => {
        playCalls.push(payload);
      },
      setPaused: async () => {},
      togglePause: async () => {},
      seek: async () => {},
      seekRelative: async () => {},
      setSpeed: async () => {},
      stop: async () => {},
      on: (event, handler) => {
        let set = listeners.get(event);
        if (!set) {
          set = new Set();
          listeners.set(event, set);
        }
        set.add(handler as (payload: unknown) => void);
        return () => set?.delete(handler as (payload: unknown) => void);
      },
    },
    http: {
      fetch: async (req) => {
        httpRequests.push(req);
        return httpHandler(req);
      },
      setTrustedOrigin: async (origin, trusted) => {
        if (trusted) trustedOrigins.add(origin);
        else trustedOrigins.delete(origin);
      },
      listTrustedOrigins: async () => [...trustedOrigins],
    },
    storage: {
      get: async <T,>(key: string) => (storage.has(key) ? (storage.get(key) as T) : null),
      set: async (key, value) => {
        storage.set(key, value);
      },
      delete: async (key) => {
        storage.delete(key);
      },
    },
    secrets: {
      get: async (key) => secrets.get(key) ?? null,
      set: async (key, value) => {
        secrets.set(key, value);
      },
      delete: async (key) => {
        secrets.delete(key);
      },
    },
    onThemeChange: () => () => {},
    onLocaleChange: () => () => {},
    hub: {
      publishSummary: async () => {},
      onOpen: () => () => {},
      onSearch: () => () => {},
    },
    dispose: () => {},
  };

  async function emit<K extends keyof PlaybackEventMap>(event: K, payload: PlaybackEventMap[K]) {
    const set = listeners.get(event);
    if (!set) return;
    await Promise.all([...set].map((fn) => fn(payload)));
  }

  return { host, storage, secrets, trustedOrigins, playCalls, httpRequests, emit };
}

describe("EmbySessionStore", () => {
  it("supports multi-server sign-in, self-signed TLS opt-in, switching, and logout", async () => {
    const env = createTestHost((req) => {
      const url = new URL(req.url);
      if (url.pathname === "/System/Info/Public") {
        const name = url.hostname === "nas1.local" ? "Living Room NAS" : "Remote Jellyfin";
        return { status: 200, headers: {}, body: JSON.stringify({ ServerName: name, Version: "4.8.10" }) };
      }
      if (url.pathname === "/Users/AuthenticateByName") {
        const body = JSON.parse(req.body ?? "{}") as { Username: string };
        return {
          status: 200,
          headers: {},
          body: JSON.stringify({
            AccessToken: `tok-${url.hostname}`,
            User: { Id: `uid-${body.Username}`, Name: body.Username },
          }),
        };
      }
      if (url.pathname === "/Sessions/Logout") {
        return { status: 204, headers: {}, body: "" };
      }
      return { status: 404, headers: {}, body: "" };
    });

    const store = new EmbySessionStore(env.host);
    await store.restore();

    const s1 = await store.signIn({
      serverUrl: "https://nas1.local:8920",
      username: "alice",
      password: "pw",
      trustSelfSigned: true,
    });
    expect(s1.profile.name).toBe("Living Room NAS");
    expect(env.trustedOrigins.has("https://nas1.local:8920")).toBe(true);
    expect(env.secrets.get(tokenSecretKey(s1.profile.id))).toBe("tok-nas1.local");

    const s2 = await store.signIn({
      serverUrl: "http://nas2.local:8096",
      username: "bob",
      password: "pw",
    });
    expect(s2.profile.name).toBe("Remote Jellyfin");
    expect(store.getServers()).toHaveLength(2);
    expect(store.getActiveSession()?.profile.id).toBe(s2.profile.id);

    // Switch back to server 1
    const switched = await store.switchServer(s1.profile.id);
    expect(switched?.profile.name).toBe("Living Room NAS");
    expect(switched?.token).toBe("tok-nas1.local");

    // Sign out of server 1 -> automatically falls back to server 2
    const afterLogout = await store.signOut(s1.profile.id);
    expect(afterLogout?.profile.id).toBe(s2.profile.id);
    expect(env.secrets.has(tokenSecretKey(s1.profile.id))).toBe(false);
    expect(store.getServers()).toHaveLength(1);
  });

  it("migrates legacy v0.1 single-server storage keys seamlessly", async () => {
    const env = createTestHost(() => ({ status: 200, headers: {}, body: "{}" }));
    env.storage.set("emby.serverConfig", {
      serverUrl: "http://127.0.0.1:8096",
      userId: "u-legacy",
      username: "legacy-user",
      trustSelfSigned: false,
    });
    env.secrets.set("emby.accessToken", "legacy-token");

    const store = new EmbySessionStore(env.host);
    const restored = await store.restore();
    expect(restored).not.toBeNull();
    expect(restored?.profile.username).toBe("legacy-user");
    expect(restored?.token).toBe("legacy-token");
    expect(store.getServers()).toHaveLength(1);
  });
});

describe("EmbyPlaybackController", () => {
  const sampleEpisodes: MediaItem[] = [
    {
      id: "ep-1",
      type: "Episode",
      name: "Pilot",
      seriesId: "s-1",
      seriesName: "Frieren",
      seasonNumber: 1,
      episodeNumber: 1,
      overview: "",
      genres: [],
      studios: [],
      people: [],
      durationSeconds: 1440,
      resumeSeconds: 120,
      played: false,
      playedPercentage: 8,
      isFavorite: false,
      mediaSources: [{ id: "ms-1", name: "1080p", container: "mkv", mediaStreams: [] }],
      externalSubtitles: [],
      markers: [{ kind: "intro", label: "Intro", startSeconds: 10, endSeconds: 95 }],
    },
    {
      id: "ep-2",
      type: "Episode",
      name: "Second Step",
      seriesId: "s-1",
      seriesName: "Frieren",
      seasonNumber: 1,
      episodeNumber: 2,
      overview: "",
      genres: [],
      studios: [],
      people: [],
      durationSeconds: 1440,
      resumeSeconds: 0,
      played: false,
      playedPercentage: 0,
      isFavorite: false,
      mediaSources: [{ id: "ms-2", name: "1080p", container: "mkv", mediaStreams: [] }],
      externalSubtitles: [],
      markers: [],
    },
  ];

  it("reports lifecycle events, falls back to HLS on playback:error, and auto-plays next on EOF", async () => {
    const reported: Array<{ path: string; body: Record<string, unknown> }> = [];
    const env = createTestHost((req) => {
      const url = new URL(req.url);
      if (url.pathname.includes("/PlaybackInfo")) {
        return {
          status: 200,
          headers: {},
          body: JSON.stringify({
            PlaySessionId: `ps-${url.pathname.split("/")[2]}`,
            MediaSources: [{ Id: "ms-auth", Container: "mp4", MediaStreams: [] }],
          }),
        };
      }
      if (url.pathname.startsWith("/Sessions/Playing")) {
        reported.push({ path: url.pathname, body: JSON.parse(req.body ?? "{}") });
        return { status: 204, headers: {}, body: "" };
      }
      return { status: 404, headers: {}, body: "" };
    });

    const api = new EmbyApiClient(env.host, {
      serverUrl: "http://127.0.0.1:8096",
      userId: "u-1",
      token: "tok",
      deviceId: "dev-1",
    });

    const ctrl = new EmbyPlaybackController(env.host, () => api);
    ctrl.attach({ getAutoPlayNext: () => true });

    const p1 = await ctrl.playItem(sampleEpisodes[0], sampleEpisodes, { resume: true });
    expect(p1.startPosition).toBe(120);
    expect(p1.capabilities).toEqual({ canPrev: false, canNext: true });
    expect(p1.source.url).toContain("/Videos/ep-1/stream.mp4");

    await env.emit("playback:started", { sessionId: p1.sessionId });
    await env.emit("playback:progress", {
      sessionId: p1.sessionId,
      positionSeconds: 185,
      durationSeconds: 1440,
      paused: false,
      volume: 90,
    });

    // Simulate direct stream error -> automatic HLS fallback preserving last position
    await env.emit("playback:error", {
      sessionId: p1.sessionId,
      code: "ERR",
      message: "decode failed",
    });
    expect(env.playCalls).toHaveLength(2);
    expect(env.playCalls[1].source.url).toContain("/Videos/ep-1/master.m3u8");
    expect(env.playCalls[1].startPosition).toBe(185);

    // Simulate EOF -> reports Stopped and auto-plays Episode 2
    await env.emit("playback:stopped", {
      sessionId: env.playCalls[1].sessionId,
      reason: "eof",
      positionSeconds: 1440,
    });
    expect(env.playCalls).toHaveLength(3);
    expect(env.playCalls[2].metadata.subtitle).toBe("S01E02 · Second Step");
    expect(env.playCalls[2].capabilities).toEqual({ canPrev: true, canNext: false });

    expect(reported.map((r) => r.path)).toEqual([
      "/Sessions/Playing",
      "/Sessions/Playing/Progress",
      "/Sessions/Playing/Stopped",
    ]);

    ctrl.detach();
  });

  it("prefers Apple-native MP4 sources on iOS and sends iOS DeviceProfile to PlaybackInfo", async () => {
    const playbackBodies: Array<Record<string, unknown>> = [];
    const env = createTestHost((req) => {
      const url = new URL(req.url);
      if (url.pathname.includes("/PlaybackInfo")) {
        playbackBodies.push(JSON.parse(req.body ?? "{}"));
        return {
          status: 200,
          headers: {},
          body: JSON.stringify({
            PlaySessionId: "ps-ios",
            MediaSources: [
              { Id: "ms-mkv", Container: "mkv", MediaStreams: [] },
              { Id: "ms-mp4", Container: "mp4", MediaStreams: [] },
            ],
          }),
        };
      }
      return { status: 204, headers: {}, body: "" };
    });

    const api = new EmbyApiClient(env.host, {
      serverUrl: "https://media.local",
      userId: "u-1",
      token: "tok",
      deviceId: "dev-1",
    });

    const ctrl = new EmbyPlaybackController(env.host, () => api);
    const payload = await ctrl.playItem(sampleEpisodes[0], sampleEpisodes, {
      preferAppleNative: true,
    });
    expect(playbackBodies).toHaveLength(1);
    expect(playbackBodies[0].DeviceProfile).toBeTruthy();
    expect(payload.source.url).toContain("/Videos/ep-1/stream.mp4");
    expect(payload.source.url).toContain("MediaSourceId=ms-mp4");
  });

  it("persists stream preferences and recent searches across session restore", async () => {
    const env = createTestHost(() => ({ status: 200, headers: {}, body: "{}" }));
    const store = new EmbySessionStore(env.host);
    await store.restore();
    await store.setPreferences({ playMethod: "transcode", transcodeMaxBitrate: 4_000_000 });
    await store.addRecentSearch("Blade Runner");
    await store.addRecentSearch("Frieren");
    await store.addRecentSearch("blade runner");

    const restored = new EmbySessionStore(env.host);
    await restored.restore();
    expect(restored.getPreferences()).toEqual({
      autoPlayNext: true,
      playMethod: "transcode",
      transcodeMaxBitrate: 4_000_000,
    });
    expect(restored.getRecentSearches()).toEqual(["blade runner", "Frieren"]);
  });
});

describe("NavigationStack", () => {
  it("pushes routes, preserves scroll positions, and pops cleanly", () => {
    const nav = new NavigationStack();
    expect(nav.current().route).toEqual({ kind: "home" });
    expect(nav.canGoBack()).toBe(false);

    nav.push({ kind: "library", libraryId: "lib-1", title: "Movies", collectionType: "movies" }, 340);
    expect(nav.canGoBack()).toBe(true);
    nav.push({ kind: "detail", itemId: "m-1" }, 520);
    expect(nav.depth()).toBe(3);

    const afterFirstBack = nav.back();
    expect(afterFirstBack.route.kind).toBe("library");
    expect(afterFirstBack.scrollTop).toBe(520);

    const afterSecondBack = nav.back();
    expect(afterSecondBack.route.kind).toBe("home");
    expect(afterSecondBack.scrollTop).toBe(340);
  });

  it("reports the sidebar section and the previous entry for detail pages", () => {
    const nav = new NavigationStack();
    nav.reset({ kind: "library", libraryId: "lib-2", title: "TV Shows", collectionType: "tvshows" });
    expect(nav.section()).toMatchObject({ kind: "library", libraryId: "lib-2" });
    expect(nav.previous()).toBeNull();

    nav.push({ kind: "detail", itemId: "s-1", titleHint: "Andor" });
    nav.push({ kind: "detail", itemId: "e-1" });
    expect(nav.section()).toMatchObject({ kind: "library", libraryId: "lib-2" });
    expect(nav.previous()?.route).toEqual({ kind: "detail", itemId: "s-1", titleHint: "Andor" });

    nav.reset({ kind: "favorites" });
    nav.push({ kind: "favorites" });
    expect(nav.depth()).toBe(1);
    expect(nav.section()).toEqual({ kind: "favorites" });
  });
});
