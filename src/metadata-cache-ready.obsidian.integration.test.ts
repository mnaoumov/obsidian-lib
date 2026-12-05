/**
 * @file
 *
 * Integration tests for `ensureMetadataCacheReady`, `isMetadataCacheReady` and `CallbackMetadataCacheReadyComponent`
 * against Obsidian's real metadata cache.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

const NOTE_COUNT = 200;

interface BusyCacheResult {
  readonly isReadyAfterWait: boolean;
  readonly isReadyWhileIndexing: boolean;
  readonly missingCacheCount: number;
}

interface ComponentResult {
  readonly isReadyAtCallback: boolean;
  readonly missingCacheCountAtCallback: number;
}

interface UninitializedResult {
  readonly isResolvedAfterFinished: boolean;
  readonly isResolvedBeforeFinished: boolean;
}

describe('metadata cache readiness', () => {
  it('should report a busy cache while new notes are indexed, and wait until every note has its cache', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { ensureMetadataCacheReady, isMetadataCacheReady }, noteCount }): Promise<BusyCacheResult> {
        const folderPath = 'metadata-cache-ready-busy';
        await ensureMetadataCacheReady(app);
        await app.vault.createFolder(folderPath);
        try {
          const paths = Array.from({ length: noteCount }, (_, index) => `${folderPath}/note-${String(index)}.md`);
          await Promise.all(paths.map((path, index) => app.vault.create(path, `# Note ${String(index)}\n\n[[note-${String((index + 1) % noteCount)}]]\n`)));
          const isReadyWhileIndexing = isMetadataCacheReady(app);
          await ensureMetadataCacheReady(app);
          return {
            isReadyAfterWait: isMetadataCacheReady(app),
            isReadyWhileIndexing,
            missingCacheCount: paths.filter((path) => !app.metadataCache.getCache(path)).length
          };
        } finally {
          const folder = app.vault.getFolderByPath(folderPath);
          if (folder) {
            await app.vault.delete(folder, true);
          }
        }
      },
      input: { noteCount: NOTE_COUNT }
    });

    expect(result.isReadyWhileIndexing).toBe(false);
    expect(result.isReadyAfterWait).toBe(true);
    expect(result.missingCacheCount).toBe(0);
  });

  it('should not trust a clean cache that is not initialized until the finished event', async () => {
    const result = await evalInObsidian<Record<string, never>, UninitializedResult>({
      async callback({ app, lib: { ensureMetadataCacheReady } }) {
        const { metadataCache } = app;
        await ensureMetadataCacheReady(app);
        // Recreates the startup window before `MetadataCache.initialize()` has run: nothing is in progress, so
        // Obsidian's `onCleanCache` alone would call back at once.
        metadataCache.initialized = false;
        let isResolved = false;
        try {
          const promise = ensureMetadataCacheReady(app).then(() => {
            isResolved = true;
          });
          await sleep(100);
          const isResolvedBeforeFinished = isResolved;
          metadataCache.initialized = true;
          metadataCache.trigger('finished');
          await promise;
          return {
            isResolvedAfterFinished: isResolved,
            isResolvedBeforeFinished
          };
        } finally {
          metadataCache.initialized = true;
        }
      }
    });

    expect(result.isResolvedBeforeFinished).toBe(false);
    expect(result.isResolvedAfterFinished).toBe(true);
  });

  it('should run the component callback only once the cache has indexed the queued notes', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { CallbackMetadataCacheReadyComponent, ensureMetadataCacheReady, isMetadataCacheReady }, noteCount }): Promise<ComponentResult> {
        const folderPath = 'metadata-cache-ready-component';
        await ensureMetadataCacheReady(app);
        await app.vault.createFolder(folderPath);
        const paths = Array.from({ length: noteCount }, (_, index) => `${folderPath}/note-${String(index)}.md`);
        let component: InstanceType<typeof CallbackMetadataCacheReadyComponent> | undefined;
        try {
          await Promise.all(paths.map((path, index) => app.vault.create(path, `# Note ${String(index)}\n`)));
          const callbackResult = await new Promise<ComponentResult>((resolve) => {
            component = new CallbackMetadataCacheReadyComponent(app, () => {
              resolve({
                isReadyAtCallback: isMetadataCacheReady(app),
                missingCacheCountAtCallback: paths.filter((path) => !app.metadataCache.getCache(path)).length
              });
            });
            component.load();
          });
          return callbackResult;
        } finally {
          component?.unload();
          await ensureMetadataCacheReady(app);
          const folder = app.vault.getFolderByPath(folderPath);
          if (folder) {
            await app.vault.delete(folder, true);
          }
        }
      },
      input: { noteCount: NOTE_COUNT }
    });

    // The notes were created, and so queued for indexing, before the component loaded; layout ready alone would have
    // run the callback with most of them not yet indexed.
    expect(result.isReadyAtCallback).toBe(true);
    expect(result.missingCacheCountAtCallback).toBe(0);
  });
});
