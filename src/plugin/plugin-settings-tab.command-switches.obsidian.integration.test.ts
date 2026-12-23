/**
 * @file
 *
 * Integration tests for the command switch rows of {@link PluginSettingsTabBase} in a live Obsidian: a command
 * registered after the settings tab was added gets its row, and loses it once removed.
 *
 * Only a real Obsidian shows the defect this pins: it renders, and searches, the definitions it read when the tab was
 * added, while the mock `PluginSettingTab` keeps none.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import type { SettingDefinitionItem } from 'obsidian';

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { PluginSettingsComponentBase } from '../components/plugin-settings-component.ts';

interface CommandSwitchRowsResult {
  readonly rowCountAfterDispose: number;
  readonly rowCountAfterRegister: number;
  readonly rowCountInitially: number;
  readonly rowCountWhenRegisteredWhileOpen: number;
  readonly rowNamesAfterRegister: readonly string[];
}

describe('PluginSettingsTabBase command switch rows', () => {
  it('should follow the commands registered and removed after the tab was added', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib }): Promise<CommandSwitchRowsResult> {
        const {
          AppActiveFileProvider,
          castTo,
          CommandHandlerComponent,
          GlobalCommandHandler,
          MenuEventRegistrarComponent,
          noopAsync,
          PluginCommandRegistrar,
          PluginSettingsTabBase,
          PluginSettingsTabComponent,
          waitUntil
        } = lib;

        const HARNESS_PLUGIN_ID = 'obsidian-lib-integration-test';
        const COMMAND_NAME_PREFIX = 'Late switch command';
        const WAIT_TIMEOUT_IN_MILLISECONDS = 5000;

        interface AsyncEventSourceStub {
          readonly offref: () => void;
        }

        interface EventReferenceStub {
          readonly asyncEventSource: AsyncEventSourceStub;
        }

        interface ProbeSettings {
          readonly enabled: boolean;
        }

        interface SearchableGroup {
          readonly items?: readonly SearchableItem[];
        }

        interface SearchableItem {
          readonly name: string;
        }

        const plugin = app.plugins.getPlugin(HARNESS_PLUGIN_ID);
        if (!plugin) {
          throw new Error(`Harness plugin "${HARNESS_PLUGIN_ID}" is not loaded`);
        }

        const pluginSettingsComponent = castTo<PluginSettingsComponentBase<ProbeSettings>>({
          defaultSettings: { enabled: false },
          getLibraryRecordValue: () => undefined,
          on: castTo<PluginSettingsComponentBase<ProbeSettings>['on']>((): EventReferenceStub => ({ asyncEventSource: { offref: () => undefined } })),
          saveToFile: () => noopAsync(),
          settingsState: {
            effectiveValues: { enabled: false },
            inputValues: { enabled: false },
            validationMessages: { enabled: '' }
          }
        });

        class SwitchesTab extends PluginSettingsTabBase<ProbeSettings> {
          public override getSettingDefinitionItems(): SettingDefinitionItem[] {
            return [this.settingEx({
              name: 'Own row',
              render: (setting) => {
                setting.addToggle((toggle) => {
                  toggle.setValue(true);
                });
              }
            })];
          }
        }

        class LateMenuCommandHandler extends GlobalCommandHandler {
          public override isMenuCommand(): boolean {
            return true;
          }

          protected override async execute(): Promise<void> {
            await noopAsync();
          }
        }

        const menuEventRegistrar = new MenuEventRegistrarComponent(app);
        menuEventRegistrar.load();
        const commandHandlerComponent = new CommandHandlerComponent({
          activeFileProvider: new AppActiveFileProvider(app),
          commandRegistrar: new PluginCommandRegistrar(plugin),
          menuEventRegistrar,
          pluginName: plugin.manifest.name
        });
        commandHandlerComponent.load();

        const tab = new SwitchesTab({ plugin, pluginSettingsComponent });
        const tabComponent = new PluginSettingsTabComponent({
          commandHandlerComponent,
          plugin,
          pluginSettingsTab: tab,
          shouldShowChangelogNotice: false
        });

        try {
          // The order plugins use: the tab first, its commands after.
          tabComponent.load();
          app.setting.open();
          app.setting.openTab(tab);
          const rowCountInitially = countRows();
          app.setting.close();

          const closedRegistration = await commandHandlerComponent.registerCommandHandlers(() => [
            createHandler(1),
            createHandler(2)
          ]);
          await waitUntil({
            message: 'the closed tab keeps a menu and a palette definition per command',
            predicate: () => countDefinitions() === 4,
            timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
          });
          app.setting.open();
          app.setting.openTab(tab);
          const rowCountAfterRegister = countRows();
          const rowNamesAfterRegister = getRowNames();

          // The tab is open now, so its rendered rows follow without reopening it.
          const openRegistration = await commandHandlerComponent.registerCommandHandlers(() => [createHandler(3)]);
          await waitForRowCount(6);
          const rowCountWhenRegisteredWhileOpen = countRows();

          closedRegistration.dispose();
          openRegistration.dispose();
          await waitForRowCount(0);

          return {
            rowCountAfterDispose: countRows(),
            rowCountAfterRegister,
            rowCountInitially,
            rowCountWhenRegisteredWhileOpen,
            rowNamesAfterRegister
          };
        } finally {
          app.setting.close();
          tabComponent.unload();
          commandHandlerComponent.unload();
          menuEventRegistrar.unload();
          app.setting.removeSettingTab(tab);
        }

        function countDefinitions(): number {
          // What the settings search reads too.
          return castTo<SearchableGroup[]>(tab.settingItems)
            .flatMap((group) => group.items ?? [])
            .filter((item) => item.name.includes(COMMAND_NAME_PREFIX))
            .length;
        }

        function countRows(): number {
          return getRowNames().length;
        }

        function createHandler(index: number): LateMenuCommandHandler {
          return new LateMenuCommandHandler({
            icon: 'lock',
            id: `late-switch-command-${String(index)}`,
            name: `${COMMAND_NAME_PREFIX} ${String(index)}`
          });
        }

        function getRowNames(): string[] {
          return [...tab.containerEl.querySelectorAll('.setting-item-name')]
            .map((element) => element.textContent)
            .filter((name) => name.includes(COMMAND_NAME_PREFIX));
        }

        async function waitForRowCount(rowCount: number): Promise<void> {
          await waitUntil({
            message: `the open tab shows ${String(rowCount)} command rows`,
            predicate: () => countRows() === rowCount,
            timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
          });
        }
      }
    });

    expect(result.rowCountInitially).toBe(0);
    // Each command has a row for the menus and one for the palette.
    expect(result.rowCountAfterRegister).toBe(4);
    // Obsidian's `addCommand` prefixes the command's name with the plugin name in place; the row must not repeat it.
    expect(result.rowNamesAfterRegister).toEqual([
      'Late switch command 1',
      'Late switch command 2',
      'Late switch command 1',
      'Late switch command 2'
    ]);
    expect(result.rowCountWhenRegisteredWhileOpen).toBe(6);
    expect(result.rowCountAfterDispose).toBe(0);
  });
});
