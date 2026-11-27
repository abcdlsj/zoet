/**
 * Lightweight SRT & WebVTT subtitle parser used by iOS Play Mode to render
 * plugin-supplied external subtitle tracks cleanly over native `AVPlayer`.
 */

export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

function parseTimestamp(raw: string): number | null {
  const clean = raw.trim().replace(",", ".");
  const parts = clean.split(":");
  if (parts.length < 2 || parts.length > 3) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (nums.length === 3) {
    return nums[0] * 3600 + nums[1] * 60 + nums[2];
  }
  return nums[0] * 60 + nums[1];
}

function stripCueMarkup(line: string): string {
  return line
    .replace(/\{\\[^}]*\}/g, "")
    .replace(/<\/?(?:b|i|u|font|c|v|ruby|rt|lang)[^>]*>/gi, "")
    .trim();
}

export function parseSubtitles(content: string): SubtitleCue[] {
  const normalized = content.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split("\n")
      .map((l) => l.trimEnd())
      .filter((l) => l.length > 0);
    if (lines.length === 0) continue;

    // Skip WEBVTT header / NOTE / STYLE blocks.
    const firstUpper = lines[0].trim().toUpperCase();
    if (
      firstUpper.startsWith("WEBVTT") ||
      firstUpper.startsWith("NOTE") ||
      firstUpper.startsWith("STYLE") ||
      firstUpper.startsWith("REGION")
    ) {
      continue;
    }

    const timingIdx = lines.findIndex((l) => l.includes("-->"));
    if (timingIdx < 0) continue;

    const timingLine = lines[timingIdx];
    const [startRaw, rest] = timingLine.split("-->");
    if (!startRaw || !rest) continue;
    const endRaw = rest.trim().split(/\s+/)[0];
    const start = parseTimestamp(startRaw);
    const end = parseTimestamp(endRaw);
    if (start === null || end === null || end <= start) continue;

    const textLines = lines
      .slice(timingIdx + 1)
      .map(stripCueMarkup)
      .filter((l) => l.length > 0);
    if (textLines.length === 0) continue;

    cues.push({
      start,
      end,
      text: textLines.join("\n"),
    });
  }

  cues.sort((a, b) => a.start - b.start);
  return cues;
}

/** Finds all active cues at `positionSeconds` (with optional `delaySeconds`). */
export function findActiveSubtitleText(
  cues: readonly SubtitleCue[],
  positionSeconds: number,
  delaySeconds = 0,
): string | null {
  if (cues.length === 0) return null;
  const t = positionSeconds - delaySeconds;
  const active: string[] = [];
  for (const cue of cues) {
    if (cue.start > t) break;
    if (t >= cue.start && t <= cue.end) {
      active.push(cue.text);
    }
  }
  return active.length > 0 ? active.join("\n") : null;
}
