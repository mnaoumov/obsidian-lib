import type { AsyncEventRef } from '@mnaoumov/typescript-lib/async-events';
import type { Plugin } from 'obsidian';

import { SilentError } from '@mnaoumov/typescript-lib/error';
import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { DataHandler } from '../data-handler.ts';
import type { PluginEventSource } from '../plugin/plugin-event-source.ts';
import type { SettingsPreset } from '../settings-presets.ts';
import type {
  SettingsRecoveryCopy,
  SettingsRecoveryStore,
  SettingsRecoveryStoreKeepParams
} from '../settings-recovery.ts';

import {
  PluginDataHandler,
  PluginDataParseError,
  PluginDataReadError
} from '../data-handler.ts';
import { FILE_SYSTEM_TIMEOUT_MESSAGE } from '../file-system-timeout.ts';
import { SettingsRecoveryReason } from '../settings-recovery.ts';
import { ComponentEx } from './component-ex.ts';
import {
  PluginSettingsComponentBase,
  PluginSettingsImportError,
  PluginSettingsNotLoadedError
} from './plugin-settings-component.ts';

vi.mock('../../../debug.ts', () => ({
  getObsidianLibDebugger: vi.fn(() => vi.fn())
}));

class JsonRoundTripDataHandler implements DataHandler {
  public loadData = vi.fn(() => Promise.resolve(this.json === null ? null : JSON.parse(this.json)));

  public saveData = vi.fn((data: unknown) => {
    this.json = JSON.stringify(data) ?? null;
    return noopAsync();
  });

  public constructor(private json: null | string) {}
}

class MockDataHandler implements DataHandler {
  public loadData = vi.fn(() => Promise.resolve(this.data));

  private _data: unknown;

  public saveData = vi.fn((d: unknown) => {
    this._data = d;
    return noopAsync();
  });

  public get data(): unknown {
    return this._data;
  }

  public constructor(data: unknown) {
    this._data = data;
  }
}

class SettingsWithPrivateField {
  public name = 'default';

  public get secret(): string {
    return this._secret;
  }

  public set secret(value: string) {
    this._secret = value;
  }

  private _secret = 'hidden';
}

class TestSettings {
  public count = 0;
  public name = 'default';
}

function createComponent(dataHandler: MockDataHandler): PluginSettingsComponentBase<TestSettings> {
  return new PluginSettingsComponentBase({
    dataHandler,
    pluginEventSource: createMockPluginEventSource(),
    pluginSettingsClass: TestSettings
  });
}

function createMockPluginEventSource(): PluginEventSource {
  const source: PluginEventSource = strictProxy<PluginEventSource>({
    offref: noop,
    on(name: string, callback: () => void, thisArgument?: unknown): AsyncEventRef {
      return { asyncEventSource: source, callback, name, thisArgument };
    }
  });
  return source;
}

