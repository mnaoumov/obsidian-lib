import type { GenericObject } from '@mnaoumov/typescript-lib/type-guards';
import type { CustomArrayDict } from '@obsidian-typings/obsidian-public-latest';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import type {
  App,
  CachedMetadata,
  EventRef,
  FrontmatterLinkCache,
  Plugin,
  Reference,
  ReferenceCache,
  TAbstractFile,
  TFolder
} from 'obsidian';

import { dispose } from '@mnaoumov/typescript-lib/disposable';
import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import {
  assertNonNullable,
  ensureGenericObject,
  ensureNonNullable
} from '@mnaoumov/typescript-lib/type-guards';
import { ValueWrapper } from '@mnaoumov/typescript-lib/value-wrapper';
import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import { CustomArrayDictImpl } from '@obsidian-typings/obsidian-public-latest/implementations';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { RetryWithTimeoutNoticeParams } from './async-with-notice.ts';
import type {
  GetFileOrNullParams,
  GetFileParams,
  GetFolderParams,
  PathOrFile
} from './file-system.ts';
import type { FrontmatterLinkCacheWithOffsets } from './frontmatter-link-cache-with-offsets.ts';
import type { CachedMetadataEx } from './metadata-cache.ts';
import type {
  ParseLinkFrontmatterReference,
  ParseLinkFrontmatterReferenceWithOffsets,
  ParseLinkReference
} from './parse-link.ts';

import { retryWithTimeoutNotice } from './async-with-notice.ts';
import { getIndexedBacklinksForFile } from './backlink-index.ts';
import {
  getFile,
  getFileOrNull
} from './file-system.ts';
import { parseFrontmatter } from './frontmatter.ts';
import {
  ADVANCED_METADATA_CACHE_PLUGIN_ID,
  BACKLINK_CACHE_PLUGIN_ID,
  CachedMetadataExFeature,
  ensureMetadataCacheReady,
  getBacklinksForFileOrPath,
  getBacklinksForFileSafe,
  getCacheSafe,
  getFrontmatterSafe,
  getReferences,
  hasBacklinkCachePlugin,
  isCachedMetadataEx,
  isMetadataCacheReady,
  parseMetadata,
  registerFileCacheForNonExistingFile,
  registerFiles,
  unregisterFileCacheForNonExistingFile,
  unregisterFiles
} from './metadata-cache.ts';
import { getObsidianLibState } from './obsidian-lib-state.ts';
import {
  parseLink,
  toParseLinkReference
} from './parse-link.ts';
import { findPluginApi } from './plugin/plugin-api.ts';
import {
  readSafe,
  saveNote
} from './vault.ts';

interface PathHolder {
  readonly path: string;
}

vi.mock('./obsidian-lib-state.ts', () => ({
  getObsidianLibState: vi.fn((_key: string, defaultValue: unknown) => ({ value: defaultValue }))
}));

vi.mock('./async-with-notice.ts', () => ({
  retryWithTimeoutNotice: vi.fn()
}));

vi.mock('./backlink-index.ts', () => ({
  getIndexedBacklinksForFile: vi.fn()
}));

vi.mock('./plugin/plugin-api.ts', () => ({
  findPluginApi: vi.fn(() => null)
}));

vi.mock('./vault.ts', () => ({
  readSafe: vi.fn(),
  saveNote: vi.fn()
}));

vi.mock('./frontmatter.ts', () => ({
  parseFrontmatter: vi.fn()
}));

vi.mock('./i18n/i18n.ts', () => ({
  t: vi.fn(($function: (messages: GenericObject) => unknown) => {
    try {
      return $function({ obsidianLib: { metadataCache: { getBacklinksForFilePath: 'mock' } } });
    } catch {
      return 'mock-t';
    }
  })
}));

vi.mock('./file-system.ts', () => ({
  getFile: vi.fn((params: GetFileParams) => {
    const { pathOrFile } = params;
    return typeof pathOrFile === 'string' ? { deleted: true, name: pathOrFile.split('/').pop(), path: pathOrFile } : pathOrFile;
  }),
  getFileOrNull: vi.fn((params: GetFileOrNullParams) => {
    const { pathOrFile } = params;
    return typeof pathOrFile === 'string' ? { deleted: false, name: pathOrFile.split('/').pop(), path: pathOrFile, stat: { ctime: 0, mtime: 0, size: 0 } } : pathOrFile;
  }),
  getFolder: vi.fn((params: GetFolderParams) => ({ children: [], deleted: false, path: params.pathOrFolder })),
  getPath: vi.fn((_app: unknown, pathOrFile: unknown) => typeof pathOrFile === 'string' ? pathOrFile : (pathOrFile as PathHolder).path),
  isCanvasFile: vi.fn((pathOrFile: unknown) => (typeof pathOrFile === 'string' ? pathOrFile : (pathOrFile as PathHolder).path).endsWith('.canvas')),
  isFile: vi.fn((file: unknown) => file !== null && typeof file === 'object' && 'name' in (file as GenericObject) && !('children' in (file as GenericObject))),
  isPathOrFile: vi.fn((value: unknown) => typeof value === 'string')
}));

vi.mock('./frontmatter-link-cache-with-offsets.ts', () => ({
  isFrontmatterLinkCacheWithOffsets: vi.fn((reference: unknown) => {
    const r = reference as GenericObject;
    return r['startOffset'] !== undefined && r['endOffset'] !== undefined && r['key'] !== undefined;
  }),
  toFrontmatterLinkCacheWithOffsets: vi.fn((link: GenericObject) => {
    return link['startOffset'] === undefined || link['endOffset'] === undefined ? { ...link, endOffset: typeof link['original'] === 'string' ? link['original'].length : 0, startOffset: 0 } : link;
  })
}));

vi.mock('@obsidian-typings/obsidian-public-latest/implementations', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...(actual as object),
    CustomArrayDictImpl: class {
      public data = new Map<string, unknown[]>();
      public add(key: string, value: unknown): void {
        const array = this.data.get(key) ?? [];
        array.push(value);
        this.data.set(key, array);
      }

      public get(key: string): null | unknown[] {
        return this.data.get(key) ?? null;
      }

      public keys(): string[] {
        return [...this.data.keys()];
      }
    }
  };
});

let app: App;
const loadedPluginIds = new Set<string>();

beforeEach(() => {
  loadedPluginIds.clear();
  mockedFindPluginApi.mockReset();
  mockedFindPluginApi.mockReturnValue(null);
  app = createMockApp();
});

const mockedFindPluginApi = vi.mocked(findPluginApi);
const mockedGetFile = vi.mocked(getFile);
const mockedGetIndexedBacklinksForFile = vi.mocked(getIndexedBacklinksForFile);
const mockedGetFileOrNull = vi.mocked(getFileOrNull);
const mockedSaveNote = vi.mocked(saveNote);
const mockedRetryWithTimeoutNotice = vi.mocked(retryWithTimeoutNotice);
const mockedReadSafe = vi.mocked(readSafe);
const mockedParseFrontmatter = vi.mocked(parseFrontmatter);

interface FrontmatterLinkCacheEx extends FrontmatterLinkCache {
  readonly position?: undefined;
  readonly startOffset?: undefined;
}

interface FrontmatterLinkCacheWithOffsetsEx extends FrontmatterLinkCacheWithOffsets {
  readonly position?: undefined;
}

function createMockApp(): App {
  const fileMap: Record<string, TAbstractFile> = {};

  return strictProxy<App>({
    metadataCache: {
      computeFileMetadataAsync: vi.fn(),
      computeMetadataAsync: vi.fn(),
      fileCache: castTo(Object.create(null)),
      getBacklinksForFile: vi.fn(),
      getFileCache: vi.fn(),
      initialized: true,
      isCacheClean: vi.fn(() => true),
      metadataCache: castTo(Object.create(null)),
      off: vi.fn(),
      offref: vi.fn(),
      on: vi.fn(),
      onCleanCache: vi.fn((callback: () => void) => {
        callback();
      }),
      uniqueFileLookup: {
        add: vi.fn(),
        remove: vi.fn()
      }
    },
    plugins: {
      getPlugin: vi.fn((id: string): null | Plugin => loadedPluginIds.has(id) ? castTo<Plugin>({}) : null)
    },
    vault: {
      cachedRead: vi.fn(),
      fileMap,
      getAbstractFileByPath: (path: string): null | TAbstractFile => fileMap[path] ?? null
    }
  });
}

