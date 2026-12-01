import type { HostBridge, PlaySessionPayload } from "@zoet/plugin-sdk";
import {
  EmbyApiClient,
  isAppleNativeContainer,
  resolveTrackSelection,
  secondsToTicks,
  selectPreferredMediaSource,
} from "../api/client.ts";
import type { MediaItem, MediaSourceInfo } from "../api/types.ts";
import { formatEpisodeCode } from "../lib/format.ts";

export interface PlayOptions {
  resume?: boolean;
  transcode?: boolean;
  preferAppleNative?: boolean;
  maxBitrate?: number;
  mediaSourceId?: string;
  audioStreamIndex?: number;
  subtitleStreamIndex?: number | null;
}

export interface ActivePlaybackState {
  sessionId: string;
  item: MediaItem;
  mediaSource: MediaSourceInfo | undefined;
  playlist: MediaItem[];
  index: number;
  transcodedFallbackUsed: boolean;
  preferAppleNative: boolean;
  maxBitrate?: number;
  audioStreamIndex?: number;
  subtitleStreamIndex?: number;
  lastReportedPosition: number;
}

export interface PlaybackLifecycleCallbacks {
  onProgress?: (itemId: string, positionSeconds: number) => void;
  onStopped?: (itemId: string, positionSeconds: number, reason: "user" | "eof") => void;
  getAutoPlayNext?: () => boolean;
}

export class EmbyPlaybackController {
  private readonly host: HostBridge;
  private readonly getApi: () => EmbyApiClient | null;
  private active: ActivePlaybackState | null = null;
  private unsubscribers: Array<() => void> = [];

  constructor(host: HostBridge, getApi: () => EmbyApiClient | null) {
    this.host = host;
    this.getApi = getApi;
  }

  getActivePlayback(): ActivePlaybackState | null {
    return this.active;
  }

  async playItem(
    item: MediaItem,
    playlist: MediaItem[] = [],
    options: PlayOptions = {},
  ): Promise<PlaySessionPayload> {
    const api = this.getApi();
    if (!api) throw new Error("Not signed in to Emby");

    const resume = options.resume ?? true;
    const preferAppleNative = options.preferAppleNative ?? false;

    // Fetch authoritative PlaybackInfo for direct/transcode URLs and PlaySessionId,
    // falling back gracefully to item MediaSources when unavailable.
    const playbackInfo = await api.getPlaybackInfo(item.id, {
      iosProfile: preferAppleNative,
      maxBitrate: options.maxBitrate,
    });
    const sources =
      playbackInfo && playbackInfo.mediaSources.length > 0
        ? playbackInfo.mediaSources
        : item.mediaSources;

    const chosenSource = selectPreferredMediaSource(sources, {
      mediaSourceId: options.mediaSourceId,
      preferAppleNative,
    });

    const iosNeedsHls =
      preferAppleNative &&
      Boolean(chosenSource?.container) &&
      !isAppleNativeContainer(chosenSource?.container);
    const transcode = options.transcode ?? iosNeedsHls;

    const playSessionId = playbackInfo?.playSessionId || `emby:${item.id}:${Date.now()}`;
    const resolvedTracks = resolveTrackSelection(
      api.context.serverUrl,
      api.context.token ?? "",
      item.id,
      chosenSource,
      item.externalSubtitles,
      {
        audioStreamIndex: options.audioStreamIndex,
        subtitleStreamIndex: options.subtitleStreamIndex,
      },
    );

    const streamUrl = transcode
      ? api.buildHlsTranscodeUrl(item.id, chosenSource, playSessionId, {
          maxBitrate: options.maxBitrate,
          audioStreamIndex: resolvedTracks.audioStreamIndex,
          subtitleStreamIndex: resolvedTracks.subtitleStreamIndex,
          includeApiKey: preferAppleNative,
        })
      : api.buildDirectStreamUrl(item.id, chosenSource);

    const effectivePlaylist = playlist.length > 0 ? playlist : [item];
    const index = effectivePlaylist.findIndex((entry) => entry.id === item.id);

    const subtitleText = item.seriesName
      ? formatEpisodeCode(item, true)
      : item.productionYear
        ? String(item.productionYear)
        : undefined;

    const payload: PlaySessionPayload = {
      sessionId: playSessionId,
      source: {
        url: streamUrl,
        headers: api.authHeaders(),
      },
      metadata: {
        title: item.seriesName ?? item.name,
        subtitle: subtitleText,
        posterUrl: item.poster?.url ?? item.landscape?.url,
      },
      startPosition: resume && item.resumeSeconds > 0 ? item.resumeSeconds : 0,
      audioTrackId: resolvedTracks.audioTrackId,
      subtitleTrackId: resolvedTracks.subtitleTrackId,
      externalSubtitles: resolvedTracks.externalSubtitles,
      markers: item.markers,
      capabilities: {
        canPrev: index > 0,
        canNext: index >= 0 && index < effectivePlaylist.length - 1,
      },
    };

    this.active = {
      sessionId: playSessionId,
      item: { ...item },
      mediaSource: chosenSource,
      playlist: effectivePlaylist,
      index,
      transcodedFallbackUsed: transcode,
      preferAppleNative,
      maxBitrate: options.maxBitrate,
      audioStreamIndex: resolvedTracks.audioStreamIndex,
      subtitleStreamIndex: resolvedTracks.subtitleStreamIndex,
      lastReportedPosition: payload.startPosition ?? 0,
    };

    await this.host.player.play(payload);
    return payload;
  }

