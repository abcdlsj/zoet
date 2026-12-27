import { createEffect, createMemo, createSignal, For, onCleanup, Show, untrack } from "solid-js";
import type { EmbyApiClient } from "../api/client.ts";
import type { MediaItem, MediaStreamInfo, PersonInfo, PreferredPlayMethod } from "../api/types.ts";
import {
  formatEpisodeCode,
  formatMediaBadges,
  formatRating,
  formatRuntime,
  formatTimecode,
} from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import type { ProxiedImageCache } from "../lib/imageLoader.ts";
import { Overview } from "../components/Overview.tsx";
import { ArtworkImage } from "../components/ArtworkImage.tsx";
import { EpisodeRow } from "../components/EpisodeRow.tsx";
import { CheckIcon, HeartIcon, PlayIcon, RefreshIcon, StarIcon } from "../components/Icons.tsx";
import { MediaCard } from "../components/MediaCard.tsx";

interface DetailViewProps {
  api: EmbyApiClient;
  itemId: string;
  initialExpanded?: boolean;
  onReady: () => void;
  refreshToken: number;
  defaultPlayMethod: PreferredPlayMethod;
  onPlayItem: (
    item: MediaItem,
    playlist?: MediaItem[],
    options?: {
      resume?: boolean;
      mediaSourceId?: string;
      transcode?: boolean;
      audioStreamIndex?: number;
      subtitleStreamIndex?: number | null;
    },
  ) => void;
  onOpenItem: (item: MediaItem) => void;
  onOpenPerson: (person: PersonInfo) => void;
  onNotify: (message: string) => void;
  onMutated?: () => void;
  onUnauthorized: () => void;
  proxyCache?: ProxiedImageCache | null;
  proxyHeaders?: Record<string, string>;
  useProxy?: boolean;
}

function formatStreamLabel(stream: MediaStreamInfo, kind: "Audio" | "Subtitle"): string {
  if (stream.displayTitle) return stream.displayTitle;
  const parts: string[] = [];
  if (stream.title) parts.push(stream.title);
  if (stream.language) parts.push(stream.language.toUpperCase());
  if (stream.codec) parts.push(stream.codec.toUpperCase());
  if (stream.type === "Audio" && stream.channels) {
    parts.push(
      stream.channels === 8
        ? "7.1"
        : stream.channels === 6
          ? "5.1"
          : stream.channels === 2
            ? "2.0"
            : t("detail.streamChannels", { count: stream.channels }),
    );
  }
  if (stream.type === "Subtitle" && stream.isExternal) {
    parts.push(t("detail.streamExternal"));
  }
  if (parts.length > 0) return parts.join(" · ");
  return kind === "Audio"
    ? t("detail.streamAudioFallback", { index: stream.index })
    : t("detail.streamSubtitleFallback", { index: stream.index });
}

