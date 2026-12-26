// @vitest-environment jsdom

/**
 * @file
 *
 * Tests for the batched changelog notice.
 */

import type { MockInstance } from 'vitest';

import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { Notice } from 'obsidian-test-mocks/obsidian';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { ChangelogNoticeBatchEntry } from './changelog-notice-batch.ts';

import { AUTO_HIDE_NOTICE_DURATION_IN_MILLISECONDS } from './auto-hide-notice.ts';
import {
  CHANGELOG_NOTICE_BATCH_DELAY_IN_MILLISECONDS,
  flushChangelogNotices,
  queueChangelogNotice
} from './changelog-notice-batch.ts';
import { getObsidianLibState } from './obsidian-lib-state.ts';

interface EntryFixture {
  readonly entry: ChangelogNoticeBatchEntry;
  readonly neverShowAgain: ReturnType<typeof vi.fn>;
  readonly openChangelog: ReturnType<typeof vi.fn>;
}

interface ShownNotice {
  readonly clickOnHost: ReturnType<typeof vi.fn>;
  readonly fragmentHost: HTMLElement;
  readonly hideSpy: MockInstance;
}

let constructorSpy: MockInstance;

beforeEach(() => {
  vi.useFakeTimers();
  constructorSpy = vi.spyOn(Notice.prototype, 'constructor__');
});

afterEach(() => {
  flushChangelogNotices();
  document.body.empty();
  vi.useRealTimers();
});

function createEntry(pluginId: string, version = '2.0.0'): EntryFixture {
  const neverShowAgain = vi.fn(noopAsync);
  const openChangelog = vi.fn(noopAsync);
  return {
    entry: { neverShowAgain, openChangelog, pluginId, pluginName: `Plugin ${pluginId}`, version },
    neverShowAgain,
    openChangelog
  };
}

function getButtons(parentNode: ParentNode, text: string): HTMLButtonElement[] {
  return [...parentNode.querySelectorAll('button')].filter((button) => button.textContent === text);
}

function getShownFragment(): DocumentFragment {
  return constructorSpy.mock.calls[0]?.[0] as DocumentFragment;
}

function showInHost(): ShownNotice {
  flushChangelogNotices();
  const hideSpy = vi.spyOn(Notice.prototype, 'hide');
  const fragmentHost = document.body.createDiv();
  fragmentHost.append(getShownFragment());
  const clickOnHost = vi.fn();
  fragmentHost.addEventListener('click', clickOnHost);
  return { clickOnHost, fragmentHost, hideSpy };
}

