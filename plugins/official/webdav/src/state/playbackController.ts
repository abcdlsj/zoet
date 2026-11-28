import type { HostBridge, PlaySessionPayload } from "@zoet/plugin-sdk";
import type { WebDavClient } from "../api/client.ts";
import { stripVideoExtension } from "../lib/format.ts";
import { matchExternalSubtitles } from "../lib/subtitles.ts";
import { getBaseName } from "../lib/url.ts";
import { sortWebDavEntries } from "../lib/webdavXml.ts";
import type { SortMode, WebDavEntry, WebDavServerProfile } from "../types.ts";
import type { WebDavStore } from "./store.ts";

export interface ActiveWebDavPlayback {
  sessionId: string;
  server: WebDavServerProfile;
  video: WebDavEntry;
  dirEntries: WebDavEntry[];
  playlist: WebDavEntry[];
  index: number;
  lastSavedAt: number;
  lastDurationSeconds: number;
}

export interface PlaybackCallbacks {
  getAutoPlayNext: () => boolean;
  getSortMode: () => SortMode;
  onHistoryChanged: () => void;
  onError?: (message: string) => void;
}

const PROGRESS_SAVE_INTERVAL_MS = 4_000;

export class WebDavPlaybackController {
  private readonly host: HostBridge;
  private readonly store: WebDavStore;
  private readonly getClient: () => WebDavClient | null;
  private readonly getServer: () => WebDavServerProfile | null;
  private active: ActiveWebDavPlayback | null = null;
  private unsubscribers: Array<() => void> = [];
  private callbacks: PlaybackCallbacks | null = null;

  constructor(
    host: HostBridge,
    store: WebDavStore,
    getClient: () => WebDavClient | null,
    getServer: () => WebDavServerProfile | null,
  ) {
    this.host = host;
    this.store = store;
    this.getClient = getClient;
    this.getServer = getServer;
  }

  getActive(): ActiveWebDavPlayback | null {
    return this.active;
  }

  async playVideo(
    video: WebDavEntry,
    dirEntries: WebDavEntry[],
    options?: { resume?: boolean; startPosition?: number; sortMode?: SortMode },
  ): Promise<PlaySessionPayload> {
    const client = this.getClient();
    const server = this.getServer();
    if (!client || !server) {
      throw new Error("No active WebDAV server");
    }

    const sortMode = options?.sortMode ?? this.callbacks?.getSortMode() ?? "name";
    const videosInDir = sortWebDavEntries(
      dirEntries.filter((entry) => entry.kind === "video"),
      sortMode,
    );
    const playlist =
      videosInDir.some((v) => v.path === video.path) ? videosInDir : [video];
    const index = playlist.findIndex((v) => v.path === video.path);

    const externalSubtitles = matchExternalSubtitles(video, dirEntries);
    const saved = this.store.getProgress(server.id, video.path);
    const startPosition =
      options?.startPosition !== undefined
        ? Math.max(0, options.startPosition)
        : options?.resume === false
          ? 0
          : saved && !saved.completed && saved.positionSeconds > 0
            ? saved.positionSeconds
            : 0;

    const sessionId = `webdav:${server.id}:${video.path}:${Date.now()}`;
    const folderName = getBaseName(video.dirPath);
    const subtitle = folderName ? `${server.name} · ${folderName}` : server.name;
    const headers = client.authHeaders();

    const payload: PlaySessionPayload = {
      sessionId,
      source: {
        url: video.url,
        headers: Object.keys(headers).length > 0 ? headers : undefined,
      },
      metadata: {
        title: stripVideoExtension(video.name),
        subtitle,
      },
      startPosition,
      externalSubtitles: externalSubtitles.length > 0 ? externalSubtitles : undefined,
      capabilities: {
        canPrev: index > 0,
        canNext: index >= 0 && index < playlist.length - 1,
      },
    };

    this.active = {
      sessionId,
      server,
      video,
      dirEntries,
      playlist,
      index,
      lastSavedAt: 0,
      lastDurationSeconds: saved?.durationSeconds ?? 0,
    };

    await this.host.player.play(payload);
    return payload;
  }

  attach(callbacks: PlaybackCallbacks): void {
    this.detach();
    this.callbacks = callbacks;

    this.unsubscribers.push(
      this.host.player.on("playback:progress", async (ev) => {
        if (!this.active || this.active.sessionId !== ev.sessionId) return;
        if (ev.durationSeconds > 0) {
          this.active.lastDurationSeconds = ev.durationSeconds;
        }
        const now = Date.now();
        if (now - this.active.lastSavedAt < PROGRESS_SAVE_INTERVAL_MS) return;
        this.active.lastSavedAt = now;

        await this.store.updateWatchProgress({
          server: this.active.server,
          entry: this.active.video,
          positionSeconds: ev.positionSeconds,
          durationSeconds: ev.durationSeconds || this.active.lastDurationSeconds,
        });
        callbacks.onHistoryChanged();
      }),
    );

    this.unsubscribers.push(
      this.host.player.on("playback:stopped", async (ev) => {
        if (!this.active || this.active.sessionId !== ev.sessionId) return;
        const finished = this.active;
        this.active = null;

        await this.store.updateWatchProgress({
          server: finished.server,
          entry: finished.video,
          positionSeconds: ev.positionSeconds,
          durationSeconds: finished.lastDurationSeconds,
          markCompleted: ev.reason === "eof",
        });
        callbacks.onHistoryChanged();

        if (
          ev.reason === "eof" &&
          callbacks.getAutoPlayNext() &&
          finished.index >= 0 &&
          finished.index + 1 < finished.playlist.length
        ) {
          const nextVideo = finished.playlist[finished.index + 1];
          try {
            await this.playVideo(nextVideo, finished.dirEntries, { resume: false });
          } catch (err) {
            callbacks.onError?.(err instanceof Error ? err.message : String(err));
          }
        }
      }),
    );

    this.unsubscribers.push(
      this.host.player.on("playback:next", async ({ sessionId }) => {
        if (!this.active || this.active.sessionId !== sessionId) return;
        const { playlist, index, dirEntries } = this.active;
        if (index >= 0 && index + 1 < playlist.length) {
          try {
            await this.playVideo(playlist[index + 1], dirEntries, { resume: false });
          } catch (err) {
            callbacks.onError?.(err instanceof Error ? err.message : String(err));
          }
        }
      }),
    );

    this.unsubscribers.push(
      this.host.player.on("playback:prev", async ({ sessionId }) => {
        if (!this.active || this.active.sessionId !== sessionId) return;
        const { playlist, index, dirEntries } = this.active;
        if (index > 0) {
          try {
            await this.playVideo(playlist[index - 1], dirEntries, { resume: false });
          } catch (err) {
            callbacks.onError?.(err instanceof Error ? err.message : String(err));
          }
        }
      }),
    );

    this.unsubscribers.push(
      this.host.player.on("playback:error", ({ sessionId, message }) => {
        if (!this.active || this.active.sessionId !== sessionId) return;
        callbacks.onError?.(message);
      }),
    );
  }

  detach(): void {
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers = [];
    this.callbacks = null;
  }
}
