/**
 * @file
 *
 * Desktop integration test of a notice that hides by itself, in a real Obsidian: it stays while the mouse is over it,
 * its time starts again when the mouse leaves, and its time does not run while the window is hidden.
 *
 * Desktop only, because a phone has no hover, and hiding the window needs Electron's `BrowserWindow`.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import {
  evalInObsidian,
  withoutFocusEmulation
} from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

const DURATION_IN_MILLISECONDS = 3000;

describe('auto-hide notice', () => {
  it('should stay under the mouse and get its whole time again when the mouse leaves', async () => {
    const result = await evalInObsidian({
      async callback({ durationInMilliseconds, lib: { hoverElement, showAutoHideNotice, unhoverElement, waitUntil } }) {
        const notice = showAutoHideNotice('Hover test', durationInMilliseconds);
        const { containerEl } = notice;
        try {
          // Obsidian slides a new notice in; a hover during the slide misses it.
          let lastLeft = NaN;
          await waitUntil({
            message: 'the notice finishes sliding in',
            predicate: () => {
              const { left } = containerEl.getBoundingClientRect();
              const isSettled = left === lastLeft;
              lastLeft = left;
              return isSettled;
            },
            timeoutInMilliseconds: durationInMilliseconds
          });
          await hoverElement({ element: containerEl });
          await sleep(durationInMilliseconds + 500);
          const isShownWhileHovered = containerEl.isConnected;

          await unhoverElement({ element: containerEl });
          const leftAt = performance.now();
          await waitUntil({
            message: 'the notice hides after the mouse left',
            predicate: () => !containerEl.isConnected,
            timeoutInMilliseconds: durationInMilliseconds * 2
          });
          return { isShownWhileHovered, timeAfterLeaveInMilliseconds: performance.now() - leftAt };
        } finally {
          notice.hide();
        }
      },
      input: { durationInMilliseconds: DURATION_IN_MILLISECONDS }
    });

    expect(result.isShownWhileHovered).toBe(true);
    // Obsidian alone hides it one second after the mouse leaves. `unhoverElement` may return a little after the leave.
    expect(result.timeAfterLeaveInMilliseconds).toBeGreaterThan(DURATION_IN_MILLISECONDS / 2);
  });

  it('should not run its time while the window is hidden', async () => {
    const result = await withoutFocusEmulation({
      callback: async () =>
        evalInObsidian({
          async callback({ durationInMilliseconds, lib: { showAutoHideNotice, waitUntil } }) {
            const browserWindow = window.electron.remote.getCurrentWindow();
            browserWindow.hide();
            let shownBeforeHidden: null | ReturnType<typeof showAutoHideNotice> = null;
            try {
              shownBeforeHidden = showAutoHideNotice('Shown as the window hides', durationInMilliseconds);
              await waitUntil({
                message: 'the hidden window reports its document hidden',
                predicate: () => document.hidden
              });
              const shownWhileHidden = showAutoHideNotice('Shown to a hidden window', durationInMilliseconds);
              await sleep(durationInMilliseconds + 1000);
              const shownStatesWhileHidden = [shownBeforeHidden, shownWhileHidden].map((notice) => notice.containerEl.isConnected);

              browserWindow.showInactive();
              await waitUntil({
                message: 'both notices hide once the window is visible',
                predicate: () => !shownBeforeHidden?.containerEl.isConnected && !shownWhileHidden.containerEl.isConnected,
                timeoutInMilliseconds: durationInMilliseconds * 3
              });
              return { shownStatesWhileHidden };
            } finally {
              shownBeforeHidden?.hide();
              browserWindow.showInactive();
              await waitUntil({
                message: 'the window is shown again',
                predicate: () => !document.hidden
              });
            }
          },
          input: { durationInMilliseconds: DURATION_IN_MILLISECONDS }
        })
    });

    expect(result.shownStatesWhileHidden).toEqual([true, true]);
  });
});
