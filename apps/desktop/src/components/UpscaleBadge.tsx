import { Show } from "solid-js";
import { upscaleBadge } from "../lib/upscaleBadge";
import type { UpscaleStatus } from "../lib/types";
import { UpscaleIcon } from "./Icons";

interface UpscaleBadgeProps {
  status: UpscaleStatus;
  visible: boolean;
}

/** Top-right HUD pill naming the active super-resolution preset and its pipeline state. */
export function UpscaleBadge(props: UpscaleBadgeProps) {
  return (
    <Show when={upscaleBadge(props.status)}>
      {(badge) => (
        <div
          class={`upscale-badge glass-surface tone-${badge().tone}`}
          classList={{ "is-visible": props.visible }}
          data-glass-id="upscale-badge"
          title={badge().detail ?? undefined}
          role="status"
        >
          <UpscaleIcon size={13} />
          <span>{badge().text}</span>
        </div>
      )}
    </Show>
  );
}
