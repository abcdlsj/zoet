import { createMemo, createSignal, For, Show } from "solid-js";
import { EpisodeItem } from "../components/EpisodeItem.tsx";
import { PodcastIcon, TrashIcon } from "../components/Icons.tsx";
import { formatDurationCompact } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import type { NowPlayingState } from "../state/playbackController.ts";
import { makeEpisodeKey, type EpisodeProgress, type PodcastEpisode, type PodcastShow, type QueueEntry } from "../types.ts";

type NewFilter = "unplayed" | "inProgress" | "all";

interface QueueViewProps {
  queueItems: Array<{ entry: QueueEntry; episode: PodcastEpisode; show: PodcastShow }>;
  allEpisodes: Array<{ episode: PodcastEpisode; show: PodcastShow }>;
  progressMap: Record<string, EpisodeProgress>;
  nowPlaying: NowPlayingState | null;
  playbackSpeed: number;
  hasSubscriptions: boolean;
  onPlayEpisode: (episode: PodcastEpisode, resume?: boolean) => void;
  onTogglePause: () => void;
  onSeekChapter: (episode: PodcastEpisode, startSeconds: number) => void;
  onTogglePlayed: (episode: PodcastEpisode) => void;
  onEnqueueNext: (episode: PodcastEpisode) => void;
  onEnqueueLast: (episode: PodcastEpisode) => void;
  onRemoveFromQueue: (episode: PodcastEpisode) => void;
  onMoveQueue: (fromIndex: number, toIndex: number) => void;
  onClearQueue: () => void;
  onOpenShow: (feedUrl: string) => void;
  onLoadChapters: (episode: PodcastEpisode) => void;
  onGoDiscover: () => void;
  onOpenOpml: () => void;
}

