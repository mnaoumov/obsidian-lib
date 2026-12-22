import type {
  App as AppOriginal,
  Plugin as PluginOriginal,
  Reference
} from 'obsidian';

import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { App } from 'obsidian-test-mocks/obsidian';
// @vitest-environment jsdom
import {
  describe,
  expect,
  it
} from 'vitest';

import { FOLDER_NOTES_PLUGIN_ID } from './folder-note.ts';
import {
  generateMarkdownLink,
  LinkPathFormat,
  LinkSyntax,
  updateLink
} from './link.ts';

/**
 * Builds an app whose vault holds the given files and whose `folder-notes` is configured as given.
 *
 * @param files - The vault's files.
 * @param folderNotesSettings - That plugin's private settings.
 * @returns The app.
 */
function createApp(files: Record<string, string>, folderNotesSettings: unknown): AppOriginal {
  const appMock = App.createConfigured__({ files });
  appMock.plugins.registerPlugin__(FOLDER_NOTES_PLUGIN_ID, castTo<PluginOriginal>({ settings: folderNotesSettings }));
  return appMock.asOriginalType__();
}

const INSIDE_FOLDER_SETTINGS = { folderNoteName: '!', storageLocation: 'insideFolder' };
const INSIDE_FOLDER_FILES = { 'alpha/bravo/charlie/!.md': '', 'note.md': '' };

interface UpdateParams {
  readonly app?: AppOriginal;
  readonly linkSyntax?: LinkSyntax;
  readonly newTargetPath?: string;
  readonly oldTargetPath?: string;
  readonly original: string;
  readonly shouldUpdateFileNameAlias?: boolean;
}

function update(params: UpdateParams): string {
  const {
    linkSyntax,
    newTargetPath = 'alpha/bravo/charlie/!.md',
    oldTargetPath = 'alpha/bravo/charlie.md',
    original,
    shouldUpdateFileNameAlias = true
  } = params;
  const app = params.app ?? createApp(INSIDE_FOLDER_FILES, INSIDE_FOLDER_SETTINGS);
  const linkPath = /\[\[(?<path>[^\]|]*)/.exec(original)?.groups?.['path'] ?? /\((?<path>[^)]*)\)/.exec(original)?.groups?.['path'] ?? '';
  const reference = castTo<Reference>({
    displayText: '',
    link: linkPath,
    original
  });
  return updateLink({
    app,
    linkPathFormat: LinkPathFormat.AbsolutePathInVault,
    reference,
    ...(linkSyntax && { linkSyntax }),
    newSourcePathOrFile: 'note.md',
    newTargetPathOrFile: newTargetPath,
    oldTargetPathOrFile: oldTargetPath,
    shouldUpdateFileNameAlias
  });
}

describe('folder-note link captions', () => {
  describe('updateLink', () => {
    it('should keep the folder\'s name as the caption when a note becomes a folder note', () => {
      expect(update({ linkSyntax: LinkSyntax.Markdown, original: '[charlie](alpha/bravo/charlie.md)' }))
        .toBe('[charlie](alpha/bravo/charlie/!.md)');
    });

    it('should keep the folder\'s name with the extension when the caption carried one', () => {
      expect(update({ linkSyntax: LinkSyntax.Markdown, original: '[charlie.md](alpha/bravo/charlie.md)' }))
        .toBe('[charlie.md](alpha/bravo/charlie/!.md)');
    });

    it('should give an alias-less wikilink the folder\'s name as its alias', () => {
      expect(update({ linkSyntax: LinkSyntax.Wikilink, original: '[[alpha/bravo/charlie]]' }))
        .toBe('[[alpha/bravo/charlie/!|charlie]]');
    });

    it('should leave an alias-less wikilink alone when the flag is off', () => {
      expect(update({ linkSyntax: LinkSyntax.Wikilink, original: '[[alpha/bravo/charlie]]', shouldUpdateFileNameAlias: false }))
        .toBe('[[alpha/bravo/charlie/!]]');
    });

    it('should not alias an embed or a wikilink with a subpath', () => {
      expect(update({ linkSyntax: LinkSyntax.Wikilink, original: '![[alpha/bravo/charlie]]' })).toBe('![[alpha/bravo/charlie/!]]');
      expect(update({ linkSyntax: LinkSyntax.Wikilink, original: '[[alpha/bravo/charlie#Heading]]' }))
        .toBe('[[alpha/bravo/charlie/!#Heading]]');
    });

    it('should refresh the folder\'s name when the folder itself is renamed', () => {
      const app = createApp({ 'alpha/bravo/delta/!.md': '', 'note.md': '' }, INSIDE_FOLDER_SETTINGS);
      expect(update({
        app,
        linkSyntax: LinkSyntax.Markdown,
        newTargetPath: 'alpha/bravo/delta/!.md',
        oldTargetPath: 'alpha/bravo/charlie/!.md',
        original: '[charlie](alpha/bravo/charlie/!.md)'
      })).toBe('[delta](alpha/bravo/delta/!.md)');
    });

    it('should keep the folder\'s name for a note beside its folder', () => {
      const app = createApp(
        { 'alpha/bravo/charlie/delta.md': '', 'alpha/bravo/charlie note.md': '', 'note.md': '' },
        { folderNoteName: '{{folder_name}} note', storageLocation: 'parentFolder' }
      );
      expect(update({
        app,
        linkSyntax: LinkSyntax.Markdown,
        newTargetPath: 'alpha/bravo/charlie note.md',
        oldTargetPath: 'alpha/bravo/charlie.md',
        original: '[charlie](alpha/bravo/charlie.md)'
      })).toBe('[charlie](alpha/bravo/charlie%20note.md)');
    });
  });

  describe('generateMarkdownLink', () => {
    it('should caption a new markdown link to a folder note with the folder\'s name', () => {
      const app = createApp(INSIDE_FOLDER_FILES, INSIDE_FOLDER_SETTINGS);
      expect(generateMarkdownLink({
        app,
        linkPathFormat: LinkPathFormat.AbsolutePathInVault,
        linkSyntax: LinkSyntax.Markdown,
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'alpha/bravo/charlie/!.md'
      })).toBe('[charlie](alpha/bravo/charlie/!.md)');
    });

    it('should caption an ordinary note with its base name', () => {
      const app = createApp({ 'alpha/bravo/charlie/delta.md': '', 'note.md': '' }, INSIDE_FOLDER_SETTINGS);
      expect(generateMarkdownLink({
        app,
        linkPathFormat: LinkPathFormat.AbsolutePathInVault,
        linkSyntax: LinkSyntax.Markdown,
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'alpha/bravo/charlie/delta.md'
      })).toBe('[delta](alpha/bravo/charlie/delta.md)');
    });
  });
});
