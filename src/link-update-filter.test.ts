import type { LinkUpdate } from '@obsidian-typings/obsidian-public-latest';
import type { App } from 'obsidian';

import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { keepNativeLinkUpdates } from './link-update-filter.ts';
import { ADVANCED_METADATA_CACHE_PLUGIN_ID } from './metadata-cache.ts';

interface CreateAppParams {
  readonly isBacklinkCachePluginLoaded?: boolean;
  readonly isCanvasEnabled?: boolean;
}

function createApp(params: CreateAppParams = {}): App {
  return castTo<App>({
    internalPlugins: {
      getEnabledPluginById: vi.fn(() => params.isCanvasEnabled ? {} : null)
    },
    plugins: {
      getPlugin: (id: string) => params.isBacklinkCachePluginLoaded && id === ADVANCED_METADATA_CACHE_PLUGIN_ID ? {} : null
    }
  });
}

function createLinkUpdate(sourcePath: string, resolvedPath: string): LinkUpdate {
  return castTo<LinkUpdate>({
    resolvedFile: { extension: getExtension(resolvedPath), path: resolvedPath },
    sourceFile: { extension: getExtension(sourcePath), path: sourcePath }
  });
}

function getExtension(path: string): string {
  return path.slice(path.lastIndexOf('.') + 1);
}

function getPaths(linkUpdates: readonly LinkUpdate[]): string[] {
  return linkUpdates.map((linkUpdate) => `${linkUpdate.sourceFile.path} -> ${linkUpdate.resolvedFile.path}`);
}

describe('keepNativeLinkUpdates', () => {
  it('should keep only the updates whose source or target is ignored, in order', () => {
    const linkUpdates = [
      createLinkUpdate('a.md', 'b.md'),
      createLinkUpdate('ignored/c.md', 'b.md'),
      createLinkUpdate('b.md', 'a.md'),
      createLinkUpdate('a.md', 'ignored/c.md')
    ];
    keepNativeLinkUpdates({ app: createApp(), isPathIgnored: (path) => path.startsWith('ignored/'), linkUpdates });
    expect(getPaths(linkUpdates)).toEqual(['ignored/c.md -> b.md', 'a.md -> ignored/c.md']);
  });

  it('should ask about each distinct path once, however many links share it', () => {
    const LINKS_PER_NOTE = 100;
    const linkUpdates = Array.from({ length: LINKS_PER_NOTE }, () => [
      createLinkUpdate('a.md', 'b.md'),
      createLinkUpdate('b.md', 'a.md'),
      createLinkUpdate('a.md', 'ignored.md')
    ]).flat();
    const isPathIgnored = vi.fn((path: string) => path === 'ignored.md');
    const app = createApp();
    keepNativeLinkUpdates({ app, isPathIgnored, linkUpdates });
    expect(isPathIgnored.mock.calls).toEqual([['a.md'], ['b.md'], ['ignored.md']]);
    expect(app.internalPlugins.getEnabledPluginById).toHaveBeenCalledOnce();
    expect(linkUpdates).toHaveLength(LINKS_PER_NOTE);
  });

  it.each([
    { expected: ['a.canvas -> b.md', 'b.md -> a.canvas'], isBacklinkCachePluginLoaded: false, isCanvasEnabled: true },
    { expected: [], isBacklinkCachePluginLoaded: true, isCanvasEnabled: true },
    { expected: [], isBacklinkCachePluginLoaded: false, isCanvasEnabled: false }
  ])('should keep canvas updates only while canvases are on and no plugin indexes them: %o', ({ expected, isBacklinkCachePluginLoaded, isCanvasEnabled }) => {
    const linkUpdates = [createLinkUpdate('a.canvas', 'b.md'), createLinkUpdate('b.md', 'a.canvas'), createLinkUpdate('b.md', 'c.md')];
    keepNativeLinkUpdates({ app: createApp({ isBacklinkCachePluginLoaded, isCanvasEnabled }), isPathIgnored: () => false, linkUpdates });
    expect(getPaths(linkUpdates)).toEqual(expected);
  });
});