export function QueueView(props: QueueViewProps) {
  const [filter, setFilter] = createSignal<NewFilter>("unplayed");

  const queueSet = createMemo(
    () => new Set(props.queueItems.map((q) => makeEpisodeKey(q.entry.feedUrl, q.entry.episodeId))),
  );

  const totalQueueSeconds = createMemo(() => {
    let sum = 0;
    for (const item of props.queueItems) {
      const p = props.progressMap[makeEpisodeKey(item.episode.feedUrl, item.episode.id)];
      const dur = p?.durationSeconds || item.episode.durationSeconds || 0;
      const pos = p && !p.played ? p.positionSeconds : 0;
      sum += Math.max(0, dur - pos);
    }
    return Math.round(sum / Math.max(0.5, props.playbackSpeed));
  });

  const filteredLatest = createMemo(() => {
    const mode = filter();
    return props.allEpisodes.filter(({ episode }) => {
      const p = props.progressMap[makeEpisodeKey(episode.feedUrl, episode.id)];
      if (mode === "unplayed") return !p?.played;
      if (mode === "inProgress") return Boolean(p && !p.played && p.positionSeconds > 0);
      return true;
    });
  });

  return (
    <div class="pod-stage">
      <Show
        when={props.hasSubscriptions}
        fallback={
          <div class="empty-state">
            <div class="empty-icon">
              <PodcastIcon size={28} />
            </div>
            <h2 class="empty-title">{t("queue.noSubsTitle")}</h2>
            <p class="empty-copy">{t("queue.noSubsCopy")}</p>
            <div class="empty-actions">
              <button type="button" class="btn btn-primary" onClick={props.onGoDiscover}>
                {t("common.discoverPodcasts")}
              </button>
              <button type="button" class="btn" onClick={props.onOpenOpml}>
                {t("common.importOpml")}
              </button>
            </div>
          </div>
        }
      >
        {/* Up Next Queue Section */}
        <section class="pod-section">
          <div class="section-header">
            <div class="section-title-group">
              <h2 class="section-title">{t("nav.upNext")}</h2>
              <span class="count-pill tabular-nums">{props.queueItems.length}</span>
              <Show when={totalQueueSeconds() > 0}>
                <span class="section-meta tabular-nums">
                  {t("queue.remaining", { duration: formatDurationCompact(totalQueueSeconds()) })}
                </span>
              </Show>
            </div>
            <Show when={props.queueItems.length > 0}>
              <button type="button" class="btn btn-xs" onClick={props.onClearQueue}>
                <TrashIcon size={12} />
                <span>{t("queue.clearQueue")}</span>
              </button>
            </Show>
          </div>

          <Show
            when={props.queueItems.length > 0}
            fallback={<div class="queue-empty-hint">{t("queue.emptyHint")}</div>}
          >
            <div class="episode-list">
              <For each={props.queueItems}>
                {(item, idx) => {
                  const key = () => makeEpisodeKey(item.episode.feedUrl, item.episode.id);
                  const isCurrent = () =>
                    props.nowPlaying?.episode.feedUrl === item.episode.feedUrl &&
                    props.nowPlaying?.episode.id === item.episode.id;
                  return (
                    <EpisodeItem
                      episode={item.episode}
                      show={item.show}
                      progress={props.progressMap[key()]}
                      isCurrent={isCurrent()}
                      isPlaying={isCurrent() && !props.nowPlaying?.paused}
                      isLoading={
                        isCurrent() &&
                        Boolean(props.nowPlaying?.loading || props.nowPlaying?.buffering)
                      }
                      inQueue
                      showArtwork
                      showShowTitle
                      queueIndex={idx()}
                      queueTotal={props.queueItems.length}
                      onPlay={props.onPlayEpisode}
                      onTogglePause={props.onTogglePause}
                      onSeekChapter={props.onSeekChapter}
                      onTogglePlayed={props.onTogglePlayed}
                      onEnqueueNext={props.onEnqueueNext}
                      onEnqueueLast={props.onEnqueueLast}
                      onRemoveFromQueue={props.onRemoveFromQueue}
                      onMoveQueue={props.onMoveQueue}
                      onOpenShow={props.onOpenShow}
                      onLoadChapters={props.onLoadChapters}
                    />
                  );
                }}
              </For>
            </div>
          </Show>
        </section>

        {/* New Releases / All Recent Episodes */}
        <section class="pod-section">
          <div class="section-header">
            <div class="section-title-group">
              <h2 class="section-title">{t("queue.newEpisodes")}</h2>
              <span class="count-pill tabular-nums">{filteredLatest().length}</span>
            </div>

            <div class="segmented" role="tablist" aria-label={t("queue.filterAria")}>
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
            </div>
          </div>

          <Show
            when={filteredLatest().length > 0}
            fallback={
              <div class="queue-empty-hint">
                {filter() === "inProgress" ? t("queue.noInProgress") : t("queue.allCaughtUp")}
              </div>
            }
          >
            <div class="episode-list">
              <For each={filteredLatest()}>
                {(item) => {
                  const key = () => makeEpisodeKey(item.episode.feedUrl, item.episode.id);
                  const isCurrent = () =>
                    props.nowPlaying?.episode.feedUrl === item.episode.feedUrl &&
                    props.nowPlaying?.episode.id === item.episode.id;
                  return (
                    <EpisodeItem
                      episode={item.episode}
                      show={item.show}
                      progress={props.progressMap[key()]}
                      isCurrent={isCurrent()}
                      isPlaying={isCurrent() && !props.nowPlaying?.paused}
                      isLoading={
                        isCurrent() &&
                        Boolean(props.nowPlaying?.loading || props.nowPlaying?.buffering)
                      }
                      inQueue={queueSet().has(key())}
                      showArtwork
                      showShowTitle
                      onPlay={props.onPlayEpisode}
                      onTogglePause={props.onTogglePause}
                      onSeekChapter={props.onSeekChapter}
                      onTogglePlayed={props.onTogglePlayed}
                      onEnqueueNext={props.onEnqueueNext}
                      onEnqueueLast={props.onEnqueueLast}
                      onRemoveFromQueue={props.onRemoveFromQueue}
                      onOpenShow={props.onOpenShow}
                      onLoadChapters={props.onLoadChapters}
                    />
                  );
                }}
              </For>
            </div>
          </Show>
        </section>
      </Show>
    </div>
  );
}
