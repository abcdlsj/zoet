import { createMemo, For, Show } from "solid-js";
import {
  ArrowUpIcon,
  ChevronRightIcon,
  CloseIcon,
  EditIcon,
  FilmIcon,
  FolderIcon,
  PlayIcon,
  RefreshIcon,
  SearchIcon,
  SubtitlesIcon,
} from "../components/Icons.tsx";
import {
  formatDateShort,
  formatFileSize,
  formatRemaining,
  formatTimecode,
  stripVideoExtension,
} from "../lib/format.ts";
import type { Locale, Messages } from "../lib/i18n.ts";
import { matchExternalSubtitles } from "../lib/subtitles.ts";
import { getBaseName, getBreadcrumbs, getParentPath, normalizeDavPath } from "../lib/url.ts";
import { sortWebDavEntries } from "../lib/webdavXml.ts";
import type {
  SortMode,
  WatchProgressRecord,
  WebDavEntry,
  WebDavServerProfile,
} from "../types.ts";

interface BrowserViewProps {
  server: WebDavServerProfile;
  currentPath: string;
  entries: WebDavEntry[];
  loading: boolean;
  error: string;
  searchQuery: string;
  sortMode: SortMode;
  continueWatching: WatchProgressRecord[];
  progressByPath: Record<string, WatchProgressRecord>;
  locale: Locale;
  messages: Messages;
  compact?: boolean;
  searchInputRef?: (el: HTMLInputElement) => void;
  onNavigate: (path: string) => void;
  onRefresh: () => void;
  onSearchChange: (value: string) => void;
  onSortChange: (mode: SortMode) => void;
  onPlayVideo: (video: WebDavEntry) => void;
  onResumeRecord: (record: WatchProgressRecord) => void;
  onDismissContinueWatching: (key: string) => void;
  onEditServer: () => void;
}

