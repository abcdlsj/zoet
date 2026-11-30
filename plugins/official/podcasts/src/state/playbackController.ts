import type { HostBridge, PlaySessionPayload, TimelineMarker } from "@zoet/plugin-sdk";
import type { PodcastChapter, PodcastEpisode, PodcastShow, SleepTimerMode } from "../types.ts";
import type { PodcastStore } from "./podcastStore.ts";

export interface NowPlayingState {
  sessionId: string;
  episode: PodcastEpisode;
  show: PodcastShow;
  positionSeconds: number;
  durationSeconds: number;
  paused: boolean;
  loading: boolean;
  buffering: boolean;
  speed: number;
  chapters: PodcastChapter[];
  sleepTimer: SleepTimerMode;
  error?: string;
}

export class PodcastPlaybackController {
  private readonly host: HostBridge;
  private readonly store: PodcastStore;
  private state: NowPlayingState | null = null;
  private unsubscribers: Array<() => void> = [];
  private listeners = new Set<(state: NowPlayingState | null) => void>();
  private sleepTimeout: ReturnType<typeof setTimeout> | undefined;

  constructor(host: HostBridge, store: PodcastStore) {
    this.host = host;
    this.store = store;
  }

  getState(): NowPlayingState | null {
    return this.state ? { ...this.state } : null;
  }

  onChange(fn: (state: NowPlayingState | null) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    const snap = this.getState();
    for (const fn of this.listeners) fn(snap);
  }

  private clearSleepTimeout(): void {
    if (this.sleepTimeout) {
      clearTimeout(this.sleepTimeout);
      this.sleepTimeout = undefined;
    }
  }

  async playEpisode(
    episode: PodcastEpisode,
    options: { resume?: boolean } = {},
  ): Promise<PlaySessionPayload> {
    const show = this.store.getShow(episode.feedUrl);
    if (!show) {
      throw new Error("Podcast show not found in library");
    }

    // Remove the episode from Up Next once it starts playing so Up Next stays clean.
    await this.store.removeFromQueue(episode.feedUrl, episode.id);

    const saved = this.store.getProgress(episode.feedUrl, episode.id);
    const shouldResume = options.resume ?? true;
    const startPosition =
      shouldResume && saved && !saved.played && saved.positionSeconds > 0
        ? saved.positionSeconds
        : 0;
    const settings = this.store.getSettings();
    const sessionId = `podcast:${episode.feedUrl}:${episode.id}:${Date.now()}`;

    const chapters = episode.chapters;
    const markers: TimelineMarker[] = chapters.map((ch, idx) => ({
      kind: "chapter",
      label: ch.title,
      startSeconds: ch.startSeconds,
      endSeconds:
        chapters[idx + 1]?.startSeconds ??
        Math.max(ch.startSeconds + 1, episode.durationSeconds || ch.startSeconds + 60),
    }));

    const payload: PlaySessionPayload = {
      sessionId,
      source: { url: episode.audioUrl },
      metadata: {
        title: episode.title,
        subtitle: show.title,
        posterUrl: episode.artworkUrl ?? show.artworkUrl,
      },
      startPosition,
      speed: settings.playbackSpeed,
      presentation: "background",
      markers,
      capabilities: {
        canNext: this.store.getQueue().length > 0,
        canPrev: false,
      },
    };

    const prevSleep = this.state?.sleepTimer ?? { kind: "off" as const };
    this.state = {
      sessionId,
      episode,
      show,
      positionSeconds: startPosition,
      durationSeconds: saved?.durationSeconds || episode.durationSeconds || 0,
      paused: false,
      loading: true,
      buffering: true,
      speed: settings.playbackSpeed,
      chapters,
      sleepTimer: prevSleep,
    };
    this.emit();

    await this.host.player.play(payload);

    // Lazily fetch Podcasting 2.0 JSON chapters without delaying audio start.
    if (episode.chapters.length === 0 && episode.chaptersUrl) {
      void this.store.ensureEpisodeChapters(episode.feedUrl, episode.id).then((loaded) => {
        if (loaded.length > 0 && this.state?.sessionId === sessionId) {
          this.state = { ...this.state, chapters: loaded };
          this.emit();
        }
      });
    }

    return payload;
  }

  async togglePause(): Promise<void> {
    if (!this.state) return;
    const nextPaused = !this.state.paused;
    this.state = { ...this.state, paused: nextPaused };
    this.emit();
    await this.host.player.setPaused(nextPaused);
    await this.store.updateProgress(
      this.state.episode.feedUrl,
      this.state.episode.id,
      this.state.positionSeconds,
      this.state.durationSeconds,
    );
  }

  async setPaused(paused: boolean): Promise<void> {
    if (!this.state) return;
    this.state = { ...this.state, paused };
    this.emit();
    await this.host.player.setPaused(paused);
  }

  async seek(seconds: number): Promise<void> {
    if (!this.state) return;
    const max = this.state.durationSeconds > 0 ? this.state.durationSeconds : Number.MAX_SAFE_INTEGER;
    const clamped = Math.max(0, Math.min(max, seconds));
    this.state = { ...this.state, positionSeconds: clamped };
    this.emit();
    await this.host.player.seek(clamped);
    await this.store.updateProgress(
      this.state.episode.feedUrl,
      this.state.episode.id,
      clamped,
      this.state.durationSeconds,
    );
  }

