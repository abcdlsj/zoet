import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
  Show,
  untrack,
} from "solid-js";
import { BrowseView } from "./components/BrowseView";
import { FloatingOsc, type ActivePopover } from "./components/FloatingOsc";
import { OsdPill, type OsdState } from "./components/OsdPill";
import { TopBar } from "./components/TopBar";
import {
  createDragGuardState,
  DOUBLE_CLICK_WINDOW_MS,
  dragGuardPointerDown,
  dragGuardPointerMove,
  dragGuardPointerUp,
} from "./lib/dragGuard";
import {
  deriveFilename,
  formatSignedSeconds,
  formatSpeed,
  formatTimecode,
} from "./lib/format";
import {
  createHudMachine,
  HUD_IDLE_HIDE_MS,
  onHudIdleTimeout,
  onHudPointerMove,
  updateHudLocks,
} from "./lib/hudStateMachine";
import * as ipc from "./lib/ipc";
import { loadRecentMedia, upsertRecentMedia } from "./lib/recentStore";
import {
  LONG_PRESS_SPEED_MS,
  resolveShortcut,
  TEMP_FAST_FORWARD_SPEED,
} from "./lib/shortcuts";
import {
  INITIAL_SNAPSHOT,
  type HudEvent,
  type PlaybackSnapshot,
  type RecentMediaItem,
  type ViewportRect,
  type WindowMode,
} from "./lib/types";

const OSD_HOLD_MS = 1200;
const MINI_MARGIN = 24;

