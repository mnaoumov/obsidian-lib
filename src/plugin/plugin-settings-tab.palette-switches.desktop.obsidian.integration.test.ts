/**
 * @file
 *
 * Desktop-only integration test of the palette switches: turning a command's switch off in the settings tab takes the
 * command out of Obsidian's registry, so its hotkeys do nothing, and turning it on again brings both back, the default
 * hotkey as well as one the user assigned.
 *
 * Only a real Obsidian shows this: the mock plugin neither prefixes command ids nor keeps a hotkey manager.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import type {
  Command,
  SettingDefinitionItem
} from 'obsidian';

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { PluginEventMap } from './plugin-event-source.ts';

interface PaletteSwitchResult {
  readonly hidden: PaletteSwitchState;
  readonly restored: PaletteSwitchState;
  readonly shown: PaletteSwitchState;
  readonly storedRecordWhileHidden: unknown;
}

interface PaletteSwitchState {
  readonly customHotkeyRunCount: number;
  readonly defaultHotkeyRunCount: number;
  readonly isListed: boolean;
  readonly name: null | string;
}

describe('Palette command switches', () => {
  it('should take a command and its hotkeys away and bring them back', async () => {
    // Under the transport's ~30s per-closure cap, not at it: two 5 s waits for the registry and six 500 ms sleeps.
    const result = await evalInObsidian({
      async callback({ app, lib }): Promise<PaletteSwitchResult> {
        const {
          AppActiveFileProvider,
          AsyncEvents,
          clickElement,
          CommandHandlerComponent,
          ensureNonNullable,
          GlobalCommandHandler,
          MenuEventRegistrarComponent,
          noopAsync,
          PluginCommandRegistrar,
          PluginSettingsComponentBase,
          PluginSettingsTabBase,
          PluginSettingsTabComponent,
          pressKey,
          sleep,
          waitUntil
        } = lib;

        const HARNESS_PLUGIN_ID = 'obsidian-lib-integration-test';
        const COMMAND_ID = 'palette-switch-command';
        const COMMAND_NAME = 'Palette switch command';
        const FULL_COMMAND_ID = `${HARNESS_PLUGIN_ID}:${COMMAND_ID}`;
        const KEY_SETTLE_IN_MILLISECONDS = 500;
        const WAIT_TIMEOUT_IN_MILLISECONDS = 5000;

        class ProbeSettings {
          public isEnabled = false;
        }

        class PluginEventSourceStub extends AsyncEvents<PluginEventMap> {}

        class SwitchesTab extends PluginSettingsTabBase<ProbeSettings> {
          public override getSettingDefinitionItems(): SettingDefinitionItem[] {
            return [this.settingEx({
              name: 'Own row',
              render: (setting) => {
                setting.setDesc('Makes the tab declarative.');
              }
            })];
          }
        }

        let runCount = 0;

        class PaletteCommandHandler extends GlobalCommandHandler {
          public override buildCommand(): Command {
            return { ...super.buildCommand(), hotkeys: [{ key: 'F8', modifiers: ['Mod', 'Shift', 'Alt'] }] };
          }

          protected override async execute(): Promise<void> {
            runCount++;
            await noopAsync();
          }
        }

        const plugin = ensureNonNullable(app.plugins.getPlugin(HARNESS_PLUGIN_ID));
        let data: unknown = null;
        const pluginSettingsComponent = new PluginSettingsComponentBase<ProbeSettings>({
          dataHandler: {
            loadData: async (): Promise<unknown> => {
              await noopAsync();
              return data;
            },
            saveData: async (newData): Promise<void> => {
              await noopAsync();
              data = newData;
            }
          },
          pluginEventSource: new PluginEventSourceStub(),
          pluginSettingsClass: ProbeSettings
        });
        const menuEventRegistrar = new MenuEventRegistrarComponent(app);
        const commandHandlerComponent = new CommandHandlerComponent({
          activeFileProvider: new AppActiveFileProvider(app),
          commandRegistrar: new PluginCommandRegistrar(plugin),
          menuEventRegistrar,
          pluginName: plugin.manifest.name
        });
        const tab = new SwitchesTab({ plugin, pluginSettingsComponent });
        const tabComponent = new PluginSettingsTabComponent({
          commandHandlerComponent,
          plugin,
          pluginSettingsTab: tab,
          shouldShowChangelogNotice: false
        });

        try {
          await pluginSettingsComponent.loadWithPromises();
          menuEventRegistrar.load();
          commandHandlerComponent.load();
          await commandHandlerComponent.registerCommandHandlers(() => [
            new PaletteCommandHandler({ icon: 'lock', id: COMMAND_ID, name: COMMAND_NAME })
          ]);
          tabComponent.load();

          // The default hotkey first: a customized one replaces it.
          const shown = await readState();
          await toggleSwitch(false);
          const hidden = await readState();
          const storedRecordWhileHidden = pluginSettingsComponent.getLibraryRecordValue('commandSwitches');
          await toggleSwitch(true);
          const restored = await readState();

          return { hidden, restored, shown, storedRecordWhileHidden };
        } finally {
          app.setting.close();
          tabComponent.unload();
          commandHandlerComponent.unload();
          menuEventRegistrar.unload();
          pluginSettingsComponent.unload();
          app.hotkeyManager.removeHotkeys(FULL_COMMAND_ID);
        }

        async function countRuns(key: string): Promise<number> {
          const runCountBefore = runCount;
          await pressKey({ key, modifiers: ['Mod', 'Shift', 'Alt'] });
          await sleep({ milliseconds: KEY_SETTLE_IN_MILLISECONDS });
          return runCount - runCountBefore;
        }

        async function readState(): Promise<PaletteSwitchState> {
          app.hotkeyManager.removeHotkeys(FULL_COMMAND_ID);
          const defaultHotkeyRunCount = await countRuns('F8');
          app.hotkeyManager.setHotkeys(FULL_COMMAND_ID, [{ key: 'F9', modifiers: ['Mod', 'Shift', 'Alt'] }]);
          const customHotkeyRunCount = await countRuns('F9');
          return {
            customHotkeyRunCount,
            defaultHotkeyRunCount,
            isListed: app.commands.listCommands().some((command) => command.id === FULL_COMMAND_ID),
            name: app.commands.commands[FULL_COMMAND_ID]?.name ?? null
          };
        }

        async function toggleSwitch(isShown: boolean): Promise<void> {
          app.setting.open();
          app.setting.openTab(tab);
          const row = [...tab.containerEl.querySelectorAll('.setting-item')]
            .find((element) => element.querySelector('.setting-item-name')?.textContent === COMMAND_NAME);
          await clickElement({ element: ensureNonNullable(row?.querySelector<HTMLElement>('.checkbox-container')) });
          // Before closing: the click is delivered after `clickElement` resolves, and a closed tab would miss it.
          await waitForCommand(isShown);
          app.setting.close();
        }

        async function waitForCommand(isRegistered: boolean): Promise<void> {
          await waitUntil({
            message: isRegistered ? 'the command returns to the registry' : 'the command leaves the registry',
            predicate: () => (app.commands.commands[FULL_COMMAND_ID] !== undefined) === isRegistered,
            timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
          });
        }
      }
    });

    expect(result.shown).toMatchObject({ customHotkeyRunCount: 1, defaultHotkeyRunCount: 1, isListed: true });
    expect(result.shown.name).toContain(': Palette switch command');
    expect(result.hidden).toEqual({ customHotkeyRunCount: 0, defaultHotkeyRunCount: 0, isListed: false, name: null });
    expect(result.storedRecordWhileHidden).toEqual({ hiddenPaletteCommandIds: ['palette-switch-command'] });
    // The same name as before, so the plugin name was not prefixed a second time.
    expect(result.restored).toEqual(result.shown);
  });
});
