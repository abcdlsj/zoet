import { createMemo, For, Show } from "solid-js";
import type { MediaItem, MediaLibrary } from "../api/types.ts";
import {
  formatEpisodeCode,
  formatRating,
  formatRuntime,
  formatTimecode,
} from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import type { ProxiedImageCache } from "../lib/imageLoader.ts";
import { Overview } from "../components/Overview.tsx";
import { ArtworkImage } from "../components/ArtworkImage.tsx";
import { PlayIcon, RefreshIcon, StarIcon } from "../components/Icons.tsx";
import { MediaRow } from "../components/MediaRow.tsx";

export interface LatestRowData {
  library: MediaLibrary;
  items: MediaItem[];
}

export interface HomeData {
  resume: MediaItem[];
  nextUp: MediaItem[];
  latestRows: LatestRowData[];
}

interface HomeViewProps {
  data: HomeData | null;
  loading: boolean;
  error: string;
  offline: boolean;
  onOpenItem: (item: MediaItem) => void;
  onQuickPlay: (item: MediaItem) => void;
  onMarkPlayed: (item: MediaItem) => void;
  onOpenLibrary: (lib: MediaLibrary) => void;
  onRefresh: () => void;
  onSwitchServerAction: () => void;
  proxyCache?: ProxiedImageCache | null;
  proxyHeaders?: Record<string, string>;
  useProxy?: boolean;
}

