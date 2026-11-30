import { describe, expect, it } from "vitest";
import {
  buildPlayerContextMenu,
  clampMenuPosition,
  computeSubmenuSide,
  contextMenuNodesEqual,
} from "./playerContextMenuModel";
import { parsePlayerMenuAction } from "./playerMenu";
import {
  isLocalMediaPath,
  loadRecentMedia,
  removeRecentMedia,
  upsertRecentMedia,
} from "./recentStore";
import {
  DEFAULT_APP_SETTINGS,
  MAX_WINDOW_OPACITY,
  MIN_WINDOW_OPACITY,
  normalizeAppSettings,
  normalizeWindowOpacity,
} from "./settingsStore";
import { resolveShortcut } from "./shortcuts";
import {
  buildStatsRows,
  dropBarsGeometry,
  emptyStatsHistory,
  formatBitrate,
  formatSpeed,
  pushStatsSample,
  sparklineGeometry,
  statsToText,
} from "./statsFormat";
import {
  INITIAL_SNAPSHOT,
  INITIAL_UPSCALE_STATUS,
  type PlaybackStats,
  type UpscaleStatus,
} from "./types";
import {
  formatUpscaleBypassReason,
  isUpscaleUnavailable,
  upscaleBadge,
} from "./upscaleBadge";

const key = (k: string, extra: Partial<KeyboardEvent> = {}) => ({
  key: k,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...extra,
});

const EMPTY_STATS: PlaybackStats = {
  videoCodec: null,
  videoProfile: null,
  sourceWidth: null,
  sourceHeight: null,
  displayWidth: null,
  displayHeight: null,
  containerFps: null,
  estimatedFps: null,
  videoBitrate: null,
  audioBitrate: null,
  hwdec: null,
  hdrTransfer: null,
  cacheDuration: null,
  inputSpeed: null,
  viaNetwork: false,
  droppedFrames: null,
  decoderDroppedFrames: null,
  delayedFrames: null,
};

describe("player context menu actions", () => {
  it("parses every action id family emitted by player_menu.rs", () => {
    expect(parsePlayerMenuAction("togglePause")).toEqual({ type: "togglePause" });
    expect(parsePlayerMenuAction("seek:-5")).toEqual({ type: "seek", delta: -5 });
    expect(parsePlayerMenuAction("speed:1.25")).toEqual({ type: "speed", speed: 1.25 });
    expect(parsePlayerMenuAction("speedDelta:-0.25")).toEqual({ type: "speedDelta", delta: -0.25 });
    expect(parsePlayerMenuAction("audio:off")).toEqual({ type: "audioTrack", id: null });
    expect(parsePlayerMenuAction("audio:2")).toEqual({ type: "audioTrack", id: 2 });
    expect(parsePlayerMenuAction("sub:3")).toEqual({ type: "subTrack", id: 3 });
    expect(parsePlayerMenuAction("subDelay:0.1")).toEqual({ type: "subDelay", delta: 0.1 });
    expect(parsePlayerMenuAction("audioDelay:-0.1")).toEqual({ type: "audioDelay", delta: -0.1 });
    expect(parsePlayerMenuAction("aspect:16:9")).toEqual({ type: "aspect", aspect: "16:9" });
    expect(parsePlayerMenuAction("aspect:auto")).toEqual({ type: "aspect", aspect: null });
    expect(parsePlayerMenuAction("scale:0.5")).toEqual({ type: "scale", multiplier: 0.5 });
    expect(parsePlayerMenuAction("upscale:animeDenoise")).toEqual({
      type: "upscale",
      preset: "animeDenoise",
    });
    expect(parsePlayerMenuAction("stats")).toEqual({ type: "stats" });
  });

  it("rejects malformed or unknown ids", () => {
    for (const id of ["", "seek:", "seek:abc", "speed:0", "audio:-1", "sub:1.5", "upscale:x", "nope"]) {
      expect(parsePlayerMenuAction(id)).toBeNull();
    }
  });
});