/**
 * Makes a reference in the shape `Advanced Canvas` 7.1.4 gives the links of a canvas text node.
 *
 * @param link - The link target.
 * @param nodeId - The id of the canvas node.
 * @param nodeIndex - The index of the canvas node, which that plugin stores as the end offset.
 * @returns The reference.
 */
function makeCanvasEntryReferenceCache(link: string, nodeId: string, nodeIndex: number): ReferenceCache {
  const position = {
    end: { col: 1, line: 0, offset: nodeIndex },
    nodeId,
    start: { col: 1, line: 0, offset: 0 }
  };
  return { link, original: `[[${link}]]`, position };
}

function makeFrontmatterLink(original: string, key: string): FrontmatterLinkCache {
  return strictProxy<FrontmatterLinkCacheEx>({
    displayText: original,
    key,
    link: original,
    original,
    position: undefined,
    startOffset: undefined
  });
}

function makeFrontmatterLinkWithOffsets(original: string, key: string, startOffset: number, endOffset: number): FrontmatterLinkCache {
  return strictProxy<FrontmatterLinkCacheWithOffsetsEx>({
    displayText: original,
    endOffset,
    key,
    link: original,
    original,
    position: undefined,
    startOffset
  });
}

function makeReferenceCache(original: string, startOffset: number): ReferenceCache {
  return {
    link: original,
    original,
    position: {
      end: { col: 0, line: 0, offset: startOffset + original.length },
      start: { col: 0, line: 0, offset: startOffset }
    }
  };
}

function setVaultEntry(targetApp: App, path: string, value: TAbstractFile): void {
  const fileMap = targetApp.vault.fileMap;
  fileMap[path] = value;
}

describe('isCachedMetadataEx', () => {
  it('should return true when features is present', () => {
    const cache: CachedMetadataEx = { features: [] };
    expect(isCachedMetadataEx(cache)).toBe(true);
  });

  it('should return false when features is absent', () => {
    const cache: CachedMetadata = {};
    expect(isCachedMetadataEx(cache)).toBe(false);
  });
});

describe('getReferences', () => {
  it('should return empty array for empty cache', () => {
    const cache: CachedMetadata = {};
    const result = getReferences({ cache });
    expect(result).toEqual([]);
  });

  it('should return links from cache.links only', () => {
    const reference = makeReferenceCache('[[note]]', 0);
    const cache: CachedMetadata = { links: [reference] };
    const result = getReferences({ cache });
    expect(result).toHaveLength(1);
    expect(result[0]).toBe(reference);
  });

  it('should return links from cache.embeds only', () => {
    const embed = makeReferenceCache('![[image.png]]', 10);
    const cache: CachedMetadata = { embeds: [embed] };
    const result = getReferences({ cache });
    expect(result).toHaveLength(1);
    expect(result[0]).toBe(embed);
  });

  it('should return links from cache.frontmatterLinks only', () => {
    const fmLink = makeFrontmatterLink('note', 'aliases');
    const cache: CachedMetadata = { frontmatterLinks: [fmLink] };
    const result = getReferences({ cache });
    expect(result).toHaveLength(1);
    expect(result[0]).toBe(fmLink);
  });

  it('should combine links, embeds, and frontmatterLinks', () => {
    const reference = makeReferenceCache('[[note]]', 0);
    const embed = makeReferenceCache('![[image.png]]', 20);
    const fmLink = makeFrontmatterLink('note', 'aliases');
    const cache: CachedMetadata = {
      embeds: [embed],
      frontmatterLinks: [fmLink],
      links: [reference]
    };
    const result = getReferences({ cache });
    expect(result).toHaveLength(3);
  });

  it('should deduplicate reference caches with same start offset', () => {
    const reference1 = makeReferenceCache('[[note]]', 0);
    const reference2 = makeReferenceCache('[[note]]', 0);
    const cache: CachedMetadata = { links: [reference1, reference2] };
    const result = getReferences({ cache });
    expect(result).toHaveLength(1);
  });

  it('should keep reference caches with different start offsets', () => {
    const reference1 = makeReferenceCache('[[note1]]', 0);
    const reference2 = makeReferenceCache('[[note2]]', 20);
    const cache: CachedMetadata = { links: [reference1, reference2] };
    const result = getReferences({ cache });
    expect(result).toHaveLength(2);
  });

  it('should keep canvas references that share a start offset but belong to different nodes', () => {
    const reference1 = makeCanvasEntryReferenceCache('note1', 'node1', 0);
    const reference2 = makeCanvasEntryReferenceCache('note2', 'node2', 1);
    const result = getReferences({ cache: { links: [reference1, reference2] } });
    expect(result).toEqual([reference1, reference2]);
  });

  it('should keep the same link of two canvas nodes', () => {
    const reference1 = makeCanvasEntryReferenceCache('note', 'node1', 0);
    const reference2 = makeCanvasEntryReferenceCache('note', 'node2', 1);
    const result = getReferences({ cache: { links: [reference1, reference2] } });
    expect(result).toEqual([reference1, reference2]);
  });

  it('should keep the same link of two canvas nodes that differ only in the node id', () => {
    const reference1 = makeCanvasEntryReferenceCache('note', 'node1', 0);
    const reference2 = makeCanvasEntryReferenceCache('note', 'node2', 0);
    const result = getReferences({ cache: { links: [reference1, reference2] } });
    expect(result).toEqual([reference1, reference2]);
  });

  it('should keep different links of one canvas node, which share their whole position', () => {
    const reference1 = makeCanvasEntryReferenceCache('note1', 'node1', 0);
    const reference2 = makeCanvasEntryReferenceCache('note2', 'node1', 0);
    const result = getReferences({ cache: { links: [reference1, reference2] } });
    expect(result).toEqual([reference1, reference2]);
  });

  it('should keep a link and an embed of the same note in one canvas node', () => {
    const link = makeCanvasEntryReferenceCache('note', 'node1', 0);
    const embed: ReferenceCache = { ...link, original: '![[note]]' };
    const result = getReferences({ cache: { embeds: [embed], links: [link] } });
    expect(result).toEqual([link, embed]);
  });

  it('should deduplicate canvas references that are the same in every part', () => {
    const reference1 = makeCanvasEntryReferenceCache('note', 'node1', 0);
    const reference2 = makeCanvasEntryReferenceCache('note', 'node1', 0);
    const result = getReferences({ cache: { links: [reference1, reference2] } });
    expect(result).toEqual([reference1]);
  });

  it('should deduplicate frontmatter links with same key and no offsets', () => {
    const fmLink1 = makeFrontmatterLink('note', 'aliases');
    const fmLink2 = makeFrontmatterLink('note', 'aliases');
    const cache: CachedMetadata = {
      frontmatterLinks: [fmLink1, fmLink2]
    };
    const result = getReferences({ cache });
    expect(result).toHaveLength(1);
  });

  it('should keep frontmatter links with different keys', () => {
    const fmLink1 = makeFrontmatterLink('note1', 'aliases');
    const fmLink2 = makeFrontmatterLink('note2', 'related');
    const cache: CachedMetadata = {
      frontmatterLinks: [fmLink1, fmLink2]
    };
    const result = getReferences({ cache });
    expect(result).toHaveLength(2);
  });

  it('should deduplicate frontmatter links with offsets when same key and same startOffset', () => {
    const fmLink1 = makeFrontmatterLinkWithOffsets('note', 'aliases', 0, 4);
    const fmLink2 = makeFrontmatterLinkWithOffsets('note', 'aliases', 0, 4);
    const cache: CachedMetadata = {
      frontmatterLinks: [fmLink1, fmLink2]
    };
    const result = getReferences({ cache });
    expect(result).toHaveLength(1);
  });

  it('should keep frontmatter links with offsets when different startOffsets', () => {
    const fmLink1 = makeFrontmatterLinkWithOffsets('note', 'aliases', 0, 4);
    const fmLink2 = makeFrontmatterLinkWithOffsets('other', 'aliases', 5, 10);
    const cache: CachedMetadata = {
      frontmatterLinks: [fmLink1, fmLink2]
    };
    const result = getReferences({ cache });
    expect(result).toHaveLength(2);
  });

  it('should not deduplicate a frontmatter link with offsets against one without offsets for same key', () => {
    const fmLinkWithOffsets = makeFrontmatterLinkWithOffsets('note', 'aliases', 0, 4);
    const fmLinkWithout = makeFrontmatterLink('note', 'aliases');
    const cache: CachedMetadata = {
      frontmatterLinks: [fmLinkWithOffsets, fmLinkWithout]
    };
    const result = getReferences({ cache });
    expect(result).toHaveLength(2);
  });

  it('should not deduplicate mixed types (reference + frontmatter)', () => {
    const referenceCache = makeReferenceCache('[[note]]', 0);
    const fmLink = makeFrontmatterLink('note', 'aliases');
    const cache: CachedMetadata = {
      frontmatterLinks: [fmLink],
      links: [referenceCache]
    };
    const result = getReferences({ cache });
    expect(result).toHaveLength(2);
  });
});

