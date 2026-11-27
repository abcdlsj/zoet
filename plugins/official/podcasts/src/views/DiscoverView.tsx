import { createEffect, createSignal, For, onMount, Show } from "solid-js";
import type { PodcastFeedClient } from "../api/feedClient.ts";
import { Artwork } from "../components/Artwork.tsx";
import { CheckIcon, PlusIcon, RssIcon, SearchIcon } from "../components/Icons.tsx";
import type { ItunesSearchResult } from "../types.ts";

const QUICK_TOPICS = ["Technology", "Design", "Science", "History", "News", "Comedy"];

interface DiscoverViewProps {
  client: PodcastFeedClient;
  subscribedUrls: Set<string>;
  onSubscribeUrl: (feedUrl: string) => Promise<void>;
  onOpenShow: (feedUrl: string) => void;
}

export function DiscoverView(props: DiscoverViewProps) {
  const [rssUrl, setRssUrl] = createSignal("");
  const [rssBusy, setRssBusy] = createSignal(false);
  const [rssError, setRssError] = createSignal("");

  const [query, setQuery] = createSignal("");
  const [results, setResults] = createSignal<ItunesSearchResult[]>([]);
  const [searching, setSearching] = createSignal(false);
  const [searchError, setSearchError] = createSignal("");
  const [busyFeeds, setBusyFeeds] = createSignal<Set<string>>(new Set());
  const [feedErrors, setFeedErrors] = createSignal<Record<string, string>>({});

  let searchSeq = 0;
  let searchInputEl: HTMLInputElement | undefined;

  // Discover is a search-first screen: put the caret in the search box on entry.
  onMount(() => searchInputEl?.focus({ preventScroll: true }));

  createEffect(() => {
    const q = query().trim();
    if (!q) {
      setResults([]);
      setSearching(false);
      setSearchError("");
      return;
    }

    const seq = ++searchSeq;
    setSearching(true);
    setSearchError("");

    const timer = setTimeout(() => {
      void props.client
        .searchItunes(q, 24)
        .then((items) => {
          if (seq !== searchSeq) return;
          setResults(items);
        })
        .catch((err) => {
          if (seq !== searchSeq) return;
          setSearchError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (seq === searchSeq) setSearching(false);
        });
    }, 240);

    return () => clearTimeout(timer);
  });

  const handleSubscribeRss = async (e: SubmitEvent) => {
    e.preventDefault();
    const url = rssUrl().trim();
    if (!url) return;
    setRssBusy(true);
    setRssError("");
    try {
      await props.onSubscribeUrl(url);
      setRssUrl("");
    } catch (err) {
      setRssError(err instanceof Error ? err.message : String(err));
    } finally {
      setRssBusy(false);
    }
  };

  const setFeedError = (feedUrl: string, message: string) => {
    setFeedErrors((prev) => {
      const next = { ...prev };
      if (message) next[feedUrl] = message;
      else delete next[feedUrl];
      return next;
    });
  };

  const handleSubscribeResult = async (item: ItunesSearchResult) => {
    setBusyFeeds((prev) => new Set([...prev, item.feedUrl]));
    setFeedError(item.feedUrl, "");
    try {
      await props.onSubscribeUrl(item.feedUrl);
    } catch (err) {
      setFeedError(item.feedUrl, err instanceof Error ? err.message : String(err));
    } finally {
      setBusyFeeds((prev) => {
        const next = new Set(prev);
        next.delete(item.feedUrl);
        return next;
      });
    }
  };

  return (
    <div class="pod-stage">
      {/* Subscribe by RSS / Atom URL */}
      <section class="discover-card">
        <div class="discover-card-head">
          <RssIcon size={16} />
          <h2 class="section-title">Subscribe by RSS or Atom URL</h2>
        </div>
        <form class="rss-form" onSubmit={(e) => void handleSubscribeRss(e)}>
          <input
            type="url"
            class="text-input"
            placeholder="https://example.com/podcast/feed.xml"
            aria-label="Podcast RSS or Atom feed URL"
            value={rssUrl()}
            onInput={(e) => setRssUrl(e.currentTarget.value)}
            required
          />
          <button
            type="submit"
            class="btn btn-primary"
            disabled={rssBusy()}
            aria-busy={rssBusy()}
          >
            <Show when={rssBusy()} fallback={<PlusIcon size={14} />}>
              <span class="btn-spinner" aria-hidden="true" />
            </Show>
            <span>{rssBusy() ? "Subscribing…" : "Subscribe"}</span>
          </button>
        </form>
        <Show when={rssError()}>
          <div class="form-error">{rssError()}</div>
        </Show>
      </section>

      {/* Search iTunes Directory */}
      <section class="pod-section">
        <div class="section-header">
          <h2 class="section-title">Search Podcasts</h2>
          <span class="section-meta">Powered by iTunes Directory</span>
        </div>

        <div class="discover-search-row">
          <div class="search-field discover-search-field">
            <SearchIcon size={15} class="search-field-icon" />
            <input
              ref={searchInputEl}
              type="text"
              class="search-input"
              placeholder="Search shows, hosts, or topics…"
              aria-label="Search podcasts"
              value={query()}
              onInput={(e) => setQuery(e.currentTarget.value)}
            />
          </div>
          <div class="topic-pills">
            <For each={QUICK_TOPICS}>
              {(topic) => (
                <button
                  type="button"
                  class="topic-pill"
                  classList={{ "is-active": query().toLowerCase() === topic.toLowerCase() }}
                  onClick={() => setQuery(topic)}
                >
                  {topic}
                </button>
              )}
            </For>
          </div>
        </div>

        <Show when={searchError()}>
          <div class="inline-error-bar">
            <span>{searchError()}</span>
          </div>
        </Show>

        <Show
          when={!searching()}
          fallback={
            <div class="discover-grid">
              <For each={[1, 2, 3, 4, 5, 6]}>{() => <div class="skeleton-result" />}</For>
            </div>
          }
        >
          <Show
            when={results().length > 0}
            fallback={
              <Show when={query().trim()}>
                <div class="queue-empty-hint">
                  No podcasts found for “{query().trim()}”. Try another search or paste an RSS URL
                  above.
                </div>
              </Show>
            }
          >
            <div class="discover-grid">
              <For each={results()}>
                {(item) => {
                  const isSub = () => props.subscribedUrls.has(item.feedUrl);
                  const isBusy = () => busyFeeds().has(item.feedUrl);
                  const error = () => feedErrors()[item.feedUrl] ?? "";
                  return (
                    <div
                      class="discover-result-card"
                      classList={{ "is-busy": isBusy(), "has-error": Boolean(error()) }}
                    >
                      <div class="discover-result-art">
                        <Artwork src={item.artworkUrl} alt={item.title} />
                      </div>
                      <div class="discover-result-copy">
                        <div class="discover-result-title">{item.title}</div>
                        <div class="discover-result-author">{item.author || item.genre}</div>
                        <div class="discover-result-meta tabular-nums">
                          <span>{item.genre}</span>
                          <Show when={item.episodeCount > 0}>
                            <span class="meta-dot">·</span>
                            <span>{item.episodeCount} episodes</span>
                          </Show>
                        </div>
                        <Show when={isBusy()}>
                          <div class="discover-result-status" role="status">
                            Downloading feed…
                          </div>
                        </Show>
                        <Show when={!isBusy() && error()}>
                          <div class="discover-result-error" role="alert" title={error()}>
                            {error()}
                          </div>
                        </Show>
                      </div>
                      <Show
                        when={!isSub()}
                        fallback={
                          <button
                            type="button"
                            class="btn btn-sm"
                            onClick={() => props.onOpenShow(item.feedUrl)}
                          >
                            <CheckIcon size={13} />
                            <span>Open</span>
                          </button>
                        }
                      >
                        <button
                          type="button"
                          class="btn btn-primary btn-sm"
                          disabled={isBusy()}
                          aria-busy={isBusy()}
                          onClick={() => void handleSubscribeResult(item)}
                        >
                          <Show when={isBusy()} fallback={<PlusIcon size={13} />}>
                            <span class="btn-spinner" aria-hidden="true" />
                          </Show>
                          <span>{isBusy() ? "Adding…" : error() ? "Retry" : "Subscribe"}</span>
                        </button>
                      </Show>
                    </div>
                  );
                }}
              </For>
            </div>
          </Show>
        </Show>
      </section>
    </div>
  );
}