describe("new key bindings", () => {
  it("maps i / Shift+I to the stats toggle, s to screenshot, and Cmd/Ctrl+, to settings", () => {
    expect(resolveShortcut(key("i"), true)).toEqual({ type: "toggleStats" });
    expect(resolveShortcut(key("I", { shiftKey: true }), true)).toEqual({ type: "toggleStats" });
    expect(resolveShortcut(key("s"), true)).toEqual({ type: "screenshot" });
    expect(resolveShortcut(key(",", { metaKey: true }), false)).toEqual({ type: "openSettings" });
    expect(resolveShortcut(key(",", { ctrlKey: true }), true)).toEqual({ type: "openSettings" });
    expect(resolveShortcut(key("i"), false)).toBeNull();
    expect(resolveShortcut(key("i", { metaKey: true }), true)).toBeNull();
  });
});

describe("app settings normalization", () => {
  it("falls back to safe defaults for invalid fields and preserves valid values", () => {
    expect(normalizeAppSettings(null)).toEqual(DEFAULT_APP_SETTINGS);
    expect(
      normalizeAppSettings({
        theme: "dark",
        language: "zh",
        windowOpacity: 100,
        hudAutoHideMs: 3000,
        seekStepSeconds: 10,
        defaultSpeed: 1.5,
        tempFastForwardSpeed: 3,
        rememberRecent: false,
        defaultUpscale: "animeClean",
        autoFitWindow: true,
        mobileLaunchTarget: "media.emby",
        mobileSeekStepSeconds: 15,
        mobileAutoLandscape: false,
      }),
    ).toEqual({
      theme: "dark",
      language: "zh",
      windowOpacity: 100,
      hudAutoHideMs: 3000,
      seekStepSeconds: 10,
      defaultSpeed: 1.5,
      tempFastForwardSpeed: 3,
      rememberRecent: false,
      defaultUpscale: "animeClean",
      autoFitWindow: true,
      mobileLaunchTarget: "media.emby",
      mobileSeekStepSeconds: 15,
      mobileAutoLandscape: false,
    });
    expect(
      normalizeAppSettings({
        theme: "neon",
        language: "klingon",
        windowOpacity: "opaque",
        hudAutoHideMs: 999,
        seekStepSeconds: 99,
        defaultSpeed: 5,
        tempFastForwardSpeed: 9,
        rememberRecent: "yes",
        defaultUpscale: "unknown",
        autoFitWindow: 1,
        mobileLaunchTarget: "   ",
        mobileSeekStepSeconds: 42,
        mobileAutoLandscape: "yes",
      }),
    ).toEqual(DEFAULT_APP_SETTINGS);
  });

  it("clamps and rounds window opacity within the supported range", () => {
    expect(normalizeWindowOpacity(100)).toBe(MAX_WINDOW_OPACITY);
    expect(normalizeWindowOpacity(120)).toBe(MAX_WINDOW_OPACITY);
    expect(normalizeWindowOpacity(10)).toBe(MIN_WINDOW_OPACITY);
    expect(normalizeWindowOpacity(84.6)).toBe(85);
    expect(normalizeWindowOpacity(Number.NaN)).toBe(DEFAULT_APP_SETTINGS.windowOpacity);
  });
});

