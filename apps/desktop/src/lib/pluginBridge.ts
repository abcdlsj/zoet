import {
  ZOET_RPC_NAMESPACE,
  type HostHttpRequest,
  type HostRpcEventMessage,
  type HostRpcRequestMessage,
  type HostRpcResponseMessage,
  type HubOpenEvent,
  type HubSearchResultPayload,
  type PlaybackEventMap,
  type PluginHubSummary,
  type PluginLocale,
  type PluginSearchItem,
  type PlaySessionPayload,
} from "@zoet/plugin-sdk";
import { currentLocale } from "./i18n";
import * as ipc from "./ipc";

export interface PluginBridgeCallbacks {
  onPluginPlay: (pluginId: string, payload: PlaySessionPayload) => Promise<void>;
  onPluginSetPaused?: (pluginId: string, paused: boolean) => Promise<void>;
  onPluginTogglePause?: (pluginId: string) => Promise<void>;
  onPluginSeek?: (pluginId: string, seconds: number) => Promise<void>;
  onPluginSeekRelative?: (pluginId: string, deltaSeconds: number) => Promise<void>;
  onPluginSetSpeed?: (pluginId: string, speed: number) => Promise<void>;
  onPluginStop?: (pluginId: string) => Promise<void>;
  onPluginHubSummary?: (pluginId: string, summary: PluginHubSummary) => void;
}

function resolvePluginBackground(
  root: HTMLElement,
  style: CSSStyleDeclaration,
): string {
  const rgb = style.getPropertyValue("--browse-bg-rgb").trim();
  const opacityRaw = style.getPropertyValue("--window-opacity").trim();
  const opacity = opacityRaw ? Number(opacityRaw) : Number.NaN;
  const isOpaque =
    root.dataset.windowOpaque === "true" || (Number.isFinite(opacity) && opacity >= 1);

  // When the window is translucent, let `.browse-root` own the single translucent backdrop
  // so plugins never stack multiple semi-transparent fills on top of each other.
  if (!isOpaque && Number.isFinite(opacity) && opacity < 1) {
    return "transparent";
  }
  if (rgb) {
    return `rgb(${rgb})`;
  }
  return style.getPropertyValue("--browse-bg").trim() || "#000000";
}

/**
 * Reads semantic Browse Mode CSS variables from the host document so sandboxed
 * plugins inherit Zoet's minimalist theme automatically (`docs/DESIGN.md` §6.3).
 */
export function collectHostThemeVars(): Record<string, string> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return {};
  }
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const pick = (name: string) => style.getPropertyValue(name).trim();
  const isIos = root.dataset.platform === "ios";

  if (isIos) {
    return {
      "--zoet-bg": "#000000",
      "--zoet-surface": "#1c1c1e",
      "--zoet-surface-hover": "#2c2c2e",
      "--zoet-border": "rgba(255, 255, 255, 0.10)",
      "--zoet-text": "#ffffff",
      "--zoet-text-secondary": "rgba(235, 235, 245, 0.62)",
      "--zoet-accent": "#f5f5f7",
      "--zoet-accent-fg": "#111114",
      "--zoet-font-sans": pick("--font-sans"),
      "--zoet-font-mono": pick("--font-mono"),
      "--zoet-radius-card": "16px",
      "--zoet-radius-btn": "10px",
      "--zoet-platform": "ios",
      "--zoet-safe-top": pick("--safe-top") || "0px",
      "--zoet-safe-bottom": pick("--safe-bottom") || "0px",
      "--zoet-safe-left": pick("--safe-left") || "0px",
      "--zoet-safe-right": pick("--safe-right") || "0px",
    };
  }

  return {
    "--zoet-bg": resolvePluginBackground(root, style),
    "--zoet-surface": pick("--browse-surface") || "rgba(255, 255, 255, 0.045)",
    "--zoet-surface-hover": pick("--browse-surface-hover") || "rgba(255, 255, 255, 0.09)",
    "--zoet-border": pick("--browse-border") || "rgba(255, 255, 255, 0.085)",
    "--zoet-text": pick("--browse-text") || "#ffffff",
    "--zoet-text-secondary": pick("--browse-text-secondary") || "rgba(255, 255, 255, 0.64)",
    "--zoet-accent": pick("--browse-accent") || "#ffffff",
    "--zoet-accent-fg": pick("--browse-accent-fg") || "#000000",
    "--zoet-font-sans": pick("--font-sans"),
    "--zoet-font-mono": pick("--font-mono"),
    "--zoet-radius-card": "12px",
    "--zoet-radius-btn": "999px",
    "--zoet-platform": root.dataset.platform || "desktop",
    "--zoet-safe-top": pick("--safe-top") || "0px",
    "--zoet-safe-bottom": pick("--safe-bottom") || "0px",
    "--zoet-safe-left": pick("--safe-left") || "0px",
    "--zoet-safe-right": pick("--safe-right") || "0px",
  };
}

