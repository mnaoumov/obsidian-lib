/**
 * @file
 *
 * Integration tests for link editing against a real Obsidian instance.
 *
 * The `file://` cases confirm the end-to-end round-trip (real metadata parse -> link selection ->
 * converter -> frontmatter/body write-back) normalizes `file://` links in BOTH the note body and
 * frontmatter values.
 *
 * The offset-range cases confirm the range filter against positions produced by Obsidian's own parser
 * rather than hand-built fixtures, and pin the contract a selection command depends on: a range taken
 * from an UNSAVED editor buffer is valid, because the buffer is flushed to disk before the content is
 * read. The last of them pins the range reaching `editReferences` through `updateReferencesInFile`, the wrapper a
 * plugin actually calls, so an out-of-range link is proved to survive a real conversion.
 *
 * The canvas case pins that Obsidian indexes nothing for a canvas, and that `editReferences` still reaches every
 * file-node and text-node link of a canvas holder by reading the canvas content itself.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

// cspell:ignoreRegExp /%[0-9A-F]{2}/g

import dedent from 'dedent';
import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

interface AngleDestinationResult {
  readonly converted: string;
  readonly convertedAgain: string;
  readonly renderedDestinations: string[];
  readonly resolvedHeadings: (string | undefined)[];
}

/**
 * Result of the canvas-holder test.
 */
interface CanvasEditResult {
  readonly cacheKeys: string[];
  readonly convertedLinks: string[];
  readonly fileNodeFile: string;
  readonly textNodeText: string;
}

/**
 * Result of the `file://` normalization test.
 */
interface NormalizeResult {
  readonly result: string;
}

/**
 * Result of the dirty-editor-buffer offset-range test.
 */
interface OffsetRangeFromEditorResult {
  readonly diskAfterEdit: string;
  readonly selectedEndOffset: number;
  readonly selectedStartOffset: number;
}

interface ParsedCanvas {
  readonly nodes: ParsedCanvasNode[];
}

interface ParsedCanvasNode {
  readonly file?: string;
  readonly text?: string;
}

interface ReferenceDefinitionsResult {
  readonly edited: string;
  readonly parsedAgainDefinitions: string[];
}

/**
 * Result of the heading-skipping test.
 */
interface SkipLinksInHeadingsResult {
  readonly diskAfterEdit: string;
  readonly headingsAfter: string[];
  readonly headingsBefore: string[];
  readonly inboundResolvedHeading: string | undefined;
  readonly localResolvedHeading: string | undefined;
}

/**
 * Result of the `updateReferencesInFile` selection-scope test.
 */
interface UpdateLinksInFileResult {
  readonly diskAfterEdit: string;
}

describe('angle-bracket heading destinations', () => {
  it('should keep plain and code-span headings linked after repeated conversion', async () => {
    const result = await evalInObsidian<Record<string, never>, AngleDestinationResult>({
      async callback({ app, lib: { LinkSyntax, updateReferencesInContent, waitUntil }, obsidianModule }) {
        const { Component, MarkdownRenderer, resolveSubpath } = obsidianModule;
        const headings = ['Angle <note> in a heading', 'Code `<note>` in a heading'];
        const path = 'angle-destination-headings.md';
        const content = headings.map((heading) => `## ${heading}\n\n[heading](#${heading.replaceAll(' ', '%20')})\n`).join('\n');
        const file = await app.vault.create(path, content);
        const component = new Component();
        component.load();
        try {
          await waitUntil({
            message: 'index angle-destination headings',
            predicate: () => app.metadataCache.getFileCache(file)?.headings?.length === headings.length
          });
          const converted = await updateReferencesInContent({
            app,
            content,
            linkSyntax: LinkSyntax.Markdown,
            newSourcePathOrFile: file,
            shouldUseAngleBrackets: true
          });
          const convertedAgain = await updateReferencesInContent({
            app,
            content: converted,
            linkSyntax: LinkSyntax.Markdown,
            newSourcePathOrFile: file,
            shouldUseAngleBrackets: true
          });
          const container = createDiv();
          await MarkdownRenderer.render(app, converted, container, path, component);
          const renderedDestinations = Array.from(container.querySelectorAll<HTMLAnchorElement>('a.internal-link'), (anchor) => anchor.dataset['href'] ?? '');
          const cache = app.metadataCache.getFileCache(file);
          if (!cache) {
            throw new Error('Expected indexed headings');
          }
          const resolvedHeadings = renderedDestinations.map((destination) => {
            const resolved = resolveSubpath(cache, decodeURIComponent(destination.slice(destination.indexOf('#'))));
            return resolved?.type === 'heading' ? resolved.current.heading : undefined;
          });
          return { converted, convertedAgain, renderedDestinations, resolvedHeadings };
        } finally {
          component.unload();
          await app.fileManager.trashFile(file);
        }
      }
    });

    expect(result.converted).toContain('[heading](<#Angle %3Cnote%3E in a heading>)');
    expect(result.converted).toContain('[heading](<#Code `%3Cnote%3E` in a heading>)');
    expect(result.convertedAgain).toBe(result.converted);
    expect(result.renderedDestinations).toHaveLength(2);
    expect(result.resolvedHeadings).toEqual(['Angle <note> in a heading', 'Code `<note>` in a heading']);
  });
});

