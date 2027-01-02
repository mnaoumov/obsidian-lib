/**
 * @file
 *
 * This file defines the translations map for the `i18n` module.
 */

import type {
  LocaleLoader,
  Translations,
  TranslationsMap
} from '../i18n.ts';

import { en } from './en.ts';

/**
 * The default language.
 */
export const DEFAULT_LANGUAGE: keyof typeof translationsMapImpl = 'en';

const translationsMapImpl = {
  en
} as const;

/**
 * The loaders of the library's own strings in every language but English. `initI18N` merges them into the languages
 * the plugin's translations map has.
 */
export const libraryLocaleLoaders: ReadonlyMap<string, LocaleLoader> = new Map<string, LocaleLoader>([
  ['zh', async (): Promise<Translations> => {
    const { zh } = await import('./zh.ts');
    return zh;
  }]
]);

/**
 * The default translations map. It is English only, because a plugin that uses it has no strings in another language.
 */
export const defaultTranslationsMap: TranslationsMap = translationsMapImpl;