describe('getReferences selection', () => {
  it('should exclude body links when shouldIncludeLinks is false', () => {
    const reference = makeReferenceCache('[[note]]', 0);
    const cache: CachedMetadata = { links: [reference] };
    expect(getReferences({ cache, shouldIncludeLinks: false })).toEqual([]);
  });

  it('should exclude embeds when shouldIncludeEmbeds is false', () => {
    const embed = makeReferenceCache('![[image.png]]', 10);
    const cache: CachedMetadata = { embeds: [embed] };
    expect(getReferences({ cache, shouldIncludeEmbeds: false })).toEqual([]);
  });

  it('should exclude frontmatter links when shouldIncludeFrontmatterLinks is false', () => {
    const fmLink = makeFrontmatterLink('note', 'aliases');
    const cache: CachedMetadata = { frontmatterLinks: [fmLink] };
    expect(getReferences({ cache, shouldIncludeFrontmatterLinks: false })).toEqual([]);
  });
});

describe('getReferences external selection', () => {
  const content = '[x](file:///a.txt)';
  const parseLinkResult = parseLink(content);
  assertNonNullable(parseLinkResult);
  const externalLink: ParseLinkReference = toParseLinkReference({ content, parseLinkResult });
  const frontmatterExternalLink: ParseLinkFrontmatterReference = {
    key: 'url',
    link: parseLinkResult.url,
    original: parseLinkResult.raw,
    parseLinkResult
  };
  const multiValueFrontmatterExternalLink: ParseLinkFrontmatterReferenceWithOffsets = {
    endOffset: parseLinkResult.endOffset,
    key: 'urls',
    link: parseLinkResult.url,
    original: parseLinkResult.raw,
    parseLinkResult,
    startOffset: parseLinkResult.startOffset
  };
  const internalParseLinkResult = parseLink('[[note]]');
  assertNonNullable(internalParseLinkResult);
  const multiValueFrontmatterLink: ParseLinkFrontmatterReferenceWithOffsets = {
    endOffset: internalParseLinkResult.endOffset,
    key: 'notes',
    link: internalParseLinkResult.url,
    original: internalParseLinkResult.raw,
    parseLinkResult: internalParseLinkResult,
    startOffset: internalParseLinkResult.startOffset
  };

  it('should include body external links when the feature is present', () => {
    const cache: CachedMetadataEx = {
      externalLinks: [externalLink],
      features: [CachedMetadataExFeature.ExternalLinks]
    };
    expect(getReferences({ cache, shouldIncludeExternalLinks: true })).toContain(externalLink);
  });

  it('should throw for body external links when the feature is absent', () => {
    const cache: CachedMetadataEx = { features: [CachedMetadataExFeature.Native] };
    expect(() => getReferences({ cache, shouldIncludeExternalLinks: true })).toThrow('body external links');
  });

  it('should throw for body external links when the cache is not a CachedMetadataEx', () => {
    expect(() => getReferences({ cache: {}, shouldIncludeExternalLinks: true })).toThrow('body external links');
  });

  it('should include frontmatter external links when the feature is present', () => {
    const cache: CachedMetadataEx = {
      features: [CachedMetadataExFeature.FrontmatterExternalLinks],
      frontmatterExternalLinks: [frontmatterExternalLink]
    };
    expect(getReferences({ cache, shouldIncludeFrontmatterExternalLinks: true })).toContain(frontmatterExternalLink);
  });

  it('should throw for frontmatter external links when the feature is absent', () => {
    const cache: CachedMetadataEx = { features: [CachedMetadataExFeature.Native] };
    expect(() => getReferences({ cache, shouldIncludeFrontmatterExternalLinks: true })).toThrow('frontmatter external links');
  });

  it('should throw for frontmatter external links when the cache is not a CachedMetadataEx', () => {
    expect(() => getReferences({ cache: {}, shouldIncludeFrontmatterExternalLinks: true })).toThrow('frontmatter external links');
  });

  it('should include multi-value frontmatter external links when the feature is present', () => {
    const cache: CachedMetadataEx = {
      features: [CachedMetadataExFeature.MultiValueFrontmatterExternalLinks],
      multiValueFrontmatterExternalLinks: [multiValueFrontmatterExternalLink]
    };
    expect(getReferences({ cache, shouldIncludeMultiValueFrontmatterExternalLinks: true })).toContain(multiValueFrontmatterExternalLink);
  });

  it('should throw for multi-value frontmatter external links when the feature is absent', () => {
    const cache: CachedMetadataEx = { features: [CachedMetadataExFeature.Native] };
    expect(() => getReferences({ cache, shouldIncludeMultiValueFrontmatterExternalLinks: true })).toThrow('multi-value frontmatter external links');
  });

  it('should throw for multi-value frontmatter external links when the cache is not a CachedMetadataEx', () => {
    expect(() => getReferences({ cache: {}, shouldIncludeMultiValueFrontmatterExternalLinks: true })).toThrow('multi-value frontmatter external links');
  });

  it('should include multi-value frontmatter links when the feature is present', () => {
    const cache: CachedMetadataEx = {
      features: [CachedMetadataExFeature.MultiValueFrontmatterLinks],
      multiValueFrontmatterLinks: [multiValueFrontmatterLink]
    };
    expect(getReferences({ cache, shouldIncludeMultiValueFrontmatterLinks: true })).toContain(multiValueFrontmatterLink);
  });

  it('should throw for multi-value frontmatter links when the feature is absent', () => {
    const cache: CachedMetadataEx = { features: [CachedMetadataExFeature.Native] };
    expect(() => getReferences({ cache, shouldIncludeMultiValueFrontmatterLinks: true })).toThrow('multi-value frontmatter links');
  });

  it('should throw for multi-value frontmatter links when the cache is not a CachedMetadataEx', () => {
    expect(() => getReferences({ cache: {}, shouldIncludeMultiValueFrontmatterLinks: true })).toThrow('multi-value frontmatter links');
  });
});

describe('ensureMetadataCacheReady', () => {
  it('should resolve at once when the cache is initialized and clean', async () => {
    await ensureMetadataCacheReady(app);
    expect(app.metadataCache.onCleanCache).not.toHaveBeenCalled();
    expect(app.metadataCache.on).not.toHaveBeenCalled();
  });

  it('should wait for onCleanCache while the cache has work queued', async () => {
    let isClean = false;
    vi.mocked(app.metadataCache.isCacheClean).mockImplementation(() => isClean);
    app.metadataCache.onCleanCache = vi.fn((callback: () => void) => {
      window.setTimeout(() => {
        isClean = true;
        callback();
      }, 0);
    });
    await ensureMetadataCacheReady(app);
    expect(app.metadataCache.onCleanCache).toHaveBeenCalledOnce();
  });

  it('should wait again when a clean-cache callback queued new work', async () => {
    const cleanStates = [false, false, true];
    vi.mocked(app.metadataCache.isCacheClean).mockImplementation(() => cleanStates.shift() ?? true);
    app.metadataCache.onCleanCache = vi.fn((callback: () => void) => {
      callback();
    });
    await ensureMetadataCacheReady(app);
    expect(app.metadataCache.onCleanCache).toHaveBeenCalledTimes(2);
  });

  it('should wait for the finished event before trusting a clean cache that is not initialized', async () => {
    let finishedCallback: (() => void) | undefined;
    const eventRef = strictProxy<EventRef>({});
    app.metadataCache.initialized = false;
    vi.mocked(app.metadataCache.on).mockImplementation((_name: string, callback: () => void) => {
      finishedCallback = callback;
      return eventRef;
    });

    let isResolved = false;
    const promise = ensureMetadataCacheReady(app).then(() => {
      isResolved = true;
    });
    await noopAsync();
    expect(isResolved).toBe(false);
    expect(app.metadataCache.on).toHaveBeenCalledWith('finished', expect.any(Function), undefined);

    app.metadataCache.initialized = true;
    finishedCallback?.();
    await promise;

    expect(isResolved).toBe(true);
    expect(app.metadataCache.offref).toHaveBeenCalledWith(eventRef);
  });
});

