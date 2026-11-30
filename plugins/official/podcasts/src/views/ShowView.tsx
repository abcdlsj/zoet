import { createMemo, createSignal, For, Show } from "solid-js";
import { Artwork } from "../components/Artwork.tsx";
import { EpisodeItem } from "../components/EpisodeItem.tsx";
import { CheckIcon, PauseIcon, PlayIcon, RefreshIcon, TrashIcon } from "../components/Icons.tsx";
import { t } from "../lib/i18n.ts";
import type { NowPlayingState } from "../state/playbackController.ts";
import {
  makeEpisodeKey,
  type EpisodeProgress,
  type PodcastEpisode,
  type PodcastShow,
  type QueueEntry,
} from "../types.ts";

type ShowFilter = "all" | "unplayed" | "inProgress";

interface ShowViewProps {
  show: PodcastShow;
  episodes: PodcastEpisode[];
  progressMap: Record<string, EpisodeProgress>;
  queue: QueueEntry[];
  nowPlaying: NowPlayingState | null;
  refreshing: boolean;
  compact?: boolean;
  onRefresh: () => void;
  onMarkAllPlayed: () => void;
  onUnsubscribe: () => void;
  onPlayEpisode: (episode: PodcastEpisode, resume?: boolean) => void;
  onTogglePause: () => void;
  onSeekChapter: (episode: PodcastEpisode, startSeconds: number) => void;
  onTogglePlayed: (episode: PodcastEpisode) => void;
  onEnqueueNext: (episode: PodcastEpisode) => void;
  onEnqueueLast: (episode: PodcastEpisode) => void;
  onRemoveFromQueue: (episode: PodcastEpisode) => void;
  onLoadChapters: (episode: PodcastEpisode) => void;
}

