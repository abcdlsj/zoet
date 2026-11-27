import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import type { EmbyApiClient } from "../api/client.ts";
import type {
  GenreInfo,
  LibraryCollectionType,
  LibraryFilterMode,
  LibrarySortField,
  MediaItem,
  SortOrder,
} from "../api/types.ts";
import type { ProxiedImageCache } from "../lib/imageLoader.ts";
import { CloseIcon, RefreshIcon, SearchIcon, SortOrderIcon } from "../components/Icons.tsx";
import { MediaCard } from "../components/MediaCard.tsx";

const PAGE_SIZE = 60;

const SORT_OPTIONS: Array<{ value: LibrarySortField; label: string }> = [
  { value: "SortName", label: "Title" },
  { value: "DateCreated", label: "Date Added" },
  { value: "PremiereDate", label: "Release Date" },
  { value: "CommunityRating", label: "Rating" },
  { value: "DatePlayed", label: "Recently Played" },
  { value: "Random", label: "Random" },
];

const FILTER_OPTIONS: Array<{ value: LibraryFilterMode; label: string }> = [
  { value: "all", label: "All" },
  { value: "unplayed", label: "Unplayed" },
  { value: "played", label: "Played" },
  { value: "favorites", label: "Favorites" },
];

interface LibraryViewProps {
  api: EmbyApiClient;
  libraryId: string;
  title: string;
  collectionType: LibraryCollectionType;
  /** Lists favorites across all libraries (no parent, filter fixed to favorites). */
  favoritesOnly?: boolean;
  refreshToken: number;
  searchInputRef?: (el: HTMLInputElement) => void;
  onOpenItem: (item: MediaItem) => void;
  onQuickPlay: (item: MediaItem) => void;
  onUnauthorized: () => void;
  proxyCache?: ProxiedImageCache | null;
  proxyHeaders?: Record<string, string>;
  useProxy?: boolean;
}