describe("translucent Play Mode context menu model", () => {
  it("reflects tracks, seek step, upscale state, and local-only copy path", () => {
    const nodes = buildPlayerContextMenu({
      snapshot: {
        state: "playing",
        path: "/videos/demo.mkv",
        title: "demo",
        position: 30,
        duration: 600,
        cacheTime: 60,
        paused: false,
        eofReached: false,
        volume: 90,
        muted: false,
        speed: 1.25,
        subVisible: true,
        subDelay: 0.1,
        audioDelay: -0.2,
        fps: 24,
        dimensions: { width: 1920, height: 1080 },
        tracks: [
          {
            id: 1,
            trackType: "audio",
            title: "Japanese",
            lang: "jpn",
            codec: "flac",
            selected: true,
            default: true,
            external: false,
          },
          {
            id: 2,
            trackType: "sub",
            title: "English",
            lang: "eng",
            codec: "ass",
            selected: true,
            default: true,
            external: false,
          },
        ],
        activeAudioId: 1,
        activeSubId: 2,
      },
      upscale: {
        ...INITIAL_UPSCALE_STATUS,
        selectedPreset: "animeDenoise",
        effectivePreset: "animeDenoise",
      },
      fullscreen: false,
      pinned: true,
      statsVisible: true,
      aspectOverride: "16:9",
      seekStepSeconds: 10,
      os: "macos",
    });

    const ids = nodes.map((n) => n.id);
    expect(ids).toContain("copyPath");
    const seekMenu = nodes.find((n) => n.id === "seek");
    expect(seekMenu?.kind === "submenu" && seekMenu.children[0].kind === "action" && seekMenu.children[0].label).toBe(
      "Forward 10s",
    );

    const streamNodes = buildPlayerContextMenu({
      snapshot: {
        state: "playing",
        path: "https://nas.local/Videos/1/stream.mp4?api_key=secret",
        title: "stream",
        position: 0,
        duration: 100,
        cacheTime: 10,
        paused: false,
        eofReached: false,
        volume: 100,
        muted: false,
        speed: 1,
        subVisible: true,
        subDelay: 0,
        audioDelay: 0,
        fps: 24,
        dimensions: null,
        tracks: [],
        activeAudioId: null,
        activeSubId: null,
      },
      upscale: INITIAL_UPSCALE_STATUS,
      fullscreen: false,
      pinned: false,
      statsVisible: false,
      aspectOverride: null,
      seekStepSeconds: 5,
      os: "macos",
    });
    expect(streamNodes.some((n) => n.id === "copyPath")).toBe(false);
  });

  it("clamps menu coordinates and flips submenus inside viewport bounds", () => {
    expect(clampMenuPosition(1200, 700, 210, 320, 1280, 760)).toEqual({ x: 1060, y: 430 });
    expect(clampMenuPosition(-20, 0, 210, 320, 1280, 760)).toEqual({ x: 10, y: 10 });
    expect(computeSubmenuSide(500, 210, 1280)).toBe("right");
    expect(computeSubmenuSide(1100, 210, 1280)).toBe("left");
  });

  it("treats menu trees rebuilt across playback progress ticks as structurally equal", () => {
    const baseInput = {
      snapshot: {
        ...INITIAL_SNAPSHOT,
        state: "playing" as const,
        path: "/videos/demo.mkv",
        title: "demo",
        position: 12.1,
        duration: 600,
        cacheTime: 30,
      },
      upscale: INITIAL_UPSCALE_STATUS,
      fullscreen: false,
      pinned: false,
      statsVisible: false,
      aspectOverride: null,
      seekStepSeconds: 5,
      os: "macos",
    };
    const tick1 = buildPlayerContextMenu(baseInput);
    const tick2 = buildPlayerContextMenu({
      ...baseInput,
      snapshot: { ...baseInput.snapshot, position: 12.2, cacheTime: 31 },
    });
    const toggledStats = buildPlayerContextMenu({ ...baseInput, statsVisible: true });

    expect(contextMenuNodesEqual(tick1, tick2)).toBe(true);
    expect(contextMenuNodesEqual(tick1, toggledStats)).toBe(false);
  });
});

