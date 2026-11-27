import type { HostBridge } from "@zoet/plugin-sdk";

const MAX_BLOB_ENTRIES = 240;
/** Proxied image downloads allowed at once; the rest wait in a FIFO queue. */
export const MAX_CONCURRENT_PROXY_FETCHES = 6;

/**
 * Origins whose images failed to load directly in the web view (typically an
 * untrusted self-signed certificate). Images from these origins go straight to
 * the host proxy for the rest of the session instead of failing first.
 */
const proxyOnlyOrigins = new Set<string>();

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export function markOriginNeedsProxy(url: string): void {
  const origin = originOf(url);
  if (origin) proxyOnlyOrigins.add(origin);
}

export function originNeedsProxy(url: string): boolean {
  const origin = originOf(url);
  return origin !== null && proxyOnlyOrigins.has(origin);
}

/** Test hook: forget which origins need the proxy. */
export function resetProxyOrigins(): void {
  proxyOnlyOrigins.clear();
}

/**
 * Loads remote artwork over Zoet's `host.http.fetch` binary proxy (`responseType: "base64"`)
 * when an Emby server uses a user-trusted self-signed HTTPS certificate, caching Blob URLs
 * in a bounded LRU map so native `<img>` tags render seamlessly.
 */
export class ProxiedImageCache {
  private readonly host: HostBridge;
  private readonly cache = new Map<string, string>();
  private readonly inflight = new Map<string, Promise<string | null>>();
  private readonly waiting: Array<() => void> = [];
  private active = 0;

  constructor(host: HostBridge) {
    this.host = host;
  }

  /** Returns an already downloaded Blob URL without starting a request. */
  peek(url: string): string | undefined {
    return this.cache.get(url);
  }

  async resolve(url: string, headers?: Record<string, string>): Promise<string | null> {
    const existing = this.cache.get(url);
    if (existing) {
      // Refresh LRU recency.
      this.cache.delete(url);
      this.cache.set(url, existing);
      return existing;
    }

    const pending = this.inflight.get(url);
    if (pending) return pending;

    const promise = this.withSlot(() => this.fetchAsBlobUrl(url, headers)).finally(() => {
      this.inflight.delete(url);
    });
    this.inflight.set(url, promise);
    return promise;
  }

  clear(): void {
    for (const blobUrl of this.cache.values()) {
      URL.revokeObjectURL(blobUrl);
    }
    this.cache.clear();
    this.inflight.clear();
  }

  /**
   * Runs `task` once fewer than {@link MAX_CONCURRENT_PROXY_FETCHES} downloads are active,
   * so a long poster grid cannot flood the host proxy and starve visible images.
   */
  private async withSlot<T>(task: () => Promise<T>): Promise<T> {
    if (this.active < MAX_CONCURRENT_PROXY_FETCHES) {
      this.active++;
    } else {
      // A finishing download hands its slot straight to us (see `finally`).
      await new Promise<void>((acquire) => this.waiting.push(acquire));
    }
    try {
      return await task();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }

  private async fetchAsBlobUrl(
    url: string,
    headers?: Record<string, string>,
  ): Promise<string | null> {
    try {
      const resp = await this.host.http.fetch({
        url,
        method: "GET",
        headers,
        responseType: "base64",
      });
      if (resp.status < 200 || resp.status >= 300 || !resp.body) {
        return null;
      }
      const contentType = resp.headers["content-type"] || "image/jpeg";
      const binary = atob(resp.body);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const blobUrl = URL.createObjectURL(new Blob([bytes], { type: contentType }));

      if (this.cache.size >= MAX_BLOB_ENTRIES) {
        const oldestKey = this.cache.keys().next().value;
        if (oldestKey) {
          const oldestVal = this.cache.get(oldestKey);
          this.cache.delete(oldestKey);
          if (oldestVal) URL.revokeObjectURL(oldestVal);
        }
      }
      this.cache.set(url, blobUrl);
      return blobUrl;
    } catch {
      return null;
    }
  }
}

/**
 * Whether images from this server may fall back to the host proxy. Images are
 * still loaded directly first (fast, and cached on disk by the web view); the
 * proxy is used only after a direct load fails.
 */
export function shouldProxyImages(serverUrl: string, trustSelfSigned: boolean): boolean {
  return trustSelfSigned && serverUrl.toLowerCase().startsWith("https://");
}
