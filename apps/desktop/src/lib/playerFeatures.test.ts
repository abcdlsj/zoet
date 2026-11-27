import { describe, expect, it } from "vitest";
import { parsePlayerMenuAction } from "./playerMenu";
import { resolveShortcut } from "./shortcuts";
import { buildStatsRows, formatBitrate, formatBytes, statsToText } from "./statsFormat";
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
  fileFormat: null, fileSize: null, videoOut: null, videoCodec: null, videoCodecDesc: null,
  videoProfile: null, sourceWidth: null, sourceHeight: null, displayWidth: null,
  displayHeight: null, containerFps: null, estimatedFps: null, displayFps: null,
  videoBitrate: null, hwdec: null, pixelFormat: null, hwPixelFormat: null, colorMatrix: null,
  colorLevels: null, primaries: null, transfer: null, sigPeak: null, hdr: false,
  audioCodec: null, audioCodecDesc: null, audioProfile: null, audioChannels: null,
  audioChannelCount: null, audioSampleRate: null, audioFormat: null, audioBitrate: null,
  cacheDuration: null, cacheForwardBytes: null, cacheTotalBytes: null, cacheSpeed: null,
  rawInputRate: null, viaNetwork: false, droppedFrames: null, decoderDroppedFrames: null,
  delayedFrames: null, mistimedFrames: null, avsync: null, shaders: [],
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
  it("formats bitrates and byte sizes", () => {
    expect(formatBitrate(2_753_604)).toBe("2.75 Mbps");
    expect(formatBitrate(128_453)).toBe("128 kbps");
    expect(formatBitrate(null)).toBeNull();
    expect(formatBytes(429_952)).toBe("420 KiB");
    expect(formatBytes(512)).toBe("512 B");
  });

  it("builds rows for video, audio, cache, frames, and upscale state and omits empty data", () => {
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
        estimatedFps: 23.976,
        videoBitrate: 18_000_000,
        hwdec: "videotoolbox",
        hwPixelFormat: "p010",
        pixelFormat: "p010",
        transfer: "pq",
        primaries: "bt.2020",
        hdr: true,
        sigPeak: 10,
        audioCodec: "eac3",
        audioChannels: "5.1",
        audioSampleRate: 48_000,
        cacheDuration: 12.25,
        cacheForwardBytes: 30 * 1024 * 1024,
        cacheSpeed: 2 * 1024 * 1024,
        viaNetwork: true,
        droppedFrames: 2,
        delayedFrames: 5,
        avsync: -0.0004,
        shaders: ["Anime4K_Restore_CNN_M.glsl", "Anime4K_Upscale_Denoise_CNN_x2_M.glsl"],
      },
      upscale: {
        ...INITIAL_UPSCALE_STATUS,
        selectedPreset: "animeDenoise",
        autoBypassed: true,
        bypassReason: "Bypassed for native 2160p source",
      },
    });
    const byLabel = Object.fromEntries(rows.map((r) => [r.label, r.value]));
    expect(byLabel.Video).toBe("hevc (Main 10)");
    expect(byLabel.Resolution).toBe("3840×2160 → 2560×1440");
    expect(byLabel["Frame rate"]).toBe("23.976 container · 23.976 est.");
    expect(byLabel["Video bitrate"]).toBe("18.00 Mbps");
    expect(byLabel.Decoder).toBe("hw: videotoolbox · p010");
    expect(byLabel.HDR).toBe("PQ · peak 10.00");
    expect(byLabel.Audio).toBe("eac3 · 5.1 · 48.0 kHz");
    expect(byLabel.Buffer).toBe("12.3 s · 30.0 MiB");
    expect(byLabel.Network).toBe("2.0 MiB/s");
    expect(byLabel.Frames).toBe("2 dropped · 5 delayed");
    expect(byLabel["A/V sync"]).toBe("-0.4 ms");
    expect(byLabel.Upscale).toBe("Anime4K · Denoise · Bypassed for native 2160p source");
    expect(byLabel.Shaders).toBe("Anime4K_Restore_CNN_M → Anime4K_Upscale_Denoise_CNN_x2_M");
    expect(byLabel["Audio bitrate"]).toBeUndefined();

    const text = statsToText(rows, "clip.mkv");
    expect(text.split("\n")[0]).toBe("clip.mkv");
    expect(text).toContain("Resolution     3840×2160 → 2560×1440");
  });
});
