import type { GenericObject } from '@mnaoumov/typescript-lib/type-guards';

import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import {
  assertNonNullable,
  ensureGenericObject
} from '@mnaoumov/typescript-lib/type-guards';
// @vitest-environment jsdom
import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { DEFAULT_NS } from './i18n/i18n.ts';

const HEAVY_IMPORT_TIMEOUT = 30_000;

const {
  mockAddResourceBundleFunction,
  mockI18nextInstance,
  mockInitFunction,
  mockLibraryZhLoader,
  mockTLibFunction
} = vi.hoisted(() => {
  const mockAddResourceBundleFunction2 = vi.fn();
  // Mirrors i18next: `init()` flips `isInitialized`, which the real code reads as the single source of truth.
  const mockI18nextInstance2 = {
    addResourceBundle: mockAddResourceBundleFunction2,
    isInitialized: false
  };
  const mockInitFunction2 = vi.fn(() => {
    mockI18nextInstance2.isInitialized = true;
    return noopAsync();
  });
  const mockTLibFunction2 = vi.fn((selector: unknown) => {
    return typeof selector === 'function' ? (selector as (translations: Record<string, unknown>) => unknown)({ test: 'translated-value' }) : 'mock-translated';
  });
  return {
    mockAddResourceBundleFunction: mockAddResourceBundleFunction2,
    mockI18nextInstance: mockI18nextInstance2,
    mockInitFunction: mockInitFunction2,
    mockLibraryZhLoader: vi.fn<() => unknown>(() => ({ obsidianLib: { test: 'chinese-value' } })),
    mockTLibFunction: mockTLibFunction2
  };
});

vi.mock('i18next', () => ({
  default: mockI18nextInstance,
  i18next: mockI18nextInstance,
  init: mockInitFunction,
  t: mockTLibFunction
}));

vi.mock('obsidian', async () => {
  const actual = await vi.importActual('obsidian');
  return {
    ...(actual as object),
    getLanguage: vi.fn(() => 'en')
  };
});

vi.mock('./i18n/locales/en.ts', () => ({
  en: { obsidianLib: { test: 'english-value' } }
}));

vi.mock('./i18n/locales/translations-map.ts', () => ({
  DEFAULT_LANGUAGE: 'en',
  defaultTranslationsMap: { en: { obsidianLib: { test: 'english-value' } } },
  libraryLocaleLoaders: new Map([['zh', mockLibraryZhLoader]])
}));

async function reloadI18N(): Promise<typeof import('./i18n/i18n.ts')> {
  return await import('./i18n/i18n.ts');
}

