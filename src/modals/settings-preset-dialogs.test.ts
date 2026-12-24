// @vitest-environment jsdom

/**
 * @file
 *
 * Tests for the dialogs of the settings presets.
 */

import type { App as AppOriginal } from 'obsidian';

import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { SettingsPreset } from '../settings-presets.ts';
import type { ConfirmParams } from './confirm.ts';
import type { SelectOptionParams } from './select-option.ts';

import {
  selectSettingsPreset,
  shouldApplySettingsPreset
} from './settings-preset-dialogs.ts';

interface TestSettings {
  readonly isEnabled: boolean;
}

const { mockConfirm, mockSelectOption } = vi.hoisted(() => ({
  mockConfirm: vi.fn<(params: ConfirmParams) => Promise<boolean>>(),
  mockSelectOption: vi.fn<(params: SelectOptionParams<unknown>) => Promise<unknown>>()
}));

vi.mock('./confirm.ts', () => ({ confirm: mockConfirm }));
vi.mock('./select-option.ts', () => ({ selectOption: mockSelectOption }));

let app: AppOriginal;

beforeEach(() => {
  vi.clearAllMocks();
  app = App.createConfigured__().asOriginalType__();
});

describe('selectSettingsPreset', () => {
  it('should offer every preset with its description', async () => {
    const presets: SettingsPreset<TestSettings>[] = [
      { description: 'First one.', id: 'a', name: 'A', settings: {} },
      { description: 'Second one.', id: 'b', name: 'B', settings: {} }
    ];
    mockSelectOption.mockResolvedValue(presets[1]);

    expect(await selectSettingsPreset({ app, presets })).toBe(presets[1]);

    const params = ensureNonNullable(mockSelectOption.mock.calls[0])[0];
    expect(params.options).toEqual([{ text: 'A', value: presets[0] }, { text: 'B', value: presets[1] }]);
    expect(createDiv({ text: ensureNonNullable(params.message) }).textContent).toBe('A: First one.B: Second one.');
  });
});

describe('shouldApplySettingsPreset', () => {
  it('should show what would change', async () => {
    mockConfirm.mockResolvedValue(true);

    const shouldApply = await shouldApplySettingsPreset({
      app,
      changes: [{ isOldValueDefault: true, name: 'Is enabled', newValueText: 'on', oldValueText: 'off', propertyName: 'isEnabled' }],
      presetName: 'Recommended'
    });

    expect(shouldApply).toBe(true);
    const params = ensureNonNullable(mockConfirm.mock.calls[0])[0];
    expect(params.title).toBe('Recommended');
    expect(params.okButtonText).toBe('Apply');
    expect(createDiv({ text: params.message }).textContent).toBe('These settings will change. Every other setting stays as it is.Is enabled: off → on');
  });
});
