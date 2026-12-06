/**
 * Zero-dependency TypeScript SDK for Zoet sandboxed plugins (`docs/DESIGN.md` §5.3).
 * Communicates with the Zoet desktop host strictly via typed `postMessage` RPC.
 */

export const ZOET_RPC_NAMESPACE = "zoet.plugin.rpc.v1" as const;

export interface MediaSource {
  url: string;
  headers?: Record<string, string>;
}

export interface MediaMetadata {
  title: string;
  subtitle?: string;
  posterUrl?: string;
}

export interface ExternalSubtitle {
  title: string;
  language: string;
  url: string;
  selected?: boolean;
}

export interface TimelineMarker {
  kind: "intro" | "outro" | "chapter";
  label?: string;
  startSeconds: number;
  endSeconds: number;
}

export interface PlaybackCapabilities {
  canNext?: boolean;
  canPrev?: boolean;
}

export type PlayPresentationMode = "fullscreen" | "background";

export interface PlaySessionPayload {
  sessionId: string;
  source: MediaSource;
  metadata: MediaMetadata;
  startPosition?: number;
  speed?: number;
  /**
   * `"fullscreen"` (default) enters Zoet's Play Mode canvas.
   * `"background"` keeps the plugin view visible while streaming audio-only media
   * through Zoet's `libmpv` pipeline.
   */
  presentation?: PlayPresentationMode;
  /** Optional 1-based audio track index (0 disables audio). */
  audioTrackId?: number;
  /** Optional 1-based embedded subtitle track index (0 or null disables subtitles). */
  subtitleTrackId?: number | null;
  externalSubtitles?: ExternalSubtitle[];
  markers?: TimelineMarker[];
  capabilities?: PlaybackCapabilities;
}

export interface PlaybackProgressEvent {
  sessionId: string;
  positionSeconds: number;
  durationSeconds: number;
  paused: boolean;
  buffering?: boolean;
  volume: number;
  speed?: number;
  audioTrackId?: number | null;
  subtitleTrackId?: number | null;
}

export interface PlaybackStoppedEvent {
  sessionId: string;
  reason: "user" | "eof";
  positionSeconds: number;
}

export interface PlaybackErrorEvent {
  sessionId: string;
  code: string;
  message: string;
}

export interface PlaybackEventMap {
  "playback:started": { sessionId: string };
  "playback:progress": PlaybackProgressEvent;
  "playback:next": { sessionId: string };
  "playback:prev": { sessionId: string };
  "playback:stopped": PlaybackStoppedEvent;
  "playback:error": PlaybackErrorEvent;
}

export type HostHttpResponseType = "text" | "base64";

export interface HostHttpRequest {
  url: string;
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "PROPFIND" | "OPTIONS" | "HEAD";
  headers?: Record<string, string>;
  body?: string;
  responseType?: HostHttpResponseType;
}

export interface HostHttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface HubPreviewItem {
  /** Plugin-scoped opaque id passed back to `hub:open` when the user taps the item. */
  id: string;
  title: string;
  subtitle?: string;
  artworkUrl?: string;
  aspect?: "landscape" | "poster" | "square";
  /** Optional 0..1 playback progress indicator. */
  progress?: number;
  badge?: string;
  actionKind?: "open" | "play";
}

export interface PluginHubSummary {
  statusText?: string;
  sectionTitle?: string;
  items: HubPreviewItem[];
  updatedAt: number;
}

export interface HubOpenEvent {
  itemId: string;
  actionKind?: "open" | "play";
}

export interface PluginSearchItem {
  /** Plugin-scoped opaque id passed back to `hub:open` when the user selects the result. */
  id: string;
  title: string;
  subtitle?: string;
  artworkUrl?: string;
  aspect?: "landscape" | "poster" | "square";
  mediaType?: string;
  year?: string;
  rating?: string;
  actionKind?: "open" | "play";
}

export interface HubSearchEvent {
  requestId: string;
  query: string;
  limit?: number;
}

export interface HubSearchResultPayload {
  requestId: string;
  items: PluginSearchItem[];
  totalCount?: number;
}

