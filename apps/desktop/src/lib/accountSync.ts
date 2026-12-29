import * as ipc from "./ipc";
import { loadRecentMedia, isLocalMediaPath } from "./recentStore";
import { normalizeAppSettings, saveAppSettings, type AppSettings } from "./settingsStore";
import type { RecentMediaItem, SyncedRecentItem, ZoetSyncPayload } from "./types";

const RECENT_STORAGE_KEY = "zoet.recentMedia.v1";
const SETTINGS_TS_KEY = "zoet.settings.updatedAt";
const REMOVED_RECENT_KEY = "zoet.recentMedia.removed.v1";

export function extractBaseFileName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  const base = idx >= 0 ? normalized.slice(idx + 1) : normalized;
  return base.trim();
}

export function getSettingsUpdatedAt(): number {
  try {
    const raw = localStorage.getItem(SETTINGS_TS_KEY);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function recordLocalSettingsTimestamp(ts: number = Date.now()): number {
  const next = Math.max(ts, getSettingsUpdatedAt());
  try {
    localStorage.setItem(SETTINGS_TS_KEY, String(next));
  } catch {
    // Ignore storage errors in restricted environments.
  }
  return next;
}

function loadRemovedMap(): Record<string, number> {
  try {
    const raw = localStorage.getItem(REMOVED_RECENT_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v) && v > 0) {
        out[k.toLowerCase()] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveRemovedMap(map: Record<string, number>): void {
  try {
    const entries = Object.entries(map)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 24);
    localStorage.setItem(REMOVED_RECENT_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignore storage errors.
  }
}

export function markRecentRemovedForSync(paths: string[], ts: number = Date.now()): void {
  const map = loadRemovedMap();
  for (const p of paths) {
    const base = extractBaseFileName(p).toLowerCase();
    if (base) {
      map[base] = Math.max(map[base] ?? 0, ts);
    }
  }
  saveRemovedMap(map);
}

export function clearRecentRemovalMark(path: string): void {
  const base = extractBaseFileName(path).toLowerCase();
  if (!base) return;
  const map = loadRemovedMap();
  if (base in map) {
    delete map[base];
    saveRemovedMap(map);
  }
}

export function toSyncedRecentItems(items: RecentMediaItem[]): SyncedRecentItem[] {
  const removed = loadRemovedMap();
  const byKey = new Map<string, SyncedRecentItem>();

  for (const item of items) {
    if (!isLocalMediaPath(item.path)) continue;
    const fileName = extractBaseFileName(item.path);
    if (!fileName) continue;
    const key = fileName.toLowerCase();
    const removedAt = removed[key];
    byKey.set(key, {
      fileName,
      title: item.title || fileName,
      lastPosition: item.lastPosition,
      duration: item.duration,
      updatedAt: item.updatedAt,
      ...(removedAt && removedAt >= item.updatedAt ? { removedAt } : {}),
    });
  }

  for (const [key, removedAt] of Object.entries(removed)) {
    if (!byKey.has(key)) {
      byKey.set(key, {
        fileName: key,
        title: key,
        lastPosition: 0,
        duration: 0,
        updatedAt: 0,
        removedAt,
      });
    }
  }

  return Array.from(byKey.values());
}

export function mergeRemoteRecentIntoLocal(
  localItems: RecentMediaItem[],
  remoteItems: SyncedRecentItem[],
): RecentMediaItem[] {
  if (!remoteItems.length) return localItems;
  const remoteByKey = new Map<string, SyncedRecentItem>();
  for (const r of remoteItems) {
    const key = r.fileName.trim().toLowerCase();
    if (key) remoteByKey.set(key, r);
  }

  const removedMap = loadRemovedMap();
  let changedRemoved = false;
  const next: RecentMediaItem[] = [];

  for (const item of localItems) {
    const key = extractBaseFileName(item.path).toLowerCase();
    const remote = remoteByKey.get(key);
    if (!remote) {
      next.push(item);
      continue;
    }
    const remoteRemovedAt = remote.removedAt ?? 0;
    if (remoteRemovedAt > 0 && remoteRemovedAt >= item.updatedAt && remoteRemovedAt >= remote.updatedAt) {
      removedMap[key] = Math.max(removedMap[key] ?? 0, remoteRemovedAt);
      changedRemoved = true;
      continue;
    }
    if (remote.updatedAt > item.updatedAt) {
      next.push({
        ...item,
        title: remote.title || item.title,
        lastPosition: remote.lastPosition,
        duration: remote.duration > 0 ? remote.duration : item.duration,
        updatedAt: remote.updatedAt,
      });
    } else {
      next.push(item);
    }
  }

  if (changedRemoved) {
    saveRemovedMap(removedMap);
  }

  next.sort((a, b) => b.updatedAt - a.updatedAt);
  return next;
}

export function applyRemoteSyncPayload(payload: ZoetSyncPayload): {
  settings: AppSettings | null;
  recentItems: RecentMediaItem[] | null;
} {
  let updatedSettings: AppSettings | null = null;
  if (payload.settings && typeof payload.settings === "object") {
    const localTs = getSettingsUpdatedAt();
    if (payload.settingsUpdatedAt >= localTs) {
      updatedSettings = saveAppSettings(normalizeAppSettings(payload.settings));
      recordLocalSettingsTimestamp(payload.settingsUpdatedAt || Date.now());
    }
  }

  let updatedRecent: RecentMediaItem[] | null = null;
  if (Array.isArray(payload.recentMedia) && payload.recentMedia.length > 0) {
    const localRecent = loadRecentMedia();
    const merged = mergeRemoteRecentIntoLocal(localRecent, payload.recentMedia);
    const same =
      merged.length === localRecent.length &&
      merged.every(
        (m, idx) =>
          m.path === localRecent[idx].path &&
          m.lastPosition === localRecent[idx].lastPosition &&
          m.updatedAt === localRecent[idx].updatedAt &&
          m.title === localRecent[idx].title,
      );
    if (!same) {
      try {
        if (merged.length === 0) {
          localStorage.removeItem(RECENT_STORAGE_KEY);
        } else {
          localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(merged));
        }
      } catch {
        // Ignore storage errors.
      }
      updatedRecent = merged;
    }
  }

  return {
    settings: updatedSettings,
    recentItems: updatedRecent,
  };
}

export function pushLocalAccountSnapshot(
  settings: AppSettings | null,
  recentItems: RecentMediaItem[],
  settingsUpdatedAt?: number,
): void {
  const ts = settings ? recordLocalSettingsTimestamp(settingsUpdatedAt ?? Date.now()) : getSettingsUpdatedAt();
  const syncedRecent = toSyncedRecentItems(recentItems);
  void ipc.accountUpdateLocalState(settings, ts, syncedRecent).catch(() => {});
}
