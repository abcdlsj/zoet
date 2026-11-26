import type { HostBridge, HostHttpRequest, HostHttpResponse } from "@zoet/plugin-sdk";
import { describe, expect, it } from "vitest";
import {
  EmbyApiClient,
  EmbyApiError,
  extractExternalSubtitles,
  extractMarkers,
  normalizeServerUrl,
  secondsToTicks,
  ticksToSeconds,
} from "./client.ts";

function createFakeHost(
  handler: (req: HostHttpRequest) => HostHttpResponse | Promise<HostHttpResponse>,
): { host: HostBridge; requests: HostHttpRequest[] } {
  const requests: HostHttpRequest[] = [];
  const host: HostBridge = {
    player: {
      play: async () => {},
      setPaused: async () => {},
      togglePause: async () => {},
      seek: async () => {},
      seekRelative: async () => {},
      setSpeed: async () => {},
      stop: async () => {},
      on: () => () => {},
    },
    http: {
      fetch: async (req) => {
        requests.push(req);
        return handler(req);
      },
      setTrustedOrigin: async () => {},
      listTrustedOrigins: async () => [],
    },
    storage: {
      get: async () => null,
      set: async () => {},
      delete: async () => {},
    },
    secrets: {
      get: async () => null,
      set: async () => {},
      delete: async () => {},
    },
    onThemeChange: () => () => {},
    dispose: () => {},
  };
  return { host, requests };
}

describe("EmbyApiClient utilities", () => {
  it("normalizes server URLs and preserves reverse-proxy sub-paths", () => {
    expect(normalizeServerUrl("http://192.168.1.10:8096///")).toBe("http://192.168.1.10:8096");
    expect(normalizeServerUrl("https://nas.example.com/emby/")).toBe("https://nas.example.com/emby");
    expect(normalizeServerUrl("127.0.0.1:8096")).toBe("http://127.0.0.1:8096");
    expect(normalizeServerUrl("   ")).toBe("");
  });

  it("converts between ticks and seconds safely", () => {
    expect(ticksToSeconds(15_000_000)).toBe(1);
    expect(ticksToSeconds(-100)).toBe(0);
    expect(secondsToTicks(42.5)).toBe(425_000_000);
  });

  it("extracts intro/outro markers from MarkerType, chapter names, and IntroSegments", () => {
    // 1. Explicit IntroSegments take priority
    const segMarkers = extractMarkers({
      Id: "ep1",
      IntroSegments: [{ Kind: "intro", Label: "OP", StartSeconds: 5, EndSeconds: 95 }],
      Chapters: [{ Name: "Intro", StartPositionTicks: 0 }],
    });
    expect(segMarkers).toEqual([
      { kind: "intro", label: "OP", startSeconds: 5, endSeconds: 95 },
    ]);

    // 2. Emby 4.8+ MarkerType chapters
    const nativeMarkers = extractMarkers({
      Id: "ep2",
      RunTimeTicks: 1400 * 10_000_000,
      Chapters: [
        { Name: "Cold Open", StartPositionTicks: 0 },
        { Name: "Theme", StartPositionTicks: 30 * 10_000_000, MarkerType: "IntroStart" },
        { Name: "Act 1", StartPositionTicks: 120 * 10_000_000, MarkerType: "IntroEnd" },
        { Name: "Ending", StartPositionTicks: 1310 * 10_000_000, MarkerType: "CreditsStart" },
      ],
    });
    expect(nativeMarkers).toEqual([
      { kind: "intro", label: "Intro", startSeconds: 30, endSeconds: 120 },
      { kind: "outro", label: "Ending", startSeconds: 1310, endSeconds: 1400 },
    ]);

    // 3. Chapter title heuristics
    const titleMarkers = extractMarkers({
      Id: "ep3",
      RunTimeTicks: 1200 * 10_000_000,
      Chapters: [
        { Name: "OP", StartPositionTicks: 10 * 10_000_000 },
        { Name: "Part A", StartPositionTicks: 100 * 10_000_000 },
        { Name: "Credits", StartPositionTicks: 1120 * 10_000_000 },
      ],
    });
    expect(titleMarkers).toEqual([
      { kind: "intro", label: "OP", startSeconds: 10, endSeconds: 100 },
      { kind: "outro", label: "Credits", startSeconds: 1120, endSeconds: 1200 },
    ]);
  });

  it("extracts external subtitles from both MediaStreams and legacy ExternalSubtitles", () => {
    const subs = extractExternalSubtitles(
      "https://media.local/emby",
      "tok123",
      "movie-1",
      [
        {
          id: "ms-1",
          name: "4K Remux",
          mediaStreams: [
            { type: "Video", index: 0, isExternal: false, isDefault: true },
            { type: "Subtitle", index: 2, isExternal: false, isDefault: true, language: "eng" },
            {
              type: "Subtitle",
              index: 3,
              isExternal: true,
              isDefault: false,
              language: "eng",
              codec: "subrip",
              displayTitle: "English (External)",
            },
            {
              type: "Subtitle",
              index: 4,
              isExternal: true,
              isDefault: false,
              language: "jpn",
              deliveryUrl: "/Videos/movie-1/ms-1/Subtitles/4/Stream.ass",
              title: "Japanese",
            },
          ],
        },
      ],
      [{ Title: "Legacy Sub", Language: "chi", Url: "/Videos/movie-1/sub.srt" }],
    );

    expect(subs).toHaveLength(3);
    expect(subs[0].url).toBe(
      "https://media.local/emby/Videos/movie-1/ms-1/Subtitles/3/Stream.srt?api_key=tok123",
    );
    expect(subs[1].url).toBe(
      "https://media.local/emby/Videos/movie-1/ms-1/Subtitles/4/Stream.ass?api_key=tok123",
    );
    expect(subs[2].url).toBe("https://media.local/emby/Videos/movie-1/sub.srt?api_key=tok123");
  });
});