describe('PluginSettingsComponentBase', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should bind loadData/saveData to the params object', async () => {
    const dataHandler = new MockDataHandler({ count: 42, name: 'bound' });

    const component = createComponent(dataHandler);
    await component.loadWithPromises();

    expect(component.settings.count).toBe(42);
    expect(component.settings.name).toBe('bound');

    await component.editAndSave((settings) => {
      settings.name = 'updated';
    });

    expect((dataHandler.data as TestSettings).name).toBe('updated');
  });

  it('should have default settings after construction', () => {
    const component = createComponent(new MockDataHandler({}));
    expect(component.defaultSettings).toEqual({ count: 0, name: 'default' });
    expect(component.settings).toEqual({ count: 0, name: 'default' });
  });

  it('should load settings from file on onload', async () => {
    const component = createComponent(new MockDataHandler({ count: 5, name: 'loaded' }));
    await component.loadWithPromises();
    expect(component.settings.count).toBe(5);
    expect(component.settings.name).toBe('loaded');
  });

  it('should write the default record when data is null on load', async () => {
    const dataHandler = new MockDataHandler(null);
    const component = createComponent(dataHandler);
    await component.loadWithPromises();
    expect(component.settings).toEqual({ count: 0, name: 'default' });
    expect(dataHandler.saveData).toHaveBeenCalledOnce();
    expect(dataHandler.data).toStrictEqual({ count: 0, name: 'default' });
  });

  it('should write the default record when data is undefined on load', async () => {
    const dataHandler = new MockDataHandler(undefined);
    const component = createComponent(dataHandler);
    await component.loadWithPromises();
    expect(component.settings).toEqual({ count: 0, name: 'default' });
    expect(dataHandler.saveData).toHaveBeenCalledOnce();
    expect(dataHandler.data).toStrictEqual({ count: 0, name: 'default' });
  });

  it.each([
    ['nothing is stored', undefined, true],
    ['null is stored', null, true],
    ['an empty record is stored', {}, false]
  ])('should tell a first install when %s, and keep the answer after its own save', async (_title, data, isFirstInstall) => {
    const component = createComponent(new MockDataHandler(data));
    expect(component.isFirstInstall).toBe(false);
    await component.loadWithPromises();
    expect(component.isFirstInstall).toBe(isFirstInstall);

    await component.loadFromFile(false);
    expect(component.isFirstInstall).toBe(isFirstInstall);
  });

  it('should not rewrite the default record it wrote itself', async () => {
    const dataHandler = new MockDataHandler(null);
    const component = createComponent(dataHandler);
    await component.loadWithPromises();

    await component.loadFromFile(false);

    expect(dataHandler.saveData).toHaveBeenCalledOnce();
  });

  it('should handle non-object data on load', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      noop();
    });
    const component = createComponent(new MockDataHandler('invalid'));
    await component.loadWithPromises();
    expect(component.settings).toEqual({ count: 0, name: 'default' });
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('Invalid settings'));
    consoleSpy.mockRestore();
  });

  it('should set a property and return validation message', async () => {
    const component = createComponent(new MockDataHandler({}));
    await component.loadWithPromises();
    const message = await component.setProperty('name', 'updated');
    expect(message).toBe('');
    expect(component.settingsState.inputValues.name).toBe('updated');
  });

  it('should validate property and use default for invalid values', async () => {
    class ValidatingComponent extends PluginSettingsComponentBase<TestSettings> {
      protected override registerValidators(): void {
        super.registerValidators();
        this.registerValidator('count', (value) => {
          return value < 0 ? 'Count must be non-negative' : undefined;
        });
      }
    }

    const component = new ValidatingComponent({
      dataHandler: new MockDataHandler({}),
      pluginEventSource: createMockPluginEventSource(),
      pluginSettingsClass: TestSettings
    });
    await component.loadWithPromises();

    const message = await component.setProperty('count', -1);
    expect(message).toBe('Count must be non-negative');
    expect(component.settingsState.inputValues.count).toBe(-1);
    expect(component.settingsState.effectiveValues.count).toBe(0); // Default
  });

  it('should save to file when settings changed', async () => {
    const dataHandler = new MockDataHandler({});
    const component = createComponent(dataHandler);
    await component.loadWithPromises();

    await component.setProperty('name', 'changed');
    await component.saveToFile();

    expect(dataHandler.saveData).toHaveBeenCalled();
  });

  it('should restore the last saved settings in memory when a save is refused, and rethrow', async () => {
    const dataHandler = new MockDataHandler({ count: 1, name: 'saved' });
    const component = createComponent(dataHandler);
    await component.loadWithPromises();

    const refusal = new Error('refused');
    vi.mocked(dataHandler.saveData).mockRejectedValueOnce(refusal);
    await component.setProperty('name', 'rejected');
    await expect(component.saveToFile()).rejects.toBe(refusal);

    expect(component.settings.name).toBe('saved');
    expect(dataHandler.data).toStrictEqual({ count: 1, name: 'saved' });

    await component.setProperty('count', 2);
    await component.saveToFile();
    expect(dataHandler.data).toStrictEqual({ count: 2, name: 'saved' });
  });

  it('should not save to file when settings unchanged', async () => {
    const dataHandler = new MockDataHandler({ count: 0, name: 'default' });
    const component = createComponent(dataHandler);
    await component.loadWithPromises();

    vi.mocked(dataHandler.saveData).mockClear();
    await component.saveToFile();

    expect(dataHandler.saveData).not.toHaveBeenCalled();
  });

  it('should not write data.json again when loading the record it wrote, with a private field', async () => {
    const dataHandler = new JsonRoundTripDataHandler(null);
    const component = new PluginSettingsComponentBase({
      dataHandler,
      pluginEventSource: createMockPluginEventSource(),
      pluginSettingsClass: SettingsWithPrivateField
    });
    await component.loadWithPromises();
    expect(dataHandler.saveData).toHaveBeenCalledOnce();

    await component.loadFromFile(false);
    await component.loadFromFile(false);

    expect(dataHandler.saveData).toHaveBeenCalledOnce();
  });

  it('should trigger loadSettings event on load', async () => {
    const component = createComponent(new MockDataHandler({}));
    const callback = vi.fn();
    component.on('loadSettings', callback);
    await component.loadWithPromises();
    expect(callback).toHaveBeenCalledWith(
      expect.objectContaining({ inputValues: { count: 0, name: 'default' } }),
      true
    );
  });

  it('should trigger saveSettings event on save', async () => {
    const component = createComponent(new MockDataHandler({}));
    await component.loadWithPromises();

    const callback = vi.fn();
    component.on('saveSettings', callback);

    await component.setProperty('name', 'saved');
    await component.saveToFile('testContext');

    expect(callback).toHaveBeenCalled();
  });

  it('should handle onExternalSettingsChange', async () => {
    const dataHandler = new MockDataHandler({ count: 1, name: 'initial' });
    const component = createComponent(dataHandler);
    await component.loadWithPromises();

    vi.mocked(dataHandler.loadData).mockResolvedValue({ count: 2, name: 'external' });
    await component.onExternalSettingsChange();

    expect(component.settings.count).toBe(2);
    expect(component.settings.name).toBe('external');
  });

  it('should editAndSave', async () => {
    const dataHandler = new MockDataHandler({});
    const component = createComponent(dataHandler);
    await component.loadWithPromises();

    await component.editAndSave((settings) => {
      settings.name = 'edited';
    });

    expect(dataHandler.saveData).toHaveBeenCalled();
    expect(component.settings.name).toBe('edited');
  });

  it('should ensureSafe by replacing invalid values with defaults', async () => {
    class ValidatingComponent extends PluginSettingsComponentBase<TestSettings> {
      protected override registerValidators(): void {
        super.registerValidators();
        this.registerValidator('count', (value) => {
          return value < 0 ? 'Invalid' : undefined;
        });
      }
    }

    const component = new ValidatingComponent({
      dataHandler: new MockDataHandler({}),
      pluginEventSource: createMockPluginEventSource(),
      pluginSettingsClass: TestSettings
    });
    await component.loadWithPromises();

    const settings: TestSettings = { count: -5, name: 'test' };
    await component.ensureSafe(settings);
    expect(settings.count).toBe(0); // Replaced with default
    expect(settings.name).toBe('test'); // Kept since valid
  });

  it('should getSafeCopy', async () => {
    class ValidatingComponent extends PluginSettingsComponentBase<TestSettings> {
      protected override registerValidators(): void {
        super.registerValidators();
        this.registerValidator('count', (value) => {
          return value < 0 ? 'Invalid' : undefined;
        });
      }
    }

    const component = new ValidatingComponent({
      dataHandler: new MockDataHandler({}),
      pluginEventSource: createMockPluginEventSource(),
      pluginSettingsClass: TestSettings
    });
    await component.loadWithPromises();

    const original: TestSettings = { count: -1, name: 'test' };
    const safe = await component.getSafeCopy(original);
    expect(safe.count).toBe(0);
    expect(safe.name).toBe('test');
    // Original should not be modified
    expect(original.count).toBe(-1);
  });

  it('should revalidate and return validation messages', async () => {
    class ValidatingComponent extends PluginSettingsComponentBase<TestSettings> {
      protected override registerValidators(): void {
        super.registerValidators();
        this.registerValidator('name', (value) => {
          return value === '' ? 'Name required' : undefined;
        });
      }
    }

    const component = new ValidatingComponent({
      dataHandler: new MockDataHandler({}),
      pluginEventSource: createMockPluginEventSource(),
      pluginSettingsClass: TestSettings
    });
    await component.loadWithPromises();

    await component.setProperty('name', '');
    const messages = await component.revalidate();
    expect(messages.name).toBe('Name required');
  });

  it('should handle legacy settings converters', async () => {
    class LegacySettings {
      public legacyField = '';
      public oldName = '';
    }

    class LegacyComponent extends PluginSettingsComponentBase<TestSettings> {
      protected override registerLegacySettingsConverters(): void {
        super.registerLegacySettingsConverters();
        this.registerLegacySettingsConverter(
          LegacySettings,
          (legacy) => {
            if (!legacy.oldName) {
              return;
            }

            legacy.name = legacy.oldName;
            delete legacy.oldName;
          }
        );
      }
    }

    const component = new LegacyComponent({
      dataHandler: new MockDataHandler({ oldName: 'migrated' }),
      pluginEventSource: createMockPluginEventSource(),
      pluginSettingsClass: TestSettings
    });
    await component.loadWithPromises();
    expect(component.settings.name).toBe('migrated');
  });

  it('should keep the default when a legacy converter assigns undefined', async () => {
    class LegacySettings {
      public oldName = '';
    }

    class LegacyComponent extends PluginSettingsComponentBase<TestSettings> {
      protected override registerLegacySettingsConverters(): void {
        super.registerLegacySettingsConverters();
        this.registerLegacySettingsConverter(
          LegacySettings,
          (legacy) => {
            // An unconditional assignment from a key the record does not carry.
            legacy.name = castTo<string>(legacy.oldName);
          }
        );
      }
    }

    const dataHandler = new MockDataHandler(null);
    const component = new LegacyComponent({
      dataHandler,
      pluginEventSource: createMockPluginEventSource(),
      pluginSettingsClass: TestSettings
    });
    await component.loadWithPromises();
    expect(component.settings.name).toBe('default');
    expect(dataHandler.data).toStrictEqual({ count: 0, name: 'default' });
  });

  it('should delete legacy keys that are not in current settings', async () => {
    class LegacyComponent extends PluginSettingsComponentBase<TestSettings> {
      protected override registerLegacySettingsConverters(): void {
        super.registerLegacySettingsConverters();
        this.registerLegacySettingsConverter(
          class {
            public legacyOnlyField = 'old';
          },
          () => {
            // Converter does nothing, but legacyOnlyField should be cleaned up
          }
        );
      }
    }

    // Data has a legacy key that is in legacySettingsKeys but not in pluginSettingKeys
    const component = new LegacyComponent({
      dataHandler: new MockDataHandler({ count: 1, legacyOnlyField: 'stale', name: 'test' }),
      pluginEventSource: createMockPluginEventSource(),
      pluginSettingsClass: TestSettings
    });
    await component.loadWithPromises();
    expect(component.settings.count).toBe(1);
    expect(component.settings.name).toBe('test');
  });

  it('should skip keys that are neither in plugin settings nor legacy settings', async () => {
    class LegacyComponent extends PluginSettingsComponentBase<TestSettings> {
      protected override registerLegacySettingsConverters(): void {
        super.registerLegacySettingsConverters();
        this.registerLegacySettingsConverter(
          class {
            public legacyField = '';
          },
          () => {
            // No-op converter
          }
        );
      }
    }

    // Data has 'unknownField' which is NOT in pluginSettingKeys and NOT in legacySettingsKeys
    const component = new LegacyComponent({
      dataHandler: new MockDataHandler({ count: 1, name: 'test', unknownField: 'should-stay' }),
      pluginEventSource: createMockPluginEventSource(),
      pluginSettingsClass: TestSettings
    });
    await component.loadWithPromises();
    expect(component.settings.count).toBe(1);
  });

  it('should ignore unknown properties in raw record', async () => {
    const component = createComponent(new MockDataHandler({ count: 1, name: 'test', unknownProperty: 'ignored' }));
    await component.loadWithPromises();
    expect(component.settings.count).toBe(1);
  });

  it('should warn about type mismatches in raw record', async () => {
    const component = createComponent(new MockDataHandler({ count: 'not-a-number', name: 'test' }));
    await component.loadWithPromises();
    // Should still load the value but log a debug warning
    expect(component.settings.name).toBe('test');
  });

  it('should save normalized data when loaded record differs from raw', async () => {
    const params = new MockDataHandler({ count: 5, extraField: 'removed', name: 'test' });
    const component = createComponent(params);
    await component.loadWithPromises();
    // saveData should have been called because the normalized record differs from the raw one
    expect(params.saveData).toHaveBeenCalled();
  });

  it('should not write data.json back on an external reload of a record that is not normalized', async () => {
    const dataHandler = new MockDataHandler({ count: 1, name: 'initial' });
    const component = createComponent(dataHandler);
    await component.loadWithPromises();
    expect(dataHandler.saveData).not.toHaveBeenCalled();

    const externalRecord = { count: 2, extraField: 'from another version', name: 'external' };
    vi.mocked(dataHandler.loadData).mockResolvedValue(externalRecord);
    await component.onExternalSettingsChange();

    expect(dataHandler.saveData).not.toHaveBeenCalled();
    expect(component.settings).toEqual({ count: 2, name: 'external' });
  });

  it('should still write data.json on the initial load of a record that is not normalized', async () => {
    const dataHandler = new MockDataHandler({ count: 2, extraField: 'from another version', name: 'external' });
    const component = createComponent(dataHandler);
    await component.loadWithPromises();

    expect(dataHandler.saveData).toHaveBeenCalledOnce();
    expect(dataHandler.data).toStrictEqual({ count: 2, name: 'external' });
  });

  it('should validate with empty validators returning no errors', async () => {
    const component = createComponent(new MockDataHandler({}));
    const result = await component.validate({ count: 1, name: 'valid' });
    expect(result).toEqual({});
  });

  it('should return false for non-string property names in isValidPropertyName', () => {
    const component = createComponent(new MockDataHandler({}));
    // Access the private method to test the non-string guard
    const isValidPropertyName = component['isValidPropertyName'](123);
    expect(isValidPropertyName).toBe(false);
  });

  it('should handle validator returning empty string (no error)', async () => {
    class ValidatingComponent extends PluginSettingsComponentBase<TestSettings> {
      protected override registerValidators(): void {
        super.registerValidators();
        this.registerValidator('count', (value) => {
          return value < 0 ? 'Count must be non-negative' : '';
        });
      }
    }

    const component = new ValidatingComponent({
      dataHandler: new MockDataHandler({}),
      pluginEventSource: createMockPluginEventSource(),
      pluginSettingsClass: TestSettings
    });
    await component.loadWithPromises();

    // Valid value - validator returns empty string
    const result = await component.validate({ count: 5, name: 'test' });
    expect(result).toEqual({});
  });

  it('should use input value for effective when no validation error', async () => {
    const component = createComponent(new MockDataHandler({}));
    await component.loadWithPromises();

    // Set a valid property - effective should equal input, not default
    await component.setProperty('name', 'custom');
    expect(component.settingsState.effectiveValues.name).toBe('custom');
    expect(component.settingsState.inputValues.name).toBe('custom');
  });

  it('should load settings with validation error and use defaults for effective values', async () => {
    class ValidatingComponent extends PluginSettingsComponentBase<TestSettings> {
      protected override registerValidators(): void {
        super.registerValidators();
        this.registerValidator('count', (value) => {
          return value < 0 ? 'Must be non-negative' : undefined;
        });
      }
    }

    // Load from file with an invalid count
    const component = new ValidatingComponent({
      dataHandler: new MockDataHandler({ count: -5, name: 'test' }),
      pluginEventSource: createMockPluginEventSource(),
      pluginSettingsClass: TestSettings
    });
    await component.loadWithPromises();

    // Input should have the raw value, effective should have the default
    expect(component.settingsState.inputValues.count).toBe(-5);
    expect(component.settingsState.effectiveValues.count).toBe(0);
    expect(component.settingsState.validationMessages.count).toBe('Must be non-negative');
  });

  it('should support off to remove event listener', async () => {
    const component = createComponent(new MockDataHandler({}));
    await component.loadWithPromises();

    const callback = vi.fn();
    component.on('loadSettings', callback);
    component.off('loadSettings', callback);

    await component.loadFromFile(true);

    expect(callback).not.toHaveBeenCalled();
  });

  it('should support offref to remove event listener by reference', async () => {
    const component = createComponent(new MockDataHandler({}));
    await component.loadWithPromises();

    const callback = vi.fn();
    const reference = component.on('loadSettings', callback);
    component.offref(reference);

    await component.loadFromFile(true);

    expect(callback).not.toHaveBeenCalled();
  });

  it('should support once for single-fire event listener', async () => {
    const component = createComponent(new MockDataHandler({}));
    await component.loadWithPromises();

    const callback = vi.fn();
    component.once('loadSettings', callback);

    await component.loadFromFile(true);
    await component.loadFromFile(true);

    expect(callback).toHaveBeenCalledOnce();
  });

  describe('whenLoadedFromFile', () => {
    it('should stay pending until the settings have been read from the file', async () => {
      const component = createComponent(new MockDataHandler({ count: 5, name: 'loaded' }));

      let isResolved = false;
      const whenLoadedFromFilePromise = component.whenLoadedFromFile().then(() => {
        isResolved = true;
      });
      await noopAsync();

      expect(isResolved).toBe(false);

      await component.loadWithPromises();
      await whenLoadedFromFilePromise;

      expect(isResolved).toBe(true);
      expect(component.settings.name).toBe('loaded');
    });

    it('should resolve immediately once the settings have been read', async () => {
      const component = createComponent(new MockDataHandler({}));
      await component.loadWithPromises();

      await expect(component.whenLoadedFromFile()).resolves.toBeUndefined();
    });

    it('should release every waiter and keep resolving across reloads', async () => {
      const component = createComponent(new MockDataHandler({}));

      const whenLoadedFromFilePromises = [component.whenLoadedFromFile(), component.whenLoadedFromFile()];
      await component.loadWithPromises();
      await Promise.all(whenLoadedFromFilePromises);
      await component.loadFromFile(false);

      await expect(component.whenLoadedFromFile()).resolves.toBeUndefined();
    });
  });

  describe('a component that knows no properties', () => {
    // `PluginBase` adds a placeholder `PluginSettingsComponentBase<object>` during `onload` and only
    // replaces it in `onloadImpl`. Its `pluginSettingsClass` is `Object`, so it has no property names --
    // and it used to normalize `data.json` down to `{}` on load, erasing every real setting. Reported as
    // `Embed HTML` #15 and `CodeScript Toolkit` #59.
    function createEmptyComponent(dataHandler: MockDataHandler): PluginSettingsComponentBase<object> {
      return new PluginSettingsComponentBase<object>({
        dataHandler,
        pluginEventSource: createMockPluginEventSource(),
        pluginSettingsClass: Object
      });
    }

    it('should not overwrite settings it cannot describe', async () => {
      const savedSettings = {
        defaultHeight: 'fit-content',
        shouldShowOpenInExternalBrowserButton: false
      };
      const dataHandler = new MockDataHandler({ ...savedSettings });
      const component = createEmptyComponent(dataHandler);

      await component.loadWithPromises();

      expect(dataHandler.saveData).not.toHaveBeenCalled();
      expect(dataHandler.data).toStrictEqual(savedSettings);
    });

    it('should still announce the load', async () => {
      // The placeholder has to keep firing `loadSettings`, or anything waiting on the initial load hangs.
      const dataHandler = new MockDataHandler({ defaultHeight: 'fit-content' });
      const component = createEmptyComponent(dataHandler);
      await component.loadWithPromises();

      const callback = vi.fn();
      component.on('loadSettings', callback);

      await component.loadFromFile(true);

      expect(callback).toHaveBeenCalledOnce();
    });

    it('should leave an already-empty file alone', async () => {
      const dataHandler = new MockDataHandler({});
      const component = createEmptyComponent(dataHandler);

      await component.loadWithPromises();

      expect(dataHandler.saveData).not.toHaveBeenCalled();
    });

    it('should not create a file when nothing is stored', async () => {
      const dataHandler = new MockDataHandler(null);
      const component = createEmptyComponent(dataHandler);

      await component.loadWithPromises();

      expect(dataHandler.saveData).not.toHaveBeenCalled();
    });
  });
});

