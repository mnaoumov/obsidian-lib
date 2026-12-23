import type {
  App as AppOriginal,
  CachedMetadata
} from 'obsidian';

import { App } from 'obsidian-test-mocks/obsidian';
import {
  beforeEach,
  describe,
  expect,
  expectTypeOf,
  it,
  vi
} from 'vitest';

import { getFrontmatterSafe } from './metadata-cache.ts';
import {
  extractNoteSettings,
  getNoteSettings,
  getNoteSettingsSafe
} from './note-settings.ts';

vi.mock('./metadata-cache.ts', () => ({
  getFrontmatterSafe: vi.fn()
}));

const PLUGIN_NAME = 'Vault Caretaker';
const TYPE_GUARDS = {
  isEnabled: isBoolean,
  level: isNumber
};

let app: AppOriginal;

beforeEach(() => {
  app = App.createConfigured__().asOriginalType__();
  vi.mocked(getFrontmatterSafe).mockReset();
});

describe('extractNoteSettings', () => {
  it('should return the members their guards accept', () => {
    const noteSettings = extractNoteSettings({
      frontmatter: { vaultCaretaker: { isEnabled: false, level: 0 } },
      pluginName: PLUGIN_NAME,
      typeGuards: TYPE_GUARDS
    });
    expect(noteSettings).toEqual({ isEnabled: false, level: 0 });
    expectTypeOf(noteSettings.level).toEqualTypeOf<number | undefined>();
  });

  it('should leave out a member of the wrong shape and keep the others', () => {
    expect(extract({ vaultCaretaker: { isEnabled: 'yes', level: 2 } })).toEqual({ level: 2 });
  });

  it('should leave out a member without a guard', () => {
    expect(extract({ vaultCaretaker: { level: 2, other: 1 } })).toEqual({ level: 2 });
  });

  it('should not show an absent member to its guard', () => {
    expect(extractNoteSettings({
      frontmatter: { vaultCaretaker: {} },
      pluginName: PLUGIN_NAME,
      typeGuards: { toString: isNeverChecked }
    })).toEqual({});
  });

  it.each([
    ['text', 'level'],
    ['a list', [{ level: 2 }]],
    ['null', null],
    ['a number', 2],
    ['a date', new Date(0)]
  ])('should treat a mapping that is %s as no override', (_description, vaultCaretaker) => {
    expect(extract({ vaultCaretaker })).toEqual({});
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['without the key', { 'level': 2, 'vault-caretaker': { level: 2 } }]
  ])('should return no override for a front matter that is %s', (_description, frontmatter) => {
    expect(extract(frontmatter)).toEqual({});
  });
});

describe('getNoteSettings', () => {
  it('should read the metadata cache synchronously', () => {
    const getCache = vi.spyOn(app.metadataCache, 'getCache').mockReturnValue(createCache({ vaultCaretaker: { level: 2 } }));
    expect(getNoteSettings({ app, pathOrFile: 'note.md', pluginName: PLUGIN_NAME, typeGuards: TYPE_GUARDS })).toEqual({ level: 2 });
    expect(getCache).toHaveBeenCalledWith('note.md');
    expect(getFrontmatterSafe).not.toHaveBeenCalled();
  });

  it('should return no override for a note that is not indexed', () => {
    vi.spyOn(app.metadataCache, 'getCache').mockReturnValue(null);
    expect(getNoteSettings({ app, pathOrFile: 'note.md', pluginName: PLUGIN_NAME, typeGuards: TYPE_GUARDS })).toEqual({});
  });
});

describe('getNoteSettingsSafe', () => {
  it('should read through getFrontmatterSafe', async () => {
    vi.mocked(getFrontmatterSafe).mockResolvedValue({ vaultCaretaker: { level: 2 } });
    await expect(getNoteSettingsSafe({ app, pathOrFile: 'note.md', pluginName: PLUGIN_NAME, typeGuards: TYPE_GUARDS })).resolves.toEqual({ level: 2 });
    expect(getFrontmatterSafe).toHaveBeenCalledWith(app, 'note.md');
  });
});

function createCache(values: Record<string, unknown>): CachedMetadata {
  return { frontmatter: values };
}

function extract(frontmatter: null | object | undefined): object {
  return extractNoteSettings({ frontmatter, pluginName: PLUGIN_NAME, typeGuards: TYPE_GUARDS });
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

function isNeverChecked(_value: unknown): _value is unknown {
  throw new Error('The guard of an absent member ran.');
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number';
}
