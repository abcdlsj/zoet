/**
 * User-selected appearance. "system" follows the OS; "light"/"dark" pin both the native
 * window appearance (desktop) and `data-theme` on `document.documentElement` so CSS tokens
 * and sandboxed plugins stay 100% deterministic across macOS, Windows, Linux, and iOS.
 */
export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export const THEME_PREFERENCES: readonly ThemePreference[] = ["system", "light", "dark"];

const STORAGE_KEY = "zoet.themePreference.v1";

export function isThemePreference(value: unknown): value is ThemePreference {
  return typeof value === "string" && (THEME_PREFERENCES as readonly string[]).includes(value);
}

export function detectSystemTheme(
  prefersLight: boolean = typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: light)").matches,
): ResolvedTheme {
  return prefersLight ? "light" : "dark";
}

export function resolveThemePreference(
  pref: ThemePreference,
  prefersLight?: boolean,
): ResolvedTheme {
  if (pref === "system") {
    return detectSystemTheme(prefersLight);
  }
  return pref;
}

export function applyThemePreference(
  pref: ThemePreference,
  root: HTMLElement | undefined = typeof document !== "undefined"
    ? document.documentElement
    : undefined,
): ResolvedTheme {
  const resolved = resolveThemePreference(pref);
  if (root) {
    root.dataset.theme = resolved;
    root.style.colorScheme = resolved;
  }
  return resolved;
}

export function loadThemePreference(): ThemePreference {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return isThemePreference(raw) ? raw : "system";
  } catch {
    return "system";
  }
}

export function saveThemePreference(pref: ThemePreference): void {
  try {
    localStorage.setItem(STORAGE_KEY, pref);
  } catch {
    // Ignore storage errors in restricted environments.
  }
}
