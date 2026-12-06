import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createZoetHost,
  handleContextMenu,
  HTTP_FETCH_RPC_TIMEOUT_MS,
  ZOET_RPC_NAMESPACE,
  type HostRpcEventMessage,
  type HostRpcRequestMessage,
  type HostRpcResponseMessage,
  type MessagePortLike,
  type MessageSourceLike,
} from "./index.ts";

class FakeBridgeChannel {
  public readonly sentToParent: HostRpcRequestMessage[] = [];
  private listeners = new Set<(event: { data: unknown }) => void>();

  public readonly parentWindow: MessagePortLike = {
    postMessage: (msg) => {
      this.sentToParent.push(msg as HostRpcRequestMessage);
    },
  };

  public readonly selfWindow: MessageSourceLike = {
    addEventListener: (_type, listener) => {
      this.listeners.add(listener);
    },
    removeEventListener: (_type, listener) => {
      this.listeners.delete(listener);
    },
  };

  reply(msg: HostRpcResponseMessage | HostRpcEventMessage): void {
    for (const fn of this.listeners) {
      fn({ data: msg });
    }
  }
}

describe("@zoet/plugin-sdk RPC bridge", () => {
  it("keeps http.fetch pending past the default RPC timeout", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const ch = new FakeBridgeChannel();
    const host = createZoetHost({
      parentWindow: ch.parentWindow,
      selfWindow: ch.selfWindow,
      timeoutMs: 1000,
    });

    let storageError: Error | undefined;
    host.storage.get("k").catch((err: Error) => {
      storageError = err;
    });
    let fetchSettled = false;
    const fetchPromise = host.http.fetch({ url: "https://example.com/feed.xml" }).finally(() => {
      fetchSettled = true;
    });

    t.mock.timers.tick(HTTP_FETCH_RPC_TIMEOUT_MS - 1);
    await Promise.resolve();
    assert.match(storageError?.message ?? "", /timed out \(storage\.get\)/);
    assert.equal(fetchSettled, false);

    t.mock.timers.tick(1);
    await assert.rejects(fetchPromise, /timed out \(http\.fetch\)/);
  });

  it("resolves host.player.play and host.http.fetch promises over postMessage", async () => {
    const ch = new FakeBridgeChannel();
    const host = createZoetHost({
      parentWindow: ch.parentWindow,
      selfWindow: ch.selfWindow,
      timeoutMs: 1000,
    });

    const playPromise = host.player.play({
      sessionId: "sess-1",
      source: { url: "http://127.0.0.1:8096/Videos/1/stream", headers: { "X-Emby-Token": "tok" } },
      metadata: { title: "Demo Show", subtitle: "S01E01 Pilot" },
      startPosition: 42,
      markers: [{ kind: "intro", startSeconds: 10, endSeconds: 90 }],
      capabilities: { canNext: true, canPrev: false },
    });

    assert.equal(ch.sentToParent.length, 1);
    assert.equal(ch.sentToParent[0].method, "player.play");
    ch.reply({
      ns: ZOET_RPC_NAMESPACE,
      kind: "response",
      id: ch.sentToParent[0].id,
      ok: true,
      result: null,
    });
    await playPromise;

    const fetchPromise = host.http.fetch({
      url: "http://127.0.0.1:8096/Items",
      responseType: "base64",
    });
    assert.equal(ch.sentToParent.length, 2);
    assert.deepEqual(ch.sentToParent[1].params, {
      url: "http://127.0.0.1:8096/Items",
      responseType: "base64",
    });
    ch.reply({
      ns: ZOET_RPC_NAMESPACE,
      kind: "response",
      id: ch.sentToParent[1].id,
      ok: true,
      result: { status: 200, headers: {}, body: "eyJJdGVtcyI6W119" },
    });
    const resp = await fetchPromise;
    assert.equal(resp.status, 200);
    assert.equal(resp.body, "eyJJdGVtcyI6W119");

    host.dispose();
  });

  it("delivers bidirectional playback lifecycle events and supports unsubscribe", () => {
    const ch = new FakeBridgeChannel();
    const host = createZoetHost({
      parentWindow: ch.parentWindow,
      selfWindow: ch.selfWindow,
    });

    const received: number[] = [];
    const unsub = host.player.on("playback:progress", (ev) => {
      received.push(ev.positionSeconds);
    });

    ch.reply({
      ns: ZOET_RPC_NAMESPACE,
      kind: "event",
      event: "playback:progress",
      payload: {
        sessionId: "sess-1",
        positionSeconds: 12.5,
        durationSeconds: 120,
        paused: false,
        volume: 100,
      },
    });
    assert.deepEqual(received, [12.5]);

    unsub();
    ch.reply({
      ns: ZOET_RPC_NAMESPACE,
      kind: "event",
      event: "playback:progress",
      payload: {
        sessionId: "sess-1",
        positionSeconds: 22.5,
        durationSeconds: 120,
        paused: false,
        volume: 100,
      },
    });
    assert.deepEqual(received, [12.5]);
    host.dispose();
  });

  it("propagates host RPC errors cleanly", async () => {
    const ch = new FakeBridgeChannel();
    const host = createZoetHost({
      parentWindow: ch.parentWindow,
      selfWindow: ch.selfWindow,
    });

    const req = host.storage.get("k");
    ch.reply({
      ns: ZOET_RPC_NAMESPACE,
      kind: "response",
      id: ch.sentToParent[0].id,
      ok: false,
      error: "permission denied",
    });

    await assert.rejects(req, /permission denied/);
    host.dispose();
  });

  it("sends player transport RPC calls (pause, seek, speed, stop)", async () => {
    const ch = new FakeBridgeChannel();
    const host = createZoetHost({
      parentWindow: ch.parentWindow,
      selfWindow: ch.selfWindow,
      timeoutMs: 1000,
    });

    const p1 = host.player.setPaused(true);
    const p2 = host.player.seek(95);
    const p3 = host.player.seekRelative(30);
    const p4 = host.player.setSpeed(1.5);
    const p5 = host.player.stop();

    assert.deepEqual(
      ch.sentToParent.map((m) => [m.method, m.params]),
      [
        ["player.setPaused", { paused: true }],
        ["player.seek", { seconds: 95 }],
        ["player.seekRelative", { deltaSeconds: 30 }],
        ["player.setSpeed", { speed: 1.5 }],
        ["player.stop", undefined],
      ],
    );

    for (const msg of ch.sentToParent) {
      ch.reply({ ns: ZOET_RPC_NAMESPACE, kind: "response", id: msg.id, ok: true, result: null });
    }
    await Promise.all([p1, p2, p3, p4, p5]);
    host.dispose();
  });

  it("publishes hub summaries and routes hub:open events", async () => {
    const ch = new FakeBridgeChannel();
    const host = createZoetHost({
      parentWindow: ch.parentWindow,
      selfWindow: ch.selfWindow,
      timeoutMs: 1000,
    });

    const summary = {
      statusText: "Home NAS",
      sectionTitle: "Continue Watching",
      items: [{ id: "item-1", title: "Spirited Away", progress: 0.4 }],
      updatedAt: 1700000000000,
    };
    const publishPromise = host.hub.publishSummary(summary);
    assert.equal(ch.sentToParent[0].method, "hub.publishSummary");
    assert.deepEqual(ch.sentToParent[0].params, summary);
    ch.reply({
      ns: ZOET_RPC_NAMESPACE,
      kind: "response",
      id: ch.sentToParent[0].id,
      ok: true,
      result: null,
    });
    await publishPromise;

    const opened: Array<{ itemId: string; actionKind?: string }> = [];
    const unsub = host.hub.onOpen((ev) => opened.push(ev));
    ch.reply({
      ns: ZOET_RPC_NAMESPACE,
      kind: "event",
      event: "hub:open",
      payload: { itemId: "item-1", actionKind: "play" },
    });
    assert.deepEqual(opened, [{ itemId: "item-1", actionKind: "play" }]);
    unsub();
    host.dispose();
  });

  it("handles hub:search events and returns hub.searchResults to host", async () => {
    const ch = new FakeBridgeChannel();
    const host = createZoetHost({
      parentWindow: ch.parentWindow,
      selfWindow: ch.selfWindow,
      timeoutMs: 1000,
    });

    const unsub = host.hub.onSearch(async (query, limit) => [
      { id: "m-1", title: `${query} (${limit})`, mediaType: "Movie", year: "2024" },
    ]);

    ch.reply({
      ns: ZOET_RPC_NAMESPACE,
      kind: "event",
      event: "hub:search",
      payload: { requestId: "req-42", query: "Dune", limit: 8 },
    });

    await new Promise((r) => setTimeout(r, 10));
    assert.equal(ch.sentToParent.length, 1);
    assert.equal(ch.sentToParent[0].method, "hub.searchResults");
    assert.deepEqual(ch.sentToParent[0].params, {
      requestId: "req-42",
      items: [{ id: "m-1", title: "Dune (8)", mediaType: "Movie", year: "2024" }],
      totalCount: 1,
    });
    ch.reply({
      ns: ZOET_RPC_NAMESPACE,
      kind: "response",
      id: ch.sentToParent[0].id,
      ok: true,
      result: null,
    });
    unsub();
    host.dispose();
  });

  it("routes locale:update events to host.onLocaleChange listeners", () => {
    const ch = new FakeBridgeChannel();
    const host = createZoetHost({
      parentWindow: ch.parentWindow,
      selfWindow: ch.selfWindow,
    });

    const received: string[] = [];
    const unsub = host.onLocaleChange((loc) => received.push(loc));
    ch.reply({
      ns: ZOET_RPC_NAMESPACE,
      kind: "event",
      event: "locale:update",
      payload: { locale: "zh" },
    });
    ch.reply({
      ns: ZOET_RPC_NAMESPACE,
      kind: "event",
      event: "locale:update",
      payload: { locale: "en" },
    });
    unsub();
    ch.reply({
      ns: ZOET_RPC_NAMESPACE,
      kind: "event",
      event: "locale:update",
      payload: { locale: "zh" },
    });

    assert.deepEqual(received, ["zh", "en"]);
    host.dispose();
  });
});

describe("handleContextMenu", () => {
  const fakeElement = (matches: string[], isContentEditable = false) => ({
    isContentEditable,
    closest: (selector: string) =>
      matches.some((m) => selector.includes(m)) ? {} : null,
  });
  const run = (target: unknown) => {
    let prevented = false;
    handleContextMenu({ target, preventDefault: () => (prevented = true) });
    return prevented;
  };

  it("hides the web view menu on ordinary elements", () => {
    assert.equal(run(fakeElement([])), true);
    assert.equal(run(null), true);
  });

  it("keeps the system menu in text fields and opted-out elements", () => {
    assert.equal(run(fakeElement(["textarea"])), false);
    assert.equal(run(fakeElement([], true)), false);
    assert.equal(run(fakeElement(["[data-native-contextmenu]"])), false);
  });
});
