/**
 * @file
 *
 * Batches the changelog notices of every plugin that updated at once into a single notice.
 *
 * Every plugin bundles its own copy of this library, so the queue lives in the realm's shared-state bag under
 * `changelogNoticeBatchV1`. Each copy queues its entry and restarts one shared debounce timer; whichever copy's
 * timer fires renders the notice for everyone. The queue is a cross-copy wire format: plain objects and plain
 * functions only, fields only ever added, and a change of meaning moves to a new key.
 *
 * The notice lists the plugins by name, then id, never in the order they loaded. The queue is kept in that order too,
 * so an older copy whose timer fires lists them the same way.
 */

import type { ValueWrapper } from '@mnaoumov/typescript-lib/value-wrapper';

import { convertAsyncToSync } from '@mnaoumov/typescript-lib/async';
import {
  ButtonComponent,
  Notice
} from 'obsidian';

import { CssClass } from './css-class.ts';
import {
  asCodeBlock,
  createFragmentWithCodeBlocks
} from './html-element.ts';
import { t } from './i18n/i18n.ts';
import { getObsidianLibState } from './obsidian-lib-state.ts';

/**
 * One plugin's entry in the batched changelog notice.
 */
export interface ChangelogNoticeBatchEntry {
  /**
   * Sets the plugin's `Show changelog on` setting to never.
   *
   * @returns A {@link Promise} that resolves when the setting is saved.
   */
  readonly neverShowAgain: () => Promise<void>;

  /**
   * Opens the plugin's changelog in the browser.
   *
   * @returns A {@link Promise} that resolves once the browser was asked to open it.
   */
  readonly openChangelog: () => Promise<void>;

  /**
   * The plugin id, which identifies the entry: a plugin queued again replaces its earlier entry.
   */
  readonly pluginId: string;

  /**
   * The plugin's display name.
   */
  readonly pluginName: string;

  /**
   * The version the plugin updated to.
   */
  readonly version: string;
}

interface ChangelogNoticeBatchState {
  readonly entries: readonly ChangelogNoticeBatchEntry[];
  readonly timeoutId: null | number;
}

/**
 * How long the batch waits after the latest queued entry before it shows the notice, so plugins loading one after
 * another at startup share one notice.
 */
export const CHANGELOG_NOTICE_BATCH_DELAY_IN_MILLISECONDS = 2000;

const CHANGELOG_NOTICE_BATCH_STATE_KEY = 'changelogNoticeBatchV1';

/**
 * Shows the queued changelog notices now, as one notice, and empties the queue.
 *
 * @returns The notice, or `null` when the queue was empty.
 */
export function flushChangelogNotices(): Notice | null {
  const stateWrapper = getBatchStateWrapper();
  const { entries, timeoutId } = stateWrapper.value;
  if (timeoutId !== null) {
    window.clearTimeout(timeoutId);
  }
  stateWrapper.value = { entries: [], timeoutId: null };
  const sortedEntries = sortEntries(entries);
  if (sortedEntries.length === 0) {
    return null;
  }

  let notice: Notice | null = null;
  function hideNotice(): void {
    notice?.hide();
  }
  const fragment = createFragment((fragmentEl) => {
    const entriesEl = fragmentEl.createDiv();
    for (const entry of sortedEntries) {
      const entryEl = entriesEl.createDiv();
      entryEl.append(createFragmentWithCodeBlocks(t(($) => $.obsidianLib.changelogNotice.updated, {
        pluginName: asCodeBlock(entry.pluginName),
        version: entry.version
      })));
      const buttonsEl = entryEl.createDiv({
        cls: [CssClass.LibraryName, CssClass.PluginSuggestionNoticeButtons]
      });

      // Every button completes what its entry asks of the user, so each one takes the entry off the notice, and the
      // last entry to go takes the notice with it.
      function dismissEntry(): void {
        entryEl.remove();
        if (entriesEl.childElementCount === 0) {
          hideNotice();
        }
      }

      const whatsNewButton = new ButtonComponent(buttonsEl)
        .setButtonText(t(($) => $.obsidianLib.changelogNotice.whatsNew))
        .setCta()
        .onClick(convertAsyncToSync(async () => {
          dismissEntry();
          await entry.openChangelog();
        }));
      const closeButton = new ButtonComponent(buttonsEl)
        .setButtonText(t(($) => $.obsidianLib.changelogNotice.close))
        .onClick(() => {
          dismissEntry();
        });
      const neverShowAgainButton = new ButtonComponent(buttonsEl)
        .setButtonText(t(($) => $.obsidianLib.changelogNotice.neverShowAgain))
        .onClick(convertAsyncToSync(async () => {
          dismissEntry();
          await entry.neverShowAgain();
        }));

      // A click on the notice hides it; a click on a button must leave the other plugins' entries in view.
      for (const button of [whatsNewButton, closeButton, neverShowAgainButton]) {
        button.buttonEl.addEventListener('click', ($event) => {
          $event.stopPropagation();
        });
      }
    }
  });

  notice = new Notice(fragment, 0);
  return notice;
}

/**
 * Queues one plugin's changelog notice, replacing its earlier entry, and restarts the batch delay.
 *
 * @param entry - The entry.
 * @returns A function that takes the entry out of the queue again, for a plugin that unloads before the notice
 * is shown.
 */
export function queueChangelogNotice(entry: ChangelogNoticeBatchEntry): () => void {
  const stateWrapper = getBatchStateWrapper();
  const { entries, timeoutId } = stateWrapper.value;
  if (timeoutId !== null) {
    window.clearTimeout(timeoutId);
  }
  stateWrapper.value = {
    entries: sortEntries([...entries.filter((queuedEntry) => queuedEntry.pluginId !== entry.pluginId), entry]),
    timeoutId: window.setTimeout(() => {
      flushChangelogNotices();
    }, CHANGELOG_NOTICE_BATCH_DELAY_IN_MILLISECONDS)
  };

  return (): void => {
    const currentWrapper = getBatchStateWrapper();
    currentWrapper.value = {
      ...currentWrapper.value,
      entries: currentWrapper.value.entries.filter((queuedEntry) => queuedEntry !== entry)
    };
  };
}

function compareEntries(a: ChangelogNoticeBatchEntry, b: ChangelogNoticeBatchEntry): number {
  return compareStrings(a.pluginName, b.pluginName) || compareStrings(a.pluginId, b.pluginId);
}

function compareStrings(a: string, b: string): number {
  if (a === b) {
    return 0;
  }

  return a < b ? -1 : 1;
}

function getBatchStateWrapper(): ValueWrapper<ChangelogNoticeBatchState> {
  return getObsidianLibState<ChangelogNoticeBatchState>(CHANGELOG_NOTICE_BATCH_STATE_KEY, { entries: [], timeoutId: null });
}

function sortEntries(entries: readonly ChangelogNoticeBatchEntry[]): ChangelogNoticeBatchEntry[] {
  return [...entries].sort(compareEntries);
}