export type HubSearchHandler = (
  query: string,
  limit: number,
) => Promise<PluginSearchItem[] | { items: PluginSearchItem[]; totalCount?: number }>;

export interface HostRpcRequestMessage {
  ns: typeof ZOET_RPC_NAMESPACE;
  kind: "request";
  id: number;
  method:
    | "player.play"
    | "player.setPaused"
    | "player.togglePause"
    | "player.seek"
    | "player.seekRelative"
    | "player.setSpeed"
    | "player.stop"
    | "http.fetch"
    | "http.setTrustedOrigin"
    | "http.listTrustedOrigins"
    | "storage.get"
    | "storage.set"
    | "storage.delete"
    | "secrets.get"
    | "secrets.set"
    | "secrets.delete"
    | "hub.publishSummary"
    | "hub.searchResults";
  params?: unknown;
}

export interface HostRpcResponseMessage {
  ns: typeof ZOET_RPC_NAMESPACE;
  kind: "response";
  id: number;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export type PluginLocale = "en" | "zh";

export interface LocaleUpdatePayload {
  locale: PluginLocale;
}

export interface HostRpcEventMessage {
  ns: typeof ZOET_RPC_NAMESPACE;
  kind: "event";
  event: keyof PlaybackEventMap | "theme:update" | "hub:open" | "hub:search" | "locale:update";
  payload: unknown;
}

export type ZoetRpcMessage =
  | HostRpcRequestMessage
  | HostRpcResponseMessage
  | HostRpcEventMessage;

export interface HostPlayerApi {
  play(payload: PlaySessionPayload): Promise<void>;
  setPaused(paused: boolean): Promise<void>;
  togglePause(): Promise<void>;
  seek(seconds: number): Promise<void>;
  seekRelative(deltaSeconds: number): Promise<void>;
  setSpeed(speed: number): Promise<void>;
  stop(): Promise<void>;
  on<K extends keyof PlaybackEventMap>(
    event: K,
    handler: (payload: PlaybackEventMap[K]) => void,
  ): () => void;
}

export interface HostBridge {
  player: HostPlayerApi;
  http: {
    fetch(request: HostHttpRequest): Promise<HostHttpResponse>;
    setTrustedOrigin(origin: string, trusted: boolean): Promise<void>;
    listTrustedOrigins(): Promise<string[]>;
  };
  storage: {
    get<T = unknown>(key: string): Promise<T | null>;
    set(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<void>;
  };
  secrets: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
    delete(key: string): Promise<void>;
  };
  hub: {
    publishSummary(summary: PluginHubSummary): Promise<void>;
    onOpen(handler: (event: HubOpenEvent) => void): () => void;
    onSearch(handler: HubSearchHandler): () => void;
  };
  onThemeChange(handler: (vars: Record<string, string>) => void): () => void;
  onLocaleChange(handler: (locale: PluginLocale) => void): () => void;
  dispose(): void;
}

export interface MessagePortLike {
  postMessage(message: unknown, targetOrigin?: string): void;
}

export interface MessageSourceLike {
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  removeEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
}

export function applyHostThemeVars(vars: Record<string, string>): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  for (const [key, value] of Object.entries(vars)) {
    if (key.startsWith("--")) {
      root.style.setProperty(key, value);
    }
  }
  const platform = vars["--zoet-platform"]?.trim();
  if (platform) {
    root.dataset.platform = platform;
  }
}

/** Minimal shape of a `contextmenu` event, so the helper is testable without a DOM. */
export interface ContextMenuEventLike {
  target: unknown;
  preventDefault(): void;
}

function isEditableTarget(target: unknown): boolean {
  const el = target as {
    closest?: (selector: string) => unknown;
    isContentEditable?: boolean;
  } | null;
  if (!el || typeof el.closest !== "function") return false;
  if (el.isContentEditable) return true;
  return Boolean(
    el.closest(
      'textarea, [contenteditable=""], [contenteditable="true"], input:not([type]), input[type="text"], input[type="search"], input[type="url"], input[type="email"], input[type="password"], input[type="number"], input[type="tel"]',
    ),
  );
}

