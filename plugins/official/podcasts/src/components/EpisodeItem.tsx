import { createSignal, For, Show } from "solid-js";
import {
  formatDurationCompact,
  formatPublishedDate,
  formatRemaining,
  formatTimecode,
} from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import type { EpisodeProgress, PodcastEpisode, PodcastShow } from "../types.ts";
import { Artwork } from "./Artwork.tsx";
import {
  ChaptersIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  PauseIcon,
  PlayIcon,
  QueueIcon,
} from "./Icons.tsx";

interface EpisodeItemProps {
  episode: PodcastEpisode;
  show: PodcastShow;
  progress?: EpisodeProgress;
  isPlaying: boolean;
  isLoading?: boolean;
  isCurrent: boolean;
  inQueue: boolean;
  showArtwork?: boolean;
  showShowTitle?: boolean;
  queueIndex?: number;
  queueTotal?: number;
  onPlay: (episode: PodcastEpisode, resume?: boolean) => void;
  onTogglePause: () => void;
  onSeekChapter: (episode: PodcastEpisode, startSeconds: number) => void;
  onTogglePlayed: (episode: PodcastEpisode) => void;
  onEnqueueNext: (episode: PodcastEpisode) => void;
  onEnqueueLast: (episode: PodcastEpisode) => void;
  onRemoveFromQueue: (episode: PodcastEpisode) => void;
  onMoveQueue?: (fromIndex: number, toIndex: number) => void;
  onOpenShow?: (feedUrl: string) => void;
  onLoadChapters?: (episode: PodcastEpisode) => void;
}

