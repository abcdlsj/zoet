/**
 * Pure touch-gesture state machine for iOS Play Mode (`MobilePlayerHud`).
 * Kept DOM-free so every gesture branch is deterministically unit-testable.
 */

export type TouchZone = "left" | "center" | "right";
export type ActiveTouchGesture =
  | "none"
  | "pending"
  | "longPress"
  | "seek"
  | "brightness"
  | "volume"
  | "pinch";

export interface GestureConfig {
  edgeExclusionPx: number;
  dragThresholdPx: number;
  longPressMs: number;
  doubleTapWindowMs: number;
  doubleTapSeekChainMs: number;
}

export const DEFAULT_GESTURE_CONFIG: GestureConfig = {
  edgeExclusionPx: 24,
  dragThresholdPx: 14,
  longPressMs: 260,
  doubleTapWindowMs: 260,
  doubleTapSeekChainMs: 650,
};

export function classifyTouchZone(x: number, width: number): TouchZone {
  if (width <= 0) return "center";
  const ratio = x / width;
  if (ratio < 1 / 3) return "left";
  if (ratio > 2 / 3) return "right";
  return "center";
}

export function isNearScreenEdge(
  x: number,
  y: number,
  width: number,
  height: number,
  marginPx: number = DEFAULT_GESTURE_CONFIG.edgeExclusionPx,
): boolean {
  return x < marginPx || x > width - marginPx || y < marginPx || y > height - marginPx;
}

export function classifySwipeAxis(
  dx: number,
  dy: number,
  startX: number,
  width: number,
  thresholdPx: number = DEFAULT_GESTURE_CONFIG.dragThresholdPx,
): "none" | "seek" | "brightness" | "volume" {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX < thresholdPx && absY < thresholdPx) return "none";
  if (absX > absY * 1.15) return "seek";
  return startX < width * 0.5 ? "brightness" : "volume";
}

/**
 * Converts a horizontal drag distance (in CSS pixels) into a seek delta in seconds.
 * Scales smoothly with screen width (~90 seconds across a full screen swipe).
 */
export function computeSeekDeltaSeconds(dx: number, viewportWidth: number): number {
  const effectiveWidth = Math.max(240, viewportWidth);
  const secondsPerScreen = 90;
  return (dx / effectiveWidth) * secondsPerScreen;
}

/**
 * Converts a vertical drag distance (`dy < 0` means dragging up) into a normalized
 * `[0, 1]` delta for brightness or volume (full drag = 55% of viewport height).
 */
export function computeVerticalRatioDelta(dy: number, viewportHeight: number): number {
  const span = Math.max(180, viewportHeight * 0.55);
  return -dy / span;
}

/** Classifies a two-finger pinch scale ratio into Fit/Fill or no-op. */
export function classifyPinchScale(scale: number): "fill" | "fit" | null {
  if (scale >= 1.15) return "fill";
  if (scale <= 0.85) return "fit";
  return null;
}
