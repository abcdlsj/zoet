import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACTIVATION_CLICK_MS,
  classifyPlayWheel,
  createDragGuardState,
  dragGuardCancel,
  dragGuardPointerDown,
  dragGuardPointerMove,
  dragGuardPointerUp,
  isActivationClick,
} from "./dragGuard";
import {
  formatRemainingTime,
  formatSignedSeconds,
  formatSpeed,
  formatTimecode,
} from "./format";
import {
  createHudMachine,
  onHudIdleTimeout,
  onHudPointerMove,
  updateHudLocks,
} from "./hudStateMachine";
import {
  LONG_PRESS_SPEED_MS,
  LongPressSpeedController,
  resolveShortcut,
  shouldIgnoreKeyTarget,
  TEMP_FAST_FORWARD_SPEED,
} from "./shortcuts";

describe("format helpers", () => {
  it("formats timecodes with hours only when needed", () => {
    expect(formatTimecode(0)).toBe("00:00");
    expect(formatTimecode(65)).toBe("01:05");
    expect(formatTimecode(3661)).toBe("01:01:01");
    expect(formatRemainingTime(60, 180)).toBe("-02:00");
    expect(formatSpeed(1)).toBe("1.0x");
    expect(formatSpeed(1.25)).toBe("1.25x");
    expect(formatSignedSeconds(5)).toBe("+5s");
    expect(formatSignedSeconds(-0.1)).toBe("-0.1s");
  });
});

describe("HUD & cursor auto-hide state machine", () => {
  it("runs a complete immersive hide -> wake -> hover/pause/popover/scrub lock -> re-hide flow", () => {
    let m = createHudMachine(false);
    expect(m.state).toBe("visible");

    // Playing and idle for 2.0s hides HUD and cursor.
    m = onHudIdleTimeout(m);
    expect(m.state).toBe("hidden");

    // Micro-jitter <= 2px does not wake the HUD.
    m = onHudPointerMove(m, 200, 200).next;
    m = onHudIdleTimeout(m);
    const jitter = onHudPointerMove(m, 201, 201);
    expect(jitter.woke).toBe(false);
    expect(jitter.next.state).toBe("hidden");

    // Intentional pointer movement > 2px wakes HUD and schedules a new hide countdown.
    const wake = onHudPointerMove(m, 206, 200);
    expect(wake.woke).toBe(true);
    expect(wake.next.state).toBe("visible");
    expect(wake.shouldScheduleHide).toBe(true);
    m = wake.next;

    // Hovering chrome locks HUD and cancels hide timer.
    const hover = updateHudLocks(m, { hoveringChrome: true });
    expect(hover.next.state).toBe("locked");
    expect(hover.shouldCancelHide).toBe(true);
    expect(onHudIdleTimeout(hover.next).state).toBe("locked");
    m = hover.next;

    // Pausing while hovering keeps HUD locked even after pointer leaves chrome.
    m = updateHudLocks(m, { paused: true }).next;
    const leftWhilePaused = updateHudLocks(m, { hoveringChrome: false });
    expect(leftWhilePaused.next.state).toBe("locked");
    expect(leftWhilePaused.shouldScheduleHide).toBe(false);
    m = leftWhilePaused.next;

    // Resuming playback unlocks HUD and schedules hide timer.
    const resumed = updateHudLocks(m, { paused: false });
    expect(resumed.next.state).toBe("visible");
    expect(resumed.shouldScheduleHide).toBe(true);
    m = resumed.next;

    // Opening a popover or scrubbing keeps HUD locked until both end.
    m = updateHudLocks(m, { popoverOpen: true, scrubbing: true }).next;
    expect(m.state).toBe("locked");
    m = updateHudLocks(m, { popoverOpen: false }).next;
    expect(m.state).toBe("locked");
    const doneScrubbing = updateHudLocks(m, { scrubbing: false });
    expect(doneScrubbing.next.state).toBe("visible");
    expect(doneScrubbing.shouldScheduleHide).toBe(true);

    // Idle timeout hides HUD again.
    expect(onHudIdleTimeout(doneScrubbing.next).state).toBe("hidden");
  });

  it("ignores redundant no-op lock patches so 12 Hz progress updates never starve the hide timer", () => {
    const m = createHudMachine(false);
    expect(m.state).toBe("visible");

    const noopPause = updateHudLocks(m, { paused: false });
    expect(noopPause.next).toBe(m);
    expect(noopPause.shouldScheduleHide).toBe(false);
    expect(noopPause.shouldCancelHide).toBe(false);

    const noopHover = updateHudLocks(m, { hoveringChrome: false });
    expect(noopHover.next).toBe(m);
    expect(noopHover.shouldScheduleHide).toBe(false);
    expect(noopHover.shouldCancelHide).toBe(false);
  });
});

