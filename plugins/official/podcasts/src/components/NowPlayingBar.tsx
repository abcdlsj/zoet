import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { formatSpeed, formatTimecode } from "../lib/format.ts";
import type { NowPlayingState } from "../state/playbackController.ts";
import { Artwork } from "./Artwork.tsx";
import {
  ChaptersIcon,
  CloseIcon,
  MoonIcon,
  NextTrackIcon,
  PauseIcon,
  PlayIcon,
  SkipBackIcon,
  SkipForwardIcon,
} from "./Icons.tsx";

const SPEED_OPTIONS = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0];
const SLEEP_PRESETS: Array<{ label: string; value: "off" | "endOfEpisode" | number }> = [
  { label: "Off", value: "off" },
  { label: "5 min", value: 5 },
  { label: "10 min", value: 10 },
  { label: "15 min", value: 15 },
  { label: "30 min", value: 30 },
  { label: "45 min", value: 45 },
  { label: "60 min", value: 60 },
  { label: "End of Episode", value: "endOfEpisode" },
];

type BarPopover = "none" | "speed" | "sleep" | "chapters";

interface NowPlayingBarProps {
  state: NowPlayingState;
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
  const [nowTick, setNowTick] = createSignal(Date.now());
  const [scrubPos, setScrubPos] = createSignal<number | null>(null);
  let seekEl: HTMLDivElement | undefined;
  let sheetSeekEl: HTMLDivElement | undefined;

  onMount(() => {
    const id = setInterval(() => setNowTick(Date.now()), 1000);
    onCleanup(() => clearInterval(id));
  });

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
    if (timer.kind === "endOfEpisode") return "End";
    const remainingSec = Math.max(0, Math.ceil((timer.endsAt - nowTick()) / 1000));
    const mins = Math.ceil(remainingSec / 60);
    return `${mins}m`;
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
    targetEl.setPointerCapture(e.pointerId);
    const target = ratioFromEl(targetEl, e.clientX) * duration();
    setScrubPos(target);
    props.onSeek(target);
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

  const togglePopover = (target: BarPopover) => {
    setPopover((cur) => (cur === target ? "none" : target));
  };