describe('isMetadataCacheReady', () => {
  it('should be true when the cache is initialized and clean', () => {
    expect(isMetadataCacheReady(app)).toBe(true);
  });

  it('should be false when the cache is not initialized', () => {
    app.metadataCache.initialized = false;
    expect(isMetadataCacheReady(app)).toBe(false);
  });

  it('should be false when the cache has work queued', () => {
    vi.mocked(app.metadataCache.isCacheClean).mockReturnValue(false);
    expect(isMetadataCacheReady(app)).toBe(false);
  });
});

describe('parseMetadata', () => {
  it('should encode string and call computeMetadataAsync', async () => {
    const mockCache: CachedMetadata = { links: [] };

    vi.mocked(app.metadataCache.computeMetadataAsync).mockResolvedValue(mockCache);

    const result = await parseMetadata(app, 'test string');
    expect(app.metadataCache.computeMetadataAsync).toHaveBeenCalledOnce();

    const callArgument = vi.mocked(app.metadataCache.computeMetadataAsync).mock.calls[0]?.[0];
    assertNonNullable(callArgument);
    const decoded = new TextDecoder().decode(callArgument);
    expect(decoded).toBe('test string');
    expect(result).toEqual({ ...mockCache, features: [CachedMetadataExFeature.Native] });
  });

  it('should return native cache when computeMetadataAsync returns null', async () => {
    vi.mocked(app.metadataCache.computeMetadataAsync).mockResolvedValue(undefined);

    const result = await parseMetadata(app, 'test');
    expect(result).toEqual({ features: [CachedMetadataExFeature.Native] });
  });

  it('should parse body external links when enabled, skipping frontmatter and internal links', async () => {
    const content = '---\nfile:///fm.txt\n---\n[x](file:///body.txt) [[note]]';
    vi.mocked(app.metadataCache.computeMetadataAsync).mockResolvedValue(castTo<CachedMetadata>({
      frontmatterPosition: { end: { col: 0, line: 2, offset: 23 }, start: { col: 0, line: 0, offset: 0 } }
    }));

    const result = await parseMetadata(app, content, { shouldParseExternalLinks: true });
    expect(result.features).toContain(CachedMetadataExFeature.ExternalLinks);
    expect(result.externalLinks).toHaveLength(1);
    expect(result.externalLinks?.[0]?.link).toBe('file:///body.txt');
  });

  it('should parse body external links when the note has no frontmatter', async () => {
    vi.mocked(app.metadataCache.computeMetadataAsync).mockResolvedValue(castTo<CachedMetadata>({}));

    const result = await parseMetadata(app, '[x](file:///a.txt)', { shouldParseExternalLinks: true });
    expect(result.externalLinks).toHaveLength(1);
    expect(result.externalLinks?.[0]?.link).toBe('file:///a.txt');
  });

  it('should parse single-value frontmatter external links when enabled', async () => {
    vi.mocked(app.metadataCache.computeMetadataAsync).mockResolvedValue(castTo<CachedMetadata>({
      frontmatter: { url: 'file:///a.txt' }
    }));

    const result = await parseMetadata(app, '', { shouldParseFrontmatterExternalLinks: true });
    expect(result.features).toContain(CachedMetadataExFeature.FrontmatterExternalLinks);
    expect(result.frontmatterExternalLinks).toHaveLength(1);
  });

  it('should parse multi-value frontmatter external links when enabled', async () => {
    vi.mocked(app.metadataCache.computeMetadataAsync).mockResolvedValue(castTo<CachedMetadata>({
      frontmatter: { urls: 'file:///a.txt file:///b.txt' }
    }));

    const result = await parseMetadata(app, '', { shouldParseMultiValueFrontmatterExternalLinks: true });
    expect(result.features).toContain(CachedMetadataExFeature.MultiValueFrontmatterExternalLinks);
    expect(result.multiValueFrontmatterExternalLinks).toHaveLength(2);
  });

  it('should parse multi-value frontmatter internal links when enabled', async () => {
    vi.mocked(app.metadataCache.computeMetadataAsync).mockResolvedValue(castTo<CachedMetadata>({
      frontmatter: { notes: '[[a]] [[b]]' }
    }));

    const result = await parseMetadata(app, '', { shouldParseMultiValueFrontmatterLinks: true });
    expect(result.features).toContain(CachedMetadataExFeature.MultiValueFrontmatterLinks);
    expect(result.multiValueFrontmatterLinks).toHaveLength(2);
  });
});

describe('registerFileCacheForNonExistingFile', () => {
  beforeEach(() => {
    mockedGetFile.mockReset();
  });

  it('should register file cache when file is deleted', () => {
    const file = { deleted: true, name: 'note.md', path: 'folder/note.md' };
    const cache: CachedMetadata = { links: [] };

    mockedGetFile.mockReturnValue(castTo<ReturnType<typeof getFile>>(file));

    registerFileCacheForNonExistingFile({ app, cache, pathOrFile: castTo<PathOrFile>(file) });

    expect(app.metadataCache.fileCache['folder/note.md']).toEqual({
      hash: 'folder/note.md',
      mtime: 0,
      size: 0
    });
    expect(app.metadataCache.metadataCache['folder/note.md']).toBe(cache);
  });

  it('should throw when file is not deleted', () => {
    const file = { deleted: false, name: 'note.md', path: 'folder/note.md' };

    mockedGetFile.mockReturnValue(castTo<ReturnType<typeof getFile>>(file));

    expect(() => {
      registerFileCacheForNonExistingFile({ app, cache: {}, pathOrFile: castTo<PathOrFile>(file) });
    })
      .toThrow('File is existing');
  });

  it('should unregister the file cache when the returned disposable is disposed', () => {
    const file = { deleted: true, name: 'note.md', path: 'folder/note.md' };
    const cache: CachedMetadata = { links: [] };

    mockedGetFile.mockReturnValue(castTo<ReturnType<typeof getFile>>(file));

    const disposable = registerFileCacheForNonExistingFile({ app, cache, pathOrFile: castTo<PathOrFile>(file) });
    expect(app.metadataCache.metadataCache['folder/note.md']).toBe(cache);

    dispose(disposable);

    expect(app.metadataCache.fileCache['folder/note.md']).toBeUndefined();
    expect(app.metadataCache.metadataCache['folder/note.md']).toBeUndefined();
  });
});

describe('unregisterFileCacheForNonExistingFile', () => {
  beforeEach(() => {
    mockedGetFile.mockReset();
  });

  it('should delete file cache entries when file is deleted', () => {
    const file = { deleted: true, name: 'note.md', path: 'folder/note.md' };
    app.metadataCache.fileCache['folder/note.md'] = { hash: 'folder/note.md', mtime: 0, size: 0 };
    app.metadataCache.metadataCache['folder/note.md'] = { links: [] };

    mockedGetFile.mockReturnValue(castTo<ReturnType<typeof getFile>>(file));

    unregisterFileCacheForNonExistingFile(app, castTo<PathOrFile>(file));

    expect(app.metadataCache.fileCache['folder/note.md']).toBeUndefined();
    expect(app.metadataCache.metadataCache['folder/note.md']).toBeUndefined();
  });

  it('should throw when file is not deleted', () => {
    const file = { deleted: false, name: 'note.md', path: 'folder/note.md' };

    mockedGetFile.mockReturnValue(castTo<ReturnType<typeof getFile>>(file));

    expect(() => {
      unregisterFileCacheForNonExistingFile(app, castTo<PathOrFile>(file));
    })
      .toThrow('File is existing');
  });
});

describe('registerFiles', () => {
  it('should register a deleted file into fileMap', () => {
    const file = strictProxy<TAbstractFile>({ deleted: true, name: 'note.md', path: 'folder/note.md' });

    registerFiles(app, [file]);

    expect(app.vault.getAbstractFileByPath('folder/note.md')).toBe(file);
  });

  it('should call uniqueFileLookup.add for file-like deleted entries', () => {
    const file = strictProxy<TAbstractFile>({ deleted: true, name: 'note.md', path: 'folder/note.md' });

    registerFiles(app, [file]);
    expect(app.metadataCache.uniqueFileLookup.add).toHaveBeenCalledWith('note.md', file);
  });

  it('should not register a non-deleted file', () => {
    const file = strictProxy<TAbstractFile>({ deleted: false, name: 'note.md', path: 'folder/note.md' });

    registerFiles(app, [file]);

    expect(app.vault.getAbstractFileByPath('folder/note.md')).toBeNull();
  });

  it('should not call uniqueFileLookup.add for folder-like deleted entries', () => {
    const folder = strictProxy<TFolder>({ children: [], deleted: true, path: 'folder' });

    registerFiles(app, [folder]);

    expect(app.vault.getAbstractFileByPath('folder')).toBe(folder);
    expect(app.metadataCache.uniqueFileLookup.add).not.toHaveBeenCalled();
  });

  it('should unregister the files when the returned disposable is disposed', () => {
    const file = strictProxy<TAbstractFile>({ deleted: true, name: 'note.md', path: 'folder/note.md' });

    const disposable = registerFiles(app, [file]);
    expect(app.vault.getAbstractFileByPath('folder/note.md')).toBe(file);

    dispose(disposable);

    expect(app.vault.getAbstractFileByPath('folder/note.md')).toBeNull();
  });
});

