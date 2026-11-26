import { describe, expect, it } from "vitest";
import { decodeBlurHash, isValidBlurHash } from "./blurhash.ts";
import { formatEpisodeCode, formatMediaBadges, formatRuntime, formatTimecode } from "./format.ts";
import { deriveThemeState } from "./theme.ts";

describe("BlurHash decoder", () => {
  it("validates and decodes standard BlurHash strings", () => {
    const valid = "LEHV6nWB2yk8pyo0adR*.7kCMdnj";
    expect(isValidBlurHash(valid)).toBe(true);
    expect(isValidBlurHash("too-short")).toBe(false);
    expect(isValidBlurHash("")).toBe(false);

    const pixels = decodeBlurHash(valid, 8, 6);
    expect(pixels).not.toBeNull();
    expect(pixels?.length).toBe(8 * 6 * 4);
    expect(pixels?.[3]).toBe(255);
  });
});

describe("Formatting helpers", () => {
  it("formats runtimes, timecodes, episode codes, and media badges", () => {
    expect(formatTimecode(95)).toBe("01:35");
    expect(formatTimecode(3725)).toBe("1:02:05");
    expect(formatRuntime(6840)).toBe("1h 54m");
    expect(formatRuntime(1440)).toBe("24m");
    expect(
      formatEpisodeCode({ seasonNumber: 2, episodeNumber: 4, name: "Departure" }),
    ).toBe("S02E04 · Departure");

    expect(
      formatMediaBadges({
        id: "s1",
        name: "4K",
        mediaStreams: [
          { type: "Video", index: 0, width: 3840, height: 2160, codec: "hevc", videoRange: "HDR10", isExternal: false, isDefault: true },
          { type: "Audio", index: 1, codec: "eac3", channels: 6, isExternal: false, isDefault: true },
        ],
      }),
    ).toEqual(["4K", "HDR10", "HEVC", "EAC3 5.1"]);
  });
});

describe("Host theme derivation", () => {
  it("detects light/dark theme and Liquid Glass transparency from host vars", () => {
    expect(
      deriveThemeState({
        "--zoet-bg": "transparent",
        "--zoet-text": "#141416",
      }),
    ).toEqual({ theme: "light", glass: true });

    expect(
      deriveThemeState({
        "--zoet-bg": "#111114",
        "--zoet-text": "#f5f5f7",
      }),
    ).toEqual({ theme: "dark", glass: false });
  });
});
