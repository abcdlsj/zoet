import type { HubPreviewItem, PluginHubSummary } from "@zoet/plugin-sdk";
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import {
  formatRelativeTime,
  formatRemainingBrief,
  formatTimecode,
  isNearlyFinished,
} from "../lib/format";
import { currentLocale, t } from "../lib/i18n";
import { clampMiniPlayerPosition } from "../lib/miniPlayer";
import { clampMenuPosition } from "../lib/playerContextMenuModel";
import type {
  PlaybackSnapshot,
  PluginDescriptor,
  RecentMediaItem,
  UpdateStatus,
  ViewportRect,
} from "../lib/types";
import {
  CloseIcon,
  ExpandIcon,
  FolderOpenIcon,
  LinkIcon,
  MaximizeIcon,
  MinimizeIcon,
  PauseIcon,
  PlayIcon,
  RestoreIcon,
  SearchIcon,
  ServerIcon,
  SettingsIcon,
  VolumeIcon,
} from "./Icons";
import { PluginsView } from "./PluginsView";
import { UpdatePill } from "./UpdatePill";

/** Zoet's own home view (unified cinema stage: Emby/WebDAV + local files). */
export const HOME_TAB = "local";
/** Zoet-owned Sources / Plugins management area. Any other tab id is an opened plugin. */
export const PLUGINS_TAB = "plugins";

export interface ThumbnailEntry {
  status: "loading" | "ready" | "error";
  url?: string;
}

interface UnifiedContinueEntry {
  key: string;
  kind: "hub" | "local";
  title: string;
  subtitle?: string;
  sourceLabel: string;
  artworkUrl?: string;
  artworkLoading?: boolean;
  progressPct: number;
  badgeText?: string;
  finished?: boolean;
  pluginId?: string;
  hubItem?: HubPreviewItem;
  recentItem?: RecentMediaItem;
}

interface BrowseViewProps {
  os: string;
  maximized: boolean;
  hidden: boolean;
  plugins: PluginDescriptor[];
  hubSummaries: Record<string, PluginHubSummary>;
  activeTab: string; // HOME_TAB, PLUGINS_TAB, or an opened plugin's id
  mountedPluginIds: string[];
  busyPluginId: string | null;
  recentItems: RecentMediaItem[];
  thumbnails: Record<string, ThumbnailEntry>;
  dragOver: boolean;
  miniActive: boolean;
  miniRect: ViewportRect;
  miniTitle: string;
  toastMessage?: string | null;
  snapshot: PlaybackSnapshot;
  updateStatus?: UpdateStatus;
  onActivateUpdate?: () => void;
  onOpenSettings: () => void;
  onOpenCommandPalette: () => void;
  onOpenUrlDialog: () => void;
  onSelectTab: (tabId: string) => void;
  onOpenHubItem: (
    pluginId: string,
    item: HubPreviewItem,
    actionOverride?: "open" | "play",
  ) => void;
  onRegisterPluginIframe: (pluginId: string, iframe: HTMLIFrameElement) => void;
  onTogglePluginEnabled: (pluginId: string, enabled: boolean) => void;
  onClearPluginData: (pluginId: string) => void;
  onOpenDialog: () => void;
  onOpenRecent: (item: RecentMediaItem, fromStart?: boolean) => void;
  onCopyRecentPath: (path: string) => void;
  onRemoveRecent: (path: string) => void;
  onClearRecent: () => void;
  onExpandMini: () => void;
  onToggleMiniPause: () => void;
  onToggleMiniMute: () => void;
  onCloseMini: () => void;
  onDragMiniRect: (rect: ViewportRect | null, commitSnap?: boolean) => void;
  onStartDrag: () => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
}

/**
 * Pure Glass Cinema — Full-bleed monochrome cinema home & unified source stage.
 * - Pure black canvas (#000) with floating liquid-glass top pill navigation.
 * - Promotes the top Emby/WebDAV or local continue-watching item into a full-bleed Hero stage.
 * - Zero card borders on media rails; artwork provides all color.
 * - Keeps visited plugin iframes mounted (hidden via CSS) across Play Mode transitions.
 */