export function HomeView(props: HomeViewProps) {
  const hasAnyContent = () => {
    const d = props.data;
    if (!d) return false;
    return (
      d.resume.length > 0 ||
      d.nextUp.length > 0 ||
      d.latestRows.some((r) => r.items.length > 0)
    );
  };

  const heroFeature = createMemo<{ item: MediaItem; eyebrow: string } | null>(() => {
    const d = props.data;
    if (!d) return null;
    if (d.resume.length > 0) {
      return { item: d.resume[0], eyebrow: t("home.continueWatching") };
    }
    if (d.nextUp.length > 0) {
      return { item: d.nextUp[0], eyebrow: t("home.nextUp") };
    }
    for (const row of d.latestRows) {
      if (row.items.length > 0) {
        const preferred =
          row.items.find((it) => Boolean(it.backdrop?.url || it.landscape?.url)) ?? row.items[0];
        return { item: preferred, eyebrow: row.library.name };
      }
    }
    return null;
  });

  const heroTitle = (item: MediaItem) =>
    item.type === "Episode" && item.seriesName ? item.seriesName : item.name;

  const heroSubtitle = (item: MediaItem) =>
    item.type === "Episode" ? formatEpisodeCode(item) : "";

  return (
    <div class="view-stage home-stage" classList={{ "has-hero": heroFeature() !== null }}>
      <Show when={props.error}>
        <div class="home-stage-inset">
          <div class="inline-error-bar" classList={{ "is-offline": props.offline }}>
            <div class="inline-error-copy">
              <strong>
                {props.offline ? t("home.serverUnreachable") : t("home.loadFailed")}
              </strong>
              <span>{props.error}</span>
            </div>
            <div class="inline-error-actions">
              <Show when={props.offline}>
                <button type="button" class="btn btn-sm" onClick={props.onSwitchServerAction}>
                  {t("home.switchServer")}
                </button>
              </Show>
              <button type="button" class="btn btn-sm" onClick={props.onRefresh}>
                <RefreshIcon size={13} />
                <span>{t("common.retry")}</span>
              </button>
            </div>
          </div>
        </div>
      </Show>

      <Show
        when={!props.loading || props.data}
        fallback={
          <div class="home-stage-inset">
            <div class="skeleton-stack">
              <div class="skeleton-row">
                <div class="skeleton-heading" />
                <div class="skeleton-cards-landscape">
                  <For each={[1, 2, 3, 4]}>{() => <div class="skeleton-card-landscape" />}</For>
                </div>
              </div>
              <div class="skeleton-row">
                <div class="skeleton-heading" />
                <div class="skeleton-cards-poster">
                  <For each={[1, 2, 3, 4, 5, 6]}>{() => <div class="skeleton-card-poster" />}</For>
                </div>
              </div>
            </div>
          </div>
        }
      >
        <Show
          when={hasAnyContent()}
          fallback={
            <div class="home-stage-inset">
              <div class="empty-state">
                <h2 class="empty-title">{t("home.emptyTitle")}</h2>
                <p class="empty-copy">{t("home.emptyCopy")}</p>
                <button type="button" class="btn" onClick={props.onRefresh}>
                  <RefreshIcon size={14} />
                  <span>{t("common.refresh")}</span>
                </button>
              </div>
            </div>
          }
        >
          <Show when={heroFeature()}>
            {(feat) => {
              const item = () => feat().item;
              const backdrop = () =>
                item().backdrop ?? item().landscape ?? item().poster;
              const isResuming = () => item().resumeSeconds > 15;
              const progressPct = () =>
                item().playedPercentage > 0
                  ? Math.min(100, Math.max(0, item().playedPercentage))
                  : item().durationSeconds > 0 && item().resumeSeconds > 0
                    ? Math.min(100, (item().resumeSeconds / item().durationSeconds) * 100)
                    : 0;
              return (
                <section class="home-hero">
                  <Show when={backdrop()}>
                    {(img) => (
                      <div class="home-hero-bg">
                        <ArtworkImage
                          image={img()}
                          alt=""
                          aspect="backdrop"
                          eager
                          proxyCache={props.proxyCache}
                          proxyHeaders={props.proxyHeaders}
                          useProxy={props.useProxy}
                        />
                      </div>
                    )}
                  </Show>
                  <div class="home-hero-scrim" aria-hidden="true" />
                  <div class="home-hero-inner">
                    <div class="home-hero-content">
                      <div class="home-hero-eyebrow">{feat().eyebrow}</div>
                      <h1 class="home-hero-title">{heroTitle(item())}</h1>
                      <Show when={heroSubtitle(item())}>
                        {(sub) => <div class="home-hero-sub">{sub()}</div>}
                      </Show>
                      <div class="home-hero-meta tabular-nums">
                        <Show when={item().productionYear}>
                          <span>{item().productionYear}</span>
                        </Show>
                        <Show when={formatRating(item().communityRating)}>
                          {(rating) => (
                            <span class="hero-rating">
                              <StarIcon size={12} />
                              <span>{rating()}</span>
                            </span>
                          )}
                        </Show>
                        <Show when={item().durationSeconds > 0}>
                          <span>{formatRuntime(item().durationSeconds)}</span>
                        </Show>
                        <Show when={item().officialRating}>
                          {(cert) => <span class="hero-chip">{cert()}</span>}
                        </Show>
                      </div>
                      <Show when={item().overview}>
                        <Overview class="home-hero-overview" text={item().overview} lines={2} />
                      </Show>
                      <Show when={progressPct() > 0 && progressPct() < 98}>
                        <div class="home-hero-progress">
                          <div class="home-hero-progress-track">
                            <div
                              class="home-hero-progress-fill"
                              style={{ width: `${progressPct()}%` }}
                            />
                          </div>
                          <span class="home-hero-progress-time tabular-nums">
                            {formatTimecode(item().resumeSeconds)}
                          </span>
                        </div>
                      </Show>
                      <div class="home-hero-actions">
                        <button
                          type="button"
                          class="btn hero-btn-primary"
                          onClick={() => props.onQuickPlay(item())}
                        >
                          <PlayIcon size={14} />
                          <span>
                            {isResuming()
                              ? t("detail.resumeAt", { time: formatTimecode(item().resumeSeconds) })
                              : t("detail.play")}
                          </span>
                        </button>
                        <button
                          type="button"
                          class="btn hero-btn-ghost"
                          onClick={() => props.onOpenItem(item())}
                        >
                          <span>{t("home.details")}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </section>
              );
            }}
          </Show>

          <div class="home-rows-stack">
            <Show when={(props.data?.resume.length ?? 0) > 0}>
              <MediaRow
                title={t("home.continueWatching")}
                items={props.data!.resume}
                variant="landscape"
                onOpenItem={props.onOpenItem}
                onQuickPlay={props.onQuickPlay}
                onMarkPlayed={props.onMarkPlayed}
                proxyCache={props.proxyCache}
                proxyHeaders={props.proxyHeaders}
                useProxy={props.useProxy}
              />
            </Show>

            <Show when={(props.data?.nextUp.length ?? 0) > 0}>
              <MediaRow
                title={t("home.nextUp")}
                items={props.data!.nextUp}
                variant="landscape"
                onOpenItem={props.onOpenItem}
                onQuickPlay={props.onQuickPlay}
                onMarkPlayed={props.onMarkPlayed}
                proxyCache={props.proxyCache}
                proxyHeaders={props.proxyHeaders}
                useProxy={props.useProxy}
              />
            </Show>

            <For each={props.data?.latestRows ?? []}>
              {(row) => (
                <Show when={row.items.length > 0}>
                  <MediaRow
                    title={t("home.latestIn", { name: row.library.name })}
                    items={row.items}
                    variant="poster"
                    onOpenItem={props.onOpenItem}
                    onQuickPlay={props.onQuickPlay}
                    onViewAll={() => props.onOpenLibrary(row.library)}
                    proxyCache={props.proxyCache}
                    proxyHeaders={props.proxyHeaders}
                    useProxy={props.useProxy}
                  />
                </Show>
              )}
            </For>
          </div>
        </Show>
      </Show>
    </div>
  );
}
