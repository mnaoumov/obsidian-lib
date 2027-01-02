/**
 * @file
 *
 * Contains utility functions for looping in Obsidian.
 */

import type { Promisable } from 'type-fest';

import { abortSignalNever } from '@mnaoumov/typescript-lib/abort-controller';
import { requestAnimationFrameAsync } from '@mnaoumov/typescript-lib/async';
import {
  ASYNC_WRAPPER_ERROR_MESSAGE,
  captureStackTrace,
  CustomStackTraceError,
  emitAsyncErrorEvent
} from '@mnaoumov/typescript-lib/error';
import { yieldToEventLoop } from '@mnaoumov/typescript-lib/event-loop-turn';
import { noop } from '@mnaoumov/typescript-lib/function';

import type { PluginNoticeComponent } from './components/plugin-notice-component.ts';

import { reportBulkOperationProgress } from './bulk-operation-progress.ts';
import { getObsidianLibDebugger } from './debug.ts';
import { appendTextOrFragmentClone } from './html-element.ts';
import { addPluginCssClasses } from './plugin/plugin-context.ts';

/**
 * Parameters for the {@link LoopParams.buildNoticeMessage} callback.
 *
 * @typeParam T - The type of the items to loop over.
 */
export interface LoopBuildNoticeMessageParams<T> {
  /**
   * The current item.
   */
  readonly item: T;

  /**
   * A string representing the current iteration.
   */
  readonly iterationString: string;
}

/**
 * Options for {@link loop}.
 *
 * @typeParam T - The type of the items to loop over.
 */
export interface LoopParams<T> {
  /**
   * An optional abort signal to cancel the loop.
   */
  readonly abortSignal?: AbortSignal;

  /**
   * Build a notice message for each item.
   *
   * @param params - The parameters for building the notice message.
   * @returns A string to display in the notice.
   */
  readonly buildNoticeMessage: (params: LoopBuildNoticeMessageParams<T>) => string;

  /**
   * Items to loop over.
   */
  readonly items: T[];

  /**
   * A timeout for the notice before it is shown.
   *
   * @default `500`
   */
  readonly noticeBeforeShownTimeoutInMilliseconds?: number;

  /**
   * A minimum timeout for the notice.
   *
   * @default `2000`
   */
  readonly noticeMinTimeoutInMilliseconds?: number;

  /**
   * A component to show notices.
   */
  readonly pluginNoticeComponent: null | PluginNoticeComponent;

  /**
   * Process each item.
   *
   * @param item - The current item.
   */
  readonly processItem: (item: T) => Promisable<void>;

  /**
   * A title of the progress bar.
   *
   * Pass a {@link DocumentFragment} to mark up part of the title, such as a plugin name rendered as code. Each
   * render appends a fresh clone of it, so the caller's fragment stays intact.
   *
   * @default `''`
   */
  readonly progressBarTitle?: DocumentFragment | string;

  /**
   * Whether to continue the loop on error.
   *
   * @default `true`
   */
  readonly shouldContinueOnError?: boolean;

  /**
   * Whether to show a notice.
   *
   * @default `true`
   */
  readonly shouldShowNotice?: boolean;

  /**
   * Whether to show a progress bar.
   *
   * @default `true`
   */
  readonly shouldShowProgressBar?: boolean;

  /**
   * A threshold for the UI update.
   *
   * @default `100`
   */
  readonly uiUpdateThresholdInMilliseconds?: number;
}

/**
 * Loops over a list of items and processes each item.
 *
 * @typeParam T - The type of the items to loop over.
 * @param params - The parameters for the loop.
 */
