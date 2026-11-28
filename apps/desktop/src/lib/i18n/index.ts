import { createSignal } from "solid-js";
import { enMessages, type MessageKey, type Messages } from "./en";
import {
  LANGUAGE_PREFERENCES,
  SUPPORTED_LOCALES,
  type LanguagePreference,
  type Locale,
  type TranslationParams,
} from "./types";
import { zhMessages } from "./zh";

export { LANGUAGE_PREFERENCES, SUPPORTED_LOCALES };
export type { LanguagePreference, Locale, MessageKey, Messages, TranslationParams };

export const CATALOGS: Record<Locale, Messages> = {
  en: enMessages,
  zh: zhMessages,
};

/** Native endonym labels shown in the language selector regardless of active UI locale. */
export const LOCALE_NATIVE_LABELS: Record<Locale, string> = {
  en: "English",
  zh: "简体中文",
};

export function isLanguagePreference(value: unknown): value is LanguagePreference {
  return (
    typeof value === "string" &&
    (LANGUAGE_PREFERENCES as readonly string[]).includes(value)
  );
}

export function detectSystemLocale(
  systemLanguage: string | undefined = typeof navigator !== "undefined"
    ? navigator.language
    : undefined,
): Locale {
  if (!systemLanguage) return "en";
  const lower = systemLanguage.trim().toLowerCase();
  if (lower === "zh" || lower.startsWith("zh-") || lower.startsWith("zh_")) {
    return "zh";
  }
  return "en";
}

export function resolveLocale(
  pref: LanguagePreference,
  systemLanguage?: string,
): Locale {
  if (pref === "system") {
    return detectSystemLocale(systemLanguage);
  }
  return pref;
}

const [activeLocale, setActiveLocale] = createSignal<Locale>(detectSystemLocale());

export function currentLocale(): Locale {
  return activeLocale();
}

export function applyLanguagePreference(
  pref: LanguagePreference,
  root: HTMLElement | undefined = typeof document !== "undefined"
    ? document.documentElement
    : undefined,
): Locale {
  const resolved = resolveLocale(pref);
  setActiveLocale(resolved);
  if (root) {
    root.lang = resolved === "zh" ? "zh-CN" : "en";
  }
  return resolved;
}

/** Pure formatter useful for non-reactive helpers and unit tests. */
export function formatMessage(
  locale: Locale,
  key: MessageKey,
  params?: TranslationParams,
): string {
  const template = CATALOGS[locale][key] ?? enMessages[key];
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

/** Reactive SolidJS translator bound to the current desktop locale. */
export function t(key: MessageKey, params?: TranslationParams): string {
  return formatMessage(activeLocale(), key, params);
}
