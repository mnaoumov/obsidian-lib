import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import {
  forceCloseDatabase,
  IDBDatabase,
  IDBFactory,
  IDBKeyRange,
  IDBObjectStore
} from 'fake-indexeddb';
import {
  afterEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import {
  LOCAL_DATA_STORE_ENTRIES_BATCH_SIZE,
  LocalDataStore,
  LocalDataStoreClosedError,
  LocalDataStoreCloseReason
} from './local-data-store.ts';

describe('LocalDataStore', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  it('persists records across connections and separates vaults and stores', async () => {
    const factory = new IDBFactory();
    const params = { factory, pluginId: 'plugin', storeId: 'cache', vaultId: 'vault' };
    const first = await LocalDataStore.open(params);
    await first.set('a', { count: 1 });
    await first.set('b', [2]);
    first.close();
    const second = await LocalDataStore.open(params);
    expect(await second.get('a')).toEqual({ count: 1 });
    expect(await second.entries()).toEqual([['a', { count: 1 }], ['b', [2]]]);
    const other = await LocalDataStore.open({ ...params, vaultId: 'other' });
    expect(await other.get('a')).toBeUndefined();
    await second.delete('a');
    expect(await second.get('a')).toBeUndefined();
    await second.clear();
    expect(await second.entries()).toEqual([]);
    second.close();
    other.close();
  });

  it('atomically initializes a device identity across connections', async () => {
    const factory = new IDBFactory();
    const params = { factory, pluginId: 'plugin', storeId: 'cache', vaultId: 'vault' };
    const first = await LocalDataStore.open(params);
    const second = await LocalDataStore.open(params);
    const values = await Promise.all([first.getOrCreate('identity', 'A'), second.getOrCreate('identity', 'B')]);
    expect(values).toEqual(['A', 'A']);
    first.close();
    second.close();
  });

  it('commits records and deletions atomically and preserves existing null values', async () => {
    const store = await LocalDataStore.open({ factory: new IDBFactory(), pluginId: 'plugin', storeId: 'cache', vaultId: 'vault' });
    await store.set('old', 1);
    await store.commit({ entries: [['a', null], ['b', [2]]], removedKeys: ['old'] });
    expect(await store.getOrCreate('a', 'replacement')).toBeNull();
    expect(await store.get('old')).toBeUndefined();
    await expect(store.commit({ entries: [['would-be-committed', true], ['bad', (): number => 1]] })).rejects.toThrow();
    expect(await store.get('would-be-committed')).toBeUndefined();
    store.close();
  });

  it('commits without issuing a whole-store count', async () => {
    const store = await LocalDataStore.open({ factory: new IDBFactory(), pluginId: 'plugin', storeId: 'cache', vaultId: 'vault' });
    await store.commit({ entries: [['a', 1], ['b', 2]] });
    const countSpy = vi.spyOn(IDBObjectStore.prototype, 'count');
    await expect(store.commit({ entries: [['c', 3]], removedKeys: ['a'], shouldClear: false })).resolves.toBeUndefined();
    expect(countSpy).not.toHaveBeenCalled();
    expect(await store.entries()).toEqual([['b', 2], ['c', 3]]);
    store.close();
  });

  describe('a commit in time slices', () => {
    async function openSliced(): Promise<LocalDataStore> {
      const store = await LocalDataStore.open({ factory: new IDBFactory(), pluginId: 'plugin', storeId: 'cache', vaultId: 'vault' });
      await store.commit({ entries: [['old', 1]] });
      // Each reading is 4 ms later, so a slice ends at its third record.
      let now = 0;
      vi.spyOn(performance, 'now').mockImplementation(() => {
        now += 4;
        return now;
      });
      return store;
    }

    it('lets other tasks run between slices and commits every record at once', async () => {
      const store = await openSliced();
      const entries = Array.from({ length: 10 }, (_, index): [string, number] => [`key-${String(index)}`, index]);
      const put = vi.spyOn(IDBObjectStore.prototype, 'put');
      const commit = store.commit({ entries, removedKeys: ['old'], shouldWriteInTimeSlices: true });
      expect(put).toHaveBeenCalledTimes(3);
      // Queued behind the open transaction, so it sees all of the commit or none of it.
      const read = store.entries();
      await commit;
      expect(put).toHaveBeenCalledTimes(10);
      expect(await read).toEqual(entries);
      expect(await store.entries()).toEqual(entries);
      store.close();
    });

    it('keeps every previous record when a later slice fails', async () => {
      const store = await openSliced();
      const entries: [string, unknown][] = [['a', 1], ['b', 2], ['c', 3], ['d', 4], ['bad', (): number => 1]];
      await expect(store.commit({ entries, removedKeys: ['old'], shouldWriteInTimeSlices: true })).rejects.toThrow('transaction failed');
      expect(await store.entries()).toEqual([['old', 1]]);
      store.close();
    });

    it('writes everything before the call returns unless asked for slices', async () => {
      const store = await openSliced();
      const put = vi.spyOn(IDBObjectStore.prototype, 'put');
      const commit = store.commit({ entries: Array.from({ length: 10 }, (_, index) => [`key-${String(index)}`, index]) });
      expect(put).toHaveBeenCalledTimes(10);
      await commit;
      store.close();
    });
  });

  it('clears and reseeds a store in one transaction, durably and only for that store', async () => {
    const factory = new IDBFactory();
    const params = { factory, pluginId: 'plugin', storeId: 'cache', vaultId: 'vault' };
    const empty = await LocalDataStore.open(params);
    await empty.commit({ entries: [['marker', 1]], shouldClear: true });
    expect(await empty.entries()).toEqual([['marker', 1]]);
    await empty.commit({ entries: [['legacy', 'a'], ['marker', 1], ['other', 'b']] });
    const sibling = await LocalDataStore.open({ ...params, storeId: 'sibling' });
    await sibling.set('kept', true);
    await empty.commit({ entries: [['marker', 2], ['metadata', { reset: true }]], removedKeys: ['absent'], shouldClear: true });
    empty.close();
    const restarted = await LocalDataStore.open(params);
    expect(await restarted.entries()).toEqual([['marker', 2], ['metadata', { reset: true }]]);
    expect(await sibling.entries()).toEqual([['kept', true]]);
    await restarted.commit({ entries: [], shouldClear: true });
    expect(await restarted.entries()).toEqual([]);
    restarted.close();
    sibling.close();
  });

  it('keeps every previous record when a clearing commit fails', async () => {
    const factory = new IDBFactory();
    const params = { factory, pluginId: 'plugin', storeId: 'cache', vaultId: 'vault' };
    const store = await LocalDataStore.open(params);
    const previous = [['legacy', 'a'], ['marker', 1]] as [string, unknown][];
    await store.commit({ entries: previous });
    await expect(store.commit({ entries: [['marker', 2], ['bad', (): number => 1]], shouldClear: true })).rejects.toThrow();
    expect(await store.entries()).toEqual(previous);

    const originalPut = IDBObjectStore.prototype.put;
    const putSpy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function abortAfterLastPut(this: IDBObjectStore, ...arguments_) {
      const request = originalPut.apply(this, arguments_);
      if (arguments_[1] === 'metadata') {
        request.addEventListener('success', () => {
          this.transaction.abort();
        });
      }
      return request;
    });
    await expect(store.commit({ entries: [['marker', 2], ['metadata', true]], shouldClear: true })).rejects.toThrow('transaction aborted');
    putSpy.mockRestore();
    store.close();
    const restarted = await LocalDataStore.open(params);
    expect(await restarted.entries()).toEqual(previous);
    restarted.close();
  });

  it('closes on a schema upgrade and reports opening an incompatible newer database', async () => {
    const factory = new IDBFactory();
    vi.stubGlobal('indexedDB', factory);
    const params = { pluginId: 'plugin', storeId: 'cache', vaultId: 'vault' };
    const store = await LocalDataStore.open(params);
    const name = `obsidian-lib:${JSON.stringify(['vault', 'plugin', 'cache'])}`;
    const request = factory.open(name, 2);
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = (): void => {
        resolve(request.result);
      };
      request.addEventListener('error', (): void => {
        reject(new Error('Upgrade failed'));
      });
    });
    database.close();
    await expect(store.get('key')).rejects.toThrow();
    await expect(LocalDataStore.open(params)).rejects.toThrow('Could not open');
  });

  it('does not report a request as committed when its transaction aborts', async () => {
    const store = await LocalDataStore.open({ factory: new IDBFactory(), pluginId: 'plugin', storeId: 'cache', vaultId: 'vault' });
    const original = IDBDatabase.prototype.transaction;
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function abortTransaction(this: IDBDatabase, ...arguments_) {
      const transaction = original.apply(this, arguments_);
      queueMicrotask(() => {
        transaction.abort();
      });
      return transaction;
    });
    await expect(store.set('key', true)).rejects.toThrow('transaction aborted');
    store.close();
  });

  it('propagates synchronous write errors and rejects corrupted non-string keys', async () => {
    const factory = new IDBFactory();
    const store = await LocalDataStore.open({ factory, pluginId: 'plugin', storeId: 'cache', vaultId: 'vault' });
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new Error('Quota');
    });
    await expect(store.set('key', true)).rejects.toThrow('Quota');
    put.mockRestore();
    const request = factory.open(`obsidian-lib:${JSON.stringify(['vault', 'plugin', 'cache'])}`, 1);
    const database = await new Promise<IDBDatabase>((resolve) => {
      request.onsuccess = (): void => {
        resolve(request.result);
      };
    });
    const transaction = database.transaction('records', 'readwrite');
    transaction.objectStore('records').put('bad key', 1);
    await new Promise<void>((resolve) => {
      transaction.oncomplete = (): void => {
        resolve();
      };
    });
    await expect(store.entries()).rejects.toThrow('transaction aborted');
    database.close();
    store.close();
  });

  it('rejects every operation after close with a named error instead of the raw InvalidStateError', async () => {
    const store = await LocalDataStore.open({ factory: new IDBFactory(), pluginId: 'plugin', storeId: 'cache', vaultId: 'vault' });
    await store.set('key', true);
    expect(store.isClosed).toBe(false);
    store.close();
    store.close();
    expect(store.isClosed).toBe(true);
    const error = await store.get('key').catch((error_: unknown) => error_);
    expect(error).toBeInstanceOf(LocalDataStoreClosedError);
    expect(error).toMatchObject({
      databaseName: `obsidian-lib:${JSON.stringify(['vault', 'plugin', 'cache'])}`,
      name: 'LocalDataStoreClosedError',
      reason: LocalDataStoreCloseReason.ClosedByOwner
    });
    await expect(store.set('key', false)).rejects.toThrow('is closed (closedByOwner)');
    await expect(store.entries()).rejects.toBeInstanceOf(LocalDataStoreClosedError);
  });

  it('reports a schema upgrade as the close reason', async () => {
    const factory = new IDBFactory();
    const params = { factory, pluginId: 'plugin', storeId: 'cache', vaultId: 'vault' };
    const store = await LocalDataStore.open(params);
    const request = factory.open(`obsidian-lib:${JSON.stringify(['vault', 'plugin', 'cache'])}`, 2);
    const database = await new Promise<IDBDatabase>((resolve) => {
      request.onsuccess = (): void => {
        resolve(request.result);
      };
    });
    database.close();
    expect(store.isClosed).toBe(true);
    await expect(store.get('key')).rejects.toMatchObject({ reason: LocalDataStoreCloseReason.VersionChange });
    store.close();
    await expect(store.get('key')).rejects.toMatchObject({ reason: LocalDataStoreCloseReason.VersionChange });
  });

  it('reports a connection the browser closed', async () => {
    const store = await LocalDataStore.open({ factory: new IDBFactory(), pluginId: 'plugin', storeId: 'cache', vaultId: 'vault' });
    const transaction = vi.spyOn(IDBDatabase.prototype, 'transaction');
    await store.set('key', true);
    const database = transaction.mock.contexts[0];
    transaction.mockRestore();
    expect(database).toBeDefined();
    // The fake's declaration types the parameter as the class rather than an instance.
    forceCloseDatabase(castTo<typeof IDBDatabase>(database));
    await vi.waitFor(() => {
      expect(store.isClosed).toBe(true);
    });
    await expect(store.get('key')).rejects.toMatchObject({ reason: LocalDataStoreCloseReason.ClosedByBrowser });
    store.close();
  });

  it('turns a synchronous InvalidStateError from a closing connection into the named error, keeping other errors', async () => {
    const store = await LocalDataStore.open({ factory: new IDBFactory(), pluginId: 'plugin', storeId: 'cache', vaultId: 'vault' });
    const invalidState = new DOMException('The database connection is closing.', 'InvalidStateError');
    const transaction = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(() => {
      throw invalidState;
    });
    const error = await store.get('key').catch((error_: unknown) => error_);
    expect(error).toBeInstanceOf(LocalDataStoreClosedError);
    expect(error).toMatchObject({ cause: invalidState, reason: LocalDataStoreCloseReason.ClosedByBrowser });

    transaction.mockImplementation(() => {
      throw new Error('Other');
    });
    await expect(store.get('key')).rejects.toThrow('Other');

    transaction.mockImplementation(() => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- Simulates a non-Error throw.
      throw 'not an error';
    });
    await expect(store.get('key')).rejects.toMatchObject({ cause: 'not an error', message: 'Local data-store transaction failed' });
    transaction.mockRestore();
    store.close();
  });

  it('reads entries in key-ordered batches, one request pair per batch, from one snapshot', async () => {
    const store = await LocalDataStore.open({ factory: new IDBFactory(), keyRange: IDBKeyRange, pluginId: 'plugin', storeId: 'cache', vaultId: 'vault' });
    const expected: [string, unknown][] = [];
    for (let index = 0; index < 7; index++) {
      const key = `key-${String(index)}`;
      expected.push([key, { index }]);
    }
    await store.commit({ entries: [...expected].reverse() });
    const getAll = vi.spyOn(IDBObjectStore.prototype, 'getAll');

    expect(await store.entries({ batchSize: 3 })).toEqual(expected);
    expect(getAll.mock.calls.map(([, count]) => count)).toEqual([3, 3, 3]);

    getAll.mockClear();
    // A batch size that divides the store exactly ends on one empty read.
    expect(await store.entries({ batchSize: 7 })).toEqual(expected);
    expect(getAll).toHaveBeenCalledTimes(2);

    getAll.mockClear();
    expect(await store.entries()).toEqual(expected);
    expect(getAll.mock.calls.map(([, count]) => count)).toEqual([LOCAL_DATA_STORE_ENTRIES_BATCH_SIZE]);
    store.close();
  });

  it('reads the whole store in one request when no key range is available', async () => {
    vi.stubGlobal('IDBKeyRange', undefined);
    const store = await LocalDataStore.open({ factory: new IDBFactory(), pluginId: 'plugin', storeId: 'cache', vaultId: 'vault' });
    await store.commit({ entries: [['b', 2], ['a', 1], ['c', 3]] });
    const getAll = vi.spyOn(IDBObjectStore.prototype, 'getAll');
    expect(await store.entries({ batchSize: 1 })).toEqual([['a', 1], ['b', 2], ['c', 3]]);
    expect(getAll).toHaveBeenCalledTimes(1);
    store.close();
  });

  it('uses the global key range by default', async () => {
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    const store = await LocalDataStore.open({ factory: new IDBFactory(), pluginId: 'plugin', storeId: 'cache', vaultId: 'vault' });
    await store.commit({ entries: [['b', 2], ['a', 1], ['c', 3]] });
    const getAll = vi.spyOn(IDBObjectStore.prototype, 'getAll');
    expect(await store.entries({ batchSize: 2 })).toEqual([['a', 1], ['b', 2], ['c', 3]]);
    expect(getAll).toHaveBeenCalledTimes(2);
    store.close();
  });

  it('refuses a batch size that is not a positive integer', async () => {
    const store = await LocalDataStore.open({ factory: new IDBFactory(), pluginId: 'plugin', storeId: 'cache', vaultId: 'vault' });
    await expect(store.entries({ batchSize: 0 })).rejects.toThrow(RangeError);
    await expect(store.entries({ batchSize: 1.5 })).rejects.toThrow('positive integer, got 1.5');
    store.close();
  });
});