export function App() {
  const [os, setOs] = createSignal("macos");
  const [mode, setMode] = createSignal<WindowMode>("browse");
  const [snapshot, setSnapshot] = createSignal<PlaybackSnapshot>(INITIAL_SNAPSHOT);
  const [recentItems, setRecentItems] = createSignal<RecentMediaItem[]>(loadRecentMedia());
  const [dragOver, setDragOver] = createSignal(false);
  const [fullscreen, setFullscreen] = createSignal(false);
  const [pinned, setPinned] = createSignal(false);
  const [activePopover, setActivePopover] = createSignal<ActivePopover>("none");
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

  // Anti-accidental-click window drag guard state.
  let dragGuard = createDragGuardState();
  let singleClickTimer: ReturnType<typeof setTimeout> | undefined;

  // Long-press Right Arrow temporary speedup state.
  let rightArrowTimer: ReturnType<typeof setTimeout> | undefined;
  let rightArrowHeld = false;
  let tempSpeedActive = false;
  let preTempSpeed = 1.0;

  // Horizontal two-finger trackpad seek accumulator.
  let wheelSeekAccum = 0;
  let wheelSeekFlushTimer: ReturnType<typeof setTimeout> | undefined;

  const hudVisible = createMemo(() => mode() === "play" && hudMachine().state !== "hidden");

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
    hideTimer = setTimeout(() => {
      setHudMachine((prev) => onHudIdleTimeout(prev));
    }, HUD_IDLE_HIDE_MS);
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

  // Synchronize native macOS traffic lights & cursor visibility with HUD visibility.
  createEffect(() => {
    const inPlay = mode() === "play";
    const visible = inPlay ? hudMachine().state !== "hidden" : true;
    void ipc.setHudChromeVisible(visible);
  });

  // Lock HUD visible whenever playback is paused.
  createEffect(() => {
    const paused = snapshot().paused || snapshot().eofReached;
    applyHudLockPatch({ paused });
  });

  // Sync Mini-Player viewport rect with native compositor when window resizes.
  createEffect(() => {
    if (mode() === "miniPlayer") {
      void ipc.setWindowMode("miniPlayer", miniRect());
    }
  });

  function persistRecent(snap: PlaybackSnapshot) {
    if (!snap.path) return;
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

  function handleHudEvent(event: HudEvent) {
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
        break;
      case "fileLoaded":
        setMode("play");
        showOsd(event.title || deriveFilename(event.path));
        scheduleHideTimer();
        break;
      case "endFile":
        if (event.reason === "error" && event.error) {
          showOsd("Playback Error", event.error);
        } else if (event.reason === "eof") {
          showOsd("Playback Ended");
        }
        break;
      case "videoDimensionsChanged":
        setSnapshot((prev) => ({ ...prev, dimensions: event.dimensions }));
        break;
      case "seekCompleted":
        setSnapshot((prev) => ({ ...prev, position: event.position }));
        break;
    }
  }

  async function openPath(path: string, startPosition?: number) {
    const title = deriveFilename(path);
    setActivePopover("none");
    setMode("play");
    setHudMachine(createHudMachine(false));
    scheduleHideTimer();
    try {
      await ipc.openMedia(path, { startPosition, title });
      setRecentItems((prev) =>
        upsertRecentMedia(prev, {
          path,
          title,
          lastPosition: startPosition ?? 0,
          duration: 0,
          updatedAt: Date.now(),
        }),
      );
    } catch (err) {
      showOsd("Failed to Open", String(err));
      setMode("browse");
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
    persistRecent(snapshot());
    setActivePopover("none");
    cancelHideTimer();
    if (fullscreen()) {
      await ipc.setWindowFullscreen(false);
      setFullscreen(false);
    }
    setMode("browse");
    await ipc.stopPlayback();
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

  // Video canvas pointer handlers (anti-accidental-click drag guard + HUD wake).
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
      void ipc.startWindowDragging();
    }
  }

  function handleCanvasPointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest(".top-bar, .osc-anchor")) return;
    if (activePopover() !== "none") {
      setActivePopover("none");
      applyHudLockPatch({ popoverOpen: false });
      return;
    }
    dragGuard = dragGuardPointerDown(dragGuard, e.clientX, e.clientY);
  }

  function handleCanvasPointerUp(e: PointerEvent) {
    if (e.button !== 0) return;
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

  // Trackpad & mouse wheel gestures: vertical = volume, horizontal = fine seek.
  function handleCanvasWheel(e: WheelEvent) {
    if (mode() !== "play") return;
    if ((e.target as HTMLElement).closest(".osc-popover")) return;
    e.preventDefault();

    if (Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
      const step = -Math.sign(e.deltaY) * Math.min(5, Math.max(1, Math.abs(e.deltaY) / 16));
      if (Math.abs(step) >= 0.5) {
        void adjustVolume(Math.round(step));
      }
    } else {
      wheelSeekAccum += e.deltaX * 0.04;
      if (!wheelSeekFlushTimer) {
        wheelSeekFlushTimer = setTimeout(() => {
          const delta = Math.round(wheelSeekAccum * 10) / 10;
          wheelSeekAccum = 0;
          wheelSeekFlushTimer = undefined;
          if (Math.abs(delta) >= 0.2) {
            void ipc.seekRelative(delta);
            const target = Math.max(0, snapshot().position + delta);
            showOsd(formatSignedSeconds(delta), formatTimecode(target));
          }
        }, 60);
      }
    }
  }

  async function executeShortcut(e: KeyboardEvent) {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;

    // Long-press Right Arrow (> 250ms => temporary 2.0x speed, short tap => +5s seek).
    if (
      mode() === "play" &&
      e.key === "ArrowRight" &&
      !e.shiftKey &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey
    ) {
      e.preventDefault();
      if (rightArrowHeld) return;
      rightArrowHeld = true;
      tempSpeedActive = false;
      preTempSpeed = snapshot().speed;
      rightArrowTimer = setTimeout(() => {
        tempSpeedActive = true;
        void ipc.setSpeed(TEMP_FAST_FORWARD_SPEED);
        showOsd(`${formatSpeed(TEMP_FAST_FORWARD_SPEED)} »`, "Fast Forward", true);
      }, LONG_PRESS_SPEED_MS);
      return;
    }

    const action = resolveShortcut(e, mode() === "play");
    if (!action) return;
    e.preventDefault();

    switch (action.type) {
      case "openFile":
        await handleOpenDialog();
        break;
      case "toggleAlwaysOnTop":
        await togglePin();
        break;
      case "togglePause":
        await ipc.togglePause();
        showOsd(snapshot().paused ? "Play" : "Pause");
        break;
      case "seekRelative":
        await ipc.seekRelative(action.delta);
        showOsd(
          formatSignedSeconds(action.delta),
          formatTimecode(Math.max(0, snapshot().position + action.delta)),
        );
        break;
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
      case "escape":
        if (activePopover() !== "none") {
          setActivePopover("none");
          applyHudLockPatch({ popoverOpen: false });
        } else if (fullscreen()) {
          await toggleFullscreen();
        } else {
          await enterMiniPlayer();
        }
        break;
    }
  }

  function handleKeyUp(e: KeyboardEvent) {
    if (e.key !== "ArrowRight" || !rightArrowHeld) return;
    rightArrowHeld = false;
    if (rightArrowTimer) {
      clearTimeout(rightArrowTimer);
      rightArrowTimer = undefined;
    }
    if (tempSpeedActive) {
      tempSpeedActive = false;
      void ipc.setSpeed(preTempSpeed);
      hidePersistentOsd();
    } else if (mode() === "play") {
      void ipc.seekRelative(5);
      showOsd("+5s", formatTimecode(snapshot().position + 5));
    }
  }

  onMount(() => {
    const onResize = () =>
      setWindowSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", executeShortcut);
    window.addEventListener("keyup", handleKeyUp);

    let unlistenDrop: (() => void) | undefined;
    let disposed = false;

    void (async () => {
      const dropCleanup = await ipc.listenFileDrop(
        (hovering) => setDragOver(hovering),
        (paths) => {
          if (paths[0]) void openPath(paths[0]);
        },
      );
      if (disposed) {
        dropCleanup();
        return;
      }
      unlistenDrop = dropCleanup;

      const info = await ipc.getPlatformInfo();
      if (disposed) return;
      setOs(info.os);

      const initialSnap = await ipc.subscribePlayerEvents(handleHudEvent);
      if (disposed) return;
      if (initialSnap) {
        setSnapshot(initialSnap);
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
      unlistenDrop?.();
      cancelHideTimer();
      if (osdTimer) clearTimeout(osdTimer);
      if (singleClickTimer) clearTimeout(singleClickTimer);
      if (rightArrowTimer) clearTimeout(rightArrowTimer);
      if (wheelSeekFlushTimer) clearTimeout(wheelSeekFlushTimer);
    });
  });

  return (
    <div
      class="app-shell"
      classList={{
        "mode-play": mode() === "play",
        "mode-browse": mode() !== "play",
        "cursor-hidden": mode() === "play" && !hudVisible(),
      }}
    >
      <Show
        when={mode() === "play"}
        fallback={
          <BrowseView
            os={os()}
            recentItems={recentItems()}
            dragOver={dragOver()}
            miniActive={mode() === "miniPlayer"}
            miniRect={miniRect()}
            snapshot={snapshot()}
            onOpenDialog={handleOpenDialog}
            onOpenRecent={(item) => void openPath(item.path, item.lastPosition)}
            onExpandMini={expandFromMiniPlayer}
            onToggleMiniPause={() => void ipc.togglePause()}
            onCloseMini={stopAndReturnToBrowse}
            onStartDrag={() => void ipc.startWindowDragging()}
          />
        }
      >
        <div
          class="play-canvas"
          onPointerMove={handleCanvasPointerMove}
          onPointerDown={handleCanvasPointerDown}
          onPointerUp={handleCanvasPointerUp}
          onWheel={handleCanvasWheel}
        >
          <TopBar
            os={os()}
            title={snapshot().title}
            visible={hudVisible()}
            pinned={pinned()}
            onBack={() => void enterMiniPlayer()}
            onTogglePin={() => void togglePin()}
            onEnterMiniPlayer={() => void enterMiniPlayer()}
            onStartDrag={() => void ipc.startWindowDragging()}
            onMinimize={() => void ipc.minimizeWindow()}
            onToggleMaximize={() => void ipc.toggleMaximizeWindow()}
            onClose={() => void ipc.closeWindow()}
            onHoverChange={(hovering) => applyHudLockPatch({ hoveringChrome: hovering })}
          />

          <OsdPill osd={osd()} />

          <FloatingOsc
            snapshot={snapshot()}
            visible={hudVisible()}
            fullscreen={fullscreen()}
            activePopover={activePopover()}
            onPopoverChange={(popover) => {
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
            onToggleFullscreen={() => void toggleFullscreen()}
            onHoverChange={(hovering) => applyHudLockPatch({ hoveringChrome: hovering })}
            onScrubbingChange={(scrubbing) => applyHudLockPatch({ scrubbing })}
            onDraggingOscChange={(draggingOsc) => applyHudLockPatch({ draggingOsc })}
          />

          <Show when={dragOver()}>
            <div class="drop-scrim">
              <div class="drop-pill glass-surface">Drop to play video</div>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
}
