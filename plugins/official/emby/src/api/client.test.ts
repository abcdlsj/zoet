import type { HostBridge, HostHttpRequest, HostHttpResponse } from "@zoet/plugin-sdk";
import { describe, expect, it } from "vitest";
import {
  EmbyApiClient,
  EmbyApiError,
  extractExternalSubtitles,
  extractMarkers,
  isAppleNativeContainer,
  normalizeServerUrl,
  resolveTrackSelection,
  secondsToTicks,
  selectPreferredMediaSource,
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
    hub: {
      publishSummary: async () => {},
      onOpen: () => () => {},
      onSearch: () => () => {},
    },
    onThemeChange: () => () => {},
    onLocaleChange: () => () => {},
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

  it("preserves late credits and combines person, filter, search and pagination parameters", async () => {
    const { host, requests } = createFakeHost((req) => ({
      status: 200,
      headers: {},
      body: JSON.stringify(req.url.includes("/Items/movie?")
        ? {
          Id: "movie",
          People: [
            ...Array.from({ length: 20 }, (_, index) => ({ Id: String(index), Name: "Cast" })),
            { Id: "dir-1", Name: "Director", Type: "Director" },
            { Name: "林 & 王", Type: "Actor" },
          ],
        }
        : { Items: [], TotalRecordCount: 0 }),
    }));
    const api = new EmbyApiClient(host, {
      serverUrl: "https://video.test/emby", userId: "viewer", token: "placeholder", deviceId: "device",
    });
    const { people } = await api.getItem("movie");
    expect(people).toHaveLength(22);
    await api.getLibraryItems({ person: people[20], startIndex: 60, filter: "favorites", searchTerm: "film" });
    const director = new URL(requests[1].url).searchParams;
    expect(director.get("PersonIds")).toBe("dir-1");
    expect(director.has("Person")).toBe(false);
    expect(director.has("ParentId")).toBe(false);
    expect(director.get("Filters")).toBe("IsFavorite");
    expect(director.get("SearchTerm")).toBe("film");
    expect(director.get("StartIndex")).toBe("60");
    expect(director.get("IncludeItemTypes")).toContain("Series");
    await api.getLibraryItems({ person: people[21] });
    const actor = new URL(requests[2].url).searchParams;
    expect(actor.get("Person")).toBe("林 & 王");
    expect(actor.has("PersonIds")).toBe(false);
  });

  it("scopes per-media-type library searches with ParentId, IncludeItemTypes, and SearchTerm", async () => {
    const { host, requests } = createFakeHost(() => ({
      status: 200,
      headers: {},
      body: JSON.stringify({ Items: [], TotalRecordCount: 0 }),
    }));
    const api = new EmbyApiClient(host, {
      serverUrl: "http://nas.local:8096",
      userId: "u-1",
      token: "tok",
      deviceId: "dev-1",
    });

    await api.getLibraryItems({
      parentId: "lib-movies",
      collectionType: "movies",
      searchTerm: "  dune ",
    });
    const moviesUrl = new URL(requests[0].url);
    expect(moviesUrl.searchParams.get("ParentId")).toBe("lib-movies");
    expect(moviesUrl.searchParams.get("IncludeItemTypes")).toBe("Movie");
    expect(moviesUrl.searchParams.get("SearchTerm")).toBe("dune");

    await api.getLibraryItems({
      parentId: "lib-shows",
      collectionType: "tvshows",
      searchTerm: "frieren",
      sortBy: "CommunityRating",
      sortOrder: "Descending",
      minCommunityRating: 8,
    });
    const showsUrl = new URL(requests[1].url);
    expect(showsUrl.searchParams.get("ParentId")).toBe("lib-shows");
    expect(showsUrl.searchParams.get("IncludeItemTypes")).toBe("Series");
    expect(showsUrl.searchParams.get("SearchTerm")).toBe("frieren");
    expect(showsUrl.searchParams.get("SortBy")).toBe("CommunityRating,SortName");
    expect(showsUrl.searchParams.get("SortOrder")).toBe("Descending");
    expect(showsUrl.searchParams.get("MinCommunityRating")).toBe("8");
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
        { maxBitrate: 8_000_000, audioStreamIndex: 2, subtitleStreamIndex: 4 },
      ),
    ).toBe(
      "https://media.local:8920/Videos/item-1/master.m3u8?MediaSourceId=src-1&PlaySessionId=sess-42&MaxStreamingBitrate=8000000&AudioStreamIndex=2&SubtitleStreamIndex=4",
    );

    expect(
      api.buildHlsTranscodeUrl(
        "item-1",
        { id: "src-1", name: "Remux", mediaStreams: [] },
        "sess-42",
        { includeApiKey: true },
      ),
    ).toBe(
      "https://media.local:8920/Videos/item-1/master.m3u8?MediaSourceId=src-1&PlaySessionId=sess-42&api_key=tok",
    );

    expect(isAppleNativeContainer("mp4")).toBe(true);
    expect(isAppleNativeContainer("mov,mp4,m4a")).toBe(true);
    expect(isAppleNativeContainer("mkv")).toBe(false);

    const sources = [
      { id: "src-mkv", name: "4K MKV", container: "mkv", mediaStreams: [] },
      { id: "src-mp4", name: "1080p MP4", container: "mp4", mediaStreams: [] },
    ];
    expect(selectPreferredMediaSource(sources, { preferAppleNative: false })?.id).toBe("src-mkv");
    expect(selectPreferredMediaSource(sources, { preferAppleNative: true })?.id).toBe("src-mp4");
    expect(
      selectPreferredMediaSource(sources, { preferAppleNative: true, mediaSourceId: "src-mkv" })
        ?.id,
    ).toBe("src-mkv");
  });

  it("maps server MediaStream indices to libmpv track IDs and external subtitle selection", () => {
    const source = {
      id: "ms-1",
      name: "4K",
      mediaStreams: [
        { type: "Video", index: 0, isExternal: false, isDefault: true },
        { type: "Audio", index: 1, language: "eng", isExternal: false, isDefault: true },
        { type: "Audio", index: 2, language: "jpn", isExternal: false, isDefault: false },
        { type: "Subtitle", index: 3, language: "eng", isExternal: false, isDefault: false },
        {
          type: "Subtitle",
          index: 4,
          language: "eng",
          codec: "srt",
          displayTitle: "English External",
          isExternal: true,
          isDefault: false,
          deliveryUrl: "/Videos/m1/sub.srt",
        },
      ],
    };

    const embeddedPick = resolveTrackSelection("http://nas:8096", "tok", "m1", source, [], {
      audioStreamIndex: 2,
      subtitleStreamIndex: 3,
    });
    expect(embeddedPick.audioTrackId).toBe(2);
    expect(embeddedPick.subtitleTrackId).toBe(1);
    expect(embeddedPick.externalSubtitles[0].selected).toBeUndefined();

    const externalPick = resolveTrackSelection("http://nas:8096", "tok", "m1", source, [], {
      audioStreamIndex: 1,
      subtitleStreamIndex: 4,
    });
    expect(externalPick.audioTrackId).toBe(1);
    expect(externalPick.subtitleTrackId).toBeNull();
    expect(externalPick.externalSubtitles[0].selected).toBe(true);

    const subsOff = resolveTrackSelection("http://nas:8096", "tok", "m1", source, [], {
      subtitleStreamIndex: null,
    });
    expect(subsOff.subtitleTrackId).toBeNull();
    expect(subsOff.subtitleStreamIndex).toBe(-1);
  });

  it("caches item/library fetches and invalidates cache on mutations and network errors", async () => {
    let calls = 0;
    const { host } = createFakeHost((req) => {
      calls++;
      if (req.url.includes("/PlayedItems/")) {
        return { status: 204, headers: {}, body: "" };
      }
      return { status: 200, headers: {}, body: JSON.stringify({ Id: "m1", Name: "Dune" }) };
    });

    const api = new EmbyApiClient(host, {
      serverUrl: "http://nas:8096",
      userId: "u1",
      token: "tok",
      deviceId: "dev",
    });

    await api.getItem("m1");
    await api.getItem("m1");
    expect(calls).toBe(1);

    await api.setPlayed("m1", true);
    await api.getItem("m1");
    expect(calls).toBe(3);

    const { host: offlineHost } = createFakeHost(() => {
      throw new Error("connection refused");
    });
    const offlineApi = new EmbyApiClient(offlineHost, {
      serverUrl: "http://nas:8096",
      userId: "u1",
      token: "tok",
      deviceId: "dev",
    });
    await expect(offlineApi.getLibraries()).rejects.toMatchObject({
      name: "EmbyApiError",
      status: 0,
      isNetworkError: true,
    });
  });
});