describe("upscale badge", () => {
  const status = (patch: Partial<UpscaleStatus>): UpscaleStatus => ({
    ...INITIAL_UPSCALE_STATUS,
    ...patch,
  });

  it("is hidden when upscaling is off", () => {
    expect(upscaleBadge(INITIAL_UPSCALE_STATUS)).toBeNull();
  });

  it("labels active, split, bypassed, and overloaded states", () => {
    expect(upscaleBadge(status({ selectedPreset: "animeDenoise", effectivePreset: "animeDenoise" })))
      .toEqual({ text: "Anime4K · Denoise", tone: "active", detail: null });
    expect(upscaleBadge(status({ selectedPreset: "animeClean", splitCompare: true }))?.text).toBe(
      "ArtCNN · Clear Lines · A/B",
    );
    expect(
      upscaleBadge(
        status({
          selectedPreset: "cinemaSharp",
          autoBypassed: true,
          bypassReason: "Bypassed for native 2160p source",
        }),
      ),
    ).toEqual({
      text: "FSRCNNX · Cinema · Bypassed",
      tone: "bypassed",
      detail: "Bypassed for native 2160p source",
    });
    const overload = upscaleBadge(
      status({
        selectedPreset: "animeDenoise",
        overloadAlert: { dropRatePercent: 12.5, suggestedPreset: "animeClean" },
      }),
    );
    expect(overload?.tone).toBe("overload");
    expect(overload?.text).toBe("Anime4K · Denoise · GPU Overload");
  });

  it("reports localized bypass reasons and disables upscale presets on native 4K sources", () => {
    const native4kOff = status({
      selectedPreset: "off",
      effectivePreset: "off",
      autoBypassed: false,
      bypassReason: "Bypassed for native 2160p source",
      bypassKind: { kind: "nativeHighRes", sourceHeight: 2160 },
    });
    expect(upscaleBadge(native4kOff, "zh")).toBeNull();
    expect(isUpscaleUnavailable(native4kOff)).toBe(true);
    expect(formatUpscaleBypassReason(native4kOff, "zh")).toContain("2160p");
    expect(formatUpscaleBypassReason(native4kOff, "en")).toContain("2160p");

    const meetsVp = status({
      bypassKind: { kind: "meetsViewport", sourceHeight: 1080 },
    });
    expect(formatUpscaleBypassReason(meetsVp, "zh")).toContain("1080p");

    const menu = buildPlayerContextMenu({
      snapshot: { ...INITIAL_SNAPSHOT, path: "/movies/4k.mkv" },
      upscale: native4kOff,
      fullscreen: false,
      pinned: false,
      statsVisible: false,
      aspectOverride: null,
      seekStepSeconds: 5,
      os: "macos",
      locale: "zh",
    });
    const upscaleMenu = menu.find((n) => n.kind === "submenu" && n.id === "upscale");
    expect(upscaleMenu && upscaleMenu.kind === "submenu").toBe(true);
    if (upscaleMenu && upscaleMenu.kind === "submenu") {
      const info = upscaleMenu.children.find((n) => n.kind === "action" && n.id === "upscaleInfo");
      const off = upscaleMenu.children.find((n) => n.kind === "action" && n.id === "upscale:off");
      const clean = upscaleMenu.children.find(
        (n) => n.kind === "action" && n.id === "upscale:animeClean",
      );
      const split = upscaleMenu.children.find(
        (n) => n.kind === "action" && n.id === "splitCompare",
      );
      expect(info?.kind === "action" && info.disabled && info.label.includes("2160p")).toBe(true);
      expect(off?.kind === "action" && !off.disabled).toBe(true);
      expect(clean?.kind === "action" && clean.disabled).toBe(true);
      expect(split?.kind === "action" && split.disabled).toBe(true);
    }
  });
});