  async skipRelative(deltaSeconds: number): Promise<void> {
    if (!this.state) return;
    const target = Math.max(0, this.state.positionSeconds + deltaSeconds);
    const max = this.state.durationSeconds > 0 ? this.state.durationSeconds : target;
    const clamped = Math.min(max, target);
    this.state = { ...this.state, positionSeconds: clamped };
    this.emit();
    await this.host.player.seekRelative(deltaSeconds);
  }

  async setSpeed(speed: number): Promise<void> {
    const updated = await this.store.updateSettings({ playbackSpeed: speed });
    if (this.state) {
      this.state = { ...this.state, speed: updated.playbackSpeed };
      this.emit();
      await this.host.player.setSpeed(updated.playbackSpeed);
    }
  }

  async playNextInQueue(): Promise<boolean> {
    const current = this.state
      ? { feedUrl: this.state.episode.feedUrl, episodeId: this.state.episode.id }
      : undefined;
    const nextEp = await this.store.popNextFromQueue(current);
    if (!nextEp) return false;
    await this.playEpisode(nextEp, { resume: true });
    return true;
  }

  async stop(): Promise<void> {
    this.clearSleepTimeout();
    if (!this.state) return;
    const cur = this.state;
    await this.store.updateProgress(
      cur.episode.feedUrl,
      cur.episode.id,
      cur.positionSeconds,
      cur.durationSeconds,
    );
    this.state = null;
    this.emit();
    try {
      await this.host.player.stop();
    } catch {
      // Session may already be stopped by the host.
    }
  }

  setSleepTimer(mode: "off" | "endOfEpisode" | number): void {
    this.clearSleepTimeout();
    if (!this.state) return;

    if (mode === "off") {
      this.state = { ...this.state, sleepTimer: { kind: "off" } };
      this.emit();
      return;
    }

    if (mode === "endOfEpisode") {
      this.state = { ...this.state, sleepTimer: { kind: "endOfEpisode" } };
      this.emit();
      return;
    }

    const minutes = Math.max(1, mode);
    const durationMs = minutes * 60_000;
    const endsAt = Date.now() + durationMs;
    this.state = { ...this.state, sleepTimer: { kind: "duration", endsAt } };
    this.emit();

    this.sleepTimeout = setTimeout(() => {
      this.sleepTimeout = undefined;
      if (!this.state) return;
      this.state = { ...this.state, paused: true, sleepTimer: { kind: "off" } };
      this.emit();
      void this.host.player.setPaused(true);
    }, durationMs);
  }

  /** Advances local display clock smoothly between 0.1 Hz host progress ticks. */
  tickLocalClock(deltaRealSeconds: number): void {
    if (!this.state || this.state.paused || this.state.loading || this.state.buffering) return;
    const next = this.state.positionSeconds + deltaRealSeconds * this.state.speed;
    const clamped =
      this.state.durationSeconds > 0 ? Math.min(this.state.durationSeconds, next) : next;
    this.state = { ...this.state, positionSeconds: clamped };
    this.emit();
  }

  attach(): void {
    this.detach();

    this.unsubscribers.push(
      this.host.player.on("playback:started", ({ sessionId }) => {
        if (!this.state || this.state.sessionId !== sessionId) return;
        this.state = {
          ...this.state,
          paused: false,
          loading: false,
          buffering: false,
          error: undefined,
        };
        this.emit();
      }),
    );

    this.unsubscribers.push(
      this.host.player.on("playback:progress", async (ev) => {
        if (!this.state || this.state.sessionId !== ev.sessionId) return;
        const duration =
          ev.durationSeconds > 0 ? ev.durationSeconds : this.state.durationSeconds;
        const buffering = Boolean(ev.buffering);
        this.state = {
          ...this.state,
          positionSeconds: Math.max(0, ev.positionSeconds),
          durationSeconds: duration,
          paused: ev.paused,
          loading: false,
          buffering,
          speed: ev.speed && ev.speed > 0 ? ev.speed : this.state.speed,
        };
        this.emit();
        await this.store.updateProgress(
          this.state.episode.feedUrl,
          this.state.episode.id,
          ev.positionSeconds,
          duration,
        );
      }),
    );

    this.unsubscribers.push(
      this.host.player.on("playback:stopped", async (ev) => {
        if (!this.state || this.state.sessionId !== ev.sessionId) return;
        const finished = this.state;

        if (ev.reason === "eof") {
          await this.store.setPlayed(finished.episode.feedUrl, finished.episode.id, true);
          if (finished.sleepTimer.kind === "endOfEpisode") {
            this.clearSleepTimeout();
            this.state = null;
            this.emit();
            return;
          }
          const advanced = await this.playNextInQueue();
          if (!advanced) {
            this.clearSleepTimeout();
            this.state = null;
            this.emit();
          }
          return;
        }

        await this.store.updateProgress(
          finished.episode.feedUrl,
          finished.episode.id,
          ev.positionSeconds,
          finished.durationSeconds,
        );
        this.clearSleepTimeout();
        this.state = null;
        this.emit();
      }),
    );

    this.unsubscribers.push(
      this.host.player.on("playback:next", async ({ sessionId }) => {
        if (!this.state || this.state.sessionId !== sessionId) return;
        await this.playNextInQueue();
      }),
    );

    this.unsubscribers.push(
      this.host.player.on("playback:error", ({ sessionId, message }) => {
        if (!this.state || this.state.sessionId !== sessionId) return;
        this.state = {
          ...this.state,
          paused: true,
          loading: false,
          buffering: false,
          error: message || "Audio playback failed",
        };
        this.emit();
      }),
    );
  }

  detach(): void {
    this.clearSleepTimeout();
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers = [];
  }
}
