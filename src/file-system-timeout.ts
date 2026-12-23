/**
 * @file
 *
 * Obsidian's own file-system timeout, treated as the transient condition it is.
 *
 * Obsidian's desktop adapter runs vault file-system calls through a queue and rejects a call that takes too long with
 * `File system operation timed out.`. That happens when the vault is busy (a restart under memory pressure, another
 * process moving many files), not when it is broken, so the call can be retried a moment later.
 */

import type { SleepParams } from '@mnaoumov/typescript-lib/async';

import { sleep } from '@mnaoumov/typescript-lib/async';
import { normalizeOptionalProperties } from '@mnaoumov/typescript-lib/object-utils';

/**
 * The message Obsidian's desktop adapter rejects a timed-out file-system call with, as of Obsidian `1.15`.
 */
export const FILE_SYSTEM_TIMEOUT_MESSAGE = 'File system operation timed out.';

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_INITIAL_DELAY_IN_MILLISECONDS = 500;
const BACKOFF_FACTOR = 2;

/**
 * Timeouts a retry already gave up on. A retry around that one throws them at once, so nested retries do not multiply.
 */
const exhaustedTimeoutErrors = new WeakSet<Error>();

/**
 * Parameters for {@link retryOnFileSystemTimeout}.
 *
 * @typeParam Result - The result of the operation.
 */
export interface RetryOnFileSystemTimeoutParams<Result> {
  /**
   * Stops the retries: the wait between attempts ends at once and the abort reason is thrown.
   */
  readonly abortSignal?: AbortSignal;

  /**
   * The wait before the second attempt. Each later wait doubles it.
   *
   * @default `500`
   */
  readonly initialDelayInMilliseconds?: number;

  /**
   * The number of attempts, the first included. After the last one times out, its error is thrown.
   *
   * @default `5`
   */
  readonly maxAttempts?: number;

  /**
   * The operation. It is called again, whole, after each timeout, so it must be safe to repeat.
   */
  readonly operationFunction: () => Promise<Result>;

  /**
   * Names the operation in the one warning line a timeout logs.
   */
  readonly operationName: string;
}

/**
 * Whether an error is Obsidian's file-system timeout, directly or as the cause (at any depth) of another error.
 *
 * @param error - The error.
 * @returns Whether it is the timeout.
 */
export function isFileSystemTimeoutError(error: unknown): boolean {
  return findFileSystemTimeoutError(error) !== null;
}

/**
 * Runs an operation, and runs it again after a backoff whenever it fails with Obsidian's file-system timeout.
 *
 * The first timeout of the operation logs one `console.warn` line; later attempts log nothing more. Any other error is
 * thrown at once. When every attempt timed out, the last attempt's error is thrown, so the caller decides what a vault
 * that stayed busy means: keep the work for later, or report it.
 *
 * Retries may nest: a timeout that an inner retry of several attempts already gave up on is thrown at once.
 *
 * @typeParam Result - The result of the operation.
 * @param params - The parameters.
 * @returns The result of the first attempt that did not time out.
 */
export async function retryOnFileSystemTimeout<Result>(params: RetryOnFileSystemTimeoutParams<Result>): Promise<Result> {
  const {
    abortSignal,
    initialDelayInMilliseconds = DEFAULT_INITIAL_DELAY_IN_MILLISECONDS,
    maxAttempts = DEFAULT_MAX_ATTEMPTS,
    operationFunction,
    operationName
  } = params;

  let delayInMilliseconds = initialDelayInMilliseconds;
  for (let attempt = 1;; attempt++) {
    abortSignal?.throwIfAborted();
    try {
      return await operationFunction();
    } catch (error) {
      const timeoutError = findFileSystemTimeoutError(error);
      if (!timeoutError || exhaustedTimeoutErrors.has(timeoutError)) {
        throw error;
      }

      if (attempt >= maxAttempts) {
        if (maxAttempts > 1) {
          exhaustedTimeoutErrors.add(timeoutError);
        }
        throw error;
      }

      if (attempt === 1) {
        console.warn(
          `${operationName}: a file-system operation timed out because the vault is busy; retrying up to ${String(maxAttempts - 1)} more time(s).`,
          error
        );
      }

      await sleep(normalizeOptionalProperties<SleepParams>({ abortSignal, milliseconds: delayInMilliseconds }));
      delayInMilliseconds *= BACKOFF_FACTOR;
    }
  }
}

function findFileSystemTimeoutError(error: unknown): Error | null {
  const seen = new Set<unknown>();
  let current = error;
  while (current instanceof Error && !seen.has(current)) {
    if (current.message === FILE_SYSTEM_TIMEOUT_MESSAGE) {
      return current;
    }
    seen.add(current);
    current = current.cause;
  }
  return null;
}