export function BrowseView(props: BrowseViewProps) {
  const [armedClearRecent, setArmedClearRecent] = createSignal(false);
  const [miniDragging, setMiniDragging] = createSignal(false);
  const [recentMenu, setRecentMenu] = createSignal<{
    item: RecentMediaItem;
    x: number;
    y: number;
  } | null>(null);
  let clearRecentTimer: ReturnType<typeof setTimeout> | undefined;
  let endMiniDrag: (() => void) | undefined;
  onCleanup(() => {
    clearTimeout(clearRecentTimer);
    endMiniDrag?.();
  });

  createEffect(() => {
    if (!recentMenu()) return;
    const dismiss = () => setRecentMenu(null);
    const onPointerDown = (e: PointerEvent) => {
      if ((e.target as HTMLElement | null)?.closest(".recent-context-menu")) return;
      dismiss();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismiss();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", dismiss);
    window.addEventListener("resize", dismiss);
    onCleanup(() => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", dismiss);
      window.removeEventListener("resize", dismiss);
    });
  });

  function openRecentContextMenu(e: MouseEvent, item: RecentMediaItem) {
    e.preventDefault();
    e.stopPropagation();
    const pos = clampMenuPosition(
      e.clientX,
      e.clientY,
      206,
      172,
      window.innerWidth,
      window.innerHeight,
    );
    setRecentMenu({ item, x: pos.x, y: pos.y });
  }

  function handleClearAllRecent() {
    clearTimeout(clearRecentTimer);
    if (armedClearRecent()) {
      setArmedClearRecent(false);
      props.onClearRecent();
      return;
    }
    setArmedClearRecent(true);
    clearRecentTimer = setTimeout(() => setArmedClearRecent(false), 3000);
  }

  function handleMiniPointerDown(e: PointerEvent) {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    const origin = { ...props.miniRect };
    let moved = false;
    let latestRect = origin;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) > 4) {
        moved = true;
        setMiniDragging(true);
      }
      if (!moved) return;
      latestRect = clampMiniPlayerPosition(
        origin.x + dx,
        origin.y + dy,
        origin.width,
        origin.height,
        window.innerWidth,
        window.innerHeight,
      );
      props.onDragMiniRect(latestRect, false);
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("blur", onUp);
      endMiniDrag = undefined;
      if (moved) {
        setMiniDragging(false);
        props.onDragMiniRect(latestRect, true);
      }
    };

    endMiniDrag = onUp;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("blur", onUp);
  }

  const isHome = () => props.activeTab === HOME_TAB;
  const isPluginsList = () => props.activeTab === PLUGINS_TAB;
  const enabledPlugins = createMemo(() => props.plugins.filter((p) => p.enabled));
  const openedPlugin = createMemo(() =>
    isHome() || isPluginsList()
      ? undefined
      : props.plugins.find((p) => p.id === props.activeTab && p.enabled),
  );
  const modKey = () => (props.os === "macos" ? "⌘" : "Ctrl+");

  /** First enabled source that has reported a connected status label (e.g. Emby server name). */
  const primarySourceStatus = createMemo(() => {
    for (const plugin of enabledPlugins()) {
      const summary = props.hubSummaries[plugin.id];
      const statusText = summary?.statusText?.trim();
      if (statusText) {
        return { pluginId: plugin.id, pluginName: plugin.name, label: statusText };
      }
    }
    return null;
  });

  /** Build unified entries from Emby/WebDAV hub summaries + local recent files. */
  const hubEntries = createMemo<UnifiedContinueEntry[]>(() => {
    const entries: UnifiedContinueEntry[] = [];
    for (const plugin of enabledPlugins()) {
      const summary = props.hubSummaries[plugin.id];
      if (!summary?.items?.length) continue;
      for (const item of summary.items) {
        const pct =
          typeof item.progress === "number" && Number.isFinite(item.progress)
            ? Math.min(100, Math.max(0, item.progress * 100))
            : 0;
        entries.push({
          key: `hub:${plugin.id}:${item.id}`,
          kind: "hub",
          title: item.title,
          subtitle: item.subtitle,
          sourceLabel: plugin.name,
          artworkUrl: item.artworkUrl,
          progressPct: pct,
          badgeText: item.badge,
          pluginId: plugin.id,
          hubItem: item,
        });
      }
    }
    return entries;
  });

  const localPartition = createMemo(() => {
    const inProgress: RecentMediaItem[] = [];
    const unstarted: RecentMediaItem[] = [];
    const watched: RecentMediaItem[] = [];
    for (const item of props.recentItems) {
      if (isNearlyFinished(item.lastPosition, item.duration)) {
        watched.push(item);
      } else if (item.duration > 0 && item.lastPosition > 3) {
        inProgress.push(item);
      } else {
        unstarted.push(item);
      }
    }
    return { inProgress, unstarted, watched };
  });

  function localToUnified(item: RecentMediaItem): UnifiedContinueEntry {
    const pct =
      item.duration > 0
        ? Math.min(100, Math.max(0, (item.lastPosition / item.duration) * 100))
        : 0;
    const finished = isNearlyFinished(item.lastPosition, item.duration);
    const remaining = formatRemainingBrief(item.lastPosition, item.duration, currentLocale());
    const recency = formatRelativeTime(item.updatedAt, Date.now(), currentLocale());
    const thumb = props.thumbnails[item.path];
    const timeDetail =
      item.duration > 0
        ? `${formatTimecode(item.lastPosition)} / ${formatTimecode(item.duration)}`
        : t("browse.localFile");
    return {
      key: `local:${item.path}`,
      kind: "local",
      title: item.title,
      subtitle: recency ? `${timeDetail} · ${recency}` : timeDetail,
      sourceLabel: t("browse.localSource"),
      artworkUrl: thumb?.status === "ready" ? thumb.url : undefined,
      artworkLoading: !thumb || thumb.status === "loading",
      progressPct: finished ? 0 : pct,
      badgeText: item.duration > 0 ? remaining || formatTimecode(item.duration) : undefined,
      finished,
      recentItem: item,
    };
  }

  /** Hero Spotlight: top hub item with artwork, or top hub item, or top local recent item. */
  const heroEntry = createMemo<UnifiedContinueEntry | null>(() => {
    const hubs = hubEntries();
    const hubWithArt = hubs.find((e) => Boolean(e.artworkUrl));
    if (hubWithArt) return hubWithArt;
    if (hubs.length > 0) return hubs[0];
    const { inProgress, unstarted, watched } = localPartition();
    const topLocal = inProgress[0] ?? unstarted[0] ?? watched[0];
    return topLocal ? localToUnified(topLocal) : null;
  });

  /** Continue Watching rail: all hub items + local in-progress items (excluding exact hero duplicate when rail has other items). */
  const continueRail = createMemo<UnifiedContinueEntry[]>(() => {
    const hero = heroEntry();
    const combined: UnifiedContinueEntry[] = [
      ...hubEntries(),
      ...localPartition().inProgress.map(localToUnified),
    ];
    if (!hero) return combined;
    const filtered = combined.filter((e) => e.key !== hero.key);
    return filtered.length > 0 ? filtered : combined;
  });

  const secondaryLocalGroups = createMemo(() => {
    const heroKey = heroEntry()?.key;
    const { unstarted, watched } = localPartition();
    const groups: { id: string; title: string; items: UnifiedContinueEntry[] }[] = [];
    const recentEntries = unstarted
      .map(localToUnified)
      .filter((e) => e.key !== heroKey || continueRail().length === 0);
    if (recentEntries.length > 0) {
      groups.push({
        id: "recent",
        title: t("browse.recentlyPlayed"),
        items: recentEntries,
      });
    }
    const watchedEntries = watched
      .map(localToUnified)
      .filter((e) => e.key !== heroKey || continueRail().length === 0);
    if (watchedEntries.length > 0) {
      groups.push({
        id: "watched",
        title: t("browse.watched"),
        items: watchedEntries,
      });
    }
    return groups;
  });

  const sourceHintLine = createMemo(() => {
    const labels = enabledPlugins().map((p) => p.name);
    labels.push(t("browse.localSource"));
    return labels.join(" · ");
  });

  function activateEntry(entry: UnifiedContinueEntry) {
    if (entry.kind === "hub" && entry.pluginId && entry.hubItem) {
      props.onOpenHubItem(entry.pluginId, entry.hubItem, "play");
    } else if (entry.recentItem) {
      props.onOpenRecent(entry.recentItem, Boolean(entry.finished));
    }
  }

  const miniProgressPct = () => {
    const dur = props.snapshot.duration;
    if (dur <= 0) return 0;
    return Math.min(100, Math.max(0, (props.snapshot.position / dur) * 100));
  };

  return (
    <div
      class="browse-root"
      classList={{
        "is-drag-over": props.dragOver,
        "is-hidden": props.hidden,
        "is-plugin-surface": openedPlugin() !== undefined,
        "is-home-surface": isHome(),
      }}
    >
      {/* Floating Liquid-Glass Top Navigation Bar */}
      <header
        class="browse-drag-strip"
        classList={{
          "is-macos": props.os === "macos",
          "is-floating": isHome() && heroEntry() !== null,
        }}
        onMouseDown={(e) => {
          if (
            e.button !== 0 ||
            e.detail >= 2 ||
            (e.target as HTMLElement).closest("button, a, input, select, [role='button']")
          ) {
            return;
          }
          e.preventDefault();
          props.onStartDrag();
        }}
        onDblClick={(e) => {
          if (
            props.os === "macos" ||
            (e.target as HTMLElement).closest("button, a, input, select, [role='button']")
          ) {
            return;
          }
          props.onToggleMaximize();
        }}
      >
        <div class="browse-strip-left">
          <button
            type="button"
            class="browse-brand-btn"
            onClick={() => props.onSelectTab(HOME_TAB)}
            title={t("browse.home")}
          >
            <span class="browse-brand">Zoet</span>
          </button>
        </div>

        {/* Center Floating Liquid-Glass Segmented Capsule */}
        <nav class="browse-nav-pill" aria-label="Primary">
          <button
            type="button"
            class="browse-nav-item"
            classList={{ "is-active": isHome() }}
            onClick={() => props.onSelectTab(HOME_TAB)}
          >
            {t("browse.home")}
          </button>
          <For each={enabledPlugins()}>
            {(plugin) => (
              <button
                type="button"
                class="browse-nav-item"
                classList={{ "is-active": props.activeTab === plugin.id }}
                onClick={() => props.onSelectTab(plugin.id)}
              >
                {plugin.sidebarLabel || plugin.name}
              </button>
            )}
          </For>
          <button
            type="button"
            class="browse-nav-item"
            classList={{ "is-active": isPluginsList() }}
            onClick={() => props.onSelectTab(PLUGINS_TAB)}
          >
            {t("browse.sources")}
          </button>
        </nav>

        <div class="browse-strip-actions">
          <Show when={props.updateStatus && props.onActivateUpdate}>
            <UpdatePill
              status={props.updateStatus!}
              onActivate={() => props.onActivateUpdate?.()}
            />
          </Show>

          <Show when={primarySourceStatus()}>
            {(status) => (
              <button
                type="button"
                class="browse-source-pill"
                title={t("browse.openSource", { name: status().pluginName })}
                onClick={() => props.onSelectTab(status().pluginId)}
              >
                <ServerIcon size={12} class="browse-source-icon" />
                <span class="browse-source-label">{status().label}</span>
              </button>
            )}
          </Show>

          <button
            type="button"
            class="icon-btn glass-circle-btn"
            title={t("browse.commandPaletteTip", { mod: modKey() })}
            aria-label={t("browse.hintCommandPalette")}
            onClick={props.onOpenCommandPalette}
          >
            <SearchIcon size={15} />
          </button>

          <button
            type="button"
            class="icon-btn glass-circle-btn"
            title={t("browse.settingsTip", { mod: modKey() })}
            aria-label={t("common.settings")}
            onClick={props.onOpenSettings}
          >
            <SettingsIcon size={15} />
          </button>

          <Show when={props.os !== "macos"}>
            <div class="win-controls is-browse">
              <button
                type="button"
                class="icon-btn win-ctrl-btn"
                title={t("common.minimize")}
                aria-label={t("common.minimize")}
                onClick={props.onMinimize}
              >
                <MinimizeIcon size={14} />
              </button>
              <button
                type="button"
                class="icon-btn win-ctrl-btn"
                title={props.maximized ? t("common.restore") : t("common.maximize")}
                aria-label={props.maximized ? t("common.restore") : t("common.maximize")}
                onClick={props.onToggleMaximize}
              >
                <Show when={props.maximized} fallback={<MaximizeIcon size={13} />}>
                  <RestoreIcon size={13} />
                </Show>
              </button>
              <button
                type="button"
                class="icon-btn win-ctrl-btn win-close-btn"
                title={t("common.close")}
                aria-label={t("common.close")}
                onClick={props.onClose}
              >
                <CloseIcon size={14} />
              </button>
            </div>
          </Show>
        </div>
      </header>

      <div class="browse-body">
        <div class="browse-content">
          {/* Pure Glass Cinema Home View */}
          <main
            class="browse-stage cinema-home-stage"
            classList={{ "is-empty-home": heroEntry() === null }}
            style={{ display: isHome() ? "flex" : "none" }}
          >
            <Show
              when={heroEntry()}
              fallback={
                <section class="cinema-empty-stage">
                  <div class="cinema-empty-ambient" aria-hidden="true" />
                  <div class="cinema-empty-inner">
                    <span class="cinema-eyebrow">ZOET CINEMA</span>
                    <h1 class="cinema-empty-title">{t("browse.welcomeTitle")}</h1>
                    <p class="cinema-empty-subtitle">{t("browse.welcomeSubtitle")}</p>
                    <div class="cinema-hero-actions is-centered">
                      <button
                        type="button"
                        class="cinema-btn-primary"
                        title={t("browse.openVideoTip", { mod: modKey() })}
                        onClick={props.onOpenDialog}
                      >
                        <PlayIcon size={14} />
                        <span>{t("browse.openVideo")}</span>
                        <kbd class="cinema-kbd">{modKey()}O</kbd>
                      </button>
                      <button
                        type="button"
                        class="cinema-btn-glass"
                        title={t("browse.streamUrlTip", { mod: modKey() })}
                        onClick={props.onOpenUrlDialog}
                      >
                        <LinkIcon size={14} />
                        <span>{t("browse.streamUrl")}</span>
                      </button>
                      <For each={enabledPlugins()}>
                        {(plugin) => (
                          <button
                            type="button"
                            class="cinema-btn-glass"
                            onClick={() => props.onSelectTab(plugin.id)}
                          >
                            <span>{t("browse.openSource", { name: plugin.name })}</span>
                          </button>
                        )}
                      </For>
                    </div>
                  </div>
                  <section class="home-hints" aria-label={t("settings.tabShortcuts")}>
                    <div class="home-hint-pill">
                      <kbd>{modKey()}K</kbd>
                      <span>{t("browse.hintCommandPalette")}</span>
                    </div>
                    <div class="home-hint-pill">
                      <kbd>Space</kbd>
                      <span>{t("browse.hintPlayPause")}</span>
                    </div>
                    <div class="home-hint-pill">
                      <kbd>{t("shortcuts.holdRight")}</kbd>
                      <span>{t("browse.hintFastForward")}</span>
                    </div>
                    <div class="home-hint-pill">
                      <kbd>I</kbd>
                      <span>{t("browse.hintStats")}</span>
                    </div>
                  </section>
                </section>
              }
            >
              {(hero) => (
                <>
                  {/* Full-Bleed Cinema Hero Stage */}
                  <section class="cinema-hero">
                    <div class="cinema-hero-backdrop" aria-hidden="true">
                      <Show
                        when={hero().artworkUrl}
                        fallback={<div class="cinema-hero-fallback-glow" />}
                      >
                        {(src) => (
                          <img
                            class="cinema-hero-img"
                            src={src()}
                            alt=""
                            decoding="async"
                          />
                        )}
                      </Show>
                      <div class="cinema-hero-vignette" />
                    </div>

                    <div class="cinema-hero-content">
                      <div class="cinema-eyebrow">
                        <span>{t("browse.nowWatching")}</span>
                        <span class="cinema-dot" aria-hidden="true">·</span>
                        <span>{hero().sourceLabel}</span>
                      </div>

                      <h1 class="cinema-hero-title">{hero().title}</h1>

                      <Show when={hero().subtitle || (hero().badgeText && hero().progressPct <= 0.5)}>
                        <div class="cinema-hero-meta">
                          <Show when={hero().subtitle}>
                            {(sub) => <span class="cinema-hero-sub">{sub()}</span>}
                          </Show>
                          <Show when={hero().badgeText && hero().progressPct <= 0.5}>
                            {(badge) => <span class="cinema-hairline-tag">{badge()}</span>}
                          </Show>
                        </div>
                      </Show>

                      <div class="cinema-hero-actions">
                        <button
                          type="button"
                          class="cinema-btn-primary"
                          onClick={() => activateEntry(hero())}
                        >
                          <PlayIcon size={14} />
                          <span>
                            {hero().progressPct > 1
                              ? t("browse.resumePlay")
                              : t("browse.playNow")}
                          </span>
                        </button>

                        <Show
                          when={hero().kind === "hub" && hero().pluginId}
                          fallback={
                            <button
                              type="button"
                              class="cinema-btn-glass"
                              title={t("browse.openVideoTip", { mod: modKey() })}
                              onClick={props.onOpenDialog}
                            >
                              <FolderOpenIcon size={14} />
                              <span>{t("browse.openVideo")}</span>
                            </button>
                          }
                        >
                          <button
                            type="button"
                            class="cinema-btn-glass"
                            onClick={() => props.onSelectTab(hero().pluginId!)}
                          >
                            <span>{t("browse.openSource", { name: hero().sourceLabel })}</span>
                          </button>
                        </Show>

                        <Show when={hero().kind === "hub"}>
                          <button
                            type="button"
                            class="cinema-btn-glass-icon"
                            title={t("browse.openVideoTip", { mod: modKey() })}
                            aria-label={t("browse.openVideo")}
                            onClick={props.onOpenDialog}
                          >
                            <FolderOpenIcon size={15} />
                          </button>
                        </Show>

                        <button
                          type="button"
                          class="cinema-btn-glass-icon"
                          title={t("browse.streamUrlTip", { mod: modKey() })}
                          aria-label={t("browse.streamUrl")}
                          onClick={props.onOpenUrlDialog}
                        >
                          <LinkIcon size={15} />
                        </button>
                      </div>

                      <Show when={hero().progressPct > 0.5 && !hero().finished}>
                        <div class="cinema-hero-progress">
                          <div class="cinema-hero-progress-track">
                            <div
                              class="cinema-hero-progress-fill"
                              style={{ width: `${hero().progressPct}%` }}
                            />
                          </div>
                          <Show when={hero().badgeText}>
                            {(rem) => (
                              <span class="cinema-hero-progress-label tabular-nums">{rem()}</span>
                            )}
                          </Show>
                        </div>
                      </Show>
                    </div>
                  </section>

                  {/* Unified Borderless Media Rails */}
                  <div class="cinema-rails-stack">
                    <Show when={continueRail().length > 0}>
                      <section class="cinema-rail-section">
                        <div class="cinema-rail-header">
                          <h2 class="cinema-rail-title">{t("browse.continueWatching")}</h2>
                          <div class="cinema-rail-trailing">
                            <span class="cinema-rail-sources">{sourceHintLine()}</span>
                            <Show when={props.recentItems.length > 0}>
                              <button
                                type="button"
                                class="recent-clear-btn"
                                classList={{ "is-danger": armedClearRecent() }}
                                title={
                                  armedClearRecent()
                                    ? t("browse.clearAllConfirmTip")
                                    : t("browse.clearAllTip")
                                }
                                onClick={handleClearAllRecent}
                              >
                                {armedClearRecent()
                                  ? t("browse.clearAllConfirm")
                                  : t("browse.clearAll")}
                              </button>
                            </Show>
                          </div>
                        </div>

                        <div class="cinema-media-grid">
                          <For each={continueRail()}>
                            {(entry) => (
                              <div
                                class="cinema-tile-wrap"
                                onContextMenu={(e) => {
                                  if (entry.recentItem) openRecentContextMenu(e, entry.recentItem);
                                }}
                              >
                                <button
                                  type="button"
                                  class="cinema-tile"
                                  onClick={() => activateEntry(entry)}
                                  title={entry.recentItem?.path ?? entry.title}
                                >
                                  <div
                                    class="cinema-tile-art"
                                    classList={{ "is-loading": Boolean(entry.artworkLoading) }}
                                  >
                                    <Show when={entry.artworkUrl}>
                                      {(src) => (
                                        <img
                                          class="cinema-tile-img"
                                          src={src()}
                                          alt={entry.title}
                                          decoding="async"
                                        />
                                      )}
                                    </Show>
                                    <div
                                      class="cinema-tile-play"
                                      classList={{ "has-preview": Boolean(entry.artworkUrl) }}
                                    >
                                      <PlayIcon size={18} />
                                    </div>
                                    <Show when={entry.badgeText}>
                                      {(badge) => (
                                        <span
                                          class="cinema-tile-badge tabular-nums"
                                          classList={{ "is-watched": Boolean(entry.finished) }}
                                        >
                                          {badge()}
                                        </span>
                                      )}
                                    </Show>
                                    <Show when={!entry.finished && entry.progressPct > 0.5}>
                                      <div class="cinema-tile-progress">
                                        <div
                                          class="cinema-tile-progress-fill"
                                          style={{ width: `${entry.progressPct}%` }}
                                        />
                                      </div>
                                    </Show>
                                  </div>
                                  <div class="cinema-tile-meta">
                                    <div class="cinema-tile-head">
                                      <span class="cinema-tile-title">{entry.title}</span>
                                      <span class="cinema-tile-source">{entry.sourceLabel}</span>
                                    </div>
                                    <Show when={entry.subtitle}>
                                      {(sub) => (
                                        <span class="cinema-tile-sub tabular-nums">{sub()}</span>
                                      )}
                                    </Show>
                                  </div>
                                </button>
                                <Show when={entry.recentItem}>
                                  {(recent) => (
                                    <button
                                      type="button"
                                      class="recent-remove-btn"
                                      title={t("browse.removeRecentTip", { title: recent().title })}
                                      aria-label={t("browse.removeRecentTip", {
                                        title: recent().title,
                                      })}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        props.onRemoveRecent(recent().path);
                                      }}
                                    >
                                      <CloseIcon size={12} />
                                    </button>
                                  )}
                                </Show>
                              </div>
                            )}
                          </For>
                        </div>
                      </section>
                    </Show>

                    <For each={secondaryLocalGroups()}>
                      {(group) => (
                        <section class="cinema-rail-section">
                          <div class="cinema-rail-header">
                            <h2 class="cinema-rail-title">{group.title}</h2>
                          </div>
                          <div class="cinema-media-grid">
                            <For each={group.items}>
                              {(entry) => (
                                <div
                                  class="cinema-tile-wrap"
                                  onContextMenu={(e) => {
                                    if (entry.recentItem) {
                                      openRecentContextMenu(e, entry.recentItem);
                                    }
                                  }}
                                >
                                  <button
                                    type="button"
                                    class="cinema-tile"
                                    onClick={() => activateEntry(entry)}
                                    title={entry.recentItem?.path ?? entry.title}
                                  >
                                    <div
                                      class="cinema-tile-art"
                                      classList={{ "is-loading": Boolean(entry.artworkLoading) }}
                                    >
                                      <Show when={entry.artworkUrl}>
                                        {(src) => (
                                          <img
                                            class="cinema-tile-img"
                                            src={src()}
                                            alt={entry.title}
                                            decoding="async"
                                          />
                                        )}
                                      </Show>
                                      <div
                                        class="cinema-tile-play"
                                        classList={{ "has-preview": Boolean(entry.artworkUrl) }}
                                      >
                                        <PlayIcon size={18} />
                                      </div>
                                      <Show when={entry.badgeText}>
                                        {(badge) => (
                                          <span
                                            class="cinema-tile-badge tabular-nums"
                                            classList={{ "is-watched": Boolean(entry.finished) }}
                                          >
                                            {badge()}
                                          </span>
                                        )}
                                      </Show>
                                    </div>
                                    <div class="cinema-tile-meta">
                                      <div class="cinema-tile-head">
                                        <span class="cinema-tile-title">{entry.title}</span>
                                        <span class="cinema-tile-source">{entry.sourceLabel}</span>
                                      </div>
                                      <Show when={entry.subtitle}>
                                        {(sub) => (
                                          <span class="cinema-tile-sub tabular-nums">{sub()}</span>
                                        )}
                                      </Show>
                                    </div>
                                  </button>
                                  <Show when={entry.recentItem}>
                                    {(recent) => (
                                      <button
                                        type="button"
                                        class="recent-remove-btn"
                                        title={t("browse.removeRecentTip", {
                                          title: recent().title,
                                        })}
                                        aria-label={t("browse.removeRecentTip", {
                                          title: recent().title,
                                        })}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          props.onRemoveRecent(recent().path);
                                        }}
                                      >
                                        <CloseIcon size={12} />
                                      </button>
                                    )}
                                  </Show>
                                </div>
                              )}
                            </For>
                          </div>
                        </section>
                      )}
                    </For>
                  </div>
                </>
              )}
            </Show>
          </main>

          <Show when={isPluginsList()}>
            <PluginsView
              plugins={props.plugins}
              busyPluginId={props.busyPluginId}
              onOpen={props.onSelectTab}
              onToggleEnabled={props.onTogglePluginEnabled}
              onClearData={props.onClearPluginData}
            />
          </Show>

          {/* Persistent Sandboxed Plugin Iframes (kept mounted across Play Mode transitions) */}
          <For each={enabledPlugins()}>
            {(plugin) => (
              <Show when={props.mountedPluginIds.includes(plugin.id)}>
                <iframe
                  class="plugin-iframe"
                  style={{ display: props.activeTab === plugin.id ? "block" : "none" }}
                  src={plugin.entryUrl}
                  title={plugin.name}
                  sandbox="allow-scripts allow-forms"
                  ref={(el) => props.onRegisterPluginIframe(plugin.id, el)}
                  onLoad={(e) => props.onRegisterPluginIframe(plugin.id, e.currentTarget)}
                />
              </Show>
            )}
          </For>
        </div>
      </div>

      <Show when={recentMenu()}>
        {(menu) => {
          const item = () => menu().item;
          const canResume = () =>
            item().lastPosition > 3 && !isNearlyFinished(item().lastPosition, item().duration);
          return (
            <div
              class="recent-context-menu"
              role="menu"
              aria-label={t("browse.recentlyPlayed")}
              style={{ left: `${menu().x}px`, top: `${menu().y}px` }}
              onContextMenu={(e) => e.preventDefault()}
            >
              <button
                type="button"
                class="recent-ctx-item"
                role="menuitem"
                onClick={() => {
                  const target = item();
                  const restart = isNearlyFinished(target.lastPosition, target.duration);
                  setRecentMenu(null);
                  props.onOpenRecent(target, restart);
                }}
              >
                {canResume()
                  ? t("browse.ctxResume", { time: formatTimecode(item().lastPosition) })
                  : t("common.play")}
              </button>
              <Show when={canResume()}>
                <button
                  type="button"
                  class="recent-ctx-item"
                  role="menuitem"
                  onClick={() => {
                    const target = item();
                    setRecentMenu(null);
                    props.onOpenRecent(target, true);
                  }}
                >
                  {t("browse.ctxPlayFromStart")}
                </button>
              </Show>
              <button
                type="button"
                class="recent-ctx-item"
                role="menuitem"
                onClick={() => {
                  const targetPath = item().path;
                  setRecentMenu(null);
                  props.onCopyRecentPath(targetPath);
                }}
              >
                {t("browse.ctxCopyPath")}
              </button>
              <div class="recent-ctx-sep" role="separator" />
              <button
                type="button"
                class="recent-ctx-item is-danger"
                role="menuitem"
                onClick={() => {
                  const targetPath = item().path;
                  setRecentMenu(null);
                  props.onRemoveRecent(targetPath);
                }}
              >
                {t("browse.ctxRemoveRecent")}
              </button>
              <button
                type="button"
                class="recent-ctx-item"
                role="menuitem"
                onClick={() => {
                  setRecentMenu(null);
                  props.onClearRecent();
                }}
              >
                {t("browse.ctxClearAll")}
              </button>
            </div>
          );
        }}
      </Show>

      {/* Transparent cutout frame aligned with the native 4-corner magnetic Mini-Player rect */}
      <Show when={props.miniActive && !props.hidden}>
        <div
          class="mini-player-frame"
          classList={{ "is-dragging": miniDragging() }}
          style={{
            left: `${props.miniRect.x}px`,
            top: `${props.miniRect.y}px`,
            width: `${props.miniRect.width}px`,
            height: `${props.miniRect.height}px`,
          }}
          title={t("mini.dragTip")}
          onPointerDown={handleMiniPointerDown}
          onDblClick={(e) => {
            if ((e.target as HTMLElement).closest("button")) return;
            props.onExpandMini();
          }}
        >
          <div class="mini-player-overlay">
            <Show when={props.miniTitle}>
              <div class="mini-player-title">{props.miniTitle}</div>
            </Show>
            <div class="mini-player-controls">
              <button
                type="button"
                class="icon-btn"
                title={props.snapshot.muted ? t("common.unmute") : t("common.mute")}
                aria-label={props.snapshot.muted ? t("common.unmute") : t("common.mute")}
                onClick={props.onToggleMiniMute}
              >
                <VolumeIcon
                  size={15}
                  level={props.snapshot.volume}
                  muted={props.snapshot.muted}
                />
              </button>
              <button
                type="button"
                class="icon-btn"
                title={props.snapshot.paused ? t("common.play") : t("common.pause")}
                aria-label={props.snapshot.paused ? t("common.play") : t("common.pause")}
                onClick={props.onToggleMiniPause}
              >
                {props.snapshot.paused ? <PlayIcon size={16} /> : <PauseIcon size={16} />}
              </button>
              <button
                type="button"
                class="icon-btn"
                title={t("mini.expandTip")}
                aria-label={t("mini.expandTip")}
                onClick={props.onExpandMini}
              >
                <ExpandIcon size={15} />
              </button>
              <button
                type="button"
                class="icon-btn"
                title={t("mini.closeTip")}
                aria-label={t("mini.closeTip")}
                onClick={props.onCloseMini}
              >
                <CloseIcon size={15} />
              </button>
            </div>
          </div>
          <div class="mini-player-progress-rail" aria-hidden="true">
            <div class="mini-player-progress-fill" style={{ width: `${miniProgressPct()}%` }} />
          </div>
        </div>
      </Show>

      <Show when={props.dragOver && !props.hidden}>
        <div class="browse-drop-overlay" aria-hidden="true">
          <div class="browse-drop-pill">{t("browse.dropVideo")}</div>
        </div>
      </Show>

      <Show when={props.toastMessage && !props.hidden}>
        <div class="browse-toast" role="status" aria-live="polite">
          {props.toastMessage}
        </div>
      </Show>
    </div>
  );
}
