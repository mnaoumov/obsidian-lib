import type {
  App as AppOriginal,
  Plugin as PluginOriginal,
  Reference,
  TFile as TFileOriginal
} from 'obsidian';

import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import {
  App,
  TFile
} from 'obsidian-test-mocks/obsidian';
// @vitest-environment jsdom
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { FOLDER_NOTES_PLUGIN_ID } from './folder-note.ts';
import {
  generateMarkdownLink,
  getLinkDisplayName,
  LinkPathFormat,
  LinkSyntax,
  replaceLinkCaption,
  updateLink
} from './link.ts';

const FILES = {
  'alpha/charlie/!.md': '---\ntitle: Charlie folder\n---\n',
  'alpha/delta/!.md': '',
  'alpha/titled.md': '---\ntitle: The titled note\n---\nBody\n',
  'blank.md': '---\ntitle: "   "\n---\n',
  'brackets.md': '---\ntitle: "a ]] b"\n---\n',
  'caption.md': '---\ncaption: Custom caption\ntitle: Plain title\n---\n',
  'fresh.md': '---\ntitle: Never read\n---\n',
  'image.png': '',
  'list.md': '---\ntitle:\n  - one\n---\n',
  'note.md': '',
  'number.md': '---\ntitle: 42\n---\n',
  'plain.md': '',
  'same.md': '---\ntitle: same\n---\n',
  'spaced.md': '---\ntitle: "  Spaced title  "\n---\n',
  'starred.md': '---\ntitle: "**Bold** [x]"\n---\n'
};

interface GenerateParams {
  readonly alias?: string;
  readonly isEmbed?: boolean;
  readonly linkPathFormat?: LinkPathFormat;
  readonly linkSyntax: LinkSyntax;
  readonly subpath?: string;
  readonly target: string;
  readonly titleProperty?: string;
}

interface UpdateParams {
  readonly linkSyntax: LinkSyntax;
  readonly newTargetPath: string;
  readonly oldTargetPath: string;
  readonly original: string;
  readonly shouldUpdateFileNameAlias?: boolean;
  readonly titleProperty?: string;
}

/**
 * Builds an app whose vault holds {@link FILES} and whose `folder-notes` keeps `!.md` inside each folder.
 *
 * @returns The app.
 */
function createApp(): AppOriginal {
  const appMock = App.createConfigured__({ files: FILES });
  appMock.plugins.registerPlugin__(FOLDER_NOTES_PLUGIN_ID, castTo<PluginOriginal>({ settings: { folderNoteName: '!', storageLocation: 'insideFolder' } }));
  const app = appMock.asOriginalType__();
  // eslint-disable-next-line unicorn/name-replacements -- The member belongs to a dependency and cannot be renamed here.
  app.metadataCache.getLinkpathDest = vi.fn((linkpath: string) => app.vault.getAllLoadedFiles().filter((file): file is TFileOriginal => file instanceof TFile && (file.basename === linkpath || file.name === linkpath)));
  const getFileCache = app.metadataCache.getFileCache.bind(app.metadataCache);
  // Stands in for a note created a moment ago, which the metadata cache has not indexed yet.
  app.metadataCache.getFileCache = vi.fn((file: TFileOriginal) => file.path === 'fresh.md' ? null : getFileCache(file));
  return app;
}

function generate(params: GenerateParams): string {
  return generateMarkdownLink({
    app: createApp(),
    linkPathFormat: params.linkPathFormat ?? LinkPathFormat.ShortestPathWhenPossible,
    linkSyntax: params.linkSyntax,
    sourcePathOrFile: 'note.md',
    targetPathOrFile: params.target,
    ...(params.alias !== undefined && { alias: params.alias }),
    ...(params.isEmbed !== undefined && { isEmbed: params.isEmbed }),
    ...(params.subpath !== undefined && { subpath: params.subpath }),
    ...(params.titleProperty !== undefined && { titleProperty: params.titleProperty })
  });
}