class MemoryRecoveryStore implements SettingsRecoveryStore {
  public readonly copies: SettingsRecoveryCopy[] = [];
  public keepError: Error | null = null;

  public keep(params: SettingsRecoveryStoreKeepParams): Promise<SettingsRecoveryCopy> {
    if (this.keepError) {
      return Promise.reject(this.keepError);
    }
    const copy = { ...params, id: `copy-${String(this.copies.length)}`, keptAt: this.copies.length };
    this.copies.push(copy);
    return Promise.resolve(copy);
  }

  public list(): Promise<SettingsRecoveryCopy[]> {
    return Promise.resolve([...this.copies].reverse());
  }

  public remove(): Promise<void> {
    return noopAsync();
  }
}

class RecoveringDataHandler extends MockDataHandler {
  public loadError: Error | null = null;

  public constructor(data: unknown, public readonly recoveryStore: MemoryRecoveryStore | null = new MemoryRecoveryStore()) {
    super(data);
    this.loadData.mockImplementation(() => this.loadError ? Promise.reject(this.loadError) : Promise.resolve(this.data));
  }
}

function createParseError(recoveryCopy: null | SettingsRecoveryCopy): PluginDataParseError {
  return new PluginDataParseError({ cause: new SyntaxError('x'), path: 'p/data.json', pluginId: 'foo', pluginName: 'Foo', recoveryCopy });
}

