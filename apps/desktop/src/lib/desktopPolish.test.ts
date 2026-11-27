import { describe, expect, it, vi } from "vitest";
import { filterCommands, fuzzyScoreText, type CommandItem } from "./commandPalette";
import { classifyDroppedPaths, isSubtitlePath, normalizeStreamUrl } from "./dropClassifier";
import {
  deriveFilename,
  formatEndClock,
  formatRelativeTime,
  formatRemainingBrief,
  isNearlyFinished,
} from "./format";
import {
  clampMiniPlayerPosition,
  computeMiniPlayerRectForCorner,
  MINI_MARGIN,
  MINI_TOP_INSET,
  snapMiniPlayerCorner,
} from "./miniPlayer";
import { LongPressSpeedController, resolveShortcut } from "./shortcuts";

const key = (k: string, extra: Partial<KeyboardEvent> = {}) => ({
  key: k,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...extra,
});

describe("command palette fuzzy search", () => {
  const sample: CommandItem[] = [
    {
      id: "artcnn",
      label: "Super-Resolution · Clear Lines",
      subtitle: "ArtCNN C4F16 · HD Anime",
      category: "Super-Resolution",
      keywords: ["upscale", "shader", "artcnn", "4k"],
      run: () => {},
    },
    {
      id: "delay",
      label: "Subtitle Delay +0.1s",
      category: "Tracks",
      keywords: ["subtitle", "delay", "offset"],
      run: () => {},
    },
    {
      id: "emby",
      label: "Open Emby",
      category: "Navigation",
      keywords: ["plugin", "emby"],
      run: () => {},
    },
    {
      id: "disabled",
      label: "Disabled Action",
      category: "Playback",
      disabled: true,
      run: () => {},
    },
  ];

  it("ranks exact/prefix matches above subsequence matches and filters disabled items", () => {
    expect(fuzzyScoreText("emby", "emby")).toBeGreaterThan(fuzzyScoreText("emby", "open emby"));
    expect(fuzzyScoreText("emby", "open emby")).toBeGreaterThan(fuzzyScoreText("emby", "e_m_b_y"));
    expect(fuzzyScoreText("xyz", "open emby")).toBe(-1);

    const all = filterCommands(sample, "");
    expect(all.map((c) => c.id)).toEqual(["artcnn", "delay", "emby"]);

    expect(filterCommands(sample, "artcnn").map((c) => c.id)).toEqual(["artcnn"]);
    expect(filterCommands(sample, "sub del").map((c) => c.id)).toEqual(["delay"]);
    expect(filterCommands(sample, "emby").map((c) => c.id)).toEqual(["emby"]);
    expect(filterCommands(sample, "no-such-cmd")).toEqual([]);
  });
});

describe("smart drag-and-drop classification and stream URL validation", () => {
  it("separates video files from subtitle files cleanly", () => {
    expect(isSubtitlePath("/tmp/movie.zh.ASS")).toBe(true);
    expect(isSubtitlePath("C:\\Subs\\episode.srt")).toBe(true);
    expect(isSubtitlePath("/tmp/episode.mkv")).toBe(false);

    expect(classifyDroppedPaths(["/tmp/episode.srt"])).toEqual({
      mediaPath: null,
      subtitlePaths: ["/tmp/episode.srt"],
    });

    expect(
      classifyDroppedPaths(["/tmp/ep1.ass", "/tmp/ep1.mkv", "/tmp/ep1.en.vtt"]),
    ).toEqual({
      mediaPath: "/tmp/ep1.mkv",
      subtitlePaths: ["/tmp/ep1.ass", "/tmp/ep1.en.vtt"],
    });
  });

  it("validates supported stream URL schemes and rejects unsafe or invalid input", () => {
    expect(normalizeStreamUrl(" https://cdn.example.com/live/master.m3u8 ")).toBe(
      "https://cdn.example.com/live/master.m3u8",
    );
    expect(normalizeStreamUrl("rtsp://192.168.1.5:554/stream")).toBe(
      "rtsp://192.168.1.5:554/stream",
    );
    expect(normalizeStreamUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeStreamUrl("file:///etc/passwd")).toBeNull();
    expect(normalizeStreamUrl("not a url")).toBeNull();
  });
});

