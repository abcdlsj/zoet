import {
  applyLanguagePreference,
  isLanguagePreference,
  type LanguagePreference,
} from "./i18n";
import type { UpscalePreset } from "./types";

export type SeekStepSeconds = 3 | 5 | 10;
export type MobileSeekStepSeconds = 10 | 15 | 30;
export type HudAutoHideMs = 1500 | 2000 | 3000 | 0;
export type DefaultSpeedOption = 1 | 1.25 | 1.5 | 2;
export type TempSpeedOption = 2 | 2.5 | 3;
export type MobileLaunchTarget = "hub" | "last" | string;

export const SEEK_STEP_OPTIONS: readonly SeekStepSeconds[] = [3, 5, 10];
export const MOBILE_SEEK_STEP_OPTIONS: readonly MobileSeekStepSeconds[] = [10, 15, 30];
export const HUD_AUTO_HIDE_OPTIONS: readonly HudAutoHideMs[] = [1500, 2000, 3000, 0];
export const DEFAULT_SPEED_OPTIONS: readonly DefaultSpeedOption[] = [1, 1.25, 1.5, 2];
export const TEMP_SPEED_OPTIONS: readonly TempSpeedOption[] = [2, 2.5, 3];
export const DEFAULT_UPSCALE_OPTIONS: readonly UpscalePreset[] = [
  "off",
  "animeClean",
  "animeDenoise",
  "cinemaSharp",
];
export const MIN_WINDOW_OPACITY = 35;
export const MAX_WINDOW_OPACITY = 100;
export const DEFAULT_WINDOW_OPACITY = 76;

export interface AppSettings {
  /** UI language preference (`"system"`, `"en"`, `"zh"`). */
  language: LanguagePreference;
  /** Browse / Settings / Plugin window background opacity percentage (`50`–`100`; `100` = solid). */
  windowOpacity: number;
  hudAutoHideMs: HudAutoHideMs;
  seekStepSeconds: SeekStepSeconds;
  defaultSpeed: DefaultSpeedOption;
  /** Temporary speed when holding Right Arrow > 250ms (docs/DESIGN.md §6.4). */
  tempFastForwardSpeed: TempSpeedOption;
  rememberRecent: boolean;
  defaultUpscale: UpscalePreset;
  /** Disabled by default so opening a video or stream never jumps/resizes the window. */
  autoFitWindow: boolean;
  /** iOS startup destination: `"hub"` (Plugin Hub), `"last"`, or a specific plugin ID. */
  mobileLaunchTarget: MobileLaunchTarget;
  /** iOS double-tap seek increment in seconds. */
  mobileSeekStepSeconds: MobileSeekStepSeconds;
  /** Automatically rotate to landscape when playing landscape video on iOS. */
  mobileAutoLandscape: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  language: "system",
  windowOpacity: DEFAULT_WINDOW_OPACITY,
  hudAutoHideMs: 2000,
  seekStepSeconds: 5,
  defaultSpeed: 1,
  tempFastForwardSpeed: 2,
  rememberRecent: true,
  defaultUpscale: "off",
  autoFitWindow: false,
  mobileLaunchTarget: "hub",
  mobileSeekStepSeconds: 10,
  mobileAutoLandscape: true,
};

export const SETTINGS_STORAGE_KEY = "zoet.settings.v1";
const WINDOW_OPACITY_SCHEMA_VERSION = 2;

function isSeekStep(v: unknown): v is SeekStepSeconds {
  return typeof v === "number" && (SEEK_STEP_OPTIONS as readonly number[]).includes(v);
}

function isMobileSeekStep(v: unknown): v is MobileSeekStepSeconds {
  return typeof v === "number" && (MOBILE_SEEK_STEP_OPTIONS as readonly number[]).includes(v);
}

function isHudAutoHide(v: unknown): v is HudAutoHideMs {
  return typeof v === "number" && (HUD_AUTO_HIDE_OPTIONS as readonly number[]).includes(v);
}

function isDefaultSpeed(v: unknown): v is DefaultSpeedOption {
  return typeof v === "number" && (DEFAULT_SPEED_OPTIONS as readonly number[]).includes(v);
}

function isTempSpeed(v: unknown): v is TempSpeedOption {
  return typeof v === "number" && (TEMP_SPEED_OPTIONS as readonly number[]).includes(v);
}

function isUpscalePreset(v: unknown): v is UpscalePreset {
  return typeof v === "string" && (DEFAULT_UPSCALE_OPTIONS as readonly string[]).includes(v);
}

