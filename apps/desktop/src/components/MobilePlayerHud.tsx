import type {
  ExternalSubtitle,
  PlaybackCapabilities,
  TimelineMarker,
} from "@zoet/plugin-sdk";
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { formatRemainingTime, formatSignedSeconds, formatSpeed, formatTimecode } from "../lib/format";
import { currentLocale, t, type MessageKey } from "../lib/i18n";
import { formatTrackDisplayName } from "../lib/trackLanguage";
import * as ipc from "../lib/ipc";
import {
  formatUpscaleBypassReason,
  isUpscaleUnavailable,
} from "../lib/upscaleBadge";
import {
  classifyPinchScale,
  classifySwipeAxis,
  classifyTouchZone,
  computeSeekDeltaSeconds,
  computeVerticalRatioDelta,
  DEFAULT_GESTURE_CONFIG,
  isNearScreenEdge,
  type ActiveTouchGesture,
} from "../lib/mobileGestures";
import { findActiveSubtitleText, parseSubtitles, type SubtitleCue } from "../lib/subtitles";
import type { MediaTrack, PlaybackSnapshot, UpscalePreset, UpscaleStatus } from "../lib/types";
import {
  AirplayIcon,
  AspectIcon,
  BackIcon,
  BrightnessIcon,
  CheckIcon,
  CloseIcon,
  LockIcon,
  NextTrackIcon,
  PauseIcon,
  PlayIcon,
  PrevTrackIcon,
  RotateIcon,
  SkipBackIcon,
  SkipForwardIcon,
  SubtitlesIcon,
  UpscaleIcon,
  VolumeIcon,
} from "./Icons";

type MobileSheet = "none" | "speed" | "tracks" | "upscale";

const SPEED_PRESETS = [0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 3.0];

const MOBILE_UPSCALE_PRESETS: ReadonlyArray<{
  preset: UpscalePreset;
  labelKey: MessageKey;
  captionKey: MessageKey;
}> = [
  { preset: "off", labelKey: "osc.upscaleOff", captionKey: "osc.upscaleMobileOffCaption" },
  { preset: "animeClean", labelKey: "osc.upscaleClean", captionKey: "osc.upscaleMobileCleanCaption" },
  { preset: "animeDenoise", labelKey: "osc.upscaleDenoise", captionKey: "osc.upscaleMobileDenoiseCaption" },
  { preset: "cinemaSharp", labelKey: "osc.upscaleCinema", captionKey: "osc.upscaleMobileCinemaCaption" },
];

function formatDelayReadout(seconds: number): string {
  const rounded = Math.round(seconds * 10) / 10;
  if (Math.abs(rounded) < 0.05) return "0.0s";
  const sign = rounded > 0 ? "+" : "−";
  return `${sign}${Math.abs(rounded).toFixed(1)}s`;
}

function markerLabel(marker: TimelineMarker): string {
  if (marker.label) return marker.label;
  if (marker.kind === "intro") return t("osc.markerIntro");
  if (marker.kind === "outro") return t("osc.markerCredits");
  return t("osc.markerChapter");
}

function mobileUpscalePresetLabel(preset: UpscalePreset): string {
  switch (preset) {
    case "off":
      return t("osc.upscaleOff");
    case "animeClean":
      return t("osc.upscaleClean");
    case "animeDenoise":
      return t("osc.upscaleDenoise");
    case "cinemaSharp":
      return t("osc.upscaleCinema");
    default:
      return t("mobilePlayer.upscale");
  }
}

interface MobilePlayerHudProps {
  title: string;
  subtitle?: string;
  snapshot: PlaybackSnapshot;
  upscaleStatus: UpscaleStatus;
  streamReady: boolean;
  startupPhase: "connecting" | "buffering" | "ready";
  playbackError?: string | null;
  markers: TimelineMarker[];
  activeSkipMarker: TimelineMarker | null;
  capabilities: PlaybackCapabilities;
  externalSubtitles: ExternalSubtitle[];
  pluginId: string | null;
  doubleTapSeekSeconds: number;
  autoLandscape: boolean;
  onBack: () => void;
  onTogglePause: () => void;
  onSeekAbsolute: (seconds: number) => void;
  onSeekRelative: (delta: number) => void;
  onSetVolume: (volume: number) => void;
  onSetSpeed: (speed: number) => void;
  onSelectUpscalePreset: (preset: UpscalePreset) => void;
  onToggleSplitCompare: (enabled: boolean) => void;
  onSelectAudioTrack: (id: number | null) => void;
  onSelectSubTrack: (id: number | null) => void;
  onToggleSubVisibility: () => void;
  onAddSubDelay: (delta: number) => void;
  onResetSubDelay?: () => void;
  onPrevEpisode: () => void;
  onNextEpisode: () => void;
  onSkipMarker: () => void;
}