/*
 * Issue mnaoumov/obsidian-better-markdown-links#44: a link inside a heading is part of that heading's text, so
 * converting it renames the heading and breaks every `#heading` subpath pointing at it, in the note itself
 * and in other notes. With `shouldSkipReferencesInHeadings` the heading links stay byte-for-byte as written, and
 * Obsidian's own parser still reports the same heading text and resolves both subpaths afterwards.
 */
describe('links inside headings', () => {
  async function convertNote(shouldSkipReferencesInHeadings: boolean): Promise<SkipLinksInHeadingsResult> {
    // A type alias rather than an interface, because the harness input must satisfy an index-signature constraint.
    type SkipLinksInHeadingsInput = Readonly<Record<'shouldSkipReferencesInHeadings', boolean>>;
    return await evalInObsidian<SkipLinksInHeadingsInput, SkipLinksInHeadingsResult>({
      async callback({ app, lib: { LinkSyntax, updateReferencesInFile, waitUntil }, obsidianModule, shouldSkipReferencesInHeadings: shouldSkip }) {
        const { resolveSubpath } = obsidianModule;
        const notePath = 'heading-links.md';
        const inboundPath = 'heading-links-inbound.md';
        const targetPath = 'Target.md';
        const content = [
          '## [[Target]] wikilink heading',
          '',
          '[to heading](#Target%20wikilink%20heading)',
          '',
          'Setext [[Target|alias]] heading',
          '===',
          '',
          '![[Target]]',
          '',
          'Body [[Target]]',
          ''
        ].join('\n');

        const targetFile = await app.vault.create(targetPath, '# Target\n');
        const noteFile = await app.vault.create(notePath, content);
        const inboundFile = await app.vault.create(inboundPath, '[[heading-links#Target wikilink heading]]\n');
        try {
          await waitUntil({
            message: 'index the headings of the note',
            predicate: () => app.metadataCache.getFileCache(noteFile)?.headings?.length === 2
          });
          const headingsBefore = (app.metadataCache.getFileCache(noteFile)?.headings ?? []).map((heading) => heading.heading);

          await updateReferencesInFile({
            app,
            linkSyntax: LinkSyntax.Markdown,
            newSourcePathOrFile: noteFile,
            pluginNoticeComponent: null,
            resourceLockComponent: null,
            shouldSkipReferencesInHeadings: shouldSkip,
            timeoutInMilliseconds: 10_000
          });

          await waitUntil({
            message: 'reindex the converted note',
            predicate: () => (app.metadataCache.getFileCache(noteFile)?.embeds ?? []).every((embed) => embed.original !== '![[Target]]')
          });
          const cache = app.metadataCache.getFileCache(noteFile);
          if (!cache) {
            throw new Error('Expected the converted note to be indexed');
          }

          const localResolved = resolveSubpath(cache, '#Target wikilink heading');
          const inboundLink = app.metadataCache.getFileCache(inboundFile)?.links?.[0];
          const inboundDestination = app.metadataCache.getFirstLinkpathDest('heading-links', inboundPath);
          const inboundCache = inboundDestination ? app.metadataCache.getFileCache(inboundDestination) : null;
          const inboundResolved = inboundLink && inboundCache
            ? resolveSubpath(inboundCache, inboundLink.link.slice(inboundLink.link.indexOf('#')))
            : null;

          return {
            diskAfterEdit: await app.vault.adapter.read(notePath),
            headingsAfter: (cache.headings ?? []).map((heading) => heading.heading),
            headingsBefore,
            inboundResolvedHeading: inboundResolved?.type === 'heading' ? inboundResolved.current.heading : undefined,
            localResolvedHeading: localResolved?.type === 'heading' ? localResolved.current.heading : undefined
          };
        } finally {
          await app.fileManager.trashFile(inboundFile);
          await app.fileManager.trashFile(noteFile);
          await app.fileManager.trashFile(targetFile);
        }
      },
      input: { shouldSkipReferencesInHeadings }
    });
  }

  it('should leave ATX and Setext heading links unchanged and keep both subpaths resolving', async () => {
    const result = await convertNote(true);

    expect(result.diskAfterEdit).toBe(dedent`
      ## [[Target]] wikilink heading

      [to heading](#Target%20wikilink%20heading)

      Setext [[Target|alias]] heading
      ===

      ![Target](Target.md)

      Body [Target](Target.md)\n
    `);
    expect(result.headingsAfter).toEqual(result.headingsBefore);
    // The metadata keeps the heading's raw text, link markup included; only the subpath match strips it.
    expect(result.localResolvedHeading).toBe('[[Target]] wikilink heading');
    expect(result.inboundResolvedHeading).toBe('[[Target]] wikilink heading');
  });

  it('should rewrite heading links by default, which renames the heading', async () => {
    const result = await convertNote(false);

    expect(result.diskAfterEdit).not.toContain('## [[Target]] wikilink heading');
    expect(result.headingsAfter).not.toEqual(result.headingsBefore);
    expect(result.localResolvedHeading).toBeUndefined();
    expect(result.inboundResolvedHeading).toBeUndefined();
  });
});