describe("EmbyApiClient HTTP operations", () => {
  it("handles raw array response from /Items/Latest and sends dual Emby/Jellyfin headers", async () => {
    const { host, requests } = createFakeHost((req) => {
      if (req.url.includes("/Items/Latest")) {
        return {
          status: 200,
          headers: {},
          body: JSON.stringify([
            {
              Id: "m-1",
              Name: "Arrival",
              Type: "Movie",
              ProductionYear: 2016,
              ImageTags: { Primary: "tag-p1" },
              ImageBlurHashes: { Primary: { "tag-p1": "LEHV6nWB2yk8pyo0adR*.7kCMdnj" } },
            },
          ]),
        };
      }
      return { status: 404, headers: {}, body: "" };
    });

    const api = new EmbyApiClient(host, {
      serverUrl: "http://nas.local:8096/emby",
      userId: "u-1",
      token: "secret-tok",
      deviceId: "dev-1",
    });

    const latest = await api.getLatestItems("lib-movies", 12);
    expect(latest).toHaveLength(1);
    expect(latest[0].name).toBe("Arrival");
    expect(latest[0].poster?.blurHash).toBe("LEHV6nWB2yk8pyo0adR*.7kCMdnj");
    expect(latest[0].poster?.url).toContain(
      "http://nas.local:8096/emby/Items/m-1/Images/Primary?maxWidth=420&quality=85&tag=tag-p1&api_key=secret-tok",
    );

    const headers = requests[0].headers ?? {};
    expect(headers["X-Emby-Token"]).toBe("secret-tok");
    expect(headers["X-Emby-Authorization"]).toContain('Token="secret-tok"');
    expect(headers.Authorization).toContain('Token="secret-tok"');
  });

  it("falls back to legacy POST .../Delete when DELETE Played/Favorite returns 405", async () => {
    const { host, requests } = createFakeHost((req) => {
      if (req.method === "DELETE") {
        return { status: 405, headers: {}, body: "Method Not Allowed" };
      }
      return { status: 204, headers: {}, body: "" };
    });

    const api = new EmbyApiClient(host, {
      serverUrl: "http://127.0.0.1:8096",
      userId: "u-1",
      token: "tok",
      deviceId: "dev-1",
    });

    await api.setPlayed("item-1", false);
    await api.setFavorite("item-1", false);

    expect(requests.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual([
      "DELETE /Users/u-1/PlayedItems/item-1",
      "POST /Users/u-1/PlayedItems/item-1/Delete",
      "DELETE /Users/u-1/FavoriteItems/item-1",
      "POST /Users/u-1/FavoriteItems/item-1/Delete",
    ]);
  });

  it("throws EmbyApiError with status 401 on unauthorized responses", async () => {
    const { host } = createFakeHost(() => ({
      status: 401,
      headers: {},
      body: "Unauthorized",
    }));

    const api = new EmbyApiClient(host, {
      serverUrl: "http://127.0.0.1:8096",
      userId: "u-1",
      token: "expired",
      deviceId: "dev-1",
    });

    await expect(api.getLibraries()).rejects.toMatchObject({
      name: "EmbyApiError",
      status: 401,
    } satisfies Partial<EmbyApiError>);
    expect(await api.verifySession()).toBe(false);
  });

  it("builds direct stream and HLS fallback URLs cleanly", () => {
    const { host } = createFakeHost(() => ({ status: 200, headers: {}, body: "{}" }));
    const api = new EmbyApiClient(host, {
      serverUrl: "https://media.local:8920",
      userId: "u-1",
      token: "tok",
      deviceId: "dev-1",
    });

    expect(
      api.buildDirectStreamUrl("item-1", {
        id: "src-1",
        name: "Remux",
        container: "mkv,webm",
        mediaStreams: [],
      }),
    ).toBe("https://media.local:8920/Videos/item-1/stream.mkv?Static=true&MediaSourceId=src-1");

    expect(
      api.buildDirectStreamUrl("item-1", {
        id: "src-2",
        name: "Direct",
        directStreamUrl: "/Videos/item-1/stream.mp4?Static=true&MediaSourceId=src-2",
        mediaStreams: [],
      }),
    ).toBe("https://media.local:8920/Videos/item-1/stream.mp4?Static=true&MediaSourceId=src-2");

    expect(
      api.buildHlsTranscodeUrl(
        "item-1",
        { id: "src-1", name: "Remux", mediaStreams: [] },
        "sess-42",
      ),
    ).toBe(
      "https://media.local:8920/Videos/item-1/master.m3u8?MediaSourceId=src-1&PlaySessionId=sess-42",
    );
  });
});
