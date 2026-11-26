import type { HostBridge } from "@zoet/plugin-sdk";
import { PodcastFeedClient } from "../api/feedClient.ts";
import { hashFeedUrl } from "../lib/format.ts";
import { exportOpml, normalizeFeedUrl, parseOpml } from "../lib/opml.ts";
import {
  DEFAULT_PODCAST_SETTINGS,
  makeEpisodeKey,
  type EpisodeProgress,
  type PodcastChapter,
  type PodcastEpisode,
  type PodcastSettings,
  type PodcastShow,
  type QueueEntry,
} from "../types.ts";

const STORAGE_SUBSCRIPTIONS_KEY = "podcasts.subscriptions.v1";
const STORAGE_PROGRESS_KEY = "podcasts.progress.v1";
const STORAGE_QUEUE_KEY = "podcasts.queue.v1";
const STORAGE_SETTINGS_KEY = "podcasts.settings.v1";

function episodesKey(feedUrl: string): string {
  return `podcasts.episodes.${hashFeedUrl(feedUrl)}`;
}

export interface RefreshSummary {
  updated: number;
  unchanged: number;
  failed: number;
  newEpisodes: number;
}

export interface OpmlImportSummary {
  added: number;
  skipped: number;
  failed: number;
  errors: string[];
}

export interface PodcastStateSnapshot {
  shows: PodcastShow[];
  episodesByFeed: Record<string, PodcastEpisode[]>;
  progress: Record<string, EpisodeProgress>;
  queue: QueueEntry[];
  settings: PodcastSettings;
}

export class PodcastStore {
  private readonly host: HostBridge;
  private readonly client: PodcastFeedClient;
  private shows: PodcastShow[] = [];
  private episodesByFeed: Record<string, PodcastEpisode[]> = {};
  private progress: Record<string, EpisodeProgress> = {};
  private queue: QueueEntry[] = [];
  private settings: PodcastSettings = { ...DEFAULT_PODCAST_SETTINGS };
  private readonly listeners = new Set<() => void>();

  constructor(host: HostBridge, client?: PodcastFeedClient) {
    this.host = host;
    this.client = client ?? new PodcastFeedClient(host);
  }

