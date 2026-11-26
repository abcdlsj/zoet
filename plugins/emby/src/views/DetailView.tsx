import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import type { EmbyApiClient } from "../api/client.ts";
import type { MediaItem } from "../api/types.ts";
import {
  formatEpisodeCode,
  formatMediaBadges,
  formatRating,
  formatRuntime,
  formatTimecode,
} from "../lib/format.ts";
import type { ProxiedImageCache } from "../lib/imageLoader.ts";
import { ArtworkImage } from "../components/ArtworkImage.tsx";
import { EpisodeRow } from "../components/EpisodeRow.tsx";
import { CheckIcon, HeartIcon, PlayIcon, RefreshIcon, StarIcon } from "../components/Icons.tsx";
import { MediaCard } from "../components/MediaCard.tsx";

interface DetailViewProps {
  api: EmbyApiClient;
  itemId: string;
  refreshToken: number;
  onPlayItem: (
    item: MediaItem,
    playlist?: MediaItem[],
    options?: { resume?: boolean; mediaSourceId?: string },
  ) => void;
  onOpenItem: (item: MediaItem) => void;
  onNotify: (message: string) => void;
  onUnauthorized: () => void;
  proxyCache?: ProxiedImageCache | null;
  proxyHeaders?: Record<string, string>;
  useProxy?: boolean;
}

