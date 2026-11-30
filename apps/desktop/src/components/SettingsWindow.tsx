import { createEffect, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import {
  applyLanguagePreference,
  LANGUAGE_PREFERENCES,
  LOCALE_NATIVE_LABELS,
  t,
  type LanguagePreference,
} from "../lib/i18n";
import * as ipc from "../lib/ipc";
import type { DefaultMediaHandlerStatus } from "../lib/ipc";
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
import {
  applyThemePreference,
  THEME_PREFERENCES,
  type ThemePreference,
} from "../lib/themePreference";
import { INITIAL_UPDATE_STATUS, type UpdateStatus, type UpscalePreset } from "../lib/types";
import { CheckIcon, CloseIcon } from "./Icons";

type SettingsTab = "general" | "shortcuts";

function themeLabel(pref: ThemePreference): string {
  switch (pref) {
    case "system":
      return t("settings.themeSystem");
    case "light":
      return t("settings.themeLight");
    case "dark":
      return t("settings.themeDark");
  }
}

function languageLabel(pref: LanguagePreference): string {
  if (pref === "system") return t("settings.languageSystem");
  return LOCALE_NATIVE_LABELS[pref];
}

function hudHideLabel(ms: HudAutoHideMs): string {
  if (ms === 0) return t("settings.autoHideNever");
  return `${(ms / 1000).toFixed(1).replace(/\.0$/, "")}s`;
}

function upscaleShortLabel(preset: UpscalePreset): string {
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
}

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
      title: t("shortcuts.groupGlobal"),
      items: [
        { action: t("shortcuts.commandPalette"), keys: `${mod}K` },
        { action: t("shortcuts.openLocal"), keys: `${mod}O` },
        { action: t("shortcuts.openUrl"), keys: `${mod}U` },
        { action: t("shortcuts.settings"), keys: `${mod},` },
        { action: t("shortcuts.floatOnTop"), keys: `${mod}${shift}P` },
      ],
    },
    {
      title: t("shortcuts.groupPlayback"),
      items: [
        { action: t("shortcuts.playPause"), keys: "Space" },
        { action: t("shortcuts.seek"), keys: "← / →" },
        { action: t("shortcuts.fineSeek"), keys: `${shift}← / ${shift}→` },
        { action: t("shortcuts.tempFastForward"), keys: t("shortcuts.holdRight") },
        { action: t("shortcuts.jumpPercent"), keys: "0 – 9" },
        { action: t("shortcuts.frameStep"), keys: ", / ." },
        { action: t("shortcuts.speedAdjust"), keys: "[ / ]" },
        { action: t("shortcuts.resetSpeed"), keys: back },
        { action: t("shortcuts.skipMarker"), keys: "Tab" },
      ],
    },
    {
      title: t("shortcuts.groupMedia"),
      items: [
        { action: t("shortcuts.volume"), keys: "↑ / ↓" },
        { action: t("shortcuts.mute"), keys: "M" },
        { action: t("shortcuts.cycleAudio"), keys: "A" },
        { action: t("shortcuts.cycleSub"), keys: `J / ${shift}J` },
        { action: t("shortcuts.toggleSub"), keys: "V" },
        { action: t("shortcuts.subDelay"), keys: "Z / X" },
        { action: t("shortcuts.windowSize"), keys: `${mod}1 / 2 / 3` },
        { action: t("shortcuts.fullscreen"), keys: isMac ? "F" : "F / F11" },
        { action: t("shortcuts.screenshot"), keys: "S" },
        { action: t("shortcuts.stats"), keys: "I" },
        { action: t("shortcuts.escape"), keys: "Esc" },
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
  const [defaultHandler, setDefaultHandler] = createSignal<DefaultMediaHandlerStatus | null>(null);
  const [settingDefault, setSettingDefault] = createSignal(false);
  const [defaultHandlerError, setDefaultHandlerError] = createSignal<string | null>(null);
  const [armedClearHistory, setArmedClearHistory] = createSignal(false);
  const [clearedNotice, setClearedNotice] = createSignal(false);
  const [armedReset, setArmedReset] = createSignal(false);
  const [resetNotice, setResetNotice] = createSignal(false);
  const [entering, setEntering] = createSignal(false);
  const [updateStatus, setUpdateStatus] = createSignal<UpdateStatus>(INITIAL_UPDATE_STATUS);
  const [checkingUpdate, setCheckingUpdate] = createSignal(false);
  let clearArmTimer: ReturnType<typeof setTimeout> | undefined;
  let clearedTimer: ReturnType<typeof setTimeout> | undefined;
  let resetTimer: ReturnType<typeof setTimeout> | undefined;
  let resetNoticeTimer: ReturnType<typeof setTimeout> | undefined;
  let enterRafId: number | undefined;
  let enterClearTimer: ReturnType<typeof setTimeout> | undefined;

  function triggerEntrance() {
    if (enterRafId !== undefined) cancelAnimationFrame(enterRafId);
    if (enterClearTimer) clearTimeout(enterClearTimer);
    setEntering(false);
    enterRafId = requestAnimationFrame(() => {
      setEntering(true);
      enterClearTimer = setTimeout(() => setEntering(false), 200);
    });
  }

  createEffect(() => {
    applyThemePreference(settings().theme);
    applyWindowOpacity(settings().windowOpacity);
  });

  createEffect(() => {
    applyLanguagePreference(settings().language);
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

  async function handleSetDefaultPlayer() {
    if (settingDefault()) return;
    setSettingDefault(true);
    setDefaultHandlerError(null);
    try {
      const next = await ipc.setAsDefaultMediaPlayer();
      setDefaultHandler(next);
    } catch (err) {
      setDefaultHandlerError(String(err));
    } finally {
      setSettingDefault(false);
    }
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

  async function handleCheckForUpdates() {
    if (checkingUpdate()) return;
    setCheckingUpdate(true);
    try {
      const next = await ipc.updaterCheckNow();
      setUpdateStatus(next);
    } catch (err) {
      setUpdateStatus((prev) => ({ ...prev, error: String(err) }));
    } finally {
      setCheckingUpdate(false);
    }
  }

  async function handleApplyUpdateAction() {
    const st = updateStatus();
    if (st.state === "ready_to_restart") {
      await ipc.updaterRequestRestart();
      return;
    }
    if (!st.available) return;
    if (!st.can_apply) {
      if (st.release_url) {
        await ipc.openExternalUrl(st.release_url);
      }
      return;
    }
    try {
      const next = await ipc.updaterDownloadUpdate();
      setUpdateStatus(next);
    } catch (err) {
      setUpdateStatus((prev) => ({ ...prev, state: "error", error: String(err) }));
    }
  }

  function updateSummaryText(): string {
    const st = updateStatus();
    const ver = st.latest ?? "";
    if (checkingUpdate() || st.state === "checking") {
      return t("settings.updateChecking");
    }
    switch (st.state) {
      case "downloading":
        return t("settings.updateDownloading", {
          version: ver,
          progress: Math.max(0, Math.min(99, st.progress || 0)),
        });
      case "verifying":
        return t("settings.updateVerifying", { version: ver });
      case "ready_to_restart":
        return t("settings.updateReady", { version: ver });
      case "flushing":
      case "installing":
        return t("settings.updateInstalling", { version: ver });
      case "error":
        return st.error ?? t("update.errorTip");
      default:
        if (st.available && ver) {
          return t("settings.updateAvailable", { version: ver });
        }
        return st.error ?? t("settings.updateUpToDate");
    }
  }

  onMount(() => {
    void (async () => {
      const [info, handlerStatus, updStatus] = await Promise.all([
        ipc.getPlatformInfo(),
        ipc.getDefaultMediaHandlerStatus().catch(() => null),
        ipc.updaterGetStatus().catch(() => INITIAL_UPDATE_STATUS),
      ]);
      setOs(info.os);
      setDefaultHandler(handlerStatus);
      setUpdateStatus(updStatus);
      document.documentElement.dataset.glass = info.glassMaterial;
      await ipc.setWindowTheme(settings().theme);
      requestAnimationFrame(() => {
        void ipc.revealSettingsWindow();
      });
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
    const themeMedia = window.matchMedia("(prefers-color-scheme: dark)");
    const onThemeMediaChange = () => applyThemePreference(settings().theme);
    themeMedia.addEventListener("change", onThemeMediaChange);
    window.addEventListener("storage", onStorage);
    window.addEventListener("keydown", onKeyDown);

    let unlisten: (() => void) | undefined;
    let unlistenShown: (() => void) | undefined;
    let unlistenUpdater: (() => void) | undefined;
    let disposed = false;
    void ipc.listenSettingsChanged((incoming) => {
      setSettings(normalizeAppSettings(incoming));
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    void ipc.listenUpdaterStatus((st) => {
      setUpdateStatus(st);
    }).then((fn) => {
      if (disposed) fn();
      else unlistenUpdater = fn;
    });
    void ipc.listenSettingsShown(() => {
      const fresh = loadAppSettings();
      setSettings(fresh);
      setArmedClearHistory(false);
      setArmedReset(false);
      setDefaultHandlerError(null);
      triggerEntrance();
      void ipc.getDefaultMediaHandlerStatus().then(
        (status) => setDefaultHandler(status),
        () => {},
      );
      void ipc.updaterGetStatus().then(
        (status) => setUpdateStatus(status),
        () => {},
      );
    }).then((fn) => {
      if (disposed) fn();
      else unlistenShown = fn;
    });

    onCleanup(() => {
      disposed = true;
      unlisten?.();
      unlistenShown?.();
      unlistenUpdater?.();
      themeMedia.removeEventListener("change", onThemeMediaChange);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("keydown", onKeyDown);
      if (clearArmTimer) clearTimeout(clearArmTimer);
      if (clearedTimer) clearTimeout(clearedTimer);
      if (resetTimer) clearTimeout(resetTimer);
      if (resetNoticeTimer) clearTimeout(resetNoticeTimer);
      if (enterRafId !== undefined) cancelAnimationFrame(enterRafId);
      if (enterClearTimer) clearTimeout(enterClearTimer);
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
          if (
            e.button !== 0 ||
            e.detail >= 2 ||
            (e.target as HTMLElement).closest("button, a, input, select, [role='button']")
          ) {
            return;
          }
          e.preventDefault();
          void ipc.startWindowDragging();
        }}
      >
        <span class="settings-window-title">{t("settings.title")}</span>
        <div class="segmented settings-nav-tabs" role="tablist" aria-label={t("settings.title")}>
          <button
            type="button"
            role="tab"
            aria-selected={tab() === "general"}
            class="segmented-item"
            classList={{ "is-active": tab() === "general" }}
            title={`${t("settings.tabGeneral")} (${modKey()}1)`}
            onClick={() => setTab("general")}
          >
            {t("settings.tabGeneral")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab() === "shortcuts"}
            class="segmented-item"
            classList={{ "is-active": tab() === "shortcuts" }}
            title={`${t("settings.tabShortcuts")} (${modKey()}2)`}
            onClick={() => setTab("shortcuts")}
          >
            {t("settings.tabShortcuts")}
          </button>
        </div>
        <div class="settings-window-trailing">
          <Show when={!isMac()}>
            <button
              type="button"
              class="icon-btn browse-settings-btn win-ctrl-btn win-close-btn"
              title={t("common.close")}
              aria-label={t("common.close")}
              onClick={() => void ipc.closeWindow()}
            >
              <CloseIcon size={14} />
            </button>
          </Show>
        </div>
      </header>

      <main class="settings-window-body" classList={{ "is-entering": entering() }}>
        <Show
          when={tab() === "general"}
          fallback={
            <div class="shortcuts-reference settings-tab-panel">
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
                  {t("shortcuts.tip", { mod: modKey() })}
                </span>
              </footer>
            </div>
          }
        >
          <div class="settings-tab-panel settings-general-panel">
            <section class="settings-group">
            <h2 class="settings-group-title">{t("settings.groupAppearance")}</h2>
            <div class="settings-card">
              <div class="settings-item">
                <div class="settings-item-copy">
                  <span class="settings-item-label">{t("settings.theme")}</span>
                  <span class="settings-item-desc">{t("settings.themeDesc")}</span>
                </div>
                <div class="segmented" role="radiogroup" aria-label={t("settings.theme")}>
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
                        {themeLabel(pref)}
                      </button>
                    )}
                  </For>
                </div>
              </div>

              <div class="settings-item">
                <div class="settings-item-copy">
                  <span class="settings-item-label">{t("settings.language")}</span>
                  <span class="settings-item-desc">{t("settings.languageDesc")}</span>
                </div>
                <div class="segmented" role="radiogroup" aria-label={t("settings.language")}>
                  <For each={LANGUAGE_PREFERENCES}>
                    {(pref) => (
                      <button
                        type="button"
                        class="segmented-item"
                        classList={{ "is-active": settings().language === pref }}
                        role="radio"
                        aria-checked={settings().language === pref}
                        onClick={() => applyUpdate({ language: pref })}
                      >
                        {languageLabel(pref)}
                      </button>
                    )}
                  </For>
                </div>
              </div>

              <div class="settings-item">
                <div class="settings-item-copy">
                  <span class="settings-item-label">{t("settings.windowOpacity")}</span>
                  <span class="settings-item-desc">{t("settings.windowOpacityDesc")}</span>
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
                    aria-label={t("settings.windowOpacity")}
                    aria-valuetext={`${settings().windowOpacity}%`}
                    onInput={(e) => applyUpdate({ windowOpacity: Number(e.currentTarget.value) })}
                  />
                  <span class="settings-slider-value tabular-nums">{settings().windowOpacity}%</span>
                </div>
              </div>

              <div class="settings-item">
                <div class="settings-item-copy">
                  <span class="settings-item-label">{t("settings.autoHide")}</span>
                  <span class="settings-item-desc">{t("settings.autoHideDesc")}</span>
                </div>
                <div class="segmented tabular-nums" role="radiogroup" aria-label={t("settings.autoHide")}>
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
                        {hudHideLabel(ms)}
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </div>
          </section>

          <section class="settings-group">
            <h2 class="settings-group-title">{t("settings.groupPlayback")}</h2>
            <div class="settings-card">
              <div class="settings-item">
                <div class="settings-item-copy">
                  <span class="settings-item-label">{t("settings.seekStep")}</span>
                  <span class="settings-item-desc">{t("settings.seekStepDesc")}</span>
                </div>
                <div class="segmented tabular-nums" role="radiogroup" aria-label={t("settings.seekStep")}>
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
                  <span class="settings-item-label">{t("settings.defaultSpeed")}</span>
                  <span class="settings-item-desc">{t("settings.defaultSpeedDesc")}</span>
                </div>
                <div class="segmented tabular-nums" role="radiogroup" aria-label={t("settings.defaultSpeed")}>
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
                  <span class="settings-item-label">{t("settings.holdSpeed")}</span>
                  <span class="settings-item-desc">{t("settings.holdSpeedDesc")}</span>
                </div>
                <div class="segmented tabular-nums" role="radiogroup" aria-label={t("settings.holdSpeed")}>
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
                  <span class="settings-item-label">{t("settings.rememberRecent")}</span>
                  <span class="settings-item-desc">{t("settings.rememberRecentDesc")}</span>
                </div>
                <div class="settings-item-actions">
                  <button
                    type="button"
                    class="ghost-btn"
                    classList={{ "is-danger": armedClearHistory() }}
                    onClick={handleClearHistory}
                  >
                    {clearedNotice()
                      ? t("settings.cleared")
                      : armedClearHistory()
                        ? t("browse.clearAllConfirm")
                        : t("settings.clearHistory")}
                  </button>
                  <button
                    type="button"
                    class="switch"
                    classList={{ "is-on": settings().rememberRecent }}
                    role="switch"
                    aria-checked={settings().rememberRecent}
                    aria-label={t("settings.rememberRecent")}
                    onClick={() => applyUpdate({ rememberRecent: !settings().rememberRecent })}
                  >
                    <span class="switch-thumb" />
                  </button>
                </div>
              </div>
            </div>
          </section>

          <section class="settings-group">
            <h2 class="settings-group-title">{t("settings.groupVideoWindow")}</h2>
            <div class="settings-card">
              <div class="settings-item">
                <div class="settings-item-copy">
                  <span class="settings-item-label">{t("settings.defaultUpscale")}</span>
                  <span class="settings-item-desc">{t("settings.defaultUpscaleDesc")}</span>
                </div>
                <div class="segmented" role="radiogroup" aria-label={t("settings.defaultUpscale")}>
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
                        {upscaleShortLabel(preset)}
                      </button>
                    )}
                  </For>
                </div>
              </div>

              <div class="settings-item">
                <div class="settings-item-copy">
                  <span class="settings-item-label">{t("settings.autoFitWindow")}</span>
                  <span class="settings-item-desc">{t("settings.autoFitWindowDesc")}</span>
                </div>
                <button
                  type="button"
                  class="switch"
                  classList={{ "is-on": settings().autoFitWindow }}
                  role="switch"
                  aria-checked={settings().autoFitWindow}
                  aria-label={t("settings.autoFitWindow")}
                  onClick={() => applyUpdate({ autoFitWindow: !settings().autoFitWindow })}
                >
                  <span class="switch-thumb" />
                </button>
              </div>

              <div class="settings-item">
                <div class="settings-item-copy">
                  <span class="settings-item-label">{t("settings.defaultPlayer")}</span>
                  <span class="settings-item-desc">
                    {defaultHandlerError()
                      ? defaultHandlerError()
                      : defaultHandler()?.supported === false
                        ? t("settings.defaultPlayerUnsupported")
                        : t("settings.defaultPlayerDesc")}
                  </span>
                </div>
                <div class="settings-item-actions">
                  <Show
                    when={defaultHandler()?.isDefault}
                    fallback={
                      <button
                        type="button"
                        class="ghost-btn"
                        disabled={settingDefault() || defaultHandler()?.supported === false}
                        onClick={() => void handleSetDefaultPlayer()}
                      >
                        {settingDefault()
                          ? t("settings.defaultPlayerWorking")
                          : defaultHandler()?.opensSystemSettings
                            ? t("settings.defaultPlayerOpenSystem")
                            : t("settings.defaultPlayerAction")}
                      </button>
                    }
                  >
                    <span class="settings-status-badge">
                      <CheckIcon size={12} />
                      <span>{t("settings.defaultPlayerApplied")}</span>
                    </span>
                  </Show>
                </div>
              </div>
            </div>
          </section>

          <section class="settings-group">
            <h2 class="settings-group-title">{t("settings.groupAbout")}</h2>
            <div class="settings-card">
              <div class="settings-item">
                <div class="settings-item-copy">
                  <span class="settings-item-label tabular-nums">
                    {t("settings.version", { version: `v${updateStatus().current}` })}
                  </span>
                  <span class="settings-item-desc">{updateSummaryText()}</span>
                </div>
                <div class="settings-item-actions">
                  <Show
                    when={
                      updateStatus().state === "ready_to_restart" ||
                      (updateStatus().available &&
                        updateStatus().state !== "downloading" &&
                        updateStatus().state !== "verifying" &&
                        updateStatus().state !== "installing")
                    }
                  >
                    <button
                      type="button"
                      class="ghost-btn"
                      onClick={() => void handleApplyUpdateAction()}
                    >
                      {updateStatus().state === "ready_to_restart"
                        ? t("settings.updateRestartBtn")
                        : updateStatus().can_apply
                          ? t("settings.updateDownloadBtn", {
                              version: updateStatus().latest ?? "",
                            })
                          : t("settings.updateReleaseBtn")}
                    </button>
                  </Show>
                  <button
                    type="button"
                    class="ghost-btn"
                    disabled={
                      checkingUpdate() ||
                      updateStatus().state === "checking" ||
                      updateStatus().state === "downloading" ||
                      updateStatus().state === "verifying" ||
                      updateStatus().state === "installing"
                    }
                    onClick={() => void handleCheckForUpdates()}
                  >
                    {checkingUpdate() || updateStatus().state === "checking"
                      ? t("settings.updateCheckingBtn")
                      : t("settings.updateCheckBtn")}
                  </button>
                </div>
              </div>
            </div>
          </section>

          <footer class="settings-footer">
            <span class="settings-footer-note">
              {resetNotice() ? t("settings.footerRestored") : t("settings.footerLive")}
            </span>
            <button
              type="button"
              class="ghost-btn"
              classList={{ "is-danger": armedReset() }}
              onClick={handleResetDefaults}
            >
              {resetNotice()
                ? t("settings.resetDone")
                : armedReset()
                  ? t("settings.resetConfirm")
                  : t("settings.resetDefaults")}
            </button>
            </footer>
          </div>
        </Show>
      </main>
    </div>
  );
}
