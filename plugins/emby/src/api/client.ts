import type { ExternalSubtitle, HostBridge, HostHttpRequest, TimelineMarker } from "@zoet/plugin-sdk";
import type {
  GenreInfo,
  ImageRef,
  LibraryCollectionType,
  LibraryQuery,
  MediaItem,
  MediaLibrary,
  MediaSourceInfo,
  MediaStreamInfo,
  PagedResult,
  PersonInfo,
  PlaybackInfoResult,
  RawEmbyItem,
  RawMediaSource,
  RawMediaStream,
  SearchQuery,
  ServerPublicInfo,
} from "./types.ts";

export const TICKS_PER_SECOND = 10_000_000;
const CLIENT_NAME = "Zoet";
const DEVICE_NAME = "Desktop";
const CLIENT_VERSION = "0.2.0";

const LIST_FIELDS =
  "Overview,ProductionYear,PremiereDate,CommunityRating,OfficialRating,Genres,MediaSources,Chapters,UserData,ImageBlurHashes,ChildCount,ParentId";
const DETAIL_FIELDS =
  "Overview,OriginalTitle,Taglines,ProductionYear,PremiereDate,CommunityRating,CriticRating,OfficialRating,Genres,Studios,People,MediaSources,Chapters,UserData,ImageBlurHashes,ChildCount,ParentId";

const VIDEO_LIBRARY_TYPES = new Set([
  "movies",
  "tvshows",
  "boxsets",
  "homevideos",
  "musicvideos",
  "mixed",
  "",
]);

export class EmbyApiError extends Error {
  public readonly status: number;
  public readonly endpoint: string;

  constructor(message: string, status: number, endpoint: string) {
    super(message);
    this.name = "EmbyApiError";
    this.status = status;
    this.endpoint = endpoint;
  }
}

export function ticksToSeconds(ticks: number | undefined | null): number {
  if (typeof ticks !== "number" || !Number.isFinite(ticks) || ticks <= 0) return 0;
  return Math.floor(ticks / TICKS_PER_SECOND);
}

export function secondsToTicks(seconds: number | undefined | null): number {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.round(seconds * TICKS_PER_SECOND);
}

export function normalizeServerUrl(raw: string): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  return withScheme.replace(/\/+$/, "");
}

export function isVideoLibrary(collectionType: LibraryCollectionType | undefined): boolean {
  const normalized = String(collectionType ?? "").toLowerCase();
  return VIDEO_LIBRARY_TYPES.has(normalized);
}

export function defaultItemTypesForLibrary(
  collectionType: LibraryCollectionType | undefined,
): string[] {
  switch (String(collectionType ?? "").toLowerCase()) {
    case "movies":
      return ["Movie"];
    case "tvshows":
      return ["Series"];
    case "boxsets":
      return ["BoxSet"];
    case "homevideos":
    case "musicvideos":
      return ["Video", "Movie", "MusicVideo"];
    default:
      return ["Movie", "Series", "BoxSet", "Video"];
  }
}

/**
 * Extracts intro/outro timeline markers from:
 * 1. Explicit `IntroSegments` (custom plugins / fixtures)
 * 2. Emby 4.8+ `Chapters` with `MarkerType` (`IntroStart`, `IntroEnd`, `CreditsStart`)
 * 3. Standard chapter title heuristics (`intro`, `op`, `opening`, `outro`, `ed`, `credits`)
 */
