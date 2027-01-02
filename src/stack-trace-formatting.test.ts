import {
  getStackTrace,
  registerAsyncErrorEventHandler,
  startAsyncErrorIgnoreContext
} from '@mnaoumov/typescript-lib/error';
import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { waitForAllAsyncOperations } from '@mnaoumov/typescript-test-toolkit/async-operation-tracking';
import {
  afterEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { invokeAsyncAndLog } from './logger.ts';
import { loop } from './loop.ts';
import {
  addToQueue,
  addToQueueAndWait
} from './queue.ts';

describe('stack traces of successful and failed operations', () => {
  const originalPrepareStackTrace = Error.prepareStackTrace;

  afterEach(() => {
    Error.prepareStackTrace = originalPrepareStackTrace;
  });

  it('should count a formatted stack', () => {
    const prepareStackTrace = vi.fn(() => 'formatted');
    Error.prepareStackTrace = prepareStackTrace;

    getStackTrace();

    expect(prepareStackTrace).toHaveBeenCalledTimes(1);
  });

  it.each<[string, () => Promise<void> | void]>([
    ['addToQueue', (): void => {
      addToQueue({ operationFunction: noopAsync });
    }],
    ['addToQueueAndWait', (): Promise<void> => addToQueueAndWait({ operationFunction: noopAsync })],
    // The debugger is disabled here, so this one also shows that a disabled debugger formats nothing.
    ['invokeAsyncAndLog', (): Promise<void> => invokeAsyncAndLog({ $function: noopAsync, title: 'test' })],
    ['loop', (): Promise<void> =>
      loop({
        buildNoticeMessage: () => 'message',
        items: [1, 2],
        pluginNoticeComponent: null,
        processItem: noopAsync
      })]
  ])('should format no stack for a successful %s', async (_name, invoke) => {
    const prepareStackTrace = vi.fn(() => 'formatted');
    Error.prepareStackTrace = prepareStackTrace;

    await invoke();
    await waitForAllAsyncOperations();

    expect(prepareStackTrace).not.toHaveBeenCalled();
  });

  it('should open the stack of a failed loop on the call site', async () => {
    const handler = vi.fn<(asyncError: unknown) => void>();
    using _registration = registerAsyncErrorEventHandler(handler);
    using _ignore = startAsyncErrorIgnoreContext();

    await callSiteMarker();

    const stack = String((handler.mock.calls[0]?.[0] as Error).stack);
    expect(stack.split('\n', 2)[1]).toMatch(/^ {4}at callSiteMarker /);

    function callSiteMarker(): Promise<void> {
      return loop({
        buildNoticeMessage: () => 'message',
        items: [1],
        pluginNoticeComponent: null,
        processItem: async () => {
          await noopAsync();
          throw new Error('failed later');
        }
      });
    }
  });
});
