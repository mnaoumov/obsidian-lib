/**
 * @file
 *
 * Tests for {@link TemplatesLanguageComponent}.
 */

import type {
  Grammar,
  PrismModule,
  PrismTokenObject
} from '@obsidian-typings/obsidian-public-latest';
import type { App as AppOriginal } from 'obsidian';
import type { TokenStream } from 'prismjs';
import type { Except } from 'type-fest';

import {
  drainCollectedUnhandledAsyncErrors,
  errorToString
} from '@mnaoumov/typescript-lib/error';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import prismjs from 'prismjs';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { TemplatesLanguageComponentConstructorParams } from './templates-language-component.ts';

import { TemplatesLanguageComponent } from './templates-language-component.ts';

/**
 * The two placeholder entries a built grammar may carry.
 *
 * Deliberately NOT declared as `extends Grammar`: that type intersects `GrammarRest`, whose `rest` member is
 * itself a `Grammar` and so does not satisfy the string index signature the intersection also declares
 * (TS2411). The tests only ever read these two entries, so naming just them is both sufficient and honest.
 */
interface PlaceholderEntries {
  readonly expression: PrismTokenObject;
  readonly expressionWithFormat: PrismTokenObject;
}

type TestParams = Except<TemplatesLanguageComponentConstructorParams, 'app'>;

const { loadPrismMock } = vi.hoisted(() => ({
  loadPrismMock: vi.fn()
}));

vi.mock('@obsidian-typings/obsidian-public-latest/implementations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@obsidian-typings/obsidian-public-latest/implementations')>()),
  loadPrism: loadPrismMock
}));

const TEST_LANGUAGE = 'odu-test-template';
const JAVASCRIPT_GRAMMAR: Grammar = { keyword: /\bconst\b/ };
const FORMAT_OBJECT_PATTERN = /\{[^{}]*\}/;

/**
 * The real Prism module, which Obsidian also ships, so a grammar can be judged by what it actually highlights.
 *
 * The package is CommonJS, so only its default export reaches an ESM import at runtime.
 */
const REAL_PRISM: typeof prismjs = prismjs;

/**
 * A format half that is a JavaScript object whose strings may carry braces, anchored as an `inside` entry is.
 */