  subscribeListener(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emitChange(): void {
    for (const fn of this.listeners) fn();
  }

  snapshot(): PodcastStateSnapshot {
    return {
      shows: [...this.shows],
      episodesByFeed: { ...this.episodesByFeed },
      progress: { ...this.progress },
      queue: [...this.queue],
      settings: { ...this.settings },
    };
  }

  getFeedClient(): PodcastFeedClient {
    return this.client;
  }

  async restore(): Promise<PodcastStateSnapshot> {
    const [storedShows, storedProgress, storedQueue, storedSettings] = await Promise.all([
      this.host.storage.get<PodcastShow[]>(STORAGE_SUBSCRIPTIONS_KEY),
      this.host.storage.get<Record<string, EpisodeProgress>>(STORAGE_PROGRESS_KEY),
      this.host.storage.get<QueueEntry[]>(STORAGE_QUEUE_KEY),
      this.host.storage.get<Partial<PodcastSettings>>(STORAGE_SETTINGS_KEY),
    ]);

    this.shows = Array.isArray(storedShows) ? storedShows : [];
    this.progress = storedProgress && typeof storedProgress === "object" ? storedProgress : {};
    this.queue = Array.isArray(storedQueue) ? storedQueue : [];
    this.settings = {
      playbackSpeed:
        typeof storedSettings?.playbackSpeed === "number" &&
        storedSettings.playbackSpeed >= 0.5 &&
        storedSettings.playbackSpeed <= 3.0
          ? storedSettings.playbackSpeed
          : DEFAULT_PODCAST_SETTINGS.playbackSpeed,
      skipBackSeconds:
        typeof storedSettings?.skipBackSeconds === "number" && storedSettings.skipBackSeconds > 0
          ? storedSettings.skipBackSeconds
          : DEFAULT_PODCAST_SETTINGS.skipBackSeconds,
      skipForwardSeconds:
        typeof storedSettings?.skipForwardSeconds === "number" &&
        storedSettings.skipForwardSeconds > 0
          ? storedSettings.skipForwardSeconds
          : DEFAULT_PODCAST_SETTINGS.skipForwardSeconds,
    };

    const epBuckets = await Promise.all(
      this.shows.map(async (show) => {
        const list = await this.host.storage.get<PodcastEpisode[]>(episodesKey(show.feedUrl));
        return [show.feedUrl, Array.isArray(list) ? list : []] as const;
      }),
    );
    this.episodesByFeed = Object.fromEntries(epBuckets);

    // Prune queue entries whose show/episode no longer exists.
    this.queue = this.queue.filter((entry) => Boolean(this.findEpisode(entry.feedUrl, entry.episodeId)));
    this.emitChange();
    return this.snapshot();
  }

  getShows(): PodcastShow[] {
    return [...this.shows].sort((a, b) => a.title.localeCompare(b.title));
  }

  getShow(feedUrl: string): PodcastShow | undefined {
    const clean = normalizeFeedUrl(feedUrl) || feedUrl;
    return this.shows.find((s) => s.feedUrl === clean);
  }

  getEpisodes(feedUrl: string): PodcastEpisode[] {
    return this.episodesByFeed[feedUrl] ?? [];
  }

  findEpisode(feedUrl: string, episodeId: string): PodcastEpisode | undefined {
    return (this.episodesByFeed[feedUrl] ?? []).find((ep) => ep.id === episodeId);
  }

  getProgress(feedUrl: string, episodeId: string): EpisodeProgress | undefined {
    return this.progress[makeEpisodeKey(feedUrl, episodeId)];
  }

  getQueue(): QueueEntry[] {
    return [...this.queue];
  }

  getQueueEpisodes(): Array<{ entry: QueueEntry; episode: PodcastEpisode; show: PodcastShow }> {
    const out: Array<{ entry: QueueEntry; episode: PodcastEpisode; show: PodcastShow }> = [];
    for (const entry of this.queue) {
      const show = this.getShow(entry.feedUrl);
      const episode = this.findEpisode(entry.feedUrl, entry.episodeId);
      if (show && episode) {
        out.push({ entry, episode, show });
      }
    }
    return out;
  }

  getSettings(): PodcastSettings {
    return { ...this.settings };
  }

  getUnplayedCount(feedUrl: string): number {
    const eps = this.episodesByFeed[feedUrl] ?? [];
    let count = 0;
    for (const ep of eps) {
      const p = this.progress[makeEpisodeKey(feedUrl, ep.id)];
      if (!p?.played) count++;
    }
    return count;
  }

  /** Returns recent episodes across all subscribed shows sorted newest-first. */
  getAllEpisodesSorted(limit = 100): Array<{ episode: PodcastEpisode; show: PodcastShow }> {
    const all: Array<{ episode: PodcastEpisode; show: PodcastShow }> = [];
    for (const show of this.shows) {
      for (const episode of this.episodesByFeed[show.feedUrl] ?? []) {
        all.push({ episode, show });
      }
    }
    all.sort((a, b) => b.episode.publishedAt - a.episode.publishedAt);
    return all.slice(0, limit);
  }

  async subscribe(rawFeedUrl: string): Promise<{ show: PodcastShow; episodes: PodcastEpisode[] }> {
    const feedUrl = normalizeFeedUrl(rawFeedUrl);
    if (!feedUrl) {
      throw new Error("Enter a valid HTTP or HTTPS RSS feed URL");
    }

    const existing = this.shows.find((s) => s.feedUrl === feedUrl);
    if (existing) {
      await this.refreshShow(feedUrl);
      return {
        show: this.getShow(feedUrl) ?? existing,
        episodes: this.getEpisodes(feedUrl),
      };
    }

    const res = await this.client.fetchFeed(feedUrl);
    if (res.status !== "ok") {
      throw new Error("Unable to load podcast feed");
    }

    const now = Date.now();
    const show: PodcastShow = {
      ...res.feed.show,
      feedUrl,
      etag: res.etag,
      lastModified: res.lastModified,
      lastFetchedAt: now,
      subscribedAt: now,
    };

    this.shows = [...this.shows, show];
    this.episodesByFeed[feedUrl] = res.feed.episodes;

    await Promise.all([
      this.host.storage.set(STORAGE_SUBSCRIPTIONS_KEY, this.shows),
      this.host.storage.set(episodesKey(feedUrl), res.feed.episodes),
    ]);
    this.emitChange();
    return { show, episodes: res.feed.episodes };
  }

  async unsubscribe(feedUrl: string): Promise<void> {
    this.shows = this.shows.filter((s) => s.feedUrl !== feedUrl);
    delete this.episodesByFeed[feedUrl];
    this.queue = this.queue.filter((q) => q.feedUrl !== feedUrl);

    await Promise.all([
      this.host.storage.set(STORAGE_SUBSCRIPTIONS_KEY, this.shows),
      this.host.storage.set(STORAGE_QUEUE_KEY, this.queue),
      this.host.storage.delete(episodesKey(feedUrl)),
    ]);
    this.emitChange();
  }

  async refreshShow(
    feedUrl: string,
  ): Promise<{ status: "updated" | "not-modified"; newEpisodes: number }> {
    const show = this.shows.find((s) => s.feedUrl === feedUrl);
    if (!show) {
      throw new Error("Podcast subscription not found");
    }

    const res = await this.client.fetchFeed(feedUrl, {
      etag: show.etag,
      lastModified: show.lastModified,
    });
    const now = Date.now();

    if (res.status === "not-modified") {
      const touched: PodcastShow = {
        ...show,
        etag: res.etag ?? show.etag,
        lastModified: res.lastModified ?? show.lastModified,
        lastFetchedAt: now,
      };
      this.shows = this.shows.map((s) => (s.feedUrl === feedUrl ? touched : s));
      await this.host.storage.set(STORAGE_SUBSCRIPTIONS_KEY, this.shows);
      this.emitChange();
      return { status: "not-modified", newEpisodes: 0 };
    }

    const prevEpisodes = this.episodesByFeed[feedUrl] ?? [];
    const prevMap = new Map(prevEpisodes.map((ep) => [ep.id, ep]));
    let newEpisodes = 0;

    // Preserve previously fetched JSON chapters if the refreshed feed only exposes chaptersUrl.
    const merged = res.feed.episodes.map((ep) => {
      const old = prevMap.get(ep.id);
      if (!old) newEpisodes++;
      if (ep.chapters.length === 0 && old && old.chapters.length > 0) {
        return { ...ep, chapters: old.chapters };
      }
      return ep;
    });

    const updatedShow: PodcastShow = {
      ...show,
      ...res.feed.show,
      feedUrl,
      etag: res.etag,
      lastModified: res.lastModified,
      lastFetchedAt: now,
    };

    this.shows = this.shows.map((s) => (s.feedUrl === feedUrl ? updatedShow : s));
    this.episodesByFeed[feedUrl] = merged;

    await Promise.all([
      this.host.storage.set(STORAGE_SUBSCRIPTIONS_KEY, this.shows),
      this.host.storage.set(episodesKey(feedUrl), merged),
    ]);
    this.emitChange();
    return { status: "updated", newEpisodes };
  }

  async refreshAll(): Promise<RefreshSummary> {
    const summary: RefreshSummary = {
      updated: 0,
      unchanged: 0,
      failed: 0,
      newEpisodes: 0,
    };

    const targets = [...this.shows];
    const concurrency = 4;
    let cursor = 0;

    const worker = async () => {
      while (cursor < targets.length) {
        const show = targets[cursor++];
        try {
          const res = await this.refreshShow(show.feedUrl);
          if (res.status === "updated") {
            summary.updated++;
            summary.newEpisodes += res.newEpisodes;
          } else {
            summary.unchanged++;
          }
        } catch {
          summary.failed++;
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, targets.length) }, () => worker()),
    );
    return summary;
  }

