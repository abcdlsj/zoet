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
  /** True when pointer-down was the window-activation click and must not toggle pause. */
  suppressClick: boolean;
  lastClickAt: number;
}

export function createDragGuardState(): DragGuardState {
  return {
    active: false,
    startX: 0,
    startY: 0,
    dragged: false,
    suppressClick: false,
    lastClickAt: 0,
  };
}

export function dragGuardPointerDown(
  state: DragGuardState,
  x: number,
  y: number,
  suppressClick = false,
): DragGuardState {
  return {
    ...state,
    active: true,
    startX: x,
    startY: y,
    dragged: false,
    suppressClick,
  };
}

export function dragGuardCancel(state: DragGuardState): DragGuardState {
  return {
    ...state,
    active: false,
    dragged: false,
    suppressClick: false,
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
      next: { ...state, dragged: true, suppressClick: false },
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
      next: { ...state, active: false, dragged: false, suppressClick: false },
      result: "none",
    };
  }
  if (state.suppressClick) {
    // Forget the activation click so the next real click is not read as a double click.
    return {
      next: { ...state, active: false, dragged: false, suppressClick: false, lastClickAt: 0 },
      result: "none",
    };
  }

  const isDouble = state.lastClickAt > 0 && nowMs - state.lastClickAt <= DOUBLE_CLICK_WINDOW_MS;
  if (isDouble) {
    return {
      next: { ...state, active: false, dragged: false, suppressClick: false, lastClickAt: 0 },
      result: "double-click",
    };
  }

  return {
    next: { ...state, active: false, dragged: false, suppressClick: false, lastClickAt: nowMs },
    result: "pending-single-click",
  };
}

/** A click arriving this soon after the window gained focus is treated as the activation click. */
export const ACTIVATION_CLICK_MS = 150;

/**
 * Whether a pointer-down is the click that brought the window to the front. Such clicks only
 * focus the window and must not toggle pause or count toward a double click.
 */
export function isActivationClick(documentHasFocus: boolean, msSinceWindowFocus: number): boolean {
  return !documentHasFocus || msSinceWindowFocus < ACTIVATION_CLICK_MS;
}

/** Selector matching interactive Play Mode overlays that own their own pointer events. */
export const PLAY_CHROME_SELECTOR =
  ".top-bar, .osc-anchor, .osc-popover, .player-context-menu, .command-palette-backdrop, .url-modal-backdrop, .skip-intro-pill, .overload-banner, .stats-panel, button, input, [role='menu'], [role='dialog']";

/** Selector matching scrollable overlays in Play Mode where wheel events should scroll the panel. */
export const SCROLLABLE_PANEL_SELECTOR =
  ".osc-popover, .stats-panel, .player-context-menu, .command-palette-list";

export type PlayWheelDecision = "allow-panel-scroll" | "consume";

export interface PlayWheelContext {
  inPlayMode: boolean;
  insideScrollablePanel: boolean;
  popoverOpen: boolean;
  statsOpen: boolean;
  deltaX: number;
  deltaY: number;
}

/**
 * Play Mode wheel/trackpad policy (YouTube / IINA style):
 * - Vertical scrolling never adjusts volume (volume is set via slider, keys, or context menu).
 * - Horizontal swiping never seeks (prevents accidental trackpad seeks while reading overlays).
 * - Scrolling inside a popover or stats panel scrolls only that panel.
 * - Everywhere else on the play canvas, wheel events are consumed to block WebKit overscroll
 *   and history-swipe gestures.
 */
export function classifyPlayWheel(ctx: PlayWheelContext): PlayWheelDecision {
  if (!ctx.inPlayMode) return "allow-panel-scroll";
  if (ctx.insideScrollablePanel) return "allow-panel-scroll";
  return "consume";
}
