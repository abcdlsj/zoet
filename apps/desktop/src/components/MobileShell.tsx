import type { HubPreviewItem, PluginHubSummary } from "@zoet/plugin-sdk";
import { createSignal, For, Show } from "solid-js";
import { formatTimecode } from "../lib/format";
import {
  DEFAULT_SPEED_OPTIONS,
  DEFAULT_UPSCALE_OPTIONS,
  MOBILE_SEEK_STEP_OPTIONS,
  type AppSettings,
  type DefaultSpeedOption,
  type MobileSeekStepSeconds,
} from "../lib/settingsStore";
import { t } from "../lib/i18n";
import type { ThemePreference } from "../lib/themePreference";
import type { PluginDescriptor, RecentMediaItem, UpscalePreset } from "../lib/types";
import {
  ChevronRightIcon,
  CloseIcon,
  FolderOpenIcon,
  HomeIcon,
  PauseIcon,
  PlayIcon,
  PluginsIcon,
  SettingsIcon,
} from "./Icons";
import { PluginsView } from "./PluginsView";

export const MOBILE_HUB_TAB = "hub";
export const MOBILE_SETTINGS_TAB = "settings";

export interface BackgroundAudioBanner {
  pluginId: string;
  title: string;
  subtitle?: string;
  posterUrl?: string;
  paused: boolean;
}

interface MobileShellProps {
  hidden: boolean;
  plugins: PluginDescriptor[];
  hubSummaries: Record<string, PluginHubSummary>;
  activeTab: string; // MOBILE_HUB_TAB | MOBILE_SETTINGS_TAB | pluginId
  mountedPluginIds: string[];
  busyPluginId: string | null;
  recentItems: RecentMediaItem[];
  backgroundAudio: BackgroundAudioBanner | null;
  settings: AppSettings;
  onSelectTab: (tabId: string) => void;
  onOpenHubItem: (pluginId: string, item: HubPreviewItem, actionOverride?: "open" | "play") => void;
  onRegisterPluginIframe: (pluginId: string, iframe: HTMLIFrameElement) => void;
  onTogglePluginEnabled: (pluginId: string, enabled: boolean) => void;
  onClearPluginData: (pluginId: string) => void;
  onOpenDialog: () => void;
  onOpenRecent: (item: RecentMediaItem) => void;
  onRemoveRecent: (path: string) => void;
  onClearRecent: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onToggleBackgroundPause: () => void;
  onStopBackgroundAudio: () => void;
}

const THEME_OPTIONS: Array<{ value: ThemePreference; label: string }> = [
  { value: "system", label: "System" },
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
];

