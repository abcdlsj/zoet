import { Show } from "solid-js";
import {
  BackIcon,
  CloseIcon,
  MaximizeIcon,
  MiniPlayerIcon,
  MinimizeIcon,
  PinIcon,
  RestoreIcon,
} from "./Icons";

interface TopBarProps {
  os: string;
  maximized: boolean;
  title: string;
  subtitle?: string;
  visible: boolean;
  pinned: boolean;
  onBack: () => void;
  onTogglePin: () => void;
  onEnterMiniPlayer: () => void;
  onStartDrag: () => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
  onHoverChange: (hovering: boolean) => void;
}

/**
 * 44px translucent top bar with soft top vignette (docs/DESIGN.md section 6.3).
 * Leaves native macOS traffic-light space on the left and renders clean Win32 controls
 * on the right when running on Windows.
 */
export function TopBar(props: TopBarProps) {
  const isMac = () => props.os === "macos";
  const fullTitle = () =>
    props.subtitle ? `${props.title || "Untitled Video"} · ${props.subtitle}` : props.title || "Untitled Video";

  return (
    <header
      class="top-bar"
      classList={{ "is-visible": props.visible, "is-macos": isMac() }}
      onMouseEnter={() => props.onHoverChange(true)}
      onMouseLeave={() => props.onHoverChange(false)}
      onMouseDown={(e) => {
        if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
        props.onStartDrag();
      }}
      onDblClick={(e) => {
        if (isMac() || (e.target as HTMLElement).closest("button")) return;
        props.onToggleMaximize();
      }}
    >
      <div class="top-bar-left">
        <Show when={isMac()}>
          <div class="traffic-light-spacer" />
        </Show>
        <button
          type="button"
          class="icon-btn"
          title="Close Video"
          aria-label="Close video and return to library"
          onClick={props.onBack}
        >
          <BackIcon size={17} />
        </button>
        <div class="top-bar-title" title={fullTitle()}>
          <span class="top-bar-title-main">{props.title || "Untitled Video"}</span>
          <Show when={props.subtitle}>
            {(sub) => (
              <>
                <span class="top-bar-title-sep" aria-hidden="true">
                  ·
                </span>
                <span class="top-bar-title-sub">{sub()}</span>
              </>
            )}
          </Show>
        </div>
      </div>

      <div class="top-bar-right">
        <button
          type="button"
          class="icon-btn"
          classList={{ "is-active": props.pinned }}
          title={isMac() ? "Always on Top (⌘⇧P)" : "Always on Top (Ctrl+Shift+P)"}
          aria-label="Toggle always on top"
          onClick={props.onTogglePin}
        >
          <PinIcon size={16} active={props.pinned} />
        </button>
        <button
          type="button"
          class="icon-btn"
          title="Mini-Player (Esc)"
          aria-label="Switch to mini-player"
          onClick={props.onEnterMiniPlayer}
        >
          <MiniPlayerIcon size={16} />
        </button>

        <Show when={!isMac()}>
          <div class="win-controls">
            <button
              type="button"
              class="icon-btn win-ctrl-btn"
              title="Minimize"
              aria-label="Minimize"
              onClick={props.onMinimize}
            >
              <MinimizeIcon size={14} />
            </button>
            <button
              type="button"
              class="icon-btn win-ctrl-btn"
              title={props.maximized ? "Restore" : "Maximize"}
              aria-label={props.maximized ? "Restore" : "Maximize"}
              onClick={props.onToggleMaximize}
            >
              <Show when={props.maximized} fallback={<MaximizeIcon size={13} />}>
                <RestoreIcon size={13} />
              </Show>
            </button>
            <button
              type="button"
              class="icon-btn win-ctrl-btn win-close-btn"
              title="Close"
              aria-label="Close"
              onClick={props.onClose}
            >
              <CloseIcon size={14} />
            </button>
          </div>
        </Show>
      </div>
    </header>
  );
}
