import { createZoetHost, type HubPreviewItem } from "@zoet/plugin-sdk";
import { createEffect, createMemo, createSignal, onCleanup, onMount, Show } from "solid-js";
import { WebDavApiError, WebDavClient } from "./api/client.ts";
import { RefreshIcon, SidebarIcon } from "./components/Icons.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { formatRemaining, formatTimecode, stripVideoExtension } from "./lib/format.ts";
import { detectLocale, getMessages, type Locale } from "./lib/i18n.ts";
import { createSidebarState } from "./lib/sidebarState.ts";
import { applyDerivedThemeState } from "./lib/theme.ts";
import { buildWebDavUrl, getBaseName, getParentPath, normalizeDavPath } from "./lib/url.ts";
import { WebDavPlaybackController } from "./state/playbackController.ts";
import { WebDavStore } from "./state/store.ts";
import {
  type ActiveWebDavSession,
  DEFAULT_PREFERENCES,
  type SortMode,
  type WatchProgressRecord,
  type WebDavEntry,
  type WebDavPreferences,
  type WebDavServerInput,
  type WebDavServerProfile,
} from "./types.ts";
import { BrowserView } from "./views/BrowserView.tsx";
import { ServerFormView } from "./views/ServerFormView.tsx";

export function App() {
  const [locale, setLocale] = createSignal<Locale>(detectLocale());
  const messages = createMemo(() => getMessages(locale()));

  const host = createZoetHost();
  const store = new WebDavStore(host);
  const sidebar = createSidebarState(host);

  const [booting, setBooting] = createSignal(true);
  const [session, setSession] = createSignal<ActiveWebDavSession | null>(null);
  const [servers, setServers] = createSignal<WebDavServerProfile[]>([]);
  const [preferences, setPreferences] = createSignal<WebDavPreferences>({
    ...DEFAULT_PREFERENCES,
  });
  const [history, setHistory] = createSignal<WatchProgressRecord[]>([]);
  const [formMode, setFormMode] = createSignal<"none" | "add" | "edit">("none");
  const [editingServer, setEditingServer] = createSignal<WebDavServerProfile | null>(null);

  const [currentPath, setCurrentPath] = createSignal("/");
  const [entries, setEntries] = createSignal<WebDavEntry[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [dirError, setDirError] = createSignal("");
  const [connectionStatus, setConnectionStatus] = createSignal<"online" | "offline">("online");
  const [searchQuery, setSearchQuery] = createSignal("");
  const [toast, setToast] = createSignal("");

  let scrollEl: HTMLElement | undefined;
  let searchEl: HTMLInputElement | undefined;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let loadSeq = 0;

  const client = createMemo<WebDavClient | null>(() => {
    const active = session();
    if (!active) return null;
    return new WebDavClient(host, {
      baseUrl: active.profile.baseUrl,
      username: active.profile.username,
      password: active.password,
      trustSelfSigned: active.profile.trustSelfSigned,
    });
  });

  const playback = new WebDavPlaybackController(
    host,
    store,
    () => client(),
    () => session()?.profile ?? null,
  );

  const showToast = (msg: string) => {
    if (toastTimer) clearTimeout(toastTimer);
    setToast(msg);
    toastTimer = setTimeout(() => setToast(""), 2600);
  };

  const syncHistoryState = () => {
    setHistory(store.getHistory());
  };

  const continueWatchingForActive = createMemo(() => {
    const active = session();
    if (!active) return [];
    return history().filter(
      (item) => !item.completed && item.positionSeconds >= 3 && item.serverId === active.profile.id,
    );
  });

  const progressByPath = createMemo(() => {
    const active = session();
    const map: Record<string, WatchProgressRecord> = {};
    if (!active) return map;
    for (const rec of history()) {
      if (rec.serverId === active.profile.id) {
        map[rec.path] = rec;
      }
    }
    return map;
  });

  const loadDirectory = async (path: string, force = false) => {
    const api = client();
    if (!api) return;
    const norm = normalizeDavPath(path);
    const seq = ++loadSeq;
    setCurrentPath(norm);
    setSearchQuery("");
    setLoading(true);
    setDirError("");

    try {
      const list = await api.listDirectory(norm, messages(), { force });
      if (seq !== loadSeq) return;
      setEntries(list);
      setConnectionStatus("online");
      setDirError("");
      requestAnimationFrame(() => {
        if (scrollEl) scrollEl.scrollTop = 0;
      });
    } catch (err) {
      if (seq !== loadSeq) return;
      if (err instanceof WebDavApiError && (err.code === "network" || err.code === "cert")) {
        setConnectionStatus("offline");
      }
      setEntries([]);
      setDirError(err instanceof Error ? err.message : String(err));
    } finally {
      if (seq === loadSeq) setLoading(false);
    }
  };

  const handleSaveServer = async (input: WebDavServerInput) => {
    const nextSession = await store.saveServer(input, messages());
    setServers(store.getServers());
    setSession(nextSession);
    setFormMode("none");
    setEditingServer(null);
    await loadDirectory(nextSession.profile.rootPath, true);
  };

  const handleSwitchServer = async (serverId: string) => {
    sidebar.dismissOverlay();
    if (session()?.profile.id === serverId && formMode() === "none") {
      await loadDirectory(session()!.profile.rootPath, false);
      return;
    }
    const nextSession = await store.switchServer(serverId);
    setServers(store.getServers());
    setSession(nextSession);
    setFormMode("none");
    setEditingServer(null);
    if (nextSession) {
      await loadDirectory(nextSession.profile.rootPath, false);
    }
  };

  const handleRemoveServer = async (serverId: string) => {
    const fallback = await store.removeServer(serverId);
    setServers(store.getServers());
    syncHistoryState();
    setSession(fallback);
    setFormMode("none");
    setEditingServer(null);
    if (fallback) {
      await loadDirectory(fallback.profile.rootPath, false);
    } else {
      setEntries([]);
    }
  };

  const handlePlayVideo = async (video: WebDavEntry) => {
    try {
      await playback.playVideo(video, entries(), {
        resume: true,
        sortMode: preferences().sortMode,
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : messages().playbackFailed);
    }
  };

  const handleResumeRecord = async (record: WatchProgressRecord) => {
    try {
      let active = session();
      if (!active || active.profile.id !== record.serverId) {
        const switched = await store.switchServer(record.serverId);
        if (!switched) return;
        setServers(store.getServers());
        setSession(switched);
        active = switched;
      }

      const api = client();
      if (!api) return;

      // Best-effort parent folder load so external subtitles & next/prev work on resume.
      const dirEntries = await api
        .listDirectory(record.dirPath, messages())
        .catch(() => [] as WebDavEntry[]);

      const found = dirEntries.find((e) => e.path === record.path);
      const videoEntry: WebDavEntry = found ?? {
        path: record.path,
        dirPath: record.dirPath,
        name: record.name,
        url: buildWebDavUrl(active.profile.baseUrl, record.path, false),
        kind: "video",
        isDir: false,
        ext: record.ext,
        sizeBytes: record.sizeBytes,
        modifiedAt: record.updatedAt,
      };

      await playback.playVideo(videoEntry, dirEntries.length > 0 ? dirEntries : [videoEntry], {
        resume: true,
        startPosition: record.positionSeconds,
        sortMode: preferences().sortMode,
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : messages().playbackFailed);
    }
  };

  const handleDismissContinueWatching = async (key: string) => {
    await store.removeWatchProgress(key);
    syncHistoryState();
  };

  const handleToggleAutoPlayNext = async () => {
    const next = await store.setPreferences({
      autoPlayNext: !preferences().autoPlayNext,
    });
    setPreferences(next);
  };

  const handleSortChange = async (sortMode: SortMode) => {
    const next = await store.setPreferences({ sortMode });
    setPreferences(next);
  };

  // Publish Continue Watching summary to Zoet's mobile/desktop Hub.
  createEffect(() => {
    const active = session();
    const allHistory = history();
    const m = messages();
    const loc = locale();

    if (!active) {
      void host.hub
        .publishSummary({
          statusText: m.hubNotConfigured,
          items: [],
          updatedAt: Date.now(),
        })
        .catch(() => {});
      return;
    }

    const activeContinue = allHistory.filter(
      (item) => !item.completed && item.positionSeconds >= 3 && item.serverId === active.profile.id,
    );
    const anyContinue =
      activeContinue.length > 0
        ? activeContinue
        : allHistory.filter((item) => !item.completed && item.positionSeconds >= 3);

    const items: HubPreviewItem[] = anyContinue.slice(0, 8).map((rec) => {
      const progress =
        rec.durationSeconds > 0 && rec.positionSeconds > 0
          ? Math.min(0.99, Math.max(0.01, rec.positionSeconds / rec.durationSeconds))
          : undefined;
      const folderName = getBaseName(rec.dirPath) || m.rootFolder;
      const badge =
        rec.durationSeconds > 0
          ? formatRemaining(rec.durationSeconds, rec.positionSeconds, loc)
          : rec.ext
            ? rec.ext.toUpperCase()
            : formatTimecode(rec.positionSeconds);
      return {
        id: rec.key,
        title: stripVideoExtension(rec.name),
        subtitle: `${rec.serverName} · ${folderName}`,
        aspect: "landscape",
        progress,
        badge,
        actionKind: "play",
      };
    });

    void host.hub
      .publishSummary({
        statusText: active.profile.name,
        sectionTitle: m.continueWatching,
        items,
        updatedAt: Date.now(),
      })
      .catch(() => {});
  });

  onMount(() => {
    applyDerivedThemeState({});
    const unsubTheme = host.onThemeChange((vars) => applyDerivedThemeState(vars));
    const unsubLocale = host.onLocaleChange((next) => setLocale(next));

    const unsubHubOpen = host.hub.onOpen(({ itemId }) => {
      const record = store.getHistory().find((h) => h.key === itemId);
      if (record) {
        void handleResumeRecord(record);
      }
    });

    playback.attach({
      getAutoPlayNext: () => preferences().autoPlayNext,
      getSortMode: () => preferences().sortMode,
      onHistoryChanged: syncHistoryState,
      onError: (msg) => showToast(msg || messages().playbackFailed),
    });

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        Boolean(target?.isContentEditable);

      if (e.key === "/" && !inInput && session() && formMode() === "none" && searchEl) {
        e.preventDefault();
        searchEl.focus();
        searchEl.select();
        return;
      }

      if (
        !inInput &&
        session() &&
        formMode() === "none" &&
        ((e.altKey && e.key === "ArrowLeft") || e.key === "Backspace")
      ) {
        const parent = getParentPath(currentPath(), session()!.profile.rootPath);
        if (parent !== null) {
          e.preventDefault();
          void loadDirectory(parent);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);

    void (async () => {
      try {
        const restored = await store.restore();
        setServers(store.getServers());
        setPreferences(store.getPreferences());
        syncHistoryState();
        setSession(restored);
        if (restored) {
          await loadDirectory(restored.profile.rootPath, false);
        }
      } finally {
        setBooting(false);
      }
    })();

    onCleanup(() => {
      window.removeEventListener("keydown", onKeyDown);
      unsubTheme();
      unsubLocale();
      unsubHubOpen();
      playback.detach();
      if (toastTimer) clearTimeout(toastTimer);
      host.dispose();
    });
  });

  const showingForm = () => !session() || formMode() !== "none";

  return (
    <div class="dav-root">
      <Show
        when={!booting()}
        fallback={
          <div class="boot-stage">
            <div class="boot-spinner" />
          </div>
        }
      >
        <Show
          when={!showingForm()}
          fallback={
            <ServerFormView
              editingServer={formMode() === "edit" ? editingServer() : null}
              savedServers={servers()}
              canCancel={Boolean(session()) && formMode() !== "none"}
              messages={messages()}
              onSave={handleSaveServer}
              onSelectSavedServer={(id) => void handleSwitchServer(id)}
              onCancel={() => {
                setFormMode("none");
                setEditingServer(null);
              }}
            />
          }
        >
          <div
            class="zs-layout"
            classList={{ "is-resizing": sidebar.resizing() }}
            data-sidebar-mode={sidebar.mode()}
            data-compact={sidebar.compact() ? "true" : undefined}
            style={{ "--zs-sidebar-width": `${sidebar.width()}px` }}
          >
            <Sidebar
              mode={sidebar.mode()}
              width={sidebar.width()}
              activeServer={session()!.profile}
              servers={servers()}
              connectionStatus={connectionStatus()}
              preferences={preferences()}
              messages={messages()}
              onToggleSidebar={sidebar.toggle}
              onResizeWidth={sidebar.setWidth}
              onResizeStateChange={sidebar.setResizing}
              onResetWidth={sidebar.resetWidth}
              onSwitchServer={(id) => void handleSwitchServer(id)}
              onAddServer={() => {
                sidebar.dismissOverlay();
                setEditingServer(null);
                setFormMode("add");
              }}
              onEditServer={(srv) => {
                sidebar.dismissOverlay();
                setEditingServer(srv);
                setFormMode("edit");
              }}
              onRemoveServer={(id) => void handleRemoveServer(id)}
              onRefresh={() => void loadDirectory(currentPath(), true)}
              onToggleAutoPlayNext={() => void handleToggleAutoPlayNext()}
            />

            <Show when={sidebar.mode() === "overlay"}>
              <div class="zs-scrim" onClick={sidebar.dismissOverlay} />
            </Show>

            <div class="zs-main">
              <Show when={sidebar.compact()}>
                <div class="zs-main-bar dav-mobile-bar">
                  <button
                    type="button"
                    class="zs-icon-btn"
                    aria-label={messages().openMenu}
                    onClick={sidebar.toggle}
                  >
                    <SidebarIcon size={18} />
                  </button>
                  <span class="dav-mobile-title">{session()!.profile.name}</span>
                  <button
                    type="button"
                    class="zs-icon-btn"
                    classList={{ "is-spinning": loading() }}
                    aria-label={messages().refresh}
                    onClick={() => void loadDirectory(currentPath(), true)}
                  >
                    <RefreshIcon size={17} />
                  </button>
                </div>
              </Show>

              <main ref={scrollEl} class="dav-scroll">
                <BrowserView
                  server={session()!.profile}
                  currentPath={currentPath()}
                  entries={entries()}
                  loading={loading()}
                  error={dirError()}
                  searchQuery={searchQuery()}
                  sortMode={preferences().sortMode}
                  continueWatching={continueWatchingForActive()}
                  progressByPath={progressByPath()}
                  locale={locale()}
                  messages={messages()}
                  searchInputRef={(el) => {
                    searchEl = el;
                  }}
                  onNavigate={(path) => void loadDirectory(path, false)}
                  onRefresh={() => void loadDirectory(currentPath(), true)}
                  onSearchChange={setSearchQuery}
                  onSortChange={(mode) => void handleSortChange(mode)}
                  onPlayVideo={(video) => void handlePlayVideo(video)}
                  onResumeRecord={(rec) => void handleResumeRecord(rec)}
                  onDismissContinueWatching={(key) => void handleDismissContinueWatching(key)}
                  onEditServer={() => {
                    setEditingServer(session()!.profile);
                    setFormMode("edit");
                  }}
                />
              </main>
            </div>
          </div>
        </Show>
      </Show>

      <Show when={toast()}>
        <div class="toast-pill" role="status" aria-live="polite">
          {toast()}
        </div>
      </Show>
    </div>
  );
}
