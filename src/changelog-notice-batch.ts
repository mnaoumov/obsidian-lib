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
 * One plugin has one entry. When it queues both a plain changelog entry and one announcing its release notes
 * (`release-notes-component.ts`), the release notes entry stays, whichever was queued first.
 *
 * The notice lists the plugins by name, then id, never in the order they loaded. The queue is kept in that order too,
 * so an older copy whose timer fires lists them the same way.
 *
 * For one plugin the three buttons share one row. For several, each plugin has its own `What's new` and
 * `Don't show again` below its text, which answer for it alone and take it off the notice, and one `Close` and one
 * `Don't show any again` at the bottom answer for every plugin still listed. A long list scrolls above those two,
 * because Obsidian does not scroll a notice taller than its window.
 *
 * A plugin that updates while a changelog notice is still open joins it: the open notice is replaced by one that lists
 * its still-listed plugins and the new one. The copy that shows a notice publishes it for that under
 * `changelogNoticeShownV1`, a wire format like the queue. It is a key of its own rather than a field of the queue's
 * state, because a copy that does not know the field drops it each time it queues an entry.
 *
 * The notice only informs, so it hides by itself. The `Updates` section of each plugin's settings tab opens the same
 * changelog later.
 */

import type { ValueWrapper } from '@mnaoumov/typescript-lib/value-wrapper';
import type { Notice } from 'obsidian';

import { noop } from '@mnaoumov/typescript-lib/function';

import type {
  CreateNoticeButtonsParams,
  NoticeButton
} from './notice-buttons.ts';

import { showAutoHideNotice } from './auto-hide-notice.ts';
import { CssClass } from './css-class.ts';
import {
  asCodeBlock,
  createFragmentWithCodeBlocks
} from './html-element.ts';
import { t } from './i18n/i18n.ts';
import { createNoticeButtons } from './notice-buttons.ts';
import { getObsidianLibState } from './obsidian-lib-state.ts';
import { addPluginCssClasses } from './plugin/plugin-context.ts';

/**
 * One plugin's entry in the batched changelog notice.
 */
export interface ChangelogNoticeBatchEntry {
  /**
   * Whether the entry announces the plugin's own release notes, which {@link openChangelog} then opens. Such an entry
   * is never replaced by a plain changelog entry of the same plugin and version.
   *
   * @default `false`
   */
  readonly hasReleaseNotes?: boolean;

  /**
   * Sets the plugin's `Show changelog on` setting to never.
   *
   * @returns A {@link Promise} that resolves when the setting is saved.
   */
  readonly neverShowAgain: () => Promise<void>;

  /**
   * Opens what the `What's new` button promises: the plugin's changelog in the browser, or its release notes.
   *
   * @returns A {@link Promise} that resolves once it was opened, or once the release notes were closed.
   */
  readonly openChangelog: () => Promise<void>;

  /**
   * The plugin id, which identifies the entry: a plugin queued again replaces its earlier entry, unless only the
   * earlier one has {@link hasReleaseNotes} and both are for the same version.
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
 * The changelog notice shown last, published by the copy that shows it.
 */
interface ShownChangelogNotice {
  /**
   * Gets the entries the user can still see.
   *
   * @returns The entries, or an empty array once the notice is closed or closing.
   */
  readonly getListedEntries: () => readonly ChangelogNoticeBatchEntry[];