/**
 * Hides the web view's built-in context menu (Reload, Inspect Element, ...) so
 * the app does not feel like a web page. Text fields keep the system menu for
 * cut / copy / paste. Elements can opt out with `data-native-contextmenu`.
 */
export function handleContextMenu(event: ContextMenuEventLike): void {
  if (isEditableTarget(event.target)) return;
  const el = event.target as { closest?: (selector: string) => unknown } | null;
  if (el && typeof el.closest === "function" && el.closest("[data-native-contextmenu]")) return;
  event.preventDefault();
}

/** Installs {@link handleContextMenu} on a window; returns an uninstall function. */
export function suppressWebContextMenu(
  target: Pick<Window, "addEventListener" | "removeEventListener"> | undefined = typeof window !==
  "undefined"
    ? window
    : undefined,
): () => void {
  if (!target) return () => {};
  const listener = (e: Event) => handleContextMenu(e);
  target.addEventListener("contextmenu", listener);
  return () => target.removeEventListener("contextmenu", listener);
}

/** RPC timeout for `http.fetch`; slightly above the host's 180 s per-request cap. */
export const HTTP_FETCH_RPC_TIMEOUT_MS = 190_000;

/**
 * Creates a sandboxed plugin client speaking Zoet's typed `postMessage` RPC protocol.
 */
