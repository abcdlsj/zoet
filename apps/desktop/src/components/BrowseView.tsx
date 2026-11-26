import { createSignal, For, Show } from "solid-js";
import { formatTimecode } from "../lib/format";
import { THEME_PREFERENCES, type ThemePreference } from "../lib/themePreference";
import type {
  PlaybackSnapshot,
  PluginDescriptor,
  RecentMediaItem,
  ViewportRect,
} from "../lib/types";
import {
  CloseIcon,
  ExpandIcon,
  FolderOpenIcon,
  HomeIcon,
  PauseIcon,
  PlayIcon,
  SettingsIcon,
} from "./Icons";

const THEME_LABELS: Record<ThemePreference, string> = {
  system: "System",
  light: "Light",
  dark: "Dark",
};

export interface ThumbnailEntry {
  status: "loading" | "ready" | "error";
  url?: string;
}

interface BrowseViewProps {
  os: string;
  hidden: boolean;
  plugins: PluginDescriptor[];
  activeTab: string; // "local" or plugin.id
  mountedPluginIds: string[];
  recentItems: RecentMediaItem[];
  thumbnails: Record<string, ThumbnailEntry>;
  dragOver: boolean;
  miniActive: boolean;
  miniRect: ViewportRect;
  snapshot: PlaybackSnapshot;
  themePreference: ThemePreference;
  onChangeTheme: (pref: ThemePreference) => void;
  onSelectTab: (tabId: string) => void;
  onRegisterPluginIframe: (pluginId: string, iframe: HTMLIFrameElement) => void;
  onOpenDialog: () => void;
  onOpenRecent: (item: RecentMediaItem) => void;
  onExpandMini: () => void;
  onToggleMiniPause: () => void;
  onCloseMini: () => void;
  onStartDrag: () => void;
}

/**
 * Browse & Workbench Mode (`docs/DESIGN.md` §6.3).
 * - Displays the 56px minimalist left navigation rail when third-party plugins are installed,
 *   and degrades gracefully without the rail when zero plugins are present.
 * - Keeps visited plugin iframes mounted (hidden via CSS) across Play Mode transitions so
 *   returning restores scroll position with zero network reload.
 */
export function BrowseView(props: BrowseViewProps) {
  const hasPlugins = () => props.plugins.length > 0;
  const [settingsOpen, setSettingsOpen] = createSignal(false);

  return (
    <div
      class="browse-root"
      classList={{
        "is-drag-over": props.dragOver,
        "is-hidden": props.hidden,
      }}
    >
      <div
        class="browse-drag-strip"
        classList={{ "is-macos": props.os === "macos" }}
        onMouseDown={(e) => {
          if ((e.target as HTMLElement).closest("button, .settings-popover, .settings-scrim")) {
            return;
          }
          props.onStartDrag();
        }}
      >
        <span class="browse-brand">Zoet</span>
        <div class="browse-strip-actions">
          <button
            type="button"
            class="icon-btn browse-settings-btn"
            classList={{ "is-active": settingsOpen() }}
            title="Settings"
            aria-label="Settings"
            aria-expanded={settingsOpen()}
            onClick={() => setSettingsOpen((open) => !open)}
          >
            <SettingsIcon size={16} />
          </button>
          <Show when={settingsOpen()}>
            <div class="settings-scrim" onClick={() => setSettingsOpen(false)} />
            <div class="settings-popover" role="dialog" aria-label="Settings">
              <div class="settings-row">
                <span class="settings-label">Appearance</span>
                <div class="segmented" role="radiogroup" aria-label="Appearance">
                  <For each={THEME_PREFERENCES}>
                    {(pref) => (
                      <button
                        type="button"
                        class="segmented-item"
                        classList={{ "is-active": props.themePreference === pref }}
                        role="radio"
                        aria-checked={props.themePreference === pref}
                        onClick={() => props.onChangeTheme(pref)}
                      >
                        {THEME_LABELS[pref]}
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </div>
          </Show>
        </div>
      </div>

      <div class="browse-body">
        <Show when={hasPlugins()}>
          <nav class="nav-rail" aria-label="Media sources">
            <button
              type="button"
              class="nav-rail-item"
              classList={{ "is-active": props.activeTab === "local" }}
              title="Local & Recent"
              aria-label="Local and recent files"
              onClick={() => props.onSelectTab("local")}
            >
              <HomeIcon size={19} />
            </button>

            <div class="nav-rail-divider" />

            <For each={props.plugins}>
              {(plugin) => (
                <button
                  type="button"
                  class="nav-rail-item"
                  classList={{ "is-active": props.activeTab === plugin.id }}
                  title={plugin.sidebarLabel}
                  aria-label={plugin.sidebarLabel}
                  onClick={() => props.onSelectTab(plugin.id)}
                >
                  <Show
                    when={plugin.sidebarIconSvg}
                    fallback={<span class="nav-rail-monogram">{plugin.sidebarLabel[0]}</span>}
                  >
                    {(svg) => <span class="nav-rail-svg" innerHTML={svg()} />}
                  </Show>
                </button>
              )}
            </For>
          </nav>
        </Show>

        <div class="browse-content">
          {/* Built-in Local / Recent View */}
          <main
            class="browse-stage"
            style={{ display: props.activeTab === "local" ? "flex" : "none" }}
          >
            <section class="welcome-card">
              <div class="welcome-copy">
                <h1 class="welcome-title">Drop a video to play</h1>
                <p class="welcome-subtitle">
                  Hardware-accelerated playback via libmpv (vo=gpu-next) with real-time 4K GPU
                  super-resolution and sandboxed media plugins.
                </p>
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
                <h2 class="section-heading">Recently Played</h2>
                <div class="recent-grid">
                  <For each={props.recentItems}>
                    {(item) => {
                      const pct =
                        item.duration > 0
                          ? Math.min(100, Math.max(0, (item.lastPosition / item.duration) * 100))
                          : 0;
                      const thumb = () => props.thumbnails[item.path];
                      return (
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
                      );
                    }}
                  </For>
                </div>
              </section>
            </Show>
          </main>

          {/* Persistent Sandboxed Plugin Iframes (kept mounted across Play Mode transitions) */}
          <For each={props.plugins}>
            {(plugin) => (
              <Show when={props.mountedPluginIds.includes(plugin.id)}>
                <iframe
                  class="plugin-iframe"
                  style={{ display: props.activeTab === plugin.id ? "block" : "none" }}
                  src={plugin.entryUrl}
                  title={plugin.name}
                  sandbox="allow-scripts allow-forms"
                  onLoad={(e) => props.onRegisterPluginIframe(plugin.id, e.currentTarget)}
                />
              </Show>
            )}
          </For>
        </div>
      </div>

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
      </Show>
    </div>
  );
}
