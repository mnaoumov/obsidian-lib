// Percent-encoded fixture bytes are not words.
// cspell:ignoreRegExp /%[0-9A-F]{2}/g

import type { InternalPlugins } from '@obsidian-typings/obsidian-public-latest';
import type {
  App as AppOriginal,
  Pos,
  Reference,
  ReferenceLinkCache,
  TFile as TFileOriginal
} from 'obsidian';

import { CallbackDisposable } from '@mnaoumov/typescript-lib/disposable';
import { noop } from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import {
  assertNonNullable,
  ensureNonNullable
} from '@mnaoumov/typescript-lib/type-guards';
import { resolveValue } from '@mnaoumov/typescript-lib/value-provider';
import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import {
  App,
  TFile
} from 'obsidian-test-mocks/obsidian';
// @vitest-environment jsdom
import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { FileChange } from './file-change.ts';
import type {
  BacklinkConversionParams,
  ConvertLinkParams,
  GenerateMarkdownLinkParams,
  UpdateLinkParams,
  UpdateReferencesInContentParams,
  UpdateReferencesInFileParams
} from './link.ts';
import type { CachedMetadataEx } from './metadata-cache.ts';
import type {
  CanvasReference,
  OffsetRange
} from './reference.ts';
import type { ResourceLockComponent } from './resource-lock.ts';

import { GenerateMarkdownLinkDefaultParamsComponent } from './components/generate-markdown-link-default-params-component.ts';
import {
  applyContentChanges,
  applyFileChanges
} from './file-change.ts';
import {
  buildBacklinksSnapshot,
  convertLink,
  editBacklinks,
  editBacklinksSnapshot,
  editReferences,
  editReferencesInContent,
  extractReferenceFile,
  generateMarkdownLink,
  generateRawMarkdownLink,
  hasAngleBrackets,
  hasEmbedSyntax,
  hasLeadingDot,
  hasLeadingSlash,
  hasWikilinkSyntax,
  LinkPathFormat,
  LinkSyntax,
  shouldResetAlias,
  splitSubpath,
  updateFileUrlLinksInContent,
  updateFileUrlLinksInFile,
  updateLink,
  updateReferencesInContent,
  updateReferencesInFile
} from './link.ts';
import {
  CachedMetadataExFeature,
  getBacklinksForFileSafe,
  getCacheSafe,
  parseMetadata,
  registerFiles
} from './metadata-cache.ts';
import {
  parseFrontmatterLinks,
  parseLinks,
  toParseLinkReference
} from './parse-link.ts';

vi.mock('./metadata-cache.ts', async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...(original as object),
    getBacklinksForFileSafe: vi.fn(),
    getCacheSafe: vi.fn(),
    parseMetadata: vi.fn(),
    registerFiles: vi.fn()
  };
});

vi.mock('./file-change.ts', async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...(original as object),
    applyContentChanges: vi.fn(),
    applyFileChanges: vi.fn()
  };
});

const resourceLockComponent = strictProxy<ResourceLockComponent>({
  lockForPath: () => ({ dispose: noop, [Symbol.dispose]: noop })
});

describe('splitSubpath', () => {
  describe('should return the full link as linkPath when there is no subpath', () => {
    const result = splitSubpath('folder/note');

    it('should set linkPath to the full link', () => {
      expect(result.linkPath).toBe('folder/note');
    });

    it('should set subpath to empty string', () => {
      expect(result.subpath).toBe('');
    });
  });

  describe('should split a link with a heading subpath', () => {
    const result = splitSubpath('note#heading');

    it('should set linkPath to "note"', () => {
      expect(result.linkPath).toBe('note');
    });

    it('should set subpath to "#heading"', () => {
      expect(result.subpath).toBe('#heading');
    });
  });

  describe('should split a link with a nested heading subpath', () => {
    const result = splitSubpath('folder/note#heading#subheading');

    it('should set linkPath to "folder/note"', () => {
      expect(result.linkPath).toBe('folder/note');
    });

    it('should set subpath to "#heading#subheading"', () => {
      expect(result.subpath).toBe('#heading#subheading');
    });
  });

  describe('should handle an empty link', () => {
    const result = splitSubpath('');

    it('should set linkPath to empty string', () => {
      expect(result.linkPath).toBe('');
    });

    it('should set subpath to empty string', () => {
      expect(result.subpath).toBe('');
    });
  });

  describe('should handle a subpath-only link', () => {
    const result = splitSubpath('#heading');

    it('should set linkPath to empty string', () => {
      expect(result.linkPath).toBe('');
    });

    it('should set subpath to "#heading"', () => {
      expect(result.subpath).toBe('#heading');
    });
  });

  describe('should handle a link with a block reference subpath', () => {
    const result = splitSubpath('note#^block-id');

    it('should set linkPath to "note"', () => {
      expect(result.linkPath).toBe('note');
    });

    it('should set subpath to "#^block-id"', () => {
      expect(result.subpath).toBe('#^block-id');
    });
  });
});

describe('generateRawMarkdownLink', () => {
  describe('wikilinks', () => {
    it('should generate a simple wikilink', () => {
      const result = generateRawMarkdownLink({
        isWikilink: true,
        url: 'My Note'
      });
      expect(result).toBe('[[My Note]]');
    });

    it('should generate a wikilink with an alias', () => {
      const result = generateRawMarkdownLink({
        alias: 'display text',
        isWikilink: true,
        url: 'My Note'
      });
      expect(result).toBe('[[My Note|display text]]');
    });

    it('should generate an embed wikilink', () => {
      const result = generateRawMarkdownLink({
        isEmbed: true,
        isWikilink: true,
        url: 'image.png'
      });
      expect(result).toBe('![[image.png]]');
    });

    it('should generate an embed wikilink with an alias', () => {
      const result = generateRawMarkdownLink({
        alias: 'my image',
        isEmbed: true,
        isWikilink: true,
        url: 'image.png'
      });
      expect(result).toBe('![[image.png|my image]]');
    });

    it('should generate a wikilink with a subpath', () => {
      const result = generateRawMarkdownLink({
        isWikilink: true,
        url: 'Note#Heading'
      });
      expect(result).toBe('[[Note#Heading]]');
    });

    it('should not include alias part when alias is undefined', () => {
      const result = generateRawMarkdownLink({
        isWikilink: true,
        url: 'Note'
      });
      expect(result).not.toContain('|');
    });
  });

  describe('markdown links', () => {
    it('should generate a simple markdown link', () => {
      const result = generateRawMarkdownLink({
        alias: 'display',
        isWikilink: false,
        url: 'path/to/note.md'
      });
      expect(result).toBe('[display](path/to/note.md)');
    });

    it('should generate a markdown link with an empty alias', () => {
      const result = generateRawMarkdownLink({
        alias: '',
        isWikilink: false,
        url: 'note.md'
      });
      expect(result).toBe('[](note.md)');
    });

    it('should generate an embed markdown link', () => {
      const result = generateRawMarkdownLink({
        alias: '',
        isEmbed: true,
        isWikilink: false,
        url: 'image.png'
      });
      expect(result).toBe('![](image.png)');
    });

    it('should encode spaces in the URL', () => {
      const result = generateRawMarkdownLink({
        alias: 'link',
        isWikilink: false,
        url: 'path with spaces.md'
      });
      expect(result).toBe('[link](path%20with%20spaces.md)');
    });

    it('should use angle brackets when shouldUseAngleBrackets is true', () => {
      const result = generateRawMarkdownLink({
        alias: 'link',
        isWikilink: false,
        shouldUseAngleBrackets: true,
        url: 'path with spaces.md'
      });
      expect(result).toBe('[link](<path with spaces.md>)');
    });

    it.each([
      { encoded: '#Angle %3Cnote%3E in a heading', url: '#Angle <note> in a heading' },
      { encoded: '#Code `%3Cnote%3E` in a heading', url: '#Code `<note>` in a heading' },
      { encoded: '#Only %3C', url: '#Only <' },
      { encoded: '#Only %3E', url: '#Only >' },
      { encoded: 'note%5C.md', url: String.raw`note\.md` },
      { encoded: 'note%5C%3E.md', url: String.raw`note\>.md` },
      { encoded: 'line%0Abreak%0D%0A.md', url: 'line\nbreak\r\n.md' },
      { encoded: '#Already%20%3Cencoded%3E', url: '#Already%20%3Cencoded%3E' },
      { encoded: 'ordinary space (and parentheses).md', url: 'ordinary space (and parentheses).md' }
    ])('should preserve the destination in angle brackets: $url', ({ encoded, url }) => {
      const result = generateRawMarkdownLink({ alias: 'link', isWikilink: false, shouldUseAngleBrackets: true, url });
      expect(result).toBe(`[link](<${encoded}>)`);
      expect(generateRawMarkdownLink({ alias: 'link', isWikilink: false, shouldUseAngleBrackets: true, url: encoded })).toBe(result);
    });

    it.each([
      { encoded: String.raw`./x%20\(a.md`, url: './x (a.md' },
      { encoded: String.raw`./x%20b\).md`, url: './x b).md' },
      { encoded: './x%20(c).md', url: './x (c).md' },
      { encoded: String.raw`./x%20\)\(.md`, url: './x )(.md' },
      { encoded: String.raw`./a\(b(c)d.md`, url: './a(b(c)d.md' },
      { encoded: String.raw`./a(b)c\).md`, url: './a(b)c).md' }
    ])('should escape only the unbalanced parentheses of $url and round-trip through parseLinks', ({ encoded, url }) => {
      const result = generateRawMarkdownLink({ alias: 'link', isWikilink: false, url });
      expect(result).toBe(`[link](${encoded})`);
      const parsed = parseLinks(result);
      expect(parsed).toHaveLength(1);
      expect(parsed[0]?.raw).toBe(result);
      expect(parsed[0]?.url).toBe(url);
      expect(generateRawMarkdownLink({ alias: 'link', isWikilink: false, url: parsed[0]?.url ?? '' })).toBe(result);
    });

    it('should preserve literal angle brackets in wikilinks', () => {
      expect(generateRawMarkdownLink({ isWikilink: true, shouldUseAngleBrackets: true, url: '#Angle <note>' })).toBe('[[#Angle <note>]]');
    });

    it('should escape alias when shouldEscapeAlias is true', () => {
      const result = generateRawMarkdownLink({
        alias: '**bold**',
        isWikilink: false,
        shouldEscapeAlias: true,
        url: 'note.md'
      });
      expect(result).toBe(String.raw`[\*\*bold\*\*](note.md)`);
    });

    it('should not escape alias when shouldEscapeAlias is false', () => {
      const result = generateRawMarkdownLink({
        alias: '**bold**',
        isWikilink: false,
        shouldEscapeAlias: false,
        url: 'note.md'
      });
      expect(result).toBe('[**bold**](note.md)');
    });

    it('should include title when provided', () => {
      const result = generateRawMarkdownLink({
        alias: 'link',
        isWikilink: false,
        title: 'hover text',
        url: 'note.md'
      });
      expect(result).toBe('[link](note.md "hover text")');
    });

    it('should handle embed markdown link with alias', () => {
      const result = generateRawMarkdownLink({
        alias: 'my image',
        isEmbed: true,
        isWikilink: false,
        url: 'image.png'
      });
      expect(result).toBe('![my image](image.png)');
    });

    it('should default alias to empty string for markdown links', () => {
      const result = generateRawMarkdownLink({
        isWikilink: false,
        url: 'note.md'
      });
      expect(result).toBe('[](note.md)');
    });
  });
});

describe('hasWikilinkSyntax', () => {
  it.each([
    { description: 'a wikilink', expected: true, input: '[[note]]' },
    { description: 'an embed wikilink', expected: true, input: '![[note]]' },
    { description: 'a wikilink with alias', expected: true, input: '[[note|alias]]' },
    { description: 'a markdown link', expected: false, input: '[alias](note.md)' },
    { description: 'an embed markdown link', expected: false, input: '![alt](image.png)' },
    { description: 'plain text', expected: false, input: 'just text' }
  ])('should return $expected for $description', ({ expected, input }) => {
    expect(hasWikilinkSyntax(input)).toBe(expected);
  });
});

describe('hasEmbedSyntax', () => {
  it.each([
    { description: 'an embed wikilink', expected: true, input: '![[image.png]]' },
    { description: 'an embed markdown link', expected: true, input: '![alt](image.png)' },
    { description: 'a non-embed wikilink', expected: false, input: '[[note]]' },
    { description: 'a non-embed markdown link', expected: false, input: '[alias](note.md)' },
    { description: 'plain text', expected: false, input: 'just text' }
  ])('should return $expected for $description', ({ expected, input }) => {
    expect(hasEmbedSyntax(input)).toBe(expected);
  });
});

describe('hasAngleBrackets', () => {
  it.each([
    { description: 'a markdown link with angle brackets', expected: true, input: '[link](<path with spaces.md>)' },
    { description: 'an embed with angle brackets', expected: true, input: '![alt](<image file.png>)' },
    { description: 'a markdown link without angle brackets', expected: false, input: '[link](path.md)' },
    { description: 'a wikilink', expected: false, input: '[[note]]' },
    { description: 'plain text', expected: false, input: 'just text' }
  ])('should return $expected for $description', ({ expected, input }) => {
    expect(hasAngleBrackets(input)).toBe(expected);
  });
});

describe('hasLeadingDot', () => {
  it.each([
    { description: 'a wikilink with a leading dot', expected: true, input: '[[./note]]' },
    { description: 'a markdown link with a leading dot', expected: true, input: '[link](./note.md)' },
    { description: 'an embed with a leading dot', expected: true, input: '![[./image.png]]' },
    { description: 'an angle bracket link with leading dot', expected: true, input: '[link](<./path with spaces.md>)' },
    { description: 'an absolute path', expected: false, input: '[[note]]' },
    { description: 'plain text', expected: false, input: 'just text' }
  ])('should return $expected for $description', ({ expected, input }) => {
    expect(hasLeadingDot(input)).toBe(expected);
  });
});

describe('hasLeadingSlash', () => {
  it.each([
    { description: 'a wikilink with a leading slash', expected: true, input: '[[/note]]' },
    { description: 'a markdown link with a leading slash', expected: true, input: '[link](/note.md)' },
    { description: 'an embed with a leading slash', expected: true, input: '![[/image.png]]' },
    { description: 'an angle bracket link with leading slash', expected: true, input: '[link](</path to note.md>)' },
    { description: 'a relative path', expected: false, input: '[[note]]' },
    { description: 'plain text', expected: false, input: 'just text' }
  ])('should return $expected for $description', ({ expected, input }) => {
    expect(hasLeadingSlash(input)).toBe(expected);
  });
});

describe('generateRawMarkdownLink (additional edge cases)', () => {
  describe('should generate a wikilink with isEmbed false explicitly', () => {
    const result = generateRawMarkdownLink({
      isEmbed: false,
      isWikilink: true,
      url: 'Note'
    });

    it('should generate the correct wikilink', () => {
      expect(result).toBe('[[Note]]');
    });

    it('should not contain embed prefix', () => {
      expect(result).not.toContain('!');
    });
  });

  describe('should generate a markdown link with isEmbed false explicitly', () => {
    const result = generateRawMarkdownLink({
      alias: 'link',
      isEmbed: false,
      isWikilink: false,
      url: 'note.md'
    });

    it('should generate the correct markdown link', () => {
      expect(result).toBe('[link](note.md)');
    });

    it('should not contain embed prefix', () => {
      expect(result).not.toContain('!');
    });
  });

  it('should generate a markdown link with both title and angle brackets', () => {
    const result = generateRawMarkdownLink({
      alias: 'link',
      isWikilink: false,
      shouldUseAngleBrackets: true,
      title: 'hover',
      url: 'path with spaces.md'
    });
    expect(result).toBe('[link](<path with spaces.md> "hover")');
  });

  it('should generate a markdown link with title and escaped alias', () => {
    const result = generateRawMarkdownLink({
      alias: '**bold**',
      isWikilink: false,
      shouldEscapeAlias: true,
      title: 'hover text',
      url: 'note.md'
    });
    expect(result).toBe(String.raw`[\*\*bold\*\*](note.md "hover text")`);
  });

  it('should generate an embed markdown link with title', () => {
    const result = generateRawMarkdownLink({
      alias: 'img',
      isEmbed: true,
      isWikilink: false,
      title: 'image title',
      url: 'image.png'
    });
    expect(result).toBe('![img](image.png "image title")');
  });

  it('should handle a wikilink with empty string alias (no alias part)', () => {
    const result = generateRawMarkdownLink({
      alias: '',
      isWikilink: true,
      url: 'Note'
    });
    expect(result).toBe('[[Note]]');
  });
});

describe('splitSubpath (additional edge cases)', () => {
  describe('should handle a link with multiple hash symbols in subpath', () => {
    const result = splitSubpath('note#a#b#c');

    it('should set linkPath to "note"', () => {
      expect(result.linkPath).toBe('note');
    });

    it('should set subpath to "#a#b#c"', () => {
      expect(result.subpath).toBe('#a#b#c');
    });
  });

  describe('should handle a link with a trailing hash', () => {
    const result = splitSubpath('note#');

    it('should set linkPath to "note"', () => {
      expect(result.linkPath).toBe('note');
    });

    it('should set subpath to "#"', () => {
      expect(result.subpath).toBe('#');
    });
  });

  describe('should handle only a hash character', () => {
    const result = splitSubpath('#');

    it('should set linkPath to empty string', () => {
      expect(result.linkPath).toBe('');
    });

    it('should set subpath to "#"', () => {
      expect(result.subpath).toBe('#');
    });
  });

  describe('should handle deeply nested folder paths without subpath', () => {
    const result = splitSubpath('a/b/c/d/note');

    it('should set linkPath to the full path', () => {
      expect(result.linkPath).toBe('a/b/c/d/note');
    });

    it('should set subpath to empty string', () => {
      expect(result.subpath).toBe('');
    });
  });
});