const KEPT_COPY: SettingsRecoveryCopy = { id: 'kept', keptAt: 0, path: 'p/data.json', rawText: '{', reason: SettingsRecoveryReason.InvalidJson };

describe('PluginSettingsComponentBase recovery', () => {
  it('should run on defaults and write nothing when data.json does not parse', async () => {
    const dataHandler = new RecoveringDataHandler(undefined);
    dataHandler.loadError = createParseError(KEPT_COPY);
    const component = createComponent(dataHandler);
    const loaded = vi.fn();
    component.on('loadSettings', loaded);

    await component.loadWithPromises();
    await component.whenLoadedFromFile();

    expect(component.settings).toEqual({ count: 0, name: 'default' });
    expect(component.isFirstInstall).toBe(false);
    expect(dataHandler.saveData).not.toHaveBeenCalled();
    expect(loaded).toHaveBeenCalledWith(expect.anything(), true);

    // Nothing is saved until the user changes a setting: then the copy kept on this device is what survives.
    await component.saveToFile();
    expect(dataHandler.saveData).not.toHaveBeenCalled();
  });

  it('should keep the settings in memory when a reload finds data.json unparseable', async () => {
    const dataHandler = new RecoveringDataHandler({ count: 7, name: 'stored' });
    const component = createComponent(dataHandler);
    await component.loadWithPromises();
    const loaded = vi.fn();
    component.on('loadSettings', loaded);

    dataHandler.loadError = createParseError(KEPT_COPY);
    await component.onExternalSettingsChange();

    expect(component.settings).toEqual({ count: 7, name: 'stored' });
    expect(loaded).not.toHaveBeenCalled();
  });

  it('should fail the load when no recovery copy was kept', async () => {
    const dataHandler = new RecoveringDataHandler(undefined, null);
    dataHandler.loadError = createParseError(null);
    const component = createComponent(dataHandler);

    await expect(component.loadWithPromises()).rejects.toThrow();
    expect(dataHandler.saveData).not.toHaveBeenCalled();
  });

  it('should keep a copy before a first save that drops a stored value', async () => {
    const dataHandler = new RecoveringDataHandler({ count: 1, fromNewerVersion: true, name: 'stored' });
    const component = createComponent(dataHandler);

    await component.loadWithPromises();

    expect(dataHandler.recoveryStore?.copies).toStrictEqual([
      expect.objectContaining({ rawText: JSON.stringify({ count: 1, fromNewerVersion: true, name: 'stored' }, undefined, 2), reason: SettingsRecoveryReason.LossyRewrite })
    ]);
    expect(dataHandler.data).toStrictEqual({ count: 1, name: 'stored' });
  });

  it('should keep no copy when nothing was stored', async () => {
    for (const data of [null, undefined]) {
      const dataHandler = new RecoveringDataHandler(data);
      await createComponent(dataHandler).loadWithPromises();

      expect(dataHandler.recoveryStore?.copies).toStrictEqual([]);
      expect(dataHandler.data).toStrictEqual({ count: 0, name: 'default' });
    }
  });

  it('should keep no copy when the first save only adds defaults', async () => {
    const dataHandler = new RecoveringDataHandler({ name: 'stored' });
    const component = createComponent(dataHandler);

    await component.loadWithPromises();

    expect(dataHandler.recoveryStore?.copies).toStrictEqual([]);
    expect(dataHandler.data).toStrictEqual({ count: 0, name: 'stored' });
  });

  it('should skip a lossy first save when the copy cannot be kept', async () => {
    const dataHandler = new RecoveringDataHandler({ count: 1, fromNewerVersion: true, name: 'stored' });
    const recoveryStore = dataHandler.recoveryStore ?? new MemoryRecoveryStore();
    recoveryStore.keepError = new Error('quota');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(noop);
    const component = createComponent(dataHandler);

    await component.loadWithPromises();

    expect(dataHandler.saveData).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalledOnce();
    expect(component.settings).toEqual({ count: 1, name: 'stored' });
  });

  it('should write a lossy first save as before when the handler keeps no copies', async () => {
    const dataHandler = new RecoveringDataHandler({ count: 1, fromNewerVersion: true, name: 'stored' }, null);
    const component = createComponent(dataHandler);

    await component.loadWithPromises();

    expect(dataHandler.data).toStrictEqual({ count: 1, name: 'stored' });
  });

  it('should list the kept copies, and none without a recovery store', async () => {
    const dataHandler = new RecoveringDataHandler({ count: 1, fromNewerVersion: true, name: 'stored' });
    const component = createComponent(dataHandler);
    await component.loadWithPromises();

    expect(await component.getRecoveryCopies()).toHaveLength(1);
    expect(await createComponent(new MockDataHandler({})).getRecoveryCopies()).toStrictEqual([]);
  });

  it('should restore a copy, keeping the settings in use as a copy first', async () => {
    const dataHandler = new RecoveringDataHandler({ count: 1, fromNewerVersion: true, name: 'stored' });
    const component = createComponent(dataHandler);
    await component.loadWithPromises();
    await component.editAndSave((settings) => {
      settings.name = 'edited';
    });
    const [lossyCopy] = await component.getRecoveryCopies();

    await component.restoreRecoveryCopy(lossyCopy?.id ?? '');

    expect(dataHandler.data).toStrictEqual({ count: 1, fromNewerVersion: true, name: 'stored' });
    expect(component.settings).toEqual({ count: 1, name: 'stored' });
    expect(dataHandler.recoveryStore?.copies.at(-1)?.rawText).toBe(JSON.stringify({ count: 1, name: 'edited' }, undefined, 2));
  });

  it('should refuse to restore without a store, an unknown id, or a copy that is not JSON', async () => {
    const withoutStore = createComponent(new RecoveringDataHandler({}, null));
    await withoutStore.loadWithPromises();
    await expect(withoutStore.restoreRecoveryCopy('x')).rejects.toThrow(/keeps no recovery copies/u);

    const dataHandler = new RecoveringDataHandler({});
    const component = createComponent(dataHandler);
    await component.loadWithPromises();
    await expect(component.restoreRecoveryCopy('missing')).rejects.toThrow(/No recovery copy "missing"/u);

    const invalid = await dataHandler.recoveryStore?.keep({ path: 'p/data.json', rawText: '{', reason: SettingsRecoveryReason.InvalidJson });
    await expect(component.restoreRecoveryCopy(invalid?.id ?? '')).rejects.toThrow(/not valid JSON/u);
  });

  it('should still rethrow any other load failure', async () => {
    const dataHandler = new RecoveringDataHandler({});
    dataHandler.loadError = new Error('boom');
    await expect(createComponent(dataHandler).loadWithPromises()).rejects.toThrow();
  });
});

