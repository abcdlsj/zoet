import type { PlaybackCapabilities, TimelineMarker } from "@zoet/plugin-sdk";
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import {
  formatEndClock,
  formatRemainingTime,
  formatSpeed,
  formatTimecode,
} from "../lib/format";
import { currentLocale, t, type MessageKey } from "../lib/i18n";
import {
  formatUpscaleBypassReason,
  isUpscaleUnavailable,
  upscaleBadge,
} from "../lib/upscaleBadge";
import type { MediaTrack, PlaybackSnapshot, UpscalePreset, UpscaleStatus } from "../lib/types";
import {
  CheckIcon,
  FolderOpenIcon,
  FullscreenIcon,
  MiniPlayerIcon,
  NextTrackIcon,
  PauseIcon,
  PlayIcon,
  PrevTrackIcon,
  SkipBackIcon,
  SkipForwardIcon,
  SubtitlesIcon,
  UpscaleIcon,
  VolumeIcon,
} from "./Icons";

export type ActivePopover = "none" | "speed" | "tracks" | "upscale";

interface FloatingOscProps {
  os?: string;
  snapshot: PlaybackSnapshot;
  upscaleStatus: UpscaleStatus;
  markers: TimelineMarker[];
  capabilities: PlaybackCapabilities;
  visible: boolean;
  fullscreen: boolean;
  seekStepSeconds?: number;
  activePopover: ActivePopover;
  onPopoverChange: (popover: ActivePopover) => void;
  onTogglePause: () => void;
  onSeekAbsolute: (seconds: number) => void;
  onSeekRelative: (delta: number) => void;
  onPrevEpisode: () => void;
  onNextEpisode: () => void;
  onSetVolume: (volume: number) => void;
  onToggleMute: () => void;
  onSetSpeed: (speed: number) => void;
  onToggleSubVisibility: () => void;
  onSelectSubTrack: (id: number | null) => void;
  onSelectAudioTrack: (id: number | null) => void;
  onAddSubDelay: (delta: number) => void;
  onResetSubDelay?: () => void;
  onLoadExternalSubtitle?: () => void;
  onSelectUpscalePreset: (preset: UpscalePreset) => void;
  onToggleSplitCompare: (enabled: boolean) => void;
  onEnterMiniPlayer?: () => void;
  onToggleFullscreen: () => void;
  onHoverChange: (hovering: boolean) => void;
  onScrubbingChange: (scrubbing: boolean) => void;
  onDraggingOscChange: (dragging: boolean) => void;
  onResetOscPosition?: () => void;
  onLayoutChange?: () => void;
}

const SPEED_PRESETS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0];

const UPSCALE_PRESETS: Array<{
  id: UpscalePreset;
  labelKey: MessageKey;
  captionKey: MessageKey;
}> = [
  { id: "off", labelKey: "osc.upscaleOff", captionKey: "osc.upscaleOffCaption" },
  { id: "animeClean", labelKey: "osc.upscaleClean", captionKey: "osc.upscaleCleanCaption" },
  { id: "animeDenoise", labelKey: "osc.upscaleDenoise", captionKey: "osc.upscaleDenoiseCaption" },
  { id: "cinemaSharp", labelKey: "osc.upscaleCinema", captionKey: "osc.upscaleCinemaCaption" },
];

function markerLabel(marker: TimelineMarker): string {
  if (marker.label) return marker.label;
  if (marker.kind === "intro") return t("osc.markerIntro");
  if (marker.kind === "outro") return t("osc.markerCredits");
  return t("osc.markerChapter");
}

function formatDelayReadout(seconds: number): string {
  const rounded = Math.round(seconds * 10) / 10;
  if (Math.abs(rounded) < 0.05) return "0.0s";
  const sign = rounded > 0 ? "+" : "−";
  return `${sign}${Math.abs(rounded).toFixed(1)}s`;
}

/**
 * Pure Glass Cinema — Centered floating liquid-glass playback dock + unified 3-tab inspector sheet.
 */
