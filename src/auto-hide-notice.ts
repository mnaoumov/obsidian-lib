/**
 * @file
 *
 * Notices that hide by themselves without vanishing unread.
 *
 * Read from Obsidian `1.16.2`, a timed `Notice` already stays while the mouse is over it, but it hides one second after
 * the mouse leaves, however much of its time was left, so brushing past a notice shortens it. And its time runs while
 * the window is hidden, so a notice shown to a minimized window is gone before anyone could see it. A notice shown
 * through this module starts its time again when the mouse leaves or the window becomes visible.
 *
 * Both are done through `Notice.setAutoHide`, never with a timer of our own, because on mobile Obsidian piles the
 * notices up, puts the ones that hide by themselves on top, and runs the time of the topmost one only.
 */

import { Notice } from 'obsidian';

/**
 * How long a notice that hides by itself stays, unless its caller asks for another time.
 */
export const AUTO_HIDE_NOTICE_DURATION_IN_MILLISECONDS = 10_000;

const NO_AUTO_HIDE_DURATION_IN_MILLISECONDS = 0;

// Each controller removes the listeners of its notice. Obsidian reports no event when a notice closes, so every call
// drops the notices closed since the last one.
const abortControllers = new Map<Notice, AbortController>();

/**
 * Sets how long a notice on screen stays from now on, replacing the time set before.
 *
 * @param notice - The notice.
 * @param durationInMilliseconds - The time in milliseconds, or `0` to keep the notice until it is closed.
 */
export function setNoticeAutoHide(notice: Notice, durationInMilliseconds: number): void {
  trackNotice(notice, durationInMilliseconds);
  notice.setAutoHide(isWindowHidden(notice) ? NO_AUTO_HIDE_DURATION_IN_MILLISECONDS : durationInMilliseconds);
}

/**
 * Shows a notice that hides by itself. It stays while the mouse is over it, its time starts again when the mouse
 * leaves, and its time runs only while its window is visible.
 *
 * Use it for a notice that only informs. One that reports something broken, or asks for a decision, should stay until
 * the user closes it.
 *
 * Inside a plugin, prefer `PluginNoticeComponent.showNotice`, which does the same and names the plugin.
 *
 * @param message - The message.
 * @param durationInMilliseconds - The time in milliseconds, or `0` to keep the notice until it is closed.
 * @returns The notice.
 */
export function showAutoHideNotice(message: DocumentFragment | string, durationInMilliseconds = AUTO_HIDE_NOTICE_DURATION_IN_MILLISECONDS): Notice {
  // eslint-disable-next-line obsidian-dev-toolkit/no-raw-notice -- This is the function the rule sends every other caller to.
  const notice = new Notice(message, durationInMilliseconds);
  trackNotice(notice, durationInMilliseconds);
  if (durationInMilliseconds > 0 && isWindowHidden(notice)) {
    notice.setAutoHide(NO_AUTO_HIDE_DURATION_IN_MILLISECONDS);
  }
  return notice;
}

function forgetClosedNotices(): void {
  for (const notice of abortControllers.keys()) {
    if (!notice.containerEl.isConnected) {
      forgetNotice(notice);
    }
  }
}

function forgetNotice(notice: Notice): void {
  abortControllers.get(notice)?.abort();
  abortControllers.delete(notice);
}

function isWindowHidden(notice: Notice): boolean {
  return notice.containerEl.ownerDocument.visibilityState === 'hidden';
}

function trackNotice(notice: Notice, durationInMilliseconds: number): void {
  forgetClosedNotices();
  forgetNotice(notice);
  if (durationInMilliseconds === NO_AUTO_HIDE_DURATION_IN_MILLISECONDS) {
    return;
  }

  const abortController = new AbortController();
  const { signal } = abortController;
  abortControllers.set(notice, abortController);

  // Runs after Obsidian's own listener, which it registered first and which sets one second.
  notice.containerEl.addEventListener('mouseleave', restart, { signal });
  notice.containerEl.ownerDocument.addEventListener('visibilitychange', restart, { signal });

  function restart(): void {
    if (!notice.containerEl.isConnected) {
      forgetNotice(notice);
      return;
    }
    notice.setAutoHide(isWindowHidden(notice) ? NO_AUTO_HIDE_DURATION_IN_MILLISECONDS : durationInMilliseconds);
  }
}
