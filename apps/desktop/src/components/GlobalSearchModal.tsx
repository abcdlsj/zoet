import type { PluginSearchItem } from "@zoet/plugin-sdk";
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { formatRelativeTime, formatTimecode } from "../lib/format";
import { currentLocale, t } from "../lib/i18n";
import type { PluginDescriptor, RecentMediaItem } from "../lib/types";
import type { ThumbnailEntry } from "./BrowseView";
import { CloseIcon, PlayIcon, SearchIcon, StarIcon } from "./Icons";

interface GlobalSearchModalProps {
  os: string;
  recentItems: RecentMediaItem[];
  thumbnails: Record<string, ThumbnailEntry>;
  enabledPlugins: PluginDescriptor[];
  searchPlugin: (pluginId: string, query: string, limit?: number) => Promise<PluginSearchItem[]>;
  onOpenRecent: (item: RecentMediaItem) => void;
  onOpenPluginItem: (pluginId: string, item: PluginSearchItem) => void;
  onOpenCommandPalette: () => void;
  onClose: () => void;
}

type SearchEntry =
  | {
      key: string;
      section: string;
      kind: "local";
      title: string;
      subtitle?: string;
      rating?: string;
      artworkUrl?: string;
      aspect: "landscape";
      metaRight?: string;
      recent: RecentMediaItem;
    }
  | {
      key: string;
      section: string;
      kind: "plugin";
      pluginId: string;
      title: string;
      subtitle?: string;
      rating?: string;
      artworkUrl?: string;
      aspect: "landscape" | "poster" | "square";
      metaRight?: string;
      item: PluginSearchItem;
    };

