// @vitest-environment jsdom

/**
 * @file
 *
 * Tests for {@link ChangelogNoticeComponent}.
 */

import type {
  App as AppOriginal,
  PluginManifest
} from 'obsidian';

import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { ChangelogNoticeBatchEntry } from '../changelog-notice-batch.ts';
import type { PluginSettingsComponentBase } from './plugin-settings-component.ts';

import { ShowChangelogOn } from '../changelog-notice.ts';
import { ChangelogNoticeController } from '../plugin/changelog-notice-controller.ts';
import { ChangelogNoticeComponent } from './changelog-notice-component.ts';

const { mockDequeue, mockGetCommunityPluginRepo, mockQueueChangelogNotice } = vi.hoisted(() => ({
  mockDequeue: vi.fn(),
  mockGetCommunityPluginRepo: vi.fn(),
  mockQueueChangelogNotice: vi.fn()
}));

vi.mock('../changelog-notice-batch.ts', () => ({
  queueChangelogNotice: mockQueueChangelogNotice
}));

vi.mock('../community-plugins.ts', () => ({
  getCommunityPluginRepo: mockGetCommunityPluginRepo
}));

interface ComponentContext {
  readonly component: ChangelogNoticeComponent;
  readonly controller: ChangelogNoticeController;
  readonly finishSettingsLoad: () => void;
  readonly triggerLayoutReady: () => void;
}

interface CreateComponentOptions {
  readonly changelogUrlProvider?: (version: string) => null | string;
  readonly gitHubRepo?: string;
  readonly isSettingsLoadPending?: boolean;
  readonly record?: unknown;
  readonly version?: string;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  mockQueueChangelogNotice.mockReturnValue(mockDequeue);
  mockGetCommunityPluginRepo.mockResolvedValue(null);
});

afterEach(() => {
  vi.useRealTimers();
});

function createComponent(options: CreateComponentOptions = {}): ComponentContext {
  let layoutReadyCallback: (() => void) | undefined;
  const app = strictProxy<AppOriginal>({
    workspace: {
      onLayoutReady: vi.fn((callback: () => void) => {
        layoutReadyCallback = callback;
      })
    }
  });

  let record = options.record;
  let resolveSettingsLoad = noop;
  const settingsLoadPromise = options.isSettingsLoadPending
    ? new Promise<void>((resolve) => {
      resolveSettingsLoad = resolve;
    })
    : noopAsync();
  const controller = new ChangelogNoticeController({
    defaultShowChangelogOn: ShowChangelogOn.MajorAndMinorUpdates,
    pluginSettingsComponent: castTo<PluginSettingsComponentBase<object>>({
      getLibraryRecordValue: (): unknown => record,
      setLibraryRecordValue: (_key: string, value: unknown): Promise<void> => {
        record = value;
        return noopAsync();
      },
      whenLoadedFromFile: (): Promise<void> => settingsLoadPromise
    })
  });

  const component = new ChangelogNoticeComponent({
    app,
    changelogNoticeController: controller,
    changelogUrlProvider: options.changelogUrlProvider,
    gitHubRepo: options.gitHubRepo,
    manifest: castTo<PluginManifest>({ id: 'sample-plugin', name: 'Sample Plugin', version: options.version ?? '1.1.0' })
  });

  return {
    component,
    controller,
    finishSettingsLoad: (): void => {
      resolveSettingsLoad();
    },
    triggerLayoutReady: (): void => {
      layoutReadyCallback?.();
    }
  };
}

function getQueuedEntry(): ChangelogNoticeBatchEntry {
  const entry = mockQueueChangelogNotice.mock.calls[0]?.[0] as ChangelogNoticeBatchEntry | undefined;
  if (!entry) {
    throw new Error('No changelog notice was queued.');
  }
  return entry;
}

async function loadAndReachLayoutReady(context: ComponentContext): Promise<void> {
  context.component.load();
  context.triggerLayoutReady();
  await vi.runAllTimersAsync();
}

describe('ChangelogNoticeComponent', () => {
  it('should record the version and queue nothing on a first install', async () => {
    const context = createComponent();
    await loadAndReachLayoutReady(context);
    expect(context.controller.lastSeenVersion).toBe('1.1.0');
    expect(mockQueueChangelogNotice).not.toHaveBeenCalled();
  });

  it('should queue nothing for an update the setting does not cover', async () => {
    const context = createComponent({ record: { lastSeenVersion: '1.0.9' } });
    await loadAndReachLayoutReady(context);
    expect(context.controller.lastSeenVersion).toBe('1.1.0');

    const patchContext = createComponent({ record: { lastSeenVersion: '1.1.0' }, version: '1.1.1' });
    await loadAndReachLayoutReady(patchContext);
    expect(mockQueueChangelogNotice).toHaveBeenCalledOnce();
  });

  it('should queue the notice for a qualifying update, and take it out on unload', async () => {
    const context = createComponent({ record: { lastSeenVersion: '1.0.0' } });
    await loadAndReachLayoutReady(context);
    const entry = getQueuedEntry();
    expect(entry).toMatchObject({ pluginId: 'sample-plugin', pluginName: 'Sample Plugin', version: '1.1.0' });

    await entry.neverShowAgain();
    expect(context.controller.showChangelogOn).toBe(ShowChangelogOn.Never);

    context.component.unload();
    expect(mockDequeue).toHaveBeenCalledOnce();
  });

  it('should wait for the settings load, and do nothing when unloaded meanwhile', async () => {
    const context = createComponent({ isSettingsLoadPending: true, record: { lastSeenVersion: '1.0.0' } });
    await loadAndReachLayoutReady(context);
    expect(mockQueueChangelogNotice).not.toHaveBeenCalled();
    context.component.unload();
    context.finishSettingsLoad();
    await vi.runAllTimersAsync();
    expect(mockQueueChangelogNotice).not.toHaveBeenCalled();
    expect(context.controller.lastSeenVersion).toBe('1.0.0');
  });

  it('should open the provided changelog link first, then GitHub, then the community page', async () => {
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);

    const providedContext = createComponent({ changelogUrlProvider: (version) => `https://docs.example/changelog#${version}`, record: { lastSeenVersion: '1.0.0' } });
    await loadAndReachLayoutReady(providedContext);
    await getQueuedEntry().openChangelog();
    expect(openSpy).toHaveBeenLastCalledWith('https://docs.example/changelog#1.1.0', '_blank');

    mockQueueChangelogNotice.mockClear();
    const repoContext = createComponent({ changelogUrlProvider: () => null, gitHubRepo: 'owner/repo', record: { lastSeenVersion: '1.0.0' } });
    await loadAndReachLayoutReady(repoContext);
    await getQueuedEntry().openChangelog();
    expect(openSpy).toHaveBeenLastCalledWith('https://github.com/owner/repo/blob/HEAD/CHANGELOG.md#110', '_blank');

    mockQueueChangelogNotice.mockClear();
    mockGetCommunityPluginRepo.mockResolvedValueOnce('listed/repo');
    const listedContext = createComponent({ record: { lastSeenVersion: '1.0.0' } });
    await loadAndReachLayoutReady(listedContext);
    await getQueuedEntry().openChangelog();
    expect(openSpy).toHaveBeenLastCalledWith('https://github.com/listed/repo/blob/HEAD/CHANGELOG.md#110', '_blank');

    mockGetCommunityPluginRepo.mockRejectedValueOnce(new Error('offline'));
    await getQueuedEntry().openChangelog();
    expect(openSpy).toHaveBeenLastCalledWith('obsidian://show-plugin?id=sample-plugin', '_blank');
  });
});