const QUOTED_FORMAT_OBJECT_PATTERN = /^\{(?:[^{}"]|"(?:\\.|[^"\\])*")*\}/;

/**
 * The grammar `obsidian-email-to-vault` registered before this component existed.
 *
 * Asserting against it is what makes "the shared component leaves a scalar consumer unchanged" a test rather
 * than a claim, so a future change to the default shape cannot land silently.
 *
 * The one deliberate difference is that the three delimiters are anchored (`/^\{\{/`, `/^:/`, `/\}\}$/`). For a
 * scalar placeholder that highlights the same text; it matters only for a structured format, where an
 * unanchored delimiter matched inside the format half.
 */
const EMAIL_TO_VAULT_GRAMMAR: Grammar = {
  expression: {
    greedy: true,
    inside: {
      /* eslint-disable perfectionist/sort-objects -- Mirrors the order the plugin declared, which Prism treats as behavior. */
      prefix: {
        alias: 'regex',
        pattern: /^\{\{/
      },
      token: {
        alias: 'number',
        pattern: /^[a-zA-Z0-9_]+/
      },
      formatDelimiter: {
        alias: 'regex',
        pattern: /^:/
      },
      format: {
        alias: 'string',
        pattern: /[a-zA-Z0-9_-]+/
      },
      suffix: {
        alias: 'regex',
        pattern: /\}\}$/
      }
      /* eslint-enable perfectionist/sort-objects -- Mirrors the order the plugin declared, which Prism treats as behavior. */
    },
    pattern: /\{\{.+?\}\}/
  }
};

/**
 * The grammar `obsidian-advanced-note-composer` registered before this component existed.
 *
 * The plugin spelled its closing delimiter `/}\}/`, leaving the first brace unescaped. That is the same
 * language as `/\}\}/` — an unescaped `}` outside a quantifier is a literal — so the component emits the
 * escaped form and this expectation follows it. The difference is in the pattern's source text only. The
 * delimiters are anchored, as in {@link EMAIL_TO_VAULT_GRAMMAR}.
 */
const ADVANCED_NOTE_COMPOSER_GRAMMAR: Grammar = {
  expression: {
    greedy: true,
    inside: {
      /* eslint-disable perfectionist/sort-objects -- Mirrors the order the plugin declared, which Prism treats as behavior. */
      prefix: {
        alias: 'regex',
        pattern: /^\{\{/
      },
      token: {
        alias: 'number',
        pattern: /^[a-zA-Z0-9_,]+/
      },
      formatDelimiter: {
        alias: 'regex',
        pattern: /^:/
      },
      format: {
        alias: 'string',
        pattern: /[a-zA-Z0-9_,-]+/
      },
      suffix: {
        alias: 'regex',
        pattern: /\}\}$/
      }
      /* eslint-enable perfectionist/sort-objects -- Mirrors the order the plugin declared, which Prism treats as behavior. */
    },
    pattern: /\{\{.+?\}\}/
  }
};

const layoutReadyCallbacks: (() => void)[] = [];

describe('TemplatesLanguageComponent', () => {
  let prism: PrismModule;

  beforeEach(() => {
    vi.useFakeTimers();
    layoutReadyCallbacks.length = 0;
    prism = castTo<PrismModule>({ languages: {} });
    loadPrismMock.mockReset();
    loadPrismMock.mockResolvedValue(prism);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('registration', () => {
    it('should not load Prism before the layout is ready', async () => {
      const component = createComponent({ language: TEST_LANGUAGE });

      // Nothing for a plugin's `onload` to wait for.
      expect(component.loadWithPromises()).toBeNull();
      await vi.runAllTimersAsync();
      expect(loadPrismMock).not.toHaveBeenCalled();

      await triggerLayoutReady();
      expect(loadPrismMock).toHaveBeenCalledOnce();
      expect(prism.languages[TEST_LANGUAGE]).toBeDefined();
    });

    it('should not load Prism when unloaded before the layout is ready', async () => {
      const component = createComponent({ language: TEST_LANGUAGE });
      component.load();
      component.unload();

      await triggerLayoutReady();

      expect(loadPrismMock).not.toHaveBeenCalled();
    });

    it('should report a failure to load Prism', async () => {
      loadPrismMock.mockRejectedValue(new Error('Prism failed to load'));

      await loadComponent({ language: TEST_LANGUAGE });

      const errors = drainCollectedUnhandledAsyncErrors();
      expect(errors).toHaveLength(1);
      expect(errorToString(errors[0])).toContain('Prism failed to load');
    });

    it('should stay quiet when unloaded while Prism is loading', async () => {
      let resolveLoadPrism!: (loadedPrism: PrismModule) => void;
      loadPrismMock.mockReturnValue(
        new Promise<PrismModule>((resolve) => {
          resolveLoadPrism = resolve;
        })
      );

      const component = await loadComponent({ language: TEST_LANGUAGE });
      expect(loadPrismMock).toHaveBeenCalledOnce();
      component.unload();
      resolveLoadPrism(prism);
      await vi.runAllTimersAsync();

      expect(drainCollectedUnhandledAsyncErrors()).toEqual([]);
      expect(prism.languages[TEST_LANGUAGE]).toBeUndefined();
    });

    it('should unregister the language on unload', async () => {
      const component = await loadComponent({ language: TEST_LANGUAGE });
      expect(prism.languages[TEST_LANGUAGE]).toBeDefined();

      component.unload();

      expect(Object.hasOwn(prism.languages, TEST_LANGUAGE)).toBe(false);
    });

    it('should restore a previously registered grammar on unload', async () => {
      const previousGrammar: Grammar = { comment: /#.*/ };
      prism.languages[TEST_LANGUAGE] = previousGrammar;

      const component = await loadComponent({ language: TEST_LANGUAGE });
      expect(prism.languages[TEST_LANGUAGE]).not.toBe(previousGrammar);

      component.unload();

      expect(prism.languages[TEST_LANGUAGE]).toBe(previousGrammar);
    });
  });

  describe('scalar format', () => {
    it('should reproduce the grammar the email-to-vault plugin registered', async () => {
      await loadComponent({ language: TEST_LANGUAGE });

      expect(prism.languages[TEST_LANGUAGE]).toEqual(EMAIL_TO_VAULT_GRAMMAR);
    });

    it('should reproduce the grammar the advanced-note-composer plugin registered', async () => {
      await loadComponent({
        formatSource: /[a-zA-Z0-9_,-]+/,
        language: TEST_LANGUAGE,
        tokenPattern: /^[a-zA-Z0-9_,]+/
      });

      expect(prism.languages[TEST_LANGUAGE]).toEqual(ADVANCED_NOTE_COMPOSER_GRAMMAR);
    });

    it('should match a placeholder with and without a format half', async () => {
      await loadComponent({ language: TEST_LANGUAGE });

      const grammar = castTo<PlaceholderEntries>(prism.languages[TEST_LANGUAGE]);
      expect(grammar.expression.pattern.test('{{subject}}')).toBe(true);
      expect(grammar.expression.pattern.test('{{date:YYYY-MM-DD}}')).toBe(true);
    });

    it('should emit no separate with-format entry', async () => {
      await loadComponent({ language: TEST_LANGUAGE });

      expect(Object.hasOwn(castTo<object>(prism.languages[TEST_LANGUAGE]), 'expressionWithFormat')).toBe(false);
    });
  });

  describe('structured format', () => {
    it('should nest a grammar built from the loaded Prism module', async () => {
      prism.languages['javascript'] = JAVASCRIPT_GRAMMAR;

      await loadComponent({
        formatSource: (params) => ({
          alias: 'language-javascript',
          inside: params.requirePrismLanguage('javascript'),
          pattern: FORMAT_OBJECT_PATTERN
        }),
        language: TEST_LANGUAGE
      });

      const grammar = castTo<PlaceholderEntries>(prism.languages[TEST_LANGUAGE]);
      expect(grammar.expressionWithFormat.inside?.['format']).toEqual({
        alias: 'language-javascript',
        inside: JAVASCRIPT_GRAMMAR,
        pattern: FORMAT_OBJECT_PATTERN
      });
    });

    it('should emit a separate entry for a placeholder carrying no format half', async () => {
      await loadComponent({
        formatSource: {
          alias: 'language-javascript',
          pattern: FORMAT_OBJECT_PATTERN
        },
        language: TEST_LANGUAGE
      });

      const grammar = castTo<PlaceholderEntries>(prism.languages[TEST_LANGUAGE]);
      expect(grammar.expression.pattern.source).toBe(String.raw`\{\{[a-zA-Z0-9_]+\}\}`);
      expect(Object.hasOwn(grammar.expression.inside ?? {}, 'format')).toBe(false);
    });

    it('should build the with-format extent from the format half own pattern', async () => {
      await loadComponent({
        formatSource: {
          alias: 'language-javascript',
          pattern: FORMAT_OBJECT_PATTERN
        },
        language: TEST_LANGUAGE
      });

      const grammar = castTo<PlaceholderEntries>(prism.languages[TEST_LANGUAGE]);
      expect(grammar.expressionWithFormat.pattern.test('{{date:{momentJsFormat:YYYY}}}')).toBe(true);
      expect(grammar.expressionWithFormat.pattern.test('{{date}}')).toBe(false);
    });
  });

  describe('extent pattern', () => {
    it('should drop the anchors of an anchored format half but keep an escaped dollar', async () => {
      await loadComponent({
        formatSource: { pattern: /^[a-z]+\$/ },
        language: TEST_LANGUAGE
      });

      const grammar = castTo<PlaceholderEntries>(prism.languages[TEST_LANGUAGE]);
      expect(grammar.expressionWithFormat.pattern.source).toBe(String.raw`\{\{[a-zA-Z0-9_]+:[a-z]+\$\}\}`);
    });

    it('should drop a trailing anchor of a format half', async () => {
      await loadComponent({
        formatSource: { pattern: /[a-z]+$/ },
        language: TEST_LANGUAGE
      });

      const grammar = castTo<PlaceholderEntries>(prism.languages[TEST_LANGUAGE]);
      expect(grammar.expressionWithFormat.pattern.source).toBe(String.raw`\{\{[a-zA-Z0-9_]+:[a-z]+\}\}`);
    });
  });

  describe('highlighting through real Prism', () => {
    beforeEach(() => {
      loadPrismMock.mockResolvedValue(castTo<PrismModule>(REAL_PRISM));
    });

    it('should read only the first colon of a structured format as the delimiter', async () => {
      const tokens = await tokenizeWithStructuredFormat('{{date:{ format: "YYYY" }}}');

      expect(countTokens(tokens, 'formatDelimiter')).toBe(1);
      expect(getTokenTexts(tokens, 'format')).toEqual(['{ format: "YYYY" }']);
    });

    it('should leave a placeholder nested in a format string to the javascript grammar', async () => {
      const tokens = await tokenizeWithStructuredFormat('{{prompt:{ defaultValueTemplate: "{{originalAttachmentFileName}}" }}}');

      expect(countTokens(tokens, 'prefix')).toBe(1);
      expect(countTokens(tokens, 'suffix')).toBe(1);
      expect(getTokenTexts(tokens, 'token')).toEqual(['prompt']);
      expect(getTokenTexts(tokens, 'string')).toEqual(['"{{originalAttachmentFileName}}"']);
    });

    it('should highlight a scalar format as before', async () => {
      const component = await loadComponent({ language: TEST_LANGUAGE });
      const tokens = REAL_PRISM.tokenize('{{date:YYYY-MM-DD}}', castTo<Grammar>(REAL_PRISM.languages[TEST_LANGUAGE]));
      component.unload();

      expect(getTokenTexts(tokens, 'prefix')).toEqual(['{{']);
      expect(getTokenTexts(tokens, 'token')).toEqual(['date']);
      expect(getTokenTexts(tokens, 'formatDelimiter')).toEqual([':']);
      expect(getTokenTexts(tokens, 'format')).toEqual(['YYYY-MM-DD']);
      expect(getTokenTexts(tokens, 'suffix')).toEqual(['}}']);
    });
  });

  describe('extraGrammar', () => {
    it('should merge extra top-level entries into the grammar', async () => {
      await loadComponent({
        extraGrammar: {
          important: { pattern: /^\./ },
          operator: {
            alias: 'entity',
            pattern: /\//
          }
        },
        language: TEST_LANGUAGE
      });

      expect(prism.languages[TEST_LANGUAGE]).toEqual({
        ...EMAIL_TO_VAULT_GRAMMAR,
        important: { pattern: /^\./ },
        operator: {
          alias: 'entity',
          pattern: /\//
        }
      });
    });
  });
});

/**
 * Counts the tokens of a type anywhere in a token stream, nested ones included.
 *
 * @param stream - The token stream.
 * @param type - The token type.
 * @returns The count.
 */
function countTokens(stream: TokenStream, type: string): number {
  return getTokenTexts(stream, type).length;
}

/**
 * Creates the component on an app whose layout becomes ready only on {@link triggerLayoutReady}.
 *
 * @param params - The parameters for the component.
 * @returns The component, not loaded yet.
 */
function createComponent(params: TestParams): TemplatesLanguageComponent {
  const app = strictProxy<AppOriginal>({
    workspace: {
      onLayoutReady: (callback: () => void): void => {
        layoutReadyCallbacks.push(callback);
      }
    }
  });
  return new TemplatesLanguageComponent({ ...params, app });
}

/**
 * Gets the plain text a token stream covers.
 *
 * @param stream - The token stream.
 * @returns The text.
 */
function getText(stream: TokenStream): string {
  if (typeof stream === 'string') {
    return stream;
  }

  return Array.isArray(stream) ? stream.map((item) => getText(item)).join('') : getText(stream.content);
}

/**
 * Collects the text of every token of a type anywhere in a token stream, nested ones included.
 *
 * @param stream - The token stream.
 * @param type - The token type.
 * @returns The texts, in document order.
 */
function getTokenTexts(stream: TokenStream, type: string): string[] {
  if (typeof stream === 'string') {
    return [];
  }

  if (Array.isArray(stream)) {
    return stream.flatMap((item) => getTokenTexts(item, type));
  }

  const nestedTexts = getTokenTexts(stream.content, type);
  return stream.type === type ? [getText(stream.content), ...nestedTexts] : nestedTexts;
}

/**
 * Loads the component and makes the layout ready, so the registration is observable.
 *
 * @param params - The parameters for the component.
 * @returns The loaded component.
 */
async function loadComponent(params: TestParams): Promise<TemplatesLanguageComponent> {
  const component = createComponent(params);
  component.load();
  await triggerLayoutReady();
  return component;
}

/**
 * Tokenizes a text with a language whose format half is a JavaScript object, through the real Prism.
 *
 * @param text - The text.
 * @returns The token stream.
 */
async function tokenizeWithStructuredFormat(text: string): Promise<TokenStream> {
  const component = await loadComponent({
    formatSource: (params) => ({
      alias: 'language-javascript',
      inside: params.requirePrismLanguage('javascript'),
      pattern: QUOTED_FORMAT_OBJECT_PATTERN
    }),
    language: TEST_LANGUAGE
  });
  const tokens = REAL_PRISM.tokenize(text, castTo<Grammar>(REAL_PRISM.languages[TEST_LANGUAGE]));
  component.unload();
  return tokens;
}

/**
 * Makes the layout ready and lets the work it schedules finish.
 */
async function triggerLayoutReady(): Promise<void> {
  for (const callback of layoutReadyCallbacks) {
    callback();
  }
  await vi.runAllTimersAsync();
}
