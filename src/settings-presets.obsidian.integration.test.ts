/**
 * @file
 *
 * Integration tests for settings presets in a live Obsidian, on the harness plugin's real `data.json` and with trusted
 * clicks: the first-run notice shows after a proven first install only, and the notice and the `Quick setup` row both
 * write a preset to the file and put the earlier values back.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import type { SettingDefinitionItem } from 'obsidian';

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { SettingsPreset } from './settings-presets.ts';

type DataFileState = 'missing' | 'stored' | 'unreadable';

interface NoticeResult {
  readonly appliedContent: string;
  readonly appliedNoticeText: string;
  readonly contentAfterLoad: null | string;
  readonly firstRunNoticeCount: number;
  readonly firstRunNoticeCountAfterReload: number;
  readonly hasLoadFailed: boolean;
  readonly undoneContent: string;
}

interface QuickSetupResult {
  readonly appliedContent: string;
  readonly buttonTexts: readonly string[];
  readonly buttonTextsAfterUndo: readonly string[];
  readonly buttonTextsWhenApplied: readonly string[];
  readonly confirmText: string;
  readonly contentBeforeConfirm: string;
  readonly undoneContent: string;
}

const STORED_CONTENT = '{\n  "folder": "mine",\n  "shouldRun": false\n}';

async function runNotice(state: DataFileState): Promise<NoticeResult> {
  // Under the transport's ~30s per-closure cap, not at it: four 5 s waits, two 1 s uncovered checks and two 500 ms settles.
  return await evalInObsidian({
    async callback({ app, lib, state: dataFileState, storedContent }): Promise<NoticeResult> {
      const { AsyncEvents, castTo, clickElement, FirstRunNoticeComponent, PluginDataHandler, PluginNoticeComponent, PluginSettingsComponentBase, waitUntil } = lib;

      type FileCall = (...$arguments: unknown[]) => Promise<unknown>;
      type FileCalls = Record<string, FileCall>;

      const HARNESS_PLUGIN_ID = 'obsidian-lib-integration-test';
      const FIRST_RUN_TEXT = 'doing nothing yet';
      const SETTLE_DELAY_IN_MILLISECONDS = 500;
      const UNCOVERED_TIMEOUT_IN_MILLISECONDS = 1000;
      const harnessPlugin = app.plugins.getPlugin(HARNESS_PLUGIN_ID);
      if (!harnessPlugin) {
        throw new Error(`Harness plugin "${HARNESS_PLUGIN_ID}" is not loaded`);
      }

      const adapter = app.vault.adapter;
      const path = `${harnessPlugin.manifest.dir ?? ''}/data.json`;
      const original = await adapter.exists(path) ? await adapter.read(path) : null;
      const fsHolder = castTo<Record<'fsPromises', FileCalls>>(adapter);
      const originalFsPromises = fsHolder.fsPromises;

      class Settings {
        public folder = '';
        public shouldRun = false;
      }

      class SettingsComponent extends PluginSettingsComponentBase<Settings> {
        public override getPresets(): readonly SettingsPreset<Settings>[] {
          return [{ description: 'Turns it on.', id: 'recommended', name: 'Recommended', settings: { shouldRun: true } }];
        }
      }

      async function readOrNull(): Promise<null | string> {
        return await adapter.exists(path) ? await adapter.read(path) : null;
      }

      // Fails the calls to `data.json` underneath the adapter, whose own `exists` then answers `false` for it.
      function breakReads(): void {
        const overrides: FileCalls = {};
        for (const name of ['access', 'readFile', 'stat']) {
          const originalCall = originalFsPromises[name];
          overrides[name] = async (...$arguments): Promise<unknown> => {
            if (String($arguments[0]).replaceAll('\\', '/').endsWith(path)) {
              throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
            }
            return await originalCall?.apply(originalFsPromises, $arguments);
          };
        }
        fsHolder.fsPromises = Object.assign(Object.create(originalFsPromises), overrides);
      }

      function restoreReads(): void {
        fsHolder.fsPromises = originalFsPromises;
      }

      function findNotices(text: string): HTMLElement[] {
        return [...activeDocument.querySelectorAll<HTMLElement>('.notice')].filter((noticeEl) => noticeEl.textContent.includes(text));
      }

      async function clickNoticeButton(noticeText: string, buttonText: string): Promise<void> {
        const buttonEl = findNotices(noticeText)[0]?.findAll('button').find((el) => el.textContent === buttonText);
        if (!buttonEl) {
          throw new Error(`no "${buttonText}" button in the notice "${noticeText}"`);
        }
        await waitUntil({
          message: `"${buttonText}" has slid in and is not covered`,
          predicate: () => {
            const rect = buttonEl.getBoundingClientRect();
            const hitEl = activeDocument.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
            return hitEl !== null && buttonEl.contains(hitEl);
          },
          timeoutInMilliseconds: UNCOVERED_TIMEOUT_IN_MILLISECONDS
        });
        await clickElement({ element: buttonEl });
      }

      interface Started {
        readonly hasLoadFailed: boolean;
        readonly settingsComponent: SettingsComponent;
        readonly unload: () => void;
      }

      async function start(): Promise<Started> {
        const settingsComponent = new SettingsComponent({
          dataHandler: new PluginDataHandler(castTo<NonNullable<typeof harnessPlugin>>(harnessPlugin)),
          // The harness plugin is a plain `Plugin`, so it raises no `externalSettingsChange`; nothing here needs one.
          pluginEventSource: new AsyncEvents(),
          pluginSettingsClass: Settings
        });
        const pluginNoticeComponent = new PluginNoticeComponent({ app, pluginName: 'Preset probe' });
        const firstRunNoticeComponent = new FirstRunNoticeComponent<Settings>({
          app,
          pluginId: HARNESS_PLUGIN_ID,
          pluginNoticeComponent,
          pluginSettingsComponent: settingsComponent
        });
        pluginNoticeComponent.load();
        firstRunNoticeComponent.load();
        let hasLoadFailed = false;
        try {
          await settingsComponent.loadWithPromises();
        } catch {
          hasLoadFailed = true;
          // The unreadable file fails the load, which is the case under test.
        }
        await sleep(SETTLE_DELAY_IN_MILLISECONDS);
        return {
          hasLoadFailed,
          settingsComponent,
          unload: (): void => {
            firstRunNoticeComponent.unload();
            pluginNoticeComponent.unload();
            settingsComponent.unload();
          }
        };
      }

      const startedList: Started[] = [];
      try {
        if (dataFileState === 'missing') {
          if (original !== null) {
            await adapter.remove(path);
          }
        } else {
          await adapter.write(path, storedContent);
        }
        if (dataFileState === 'unreadable') {
          breakReads();
        }
        const first = await start();
        startedList.push(first);
        restoreReads();

        const contentAfterLoad = await readOrNull();
        const firstRunNoticeCount = findNotices(FIRST_RUN_TEXT).length;
        if (dataFileState !== 'missing') {
          return { appliedContent: '', appliedNoticeText: '', contentAfterLoad, firstRunNoticeCount, firstRunNoticeCountAfterReload: 0, hasLoadFailed: first.hasLoadFailed, undoneContent: '' };
        }

        await clickNoticeButton(FIRST_RUN_TEXT, 'Use recommended settings');
        await waitUntil({
          message: 'the preset is applied and the first-run notice is gone',
          predicate: () => findNotices('These settings were changed').length === 1 && findNotices(FIRST_RUN_TEXT).length === 0
        });
        const appliedNoticeText = findNotices('These settings were changed')[0]?.textContent ?? '';
        const appliedContent = await adapter.read(path);

        await clickNoticeButton('These settings were changed', 'Undo');
        await waitUntil({
          message: 'the undo is reported',
          predicate: () => findNotices('The earlier settings are back.').length === 1
        });
        const undoneContent = await adapter.read(path);

        first.unload();
        startedList.push(await start());
        return {
          appliedContent,
          appliedNoticeText,
          contentAfterLoad,
          firstRunNoticeCount,
          firstRunNoticeCountAfterReload: findNotices(FIRST_RUN_TEXT).length,
          hasLoadFailed: first.hasLoadFailed,
          undoneContent
        };
      } finally {
        restoreReads();
        for (const started of startedList) {
          started.unload();
        }
        if (original !== null) {
          await adapter.write(path, original);
        } else if (await adapter.exists(path)) {
          await adapter.remove(path);
        }
      }
    },
    input: { state, storedContent: STORED_CONTENT }
  });
}

async function runQuickSetup(): Promise<QuickSetupResult> {
  // Under the transport's ~30s per-closure cap, not at it: four 5 s waits and three 1 s uncovered checks.
  return await evalInObsidian({
    async callback({ app, lib, storedContent }): Promise<QuickSetupResult> {
      const { AsyncEvents, clickElement, PluginDataHandler, PluginSettingsComponentBase, PluginSettingsTabBase, pressKey, waitUntil } = lib;

      const HARNESS_PLUGIN_ID = 'obsidian-lib-integration-test';
      const UNCOVERED_TIMEOUT_IN_MILLISECONDS = 1000;
      const harnessPlugin = app.plugins.getPlugin(HARNESS_PLUGIN_ID);
      if (!harnessPlugin) {
        throw new Error(`Harness plugin "${HARNESS_PLUGIN_ID}" is not loaded`);
      }

      const adapter = app.vault.adapter;
      const path = `${harnessPlugin.manifest.dir ?? ''}/data.json`;
      const original = await adapter.exists(path) ? await adapter.read(path) : null;

      class Settings {
        public folder = '';
        public shouldRun = false;
      }

      class SettingsComponent extends PluginSettingsComponentBase<Settings> {
        public override getPresets(): readonly SettingsPreset<Settings>[] {
          return [
            { description: 'Runs in place.', id: 'in-place', name: 'In place', settings: { folder: '', shouldRun: true } },
            { description: 'Runs in a folder.', id: 'folder', isRecommended: true, name: 'In a folder', settings: { folder: 'preset', shouldRun: true } }
          ];
        }
      }

      class QuickSetupTab extends PluginSettingsTabBase<Settings> {
        public override getSettingDefinitionItems(): SettingDefinitionItem[] {
          return [this.quickSetupEx()];
        }
      }

      async function clickWhenUncovered(element: HTMLElement | null | undefined, name: string): Promise<void> {
        if (!element) {
          throw new Error(`${name} is missing`);
        }
        await waitUntil({
          message: `${name} is not covered`,
          predicate: () => {
            const rect = element.getBoundingClientRect();
            const hitEl = element.doc.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
            return hitEl !== null && element.contains(hitEl);
          },
          timeoutInMilliseconds: UNCOVERED_TIMEOUT_IN_MILLISECONDS
        });
        await clickElement({ element });
      }

      // A notice of an earlier step would cover the row's buttons.
      function removeNotices(): void {
        for (const noticeEl of activeDocument.querySelectorAll('.notice')) {
          noticeEl.remove();
        }
      }

      const settingsComponent = new SettingsComponent({
        dataHandler: new PluginDataHandler(harnessPlugin),
        // The harness plugin is a plain `Plugin`, so it raises no `externalSettingsChange`; nothing here needs one.
        pluginEventSource: new AsyncEvents(),
        pluginSettingsClass: Settings
      });

      let tab: null | QuickSetupTab = null;
      function getButtons(): HTMLElement[] {
        return tab?.containerEl.findAll(':scope .setting-item button') ?? [];
      }
      function getButtonTexts(): string[] {
        return getButtons().map((buttonEl) => buttonEl.textContent);
      }

      try {
        await adapter.write(path, storedContent);
        await settingsComponent.loadWithPromises();
        tab = new QuickSetupTab({ plugin: harnessPlugin, pluginSettingsComponent: settingsComponent });
        app.setting.open();
        app.setting.addSettingTab(tab);
        app.setting.openTab(tab);

        await waitUntil({ message: 'the row is rendered', predicate: () => getButtons().length === 1 });
        const buttonTexts = getButtonTexts();
        await clickWhenUncovered(getButtons()[0], 'The Apply button');
        await waitUntil({
          message: 'the changes are shown',
          predicate: () => activeDocument.querySelector(':scope .confirm-modal .ok-button') !== null
        });
        const confirmText = activeDocument.querySelector('.confirm-modal')?.textContent ?? '';
        const contentBeforeConfirm = await adapter.read(path);

        await clickWhenUncovered(activeDocument.querySelector<HTMLElement>(':scope .confirm-modal .ok-button'), 'The OK button');
        await waitUntil({ message: 'the row offers an undo', predicate: () => getButtons().length === 2 });
        const buttonTextsWhenApplied = getButtonTexts();
        const appliedContent = await adapter.read(path);

        removeNotices();
        await clickWhenUncovered(getButtons()[1], 'The Undo button');
        await waitUntil({ message: 'the undo is gone from the row', predicate: () => getButtons().length === 1 });
        return {
          appliedContent,
          buttonTexts,
          buttonTextsAfterUndo: getButtonTexts(),
          buttonTextsWhenApplied,
          confirmText,
          contentBeforeConfirm,
          undoneContent: await adapter.read(path)
        };
      } finally {
        if (activeDocument.querySelector('.confirm-modal')) {
          await pressKey({ key: 'Escape' });
        }
        app.setting.close();
        if (tab) {
          app.setting.removeSettingTab(tab);
        }
        settingsComponent.unload();
        if (original === null) {
          await adapter.remove(path);
        } else {
          await adapter.write(path, original);
        }
      }
    },
    input: { storedContent: STORED_CONTENT }
  });
}

describe('FirstRunNoticeComponent', () => {
  it('should show once on a fresh install, apply the preset in one click and undo it', async () => {
    const result = await runNotice('missing');

    expect(result.firstRunNoticeCount).toBe(1);
    expect(JSON.parse(result.contentAfterLoad ?? '')).toStrictEqual({ folder: '', shouldRun: false });
    expect(JSON.parse(result.appliedContent)).toStrictEqual({ folder: '', shouldRun: true });
    expect(result.appliedNoticeText).toContain('Should run: off → on');
    expect(JSON.parse(result.undoneContent)).toStrictEqual({ folder: '', shouldRun: false });
    expect(result.firstRunNoticeCountAfterReload).toBe(0);
  });

  it('should not show when data.json exists', async () => {
    const result = await runNotice('stored');

    expect(result.hasLoadFailed).toBe(false);
    expect(result.firstRunNoticeCount).toBe(0);
    expect(result.contentAfterLoad).toBe(STORED_CONTENT);
  });

  it('should not show when data.json could not be read, and leave the file as it is', async () => {
    const result = await runNotice('unreadable');

    expect(result.hasLoadFailed).toBe(true);
    expect(result.firstRunNoticeCount).toBe(0);
    expect(result.contentAfterLoad).toBe(STORED_CONTENT);
  });
});

describe('PluginSettingsTabBase quick setup row', () => {
  it('should show the changes, apply them after a confirmation and undo them', async () => {
    const result = await runQuickSetup();

    expect(result.buttonTexts).toEqual(['Apply']);
    expect(result.confirmText).toContain('Folder: mine → preset');
    expect(result.confirmText).toContain('Should run: off → on');
    expect(result.contentBeforeConfirm).toBe(STORED_CONTENT);
    expect(result.buttonTextsWhenApplied).toEqual(['Apply', 'Undo']);
    expect(JSON.parse(result.appliedContent)).toStrictEqual({ folder: 'preset', shouldRun: true });
    expect(result.buttonTextsAfterUndo).toEqual(['Apply']);
    expect(JSON.parse(result.undoneContent)).toStrictEqual({ folder: 'mine', shouldRun: false });
  });
});
