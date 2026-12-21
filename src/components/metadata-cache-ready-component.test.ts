/**
 * @file
 *
 * Tests for {@link MetadataCacheReadyComponent} and {@link CallbackMetadataCacheReadyComponent}.
 */

import type { App as AppOriginal } from 'obsidian';

import { invokeAsyncSafely } from '@mnaoumov/typescript-lib/async';
import { noop } from '@mnaoumov/typescript-lib/function';
import { resolveValue } from '@mnaoumov/typescript-lib/value-provider';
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

import type {
  PluginNoticeComponent,
  PluginNoticeComponentShowNoticeAfterDelayParams
} from './plugin-notice-component.ts';

import {
  CallbackMetadataCacheReadyComponent,
  DEFAULT_INDEXING_NOTICE_DELAY_IN_MILLISECONDS,
  MetadataCacheReadyComponent
} from './metadata-cache-ready-component.ts';

interface MockApp {
  readonly app: AppOriginal;
  readonly finishIndexing: () => void;
  readonly triggerLayoutReady: () => void;
}

function createMockApp(): MockApp {
  const layoutReadyCallbacks: (() => void)[] = [];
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
        layoutReadyCallbacks.push(callback);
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
      for (const callback of layoutReadyCallbacks.splice(0)) {
        callback();
      }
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

interface FakeNoticeComponent {
  readonly getVisibleContents: () => string[];
  readonly pluginNoticeComponent: PluginNoticeComponent;
  readonly showNoticeAfterDelay: ReturnType<typeof vi.fn>;
}

interface VisibleNotice {
  readonly text: string;
}

function createFakeNoticeComponent(): FakeNoticeComponent {
  const visibleContents = new Set<VisibleNotice>();
  const showNoticeAfterDelay = vi.fn((params: PluginNoticeComponentShowNoticeAfterDelayParams) => {
    let entry: null | VisibleNotice = null;
    let isDisposed = false;
    const timerId = window.setTimeout(() => {
      invokeAsyncSafely(async () => {
        const content = await resolveValue(params.content, {});
        if (isDisposed) {
          return;
        }
        entry = { text: typeof content === 'string' ? content : content.textContent };
        visibleContents.add(entry);
      });
    }, params.delayInMilliseconds);
    function dispose(): void {
      isDisposed = true;
      window.clearTimeout(timerId);
      if (entry) {
        visibleContents.delete(entry);
      }
    }
    return {
      dispose,
      setContent: noop,
      [Symbol.dispose]: dispose
    };
  });

  return {
    getVisibleContents: (): string[] => Array.from(visibleContents, (entry) => entry.text),
    pluginNoticeComponent: strictProxy<PluginNoticeComponent>({ showNoticeAfterDelay }),
    showNoticeAfterDelay
  };
}

describe('MetadataCacheReadyComponent indexing notice', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should show no notice when the wait is shorter than the delay', async () => {
    const { app, finishIndexing, triggerLayoutReady } = createMockApp();
    const fake = createFakeNoticeComponent();
    const callback = vi.fn();
    const component = new CallbackMetadataCacheReadyComponent(app, callback, { pluginNoticeComponent: fake.pluginNoticeComponent });

    component.load();
    triggerLayoutReady();
    await vi.advanceTimersByTimeAsync(DEFAULT_INDEXING_NOTICE_DELAY_IN_MILLISECONDS - 1);
    finishIndexing();
    await waitForAllAsyncOperations();
    await vi.advanceTimersByTimeAsync(DEFAULT_INDEXING_NOTICE_DELAY_IN_MILLISECONDS);

    expect(fake.showNoticeAfterDelay).toHaveBeenCalledOnce();
    expect(fake.getVisibleContents()).toEqual([]);
    expect(callback).toHaveBeenCalledOnce();
  });

  it('should show the notice during a long wait and close it before the callback runs', async () => {
    const { app, finishIndexing, triggerLayoutReady } = createMockApp();
    const fake = createFakeNoticeComponent();
    let visibleWhenCallbackRan: string[] = [];
    const component = new CallbackMetadataCacheReadyComponent(app, () => {
      visibleWhenCallbackRan = fake.getVisibleContents();
    }, { pluginNoticeComponent: fake.pluginNoticeComponent });

    component.load();
    triggerLayoutReady();
    await vi.advanceTimersByTimeAsync(DEFAULT_INDEXING_NOTICE_DELAY_IN_MILLISECONDS + 1);
    expect(fake.getVisibleContents()).toEqual(['Waiting for Obsidian indexing to finish...']);

    finishIndexing();
    await waitForAllAsyncOperations();

    expect(fake.getVisibleContents()).toEqual([]);
    expect(visibleWhenCallbackRan).toEqual([]);
  });

  it('should honor a custom delay', async () => {
    const { app, finishIndexing, triggerLayoutReady } = createMockApp();
    const fake = createFakeNoticeComponent();
    const component = new MetadataCacheReadyComponent(app, {
      indexingNoticeDelayInMilliseconds: 5000,
      pluginNoticeComponent: fake.pluginNoticeComponent
    });

    component.load();
    triggerLayoutReady();
    await vi.advanceTimersByTimeAsync(4999);
    expect(fake.getVisibleContents()).toEqual([]);
    await vi.advanceTimersByTimeAsync(2);
    expect(fake.getVisibleContents()).toHaveLength(1);
    finishIndexing();
    await waitForAllAsyncOperations();
    expect(fake.getVisibleContents()).toEqual([]);
  });

  it('should close the notice when unloaded during the wait', async () => {
    const { app, finishIndexing, triggerLayoutReady } = createMockApp();
    const fake = createFakeNoticeComponent();
    const callback = vi.fn();
    const component = new CallbackMetadataCacheReadyComponent(app, callback, { pluginNoticeComponent: fake.pluginNoticeComponent });

    component.load();
    triggerLayoutReady();
    await vi.advanceTimersByTimeAsync(DEFAULT_INDEXING_NOTICE_DELAY_IN_MILLISECONDS + 1);
    expect(fake.getVisibleContents()).toHaveLength(1);

    component.unload();
    expect(fake.getVisibleContents()).toEqual([]);

    finishIndexing();
    await waitForAllAsyncOperations();
    expect(callback).not.toHaveBeenCalled();
  });

  it('should show no notice when the plugin turned it off', async () => {
    const { app, finishIndexing, triggerLayoutReady } = createMockApp();
    const fake = createFakeNoticeComponent();
    const component = new MetadataCacheReadyComponent(app, {
      pluginNoticeComponent: fake.pluginNoticeComponent,
      shouldShowIndexingNotice: (): boolean => false
    });

    component.load();
    triggerLayoutReady();
    await vi.advanceTimersByTimeAsync(DEFAULT_INDEXING_NOTICE_DELAY_IN_MILLISECONDS * 2);

    expect(fake.showNoticeAfterDelay).not.toHaveBeenCalled();
    finishIndexing();
    await waitForAllAsyncOperations();
  });

  it('should share one notice among components of one plugin until the last wait ends', async () => {
    const { app, finishIndexing, triggerLayoutReady } = createMockApp();
    const fake = createFakeNoticeComponent();
    const first = new MetadataCacheReadyComponent(app, { pluginNoticeComponent: fake.pluginNoticeComponent });
    const second = new MetadataCacheReadyComponent(app, { pluginNoticeComponent: fake.pluginNoticeComponent });

    first.load();
    second.load();
    triggerLayoutReady();
    await vi.advanceTimersByTimeAsync(DEFAULT_INDEXING_NOTICE_DELAY_IN_MILLISECONDS + 1);

    expect(fake.showNoticeAfterDelay).toHaveBeenCalledOnce();
    expect(fake.getVisibleContents()).toHaveLength(1);

    first.unload();
    expect(fake.getVisibleContents()).toHaveLength(1);

    finishIndexing();
    await waitForAllAsyncOperations();
    expect(fake.getVisibleContents()).toEqual([]);

    expect(fake.showNoticeAfterDelay).toHaveBeenCalledOnce();
  });
});
