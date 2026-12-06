import { afterEach, describe, expect, it } from "vitest";
import { decodeBlurHash, isValidBlurHash } from "./blurhash.ts";
import {
  formatEpisodeCode,
  formatMediaBadges,
  formatRemaining,
  formatRuntime,
  formatTimecode,
} from "./format.ts";
import { currentLocale, detectLocale, type I18nKey, MESSAGES, setLocale, t } from "./i18n.ts";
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
  it("always pins dark theme and detects Liquid Glass transparency from host vars", () => {
    expect(
      deriveThemeState({
        "--zoet-bg": "transparent",
        "--zoet-text": "#141416",
      }),
    ).toEqual({ theme: "dark", glass: true });

    expect(
      deriveThemeState({
        "--zoet-bg": "#111114",
        "--zoet-text": "#f5f5f7",
      }),
    ).toEqual({ theme: "dark", glass: false });
  });
});

describe("i18n", () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");

  afterEach(() => {
    setLocale("en");
    if (originalNavigator) {
      Object.defineProperty(globalThis, "navigator", originalNavigator);
    }
  });

  it("maintains 100% key and placeholder parity between en and zh", () => {
    const enKeys = Object.keys(MESSAGES.en).sort();
    const zhKeys = Object.keys(MESSAGES.zh).sort();
    expect(zhKeys).toEqual(enKeys);

    const extractPlaceholders = (s: string) =>
      [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

    for (const key of enKeys as I18nKey[]) {
      expect(MESSAGES.en[key].trim().length, `empty en value for ${key}`).toBeGreaterThan(0);
      expect(MESSAGES.zh[key].trim().length, `empty zh value for ${key}`).toBeGreaterThan(0);
      expect(extractPlaceholders(MESSAGES.zh[key]), `placeholder mismatch for ${key}`).toEqual(
        extractPlaceholders(MESSAGES.en[key]),
      );
    }
  });

  it("detects zh locales from navigator.language and defaults to en", () => {
    Object.defineProperty(globalThis, "navigator", {
      value: { language: "zh-CN" },
      configurable: true,
    });
    expect(detectLocale()).toBe("zh");

    Object.defineProperty(globalThis, "navigator", {
      value: { language: "zh-Hans-SG" },
      configurable: true,
    });
    expect(detectLocale()).toBe("zh");

    Object.defineProperty(globalThis, "navigator", {
      value: { language: "en-US" },
      configurable: true,
    });
    expect(detectLocale()).toBe("en");

    Object.defineProperty(globalThis, "navigator", {
      value: { language: "ja-JP" },
      configurable: true,
    });
    expect(detectLocale()).toBe("en");
  });

  it("updates reactive locale and formats interpolated strings and durations", () => {
    setLocale("en");
    expect(currentLocale()).toBe("en");
    expect(t("home.latestIn", { name: "Movies" })).toBe("Latest in Movies");
    expect(formatRemaining(3600, 1800)).toBe("30m left");

    setLocale("zh");
    expect(currentLocale()).toBe("zh");
    expect(t("home.latestIn", { name: "电影" })).toBe("最近添加 · 电影");
    expect(formatRuntime(6840)).toBe("1 小时 54 分钟");
    expect(formatRemaining(3600, 1800)).toBe("剩余 30 分钟");
  });
});
