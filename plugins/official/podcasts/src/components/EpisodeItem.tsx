import { createSignal, For, Show } from "solid-js";
import {
  formatDurationCompact,
  formatPublishedDate,
  formatRemaining,
  formatTimecode,
} from "../lib/format.ts";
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
                    ? `${props.episode.chapters.length} ch`
                    : "Chapters"}
                </span>
              </span>
            </Show>
            <Show when={played()}>
              <span class="meta-chip is-done">Played</span>
            </Show>
          </div>

          <button
            type="button"
            class="episode-title-btn"
            onClick={handleToggleExpand}
            aria-expanded={expanded()}
          >
            {props.episode.title}
          </button>

          <Show when={props.episode.summary && !expanded()}>
            <p class="episode-summary">{props.episode.summary}</p>
          </Show>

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
                title="Move Up"
                aria-label="Move up in queue"
                onClick={() => props.onMoveQueue?.(props.queueIndex!, props.queueIndex! - 1)}
              >
                <ChevronUpIcon size={13} />
              </button>
              <button
                type="button"
                class="icon-btn icon-btn-xs"
                disabled={props.queueIndex === (props.queueTotal ?? 1) - 1}
                title="Move Down"
                aria-label="Move down in queue"
                onClick={() => props.onMoveQueue?.(props.queueIndex!, props.queueIndex! + 1)}
              >
                <ChevronDownIcon size={13} />
              </button>
            </div>
          </Show>

          <button
            type="button"
            class="btn btn-sm episode-play-btn tabular-nums"
            classList={{ "btn-primary": props.isCurrent || position() > 0 }}
            onClick={() => {
              if (props.isCurrent) props.onTogglePause();
              else props.onPlay(props.episode, true);
            }}
          >
            {props.isPlaying ? <PauseIcon size={12} /> : <PlayIcon size={12} />}
            <span>
              {props.isPlaying
                ? "Playing"
                : props.isCurrent
                  ? "Paused"
                  : position() > 0
                    ? formatTimecode(position())
                    : "Play"}
            </span>
          </button>

          <Show
            when={!props.inQueue}
            fallback={
              <button
                type="button"
                class="icon-btn is-active"
                title="Remove from Up Next"
                aria-label="Remove from Up Next"
                onClick={() => props.onRemoveFromQueue(props.episode)}
              >
                <CloseIcon size={14} />
              </button>
            }
          >
            <button
              type="button"
              class="icon-btn"
              title="Add to Up Next (Shift+click for Play Next)"
              aria-label="Add to Up Next"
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
            title={played() ? "Mark Unplayed" : "Mark Played"}
            aria-label={played() ? "Mark Unplayed" : "Mark Played"}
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
                Play Next
              </button>
              <button
                type="button"
                class="btn btn-xs"
                onClick={() => props.onEnqueueLast(props.episode)}
              >
                Play Last
              </button>
            </Show>
            <Show when={position() > 0}>
              <button
                type="button"
                class="btn btn-xs"
                onClick={() => props.onPlay(props.episode, false)}
              >
                Play from Start
              </button>
            </Show>
          </div>

          <Show when={props.episode.chapters.length > 0}>
            <div class="episode-chapters">
              <div class="drawer-heading">Chapters</div>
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
              <div class="drawer-heading">Show Notes</div>
              {/* Show notes are strictly allowlist-sanitized in `sanitizeShowNotesHtml` */}
              <div class="shownotes-prose" innerHTML={props.episode.showNotesHtml} />
            </div>
          </Show>
        </div>
      </Show>
    </article>
  );
}
