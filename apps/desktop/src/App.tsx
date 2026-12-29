import type {
  HubOpenEvent,
  HubPreviewItem,
  PlaySessionPayload,
  PluginHubSummary,
  PluginSearchItem,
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
import { CommandPalette } from "./components/CommandPalette";
import { FloatingOsc, type ActivePopover } from "./components/FloatingOsc";
import { GlobalSearchModal } from "./components/GlobalSearchModal";
import { MobilePlayerHud } from "./components/MobilePlayerHud";
import {
  MOBILE_HUB_TAB,
  MOBILE_SETTINGS_TAB,
  MobileShell,
  type BackgroundAudioBanner,
} from "./components/MobileShell";
import { OpenUrlModal } from "./components/OpenUrlModal";
import { OsdPill, type OsdMeter, type OsdState } from "./components/OsdPill";
import { PlayerContextMenu } from "./components/PlayerContextMenu";
import { StatsPanel } from "./components/StatsPanel";
import { TopBar } from "./components/TopBar";
import type { CommandItem } from "./lib/commandPalette";
import { formatTrackDisplayName, formatTrackLanguage } from "./lib/trackLanguage";
import { classifyDroppedPaths } from "./lib/dropClassifier";
import { createOptimisticHold } from "./lib/optimisticHold";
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
  formatRemainingBrief,
  formatSignedSeconds,
  formatSpeed,
  formatTimecode,
  isNearlyFinished,
} from "./lib/format";
import {
  createHudMachine,
  onHudIdleTimeout,
  onHudPointerMove,
  updateHudLocks,
} from "./lib/hudStateMachine";
import {
  applyLanguagePreference,
  currentLocale,
  LANGUAGE_PREFERENCES,
  LOCALE_NATIVE_LABELS,
  t,
} from "./lib/i18n";
import * as ipc from "./lib/ipc";
import {
  computeMiniPlayerRectForCorner,
  loadMiniPlayerCorner,
  saveMiniPlayerCorner,
  snapMiniPlayerCorner,
  type MiniPlayerCorner,
} from "./lib/miniPlayer";
import {
  buildPlayerContextMenu,
  contextMenuNodesEqual,
  type ContextMenuNode,
} from "./lib/playerContextMenuModel";
import { parsePlayerMenuAction, type PlayerMenuAction } from "./lib/playerMenu";
import {
  applyRemoteSyncPayload,
  clearRecentRemovalMark,
  markRecentRemovedForSync,
  pushLocalAccountSnapshot,
} from "./lib/accountSync";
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
import {
  formatUpscaleBypassReason,
  isUpscaleUnavailable,
  upscaleBadge,
} from "./lib/upscaleBadge";
import { useAutoUpdate } from "./lib/useAutoUpdate";
import {
  INITIAL_SNAPSHOT,
  INITIAL_UPSCALE_STATUS,
  type ActivePluginSession,
  type GlassMaterial,
  type HudEvent,
  type HudGlassSurface,
  type MediaTrack,
  type PlaybackSnapshot,
  type PluginDescriptor,
  type RecentMediaItem,
  type UpscalePreset,
  type UpscaleStatus,
  type ViewportRect,
  type WindowMode,
  type ZoetHandoffState,
} from "./lib/types";

const OSD_HOLD_MS = 1200;
const SKIP_INTRO_DISMISS_MS = 6000;

function presetLabel(preset: UpscalePreset): string {
  switch (preset) {
    case "off":
      return t("osc.upscaleOff");
    case "animeClean":
      return t("osc.upscaleClean");
    case "animeDenoise":
      return t("osc.upscaleDenoise");
    case "cinemaSharp":
      return t("osc.upscaleCinema");
  }
}

function presetSplitLabel(preset: UpscalePreset): string {
  switch (preset) {
    case "off":
      return t("play.splitOriginal");
    case "animeClean":
      return `ArtCNN · ${t("osc.upscaleClean")}`;
    case "animeDenoise":
      return `Anime4K · ${t("settings.upscaleDenoiseShort")}`;
    case "cinemaSharp":
      return `FSRCNNX · ${t("settings.upscaleCinemaShort")}`;
  }
}

function describeTrackChoice(
  tracks: readonly MediaTrack[],
  id: number | null,
  kind: "audio" | "sub",
): string {
  if (id === null) return t("common.off");
  const track = tracks.find((tr) => tr.trackType === kind && tr.id === id);
  if (!track) return `Track ${id}`;
  const parts: string[] = [];
  const name = formatTrackDisplayName(track, currentLocale(), "");
  if (name) parts.push(name);
  if (track.codec) parts.push(track.codec.toUpperCase());
  return parts.length > 0 ? parts.join(" · ") : `Track ${id}`;
}

