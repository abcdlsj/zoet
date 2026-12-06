import { createMemo, Show } from "solid-js";
import { currentLocale, t } from "../lib/i18n";
import { upscaleBadge } from "../lib/upscaleBadge";
import type { PlaybackSnapshot, UpdateStatus, UpscaleStatus } from "../lib/types";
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
  snapshot?: PlaybackSnapshot;
  upscaleStatus?: UpscaleStatus;
  statsOpen?: boolean;
  updateStatus?: UpdateStatus;
  onActivateUpdate?: () => void;
  onToggleStats?: () => void;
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
 * Pure Glass Cinema top playback bar:
 * - Left: macOS traffic lights spacer + circular liquid-glass back button + title & subtitle.
 * - Right: liquid-glass technical telemetry pill (resolution · fps · shader, click to toggle stats)
 *   + pin + mini-player + Win32 controls.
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

  const telemetryText = createMemo(() => {
    const parts: string[] = [];
    const dims = props.snapshot?.dimensions;
    if (dims && dims.height > 0) {
      if (dims.height >= 2100) parts.push("4K");
      else if (dims.height >= 1400) parts.push("1440p");
      else if (dims.height >= 1000) parts.push("1080p");
      else if (dims.height >= 700) parts.push("720p");
      else parts.push(`${dims.height}p`);
    }
    const fps = props.snapshot?.fps;
    if (typeof fps === "number" && Number.isFinite(fps) && fps > 1) {
      const rounded = Math.abs(fps - Math.round(fps)) < 0.08 ? Math.round(fps).toString() : fps.toFixed(1);
      parts.push(`${rounded}fps`);
    }
    if (props.upscaleStatus) {
      const badge = upscaleBadge(props.upscaleStatus, currentLocale());
      if (badge) parts.push(badge.text);
    }
    return parts.join(" · ");
  });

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
          class="icon-btn top-bar-back-pill"
          title={backTooltip()}
          aria-label={backTooltip()}
          onClick={props.onBack}
        >
          <BackIcon size={16} />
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
        <Show when={telemetryText() && props.onToggleStats}>
          <button
            type="button"
            class="top-bar-telemetry-pill glass-surface tabular-nums"
            classList={{ "is-active": Boolean(props.statsOpen) }}
            data-glass-id="telemetry"
            title={t("play.toggleStats")}
            aria-pressed={Boolean(props.statsOpen)}
            onClick={() => props.onToggleStats?.()}
          >
            {telemetryText()}
          </button>
        </Show>
        <Show when={!props.fullscreen && props.updateStatus && props.onActivateUpdate}>
          <UpdatePill
            status={props.updateStatus!}
            onActivate={() => props.onActivateUpdate?.()}
            compact
          />
        </Show>
        <button
          type="button"
          class="icon-btn top-bar-glass-btn"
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
          <PinIcon size={15} active={props.pinned} />
        </button>
        <button
          type="button"
          class="icon-btn top-bar-glass-btn"
          title={t("play.miniPlayerTip")}
          aria-label={t("play.miniPlayerTip")}
          onClick={props.onEnterMiniPlayer}
        >
          <MiniPlayerIcon size={15} />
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
