import type { Locale } from "./i18n";
import type { MediaTrack } from "./types";

/**
 * ISO 639-2/B (bibliographic) codes, deprecated ISO 639 tags, and common
 * media-container / fansub aliases mapped to canonical BCP-47 language tags
 * accepted by `Intl.DisplayNames`.
 */
const LANGUAGE_TAG_ALIASES: Record<string, string> = {
  // ISO 639-2/B bibliographic codes (common in MKV / MP4 / FFmpeg / libmpv)
  alb: "sq",
  arm: "hy",
  baq: "eu",
  bur: "my",
  chi: "zh",
  zho: "zh",
  cze: "cs",
  dut: "nl",
  fre: "fr",
  geo: "ka",
  ger: "de",
  gre: "el",
  ice: "is",
  mac: "mk",
  mao: "mi",
  may: "ms",
  per: "fa",
  rum: "ro",
  slo: "sk",
  tib: "bo",
  wel: "cy",
  // Deprecated ISO 639 codes still found in older media containers
  scr: "hr",
  scc: "sr",
  iw: "he",
  in: "id",
  ji: "yi",
  jw: "jv",
  mo: "ro",
  // Norwegian ISO 639-2 variants
  nob: "nb",
  nno: "nn",
  // Common non-standard media / fansub / Emby language tags
  jp: "ja",
  kr: "ko",
  pob: "pt-BR",
  pb: "pt-BR",
  lat: "es-419",
  "es-la": "es-419",
  "spa-419": "es-419",
};

/**
 * Concise localized overrides for special ISO 639-2 tags and Chinese variants
 * where ICU's default `Intl.DisplayNames` output is either absent (`und`) or
 * overly verbose (e.g. `zh-HK` -> "中文（中国香港特别行政区）").
 */
const LOCALIZED_OVERRIDES: Record<string, Record<Locale, string>> = {
  und: { zh: "未知语言", en: "Unknown" },
  mul: { zh: "多语言", en: "Multiple Languages" },
  zxx: { zh: "无语言内容", en: "No Linguistic Content" },
  // Simplified Chinese
  "zh-hans": { zh: "简体中文", en: "Simplified Chinese" },
  "zh-cn": { zh: "简体中文", en: "Simplified Chinese" },
  "zh-sg": { zh: "简体中文", en: "Simplified Chinese" },
  "zh-chs": { zh: "简体中文", en: "Simplified Chinese" },
  chs: { zh: "简体中文", en: "Simplified Chinese" },
  sc: { zh: "简体中文", en: "Simplified Chinese" },
  gb: { zh: "简体中文", en: "Simplified Chinese" },
  cn: { zh: "简体中文", en: "Simplified Chinese" },
  // Traditional Chinese
  "zh-hant": { zh: "繁体中文", en: "Traditional Chinese" },
  "zh-tw": { zh: "繁体中文", en: "Traditional Chinese" },
  "zh-cht": { zh: "繁体中文", en: "Traditional Chinese" },
  cht: { zh: "繁体中文", en: "Traditional Chinese" },
  tc: { zh: "繁体中文", en: "Traditional Chinese" },
  big5: { zh: "繁体中文", en: "Traditional Chinese" },
  tw: { zh: "繁体中文", en: "Traditional Chinese" },
  // Hong Kong / Macao / Cantonese
  "zh-hk": { zh: "繁体中文（香港）", en: "Traditional Chinese (Hong Kong)" },
  hk: { zh: "繁体中文（香港）", en: "Traditional Chinese (Hong Kong)" },
  "zh-mo": { zh: "繁体中文（澳门）", en: "Traditional Chinese (Macao)" },
  "zh-yue": { zh: "粤语", en: "Cantonese" },
  yue: { zh: "粤语", en: "Cantonese" },
};

const displayNamesCache = new Map<Locale, Intl.DisplayNames | null>();

function getDisplayNames(locale: Locale): Intl.DisplayNames | null {
  if (displayNamesCache.has(locale)) {
    return displayNamesCache.get(locale) ?? null;
  }
  try {
    const tag = locale === "zh" ? "zh-CN" : "en";
    const instance = new Intl.DisplayNames([tag], {
      type: "language",
      fallback: "none",
    });
    displayNamesCache.set(locale, instance);
    return instance;
  } catch {
    displayNamesCache.set(locale, null);
    return null;
  }
}

function normalizeLanguageTag(raw: string): string {
  const cleaned = raw.trim().replace(/_/g, "-");
  if (!cleaned) return "";

  const lower = cleaned.toLowerCase();
  if (lower in LOCALIZED_OVERRIDES) return lower;
  if (lower in LANGUAGE_TAG_ALIASES) return LANGUAGE_TAG_ALIASES[lower];

  const parts = lower.split("-").filter(Boolean);
  if (parts.length > 1 && parts[0] in LANGUAGE_TAG_ALIASES) {
    const rebuilt = [LANGUAGE_TAG_ALIASES[parts[0]], ...parts.slice(1)].join("-");
    if (rebuilt in LOCALIZED_OVERRIDES) return rebuilt;
    return rebuilt;
  }

  return lower;
}

/**
 * Translates an ISO 639-1 / ISO 639-2 / BCP-47 / media-container language tag
 * into a human-readable localized name for the active UI locale.
 *
 * Falls back to the uppercased raw code when the tag cannot be resolved.
 */
export function formatTrackLanguage(
  rawLang: string | null | undefined,
  locale: Locale,
): string | null {
  const trimmed = rawLang?.trim();
  if (!trimmed) return null;

  const normalized = normalizeLanguageTag(trimmed);
  if (!normalized) return null;

  const override = LOCALIZED_OVERRIDES[normalized];
  if (override) return override[locale];

  const displayNames = getDisplayNames(locale);
  if (displayNames) {
    try {
      const resolved = displayNames.of(normalized);
      if (resolved && resolved.toLowerCase() !== normalized) {
        return resolved;
      }
    } catch {
      // Malformed language tag in container metadata — fall back cleanly below.
    }
  }

  return trimmed.toUpperCase();
}

/**
 * Formats a media track's primary display name (combining title + localized
 * language with smart deduplication) for track menus, OSD, and command palette.
 */
export function formatTrackDisplayName(
  track: Pick<MediaTrack, "id" | "title" | "lang">,
  locale: Locale,
  fallback: string,
): string {
  const title = track.title?.trim() ?? "";
  const langLabel = formatTrackLanguage(track.lang, locale);

  if (title && langLabel) {
    const titleLower = title.toLowerCase();
    const langLower = langLabel.toLowerCase();
    const rawLangLower = track.lang?.trim().toLowerCase();

    // If the container title is literally just the language code or the
    // English/localized language name (e.g. title="Japanese", lang="jpn"),
    // show the clean localized name without duplication.
    const otherLocale: Locale = locale === "zh" ? "en" : "zh";
    const otherLangLabel = formatTrackLanguage(track.lang, otherLocale);
    if (
      titleLower === langLower ||
      titleLower === rawLangLower ||
      (otherLangLabel && titleLower === otherLangLabel.toLowerCase())
    ) {
      return langLabel;
    }

    // If the title already embeds the localized language name (e.g. "简体中文 · 特效"),
    // keep the richer title alone.
    if (titleLower.includes(langLower)) {
      return title;
    }

    return `${title} · ${langLabel}`;
  }

  if (title) return title;
  if (langLabel) return langLabel;
  return fallback;
}
