import { Show } from "solid-js";
import { currentLocale } from "../lib/i18n";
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
    <Show when={upscaleBadge(props.status, currentLocale())}>
      {(badge) => (
        <div
          class="upscale-badge glass-surface"
          classList={{
            "is-visible": props.visible,
            "tone-active": badge().tone === "active",
            "tone-bypassed": badge().tone === "bypassed",
            "tone-overload": badge().tone === "overload",
          }}
          data-glass-id="upscale-badge"
          title={badge().detail ?? undefined}
          role="status"
        >
          <UpscaleIcon size={13} active={props.status.effectivePreset !== "off"} />
          <span>{badge().text}</span>
        </div>
      )}
    </Show>
  );
}
