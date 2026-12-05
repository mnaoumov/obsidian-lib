/**
 * @file
 *
 * Tests for {@link MetadataCacheReadyComponent} and {@link CallbackMetadataCacheReadyComponent}.
 */

import type { App as AppOriginal } from 'obsidian';

import { waitForAllAsyncOperations } from '@mnaoumov/typescript-test-toolkit/async-operation-tracking';
import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import {
  CallbackMetadataCacheReadyComponent,
  MetadataCacheReadyComponent
} from './metadata-cache-ready-component.ts';

interface MockApp {
  readonly app: AppOriginal;
  readonly finishIndexing: () => void;
  readonly triggerLayoutReady: () => void;
}

function createMockApp(): MockApp {
  let layoutReadyCallback: (() => void) | undefined;
  let isClean = false;
  const cleanCacheCallbacks: (() => void)[] = [];

  const app = strictProxy<AppOriginal>({
    metadataCache: {
      initialized: true,
      isCacheClean: vi.fn(() => isClean),
      onCleanCache: vi.fn((callback: () => void) => {
        if (isClean) {
          callback();
        } else {
          cleanCacheCallbacks.push(callback);
        }
      })
    },
    workspace: {
      onLayoutReady: vi.fn((callback: () => void) => {
        layoutReadyCallback = callback;
      })
    }
  });

  return {
    app,
    finishIndexing(): void {
      isClean = true;
      for (const callback of cleanCacheCallbacks.splice(0)) {
        callback();
      }
    },
    triggerLayoutReady(): void {
      layoutReadyCallback?.();
    }
  };
}

describe('MetadataCacheReadyComponent', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should wait for the metadata cache after the layout is ready', async () => {
    const { app, finishIndexing, triggerLayoutReady } = createMockApp();
    const callback = vi.fn();
    const component = new CallbackMetadataCacheReadyComponent(app, callback);

    component.load();
    triggerLayoutReady();
    await vi.runAllTimersAsync();
    expect(callback).not.toHaveBeenCalled();

    finishIndexing();
    await waitForAllAsyncOperations();

    expect(callback).toHaveBeenCalledExactlyOnceWith(app.workspace);
  });

  it('should invoke the callback at once when the metadata cache is already ready', async () => {
    const { app, finishIndexing, triggerLayoutReady } = createMockApp();
    finishIndexing();
    const callback = vi.fn();
    const component = new CallbackMetadataCacheReadyComponent(app, callback);

    component.load();
    triggerLayoutReady();
    await vi.runAllTimersAsync();
    await waitForAllAsyncOperations();

    expect(callback).toHaveBeenCalledOnce();
    expect(app.metadataCache.onCleanCache).not.toHaveBeenCalled();
  });

  it('should not invoke the callback when unloaded while waiting for the metadata cache', async () => {
    const { app, finishIndexing, triggerLayoutReady } = createMockApp();
    const callback = vi.fn();
    const component = new CallbackMetadataCacheReadyComponent(app, callback);

    component.load();
    triggerLayoutReady();
    await vi.runAllTimersAsync();
    component.unload();
    finishIndexing();
    await waitForAllAsyncOperations();

    expect(callback).not.toHaveBeenCalled();
  });

  it('should run the base onMetadataCacheReady (noop) without error when not overridden', async () => {
    const { app, finishIndexing, triggerLayoutReady } = createMockApp();
    const component = new MetadataCacheReadyComponent(app);

    component.load();
    triggerLayoutReady();
    await vi.runAllTimersAsync();
    finishIndexing();
    await waitForAllAsyncOperations();

    expect(app.metadataCache.isCacheClean).toHaveBeenCalled();
  });
});
