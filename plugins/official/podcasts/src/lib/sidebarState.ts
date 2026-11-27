import type { HostBridge } from "@zoet/plugin-sdk";
import {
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
  /** Collapses or expands the sidebar (opens the overlay in narrow windows). */
  toggle: () => void;
  /** Shows the full sidebar (expands, or opens the overlay when narrow). */
  reveal: () => void;
  /** Closes the narrow-window overlay after a selection. */
  dismissOverlay: () => void;
}

/**
 * Sidebar collapse state: persisted user preference, narrow-window auto rail,
 * and the Cmd/Ctrl+\ shortcut. Must be called inside a component.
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
  const [compact, setCompact] = createSignal(compactMedia?.matches ?? false);
  const [collapsed, setCollapsed] = createSignal(false);
  const [overlayOpen, setOverlayOpen] = createSignal(false);

  const onMediaChange = (e: MediaQueryListEvent) => {
    setNarrow(e.matches);
    setOverlayOpen(false);
  };
  const onCompactChange = (e: MediaQueryListEvent) => {
    setCompact(e.matches);
    setOverlayOpen(false);
  };
  media?.addEventListener("change", onMediaChange);
  compactMedia?.addEventListener("change", onCompactChange);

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
    if (narrow() || compact()) setOverlayOpen((open) => !open);
    else setPersisted(!collapsed());
  };

  const reveal = () => {
    if (narrow() || compact()) setOverlayOpen(true);
    else if (collapsed()) setPersisted(false);
  };

  const onKeyDown = (e: KeyboardEvent) => {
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
    window.removeEventListener("keydown", onKeyDown, true);
  });

  return { mode, compact, toggle, reveal, dismissOverlay: () => setOverlayOpen(false) };
}
