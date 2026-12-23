/**
 * @file
 *
 * Integration test for what a {@link PluginBase} plugin registers on itself, across several cycles of its gate.
 *
 * The premise is Obsidian's: every registration method of `Plugin` hands its cleanup to `this.register`, a second
 * registration of one view type or extension throws, and the plugin's `styles.css` is loaded after the plugin's own
 * load. The unit tests drive a mock of all three, so only a real plugin on a real `app.plugins` proves them.
 *
 * Both plugins are written into the vault at run time. The host declares a conflict with the other, a plain `Plugin`,
 * so enabling and disabling that one closes and reopens the host's gate.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

const CONFLICTING_PLUGIN_ID = 'obsidian-lib-gate-cycle-conflict';
const HOST_PLUGIN_ID = 'obsidian-lib-gate-cycle-host';
const WAIT_TIMEOUT_IN_MILLISECONDS = 5000;

/**
 * What the host plugin's registrations look like at one point of the test.
 */
interface RegistrationState {
  readonly hasExtension: boolean;
  readonly hasProtocolHandler: boolean;
  readonly hasStylesheet: boolean;
  readonly hasUniversalCommand: boolean;
  readonly hasView: boolean;
  readonly ribbonIconCount: number;
  readonly statusBarItemCount: number;
}

const SURFACE_UP: RegistrationState = {
  hasExtension: true,
  hasProtocolHandler: true,
  hasStylesheet: true,
  hasUniversalCommand: true,
  hasView: true,
  ribbonIconCount: 1,
  statusBarItemCount: 1
};

const SURFACE_DOWN: RegistrationState = {
  hasExtension: false,
  hasProtocolHandler: false,
  hasStylesheet: true,
  hasUniversalCommand: true,
  hasView: false,
  ribbonIconCount: 0,
  statusBarItemCount: 0
};

const PLUGIN_UNLOADED: RegistrationState = {
  ...SURFACE_DOWN,
  hasStylesheet: false,
  hasUniversalCommand: false
};