describe("anti-accidental-click drag guard", () => {
  it("starts native drag beyond 4px and suppresses accidental pause click on release", () => {
    let s = createDragGuardState();
    s = dragGuardPointerDown(s, 200, 200);

    const smallMove = dragGuardPointerMove(s, 202, 202);
    expect(smallMove.shouldStartNativeDrag).toBe(false);

    const dragMove = dragGuardPointerMove(smallMove.next, 206, 200);
    expect(dragMove.shouldStartNativeDrag).toBe(true);

    const release = dragGuardPointerUp(dragMove.next, 1000);
    expect(release.result).toBe("none");
  });

  it("discriminates double click within 220ms vs two separate single clicks", () => {
    let s = createDragGuardState();
    s = dragGuardPointerDown(s, 100, 100);
    const first = dragGuardPointerUp(s, 1000);
    expect(first.result).toBe("pending-single-click");

    s = dragGuardPointerDown(first.next, 101, 101);
    const second = dragGuardPointerUp(s, 1150);
    expect(second.result).toBe("double-click");

    // Slow follow-up click (> 220ms) starts a fresh single click.
    s = dragGuardPointerDown(second.next, 100, 100);
    const third = dragGuardPointerUp(s, 1600);
    expect(third.result).toBe("pending-single-click");
  });

  it("suppresses window-activation clicks without breaking subsequent clicks or double-clicks", () => {
    expect(isActivationClick(false, 500)).toBe(true);
    expect(isActivationClick(true, 0)).toBe(true);
    expect(isActivationClick(true, ACTIVATION_CLICK_MS - 1)).toBe(true);
    expect(isActivationClick(true, ACTIVATION_CLICK_MS)).toBe(false);
    expect(isActivationClick(true, Number.POSITIVE_INFINITY)).toBe(false);

    // Activation click neither toggles pause nor primes a double click.
    let s = createDragGuardState();
    s = dragGuardPointerDown(s, 120, 120, true);
    const activation = dragGuardPointerUp(s, 1000);
    expect(activation.result).toBe("none");
    expect(activation.next.lastClickAt).toBe(0);

    // Immediate real click after activation is a normal single click, not a double click.
    s = dragGuardPointerDown(activation.next, 120, 120, false);
    const followUp = dragGuardPointerUp(s, 1100);
    expect(followUp.result).toBe("pending-single-click");

    // Cancelling (e.g. pointercancel, window blur, or overlay click) prevents stray release clicks.
    s = dragGuardPointerDown(followUp.next, 100, 100, false);
    s = dragGuardCancel(s);
    expect(dragGuardPointerUp(s, 1150).result).toBe("none");
  });
});

describe("Play Mode wheel and gesture guard", () => {
  it("never alters volume or seeks on vertical/horizontal wheel and keeps panel scrolling contained", () => {
    // Bare canvas vertical or horizontal wheel is consumed (blocks overscroll / swipe nav, no volume or seek).
    expect(
      classifyPlayWheel({
        inPlayMode: true,
        insideScrollablePanel: false,
        popoverOpen: false,
        statsOpen: false,
        deltaX: 0,
        deltaY: -120,
      }),
    ).toBe("consume");
    expect(
      classifyPlayWheel({
        inPlayMode: true,
        insideScrollablePanel: false,
        popoverOpen: false,
        statsOpen: false,
        deltaX: 80,
        deltaY: 0,
      }),
    ).toBe("consume");

    // Inside popovers or stats panel, scrolling scrolls only the panel (never consumed by player).
    expect(
      classifyPlayWheel({
        inPlayMode: true,
        insideScrollablePanel: true,
        popoverOpen: true,
        statsOpen: false,
        deltaX: 0,
        deltaY: 60,
      }),
    ).toBe("allow-panel-scroll");
    expect(
      classifyPlayWheel({
        inPlayMode: true,
        insideScrollablePanel: true,
        popoverOpen: false,
        statsOpen: true,
        deltaX: 15,
        deltaY: 45,
      }),
    ).toBe("allow-panel-scroll");

    // Outside Play Mode, wheel passes through normally.
    expect(
      classifyPlayWheel({
        inPlayMode: false,
        insideScrollablePanel: false,
        popoverOpen: false,
        statsOpen: false,
        deltaX: 0,
        deltaY: 100,
      }),
    ).toBe("allow-panel-scroll");
  });
});

