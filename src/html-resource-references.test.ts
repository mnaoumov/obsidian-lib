import type {
  App,
  TFile
} from 'obsidian';
import type { Mock } from 'vitest';

import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import {
  getHtmlResourceLinkpath,
  getHtmlResourceSrc,
  isVaultResourceSrc,
  resolveHtmlResourceSrc
} from './html-resource-references.ts';

const NO_BREAK_SPACE = '\u{A0}';
const COMBINING_ACUTE_ACCENT = '\u{301}';
const LATIN_SMALL_E_WITH_ACUTE = '\u{E9}';

describe('getHtmlResourceSrc', () => {
  it.each([
    ['<img src="./x.png">', './x.png'],
    ['<img alt="a" src=\'../x.png\' width="10" />', '../x.png'],
    ['<audio src="a.mp3" controls>', 'a.mp3'],
    ['<video src="v.mp4">', 'v.mp4'],
    ['<source src="v.webm" type="video/webm">', 'v.webm'],
    ['<IMG SRC="Upper.png">', 'Upper.png'],
    ['<img src=bare.png>', 'bare.png'],
    ['<img src="">', '']
  ])('should read the src of %s', (tagHtml, expected) => {
    expect(getHtmlResourceSrc(tagHtml)).toBe(expected);
  });

  it('should decode character references', () => {
    expect(getHtmlResourceSrc('<img src="a&amp;b.png">')).toBe('a&b.png');
    expect(getHtmlResourceSrc('<img src="a&#32;b.png">')).toBe('a b.png');
  });

  it('should return null for a tag with no src', () => {
    expect(getHtmlResourceSrc('<img alt="x">')).toBeNull();
  });

  it('should return null for a tag that is not a resource tag', () => {
    expect(getHtmlResourceSrc('<iframe src="x.html">')).toBeNull();
    expect(getHtmlResourceSrc('<script src="x.js"></script>')).toBeNull();
    expect(getHtmlResourceSrc('<a href="x.png">')).toBeNull();
  });

  it('should return null for text that holds no tag', () => {
    expect(getHtmlResourceSrc('')).toBeNull();
    expect(getHtmlResourceSrc('plain text')).toBeNull();
  });
});

describe('isVaultResourceSrc', () => {
  it.each(['./x.png', '../x.png', 'x.png', 'folder/x.png', '/folder/x.png', './a:b.png', '../a:b.png'])('should accept %s', (src) => {
    expect(isVaultResourceSrc(src)).toBe(true);
  });

  it.each(['ftp://example.com/x.png', 'https://example.com/x.png', 'data:image/png;base64,AAAA', 'app://local/x.png', 'file:///C:/x.png', 'a:b.png'])(
    'should reject %s',
    (src) => {
      expect(isVaultResourceSrc(src)).toBe(false);
    }
  );
});

describe('getHtmlResourceLinkpath', () => {
  it('should decode percent-encoding once', () => {
    expect(getHtmlResourceLinkpath('my%20image.png')).toBe('my image.png');
    expect(getHtmlResourceLinkpath('%D0%BA%D0%BE%D1%82.png')).toBe('кот.png');
    expect(getHtmlResourceLinkpath('%25D0%25BA.png')).toBe('%D0%BA.png');
  });

  it('should keep reserved characters encoded, as decodeURI does', () => {
    expect(getHtmlResourceLinkpath('a%23b.png')).toBe('a%23b.png');
  });

  it('should fall back to the raw value on invalid percent-encoding', () => {
    expect(getHtmlResourceLinkpath('100%.png')).toBe('100%.png');
  });

  it('should turn no-break spaces into spaces and trim', () => {
    expect(getHtmlResourceLinkpath(`${NO_BREAK_SPACE}a${NO_BREAK_SPACE}b.png `)).toBe('a b.png');
    expect(getHtmlResourceLinkpath('%C2%A0a.png')).toBe('a.png');
  });

  it('should normalize to NFC', () => {
    expect(getHtmlResourceLinkpath(`e${COMBINING_ACUTE_ACCENT}.png`)).toBe(`${LATIN_SMALL_E_WITH_ACUTE}.png`);
  });
});

interface MockAppResult {
  readonly app: App;
  readonly getFirstLinkpathDestination: Mock<(linkpath: string) => null | TFile>;
}

describe('resolveHtmlResourceSrc', () => {
  function createApp(files: Record<string, TFile>): MockAppResult {
    const getFirstLinkpathDestination = vi.fn((linkpath: string): null | TFile => files[linkpath] ?? null);
    const app = strictProxy<App>({
      // eslint-disable-next-line unicorn/name-replacements -- Obsidian's own method name.
      metadataCache: castTo<App['metadataCache']>({ getFirstLinkpathDest: getFirstLinkpathDestination })
    });
    return { app, getFirstLinkpathDestination };
  }

  const file = castTo<TFile>({ path: 'notes/my image.png' });

  it('should resolve a vault reference through getFirstLinkpathDest with the normalized linkpath', () => {
    const { app, getFirstLinkpathDestination } = createApp({ './my image.png': file });
    expect(resolveHtmlResourceSrc({ app, sourcePath: 'notes/note.md', src: './my%20image.png' })).toEqual({
      file,
      isVaultReference: true,
      linkpath: './my image.png'
    });
    expect(getFirstLinkpathDestination).toHaveBeenCalledWith('./my image.png', 'notes/note.md');
  });

  it('should answer a null file for a broken vault reference', () => {
    const { app } = createApp({});
    expect(resolveHtmlResourceSrc({ app, sourcePath: 'note.md', src: 'missing.png' })).toEqual({
      file: null,
      isVaultReference: true,
      linkpath: 'missing.png'
    });
  });

  it.each(['https://example.com/x.png', 'data:image/png;base64,AAAA', 'app://local/x.png', ''])(
    'should answer not a vault reference for %j without asking the metadata cache',
    (src) => {
      const { app, getFirstLinkpathDestination } = createApp({});
      expect(resolveHtmlResourceSrc({ app, sourcePath: 'note.md', src })).toEqual({ isVaultReference: false });
      expect(getFirstLinkpathDestination).not.toHaveBeenCalled();
    }
  );
});