describe('file:// link normalization', () => {
  it('should normalize file:// links in both frontmatter and body', async () => {
    const { result } = await evalInObsidian<Record<string, never>, NormalizeResult>({
      async callback({ app, lib: { updateFileUrlLinksInContent } }) {
        const content = '---\nurl: file:///F:%5Cover%5Care.txt\n---\n\n[body](file:///F:%5Cover%5Cage.txt)\n';
        const normalized = await updateFileUrlLinksInContent({ app, content });
        return { result: normalized };
      }
    });

    expect(result).toContain('file:///F:/over/are.txt');
    expect(result).toContain('[body](file:///F:/over/age.txt)');
    expect(result).not.toContain('%5C');
  });

  it('should normalize each file:// link within a multi-link frontmatter value', async () => {
    const { result } = await evalInObsidian<Record<string, never>, NormalizeResult>({
      async callback({ app, lib: { updateFileUrlLinksInContent } }) {
        const content = '---\nurls: "file:///F:%5Ca%5Cx.txt file:///F:%5Cb%5Cy.txt"\n---\n';
        const normalized = await updateFileUrlLinksInContent({ app, content });
        return { result: normalized };
      }
    });

    expect(result).toContain('file:///F:/a/x.txt');
    expect(result).toContain('file:///F:/b/y.txt');
    expect(result).not.toContain('%5C');
  });
});

