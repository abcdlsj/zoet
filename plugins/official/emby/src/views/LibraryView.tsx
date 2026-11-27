import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import type { EmbyApiClient } from "../api/client.ts";
import type {
  GenreInfo,
  LibraryCollectionType,
  LibraryFilterMode,
  LibrarySortField,
  MediaItem,
  MediaLibrary,
  SortOrder,
} from "../api/types.ts";
import {
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  FilterIcon,
  RefreshIcon,
  SearchIcon,
  SortOrderIcon,
  StarIcon,
} from "../components/Icons.tsx";
import { MediaCard } from "../components/MediaCard.tsx";
import { libraryIcon } from "../components/Sidebar.tsx";
import type { ProxiedImageCache } from "../lib/imageLoader.ts";

const PAGE_SIZE = 60;

interface SortOptionMeta {
  value: LibrarySortField;
  label: string;
  defaultOrder: SortOrder;
  ascLabel: string;
  descLabel: string;
}

const SORT_OPTIONS: SortOptionMeta[] = [
  {
    value: "CommunityRating",
    label: "IMDB Rating",
    defaultOrder: "Descending",
    ascLabel: "Low → High",
    descLabel: "High → Low",
  },
  {
    value: "DateCreated",
    label: "Date Added",
    defaultOrder: "Descending",
    ascLabel: "Oldest First",
    descLabel: "Newest First",
  },
  {
    value: "PremiereDate",
    label: "Release Date",
    defaultOrder: "Descending",
    ascLabel: "Oldest First",
    descLabel: "Newest First",
  },
  {
    value: "SortName",
    label: "Title",
    defaultOrder: "Ascending",
    ascLabel: "A → Z",
    descLabel: "Z → A",
  },
  {
    value: "DatePlayed",
    label: "Recently Played",
    defaultOrder: "Descending",
    ascLabel: "Oldest First",
    descLabel: "Most Recent",
  },
  {
    value: "Random",
    label: "Random",
    defaultOrder: "Ascending",
    ascLabel: "Shuffle",
    descLabel: "Shuffle",
  },
];

const FILTER_OPTIONS: Array<{ value: LibraryFilterMode; label: string }> = [
  { value: "all", label: "All" },
  { value: "unplayed", label: "Unplayed" },
  { value: "played", label: "Played" },
  { value: "favorites", label: "Favorites" },
];

const MIN_RATING_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0, label: "Any" },
  { value: 6, label: "6+" },
  { value: 7, label: "7+" },
  { value: 7.5, label: "7.5+" },
  { value: 8, label: "8+" },
  { value: 8.5, label: "8.5+" },
];

interface LibraryViewProps {
  api: EmbyApiClient;
  libraryId: string;
  title: string;
  collectionType: LibraryCollectionType;
  /** All media libraries for the top Infuse-style switcher strip. */
  libraries?: MediaLibrary[];
  onSelectLibrary?: (lib: MediaLibrary) => void;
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
  const [sortBy, setSortBy] = createSignal<LibrarySortField>("DateCreated");
  const [sortOrder, setSortOrder] = createSignal<SortOrder>("Descending");
  const [filter, setFilter] = createSignal<LibraryFilterMode>(
    props.favoritesOnly ? "favorites" : "all",
  );
  const [genre, setGenre] = createSignal("");
  const [minRating, setMinRating] = createSignal(0);
  const [genres, setGenres] = createSignal<GenreInfo[]>([]);
  const [searchInput, setSearchInput] = createSignal("");
  const [searchTerm, setSearchTerm] = createSignal("");
  const [items, setItems] = createSignal<MediaItem[]>([]);
  const [totalCount, setTotalCount] = createSignal(0);
  const [loading, setLoading] = createSignal(true);
  const [loadingMore, setLoadingMore] = createSignal(false);
  const [error, setError] = createSignal("");
  const [openMenu, setOpenMenu] = createSignal<"none" | "filter" | "sort">("none");

  let requestSeq = 0;
  let lastQuerySignature = "";
  let sentinelEl: HTMLDivElement | undefined;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;

  onCleanup(() => {
    if (searchTimer) clearTimeout(searchTimer);
  });

  // Reset per-library filters and search when switching libraries, keeping preferred sort order.
  createEffect(() => {
    const libId = props.libraryId;
    const isFav = Boolean(props.favoritesOnly);
    setGenre("");
    setMinRating(0);
    setSearchInput("");
    setSearchTerm("");
    setOpenMenu("none");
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

  const resetFilters = () => {
    setFilter(props.favoritesOnly ? "favorites" : "all");
    setGenre("");
    setMinRating(0);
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
        minCommunityRating: minRating() > 0 ? minRating() : undefined,
        startIndex,
        limit: PAGE_SIZE,
      });
      if (seq !== requestSeq) return;
      setItems((prev) => (append ? [...prev, ...res.items] : res.items));
      setTotalCount(res.totalCount);
    } catch (err) {
      if (seq !== requestSeq) return;
      if (
        err &&
        typeof err === "object" &&
        "status" in err &&
        (err as { status: number }).status === 401
      ) {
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
    const sig = `${props.libraryId}|${props.collectionType}|${searchTerm()}|${sortBy()}|${sortOrder()}|${filter()}|${genre()}|${minRating()}`;
    const token = props.refreshToken;
    const isSilent = sig === lastQuerySignature && token > 0 && items().length > 0;
    lastQuerySignature = sig;
    void loadPage(0, false, isSilent);
  });