export function MobileShell(props: MobileShellProps) {
  const [armedClearRecent, setArmedClearRecent] = createSignal(false);

  const enabledPlugins = () => props.plugins.filter((p) => p.enabled);
  const pinnedTabPlugins = () => enabledPlugins().slice(0, 3);
  const activePlugin = () => enabledPlugins().find((p) => p.id === props.activeTab);
  const showBgBanner = () => {
    const bg = props.backgroundAudio;
    return Boolean(bg && props.activeTab !== bg.pluginId);
  };

  function renderPluginGlyph(plugin: PluginDescriptor) {
    return (
      <Show
        when={plugin.sidebarIconSvg}
        fallback={<span class="mobile-plugin-monogram">{plugin.name[0]}</span>}
      >
        {(svg) => <span class="mobile-plugin-svg" innerHTML={svg()} />}
      </Show>
    );
  }

  return (
    <div
      class="mobile-shell"
      classList={{
        "is-hidden": props.hidden,
        "has-bg-banner": showBgBanner(),
        "is-plugin-active": activePlugin() !== undefined,
      }}
    >
      {/* Main scrollable / plugin content stage */}
      <div class="mobile-stage">
        {/* 1. Plugin-First Hub Home */}
        <Show when={props.activeTab === MOBILE_HUB_TAB}>
          <main class="mobile-hub">
            <header class="mobile-hub-header">
              <div class="mobile-hub-brand">
                <h1 class="mobile-hub-title">Zoet</h1>
              </div>
              <button
                type="button"
                class="mobile-header-icon-btn"
                aria-label="Open local video file"
                title="Open local video"
                onClick={props.onOpenDialog}
              >
                <FolderOpenIcon size={19} />
              </button>
            </header>

            <Show
              when={enabledPlugins().length > 0}
              fallback={
                <section class="mobile-hub-empty">
                  <PluginsIcon size={28} />
                  <h2>No active plugins</h2>
                  <p>Enable Emby or Podcasts in Settings to bring your media sources here.</p>
                  <div class="mobile-hub-empty-actions">
                    <button
                      type="button"
                      class="mobile-cta-btn"
                      onClick={() => props.onSelectTab(MOBILE_SETTINGS_TAB)}
                    >
                      Manage Plugins
                    </button>
                    <button
                      type="button"
                      class="mobile-secondary-btn"
                      onClick={props.onOpenDialog}
                    >
                      Open Local Video
                    </button>
                  </div>
                </section>
              }
            >
              <div class="mobile-hub-sections">
                <For each={enabledPlugins()}>
                  {(plugin) => {
                    const summary = () => props.hubSummaries[plugin.id];
                    const items = () => summary()?.items ?? [];
                    const isSquareList = () =>
                      items().length > 0 && items().every((item) => item.aspect === "square");

                    return (
                      <section class="mobile-hub-section">
                        <button
                          type="button"
                          class="mobile-hub-section-head"
                          onClick={() => props.onSelectTab(plugin.id)}
                        >
                          <span class="mobile-hub-plugin-icon" aria-hidden="true">
                            {renderPluginGlyph(plugin)}
                          </span>
                          <span class="mobile-hub-section-copy">
                            <span class="mobile-hub-section-name">{plugin.name}</span>
                            <span class="mobile-hub-section-sub">
                              {summary()?.sectionTitle && items().length > 0
                                ? summary()?.statusText
                                  ? `${summary()!.sectionTitle} · ${summary()!.statusText}`
                                  : summary()!.sectionTitle
                                : summary()?.statusText || plugin.description || "Open plugin"}
                            </span>
                          </span>
                          <span class="mobile-hub-section-open">
                            <span>Open</span>
                            <ChevronRightIcon size={15} />
                          </span>
                        </button>

                        <Show
                          when={items().length > 0}
                          fallback={
                            <button
                              type="button"
                              class="mobile-hub-entry-card"
                              onClick={() => props.onSelectTab(plugin.id)}
                            >
                              <span class="mobile-hub-entry-desc">
                                {plugin.description || `Open ${plugin.name} to browse media.`}
                              </span>
                              <span class="mobile-hub-entry-pill">
                                Launch {plugin.name}
                                <ChevronRightIcon size={14} />
                              </span>
                            </button>
                          }
                        >
                          <Show
                            when={isSquareList()}
                            fallback={
                              <div class="mobile-hub-rail" role="list">
                                <For each={items().slice(0, 8)}>
                                  {(item) => {
                                    const pct = Math.min(
                                      100,
                                      Math.max(0, Math.round((item.progress ?? 0) * 100)),
                                    );
                                    const isPoster = item.aspect === "poster";
                                    return (
                                      <button
                                        type="button"
                                        role="listitem"
                                        class="mobile-hub-card"
                                        classList={{ "is-poster": isPoster }}
                                        onClick={() => props.onOpenHubItem(plugin.id, item)}
                                      >
                                        <div class="mobile-hub-card-art">
                                          <Show
                                            when={item.artworkUrl}
                                            fallback={
                                              <div class="mobile-hub-art-fallback">
                                                {renderPluginGlyph(plugin)}
                                              </div>
                                            }
                                          >
                                            {(src) => (
                                              <img src={src()} alt={item.title} loading="lazy" />
                                            )}
                                          </Show>
                                          <Show when={item.badge}>
                                            {(badge) => (
                                              <span class="mobile-hub-card-badge">{badge()}</span>
                                            )}
                                          </Show>
                                          <Show when={item.actionKind === "play"}>
                                            <span class="mobile-hub-card-play" aria-hidden="true">
                                              <PlayIcon size={15} />
                                            </span>
                                          </Show>
                                          <Show when={pct > 0}>
                                            <div class="mobile-hub-progress-rail">
                                              <div
                                                class="mobile-hub-progress-fill"
                                                style={{ width: `${pct}%` }}
                                              />
                                            </div>
                                          </Show>
                                        </div>
                                        <span class="mobile-hub-card-title">{item.title}</span>
                                        <Show when={item.subtitle}>
                                          {(sub) => (
                                            <span class="mobile-hub-card-sub">{sub()}</span>
                                          )}
                                        </Show>
                                      </button>
                                    );
                                  }}
                                </For>
                              </div>
                            }
                          >
                            <div class="mobile-hub-list" role="list">
                              <For each={items().slice(0, 4)}>
                                {(item) => {
                                  const pct = Math.min(
                                    100,
                                    Math.max(0, Math.round((item.progress ?? 0) * 100)),
                                  );
                                  return (
                                    <div class="mobile-hub-row" role="listitem">
                                      <button
                                        type="button"
                                        class="mobile-hub-row-main"
                                        onClick={() => props.onOpenHubItem(plugin.id, item, "open")}
                                      >
                                        <div class="mobile-hub-row-art">
                                          <Show
                                            when={item.artworkUrl}
                                            fallback={
                                              <div class="mobile-hub-art-fallback">
                                                {renderPluginGlyph(plugin)}
                                              </div>
                                            }
                                          >
                                            {(src) => (
                                              <img src={src()} alt={item.title} loading="lazy" />
                                            )}
                                          </Show>
                                        </div>
                                        <div class="mobile-hub-row-copy">
                                          <span class="mobile-hub-row-title">{item.title}</span>
                                          <span class="mobile-hub-row-sub">
                                            {item.subtitle}
                                            <Show when={item.badge}>
                                              {(b) => <> · {b()}</>}
                                            </Show>
                                          </span>
                                          <Show when={pct > 0}>
                                            <div class="mobile-hub-row-progress">
                                              <div style={{ width: `${pct}%` }} />
                                            </div>
                                          </Show>
                                        </div>
                                      </button>
                                      <button
                                        type="button"
                                        class="mobile-hub-row-play"
                                        aria-label={`Play ${item.title}`}
                                        onClick={() => props.onOpenHubItem(plugin.id, item, "play")}
                                      >
                                        <PlayIcon size={15} />
                                      </button>
                                    </div>
                                  );
                                }}
                              </For>
                            </div>
                          </Show>
                        </Show>
                      </section>
                    );
                  }}
                </For>
              </div>
            </Show>

            {/* Secondary local recent section — shown only when user has opened local files */}
            <Show when={props.recentItems.length > 0}>
              <section class="mobile-hub-section mobile-hub-recent">
                <div class="mobile-hub-section-head is-static">
                  <span class="mobile-hub-section-copy">
                    <span class="mobile-hub-section-name">Local Videos</span>
                  </span>
                  <button
                    type="button"
                    class="mobile-text-btn"
                    onClick={() => {
                      if (armedClearRecent()) {
                        setArmedClearRecent(false);
                        props.onClearRecent();
                      } else {
                        setArmedClearRecent(true);
                        setTimeout(() => setArmedClearRecent(false), 3000);
                      }
                    }}
                  >
                    {armedClearRecent() ? "Tap to clear" : "Clear"}
                  </button>
                </div>
                <div class="mobile-hub-rail">
                  <For each={props.recentItems.slice(0, 6)}>
                    {(item) => {
                      const pct =
                        item.duration > 0
                          ? Math.min(100, Math.round((item.lastPosition / item.duration) * 100))
                          : 0;
                      return (
                        <button
                          type="button"
                          class="mobile-hub-card"
                          onClick={() => props.onOpenRecent(item)}
                        >
                          <div class="mobile-hub-card-art">
                            <div class="mobile-hub-art-fallback">
                              <PlayIcon size={20} />
                            </div>
                            <Show when={pct > 0}>
                              <div class="mobile-hub-progress-rail">
                                <div
                                  class="mobile-hub-progress-fill"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </Show>
                          </div>
                          <span class="mobile-hub-card-title">{item.title}</span>
                          <span class="mobile-hub-card-sub tabular-nums">
                            {item.duration > 0
                              ? `${formatTimecode(item.lastPosition)} / ${formatTimecode(item.duration)}`
                              : "Local file"}
                          </span>
                        </button>
                      );
                    }}
                  </For>
                </div>
              </section>
            </Show>
          </main>
        </Show>

        {/* 2. Single-Page iOS Settings & Plugin Management */}
        <Show when={props.activeTab === MOBILE_SETTINGS_TAB}>
          <main class="mobile-settings">
            <header class="mobile-hub-header">
              <h1 class="mobile-hub-title">Settings</h1>
            </header>

            <section class="mobile-settings-group">
              <h2 class="mobile-settings-label">Startup</h2>
              <div class="mobile-settings-card">
                <div class="mobile-setting-row">
                  <span>Open on Launch</span>
                  <select
                    class="mobile-select"
                    value={props.settings.mobileLaunchTarget}
                    onChange={(e) =>
                      props.onUpdateSettings({ mobileLaunchTarget: e.currentTarget.value })
                    }
                  >
                    <option value="hub">Plugin Hub</option>
                    <option value="last">Last Visited</option>
                    <For each={enabledPlugins()}>
                      {(p) => <option value={p.id}>{p.name}</option>}
                    </For>
                  </select>
                </div>
              </div>
            </section>

            <section class="mobile-settings-group">
              <h2 class="mobile-settings-label">Playback & Gestures</h2>
              <div class="mobile-settings-card">
                <div class="mobile-setting-row">
                  <span>Double-Tap Seek</span>
                  <div class="mobile-seg">
                    <For each={MOBILE_SEEK_STEP_OPTIONS}>
                      {(sec: MobileSeekStepSeconds) => (
                        <button
                          type="button"
                          class="mobile-seg-btn tabular-nums"
                          classList={{ "is-selected": props.settings.mobileSeekStepSeconds === sec }}
                          onClick={() => props.onUpdateSettings({ mobileSeekStepSeconds: sec })}
                        >
                          {sec}s
                        </button>
                      )}
                    </For>
                  </div>
                </div>

                <div class="mobile-setting-row">
                  <span>Default Speed</span>
                  <div class="mobile-seg">
                    <For each={DEFAULT_SPEED_OPTIONS}>
                      {(spd: DefaultSpeedOption) => (
                        <button
                          type="button"
                          class="mobile-seg-btn tabular-nums"
                          classList={{ "is-selected": props.settings.defaultSpeed === spd }}
                          onClick={() => props.onUpdateSettings({ defaultSpeed: spd })}
                        >
                          {spd}x
                        </button>
                      )}
                    </For>
                  </div>
                </div>

                <div class="mobile-setting-row">
                  <span>{t("settings.defaultUpscale")}</span>
                  <div class="mobile-seg">
                    <For each={DEFAULT_UPSCALE_OPTIONS}>
                      {(preset: UpscalePreset) => {
                        const label = () => {
                          switch (preset) {
                            case "off":
                              return t("common.off");
                            case "animeClean":
                              return t("settings.upscaleCleanShort");
                            case "animeDenoise":
                              return t("settings.upscaleDenoiseShort");
                            case "cinemaSharp":
                              return t("settings.upscaleCinemaShort");
                          }
                        };
                        return (
                          <button
                            type="button"
                            class="mobile-seg-btn"
                            classList={{ "is-selected": props.settings.defaultUpscale === preset }}
                            onClick={() => props.onUpdateSettings({ defaultUpscale: preset })}
                          >
                            {label()}
                          </button>
                        );
                      }}
                    </For>
                  </div>
                </div>

                <div class="mobile-setting-row">
                  <span>Auto-Landscape for Video</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={props.settings.mobileAutoLandscape}
                    class="switch"
                    classList={{ "is-on": props.settings.mobileAutoLandscape }}
                    onClick={() =>
                      props.onUpdateSettings({
                        mobileAutoLandscape: !props.settings.mobileAutoLandscape,
                      })
                    }
                  >
                    <span class="switch-thumb" />
                  </button>
                </div>

                <div class="mobile-setting-row">
                  <span>Appearance</span>
                  <div class="mobile-seg">
                    <For each={THEME_OPTIONS}>
                      {(opt) => (
                        <button
                          type="button"
                          class="mobile-seg-btn"
                          classList={{ "is-selected": props.settings.theme === opt.value }}
                          onClick={() => props.onUpdateSettings({ theme: opt.value })}
                        >
                          {opt.label}
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              </div>
            </section>

            <section class="mobile-settings-group">
              <h2 class="mobile-settings-label">Local Media</h2>
              <div class="mobile-settings-card">
                <button
                  type="button"
                  class="mobile-setting-action"
                  onClick={props.onOpenDialog}
                >
                  <FolderOpenIcon size={17} />
                  <span>Open Video from Files…</span>
                  <ChevronRightIcon size={15} />
                </button>
              </div>
            </section>

            <section class="mobile-settings-group">
              <h2 class="mobile-settings-label">Plugins</h2>
              <div class="mobile-plugins-embed">
                <PluginsView
                  plugins={props.plugins}
                  busyPluginId={props.busyPluginId}
                  onOpen={props.onSelectTab}
                  onToggleEnabled={props.onTogglePluginEnabled}
                  onClearData={props.onClearPluginData}
                />
              </div>
            </section>
          </main>
        </Show>

        {/* 3. Persistent Sandboxed Plugin Iframes (kept warm for instant switching & Hub summaries) */}
        <For each={enabledPlugins()}>
          {(plugin) => (
            <Show when={props.mountedPluginIds.includes(plugin.id)}>
              <div
                class="mobile-plugin-viewport"
                style={{ display: props.activeTab === plugin.id ? "flex" : "none" }}
              >
                <iframe
                  class="plugin-iframe"
                  src={plugin.entryUrl}
                  title={plugin.name}
                  sandbox="allow-scripts allow-forms"
                  ref={(el) => props.onRegisterPluginIframe(plugin.id, el)}
                  onLoad={(e) => props.onRegisterPluginIframe(plugin.id, e.currentTarget)}
                />
              </div>
            </Show>
          )}
        </For>
      </div>

      {/* Cross-tab floating Background Audio bar (e.g. Podcasts playing while browsing Emby) */}
      <Show when={showBgBanner() ? props.backgroundAudio : null}>
        {(bg) => (
          <div class="mobile-bg-audio-bar">
            <button
              type="button"
              class="mobile-bg-audio-main"
              onClick={() => props.onSelectTab(bg().pluginId)}
            >
              <Show when={bg().posterUrl}>
                {(src) => <img class="mobile-bg-audio-art" src={src()} alt="" />}
              </Show>
              <span class="mobile-bg-audio-copy">
                <span class="mobile-bg-audio-title">{bg().title}</span>
                <Show when={bg().subtitle}>
                  {(sub) => <span class="mobile-bg-audio-sub">{sub()}</span>}
                </Show>
              </span>
            </button>
            <button
              type="button"
              class="mobile-bg-audio-btn"
              aria-label={bg().paused ? "Play" : "Pause"}
              onClick={props.onToggleBackgroundPause}
            >
              {bg().paused ? <PlayIcon size={17} /> : <PauseIcon size={17} />}
            </button>
            <button
              type="button"
              class="mobile-bg-audio-btn"
              aria-label="Stop audio"
              onClick={props.onStopBackgroundAudio}
            >
              <CloseIcon size={16} />
            </button>
          </div>
        )}
      </Show>

      {/* Floating Bottom Tab Bar (Plugin-First Navigation) */}
      <nav class="mobile-tab-bar-wrap" aria-label="Primary navigation">
        <div class="mobile-tab-bar">
          <button
            type="button"
            class="mobile-tab-item"
            classList={{ "is-active": props.activeTab === MOBILE_HUB_TAB }}
            onClick={() => props.onSelectTab(MOBILE_HUB_TAB)}
          >
            <HomeIcon size={20} />
            <span>Hub</span>
          </button>

          <For each={pinnedTabPlugins()}>
            {(plugin) => (
              <button
                type="button"
                class="mobile-tab-item"
                classList={{ "is-active": props.activeTab === plugin.id }}
                onClick={() => props.onSelectTab(plugin.id)}
              >
                <span class="mobile-tab-plugin-icon" aria-hidden="true">
                  {renderPluginGlyph(plugin)}
                </span>
                <span>{plugin.sidebarLabel || plugin.name}</span>
              </button>
            )}
          </For>

          <button
            type="button"
            class="mobile-tab-item"
            classList={{ "is-active": props.activeTab === MOBILE_SETTINGS_TAB }}
            onClick={() => props.onSelectTab(MOBILE_SETTINGS_TAB)}
          >
            <SettingsIcon size={20} />
            <span>Settings</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
