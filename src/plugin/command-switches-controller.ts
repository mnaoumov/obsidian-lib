/**
 * @file
 *
 * Reads and writes the user's command switches, stored in the plugin's `data.json` beside its own settings.
 */

import type { DisposableEx } from '@mnaoumov/typescript-lib/disposable';

import { CallbackDisposable } from '@mnaoumov/typescript-lib/disposable';

import type {
  CommandHandlerComponent,
  MenuCommandInfo,
  PaletteCommandInfo
} from '../command-handlers/command-handler-component.ts';
import type {
  CommandSwitches,
  CommandSwitchesRecord
} from '../command-handlers/command-switches.ts';
import type { PluginSettingsComponentBase } from '../components/plugin-settings-component.ts';

import {
  COMMAND_SWITCHES_RECORD_KEY,
  parseCommandSwitchesRecord
} from '../command-handlers/command-switches.ts';

/**
 * Parameters for {@link CommandSwitchesController}.
 */
export interface CommandSwitchesControllerConstructorParams {
  /**
   * The component that registered the commands the switches list.
   */
  readonly commandHandlerComponent: CommandHandlerComponent;

  /**
   * Whether the commands are grouped under one submenu entry while the user has not chosen.
   */
  readonly defaultShouldAddCommandsToSubmenu: boolean;

  /**
   * The settings component whose `data.json` stores the switches.
   */
  readonly pluginSettingsComponent: PluginSettingsComponentBase<object>;
}

/**
 * The user's command switches, read by command handlers at menu time and written by the settings tab.
 */
export class CommandSwitchesController implements CommandSwitches {
  /**
   * Whether the plugin's context-menu commands are grouped under one submenu entry: the user's choice, else the
   * plugin's default.
   *
   * @returns Whether to group the commands under a submenu.
   */
  public get shouldAddCommandsToSubmenu(): boolean {
    return this.record.shouldAddCommandsToSubmenu ?? this.defaultShouldAddCommandsToSubmenu;
  }

  private readonly commandHandlerComponent: CommandHandlerComponent;

  private readonly defaultShouldAddCommandsToSubmenu: boolean;
  private readonly pluginSettingsComponent: PluginSettingsComponentBase<object>;
  private get record(): CommandSwitchesRecord {
    return parseCommandSwitchesRecord(this.pluginSettingsComponent.getLibraryRecordValue(COMMAND_SWITCHES_RECORD_KEY));
  }

  /**
   * Creates the controller.
   *
   * @param params - The parameters.
   */
  public constructor(params: CommandSwitchesControllerConstructorParams) {
    this.commandHandlerComponent = params.commandHandlerComponent;
    this.defaultShouldAddCommandsToSubmenu = params.defaultShouldAddCommandsToSubmenu;
    this.pluginSettingsComponent = params.pluginSettingsComponent;
  }

  /**
   * The context-menu commands the switches list, in registration order.
   *
   * @returns The commands.
   */
  public getMenuCommands(): readonly MenuCommandInfo[] {
    return this.commandHandlerComponent.getMenuCommands();
  }

  /**
   * The commands the switches list for the command palette, in registration order.
   *
   * @returns The commands.
   */
  public getPaletteCommands(): readonly PaletteCommandInfo[] {
    return this.commandHandlerComponent.getPaletteCommands();
  }

  /**
   * Takes every listed command out of the context menus. The command palette keeps them.
   *
   * @returns A {@link Promise} that resolves when the switches are saved.
   */
  public async hideAll(): Promise<void> {
    const hiddenCommandIds = new Set(this.record.hiddenCommandIds);
    for (const menuCommand of this.getMenuCommands()) {
      hiddenCommandIds.add(menuCommand.id);
    }
    await this.save({ ...this.record, hiddenCommandIds: [...hiddenCommandIds] });
  }

  /**
   * Takes every listed command out of the command palette, which stops their hotkeys too. The context menus keep them.
   *
   * @returns A {@link Promise} that resolves when the switches are saved.
   */
  public async hideAllInPalette(): Promise<void> {
    const hiddenPaletteCommandIds = new Set(this.record.hiddenPaletteCommandIds);
    for (const paletteCommand of this.getPaletteCommands()) {
      hiddenPaletteCommandIds.add(paletteCommand.id);
    }
    await this.save({ ...this.record, hiddenPaletteCommandIds: [...hiddenPaletteCommandIds] });
  }