class QuietPluginDataHandler extends PluginDataHandler {
  protected override reportReadError(_error: PluginDataReadError): void {
    noop();
  }
}

const STORED_TEXT = '{"count":7,"name":"stored"}';

/**
 * A plugin whose file calls fail the way Obsidian's do: `exists` answers `false` for anything but a timeout, and
 * `loadData` answers `null` for a missing file and `undefined` for every other failure.
 */
class FakeDisk {
  public readonly plugin: Plugin;

  /**
   * The error every file call fails with, or `null` while the file is readable.
   */
  public readError: Error | null = null;

  public text: null | string = STORED_TEXT;

  public constructor() {
    this.plugin = castTo<Plugin>({
      app: {
        appId: 'vault-id',
        vault: {
          adapter: {
            exists: this.exists.bind(this),
            read: this.read.bind(this),
            stat: this.stat.bind(this)
          }
        }
      },
      loadData: this.loadData.bind(this),
      // eslint-disable-next-line unicorn/name-replacements -- dir is the name Obsidian's PluginManifest declares.
      manifest: { dir: 'p', id: 'foo', name: 'Foo' },
      saveData: async (data: unknown): Promise<void> => {
        await noopAsync();
        this.text = JSON.stringify(data) ?? null;
      }
    });
  }

  private async exists(): Promise<boolean> {
    await noopAsync();
    if (this.readError?.message === FILE_SYSTEM_TIMEOUT_MESSAGE) {
      throw this.readError;
    }
    return !this.readError && this.text !== null;
  }

  private async loadData(): Promise<unknown> {
    try {
      return JSON.parse(await this.read());
    } catch {
      return this.text === null ? null : undefined;
    }
  }

  private async read(): Promise<string> {
    await noopAsync();
    if (this.readError) {
      throw this.readError;
    }
    if (this.text === null) {
      throw new Error('ENOENT');
    }
    return this.text;
  }

  private async stat(): Promise<null | object> {
    await noopAsync();
    if (this.readError) {
      throw this.readError;
    }
    return this.text === null ? null : { size: this.text.length };
  }
}

function createDiskComponent(disk: FakeDisk, recoveryStore: MemoryRecoveryStore): PluginSettingsComponentBase<TestSettings> {
  return new PluginSettingsComponentBase({
    dataHandler: new QuietPluginDataHandler(disk.plugin, { recoveryStore }),
    pluginEventSource: createMockPluginEventSource(),
    pluginSettingsClass: TestSettings
  });
}

