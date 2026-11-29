import { assertDocsSnippetsCompile } from '@mnaoumov/typescript-dev-toolkit/docs-site/docs-snippets';
import { assertNoOutdatedReferences } from '@mnaoumov/typescript-dev-toolkit/docs-site/outdated-references';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  describe,
  expect,
  it
} from 'vitest';

import { DOCS_SNIPPET_PRELUDE } from './docs-snippet-prelude.ts';
import {
  findComponentSectionsWithoutImage,
  getComponentImagePath,
  getComponentSectionNames
} from './helpers/setting-components-guide-images.ts';

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));

// Compiling every guide snippet builds one program over `src/`, which takes tens of seconds.
const FULL_CHECK_TIMEOUT_IN_MILLISECONDS = 180_000;

// Walking every file of the package takes well under a second alone, but past vitest's 5 s default under the full gate's load.
const OUTDATED_REFERENCES_TIMEOUT_IN_MILLISECONDS = 60_000;

describe('documentation checks', () => {
  it('should type-check every snippet of the guides', { timeout: FULL_CHECK_TIMEOUT_IN_MILLISECONDS }, async () => {
    await assertDocsSnippetsCompile({ prelude: DOCS_SNIPPET_PRELUDE, rootDirectory: ROOT_DIR });
  });

  it('should find no outdated reference in the package', { timeout: OUTDATED_REFERENCES_TIMEOUT_IN_MILLISECONDS }, async () => {
    await assertNoOutdatedReferences(ROOT_DIR);
  });

  it('should show a screenshot in every component section of the setting components guide', async () => {
    const guidesDirectory = join(ROOT_DIR, 'docs', 'src', 'content', 'docs', 'guides');
    const markdown = await readFile(join(guidesDirectory, 'setting-components.md'), 'utf-8');
    // A missing picture is captured by `npm run docs:screenshots` where a desktop integration test renders the component.
    expect(findComponentSectionsWithoutImage(markdown)).toEqual([]);
    expect(getComponentSectionNames(markdown).filter((name) => !existsSync(join(guidesDirectory, getComponentImagePath(name))))).toEqual([]);
  });
});