export function DetailView(props: DetailViewProps) {
  const [item, setItem] = createSignal<MediaItem | null>(null);
  const [seasons, setSeasons] = createSignal<MediaItem[]>([]);
  const [selectedSeasonId, setSelectedSeasonId] = createSignal<string | null>(null);
  const [episodes, setEpisodes] = createSignal<MediaItem[]>([]);
  const [collectionItems, setCollectionItems] = createSignal<MediaItem[]>([]);
  const [selectedSourceId, setSelectedSourceId] = createSignal<string>("");
  const [loading, setLoading] = createSignal(true);
  const [episodesLoading, setEpisodesLoading] = createSignal(false);
  const [error, setError] = createSignal("");
  const [logoFailed, setLogoFailed] = createSignal(false);

  let loadSeq = 0;
  let epSeq = 0;

  const loadEpisodesForSeason = async (seriesId: string, seasonId?: string) => {
    const seq = ++epSeq;
    setEpisodesLoading(true);
    try {
      const eps = await props.api.getEpisodes(seriesId, seasonId);
      if (seq !== epSeq) return;
      setEpisodes(eps);
    } catch {
      if (seq === epSeq) setEpisodes([]);
    } finally {
      if (seq === epSeq) setEpisodesLoading(false);
    }
  };

  const loadDetail = async () => {
    const seq = ++loadSeq;
    setLoading(true);
    setError("");
    setLogoFailed(false);
    setSeasons([]);
    setEpisodes([]);
    setCollectionItems([]);

    try {
      const detail = await props.api.getItem(props.itemId);
      if (seq !== loadSeq) return;
      setItem(detail);
      setSelectedSourceId(detail.mediaSources[0]?.id ?? "");

      if (detail.type === "Series") {
        const seasonList = await props.api.getSeasons(detail.id);
        if (seq !== loadSeq) return;
        setSeasons(seasonList);
        if (seasonList.length > 0) {
          // Prefer the first season with unplayed episodes (skipping Season 0 Specials when possible).
          const preferred =
            seasonList.find((s) => (s.episodeNumber ?? 1) > 0 && !s.played) ??
            seasonList.find((s) => (s.episodeNumber ?? 1) > 0) ??
            seasonList[0];
          setSelectedSeasonId(preferred.id);
          await loadEpisodesForSeason(detail.id, preferred.id);
        } else {
          setSelectedSeasonId(null);
          await loadEpisodesForSeason(detail.id);
        }
      } else if (detail.type === "BoxSet") {
        const children = await props.api.getCollectionItems(detail.id);
        if (seq !== loadSeq) return;
        setCollectionItems(children);
      }
    } catch (err) {
      if (seq !== loadSeq) return;
      if (err && typeof err === "object" && "status" in err && (err as { status: number }).status === 401) {
        props.onUnauthorized();
        return;
      }
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (seq === loadSeq) setLoading(false);
    }
  };

  createEffect(() => {
    void props.itemId;
    void props.refreshToken;
    void loadDetail();
  });

  const activeMediaSource = createMemo(() => {
    const cur = item();
    if (!cur) return undefined;
    return cur.mediaSources.find((s) => s.id === selectedSourceId()) ?? cur.mediaSources[0];
  });

  const technicalBadges = createMemo(() => formatMediaBadges(activeMediaSource()));

  const seriesPrimaryEpisode = createMemo(() => {
    const eps = episodes();
    if (eps.length === 0) return null;
    return eps.find((e) => e.resumeSeconds > 0) ?? eps.find((e) => !e.played) ?? eps[0];
  });

  const handleTogglePlayed = async (target: MediaItem, isEpisode = false) => {
    const nextPlayed = !target.played;
    try {
      await props.api.setPlayed(target.id, nextPlayed);
      if (isEpisode) {
        setEpisodes((prev) =>
          prev.map((ep) =>
            ep.id === target.id
              ? {
                  ...ep,
                  played: nextPlayed,
                  resumeSeconds: nextPlayed ? 0 : ep.resumeSeconds,
                  playedPercentage: nextPlayed ? 100 : 0,
                }
              : ep,
          ),
        );
      } else {
        setItem((cur) =>
          cur
            ? {
                ...cur,
                played: nextPlayed,
                resumeSeconds: nextPlayed ? 0 : cur.resumeSeconds,
                playedPercentage: nextPlayed ? 100 : 0,
              }
            : cur,
        );
      }
      props.onNotify(nextPlayed ? "Marked as played" : "Marked as unplayed");
    } catch (err) {
      props.onNotify(err instanceof Error ? err.message : "Failed to update played state");
    }
  };

  const handleToggleFavorite = async () => {
    const cur = item();
    if (!cur) return;
    const nextFav = !cur.isFavorite;
    try {
      await props.api.setFavorite(cur.id, nextFav);
      setItem({ ...cur, isFavorite: nextFav });
      props.onNotify(nextFav ? "Added to favorites" : "Removed from favorites");
    } catch (err) {
      props.onNotify(err instanceof Error ? err.message : "Failed to update favorite");
    }
  };

  return (
    <div class="view-stage detail-stage">
      <Show when={error()}>
        <div class="inline-error-bar">
          <span>{error()}</span>
          <button type="button" class="btn btn-sm" onClick={() => void loadDetail()}>
            <RefreshIcon size={13} />
            <span>Retry</span>
          </button>
        </div>
      </Show>

      <Show
        when={!loading() && item()}
        fallback={
          <div class="detail-skeleton">
            <div class="skeleton-hero" />
            <div class="skeleton-lines">
              <div class="skeleton-line w-60" />
              <div class="skeleton-line w-90" />
              <div class="skeleton-line w-75" />
            </div>
          </div>
        }
      >
        {(detail) => (
          <>
            {/* Cinematic Backdrop Hero */}
            <section class="detail-hero">
              <div class="detail-hero-bg">
                <ArtworkImage
                  image={detail().backdrop ?? detail().landscape ?? detail().poster}
                  alt=""
                  aspect="backdrop"
                  eager
                  proxyCache={props.proxyCache}
                  proxyHeaders={props.proxyHeaders}
                  useProxy={props.useProxy}
                />
                <div class="detail-hero-scrim" />
              </div>

              <div class="detail-hero-inner">
                <div class="detail-poster">
                  <ArtworkImage
                    image={detail().poster}
                    alt={detail().name}
                    aspect="poster"
                    eager
                    proxyCache={props.proxyCache}
                    proxyHeaders={props.proxyHeaders}
                    useProxy={props.useProxy}
                  />
                </div>

                <div class="detail-hero-content">
                  <Show
                    when={detail().logo && !logoFailed() && !props.useProxy}
                    fallback={<h1 class="detail-title">{detail().name}</h1>}
                  >
                    <img
                      class="detail-logo"
                      src={detail().logo!.url}
                      alt={detail().name}
                      onError={() => setLogoFailed(true)}
                    />
                  </Show>

                  <Show when={detail().tagline}>
                    <p class="detail-tagline">{detail().tagline}</p>
                  </Show>

                  <div class="detail-meta-strip tabular-nums">
                    <Show when={detail().productionYear}>
                      <span>{detail().productionYear}</span>
                    </Show>
                    <Show when={detail().durationSeconds > 0}>
                      <span>{formatRuntime(detail().durationSeconds)}</span>
                    </Show>
                    <Show when={detail().officialRating}>
                      <span class="hero-chip">{detail().officialRating}</span>
                    </Show>
                    <Show when={formatRating(detail().communityRating)}>
                      {(r) => (
                        <span class="hero-rating">
                          <StarIcon size={13} />
                          <span>{r()}</span>
                        </span>
                      )}
                    </Show>
                    <For each={technicalBadges()}>
                      {(badge) => <span class="hero-chip">{badge}</span>}
                    </For>
                  </div>

                  <Show when={detail().genres.length > 0}>
                    <div class="detail-genres">
                      <For each={detail().genres.slice(0, 5)}>
                        {(g) => <span class="genre-pill">{g}</span>}
                      </For>
                    </div>
                  </Show>

                  {/* Primary Action Row */}
                  <div class="detail-actions">
                    <Show when={detail().type === "Series"}>
                      <Show when={seriesPrimaryEpisode()}>
                        {(ep) => (
                          <button
                            type="button"
                            class="btn hero-btn-primary tabular-nums"
                            onClick={() =>
                              props.onPlayItem(ep(), episodes(), {
                                resume: ep().resumeSeconds > 0,
                              })
                            }
                          >
                            <PlayIcon size={14} />
                            <span>
                              {ep().resumeSeconds > 0
                                ? `Resume ${formatEpisodeCode(ep(), false)} · ${formatTimecode(ep().resumeSeconds)}`
                                : `Play ${formatEpisodeCode(ep(), false)}`}
                            </span>
                          </button>
                        )}
                      </Show>
                    </Show>

                    <Show
                      when={
                        detail().type === "Movie" ||
                        detail().type === "Episode" ||
                        detail().type === "Video"
                      }
                    >
                      <button
                        type="button"
                        class="btn hero-btn-primary tabular-nums"
                        onClick={() =>
                          props.onPlayItem(detail(), [detail()], {
                            resume: detail().resumeSeconds > 0,
                            mediaSourceId: selectedSourceId() || undefined,
                          })
                        }
                      >
                        <PlayIcon size={14} />
                        <span>
                          {detail().resumeSeconds > 0
                            ? `Resume ${formatTimecode(detail().resumeSeconds)}`
                            : "Play"}
                        </span>
                      </button>

                      <Show when={detail().resumeSeconds > 0}>
                        <button
                          type="button"
                          class="btn hero-btn-secondary"
                          onClick={() =>
                            props.onPlayItem(detail(), [detail()], {
                              resume: false,
                              mediaSourceId: selectedSourceId() || undefined,
                            })
                          }
                        >
                          Play from Start
                        </button>
                      </Show>
                    </Show>

                    <Show when={detail().type === "BoxSet" && collectionItems().length > 0}>
                      <button
                        type="button"
                        class="btn hero-btn-primary"
                        onClick={() => {
                          const first = collectionItems()[0];
                          if (first.type === "Movie" || first.type === "Video") {
                            props.onPlayItem(first, collectionItems(), { resume: first.resumeSeconds > 0 });
                          } else {
                            props.onOpenItem(first);
                          }
                        }}
                      >
                        <PlayIcon size={14} />
                        <span>Play First</span>
                      </button>
                    </Show>

                    <button
                      type="button"
                      class="hero-icon-btn"
                      classList={{ "is-active": detail().played }}
                      title={detail().played ? "Mark Unplayed" : "Mark Played"}
                      aria-label={detail().played ? "Mark Unplayed" : "Mark Played"}
                      onClick={() => void handleTogglePlayed(detail(), false)}
                    >
                      <CheckIcon size={16} />
                    </button>

                    <button
                      type="button"
                      class="hero-icon-btn"
                      classList={{ "is-active": detail().isFavorite }}
                      title={detail().isFavorite ? "Remove from Favorites" : "Add to Favorites"}
                      aria-label={detail().isFavorite ? "Remove from Favorites" : "Add to Favorites"}
                      onClick={() => void handleToggleFavorite()}
                    >
                      <HeartIcon size={16} filled={detail().isFavorite} />
                    </button>

                    <Show when={detail().mediaSources.length > 1}>
                      <select
                        class="hero-select"
                        aria-label="Media version"
                        value={selectedSourceId()}
                        onChange={(e) => setSelectedSourceId(e.currentTarget.value)}
                      >
                        <For each={detail().mediaSources}>
                          {(src) => <option value={src.id}>{src.name}</option>}
                        </For>
                      </select>
                    </Show>
                  </div>
                </div>
              </div>
            </section>

            {/* Overview & Studios */}
            <Show when={detail().overview || detail().studios.length > 0}>
              <section class="detail-section">
                <Show when={detail().overview}>
                  <p class="detail-overview">{detail().overview}</p>
                </Show>
                <Show when={detail().studios.length > 0}>
                  <div class="detail-studios">
                    <span class="muted-label">Studio</span>
                    <span>{detail().studios.slice(0, 3).join(" · ")}</span>
                  </div>
                </Show>
              </section>
            </Show>

            {/* Seasons & Episodes (for Series) */}
            <Show when={detail().type === "Series"}>
              <section class="detail-section">
                <div class="section-header-row">
                  <h2 class="section-title">Episodes</h2>
                  <Show when={seasons().length > 1}>
                    <div class="season-tabs" role="tablist" aria-label="Seasons">
                      <For each={seasons()}>
                        {(season) => (
                          <button
                            type="button"
                            role="tab"
                            aria-selected={selectedSeasonId() === season.id}
                            class="season-pill"
                            classList={{ "is-active": selectedSeasonId() === season.id }}
                            onClick={() => {
                              setSelectedSeasonId(season.id);
                              void loadEpisodesForSeason(detail().id, season.id);
                            }}
                          >
                            {season.name}
                          </button>
                        )}
                      </For>
                    </div>
                  </Show>
                </div>

                <Show
                  when={!episodesLoading()}
                  fallback={
                    <div class="episode-list">
                      <For each={[1, 2, 3]}>{() => <div class="skeleton-episode-row" />}</For>
                    </div>
                  }
                >
                  <Show
                    when={episodes().length > 0}
                    fallback={<p class="empty-copy">No episodes found for this season.</p>}
                  >
                    <div class="episode-list">
                      <For each={episodes()}>
                        {(ep) => (
                          <EpisodeRow
                            episode={ep}
                            onPlay={(target, resume) =>
                              props.onPlayItem(target, episodes(), { resume })
                            }
                            onTogglePlayed={(target) => void handleTogglePlayed(target, true)}
                            proxyCache={props.proxyCache}
                            proxyHeaders={props.proxyHeaders}
                            useProxy={props.useProxy}
                          />
                        )}
                      </For>
                    </div>
                  </Show>
                </Show>
              </section>
            </Show>

            {/* Collection Items (for BoxSets) */}
            <Show when={detail().type === "BoxSet" && collectionItems().length > 0}>
              <section class="detail-section">
                <h2 class="section-title">In This Collection</h2>
                <div class="poster-grid">
                  <For each={collectionItems()}>
                    {(child) => (
                      <MediaCard
                        item={child}
                        variant="poster"
                        onOpen={props.onOpenItem}
                        onQuickPlay={(target) => props.onPlayItem(target, collectionItems())}
                        proxyCache={props.proxyCache}
                        proxyHeaders={props.proxyHeaders}
                        useProxy={props.useProxy}
                      />
                    )}
                  </For>
                </div>
              </section>
            </Show>

            {/* Cast & Crew */}
            <Show when={detail().people.length > 0}>
              <section class="detail-section">
                <h2 class="section-title">Cast &amp; Crew</h2>
                <div class="cast-strip">
                  <For each={detail().people}>
                    {(person) => (
                      <div class="cast-card">
                        <div class="cast-avatar">
                          <ArtworkImage
                            image={person.image}
                            alt={person.name}
                            aspect="square"
                            fallbackLabel={person.name
                              .split(/\s+/)
                              .slice(0, 2)
                              .map((part) => part[0]?.toUpperCase() ?? "")
                              .join("")}
                            proxyCache={props.proxyCache}
                            proxyHeaders={props.proxyHeaders}
                            useProxy={props.useProxy}
                          />
                        </div>
                        <div class="cast-name">{person.name}</div>
                        <Show when={person.role || person.type}>
                          <div class="cast-role">{person.role || person.type}</div>
                        </Show>
                      </div>
                    )}
                  </For>
                </div>
              </section>
            </Show>
          </>
        )}
      </Show>
    </div>
  );
}
