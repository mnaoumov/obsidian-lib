/**
 * @file
 *
 * Integration tests for `getReferences` against notes indexed by Obsidian's real metadata cache.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

interface IndexedReferencesParams {
  readonly content: string;
  readonly path: string;
}

async function getIndexedReferenceOriginals(params: IndexedReferencesParams): Promise<string[]> {
  return await evalInObsidian({
    async callback({ app, content, lib: { ensureMetadataCacheReady, getReferences, waitUntil }, path }): Promise<string[]> {
      const file = await app.vault.create(path, content);
      try {
        await waitUntil({
          message: 'the note is indexed',
          predicate: () => app.metadataCache.getFileCache(file) !== null
        });
        await ensureMetadataCacheReady(app);
        return getReferences({ cache: app.metadataCache.getFileCache(file) ?? {} }).map((reference) => reference.original);
      } finally {
        await app.vault.delete(file);
      }
    },
    input: { content: params.content, path: params.path }
  });
}

describe('getReferences on an indexed note', () => {
  it.each([
    ['an embed in a referenced footnote', 'Text [^1]\n\n[^1]: ![](<./image.png>)\n', ['![](<./image.png>)']],
    ['an inline footnote', 'Text ^[see [[a]]]\n', ['[[a]]']],
    ['a footnote referenced twice', 'Text [^1] and [^1]\n\n[^1]: [[a]]\n', ['[[a]]']],
    ['a multi-paragraph footnote', 'Text [^1]\n\n[^1]: [[a]]\n\n    Next [[b]]\n', ['[[a]]', '[[b]]']],
    ['a footnote referenced from a list', '- Text [^1]\n\n[^1]: [[a]]\n', ['[[a]]']],
    ['an unreferenced footnote', 'Text\n\n[^1]: [[a]]\n', ['[[a]]']],
    ['a Markdown link in a footnote', 'Text [^1]\n\n[^1]: [a](a.md)\n', ['[a](a.md)']],
    ['a footnote in a quote', '> Text [^1]\n>\n> [^1]: [[a]]\n', ['[[a]]']],
    ['a footnote referenced from a table', '| A |\n| --- |\n| x [^1] |\n\n[^1]: [[a]]\n', ['[[a]]']]
  ])('should list each link of %s once', async (_name, content, originals) => {
    expect(await getIndexedReferenceOriginals({ content, path: 'get-references-footnote.md' })).toEqual(originals);
  });

  it('should list both links of two properties whose key paths read the same', async () => {
    const content = '---\na.b: "[[first]]"\na:\n  b: "[[second]]"\n---\n';
    expect(await getIndexedReferenceOriginals({ content, path: 'get-references-same-key-path.md' })).toEqual(['[[first]]', '[[second]]']);
  });
});
