import type { HostBridge } from "@zoet/plugin-sdk";
import {
  clampSidebarWidth,
  isSidebarToggleShortcut,
  resolveSidebarMode,
  SIDEBAR_COLLAPSED_STORAGE_KEY,
  SIDEBAR_COMPACT_QUERY,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_NARROW_QUERY,
  SIDEBAR_WIDTH_STORAGE_KEY,
  type SidebarMode,
} from "@zoet/plugin-sdk/sidebar";
import { createMemo, createSignal, onCleanup } from "solid-js";

export interface SidebarState {
  mode: () => SidebarMode;
  compact: () => boolean;
  width: () => number;
  resizing: () => boolean;
  toggle: () => void;
  reveal: () => void;
  dismissOverlay: () => void;
  setWidth: (width: number, persist?: boolean) => void;
  setResizing: (active: boolean) => void;
  resetWidth: () => void;
}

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
  const [width, setWidthSignal] = createSignal(SIDEBAR_DEFAULT_WIDTH);
  const [resizing, setResizing] = createSignal(false);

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

  void host.storage
    .get<number>(SIDEBAR_WIDTH_STORAGE_KEY)
    .then((value) => {
      if (typeof value === "number" && Number.isFinite(value)) {
        setWidthSignal(clampSidebarWidth(value));
      }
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

  const setPersistedCollapsed = (value: boolean) => {
    setCollapsed(value);
    void host.storage.set(SIDEBAR_COLLAPSED_STORAGE_KEY, value).catch(() => {});
  };

  const setWidth = (nextWidth: number, persist = false) => {
    const clamped = clampSidebarWidth(nextWidth);
    setWidthSignal(clamped);
    if (persist) {
      void host.storage.set(SIDEBAR_WIDTH_STORAGE_KEY, clamped).catch(() => {});
    }
  };

  const resetWidth = () => {
    setWidth(SIDEBAR_DEFAULT_WIDTH, true);
  };

  const toggle = () => {
    if (narrow() || compact()) setOverlayOpen((open) => !open);
    else setPersistedCollapsed(!collapsed());
  };

  const reveal = () => {
    if (narrow() || compact()) setOverlayOpen(true);
    else if (collapsed()) setPersistedCollapsed(false);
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
  window.addEventListener("keydown", onKeyDown, true);

  onCleanup(() => {
    media?.removeEventListener("change", onMediaChange);
    compactMedia?.removeEventListener("change", onCompactChange);
    window.removeEventListener("keydown", onKeyDown, true);
  });

  return {
    mode,
    compact,
    width,
    resizing,
    toggle,
    reveal,
    dismissOverlay: () => setOverlayOpen(false),
    setWidth,
    setResizing,
    resetWidth,
  };
}
