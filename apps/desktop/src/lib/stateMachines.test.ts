import { describe, expect, it } from "vitest";
import {
  createDragGuardState,
  dragGuardPointerDown,
  dragGuardPointerMove,
  dragGuardPointerUp,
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
import { resolveShortcut } from "./shortcuts";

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

describe("HUD auto-hide state machine", () => {
  it("hides after idle timeout when playing and unlocked", () => {
    let m = createHudMachine(false);
    expect(m.state).toBe("visible");
    m = onHudIdleTimeout(m);
    expect(m.state).toBe("hidden");
  });

  it("ignores sub-threshold 2px jitter and wakes when pointer moves > 2px", () => {
    let m = createHudMachine(false);
    m = onHudPointerMove(m, 100, 100).next;
    m = onHudIdleTimeout(m);
    expect(m.state).toBe("hidden");

    const jitter = onHudPointerMove(m, 101, 101);
    expect(jitter.woke).toBe(false);
    expect(jitter.next.state).toBe("hidden");

    const wake = onHudPointerMove(m, 105, 100);
    expect(wake.woke).toBe(true);
    expect(wake.next.state).toBe("visible");
    expect(wake.shouldScheduleHide).toBe(true);
  });

  it("stays locked while paused or hovering chrome", () => {
    let m = createHudMachine(false);
    const locked = updateHudLocks(m, { hoveringChrome: true });
    expect(locked.next.state).toBe("locked");
    expect(locked.shouldCancelHide).toBe(true);

    // Timeout while locked never hides HUD.
    expect(onHudIdleTimeout(locked.next).state).toBe("locked");

    const unlocked = updateHudLocks(locked.next, { hoveringChrome: false });
    expect(unlocked.next.state).toBe("visible");
    expect(unlocked.shouldScheduleHide).toBe(true);
  });
});

describe("anti-accidental-click drag guard", () => {
  it("starts native drag beyond 4px and suppresses click on release", () => {
    let s = createDragGuardState();
    s = dragGuardPointerDown(s, 200, 200);

    const smallMove = dragGuardPointerMove(s, 202, 202);
    expect(smallMove.shouldStartNativeDrag).toBe(false);

    const dragMove = dragGuardPointerMove(smallMove.next, 206, 200);
    expect(dragMove.shouldStartNativeDrag).toBe(true);

    const release = dragGuardPointerUp(dragMove.next, 1000);
    expect(release.result).toBe("none");
  });

  it("discriminates single click vs double click within 220ms", () => {
    let s = createDragGuardState();
    s = dragGuardPointerDown(s, 100, 100);
    const first = dragGuardPointerUp(s, 1000);
    expect(first.result).toBe("pending-single-click");

    s = dragGuardPointerDown(first.next, 101, 101);
    const second = dragGuardPointerUp(s, 1150);
    expect(second.result).toBe("double-click");
  });
});

describe("shortcut resolver", () => {
  const base = {
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
  };

  it("maps core mpv/IINA playback shortcuts in Play Mode", () => {
    expect(resolveShortcut({ ...base, key: " " }, true)).toEqual({ type: "togglePause" });
    expect(resolveShortcut({ ...base, key: "," }, true)).toEqual({ type: "frameBackStep" });
    expect(resolveShortcut({ ...base, key: "." }, true)).toEqual({ type: "frameStep" });
    expect(resolveShortcut({ ...base, key: "[" }, true)).toEqual({ type: "speedDelta", delta: -0.25 });
    expect(resolveShortcut({ ...base, key: "]" }, true)).toEqual({ type: "speedDelta", delta: 0.25 });
    expect(resolveShortcut({ ...base, key: "v" }, true)).toEqual({ type: "toggleSubVisibility" });
    expect(resolveShortcut({ ...base, key: "j" }, true)).toEqual({ type: "cycleSubTrack", forward: true });
    expect(resolveShortcut({ ...base, key: "J", shiftKey: true }, true)).toEqual({
      type: "cycleSubTrack",
      forward: false,
    });
    expect(resolveShortcut({ ...base, key: "f" }, true)).toEqual({ type: "toggleFullscreen" });
    expect(resolveShortcut({ ...base, key: "2", metaKey: true }, true)).toEqual({
      type: "scaleWindow",
      multiplier: 1.0,
    });
  });

  it("allows Cmd/Ctrl+O in Browse Mode while ignoring playback-only keys", () => {
    expect(resolveShortcut({ ...base, key: "o", metaKey: true }, false)).toEqual({
      type: "openFile",
    });
    expect(resolveShortcut({ ...base, key: " " }, false)).toBeNull();
  });
});