  /** Lazily caches fetched Podcasting 2.0 JSON chapters onto an episode. */
  async ensureEpisodeChapters(feedUrl: string, episodeId: string): Promise<PodcastChapter[]> {
    const ep = this.findEpisode(feedUrl, episodeId);
    if (!ep) return [];
    if (ep.chapters.length > 0 || !ep.chaptersUrl) return ep.chapters;

    const chapters = await this.client.fetchJsonChapters(ep.chaptersUrl);
    if (chapters.length === 0) return [];

    const list = (this.episodesByFeed[feedUrl] ?? []).map((item) =>
      item.id === episodeId ? { ...item, chapters } : item,
    );
    this.episodesByFeed[feedUrl] = list;
    await this.host.storage.set(episodesKey(feedUrl), list);
    this.emitChange();
    return chapters;
  }

  // ---------- Queue Operations ("Up Next") ----------

  isInQueue(feedUrl: string, episodeId: string): boolean {
    return this.queue.some((q) => q.feedUrl === feedUrl && q.episodeId === episodeId);
  }

  async enqueueNext(feedUrl: string, episodeId: string): Promise<void> {
    if (!this.findEpisode(feedUrl, episodeId)) return;
    const filtered = this.queue.filter(
      (q) => !(q.feedUrl === feedUrl && q.episodeId === episodeId),
    );
    this.queue = [{ feedUrl, episodeId }, ...filtered];
    await this.host.storage.set(STORAGE_QUEUE_KEY, this.queue);
    this.emitChange();
  }