export function App() {
  const [os, setOs] = createSignal("macos");
  const [glassMaterial, setGlassMaterial] = createSignal<GlassMaterial>("css");
  const [appSettings, setAppSettings] = createSignal<AppSettings>(loadAppSettings());
  const [mode, setMode] = createSignal<WindowMode>("browse");
  const [startupPhase, setStartupPhase] = createSignal<"connecting" | "buffering" | "ready">(
    "ready",
  );
  const [playbackError, setPlaybackError] = createSignal<string | null>(null);
  const streamReady = () => startupPhase() === "ready";
  const [oscLayoutTick, setOscLayoutTick] = createSignal(0);
  let playCanvasEl: HTMLDivElement | undefined;
  let glassSyncRaf: number | undefined;
  const [snapshot, setSnapshot] = createSignal<PlaybackSnapshot>(INITIAL_SNAPSHOT);
  // Keeps clicked play/pause, mute, track... values until the player echoes them back.
  const optimistic = createOptimisticHold<PlaybackSnapshot>();
  const applyOptimistic = (patch: Partial<PlaybackSnapshot>) => {
    optimistic.hold(patch);
    setSnapshot((prev) => ({ ...prev, ...patch }));
  };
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
  const [commandPaletteOpen, setCommandPaletteOpen] = createSignal(false);
  const [globalSearchOpen, setGlobalSearchOpen] = createSignal(false);
  const [urlModalOpen, setUrlModalOpen] = createSignal(false);
  const loadedPluginIds = new Set<string>();
  const pluginReadyWaiters = new Map<string, Array<() => void>>();
  const [browseToast, setBrowseToast] = createSignal<string | null>(null);
  const [miniCorner, setMiniCorner] = createSignal<MiniPlayerCorner>(loadMiniPlayerCorner());
  const [miniDragRect, setMiniDragRect] = createSignal<ViewportRect | null>(null);
  const [aspectOverride, setAspectOverride] = createSignal<string | null>(null);
  const [statsOpen, setStatsOpen] = createSignal(false);
  const [dismissedIntroKey, setDismissedIntroKey] = createSignal<string | null>(null);
  const [windowSize, setWindowSize] = createSignal({
    width: window.innerWidth,
    height: window.innerHeight,
  });

  // Track-cycle OSD announcement pending the next `stateChanged` snapshot from libmpv.
  let pendingTrackOsd: "audio" | "sub" | null = null;
  // Subtitle files dropped alongside a video file, attached once `fileLoaded` arrives.
  let pendingDropSubtitles: string[] = [];
  // Re-apply paused state once `fileLoaded` arrives after an auto-update handoff restore.
  let pendingRestorePaused = false;
  // Monotonic sequence guarding rapid upscale toggles so stale responses never overwrite newer picks.
  let upscaleReqSeq = 0;
  let miniSyncRaf: number | undefined;
  let browseToastTimer: ReturnType<typeof setTimeout> | undefined;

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
    getTempSpeed: () => appSettings().tempFastForwardSpeed,
    onEnterTempSpeed: (tempSpeed) => {
      void ipc.setSpeed(tempSpeed);
      showOsd(`${formatSpeed(tempSpeed)} »`, t("osd.fastForward"), true);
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
        locale: currentLocale(),
      });
    },
    [],
    { equals: contextMenuNodesEqual },
  );

  const displayPrimaryTitle = createMemo(() => {
    const sess = activeSession();
    if (sess) return sess.payload.metadata.title;
    return snapshot().title;
  });

  const displaySubtitle = createMemo(() => activeSession()?.payload.metadata.subtitle);

  const displayTitle = createMemo(() => {
    const primary = displayPrimaryTitle();
    const sub = displaySubtitle();
    return sub ? `${primary} · ${sub}` : primary;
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
    const dragging = miniDragRect();
    if (dragging) return dragging;
    const { width, height } = windowSize();
    return computeMiniPlayerRectForCorner(width, height, snapshot().dimensions, miniCorner());
  });

  const activePluginName = createMemo(() => {
    const sess = activeSession();
    if (!sess) return undefined;
    return plugins().find((p) => p.id === sess.pluginId)?.name;
  });

  function showBrowseToast(message: string) {
    if (browseToastTimer) clearTimeout(browseToastTimer);
    setBrowseToast(message);
    browseToastTimer = setTimeout(() => setBrowseToast(null), 2000);
  }

  function captureHandoffState(): Record<string, unknown> {
    const snap = snapshot();
    const up = upscaleStatus();
    const sess = activeSession();
    const payload: ZoetHandoffState = {
      mode: mode(),
      activeTab: activeTab(),
      mediaPath: snap.path,
      mediaTitle: displayPrimaryTitle() || snap.title || null,
      timePos: Number.isFinite(snap.position) ? snap.position : 0,
      paused: snap.paused,
      volume: Number.isFinite(snap.volume) ? snap.volume : 100,
      muted: snap.muted,
      speed: Number.isFinite(snap.speed) && snap.speed > 0 ? snap.speed : 1,
      upscalePreset: up.selectedPreset,
      splitCompare: up.splitCompare,
      pinned: pinned(),
      pluginSession: sess,
    };
    return payload as unknown as Record<string, unknown>;
  }

  const autoUpdate = useAutoUpdate({
    isActivelyPlaying: () => {
      const m = mode();
      const snap = snapshot();
      return (
        (m === "play" || m === "miniPlayer") &&
        Boolean(snap.path) &&
        !snap.paused &&
        !snap.eofReached
      );
    },
    flushBeforeRestart: () => {
      persistRecent(snapshot());
    },
    captureHandoffState,
    onToast: (message) => {
      if (mode() === "play") showOsd(message);
      else showBrowseToast(message);
    },
  });

  function showOsd(label: string, detail?: string, persistent = false, meter?: OsdMeter) {
    if (osdTimer) clearTimeout(osdTimer);
    setOsd({ label, detail, meter, visible: true, persistent });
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

  createEffect(() => {
    const resolved = applyLanguagePreference(appSettings().language);
    pluginBridge.pushLocale(resolved);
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
    const badge = upscaleBadge(status, currentLocale());
    showOsd(t("osd.superResolution"), badge?.text ?? t("common.off"));
  });

  createEffect(() => {
    if (mode() === "miniPlayer") {
      const rect = miniRect();
      if (miniDragRect()) {
        if (miniSyncRaf !== undefined) cancelAnimationFrame(miniSyncRaf);
        miniSyncRaf = requestAnimationFrame(() => {
          miniSyncRaf = undefined;
          void ipc.setWindowMode("miniPlayer", rect);
        });
      } else {
        void ipc.setWindowMode("miniPlayer", rect);
      }
    }
  });

  function syncOverlayLock() {
    applyHudLockPatch({
      popoverOpen:
        activePopover() !== "none" ||
        contextMenu() !== null ||
        commandPaletteOpen() ||
        globalSearchOpen() ||
        urlModalOpen(),
    });
  }

  function openCommandPalette() {
    if (isIos()) return;
    setActivePopover("none");
    setContextMenu(null);
    setGlobalSearchOpen(false);
    setUrlModalOpen(false);
    setCommandPaletteOpen(true);
    applyHudLockPatch({ popoverOpen: true });
  }

  function closeCommandPalette() {
    if (!commandPaletteOpen()) return;
    setCommandPaletteOpen(false);
    syncOverlayLock();
  }

  function openGlobalSearch() {
    if (isIos() || mode() === "play") return;
    setActivePopover("none");
    setContextMenu(null);
    setCommandPaletteOpen(false);
    setUrlModalOpen(false);
    // Ensure enabled plugins are mounted so they can respond to `hub:search` queries immediately.
    const toMount = plugins()
      .filter((p) => p.enabled && !mountedPluginIds().includes(p.id))
      .map((p) => p.id);
    if (toMount.length > 0) {
      setMountedPluginIds((prev) => [...prev, ...toMount]);
    }
    setGlobalSearchOpen(true);
    applyHudLockPatch({ popoverOpen: true });
  }

  function closeGlobalSearch() {
    if (!globalSearchOpen()) return;
    setGlobalSearchOpen(false);
    syncOverlayLock();
  }

  function openUrlModal() {
    if (isIos()) return;
    setActivePopover("none");
    setContextMenu(null);
    setCommandPaletteOpen(false);
    setGlobalSearchOpen(false);
    setUrlModalOpen(true);
    applyHudLockPatch({ popoverOpen: true });
  }

  function closeUrlModal() {
    if (!urlModalOpen()) return;
    setUrlModalOpen(false);
    syncOverlayLock();
  }

  function handleMiniDragRect(rect: ViewportRect | null, commitSnap = false) {
    if (!rect) {
      setMiniDragRect(null);
      return;
    }
    if (commitSnap) {
      const { width, height } = windowSize();
      const snapped = snapMiniPlayerCorner(rect, width, height);
      setMiniCorner(snapped);
      saveMiniPlayerCorner(snapped);
      setMiniDragRect(null);
    } else {
      setMiniDragRect(rect);
    }
  }

  let lastGlassSyncKey = "";
  const glassRadiusCache = new Map<string, number>();

  function scheduleGlassSync() {
    if (glassMaterial() === "css") return;
    if (glassSyncRaf !== undefined) {
      cancelAnimationFrame(glassSyncRaf);
    }
    glassSyncRaf = requestAnimationFrame(() => {
      glassSyncRaf = undefined;
      if (mode() !== "play" || !playCanvasEl) {
        if (lastGlassSyncKey !== "") {
          lastGlassSyncKey = "";
          void ipc.syncHudGlassSurfaces([]);
        }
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
        } else if (id === "command-palette") {
          visible = commandPaletteOpen();
        } else if (id === "url-modal") {
          visible = urlModalOpen();
        }
        if (!visible) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 2 || rect.height < 2) continue;
        let radius = glassRadiusCache.get(id);
        if (radius === undefined) {
          radius = Number.parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
          glassRadiusCache.set(id, radius);
        }
        surfaces.push({
          id,
          x: Math.round(rect.left * 2) / 2,
          y: Math.round(rect.top * 2) / 2,
          width: Math.round(rect.width * 2) / 2,
          height: Math.round(rect.height * 2) / 2,
          cornerRadius: Math.round(radius * 2) / 2,
          opacity: 1,
        });
      }
      const nextKey = surfaces
        .map((s) => `${s.id}:${s.x},${s.y},${s.width},${s.height},${s.cornerRadius},${s.opacity}`)
        .join("|");
      if (nextKey === lastGlassSyncKey) return;
      lastGlassSyncKey = nextKey;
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
    void commandPaletteOpen();
    void urlModalOpen();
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
    setRecentItems((prev) => {
      clearRecentRemovalMark(snap.path!);
      const next = upsertRecentMedia(prev, {
        path: snap.path!,
        title: snap.title || deriveFilename(snap.path!),
        lastPosition: snap.position,
        duration: snap.duration,
        updatedAt: Date.now(),
      });
      pushLocalAccountSnapshot(null, next);
      return next;
    });
  }

  function handleRemoveRecent(path: string) {
    setRecentItems((prev) => {
      const next = removeRecentMedia(prev, path);
      markRecentRemovedForSync([path]);
      pushLocalAccountSnapshot(null, next);
      return next;
    });
  }

  function handleClearRecent() {
    const removedPaths = recentItems().map((item) => item.path);
    clearRecentMedia();
    markRecentRemovedForSync(removedPaths);
    setRecentItems([]);
    pushLocalAccountSnapshot(null, []);
    showBrowseToast(t("browse.toastClearedRecent"));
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
      loadedPluginIds.add(pluginId);
      const waiters = pluginReadyWaiters.get(pluginId);
      if (waiters) {
        pluginReadyWaiters.delete(pluginId);
        for (const resolve of waiters) resolve();
      }
      const pending = pendingHubOpens.get(pluginId);
      if (pending) {
        pendingHubOpens.delete(pluginId);
        pluginBridge.emitHubOpen(pluginId, pending);
      }
    }
  }

  async function waitForPluginIframe(pluginId: string, timeoutMs = 2500): Promise<boolean> {
    if (loadedPluginIds.has(pluginId) && pluginBridge.hasIframe(pluginId)) return true;
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        const list = pluginReadyWaiters.get(pluginId);
        if (list) {
          const next = list.filter((fn) => fn !== onReady);
          if (next.length > 0) pluginReadyWaiters.set(pluginId, next);
          else pluginReadyWaiters.delete(pluginId);
        }
        resolve(loadedPluginIds.has(pluginId) && pluginBridge.hasIframe(pluginId));
      }, timeoutMs);
      const onReady = () => {
        clearTimeout(timer);
        // Give the plugin's onMount a tick to register its `hub.onSearch` listener.
        setTimeout(() => resolve(true), 140);
      };
      const existing = pluginReadyWaiters.get(pluginId) ?? [];
      existing.push(onReady);
      pluginReadyWaiters.set(pluginId, existing);
    });
  }

  async function handleSearchPlugin(
    pluginId: string,
    query: string,
    limit = 12,
  ): Promise<PluginSearchItem[]> {
    const plugin = plugins().find((p) => p.id === pluginId && p.enabled);
    if (!plugin) return [];
    if (!mountedPluginIds().includes(pluginId)) {
      setMountedPluginIds((prev) => [...prev, pluginId]);
    }
    const ready = await waitForPluginIframe(pluginId);
    if (!ready) return [];
    return pluginBridge.searchPlugin(pluginId, query, limit);
  }

  function handleOpenPluginSearchItem(pluginId: string, item: PluginSearchItem) {
    handleOpenHubItem(
      pluginId,
      {
        id: item.id,
        title: item.title,
        subtitle: item.subtitle,
        artworkUrl: item.artworkUrl,
        aspect: item.aspect,
        actionKind: item.actionKind ?? "open",
      },
      item.actionKind ?? "open",
    );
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
    pushLocalAccountSnapshot(next, recentItems());
  }

  const backgroundAudioBanner = createMemo<BackgroundAudioBanner | null>(() => {
    const sess = activeSession();
    if (!sess || sess.payload.presentation !== "background") return null;
    const snap = snapshot();
    const progress =
      snap.duration > 0 ? Math.min(1, Math.max(0, snap.position / snap.duration)) : 0;
    return {
      pluginId: sess.pluginId,
      title: sess.payload.metadata.title,
      subtitle: sess.payload.metadata.subtitle,
      posterUrl: sess.payload.metadata.posterUrl,
      paused: snap.paused,
      buffering: Boolean(snap.buffering) || snap.state === "loading",
      progress,
    };
  });

  /** Tears down a plugin's iframe so its next open starts from a clean load. */
  function unmountPlugin(pluginId: string) {
    loadedPluginIds.delete(pluginId);
    pluginBridge.unregisterIframe(pluginId);
    setMountedPluginIds((prev) => prev.filter((id) => id !== pluginId));
    if (activeTab() === pluginId) {
      setActiveTab(isIos() ? MOBILE_HUB_TAB : HOME_TAB);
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
      const name = plugins().find((p) => p.id === pluginId)?.name ?? pluginId;
      await ipc.clearPluginData(pluginId);
      setHubSummaries((prev) => {
        const next = { ...prev };
        delete next[pluginId];
        return next;
      });
      unmountPlugin(pluginId);
      showBrowseToast(t("browse.toastClearedPlugin", { name }));
    } catch (err) {
      console.error("Failed to clear plugin data", err);
      showBrowseToast(t("browse.toastClearPluginFailed"));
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
          ...optimistic.reconcile({
            position: event.position,
            duration: event.duration,
            cacheTime: event.cacheTime,
            paused: event.paused,
            buffering: Boolean(event.buffering),
          }),
        }));
        break;
      case "stateChanged":
        setSnapshot(optimistic.reconcile(event.snapshot));
        if (pendingTrackOsd) {
          const kind = pendingTrackOsd;
          pendingTrackOsd = null;
          if (kind === "sub") {
            showOsd(
              t("osd.subtitles"),
              describeTrackChoice(event.snapshot.tracks, event.snapshot.activeSubId, "sub"),
            );
          } else {
            showOsd(
              t("osd.audio"),
              describeTrackChoice(event.snapshot.tracks, event.snapshot.activeAudioId, "audio"),
            );
          }
        }
        if (event.snapshot.path && event.snapshot.duration > 0) {
          persistRecent(event.snapshot);
        }
        if (sess?.payload.presentation === "background") {
          pluginBridge.emitPlaybackEvent(sess.pluginId, "playback:progress", {
            sessionId: sess.payload.sessionId,
            positionSeconds: event.snapshot.position,
            durationSeconds: event.snapshot.duration,
            paused: event.snapshot.paused,
            buffering: Boolean(event.snapshot.buffering) || event.snapshot.state === "loading",
            volume: event.snapshot.volume,
            speed: event.snapshot.speed,
            audioTrackId: event.snapshot.activeAudioId,
            subtitleTrackId: event.snapshot.activeSubId,
          });
        }
        break;
      case "fileLoaded":
        optimistic.clear();
        setPlaybackError(null);
        if (startupPhase() === "connecting") {
          setStartupPhase("buffering");
        }
        if (!sess || sess.payload.presentation !== "background") {
          setMode("play");
        }
        if (pendingDropSubtitles.length > 0) {
          const subs = pendingDropSubtitles;
          pendingDropSubtitles = [];
          void attachDroppedSubtitles(subs);
        }
        if (pendingRestorePaused) {
          pendingRestorePaused = false;
          void ipc.setPaused(true);
        }
        if (sess) {
          pluginBridge.emitPlaybackEvent(sess.pluginId, "playback:started", {
            sessionId: sess.payload.sessionId,
          });
        }
        break;
      case "playbackReady":
        setPlaybackError(null);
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
        if (event.reason === "error") {
          const errMessage = event.error || t("osd.playbackError");
          if (!sess || sess.payload.presentation !== "background") {
            setPlaybackError(errMessage);
            showOsd(t("osd.playbackError"), errMessage);
          }
          if (sess) {
            pluginBridge.emitPlaybackEvent(sess.pluginId, "playback:error", {
              sessionId: sess.payload.sessionId,
              code: "PLAYBACK_ERROR",
              message: errMessage,
            });
          }
        } else if (event.reason === "eof") {
          if (!sess || sess.payload.presentation !== "background") {
            showOsd(t("osd.playbackEnded"));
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

  async function openPath(path: string, startPosition?: number, speedOverride?: number) {
    const title = deriveFilename(path);
    setActiveSession(null);
    setDismissedIntroKey(null);
    setActivePopover("none");
    setContextMenu(null);
    setAspectOverride(null);
    setPlaybackError(null);
    setStartupPhase("connecting");
    setMode("play");
    setHudMachine(createHudMachine(false));
    scheduleHideTimer();
    try {
      await ipc.openMedia(path, { startPosition, title });
      const targetSpeed = speedOverride ?? appSettings().defaultSpeed;
      if (Math.abs(targetSpeed - 1) > 0.01) {
        await ipc.setSpeed(targetSpeed);
      }
      if (appSettings().rememberRecent && isLocalMediaPath(path)) {
        setRecentItems((prev) => {
          clearRecentRemovalMark(path);
          const next = upsertRecentMedia(prev, {
            path,
            title,
            lastPosition: startPosition ?? 0,
            duration: 0,
            updatedAt: Date.now(),
          });
          pushLocalAccountSnapshot(null, next);
          return next;
        });
      }
    } catch (err) {
      showOsd(t("osd.failedToOpen"), String(err));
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
      setPlaybackError(null);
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
    setPlaybackError(null);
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
      marker.kind === "outro" ? t("osd.skippedCredits") : t("osd.skippedIntro"),
      formatTimecode(marker.endSeconds),
    );
  }

  async function selectUpscalePreset(preset: UpscalePreset) {
    const seq = ++upscaleReqSeq;
    const prev = upscaleStatus();
    const optimisticBypassed = preset !== "off" && isUpscaleUnavailable(prev);
    setUpscaleStatus({
      ...prev,
      selectedPreset: preset,
      effectivePreset: preset === "off" || optimisticBypassed ? "off" : preset,
      autoBypassed: optimisticBypassed,
      overloadAlert: null,
    });
    try {
      // The upscale-status effect announces the change as OSD.
      const authoritative = await ipc.setUpscalePreset(preset);
      if (seq === upscaleReqSeq) {
        setUpscaleStatus(authoritative);
      }
    } catch (err) {
      if (seq === upscaleReqSeq) {
        setUpscaleStatus(prev);
        showOsd(t("osd.upscaleError"), String(err));
      }
    }
  }

  async function toggleSplitCompare(enabled: boolean) {
    const seq = ++upscaleReqSeq;
    const prev = upscaleStatus();
    setUpscaleStatus({ ...prev, splitCompare: enabled });
    showOsd(t("osd.splitCompare"), enabled ? t("common.on") : t("common.off"));
    try {
      const next = await ipc.setUpscaleSplitCompare(enabled);
      if (seq === upscaleReqSeq) {
        setUpscaleStatus(next);
      }
    } catch (err) {
      if (seq === upscaleReqSeq) {
        setUpscaleStatus(prev);
        showOsd(t("osd.splitError"), String(err));
      }
    }
  }

  function handleTogglePauseOptimistic(withOsd = false) {
    const snap = snapshot();
    const nextPaused = snap.eofReached ? false : !snap.paused;
    applyOptimistic(nextPaused ? { paused: true } : { paused: false, eofReached: false });
    void ipc.togglePause();
    if (withOsd) {
      showOsd(nextPaused ? t("common.pause") : t("common.play"));
    }
  }

  function handleToggleMuteOptimistic(withOsd = false) {
    const nextMuted = !snapshot().muted;
    applyOptimistic({ muted: nextMuted });
    void ipc.toggleMute();
    if (withOsd) {
      showOsd(nextMuted ? t("osd.muted") : t("osd.unmuted"));
    }
  }

  function handleSetSpeedOptimistic(speed: number, withOsd = false) {
    applyOptimistic({ speed });
    void ipc.setSpeed(speed);
    if (withOsd) {
      showOsd(t("osd.speed"), formatSpeed(speed));
    }
  }

  function handleSetVolumeOptimistic(volume: number, withOsd = false) {
    const rounded = Math.max(0, Math.min(200, Math.round(volume)));
    applyOptimistic(rounded > 0 ? { volume: rounded, muted: false } : { volume: rounded });
    void ipc.setVolume(rounded);
    if (withOsd) {
      showOsd(t("osd.volume"), `${rounded}%`, false, {
        value: rounded,
        max: 200,
        notchAt: 100,
      });
    }
  }

  function handleToggleSubVisibilityOptimistic(withOsd = false) {
    const nextVisible = !snapshot().subVisible;
    applyOptimistic({ subVisible: nextVisible });
    void ipc.toggleSubVisibility();
    if (withOsd) {
      showOsd(nextVisible ? t("osd.subtitlesOn") : t("osd.subtitlesOff"));
    }
  }

  function handleSelectSubTrackOptimistic(id: number | null, withOsd = false) {
    applyOptimistic({ activeSubId: id });
    void ipc.setSubTrack(id);
    if (withOsd) {
      showOsd(t("osd.subtitles"), describeTrackChoice(snapshot().tracks, id, "sub"));
    }
  }

  function handleSelectAudioTrackOptimistic(id: number | null, withOsd = false) {
    applyOptimistic({ activeAudioId: id });
    void ipc.setAudioTrack(id);
    if (withOsd) {
      showOsd(t("osd.audio"), describeTrackChoice(snapshot().tracks, id, "audio"));
    }
  }

  function handleAddSubDelayOptimistic(delta: number, withOsd = false) {
    const next = Math.round((snapshot().subDelay + delta) * 10) / 10;
    applyOptimistic({ subDelay: next });
    void ipc.addSubDelay(delta);
    if (withOsd) {
      showOsd(t("osd.subDelay"), formatSignedSeconds(next));
    }
  }

  function handleResetSubDelayOptimistic(withOsd = false) {
    applyOptimistic({ subDelay: 0 });
    void ipc.setSubDelay(0);
    if (withOsd) {
      showOsd(t("osd.subDelay"), formatSignedSeconds(0));
    }
  }

  async function handleDowngradeUpscale() {
    applyHudLockPatch({ hoveringChrome: false });
    const next = await ipc.downgradeUpscale();
    setUpscaleStatus(next);
    showOsd(t("osd.upscaleDowngraded"), presetLabel(next.selectedPreset));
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
    showOsd(direction === "next" ? t("play.nextEpisode") : t("play.prevEpisode"));
  }

  async function toggleFullscreen() {
    const next = await ipc.toggleWindowFullscreen();
    setFullscreen(next);
    showOsd(next ? t("osd.fullscreen") : t("osd.windowed"));
  }

  async function togglePin() {
    const next = !pinned();
    setPinned(next);
    await ipc.setWindowAlwaysOnTop(next);
    showOsd(next ? t("osd.pinned") : t("osd.unpinned"));
  }

  async function adjustSpeed(delta: number) {
    const next = Math.max(0.25, Math.min(4.0, Math.round((snapshot().speed + delta) * 100) / 100));
    await ipc.setSpeed(next);
    showOsd(t("osd.speed"), formatSpeed(next));
  }

  async function adjustVolume(delta: number) {
    const next = Math.max(0, Math.min(200, Math.round(snapshot().volume + delta)));
    await ipc.setVolume(next);
    showOsd(t("osd.volume"), `${next}%`, false, { value: next, max: 200, notchAt: 100 });
  }

  function toggleStats() {
    setStatsOpen((open) => !open);
  }

  async function captureScreenshot() {
    if (!snapshot().path) return;
    try {
      const path = await ipc.takeScreenshot();
      if (path) showOsd(t("osd.screenshotSaved"), deriveFilename(path));
    } catch (err) {
      showOsd(t("osd.screenshotFailed"), String(err));
    }
  }

  async function attachDroppedSubtitles(paths: string[]) {
    let loaded = 0;
    let lastName = "";
    for (const subPath of paths) {
      try {
        await ipc.addSubtitleFile(subPath);
        loaded++;
        lastName = deriveFilename(subPath);
      } catch (err) {
        showOsd(t("osd.subError"), String(err));
      }
    }
    if (loaded === 1) {
      showOsd(t("osd.subLoaded"), lastName);
    } else if (loaded > 1) {
      showOsd(t("osd.subsLoaded"), t("osd.subsCount", { count: loaded }));
    }
  }

  async function handleDroppedPaths(paths: string[]) {
    const { mediaPath, subtitlePaths } = classifyDroppedPaths(paths);
    if (mediaPath) {
      pendingDropSubtitles = subtitlePaths;
      await openPath(mediaPath);
      return;
    }
    if (subtitlePaths.length > 0 && mode() === "play" && snapshot().path) {
      await attachDroppedSubtitles(subtitlePaths);
    }
  }

  async function loadExternalSubtitle() {
    const picked = await ipc.pickSubtitleFile();
    if (!picked) return;
    try {
      await ipc.addSubtitleFile(picked);
      showOsd(t("osd.subLoaded"), deriveFilename(picked));
    } catch (err) {
      showOsd(t("osd.subError"), String(err));
    }
  }

  async function copyToClipboard(label: string, text: string) {
    try {
      await ipc.copyText(text);
      if (mode() === "play") {
        showOsd(label, text.length > 48 ? `${text.slice(0, 45)}…` : text);
      } else {
        showBrowseToast(label);
      }
    } catch (err) {
      if (mode() === "play") {
        showOsd(t("osd.copyFailed"), String(err));
      } else {
        showBrowseToast(t("browse.toastCopyFailed"));
      }
    }
  }

  /** Context-aware items for the global `Cmd/Ctrl + K` Command Palette. */
  const paletteCommands = createMemo<CommandItem[]>(() => {
    if (!commandPaletteOpen()) return [];
    const loc = currentLocale();
    const isMac = os() === "macos";
    const mod = isMac ? "⌘" : "Ctrl+";
    const shift = isMac ? "⇧" : "Shift+";
    const items: CommandItem[] = [];

    if (mode() === "play") {
      const snap = snapshot();
      const up = upscaleStatus();
      const hasMedia = Boolean(snap.path);
      const skip = activeSkipMarker();
      const caps = activeCapabilities();

      if (skip) {
        items.push({
          id: "cmd:skip-marker",
          label:
            skip.kind === "outro"
              ? caps.canNext
                ? t("play.nextEpisode")
                : t("play.skipCredits")
              : t("play.skipIntro"),
          category: "Playback",
          shortcut: "Tab",
          keywords: ["intro", "outro", "credits", "skip", "跳过", "片头", "片尾"],
          run: () => skipActiveMarker(),
        });
      }

      items.push(
        {
          id: "cmd:toggle-pause",
          label: snap.paused || snap.eofReached ? t("common.play") : t("common.pause"),
          category: "Playback",
          shortcut: "Space",
          disabled: !hasMedia,
          keywords: ["resume", "pause", "play", "播放", "暂停"],
          run: () => runShortcutAction({ type: "togglePause" }),
        },
        {
          id: "cmd:stop",
          label: activePluginName()
            ? t("play.stopReturnPlugin", { name: activePluginName()! })
            : t("play.stopReturnLibrary"),
          category: "Playback",
          keywords: ["close", "back", "library", "browse", "停止", "返回"],
          run: () => stopAndReturnToBrowse(),
        },
      );

      if (caps.canNext) {
        items.push({
          id: "cmd:next-episode",
          label: t("play.nextEpisode"),
          category: "Playback",
          keywords: ["episode", "next", "下一集"],
          run: () => triggerPluginEpisode("next"),
        });
      }
      if (caps.canPrev) {
        items.push({
          id: "cmd:prev-episode",
          label: t("play.prevEpisode"),
          category: "Playback",
          keywords: ["episode", "prev", "previous", "上一集"],
          run: () => triggerPluginEpisode("prev"),
        });
      }

      for (const spd of [0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 2.0]) {
        items.push({
          id: `cmd:speed:${spd}`,
          label: t("palette.speedItem", { speed: formatSpeed(spd) }),
          category: "Playback",
          shortcut: spd === 1.0 ? (isMac ? "⌫" : "Backspace") : undefined,
          active: Math.abs(snap.speed - spd) < 0.01,
          disabled: !hasMedia,
          keywords: ["speed", "rate", `${spd}x`, "倍速", "速度"],
          run: () => runPlayerMenuAction({ type: "speed", speed: spd }),
        });
      }

      const upscaleUnavailable = isUpscaleUnavailable(up);
      const upscaleBypassNote = formatUpscaleBypassReason(up, currentLocale());
      const upscaleEntries: Array<{ preset: UpscalePreset; sub: string; kw: string[] }> = [
        { preset: "off", sub: t("osc.upscaleOffCaption"), kw: ["upscale", "shader", "off", "超分", "关闭"] },
        { preset: "animeClean", sub: t("osc.upscaleCleanCaption"), kw: ["upscale", "shader", "artcnn", "anime", "4k", "超分", "清晰"] },
        { preset: "animeDenoise", sub: t("osc.upscaleDenoiseCaption"), kw: ["upscale", "shader", "anime4k", "denoise", "4k", "超分", "降噪"] },
        { preset: "cinemaSharp", sub: t("osc.upscaleCinemaCaption"), kw: ["upscale", "shader", "fsrcnnx", "cinema", "4k", "超分", "影院"] },
      ];
      for (const entry of upscaleEntries) {
        const disabledForHighRes = entry.preset !== "off" && upscaleUnavailable;
        items.push({
          id: `cmd:upscale:${entry.preset}`,
          label: t("palette.upscaleItem", { name: presetLabel(entry.preset) }),
          subtitle: disabledForHighRes && upscaleBypassNote ? upscaleBypassNote : entry.sub,
          category: "Super-Resolution",
          active: up.selectedPreset === entry.preset,
          disabled: !hasMedia || disabledForHighRes,
          keywords: entry.kw,
          run: () => selectUpscalePreset(entry.preset),
        });
      }

      items.push({
        id: "cmd:split-compare",
        label: up.splitCompare ? t("palette.disableSplit") : t("palette.enableSplit"),
        category: "Super-Resolution",
        active: up.splitCompare,
        disabled: up.effectivePreset === "off",
        keywords: ["split", "compare", "ab", "a/b", "upscale", "分屏", "对比"],
        run: () => toggleSplitCompare(!up.splitCompare),
      });

      const subTracks = snap.tracks.filter((tr) => tr.trackType === "sub");
      const audioTracks = snap.tracks.filter((tr) => tr.trackType === "audio");

      items.push(
        {
          id: "cmd:sub-vis",
          label: snap.subVisible ? t("palette.hideSubs") : t("palette.showSubs"),
          category: "Tracks",
          shortcut: "V",
          disabled: !hasMedia,
          keywords: ["subtitle", "sub", "cc", "captions", "字幕", "显示", "隐藏"],
          run: () => runShortcutAction({ type: "toggleSubVisibility" }),
        },
        {
          id: "cmd:sub-load",
          label: t("osc.loadExternalSub"),
          category: "Tracks",
          disabled: !hasMedia,
          keywords: ["subtitle", "srt", "ass", "vtt", "external", "load", "外挂", "字幕"],
          run: () => loadExternalSubtitle(),
        },
        {
          id: "cmd:sub-delay-plus",
          label: t("palette.subDelayPlus"),
          subtitle: t("palette.currentValue", { value: formatSignedSeconds(snap.subDelay) }),
          category: "Tracks",
          shortcut: "X",
          disabled: !hasMedia,
          keywords: ["subtitle", "delay", "offset", "sync", "字幕", "延迟"],
          run: () => runShortcutAction({ type: "subDelayDelta", delta: 0.1 }),
        },
        {
          id: "cmd:sub-delay-minus",
          label: t("palette.subDelayMinus"),
          subtitle: t("palette.currentValue", { value: formatSignedSeconds(snap.subDelay) }),
          category: "Tracks",
          shortcut: "Z",
          disabled: !hasMedia,
          keywords: ["subtitle", "delay", "offset", "sync", "字幕", "延迟", "提前"],
          run: () => runShortcutAction({ type: "subDelayDelta", delta: -0.1 }),
        },
      );

      if (Math.abs(snap.subDelay) > 0.001) {
        items.push({
          id: "cmd:sub-delay-reset",
          label: t("palette.subDelayReset"),
          subtitle: t("palette.currentValue", { value: formatSignedSeconds(snap.subDelay) }),
          category: "Tracks",
          keywords: ["subtitle", "delay", "reset", "sync", "字幕", "重置"],
          run: () => runPlayerMenuAction({ type: "subDelayReset" }),
        });
      }

      if (subTracks.length > 0) {
        items.push({
          id: "cmd:sub-track:off",
          label: t("palette.subTrackOff"),
          category: "Tracks",
          active: snap.activeSubId === null,
          keywords: ["subtitle", "sub", "off", "disable", "字幕", "关闭"],
          run: () => runPlayerMenuAction({ type: "subTrack", id: null }),
        });
        for (const tr of subTracks) {
          const desc = describeTrackChoice(snap.tracks, tr.id, "sub");
          items.push({
            id: `cmd:sub-track:${tr.id}`,
            label: t("palette.subTrackItem", { name: desc }),
            category: "Tracks",
            active: snap.activeSubId === tr.id,
            keywords: [
              "subtitle",
              "sub",
              "字幕",
              tr.lang ?? "",
              formatTrackLanguage(tr.lang, "zh") ?? "",
              formatTrackLanguage(tr.lang, "en") ?? "",
              tr.codec ?? "",
              tr.title ?? "",
            ],
            run: () => runPlayerMenuAction({ type: "subTrack", id: tr.id }),
          });
        }
      }

      for (const tr of audioTracks) {
        const desc = describeTrackChoice(snap.tracks, tr.id, "audio");
        items.push({
          id: `cmd:audio-track:${tr.id}`,
          label: t("palette.audioTrackItem", { name: desc }),
          category: "Tracks",
          active: snap.activeAudioId === tr.id,
          keywords: [
            "audio",
            "sound",
            "track",
            "音轨",
            "音频",
            tr.lang ?? "",
            formatTrackLanguage(tr.lang, "zh") ?? "",
            formatTrackLanguage(tr.lang, "en") ?? "",
            tr.codec ?? "",
            tr.title ?? "",
          ],
          run: () => runPlayerMenuAction({ type: "audioTrack", id: tr.id }),
        });
      }

      items.push(
        {
          id: "cmd:mute",
          label: snap.muted ? t("palette.unmuteAudio") : t("palette.muteAudio"),
          category: "Tracks",
          shortcut: "M",
          keywords: ["audio", "volume", "mute", "静音", "音量"],
          run: () => runShortcutAction({ type: "toggleMute" }),
        },
        {
          id: "cmd:mini-player",
          label: t("play.miniPlayerTip").replace(/\s*\(Esc\)$/, ""),
          category: "Window",
          shortcut: "Esc",
          disabled: !hasMedia,
          keywords: ["pip", "mini", "picture", "minimize", "小窗", "迷你"],
          run: () => enterMiniPlayer(),
        },
        {
          id: "cmd:fullscreen",
          label: fullscreen() ? t("palette.exitFullscreen") : t("palette.enterFullscreen"),
          category: "Window",
          shortcut: "F",
          keywords: ["fullscreen", "window", "全屏"],
          run: () => toggleFullscreen(),
        },
        {
          id: "cmd:pin",
          label: pinned() ? t("palette.unpinWindow") : t("palette.floatWindow"),
          category: "Window",
          shortcut: `${mod}${shift}P`,
          active: pinned(),
          keywords: ["pin", "top", "float", "always", "置顶"],
          run: () => togglePin(),
        },
        {
          id: "cmd:scale-50",
          label: t("palette.scaleHalf"),
          category: "Window",
          shortcut: `${mod}1`,
          disabled: !hasMedia,
          keywords: ["size", "scale", "resize", "half", "缩放", "尺寸"],
          run: () => runShortcutAction({ type: "scaleWindow", multiplier: 0.5 }),
        },
        {
          id: "cmd:scale-100",
          label: t("palette.scaleOriginal"),
          category: "Window",
          shortcut: `${mod}2`,
          disabled: !hasMedia,
          keywords: ["size", "scale", "resize", "original", "native", "缩放", "原始"],
          run: () => runShortcutAction({ type: "scaleWindow", multiplier: 1.0 }),
        },
        {
          id: "cmd:scale-200",
          label: t("palette.scaleDouble"),
          category: "Window",
          shortcut: `${mod}3`,
          disabled: !hasMedia,
          keywords: ["size", "scale", "resize", "double", "缩放", "双倍"],
          run: () => runShortcutAction({ type: "scaleWindow", multiplier: 2.0 }),
        },
        {
          id: "cmd:screenshot",
          label: t("menu.screenshot"),
          category: "Window",
          shortcut: "S",
          disabled: !hasMedia,
          keywords: ["capture", "frame", "png", "screenshot", "截图"],
          run: () => captureScreenshot(),
        },
        {
          id: "cmd:stats",
          label: statsOpen() ? t("palette.hideStats") : t("palette.showStats"),
          category: "Window",
          shortcut: "I",
          active: statsOpen(),
          keywords: ["stats", "nerds", "codec", "bitrate", "fps", "debug", "统计", "信息"],
          run: () => toggleStats(),
        },
        {
          id: "cmd:copy-timestamp",
          label: t("palette.copyTimestamp"),
          subtitle: formatTimecode(snap.position),
          category: "Window",
          disabled: !hasMedia,
          keywords: ["copy", "time", "timestamp", "复制", "时间"],
          run: () => copyToClipboard(t("osd.copiedTimestamp"), formatTimecode(snap.position)),
        },
      );

      if (snap.path && isLocalMediaPath(snap.path)) {
        items.push({
          id: "cmd:copy-path",
          label: t("menu.copyFilePath"),
          category: "Window",
          keywords: ["copy", "path", "file", "复制", "路径"],
          run: () => copyToClipboard(t("osd.copiedPath"), snap.path!),
        });
      }

      for (const ratio of [null, "16:9", "2.35:1", "4:3", "16:10"] as const) {
        items.push({
          id: `cmd:aspect:${ratio ?? "auto"}`,
          label: t("palette.aspectItem", { ratio: ratio ?? t("osd.aspectDefault") }),
          category: "Window",
          active: aspectOverride() === ratio,
          disabled: !hasMedia,
          keywords: ["aspect", "ratio", "比例", ratio ?? "default"],
          run: () => runPlayerMenuAction({ type: "aspect", aspect: ratio }),
        });
      }
    } else {
      if (mode() === "miniPlayer") {
        items.push(
          {
            id: "cmd:expand-mini",
            label: t("palette.expandMini"),
            subtitle: displayTitle() || undefined,
            category: "Playback",
            keywords: ["mini", "expand", "video", "resume", "小窗", "恢复"],
            run: () => expandFromMiniPlayer(),
          },
          {
            id: "cmd:mini-pause",
            label: snapshot().paused ? t("palette.resumeMini") : t("palette.pauseMini"),
            category: "Playback",
            keywords: ["mini", "play", "pause", "小窗", "播放", "暂停"],
            run: () => void ipc.togglePause(),
          },
          {
            id: "cmd:mini-close",
            label: t("palette.closeMini"),
            category: "Playback",
            keywords: ["mini", "stop", "close", "小窗", "关闭"],
            run: () => stopAndReturnToBrowse(),
          },
        );
      }

      items.push(
        {
          id: "cmd:open-file",
          label: t("palette.openLocalVideo"),
          category: "Navigation",
          shortcut: `${mod}O`,
          keywords: ["open", "video", "file", "local", "打开", "视频", "本地"],
          run: () => handleOpenDialog(),
        },
        {
          id: "cmd:open-url",
          label: t("palette.openStreamUrl"),
          category: "Navigation",
          shortcut: `${mod}U`,
          keywords: ["url", "stream", "http", "hls", "m3u8", "network", "链接", "流媒体"],
          run: () => openUrlModal(),
        },
      );

      if (activeTab() !== HOME_TAB) {
        items.push({
          id: "cmd:nav-home",
          label: t("palette.goHome"),
          category: "Navigation",
          keywords: ["home", "local", "recent", "首页"],
          run: () => handleSelectTab(HOME_TAB),
        });
      }

      items.push({
        id: "cmd:nav-plugins",
        label: t("palette.managePlugins"),
        category: "Navigation",
        keywords: ["plugins", "extensions", "sources", "插件", "媒体源"],
        run: () => void ipc.openSettingsWindow(),
      });

      for (const p of plugins()) {
        if (!p.enabled) continue;
        items.push({
          id: `cmd:plugin:${p.id}`,
          label: t("palette.openPlugin", { name: p.name }),
          subtitle: p.description ?? undefined,
          category: "Navigation",
          active: activeTab() === p.id,
          keywords: ["plugin", "插件", p.name, p.id],
          run: () => handleSelectTab(p.id),
        });
      }

      for (const recent of recentItems()) {
        const finished = isNearlyFinished(recent.lastPosition, recent.duration);
        const sub =
          recent.duration > 0
            ? `${formatRemainingBrief(recent.lastPosition, recent.duration, loc)} · ${formatTimecode(recent.duration)}`
            : t("browse.localFile");
        items.push({
          id: `cmd:recent:${recent.path}`,
          label: recent.title,
          subtitle: sub,
          category: "Recent",
          keywords: ["recent", "resume", "video", "最近", recent.path],
          run: () => openPath(recent.path, finished ? 0 : recent.lastPosition),
        });
      }
    }

    if (mode() === "play") {
      items.push(
        {
          id: "cmd:open-file-play",
          label: t("palette.openLocalVideo"),
          category: "Navigation",
          shortcut: `${mod}O`,
          keywords: ["open", "video", "file", "打开", "视频"],
          run: () => handleOpenDialog(),
        },
        {
          id: "cmd:open-url-play",
          label: t("palette.openStreamUrl"),
          category: "Navigation",
          shortcut: `${mod}U`,
          keywords: ["url", "stream", "http", "hls", "m3u8", "链接", "流媒体"],
          run: () => openUrlModal(),
        },
      );
    }

    items.push({
      id: "cmd:settings",
      label: t("palette.openSettings"),
      category: "Navigation",
      shortcut: `${mod},`,
      keywords: ["settings", "preferences", "theme", "opacity", "shortcuts", "language", "设置", "偏好", "语言", "快捷键"],
      run: () => ipc.openSettingsWindow(),
    });

    for (const pref of LANGUAGE_PREFERENCES) {
      const label = pref === "system" ? t("settings.languageSystem") : LOCALE_NATIVE_LABELS[pref];
      items.push({
        id: `cmd:lang:${pref}`,
        label: t("palette.languageItem", { label }),
        category: "Navigation",
        active: appSettings().language === pref,
        keywords: ["language", "locale", "i18n", "english", "chinese", "中文", "英文", "语言", pref],
        run: () => {
          const next = saveAppSettings({ ...appSettings(), language: pref });
          applyExternalSettings(next);
          void ipc.broadcastSettings(next);
          pushLocalAccountSnapshot(next, recentItems());
        },
      });
    }

    return items;
  });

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
        return showOsd(t("osd.speed"), formatSpeed(action.speed));
      case "speedDelta":
        return adjustSpeed(action.delta);
      case "audioTrack":
        await ipc.setAudioTrack(action.id);
        return showOsd(t("osd.audio"), describeTrackChoice(snap.tracks, action.id, "audio"));
      case "cycleAudio":
        return runShortcutAction({ type: "cycleAudioTrack", forward: true });
      case "mute":
        return runShortcutAction({ type: "toggleMute" });
      case "volume":
        return adjustVolume(action.delta);
      case "audioDelay": {
        const next = Math.round((snap.audioDelay + action.delta) * 10) / 10;
        await ipc.addAudioDelay(action.delta);
        return showOsd(t("osd.audioDelay"), formatSignedSeconds(next));
      }
      case "audioDelayReset":
        await ipc.setAudioDelay(0);
        return showOsd(t("osd.audioDelay"), formatSignedSeconds(0));
      case "subTrack":
        await ipc.setSubTrack(action.id);
        return showOsd(t("osd.subtitles"), describeTrackChoice(snap.tracks, action.id, "sub"));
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
        return showOsd(t("osd.subDelay"), formatSignedSeconds(0));
      case "aspect":
        setAspectOverride(action.aspect);
        await ipc.setAspectOverride(action.aspect);
        return showOsd(t("osd.aspectRatio"), action.aspect ?? t("osd.aspectDefault"));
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
        return copyToClipboard(t("osd.copiedTimestamp"), formatTimecode(snap.position));
      case "copyPath":
        if (snap.path) return copyToClipboard(t("osd.copiedPath"), snap.path);
        return;
    }
  }

  function closeContextMenu() {
    if (!contextMenu()) return;
    setContextMenu(null);
    syncOverlayLock();
  }

  function handleCanvasContextMenu(e: MouseEvent) {
    e.preventDefault();
    if (mode() !== "play") return;
    dragGuard = dragGuardCancel(dragGuard);
    if (activePopover() !== "none") {
      setActivePopover("none");
    }
    if (commandPaletteOpen()) setCommandPaletteOpen(false);
    if (urlModalOpen()) setUrlModalOpen(false);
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
        handleTogglePauseOptimistic(true);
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
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.altKey && e.key.toLowerCase() === "k" && !isIos()) {
      e.preventDefault();
      if (commandPaletteOpen()) closeCommandPalette();
      else openCommandPalette();
      return;
    }

    if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f" && !isIos() && mode() !== "play") {
      e.preventDefault();
      if (globalSearchOpen()) closeGlobalSearch();
      else openGlobalSearch();
      return;
    }

    // Yield keyboard shortcuts while a modal dialog or context menu owns focus.
    if (commandPaletteOpen() || globalSearchOpen() || urlModalOpen() || contextMenu() !== null) {
      if (e.key === "Escape") {
        e.preventDefault();
        if (commandPaletteOpen()) closeCommandPalette();
        else if (globalSearchOpen()) closeGlobalSearch();
        else if (urlModalOpen()) closeUrlModal();
        else closeContextMenu();
      }
      return;
    }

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
      case "openUrl":
        openUrlModal();
        break;
      case "openCommandPalette":
        openCommandPalette();
        break;
      case "openSettings":
        await ipc.openSettingsWindow();
        break;
      case "toggleAlwaysOnTop":
        await togglePin();
        break;
      case "togglePause":
        handleTogglePauseOptimistic(true);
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
      case "seekPercent": {
        const dur = snapshot().duration;
        if (dur <= 0) break;
        const target = (action.percent / 100) * dur;
        await ipc.seekAbsolute(target);
        showOsd(`${action.percent}%`, formatTimecode(target));
        break;
      }
      case "frameStep":
        await ipc.frameStep();
        showOsd(t("osd.nextFrame"));
        break;
      case "frameBackStep":
        await ipc.frameBackStep();
        showOsd(t("osd.prevFrame"));
        break;
      case "volumeDelta":
        await adjustVolume(action.delta);
        break;
      case "toggleMute":
        handleToggleMuteOptimistic(true);
        break;
      case "speedDelta":
        await adjustSpeed(action.delta);
        break;
      case "resetSpeed":
        handleSetSpeedOptimistic(1.0, true);
        break;
      case "toggleSubVisibility":
        handleToggleSubVisibilityOptimistic(true);
        break;
      case "cycleSubTrack": {
        const hasSubs = snapshot().tracks.some((tr) => tr.trackType === "sub");
        if (!hasSubs) {
          showOsd(t("osd.subtitles"), t("common.none"));
          break;
        }
        pendingTrackOsd = "sub";
        await ipc.cycleSubTrack(action.forward);
        break;
      }
      case "cycleAudioTrack": {
        const hasAudio = snapshot().tracks.some((tr) => tr.trackType === "audio");
        if (!hasAudio) {
          showOsd(t("osd.audio"), t("common.none"));
          break;
        }
        pendingTrackOsd = "audio";
        await ipc.cycleAudioTrack(action.forward);
        break;
      }
      case "subDelayDelta": {
        const next = Math.round((snapshot().subDelay + action.delta) * 10) / 10;
        await ipc.addSubDelay(action.delta);
        showOsd(t("osd.subDelay"), formatSignedSeconds(next));
        break;
      }
      case "toggleFullscreen":
        await toggleFullscreen();
        break;
      case "scaleWindow":
        await ipc.scaleWindowToVideo(action.multiplier);
        showOsd(t("osd.windowSize"), `${Math.round(action.multiplier * 100)}%`);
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
        if (commandPaletteOpen()) {
          closeCommandPalette();
        } else if (urlModalOpen()) {
          closeUrlModal();
        } else if (contextMenu() !== null) {
          closeContextMenu();
        } else if (activePopover() !== "none") {
          setActivePopover("none");
          syncOverlayLock();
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
    let resizeRaf: number | undefined;
    let resizeStateTimer: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => {
      if (resizeRaf === undefined) {
        resizeRaf = requestAnimationFrame(() => {
          resizeRaf = undefined;
          setWindowSize({ width: window.innerWidth, height: window.innerHeight });
        });
      }
      if (resizeStateTimer) clearTimeout(resizeStateTimer);
      resizeStateTimer = setTimeout(() => {
        resizeStateTimer = undefined;
        void ipc.isWindowFullscreen().then((fs) => setFullscreen(fs));
        if (os() !== "macos") {
          void ipc.isWindowMaximized().then((m) => setMaximized(m));
        }
      }, 120);
    };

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
    void ipc.setAutoFitWindow(appSettings().autoFitWindow);

    let unlistenDrop: (() => void) | undefined;
    let unlistenOpenFile: (() => void) | undefined;
    let unlistenPluginProgress: (() => void) | undefined;
    let unlistenUpscale: (() => void) | undefined;
    let unlistenMenu: (() => void) | undefined;
    let unlistenSettings: (() => void) | undefined;
    let unlistenHubSummary: (() => void) | undefined;
    let unlistenPluginsChanged: (() => void) | undefined;
    let unlistenPluginDataCleared: (() => void) | undefined;
    let unlistenIosRemote: (() => void) | undefined;
    let unlistenWindowHidden: (() => void) | undefined;
    let unlistenAccountSync: (() => void) | undefined;
    let disposed = false;

    void (async () => {
      const [
        dropCleanup,
        openFileCleanup,
        progressCleanup,
        upscaleCleanup,
        menuCleanup,
        settingsCleanup,
        hubSummaryCleanup,
        pluginsChangedCleanup,
        pluginDataClearedCleanup,
        iosRemoteCleanup,
        windowHiddenCleanup,
        accountSyncCleanup,
      ] = await Promise.all([
        ipc.listenFileDrop(
          (hovering) => setDragOver(hovering),
          (paths) => {
            if (paths.length > 0) void handleDroppedPaths(paths);
          },
        ),
        ipc.listenOpenFile((path) => {
          void openPath(path);
        }),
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
        ipc.listenPluginsChanged((nextPlugins) => {
          setPlugins(nextPlugins);
          for (const p of nextPlugins) {
            if (!p.enabled && (mountedPluginIds().includes(p.id) || activeTab() === p.id)) {
              unmountPlugin(p.id);
            }
          }
        }),
        ipc.listenPluginDataCleared((pluginId) => {
          setHubSummaries((prev) => {
            if (!(pluginId in prev)) return prev;
            const next = { ...prev };
            delete next[pluginId];
            return next;
          });
          if (mountedPluginIds().includes(pluginId) || activeTab() === pluginId) {
            unmountPlugin(pluginId);
          }
        }),
        ipc.listenIosRemoteCommand((command) => {
          if (command === "next") triggerPluginEpisode("next");
          else if (command === "prev") triggerPluginEpisode("prev");
          else if (command === "togglePause") void ipc.togglePause();
          else if (command === "play") void ipc.setPaused(false);
          else if (command === "pause") void ipc.setPaused(true);
        }),
        ipc.listenWindowHidden(() => {
          if (mode() !== "browse") {
            void stopAndReturnToBrowse();
          }
        }),
        ipc.listenAccountSyncApplied((payload) => {
          const applied = applyRemoteSyncPayload(payload);
          if (applied.settings) {
            applyExternalSettings(applied.settings);
            void ipc.broadcastSettings(applied.settings);
          }
          if (applied.recentItems) {
            setRecentItems(applied.recentItems);
          }
        }),
      ]);

      if (disposed) {
        dropCleanup();
        openFileCleanup();
        progressCleanup();
        upscaleCleanup();
        menuCleanup();
        settingsCleanup();
        hubSummaryCleanup();
        pluginsChangedCleanup();
        pluginDataClearedCleanup();
        iosRemoteCleanup();
        windowHiddenCleanup();
        accountSyncCleanup();
        return;
      }
      unlistenMenu = menuCleanup;
      unlistenDrop = dropCleanup;
      unlistenOpenFile = openFileCleanup;
      unlistenPluginProgress = progressCleanup;
      unlistenUpscale = upscaleCleanup;
      unlistenSettings = settingsCleanup;
      unlistenHubSummary = hubSummaryCleanup;
      unlistenPluginsChanged = pluginsChangedCleanup;
      unlistenPluginDataCleared = pluginDataClearedCleanup;
      unlistenIosRemote = iosRemoteCleanup;
      unlistenWindowHidden = windowHiddenCleanup;
      unlistenAccountSync = accountSyncCleanup;

      pushLocalAccountSnapshot(appSettings(), recentItems());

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
      const handoff =
        !info.startupFile && info.os !== "ios"
          ? await ipc.updaterTakeHandoff().catch(() => null)
          : null;
      const handoffState = (handoff?.app_state ?? null) as Partial<ZoetHandoffState> | null;

      if (handoffState?.activeTab && info.os !== "ios") {
        handleSelectTab(handoffState.activeTab);
      }
      const initialPreset =
        info.startupUpscale ??
        handoffState?.upscalePreset ??
        (appSettings().defaultUpscale !== "off" ? appSettings().defaultUpscale : null);
      if (initialPreset) {
        const st = await ipc.setUpscalePreset(initialPreset);
        setUpscaleStatus(st);
      }
      if (info.startupSplitCompare || handoffState?.splitCompare) {
        const st = await ipc.setUpscaleSplitCompare(true);
        setUpscaleStatus(st);
      }
      if (handoffState?.pinned && info.os !== "ios") {
        setPinned(true);
        await ipc.setWindowAlwaysOnTop(true);
      }
      if (info.startupFile) {
        await openPath(info.startupFile);
      } else if (
        handoffState?.mediaPath &&
        (handoffState.mode === "play" || handoffState.mode === "miniPlayer")
      ) {
        const restorePos =
          typeof handoffState.timePos === "number" && Number.isFinite(handoffState.timePos)
            ? Math.max(0, handoffState.timePos)
            : 0;
        const restoreSpeed =
          typeof handoffState.speed === "number" &&
          Number.isFinite(handoffState.speed) &&
          handoffState.speed > 0
            ? handoffState.speed
            : 1;
        pendingRestorePaused = Boolean(handoffState.paused);
        if (typeof handoffState.volume === "number" && Number.isFinite(handoffState.volume)) {
          await ipc.setVolume(handoffState.volume);
        }
        if (handoffState.muted) {
          await ipc.toggleMute();
        }
        const sess = handoffState.pluginSession;
        if (sess && pluginList.some((p) => p.id === sess.pluginId && p.enabled)) {
          await openPluginSession(sess.pluginId, {
            ...sess.payload,
            startPosition: restorePos,
            speed: restoreSpeed,
          });
        } else {
          await openPath(handoffState.mediaPath, restorePos, restoreSpeed);
        }
        if (handoffState.paused) {
          await ipc.setPaused(true);
        }
        if (handoffState.mode === "miniPlayer") {
          setMode("miniPlayer");
          await ipc.setWindowMode("miniPlayer", miniRect());
        }
      }
      if (info.os !== "ios") {
        void ipc.isWindowFullscreen().then((fs) => setFullscreen(fs));
      }
      // Reveal the hidden desktop window only after glass chrome, theme, and initial UI have painted.
      requestAnimationFrame(() => {
        void ipc.revealMainWindow();
      });
    })();

    onCleanup(() => {
      disposed = true;
      if (resizeRaf !== undefined) cancelAnimationFrame(resizeRaf);
      if (resizeStateTimer) clearTimeout(resizeStateTimer);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", executeShortcut);
      window.removeEventListener("keyup", handleKeyUp);
      unlistenDrop?.();
      unlistenOpenFile?.();
      unlistenPluginProgress?.();
      unlistenUpscale?.();
      unlistenMenu?.();
      unlistenSettings?.();
      unlistenHubSummary?.();
      unlistenPluginsChanged?.();
      unlistenPluginDataCleared?.();
      unlistenIosRemote?.();
      unlistenWindowHidden?.();
      unlistenAccountSync?.();
      pluginBridge.dispose();
      cancelHideTimer();
      if (osdTimer) clearTimeout(osdTimer);
      if (browseToastTimer) clearTimeout(browseToastTimer);
      if (introDismissTimer) clearTimeout(introDismissTimer);
      if (singleClickTimer) clearTimeout(singleClickTimer);
      if (glassSyncRaf !== undefined) cancelAnimationFrame(glassSyncRaf);
      if (miniSyncRaf !== undefined) cancelAnimationFrame(miniSyncRaf);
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
            hubSummaries={hubSummaries()}
            activeTab={activeTab()}
            mountedPluginIds={mountedPluginIds()}
            busyPluginId={busyPluginId()}
            recentItems={recentItems()}
            thumbnails={thumbnails()}
            dragOver={dragOver()}
            miniActive={mode() === "miniPlayer"}
            miniRect={miniRect()}
            miniTitle={displayTitle()}
            toastMessage={browseToast()}
            snapshot={snapshot()}
            updateStatus={autoUpdate.status()}
            onActivateUpdate={() => void autoUpdate.triggerUpdate()}
            onOpenSettings={() => void ipc.openSettingsWindow()}
            onOpenGlobalSearch={openGlobalSearch}
            onOpenUrlDialog={openUrlModal}
            onSelectTab={handleSelectTab}
            onOpenHubItem={handleOpenHubItem}
            onRegisterPluginIframe={(id, iframe, loaded) =>
              handleRegisterPluginIframe(id, iframe, Boolean(loaded))
            }
            onTogglePluginEnabled={(id, enabled) => void handleTogglePluginEnabled(id, enabled)}
            onClearPluginData={(id) => void handleClearPluginData(id)}
            onOpenDialog={handleOpenDialog}
            onOpenRecent={(item, fromStart) =>
              void openPath(item.path, fromStart ? 0 : item.lastPosition)
            }
            onCopyRecentPath={(path) => void copyToClipboard(t("browse.toastCopiedPath"), path)}
            onRemoveRecent={handleRemoveRecent}
            onClearRecent={handleClearRecent}
            onExpandMini={expandFromMiniPlayer}
            onToggleMiniPause={() => void ipc.togglePause()}
            onToggleMiniMute={() => void ipc.toggleMute()}
            onCloseMini={stopAndReturnToBrowse}
            onDragMiniRect={handleMiniDragRect}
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
          onToggleBackgroundPause={() => handleTogglePauseOptimistic()}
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
              upscaleStatus={upscaleStatus()}
              streamReady={streamReady()}
              startupPhase={startupPhase()}
              playbackError={playbackError()}
              markers={activeMarkers()}
              activeSkipMarker={activeSkipMarker()}
              capabilities={activeCapabilities()}
              externalSubtitles={activeSession()?.payload.externalSubtitles ?? []}
              pluginId={activeSession()?.pluginId ?? null}
              doubleTapSeekSeconds={appSettings().mobileSeekStepSeconds}
              autoLandscape={appSettings().mobileAutoLandscape}
              onBack={() => void stopAndReturnToBrowse()}
              onTogglePause={() => handleTogglePauseOptimistic(false)}
              onSeekAbsolute={(secs) => void ipc.seekAbsolute(secs)}
              onSeekRelative={(delta) => void ipc.seekRelative(delta)}
              onSetVolume={(v) => handleSetVolumeOptimistic(v, false)}
              onSetSpeed={(spd) => handleSetSpeedOptimistic(spd, false)}
              onSelectUpscalePreset={(preset) => void selectUpscalePreset(preset)}
              onToggleSplitCompare={(enabled) => void toggleSplitCompare(enabled)}
              onSelectAudioTrack={(id) => handleSelectAudioTrackOptimistic(id, false)}
              onSelectSubTrack={(id) => handleSelectSubTrackOptimistic(id, false)}
              onToggleSubVisibility={() => handleToggleSubVisibilityOptimistic(false)}
              onAddSubDelay={(delta) => handleAddSubDelayOptimistic(delta, false)}
              onResetSubDelay={() => handleResetSubDelayOptimistic(false)}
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
          {/* Minimal cinematic startup veil with sleek progress-bar shimmer (no spinner) */}
          <div
            class="play-startup-backdrop"
            classList={{
              "is-ready": streamReady() && !playbackError(),
              "is-error": Boolean(playbackError()),
            }}
            aria-hidden={streamReady() && !playbackError()}
          >
            <div class="play-startup-center">
              <Show
                when={playbackError()}
                fallback={
                  <>
                    <div class="play-startup-title">{displayTitle() || t("play.loadingVideo")}</div>
                    <div class="play-loading-bar" aria-hidden="true">
                      <div class="play-loading-shimmer" />
                    </div>
                    <div class="play-startup-sub">
                      {startupPhase() === "buffering"
                        ? t("play.startingPlayback")
                        : activeSession()
                          ? t("play.connectingStream")
                          : t("play.preparingPlayback")}
                    </div>
                  </>
                }
              >
                {(err) => (
                  <>
                    <div class="play-startup-title">{t("mobilePlayer.playbackFailed")}</div>
                    <div class="play-startup-error-detail">{err()}</div>
                    <button
                      type="button"
                      class="play-startup-back-btn"
                      onClick={() => void stopAndReturnToBrowse()}
                    >
                      {t("mobilePlayer.goBack")}
                    </button>
                  </>
                )}
              </Show>
            </div>
          </div>

          {/* Unobtrusive whisper-thin bottom shimmer while buffering mid-playback */}
          <Show when={streamReady() && Boolean(snapshot().buffering)}>
            <div class="play-edge-loading-bar" aria-hidden="true">
              <div class="play-loading-shimmer" />
            </div>
          </Show>

          <div
            class="hud-scrim"
            classList={{ "is-visible": hudVisible() }}
            aria-hidden="true"
          />
          <TopBar
            os={os()}
            maximized={maximized()}
            fullscreen={fullscreen()}
            title={displayPrimaryTitle()}
            subtitle={displaySubtitle()}
            backLabel={activePluginName()}
            loading={!streamReady()}
            visible={hudVisible()}
            pinned={pinned()}
            snapshot={snapshot()}
            upscaleStatus={upscaleStatus()}
            statsOpen={statsOpen()}
            updateStatus={autoUpdate.status()}
            onActivateUpdate={() => void autoUpdate.triggerUpdate()}
            onToggleStats={() => setStatsOpen((v) => !v)}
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

          {/* Whisper-quiet A/B Split Compare labels flanking the center split divider */}
          <Show
            when={
              upscaleStatus().splitCompare && upscaleStatus().effectivePreset !== "off"
            }
          >
            <div class="split-compare-labels" aria-hidden="true">
              <span class="split-compare-pill is-left">{t("play.splitOriginal")}</span>
              <span class="split-compare-pill is-right">
                {presetSplitLabel(upscaleStatus().effectivePreset)}
              </span>
            </div>
          </Show>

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
                <span>
                  {t("play.gpuOverload", { rate: alert().dropRatePercent.toFixed(1) })}
                </span>
                <button
                  type="button"
                  class="popover-toggle-pill is-selected"
                  onClick={() => void handleDowngradeUpscale()}
                >
                  {t("play.switchPreset", { preset: presetLabel(alert().suggestedPreset) })}
                </button>
                <button
                  type="button"
                  class="popover-toggle-pill"
                  onClick={() => void handleDismissOverload()}
                >
                  {t("common.dismiss")}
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
                      ? t("play.nextEpisode")
                      : t("play.skipCredits")
                    : t("play.skipIntro")}
                </span>
                <kbd class="skip-intro-kbd">Tab</kbd>
              </button>
            )}
          </Show>

          <FloatingOsc
            os={os()}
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
            onTogglePause={() => handleTogglePauseOptimistic(true)}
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
            onSetVolume={(v) => handleSetVolumeOptimistic(v, true)}
            onToggleMute={() => handleToggleMuteOptimistic(true)}
            onSetSpeed={(s) => handleSetSpeedOptimistic(s, true)}
            onToggleSubVisibility={() => handleToggleSubVisibilityOptimistic(true)}
            onSelectSubTrack={(id) => handleSelectSubTrackOptimistic(id, true)}
            onSelectAudioTrack={(id) => handleSelectAudioTrackOptimistic(id, true)}
            onAddSubDelay={(delta) => handleAddSubDelayOptimistic(delta, true)}
            onResetSubDelay={() => handleResetSubDelayOptimistic(true)}
            onLoadExternalSubtitle={() => void loadExternalSubtitle()}
            onSelectUpscalePreset={(preset) => void selectUpscalePreset(preset)}
            onToggleSplitCompare={(enabled) => void toggleSplitCompare(enabled)}
            onEnterMiniPlayer={() => void enterMiniPlayer()}
            onToggleFullscreen={() => void toggleFullscreen()}
            onHoverChange={(hovering) => applyHudLockPatch({ hoveringChrome: hovering })}
            onScrubbingChange={(scrubbing) => applyHudLockPatch({ scrubbing })}
            onDraggingOscChange={(draggingOsc) => applyHudLockPatch({ draggingOsc })}
            onResetOscPosition={() => showOsd(t("osd.controls"), t("osd.controlsReset"))}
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

          <Show when={commandPaletteOpen()}>
            <CommandPalette
              commands={paletteCommands()}
              inPlayMode={true}
              onClose={closeCommandPalette}
              onHoverChange={(hovering) => applyHudLockPatch({ hoveringChrome: hovering })}
            />
          </Show>

          <Show when={urlModalOpen()}>
            <OpenUrlModal
              inPlayMode={true}
              onSubmit={(url) => void openPath(url)}
              onClose={closeUrlModal}
              onHoverChange={(hovering) => applyHudLockPatch({ hoveringChrome: hovering })}
            />
          </Show>

          <Show when={dragOver()}>
            <div class="drop-scrim">
              <div class="drop-pill glass-surface" data-glass-id="drop-pill">
                {t("play.dropMediaOrSub")}
              </div>
            </div>
          </Show>
        </div>
        </Show>
      </Show>

      {/* Browse / Mini-Player Global Search, Command Palette & Open Stream URL modals */}
      <Show when={!isIos() && mode() !== "play" && globalSearchOpen()}>
        <GlobalSearchModal
          os={os()}
          recentItems={recentItems()}
          thumbnails={thumbnails()}
          enabledPlugins={plugins().filter((p) => p.enabled)}
          searchPlugin={handleSearchPlugin}
          onOpenRecent={(item) => void openPath(item.path, item.lastPosition)}
          onOpenPluginItem={handleOpenPluginSearchItem}
          onOpenCommandPalette={openCommandPalette}
          onClose={closeGlobalSearch}
        />
      </Show>

      <Show when={!isIos() && mode() !== "play" && commandPaletteOpen()}>
        <CommandPalette
          commands={paletteCommands()}
          inPlayMode={false}
          onClose={closeCommandPalette}
        />
      </Show>

      <Show when={!isIos() && mode() !== "play" && urlModalOpen()}>
        <OpenUrlModal
          inPlayMode={false}
          onSubmit={(url) => void openPath(url)}
          onClose={closeUrlModal}
        />
      </Show>
    </div>
  );
}