export function extractMarkers(raw: RawEmbyItem): TimelineMarker[] {
  const markers: TimelineMarker[] = [];

  if (Array.isArray(raw.IntroSegments)) {
    for (const seg of raw.IntroSegments) {
      if (
        typeof seg.StartSeconds === "number" &&
        typeof seg.EndSeconds === "number" &&
        seg.EndSeconds > seg.StartSeconds
      ) {
        markers.push({
          kind: seg.Kind === "outro" ? "outro" : "intro",
          label: seg.Label ?? (seg.Kind === "outro" ? "Outro" : "Intro"),
          startSeconds: seg.StartSeconds,
          endSeconds: seg.EndSeconds,
        });
      }
    }
  }

  if (markers.length > 0 || !Array.isArray(raw.Chapters) || raw.Chapters.length === 0) {
    return markers;
  }

  const durationSeconds = ticksToSeconds(raw.RunTimeTicks);

  // Pass 1: Emby native MarkerType chapters (IntroStart/IntroEnd/CreditsStart).
  let introStart: number | null = null;
  for (let i = 0; i < raw.Chapters.length; i++) {
    const ch = raw.Chapters[i];
    const markerType = String(ch.MarkerType ?? "").toLowerCase();
    const pos = ticksToSeconds(ch.StartPositionTicks);
    if (markerType === "introstart") {
      introStart = pos;
    } else if (markerType === "introend" && introStart !== null && pos > introStart) {
      markers.push({
        kind: "intro",
        label: "Intro",
        startSeconds: introStart,
        endSeconds: pos,
      });
      introStart = null;
    } else if (markerType === "creditsstart") {
      const nextCh = raw.Chapters[i + 1];
      const end = nextCh
        ? ticksToSeconds(nextCh.StartPositionTicks)
        : durationSeconds > pos
          ? durationSeconds
          : pos + 90;
      if (end > pos) {
        markers.push({
          kind: "outro",
          label: ch.Name || "Credits",
          startSeconds: pos,
          endSeconds: end,
        });
      }
    }
  }
  if (introStart !== null) {
    const end = durationSeconds > introStart ? Math.min(durationSeconds, introStart + 90) : introStart + 90;
    if (end > introStart) {
      markers.push({ kind: "intro", label: "Intro", startSeconds: introStart, endSeconds: end });
    }
  }

  if (markers.length > 0) {
    return markers;
  }

  // Pass 2: Chapter name heuristics.
  for (let i = 0; i < raw.Chapters.length; i++) {
    const ch = raw.Chapters[i];
    const name = String(ch.Name ?? "").trim().toLowerCase();
    const isIntro =
      name.includes("intro") ||
      name === "op" ||
      name.startsWith("op ") ||
      name === "opening" ||
      name.includes("opening theme");
    const isOutro =
      name.includes("outro") ||
      name === "ed" ||
      name.startsWith("ed ") ||
      name === "ending" ||
      name.includes("credits");

    if (!isIntro && !isOutro) continue;
    const start = ticksToSeconds(ch.StartPositionTicks);
    const nextCh = raw.Chapters[i + 1];
    const end = nextCh
      ? ticksToSeconds(nextCh.StartPositionTicks)
      : durationSeconds > start
        ? durationSeconds
        : start + 90;
    if (end > start) {
      markers.push({
        kind: isOutro && !isIntro ? "outro" : "intro",
        label: ch.Name || (isOutro && !isIntro ? "Outro" : "Intro"),
        startSeconds: start,
        endSeconds: end,
      });
    }
  }

  return markers;
}

export function extractExternalSubtitles(
  serverUrl: string,
  token: string,
  itemId: string,
  mediaSources: MediaSourceInfo[],
  legacyExternalSubtitles?: RawEmbyItem["ExternalSubtitles"],
): ExternalSubtitle[] {
  const results: ExternalSubtitle[] = [];
  const seenUrls = new Set<string>();

  const pushUnique = (sub: ExternalSubtitle) => {
    if (!sub.url || seenUrls.has(sub.url)) return;
    seenUrls.add(sub.url);
    results.push(sub);
  };

  const primarySource = mediaSources[0];
  if (primarySource) {
    for (const stream of primarySource.mediaStreams) {
      if (stream.type !== "Subtitle" || !stream.isExternal) continue;
      let url: string;
      if (stream.deliveryUrl) {
        url = resolveServerPath(serverUrl, stream.deliveryUrl);
        url = appendApiKeyIfMissing(url, token);
      } else {
        const ext = sanitizeSubtitleExtension(stream.codec);
        const query = token ? `?api_key=${encodeURIComponent(token)}` : "";
        url =
          `${serverUrl}/Videos/${encodeURIComponent(itemId)}` +
          `/${encodeURIComponent(primarySource.id)}/Subtitles/${stream.index}/Stream.${ext}${query}`;
      }
      pushUnique({
        title: stream.displayTitle || stream.title || stream.language || `Subtitle #${stream.index}`,
        language: stream.language || "und",
        url,
      });
    }
  }

  if (Array.isArray(legacyExternalSubtitles)) {
    for (const sub of legacyExternalSubtitles) {
      if (!sub.Url) continue;
      const url = appendApiKeyIfMissing(resolveServerPath(serverUrl, sub.Url), token);
      pushUnique({
        title: sub.Title || sub.Language || "Subtitle",
        language: sub.Language || "und",
        url,
      });
    }
  }

  return results;
}

