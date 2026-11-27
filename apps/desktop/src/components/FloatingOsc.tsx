import type { PlaybackCapabilities, TimelineMarker } from "@zoet/plugin-sdk";
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import {
  formatEndClock,
  formatRemainingTime,
  formatSpeed,
  formatTimecode,
} from "../lib/format";
import type { MediaTrack, PlaybackSnapshot, UpscalePreset, UpscaleStatus } from "../lib/types";
import {
  CheckIcon,
  FolderOpenIcon,
  ForwardIcon,
  FullscreenIcon,
  NextTrackIcon,
  PauseIcon,
  PlayIcon,
  PrevTrackIcon,
  RewindIcon,
  SubtitlesIcon,
  UpscaleIcon,
  VolumeIcon,
} from "./Icons";

export type ActivePopover = "none" | "speed" | "tracks" | "upscale";

interface FloatingOscProps {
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
  onToggleFullscreen: () => void;
  onHoverChange: (hovering: boolean) => void;
  onScrubbingChange: (scrubbing: boolean) => void;
  onDraggingOscChange: (dragging: boolean) => void;
  onResetOscPosition?: () => void;
  onLayoutChange?: () => void;
}

const SPEED_PRESETS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0];

const UPSCALE_PRESETS: Array<{ id: UpscalePreset; label: string; caption: string }> = [
  { id: "off", label: "Off", caption: "Original rendering" },
  { id: "animeClean", label: "Clear Lines", caption: "ArtCNN C4F16 · HD Anime" },
  { id: "animeDenoise", label: "Denoise & Restore", caption: "Anime4K + Deband · Classic" },
  { id: "cinemaSharp", label: "Cinema Sharpness", caption: "FSRCNNX + KrigBilateral" },
];

function markerLabel(marker: TimelineMarker): string {
  if (marker.label) return marker.label;
  if (marker.kind === "intro") return "Intro";
  if (marker.kind === "outro") return "Credits";
  return "Chapter";
}

/**
 * Centered Dark Vibrancy Glass floating OSC capsule (`docs/DESIGN.md` §6.3).
 */
