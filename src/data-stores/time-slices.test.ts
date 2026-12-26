import { yieldToEventLoop } from '@mnaoumov/typescript-lib/event-loop-turn';
import { noopAsync } from '@mnaoumov/typescript-lib/function';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { forEachInTimeSlices } from './time-slices.ts';

vi.mock('@mnaoumov/typescript-lib/event-loop-turn', { spy: true });

describe('forEachInTimeSlices', () => {
  let now = 0;

  beforeEach(() => {
    now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    // Back to the real function, which a case may have replaced.
    vi.mocked(yieldToEventLoop).mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('gives the event loop a turn each time a slice has taken its time, and keeps the order', async () => {
    const processed: number[] = [];
    const yieldedAfter: number[] = [];
    vi.mocked(yieldToEventLoop).mockImplementation(() => {
      yieldedAfter.push(processed.length);
      return noopAsync();
    });
    await forEachInTimeSlices([1, 2, 3, 4, 5, 6, 7], (item) => {
      processed.push(item);
      now += 4;
    });
    expect(processed).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(yieldedAfter).toEqual([3, 6]);
  });

  it('does not yield for a short list', async () => {
    const processItem = vi.fn();
    await forEachInTimeSlices(['a', 'b'], processItem);
    expect(processItem).toHaveBeenCalledTimes(2);
    expect(yieldToEventLoop).not.toHaveBeenCalled();
  });

  it('lets another task run between slices, and rejects with the error of an item', async () => {
    let isTaskRun = false;
    let isTaskRunBeforeLastItem = false;
    const { port1, port2 } = new MessageChannel();
    port1.addEventListener('message', () => {
      isTaskRun = true;
    });
    port1.start();
    port2.postMessage(null);
    await expect(forEachInTimeSlices([1, 2, 3, 4], (item) => {
      now += 10;
      if (item < 4) {
        return;
      }
      isTaskRunBeforeLastItem = isTaskRun;
      throw new Error('Bad item');
    })).rejects.toThrow('Bad item');
    port1.close();
    expect(isTaskRunBeforeLastItem).toBe(true);
  });
});