  attach(callbacks: PlaybackLifecycleCallbacks = {}): void {
    this.detach();

    this.unsubscribers.push(
      this.host.player.on("playback:started", async ({ sessionId }) => {
        if (!this.active || this.active.sessionId !== sessionId) return;
        const api = this.getApi();
        if (!api) return;
        try {
          await api.reportPlaybackStart({
            ItemId: this.active.item.id,
            MediaSourceId: this.active.mediaSource?.id ?? this.active.item.id,
            PlaySessionId: sessionId,
            PositionTicks: secondsToTicks(this.active.lastReportedPosition),
            IsPaused: false,
            CanSeek: true,
            PlayMethod: this.active.transcodedFallbackUsed ? "Transcode" : "DirectStream",
            AudioStreamIndex: this.active.audioStreamIndex ?? null,
            SubtitleStreamIndex: this.active.subtitleStreamIndex ?? null,
          });
        } catch {
          // Best-effort reporting should never disrupt playback.
        }
      }),
    );

    this.unsubscribers.push(
      this.host.player.on("playback:progress", async (ev) => {
        if (!this.active || this.active.sessionId !== ev.sessionId) return;
        this.active.lastReportedPosition = Math.max(0, ev.positionSeconds);
        this.active.item.resumeSeconds = Math.floor(ev.positionSeconds);
        callbacks.onProgress?.(this.active.item.id, ev.positionSeconds);

        const api = this.getApi();
        if (!api) return;
        try {
          await api.reportPlaybackProgress({
            ItemId: this.active.item.id,
            MediaSourceId: this.active.mediaSource?.id ?? this.active.item.id,
            PlaySessionId: ev.sessionId,
            PositionTicks: secondsToTicks(ev.positionSeconds),
            IsPaused: ev.paused,
            CanSeek: true,
            PlayMethod: this.active.transcodedFallbackUsed ? "Transcode" : "DirectStream",
            VolumeLevel: Math.round(ev.volume),
            AudioStreamIndex: ev.audioTrackId ?? null,
            SubtitleStreamIndex: ev.subtitleTrackId ?? null,
          });
        } catch {
          // Best-effort progress report.
        }
      }),
    );

    this.unsubscribers.push(
      this.host.player.on("playback:stopped", async (ev) => {
        if (!this.active || this.active.sessionId !== ev.sessionId) return;
        const finished = this.active;
        this.active = null;

        const api = this.getApi();
        if (api) {
          try {
            await api.reportPlaybackStopped({
              ItemId: finished.item.id,
              MediaSourceId: finished.mediaSource?.id ?? finished.item.id,
              PlaySessionId: ev.sessionId,
              PositionTicks: secondsToTicks(ev.positionSeconds),
            });
          } catch {
            // Best-effort stop report.
          }
        }

        callbacks.onStopped?.(finished.item.id, ev.positionSeconds, ev.reason);

        const autoPlayNext = callbacks.getAutoPlayNext ? callbacks.getAutoPlayNext() : true;
        if (
          ev.reason === "eof" &&
          autoPlayNext &&
          finished.index >= 0 &&
          finished.index + 1 < finished.playlist.length
        ) {
          const nextItem = finished.playlist[finished.index + 1];
          await this.playItem(nextItem, finished.playlist, {
            resume: false,
            preferAppleNative: finished.preferAppleNative,
            maxBitrate: finished.maxBitrate,
          });
        }
      }),
    );

    this.unsubscribers.push(
      this.host.player.on("playback:next", async ({ sessionId }) => {
        if (!this.active || this.active.sessionId !== sessionId) return;
        const { playlist, index, preferAppleNative, maxBitrate } = this.active;
        if (index >= 0 && index + 1 < playlist.length) {
          await this.playItem(playlist[index + 1], playlist, {
            resume: false,
            preferAppleNative,
            maxBitrate,
          });
        }
      }),
    );

    this.unsubscribers.push(
      this.host.player.on("playback:prev", async ({ sessionId }) => {
        if (!this.active || this.active.sessionId !== sessionId) return;
        const { playlist, index, preferAppleNative, maxBitrate } = this.active;
        if (index > 0) {
          await this.playItem(playlist[index - 1], playlist, {
            resume: false,
            preferAppleNative,
            maxBitrate,
          });
        }
      }),
    );

    this.unsubscribers.push(
      this.host.player.on("playback:error", async ({ sessionId }) => {
        if (!this.active || this.active.sessionId !== sessionId) return;
        if (this.active.transcodedFallbackUsed) return;
        const {
          item,
          playlist,
          mediaSource,
          lastReportedPosition,
          preferAppleNative,
          maxBitrate,
          audioStreamIndex,
          subtitleStreamIndex,
        } = this.active;
        await this.playItem(
          { ...item, resumeSeconds: Math.floor(lastReportedPosition) },
          playlist,
          {
            resume: lastReportedPosition > 0,
            transcode: true,
            preferAppleNative,
            maxBitrate,
            mediaSourceId: mediaSource?.id,
            audioStreamIndex,
            subtitleStreamIndex,
          },
        );
      }),
    );
  }

  detach(): void {
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers = [];
  }
}