/**
 * A cache of two real `file://` markdown links, plus the range that contains the second one and nothing
 * else — the fixture the `file://` wrapper-forwarding cases are built on.
 */
interface FileUrlLinkCaseFixture {
  readonly cache: CachedMetadataEx;
  readonly secondLinkRange: OffsetRange;
}

/**
 * The subset of {@link UpdateReferencesInFileParams} that shapes the emitted link, as opposed to naming what is linked.
 */
type ShapingParams = Pick<
  UpdateReferencesInFileParams,
  | 'isEmptyEmbedAliasAllowed'
  | 'linkPathFormat'
  | 'shouldEscapeAlias'
  | 'shouldIncludeAttachmentExtensionToEmbedAlias'
  | 'shouldUseAngleBrackets'
  | 'shouldUseLeadingDotForRelativePaths'
  | 'shouldUseLeadingSlashForAbsolutePaths'
>;

/**
 * One shaping param, and the smallest link that makes it observable.
 *
 * Each case is asserted at every hop of the bulk update path, in BOTH directions: passing
 * {@link ShapingParamsCase.shapingParams} must reach the emitted link, and omitting them must reproduce today's
 * output — the half that proves the forward keeps an absent value absent, so the `originalLink` inference in
 * `getLinkConfig` and a registered {@link GenerateMarkdownLinkDefaultParamsComponent} default still win.
 */
interface ShapingParamsCase {
  /**
   * The shaping params every variant of the case passes, on top of the hop's own required params.
   */
  readonly baseParams: ShapingParams;

  /**
   * The link as emitted when {@link ShapingParamsCase.shapingParams} are passed.
   */
  readonly expectedForced: string;

  /**
   * The link as emitted when {@link ShapingParamsCase.shapingParams} are omitted.
   */
  readonly expectedOmitted: string;

  /**
   * The display text of the reference to convert.
   */
  readonly linkDisplayText: string;

  /**
   * The link path of the reference to convert.
   */
  readonly linkPath: string;

  /**
   * The original text of the reference to convert.
   */
  readonly originalLink: string;

  /**
   * The shaping params under test.
   */
  readonly shapingParams: ShapingParams;

  /**
   * The path of the note containing the reference.
   */
  readonly sourcePath: string;

  /**
   * The path the reference resolves to.
   */
  readonly targetPath: string;

  /**
   * The name of the shaping param under test, used as the test title.
   */
  readonly title: string;
}

const SHAPING_PARAMS_CASES: ShapingParamsCase[] = [
  {
    baseParams: { linkPathFormat: LinkPathFormat.RelativePathToTheSource },
    expectedForced: '[[./folder/same]]',
    expectedOmitted: '[[folder/same]]',
    linkDisplayText: 'same',
    linkPath: 'same',
    originalLink: '[[same]]',
    shapingParams: { shouldUseLeadingDotForRelativePaths: true },
    sourcePath: 'note.md',
    targetPath: 'folder/same.md',
    title: 'shouldUseLeadingDotForRelativePaths'
  },
  {
    baseParams: { linkPathFormat: LinkPathFormat.AbsolutePathInVault },
    expectedForced: '[[/folder/same]]',
    expectedOmitted: '[[folder/same]]',
    linkDisplayText: 'same',
    linkPath: 'same',
    originalLink: '[[same]]',
    shapingParams: { shouldUseLeadingSlashForAbsolutePaths: true },
    sourcePath: 'note.md',
    targetPath: 'folder/same.md',
    title: 'shouldUseLeadingSlashForAbsolutePaths'
  },
  {
    baseParams: {},
    expectedForced: '[a](<a b.md>)',
    expectedOmitted: '[a](a%20b.md)',
    linkDisplayText: 'a',
    linkPath: 'a b.md',
    originalLink: '[a](a%20b.md)',
    shapingParams: { shouldUseAngleBrackets: true },
    sourcePath: 'note.md',
    targetPath: 'a b.md',
    title: 'shouldUseAngleBrackets'
  },
  {
    baseParams: {},
    expectedForced: '![image](image.png)',
    expectedOmitted: '![](image.png)',
    linkDisplayText: '',
    linkPath: 'image.png',
    originalLink: '![](image.png)',
    shapingParams: { isEmptyEmbedAliasAllowed: false },
    sourcePath: 'note.md',
    targetPath: 'image.png',
    title: 'isEmptyEmbedAliasAllowed'
  },
  {
    baseParams: { isEmptyEmbedAliasAllowed: false },
    expectedForced: '![image.png](image.png)',
    expectedOmitted: '![image](image.png)',
    linkDisplayText: '',
    linkPath: 'image.png',
    originalLink: '![](image.png)',
    shapingParams: { shouldIncludeAttachmentExtensionToEmbedAlias: true },
    sourcePath: 'note.md',
    targetPath: 'image.png',
    title: 'shouldIncludeAttachmentExtensionToEmbedAlias'
  },
  {
    baseParams: {},
    expectedForced: String.raw`[\*\*a\*\*](target.md)`,
    expectedOmitted: '[**a**](target.md)',
    linkDisplayText: '**a**',
    linkPath: 'target.md',
    originalLink: '[**a**](target.md)',
    shapingParams: { shouldEscapeAlias: true },
    sourcePath: 'note.md',
    targetPath: 'target.md',
    title: 'shouldEscapeAlias'
  }
];

interface CanvasFileNodeReferenceEx extends CanvasReference {
  readonly endOffset?: undefined;
  readonly startOffset?: undefined;
}

function createShapingParamsCaseLink(shapingParamsCase: ShapingParamsCase): Reference {
  const { originalLink } = shapingParamsCase;
  return castTo<Reference>({
    displayText: shapingParamsCase.linkDisplayText,
    link: shapingParamsCase.linkPath,
    original: originalLink,
    position: {
      end: { col: originalLink.length, line: 0, offset: originalLink.length },
      start: { col: 0, line: 0, offset: 0 }
    }
  });
}

