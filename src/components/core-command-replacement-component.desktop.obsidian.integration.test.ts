/**
 * @file
 *
 * Desktop-only integration test proving, against real Obsidian, that {@link CoreCommandReplacementComponent} makes a
 * hotkey on a built-in command open the plugin's command: a trusted key press goes through Obsidian's own
 * `HotkeyManager.onTrigger`, which resolves the command with `app.commands.findCommand`. It also checks that the
 * command palette's source (`listCommands`) leaves the built-in duplicate out, and that unloading puts both back. The
 * unit test can only show the patches against a stub registry; this shows they sit where Obsidian looks.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { CoreCommandReplacementSettingsComponent } from './core-command-replacement-component.ts';

interface ReplacementResult {
  readonly hasModalAfterUnload: boolean;
  readonly hasModalWhileActive: boolean;
  readonly isCoreListedAfterUnload: boolean;
  readonly isCoreListedWhileActive: boolean;
  readonly isPluginListedWhileActive: boolean;
}

describe('CoreCommandReplacementComponent', () => {
  it('should open the plugin command from the built-in command\'s hotkey, and stop on unload', async () => {
    // Under the transport's ~30s per-closure cap, not at it: two 5 s `waitUntil` budgets and two 1 s sleeps.
    const result = await evalInObsidian({
      async callback({ app, lib: { CoreCommandReplacementComponent, noopAsync, PluginNoticeComponent, pressKey, sleep, waitUntil }, obsidianModule }): Promise<ReplacementResult> {
        const HARNESS_PLUGIN_ID = 'obsidian-lib-integration-test';
        const CORE_COMMAND_ID = 'switcher:open';
        const PLUGIN_COMMAND_ID = 'core-command-replacement-test';
        const MODAL_CLASS = 'core-command-replacement-test-modal';
        const HOTKEY = { key: 'F9', modifiers: ['Mod', 'Shift', 'Alt'] as const };

        const harnessPlugin = app.plugins.getPlugin(HARNESS_PLUGIN_ID);
        if (!harnessPlugin) {
          throw new Error(`Harness plugin "${HARNESS_PLUGIN_ID}" is not loaded`);
        }

        const fullPluginCommandId = `${HARNESS_PLUGIN_ID}:${PLUGIN_COMMAND_ID}`;
        const openModals: InstanceType<typeof obsidianModule.Modal>[] = [];
        harnessPlugin.addCommand({
          callback: () => {
            const modal = new obsidianModule.Modal(app);
            modal.modalEl.addClass(MODAL_CLASS);
            modal.open();
            openModals.push(modal);
          },
          id: PLUGIN_COMMAND_ID,
          name: 'Core command replacement test'
        });

        const hasCustomKeys = Object.hasOwn(app.hotkeyManager.customKeys, CORE_COMMAND_ID);
        const previousHotkeys = app.hotkeyManager.customKeys[CORE_COMMAND_ID];
        app.hotkeyManager.setHotkeys(CORE_COMMAND_ID, [{ key: HOTKEY.key, modifiers: [...HOTKEY.modifiers] }]);

        const pluginNoticeComponent = new PluginNoticeComponent({ app, pluginName: harnessPlugin.manifest.name });
        const component = new CoreCommandReplacementComponent({
          app,
          featureName: 'Quick switcher',
          isEnabledProvider: (): boolean => true,
          pluginId: HARNESS_PLUGIN_ID,
          pluginName: harnessPlugin.manifest.name,
          pluginNoticeComponent,
          pluginSettingsComponentProvider: (): CoreCommandReplacementSettingsComponent => ({
            getLibraryRecordValue: (): unknown => ({ 'quick-switcher': { isAnswered: true } }),
            setLibraryRecordValue: (): Promise<void> => noopAsync(),
            whenLoadedFromFile: (): Promise<void> => noopAsync()
          }),
          replacementId: 'quick-switcher',
          replacements: [{ coreCommandId: CORE_COMMAND_ID, pluginCommandId: PLUGIN_COMMAND_ID }],
          turnOn: (): Promise<void> => noopAsync()
        });

        function hasOurModal(): boolean {
          return activeDocument.querySelector(`.${MODAL_CLASS}`) !== null;
        }

        function closeOurModals(): void {
          for (const modal of openModals.splice(0)) {
            modal.close();
          }
        }

        try {
          component.load();
          const listedIds = new Set(app.commands.listCommands().map((command) => command.id));
          const isCoreListedWhileActive = listedIds.has(CORE_COMMAND_ID);
          const isPluginListedWhileActive = listedIds.has(fullPluginCommandId);

          activeWindow.focus();
          await pressKey(HOTKEY);
          await waitUntil({ message: 'the plugin modal opens from the built-in hotkey', predicate: hasOurModal });
          const hasModalWhileActive = hasOurModal();
          closeOurModals();
          await sleep({ milliseconds: 1000 });

          component.unload();
          const isCoreListedAfterUnload = app.commands.listCommands().some((command) => command.id === CORE_COMMAND_ID)
            || !app.internalPlugins.getPluginById('switcher')?.enabled;
          await pressKey(HOTKEY);
          await sleep({ milliseconds: 1000 });
          const hasModalAfterUnload = hasOurModal();
          // The built-in switcher may have opened from the same key; close it the way a user would.
          if (activeDocument.querySelector('.modal-container')) {
            await pressKey({ key: 'Escape' });
          }

          return { hasModalAfterUnload, hasModalWhileActive, isCoreListedAfterUnload, isCoreListedWhileActive, isPluginListedWhileActive };
        } finally {
          component.unload();
          closeOurModals();
          harnessPlugin.removeCommand(PLUGIN_COMMAND_ID);
          if (hasCustomKeys && previousHotkeys) {
            app.hotkeyManager.setHotkeys(CORE_COMMAND_ID, previousHotkeys);
          } else {
            app.hotkeyManager.removeHotkeys(CORE_COMMAND_ID);
          }
        }
      }
    });

    expect(result.hasModalWhileActive).toBe(true);
    expect(result.isPluginListedWhileActive).toBe(true);
    expect(result.isCoreListedWhileActive).toBe(false);
    expect(result.hasModalAfterUnload).toBe(false);
    expect(result.isCoreListedAfterUnload).toBe(true);
  });
});
