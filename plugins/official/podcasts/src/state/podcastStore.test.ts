import type {
  HostBridge,
  HostHttpRequest,
  HostHttpResponse,
  PlaybackEventMap,
  PlaySessionPayload,
} from "@zoet/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import { PodcastPlaybackController } from "./playbackController.ts";
import { PodcastStore } from "./podcastStore.ts";

const FEED_URL = "https://feeds.example.com/show.xml";

function makeRssXml(episodes: Array<{ id: string; title: string; dur: string; chaptersUrl?: string }>) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:podcast="https://podcastindex.org/namespace/1.0">
  <channel>
    <title>Test Cast</title>
    <itunes:author>Host A</itunes:author>
    <itunes:image href="https://feeds.example.com/cover.jpg" />
    ${episodes
      .map(
        (ep, idx) => `
    <item>
      <guid>${ep.id}</guid>
      <title>${ep.title}</title>
      <pubDate>Tue, ${20 - idx} Nov 2026 10:00:00 GMT</pubDate>
      <enclosure url="https://feeds.example.com/${ep.id}.mp3" type="audio/mpeg" />
      <itunes:duration>${ep.dur}</itunes:duration>
      ${ep.chaptersUrl ? `<podcast:chapters url="${ep.chaptersUrl}" type="application/json+chapters" />` : ""}
    </item>`,
      )
      .join("")}
  </channel>
