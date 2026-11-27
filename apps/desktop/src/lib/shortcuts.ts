/**
 * Core keyboard shortcut mapper and long-press speedup controller aligned with
 * mpv / IINA muscle memory (docs/DESIGN.md section 6.4 and ADR-004).
 */

export const LONG_PRESS_SPEED_MS = 250;
export const TEMP_FAST_FORWARD_SPEED = 2.0;

export type ShortcutAction =
  | { type: "togglePause" }
  | { type: "seekRelative"; delta: number }
  | { type: "seekPercent"; percent: number }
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
  | { type: "openUrl" }
  | { type: "openCommandPalette" }
  | { type: "openSettings" }
  | { type: "toggleAlwaysOnTop" }
  | { type: "skipIntro" }
  | { type: "toggleStats" }
  | { type: "screenshot" }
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

export function shouldIgnoreKeyTarget(tagName?: string | null, isContentEditable = false): boolean {
  if (isContentEditable) return true;
  if (!tagName) return false;
  const upper = tagName.toUpperCase();
  return upper === "INPUT" || upper === "TEXTAREA" || upper === "SELECT";
}

/**
 * Resolves a keydown event to a semantic player action.
 * Plain `ArrowRight` is handled by `LongPressSpeedController` so short taps seek +5s
 * while holds > 250ms engage temporary 2.0x playback.
 */
export function resolveShortcut(
  event: KeyEventLike,
  inPlayMode: boolean,
): ShortcutAction | null {
  const mod = event.metaKey || event.ctrlKey;
  const key = event.key;
  const lower = key.toLowerCase();

  if (mod && !event.altKey) {
    if (lower === "o") return { type: "openFile" };
    if (lower === "u") return { type: "openUrl" };
    if (lower === "k") return { type: "openCommandPalette" };
    if (key === ",") return { type: "openSettings" };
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

  if (!event.shiftKey && key >= "0" && key <= "9") {
    return { type: "seekPercent", percent: Number(key) * 10 };
  }

  switch (key) {
    case " ":
      return { type: "togglePause" };
    case "ArrowLeft":
      return { type: "seekRelative", delta: event.shiftKey ? -1 : -5 };
    case "ArrowRight":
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
    case "Tab":
      return { type: "skipIntro" };
    case "Escape":
      return { type: "escape" };
    case "F11":
      return { type: "toggleFullscreen" };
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
    case "i":
      // mpv binds `i`/`I` to its stats overlay; both toggle ours.
      return { type: "toggleStats" };
    case "s":
      return { type: "screenshot" };
    default:
      return null;
  }
}

export interface LongPressCallbacks {
  getCurrentSpeed: () => number;
  getTempSpeed?: () => number;
  onEnterTempSpeed: (tempSpeed: number) => void;
  onExitTempSpeed: (restoredSpeed: number) => void;
  onShortTapSeek: (deltaSeconds: number) => void;
}

/**
 * Pure controller distinguishing short Right-Arrow taps (+5s seek) from holds > 250ms
 * (temporary 2.0x–3.0x playback that restores the previous speed on key release).
 */
export class LongPressSpeedController {
  private held = false;
  private tempActive = false;
  private savedSpeed = 1.0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly callbacks: LongPressCallbacks,
    private readonly thresholdMs = LONG_PRESS_SPEED_MS,
    private readonly tempSpeed = TEMP_FAST_FORWARD_SPEED,
  ) {}

  handleKeyDown(event: KeyEventLike, inPlayMode: boolean): boolean {
    if (
      !inPlayMode ||
      event.key !== "ArrowRight" ||
      event.shiftKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey
    ) {
      return false;
    }

    if (this.held) {
      // Suppress OS auto-repeat events while holding the key down.
      return true;
    }

    this.held = true;
    this.tempActive = false;
    this.savedSpeed = this.callbacks.getCurrentSpeed();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.tempActive = true;
      const targetSpeed = this.callbacks.getTempSpeed?.() ?? this.tempSpeed;
      this.callbacks.onEnterTempSpeed(targetSpeed);
    }, this.thresholdMs);

    return true;
  }

  handleKeyUp(key: string, inPlayMode: boolean): boolean {
    if (key !== "ArrowRight" || !this.held) {
      return false;
    }

    this.held = false;
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }

    if (this.tempActive) {
      this.tempActive = false;
      this.callbacks.onExitTempSpeed(this.savedSpeed);
    } else if (inPlayMode) {
      this.callbacks.onShortTapSeek(5);
    }
    return true;
  }

  dispose(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.held = false;
    this.tempActive = false;
  }
}
