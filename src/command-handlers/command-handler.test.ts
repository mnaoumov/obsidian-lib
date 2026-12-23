/**
 * @file
 *
 * Tests for {@link CommandHandler}.
 */

import type { DisposableEx } from '@mnaoumov/typescript-lib/disposable';
import type { Command } from 'obsidian';

import { CallbackDisposable } from '@mnaoumov/typescript-lib/disposable';
import { noop } from '@mnaoumov/typescript-lib/function';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type {
  CommandHandlerConstructorParams,
  CommandHandlerRegistrationContext
} from './command-handler.ts';
import type { CommandSwitches } from './command-switches.ts';

import {
  CommandHandler,
  isMethodOverridden
} from './command-handler.ts';

class TestCommandHandler extends CommandHandler {
  public override buildCommand(): Command {
    return {
      icon: this.icon,
      id: this.id,
      name: this.name
    };
  }

  public exposeIsShownInMenus(): boolean {
    return this.isShownInMenus();
  }

  public exposeSwitchesSubmenu(): boolean | null {
    return this.getCommandSwitchesShouldAddCommandToSubmenu();
  }
}

class OverridingCommandHandler extends TestCommandHandler {
  public override isMenuCommand(): boolean {
    return true;
  }
}

function createContext(): CommandHandlerRegistrationContext {
  return {
    activeFileProvider: { getActiveFile: () => null },
    menuEventRegistrar: {
      registerEditorMenuEventHandler: vi.fn(),
      registerFileMenuEventHandler: vi.fn(),
      registerFilesMenuEventHandler: vi.fn(),
      registerMarkdownViewportMenuEventHandler: vi.fn()
    },
    pluginName: 'Test Plugin'
  };
}

function createParams(overrides?: Partial<CommandHandlerConstructorParams>): CommandHandlerConstructorParams {
  return {
    icon: 'test-icon',
    id: 'test-id',
    name: 'Test Command',
    ...overrides
  };
}

describe('CommandHandler', () => {
  it('should build a command from handler properties', () => {
    const handler = new TestCommandHandler(createParams({
      icon: 'wand',
      id: 'my-cmd',
      name: 'My Command'
    }));

    const command = handler.buildCommand();
    expect(command.id).toBe('my-cmd');
    expect(command.name).toBe('My Command');
    expect(command.icon).toBe('wand');
  });

  it('should have a no-op default onRegistered', async () => {
    const handler = new TestCommandHandler(createParams());
    await expect(handler.onRegistered(createContext())).resolves.toBeUndefined();
  });

  it('should throw when the same instance is registered twice', async () => {
    const handler = new TestCommandHandler(createParams({ id: 'my-cmd' }));
    await handler.onRegistered(createContext());

    await expect(handler.onRegistered(createContext())).rejects.toThrow(
      'Command handler \'my-cmd\' is already registered.'
    );
  });

  it('should not be a menu command by default', () => {
    expect(new TestCommandHandler(createParams()).isMenuCommand()).toBe(false);
  });

  it('should show the command and leave the submenu alone while no switches are attached', async () => {
    const handler = new TestCommandHandler(createParams());
    expect(handler.exposeIsShownInMenus()).toBe(true);
    expect(handler.exposeSwitchesSubmenu()).toBeNull();

    await handler.onRegistered({ ...createContext(), commandSwitchesProvider: () => null });
    expect(handler.exposeIsShownInMenus()).toBe(true);
    expect(handler.exposeSwitchesSubmenu()).toBeNull();
  });

  it('should read the attached switches at call time', async () => {
    let switches: CommandSwitches | null = null;
    const handler = new TestCommandHandler(createParams({ id: 'my-cmd' }));
    await handler.onRegistered({ ...createContext(), commandSwitchesProvider: () => switches });

    const isCommandShownInMenus = vi.fn(() => false);
    switches = { isCommandShownInMenus, isCommandShownInPalette: (): boolean => true, onChanged: (): DisposableEx => new CallbackDisposable({ callback: noop }), shouldAddCommandsToSubmenu: false };
    expect(handler.exposeIsShownInMenus()).toBe(false);
    expect(isCommandShownInMenus).toHaveBeenCalledWith('my-cmd');
    expect(handler.exposeSwitchesSubmenu()).toBe(false);
  });
});

describe('isMethodOverridden', () => {
  it('should tell an overriding subclass from the base implementation', () => {
    expect(isMethodOverridden(new TestCommandHandler(createParams()), TestCommandHandler, 'isMenuCommand')).toBe(false);
    expect(isMethodOverridden(new OverridingCommandHandler(createParams()), TestCommandHandler, 'isMenuCommand')).toBe(true);
  });
});
