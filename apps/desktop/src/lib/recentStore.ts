import type { RecentMediaItem } from "./types";

const STORAGE_KEY = "zoet.recentMedia.v1";
const MAX_RECENT = 12;

export function loadRecentMedia(): RecentMediaItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RecentMediaItem =>
        typeof item?.path === "string" && typeof item?.title === "string",
    );
  } catch {
    return [];
  }
}

export function upsertRecentMedia(
  items: RecentMediaItem[],
  entry: RecentMediaItem,
): RecentMediaItem[] {
  const filtered = items.filter((item) => item.path !== entry.path);
  const next = [entry, ...filtered].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors in restricted environments.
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
