import type { HostBridge, HostHttpRequest, HostHttpResponse } from "@zoet/plugin-sdk";
import { afterEach, describe, expect, it } from "vitest";
import {
  MAX_CONCURRENT_PROXY_FETCHES,
  markOriginNeedsProxy,
  originNeedsProxy,
  ProxiedImageCache,
  resetProxyOrigins,
} from "./imageLoader.ts";

function fakeHost() {
  const pending: Array<{ req: HostHttpRequest; done: (r: HostHttpResponse) => void }> = [];
  const host = {
    http: {
      fetch: (req: HostHttpRequest) =>
        new Promise<HostHttpResponse>((done) => pending.push({ req, done })),
    },
  } as unknown as HostBridge;
  const ok = (): HostHttpResponse => ({
    status: 200,
    headers: { "content-type": "image/png" },
    body: btoa("img"),
  });
  return { host, pending, ok };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("ProxiedImageCache", () => {
  it("limits concurrent downloads and dedupes repeated URLs", async () => {
    const { host, pending, ok } = fakeHost();
    const cache = new ProxiedImageCache(host);
    const urls = Array.from({ length: 10 }, (_, i) => `https://emby.test/Items/${i}/Images/Primary`);
    const results = urls.map((u) => cache.resolve(u));
    void cache.resolve(urls[0]);
    await flush();
    expect(pending.length).toBe(MAX_CONCURRENT_PROXY_FETCHES);

    pending[0].done(ok());
    await flush();
    expect(pending.length).toBe(MAX_CONCURRENT_PROXY_FETCHES + 1);

    for (let i = 1; i < urls.length; i++) {
      await flush();
      pending[i]?.done(ok());
    }
    await flush();
    const blobs = await Promise.all(results);
    expect(pending.length).toBe(urls.length);
    expect(blobs.every((b) => b?.startsWith("blob:"))).toBe(true);
    expect(cache.peek(urls[3])).toBe(blobs[3]);
    cache.clear();
  });
});

describe("proxy origin tracking", () => {
  afterEach(() => resetProxyOrigins());

  it("routes every image from a failed origin to the proxy", () => {
    expect(originNeedsProxy("https://nas.local:8920/Items/1/Images/Primary")).toBe(false);
    markOriginNeedsProxy("https://nas.local:8920/Items/1/Images/Primary");
    expect(originNeedsProxy("https://nas.local:8920/Items/2/Images/Backdrop")).toBe(true);
    expect(originNeedsProxy("https://nas.local/Items/2/Images/Backdrop")).toBe(false);
    expect(originNeedsProxy("not a url")).toBe(false);
  });
});