export function EpisodeItem(props: EpisodeItemProps) {
  const [expanded, setExpanded] = createSignal(false);

  const duration = () =>
    props.progress?.durationSeconds || props.episode.durationSeconds || 0;
  const position = () =>
    props.progress && !props.progress.played ? props.progress.positionSeconds : 0;
  const played = () => Boolean(props.progress?.played);
  const progressPct = () => {
    const dur = duration();
    const pos = position();
    if (played() || dur <= 0 || pos <= 0) return 0;
    return Math.max(2, Math.min(100, (pos / dur) * 100));
  };

  const handleToggleExpand = () => {
    const next = !expanded();
    setExpanded(next);
    if (next && props.episode.chapters.length === 0 && props.episode.chaptersUrl) {
      props.onLoadChapters?.(props.episode);
    }
  };

  return (
    <article
      class="episode-card"
      classList={{
        "is-played": played(),
        "is-current": props.isCurrent,
      }}
    >
      <div class="episode-main-row">
        <Show when={props.showArtwork}>
          <button
            type="button"
            class="episode-art-btn"
            onClick={() =>
              props.onOpenShow
                ? props.onOpenShow(props.show.feedUrl)
                : props.onPlay(props.episode, true)
            }
            title={props.show.title}
          >
            <Artwork src={props.episode.artworkUrl ?? props.show.artworkUrl} alt={props.show.title} />
          </button>
        </Show>

        <div class="episode-content">
          <div class="episode-meta-top tabular-nums">
            <Show when={props.showShowTitle}>
              <button
                type="button"
                class="episode-show-link"
                onClick={() => props.onOpenShow?.(props.show.feedUrl)}
              >
                {props.show.title}
              </button>
              <span class="meta-dot">·</span>
            </Show>
            <Show when={props.episode.publishedAt > 0}>
              <span>{formatPublishedDate(props.episode.publishedAt)}</span>
            </Show>
            <Show when={duration() > 0}>
              <span class="meta-dot">·</span>
              <span>
                {position() > 0
                  ? formatRemaining(duration(), position())
                  : formatDurationCompact(duration())}
              </span>
            </Show>
            <Show when={props.episode.chapters.length > 0 || props.episode.chaptersUrl}>
              <span class="meta-chip">
                <ChaptersIcon size={11} />
                <span>
                  {props.episode.chapters.length > 0
                    ? t("episode.chaptersCount", { count: props.episode.chapters.length })
                    : t("episode.chapters")}
                </span>
              </span>
            </Show>
            <Show when={played()}>
              <span class="meta-chip is-done">{t("episode.played")}</span>
            </Show>
          </div>

          <button
            type="button"
            class="episode-title-trigger"
            onClick={handleToggleExpand}
            aria-expanded={expanded()}
          >
            <span class="episode-title-row">
              <span class="episode-title-btn">{props.episode.title}</span>
              <span
                class="episode-expand-chevron"
                classList={{ "is-open": expanded() }}
                aria-hidden="true"
              >
                <ChevronDownIcon size={14} />
              </span>
            </span>
            <Show when={props.episode.summary && !expanded()}>
              <p class="episode-summary">{props.episode.summary}</p>
            </Show>
          </button>

          <Show when={progressPct() > 0}>
            <div class="episode-progress-track">
              <div class="episode-progress-fill" style={{ width: `${progressPct()}%` }} />
            </div>
          </Show>
        </div>

        <div class="episode-controls">
          <Show when={props.queueIndex !== undefined && props.onMoveQueue}>
            <div class="queue-reorder">
              <button
                type="button"
                class="icon-btn icon-btn-xs"
                disabled={props.queueIndex === 0}
                title={t("episode.moveUp")}
                aria-label={t("episode.moveUpAria")}
                onClick={() => props.onMoveQueue?.(props.queueIndex!, props.queueIndex! - 1)}
              >
                <ChevronUpIcon size={13} />
              </button>
              <button
                type="button"
                class="icon-btn icon-btn-xs"
                disabled={props.queueIndex === (props.queueTotal ?? 1) - 1}
                title={t("episode.moveDown")}
                aria-label={t("episode.moveDownAria")}
                onClick={() => props.onMoveQueue?.(props.queueIndex!, props.queueIndex! + 1)}
              >
                <ChevronDownIcon size={13} />
              </button>
            </div>
          </Show>

          <button
            type="button"
            class="btn btn-sm episode-play-btn tabular-nums"
            classList={{
              "btn-primary": props.isCurrent,
              "is-resumable": !props.isCurrent && position() > 0,
              "is-loading": Boolean(props.isLoading),
            }}
            onClick={() => {
              if (props.isCurrent) props.onTogglePause();
              else props.onPlay(props.episode, true);
            }}
          >
            {props.isPlaying ? <PauseIcon size={12} /> : <PlayIcon size={12} />}
            <span>
              {props.isLoading
                ? t("episode.loading")
                : props.isPlaying
                  ? t("episode.playing")
                  : props.isCurrent
                    ? t("episode.paused")
                    : position() > 0
                      ? formatTimecode(position())
                      : t("episode.play")}
            </span>
          </button>

          <Show
            when={!props.inQueue}
            fallback={
              <button
                type="button"
                class="icon-btn is-active"
                title={t("episode.removeFromQueue")}
                aria-label={t("episode.removeFromQueue")}
                onClick={() => props.onRemoveFromQueue(props.episode)}
              >
                <CloseIcon size={14} />
              </button>
            }
          >
            <button
              type="button"
              class="icon-btn"
              title={t("episode.addToQueueHint")}
              aria-label={t("episode.addToQueue")}
              onClick={(e) => {
                if (e.shiftKey) props.onEnqueueNext(props.episode);
                else props.onEnqueueLast(props.episode);
              }}
            >
              <QueueIcon size={15} />
            </button>
          </Show>

          <button
            type="button"
            class="icon-btn"
            classList={{ "is-active": played() }}
            title={played() ? t("episode.markUnplayed") : t("episode.markPlayed")}
            aria-label={played() ? t("episode.markUnplayed") : t("episode.markPlayed")}
            onClick={() => props.onTogglePlayed(props.episode)}
          >
            <CheckIcon size={14} />
          </button>
        </div>
      </div>

      <Show when={expanded()}>
        <div class="episode-details-drawer">
          <div class="episode-detail-actions">
            <Show when={!props.inQueue}>
              <button
                type="button"
                class="btn btn-xs"
                onClick={() => props.onEnqueueNext(props.episode)}
              >
                {t("episode.playNext")}
              </button>
              <button
                type="button"
                class="btn btn-xs"
                onClick={() => props.onEnqueueLast(props.episode)}
              >
                {t("episode.playLast")}
              </button>
            </Show>
            <Show when={position() > 0}>
              <button
                type="button"
                class="btn btn-xs"
                onClick={() => props.onPlay(props.episode, false)}
              >
                {t("episode.playFromStart")}
              </button>
            </Show>
          </div>

          <Show when={props.episode.chapters.length > 0}>
            <div class="episode-chapters">
              <div class="drawer-heading">{t("episode.chapters")}</div>
              <div class="chapter-list">
                <For each={props.episode.chapters}>
                  {(ch) => (
                    <button
                      type="button"
                      class="chapter-row"
                      onClick={() => props.onSeekChapter(props.episode, ch.startSeconds)}
                    >
                      <span class="chapter-time tabular-nums">
                        {formatTimecode(ch.startSeconds)}
                      </span>
                      <span class="chapter-title">{ch.title}</span>
                    </button>
                  )}
                </For>
              </div>
            </div>
          </Show>

          <Show when={props.episode.showNotesHtml}>
            <div class="episode-shownotes">
              <div class="drawer-heading">{t("episode.showNotes")}</div>
              {/* Show notes are strictly allowlist-sanitized in `sanitizeShowNotesHtml` */}
              <div class="shownotes-prose" innerHTML={props.episode.showNotesHtml} />
            </div>
          </Show>
        </div>
      </Show>
    </article>
  );
}