export function normalizeWindowOpacity(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v)) {
    return DEFAULT_APP_SETTINGS.windowOpacity;
  }
  return Math.min(MAX_WINDOW_OPACITY, Math.max(MIN_WINDOW_OPACITY, Math.round(v)));
}

/** Applies the user's window opacity setting onto the document root CSS tokens. */
export function applyWindowOpacity(
  opacityPercent: number,
  root: HTMLElement | undefined = typeof document !== "undefined"
    ? document.documentElement
    : undefined,
): void {
  if (!root) return;
  const normalized = normalizeWindowOpacity(opacityPercent);
  root.style.setProperty("--window-opacity", String(normalized / 100));
  if (normalized >= MAX_WINDOW_OPACITY) {
    root.dataset.windowOpaque = "true";
  } else {
    delete root.dataset.windowOpaque;
  }
}

/** Validates and normalizes an untrusted partial settings object against defaults. */
export function normalizeAppSettings(raw: unknown): AppSettings {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_APP_SETTINGS };
  }
  const obj = raw as Record<string, unknown>;
  return {
    language: isLanguagePreference(obj.language) ? obj.language : DEFAULT_APP_SETTINGS.language,
    windowOpacity: normalizeWindowOpacity(obj.windowOpacity),
    hudAutoHideMs: isHudAutoHide(obj.hudAutoHideMs)
      ? obj.hudAutoHideMs
      : DEFAULT_APP_SETTINGS.hudAutoHideMs,
    seekStepSeconds: isSeekStep(obj.seekStepSeconds)
      ? obj.seekStepSeconds
      : DEFAULT_APP_SETTINGS.seekStepSeconds,
    defaultSpeed: isDefaultSpeed(obj.defaultSpeed)
      ? obj.defaultSpeed
      : DEFAULT_APP_SETTINGS.defaultSpeed,
    tempFastForwardSpeed: isTempSpeed(obj.tempFastForwardSpeed)
      ? obj.tempFastForwardSpeed
      : DEFAULT_APP_SETTINGS.tempFastForwardSpeed,
    rememberRecent:
      typeof obj.rememberRecent === "boolean"
        ? obj.rememberRecent
        : DEFAULT_APP_SETTINGS.rememberRecent,
    defaultUpscale: isUpscalePreset(obj.defaultUpscale)
      ? obj.defaultUpscale
      : DEFAULT_APP_SETTINGS.defaultUpscale,
    autoFitWindow:
      typeof obj.autoFitWindow === "boolean"
        ? obj.autoFitWindow
        : DEFAULT_APP_SETTINGS.autoFitWindow,
    mobileLaunchTarget:
      typeof obj.mobileLaunchTarget === "string" && obj.mobileLaunchTarget.trim().length > 0
        ? obj.mobileLaunchTarget.trim()
        : DEFAULT_APP_SETTINGS.mobileLaunchTarget,
    mobileSeekStepSeconds: isMobileSeekStep(obj.mobileSeekStepSeconds)
      ? obj.mobileSeekStepSeconds
      : DEFAULT_APP_SETTINGS.mobileSeekStepSeconds,
    mobileAutoLandscape:
      typeof obj.mobileAutoLandscape === "boolean"
        ? obj.mobileAutoLandscape
        : DEFAULT_APP_SETTINGS.mobileAutoLandscape,
  };
}

export function loadAppSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const normalized = normalizeAppSettings(parsed);
      // Earlier versions defaulted `windowOpacity` to 100 and persisted the full
      // settings object whenever any unrelated setting changed. Migrate legacy
      // unversioned `100` values once to the new translucent default while
      // preserving any subsequent explicit 100% choice.
      if (
        parsed &&
        typeof parsed === "object" &&
        parsed.windowOpacityVersion !== WINDOW_OPACITY_SCHEMA_VERSION &&
        normalized.windowOpacity >= MAX_WINDOW_OPACITY
      ) {
        const migrated: AppSettings = {
          ...normalized,
          windowOpacity: DEFAULT_WINDOW_OPACITY,
        };
        saveAppSettings(migrated);
        return migrated;
      }
      return normalized;
    }
    return { ...DEFAULT_APP_SETTINGS };
  } catch {
    return { ...DEFAULT_APP_SETTINGS };
  }
}

export { applyLanguagePreference };

export function saveAppSettings(settings: AppSettings): AppSettings {
  const normalized = normalizeAppSettings(settings);
  try {
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({
        ...normalized,
        windowOpacityVersion: WINDOW_OPACITY_SCHEMA_VERSION,
      }),
    );
  } catch {
    // Ignore storage errors in restricted environments.
  }
  return normalized;
}
