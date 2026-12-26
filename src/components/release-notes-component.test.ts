// @vitest-environment jsdom

/**
 * @file
 *
 * Tests for {@link ReleaseNotesComponent}.
 */

import type {
  App as AppOriginal,
  PluginManifest
} from 'obsidian';
import type { Mock } from 'vitest';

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
import type { AlertParams } from '../modals/alert.ts';
import type { PluginSettingsComponentBase } from './plugin-settings-component.ts';
import type { ReleaseNotes } from './release-notes-component.ts';

import { ShowChangelogOn } from '../changelog-notice.ts';
import { ChangelogNoticeController } from '../plugin/changelog-notice-controller.ts';
import { ReleaseNotesComponent } from './release-notes-component.ts';

interface ComponentContext {
  readonly changelogNoticeController: ChangelogNoticeController;
  readonly component: ReleaseNotesComponent;
  /**
   * Completes the host's pending settings load, optionally with the shown versions the file turned out to
   * hold. Only meaningful when the component was created with `isSettingsLoadPending`.
   */
  readonly finishSettingsLoad: (shownVersions?: readonly string[]) => void;
  readonly getShownVersions: () => readonly string[];
  readonly setShownReleaseNoteVersions: Mock<(versions: readonly string[]) => void>;
  readonly triggerLayoutReady: () => void;
}

interface CreateComponentOptions {
  readonly defaultShowChangelogOn?: ShowChangelogOn;
  readonly isFirstInstall?: boolean;
  readonly isSettingsLoadPending?: boolean;
  readonly releaseNotes?: ReleaseNotes;
  readonly shouldShowReleaseNotes?: () => boolean;
  readonly shownVersions?: readonly string[];
}

const PLUGIN_NAME = 'Sample Plugin';

const { mockAlert, mockDequeue, mockQueueChangelogNotice } = vi.hoisted(() => ({
  mockAlert: vi.fn(),
  mockDequeue: vi.fn(),
  mockQueueChangelogNotice: vi.fn()
}));

vi.mock('../changelog-notice-batch.ts', () => ({
  queueChangelogNotice: mockQueueChangelogNotice
}));

vi.mock('../modals/alert.ts', () => ({
  alert: mockAlert
}));

