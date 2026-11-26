/**
 * Derives `data-theme="light" | "dark"` and `data-glass="true" | "false"` on
 * `document.documentElement` from Zoet's pushed CSS variables (`theme:update`),
 * keeping translucent Liquid Glass and Light/Dark surfaces crisp with zero host coupling.
 */

function parseRgbLuminance(color: string | undefined): number | null {
  if (!color) return null;
  const trimmed = color.trim().toLowerCase();
  if (trimmed.startsWith("#")) {
    const hex = trimmed.slice(1);
    let r = 0;
    let g = 0;
    let b = 0;
    if (hex.length === 3) {
      r = Number.parseInt(hex[0] + hex[0], 16);
      g = Number.parseInt(hex[1] + hex[1], 16);
      b = Number.parseInt(hex[2] + hex[2], 16);
    } else if (hex.length >= 6) {
      r = Number.parseInt(hex.slice(0, 2), 16);
      g = Number.parseInt(hex.slice(2, 4), 16);
      b = Number.parseInt(hex.slice(4, 6), 16);
    } else {
      return null;
    }
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  }

  const rgbMatch = trimmed.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  }
  return null;
}

export function deriveThemeState(vars: Record<string, string>): {
  theme: "light" | "dark";
  glass: boolean;
} {
  const bg = (vars["--zoet-bg"] ?? "").trim().toLowerCase();
  const glass = bg === "transparent" || bg === "rgba(0, 0, 0, 0)";

  const textLum = parseRgbLuminance(vars["--zoet-text"]);
  if (textLum !== null) {
    // Dark text implies Light Mode; light text implies Dark Mode.
    return { theme: textLum < 0.5 ? "light" : "dark", glass };
  }

  const prefersLight =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: light)").matches;
  return { theme: prefersLight ? "light" : "dark", glass };
}

export function applyDerivedThemeState(vars: Record<string, string>): void {
  if (typeof document === "undefined") return;
  const { theme, glass } = deriveThemeState(vars);
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.glass = glass ? "true" : "false";
}
