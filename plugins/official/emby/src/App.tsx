import { createZoetHost, type HubPreviewItem, type PluginSearchItem } from "@zoet/plugin-sdk";
import { batch, createEffect, createMemo, createSignal, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { EmbyApiClient, EmbyApiError, isVideoLibrary } from "./api/client.ts";
import type { MediaItem, MediaLibrary, PluginPreferences, ServerProfile } from "./api/types.ts";
import { ChevronLeftIcon, RefreshIcon } from "./components/Icons.tsx";
import { MobileServerSheet } from "./components/MobileServerSheet.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { formatEpisodeCode } from "./lib/format.ts";
import { currentLocale, type I18nKey, setLocale, t } from "./lib/i18n.ts";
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
  const [connectionStatus, setConnectionStatus] = createSignal<"online" | "offline">("online");
  const [addingServer, setAddingServer] = createSignal(false);
  const [editingServer, setEditingServer] = createSignal<ServerProfile | null>(null);
  const [savingServer, setSavingServer] = createSignal(false);
  const [loginPrefill, setLoginPrefill] = createSignal<{
    serverUrl?: string;
    username?: string;
    trustSelfSigned?: boolean;
    noticeKey?: I18nKey;
  }>({});

  const [route, setRoute] = createSignal<Route>(nav.current().route);
  const [canGoBack, setCanGoBack] = createSignal(false);
  const [section, setSection] = createSignal<Route>(nav.section());
  const [backRoute, setBackRoute] = createSignal<Route | null>(null);
  const [libraries, setLibraries] = createSignal<MediaLibrary[]>([]);
  const [lastLibraryId, setLastLibraryId] = createSignal<string | null>(null);
  const [homeData, setHomeData] = createSignal<HomeData | null>(null);
  const [homeLoading, setHomeLoading] = createSignal(false);
  const [refreshSpinning, setRefreshSpinning] = createSignal(false);
  const [homeError, setHomeError] = createSignal("");
  const [refreshToken, setRefreshToken] = createSignal(0);
  const [serverSheetOpen, setServerSheetOpen] = createSignal(false);
  const [toast, setToast] = createSignal("");

  let scrollEl: HTMLDivElement | undefined;
  let librarySearchEl: HTMLInputElement | undefined;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let refreshSpinTimer: ReturnType<typeof setTimeout> | undefined;
  let homeLoadSeq = 0;
  let bootPromise: Promise<void> | null = null;
  const lastSearchItems = new Map<string, MediaItem>();

  const isRefreshing = () => homeLoading() || refreshSpinning();

  // Display-name edits should not recreate the API or reload the current view.
  const connection = createMemo(session, null, {
    equals: (a, b) => a?.token === b?.token && a?.profile.id === b?.profile.id &&
      a?.profile.serverUrl === b?.profile.serverUrl && a?.profile.userId === b?.profile.userId &&
      a?.profile.trustSelfSigned === b?.profile.trustSelfSigned,
  });
  const apiClient = createMemo<EmbyApiClient | null>(() => {
    const active = connection();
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

  const restoreScroll = (entry = nav.current()) => {
    requestAnimationFrame(() => {
      if (!scrollEl || entry !== nav.current()) return;
      scrollEl.scrollTop = entry.scrollTop;
      const strip = scrollEl.querySelector(".cast-strip");
      if (strip) strip.scrollLeft = entry.castOffset ?? 0;
    });
  };

  const syncRouteState = (scrollTop?: number) => {
    const entry = nav.current();
    if (scrollTop !== undefined) entry.scrollTop = scrollTop;
    setRoute(entry.route);
    setCanGoBack(nav.canGoBack());
    setSection(nav.section());
    setBackRoute(nav.previous()?.route ?? null);
    restoreScroll(entry);
  };

  const pushRoute = (next: Route) => {
    const current = nav.current();
    if (current.route.kind === "detail") {
      current.castOffset = scrollEl?.querySelector(".cast-strip")?.scrollLeft;
      current.overviewExpanded = Boolean(scrollEl?.querySelector('.detail-hero .overview-toggle[aria-expanded="true"]'));
    }
    nav.push(next, scrollEl?.scrollTop ?? 0);
    syncRouteState(0);
  };

  const goBack = () => {
    if (!nav.canGoBack()) return;
    const prev = nav.back();
    syncRouteState(prev.scrollTop);
  };

  const handleUnauthorized = () => {
    const active = session();
    setLoginPrefill({
      serverUrl: active?.profile.serverUrl,
      username: active?.profile.username,
      trustSelfSigned: active?.profile.trustSelfSigned,
      noticeKey: "auth.sessionExpired",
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
    sidebar.dismissOverlay();
    nav.reset(next);
    syncRouteState(0);
  };

  const resetToHome = () => selectSection({ kind: "home" });

  const selectLibrary = (lib: MediaLibrary) => {
    setLastLibraryId(lib.id);
    selectSection({
      kind: "library",
      libraryId: lib.id,
      title: lib.name,
      collectionType: lib.collectionType,
    });
  };

  /** Switches between libraries inside Media without piling entries onto the back stack. */
  const switchLibraryTab = (lib: MediaLibrary) => {
    setLastLibraryId(lib.id);
    nav.replaceTop({
      kind: "library",
      libraryId: lib.id,
      title: lib.name,
      collectionType: lib.collectionType,
    });
    syncRouteState(0);
  };

  const selectMedia = () => {
    const libs = libraries();
    if (libs.length === 0) return;
    const target = libs.find((l) => l.id === lastLibraryId()) ?? libs[0];
    selectLibrary(target);
  };

  const backLabel = createMemo(() => {
    const prev = backRoute();
    switch (prev?.kind) {
      case "home":
        return t("nav.home");
      case "favorites":
        return t("nav.favorites");
      case "library":
        return prev.title;
      case "person":
        return prev.person.name;
      case "detail":
        return prev.titleHint || t("nav.back");
      default:
        return t("nav.back");
    }
  });

  const mobileSectionTitle = createMemo(() => {
    const sec = section();
    switch (sec.kind) {
      case "home":
        return t("nav.home");
      case "favorites":
        return t("nav.favorites");
      case "library":
        return t("nav.media");
      default:
        return t("nav.home");
    }
  });

  const detailTitleHint = createMemo(() => {
    const cur = route();
    if (cur.kind === "person") return t("detail.castAndCrew");
    return cur.kind === "detail" ? (cur.titleHint ?? "") : "";
  });

  const activeServerInitial = createMemo(
    () => (session()?.profile.name.trim()[0] ?? "E").toUpperCase(),
  );

  const focusLibrarySearch = () => {
    if (librarySearchEl?.isConnected) {
      librarySearchEl.focus();
      librarySearchEl.select();
    }
  };

  const handleSignIn = async (params: SignInParams) => {
    const nextSession = await sessionStore.signIn(params);
    imageCache.clear();
    lastSearchItems.clear();
    setServers(sessionStore.getServers());
    setSession(nextSession);
    setAddingServer(false);
    setLoginPrefill({});
    setLastLibraryId(null);
    setHomeData(null);
    resetToHome();
    await loadWorkspaceData();
  };

  const handleEditServer = async (params: SignInParams) => {
    const original = editingServer();
    if (!original || savingServer()) return;
    setSavingServer(true);
    try {
      await sessionStore.editServer(original.id, params);
      const updated = sessionStore.getActiveSession();
      const active = session();
      const editingActive = active?.profile.id === original.id && updated?.profile.id === original.id;
      const connectionChanged = editingActive && (
        updated.profile.serverUrl !== original.serverUrl ||
        updated.profile.userId !== original.userId ||
        updated.profile.trustSelfSigned !== original.trustSelfSigned ||
        updated.token !== active.token
      );
      batch(() => {
        setServers(sessionStore.getServers());
        setEditingServer(null);
        if (editingActive) setSession(updated);
        if (connectionChanged) {
          homeLoadSeq++;
          imageCache.clear();
          lastSearchItems.clear();
          setLastLibraryId(null);
          setLibraries([]);
          setHomeData(null);
          resetToHome();
        }
      });
      showToast(t("login.saved"));
      if (connectionChanged) void loadWorkspaceData();
    } finally {
      setSavingServer(false);
    }
  };

  const handleSwitchServer = async (serverId: string) => {
    const nextSession = await sessionStore.switchServer(serverId);
    imageCache.clear();
    lastSearchItems.clear();
    setServers(sessionStore.getServers());
    if (!nextSession) {
      setSession(null);
      return;
    }
    setSession(nextSession);
    setAddingServer(false);
    setLastLibraryId(null);
    setHomeData(null);
    resetToHome();
    await loadWorkspaceData();
  };

  const handleSignOut = async () => {
    const fallbackSession = await sessionStore.signOut();
    imageCache.clear();
    lastSearchItems.clear();
    setServers(sessionStore.getServers());
    setHomeData(null);
    setLibraries([]);
    setLastLibraryId(null);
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
      const explicitTranscode =
        options?.transcode ?? (prefs.playMethod === "transcode" ? true : false);
      await playback.playItem(item, effectivePlaylist ?? [item], {
        resume: options?.resume ?? item.resumeSeconds > 0,
        mediaSourceId: options?.mediaSourceId,
        transcode: explicitTranscode,
        maxBitrate: prefs.transcodeMaxBitrate,
        audioStreamIndex: options?.audioStreamIndex,
        subtitleStreamIndex: options?.subtitleStreamIndex,
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : t("toast.playbackFailed"));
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
      showToast(t("toast.markedItemPlayed", { name: item.name }));
      void loadWorkspaceData(true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : t("toast.markPlayedFailed"));
    }
  };

  const handleRefresh = () => {
    if (isRefreshing()) return;
    setRefreshSpinning(true);
    if (refreshSpinTimer) clearTimeout(refreshSpinTimer);
    refreshSpinTimer = setTimeout(() => {
      refreshSpinTimer = undefined;
      setRefreshSpinning(false);
    }, 650);
    apiClient()?.clearCache();
    setRefreshToken((n) => n + 1);
    void loadWorkspaceData();
  };

  const handleToggleAutoPlayNext = async () => {
    // Flip the chip at once; a second click reads the flipped value instead of
    // the one still being saved, so it is not lost.
    const autoPlayNext = !preferences().autoPlayNext;
    setPreferences((prev) => ({ ...prev, autoPlayNext }));
    const next = await sessionStore.setPreferences({ autoPlayNext });
    if (preferences().autoPlayNext === autoPlayNext) setPreferences(next);
  };

  const handleChangePlayMethod = async (playMethod: "direct" | "transcode") => {
    const next = await sessionStore.setPreferences({ playMethod });
    setPreferences(next);
    showToast(playMethod === "transcode" ? t("toast.streamModeHls") : t("toast.streamModeDirect"));
  };

  const handleChangeTranscodeBitrate = async (transcodeMaxBitrate: number) => {
    const next = await sessionStore.setPreferences({ transcodeMaxBitrate });
    setPreferences(next);
  };

  // Publish surfaced home content (Continue Watching / Next Up / Latest) to Zoet's Hub.
  createEffect(() => {
    // Track host locale changes so Hub summary copy updates live.
    currentLocale();
    const active = session();
    const data = homeData();
    if (!active) {
      void host.hub
        .publishSummary({
          statusText: t("hub.signInToConnect"),
          items: [],
          updatedAt: Date.now(),
        })
        .catch(() => {});
      return;
    }
    if (!data) return;

    const resumeAndNext = [...data.resume, ...data.nextUp].slice(0, 8);
    const useResumeRow = resumeAndNext.length > 0;
    const sourceItems = useResumeRow
      ? resumeAndNext
      : (data.latestRows[0]?.items ?? []).slice(0, 8);
    const sectionTitle = useResumeRow
      ? data.resume.length > 0
        ? t("home.continueWatching")
        : t("home.nextUp")
      : data.latestRows[0]?.library.name
        ? t("home.latestIn", { name: data.latestRows[0].library.name })
        : t("nav.library");

    const items: HubPreviewItem[] = sourceItems.map((item) => {
      const progress =
        item.durationSeconds > 0 && item.resumeSeconds > 0
          ? Math.min(0.99, Math.max(0.01, item.resumeSeconds / item.durationSeconds))
          : undefined;
      const epCode = item.seriesName ? formatEpisodeCode(item, false) : undefined;
      return {
        id: item.id,
        title: item.seriesName ?? item.name,
        subtitle: item.seriesName
          ? item.name
          : item.productionYear
            ? String(item.productionYear)
            : undefined,
        artworkUrl: useResumeRow
          ? (item.landscape?.url ?? item.poster?.url)
          : (item.poster?.url ?? item.landscape?.url),
        aspect: useResumeRow ? "landscape" : "poster",
        progress,
        badge: epCode,
        actionKind: useResumeRow ? "play" : "open",
      };
    });

    void host.hub
      .publishSummary({
        statusText: active.profile.name,
        sectionTitle,
        items,
        updatedAt: Date.now(),
      })
      .catch(() => {});
  });

  onMount(() => {
    // Initialize derived theme and document lang until host pushes updates.
    applyDerivedThemeState({});
    setLocale(currentLocale());

    const unsubTheme = host.onThemeChange((vars) => {
      applyDerivedThemeState(vars);
    });

    const unsubLocale = host.onLocaleChange((next) => setLocale(next));

    const unsubHubOpen = host.hub.onOpen(({ itemId, actionKind }) => {
      const data = homeData();
      const allKnown = data
        ? [
            ...data.resume,
            ...data.nextUp,
            ...data.latestRows.flatMap((row) => row.items),
          ]
        : [];
      const found = allKnown.find((i) => i.id === itemId) ?? lastSearchItems.get(itemId);
      if (actionKind === "play" && found && (found.type === "Movie" || found.type === "Episode")) {
        void handlePlayItem(found);
        return;
      }
      if (found) {
        handleOpenItem(found);
      } else if (itemId) {
        pushRoute({ kind: "detail", itemId });
      }
    });

    const formatMediaTypeLabel = (type: MediaItem["type"]): string => {
      const isZh = currentLocale() === "zh";
      switch (type) {
        case "Movie":
          return isZh ? "电影" : "Movie";
        case "Series":
          return isZh ? "剧集" : "Series";
        case "Episode":
          return isZh ? "单集" : "Episode";
        case "BoxSet":
          return isZh ? "合集" : "Collection";
        default:
          return type;
      }
    };

    const unsubHubSearch = host.hub.onSearch(async (query, limit) => {
      if (bootPromise) {
        await bootPromise.catch(() => {});
      }
      const api = apiClient();
      if (!api) return [];
      const res = await api.search({ term: query, limit });
      if (api !== apiClient()) return [];
      lastSearchItems.clear();
      const items: PluginSearchItem[] = res.items.map((item) => {
        lastSearchItems.set(item.id, item);
        const epCode = item.seriesName ? formatEpisodeCode(item, false) : undefined;
        const subtitleParts: string[] = [];
        if (item.seriesName) {
          subtitleParts.push(epCode ? `${item.seriesName} · ${epCode}` : item.seriesName);
        } else {
          if (item.productionYear) subtitleParts.push(String(item.productionYear));
          if (item.genres.length > 0) subtitleParts.push(item.genres.slice(0, 2).join(" / "));
        }
        return {
          id: item.id,
          title: item.name,
          subtitle: subtitleParts.join(" · ") || undefined,
          artworkUrl: item.poster?.url ?? item.landscape?.url,
          aspect: item.poster?.url ? "poster" : "landscape",
          mediaType: formatMediaTypeLabel(item.type),
          year: item.productionYear ? String(item.productionYear) : undefined,
          rating:
            typeof item.communityRating === "number" && item.communityRating > 0
              ? item.communityRating.toFixed(1)
              : undefined,
          actionKind: "open",
        };
      });
      return { items, totalCount: res.totalCount };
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

      if (editingServer()) return;
      if (e.key === "/" && !inInput && session() && !addingServer() && librarySearchEl?.isConnected) {
        e.preventDefault();
        focusLibrarySearch();
        return;
      }
      if (e.key === "Escape" && serverSheetOpen()) {
        e.preventDefault();
        setServerSheetOpen(false);
        return;
      }
      if (((e.altKey && e.key === "ArrowLeft") || (e.key === "Escape" && !inInput)) && canGoBack()) {
        e.preventDefault();
        goBack();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    bootPromise = (async () => {
      try {
        const restored = await sessionStore.restore();
        setServers(sessionStore.getServers());
        setPreferences(sessionStore.getPreferences());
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
      unsubLocale();
      unsubHubOpen();
      unsubHubSearch();
      playback.detach();
      imageCache.clear();
      if (toastTimer) clearTimeout(toastTimer);
      if (refreshSpinTimer) clearTimeout(refreshSpinTimer);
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
              notice={loginPrefill().noticeKey ? t(loginPrefill().noticeKey!) : undefined}
              savedServers={servers()}
              canCancel={Boolean(session()) && addingServer()}
              compact={sidebar.compact()}
              onSignIn={handleSignIn}
              onSelectSavedServer={(id) => void handleSwitchServer(id)}
              onCancel={() => setAddingServer(false)}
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
            <Show when={!sidebar.compact()}>
              <Sidebar
                mode={sidebar.mode()}
                width={sidebar.width()}
                section={section()}
                hasLibraries={libraries().length > 0}
                activeServer={session()!.profile}
                servers={servers()}
                connectionStatus={connectionStatus()}
                preferences={preferences()}
                onToggleSidebar={sidebar.toggle}
                onResizeWidth={sidebar.setWidth}
                onResizeStateChange={sidebar.setResizing}
                onResetWidth={sidebar.resetWidth}
                onSelectHome={resetToHome}
                onSelectFavorites={() => selectSection({ kind: "favorites" })}
                onSelectMedia={selectMedia}
                onSwitchServer={(id) => void handleSwitchServer(id)}
                onEditServer={setEditingServer}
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
            </Show>

            <div class="zs-main" classList={{ "is-detail-route": route().kind === "detail" }}>
              <Show
                when={sidebar.compact()}
                fallback={
                  <Show when={canGoBack()}>
                    <div class="zs-main-bar" classList={{ "is-overlay": route().kind === "detail" }}>
                      <button
                        type="button"
                        class="zs-back-btn"
                        title={t("nav.backShortcut")}
                        aria-label={t("nav.backTo", { target: backLabel() })}
                        onClick={goBack}
                      >
                        <ChevronLeftIcon size={16} />
                        <span class="zs-back-label">{backLabel()}</span>
                      </button>
                    </div>
                  </Show>
                }
              >
                <Show
                  when={canGoBack()}
                  fallback={
                    <header class="zs-mobile-header">
                      <div class="zs-mobile-header-top">
                        <h1 class="zs-mobile-title">{mobileSectionTitle()}</h1>
                        <div class="zs-mobile-actions">
                          <button
                            type="button"
                            class="zs-mobile-circle-btn"
                            aria-label={t("sidebar.refreshLibrary")}
                            title={t("sidebar.refreshLibrary")}
                            aria-busy={isRefreshing()}
                            onClick={handleRefresh}
                          >
                            <RefreshIcon size={16} class={isRefreshing() ? "is-spinning" : ""} />
                          </button>
                          <button
                            type="button"
                            class="zs-mobile-circle-btn emby-mobile-avatar-btn"
                            aria-label={t("sidebar.serverAria", { name: session()!.profile.name })}
                            title={session()!.profile.name}
                            onClick={() => setServerSheetOpen(true)}
                          >
                            <span>{activeServerInitial()}</span>
                            <Show when={connectionStatus() === "offline"}>
                              <span class="emby-mobile-avatar-dot is-offline" />
                            </Show>
                          </button>
                        </div>
                      </div>

                      <div class="zs-mobile-seg" role="tablist" aria-label={t("nav.navigation")}>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={section().kind === "home"}
                          class="zs-mobile-seg-btn"
                          classList={{ "is-selected": section().kind === "home" }}
                          onClick={resetToHome}
                        >
                          {t("nav.home")}
                        </button>
                        <Show when={libraries().length > 0}>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={section().kind === "library"}
                            class="zs-mobile-seg-btn"
                            classList={{ "is-selected": section().kind === "library" }}
                            onClick={selectMedia}
                          >
                            {t("nav.media")}
                          </button>
                        </Show>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={section().kind === "favorites"}
                          class="zs-mobile-seg-btn"
                          classList={{ "is-selected": section().kind === "favorites" }}
                          onClick={() => selectSection({ kind: "favorites" })}
                        >
                          {t("nav.favorites")}
                        </button>
                      </div>
                    </header>
                  }
                >
                  <header class="zs-mobile-header is-detail">
                    <div class="zs-mobile-header-detail">
                      <div class="zs-mobile-detail-left">
                        <button
                          type="button"
                          class="zs-mobile-back-btn"
                          aria-label={t("nav.backTo", { target: backLabel() })}
                          onClick={goBack}
                        >
                          <ChevronLeftIcon size={20} />
                          <span class="zs-mobile-back-label">{backLabel()}</span>
                        </button>
                      </div>
                      <h1 class="zs-mobile-detail-title">{detailTitleHint()}</h1>
                      <div class="zs-mobile-detail-right">
                        <button
                          type="button"
                          class="zs-mobile-circle-btn"
                          aria-label={t("sidebar.refreshLibrary")}
                          title={t("sidebar.refreshLibrary")}
                          aria-busy={isRefreshing()}
                          onClick={handleRefresh}
                        >
                          <RefreshIcon size={15} class={isRefreshing() ? "is-spinning" : ""} />
                        </button>
                        <button
                          type="button"
                          class="zs-mobile-circle-btn emby-mobile-avatar-btn"
                          aria-label={t("sidebar.serverAria", { name: session()!.profile.name })}
                          onClick={() => setServerSheetOpen(true)}
                        >
                          <span>{activeServerInitial()}</span>
                          <Show when={connectionStatus() === "offline"}>
                            <span class="emby-mobile-avatar-dot is-offline" />
                          </Show>
                        </button>
                      </div>
                    </div>
                  </header>
                </Show>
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
                          libraries={libraries()}
                          onSelectLibrary={switchLibraryTab}
                          compact={sidebar.compact()}
                          refreshToken={refreshToken()}
                          searchInputRef={(el) => {
                            librarySearchEl = el;
                          }}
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
                      title={t("nav.favorites")}
                      collectionType="mixed"
                      favoritesOnly
                      compact={sidebar.compact()}
                      refreshToken={refreshToken()}
                      searchInputRef={(el) => {
                        librarySearchEl = el;
                      }}
                      onOpenItem={handleOpenItem}
                      onQuickPlay={(item) => void handlePlayItem(item)}
                      onUnauthorized={handleUnauthorized}
                      proxyCache={imageCache}
                      proxyHeaders={proxyHeaders()}
                      useProxy={useProxy()}
                    />
                  </Match>

                  <Match when={route().kind === "person" && apiClient()}>
                    {(_) => {
                      const person = () => (route() as Extract<Route, { kind: "person" }>).person;
                      const entry = nav.current();
                      return (
                        <LibraryView
                          api={apiClient()!}
                          person={person()}
                          historyEntry={entry}
                          libraryId=""
                          title={t("person.works", { name: person().name })}
                          collectionType="mixed"
                          compact={sidebar.compact()}
                          refreshToken={refreshToken()}
                          searchInputRef={(el) => { librarySearchEl = el; }}
                          onReady={() => restoreScroll(entry)}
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

                  <Match when={route().kind === "detail" && apiClient()}>
                    {(_) => {
                      const r = () => route() as Extract<Route, { kind: "detail" }>;
                      return (
                        <DetailView
                          api={apiClient()!}
                          itemId={r().itemId}
                          initialExpanded={nav.current().overviewExpanded}
                          onReady={() => restoreScroll()}
                          onOpenPerson={(person) => pushRoute({ kind: "person", person })}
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
                </Switch>
              </main>
            </div>
          </div>

          <Show when={sidebar.compact() && serverSheetOpen() && session()}>
            {(active) => (
              <MobileServerSheet
                activeServer={active().profile}
                servers={servers()}
                connectionStatus={connectionStatus()}
                preferences={preferences()}
                onClose={() => setServerSheetOpen(false)}
                onSwitchServer={(id) => void handleSwitchServer(id)}
                onEditServer={setEditingServer}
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
            )}
          </Show>
        </Show>
      </Show>

      <Show when={editingServer()} keyed>
        {(profile) => (
          <dialog
            ref={(dialog) => queueMicrotask(() => { if (dialog.isConnected) dialog.showModal(); })}
            class="server-editor"
            aria-label={t("login.editServerTitle")}
            onCancel={(event) => {
              event.preventDefault();
              if (!savingServer()) setEditingServer(null);
            }}
          >
            <LoginView
              editing={profile}
              canCancel
              savedServers={[]}
              compact={sidebar.compact()}
              onSignIn={handleEditServer}
              onCancel={() => setEditingServer(null)}
            />
          </dialog>
        )}
      </Show>

      <Show when={toast()}>
        <div class="toast-pill" role="status" aria-live="polite">
          {toast()}
        </div>
      </Show>
    </div>
  );
}
