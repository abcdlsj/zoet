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
  const normalized = path.replace(/\\/g, "/");
  const last = normalized.split("/").pop() ?? path;
  const dotIdx = last.lastIndexOf(".");
  return dotIdx > 0 ? last.slice(0, dotIdx) : last;
}
