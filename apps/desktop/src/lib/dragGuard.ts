/**
 * Anti-accidental-click window drag state machine (docs/DESIGN.md section 6.4).
 *
 * Pressing on any non-control video area and moving more than 4px immediately hands off
 * to native OS window dragging and suppresses click/double-click on release.
 * Releasing with <= 4px displacement cleanly discriminates single vs double click.
 */

export const DRAG_THRESHOLD_PX = 4;
export const DOUBLE_CLICK_WINDOW_MS = 220;

export interface DragGuardState {
  active: boolean;
  startX: number;
  startY: number;
  dragged: boolean;
  lastClickAt: number;
}

export function createDragGuardState(): DragGuardState {
  return {
    active: false,
    startX: 0,
    startY: 0,
    dragged: false,
    lastClickAt: 0,
  };
}

export function dragGuardPointerDown(
  state: DragGuardState,
  x: number,
  y: number,
): DragGuardState {
  return {
    ...state,
    active: true,
    startX: x,
    startY: y,
    dragged: false,
  };
}

export function dragGuardPointerMove(
  state: DragGuardState,
  x: number,
  y: number,
): { next: DragGuardState; shouldStartNativeDrag: boolean } {
  if (!state.active || state.dragged) {
    return { next: state, shouldStartNativeDrag: false };
  }
  const distance = Math.hypot(x - state.startX, y - state.startY);
  if (distance > DRAG_THRESHOLD_PX) {
    return {
      next: { ...state, dragged: true },
      shouldStartNativeDrag: true,
    };
  }
  return { next: state, shouldStartNativeDrag: false };
}

export type DragGuardReleaseResult = "none" | "pending-single-click" | "double-click";

export function dragGuardPointerUp(
  state: DragGuardState,
  nowMs: number,
): { next: DragGuardState; result: DragGuardReleaseResult } {
  if (!state.active) {
    return { next: state, result: "none" };
  }
  if (state.dragged) {
    return {
      next: { ...state, active: false, dragged: false },
      result: "none",
    };
  }

  const isDouble = state.lastClickAt > 0 && nowMs - state.lastClickAt <= DOUBLE_CLICK_WINDOW_MS;
  if (isDouble) {
    return {
      next: { ...state, active: false, dragged: false, lastClickAt: 0 },
      result: "double-click",
    };
  }

  return {
    next: { ...state, active: false, dragged: false, lastClickAt: nowMs },
    result: "pending-single-click",
  };
}