describe('reference definitions', () => {
  it('should rewrite only the destinations of reference definitions parsed by Obsidian, keeping ids, titles and uses', async () => {
    const result = await evalInObsidian<Record<string, never>, ReferenceDefinitionsResult>({
      async callback({ app, lib: { editReferencesInContent, parseMetadata } }) {
        const content = [
          'Use [a], [Text][b], [c][] and [[Wiki]].',
          '',
          '[a]: Target.md#Old "Title"',
          '[b]: <Target Note.md#Old> \'T\'',
          '[c]:',
          '  Target\\#Escaped.md',
          '  (Paren title)',
          '> [d]: Quoted.md',
          '[e]: Keep.md'
        ].join('\n');
        const newDestinations = new Map([
          ['a', 'Target.md#New'],
          ['b', 'Other Note.md#New'],
          ['c', 'Renamed Note.md'],
          ['d', 'Moved/Quoted.md']
        ]);
        const edited = await editReferencesInContent({
          app,
          content,
          referenceConverter: (reference) => reference.link === 'Wiki' ? '[[Wiki New]]' : undefined,
          referenceDefinitionConverter: (definition) => newDestinations.get(definition.id)
        });
        const parsedAgain = await parseMetadata(app, edited);
        return {
          edited,
          parsedAgainDefinitions: (parsedAgain.referenceLinks ?? []).map((definition) => `${definition.id}=${definition.link}`)
        };
      }
    });

    expect(result.edited).toBe(dedent`
      Use [a], [Text][b], [c][] and [[Wiki New]].

      [a]: Target.md#New "Title"
      [b]: <Other Note.md#New> 'T'
      [c]:
        <Renamed Note.md>
        (Paren title)
      > [d]: Moved/Quoted.md
      [e]: Keep.md
    `);
    expect(result.parsedAgainDefinitions).toEqual([
      'a=Target.md#New',
      'b=Other Note.md#New',
      'c=Renamed Note.md',
      'd=Moved/Quoted.md',
      'e=Keep.md'
    ]);
  });

  it('should rewrite a reference definition in a vault file through editReferences', async () => {
    const { result } = await evalInObsidian<Record<string, never>, NormalizeResult>({
      async callback({ app, lib: { editReferences } }) {
        const file = await app.vault.create('reference-definitions.md', 'See [a].\n\n[a]: Old.md "Title"\n');
        await editReferences({
          app,
          pathOrFile: file,
          pluginNoticeComponent: null,
          referenceConverter: () => undefined,
          referenceDefinitionConverter: () => 'New.md',
          resourceLockComponent: null
        });
        return { result: await app.vault.read(file) };
      }
    });

    expect(result).toBe('See [a].\n\n[a]: New.md "Title"\n');
  });
});

describe('canvas holders', () => {
  it('should call the converter for a canvas holder\'s file-node and text-node links and rewrite them', async () => {
    const result = await evalInObsidian<Record<string, never>, CanvasEditResult>({
      async callback({ app, lib: { editReferences } }) {
        const canvas = await app.vault.create(
          'link-canvas-holder.canvas',
          JSON.stringify({
            edges: [],
            nodes: [
              { file: 'Old note.md', height: 100, id: 'a', type: 'file', width: 100, x: 0, y: 0 },
              { height: 100, id: 'b', text: 'See ![[old.png]] and [[Keep]]', type: 'text', width: 100, x: 200, y: 0 }
            ]
          })
        );
        // The premise: Obsidian indexes nothing for a canvas, which is why the links come from its content.
        const cacheKeys = Object.keys(app.metadataCache.getFileCache(canvas) ?? {});
        const convertedLinks: string[] = [];
        await editReferences({
          app,
          pathOrFile: canvas,
          pluginNoticeComponent: null,
          referenceConverter: (reference) => {
            convertedLinks.push(reference.link);
            if (reference.link === 'Old note.md') {
              return 'New note.md';
            }
            return reference.link === 'old.png' ? '![[new.png]]' : undefined;
          },
          resourceLockComponent: null
        });
        const data = JSON.parse(await app.vault.read(canvas)) as ParsedCanvas;
        return {
          cacheKeys,
          convertedLinks,
          fileNodeFile: data.nodes[0]?.file ?? '',
          textNodeText: data.nodes[1]?.text ?? ''
        };
      }
    });

    expect(result.cacheKeys).toEqual([]);
    expect(result.convertedLinks).toEqual(['Old note.md', 'old.png', 'Keep']);
    expect(result.fileNodeFile).toBe('New note.md');
    expect(result.textNodeText).toBe('See ![[new.png]] and [[Keep]]');
  });
});