export function GlobalSearchModal(props: GlobalSearchModalProps) {
  const [query, setQuery] = createSignal("");
  const [selectedIdx, setSelectedIdx] = createSignal(0);
  const [pluginResults, setPluginResults] = createSignal<Record<string, PluginSearchItem[]>>({});
  const [searchingPlugins, setSearchingPlugins] = createSignal<string[]>([]);

  let inputEl: HTMLInputElement | undefined;
  let listEl: HTMLDivElement | undefined;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let searchSeq = 0;

  const modKey = () => (props.os === "macos" ? "⌘" : "Ctrl+");

  onMount(() => {
    requestAnimationFrame(() => inputEl?.focus());
  });

  onCleanup(() => {
    if (debounceTimer) clearTimeout(debounceTimer);
  });

  createEffect(() => {
    const trimmed = query().trim();
    const plugins = props.enabledPlugins;
    if (debounceTimer) clearTimeout(debounceTimer);

    if (!trimmed) {
      searchSeq++;
      setPluginResults({});
      setSearchingPlugins([]);
      return;
    }

    if (plugins.length === 0) {
      setPluginResults({});
      setSearchingPlugins([]);
      return;
    }

    const seq = ++searchSeq;
    setSearchingPlugins(plugins.map((p) => p.name));

    debounceTimer = setTimeout(() => {
      void Promise.all(
        plugins.map(async (plugin) => {
          try {
            const items = await props.searchPlugin(plugin.id, trimmed, 12);
            if (seq !== searchSeq) return;
            setPluginResults((prev) => ({ ...prev, [plugin.id]: items }));
          } catch {
            if (seq !== searchSeq) return;
            setPluginResults((prev) => ({ ...prev, [plugin.id]: [] }));
          } finally {
            if (seq === searchSeq) {
              setSearchingPlugins((prev) => prev.filter((name) => name !== plugin.name));
            }
          }
        }),
      );
    }, 180);
  });

  function formatLocalEntry(item: RecentMediaItem, section: string): SearchEntry {
    const thumb = props.thumbnails[item.path];
    const timeDetail =
      item.duration > 0
        ? `${formatTimecode(item.lastPosition)} / ${formatTimecode(item.duration)}`
        : t("browse.localFile");
    const recency = formatRelativeTime(item.updatedAt, Date.now(), currentLocale());
    return {
      key: `local:${item.path}`,
      section,
      kind: "local",
      title: item.title,
      subtitle: recency ? `${timeDetail} · ${recency}` : timeDetail,
      artworkUrl: thumb?.status === "ready" ? thumb.url : undefined,
      aspect: "landscape",
      metaRight: t("browse.localSource"),
      recent: item,
    };
  }

  const entries = createMemo<SearchEntry[]>(() => {
    const trimmed = query().trim().toLowerCase();
    const list: SearchEntry[] = [];

    if (!trimmed) {
      const recent = props.recentItems.slice(0, 6);
      for (const item of recent) {
        list.push(formatLocalEntry(item, t("search.recentSection")));
      }
      return list;
    }

    const localMatches = props.recentItems
      .filter(
        (item) =>
          item.title.toLowerCase().includes(trimmed) || item.path.toLowerCase().includes(trimmed),
      )
      .slice(0, 6);

    for (const item of localMatches) {
      list.push(formatLocalEntry(item, t("search.localSection")));
    }

    const byPlugin = pluginResults();
    for (const plugin of props.enabledPlugins) {
      const items = byPlugin[plugin.id] ?? [];
      for (const item of items) {
        const subParts: string[] = [];
        if (item.subtitle) subParts.push(item.subtitle);
        else if (item.year) subParts.push(item.year);
        list.push({
          key: `plugin:${plugin.id}:${item.id}`,
          section: plugin.name,
          kind: "plugin",
          pluginId: plugin.id,
          title: item.title,
          subtitle: subParts.join(" · ") || undefined,
          rating: item.rating || undefined,
          artworkUrl: item.artworkUrl,
          aspect: item.aspect ?? "poster",
          metaRight: item.mediaType || plugin.name,
          item,
        });
      }
    }

    return list;
  });

  const scopeLabel = createMemo(() => {
    const names = [t("browse.localSource"), ...props.enabledPlugins.map((p) => p.name)];
    return t("search.sourcesReady", { sources: names.join(" · ") });
  });

  createEffect(() => {
    const len = entries().length;
    setSelectedIdx((idx) => (len === 0 ? 0 : Math.min(idx, len - 1)));
  });

  createEffect(() => {
    void query();
    setSelectedIdx(0);
  });

  createEffect(() => {
    const idx = selectedIdx();
    if (!listEl) return;
    const active = listEl.querySelector<HTMLElement>(`[data-search-index="${idx}"]`);
    active?.scrollIntoView({ block: "nearest" });
  });

  function activateEntry(entry: SearchEntry | undefined) {
    if (!entry) return;
    props.onClose();
    if (entry.kind === "local") {
      props.onOpenRecent(entry.recent);
    } else {
      props.onOpenPluginItem(entry.pluginId, entry.item);
    }
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      props.onClose();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      e.stopPropagation();
      props.onClose();
      props.onOpenCommandPalette();
      return;
    }
    const list = entries();
    if (e.key === "ArrowDown" || (e.ctrlKey && e.key.toLowerCase() === "n")) {
      e.preventDefault();
      e.stopPropagation();
      if (list.length > 0) setSelectedIdx((i) => (i + 1) % list.length);
      return;
    }
    if (e.key === "ArrowUp" || (e.ctrlKey && e.key.toLowerCase() === "p")) {
      e.preventDefault();
      e.stopPropagation();
      if (list.length > 0) setSelectedIdx((i) => (i - 1 + list.length) % list.length);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      activateEntry(list[selectedIdx()]);
    }
  }

  const isSearching = () => searchingPlugins().length > 0;

  return (
    <div
      class="command-palette-backdrop global-search-backdrop"
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) {
          props.onClose();
        }
      }}
      onDblClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        class="command-palette global-search-modal is-browse-surface glass-surface"
        role="dialog"
        aria-modal="true"
        aria-label={t("search.title")}
        onKeyDown={handleKeyDown}
      >
        <div class="command-palette-input-row">
          <SearchIcon size={15} class="command-palette-search-icon" />
          <input
            ref={inputEl}
            type="text"
            class="command-palette-input"
            value={query()}
            placeholder={t("search.placeholder")}
            aria-label={t("search.title")}
            spellcheck={false}
            autocomplete="off"
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
          <Show when={query().length > 0}>
            <button
              type="button"
              class="command-palette-clear"
              title={t("search.clear")}
              aria-label={t("search.clear")}
              onClick={() => {
                setQuery("");
                inputEl?.focus();
              }}
            >
              <CloseIcon size={12} />
            </button>
          </Show>
          <kbd class="command-palette-esc">Esc</kbd>
        </div>

        <div class="global-search-scope-bar">
          <span class="global-search-scope-text">{scopeLabel()}</span>
          <Show when={isSearching()}>
            <span class="global-search-loading">
              {t("search.searching", { sources: searchingPlugins().join(", ") })}
            </span>
          </Show>
        </div>

        <div ref={listEl} class="command-palette-list global-search-list" role="listbox">
          <Show
            when={entries().length > 0}
            fallback={
              <div class="command-palette-empty">
                {query().trim()
                  ? isSearching()
                    ? t("search.searching", { sources: searchingPlugins().join(", ") })
                    : t("search.empty", { query: query().trim() })
                  : t("search.idleHint")}
              </div>
            }
          >
            <For each={entries()}>
              {(entry, idx) => {
                const showSection = () => {
                  const i = idx();
                  return i === 0 || entries()[i - 1]?.section !== entry.section;
                };
                return (
                  <>
                    <Show when={showSection()}>
                      <div class="command-palette-section">{entry.section}</div>
                    </Show>
                    <button
                      type="button"
                      role="option"
                      data-search-index={idx()}
                      aria-selected={selectedIdx() === idx()}
                      class="global-search-item"
                      classList={{ "is-selected": selectedIdx() === idx() }}
                      onMouseEnter={() => setSelectedIdx(idx())}
                      onClick={() => activateEntry(entry)}
                    >
                      <span
                        class="global-search-thumb"
                        classList={{
                          "is-poster": entry.aspect === "poster",
                          "is-landscape": entry.aspect === "landscape",
                        }}
                      >
                        <Show
                          when={entry.artworkUrl}
                          fallback={
                            <span class="global-search-thumb-fallback" aria-hidden="true">
                              <PlayIcon size={13} />
                            </span>
                          }
                        >
                          {(src) => (
                            <img src={src()} alt="" loading="lazy" decoding="async" />
                          )}
                        </Show>
                      </span>
                      <span class="global-search-copy">
                        <span class="global-search-title">{entry.title}</span>
                        <Show when={entry.subtitle || (entry.kind === "plugin" && entry.rating)}>
                          <span class="global-search-sub">
                            <Show when={entry.subtitle}>{(sub) => <span>{sub()}</span>}</Show>
                            <Show when={entry.subtitle && entry.kind === "plugin" && entry.rating}>
                              <span> · </span>
                            </Show>
                            <Show when={entry.kind === "plugin" && entry.rating}>
                              <span class="global-search-rating">
                                <StarIcon size={11} />
                                <span>{entry.kind === "plugin" ? entry.rating : ""}</span>
                              </span>
                            </Show>
                          </span>
                        </Show>
                      </span>
                      <Show when={entry.metaRight}>
                        {(meta) => <span class="global-search-meta">{meta()}</span>}
                      </Show>
                    </button>
                  </>
                );
              }}
            </For>
          </Show>
        </div>

        <div class="command-palette-footer global-search-footer">
          <div class="global-search-footer-hints">
            <span>{t("search.navHint")}</span>
            <span>{t("search.openHint")}</span>
            <span>{t("search.closeHint")}</span>
          </div>
          <button
            type="button"
            class="global-search-cmd-link"
            onClick={() => {
              props.onClose();
              props.onOpenCommandPalette();
            }}
          >
            {t("search.commandsHint", { mod: modKey() })}
          </button>
        </div>
      </div>
    </div>
  );
}
