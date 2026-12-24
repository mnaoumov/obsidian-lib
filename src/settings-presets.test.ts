// @vitest-environment jsdom

/**
 * @file
 *
 * Tests for the settings preset helpers.
 */

import {
  describe,
  expect,
  it
} from 'vitest';

import type { SettingsPreset } from './settings-presets.ts';

import {
  createSettingsPresetChangeList,
  formatSettingValue,
  getRecommendedSettingsPreset,
  humanizeSettingName,
  SettingsPresetError
} from './settings-presets.ts';

interface TestSettings {
  readonly isEnabled: boolean;
}

function createPreset(id: string, isRecommended = false): SettingsPreset<TestSettings> {
  return { description: `${id} description`, id, isRecommended, name: id, settings: { isEnabled: true } };
}

describe('createSettingsPresetChangeList', () => {
  it('should say from what to what each setting changes', () => {
    const listEl = createSettingsPresetChangeList([
      { isOldValueDefault: true, name: 'Should <b>run</b>', newValueText: 'on', oldValueText: 'off', propertyName: 'shouldRun' },
      { isOldValueDefault: true, name: 'Folder', newValueText: './assets/{{name}}', oldValueText: '(empty)', propertyName: 'folder' }
    ]);

    expect([...listEl.querySelectorAll('li')].map((itemEl) => itemEl.textContent)).toEqual([
      'Should <b>run</b>: off → on',
      'Folder: (empty) → ./assets/{{name}}'
    ]);
  });
});

describe('formatSettingValue', () => {
  it.each([
    { expected: 'on', value: true },
    { expected: 'off', value: false },
    { expected: '(empty)', value: '' },
    { expected: '(empty)', value: null },
    { expected: '(empty)', value: undefined },
    { expected: '(empty)', value: [] },
    { expected: 'always', value: 'always' },
    { expected: '0', value: 0 },
    { expected: '["a","b"]', value: ['a', 'b'] },
    { expected: '{"a":1}', value: { a: 1 } }
  ])('should show $value as $expected', ({ expected, value }) => {
    expect(formatSettingValue(value)).toBe(expected);
  });
});

describe('getRecommendedSettingsPreset', () => {
  it('should pick the marked preset', () => {
    expect(getRecommendedSettingsPreset([createPreset('a'), createPreset('b', true)])?.id).toBe('b');
  });

  it('should pick the only preset', () => {
    expect(getRecommendedSettingsPreset([createPreset('a')])?.id).toBe('a');
  });

  it('should pick none of several unmarked presets', () => {
    expect(getRecommendedSettingsPreset([createPreset('a'), createPreset('b')])).toBeNull();
  });

  it('should pick nothing when there are no presets', () => {
    expect(getRecommendedSettingsPreset([])).toBeNull();
  });
});

describe('humanizeSettingName', () => {
  it.each([
    { expected: 'Should handle renames', propertyName: 'shouldHandleRenames' },
    { expected: 'Embed HTML files', propertyName: 'embedHTMLFiles' },
    { expected: 'Name', propertyName: 'name' },
    { expected: 'X', propertyName: 'x' }
  ])('should turn $propertyName into $expected', ({ expected, propertyName }) => {
    expect(humanizeSettingName(propertyName)).toBe(expected);
  });
});

describe('SettingsPresetError', () => {
  it('should name every refused setting', () => {
    const error = new SettingsPresetError({ Count: 'Too big', Name: 'Too long' });

    expect(error.message).toBe('Count: Too big; Name: Too long');
    expect(error.name).toBe('SettingsPresetError');
    expect(error.validationMessages).toEqual({ Count: 'Too big', Name: 'Too long' });
  });
});