describe('unregisterFiles', () => {
  it('should remove a deleted file from fileMap when count reaches 0', () => {
    const file = strictProxy<TAbstractFile>({ deleted: true, name: 'note.md', path: 'folder/note.md' });
    setVaultEntry(app, 'folder/note.md', file);

    unregisterFiles(app, [file]);

    expect(app.vault.getAbstractFileByPath('folder/note.md')).toBeNull();
  });

  it('should call uniqueFileLookup.remove for file-like deleted entries when count reaches 0', () => {
    const file = strictProxy<TAbstractFile>({ deleted: true, name: 'note.md', path: 'folder/note.md' });
    setVaultEntry(app, 'folder/note.md', file);

    unregisterFiles(app, [file]);

    expect(app.metadataCache.uniqueFileLookup.remove).toHaveBeenCalledWith('note.md', file);
  });

  it('should not remove a non-deleted file', () => {
    const file = strictProxy<TAbstractFile>({ deleted: false, name: 'note.md', path: 'folder/note.md' });
    setVaultEntry(app, 'folder/note.md', file);

    unregisterFiles(app, [file]);

    expect(app.vault.getAbstractFileByPath('folder/note.md')).toBe(file);
  });

  it('should not call uniqueFileLookup.remove for folder-like deleted entries', () => {
    const folder = strictProxy<TFolder>({ children: [], deleted: true, path: 'folder' });
    setVaultEntry(app, 'folder', folder);

    unregisterFiles(app, [folder]);

    expect(app.vault.getAbstractFileByPath('folder')).toBeNull();
    expect(app.metadataCache.uniqueFileLookup.remove).not.toHaveBeenCalled();
  });

  it('should not remove file from fileMap when count is still positive', () => {
    const sharedMap = new Map<string, number>();
    const mockedGetState = vi.mocked(getObsidianLibState);
    mockedGetState.mockReturnValue(ValueWrapper.of(sharedMap));

    const file = strictProxy<TAbstractFile>({ deleted: true, name: 'note.md', path: 'folder/note.md' });

    registerFiles(app, [file]);
    registerFiles(app, [file]);
    unregisterFiles(app, [file]);

    expect(app.vault.getAbstractFileByPath('folder/note.md')).toBe(file);

    mockedGetState.mockImplementation((_key: string, defaultValue: unknown) => ValueWrapper.of(defaultValue));
  });
});

describe('getBacklinksForFileOrPath', () => {
  beforeEach(() => {
    mockedGetFile.mockReset();
    mockedGetFile.mockImplementation((params: GetFileParams) => {
      const { pathOrFile } = params;
      return typeof pathOrFile === 'string' ? castTo<ReturnType<typeof getFile>>({ deleted: true, name: pathOrFile.split('/').pop(), path: pathOrFile }) : pathOrFile;
    });
  });

  it('should answer from the backlink index when no backlink-cache plugin is present', () => {
    const mockBacklinks = castTo<ReturnType<typeof getIndexedBacklinksForFile>>({ data: new Map() });

    mockedGetIndexedBacklinksForFile.mockReturnValue(mockBacklinks);

    const result = getBacklinksForFileOrPath(app, 'test.md');

    expect(mockedGetIndexedBacklinksForFile).toHaveBeenCalledWith(app, expect.objectContaining({ path: 'test.md' }));
    expect(app.metadataCache.getBacklinksForFile).not.toHaveBeenCalled();
    expect(result).toBe(mockBacklinks);
  });

  it('should answer from the Advanced Metadata Cache API when it publishes one', () => {
    const mockBacklinks = castTo<ReturnType<typeof app.metadataCache.getBacklinksForFile>>({ data: new Map() });
    const getBacklinksForFile = vi.fn(() => mockBacklinks);
    mockedFindPluginApi.mockReturnValue({ getBacklinksForFile, getBacklinksForFileSafe: vi.fn() });
    mockedGetIndexedBacklinksForFile.mockClear();

    const result = getBacklinksForFileOrPath(app, 'test.md');

    expect(mockedFindPluginApi).toHaveBeenCalledWith(expect.objectContaining({ apiVersionRange: '^1.3.0', pluginId: ADVANCED_METADATA_CACHE_PLUGIN_ID }));
    expect(getBacklinksForFile).toHaveBeenCalledWith(expect.objectContaining({ path: 'test.md' }));
    expect(mockedGetIndexedBacklinksForFile).not.toHaveBeenCalled();
    expect(app.metadataCache.getBacklinksForFile).not.toHaveBeenCalled();
    expect(result).toBe(mockBacklinks);
  });

  it('should check both backlink methods against their signatures', () => {
    getBacklinksForFileOrPath(app, 'test.md');
    const contract = ensureNonNullable(mockedFindPluginApi.mock.calls[0]?.[0].contract);

    function checkIsAccepted(schema: StandardSchemaV1 | undefined, value: unknown): boolean {
      const result = ensureNonNullable(schema)['~standard'].validate(value);
      if (result instanceof Promise) {
        throw new TypeError('Expected a synchronous schema.');
      }
      return result.issues === undefined;
    }

    for (const methodName of ['getBacklinksForFile', 'getBacklinksForFileSafe']) {
      const methodContract = contract[methodName];
      expect(checkIsAccepted(methodContract?.input, ['test.md'])).toBe(true);
      expect(checkIsAccepted(methodContract?.input, [1])).toBe(false);
      expect(checkIsAccepted(methodContract?.output, null)).toBe(true);
      expect(checkIsAccepted(methodContract?.output, new CustomArrayDictImpl<Reference>())).toBe(true);
      expect(checkIsAccepted(methodContract?.output, { data: new Map() })).toBe(false);
      expect(checkIsAccepted(methodContract?.output, { get: (): null => null, keys: (): string[] => [] })).toBe(false);
      expect(checkIsAccepted(methodContract?.output, 'backlinks')).toBe(false);
    }
  });
  it('should answer from the backlink index when the Advanced Metadata Cache Backlinks module is off', () => {
    const mockBacklinks = castTo<ReturnType<typeof getIndexedBacklinksForFile>>({ data: new Map() });
    mockedGetIndexedBacklinksForFile.mockReturnValue(mockBacklinks);
    mockedFindPluginApi.mockReturnValue({ getBacklinksForFile: vi.fn(() => null), getBacklinksForFileSafe: vi.fn() });

    expect(getBacklinksForFileOrPath(app, 'test.md')).toBe(mockBacklinks);
  });

  it('should not read a safe member grafted onto getBacklinksForFile', () => {
    const mockBacklinks = castTo<ReturnType<typeof getIndexedBacklinksForFile>>({ data: new Map() });
    mockedGetIndexedBacklinksForFile.mockReturnValue(mockBacklinks);
    ensureGenericObject(app.metadataCache.getBacklinksForFile)['safe'] = vi.fn();

    expect(getBacklinksForFileOrPath(app, 'test.md')).toBe(mockBacklinks);
    expect(app.metadataCache.getBacklinksForFile).not.toHaveBeenCalled();
  });
});

