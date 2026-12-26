/**
 * @file
 *
 * Integration tests for {@link PluginDataHandler}'s size guard against a live Obsidian, on the harness plugin's real
 * `data.json`. A unit test can only show that a mocked `stat` was consulted; these show that the real adapter
 * reports the size before Obsidian's own `loadData` runs, that a refused load or save leaves the bytes on disk
 * exactly as they were, and that the settings component built on the handler keeps its last saved settings.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

interface GuardResult {
  readonly contentAfterRefusedLoad: null | string;
  readonly contentAfterRefusedSave: null | string;
  readonly contentAfterSettingsRefusal: null | string;
  readonly loadErrorName: string;
  readonly loadOperation: string;
  readonly loadSizeInBytes: number;
  readonly oversizedContent: string;
  readonly saveErrorName: string;
  readonly settingsErrorName: string;
  readonly settingsNameAfterRefusal: string;
  readonly smallContent: string;
}

describe('PluginDataHandler size guard', () => {
  it('should refuse an oversized data.json and an oversized save, leaving the file and the settings intact', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { AsyncEvents, PluginDataHandler, PluginDataSizeLimitExceededError, PluginSettingsComponentBase } }): Promise<GuardResult> {
        const HARNESS_PLUGIN_ID = 'obsidian-lib-integration-test';
        const harnessPlugin = app.plugins.getPlugin(HARNESS_PLUGIN_ID);
        if (!harnessPlugin) {
          throw new Error(`Harness plugin "${HARNESS_PLUGIN_ID}" is not loaded`);
        }

        const adapter = app.vault.adapter;
        const path = `${harnessPlugin.manifest.dir ?? ''}/data.json`;
        const original = await adapter.exists(path) ? await adapter.read(path) : null;

        async function readOrNull(): Promise<null | string> {
          return await adapter.exists(path) ? await adapter.read(path) : null;
        }

        function errorName(error: unknown): string {
          return error instanceof Error ? error.name : String(error);
        }

        try {
          // Multi-byte text: 300 code units, 600 UTF-8 bytes.
          const oversizedContent = `{\n  "name": "${'é'.repeat(300)}"\n}`;
          await adapter.write(path, oversizedContent);
          const handler = new PluginDataHandler(harnessPlugin, { maxSizeInBytes: 400 });

          let loadErrorName = '';
          let loadOperation = '';
          let loadSizeInBytes = 0;
          try {
            await handler.loadData();
          } catch (error) {
            loadErrorName = errorName(error);
            if (error instanceof PluginDataSizeLimitExceededError) {
              loadOperation = error.operation;
              loadSizeInBytes = error.sizeInBytes;
            }
          }
          const contentAfterRefusedLoad = await readOrNull();

          const smallContent = '{\n  "name": "saved"\n}';
          await adapter.write(path, smallContent);
          let saveErrorName = '';
          try {
            await handler.saveData({ name: 'é'.repeat(300) });
          } catch (error) {
            saveErrorName = errorName(error);
          }
          const contentAfterRefusedSave = await readOrNull();

          class Settings {
            public name = 'default';
          }

          const settingsComponent = new PluginSettingsComponentBase<Settings>({
            dataHandler: handler,
            // The harness plugin is a plain `Plugin`, so it raises no `externalSettingsChange`; nothing here needs one.
            pluginEventSource: new AsyncEvents(),
            pluginSettingsClass: Settings
          });
          await settingsComponent.loadWithPromises();
          let settingsErrorName = '';
          try {
            await settingsComponent.editAndSave((settings) => {
              settings.name = 'é'.repeat(300);
            });
          } catch (error) {
            settingsErrorName = errorName(error);
          }
          const settingsNameAfterRefusal = settingsComponent.settings.name;
          const contentAfterSettingsRefusal = await readOrNull();
          settingsComponent.unload();

          return {
            contentAfterRefusedLoad,
            contentAfterRefusedSave,
            contentAfterSettingsRefusal,
            loadErrorName,
            loadOperation,
            loadSizeInBytes,
            oversizedContent,
            saveErrorName,
            settingsErrorName,
            settingsNameAfterRefusal,
            smallContent
          };
        } finally {
          if (original === null) {
            if (await adapter.exists(path)) {
              await adapter.remove(path);
            }
          } else {
            await adapter.write(path, original);
          }
        }
      }
    });

    expect(result.loadErrorName).toBe('PluginDataSizeLimitExceededError');
    expect(result.loadOperation).toBe('load');
    expect(result.loadSizeInBytes).toBe(new TextEncoder().encode(result.oversizedContent).byteLength);
    expect(result.contentAfterRefusedLoad).toBe(result.oversizedContent);

    expect(result.saveErrorName).toBe('PluginDataSizeLimitExceededError');
    expect(result.contentAfterRefusedSave).toBe(result.smallContent);

    expect(result.settingsErrorName).toBe('PluginDataSizeLimitExceededError');
    expect(result.settingsNameAfterRefusal).toBe('saved');
    expect(result.contentAfterSettingsRefusal).toBe(result.smallContent);
  });
});

describe('Obsidian loadData', () => {
  it('workaround canary load-data-hides-parse-error: loadData still answers an unparseable data.json like a missing one', async () => {
    const obsidianLoadData = await evalInObsidian({
      async callback({ app }): Promise<string> {
        const HARNESS_PLUGIN_ID = 'obsidian-lib-integration-test';
        const harnessPlugin = app.plugins.getPlugin(HARNESS_PLUGIN_ID);
        if (!harnessPlugin) {
          throw new Error(`Harness plugin "${HARNESS_PLUGIN_ID}" is not loaded`);
        }

        const adapter = app.vault.adapter;
        const path = `${harnessPlugin.manifest.dir ?? ''}/data.json`;
        const original = await adapter.exists(path) ? await adapter.read(path) : null;
        try {
          await adapter.write(path, '{\n  "name": ');
          return String(await harnessPlugin.loadData());
        } finally {
          if (original === null) {
            if (await adapter.exists(path)) {
              await adapter.remove(path);
            }
          } else {
            await adapter.write(path, original);
          }
        }
      }
    });

    expect(obsidianLoadData).toBe('undefined');
  });
});

interface TwoHandlersResult {
  readonly invalidContent: string;
  readonly keptCopyTexts: string[];
  readonly outcomes: string[];
  readonly shownNoticeTexts: string[];
}

interface UnparseableResult {
  readonly contentAfterLoad: null | string;
  readonly contentAfterSave: null | string;
  readonly invalidContent: string;
  readonly keptCopyTexts: string[];
  readonly loadErrorName: string;
  readonly obsidianLoadData: string;
  readonly settingsName: string;
}

describe('PluginDataHandler unparseable data.json', () => {
  it('should leave an unparseable data.json byte-identical and keep a device-local copy of it', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { AsyncEvents, PluginDataHandler, PluginSettingsComponentBase } }): Promise<UnparseableResult> {
        const HARNESS_PLUGIN_ID = 'obsidian-lib-integration-test';
        const harnessPlugin = app.plugins.getPlugin(HARNESS_PLUGIN_ID);
        if (!harnessPlugin) {
          throw new Error(`Harness plugin "${HARNESS_PLUGIN_ID}" is not loaded`);
        }

        const adapter = app.vault.adapter;
        const path = `${harnessPlugin.manifest.dir ?? ''}/data.json`;
        const original = await adapter.exists(path) ? await adapter.read(path) : null;

        async function readOrNull(): Promise<null | string> {
          return await adapter.exists(path) ? await adapter.read(path) : null;
        }

        const handler = new PluginDataHandler(harnessPlugin);
        const recoveryStore = handler.recoveryStore;
        if (!recoveryStore) {
          throw new Error('The default handler keeps no recovery copies');
        }
        const copiesBefore = await recoveryStore.list();
        const copyIdsBefore = new Set(copiesBefore.map((copy) => copy.id));

        try {
          // Truncated mid-write, the way a crash or a sync tool leaves it.
          const invalidContent = `{\n  "name": "stored-${String(Date.now())}",\n  "count": `;
          await adapter.write(path, invalidContent);

          // The premise: Obsidian itself answers this exactly like a missing file.
          const obsidianLoadData = String(await harnessPlugin.loadData());

          let loadErrorName = '';
          try {
            await handler.loadData();
          } catch (error) {
            loadErrorName = error instanceof Error ? error.name : String(error);
          }

          class Settings {
            public count = 0;
            public name = 'default';
          }

          const settingsComponent = new PluginSettingsComponentBase<Settings>({
            dataHandler: handler,
            // The harness plugin is a plain `Plugin`, so it raises no `externalSettingsChange`; nothing here needs one.
            pluginEventSource: new AsyncEvents(),
            pluginSettingsClass: Settings
          });
          await settingsComponent.loadWithPromises();
          const settingsName = settingsComponent.settings.name;
          const contentAfterLoad = await readOrNull();
          await settingsComponent.saveToFile();
          const contentAfterSave = await readOrNull();
          settingsComponent.unload();

          const copiesAfter = await recoveryStore.list();
          const keptCopyTexts = copiesAfter
            .filter((copy) => !copyIdsBefore.has(copy.id))
            .map((copy) => copy.rawText);

          return {
            contentAfterLoad,
            contentAfterSave,
            invalidContent,
            keptCopyTexts,
            loadErrorName,
            obsidianLoadData,
            settingsName
          };
        } finally {
          for (const copy of await recoveryStore.list()) {
            if (!copyIdsBefore.has(copy.id)) {
              await recoveryStore.remove(copy.id);
            }
          }
          if (original === null) {
            if (await adapter.exists(path)) {
              await adapter.remove(path);
            }
          } else {
            await adapter.write(path, original);
          }
        }
      }
    });

    expect(result.obsidianLoadData).toBe('undefined');
    expect(result.loadErrorName).toBe('PluginDataParseError');
    expect(result.contentAfterLoad).toBe(result.invalidContent);
    expect(result.contentAfterSave).toBe(result.invalidContent);
    expect(result.settingsName).toBe('default');
    expect(result.keptCopyTexts).toStrictEqual([result.invalidContent]);
  });

  it('should show one notice and keep one copy when two handlers of a plugin read the damaged file at once', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { PluginDataHandler } }): Promise<TwoHandlersResult> {
        const HARNESS_PLUGIN_ID = 'obsidian-lib-integration-test';
        const harnessPlugin = app.plugins.getPlugin(HARNESS_PLUGIN_ID);
        if (!harnessPlugin) {
          throw new Error(`Harness plugin "${HARNESS_PLUGIN_ID}" is not loaded`);
        }

        const adapter = app.vault.adapter;
        const path = `${harnessPlugin.manifest.dir ?? ''}/data.json`;
        const original = await adapter.exists(path) ? await adapter.read(path) : null;

        // What `PluginBase`'s placeholder settings component and the plugin's own one do on every start.
        const handlers = [new PluginDataHandler(harnessPlugin), new PluginDataHandler(harnessPlugin)];
        const recoveryStore = handlers[0]?.recoveryStore;
        if (!recoveryStore) {
          throw new Error('The default handler keeps no recovery copies');
        }
        const copiesBefore = await recoveryStore.list();
        const copyIdsBefore = new Set(copiesBefore.map((copy) => copy.id));

        // Recorded as they arrive: a notice hides by itself, and a later one could replace an earlier one.
        const shownNoticeTexts: string[] = [];
        const observer = new MutationObserver((mutations) => {
          for (const node of mutations.flatMap((mutation) => [...mutation.addedNodes])) {
            const text = node.textContent ?? '';
            if (node instanceof HTMLElement && node.matches('.notice') && text.includes(path)) {
              shownNoticeTexts.push(text);
            }
          }
        });
        observer.observe(activeDocument.body, { childList: true, subtree: true });

        try {
          const invalidContent = `{\n  "name": "stored-${String(Date.now())}",\n  "count": `;
          await adapter.write(path, invalidContent);
          const outcomes = await Promise.allSettled(handlers.map((handler) => handler.loadData()));
          const copiesAfter = await recoveryStore.list();
          return {
            invalidContent,
            keptCopyTexts: copiesAfter.filter((copy) => !copyIdsBefore.has(copy.id)).map((copy) => copy.rawText),
            outcomes: outcomes.map((outcome) => outcome.status),
            shownNoticeTexts
          };
        } finally {
          observer.disconnect();
          for (const copy of await recoveryStore.list()) {
            if (!copyIdsBefore.has(copy.id)) {
              await recoveryStore.remove(copy.id);
            }
          }
          if (original === null) {
            if (await adapter.exists(path)) {
              await adapter.remove(path);
            }
          } else {
            await adapter.write(path, original);
          }
        }
      }
    });

    expect(result).toStrictEqual({
      invalidContent: result.invalidContent,
      keptCopyTexts: [result.invalidContent],
      outcomes: ['rejected', 'rejected'],
      shownNoticeTexts: [expect.stringContaining('a copy of it was kept')]
    });
  });
});

interface UnreadableResult {
  readonly contentAfterFailure: string;
  readonly contentAfterSave: string;
  readonly errorName: string;
  readonly nameInMemory: string;
  readonly obsidianExists: string;
  readonly obsidianLoadData: string;
  readonly storedContent: string;
}

interface UnreadableRunParams {
  readonly errorMessage: string;
  readonly isReload: boolean;
}

describe('PluginDataHandler unreadable data.json', () => {
  /**
   * Makes every read of the harness plugin's `data.json` fail inside the real adapter, loads or reloads settings from
   * it, and saves once the file is readable again.
   *
   * @param params - The parameters.
   * @returns What was on disk and in memory.
   */
  async function run(params: UnreadableRunParams): Promise<UnreadableResult> {
    return await evalInObsidian({
      async callback({ app, errorMessage, isReload, lib: { AsyncEvents, castTo, FILE_SYSTEM_TIMEOUT_MESSAGE, PluginDataHandler, PluginSettingsComponentBase } }): Promise<UnreadableResult> {
        const HARNESS_PLUGIN_ID = 'obsidian-lib-integration-test';
        const harnessPlugin = app.plugins.getPlugin(HARNESS_PLUGIN_ID);
        if (!harnessPlugin) {
          throw new Error(`Harness plugin "${HARNESS_PLUGIN_ID}" is not loaded`);
        }

        type FileCall = (...$arguments: unknown[]) => Promise<unknown>;
        type FileCalls = Record<string, FileCall>;

        const adapter = app.vault.adapter;
        const path = `${harnessPlugin.manifest.dir ?? ''}/data.json`;
        const original = await adapter.exists(path) ? await adapter.read(path) : null;

        // Obsidian rejects a timed-out call as a whole, from its queue. Any other failure comes from the file system
        // underneath, where the adapter's own `exists` and `readJson` swallow it.
        const isTimeout = errorMessage === FILE_SYSTEM_TIMEOUT_MESSAGE;
        const holder = castTo<Record<'fsPromises', FileCalls>>(adapter);
        const target = isTimeout ? castTo<FileCalls>(adapter) : holder.fsPromises;
        const methodNames = isTimeout ? ['exists', 'read', 'stat'] : ['access', 'readFile', 'stat'];
        const originalFsPromises = holder.fsPromises;

        function breakReads(): void {
          const overrides: FileCalls = {};
          for (const name of methodNames) {
            const originalCall = target[name];
            overrides[name] = async (...$arguments): Promise<unknown> => {
              if (String($arguments[0]).replaceAll('\\', '/').endsWith(path)) {
                throw Object.assign(new Error(errorMessage), isTimeout ? {} : { code: 'EPERM' });
              }
              return await originalCall?.apply(target, $arguments);
            };
          }
          if (isTimeout) {
            Object.assign(adapter, overrides);
          } else {
            holder.fsPromises = Object.assign(Object.create(originalFsPromises), overrides);
          }
        }

        function restoreReads(): void {
          if (isTimeout) {
            for (const name of methodNames) {
              Reflect.deleteProperty(adapter, name);
            }
          } else {
            holder.fsPromises = originalFsPromises;
          }
        }

        class Settings {
          public name = 'default';
        }

        const settingsComponent = new PluginSettingsComponentBase<Settings>({
          dataHandler: new PluginDataHandler(harnessPlugin),
          // The harness plugin is a plain `Plugin`, so it raises no `externalSettingsChange`; nothing here needs one.
          pluginEventSource: new AsyncEvents(),
          pluginSettingsClass: Settings
        });

        try {
          const storedContent = '{\n  "name": "stored"\n}';
          await adapter.write(path, storedContent);
          if (isReload) {
            await settingsComponent.loadWithPromises();
          }

          breakReads();
          let obsidianExists = '';
          let obsidianLoadData = '';
          let errorName = '';
          try {
            // The premise: Obsidian itself does not tell an unreadable file from a missing one.
            obsidianExists = await adapter.exists(path).then(String).catch(() => 'rejected');
            obsidianLoadData = String(await harnessPlugin.loadData());
            if (isReload) {
              await settingsComponent.onExternalSettingsChange();
            } else {
              await settingsComponent.loadWithPromises();
            }
          } catch (error) {
            // The component wraps the failure of its own load.
            const cause = error instanceof AggregateError ? error.errors[0] : error;
            errorName = cause instanceof Error ? cause.name : String(cause);
          } finally {
            restoreReads();
          }

          const contentAfterFailure = await adapter.read(path);
          const nameInMemory = settingsComponent.settings.name;
          try {
            await settingsComponent.setLibraryRecordValue('probe', 1);
          } catch {
            // Refused, which is what the bytes on disk are compared for.
          }
          const contentAfterSave = await adapter.read(path);
          return { contentAfterFailure, contentAfterSave, errorName, nameInMemory, obsidianExists, obsidianLoadData, storedContent };
        } finally {
          settingsComponent.unload();
          if (original === null) {
            await adapter.remove(path);
          } else {
            await adapter.write(path, original);
          }
        }
      },
      input: { errorMessage: params.errorMessage, isReload: params.isReload }
    });
  }

  const failures = [
    { errorMessage: 'File system operation timed out.', obsidianExists: 'rejected' },
    { errorMessage: 'EPERM: operation not permitted', obsidianExists: 'false' }
  ];

  it.each(failures)('should fail the initial load and leave the file byte-identical, even after a save: $errorMessage', async ({ errorMessage, obsidianExists }) => {
    const result = await run({ errorMessage, isReload: false });

    expect(result.obsidianExists).toBe(obsidianExists);
    expect(result.obsidianLoadData).toBe('undefined');
    expect(result.errorName).toBe('PluginDataReadError');
    expect(result.contentAfterFailure).toBe(result.storedContent);
    expect(result.contentAfterSave).toBe(result.storedContent);
  });

  it.each(failures)('should keep the settings on a reload, so a later save writes them and not the defaults: $errorMessage', async ({ errorMessage }) => {
    const result = await run({ errorMessage, isReload: true });

    expect(result.obsidianLoadData).toBe('undefined');
    expect(result.errorName).toBe('');
    expect(result.nameInMemory).toBe('stored');
    expect(result.contentAfterFailure).toBe(result.storedContent);
    expect(JSON.parse(result.contentAfterSave)).toStrictEqual({ __obsidianLib: { probe: 1 }, name: 'stored' });
  });
});
