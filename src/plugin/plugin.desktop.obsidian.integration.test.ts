/**
 * @file
 *
 * Integration test for a {@link PluginBase} plugin that Obsidian disables and enables again while its first enable is
 * still loading, which is what an update or Hot Reload does.
 *
 * Obsidian's `loadPlugin` stores the new instance before it awaits the instance's load, so a `disablePlugin` arriving
 * mid-load unloads it there. Its resumed `onloadImpl` then meets an unloaded feature surface, whose `SilentError` used
 * to surface as `Plugin failure` and a `Failed to load plugin` notice for an instance that was already replaced. The
 * unit tests drive Obsidian's mock; only a real `app.plugins` shows the real ordering of the load, the unload and the
 * logging.
 *
 * The plugin is written into the vault at run time and reaches `PluginBase` through the harness plugin's published
 * copy of this library. Desktop only: one ordering on one platform proves the catch, and the emulator adds nothing.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { PluginBase } from './plugin.ts';

const PLUGIN_ID = 'obsidian-lib-reload-mid-load-test';
const WAIT_TIMEOUT_IN_MILLISECONDS = 10_000;

/**
 * What the probe reports back.
 */
interface ReloadProbe {
  readonly completedLoadCount: number;
  readonly failureMessages: readonly string[];
  readonly isLiveInstanceLoaded: boolean;
  readonly startedLoadCount: number;
}

/**
 * The window state the written plugin and the probe share.
 */
interface ReloadTestState {
  readonly completedLoadCount: number;
  readonly gate: Promise<void>;
  readonly startedLoadCount: number;
}

describe('PluginBase reloaded during its own load', () => {
  it('should end with one loaded instance and no Plugin failure when disabled and enabled mid-load', async () => {
    const probe = await evalInObsidian({
      async callback({
        app,
        fixtures,
        lib: { castTo, getObsidianLibState, LAST_LIBRARY_VERSION_KEY, waitUntil },
        pluginId,
        waitTimeoutInMilliseconds
      }): Promise<ReloadProbe> {
        // The harness bundles this package's unstamped sources, so every instance records the version placeholder,
        // which the next instance's style injection cannot compare as semver. A released copy is stamped; here the
        // record is cleared before each enable, so the injection has nothing to compare against.
        function forgetLibraryStylesVersion(): void {
          getObsidianLibState<null | string>(LAST_LIBRARY_VERSION_KEY, null).value = null;
        }

        // Under the transport's ~30s per-closure cap, not at it: two waits of 10 s at most, each of which settles in
        // milliseconds on an idle machine.
        let resolveGate: (() => void) | null = null;
        const gate = new Promise<void>((resolve) => {
          resolveGate = resolve;
        });
        function releaseGate(): void {
          resolveGate?.();
        }
        // On the harness fixture record, which the harness empties after the test, so the plugin's code reads it there.
        const state: ReloadTestState = {
          completedLoadCount: 0,
          gate,
          startedLoadCount: 0
        };
        fixtures['obsidianLibReloadMidLoadTest'] = state;

        // Each instance awaits the shared gate inside `onloadImpl`, then adds a child: the first instance does so after
        // the `disablePlugin` below has unloaded it, which is the throw under test.
        const mainJs = `
const { Component } = require('obsidian');
const { PluginBase } = window.__obsidianDevToolkit.obsidianLibModule.__merged;
const state = window.__obsidianIntegrationTesting.fixtures.obsidianLibReloadMidLoadTest;
class ReloadMidLoadTestPlugin extends PluginBase {
  async onloadImpl() {
    state.startedLoadCount++;
    await state.gate;
    this.addChild(new Component());
    state.completedLoadCount++;
  }
}
module.exports = ReloadMidLoadTestPlugin;
module.exports.default = ReloadMidLoadTestPlugin;
`;
        const pluginFolderPath = `${app.vault.configDir}/plugins/${pluginId}`;
        const manifest = {
          author: 'obsidian-lib',
          description: 'Integration-test plugin.',
          id: pluginId,
          minAppVersion: '0.0.0',
          name: 'Reload mid-load test',
          version: '1.0.0'
        };

        const failureMessages: string[] = [];
        // Obsidian reports `Plugin failure`, and this library `Error loading plugin`, through `console.error`.
        const originalConsoleError = console.error;
        console.error = (...arguments_: unknown[]): void => {
          failureMessages.push(arguments_.map(String).join(' '));
          originalConsoleError(...arguments_);
        };
        // Synchronous, so the restore reads no state an await could have outdated.
        function restoreConsoleError(): void {
          console.error = originalConsoleError;
        }

        try {
          if (!(await app.vault.adapter.exists(pluginFolderPath))) {
            await app.vault.adapter.mkdir(pluginFolderPath);
          }
          await app.vault.adapter.write(`${pluginFolderPath}/manifest.json`, JSON.stringify(manifest));
          await app.vault.adapter.write(`${pluginFolderPath}/main.js`, mainJs);
          await app.plugins.loadManifests();

          forgetLibraryStylesVersion();
          const firstEnablePromise = app.plugins.enablePlugin(pluginId);
          await waitUntil({
            message: 'the first instance to reach onloadImpl',
            predicate: () => state.startedLoadCount === 1,
            timeoutInMilliseconds: waitTimeoutInMilliseconds
          });

          // What an update or Hot Reload does while the first enable is still loading.
          await app.plugins.disablePlugin(pluginId);
          forgetLibraryStylesVersion();
          const secondEnablePromise = app.plugins.enablePlugin(pluginId);
          // Released without waiting for the second instance to reach `onloadImpl`: its `onload` first waits for the
          // async cleanups of the instance it replaces, which may themselves wait for that instance's suspended load.
          releaseGate();
          await firstEnablePromise;
          await secondEnablePromise;
          // Read from Obsidian `1.16.2`: `Plugins.loadPlugin` keeps one in-flight load per plugin id, so the second
          // `enablePlugin` above joins the first instance's load rather than constructing a second instance, and the
          // plugin is left enabled with no instance. Up to `1.16.1` it constructed the second instance. Enabling once
          // more, as the user would, builds the live instance either way; on `1.16.1` the plugin is already live.
          if (!app.plugins.getPlugin(pluginId)) {
            forgetLibraryStylesVersion();
            await app.plugins.enablePlugin(pluginId);
          }
          await waitUntil({
            message: 'the second instance to finish its load',
            predicate: () => state.completedLoadCount === 1,
            timeoutInMilliseconds: waitTimeoutInMilliseconds
          });

          const liveInstance = castTo<PluginBase | undefined>(app.plugins.getPlugin(pluginId));
          return {
            completedLoadCount: state.completedLoadCount,
            failureMessages: failureMessages.filter((message) => message.includes(pluginId) || message.includes('Plugin failure')),
            isLiveInstanceLoaded: liveInstance?._loaded ?? false,
            startedLoadCount: state.startedLoadCount
          };
        } finally {
          releaseGate();
          restoreConsoleError();
          await app.plugins.disablePluginAndSave(pluginId);
          await app.vault.adapter.rmdir(pluginFolderPath, true);
          await app.plugins.loadManifests();
        }
      },
      input: {
        pluginId: PLUGIN_ID,
        waitTimeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
      }
    });

    // Both instances started; only the live one finished, and the torn-down one unwound without a report.
    expect(probe.startedLoadCount).toBe(2);
    expect(probe.completedLoadCount).toBe(1);
    expect(probe.isLiveInstanceLoaded).toBe(true);
    expect(probe.failureMessages).toEqual([]);
  });
});

