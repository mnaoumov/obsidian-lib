/**
 * @file
 *
 * Tests for {@link CommandSwitchesController}.
 */

import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type {
  CommandHandlerComponent,
  MenuCommandInfo,
  PaletteCommandInfo
} from '../command-handlers/command-handler-component.ts';
import type { PluginSettingsComponentBase } from '../components/plugin-settings-component.ts';

import { CommandSwitchesController } from './command-switches-controller.ts';

interface Fixture {
  readonly controller: CommandSwitchesController;
  readonly offref: ReturnType<typeof vi.fn>;
  readonly on: ReturnType<typeof vi.fn>;
  readonly onCommandsChanged: ReturnType<typeof vi.fn>;
  readonly stored: () => unknown;
}

function createFixture(initialRecord?: unknown, shouldAddCommandsToSubmenuByDefault = true): Fixture {
  let record = initialRecord;
  const offref = vi.fn();
  const on = vi.fn(() => ({ asyncEventSource: { offref } }));
  const onCommandsChanged = vi.fn(() => ({ dispose: noop }));
  const menuCommands: MenuCommandInfo[] = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
  const paletteCommands: PaletteCommandInfo[] = [{ id: 'a', isCommunityCommand: false, name: 'A' }, { id: 'c', isCommunityCommand: true, name: 'C' }];
  const pluginSettingsComponent = castTo<PluginSettingsComponentBase<object>>({
    getLibraryRecordValue: (): unknown => record,
    on,
    setLibraryRecordValue: vi.fn((_key: string, value: unknown) => {
      record = value;
      return noopAsync();
    })
  });
  const controller = new CommandSwitchesController({
    commandHandlerComponent: castTo<CommandHandlerComponent>({ getMenuCommands: () => menuCommands, getPaletteCommands: () => paletteCommands, onCommandsChanged }),
    defaultShouldAddCommandsToSubmenu: shouldAddCommandsToSubmenuByDefault,
    pluginSettingsComponent
  });
  return { controller, offref, on, onCommandsChanged, stored: () => record };
}

describe('CommandSwitchesController', () => {
  it('should show every command and use the plugin default while nothing is stored', () => {
    const { controller } = createFixture();
    expect(controller.isCommandShownInMenus('a')).toBe(true);
    expect(controller.isCommandShownInPalette('a')).toBe(true);
    expect(controller.shouldAddCommandsToSubmenu).toBe(true);
    expect(createFixture(undefined, false).controller.shouldAddCommandsToSubmenu).toBe(false);
    expect(controller.getMenuCommands()).toEqual([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]);
  });

  it('should pass a command subscription on to the command handler component', () => {
    const { controller, onCommandsChanged } = createFixture();
    controller.onCommandsChanged(noop);
    expect(onCommandsChanged).toHaveBeenCalledWith(noop);
  });

  it('should follow the stored record until the subscription is disposed', () => {
    const { controller, offref, on } = createFixture();
    const subscription = controller.onChanged(noop);
    expect(on).toHaveBeenCalledWith('libraryRecordChange', noop);
    expect(offref).not.toHaveBeenCalled();

    subscription.dispose();
    expect(offref).toHaveBeenCalledOnce();
  });

  it('should store the palette visibility apart from the menu visibility', async () => {
    const { controller, stored } = createFixture({ hiddenCommandIds: ['b'] });
    await controller.setCommandShownInPalette('a', false);
    expect(controller.isCommandShownInPalette('a')).toBe(false);
    expect(controller.isCommandShownInMenus('a')).toBe(true);
    expect(stored()).toEqual({ hiddenCommandIds: ['b'], hiddenPaletteCommandIds: ['a'] });

    await controller.setCommandShownInPalette('a', true);
    expect(controller.isCommandShownInPalette('a')).toBe(true);
    expect(stored()).toEqual({ hiddenCommandIds: ['b'] });
  });

  it('should hide every palette command, community ones included, and reset them', async () => {
    const { controller, stored } = createFixture({ hiddenPaletteCommandIds: ['gone'] });
    await controller.hideAllInPalette();
    expect(stored()).toEqual({ hiddenPaletteCommandIds: ['gone', 'a', 'c'] });

    await controller.reset();
    expect(stored()).toBeUndefined();
    expect(controller.isCommandShownInPalette('c')).toBe(true);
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
