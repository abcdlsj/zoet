import { createZoetHost } from "@zoet/plugin-sdk";
import { createMemo, createSignal, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { ChevronLeftIcon } from "./components/Icons.tsx";
import { NowPlayingBar } from "./components/NowPlayingBar.tsx";
import { OpmlModal } from "./components/OpmlModal.tsx";
import { type PodSection, Sidebar } from "./components/Sidebar.tsx";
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

const SECTION_LABELS: Record<PodSection, string> = {
  queue: "Up Next",
  library: "Library",
  discover: "Discover",
};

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
    setRoute({ kind: section });
    scrollToTop();
  };

  const openShow = (feedUrl: string) => {
    const cur = route();
    const returnTo = cur.kind === "show" ? cur.returnTo : cur.kind;
    sidebar.dismissOverlay();
    setRoute({ kind: "show", feedUrl, returnTo });
    scrollToTop();
  };

  const goBack = () => {
    const r = route();
    if (r.kind === "show") {
      setRoute({ kind: r.returnTo });
    }
  };

  const handleSubscribeUrl = async (feedUrl: string) => {
    const { show } = await store.subscribe(feedUrl);
    showToast(`Subscribed to ${show.title}`);
    openShow(show.feedUrl);
  };

  const handleRefreshAll = async () => {
    if (refreshingAll() || snap().shows.length === 0) return;
    setRefreshingAll(true);
    try {
      const res = await store.refreshAll();
      if (res.newEpisodes > 0) {
        showToast(
          `Found ${res.newEpisodes} new ${res.newEpisodes === 1 ? "episode" : "episodes"}`,
        );
      } else if (res.failed > 0) {
        showToast(`Refreshed (${res.failed} failed)`);
      } else {
        showToast("All feeds up to date");
      }
    } finally {
      setRefreshingAll(false);
    }
  };

  const handleRefreshSingle = async (feedUrl: string) => {
    setRefreshingShow(true);
    try {
      const res = await store.refreshShow(feedUrl);
      if (res.status === "not-modified") {
        showToast("Feed unchanged (cached)");
      } else if (res.newEpisodes > 0) {
        showToast(`${res.newEpisodes} new episodes found`);
      } else {
        showToast("Feed refreshed");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to refresh feed");
    } finally {
      setRefreshingShow(false);
    }
  };

  const handlePlayEpisode = async (episode: PodcastEpisode, resume = true) => {
    try {
      await player.playEpisode(episode, { resume });
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Playback failed");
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
    showToast(next ? "Marked as played" : "Marked as unplayed");
  };

  onMount(() => {
    applyDerivedThemeState({});
    const unsubTheme = host.onThemeChange((vars) => applyDerivedThemeState(vars));
    const unsubStore = store.subscribeListener(() => setSnap(store.snapshot()));
    const unsubPlayer = player.onChange((st) => setNowPlaying(st));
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
      unsubStore();
      unsubPlayer();
      player.detach();
      if (toastTimer) clearTimeout(toastTimer);
      host.dispose();
    });
  });

  return (
    <div class="pod-root">
      <div class="zs-layout" data-sidebar-mode={sidebar.mode()}>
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

        <div class="zs-main">
          <Show when={route().kind === "show" ? (route() as Extract<PodRoute, { kind: "show" }>) : null}>
            {(r) => (
              <div class="zs-main-bar">
                <button
                  type="button"
                  class="zs-back-btn"
                  title="Back (Esc)"
                  aria-label={`Back to ${SECTION_LABELS[r().returnTo]}`}
                  onClick={goBack}
                >
                  <ChevronLeftIcon size={16} />
                  <span class="zs-back-label">{SECTION_LABELS[r().returnTo]}</span>
                </button>
              </div>
            )}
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
                      showToast("Playing next");
                    }}
                    onEnqueueLast={(ep) => {
                      void store.enqueueLast(ep.feedUrl, ep.id);
                      showToast("Added to Up Next");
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
                      onRefresh={() => void handleRefreshSingle(show().feedUrl)}
                      onMarkAllPlayed={() => {
                        void store.markAllPlayed(show().feedUrl, true);
                        showToast("Marked all episodes played");
                      }}
                      onUnsubscribe={() => {
                        const url = show().feedUrl;
                        void store.unsubscribe(url);
                        setRoute({ kind: "library" });
                        showToast(`Unsubscribed from ${show().title}`);
                      }}
                      onPlayEpisode={(ep, resume) => void handlePlayEpisode(ep, resume)}
                      onTogglePause={() => void player.togglePause()}
                      onSeekChapter={(ep, s) => void handleSeekChapter(ep, s)}
                      onTogglePlayed={(ep) => void handleTogglePlayed(ep)}
                      onEnqueueNext={(ep) => {
                        void store.enqueueNext(ep.feedUrl, ep.id);
                        showToast("Playing next");
                      }}
                      onEnqueueLast={(ep) => {
                        void store.enqueueLast(ep.feedUrl, ep.id);
                        showToast("Added to Up Next");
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
                      ? "Sleep timer off"
                      : mode === "endOfEpisode"
                        ? "Sleep timer: End of episode"
                        : `Sleep timer: ${mode} min`,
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

      <Show when={opmlOpen()}>
        <OpmlModal
          showCount={snap().shows.length}
          exportXml={() => store.exportOpmlXml()}
          onImport={(xml) => store.importOpmlXml(xml)}
          onClose={() => setOpmlOpen(false)}
          onNotify={showToast}
        />
      </Show>
    </div>
  );
}
