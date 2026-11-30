import { formatMessage, type Locale } from "./i18n";
import type { UpscalePreset, UpscaleStatus } from "./types";

/** Short shader-family names for the HUD badge and stats overlay. */
export const UPSCALE_BADGE_NAMES: Record<Exclude<UpscalePreset, "off">, string> = {
  animeClean: "ArtCNN · Clear Lines",
  animeDenoise: "Anime4K · Denoise",
  cinemaSharp: "FSRCNNX · Cinema",
};

function localizedBadgeName(preset: Exclude<UpscalePreset, "off">, locale: Locale): string {
  switch (preset) {
    case "animeClean":
      return formatMessage(locale, "upscale.badgeClean");
    case "animeDenoise":
      return formatMessage(locale, "upscale.badgeDenoise");
    case "cinemaSharp":
      return formatMessage(locale, "upscale.badgeCinema");
  }
}

export type UpscaleBadgeTone = "active" | "bypassed" | "overload";

export interface UpscaleBadge {
  text: string;
  tone: UpscaleBadgeTone;
  /** Longer explanation (bypass reason, drop rate) for tooltips and the stats panel. */
  detail: string | null;
}

/** HUD badge for the super-resolution pipeline, or `null` when upscaling is off. */
export function upscaleBadge(status: UpscaleStatus, locale: Locale = "en"): UpscaleBadge | null {
  if (status.selectedPreset === "off") return null;
  const parts = [localizedBadgeName(status.selectedPreset, locale)];
  let tone: UpscaleBadgeTone = "active";
  let detail: string | null = null;
  if (status.overloadAlert) {
    tone = "overload";
    parts.push(formatMessage(locale, "upscale.overload"));
    detail = formatMessage(locale, "upscale.framesDropped", {
      rate: status.overloadAlert.dropRatePercent.toFixed(1),
    });
  } else if (status.autoBypassed) {
    tone = "bypassed";
    parts.push(formatMessage(locale, "osc.upscaleBypassed"));
    detail = status.bypassReason;
  }
  if (status.splitCompare && tone !== "bypassed") parts.push("A/B");
  return { text: parts.join(" · "), tone, detail };
}