export function createZoetHost(options?: {
  parentWindow?: MessagePortLike;
  selfWindow?: MessageSourceLike;
  timeoutMs?: number;
}): HostBridge {
  const parentWin: MessagePortLike | undefined =
    options?.parentWindow ?? (typeof window !== "undefined" ? window.parent : undefined);
  const selfWin: MessageSourceLike | undefined =
    options?.selfWindow ??
    (typeof window !== "undefined" ? (window as unknown as MessageSourceLike) : undefined);
  const timeoutMs = options?.timeoutMs ?? 30_000;
  // The host caps one proxied request at 180 s (large podcast feeds are slow to
  // download), so the RPC must outlive it and let the host report the real error.
  const httpTimeoutMs = Math.max(timeoutMs, HTTP_FETCH_RPC_TIMEOUT_MS);

  let nextId = 1;
  const pending = new Map<
    number,
    {
      resolve: (value: unknown) => void;
      reject: (reason: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  let searchHandler: HubSearchHandler | null = null;

  const handleMessage = (event: { data: unknown }) => {
    const msg = event.data as Partial<ZoetRpcMessage> | null;
    if (!msg || msg.ns !== ZOET_RPC_NAMESPACE) return;

    if (msg.kind === "response" && typeof msg.id === "number") {
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.ok) {
        entry.resolve(msg.result);
      } else {
        entry.reject(new Error(msg.error ?? "Zoet host RPC failed"));
      }
      return;
    }

    if (msg.kind === "event" && typeof msg.event === "string") {
      if (msg.event === "theme:update" && msg.payload && typeof msg.payload === "object") {
        applyHostThemeVars(msg.payload as Record<string, string>);
      }
      if (msg.event === "locale:update" && msg.payload && typeof msg.payload === "object") {
        const raw = (msg.payload as Partial<LocaleUpdatePayload>).locale;
        const normalized: PluginLocale = raw === "zh" ? "zh" : "en";
        if (typeof document !== "undefined") {
          document.documentElement.lang = normalized === "zh" ? "zh-CN" : "en";
        }
        const handlers = listeners.get("locale:update");
        if (handlers) {
          for (const fn of handlers) {
            fn(normalized);
          }
        }
        return;
      }
      if (msg.event === "hub:search" && msg.payload && typeof msg.payload === "object") {
        const req = msg.payload as Partial<HubSearchEvent>;
        const requestId = typeof req.requestId === "string" ? req.requestId : "";
        const query = typeof req.query === "string" ? req.query : "";
        const limit = typeof req.limit === "number" && req.limit > 0 ? req.limit : 16;
        if (!requestId) return;
        const handler = searchHandler;
        if (!handler) {
          void call<void>("hub.searchResults", { requestId, items: [], totalCount: 0 }).catch(
            () => {},
          );
          return;
        }
        void Promise.resolve(handler(query, limit))
          .then((res) => {
            const payload: HubSearchResultPayload = Array.isArray(res)
              ? { requestId, items: res, totalCount: res.length }
              : {
                  requestId,
                  items: res?.items ?? [],
                  totalCount: res?.totalCount ?? res?.items?.length ?? 0,
                };
            return call<void>("hub.searchResults", payload);
          })
          .catch(() => {
            void call<void>("hub.searchResults", { requestId, items: [], totalCount: 0 }).catch(
              () => {},
            );
          });
        return;
      }
      const handlers = listeners.get(msg.event);
      if (handlers) {
        for (const fn of handlers) {
          fn(msg.payload);
        }
      }
    }
  };

  selfWin?.addEventListener("message", handleMessage);
  // Plugin pages run in their own iframe, which the host's listener cannot reach.
  if (!options?.selfWindow) {
    suppressWebContextMenu();
  }

  function call<T>(
    method: HostRpcRequestMessage["method"],
    params?: unknown,
    callTimeoutMs: number = timeoutMs,
  ): Promise<T> {
    if (!parentWin) {
      return Promise.reject(new Error("Zoet host window is unavailable"));
    }
    const id = nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Zoet host RPC timed out (${method})`));
      }, callTimeoutMs);

      pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      });

      const msg: HostRpcRequestMessage = {
        ns: ZOET_RPC_NAMESPACE,
        kind: "request",
        id,
        method,
        params,
      };
      parentWin.postMessage(msg, "*");
    });
  }

  function subscribe(event: string, handler: (payload: unknown) => void): () => void {
    let set = listeners.get(event);
    if (!set) {
      set = new Set();
      listeners.set(event, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
    };
  }

  return {
    player: {
      play: (payload) => call<void>("player.play", payload),
      setPaused: (paused) => call<void>("player.setPaused", { paused }),
      togglePause: () => call<void>("player.togglePause"),
      seek: (seconds) => call<void>("player.seek", { seconds }),
      seekRelative: (deltaSeconds) => call<void>("player.seekRelative", { deltaSeconds }),
      setSpeed: (speed) => call<void>("player.setSpeed", { speed }),
      stop: () => call<void>("player.stop"),
      on: (event, handler) => subscribe(event, handler as (payload: unknown) => void),
    },
    http: {
      fetch: (request) => call<HostHttpResponse>("http.fetch", request, httpTimeoutMs),
      setTrustedOrigin: (origin, trusted) =>
        call<void>("http.setTrustedOrigin", { origin, trusted }),
      listTrustedOrigins: () => call<string[]>("http.listTrustedOrigins"),
    },
    storage: {
      get: <T = unknown>(key: string) => call<T | null>("storage.get", { key }),
      set: (key, value) => call<void>("storage.set", { key, value }),
      delete: (key) => call<void>("storage.delete", { key }),
    },
    secrets: {
      get: (key) => call<string | null>("secrets.get", { key }),
      set: (key, value) => call<void>("secrets.set", { key, value }),
      delete: (key) => call<void>("secrets.delete", { key }),
    },
    hub: {
      publishSummary: (summary) => call<void>("hub.publishSummary", summary),
      onOpen: (handler) => subscribe("hub:open", handler as (payload: unknown) => void),
      onSearch: (handler) => {
        searchHandler = handler;
        return () => {
          if (searchHandler === handler) {
            searchHandler = null;
          }
        };
      },
    },
    onThemeChange: (handler) =>
      subscribe("theme:update", handler as (payload: unknown) => void),
    onLocaleChange: (handler) =>
      subscribe("locale:update", handler as (payload: unknown) => void),
    dispose: () => {
      selfWin?.removeEventListener("message", handleMessage);
      for (const [, entry] of pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error("Zoet plugin SDK disposed"));
      }
      pending.clear();
      listeners.clear();
      searchHandler = null;
    },
  };
}
