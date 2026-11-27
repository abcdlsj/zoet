import type {
  HubOpenEvent,
  HubPreviewItem,
  PlaySessionPayload,
  PluginHubSummary,
  TimelineMarker,
} from "@zoet/plugin-sdk";
import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
  Show,
  untrack,
} from "solid-js";
import { BrowseView, type ThumbnailEntry, HOME_TAB, PLUGINS_TAB } from "./components/BrowseView";
import { FloatingOsc, type ActivePopover } from "./components/FloatingOsc";
import { MobilePlayerHud } from "./components/MobilePlayerHud";
import {
  MOBILE_HUB_TAB,
  MOBILE_SETTINGS_TAB,
  MobileShell,
  type BackgroundAudioBanner,
} from "./components/MobileShell";
import { OsdPill, type OsdState } from "./components/OsdPill";
import { PlayerContextMenu } from "./components/PlayerContextMenu";
import { StatsPanel } from "./components/StatsPanel";
import { TopBar } from "./components/TopBar";
import { UpscaleBadge } from "./components/UpscaleBadge";
import {
  classifyPlayWheel,
  createDragGuardState,
  DOUBLE_CLICK_WINDOW_MS,
  dragGuardCancel,
  dragGuardPointerDown,
  dragGuardPointerMove,
  dragGuardPointerUp,
  isActivationClick,
  PLAY_CHROME_SELECTOR,
  SCROLLABLE_PANEL_SELECTOR,
} from "./lib/dragGuard";
import {
  deriveFilename,
  formatSignedSeconds,
  formatSpeed,
  formatTimecode,
} from "./lib/format";
import {
  createHudMachine,
  onHudIdleTimeout,
  onHudPointerMove,
  updateHudLocks,
} from "./lib/hudStateMachine";
import * as ipc from "./lib/ipc";
import {
  buildPlayerContextMenu,
  contextMenuNodesEqual,
  type ContextMenuNode,
} from "./lib/playerContextMenuModel";
import { parsePlayerMenuAction, type PlayerMenuAction } from "./lib/playerMenu";
import { PluginHostBridge } from "./lib/pluginBridge";
import {
  clearRecentMedia,
  isLocalMediaPath,
  loadRecentMedia,
  removeRecentMedia,
  upsertRecentMedia,
} from "./lib/recentStore";
import {
  applyWindowOpacity,
  loadAppSettings,
  normalizeAppSettings,
  saveAppSettings,
  SETTINGS_STORAGE_KEY,
  type AppSettings,
} from "./lib/settingsStore";
import {
  LongPressSpeedController,
  resolveShortcut,
  shouldIgnoreKeyTarget,
  type ShortcutAction,
} from "./lib/shortcuts";
import { upscaleBadge } from "./lib/upscaleBadge";
import {
  INITIAL_SNAPSHOT,
  INITIAL_UPSCALE_STATUS,
  type ActivePluginSession,
  type GlassMaterial,
  type HudEvent,
  type HudGlassSurface,
  type PlaybackSnapshot,
  type PluginDescriptor,
  type RecentMediaItem,
  type UpscalePreset,
  type UpscaleStatus,
  type ViewportRect,
  type WindowMode,
} from "./lib/types";

const OSD_HOLD_MS = 1200;
const SKIP_INTRO_DISMISS_MS = 6000;
const MINI_MARGIN = 24;

const PRESET_LABELS: Record<UpscalePreset, string> = {
  off: "Off",
  animeClean: "Clear Lines",
  animeDenoise: "Denoise & Restore",
  cinemaSharp: "Cinema Sharpness",
};