export function LibraryView(props: LibraryViewProps) {
  const [sortBy, setSortBy] = createSignal<LibrarySortField>("SortName");
  const [sortOrder, setSortOrder] = createSignal<SortOrder>("Ascending");
  const [filter, setFilter] = createSignal<LibraryFilterMode>(
    props.favoritesOnly ? "favorites" : "all",
  );
  const [genre, setGenre] = createSignal("");
  const [genres, setGenres] = createSignal<GenreInfo[]>([]);
  const [searchInput, setSearchInput] = createSignal("");
  const [searchTerm, setSearchTerm] = createSignal("");
  const [items, setItems] = createSignal<MediaItem[]>([]);
  const [totalCount, setTotalCount] = createSignal(0);
  const [loading, setLoading] = createSignal(true);
  const [loadingMore, setLoadingMore] = createSignal(false);
  const [error, setError] = createSignal("");

  let requestSeq = 0;
  let lastQuerySignature = "";
  let sentinelEl: HTMLDivElement | undefined;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;

  onCleanup(() => {
    if (searchTimer) clearTimeout(searchTimer);
  });

  // Reset per-library filters and search when switching media types, and fetch available genres.
  createEffect(() => {
    const libId = props.libraryId;
    const isFav = Boolean(props.favoritesOnly);
    setGenre("");
    setSearchInput("");
    setSearchTerm("");
    setFilter(isFav ? "favorites" : "all");
    void props.api.getGenres(libId || undefined).then((list) => {
      if (props.libraryId === libId) {
        setGenres(list);
      }
    });
  });

  const handleSearchInput = (value: string) => {
    setSearchInput(value);
    if (searchTimer) clearTimeout(searchTimer);
    const trimmed = value.trim();
    if (!trimmed) {
      setSearchTerm("");
      return;
    }
    searchTimer = setTimeout(() => {
      setSearchTerm(trimmed);
    }, 180);
  };

  const handleClearSearch = () => {
    if (searchTimer) clearTimeout(searchTimer);
    setSearchInput("");
    setSearchTerm("");
  };

  const loadPage = async (startIndex: number, append: boolean, silent = false) => {
    const seq = ++requestSeq;
    if (append) setLoadingMore(true);
    else if (!silent) setLoading(true);
    if (!silent) setError("");

    try {
      const res = await props.api.getLibraryItems({
        parentId: props.libraryId || undefined,
        collectionType: props.collectionType,
        searchTerm: searchTerm() || undefined,
        sortBy: sortBy(),
        sortOrder: sortOrder(),
        filter: filter(),
        genre: genre() || undefined,
        startIndex,
        limit: PAGE_SIZE,
      });
      if (seq !== requestSeq) return;
      setItems((prev) => (append ? [...prev, ...res.items] : res.items));
      setTotalCount(res.totalCount);
    } catch (err) {
      if (seq !== requestSeq) return;
      if (err && typeof err === "object" && "status" in err && (err as { status: number }).status === 401) {
        props.onUnauthorized();
        return;
      }
      if (!silent) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (seq === requestSeq) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  };

  createEffect(() => {
    const sig = `${props.libraryId}|${props.collectionType}|${searchTerm()}|${sortBy()}|${sortOrder()}|${filter()}|${genre()}`;
    const token = props.refreshToken;
    const isSilent = sig === lastQuerySignature && token > 0 && items().length > 0;
    lastQuerySignature = sig;
    void loadPage(0, false, isSilent);
  });

  // Automatically load the next page when scrolling near the bottom of large libraries.
  createEffect(() => {
    const hasMore = items().length < totalCount();
    if (!hasMore || loading() || loadingMore() || !sentinelEl || typeof IntersectionObserver === "undefined") {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !loadingMore() && items().length < totalCount()) {
          void loadPage(items().length, true);
        }
      },
      { rootMargin: "320px 0px" },
    );
    observer.observe(sentinelEl);
    onCleanup(() => observer.disconnect());
  });

  const handleSortChange = (next: LibrarySortField) => {
    setSortBy(next);
    if (next === "DateCreated" || next === "PremiereDate" || next === "CommunityRating" || next === "DatePlayed") {
      setSortOrder("Descending");
    } else {
      setSortOrder("Ascending");
    }
  };

  return (
    <div class="view-stage library-stage">
      <div class="library-header">
        <div class="library-title-group">
          <h1 class="page-title">{props.title}</h1>
          <Show when={!loading()}>
            <span class="count-pill tabular-nums">{totalCount()}</span>
          </Show>
        </div>

        <div class="library-toolbar">
          <div class="library-search">
            <SearchIcon size={14} class="library-search-icon" />
            <input
              ref={props.searchInputRef}
              type="text"
              class="library-search-input"
              placeholder={`Search ${props.title}…`}
              aria-label={`Search ${props.title}`}
              value={searchInput()}
              onInput={(e) => handleSearchInput(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  if (searchInput()) {
                    handleClearSearch();
                  } else {
                    e.currentTarget.blur();
                  }
                }
              }}
            />
            <span class="library-search-trailing">
              <Show when={searchInput()} fallback={<kbd class="search-kbd">/</kbd>}>
                <button
                  type="button"
                  class="search-clear-btn"
                  aria-label={`Clear ${props.title} search`}
                  onClick={handleClearSearch}
                >
                  <CloseIcon size={12} />
                </button>
              </Show>
            </span>
          </div>

          <Show when={!props.favoritesOnly}>
            <div class="segmented" role="tablist" aria-label="Filter items">
              <For each={FILTER_OPTIONS}>
                {(opt) => (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={filter() === opt.value}
                    class="segmented-item"
                    classList={{ "is-active": filter() === opt.value }}
                    onClick={() => setFilter(opt.value)}
                  >
                    {opt.label}
                  </button>
                )}
              </For>
            </div>
          </Show>

          <Show when={genres().length > 0}>
            <select
              class="select-input"
              aria-label="Filter by genre"
              value={genre()}
              onChange={(e) => setGenre(e.currentTarget.value)}
            >
              <option value="">All Genres</option>
              <For each={genres()}>
                {(g) => <option value={g.name}>{g.name}</option>}
              </For>
            </select>
          </Show>

          <div class="sort-control">
            <select
              class="select-input"
              aria-label="Sort by"
              value={sortBy()}
              onChange={(e) => handleSortChange(e.currentTarget.value as LibrarySortField)}
            >
              <For each={SORT_OPTIONS}>
                {(opt) => <option value={opt.value}>{opt.label}</option>}
              </For>
            </select>
            <button
              type="button"
              class="icon-btn icon-btn-bordered"
              title={sortOrder() === "Ascending" ? "Sort Ascending" : "Sort Descending"}
              aria-label="Toggle sort order"
              onClick={() =>
                setSortOrder((cur) => (cur === "Ascending" ? "Descending" : "Ascending"))
              }
            >
              <SortOrderIcon size={15} descending={sortOrder() === "Descending"} />
            </button>
          </div>
        </div>
      </div>

      <Show when={error()}>
        <div class="inline-error-bar">
          <span>{error()}</span>
          <button type="button" class="btn btn-sm" onClick={() => void loadPage(0, false)}>
            <RefreshIcon size={13} />
            <span>Retry</span>
          </button>
        </div>
      </Show>

      <Show
        when={!loading()}
        fallback={
          <div class="poster-grid">
            <For each={[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]}>
              {() => <div class="skeleton-card-poster" />}
            </For>
          </div>
        }
      >
        <Show
          when={items().length > 0}
          fallback={
            <div class="empty-state">
              <h2 class="empty-title">
                {searchTerm()
                  ? `No matches in ${props.title}`
                  : props.favoritesOnly && genre() === ""
                    ? "No favorites yet"
                    : "No matching items"}
              </h2>
              <p class="empty-copy">
                {searchTerm()
                  ? `No items matched “${searchTerm()}” in ${props.title}.`
                  : props.favoritesOnly && genre() === ""
                    ? "Mark movies, shows or collections as favorites to see them here."
                    : "Try clearing your active filter or genre selection."}
              </p>
              <Show
                when={
                  Boolean(searchTerm()) ||
                  (!props.favoritesOnly && filter() !== "all") ||
                  genre() !== ""
                }
              >
                <button
                  type="button"
                  class="btn"
                  onClick={() => {
                    handleClearSearch();
                    setFilter(props.favoritesOnly ? "favorites" : "all");
                    setGenre("");
                  }}
                >
                  {searchTerm() ? "Clear Search & Filters" : "Clear Filters"}
                </button>
              </Show>
            </div>
          }
        >
          <div class="poster-grid">
            <For each={items()}>
              {(item) => (
                <MediaCard
                  item={item}
                  variant="poster"
                  onOpen={props.onOpenItem}
                  onQuickPlay={props.onQuickPlay}
                  proxyCache={props.proxyCache}
                  proxyHeaders={props.proxyHeaders}
                  useProxy={props.useProxy}
                />
              )}
            </For>
          </div>

          <Show when={items().length < totalCount()}>
            <div ref={sentinelEl} class="pagination-bar">
              <span class="pagination-meta tabular-nums">
                Showing {items().length} of {totalCount()}
              </span>
              <button
                type="button"
                class="btn"
                disabled={loadingMore()}
                onClick={() => void loadPage(items().length, true)}
              >
                {loadingMore() ? "Loading…" : "Load More"}
              </button>
            </div>
          </Show>
        </Show>
      </Show>
    </div>
  );
}
