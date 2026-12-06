import type {
  HostBridge,
  HostHttpRequest,
  HostHttpResponse,
  PlaybackEventMap,
  PlaySessionPayload,
} from "@zoet/plugin-sdk";
import { describe, expect, it } from "vitest";
import { WebDavClient } from "../api/client.ts";
import { getMessages } from "../lib/i18n.ts";
import { parsePropfindXml } from "../lib/webdavXml.ts";
import { WebDavPlaybackController } from "./playbackController.ts";
import { passwordSecretKey, WebDavStore } from "./store.ts";

function createMockHost(fetchHandler: (req: HostHttpRequest) => Promise<HostHttpResponse>) {
  const kv = new Map<string, unknown>();
  const secrets = new Map<string, string>();
  const trustedOrigins = new Set<string>();
  const playedPayloads: PlaySessionPayload[] = [];
  const listeners = new Map<string, Set<(payload: unknown) => void>>();

  const host: HostBridge = {
    player: {
      play: async (payload) => {
        playedPayloads.push(payload);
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
        set.add(handler as (p: unknown) => void);
        return () => set?.delete(handler as (p: unknown) => void);
      },
    },
    http: {
      fetch: fetchHandler,
      setTrustedOrigin: async (origin, trusted) => {
        if (trusted) trustedOrigins.add(origin);
        else trustedOrigins.delete(origin);
      },
      listTrustedOrigins: async () => [...trustedOrigins],
    },
    storage: {
      get: async <T = unknown>(key: string) => (kv.has(key) ? (kv.get(key) as T) : null),
      set: async (key, value) => {
        kv.set(key, structuredClone(value));
      },
      delete: async (key) => {
        kv.delete(key);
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
    hub: {
      publishSummary: async () => {},
      onOpen: () => () => {},
      onSearch: () => () => {},
    },
    onThemeChange: () => () => {},
    onLocaleChange: () => () => {},
    dispose: () => {},
  };

  const emitPlayer = async <K extends keyof PlaybackEventMap>(
    event: K,
    payload: PlaybackEventMap[K],
  ) => {
    const handlers = listeners.get(event);
    if (!handlers) return;
    for (const fn of handlers) {
      await fn(payload);
    }
  };

  return { host, kv, secrets, trustedOrigins, playedPayloads, emitPlayer };
}

const OK_PROPFIND_XML = `<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
  <D:response>
    <D:href>/dav/</D:href>
    <D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>
  </D:response>
</D:multistatus>`;

describe("WebDavStore security and connectivity", () => {
  const messages = getMessages("en");

  it("stores passwords only in secrets (never in KV storage) and registers trusted self-signed origins", async () => {
    const requests: HostHttpRequest[] = [];
    const { host, kv, secrets, trustedOrigins } = createMockHost(async (req) => {
      requests.push(req);
      return { status: 207, headers: {}, body: OK_PROPFIND_XML };
    });

    const store = new WebDavStore(host);
    const session = await store.saveServer(
      {
        baseUrl: "https://nas.local:5006/dav/",
        rootPath: "/",
        username: "alice",
        password: "super-secret-password",
        trustSelfSigned: true,
      },
      messages,
    );

    expect(session.profile.name).toBe("nas.local:5006");
    expect(session.profile.baseUrl).toBe("https://nas.local:5006/dav");
    expect(session.profile.hasPassword).toBe(true);
    expect(trustedOrigins.has("https://nas.local:5006")).toBe(true);
    expect(requests[0].method).toBe("PROPFIND");
    expect(requests[0].headers?.Depth).toBe("0");
    expect(requests[0].headers?.Authorization).toMatch(/^Basic /);

    // Password must live strictly in host.secrets, never serialized into KV storage.
    expect(secrets.get(passwordSecretKey(session.profile.id))).toBe("super-secret-password");
    expect(JSON.stringify([...kv.entries()])).not.toContain("super-secret-password");

    // Editing server without touching password keeps the stored secret intact.
    const edited = await store.saveServer(
      {
        id: session.profile.id,
        name: "Home NAS",
        baseUrl: session.profile.baseUrl,
        rootPath: "/Movies",
        username: "alice",
        password: undefined,
        trustSelfSigned: true,
      },
      messages,
    );
    expect(edited.profile.name).toBe("Home NAS");
    expect(edited.password).toBe("super-secret-password");

    // Removing the server deletes the secret.
    await store.removeServer(session.profile.id);
    expect(secrets.has(passwordSecretKey(session.profile.id))).toBe(false);
  });

  it("surfaces clear errors on 401 auth failure and 404 missing path", async () => {
    const { host } = createMockHost(async (req) => {
      if (req.url.includes("/missing")) {
        return { status: 404, headers: {}, body: "Not Found" };
      }
      return { status: 401, headers: {}, body: "Unauthorized" };
    });

    const store = new WebDavStore(host);
    await expect(
      store.saveServer(
        { baseUrl: "http://nas.local:5005", username: "bob", password: "wrong" },
        messages,
      ),
    ).rejects.toThrow(/Authentication failed/i);

    await expect(
      store.saveServer(
        { baseUrl: "http://nas.local:5005", rootPath: "/missing" },
        messages,
      ),
    ).rejects.toThrow(/404/);
  });
});

describe("WebDavPlaybackController", () => {
  const messages = getMessages("en");

  it("streams with Basic Auth, attaches external subtitles, persists resume, and handles next/prev/eof", async () => {
    const { host, playedPayloads, emitPlayer } = createMockHost(async () => ({
      status: 207,
      headers: {},
      body: OK_PROPFIND_XML,
    }));

    const store = new WebDavStore(host);
    const session = await store.saveServer(
      {
        baseUrl: "https://nas.local:5006/dav",
        username: "demo",
        password: "pw",
        trustSelfSigned: true,
      },
      messages,
    );

    const client = new WebDavClient(host, {
      baseUrl: session.profile.baseUrl,
      username: session.profile.username,
      password: session.password,
      trustSelfSigned: session.profile.trustSelfSigned,
    });

    const dirXml = `<?xml version="1.0" encoding="utf-8"?>
    <D:multistatus xmlns:D="DAV:">
      <D:response><D:href>/dav/Anime/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
      <D:response><D:href>/dav/Anime/EP01.mkv</D:href><D:propstat><D:prop><D:getcontentlength>500</D:getcontentlength></D:prop></D:propstat></D:response>
      <D:response><D:href>/dav/Anime/EP01.chs.ass</D:href><D:propstat><D:prop><D:getcontentlength>20</D:getcontentlength></D:prop></D:propstat></D:response>
      <D:response><D:href>/dav/Anime/EP02.mkv</D:href><D:propstat><D:prop><D:getcontentlength>600</D:getcontentlength></D:prop></D:propstat></D:response>
    </D:multistatus>`;
    const entries = parsePropfindXml(dirXml, session.profile.baseUrl, "/Anime");
    const ep1 = entries.find((e) => e.name === "EP01.mkv")!;

    let historyUpdates = 0;
    const controller = new WebDavPlaybackController(
      host,
      store,
      () => client,
      () => session.profile,
    );
    controller.attach({
      getAutoPlayNext: () => true,
      getSortMode: () => "name",
      onHistoryChanged: () => {
        historyUpdates += 1;
      },
    });

    const first = await controller.playVideo(ep1, entries);
    expect(first.source.url).toBe("https://nas.local:5006/dav/Anime/EP01.mkv");
    expect(first.source.headers?.Authorization).toBe("Basic ZGVtbzpwdw==");
    expect(first.externalSubtitles).toHaveLength(1);
    expect(first.externalSubtitles?.[0].url).toBe("https://nas.local:5006/dav/Anime/EP01.chs.ass");
    expect(first.capabilities).toEqual({ canPrev: false, canNext: true });

    // Report progress and stop -> saved to Continue Watching.
    await emitPlayer("playback:progress", {
      sessionId: first.sessionId,
      positionSeconds: 120,
      durationSeconds: 1400,
      paused: false,
      volume: 100,
    });
    expect(historyUpdates).toBeGreaterThanOrEqual(1);
    expect(store.getContinueWatching(session.profile.id)).toHaveLength(1);
    expect(store.getProgress(session.profile.id, "/Anime/EP01.mkv")?.positionSeconds).toBe(120);

    // Next episode switches to EP02 and updates capabilities.
    await emitPlayer("playback:next", { sessionId: first.sessionId });
    expect(playedPayloads).toHaveLength(2);
    const second = playedPayloads[1];
    expect(second.source.url).toBe("https://nas.local:5006/dav/Anime/EP02.mkv");
    expect(second.capabilities).toEqual({ canPrev: true, canNext: false });

    // Previous episode switches back to EP01.
    await emitPlayer("playback:prev", { sessionId: second.sessionId });
    expect(playedPayloads).toHaveLength(3);
    const third = playedPayloads[2];
    expect(third.source.url).toBe("https://nas.local:5006/dav/Anime/EP01.mkv");

    // EOF auto-plays EP02 and marks EP01 as completed.
    await emitPlayer("playback:stopped", {
      sessionId: third.sessionId,
      reason: "eof",
      positionSeconds: 1400,
    });
    expect(store.getProgress(session.profile.id, "/Anime/EP01.mkv")?.completed).toBe(true);
    expect(playedPayloads).toHaveLength(4);
    expect(playedPayloads[3].source.url).toBe("https://nas.local:5006/dav/Anime/EP02.mkv");

    controller.detach();
  });
});
