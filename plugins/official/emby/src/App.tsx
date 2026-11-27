import { createZoetHost } from "@zoet/plugin-sdk";
import { createMemo, createSignal, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { EmbyApiClient, EmbyApiError, isVideoLibrary } from "./api/client.ts";
import type { MediaItem, MediaLibrary, PluginPreferences, ServerProfile } from "./api/types.ts";
import { ChevronLeftIcon } from "./components/Icons.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { ProxiedImageCache, shouldProxyImages } from "./lib/imageLoader.ts";
import { createSidebarState } from "./lib/sidebarState.ts";
import { applyDerivedThemeState } from "./lib/theme.ts";
import { EmbyPlaybackController } from "./state/playbackController.ts";
import { NavigationStack, type Route } from "./state/router.ts";
import { type ActiveSession, EmbySessionStore, type SignInParams } from "./state/sessionStore.ts";
import { DetailView } from "./views/DetailView.tsx";
import { type HomeData, HomeView } from "./views/HomeView.tsx";
import { LibraryView } from "./views/LibraryView.tsx";
import { LoginView } from "./views/LoginView.tsx";
import { SearchView } from "./views/SearchView.tsx";

export function App() {
  const host = createZoetHost();
  const sessionStore = new EmbySessionStore(host);
  const imageCache = new ProxiedImageCache(host);
  const nav = new NavigationStack();

  const [booting, setBooting] = createSignal(true);
  const [session, setSession] = createSignal<ActiveSession | null>(null);
  const [servers, setServers] = createSignal<ServerProfile[]>([]);
  const [preferences, setPreferences] = createSignal<PluginPreferences>({
    autoPlayNext: true,
    playMethod: "direct",
    transcodeMaxBitrate: 8_000_000,
  });
  const [recentSearches, setRecentSearches] = createSignal<string[]>([]);
  const [connectionStatus, setConnectionStatus] = createSignal<"online" | "offline">("online");
  const [addingServer, setAddingServer] = createSignal(false);
  const [loginPrefill, setLoginPrefill] = createSignal<{
    serverUrl?: string;
    username?: string;
    trustSelfSigned?: boolean;
    notice?: string;
  }>({});

  const [route, setRoute] = createSignal<Route>(nav.current().route);
  const [canGoBack, setCanGoBack] = createSignal(false);
  const [section, setSection] = createSignal<Route>(nav.section());
  const [backRoute, setBackRoute] = createSignal<Route | null>(null);
  const [searchQuery, setSearchQuery] = createSignal("");
  const [libraries, setLibraries] = createSignal<MediaLibrary[]>([]);
  const [homeData, setHomeData] = createSignal<HomeData | null>(null);
  const [homeLoading, setHomeLoading] = createSignal(false);
  const [homeError, setHomeError] = createSignal("");
  const [refreshToken, setRefreshToken] = createSignal(0);
  const [toast, setToast] = createSignal("");

  let scrollEl: HTMLDivElement | undefined;
  let searchInputEl: HTMLInputElement | undefined;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let homeLoadSeq = 0;

  const apiClient = createMemo<EmbyApiClient | null>(() => {
    const active = session();
    if (!active) return null;
    return new EmbyApiClient(host, {
      serverUrl: active.profile.serverUrl,
      userId: active.profile.userId,
      token: active.token,
      deviceId: sessionStore.getDeviceId(),
    });
  });

  const useProxy = createMemo(() => {
    const active = session();
    if (!active) return false;
    return shouldProxyImages(active.profile.serverUrl, active.profile.trustSelfSigned);
  });

  const proxyHeaders = createMemo(() => apiClient()?.authHeaders());

  const playback = new EmbyPlaybackController(host, () => apiClient());
  const sidebar = createSidebarState(host);

  const showToast = (msg: string) => {
    if (toastTimer) clearTimeout(toastTimer);
    setToast(msg);
    toastTimer = setTimeout(() => setToast(""), 2400);
  };

  const syncRouteState = (scrollTop?: number) => {
    setRoute(nav.current().route);
    setCanGoBack(nav.canGoBack());
    setSection(nav.section());
    setBackRoute(nav.previous()?.route ?? null);
    requestAnimationFrame(() => {
      if (scrollEl) scrollEl.scrollTop = scrollTop ?? nav.current().scrollTop;
    });
  };

  const pushRoute = (next: Route) => {
    nav.push(next, scrollEl?.scrollTop ?? 0);
    syncRouteState(0);
  };

  const goBack = () => {
    if (!nav.canGoBack()) return;
    const prev = nav.back();
    if (prev.route.kind !== "search") setSearchQuery("");
    syncRouteState(prev.scrollTop);
  };

  const handleUnauthorized = () => {
    const active = session();
    setLoginPrefill({
      serverUrl: active?.profile.serverUrl,
      username: active?.profile.username,
      trustSelfSigned: active?.profile.trustSelfSigned,
      notice: "Your session expired. Sign in again to continue.",
    });
    setSession(null);
    setAddingServer(false);
  };

  const loadWorkspaceData = async (silent = false) => {
    const api = apiClient();
    if (!api) return;
    const seq = ++homeLoadSeq;
    if (!silent) {
      setHomeLoading(true);
      setHomeError("");
    }

    try {
      const [allLibs, resume, nextUp] = await Promise.all([
        api.getLibraries(),
        api.getResumeItems(16).catch(() => [] as MediaItem[]),
        api.getNextUp(16).catch(() => [] as MediaItem[]),
      ]);
      if (seq !== homeLoadSeq) return;

      const videoLibs = allLibs.filter((lib) => isVideoLibrary(lib.collectionType));
      setLibraries(videoLibs);

      // Fetch Latest rows for up to 5 primary libraries (excluding boxsets which are collections).
      const latestTargets = videoLibs
        .filter((lib) => lib.collectionType.toLowerCase() !== "boxsets")
        .slice(0, 5);

      const latestRows = await Promise.all(
        latestTargets.map(async (lib) => ({
          library: lib,
          items: await api.getLatestItems(lib.id, 16).catch(() => [] as MediaItem[]),
        })),
      );
      if (seq !== homeLoadSeq) return;

      setHomeData({ resume, nextUp, latestRows });
      setConnectionStatus("online");
      setHomeError("");
    } catch (err) {
      if (seq !== homeLoadSeq) return;
      if (err instanceof EmbyApiError && err.status === 401) {
        handleUnauthorized();
        return;
      }
      if (err instanceof EmbyApiError && err.isNetworkError) {
        setConnectionStatus("offline");
      }
      if (!silent) {
        setHomeError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (seq === homeLoadSeq) setHomeLoading(false);
    }
  };

  /** Sidebar entries are top-level: selecting one replaces the whole history. */
  const selectSection = (next: Route) => {
    setSearchQuery("");
    sidebar.dismissOverlay();
    nav.reset(next);
    syncRouteState(0);
  };

  const resetToHome = () => selectSection({ kind: "home" });

  const selectLibrary = (lib: MediaLibrary) =>
    selectSection({
      kind: "library",
      libraryId: lib.id,
      title: lib.name,
      collectionType: lib.collectionType,
    });

  const backLabel = createMemo(() => {
    const prev = backRoute();
    switch (prev?.kind) {
      case "home":
        return "Home";
      case "favorites":
        return "Favorites";
      case "library":
        return prev.title;
      case "search":
        return prev.query.trim() ? `Results for “${prev.query.trim()}”` : "Search";
      case "detail":
        return prev.titleHint || "Back";
      default:
        return "Back";
    }
  });

  const focusSearch = () => {
    sidebar.reveal();
    requestAnimationFrame(() => {
      searchInputEl?.focus();
      searchInputEl?.select();
    });
  };

  const handleSignIn = async (params: SignInParams) => {
    const nextSession = await sessionStore.signIn(params);
    imageCache.clear();
    setServers(sessionStore.getServers());
    setSession(nextSession);
    setAddingServer(false);
    setLoginPrefill({});
    setHomeData(null);
    resetToHome();
    await loadWorkspaceData();
  };

  const handleSwitchServer = async (serverId: string) => {
    const nextSession = await sessionStore.switchServer(serverId);
    imageCache.clear();
    setServers(sessionStore.getServers());
    if (!nextSession) {
      setSession(null);
      return;
    }
    setSession(nextSession);
    setAddingServer(false);
    setHomeData(null);
    resetToHome();
    await loadWorkspaceData();
  };

  const handleSignOut = async () => {
    const fallbackSession = await sessionStore.signOut();
    imageCache.clear();
    setServers(sessionStore.getServers());
    setHomeData(null);
    setLibraries([]);
    setSession(fallbackSession);
    if (fallbackSession) {
      resetToHome();
      await loadWorkspaceData();
    }
  };

  const handleOpenItem = (item: MediaItem) => {
    // Clicking an episode card from Search opens its parent Series (or the episode itself if standalone).
    const targetId = item.type === "Episode" && item.seriesId ? item.seriesId : item.id;
    pushRoute({ kind: "detail", itemId: targetId, titleHint: item.seriesName ?? item.name });
  };

  const handlePlayItem = async (
    item: MediaItem,
    playlist?: MediaItem[],
    options?: {
      resume?: boolean;
      mediaSourceId?: string;
      transcode?: boolean;
      audioStreamIndex?: number;
      subtitleStreamIndex?: number | null;
    },
  ) => {
    const api = apiClient();
    if (!api) return;
    try {
      let effectivePlaylist = playlist;
      // When launching an Episode directly from Home (Continue Watching / Next Up), load its
      // season episodes in the background so Next/Prev episode buttons work in Zoet's HUD.
      if (!effectivePlaylist && item.type === "Episode" && item.seriesId) {
        effectivePlaylist = await api
          .getEpisodes(item.seriesId, item.seasonId)
          .catch(() => [item]);
      }
      const prefs = preferences();
      const useTranscode = options?.transcode ?? prefs.playMethod === "transcode";
      await playback.playItem(item, effectivePlaylist ?? [item], {
        resume: options?.resume ?? item.resumeSeconds > 0,
        mediaSourceId: options?.mediaSourceId,
        transcode: useTranscode,
        maxBitrate: prefs.transcodeMaxBitrate,
        audioStreamIndex: options?.audioStreamIndex,
        subtitleStreamIndex: options?.subtitleStreamIndex,
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to start playback");
    }
  };

  const handleMarkPlayedFromHome = async (item: MediaItem) => {
    const api = apiClient();
    if (!api) return;
    try {
      await api.setPlayed(item.id, true);
      setHomeData((cur) =>
        cur
          ? {
              ...cur,
              resume: cur.resume.filter((i) => i.id !== item.id),
              nextUp: cur.nextUp.filter((i) => i.id !== item.id),
            }
          : cur,
      );
      showToast(`Marked “${item.name}” as played`);
      void loadWorkspaceData(true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to mark played");
    }
  };

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    const trimmed = value.trim();
    if (trimmed) {
      if (nav.current().route.kind === "search") {
        nav.replaceTop({ kind: "search", query: value });
        setRoute(nav.current().route);
        setSection(nav.section());
      } else {
        pushRoute({ kind: "search", query: value });
      }
    } else if (nav.current().route.kind === "search") {
      goBack();
    }
  };

  const handleClearSearch = () => {
    setSearchQuery("");
    if (nav.current().route.kind === "search") {
      goBack();
    }
  };

  const handleRefresh = () => {
    apiClient()?.clearCache();
    setRefreshToken((n) => n + 1);
    void loadWorkspaceData();
  };

  const handleToggleAutoPlayNext = async () => {
    const next = await sessionStore.setPreferences({
      autoPlayNext: !preferences().autoPlayNext,
    });
    setPreferences(next);
  };

  const handleChangePlayMethod = async (playMethod: "direct" | "transcode") => {
    const next = await sessionStore.setPreferences({ playMethod });
    setPreferences(next);
    showToast(playMethod === "transcode" ? "Stream mode: HLS Transcode" : "Stream mode: Direct Play");
  };

  const handleChangeTranscodeBitrate = async (transcodeMaxBitrate: number) => {
    const next = await sessionStore.setPreferences({ transcodeMaxBitrate });
    setPreferences(next);
  };

  const handleRecordSearch = (term: string) => {
    void sessionStore.addRecentSearch(term).then(setRecentSearches);
  };

  const handleClearRecentSearches = () => {
    void sessionStore.clearRecentSearches().then(() => setRecentSearches([]));
  };

  onMount(() => {
    // Initialize derived theme state from initial media query until host pushes theme:update.
    applyDerivedThemeState({});

    const unsubTheme = host.onThemeChange((vars) => {
      applyDerivedThemeState(vars);
    });

    playback.attach({
      getAutoPlayNext: () => preferences().autoPlayNext,
      onStopped: () => {
        // Silently refresh progress and active view after playback ends.
        setRefreshToken((n) => n + 1);
        void loadWorkspaceData(true);
      },
    });

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        Boolean(target?.isContentEditable);

      if (e.key === "/" && !inInput && session() && !addingServer()) {
        e.preventDefault();
        focusSearch();
        return;
      }
      if (((e.altKey && e.key === "ArrowLeft") || (e.key === "Escape" && !inInput)) && canGoBack()) {
        e.preventDefault();
        goBack();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    void (async () => {
      try {
        const restored = await sessionStore.restore();
        setServers(sessionStore.getServers());
        setPreferences(sessionStore.getPreferences());
        setRecentSearches(sessionStore.getRecentSearches());
        setSession(restored);
        if (restored) {
          await loadWorkspaceData();
        }
      } finally {
        setBooting(false);
      }
    })();

    onCleanup(() => {
      window.removeEventListener("keydown", onKeyDown);
      unsubTheme();
      playback.detach();
      imageCache.clear();
      if (toastTimer) clearTimeout(toastTimer);
      host.dispose();
    });
  });

  return (
    <div class="emby-root">
      <Show
        when={!booting()}
        fallback={
          <div class="boot-stage">
            <div class="boot-spinner" />
          </div>
        }
      >
        <Show
          when={session() && !addingServer()}
          fallback={
            <LoginView
              initialServerUrl={loginPrefill().serverUrl}
              initialUsername={loginPrefill().username}
              initialTrustSelfSigned={loginPrefill().trustSelfSigned}
              notice={loginPrefill().notice}
              savedServers={servers()}
              canCancel={Boolean(session()) && addingServer()}
              onSignIn={handleSignIn}
              onSelectSavedServer={(id) => void handleSwitchServer(id)}
              onCancel={() => setAddingServer(false)}
            />
          }
        >
          <div class="zs-layout" data-sidebar-mode={sidebar.mode()}>
            <Sidebar
              mode={sidebar.mode()}
              section={section()}
              libraries={libraries()}
              activeServer={session()!.profile}
              servers={servers()}
              connectionStatus={connectionStatus()}
              preferences={preferences()}
              searchQuery={searchQuery()}
              searchInputRef={(el) => {
                searchInputEl = el;
              }}
              onToggleSidebar={sidebar.toggle}
              onRevealSearch={focusSearch}
              onSelectHome={resetToHome}
              onSelectFavorites={() => selectSection({ kind: "favorites" })}
              onSelectLibrary={selectLibrary}
              onSearchChange={handleSearchChange}
              onClearSearch={handleClearSearch}
              onSwitchServer={(id) => void handleSwitchServer(id)}
              onAddServer={() => {
                setLoginPrefill({});
                setAddingServer(true);
              }}
              onRefresh={handleRefresh}
              onToggleAutoPlayNext={() => void handleToggleAutoPlayNext()}
              onChangePlayMethod={(m) => void handleChangePlayMethod(m)}
              onChangeTranscodeBitrate={(b) => void handleChangeTranscodeBitrate(b)}
              onSignOut={() => void handleSignOut()}
            />
            <Show when={sidebar.mode() === "overlay"}>
              <div class="zs-scrim" onClick={sidebar.dismissOverlay} />
            </Show>

            <div class="zs-main">
              <Show when={canGoBack()}>
                <div class="zs-main-bar">
                  <button
                    type="button"
                    class="zs-back-btn"
                    title="Back (Esc)"
                    aria-label={`Back to ${backLabel()}`}
                    onClick={goBack}
                  >
                    <ChevronLeftIcon size={16} />
                    <span class="zs-back-label">{backLabel()}</span>
                  </button>
                </div>
              </Show>
              <main ref={scrollEl} class="emby-scroll">
                <Switch>
                  <Match when={route().kind === "home"}>
                    <HomeView
                      data={homeData()}
                      loading={homeLoading()}
                      error={homeError()}
                      offline={connectionStatus() === "offline"}
                      onOpenItem={handleOpenItem}
                      onQuickPlay={(item) => void handlePlayItem(item)}
                      onMarkPlayed={(item) => void handleMarkPlayedFromHome(item)}
                      onOpenLibrary={selectLibrary}
                      onRefresh={handleRefresh}
                      onSwitchServerAction={() => {
                        setLoginPrefill({});
                        setAddingServer(true);
                      }}
                      proxyCache={imageCache}
                      proxyHeaders={proxyHeaders()}
                      useProxy={useProxy()}
                    />
                  </Match>

                  <Match when={route().kind === "library" && apiClient()}>
                    {(_) => {
                      const r = () => route() as Extract<Route, { kind: "library" }>;
                      return (
                        <LibraryView
                          api={apiClient()!}
                          libraryId={r().libraryId}
                          title={r().title}
                          collectionType={r().collectionType}
                          refreshToken={refreshToken()}
                          onOpenItem={handleOpenItem}
                          onQuickPlay={(item) => void handlePlayItem(item)}
                          onUnauthorized={handleUnauthorized}
                          proxyCache={imageCache}
                          proxyHeaders={proxyHeaders()}
                          useProxy={useProxy()}
                        />
                      );
                    }}
                  </Match>

                  <Match when={route().kind === "favorites" && apiClient()}>
                    <LibraryView
                      api={apiClient()!}
                      libraryId=""
                      title="Favorites"
                      collectionType="mixed"
                      favoritesOnly
                      refreshToken={refreshToken()}
                      onOpenItem={handleOpenItem}
                      onQuickPlay={(item) => void handlePlayItem(item)}
                      onUnauthorized={handleUnauthorized}
                      proxyCache={imageCache}
                      proxyHeaders={proxyHeaders()}
                      useProxy={useProxy()}
                    />
                  </Match>

                  <Match when={route().kind === "detail" && apiClient()}>
                    {(_) => {
                      const r = () => route() as Extract<Route, { kind: "detail" }>;
                      return (
                        <DetailView
                          api={apiClient()!}
                          itemId={r().itemId}
                          refreshToken={refreshToken()}
                          defaultPlayMethod={preferences().playMethod}
                          onPlayItem={(item, playlist, opts) =>
                            void handlePlayItem(item, playlist, opts)
                          }
                          onOpenItem={handleOpenItem}
                          onNotify={showToast}
                          onMutated={() => void loadWorkspaceData(true)}
                          onUnauthorized={handleUnauthorized}
                          proxyCache={imageCache}
                          proxyHeaders={proxyHeaders()}
                          useProxy={useProxy()}
                        />
                      );
                    }}
                  </Match>

                  <Match when={route().kind === "search" && apiClient()}>
                    {(_) => {
                      const r = () => route() as Extract<Route, { kind: "search" }>;
                      return (
                        <SearchView
                          api={apiClient()!}
                          query={r().query}
                          recentSearches={recentSearches()}
                          onSelectRecentSearch={(term) => handleSearchChange(term)}
                          onClearRecentSearches={handleClearRecentSearches}
                          onRecordSearch={handleRecordSearch}
                          onOpenItem={handleOpenItem}
                          onQuickPlay={(item) => void handlePlayItem(item)}
                          onUnauthorized={handleUnauthorized}
                          proxyCache={imageCache}
                          proxyHeaders={proxyHeaders()}
                          useProxy={useProxy()}
                        />
                      );
                    }}
                  </Match>
                </Switch>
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
