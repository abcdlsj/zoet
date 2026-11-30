import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { formatSpeed, formatTimecode } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import type { NowPlayingState } from "../state/playbackController.ts";
import { Artwork } from "./Artwork.tsx";
import {
  ChaptersIcon,
  ChevronDownIcon,
  CloseIcon,
  MoonIcon,
  NextTrackIcon,
  NotesIcon,
  PauseIcon,
  PlayIcon,
  SkipBackIcon,
  SkipForwardIcon,
} from "./Icons.tsx";

const SPEED_OPTIONS = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0];
const SLEEP_PRESET_VALUES: Array<"off" | "endOfEpisode" | number> = [
  "off",
  5,
  10,
  15,
  30,
  45,
  60,
  "endOfEpisode",
];

function sleepPresetLabel(value: "off" | "endOfEpisode" | number): string {
  if (value === "off") return t("player.sleepOff");
  if (value === "endOfEpisode") return t("player.sleepEndOfEpisode");
  return t("player.sleepMinutesOption", { minutes: value });
}

type BarPopover = "none" | "speed" | "sleep" | "chapters" | "notes";

interface NowPlayingBarProps {
  state: NowPlayingState;
  compact?: boolean;
  skipBackSeconds: number;
  skipForwardSeconds: number;
  hasNextInQueue: boolean;
  onTogglePause: () => void;
  onSkipBack: () => void;
  onSkipForward: () => void;
  onSeek: (seconds: number) => void;
  onSetSpeed: (speed: number) => void;
  onSetSleepTimer: (mode: "off" | "endOfEpisode" | number) => void;
  onPlayNext: () => void;
  onStop: () => void;
  onOpenShow: (feedUrl: string) => void;
}