describe('changelog notice batch', () => {
  it('should show one notice for every plugin queued within the delay', () => {
    queueChangelogNotice(createEntry('a').entry);
    vi.advanceTimersByTime(CHANGELOG_NOTICE_BATCH_DELAY_IN_MILLISECONDS - 1);
    queueChangelogNotice(createEntry('b', '3.1.0').entry);
    queueChangelogNotice(createEntry('a', '2.1.0').entry);
    vi.advanceTimersByTime(CHANGELOG_NOTICE_BATCH_DELAY_IN_MILLISECONDS - 1);
    expect(constructorSpy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(constructorSpy).toHaveBeenCalledOnce();
    // It only informs, so it hides by itself.
    expect(constructorSpy.mock.calls[0]?.[1]).toBe(AUTO_HIDE_NOTICE_DURATION_IN_MILLISECONDS);
    const text = getShownFragment().textContent;
    expect(text).toContain('Plugin b updated to 3.1.0.');
    expect(text).toContain('Plugin a updated to 2.1.0.');
    expect(text).not.toContain('2.0.0');
  });

  it.each([
    ['in one load order', ['b', 'c', 'a']],
    ['in the other load order', ['a', 'c', 'b']]
  ])('should list the plugins by name, then id, %s', (_title, loadOrder) => {
    for (const pluginId of loadOrder) {
      const { entry } = createEntry(pluginId);
      queueChangelogNotice(pluginId === 'c' ? { ...entry, pluginName: 'Plugin a' } : entry);
    }
    vi.advanceTimersByTime(CHANGELOG_NOTICE_BATCH_DELAY_IN_MILLISECONDS);

    expect(getShownFragment().textContent).toBe(
      `${['Plugin a', 'Plugin a', 'Plugin b'].map((name) => `${name} updated to 2.0.0.What's new`).join('')}CloseDon't show again`
    );
  });

  it.each([
    ['queued first', true],
    ['queued last', false]
  ])('should keep one entry per plugin, the release notes one, when it is %s', async (_title, isReleaseNotesFirst) => {
    const changelog = createEntry('a');
    const releaseNotes = createEntry('a');
    const releaseNotesEntry = { ...releaseNotes.entry, hasReleaseNotes: true };
    const entries = isReleaseNotesFirst ? [releaseNotesEntry, changelog.entry] : [changelog.entry, releaseNotesEntry];
    const dequeueFunctions = entries.map((entry) => queueChangelogNotice(entry));
    // Taking the plain entry out must not take the release notes with it.
    dequeueFunctions[entries.indexOf(changelog.entry)]?.();
    vi.advanceTimersByTime(CHANGELOG_NOTICE_BATCH_DELAY_IN_MILLISECONDS);

    const whatsNewButtons = getButtons(getShownFragment(), 'What\'s new');
    expect(whatsNewButtons).toHaveLength(1);
    whatsNewButtons[0]?.click();
    await vi.runAllTimersAsync();
    expect(releaseNotes.openChangelog).toHaveBeenCalledOnce();
    expect(changelog.openChangelog).not.toHaveBeenCalled();
  });

  it('should replace an earlier release notes entry of the same plugin with a newer one', () => {
    queueChangelogNotice({ ...createEntry('a', '2.0.0').entry, hasReleaseNotes: true });
    queueChangelogNotice({ ...createEntry('a', '2.1.0').entry, hasReleaseNotes: true });
    vi.advanceTimersByTime(CHANGELOG_NOTICE_BATCH_DELAY_IN_MILLISECONDS);
    expect(getShownFragment().textContent).toContain('2.1.0');
    expect(getShownFragment().textContent).not.toContain('2.0.0');
  });

  it('should list in order a queue an older copy left unsorted', () => {
    getObsidianLibState('changelogNoticeBatchV1', {}).value = {
      entries: [createEntry('b').entry, createEntry('a').entry],
      timeoutId: null
    };

    flushChangelogNotices();

    const text = getShownFragment().textContent;
    expect(text.indexOf('Plugin a')).toBeLessThan(text.indexOf('Plugin b'));
  });

  it('should show nothing when the queue is empty or the entry was taken out', () => {
    expect(flushChangelogNotices()).toBeNull();
    const dequeue = queueChangelogNotice(createEntry('a').entry);
    dequeue();
    vi.advanceTimersByTime(CHANGELOG_NOTICE_BATCH_DELAY_IN_MILLISECONDS);
    expect(constructorSpy).not.toHaveBeenCalled();
  });

  it('should give one plugin all three buttons in one row', () => {
    queueChangelogNotice(createEntry('a').entry);
    flushChangelogNotices();
    const rows = [...getShownFragment().querySelectorAll('.plugin-notice-buttons')];
    expect(rows.map((row) => [...row.querySelectorAll('button')].map((button) => button.textContent))).toEqual([['What\'s new', 'Close', 'Don\'t show again']]);
  });

  it.each([
    ['What\'s new', { openedCount: 1, savedCount: 0 }],
    ['Close', { openedCount: 0, savedCount: 0 }],
    ['Don\'t show again', { openedCount: 0, savedCount: 1 }]
  ])('should hide the notice of one plugin on %s', async (buttonText, { openedCount, savedCount }) => {
    const { entry, neverShowAgain, openChangelog } = createEntry('a');
    queueChangelogNotice(entry);
    const { clickOnHost, fragmentHost, hideSpy } = showInHost();

    getButtons(fragmentHost, buttonText)[0]?.click();
    await vi.runAllTimersAsync();
    expect(openChangelog).toHaveBeenCalledTimes(openedCount);
    expect(neverShowAgain).toHaveBeenCalledTimes(savedCount);
    expect(clickOnHost).not.toHaveBeenCalled();
    expect(hideSpy).toHaveBeenCalledOnce();
  });

  it('should drop only the plugin whose What\'s new was clicked, and hide the notice once none is left', async () => {
    const first = createEntry('a');
    const second = createEntry('b');
    queueChangelogNotice(first.entry);
    queueChangelogNotice(second.entry);
    const { clickOnHost, fragmentHost, hideSpy } = showInHost();

    getButtons(fragmentHost, 'What\'s new')[0]?.click();
    await vi.runAllTimersAsync();
    expect(first.openChangelog).toHaveBeenCalledOnce();
    expect(second.openChangelog).not.toHaveBeenCalled();
    expect(clickOnHost).not.toHaveBeenCalled();
    expect(hideSpy).not.toHaveBeenCalled();
    expect(fragmentHost.textContent).toBe('Plugin b updated to 2.0.0.What\'s newCloseDon\'t show again');

    getButtons(fragmentHost, 'What\'s new')[0]?.click();
    await vi.runAllTimersAsync();
    expect(second.openChangelog).toHaveBeenCalledOnce();
    expect(hideSpy).toHaveBeenCalledOnce();
  });

  it.each([
    ['Close', 0],
    ['Don\'t show again', 1]
  ])('should answer for every plugin still listed on %s', async (buttonText, savedCount) => {
    const dismissed = createEntry('a');
    const listed = [createEntry('b'), createEntry('c')];
    for (const { entry } of [dismissed, ...listed]) {
      queueChangelogNotice(entry);
    }
    const { clickOnHost, fragmentHost, hideSpy } = showInHost();
    getButtons(fragmentHost, 'What\'s new')[0]?.click();
    await vi.runAllTimersAsync();

    expect(getButtons(fragmentHost, buttonText)).toHaveLength(1);
    getButtons(fragmentHost, buttonText)[0]?.click();
    await vi.runAllTimersAsync();
    expect(dismissed.neverShowAgain).not.toHaveBeenCalled();
    for (const { neverShowAgain, openChangelog } of listed) {
      expect(neverShowAgain).toHaveBeenCalledTimes(savedCount);
      expect(openChangelog).not.toHaveBeenCalled();
    }
    expect(clickOnHost).not.toHaveBeenCalled();
    expect(hideSpy).toHaveBeenCalledOnce();
  });
});
