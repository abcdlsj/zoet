import { createEffect, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import * as ipc from "../lib/ipc";
import { clearRecentMedia } from "../lib/recentStore";
import {
  applyWindowOpacity,
  DEFAULT_APP_SETTINGS,
  DEFAULT_SPEED_OPTIONS,
  DEFAULT_UPSCALE_OPTIONS,
  HUD_AUTO_HIDE_OPTIONS,
  loadAppSettings,
  MAX_WINDOW_OPACITY,
  MIN_WINDOW_OPACITY,
  normalizeAppSettings,
  saveAppSettings,
  SEEK_STEP_OPTIONS,
  SETTINGS_STORAGE_KEY,
  TEMP_SPEED_OPTIONS,
  type AppSettings,
  type HudAutoHideMs,
} from "../lib/settingsStore";
import { THEME_PREFERENCES, type ThemePreference } from "../lib/themePreference";
import type { UpscalePreset } from "../lib/types";
import { CloseIcon } from "./Icons";

type SettingsTab = "general" | "shortcuts";

const THEME_LABELS: Record<ThemePreference, string> = {
  system: "System",
  light: "Light",
  dark: "Dark",
};

const HUD_HIDE_LABELS: Record<HudAutoHideMs, string> = {
  1500: "1.5s",
  2000: "2.0s",
  3000: "3.0s",
  0: "Never",
};

const UPSCALE_LABELS: Record<UpscalePreset, string> = {
  off: "Off",
  animeClean: "Clear Lines",
  animeDenoise: "Denoise",
  cinemaSharp: "Cinema",
};

interface ShortcutDocGroup {
  title: string;
  items: Array<{ action: string; keys: string }>;
}

function buildShortcutGroups(isMac: boolean): ShortcutDocGroup[] {
  const mod = isMac ? "⌘" : "Ctrl+";
  const shift = isMac ? "⇧" : "Shift+";
  const back = isMac ? "⌫" : "Backspace";
  return [
    {
      title: "Global",
      items: [
        { action: "Command Palette", keys: `${mod}K` },
        { action: "Open Local Video", keys: `${mod}O` },
        { action: "Open Stream URL", keys: `${mod}U` },
        { action: "Settings", keys: `${mod},` },
        { action: "Float on Top", keys: `${mod}${shift}P` },
      ],
    },
    {
      title: "Playback & Navigation",
      items: [
        { action: "Play / Pause", keys: "Space" },
        { action: "Seek Backward / Forward", keys: "← / →" },
        { action: "Fine Seek (±1s)", keys: `${shift}← / ${shift}→` },
        { action: "Temporary Fast-Forward", keys: "Hold →" },
        { action: "Jump to 0% – 90%", keys: "0 – 9" },
        { action: "Previous / Next Frame", keys: ", / ." },
        { action: "Slower / Faster (±0.25x)", keys: "[ / ]" },
        { action: "Reset Speed to 1.0x", keys: back },
        { action: "Skip Intro / Credits", keys: "Tab" },
      ],
    },
    {
      title: "Audio, Subtitles & View",
      items: [
        { action: "Volume Up / Down", keys: "↑ / ↓" },
        { action: "Mute / Unmute", keys: "M" },
        { action: "Cycle Audio Track", keys: "A" },
        { action: "Cycle Subtitle Track", keys: `J / ${shift}J` },
        { action: "Show / Hide Subtitles", keys: "V" },
        { action: "Subtitle Timing (±0.1s)", keys: "Z / X" },
        { action: "Window Size (50% / 100% / 200%)", keys: `${mod}1 / 2 / 3` },
        { action: "Fullscreen", keys: isMac ? "F" : "F / F11" },
        { action: "Take Screenshot", keys: "S" },
        { action: "Stats for Nerds", keys: "I" },
        { action: "Minimize to Mini-Player / Close Overlay", keys: "Esc" },
      ],
    },
  ];
}

/**
 * Dedicated Settings Window (`index.html?window=settings`).
 * Changes persist to localStorage and broadcast live to the main window via Tauri events.
 */
export function SettingsWindow() {
  const [os, setOs] = createSignal("macos");
  const [tab, setTab] = createSignal<SettingsTab>("general");
  const [settings, setSettings] = createSignal<AppSettings>(loadAppSettings());
  const [armedClearHistory, setArmedClearHistory] = createSignal(false);
  const [clearedNotice, setClearedNotice] = createSignal(false);
  const [armedReset, setArmedReset] = createSignal(false);
  const [resetNotice, setResetNotice] = createSignal(false);
  let clearArmTimer: ReturnType<typeof setTimeout> | undefined;
  let clearedTimer: ReturnType<typeof setTimeout> | undefined;
  let resetTimer: ReturnType<typeof setTimeout> | undefined;
  let resetNoticeTimer: ReturnType<typeof setTimeout> | undefined;

  createEffect(() => {
    applyWindowOpacity(settings().windowOpacity);
  });

  function applyUpdate(patch: Partial<AppSettings>) {
    const prev = settings();
    const next = saveAppSettings({ ...prev, ...patch });
    setSettings(next);
    if (next.theme !== prev.theme) {
      void ipc.setWindowTheme(next.theme);
    }
    if (next.autoFitWindow !== prev.autoFitWindow) {
      void ipc.setAutoFitWindow(next.autoFitWindow);
    }
    void ipc.broadcastSettings(next);
  }

  function handleClearHistory() {
    if (clearArmTimer) clearTimeout(clearArmTimer);
    if (armedClearHistory()) {
      setArmedClearHistory(false);
      clearRecentMedia();
      void ipc.broadcastSettings({ ...settings() });
      setClearedNotice(true);
      if (clearedTimer) clearTimeout(clearedTimer);
      clearedTimer = setTimeout(() => setClearedNotice(false), 1800);
      return;
    }
    setArmedClearHistory(true);
    clearArmTimer = setTimeout(() => setArmedClearHistory(false), 3000);
  }

  function handleResetDefaults() {
    if (resetTimer) clearTimeout(resetTimer);
    if (armedReset()) {
      setArmedReset(false);
      applyUpdate(DEFAULT_APP_SETTINGS);
      setResetNotice(true);
      if (resetNoticeTimer) clearTimeout(resetNoticeTimer);
      resetNoticeTimer = setTimeout(() => setResetNotice(false), 1800);
      return;
    }
    setArmedReset(true);
    resetTimer = setTimeout(() => setArmedReset(false), 3000);
  }

  onMount(() => {
    void (async () => {
      const info = await ipc.getPlatformInfo();
      setOs(info.os);
      document.documentElement.dataset.glass = info.glassMaterial;
      await ipc.setWindowTheme(settings().theme);
    })();

    const onStorage = (e: StorageEvent) => {
      if (e.key === SETTINGS_STORAGE_KEY && e.newValue) {
        try {
          setSettings(normalizeAppSettings(JSON.parse(e.newValue)));
        } catch {
          // Ignore malformed storage entries.
        }
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key === "1") {
        e.preventDefault();
        setTab("general");
        return;
      }
      if (mod && e.key === "2") {
        e.preventDefault();
        setTab("shortcuts");
        return;
      }
      if (e.key === "Escape" || (mod && e.key.toLowerCase() === "w")) {
        e.preventDefault();
        void ipc.closeWindow();
      }
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("keydown", onKeyDown);

    let unlisten: (() => void) | undefined;
    let disposed = false;
    void ipc.listenSettingsChanged((incoming) => {
      setSettings(normalizeAppSettings(incoming));
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });

    onCleanup(() => {
      disposed = true;
      unlisten?.();
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("keydown", onKeyDown);
      if (clearArmTimer) clearTimeout(clearArmTimer);
      if (clearedTimer) clearTimeout(clearedTimer);
      if (resetTimer) clearTimeout(resetTimer);
      if (resetNoticeTimer) clearTimeout(resetNoticeTimer);
    });
  });

  const isMac = () => os() === "macos";
  const modKey = () => (isMac() ? "⌘" : "Ctrl+");
  const opacityPct = () =>
    ((settings().windowOpacity - MIN_WINDOW_OPACITY) /
      (MAX_WINDOW_OPACITY - MIN_WINDOW_OPACITY)) *
    100;

  return (
    <div class="app-shell settings-window-shell">
      <header
        class="settings-window-bar"
        classList={{ "is-macos": isMac() }}
        onMouseDown={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          void ipc.startWindowDragging();
        }}
      >
        <span class="settings-window-title">Settings</span>
        <div class="segmented settings-nav-tabs" role="tablist" aria-label="Settings sections">
          <button
            type="button"
            role="tab"
            aria-selected={tab() === "general"}
            class="segmented-item"
            classList={{ "is-active": tab() === "general" }}
            title={`General (${modKey()}1)`}
            onClick={() => setTab("general")}
          >
            General
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab() === "shortcuts"}
            class="segmented-item"
            classList={{ "is-active": tab() === "shortcuts" }}
            title={`Shortcuts (${modKey()}2)`}
            onClick={() => setTab("shortcuts")}
          >
            Shortcuts
          </button>
        </div>
        <Show when={!isMac()}>
          <button
            type="button"
            class="icon-btn browse-settings-btn win-ctrl-btn win-close-btn"
            title="Close"
            aria-label="Close settings"
            onClick={() => void ipc.closeWindow()}
          >
            <CloseIcon size={14} />
          </button>
        </Show>
      </header>

      <main class="settings-window-body">
        <Show
          when={tab() === "general"}
          fallback={
            <div class="shortcuts-reference">
              <For each={buildShortcutGroups(isMac())}>
                {(group) => (
                  <section class="settings-group">
                    <h2 class="settings-group-title">{group.title}</h2>
                    <div class="settings-card">
                      <For each={group.items}>
                        {(item) => (
                          <div class="settings-item shortcut-ref-row">
                            <span class="settings-item-label">{item.action}</span>
                            <kbd class="shortcut-keycap tabular-nums">{item.keys}</kbd>
                          </div>
                        )}
                      </For>
                    </div>
                  </section>
                )}
              </For>
              <footer class="settings-footer">
                <span class="settings-footer-note">
                  Tip: Press {modKey()}K anywhere to search and run any command.
                </span>
              </footer>
            </div>
          }
        >
          <section class="settings-group">
            <h2 class="settings-group-title">Appearance</h2>
            <div class="settings-card">
              <div class="settings-item">
                <div class="settings-item-copy">
                  <span class="settings-item-label">Theme</span>
                  <span class="settings-item-desc">Choose light, dark, or match your system appearance.</span>
                </div>
                <div class="segmented" role="radiogroup" aria-label="Theme">
                  <For each={THEME_PREFERENCES}>
                    {(pref) => (
                      <button
                        type="button"
                        class="segmented-item"
                        classList={{ "is-active": settings().theme === pref }}
                        role="radio"
                        aria-checked={settings().theme === pref}
                        onClick={() => applyUpdate({ theme: pref })}
                      >
                        {THEME_LABELS[pref]}
                      </button>
                    )}
                  </For>
                </div>
              </div>

              <div class="settings-item">
                <div class="settings-item-copy">
                  <span class="settings-item-label">Window Opacity</span>
                  <span class="settings-item-desc">
                    Adjust background translucency. Set to 100% for a solid window.
                  </span>
                </div>
                <div class="settings-slider-group">
                  <input
                    type="range"
                    class="settings-slider"
                    min={MIN_WINDOW_OPACITY}
                    max={MAX_WINDOW_OPACITY}
                    step={1}
                    value={settings().windowOpacity}
                    style={{
                      background: `linear-gradient(to right, var(--browse-accent) ${opacityPct()}%, var(--browse-surface-hover) ${opacityPct()}%)`,
                    }}
                    aria-label="Window opacity"
                    aria-valuetext={`${settings().windowOpacity}%`}
                    onInput={(e) => applyUpdate({ windowOpacity: Number(e.currentTarget.value) })}
                  />
                  <span class="settings-slider-value tabular-nums">{settings().windowOpacity}%</span>
                </div>
              </div>

              <div class="settings-item">
                <div class="settings-item-copy">
                  <span class="settings-item-label">Auto-Hide Controls</span>
                  <span class="settings-item-desc">
                    Hide controls and cursor after inactivity during playback.
                  </span>
                </div>
                <div class="segmented tabular-nums" role="radiogroup" aria-label="Auto-hide controls">
                  <For each={HUD_AUTO_HIDE_OPTIONS}>
                    {(ms) => (
                      <button
                        type="button"
                        class="segmented-item"
                        classList={{ "is-active": settings().hudAutoHideMs === ms }}
                        role="radio"
                        aria-checked={settings().hudAutoHideMs === ms}
                        onClick={() => applyUpdate({ hudAutoHideMs: ms })}
                      >
                        {HUD_HIDE_LABELS[ms]}
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </div>
          </section>

          <section class="settings-group">
            <h2 class="settings-group-title">Playback</h2>
            <div class="settings-card">
              <div class="settings-item">
                <div class="settings-item-copy">
                  <span class="settings-item-label">Seek Step</span>
                  <span class="settings-item-desc">
                    Skip duration for ← / → keys and seek buttons.
                  </span>
                </div>
                <div class="segmented tabular-nums" role="radiogroup" aria-label="Seek step">
                  <For each={SEEK_STEP_OPTIONS}>
                    {(sec) => (
                      <button
                        type="button"
                        class="segmented-item"
                        classList={{ "is-active": settings().seekStepSeconds === sec }}
                        role="radio"
                        aria-checked={settings().seekStepSeconds === sec}
                        onClick={() => applyUpdate({ seekStepSeconds: sec })}
                      >
                        {sec}s
                      </button>
                    )}
                  </For>
                </div>
              </div>

              <div class="settings-item">
                <div class="settings-item-copy">
                  <span class="settings-item-label">Default Speed</span>
                  <span class="settings-item-desc">
                    Initial playback speed when opening a local video.
                  </span>
                </div>
                <div class="segmented tabular-nums" role="radiogroup" aria-label="Default speed">
                  <For each={DEFAULT_SPEED_OPTIONS}>
                    {(spd) => (
                      <button
                        type="button"
                        class="segmented-item"
                        classList={{ "is-active": settings().defaultSpeed === spd }}
                        role="radio"
                        aria-checked={settings().defaultSpeed === spd}
                        onClick={() => applyUpdate({ defaultSpeed: spd })}
                      >
                        {spd === 1 || spd === 2 ? `${spd}.0x` : `${spd}x`}
                      </button>
                    )}
                  </For>
                </div>
              </div>

              <div class="settings-item">
                <div class="settings-item-copy">
                  <span class="settings-item-label">Hold → Fast-Forward</span>
                  <span class="settings-item-desc">
                    Temporary speed while holding → during playback.
                  </span>
                </div>
                <div class="segmented tabular-nums" role="radiogroup" aria-label="Fast-forward hold speed">
                  <For each={TEMP_SPEED_OPTIONS}>
                    {(spd) => (
                      <button
                        type="button"
                        class="segmented-item"
                        classList={{ "is-active": settings().tempFastForwardSpeed === spd }}
                        role="radio"
                        aria-checked={settings().tempFastForwardSpeed === spd}
                        onClick={() => applyUpdate({ tempFastForwardSpeed: spd })}
                      >
                        {Number.isInteger(spd) ? `${spd}.0x` : `${spd}x`}
                      </button>
                    )}
                  </For>
                </div>
              </div>

              <div class="settings-item">
                <div class="settings-item-copy">
                  <span class="settings-item-label">Remember Recent Files</span>
                  <span class="settings-item-desc">Save local playback history and resume timestamps.</span>
                </div>
                <div class="settings-item-actions">
                  <button
                    type="button"
                    class="ghost-btn"
                    classList={{ "is-danger": armedClearHistory() }}
                    onClick={handleClearHistory}
                  >
                    {clearedNotice()
                      ? "Cleared"
                      : armedClearHistory()
                        ? "Click again to clear"
                        : "Clear History"}
                  </button>
                  <button
                    type="button"
                    class="switch"
                    classList={{ "is-on": settings().rememberRecent }}
                    role="switch"
                    aria-checked={settings().rememberRecent}
                    aria-label="Remember recent files"
                    onClick={() => applyUpdate({ rememberRecent: !settings().rememberRecent })}
                  >
                    <span class="switch-thumb" />
                  </button>
                </div>
              </div>
            </div>
          </section>

          <section class="settings-group">
            <h2 class="settings-group-title">Video &amp; Window</h2>
            <div class="settings-card">
              <div class="settings-item">
                <div class="settings-item-copy">
                  <span class="settings-item-label">Default Super-Resolution</span>
                  <span class="settings-item-desc">
                    Shader preset applied automatically when playback starts.
                  </span>
                </div>
                <div class="segmented" role="radiogroup" aria-label="Default super-resolution">
                  <For each={DEFAULT_UPSCALE_OPTIONS}>
                    {(preset) => (
                      <button
                        type="button"
                        class="segmented-item"
                        classList={{ "is-active": settings().defaultUpscale === preset }}
                        role="radio"
                        aria-checked={settings().defaultUpscale === preset}
                        onClick={() => applyUpdate({ defaultUpscale: preset })}
                      >
                        {UPSCALE_LABELS[preset]}
                      </button>
                    )}
                  </For>
                </div>
              </div>

              <div class="settings-item">
                <div class="settings-item-copy">
                  <span class="settings-item-label">Auto-Fit Window to Video</span>
                  <span class="settings-item-desc">Resize the window to match video aspect ratio on load.</span>
                </div>
                <button
                  type="button"
                  class="switch"
                  classList={{ "is-on": settings().autoFitWindow }}
                  role="switch"
                  aria-checked={settings().autoFitWindow}
                  aria-label="Auto-fit window to video"
                  onClick={() => applyUpdate({ autoFitWindow: !settings().autoFitWindow })}
                >
                  <span class="switch-thumb" />
                </button>
              </div>
            </div>
          </section>

          <footer class="settings-footer">
            <span class="settings-footer-note">
              {resetNotice() ? "All settings restored to defaults." : "Changes apply immediately across Zoet."}
            </span>
            <button
              type="button"
              class="ghost-btn"
              classList={{ "is-danger": armedReset() }}
              onClick={handleResetDefaults}
            >
              {resetNotice()
                ? "Defaults Restored"
                : armedReset()
                  ? "Click again to reset"
                  : "Reset Defaults"}
            </button>
          </footer>
        </Show>
      </main>
    </div>
  );
}