describe("4-corner magnetic mini-player layout", () => {
  it("respects the Browse drag strip at top corners and snaps to the nearest quadrant", () => {
    const dims = { width: 1920, height: 1080 };
    const tl = computeMiniPlayerRectForCorner(1280, 800, dims, "top-left");
    const br = computeMiniPlayerRectForCorner(1280, 800, dims, "bottom-right");
    expect(tl).toEqual({ x: MINI_MARGIN, y: MINI_TOP_INSET, width: 320, height: 180 });
    expect(br).toEqual({
      x: 1280 - 320 - MINI_MARGIN,
      y: 800 - 180 - MINI_MARGIN,
      width: 320,
      height: 180,
    });

    const clamped = clampMiniPlayerPosition(-50, 0, 320, 180, 1280, 800);
    expect(clamped.x).toBe(MINI_MARGIN);
    expect(clamped.y).toBe(MINI_TOP_INSET);

    expect(snapMiniPlayerCorner({ x: 40, y: 80, width: 320, height: 180 }, 1280, 800)).toBe(
      "top-left",
    );
    expect(snapMiniPlayerCorner({ x: 900, y: 80, width: 320, height: 180 }, 1280, 800)).toBe(
      "top-right",
    );
    expect(snapMiniPlayerCorner({ x: 40, y: 580, width: 320, height: 180 }, 1280, 800)).toBe(
      "bottom-left",
    );
    expect(snapMiniPlayerCorner({ x: 900, y: 580, width: 320, height: 180 }, 1280, 800)).toBe(
      "bottom-right",
    );
  });
});

describe("desktop formatting and shortcut ergonomics", () => {
  it("strips query params from URLs in deriveFilename and formats smart resume cues", () => {
    expect(deriveFilename("https://cdn.example.com/hls/master.m3u8?token=secret")).toBe("master");
    expect(isNearlyFinished(1436, 1440)).toBe(true);
    expect(isNearlyFinished(1420, 1440)).toBe(true);
    expect(isNearlyFinished(600, 1440)).toBe(false);
    expect(formatRemainingBrief(1436, 1440)).toBe("Watched");
    expect(formatRemainingBrief(600, 1440)).toBe("14m left");
    expect(formatRemainingBrief(0, 5400)).toBe("1h 30m left");
    expect(formatRelativeTime(100_000, 110_000)).toBe("Just now");
    expect(formatRelativeTime(0, 7_200_000)).toBe("");
    expect(formatRelativeTime(1_000_000, 1_000_000 + 3 * 3600 * 1000)).toBe("3h ago");
    expect(formatEndClock(0, 1)).toBeNull();
    expect(formatEndClock(600, 2, new Date(2026, 0, 1, 10, 0, 0).getTime())).toBe("10:05");
  });

  it("maps Cmd/Ctrl+K, Cmd/Ctrl+U, 0–9 percent jumps, and configurable hold fast-forward speed", () => {
    expect(resolveShortcut(key("k", { metaKey: true }), false)).toEqual({
      type: "openCommandPalette",
    });
    expect(resolveShortcut(key("u", { ctrlKey: true }), true)).toEqual({ type: "openUrl" });
    expect(resolveShortcut(key("0"), true)).toEqual({ type: "seekPercent", percent: 0 });
    expect(resolveShortcut(key("5"), true)).toEqual({ type: "seekPercent", percent: 50 });
    expect(resolveShortcut(key("9"), true)).toEqual({ type: "seekPercent", percent: 90 });
    expect(resolveShortcut(key("5"), false)).toBeNull();

    vi.useFakeTimers();
    try {
      const enterTemp = vi.fn();
      const exitTemp = vi.fn();
      const ctrl = new LongPressSpeedController({
        getCurrentSpeed: () => 1.0,
        getTempSpeed: () => 3.0,
        onEnterTempSpeed: enterTemp,
        onExitTempSpeed: exitTemp,
        onShortTapSeek: () => {},
      });
      ctrl.handleKeyDown(key("ArrowRight"), true);
      vi.advanceTimersByTime(300);
      expect(enterTemp).toHaveBeenCalledWith(3.0);
      ctrl.handleKeyUp("ArrowRight", true);
      expect(exitTemp).toHaveBeenCalledWith(1.0);
    } finally {
      vi.useRealTimers();
    }
  });
});
