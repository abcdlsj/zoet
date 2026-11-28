import type { ExternalSubtitle } from "@zoet/plugin-sdk";
import type { WebDavEntry } from "../types.ts";

interface LanguageMeta {
  code: string;
  label: string;
  priority: number;
}

const LANGUAGE_MAP: Record<string, LanguageMeta> = {
  zh: { code: "zh", label: "中文", priority: 10 },
  chi: { code: "zh", label: "中文", priority: 10 },
  zho: { code: "zh", label: "中文", priority: 10 },
  cn: { code: "zh-Hans", label: "简体中文", priority: 12 },
  sc: { code: "zh-Hans", label: "简体中文", priority: 12 },
  chs: { code: "zh-Hans", label: "简体中文", priority: 12 },
  gb: { code: "zh-Hans", label: "简体中文", priority: 12 },
  "zh-cn": { code: "zh-Hans", label: "简体中文", priority: 12 },
  "zh-sg": { code: "zh-Hans", label: "简体中文", priority: 12 },
  "zh-hans": { code: "zh-Hans", label: "简体中文", priority: 12 },
  简体: { code: "zh-Hans", label: "简体中文", priority: 12 },
  简中: { code: "zh-Hans", label: "简体中文", priority: 12 },
  简日: { code: "zh-Hans", label: "简日双语", priority: 13 },
  简英: { code: "zh-Hans", label: "简英双语", priority: 13 },
  tc: { code: "zh-Hant", label: "繁體中文", priority: 11 },
  cht: { code: "zh-Hant", label: "繁體中文", priority: 11 },
  big5: { code: "zh-Hant", label: "繁體中文", priority: 11 },
  "zh-tw": { code: "zh-Hant", label: "繁體中文", priority: 11 },
  "zh-hk": { code: "zh-Hant", label: "繁體中文", priority: 11 },
  "zh-hant": { code: "zh-Hant", label: "繁體中文", priority: 11 },
  繁体: { code: "zh-Hant", label: "繁體中文", priority: 11 },
  繁體: { code: "zh-Hant", label: "繁體中文", priority: 11 },
  繁中: { code: "zh-Hant", label: "繁體中文", priority: 11 },
  en: { code: "en", label: "English", priority: 6 },
  eng: { code: "en", label: "English", priority: 6 },
  english: { code: "en", label: "English", priority: 6 },
  "en-us": { code: "en", label: "English", priority: 6 },
  "en-gb": { code: "en", label: "English", priority: 6 },
  ja: { code: "ja", label: "日本語", priority: 5 },
  jp: { code: "ja", label: "日本語", priority: 5 },
  jpn: { code: "ja", label: "日本語", priority: 5 },
  japanese: { code: "ja", label: "日本語", priority: 5 },
  ko: { code: "ko", label: "한국어", priority: 4 },
  kor: { code: "ko", label: "한국어", priority: 4 },
  korean: { code: "ko", label: "한국어", priority: 4 },
  fr: { code: "fr", label: "Français", priority: 3 },
  fre: { code: "fr", label: "Français", priority: 3 },
  fra: { code: "fr", label: "Français", priority: 3 },
  de: { code: "de", label: "Deutsch", priority: 3 },
  ger: { code: "de", label: "Deutsch", priority: 3 },
  deu: { code: "de", label: "Deutsch", priority: 3 },
  es: { code: "es", label: "Español", priority: 3 },
  spa: { code: "es", label: "Español", priority: 3 },
};

const FORMAT_PRIORITY: Record<string, number> = {
  ass: 4,
  ssa: 3,
  srt: 2,
  vtt: 1,
};

function stripExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot > 0 ? filename.slice(0, dot) : filename;
}

const VALID_SEPARATORS = new Set([".", "_", "-", " ", "[", "("]);

function extractSuffix(videoStem: string, subStem: string): string | null {
  const vLower = videoStem.toLowerCase();
  const sLower = subStem.toLowerCase();
  if (sLower === vLower) return "";
  if (!sLower.startsWith(vLower)) return null;
  const rest = subStem.slice(videoStem.length);
  if (rest.length === 0 || !VALID_SEPARATORS.has(rest[0])) {
    return null;
  }
  return rest;
}

function parseSuffixMeta(
  suffix: string,
  ext: string,
): { title: string; language: string; score: number } {
  const extUpper = ext.toUpperCase();
  const fmtScore = FORMAT_PRIORITY[ext] ?? 0;

  if (!suffix) {
    return {
      title: `External (${extUpper})`,
      language: "und",
      score: 100 + fmtScore,
    };
  }

  const tokens = suffix
    .replace(/[[\]()]/g, ".")
    .split(/[._\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  let isDefault = false;
  let isForced = false;
  let matchedLang: LanguageMeta | null = null;
  const extraTokens: string[] = [];

  for (const token of tokens) {
    const low = token.toLowerCase();
    if (low === "default") {
      isDefault = true;
      continue;
    }
    if (low === "forced") {
      isForced = true;
      extraTokens.push("Forced");
      continue;
    }
    const direct = LANGUAGE_MAP[low];
    if (direct && !matchedLang) {
      matchedLang = direct;
      continue;
    }
    // Check hyphenated sub-tokens such as `zh-hans` or `chs-eng`.
    if (!matchedLang && low.includes("-")) {
      const subParts = low.split("-");
      for (const sp of subParts) {
        if (LANGUAGE_MAP[sp]) {
          matchedLang = LANGUAGE_MAP[sp];
          break;
        }
      }
      if (matchedLang) continue;
    }
    extraTokens.push(token);
  }

  const labelBase =
    matchedLang?.label ?? (extraTokens.length > 0 ? extraTokens.join(" ") : "External");
  const titleSuffix =
    matchedLang && extraTokens.length > 0 ? ` · ${extraTokens.join(" ")}` : "";
  const title = `${labelBase}${titleSuffix} (${extUpper})`;
  const language = matchedLang?.code ?? "und";
  const score =
    (isDefault ? 50 : 0) +
    (isForced ? -15 : 0) +
    (matchedLang ? matchedLang.priority * 10 : 40) +
    fmtScore;

  return { title, language, score };
}

/**
 * Discovers same-directory external subtitles (`.srt`, `.ass`, `.ssa`, `.vtt`) whose
 * filename matches `video.name`'s stem (exact match or with language/variant suffixes
 * such as `.zh.srt`, `.chs.ass`, `.zh-CN.vtt`, `.en.srt`).
 */
export function matchExternalSubtitles(
  video: WebDavEntry,
  dirEntries: WebDavEntry[],
): ExternalSubtitle[] {
  if (video.isDir) return [];
  const videoStem = stripExtension(video.name);
  if (!videoStem) return [];

  const candidates: Array<ExternalSubtitle & { score: number }> = [];

  for (const entry of dirEntries) {
    if (entry.kind !== "subtitle") continue;
    if (entry.dirPath !== video.dirPath) continue;

    const subStem = stripExtension(entry.name);
    const suffix = extractSuffix(videoStem, subStem);
    if (suffix === null) continue;

    const meta = parseSuffixMeta(suffix, entry.ext);
    candidates.push({
      title: meta.title,
      language: meta.language,
      url: entry.url,
      selected: false,
      score: meta.score,
    });
  }

  candidates.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));

  return candidates.map(({ score: _score, ...sub }, idx) => ({
    ...sub,
    selected: idx === 0,
  }));
}
