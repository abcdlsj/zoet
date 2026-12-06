/**
 * Derives `data-glass="true" | "false"` on `document.documentElement` from Zoet's
 * pushed CSS variables (`theme:update`) and pins `data-theme="dark"`.
 */

export function deriveThemeState(vars: Record<string, string>): {
  theme: "dark";
  glass: boolean;
} {
  const bg = (vars["--zoet-bg"] ?? "").trim().toLowerCase();
  const glass = bg === "transparent" || bg === "rgba(0, 0, 0, 0)";
  return { theme: "dark", glass };
}

export function applyDerivedThemeState(vars: Record<string, string>): void {
  if (typeof document === "undefined") return;
  const { theme, glass } = deriveThemeState(vars);
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.glass = glass ? "true" : "false";
}