</rss>`;
}

function createFakeHost(
  httpHandler: (req: HostHttpRequest) => HostHttpResponse | Promise<HostHttpResponse>,
) {
  const storage = new Map<string, unknown>();
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const playCalls: PlaySessionPayload[] = [];
  const transportCalls: Array<{ op: string; arg?: unknown }> = [];
  const httpRequests: HostHttpRequest[] = [];

  const host: HostBridge = {
    player: {
      play: async (payload) => {
        playCalls.push(payload);
      },
      setPaused: async (paused) => {
        transportCalls.push({ op: "setPaused", arg: paused });
      },
      togglePause: async () => {
        transportCalls.push({ op: "togglePause" });
      },
      seek: async (seconds) => {
        transportCalls.push({ op: "seek", arg: seconds });
      },
      seekRelative: async (delta) => {
        transportCalls.push({ op: "seekRelative", arg: delta });
      },
      setSpeed: async (speed) => {
        transportCalls.push({ op: "setSpeed", arg: speed });
      },
      stop: async () => {
        transportCalls.push({ op: "stop" });
      },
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
      setTrustedOrigin: async () => {},
      listTrustedOrigins: async () => [],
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
      get: async () => null,
      set: async () => {},
      delete: async () => {},
    },
    onThemeChange: () => () => {},
    onLocaleChange: () => () => {},
    hub: {
      publishSummary: async () => {},
      onOpen: () => () => {},
    },
    dispose: () => {},
  };

  async function emit<K extends keyof PlaybackEventMap>(event: K, payload: PlaybackEventMap[K]) {
    const set = listeners.get(event);
    if (!set) return;
    await Promise.all([...set].map((fn) => fn(payload)));
  }

  return { host, storage, playCalls, transportCalls, httpRequests, emit };
}

describe("PodcastStore & PodcastPlaybackController", () => {
  it("caches ETag/Last-Modified and handles 304 Not Modified on refresh", async () => {
    let requestCount = 0;
    const env = createFakeHost((req): HostHttpResponse => {
      requestCount++;
      if (req.headers?.["If-None-Match"] === '"v1"') {
        return { status: 304, headers: { etag: '"v1"' }, body: "" };
      }
      return {
        status: 200,
        headers: { ETag: '"v1"', "Last-Modified": "Tue, 24 Nov 2026 09:00:00 GMT" },
        body: makeRssXml([{ id: "e1", title: "First", dur: "10:00" }]),
      };
    });

    const store = new PodcastStore(env.host);
    await store.restore();
    await store.subscribe(FEED_URL);
    expect(store.getShows()).toHaveLength(1);
    expect(store.getShow(FEED_URL)?.etag).toBe('"v1"');

    const res = await store.refreshShow(FEED_URL);
    expect(res.status).toBe("not-modified");
    expect(requestCount).toBe(2);
    expect(env.httpRequests[1].headers?.["If-None-Match"]).toBe('"v1"');
    expect(env.httpRequests[1].headers?.["If-Modified-Since"]).toBe("Tue, 24 Nov 2026 09:00:00 GMT");
  });

  it("manages Up Next queue ordering, progress persistence, resume, speed, and auto-advance on EOF", async () => {
    const env = createFakeHost((req): HostHttpResponse => {
      if (req.url.endsWith("chapters.json")) {
        return {
          status: 200,
          headers: {},
          body: JSON.stringify({
            chapters: [
              { startTime: 0, title: "Opening" },
              { startTime: 300, title: "Main" },
            ],
          }),
        };
      }
      return {
        status: 200,
        headers: {},
        body: makeRssXml([
          { id: "e1", title: "Episode 1", dur: "30:00", chaptersUrl: "https://feeds.example.com/e1.chapters.json" },
          { id: "e2", title: "Episode 2", dur: "25:00" },
          { id: "e3", title: "Episode 3", dur: "20:00" },
        ]),
      };
    });

    const store = new PodcastStore(env.host);
    await store.restore();
    await store.subscribe(FEED_URL);

    // Queue ordering: enqueueLast, enqueueNext, moveQueueItem
    await store.enqueueLast(FEED_URL, "e2");
    await store.enqueueNext(FEED_URL, "e3");
    expect(store.getQueue().map((q) => q.episodeId)).toEqual(["e3", "e2"]);
    await store.moveQueueItem(0, 1);
    expect(store.getQueue().map((q) => q.episodeId)).toEqual(["e2", "e3"]);

    // Persist progress & restore in a fresh store instance
    await store.updateProgress(FEED_URL, "e1", 420, 1800);
    await store.updateSettings({ playbackSpeed: 1.5 });

    const freshStore = new PodcastStore(env.host);
    await freshStore.restore();
    expect(freshStore.getProgress(FEED_URL, "e1")?.positionSeconds).toBe(420);
    expect(freshStore.getSettings().playbackSpeed).toBe(1.5);

    const player = new PodcastPlaybackController(env.host, freshStore);
    player.attach();

    const ep1 = freshStore.findEpisode(FEED_URL, "e1")!;
    const payload = await player.playEpisode(ep1, { resume: true });
    expect(payload.presentation).toBe("background");
    expect(payload.startPosition).toBe(420);
    expect(payload.speed).toBe(1.5);

    // Wait one microtask for lazy Podcasting 2.0 JSON chapters fetch
    await new Promise((r) => setTimeout(r, 0));
    expect(player.getState()?.chapters).toHaveLength(2);

    // Skip & speed transport RPCs
    await player.skipRelative(30);
    await player.setSpeed(1.75);
    expect(env.transportCalls).toContainEqual({ op: "seekRelative", arg: 30 });
    expect(env.transportCalls).toContainEqual({ op: "setSpeed", arg: 1.75 });

    // EOF marks Episode 1 played and auto-plays Episode 2 from Up Next
    await env.emit("playback:stopped", {
      sessionId: payload.sessionId,
      reason: "eof",
      positionSeconds: 1800,
    });
    expect(freshStore.getProgress(FEED_URL, "e1")?.played).toBe(true);
    expect(env.playCalls).toHaveLength(2);
    expect(env.playCalls[1].metadata.title).toBe("Episode 2");

    player.detach();
  });

  it("supports sleep timer (duration & end of episode)", async () => {
    vi.useFakeTimers();
    try {
      const env = createFakeHost(() => ({
        status: 200,
        headers: {},
        body: makeRssXml([
          { id: "e1", title: "Episode 1", dur: "10:00" },
          { id: "e2", title: "Episode 2", dur: "10:00" },
        ]),
      }));
      const store = new PodcastStore(env.host);
      await store.restore();
      await store.subscribe(FEED_URL);
      await store.enqueueLast(FEED_URL, "e2");

      const player = new PodcastPlaybackController(env.host, store);
      player.attach();
      const payload = await player.playEpisode(store.findEpisode(FEED_URL, "e1")!);

      // Duration timer pauses playback when elapsed
      player.setSleepTimer(10);
      vi.advanceTimersByTime(10 * 60_000);
      expect(env.transportCalls).toContainEqual({ op: "setPaused", arg: true });
      expect(player.getState()?.sleepTimer.kind).toBe("off");

      // End-of-episode timer prevents auto-advancing to Episode 2 on EOF
      player.setSleepTimer("endOfEpisode");
      await env.emit("playback:stopped", {
        sessionId: payload.sessionId,
        reason: "eof",
        positionSeconds: 600,
      });
      expect(env.playCalls).toHaveLength(1);
      expect(player.getState()).toBeNull();
      player.detach();
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds local playhead clock during initial loading and mid-stream buffering", async () => {
    const env = createFakeHost(() => ({
      status: 200,
      headers: {},
      body: makeRssXml([{ id: "e1", title: "Episode 1", dur: "10:00" }]),
    }));
    const store = new PodcastStore(env.host);
    await store.restore();
    await store.subscribe(FEED_URL);

    const player = new PodcastPlaybackController(env.host, store);
    player.attach();
    const payload = await player.playEpisode(store.findEpisode(FEED_URL, "e1")!);

    // Initially loading & buffering — local clock must not drift forward in silence.
    expect(player.getState()?.loading).toBe(true);
    expect(player.getState()?.buffering).toBe(true);
    player.tickLocalClock(2.0);
    expect(player.getState()?.positionSeconds).toBe(0);

    // Once playback starts, local clock advances normally.
    await env.emit("playback:started", { sessionId: payload.sessionId });
    expect(player.getState()?.loading).toBe(false);
    expect(player.getState()?.buffering).toBe(false);
    player.tickLocalClock(1.5);
    expect(player.getState()?.positionSeconds).toBe(1.5);

    // Mid-stream buffering pauses local clock drift until buffering clears.
    await env.emit("playback:progress", {
      sessionId: payload.sessionId,
      positionSeconds: 12,
      durationSeconds: 600,
      paused: false,
      buffering: true,
      volume: 100,
    });
    expect(player.getState()?.buffering).toBe(true);
    player.tickLocalClock(3.0);
    expect(player.getState()?.positionSeconds).toBe(12);

    await env.emit("playback:progress", {
      sessionId: payload.sessionId,
      positionSeconds: 12.5,
      durationSeconds: 600,
      paused: false,
      buffering: false,
      volume: 100,
    });
    expect(player.getState()?.buffering).toBe(false);
    player.tickLocalClock(1.0);
    expect(player.getState()?.positionSeconds).toBe(13.5);

    player.detach();
  });
});