describe('PluginBase registrations across gate cycles', () => {
  it('should register everything once per cycle and keep what belongs to the plugin', async () => {
    const states = await evalInObsidian({
      async callback({
        app,
        conflictingPluginId,
        hostPluginId,
        lib: { getObsidianLibState, LAST_LIBRARY_VERSION_KEY, waitUntil },
        waitTimeoutInMilliseconds
      }): Promise<RegistrationState[]> {
        // Under the transport's ~30s per-closure cap, not at it: four waits of 5 s at most, each of which settles in
        // milliseconds on an idle machine.
        const VIEW_TYPE = 'gate-cycle-view';
        const EXTENSION = 'gate-cycle-extension';
        const PROTOCOL_ACTION = 'gate-cycle-action';
        const STYLESHEET_MARKER = '.gate-cycle-stylesheet-marker';

        // `onloadImpl` calls some methods directly and others through the thin registrars, because both have to be
        // undone. The universal command is added back the way the palette switches do it, while the surface is up.
        const hostMainJs = `
const { ItemView } = require('obsidian');
const lib = window.__obsidianDevToolkit.obsidianLibModule.__merged;
class GateCycleView extends ItemView {
  getViewType() { return '${VIEW_TYPE}'; }
  getDisplayText() { return 'Gate cycle'; }
}
class GateCycleHostPlugin extends lib.PluginBase {
  getPluginConflicts() {
    return [{
      conflictingVersionRange: '>=0.0.0',
      pluginId: '${conflictingPluginId}',
      pluginName: 'Gate cycle conflict',
      reason: 'The integration test declares it.',
      severity: lib.PluginConflictSeverity.Block
    }];
  }
  onloadImpl() {
    new lib.PluginViewRegistrar(this).registerView({ type: '${VIEW_TYPE}', viewCreator: (leaf) => new GateCycleView(leaf) });
    new lib.PluginExtensionsRegistrar(this).registerExtensions({ extensions: ['${EXTENSION}'], viewType: '${VIEW_TYPE}' });
    this.registerObsidianProtocolHandler('${PROTOCOL_ACTION}', () => {});
    this.addRibbonIcon('dice', 'Gate cycle', () => {}).addClass('gate-cycle-ribbon-icon');
    this.addStatusBarItem().addClass('gate-cycle-status-bar-item');
    this.commandHandlerComponent.commandRegistrar.addCommand({ callback: () => {}, id: 'universal', name: 'Universal' });
  }
}
module.exports = GateCycleHostPlugin;
`;

        async function writePlugin(pluginId: string, mainJs: string): Promise<void> {
          const folderPath = `${app.vault.configDir}/plugins/${pluginId}`;
          if (!await app.vault.adapter.exists(folderPath)) {
            await app.vault.adapter.mkdir(folderPath);
          }
          await app.vault.adapter.write(
            `${folderPath}/manifest.json`,
            JSON.stringify({
              author: 'obsidian-lib',
              description: 'Integration-test plugin.',
              id: pluginId,
              minAppVersion: '0.0.0',
              name: pluginId,
              version: '1.0.0'
            })
          );
          await app.vault.adapter.write(`${folderPath}/main.js`, mainJs);
        }

        async function removePlugin(pluginId: string): Promise<void> {
          await app.plugins.disablePluginAndSave(pluginId);
          await app.plugins.uninstallPlugin(pluginId);
        }

        function hasView(): boolean {
          return app.viewRegistry.getViewCreatorByType(VIEW_TYPE) !== undefined;
        }

        function readState(): RegistrationState {
          return {
            hasExtension: app.viewRegistry.getTypeByExtension(EXTENSION) === VIEW_TYPE,
            hasProtocolHandler: app.workspace.protocolHandler.handlers.has(PROTOCOL_ACTION),
            hasStylesheet: [...document.head.querySelectorAll('style')].some((styleEl) => styleEl.textContent.includes(STYLESHEET_MARKER)),
            hasUniversalCommand: app.commands.findCommand(`${hostPluginId}:universal`) !== undefined,
            hasView: hasView(),
            ribbonIconCount: document.querySelectorAll('.gate-cycle-ribbon-icon').length,
            statusBarItemCount: document.querySelectorAll('.gate-cycle-status-bar-item').length
          };
        }

        const recordedStates: RegistrationState[] = [];
        try {
          await writePlugin(conflictingPluginId, 'module.exports = class extends require(\'obsidian\').Plugin {};\n');
          await writePlugin(hostPluginId, hostMainJs);
          await app.vault.adapter.write(`${app.vault.configDir}/plugins/${hostPluginId}/styles.css`, `${STYLESHEET_MARKER} { color: red; }\n`);
          await app.plugins.loadManifests();

          // The harness bundles unstamped sources, so the recorded library version is a placeholder the next style
          // injection cannot compare. A released copy is stamped.
          getObsidianLibState<null | string>(LAST_LIBRARY_VERSION_KEY, null).value = null;
          await app.plugins.enablePlugin(hostPluginId);
          recordedStates.push(readState());

          for (let cycle = 1; cycle <= 2; cycle++) {
            await app.plugins.enablePluginAndSave(conflictingPluginId);
            await waitUntil({
              message: 'the gate to take the view away',
              predicate: () => !hasView(),
              timeoutInMilliseconds: waitTimeoutInMilliseconds
            });
            recordedStates.push(readState());

            await app.plugins.disablePluginAndSave(conflictingPluginId);
            await waitUntil({
              message: 'the gate to bring the view back',
              predicate: hasView,
              timeoutInMilliseconds: waitTimeoutInMilliseconds
            });
            recordedStates.push(readState());
          }

          await app.plugins.disablePlugin(hostPluginId);
          recordedStates.push(readState());
          return recordedStates;
        } finally {
          await removePlugin(hostPluginId);
          await removePlugin(conflictingPluginId);
        }
      },
      input: {
        conflictingPluginId: CONFLICTING_PLUGIN_ID,
        hostPluginId: HOST_PLUGIN_ID,
        waitTimeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
      }
    });

    expect(states).toStrictEqual([SURFACE_UP, SURFACE_DOWN, SURFACE_UP, SURFACE_DOWN, SURFACE_UP, PLUGIN_UNLOADED]);
  });
});