/**
 * Host-side `postMessage` RPC router binding sandboxed plugin iframes to Rust
 * `plugin-runtime` commands without exposing Tauri internals to untrusted code.
 */
export class PluginHostBridge {
  private readonly iframes = new Map<string, HTMLIFrameElement>();
  private readonly pendingSearches = new Map<
    string,
    {
      resolve: (items: PluginSearchItem[]) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private searchSeq = 1;
  private readonly onMessageBound: (event: MessageEvent) => void;
  private locale: PluginLocale = currentLocale();

  constructor(private readonly callbacks: PluginBridgeCallbacks) {
    this.onMessageBound = (event) => {
      void this.handleMessage(event);
    };
    window.addEventListener("message", this.onMessageBound);
  }

  registerIframe(pluginId: string, iframe: HTMLIFrameElement): void {
    this.iframes.set(pluginId, iframe);
    this.pushTheme(pluginId);
    this.pushLocale(this.locale, pluginId);
  }

  unregisterIframe(pluginId: string): void {
    this.iframes.delete(pluginId);
  }

  pushTheme(pluginId?: string): void {
    const vars = collectHostThemeVars();
    if (pluginId) {
      this.sendEvent(pluginId, "theme:update", vars);
      return;
    }
    for (const id of this.iframes.keys()) {
      this.sendEvent(id, "theme:update", vars);
    }
  }

  pushLocale(locale: PluginLocale, pluginId?: string): void {
    this.locale = locale;
    const payload = { locale };
    if (pluginId) {
      this.sendEvent(pluginId, "locale:update", payload);
      return;
    }
    for (const id of this.iframes.keys()) {
      this.sendEvent(id, "locale:update", payload);
    }
  }

  emitPlaybackEvent<K extends keyof PlaybackEventMap>(
    pluginId: string,
    event: K,
    payload: PlaybackEventMap[K],
  ): void {
    this.sendEvent(pluginId, event, payload);
  }

  emitHubOpen(pluginId: string, payload: HubOpenEvent): void {
    this.sendEvent(pluginId, "hub:open", payload);
  }

  hasIframe(pluginId: string): boolean {
    return Boolean(this.iframes.get(pluginId)?.contentWindow);
  }

  searchPlugin(
    pluginId: string,
    query: string,
    limit = 16,
    timeoutMs = 4500,
  ): Promise<PluginSearchItem[]> {
    const trimmed = query.trim();
    if (!trimmed || !this.hasIframe(pluginId)) {
      return Promise.resolve([]);
    }
    const requestId = `s:${pluginId}:${this.searchSeq++}:${Date.now()}`;
    return new Promise<PluginSearchItem[]>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingSearches.delete(requestId);
        resolve([]);
      }, timeoutMs);
      this.pendingSearches.set(requestId, { resolve, timer });
      this.sendEvent(pluginId, "hub:search", {
        requestId,
        query: trimmed,
        limit,
      });
    });
  }

  dispose(): void {
    window.removeEventListener("message", this.onMessageBound);
    for (const [, pending] of this.pendingSearches) {
      clearTimeout(pending.timer);
      pending.resolve([]);
    }
    this.pendingSearches.clear();
    this.iframes.clear();
  }

  private sendEvent(
    pluginId: string,
    event: HostRpcEventMessage["event"],
    payload: unknown,
  ): void {
    const iframe = this.iframes.get(pluginId);
    const target = iframe?.contentWindow;
    if (!target) return;
    const msg: HostRpcEventMessage = {
      ns: ZOET_RPC_NAMESPACE,
      kind: "event",
      event,
      payload,
    };
    target.postMessage(msg, "*");
  }

  private findPluginForSource(source: MessageEventSource | null): string | null {
    if (!source) return null;
    for (const [pluginId, iframe] of this.iframes.entries()) {
      if (iframe.contentWindow === source) {
        return pluginId;
      }
    }
    return null;
  }

  private async handleMessage(event: MessageEvent): Promise<void> {
    const msg = event.data as Partial<HostRpcRequestMessage> | null;
    if (!msg || msg.ns !== ZOET_RPC_NAMESPACE || msg.kind !== "request") return;
    if (typeof msg.id !== "number" || typeof msg.method !== "string") return;
    const requestId = msg.id;

    const pluginId = this.findPluginForSource(event.source);
    if (!pluginId) return;

    const reply = (res: Omit<HostRpcResponseMessage, "ns" | "kind" | "id">) => {
      const target = this.iframes.get(pluginId)?.contentWindow;
      if (!target) return;
      target.postMessage(
        {
          ns: ZOET_RPC_NAMESPACE,
          kind: "response",
          id: requestId,
          ...res,
        } satisfies HostRpcResponseMessage,
        "*",
      );
    };

    try {
      const result = await this.dispatch(pluginId, msg.method, msg.params);
      reply({ ok: true, result });
    } catch (err) {
      reply({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  }

  private async dispatch(
    pluginId: string,
    method: HostRpcRequestMessage["method"],
    params: unknown,
  ): Promise<unknown> {
    const obj = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    switch (method) {
      case "player.play":
        await this.callbacks.onPluginPlay(pluginId, params as PlaySessionPayload);
        return null;
      case "player.setPaused":
        await this.callbacks.onPluginSetPaused?.(pluginId, Boolean(obj.paused));
        return null;
      case "player.togglePause":
        await this.callbacks.onPluginTogglePause?.(pluginId);
        return null;
      case "player.seek":
        await this.callbacks.onPluginSeek?.(pluginId, Number(obj.seconds ?? 0));
        return null;
      case "player.seekRelative":
        await this.callbacks.onPluginSeekRelative?.(pluginId, Number(obj.deltaSeconds ?? 0));
        return null;
      case "player.setSpeed":
        await this.callbacks.onPluginSetSpeed?.(pluginId, Number(obj.speed ?? 1));
        return null;
      case "player.stop":
        await this.callbacks.onPluginStop?.(pluginId);
        return null;
      case "http.fetch":
        return ipc.pluginHttpFetch(pluginId, params as HostHttpRequest);
      case "http.setTrustedOrigin":
        await ipc.pluginSetTrustedOrigin(
          pluginId,
          String(obj.origin ?? ""),
          Boolean(obj.trusted),
        );
        return null;
      case "http.listTrustedOrigins":
        return ipc.pluginListTrustedOrigins(pluginId);
      case "storage.get":
        return ipc.pluginStorageGet(pluginId, String(obj.key ?? ""));
      case "storage.set":
        await ipc.pluginStorageSet(pluginId, String(obj.key ?? ""), obj.value ?? null);
        return null;
      case "storage.delete":
        await ipc.pluginStorageDelete(pluginId, String(obj.key ?? ""));
        return null;
      case "secrets.get":
        return ipc.pluginSecretGet(pluginId, String(obj.key ?? ""));
      case "secrets.set":
        await ipc.pluginSecretSet(pluginId, String(obj.key ?? ""), String(obj.value ?? ""));
        return null;
      case "secrets.delete":
        await ipc.pluginSecretDelete(pluginId, String(obj.key ?? ""));
        return null;
      case "hub.publishSummary": {
        const summary = params as PluginHubSummary;
        this.callbacks.onPluginHubSummary?.(pluginId, summary);
        await ipc.pluginHubSetSummary(pluginId, summary);
        return null;
      }
      case "hub.searchResults": {
        const payload = params as Partial<HubSearchResultPayload> | undefined;
        const requestId = typeof payload?.requestId === "string" ? payload.requestId : "";
        const entry = requestId ? this.pendingSearches.get(requestId) : undefined;
        if (entry) {
          this.pendingSearches.delete(requestId);
          clearTimeout(entry.timer);
          entry.resolve(Array.isArray(payload?.items) ? payload.items : []);
        }
        return null;
      }
      default:
        throw new Error(`Unsupported plugin RPC method: ${String(method)}`);
    }
  }
}
