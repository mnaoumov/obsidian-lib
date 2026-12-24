/**
 * @file
 *
 * The dialogs of the settings presets: what a preset would change, and which of several presets to use.
 */

import type { App } from 'obsidian';

import type {
  SettingsPreset,
  SettingsPresetChange
} from '../settings-presets.ts';

import { t } from '../i18n/i18n.ts';
import { createSettingsPresetChangeList } from '../settings-presets.ts';
import { confirm } from './confirm.ts';
import { selectOption } from './select-option.ts';

/**
 * Parameters for {@link selectSettingsPreset}.
 *
 * @typeParam PluginSettings - The type of the plugin settings.
 */
export interface SelectSettingsPresetParams<PluginSettings extends object> {
  /**
   * The Obsidian app.
   */
  readonly app: App;

  /**
   * The presets to choose from.
   */
  readonly presets: readonly SettingsPreset<PluginSettings>[];
}

/**
 * Parameters for {@link shouldApplySettingsPreset}.
 */
export interface ShouldApplySettingsPresetParams {
  /**
   * The Obsidian app.
   */
  readonly app: App;

  /**
   * What the preset would change.
   */
  readonly changes: readonly SettingsPresetChange[];

  /**
   * The name of the preset.
   */
  readonly presetName: string;
}

/**
 * Asks which preset to use.
 *
 * @typeParam PluginSettings - The type of the plugin settings.
 * @param params - The {@link SelectSettingsPresetParams}.
 * @returns The chosen preset, or `null` when the user closed the dialog.
 */
export async function selectSettingsPreset<PluginSettings extends object>(
  params: SelectSettingsPresetParams<PluginSettings>
): Promise<null | SettingsPreset<PluginSettings>> {
  return await selectOption({
    app: params.app,
    message: createFragment((f) => {
      const listEl = f.createEl('ul');
      for (const preset of params.presets) {
        const itemEl = listEl.createEl('li');
        itemEl.createEl('strong', { text: preset.name });
        itemEl.appendText(`: ${preset.description}`);
      }
    }),
    options: params.presets.map((preset) => ({ text: preset.name, value: preset })),
    title: t(($) => $.obsidianLib.settingsPresets.selectTitle)
  });
}

/**
 * Shows which settings a preset would change, from what to what, and asks whether to apply it.
 *
 * @param params - The {@link ShouldApplySettingsPresetParams}.
 * @returns Whether the user agreed.
 */
export async function shouldApplySettingsPreset(params: ShouldApplySettingsPresetParams): Promise<boolean> {
  return await confirm({
    app: params.app,
    message: createFragment((f) => {
      f.appendText(t(($) => $.obsidianLib.settingsPresets.confirmMessage));
      f.append(createSettingsPresetChangeList(params.changes));
    }),
    okButtonText: t(($) => $.obsidianLib.settingsPresets.apply),
    title: params.presetName
  });
}
