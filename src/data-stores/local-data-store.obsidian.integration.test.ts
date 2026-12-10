/// <reference types="obsidian-integration-testing/vitest/typings" />

import { randomUUID } from 'node:crypto';
import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

const PLUGIN_ID = 'obsidian-lib-test';
/*
 * The per-key reset is ONE commit, so it runs in one closure under the transport's ~30 s per-eval cap. At 90,000
 * records it took 13 to 21 s on a quiet machine and went over the cap under load, which failed the release
 * preflight (the guide's 90,000-record figures were measured then). At 30,000 the per-key reset took 2.5 to 3.2 s
 * on a quiet machine but 18.7 s with five bulk jobs sharing two processors (2026-11-26), too close to the cap again,
 * so the count is halved once more. The comparison below still holds by an order of magnitude at this size.
 */
const RECORD_COUNT = 15_000;
const LARGE_STORE_TEST_TIMEOUT_IN_MILLISECONDS = 180_000;
/*
 * The seed is written in batches, one closure each. As one 30,000-record commit it took a few seconds on a quiet machine,
 * but went over the 30 s per-eval cap in a release preflight on a machine running five other jobs (2026-11-26), and the
 * seed is setup rather than what this test measures.
 */
const SEED_BATCH_SIZE = 5000;

interface LongTaskMeasurement {
  readonly batched: number;
  readonly singleRequest: number;
}

interface ReadMeasurement {
  readonly count: number;
  readonly cursorRead: number;
  readonly entriesRead: number;
  readonly isSameOrder: boolean;
}

/*
 * The longest main-thread task `entries()` may cause. Chromium reports a long task from 50 ms; an Obsidian start-up
 * logged the single-request read's `success` handler at up to 3 s (T9323-P53's console, AMC 2.12.0).
 */
const MAX_BATCHED_READ_TASK_IN_MILLISECONDS = 200;

interface ResetMeasurement {
  readonly elapsed: number;
  readonly remaining: unknown;
}