/**
 * What the cleanup-wait probe reports back.
 */
interface CleanupWaitProbe {
  readonly afterDisable: SurfaceState;
  readonly afterNextEnable: SurfaceState;
  readonly failureMessages: readonly string[];
  readonly isLiveInstanceLoaded: boolean;
}

/**
 * The window state the written plugin and the cleanup-wait probe share.
 */
interface CleanupWaitTestState {
  readonly onloadImplCount: number;
}

/**
 * The window, carrying the shared state while the cleanup-wait test runs.
 */
interface CleanupWaitTestWindow {
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Set at the start of the test and deleted at its end.
  __obsidianLibCleanupWaitTest?: CleanupWaitTestState;
}

/**
 * What the plugin's surface has registered at one point of the test.
 */
interface SurfaceState {
  readonly isCommandRegistered: boolean;
  readonly isViewRegistered: boolean;
  readonly onloadImplCount: number;
}

const CLEANUP_WAIT_PLUGIN_ID = 'obsidian-lib-cleanup-wait-test';

describe('PluginBase disabled while it waits for the previous instance async cleanups', () => {
  it('should bring up no surface for the disabled instance, so the next enable loads cleanly', async () => {
    const probe = await evalInObsidian({
      async callback({
        app,
        lib: { castTo, getObsidianLibState, LAST_LIBRARY_VERSION_KEY, trackPluginAsyncCleanup, waitUntil },
        pluginId,
        waitTimeoutInMilliseconds
      }): Promise<CleanupWaitProbe> {
        // See the test above: the harness's unstamped version placeholder cannot be compared as semver.
        function forgetLibraryStylesVersion(): void {
          getObsidianLibState<null | string>(LAST_LIBRARY_VERSION_KEY, null).value = null;
        }

        // Under the transport's ~30s per-closure cap, not at it: one wait of 10 s at most, which settles in
        // milliseconds on an idle machine, and a cleanup released by the closure itself.
        const testWindow = castTo<CleanupWaitTestWindow>(window);
        testWindow.__obsidianLibCleanupWaitTest = { onloadImplCount: 0 };
        const viewType = `${pluginId}-view`;
        const fullCommandId = `${pluginId}:probe-command`;

        const mainJs = `
const { PluginBase } = window.__obsidianDevToolkit.obsidianLibModule.__merged;
const state = window.__obsidianLibCleanupWaitTest;
class CleanupWaitTestPlugin extends PluginBase {
  onloadImpl() {
    state.onloadImplCount++;
    this.registerView(${JSON.stringify(viewType)}, () => {
      throw new Error('Never opened.');
    });
    this.addCommand({ callback: () => {}, id: 'probe-command', name: 'Probe' });
  }
}
module.exports = CleanupWaitTestPlugin;
module.exports.default = CleanupWaitTestPlugin;
`;
        const pluginFolderPath = `${app.vault.configDir}/plugins/${pluginId}`;
        const manifest = {
          author: 'obsidian-lib',
          description: 'Integration-test plugin.',
          id: pluginId,
          minAppVersion: '0.0.0',
          name: 'Cleanup wait test',
          version: '1.0.0'
        };

        function readSurfaceState(): SurfaceState {
          return {
            isCommandRegistered: app.commands.commands[fullCommandId] !== undefined,
            isViewRegistered: app.viewRegistry.viewByType[viewType] !== undefined,
            onloadImplCount: testWindow.__obsidianLibCleanupWaitTest?.onloadImplCount ?? 0
          };
        }

        const failureMessages: string[] = [];
        const originalConsoleError = console.error;
        console.error = (...arguments_: unknown[]): void => {
          failureMessages.push(arguments_.map(String).join(' '));
          originalConsoleError(...arguments_);
        };
        function restoreConsoleError(): void {
          console.error = originalConsoleError;
        }

        let releaseCleanup: (() => void) | null = null;
        const cleanupPromise = new Promise<void>((resolve) => {
          releaseCleanup = resolve;
        });
        function release(): void {
          releaseCleanup?.();
        }

        try {
          if (!(await app.vault.adapter.exists(pluginFolderPath))) {
            await app.vault.adapter.mkdir(pluginFolderPath);
          }
          await app.vault.adapter.write(`${pluginFolderPath}/manifest.json`, JSON.stringify(manifest));
          await app.vault.adapter.write(`${pluginFolderPath}/main.js`, mainJs);
          await app.plugins.loadManifests();

          // What a previous instance's unload leaves behind: a cleanup still in flight under the plugin id.
          trackPluginAsyncCleanup({ cleanup: () => cleanupPromise, pluginId });

          forgetLibraryStylesVersion();
          const firstEnablePromise = app.plugins.enablePlugin(pluginId);
          // `loadPlugin` stores the instance before it awaits its load, which is now waiting for the cleanup.
          await waitUntil({
            message: 'the first instance to be stored while it waits',
            predicate: () => app.plugins.plugins[pluginId] !== undefined,
            timeoutInMilliseconds: waitTimeoutInMilliseconds
          });

          await app.plugins.disablePlugin(pluginId);
          release();
          await firstEnablePromise;
          const afterDisable = readSurfaceState();

          forgetLibraryStylesVersion();
          await app.plugins.enablePlugin(pluginId);
          const afterNextEnable = readSurfaceState();

          const liveInstance = castTo<PluginBase | undefined>(app.plugins.getPlugin(pluginId));
          return {
            afterDisable,
            afterNextEnable,
            failureMessages: failureMessages.filter((message) => message.includes(pluginId) || message.includes('Plugin failure')),
            isLiveInstanceLoaded: liveInstance?._loaded ?? false
          };
        } finally {
          release();
          restoreConsoleError();
          await app.plugins.disablePluginAndSave(pluginId);
          // A surface leaked by a regression would otherwise break every later file of the shared instance.
          if (app.viewRegistry.viewByType[viewType] !== undefined) {
            app.viewRegistry.unregisterView(viewType);
          }
          if (app.commands.commands[fullCommandId] !== undefined) {
            app.commands.removeCommand(fullCommandId);
          }
          await app.vault.adapter.rmdir(pluginFolderPath, true);
          await app.plugins.loadManifests();
          delete testWindow.__obsidianLibCleanupWaitTest;
        }
      },
      input: {
        pluginId: CLEANUP_WAIT_PLUGIN_ID,
        waitTimeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
      }
    });

    expect(probe.afterDisable).toEqual({ isCommandRegistered: false, isViewRegistered: false, onloadImplCount: 0 });
    expect(probe.afterNextEnable).toEqual({ isCommandRegistered: true, isViewRegistered: true, onloadImplCount: 1 });
    expect(probe.isLiveInstanceLoaded).toBe(true);
    expect(probe.failureMessages).toEqual([]);
  });
});