function update(params: UpdateParams): string {
  const { linkSyntax, newTargetPath, oldTargetPath, original, shouldUpdateFileNameAlias = true, titleProperty } = params;
  const linkPath = /\[\[(?<path>[^\]|#]*)/.exec(original)?.groups?.['path'] ?? /\((?<path>[^)]*)\)/.exec(original)?.groups?.['path'] ?? '';
  const reference = castTo<Reference>({
    displayText: '',
    link: linkPath,
    original
  });
  return updateLink({
    app: createApp(),
    linkPathFormat: LinkPathFormat.AbsolutePathInVault,
    linkSyntax,
    newSourcePathOrFile: 'note.md',
    newTargetPathOrFile: newTargetPath,
    oldTargetPathOrFile: oldTargetPath,
    reference,
    shouldUpdateFileNameAlias,
    ...(titleProperty !== undefined && { titleProperty })
  });
}

describe('title property as the default link alias', () => {
  describe('generateMarkdownLink', () => {
    it('should keep today\'s output when no title property is given', () => {
      expect(generate({ linkSyntax: LinkSyntax.Markdown, target: 'alpha/titled.md' })).toBe('[titled](titled.md)');
      expect(generate({ linkSyntax: LinkSyntax.Wikilink, target: 'alpha/titled.md' })).toBe('[[titled]]');
      expect(generate({ linkSyntax: LinkSyntax.Markdown, target: 'alpha/titled.md', titleProperty: '' })).toBe('[titled](titled.md)');
    });

    it('should caption a markdown link with the title', () => {
      expect(generate({ linkSyntax: LinkSyntax.Markdown, target: 'alpha/titled.md', titleProperty: 'title' }))
        .toBe('[The titled note](titled.md)');
    });

    it('should read the property the caller names', () => {
      expect(generate({ linkSyntax: LinkSyntax.Markdown, target: 'caption.md', titleProperty: 'caption' })).toBe('[Custom caption](caption.md)');
    });

    it('should escape a title in a markdown link', () => {
      expect(generate({ linkSyntax: LinkSyntax.Markdown, target: 'starred.md', titleProperty: 'title' })).toBe(String.raw`[\*\*Bold\*\* \[x\]](starred.md)`);
    });

    it('should trim the title', () => {
      expect(generate({ linkSyntax: LinkSyntax.Markdown, target: 'spaced.md', titleProperty: 'title' })).toBe('[Spaced title](spaced.md)');
    });

    it('should fall back to the name for a blank, non-string or missing title', () => {
      expect(generate({ linkSyntax: LinkSyntax.Markdown, target: 'blank.md', titleProperty: 'title' })).toBe('[blank](blank.md)');
      expect(generate({ linkSyntax: LinkSyntax.Markdown, target: 'list.md', titleProperty: 'title' })).toBe('[list](list.md)');
      expect(generate({ linkSyntax: LinkSyntax.Markdown, target: 'number.md', titleProperty: 'title' })).toBe('[number](number.md)');
      expect(generate({ linkSyntax: LinkSyntax.Markdown, target: 'plain.md', titleProperty: 'title' })).toBe('[plain](plain.md)');
    });

    it('should prefer the title over the folder name of a folder note, and fall back to the folder name', () => {
      expect(generate({ linkPathFormat: LinkPathFormat.AbsolutePathInVault, linkSyntax: LinkSyntax.Markdown, target: 'alpha/charlie/!.md', titleProperty: 'title' }))
        .toBe('[Charlie folder](alpha/charlie/!.md)');
      expect(generate({ linkPathFormat: LinkPathFormat.AbsolutePathInVault, linkSyntax: LinkSyntax.Markdown, target: 'alpha/delta/!.md', titleProperty: 'title' }))
        .toBe('[delta](alpha/delta/!.md)');
    });

    it('should keep an explicit alias', () => {
      expect(generate({ alias: 'mine', linkSyntax: LinkSyntax.Markdown, target: 'alpha/titled.md', titleProperty: 'title' })).toBe('[mine](titled.md)');
      expect(generate({ alias: 'mine', linkSyntax: LinkSyntax.Wikilink, target: 'alpha/titled.md', titleProperty: 'title' })).toBe('[[titled|mine]]');
    });

    it('should give a wikilink the title as its alias', () => {
      expect(generate({ linkSyntax: LinkSyntax.Wikilink, target: 'alpha/titled.md', titleProperty: 'title' })).toBe('[[titled|The titled note]]');
    });

    it('should give a wikilink to a folder note the folder name as its alias', () => {
      expect(generate({ linkPathFormat: LinkPathFormat.AbsolutePathInVault, linkSyntax: LinkSyntax.Wikilink, target: 'alpha/delta/!.md', titleProperty: 'title' }))
        .toBe('[[alpha/delta/!|delta]]');
    });

    it('should leave a wikilink bare when the display name is its link text', () => {
      expect(generate({ linkSyntax: LinkSyntax.Wikilink, target: 'plain.md', titleProperty: 'title' })).toBe('[[plain]]');
      expect(generate({ linkSyntax: LinkSyntax.Wikilink, target: 'same.md', titleProperty: 'title' })).toBe('[[same]]');
    });

    it('should not alias a wikilink embed or a wikilink with a subpath', () => {
      expect(generate({ isEmbed: true, linkSyntax: LinkSyntax.Wikilink, target: 'alpha/titled.md', titleProperty: 'title' })).toBe('![[titled]]');
      expect(generate({ linkSyntax: LinkSyntax.Wikilink, subpath: '#Heading', target: 'alpha/titled.md', titleProperty: 'title' })).toBe('[[titled#Heading]]');
    });

    it('should not alias a wikilink to a non-markdown file', () => {
      expect(generate({ isEmbed: false, linkSyntax: LinkSyntax.Wikilink, target: 'image.png', titleProperty: 'title' })).toBe('[[image.png]]');
    });

    it('should leave out a title a wikilink alias cannot hold', () => {
      expect(generate({ linkSyntax: LinkSyntax.Wikilink, target: 'brackets.md', titleProperty: 'title' })).toBe('[[brackets]]');
      expect(generate({ linkSyntax: LinkSyntax.Markdown, target: 'brackets.md', titleProperty: 'title' })).toBe(String.raw`[a \]\] b](brackets.md)`);
    });

    it('should fall back to the name for a target with no cache entry', () => {
      expect(generate({ linkSyntax: LinkSyntax.Markdown, target: 'fresh.md', titleProperty: 'title' })).toBe('[fresh](fresh.md)');
    });
  });

  describe('updateLink', () => {
    it('should refresh an old base-name caption to the title', () => {
      expect(update({
        linkSyntax: LinkSyntax.Markdown,
        newTargetPath: 'alpha/titled.md',
        oldTargetPath: 'alpha/old.md',
        original: '[old](alpha/old.md)',
        titleProperty: 'title'
      })).toBe('[The titled note](alpha/titled.md)');
    });

    it('should keep a caption that is already the title', () => {
      expect(update({
        linkSyntax: LinkSyntax.Markdown,
        newTargetPath: 'alpha/titled.md',
        oldTargetPath: 'alpha/old.md',
        original: '[The titled note](alpha/old.md)',
        titleProperty: 'title'
      })).toBe('[The titled note](alpha/titled.md)');
    });

    it('should refresh a caption with an extension to the new file name, never the title', () => {
      expect(update({
        linkSyntax: LinkSyntax.Markdown,
        newTargetPath: 'alpha/titled.md',
        oldTargetPath: 'alpha/old.md',
        original: '[old.md](alpha/old.md)',
        titleProperty: 'title'
      })).toBe('[titled.md](alpha/titled.md)');
    });

    it('should give an alias-less wikilink the title', () => {
      expect(update({
        linkSyntax: LinkSyntax.Wikilink,
        newTargetPath: 'alpha/titled.md',
        oldTargetPath: 'alpha/old.md',
        original: '[[alpha/old]]',
        titleProperty: 'title'
      })).toBe('[[alpha/titled|The titled note]]');
    });

    it('should add no title when the file-name alias is not updated', () => {
      expect(update({
        linkSyntax: LinkSyntax.Wikilink,
        newTargetPath: 'alpha/titled.md',
        oldTargetPath: 'alpha/old.md',
        original: '[[alpha/old]]',
        shouldUpdateFileNameAlias: false,
        titleProperty: 'title'
      })).toBe('[[alpha/titled]]');
    });

    it('should keep today\'s output with no title property', () => {
      expect(update({
        linkSyntax: LinkSyntax.Wikilink,
        newTargetPath: 'alpha/titled.md',
        oldTargetPath: 'alpha/old.md',
        original: '[[alpha/old]]'
      })).toBe('[[alpha/titled]]');
    });
  });
});

describe('getLinkDisplayName', () => {
  it('should prefer the title, then the folder-note folder name, then the base name', () => {
    const app = createApp();
    function display(path: string, titleProperty: string): string {
      const target = app.vault.getFileByPath(path);
      if (!target) {
        throw new Error(`Missing ${path}`);
      }
      return getLinkDisplayName({ app, file: target, titleProperty });
    }
    expect(display('alpha/titled.md', 'title')).toBe('The titled note');
    expect(display('alpha/titled.md', '')).toBe('titled');
    expect(display('alpha/delta/!.md', 'title')).toBe('delta');
    expect(display('image.png', 'title')).toBe('image');
  });
});

describe('replaceLinkCaption', () => {
  function replace(link: string, oldCaption = 'Old', newCaption = 'New'): null | string {
    return replaceLinkCaption({ link, newCaption, oldCaption });
  }

  it('should replace the caption of a markdown link and keep the rest as written', () => {
    expect(replace('[Old](a.md)')).toBe('[New](a.md)');
    expect(replace('![Old](<a b.md> "Hover")')).toBe('![New](<a b.md> "Hover")');
    expect(replace('[Old](a%20b.md#Heading)')).toBe('[New](a%20b.md#Heading)');
  });

  it('should compare a markdown caption unescaped and write it escaped', () => {
    expect(replace(String.raw`[\*Old\*](a.md)`, '*Old*', '[New]')).toBe(String.raw`[\[New\]](a.md)`);
  });

  it('should replace the alias of a wikilink and keep the rest as written', () => {
    expect(replace('[[a|Old]]')).toBe('[[a|New]]');
    expect(replace('![[folder/a#Heading|Old]]')).toBe('![[folder/a#Heading|New]]');
  });

  it('should make a wikilink bare when the new caption equals its link text', () => {
    expect(replace('[[a|Old]]', 'Old', 'a')).toBe('[[a]]');
    expect(replace('![[a|Old]]', 'Old', 'a')).toBe('![[a]]');
  });

  it('should leave a wikilink whose alias cannot carry the new caption', () => {
    expect(replace('[[a|Old]]', 'Old', 'x ]] y')).toBeNull();
    expect(replace('[[a|Old]]', 'Old', 'x\ny')).toBeNull();
  });

  it('should leave a link whose caption differs or that has none', () => {
    expect(replace('[Other](a.md)')).toBeNull();
    expect(replace('[](a.md)')).toBeNull();
    expect(replace('[[a|Other]]')).toBeNull();
    expect(replace('[[Old]]')).toBeNull();
  });

  it('should leave an external link and text that is not one whole link', () => {
    expect(replace('[Old](https://example.com)')).toBeNull();
    expect(replace('plain text')).toBeNull();
    expect(replace('[[a|Old]] tail')).toBeNull();
  });
});
