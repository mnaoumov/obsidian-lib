/**
 * @file
 *
 * Base class and interfaces for command handlers.
 */

import type {
  Command,
  IconName,
  Menu
} from 'obsidian';

import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';

import type { ActiveFileProvider } from '../active-file-provider.ts';
import type { MenuEventRegistrar } from '../menu-event-registrar.ts';
import type { CommandSwitches } from './command-switches.ts';

import {
  DEFAULT_CONTRIBUTION_ORDER,
  resolveContributionOrderKey
} from '../contribution-order.ts';
import { placeMenuSection } from '../menu-section-order.ts';

/**
 * Parameters for creating a command handler.
 */
export interface CommandHandlerConstructorParams {
  /**
   * The icon for the command.
   */
  readonly icon: IconName;

  /**
   * The ID of the command.
   */
  readonly id: string;

  /**
   * The display name of the command.
   */
  readonly name: string;
}

/**
 * Context provided to command handlers during registration.
 */
export interface CommandHandlerRegistrationContext {
  /**
   * Provider for accessing the currently active file.
   */
  readonly activeFileProvider: ActiveFileProvider;

  /**
   * Resolves the user's command switches, read at menu time rather than captured, because they are attached
   * and detached with the settings tab component. Omitted, the handler behaves as if none were attached.
   */
  readonly commandSwitchesProvider?: CommandSwitchesProvider | undefined;

  /**
   * Registrar for menu event handlers.
   */
  readonly menuEventRegistrar: MenuEventRegistrar;

  /**
   * The name of the plugin that owns this command.
   */
  readonly pluginName: string;

  /**
   * Overrides the handler's own `shouldAddCommandToSubmenu`, or `undefined` to leave it alone.
   *
   * A menu surface that already wraps every contributed item in a plugin-titled parent entry — such as
   * `NotebookNavigatorMenuEventRegistrarComponent` — sets this to `false`, because a handler declaring
   * a section submenu of its own would make `Menu.sort()` nest a second plugin-titled entry inside the
   * first. Only `AbstractFileCommandHandler` reads it: the surfaces that need it bridge file and
   * folder menus, never the editor menu.
   */
  readonly shouldAddCommandToSubmenu?: boolean | undefined;
}

/**
 * Resolves the user's command switches at the moment a menu is built.
 *
 * @returns The switches, or `null` while none are attached, in which case the handler behaves as it always has.
 */
export type CommandSwitchesProvider = () => CommandSwitches | null;

/**
 * Base class for command handlers.
 *
 * Unlike the Obsidian {@link Command} interface, handlers are never mutated by Obsidian.
 * The {@link buildCommand} method produces a plain {@link Command} object for registration.
 */
export abstract class CommandHandler {
  /**
   * The icon for the command.
   */
  protected readonly icon: IconName;

  /**
   * The ID of the command.
   */
  protected readonly id: string;

  /**
   * The display name of the command.
   */
  protected readonly name: string;

  /**
   * Gets the plugin name.
   *
   * @returns The plugin name.
   */
  protected get pluginName(): string {
    return ensureNonNullable(this._pluginName);
  }

  private _commandSwitchesProvider?: CommandSwitchesProvider | undefined;

  private _pluginName?: string;

  /**
   * Creates a new command handler.
   *
   * @param params - The parameters for the command handler.
   */
  public constructor(params: CommandHandlerConstructorParams) {
    this.icon = params.icon;
    this.id = params.id;
    this.name = params.name;
  }

  /**
   * Builds a plain Obsidian {@link Command} object for registration.
   *
   * @returns A new {@link Command} object. Obsidian may mutate this object after registration.
   */
  public abstract buildCommand(): Command;

  /**
   * Whether the command leads to the plugin's community (a bug report, a feature request, a discussion), and so gets
   * its row among the command switches in a group of its own.
   *
   * @returns Whether the command is a community command. `false` by default.
   */
  public isCommunityCommand(): boolean {
    return false;
  }

  /**
   * Whether the command can appear in a context menu, and so gets a show/hide row among the command switches.
   *
   * `false` here; the editor and file handlers answer whether a subclass overrides one of their menu hooks,
   * because a handler that overrides none never adds a menu item.
   *
   * @returns Whether the command is a context-menu command.
   */
  public isMenuCommand(): boolean {
    return false;
  }

  /**
   * Called after the command has been registered with Obsidian.
   * Subclasses use the provided context to register menu event handlers.
   *
   * Throws when the same instance is registered twice. A handler stores per-registration state — the
   * plugin name here, the active-file provider and the submenu override in `AbstractFileCommandHandler`,
   * plus whatever a subclass records — and the menu closures registered here read that state on demand, at
   * menu-render time. So a second registration silently rewrites what the first registration's closures
   * will see. `CommandHandlerComponent` registers a handler set once per menu surface, which is why
   * `CommandHandlerFactory` must build FRESH instances on every call; this guard turns a factory that
   * hands out shared instances into a loud failure instead of a wrong context menu.
   *
   * @param context - The registration context providing runtime capabilities.
   */
  public async onRegistered(context: CommandHandlerRegistrationContext): Promise<void> {
    await noopAsync();
    if (this._pluginName !== undefined) {
      throw new Error(
        `Command handler '${this.id}' is already registered. A command handler instance cannot be registered twice - the command handler factory must build fresh instances on every call.`
      );
    }

    this._pluginName = context.pluginName;
    this._commandSwitchesProvider = context.commandSwitchesProvider;
  }

  /**
   * The submenu answer of the user's command switches.
   *
   * @returns Whether to group the plugin's menu commands under one submenu entry, or `null` while no switches are
   * attached.
   */
  protected getCommandSwitchesShouldAddCommandToSubmenu(): boolean | null {
    return this._commandSwitchesProvider?.()?.shouldAddCommandsToSubmenu ?? null;
  }

  /**
   * The place of this command's own menu section among the sections other plugins add to the same menu: lower comes
   * first, and ties go by plugin id, never by the order the plugins loaded. A section Obsidian declares, such as
   * `action`, keeps Obsidian's place.
   *
   * @returns The order. {@link DEFAULT_CONTRIBUTION_ORDER} by default.
   */
  protected getMenuSectionOrder(): number {
    return DEFAULT_CONTRIBUTION_ORDER;
  }

  /**
   * Whether the user's command switches let this command into the context menus. Always `true` while no
   * switches are attached.
   *
   * @returns Whether a context menu may offer the command.
   */
  protected isShownInMenus(): boolean {
    return this._commandSwitchesProvider?.()?.isCommandShownInMenus(this.id) ?? true;
  }

  /**
   * Places the command's own menu section among the sections of other plugins, by {@link getMenuSectionOrder}.
   *
   * @param menu - The menu the item goes into.
   * @param section - The item's section.
   */
  protected placeMenuSection(menu: Menu, section: string): void {
    placeMenuSection(menu, section, resolveContributionOrderKey({ order: this.getMenuSectionOrder() }));
  }
}

/**
 * Whether an instance overrides a method its base class declares.
 *
 * @param instance - The instance.
 * @param baseClass - The class whose own implementation counts as not overridden.
 * @param methodName - The method name.
 * @returns Whether the instance's method is not the base class's own.
 */
export function isMethodOverridden(instance: object, baseClass: abstract new (...arguments_: never[]) => object, methodName: string): boolean {
  // `Reflect.get` because the methods asked about are `protected`, which a typed index cannot name.
  const instanceMethod: unknown = Reflect.get(instance, methodName);
  const baseMethod: unknown = Reflect.get(baseClass.prototype, methodName);
  return instanceMethod !== baseMethod;
}
