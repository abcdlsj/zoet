import type { HostBridge } from "@zoet/plugin-sdk";
import {
  isMobileHostPlatform,
  isSidebarToggleShortcut,
  resolveSidebarMode,
  SIDEBAR_COLLAPSED_STORAGE_KEY,
  SIDEBAR_COMPACT_QUERY,
  SIDEBAR_NARROW_QUERY,
  type SidebarMode,
} from "@zoet/plugin-sdk/sidebar";
import { createMemo, createSignal, onCleanup } from "solid-js";

export interface SidebarState {
  mode: () => SidebarMode;
  compact: () => boolean;
  /** Collapses or expands the sidebar (opens the overlay in narrow desktop windows). */
  toggle: () => void;
  /** Shows the full sidebar (expands, or opens the overlay when narrow on desktop). */
  reveal: () => void;
  /** Closes the narrow-window overlay after a selection. */
  dismissOverlay: () => void;
}

/**
 * Sidebar collapse state: persisted user preference, narrow-window auto rail,
 * mobile/iOS compact detection (no sidebar on mobile), and the Cmd/Ctrl+\ shortcut.
 * Must be called inside a component.
 */
export function createSidebarState(host: HostBridge): SidebarState {
  const media =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(SIDEBAR_NARROW_QUERY)
      : null;
  const compactMedia =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(SIDEBAR_COMPACT_QUERY)
      : null;
  const [narrow, setNarrow] = createSignal(media?.matches ?? false);
  const [compactWidth, setCompactWidth] = createSignal(compactMedia?.matches ?? false);
  const [mobilePlatform, setMobilePlatform] = createSignal(isMobileHostPlatform());
  const compact = createMemo(() => compactWidth() || mobilePlatform());
  const [collapsed, setCollapsed] = createSignal(false);
  const [overlayOpen, setOverlayOpen] = createSignal(false);

  const onMediaChange = (e: MediaQueryListEvent) => {
    setNarrow(e.matches);
    setOverlayOpen(false);
  };
  const onCompactChange = (e: MediaQueryListEvent) => {
    setCompactWidth(e.matches);
    setOverlayOpen(false);
  };
  media?.addEventListener("change", onMediaChange);
  compactMedia?.addEventListener("change", onCompactChange);

  const unsubTheme = host.onThemeChange((vars) => {
    setMobilePlatform(isMobileHostPlatform(vars));
  });

  void host.storage
    .get<boolean>(SIDEBAR_COLLAPSED_STORAGE_KEY)
    .then((value) => {
      if (typeof value === "boolean") setCollapsed(value);
    })
    .catch(() => {});

  const mode = createMemo(() =>
    resolveSidebarMode({
      narrow: narrow(),
      compact: compact(),
      collapsed: collapsed(),
      overlayOpen: overlayOpen(),
    }),
  );

  const setPersisted = (value: boolean) => {
    setCollapsed(value);
    void host.storage.set(SIDEBAR_COLLAPSED_STORAGE_KEY, value).catch(() => {});
  };

  const toggle = () => {
    if (compact()) return;
    if (narrow()) setOverlayOpen((open) => !open);
    else setPersisted(!collapsed());
  };

  const reveal = () => {
    if (compact()) return;
    if (narrow()) setOverlayOpen(true);
    else if (collapsed()) setPersisted(false);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (compact()) return;
    if (isSidebarToggleShortcut(e)) {
      e.preventDefault();
      toggle();
    } else if (e.key === "Escape" && overlayOpen()) {
      e.preventDefault();
      e.stopImmediatePropagation();
      setOverlayOpen(false);
    }
  };
  // Capture phase so Escape closes the overlay before view-level handlers run.
  window.addEventListener("keydown", onKeyDown, true);

  onCleanup(() => {
    media?.removeEventListener("change", onMediaChange);
    compactMedia?.removeEventListener("change", onCompactChange);
    unsubTheme();
    window.removeEventListener("keydown", onKeyDown, true);
  });

  return { mode, compact, toggle, reveal, dismissOverlay: () => setOverlayOpen(false) };
}