describe('app-dependent functions', () => {
  let app: AppOriginal;

  beforeEach(() => {
    vi.clearAllMocks();

    app = (
      App.createConfigured__({
        files: {
          // The space is load-bearing: it is what makes `shouldUseAngleBrackets` observable.
          'a b.md': '# A B',
          'folder/other.md': '# Other',
          'folder/same.md': '# Same',
          'image.png': '',
          'note.md': '# Note\n[[target]]',
          'target.md': '# Target'
        }
      })
    ).asOriginalType__();

    app.vault.getConfig = vi.fn((key: string) => {
      if (key === 'useMarkdownLinks') {
        return false;
      }
      return key === 'newLinkFormat' ? 'shortest' : undefined;
    });

    // eslint-disable-next-line unicorn/name-replacements -- The member belongs to a dependency and cannot be renamed here.
    app.metadataCache.getLinkpathDest = vi.fn((linkpath: string) => {
      const allFiles = app.vault.getAllLoadedFiles();
      return allFiles.filter((f): f is TFileOriginal => f instanceof TFile && (f.basename === linkpath || f.name === linkpath));
    });

    app.internalPlugins = strictProxy<InternalPlugins>({
      getEnabledPluginById: castTo<InternalPlugins['getEnabledPluginById']>(vi.fn(() => ({})))
    });

    vi.mocked(registerFiles).mockReturnValue(new CallbackDisposable({ callback: noop }));
    vi.mocked(getCacheSafe).mockResolvedValue(null);
    vi.mocked(parseMetadata).mockResolvedValue(castTo<CachedMetadataEx>({}));
    vi.mocked(getBacklinksForFileSafe).mockResolvedValue(strictProxy<Awaited<ReturnType<typeof getBacklinksForFileSafe>>>({
      get: () => null,
      keys: () => []
    }));
    vi.mocked(applyContentChanges).mockImplementation(
      async ({ changesProvider, content }) => {
        if (typeof changesProvider === 'function') {
          await (changesProvider as () => Promise<unknown>)();
        }
        return content;
      }
    );
    vi.mocked(applyFileChanges).mockResolvedValue(undefined);
  });

  describe('extractReferenceFile', () => {
    it('should return the file when found by getFirstLinkpathDest', () => {
      const reference = { link: 'target', original: '[[target]]' } as Reference;
      const result = extractReferenceFile({ app, reference, sourcePathOrFile: 'note.md' });
      assertNonNullable(result);
      expect(result.path).toBe('target.md');
    });

    it('should return null when file not found and shouldAllowNonExistingFile is false', () => {
      const reference = { link: 'nonexistent', original: '[[nonexistent]]' } as Reference;
      const result = extractReferenceFile({ app, reference, sourcePathOrFile: 'note.md' });
      expect(result).toBeNull();
    });

    it('should return file for absolute path when shouldAllowNonExistingFile is true', () => {
      const reference = { link: '/target.md', original: '[[/target.md]]' } as Reference;
      // eslint-disable-next-line unicorn/name-replacements -- The member belongs to a dependency and cannot be renamed here.
      app.metadataCache.getFirstLinkpathDest = (): null | TFileOriginal => null;
      const result = extractReferenceFile({ app, reference, shouldAllowNonExistingFile: true, sourcePathOrFile: 'note.md' });
      assertNonNullable(result);
      expect(result.path).toBe('target.md');
    });

    it('should return file for relative path when shouldAllowNonExistingFile is true', () => {
      const reference = { link: 'other.md', original: '[[other.md]]' } as Reference;
      // eslint-disable-next-line unicorn/name-replacements -- The member belongs to a dependency and cannot be renamed here.
      app.metadataCache.getFirstLinkpathDest = (): null | TFileOriginal => null;
      const result = extractReferenceFile({ app, reference, shouldAllowNonExistingFile: true, sourcePathOrFile: 'folder/source.md' });
      assertNonNullable(result);
      expect(result.path).toBe('folder/other.md');
    });

    it('should return null when relative path goes outside vault', () => {
      const reference = { link: '../../outside', original: '[[../../outside]]' } as Reference;
      // eslint-disable-next-line unicorn/name-replacements -- The member belongs to a dependency and cannot be renamed here.
      app.metadataCache.getFirstLinkpathDest = (): null | TFileOriginal => null;
      const result = extractReferenceFile({ app, reference, shouldAllowNonExistingFile: true, sourcePathOrFile: 'note.md' });
      expect(result).toBeNull();
    });
  });

  describe('generateMarkdownLink', () => {
    it('should generate a wikilink with shortest path format', () => {
      const result = generateMarkdownLink({
        app,
        linkSyntax: LinkSyntax.Wikilink,
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'target.md'
      });
      expect(result).toBe('[[target]]');
    });

    it('should generate a wikilink with alias', () => {
      const result = generateMarkdownLink({
        alias: 'my alias',
        app,
        linkSyntax: LinkSyntax.Wikilink,
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'target.md'
      });
      expect(result).toBe('[[target|my alias]]');
    });

    it('should generate a wikilink where alias matches link text (case-insensitive)', () => {
      const result = generateMarkdownLink({
        alias: 'Target',
        app,
        linkSyntax: LinkSyntax.Wikilink,
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'target.md'
      });
      expect(result).toBe('[[Target]]');
    });

    it('should generate a markdown link', () => {
      const result = generateMarkdownLink({
        alias: 'display',
        app,
        linkSyntax: LinkSyntax.Markdown,
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'target.md'
      });
      expect(result).toBe('[display](target.md)');
    });

    it('should auto-set basename alias for markdown link to markdown file with no alias', () => {
      const result = generateMarkdownLink({
        app,
        linkSyntax: LinkSyntax.Markdown,
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'target.md'
      });
      expect(result).toContain('[target]');
    });

    it('should auto-set name alias for markdown link to non-markdown file when isEmptyEmbedAliasAllowed is false', () => {
      const result = generateMarkdownLink({
        app,
        isEmptyEmbedAliasAllowed: false,
        linkSyntax: LinkSyntax.Markdown,
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'image.png'
      });
      expect(result).toContain('[image]');
    });

    it('should include attachment extension when shouldIncludeAttachmentExtensionToEmbedAlias is true', () => {
      const result = generateMarkdownLink({
        app,
        isEmptyEmbedAliasAllowed: false,
        linkSyntax: LinkSyntax.Markdown,
        shouldIncludeAttachmentExtensionToEmbedAlias: true,
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'image.png'
      });
      expect(result).toContain('[image.png]');
    });

    it('should generate absolute path with leading slash', () => {
      const result = generateMarkdownLink({
        app,
        linkPathFormat: LinkPathFormat.AbsolutePathInVault,
        linkSyntax: LinkSyntax.Wikilink,
        shouldUseLeadingSlashForAbsolutePaths: true,
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'target.md'
      });
      expect(result).toBe('[[/target]]');
    });

    it('should generate relative path with leading dot', () => {
      const result = generateMarkdownLink({
        app,
        linkPathFormat: LinkPathFormat.RelativePathToTheSource,
        linkSyntax: LinkSyntax.Wikilink,
        shouldUseLeadingDotForRelativePaths: true,
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'folder/other.md'
      });
      expect(result).toContain('./');
    });

    it('should use full path when multiple files match shortest name', () => {
      // eslint-disable-next-line unicorn/name-replacements -- The member belongs to a dependency and cannot be renamed here.
      app.metadataCache.getLinkpathDest = vi.fn(() => [
        ensureNonNullable(app.vault.getFileByPath('folder/other.md')),
        ensureNonNullable(app.vault.getFileByPath('folder/same.md'))
      ]);
      const result = generateMarkdownLink({
        app,
        linkPathFormat: LinkPathFormat.ShortestPathWhenPossible,
        linkSyntax: LinkSyntax.Wikilink,
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'folder/other.md'
      });
      expect(result).toBe('[[folder/other]]');
    });

    it('should generate self-referential link with subpath only', () => {
      const result = generateMarkdownLink({
        app,
        linkSyntax: LinkSyntax.Wikilink,
        sourcePathOrFile: 'target.md',
        subpath: '#heading',
        targetPathOrFile: 'target.md'
      });
      expect(result).toBe('[[#heading]]');
    });

    it('should handle source path as root /', () => {
      const result = generateMarkdownLink({
        app,
        linkSyntax: LinkSyntax.Wikilink,
        sourcePathOrFile: '/',
        targetPathOrFile: 'target.md'
      });
      expect(result).toContain('target');
    });

    it('should use ObsidianSettingsDefault link syntax (wikilinks)', () => {
      const result = generateMarkdownLink({
        app,
        linkSyntax: LinkSyntax.ObsidianSettingsDefault,
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'target.md'
      });
      expect(result).toBe('[[target]]');
    });

    it('should use ObsidianSettingsDefault link syntax (markdown)', () => {
      app.vault.getConfig = vi.fn((key: string) => {
        if (key === 'useMarkdownLinks') {
          return true;
        }
        return key === 'newLinkFormat' ? 'shortest' : undefined;
      });
      const result = generateMarkdownLink({
        app,
        linkSyntax: LinkSyntax.ObsidianSettingsDefault,
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'target.md'
      });
      expect(result).toContain('[target]');
    });

    it('should use PreserveExisting link syntax with wikilink originalLink', () => {
      const result = generateMarkdownLink({
        app,
        linkSyntax: LinkSyntax.PreserveExisting,
        originalLink: '[[old]]',
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'target.md'
      });
      expect(result).toBe('[[target]]');
    });

    it('should use PreserveExisting link syntax with markdown originalLink', () => {
      const result = generateMarkdownLink({
        app,
        linkSyntax: LinkSyntax.PreserveExisting,
        originalLink: '[old](old.md)',
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'target.md'
      });
      expect(result).toContain('(target.md)');
    });

    it('should use PreserveExisting without originalLink (falls back to settings)', () => {
      const result = generateMarkdownLink({
        app,
        linkSyntax: LinkSyntax.PreserveExisting,
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'target.md'
      });
      expect(result).toBe('[[target]]');
    });

    it('should infer isEmbed from originalLink', () => {
      const result = generateMarkdownLink({
        app,
        linkSyntax: LinkSyntax.Wikilink,
        originalLink: '![[old]]',
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'target.md'
      });
      expect(result).toBe('![[target]]');
    });

    it('should infer angle brackets from originalLink', () => {
      const result = generateMarkdownLink({
        app,
        linkSyntax: LinkSyntax.Markdown,
        originalLink: '[old](<old file.md>)',
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'target.md'
      });
      expect(result).toContain('<target.md>');
    });

    it('should infer leading dot from originalLink', () => {
      const result = generateMarkdownLink({
        app,
        linkPathFormat: LinkPathFormat.RelativePathToTheSource,
        linkSyntax: LinkSyntax.Wikilink,
        originalLink: '[[./old]]',
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'folder/other.md'
      });
      expect(result).toContain('./');
    });

    it('should infer leading slash from originalLink', () => {
      const result = generateMarkdownLink({
        app,
        linkPathFormat: LinkPathFormat.AbsolutePathInVault,
        linkSyntax: LinkSyntax.Wikilink,
        originalLink: '[[/old]]',
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'target.md'
      });
      expect(result).toContain('/target');
    });

    it('should use ObsidianSettingsDefault link path format with absolute format', () => {
      app.vault.getConfig = vi.fn((key: string) => {
        return key === 'newLinkFormat' && 'absolute';
      });
      const result = generateMarkdownLink({
        app,
        linkPathFormat: LinkPathFormat.ObsidianSettingsDefault,
        linkSyntax: LinkSyntax.Wikilink,
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'target.md'
      });
      expect(result).toBe('[[target]]');
    });

    it('should use ObsidianSettingsDefault link path format with relative format', () => {
      app.vault.getConfig = vi.fn((key: string) => {
        return key === 'newLinkFormat' && 'relative';
      });
      const result = generateMarkdownLink({
        app,
        linkPathFormat: LinkPathFormat.ObsidianSettingsDefault,
        linkSyntax: LinkSyntax.Wikilink,
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'folder/other.md'
      });
      expect(result).toContain('other');
    });

    it('should throw for invalid link syntax', () => {
      expect(() =>
        generateMarkdownLink({
          app,
          linkSyntax: castTo<LinkSyntax>('Invalid'),
          sourcePathOrFile: 'note.md',
          targetPathOrFile: 'target.md'
        })
      ).toThrow('Unhandled value: Invalid');
    });

    it('should throw for invalid link path format', () => {
      expect(() =>
        generateMarkdownLink({
          app,
          linkPathFormat: castTo<LinkPathFormat>('Invalid'),
          linkSyntax: LinkSyntax.Wikilink,
          sourcePathOrFile: 'note.md',
          targetPathOrFile: 'target.md'
        })
      ).toThrow('Unhandled value: Invalid');
    });

    it('should throw for invalid ObsidianSettingsDefault new link format', () => {
      app.vault.getConfig = vi.fn((key: string) => {
        return key === 'newLinkFormat' && 'invalid-format';
      });
      expect(() =>
        generateMarkdownLink({
          app,
          linkPathFormat: LinkPathFormat.ObsidianSettingsDefault,
          linkSyntax: LinkSyntax.Wikilink,
          sourcePathOrFile: 'note.md',
          targetPathOrFile: 'target.md'
        })
      ).toThrow('Unhandled value: invalid-format');
    });

    it('should not allow single subpath when isSingleSubpathAllowed is false', () => {
      const result = generateMarkdownLink({
        app,
        isSingleSubpathAllowed: false,
        linkSyntax: LinkSyntax.Wikilink,
        sourcePathOrFile: 'target.md',
        subpath: '#heading',
        targetPathOrFile: 'target.md'
      });
      expect(result).toContain('target');
      expect(result).toContain('#heading');
    });

    it('should handle isNonExistingFileAllowed for non-existing targets', () => {
      const result = generateMarkdownLink({
        app,
        isNonExistingFileAllowed: true,
        linkSyntax: LinkSyntax.Wikilink,
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'nonexistent.md'
      });
      expect(result).toContain('nonexistent');
    });
  });

  describe('shouldResetAlias', () => {
    it('should return false when isWikilink is false', () => {
      const shouldReset = shouldResetAlias({
        app,
        displayText: 'any',
        isWikilink: false,
        newSourcePathOrFile: 'note.md',
        oldTargetPath: 'target.md',
        targetPathOrFile: 'target.md'
      });
      expect(shouldReset).toBe(false);
    });

    it('should return true when displayText is undefined', () => {
      const shouldReset = shouldResetAlias({
        app,
        displayText: undefined,
        newSourcePathOrFile: 'note.md',
        oldTargetPath: 'target.md',
        targetPathOrFile: 'target.md'
      });
      expect(shouldReset).toBe(true);
    });

    it('should return true when displayText matches target path', () => {
      const shouldReset = shouldResetAlias({
        app,
        displayText: 'target.md',
        newSourcePathOrFile: 'note.md',
        oldTargetPath: 'target.md',
        targetPathOrFile: 'target.md'
      });
      expect(shouldReset).toBe(true);
    });

    it('should return true when displayText matches basename without extension', () => {
      const shouldReset = shouldResetAlias({
        app,
        displayText: 'target',
        newSourcePathOrFile: 'note.md',
        oldTargetPath: 'target.md',
        targetPathOrFile: 'target.md'
      });
      expect(shouldReset).toBe(true);
    });

    it('should return false when displayText does not match any alias', () => {
      const shouldReset = shouldResetAlias({
        app,
        displayText: 'completely-different-text',
        newSourcePathOrFile: 'note.md',
        oldTargetPath: 'target.md',
        targetPathOrFile: 'target.md'
      });
      expect(shouldReset).toBe(false);
    });

    it('should handle displayText with separator >', () => {
      const shouldReset = shouldResetAlias({
        app,
        displayText: 'target > extra',
        newSourcePathOrFile: 'note.md',
        oldTargetPath: 'target.md',
        targetPathOrFile: 'target.md'
      });
      expect(shouldReset).toBe(true);
    });

    it('should skip falsy pathOrFile in loop', () => {
      const shouldReset = shouldResetAlias({
        app,
        displayText: 'completely-different-text',
        newSourcePathOrFile: 'note.md',
        oldTargetPath: '',
        targetPathOrFile: 'target.md'
      });
      expect(shouldReset).toBe(false);
    });

    it('should use oldSourcePathOrFile when provided', () => {
      const shouldReset = shouldResetAlias({
        app,
        displayText: 'target',
        newSourcePathOrFile: 'folder/other.md',
        oldSourcePathOrFile: 'note.md',
        oldTargetPath: 'target.md',
        targetPathOrFile: 'target.md'
      });
      expect(shouldReset).toBe(true);
    });
  });

  describe('convertLink', () => {
    it('should return original when extractReferenceFile returns null', () => {
      const reference = {
        displayText: 'nonexistent',
        link: 'nonexistent',
        original: '[[nonexistent]]'
      } as Reference;
      const result = convertLink({
        app,
        newSourcePathOrFile: 'note.md',
        reference
      });
      expect(result).toBe('[[nonexistent]]');
    });

    it('should return updated link when file is found', () => {
      const reference = {
        displayText: 'target',
        link: 'target',
        original: '[[target]]'
      } as Reference;
      const result = convertLink({
        app,
        newSourcePathOrFile: 'note.md',
        reference
      });
      expect(result).toContain('target');
    });

    it('should forward linkPathFormat to the generated link', () => {
      const reference = {
        displayText: 'target',
        link: 'target',
        original: '[[target]]'
      } as Reference;
      const params: ConvertLinkParams = {
        app,
        newSourcePathOrFile: 'folder/other.md',
        reference
      };

      expect(convertLink(params)).toBe('[[target]]');
      expect(convertLink({ ...params, linkPathFormat: LinkPathFormat.RelativePathToTheSource })).toBe('[[../target]]');
    });

    it.each(SHAPING_PARAMS_CASES)('should forward $title to updateLink', (shapingParamsCase) => {
      const params: ConvertLinkParams = {
        app,
        newSourcePathOrFile: shapingParamsCase.sourcePath,
        reference: createShapingParamsCaseLink(shapingParamsCase),
        ...shapingParamsCase.baseParams
      };

      expect(convertLink(params)).toBe(shapingParamsCase.expectedOmitted);
      expect(convertLink({ ...params, ...shapingParamsCase.shapingParams })).toBe(shapingParamsCase.expectedForced);
    });
  });

  describe('updateLink', () => {
    it('should return original when newTargetPathOrFile is falsy', () => {
      const reference = {
        displayText: 'target',
        link: 'target',
        original: '[[target]]'
      } as Reference;
      const result = updateLink({
        app,
        newSourcePathOrFile: 'note.md',
        newTargetPathOrFile: '',
        reference
      });
      expect(result).toBe('[[target]]');
    });

    it('should return path+subpath for canvas file with canvas file node reference', () => {
      const canvasApp = (
        App.createConfigured__({
          files: {
            'canvas.canvas': '{}',
            'target.md': '# Target'
          }
        })
      ).asOriginalType__();
      const canvasFile = ensureNonNullable(canvasApp.vault.getFileByPath('canvas.canvas'));
      canvasFile.extension = 'canvas';
      const link = strictProxy<CanvasFileNodeReferenceEx>({
        displayText: 'target',
        endOffset: undefined,
        isCanvas: true,
        key: 'file',
        link: 'target',
        nodeIndex: 0,
        original: 'target.md',
        startOffset: undefined,
        type: 'file'
      });
      const result = updateLink({
        app: canvasApp,
        newSourcePathOrFile: canvasFile,
        newTargetPathOrFile: 'target.md',
        reference: link
      });
      expect(result).toBe('target.md');
    });

    it('should keep wikilink alias when present', () => {
      const reference = {
        displayText: 'my alias',
        link: 'target',
        original: '[[target|my alias]]'
      } as Reference;
      const result = updateLink({
        app,
        newSourcePathOrFile: 'note.md',
        newTargetPathOrFile: 'target.md',
        reference
      });
      expect(result).toBe('[[target|my alias]]');
    });

    it('should read syntax and alias from the span of an offset-carrying frontmatter link, not from the whole value', () => {
      const value = '[[old-a]] and [Multi B](<old-b.md>)';
      const wikilink = '[[old-a]]';
      const markdownLink = '[Multi B](<old-b.md>)';

      function updateMultiLink(linkText: string, displayText: string, linkPath: string, oldTargetPath: string): string {
        const startOffset = value.indexOf(linkText);
        const reference = castTo<Reference>({
          displayText,
          endOffset: startOffset + linkText.length,
          key: 'related',
          link: linkPath,
          original: value,
          startOffset
        });
        return updateLink({
          app,
          newSourcePathOrFile: 'note.md',
          newTargetPathOrFile: 'a b.md',
          oldTargetPathOrFile: oldTargetPath,
          reference
        });
      }

      // The target is `a b.md`, whose space makes the angle brackets of the markdown link observable.
      expect(updateMultiLink(wikilink, 'old-a', 'old-a', 'old-a.md')).toBe('[[a b]]');
      expect(updateMultiLink(markdownLink, 'Multi B', 'old-b.md', 'old-b.md')).toBe('[Multi B](<a b.md>)');
    });

    it('should keep the whole caption of a frontmatter link whose caption holds an unbalanced [', () => {
      const reference = castTo<Reference>({
        displayText: 'A [ B',
        key: 'book',
        link: 't.md',
        original: '[A [ B](t.md)'
      });
      expect(updateLink({ app, newSourcePathOrFile: 'note.md', newTargetPathOrFile: 't.md', reference })).toBe('[A [ B](t.md)');
    });

    it('should return the span of an offset-carrying frontmatter link when newTargetPathOrFile is falsy', () => {
      const value = '[[a]] and [[b]]';
      const reference = castTo<Reference>({
        displayText: 'b',
        endOffset: value.length,
        key: 'related',
        link: 'b',
        original: value,
        startOffset: value.indexOf('[[b]]')
      });
      expect(updateLink({ app, newSourcePathOrFile: 'note.md', newTargetPathOrFile: '', reference })).toBe('[[b]]');
    });

    it('should refresh a wikilink alias equal to the old base name when shouldUpdateFileNameAlias is true', () => {
      const reference = {
        displayText: '2',
        link: 'folder/2',
        original: '[[folder/2|2]]'
      } as Reference;
      const result = updateLink({
        app,
        newSourcePathOrFile: 'note.md',
        newTargetPathOrFile: 'folder/222.md',
        oldTargetPathOrFile: 'folder/2.md',
        reference,
        shouldUpdateFileNameAlias: true
      });
      // Previously the explicit wikilink alias short-circuited the refresh, leaving the stale
      // `[[folder/222|2]]`; the alias must follow the rename to the new base name.
      expect(result).toBe('[[folder/222|222]]');
    });

    it('should update alias matching old basename when shouldUpdateFileNameAlias is not set', () => {
      const reference = {
        displayText: 'target',
        link: 'target',
        original: '[[target]]'
      } as Reference;
      const result = updateLink({
        app,
        newSourcePathOrFile: 'note.md',
        newTargetPathOrFile: 'folder/other.md',
        oldTargetPathOrFile: 'target.md',
        reference
      });
      expect(result).toContain('other');
    });

    it('should update alias matching old name when shouldUpdateFileNameAlias is not set', () => {
      const reference = {
        displayText: 'target.md',
        link: 'target',
        original: '[[target]]'
      } as Reference;
      const result = updateLink({
        app,
        newSourcePathOrFile: 'note.md',
        newTargetPathOrFile: 'folder/other.md',
        oldTargetPathOrFile: 'target.md',
        reference
      });
      expect(result).toContain('other');
    });

    it('should preserve alias when shouldUpdateFileNameAlias is false', () => {
      const reference = {
        displayText: 'custom alias',
        link: 'target',
        original: '[[target|custom alias]]'
      } as Reference;
      const result = updateLink({
        app,
        newSourcePathOrFile: 'note.md',
        newTargetPathOrFile: 'target.md',
        reference,
        shouldUpdateFileNameAlias: false
      });
      expect(result).toContain('custom alias');
    });

    it('should use markdown link syntax', () => {
      const reference = {
        displayText: 'target',
        link: 'target',
        original: '[target](target.md)'
      } as Reference;
      const result = updateLink({
        app,
        linkSyntax: LinkSyntax.Markdown,
        newSourcePathOrFile: 'note.md',
        newTargetPathOrFile: 'target.md',
        reference
      });
      expect(result).toContain('(target.md)');
    });

    it('should handle subpath in link', () => {
      const reference = {
        displayText: 'target',
        link: 'target#heading',
        original: '[[target#heading]]'
      } as Reference;
      const result = updateLink({
        app,
        newSourcePathOrFile: 'note.md',
        newTargetPathOrFile: 'target.md',
        reference
      });
      expect(result).toContain('#heading');
    });

    it('should remap alias from old basename to new basename when shouldUpdateFileNameAlias is true', () => {
      const reference = {
        displayText: 'target',
        link: 'target',
        original: '[target](target.md)'
      } as Reference;
      const result = updateLink({
        app,
        linkSyntax: LinkSyntax.Markdown,
        newSourcePathOrFile: 'note.md',
        newTargetPathOrFile: 'folder/other.md',
        oldTargetPathOrFile: 'target.md',
        reference,
        shouldUpdateFileNameAlias: true
      });
      expect(result).toContain('[other]');
    });

    it('should remap alias from old name to new name when shouldUpdateFileNameAlias is true', () => {
      const reference = {
        displayText: 'target.md',
        link: 'target',
        original: '[target.md](target.md)'
      } as Reference;
      const result = updateLink({
        app,
        linkSyntax: LinkSyntax.Markdown,
        newSourcePathOrFile: 'note.md',
        newTargetPathOrFile: 'folder/other.md',
        oldTargetPathOrFile: 'target.md',
        reference,
        shouldUpdateFileNameAlias: true
      });
      expect(result).toContain('[other.md]');
    });

    describe('file-name embed alias with a size suffix', () => {
      function updateEmbed(original: string, displayText: string, linkSyntax: LinkSyntax): string {
        return updateLink({
          app,
          linkSyntax,
          newSourcePathOrFile: 'note.md',
          newTargetPathOrFile: 'assets/renamed.png',
          oldTargetPathOrFile: 'assets/photo.png',
          reference: castTo<Reference>({ displayText, link: 'assets/photo.png', original }),
          shouldUpdateFileNameAlias: true
        });
      }

      it('should refresh the name of a markdown embed alias and keep its size', () => {
        expect(updateEmbed('![photo|532](assets/photo.png)', 'photo|532', LinkSyntax.Markdown)).toBe('![renamed|532](assets/renamed.png)');
      });

      it('should refresh the name with extension of a markdown embed alias and keep its size', () => {
        expect(updateEmbed('![photo.png|532x400](assets/photo.png)', 'photo.png|532x400', LinkSyntax.Markdown)).toBe(
          '![renamed.png|532x400](assets/renamed.png)'
        );
      });

      it('should keep a custom markdown embed alias with a size', () => {
        expect(updateEmbed('![caption|532](assets/photo.png)', 'caption|532', LinkSyntax.Markdown)).toBe('![caption|532](assets/renamed.png)');
      });

      it('should refresh the name of a wikilink embed alias and keep its size', () => {
        expect(updateEmbed('![[assets/photo.png|photo|532]]', 'photo|532', LinkSyntax.Wikilink)).toBe('![[assets/renamed.png|renamed|532]]');
      });

      it('should refresh the name with extension of a wikilink embed alias and keep its size', () => {
        expect(updateEmbed('![[assets/photo.png|photo.png|532]]', 'photo.png|532', LinkSyntax.Wikilink)).toBe(
          '![[assets/renamed.png|renamed.png|532]]'
        );
      });

      it('should keep a custom wikilink embed alias with a size', () => {
        expect(updateEmbed('![[assets/photo.png|caption|532]]', 'caption|532', LinkSyntax.Wikilink)).toBe('![[assets/renamed.png|caption|532]]');
      });

      it('should keep a size-only wikilink embed alias', () => {
        expect(updateEmbed('![[assets/photo.png|532]]', '532', LinkSyntax.Wikilink)).toBe('![[assets/renamed.png|532]]');
      });
    });

    it('should set isSingleSubpathAllowed when old source equals old target and alias exists', () => {
      const reference = {
        displayText: 'alias',
        link: 'note#heading',
        original: '[[note#heading|alias]]'
      } as Reference;
      const result = updateLink({
        app,
        newSourcePathOrFile: 'note.md',
        newTargetPathOrFile: 'note.md',
        oldTargetPathOrFile: 'note.md',
        reference
      });
      expect(result).toContain('#heading');
    });

    it('should forward linkPathFormat to generateMarkdownLink', () => {
      const reference = {
        displayText: 'same',
        link: 'same',
        original: '[[same]]'
      } as Reference;
      const params: UpdateLinkParams = {
        app,
        newSourcePathOrFile: 'note.md',
        newTargetPathOrFile: 'folder/same.md',
        reference
      };

      expect(updateLink(params)).toBe('[[same]]');
      expect(updateLink({ ...params, linkPathFormat: LinkPathFormat.AbsolutePathInVault })).toBe('[[folder/same]]');
    });

    it.each(SHAPING_PARAMS_CASES)('should forward $title to generateMarkdownLink', (shapingParamsCase) => {
      const params: UpdateLinkParams = {
        app,
        newSourcePathOrFile: shapingParamsCase.sourcePath,
        newTargetPathOrFile: shapingParamsCase.targetPath,
        reference: createShapingParamsCaseLink(shapingParamsCase),
        ...shapingParamsCase.baseParams
      };

      expect(updateLink(params)).toBe(shapingParamsCase.expectedOmitted);
      expect(updateLink({ ...params, ...shapingParamsCase.shapingParams })).toBe(shapingParamsCase.expectedForced);
    });
  });

  describe('updateFileUrlLinksInContent', () => {
    it('should convert file:// links and skip internal and non-file external links', async () => {
      const content = '[[a]] [b](https://x.com) [c](file:///F:%5Cd.txt)';
      const parsed = parseLinks(content);
      const externalLinks = parsed
        .filter((parseLinkResult) => parseLinkResult.isExternal)
        .map((parseLinkResult) => toParseLinkReference({ content, parseLinkResult }));
      const wikilinkResult = ensureNonNullable(parsed.find((parseLinkResult) => parseLinkResult.isWikilink));
      vi.mocked(parseMetadata).mockResolvedValue(castTo<CachedMetadataEx>({
        externalLinks,
        features: [
          CachedMetadataExFeature.Native,
          CachedMetadataExFeature.ExternalLinks,
          CachedMetadataExFeature.FrontmatterExternalLinks,
          CachedMetadataExFeature.MultiValueFrontmatterExternalLinks
        ],
        frontmatterExternalLinks: [],
        links: [{
          link: 'a',
          original: wikilinkResult.raw,
          position: {
            end: { col: 0, line: 0, offset: wikilinkResult.endOffset },
            start: { col: 0, line: 0, offset: wikilinkResult.startOffset }
          }
        }],
        multiValueFrontmatterExternalLinks: []
      }));

      const result = await updateFileUrlLinksInContent({ app, content });
      expect(result).toBe(content);
    });

    it('should convert a frontmatter file:// link to a normalized bare url', async () => {
      const frontmatterExternalLink = ensureNonNullable(parseFrontmatterLinks({ url: 'file:///F:%5Cd.txt' }).frontmatterExternalLinks[0]);
      vi.mocked(parseMetadata).mockResolvedValue(castTo<CachedMetadataEx>({
        externalLinks: [],
        features: [
          CachedMetadataExFeature.Native,
          CachedMetadataExFeature.ExternalLinks,
          CachedMetadataExFeature.FrontmatterExternalLinks,
          CachedMetadataExFeature.MultiValueFrontmatterExternalLinks
        ],
        frontmatterExternalLinks: [frontmatterExternalLink],
        multiValueFrontmatterExternalLinks: []
      }));

      let capturedChanges: FileChange[] = [];
      vi.mocked(applyContentChanges).mockImplementation(async ({ changesProvider, content }) => {
        if (typeof changesProvider === 'function') {
          capturedChanges = await (changesProvider as () => Promise<FileChange[]>)();
        }
        return content;
      });

      await updateFileUrlLinksInContent({ app, content: '---\nurl: file:///F:%5Cd.txt\n---' });
      expect(capturedChanges).toHaveLength(1);
      expect(capturedChanges[0]?.newContent).toBe('file:///F:/d.txt');
    });

    it('should keep a bare file:// url in the body bare, changing only its slashes', async () => {
      const content = String.raw`see file:///C:/x and file:///F:\a%20b\c.txt here`;
      const externalLinks = parseLinks(content)
        .filter((parseLinkResult) => parseLinkResult.isExternal)
        .map((parseLinkResult) => toParseLinkReference({ content, parseLinkResult }));
      vi.mocked(parseMetadata).mockResolvedValue(castTo<CachedMetadataEx>({
        externalLinks,
        features: [
          CachedMetadataExFeature.Native,
          CachedMetadataExFeature.ExternalLinks,
          CachedMetadataExFeature.FrontmatterExternalLinks,
          CachedMetadataExFeature.MultiValueFrontmatterExternalLinks
        ],
        frontmatterExternalLinks: [],
        multiValueFrontmatterExternalLinks: []
      }));

      let capturedChanges: FileChange[] = [];
      vi.mocked(applyContentChanges).mockImplementation(async ({ changesProvider, content: changedContent }) => {
        if (typeof changesProvider === 'function') {
          capturedChanges = await (changesProvider as () => Promise<FileChange[]>)();
        }
        return changedContent;
      });

      await updateFileUrlLinksInContent({ app, content });
      expect(capturedChanges.map((change) => change.newContent)).toEqual(['file:///C:/x', 'file:///F:/a%20b/c.txt']);
    });

    it('should convert each file:// link within a multi-link frontmatter value', async () => {
      const value = 'file:///F:%5Ca.txt file:///F:%5Cb.txt';
      const multiValueFrontmatterExternalLinks = parseFrontmatterLinks({ key: value }).multiValueFrontmatterExternalLinks;
      vi.mocked(parseMetadata).mockResolvedValue(castTo<CachedMetadataEx>({
        externalLinks: [],
        features: [
          CachedMetadataExFeature.Native,
          CachedMetadataExFeature.ExternalLinks,
          CachedMetadataExFeature.FrontmatterExternalLinks,
          CachedMetadataExFeature.MultiValueFrontmatterExternalLinks
        ],
        frontmatterExternalLinks: [],
        multiValueFrontmatterExternalLinks
      }));

      let capturedChanges: FileChange[] = [];
      vi.mocked(applyContentChanges).mockImplementation(async ({ changesProvider, content }) => {
        if (typeof changesProvider === 'function') {
          capturedChanges = await (changesProvider as () => Promise<FileChange[]>)();
        }
        return content;
      });

      await updateFileUrlLinksInContent({ app, content: `---\nkey: "${value}"\n---` });
      expect(capturedChanges).toHaveLength(2);
      expect(capturedChanges[0]?.oldContent).toBe('file:///F:%5Ca.txt');
      expect(capturedChanges[0]?.newContent).toBe('file:///F:/a.txt');
      expect(capturedChanges[1]?.oldContent).toBe('file:///F:%5Cb.txt');
      expect(capturedChanges[1]?.newContent).toBe('file:///F:/b.txt');
    });

    it('should skip a non-file frontmatter external link', async () => {
      const frontmatterExternalLink = ensureNonNullable(parseFrontmatterLinks({ url: 'https://x.com' }).frontmatterExternalLinks[0]);
      vi.mocked(parseMetadata).mockResolvedValue(castTo<CachedMetadataEx>({
        externalLinks: [],
        features: [
          CachedMetadataExFeature.Native,
          CachedMetadataExFeature.ExternalLinks,
          CachedMetadataExFeature.FrontmatterExternalLinks,
          CachedMetadataExFeature.MultiValueFrontmatterExternalLinks
        ],
        frontmatterExternalLinks: [frontmatterExternalLink],
        multiValueFrontmatterExternalLinks: []
      }));

      let capturedChanges: FileChange[] = [];
      vi.mocked(applyContentChanges).mockImplementation(async ({ changesProvider, content }) => {
        if (typeof changesProvider === 'function') {
          capturedChanges = await (changesProvider as () => Promise<FileChange[]>)();
        }
        return content;
      });

      await updateFileUrlLinksInContent({ app, content: '---\nurl: https://x.com\n---' });
      expect(capturedChanges).toHaveLength(0);
    });
  });

  describe('updateFileUrlLinksInFile', () => {
    it('should edit external links via editReferences', async () => {
      vi.mocked(applyFileChanges).mockImplementation(
        async ({ changesProvider }) => {
          if (typeof changesProvider !== 'function') {
            return;
          }

          const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
          await resolveValue(changesProvider, { abortSignal, content: '# Note\n[[target]]' });
        }
      );
      vi.mocked(getCacheSafe).mockResolvedValue(castTo<CachedMetadataEx>({
        externalLinks: [],
        features: [
          CachedMetadataExFeature.Native,
          CachedMetadataExFeature.ExternalLinks,
          CachedMetadataExFeature.FrontmatterExternalLinks,
          CachedMetadataExFeature.MultiValueFrontmatterExternalLinks
        ],
        frontmatterExternalLinks: [],
        links: [{
          link: 'target',
          original: '[[target]]',
          position: { end: { col: 19, line: 1, offset: 19 }, start: { col: 7, line: 1, offset: 7 } }
        }],
        multiValueFrontmatterExternalLinks: []
      }));

      await updateFileUrlLinksInFile({ app, pathOrFile: 'note.md', pluginNoticeComponent: null, resourceLockComponent });
      expect(applyFileChanges).toHaveBeenCalled();
    });
  });

  describe('editReferencesInContent', () => {
    it('should process links in content', async () => {
      vi.mocked(parseMetadata).mockResolvedValue(castTo<CachedMetadataEx>({
        embeds: undefined,
        frontmatterLinks: undefined,
        links: [{
          displayText: 'target',
          link: 'target',
          original: '[[target]]',
          position: { end: { col: 19, line: 1, offset: 19 }, start: { col: 7, line: 1, offset: 7 } }
        }],
        sections: undefined
      }));

      const result = await editReferencesInContent({
        app,
        content: '# Note\n[[target]]',
        referenceConverter: () => '[[new-target]]'
      });

      expect(result).toBeDefined();
    });

    it('should handle referenceConverter returning undefined (skip)', async () => {
      vi.mocked(parseMetadata).mockResolvedValue(castTo<CachedMetadataEx>({
        embeds: undefined,
        frontmatterLinks: undefined,
        links: [{
          displayText: 'target',
          link: 'target',
          original: '[[target]]',
          position: { end: { col: 10, line: 0, offset: 10 }, start: { col: 0, line: 0, offset: 0 } }
        }],
        sections: undefined
      }));

      const result = await editReferencesInContent({
        app,
        content: '[[target]]',
        referenceConverter: () => undefined
      });

      expect(result).toBeDefined();
    });

    it.each([
      { convertedLink: '[[new|alias]]', expectedNewContent: String.raw`[[new\|alias]]` },
      { convertedLink: String.raw`|[[a\|b||c]]`, expectedNewContent: String.raw`\|[[a\|b\|\|c]]` },
      { convertedLink: String.raw`[[new\|alias]]`, expectedNewContent: String.raw`[[new\|alias]]` },
      { convertedLink: '[[new]]', expectedNewContent: '[[new]]' }
    ])('should escape only the bare wikilink dividers of $convertedLink inside a table', async ({ convertedLink, expectedNewContent }) => {
      vi.mocked(parseMetadata).mockResolvedValue(castTo<CachedMetadataEx>({
        embeds: undefined,
        frontmatterLinks: undefined,
        links: [{
          displayText: 'target',
          link: 'target',
          original: '[[target]]',
          position: { end: { col: 12, line: 0, offset: 12 }, start: { col: 2, line: 0, offset: 2 } }
        }],
        sections: [{
          position: { end: { col: 50, line: 0, offset: 50 }, start: { col: 0, line: 0, offset: 0 } },
          type: 'table'
        }]
      }));
      let capturedChanges: FileChange[] = [];
      vi.mocked(applyContentChanges).mockImplementation(async ({ changesProvider, content }) => {
        if (typeof changesProvider === 'function') {
          capturedChanges = await (changesProvider as () => Promise<FileChange[]>)();
        }
        return content;
      });

      await editReferencesInContent({
        app,
        content: '| [[target]] |',
        referenceConverter: () => convertedLink
      });

      expect(capturedChanges.map((change) => change.newContent)).toEqual([expectedNewContent]);
    });

    it('should handle null cache', async () => {
      vi.mocked(parseMetadata).mockResolvedValue(castTo<CachedMetadataEx>(null));

      const result = await editReferencesInContent({
        app,
        content: 'no links',
        referenceConverter: () => '[[new]]'
      });

      expect(result).toBeDefined();
    });
  });

  describe('editReferences', () => {
    it('should call applyFileChanges', async () => {
      await editReferences({
        app,
        pathOrFile: 'note.md',
        pluginNoticeComponent: null,
        referenceConverter: () => '[[updated]]',
        resourceLockComponent
      });

      expect(applyFileChanges).toHaveBeenCalled();
    });

    it('should invoke changesProvider when applyFileChanges calls it', async () => {
      vi.mocked(applyFileChanges).mockImplementation(
        async ({ changesProvider }) => {
          if (typeof changesProvider !== 'function') {
            return;
          }

          const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
          await resolveValue(changesProvider, { abortSignal, content: '# Note\n[[target]]' });
        }
      );

      vi.mocked(getCacheSafe).mockResolvedValue(castTo<CachedMetadataEx>({
        embeds: undefined,
        frontmatterLinks: undefined,
        links: [{
          displayText: 'target',
          link: 'target',
          original: '[[target]]',
          position: { end: { col: 19, line: 1, offset: 19 }, start: { col: 7, line: 1, offset: 7 } }
        }],
        sections: undefined
      }));

      await editReferences({
        app,
        pathOrFile: 'note.md',
        pluginNoticeComponent: null,
        referenceConverter: () => '[[updated]]',
        resourceLockComponent
      });

      expect(applyFileChanges).toHaveBeenCalled();
    });

    it('should read the cached content again after the busy vault times it out', async () => {
      vi.spyOn(console, 'warn').mockImplementation(noop);
      vi.mocked(applyFileChanges).mockImplementation(
        async ({ changesProvider }) => {
          if (typeof changesProvider === 'function') {
            await resolveValue(changesProvider, { abortSignal: new AbortController().signal, content: 'different content' });
          }
        }
      );
      vi.mocked(getCacheSafe).mockResolvedValue(castTo<CachedMetadataEx>({}));
      const cachedRead = vi.spyOn(app.vault, 'cachedRead').mockRejectedValueOnce(new Error('File system operation timed out.'));

      await editReferences({
        app,
        pathOrFile: 'note.md',
        pluginNoticeComponent: null,
        referenceConverter: () => '[[updated]]',
        resourceLockComponent
      });

      expect(cachedRead).toHaveBeenCalledTimes(2);
    });

    it('should return null from changesProvider when content differs from cachedRead', async () => {
      vi.mocked(applyFileChanges).mockImplementation(
        async ({ changesProvider }) => {
          if (typeof changesProvider !== 'function') {
            return;
          }

          const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
          await resolveValue(changesProvider, { abortSignal, content: 'different content' });
        }
      );

      vi.mocked(getCacheSafe).mockResolvedValue(castTo<CachedMetadataEx>({}));

      await editReferences({
        app,
        pathOrFile: 'note.md',
        pluginNoticeComponent: null,
        referenceConverter: () => '[[updated]]',
        resourceLockComponent
      });

      expect(applyFileChanges).toHaveBeenCalled();
    });
  });

  describe('offset range filtering', () => {
    const CONTENT = '# Note\n[[target]]';

    function createBodyLink(name: string, startOffset: number): Reference {
      const original = `[[${name}]]`;
      const endOffset = startOffset + original.length;
      return castTo<Reference>({
        displayText: name,
        link: name,
        original,
        position: {
          end: { col: endOffset, line: 0, offset: endOffset },
          start: { col: startOffset, line: 0, offset: startOffset }
        }
      });
    }

    function createLinkConverter(): ReturnType<typeof vi.fn<(reference: Reference) => string>> {
      return vi.fn((reference: Reference) => `[[new-${reference.link}]]`);
    }

    /**
     * Three body links laid out as `[[a]] [[b]] [[c]]`, so `a` spans 0-5, `b` spans 6-11 and `c` spans
     * 12-17.
     */
    function createThreeLinkCache(): CachedMetadataEx {
      return castTo<CachedMetadataEx>({
        embeds: undefined,
        frontmatterLinks: undefined,
        links: [
          createBodyLink('a', 0),
          createBodyLink('b', 6),
          createBodyLink('c', 12)
        ],
        sections: undefined
      });
    }

    function mockApplyFileChangesToInvokeProvider(): void {
      vi.mocked(applyFileChanges).mockImplementation(
        async ({ changesProvider }) => {
          if (typeof changesProvider !== 'function') {
            return;
          }

          const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
          await resolveValue(changesProvider, { abortSignal, content: CONTENT });
        }
      );
    }

    describe('editReferencesInContent', () => {
      it('should visit every link when the offset range is omitted', async () => {
        vi.mocked(parseMetadata).mockResolvedValue(createThreeLinkCache());
        const referenceConverter = createLinkConverter();

        await editReferencesInContent({
          app,
          content: CONTENT,
          referenceConverter
        });

        expect(referenceConverter.mock.calls.map((call) => call[0].link)).toEqual(['a', 'b', 'c']);
      });

      it('should visit a link whose bounds coincide with the offset range', async () => {
        vi.mocked(parseMetadata).mockResolvedValue(createThreeLinkCache());
        const referenceConverter = createLinkConverter();

        await editReferencesInContent({
          app,
          content: CONTENT,
          offsetRange: { endOffset: 11, startOffset: 6 },
          referenceConverter
        });

        expect(referenceConverter.mock.calls.map((call) => call[0].link)).toEqual(['b']);
      });

      it('should visit only the link fully contained in the offset range', async () => {
        vi.mocked(parseMetadata).mockResolvedValue(createThreeLinkCache());
        const referenceConverter = createLinkConverter();

        await editReferencesInContent({
          app,
          content: CONTENT,
          offsetRange: { endOffset: 12, startOffset: 5 },
          referenceConverter
        });

        expect(referenceConverter.mock.calls.map((call) => call[0].link)).toEqual(['b']);
      });

      it('should skip a link straddling the offset range start', async () => {
        vi.mocked(parseMetadata).mockResolvedValue(createThreeLinkCache());
        const referenceConverter = createLinkConverter();

        await editReferencesInContent({
          app,
          content: CONTENT,
          offsetRange: { endOffset: 17, startOffset: 7 },
          referenceConverter
        });

        expect(referenceConverter.mock.calls.map((call) => call[0].link)).toEqual(['c']);
      });

      it('should skip a link straddling the offset range end', async () => {
        vi.mocked(parseMetadata).mockResolvedValue(createThreeLinkCache());
        const referenceConverter = createLinkConverter();

        await editReferencesInContent({
          app,
          content: CONTENT,
          offsetRange: { endOffset: 10, startOffset: 0 },
          referenceConverter
        });

        expect(referenceConverter.mock.calls.map((call) => call[0].link)).toEqual(['a']);
      });

      it('should visit no link when the offset range is empty', async () => {
        vi.mocked(parseMetadata).mockResolvedValue(createThreeLinkCache());
        const referenceConverter = createLinkConverter();

        await editReferencesInContent({
          app,
          content: CONTENT,
          offsetRange: { endOffset: 6, startOffset: 6 },
          referenceConverter
        });

        expect(referenceConverter).not.toHaveBeenCalled();
      });

      it('should skip a frontmatter link, which carries no file position', async () => {
        vi.mocked(parseMetadata).mockResolvedValue(castTo<CachedMetadataEx>({
          embeds: undefined,
          frontmatterLinks: [{
            key: 'aliases',
            link: 'fm',
            original: 'fm'
          }],
          links: [createBodyLink('a', 0)],
          sections: undefined
        }));
        const referenceConverter = createLinkConverter();

        await editReferencesInContent({
          app,
          content: CONTENT,
          offsetRange: { endOffset: 1000, startOffset: 0 },
          referenceConverter
        });

        expect(referenceConverter.mock.calls.map((call) => call[0].link)).toEqual(['a']);
      });

      it('should skip a frontmatter link whose value-relative offsets fall inside the offset range', async () => {
        vi.mocked(parseMetadata).mockResolvedValue(castTo<CachedMetadataEx>({
          embeds: undefined,
          frontmatterLinks: [{
            endOffset: 11,
            key: 'aliases',
            link: 'fm',
            original: 'hello world',
            startOffset: 6
          }],
          links: undefined,
          sections: undefined
        }));
        const referenceConverter = createLinkConverter();

        await editReferencesInContent({
          app,
          content: CONTENT,
          offsetRange: { endOffset: 20, startOffset: 0 },
          referenceConverter
        });

        expect(referenceConverter).not.toHaveBeenCalled();
      });

      it('should reject a negative start offset', async () => {
        await expect(editReferencesInContent({
          app,
          content: CONTENT,
          offsetRange: { endOffset: 10, startOffset: -1 },
          referenceConverter: createLinkConverter()
        })).rejects.toThrow('must not be negative');
      });

      it('should reject an end offset below the start offset', async () => {
        await expect(editReferencesInContent({
          app,
          content: CONTENT,
          offsetRange: { endOffset: 5, startOffset: 10 },
          referenceConverter: createLinkConverter()
        })).rejects.toThrow('must not be less than the start offset');
      });
    });

    describe('editReferences', () => {
      it('should visit only the link fully contained in the offset range', async () => {
        mockApplyFileChangesToInvokeProvider();
        vi.mocked(getCacheSafe).mockResolvedValue(createThreeLinkCache());
        const referenceConverter = createLinkConverter();

        await editReferences({
          app,
          offsetRange: { endOffset: 11, startOffset: 6 },
          pathOrFile: 'note.md',
          pluginNoticeComponent: null,
          referenceConverter,
          resourceLockComponent
        });

        expect(referenceConverter.mock.calls.map((call) => call[0].link)).toEqual(['b']);
      });

      it('should visit every link when the offset range is omitted', async () => {
        mockApplyFileChangesToInvokeProvider();
        vi.mocked(getCacheSafe).mockResolvedValue(createThreeLinkCache());
        const referenceConverter = createLinkConverter();

        await editReferences({
          app,
          pathOrFile: 'note.md',
          pluginNoticeComponent: null,
          referenceConverter,
          resourceLockComponent
        });

        expect(referenceConverter.mock.calls.map((call) => call[0].link)).toEqual(['a', 'b', 'c']);
      });

      it('should not forward the offset range to applyFileChanges', async () => {
        mockApplyFileChangesToInvokeProvider();
        vi.mocked(getCacheSafe).mockResolvedValue(createThreeLinkCache());

        await editReferences({
          app,
          offsetRange: { endOffset: 11, startOffset: 6 },
          pathOrFile: 'note.md',
          pluginNoticeComponent: null,
          referenceConverter: createLinkConverter(),
          resourceLockComponent
        });

        expect(ensureNonNullable(vi.mocked(applyFileChanges).mock.calls[0])[0]).not.toHaveProperty('offsetRange');
      });

      it('should reject an invalid offset range before touching the file', async () => {
        await expect(editReferences({
          app,
          offsetRange: { endOffset: 5, startOffset: 10 },
          pathOrFile: 'note.md',
          pluginNoticeComponent: null,
          referenceConverter: createLinkConverter(),
          resourceLockComponent
        })).rejects.toThrow('must not be less than the start offset');

        expect(applyFileChanges).not.toHaveBeenCalled();
      });
    });

    /*
     * These pin the forwarding through the four wrappers over `editReferences` / `editReferencesInContent`. Both
     * wrappers over `editReferences` forwarded the range at runtime long before their params interfaces declared
     * it, and neither forward was pinned by anything: a refactor of either spread to explicit destructuring
     * would have dropped the range silently, and a consumer converting a selection would have rewritten the
     * WHOLE note instead, with no compile error and no test failure.
     *
     * The assertion is the set of links that reached the converter, read off the changes the provider
     * returns. The cache positions are self-consistent and deliberately unrelated to the content string,
     * which only has to match what the vault holds so the staleness check inside `editReferences` passes.
     */
    describe('wrapper forwarding', () => {
      const RANGE_AROUND_B = { endOffset: 11, startOffset: 6 };

      function captureContentChanges(): FileChange[] {
        const captured: FileChange[] = [];
        vi.mocked(applyContentChanges).mockImplementation(
          async ({ changesProvider, content }) => {
            if (typeof changesProvider === 'function') {
              const changes = await (changesProvider as () => Promise<FileChange[] | null>)();
              captured.push(...(changes ?? []));
            }
            return content;
          }
        );
        return captured;
      }

      function captureFileChanges(): FileChange[] {
        const captured: FileChange[] = [];
        vi.mocked(applyFileChanges).mockImplementation(
          async ({ changesProvider }) => {
            if (typeof changesProvider !== 'function') {
              return;
            }

            const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
            const changes = await resolveValue(changesProvider, { abortSignal, content: CONTENT });
            captured.push(...(changes ?? []));
          }
        );
        return captured;
      }

      /**
       * Two `file://` markdown links parsed by the real parser, so the references carry real positions and
       * the `file://` converter recognizes them.
       */
      function createTwoFileUrlLinkCache(): FileUrlLinkCaseFixture {
        const content = '[a](file:///F:%5Cx.txt) [b](file:///F:%5Cy.txt)';
        const externalLinks = parseLinks(content)
          .filter((parseLinkResult) => parseLinkResult.isExternal)
          .map((parseLinkResult) => toParseLinkReference({ content, parseLinkResult }));
        const secondLink = ensureNonNullable(externalLinks[1]);
        return {
          cache: castTo<CachedMetadataEx>({
            externalLinks,
            features: [
              CachedMetadataExFeature.Native,
              CachedMetadataExFeature.ExternalLinks,
              CachedMetadataExFeature.FrontmatterExternalLinks,
              CachedMetadataExFeature.MultiValueFrontmatterExternalLinks
            ],
            frontmatterExternalLinks: [],
            links: undefined,
            multiValueFrontmatterExternalLinks: [],
            sections: undefined
          }),
          secondLinkRange: { endOffset: secondLink.position.end.offset, startOffset: secondLink.position.start.offset }
        };
      }

      it('should forward the offset range from updateReferencesInFile', async () => {
        const changes = captureFileChanges();
        vi.mocked(getCacheSafe).mockResolvedValue(createThreeLinkCache());

        await updateReferencesInFile({
          app,
          newSourcePathOrFile: 'note.md',
          offsetRange: RANGE_AROUND_B,
          pluginNoticeComponent: null,
          resourceLockComponent
        });

        expect(changes.map((change) => change.oldContent)).toEqual(['[[b]]']);
      });

      it('should visit every link when updateReferencesInFile omits the offset range', async () => {
        const changes = captureFileChanges();
        vi.mocked(getCacheSafe).mockResolvedValue(createThreeLinkCache());

        await updateReferencesInFile({
          app,
          newSourcePathOrFile: 'note.md',
          pluginNoticeComponent: null,
          resourceLockComponent
        });

        expect(changes.map((change) => change.oldContent)).toEqual(['[[a]]', '[[b]]', '[[c]]']);
      });

      it('should forward the offset range from updateReferencesInContent', async () => {
        const changes = captureContentChanges();
        vi.mocked(parseMetadata).mockResolvedValue(createThreeLinkCache());

        await updateReferencesInContent({
          app,
          content: CONTENT,
          newSourcePathOrFile: 'note.md',
          offsetRange: RANGE_AROUND_B
        });

        expect(changes.map((change) => change.oldContent)).toEqual(['[[b]]']);
      });

      it('should visit every link when updateReferencesInContent omits the offset range', async () => {
        const changes = captureContentChanges();
        vi.mocked(parseMetadata).mockResolvedValue(createThreeLinkCache());

        await updateReferencesInContent({
          app,
          content: CONTENT,
          newSourcePathOrFile: 'note.md'
        });

        expect(changes.map((change) => change.oldContent)).toEqual(['[[a]]', '[[b]]', '[[c]]']);
      });

      it('should forward the offset range from updateFileUrlLinksInFile', async () => {
        const { cache, secondLinkRange } = createTwoFileUrlLinkCache();
        const changes = captureFileChanges();
        vi.mocked(getCacheSafe).mockResolvedValue(cache);

        await updateFileUrlLinksInFile({
          app,
          offsetRange: secondLinkRange,
          pathOrFile: 'note.md',
          pluginNoticeComponent: null,
          resourceLockComponent
        });

        expect(changes.map((change) => change.oldContent)).toEqual(['[b](file:///F:%5Cy.txt)']);
      });

      it('should visit every link when updateFileUrlLinksInFile omits the offset range', async () => {
        const { cache } = createTwoFileUrlLinkCache();
        const changes = captureFileChanges();
        vi.mocked(getCacheSafe).mockResolvedValue(cache);

        await updateFileUrlLinksInFile({
          app,
          pathOrFile: 'note.md',
          pluginNoticeComponent: null,
          resourceLockComponent
        });

        expect(changes.map((change) => change.oldContent)).toEqual(['[a](file:///F:%5Cx.txt)', '[b](file:///F:%5Cy.txt)']);
      });

      it('should forward the offset range from updateFileUrlLinksInContent', async () => {
        const { cache, secondLinkRange } = createTwoFileUrlLinkCache();
        const changes = captureContentChanges();
        vi.mocked(parseMetadata).mockResolvedValue(cache);

        await updateFileUrlLinksInContent({
          app,
          content: CONTENT,
          offsetRange: secondLinkRange
        });

        expect(changes.map((change) => change.oldContent)).toEqual(['[b](file:///F:%5Cy.txt)']);
      });

      it('should visit every link when updateFileUrlLinksInContent omits the offset range', async () => {
        const { cache } = createTwoFileUrlLinkCache();
        const changes = captureContentChanges();
        vi.mocked(parseMetadata).mockResolvedValue(cache);

        await updateFileUrlLinksInContent({
          app,
          content: CONTENT
        });

        expect(changes.map((change) => change.oldContent)).toEqual(['[a](file:///F:%5Cx.txt)', '[b](file:///F:%5Cy.txt)']);
      });

      it('should reject an invalid offset range passed to a wrapper', async () => {
        await expect(updateReferencesInFile({
          app,
          newSourcePathOrFile: 'note.md',
          offsetRange: { endOffset: 5, startOffset: 10 },
          pluginNoticeComponent: null,
          resourceLockComponent
        })).rejects.toThrow('must not be less than the start offset');
      });
    });

    /*
     * `[[a]] [[b]] [[c]]` again: `a` sits in a `headings` entry, `b` in a `heading` section (the shape that
     * also covers a Setext underline) and `c` in a paragraph section, so only `c` is outside every heading.
     */
    describe('heading skipping', () => {
      function createPosition(startOffset: number, endOffset: number): Pos {
        return {
          end: { col: endOffset, line: 0, offset: endOffset },
          start: { col: startOffset, line: 0, offset: startOffset }
        };
      }

      function createHeadingCache(): CachedMetadataEx {
        return castTo<CachedMetadataEx>({
          ...createThreeLinkCache(),
          headings: [{ heading: 'a', level: 1, position: createPosition(0, 5) }],
          sections: [
            { position: createPosition(6, 11), type: 'heading' },
            { position: createPosition(12, 17), type: 'paragraph' }
          ]
        });
      }

      it('should not call the converter for a link inside a heading in editReferencesInContent', async () => {
        vi.mocked(parseMetadata).mockResolvedValue(createHeadingCache());
        const referenceConverter = createLinkConverter();

        await editReferencesInContent({
          app,
          content: CONTENT,
          referenceConverter,
          shouldSkipReferencesInHeadings: true
        });

        expect(referenceConverter.mock.calls.map((call) => call[0].link)).toEqual(['c']);
      });

      it('should still visit links inside headings by default', async () => {
        vi.mocked(parseMetadata).mockResolvedValue(createHeadingCache());
        const referenceConverter = createLinkConverter();

        await editReferencesInContent({
          app,
          content: CONTENT,
          referenceConverter
        });

        expect(referenceConverter.mock.calls.map((call) => call[0].link)).toEqual(['a', 'b', 'c']);
      });

      it('should not call the converter for a link inside a heading in editReferences', async () => {
        mockApplyFileChangesToInvokeProvider();
        vi.mocked(getCacheSafe).mockResolvedValue(createHeadingCache());
        const referenceConverter = createLinkConverter();

        await editReferences({
          app,
          pathOrFile: 'note.md',
          pluginNoticeComponent: null,
          referenceConverter,
          resourceLockComponent,
          shouldSkipReferencesInHeadings: true
        });

        expect(referenceConverter.mock.calls.map((call) => call[0].link)).toEqual(['c']);
      });

      it('should combine with the offset range', async () => {
        vi.mocked(parseMetadata).mockResolvedValue(createHeadingCache());
        const referenceConverter = createLinkConverter();

        await editReferencesInContent({
          app,
          content: CONTENT,
          offsetRange: { endOffset: 11, startOffset: 0 },
          referenceConverter,
          shouldSkipReferencesInHeadings: true
        });

        expect(referenceConverter).not.toHaveBeenCalled();
      });

      it('should forward the option from updateReferencesInFile', async () => {
        vi.mocked(getCacheSafe).mockResolvedValue(createHeadingCache());
        const changes: FileChange[] = [];
        vi.mocked(applyFileChanges).mockImplementation(
          async ({ changesProvider }) => {
            if (typeof changesProvider !== 'function') {
              return;
            }

            const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
            changes.push(...(await resolveValue(changesProvider, { abortSignal, content: CONTENT }) ?? []));
          }
        );

        await updateReferencesInFile({
          app,
          newSourcePathOrFile: 'note.md',
          pluginNoticeComponent: null,
          resourceLockComponent,
          shouldSkipReferencesInHeadings: true
        });

        expect(changes.map((change) => change.oldContent)).toEqual(['[[c]]']);
      });

      it('should forward the option from updateReferencesInContent', async () => {
        vi.mocked(parseMetadata).mockResolvedValue(createHeadingCache());
        const changes: FileChange[] = [];
        vi.mocked(applyContentChanges).mockImplementation(
          async ({ changesProvider, content }) => {
            if (typeof changesProvider === 'function') {
              changes.push(...(await (changesProvider as () => Promise<FileChange[] | null>)() ?? []));
            }
            return content;
          }
        );

        await updateReferencesInContent({
          app,
          content: CONTENT,
          newSourcePathOrFile: 'note.md',
          shouldSkipReferencesInHeadings: true
        });

        expect(changes.map((change) => change.oldContent)).toEqual(['[[c]]']);
      });

      it('should forward the option from updateFileUrlLinksInContent', async () => {
        const content = '[a](file:///F:%5Cx.txt) [b](file:///F:%5Cy.txt)';
        const externalLinks = parseLinks(content)
          .filter((parseLinkResult) => parseLinkResult.isExternal)
          .map((parseLinkResult) => toParseLinkReference({ content, parseLinkResult }));
        const firstLink = ensureNonNullable(externalLinks[0]);
        vi.mocked(parseMetadata).mockResolvedValue(castTo<CachedMetadataEx>({
          externalLinks,
          features: [
            CachedMetadataExFeature.Native,
            CachedMetadataExFeature.ExternalLinks,
            CachedMetadataExFeature.FrontmatterExternalLinks,
            CachedMetadataExFeature.MultiValueFrontmatterExternalLinks
          ],
          frontmatterExternalLinks: [],
          headings: [{ heading: 'a', level: 1, position: firstLink.position }],
          links: undefined,
          multiValueFrontmatterExternalLinks: [],
          sections: undefined
        }));
        const changes: FileChange[] = [];
        vi.mocked(applyContentChanges).mockImplementation(
          async ({ changesProvider, content: currentContent }) => {
            if (typeof changesProvider === 'function') {
              changes.push(...(await (changesProvider as () => Promise<FileChange[] | null>)() ?? []));
            }
            return currentContent;
          }
        );

        await updateFileUrlLinksInContent({
          app,
          content,
          shouldSkipReferencesInHeadings: true
        });

        expect(changes.map((change) => change.oldContent)).toEqual(['[b](file:///F:%5Cy.txt)']);
      });

      it('should forward the option from updateFileUrlLinksInFile', async () => {
        const content = '[a](file:///F:%5Cx.txt) [b](file:///F:%5Cy.txt)';
        const externalLinks = parseLinks(content)
          .filter((parseLinkResult) => parseLinkResult.isExternal)
          .map((parseLinkResult) => toParseLinkReference({ content, parseLinkResult }));
        const secondLink = ensureNonNullable(externalLinks[1]);
        vi.mocked(getCacheSafe).mockResolvedValue(castTo<CachedMetadataEx>({
          externalLinks,
          features: [
            CachedMetadataExFeature.Native,
            CachedMetadataExFeature.ExternalLinks,
            CachedMetadataExFeature.FrontmatterExternalLinks,
            CachedMetadataExFeature.MultiValueFrontmatterExternalLinks
          ],
          frontmatterExternalLinks: [],
          headings: undefined,
          links: undefined,
          multiValueFrontmatterExternalLinks: [],
          sections: [{ position: secondLink.position, type: 'heading' }]
        }));
        const changes: FileChange[] = [];
        vi.mocked(applyFileChanges).mockImplementation(
          async ({ changesProvider }) => {
            if (typeof changesProvider !== 'function') {
              return;
            }

            const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
            changes.push(...(await resolveValue(changesProvider, { abortSignal, content: CONTENT }) ?? []));
          }
        );

        await updateFileUrlLinksInFile({
          app,
          pathOrFile: 'note.md',
          pluginNoticeComponent: null,
          resourceLockComponent,
          shouldSkipReferencesInHeadings: true
        });

        expect(changes.map((change) => change.oldContent)).toEqual(['[a](file:///F:%5Cx.txt)']);
      });
    });

    /*
     * `[[a]] [[b]] [[c]]` again, with the caller excluding `b`.
     */
    describe('caller exclusion', () => {
      function createSkipBPredicate(): ReturnType<typeof vi.fn<(reference: Reference) => boolean>> {
        return vi.fn((reference: Reference) => reference.link === 'b');
      }

      function captureContentChanges(): FileChange[] {
        const changes: FileChange[] = [];
        vi.mocked(applyContentChanges).mockImplementation(
          async ({ changesProvider, content }) => {
            if (typeof changesProvider === 'function') {
              changes.push(...(await (changesProvider as () => Promise<FileChange[] | null>)() ?? []));
            }
            return content;
          }
        );
        return changes;
      }

      function captureFileChanges(): FileChange[] {
        const changes: FileChange[] = [];
        vi.mocked(applyFileChanges).mockImplementation(
          async ({ changesProvider }) => {
            if (typeof changesProvider !== 'function') {
              return;
            }

            const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
            changes.push(...(await resolveValue(changesProvider, { abortSignal, content: CONTENT }) ?? []));
          }
        );
        return changes;
      }

      function createFileUrlCache(content: string): CachedMetadataEx {
        const externalLinks = parseLinks(content)
          .filter((parseLinkResult) => parseLinkResult.isExternal)
          .map((parseLinkResult) => toParseLinkReference({ content, parseLinkResult }));
        return castTo<CachedMetadataEx>({
          externalLinks,
          features: [
            CachedMetadataExFeature.Native,
            CachedMetadataExFeature.ExternalLinks,
            CachedMetadataExFeature.FrontmatterExternalLinks,
            CachedMetadataExFeature.MultiValueFrontmatterExternalLinks
          ],
          frontmatterExternalLinks: [],
          headings: undefined,
          links: undefined,
          multiValueFrontmatterExternalLinks: [],
          sections: undefined
        });
      }

      it('should not call the converter for an excluded link in editReferencesInContent', async () => {
        vi.mocked(parseMetadata).mockResolvedValue(createThreeLinkCache());
        const changes = captureContentChanges();
        const referenceConverter = createLinkConverter();
        const shouldSkipReference = createSkipBPredicate();

        await editReferencesInContent({
          app,
          content: CONTENT,
          referenceConverter,
          shouldSkipReference
        });

        expect(shouldSkipReference.mock.calls.map((call) => call[0].link)).toEqual(['a', 'b', 'c']);
        expect(referenceConverter.mock.calls.map((call) => call[0].link)).toEqual(['a', 'c']);
        expect(changes.map((change) => change.oldContent)).toEqual(['[[a]]', '[[c]]']);
      });

      it('should not call the predicate for a link the heading skip already left alone', async () => {
        vi.mocked(parseMetadata).mockResolvedValue(castTo<CachedMetadataEx>({
          ...createThreeLinkCache(),
          sections: [{ position: { end: { col: 5, line: 0, offset: 5 }, start: { col: 0, line: 0, offset: 0 } }, type: 'heading' }]
        }));
        const referenceConverter = createLinkConverter();
        const shouldSkipReference = createSkipBPredicate();

        await editReferencesInContent({
          app,
          content: CONTENT,
          referenceConverter,
          shouldSkipReference,
          shouldSkipReferencesInHeadings: true
        });

        expect(shouldSkipReference.mock.calls.map((call) => call[0].link)).toEqual(['b', 'c']);
        expect(referenceConverter.mock.calls.map((call) => call[0].link)).toEqual(['c']);
      });

      it('should not call the converter for an excluded link in editReferences', async () => {
        mockApplyFileChangesToInvokeProvider();
        vi.mocked(getCacheSafe).mockResolvedValue(createThreeLinkCache());
        const referenceConverter = createLinkConverter();

        await editReferences({
          app,
          pathOrFile: 'note.md',
          pluginNoticeComponent: null,
          referenceConverter,
          resourceLockComponent,
          shouldSkipReference: createSkipBPredicate()
        });

        expect(referenceConverter.mock.calls.map((call) => call[0].link)).toEqual(['a', 'c']);
      });

      it('should forward the predicate from updateReferencesInFile', async () => {
        vi.mocked(getCacheSafe).mockResolvedValue(createThreeLinkCache());
        const changes = captureFileChanges();

        await updateReferencesInFile({
          app,
          newSourcePathOrFile: 'note.md',
          pluginNoticeComponent: null,
          resourceLockComponent,
          shouldSkipReference: createSkipBPredicate()
        });

        expect(changes.map((change) => change.oldContent)).toEqual(['[[a]]', '[[c]]']);
      });

      it('should forward the predicate from updateReferencesInContent', async () => {
        vi.mocked(parseMetadata).mockResolvedValue(createThreeLinkCache());
        const changes = captureContentChanges();

        await updateReferencesInContent({
          app,
          content: CONTENT,
          newSourcePathOrFile: 'note.md',
          shouldSkipReference: createSkipBPredicate()
        });

        expect(changes.map((change) => change.oldContent)).toEqual(['[[a]]', '[[c]]']);
      });

      it('should forward the predicate from updateFileUrlLinksInContent', async () => {
        const content = '[a](file:///F:%5Cx.txt) [b](file:///F:%5Cy.txt)';
        vi.mocked(parseMetadata).mockResolvedValue(createFileUrlCache(content));
        const changes = captureContentChanges();

        await updateFileUrlLinksInContent({
          app,
          content,
          shouldSkipReference: (reference) => reference.original.startsWith('[a]')
        });

        expect(changes.map((change) => change.oldContent)).toEqual(['[b](file:///F:%5Cy.txt)']);
      });

      it('should forward the predicate from updateFileUrlLinksInFile', async () => {
        vi.mocked(getCacheSafe).mockResolvedValue(createFileUrlCache('[a](file:///F:%5Cx.txt) [b](file:///F:%5Cy.txt)'));
        const changes = captureFileChanges();

        await updateFileUrlLinksInFile({
          app,
          pathOrFile: 'note.md',
          pluginNoticeComponent: null,
          resourceLockComponent,
          shouldSkipReference: (reference) => reference.original.startsWith('[b]')
        });

        expect(changes.map((change) => change.oldContent)).toEqual(['[a](file:///F:%5Cx.txt)']);
      });

      it('should treat a null predicate like an absent one in editReferencesInContent', async () => {
        vi.mocked(parseMetadata).mockResolvedValue(createThreeLinkCache());
        const changes = captureContentChanges();
        const referenceConverter = createLinkConverter();

        await editReferencesInContent({
          app,
          content: CONTENT,
          referenceConverter,
          shouldSkipReference: null
        });

        expect(referenceConverter.mock.calls.map((call) => call[0].link)).toEqual(['a', 'b', 'c']);
        expect(changes.map((change) => change.oldContent)).toEqual(['[[a]]', '[[b]]', '[[c]]']);
      });

      it('should forward a null predicate from updateReferencesInFile like an absent one', async () => {
        vi.mocked(getCacheSafe).mockResolvedValue(createThreeLinkCache());
        const changes = captureFileChanges();

        await updateReferencesInFile({
          app,
          newSourcePathOrFile: 'note.md',
          pluginNoticeComponent: null,
          resourceLockComponent,
          shouldSkipReference: null
        });

        expect(changes.map((change) => change.oldContent)).toEqual(['[[a]]', '[[b]]', '[[c]]']);
      });
    });
  });

  describe('reference definitions', () => {
    /**
     * `[[t]]` spans 0-5; the definitions `[a]: A.md` (6-15), `[b]: B.md` (16-25) and `[c]: C.md` (26-35) follow,
     * one per line, and the metadata of `c` is stale.
     */
    const DEFINITIONS_CONTENT = '[[t]]\n[a]: A.md\n[b]: B.md\n[c]: C.md';

    function createDefinition(id: string, link: string, line: number): ReferenceLinkCache {
      const startOffset = 6 + (line - 1) * 10;
      return {
        id,
        link,
        position: {
          end: { col: 9, line, offset: startOffset + 9 },
          start: { col: 0, line, offset: startOffset }
        }
      };
    }

    function createDefinitionsCache(): CachedMetadataEx {
      return castTo<CachedMetadataEx>({
        embeds: undefined,
        frontmatterLinks: undefined,
        links: [{
          displayText: 't',
          link: 't',
          original: '[[t]]',
          position: { end: { col: 5, line: 0, offset: 5 }, start: { col: 0, line: 0, offset: 0 } }
        }],
        referenceLinks: [
          createDefinition('a', 'A.md', 1),
          createDefinition('b', 'B.md', 2),
          createDefinition('c', 'Stale.md', 3)
        ],
        sections: undefined
      });
    }

    function createDefinitionConverter(): ReturnType<typeof vi.fn<(definition: ReferenceLinkCache) => string | undefined>> {
      return vi.fn((definition: ReferenceLinkCache) => definition.id === 'b' ? undefined : `New ${definition.link}`);
    }

    function captureContentChanges(): FileChange[] {
      const capturedChanges: FileChange[] = [];
      vi.mocked(applyContentChanges).mockImplementation(async ({ changesProvider, content }) => {
        if (typeof changesProvider === 'function') {
          capturedChanges.push(...(await (changesProvider as () => Promise<FileChange[]>)()));
        }
        return content;
      });
      return capturedChanges;
    }

    it('should leave every definition unchanged without a definition converter', async () => {
      vi.mocked(parseMetadata).mockResolvedValue(createDefinitionsCache());
      const capturedChanges = captureContentChanges();

      await editReferencesInContent({ app, content: DEFINITIONS_CONTENT, referenceConverter: () => '[[u]]' });

      expect(capturedChanges.map((change) => change.oldContent)).toEqual(['[[t]]']);
    });

    it('should rewrite the destinations the converter returns, skipping undefined and stale ones', async () => {
      vi.mocked(parseMetadata).mockResolvedValue(createDefinitionsCache());
      const capturedChanges = captureContentChanges();
      const referenceDefinitionConverter = createDefinitionConverter();

      await editReferencesInContent({
        app,
        content: DEFINITIONS_CONTENT,
        referenceConverter: () => '[[u]]',
        referenceDefinitionConverter
      });

      expect(referenceDefinitionConverter.mock.calls.map((call) => call[0].id)).toEqual(['a', 'b', 'c']);
      expect(capturedChanges.map((change) => [change.oldContent, change.newContent])).toEqual([
        ['[[t]]', '[[u]]'],
        ['A.md', '<New A.md>']
      ]);
    });

    it('should leave a link and a definition unchanged when their converters return null', async () => {
      vi.mocked(parseMetadata).mockResolvedValue(createDefinitionsCache());
      const capturedChanges = captureContentChanges();

      await editReferencesInContent({
        app,
        content: DEFINITIONS_CONTENT,
        referenceConverter: () => null,
        referenceDefinitionConverter: (definition) => definition.id === 'a' ? null : `New ${definition.link}`
      });

      expect(capturedChanges.map((change) => [change.oldContent, change.newContent])).toEqual([
        ['B.md', '<New B.md>']
      ]);
    });

    it('should not call the definition converter for a note without definitions', async () => {
      vi.mocked(parseMetadata).mockResolvedValue(castTo<CachedMetadataEx>({ links: undefined }));
      const referenceDefinitionConverter = createDefinitionConverter();

      await editReferencesInContent({ app, content: 'no links', referenceConverter: () => undefined, referenceDefinitionConverter });

      expect(referenceDefinitionConverter).not.toHaveBeenCalled();
    });

    it('should skip a definition outside the offset range without calling the converter', async () => {
      vi.mocked(parseMetadata).mockResolvedValue(createDefinitionsCache());
      captureContentChanges();
      const referenceDefinitionConverter = createDefinitionConverter();

      await editReferencesInContent({
        app,
        content: DEFINITIONS_CONTENT,
        offsetRange: { endOffset: 25, startOffset: 6 },
        referenceConverter: () => '[[u]]',
        referenceDefinitionConverter
      });

      expect(referenceDefinitionConverter.mock.calls.map((call) => call[0].id)).toEqual(['a', 'b']);
    });

    it('should rewrite definitions through editReferences against the content it reads', async () => {
      vi.mocked(getCacheSafe).mockResolvedValue(createDefinitionsCache());
      await app.vault.create('definitions.md', DEFINITIONS_CONTENT);
      let capturedChanges: FileChange[] | null = null;
      vi.mocked(applyFileChanges).mockImplementation(async ({ changesProvider }) => {
        const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
        capturedChanges = await resolveValue(changesProvider, { abortSignal, content: DEFINITIONS_CONTENT });
      });

      await editReferences({
        app,
        pathOrFile: 'definitions.md',
        pluginNoticeComponent: null,
        referenceConverter: () => undefined,
        referenceDefinitionConverter: createDefinitionConverter(),
        resourceLockComponent
      });

      expect(castTo<FileChange[]>(capturedChanges).map((change) => change.newContent)).toEqual(['<New A.md>']);
    });
  });

  describe('editBacklinks', () => {
    it('should process backlinks and invoke referenceConverter for matching links', async () => {
      const backlinkRef = {
        displayText: 'target',
        link: 'target',
        original: '[[target]]',
        position: { end: { col: 19, line: 1, offset: 19 }, start: { col: 7, line: 1, offset: 7 } }
      };
      vi.mocked(getBacklinksForFileSafe).mockResolvedValue(strictProxy<Awaited<ReturnType<typeof getBacklinksForFileSafe>>>({
        get: (key: string) => {
          return key === 'note.md' ? [backlinkRef] : null;
        },
        keys: () => ['note.md']
      }));

      // Wire up applyFileChanges to invoke changesProvider
      vi.mocked(applyFileChanges).mockImplementation(
        async ({ changesProvider }) => {
          if (typeof changesProvider !== 'function') {
            return;
          }

          const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
          await resolveValue(changesProvider, { abortSignal, content: '# Note\n[[target]]' });
        }
      );

      // getCacheSafe returns a cache whose links include the backlink reference
      vi.mocked(getCacheSafe).mockResolvedValue(castTo<CachedMetadataEx>({
        embeds: undefined,
        frontmatterLinks: undefined,
        links: [backlinkRef],
        sections: undefined
      }));

      const referenceConverter = vi.fn(() => '[[new-target]]');
      await editBacklinks({
        app,
        pathOrFile: 'target.md',
        pluginNoticeComponent: null,
        referenceConverter,
        resourceLockComponent
      });

      expect(applyFileChanges).toHaveBeenCalled();
      expect(referenceConverter).toHaveBeenCalled();
    });

    it('should skip links not in backlinks set', async () => {
      const backlinkRef = {
        displayText: 'target',
        link: 'target',
        original: '[[target]]',
        position: { end: { col: 19, line: 1, offset: 19 }, start: { col: 7, line: 1, offset: 7 } }
      };
      vi.mocked(getBacklinksForFileSafe).mockResolvedValue(strictProxy<Awaited<ReturnType<typeof getBacklinksForFileSafe>>>({
        get: () => [],
        keys: () => ['note.md']
      }));

      // Wire up applyFileChanges to invoke changesProvider
      vi.mocked(applyFileChanges).mockImplementation(
        async ({ changesProvider }) => {
          if (typeof changesProvider !== 'function') {
            return;
          }

          const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
          await resolveValue(changesProvider, { abortSignal, content: '# Note\n[[target]]' });
        }
      );

      vi.mocked(getCacheSafe).mockResolvedValue(castTo<CachedMetadataEx>({
        embeds: undefined,
        frontmatterLinks: undefined,
        links: [backlinkRef],
        sections: undefined
      }));

      const referenceConverter = vi.fn(() => '[[new-target]]');
      await editBacklinks({
        app,
        pathOrFile: 'target.md',
        pluginNoticeComponent: null,
        referenceConverter,
        resourceLockComponent
      });

      expect(applyFileChanges).toHaveBeenCalled();
      // referenceConverter should NOT be called because the link is not in the backlinks set
      expect(referenceConverter).not.toHaveBeenCalled();
    });

    it('should report progress once per backlink file with a running count and total', async () => {
      const backlinkRef = {
        displayText: 'target',
        link: 'target',
        original: '[[target]]',
        position: { end: { col: 19, line: 1, offset: 19 }, start: { col: 7, line: 1, offset: 7 } }
      };
      vi.mocked(getBacklinksForFileSafe).mockResolvedValue(strictProxy<Awaited<ReturnType<typeof getBacklinksForFileSafe>>>({
        get: () => [backlinkRef],
        keys: () => ['note-a.md', 'note-b.md', 'note-c.md']
      }));

      const linkUpdateProgressReporter = vi.fn();
      await editBacklinks({
        app,
        linkUpdateProgressReporter,
        pathOrFile: 'target.md',
        pluginNoticeComponent: null,
        referenceConverter: () => '[[new-target]]',
        resourceLockComponent
      });

      expect(linkUpdateProgressReporter.mock.calls).toEqual([
        [{ currentPath: 'note-a.md', processed: 1, total: 3 }],
        [{ currentPath: 'note-b.md', processed: 2, total: 3 }],
        [{ currentPath: 'note-c.md', processed: 3, total: 3 }]
      ]);
    });

    it('should not report progress when there are no backlink files', async () => {
      vi.mocked(getBacklinksForFileSafe).mockResolvedValue(strictProxy<Awaited<ReturnType<typeof getBacklinksForFileSafe>>>({
        keys: () => []
      }));

      const linkUpdateProgressReporter = vi.fn();
      await editBacklinks({
        app,
        linkUpdateProgressReporter,
        pathOrFile: 'target.md',
        pluginNoticeComponent: null,
        referenceConverter: () => '[[new-target]]',
        resourceLockComponent
      });

      expect(linkUpdateProgressReporter).not.toHaveBeenCalled();
    });
  });

  describe('buildBacklinksSnapshot', () => {
    const linkToA = {
      displayText: 'a',
      link: 'a',
      original: '[[a]]',
      position: { end: { col: 5, line: 1, offset: 12 }, start: { col: 0, line: 1, offset: 7 } }
    };
    const linkToB = {
      displayText: 'b',
      link: 'b',
      original: '[[b]]',
      position: { end: { col: 10, line: 1, offset: 17 }, start: { col: 5, line: 1, offset: 12 } }
    };

    it('should key the snapshot by the holder path and the link identity', () => {
      const snapshot = buildBacklinksSnapshot<string>({
        backlinks: new Map([['note.md', [linkToA]]]),
        payloadProvider: () => 'a.md'
      });

      expect([...snapshot.keys()]).toEqual(['note.md']);
      expect(snapshot.get('note.md')?.get(JSON.stringify(linkToA))).toBe('a.md');
    });

    it('should key the snapshot by the remapped holder path', () => {
      const snapshot = buildBacklinksSnapshot<undefined>({
        backlinks: new Map([['old.md', [linkToA]]]),
        pathRemapper: (backlinkPath) => backlinkPath === 'old.md' ? 'new.md' : backlinkPath,
        payloadProvider: () => undefined
      });

      expect([...snapshot.keys()]).toEqual(['new.md']);
    });

    it('should merge several targets into one entry per holder', () => {
      const snapshot = buildBacklinksSnapshot<string>({
        backlinks: new Map([['note.md', [linkToA]]]),
        payloadProvider: () => 'a.md'
      });
      buildBacklinksSnapshot<string>({
        backlinks: new Map([['note.md', [linkToB]]]),
        payloadProvider: () => 'b.md',
        target: snapshot
      });

      expect(snapshot.size).toBe(1);
      expect(snapshot.get('note.md')?.size).toBe(2);
      expect(snapshot.get('note.md')?.get(JSON.stringify(linkToB))).toBe('b.md');
    });

    it('should honour a custom referenceIdentityKeyProvider', () => {
      const snapshot = buildBacklinksSnapshot<undefined>({
        backlinks: new Map([['note.md', [linkToA]]]),
        payloadProvider: () => undefined,
        referenceIdentityKeyProvider: (reference) => reference.original
      });

      expect([...(snapshot.get('note.md') ?? new Map<string, undefined>()).keys()]).toEqual(['[[a]]']);
    });

    it('should key a merged target by the provider it was first built with', () => {
      function referenceIdentityKeyProvider(reference: Reference): string {
        return reference.original;
      }

      const snapshot = buildBacklinksSnapshot<undefined>({
        backlinks: new Map([['note.md', [linkToA]]]),
        payloadProvider: () => undefined,
        referenceIdentityKeyProvider
      });
      buildBacklinksSnapshot<undefined>({
        backlinks: new Map([['note.md', [linkToB]]]),
        payloadProvider: () => undefined,
        target: snapshot
      });

      expect([...(snapshot.get('note.md') ?? new Map<string, undefined>()).keys()]).toEqual(['[[a]]', '[[b]]']);
    });

    it('should throw when merging into a target built with a different provider', () => {
      const snapshot = buildBacklinksSnapshot<undefined>({
        backlinks: new Map([['note.md', [linkToA]]]),
        payloadProvider: () => undefined,
        referenceIdentityKeyProvider: (reference) => reference.original
      });

      expect(() =>
        buildBacklinksSnapshot<undefined>({
          backlinks: new Map([['note.md', [linkToB]]]),
          payloadProvider: () => undefined,
          referenceIdentityKeyProvider: (reference) => reference.link,
          target: snapshot
        })
      ).toThrow('buildBacklinksSnapshot was passed a referenceIdentityKeyProvider that differs');
    });

    it('should still record a holder that has no links', () => {
      const snapshot = buildBacklinksSnapshot<undefined>({
        backlinks: new Map<string, never[]>([['note.md', []]]),
        payloadProvider: () => undefined
      });

      expect([...snapshot.keys()]).toEqual(['note.md']);
      expect(snapshot.get('note.md')?.size).toBe(0);
    });
  });

  describe('editBacklinksSnapshot', () => {
    const linkToA = {
      displayText: 'a',
      link: 'a',
      original: '[[a]]',
      position: { end: { col: 5, line: 1, offset: 12 }, start: { col: 0, line: 1, offset: 7 } }
    };
    const linkToB = {
      displayText: 'b',
      link: 'b',
      original: '[[b]]',
      position: { end: { col: 10, line: 1, offset: 17 }, start: { col: 5, line: 1, offset: 12 } }
    };

    function mockFileWithLinks(links: typeof linkToA[]): void {
      vi.mocked(applyFileChanges).mockImplementation(
        async ({ changesProvider }) => {
          if (typeof changesProvider !== 'function') {
            return;
          }

          const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
          // Must equal the fixture content of `note.md`, or `editReferences` bails before reaching the converter.
          await resolveValue(changesProvider, { abortSignal, content: '# Note\n[[target]]' });
        }
      );

      vi.mocked(getCacheSafe).mockResolvedValue(castTo<CachedMetadataEx>({
        embeds: undefined,
        frontmatterLinks: undefined,
        links,
        sections: undefined
      }));
    }

    it('should hand the converter the payload captured for the link', async () => {
      mockFileWithLinks([linkToA]);
      const referenceConverter = vi.fn(() => '[[a-new]]');

      await editBacklinksSnapshot<string>({
        app,
        pluginNoticeComponent: null,
        referenceConverter,
        resourceLockComponent,
        snapshot: buildBacklinksSnapshot<string>({
          backlinks: new Map([['note.md', [linkToA]]]),
          payloadProvider: () => 'a.md'
        })
      });

      expect(referenceConverter).toHaveBeenCalledWith({ payload: 'a.md', reference: linkToA, sourcePath: 'note.md' });
    });

    it('should rewrite a holder that names several targets exactly once', async () => {
      mockFileWithLinks([linkToA, linkToB]);
      const snapshot = buildBacklinksSnapshot<string>({
        backlinks: new Map([['note.md', [linkToA]]]),
        payloadProvider: () => 'a.md'
      });
      buildBacklinksSnapshot<string>({
        backlinks: new Map([['note.md', [linkToB]]]),
        payloadProvider: () => 'b.md',
        target: snapshot
      });
      const referenceConverter = vi.fn(() => '[[new]]');

      await editBacklinksSnapshot<string>({
        app,
        pluginNoticeComponent: null,
        referenceConverter,
        resourceLockComponent,
        snapshot
      });

      // One `applyFileChanges` for the two targets is the whole point: the holder is opened once, not twice.
      expect(applyFileChanges).toHaveBeenCalledTimes(1);
      expect(referenceConverter).toHaveBeenCalledTimes(2);
      expect(referenceConverter).toHaveBeenCalledWith({ payload: 'a.md', reference: linkToA, sourcePath: 'note.md' });
      expect(referenceConverter).toHaveBeenCalledWith({ payload: 'b.md', reference: linkToB, sourcePath: 'note.md' });
    });

    it('should skip links absent from the snapshot by default', async () => {
      mockFileWithLinks([linkToA, linkToB]);
      const referenceConverter = vi.fn(() => '[[a-new]]');

      await editBacklinksSnapshot<undefined>({
        app,
        pluginNoticeComponent: null,
        referenceConverter,
        resourceLockComponent,
        snapshot: buildBacklinksSnapshot<undefined>({
          backlinks: new Map([['note.md', [linkToA]]]),
          payloadProvider: () => undefined
        })
      });

      expect(referenceConverter).toHaveBeenCalledTimes(1);
      expect(referenceConverter).toHaveBeenCalledWith({ payload: undefined, reference: linkToA, sourcePath: 'note.md' });
    });

    it('should show the converter unmatched links when shouldVisitUnmatchedReferences is true', async () => {
      mockFileWithLinks([linkToA, linkToB]);
      const referenceConverter = vi.fn(() => undefined);

      await editBacklinksSnapshot<string>({
        app,
        pluginNoticeComponent: null,
        referenceConverter,
        resourceLockComponent,
        shouldVisitUnmatchedReferences: true,
        snapshot: buildBacklinksSnapshot<string>({
          backlinks: new Map([['note.md', [linkToA]]]),
          payloadProvider: () => 'a.md'
        })
      });

      expect(referenceConverter).toHaveBeenCalledTimes(2);
      expect(referenceConverter).toHaveBeenCalledWith({ payload: undefined, reference: linkToB, sourcePath: 'note.md' });
    });

    it('should leave a link unchanged when the converter returns null', async () => {
      let capturedChanges: FileChange[] | null = null;
      vi.mocked(applyFileChanges).mockImplementation(async ({ changesProvider }) => {
        const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
        capturedChanges = await resolveValue(changesProvider, { abortSignal, content: '# Note\n[[target]]' });
      });
      vi.mocked(getCacheSafe).mockResolvedValue(castTo<CachedMetadataEx>({
        embeds: undefined,
        frontmatterLinks: undefined,
        links: [linkToA, linkToB],
        sections: undefined
      }));
      const referenceConverter = vi.fn(({ reference }: BacklinkConversionParams<string>) => reference === linkToA ? null : '[[b-new]]');

      await editBacklinksSnapshot<string>({
        app,
        pluginNoticeComponent: null,
        referenceConverter,
        resourceLockComponent,
        snapshot: buildBacklinksSnapshot<string>({
          backlinks: new Map([['note.md', [linkToA, linkToB]]]),
          payloadProvider: () => 'payload'
        })
      });

      expect(referenceConverter).toHaveBeenCalledTimes(2);
      expect(castTo<FileChange[]>(capturedChanges).map((change) => [change.oldContent, change.newContent])).toEqual([
        ['[[b]]', '[[b-new]]']
      ]);
    });

    it('should match links through a custom referenceIdentityKeyProvider', async () => {
      mockFileWithLinks([linkToA]);

      function referenceIdentityKeyProvider(reference: Reference): string {
        return reference.original;
      }

      const referenceConverter = vi.fn(() => '[[a-new]]');

      await editBacklinksSnapshot<undefined>({
        app,
        pluginNoticeComponent: null,
        referenceConverter,
        referenceIdentityKeyProvider,
        resourceLockComponent,
        snapshot: buildBacklinksSnapshot<undefined>({
          // A DIFFERENT object with the same `original`: only the custom key provider can match it.
          backlinks: new Map([['note.md', [{ ...linkToA, displayText: 'something else' }]]]),
          payloadProvider: () => undefined,
          referenceIdentityKeyProvider
        })
      });

      expect(referenceConverter).toHaveBeenCalledTimes(1);
    });

    it('should reuse the provider the snapshot was built with when none is passed', async () => {
      mockFileWithLinks([linkToA]);
      const referenceConverter = vi.fn(() => '[[a-new]]');

      await editBacklinksSnapshot<undefined>({
        app,
        pluginNoticeComponent: null,
        referenceConverter,
        resourceLockComponent,
        snapshot: buildBacklinksSnapshot<undefined>({
          // A DIFFERENT object with the same `original`: only the build-side provider can match it.
          backlinks: new Map([['note.md', [{ ...linkToA, displayText: 'something else' }]]]),
          payloadProvider: () => undefined,
          referenceIdentityKeyProvider: (reference) => reference.original
        })
      });

      expect(referenceConverter).toHaveBeenCalledTimes(1);
    });

    it('should throw when passed a provider that differs from the snapshot\'s', async () => {
      mockFileWithLinks([linkToA]);
      const referenceConverter = vi.fn(() => '[[a-new]]');

      await expect(editBacklinksSnapshot<undefined>({
        app,
        pluginNoticeComponent: null,
        referenceConverter,
        referenceIdentityKeyProvider: (reference) => reference.link,
        resourceLockComponent,
        snapshot: buildBacklinksSnapshot<undefined>({
          backlinks: new Map([['note.md', [linkToA]]]),
          payloadProvider: () => undefined,
          referenceIdentityKeyProvider: (reference) => reference.original
        })
      })).rejects.toThrow('editBacklinksSnapshot was passed a referenceIdentityKeyProvider that differs');
      expect(referenceConverter).not.toHaveBeenCalled();
    });

    it('should use a passed provider for a snapshot assembled by hand', async () => {
      mockFileWithLinks([linkToA]);
      const referenceConverter = vi.fn(() => '[[a-new]]');

      await editBacklinksSnapshot<undefined>({
        app,
        pluginNoticeComponent: null,
        referenceConverter,
        referenceIdentityKeyProvider: (reference) => reference.original,
        resourceLockComponent,
        snapshot: new Map([['note.md', new Map([['[[a]]', undefined]])]])
      });

      expect(referenceConverter).toHaveBeenCalledTimes(1);
    });
  });

  describe('updateReferencesInContent', () => {
    it('should call editReferencesInContent with convertLink callback', async () => {
      vi.mocked(parseMetadata).mockResolvedValue(castTo<CachedMetadataEx>({}));

      const result = await updateReferencesInContent({
        app,
        content: '# Note\n[[target]]',
        newSourcePathOrFile: 'note.md'
      });

      expect(result).toBeDefined();
    });

    it('should skip non-embed links when shouldUpdateEmbedOnlyLinks is true', async () => {
      vi.mocked(parseMetadata).mockResolvedValue(castTo<CachedMetadataEx>({
        embeds: undefined,
        frontmatterLinks: undefined,
        links: [{
          displayText: 'target',
          link: 'target',
          original: '[[target]]',
          position: { end: { col: 10, line: 0, offset: 10 }, start: { col: 0, line: 0, offset: 0 } }
        }],
        sections: undefined
      }));

      const result = await updateReferencesInContent({
        app,
        content: '[[target]]',
        newSourcePathOrFile: 'note.md',
        shouldUpdateEmbedOnlyLinks: true
      });

      expect(result).toBeDefined();
    });

    it('should invoke convertLink for matching links', async () => {
      vi.mocked(parseMetadata).mockResolvedValue(castTo<CachedMetadataEx>({
        embeds: undefined,
        frontmatterLinks: undefined,
        links: [{
          displayText: 'target',
          link: 'target',
          original: '[[target]]',
          position: { end: { col: 10, line: 0, offset: 10 }, start: { col: 0, line: 0, offset: 0 } }
        }],
        sections: undefined
      }));

      const result = await updateReferencesInContent({
        app,
        content: '[[target]]',
        newSourcePathOrFile: 'note.md'
      });

      expect(result).toBeDefined();
    });

    it('should forward linkPathFormat to convertLink', async () => {
      vi.mocked(parseMetadata).mockResolvedValue(castTo<CachedMetadataEx>({
        embeds: undefined,
        frontmatterLinks: undefined,
        links: [{
          displayText: 'target',
          link: 'target',
          original: '[[target]]',
          position: { end: { col: 10, line: 0, offset: 10 }, start: { col: 0, line: 0, offset: 0 } }
        }],
        sections: undefined
      }));

      let changes = null as FileChange[] | null;
      vi.mocked(applyContentChanges).mockImplementation(
        async ({ changesProvider, content }) => {
          if (typeof changesProvider === 'function') {
            changes = castTo<FileChange[]>(await (changesProvider as () => Promise<unknown>)());
          }
          return content;
        }
      );

      const params: UpdateReferencesInContentParams = {
        app,
        content: '[[target]]',
        newSourcePathOrFile: 'folder/other.md'
      };

      await updateReferencesInContent(params);
      expect(ensureNonNullable(changes).map((change) => change.newContent)).toEqual(['[[target]]']);

      await updateReferencesInContent({ ...params, linkPathFormat: LinkPathFormat.RelativePathToTheSource });
      expect(ensureNonNullable(changes).map((change) => change.newContent)).toEqual(['[[../target]]']);
    });

    it('should let linkSyntaxProvider decide the syntax per link, falling back to linkSyntax', async () => {
      vi.mocked(parseMetadata).mockResolvedValue(castTo<CachedMetadataEx>({
        embeds: undefined,
        frontmatterLinks: undefined,
        links: [{
          displayText: 'target',
          link: 'target',
          original: '[[target]]',
          position: { end: { col: 10, line: 0, offset: 10 }, start: { col: 0, line: 0, offset: 0 } }
        }],
        sections: undefined
      }));

      let changes = null as FileChange[] | null;
      vi.mocked(applyContentChanges).mockImplementation(
        async ({ changesProvider, content }) => {
          if (typeof changesProvider === 'function') {
            changes = castTo<FileChange[]>(await (changesProvider as () => Promise<unknown>)());
          }
          return content;
        }
      );

      const params: UpdateReferencesInContentParams = {
        app,
        content: '[[target]]',
        linkSyntax: LinkSyntax.Markdown,
        newSourcePathOrFile: 'folder/other.md'
      };

      const linkSyntaxProvider = vi.fn((): LinkSyntax | null => LinkSyntax.Wikilink);
      await updateReferencesInContent({ ...params, linkSyntaxProvider });
      expect(linkSyntaxProvider).toHaveBeenCalledWith(expect.objectContaining({ original: '[[target]]' }));
      expect(ensureNonNullable(changes).map((change) => change.newContent)).toEqual(['[[target]]']);

      linkSyntaxProvider.mockReturnValue(null);
      await updateReferencesInContent({ ...params, linkSyntaxProvider });
      expect(ensureNonNullable(changes).map((change) => change.newContent)).toEqual(['[target](target.md)']);
    });

    it.each(SHAPING_PARAMS_CASES)('should forward $title to convertLink', async (shapingParamsCase) => {
      vi.mocked(parseMetadata).mockResolvedValue(castTo<CachedMetadataEx>({
        embeds: undefined,
        frontmatterLinks: undefined,
        links: [createShapingParamsCaseLink(shapingParamsCase)],
        sections: undefined
      }));

      let changes = null as FileChange[] | null;
      vi.mocked(applyContentChanges).mockImplementation(
        async ({ changesProvider, content }) => {
          if (typeof changesProvider === 'function') {
            changes = castTo<FileChange[]>(await (changesProvider as () => Promise<unknown>)());
          }
          return content;
        }
      );

      const params: UpdateReferencesInContentParams = {
        app,
        content: shapingParamsCase.originalLink,
        newSourcePathOrFile: shapingParamsCase.sourcePath,
        ...shapingParamsCase.baseParams
      };

      await updateReferencesInContent(params);
      expect(ensureNonNullable(changes).map((change) => change.newContent)).toEqual([shapingParamsCase.expectedOmitted]);

      await updateReferencesInContent({ ...params, ...shapingParamsCase.shapingParams });
      expect(ensureNonNullable(changes).map((change) => change.newContent)).toEqual([shapingParamsCase.expectedForced]);
    });

    it('should reject with the abort reason when abortSignal is already aborted', async () => {
      const abortController = new AbortController();
      const reason = new Error('aborted by the caller');
      abortController.abort(reason);

      await expect(updateReferencesInContent({
        abortSignal: abortController.signal,
        app,
        content: '[[target]]',
        newSourcePathOrFile: 'folder/other.md'
      })).rejects.toBe(reason);
      expect(applyContentChanges).not.toHaveBeenCalled();
    });

    it('should pass abortSignal through to the content changes', async () => {
      vi.mocked(parseMetadata).mockResolvedValue(castTo<CachedMetadataEx>({
        embeds: undefined,
        frontmatterLinks: undefined,
        links: [{
          displayText: 'target',
          link: 'target',
          original: '[[target]]',
          position: { end: { col: 10, line: 0, offset: 10 }, start: { col: 0, line: 0, offset: 0 } }
        }],
        sections: undefined
      }));
      vi.mocked(applyContentChanges).mockResolvedValue('[[target]]');

      const abortController = new AbortController();
      await updateReferencesInContent({
        abortSignal: abortController.signal,
        app,
        content: '[[target]]',
        newSourcePathOrFile: 'folder/other.md'
      });
      expect(applyContentChanges).toHaveBeenCalledWith(expect.objectContaining({ abortSignal: abortController.signal }));
    });
  });

  describe('updateReferencesInFile', () => {
    it('should call editReferences for markdown files', async () => {
      await updateReferencesInFile({
        app,
        newSourcePathOrFile: 'note.md',
        pluginNoticeComponent: null,
        resourceLockComponent
      });

      expect(applyFileChanges).toHaveBeenCalled();
    });

    it('should return early for canvas files when Canvas plugin is disabled', async () => {
      app.internalPlugins = strictProxy<InternalPlugins>({
        getEnabledPluginById: castTo<InternalPlugins['getEnabledPluginById']>(vi.fn(() => null))
      });

      const canvasApp = (
        App.createConfigured__({
          files: { 'canvas.canvas': '{}' }
        })
      ).asOriginalType__();
      canvasApp.internalPlugins = strictProxy<InternalPlugins>({
        getEnabledPluginById: vi.fn(() => null)
      });
      const canvasFile = ensureNonNullable(canvasApp.vault.getFileByPath('canvas.canvas'));
      canvasFile.extension = 'canvas';

      await updateReferencesInFile({
        app: canvasApp,
        newSourcePathOrFile: canvasFile,
        pluginNoticeComponent: null,
        resourceLockComponent
      });

      expect(applyFileChanges).not.toHaveBeenCalled();
    });

    it('should skip links when shouldUpdateEmbedOnlyLinks does not match', async () => {
      vi.mocked(applyFileChanges).mockImplementation(
        async ({ changesProvider }) => {
          if (typeof changesProvider !== 'function') {
            return;
          }

          const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
          await resolveValue(changesProvider, { abortSignal, content: '# Note\n[[target]]' });
        }
      );
      vi.mocked(getCacheSafe).mockResolvedValue(castTo<CachedMetadataEx>({
        embeds: undefined,
        frontmatterLinks: undefined,
        links: [{
          displayText: 'target',
          link: 'target',
          original: '[[target]]',
          position: { end: { col: 19, line: 1, offset: 19 }, start: { col: 7, line: 1, offset: 7 } }
        }],
        sections: undefined
      }));

      await updateReferencesInFile({
        app,
        newSourcePathOrFile: 'note.md',
        pluginNoticeComponent: null,
        resourceLockComponent,
        shouldUpdateEmbedOnlyLinks: true
      });

      expect(applyFileChanges).toHaveBeenCalled();
    });

    it('should invoke convertLink for matching links', async () => {
      vi.mocked(applyFileChanges).mockImplementation(
        async ({ changesProvider }) => {
          if (typeof changesProvider !== 'function') {
            return;
          }

          const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
          await resolveValue(changesProvider, { abortSignal, content: '# Note\n[[target]]' });
        }
      );
      vi.mocked(getCacheSafe).mockResolvedValue(castTo<CachedMetadataEx>({
        embeds: undefined,
        frontmatterLinks: undefined,
        links: [{
          displayText: 'target',
          link: 'target',
          original: '[[target]]',
          position: { end: { col: 19, line: 1, offset: 19 }, start: { col: 7, line: 1, offset: 7 } }
        }],
        sections: undefined
      }));

      await updateReferencesInFile({
        app,
        newSourcePathOrFile: 'note.md',
        pluginNoticeComponent: null,
        resourceLockComponent
      });

      expect(applyFileChanges).toHaveBeenCalled();
    });

    it('should forward linkPathFormat to convertLink', async () => {
      vi.mocked(getCacheSafe).mockResolvedValue(castTo<CachedMetadataEx>({
        embeds: undefined,
        frontmatterLinks: undefined,
        links: [{
          displayText: 'target',
          link: 'target',
          original: '[[target]]',
          position: { end: { col: 10, line: 0, offset: 10 }, start: { col: 0, line: 0, offset: 0 } }
        }],
        sections: undefined
      }));

      let changes = null as FileChange[] | null;
      vi.mocked(applyFileChanges).mockImplementation(
        async ({ changesProvider }) => {
          if (typeof changesProvider !== 'function') {
            return;
          }

          const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
          changes = castTo<FileChange[]>(await resolveValue(changesProvider, { abortSignal, content: '# Other' }));
        }
      );

      const params: UpdateReferencesInFileParams = {
        app,
        newSourcePathOrFile: 'folder/other.md',
        pluginNoticeComponent: null,
        resourceLockComponent
      };

      await updateReferencesInFile(params);
      expect(ensureNonNullable(changes).map((change) => change.newContent)).toEqual(['[[target]]']);

      await updateReferencesInFile({ ...params, linkPathFormat: LinkPathFormat.RelativePathToTheSource });
      expect(ensureNonNullable(changes).map((change) => change.newContent)).toEqual(['[[../target]]']);
    });

    it('should let linkSyntaxProvider decide the syntax per link, falling back to linkSyntax', async () => {
      const link = {
        displayText: 'target',
        link: 'target',
        original: '[[target]]',
        position: { end: { col: 10, line: 0, offset: 10 }, start: { col: 0, line: 0, offset: 0 } }
      };
      vi.mocked(getCacheSafe).mockResolvedValue(castTo<CachedMetadataEx>({
        embeds: undefined,
        frontmatterLinks: undefined,
        links: [link],
        sections: undefined
      }));

      let changes = null as FileChange[] | null;
      vi.mocked(applyFileChanges).mockImplementation(
        async ({ changesProvider }) => {
          if (typeof changesProvider !== 'function') {
            return;
          }

          const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
          changes = castTo<FileChange[]>(await resolveValue(changesProvider, { abortSignal, content: '# Other' }));
        }
      );

      const params: UpdateReferencesInFileParams = {
        app,
        linkSyntax: LinkSyntax.Markdown,
        newSourcePathOrFile: 'folder/other.md',
        pluginNoticeComponent: null,
        resourceLockComponent
      };

      const linkSyntaxProvider = vi.fn((): LinkSyntax | null => LinkSyntax.Wikilink);
      await updateReferencesInFile({ ...params, linkSyntaxProvider });
      expect(linkSyntaxProvider).toHaveBeenCalledWith(expect.objectContaining({ original: link.original }));
      expect(ensureNonNullable(changes).map((change) => change.newContent)).toEqual(['[[target]]']);

      linkSyntaxProvider.mockReturnValue(null);
      await updateReferencesInFile({ ...params, linkSyntaxProvider });
      expect(ensureNonNullable(changes).map((change) => change.newContent)).toEqual(['[target](target.md)']);
    });

    it.each(SHAPING_PARAMS_CASES)('should forward $title to convertLink', async (shapingParamsCase) => {
      vi.mocked(getCacheSafe).mockResolvedValue(castTo<CachedMetadataEx>({
        embeds: undefined,
        frontmatterLinks: undefined,
        links: [createShapingParamsCaseLink(shapingParamsCase)],
        sections: undefined
      }));

      // Here `editReferences` bails out unless the content handed to the provider matches what the vault holds.
      // Read it back rather than passing the link text.
      const sourceContent = await app.vault.cachedRead(ensureNonNullable(app.vault.getFileByPath(shapingParamsCase.sourcePath)));

      let changes = null as FileChange[] | null;
      vi.mocked(applyFileChanges).mockImplementation(
        async ({ changesProvider }) => {
          if (typeof changesProvider !== 'function') {
            return;
          }

          const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
          changes = castTo<FileChange[]>(await resolveValue(changesProvider, { abortSignal, content: sourceContent }));
        }
      );

      const params: UpdateReferencesInFileParams = {
        app,
        newSourcePathOrFile: shapingParamsCase.sourcePath,
        pluginNoticeComponent: null,
        resourceLockComponent,
        ...shapingParamsCase.baseParams
      };

      await updateReferencesInFile(params);
      expect(ensureNonNullable(changes).map((change) => change.newContent)).toEqual([shapingParamsCase.expectedOmitted]);

      await updateReferencesInFile({ ...params, ...shapingParamsCase.shapingParams });
      expect(ensureNonNullable(changes).map((change) => change.newContent)).toEqual([shapingParamsCase.expectedForced]);
    });
  });

  describe('GenerateMarkdownLinkDefaultParamsComponent', () => {
    it('should apply registered default params while loaded and stop applying them after unload', () => {
      const component = new GenerateMarkdownLinkDefaultParamsComponent({
        getDefaultParams(): Partial<GenerateMarkdownLinkParams> {
          return {
            shouldUseLeadingSlashForAbsolutePaths: true
          };
        }
      });
      component.load();

      const result = generateMarkdownLink({
        app,
        linkPathFormat: LinkPathFormat.AbsolutePathInVault,
        linkSyntax: LinkSyntax.Wikilink,
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'target.md'
      });
      expect(result).toContain('/');

      component.unload();

      const result2 = generateMarkdownLink({
        app,
        linkPathFormat: LinkPathFormat.AbsolutePathInVault,
        linkSyntax: LinkSyntax.Wikilink,
        sourcePathOrFile: 'note.md',
        targetPathOrFile: 'target.md'
      });
      expect(result2).toBe('[[target]]');
    });

    it('should survive the bulk update path, which forwards every shaping param it did not receive', () => {
      const component = new GenerateMarkdownLinkDefaultParamsComponent({
        getDefaultParams(): Partial<GenerateMarkdownLinkParams> {
          return {
            shouldUseLeadingSlashForAbsolutePaths: true
          };
        }
      });
      component.load();

      // Here `updateLink` names all six shaping params, so the ones the caller omitted arrive as own keys.
      // Those keys hold `undefined` and must not overwrite the registered default.
      const result = updateLink({
        app,
        linkPathFormat: LinkPathFormat.AbsolutePathInVault,
        newSourcePathOrFile: 'note.md',
        newTargetPathOrFile: 'folder/same.md',
        reference: castTo<Reference>({ displayText: 'same', link: 'same', original: '[[same]]' })
      });
      expect(result).toBe('[[/folder/same]]');

      component.unload();
    });
  });

  describe('getFileChanges canvas path', () => {
    const CANVAS_CONTENT = JSON.stringify({ edges: [], nodes: [{ file: 'target.md', id: '1', type: 'file' }] });

    async function collectCanvasChanges(params: Partial<Parameters<typeof editReferences>[0]>): Promise<null | readonly FileChange[]> {
      const canvasApp = (
        App.createConfigured__({
          files: {
            'target.md': '# Target',
            // The file on disk is deliberately NOT what the changes provider is handed: the references must come from
            // the content `applyFileChanges` passes, never from a separate read.
            'test.canvas': '{"nodes":[]}'
          }
        })
      ).asOriginalType__();
      const canvasFile = ensureNonNullable(canvasApp.vault.getFileByPath('test.canvas'));
      canvasFile.extension = 'canvas';

      let changes: null | readonly FileChange[] = null;
      vi.mocked(applyFileChanges).mockImplementation(
        async ({ changesProvider }) => {
          const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
          changes = await resolveValue(changesProvider, { abortSignal, content: CANVAS_CONTENT });
        }
      );

      await editReferences({
        app: canvasApp,
        pathOrFile: canvasFile,
        pluginNoticeComponent: null,
        referenceConverter: () => 'new-target.md',
        resourceLockComponent,
        ...params
      });

      return changes;
    }

    it('should read a canvas holder\'s references from the content, not from the metadata cache', async () => {
      const referenceConverter = vi.fn(() => 'new-target.md');
      const changes = await collectCanvasChanges({ referenceConverter });

      expect(getCacheSafe).not.toHaveBeenCalled();
      expect(referenceConverter).toHaveBeenCalledWith(
        expect.objectContaining({ isCanvas: true, key: 'nodes.0.file', link: 'target.md', nodeIndex: 0, type: 'file' }),
        expect.anything()
      );
      expect(changes).toEqual([expect.objectContaining({ newContent: 'new-target.md', oldContent: 'target.md' })]);
    });

    it('should skip a canvas reference the caller excludes', async () => {
      const referenceConverter = vi.fn(() => 'new-target.md');
      const changes = await collectCanvasChanges({ referenceConverter, shouldSkipReference: () => true });

      expect(referenceConverter).not.toHaveBeenCalled();
      expect(changes).toEqual([]);
    });

    it('should skip every canvas reference when an offset range is given, since none carries a position', async () => {
      const referenceConverter = vi.fn(() => 'new-target.md');
      const changes = await collectCanvasChanges({ offsetRange: { endOffset: 1000, startOffset: 0 }, referenceConverter });

      expect(referenceConverter).not.toHaveBeenCalled();
      expect(changes).toEqual([]);
    });
  });
});
