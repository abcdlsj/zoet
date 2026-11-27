import type { RecentMediaItem } from "./types";

const STORAGE_KEY = "zoet.recentMedia.v1";
const MAX_RECENT = 12;

/**
 * Returns true only for local filesystem paths; rejects remote/plugin stream URLs
 * (e.g. `http://`, `https://`, `rtsp://`) so plugin sessions never leak into Zoet's
 * local Recent history.
 */
export function isLocalMediaPath(path: string): boolean {
  const trimmed = path.trim();
  if (!trimmed) return false;
  return !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
}

export function loadRecentMedia(): RecentMediaItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid = parsed.filter(
      (item): item is RecentMediaItem =>
        typeof item?.path === "string" &&
        typeof item?.title === "string" &&
        isLocalMediaPath(item.path),
    );
    if (valid.length !== parsed.length) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(valid));
    }
    return valid;
  } catch {
    return [];
  }
}

export function upsertRecentMedia(
  items: RecentMediaItem[],
  entry: RecentMediaItem,
): RecentMediaItem[] {
  if (!isLocalMediaPath(entry.path)) {
    return items;
  }
  const filtered = items.filter((item) => item.path !== entry.path && isLocalMediaPath(item.path));
  const next = [entry, ...filtered].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors in restricted environments.
  }
  return next;
}

export function removeRecentMedia(
  items: RecentMediaItem[],
  path: string,
): RecentMediaItem[] {
  const next = items.filter((item) => item.path !== path);
  if (next.length === items.length) {
    return items;
  }
  try {
    if (next.length === 0) {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage errors in restricted environments.
  }
  return next;
}

export function clearRecentMedia(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}