describe('PluginSettingsComponentBase on a data.json that cannot be read', () => {
  const errorMessages = [FILE_SYSTEM_TIMEOUT_MESSAGE, 'EPERM: operation not permitted'];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(noop);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * Waits for an operation while the retries of a timed-out read run out.
   *
   * @param promise - The operation.
   * @returns The error it failed with, or `null`.
   */
  async function settle(promise: null | Promise<void>): Promise<unknown> {
    const settled = getError();
    await vi.runAllTimersAsync();
    return await settled;

    async function getError(): Promise<unknown> {
      try {
        await promise;
        return null;
      } catch (error) {
        return error;
      }
    }
  }

  it.each(errorMessages)('should fail the initial load and save nothing over the file, even once it is readable again: %s', async (message) => {
    const disk = new FakeDisk();
    const component = createDiskComponent(disk, new MemoryRecoveryStore());
    disk.readError = new Error(message);

    expect(await settle(component.loadWithPromises())).toBeInstanceOf(Error);
    expect(disk.text).toBe(STORED_TEXT);

    disk.readError = null;
    await expect(component.setLibraryRecordValue('key', 1)).rejects.toThrow(/never loaded/u);
    await expect(component.editAndSave((settings) => {
      settings.count = 1;
    })).rejects.toThrow(/never loaded/u);
    expect(disk.text).toBe(STORED_TEXT);

    await component.loadFromFile(false);
    await component.setLibraryRecordValue('key', 1);
    expect(JSON.parse(disk.text ?? '')).toStrictEqual({ __obsidianLib: { key: 1 }, count: 7, name: 'stored' });
  });

  it('should reject whenLoadedFromFile when the first read fails, and resolve it once a retry succeeds', async () => {
    const disk = new FakeDisk();
    const component = createDiskComponent(disk, new MemoryRecoveryStore());
    const readError = new Error('EPERM: operation not permitted');
    disk.readError = readError;

    const earlyWait = settle(component.whenLoadedFromFile());
    expect(await settle(component.loadWithPromises())).toBeInstanceOf(Error);

    for (const error of [await earlyWait, await settle(component.whenLoadedFromFile())]) {
      expect(error).toBeInstanceOf(PluginSettingsNotLoadedError);
      // The type `invokeAsyncSafely` drops, so a waiter adds no error notice to the one the failed read showed.
      expect(error).toBeInstanceOf(SilentError);
      expect((error as PluginSettingsNotLoadedError).cause).toMatchObject({ cause: readError, name: 'PluginDataReadError' });
    }

    disk.readError = null;
    await component.loadFromFile(true);
    await expect(component.whenLoadedFromFile()).resolves.toBeUndefined();
    expect(component.settings).toEqual({ count: 7, name: 'stored' });

    // A reload that fails later does not take the answer back.
    disk.readError = readError;
    await settle(component.onExternalSettingsChange());
    await expect(component.whenLoadedFromFile()).resolves.toBeUndefined();
  });

  it('should let the load end when a sibling awaits the settings inside it', async () => {
    class WaitingComponent extends ComponentEx {
      public override async onloadAsync(): Promise<void> {
        await component.whenLoadedFromFile();
      }
    }

    const disk = new FakeDisk();
    const component = createDiskComponent(disk, new MemoryRecoveryStore());
    disk.readError = new Error('EPERM: operation not permitted');
    const parent = new ComponentEx();
    parent.load();
    parent.addChild(new WaitingComponent());
    parent.addChild(component);

    expect(await settle(parent.loadWithPromises())).toBeInstanceOf(AggregateError);
  });

  it.each(errorMessages)('should keep the settings in memory on a reload, so a later save writes them: %s', async (message) => {
    const disk = new FakeDisk();
    const recoveryStore = new MemoryRecoveryStore();
    const component = createDiskComponent(disk, recoveryStore);
    await component.loadWithPromises();

    const syncedText = '{"count":8,"name":"synced"}';
    disk.text = syncedText;
    disk.readError = new Error(message);
    expect(await settle(component.onExternalSettingsChange())).toBeNull();
    expect(component.settings).toEqual({ count: 7, name: 'stored' });

    expect(await settle(component.setLibraryRecordValue('key', 1))).toBeInstanceOf(PluginDataReadError);
    expect(disk.text).toBe(syncedText);

    disk.readError = null;
    await component.setLibraryRecordValue('key', 1);
    expect(JSON.parse(disk.text)).toStrictEqual({ __obsidianLib: { key: 1 }, count: 7, name: 'stored' });
    expect(recoveryStore.copies.map((copy) => copy.rawText)).toStrictEqual([syncedText]);
  });

  it.each([null, '5'])('should keep the settings in memory when a reload finds %s stored', async (text) => {
    vi.spyOn(console, 'error').mockImplementation(noop);
    const disk = new FakeDisk();
    const component = createDiskComponent(disk, new MemoryRecoveryStore());
    await component.loadWithPromises();

    disk.text = text;
    await component.onExternalSettingsChange();
    expect(component.settings).toEqual({ count: 7, name: 'stored' });

    await component.setLibraryRecordValue('key', 1);
    expect(JSON.parse(disk.text ?? '')).toStrictEqual({ __obsidianLib: { key: 1 }, count: 7, name: 'stored' });
  });

  it('should raise any other failure of an external reload', async () => {
    const dataHandler = new RecoveringDataHandler({});
    const component = createComponent(dataHandler);
    await component.loadWithPromises();
    dataHandler.loadError = new Error('boom');
    await expect(component.onExternalSettingsChange()).rejects.toThrow('boom');
  });
});

class ValidatedSettingsComponent extends PluginSettingsComponentBase<TestSettings> {
  protected override registerValidators(): void {
    this.registerValidator('count', (value) => value < 0 ? 'Count must not be negative.' : null);
  }
}

function createValidatedComponent(dataHandler: MockDataHandler): ValidatedSettingsComponent {
  return new ValidatedSettingsComponent({
    dataHandler,
    pluginEventSource: createMockPluginEventSource(),
    pluginSettingsClass: TestSettings
  });
}

