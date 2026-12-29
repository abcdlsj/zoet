import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  extractBaseFileName,
  markRecentRemovedForSync,
  mergeRemoteRecentIntoLocal,
  toSyncedRecentItems,
} from "./accountSync";
import type { RecentMediaItem, SyncedRecentItem } from "./types";

function installMemoryStorage(): void {
  const store = new Map<string, string>();
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    get length() {
      return store.size;
    },
  };
}

describe("accountSync", () => {
  beforeEach(() => {
    installMemoryStorage();
  });

  afterEach(() => {
    delete (globalThis as Record<string, unknown>).localStorage;
  });

  it("extracts base filename across posix and windows separators", () => {
    expect(extractBaseFileName("/Users/demo/Movies/clip.mp4")).toBe("clip.mp4");
    expect(extractBaseFileName("C:\\Videos\\episode02.mkv")).toBe("episode02.mkv");
    expect(extractBaseFileName("standalone.mov")).toBe("standalone.mov");
  });

  it("sanitizes recent media to local filenames and excludes stream URLs", () => {
    const localItems: RecentMediaItem[] = [
      {
        path: "/Users/demo/Videos/movie.mkv",
        title: "Movie",
        lastPosition: 120,
        duration: 3600,
        updatedAt: 1000,
      },
      {
        path: "https://emby.internal/videos/stream?api_key=secret",
        title: "Stream",
        lastPosition: 45,
        duration: 900,
        updatedAt: 1200,
      },
    ];

    markRecentRemovedForSync(["/Users/demo/Videos/deleted.mp4"], 2000);
    const synced = toSyncedRecentItems(localItems);

    expect(synced).toEqual([
      {
        fileName: "movie.mkv",
        title: "Movie",
        lastPosition: 120,
        duration: 3600,
        updatedAt: 1000,
      },
      {
        fileName: "deleted.mp4",
        title: "deleted.mp4",
        lastPosition: 0,
        duration: 0,
        updatedAt: 0,
        removedAt: 2000,
      },
    ]);
  });

  it("merges remote recent positions and tombstones using LWW timestamps", () => {
    const localItems: RecentMediaItem[] = [
      {
        path: "/Movies/alpha.mp4",
        title: "Alpha",
        lastPosition: 100,
        duration: 1000,
        updatedAt: 1000,
      },
      {
        path: "/Movies/beta.mp4",
        title: "Beta",
        lastPosition: 200,
        duration: 1000,
        updatedAt: 1500,
      },
    ];

    const remoteItems: SyncedRecentItem[] = [
      {
        fileName: "alpha.mp4",
        title: "Alpha",
        lastPosition: 420,
        duration: 1000,
        updatedAt: 2000,
      },
      {
        fileName: "beta.mp4",
        title: "Beta",
        lastPosition: 0,
        duration: 0,
        updatedAt: 0,
        removedAt: 2500,
      },
    ];

    const merged = mergeRemoteRecentIntoLocal(localItems, remoteItems);
    expect(merged).toEqual([
      {
        path: "/Movies/alpha.mp4",
        title: "Alpha",
        lastPosition: 420,
        duration: 1000,
        updatedAt: 2000,
      },
    ]);
  });
});
