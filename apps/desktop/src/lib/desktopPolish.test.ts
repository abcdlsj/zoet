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
  CATALOGS,
  detectSystemLocale,
  formatMessage,
  resolveLocale,
  SUPPORTED_LOCALES,
  type MessageKey,
} from "./i18n";
import {
  clampMiniPlayerPosition,
  computeMiniPlayerRectForCorner,
  MINI_MARGIN,
  MINI_TOP_INSET,
  snapMiniPlayerCorner,
} from "./miniPlayer";
import { buildPlayerContextMenu } from "./playerContextMenuModel";
import { LongPressSpeedController, resolveShortcut } from "./shortcuts";
import { applyThemePreference, resolveThemePreference } from "./themePreference";
import { INITIAL_SNAPSHOT, INITIAL_UPSCALE_STATUS } from "./types";
import { upscaleBadge } from "./upscaleBadge";
import {
  RECENT_INPUT_GUARD_MS,
  shouldAutoCommitRestart,
  SMART_AUTO_RESTART_WINDOW_MS,
} from "./useAutoUpdate";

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

describe("extensible i18n engine and en/zh catalog parity", () => {
  it("resolves system and explicit locale preferences cleanly", () => {
    expect(detectSystemLocale("zh-CN")).toBe("zh");
    expect(detectSystemLocale("zh-Hans-CN")).toBe("zh");
    expect(detectSystemLocale("zh")).toBe("zh");
    expect(detectSystemLocale("en-US")).toBe("en");
    expect(detectSystemLocale(undefined)).toBe("en");
    expect(resolveLocale("system", "zh-CN")).toBe("zh");
    expect(resolveLocale("en", "zh-CN")).toBe("en");
    expect(resolveLocale("zh", "en-US")).toBe("zh");
  });

  it("keeps every locale catalog in 100% key and placeholder parity with en", () => {
    const enKeys = Object.keys(CATALOGS.en) as MessageKey[];
    const extractPlaceholders = (text: string) =>
      [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

    for (const locale of SUPPORTED_LOCALES) {
      const cat = CATALOGS[locale];
      expect(Object.keys(cat).sort()).toEqual([...enKeys].sort());
      for (const k of enKeys) {
        expect(cat[k].trim().length, `${locale}:${k} should not be empty`).toBeGreaterThan(0);
        expect(
          extractPlaceholders(cat[k]),
          `${locale}:${k} placeholders must match en`,
        ).toEqual(extractPlaceholders(CATALOGS.en[k]));
      }
    }
  });

  it("renders natural Chinese copy across formatting helpers and context menus", () => {
    expect(formatMessage("zh", "browse.welcomeTitle")).toBe("打开或拖入视频");
    expect(formatMessage("zh", "browse.pluginsTipCount", { count: 2 })).toBe("插件（已启用 2 个）");
    expect(formatRemainingBrief(600, 1440, "zh")).toBe("剩 14 分钟");
    expect(formatRemainingBrief(1436, 1440, "zh")).toBe("已看完");
    expect(formatRelativeTime(100_000, 110_000, "zh")).toBe("刚刚");

    const zhMenu = buildPlayerContextMenu({
      snapshot: { ...INITIAL_SNAPSHOT, path: "/tmp/demo.mkv", title: "demo" },
      upscale: INITIAL_UPSCALE_STATUS,
      fullscreen: false,
      pinned: false,
      statsVisible: false,
      aspectOverride: null,
      seekStepSeconds: 5,
      os: "macos",
      locale: "zh",
    });
    expect(zhMenu.find((n) => n.id === "togglePause")).toMatchObject({ label: "暂停" });
    expect(zhMenu.find((n) => n.id === "stats")).toMatchObject({ label: "播放统计" });
    expect(zhMenu.find((n) => n.id === "copyPath")).toMatchObject({ label: "复制文件路径" });

    // Mobile & upscale badge localization
    expect(formatMessage("zh", "mobile.tabHub")).toBe("主页");
    expect(formatMessage("en", "mobile.tabHub")).toBe("Home");
    expect(formatMessage("zh", "mobilePlayer.zoomToFill")).toBe("全屏填充");
    expect(
      upscaleBadge(
        {
          ...INITIAL_UPSCALE_STATUS,
          selectedPreset: "animeClean",
          effectivePreset: "animeClean",
          splitCompare: true,
        },
        "zh",
      )?.text,
    ).toBe("ArtCNN · 清晰线条 · A/B");
  });

  it("resolves and applies explicit light/dark/system theme deterministically", () => {
    expect(resolveThemePreference("light", false)).toBe("light");
    expect(resolveThemePreference("dark", true)).toBe("dark");
    expect(resolveThemePreference("system", true)).toBe("light");
    expect(resolveThemePreference("system", false)).toBe("dark");

    const fakeRoot = {
      dataset: {} as DOMStringMap,
      style: { colorScheme: "" },
    } as unknown as HTMLElement;
    expect(applyThemePreference("light", fakeRoot)).toBe("light");
    expect(fakeRoot.dataset.theme).toBe("light");
    expect(fakeRoot.style.colorScheme).toBe("light");
    expect(applyThemePreference("dark", fakeRoot)).toBe("dark");
    expect(fakeRoot.dataset.theme).toBe("dark");
    expect(fakeRoot.style.colorScheme).toBe("dark");
  });
});

describe("auto-update smart restart gate", () => {
  it("pauses restart during active video playback, slow downloads, or recent typing", () => {
    const now = 100_000;
    // Fast click + idle browse view + no recent typing -> auto-restart allowed
    expect(
      shouldAutoCommitRestart({
        clickedAt: now - 3_000,
        lastInputAt: now - RECENT_INPUT_GUARD_MS - 100,
        now,
        activelyPlaying: false,
      }),
    ).toBe(true);

    // Actively playing video -> MUST pause at ready_to_restart instead of interrupting
    expect(
      shouldAutoCommitRestart({
        clickedAt: now - 1_000,
        lastInputAt: 0,
        now,
        activelyPlaying: true,
      }),
    ).toBe(false);

    // Download took longer than 8s window -> pause for explicit click
    expect(
      shouldAutoCommitRestart({
        clickedAt: now - SMART_AUTO_RESTART_WINDOW_MS - 1,
        lastInputAt: 0,
        now,
        activelyPlaying: false,
      }),
    ).toBe(false);

    // User typed recently -> pause
    expect(
      shouldAutoCommitRestart({
        clickedAt: now - 1_000,
        lastInputAt: now - 500,
        now,
        activelyPlaying: false,
      }),
    ).toBe(false);

    // Background completion without explicit click -> pause
    expect(
      shouldAutoCommitRestart({
        clickedAt: null,
        lastInputAt: 0,
        now,
        activelyPlaying: false,
      }),
    ).toBe(false);
  });
});