describe('PluginSettingsComponentBase reset, export and import', () => {
  it('should export the settings as entered, invalid values included, as data.json would hold them', async () => {
    const component = createValidatedComponent(new MockDataHandler({ count: -1, name: 'stored' }));
    await component.loadWithPromises();

    expect(await component.exportToJson()).toBe(JSON.stringify({ count: -1, name: 'stored' }, undefined, 2));
  });

  it('should reset every setting to its default, keep the settings in use as a copy, and save with the context', async () => {
    const dataHandler = new RecoveringDataHandler({ count: 3, name: 'stored' });
    const component = createComponent(dataHandler);
    await component.loadWithPromises();
    const saved = vi.fn();
    component.on('saveSettings', saved);

    await component.resetToDefaults('ctx');

    expect(component.settings).toEqual({ count: 0, name: 'default' });
    expect(dataHandler.data).toStrictEqual({ count: 0, name: 'default' });
    expect(saved).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'ctx');
    expect(dataHandler.recoveryStore?.copies).toStrictEqual([
      expect.objectContaining({ rawText: JSON.stringify({ count: 3, name: 'stored' }, undefined, 2), reason: SettingsRecoveryReason.LossyRewrite })
    ]);
  });

  it('should keep no copy and save nothing when the settings already are the defaults', async () => {
    const dataHandler = new RecoveringDataHandler({ count: 0, name: 'default' });
    const component = createComponent(dataHandler);
    await component.loadWithPromises();
    vi.mocked(dataHandler.saveData).mockClear();

    await component.resetToDefaults();

    expect(dataHandler.recoveryStore?.copies).toStrictEqual([]);
    expect(dataHandler.saveData).not.toHaveBeenCalled();
  });

  it('should still reset when the copy cannot be kept, and log why', async () => {
    const dataHandler = new RecoveringDataHandler({ count: 3, name: 'stored' });
    const recoveryStore = dataHandler.recoveryStore ?? new MemoryRecoveryStore();
    recoveryStore.keepError = new Error('quota');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(noop);
    const component = createComponent(dataHandler);
    await component.loadWithPromises();

    await component.resetToDefaults();

    expect(consoleError).toHaveBeenCalledOnce();
    expect(dataHandler.data).toStrictEqual({ count: 0, name: 'default' });
  });

  it('should reset without a recovery store', async () => {
    const dataHandler = new RecoveringDataHandler({ count: 3, name: 'stored' }, null);
    const component = createComponent(dataHandler);
    await component.loadWithPromises();

    await component.resetToDefaults();

    expect(dataHandler.data).toStrictEqual({ count: 0, name: 'default' });
  });

  it('should round-trip an export through an import', async () => {
    const source = createComponent(new MockDataHandler({ count: 4, name: 'exported' }));
    await source.loadWithPromises();
    const json = await source.exportToJson();

    const dataHandler = new RecoveringDataHandler({ count: 1, name: 'target' });
    const target = createComponent(dataHandler);
    await target.loadWithPromises();

    expect(await target.importFromJson(json)).toStrictEqual({ invalidPropertyNames: [], unknownPropertyNames: [] });
    expect(target.settings).toEqual({ count: 4, name: 'exported' });
    expect(dataHandler.data).toStrictEqual({ count: 4, name: 'exported' });
    expect(dataHandler.recoveryStore?.copies.at(-1)?.rawText).toBe(JSON.stringify({ count: 1, name: 'target' }, undefined, 2));
  });

  it('should reset a setting the import lacks, ignore unknown keys and keep invalid values as entered', async () => {
    const dataHandler = new MockDataHandler({ count: 5, name: 'stored' });
    const component = createValidatedComponent(dataHandler);
    await component.loadWithPromises();

    const result = await component.importFromJson(JSON.stringify({ count: -2, extra: true }), 'ctx');

    expect(result).toStrictEqual({ invalidPropertyNames: ['count'], unknownPropertyNames: ['extra'] });
    expect(component.settingsState.inputValues).toEqual({ count: -2, name: 'default' });
    expect(component.settings).toEqual({ count: 0, name: 'default' });
    expect(dataHandler.data).toStrictEqual({ count: -2, name: 'default' });
  });

  it('should refuse text that is not a JSON object and change nothing', async () => {
    const dataHandler = new MockDataHandler({ count: 5, name: 'stored' });
    const component = createComponent(dataHandler);
    await component.loadWithPromises();
    vi.mocked(dataHandler.saveData).mockClear();

    const invalidJsonError = await component.importFromJson('{').catch((error: unknown) => error);
    expect(invalidJsonError).toBeInstanceOf(PluginSettingsImportError);
    expect(invalidJsonError).toMatchObject({ message: 'The text is not valid JSON.', name: 'PluginSettingsImportError' });
    expect((invalidJsonError as Error).cause).toBeInstanceOf(SyntaxError);

    for (const json of ['[]', 'null', '42']) {
      await expect(component.importFromJson(json)).rejects.toThrow('The JSON is not an object of settings.');
    }

    expect(component.settings).toEqual({ count: 5, name: 'stored' });
    expect(dataHandler.saveData).not.toHaveBeenCalled();
  });
});

describe('PluginSettingsComponentBase library record', () => {
  it('should read the library record from data.json, keep it out of the settings, and save it back', async () => {
    const dataHandler = new MockDataHandler({ __obsidianLib: { commandSwitches: { hiddenCommandIds: ['a'] } }, count: 1, name: 'n' });
    const component = createComponent(dataHandler);
    await component.loadWithPromises();

    expect(component.getLibraryRecordValue('commandSwitches')).toEqual({ hiddenCommandIds: ['a'] });
    expect(component.settings).toEqual({ count: 1, name: 'n' });

    await component.editAndSave((settings) => {
      settings.count = 2;
    });
    expect(dataHandler.data).toEqual({ __obsidianLib: { commandSwitches: { hiddenCommandIds: ['a'] } }, count: 2, name: 'n' });
  });

  it('should read a library record that is not an object as empty', async () => {
    const component = createComponent(new MockDataHandler({ __obsidianLib: ['x'], count: 1 }));
    await component.loadWithPromises();
    expect(component.getLibraryRecordValue('commandSwitches')).toBeUndefined();
  });

  it('should write and delete a library record entry, saving the file', async () => {
    const dataHandler = new MockDataHandler({ count: 1, name: 'n' });
    const component = createComponent(dataHandler);
    await component.loadWithPromises();

    await component.setLibraryRecordValue('commandSwitches', { shouldAddCommandsToSubmenu: false });
    expect(dataHandler.data).toEqual({ __obsidianLib: { commandSwitches: { shouldAddCommandsToSubmenu: false } }, count: 1, name: 'n' });

    await component.setLibraryRecordValue('commandSwitches', undefined);
    expect(dataHandler.data).toEqual({ count: 1, name: 'n' });
  });

  it('should announce a library record change however it arrives, and only when the record changed', async () => {
    const dataHandler = new MockDataHandler({ __obsidianLib: { commandSwitches: { hiddenCommandIds: ['a'] } }, count: 1, name: 'n' });
    const component = createComponent(dataHandler);
    const onChange = vi.fn();
    component.on('libraryRecordChange', onChange);

    await component.loadWithPromises();
    expect(onChange).toHaveBeenCalledTimes(1);

    await component.setLibraryRecordValue('commandSwitches', { hiddenCommandIds: ['a'] });
    expect(onChange).toHaveBeenCalledTimes(1);

    await component.setLibraryRecordValue('commandSwitches', { hiddenCommandIds: ['b'] });
    expect(onChange).toHaveBeenCalledTimes(2);

    await component.importFromJson(JSON.stringify({ __obsidianLib: { commandSwitches: { hiddenCommandIds: ['c'] } }, count: 1, name: 'n' }));
    expect(onChange).toHaveBeenCalledTimes(3);

    await component.resetToDefaults();
    expect(onChange).toHaveBeenCalledTimes(4);
  });

  it('should keep the entry in memory only on a component with no settings properties', async () => {
    const dataHandler = new MockDataHandler({ count: 1 });
    const component = new PluginSettingsComponentBase<object>({
      dataHandler,
      pluginEventSource: createMockPluginEventSource(),
      pluginSettingsClass: Object
    });
    await component.loadWithPromises();
    dataHandler.saveData.mockClear();

    await component.setLibraryRecordValue('commandSwitches', { shouldAddCommandsToSubmenu: true });
    expect(component.getLibraryRecordValue('commandSwitches')).toEqual({ shouldAddCommandsToSubmenu: true });
    expect(dataHandler.saveData).not.toHaveBeenCalled();
  });

  it('should export the library record, import it back, and clear it on a reset', async () => {
    const dataHandler = new MockDataHandler({ __obsidianLib: { commandSwitches: { hiddenCommandIds: ['a'] } }, count: 1, name: 'n' });
    const component = createComponent(dataHandler);
    await component.loadWithPromises();

    const json = await component.exportToJson();
    expect(JSON.parse(json)).toEqual({ __obsidianLib: { commandSwitches: { hiddenCommandIds: ['a'] } }, count: 1, name: 'n' });

    const result = await component.importFromJson(JSON.stringify({ __obsidianLib: { commandSwitches: { hiddenCommandIds: ['b'] } }, count: 1, name: 'n' }));
    expect(result.unknownPropertyNames).toEqual([]);
    expect(component.getLibraryRecordValue('commandSwitches')).toEqual({ hiddenCommandIds: ['b'] });
    expect(dataHandler.data).toEqual({ __obsidianLib: { commandSwitches: { hiddenCommandIds: ['b'] } }, count: 1, name: 'n' });

    await component.importFromJson(JSON.stringify({ __obsidianLib: { commandSwitches: { hiddenCommandIds: ['b'] } }, count: 3, name: 'n' }));
    expect(dataHandler.data).toEqual({ __obsidianLib: { commandSwitches: { hiddenCommandIds: ['b'] } }, count: 3, name: 'n' });

    await component.resetToDefaults();
    expect(component.getLibraryRecordValue('commandSwitches')).toBeUndefined();
    expect(dataHandler.data).toEqual({ count: 0, name: 'default' });
  });
});