export function MobilePlayerHud(props: MobilePlayerHudProps) {
  const [hudVisible, setHudVisible] = createSignal(true);
  const [locked, setLocked] = createSignal(false);
  const [lockPromptVisible, setLockPromptVisible] = createSignal(false);
  const [sheet, setSheet] = createSignal<MobileSheet>("none");
  const [showRemaining, setShowRemaining] = createSignal(false);
  const [videoFill, setVideoFill] = createSignal(false);
  const [orientationMode, setOrientationMode] = createSignal<"auto" | "landscape" | "portrait">(
    "auto",
  );
  const [scrubTime, setScrubTime] = createSignal<number | null>(null);

  // Gesture HUD overlays
  const [seekPreview, setSeekPreview] = createSignal<{ target: number; delta: number } | null>(
    null,
  );
  const [doubleTapFeedback, setDoubleTapFeedback] = createSignal<{
    side: "left" | "right";
    totalSeconds: number;
  } | null>(null);
  const [tempSpeedActive, setTempSpeedActive] = createSignal(false);
  const [meterOverlay, setMeterOverlay] = createSignal<{
    kind: "brightness" | "volume";
    percent: number;
  } | null>(null);
  const [toast, setToast] = createSignal<string | null>(null);

  // External SRT/VTT subtitle rendering for iOS AVPlayer
  const [selectedExternalSubUrl, setSelectedExternalSubUrl] = createSignal<string | null>(null);
  const [externalCues, setExternalCues] = createSignal<SubtitleCue[]>([]);

  let canvasEl: HTMLDivElement | undefined;
  let seekEl: HTMLDivElement | undefined;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let lockPromptTimer: ReturnType<typeof setTimeout> | undefined;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let doubleTapFeedbackTimer: ReturnType<typeof setTimeout> | undefined;
  let singleTapTimer: ReturnType<typeof setTimeout> | undefined;
  let longPressTimer: ReturnType<typeof setTimeout> | undefined;

  // Touch gesture mutable state
  const activePointers = new Map<number, { x: number; y: number }>();
  let gesture: ActiveTouchGesture = "none";
  let startX = 0;
  let startY = 0;
  let startPos = 0;
  let startBrightness = 0.5;
  let startVolume = 100;
  let lastMeterIpcAt = 0;
  let prevSpeedBeforeHold = 1.0;
  let initialPinchDist = 0;
  let pinchApplied = false;
  let lastTapTime = 0;
  let lastTapSide: "left" | "center" | "right" | null = null;
  let doubleTapChainTotal = 0;
  let doubleTapChainAt = 0;

  const displayPos = () => scrubTime() ?? seekPreview()?.target ?? props.snapshot.position;
  const duration = () => Math.max(0, props.snapshot.duration);

  const playedPct = createMemo(() => {
    const d = duration();
    if (d <= 0) return 0;
    return Math.min(100, Math.max(0, (displayPos() / d) * 100));
  });

  const bufferedPct = createMemo(() => {
    const d = duration();
    if (d <= 0) return 0;
    return Math.min(100, Math.max(playedPct(), (props.snapshot.cacheTime / d) * 100));
  });

  const scrubbedMarker = createMemo<TimelineMarker | null>(() => {
    const tPos = scrubTime();
    if (tPos === null || props.markers.length === 0) return null;
    return props.markers.find((m) => tPos >= m.startSeconds && tPos <= m.endSeconds) ?? null;
  });

  const audioTracks = createMemo<MediaTrack[]>(() =>
    props.snapshot.tracks.filter((t) => t.trackType === "audio"),
  );
  const nativeSubTracks = createMemo<MediaTrack[]>(() =>
    props.snapshot.tracks.filter((t) => t.trackType === "sub"),
  );
  const subtitlesActive = () =>
    props.snapshot.subVisible &&
    (props.snapshot.activeSubId !== null || selectedExternalSubUrl() !== null);
  const isUpscaleLit = () => props.upscaleStatus.effectivePreset !== "off";
  const isUpscaleBypassed = () =>
    props.upscaleStatus.selectedPreset !== "off" && props.upscaleStatus.autoBypassed;
  const upscaleUnavailable = () => isUpscaleUnavailable(props.upscaleStatus);
  const upscaleBypassNote = () =>
    formatUpscaleBypassReason(props.upscaleStatus, currentLocale());
  const hasSubDelay = () => Math.abs(props.snapshot.subDelay) > 0.001;

  const activeExternalSubtitleText = createMemo(() => {
    if (!props.snapshot.subVisible || !selectedExternalSubUrl()) return null;
    return findActiveSubtitleText(externalCues(), props.snapshot.position, props.snapshot.subDelay);
  });

  function showToast(msg: string) {
    clearTimeout(toastTimer);
    setToast(msg);
    toastTimer = setTimeout(() => setToast(null), 1400);
  }

  function scheduleAutoHide() {
    clearTimeout(hideTimer);
    if (props.snapshot.paused || !props.streamReady || sheet() !== "none" || scrubTime() !== null) {
      return;
    }
    hideTimer = setTimeout(() => {
      setHudVisible(false);
    }, 3200);
  }

  /** Resets the auto-hide countdown whenever the user taps any HUD control. */
  function bumpHudTimeout() {
    if (hudVisible() && !locked()) {
      scheduleAutoHide();
    }
  }

  // Keep HUD visible while connecting, paused, or sheet open; auto-hide once playing resumes.
  createEffect(() => {
    const paused = props.snapshot.paused;
    const ready = props.streamReady;
    const openSheet = sheet();
    if (paused || !ready || openSheet !== "none") {
      clearTimeout(hideTimer);
      setHudVisible(true);
    } else if (hudVisible()) {
      scheduleAutoHide();
    }
  });

  // Reset any HTML fallback subtitle state when the media changes; native libmpv loads
  // external subtitles via `sub-add` so they render natively through libass without duplication.
  createEffect(() => {
    void props.externalSubtitles;
    setSelectedExternalSubUrl(null);
    setExternalCues([]);
  });

  // Auto-landscape once video dimensions resolve for widescreen videos.
  createEffect(() => {
    const dims = props.snapshot.dimensions;
    if (!dims || !props.autoLandscape || orientationMode() !== "auto") return;
    if (dims.width > dims.height) {
      void ipc.iosSetOrientation("landscape");
      setOrientationMode("landscape");
    }
  });

  onCleanup(() => {
    clearTimeout(hideTimer);
    clearTimeout(lockPromptTimer);
    clearTimeout(toastTimer);
    clearTimeout(doubleTapFeedbackTimer);
    clearTimeout(singleTapTimer);
    clearTimeout(longPressTimer);
    void ipc.iosSetOrientation("portrait");
    void ipc.iosSetVideoGravity("fit");
  });

  async function loadExternalSub(url: string | null) {
    setSelectedExternalSubUrl(url);
    if (!url) {
      setExternalCues([]);
      return;
    }
    try {
      let text = "";
      if (props.pluginId) {
        const res = await ipc.pluginHttpFetch(props.pluginId, { url, method: "GET" });
        if (res.status >= 200 && res.status < 300) {
          text = res.body;
        }
      } else {
        const resp = await fetch(url);
        if (resp.ok) text = await resp.text();
      }
      setExternalCues(parseSubtitles(text));
    } catch {
      setExternalCues([]);
    }
  }

  function pointerDistance(): number {
    const pts = Array.from(activePointers.values());
    if (pts.length < 2) return 0;
    const dx = pts[1].x - pts[0].x;
    const dy = pts[1].y - pts[0].y;
    return Math.hypot(dx, dy);
  }

  function clearLongPress() {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = undefined;
    }
  }

  function handleCanvasPointerDown(e: PointerEvent) {
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        "button, .mobile-sheet, .mobile-seek-hit, .mobile-skip-pill, .mobile-hud-top-capsule",
      )
    ) {
      return;
    }

    if (locked()) {
      clearTimeout(lockPromptTimer);
      setLockPromptVisible(true);
      lockPromptTimer = setTimeout(() => setLockPromptVisible(false), 2500);
      return;
    }

    if (sheet() !== "none") {
      setSheet("none");
      return;
    }

    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 2) {
      clearLongPress();
      clearTimeout(singleTapTimer);
      gesture = "pinch";
      initialPinchDist = pointerDistance();
      pinchApplied = false;
      return;
    }

    if (activePointers.size > 2) return;

    const rect = canvasEl?.getBoundingClientRect();
    const w = rect?.width ?? window.innerWidth;
    const h = rect?.height ?? window.innerHeight;
    if (isNearScreenEdge(e.clientX, e.clientY, w, h)) {
      gesture = "none";
      return;
    }

    gesture = "pending";
    startX = e.clientX;
    startY = e.clientY;
    startPos = props.snapshot.position;
    startVolume = props.snapshot.volume;
    lastMeterIpcAt = 0;

    clearLongPress();
    longPressTimer = setTimeout(() => {
      if (gesture !== "pending") return;
      gesture = "longPress";
      prevSpeedBeforeHold = props.snapshot.speed;
      setTempSpeedActive(true);
      void ipc.setSpeed(2.0);
      void ipc.iosHaptic("medium");
    }, DEFAULT_GESTURE_CONFIG.longPressMs);
  }

  function handleCanvasPointerMove(e: PointerEvent) {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (gesture === "pinch" && activePointers.size >= 2 && initialPinchDist > 20 && !pinchApplied) {
      const scale = pointerDistance() / initialPinchDist;
      const decision = classifyPinchScale(scale);
      if (decision) {
        pinchApplied = true;
        const fill = decision === "fill";
        setVideoFill(fill);
        void ipc.iosSetVideoGravity(decision);
        void ipc.iosHaptic("light");
        showToast(fill ? t("mobilePlayer.zoomToFill") : t("mobilePlayer.originalAspect"));
      }
      return;
    }

    if (gesture === "none" || gesture === "longPress") return;

    const rect = canvasEl?.getBoundingClientRect();
    const w = rect?.width ?? window.innerWidth;
    const h = rect?.height ?? window.innerHeight;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;

    if (gesture === "pending") {
      const axis = classifySwipeAxis(dx, dy, startX, w);
      if (axis === "none") return;
      clearLongPress();
      clearTimeout(singleTapTimer);
      gesture = axis;
      if (axis === "brightness") {
        // Fetch current brightness lazily only when a brightness swipe actually begins.
        void ipc.iosGetBrightness().then((b) => {
          startBrightness = b;
        });
      }
    }

    if (gesture === "seek" && duration() > 0) {
      const delta = computeSeekDeltaSeconds(dx, w);
      const target = Math.max(0, Math.min(duration(), startPos + delta));
      setSeekPreview({ target, delta: target - startPos });
    } else if (gesture === "brightness") {
      const delta = computeVerticalRatioDelta(dy, h);
      const next = Math.max(0.05, Math.min(1.0, startBrightness + delta));
      setMeterOverlay({ kind: "brightness", percent: Math.round(next * 100) });
      const now = performance.now();
      if (now - lastMeterIpcAt >= 32) {
        lastMeterIpcAt = now;
        void ipc.iosSetBrightness(next);
      }
    } else if (gesture === "volume") {
      const delta = computeVerticalRatioDelta(dy, h);
      const next = Math.max(0, Math.min(100, Math.round(startVolume + delta * 100)));
      setMeterOverlay({ kind: "volume", percent: next });
      const now = performance.now();
      if (now - lastMeterIpcAt >= 32) {
        lastMeterIpcAt = now;
        void props.onSetVolume(next);
      }
    }
  }

  function handleCanvasPointerUp(e: PointerEvent) {
    activePointers.delete(e.pointerId);
    clearLongPress();

    if (gesture === "longPress") {
      setTempSpeedActive(false);
      void props.onSetSpeed(prevSpeedBeforeHold);
      gesture = "none";
      return;
    }

    if (gesture === "seek") {
      const preview = seekPreview();
      setSeekPreview(null);
      if (preview) {
        void props.onSeekAbsolute(preview.target);
      }
      gesture = "none";
      return;
    }

    if (gesture === "brightness" || gesture === "volume") {
      const finalOverlay = meterOverlay();
      if (finalOverlay) {
        if (finalOverlay.kind === "brightness") {
          startBrightness = finalOverlay.percent / 100;
          void ipc.iosSetBrightness(startBrightness);
        } else {
          void props.onSetVolume(finalOverlay.percent);
        }
      }
      setMeterOverlay(null);
      gesture = "none";
      return;
    }

    if (gesture === "pinch") {
      if (activePointers.size === 0) gesture = "none";
      return;
    }

    if (gesture !== "pending") return;
    gesture = "none";

    const now = Date.now();
    const rect = canvasEl?.getBoundingClientRect();
    const zone = classifyTouchZone(e.clientX, rect?.width ?? window.innerWidth);
    const isDoubleTap =
      now - lastTapTime <= DEFAULT_GESTURE_CONFIG.doubleTapWindowMs && lastTapSide === zone;

    if (isDoubleTap) {
      clearTimeout(singleTapTimer);
      lastTapTime = 0;
      if (zone === "center") {
        props.onTogglePause();
        void ipc.iosHaptic("light");
      } else {
        const step = props.doubleTapSeekSeconds;
        const signed = zone === "right" ? step : -step;
        if (
          now - doubleTapChainAt <= DEFAULT_GESTURE_CONFIG.doubleTapSeekChainMs &&
          Math.sign(doubleTapChainTotal) === Math.sign(signed)
        ) {
          doubleTapChainTotal += signed;
        } else {
          doubleTapChainTotal = signed;
        }
        doubleTapChainAt = now;
        props.onSeekRelative(signed);
        void ipc.iosHaptic("light");
        setDoubleTapFeedback({ side: zone, totalSeconds: doubleTapChainTotal });
        clearTimeout(doubleTapFeedbackTimer);
        doubleTapFeedbackTimer = setTimeout(() => setDoubleTapFeedback(null), 650);
      }
      return;
    }

    lastTapTime = now;
    lastTapSide = zone;
    clearTimeout(singleTapTimer);
    singleTapTimer = setTimeout(() => {
      const next = !hudVisible();
      setHudVisible(next);
      if (next) scheduleAutoHide();
    }, DEFAULT_GESTURE_CONFIG.doubleTapWindowMs);
  }

  function handleCanvasPointerCancel(e: PointerEvent) {
    activePointers.delete(e.pointerId);
    clearLongPress();
    if (gesture === "longPress") {
      setTempSpeedActive(false);
      void props.onSetSpeed(prevSpeedBeforeHold);
    }
    setSeekPreview(null);
    setMeterOverlay(null);
    gesture = "none";
  }

  // Seek bar scrubbing
  function seekRatio(clientX: number): number {
    if (!seekEl) return 0;
    const rect = seekEl.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  }

  function handleSeekDown(e: PointerEvent) {
    if (!seekEl || duration() <= 0) return;
    e.stopPropagation();
    seekEl.setPointerCapture(e.pointerId);
    clearTimeout(hideTimer);
    const target = seekRatio(e.clientX) * duration();
    setScrubTime(target);
  }

  function handleSeekMove(e: PointerEvent) {
    if (scrubTime() === null) return;
    e.stopPropagation();
    setScrubTime(seekRatio(e.clientX) * duration());
  }

  function handleSeekUp(e: PointerEvent) {
    if (scrubTime() === null) return;
    e.stopPropagation();
    if (seekEl?.hasPointerCapture(e.pointerId)) {
      seekEl.releasePointerCapture(e.pointerId);
    }
    const target = seekRatio(e.clientX) * duration();
    setScrubTime(null);
    props.onSeekAbsolute(target);
    scheduleAutoHide();
  }

  function toggleOrientation() {
    const next = orientationMode() === "landscape" ? "portrait" : "landscape";
    setOrientationMode(next);
    void ipc.iosSetOrientation(next);
    void ipc.iosHaptic("light");
    bumpHudTimeout();
  }

  function toggleVideoFill() {
    const next = !videoFill();
    setVideoFill(next);
    void ipc.iosSetVideoGravity(next ? "fill" : "fit");
    void ipc.iosHaptic("light");
    showToast(next ? t("mobilePlayer.zoomToFill") : t("mobilePlayer.originalAspect"));
    bumpHudTimeout();
  }

  return (
    <div
      ref={canvasEl}
      class="mobile-play-canvas"
      onPointerDown={handleCanvasPointerDown}
      onPointerMove={handleCanvasPointerMove}
      onPointerUp={handleCanvasPointerUp}
      onPointerCancel={handleCanvasPointerCancel}
    >
      {/* Minimal cinematic startup veil with sleek progress-bar shimmer (no spinner/radar wave) */}
      <div
        class="play-startup-backdrop is-mobile"
        classList={{
          "is-ready": props.streamReady && !props.playbackError,
          "is-error": Boolean(props.playbackError),
        }}
        aria-hidden={props.streamReady && !props.playbackError}
      >
        <div class="play-startup-center">
          <Show
            when={props.playbackError}
            fallback={
              <>
                <div class="play-startup-title">{props.title || t("play.loadingVideo")}</div>
                <div class="play-loading-bar" aria-hidden="true">
                  <div class="play-loading-shimmer" />
                </div>
                <div class="play-startup-sub">
                  {props.startupPhase === "buffering"
                    ? t("play.startingPlayback")
                    : t("mobilePlayer.connecting")}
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
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onBack();
                  }}
                >
                  {t("mobilePlayer.goBack")}
                </button>
              </>
            )}
          </Show>
        </div>
      </div>

      {/* Whisper-thin bottom shimmer while buffering mid-playback */}
      <Show when={props.streamReady && Boolean(props.snapshot.buffering)}>
        <div class="mobile-edge-loading-bar" aria-hidden="true">
          <div class="play-loading-shimmer" />
        </div>
      </Show>

      {/* A/B Split-Screen corner labels */}
      <Show when={props.upscaleStatus.splitCompare && props.upscaleStatus.effectivePreset !== "off"}>
        <div
          class="mobile-split-badges"
          classList={{ "is-hud-up": hudVisible() && !locked() }}
          aria-hidden="true"
        >
          <span class="mobile-split-badge">{t("play.splitOriginal")}</span>
          <span class="mobile-split-badge is-enhanced">
            {mobileUpscalePresetLabel(props.upscaleStatus.effectivePreset)}
          </span>
        </div>
      </Show>

      {/* External SRT/VTT subtitle overlay */}
      <Show when={activeExternalSubtitleText()}>
        {(text) => (
          <div class="mobile-sub-overlay" classList={{ "is-hud-up": hudVisible() && !locked() }}>
            <span>{text()}</span>
          </div>
        )}
      </Show>

      {/* Gesture Feedback Overlays */}
      <Show when={tempSpeedActive()}>
        <div
          class="mobile-gesture-pill is-top tabular-nums"
          classList={{ "is-hud-up": hudVisible() && !locked() }}
        >
          {t("mobilePlayer.fastForward", { speed: "2.0x" })}
        </div>
      </Show>

      <Show when={seekPreview()}>
        {(p) => (
          <div class="mobile-gesture-pill is-center tabular-nums">
            <span class="mobile-gesture-main">{formatTimecode(p().target)}</span>
            <span class="mobile-gesture-sub">{formatSignedSeconds(Math.round(p().delta))}</span>
          </div>
        )}
      </Show>

      <Show when={meterOverlay()}>
        {(m) => (
          <div class="mobile-gesture-pill is-center tabular-nums">
            <Show
              when={m().kind === "brightness"}
              fallback={<VolumeIcon size={18} level={m().percent} muted={m().percent === 0} />}
            >
              <BrightnessIcon size={18} />
            </Show>
            <div class="mobile-meter-rail">
              <div class="mobile-meter-fill" style={{ width: `${m().percent}%` }} />
            </div>
            <span>{m().percent}%</span>
          </div>
        )}
      </Show>

      <Show when={doubleTapFeedback()}>
        {(fb) => (
          <div
            class="mobile-dtap-badge tabular-nums"
            classList={{ "is-left": fb().side === "left", "is-right": fb().side === "right" }}
          >
            <Show
              when={fb().side === "left"}
              fallback={<SkipForwardIcon size={20} seconds={props.doubleTapSeekSeconds} />}
            >
              <SkipBackIcon size={20} seconds={props.doubleTapSeekSeconds} />
            </Show>
            <span>{formatSignedSeconds(fb().totalSeconds)}</span>
          </div>
        )}
      </Show>

      <Show when={toast()}>
        {(msg) => (
          <div
            class="mobile-gesture-pill is-top"
            classList={{ "is-hud-up": hudVisible() && !locked() }}
          >
            {msg()}
          </div>
        )}
      </Show>

      {/* Locked Screen Unlock Pill */}
      <Show when={locked() && lockPromptVisible()}>
        <button
          type="button"
          class="mobile-unlock-pill"
          onClick={(e) => {
            e.stopPropagation();
            setLocked(false);
            setLockPromptVisible(false);
            setHudVisible(true);
            scheduleAutoHide();
            void ipc.iosHaptic("light");
          }}
        >
          <LockIcon size={16} locked />
          <span>{t("mobilePlayer.tapToUnlock")}</span>
        </button>
      </Show>

      {/* Main Touch HUD */}
      <div class="mobile-hud" classList={{ "is-visible": hudVisible() && !locked() }}>
        {/* Top bar — Back, title/subtitle, and unified Liquid Glass utility capsule (Aspect · Lock · AirPlay) */}
        <header class="mobile-hud-top">
          <button
            type="button"
            class="mobile-hud-circle-btn"
            aria-label={t("mobilePlayer.closeVideo")}
            onClick={props.onBack}
          >
            <BackIcon size={20} />
          </button>
          <div class="mobile-hud-titles">
            <div class="mobile-hud-title">{props.title || t("common.untitledVideo")}</div>
            <Show when={props.subtitle}>
              {(sub) => <div class="mobile-hud-subtitle">{sub()}</div>}
            </Show>
          </div>
          <div class="mobile-hud-top-capsule">
            <button
              type="button"
              class="mobile-hud-btn"
              classList={{ "is-active": videoFill() }}
              aria-label={videoFill() ? t("mobilePlayer.fill") : t("mobilePlayer.fit")}
              onClick={toggleVideoFill}
            >
              <AspectIcon size={18} fill={videoFill()} />
            </button>
            <button
              type="button"
              class="mobile-hud-btn"
              aria-label={t("mobilePlayer.lockControls")}
              onClick={() => {
                setLocked(true);
                setHudVisible(false);
                setSheet("none");
                void ipc.iosHaptic("medium");
              }}
            >
              <LockIcon size={17} />
            </button>
            <button
              type="button"
              class="mobile-hud-btn"
              aria-label={t("mobilePlayer.airplay")}
              onClick={() => {
                void ipc.iosShowAirplay();
                void ipc.iosHaptic("light");
                bumpHudTimeout();
              }}
            >
              <AirplayIcon size={18} />
            </button>
          </div>
        </header>

        {/* Center spacious transport cluster — pure luminous glyphs around a Liquid Glass Play/Pause disc */}
        <div
          class="mobile-hud-center"
          classList={{ "is-hidden": !props.streamReady || Boolean(props.playbackError) }}
        >
          <Show
            when={props.capabilities.canPrev}
            fallback={
              <Show when={props.capabilities.canNext}>
                <span class="mobile-transport-spacer" aria-hidden="true" />
              </Show>
            }
          >
            <button
              type="button"
              class="mobile-transport-btn"
              aria-label={t("play.prevEpisode")}
              onClick={() => {
                props.onPrevEpisode();
                void ipc.iosHaptic("light");
                bumpHudTimeout();
              }}
            >
              <PrevTrackIcon size={22} />
            </button>
          </Show>
          <button
            type="button"
            class="mobile-transport-btn is-skip"
            aria-label={t("mobilePlayer.rewindSec", { sec: props.doubleTapSeekSeconds })}
            onClick={() => {
              props.onSeekRelative(-props.doubleTapSeekSeconds);
              void ipc.iosHaptic("light");
              bumpHudTimeout();
            }}
          >
            <SkipBackIcon size={30} seconds={props.doubleTapSeekSeconds} />
          </button>
          <button
            type="button"
            class="mobile-transport-primary"
            classList={{ "is-play-icon": props.snapshot.paused || props.snapshot.eofReached }}
            aria-label={props.snapshot.paused ? t("common.play") : t("common.pause")}
            onClick={() => {
              props.onTogglePause();
              void ipc.iosHaptic("light");
              bumpHudTimeout();
            }}
          >
            {props.snapshot.paused || props.snapshot.eofReached ? (
              <PlayIcon size={28} />
            ) : (
              <PauseIcon size={28} />
            )}
          </button>
          <button
            type="button"
            class="mobile-transport-btn is-skip"
            aria-label={t("mobilePlayer.forwardSec", { sec: props.doubleTapSeekSeconds })}
            onClick={() => {
              props.onSeekRelative(props.doubleTapSeekSeconds);
              void ipc.iosHaptic("light");
              bumpHudTimeout();
            }}
          >
            <SkipForwardIcon size={30} seconds={props.doubleTapSeekSeconds} />
          </button>
          <Show
            when={props.capabilities.canNext}
            fallback={
              <Show when={props.capabilities.canPrev}>
                <span class="mobile-transport-spacer" aria-hidden="true" />
              </Show>
            }
          >
            <button
              type="button"
              class="mobile-transport-btn"
              aria-label={t("play.nextEpisode")}
              onClick={() => {
                props.onNextEpisode();
                void ipc.iosHaptic("light");
                bumpHudTimeout();
              }}
            >
              <NextTrackIcon size={22} />
            </button>
          </Show>
        </div>

        {/* Bottom dock — Full-width Apple TV / Infuse scrubber + uncluttered playback action bar */}
        <footer class="mobile-hud-bottom">
          <div class="mobile-seek-block">
            <div
              ref={seekEl}
              class="mobile-seek-hit"
              classList={{ "is-scrubbing": scrubTime() !== null }}
              onPointerDown={handleSeekDown}
              onPointerMove={handleSeekMove}
              onPointerUp={handleSeekUp}
              onPointerCancel={handleSeekUp}
            >
              <Show when={scrubTime() !== null}>
                <div
                  class="mobile-scrub-tooltip tabular-nums"
                  style={{ left: `${Math.min(88, Math.max(12, playedPct()))}%` }}
                >
                  <span>{formatTimecode(scrubTime() ?? 0)}</span>
                  <Show when={scrubbedMarker()}>
                    {(m) => <span class="mobile-scrub-marker">· {markerLabel(m())}</span>}
                  </Show>
                </div>
              </Show>
              <div class="mobile-seek-rail">
                <div class="mobile-seek-buffered" style={{ width: `${bufferedPct()}%` }} />
                <Show when={duration() > 0}>
                  <For each={props.markers}>
                    {(marker) => {
                      const left = Math.min(100, Math.max(0, (marker.startSeconds / duration()) * 100));
                      const width = Math.min(
                        100 - left,
                        Math.max(0.8, ((marker.endSeconds - marker.startSeconds) / duration()) * 100),
                      );
                      return (
                        <div
                          class="mobile-seek-marker"
                          style={{ left: `${left}%`, width: `${width}%` }}
                        />
                      );
                    }}
                  </For>
                </Show>
                <div class="mobile-seek-played" style={{ width: `${playedPct()}%` }} />
                <div class="mobile-seek-thumb" style={{ left: `${playedPct()}%` }} />
              </div>
            </div>
            <div class="mobile-time-row">
              <span class="mobile-time tabular-nums">{formatTimecode(displayPos())}</span>
              <button
                type="button"
                class="mobile-time mobile-time-btn tabular-nums"
                onClick={() => {
                  setShowRemaining((v) => !v);
                  void ipc.iosHaptic("selection");
                  bumpHudTimeout();
                }}
              >
                {showRemaining()
                  ? formatRemainingTime(displayPos(), duration())
                  : formatTimecode(duration())}
              </button>
            </div>
          </div>

          <div class="mobile-hud-actions">
            <div class="mobile-hud-action-group">
              <button
                type="button"
                class="mobile-action-btn mobile-speed-btn tabular-nums"
                classList={{ "is-active": Math.abs(props.snapshot.speed - 1.0) > 0.01 || sheet() === "speed" }}
                onClick={() => {
                  setSheet(sheet() === "speed" ? "none" : "speed");
                  void ipc.iosHaptic("light");
                }}
              >
                {formatSpeed(props.snapshot.speed)}
              </button>
              <button
                type="button"
                class="mobile-action-btn mobile-upscale-pill"
                classList={{
                  "is-active": sheet() === "upscale",
                  "is-upscale-lit": isUpscaleLit(),
                  "is-upscale-bypassed": isUpscaleBypassed(),
                }}
                aria-label={t("osc.upscaleMobileHeader")}
                onClick={() => {
                  setSheet(sheet() === "upscale" ? "none" : "upscale");
                  void ipc.iosHaptic("light");
                }}
              >
                <UpscaleIcon size={17} active={isUpscaleLit()} />
                <span class="mobile-action-label">
                  {isUpscaleLit()
                    ? mobileUpscalePresetLabel(props.upscaleStatus.effectivePreset)
                    : t("mobilePlayer.upscale")}
                </span>
              </button>
            </div>

            <div class="mobile-hud-action-group">
              <button
                type="button"
                class="mobile-action-btn mobile-tracks-pill"
                classList={{
                  "is-active": sheet() === "tracks",
                  "has-sub-active": subtitlesActive(),
                }}
                aria-label={t("mobilePlayer.tracks")}
                onClick={() => {
                  setSheet(sheet() === "tracks" ? "none" : "tracks");
                  void ipc.iosHaptic("light");
                }}
              >
                <SubtitlesIcon size={18} active={subtitlesActive()} />
                <span class="mobile-action-label">{t("mobilePlayer.tracks")}</span>
              </button>
              <button
                type="button"
                class="mobile-action-btn is-icon-only"
                aria-label={t("mobilePlayer.rotate")}
                onClick={toggleOrientation}
              >
                <RotateIcon size={18} />
              </button>
            </div>
          </div>
        </footer>
      </div>

      {/* Contextual Skip Intro / Next Episode pill */}
      <Show when={!locked() ? props.activeSkipMarker : null}>
        {(marker) => (
          <button
            type="button"
            class="mobile-skip-pill"
            classList={{ "is-hud-up": hudVisible() }}
            onClick={(e) => {
              e.stopPropagation();
              props.onSkipMarker();
            }}
          >
            {marker().kind === "outro"
              ? props.capabilities.canNext
                ? t("play.nextEpisode")
                : t("play.skipCredits")
              : t("play.skipIntro")}
          </button>
        )}
      </Show>

      {/* Bottom Sheet / Landscape Side Drawer: Speed & Tracks */}
      <Show when={sheet() !== "none"}>
        <div
          class="mobile-sheet-backdrop"
          onClick={(e) => {
            e.stopPropagation();
            setSheet("none");
          }}
        >
          <div class="mobile-sheet" onClick={(e) => e.stopPropagation()}>
            <div class="mobile-sheet-handle" />

            <Show when={sheet() === "upscale"}>
              <div class="mobile-sheet-header-row">
                <div class="mobile-sheet-title-group">
                  <span class="mobile-sheet-title">{t("osc.upscaleMobileHeader")}</span>
                  <Show when={upscaleUnavailable()}>
                    <span class="mobile-sheet-pill">
                      {props.upscaleStatus.autoBypassed
                        ? t("osc.upscaleBypassed")
                        : t("osc.upscaleUnavailable")}
                    </span>
                  </Show>
                </div>
                <button
                  type="button"
                  class="mobile-sheet-close"
                  aria-label={t("common.close")}
                  onClick={() => setSheet("none")}
                >
                  <CloseIcon size={14} />
                </button>
              </div>
              <Show when={upscaleBypassNote()}>
                {(reason) => <div class="mobile-upscale-bypass-note">{reason()}</div>}
              </Show>
              <div class="mobile-sheet-list">
                <For each={MOBILE_UPSCALE_PRESETS}>
                  {(item) => {
                    const disabled = () => item.preset !== "off" && upscaleUnavailable();
                    return (
                      <button
                        type="button"
                        class="mobile-sheet-row"
                        classList={{ "is-selected": props.upscaleStatus.selectedPreset === item.preset }}
                        disabled={disabled()}
                        onClick={() => {
                          props.onSelectUpscalePreset(item.preset);
                          void ipc.iosHaptic("selection");
                          showToast(
                            item.preset === "off"
                              ? t("osc.upscaleTipOff")
                              : `${mobileUpscalePresetLabel(item.preset)}`,
                          );
                        }}
                      >
                        <span class="mobile-sheet-row-copy">
                          <span>{t(item.labelKey)}</span>
                          <span class="mobile-sheet-row-sub">{t(item.captionKey)}</span>
                        </span>
                        <Show when={props.upscaleStatus.selectedPreset === item.preset}>
                          <CheckIcon size={16} />
                        </Show>
                      </button>
                    );
                  }}
                </For>
              </div>
              <div class="mobile-sheet-divider" />
              <div
                class="mobile-upscale-split-row"
                classList={{ "is-disabled": props.upscaleStatus.effectivePreset === "off" }}
              >
                <span class="mobile-sheet-row-copy">
                  <span>{t("osc.splitCompare")}</span>
                  <span class="mobile-sheet-row-sub">
                    {props.upscaleStatus.effectivePreset === "off"
                      ? upscaleUnavailable()
                        ? t("osc.splitBypassedTip")
                        : t("osc.splitNeedPresetTip")
                      : t("osc.splitEnableTip")}
                  </span>
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={props.upscaleStatus.splitCompare}
                  disabled={props.upscaleStatus.effectivePreset === "off"}
                  class="switch"
                  classList={{ "is-on": props.upscaleStatus.splitCompare }}
                  onClick={() => {
                    const next = !props.upscaleStatus.splitCompare;
                    props.onToggleSplitCompare(next);
                    void ipc.iosHaptic("selection");
                  }}
                >
                  <span class="switch-thumb" />
                </button>
              </div>
            </Show>

            <Show when={sheet() === "speed"}>
              <div class="mobile-sheet-header-row">
                <span class="mobile-sheet-title">{t("osc.speedHeader")}</span>
                <button
                  type="button"
                  class="mobile-sheet-close"
                  aria-label={t("common.close")}
                  onClick={() => setSheet("none")}
                >
                  <CloseIcon size={14} />
                </button>
              </div>
              <div class="mobile-speed-grid">
                <For each={SPEED_PRESETS}>
                  {(spd) => (
                    <button
                      type="button"
                      class="mobile-sheet-chip tabular-nums"
                      classList={{ "is-selected": Math.abs(props.snapshot.speed - spd) < 0.01 }}
                      onClick={() => {
                        props.onSetSpeed(spd);
                        void ipc.iosHaptic("selection");
                        setSheet("none");
                      }}
                    >
                      {formatSpeed(spd)}
                    </button>
                  )}
                </For>
              </div>
            </Show>

            <Show when={sheet() === "tracks"}>
              <div class="mobile-sheet-header-row">
                <span class="mobile-sheet-title">{t("osc.subtitles")}</span>
                <div class="mobile-sheet-header-actions">
                  <button
                    type="button"
                    class="mobile-sheet-toggle"
                    classList={{ "is-selected": props.snapshot.subVisible }}
                    onClick={props.onToggleSubVisibility}
                  >
                    {props.snapshot.subVisible ? t("osc.shown") : t("osc.hidden")}
                  </button>
                  <button
                    type="button"
                    class="mobile-sheet-close"
                    aria-label={t("common.close")}
                    onClick={() => setSheet("none")}
                  >
                    <CloseIcon size={14} />
                  </button>
                </div>
              </div>
              <div class="mobile-sheet-list">
                <button
                  type="button"
                  class="mobile-sheet-row"
                  classList={{
                    "is-selected":
                      props.snapshot.activeSubId === null && selectedExternalSubUrl() === null,
                  }}
                  onClick={() => {
                    props.onSelectSubTrack(null);
                    void loadExternalSub(null);
                  }}
                >
                  <span>{t("common.off")}</span>
                  <Show
                    when={
                      props.snapshot.activeSubId === null && selectedExternalSubUrl() === null
                    }
                  >
                    <CheckIcon size={16} />
                  </Show>
                </button>

                <For each={nativeSubTracks()}>
                  {(track) => (
                    <button
                      type="button"
                      class="mobile-sheet-row"
                      classList={{
                        "is-selected":
                          props.snapshot.activeSubId === track.id &&
                          selectedExternalSubUrl() === null,
                      }}
                      onClick={() => {
                        void loadExternalSub(null);
                        props.onSelectSubTrack(track.id);
                      }}
                    >
                      <span>
                        {formatTrackDisplayName(
                          track,
                          currentLocale(),
                          t("mobilePlayer.subtitleFallback", { id: track.id }),
                        )}
                      </span>
                      <Show
                        when={
                          props.snapshot.activeSubId === track.id &&
                          selectedExternalSubUrl() === null
                        }
                      >
                        <CheckIcon size={16} />
                      </Show>
                    </button>
                  )}
                </For>

                <Show when={!nativeSubTracks().some((t) => t.external)}>
                  <For each={props.externalSubtitles}>
                    {(sub) => (
                      <button
                        type="button"
                        class="mobile-sheet-row"
                        classList={{ "is-selected": selectedExternalSubUrl() === sub.url }}
                        onClick={() => {
                          props.onSelectSubTrack(null);
                          void loadExternalSub(sub.url);
                        }}
                      >
                        <span>
                          {sub.title} · {sub.language.toUpperCase()}
                        </span>
                        <Show when={selectedExternalSubUrl() === sub.url}>
                          <CheckIcon size={16} />
                        </Show>
                      </button>
                    )}
                  </For>
                </Show>
              </div>

              <Show when={subtitlesActive()}>
                <div class="mobile-sheet-delay tabular-nums">
                  <span>{t("mobilePlayer.subtitleOffset")}</span>
                  <div class="mobile-delay-btns">
                    <button
                      type="button"
                      onClick={() => {
                        props.onAddSubDelay(-0.1);
                        void ipc.iosHaptic("selection");
                      }}
                    >
                      −0.1s
                    </button>
                    <button
                      type="button"
                      class="mobile-delay-val-btn"
                      classList={{ "is-nonzero": hasSubDelay() }}
                      disabled={!hasSubDelay() || !props.onResetSubDelay}
                      onClick={() => {
                        props.onResetSubDelay?.();
                        void ipc.iosHaptic("selection");
                      }}
                    >
                      {formatDelayReadout(props.snapshot.subDelay)}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        props.onAddSubDelay(0.1);
                        void ipc.iosHaptic("selection");
                      }}
                    >
                      +0.1s
                    </button>
                  </div>
                </div>
              </Show>

              <Show when={audioTracks().length > 0}>
                <div class="mobile-sheet-divider" />
                <div class="mobile-sheet-header">{t("mobilePlayer.audioTracks")}</div>
                <div class="mobile-sheet-list">
                  <For each={audioTracks()}>
                    {(track) => (
                      <button
                        type="button"
                        class="mobile-sheet-row"
                        classList={{ "is-selected": props.snapshot.activeAudioId === track.id }}
                        onClick={() => props.onSelectAudioTrack(track.id)}
                      >
                        <span>
                          {formatTrackDisplayName(
                            track,
                            currentLocale(),
                            t("mobilePlayer.audioFallback", { id: track.id }),
                          )}
                        </span>
                        <Show when={props.snapshot.activeAudioId === track.id}>
                          <CheckIcon size={16} />
                        </Show>
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </Show>
          </div>
        </div>
      </Show>
    </div>
  );
}