describe("stats formatting", () => {
  it("formats bitrates and input speeds", () => {
    expect(formatBitrate(2_753_604)).toBe("2.75 Mbps");
    expect(formatBitrate(128_453)).toBe("128 kbps");
    expect(formatBitrate(null)).toBeNull();
    expect(formatSpeed(1_250_000)).toBe("10.00 Mbps");
    expect(formatSpeed(0)).toBe("0 kbps");
  });

  it("keeps only the core rows and omits empty data", () => {
    const rows = buildStatsRows({
      stats: {
        ...EMPTY_STATS,
        videoCodec: "hevc",
        videoProfile: "Main 10",
        sourceWidth: 3840,
        sourceHeight: 2160,
        displayWidth: 2560,
        displayHeight: 1440,
        containerFps: 23.976,
        videoBitrate: 18_000_000,
        audioBitrate: 640_000,
        hwdec: "videotoolbox",
        hdrTransfer: "pq",
        cacheDuration: 12.25,
        inputSpeed: 2_500_000,
        viaNetwork: true,
        droppedFrames: 2,
        delayedFrames: 5,
      },
      upscale: {
        ...INITIAL_UPSCALE_STATUS,
        selectedPreset: "animeDenoise",
        autoBypassed: true,
        bypassReason: "Bypassed for native 2160p source",
      },
    });
    expect(rows.map((r) => r.label)).toEqual([
      "Video",
      "Resolution",
      "HDR",
      "Video bitrate",
      "Audio bitrate",
      "Decoder",
      "Buffer health",
      "Network",
      "Dropped",
      "Upscale",
    ]);
    const byLabel = Object.fromEntries(rows.map((r) => [r.label, r.value]));
    expect(byLabel.Video).toBe("hevc Main 10 · 23.976 fps");
    expect(byLabel.Resolution).toBe("3840×2160 → 2560×1440");
    expect(byLabel.HDR).toBe("PQ");
    expect(byLabel["Video bitrate"]).toBe("18.00 Mbps");
    expect(byLabel["Audio bitrate"]).toBe("640 kbps");
    expect(byLabel.Decoder).toBe("hw (videotoolbox)");
    expect(byLabel["Buffer health"]).toBe("12.3 s");
    expect(byLabel.Network).toBe("20.00 Mbps");
    expect(byLabel.Dropped).toBe("2 frames · 5 late");
    expect(byLabel.Upscale).toBe("Anime4K · Denoise · Bypassed");
    expect(rows.filter((r) => r.graph).map((r) => r.graph)).toEqual([
      "bitrate",
      "buffer",
      "speed",
      "drops",
    ]);

    const sdr = buildStatsRows({
      stats: { ...EMPTY_STATS, videoCodec: "h264", containerFps: 24, inputSpeed: 1000 },
      upscale: INITIAL_UPSCALE_STATUS,
    });
    const sdrLabels = sdr.map((r) => r.label);
    expect(sdrLabels).not.toContain("HDR");
    expect(sdrLabels).not.toContain("Video bitrate");
    expect(sdrLabels).not.toContain("Audio bitrate");
    expect(sdrLabels).toContain("Read speed");
    expect(Object.fromEntries(sdr.map((r) => [r.label, r.value])).Decoder).toBe("sw");
    expect(Object.fromEntries(sdr.map((r) => [r.label, r.value])).Video).toBe("h264 · 24 fps");

    const text = statsToText(rows, "clip.mkv");
    expect(text.split("\n")[0]).toBe("clip.mkv");
    expect(text).toContain("Resolution     3840×2160 → 2560×1440");
  });

  it("keeps a bounded rolling history with per-sample drop deltas", () => {
    let history = emptyStatsHistory();
    let prev: PlaybackStats | null = null;
    for (let i = 0; i < 70; i++) {
      const next = {
        ...EMPTY_STATS,
        cacheDuration: i,
        inputSpeed: 1000,
        videoBitrate: null,
        droppedFrames: i < 65 ? i * 2 : 0,
      };
      history = pushStatsSample(history, prev, next, 60);
      prev = next;
    }
    expect(history.buffer).toHaveLength(60);
    expect(history.buffer.at(-1)).toBe(69);
    expect(history.bitrate.every((v) => v === 0)).toBe(true);
    expect(history.drops.at(-6)).toBe(2);
    expect(history.drops.at(-5)).toBe(0); // counter reset on a new file is not a drop burst
  });

  it("right-aligns sparklines and drop bars and handles edge cases", () => {
    expect(sparklineGeometry([], 84, 14)).toBeNull();
    const single = sparklineGeometry([5], 84, 14, 60)!;
    expect(single.lastX).toBe(84);
    expect(single.lastY).toBeGreaterThan(0);
    expect(single.lastY).toBeLessThan(4);

    const g = sparklineGeometry([0, 10], 84, 14, 3)!;
    const points = g.line.split(" ").map((p) => p.split(",").map(Number));
    expect(points[1][0]).toBe(84);
    expect(points[0][0]).toBe(42);
    expect(points[0][1]).toBeCloseTo(13);
    expect(points[1][1]).toBeGreaterThan(0);
    expect(points[1][1]).toBeLessThan(4);
    expect(g.area.startsWith("M42.0,14")).toBe(true);

    expect(dropBarsGeometry([], 84, 14)).toEqual([]);
    const bars = dropBarsGeometry([0, 4], 84, 14, 4);
    expect(bars).toHaveLength(2);
    expect(bars[0].hot).toBe(false);
    expect(bars[1].hot).toBe(true);
    expect(bars[1].height).toBeGreaterThan(bars[0].height);
    expect(bars[1].x).toBeCloseTo(63);
  });
});

