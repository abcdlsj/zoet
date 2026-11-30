import { For, Show } from "solid-js";
import { Artwork } from "../components/Artwork.tsx";
import { PodcastIcon } from "../components/Icons.tsx";
import { formatPublishedDate } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import type { PodcastEpisode, PodcastShow } from "../types.ts";

interface LibraryViewProps {
  shows: PodcastShow[];
  episodesByFeed: Record<string, PodcastEpisode[]>;
  compact?: boolean;
  getUnplayedCount: (feedUrl: string) => number;
  onOpenShow: (feedUrl: string) => void;
  onGoDiscover: () => void;
  onOpenOpml: () => void;
}

export function LibraryView(props: LibraryViewProps) {
  return (
    <div class="pod-stage">
      <Show when={!props.compact}>
        <div class="section-header">
          <div class="section-title-group">
            <h1 class="page-title">{t("library.title")}</h1>
            <span class="count-pill tabular-nums">{props.shows.length}</span>
          </div>
        </div>
      </Show>

      <Show
        when={props.shows.length > 0}
        fallback={
          <div class="empty-state">
            <div class="empty-icon">
              <PodcastIcon size={28} />
            </div>
            <h2 class="empty-title">{t("library.emptyTitle")}</h2>
            <p class="empty-copy">{t("library.emptyCopy")}</p>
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
        <div class="show-grid">
          <For each={props.shows}>
            {(show) => {
              const unplayed = () => props.getUnplayedCount(show.feedUrl);
              const latestEp = () => (props.episodesByFeed[show.feedUrl] ?? [])[0];
              return (
                <button
                  type="button"
                  class="show-card"
                  onClick={() => props.onOpenShow(show.feedUrl)}
                >
                  <div class="show-card-art">
                    <Artwork src={show.artworkUrl} alt={show.title} />
                    <Show when={unplayed() > 0}>
                      <span class="unplayed-pill tabular-nums">{unplayed()}</span>
                    </Show>
                  </div>
                  <div class="show-card-body">
                    <div class="show-card-title">{show.title}</div>
                    <div class="show-card-sub">
                      {show.author ||
                        (latestEp()?.publishedAt
                          ? t("library.updatedAt", {
                              date: formatPublishedDate(latestEp()!.publishedAt),
                            })
                          : t("library.podcastFallback"))}
                    </div>
                  </div>
                </button>
              );
            }}
          </For>
        </div>
      </Show>
    </div>
  );
}
