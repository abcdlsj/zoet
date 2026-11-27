import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import { formatTimecode } from "../lib/format";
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
  MaximizeIcon,
  MinimizeIcon,
  PauseIcon,
  PlayIcon,
  PluginsIcon,
  RestoreIcon,
  SettingsIcon,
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
  snapshot: PlaybackSnapshot;
  onOpenSettings: () => void;
  onSelectTab: (tabId: string) => void;
  onRegisterPluginIframe: (pluginId: string, iframe: HTMLIFrameElement) => void;
  onTogglePluginEnabled: (pluginId: string, enabled: boolean) => void;
  onClearPluginData: (pluginId: string) => void;
  onOpenDialog: () => void;
  onOpenRecent: (item: RecentMediaItem) => void;
  onRemoveRecent: (path: string) => void;
  onClearRecent: () => void;
  onExpandMini: () => void;
  onToggleMiniPause: () => void;
  onCloseMini: () => void;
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
  const [recentMenu, setRecentMenu] = createSignal<{
    item: RecentMediaItem;
    x: number;
    y: number;
  } | null>(null);
  let clearRecentTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(clearRecentTimer));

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
      196,
      118,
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

  const isHome = () => props.activeTab === HOME_TAB;
  const isPluginsList = () => props.activeTab === PLUGINS_TAB;
  const openedPlugin = () =>
    isHome() || isPluginsList()
      ? undefined
      : props.plugins.find((p) => p.id === props.activeTab && p.enabled);
  const enabledPlugins = () => props.plugins.filter((p) => p.enabled);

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
            title={openedPlugin() ? "Back to Plugins" : "Back to Zoet"}
            onClick={() => props.onSelectTab(openedPlugin() ? PLUGINS_TAB : HOME_TAB)}
          >
            <BackIcon size={15} />
            <span>{openedPlugin() ? "Plugins" : "Zoet"}</span>
          </button>
          <span class="strip-title">{openedPlugin()?.name ?? "Plugins"}</span>
        </Show>
        <div class="browse-strip-actions">
          <Show when={isHome()}>
            <button
              type="button"
              class="icon-btn browse-settings-btn"
              title="Plugins"
              aria-label="Plugins"
              onClick={() => props.onSelectTab(PLUGINS_TAB)}
            >
              <PluginsIcon size={16} />
            </button>
          </Show>
          <button
            type="button"
            class="icon-btn browse-settings-btn"
            title={props.os === "macos" ? "Settings (⌘,)" : "Settings (Ctrl+,)"}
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
            style={{ display: isHome() ? "flex" : "none" }}
          >
            <section class="welcome-card">
              <div class="welcome-copy">
                <h1 class="welcome-title">Drop a video to play</h1>
                <p class="welcome-subtitle">Or drag a file anywhere into this window.</p>
              </div>
              <div class="welcome-actions">
                <button type="button" class="primary-btn" onClick={props.onOpenDialog}>
                  <FolderOpenIcon size={16} />
                  <span>Open Video</span>
                  <kbd class="kbd-hint">{props.os === "macos" ? "⌘O" : "Ctrl+O"}</kbd>
                </button>
              </div>
            </section>

            <Show when={props.recentItems.length > 0}>
              <section class="recent-section">
                <div class="recent-section-header">
                  <h2 class="section-heading">Recently Played</h2>
                  <button
                    type="button"
                    class="recent-clear-btn"
                    classList={{ "is-danger": armedClearRecent() }}
                    onClick={handleClearAllRecent}
                  >
                    {armedClearRecent() ? "Click again to clear" : "Clear all"}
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
                      return (
                        <div
                          class="recent-card-wrap"
                          onContextMenu={(e) => openRecentContextMenu(e, item)}
                        >
                          <button
                            type="button"
                            class="recent-card"
                            onClick={() => props.onOpenRecent(item)}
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
                              <div class="recent-progress-rail">
                                <div class="recent-progress-fill" style={{ width: `${pct}%` }} />
                              </div>
                            </div>
                            <div class="recent-meta">
                              <span class="recent-title">{item.title}</span>
                              <span class="recent-time tabular-nums">
                                {item.duration > 0
                                  ? `${formatTimecode(item.lastPosition)} / ${formatTimecode(item.duration)}`
                                  : "Local file"}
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
        {(menu) => (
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
                const target = menu().item;
                setRecentMenu(null);
                props.onOpenRecent(target);
              }}
            >
              Play
            </button>
            <button
              type="button"
              class="recent-ctx-item is-danger"
              role="menuitem"
              onClick={() => {
                const targetPath = menu().item.path;
                setRecentMenu(null);
                props.onRemoveRecent(targetPath);
              }}
            >
              Remove from Recent
            </button>
            <div class="recent-ctx-sep" role="separator" />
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
        )}
      </Show>

      {/* Transparent cutout frame aligned with the native Mini-Player viewport rect */}
      <Show when={props.miniActive && !props.hidden}>
        <div
          class="mini-player-frame"
          style={{
            left: `${props.miniRect.x}px`,
            top: `${props.miniRect.y}px`,
            width: `${props.miniRect.width}px`,
            height: `${props.miniRect.height}px`,
          }}
        >
          <div class="mini-player-overlay">
            <div class="mini-player-controls">
              <button
                type="button"
                class="icon-btn"
                title="Play / Pause"
                aria-label="Toggle pause"
                onClick={props.onToggleMiniPause}
              >
                {props.snapshot.paused ? <PlayIcon size={16} /> : <PauseIcon size={16} />}
              </button>
              <button
                type="button"
                class="icon-btn"
                title="Return to Full Window"
                aria-label="Expand mini-player"
                onClick={props.onExpandMini}
              >
                <ExpandIcon size={15} />
              </button>
              <button
                type="button"
                class="icon-btn"
                title="Stop & Close"
                aria-label="Close mini-player"
                onClick={props.onCloseMini}
              >
                <CloseIcon size={15} />
              </button>
            </div>
          </div>
        </div>
      </Show>
    </div>
  );
}
