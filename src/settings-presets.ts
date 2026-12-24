/**
 * @file
 *
 * Settings presets: named sets of setting values a plugin offers, for a plugin whose defaults deliberately do nothing.
 *
 * A plugin declares them by overriding `PluginSettingsComponentBase.getPresets`. The `Quick setup` row of the settings
 * tab (`PluginSettingsTabBase.quickSetupEx`) and the first-run notice (`FirstRunNoticeComponent`) both read that list.
 *
 * A preset is copied into the user's settings, never linked: a later release that changes a preset changes nobody's
 * saved settings.
 */

import { toJson } from '@mnaoumov/typescript-lib/object-utils';

import { t } from './i18n/i18n.ts';

/**
 * A named set of setting values the user can apply at once.
 *
 * @typeParam PluginSettings - The type of the plugin settings.
 */
export interface SettingsPreset<PluginSettings extends object> {
  /**
   * One line saying what the plugin does with these settings.
   */
  readonly description: string;

  /**
   * The id of the preset, unique within the plugin.
   */
  readonly id: string;

  /**
   * Whether this is the preset the first-run notice applies and the `Quick setup` row selects at first. The only preset
   * of a plugin is the recommended one without it.
   *
   * @default `false`
   */
  readonly isRecommended?: boolean;

  /**
   * The name shown to the user.
   */
  readonly name: string;

  /**
   * The settings the preset sets. Every setting it leaves out keeps the user's value.
   */
  readonly settings: Readonly<Partial<PluginSettings>>;
}

/**
 * A setting a preset would change, or has changed.
 */
export interface SettingsPresetChange {
  /**
   * Whether the value before the change is the setting's default.
   */
  readonly isOldValueDefault: boolean;

  /**
   * The name of the setting, as shown to the user.
   */
  readonly name: string;

  /**
   * The value after the change, as shown to the user.
   */
  readonly newValueText: string;

  /**
   * The value before the change, as shown to the user.
   */
  readonly oldValueText: string;

  /**
   * The property name of the setting.
   */
  readonly propertyName: string;
}

/**
 * Thrown when a preset holds a value the plugin's own validation refuses. Nothing was changed.
 */
export class SettingsPresetError extends Error {
  /**
   * The validation message of each refused setting, by the setting's name shown to the user.
   */
  public readonly validationMessages: Readonly<Record<string, string>>;

  /**
   * Creates a {@link SettingsPresetError}.
   *
   * @param validationMessages - The validation message of each refused setting, by the setting's name shown to the user.
   */
  public constructor(validationMessages: Readonly<Record<string, string>>) {
    super(Object.entries(validationMessages).map(([name, validationMessage]) => `${name}: ${validationMessage}`).join('; '));
    this.name = 'SettingsPresetError';
    this.validationMessages = validationMessages;
  }
}

/**
 * Builds the list of changes shown before a preset is applied, and after.
 *
 * @param changes - The changes.
 * @returns The list element.
 */
export function createSettingsPresetChangeList(changes: readonly SettingsPresetChange[]): HTMLElement {
  const listEl = createEl('ul');
  for (const { name, newValueText, oldValueText } of changes) {
    listEl.createEl('li', { text: t(($) => $.obsidianLib.settingsPresets.change, { name, newValue: newValueText, oldValue: oldValueText }) });
  }
  return listEl;
}

/**
 * Formats a setting value for the user: a boolean as `on` or `off`, a text as it is, anything else as JSON.
 *
 * @param value - The value.
 * @returns The text.
 */
export function formatSettingValue(value: unknown): string {
  if (typeof value === 'boolean') {
    return value ? t(($) => $.obsidianLib.settingsPresets.on) : t(($) => $.obsidianLib.settingsPresets.off);
  }
  if (value === '' || value === null || value === undefined || (Array.isArray(value) && value.length === 0)) {
    return t(($) => $.obsidianLib.settingsPresets.empty);
  }
  return typeof value === 'string' ? value : toJson(value, { space: 0 });
}

/**
 * Picks the preset to recommend: the one marked {@link SettingsPreset.isRecommended}, or the only one.
 *
 * @typeParam PluginSettings - The type of the plugin settings.
 * @param presets - The presets.
 * @returns The preset, or `null` when there are several and none is marked, or none at all.
 */
export function getRecommendedSettingsPreset<PluginSettings extends object>(
  presets: readonly SettingsPreset<PluginSettings>[]
): null | SettingsPreset<PluginSettings> {
  const onlyPreset = presets.length === 1 ? presets[0] : undefined;
  return presets.find((preset) => preset.isRecommended === true) ?? onlyPreset ?? null;
}

/**
 * Turns the property name of a setting into words: `shouldHandleRenames` becomes `Should handle renames`.
 *
 * @param propertyName - The property name.
 * @returns The words, with an acronym kept in capitals.
 */
export function humanizeSettingName(propertyName: string): string {
  const words = propertyName
    .replaceAll(/(?<Before>[a-z\d])(?<After>[A-Z])/g, '$<Before> $<After>')
    .replaceAll(/(?<Before>[A-Z])(?<After>[A-Z][a-z])/g, '$<Before> $<After>')
    .split(' ')
    .map((word) => word.length > 1 && word === word.toUpperCase() ? word : word.toLowerCase())
    .join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