export function DetailView(props: DetailViewProps) {
  const [item, setItem] = createSignal<MediaItem | null>(null);
  const [seasons, setSeasons] = createSignal<MediaItem[]>([]);
  const [selectedSeasonId, setSelectedSeasonId] = createSignal<string | null>(null);
  const [episodes, setEpisodes] = createSignal<MediaItem[]>([]);
  const [collectionItems, setCollectionItems] = createSignal<MediaItem[]>([]);
  const [selectedSourceId, setSelectedSourceId] = createSignal<string>("");
  const [selectedAudioIndex, setSelectedAudioIndex] = createSignal<number | undefined>(undefined);
  const [selectedSubIndex, setSelectedSubIndex] = createSignal<number | null | undefined>(undefined);
  const [playMethodOverride, setPlayMethodOverride] = createSignal<PreferredPlayMethod | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [episodesLoading, setEpisodesLoading] = createSignal(false);
  const [error, setError] = createSignal("");
  const [logoFailed, setLogoFailed] = createSignal(false);

  let loadSeq = 0;
  let epSeq = 0;
  onCleanup(() => { loadSeq++; epSeq++; });
  // Bumped around every played/favorite change. A load that started before the
  // change finished may carry the old flags, so it keeps the ones on screen.
  let userDataEpoch = 0;
  const keepUserData = (fresh: MediaItem, shown: MediaItem | null | undefined): MediaItem =>
    shown && shown.id === fresh.id
      ? {
          ...fresh,
          played: shown.played,
          isFavorite: shown.isFavorite,
          resumeSeconds: shown.resumeSeconds,
          playedPercentage: shown.playedPercentage,
        }
      : fresh;
  let loadedItemId = "";

  const effectivePlayMethod = () => playMethodOverride() ?? props.defaultPlayMethod;

  const syncDefaultTracksForSource = (sourceId: string, curItem: MediaItem | null) => {
    const src = curItem?.mediaSources.find((s) => s.id === sourceId) ?? curItem?.mediaSources[0];
    if (!src) {
      setSelectedAudioIndex(undefined);
      setSelectedSubIndex(undefined);
      return;
    }
    const audioStreams = src.mediaStreams.filter((s) => s.type === "Audio");
    const defaultAudio = audioStreams.find((s) => s.isDefault) ?? audioStreams[0];
    setSelectedAudioIndex(defaultAudio?.index);

    const subStreams = src.mediaStreams.filter((s) => s.type === "Subtitle");
    const defaultSub = subStreams.find((s) => s.isDefault);
    setSelectedSubIndex(defaultSub ? defaultSub.index : undefined);
  };

  const loadEpisodesForSeason = async (
    seriesId: string,
    seasonId?: string,
    silent = false,
  ) => {
    const seq = ++epSeq;
    const epoch = userDataEpoch;
    if (!silent) setEpisodesLoading(true);
    try {
      const eps = await props.api.getEpisodes(seriesId, seasonId, { bypassCache: silent });
      if (seq !== epSeq) return;
      if (epoch !== userDataEpoch) {
        const shown = new Map(episodes().map((ep) => [ep.id, ep]));
        setEpisodes(eps.map((ep) => keepUserData(ep, shown.get(ep.id))));
      } else {
        setEpisodes(eps);
      }
    } catch {
      if (seq === epSeq && !silent) setEpisodes([]);
    } finally {
      if (seq === epSeq) setEpisodesLoading(false);
    }
  };

  const loadDetail = async (silent = false) => {
    const seq = ++loadSeq;
    const epoch = userDataEpoch;
    if (!silent) {
      epSeq++;
      setLoading(true);
      setItem(null);
      setEpisodesLoading(false);
      setError("");
      setLogoFailed(false);
      setSeasons([]);
      setEpisodes([]);
      setCollectionItems([]);
      setPlayMethodOverride(null);
    }

    try {
      const fetched = await props.api.getItem(props.itemId, { bypassCache: silent });
      if (seq !== loadSeq) return;
      const detail = epoch === userDataEpoch ? fetched : keepUserData(fetched, item());
      const isNewItem = loadedItemId !== detail.id;
      loadedItemId = detail.id;
      setItem(detail);
      if (isNewItem || !selectedSourceId()) {
        const firstSrcId = detail.mediaSources[0]?.id ?? "";
        setSelectedSourceId(firstSrcId);
        syncDefaultTracksForSource(firstSrcId, detail);
      }

      if (detail.type === "Series") {
        const seasonList = await props.api.getSeasons(detail.id, { bypassCache: silent });
        if (seq !== loadSeq) return;
        setSeasons(seasonList);
        if (seasonList.length > 0) {
          const keepSeason =
            !isNewItem && selectedSeasonId()
              ? seasonList.find((s) => s.id === selectedSeasonId())
              : undefined;
          const preferred =
            keepSeason ??
            seasonList.find((s) => (s.episodeNumber ?? 1) > 0 && !s.played) ??
            seasonList.find((s) => (s.episodeNumber ?? 1) > 0) ??
            seasonList[0];
          setSelectedSeasonId(preferred.id);
          await loadEpisodesForSeason(detail.id, preferred.id, silent);
        } else {
          setSelectedSeasonId(null);
          await loadEpisodesForSeason(detail.id, undefined, silent);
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
      if (!silent) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (seq === loadSeq) {
        setLoading(false);
        if (!silent) props.onReady();
      }
    }
  };

  createEffect(() => {
    const id = props.itemId;
    const token = props.refreshToken;
    const isSilentRefresh = id === loadedItemId && token > 0 && untrack(item) !== null;
    void loadDetail(isSilentRefresh);
  });

  const activeMediaSource = createMemo(() => {
    const cur = item();
    if (!cur) return undefined;
    return cur.mediaSources.find((s) => s.id === selectedSourceId()) ?? cur.mediaSources[0];
  });

  const audioStreams = createMemo(() =>
    (activeMediaSource()?.mediaStreams ?? []).filter((s) => s.type === "Audio"),
  );
  const subtitleStreams = createMemo(() =>
    (activeMediaSource()?.mediaStreams ?? []).filter((s) => s.type === "Subtitle"),
  );

  const technicalBadges = createMemo(() => formatMediaBadges(activeMediaSource()));

  const seriesPrimaryEpisode = createMemo(() => {
    const eps = episodes();
    if (eps.length === 0) return null;
    return eps.find((e) => e.resumeSeconds > 0) ?? eps.find((e) => !e.played) ?? eps[0];
  });

  const handleTogglePlayed = async (target: MediaItem, isEpisode = false) => {
    const nextPlayed = !target.played;
    userDataEpoch++;
    try {
      await props.api.setPlayed(target.id, nextPlayed);
      userDataEpoch++;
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
      props.onNotify(nextPlayed ? t("toast.markedPlayed") : t("toast.markedUnplayed"));
      props.onMutated?.();
    } catch (err) {
      props.onNotify(err instanceof Error ? err.message : t("toast.playedUpdateFailed"));
    }
  };

  const handleToggleFavorite = async () => {
    const cur = item();
    if (!cur) return;
    const nextFav = !cur.isFavorite;
    userDataEpoch++;
    try {
      await props.api.setFavorite(cur.id, nextFav);
      userDataEpoch++;
      setItem((latest) => (latest && latest.id === cur.id ? { ...latest, isFavorite: nextFav } : latest));
      props.onNotify(nextFav ? t("toast.addedFavorite") : t("toast.removedFavorite"));
    } catch (err) {
      props.onNotify(err instanceof Error ? err.message : t("toast.favoriteUpdateFailed"));
    }
  };

  return (
    <div class="view-stage detail-stage">
      <Show when={error()}>
        <div class="inline-error-bar">
          <span>{error()}</span>
          <button type="button" class="btn btn-sm" onClick={() => void loadDetail()}>
            <RefreshIcon size={13} />
            <span>{t("common.retry")}</span>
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
            {/* Cinematic Widescreen Backdrop Hero (Apple TV+ / Infuse 8 style) */}
            <section
              class="detail-hero"
              classList={{ "has-no-backdrop": !detail().backdrop && !detail().landscape }}
            >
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
                <div class="detail-hero-content">
                  <Show
                    when={detail().logo && !logoFailed()}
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

                  <Show when={detail().overview}>
                    <Overview class="detail-hero-overview" text={detail().overview} lines={3} initialExpanded={props.initialExpanded} />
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
                                ? t("detail.resumeEpisode", {
                                    code: formatEpisodeCode(ep(), false),
                                    time: formatTimecode(ep().resumeSeconds),
                                  })
                                : t("detail.playEpisode", {
                                    code: formatEpisodeCode(ep(), false),
                                  })}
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
                            transcode: effectivePlayMethod() === "transcode",
                            audioStreamIndex: selectedAudioIndex(),
                            subtitleStreamIndex: selectedSubIndex(),
                          })
                        }
                      >
                        <PlayIcon size={14} />
                        <span>
                          {detail().resumeSeconds > 0
                            ? t("detail.resumeAt", { time: formatTimecode(detail().resumeSeconds) })
                            : t("detail.play")}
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
                              transcode: effectivePlayMethod() === "transcode",
                              audioStreamIndex: selectedAudioIndex(),
                              subtitleStreamIndex: selectedSubIndex(),
                            })
                          }
                        >
                          {t("detail.playFromStart")}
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
                        <span>{t("detail.playFirst")}</span>
                      </button>
                    </Show>

                    <button
                      type="button"
                      class="hero-icon-btn"
                      classList={{ "is-active": detail().played }}
                      title={detail().played ? t("detail.markUnplayed") : t("detail.markPlayed")}
                      aria-label={detail().played ? t("detail.markUnplayed") : t("detail.markPlayed")}
                      onClick={() => void handleTogglePlayed(detail(), false)}
                    >
                      <CheckIcon size={16} />
                    </button>

                    <button
                      type="button"
                      class="hero-icon-btn is-favorite"
                      classList={{ "is-active": detail().isFavorite }}
                      title={
                        detail().isFavorite ? t("detail.removeFavorite") : t("detail.addFavorite")
                      }
                      aria-label={
                        detail().isFavorite ? t("detail.removeFavorite") : t("detail.addFavorite")
                      }
                      onClick={() => void handleToggleFavorite()}
                    >
                      <HeartIcon size={16} filled={detail().isFavorite} />
                    </button>

                    <Show when={detail().mediaSources.length > 1}>
                      <select
                        class="hero-select"
                        aria-label={t("detail.mediaVersionAria")}
                        value={selectedSourceId()}
                        onChange={(e) => {
                          const id = e.currentTarget.value;
                          setSelectedSourceId(id);
                          syncDefaultTracksForSource(id, detail());
                        }}
                      >
                        <For each={detail().mediaSources}>
                          {(src) => <option value={src.id}>{src.name}</option>}
                        </For>
                      </select>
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
                        class="btn hero-btn-secondary hero-mode-pill"
                        title={t("detail.playModeToggleTitle")}
                        onClick={() =>
                          setPlayMethodOverride(
                            effectivePlayMethod() === "direct" ? "transcode" : "direct",
                          )
                        }
                      >
                        {effectivePlayMethod() === "transcode"
                          ? t("detail.hlsTranscode")
                          : t("detail.directPlay")}
                      </button>
                    </Show>
                  </div>

                  {/* Server Stream Audio & Subtitle Pre-Selection */}
                  <Show
                    when={
                      (detail().type === "Movie" ||
                        detail().type === "Episode" ||
                        detail().type === "Video") &&
                      (audioStreams().length > 1 || subtitleStreams().length > 0)
                    }
                  >
                    <div class="detail-stream-selectors">
                      <Show when={audioStreams().length > 1}>
                        <label class="stream-picker">
                          <span class="stream-picker-label">{t("detail.audio")}</span>
                          <select
                            class="hero-select"
                            aria-label={t("detail.audioTrackAria")}
                            value={selectedAudioIndex() !== undefined ? String(selectedAudioIndex()) : ""}
                            onChange={(e) => {
                              const val = Number.parseInt(e.currentTarget.value, 10);
                              setSelectedAudioIndex(Number.isFinite(val) ? val : undefined);
                            }}
                          >
                            <For each={audioStreams()}>
                              {(st) => (
                                <option value={String(st.index)}>
                                  {formatStreamLabel(st, "Audio")}
                                </option>
                              )}
                            </For>
                          </select>
                        </label>
                      </Show>

                      <Show when={subtitleStreams().length > 0}>
                        <label class="stream-picker">
                          <span class="stream-picker-label">{t("detail.subtitles")}</span>
                          <select
                            class="hero-select"
                            aria-label={t("detail.subtitleTrackAria")}
                            value={
                              selectedSubIndex() === null
                                ? "off"
                                : selectedSubIndex() !== undefined
                                  ? String(selectedSubIndex())
                                  : "auto"
                            }
                            onChange={(e) => {
                              const raw = e.currentTarget.value;
                              if (raw === "off") setSelectedSubIndex(null);
                              else if (raw === "auto") setSelectedSubIndex(undefined);
                              else {
                                const val = Number.parseInt(raw, 10);
                                setSelectedSubIndex(Number.isFinite(val) ? val : undefined);
                              }
                            }}
                          >
                            <option value="auto">{t("detail.subtitleDefault")}</option>
                            <option value="off">{t("detail.subtitleOff")}</option>
                            <For each={subtitleStreams()}>
                              {(st) => (
                                <option value={String(st.index)}>
                                  {formatStreamLabel(st, "Subtitle")}
                                </option>
                              )}
                            </For>
                          </select>
                        </label>
                      </Show>
                    </div>
                  </Show>
                </div>

                {/* Lower-right balanced credits column (Apple TV+ style) */}
                {(() => {
                  const directors = () =>
                    detail()
                      .people.filter((p) => p.type === "Director")
                      .slice(0, 2);
                  const castNames = () =>
                    detail()
                      .people.filter((p) => p.type === "Actor")
                      .slice(0, 3);
                  const names = (people: PersonInfo[]) => (
                    <For each={people}>
                      {(person, index) => (
                        <>
                          {index() ? ", " : ""}
                          <button type="button" class="credit-person"
                            aria-label={t("person.works", { name: person.name })}
                            onClick={() => props.onOpenPerson(person)}>{person.name}</button>
                        </>
                      )}
                    </For>
                  );
                  const hasCredits = () =>
                    directors().length > 0 ||
                    castNames().length > 0 ||
                    detail().studios.length > 0;
                  return (
                    <Show when={hasCredits()}>
                      <aside class="detail-hero-credits">
                        <Show when={directors().length > 0}>
                          <div class="hero-credit-row">
                            <span class="hero-credit-label">{t("detail.director")}</span>
                            <span class="hero-credit-value">{names(directors())}</span>
                          </div>
                        </Show>
                        <Show when={castNames().length > 0}>
                          <div class="hero-credit-row">
                            <span class="hero-credit-label">{t("detail.starring")}</span>
                            <span class="hero-credit-value">{names(castNames())}</span>
                          </div>
                        </Show>
                        <Show when={detail().studios.length > 0}>
                          <div class="hero-credit-row">
                            <span class="hero-credit-label">{t("detail.studio")}</span>
                            <span class="hero-credit-value">
                              {detail().studios.slice(0, 2).join(" · ")}
                            </span>
                          </div>
                        </Show>
                      </aside>
                    </Show>
                  );
                })()}
              </div>
            </section>

            {/* Seasons & Episodes (for Series) */}
            <Show when={detail().type === "Series"}>
              <section class="detail-section">
                <div class="section-header-row">
                  <h2 class="section-title">{t("detail.episodes")}</h2>
                  <Show when={seasons().length > 1}>
                    <div class="season-tabs" role="tablist" aria-label={t("detail.seasonsAria")}>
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
                    fallback={<p class="empty-copy">{t("detail.noEpisodes")}</p>}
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
                <h2 class="section-title">{t("detail.inCollection")}</h2>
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
                <h2 class="section-title">{t("detail.castAndCrew")}</h2>
                <div class="cast-strip">
                  <For each={detail().people}>
                    {(person) => (
                      <button
                        type="button"
                        class="cast-card"
                        title={t("person.works", { name: person.name })}
                        aria-label={t("person.works", { name: person.name })}
                        onClick={() => props.onOpenPerson(person)}
                      >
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
                          <div class="cast-role">{person.type === "Director" && (!person.role || person.role === "Director") ? t("detail.director") : person.role || person.type}</div>
                        </Show>
                      </button>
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