describe('i18n module', { timeout: HEAVY_IMPORT_TIMEOUT }, () => {
  beforeEach(() => {
    mockI18nextInstance.isInitialized = false;
  });

  describe('DEFAULT_NS', () => {
    it('should export DEFAULT_NS as "translation"', async () => {
      await noopAsync();
      expect(DEFAULT_NS).toBe('translation');
    });
  });

  describe('t function auto-initialization', () => {
    beforeEach(() => {
      vi.resetModules();
      vi.clearAllMocks();
    });

    it('should report to the library debug namespace and auto-initialize when not initialized', async () => {
      vi.spyOn(console, 'debug').mockImplementation(() => {
        noop();
      });

      // The debug module must come from the SAME freshly-reset module registry as the reloaded i18n
      // module, so both share one debug instance and one shared-state bag.
      const { getDebugController } = await import('@mnaoumov/typescript-lib/debug');
      getDebugController().enable('obsidian-lib:*');
      const { t: freshT } = await reloadI18N();

      freshT(castTo<Parameters<typeof freshT>[0]>((translations: GenericObject) => translations['test']));

      // eslint-disable-next-line no-console -- Valid usage.
      const callArguments = vi.mocked(console.debug).mock.calls[0];
      assertNonNullable(callArguments);
      // The debug library prefixes the namespace onto the message, so match on the message itself.
      expect(callArguments[0]).toContain('I18N was not initialized, initializing default obsidian-lib translations');
      // The real invokeAsyncSafely runs the fire-and-forget initI18N synchronously up to its first
      // await, so the observable effect of auto-initialization is that init() was called once.
      expect(mockInitFunction).toHaveBeenCalledTimes(1);

      // eslint-disable-next-line no-console -- Valid usage.
      vi.mocked(console.debug).mockRestore();
    });

    it('should print nothing when the library debug namespaces are disabled', async () => {
      vi.spyOn(console, 'debug').mockImplementation(() => {
        noop();
      });
      vi.spyOn(console, 'warn').mockImplementation(() => {
        noop();
      });

      const { getDebugController } = await import('@mnaoumov/typescript-lib/debug');
      getDebugController().set('');
      const { t: freshT } = await reloadI18N();

      freshT(castTo<Parameters<typeof freshT>[0]>((translations: GenericObject) => translations['test']));

      // eslint-disable-next-line no-console -- Valid usage.
      expect(vi.mocked(console.debug)).not.toHaveBeenCalled();
      expect(vi.mocked(console.warn)).not.toHaveBeenCalled();
      // Auto-initialization still happens - it is only the diagnostic that stays silent.
      expect(mockInitFunction).toHaveBeenCalledTimes(1);

      // eslint-disable-next-line no-console -- Valid usage.
      vi.mocked(console.debug).mockRestore();
      vi.mocked(console.warn).mockRestore();
    });
  });

  describe('initI18N', () => {
    beforeEach(() => {
      vi.resetModules();
      vi.clearAllMocks();
    });

    it('should call init with correct options', async () => {
      const { initI18N } = await reloadI18N();
      const translationsMap = { en: { greeting: 'Hello' } };

      await initI18N(translationsMap, false);

      expect(mockInitFunction).toHaveBeenCalledTimes(1);
      const callArguments = (mockInitFunction.mock.calls[0] as unknown[])[0] as object;
      expect(callArguments).toMatchObject({
        fallbackLng: 'en',
        initAsync: false,
        interpolation: { escapeValue: false },
        lng: 'en',
        returnEmptyString: false,
        returnNull: false
      });
    });

    it('should structure resources with DEFAULT_NS as key', async () => {
      const { initI18N } = await reloadI18N();
      const translationsMap = { en: { greeting: 'Hello' }, fr: { greeting: 'Bonjour' } };

      await initI18N(translationsMap, false);

      expect(mockInitFunction).toHaveBeenCalledTimes(1);
      const callArguments = ensureGenericObject((mockInitFunction.mock.calls[0] as unknown[])[0]);
      expect(callArguments['resources']).toEqual({
        en: { translation: { greeting: 'Hello' } },
        fr: { translation: { greeting: 'Bonjour' } }
      });
    });

    it('should add en resource bundle after init', async () => {
      const { initI18N } = await reloadI18N();

      await initI18N({ en: { test: 'value' } }, false);

      expect(mockAddResourceBundleFunction).toHaveBeenCalledWith(
        'en',
        'translation',
        { obsidianLib: { test: 'english-value' } },
        true,
        false
      );
    });

    it('should re-initialize on every call so a reload picks up changes', async () => {
      const { initI18N } = await reloadI18N();

      await initI18N({ en: { test: 'value' } }, false);
      expect(mockInitFunction).toHaveBeenCalledTimes(1);

      await initI18N({ en: { test: 'other-value' } }, false);
      expect(mockInitFunction).toHaveBeenCalledTimes(2);
    });

    it('should default isAsync to true', async () => {
      const { initI18N } = await reloadI18N();

      await initI18N({ en: { test: 'value' } });

      expect(mockInitFunction).toHaveBeenCalledTimes(1);
      const callArguments = ensureGenericObject((mockInitFunction.mock.calls[0] as unknown[])[0]);
      expect(callArguments['initAsync']).toBe(true);
    });
  });

  describe('initI18N with locale loaders', () => {
    beforeEach(() => {
      vi.resetModules();
      vi.clearAllMocks();
    });

    async function initWithLanguage(language: string, translationsMap: Parameters<Awaited<ReturnType<typeof reloadI18N>>['initI18N']>[0]): Promise<GenericObject> {
      const { initI18N } = await reloadI18N();
      const { getLanguage } = await import('obsidian');
      vi.mocked(getLanguage).mockReturnValue(language);
      await initI18N(translationsMap, false);
      const callArguments = ensureGenericObject((mockInitFunction.mock.calls[0] as unknown[])[0]);
      expect(callArguments['lng']).toBe(language);
      return ensureGenericObject(callArguments['resources']);
    }

    it('should call only the loader of the current language', async () => {
      const deLoader = vi.fn(() => ({ greeting: 'Hallo' }));
      const frLoader = vi.fn(() => ({ greeting: 'Bonjour' }));

      const resources = await initWithLanguage('de', { de: deLoader, en: { greeting: 'Hello' }, fr: frLoader });

      expect(deLoader).toHaveBeenCalledTimes(1);
      expect(frLoader).not.toHaveBeenCalled();
      expect(resources).toEqual({
        de: { translation: { greeting: 'Hallo' } },
        en: { translation: { greeting: 'Hello' } }
      });
    });

    it('should await an async loader, such as a dynamic import', async () => {
      const resources = await initWithLanguage('fr', {
        en: { greeting: 'Hello' },
        fr: async () => {
          await noopAsync();
          return { greeting: 'Bonjour' };
        }
      });

      expect(resources['fr']).toEqual({ translation: { greeting: 'Bonjour' } });
    });

    it('should load the base language of a regional language', async () => {
      const ptLoader = vi.fn(() => ({ greeting: 'Olá' }));
      const ptBrLoader = vi.fn(() => ({ greeting: 'Oi' }));
      const zhLoader = vi.fn(() => ({ greeting: '你好' }));

      const resources = await initWithLanguage('pt-BR', { 'en': { greeting: 'Hello' }, 'pt': ptLoader, 'pt-BR': ptBrLoader, 'zh': zhLoader });

      expect(ptLoader).toHaveBeenCalledTimes(1);
      expect(ptBrLoader).toHaveBeenCalledTimes(1);
      expect(zhLoader).not.toHaveBeenCalled();
      expect(Object.keys(resources).sort()).toEqual(['en', 'pt', 'pt-BR']);
    });

    it('should load a default-language loader whatever the current language', async () => {
      const enLoader = vi.fn(() => ({ greeting: 'Hello' }));

      const resources = await initWithLanguage('ja', { en: enLoader });

      expect(enLoader).toHaveBeenCalledTimes(1);
      expect(resources).toEqual({ en: { translation: { greeting: 'Hello' } } });
    });

    it('should leave an unknown language to the default-language fallback', async () => {
      const deLoader = vi.fn(() => ({ greeting: 'Hallo' }));

      const resources = await initWithLanguage('xx', { de: deLoader, en: { greeting: 'Hello' } });

      expect(deLoader).not.toHaveBeenCalled();
      expect(resources).toEqual({ en: { translation: { greeting: 'Hello' } } });
    });

    it('should report a failing loader and fall back to the default language', async () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(noop);
      const loadError = new Error('load failed');

      const resources = await initWithLanguage('de', {
        de: () => Promise.reject(loadError),
        en: { greeting: 'Hello' }
      });

      expect(resources).toEqual({ en: { translation: { greeting: 'Hello' } } });
      expect(consoleErrorSpy).toHaveBeenCalledWith('The translations loader for the language \'de\' failed', loadError);
      consoleErrorSpy.mockRestore();
    });

    it('should report a failing loader of the library and leave its strings to the default language', async () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(noop);
      const loadError = new Error('load failed');
      mockLibraryZhLoader.mockImplementationOnce(() => {
        throw loadError;
      });

      const resources = await initWithLanguage('zh', { en: { greeting: 'Hello' }, zh: { greeting: '你好' } });

      expect(resources['zh']).toEqual({ translation: { greeting: '你好' } });
      expect(consoleErrorSpy).toHaveBeenCalledWith('The translations loader for the language \'zh\' failed', loadError);
      expect(mockAddResourceBundleFunction).not.toHaveBeenCalledWith('zh', expect.anything(), expect.anything(), expect.anything(), expect.anything());
      consoleErrorSpy.mockRestore();
    });

    it('should not load a library locale that is not shown', async () => {
      await initWithLanguage('de', { en: { greeting: 'Hello' }, zh: { greeting: '你好' } });

      expect(mockLibraryZhLoader).not.toHaveBeenCalled();
    });

    it('should report a loader that returns no translations object', async () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(noop);

      const resources = await initWithLanguage('de', {
        de: () => castTo<GenericObject>(['not', 'an', 'object']),
        en: { greeting: 'Hello' }
      });

      expect(resources).toEqual({ en: { translation: { greeting: 'Hello' } } });
      expect(consoleErrorSpy).toHaveBeenCalledWith('The translations loader for the language \'de\' returned no translations object', {
        translations: ['not', 'an', 'object']
      });
      consoleErrorSpy.mockRestore();
    });
  });

  describe('getLanguagesToLoad', () => {
    it('should return the language and the default language', async () => {
      const { getLanguagesToLoad } = await reloadI18N();
      expect(getLanguagesToLoad('de')).toEqual(['de', 'en']);
    });

    it('should add the base language of a regional language', async () => {
      const { getLanguagesToLoad } = await reloadI18N();
      expect(getLanguagesToLoad('zh-TW')).toEqual(['zh', 'en', 'zh-TW']);
    });

    it('should not repeat the default language', async () => {
      const { getLanguagesToLoad } = await reloadI18N();
      expect(getLanguagesToLoad('en')).toEqual(['en']);
    });
  });

  describe('t function', () => {
    beforeEach(() => {
      vi.resetModules();
      vi.clearAllMocks();
    });

    it('should call tLib with selector when no options provided', async () => {
      const { initI18N, t: freshT } = await reloadI18N();
      await initI18N({ en: { test: 'hello' } }, false);
      mockTLibFunction.mockClear();

      const selector = castTo<Parameters<typeof freshT>[0]>(($: GenericObject): unknown => $['test']);
      freshT(selector);

      expect(mockTLibFunction).toHaveBeenCalledTimes(1);
      expect(mockTLibFunction).toHaveBeenCalledWith(selector);
    });

    it('should call tLib with selector and options when options provided', async () => {
      const { initI18N, t: freshT } = await reloadI18N();
      await initI18N({ en: { test: 'hello' } }, false);
      mockTLibFunction.mockClear();

      const selector = castTo<Parameters<typeof freshT>[0]>(($: GenericObject): unknown => $['test']);
      const options = { ns: ['translation' as const] };
      freshT(selector, castTo<Parameters<typeof freshT>[1]>(options));

      expect(mockTLibFunction).toHaveBeenCalledTimes(1);
      expect(mockTLibFunction).toHaveBeenCalledWith(selector, options);
    });

    it('should return the translated value from tLib', async () => {
      const { initI18N, t: freshT } = await reloadI18N();
      await initI18N({ en: { test: 'hello' } }, false);

      const result = freshT(castTo<Parameters<typeof freshT>[0]>(($: GenericObject): unknown => $['test']));

      expect(result).toBe('translated-value');
    });
  });
});
