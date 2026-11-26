/**
 * End-to-end verification of the official `plugins/emby` plugin against the
 * local Mock Emby Server fixture over the exact `@zoet/plugin-sdk` RPC contract:
 * login -> poster wall -> episode list -> resume playback -> intro marker skip ->
 * progress reporting -> next episode -> stopped reporting.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { EmbyPluginController } from "../../plugins/emby/emby-client.mjs";
import { startMockEmbyServer } from "./server.mjs";

function createTestHostBridge() {
  const kv = new Map();
  const secrets = new Map();
  const trustedOrigins = new Set();
  const listeners = new Map();
  const playCalls = [];

  const bridge = {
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
          const body = await resp.text();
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
    },
  };
  return bridge;
}

describe("Emby plugin end-to-end flow against mock Emby server", () => {
  let mockServer;

  before(async () => {
    mockServer = await startMockEmbyServer({ port: 0 });
  });

  after(async () => {
    await mockServer?.close();
  });

  it("completes login, poster wall, resume playback, intro marker, progress, next episode, and stop reporting", async () => {
    const bridge = createTestHostBridge();
    const emby = new EmbyPluginController(bridge.host);
    emby.attachLifecycleHandlers();

    // 1. Authenticate and persist config in isolated storage + token in secrets.
    const cfg = await emby.signIn({
      serverUrl: mockServer.baseUrl,
      username: "alice",
      password: "secret",
    });
    assert.equal(cfg.username, "alice");
    assert.ok(bridge.secrets.get("emby.accessToken"));

    // Verify session restores cleanly from isolated storage.
    const embyRestored = new EmbyPluginController(bridge.host);
    assert.equal(await embyRestored.restoreSession(), true);

    // 2. Fetch poster wall and verify series resume progress.
    const wall = await emby.fetchPosterWall();
    assert.equal(wall.length, 1);
    assert.equal(wall[0].name, "Frieren: Beyond Journey's End");
    assert.equal(wall[0].resumeSeconds, 1);

    // 3. Fetch episodes and verify intro marker + external subtitle extraction.
    const episodes = await emby.fetchEpisodes(wall[0].id);
    assert.equal(episodes.length, 2);
    assert.equal(episodes[0].markers.length, 1);
    assert.equal(episodes[0].markers[0].kind, "intro");
    assert.equal(episodes[0].markers[0].startSeconds, 0);
    assert.equal(episodes[0].markers[0].endSeconds, 2);
    assert.equal(episodes[0].externalSubtitles.length, 1);

    // 4. Launch resume playback via host.player.play().
    const payload1 = await emby.playItem(episodes[0], episodes, { resume: true });
    assert.equal(bridge.playCalls.length, 1);
    assert.equal(payload1.startPosition, 1);
    assert.equal(payload1.capabilities.canNext, true);
    assert.equal(payload1.capabilities.canPrev, false);
    assert.ok(payload1.source.headers["X-Emby-Token"]);

    // Verify the stream URL itself accepts the token from payload1.
    const streamCheck = await fetch(payload1.source.url, {
      headers: payload1.source.headers,
    });
    assert.equal(streamCheck.status, 200);

    // 5. Emit playback:started -> POST /Sessions/Playing.
    await bridge.emit("playback:started", { sessionId: payload1.sessionId });

    // 6. Emit playback:progress after intro skip (position jumped to 3.2s) -> POST /Sessions/Playing/Progress.
    await bridge.emit("playback:progress", {
      sessionId: payload1.sessionId,
      positionSeconds: 3.2,
      durationSeconds: 6,
      paused: false,
      volume: 85,
      audioTrackId: 1,
      subtitleTrackId: 2,
    });

    // 7. Trigger playback:next -> Emby plugin launches Episode 2 seamlessly.
    await bridge.emit("playback:next", { sessionId: payload1.sessionId });
    assert.equal(bridge.playCalls.length, 2);
    assert.equal(bridge.playCalls[1].metadata.subtitle, "S01E02 It Didn't Have to Be Magic");
    assert.equal(bridge.playCalls[1].capabilities.canPrev, true);
    assert.equal(bridge.playCalls[1].capabilities.canNext, false);

    // 8. Emit playback:stopped -> POST /Sessions/Playing/Stopped.
    const session2 = bridge.playCalls[1].sessionId;
    await bridge.emit("playback:stopped", {
      sessionId: session2,
      reason: "user",
      positionSeconds: 4.5,
    });

    // Verify mock Emby server recorded all lifecycle reports and persisted updated resume ticks.
    const endpoints = mockServer.state.events.map((e) => e.endpoint);
    assert.deepEqual(endpoints, [
      "/Sessions/Playing",
      "/Sessions/Playing/Progress",
      "/Sessions/Playing/Stopped",
    ]);
    assert.equal(mockServer.state.positions.get("ep-1"), 32_000_000);
    assert.equal(mockServer.state.positions.get("ep-2"), 45_000_000);

    emby.detachLifecycleHandlers();
  });
});
