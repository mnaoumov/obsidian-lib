// @vitest-environment jsdom
import { ensureGenericObject } from '@mnaoumov/typescript-lib/type-guards';
import { getLanguage as getLanguageOriginal } from 'obsidian';
import {
  afterEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { Translations } from '../i18n.ts';

import {
  initI18N,
  t
} from '../i18n.ts';
import { en } from './en.ts';
import {
  defaultTranslationsMap,
  libraryLocaleLoaders
} from './translations-map.ts';

vi.mock('obsidian', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getLanguage: vi.fn(() => 'en')
}));

const getLanguage = vi.mocked(getLanguageOriginal);

afterEach(() => {
  getLanguage.mockReturnValue('en');
});

describe.each([...libraryLocaleLoaders])('library locale %s', (_language, loader) => {
  const defaultStrings = flatten(en);

  it('should translate every string and hold no other', async () => {
    const strings = flatten(await loader());

    expect([...strings.keys()].sort()).toStrictEqual([...defaultStrings.keys()].sort());
  });

  it('should keep the placeholders of every string', async () => {
    const strings = flatten(await loader());
    const changedKeys = [...strings].filter(([key, text]) => getPlaceholders(text) !== getPlaceholders(defaultStrings.get(key) ?? '')).map(([key]) => key);

    expect(changedKeys).toStrictEqual([]);
  });
});

describe('library strings in the language of the plugin', () => {
  it.each([
    ['en', 'Manage settings'],
    ['zh', '管理设置'],
    ['zh-TW', '管理设置'],
    ['de', 'Manage settings']
  ])('should follow the plugin when Obsidian is set to %s', async (language, expected) => {
    getLanguage.mockReturnValue(language);

    await initI18N({ en: {}, zh: () => ({}) });

    expect(t(($) => $.obsidianLib.settingsManagement.name)).toBe(expected);
  });

  it('should let a string of the plugin win and fill in the others', async () => {
    getLanguage.mockReturnValue('zh');

    await initI18N({ en: {}, zh: { obsidianLib: { buttons: { ok: '好' } } } });

    expect(t(($) => $.obsidianLib.buttons.ok)).toBe('好');
    expect(t(($) => $.obsidianLib.buttons.cancel)).toBe('取消');
  });

  it.each([
    ['an English-only map', { en: {} }],
    ['the default map', defaultTranslationsMap]
  ])('should stay English with %s, so the UI does not mix two languages', async (_name, translationsMap) => {
    getLanguage.mockReturnValue('zh');

    await initI18N(translationsMap);

    expect(t(($) => $.obsidianLib.settingsManagement.name)).toBe('Manage settings');
  });
});

function flatten(translations: Translations, prefix = ''): Map<string, string> {
  const strings = new Map<string, string>();
  for (const [key, child] of Object.entries(translations)) {
    if (typeof child === 'string') {
      strings.set(prefix + key, child);
      continue;
    }
    for (const [childKey, text] of flatten(ensureGenericObject(child), `${prefix}${key}.`)) {
      strings.set(childKey, text);
    }
  }
  return strings;
}

function getPlaceholders(text: string): string {
  return [...new Set(text.match(/\{\{[^}]+\}\}/gu))].sort().join(' ');
}