export function FloatingOsc(props: FloatingOscProps) {
  const [showRemaining, setShowRemaining] = createSignal(false);
  const [hoverTime, setHoverTime] = createSignal<number | null>(null);
  const [hoverPercent, setHoverPercent] = createSignal(0);
  const [scrubTime, setScrubTime] = createSignal<number | null>(null);
  const [offset, setOffset] = createSignal({ x: 0, y: 0 });

  let trackEl: HTMLDivElement | undefined;
  let capsuleEl: HTMLDivElement | undefined;
  let endOscDrag: (() => void) | undefined;

  onCleanup(() => {
    endOscDrag?.();
  });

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
    const t = hoverTime();
    if (t === null || props.markers.length === 0) return null;
    return props.markers.find((m) => t >= m.startSeconds && t <= m.endSeconds) ?? null;
  });

  const timecodeTooltip = createMemo(() => {
    const remaining = Math.max(0, duration() - displayPos());
    const endClock = formatEndClock(remaining, props.snapshot.speed);
    const toggleHint = showRemaining() ? "Click to show total time" : "Click to show remaining time";
    return endClock ? `Ends at ${endClock} · ${toggleHint}` : toggleHint;
  });

  const subTracks = createMemo<MediaTrack[]>(() =>
    props.snapshot.tracks.filter((t) => t.trackType === "sub"),
  );
  const audioTracks = createMemo<MediaTrack[]>(() =>
    props.snapshot.tracks.filter((t) => t.trackType === "audio"),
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
    props.onSeekAbsolute(target);
  }

  function handleTrackPointerMove(e: PointerEvent) {
    const ratio = ratioFromClientX(e.clientX);
    const target = ratio * duration();
    setHoverPercent(ratio * 100);
    setHoverTime(duration() > 0 ? target : null);

    if (scrubTime() !== null) {
      setScrubTime(target);
      props.onSeekAbsolute(target);
    }
  }

  function handleTrackPointerUp(e: PointerEvent) {
    if (scrubTime() === null) return;
    if (trackEl?.hasPointerCapture(e.pointerId)) {
      trackEl.releasePointerCapture(e.pointerId);
    }
    setScrubTime(null);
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
    const capsuleW = capsuleRect?.width ?? 620;
    const capsuleH = capsuleRect?.height ?? 56;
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
  const hasSubDelay = () => Math.abs(props.snapshot.subDelay) > 0.001;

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
      {/* Quick Popover: Playback Speed */}
      <Show when={props.activePopover === "speed"}>
        <div class="osc-popover glass-surface" data-glass-id="popover" role="menu">
          <div class="popover-header-row">
            <span class="popover-header">Playback Speed</span>
            <Show when={isNonDefaultSpeed()}>
              <button
                type="button"
                class="popover-inline-reset"
                onClick={() => {
                  props.onSetSpeed(1.0);
                  props.onPopoverChange("none");
                }}
              >
                Reset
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

      {/* Quick Popover: GPU Super-Resolution (DESIGN.md §4.1 & §6.3) */}
      <Show when={props.activePopover === "upscale"}>
        <div class="osc-popover osc-popover-tracks glass-surface" data-glass-id="popover" role="menu">
          <div class="popover-header-row">
            <span class="popover-header">4K Super-Resolution</span>
            <Show when={props.upscaleStatus.autoBypassed}>
              <span class="popover-badge" title={props.upscaleStatus.bypassReason ?? undefined}>
                Bypassed
              </span>
            </Show>
          </div>
          <div class="popover-list">
            <For each={UPSCALE_PRESETS}>
              {(item) => (
                <button
                  type="button"
                  class="popover-item popover-item-stack"
                  classList={{ "is-selected": props.upscaleStatus.selectedPreset === item.id }}
                  onClick={() => props.onSelectUpscalePreset(item.id)}
                >
                  <div class="popover-item-copy">
                    <span class="popover-item-label">{item.label}</span>
                    <span class="popover-item-caption">{item.caption}</span>
                  </div>
                  <Show when={props.upscaleStatus.selectedPreset === item.id}>
                    <CheckIcon size={14} />
                  </Show>
                </button>
              )}
            </For>
          </div>
          <Show when={props.upscaleStatus.bypassReason}>
            <div class="popover-note">{props.upscaleStatus.bypassReason}</div>
          </Show>
          <div class="popover-divider" />
          <div class="popover-header-row">
            <span class="popover-item-label">A/B Split Compare</span>
            <button
              type="button"
              class="popover-toggle-pill"
              classList={{ "is-selected": props.upscaleStatus.splitCompare }}
              disabled={props.upscaleStatus.effectivePreset === "off"}
              onClick={() => props.onToggleSplitCompare(!props.upscaleStatus.splitCompare)}
            >
              {props.upscaleStatus.splitCompare ? "On" : "Off"}
            </button>
          </div>
        </div>
      </Show>

      {/* Quick Popover: Subtitles & Audio Tracks */}
      <Show when={props.activePopover === "tracks"}>
        <div class="osc-popover osc-popover-tracks glass-surface" data-glass-id="popover" role="menu">
          <div class="popover-section">
            <div class="popover-header-row">
              <span class="popover-header">Subtitles</span>
              <button
                type="button"
                class="popover-toggle-pill"
                classList={{ "is-selected": props.snapshot.subVisible }}
                onClick={props.onToggleSubVisibility}
              >
                {props.snapshot.subVisible ? "Shown" : "Hidden"}
              </button>
            </div>
            <div class="popover-list">
              <button
                type="button"
                class="popover-item"
                classList={{ "is-selected": props.snapshot.activeSubId === null }}
                onClick={() => props.onSelectSubTrack(null)}
              >
                <span>Off</span>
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
                      <span class="popover-item-label">{trackLabel(track, "Subtitle")}</span>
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
                <div class="popover-empty">No embedded subtitle tracks</div>
              </Show>
            </div>
            <div class="popover-delay-row tabular-nums">
              <span>Timing Offset</span>
              <div class="delay-controls">
                <button
                  type="button"
                  class="delay-btn"
                  title="Earlier (-0.1s · Z)"
                  onClick={() => props.onAddSubDelay(-0.1)}
                >
                  −0.1s
                </button>
                <button
                  type="button"
                  class="delay-val-btn"
                  classList={{ "is-nonzero": hasSubDelay() }}
                  disabled={!hasSubDelay() || !props.onResetSubDelay}
                  title={hasSubDelay() ? "Click to reset delay to 0.0s" : "Subtitle delay"}
                  onClick={() => props.onResetSubDelay?.()}
                >
                  {props.snapshot.subDelay > 0 ? "+" : ""}
                  {props.snapshot.subDelay.toFixed(1)}s
                </button>
                <button
                  type="button"
                  class="delay-btn"
                  title="Later (+0.1s · X)"
                  onClick={() => props.onAddSubDelay(0.1)}
                >
                  +0.1s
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
                  <span>Load external subtitle…</span>
                </span>
              </button>
            </Show>
          </div>

          <Show when={audioTracks().length > 0}>
            <div class="popover-divider" />
            <div class="popover-section">
              <div class="popover-header">Audio</div>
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
                        <span class="popover-item-label">{trackLabel(track, "Audio")}</span>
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

      {/* Main Floating OSC Capsule */}
      <div class="osc-capsule glass-surface" data-glass-id="osc">
        {/* Top Row: Interactive Seek Track with Timeline Marker Notches */}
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
              <span>{formatTimecode(hoverTime() ?? 0)}</span>
              <Show when={hoveredMarker()}>
                {(m) => <span class="seek-tooltip-marker">· {markerLabel(m())}</span>}
              </Show>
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
                  const startPct = Math.min(100, Math.max(0, (marker.startSeconds / duration()) * 100));
                  const widthPct = Math.min(
                    100 - startPct,
                    Math.max(0.5, ((marker.endSeconds - marker.startSeconds) / duration()) * 100),
                  );
                  return (
                    <div
                      class="seek-marker-band"
                      style={{ left: `${startPct}%`, width: `${widthPct}%` }}
                      title={marker.label ?? marker.kind}
                    />
                  );
                }}
              </For>
            </Show>
            <div class="seek-played" style={{ width: `${playedPct()}%` }} />
            <div class="seek-thumb" style={{ left: `${playedPct()}%` }} />
          </div>
        </div>

        {/* Bottom Row: Single-Line Core Controls */}
        <div class="osc-controls">
          <div class="osc-group osc-left">
            <div class="volume-cluster">
              <button
                type="button"
                class="icon-btn"
                title={
                  props.snapshot.muted
                    ? "Unmute (M)"
                    : `Mute (M) · Volume ${Math.round(props.snapshot.volume)}%`
                }
                aria-label="Toggle mute"
                onClick={props.onToggleMute}
              >
                <VolumeIcon
                  size={17}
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
                  aria-label="Volume"
                  aria-valuetext={`${effectiveVolume()}%`}
                  onInput={(e) => props.onSetVolume(Number(e.currentTarget.value))}
                />
              </div>
              <Show when={isVolumeBoosted()}>
                <span
                  class="volume-boost-badge tabular-nums"
                  title="Software volume boost active (↑ / ↓)"
                >
                  {Math.round(props.snapshot.volume)}%
                </span>
              </Show>
            </div>

            <button
              type="button"
              class="timecode-btn tabular-nums"
              title={timecodeTooltip()}
              onClick={() => setShowRemaining((v) => !v)}
            >
              <span>{formatTimecode(displayPos())}</span>
              <span class="timecode-sep">/</span>
              <span class="timecode-total">
                {showRemaining()
                  ? formatRemainingTime(displayPos(), duration())
                  : formatTimecode(duration())}
              </span>
            </button>
          </div>

          <div class="osc-group osc-center">
            <Show when={props.capabilities.canPrev}>
              <button
                type="button"
                class="icon-btn"
                title="Previous Episode"
                aria-label="Previous episode"
                onClick={props.onPrevEpisode}
              >
                <PrevTrackIcon size={16} />
              </button>
            </Show>
            <button
              type="button"
              class="icon-btn"
              title={`Seek Backward ${props.seekStepSeconds ?? 5}s (Left)`}
              aria-label={`Seek backward ${props.seekStepSeconds ?? 5} seconds`}
              onClick={() => props.onSeekRelative(-(props.seekStepSeconds ?? 5))}
            >
              <RewindIcon size={16} />
            </button>
            <button
              type="button"
              class="icon-btn icon-btn-primary"
              title="Play / Pause (Space)"
              aria-label={props.snapshot.paused ? "Play" : "Pause"}
              onClick={props.onTogglePause}
            >
              {props.snapshot.paused || props.snapshot.eofReached ? (
                <PlayIcon size={18} />
              ) : (
                <PauseIcon size={18} />
              )}
            </button>
            <button
              type="button"
              class="icon-btn"
              title={`Seek Forward ${props.seekStepSeconds ?? 5}s (Right · Hold for fast-forward)`}
              aria-label={`Seek forward ${props.seekStepSeconds ?? 5} seconds`}
              onClick={() => props.onSeekRelative(props.seekStepSeconds ?? 5)}
            >
              <ForwardIcon size={16} />
            </button>
            <Show when={props.capabilities.canNext}>
              <button
                type="button"
                class="icon-btn"
                title="Next Episode"
                aria-label="Next episode"
                onClick={props.onNextEpisode}
              >
                <NextTrackIcon size={16} />
              </button>
            </Show>
          </div>

          <div class="osc-group osc-right">
            <button
              type="button"
              class="speed-pill tabular-nums"
              classList={{
                "is-highlighted": isNonDefaultSpeed() || props.activePopover === "speed",
              }}
              title="Playback Speed ([ / ])"
              onClick={() => togglePopover("speed")}
            >
              {formatSpeed(props.snapshot.speed)}
            </button>

            <button
              type="button"
              class="icon-btn upscale-btn"
              classList={{
                "is-active": props.activePopover === "upscale",
                "is-lit": isUpscaleLit(),
                "is-bypassed": isUpscaleSelected() && !isUpscaleLit(),
              }}
              title="4K GPU Super-Resolution"
              aria-label="GPU super-resolution presets"
              onClick={() => togglePopover("upscale")}
            >
              <UpscaleIcon size={17} active={isUpscaleLit()} />
            </button>

            <button
              type="button"
              class="icon-btn"
              classList={{ "is-active": props.activePopover === "tracks" }}
              title="Subtitles & Audio Tracks (J / V)"
              aria-label="Subtitles and audio tracks"
              onClick={() => togglePopover("tracks")}
            >
              <SubtitlesIcon size={17} />
            </button>

            <button
              type="button"
              class="icon-btn"
              title="Toggle Fullscreen (F)"
              aria-label="Toggle fullscreen"
              onClick={props.onToggleFullscreen}
            >
              <FullscreenIcon size={16} active={props.fullscreen} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