beforeEach(() => {
  vi.clearAllMocks();
  mockAlert.mockResolvedValue(undefined);
  mockQueueChangelogNotice.mockReturnValue(mockDequeue);
  vi.useFakeTimers();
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

  let shownVersions = options.shownVersions ?? [];
  const setShownReleaseNoteVersions = vi.fn((versions: readonly string[]) => {
    shownVersions = versions;
  });

  let resolveSettingsLoad = noop;
  const settingsLoadPromise = options.isSettingsLoadPending
    ? new Promise<void>((resolve) => {
      resolveSettingsLoad = resolve;
    })
    : noopAsync();

  let record: unknown;
  const pluginSettingsComponent = strictProxy<PluginSettingsComponentBase<object>>({
    getLibraryRecordValue: (): unknown => record,
    isFirstInstall: options.isFirstInstall ?? false,
    setLibraryRecordValue: (_key: string, value: unknown): Promise<void> => {
      record = value;
      return noopAsync();
    },
    whenLoadedFromFile: (): Promise<void> => settingsLoadPromise
  });
  const component = new ReleaseNotesComponent({
    app,
    defaultShowChangelogOn: options.defaultShowChangelogOn,
    getShownReleaseNoteVersions: (): readonly string[] => shownVersions,
    gitHubRepo: 'owner/repo',
    manifest: castTo<PluginManifest>({ id: 'sample-plugin', name: PLUGIN_NAME, version: '2.1.0' }),
    pluginSettingsComponent,
    releaseNotesProvider: (): ReleaseNotes => options.releaseNotes ?? createReleaseNotes('1.0.0', '2.0.0'),
    setShownReleaseNoteVersions,
    ...(options.shouldShowReleaseNotes && { shouldShowReleaseNotes: options.shouldShowReleaseNotes })
  });

  return {
    // The settings tab builds a controller of its own over the same settings component.
    changelogNoticeController: new ChangelogNoticeController({ defaultShowChangelogOn: ShowChangelogOn.MajorUpdates, pluginSettingsComponent }),
    component,
    finishSettingsLoad: (shownVersionsFromFile?: readonly string[]): void => {
      if (shownVersionsFromFile) {
        shownVersions = shownVersionsFromFile;
      }
      resolveSettingsLoad();
    },
    getShownVersions: (): readonly string[] => shownVersions,
    setShownReleaseNoteVersions,
    triggerLayoutReady: (): void => {
      layoutReadyCallback?.();
    }
  };
}

function createReleaseNotes(...versions: string[]): ReleaseNotes {
  return Object.fromEntries(versions.map((version) => [
    version,
    createFragment((f) => {
      f.appendText(`Note ${version}`);
    })
  ]));
}

function getAlertParams(): AlertParams {
  const params = mockAlert.mock.calls[0]?.[0] as AlertParams | undefined;
  if (!params) {
    throw new Error('alert was not called.');
  }
  return params;
}

function getQueuedEntry(): ChangelogNoticeBatchEntry {
  const entry = mockQueueChangelogNotice.mock.calls[0]?.[0] as ChangelogNoticeBatchEntry | undefined;
  if (!entry) {
    throw new Error('No notice was queued.');
  }
  return entry;
}

async function loadAndReachLayoutReady(context: ComponentContext): Promise<void> {
  context.component.load();
  context.triggerLayoutReady();
  await vi.runAllTimersAsync();
}

async function openReleaseNotes(): Promise<HTMLElement> {
  await getQueuedEntry().openChangelog();
  const container = createDiv();
  container.append(getAlertParams().message);
  return container;
}

describe('ReleaseNotesComponent', () => {
  it('should announce the unseen notes in the notice and open no modal', async () => {
    const context = createComponent();
    await loadAndReachLayoutReady(context);

    expect(mockAlert).not.toHaveBeenCalled();
    expect(mockQueueChangelogNotice).toHaveBeenCalledOnce();
    expect(getQueuedEntry()).toMatchObject({ hasReleaseNotes: true, pluginId: 'sample-plugin', pluginName: PLUGIN_NAME, version: '2.1.0' });
    expect(context.getShownVersions()).toEqual(['1.0.0', '2.0.0']);

    context.component.unload();
    expect(mockDequeue).toHaveBeenCalledOnce();
  });

  it('should open the latest note in full and the earlier ones collapsed, newest first', async () => {
    // Written out of order, and with two-digit parts, so neither key order nor string order gives the right answer.
    const context = createComponent({ releaseNotes: createReleaseNotes('10.0.0', '2.0.0', '9.1.0') });
    await loadAndReachLayoutReady(context);
    const container = await openReleaseNotes();

    const title = getAlertParams().title as DocumentFragment;
    expect(title.textContent).toBe(`${PLUGIN_NAME} release notes`);
    expect(title.querySelector('code')?.textContent).toBe(PLUGIN_NAME);
    expect(Array.from(container.querySelectorAll('h3'), (el) => el.textContent)).toEqual(['10.0.0']);
    const detailsEls = [...container.querySelectorAll('details')];
    expect(detailsEls.map((el) => el.textContent)).toEqual(['9.1.0Note 9.1.0', '2.0.0Note 2.0.0']);
    expect(detailsEls.map((el) => el.open)).toEqual([false, false]);
    expect(container.textContent).toBe('10.0.0Note 10.0.09.1.0Note 9.1.02.0.0Note 2.0.0Full changelog');
    expect(context.getShownVersions()).toEqual(['2.0.0', '9.1.0', '10.0.0']);
  });

  it('should link the notes to the changelog', async () => {
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    await loadAndReachLayoutReady(createComponent());
    const container = await openReleaseNotes();

    const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
    container.querySelector('a')?.dispatchEvent(clickEvent);
    await vi.runAllTimersAsync();
    expect(clickEvent.defaultPrevented).toBe(true);
    expect(openSpy).toHaveBeenCalledExactlyOnceWith('https://github.com/owner/repo/blob/HEAD/CHANGELOG.md#210', '_blank');
  });

  it('should skip the notes already shown and keep the stored ones', async () => {
    const context = createComponent({ shownVersions: ['1.0.0'] });
    await loadAndReachLayoutReady(context);

    const container = await openReleaseNotes();
    expect(container.textContent).not.toContain('1.0.0');
    expect(context.setShownReleaseNoteVersions).toHaveBeenCalledWith(['1.0.0', '2.0.0']);
  });

  it('should let the settings tab open every note, the ones already shown included, until it unloads', async () => {
    const context = createComponent({ shownVersions: ['1.0.0', '2.0.0'] });
    expect(context.changelogNoticeController.releaseNotesOpener).toBeNull();
    await loadAndReachLayoutReady(context);
    expect(mockQueueChangelogNotice).not.toHaveBeenCalled();

    await context.changelogNoticeController.releaseNotesOpener?.();
    expect((getAlertParams().message as DocumentFragment).textContent).toBe('2.0.0Note 2.0.01.0.0Note 1.0.0Full changelog');

    context.component.unload();
    expect(context.changelogNoticeController.releaseNotesOpener).toBeNull();
  });

  it('should leave the settings tab on the changelog for a plugin with no notes', async () => {
    const context = createComponent({ releaseNotes: {} });
    await loadAndReachLayoutReady(context);
    expect(context.changelogNoticeController.releaseNotesOpener).toBeNull();
  });

  it('should announce nothing when every note has been shown', async () => {
    const context = createComponent({ shownVersions: ['1.0.0', '2.0.0'] });
    await loadAndReachLayoutReady(context);

    expect(mockQueueChangelogNotice).not.toHaveBeenCalled();
    expect(context.setShownReleaseNoteVersions).not.toHaveBeenCalled();
  });

  it('should neither announce nor record anything while the gate declines', async () => {
    const context = createComponent({ shouldShowReleaseNotes: () => false });
    await loadAndReachLayoutReady(context);

    expect(mockQueueChangelogNotice).not.toHaveBeenCalled();
    expect(context.setShownReleaseNoteVersions).not.toHaveBeenCalled();
  });

  it('should record every note without announcing any on a first install', async () => {
    const context = createComponent({ isFirstInstall: true });
    await loadAndReachLayoutReady(context);

    expect(mockQueueChangelogNotice).not.toHaveBeenCalled();
    expect(context.getShownVersions()).toEqual(['1.0.0', '2.0.0']);
  });

  it('should ask the gate and record every note, but announce none, while the user wants no changelog', async () => {
    const shouldShowReleaseNotes = vi.fn(() => true);
    const context = createComponent({ defaultShowChangelogOn: ShowChangelogOn.Never, shouldShowReleaseNotes });
    await loadAndReachLayoutReady(context);

    expect(shouldShowReleaseNotes).toHaveBeenCalledOnce();
    expect(mockQueueChangelogNotice).not.toHaveBeenCalled();
    expect(context.getShownVersions()).toEqual(['1.0.0', '2.0.0']);
  });

  it('should announce the notes under any setting but never, and store never on request', async () => {
    const context = createComponent({ defaultShowChangelogOn: ShowChangelogOn.MajorUpdates, shownVersions: ['1.0.0'] });
    await loadAndReachLayoutReady(context);
    await getQueuedEntry().neverShowAgain();
    mockQueueChangelogNotice.mockClear();

    // The same settings record, one more unseen note.
    context.setShownReleaseNoteVersions([]);
    context.component.unload();
    await loadAndReachLayoutReady(context);
    expect(mockQueueChangelogNotice).not.toHaveBeenCalled();
    expect(context.getShownVersions()).toEqual(['1.0.0', '2.0.0']);
  });

  it('should wait for the host settings before reading the shown versions', async () => {
    // The regression this component was built to fail: when the plugin is enabled after the layout is ready,
    // the layout-ready callback fires while the host's settings are still being read, so reading right then
    // sees the default empty list and announces every note again on every start.
    const context = createComponent({ isSettingsLoadPending: true });
    await loadAndReachLayoutReady(context);
    expect(context.setShownReleaseNoteVersions).not.toHaveBeenCalled();

    context.finishSettingsLoad(['1.0.0', '2.0.0']);
    await vi.runAllTimersAsync();
    expect(mockQueueChangelogNotice).not.toHaveBeenCalled();
  });

  it('should announce nothing when unloaded while the host settings were loading', async () => {
    const context = createComponent({ isSettingsLoadPending: true });
    await loadAndReachLayoutReady(context);

    context.component.unload();
    context.finishSettingsLoad();
    await vi.runAllTimersAsync();
    expect(context.setShownReleaseNoteVersions).not.toHaveBeenCalled();
    expect(mockQueueChangelogNotice).not.toHaveBeenCalled();
  });

  it('should queue nothing when unloaded while the notes were being recorded', async () => {
    const context = createComponent();
    context.setShownReleaseNoteVersions.mockImplementation(() => {
      context.component.unload();
    });
    await loadAndReachLayoutReady(context);

    expect(context.setShownReleaseNoteVersions).toHaveBeenCalledOnce();
    expect(mockQueueChangelogNotice).not.toHaveBeenCalled();
  });
});
