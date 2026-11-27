import { Show } from "solid-js";

export interface OsdMeter {
  /** Current value (e.g. volume `0`–`200`). */
  value: number;
  /** Maximum meter value (defaults to `100`). */
  max?: number;
  /** Optional nominal reference notch (e.g. `100` on a `0`–`200` volume meter). */
  notchAt?: number;
}

export interface OsdState {
  label: string;
  detail?: string;
  meter?: OsdMeter;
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
  const fillPct = () => {
    const m = props.osd.meter;
    if (!m) return 0;
    const max = m.max ?? 100;
    if (max <= 0) return 0;
    return Math.min(100, Math.max(0, (m.value / max) * 100));
  };

  const notchPct = () => {
    const m = props.osd.meter;
    if (!m || m.notchAt === undefined) return null;
    const max = m.max ?? 100;
    if (max <= 0 || m.notchAt <= 0 || m.notchAt >= max) return null;
    return (m.notchAt / max) * 100;
  };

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
      <Show when={props.osd.meter}>
        <span class="osd-meter" aria-hidden="true">
          <span class="osd-meter-fill" style={{ width: `${fillPct()}%` }} />
          <Show when={notchPct() !== null}>
            <span class="osd-meter-notch" style={{ left: `${notchPct()}%` }} />
          </Show>
        </span>
      </Show>
      <Show when={props.osd.detail}>
        <span class="osd-detail">{props.osd.detail}</span>
      </Show>
    </div>
  );
}