  // Automatically load the next page when scrolling near the bottom of large libraries.
  createEffect(() => {
    const hasMore = items().length < totalCount();
    if (
      !hasMore ||
      loading() ||
      loadingMore() ||
      !sentinelEl ||
      typeof IntersectionObserver === "undefined"
    ) {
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

  const handleSelectSort = (opt: SortOptionMeta) => {
    if (sortBy() === opt.value) {
      if (opt.value !== "Random") {
        setSortOrder((cur) => (cur === "Ascending" ? "Descending" : "Ascending"));
      }
    } else {
      setSortBy(opt.value);
      setSortOrder(opt.defaultOrder);
    }
    setOpenMenu("none");
  };

  const currentSortMeta = createMemo(
    () => SORT_OPTIONS.find((o) => o.value === sortBy()) ?? SORT_OPTIONS[0],
  );

  const activeFilterCount = createMemo(() => {
    let count = 0;
    if (!props.favoritesOnly && filter() !== "all") count++;
    if (minRating() > 0) count++;
    if (genre() !== "") count++;
    return count;
  });

  const showLibrarySwitcher = createMemo(
    () => !props.favoritesOnly && (props.libraries?.length ?? 0) > 1 && Boolean(props.onSelectLibrary),
  );

  const filterLabelFor = (mode: LibraryFilterMode) =>
    FILTER_OPTIONS.find((o) => o.value === mode)?.label ?? mode;

  return (
    <div class="view-stage library-stage">
      <div class="library-sticky-header">
        <Show when={showLibrarySwitcher()}>
          <div class="library-switcher-bar" role="tablist" aria-label="Media libraries">
            <For each={props.libraries}>
              {(lib) => {
                const active = () => lib.id === props.libraryId;
                return (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={active()}
                    class="library-tab"
                    classList={{ "is-active": active() }}
                    onClick={() => {
                      if (!active()) props.onSelectLibrary?.(lib);
                    }}
                  >
                    <span class="library-tab-icon">{libraryIcon(lib.collectionType, 14)}</span>
                    <span class="library-tab-label">{lib.name}</span>
                  </button>
                );
              }}
            </For>
          </div>
        </Show>

        <div class="library-control-row">
          <div class="library-title-group">
            <h1 class="library-heading">{props.title}</h1>
            <Show when={!loading()}>
              <span class="count-pill tabular-nums">{totalCount()}</span>
            </Show>

            <Show when={activeFilterCount() > 0}>
              <div class="active-filter-chips">
                <Show when={!props.favoritesOnly && filter() !== "all"}>
                  <button
                    type="button"
                    class="active-filter-chip"
                    onClick={() => setFilter("all")}
                    title="Clear watch status filter"
                  >
                    <span>{filterLabelFor(filter())}</span>
                    <CloseIcon size={10} />
                  </button>
                </Show>
                <Show when={minRating() > 0}>
                  <button
                    type="button"
                    class="active-filter-chip tabular-nums"
                    onClick={() => setMinRating(0)}
                    title="Clear minimum IMDB rating filter"
                  >
                    <StarIcon size={10} />
                    <span>IMDB {minRating()}+</span>
                    <CloseIcon size={10} />
                  </button>
                </Show>
                <Show when={genre() !== ""}>
                  <button
                    type="button"
                    class="active-filter-chip"
                    onClick={() => setGenre("")}
                    title="Clear genre filter"
                  >
                    <span>{genre()}</span>
                    <CloseIcon size={10} />
                  </button>
                </Show>
              </div>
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

            <div class="toolbar-menu-wrap">
              <button
                type="button"
                class="toolbar-pill-btn"
                classList={{
                  "is-active": openMenu() === "filter" || activeFilterCount() > 0,
                }}
                aria-haspopup="menu"
                aria-expanded={openMenu() === "filter"}
                onClick={() => setOpenMenu((m) => (m === "filter" ? "none" : "filter"))}
              >
                <FilterIcon size={14} />
                <span>Filter</span>
                <Show when={activeFilterCount() > 0}>
                  <span class="toolbar-badge tabular-nums">{activeFilterCount()}</span>
                </Show>
                <ChevronDownIcon size={12} />
              </button>

              <Show when={openMenu() === "filter"}>
                <div class="menu-scrim" onClick={() => setOpenMenu("none")} />
                <div
                  class="toolbar-popover filter-popover"
                  role="dialog"
                  aria-label="Filter media"
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.stopPropagation();
                      setOpenMenu("none");
                    }
                  }}
                >
                  <Show when={!props.favoritesOnly}>
                    <div class="toolbar-popover-group">
                      <div class="toolbar-popover-label">Status</div>
                      <div class="toolbar-chip-grid">
                        <For each={FILTER_OPTIONS}>
                          {(opt) => (
                            <button
                              type="button"
                              class="toolbar-chip"
                              classList={{ "is-selected": filter() === opt.value }}
                              onClick={() => setFilter(opt.value)}
                            >
                              {opt.label}
                            </button>
                          )}
                        </For>
                      </div>
                    </div>
                  </Show>

                  <div class="toolbar-popover-group">
                    <div class="toolbar-popover-label">
                      <StarIcon size={11} />
                      <span>Minimum IMDB Rating</span>
                    </div>
                    <div class="toolbar-chip-grid tabular-nums">
                      <For each={MIN_RATING_OPTIONS}>
                        {(opt) => (
                          <button
                            type="button"
                            class="toolbar-chip"
                            classList={{ "is-selected": minRating() === opt.value }}
                            onClick={() => setMinRating(opt.value)}
                          >
                            {opt.label}
                          </button>
                        )}
                      </For>
                    </div>
                  </div>

                  <Show when={genres().length > 0}>
                    <div class="toolbar-popover-group">
                      <div class="toolbar-popover-label">Genre</div>
                      <select
                        class="select-input toolbar-popover-select"
                        aria-label="Filter by genre"
                        value={genre()}
                        onChange={(e) => setGenre(e.currentTarget.value)}
                      >
                        <option value="">All Genres</option>
                        <For each={genres()}>
                          {(g) => <option value={g.name}>{g.name}</option>}
                        </For>
                      </select>
                    </div>
                  </Show>

                  <Show when={activeFilterCount() > 0}>
                    <div class="popover-divider" />
                    <button
                      type="button"
                      class="toolbar-popover-reset"
                      onClick={() => {
                        resetFilters();
                        setOpenMenu("none");
                      }}
                    >
                      Reset Filters
                    </button>
                  </Show>
                </div>
              </Show>
            </div>

            <div class="toolbar-menu-wrap">
              <button
                type="button"
                class="toolbar-pill-btn"
                classList={{ "is-active": openMenu() === "sort" }}
                aria-haspopup="menu"
                aria-expanded={openMenu() === "sort"}
                onClick={() => setOpenMenu((m) => (m === "sort" ? "none" : "sort"))}
              >
                <SortOrderIcon size={14} descending={sortOrder() === "Descending"} />
                <span>{currentSortMeta().label}</span>
                <ChevronDownIcon size={12} />
              </button>

              <Show when={openMenu() === "sort"}>
                <div class="menu-scrim" onClick={() => setOpenMenu("none")} />
                <div
                  class="toolbar-popover sort-popover"
                  role="menu"
                  aria-label="Sort media"
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.stopPropagation();
                      setOpenMenu("none");
                    }
                  }}
                >
                  <div class="toolbar-popover-label">Sort By</div>
                  <div class="toolbar-sort-list">
                    <For each={SORT_OPTIONS}>
                      {(opt) => {
                        const isSelected = () => sortBy() === opt.value;
                        return (
                          <button
                            type="button"
                            class="popover-item"
                            classList={{ "is-selected": isSelected() }}
                            role="menuitemradio"
                            aria-checked={isSelected()}
                            onClick={() => handleSelectSort(opt)}
                          >
                            <span class="popover-item-main">
                              <Show when={opt.value === "CommunityRating"}>
                                <StarIcon size={12} />
                              </Show>
                              <span>{opt.label}</span>
                            </span>
                            <Show when={isSelected()}>
                              <CheckIcon size={14} />
                            </Show>
                          </button>
                        );
                      }}
                    </For>
                  </div>

                  <Show when={sortBy() !== "Random"}>
                    <div class="popover-divider" />
                    <div class="toolbar-popover-group">
                      <div class="toolbar-popover-label">Order</div>
                      <div class="toolbar-order-row">
                        <button
                          type="button"
                          class="toolbar-chip"
                          classList={{ "is-selected": sortOrder() === "Descending" }}
                          onClick={() => {
                            setSortOrder("Descending");
                            setOpenMenu("none");
                          }}
                        >
                          {currentSortMeta().descLabel}
                        </button>
                        <button
                          type="button"
                          class="toolbar-chip"
                          classList={{ "is-selected": sortOrder() === "Ascending" }}
                          onClick={() => {
                            setSortOrder("Ascending");
                            setOpenMenu("none");
                          }}
                        >
                          {currentSortMeta().ascLabel}
                        </button>
                      </div>
                    </div>
                  </Show>
                </div>
              </Show>
            </div>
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
                  : props.favoritesOnly && activeFilterCount() === 0
                    ? "No favorites yet"
                    : "No matching items"}
              </h2>
              <p class="empty-copy">
                {searchTerm()
                  ? `No items matched “${searchTerm()}” in ${props.title}.`
                  : props.favoritesOnly && activeFilterCount() === 0
                    ? "Mark movies, shows or collections as favorites to see them here."
                    : "Try clearing your active filter, IMDB rating threshold, or genre selection."}
              </p>
              <Show when={Boolean(searchTerm()) || activeFilterCount() > 0}>
                <button
                  type="button"
                  class="btn"
                  onClick={() => {
                    handleClearSearch();
                    resetFilters();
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