describe('LocalDataStore in Obsidian', () => {
  it('replaces a store atomically in one transaction and keeps the old records when that transaction aborts', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { LocalDataStore }, pluginId }) {
        const params = { pluginId, storeId: `integration-${window.crypto.randomUUID()}`, vaultId: app.appId };
        const store = await LocalDataStore.open(params);
        const sibling = await LocalDataStore.open({ ...params, storeId: `${params.storeId}-sibling` });
        try {
          await store.commit({ entries: [['legacy', 'a'], ['marker', 1]] });
          await sibling.set('kept', true);
          const failed = await store.commit({ entries: [['marker', 2], ['bad', (): number => 1]], shouldClear: true })
            .then(() => 'committed')
            .catch(() => 'rejected');
          const afterFailure = await store.entries();
          await store.commit({ entries: [['marker', 2], ['metadata', { reset: true }]], shouldClear: true });
          store.close();
          const restarted = await LocalDataStore.open(params);
          const afterRestart = await restarted.entries();
          await restarted.clear();
          restarted.close();
          return { afterFailure, afterRestart, failed, sibling: await sibling.entries() };
        } finally {
          await sibling.clear();
          sibling.close();
        }
      },
      input: { pluginId: PLUGIN_ID }
    });
    expect(result.failed).toBe('rejected');
    expect(result.afterFailure).toEqual([['legacy', 'a'], ['marker', 1]]);
    expect(result.afterRestart).toEqual([['marker', 2], ['metadata', { reset: true }]]);
    expect(result.sibling).toEqual([['kept', true]]);
  });

  it('rejects an operation on a closed store with LocalDataStoreClosedError, where the raw connection throws InvalidStateError', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { LocalDataStore, LocalDataStoreClosedError }, pluginId }) {
        const params = { pluginId, storeId: `integration-${window.crypto.randomUUID()}`, vaultId: app.appId };
        // The premise: Chromium throws synchronously from `transaction()` once a connection is closing.
        const rawRequest = indexedDB.open(`obsidian-lib-raw-${window.crypto.randomUUID()}`, 1);
        const raw = await new Promise<IDBDatabase>((resolve) => {
          rawRequest.onupgradeneeded = (): void => {
            rawRequest.result.createObjectStore('records');
          };
          rawRequest.onsuccess = (): void => {
            resolve(rawRequest.result);
          };
        });
        raw.close();
        let rawErrorName = 'none';
        try {
          raw.transaction('records', 'readonly');
        } catch (error) {
          rawErrorName = error instanceof Error ? error.name : 'non-error';
        }
        indexedDB.deleteDatabase(raw.name);

        const store = await LocalDataStore.open(params);
        await store.set('key', true);
        await store.clear();
        store.close();
        const error = await store.get('key').then(() => null).catch((error_: unknown) => error_);
        return {
          isClosed: store.isClosed,
          isNamedError: error instanceof LocalDataStoreClosedError,
          name: error instanceof Error ? error.name : null,
          rawErrorName,
          reason: error instanceof LocalDataStoreClosedError ? error.reason : null
        };
      },
      input: { pluginId: PLUGIN_ID }
    });
    expect(result).toEqual({
      isClosed: true,
      isNamedError: true,
      name: 'LocalDataStoreClosedError',
      rawErrorName: 'InvalidStateError',
      reason: 'closedByOwner'
    });
  });

  it(`reads and resets ${String(RECORD_COUNT)} records`, { timeout: LARGE_STORE_TEST_TIMEOUT_IN_MILLISECONDS }, async () => {
    // Seeding, each read and each reset run in closures of their own, so no single one approaches the transport's eval cap.
    const largeStoreId = `integration-${randomUUID()}`;
    try {
      await seed(largeStoreId);
      const reads = await measureReads(largeStoreId);
      const longTasks = await measureLongTasks(largeStoreId);
      const perKey = await measureReset(largeStoreId, false);
      await seed(largeStoreId);
      const clearing = await measureReset(largeStoreId, true);

      const timings = {
        clearingReset: Math.round(clearing.elapsed),
        cursorRead: Math.round(reads.cursorRead),
        entriesRead: Math.round(reads.entriesRead),
        longestBatchedReadTask: Math.round(longTasks.batched),
        longestSingleRequestReadTask: Math.round(longTasks.singleRequest),
        perKeyReset: Math.round(perKey.elapsed)
      };
      process.stdout.write(`LocalDataStore at ${String(RECORD_COUNT)} records (ms): ${JSON.stringify(timings)}\n`);

      expect(reads.count).toBe(RECORD_COUNT);
      expect(reads.isSameOrder).toBe(true);
      expect(perKey.remaining).toEqual([['marker', 2]]);
      expect(clearing.remaining).toEqual([['marker', 2]]);
      expect(timings.clearingReset).toBeLessThan(timings.perKeyReset);
      expect(longTasks.batched).toBeLessThan(MAX_BATCHED_READ_TASK_IN_MILLISECONDS);
    } finally {
      await evalInObsidian({
        async callback({ app, lib: { LocalDataStore }, pluginId, storeId }) {
          const store = await LocalDataStore.open({ pluginId, storeId, vaultId: app.appId });
          await store.clear();
          store.close();
        },
        input: { pluginId: PLUGIN_ID, storeId: largeStoreId }
      });
    }
  });
});

/*
 * The longest task observed while `entries()` reads the store in its default batches, and while it reads it in one
 * request (a batch as large as the store), which is what every read did before batching.
 */
async function measureLongTasks(largeStoreId: string): Promise<LongTaskMeasurement> {
  return await evalInObsidian({
    async callback({ app, lib: { LocalDataStore }, pluginId, recordCount, storeId }) {
      const store = await LocalDataStore.open({ pluginId, storeId, vaultId: app.appId });
      async function longestTask(read: () => Promise<unknown>): Promise<number> {
        const durations: number[] = [];
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            durations.push(entry.duration);
          }
        });
        observer.observe({ type: 'longtask' });
        await read();
        // Give the observer the task that settled the read before taking its records.
        await new Promise((resolve) => {
          setTimeout(resolve, 0);
        });
        for (const entry of observer.takeRecords()) {
          durations.push(entry.duration);
        }
        observer.disconnect();
        return Math.max(0, ...durations);
      }
      try {
        // The reads measured before this one have warmed the store, so neither measurement pays its first open.
        const singleRequest = await longestTask(async () => await store.entries({ batchSize: recordCount }));
        const batched = await longestTask(async () => await store.entries());
        return { batched, singleRequest };
      } finally {
        store.close();
      }
    },
    input: { pluginId: PLUGIN_ID, recordCount: RECORD_COUNT, storeId: largeStoreId }
  });
}

