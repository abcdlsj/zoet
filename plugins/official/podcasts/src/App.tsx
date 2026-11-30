import { createZoetHost, type HubPreviewItem } from "@zoet/plugin-sdk";
import { createEffect, createMemo, createSignal, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import {
  CheckIcon,
  ChevronLeftIcon,
  MoreHorizontalIcon,
  OpmlIcon,
  RefreshIcon,
  TrashIcon,
} from "./components/Icons.tsx";
import { NowPlayingBar } from "./components/NowPlayingBar.tsx";
import { OpmlModal } from "./components/OpmlModal.tsx";
import { type PodSection, Sidebar } from "./components/Sidebar.tsx";
import { formatTimecode } from "./lib/format.ts";
import { currentLocale, setLocale, t } from "./lib/i18n.ts";
import { createSidebarState } from "./lib/sidebarState.ts";
import { applyDerivedThemeState } from "./lib/theme.ts";
import { type NowPlayingState, PodcastPlaybackController } from "./state/playbackController.ts";
import { type PodcastStateSnapshot, PodcastStore } from "./state/podcastStore.ts";
import { DEFAULT_PODCAST_SETTINGS, type PodcastEpisode } from "./types.ts";
import { DiscoverView } from "./views/DiscoverView.tsx";
import { LibraryView } from "./views/LibraryView.tsx";
import { QueueView } from "./views/QueueView.tsx";
import { ShowView } from "./views/ShowView.tsx";

type PodRoute =
  | { kind: "queue" }
  | { kind: "library" }
  | { kind: "discover" }
  | { kind: "show"; feedUrl: string; returnTo: PodSection };

function sectionLabel(section: PodSection): string {
  switch (section) {
    case "queue":
      return t("nav.upNext");
    case "library":
      return t("nav.library");
    case "discover":
      return t("nav.discover");
  }
}

export function App() {
  const host = createZoetHost();
  const store = new PodcastStore(host);
  const player = new PodcastPlaybackController(host, store);
  const sidebar = createSidebarState(host);

  const [booting, setBooting] = createSignal(true);
  const [snap, setSnap] = createSignal<PodcastStateSnapshot>({
    shows: [],
    episodesByFeed: {},
    progress: {},
    queue: [],
    settings: { ...DEFAULT_PODCAST_SETTINGS },
  });
  const [nowPlaying, setNowPlaying] = createSignal<NowPlayingState | null>(null);
  const [route, setRoute] = createSignal<PodRoute>({ kind: "queue" });
  const [refreshingAll, setRefreshingAll] = createSignal(false);
  const [refreshingShow, setRefreshingShow] = createSignal(false);
  const [opmlOpen, setOpmlOpen] = createSignal(false);
  const [showActionsOpen, setShowActionsOpen] = createSignal(false);
  const [confirmSheetUnsub, setConfirmSheetUnsub] = createSignal(false);
  const [toast, setToast] = createSignal("");

  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let scrollEl: HTMLElement | undefined;

  const showToast = (msg: string) => {
    if (toastTimer) clearTimeout(toastTimer);
    setToast(msg);
    toastTimer = setTimeout(() => setToast(""), 2600);
  };

  const subscribedUrls = createMemo(() => new Set(snap().shows.map((s) => s.feedUrl)));

  const sortedShows = createMemo(() =>
    [...snap().shows].sort((a, b) => a.title.localeCompare(b.title)),
  );

  const queueItems = createMemo(() => {
    const s = snap();
    return s.queue
      .map((entry) => {
        const show = s.shows.find((sh) => sh.feedUrl === entry.feedUrl);
        const episode = (s.episodesByFeed[entry.feedUrl] ?? []).find(
          (ep) => ep.id === entry.episodeId,
        );
        return show && episode ? { entry, episode, show } : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  });

  const allEpisodes = createMemo(() => {
    const s = snap();
    const list: Array<{ episode: PodcastEpisode; show: (typeof s.shows)[number] }> = [];
    for (const show of s.shows) {
      for (const episode of s.episodesByFeed[show.feedUrl] ?? []) {
        list.push({ episode, show });
      }
    }
    list.sort((a, b) => b.episode.publishedAt - a.episode.publishedAt);
    return list.slice(0, 120);
  });

  const unplayedCounts = createMemo(() => {
    const s = snap();
    const counts: Record<string, number> = {};
    for (const show of s.shows) counts[show.feedUrl] = store.getUnplayedCount(show.feedUrl);
    return counts;
  });

  const activeShow = createMemo(() => {
    const r = route();
    if (r.kind !== "show") return undefined;
    return snap().shows.find((s) => s.feedUrl === r.feedUrl);
  });

  const scrollToTop = () => {
    requestAnimationFrame(() => {
      if (scrollEl) scrollEl.scrollTop = 0;
    });
  };

  const selectSection = (section: PodSection) => {
    sidebar.dismissOverlay();
    setShowActionsOpen(false);
    setConfirmSheetUnsub(false);
    setRoute({ kind: section });
    scrollToTop();
  };

  const openShow = (feedUrl: string) => {
    const cur = route();
    const returnTo = cur.kind === "show" ? cur.returnTo : cur.kind;
    sidebar.dismissOverlay();
    setShowActionsOpen(false);
    setConfirmSheetUnsub(false);
    setRoute({ kind: "show", feedUrl, returnTo });
    scrollToTop();
  };

  const goBack = () => {
    const r = route();
    setShowActionsOpen(false);
    setConfirmSheetUnsub(false);
    if (r.kind === "show") {
      setRoute({ kind: r.returnTo });
    }
  };

  const handleSubscribeUrl = async (feedUrl: string) => {
    const { show } = await store.subscribe(feedUrl);
    showToast(t("toast.subscribed", { title: show.title }));
    openShow(show.feedUrl);
  };

  const minSpinDelay = (ms = 650) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  const handleRefreshAll = async () => {
    if (refreshingAll() || snap().shows.length === 0) return;
    setRefreshingAll(true);
    try {
      const [res] = await Promise.all([store.refreshAll(), minSpinDelay()]);
      if (res.newEpisodes > 0) {
        showToast(
          t(res.newEpisodes === 1 ? "toast.foundNewEpisodeOne" : "toast.foundNewEpisodes", {
            count: res.newEpisodes,
          }),
        );
      } else if (res.failed > 0) {
        showToast(t("toast.refreshedWithFailures", { count: res.failed }));
      } else {
        showToast(t("toast.allUpToDate"));
      }
    } finally {
      setRefreshingAll(false);
    }
  };

  const handleRefreshSingle = async (feedUrl: string) => {
    if (refreshingShow()) return;
    setRefreshingShow(true);
    try {
      const [res] = await Promise.all([store.refreshShow(feedUrl), minSpinDelay()]);
      if (res.status === "not-modified") {
        showToast(t("toast.feedUnchanged"));
      } else if (res.newEpisodes > 0) {
        showToast(
          t(res.newEpisodes === 1 ? "toast.foundNewEpisodeOne" : "toast.foundNewEpisodes", {
            count: res.newEpisodes,
          }),
        );
      } else {
        showToast(t("toast.feedRefreshed"));
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : t("toast.refreshFailed"));
    } finally {
      setRefreshingShow(false);
    }
  };

  const handlePlayEpisode = async (episode: PodcastEpisode, resume = true) => {
    try {
      await player.playEpisode(episode, { resume });
    } catch (err) {
      showToast(err instanceof Error ? err.message : t("toast.playbackFailed"));
    }
  };

  const handleSeekChapter = async (episode: PodcastEpisode, startSeconds: number) => {
    const cur = nowPlaying();
    if (cur && cur.episode.feedUrl === episode.feedUrl && cur.episode.id === episode.id) {
      await player.seek(startSeconds);
      return;
    }
    await store.updateProgress(episode.feedUrl, episode.id, startSeconds, episode.durationSeconds);
    await handlePlayEpisode(episode, true);
  };

  const handleTogglePlayed = async (episode: PodcastEpisode) => {
    const cur = store.getProgress(episode.feedUrl, episode.id);
    const next = !cur?.played;
    await store.setPlayed(episode.feedUrl, episode.id, next);
    showToast(next ? t("toast.markedPlayed") : t("toast.markedUnplayed"));
  };

  // Publish Up Next / Recent Episodes to Zoet's Hub so mobile Home surfaces podcast content.
  createEffect(() => {
    currentLocale();
    const s = snap();
    const np = nowPlaying();
    const q = queueItems();
    const recent = allEpisodes().filter((entry) => !s.progress[`${entry.show.feedUrl}::${entry.episode.id}`]?.played);

    const sourceList = q.length > 0 ? q.slice(0, 4) : recent.slice(0, 4);
    const sectionTitle = q.length > 0 ? t("nav.upNext") : t("hub.recentEpisodes");
    const statusText = np
      ? t("hub.playingShow", { show: np.show.title })
      : q.length > 0
        ? t("hub.inUpNext", { count: q.length })
        : s.shows.length > 0
          ? t(s.shows.length === 1 ? "hub.showCountOne" : "hub.showCount", {
              count: s.shows.length,
            })
          : t("hub.discoverAndSubscribe");

    const items: HubPreviewItem[] = sourceList.map(({ episode, show }) => {
      const prog = store.getProgress(show.feedUrl, episode.id);
      const dur = prog?.durationSeconds || episode.durationSeconds || 0;
      const pos = prog?.positionSeconds || 0;
      const progress = dur > 0 && pos > 0 ? Math.min(0.99, pos / dur) : undefined;
      const badge =
        dur > 0
          ? pos > 0
            ? t("time.timecodeLeft", { time: formatTimecode(Math.max(0, dur - pos)) })
            : formatTimecode(dur)
          : undefined;
      return {
        id: `${show.feedUrl}::${episode.id}`,
        title: episode.title,
        subtitle: show.title,
        artworkUrl: episode.artworkUrl ?? show.artworkUrl,
        aspect: "square",
        progress,
        badge,
        actionKind: "play",
      };
    });

    void host.hub
      .publishSummary({
        statusText,
        sectionTitle,
        items,
        updatedAt: Date.now(),
      })
      .catch(() => {});
  });

  onMount(() => {
    applyDerivedThemeState({});
    const unsubTheme = host.onThemeChange((vars) => applyDerivedThemeState(vars));
    const unsubLocale = host.onLocaleChange((next) => setLocale(next));
    const unsubStore = store.subscribeListener(() => setSnap(store.snapshot()));
    const unsubPlayer = player.onChange((st) => setNowPlaying(st));
    const unsubHubOpen = host.hub.onOpen(({ itemId, actionKind }) => {
      const sep = itemId.indexOf("::");
      if (sep <= 0) return;
      const feedUrl = itemId.slice(0, sep);
      const episodeId = itemId.slice(sep + 2);
      const ep = (snap().episodesByFeed[feedUrl] ?? []).find((e) => e.id === episodeId);
      if (actionKind === "play" && ep) {
        void handlePlayEpisode(ep, true);
        return;
      }
      if (snap().shows.some((sh) => sh.feedUrl === feedUrl)) {
        openShow(feedUrl);
      }
    });
    player.attach();

    // Advance smooth local playhead between 0.1 Hz host progress callbacks.
    const clockTimer = setInterval(() => {
      player.tickLocalClock(0.5);
    }, 500);

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        Boolean(target?.isContentEditable);
      if (e.key === "Escape" && showActionsOpen()) {
        setShowActionsOpen(false);
        setConfirmSheetUnsub(false);
        return;
      }
      if (e.key === "Escape" && opmlOpen()) {
        setOpmlOpen(false);
        return;
      }
      if (!inInput && e.key === "Escape" && route().kind === "show") {
        goBack();
        return;
      }
      if (!inInput && e.key === " " && nowPlaying()) {
        e.preventDefault();
        void player.togglePause();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    void (async () => {
      try {
        const initial = await store.restore();
        setSnap(initial);
        if (initial.shows.length === 0) {
          setRoute({ kind: "discover" });
        }
      } finally {
        setBooting(false);
      }
    })();

    onCleanup(() => {
      clearInterval(clockTimer);
      window.removeEventListener("keydown", onKeyDown);
      unsubTheme();
      unsubLocale();
      unsubStore();
      unsubPlayer();
      unsubHubOpen();
      player.detach();
      if (toastTimer) clearTimeout(toastTimer);
      host.dispose();
    });
  });

  return (
    <div class="pod-root">
      <div
        class="zs-layout"
        data-sidebar-mode={sidebar.mode()}
        data-compact={sidebar.compact() ? "true" : undefined}
      >
        <Show when={!sidebar.compact()}>
          <Sidebar
            mode={sidebar.mode()}
            section={route().kind === "show" ? null : (route().kind as PodSection)}
            activeFeedUrl={activeShow()?.feedUrl ?? null}
            shows={sortedShows()}
            queueCount={snap().queue.length}
            unplayedCounts={unplayedCounts()}
            refreshing={refreshingAll()}
            onToggleSidebar={sidebar.toggle}
            onSelectSection={selectSection}
            onOpenShow={openShow}
            onRefreshAll={() => void handleRefreshAll()}
            onOpenOpml={() => {
              sidebar.dismissOverlay();
              setOpmlOpen(true);
            }}
          />
          <Show when={sidebar.mode() === "overlay"}>
            <div class="zs-scrim" onClick={sidebar.dismissOverlay} />
          </Show>
        </Show>

        <div class="zs-main">
          <Show
            when={sidebar.compact()}
            fallback={
              <Show
                when={
                  route().kind === "show"
                    ? (route() as Extract<PodRoute, { kind: "show" }>)
                    : null
                }
              >
                {(r) => (
                  <div class="zs-main-bar">
                    <button
                      type="button"
                      class="zs-back-btn"
                      title={t("nav.backShortcut")}
                      aria-label={t("nav.backTo", { section: sectionLabel(r().returnTo) })}
                      onClick={goBack}
                    >
                      <ChevronLeftIcon size={16} />
                      <span class="zs-back-label">{sectionLabel(r().returnTo)}</span>
                    </button>
                  </div>
                )}
              </Show>
            }
          >
            <Show
              when={
                route().kind === "show"
                  ? (route() as Extract<PodRoute, { kind: "show" }>)
                  : null
              }
              fallback={
                <header class="zs-mobile-header">
                  <div class="zs-mobile-header-top">
                    <h1 class="zs-mobile-title">
                      {sectionLabel(route().kind as PodSection)}
                    </h1>
                    <div class="zs-mobile-actions">
                      <button
                        type="button"
                        class="zs-mobile-circle-btn"
                        aria-label={t("sidebar.refreshAll")}
                        title={t("sidebar.refreshAllTitle")}
                        disabled={snap().shows.length === 0}
                        aria-busy={refreshingAll()}
                        onClick={() => void handleRefreshAll()}
                      >
                        <RefreshIcon size={16} class={refreshingAll() ? "is-spinning" : ""} />
                      </button>
                      <button
                        type="button"
                        class="zs-mobile-circle-btn"
                        aria-label={t("sidebar.opml")}
                        title={t("sidebar.opmlTitle")}
                        onClick={() => setOpmlOpen(true)}
                      >
                        <OpmlIcon size={16} />
                      </button>
                    </div>
                  </div>

                  <div class="zs-mobile-seg" role="tablist" aria-label={t("nav.sections")}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={route().kind === "queue"}
                      class="zs-mobile-seg-btn"
                      classList={{ "is-selected": route().kind === "queue" }}
                      onClick={() => selectSection("queue")}
                    >
                      <span>{t("nav.upNext")}</span>
                      <Show when={snap().queue.length > 0}>
                        <span class="zs-mobile-seg-badge">
                          {snap().queue.length > 99 ? "99+" : snap().queue.length}
                        </span>
                      </Show>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={route().kind === "library"}
                      class="zs-mobile-seg-btn"
                      classList={{ "is-selected": route().kind === "library" }}
                      onClick={() => selectSection("library")}
                    >
                      <span>{t("nav.library")}</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={route().kind === "discover"}
                      class="zs-mobile-seg-btn"
                      classList={{ "is-selected": route().kind === "discover" }}
                      onClick={() => selectSection("discover")}
                    >
                      <span>{t("nav.discover")}</span>
                    </button>
                  </div>
                </header>
              }
            >
              {(r) => (
                <header class="zs-mobile-header is-detail">
                  <div class="zs-mobile-header-detail">
                    <div class="zs-mobile-detail-left">
                      <button
                        type="button"
                        class="zs-mobile-back-btn"
                        aria-label={t("nav.backTo", { section: sectionLabel(r().returnTo) })}
                        onClick={goBack}
                      >
                        <ChevronLeftIcon size={20} />
                        <span class="zs-mobile-back-label">{sectionLabel(r().returnTo)}</span>
                      </button>
                    </div>
                    <h1 class="zs-mobile-detail-title">{activeShow()?.title ?? ""}</h1>
                    <div class="zs-mobile-detail-right">
                      <Show when={activeShow()}>
                        {(show) => (
                          <>
                            <button
                              type="button"
                              class="zs-mobile-circle-btn"
                              aria-label={t("show.refreshFeed")}
                              aria-busy={refreshingShow()}
                              onClick={() => void handleRefreshSingle(show().feedUrl)}
                            >
                              <RefreshIcon size={15} class={refreshingShow() ? "is-spinning" : ""} />
                            </button>
                            <button
                              type="button"
                              class="zs-mobile-circle-btn"
                              aria-label={t("show.moreActions")}
                              onClick={() => {
                                setConfirmSheetUnsub(false);
                                setShowActionsOpen(true);
                              }}
                            >
                              <MoreHorizontalIcon size={16} />
                            </button>
                          </>
                        )}
                      </Show>
                    </div>
                  </div>
                </header>
              )}
            </Show>
          </Show>

          <main ref={scrollEl} class="pod-scroll" classList={{ "has-player": nowPlaying() !== null }}>
            <Show
              when={!booting()}
              fallback={
                <div class="boot-stage">
                  <div class="boot-spinner" />
                </div>
              }
            >
              <Switch>
                <Match when={route().kind === "queue"}>
                  <QueueView
                    queueItems={queueItems()}
                    allEpisodes={allEpisodes()}
                    progressMap={snap().progress}
                    nowPlaying={nowPlaying()}
                    playbackSpeed={snap().settings.playbackSpeed}
                    hasSubscriptions={snap().shows.length > 0}
                    onPlayEpisode={(ep, resume) => void handlePlayEpisode(ep, resume)}
                    onTogglePause={() => void player.togglePause()}
                    onSeekChapter={(ep, s) => void handleSeekChapter(ep, s)}
                    onTogglePlayed={(ep) => void handleTogglePlayed(ep)}
                    onEnqueueNext={(ep) => {
                      void store.enqueueNext(ep.feedUrl, ep.id);
                      showToast(t("toast.playingNext"));
                    }}
                    onEnqueueLast={(ep) => {
                      void store.enqueueLast(ep.feedUrl, ep.id);
                      showToast(t("toast.addedToQueue"));
                    }}
                    onRemoveFromQueue={(ep) => void store.removeFromQueue(ep.feedUrl, ep.id)}
                    onMoveQueue={(from, to) => void store.moveQueueItem(from, to)}
                    onClearQueue={() => void store.clearQueue()}
                    onOpenShow={openShow}
                    onLoadChapters={(ep) => void store.ensureEpisodeChapters(ep.feedUrl, ep.id)}
                    onGoDiscover={() => selectSection("discover")}
                    onOpenOpml={() => setOpmlOpen(true)}
                  />
                </Match>

                <Match when={route().kind === "library"}>
                  <LibraryView
                    shows={sortedShows()}
                    episodesByFeed={snap().episodesByFeed}
                    compact={sidebar.compact()}
                    getUnplayedCount={(url) => store.getUnplayedCount(url)}
                    onOpenShow={openShow}
                    onGoDiscover={() => selectSection("discover")}
                    onOpenOpml={() => setOpmlOpen(true)}
                  />
                </Match>

                <Match when={route().kind === "show" && activeShow()}>
                  {(show) => (
                    <ShowView
                      show={show()}
                      episodes={snap().episodesByFeed[show().feedUrl] ?? []}
                      progressMap={snap().progress}
                      queue={snap().queue}
                      nowPlaying={nowPlaying()}
                      refreshing={refreshingShow()}
                      compact={sidebar.compact()}
                      onRefresh={() => void handleRefreshSingle(show().feedUrl)}
                      onMarkAllPlayed={() => {
                        void store.markAllPlayed(show().feedUrl, true);
                        showToast(t("toast.markedAllPlayed"));
                      }}
                      onUnsubscribe={() => {
                        const url = show().feedUrl;
                        void store.unsubscribe(url);
                        setRoute({ kind: "library" });
                        showToast(t("toast.unsubscribed", { title: show().title }));
                      }}
                      onPlayEpisode={(ep, resume) => void handlePlayEpisode(ep, resume)}
                      onTogglePause={() => void player.togglePause()}
                      onSeekChapter={(ep, s) => void handleSeekChapter(ep, s)}
                      onTogglePlayed={(ep) => void handleTogglePlayed(ep)}
                      onEnqueueNext={(ep) => {
                        void store.enqueueNext(ep.feedUrl, ep.id);
                        showToast(t("toast.playingNext"));
                      }}
                      onEnqueueLast={(ep) => {
                        void store.enqueueLast(ep.feedUrl, ep.id);
                        showToast(t("toast.addedToQueue"));
                      }}
                      onRemoveFromQueue={(ep) => void store.removeFromQueue(ep.feedUrl, ep.id)}
                      onLoadChapters={(ep) => void store.ensureEpisodeChapters(ep.feedUrl, ep.id)}
                    />
                  )}
                </Match>

                <Match when={route().kind === "discover"}>
                  <DiscoverView
                    client={store.getFeedClient()}
                    subscribedUrls={subscribedUrls()}
                    compact={sidebar.compact()}
                    onSubscribeUrl={handleSubscribeUrl}
                    onOpenShow={openShow}
                  />
                </Match>
              </Switch>
            </Show>
          </main>

          <Show when={nowPlaying()}>
            {(st) => (
              <NowPlayingBar
                state={st()}
                compact={sidebar.compact()}
                skipBackSeconds={snap().settings.skipBackSeconds}
                skipForwardSeconds={snap().settings.skipForwardSeconds}
                hasNextInQueue={snap().queue.length > 0}
                onTogglePause={() => void player.togglePause()}
                onSkipBack={() => void player.skipRelative(-snap().settings.skipBackSeconds)}
                onSkipForward={() => void player.skipRelative(snap().settings.skipForwardSeconds)}
                onSeek={(s) => void player.seek(s)}
                onSetSpeed={(speed) => void player.setSpeed(speed)}
                onSetSleepTimer={(mode) => {
                  player.setSleepTimer(mode);
                  showToast(
                    mode === "off"
                      ? t("toast.sleepOff")
                      : mode === "endOfEpisode"
                        ? t("toast.sleepEndOfEpisode")
                        : t("toast.sleepMinutes", { minutes: mode }),
                  );
                }}
                onPlayNext={() => void player.playNextInQueue()}
                onStop={() => void player.stop()}
                onOpenShow={openShow}
              />
            )}
          </Show>

          <Show when={toast()}>
            <div class="toast-pill" role="status" aria-live="polite">
              {toast()}
            </div>
          </Show>
        </div>
      </div>

      <Show when={showActionsOpen() && activeShow()}>
        {(show) => (
          <div
            class="zs-sheet-backdrop"
            onClick={() => {
              setShowActionsOpen(false);
              setConfirmSheetUnsub(false);
            }}
          >
            <div
              class="zs-sheet"
              role="dialog"
              aria-modal="true"
              aria-label={t("show.moreActions")}
              onClick={(e) => e.stopPropagation()}
            >
              <div class="zs-sheet-handle" />
              <div class="zs-sheet-header">
                <h2 class="zs-sheet-title">{show().title}</h2>
                <button
                  type="button"
                  class="zs-sheet-done"
                  onClick={() => {
                    setShowActionsOpen(false);
                    setConfirmSheetUnsub(false);
                  }}
                >
                  {t("player.done")}
                </button>
              </div>
              <div class="zs-sheet-card">
                <button
                  type="button"
                  class="zs-sheet-row"
                  disabled={refreshingShow()}
                  onClick={() => {
                    setShowActionsOpen(false);
                    void handleRefreshSingle(show().feedUrl);
                  }}
                >
                  <span class="zs-sheet-row-main">
                    <span class="zs-sheet-row-icon">
                      <RefreshIcon size={15} class={refreshingShow() ? "is-spinning" : ""} />
                    </span>
                    <span class="zs-sheet-row-title">
                      {refreshingShow() ? t("show.refreshing") : t("show.refreshFeed")}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  class="zs-sheet-row"
                  onClick={() => {
                    setShowActionsOpen(false);
                    void store.markAllPlayed(show().feedUrl, true);
                    showToast(t("toast.markedAllPlayed"));
                  }}
                >
                  <span class="zs-sheet-row-main">
                    <span class="zs-sheet-row-icon">
                      <CheckIcon size={15} />
                    </span>
                    <span class="zs-sheet-row-title">{t("show.markAllPlayed")}</span>
                  </span>
                </button>
              </div>
              <div class="zs-sheet-card">
                <button
                  type="button"
                  class="zs-sheet-row is-danger"
                  onClick={() => {
                    if (confirmSheetUnsub()) {
                      const url = show().feedUrl;
                      const title = show().title;
                      setShowActionsOpen(false);
                      setConfirmSheetUnsub(false);
                      void store.unsubscribe(url);
                      setRoute({ kind: "library" });
                      showToast(t("toast.unsubscribed", { title }));
                    } else {
                      setConfirmSheetUnsub(true);
                    }
                  }}
                >
                  <span class="zs-sheet-row-main">
                    <span class="zs-sheet-row-icon">
                      <TrashIcon size={15} />
                    </span>
                    <span class="zs-sheet-row-title">
                      {confirmSheetUnsub() ? t("show.confirmUnsubscribe") : t("show.unsubscribe")}
                    </span>
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}
      </Show>

      <Show when={opmlOpen()}>
        <OpmlModal
          showCount={snap().shows.length}
          compact={sidebar.compact()}
          exportXml={() => store.exportOpmlXml()}
          onImport={(xml) => store.importOpmlXml(xml)}
          onClose={() => setOpmlOpen(false)}
          onNotify={showToast}
        />
      </Show>
    </div>
  );
}
