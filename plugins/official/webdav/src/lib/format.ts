import type { Locale } from "./i18n.ts";

export function stripVideoExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot > 0 ? filename.slice(0, dot) : filename;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  const decimals = idx >= 3 ? 2 : idx >= 2 ? 1 : 0;
  return `${value.toFixed(decimals)} ${units[idx]}`;
}

export function formatTimecode(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export function formatRemaining(
  durationSeconds: number,
  positionSeconds: number,
  locale: Locale,
): string {
  const left = Math.max(0, durationSeconds - positionSeconds);
  if (!Number.isFinite(left) || left <= 0) return "";
  const totalMins = Math.max(1, Math.round(left / 60));
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;

  if (locale === "zh") {
    if (hrs === 0) return `剩余 ${mins} 分钟`;
    if (mins === 0) return `剩余 ${hrs} 小时`;
    return `剩余 ${hrs} 小时 ${mins} 分钟`;
  }
  if (hrs === 0) return `${mins}m left`;
  if (mins === 0) return `${hrs}h left`;
  return `${hrs}h ${mins}m left`;
}

export function formatDateShort(timestampMs: number, locale: Locale): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return "";
  const date = new Date(timestampMs);
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  try {
    return new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-US", {
      year: sameYear ? undefined : "numeric",
      month: "short",
      day: "numeric",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}
