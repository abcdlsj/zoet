/**
 * HUD & cursor auto-hide state machine (docs/DESIGN.md section 6.4).
 *
 * States:
 * - "hidden": Immersive playback; HUD and cursor fade out after 2.0s of pointer stillness.
 * - "visible": Interactive wake; pointer moved > 2px or user interacted with the canvas.
 * - "locked": Paused, pointer hovering HUD/popover, or actively scrubbing/dragging OSC.
 */

export type HudVisibilityState = "hidden" | "visible" | "locked";

export const HUD_IDLE_HIDE_MS = 2000;
export const HUD_POINTER_WAKE_PX = 2;

export interface HudLockFlags {
  paused: boolean;
  hoveringChrome: boolean;
  popoverOpen: boolean;
  scrubbing: boolean;
  draggingOsc: boolean;
}

export interface HudMachineSnapshot {
  state: HudVisibilityState;
  locks: HudLockFlags;
  lastPointerX: number | null;
  lastPointerY: number | null;
}

export function isHudLocked(locks: HudLockFlags): boolean {
  return (
    locks.paused ||
    locks.hoveringChrome ||
    locks.popoverOpen ||
    locks.scrubbing ||
    locks.draggingOsc
  );
}

export function createHudMachine(paused = false): HudMachineSnapshot {
  const locks: HudLockFlags = {
    paused,
    hoveringChrome: false,
    popoverOpen: false,
    scrubbing: false,
    draggingOsc: false,
  };
  return {
    state: isHudLocked(locks) ? "locked" : "visible",
    locks,
    lastPointerX: null,
    lastPointerY: null,
  };
}

export function updateHudLocks(
  snap: HudMachineSnapshot,
  patch: Partial<HudLockFlags>,
): { next: HudMachineSnapshot; shouldScheduleHide: boolean; shouldCancelHide: boolean } {
  const locks: HudLockFlags = { ...snap.locks, ...patch };
  const unchanged =
    locks.paused === snap.locks.paused &&
    locks.hoveringChrome === snap.locks.hoveringChrome &&
    locks.popoverOpen === snap.locks.popoverOpen &&
    locks.scrubbing === snap.locks.scrubbing &&
    locks.draggingOsc === snap.locks.draggingOsc;
  if (unchanged) {
    return {
      next: snap,
      shouldScheduleHide: false,
      shouldCancelHide: false,
    };
  }

  const locked = isHudLocked(locks);

  if (locked) {
    return {
      next: { ...snap, locks, state: "locked" },
      shouldScheduleHide: false,
      shouldCancelHide: true,
    };
  }

  // Unlocked: remain visible and start/restart the auto-hide timer.
  const nextState: HudVisibilityState = snap.state === "hidden" ? "hidden" : "visible";
  return {
    next: { ...snap, locks, state: nextState },
    shouldScheduleHide: nextState === "visible",
    shouldCancelHide: false,
  };
}

export function onHudPointerMove(
  snap: HudMachineSnapshot,
  x: number,
  y: number,
): { next: HudMachineSnapshot; woke: boolean; shouldScheduleHide: boolean } {
  const movedEnough =
    snap.lastPointerX === null ||
    snap.lastPointerY === null ||
    Math.hypot(x - snap.lastPointerX, y - snap.lastPointerY) > HUD_POINTER_WAKE_PX;

  if (!movedEnough) {
    return { next: snap, woke: false, shouldScheduleHide: false };
  }

  const locked = isHudLocked(snap.locks);
  const nextState: HudVisibilityState = locked ? "locked" : "visible";
  return {
    next: {
      ...snap,
      state: nextState,
      lastPointerX: x,
      lastPointerY: y,
    },
    woke: snap.state === "hidden",
    shouldScheduleHide: !locked,
  };
}

export function onHudIdleTimeout(snap: HudMachineSnapshot): HudMachineSnapshot {
  if (isHudLocked(snap.locks)) {
    return { ...snap, state: "locked" };
  }
  return { ...snap, state: "hidden" };
}
