import type { HostBridge } from "@zoet/plugin-sdk";
import { parseJsonChapters, parsePodcastFeed } from "../lib/feedParser.ts";
import { normalizeFeedUrl } from "../lib/opml.ts";
import type { ItunesSearchResult, ParsedFeed, PodcastChapter } from "../types.ts";

export type FeedFetchResult =
  | {
      status: "not-modified";
      etag?: string;
      lastModified?: string;
    }
  | {
      status: "ok";
      feed: ParsedFeed;
      etag?: string;
      lastModified?: string;
    };

function headerIgnoreCase(headers: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower && v.trim()) {
      return v.trim();
    }
  }
  return undefined;
}

const HOST_ERROR_PREFIX = /^plugin network proxy error:\s*/i;

/** Strips host-internal prefixes so network errors read well in the UI. */
export function describeFetchError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const clean = raw.replace(HOST_ERROR_PREFIX, "").trim();
  if (/Zoet host RPC timed out/i.test(clean)) {
    return "The feed took too long to download";
  }
  return clean || "Network request failed";
}

export class PodcastFeedClient {
  private readonly host: HostBridge;

  constructor(host: HostBridge) {
    this.host = host;
  }

  /**
   * Fetches and parses an RSS/Atom podcast feed with conditional HTTP caching
   * (`If-None-Match` / `If-Modified-Since` -> HTTP 304).
   */
  async fetchFeed(
    rawUrl: string,
    cache?: { etag?: string; lastModified?: string },
  ): Promise<FeedFetchResult> {
    const feedUrl = normalizeFeedUrl(rawUrl);
    if (!feedUrl) {
      throw new Error("Enter a valid HTTP or HTTPS RSS feed URL");
    }

    const headers: Record<string, string> = {
      Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5",
      "User-Agent": "ZoetPodcasts/0.1 (+https://github.com/abcdlsj/zoet)",
    };
    if (cache?.etag) {
      headers["If-None-Match"] = cache.etag;
    }
    if (cache?.lastModified) {
      headers["If-Modified-Since"] = cache.lastModified;
    }

    let resp;
    try {
      resp = await this.host.http.fetch({
        url: feedUrl,
        method: "GET",
        headers,
      });
    } catch (err) {
      throw new Error(describeFetchError(err));
    }

    const etag = headerIgnoreCase(resp.headers, "etag") ?? cache?.etag;
    const lastModified = headerIgnoreCase(resp.headers, "last-modified") ?? cache?.lastModified;

    if (resp.status === 304) {
      return { status: "not-modified", etag, lastModified };
    }

    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`Feed request failed (HTTP ${resp.status})`);
    }

    const feed = parsePodcastFeed(resp.body, feedUrl);
    return { status: "ok", feed, etag, lastModified };
  }

  /** Fetches Podcasting 2.0 JSON chapters (`application/json+chapters`). */
  async fetchJsonChapters(chaptersUrl: string): Promise<PodcastChapter[]> {
    try {
      const resp = await this.host.http.fetch({
        url: chaptersUrl,
        method: "GET",
        headers: {
          Accept: "application/json+chapters, application/json;q=0.9",
        },
      });
      if (resp.status < 200 || resp.status >= 300 || !resp.body) {
        return [];
      }
      return parseJsonChapters(resp.body);
    } catch {
      return [];
    }
  }

  /** Searches the public iTunes Podcast directory (no API key required). */
  async searchItunes(term: string, limit = 24): Promise<ItunesSearchResult[]> {
    const clean = term.trim();
    if (!clean) return [];

    const params = new URLSearchParams({
      media: "podcast",
      entity: "podcast",
      limit: String(Math.max(1, Math.min(50, limit))),
      term: clean,
    });

    const resp = await this.host.http.fetch({
      url: `https://itunes.apple.com/search?${params.toString()}`,
      method: "GET",
      headers: { Accept: "application/json" },
    });

    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`iTunes search failed (HTTP ${resp.status})`);
    }

    const data = JSON.parse(resp.body) as {
      results?: Array<{
        collectionId?: number;
        collectionName?: string;
        trackName?: string;
        artistName?: string;
        feedUrl?: string;
        artworkUrl600?: string;
        artworkUrl100?: string;
        primaryGenreName?: string;
        trackCount?: number;
      }>;
    };

    const results: ItunesSearchResult[] = [];
    const seenFeeds = new Set<string>();
    for (const item of data?.results ?? []) {
      const feedUrl = normalizeFeedUrl(item.feedUrl ?? "");
      if (!feedUrl || seenFeeds.has(feedUrl)) continue;
      seenFeeds.add(feedUrl);
      results.push({
        collectionId: item.collectionId ?? results.length + 1,
        title: (item.collectionName || item.trackName || "Untitled Podcast").trim(),
        author: (item.artistName || "").trim(),
        feedUrl,
        artworkUrl: item.artworkUrl600 || item.artworkUrl100 || "",
        genre: item.primaryGenreName || "Podcast",
        episodeCount: item.trackCount ?? 0,
      });
    }
    return results;
  }
}
