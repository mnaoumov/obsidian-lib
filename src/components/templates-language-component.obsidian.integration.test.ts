/**
 * @file
 *
 * Integration test for {@link TemplatesLanguageComponent} in a real Obsidian: its load leaves nothing for a plugin's
 * `onload` to wait for, the language then reaches the real Prism, and unloading removes it.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import type { Grammar } from '@obsidian-typings/obsidian-public-latest';

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

interface PrismLike {
  readonly highlight: (this: void, text: string, grammar: Grammar | undefined, language: string) => string;
  readonly languages: Record<string, Grammar>;
}

interface TemplatesLanguageResult {
  readonly hasLanguageAfterUnload: boolean;
  readonly hasLanguageRightAfterLoad: boolean;
  readonly hasLoadPromise: boolean;
  readonly highlightedHtml: string;
}

describe('TemplatesLanguageComponent', () => {
  it('should register the language after its load, highlight a placeholder and drop the language on unload', async () => {
    const result = await evalInObsidian<Record<string, never>, TemplatesLanguageResult>({
      async callback({ app, lib: { TemplatesLanguageComponent, waitUntil }, obsidianModule: { loadPrism } }): Promise<TemplatesLanguageResult> {
        const LANGUAGE = 'odu-templates-language-test';
        const prism = await loadPrism() as PrismLike;
        const component = new TemplatesLanguageComponent({ app, language: LANGUAGE });

        try {
          const hasLoadPromise = component.loadWithPromises() !== null;
          const hasLanguageRightAfterLoad = Object.hasOwn(prism.languages, LANGUAGE);

          await waitUntil({
            message: 'the language should be registered after layout ready',
            predicate: () => Object.hasOwn(prism.languages, LANGUAGE)
          });
          const highlightedHtml = prism.highlight('{{date:YYYY-MM-DD}}', prism.languages[LANGUAGE], LANGUAGE);

          component.unload();
          return {
            hasLanguageAfterUnload: Object.hasOwn(prism.languages, LANGUAGE),
            hasLanguageRightAfterLoad,
            hasLoadPromise,
            highlightedHtml
          };
        } finally {
          component.unload();
        }
      }
    });

    expect(result.hasLoadPromise).toBe(false);
    expect(result.hasLanguageRightAfterLoad).toBe(false);
    expect(result.highlightedHtml).toContain('<span class="token token number">date</span>');
    expect(result.hasLanguageAfterUnload).toBe(false);
  });
});
