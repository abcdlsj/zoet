import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import {
  formatRelativeTime,
  formatRemainingBrief,
  formatTimecode,
  isNearlyFinished,
} from "../lib/format";
import { clampMiniPlayerPosition } from "../lib/miniPlayer";
import { clampMenuPosition } from "../lib/playerContextMenuModel";
import type {
  PlaybackSnapshot,
  PluginDescriptor,
  RecentMediaItem,
  ViewportRect,
} from "../lib/types";
import {
  BackIcon,
  CloseIcon,
  ExpandIcon,
  FolderOpenIcon,
  LinkIcon,
  MaximizeIcon,
  MinimizeIcon,
  PauseIcon,
  PlayIcon,
  PluginsIcon,
  RestoreIcon,
  SearchIcon,
  SettingsIcon,
  VolumeIcon,
} from "./Icons";
import { PluginsView } from "./PluginsView";

/** Zoet's own home view (local files & recent). */
export const HOME_TAB = "local";
/** Zoet-owned Plugins management area. Any other tab id is an opened plugin. */
export const PLUGINS_TAB = "plugins";

export interface ThumbnailEntry {
  status: "loading" | "ready" | "error";
  url?: string;
}

interface BrowseViewProps {
  os: string;
  maximized: boolean;
  hidden: boolean;
  plugins: PluginDescriptor[];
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
  onOpenSettings: () => void;
  onOpenCommandPalette: () => void;
  onOpenUrlDialog: () => void;
  onSelectTab: (tabId: string) => void;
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
 * Browse & Workbench Mode (`docs/DESIGN.md` §6.3).
 * - Home shows only Zoet's own UI; plugins are reached through the separate Plugins entry.
 * - An opened plugin owns the whole content area (and may restyle it), but nothing outside it.
 * - Keeps visited plugin iframes mounted (hidden via CSS) across Play Mode transitions so
 *   returning restores scroll position with zero network reload.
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
  const openedPlugin = () =>
    isHome() || isPluginsList()
      ? undefined
      : props.plugins.find((p) => p.id === props.activeTab && p.enabled);
  const enabledPlugins = () => props.plugins.filter((p) => p.enabled);
  const modKey = () => (props.os === "macos" ? "⌘" : "Ctrl+");
  const pluginsTooltip = () => {
    const count = enabledPlugins().length;
    return count > 0 ? `Plugins (${count} enabled)` : "Plugins";
  };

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
      }}
    >
      <div
        class="browse-drag-strip"
        classList={{ "is-macos": props.os === "macos" }}
        onMouseDown={(e) => {
          if (e.button !== 0 || (e.target as HTMLElement).closest("button")) {
            return;
          }
          props.onStartDrag();
        }}
        onDblClick={(e) => {
          if (props.os === "macos" || (e.target as HTMLElement).closest("button")) {
            return;
          }
          props.onToggleMaximize();
        }}
      >
        <Show
          when={!isHome()}
          fallback={<span class="browse-brand">Zoet</span>}
        >
          <button
            type="button"
            class="strip-back-btn"
            title={openedPlugin() ? "Back to Plugins" : "Back to Home"}
            onClick={() => props.onSelectTab(openedPlugin() ? PLUGINS_TAB : HOME_TAB)}
          >
            <BackIcon size={15} />
            <span>{openedPlugin() ? "Plugins" : "Zoet"}</span>
          </button>
          <span class="strip-title">{openedPlugin()?.name ?? "Plugins"}</span>
        </Show>
        <div class="browse-strip-actions">
          <button
            type="button"
            class="icon-btn browse-settings-btn"
            title={`Command Palette (${modKey()}K)`}
            aria-label="Command palette"
            onClick={props.onOpenCommandPalette}
          >
            <SearchIcon size={15} />
          </button>
          <Show when={isHome()}>
            <button
              type="button"
              class="icon-btn browse-settings-btn"
              title={pluginsTooltip()}
              aria-label={pluginsTooltip()}
              onClick={() => props.onSelectTab(PLUGINS_TAB)}
            >
              <PluginsIcon size={16} />
            </button>
          </Show>
          <button
            type="button"
            class="icon-btn browse-settings-btn"
            title={`Settings (${modKey()},)`}
            aria-label="Settings"
            onClick={props.onOpenSettings}
          >
            <SettingsIcon size={16} />
          </button>
          <Show when={props.os !== "macos"}>
            <div class="win-controls is-browse">
              <button
                type="button"
                class="icon-btn win-ctrl-btn"
                title="Minimize"
                aria-label="Minimize"
                onClick={props.onMinimize}
              >
                <MinimizeIcon size={14} />
              </button>
              <button
                type="button"
                class="icon-btn win-ctrl-btn"
                title={props.maximized ? "Restore" : "Maximize"}
                aria-label={props.maximized ? "Restore" : "Maximize"}
                onClick={props.onToggleMaximize}
              >
                <Show when={props.maximized} fallback={<MaximizeIcon size={13} />}>
                  <RestoreIcon size={13} />
                </Show>
              </button>
              <button
                type="button"
                class="icon-btn win-ctrl-btn win-close-btn"
                title="Close"
                aria-label="Close"
                onClick={props.onClose}
              >
                <CloseIcon size={14} />
              </button>
            </div>
          </Show>
        </div>
      </div>

      <div class="browse-body">
        <div class="browse-content">
          {/* Built-in Local / Recent View */}
          <main
            class="browse-stage"
            classList={{ "is-empty-home": props.recentItems.length === 0 }}
            style={{ display: isHome() ? "flex" : "none" }}
          >
            <section class="welcome-card">
              <div class="welcome-copy">
                <h1 class="welcome-title">Open or drop a video</h1>
                <p class="welcome-subtitle">
                  Drop a local video anywhere in this window, or open a stream URL.
                </p>
              </div>
              <div class="welcome-actions">
                <button
                  type="button"
                  class="secondary-btn"
                  title={`Open Stream URL (${modKey()}U)`}
                  onClick={props.onOpenUrlDialog}
                >
                  <LinkIcon size={14} />
                  <span>Stream URL</span>
                </button>
                <button
                  type="button"
                  class="primary-btn"
                  title={`Open Local Video (${modKey()}O)`}
                  onClick={props.onOpenDialog}
                >
                  <FolderOpenIcon size={16} />
                  <span>Open Video</span>
                  <kbd class="kbd-hint">{modKey()}O</kbd>
                </button>
              </div>
            </section>

            <Show
              when={props.recentItems.length > 0}
              fallback={
                <section class="home-hints" aria-label="Quick shortcuts">
                  <div class="home-hint-pill">
                    <kbd>{modKey()}K</kbd>
                    <span>Command Palette</span>
                  </div>
                  <div class="home-hint-pill">
                    <kbd>Space</kbd>
                    <span>Play / Pause</span>
                  </div>
                  <div class="home-hint-pill">
                    <kbd>Hold →</kbd>
                    <span>Fast-Forward</span>
                  </div>
                  <div class="home-hint-pill">
                    <kbd>I</kbd>
                    <span>Stats for Nerds</span>
                  </div>
                </section>
              }
            >
              <section class="recent-section">
                <div class="recent-section-header">
                  <h2 class="section-heading">Recently Played</h2>
                  <button
                    type="button"
                    class="recent-clear-btn"
                    classList={{ "is-danger": armedClearRecent() }}
                    title={
                      armedClearRecent()
                        ? "Click again to clear all recently played items"
                        : "Clear all recently played items"
                    }
                    onClick={handleClearAllRecent}
                  >
                    {armedClearRecent() ? "Click again to clear" : "Clear All"}
                  </button>
                </div>
                <div class="recent-grid">
                  <For each={props.recentItems}>
                    {(item) => {
                      const pct =
                        item.duration > 0
                          ? Math.min(100, Math.max(0, (item.lastPosition / item.duration) * 100))
                          : 0;
                      const thumb = () => props.thumbnails[item.path];
                      const finished = () => isNearlyFinished(item.lastPosition, item.duration);
                      const remaining = () => formatRemainingBrief(item.lastPosition, item.duration);
                      const recency = () => formatRelativeTime(item.updatedAt);
                      return (
                        <div
                          class="recent-card-wrap"
                          onContextMenu={(e) => openRecentContextMenu(e, item)}
                        >
                          <button
                            type="button"
                            class="recent-card"
                            onClick={() => props.onOpenRecent(item, finished())}
                            title={item.path}
                          >
                            <div
                              class="recent-thumb"
                              classList={{ "is-loading": !thumb() || thumb()?.status === "loading" }}
                            >
                              <Show when={thumb()?.status === "ready" && thumb()?.url}>
                                {(src) => (
                                  <img
                                    class="recent-thumb-img"
                                    src={src()}
                                    alt={item.title}
                                    decoding="async"
                                  />
                                )}
                              </Show>
                              <div
                                class="recent-play-badge"
                                classList={{ "has-preview": thumb()?.status === "ready" }}
                              >
                                <PlayIcon size={20} class="recent-play-glyph" />
                              </div>
                              <Show when={item.duration > 0}>
                                <span
                                  class="recent-duration-pill tabular-nums"
                                  classList={{ "is-watched": finished() }}
                                >
                                  {remaining() || formatTimecode(item.duration)}
                                </span>
                              </Show>
                              <div class="recent-progress-rail">
                                <div class="recent-progress-fill" style={{ width: `${pct}%` }} />
                              </div>
                            </div>
                            <div class="recent-meta">
                              <span class="recent-title">{item.title}</span>
                              <span class="recent-meta-row tabular-nums">
                                <span class="recent-time">
                                  {item.duration > 0
                                    ? `${formatTimecode(item.lastPosition)} / ${formatTimecode(item.duration)}`
                                    : "Local file"}
                                </span>
                                <Show when={recency()}>
                                  <span class="recent-recency">{recency()}</span>
                                </Show>
                              </span>
                            </div>
                          </button>
                          <button
                            type="button"
                            class="recent-remove-btn"
                            title={`Remove “${item.title}” from recent`}
                            aria-label={`Remove ${item.title} from recently played`}
                            onClick={(e) => {
                              e.stopPropagation();
                              props.onRemoveRecent(item.path);
                            }}
                          >
                            <CloseIcon size={12} />
                          </button>
                        </div>
                      );
                    }}
                  </For>
                </div>
              </section>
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
              aria-label="Recent item actions"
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
                {canResume() ? `Resume (${formatTimecode(item().lastPosition)})` : "Play"}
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
                  Play from Beginning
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
                Copy File Path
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
                Remove from Recent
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
                Clear All History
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
          title="Drag to move · Double-click to expand"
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
                title={props.snapshot.muted ? "Unmute" : "Mute"}
                aria-label={props.snapshot.muted ? "Unmute" : "Mute"}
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
                title={props.snapshot.paused ? "Play" : "Pause"}
                aria-label={props.snapshot.paused ? "Play" : "Pause"}
                onClick={props.onToggleMiniPause}
              >
                {props.snapshot.paused ? <PlayIcon size={16} /> : <PauseIcon size={16} />}
              </button>
              <button
                type="button"
                class="icon-btn"
                title="Expand to Full Window"
                aria-label="Expand to full window"
                onClick={props.onExpandMini}
              >
                <ExpandIcon size={15} />
              </button>
              <button
                type="button"
                class="icon-btn"
                title="Stop & Close"
                aria-label="Stop and close mini-player"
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
          <div class="browse-drop-pill">Drop video to play</div>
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
