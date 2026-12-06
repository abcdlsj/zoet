import { describe, expect, it } from "vitest";
import { formatTrackDisplayName, formatTrackLanguage } from "./trackLanguage";

describe("formatTrackLanguage", () => {
  it("translates ISO 639-1 codes in zh and en", () => {
    expect(formatTrackLanguage("ar", "zh")).toBe("阿拉伯语");
    expect(formatTrackLanguage("ca", "zh")).toBe("加泰罗尼亚语");
    expect(formatTrackLanguage("cs", "zh")).toBe("捷克语");
    expect(formatTrackLanguage("ko", "zh")).toBe("韩语");

    expect(formatTrackLanguage("ar", "en")).toBe("Arabic");
    expect(formatTrackLanguage("ca", "en")).toBe("Catalan");
    expect(formatTrackLanguage("cs", "en")).toBe("Czech");
    expect(formatTrackLanguage("ko", "en")).toBe("Korean");
  });

  it("handles ISO 639-2/B bibliographic and 639-2/T terminological codes", () => {
    expect(formatTrackLanguage("chi", "zh")).toBe("中文");
    expect(formatTrackLanguage("zho", "en")).toBe("Chinese");
    expect(formatTrackLanguage("fre", "zh")).toBe("法语");
    expect(formatTrackLanguage("ger", "zh")).toBe("德语");
    expect(formatTrackLanguage("cze", "zh")).toBe("捷克语");
    expect(formatTrackLanguage("dut", "en")).toBe("Dutch");
    expect(formatTrackLanguage("jpn", "zh")).toBe("日语");
    expect(formatTrackLanguage("eng", "en")).toBe("English");
  });

  it("handles Chinese script/region variants and common fansub aliases", () => {
    expect(formatTrackLanguage("zh-Hans", "zh")).toBe("简体中文");
    expect(formatTrackLanguage("zh_CN", "zh")).toBe("简体中文");
    expect(formatTrackLanguage("chs", "zh")).toBe("简体中文");
    expect(formatTrackLanguage("zho-Hans", "en")).toBe("Simplified Chinese");

    expect(formatTrackLanguage("zh-Hant", "zh")).toBe("繁体中文");
    expect(formatTrackLanguage("cht", "en")).toBe("Traditional Chinese");
    expect(formatTrackLanguage("chi-HK", "zh")).toBe("繁体中文（香港）");
    expect(formatTrackLanguage("yue", "zh")).toBe("粤语");

    expect(formatTrackLanguage("pob", "en")).toBe("Brazilian Portuguese");
    expect(formatTrackLanguage("jp", "zh")).toBe("日语");
    expect(formatTrackLanguage("kr", "zh")).toBe("韩语");
  });

  it("handles special ISO 639-2 codes and unknown tags safely", () => {
    expect(formatTrackLanguage("und", "zh")).toBe("未知语言");
    expect(formatTrackLanguage("und", "en")).toBe("Unknown");
    expect(formatTrackLanguage("mul", "zh")).toBe("多语言");
    expect(formatTrackLanguage("zxx", "en")).toBe("No Linguistic Content");

    expect(formatTrackLanguage("invalid-xyz-999", "zh")).toBe("INVALID-XYZ-999");
    expect(formatTrackLanguage("", "zh")).toBeNull();
    expect(formatTrackLanguage(null, "en")).toBeNull();
  });
});

describe("formatTrackDisplayName", () => {
  it("deduplicates titles that merely repeat the language name or code", () => {
    expect(
      formatTrackDisplayName({ id: 1, title: "Japanese", lang: "jpn" }, "zh", "音轨 1"),
    ).toBe("日语");
    expect(
      formatTrackDisplayName({ id: 1, title: "Japanese", lang: "jpn" }, "en", "Audio 1"),
    ).toBe("Japanese");
    expect(
      formatTrackDisplayName({ id: 2, title: "简体中文 (ASS)", lang: "chs" }, "zh", "字幕 2"),
    ).toBe("简体中文 (ASS)");
  });

  it("combines distinct track titles with localized language names", () => {
    expect(
      formatTrackDisplayName({ id: 3, title: "SDH", lang: "en" }, "zh", "字幕 3"),
    ).toBe("SDH · 英语");
    expect(
      formatTrackDisplayName({ id: 4, title: "Forced", lang: "cs" }, "en", "Subtitles 4"),
    ).toBe("Forced · Czech");
  });

  it("falls back cleanly when title or language is absent", () => {
    expect(
      formatTrackDisplayName({ id: 5, title: null, lang: "ko" }, "zh", "音轨 5"),
    ).toBe("韩语");
    expect(
      formatTrackDisplayName({ id: 6, title: null, lang: null }, "zh", "字幕 6"),
    ).toBe("字幕 6");
  });
});
