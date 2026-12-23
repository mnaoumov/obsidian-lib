/**
 * @file
 *
 * The user's command switches: whether a plugin's context-menu commands are grouped under one submenu entry,
 * which of them a context menu offers at all, and which of the plugin's commands the command palette offers.
 *
 * `PluginSettingsTabComponent` owns them and stores them in the plugin's `data.json`; command handlers read
 * them at menu time, and `CommandHandlerComponent` applies them to the palette, through {@link CommandSwitches}, a
 * read-only view, so neither ever writes them.
 */

import type { DisposableEx } from '@mnaoumov/typescript-lib/disposable';

/**
 * A read-only view of the user's command switches, read by command handlers each time a menu is built.
 */
export interface CommandSwitches {
  /**
   * Whether the user's switches let a command into the context menus.
   *
   * A command hidden here still runs from the command palette and its hotkeys; {@link isCommandShownInPalette}
   * governs those.
   *
   * @param commandId - The command id, without the plugin-id prefix Obsidian adds.
   * @returns Whether the context menus may offer the command.
   */
  readonly isCommandShownInMenus: (commandId: string) => boolean;

  /**
   * Whether the user's switches let a command into the command palette.
   *
   * A command hidden here is not registered with Obsidian at all, so its hotkeys do nothing either. The context menus
   * still offer it, unless {@link isCommandShownInMenus} says otherwise.
   *
   * @param commandId - The command id, without the plugin-id prefix Obsidian adds.
   * @returns Whether the command palette may offer the command.
   */
  readonly isCommandShownInPalette: (commandId: string) => boolean;

  /**
   * Calls back each time the switches changed, whether the user flipped one or the stored settings were loaded,
   * reloaded, imported or reset.
   *
   * @param callback - Called after the switches changed.
   * @returns A {@link DisposableEx} that stops the calls.
   */
  readonly onChanged: (callback: () => void) => DisposableEx;

  /**
   * Whether the plugin's context-menu commands are grouped under one submenu entry.
   */
  readonly shouldAddCommandsToSubmenu: boolean;
}

/**
 * The stored form of the command switches, kept under {@link COMMAND_SWITCHES_RECORD_KEY} of the library's
 * reserved `data.json` record.
 *
 * A wire format between plugin versions and devices: fields are only ever added, and an absent field means
 * the default, so a reset deletes rather than writes a default.
 */
export interface CommandSwitchesRecord {
  /**
   * The ids of the commands the user took out of the context menus.
   */
  readonly hiddenCommandIds?: readonly string[];

  /**
   * The ids of the commands the user took out of the command palette.
   */
  readonly hiddenPaletteCommandIds?: readonly string[];

  /**
   * The user's submenu choice, absent while the plugin's default applies.
   */
  readonly shouldAddCommandsToSubmenu?: boolean;
}

/**
 * The key of the command switches inside the library's reserved `data.json` record.
 */
export const COMMAND_SWITCHES_RECORD_KEY = 'commandSwitches';

/**
 * Reads a stored command switches record, dropping whatever part of it is malformed.
 *
 * @param value - The stored value, as read from `data.json`.
 * @returns The record, with only its well-formed fields.
 */
export function parseCommandSwitchesRecord(value: unknown): CommandSwitchesRecord {
  if (typeof value !== 'object' || value === null) {
    return {};
  }

  const record = value as Record<string, unknown>;
  const hiddenCommandIds = parseCommandIds(record['hiddenCommandIds']);
  const hiddenPaletteCommandIds = parseCommandIds(record['hiddenPaletteCommandIds']);
  const shouldAddCommandsToSubmenu = typeof record['shouldAddCommandsToSubmenu'] === 'boolean' ? record['shouldAddCommandsToSubmenu'] : undefined;

  return {
    ...(hiddenCommandIds.length > 0 && { hiddenCommandIds }),
    ...(hiddenPaletteCommandIds.length > 0 && { hiddenPaletteCommandIds }),
    ...(shouldAddCommandsToSubmenu !== undefined && { shouldAddCommandsToSubmenu })
  };
}

function parseCommandIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
}
