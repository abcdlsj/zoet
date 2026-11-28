/**
 * Extensible i18n type definitions for Zoet desktop.
 * To add a new locale (e.g. `"ja"`):
 * 1. Add its code to `SUPPORTED_LOCALES` and `LANGUAGE_PREFERENCES`.
 * 2. Create `src/lib/i18n/<locale>.ts` typed as `Messages`.
 * 3. Register it in `CATALOGS` inside `src/lib/i18n/index.ts`.
 */

export const SUPPORTED_LOCALES = ["en", "zh"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const LANGUAGE_PREFERENCES = ["system", ...SUPPORTED_LOCALES] as const;
export type LanguagePreference = (typeof LANGUAGE_PREFERENCES)[number];

export type TranslationParams = Record<string, string | number>;
