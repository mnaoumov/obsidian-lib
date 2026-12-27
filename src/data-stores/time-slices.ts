/**
 * @file
 *
 * Walks a large list of records in short slices, so the main thread is never held for the whole list.
 */

import { yieldToEventLoop } from '@mnaoumov/typescript-lib/event-loop-turn';

/**
 * A slice ends after the item that reaches this duration. It is a share of a 60 Hz frame, so input and painting keep up.
 */
export const TIME_SLICE_IN_MILLISECONDS = 10;

/**
 * Processes items in order, giving the event loop a turn whenever a slice has taken its time.
 *
 * The slice is bounded by time rather than by item count, because one record may be a few bytes or a few megabytes.
 *
 * @typeParam T - The item type.
 * @param items - The items. A generator produces each one inside the slice that processes it.
 * @param processItem - Synchronous work on one item.
 * @returns A promise that resolves after the last item.
 */
export async function forEachInTimeSlices<T>(items: Iterable<T>, processItem: (item: T) => void): Promise<void> {
  let sliceStart = performance.now();
  for (const item of items) {
    processItem(item);
    if (performance.now() - sliceStart < TIME_SLICE_IN_MILLISECONDS) {
      continue;
    }
    await yieldToEventLoop();
    sliceStart = performance.now();
  }
}
