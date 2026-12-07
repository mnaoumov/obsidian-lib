/**
 * @file
 *
 * Integration tests for {@link OrphanPromptComponent} against a live Obsidian and a real community plugin.
 *
 * The real `fix-tab-size` plays the dependent: it is enabled, its `obsidian-lib:plugin-loaded` announcement is
 * triggered naming a probe provider as its dependency (the plugin itself declares none), and then it is disabled the
 * way the Community plugins tab disables it. What only a real Obsidian can prove is that `app.plugins` raises
 * `changed` after that disable, with the plugin already out of `enabledPlugins` and unloaded, so the offer appears
 * with no polling. The Keep button is clicked with trusted input.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it
} from 'vitest';

import type {
  OrphanPromptComponent,
  OrphanPromptSettingsComponent
} from './orphan-prompt-component.ts';

// A small plugin of this library's own author, also used by the community-plugins integration test.
const PLUGIN_ID = 'fix-tab-size';
const NOTICE_SETTLE_DELAY_IN_MILLISECONDS = 300;

interface KeepProbe {
  readonly isNoticeGone: boolean;
  readonly noticeText: string;
  readonly storedRecord: unknown;
}

interface OptOutProbe {
  readonly hasControlOffer: boolean;
  readonly hasOptOutOffer: boolean;
}

describe('OrphanPromptComponent', () => {
  beforeAll(async () => {
    await evalInObsidian({
      async callback({ app, lib: { installConfigureEnableCommunityPlugin }, pluginId }): Promise<void> {
        if (!Object.hasOwn(app.plugins.manifests, pluginId)) {
          await installConfigureEnableCommunityPlugin({ app, pluginId });
        }
        await app.plugins.disablePluginAndSave(pluginId);
      },
      input: { pluginId: PLUGIN_ID }
    });
  });

  afterAll(async () => {
    await evalInObsidian({
      async callback({ app, lib: { uninstallCommunityPlugin }, pluginId }): Promise<void> {
        if (app.plugins.enabledPlugins.has(pluginId)) {
          await app.plugins.disablePluginAndSave(pluginId);
        }
        await uninstallCommunityPlugin({ app, pluginId });
      },
      input: { pluginId: PLUGIN_ID }
    });
  });

  it('should offer once its last dependent is disabled, and store Keep', async () => {
    const probe = await evalInObsidian({
      async callback({ app, lib: { clickElement, noopAsync, OrphanPromptComponent, PLUGIN_LOADED_EVENT_NAME, PluginNoticeComponent, sleep, triggerPluginLifecycleEvent, waitUntil }, noticeSettleDelayInMilliseconds, obsidianModule, pluginId }): Promise<KeepProbe> {
        const providerPluginId = 'orphan-prompt-probe';
        const providerPluginName = 'Orphan prompt probe';
        const libraryRecord = new Map<string>();
        const host = new obsidianModule.Component();
        host.load();
        const pluginNoticeComponent = host.addChild(new PluginNoticeComponent({ app, pluginName: providerPluginName }));
        host.addChild(
          new OrphanPromptComponent({
            app,
            isUsefulWithoutDependents: false,
            pluginId: providerPluginId,
            pluginName: providerPluginName,
            pluginNoticeComponent,
            pluginSettingsComponentProvider: (): OrphanPromptSettingsComponent => ({
              getLibraryRecordValue: (key: string): unknown => libraryRecord.get(key),
              setLibraryRecordValue: async (key: string, value: unknown): Promise<void> => {
                libraryRecord.set(key, value);
                await noopAsync();
              },
              whenLoadedFromFile: async (): Promise<void> => {
                await noopAsync();
              }
            })
          })
        );

        function findNotice(): HTMLElement | null {
          return [...activeDocument.querySelectorAll<HTMLElement>('.notice')]
            .find((noticeEl) => noticeEl.textContent.includes(`needs ${providerPluginName} any more`)) ?? null;
        }

        try {
          await app.plugins.enablePluginAndSave(pluginId);
          triggerPluginLifecycleEvent({
            app,
            name: PLUGIN_LOADED_EVENT_NAME,
            payload: { apiVersions: [], dependencyPluginIds: [providerPluginId], pluginId, pluginName: 'Fix Tab Size', pluginVersion: '1.0.0' }
          });

          await app.plugins.disablePluginAndSave(pluginId);
          await waitUntil({ message: 'The orphan offer appears', predicate: () => findNotice() !== null, timeoutInMilliseconds: 5000 });
          const noticeText = findNotice()?.textContent ?? '';

          const keepButtonEl = [...(findNotice()?.querySelectorAll('button') ?? [])].find((el) => el.textContent === 'Keep');
          if (!keepButtonEl) {
            throw new Error('The offer has no Keep button.');
          }
          // Let the notice's slide-in finish, so the trusted click lands on the settled button.
          await sleep({ milliseconds: noticeSettleDelayInMilliseconds });
          await clickElement({ element: keepButtonEl });
          await waitUntil({ message: 'Keep is stored', predicate: () => libraryRecord.has('orphanPrompt'), timeoutInMilliseconds: 5000 });
          // The notice animates out before it leaves the DOM.
          await waitUntil({ message: 'The orphan offer goes away', predicate: () => findNotice() === null, timeoutInMilliseconds: 3000 });

          return {
            isNoticeGone: findNotice() === null,
            noticeText,
            storedRecord: libraryRecord.get('orphanPrompt')
          };
        } finally {
          host.unload();
          if (app.plugins.enabledPlugins.has(pluginId)) {
            await app.plugins.disablePluginAndSave(pluginId);
          }
        }
      },
      input: { noticeSettleDelayInMilliseconds: NOTICE_SETTLE_DELAY_IN_MILLISECONDS, pluginId: PLUGIN_ID }
    });

    expect(probe.noticeText).toContain('No enabled plugin needs Orphan prompt probe any more. It was there for Fix Tab Size.');
    expect(probe.storedRecord).toStrictEqual({ isKept: true });
    expect(probe.isNoticeGone).toBe(true);
  });

  it('should show nothing for a plugin useful without dependents', async () => {
    const probe = await evalInObsidian({
      async callback({ app, lib: { noopAsync, OrphanPromptComponent, PLUGIN_LOADED_EVENT_NAME, PluginNoticeComponent, triggerPluginLifecycleEvent, waitUntil }, obsidianModule, pluginId }): Promise<OptOutProbe> {
        const host = new obsidianModule.Component();
        host.load();

        function addProvider(providerPluginName: string, isUsefulWithoutDependents: boolean): OrphanPromptComponent {
          return host.addChild(
            new OrphanPromptComponent({
              app,
              isUsefulWithoutDependents,
              pluginId: providerPluginName.toLowerCase().replaceAll(' ', '-'),
              pluginName: providerPluginName,
              pluginNoticeComponent: host.addChild(new PluginNoticeComponent({ app, pluginName: providerPluginName })),
              pluginSettingsComponentProvider: (): OrphanPromptSettingsComponent => ({
                getLibraryRecordValue: (): unknown => undefined,
                setLibraryRecordValue: async (): Promise<void> => {
                  await noopAsync();
                },
                whenLoadedFromFile: async (): Promise<void> => {
                  await noopAsync();
                }
              })
            })
          );
        }

        function hasOffer(providerPluginName: string): boolean {
          return [...activeDocument.querySelectorAll<HTMLElement>('.notice')]
            .some((noticeEl) => noticeEl.textContent.includes(`needs ${providerPluginName} any more`));
        }

        // The control provider is the same component without the opt-out, so the wait below proves the offer would
        // have been decided by now, and the opt-out's silence is not merely early.
        addProvider('Orphan control probe', false);
        addProvider('Orphan opt out probe', true);

        try {
          await app.plugins.enablePluginAndSave(pluginId);
          triggerPluginLifecycleEvent({
            app,
            name: PLUGIN_LOADED_EVENT_NAME,
            payload: {
              apiVersions: [],
              dependencyPluginIds: ['orphan-control-probe', 'orphan-opt-out-probe'],
              pluginId,
              pluginName: 'Fix Tab Size',
              pluginVersion: '1.0.0'
            }
          });

          await app.plugins.disablePluginAndSave(pluginId);
          await waitUntil({ message: 'The control offer appears', predicate: () => hasOffer('Orphan control probe'), timeoutInMilliseconds: 5000 });

          return {
            hasControlOffer: hasOffer('Orphan control probe'),
            hasOptOutOffer: hasOffer('Orphan opt out probe')
          };
        } finally {
          host.unload();
          if (app.plugins.enabledPlugins.has(pluginId)) {
            await app.plugins.disablePluginAndSave(pluginId);
          }
        }
      },
      input: { pluginId: PLUGIN_ID }
    });

    expect(probe).toStrictEqual({ hasControlOffer: true, hasOptOutOffer: false });
  });
});