async function measureReads(largeStoreId: string): Promise<ReadMeasurement> {
  return await evalInObsidian({
    async callback({ app, lib: { LocalDataStore }, pluginId, storeId }) {
      const store = await LocalDataStore.open({ pluginId, storeId, vaultId: app.appId });
      try {
        const name = `obsidian-lib:${JSON.stringify([app.appId, pluginId, storeId])}`;
        const database = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open(name, 1);
          request.onsuccess = (): void => {
            resolve(request.result);
          };
          request.addEventListener('error', () => {
            reject(new Error('Could not open the store database'));
          });
        });
        // The cursor is what `entries()` used before the bulk reads: one event per record, reading its key and value.
        async function readWithCursor(): Promise<[IDBValidKey, unknown][]> {
          return await new Promise((resolve, reject) => {
            const records: [IDBValidKey, unknown][] = [];
            const request = database.transaction('records', 'readonly').objectStore('records').openCursor();
            request.onsuccess = (): void => {
              const cursor = request.result;
              if (!cursor) {
                resolve(records);
                return;
              }
              records.push([cursor.key, cursor.value]);
              cursor.continue();
            };
            request.addEventListener('error', () => {
              reject(new Error('Cursor read failed'));
            });
          });
        }

        async function time(read: () => Promise<unknown[]>): Promise<number> {
          const start = performance.now();
          await read();
          return performance.now() - start;
        }

        // Alternate the two reads and take the median of three each, so neither always runs against a cold store.
        const cursorTimes: number[] = [];
        const entriesTimes: number[] = [];
        for (let round = 0; round < 3; round++) {
          cursorTimes.push(await time(readWithCursor));
          entriesTimes.push(await time(async () => await store.entries()));
        }
        function median(times: number[]): number {
          return [...times].sort((a, b) => a - b)[1] ?? NaN;
        }

        const entries = await store.entries();
        const cursorRecords = await readWithCursor();
        database.close();
        const isSameOrder = cursorRecords.length === entries.length
          && cursorRecords.every(([key], index) => key === entries[index]?.[0]);
        return { count: entries.length, cursorRead: median(cursorTimes), entriesRead: median(entriesTimes), isSameOrder };
      } finally {
        store.close();
      }
    },
    input: { pluginId: PLUGIN_ID, storeId: largeStoreId }
  });
}

/*
 * The reset closure holds the one commit being measured and nothing else: reading the keys beforehand and the records
 * afterwards run in closures of their own. With all three in one closure, the per-key reset of 15,000 records went over
 * the 30 s cap on a machine so loaded that a style injection in the setup also timed out (2026-11-26).
 */
async function measureReset(largeStoreId: string, isClearing: boolean): Promise<ResetMeasurement> {
  const removedKeys = isClearing
    ? []
    : await evalInObsidian({
      async callback({ app, lib: { LocalDataStore }, pluginId, storeId }) {
        const store = await LocalDataStore.open({ pluginId, storeId, vaultId: app.appId });
        try {
          const entries = await store.entries();
          return entries.map(([key]) => key);
        } finally {
          store.close();
        }
      },
      input: { pluginId: PLUGIN_ID, storeId: largeStoreId }
    });

  const elapsed = await evalInObsidian({
    async callback({ app, keys, lib: { LocalDataStore }, pluginId, shouldClear, storeId }) {
      const store = await LocalDataStore.open({ pluginId, storeId, vaultId: app.appId });
      try {
        const start = performance.now();
        await (store.commit(shouldClear ? { entries: [['marker', 2]], shouldClear: true } : { entries: [['marker', 2]], removedKeys: keys }));
        return performance.now() - start;
      } finally {
        store.close();
      }
    },
    input: { keys: removedKeys, pluginId: PLUGIN_ID, shouldClear: isClearing, storeId: largeStoreId }
  });

  const remaining = await evalInObsidian({
    async callback({ app, lib: { LocalDataStore }, pluginId, storeId }) {
      const store = await LocalDataStore.open({ pluginId, storeId, vaultId: app.appId });
      try {
        return await store.entries();
      } finally {
        store.close();
      }
    },
    input: { pluginId: PLUGIN_ID, storeId: largeStoreId }
  });

  return { elapsed, remaining };
}

async function seed(largeStoreId: string): Promise<void> {
  for (let start = 0; start < RECORD_COUNT; start += SEED_BATCH_SIZE) {
    await evalInObsidian({
      async callback({ app, end, lib: { LocalDataStore }, pluginId, start: batchStart, storeId }) {
        const store = await LocalDataStore.open({ pluginId, storeId, vaultId: app.appId });
        try {
          const entries: [string, unknown][] = [];
          for (let index = batchStart; index < end; index++) {
            entries.push([`folder-${String(index % 100)}/note-${String(index)}.md`, { hidden: index % 2 === 0, mtime: index }]);
          }
          await store.commit({ entries, shouldClear: batchStart === 0 });
        } finally {
          store.close();
        }
      },
      input: { end: Math.min(start + SEED_BATCH_SIZE, RECORD_COUNT), pluginId: PLUGIN_ID, start, storeId: largeStoreId }
    });
  }
}
