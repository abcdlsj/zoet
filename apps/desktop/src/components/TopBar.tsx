import { Show } from "solid-js";
import { t } from "../lib/i18n";
import type { UpdateStatus } from "../lib/types";
import {
  BackIcon,
  CloseIcon,
  MaximizeIcon,
  MiniPlayerIcon,
  MinimizeIcon,
  PinIcon,
  RestoreIcon,
} from "./Icons";
import { UpdatePill } from "./UpdatePill";

interface TopBarProps {
  os: string;
  maximized: boolean;
  fullscreen?: boolean;
  title: string;
  subtitle?: string;
  backLabel?: string;
  loading?: boolean;
  visible: boolean;
  pinned: boolean;
  updateStatus?: UpdateStatus;
  onActivateUpdate?: () => void;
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
  const pinShortcut = () => (isMac() ? "⌘⇧P" : "Ctrl+Shift+P");
  const primaryTitle = () =>
    props.title || (props.loading ? t("common.loading") : t("common.untitledVideo"));
  const fullTitle = () =>
    props.subtitle ? `${primaryTitle()} · ${props.subtitle}` : primaryTitle();
  const backTooltip = () =>
    props.backLabel
      ? t("play.stopReturnPlugin", { name: props.backLabel })
      : t("play.stopReturnLibrary");

  return (
    <header
      class="top-bar"
      classList={{ "is-visible": props.visible, "is-macos": isMac() }}
      onMouseEnter={() => props.onHoverChange(true)}
      onMouseLeave={() => props.onHoverChange(false)}
      onMouseDown={(e) => {
        if (
          e.button !== 0 ||
          e.detail >= 2 ||
          (e.target as HTMLElement).closest("button, a, input, select, [role='button']")
        ) {
          return;
        }
        e.preventDefault();
        props.onStartDrag();
      }}
      onDblClick={(e) => {
        if (
          isMac() ||
          (e.target as HTMLElement).closest("button, a, input, select, [role='button']")
        ) {
          return;
        }
        props.onToggleMaximize();
      }}
    >
      <div class="top-bar-left">
        <Show when={isMac() && !props.fullscreen}>
          <div class="traffic-light-spacer" />
        </Show>
        <button
          type="button"
          class="icon-btn"
          title={backTooltip()}
          aria-label={backTooltip()}
          onClick={props.onBack}
        >
          <BackIcon size={17} />
        </button>
        <div class="top-bar-title" title={fullTitle()}>
          <span class="top-bar-title-main">{primaryTitle()}</span>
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
        <Show when={!props.fullscreen && props.updateStatus && props.onActivateUpdate}>
          <UpdatePill
            status={props.updateStatus!}
            onActivate={() => props.onActivateUpdate?.()}
            compact
          />
        </Show>
        <button
          type="button"
          class="icon-btn"
          classList={{ "is-active": props.pinned }}
          title={
            props.pinned
              ? t("play.unpinTip", { shortcut: pinShortcut() })
              : t("play.pinTip", { shortcut: pinShortcut() })
          }
          aria-label={props.pinned ? t("palette.unpinWindow") : t("palette.floatWindow")}
          aria-pressed={props.pinned}
          onClick={props.onTogglePin}
        >
          <PinIcon size={16} active={props.pinned} />
        </button>
        <button
          type="button"
          class="icon-btn"
          title={t("play.miniPlayerTip")}
          aria-label={t("play.miniPlayerTip")}
          onClick={props.onEnterMiniPlayer}
        >
          <MiniPlayerIcon size={16} />
        </button>

        <Show when={!isMac()}>
          <div class="win-controls">
            <button
              type="button"
              class="icon-btn win-ctrl-btn"
              title={t("common.minimize")}
              aria-label={t("common.minimize")}
              onClick={props.onMinimize}
            >
              <MinimizeIcon size={14} />
            </button>
            <button
              type="button"
              class="icon-btn win-ctrl-btn"
              title={props.maximized ? t("common.restore") : t("common.maximize")}
              aria-label={props.maximized ? t("common.restore") : t("common.maximize")}
              onClick={props.onToggleMaximize}
            >
              <Show when={props.maximized} fallback={<MaximizeIcon size={13} />}>
                <RestoreIcon size={13} />
              </Show>
            </button>
            <button
              type="button"
              class="icon-btn win-ctrl-btn win-close-btn"
              title={t("common.close")}
              aria-label={t("common.close")}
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