describe('getCacheSafe', () => {
  beforeEach(() => {
    mockedGetFileOrNull.mockReset();
    mockedSaveNote.mockReset();
    mockedSaveNote.mockResolvedValue(undefined);
  });

  it('should return null when file does not exist', async () => {
    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>(null));

    const result = await getCacheSafe(app, 'nonexistent.md');
    expect(result).toBeNull();
  });

  it('should return file cache directly for deleted file', async () => {
    const file = { deleted: true, name: 'note.md', path: 'note.md', stat: { ctime: 0, mtime: 0, size: 0 } };
    const mockCache: CachedMetadata = { links: [] };

    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>(file));

    vi.mocked(app.metadataCache.getFileCache).mockReturnValue(mockCache);

    const result = await getCacheSafe(app, castTo<PathOrFile>(file));
    expect(result).toEqual({ ...mockCache, features: [CachedMetadataExFeature.Native] });
  });

  it('should return null when the file cache is null for a deleted file', async () => {
    const file = { deleted: true, name: 'note.md', path: 'note.md', stat: { ctime: 0, mtime: 0, size: 0 } };

    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>(file));
    vi.mocked(app.metadataCache.getFileCache).mockReturnValue(null);

    const result = await getCacheSafe(app, castTo<PathOrFile>(file));
    expect(result).toBeNull();
  });

  it('should compute metadata if cache is not up to date', async () => {
    const file = { deleted: false, name: 'note.md', path: 'note.md', stat: { ctime: 0, mtime: 100, size: 50 } };
    const mockCache: CachedMetadata = { links: [] };

    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>(file));

    vi.mocked(app.metadataCache.getFileCache).mockReturnValue(mockCache);
    vi.mocked(app.metadataCache.computeFileMetadataAsync).mockResolvedValue(undefined);

    const result = await getCacheSafe(app, castTo<PathOrFile>(file));

    expect(app.metadataCache.computeFileMetadataAsync).toHaveBeenCalledWith(file);
    expect(result).toEqual({ ...mockCache, features: [CachedMetadataExFeature.Native] });
  });

  it('should not recompute if cache is up to date', async () => {
    const file = { deleted: false, name: 'note.md', path: 'note.md', stat: { ctime: 0, mtime: 100, size: 50 } };
    const mockCache: CachedMetadata = { links: [] };

    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>(file));
    app.metadataCache.fileCache['note.md'] = { hash: 'abc', mtime: 100, size: 50 };
    app.metadataCache.metadataCache['abc'] = mockCache;

    vi.mocked(app.metadataCache.getFileCache).mockReturnValue(mockCache);

    const result = await getCacheSafe(app, castTo<PathOrFile>(file));

    expect(app.metadataCache.computeFileMetadataAsync).not.toHaveBeenCalled();
    expect(result).toEqual({ ...mockCache, features: [CachedMetadataExFeature.Native] });
  });

  it('should parse body external links from the read content when enabled', async () => {
    const file = { deleted: false, name: 'note.md', path: 'note.md', stat: { ctime: 0, mtime: 100, size: 50 } };
    const mockCache: CachedMetadata = {};

    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>(file));
    app.metadataCache.fileCache['note.md'] = { hash: 'abc', mtime: 100, size: 50 };
    app.metadataCache.metadataCache['abc'] = mockCache;
    vi.mocked(app.metadataCache.getFileCache).mockReturnValue(mockCache);
    vi.mocked(app.vault.cachedRead).mockResolvedValue('[x](file:///a.txt)');

    const result = await getCacheSafe(app, castTo<PathOrFile>(file), { shouldParseExternalLinks: true });

    expect(result?.features).toContain(CachedMetadataExFeature.ExternalLinks);
    expect(result?.externalLinks).toHaveLength(1);
    expect(result?.externalLinks?.[0]?.link).toBe('file:///a.txt');
  });

  it('should compute the metadata again after the busy vault times it out', async () => {
    const file = { deleted: false, name: 'note.md', path: 'note.md', stat: { ctime: 0, mtime: 100, size: 50 } };
    const mockCache: CachedMetadata = { links: [] };
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>(file));
    vi.mocked(app.metadataCache.getFileCache).mockReturnValue(mockCache);
    vi.mocked(app.metadataCache.computeFileMetadataAsync)
      .mockRejectedValueOnce(new Error('File system operation timed out.'))
      .mockResolvedValue(undefined);

    const result = await getCacheSafe(app, castTo<PathOrFile>(file), { abortSignal: new AbortController().signal });

    expect(app.metadataCache.computeFileMetadataAsync).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ ...mockCache, features: [CachedMetadataExFeature.Native] });
  });

  it('should return null if deleted file throws an error', async () => {
    const file = { deleted: true, name: 'note.md', path: 'note.md', stat: { ctime: 0, mtime: 0, size: 0 } };

    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>(file));

    vi.mocked(app.metadataCache.getFileCache).mockImplementation(() => {
      throw new Error('cache error');
    });

    const result = await getCacheSafe(app, castTo<PathOrFile>(file));
    expect(result).toBeNull();
  });

  it('should rethrow error for non-deleted existing file', async () => {
    const file = { deleted: false, name: 'note.md', path: 'note.md', stat: { ctime: 0, mtime: 0, size: 0 } };

    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>(file));
    mockedSaveNote.mockRejectedValue(new Error('save error'));

    await expect(getCacheSafe(app, castTo<PathOrFile>(file))).rejects.toThrow('save error');
  });
});

describe('getFrontmatterSafe', () => {
  beforeEach(() => {
    mockedGetFileOrNull.mockReset();
    mockedSaveNote.mockReset();
    mockedSaveNote.mockResolvedValue(undefined);
  });

  it('should return frontmatter from cache', async () => {
    const file = { deleted: true, name: 'note.md', path: 'note.md', stat: { ctime: 0, mtime: 0, size: 0 } };
    const mockFrontmatter = { title: 'Test' };
    const mockCache = castTo<CachedMetadata>({ frontmatter: mockFrontmatter });

    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>(file));

    vi.mocked(app.metadataCache.getFileCache).mockReturnValue(mockCache);

    const result = await getFrontmatterSafe(app, castTo<PathOrFile>(file));
    expect(result).toBe(mockFrontmatter);
  });

  it('should return empty object when cache has no frontmatter', async () => {
    const file = { deleted: true, name: 'note.md', path: 'note.md', stat: { ctime: 0, mtime: 0, size: 0 } };
    const mockCache: CachedMetadata = {};

    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>(file));

    vi.mocked(app.metadataCache.getFileCache).mockReturnValue(mockCache);

    const result = await getFrontmatterSafe(app, castTo<PathOrFile>(file));
    expect(result).toEqual({});
  });

  it('should return empty object when cache is null', async () => {
    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>(null));

    const result = await getFrontmatterSafe(app, 'nonexistent.md');
    expect(result).toEqual({});
  });
});

