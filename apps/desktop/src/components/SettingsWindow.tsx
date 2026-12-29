import { createEffect, createSignal, For, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import {
  applyLanguagePreference,
  currentLocale,
  LANGUAGE_PREFERENCES,
  LOCALE_NATIVE_LABELS,
  t,
  type LanguagePreference,
} from "../lib/i18n";
import * as ipc from "../lib/ipc";
import type { DefaultMediaHandlerStatus } from "../lib/ipc";
import { describePermissions } from "../lib/pluginPermissions";
import { clearRecentMedia, loadRecentMedia } from "../lib/recentStore";
import {
  applyRemoteSyncPayload,
  markRecentRemovedForSync,
  pushLocalAccountSnapshot,
} from "../lib/accountSync";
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
  INITIAL_ACCOUNT_STATUS,
  INITIAL_UPDATE_STATUS,
  type AccountStatus,
  type PluginDescriptor,
  type PluginLoadError,
  type UpdateStatus,
  type UpscalePreset,
} from "../lib/types";
import { CheckIcon, CloseIcon, PluginsIcon } from "./Icons";

type SettingsTab = "general" | "sources" | "shortcuts";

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
        { action: t("shortcuts.globalSearch"), keys: `${mod}F` },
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
  const [plugins, setPlugins] = createSignal<PluginDescriptor[]>([]);
  const [pluginLoadErrors, setPluginLoadErrors] = createSignal<PluginLoadError[]>([]);
  const [busyPluginId, setBusyPluginId] = createSignal<string | null>(null);
  const [armedClearPluginId, setArmedClearPluginId] = createSignal<string | null>(null);
  const [accountStatus, setAccountStatus] = createSignal<AccountStatus>(INITIAL_ACCOUNT_STATUS);
  const [showConnectForm, setShowConnectForm] = createSignal(false);
  const [serverInput, setServerInput] = createSignal("");
  const [showRecoveryForm, setShowRecoveryForm] = createSignal(false);
  const [handleInput, setHandleInput] = createSignal("");
  const [recoveryInput, setRecoveryInput] = createSignal("");
  const [accountBusy, setAccountBusy] = createSignal(false);
  const [accountError, setAccountError] = createSignal<string | null>(null);
  let clearArmTimer: ReturnType<typeof setTimeout> | undefined;
  let clearedTimer: ReturnType<typeof setTimeout> | undefined;
  let clearPluginArmTimer: ReturnType<typeof setTimeout> | undefined;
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
    applyWindowOpacity(settings().windowOpacity);
  });

  createEffect(() => {
    applyLanguagePreference(settings().language);
  });

  function applyUpdate(patch: Partial<AppSettings>) {
    const prev = settings();
    const next = saveAppSettings({ ...prev, ...patch });
    setSettings(next);
    if (next.autoFitWindow !== prev.autoFitWindow) {
      void ipc.setAutoFitWindow(next.autoFitWindow);
    }
    void ipc.broadcastSettings(next);
    pushLocalAccountSnapshot(next, loadRecentMedia());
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
      const removedPaths = loadRecentMedia().map((item) => item.path);
      clearRecentMedia();
      markRecentRemovedForSync(removedPaths);
      pushLocalAccountSnapshot(null, []);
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

  async function handleTogglePluginEnabled(pluginId: string, enabled: boolean) {
    if (busyPluginId()) return;
    setBusyPluginId(pluginId);
    try {
      const next = await ipc.setPluginEnabled(pluginId, enabled);
      setPlugins(next);
    } catch (err) {
      console.error("Failed to toggle media source", err);
    } finally {
      setBusyPluginId(null);
    }
  }

  async function handleClearPluginData(pluginId: string) {
    if (clearPluginArmTimer) clearTimeout(clearPluginArmTimer);
    if (armedClearPluginId() === pluginId) {
      setArmedClearPluginId(null);
      setBusyPluginId(pluginId);
      try {
        await ipc.clearPluginData(pluginId);
      } catch (err) {
        console.error("Failed to clear media source data", err);
      } finally {
        setBusyPluginId(null);
      }
      return;
    }
    setArmedClearPluginId(pluginId);
    clearPluginArmTimer = setTimeout(() => setArmedClearPluginId(null), 3000);
  }

  function formatLastSynced(iso: string): string {
    if (!iso) return t("account.neverSynced");
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) return t("account.neverSynced");
    const formatted = parsed.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return t("account.lastSynced", { time: formatted });
  }

  async function withAccountAction<T>(fn: () => Promise<T>): Promise<T | null> {
    if (accountBusy()) return null;
    setAccountBusy(true);
    setAccountError(null);
    try {
      return await fn();
    } catch (err) {
      setAccountError(String(err));
      return null;
    } finally {
      setAccountBusy(false);
    }
  }

  async function handleConnectServer(e: Event) {
    e.preventDefault();
    const trimmed = serverInput().trim();
    if (!trimmed) return;
    const status = await withAccountAction(() => ipc.accountConnectServer(trimmed));
    if (status) {
      setAccountStatus(status);
      setShowConnectForm(false);
    }
  }

  async function handleDisconnectServer() {
    const status = await withAccountAction(() => ipc.accountDisconnectServer());
    if (status) {
      setAccountStatus(status);
      setShowConnectForm(false);
      setShowRecoveryForm(false);
      setRecoveryInput("");
    }
  }

  async function handleBrowserSignIn() {
    const authUrl = await withAccountAction(() => ipc.accountStartBrowserSignIn());
    if (authUrl) {
      await ipc.openExternalUrl(authUrl).catch(() => {});
    }
  }

  async function handleDeviceSignIn() {
    await withAccountAction(async () => {
      await ipc.accountStartDeviceSignIn();
      const status = await ipc.accountGetStatus();
      setAccountStatus(status);
    });
  }

  async function handleCancelDeviceSignIn() {
    const status = await withAccountAction(() => ipc.accountCancelDeviceSignIn());
    if (status) setAccountStatus(status);
  }

  async function handleRecoveryLogin(e: Event) {
    e.preventDefault();
    const handle = handleInput().trim();
    const key = recoveryInput().trim();
    if (!handle || !key) return;
    const status = await withAccountAction(() => ipc.accountLoginWithRecoveryKey(handle, key));
    if (status) {
      setAccountStatus(status);
      setShowRecoveryForm(false);
      setRecoveryInput("");
    }
  }

  async function handleUnlockVault(e: Event) {
    e.preventDefault();
    const key = recoveryInput().trim();
    if (!key) return;
    const status = await withAccountAction(() => ipc.accountUnlockWithRecoveryKey(key));
    if (status) {
      setAccountStatus(status);
      setRecoveryInput("");
    }
  }

  async function handleSyncNow() {
    const status = await withAccountAction(() => ipc.accountSyncNow());
    if (status) setAccountStatus(status);
  }

  async function handleToggleSyncPaused() {
    const nextPaused = !accountStatus().syncPaused;
    const status = await withAccountAction(() => ipc.accountSetSyncPaused(nextPaused));
    if (status) setAccountStatus(status);
  }

  async function handleSignOut() {
    const status = await withAccountAction(() => ipc.accountSignOut());
    if (status) {
      setAccountStatus(status);
      setRecoveryInput("");
    }
  }

  async function handleRevokeSession(sessionId: string) {
    const status = await withAccountAction(() => ipc.accountRevokeSession(sessionId));
    if (status) setAccountStatus(status);
  }

  onMount(() => {
    void (async () => {
      const [info, handlerStatus, updStatus, pluginList, loadErrors, accStatus] = await Promise.all([
        ipc.getPlatformInfo(),
        ipc.getDefaultMediaHandlerStatus().catch(() => null),
        ipc.updaterGetStatus().catch(() => INITIAL_UPDATE_STATUS),
        ipc.listPlugins().catch(() => [] as PluginDescriptor[]),
        ipc.listPluginLoadErrors().catch(() => [] as PluginLoadError[]),
        ipc.accountGetStatus().catch(() => INITIAL_ACCOUNT_STATUS),
      ]);
      setOs(info.os);
      setDefaultHandler(handlerStatus);
      setUpdateStatus(updStatus);
      setPlugins(pluginList);
      setPluginLoadErrors(loadErrors);
      setAccountStatus(accStatus);
      document.documentElement.dataset.glass = info.glassMaterial;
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
        setTab("sources");
        return;
      }
      if (mod && e.key === "3") {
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
    let unlistenShown: (() => void) | undefined;
    let unlistenUpdater: (() => void) | undefined;
    let unlistenPlugins: (() => void) | undefined;
    let unlistenAccount: (() => void) | undefined;
    let unlistenAccountSync: (() => void) | undefined;
    let disposed = false;
    void ipc.listenSettingsChanged((incoming) => {
      setSettings(normalizeAppSettings(incoming));
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    void ipc.listenPluginsChanged((next) => {
      setPlugins(next);
    }).then((fn) => {
      if (disposed) fn();
      else unlistenPlugins = fn;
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
      setArmedClearPluginId(null);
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
      void ipc.listPlugins().then(
        (list) => setPlugins(list),
        () => {},
      );
      void ipc.accountGetStatus().then(
        (status) => setAccountStatus(status),
        () => {},
      );
    }).then((fn) => {
      if (disposed) fn();
      else unlistenShown = fn;
    });
    void ipc.listenAccountStatus((status) => {
      setAccountStatus(status);
      if (status.configured) setShowConnectForm(false);
    }).then((fn) => {
      if (disposed) fn();
      else unlistenAccount = fn;
    });
    void ipc.listenAccountSyncApplied((payload) => {
      const applied = applyRemoteSyncPayload(payload);
      if (applied.settings) setSettings(applied.settings);
    }).then((fn) => {
      if (disposed) fn();
      else unlistenAccountSync = fn;
    });

    onCleanup(() => {
      disposed = true;
      unlisten?.();
      unlistenShown?.();
      unlistenUpdater?.();
      unlistenPlugins?.();
      unlistenAccount?.();
      unlistenAccountSync?.();
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("keydown", onKeyDown);
      if (clearArmTimer) clearTimeout(clearArmTimer);
      if (clearedTimer) clearTimeout(clearedTimer);
      if (clearPluginArmTimer) clearTimeout(clearPluginArmTimer);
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
            aria-selected={tab() === "sources"}
            class="segmented-item"
            classList={{ "is-active": tab() === "sources" }}
            title={`${t("settings.tabSources")} (${modKey()}2)`}
            onClick={() => setTab("sources")}
          >
            {t("settings.tabSources")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab() === "shortcuts"}
            class="segmented-item"
            classList={{ "is-active": tab() === "shortcuts" }}
            title={`${t("settings.tabShortcuts")} (${modKey()}3)`}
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
        <Switch>
          <Match when={tab() === "sources"}>
            <div class="settings-tab-panel settings-sources-panel">
              <section class="settings-group">
                <h2 class="settings-group-title">{t("settings.sourcesGroupTitle")}</h2>
                <p class="settings-group-desc">{t("settings.sourcesGroupDesc")}</p>
                <Show
                  when={plugins().length > 0}
                  fallback={
                    <div class="settings-card settings-sources-empty">
                      <PluginsIcon size={20} />
                      <span class="settings-item-label">{t("plugins.emptyTitle")}</span>
                      <span class="settings-item-desc">{t("plugins.emptyDesc")}</span>
                    </div>
                  }
                >
                  <div class="settings-card">
                    <For each={plugins()}>
                      {(plugin) => {
                        const busy = () => busyPluginId() === plugin.id;
                        const perms = () =>
                          describePermissions(plugin.permissions, currentLocale()).join(" · ");
                        return (
                          <div
                            class="settings-item settings-source-row"
                            classList={{ "is-disabled": !plugin.enabled }}
                          >
                            <div class="settings-source-lead">
                              <span class="settings-source-icon" aria-hidden="true">
                                <Show
                                  when={plugin.sidebarIconSvg}
                                  fallback={
                                    <span class="settings-source-monogram">{plugin.name[0]}</span>
                                  }
                                >
                                  {(svg) => <span class="plugin-row-svg" innerHTML={svg()} />}
                                </Show>
                              </span>
                              <div class="settings-item-copy">
                                <div class="settings-source-heading">
                                  <span class="settings-item-label">{plugin.name}</span>
                                  <span class="settings-source-meta tabular-nums">
                                    v{plugin.version} ·{" "}
                                    {plugin.source === "official"
                                      ? t("plugins.official")
                                      : t("plugins.local")}
                                  </span>
                                </div>
                                <Show when={plugin.description}>
                                  {(desc) => <span class="settings-item-desc">{desc()}</span>}
                                </Show>
                                <Show when={perms()}>
                                  {(permText) => (
                                    <span class="settings-source-perms">{permText()}</span>
                                  )}
                                </Show>
                              </div>
                            </div>

                            <div class="settings-source-actions">
                              <button
                                type="button"
                                class="ghost-btn"
                                classList={{ "is-danger": armedClearPluginId() === plugin.id }}
                                title={
                                  armedClearPluginId() === plugin.id
                                    ? t("plugins.clearDataConfirmTip", { name: plugin.name })
                                    : t("plugins.clearDataTip", { name: plugin.name })
                                }
                                disabled={busy()}
                                onClick={() => void handleClearPluginData(plugin.id)}
                              >
                                {armedClearPluginId() === plugin.id
                                  ? t("plugins.clearDataConfirm")
                                  : t("plugins.clearData")}
                              </button>
                              <button
                                type="button"
                                class="switch"
                                classList={{ "is-on": plugin.enabled }}
                                role="switch"
                                aria-checked={plugin.enabled}
                                aria-label={
                                  plugin.enabled
                                    ? t("plugins.disableTip", { name: plugin.name })
                                    : t("plugins.enableTip", { name: plugin.name })
                                }
                                title={
                                  plugin.enabled
                                    ? t("plugins.disableTip", { name: plugin.name })
                                    : t("plugins.enableTip", { name: plugin.name })
                                }
                                disabled={busy()}
                                onClick={() =>
                                  void handleTogglePluginEnabled(plugin.id, !plugin.enabled)
                                }
                              >
                                <span class="switch-thumb" />
                              </button>
                            </div>
                          </div>
                        );
                      }}
                    </For>
                  </div>
                </Show>
              </section>

              <Show when={pluginLoadErrors().length > 0}>
                <section class="settings-group">
                  <h2 class="settings-group-title">Failed to Load</h2>
                  <div class="settings-card">
                    <For each={pluginLoadErrors()}>
                      {(item) => (
                        <div class="settings-item">
                          <div class="settings-item-copy">
                            <span class="settings-item-label">{item.dir}</span>
                            <span
                              class="settings-item-desc"
                              style={{ color: "var(--danger, #ef4444)" }}
                            >
                              {item.error}
                            </span>
                          </div>
                        </div>
                      )}
                    </For>
                  </div>
                </section>
              </Show>
            </div>
          </Match>

          <Match when={tab() === "shortcuts"}>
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
          </Match>

          <Match when={tab() === "general"}>
          <div class="settings-tab-panel settings-general-panel">
            <section class="settings-group">
            <h2 class="settings-group-title">{t("settings.groupAppearance")}</h2>
            <div class="settings-card">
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

          <Show when={accountStatus().configured || showConnectForm()}>
            <section class="settings-section">
              <h2 class="settings-group-title">{t("account.group")}</h2>
              <div class="settings-card account-card">
                <Show
                  when={accountStatus().configured}
                  fallback={
                    <form class="account-inline-form" onSubmit={(e) => void handleConnectServer(e)}>
                      <div class="settings-row-text">
                        <span class="settings-row-label">{t("account.connectTitle")}</span>
                        <span class="settings-row-desc">{t("account.connectDesc")}</span>
                      </div>
                      <div class="account-input-row">
                        <input
                          type="url"
                          class="account-input account-mono"
                          placeholder={t("account.serverPlaceholder")}
                          value={serverInput()}
                          onInput={(e) => setServerInput(e.currentTarget.value)}
                          disabled={accountBusy()}
                        />
                        <button
                          type="submit"
                          class="ghost-btn"
                          disabled={accountBusy() || !serverInput().trim()}
                        >
                          {t("account.connectBtn")}
                        </button>
                        <button
                          type="button"
                          class="ghost-btn"
                          disabled={accountBusy()}
                          onClick={() => {
                            setShowConnectForm(false);
                            setAccountError(null);
                          }}
                        >
                          {t("account.cancelBtn")}
                        </button>
                      </div>
                    </form>
                  }
                >
                  <Show when={accountStatus().pendingDevice}>
                    {(pending) => (
                      <div class="account-device-panel">
                        <div class="account-device-copy">
                          <span class="settings-row-desc">
                            {t("account.deviceCodeHint", { uri: pending().verificationUri })}
                          </span>
                          <span class="account-device-code">{pending().userCode}</span>
                          <div class="account-inline-actions">
                            <button
                              type="button"
                              class="ghost-btn"
                              onClick={() =>
                                void ipc.openExternalUrl(
                                  pending().verificationUriComplete ?? pending().verificationUri,
                                )
                              }
                            >
                              {t("account.openVerifyPage")}
                            </button>
                            <button
                              type="button"
                              class="ghost-btn"
                              disabled={accountBusy()}
                              onClick={() => void handleCancelDeviceSignIn()}
                            >
                              {t("account.cancelBtn")}
                            </button>
                          </div>
                        </div>
                        <Show when={pending().qrSvg.trimStart().startsWith("<svg")}>
                          <img
                            class="account-qr-svg"
                            src={`data:image/svg+xml;utf8,${encodeURIComponent(pending().qrSvg)}`}
                            alt="Device login QR"
                          />
                        </Show>
                      </div>
                    )}
                  </Show>

                  <Show
                    when={accountStatus().signedIn}
                    fallback={
                      <Show when={!accountStatus().pendingDevice}>
                        <div class="settings-row">
                          <div class="settings-row-text">
                            <span class="settings-row-label">{t("account.signedOutTitle")}</span>
                            <span class="settings-row-desc account-mono">
                              {accountStatus().serverUrl}
                            </span>
                          </div>
                          <div class="account-inline-actions">
                            <button
                              type="button"
                              class="ghost-btn"
                              disabled={accountBusy()}
                              onClick={() => void handleBrowserSignIn()}
                            >
                              {t("account.browserSignIn")}
                            </button>
                            <button
                              type="button"
                              class="ghost-btn"
                              disabled={accountBusy()}
                              onClick={() => void handleDeviceSignIn()}
                            >
                              {t("account.deviceSignIn")}
                            </button>
                            <button
                              type="button"
                              class="ghost-btn"
                              disabled={accountBusy()}
                              onClick={() => setShowRecoveryForm((prev) => !prev)}
                            >
                              {t("account.recoverySignIn")}
                            </button>
                            <button
                              type="button"
                              class="ghost-btn is-danger"
                              disabled={accountBusy()}
                              onClick={() => void handleDisconnectServer()}
                            >
                              {t("account.disconnectBtn")}
                            </button>
                          </div>
                        </div>
                        <Show when={showRecoveryForm()}>
                          <form
                            class="account-inline-form"
                            onSubmit={(e) => void handleRecoveryLogin(e)}
                          >
                            <div class="account-input-row">
                              <input
                                type="text"
                                class="account-input"
                                placeholder={t("account.handlePlaceholder")}
                                value={handleInput()}
                                onInput={(e) => setHandleInput(e.currentTarget.value)}
                                disabled={accountBusy()}
                              />
                              <input
                                type="password"
                                class="account-input account-mono"
                                placeholder={t("account.recoveryPlaceholder")}
                                value={recoveryInput()}
                                onInput={(e) => setRecoveryInput(e.currentTarget.value)}
                                disabled={accountBusy()}
                              />
                              <button
                                type="submit"
                                class="ghost-btn"
                                disabled={accountBusy() || !handleInput().trim() || !recoveryInput().trim()}
                              >
                                {t("account.recoverySubmit")}
                              </button>
                            </div>
                          </form>
                        </Show>
                      </Show>
                    }
                  >
                    <Show
                      when={!accountStatus().vaultUnlocked}
                      fallback={
                        <>
                          <div class="settings-row">
                            <div class="settings-row-text">
                              <div class="settings-row-heading">
                                <span class="settings-row-label">
                                  {accountStatus().user?.handle ||
                                    accountStatus().user?.email ||
                                    accountStatus().user?.id ||
                                    t("account.group")}
                                </span>
                                <span class="account-meta-pill account-mono">
                                  {accountStatus().serverUrl}
                                </span>
                                <Show when={accountStatus().syncPaused}>
                                  <span class="account-meta-pill">{t("account.syncPausedBadge")}</span>
                                </Show>
                                <Show when={accountStatus().pendingSync && !accountStatus().syncPaused}>
                                  <span class="account-meta-pill">{t("account.syncPending")}</span>
                                </Show>
                              </div>
                              <span class="settings-row-desc">
                                {t("account.syncSummary", {
                                  revision: accountStatus().revision,
                                  count: loadRecentMedia().length,
                                })}{" "}
                                · {formatLastSynced(accountStatus().lastSyncAt)}
                              </span>
                            </div>
                            <div class="account-inline-actions">
                              <button
                                type="button"
                                class="ghost-btn"
                                disabled={accountBusy() || accountStatus().syncing}
                                onClick={() => void handleSyncNow()}
                              >
                                {accountStatus().syncing
                                  ? t("account.syncingBtn")
                                  : t("account.syncNowBtn")}
                              </button>
                              <button
                                type="button"
                                class="ghost-btn"
                                disabled={accountBusy()}
                                onClick={() => void handleToggleSyncPaused()}
                              >
                                {accountStatus().syncPaused
                                  ? t("account.resumeSyncBtn")
                                  : t("account.pauseSyncBtn")}
                              </button>
                              <button
                                type="button"
                                class="ghost-btn"
                                disabled={accountBusy()}
                                onClick={() => void handleSignOut()}
                              >
                                {t("account.signOutBtn")}
                              </button>
                              <button
                                type="button"
                                class="ghost-btn is-danger"
                                disabled={accountBusy()}
                                onClick={() => void handleDisconnectServer()}
                              >
                                {t("account.disconnectBtn")}
                              </button>
                            </div>
                          </div>
                          <Show when={accountStatus().sessions.length > 0}>
                            <div class="account-sessions-block">
                              <span class="account-sessions-heading">
                                {t("account.sessionsTitle", {
                                  count: accountStatus().sessions.length,
                                })}
                              </span>
                              <div class="account-sessions-list">
                                <For each={accountStatus().sessions}>
                                  {(sess) => (
                                    <div class="account-session-row">
                                      <span class="account-session-name">
                                        <span>{sess.deviceName || sess.id}</span>
                                        <Show when={sess.current}>
                                          <span class="account-meta-pill">
                                            {t("account.currentSession")}
                                          </span>
                                        </Show>
                                      </span>
                                      <Show when={!sess.current}>
                                        <button
                                          type="button"
                                          class="ghost-btn"
                                          disabled={accountBusy()}
                                          onClick={() => void handleRevokeSession(sess.id)}
                                        >
                                          {t("account.revokeBtn")}
                                        </button>
                                      </Show>
                                    </div>
                                  )}
                                </For>
                              </div>
                            </div>
                          </Show>
                        </>
                      }
                    >
                      <form
                        class="account-inline-form"
                        onSubmit={(e) => void handleUnlockVault(e)}
                      >
                        <div class="settings-row-text">
                          <span class="settings-row-label">{t("account.unlockTitle")}</span>
                          <span class="settings-row-desc">{t("account.unlockDesc")}</span>
                        </div>
                        <div class="account-input-row">
                          <input
                            type="password"
                            class="account-input account-mono"
                            placeholder={t("account.recoveryPlaceholder")}
                            value={recoveryInput()}
                            onInput={(e) => setRecoveryInput(e.currentTarget.value)}
                            disabled={accountBusy()}
                          />
                          <button
                            type="submit"
                            class="ghost-btn"
                            disabled={accountBusy() || !recoveryInput().trim()}
                          >
                            {t("account.unlockBtn")}
                          </button>
                          <button
                            type="button"
                            class="ghost-btn"
                            disabled={accountBusy()}
                            onClick={() => void handleSignOut()}
                          >
                            {t("account.signOutBtn")}
                          </button>
                          <button
                            type="button"
                            class="ghost-btn is-danger"
                            disabled={accountBusy()}
                            onClick={() => void handleDisconnectServer()}
                          >
                            {t("account.disconnectBtn")}
                          </button>
                        </div>
                      </form>
                    </Show>
                  </Show>
                </Show>

                <Show when={accountError() || accountStatus().lastError}>
                  <div class="account-error-note">
                    {accountError() ?? accountStatus().lastError}
                  </div>
                </Show>
              </div>
            </section>
          </Show>

          <footer class="settings-footer">
            <span class="settings-footer-note">
              {resetNotice() ? t("settings.footerRestored") : t("settings.footerLive")}
            </span>
            <div class="settings-footer-actions">
              <Show when={!accountStatus().configured && !showConnectForm()}>
                <button
                  type="button"
                  class="account-footer-link"
                  onClick={() => {
                    setAccountError(null);
                    setShowConnectForm(true);
                  }}
                >
                  {t("account.connectFooter")}
                </button>
              </Show>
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
            </div>
            </footer>
          </div>
          </Match>
        </Switch>
      </main>
    </div>
  );
}