describe("Windows platform ergonomics", () => {
  it("binds F11 to fullscreen toggle in Play Mode", () => {
    expect(resolveShortcut(key("F11"), true)).toEqual({ type: "toggleFullscreen" });
    expect(resolveShortcut(key("F11"), false)).toBeNull();
  });

  it("formats context menu shortcuts using Windows Shift+/Ctrl+/Backspace conventions", () => {
    const nodes = buildPlayerContextMenu({
      snapshot: {
        ...INITIAL_SNAPSHOT,
        state: "playing",
        path: "C:\\Videos\\demo.mkv",
        title: "demo",
        position: 10,
        duration: 120,
      },
      upscale: INITIAL_UPSCALE_STATUS,
      fullscreen: false,
      pinned: false,
      statsVisible: false,
      aspectOverride: null,
      seekStepSeconds: 5,
      os: "windows",
    });

    const flat = nodes.flatMap((n) => (n.kind === "submenu" ? n.children : [n]));
    const byId = Object.fromEntries(
      flat.filter((n) => n.kind === "action").map((n) => [n.id, n.shortcut]),
    );
    expect(byId["seek:+1"]).toBe("Shift+→");
    expect(byId["seek:-1"]).toBe("Shift+←");
    expect(byId.resetSpeed).toBe("Backspace");
    expect(byId["scale:1"]).toBe("Ctrl+2");
    expect(byId.pin).toBe("Ctrl+Shift+P");
  });
});

describe("recent local media isolation", () => {
  it("accepts local POSIX/Windows paths and rejects plugin/network stream URLs", () => {
    expect(isLocalMediaPath("/Users/test/Videos/ep1.mkv")).toBe(true);
    expect(isLocalMediaPath("C:\\Videos\\demo.mkv")).toBe(true);
    expect(isLocalMediaPath("\\\\nas\\media\\clip.mp4")).toBe(true);
    expect(isLocalMediaPath("https://emby.local/Videos/123/stream.mkv?api_key=abc")).toBe(false);
    expect(isLocalMediaPath("http://192.168.1.10:8096/emby/Videos/1/stream")).toBe(false);
    expect(isLocalMediaPath("rtsp://camera.local/live")).toBe(false);
    expect(isLocalMediaPath("")).toBe(false);

    const existing = [
      {
        path: "/Users/test/Videos/local.mkv",
        title: "local",
        lastPosition: 10,
        duration: 120,
        updatedAt: 1,
      },
    ];
    expect(
      upsertRecentMedia(existing, {
        path: "https://emby.local/Videos/123/stream.mkv",
        title: "Emby Ep 1",
        lastPosition: 45,
        duration: 1400,
        updatedAt: 2,
      }),
    ).toBe(existing);
  });

  it("purges previously leaked stream URLs when loading stored recent media", () => {
    const store = new Map<string, string>();
    const prevStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });
    try {
      store.set(
        "zoet.recentMedia.v1",
        JSON.stringify([
          {
            path: "https://emby.local/Videos/99/stream.mp4",
            title: "Leaked Emby Stream",
            lastPosition: 100,
            duration: 2400,
            updatedAt: 2,
          },
          {
            path: "/Users/test/Movies/film.mkv",
            title: "Local Film",
            lastPosition: 30,
            duration: 5400,
            updatedAt: 1,
          },
        ]),
      );

      const loaded = loadRecentMedia();
      expect(loaded).toHaveLength(1);
      expect(loaded[0].path).toBe("/Users/test/Movies/film.mkv");
      expect(JSON.parse(store.get("zoet.recentMedia.v1")!)).toHaveLength(1);

      const remaining = removeRecentMedia(loaded, "/Users/test/Movies/film.mkv");
      expect(remaining).toHaveLength(0);
      expect(store.has("zoet.recentMedia.v1")).toBe(false);
    } finally {
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: prevStorage,
      });
    }
  });
});