describe('PluginSettingsComponentBase presets', () => {
  class PresetSettings {
    public count = 0;
    public folders: string[] = [];
    public shouldRun = false;
  }

  class PresetComponent extends PluginSettingsComponentBase<PresetSettings> {
    protected override registerValidators(): void {
      super.registerValidators();
      this.registerValidator('count', (value) => value < 0 ? 'Must not be negative' : '');
    }
  }

  interface PresetFixture {
    readonly component: PresetComponent;
    readonly dataHandler: MockDataHandler;
  }

  const PRESET: SettingsPreset<PresetSettings> = {
    description: 'Turns it on.',
    id: 'recommended',
    name: 'Recommended',
    settings: { folders: ['a'], shouldRun: true }
  };

  async function setUp(data: unknown): Promise<PresetFixture> {
    const dataHandler = new MockDataHandler(data);
    const component = new PresetComponent({
      dataHandler,
      pluginEventSource: createMockPluginEventSource(),
      pluginSettingsClass: PresetSettings
    });
    await component.loadWithPromises();
    dataHandler.saveData.mockClear();
    return { component, dataHandler };
  }

  it('should offer no presets by default', async () => {
    const { component } = await setUp(null);
    expect(component.getPresets()).toEqual([]);
    expect(component.canUndoPreset).toBe(false);
  });

  it('should list what a preset would change, and leave out what is already so', async () => {
    const { component } = await setUp({ count: 3, folders: ['b'], shouldRun: false });

    expect(component.getPresetChanges({ ...PRESET, settings: { ...PRESET.settings, count: 3 } })).toEqual([
      { isOldValueDefault: false, name: 'Folders', newValueText: '["a"]', oldValueText: '["b"]', propertyName: 'folders' },
      { isOldValueDefault: true, name: 'Should run', newValueText: 'on', oldValueText: 'off', propertyName: 'shouldRun' }
    ]);
  });

  it('should copy the values, change nothing else and save once', async () => {
    const { component, dataHandler } = await setUp({ count: 3, folders: ['b'], shouldRun: false });

    const changes = await component.applyPreset(PRESET);

    expect(changes.map((change) => change.propertyName)).toEqual(['folders', 'shouldRun']);
    expect(dataHandler.saveData).toHaveBeenCalledOnce();
    expect(dataHandler.data).toEqual({ count: 3, folders: ['a'], shouldRun: true });
    expect(component.settings.folders).not.toBe(PRESET.settings.folders);
  });

  it('should save nothing when every value is already in use', async () => {
    const { component, dataHandler } = await setUp({ count: 3, folders: ['a'], shouldRun: true });

    expect(await component.applyPreset(PRESET)).toEqual([]);
    expect(dataHandler.saveData).not.toHaveBeenCalled();
    expect(component.canUndoPreset).toBe(false);
  });

  it('should put the earlier values back', async () => {
    const { component, dataHandler } = await setUp({ count: 3, folders: ['b'], shouldRun: false });
    await component.applyPreset(PRESET);
    expect(component.canUndoPreset).toBe(true);

    expect(await component.undoPreset()).toEqual(['folders', 'shouldRun']);

    expect(dataHandler.data).toEqual({ count: 3, folders: ['b'], shouldRun: false });
    expect(component.canUndoPreset).toBe(false);
    expect(await component.undoPreset()).toEqual([]);
  });

  it('should keep a setting changed after the preset when undoing', async () => {
    const { component } = await setUp({ count: 3, folders: ['b'], shouldRun: false });
    await component.applyPreset(PRESET);
    await component.editAndSave((settings) => {
      settings.folders.push('mine');
      settings.count = 4;
    });

    expect(await component.undoPreset()).toEqual(['shouldRun']);
    expect(component.settings).toEqual({ count: 4, folders: ['a', 'mine'], shouldRun: false });
  });

  it('should have nothing to undo once every setting was changed again', async () => {
    const { component } = await setUp({ count: 0, folders: ['a'], shouldRun: false });
    await component.applyPreset(PRESET);
    await component.setProperty('shouldRun', false);

    expect(component.canUndoPreset).toBe(false);
    expect(await component.undoPreset()).toEqual([]);
  });

  it('should change nothing when the validation refuses a value', async () => {
    const { component, dataHandler } = await setUp({ count: 3, folders: [], shouldRun: false });

    await expect(component.applyPreset({ ...PRESET, settings: { count: -1, shouldRun: true } })).rejects.toThrow('Count: Must not be negative');

    expect(dataHandler.saveData).not.toHaveBeenCalled();
    expect(component.settings).toEqual({ count: 3, folders: [], shouldRun: false });
    expect(component.canUndoPreset).toBe(false);
  });

  it('should not blame the preset for a setting that was invalid before', async () => {
    const { component } = await setUp({ count: -1, folders: [], shouldRun: false });

    expect(await component.applyPreset(PRESET)).toHaveLength(2);
  });

  it('should have nothing to undo when the save failed', async () => {
    const { component, dataHandler } = await setUp({ count: 3, folders: [], shouldRun: false });
    dataHandler.saveData.mockRejectedValueOnce(new Error('disk full'));

    await expect(component.applyPreset(PRESET)).rejects.toThrow('disk full');

    expect(component.canUndoPreset).toBe(false);
    expect(component.settings.shouldRun).toBe(false);
  });
});
