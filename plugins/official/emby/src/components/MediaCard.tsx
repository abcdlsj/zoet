import { Show } from "solid-js";
import type { MediaItem } from "../api/types.ts";
import { formatEpisodeCode, formatRating, formatRemaining, formatRuntime } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import type { ProxiedImageCache } from "../lib/imageLoader.ts";
import { ArtworkImage } from "./ArtworkImage.tsx";
import { CheckIcon, InfoIcon, PlayIcon } from "./Icons.tsx";

function localizeItemType(type: MediaItem["type"]): string {
  switch (type) {
    case "Movie":
      return t("media.typeMovie");
    case "Series":
      return t("media.typeSeries");
    case "Episode":
      return t("media.typeEpisode");
    case "BoxSet":
      return t("media.typeCollection");
    case "Video":
      return t("media.typeVideo");
    default:
      return type;
  }
}

interface MediaCardProps {
  item: MediaItem;
  variant: "poster" | "landscape";
  onOpen: (item: MediaItem) => void;
  onQuickPlay?: (item: MediaItem) => void;
  onMarkPlayed?: (item: MediaItem) => void;
  proxyCache?: ProxiedImageCache | null;
  proxyHeaders?: Record<string, string>;
  useProxy?: boolean;
}

export function MediaCard(props: MediaCardProps) {
  const isEpisode = () => props.item.type === "Episode";
  const isPlayable = () => props.item.type === "Movie" || props.item.type === "Episode" || props.item.type === "Video";

  const primaryTitle = () =>
    props.variant === "landscape" && isEpisode() && props.item.seriesName
      ? props.item.seriesName
      : props.item.name;

  const secondaryLine = () => {
    const item = props.item;
    if (props.variant === "landscape") {
      if (isEpisode()) {
        const code = formatEpisodeCode(item, true);
        const rem =
          item.resumeSeconds > 0 && item.durationSeconds > 0
            ? formatRemaining(item.durationSeconds, item.resumeSeconds)
            : formatRuntime(item.durationSeconds);
        return rem ? `${code} · ${rem}` : code;
      }
      if (item.resumeSeconds > 0 && item.durationSeconds > 0) {
        const parts = [
          item.productionYear ? String(item.productionYear) : "",
          formatRemaining(item.durationSeconds, item.resumeSeconds),
        ].filter(Boolean);
        return parts.join(" · ");
      }
      const parts = [
        item.productionYear ? String(item.productionYear) : "",
        formatRuntime(item.durationSeconds),
      ].filter(Boolean);
      return parts.join(" · ") || localizeItemType(item.type);
    }

    // Poster card subtitle
    if (isEpisode() && item.seriesName) {
      return `${item.seriesName} · ${formatEpisodeCode(item, false)}`;
    }
    const parts: string[] = [];
    if (item.productionYear) parts.push(String(item.productionYear));
    const rating = formatRating(item.communityRating);
    if (rating) parts.push(`★ ${rating}`);
    if (parts.length === 0) {
      if (item.type === "BoxSet" && item.childCount != null) {
        parts.push(t("media.itemCount", { count: item.childCount }));
      } else {
        parts.push(localizeItemType(item.type));
      }
    }
    return parts.join(" · ");
  };

  const progressPct = () => {
    if (!isPlayable()) return 0;
    if (props.item.playedPercentage > 0 && props.item.playedPercentage < 100) {
      return Math.max(2, Math.min(100, props.item.playedPercentage));
    }
    if (props.item.durationSeconds > 0 && props.item.resumeSeconds > 0) {
      return Math.max(2, Math.min(100, (props.item.resumeSeconds / props.item.durationSeconds) * 100));
    }
    return 0;
  };

  const handleCardClick = () => {
    // Landscape Continue Watching / Next Up cards launch playback directly when onQuickPlay is provided.
    if (props.variant === "landscape" && props.onQuickPlay && isPlayable()) {
      props.onQuickPlay(props.item);
      return;
    }
    props.onOpen(props.item);
  };

  const detailTargetItem = (): MediaItem => {
    if (isEpisode() && props.item.seriesId) {
      return { ...props.item, id: props.item.seriesId, type: "Series", name: props.item.seriesName || props.item.name };
    }
    return props.item;
  };

  return (
    <div
      class="media-card"
      classList={{
        "media-card-landscape": props.variant === "landscape",
        "media-card-poster": props.variant === "poster",
      }}
      role="button"
      tabIndex={0}
      onClick={handleCardClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          handleCardClick();
        }
      }}
      title={primaryTitle()}
    >
      <div class="media-card-art">
        <ArtworkImage
          image={props.variant === "landscape" ? props.item.landscape : props.item.poster}
          alt={primaryTitle()}
          aspect={props.variant}
          proxyCache={props.proxyCache}
          proxyHeaders={props.proxyHeaders}
          useProxy={props.useProxy}
        />

        {/* Top-right badges */}
        <div class="media-card-badges">
          <Show when={props.variant === "landscape" && props.onMarkPlayed && isPlayable()}>
            <button
              type="button"
              class="card-corner-btn"
              title={t("detail.markPlayed")}
              aria-label={t("media.markPlayedAria", { title: primaryTitle() })}
              onClick={(e) => {
                e.stopPropagation();
                props.onMarkPlayed?.(props.item);
              }}
            >
              <CheckIcon size={13} />
            </button>
          </Show>

          <Show when={props.variant === "landscape"}>
            <button
              type="button"
              class="card-corner-btn"
              title={t("media.viewDetails")}
              aria-label={t("media.viewDetailsAria", { title: primaryTitle() })}
              onClick={(e) => {
                e.stopPropagation();
                props.onOpen(detailTargetItem());
              }}
            >
              <InfoIcon size={14} />
            </button>
          </Show>

          <Show
            when={
              props.variant === "poster" &&
              props.item.type === "Series" &&
              (props.item.unplayedItemCount ?? 0) > 0
            }
          >
            <span class="unplayed-pill tabular-nums">{props.item.unplayedItemCount}</span>
          </Show>

          <Show when={props.variant === "poster" && props.item.played}>
            <span class="played-pill" title={t("media.played")} aria-label={t("media.played")}>
              <CheckIcon size={11} />
            </span>
          </Show>
        </div>

        {/* Hover play overlay */}
        <Show when={props.onQuickPlay && isPlayable()}>
          <button
            type="button"
            class="card-play-overlay"
            title={props.item.resumeSeconds > 0 ? t("detail.resume") : t("detail.play")}
            aria-label={t("media.playAria", { title: primaryTitle() })}
            onClick={(e) => {
              e.stopPropagation();
              props.onQuickPlay?.(props.item);
            }}
          >
            <PlayIcon size={16} />
          </button>
        </Show>

        {/* Bottom progress rail */}
        <Show when={progressPct() > 0}>
          <div class="progress-rail">
            <div class="progress-fill" style={{ width: `${progressPct()}%` }} />
          </div>
        </Show>
      </div>

      <div class="media-card-body">
        <div class="media-card-title">{primaryTitle()}</div>
        <div class="media-card-meta tabular-nums">{secondaryLine()}</div>
      </div>
    </div>
  );
}
