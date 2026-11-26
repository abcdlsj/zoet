import type { HostBridge } from "@zoet/plugin-sdk";

const MAX_BLOB_ENTRIES = 160;

/**
 * Loads remote artwork over Zoet's `host.http.fetch` binary proxy (`responseType: "base64"`)
 * when an Emby server uses a user-trusted self-signed HTTPS certificate, caching Blob URLs
 * in a bounded LRU map so native `<img>` tags render seamlessly.
 */
export class ProxiedImageCache {
  private readonly host: HostBridge;
  private readonly cache = new Map<string, string>();
  private readonly inflight = new Map<string, Promise<string | null>>();

  constructor(host: HostBridge) {
    this.host = host;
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

    const promise = this.fetchAsBlobUrl(url, headers).finally(() => {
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

export function shouldProxyImages(serverUrl: string, trustSelfSigned: boolean): boolean {
  return trustSelfSigned && serverUrl.toLowerCase().startsWith("https://");
}