describe("shortcut dispatch and long-press speedup", () => {
  const base = {
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("maps core mpv/IINA playback shortcuts and ignores form input elements", () => {
    expect(shouldIgnoreKeyTarget("input")).toBe(true);
    expect(shouldIgnoreKeyTarget("TEXTAREA")).toBe(true);
    expect(shouldIgnoreKeyTarget("DIV", true)).toBe(true);
    expect(shouldIgnoreKeyTarget("DIV", false)).toBe(false);

    expect(resolveShortcut({ ...base, key: " " }, true)).toEqual({ type: "togglePause" });
    expect(resolveShortcut({ ...base, key: "ArrowLeft" }, true)).toEqual({
      type: "seekRelative",
      delta: -5,
    });
    expect(resolveShortcut({ ...base, key: "ArrowLeft", shiftKey: true }, true)).toEqual({
      type: "seekRelative",
      delta: -1,
    });
    expect(resolveShortcut({ ...base, key: "ArrowRight", shiftKey: true }, true)).toEqual({
      type: "seekRelative",
      delta: 1,
    });
    expect(resolveShortcut({ ...base, key: "ArrowRight" }, true)).toBeNull();
    expect(resolveShortcut({ ...base, key: "," }, true)).toEqual({ type: "frameBackStep" });
    expect(resolveShortcut({ ...base, key: "." }, true)).toEqual({ type: "frameStep" });
    expect(resolveShortcut({ ...base, key: "[" }, true)).toEqual({ type: "speedDelta", delta: -0.25 });
    expect(resolveShortcut({ ...base, key: "]" }, true)).toEqual({ type: "speedDelta", delta: 0.25 });
    expect(resolveShortcut({ ...base, key: "Backspace" }, true)).toEqual({ type: "resetSpeed" });
    expect(resolveShortcut({ ...base, key: "v" }, true)).toEqual({ type: "toggleSubVisibility" });
    expect(resolveShortcut({ ...base, key: "j" }, true)).toEqual({
      type: "cycleSubTrack",
      forward: true,
    });
    expect(resolveShortcut({ ...base, key: "J", shiftKey: true }, true)).toEqual({
      type: "cycleSubTrack",
      forward: false,
    });
    expect(resolveShortcut({ ...base, key: "f" }, true)).toEqual({ type: "toggleFullscreen" });
    expect(resolveShortcut({ ...base, key: "Tab" }, true)).toEqual({ type: "skipIntro" });
    expect(resolveShortcut({ ...base, key: "2", metaKey: true }, true)).toEqual({
      type: "scaleWindow",
      multiplier: 1.0,
    });
  });

  it("allows Cmd/Ctrl+O in Browse Mode while isolating Play-Mode-only keys", () => {
    expect(resolveShortcut({ ...base, key: "o", metaKey: true }, false)).toEqual({
      type: "openFile",
    });
    expect(resolveShortcut({ ...base, key: " " }, false)).toBeNull();
    expect(resolveShortcut({ ...base, key: "1", metaKey: true }, false)).toBeNull();
  });

  it("seeks +5s on short Right-Arrow tap and engages temporary 2.0x speed on hold > 250ms", () => {
    let currentSpeed = 1.25;
    const enterTemp = vi.fn((s: number) => {
      currentSpeed = s;
    });
    const exitTemp = vi.fn((s: number) => {
      currentSpeed = s;
    });
    const shortSeek = vi.fn();

    const ctrl = new LongPressSpeedController({
      getCurrentSpeed: () => currentSpeed,
      onEnterTempSpeed: enterTemp,
      onExitTempSpeed: exitTemp,
      onShortTapSeek: shortSeek,
    });

    // Short tap (< 250ms): seeks +5s without altering speed.
    expect(ctrl.handleKeyDown({ ...base, key: "ArrowRight" }, true)).toBe(true);
    vi.advanceTimersByTime(100);
    expect(ctrl.handleKeyUp("ArrowRight", true)).toBe(true);
    expect(shortSeek).toHaveBeenCalledWith(5);
    expect(enterTemp).not.toHaveBeenCalled();
    expect(currentSpeed).toBe(1.25);

    // Long press (> 250ms) with OS key repeats: engages 2.0x and restores 1.25x on release.
    expect(ctrl.handleKeyDown({ ...base, key: "ArrowRight" }, true)).toBe(true);
    vi.advanceTimersByTime(120);
    expect(ctrl.handleKeyDown({ ...base, key: "ArrowRight", repeat: true }, true)).toBe(true);
    vi.advanceTimersByTime(LONG_PRESS_SPEED_MS);
    expect(enterTemp).toHaveBeenCalledTimes(1);
    expect(enterTemp).toHaveBeenCalledWith(TEMP_FAST_FORWARD_SPEED);
    expect(currentSpeed).toBe(TEMP_FAST_FORWARD_SPEED);

    expect(ctrl.handleKeyUp("ArrowRight", true)).toBe(true);
    expect(exitTemp).toHaveBeenCalledWith(1.25);
    expect(currentSpeed).toBe(1.25);
    expect(shortSeek).toHaveBeenCalledTimes(1);
  });
});
