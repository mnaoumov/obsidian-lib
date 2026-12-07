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

let constructorSpy: MockInstance;

beforeEach(() => {
  vi.useFakeTimers();
  constructorSpy = vi.spyOn(Notice.prototype, 'constructor__');
});

afterEach(() => {
  flushChangelogNotices();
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
    expect(constructorSpy.mock.calls[0]?.[1]).toBe(0);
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

    expect(getShownFragment().textContent).toBe(['Plugin a', 'Plugin a', 'Plugin b'].map((name) => `${name} updated to 2.0.0.What's newDon't show again`).join(''));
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

  it('should open the changelog and keep the notice when a button is clicked', async () => {
    const { entry, openChangelog } = createEntry('a');
    queueChangelogNotice(entry);
    const notice = flushChangelogNotices();
    const hideSpy = vi.spyOn(Notice.prototype, 'hide');
    const fragmentHost = document.body.createDiv();
    fragmentHost.append(getShownFragment());
    const clickOnHost = vi.fn();
    fragmentHost.addEventListener('click', clickOnHost);

    getButtons(fragmentHost, 'What\'s new')[0]?.click();
    await vi.runAllTimersAsync();
    expect(openChangelog).toHaveBeenCalledOnce();
    expect(clickOnHost).not.toHaveBeenCalled();
    expect(hideSpy).not.toHaveBeenCalled();
    expect(notice).not.toBeNull();
    fragmentHost.remove();
  });

  it('should drop an entry on Don\'t show again and hide the notice once none is left', async () => {
    const first = createEntry('a');
    const second = createEntry('b');
    queueChangelogNotice(first.entry);
    queueChangelogNotice(second.entry);
    flushChangelogNotices();
    const hideSpy = vi.spyOn(Notice.prototype, 'hide');
    const fragment = getShownFragment();

    getButtons(fragment, 'Don\'t show again')[0]?.click();
    await vi.runAllTimersAsync();
    expect(first.neverShowAgain).toHaveBeenCalledOnce();
    expect(hideSpy).not.toHaveBeenCalled();
    expect(fragment.textContent).not.toContain('Plugin a');

    getButtons(fragment, 'Don\'t show again')[0]?.click();
    await vi.runAllTimersAsync();
    expect(second.neverShowAgain).toHaveBeenCalledOnce();
    expect(hideSpy).toHaveBeenCalledOnce();
  });
});