function sanitizeSubtitleExtension(codec: string | undefined): string {
  const clean = String(codec ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  if (!clean) return "srt";
  if (clean === "subrip") return "srt";
  if (clean === "webvtt") return "vtt";
  return clean;
}

export function resolveServerPath(serverUrl: string, pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  const rel = pathOrUrl.startsWith("/") ? pathOrUrl : `/${pathOrUrl}`;
  return `${serverUrl}${rel}`;
}

function appendApiKeyIfMissing(url: string, token: string): string {
  if (!token || url.includes("api_key=")) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}api_key=${encodeURIComponent(token)}`;
}

export function buildMediaBrowserAuthHeader(deviceId: string, token?: string): string {
  const base =
    `MediaBrowser Client="${CLIENT_NAME}", Device="${DEVICE_NAME}", ` +
    `DeviceId="${deviceId}", Version="${CLIENT_VERSION}"`;
  return token ? `${base}, Token="${token}"` : base;
}

export interface EmbyClientContext {
  serverUrl: string;
  userId?: string;
  token?: string;
  deviceId: string;
}

export class EmbyApiClient {
  private readonly host: HostBridge;
  private ctx: EmbyClientContext;

  constructor(host: HostBridge, ctx: EmbyClientContext) {
    this.host = host;
    this.ctx = {
      ...ctx,
      serverUrl: normalizeServerUrl(ctx.serverUrl),
    };
  }

  get context(): EmbyClientContext {
    return this.ctx;
  }

  setContext(ctx: EmbyClientContext): void {
    this.ctx = {
      ...ctx,
      serverUrl: normalizeServerUrl(ctx.serverUrl),
    };
  }

  authHeaders(): Record<string, string> {
    const authValue = buildMediaBrowserAuthHeader(this.ctx.deviceId, this.ctx.token);
    const headers: Record<string, string> = {
      "X-Emby-Authorization": authValue,
      Authorization: authValue,
    };
    if (this.ctx.token) {
      headers["X-Emby-Token"] = this.ctx.token;
    }
    return headers;
  }

  private requireUser(): { userId: string; token: string } {
    if (!this.ctx.userId || !this.ctx.token) {
      throw new EmbyApiError("Not signed in to Emby", 401, "");
    }
    return { userId: this.ctx.userId, token: this.ctx.token };
  }

  private async requestJson<T>(
    endpoint: string,
    options: {
      method?: HostHttpRequest["method"];
      body?: unknown;
      requireAuth?: boolean;
    } = {},
  ): Promise<T> {
    const method = options.method ?? "GET";
    if (options.requireAuth !== false) {
      this.requireUser();
    }
    const headers: Record<string, string> = {
      ...this.authHeaders(),
      Accept: "application/json",
    };
    let bodyStr: string | undefined;
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      bodyStr = JSON.stringify(options.body);
    }

    const resp = await this.host.http.fetch({
      url: `${this.ctx.serverUrl}${endpoint}`,
      method,
      headers,
      body: bodyStr,
    });

    if (resp.status < 200 || resp.status >= 300) {
      let detail = `HTTP ${resp.status}`;
      if (resp.status === 401) detail = "Unauthorized (invalid or expired session)";
      else if (resp.status === 403) detail = "Access denied";
      else if (resp.status === 404) detail = "Not found";
      throw new EmbyApiError(`Emby request failed: ${detail}`, resp.status, endpoint);
    }

    if (!resp.body || !resp.body.trim()) {
      return undefined as T;
    }
    return JSON.parse(resp.body) as T;
  }

  async getPublicSystemInfo(): Promise<ServerPublicInfo | null> {
    try {
      const raw = await this.requestJson<{
        Id?: string;
        ServerName?: string;
        Version?: string;
        ProductName?: string;
      }>("/System/Info/Public", { requireAuth: false });
      return {
        id: raw?.Id || "",
        name: raw?.ServerName || "",
        version: raw?.Version,
        productName: raw?.ProductName,
      };
    } catch {
      return null;
    }
  }

  async authenticateByName(
    username: string,
    password: string,
  ): Promise<{ accessToken: string; userId: string; username: string; serverId?: string }> {
    const data = await this.requestJson<{
      AccessToken?: string;
      ServerId?: string;
      User?: { Id?: string; Name?: string };
    }>("/Users/AuthenticateByName", {
      method: "POST",
      body: { Username: username, Pw: password },
      requireAuth: false,
    });

    const accessToken = data?.AccessToken;
    const userId = data?.User?.Id;
    if (!accessToken || !userId) {
      throw new EmbyApiError(
        "Authentication response missing AccessToken or User.Id",
        500,
        "/Users/AuthenticateByName",
      );
    }

    this.ctx = {
      ...this.ctx,
      userId,
      token: accessToken,
    };

    return {
      accessToken,
      userId,
      username: data.User?.Name || username,
      serverId: data.ServerId,
    };
  }

  async verifySession(): Promise<boolean> {
    if (!this.ctx.userId || !this.ctx.token) return false;
    try {
      await this.requestJson(`/Users/${encodeURIComponent(this.ctx.userId)}`);
      return true;
    } catch (err) {
      if (err instanceof EmbyApiError && err.status === 401) return false;
      throw err;
    }
  }

  async logout(): Promise<void> {
    if (!this.ctx.token) return;
    try {
      await this.requestJson("/Sessions/Logout", { method: "POST" });
    } catch {
      // Logout is best-effort; local token is always cleared by the session store.
    }
  }

  async getLibraries(): Promise<MediaLibrary[]> {
    const { userId } = this.requireUser();
    const data = await this.requestJson<{ Items?: RawEmbyItem[] }>(
      `/Users/${encodeURIComponent(userId)}/Views`,
    );
    return (data?.Items ?? []).map((raw) => ({
      id: raw.Id,
      name: raw.Name || "Library",
      collectionType: raw.CollectionType || "mixed",
      image: this.buildImageRef(raw.Id, "Primary", 480, raw.ImageTags?.Primary, raw.ImageBlurHashes),
    }));
  }

  async getResumeItems(limit = 16): Promise<MediaItem[]> {
    const { userId } = this.requireUser();
    const params = new URLSearchParams({
      Limit: String(limit),
      Recursive: "true",
      MediaTypes: "Video",
      Fields: LIST_FIELDS,
      ImageTypeLimit: "1",
      EnableImageTypes: "Primary,Backdrop,Thumb,Logo",
    });
    const data = await this.requestJson<{ Items?: RawEmbyItem[] }>(
      `/Users/${encodeURIComponent(userId)}/Items/Resume?${params.toString()}`,
    );
    return (data?.Items ?? []).map((item) => this.normalizeItem(item));
  }

  async getNextUp(limit = 16): Promise<MediaItem[]> {
    const { userId } = this.requireUser();
    const params = new URLSearchParams({
      UserId: userId,
      Limit: String(limit),
      Fields: LIST_FIELDS,
      ImageTypeLimit: "1",
      EnableImageTypes: "Primary,Backdrop,Thumb,Logo",
    });
    const data = await this.requestJson<{ Items?: RawEmbyItem[] }>(
      `/Shows/NextUp?${params.toString()}`,
    );
    return (data?.Items ?? []).map((item) => this.normalizeItem(item));
  }

  async getLatestItems(parentId: string, limit = 16): Promise<MediaItem[]> {
    const { userId } = this.requireUser();
    const params = new URLSearchParams({
      ParentId: parentId,
      Limit: String(limit),
      Fields: LIST_FIELDS,
      ImageTypeLimit: "1",
      EnableImageTypes: "Primary,Backdrop,Thumb,Logo",
    });
    // Emby/Jellyfin `/Items/Latest` returns a raw JSON array; tolerate `{ Items }` defensively.
    const data = await this.requestJson<RawEmbyItem[] | { Items?: RawEmbyItem[] }>(
      `/Users/${encodeURIComponent(userId)}/Items/Latest?${params.toString()}`,
    );
    const list = Array.isArray(data) ? data : (data?.Items ?? []);
    return list.map((item) => this.normalizeItem(item));
  }

  async getLibraryItems(query: LibraryQuery = {}): Promise<PagedResult<MediaItem>> {
    const { userId } = this.requireUser();
    const params = new URLSearchParams({
      Recursive: "true",
      SortBy: query.sortBy ?? "SortName",
      SortOrder: query.sortOrder ?? "Ascending",
      StartIndex: String(Math.max(0, query.startIndex ?? 0)),
      Limit: String(query.limit ?? 60),
      Fields: LIST_FIELDS,
      ImageTypeLimit: "1",
      EnableImageTypes: "Primary,Backdrop,Thumb,Logo",
    });

    if (query.parentId) {
      params.set("ParentId", query.parentId);
    }
    const types = query.includeItemTypes ?? defaultItemTypesForLibrary(query.collectionType);
    if (types.length > 0) {
      params.set("IncludeItemTypes", types.join(","));
    }

    if (query.filter === "unplayed") params.set("Filters", "IsUnplayed");
    else if (query.filter === "played") params.set("Filters", "IsPlayed");
    else if (query.filter === "favorites") params.set("Filters", "IsFavorite");

    if (query.genre) {
      params.set("Genres", query.genre);
    }

    const data = await this.requestJson<{ Items?: RawEmbyItem[]; TotalRecordCount?: number }>(
      `/Users/${encodeURIComponent(userId)}/Items?${params.toString()}`,
    );
    const items = (data?.Items ?? []).map((item) => this.normalizeItem(item));
    return {
      items,
      totalCount: data?.TotalRecordCount ?? items.length,
    };
  }

  async getCollectionItems(collectionId: string): Promise<MediaItem[]> {
    const { userId } = this.requireUser();
    const params = new URLSearchParams({
      ParentId: collectionId,
      SortBy: "PremiereDate,SortName",
      SortOrder: "Ascending",
      Fields: LIST_FIELDS,
      ImageTypeLimit: "1",
      EnableImageTypes: "Primary,Backdrop,Thumb,Logo",
    });
    const data = await this.requestJson<{ Items?: RawEmbyItem[] }>(
      `/Users/${encodeURIComponent(userId)}/Items?${params.toString()}`,
    );
    return (data?.Items ?? []).map((item) => this.normalizeItem(item));
  }

  async getGenres(parentId?: string): Promise<GenreInfo[]> {
    const { userId } = this.requireUser();
    const params = new URLSearchParams({
      UserId: userId,
      SortBy: "SortName",
      SortOrder: "Ascending",
    });
    if (parentId) params.set("ParentId", parentId);
    try {
      const data = await this.requestJson<{ Items?: Array<{ Id?: string; Name?: string }> }>(
        `/Genres?${params.toString()}`,
      );
      return (data?.Items ?? [])
        .filter((g): g is { Id: string; Name: string } => Boolean(g.Id && g.Name))
        .map((g) => ({ id: g.Id, name: g.Name }));
    } catch {
      return [];
    }
  }

  async getItem(itemId: string): Promise<MediaItem> {
    const { userId } = this.requireUser();
    const params = new URLSearchParams({
      Fields: DETAIL_FIELDS,
      EnableImageTypes: "Primary,Backdrop,Thumb,Logo",
    });
    const raw = await this.requestJson<RawEmbyItem>(
      `/Users/${encodeURIComponent(userId)}/Items/${encodeURIComponent(itemId)}?${params.toString()}`,
    );
    return this.normalizeItem(raw);
  }

  async getSeasons(seriesId: string): Promise<MediaItem[]> {
    const { userId } = this.requireUser();
    const params = new URLSearchParams({
      UserId: userId,
      Fields: "Overview,UserData,ImageBlurHashes",
    });
    const data = await this.requestJson<{ Items?: RawEmbyItem[] }>(
      `/Shows/${encodeURIComponent(seriesId)}/Seasons?${params.toString()}`,
    );
    return (data?.Items ?? []).map((item) => this.normalizeItem(item));
  }

  async getEpisodes(seriesId: string, seasonId?: string): Promise<MediaItem[]> {
    const { userId } = this.requireUser();
    const params = new URLSearchParams({
      UserId: userId,
      Fields: LIST_FIELDS,
      EnableImageTypes: "Primary,Backdrop,Thumb",
    });
    if (seasonId) params.set("SeasonId", seasonId);
    const data = await this.requestJson<{ Items?: RawEmbyItem[] }>(
      `/Shows/${encodeURIComponent(seriesId)}/Episodes?${params.toString()}`,
    );
    return (data?.Items ?? []).map((item) => this.normalizeItem(item));
  }

  async search(query: SearchQuery): Promise<PagedResult<MediaItem>> {
    const { userId } = this.requireUser();
    const term = query.term.trim();
    if (!term) return { items: [], totalCount: 0 };

    const params = new URLSearchParams({
      SearchTerm: term,
      Recursive: "true",
      IncludeItemTypes: (query.includeItemTypes ?? ["Movie", "Series", "Episode", "BoxSet"]).join(
        ",",
      ),
      StartIndex: String(Math.max(0, query.startIndex ?? 0)),
      Limit: String(query.limit ?? 50),
      Fields: LIST_FIELDS,
      ImageTypeLimit: "1",
      EnableImageTypes: "Primary,Backdrop,Thumb,Logo",
    });
    const data = await this.requestJson<{ Items?: RawEmbyItem[]; TotalRecordCount?: number }>(
      `/Users/${encodeURIComponent(userId)}/Items?${params.toString()}`,
    );
    const items = (data?.Items ?? []).map((item) => this.normalizeItem(item));
    return {
      items,
      totalCount: data?.TotalRecordCount ?? items.length,
    };
  }

  async getPlaybackInfo(itemId: string): Promise<PlaybackInfoResult | null> {
    const { userId } = this.requireUser();
    try {
      const data = await this.requestJson<{
        PlaySessionId?: string;
        MediaSources?: RawMediaSource[];
      }>(`/Items/${encodeURIComponent(itemId)}/PlaybackInfo?UserId=${encodeURIComponent(userId)}`, {
        method: "POST",
        body: {
          UserId: userId,
          AutoOpenLiveStream: false,
        },
      });
      return {
        playSessionId: data?.PlaySessionId,
        mediaSources: (data?.MediaSources ?? []).map((ms, idx) => normalizeMediaSource(ms, itemId, idx)),
      };
    } catch {
      return null;
    }
  }

  async setPlayed(itemId: string, played: boolean): Promise<void> {
    const { userId } = this.requireUser();
    const endpoint = `/Users/${encodeURIComponent(userId)}/PlayedItems/${encodeURIComponent(itemId)}`;
    if (played) {
      await this.requestJson(endpoint, { method: "POST" });
      return;
    }
    try {
      await this.requestJson(endpoint, { method: "DELETE" });
    } catch (err) {
      if (err instanceof EmbyApiError && (err.status === 404 || err.status === 405)) {
        await this.requestJson(`${endpoint}/Delete`, { method: "POST" });
        return;
      }
      throw err;
    }
  }

  async setFavorite(itemId: string, favorite: boolean): Promise<void> {
    const { userId } = this.requireUser();
    const endpoint = `/Users/${encodeURIComponent(userId)}/FavoriteItems/${encodeURIComponent(itemId)}`;
    if (favorite) {
      await this.requestJson(endpoint, { method: "POST" });
      return;
    }
    try {
      await this.requestJson(endpoint, { method: "DELETE" });
    } catch (err) {
      if (err instanceof EmbyApiError && (err.status === 404 || err.status === 405)) {
        await this.requestJson(`${endpoint}/Delete`, { method: "POST" });
        return;
      }
      throw err;
    }
  }

  async reportPlaybackStart(payload: Record<string, unknown>): Promise<void> {
    await this.requestJson("/Sessions/Playing", { method: "POST", body: payload });
  }

  async reportPlaybackProgress(payload: Record<string, unknown>): Promise<void> {
    await this.requestJson("/Sessions/Playing/Progress", { method: "POST", body: payload });
  }

  async reportPlaybackStopped(payload: Record<string, unknown>): Promise<void> {
    await this.requestJson("/Sessions/Playing/Stopped", { method: "POST", body: payload });
  }

  buildDirectStreamUrl(itemId: string, source?: MediaSourceInfo): string {
    if (source?.directStreamUrl) {
      return resolveServerPath(this.ctx.serverUrl, source.directStreamUrl);
    }
    const sourceId = source?.id || itemId;
    const container = sanitizeContainer(source?.container);
    const suffix = container ? `stream.${container}` : "stream";
    return `${this.ctx.serverUrl}/Videos/${encodeURIComponent(itemId)}/${suffix}?Static=true&MediaSourceId=${encodeURIComponent(sourceId)}`;
  }

  buildHlsTranscodeUrl(itemId: string, source: MediaSourceInfo | undefined, playSessionId: string): string {
    if (source?.transcodingUrl) {
      return resolveServerPath(this.ctx.serverUrl, source.transcodingUrl);
    }
    const sourceId = source?.id || itemId;
    return (
      `${this.ctx.serverUrl}/Videos/${encodeURIComponent(itemId)}/master.m3u8` +
      `?MediaSourceId=${encodeURIComponent(sourceId)}&PlaySessionId=${encodeURIComponent(playSessionId)}`
    );
  }

  buildImageUrl(
    itemId: string,
    imageType: "Primary" | "Backdrop" | "Thumb" | "Logo",
    maxWidth: number,
    tag?: string,
  ): string {
    const params = new URLSearchParams({
      maxWidth: String(maxWidth),
      quality: "85",
    });
    if (tag) params.set("tag", tag);
    if (this.ctx.token) params.set("api_key", this.ctx.token);
    return `${this.ctx.serverUrl}/Items/${encodeURIComponent(itemId)}/Images/${imageType}?${params.toString()}`;
  }

  private buildImageRef(
    itemId: string,
    imageType: "Primary" | "Backdrop" | "Thumb" | "Logo",
    maxWidth: number,
    tag?: string,
    blurHashes?: Record<string, Record<string, string>>,
  ): ImageRef | undefined {
    if (!itemId) return undefined;
    const url = this.buildImageUrl(itemId, imageType, maxWidth, tag);
    const hashMap = blurHashes?.[imageType];
    const blurHash =
      (tag && hashMap?.[tag]) || (hashMap ? Object.values(hashMap)[0] : undefined);
    return { url, blurHash };
  }

  normalizeItem(raw: RawEmbyItem): MediaItem {
    const durationSeconds = ticksToSeconds(raw.RunTimeTicks);
    const resumeSeconds = ticksToSeconds(raw.UserData?.PlaybackPositionTicks);
    const playedPercentage =
      typeof raw.UserData?.PlayedPercentage === "number"
        ? Math.max(0, Math.min(100, raw.UserData.PlayedPercentage))
        : durationSeconds > 0 && resumeSeconds > 0
          ? Math.min(100, (resumeSeconds / durationSeconds) * 100)
          : 0;

    const mediaSources = (raw.MediaSources ?? []).map((ms, idx) =>
      normalizeMediaSource(ms, raw.Id, idx),
    );
    const externalSubtitles = extractExternalSubtitles(
      this.ctx.serverUrl,
      this.ctx.token ?? "",
      raw.Id,
      mediaSources,
      raw.ExternalSubtitles,
    );

    const poster = this.resolvePosterImage(raw);
    const landscape = this.resolveLandscapeImage(raw);
    const backdrop = this.resolveBackdropImage(raw);
    const logo = this.resolveLogoImage(raw);

    const people: PersonInfo[] = (raw.People ?? [])
      .filter((p): p is Required<Pick<typeof p, "Name">> & typeof p => Boolean(p.Name))
      .slice(0, 20)
      .map((p, i) => ({
        id: p.Id || `${raw.Id}-person-${i}`,
        name: p.Name,
        role: p.Role,
        type: p.Type || "Actor",
        image:
          p.Id && p.PrimaryImageTag
            ? this.buildImageRef(p.Id, "Primary", 240, p.PrimaryImageTag)
            : undefined,
      }));

    return {
      id: raw.Id,
      type: raw.Type || "Video",
      name: raw.Name || "Untitled",
      originalTitle: raw.OriginalTitle,
      overview: raw.Overview || "",
      tagline: raw.Taglines?.[0],
      productionYear: raw.ProductionYear,
      premiereDate: raw.PremiereDate,
      officialRating: raw.OfficialRating,
      communityRating: raw.CommunityRating,
      criticRating: raw.CriticRating,
      genres: raw.Genres ?? [],
      studios: (raw.Studios ?? []).map((s) => s.Name).filter((n): n is string => Boolean(n)),
      people,
      seriesId: raw.SeriesId,
      seriesName: raw.SeriesName,
      seasonId: raw.SeasonId,
      seasonName: raw.SeasonName,
      seasonNumber: raw.ParentIndexNumber,
      episodeNumber: raw.IndexNumber,
      childCount: raw.ChildCount,
      durationSeconds,
      resumeSeconds,
      played: Boolean(raw.UserData?.Played),
      playedPercentage,
      isFavorite: Boolean(raw.UserData?.IsFavorite),
      unplayedItemCount: raw.UserData?.UnplayedItemCount,
      poster,
      landscape,
      backdrop,
      logo,
      mediaSources,
      externalSubtitles,
      markers: extractMarkers(raw),
    };
  }

  private resolvePosterImage(raw: RawEmbyItem): ImageRef | undefined {
    if (raw.ImageTags?.Primary) {
      return this.buildImageRef(raw.Id, "Primary", 420, raw.ImageTags.Primary, raw.ImageBlurHashes);
    }
    if (raw.SeriesId && raw.SeriesPrimaryImageTag) {
      return this.buildImageRef(raw.SeriesId, "Primary", 420, raw.SeriesPrimaryImageTag);
    }
    if (raw.BackdropImageTags?.[0]) {
      return this.buildImageRef(raw.Id, "Backdrop", 640, raw.BackdropImageTags[0], raw.ImageBlurHashes);
    }
    // Fall back to direct Primary endpoint (supports minimal servers omitting ImageTags).
    return this.buildImageRef(raw.Id, "Primary", 420, undefined, raw.ImageBlurHashes);
  }

  private resolveLandscapeImage(raw: RawEmbyItem): ImageRef | undefined {
    if (raw.ImageTags?.Thumb) {
      return this.buildImageRef(raw.Id, "Thumb", 640, raw.ImageTags.Thumb, raw.ImageBlurHashes);
    }
    if (raw.Type === "Episode" && raw.ImageTags?.Primary) {
      return this.buildImageRef(raw.Id, "Primary", 640, raw.ImageTags.Primary, raw.ImageBlurHashes);
    }
    if (raw.BackdropImageTags?.[0]) {
      return this.buildImageRef(raw.Id, "Backdrop", 640, raw.BackdropImageTags[0], raw.ImageBlurHashes);
    }
    if (raw.ParentThumbItemId && raw.ParentThumbImageTag) {
      return this.buildImageRef(raw.ParentThumbItemId, "Thumb", 640, raw.ParentThumbImageTag);
    }
    if (raw.ParentBackdropItemId && raw.ParentBackdropImageTags?.[0]) {
      return this.buildImageRef(
        raw.ParentBackdropItemId,
        "Backdrop",
        640,
        raw.ParentBackdropImageTags[0],
      );
    }
    return this.resolvePosterImage(raw);
  }

  private resolveBackdropImage(raw: RawEmbyItem): ImageRef | undefined {
    if (raw.BackdropImageTags?.[0]) {
      return this.buildImageRef(raw.Id, "Backdrop", 1440, raw.BackdropImageTags[0], raw.ImageBlurHashes);
    }
    if (raw.ParentBackdropItemId && raw.ParentBackdropImageTags?.[0]) {
      return this.buildImageRef(
        raw.ParentBackdropItemId,
        "Backdrop",
        1440,
        raw.ParentBackdropImageTags[0],
      );
    }
    if (raw.ImageTags?.Thumb) {
      return this.buildImageRef(raw.Id, "Thumb", 1280, raw.ImageTags.Thumb, raw.ImageBlurHashes);
    }
    return this.resolvePosterImage(raw);
  }

  private resolveLogoImage(raw: RawEmbyItem): ImageRef | undefined {
    if (raw.ImageTags?.Logo) {
      return this.buildImageRef(raw.Id, "Logo", 600, raw.ImageTags.Logo);
    }
    if (raw.ParentLogoItemId && raw.ParentLogoImageTag) {
      return this.buildImageRef(raw.ParentLogoItemId, "Logo", 600, raw.ParentLogoImageTag);
    }
    return undefined;
  }
}

function normalizeMediaSource(raw: RawMediaSource, fallbackId: string, index: number): MediaSourceInfo {
  const streams: MediaStreamInfo[] = (raw.MediaStreams ?? []).map((s: RawMediaStream, i) => ({
    type: s.Type || "Unknown",
    index: typeof s.Index === "number" ? s.Index : i,
    codec: s.Codec,
    language: s.Language,
    title: s.Title,
    displayTitle: s.DisplayTitle,
    isExternal: Boolean(s.IsExternal),
    isDefault: Boolean(s.IsDefault),
    deliveryUrl: s.DeliveryUrl,
    width: s.Width,
    height: s.Height,
    channels: s.Channels,
    videoRange: s.VideoRangeType || s.VideoRange,
  }));

  return {
    id: raw.Id || fallbackId,
    name: raw.Name || (raw.Container ? `Source ${index + 1} (${raw.Container.toUpperCase()})` : `Source ${index + 1}`),
    container: raw.Container,
    protocol: raw.Protocol,
    sizeBytes: raw.Size,
    bitrate: raw.Bitrate,
    directStreamUrl: raw.DirectStreamUrl,
    transcodingUrl: raw.TranscodingUrl,
    supportsDirectPlay: raw.SupportsDirectPlay,
    supportsDirectStream: raw.SupportsDirectStream,
    mediaStreams: streams,
  };
}

function sanitizeContainer(container: string | undefined): string {
  if (!container) return "";
  // Emby sometimes returns comma-separated containers like "mkv,mp4".
  const first = container.split(",")[0]?.trim().toLowerCase() ?? "";
  return /^[a-z0-9]{2,5}$/.test(first) ? first : "";
}
