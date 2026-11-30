/**
 * @file
 *
 * The user's command switches: whether a plugin's context-menu commands are grouped under one submenu entry,
 * and which of them a context menu offers at all.
 *
 * `PluginSettingsTabComponent` owns them and stores them in the plugin's `data.json`; command handlers read
 * them at menu time through {@link CommandSwitches}, a read-only view, so the menus never write them.
 */

/**
 * A read-only view of the user's command switches, read by command handlers each time a menu is built.
 */
export interface CommandSwitches {
  /**
   * Whether the user's switches let a command into the context menus.
   *
   * A hidden command still runs from the command palette and its hotkeys: the switches govern the menus only.
   *
   * @param commandId - The command id, without the plugin-id prefix Obsidian adds.
   * @returns Whether the context menus may offer the command.
   */
  readonly isCommandShownInMenus: (commandId: string) => boolean;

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
  const hiddenCommandIds = Array.isArray(record['hiddenCommandIds'])
    ? record['hiddenCommandIds'].filter((id): id is string => typeof id === 'string')
    : undefined;
  const shouldAddCommandsToSubmenu = typeof record['shouldAddCommandsToSubmenu'] === 'boolean' ? record['shouldAddCommandsToSubmenu'] : undefined;

  return {
    ...(!(hiddenCommandIds === undefined || hiddenCommandIds.length === 0) && { hiddenCommandIds }),
    ...(shouldAddCommandsToSubmenu !== undefined && { shouldAddCommandsToSubmenu })
  };
}
