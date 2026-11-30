/**
 * @file
 *
 * Drives the batched changelog notice in a real Obsidian: one notice for two plugins, whose buttons act without
 * hiding the notice, and which closes once the last entry is dismissed.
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
}

describe('changelog notice batch', () => {
  it('should list every queued plugin in one notice that stays until the last entry is dismissed', async () => {
    // Under the transport's ~30s per-closure cap, not at it: five waits of the default 5 s each.
    const result = await evalInObsidian({
      async callback({ lib: { clickElement, flushChangelogNotices, noopAsync, queueChangelogNotice, waitUntil } }): Promise<ChangelogNoticeRunResult> {
        const opened: string[] = [];
        const dismissed: string[] = [];
        for (const id of ['a', 'b']) {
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
          const whatsNewButton = buttons.find((button) => button.textContent === 'What\'s new');
          const neverShowAgainButtons = buttons.filter((button) => button.textContent === 'Don\'t show again');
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
            }
          });

          await clickElement({ element: whatsNewButton as HTMLElement });
          await waitUntil({ message: 'The What\'s new button runs', predicate: () => opened.length === 1 });
          const isShownAfterWhatsNew = notice.messageEl.isConnected;

          await clickElement({ element: neverShowAgainButtons[0] as HTMLElement });
          await waitUntil({ message: 'The first entry is dismissed', predicate: () => dismissed.length === 1 });
          await clickElement({ element: neverShowAgainButtons[1] as HTMLElement });
          await waitUntil({ message: 'The notice closes with its last entry', predicate: () => dismissed.length === 2 && !notice.messageEl.isConnected });

          return { dismissed, isShownAfterLastDismissal: notice.messageEl.isConnected, isShownAfterWhatsNew, opened, text };
        } finally {
          notice.hide();
        }
      }
    });

    expect(result.text).toContain('Changelog test a updated to 2.0.0.');
    expect(result.text).toContain('Changelog test b updated to 2.0.0.');
    expect(result.opened).toEqual(['a']);
    expect(result.isShownAfterWhatsNew).toBe(true);
    expect(result.dismissed).toEqual(['a', 'b']);
    expect(result.isShownAfterLastDismissal).toBe(false);
  });
});
