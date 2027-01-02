/**
 * @file
 *
 * This file defines the type of a translation of the library's own strings.
 */

/* v8 ignore start -- Interface-only module; no runtime code to test. */

import type { en } from './locales/en.ts';

/**
 * The strings `@mnaoumov/obsidian-lib` shows, in one language: every string of the English ones, so a missing or
 * misspelled key is a compile error.
 */
export type ObsidianLibLocale = LocaleStrings<typeof en>;

type LocaleStrings<T> = {
  readonly [Key in keyof T]: T[Key] extends string ? string : LocaleStrings<T[Key]>;
};

/* v8 ignore stop */
