/**
 * Framework-free helpers for the shared plugin sidebar layout (see `sidebar.css`).
 * Official plugins use these so the sidebar behaves the same everywhere:
 * the same collapse shortcut, the same narrow-window breakpoint, and the same
 * Up / Down keyboard movement between items.
 */

/** Below this window width the sidebar collapses to an icon rail. */
export const SIDEBAR_NARROW_MAX_WIDTH = 720;

/** Media query matching {@link SIDEBAR_NARROW_MAX_WIDTH}. */
export const SIDEBAR_NARROW_QUERY = `(max-width: ${SIDEBAR_NARROW_MAX_WIDTH}px)`;

/** Below this width (e.g. phones) plugins switch to mobile navigation with no sidebar. */
export const SIDEBAR_COMPACT_MAX_WIDTH = 600;

/** Media query matching {@link SIDEBAR_COMPACT_MAX_WIDTH}. */
export const SIDEBAR_COMPACT_QUERY = `(max-width: ${SIDEBAR_COMPACT_MAX_WIDTH}px)`;

/** Returns true when running inside a mobile Zoet host (e.g. iOS, including landscape). */
export function isMobileHostPlatform(vars?: Record<string, string>): boolean {
  const fromVars = vars?.["--zoet-platform"]?.trim().toLowerCase();
  if (fromVars) return fromVars === "ios" || fromVars === "android";
  if (typeof document === "undefined") return false;
  const datasetPlatform = document.documentElement.dataset.platform?.trim().toLowerCase();
  if (datasetPlatform) return datasetPlatform === "ios" || datasetPlatform === "android";
  if (typeof getComputedStyle === "function") {
    const cssPlatform = getComputedStyle(document.documentElement)
      .getPropertyValue("--zoet-platform")
      .trim()
      .toLowerCase();
    return cssPlatform === "ios" || cssPlatform === "android";
  }
  return false;
}

/** Plugin storage key for the persisted collapsed state. */
export const SIDEBAR_COLLAPSED_STORAGE_KEY = "ui.sidebarCollapsed.v1";

/** Plugin storage key for the persisted expanded sidebar width (in CSS pixels). */
export const SIDEBAR_WIDTH_STORAGE_KEY = "ui.sidebarWidth.v1";

/** Default, minimum, and maximum expanded sidebar widths (in CSS pixels). */
export const SIDEBAR_DEFAULT_WIDTH = 232;
export const SIDEBAR_MIN_WIDTH = 176;
export const SIDEBAR_MAX_WIDTH = 380;

/** Clamps and rounds an untrusted sidebar width into the supported pixel range. */
export function clampSidebarWidth(width: unknown): number {
  if (typeof width !== "number" || !Number.isFinite(width)) {
    return SIDEBAR_DEFAULT_WIDTH;
  }
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)));
}

/** Attribute that marks focusable sidebar entries for keyboard navigation. */
export const SIDEBAR_ITEM_ATTR = "data-sidebar-item";

export type SidebarMode = "full" | "rail" | "overlay" | "hidden";

/**
 * Resolves how the sidebar is shown. Wide desktop windows honor the user's
 * collapsed preference. Narrow desktop windows show the rail (or temporary
 * overlay). Compact / mobile environments hide the sidebar completely and use
 * native mobile navigation (top header, segmented controls, and bottom sheets).
 */
export function resolveSidebarMode(state: {
  narrow: boolean;
  compact?: boolean;
  collapsed: boolean;
  overlayOpen: boolean;
}): SidebarMode {
  if (state.compact) return "hidden";
  if (state.narrow) return state.overlayOpen ? "overlay" : "rail";
  return state.collapsed ? "rail" : "full";
}

export interface ShortcutEventLike {
  key: string;
  code?: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey?: boolean;
}

/** True for Cmd+\ (macOS) or Ctrl+\ (Windows / Linux). */
export function isSidebarToggleShortcut(e: ShortcutEventLike): boolean {
  if (e.altKey || e.shiftKey) return false;
  if (!e.metaKey && !e.ctrlKey) return false;
  return e.key === "\\" || e.code === "Backslash";
}

/**
 * Returns the index to focus after a navigation key, or `null` when the key
 * does not move focus. ArrowUp / ArrowDown stop at the ends (like a macOS
 * source list); Home / End jump to the first / last item.
 */
export function nextSidebarIndex(key: string, current: number, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case "ArrowDown":
      return current < 0 ? 0 : Math.min(count - 1, current + 1);
    case "ArrowUp":
      return current < 0 ? count - 1 : Math.max(0, current - 1);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

interface FocusableLike {
  focus(options?: { preventScroll?: boolean }): void;
  scrollIntoView?(options?: { block?: "nearest" }): void;
}

interface SidebarContainerLike {
  querySelectorAll(selector: string): ArrayLike<unknown>;
}

/**
 * Keydown handler for a sidebar container: moves focus between elements that
 * carry {@link SIDEBAR_ITEM_ATTR}. Returns true when it handled the key.
 */
export function handleSidebarKeyDown(
  event: { key: string; target: unknown; preventDefault(): void },
  container: SidebarContainerLike,
): boolean {
  const items = Array.from(container.querySelectorAll(`[${SIDEBAR_ITEM_ATTR}]`));
  const current = items.indexOf(event.target);
  const next = nextSidebarIndex(event.key, current, items.length);
  if (next === null || next === current) {
    if (next !== null) event.preventDefault();
    return next !== null;
  }
  event.preventDefault();
  const el = items[next] as FocusableLike;
  el.focus({ preventScroll: true });
  el.scrollIntoView?.({ block: "nearest" });
  return true;
}
