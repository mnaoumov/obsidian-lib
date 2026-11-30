/**
 * @file
 *
 * Component that registers a plugin settings tab with Obsidian, and the command switches that come with it.
 */

import type {
  Plugin,
  PluginSettingTab
} from 'obsidian';

import type { CommandHandlerComponent } from '../command-handlers/command-handler-component.ts';

import { PluginSettingsTabBase } from '../plugin/plugin-settings-tab.ts';
import { ComponentEx } from './component-ex.ts';

interface PluginSettingsTabComponentConstructorParams {
  /**
   * The component that registers the plugin's commands, whose context-menu commands the command switches list.
   *
   * Without it there are no command switches, whatever {@link shouldRegisterCommandSwitches} says.
   */
  readonly commandHandlerComponent?: CommandHandlerComponent | undefined;

  /**
   * Whether the plugin's context-menu commands are grouped under one submenu entry while the user has not chosen.
   *
   * @default `true`
   */
  readonly defaultShouldAddCommandsToSubmenu?: boolean | undefined;
  readonly plugin: Plugin;
  readonly pluginSettingsTab: PluginSettingTab;

  /**
   * Whether to give the tab a `Commands and menus` section, where the user groups the plugin's context-menu
   * commands under one submenu entry and shows or hides each of them, and to apply those switches to the menus.
   *
   * Takes effect only with a {@link commandHandlerComponent} and a tab built on `PluginSettingsTabBase`, which
   * stores the switches. `false` leaves the tab and the menus exactly as the plugin built them.
   *
   * @default `true`
   */
  readonly shouldRegisterCommandSwitches?: boolean | undefined;
}

/**
 * Wraps a {@link PluginSettingTab} and registers it with Obsidian on load.
 *
 * With a command handler component it also attaches the user's command switches: a `Commands and menus` section
 * in the tab, and the menu-time filtering and submenu grouping the command handlers apply.
 */
export class PluginSettingsTabComponent extends ComponentEx {
  /**
   * The component whose context-menu commands the command switches list, if any.
   */
  protected readonly commandHandlerComponent: CommandHandlerComponent | null;

  /**
   * Whether the commands are grouped under one submenu entry while the user has not chosen.
   */
  protected readonly defaultShouldAddCommandsToSubmenu: boolean;

  /**
   * The plugin the settings tab is registered with.
   */
  protected readonly plugin: Plugin;

  /**
   * The plugin settings tab wrapped and registered with Obsidian on load.
   */
  protected readonly pluginSettingsTab: PluginSettingTab;

  /**
   * Whether to attach the command switches.
   */
  protected readonly shouldRegisterCommandSwitches: boolean;

  /**
   * Creates a new plugin settings tab component.
   *
   * @param params - The plugin settings tab component constructor parameters.
   */
  public constructor(params: PluginSettingsTabComponentConstructorParams) {
    super();
    this.plugin = params.plugin;
    this.pluginSettingsTab = params.pluginSettingsTab;
    this.commandHandlerComponent = params.commandHandlerComponent ?? null;
    this.defaultShouldAddCommandsToSubmenu = params.defaultShouldAddCommandsToSubmenu ?? true;
    this.shouldRegisterCommandSwitches = params.shouldRegisterCommandSwitches ?? true;
  }

  /**
   * Attaches the command switches, when they apply, then registers the settings tab with Obsidian.
   *
   * The switches are attached first because Obsidian builds the tab's setting definitions as the tab is added, to
   * index them for search.
   */
  public override onload(): void {
    this.attachCommandSwitches();
    this.plugin.addSettingTab(this.pluginSettingsTab);
  }

  /**
   * Detaches the command switches, so the menus fall back to the plugin's plain registrations.
   */
  public override onunload(): void {
    if (this.pluginSettingsTab instanceof PluginSettingsTabBase) {
      this.pluginSettingsTab.detachCommandSwitches();
    }
    this.commandHandlerComponent?.setCommandSwitches(null);
  }

  private attachCommandSwitches(): void {
    if (!this.shouldRegisterCommandSwitches || !this.commandHandlerComponent || !(this.pluginSettingsTab instanceof PluginSettingsTabBase)) {
      return;
    }

    this.commandHandlerComponent.setCommandSwitches(this.pluginSettingsTab.attachCommandSwitches({
      commandHandlerComponent: this.commandHandlerComponent,
      defaultShouldAddCommandsToSubmenu: this.defaultShouldAddCommandsToSubmenu
    }));
  }
}
