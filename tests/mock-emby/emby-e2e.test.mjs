/**
 * End-to-end verification of the redesigned `plugins/emby` client against the
 * local Mock Emby Server fixture over Zoet's `@zoet/plugin-sdk` RPC contract:
 * multi-server login/switch/logout -> Home rows (Continue Watching, Next Up, Latest) ->
 * Library browsing (sort/filter/genre/collection) -> Item detail (Movie, Series/Seasons/Episodes,
 * Cast) -> Search -> Played/Favorite toggles -> PlaybackInfo -> Resume -> Intro markers ->
 * External subtitles -> Progress reporting -> Next episode -> HLS fallback -> Stop reporting.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { EmbyApiClient } from "../../plugins/official/emby/src/api/client.ts";
import { EmbyPlaybackController } from "../../plugins/official/emby/src/state/playbackController.ts";
import { EmbySessionStore } from "../../plugins/official/emby/src/state/sessionStore.ts";
import { startMockEmbyServer } from "./server.mjs";

function createTestHostBridge() {
  const kv = new Map();
  const secrets = new Map();
  const trustedOrigins = new Set();
  const listeners = new Map();
  const playCalls = [];

  return {
    playCalls,
    kv,
    secrets,
    trustedOrigins,
    emit(event, payload) {
      const set = listeners.get(event);
      if (!set) return Promise.resolve();
      return Promise.all([...set].map((fn) => fn(payload)));
    },
    host: {
      player: {
        async play(payload) {
          playCalls.push(payload);
        },
        on(event, handler) {
          if (!listeners.has(event)) listeners.set(event, new Set());
          listeners.get(event).add(handler);
          return () => listeners.get(event)?.delete(handler);
        },
      },
      http: {
        async fetch(request) {
          const resp = await fetch(request.url, {
            method: request.method ?? "GET",
            headers: request.headers ?? {},
            body: request.body,
          });
          const body =
            request.responseType === "base64"
              ? Buffer.from(await resp.arrayBuffer()).toString("base64")
              : await resp.text();
          return {
            status: resp.status,
            headers: Object.fromEntries(resp.headers.entries()),
            body,
          };
        },
        async setTrustedOrigin(origin, trusted) {
          if (trusted) trustedOrigins.add(origin);
          else trustedOrigins.delete(origin);
        },
        async listTrustedOrigins() {
          return [...trustedOrigins];
        },
      },
      storage: {
        async get(key) {
          return kv.has(key) ? kv.get(key) : null;
        },
        async set(key, value) {
          kv.set(key, value);
        },
        async delete(key) {
          kv.delete(key);
        },
      },
      secrets: {
        async get(key) {
          return secrets.has(key) ? secrets.get(key) : null;
        },
        async set(key, value) {
          secrets.set(key, value);
        },
        async delete(key) {
          secrets.delete(key);
        },
      },
      onThemeChange() {
        return () => {};
      },
      dispose() {},
    },
  };
}

describe("Emby plugin end-to-end flows against mock Emby server", () => {
  let primaryServer;
  let secondaryServer;

  before(async () => {
    primaryServer = await startMockEmbyServer({ port: 0, serverName: "Studio NAS" });
    secondaryServer = await startMockEmbyServer({
      port: 0,
      serverName: "Backup Media",
      validToken: "mock-emby-token-002",
    });
  });

  after(async () => {
    await primaryServer?.close();
    await secondaryServer?.close();
  });

  it("covers multi-server auth, home rows, library browsing, detail, search, toggles, and full playback lifecycle", async () => {
    const bridge = createTestHostBridge();
    const sessions = new EmbySessionStore(bridge.host);
    await sessions.restore();

    // 1. Multi-server sign-in & switching
    const s1 = await sessions.signIn({
      serverUrl: primaryServer.baseUrl,
      username: "alice",
      password: "secret",
    });
    assert.equal(s1.profile.name, "Studio NAS");
    assert.equal(s1.profile.username, "alice");

    const s2 = await sessions.signIn({
      serverUrl: secondaryServer.baseUrl,
      username: "bob",
      password: "pw",
    });
    assert.equal(s2.profile.name, "Backup Media");
    assert.equal(sessions.getServers().length, 2);

    // Switch back to primary server and verify restoration in a fresh store instance
    const active = await sessions.switchServer(s1.profile.id);
    assert.equal(active?.profile.name, "Studio NAS");

    const restoredStore = new EmbySessionStore(bridge.host);
    const restoredSession = await restoredStore.restore();
    assert.equal(restoredSession?.profile.id, s1.profile.id);

    const api = new EmbyApiClient(bridge.host, {
      serverUrl: active.profile.serverUrl,
      userId: active.profile.userId,
      token: active.token,
      deviceId: sessions.getDeviceId(),
    });
    assert.equal(await api.verifySession(), true);

    // 2. Home rows: Views, Continue Watching, Next Up, Latest per library
    const libs = await api.getLibraries();
    assert.deepEqual(
      libs.map((l) => l.collectionType),
      ["movies", "tvshows", "boxsets"],
    );

    const resume = await api.getResumeItems(10);
    assert.ok(resume.some((i) => i.id === "movie-1"));
    assert.ok(resume.some((i) => i.id === "ep-1"));

    const nextUp = await api.getNextUp(10);
    assert.ok(nextUp.some((i) => i.id === "ep-2"));

    const latestMovies = await api.getLatestItems("lib-movies", 10);
    assert.equal(latestMovies.length, 5);
    assert.ok(latestMovies[0].poster?.url.includes("maxWidth=420"));

    // 3. Library browsing: sorting, filtering, genres, collections
    const genres = await api.getGenres("lib-movies");
    assert.ok(genres.some((g) => g.name === "Sci-Fi"));

    const sciFiMovies = await api.getLibraryItems({
      parentId: "lib-movies",
      collectionType: "movies",
      genre: "Sci-Fi",
      sortBy: "CommunityRating",
      sortOrder: "Descending",
    });
    assert.equal(sciFiMovies.items[0].name, "Dune: Part Two");

    const favoriteMovies = await api.getLibraryItems({
      parentId: "lib-movies",
      collectionType: "movies",
      filter: "favorites",
    });
    assert.deepEqual(
      favoriteMovies.items.map((m) => m.id),
      ["movie-2"],
    );

    const collectionChildren = await api.getCollectionItems("col-1");
    assert.equal(collectionChildren.length, 3);

    // 4. Item detail (Movie + Series/Seasons/Episodes) & Search
    const movieDetail = await api.getItem("movie-1");
    const director = movieDetail.people.find((p) => p.type === "Director");
    assert.equal(director.id, "per-4");
    const credits = await api.getLibraryItems({ person: director, sortBy: "PremiereDate", sortOrder: "Descending" });
    assert.deepEqual(credits.items.map((item) => item.id), ["movie-2", "movie-1"]);
    const actor = await api.getLibraryItems({ person: { name: "Ryan Gosling" } });
    assert.deepEqual(actor.items.map((item) => item.id), ["movie-1"]);
    const unknown = await api.getLibraryItems({ person: { name: "Unknown", id: "missing" } });
    assert.equal(unknown.totalCount, 0);
    assert.equal(movieDetail.mediaSources.length, 2);
    assert.ok(movieDetail.people.length >= 3);
    assert.ok(movieDetail.logo?.url.includes("/Images/Logo"));

    const seasons = await api.getSeasons("series-1");
    assert.equal(seasons.length, 2);

    const season1Eps = await api.getEpisodes("series-1", "season-1");
    assert.equal(season1Eps.length, 3);
    assert.equal(season1Eps[0].markers.length, 1);
    assert.equal(season1Eps[0].markers[0].kind, "intro");
    assert.equal(season1Eps[0].externalSubtitles.length, 1);

    const searchRes = await api.search({ term: "frieren" });
    assert.ok(searchRes.items.some((i) => i.id === "series-1"));

    // Per-media-type scoped search stays isolated to the requested library/type
    const movieScopedSearch = await api.getLibraryItems({
      parentId: "lib-movies",
      collectionType: "movies",
      searchTerm: "blade",
    });
    assert.deepEqual(
      movieScopedSearch.items.map((i) => i.id),
      ["movie-1"],
    );
    const showScopedMiss = await api.getLibraryItems({
      parentId: "lib-shows",
      collectionType: "tvshows",
      searchTerm: "blade",
    });
    assert.equal(showScopedMiss.items.length, 0);
    const showScopedHit = await api.getLibraryItems({
      parentId: "lib-shows",
      collectionType: "tvshows",
      searchTerm: "frieren",
    });
    assert.deepEqual(
      showScopedHit.items.map((i) => i.id),
      ["series-1"],
    );

    // 5. Played & Favorite toggles persist on server
    await api.setFavorite("movie-1", true);
    assert.equal(primaryServer.state.favorites.has("movie-1"), true);
    await api.setFavorite("movie-1", false);
    assert.equal(primaryServer.state.favorites.has("movie-1"), false);

    await api.setPlayed("movie-4", true);
    assert.equal(primaryServer.state.played.has("movie-4"), true);
    await api.setPlayed("movie-4", false);
    assert.equal(primaryServer.state.played.has("movie-4"), false);

    // 6. Playback lifecycle: resume, intro markers, stream auth, progress, next, HLS fallback, stop
    const playback = new EmbyPlaybackController(bridge.host, () => api);
    playback.attach({ getAutoPlayNext: () => true });

    const payload1 = await playback.playItem(season1Eps[0], season1Eps, { resume: true });
    assert.equal(bridge.playCalls.length, 1);
    assert.equal(payload1.startPosition, 1);
    assert.equal(payload1.capabilities?.canNext, true);
    assert.equal(payload1.capabilities?.canPrev, false);
    assert.ok(payload1.source.headers?.["X-Emby-Token"]);
    assert.equal(payload1.externalSubtitles?.length, 1);

    // Confirm stream endpoint accepts the Emby auth headers
    const streamResp = await fetch(payload1.source.url, { headers: payload1.source.headers });
    assert.equal(streamResp.status, 200);

    await bridge.emit("playback:started", { sessionId: payload1.sessionId });
    await bridge.emit("playback:progress", {
      sessionId: payload1.sessionId,
      positionSeconds: 3.2,
      durationSeconds: 6,
      paused: false,
      volume: 85,
      audioTrackId: 1,
      subtitleTrackId: 2,
    });

    // Trigger next episode
    await bridge.emit("playback:next", { sessionId: payload1.sessionId });
    assert.equal(bridge.playCalls.length, 2);
    assert.equal(bridge.playCalls[1].metadata.subtitle, "S01E02 · It Didn't Have to Be Magic");
    assert.equal(bridge.playCalls[1].capabilities?.canPrev, true);
    assert.equal(bridge.playCalls[1].capabilities?.canNext, true);

    // Trigger playback:error -> HLS transcode fallback
    await bridge.emit("playback:error", {
      sessionId: bridge.playCalls[1].sessionId,
      code: "ERR",
      message: "codec error",
    });
    assert.equal(bridge.playCalls.length, 3);
    assert.ok(bridge.playCalls[2].source.url.includes("/master.m3u8"));

    // Emit playback:stopped
    await bridge.emit("playback:stopped", {
      sessionId: bridge.playCalls[2].sessionId,
      reason: "user",
      positionSeconds: 4.5,
    });

    const endpoints = primaryServer.state.events.map((e) => e.endpoint);
    assert.deepEqual(endpoints, [
      "/Sessions/Playing",
      "/Sessions/Playing/Progress",
      "/Sessions/Playing/Stopped",
    ]);
    assert.equal(primaryServer.state.positions.get("ep-1"), 32_000_000);
    assert.equal(primaryServer.state.positions.get("ep-2"), 45_000_000);

    // 7. Sign out calls /Sessions/Logout and falls back to secondary server
    const fallback = await sessions.signOut(s1.profile.id);
    assert.equal(primaryServer.state.logoutCount, 1);
    assert.equal(fallback?.profile.id, s2.profile.id);

    playback.detach();
  });
});
