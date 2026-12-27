/**
 * @file
 *
 * Integration tests for the alias helpers of `file-manager.ts` against a real Obsidian instance.
 *
 * Obsidian reads `aliases: One name` as one alias, and matches the property name in any case. The helpers must agree
 * with it, so this suite reads the result back through Obsidian's own `parseFrontMatterAliases`.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

interface AliasesInput extends Record<string, unknown> {
  readonly initialFrontmatter: string;
  readonly path: string;
}

interface AliasesResult {
  readonly added: null | string[];
  readonly deleted: null | string[];
  readonly original: null | string[];
}

describe('addAlias and deleteAlias', () => {
  it.each([
    ['a single text value', 'aliases: One name, or two'],
    ['a list', 'aliases:\n  - One name, or two'],
    ['a key in another case', 'Aliases: One name, or two']
  ])('should agree with Obsidian on %s', async (_description, initialFrontmatter) => {
    const result = await evalInObsidian<AliasesInput, AliasesResult>({
      async callback({ app, initialFrontmatter: frontmatter, lib: { addAlias, deleteAlias, parseFrontmatter }, obsidianModule, path }) {
        const file = await app.vault.create(path, `---\n${frontmatter}\n---\nBody`);

        async function readAliases(): Promise<null | string[]> {
          return obsidianModule.parseFrontMatterAliases(parseFrontmatter(await app.vault.read(file)));
        }

        try {
          const original = await readAliases();
          await addAlias({ alias: 'One', app, pathOrFile: file, resourceLockComponent: null });
          const added = await readAliases();
          await deleteAlias({ alias: 'One name, or two', app, pathOrFile: file, resourceLockComponent: null });
          return { added, deleted: await readAliases(), original };
        } finally {
          await app.vault.delete(file);
        }
      },
      input: { initialFrontmatter, path: 'file-manager-aliases.md' }
    });

    expect(result).toEqual({
      added: ['One name, or two', 'One'],
      deleted: ['One'],
      original: ['One name, or two']
    });
  });
});