  /**
   * Closes the notice.
   */
  readonly hide: () => void;
}

/**
 * How long the batch waits after the latest queued entry before it shows the notice, so plugins loading one after
 * another at startup share one notice.
 */
export const CHANGELOG_NOTICE_BATCH_DELAY_IN_MILLISECONDS = 2000;

const CHANGELOG_NOTICE_BATCH_STATE_KEY = 'changelogNoticeBatchV1';
const CHANGELOG_NOTICE_SHOWN_STATE_KEY = 'changelogNoticeShownV1';

// Read from Obsidian `1.16.2`: `Notice.hide()` adds this class, and the notice leaves the document after its fade-out.
const CLOSING_NOTICE_CSS_CLASS = 'is-closing';

/**
 * Shows the queued changelog notices now, as one notice, and empties the queue. A changelog notice that is still open
 * is replaced, and the plugins it still lists are listed in the new one.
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
  if (entries.length === 0) {
    return null;
  }

  const shownNoticeWrapper = getShownNoticeWrapper();
  const listedEntries = shownNoticeWrapper.value?.getListedEntries() ?? [];
  if (listedEntries.length > 0) {
    shownNoticeWrapper.value?.hide();
  }
  const sortedEntries = sortEntries(addEntries(listedEntries, entries));

  let notice: Notice | null = null;
  function hideNotice(): void {
    notice?.hide();
  }
  const shownEntries = new Set(sortedEntries);
  const isBatch = sortedEntries.length > 1;
  const fragment = createFragment((fragmentEl) => {
    const footerButtons: NoticeButton[] = [];
    const neverShowAgainText = t(($) => $.obsidianLib.changelogNotice.neverShowAgain);
    let entriesEl: DocumentFragment | HTMLElement = fragmentEl;
    if (isBatch) {
      entriesEl = fragmentEl.createDiv();
      addPluginCssClasses(entriesEl, CssClass.ChangelogNoticeEntries);
    }
    for (const entry of sortedEntries) {
      const entryEl = entriesEl.createDiv();
      addPluginCssClasses(entryEl, CssClass.ChangelogNoticeEntry);
      entryEl.createDiv().append(createFragmentWithCodeBlocks(t(($) => $.obsidianLib.changelogNotice.updated, {
        pluginName: asCodeBlock(entry.pluginName),
        version: entry.version
      })));

      const whatsNewButton: NoticeButton = {
        isCta: true,
        onClick: async (): Promise<void> => {
          await entry.openChangelog();
        },
        text: t(($) => $.obsidianLib.changelogNotice.whatsNew)
      };
      if (!isBatch) {
        footerButtons.push(whatsNewButton);
        continue;
      }

      entryEl.append(createChangelogNoticeButtons({
        buttons: [
          whatsNewButton,
          {
            onClick: async (): Promise<void> => {
              await entry.neverShowAgain();
            },
            text: neverShowAgainText
          }
        ],
        // Either button completes what its entry asks of the user, so it takes the entry off the notice, and the last
        // entry to go takes the notice with it.
        hideNotice: () => {
          entryEl.remove();
          shownEntries.delete(entry);
          if (shownEntries.size === 0) {
            hideNotice();
          }
        }
      }));
    }

    footerButtons.push(
      {
        onClick: noop,
        text: t(($) => $.obsidianLib.changelogNotice.close)
      },
      {
        onClick: async (): Promise<void> => {
          await Promise.all([...shownEntries].map(async (entry) => {
            await entry.neverShowAgain();
          }));
        },
        text: isBatch ? t(($) => $.obsidianLib.changelogNotice.neverShowAnyAgain) : neverShowAgainText
      }
    );
    fragmentEl.append(createChangelogNoticeButtons({ buttons: footerButtons, hideNotice }));
  });

  const shownNotice = showAutoHideNotice(fragment);
  notice = shownNotice;
  shownNoticeWrapper.value = {
    getListedEntries: (): readonly ChangelogNoticeBatchEntry[] => isNoticeOpen(shownNotice) ? [...shownEntries] : [],
    hide: hideNotice
  };
  return shownNotice;
}

/**
 * Queues one plugin's changelog notice, replacing its earlier entry, and restarts the batch delay.
 *
 * An earlier entry that announces the release notes of the same version is kept instead when the new one does not,
 * because its `What's new` leads to the changelog too.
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
    entries: sortEntries(addEntries(entries, [entry])),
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

function addEntries(entries: readonly ChangelogNoticeBatchEntry[], newEntries: readonly ChangelogNoticeBatchEntry[]): readonly ChangelogNoticeBatchEntry[] {
  const entriesByPluginId = new Map(entries.map((entry) => [entry.pluginId, entry]));
  for (const newEntry of newEntries) {
    const earlierEntry = entriesByPluginId.get(newEntry.pluginId);
    if (earlierEntry?.hasReleaseNotes && !newEntry.hasReleaseNotes && earlierEntry.version === newEntry.version) {
      continue;
    }
    entriesByPluginId.set(newEntry.pluginId, newEntry);
  }
  return [...entriesByPluginId.values()];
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

function createChangelogNoticeButtons(params: CreateNoticeButtonsParams): HTMLElement {
  const buttonsEl = createNoticeButtons(params);
  // A click on the notice hides it; a click on a button must leave the other plugins' entries in view.
  buttonsEl.addEventListener('click', ($event) => {
    $event.stopPropagation();
  });
  return buttonsEl;
}

function getBatchStateWrapper(): ValueWrapper<ChangelogNoticeBatchState> {
  return getObsidianLibState<ChangelogNoticeBatchState>(CHANGELOG_NOTICE_BATCH_STATE_KEY, { entries: [], timeoutId: null });
}

function getShownNoticeWrapper(): ValueWrapper<null | ShownChangelogNotice> {
  return getObsidianLibState<null | ShownChangelogNotice>(CHANGELOG_NOTICE_SHOWN_STATE_KEY, null);
}

function isNoticeOpen(notice: Notice): boolean {
  return notice.containerEl.isConnected && !notice.containerEl.hasClass(CLOSING_NOTICE_CSS_CLASS);
}

function sortEntries(entries: readonly ChangelogNoticeBatchEntry[]): ChangelogNoticeBatchEntry[] {
  return [...entries].sort(compareEntries);
}