describe('offset range', () => {
  it('should rewrite only the link fully contained in the range, against real parsed positions', async () => {
    const { result } = await evalInObsidian<Record<string, never>, NormalizeResult>({
      async callback({ app, lib: { editReferencesInContent } }) {
        const content = '[[alpha]] [[bravo]] [[charlie]]\n';
        // `[[bravo]]` spans exactly 10-19, so this also pins the inclusive bounds.
        const edited = await editReferencesInContent({
          app,
          content,
          offsetRange: { endOffset: 19, startOffset: 10 },
          referenceConverter: (reference) => `[[new-${reference.link}]]`
        });
        return { result: edited };
      }
    });

    expect(result).toBe('[[alpha]] [[new-bravo]] [[charlie]]\n');
  });

  it('should honour a range taken from a dirty editor buffer, because the buffer is flushed before reading', async () => {
    const result = await evalInObsidian<Record<string, never>, OffsetRangeFromEditorResult>({
      async callback({ app, lib: { editReferences }, obsidianModule }) {
        const { MarkdownView } = obsidianModule;
        const targetPath = 'offset-range.md';
        const diskContent = '[[alpha]] [[bravo]] [[charlie]]\n';
        // The buffer gains a heading, shifting every link 7 characters past its on-disk offset.
        const bufferContent = `# note\n${diskContent}`;

        const file = await app.vault.create(targetPath, diskContent);
        const leaf = app.workspace.getLeaf(true);
        try {
          await leaf.openFile(file);
          const view = leaf.view;
          if (!(view instanceof MarkdownView)) {
            throw new TypeError('expected a MarkdownView');
          }
          const editor = view.editor;

          // Mimic a consumer that typed into the note and has not saved: disk and buffer now disagree.
          editor.setValue(bufferContent);

          // Select `[[bravo]]` the way a selection command does, then convert the selection to offsets.
          const bravoStart = bufferContent.indexOf('[[bravo]]');
          editor.setSelection(editor.offsetToPos(bravoStart), editor.offsetToPos(bravoStart + '[[bravo]]'.length));
          const selectedStartOffset = editor.posToOffset(editor.getCursor('from'));
          const selectedEndOffset = editor.posToOffset(editor.getCursor('to'));

          await editReferences({
            app,
            offsetRange: { endOffset: selectedEndOffset, startOffset: selectedStartOffset },
            pathOrFile: file,
            pluginNoticeComponent: null,
            referenceConverter: (reference) => `[[new-${reference.link}]]`,
            resourceLockComponent: null,
            timeoutInMilliseconds: 10_000
          });

          return {
            diskAfterEdit: await app.vault.adapter.read(targetPath),
            selectedEndOffset,
            selectedStartOffset
          };
        } finally {
          leaf.detach();
          if (await app.vault.adapter.exists(targetPath)) {
            await app.vault.adapter.trashLocal(targetPath);
          }
        }
      }
    });

    /*
     * The offsets are the BUFFER's, 7 past the on-disk ones — applying them to the stale disk content
     * would have matched no link at all.
     */
    expect(result.selectedStartOffset).toBe(17);
    expect(result.selectedEndOffset).toBe(26);
    expect(result.diskAfterEdit).toBe('# note\n[[alpha]] [[new-bravo]] [[charlie]]\n');
  });

  /*
   * `updateReferencesInFile` is the function a plugin actually calls to convert the links in a note, and it
   * reaches the range filter only by forwarding the param on to `editReferences`. The unit suite pins the
   * forward against a hand-built cache; this pins it end to end, against Obsidian's own parser and its own
   * link generator, so an out-of-range link is proved to survive a real conversion rather than a mocked one.
   */
  it('should leave a link outside the range untouched when updateReferencesInFile converts a selection', async () => {
    const { diskAfterEdit } = await evalInObsidian<Record<string, never>, UpdateLinksInFileResult>({
      async callback({ app, lib: { LinkSyntax, updateReferencesInFile } }) {
        const targetPath = 'selection-scope.md';
        const alphaPath = 'alpha.md';
        const charliePath = 'charlie.md';
        const content = '[[alpha]] [[charlie]]\n';

        const alphaFile = await app.vault.create(alphaPath, '# alpha\n');
        const charlieFile = await app.vault.create(charliePath, '# charlie\n');
        const file = await app.vault.create(targetPath, content);
        try {
          // `[[alpha]]` spans exactly 0-9; `[[charlie]]` starts at 10 and is therefore wholly outside.
          await updateReferencesInFile({
            app,
            linkSyntax: LinkSyntax.Markdown,
            newSourcePathOrFile: file,
            offsetRange: { endOffset: '[[alpha]]'.length, startOffset: 0 },
            pluginNoticeComponent: null,
            resourceLockComponent: null,
            timeoutInMilliseconds: 10_000
          });

          return { diskAfterEdit: await app.vault.adapter.read(targetPath) };
        } finally {
          await app.fileManager.trashFile(file);
          await app.fileManager.trashFile(alphaFile);
          await app.fileManager.trashFile(charlieFile);
        }
      }
    });

    expect(diskAfterEdit).toBe('[alpha](alpha.md) [[charlie]]\n');
  });
});
