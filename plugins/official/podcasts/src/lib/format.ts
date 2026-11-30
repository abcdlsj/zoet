import { currentLocale, t } from "./i18n.ts";

export function formatTimecode(seconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export function formatDurationCompact(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const totalMins = Math.max(1, Math.round(seconds / 60));
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs === 0) return t("time.durationMin", { minutes: mins });
  if (mins === 0) return t("time.durationHr", { hours: hrs });
  return t("time.durationHrMin", { hours: hrs, minutes: mins });
}

export function formatRemaining(durationSeconds: number, positionSeconds: number): string {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return "";
  const left = Math.max(0, durationSeconds - Math.max(0, positionSeconds));
  if (left <= 0) return t("time.done");
  return t("time.remaining", { duration: formatDurationCompact(left) });
}

export function formatPublishedDate(epochMs: number): string {
  if (!epochMs || !Number.isFinite(epochMs)) return "";
  const date = new Date(epochMs);
  const diffDays = Math.floor((Date.now() - epochMs) / 86_400_000);
  if (diffDays === 0) return t("time.today");
  if (diffDays === 1) return t("time.yesterday");
  if (diffDays > 1 && diffDays < 7) return t("time.daysAgo", { days: diffDays });
  const sameYear = date.getFullYear() === new Date().getFullYear();
  const localeTag = currentLocale() === "zh" ? "zh-CN" : "en-US";
  return date.toLocaleDateString(localeTag, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

export function formatSpeed(speed: number): string {
  const rounded = Math.round(speed * 100) / 100;
  return Number.isInteger(rounded) ? `${rounded.toFixed(1)}x` : `${rounded}x`;
}

export function hashFeedUrl(feedUrl: string): string {
  // Deterministic 64-bit FNV-1a hex digest for per-feed storage bucketing.
  let h1 = 0x811c9dc5;
  let h2 = 0xcbf29ce4;
  for (let i = 0; i < feedUrl.length; i++) {
    const ch = feedUrl.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch ^ (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}
