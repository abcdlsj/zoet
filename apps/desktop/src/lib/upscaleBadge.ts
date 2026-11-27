import type { UpscalePreset, UpscaleStatus } from "./types";

/** Short shader-family names for the HUD badge and stats overlay. */
export const UPSCALE_BADGE_NAMES: Record<Exclude<UpscalePreset, "off">, string> = {
  animeClean: "ArtCNN · Clear Lines",
  animeDenoise: "Anime4K · Denoise",
  cinemaSharp: "FSRCNNX · Cinema",
};

export type UpscaleBadgeTone = "active" | "bypassed" | "overload";

export interface UpscaleBadge {
  text: string;
  tone: UpscaleBadgeTone;
  /** Longer explanation (bypass reason, drop rate) for tooltips and the stats panel. */
  detail: string | null;
}

/** HUD badge for the super-resolution pipeline, or `null` when upscaling is off. */
export function upscaleBadge(status: UpscaleStatus): UpscaleBadge | null {
  if (status.selectedPreset === "off") return null;
  const parts = [UPSCALE_BADGE_NAMES[status.selectedPreset]];
  let tone: UpscaleBadgeTone = "active";
  let detail: string | null = null;
  if (status.overloadAlert) {
    tone = "overload";
    parts.push("GPU Overload");
    detail = `${status.overloadAlert.dropRatePercent.toFixed(1)}% frames dropped`;
  } else if (status.autoBypassed) {
    tone = "bypassed";
    parts.push("Bypassed");
    detail = status.bypassReason;
  }
  if (status.splitCompare && tone !== "bypassed") parts.push("A/B");
  return { text: parts.join(" · "), tone, detail };
}