  /**
   * Whether the user's switches let a command into the context menus.
   *
   * @param commandId - The command id, without the plugin-id prefix.
   * @returns Whether the context menus may offer the command.
   */
  public isCommandShownInMenus(commandId: string): boolean {
    return !(this.record.hiddenCommandIds ?? []).includes(commandId);
  }

  /**
   * Whether the user's switches let a command into the command palette.
   *
   * @param commandId - The command id, without the plugin-id prefix.
   * @returns Whether the command palette may offer the command.
   */
  public isCommandShownInPalette(commandId: string): boolean {
    return !(this.record.hiddenPaletteCommandIds ?? []).includes(commandId);
  }

  /**
   * Calls back each time the stored switches may have changed.
   *
   * @param callback - Called after the record holding the switches changed.
   * @returns A {@link DisposableEx} that stops the calls.
   */
  public onChanged(callback: () => void): DisposableEx {
    const eventRef = this.pluginSettingsComponent.on('libraryRecordChange', callback);
    return new CallbackDisposable({
      callback: (): void => {
        eventRef.asyncEventSource.offref(eventRef);
      }
    });
  }

  /**
   * Calls back each time the lists {@link getMenuCommands} and {@link getPaletteCommands} answer with changed.
   *
   * @param callback - Called after the lists changed, once per command.
   * @returns A {@link DisposableEx} that stops the calls.
   */
  public onCommandsChanged(callback: () => void): DisposableEx {
    return this.commandHandlerComponent.onCommandsChanged(callback);
  }

  /**
   * Puts every switch back on its default: every command shown in the menus and the palette, and the plugin's submenu default.
   *
   * @returns A {@link Promise} that resolves when the switches are saved.
   */
  public async reset(): Promise<void> {
    await this.save({});
  }

  /**
   * Shows or hides one command in the context menus.
   *
   * @param commandId - The command id, without the plugin-id prefix.
   * @param isShown - Whether the context menus may offer the command.
   * @returns A {@link Promise} that resolves when the switches are saved.
   */
  public async setCommandShownInMenus(commandId: string, isShown: boolean): Promise<void> {
    const hiddenCommandIds = (this.record.hiddenCommandIds ?? []).filter((id) => id !== commandId);
    if (!isShown) {
      hiddenCommandIds.push(commandId);
    }
    await this.save({ ...this.record, hiddenCommandIds });
  }

  /**
   * Shows or hides one command in the command palette.
   *
   * @param commandId - The command id, without the plugin-id prefix.
   * @param isShown - Whether the command palette may offer the command.
   * @returns A {@link Promise} that resolves when the switches are saved.
   */
  public async setCommandShownInPalette(commandId: string, isShown: boolean): Promise<void> {
    const hiddenPaletteCommandIds = (this.record.hiddenPaletteCommandIds ?? []).filter((id) => id !== commandId);
    if (!isShown) {
      hiddenPaletteCommandIds.push(commandId);
    }
    await this.save({ ...this.record, hiddenPaletteCommandIds });
  }

  /**
   * Sets whether the plugin's context-menu commands are grouped under one submenu entry.
   *
   * @param shouldAddCommandsToSubmenu - Whether to group them.
   * @returns A {@link Promise} that resolves when the switches are saved.
   */
  public async setShouldAddCommandsToSubmenu(shouldAddCommandsToSubmenu: boolean): Promise<void> {
    await this.save({ ...this.record, shouldAddCommandsToSubmenu });
  }

  private async save(record: CommandSwitchesRecord): Promise<void> {
    // Parsed again so an empty list is dropped, and an empty record deletes the entry: an absent entry is the default.
    const normalizedRecord = parseCommandSwitchesRecord(record);
    await this.pluginSettingsComponent.setLibraryRecordValue(
      COMMAND_SWITCHES_RECORD_KEY,
      Object.keys(normalizedRecord).length === 0 ? undefined : normalizedRecord
    );
  }
}
