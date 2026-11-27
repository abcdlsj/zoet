/**
 * Classifies OS drag-and-drop file paths so dropping a `.srt`/`.ass` file onto a playing video
 * attaches it as an external subtitle track instead of replacing the active video.
 */

import { SUBTITLE_EXTENSIONS, VIDEO_EXTENSIONS } from "./ipc";

const SUB_EXT_SET = new Set(SUBTITLE_EXTENSIONS.map((ext) => ext.toLowerCase()));
const VIDEO_EXT_SET = new Set(VIDEO_EXTENSIONS.map((ext) => ext.toLowerCase()));

export interface ClassifiedDrop {
  /** Primary video/media path to open, if any non-subtitle file was dropped. */
  mediaPath: string | null;
  /** External subtitle paths to attach. */
  subtitlePaths: string[];
}

export function getFileExtension(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const filename = normalized.split("/").pop() ?? "";
  const dot = filename.lastIndexOf(".");
  if (dot <= 0 || dot === filename.length - 1) return "";
  return filename.slice(dot + 1).toLowerCase();
}

export function isSubtitlePath(path: string): boolean {
  return SUB_EXT_SET.has(getFileExtension(path));
}

export function isKnownVideoPath(path: string): boolean {
  return VIDEO_EXT_SET.has(getFileExtension(path));
}

/**
 * Splits dropped file paths into an optional media file to open and zero or more subtitle files.
 * Unknown non-subtitle extensions (e.g. `.rmvb`, `.mxf`) still pass through as `mediaPath` so
 * libmpv can attempt playback.
 */
export function classifyDroppedPaths(paths: readonly string[]): ClassifiedDrop {
  let mediaPath: string | null = null;
  const subtitlePaths: string[] = [];

  for (const raw of paths) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (isSubtitlePath(trimmed)) {
      subtitlePaths.push(trimmed);
    } else if (!mediaPath) {
      mediaPath = trimmed;
    } else if (!isKnownVideoPath(mediaPath) && isKnownVideoPath(trimmed)) {
      mediaPath = trimmed;
    }
  }

  return { mediaPath, subtitlePaths };
}

/** Validates a direct stream URL entered in the Open Stream URL dialog. */
export function normalizeStreamUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const proto = parsed.protocol.toLowerCase();
    if (
      proto === "http:" ||
      proto === "https:" ||
      proto === "rtsp:" ||
      proto === "rtmp:" ||
      proto === "mms:"
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}
