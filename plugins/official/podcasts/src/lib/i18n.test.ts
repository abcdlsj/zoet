import { afterEach, describe, expect, it } from "vitest";
import { currentLocale, detectLocale, MESSAGES, type MessageKey, setLocale, t } from "./i18n.ts";

function extractPlaceholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
}

describe("podcasts i18n", () => {
  afterEach(() => {
    setLocale("en");
  });

  it("maintains 100% key and placeholder parity between en and zh", () => {
    const enKeys = Object.keys(MESSAGES.en).sort();
    const zhKeys = Object.keys(MESSAGES.zh).sort();
    expect(zhKeys).toEqual(enKeys);

    for (const key of enKeys as MessageKey[]) {
      expect(MESSAGES.en[key].trim().length).toBeGreaterThan(0);
      expect(MESSAGES.zh[key].trim().length).toBeGreaterThan(0);
      expect(extractPlaceholders(MESSAGES.zh[key])).toEqual(extractPlaceholders(MESSAGES.en[key]));
    }
  });

  it("switches locales reactively and interpolates parameters", () => {
    setLocale("en");
    expect(currentLocale()).toBe("en");
    expect(t("nav.upNext")).toBe("Up Next");
    expect(t("toast.subscribed", { title: "ATP" })).toBe("Subscribed to ATP");

    setLocale("zh");
    expect(currentLocale()).toBe("zh");
    expect(t("nav.upNext")).toBe("待播清单");
    expect(t("toast.subscribed", { title: "ATP" })).toBe("已订阅《ATP》");
  });

  it("detects locale safely in node environment", () => {
    const detected = detectLocale();
    expect(detected === "en" || detected === "zh").toBe(true);
  });
});