export function BrowserView(props: BrowserViewProps) {
  const isAtRoot = createMemo(
    () => normalizeDavPath(props.currentPath) === normalizeDavPath(props.server.rootPath),
  );

  const parentPath = createMemo(() => getParentPath(props.currentPath, props.server.rootPath));

  const breadcrumbs = createMemo(() =>
    getBreadcrumbs(props.currentPath, props.server.rootPath, props.messages.rootFolder),
  );

  // Folders and playable videos only; subtitles are attached directly to matching videos.
  const browsableEntries = createMemo(() => {
    const query = props.searchQuery.trim().toLowerCase();
    const filtered = props.entries.filter((entry) => {
      if (entry.kind !== "dir" && entry.kind !== "video") return false;
      if (!query) return true;
      return entry.name.toLowerCase().includes(query);
    });
    return sortWebDavEntries(filtered, props.sortMode);
  });

  const folderCount = createMemo(
    () => browsableEntries().filter((e) => e.isDir).length,
  );
  const videoCount = createMemo(
    () => browsableEntries().filter((e) => e.kind === "video").length,
  );

  const subtitleCountByPath = createMemo(() => {
    const map: Record<string, { count: number; tooltip: string }> = {};
    const all = props.entries;
    for (const entry of all) {
      if (entry.kind !== "video") continue;
      const subs = matchExternalSubtitles(entry, all);
      if (subs.length > 0) {
        map[entry.path] = {
          count: subs.length,
          tooltip: `${props.messages.subBadgeTitle(subs.length)}: ${subs.map((s) => s.title).join(", ")}`,
        };
      }
    }
    return map;
  });

  const showContinueWatching = createMemo(
    () =>
      isAtRoot() &&
      props.searchQuery.trim() === "" &&
      props.continueWatching.length > 0,
  );

  return (
    <div class="browser-stage">
      <Show when={showContinueWatching()}>
        <section class="continue-section" aria-label={props.messages.continueWatching}>
          <div class="section-header">
            <h2 class="section-title">{props.messages.continueWatching}</h2>
          </div>
          <div class="continue-track">
            <For each={props.continueWatching.slice(0, 12)}>
              {(item) => {
                const ratio = () =>
                  item.durationSeconds > 0
                    ? Math.min(1, Math.max(0.02, item.positionSeconds / item.durationSeconds))
                    : 0;
                const folderName = () => getBaseName(item.dirPath) || props.messages.rootFolder;
                const timeHint = () =>
                  item.durationSeconds > 0
                    ? formatRemaining(item.durationSeconds, item.positionSeconds, props.locale)
                    : formatTimecode(item.positionSeconds);
                return (
                  <div
                    class="continue-card"
                    role="button"
                    tabIndex={0}
                    onClick={() => props.onResumeRecord(item)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        props.onResumeRecord(item);
                      }
                    }}
                  >
                    <div class="continue-card-top">
                      <span class="continue-play-badge" aria-hidden="true">
                        <PlayIcon size={12} />
                      </span>
                      <span class="continue-ext">{item.ext.toUpperCase() || "VIDEO"}</span>
                      <button
                        type="button"
                        class="continue-dismiss"
                        title={props.messages.removeFromContinueWatching}
                        aria-label={props.messages.removeFromContinueWatching}
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onDismissContinueWatching(item.key);
                        }}
                      >
                        <CloseIcon size={12} />
                      </button>
                    </div>
                    <div class="continue-title" title={item.name}>
                      {stripVideoExtension(item.name)}
                    </div>
                    <div class="continue-meta">
                      <span class="continue-folder">{folderName()}</span>
                      <span class="continue-time tabular-nums">{timeHint()}</span>
                    </div>
                    <div class="progress-rail">
                      <div
                        class="progress-fill"
                        style={{ width: `${Math.round(ratio() * 100)}%` }}
                      />
                    </div>
                  </div>
                );
              }}
            </For>
          </div>
        </section>
      </Show>

      <div class="browser-toolbar">
        <Show when={!props.compact || breadcrumbs().length > 2}>
          <div class="breadcrumb-row">
            <Show when={!props.compact && parentPath() !== null}>
              <button
                type="button"
                class="icon-btn"
                title={props.messages.upOneLevel}
                aria-label={props.messages.upOneLevel}
                onClick={() => {
                  const parent = parentPath();
                  if (parent !== null) props.onNavigate(parent);
                }}
              >
                <ArrowUpIcon size={15} />
              </button>
            </Show>

            <nav class="breadcrumbs" aria-label="Breadcrumb">
              <For each={breadcrumbs()}>
                {(crumb, idx) => {
                  const isLast = () => idx() === breadcrumbs().length - 1;
                  return (
                    <>
                      <Show when={idx() > 0}>
                        <ChevronRightIcon size={13} class="crumb-sep" />
                      </Show>
                      <button
                        type="button"
                        class="crumb-btn"
                        classList={{ "is-current": isLast() }}
                        aria-current={isLast() ? "page" : undefined}
                        onClick={() => {
                          if (!isLast()) props.onNavigate(crumb.path);
                        }}
                      >
                        {crumb.label}
                      </button>
                    </>
                  );
                }}
              </For>
            </nav>
          </div>
        </Show>

        <div class="toolbar-controls">
          <div class="search-field">
            <SearchIcon size={14} class="search-icon" />
            <input
              ref={(el) => props.searchInputRef?.(el)}
              type="search"
              inputmode="search"
              enterkeyhint="search"
              autocomplete="off"
              autocapitalize="off"
              spellcheck={false}
              class="search-input"
              placeholder={props.messages.searchPlaceholder}
              value={props.searchQuery}
              onInput={(e) => props.onSearchChange(e.currentTarget.value)}
            />
            <Show when={props.searchQuery}>
              <button
                type="button"
                class="search-clear"
                aria-label={props.messages.clearSearch}
                onClick={() => props.onSearchChange("")}
              >
                <CloseIcon size={12} />
              </button>
            </Show>
          </div>

          <Show when={props.compact}>
            <div class="sort-pills" role="group" aria-label="Sort">
              <button
                type="button"
                class="sort-pill"
                classList={{ "is-selected": props.sortMode === "name" }}
                onClick={() => props.onSortChange("name")}
              >
                {props.messages.sortName}
              </button>
              <button
                type="button"
                class="sort-pill"
                classList={{ "is-selected": props.sortMode === "modified" }}
                onClick={() => props.onSortChange("modified")}
              >
                {props.messages.sortModified}
              </button>
              <button
                type="button"
                class="sort-pill"
                classList={{ "is-selected": props.sortMode === "size" }}
                onClick={() => props.onSortChange("size")}
              >
                {props.messages.sortSize}
              </button>
            </div>
          </Show>

          <Show when={!props.compact}>
            <button
              type="button"
              class="icon-btn"
              classList={{ "is-spinning": props.loading }}
              title={props.messages.refresh}
              aria-label={props.messages.refresh}
              onClick={props.onRefresh}
            >
              <RefreshIcon size={15} />
            </button>
          </Show>
        </div>
      </div>

      <Show when={props.error}>
        <div class="inline-error-bar" role="alert">
          <div class="inline-error-copy">
            <strong>{props.messages.loadFailedTitle}</strong>
            <span>{props.error}</span>
          </div>
          <div class="inline-error-actions">
            <button type="button" class="btn btn-sm" onClick={props.onEditServer}>
              <EditIcon size={13} />
              <span>{props.messages.editServer}</span>
            </button>
            <button type="button" class="btn btn-sm btn-primary" onClick={props.onRefresh}>
              <RefreshIcon size={13} />
              <span>{props.messages.retry}</span>
            </button>
          </div>
        </div>
      </Show>

      <Show
        when={!props.loading || props.entries.length > 0}
        fallback={
          <div class="skeleton-list">
            <For each={[1, 2, 3, 4, 5, 6]}>
              {() => <div class="skeleton-row-item" />}
            </For>
          </div>
        }
      >
        <Show
          when={browsableEntries().length > 0}
          fallback={
            <Show when={!props.error}>
              <div class="empty-state">
                <h2 class="empty-title">
                  {props.searchQuery.trim()
                    ? props.messages.noSearchMatchTitle
                    : props.messages.emptyFolderTitle}
                </h2>
                <p class="empty-copy">
                  {props.searchQuery.trim()
                    ? props.messages.noSearchMatchCopy
                    : props.messages.emptyFolderCopy}
                </p>
                <Show
                  when={props.searchQuery.trim()}
                  fallback={
                    <button type="button" class="btn" onClick={props.onRefresh}>
                      <RefreshIcon size={14} />
                      <span>{props.messages.refresh}</span>
                    </button>
                  }
                >
                  <button
                    type="button"
                    class="btn"
                    onClick={() => props.onSearchChange("")}
                  >
                    {props.messages.clearSearch}
                  </button>
                </Show>
              </div>
            </Show>
          }
        >
          <div class="list-summary tabular-nums">
            <Show when={folderCount() > 0}>
              <span>{props.messages.foldersCount(folderCount())}</span>
            </Show>
            <Show when={folderCount() > 0 && videoCount() > 0}>
              <span class="summary-dot">·</span>
            </Show>
            <Show when={videoCount() > 0}>
              <span>{props.messages.videosCount(videoCount())}</span>
            </Show>
          </div>

          <div class="entry-list" role="list">
            <Show when={!props.compact}>
              <div class="entry-list-header" role="row">
                <span class="entry-col-icon-spacer" aria-hidden="true" />
                <button
                  type="button"
                  class="entry-col-header is-left"
                  classList={{ "is-active": props.sortMode === "name" }}
                  onClick={() => props.onSortChange("name")}
                >
                  {props.messages.sortName}
                </button>
                <span class="entry-col-header is-left" aria-hidden="true" />
                <button
                  type="button"
                  class="entry-col-header is-right"
                  classList={{ "is-active": props.sortMode === "size" }}
                  onClick={() => props.onSortChange("size")}
                >
                  {props.messages.sortSize}
                </button>
                <button
                  type="button"
                  class="entry-col-header is-right"
                  classList={{ "is-active": props.sortMode === "modified" }}
                  onClick={() => props.onSortChange("modified")}
                >
                  {props.messages.sortModified}
                </button>
                <span class="entry-col-chevron-spacer" aria-hidden="true" />
              </div>
            </Show>
            <For each={browsableEntries()}>
              {(entry) => {
                const subInfo = () => subtitleCountByPath()[entry.path];
                const prog = () => props.progressByPath[entry.path];
                const progressRatio = () => {
                  const p = prog();
                  if (!p || p.completed || p.durationSeconds <= 0 || p.positionSeconds <= 0) {
                    return 0;
                  }
                  return Math.min(1, Math.max(0.02, p.positionSeconds / p.durationSeconds));
                };

                return (
                  <button
                    type="button"
                    role="listitem"
                    class="entry-row"
                    classList={{ "is-dir": entry.isDir, "is-video": !entry.isDir }}
                    onClick={() => {
                      if (entry.isDir) {
                        props.onNavigate(entry.path);
                      } else {
                        props.onPlayVideo(entry);
                      }
                    }}
                  >
                    <span class="entry-icon" classList={{ "is-dir": entry.isDir }}>
                      <Show when={entry.isDir} fallback={<FilmIcon size={17} />}>
                        <FolderIcon size={17} />
                      </Show>
                    </span>

                    <div class="entry-main">
                      <div class="entry-title-row">
                        <span class="entry-name">
                          {entry.isDir ? entry.name : stripVideoExtension(entry.name)}
                        </span>
                      </div>

                      <Show when={progressRatio() > 0}>
                        <div class="entry-progress-line">
                          <div class="progress-rail progress-rail-inline">
                            <div
                              class="progress-fill"
                              style={{ width: `${Math.round(progressRatio() * 100)}%` }}
                            />
                          </div>
                          <span class="entry-progress-text tabular-nums">
                            {formatTimecode(prog()!.positionSeconds)}
                          </span>
                        </div>
                      </Show>
                    </div>

                    <div class="entry-badges">
                      <Show when={!entry.isDir && entry.ext}>
                        <span class="entry-badge">{entry.ext.toUpperCase()}</span>
                      </Show>
                      <Show when={subInfo()}>
                        {(info) => (
                          <span class="entry-badge entry-badge-sub" title={info().tooltip}>
                            <SubtitlesIcon size={11} />
                            <span>SUB</span>
                          </span>
                        )}
                      </Show>
                      <Show when={prog()?.completed}>
                        <span class="entry-badge entry-badge-watched">
                          {props.messages.watched}
                        </span>
                      </Show>
                    </div>

                    <span class="entry-size tabular-nums">
                      {!entry.isDir && entry.sizeBytes > 0 ? formatFileSize(entry.sizeBytes) : "—"}
                    </span>

                    <span class="entry-date tabular-nums">
                      {entry.modifiedAt > 0 ? formatDateShort(entry.modifiedAt, props.locale) : ""}
                    </span>

                    <span class="entry-chevron-slot" aria-hidden="true">
                      <Show when={entry.isDir}>
                        <ChevronRightIcon size={15} class="entry-chevron" />
                      </Show>
                    </span>
                  </button>
                );
              }}
            </For>
          </div>
        </Show>
      </Show>
    </div>
  );
}
