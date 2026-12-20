/**
 * @file
 *
 * Drives the batched changelog notice in a real Obsidian: one notice for three plugins, where each of the three
 * buttons dismisses its own entry, does its own act, leaves the other entries in view, and the last one closes the
 * notice.
 */

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

interface ChangelogNoticeRunResult {
  readonly dismissed: string[];
  readonly isShownAfterLastDismissal: boolean;
  readonly isShownAfterWhatsNew: boolean;
  readonly opened: string[];
  readonly text: string;
  readonly textAfterWhatsNew: string;
}

describe('changelog notice batch', () => {
  it('should list every queued plugin in one notice that stays until the last entry is dismissed', async () => {
    // Under the transport's ~30s per-closure cap, not at it: five waits of 4 s each.
    const result = await evalInObsidian({
      async callback({ lib: { clickElement, flushChangelogNotices, noopAsync, queueChangelogNotice, waitUntil } }): Promise<ChangelogNoticeRunResult> {
        // Declared inside the closure, because the closure is serialized into Obsidian.
        const WAIT_TIMEOUT_IN_MILLISECONDS = 4000;
        const opened: string[] = [];
        const dismissed: string[] = [];
        for (const id of ['a', 'b', 'c']) {
          queueChangelogNotice({
            neverShowAgain: () => {
              dismissed.push(id);
              return noopAsync();
            },
            openChangelog: () => {
              opened.push(id);
              return noopAsync();
            },
            pluginId: `changelog-notice-test-${id}`,
            pluginName: `Changelog test ${id}`,
            version: '2.0.0'
          });
        }

        const notice = flushChangelogNotices();
        if (!notice) {
          throw new Error('No notice was shown.');
        }

        try {
          const buttons = [...notice.messageEl.querySelectorAll('button')];
          // Each entry carries What's new, Close and Don't show again, in that order, and the entries are sorted a, b, c.
          const whatsNewButton = buttons.find((button) => button.textContent === 'What\'s new');
          const neverShowAgainButton = buttons.filter((button) => button.textContent === 'Don\'t show again')[1];
          const closeButton = buttons.filter((button) => button.textContent === 'Close')[2];
          const text = notice.messageEl.textContent;

          // Obsidian slides a new notice in from `translateX(350px)`; a click during the slide misses the button.
          let lastLeft = NaN;
          await waitUntil({
            message: 'The notice finishes sliding in',
            predicate: () => {
              const left = (whatsNewButton as HTMLElement).getBoundingClientRect().left;
              const isSettled = left === lastLeft;
              lastLeft = left;
              return isSettled;
            },
            timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
          });

          await clickElement({ element: whatsNewButton as HTMLElement });
          await waitUntil({ message: 'The What\'s new button runs', predicate: () => opened.length === 1, timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS });
          const isShownAfterWhatsNew = notice.messageEl.isConnected;
          const textAfterWhatsNew = notice.messageEl.textContent;

          await clickElement({ element: neverShowAgainButton as HTMLElement });
          await waitUntil({ message: 'The second entry is dismissed', predicate: () => dismissed.length === 1, timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS });
          await clickElement({ element: closeButton as HTMLElement });
          await waitUntil({
            message: 'The notice closes with its last entry',
            predicate: () => !notice.messageEl.isConnected,
            timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
          });

          return { dismissed, isShownAfterLastDismissal: notice.messageEl.isConnected, isShownAfterWhatsNew, opened, text, textAfterWhatsNew };
        } finally {
          notice.hide();
        }
      }
    });

    expect(result.text).toContain('Changelog test a updated to 2.0.0.');
    expect(result.text).toContain('Changelog test b updated to 2.0.0.');
    expect(result.text).toContain('Changelog test c updated to 2.0.0.');
    expect(result.opened).toEqual(['a']);
    expect(result.isShownAfterWhatsNew).toBe(true);
    expect(result.textAfterWhatsNew).not.toContain('Changelog test a');
    expect(result.textAfterWhatsNew).toContain('Changelog test b');
    expect(result.dismissed).toEqual(['b']);
    expect(result.isShownAfterLastDismissal).toBe(false);
  });
});