export function App() {
  const [os, setOs] = createSignal("macos");
  const [glassMaterial, setGlassMaterial] = createSignal<GlassMaterial>("css");
  const [appSettings, setAppSettings] = createSignal<AppSettings>(loadAppSettings());
  const [mode, setMode] = createSignal<WindowMode>("browse");
  const [startupPhase, setStartupPhase] = createSignal<"connecting" | "buffering" | "ready">(
    "ready",
  );
  const streamReady = () => startupPhase() === "ready";
  const [oscLayoutTick, setOscLayoutTick] = createSignal(0);
  let playCanvasEl: HTMLDivElement | undefined;
  let glassSyncRaf: number | undefined;
  const [snapshot, setSnapshot] = createSignal<PlaybackSnapshot>(INITIAL_SNAPSHOT);
  const [upscaleStatus, setUpscaleStatus] = createSignal<UpscaleStatus>(INITIAL_UPSCALE_STATUS);
  const [recentItems, setRecentItems] = createSignal<RecentMediaItem[]>(loadRecentMedia());
  const [thumbnails, setThumbnails] = createSignal<Record<string, ThumbnailEntry>>({});
  const requestedThumbs = new Set<string>();
  const [plugins, setPlugins] = createSignal<PluginDescriptor[]>([]);
  const [hubSummaries, setHubSummaries] = createSignal<Record<string, PluginHubSummary>>({});
  const [activeTab, setActiveTab] = createSignal<string>(HOME_TAB);
  const [mountedPluginIds, setMountedPluginIds] = createSignal<string[]>([]);
  const [busyPluginId, setBusyPluginId] = createSignal<string | null>(null);
  const [activeSession, setActiveSession] = createSignal<ActivePluginSession | null>(null);
  const isIos = () => os() === "ios";
  const pendingHubOpens = new Map<string, HubOpenEvent>();
  const [dragOver, setDragOver] = createSignal(false);
  const [fullscreen, setFullscreen] = createSignal(false);
  const [maximized, setMaximized] = createSignal(false);
  const [pinned, setPinned] = createSignal(false);
  const [activePopover, setActivePopover] = createSignal<ActivePopover>("none");
  const [contextMenu, setContextMenu] = createSignal<{ x: number; y: number } | null>(null);
  const [aspectOverride, setAspectOverride] = createSignal<string | null>(null);
  const [statsOpen, setStatsOpen] = createSignal(false);
  const [dismissedIntroKey, setDismissedIntroKey] = createSignal<string | null>(null);
  const [windowSize, setWindowSize] = createSignal({
    width: window.innerWidth,
    height: window.innerHeight,
  });

  // HUD & cursor auto-hide state machine.
  const [hudMachine, setHudMachine] = createSignal(createHudMachine(false));
  let hideTimer: ReturnType<typeof setTimeout> | undefined;

  // Top-left transient OSD pill state.
  const [osd, setOsd] = createSignal<OsdState>({
    label: "",
    visible: false,
    persistent: false,
  });
  let osdTimer: ReturnType<typeof setTimeout> | undefined;
  let introDismissTimer: ReturnType<typeof setTimeout> | undefined;

  // Anti-accidental-click window drag guard state.
  let dragGuard = createDragGuardState();
  let singleClickTimer: ReturnType<typeof setTimeout> | undefined;

  // Long-press Right Arrow temporary speedup state.
  const longPressCtrl = new LongPressSpeedController({
    getCurrentSpeed: () => snapshot().speed,
    onEnterTempSpeed: (tempSpeed) => {
      void ipc.setSpeed(tempSpeed);
      showOsd(`${formatSpeed(tempSpeed)} »`, "Fast Forward", true);
    },
    onExitTempSpeed: (restoredSpeed) => {
      void ipc.setSpeed(restoredSpeed);
      hidePersistentOsd();
    },
    onShortTapSeek: () => {
      const delta = appSettings().seekStepSeconds;
      void ipc.seekRelative(delta);
      showOsd(formatSignedSeconds(delta), formatTimecode(snapshot().position + delta));
    },
  });

  // The click that activates an inactive window must not also toggle pause (IINA behaviour).
  let windowFocusedAt = -Infinity;

  function ensureActivePluginSession(pluginId: string): ActivePluginSession {
    const sess = activeSession();
    if (!sess || sess.pluginId !== pluginId) {
      throw new Error("Plugin does not own the active playback session");
    }
    return sess;
  }

  const pluginBridge = new PluginHostBridge({
    onPluginPlay: (pluginId, payload) => openPluginSession(pluginId, payload),
    onPluginSetPaused: async (pluginId, paused) => {
      ensureActivePluginSession(pluginId);
      await ipc.setPaused(paused);
    },
    onPluginTogglePause: async (pluginId) => {
      ensureActivePluginSession(pluginId);
      await ipc.togglePause();
    },
    onPluginSeek: async (pluginId, seconds) => {
      ensureActivePluginSession(pluginId);
      await ipc.seekAbsolute(Math.max(0, seconds));
    },
    onPluginSeekRelative: async (pluginId, deltaSeconds) => {
      ensureActivePluginSession(pluginId);
      await ipc.seekRelative(deltaSeconds);
    },
    onPluginSetSpeed: async (pluginId, speed) => {
      ensureActivePluginSession(pluginId);
      const clamped = Math.max(0.25, Math.min(4.0, speed));
      await ipc.setSpeed(clamped);
    },
    onPluginStop: async (pluginId) => {
      const sess = ensureActivePluginSession(pluginId);
      pluginBridge.emitPlaybackEvent(sess.pluginId, "playback:stopped", {
        sessionId: sess.payload.sessionId,
        reason: "user",
        positionSeconds: snapshot().position,
      });
      setActiveSession(null);
      if (mode() !== "browse") {
        setMode("browse");
        await ipc.setWindowMode("browse");
      }
      await ipc.stopPlayback();
    },
    onPluginHubSummary: (pluginId, summary) => {
      setHubSummaries((prev) => ({ ...prev, [pluginId]: summary }));
    },
  });

  const hudVisible = createMemo(() => mode() === "play" && hudMachine().state !== "hidden");

  // Project only context-menu-relevant snapshot fields so 12 Hz progress ticks don't
  // rebuild the menu tree or re-render hovered menu items.
  const menuSnapshot = createMemo(
    () => snapshot(),
    INITIAL_SNAPSHOT,
    {
      equals: (a, b) =>
        a.path === b.path &&
        a.paused === b.paused &&
        a.eofReached === b.eofReached &&
        a.speed === b.speed &&
        a.muted === b.muted &&
        a.audioDelay === b.audioDelay &&
        a.subVisible === b.subVisible &&
        a.subDelay === b.subDelay &&
        a.activeAudioId === b.activeAudioId &&
        a.activeSubId === b.activeSubId &&
        a.tracks === b.tracks,
    },
  );

  const contextMenuNodes = createMemo<ContextMenuNode[]>(
    () => {
      if (!contextMenu()) return [];
      return buildPlayerContextMenu({
        snapshot: menuSnapshot(),
        upscale: upscaleStatus(),
        fullscreen: fullscreen(),
        pinned: pinned(),
        statsVisible: statsOpen(),
        aspectOverride: aspectOverride(),
        seekStepSeconds: appSettings().seekStepSeconds,
        os: os(),
      });
    },
    [],
    { equals: contextMenuNodesEqual },
  );

  const displayTitle = createMemo(() => {
    const sess = activeSession();
    if (sess) {
      return sess.payload.metadata.subtitle
        ? `${sess.payload.metadata.title} · ${sess.payload.metadata.subtitle}`
        : sess.payload.metadata.title;
    }
    return snapshot().title;
  });

  const activeMarkers = createMemo<TimelineMarker[]>(
    () => activeSession()?.payload.markers ?? [],
  );

  const activeCapabilities = createMemo(
    () => activeSession()?.payload.capabilities ?? {},
  );

  // Active intro/outro marker for the bottom-right contextual action pill (DESIGN.md §6.3).
  const activeSkipMarker = createMemo<TimelineMarker | null>(() => {
    if (mode() !== "play") return null;
    const pos = snapshot().position;
    const marker = activeMarkers().find(
      (m) =>
        (m.kind === "intro" || m.kind === "outro") &&
        pos >= m.startSeconds &&
        pos < m.endSeconds - 0.5,
    );
    if (!marker) return null;
    const key = `${activeSession()?.payload.sessionId ?? "local"}:${marker.kind}:${marker.startSeconds}:${marker.endSeconds}`;
    return dismissedIntroKey() === key ? null : marker;
  });

  // Automatically dismiss the Skip Intro / Credits pill after 6 seconds if ignored.
  createEffect(() => {
    const marker = activeSkipMarker();
    if (introDismissTimer) {
      clearTimeout(introDismissTimer);
      introDismissTimer = undefined;
    }
    if (!marker) return;
    const key = `${activeSession()?.payload.sessionId ?? "local"}:${marker.kind}:${marker.startSeconds}:${marker.endSeconds}`;
    introDismissTimer = setTimeout(() => {
      setDismissedIntroKey(key);
      applyHudLockPatch({ hoveringChrome: false });
    }, SKIP_INTRO_DISMISS_MS);
  });

  const miniRect = createMemo<ViewportRect>(() => {
    const { width, height } = windowSize();
    const dims = snapshot().dimensions;
    const maxW = Math.min(320, Math.max(160, width - MINI_MARGIN * 2));
    const maxH = Math.min(180, Math.max(90, height - MINI_MARGIN * 2));
    let w = maxW;
    let h = maxH;
    if (dims && dims.width > 0 && dims.height > 0) {
      const ratio = dims.width / dims.height;
      if (maxW / maxH > ratio) {
        w = Math.round(maxH * ratio);
        h = Math.round(maxH);
      } else {
        w = Math.round(maxW);
        h = Math.round(maxW / ratio);
      }
    }
    return {
      x: Math.max(0, width - w - MINI_MARGIN),
      y: Math.max(0, height - h - MINI_MARGIN),
      width: w,
      height: h,
    };
  });

  function showOsd(label: string, detail?: string, persistent = false) {
    if (osdTimer) clearTimeout(osdTimer);
    setOsd({ label, detail, visible: true, persistent });
    if (!persistent) {
      osdTimer = setTimeout(() => {
        setOsd((prev) => ({ ...prev, visible: false }));
      }, OSD_HOLD_MS);
    }
  }

  function hidePersistentOsd() {
    if (osdTimer) clearTimeout(osdTimer);
    setOsd((prev) => ({ ...prev, visible: false, persistent: false }));
  }

  function cancelHideTimer() {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = undefined;
    }
  }

  function scheduleHideTimer() {
    cancelHideTimer();
    if (mode() !== "play") return;
    const delayMs = appSettings().hudAutoHideMs;
    if (delayMs <= 0) return;
    hideTimer = setTimeout(() => {
      setHudMachine((prev) => onHudIdleTimeout(prev));
    }, delayMs);
  }

  function applyHudLockPatch(patch: Parameters<typeof updateHudLocks>[1]) {
    const res = updateHudLocks(untrack(hudMachine), patch);
    setHudMachine(res.next);
    if (res.shouldCancelHide) {
      cancelHideTimer();
    } else if (res.shouldScheduleHide) {
      scheduleHideTimer();
    }
  }

  createEffect(() => {
    const inPlay = mode() === "play";
    const visible = inPlay ? hudMachine().state !== "hidden" : true;
    void ipc.setHudChromeVisible(visible);
  });

  const isPlaybackPaused = createMemo(() => snapshot().paused || snapshot().eofReached);
  createEffect(() => {
    applyHudLockPatch({ paused: isPlaybackPaused() });
  });

  createEffect(() => {
    applyWindowOpacity(appSettings().windowOpacity);
    pluginBridge.pushTheme();
  });

  // Briefly announce super-resolution pipeline changes (preset, auto-bypass, overload) as OSD;
  // the persistent badge only shows alongside the OSC.
  let lastUpscaleKey: string | null = null;
  createEffect(() => {
    const status = upscaleStatus();
    const key = `${status.selectedPreset}|${status.autoBypassed}|${status.overloadAlert !== null}`;
    const prev = lastUpscaleKey;
    lastUpscaleKey = key;
    if (prev === null || prev === key || untrack(mode) !== "play") return;
    const badge = upscaleBadge(status);
    showOsd("Super-Resolution", badge?.text ?? "Off");
  });

  createEffect(() => {
    if (mode() === "miniPlayer") {
      void ipc.setWindowMode("miniPlayer", miniRect());
    }
  });

  function scheduleGlassSync() {
    if (glassMaterial() === "css") return;
    if (glassSyncRaf !== undefined) {
      cancelAnimationFrame(glassSyncRaf);
    }
    glassSyncRaf = requestAnimationFrame(() => {
      glassSyncRaf = undefined;
      if (mode() !== "play" || !playCanvasEl) {
        void ipc.syncHudGlassSurfaces([]);
        return;
      }
      const nodes = playCanvasEl.querySelectorAll<HTMLElement>("[data-glass-id]");
      const surfaces: HudGlassSurface[] = [];
      for (const el of nodes) {
        const id = el.dataset.glassId;
        if (!id) continue;
        let visible = true;
        if (id === "osc" || id === "popover" || id === "upscale-badge") {
          visible = hudVisible();
        } else if (id === "osd") {
          visible = osd().visible;
        } else if (id === "context-menu") {
          visible = contextMenu() !== null;
        }
        if (!visible) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 2 || rect.height < 2) continue;
        const radius = Number.parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
        surfaces.push({
          id,
          x: rect.left,
          y: rect.top,
          width: rect.width,
          height: rect.height,
          cornerRadius: radius,
          opacity: 1,
        });
      }
      void ipc.syncHudGlassSurfaces(surfaces);
    });
  }

  // Synchronize Play Mode HUD glass rects with native macOS NSGlassEffectView / NSVisualEffectView.
  createEffect(() => {
    void glassMaterial();
    void mode();
    void hudVisible();
    void osd();
    void activePopover();
    void contextMenu();
    void activeSkipMarker();
    void upscaleStatus();
    void dragOver();
    void windowSize();
    void oscLayoutTick();
    void statsOpen();
    scheduleGlassSync();
  });

  // Lazily request disk-cached preview thumbnails for Browse Mode cards without slowing cold start.
  createEffect(() => {
    const items = recentItems();
    const visible = mode() !== "play" && activeTab() === HOME_TAB;
    if (!visible || items.length === 0) return;

    const pending = items.filter((item) => !requestedThumbs.has(item.path));
    if (pending.length === 0) return;

    for (const item of pending) {
      requestedThumbs.add(item.path);
    }

    setThumbnails((prev) => {
      const next = { ...prev };
      for (const item of pending) {
        if (!next[item.path]) {
          next[item.path] = { status: "loading" };
        }
      }
      return next;
    });

    // Defer extraction until after first paint so Browse Mode opens instantaneously.
    const timer = setTimeout(() => {
      for (const item of pending) {
        void ipc
          .getMediaThumbnail(item.path)
          .then((url) => {
            setThumbnails((prev) => ({
              ...prev,
              [item.path]: url ? { status: "ready", url } : { status: "error" },
            }));
          })
          .catch(() => {
            setThumbnails((prev) => ({
              ...prev,
              [item.path]: { status: "error" },
            }));
          });
      }
    }, 0);

    onCleanup(() => clearTimeout(timer));
  });

  function persistRecent(snap: PlaybackSnapshot) {
    if (
      !appSettings().rememberRecent ||
      !snap.path ||
      activeSession() ||
      !isLocalMediaPath(snap.path)
    ) {
      return;
    }
    setRecentItems((prev) =>
      upsertRecentMedia(prev, {
        path: snap.path!,
        title: snap.title || deriveFilename(snap.path!),
        lastPosition: snap.position,
        duration: snap.duration,
        updatedAt: Date.now(),
      }),
    );
  }

  function handleRemoveRecent(path: string) {
    setRecentItems((prev) => removeRecentMedia(prev, path));
  }

  function handleClearRecent() {
    clearRecentMedia();
    setRecentItems([]);
  }

  function handleSelectTab(tabId: string) {
    if (
      tabId === HOME_TAB ||
      tabId === PLUGINS_TAB ||
      tabId === MOBILE_HUB_TAB ||
      tabId === MOBILE_SETTINGS_TAB
    ) {
      setActiveTab(tabId);
      if (isIos() && tabId === MOBILE_HUB_TAB) {
        try {
          localStorage.setItem("zoet.mobileLastTab.v1", tabId);
        } catch {
          // Ignore storage restrictions.
        }
      }
      return;
    }
    const plugin = plugins().find((p) => p.id === tabId);
    if (!plugin?.enabled) return;
    setActiveTab(tabId);
    if (isIos()) {
      try {
        localStorage.setItem("zoet.mobileLastTab.v1", tabId);
      } catch {
        // Ignore storage restrictions.
      }
    }
    if (!mountedPluginIds().includes(tabId)) {
      setMountedPluginIds((prev) => [...prev, tabId]);
    }
  }

  function handleRegisterPluginIframe(pluginId: string, iframe: HTMLIFrameElement, loaded = false) {
    pluginBridge.registerIframe(pluginId, iframe);
    if (loaded) {
      const pending = pendingHubOpens.get(pluginId);
      if (pending) {
        pendingHubOpens.delete(pluginId);
        pluginBridge.emitHubOpen(pluginId, pending);
      }
    }
  }

  function handleOpenHubItem(
    pluginId: string,
    item: HubPreviewItem,
    actionOverride?: "open" | "play",
  ) {
    const actionKind = actionOverride ?? item.actionKind ?? "open";
    const ev: HubOpenEvent = { itemId: item.id, actionKind };
    if (actionKind === "open") {
      handleSelectTab(pluginId);
    } else if (!mountedPluginIds().includes(pluginId)) {
      setMountedPluginIds((prev) => [...prev, pluginId]);
    }
    pendingHubOpens.set(pluginId, ev);
    // Deliver immediately if the iframe is already mounted and listening; otherwise
    // `handleRegisterPluginIframe(..., true)` flushes it on load.
    if (mountedPluginIds().includes(pluginId)) {
      pendingHubOpens.delete(pluginId);
      pluginBridge.emitHubOpen(pluginId, ev);
    }
  }

  function handleUpdateMobileSettings(patch: Partial<AppSettings>) {
    const next = saveAppSettings({ ...appSettings(), ...patch });
    applyExternalSettings(next);
  }

  const backgroundAudioBanner = createMemo<BackgroundAudioBanner | null>(() => {
    const sess = activeSession();
    if (!sess || sess.payload.presentation !== "background") return null;
    return {
      pluginId: sess.pluginId,
      title: sess.payload.metadata.title,
      subtitle: sess.payload.metadata.subtitle,
      posterUrl: sess.payload.metadata.posterUrl,
      paused: snapshot().paused,
    };
  });

  /** Tears down a plugin's iframe so its next open starts from a clean load. */
  function unmountPlugin(pluginId: string) {
    pluginBridge.unregisterIframe(pluginId);
    setMountedPluginIds((prev) => prev.filter((id) => id !== pluginId));
    if (activeTab() === pluginId) {
      setActiveTab(isIos() ? MOBILE_HUB_TAB : PLUGINS_TAB);
    }
  }

  async function handleTogglePluginEnabled(pluginId: string, enabled: boolean) {
    setBusyPluginId(pluginId);
    try {
      setPlugins(await ipc.setPluginEnabled(pluginId, enabled));
      if (!enabled) unmountPlugin(pluginId);
    } catch (err) {
      console.error("Failed to update plugin state", err);
    } finally {
      setBusyPluginId(null);
    }
  }

  async function handleClearPluginData(pluginId: string) {
    setBusyPluginId(pluginId);
    try {
      await ipc.clearPluginData(pluginId);
      setHubSummaries((prev) => {
        const next = { ...prev };
        delete next[pluginId];
        return next;
      });
      unmountPlugin(pluginId);
    } catch (err) {
      console.error("Failed to clear plugin data", err);
    } finally {
      setBusyPluginId(null);
    }
  }

  function handleHudEvent(event: HudEvent) {
    const sess = activeSession();
    switch (event.kind) {
      case "progress":
        setSnapshot((prev) => ({
          ...prev,
          position: event.position,
          duration: event.duration,
          cacheTime: event.cacheTime,
          paused: event.paused,
        }));
        break;
      case "stateChanged":
        setSnapshot(event.snapshot);
        if (event.snapshot.path && event.snapshot.duration > 0) {
          persistRecent(event.snapshot);
        }
        if (sess?.payload.presentation === "background") {
          pluginBridge.emitPlaybackEvent(sess.pluginId, "playback:progress", {
            sessionId: sess.payload.sessionId,
            positionSeconds: event.snapshot.position,
            durationSeconds: event.snapshot.duration,
            paused: event.snapshot.paused,
            volume: event.snapshot.volume,
            speed: event.snapshot.speed,
            audioTrackId: event.snapshot.activeAudioId,
            subtitleTrackId: event.snapshot.activeSubId,
          });
        }
        break;
      case "fileLoaded":
        if (startupPhase() === "connecting") {
          setStartupPhase("buffering");
        }
        if (!sess || sess.payload.presentation !== "background") {
          setMode("play");
        }
        if (sess) {
          pluginBridge.emitPlaybackEvent(sess.pluginId, "playback:started", {
            sessionId: sess.payload.sessionId,
          });
        }
        break;
      case "playbackReady":
        setStartupPhase("ready");
        if (!sess || sess.payload.presentation !== "background") {
          const title =
            displayTitle() ||
            snapshot().title ||
            (snapshot().path ? deriveFilename(snapshot().path!) : "");
          if (title) showOsd(title);
          scheduleHideTimer();
        }
        break;
      case "endFile":
        if (event.reason === "error" && event.error) {
          if (!sess || sess.payload.presentation !== "background") {
            showOsd("Playback Error", event.error);
          }
          if (sess) {
            pluginBridge.emitPlaybackEvent(sess.pluginId, "playback:error", {
              sessionId: sess.payload.sessionId,
              code: "PLAYBACK_ERROR",
              message: event.error,
            });
          }
        } else if (event.reason === "eof") {
          if (!sess || sess.payload.presentation !== "background") {
            showOsd("Playback Ended");
          }
          if (sess) {
            pluginBridge.emitPlaybackEvent(sess.pluginId, "playback:stopped", {
              sessionId: sess.payload.sessionId,
              reason: "eof",
              positionSeconds: snapshot().position,
            });
          }
        }
        break;
      case "videoDimensionsChanged":
        setSnapshot((prev) => ({ ...prev, dimensions: event.dimensions }));
        break;
      case "seekCompleted":
        setSnapshot((prev) => ({ ...prev, position: event.position }));
        if (sess?.payload.presentation === "background") {
          const snap = snapshot();
          pluginBridge.emitPlaybackEvent(sess.pluginId, "playback:progress", {
            sessionId: sess.payload.sessionId,
            positionSeconds: event.position,
            durationSeconds: snap.duration,
            paused: snap.paused,
            volume: snap.volume,
            speed: snap.speed,
            audioTrackId: snap.activeAudioId,
            subtitleTrackId: snap.activeSubId,
          });
        }
        break;
      case "upscaleStatusChanged":
        setUpscaleStatus(event.status);
        break;
    }
  }

  async function openPath(path: string, startPosition?: number) {
    const title = deriveFilename(path);
    setActiveSession(null);
    setDismissedIntroKey(null);
    setActivePopover("none");
    setContextMenu(null);
    setAspectOverride(null);
    setStartupPhase("connecting");
    setMode("play");
    setHudMachine(createHudMachine(false));
    scheduleHideTimer();
    try {
      await ipc.openMedia(path, { startPosition, title });
      const defaultSpeed = appSettings().defaultSpeed;
      if (Math.abs(defaultSpeed - 1) > 0.01) {
        await ipc.setSpeed(defaultSpeed);
      }
      if (appSettings().rememberRecent && isLocalMediaPath(path)) {
        setRecentItems((prev) =>
          upsertRecentMedia(prev, {
            path,
            title,
            lastPosition: startPosition ?? 0,
            duration: 0,
            updatedAt: Date.now(),
          }),
        );
      }
    } catch (err) {
      showOsd("Failed to Open", String(err));
      setMode("browse");
    }
  }

  async function openPluginSession(pluginId: string, payload: PlaySessionPayload) {
    const prevSess = activeSession();
    if (prevSess && prevSess.payload.sessionId !== payload.sessionId) {
      pluginBridge.emitPlaybackEvent(prevSess.pluginId, "playback:stopped", {
        sessionId: prevSess.payload.sessionId,
        reason: "user",
        positionSeconds: snapshot().position,
      });
    }

    const isBackground = payload.presentation === "background";
    setActiveSession({ pluginId, payload });
    setDismissedIntroKey(null);
    setActivePopover("none");
    setContextMenu(null);
    setAspectOverride(null);
    if (!isBackground) {
      setStartupPhase("connecting");
      setMode("play");
      setHudMachine(createHudMachine(false));
      scheduleHideTimer();
    }

    const title = payload.metadata.subtitle
      ? `${payload.metadata.title} · ${payload.metadata.subtitle}`
      : payload.metadata.title;

    await ipc.pluginPlayMedia(pluginId, {
      url: payload.source.url,
      headers: payload.source.headers,
      title,
      subtitle: payload.metadata.subtitle,
      posterUrl: payload.metadata.posterUrl,
      startPosition: payload.startPosition,
      speed: payload.speed,
      audioOnly: isBackground,
      audioTrackId: payload.audioTrackId,
      subtitleTrackId:
        payload.subtitleTrackId === null ? 0 : payload.subtitleTrackId,
      externalSubtitles: payload.externalSubtitles,
    });
  }

  function applyExternalSettings(incoming: AppSettings) {
    const prev = appSettings();
    const next = normalizeAppSettings(incoming);
    setAppSettings(next);
    setRecentItems(loadRecentMedia());
    if (next.theme !== prev.theme) {
      void ipc.setWindowTheme(next.theme);
      pluginBridge.pushTheme();
    }
    if (next.autoFitWindow !== prev.autoFitWindow) {
      void ipc.setAutoFitWindow(next.autoFitWindow);
    }
    if (next.defaultUpscale !== prev.defaultUpscale && mode() !== "play") {
      void ipc.setUpscalePreset(next.defaultUpscale).then(setUpscaleStatus);
    }
    if (next.hudAutoHideMs !== prev.hudAutoHideMs && mode() === "play") {
      if (next.hudAutoHideMs <= 0) {
        cancelHideTimer();
        setHudMachine((m) => (m.state === "hidden" ? { ...m, state: "visible" } : m));
      } else {
        scheduleHideTimer();
      }
    }
  }

  async function handleOpenDialog() {
    const picked = await ipc.pickVideoFile();
    if (picked) {
      await openPath(picked);
    }
  }

  async function enterMiniPlayer() {
    if (!snapshot().path) {
      setMode("browse");
      await ipc.setWindowMode("browse");
      return;
    }
    setActivePopover("none");
    cancelHideTimer();
    if (fullscreen()) {
      await ipc.setWindowFullscreen(false);
      setFullscreen(false);
    }
    setMode("miniPlayer");
    await ipc.setWindowMode("miniPlayer", miniRect());
  }

  async function expandFromMiniPlayer() {
    setMode("play");
    await ipc.setWindowMode("play");
    setHudMachine(createHudMachine(snapshot().paused));
    scheduleHideTimer();
  }

  async function stopAndReturnToBrowse() {
    const sess = activeSession();
    if (sess) {
      pluginBridge.emitPlaybackEvent(sess.pluginId, "playback:stopped", {
        sessionId: sess.payload.sessionId,
        reason: "user",
        positionSeconds: snapshot().position,
      });
    } else {
      persistRecent(snapshot());
    }
    setActivePopover("none");
    setContextMenu(null);
    cancelHideTimer();
    if (fullscreen()) {
      await ipc.setWindowFullscreen(false);
      setFullscreen(false);
    }
    setStartupPhase("connecting");
    setMode("browse");
    await ipc.setWindowMode("browse");
    await ipc.stopPlayback();
    if (sess) {
      setActiveSession(null);
    }
  }

  async function skipActiveMarker() {
    const marker = activeSkipMarker();
    if (!marker) return;
    const key = `${activeSession()?.payload.sessionId ?? "local"}:${marker.kind}:${marker.startSeconds}:${marker.endSeconds}`;
    setDismissedIntroKey(key);
    applyHudLockPatch({ hoveringChrome: false });
    if (marker.kind === "outro" && activeCapabilities().canNext) {
      triggerPluginEpisode("next");
      return;
    }
    await ipc.seekAbsolute(marker.endSeconds);
    showOsd(
      marker.kind === "outro" ? "Skipped Credits" : "Skipped Intro",
      formatTimecode(marker.endSeconds),
    );
  }

  async function selectUpscalePreset(preset: UpscalePreset) {
    try {
      // The upscale-status effect announces the change as OSD.
      setUpscaleStatus(await ipc.setUpscalePreset(preset));
    } catch (err) {
      showOsd("Upscale Error", String(err));
    }
  }

  async function toggleSplitCompare(enabled: boolean) {
    try {
      const next = await ipc.setUpscaleSplitCompare(enabled);
      setUpscaleStatus(next);
      showOsd("A/B Split Compare", enabled ? "On" : "Off");
    } catch (err) {
      showOsd("Split Compare Error", String(err));
    }
  }

  async function handleDowngradeUpscale() {
    applyHudLockPatch({ hoveringChrome: false });
    const next = await ipc.downgradeUpscale();
    setUpscaleStatus(next);
    showOsd("Super-Resolution Downgraded", PRESET_LABELS[next.selectedPreset]);
  }

  async function handleDismissOverload() {
    applyHudLockPatch({ hoveringChrome: false });
    const next = await ipc.dismissUpscaleOverload();
    setUpscaleStatus(next);
  }

  function triggerPluginEpisode(direction: "next" | "prev") {
    const sess = activeSession();
    if (!sess) return;
    pluginBridge.emitPlaybackEvent(
      sess.pluginId,
      direction === "next" ? "playback:next" : "playback:prev",
      { sessionId: sess.payload.sessionId },
    );
    showOsd(direction === "next" ? "Next Episode" : "Previous Episode");
  }

  async function toggleFullscreen() {
    const next = await ipc.toggleWindowFullscreen();
    setFullscreen(next);
    showOsd(next ? "Fullscreen" : "Windowed");
  }

  async function togglePin() {
    const next = !pinned();
    setPinned(next);
    await ipc.setWindowAlwaysOnTop(next);
    showOsd(next ? "Pinned on Top" : "Unpinned");
  }

  async function adjustSpeed(delta: number) {
    const next = Math.max(0.25, Math.min(4.0, Math.round((snapshot().speed + delta) * 100) / 100));
    await ipc.setSpeed(next);
    showOsd("Speed", formatSpeed(next));
  }

  async function adjustVolume(delta: number) {
    const next = Math.max(0, Math.min(200, Math.round(snapshot().volume + delta)));
    await ipc.setVolume(next);
    showOsd("Volume", `${next}%`);
  }

  function toggleStats() {
    setStatsOpen((open) => !open);
  }

  async function captureScreenshot() {
    if (!snapshot().path) return;
    try {
      const path = await ipc.takeScreenshot();
      if (path) showOsd("Screenshot Saved", deriveFilename(path));
    } catch (err) {
      showOsd("Screenshot Failed", String(err));
    }
  }

  async function loadExternalSubtitle() {
    const picked = await ipc.pickSubtitleFile();
    if (!picked) return;
    try {
      await ipc.addSubtitleFile(picked);
      showOsd("Subtitle Loaded", deriveFilename(picked));
    } catch (err) {
      showOsd("Subtitle Error", String(err));
    }
  }

  async function copyToClipboard(label: string, text: string) {
    try {
      await ipc.copyText(text);
      showOsd(label, text.length > 48 ? `${text.slice(0, 45)}…` : text);
    } catch (err) {
      showOsd("Copy Failed", String(err));
    }
  }

  /** Runs a native context-menu selection, reusing shortcut handlers where they exist. */
  async function runPlayerMenuAction(action: PlayerMenuAction) {
    const snap = snapshot();
    switch (action.type) {
      case "togglePause":
        return runShortcutAction({ type: "togglePause" });
      case "stop":
        return stopAndReturnToBrowse();
      case "seek":
        return runShortcutAction({ type: "seekRelative", delta: action.delta });
      case "frameStep":
      case "frameBackStep":
      case "resetSpeed":
        return runShortcutAction({ type: action.type });
      case "speed":
        await ipc.setSpeed(action.speed);
        return showOsd("Speed", formatSpeed(action.speed));
      case "speedDelta":
        return adjustSpeed(action.delta);
      case "audioTrack":
        await ipc.setAudioTrack(action.id);
        return showOsd("Audio", action.id === null ? "Off" : `Track ${action.id}`);
      case "cycleAudio":
        return runShortcutAction({ type: "cycleAudioTrack", forward: true });
      case "mute":
        return runShortcutAction({ type: "toggleMute" });
      case "volume":
        return adjustVolume(action.delta);
      case "audioDelay": {
        const next = Math.round((snap.audioDelay + action.delta) * 10) / 10;
        await ipc.addAudioDelay(action.delta);
        return showOsd("Audio Delay", formatSignedSeconds(next));
      }
      case "audioDelayReset":
        await ipc.setAudioDelay(0);
        return showOsd("Audio Delay", formatSignedSeconds(0));
      case "subTrack":
        await ipc.setSubTrack(action.id);
        return showOsd("Subtitles", action.id === null ? "Off" : `Track ${action.id}`);
      case "subVisibility":
        return runShortcutAction({ type: "toggleSubVisibility" });
      case "cycleSub":
        return runShortcutAction({ type: "cycleSubTrack", forward: true });
      case "subLoad":
        return loadExternalSubtitle();
      case "subDelay":
        return runShortcutAction({ type: "subDelayDelta", delta: action.delta });
      case "subDelayReset":
        await ipc.setSubDelay(0);
        return showOsd("Subtitle Delay", formatSignedSeconds(0));
      case "aspect":
        setAspectOverride(action.aspect);
        await ipc.setAspectOverride(action.aspect);
        return showOsd("Aspect Ratio", action.aspect ?? "Default");
      case "scale":
        return runShortcutAction({ type: "scaleWindow", multiplier: action.multiplier });
      case "screenshot":
        return captureScreenshot();
      case "upscale":
        return selectUpscalePreset(action.preset);
      case "splitCompare":
        return toggleSplitCompare(!upscaleStatus().splitCompare);
      case "fullscreen":
        return toggleFullscreen();
      case "pin":
        return togglePin();
      case "miniPlayer":
        return enterMiniPlayer();
      case "stats":
        return toggleStats();
      case "copyTimestamp":
        return copyToClipboard("Copied Timestamp", formatTimecode(snap.position));
      case "copyPath":
        if (snap.path) return copyToClipboard("Copied Path", snap.path);
        return;
    }
  }

  function closeContextMenu() {
    if (!contextMenu()) return;
    setContextMenu(null);
    applyHudLockPatch({ popoverOpen: activePopover() !== "none" });
  }

  function handleCanvasContextMenu(e: MouseEvent) {
    e.preventDefault();
    if (mode() !== "play") return;
    dragGuard = dragGuardCancel(dragGuard);
    if (activePopover() !== "none") {
      setActivePopover("none");
    }
    setContextMenu({ x: e.clientX, y: e.clientY });
    applyHudLockPatch({ popoverOpen: true });
  }

  function handleCanvasPointerMove(e: PointerEvent) {
    const hudRes = onHudPointerMove(hudMachine(), e.clientX, e.clientY);
    setHudMachine(hudRes.next);
    if (hudRes.shouldScheduleHide) {
      scheduleHideTimer();
    }

    const dragRes = dragGuardPointerMove(dragGuard, e.clientX, e.clientY);
    dragGuard = dragRes.next;
    if (dragRes.shouldStartNativeDrag) {
      if (singleClickTimer) {
        clearTimeout(singleClickTimer);
        singleClickTimer = undefined;
      }
      // Native window dragging absorbs the OS mouseup on macOS, so clear local drag state.
      dragGuard = dragGuardCancel(dragGuard);
      void ipc.startWindowDragging();
    }
  }

  function handleCanvasPointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest(PLAY_CHROME_SELECTOR)) {
      dragGuard = dragGuardCancel(dragGuard);
      return;
    }
    if (contextMenu() !== null) {
      dragGuard = dragGuardCancel(dragGuard);
      closeContextMenu();
      return;
    }
    if (activePopover() !== "none") {
      dragGuard = dragGuardCancel(dragGuard);
      setActivePopover("none");
      applyHudLockPatch({ popoverOpen: false });
      return;
    }
    const suppressClick = isActivationClick(
      document.hasFocus(),
      performance.now() - windowFocusedAt,
    );
    dragGuard = dragGuardPointerDown(dragGuard, e.clientX, e.clientY, suppressClick);
  }

  function handleCanvasPointerUp(e: PointerEvent) {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest(PLAY_CHROME_SELECTOR)) {
      dragGuard = dragGuardCancel(dragGuard);
      return;
    }
    const { next, result } = dragGuardPointerUp(dragGuard, Date.now());
    dragGuard = next;

    if (result === "double-click") {
      if (singleClickTimer) {
        clearTimeout(singleClickTimer);
        singleClickTimer = undefined;
      }
      void toggleFullscreen();
    } else if (result === "pending-single-click") {
      singleClickTimer = setTimeout(() => {
        singleClickTimer = undefined;
        void ipc.togglePause();
        showOsd(snapshot().paused ? "Play" : "Pause");
      }, DOUBLE_CLICK_WINDOW_MS);
    }
  }

  function handleCanvasPointerCancel() {
    dragGuard = dragGuardCancel(dragGuard);
  }

  /**
   * Buttons and the volume slider keep keyboard focus after a pointer click, so Space would
   * re-activate the last clicked button and arrows would move the slider instead of seeking.
   * Drop pointer-acquired focus inside the player so shortcuts always reach the player.
   */
  function releasePointerFocus() {
    const el = document.activeElement as HTMLElement | null;
    if (!el || !playCanvasEl?.contains(el)) return;
    if (el.tagName === "BUTTON" || (el instanceof HTMLInputElement && el.type === "range")) {
      el.blur();
    }
  }

  async function executeShortcut(e: KeyboardEvent) {
    const target = e.target as HTMLElement | null;
    if (shouldIgnoreKeyTarget(target?.tagName, Boolean(target?.isContentEditable))) return;

    if (longPressCtrl.handleKeyDown(e, mode() === "play")) {
      e.preventDefault();
      return;
    }

    const action = resolveShortcut(e, mode() === "play");
    if (!action) return;
    e.preventDefault();
    await runShortcutAction(action);
  }

  async function runShortcutAction(action: ShortcutAction) {
    switch (action.type) {
      case "openFile":
        await handleOpenDialog();
        break;
      case "openSettings":
        await ipc.openSettingsWindow();
        break;
      case "toggleAlwaysOnTop":
        await togglePin();
        break;
      case "togglePause":
        await ipc.togglePause();
        showOsd(snapshot().paused ? "Play" : "Pause");
        break;
      case "seekRelative": {
        const delta =
          Math.abs(action.delta) === 5
            ? Math.sign(action.delta) * appSettings().seekStepSeconds
            : action.delta;
        await ipc.seekRelative(delta);
        showOsd(
          formatSignedSeconds(delta),
          formatTimecode(Math.max(0, snapshot().position + delta)),
        );
        break;
      }
      case "frameStep":
        await ipc.frameStep();
        showOsd("Next Frame");
        break;
      case "frameBackStep":
        await ipc.frameBackStep();
        showOsd("Previous Frame");
        break;
      case "volumeDelta":
        await adjustVolume(action.delta);
        break;
      case "toggleMute":
        await ipc.toggleMute();
        showOsd(snapshot().muted ? "Unmuted" : "Muted");
        break;
      case "speedDelta":
        await adjustSpeed(action.delta);
        break;
      case "resetSpeed":
        await ipc.setSpeed(1.0);
        showOsd("Speed", "1.0x");
        break;
      case "toggleSubVisibility":
        await ipc.toggleSubVisibility();
        showOsd(snapshot().subVisible ? "Subtitles Off" : "Subtitles On");
        break;
      case "cycleSubTrack":
        await ipc.cycleSubTrack(action.forward);
        showOsd("Subtitle Track");
        break;
      case "cycleAudioTrack":
        await ipc.cycleAudioTrack(action.forward);
        showOsd("Audio Track");
        break;
      case "subDelayDelta": {
        const next = Math.round((snapshot().subDelay + action.delta) * 10) / 10;
        await ipc.addSubDelay(action.delta);
        showOsd("Subtitle Delay", formatSignedSeconds(next));
        break;
      }
      case "toggleFullscreen":
        await toggleFullscreen();
        break;
      case "scaleWindow":
        await ipc.scaleWindowToVideo(action.multiplier);
        showOsd("Window Size", `${Math.round(action.multiplier * 100)}%`);
        break;
      case "skipIntro":
        await skipActiveMarker();
        break;
      case "toggleStats":
        toggleStats();
        break;
      case "screenshot":
        await captureScreenshot();
        break;
      case "escape":
        if (contextMenu() !== null) {
          closeContextMenu();
        } else if (activePopover() !== "none") {
          setActivePopover("none");
          applyHudLockPatch({ popoverOpen: false });
        } else if (statsOpen()) {
          setStatsOpen(false);
        } else if (fullscreen()) {
          await toggleFullscreen();
        } else {
          await enterMiniPlayer();
        }
        break;
    }
  }

  async function handleToggleMaximize() {
    const next = await ipc.toggleMaximizeWindow();
    setMaximized(next);
  }

  function handleKeyUp(e: KeyboardEvent) {
    longPressCtrl.handleKeyUp(e.key, mode() === "play");
  }

  onMount(() => {
    const onResize = () => {
      setWindowSize({ width: window.innerWidth, height: window.innerHeight });
      void ipc.isWindowFullscreen().then((fs) => setFullscreen(fs));
      if (os() !== "macos") {
        void ipc.isWindowMaximized().then((m) => setMaximized(m));
      }
    };
    const themeMedia = window.matchMedia("(prefers-color-scheme: dark)");
    const onThemeChange = () => pluginBridge.pushTheme();

    const onWindowFocus = () => {
      windowFocusedAt = performance.now();
    };
    const onWindowBlur = () => {
      dragGuard = dragGuardCancel(dragGuard);
      applyHudLockPatch({ hoveringChrome: false });
      if (singleClickTimer) {
        clearTimeout(singleClickTimer);
        singleClickTimer = undefined;
      }
      longPressCtrl.handleKeyUp("ArrowRight", mode() === "play");
    };
    const onWindowWheel = (e: WheelEvent) => {
      if (mode() !== "play") return;
      const target = e.target as HTMLElement | null;
      const decision = classifyPlayWheel({
        inPlayMode: true,
        insideScrollablePanel: Boolean(target?.closest(SCROLLABLE_PANEL_SELECTOR)),
        popoverOpen: activePopover() !== "none",
        statsOpen: statsOpen(),
        deltaX: e.deltaX,
        deltaY: e.deltaY,
      });
      if (decision === "consume") {
        e.preventDefault();
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === SETTINGS_STORAGE_KEY && e.newValue) {
        try {
          applyExternalSettings(JSON.parse(e.newValue));
        } catch {
          // Ignore malformed settings payloads.
        }
      } else if (e.key === "zoet.recentMedia.v1") {
        setRecentItems(loadRecentMedia());
      }
    };
    const onAnyPointerUp = () => setTimeout(releasePointerFocus, 0);
    window.addEventListener("focus", onWindowFocus);
    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("wheel", onWindowWheel, { passive: false });
    window.addEventListener("storage", onStorage);
    window.addEventListener("pointerup", onAnyPointerUp, true);
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", executeShortcut);
    window.addEventListener("keyup", handleKeyUp);
    themeMedia.addEventListener("change", onThemeChange);
    void ipc.setWindowTheme(appSettings().theme);
    void ipc.setAutoFitWindow(appSettings().autoFitWindow);

    let unlistenDrop: (() => void) | undefined;
    let unlistenPluginProgress: (() => void) | undefined;
    let unlistenUpscale: (() => void) | undefined;
    let unlistenMenu: (() => void) | undefined;
    let unlistenSettings: (() => void) | undefined;
    let unlistenHubSummary: (() => void) | undefined;
    let unlistenIosRemote: (() => void) | undefined;
    let disposed = false;

    void (async () => {
      const [
        dropCleanup,
        progressCleanup,
        upscaleCleanup,
        menuCleanup,
        settingsCleanup,
        hubSummaryCleanup,
        iosRemoteCleanup,
      ] = await Promise.all([
        ipc.listenFileDrop(
          (hovering) => setDragOver(hovering),
          (paths) => {
            if (paths[0]) void openPath(paths[0]);
          },
        ),
        ipc.listenPluginProgress((progress) => {
          const sess = activeSession();
          if (!sess) return;
          pluginBridge.emitPlaybackEvent(sess.pluginId, "playback:progress", {
            sessionId: sess.payload.sessionId,
            positionSeconds: progress.position,
            durationSeconds: progress.duration,
            paused: progress.paused,
            volume: progress.volume,
            speed: snapshot().speed,
            audioTrackId: progress.activeAudioId,
            subtitleTrackId: progress.activeSubId,
          });
        }),
        ipc.listenUpscaleStatus((status) => setUpscaleStatus(status)),
        ipc.listenPlayerMenuActions((id) => {
          const action = parsePlayerMenuAction(id);
          if (action && mode() === "play") void runPlayerMenuAction(action);
        }),
        ipc.listenSettingsChanged((incoming) => applyExternalSettings(incoming)),
        ipc.listenHubSummaryUpdated((pluginId, summary) => {
          setHubSummaries((prev) => ({ ...prev, [pluginId]: summary }));
        }),
        ipc.listenIosRemoteCommand((command) => {
          if (command === "next") triggerPluginEpisode("next");
          else if (command === "prev") triggerPluginEpisode("prev");
          else if (command === "togglePause") void ipc.togglePause();
          else if (command === "play") void ipc.setPaused(false);
          else if (command === "pause") void ipc.setPaused(true);
        }),
      ]);

      if (disposed) {
        dropCleanup();
        progressCleanup();
        upscaleCleanup();
        menuCleanup();
        settingsCleanup();
        hubSummaryCleanup();
        iosRemoteCleanup();
        return;
      }
      unlistenMenu = menuCleanup;
      unlistenDrop = dropCleanup;
      unlistenPluginProgress = progressCleanup;
      unlistenUpscale = upscaleCleanup;
      unlistenSettings = settingsCleanup;
      unlistenHubSummary = hubSummaryCleanup;
      unlistenIosRemote = iosRemoteCleanup;

      const [info, pluginList, initialSummaries, initialUpscale, initialSnap] = await Promise.all([
        ipc.getPlatformInfo(),
        ipc.listPlugins(),
        ipc.listPluginHubSummaries(),
        ipc.getUpscaleStatus(),
        ipc.subscribePlayerEvents(handleHudEvent),
      ]);
      if (disposed) return;

      setOs(info.os);
      document.documentElement.dataset.platform = info.os;
      if (info.os !== "macos" && info.os !== "ios") {
        void ipc.isWindowMaximized().then((m) => setMaximized(m));
      }
      setGlassMaterial(info.glassMaterial);
      document.documentElement.dataset.glass = info.glassMaterial;
      pluginBridge.pushTheme();
      setPlugins(pluginList);
      setHubSummaries(initialSummaries);
      setUpscaleStatus(initialUpscale);

      if (info.os === "ios") {
        const enabledIds = pluginList.filter((p) => p.enabled).map((p) => p.id);
        // Keep enabled plugins warm on iOS so Hub content summaries refresh automatically
        // and tab switching between Hub, Emby, and Podcasts is instant.
        setMountedPluginIds(enabledIds);
        const pref = appSettings().mobileLaunchTarget;
        if (pref === "last") {
          let last: string | null = null;
          try {
            last = localStorage.getItem("zoet.mobileLastTab.v1");
          } catch {
            last = null;
          }
          setActiveTab(last && enabledIds.includes(last) ? last : MOBILE_HUB_TAB);
        } else if (pref !== "hub" && enabledIds.includes(pref)) {
          setActiveTab(pref);
        } else {
          setActiveTab(MOBILE_HUB_TAB);
        }
      }
      if (initialSnap) {
        setSnapshot(initialSnap);
      }
      const initialPreset =
        info.startupUpscale ??
        (appSettings().defaultUpscale !== "off" ? appSettings().defaultUpscale : null);
      if (initialPreset) {
        const st = await ipc.setUpscalePreset(initialPreset);
        setUpscaleStatus(st);
      }
      if (info.startupSplitCompare) {
        const st = await ipc.setUpscaleSplitCompare(true);
        setUpscaleStatus(st);
      }
      if (info.startupFile) {
        await openPath(info.startupFile);
      }
    })();

    onCleanup(() => {
      disposed = true;
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", executeShortcut);
      window.removeEventListener("keyup", handleKeyUp);
      themeMedia.removeEventListener("change", onThemeChange);
      unlistenDrop?.();
      unlistenPluginProgress?.();
      unlistenUpscale?.();
      unlistenMenu?.();
      unlistenSettings?.();
      unlistenHubSummary?.();
      unlistenIosRemote?.();
      pluginBridge.dispose();
      cancelHideTimer();
      if (osdTimer) clearTimeout(osdTimer);
      if (introDismissTimer) clearTimeout(introDismissTimer);
      if (singleClickTimer) clearTimeout(singleClickTimer);
      if (glassSyncRaf !== undefined) cancelAnimationFrame(glassSyncRaf);
      longPressCtrl.dispose();
      window.removeEventListener("focus", onWindowFocus);
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("wheel", onWindowWheel);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pointerup", onAnyPointerUp, true);
    });
  });

  return (
    <div
      class="app-shell"
      classList={{
        "mode-play": mode() === "play",
        "mode-browse": mode() !== "play",
        "is-fullscreen": fullscreen(),
        "is-maximized": maximized(),
        "cursor-hidden": mode() === "play" && !hudVisible(),
      }}
    >
      {/* Keep BrowseView / MobileShell & mounted plugin iframes alive across Play Mode */}
      <Show
        when={isIos()}
        fallback={
          <BrowseView
            os={os()}
            maximized={maximized()}
            hidden={mode() === "play"}
            plugins={plugins()}
            activeTab={activeTab()}
            mountedPluginIds={mountedPluginIds()}
            busyPluginId={busyPluginId()}
            recentItems={recentItems()}
            thumbnails={thumbnails()}
            dragOver={dragOver()}
            miniActive={mode() === "miniPlayer"}
            miniRect={miniRect()}
            snapshot={snapshot()}
            onOpenSettings={() => void ipc.openSettingsWindow()}
            onSelectTab={handleSelectTab}
            onRegisterPluginIframe={(id, iframe) => handleRegisterPluginIframe(id, iframe, true)}
            onTogglePluginEnabled={(id, enabled) => void handleTogglePluginEnabled(id, enabled)}
            onClearPluginData={(id) => void handleClearPluginData(id)}
            onOpenDialog={handleOpenDialog}
            onOpenRecent={(item) => void openPath(item.path, item.lastPosition)}
            onRemoveRecent={handleRemoveRecent}
            onClearRecent={handleClearRecent}
            onExpandMini={expandFromMiniPlayer}
            onToggleMiniPause={() => void ipc.togglePause()}
            onCloseMini={stopAndReturnToBrowse}
            onStartDrag={() => void ipc.startWindowDragging()}
            onMinimize={() => void ipc.minimizeWindow()}
            onToggleMaximize={() => void handleToggleMaximize()}
            onClose={() => void ipc.closeWindow()}
          />
        }
      >
        <MobileShell
          hidden={mode() === "play"}
          plugins={plugins()}
          hubSummaries={hubSummaries()}
          activeTab={activeTab()}
          mountedPluginIds={mountedPluginIds()}
          busyPluginId={busyPluginId()}
          recentItems={recentItems()}
          backgroundAudio={backgroundAudioBanner()}
          settings={appSettings()}
          onSelectTab={handleSelectTab}
          onOpenHubItem={handleOpenHubItem}
          onRegisterPluginIframe={(id, iframe) => handleRegisterPluginIframe(id, iframe, true)}
          onTogglePluginEnabled={(id, enabled) => void handleTogglePluginEnabled(id, enabled)}
          onClearPluginData={(id) => void handleClearPluginData(id)}
          onOpenDialog={handleOpenDialog}
          onOpenRecent={(item) => void openPath(item.path, item.lastPosition)}
          onRemoveRecent={handleRemoveRecent}
          onClearRecent={handleClearRecent}
          onUpdateSettings={handleUpdateMobileSettings}
          onToggleBackgroundPause={() => void ipc.togglePause()}
          onStopBackgroundAudio={() => void stopAndReturnToBrowse()}
        />
      </Show>

      <Show when={mode() === "play"}>
        <Show
          when={!isIos()}
          fallback={
            <MobilePlayerHud
              title={activeSession()?.payload.metadata.title || displayTitle()}
              subtitle={activeSession()?.payload.metadata.subtitle}
              snapshot={snapshot()}
              streamReady={streamReady()}
              startupPhase={startupPhase()}
              markers={activeMarkers()}
              activeSkipMarker={activeSkipMarker()}
              capabilities={activeCapabilities()}
              externalSubtitles={activeSession()?.payload.externalSubtitles ?? []}
              pluginId={activeSession()?.pluginId ?? null}
              doubleTapSeekSeconds={appSettings().mobileSeekStepSeconds}
              autoLandscape={appSettings().mobileAutoLandscape}
              onBack={() => void stopAndReturnToBrowse()}
              onTogglePause={() => void ipc.togglePause()}
              onSeekAbsolute={(secs) => void ipc.seekAbsolute(secs)}
              onSeekRelative={(delta) => void ipc.seekRelative(delta)}
              onSetVolume={(v) => void ipc.setVolume(v)}
              onSetSpeed={(spd) => void ipc.setSpeed(spd)}
              onSelectAudioTrack={(id) => void ipc.setAudioTrack(id)}
              onSelectSubTrack={(id) => void ipc.setSubTrack(id)}
              onToggleSubVisibility={() => void ipc.toggleSubVisibility()}
              onAddSubDelay={(delta) => void ipc.addSubDelay(delta)}
              onPrevEpisode={() => triggerPluginEpisode("prev")}
              onNextEpisode={() => triggerPluginEpisode("next")}
              onSkipMarker={() => void skipActiveMarker()}
            />
          }
        >
        <div
          ref={playCanvasEl}
          class="play-canvas"
          classList={{ "stats-open": statsOpen() }}
          onContextMenu={handleCanvasContextMenu}
          onMouseLeave={() => applyHudLockPatch({ hoveringChrome: false })}
          onPointerMove={handleCanvasPointerMove}
          onPointerDown={handleCanvasPointerDown}
          onPointerUp={handleCanvasPointerUp}
          onPointerCancel={handleCanvasPointerCancel}
        >
          {/* Fixed-geometry frosted startup backdrop; crossfades out once real frames arrive with zero jump */}
          <div
            class="play-startup-backdrop"
            classList={{ "is-ready": streamReady() }}
            aria-hidden={streamReady()}
          >
            <div class="play-startup-center">
              <div class="play-startup-spinner" />
              <div class="play-startup-title">{displayTitle() || "Loading video…"}</div>
              <div class="play-startup-sub">
                {startupPhase() === "buffering"
                  ? "Starting playback…"
                  : activeSession()
                    ? "Connecting to media stream…"
                    : "Preparing playback…"}
              </div>
            </div>
          </div>

          <div
            class="hud-scrim"
            classList={{ "is-visible": hudVisible() }}
            aria-hidden="true"
          />
          <TopBar
            os={os()}
            maximized={maximized()}
            title={displayTitle()}
            visible={hudVisible()}
            pinned={pinned()}
            onBack={() => void stopAndReturnToBrowse()}
            onTogglePin={() => void togglePin()}
            onEnterMiniPlayer={() => void enterMiniPlayer()}
            onStartDrag={() => void ipc.startWindowDragging()}
            onMinimize={() => void ipc.minimizeWindow()}
            onToggleMaximize={() => void handleToggleMaximize()}
            onClose={() => void ipc.closeWindow()}
            onHoverChange={(hovering) => applyHudLockPatch({ hoveringChrome: hovering })}
          />

          <OsdPill osd={osd()} />

          <UpscaleBadge status={upscaleStatus()} visible={hudVisible()} />

          <Show when={statsOpen()}>
            <StatsPanel
              title={displayTitle()}
              onClose={() => setStatsOpen(false)}
              onHoverChange={(hovering) => applyHudLockPatch({ hoveringChrome: hovering })}
            />
          </Show>

          {/* Dropped-Frame Circuit-Breaker Alert (DESIGN.md §4.1) */}
          <Show when={upscaleStatus().overloadAlert}>
            {(alert) => (
              <div
                class="overload-banner glass-surface tabular-nums"
                data-glass-id="overload"
                onMouseEnter={() => applyHudLockPatch({ hoveringChrome: true })}
                onMouseLeave={() => applyHudLockPatch({ hoveringChrome: false })}
              >
                <span>GPU overload ({alert().dropRatePercent.toFixed(1)}% drops)</span>
                <button
                  type="button"
                  class="popover-toggle-pill is-selected"
                  onClick={() => void handleDowngradeUpscale()}
                >
                  Switch to {PRESET_LABELS[alert().suggestedPreset]}
                </button>
                <button
                  type="button"
                  class="popover-toggle-pill"
                  onClick={() => void handleDismissOverload()}
                >
                  Dismiss
                </button>
              </div>
            )}
          </Show>

          {/* Bottom-Right Contextual Action Pill: Skip Intro / Credits (DESIGN.md §6.3) */}
          <Show when={activeSkipMarker()}>
            {(marker) => (
              <button
                type="button"
                class="skip-intro-pill glass-surface"
                data-glass-id="skip-intro"
                onClick={() => void skipActiveMarker()}
                onMouseEnter={() => applyHudLockPatch({ hoveringChrome: true })}
                onMouseLeave={() => applyHudLockPatch({ hoveringChrome: false })}
              >
                <span>
                  {marker().kind === "outro"
                    ? activeCapabilities().canNext
                      ? "Next Episode"
                      : "Skip Credits"
                    : "Skip Intro"}
                </span>
                <kbd class="skip-intro-kbd">Tab</kbd>
              </button>
            )}
          </Show>

          <FloatingOsc
            snapshot={snapshot()}
            upscaleStatus={upscaleStatus()}
            markers={activeMarkers()}
            capabilities={activeCapabilities()}
            visible={hudVisible()}
            fullscreen={fullscreen()}
            seekStepSeconds={appSettings().seekStepSeconds}
            activePopover={activePopover()}
            onPopoverChange={(popover) => {
              if (popover !== "none") setContextMenu(null);
              setActivePopover(popover);
              applyHudLockPatch({ popoverOpen: popover !== "none" });
            }}
            onTogglePause={() => {
              void ipc.togglePause();
              showOsd(snapshot().paused ? "Play" : "Pause");
            }}
            onSeekAbsolute={(secs) => void ipc.seekAbsolute(secs)}
            onSeekRelative={(delta) => {
              void ipc.seekRelative(delta);
              showOsd(
                formatSignedSeconds(delta),
                formatTimecode(Math.max(0, snapshot().position + delta)),
              );
            }}
            onPrevEpisode={() => triggerPluginEpisode("prev")}
            onNextEpisode={() => triggerPluginEpisode("next")}
            onSetVolume={(v) => {
              void ipc.setVolume(v);
              showOsd("Volume", `${Math.round(v)}%`);
            }}
            onToggleMute={() => {
              void ipc.toggleMute();
              showOsd(snapshot().muted ? "Unmuted" : "Muted");
            }}
            onSetSpeed={(s) => {
              void ipc.setSpeed(s);
              showOsd("Speed", formatSpeed(s));
            }}
            onToggleSubVisibility={() => {
              void ipc.toggleSubVisibility();
              showOsd(snapshot().subVisible ? "Subtitles Off" : "Subtitles On");
            }}
            onSelectSubTrack={(id) => {
              void ipc.setSubTrack(id);
              showOsd("Subtitles", id === null ? "Off" : `Track ${id}`);
            }}
            onSelectAudioTrack={(id) => {
              void ipc.setAudioTrack(id);
              showOsd("Audio", id === null ? "Off" : `Track ${id}`);
            }}
            onAddSubDelay={(delta) => {
              const next = Math.round((snapshot().subDelay + delta) * 10) / 10;
              void ipc.addSubDelay(delta);
              showOsd("Subtitle Delay", formatSignedSeconds(next));
            }}
            onSelectUpscalePreset={(preset) => void selectUpscalePreset(preset)}
            onToggleSplitCompare={(enabled) => void toggleSplitCompare(enabled)}
            onToggleFullscreen={() => void toggleFullscreen()}
            onHoverChange={(hovering) => applyHudLockPatch({ hoveringChrome: hovering })}
            onScrubbingChange={(scrubbing) => applyHudLockPatch({ scrubbing })}
            onDraggingOscChange={(draggingOsc) => applyHudLockPatch({ draggingOsc })}
            onLayoutChange={() => setOscLayoutTick((n) => n + 1)}
          />

          <Show when={contextMenu()}>
            {(pos) => (
              <PlayerContextMenu
                x={pos().x}
                y={pos().y}
                viewportWidth={windowSize().width}
                viewportHeight={windowSize().height}
                nodes={contextMenuNodes()}
                onAction={(action) => void runPlayerMenuAction(action)}
                onClose={closeContextMenu}
                onHoverChange={(hovering) => applyHudLockPatch({ hoveringChrome: hovering })}
              />
            )}
          </Show>

          <Show when={dragOver()}>
            <div class="drop-scrim">
              <div class="drop-pill glass-surface" data-glass-id="drop-pill">
                Drop to play video
              </div>
            </div>
          </Show>
        </div>
        </Show>
      </Show>
    </div>
  );
}