export function NowPlayingBar(props: NowPlayingBarProps) {
  const [popover, setPopover] = createSignal<BarPopover>("none");
  const [expanded, setExpanded] = createSignal(false);
  const [sheetPanel, setSheetPanel] = createSignal<BarPopover>("none");
  const [nowTick, setNowTick] = createSignal(Date.now());
  const [scrubPos, setScrubPos] = createSignal<number | null>(null);
  const [hoverSeek, setHoverSeek] = createSignal<{ pct: number; seconds: number } | null>(null);
  const [skipPulse, setSkipPulse] = createSignal<"back" | "forward" | null>(null);
  const [showRemaining, setShowRemaining] = createSignal(true);
  const [sheetDragY, setSheetDragY] = createSignal(0);
  const [sheetDragging, setSheetDragging] = createSignal(false);
  let seekEl: HTMLDivElement | undefined;
  let sheetSeekEl: HTMLDivElement | undefined;
  let sheetDragStartY: number | null = null;
  let sheetDragPointerId: number | null = null;
  let skipPulseTimer: ReturnType<typeof setTimeout> | undefined;

  onMount(() => {
    const id = setInterval(() => setNowTick(Date.now()), 1000);
    onCleanup(() => {
      clearInterval(id);
      if (skipPulseTimer) clearTimeout(skipPulseTimer);
    });
  });

  const triggerSkip = (dir: "back" | "forward") => {
    if (skipPulseTimer) clearTimeout(skipPulseTimer);
    setSkipPulse(dir);
    skipPulseTimer = setTimeout(() => setSkipPulse(null), 220);
    if (dir === "back") props.onSkipBack();
    else props.onSkipForward();
  };

  const isBuffering = () => Boolean(props.state.loading || props.state.buffering);
  const displayPos = () => scrubPos() ?? props.state.positionSeconds;
  const duration = () => Math.max(0, props.state.durationSeconds);
  const progressPct = () => {
    const d = duration();
    if (d <= 0) return 0;
    return Math.min(100, Math.max(0, (displayPos() / d) * 100));
  };

  const activeChapter = createMemo(() => {
    const chs = props.state.chapters;
    if (chs.length === 0) return null;
    const pos = displayPos();
    let current = chs[0];
    for (const ch of chs) {
      if (ch.startSeconds <= pos + 0.5) current = ch;
      else break;
    }
    return current;
  });

  const sleepLabel = createMemo(() => {
    const timer = props.state.sleepTimer;
    if (timer.kind === "off") return "";
    if (timer.kind === "endOfEpisode") return t("player.sleepEndShort");
    const remainingSec = Math.max(0, Math.ceil((timer.endsAt - nowTick()) / 1000));
    const mins = Math.ceil(remainingSec / 60);
    return t("time.minutesShort", { minutes: mins });
  });

  const ratioFromEl = (el: HTMLDivElement | undefined, clientX: number) => {
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  const handlePointerDown = (e: PointerEvent) => {
    const targetEl = (e.currentTarget as HTMLDivElement | null) ?? seekEl;
    if (!targetEl || duration() <= 0) return;
    e.stopPropagation();
    targetEl.setPointerCapture(e.pointerId);
    const target = ratioFromEl(targetEl, e.clientX) * duration();
    setScrubPos(target);
  };

  const handlePointerMove = (e: PointerEvent) => {
    if (scrubPos() === null) return;
    const targetEl = (e.currentTarget as HTMLDivElement | null) ?? seekEl;
    const target = ratioFromEl(targetEl, e.clientX) * duration();
    setScrubPos(target);
  };

  const handlePointerUp = (e: PointerEvent) => {
    if (scrubPos() === null) return;
    const targetEl = (e.currentTarget as HTMLDivElement | null) ?? seekEl;
    if (targetEl?.hasPointerCapture(e.pointerId)) {
      targetEl.releasePointerCapture(e.pointerId);
    }
    const target = ratioFromEl(targetEl, e.clientX) * duration();
    setScrubPos(null);
    props.onSeek(target);
  };

  const handlePointerCancel = (e: PointerEvent) => {
    if (scrubPos() === null) return;
    const targetEl = (e.currentTarget as HTMLDivElement | null) ?? seekEl;
    if (targetEl?.hasPointerCapture(e.pointerId)) {
      targetEl.releasePointerCapture(e.pointerId);
    }
    setScrubPos(null);
  };

  const dismissSheet = () => {
    setSheetPanel("none");
    setSheetDragY(0);
    setSheetDragging(false);
    sheetDragStartY = null;
    sheetDragPointerId = null;
    setExpanded(false);
  };

  const handleSheetDragDown = (e: PointerEvent) => {
    if ((e.target as HTMLElement | null)?.closest("button")) return;
    sheetDragStartY = e.clientY;
    sheetDragPointerId = e.pointerId;
    setSheetDragging(true);
    (e.currentTarget as HTMLElement | null)?.setPointerCapture(e.pointerId);
  };

  const handleSheetDragMove = (e: PointerEvent) => {
    if (sheetDragStartY === null || e.pointerId !== sheetDragPointerId) return;
    const dy = Math.max(0, e.clientY - sheetDragStartY);
    setSheetDragY(dy);
  };

  const handleSheetDragEnd = (e: PointerEvent) => {
    if (sheetDragStartY === null || e.pointerId !== sheetDragPointerId) return;
    const dy = Math.max(0, e.clientY - sheetDragStartY);
    (e.currentTarget as HTMLElement | null)?.releasePointerCapture(e.pointerId);
    sheetDragStartY = null;
    sheetDragPointerId = null;
    setSheetDragging(false);
    if (dy > 96) {
      dismissSheet();
    } else {
      setSheetDragY(0);
    }
  };

  const togglePopover = (target: BarPopover) => {
    setPopover((cur) => (cur === target ? "none" : target));
  };

  return (
    <>
    <div class="now-playing-bar">
      <Show when={popover() !== "none"}>
        <div class="menu-scrim" onClick={() => setPopover("none")} />
      </Show>

      {/* Seek Track along top edge */}
      <div
        ref={seekEl}
        class="np-seek-hit"
        classList={{ "is-scrubbing": scrubPos() !== null }}
        onPointerDown={handlePointerDown}
        onPointerMove={(e) => {
          handlePointerMove(e);
          if (e.pointerType === "mouse" && duration() > 0) {
            const ratio = ratioFromEl(seekEl, e.clientX);
            setHoverSeek({ pct: ratio * 100, seconds: ratio * duration() });
          }
        }}
        onPointerLeave={() => setHoverSeek(null)}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
      >
        <Show when={!props.compact && (scrubPos() !== null || hoverSeek() !== null)}>
          {(() => {
            const pct = () => (scrubPos() !== null ? progressPct() : hoverSeek()!.pct);
            const secs = () => (scrubPos() !== null ? displayPos() : hoverSeek()!.seconds);
            return (
              <div
                class="np-bar-tooltip tabular-nums"
                style={{ left: `${Math.min(96, Math.max(4, pct()))}%` }}
              >
                {formatTimecode(secs())}
              </div>
            );
          })()}
        </Show>
        <div class="np-seek-rail">
          <Show when={duration() > 0 && props.state.chapters.length > 0}>
            <For each={props.state.chapters}>
              {(ch) => (
                <span
                  class="np-chapter-tick"
                  style={{ left: `${Math.min(100, (ch.startSeconds / duration()) * 100)}%` }}
                  title={ch.title}
                />
              )}
            </For>
          </Show>
          <div class="np-seek-fill" style={{ width: `${progressPct()}%` }} />
          <Show when={isBuffering()}>
            <span class="np-seek-shimmer" aria-hidden="true" />
          </Show>
          <div class="np-seek-thumb" style={{ left: `${progressPct()}%` }} />
        </div>
      </div>

      <div class="np-inner">
        {/* Left: Artwork & Episode Meta */}
        <button
          type="button"
          class="np-meta"
          onClick={() => {
            if (props.compact || window.matchMedia("(max-width: 600px)").matches) {
              setSheetPanel("none");
              setExpanded(true);
            } else {
              props.onOpenShow(props.state.show.feedUrl);
            }
          }}
          title={t("player.openShowTitle", { title: props.state.show.title })}
        >
          <div class="np-art">
            <Artwork
              src={props.state.episode.artworkUrl ?? props.state.show.artworkUrl}
              alt={props.state.show.title}
              eager
            />
          </div>
          <div class="np-copy">
            <div class="np-title">{props.state.episode.title}</div>
            <div class="np-sub">
              <span>{props.state.show.title}</span>
              <Show when={activeChapter()}>
                {(ch) => (
                  <>
                    <span class="meta-dot">·</span>
                    <span class="np-chapter-label">{ch().title}</span>
                  </>
                )}
              </Show>
              <Show when={props.state.error}>
                <span class="np-error">· {props.state.error}</span>
              </Show>
            </div>
          </div>
        </button>

        {/* Center: Transport Controls */}
        <div class="np-transport">
          <button
            type="button"
            class="icon-btn np-skip-btn"
            classList={{ "is-pulsing-back": skipPulse() === "back" }}
            title={t("player.skipBackTitle", { seconds: props.skipBackSeconds })}
            aria-label={t("player.skipBackAria", { seconds: props.skipBackSeconds })}
            onClick={(e) => {
              e.stopPropagation();
              triggerSkip("back");
            }}
          >
            <SkipBackIcon size={23} seconds={props.skipBackSeconds} />
          </button>

          <button
            type="button"
            class="np-play-btn"
            classList={{ "is-buffering": isBuffering() }}
            title={props.state.paused ? t("episode.play") : t("player.pause")}
            aria-label={props.state.paused ? t("episode.play") : t("player.pause")}
            onClick={(e) => {
              e.stopPropagation();
              props.onTogglePause();
            }}
          >
            {props.state.paused ? (
              <PlayIcon size={17} class="np-play-glyph" />
            ) : (
              <PauseIcon size={17} />
            )}
          </button>

          <button
            type="button"
            class="icon-btn np-skip-btn"
            classList={{ "is-pulsing-forward": skipPulse() === "forward" }}
            title={t("player.skipForwardTitle", { seconds: props.skipForwardSeconds })}
            aria-label={t("player.skipForwardAria", { seconds: props.skipForwardSeconds })}
            onClick={(e) => {
              e.stopPropagation();
              triggerSkip("forward");
            }}
          >
            <SkipForwardIcon size={23} seconds={props.skipForwardSeconds} />
          </button>

          <Show when={props.hasNextInQueue}>
            <button
              type="button"
              class="icon-btn np-next-btn"
              title={t("player.playNextInQueue")}
              aria-label={t("player.playNextInQueue")}
              onClick={(e) => {
                e.stopPropagation();
                props.onPlayNext();
              }}
            >
              <NextTrackIcon size={16} />
            </button>
          </Show>
        </div>

        {/* Right: Timecode, Chapters, Speed, Sleep Timer, Stop */}
        <div class="np-right">
          <div class="np-time tabular-nums">
            <span>{formatTimecode(displayPos())}</span>
            <span class="np-time-sep">/</span>
            <span>{duration() > 0 ? formatTimecode(duration()) : "--:--"}</span>
          </div>

          <Show when={props.state.chapters.length > 0}>
            <div class="np-popover-wrap">
              <button
                type="button"
                class="icon-btn"
                classList={{ "is-active": popover() === "chapters" }}
                title={t("episode.chapters")}
                aria-label={t("episode.chapters")}
                onClick={() => togglePopover("chapters")}
              >
                <ChaptersIcon size={15} />
              </button>
              <Show when={popover() === "chapters"}>
                <div class="np-popover np-popover-chapters" role="menu">
                  <div class="popover-section-label">{t("episode.chapters")}</div>
                  <div class="chapter-popover-list">
                    <For each={props.state.chapters}>
                      {(ch) => (
                        <button
                          type="button"
                          class="popover-item"
                          classList={{
                            "is-selected": activeChapter()?.startSeconds === ch.startSeconds,
                          }}
                          onClick={() => {
                            props.onSeek(ch.startSeconds);
                            setPopover("none");
                          }}
                        >
                          <span class="chapter-pop-title">{ch.title}</span>
                          <span class="chapter-pop-time tabular-nums">
                            {formatTimecode(ch.startSeconds)}
                          </span>
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
            </div>
          </Show>

          <div class="np-popover-wrap">
            <button
              type="button"
              class="pill-btn tabular-nums"
              classList={{
                "is-active": Math.abs(props.state.speed - 1.0) > 0.01 || popover() === "speed",
              }}
              title={t("player.playbackSpeed")}
              aria-label={t("player.playbackSpeed")}
              onClick={() => togglePopover("speed")}
            >
              {formatSpeed(props.state.speed)}
            </button>
            <Show when={popover() === "speed"}>
              <div class="np-popover np-popover-speed" role="menu">
                <div class="popover-section-label">{t("player.playbackSpeed")}</div>
                <div class="speed-grid">
                  <For each={SPEED_OPTIONS}>
                    {(s) => (
                      <button
                        type="button"
                        class="speed-chip tabular-nums"
                        classList={{ "is-selected": Math.abs(props.state.speed - s) < 0.01 }}
                        onClick={() => {
                          props.onSetSpeed(s);
                          setPopover("none");
                        }}
                      >
                        {formatSpeed(s)}
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </Show>
          </div>

          <div class="np-popover-wrap">
            <button
              type="button"
              class="icon-btn np-sleep-btn tabular-nums"
              classList={{
                "is-active": props.state.sleepTimer.kind !== "off" || popover() === "sleep",
              }}
              title={t("player.sleepTimer")}
              aria-label={t("player.sleepTimer")}
              onClick={() => togglePopover("sleep")}
            >
              <MoonIcon size={14} />
              <Show when={sleepLabel()}>
                <span class="np-sleep-badge">{sleepLabel()}</span>
              </Show>
            </button>
            <Show when={popover() === "sleep"}>
              <div class="np-popover np-popover-sleep" role="menu">
                <div class="popover-section-label">{t("player.sleepTimer")}</div>
                <For each={SLEEP_PRESET_VALUES}>
                  {(presetValue) => (
                    <button
                      type="button"
                      class="popover-item"
                      classList={{
                        "is-selected":
                          (presetValue === "off" && props.state.sleepTimer.kind === "off") ||
                          (presetValue === "endOfEpisode" &&
                            props.state.sleepTimer.kind === "endOfEpisode"),
                      }}
                      onClick={() => {
                        props.onSetSleepTimer(presetValue);
                        setPopover("none");
                      }}
                    >
                      <span>{sleepPresetLabel(presetValue)}</span>
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>

          <button
            type="button"
            class="icon-btn"
            title={t("player.stopPlayback")}
            aria-label={t("player.stopPlayback")}
            onClick={props.onStop}
          >
            <CloseIcon size={14} />
          </button>
        </div>
      </div>
    </div>

      {/* Mobile Full-Screen Expanded Podcast Player Sheet */}
      <Show when={expanded()}>
        <div class="np-sheet-backdrop" onClick={dismissSheet}>
          <div
            class="np-sheet"
            classList={{ "is-dragging": sheetDragging() }}
            style={{
              transform: sheetDragY() > 0 ? `translateY(${sheetDragY()}px)` : undefined,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              class="np-sheet-top"
              onPointerDown={handleSheetDragDown}
              onPointerMove={handleSheetDragMove}
              onPointerUp={handleSheetDragEnd}
              onPointerCancel={handleSheetDragEnd}
            >
              <div class="zs-sheet-handle" />
              <div class="np-sheet-head">
                <button
                  type="button"
                  class="np-sheet-icon-btn"
                  aria-label={t("player.minimize")}
                  onClick={dismissSheet}
                >
                  <ChevronDownIcon size={19} />
                </button>
                <div class="np-sheet-head-actions">
                  <button
                    type="button"
                    class="np-sheet-show-link"
                    onClick={() => {
                      dismissSheet();
                      props.onOpenShow(props.state.show.feedUrl);
                    }}
                  >
                    {t("player.openShow")}
                  </button>
                  <button
                    type="button"
                    class="np-sheet-icon-btn"
                    title={t("player.stopPlayback")}
                    aria-label={t("player.stopPlayback")}
                    onClick={() => {
                      dismissSheet();
                      props.onStop();
                    }}
                  >
                    <CloseIcon size={15} />
                  </button>
                </div>
              </div>
            </div>

            <div class="np-sheet-body">
              <div class="np-sheet-hero">
                <div class="np-sheet-art" classList={{ "is-paused": props.state.paused }}>
                  <Artwork
                    src={props.state.episode.artworkUrl ?? props.state.show.artworkUrl}
                    alt={props.state.show.title}
                    eager
                  />
                </div>

                <div class="np-sheet-copy">
                  <div class="np-sheet-title">{props.state.episode.title}</div>
                  <div class="np-sheet-sub">
                    <button
                      type="button"
                      class="np-sheet-show-btn"
                      onClick={() => {
                        dismissSheet();
                        props.onOpenShow(props.state.show.feedUrl);
                      }}
                    >
                      {props.state.show.title}
                    </button>
                    <Show when={activeChapter()}>
                      {(ch) => (
                        <>
                          <span class="meta-dot">·</span>
                          <span>{ch().title}</span>
                        </>
                      )}
                    </Show>
                  </div>
                  <Show when={props.state.error}>
                    <div class="np-sheet-error">{props.state.error}</div>
                  </Show>
                </div>
              </div>

              <div class="np-sheet-controls">
                <div class="np-sheet-scrub">
                  <div
                    ref={sheetSeekEl}
                    class="np-seek-hit is-sheet"
                    classList={{ "is-scrubbing": scrubPos() !== null }}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerCancel}
                  >
                    <Show when={scrubPos() !== null}>
                      <div
                        class="np-scrub-tooltip tabular-nums"
                        style={{ left: `${Math.min(90, Math.max(10, progressPct()))}%` }}
                      >
                        {formatTimecode(displayPos())}
                      </div>
                    </Show>
                    <div class="np-seek-rail">
                      <Show when={duration() > 0 && props.state.chapters.length > 0}>
                        <For each={props.state.chapters}>
                          {(ch) => (
                            <span
                              class="np-chapter-tick"
                              style={{
                                left: `${Math.min(100, (ch.startSeconds / duration()) * 100)}%`,
                              }}
                              title={ch.title}
                            />
                          )}
                        </For>
                      </Show>
                      <div class="np-seek-fill" style={{ width: `${progressPct()}%` }} />
                      <Show when={isBuffering()}>
                        <span class="np-seek-shimmer" aria-hidden="true" />
                      </Show>
                      <div class="np-seek-thumb" style={{ left: `${progressPct()}%` }} />
                    </div>
                  </div>
                  <div class="np-sheet-times tabular-nums">
                    <span>{formatTimecode(displayPos())}</span>
                    <button
                      type="button"
                      class="np-sheet-time-toggle tabular-nums"
                      onClick={() => setShowRemaining((v) => !v)}
                    >
                      {duration() > 0
                        ? showRemaining()
                          ? `-${formatTimecode(Math.max(0, duration() - displayPos()))}`
                          : formatTimecode(duration())
                        : "--:--"}
                    </button>
                  </div>
                </div>

                <div class="np-sheet-transport">
                  <button
                    type="button"
                    class="icon-btn np-skip-btn is-sheet"
                    classList={{ "is-pulsing-back": skipPulse() === "back" }}
                    aria-label={t("player.skipBackAria", { seconds: props.skipBackSeconds })}
                    onClick={() => triggerSkip("back")}
                  >
                    <SkipBackIcon size={34} seconds={props.skipBackSeconds} />
                  </button>
                  <button
                    type="button"
                    class="np-play-btn is-large"
                    classList={{ "is-buffering": isBuffering() }}
                    aria-label={props.state.paused ? t("episode.play") : t("player.pause")}
                    onClick={props.onTogglePause}
                  >
                    {props.state.paused ? (
                      <PlayIcon size={28} class="np-play-glyph" />
                    ) : (
                      <PauseIcon size={28} />
                    )}
                  </button>
                  <button
                    type="button"
                    class="icon-btn np-skip-btn is-sheet"
                    classList={{ "is-pulsing-forward": skipPulse() === "forward" }}
                    aria-label={t("player.skipForwardAria", { seconds: props.skipForwardSeconds })}
                    onClick={() => triggerSkip("forward")}
                  >
                    <SkipForwardIcon size={34} seconds={props.skipForwardSeconds} />
                  </button>
                </div>

                <Show when={sheetPanel() === "speed"}>
                  <div class="np-sheet-panel">
                    <div class="np-sheet-panel-head">
                      <span>{t("player.playbackSpeed")}</span>
                      <button
                        type="button"
                        class="np-sheet-panel-close"
                        aria-label={t("common.close")}
                        onClick={() => setSheetPanel("none")}
                      >
                        <CloseIcon size={13} />
                      </button>
                    </div>
                    <div class="speed-grid">
                      <For each={SPEED_OPTIONS}>
                        {(s) => (
                          <button
                            type="button"
                            class="speed-chip tabular-nums"
                            classList={{ "is-selected": Math.abs(props.state.speed - s) < 0.01 }}
                            onClick={() => {
                              props.onSetSpeed(s);
                              setSheetPanel("none");
                            }}
                          >
                            {formatSpeed(s)}
                          </button>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>

                <Show when={sheetPanel() === "sleep"}>
                  <div class="np-sheet-panel">
                    <div class="np-sheet-panel-head">
                      <span>{t("player.sleepTimer")}</span>
                      <button
                        type="button"
                        class="np-sheet-panel-close"
                        aria-label={t("common.close")}
                        onClick={() => setSheetPanel("none")}
                      >
                        <CloseIcon size={13} />
                      </button>
                    </div>
                    <div class="np-sheet-sleep-grid">
                      <For each={SLEEP_PRESET_VALUES}>
                        {(presetValue) => (
                          <button
                            type="button"
                            class="speed-chip"
                            classList={{
                              "is-wide": presetValue === "endOfEpisode",
                              "is-selected":
                                (presetValue === "off" && props.state.sleepTimer.kind === "off") ||
                                (presetValue === "endOfEpisode" &&
                                  props.state.sleepTimer.kind === "endOfEpisode"),
                            }}
                            onClick={() => {
                              props.onSetSleepTimer(presetValue);
                              setSheetPanel("none");
                            }}
                          >
                            {sleepPresetLabel(presetValue)}
                          </button>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>

                <Show when={sheetPanel() === "chapters" && props.state.chapters.length > 0}>
                  <div class="np-sheet-panel">
                    <div class="np-sheet-panel-head">
                      <span>{t("episode.chapters")}</span>
                      <button
                        type="button"
                        class="np-sheet-panel-close"
                        aria-label={t("common.close")}
                        onClick={() => setSheetPanel("none")}
                      >
                        <CloseIcon size={13} />
                      </button>
                    </div>
                    <div class="np-sheet-chapters">
                      <For each={props.state.chapters}>
                        {(ch) => (
                          <button
                            type="button"
                            class="popover-item"
                            classList={{
                              "is-selected": activeChapter()?.startSeconds === ch.startSeconds,
                            }}
                            onClick={() => {
                              props.onSeek(ch.startSeconds);
                              setSheetPanel("none");
                            }}
                          >
                            <span class="chapter-pop-title">{ch.title}</span>
                            <span class="chapter-pop-time tabular-nums">
                              {formatTimecode(ch.startSeconds)}
                            </span>
                          </button>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>

                <Show when={sheetPanel() === "notes" && props.state.episode.showNotesHtml}>
                  <div class="np-sheet-panel">
                    <div class="np-sheet-panel-head">
                      <span>{t("episode.showNotes")}</span>
                      <button
                        type="button"
                        class="np-sheet-panel-close"
                        aria-label={t("common.close")}
                        onClick={() => setSheetPanel("none")}
                      >
                        <CloseIcon size={13} />
                      </button>
                    </div>
                    <div class="np-sheet-notes">
                      {/* Show notes are strictly allowlist-sanitized in `sanitizeShowNotesHtml` */}
                      <div
                        class="shownotes-prose"
                        innerHTML={props.state.episode.showNotesHtml}
                      />
                    </div>
                  </div>
                </Show>

                <div class="np-sheet-dock">
                  <button
                    type="button"
                    class="np-dock-btn tabular-nums"
                    classList={{
                      "is-open": sheetPanel() === "speed",
                      "is-active": Math.abs(props.state.speed - 1.0) > 0.01,
                    }}
                    aria-label={t("player.playbackSpeed")}
                    onClick={() => setSheetPanel((cur) => (cur === "speed" ? "none" : "speed"))}
                  >
                    <span class="np-dock-val">{formatSpeed(props.state.speed)}</span>
                    <span class="np-dock-label">{t("player.speedShort")}</span>
                  </button>
                  <button
                    type="button"
                    class="np-dock-btn"
                    classList={{
                      "is-open": sheetPanel() === "sleep",
                      "is-active": props.state.sleepTimer.kind !== "off",
                    }}
                    aria-label={t("player.sleepTimer")}
                    onClick={() => setSheetPanel((cur) => (cur === "sleep" ? "none" : "sleep"))}
                  >
                    <span class="np-dock-icon">
                      <MoonIcon size={17} />
                    </span>
                    <span class="np-dock-label tabular-nums">
                      {sleepLabel() || t("player.sleepShort")}
                    </span>
                  </button>
                  <Show when={props.state.chapters.length > 0}>
                    <button
                      type="button"
                      class="np-dock-btn"
                      classList={{ "is-open": sheetPanel() === "chapters" }}
                      aria-label={t("episode.chapters")}
                      onClick={() =>
                        setSheetPanel((cur) => (cur === "chapters" ? "none" : "chapters"))
                      }
                    >
                      <span class="np-dock-icon">
                        <ChaptersIcon size={17} />
                      </span>
                      <span class="np-dock-label">{t("episode.chapters")}</span>
                    </button>
                  </Show>
                  <Show when={props.state.episode.showNotesHtml}>
                    <button
                      type="button"
                      class="np-dock-btn"
                      classList={{ "is-open": sheetPanel() === "notes" }}
                      aria-label={t("player.notes")}
                      onClick={() => setSheetPanel((cur) => (cur === "notes" ? "none" : "notes"))}
                    >
                      <span class="np-dock-icon">
                        <NotesIcon size={17} />
                      </span>
                      <span class="np-dock-label">{t("player.notes")}</span>
                    </button>
                  </Show>
                  <Show when={props.hasNextInQueue}>
                    <button
                      type="button"
                      class="np-dock-btn"
                      aria-label={t("player.playNextInQueue")}
                      onClick={props.onPlayNext}
                    >
                      <span class="np-dock-icon">
                        <NextTrackIcon size={17} />
                      </span>
                      <span class="np-dock-label">{t("player.next")}</span>
                    </button>
                  </Show>
                </div>
              </div>
            </div>
          </div>
        </div>
      </Show>
    </>
  );
}
