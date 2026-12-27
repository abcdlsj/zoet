import { Show } from "solid-js";
import type { MediaItem } from "../api/types.ts";
import { formatEpisodeCode, formatRating, formatRuntime, formatTimecode } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import type { ProxiedImageCache } from "../lib/imageLoader.ts";
import { Overview } from "./Overview.tsx";
import { ArtworkImage } from "./ArtworkImage.tsx";
import { CheckIcon, PlayIcon } from "./Icons.tsx";

interface EpisodeRowProps {
  episode: MediaItem;
  onPlay: (episode: MediaItem, resume: boolean) => void;
  onTogglePlayed: (episode: MediaItem) => void;
  proxyCache?: ProxiedImageCache | null;
  proxyHeaders?: Record<string, string>;
  useProxy?: boolean;
}

export function EpisodeRow(props: EpisodeRowProps) {
  const hasIntro = () => props.episode.markers.some((m) => m.kind === "intro");
  const progressPct = () => {
    if (props.episode.playedPercentage > 0 && props.episode.playedPercentage < 100) {
      return Math.max(2, Math.min(100, props.episode.playedPercentage));
    }
    if (props.episode.durationSeconds > 0 && props.episode.resumeSeconds > 0) {
      return Math.max(
        2,
        Math.min(100, (props.episode.resumeSeconds / props.episode.durationSeconds) * 100),
      );
    }
    return 0;
  };

  return (
    <div class="episode-row">
      <button
        type="button"
        class="episode-thumb-btn"
        onClick={() => props.onPlay(props.episode, props.episode.resumeSeconds > 0)}
        aria-label={t("media.playAria", { title: formatEpisodeCode(props.episode, true) })}
      >
        <ArtworkImage
          image={props.episode.landscape ?? props.episode.poster}
          alt={props.episode.name}
          aspect="landscape"
          proxyCache={props.proxyCache}
          proxyHeaders={props.proxyHeaders}
          useProxy={props.useProxy}
        />
        <span class="episode-play-scrim">
          <PlayIcon size={16} />
        </span>
        <Show when={progressPct() > 0}>
          <div class="progress-rail">
            <div class="progress-fill" style={{ width: `${progressPct()}%` }} />
          </div>
        </Show>
      </button>

      <div class="episode-body">
        <div class="episode-title-line">
          <span class="episode-title tabular-nums">
            {formatEpisodeCode(props.episode, true)}
          </span>
          <div class="episode-chips tabular-nums">
            <Show when={props.episode.durationSeconds > 0}>
              <span class="meta-chip">{formatRuntime(props.episode.durationSeconds)}</span>
            </Show>
            <Show when={formatRating(props.episode.communityRating)}>
              {(r) => <span class="meta-chip">★ {r()}</span>}
            </Show>
            <Show when={hasIntro()}>
              <span class="meta-chip">{t("episode.introSkip")}</span>
            </Show>
          </div>
        </div>

        <Show when={props.episode.overview}>
          <Overview class="episode-overview" text={props.episode.overview} lines={2} />
        </Show>
      </div>

      <div class="episode-actions">
        <button
          type="button"
          class="icon-btn"
          classList={{ "is-active": props.episode.played }}
          title={props.episode.played ? t("detail.markUnplayed") : t("detail.markPlayed")}
          aria-label={props.episode.played ? t("detail.markUnplayed") : t("detail.markPlayed")}
          onClick={() => props.onTogglePlayed(props.episode)}
        >
          <CheckIcon size={15} />
        </button>

        <Show when={props.episode.resumeSeconds > 0}>
          <button
            type="button"
            class="btn btn-primary btn-sm tabular-nums"
            onClick={() => props.onPlay(props.episode, true)}
          >
            <PlayIcon size={12} />
            <span>{t("detail.resumeAt", { time: formatTimecode(props.episode.resumeSeconds) })}</span>
          </button>
        </Show>

        <button
          type="button"
          class={props.episode.resumeSeconds > 0 ? "btn btn-sm" : "btn btn-primary btn-sm"}
          onClick={() => props.onPlay(props.episode, false)}
        >
          <Show when={props.episode.resumeSeconds <= 0}>
            <PlayIcon size={12} />
          </Show>
          <span>{props.episode.resumeSeconds > 0 ? t("episode.startOver") : t("detail.play")}</span>
        </button>
      </div>
    </div>
  );
}