describe('getBacklinksForFileSafe', () => {
  function setupRetryToInvokeOperationFunction(): void {
    mockedRetryWithTimeoutNotice.mockImplementation(async (params: RetryWithTimeoutNoticeParams) => {
      const checkOperationFunction = params.operationFunction;
      const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
      await checkOperationFunction(abortSignal);
    });
  }

  function createBacklinksDict(entries: Record<string, Reference[]>): CustomArrayDict<Reference> {
    const dict = new CustomArrayDictImpl<Reference>();

    for (const [key, references] of Object.entries(entries)) {
      for (const reference of references) {
        dict.add(key, reference);
      }
    }

    return dict;
  }

  beforeEach(() => {
    mockedGetFile.mockReset();
    mockedGetFileOrNull.mockReset();
    mockedSaveNote.mockReset();
    mockedReadSafe.mockReset();
    mockedParseFrontmatter.mockReset();
    mockedRetryWithTimeoutNotice.mockReset();
    mockedSaveNote.mockResolvedValue(undefined);

    mockedGetFile.mockImplementation((params: GetFileParams) => {
      const { pathOrFile } = params;
      return typeof pathOrFile === 'string' ? castTo<ReturnType<typeof getFile>>({ deleted: true, name: pathOrFile.split('/').pop(), path: pathOrFile }) : pathOrFile;
    });
  });

  it('should use the Advanced Metadata Cache API when it publishes one', async () => {
    const mockResult = castTo<CustomArrayDict<Reference>>({ get: vi.fn(), keys: vi.fn().mockReturnValue([]) });
    const getBacklinksForFileSafeFromApi = vi.fn().mockResolvedValue(mockResult);
    mockedFindPluginApi.mockReturnValue({ getBacklinksForFile: vi.fn(), getBacklinksForFileSafe: getBacklinksForFileSafeFromApi });

    const result = await getBacklinksForFileSafe({ app, pathOrFile: 'test.md' });
    expect(getBacklinksForFileSafeFromApi).toHaveBeenCalledWith('test.md');
    expect(mockedRetryWithTimeoutNotice).not.toHaveBeenCalled();
    expect(result).toBe(mockResult);
  });

  it('should fall back when the Advanced Metadata Cache Backlinks module is off', async () => {
    mockedFindPluginApi.mockReturnValue({ getBacklinksForFile: vi.fn(), getBacklinksForFileSafe: vi.fn().mockResolvedValue(null) });
    mockedRetryWithTimeoutNotice.mockResolvedValue(undefined);

    await getBacklinksForFileSafe({ app, pathOrFile: 'test.md' });

    expect(mockedRetryWithTimeoutNotice).toHaveBeenCalled();
  });

  it('should not call a safe member grafted onto getBacklinksForFile', async () => {
    const safeFunction = vi.fn();
    ensureGenericObject(app.metadataCache.getBacklinksForFile)['safe'] = safeFunction;
    mockedRetryWithTimeoutNotice.mockResolvedValue(undefined);

    await getBacklinksForFileSafe({ app, pathOrFile: 'test.md' });

    expect(safeFunction).not.toHaveBeenCalled();
    expect(mockedRetryWithTimeoutNotice).toHaveBeenCalled();
  });

  it('should default shouldShowTimeoutNotice to true', async () => {
    mockedRetryWithTimeoutNotice.mockResolvedValue(undefined);

    await getBacklinksForFileSafe({ app, pathOrFile: 'test.md' });

    const callArgument = mockedRetryWithTimeoutNotice.mock.calls[0]?.[0] as GenericObject | undefined;
    expect(callArgument?.['shouldShowTimeoutNotice']).toBe(true);
  });

  it('should pass shouldShowTimeoutNotice from params', async () => {
    mockedRetryWithTimeoutNotice.mockResolvedValue(undefined);

    await getBacklinksForFileSafe({ app, pathOrFile: 'test.md', shouldShowTimeoutNotice: false });

    const callArgument = mockedRetryWithTimeoutNotice.mock.calls[0]?.[0] as GenericObject | undefined;
    expect(callArgument?.['shouldShowTimeoutNotice']).toBe(false);
  });

  it('should return backlinks for empty backlinks dict', async () => {
    setupRetryToInvokeOperationFunction();
    const backlinksDict = createBacklinksDict({});

    mockedGetIndexedBacklinksForFile.mockReturnValue(backlinksDict);

    const result = await getBacklinksForFileSafe({ app, pathOrFile: 'test.md' });
    expect(result).toBe(backlinksDict);
  });

  it('should return false when getFileOrNull returns null for note', async () => {
    setupRetryToInvokeOperationFunction();
    const referenceCache = makeReferenceCache('[[target]]', 10);

    mockedGetIndexedBacklinksForFile.mockReturnValue(
      createBacklinksDict({ 'source.md': [referenceCache] })
    );
    mockedGetFileOrNull.mockReturnValue(null);

    await getBacklinksForFileSafe({ app, pathOrFile: 'target.md' });
    expect(mockedGetFileOrNull).toHaveBeenCalled();
  });

  it('should return false when readSafe returns null', async () => {
    setupRetryToInvokeOperationFunction();
    const referenceCache = makeReferenceCache('[[target]]', 10);

    mockedGetIndexedBacklinksForFile.mockReturnValue(
      createBacklinksDict({ 'source.md': [referenceCache] })
    );
    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>({ path: 'source.md' }));
    mockedReadSafe.mockResolvedValue(null);

    await getBacklinksForFileSafe({ app, pathOrFile: 'target.md' });
    expect(mockedReadSafe).toHaveBeenCalled();
  });

  it('should return false when backlinks.get returns null for note', async () => {
    setupRetryToInvokeOperationFunction();
    const backlinksDict = {
      get: (): null => null,
      keys: (): string[] => ['source.md']
    };

    mockedGetIndexedBacklinksForFile.mockReturnValue(castTo<ReturnType<typeof app.metadataCache.getBacklinksForFile>>(backlinksDict));
    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>({ path: 'source.md' }));
    mockedReadSafe.mockResolvedValue('some content');
    mockedParseFrontmatter.mockReturnValue({});

    await getBacklinksForFileSafe({ app, pathOrFile: 'target.md' });
    expect(mockedReadSafe).toHaveBeenCalled();
    expect(mockedParseFrontmatter).not.toHaveBeenCalled();
  });

  it('should not parse the frontmatter of a holder with body links only, so invalid YAML there cannot throw', async () => {
    let operationResult: boolean | undefined;
    mockedRetryWithTimeoutNotice.mockImplementation(async (params: RetryWithTimeoutNoticeParams) => {
      const checkOperationFunction = params.operationFunction;
      const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
      operationResult = await checkOperationFunction(abortSignal);
    });
    const content = '---\nauthor: [x]y\n---\n[[target]]';
    const referenceCache = makeReferenceCache('[[target]]', content.indexOf('[[target]]'));

    mockedGetIndexedBacklinksForFile.mockReturnValue(
      createBacklinksDict({ 'source.md': [referenceCache] })
    );
    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>({ path: 'source.md' }));
    mockedReadSafe.mockResolvedValue(content);
    mockedParseFrontmatter.mockImplementation(() => {
      throw new Error('YAMLParseError');
    });

    const result = await getBacklinksForFileSafe({ app, pathOrFile: 'target.md' });
    expect(operationResult).toBe(true);
    expect(result.keys()).toEqual(['source.md']);
    expect(mockedParseFrontmatter).not.toHaveBeenCalled();
  });

  it('should skip the frontmatter links of a holder whose frontmatter does not parse, parsing it once', async () => {
    let operationResult: boolean | undefined;
    mockedRetryWithTimeoutNotice.mockImplementation(async (params: RetryWithTimeoutNoticeParams) => {
      const checkOperationFunction = params.operationFunction;
      const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
      operationResult = await checkOperationFunction(abortSignal);
    });

    mockedGetIndexedBacklinksForFile.mockReturnValue(
      createBacklinksDict({ 'source.md': [makeFrontmatterLink('target', 'a'), makeFrontmatterLink('target', 'b')] })
    );
    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>({ path: 'source.md' }));
    mockedReadSafe.mockResolvedValue('---\na: [x]y\n---');
    mockedParseFrontmatter.mockImplementation(() => {
      throw new Error('YAMLParseError');
    });

    const result = await getBacklinksForFileSafe({ app, pathOrFile: 'target.md' });
    expect(operationResult).toBe(true);
    expect(result.keys()).toEqual(['source.md']);
    expect(mockedParseFrontmatter).toHaveBeenCalledTimes(1);
  });

  it('should parse the frontmatter once for several frontmatter links of one holder', async () => {
    setupRetryToInvokeOperationFunction();

    mockedGetIndexedBacklinksForFile.mockReturnValue(
      createBacklinksDict({ 'source.md': [makeFrontmatterLink('target', 'a'), makeFrontmatterLink('target', 'b')] })
    );
    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>({ path: 'source.md' }));
    mockedReadSafe.mockResolvedValue('---\na: target\nb: target\n---');
    mockedParseFrontmatter.mockReturnValue(castTo<ReturnType<typeof parseFrontmatter>>({ a: 'target', b: 'target' }));

    const result = await getBacklinksForFileSafe({ app, pathOrFile: 'target.md' });
    expect(result.keys()).toEqual(['source.md']);
    expect(mockedParseFrontmatter).toHaveBeenCalledTimes(1);
  });

  it('should succeed for offset-carrying frontmatter links whose original is the whole multi-link value', async () => {
    let operationResult: boolean | undefined;
    mockedRetryWithTimeoutNotice.mockImplementation(async (params: RetryWithTimeoutNoticeParams) => {
      const checkOperationFunction = params.operationFunction;
      const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
      operationResult = await checkOperationFunction(abortSignal);
    });
    const value = '[[target]] and [Multi B](<target.md>)';
    const wikilink = '[[target]]';
    const markdownLink = '[Multi B](<target.md>)';
    const wikilinkStartOffset = value.indexOf(wikilink);
    const markdownLinkStartOffset = value.indexOf(markdownLink);

    mockedGetIndexedBacklinksForFile.mockReturnValue(
      createBacklinksDict({
        'source.md': [
          makeFrontmatterLinkWithOffsets(value, 'related', wikilinkStartOffset, wikilinkStartOffset + wikilink.length),
          makeFrontmatterLinkWithOffsets(value, 'related', markdownLinkStartOffset, markdownLinkStartOffset + markdownLink.length)
        ]
      })
    );
    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>({ path: 'source.md' }));
    mockedReadSafe.mockResolvedValue(`---\nrelated: "${value}"\n---`);
    mockedParseFrontmatter.mockReturnValue(castTo<ReturnType<typeof parseFrontmatter>>({ related: value }));

    const result = await getBacklinksForFileSafe({ app, pathOrFile: 'target.md' });
    expect(operationResult).toBe(true);
    expect(result.keys()).toEqual(['source.md']);
  });

  it('should succeed when reference cache link matches content', async () => {
    setupRetryToInvokeOperationFunction();
    const content = '0123456789[[target]]more text';
    const referenceCache = makeReferenceCache('[[target]]', 10);

    mockedGetIndexedBacklinksForFile.mockReturnValue(
      createBacklinksDict({ 'source.md': [referenceCache] })
    );
    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>({ path: 'source.md' }));
    mockedReadSafe.mockResolvedValue(content);
    mockedParseFrontmatter.mockReturnValue({});

    const result = await getBacklinksForFileSafe({ app, pathOrFile: 'target.md' });
    expect(result.keys()).toEqual(['source.md']);
  });

  it('should return false when reference cache link does not match content', async () => {
    let operationResult: boolean | undefined;
    mockedRetryWithTimeoutNotice.mockImplementation(async (params: RetryWithTimeoutNoticeParams) => {
      const checkOperationFunction = params.operationFunction;
      const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
      operationResult = await checkOperationFunction(abortSignal);
    });
    const content = '0123456789XXMISMATCHX more text';
    const referenceCache = makeReferenceCache('[[target]]', 10);

    mockedGetIndexedBacklinksForFile.mockReturnValue(
      createBacklinksDict({ 'source.md': [referenceCache] })
    );
    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>({ path: 'source.md' }));
    mockedReadSafe.mockResolvedValue(content);
    mockedParseFrontmatter.mockReturnValue({});

    await getBacklinksForFileSafe({ app, pathOrFile: 'target.md' });
    expect(operationResult).toBe(false);
  });

  it('should succeed when frontmatter link matches property value', async () => {
    setupRetryToInvokeOperationFunction();
    const fmLink = makeFrontmatterLink('target-note', 'aliases');

    mockedGetIndexedBacklinksForFile.mockReturnValue(
      createBacklinksDict({ 'source.md': [fmLink] })
    );
    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>({ path: 'source.md' }));
    mockedReadSafe.mockResolvedValue('---\naliases: target-note\n---');
    mockedParseFrontmatter.mockReturnValue({ aliases: ['target-note'] });

    const result = await getBacklinksForFileSafe({ app, pathOrFile: 'target.md' });
    expect(result.keys()).toEqual(['source.md']);
  });

  it('should return false when frontmatter property value is not a string', async () => {
    let operationResult: boolean | undefined;
    mockedRetryWithTimeoutNotice.mockImplementation(async (params: RetryWithTimeoutNoticeParams) => {
      const checkOperationFunction = params.operationFunction;
      const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
      operationResult = await checkOperationFunction(abortSignal);
    });
    const fmLink = makeFrontmatterLink('target-note', 'aliases');

    mockedGetIndexedBacklinksForFile.mockReturnValue(
      createBacklinksDict({ 'source.md': [fmLink] })
    );
    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>({ path: 'source.md' }));
    mockedReadSafe.mockResolvedValue('---\naliases: 123\n---');
    mockedParseFrontmatter.mockReturnValue(castTo<ReturnType<typeof parseFrontmatter>>({ aliases: 123 }));

    await getBacklinksForFileSafe({ app, pathOrFile: 'target.md' });
    expect(operationResult).toBe(false);
  });

  it('should return false when frontmatter link does not match property value', async () => {
    let operationResult: boolean | undefined;
    mockedRetryWithTimeoutNotice.mockImplementation(async (params: RetryWithTimeoutNoticeParams) => {
      const checkOperationFunction = params.operationFunction;
      const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
      operationResult = await checkOperationFunction(abortSignal);
    });
    const fmLink = makeFrontmatterLink('target-note', 'aliases');

    mockedGetIndexedBacklinksForFile.mockReturnValue(
      createBacklinksDict({ 'source.md': [fmLink] })
    );
    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>({ path: 'source.md' }));
    mockedReadSafe.mockResolvedValue('---\naliases: different\n---');
    mockedParseFrontmatter.mockReturnValue(castTo<ReturnType<typeof parseFrontmatter>>({ aliases: 'different-value' }));

    await getBacklinksForFileSafe({ app, pathOrFile: 'target.md' });
    expect(operationResult).toBe(false);
  });

  it('should succeed without reading a canvas whose text-node reference precedes its file-node one', async () => {
    let operationResult: boolean | undefined;
    mockedRetryWithTimeoutNotice.mockImplementation(async (params: RetryWithTimeoutNoticeParams) => {
      const checkOperationFunction = params.operationFunction;
      const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
      operationResult = await checkOperationFunction(abortSignal);
    });
    const textNodeReference = makeReferenceCache('![[a/img.png]]', 0);
    const fileNodeReference = { key: 'nodes.1.file', link: 'a/img.png', original: 'a/img.png' };

    mockedGetIndexedBacklinksForFile.mockReturnValue(
      createBacklinksDict({ 'board.canvas': [textNodeReference, fileNodeReference] })
    );
    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>({ path: 'board.canvas' }));
    mockedReadSafe.mockResolvedValue('{"nodes":[{"id":"0","type":"text","text":"![[a/img.png]]"}]}');

    const result = await getBacklinksForFileSafe({ app, pathOrFile: 'a/img.png' });
    expect(operationResult).toBe(true);
    expect(result.keys()).toEqual(['board.canvas']);
    expect(mockedReadSafe).not.toHaveBeenCalled();
    expect(mockedSaveNote).not.toHaveBeenCalled();
  });

  it('should keep checking later notes after a link that is neither reference nor frontmatter', async () => {
    let operationResult: boolean | undefined;
    mockedRetryWithTimeoutNotice.mockImplementation(async (params: RetryWithTimeoutNoticeParams) => {
      const checkOperationFunction = params.operationFunction;
      const abortSignal = strictProxy<AbortSignal>({ throwIfAborted: vi.fn() });
      operationResult = await checkOperationFunction(abortSignal);
    });
    const unknownLink = { link: 'something', original: 'something' };
    const staleReference = makeReferenceCache('[[target]]', 10);

    mockedGetIndexedBacklinksForFile.mockReturnValue(
      createBacklinksDict({ 'first.md': [unknownLink], 'second.md': [staleReference] })
    );
    mockedGetFileOrNull.mockImplementation((params: GetFileOrNullParams) => castTo<ReturnType<typeof getFileOrNull>>({ path: params.pathOrFile }));
    mockedReadSafe.mockResolvedValue('0123456789XXMISMATCHX more text');
    mockedParseFrontmatter.mockReturnValue({});

    await getBacklinksForFileSafe({ app, pathOrFile: 'target.md' });
    expect(operationResult).toBe(false);
  });

  it('should return true for links that are neither reference nor frontmatter', async () => {
    setupRetryToInvokeOperationFunction();
    const unknownLink = { link: 'something', original: 'something' };

    mockedGetIndexedBacklinksForFile.mockReturnValue(
      createBacklinksDict({ 'source.md': [unknownLink] })
    );
    mockedGetFileOrNull.mockReturnValue(castTo<ReturnType<typeof getFileOrNull>>({ path: 'source.md' }));
    mockedReadSafe.mockResolvedValue('content');
    mockedParseFrontmatter.mockReturnValue({});

    const result = await getBacklinksForFileSafe({ app, pathOrFile: 'target.md' });
    expect(result.keys()).toEqual(['source.md']);
  });
});

describe('hasBacklinkCachePlugin', () => {
  it('should return false when no backlink cache plugin is loaded', () => {
    expect(hasBacklinkCachePlugin(app)).toBe(false);
  });

  it('should return true when Advanced Metadata Cache is loaded', () => {
    loadedPluginIds.add(ADVANCED_METADATA_CACHE_PLUGIN_ID);
    expect(hasBacklinkCachePlugin(app)).toBe(true);
  });

  it('should return true when the retired Backlink Cache is loaded', () => {
    loadedPluginIds.add(BACKLINK_CACHE_PLUGIN_ID);
    expect(hasBacklinkCachePlugin(app)).toBe(true);
  });

  it('should return true when both are loaded', () => {
    loadedPluginIds.add(ADVANCED_METADATA_CACHE_PLUGIN_ID);
    loadedPluginIds.add(BACKLINK_CACHE_PLUGIN_ID);
    expect(hasBacklinkCachePlugin(app)).toBe(true);
  });

  it('should not be fooled by an unrelated plugin', () => {
    loadedPluginIds.add('some-other-plugin');
    expect(hasBacklinkCachePlugin(app)).toBe(false);
  });
});
