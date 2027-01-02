import type { StackTraceSource } from '@mnaoumov/typescript-lib/error';

import { resolveStackTrace } from '@mnaoumov/typescript-lib/error';
import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import { assertNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { RunWithTimeoutNoticeParams } from './async-with-notice.ts';
import type { InvokeAsyncAndLogParams } from './logger.ts';

import {
  addToQueue,
  addToQueueAndWait,
  flushQueue
} from './queue.ts';

const mocks = vi.hoisted(() => ({
  addErrorHandler: vi.fn(async ($function: () => Promise<void>) => {
    await $function();
  }),
  capturedStackTrace: vi.fn(() => 'mock-stack-trace'),
  getObsidianLibState: vi.fn(),
  invokeAsyncAndLog: vi.fn(async (params: InvokeAsyncAndLogParams) => {
    await params.$function(params.abortSignal ?? new AbortController().signal);
  }),
  invokeAsyncSafely: vi.fn(($function: () => Promise<unknown>) => {
    $function().catch(() => undefined);
  }),
  runWithTimeoutNotice: vi.fn(async (params: RunWithTimeoutNoticeParams<unknown>) => {
    const controller = new AbortController();
    await params.operationFunction(controller.signal);
  })
}));

vi.mock('@mnaoumov/typescript-lib/abort-controller', () => ({
  abortSignalAny: vi.fn((...signals: AbortSignal[]) => signals[0]),
  abortSignalNever: vi.fn(() => new AbortController().signal)
}));

vi.mock('@mnaoumov/typescript-lib/async', () => ({
  addErrorHandler: mocks.addErrorHandler,
  invokeAsyncSafely: mocks.invokeAsyncSafely
}));

vi.mock('@mnaoumov/typescript-lib/error', () => ({
  captureStackTrace: vi.fn(() => mocks.capturedStackTrace),
  resolveStackTrace: vi.fn((stackTrace: StackTraceSource) => typeof stackTrace === 'string' ? stackTrace : stackTrace())
}));

const functionMocks = vi.hoisted(() => {
  // eslint-disable-next-line typescript-dev-toolkit/prefer-noop-async -- Cannot use noopAsync() in vi.hoisted() since imports are not yet available.
  const resolvedPromise = Promise.resolve();
  return {
    noop: vi.fn(),
    noopAsync: vi.fn(() => resolvedPromise)
  };
});

vi.mock('@mnaoumov/typescript-lib/function', () => functionMocks);

vi.mock('./obsidian-lib-state.ts', () => ({
  getObsidianLibState: mocks.getObsidianLibState
}));

vi.mock('./async-with-notice.ts', () => ({
  runWithTimeoutNotice: mocks.runWithTimeoutNotice
}));

vi.mock('./i18n/i18n.ts', () => ({
  t: vi.fn((selector: unknown) => {
    if (typeof selector === 'function') {
      const proxy: unknown = new Proxy({}, { get: (): unknown => proxy });
      (selector as (root: unknown) => unknown)(proxy);
    }
    return 'mock-translation';
  })
}));

vi.mock('./logger.ts', () => ({
  invokeAsyncAndLog: mocks.invokeAsyncAndLog
}));

interface MockQueue {
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Tests replace the queue items to exercise pending work.
  items: unknown[];
  readonly promise: Promise<void>;
}

function createMockQueue(): MockQueue {
  return { items: [], promise: noopAsync() };
}

describe('addToQueue', () => {
  let queue: MockQueue;

  beforeEach(() => {
    vi.clearAllMocks();
    queue = createMockQueue();
    mocks.getObsidianLibState.mockReturnValue({ value: queue });
  });

  it('should add an item to the queue via invokeAsyncSafely', () => {
    const operationFunction = vi.fn();
    addToQueue({ operationFunction, operationName: 'test-op' });
    expect(mocks.invokeAsyncSafely).toHaveBeenCalledWith(expect.any(Function), mocks.capturedStackTrace);
  });
});

describe('addToQueueAndWait', () => {
  let queue: MockQueue;

  beforeEach(() => {
    vi.clearAllMocks();
    queue = createMockQueue();
    mocks.getObsidianLibState.mockReturnValue({ value: queue });
  });

  it('should add an item to the queue and process it', async () => {
    const operationFunction = vi.fn();
    await addToQueueAndWait({ operationFunction, operationName: 'test-op' });
    expect(queue.items.length).toBe(0);
    expect(mocks.runWithTimeoutNotice).toHaveBeenCalled();
  });

  it('should process operations in order', async () => {
    const order: number[] = [];
    const op1 = vi.fn(() => {
      order.push(1);
    });
    const op2 = vi.fn(() => {
      order.push(2);
    });

    await addToQueueAndWait({ operationFunction: op1, operationName: 'op1' });
    await addToQueueAndWait({ operationFunction: op2, operationName: 'op2' });
    expect(order).toEqual([1, 2]);
  });

  it('should throw when abort signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(addToQueueAndWait({
      abortSignal: controller.signal,
      operationFunction: vi.fn()
    })).rejects.toThrow();
  });

  it('should use default timeout when not specified', async () => {
    await addToQueueAndWait({ operationFunction: vi.fn() });
    expect(mocks.runWithTimeoutNotice).toHaveBeenCalledWith(
      expect.objectContaining({
        timeoutInMilliseconds: 60_000
      })
    );
  });

  it('should use custom timeout when specified', async () => {
    await addToQueueAndWait({ operationFunction: vi.fn(), timeoutInMilliseconds: 5000 });
    expect(mocks.runWithTimeoutNotice).toHaveBeenCalledWith(
      expect.objectContaining({
        timeoutInMilliseconds: 5000
      })
    );
  });

  it('should use custom stack trace when provided', async () => {
    await addToQueueAndWait({ operationFunction: vi.fn(), stackTrace: 'custom-stack' });
    const stackTrace = mocks.runWithTimeoutNotice.mock.calls[0]?.[0].stackTrace;
    assertNonNullable(stackTrace);
    expect(resolveStackTrace(stackTrace)).toBe('custom-stack');

    const loggedStackTrace = mocks.invokeAsyncAndLog.mock.calls[0]?.[0].stackTrace;
    assertNonNullable(loggedStackTrace);
    expect(resolveStackTrace(loggedStackTrace)).toBe('custom-stack');
  });

  it('should keep the stack trace of a queued item readable as a string by an older copy of the library', async () => {
    const promise = addToQueueAndWait({ operationFunction: noop });
    expect(mocks.capturedStackTrace).not.toHaveBeenCalled();
    expect(queue.items[0]).toHaveProperty('stackTrace', 'mock-stack-trace');
    await promise;
  });

  it('should handle empty queue gracefully', async () => {
    // Queue with no items should just resolve
    queue.items = [];
    await addToQueueAndWait({ operationFunction: noop });
    expect(mocks.runWithTimeoutNotice).toHaveBeenCalled();
  });
});

describe('flushQueue', () => {
  let queue: MockQueue;

  beforeEach(() => {
    vi.clearAllMocks();
    queue = createMockQueue();
    mocks.getObsidianLibState.mockReturnValue({ value: queue });
  });

  it('should add a noop operation to the queue', async () => {
    await flushQueue();
    expect(mocks.runWithTimeoutNotice).toHaveBeenCalledWith(
      expect.objectContaining({
        operationName: 'mock-translation'
      })
    );
  });
});
