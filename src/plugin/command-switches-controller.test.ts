/**
 * @file
 *
 * Tests for {@link CommandSwitchesController}.
 */

import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type {
  CommandHandlerComponent,
  MenuCommandInfo
} from '../command-handlers/command-handler-component.ts';
import type { PluginSettingsComponentBase } from '../components/plugin-settings-component.ts';

import { CommandSwitchesController } from './command-switches-controller.ts';

interface Fixture {
  readonly controller: CommandSwitchesController;
  readonly stored: () => unknown;
}

function createFixture(initialRecord?: unknown, shouldAddCommandsToSubmenuByDefault = true): Fixture {
  let record = initialRecord;
  const menuCommands: MenuCommandInfo[] = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
  const pluginSettingsComponent = castTo<PluginSettingsComponentBase<object>>({
    getLibraryRecordValue: (): unknown => record,
    setLibraryRecordValue: vi.fn((_key: string, value: unknown) => {
      record = value;
      return noopAsync();
    })
  });
  const controller = new CommandSwitchesController({
    commandHandlerComponent: castTo<CommandHandlerComponent>({ getMenuCommands: () => menuCommands }),
    defaultShouldAddCommandsToSubmenu: shouldAddCommandsToSubmenuByDefault,
    pluginSettingsComponent
  });
  return { controller, stored: () => record };
}

describe('CommandSwitchesController', () => {
  it('should show every command and use the plugin default while nothing is stored', () => {
    const { controller } = createFixture();
    expect(controller.isCommandShownInMenus('a')).toBe(true);
    expect(controller.shouldAddCommandsToSubmenu).toBe(true);
    expect(createFixture(undefined, false).controller.shouldAddCommandsToSubmenu).toBe(false);
    expect(controller.getMenuCommands()).toEqual([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]);
  });

  it('should store the submenu choice and per-command visibility', async () => {
    const { controller, stored } = createFixture();
    await controller.setShouldAddCommandsToSubmenu(false);
    expect(controller.shouldAddCommandsToSubmenu).toBe(false);

    await controller.setCommandShownInMenus('a', false);
    expect(controller.isCommandShownInMenus('a')).toBe(false);
    expect(stored()).toEqual({ hiddenCommandIds: ['a'], shouldAddCommandsToSubmenu: false });

    await controller.setCommandShownInMenus('a', true);
    expect(controller.isCommandShownInMenus('a')).toBe(true);
    expect(stored()).toEqual({ shouldAddCommandsToSubmenu: false });
  });

  it('should hide every listed command, keeping ids hidden before, and reset to the empty record', async () => {
    const { controller, stored } = createFixture({ hiddenCommandIds: ['gone'] });
    await controller.hideAll();
    expect(stored()).toEqual({ hiddenCommandIds: ['gone', 'a', 'b'] });

    await controller.reset();
    expect(stored()).toBeUndefined();
    expect(controller.isCommandShownInMenus('a')).toBe(true);
  });
});