  async enqueueLast(feedUrl: string, episodeId: string): Promise<void> {
    if (!this.findEpisode(feedUrl, episodeId)) return;
    const filtered = this.queue.filter(
      (q) => !(q.feedUrl === feedUrl && q.episodeId === episodeId),
    );
    this.queue = [...filtered, { feedUrl, episodeId }];
    await this.host.storage.set(STORAGE_QUEUE_KEY, this.queue);
    this.emitChange();
  }

  async removeFromQueue(feedUrl: string, episodeId: string): Promise<void> {
    const next = this.queue.filter(
      (q) => !(q.feedUrl === feedUrl && q.episodeId === episodeId),
    );
    if (next.length === this.queue.length) return;
    this.queue = next;
    await this.host.storage.set(STORAGE_QUEUE_KEY, this.queue);
    this.emitChange();
  }

  async moveQueueItem(fromIndex: number, toIndex: number): Promise<void> {
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= this.queue.length ||
      toIndex >= this.queue.length ||
      fromIndex === toIndex
    ) {
      return;
    }
    const copy = [...this.queue];
    const [item] = copy.splice(fromIndex, 1);
    copy.splice(toIndex, 0, item);
    this.queue = copy;
    await this.host.storage.set(STORAGE_QUEUE_KEY, this.queue);
    this.emitChange();
  }

  async clearQueue(): Promise<void> {
    if (this.queue.length === 0) return;
    this.queue = [];
    await this.host.storage.set(STORAGE_QUEUE_KEY, this.queue);
    this.emitChange();
  }

  /** Removes and returns the first episode in Up Next (skipping `exclude` if provided). */
  async popNextFromQueue(exclude?: QueueEntry): Promise<PodcastEpisode | null> {
    const idx = this.queue.findIndex(
      (q) => !(exclude && q.feedUrl === exclude.feedUrl && q.episodeId === exclude.episodeId),
    );
    if (idx === -1) return null;
    const [entry] = this.queue.splice(idx, 1);
    await this.host.storage.set(STORAGE_QUEUE_KEY, this.queue);
    this.emitChange();
    return this.findEpisode(entry.feedUrl, entry.episodeId) ?? null;
  }

  // ---------- Progress & Played State ----------

  async updateProgress(
    feedUrl: string,
    episodeId: string,
    positionSeconds: number,
    durationSeconds?: number,
  ): Promise<EpisodeProgress> {
    const key = makeEpisodeKey(feedUrl, episodeId);
    const existing = this.progress[key];
    const ep = this.findEpisode(feedUrl, episodeId);
    const resolvedDuration = Math.max(
      0,
      durationSeconds && durationSeconds > 0
        ? Math.floor(durationSeconds)
        : existing?.durationSeconds || ep?.durationSeconds || 0,
    );
    const pos = Math.max(0, Math.floor(positionSeconds));
    const nearEnd =
      resolvedDuration > 60 &&
      (resolvedDuration - pos <= 15 || pos / resolvedDuration >= 0.97);

    const next: EpisodeProgress = {
      positionSeconds: nearEnd ? 0 : pos,
      durationSeconds: resolvedDuration,
      played: nearEnd ? true : Boolean(existing?.played && pos < 5),
      updatedAt: Date.now(),
    };
    this.progress = { ...this.progress, [key]: next };
    await this.host.storage.set(STORAGE_PROGRESS_KEY, this.progress);
    this.emitChange();
    return next;
  }

  async setPlayed(feedUrl: string, episodeId: string, played: boolean): Promise<void> {
    const key = makeEpisodeKey(feedUrl, episodeId);
    const existing = this.progress[key];
    const ep = this.findEpisode(feedUrl, episodeId);
    const next: EpisodeProgress = {
      positionSeconds: played ? 0 : (existing?.positionSeconds ?? 0),
      durationSeconds: existing?.durationSeconds || ep?.durationSeconds || 0,
      played,
      updatedAt: Date.now(),
    };
    this.progress = { ...this.progress, [key]: next };
    if (played) {
      this.queue = this.queue.filter(
        (q) => !(q.feedUrl === feedUrl && q.episodeId === episodeId),
      );
      await Promise.all([
        this.host.storage.set(STORAGE_PROGRESS_KEY, this.progress),
        this.host.storage.set(STORAGE_QUEUE_KEY, this.queue),
      ]);
    } else {
      await this.host.storage.set(STORAGE_PROGRESS_KEY, this.progress);
    }
    this.emitChange();
  }

  async markAllPlayed(feedUrl: string, played = true): Promise<void> {
    const eps = this.episodesByFeed[feedUrl] ?? [];
    if (eps.length === 0) return;
    const now = Date.now();
    const updated = { ...this.progress };
    for (const ep of eps) {
      const key = makeEpisodeKey(feedUrl, ep.id);
      const existing = updated[key];
      updated[key] = {
        positionSeconds: played ? 0 : (existing?.positionSeconds ?? 0),
        durationSeconds: existing?.durationSeconds || ep.durationSeconds || 0,
        played,
        updatedAt: now,
      };
    }
    this.progress = updated;
    if (played) {
      this.queue = this.queue.filter((q) => q.feedUrl !== feedUrl);
      await Promise.all([
        this.host.storage.set(STORAGE_PROGRESS_KEY, this.progress),
        this.host.storage.set(STORAGE_QUEUE_KEY, this.queue),
      ]);
    } else {
      await this.host.storage.set(STORAGE_PROGRESS_KEY, this.progress);
    }
    this.emitChange();
  }

  // ---------- Settings ----------

  async updateSettings(patch: Partial<PodcastSettings>): Promise<PodcastSettings> {
    this.settings = {
      ...this.settings,
      ...patch,
      playbackSpeed: Math.max(
        0.5,
        Math.min(3.0, patch.playbackSpeed ?? this.settings.playbackSpeed),
      ),
    };
    await this.host.storage.set(STORAGE_SETTINGS_KEY, this.settings);
    this.emitChange();
    return this.getSettings();
  }

  // ---------- OPML Import & Export ----------

  exportOpmlXml(): string {
    return exportOpml(this.getShows());
  }

  async importOpmlXml(xml: string): Promise<OpmlImportSummary> {
    const entries = parseOpml(xml);
    const summary: OpmlImportSummary = { added: 0, skipped: 0, failed: 0, errors: [] };

    const existingUrls = new Set(this.shows.map((s) => s.feedUrl));
    const toImport = entries.filter((entry) => {
      if (existingUrls.has(entry.feedUrl)) {
        summary.skipped++;
        return false;
      }
      return true;
    });

    const concurrency = 4;
    let idx = 0;
    const worker = async () => {
      while (idx < toImport.length) {
        const entry = toImport[idx++];
        try {
          await this.subscribe(entry.feedUrl);
          summary.added++;
        } catch (err) {
          summary.failed++;
          summary.errors.push(
            `${entry.title}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, toImport.length) }, () => worker()),
    );
    return summary;
  }
}
