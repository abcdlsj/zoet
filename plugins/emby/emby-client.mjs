/**
 * Source-isolated Emby API client and playback session controller built strictly
 * on Zoet's `@zoet/plugin-sdk` (`HostBridge`) contract (`docs/DESIGN.md` chapter 5).
 */

const TICKS_PER_SECOND = 10_000_000;
const STORAGE_CONFIG_KEY = "emby.serverConfig";
const SECRET_TOKEN_KEY = "emby.accessToken";
const AUTH_CLIENT_HEADER =
  'MediaBrowser Client="Zoet", Device="Desktop", DeviceId="zoet-emby-plugin", Version="0.1.0"';

export function ticksToSeconds(ticks) {
  if (!Number.isFinite(ticks) || ticks <= 0) return 0;
  return Math.floor(ticks / TICKS_PER_SECOND);
}

export function secondsToTicks(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.round(seconds * TICKS_PER_SECOND);
}

export function normalizeServerUrl(raw) {
  return String(raw ?? "").trim().replace(/\/+$/, "");
}

/**
 * Extracts intro/outro timeline markers from Emby `Chapters` or `IntroSegments`.
 */
export function extractMarkers(item) {
  const markers = [];
  if (Array.isArray(item.IntroSegments)) {
    for (const seg of item.IntroSegments) {
      if (
        typeof seg.StartSeconds === "number" &&
        typeof seg.EndSeconds === "number" &&
        seg.EndSeconds > seg.StartSeconds
      ) {
        markers.push({
          kind: seg.Kind === "outro" ? "outro" : "intro",
          label: seg.Label ?? "Intro",
          startSeconds: seg.StartSeconds,
          endSeconds: seg.EndSeconds,
        });
      }
    }
  }
  if (markers.length === 0 && Array.isArray(item.Chapters)) {
    for (let i = 0; i < item.Chapters.length; i++) {
      const ch = item.Chapters[i];
      const name = String(ch.Name ?? "").toLowerCase();
      if (name.includes("intro") || name === "op" || name === "opening") {
        const start = ticksToSeconds(ch.StartPositionTicks);
        const nextCh = item.Chapters[i + 1];
        const end = nextCh
          ? ticksToSeconds(nextCh.StartPositionTicks)
          : start + 90;
        if (end > start) {
          markers.push({
            kind: "intro",
            label: ch.Name ?? "Intro",
            startSeconds: start,
            endSeconds: end,
          });
        }
      }
    }
  }
  return markers;
}

export class EmbyPluginController {
  constructor(host) {
    this.host = host;
    this.config = null;
    this.token = null;
    this.activeSession = null;
    this.unsubscribers = [];
  }

  async restoreSession() {
    const [cfg, token] = await Promise.all([
      this.host.storage.get(STORAGE_CONFIG_KEY),
      this.host.secrets.get(SECRET_TOKEN_KEY),
    ]);
    if (cfg && cfg.serverUrl && cfg.userId && token) {
      this.config = cfg;
      this.token = token;
      return true;
    }
    return false;
  }

