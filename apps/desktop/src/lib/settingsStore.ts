import { isThemePreference, loadThemePreference, saveThemePreference, type ThemePreference } from "./themePreference";
import type { UpscalePreset } from "./types";

export type SeekStepSeconds = 3 | 5 | 10;
export type HudAutoHideMs = 1500 | 2000 | 3000 | 0;
export type DefaultSpeedOption = 1 | 1.25 | 1.5 | 2;

export const SEEK_STEP_OPTIONS: readonly SeekStepSeconds[] = [3, 5, 10];
export const HUD_AUTO_HIDE_OPTIONS: readonly HudAutoHideMs[] = [1500, 2000, 3000, 0];
export const DEFAULT_SPEED_OPTIONS: readonly DefaultSpeedOption[] = [1, 1.25, 1.5, 2];
export const DEFAULT_UPSCALE_OPTIONS: readonly UpscalePreset[] = [
  "off",
  "animeClean",
  "animeDenoise",
  "cinemaSharp",
];

export interface AppSettings {
  theme: ThemePreference;
  hudAutoHideMs: HudAutoHideMs;
  seekStepSeconds: SeekStepSeconds;
  defaultSpeed: DefaultSpeedOption;
  rememberRecent: boolean;
  defaultUpscale: UpscalePreset;
  /** Disabled by default so opening a video or stream never jumps/resizes the window. */
  autoFitWindow: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: "system",
  hudAutoHideMs: 2000,
  seekStepSeconds: 5,
  defaultSpeed: 1,
  rememberRecent: true,
  defaultUpscale: "off",
  autoFitWindow: false,
};

export const SETTINGS_STORAGE_KEY = "zoet.settings.v1";

function isSeekStep(v: unknown): v is SeekStepSeconds {
  return typeof v === "number" && (SEEK_STEP_OPTIONS as readonly number[]).includes(v);
}

function isHudAutoHide(v: unknown): v is HudAutoHideMs {
  return typeof v === "number" && (HUD_AUTO_HIDE_OPTIONS as readonly number[]).includes(v);
}

function isDefaultSpeed(v: unknown): v is DefaultSpeedOption {
  return typeof v === "number" && (DEFAULT_SPEED_OPTIONS as readonly number[]).includes(v);
}

function isUpscalePreset(v: unknown): v is UpscalePreset {
  return typeof v === "string" && (DEFAULT_UPSCALE_OPTIONS as readonly string[]).includes(v);
}

/** Validates and normalizes an untrusted partial settings object against defaults. */
export function normalizeAppSettings(raw: unknown): AppSettings {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_APP_SETTINGS };
  }
  const obj = raw as Record<string, unknown>;
  return {
    theme: isThemePreference(obj.theme) ? obj.theme : DEFAULT_APP_SETTINGS.theme,
    hudAutoHideMs: isHudAutoHide(obj.hudAutoHideMs)
      ? obj.hudAutoHideMs
      : DEFAULT_APP_SETTINGS.hudAutoHideMs,
    seekStepSeconds: isSeekStep(obj.seekStepSeconds)
      ? obj.seekStepSeconds
      : DEFAULT_APP_SETTINGS.seekStepSeconds,
    defaultSpeed: isDefaultSpeed(obj.defaultSpeed)
      ? obj.defaultSpeed
      : DEFAULT_APP_SETTINGS.defaultSpeed,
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
  };
}

export function loadAppSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      return normalizeAppSettings(JSON.parse(raw));
    }
    // Migrate legacy theme-only preference seamlessly on first load.
    return {
      ...DEFAULT_APP_SETTINGS,
      theme: loadThemePreference(),
    };
  } catch {
    return { ...DEFAULT_APP_SETTINGS };
  }
}

export function saveAppSettings(settings: AppSettings): AppSettings {
  const normalized = normalizeAppSettings(settings);
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
    saveThemePreference(normalized.theme);
  } catch {
    // Ignore storage errors in restricted environments.
  }
  return normalized;
}
