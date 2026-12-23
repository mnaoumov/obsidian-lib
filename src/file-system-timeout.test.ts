import { noopAsync } from '@mnaoumov/typescript-lib/function';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import {
  FILE_SYSTEM_TIMEOUT_MESSAGE,
  isFileSystemTimeoutError,
  retryOnFileSystemTimeout
} from './file-system-timeout.ts';

function createTimeoutError(): Error {
  return new Error(FILE_SYSTEM_TIMEOUT_MESSAGE);
}

describe('isFileSystemTimeoutError', () => {
  it('should recognize the timeout itself', () => {
    expect(isFileSystemTimeoutError(createTimeoutError())).toBe(true);
  });

  it('should recognize the timeout as a nested cause', () => {
    const error = new Error('outer', { cause: new Error('middle', { cause: createTimeoutError() }) });
    expect(isFileSystemTimeoutError(error)).toBe(true);
  });

  it('should reject another error', () => {
    expect(isFileSystemTimeoutError(new Error('File not found'))).toBe(false);
  });

  it('should reject a non-Error value carrying the message', () => {
    expect(isFileSystemTimeoutError(FILE_SYSTEM_TIMEOUT_MESSAGE)).toBe(false);
  });

  it('should stop on a cause cycle', () => {
    const first = new Error('first');
    const second = new Error('second', { cause: first });
    Object.defineProperty(first, 'cause', { value: second });
    expect(isFileSystemTimeoutError(first)).toBe(false);
  });
});

describe('retryOnFileSystemTimeout', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should return the result without a warning when the first attempt succeeds', async () => {
    const operationFunction = vi.fn(async () => {
      await noopAsync();
      return 'done';
    });
    await expect(retryOnFileSystemTimeout({ operationFunction, operationName: 'Op' })).resolves.toBe('done');
    expect(operationFunction).toHaveBeenCalledOnce();
    expect(vi.mocked(console.warn)).not.toHaveBeenCalled();
  });

  it('should retry after a timeout and warn once', async () => {
    const operationFunction = vi.fn<() => Promise<string>>()
      .mockRejectedValueOnce(createTimeoutError())
      .mockRejectedValueOnce(new Error('wrapped', { cause: createTimeoutError() }))
      .mockResolvedValueOnce('done');

    await expect(retryOnFileSystemTimeout({ initialDelayInMilliseconds: 1, operationFunction, operationName: 'Op' })).resolves.toBe('done');
    expect(operationFunction).toHaveBeenCalledTimes(3);
    expect(vi.mocked(console.warn)).toHaveBeenCalledOnce();
    expect(vi.mocked(console.warn).mock.calls[0]?.[0]).toContain('Op: a file-system operation timed out');
  });

  it('should throw another error at once', async () => {
    const error = new Error('File not found');
    const operationFunction = vi.fn<() => Promise<string>>().mockRejectedValue(error);

    await expect(retryOnFileSystemTimeout({ initialDelayInMilliseconds: 1, operationFunction, operationName: 'Op' })).rejects.toBe(error);
    expect(operationFunction).toHaveBeenCalledOnce();
    expect(vi.mocked(console.warn)).not.toHaveBeenCalled();
  });

  it('should throw the last timeout once every attempt timed out', async () => {
    const lastError = createTimeoutError();
    const operationFunction = vi.fn<() => Promise<string>>()
      .mockRejectedValueOnce(createTimeoutError())
      .mockRejectedValueOnce(createTimeoutError())
      .mockRejectedValueOnce(lastError);

    await expect(retryOnFileSystemTimeout({ initialDelayInMilliseconds: 1, maxAttempts: 3, operationFunction, operationName: 'Op' })).rejects.toBe(lastError);
    expect(operationFunction).toHaveBeenCalledTimes(3);
  });

  it('should not retry again a timeout an inner retry already gave up on', async () => {
    const operationFunction = vi.fn(async (): Promise<string> => {
      await noopAsync();
      throw createTimeoutError();
    });
    async function inner(): Promise<string> {
      try {
        return await retryOnFileSystemTimeout({ initialDelayInMilliseconds: 1, maxAttempts: 2, operationFunction, operationName: 'Inner' });
      } catch (error) {
        throw new Error('wrapped', { cause: error });
      }
    }

    await expect(retryOnFileSystemTimeout({ initialDelayInMilliseconds: 1, operationFunction: inner, operationName: 'Outer' })).rejects.toThrow('wrapped');
    expect(operationFunction).toHaveBeenCalledTimes(2);
  });

  it('should retry around an inner call that allows a single attempt', async () => {
    const operationFunction = vi.fn<() => Promise<string>>()
      .mockRejectedValueOnce(createTimeoutError())
      .mockResolvedValueOnce('done');

    await expect(retryOnFileSystemTimeout({
      initialDelayInMilliseconds: 1,
      operationFunction: () => retryOnFileSystemTimeout({ maxAttempts: 1, operationFunction, operationName: 'Inner' }),
      operationName: 'Outer'
    })).resolves.toBe('done');
  });

  it('should double the wait between attempts', async () => {
    vi.useFakeTimers();
    try {
      const operationFunction = vi.fn<() => Promise<string>>()
        .mockRejectedValueOnce(createTimeoutError())
        .mockRejectedValueOnce(createTimeoutError())
        .mockResolvedValueOnce('done');
      const promise = retryOnFileSystemTimeout({ initialDelayInMilliseconds: 100, operationFunction, operationName: 'Op' });

      await vi.advanceTimersByTimeAsync(99);
      expect(operationFunction).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1);
      expect(operationFunction).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(199);
      expect(operationFunction).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      await expect(promise).resolves.toBe('done');
    } finally {
      vi.useRealTimers();
    }
  });

  it('should stop retrying when aborted during the wait', async () => {
    const abortController = new AbortController();
    const reason = new Error('aborted');
    const operationFunction = vi.fn<() => Promise<string>>().mockImplementation(async () => {
      abortController.abort(reason);
      await noopAsync();
      throw createTimeoutError();
    });

    await expect(retryOnFileSystemTimeout({ abortSignal: abortController.signal, operationFunction, operationName: 'Op' })).rejects.toBe(reason);
    expect(operationFunction).toHaveBeenCalledOnce();
  });

  it('should not start when already aborted', async () => {
    const abortController = new AbortController();
    abortController.abort(new Error('aborted'));
    const operationFunction = vi.fn(async () => {
      await noopAsync();
      return 'done';
    });

    await expect(retryOnFileSystemTimeout({ abortSignal: abortController.signal, operationFunction, operationName: 'Op' })).rejects.toThrow('aborted');
    expect(operationFunction).not.toHaveBeenCalled();
  });
});