export async function loop<T>(params: LoopParams<T>): Promise<void> {
  const DEFAULT_OPTIONS = {
    abortSignal: abortSignalNever(),
    /* v8 ignore start -- buildNoticeMessage is required in LoopParams and always overridden by the spread. */
    buildNoticeMessage(): string {
      throw new Error('buildNoticeMessage is required');
    },
    /* v8 ignore stop */
    items: [],
    // eslint-disable-next-line no-magic-numbers -- Extracting magic number as a constant would be repetitive, as the value is used only once and its name would be the same as the property.
    noticeBeforeShownTimeoutInMilliseconds: 500,
    // eslint-disable-next-line no-magic-numbers -- Extracting magic number as a constant would be repetitive, as the value is used only once and its name would be the same as the property.
    noticeMinTimeoutInMilliseconds: 2000,
    processItem: noop,
    progressBarTitle: '',
    shouldContinueOnError: true,
    shouldShowNotice: true,
    shouldShowProgressBar: true,
    // eslint-disable-next-line no-magic-numbers -- Extracting magic number as a constant would be repetitive, as the value is used only once and its name would be the same as the property.
    uiUpdateThresholdInMilliseconds: 100
  };

  const fullOptions: Required<LoopParams<T>> = {
    ...DEFAULT_OPTIONS,
    ...params
  };

  const stackTrace = captureStackTrace(1);

  const items = fullOptions.items;
  let iterationCount = 0;

  const progressBarEl = createEl('progress');
  addPluginCssClasses(progressBarEl, 'loop');
  progressBarEl.max = items.length;

  // The content provider is resolved only once the delay elapses, so it doubles as the notice-was-shown signal.
  let isNoticeShown = false as boolean;
  let latestMessage = '';
  // A delayed notice stays until it is disposed. Obsidian's default duration would hide it a few seconds into a
  // long run while the loop carries on.
  const delayedNotice = fullOptions.shouldShowNotice
    ? params.pluginNoticeComponent?.showNoticeAfterDelay({
      content: () => {
        isNoticeShown = true;
        return fullOptions.shouldShowProgressBar ? buildProgressBarFragment() : latestMessage;
      },
      delayInMilliseconds: fullOptions.noticeBeforeShownTimeoutInMilliseconds
    }) ?? null
    : null;

  const noticeMinTimeoutPromise = sleep(fullOptions.noticeMinTimeoutInMilliseconds);
  let lastUIUpdateTimestamp = performance.now();

  try {
    for (const item of items) {
      if (fullOptions.abortSignal.aborted) {
        return;
      }
      iterationCount++;
      const iterationString = `# ${String(iterationCount)} / ${String(items.length)}`;
      const message = fullOptions.buildNoticeMessage({ item, iterationString });
      if (!fullOptions.shouldShowProgressBar) {
        latestMessage = message;
        if (isNoticeShown) {
          delayedNotice?.setContent(message);
        }
      }
      getObsidianLibDebugger('Loop')(message);

      try {
        if (performance.now() - lastUIUpdateTimestamp > fullOptions.uiUpdateThresholdInMilliseconds) {
          await yieldForUIUpdate();
          lastUIUpdateTimestamp = performance.now();
        }
        await fullOptions.processItem(item);
      } catch (error) {
        console.error('Error processing item', item);
        if (!fullOptions.shouldContinueOnError) {
          throw new CustomStackTraceError({
            cause: error,
            message: 'loop failed',
            stackTrace
          });
        }

        emitAsyncErrorEvent(
          new CustomStackTraceError({
            cause: error,
            message: ASYNC_WRAPPER_ERROR_MESSAGE,
            stackTrace
          })
        );
      }
      progressBarEl.value++;
      reportBulkOperationProgress();
    }
    if (isNoticeShown) {
      await noticeMinTimeoutPromise;
    }
  } finally {
    // Disposed by an explicit `dispose()` call rather than a `using` declaration: `using` looks the method up under a
    // different key than the handle is built with on an engine lacking `Symbol.dispose`, and `loop()` runs on every
    // platform.
    delayedNotice?.dispose();
  }

  /**
   * Gives the event loop a turn so the progress notice can repaint.
   *
   * While the window is visible, it waits for the next animation frame, which is when the notice repaints. In a hidden
   * window `requestAnimationFrame` never fires, so waiting for a frame only waits out `requestAnimationFrameAsync`'s
   * fallback timeout, about half the run at the default threshold. There it yields one macrotask instead: nothing
   * repaints anyway, and Obsidian turns background timer throttling off, so the loop keeps its speed.
   *
   * `requestAnimationFrameAsync` schedules on the global window, so the global document's visibility is the one that
   * decides whether that frame comes.
   */
  async function yieldForUIUpdate(): Promise<void> {
    // eslint-disable-next-line obsidianmd/prefer-active-doc -- The frame is requested on the global window, so its own document decides whether it fires.
    if (document.hidden) {
      await yieldToEventLoop();
      return;
    }
    await requestAnimationFrameAsync();
  }

  function buildProgressBarFragment(): DocumentFragment {
    const fragment = createFragment();
    appendTextOrFragmentClone(fragment.createDiv(), fullOptions.progressBarTitle);
    fragment.append(progressBarEl);
    return fragment;
  }
}
