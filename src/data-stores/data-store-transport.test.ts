import type { DataAdapter } from 'obsidian';

import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { FILE_SYSTEM_TIMEOUT_MESSAGE } from '../file-system-timeout.ts';
import { DataStoreTransport } from './data-store-transport.ts';

type AdapterMethodName = 'exists' | 'list' | 'mkdir' | 'read' | 'remove' | 'write';

const ROOT = 'Plugin data/test/store';
const LOG_PATH = `${ROOT}/devices/one/log-1.md`;
// The waits between five attempts: 0.5, 1, 2 and 4 seconds.
const RETRIES_IN_MILLISECONDS = 7500;

let files: Map<string, string>;
let folders: Set<string>;
let calls: string[];
// How many more calls of each method time out.
let timeouts: Map<AdapterMethodName, number>;
// Whether the disk finishes an operation Obsidian stopped waiting for.
let shouldFinishAfterTimeout: boolean;
let transport: DataStoreTransport;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(noop);
  files = new Map();
  folders = new Set();
  calls = [];
  timeouts = new Map();
  shouldFinishAfterTimeout = false;
  transport = new DataStoreTransport({ adapter: createAdapter(), pluginId: 'test', storeId: 'store' });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('DataStoreTransport on a busy vault', () => {
  it.each<AdapterMethodName>(['exists', 'mkdir', 'write'])('should publish a document when %s times out once', async (methodName) => {
    timeouts.set(methodName, 1);
    await settle(transport.write(LOG_PATH, [1]));
    await expect(transport.read(LOG_PATH)).resolves.toEqual([1]);
  });

  it.each<AdapterMethodName>(['exists', 'list', 'read'])('should list and read when %s times out once', async (methodName) => {
    await transport.write(LOG_PATH, [1]);
    timeouts.set(methodName, 1);
    await expect(settle(transport.list())).resolves.toEqual([LOG_PATH]);
    await expect(settle(transport.read(LOG_PATH))).resolves.toEqual([1]);
  });

  it.each([true, false])('should remove a document when the removal times out once and the disk finishes it: %s', async (isFinished) => {
    await transport.write(LOG_PATH, [1]);
    timeouts.set('remove', 1);
    shouldFinishAfterTimeout = isFinished;
    await settle(transport.remove(LOG_PATH));
    expect(files.has(LOG_PATH)).toBe(false);
    expect(calls.filter((call) => call === 'remove')).toHaveLength(2);
  });

  it('should report a removal that fails for a document still in place', async () => {
    await transport.write(LOG_PATH, [1]);
    vi.spyOn(files, 'delete').mockReturnValue(false);
    await expect(transport.remove(LOG_PATH)).rejects.toThrow('ENOENT');
  });

  it('should throw the timeout, asking nothing more, when a read, a listing or a folder creation stays busy', async () => {
    await transport.write(LOG_PATH, [1]);
    timeouts.set('read', Infinity).set('list', Infinity).set('mkdir', Infinity);
    calls = [];
    await expect(settle(transport.read(LOG_PATH))).rejects.toThrow(FILE_SYSTEM_TIMEOUT_MESSAGE);
    expect(calls).toEqual(['exists', 'read', 'read', 'read', 'read', 'read']);
    calls = [];
    await expect(settle(transport.list())).rejects.toThrow(FILE_SYSTEM_TIMEOUT_MESSAGE);
    expect(calls).toEqual(['exists', 'list', 'list', 'list', 'list', 'list']);
    await expect(settle(transport.write(`${ROOT}/devices/two/log-1.md`, [1]))).rejects.toThrow(FILE_SYSTEM_TIMEOUT_MESSAGE);
  });

  it('should not report a busy vault as a conflicting document', async () => {
    await transport.writeAppendOnly(LOG_PATH, [1]);
    timeouts.set('read', Infinity);
    await expect(settle(transport.writeAppendOnly(LOG_PATH, [1, 2]))).rejects.toThrow(FILE_SYSTEM_TIMEOUT_MESSAGE);
  });

  it('should not take a history file the vault did not answer for as a vanished one', async () => {
    await transport.write(LOG_PATH, [1]);
    const target = new DataStoreTransport({ adapter: createAdapter(), folder: 'Moved', pluginId: 'test', storeId: 'store' });
    let readCount = 0;
    const read = vi.spyOn(transport, 'read').mockImplementation(async () => {
      await noopAsync();
      readCount++;
      timeouts.set('read', Infinity);
      return [1];
    });
    await expect(settle(transport.copyHistoryTo(target))).rejects.toThrow(FILE_SYSTEM_TIMEOUT_MESSAGE);
    expect(readCount).toBe(1);
    read.mockRestore();
  });
});

function createAdapter(): DataAdapter {
  return strictProxy<DataAdapter>({
    exists: (path) => run('exists', () => files.has(path) || folders.has(path)),
    list: (path) =>
      run('list', () => {
        return { files: [...files.keys()].filter((child) => isChild(path, child)), folders: [...folders].filter((child) => isChild(path, child)) };
      }),
    mkdir: async (path) => {
      await run('mkdir', () => folders.add(path));
    },
    read: (path) => run('read', () => ensureNonNullable(files.get(path))),
    remove: async (path) => {
      await run('remove', () => {
        if (!files.delete(path)) {
          throw new Error('ENOENT');
        }
      });
    },
    write: async (path, data) => {
      await run('write', () => files.set(path, data));
    }
  });
}

function isChild(folder: string, path: string): boolean {
  return path.startsWith(`${folder}/`) && !path.slice(folder.length + 1).includes('/');
}

async function run<T>(methodName: AdapterMethodName, operation: () => T): Promise<T> {
  await noopAsync();
  calls.push(methodName);
  const remaining = timeouts.get(methodName) ?? 0;
  if (remaining > 0) {
    timeouts.set(methodName, remaining - 1);
    if (shouldFinishAfterTimeout) {
      operation();
    }
    throw new Error(FILE_SYSTEM_TIMEOUT_MESSAGE);
  }
  return operation();
}

async function settle<T>(promise: Promise<T>): Promise<T> {
  // Observed here so a rejection during the advance is not an unhandled one; the caller still gets it.
  promise.catch(noop);
  await vi.advanceTimersByTimeAsync(RETRIES_IN_MILLISECONDS);
  return await promise;
}
