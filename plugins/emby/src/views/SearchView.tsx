import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import type { EmbyApiClient } from "../api/client.ts";
import type { MediaItem } from "../api/types.ts";
import type { ProxiedImageCache } from "../lib/imageLoader.ts";
import { MediaCard } from "../components/MediaCard.tsx";

type SearchTypeFilter = "all" | "Movie" | "Series" | "Episode" | "BoxSet";

const SEARCH_TABS: Array<{ value: SearchTypeFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "Movie", label: "Movies" },
  { value: "Series", label: "TV Shows" },
  { value: "Episode", label: "Episodes" },
  { value: "BoxSet", label: "Collections" },
];

interface SearchViewProps {
  api: EmbyApiClient;
  query: string;
  onOpenItem: (item: MediaItem) => void;
  onQuickPlay: (item: MediaItem) => void;
  onUnauthorized: () => void;
  proxyCache?: ProxiedImageCache | null;
  proxyHeaders?: Record<string, string>;
  useProxy?: boolean;
}

export function SearchView(props: SearchViewProps) {
  const [typeFilter, setTypeFilter] = createSignal<SearchTypeFilter>("all");
  const [results, setResults] = createSignal<MediaItem[]>([]);
  const [totalCount, setTotalCount] = createSignal(0);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal("");

  let seq = 0;

  createEffect(() => {
    const q = props.query.trim();
    const filter = typeFilter();

    if (!q) {
      setResults([]);
      setTotalCount(0);
      setLoading(false);
      setError("");
      return;
    }

    const curSeq = ++seq;
    setLoading(true);
    setError("");

    const timer = setTimeout(() => {
      void props.api
        .search({
          term: q,
          includeItemTypes:
            filter === "all" ? ["Movie", "Series", "Episode", "BoxSet"] : [filter],
          limit: 60,
        })
        .then((res) => {
          if (curSeq !== seq) return;
          setResults(res.items);
          setTotalCount(res.totalCount);
        })
        .catch((err) => {
          if (curSeq !== seq) return;
          if (err && typeof err === "object" && "status" in err && (err as { status: number }).status === 401) {
            props.onUnauthorized();
            return;
          }
          setError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (curSeq === seq) setLoading(false);
        });
    }, 180);

    return () => clearTimeout(timer);
  });

  const posterResults = createMemo(() => results().filter((item) => item.type !== "Episode"));
  const episodeResults = createMemo(() => results().filter((item) => item.type === "Episode"));

  return (
    <div class="view-stage search-stage">
      <div class="library-header">
        <div class="library-title-group">
          <h1 class="page-title">
            {props.query.trim() ? `Results for “${props.query.trim()}”` : "Search"}
          </h1>
          <Show when={!loading() && props.query.trim()}>
            <span class="count-pill tabular-nums">{totalCount()}</span>
          </Show>
        </div>

        <div class="segmented" role="tablist" aria-label="Filter search results">
          <For each={SEARCH_TABS}>
            {(tab) => (
              <button
                type="button"
                role="tab"
                aria-selected={typeFilter() === tab.value}
                class="segmented-item"
                classList={{ "is-active": typeFilter() === tab.value }}
                onClick={() => setTypeFilter(tab.value)}
              >
                {tab.label}
              </button>
            )}
          </For>
        </div>
      </div>

      <Show when={error()}>
        <div class="inline-error-bar">
          <span>{error()}</span>
        </div>
      </Show>

      <Show
        when={!loading()}
        fallback={
          <div class="poster-grid">
            <For each={[1, 2, 3, 4, 5, 6]}>{() => <div class="skeleton-card-poster" />}</For>
          </div>
        }
      >
        <Show
          when={results().length > 0}
          fallback={
            <div class="empty-state">
              <h2 class="empty-title">
                {props.query.trim() ? "No results found" : "Search across your libraries"}
              </h2>
              <p class="empty-copy">
                {props.query.trim()
                  ? "Try a different keyword or switch the media type filter."
                  : "Find movies, TV shows, episodes, and collections."}
              </p>
            </div>
          }
        >
          <Show when={posterResults().length > 0}>
            <div class="search-section">
              <Show when={episodeResults().length > 0}>
                <h2 class="section-title">Titles &amp; Collections</h2>
              </Show>
              <div class="poster-grid">
                <For each={posterResults()}>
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
            </div>
          </Show>

          <Show when={episodeResults().length > 0}>
            <div class="search-section">
              <Show when={posterResults().length > 0}>
                <h2 class="section-title">Episodes</h2>
              </Show>
              <div class="landscape-grid">
                <For each={episodeResults()}>
                  {(item) => (
                    <MediaCard
                      item={item}
                      variant="landscape"
                      onOpen={props.onOpenItem}
                      onQuickPlay={props.onQuickPlay}
                      proxyCache={props.proxyCache}
                      proxyHeaders={props.proxyHeaders}
                      useProxy={props.useProxy}
                    />
                  )}
                </For>
              </div>
            </div>
          </Show>
        </Show>
      </Show>
    </div>
  );
}