export function ShowView(props: ShowViewProps) {
  const [filter, setFilter] = createSignal<ShowFilter>("all");
  const [oldestFirst, setOldestFirst] = createSignal(false);
  const [confirmUnsub, setConfirmUnsub] = createSignal(false);
  const [descExpanded, setDescExpanded] = createSignal(false);

  const primaryEpisode = createMemo(() => {
    const eps = props.episodes;
    if (eps.length === 0) return null;
    const inProg = eps.find((ep) => {
      const p = props.progressMap[makeEpisodeKey(ep.feedUrl, ep.id)];
      return Boolean(p && !p.played && p.positionSeconds > 0);
    });
    if (inProg) return { episode: inProg, resume: true };
    const latestUnplayed = eps.find((ep) => !props.progressMap[makeEpisodeKey(ep.feedUrl, ep.id)]?.played);
    return { episode: latestUnplayed ?? eps[0], resume: false };
  });

  const primaryIsCurrent = () => {
    const prim = primaryEpisode();
    if (!prim || !props.nowPlaying) return false;
    return (
      props.nowPlaying.episode.feedUrl === prim.episode.feedUrl &&
      props.nowPlaying.episode.id === prim.episode.id
    );
  };

  const queueSet = createMemo(
    () => new Set(props.queue.map((q) => makeEpisodeKey(q.feedUrl, q.episodeId))),
  );

  const filteredEpisodes = createMemo(() => {
    const mode = filter();
    const list = props.episodes.filter((ep) => {
      const p = props.progressMap[makeEpisodeKey(ep.feedUrl, ep.id)];
      if (mode === "unplayed") return !p?.played;
      if (mode === "inProgress") return Boolean(p && !p.played && p.positionSeconds > 0);
      return true;
    });
    return oldestFirst() ? [...list].reverse() : list;
  });

  return (
    <div class="pod-stage">
      {/* Show Hero */}
      <section class="show-hero">
        <div class="show-hero-art">
          <Artwork src={props.show.artworkUrl} alt={props.show.title} eager />
        </div>
        <div class="show-hero-copy">
          <h1 class="show-hero-title">{props.show.title}</h1>
          <Show when={props.show.author}>
            <div class="show-hero-author">{props.show.author}</div>
          </Show>
          <Show when={props.show.categories.length > 0}>
            <div class="show-hero-tags">
              <For each={props.show.categories.slice(0, 4)}>
                {(cat) => <span class="genre-pill">{cat}</span>}
              </For>
            </div>
          </Show>
          <Show when={props.show.description}>
            <p
              class="show-hero-desc"
              classList={{ "is-expanded": descExpanded() }}
              onClick={() => setDescExpanded((v) => !v)}
            >
              {props.show.description}
            </p>
            <Show when={props.compact && props.show.description.length > 140}>
              <button
                type="button"
                class="show-desc-toggle"
                onClick={() => setDescExpanded((v) => !v)}
              >
                {descExpanded() ? t("show.lessDesc") : t("show.moreDesc")}
              </button>
            </Show>
          </Show>
          <Show when={props.compact && primaryEpisode()}>
            {(prim) => (
              <div class="show-hero-mobile-cta">
                <button
                  type="button"
                  class="btn btn-primary show-hero-play-btn"
                  onClick={() => {
                    if (primaryIsCurrent()) props.onTogglePause();
                    else props.onPlayEpisode(prim().episode, true);
                  }}
                >
                  {primaryIsCurrent() && !props.nowPlaying?.paused ? (
                    <PauseIcon size={15} />
                  ) : (
                    <PlayIcon size={15} />
                  )}
                  <span>
                    {primaryIsCurrent() && !props.nowPlaying?.paused
                      ? t("player.pause")
                      : prim().resume
                        ? t("show.continueListening")
                        : t("show.playLatest")}
                  </span>
                </button>
              </div>
            )}
          </Show>
          <Show when={!props.compact}>
            <div class="show-hero-actions">
              <button
                type="button"
                class="btn btn-sm"
                disabled={props.refreshing}
                onClick={props.onRefresh}
              >
                <RefreshIcon size={13} class={props.refreshing ? "is-spinning" : ""} />
                <span>{props.refreshing ? t("show.refreshing") : t("show.refreshFeed")}</span>
              </button>
              <button type="button" class="btn btn-sm" onClick={props.onMarkAllPlayed}>
                <CheckIcon size={13} />
                <span>{t("show.markAllPlayed")}</span>
              </button>
              <button
                type="button"
                class="btn btn-sm"
                classList={{ "btn-danger": confirmUnsub() }}
                onClick={() => {
                  if (confirmUnsub()) {
                    props.onUnsubscribe();
                  } else {
                    setConfirmUnsub(true);
                    setTimeout(() => setConfirmUnsub(false), 3500);
                  }
                }}
              >
                <TrashIcon size={13} />
                <span>{confirmUnsub() ? t("show.confirmUnsubscribe") : t("show.unsubscribe")}</span>
              </button>
            </div>
          </Show>
        </div>
      </section>

      {/* Episode List Toolbar */}
      <section class="pod-section">
        <div class="section-header">
          <div class="section-title-group">
            <h2 class="section-title">{t("show.episodes")}</h2>
            <span class="count-pill tabular-nums">{filteredEpisodes().length}</span>
          </div>

          <Show when={props.compact}>
            <button
              type="button"
              class="btn btn-sm show-sort-btn"
              onClick={() => setOldestFirst((v) => !v)}
            >
              {oldestFirst() ? t("show.oldestFirst") : t("show.newestFirst")}
            </button>
          </Show>

          <div class="show-toolbar">
            <div class="segmented" role="tablist" aria-label={t("show.filterAria")}>
              <button
                type="button"
                role="tab"
                aria-selected={filter() === "all"}
                class="segmented-item"
                classList={{ "is-active": filter() === "all" }}
                onClick={() => setFilter("all")}
              >
                {t("filter.all")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filter() === "unplayed"}
                class="segmented-item"
                classList={{ "is-active": filter() === "unplayed" }}
                onClick={() => setFilter("unplayed")}
              >
                {t("filter.unplayed")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filter() === "inProgress"}
                class="segmented-item"
                classList={{ "is-active": filter() === "inProgress" }}
                onClick={() => setFilter("inProgress")}
              >
                {t("filter.inProgress")}
              </button>
            </div>

            <Show when={!props.compact}>
              <button
                type="button"
                class="btn btn-sm"
                onClick={() => setOldestFirst((v) => !v)}
              >
                {oldestFirst() ? t("show.oldestFirst") : t("show.newestFirst")}
              </button>
            </Show>
          </div>
        </div>

        <Show
          when={filteredEpisodes().length > 0}
          fallback={<div class="queue-empty-hint">{t("show.noMatchingEpisodes")}</div>}
        >
          <div class="episode-list">
            <For each={filteredEpisodes()}>
              {(ep) => {
                const key = () => makeEpisodeKey(ep.feedUrl, ep.id);
                const isCurrent = () =>
                  props.nowPlaying?.episode.feedUrl === ep.feedUrl &&
                  props.nowPlaying?.episode.id === ep.id;
                return (
                  <EpisodeItem
                    episode={ep}
                    show={props.show}
                    progress={props.progressMap[key()]}
                    isCurrent={isCurrent()}
                    isPlaying={isCurrent() && !props.nowPlaying?.paused}
                    isLoading={
                      isCurrent() &&
                      Boolean(props.nowPlaying?.loading || props.nowPlaying?.buffering)
                    }
                    inQueue={queueSet().has(key())}
                    onPlay={props.onPlayEpisode}
                    onTogglePause={props.onTogglePause}
                    onSeekChapter={props.onSeekChapter}
                    onTogglePlayed={props.onTogglePlayed}
                    onEnqueueNext={props.onEnqueueNext}
                    onEnqueueLast={props.onEnqueueLast}
                    onRemoveFromQueue={props.onRemoveFromQueue}
                    onLoadChapters={props.onLoadChapters}
                  />
                );
              }}
            </For>
          </div>
        </Show>
      </section>
    </div>
  );
}
