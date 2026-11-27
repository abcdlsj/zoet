import { describe, expect, it } from "vitest";
import { parsePlayerMenuAction } from "./playerMenu";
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
import { INITIAL_UPSCALE_STATUS, type PlaybackStats, type UpscaleStatus } from "./types";
import { upscaleBadge } from "./upscaleBadge";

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
  it("maps i / Shift+I to the stats toggle and s to screenshot only in Play Mode", () => {
    expect(resolveShortcut(key("i"), true)).toEqual({ type: "toggleStats" });
    expect(resolveShortcut(key("I", { shiftKey: true }), true)).toEqual({ type: "toggleStats" });
    expect(resolveShortcut(key("s"), true)).toEqual({ type: "screenshot" });
    expect(resolveShortcut(key("i"), false)).toBeNull();
    expect(resolveShortcut(key("i", { metaKey: true }), true)).toBeNull();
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