export function FloatingOsc(props: FloatingOscProps) {
  const [showRemaining, setShowRemaining] = createSignal(true);
  const [hoverTime, setHoverTime] = createSignal<number | null>(null);
  const [hoverPercent, setHoverPercent] = createSignal(0);
  const [scrubTime, setScrubTime] = createSignal<number | null>(null);
  const [offset, setOffset] = createSignal({ x: 0, y: 0 });

  let trackEl: HTMLDivElement | undefined;
  let capsuleEl: HTMLDivElement | undefined;
  let endOscDrag: (() => void) | undefined;
  let lastSeekSentAt = 0;
  let pendingSeekTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingSeekTarget: number | null = null;
  let lastVolumeSentAt = 0;
  let pendingVolumeTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingVolumeTarget: number | null = null;

  onCleanup(() => {
    endOscDrag?.();
    if (pendingSeekTimer) clearTimeout(pendingSeekTimer);
    if (pendingVolumeTimer) clearTimeout(pendingVolumeTimer);
  });

  function sendThrottledSeek(target: number, immediate = false) {
    if (immediate) {
      if (pendingSeekTimer) {
        clearTimeout(pendingSeekTimer);
        pendingSeekTimer = undefined;
      }
      pendingSeekTarget = null;
      lastSeekSentAt = performance.now();
      props.onSeekAbsolute(target);
      return;
    }
    const now = performance.now();
    const elapsed = now - lastSeekSentAt;
    if (elapsed >= 60) {
      lastSeekSentAt = now;
      pendingSeekTarget = null;
      props.onSeekAbsolute(target);
      return;
    }
    pendingSeekTarget = target;
    if (!pendingSeekTimer) {
      pendingSeekTimer = setTimeout(() => {
        pendingSeekTimer = undefined;
        if (pendingSeekTarget !== null) {
          const targetSec = pendingSeekTarget;
          pendingSeekTarget = null;
          lastSeekSentAt = performance.now();
          props.onSeekAbsolute(targetSec);
        }
      }, 60 - elapsed);
    }
  }

  function sendThrottledVolume(vol: number) {
    const now = performance.now();
    const elapsed = now - lastVolumeSentAt;
    if (elapsed >= 32) {
      lastVolumeSentAt = now;
      pendingVolumeTarget = null;
      props.onSetVolume(vol);
      return;
    }
    pendingVolumeTarget = vol;
    if (!pendingVolumeTimer) {
      pendingVolumeTimer = setTimeout(() => {
        pendingVolumeTimer = undefined;
        if (pendingVolumeTarget !== null) {
          const v = pendingVolumeTarget;
          pendingVolumeTarget = null;
          lastVolumeSentAt = performance.now();
          props.onSetVolume(v);
        }
      }, 32 - elapsed);
    }
  }

  const isMac = () => (props.os ?? "macos") === "macos";
  const displayPos = () => scrubTime() ?? props.snapshot.position;
  const duration = () => Math.max(0, props.snapshot.duration);

  const playedPct = createMemo(() => {
    const dur = duration();
    if (dur <= 0) return 0;
    return Math.min(100, Math.max(0, (displayPos() / dur) * 100));
  });

  const bufferedPct = createMemo(() => {
    const dur = duration();
    if (dur <= 0) return 0;
    return Math.min(100, Math.max(playedPct(), (props.snapshot.cacheTime / dur) * 100));
  });

  const hoveredMarker = createMemo<TimelineMarker | null>(() => {
    const tPos = hoverTime();
    if (tPos === null || props.markers.length === 0) return null;
    return props.markers.find((m) => tPos >= m.startSeconds && tPos <= m.endSeconds) ?? null;
  });

  const timecodeTooltip = createMemo(() => {
    const remaining = Math.max(0, duration() - displayPos());
    const endClock = formatEndClock(remaining, props.snapshot.speed);
    const toggleHint = showRemaining() ? t("osc.timeTotalHint") : t("osc.timeRemainingHint");
    return endClock ? `${t("osc.endsAt", { clock: endClock })} · ${toggleHint}` : toggleHint;
  });

  const subTracks = createMemo<MediaTrack[]>(() =>
    props.snapshot.tracks.filter((tr) => tr.trackType === "sub"),
  );
  const audioTracks = createMemo<MediaTrack[]>(() =>
    props.snapshot.tracks.filter((tr) => tr.trackType === "audio"),
  );

  const effectiveVolume = () => (props.snapshot.muted ? 0 : Math.round(props.snapshot.volume));
  const volumeFillPct = () => Math.min(100, Math.max(0, effectiveVolume()));
  const isVolumeBoosted = () => !props.snapshot.muted && Math.round(props.snapshot.volume) > 100;

  function ratioFromClientX(clientX: number): number {
    if (!trackEl) return 0;
    const rect = trackEl.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  }

  function handleTrackPointerDown(e: PointerEvent) {
    if (duration() <= 0 || !trackEl) return;
    e.stopPropagation();
    trackEl.setPointerCapture(e.pointerId);
    props.onScrubbingChange(true);

    const ratio = ratioFromClientX(e.clientX);
    const target = ratio * duration();
    setScrubTime(target);
    setHoverPercent(ratio * 100);
    setHoverTime(target);
    sendThrottledSeek(target, true);
  }

  function handleTrackPointerMove(e: PointerEvent) {
    const ratio = ratioFromClientX(e.clientX);
    const target = ratio * duration();
    setHoverPercent(ratio * 100);
    setHoverTime(duration() > 0 ? target : null);

    if (scrubTime() !== null) {
      setScrubTime(target);
      sendThrottledSeek(target, false);
    }
  }

  function handleTrackPointerUp(e: PointerEvent) {
    const finalTarget = scrubTime();
    if (finalTarget === null) return;
    if (trackEl?.hasPointerCapture(e.pointerId)) {
      trackEl.releasePointerCapture(e.pointerId);
    }
    setScrubTime(null);
    sendThrottledSeek(finalTarget, true);
    props.onScrubbingChange(false);
  }

  function handleCapsulePointerDown(e: PointerEvent) {
    const el = e.target as HTMLElement;
    if (el.closest("button, input, .seek-track-hit, .osc-popover")) return;
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    const origin = offset();
    const capsuleRect = capsuleEl?.getBoundingClientRect();
    const capsuleW = capsuleRect?.width ?? 680;
    const capsuleH = capsuleRect?.height ?? 82;
    const maxOffsetX = Math.max(0, Math.floor((window.innerWidth - capsuleW) / 2 - 12));
    const minOffsetY = -Math.max(0, Math.floor(window.innerHeight - capsuleH - 72));
    const maxOffsetY = 6;
    props.onDraggingOscChange(true);

    const onMove = (ev: PointerEvent) => {
      const nextX = origin.x + (ev.clientX - startX);
      const nextY = origin.y + (ev.clientY - startY);
      setOffset({
        x: Math.max(-maxOffsetX, Math.min(maxOffsetX, nextX)),
        y: Math.max(minOffsetY, Math.min(maxOffsetY, nextY)),
      });
      props.onLayoutChange?.();
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("blur", onUp);
      endOscDrag = undefined;
      props.onDraggingOscChange(false);
    };

    endOscDrag = onUp;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("blur", onUp);
  }

  function togglePopover(target: ActivePopover) {
    props.onPopoverChange(props.activePopover === target ? "none" : target);
  }

  function trackLabel(track: MediaTrack, fallbackPrefix: string): string {
    const parts: string[] = [];
    if (track.title) parts.push(track.title);
    if (track.lang && !parts.some((p) => p.toLowerCase() === track.lang?.toLowerCase())) {
      parts.push(track.lang.toUpperCase());
    }
    if (parts.length === 0) parts.push(`${fallbackPrefix} ${track.id}`);
    return parts.join(" · ");
  }

  function trackMetaBadge(track: MediaTrack): string | null {
    const bits: string[] = [];
    if (track.codec) bits.push(track.codec.toUpperCase());
    if (track.external) bits.push("EXT");
    return bits.length > 0 ? bits.join(" · ") : null;
  }

  const isNonDefaultSpeed = () => Math.abs(props.snapshot.speed - 1.0) > 0.01;
  const isUpscaleSelected = () => props.upscaleStatus.selectedPreset !== "off";
  const isUpscaleLit = () => props.upscaleStatus.effectivePreset !== "off";
  const upscaleUnavailable = () => isUpscaleUnavailable(props.upscaleStatus);
  const upscaleBypassNote = () =>
    formatUpscaleBypassReason(props.upscaleStatus, currentLocale());
  const hasSubDelay = () => Math.abs(props.snapshot.subDelay) > 0.001;
  const subtitlesActive = () =>
    props.snapshot.subVisible && props.snapshot.activeSubId !== null;

  const playButtonLabel = () => {
    if (props.snapshot.eofReached) return t("common.replay");
    return props.snapshot.paused ? t("common.play") : t("common.pause");
  };

  const upscaleTooltip = () => {
    const badge = upscaleBadge(props.upscaleStatus, currentLocale());
    if (badge) return t("osc.upscaleTipActive", { badge: badge.text });
    const note = upscaleBypassNote();
    return note ? `${t("osc.upscaleTipOff")} · ${note}` : t("osc.upscaleTipOff");
  };

  const tracksTooltip = () => {
    if (!props.snapshot.subVisible) return t("osc.tracksTipHidden");
    const activeSub = subTracks().find((tr) => tr.id === props.snapshot.activeSubId);
    if (activeSub) {
      return t("osc.tracksTipSub", { sub: trackLabel(activeSub, t("osc.subtitles")) });
    }
    return t("osc.tracksTipDefault");
  };

  const splitCompareTooltip = () => {
    if (props.upscaleStatus.effectivePreset !== "off") {
      return props.upscaleStatus.splitCompare
        ? t("osc.splitDisableTip")
        : t("osc.splitEnableTip");
    }
    return upscaleUnavailable()
      ? t("osc.splitBypassedTip")
      : t("osc.splitNeedPresetTip");
  };

  const resetSpeedHint = () => (isMac() ? "⌫" : "Backspace");
  const fullscreenHint = () => (isMac() ? "F" : "F / F11");

  return (
    <div
      ref={capsuleEl}
      class="osc-anchor"
      classList={{ "is-visible": props.visible }}
      style={{
        transform: `translate(calc(-50% + ${offset().x}px), ${offset().y}px)`,
      }}
      onMouseEnter={() => props.onHoverChange(true)}
      onMouseLeave={() => props.onHoverChange(false)}
      onPointerDown={handleCapsulePointerDown}
      onDblClick={(e) => {
        e.stopPropagation();
        if ((e.target as HTMLElement).closest("button, input, .seek-track-hit, .osc-popover")) {
          return;
        }
        if (offset().x !== 0 || offset().y !== 0) {
          setOffset({ x: 0, y: 0 });
          props.onLayoutChange?.();
          props.onResetOscPosition?.();
        }
      }}
    >
      {/* Unified Liquid-Glass 3-in-1 Floating Sheet (Speed · Tracks · Quality) */}
      <Show when={props.activePopover !== "none"}>
        <div
          class="osc-popover osc-sheet glass-surface"
          data-glass-id="popover"
          role="dialog"
          aria-label={t("osc.upscaleHeader")}
        >
          <div class="osc-sheet-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={props.activePopover === "speed"}
              class="osc-sheet-tab"
              classList={{ "is-active": props.activePopover === "speed" }}
              onClick={() => props.onPopoverChange("speed")}
            >
              {t("osc.tabSpeed")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={props.activePopover === "tracks"}
              class="osc-sheet-tab"
              classList={{ "is-active": props.activePopover === "tracks" }}
              onClick={() => props.onPopoverChange("tracks")}
            >
              {t("osc.tabTracks")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={props.activePopover === "upscale"}
              class="osc-sheet-tab"
              classList={{ "is-active": props.activePopover === "upscale" }}
              onClick={() => props.onPopoverChange("upscale")}
            >
              {t("osc.tabUpscale")}
            </button>
          </div>

          {/* Tab 1: Speed */}
          <Show when={props.activePopover === "speed"}>
            <div class="osc-sheet-body">
              <div class="popover-header-row">
                <span class="popover-header">{t("osc.speedHeader")}</span>
                <Show when={isNonDefaultSpeed()}>
                  <button
                    type="button"
                    class="popover-inline-reset"
                    title={t("osc.speedResetTip", { resetKey: resetSpeedHint() })}
                    onClick={() => {
                      props.onSetSpeed(1.0);
                    }}
                  >
                    {t("common.reset")}
                  </button>
                </Show>
              </div>
              <div class="popover-speed-grid">
                <For each={SPEED_PRESETS}>
                  {(preset) => (
                    <button
                      type="button"
                      class="popover-chip tabular-nums"
                      classList={{ "is-selected": Math.abs(props.snapshot.speed - preset) < 0.01 }}
                      onClick={() => {
                        props.onSetSpeed(preset);
                        props.onPopoverChange("none");
                      }}
                    >
                      {formatSpeed(preset)}
                    </button>
                  )}
                </For>
              </div>
            </div>
          </Show>

          {/* Tab 2: Subtitles & Audio Tracks */}
          <Show when={props.activePopover === "tracks"}>
            <div class="osc-sheet-body">
              <div class="popover-section">
                <div class="popover-header-row">
                  <span class="popover-header">{t("osc.subtitles")}</span>
                  <button
                    type="button"
                    class="popover-toggle-pill"
                    classList={{ "is-selected": props.snapshot.subVisible }}
                    title={props.snapshot.subVisible ? t("osc.hideSubsTip") : t("osc.showSubsTip")}
                    onClick={props.onToggleSubVisibility}
                  >
                    {props.snapshot.subVisible ? t("osc.shown") : t("osc.hidden")}
                  </button>
                </div>
                <div class="popover-list">
                  <button
                    type="button"
                    class="popover-item"
                    classList={{ "is-selected": props.snapshot.activeSubId === null }}
                    onClick={() => props.onSelectSubTrack(null)}
                  >
                    <span>{t("common.off")}</span>
                    <Show when={props.snapshot.activeSubId === null}>
                      <CheckIcon size={14} />
                    </Show>
                  </button>
                  <For each={subTracks()}>
                    {(track) => {
                      const badge = trackMetaBadge(track);
                      return (
                        <button
                          type="button"
                          class="popover-item"
                          classList={{ "is-selected": props.snapshot.activeSubId === track.id }}
                          onClick={() => props.onSelectSubTrack(track.id)}
                        >
                          <span class="popover-item-label">
                            {trackLabel(track, t("osc.subtitles"))}
                          </span>
                          <span class="popover-item-trailing">
                            <Show when={badge}>
                              <span class="popover-track-meta">{badge}</span>
                            </Show>
                            <Show when={props.snapshot.activeSubId === track.id}>
                              <CheckIcon size={14} />
                            </Show>
                          </span>
                        </button>
                      );
                    }}
                  </For>
                  <Show when={subTracks().length === 0}>
                    <div class="popover-empty">{t("osc.noEmbeddedSubs")}</div>
                  </Show>
                </div>
                <div class="popover-delay-row tabular-nums">
                  <span>{t("osc.timingOffset")}</span>
                  <div class="delay-controls">
                    <button
                      type="button"
                      class="delay-btn"
                      title={t("osc.subEarlierTip")}
                      aria-label={t("osc.subEarlierTip")}
                      onClick={() => props.onAddSubDelay(-0.1)}
                    >
                      −
                    </button>
                    <button
                      type="button"
                      class="delay-val-btn"
                      classList={{ "is-nonzero": hasSubDelay() }}
                      disabled={!hasSubDelay() || !props.onResetSubDelay}
                      title={hasSubDelay() ? t("osc.subResetTip") : t("osc.subOffsetZeroTip")}
                      aria-label={hasSubDelay() ? t("osc.subResetTip") : t("osc.timingOffset")}
                      onClick={() => props.onResetSubDelay?.()}
                    >
                      {formatDelayReadout(props.snapshot.subDelay)}
                    </button>
                    <button
                      type="button"
                      class="delay-btn"
                      title={t("osc.subLaterTip")}
                      aria-label={t("osc.subLaterTip")}
                      onClick={() => props.onAddSubDelay(0.1)}
                    >
                      +
                    </button>
                  </div>
                </div>
                <Show when={props.onLoadExternalSubtitle}>
                  <button
                    type="button"
                    class="popover-item popover-load-sub-btn"
                    onClick={() => {
                      props.onPopoverChange("none");
                      props.onLoadExternalSubtitle?.();
                    }}
                  >
                    <span class="popover-load-sub-copy">
                      <FolderOpenIcon size={13} />
                      <span>{t("osc.loadExternalSub")}</span>
                    </span>
                  </button>
                </Show>
              </div>

              <Show when={audioTracks().length > 0}>
                <div class="popover-divider" />
                <div class="popover-section">
                  <div class="popover-header">{t("osc.audio")}</div>
                  <div class="popover-list">
                    <For each={audioTracks()}>
                      {(track) => {
                        const badge = trackMetaBadge(track);
                        return (
                          <button
                            type="button"
                            class="popover-item"
                            classList={{ "is-selected": props.snapshot.activeAudioId === track.id }}
                            onClick={() => props.onSelectAudioTrack(track.id)}
                          >
                            <span class="popover-item-label">
                              {trackLabel(track, t("osc.audio"))}
                            </span>
                            <span class="popover-item-trailing">
                              <Show when={badge}>
                                <span class="popover-track-meta">{badge}</span>
                              </Show>
                              <Show when={props.snapshot.activeAudioId === track.id}>
                                <CheckIcon size={14} />
                              </Show>
                            </span>
                          </button>
                        );
                      }}
                    </For>
                  </div>
                </div>
              </Show>
            </div>
          </Show>

          {/* Tab 3: GPU Super-Resolution / Quality */}
          <Show when={props.activePopover === "upscale"}>
            <div class="osc-sheet-body">
              <div class="popover-header-row">
                <span class="popover-header">{t("osc.upscaleHeader")}</span>
                <Show when={upscaleUnavailable()}>
                  <span class="popover-badge" title={upscaleBypassNote() ?? undefined}>
                    {props.upscaleStatus.autoBypassed
                      ? t("osc.upscaleBypassed")
                      : t("osc.upscaleUnavailable")}
                  </span>
                </Show>
              </div>
              <Show when={upscaleBypassNote()}>
                {(note) => <div class="popover-note">{note()}</div>}
              </Show>
              <div class="popover-list">
                <For each={UPSCALE_PRESETS}>
                  {(item) => {
                    const disabled = () => item.id !== "off" && upscaleUnavailable();
                    return (
                      <button
                        type="button"
                        class="popover-item popover-item-stack"
                        classList={{ "is-selected": props.upscaleStatus.selectedPreset === item.id }}
                        disabled={disabled()}
                        title={disabled() ? (upscaleBypassNote() ?? undefined) : undefined}
                        onClick={() => props.onSelectUpscalePreset(item.id)}
                      >
                        <div class="popover-item-copy">
                          <span class="popover-item-label">{t(item.labelKey)}</span>
                          <span class="popover-item-caption">{t(item.captionKey)}</span>
                        </div>
                        <Show when={props.upscaleStatus.selectedPreset === item.id}>
                          <CheckIcon size={14} />
                        </Show>
                      </button>
                    );
                  }}
                </For>
              </div>
              <div class="popover-divider" />
              <div
                class="popover-action-row"
                classList={{ "is-disabled": props.upscaleStatus.effectivePreset === "off" }}
                title={splitCompareTooltip()}
              >
                <span class="popover-item-label">{t("osc.splitCompare")}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={props.upscaleStatus.splitCompare}
                  class="popover-toggle-pill"
                  classList={{ "is-selected": props.upscaleStatus.splitCompare }}
                  disabled={props.upscaleStatus.effectivePreset === "off"}
                  title={splitCompareTooltip()}
                  onClick={() => props.onToggleSplitCompare(!props.upscaleStatus.splitCompare)}
                >
                  {props.upscaleStatus.splitCompare ? t("common.on") : t("common.off")}
                </button>
              </div>
            </div>
          </Show>
        </div>
      </Show>

      {/* Main Floating Liquid-Glass Dock Capsule */}
      <div class="osc-capsule glass-surface" data-glass-id="osc">
        {/* Top Row: Inline Timecode + Interactive Scrubber + Remaining Time */}
        <div class="osc-timeline-row">
          <span class="osc-time-label tabular-nums">{formatTimecode(displayPos())}</span>

          <div
            ref={trackEl}
            class="seek-track-hit"
            classList={{ "is-scrubbing": scrubTime() !== null }}
            onPointerDown={handleTrackPointerDown}
            onPointerMove={handleTrackPointerMove}
            onPointerUp={handleTrackPointerUp}
            onPointerCancel={handleTrackPointerUp}
            onPointerLeave={() => {
              if (scrubTime() === null) setHoverTime(null);
            }}
          >
            <Show when={hoverTime() !== null}>
              <div
                class="seek-tooltip glass-surface tabular-nums"
                style={{ left: `${Math.min(92, Math.max(8, hoverPercent()))}%` }}
              >
                <Show when={hoveredMarker()}>
                  {(m) => <span class="seek-tooltip-marker">{markerLabel(m())} ·</span>}
                </Show>
                <span>{formatTimecode(hoverTime() ?? 0)}</span>
              </div>
            </Show>

            <div class="seek-rail">
              <div class="seek-buffered" style={{ width: `${bufferedPct()}%` }} />
              <Show when={hoverTime() !== null && scrubTime() === null}>
                <div class="seek-hover-preview" style={{ width: `${hoverPercent()}%` }} />
              </Show>
              <Show when={duration() > 0}>
                <For each={props.markers}>
                  {(marker) => {
                    const startPct = Math.min(
                      100,
                      Math.max(0, (marker.startSeconds / duration()) * 100),
                    );
                    const widthPct = Math.min(
                      100 - startPct,
                      Math.max(0.5, ((marker.endSeconds - marker.startSeconds) / duration()) * 100),
                    );
                    return (
                      <div
                        class="seek-marker-band"
                        style={{ left: `${startPct}%`, width: `${widthPct}%` }}
                        title={markerLabel(marker)}
                      />
                    );
                  }}
                </For>
              </Show>
              <div class="seek-played" style={{ width: `${playedPct()}%` }} />
              <div class="seek-thumb" style={{ left: `${playedPct()}%` }} />
            </div>
          </div>

          <button
            type="button"
            class="osc-time-toggle tabular-nums"
            title={timecodeTooltip()}
            aria-label={timecodeTooltip()}
            onClick={() => setShowRemaining((v) => !v)}
          >
            {showRemaining()
              ? formatRemainingTime(displayPos(), duration())
              : formatTimecode(duration())}
          </button>
        </div>

        {/* Bottom Row: Signature Solid-White Play Anchor + Monochrome Icon Dock */}
        <div class="osc-controls">
          <div class="osc-group osc-left">
            <Show when={props.capabilities.canPrev}>
              <button
                type="button"
                class="icon-btn"
                title={t("play.prevEpisode")}
                aria-label={t("play.prevEpisode")}
                onClick={props.onPrevEpisode}
              >
                <PrevTrackIcon size={15} />
              </button>
            </Show>
            <button
              type="button"
              class="icon-btn"
              title={t("osc.backStepTip", { sec: props.seekStepSeconds ?? 5 })}
              aria-label={t("osc.backStepTip", { sec: props.seekStepSeconds ?? 5 })}
              onClick={() => props.onSeekRelative(-(props.seekStepSeconds ?? 5))}
            >
              <SkipBackIcon size={19} seconds={props.seekStepSeconds ?? 5} />
            </button>
            <button
              type="button"
              class="icon-btn icon-btn-primary"
              title={`${playButtonLabel()} (Space)`}
              aria-label={playButtonLabel()}
              onClick={props.onTogglePause}
            >
              {props.snapshot.paused || props.snapshot.eofReached ? (
                <PlayIcon size={16} />
              ) : (
                <PauseIcon size={16} />
              )}
            </button>
            <button
              type="button"
              class="icon-btn"
              title={t("osc.forwardStepTip", { sec: props.seekStepSeconds ?? 5 })}
              aria-label={t("osc.forwardStepTip", { sec: props.seekStepSeconds ?? 5 })}
              onClick={() => props.onSeekRelative(props.seekStepSeconds ?? 5)}
            >
              <SkipForwardIcon size={19} seconds={props.seekStepSeconds ?? 5} />
            </button>
            <Show when={props.capabilities.canNext}>
              <button
                type="button"
                class="icon-btn"
                title={t("play.nextEpisode")}
                aria-label={t("play.nextEpisode")}
                onClick={props.onNextEpisode}
              >
                <NextTrackIcon size={15} />
              </button>
            </Show>

            <div class="osc-divider" aria-hidden="true" />

            <div class="volume-cluster is-always-inline">
              <button
                type="button"
                class="icon-btn"
                title={
                  props.snapshot.muted
                    ? t("osc.unmuteTip")
                    : t("osc.muteTip", { vol: Math.round(props.snapshot.volume) })
                }
                aria-label={props.snapshot.muted ? t("common.unmute") : t("common.mute")}
                onClick={props.onToggleMute}
              >
                <VolumeIcon
                  size={16}
                  level={props.snapshot.volume}
                  muted={props.snapshot.muted}
                />
              </button>
              <div class="volume-slider-wrap">
                <input
                  type="range"
                  class="volume-slider"
                  min={0}
                  max={100}
                  step={1}
                  value={volumeFillPct()}
                  style={{
                    background: `linear-gradient(to right, var(--rail-played) ${volumeFillPct()}%, var(--rail-track) ${volumeFillPct()}%)`,
                  }}
                  aria-label={t("osd.volume")}
                  aria-valuetext={`${effectiveVolume()}%`}
                  onInput={(e) => sendThrottledVolume(Number(e.currentTarget.value))}
                />
              </div>
              <Show when={isVolumeBoosted()}>
                <span
                  class="volume-boost-badge tabular-nums"
                  title={t("osc.volumeBoostTip")}
                >
                  {Math.round(props.snapshot.volume)}%
                </span>
              </Show>
            </div>
          </div>

          <div class="osc-group osc-right">
            <button
              type="button"
              class="speed-pill tabular-nums"
              classList={{
                "is-highlighted": isNonDefaultSpeed() || props.activePopover === "speed",
              }}
              title={t("osc.speedTip", {
                speed: formatSpeed(props.snapshot.speed),
                resetKey: resetSpeedHint(),
              })}
              aria-label={t("palette.speedItem", { speed: formatSpeed(props.snapshot.speed) })}
              aria-expanded={props.activePopover === "speed"}
              onClick={() => togglePopover("speed")}
            >
              {formatSpeed(props.snapshot.speed)}
            </button>

            <button
              type="button"
              class="icon-btn tracks-btn"
              classList={{
                "is-active": props.activePopover === "tracks",
                "has-sub-active": subtitlesActive(),
              }}
              title={tracksTooltip()}
              aria-label={tracksTooltip()}
              aria-expanded={props.activePopover === "tracks"}
              onClick={() => togglePopover("tracks")}
            >
              <SubtitlesIcon size={16} active={subtitlesActive()} />
            </button>

            <button
              type="button"
              class="icon-btn upscale-btn"
              classList={{
                "is-active": props.activePopover === "upscale",
                "is-lit": isUpscaleLit(),
                "is-bypassed": isUpscaleSelected() && !isUpscaleLit(),
              }}
              title={upscaleTooltip()}
              aria-label={upscaleTooltip()}
              aria-expanded={props.activePopover === "upscale"}
              onClick={() => togglePopover("upscale")}
            >
              <UpscaleIcon size={16} active={isUpscaleLit()} />
            </button>

            <Show when={props.onEnterMiniPlayer}>
              <button
                type="button"
                class="icon-btn"
                title={t("play.miniPlayerTip")}
                aria-label={t("play.miniPlayerTip")}
                onClick={() => props.onEnterMiniPlayer?.()}
              >
                <MiniPlayerIcon size={15} />
              </button>
            </Show>

            <button
              type="button"
              class="icon-btn"
              title={
                props.fullscreen
                  ? t("osc.exitFullscreen", { key: fullscreenHint() })
                  : t("osc.enterFullscreen", { key: fullscreenHint() })
              }
              aria-label={
                props.fullscreen ? t("palette.exitFullscreen") : t("palette.enterFullscreen")
              }
              aria-pressed={props.fullscreen}
              onClick={props.onToggleFullscreen}
            >
              <FullscreenIcon size={15} active={props.fullscreen} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