  async signIn({ serverUrl, username, password, trustSelfSigned = false }) {
    const cleanUrl = normalizeServerUrl(serverUrl);
    if (!cleanUrl) throw new Error("Server URL is required");

    const parsed = new URL(cleanUrl);
    if (trustSelfSigned && parsed.protocol === "https:") {
      await this.host.http.setTrustedOrigin(parsed.origin, true);
    }

    const resp = await this.host.http.fetch({
      url: `${cleanUrl}/Users/AuthenticateByName`,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Emby-Authorization": AUTH_CLIENT_HEADER,
      },
      body: JSON.stringify({ Username: username, Pw: password }),
    });
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`Emby authentication failed (HTTP ${resp.status})`);
    }
    const data = JSON.parse(resp.body);
    const token = data.AccessToken;
    const userId = data.User?.Id;
    if (!token || !userId) {
      throw new Error("Emby authentication response missing AccessToken or User.Id");
    }

    this.config = {
      serverUrl: cleanUrl,
      userId,
      username: data.User?.Name ?? username,
      trustSelfSigned,
    };
    this.token = token;

    await Promise.all([
      this.host.storage.set(STORAGE_CONFIG_KEY, this.config),
      this.host.secrets.set(SECRET_TOKEN_KEY, token),
    ]);
    return this.config;
  }

  async signOut() {
    this.config = null;
    this.token = null;
    this.activeSession = null;
    await Promise.all([
      this.host.storage.delete(STORAGE_CONFIG_KEY),
      this.host.secrets.delete(SECRET_TOKEN_KEY),
    ]);
  }

  authHeaders() {
    if (!this.token) throw new Error("Not authenticated with Emby");
    return {
      "X-Emby-Token": this.token,
      "X-Emby-Authorization": `${AUTH_CLIENT_HEADER}, Token="${this.token}"`,
    };
  }

  async fetchPosterWall() {
    if (!this.config) throw new Error("Not signed in");
    const url =
      `${this.config.serverUrl}/Users/${encodeURIComponent(this.config.userId)}/Items` +
      `?IncludeItemTypes=Series,Movie&Recursive=true&Fields=Overview,UserData,MediaSources,Chapters`;
    const resp = await this.host.http.fetch({
      url,
      method: "GET",
      headers: this.authHeaders(),
    });
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`Failed to load Emby library (HTTP ${resp.status})`);
    }
    const data = JSON.parse(resp.body);
    return (data.Items ?? []).map((item) => this.normalizeItem(item));
  }

  async fetchEpisodes(seriesId) {
    if (!this.config) throw new Error("Not signed in");
    const url =
      `${this.config.serverUrl}/Shows/${encodeURIComponent(seriesId)}/Episodes` +
      `?UserId=${encodeURIComponent(this.config.userId)}&Fields=Overview,UserData,MediaSources,Chapters`;
    const resp = await this.host.http.fetch({
      url,
      method: "GET",
      headers: this.authHeaders(),
    });
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`Failed to load episodes (HTTP ${resp.status})`);
    }
    const data = JSON.parse(resp.body);
    return (data.Items ?? []).map((item) => this.normalizeItem(item));
  }

  normalizeItem(raw) {
    const resumeSeconds = ticksToSeconds(raw.UserData?.PlaybackPositionTicks ?? 0);
    const durationSeconds = ticksToSeconds(raw.RunTimeTicks ?? 0);
    const posterUrl = `${this.config.serverUrl}/Items/${encodeURIComponent(raw.Id)}/Images/Primary`;
    return {
      id: raw.Id,
      type: raw.Type,
      name: raw.Name,
      seriesName: raw.SeriesName ?? null,
      seasonNumber: raw.ParentIndexNumber ?? null,
      episodeNumber: raw.IndexNumber ?? null,
      overview: raw.Overview ?? "",
      resumeSeconds,
      durationSeconds,
      posterUrl,
      mediaSourceId: raw.MediaSources?.[0]?.Id ?? raw.Id,
      externalSubtitles: (raw.ExternalSubtitles ?? []).map((sub) => ({
        title: sub.Title ?? sub.Language ?? "Subtitle",
        language: sub.Language ?? "und",
        url: sub.Url.startsWith("http") ? sub.Url : `${this.config.serverUrl}${sub.Url}`,
      })),
      markers: extractMarkers(raw),
    };
  }

  formatEpisodeCode(item) {
    if (item.seasonNumber != null && item.episodeNumber != null) {
      const s = String(item.seasonNumber).padStart(2, "0");
      const e = String(item.episodeNumber).padStart(2, "0");
      return `S${s}E${e} ${item.name}`;
    }
    return item.name;
  }

  async playItem(item, playlist = [], { resume = true, transcode = false } = {}) {
    if (!this.config || !this.token) throw new Error("Not signed in");
    const index = playlist.findIndex((ep) => ep.id === item.id);
    const sessionId = `emby:${item.id}:${Date.now()}`;
    const streamUrl = transcode
      ? `${this.config.serverUrl}/Videos/${encodeURIComponent(item.id)}/master.m3u8?MediaSourceId=${encodeURIComponent(item.mediaSourceId)}`
      : `${this.config.serverUrl}/Videos/${encodeURIComponent(item.id)}/stream?Static=true&MediaSourceId=${encodeURIComponent(item.mediaSourceId)}`;

    const payload = {
      sessionId,
      source: {
        url: streamUrl,
        headers: {
          "X-Emby-Token": this.token,
        },
      },
      metadata: {
        title: item.seriesName ?? item.name,
        subtitle: item.seriesName ? this.formatEpisodeCode(item) : undefined,
        posterUrl: item.posterUrl,
      },
      startPosition: resume && item.resumeSeconds > 0 ? item.resumeSeconds : 0,
      externalSubtitles: item.externalSubtitles,
      markers: item.markers,
      capabilities: {
        canPrev: index > 0,
        canNext: index >= 0 && index < playlist.length - 1,
      },
    };

    this.activeSession = {
      sessionId,
      item,
      playlist,
      index,
      transcodedFallbackUsed: transcode,
    };

    await this.host.player.play(payload);
    return payload;
  }

  attachLifecycleHandlers(onSessionUpdated) {
    this.detachLifecycleHandlers();

    this.unsubscribers.push(
      this.host.player.on("playback:started", async ({ sessionId }) => {
        if (!this.activeSession || this.activeSession.sessionId !== sessionId) return;
        await this.reportSession("/Sessions/Playing", {
          ItemId: this.activeSession.item.id,
          MediaSourceId: this.activeSession.item.mediaSourceId,
          PlaySessionId: sessionId,
          PositionTicks: secondsToTicks(this.activeSession.item.resumeSeconds),
          IsPaused: false,
        });
        onSessionUpdated?.("started");
      }),
    );

    this.unsubscribers.push(
      this.host.player.on("playback:progress", async (ev) => {
        if (!this.activeSession || this.activeSession.sessionId !== ev.sessionId) return;
        this.activeSession.item.resumeSeconds = Math.floor(ev.positionSeconds);
        await this.reportSession("/Sessions/Playing/Progress", {
          ItemId: this.activeSession.item.id,
          MediaSourceId: this.activeSession.item.mediaSourceId,
          PlaySessionId: ev.sessionId,
          PositionTicks: secondsToTicks(ev.positionSeconds),
          IsPaused: ev.paused,
          VolumeLevel: Math.round(ev.volume),
          AudioStreamIndex: ev.audioTrackId ?? null,
          SubtitleStreamIndex: ev.subtitleTrackId ?? null,
        });
        onSessionUpdated?.("progress");
      }),
    );

    this.unsubscribers.push(
      this.host.player.on("playback:stopped", async (ev) => {
        if (!this.activeSession || this.activeSession.sessionId !== ev.sessionId) return;
        const finished = this.activeSession;
        await this.reportSession("/Sessions/Playing/Stopped", {
          ItemId: finished.item.id,
          MediaSourceId: finished.item.mediaSourceId,
          PlaySessionId: ev.sessionId,
          PositionTicks: secondsToTicks(ev.positionSeconds),
        });
        onSessionUpdated?.("stopped");

        // Auto-play next episode on natural EOF per DESIGN.md §5.3.
        if (
          ev.reason === "eof" &&
          finished.index >= 0 &&
          finished.index + 1 < finished.playlist.length
        ) {
          const nextEp = finished.playlist[finished.index + 1];
          await this.playItem(nextEp, finished.playlist, { resume: false });
        }
      }),
    );

    this.unsubscribers.push(
      this.host.player.on("playback:next", async ({ sessionId }) => {
        if (!this.activeSession || this.activeSession.sessionId !== sessionId) return;
        const { playlist, index } = this.activeSession;
        if (index >= 0 && index + 1 < playlist.length) {
          await this.playItem(playlist[index + 1], playlist, { resume: false });
        }
      }),
    );

    this.unsubscribers.push(
      this.host.player.on("playback:prev", async ({ sessionId }) => {
        if (!this.activeSession || this.activeSession.sessionId !== sessionId) return;
        const { playlist, index } = this.activeSession;
        if (index > 0) {
          await this.playItem(playlist[index - 1], playlist, { resume: false });
        }
      }),
    );

    this.unsubscribers.push(
      this.host.player.on("playback:error", async ({ sessionId }) => {
        if (!this.activeSession || this.activeSession.sessionId !== sessionId) return;
        if (!this.activeSession.transcodedFallbackUsed) {
          const { item, playlist } = this.activeSession;
          await this.playItem(item, playlist, { resume: true, transcode: true });
        }
      }),
    );
  }

  detachLifecycleHandlers() {
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers = [];
  }

  async reportSession(endpoint, payload) {
    if (!this.config || !this.token) return;
    await this.host.http.fetch({
      url: `${this.config.serverUrl}${endpoint}`,
      method: "POST",
      headers: {
        ...this.authHeaders(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
  }
}
