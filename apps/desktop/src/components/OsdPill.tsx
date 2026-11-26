import { Show } from "solid-js";

export interface OsdState {
  label: string;
  detail?: string;
  visible: boolean;
  persistent: boolean;
}

interface OsdPillProps {
  osd: OsdState;
}

/**
 * Top-left transient feedback capsule (docs/DESIGN.md section 6.3).
 * Anchored at top 48px / left 24px so center framing and bottom subtitles stay unobstructed.
 */
export function OsdPill(props: OsdPillProps) {
  return (
    <div
      class="osd-pill glass-surface tabular-nums"
      data-glass-id="osd"
      classList={{
        "is-visible": props.osd.visible,
        "is-persistent": props.osd.persistent,
      }}
      role="status"
      aria-live="polite"
    >
      <span class="osd-label">{props.osd.label}</span>
      <Show when={props.osd.detail}>
        <span class="osd-detail">{props.osd.detail}</span>
      </Show>
    </div>
  );
}
