import { formatMessage, type Locale } from "./i18n";

/**
 * Formats seconds as `HH:MM:SS` (or `MM:SS` when under an hour) for tabular-nums display.
 */
export function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return "00:00";
  }
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;

  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function formatRemainingTime(position: number, duration: number): string {
  const remaining = Math.max(0, (Number.isFinite(duration) ? duration : 0) - position);
  return `-${formatTimecode(remaining)}`;
}

export function formatSpeed(speed: number): string {
  const rounded = Math.round(speed * 100) / 100;
  return `${Number.isInteger(rounded) ? rounded.toFixed(1) : rounded}x`;
}

export function formatSignedSeconds(delta: number): string {
  const sign = delta >= 0 ? "+" : "-";
  const abs = Math.abs(delta);
  const formatted = Number.isInteger(abs) ? `${abs}` : abs.toFixed(1);
  return `${sign}${formatted}s`;
}

export function deriveFilename(path: string): string {
  const withoutQuery = path.includes("://") ? path.split(/[?#]/, 1)[0] : path;
  const normalized = withoutQuery.replace(/\\/g, "/").replace(/\/+$/, "");
  const last = normalized.split("/").pop() ?? withoutQuery;
  const dotIdx = last.lastIndexOf(".");
  return dotIdx > 0 ? last.slice(0, dotIdx) : last || path;
}

/** Formats a wall-clock completion time (e.g. `02:18`) accounting for playback speed. */
export function formatEndClock(
  remainingSeconds: number,
  speed = 1,
  nowMs = Date.now(),
): string | null {
  if (!Number.isFinite(remainingSeconds) || remainingSeconds <= 5) return null;
  const rate = Number.isFinite(speed) && speed > 0 ? speed : 1;
  const endDate = new Date(nowMs + (remainingSeconds / rate) * 1000);
  const hh = String(endDate.getHours()).padStart(2, "0");
  const mm = String(endDate.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** Compact relative recency label for Browse Mode recent media cards. */
export function formatRelativeTime(
  timestampMs: number,
  nowMs = Date.now(),
  locale: Locale = "en",
): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 60) return formatMessage(locale, "time.justNow");
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return formatMessage(locale, "time.minsAgo", { n: diffMin });
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return formatMessage(locale, "time.hoursAgo", { n: diffHr });
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay === 1) return formatMessage(locale, "time.yesterday");
  if (diffDay < 7) return formatMessage(locale, "time.daysAgo", { n: diffDay });
  const d = new Date(timestampMs);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

/** Returns true when a recent file is essentially finished and should restart from 0:00. */
export function isNearlyFinished(position: number, duration: number): boolean {
  if (!Number.isFinite(duration) || duration <= 0) return false;
  const remaining = duration - position;
  return remaining <= 5 || position / duration >= 0.98;
}

/** Compact human-readable remaining duration (e.g. `9m left`, `剩 9 分钟`, `Watched`). */
export function formatRemainingBrief(
  position: number,
  duration: number,
  locale: Locale = "en",
): string {
  if (!Number.isFinite(duration) || duration <= 0) return "";
  if (isNearlyFinished(position, duration)) return formatMessage(locale, "time.watched");
  const remaining = Math.max(0, duration - position);
  const totalMins = Math.ceil(remaining / 60);
  if (remaining < 60) return formatMessage(locale, "time.underOneMinLeft");
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs > 0) {
    return mins > 0
      ? formatMessage(locale, "time.hoursMinsLeft", { h: hrs, m: mins })
      : formatMessage(locale, "time.hoursLeft", { h: hrs });
  }
  return formatMessage(locale, "time.minsLeft", { m: mins });
}
