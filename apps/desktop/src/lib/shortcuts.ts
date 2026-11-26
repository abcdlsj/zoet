/**
 * Core keyboard shortcut mapper aligned with mpv / IINA muscle memory
 * (docs/DESIGN.md section 6.4 and ADR-004).
 */

export const LONG_PRESS_SPEED_MS = 250;
export const TEMP_FAST_FORWARD_SPEED = 2.0;

export type ShortcutAction =
  | { type: "togglePause" }
  | { type: "seekRelative"; delta: number }
  | { type: "frameStep" }
  | { type: "frameBackStep" }
  | { type: "volumeDelta"; delta: number }
  | { type: "toggleMute" }
  | { type: "speedDelta"; delta: number }
  | { type: "resetSpeed" }
  | { type: "toggleSubVisibility" }
  | { type: "cycleSubTrack"; forward: boolean }
  | { type: "cycleAudioTrack"; forward: boolean }
  | { type: "subDelayDelta"; delta: number }
  | { type: "toggleFullscreen" }
  | { type: "scaleWindow"; multiplier: number }
  | { type: "openFile" }
  | { type: "toggleAlwaysOnTop" }
  | { type: "escape" };

export interface KeyEventLike {
  key: string;
  code?: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat?: boolean;
}

/**
 * Resolves a keydown event to a semantic player action.
 * Note: `ArrowRight` without modifiers is handled by the long-press controller
 * (short tap = +5s seek, hold > 250ms = temporary 2.0x speed).
 */
export function resolveShortcut(
  event: KeyEventLike,
  inPlayMode: boolean,
): ShortcutAction | null {
  const mod = event.metaKey || event.ctrlKey;
  const key = event.key;
  const lower = key.toLowerCase();

  // Global shortcuts active in both Browse and Play modes.
  if (mod && !event.altKey) {
    if (lower === "o") return { type: "openFile" };
    if (lower === "p" && event.shiftKey) return { type: "toggleAlwaysOnTop" };
    if (inPlayMode) {
      if (key === "1") return { type: "scaleWindow", multiplier: 0.5 };
      if (key === "2") return { type: "scaleWindow", multiplier: 1.0 };
      if (key === "3") return { type: "scaleWindow", multiplier: 2.0 };
    }
    return null;
  }

  if (!inPlayMode || event.altKey) {
    return null;
  }

  switch (key) {
    case " ":
      return { type: "togglePause" };
    case "ArrowLeft":
      return { type: "seekRelative", delta: event.shiftKey ? -1 : -5 };
    case "ArrowRight":
      // Shift+Right always seeks +1s; plain ArrowRight is handled by long-press controller.
      return event.shiftKey ? { type: "seekRelative", delta: 1 } : null;
    case "ArrowUp":
      return { type: "volumeDelta", delta: 5 };
    case "ArrowDown":
      return { type: "volumeDelta", delta: -5 };
    case ",":
      return { type: "frameBackStep" };
    case ".":
      return { type: "frameStep" };
    case "[":
      return { type: "speedDelta", delta: -0.25 };
    case "]":
      return { type: "speedDelta", delta: 0.25 };
    case "Backspace":
      return { type: "resetSpeed" };
    case "Escape":
      return { type: "escape" };
    case "#":
      return { type: "cycleAudioTrack", forward: true };
    default:
      break;
  }

  switch (lower) {
    case "m":
      return { type: "toggleMute" };
    case "v":
      return { type: "toggleSubVisibility" };
    case "j":
      return { type: "cycleSubTrack", forward: !event.shiftKey };
    case "a":
      return { type: "cycleAudioTrack", forward: !event.shiftKey };
    case "z":
      return { type: "subDelayDelta", delta: -0.1 };
    case "x":
      return { type: "subDelayDelta", delta: 0.1 };
    case "f":
      return { type: "toggleFullscreen" };
    default:
      return null;
  }
}