  return (
    <div class="now-playing-bar">
      <Show when={popover() !== "none"}>
        <div class="menu-scrim" onClick={() => setPopover("none")} />
      </Show>

      {/* Seek Track along top edge */}
      <div
        ref={seekEl}
        class="np-seek-hit"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
      >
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
          <div class="np-seek-thumb" style={{ left: `${progressPct()}%` }} />
        </div>
      </div>

      <div class="np-inner">
        {/* Left: Artwork & Episode Meta */}
        <button
          type="button"
          class="np-meta"
          onClick={() => {
            if (window.matchMedia("(max-width: 600px)").matches) {
              setExpanded(true);
            } else {
              props.onOpenShow(props.state.show.feedUrl);
            }
          }}
          title={`Open ${props.state.show.title}`}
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
            class="icon-btn np-skip-btn tabular-nums"
            title={`Skip Back ${props.skipBackSeconds}s`}
            aria-label={`Skip back ${props.skipBackSeconds} seconds`}
            onClick={props.onSkipBack}
          >
            <SkipBackIcon size={16} />
            <span class="np-skip-num">{props.skipBackSeconds}</span>
          </button>

          <button
            type="button"
            class="np-play-btn"
            title={props.state.paused ? "Play" : "Pause"}
            aria-label={props.state.paused ? "Play" : "Pause"}
            onClick={props.onTogglePause}
          >
            {props.state.paused ? <PlayIcon size={17} /> : <PauseIcon size={17} />}
          </button>

          <button
            type="button"
            class="icon-btn np-skip-btn tabular-nums"
            title={`Skip Forward ${props.skipForwardSeconds}s`}
            aria-label={`Skip forward ${props.skipForwardSeconds} seconds`}
            onClick={props.onSkipForward}
          >
            <SkipForwardIcon size={16} />
            <span class="np-skip-num">{props.skipForwardSeconds}</span>
          </button>

          <Show when={props.hasNextInQueue}>
            <button
              type="button"
              class="icon-btn"
              title="Play Next in Queue"
              aria-label="Play next in queue"
              onClick={props.onPlayNext}
            >
              <NextTrackIcon size={15} />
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
                title="Chapters"
                aria-label="Chapters"
                onClick={() => togglePopover("chapters")}
              >
                <ChaptersIcon size={15} />
              </button>
              <Show when={popover() === "chapters"}>
                <div class="np-popover np-popover-chapters" role="menu">
                  <div class="popover-section-label">Chapters</div>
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
              title="Playback Speed"
              onClick={() => togglePopover("speed")}
            >
              {formatSpeed(props.state.speed)}
            </button>
            <Show when={popover() === "speed"}>
              <div class="np-popover np-popover-speed" role="menu">
                <div class="popover-section-label">Playback Speed</div>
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
              title="Sleep Timer"
              aria-label="Sleep Timer"
              onClick={() => togglePopover("sleep")}
            >
              <MoonIcon size={14} />
              <Show when={sleepLabel()}>
                <span class="np-sleep-badge">{sleepLabel()}</span>
              </Show>
            </button>
            <Show when={popover() === "sleep"}>
              <div class="np-popover np-popover-sleep" role="menu">
                <div class="popover-section-label">Sleep Timer</div>
                <For each={SLEEP_PRESETS}>
                  {(preset) => (
                    <button
                      type="button"
                      class="popover-item"
                      classList={{
                        "is-selected":
                          (preset.value === "off" && props.state.sleepTimer.kind === "off") ||
                          (preset.value === "endOfEpisode" &&
                            props.state.sleepTimer.kind === "endOfEpisode"),
                      }}
                      onClick={() => {
                        props.onSetSleepTimer(preset.value);
                        setPopover("none");
                      }}
                    >
                      <span>{preset.label}</span>
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>

          <button
            type="button"
            class="icon-btn"
            title="Stop Playback"
            aria-label="Stop playback"
            onClick={props.onStop}
          >
            <CloseIcon size={14} />
          </button>
        </div>
      </div>

      {/* Mobile Full-Screen Expanded Podcast Player Sheet */}
      <Show when={expanded()}>
        <div class="np-sheet-backdrop" onClick={() => setExpanded(false)}>
          <div class="np-sheet" onClick={(e) => e.stopPropagation()}>
            <div class="np-sheet-head">
              <button
                type="button"
                class="np-sheet-dismiss"
                onClick={() => setExpanded(false)}
              >
                Done
              </button>
              <button
                type="button"
                class="np-sheet-show-link"
                onClick={() => {
                  setExpanded(false);
                  props.onOpenShow(props.state.show.feedUrl);
                }}
              >
                Open Show
              </button>
            </div>

            <div class="np-sheet-art">
              <Artwork
                src={props.state.episode.artworkUrl ?? props.state.show.artworkUrl}
                alt={props.state.show.title}
                eager
              />
            </div>

            <div class="np-sheet-copy">
              <div class="np-sheet-title">{props.state.episode.title}</div>
              <div class="np-sheet-sub">{props.state.show.title}</div>
            </div>

            <div class="np-sheet-scrub">
              <div
                ref={sheetSeekEl}
                class="np-seek-hit is-sheet"
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
              >
                <div class="np-seek-rail">
                  <div class="np-seek-fill" style={{ width: `${progressPct()}%` }} />
                  <div class="np-seek-thumb" style={{ left: `${progressPct()}%` }} />
                </div>
              </div>
              <div class="np-sheet-times tabular-nums">
                <span>{formatTimecode(displayPos())}</span>
                <span>{duration() > 0 ? formatTimecode(duration()) : "--:--"}</span>
              </div>
            </div>

            <div class="np-sheet-transport">
              <button
                type="button"
                class="icon-btn np-skip-btn tabular-nums"
                onClick={props.onSkipBack}
              >
                <SkipBackIcon size={22} />
                <span class="np-skip-num">{props.skipBackSeconds}</span>
              </button>
              <button
                type="button"
                class="np-play-btn is-large"
                onClick={props.onTogglePause}
              >
                {props.state.paused ? <PlayIcon size={26} /> : <PauseIcon size={26} />}
              </button>
              <button
                type="button"
                class="icon-btn np-skip-btn tabular-nums"
                onClick={props.onSkipForward}
              >
                <SkipForwardIcon size={22} />
                <span class="np-skip-num">{props.skipForwardSeconds}</span>
              </button>
            </div>

            <div class="np-sheet-tools">
              <button
                type="button"
                class="pill-btn tabular-nums"
                onClick={() => {
                  const idx = SPEED_OPTIONS.findIndex((s) => Math.abs(s - props.state.speed) < 0.01);
                  const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
                  props.onSetSpeed(next);
                }}
              >
                {formatSpeed(props.state.speed)}
              </button>
              <button
                type="button"
                class="pill-btn"
                onClick={() =>
                  props.onSetSleepTimer(props.state.sleepTimer.kind === "off" ? 30 : "off")
                }
              >
                <MoonIcon size={14} />
                <span>{sleepLabel() || "Sleep"}</span>
              </button>
              <Show when={props.hasNextInQueue}>
                <button type="button" class="pill-btn" onClick={props.onPlayNext}>
                  <NextTrackIcon size={14} />
                  <span>Next</span>
                </button>
              </Show>
              <button
                type="button"
                class="pill-btn"
                onClick={() => {
                  setExpanded(false);
                  props.onStop();
                }}
              >
                <CloseIcon size={14} />
                <span>Stop</span>
              </button>
            </div>
          </div>
        </div>
      </Show>
    </div>
  );
}
