/// <reference types="obsidian-integration-testing/vitest/typings" />

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

const LARGE_STORE_RECORD_COUNT = 10_000;
/*
 * Published in one piece, a store of this size held the main thread for about 2 s, and it now takes about 0.1 s at a
 * time. The bound leaves room for a machine running several other jobs.
 */
const MAX_LARGE_STORE_TASK_IN_MILLISECONDS = 700;

describe('shared data stores in Obsidian', () => {
  it('enables local history as JSON and relocates it through the real adapter', async ({ annotate }) => {
    const result = await evalInObsidian({
      async callback({ app, lib: { LocalDataStore, SharedDataStore } }) {
        const storeId = `integration-${window.crypto.randomUUID()}`;
        const params = { pluginId: 'obsidian-lib-test', storeId, vaultId: app.appId };
        const local = await LocalDataStore.open(params);
        const otherLocal = await LocalDataStore.open({ ...params, vaultId: `${app.appId}-other` });
        const anchor = `Plugin data/${params.pluginId}/${storeId}`;
        const moved = `.plugin-data/${params.pluginId}/${storeId}`;
        const shared = { adapter: app.vault.adapter, format: 'json' as const, kind: 'last-write-wins' as const, pluginId: params.pluginId, storeId };
        try {
          const first = await SharedDataStore.open({ ...shared, isSyncEnabled: false, local });
          const started = performance.now();
          await first.setMany(Array.from({ length: 1000 }, (_, index) => [`key-${String(index)}`, { originalPath: `old-${String(index)}.png`, time: index }]));
          await first.set('deleted', 1);
          await first.delete('deleted');
          await first.compact();
          const localMilliseconds = performance.now() - started;
          const isHadLocalFolder = await app.vault.adapter.exists(anchor);
          const enableStarted = performance.now();
          await first.setSyncEnabled(true);
          const enableMilliseconds = performance.now() - enableStarted;
          const reopenStarted = performance.now();
          const second = await SharedDataStore.open({ ...shared, local: otherLocal });
          const bootstrapMilliseconds = performance.now() - reopenStarted;
          await first.relocate({ folder: '.plugin-data', format: 'json' });
          await second.synchronize();
          await second.set('after-move', 2);
          const reopened = await SharedDataStore.open({ ...shared, local });
          await reopened.setSyncEnabled(false);
          const disabled = await SharedDataStore.open({ ...shared, isSyncEnabled: false, local });
          const files: string[] = [];
          const pending = [...reopened.transportRoots];
          while (pending.length > 0) {
            const path = pending.pop();
            if (path === undefined) {
              throw new Error('Expected pending folder');
            }
            const children = await app.vault.adapter.list(path);
            files.push(...children.files);
            pending.push(...children.folders);
          }
          return {
            afterMove: reopened.get('after-move'),
            bootstrapMilliseconds,
            count: reopened.entries().length,
            deleted: reopened.get('deleted') === undefined,
            disabledRoots: disabled.transportRoots.length,
            enableMilliseconds,
            hadLocalFolder: isHadLocalFolder,
            isJson: files.every((path) => path.endsWith('.json')),
            localMilliseconds,
            roots: reopened.transportRoots.length
          };
        } finally {
          local.close();
          otherLocal.close();
          for (const root of [anchor, moved]) {
            if (await app.vault.adapter.exists(root)) {
              await app.vault.adapter.rmdir(root, true);
            }
          }
        }
      }
    });
    expect(result.hadLocalFolder).toBe(false);
    expect(result.isJson).toBe(true);
    expect(result.count).toBe(1001);
    expect(result.deleted).toBe(true);
    expect(result.afterMove).toBe(2);
    expect(result.roots).toBe(2);
    expect(result.disabledRoots).toBe(2);
    expect(result.localMilliseconds).toBeGreaterThanOrEqual(0);
    expect(result.enableMilliseconds).toBeGreaterThanOrEqual(0);
    expect(result.bootstrapMilliseconds).toBeGreaterThanOrEqual(0);
    await annotate(JSON.stringify({ bootstrapMilliseconds: result.bootstrapMilliseconds, enableMilliseconds: result.enableMilliseconds, localMilliseconds: result.localMilliseconds }), 'measurement');
  });

  it.each(['.plugin-data', 'plugin-config'])('round trips hidden storage through the real adapter in %s', async (location) => {
    const result = await evalInObsidian({
      async callback({ app, folderType, lib: { DataStoreTransport, LocalDataStore, SharedDataStore } }) {
        const folder = folderType === 'plugin-config' ? `${app.vault.configDir}/plugins/obsidian-lib-test/shared-data` : folderType;
        const storeId = `integration-${window.crypto.randomUUID()}`;
        const params = { pluginId: 'obsidian-lib-test', storeId, vaultId: app.appId };
        const local = await LocalDataStore.open(params);
        const freshLocal = await LocalDataStore.open({ ...params, vaultId: `${app.appId}-new-device` });
        const shared = { adapter: app.vault.adapter, folder, kind: 'last-write-wins' as const, pluginId: params.pluginId, storeId };
        const transport = new DataStoreTransport(shared);
        try {
          const first = await SharedDataStore.open({ ...shared, local });
          await first.set('key', 'value');
          const reopened = await SharedDataStore.open({ ...shared, local });
          const fresh = await SharedDataStore.open({ ...shared, local: freshLocal });
          await fresh.set('other', 2);
          await reopened.synchronize();
          const files = await transport.list();
          const logPath = files.find((path) => path.endsWith('/log-1.md'));
          return {
            files,
            folder,
            indexed: files.some((path) => app.vault.getAbstractFileByPath(path) !== null),
            readable: logPath !== undefined && (await transport.read(logPath)) !== undefined,
            reopened: reopened.entries()
          };
        } finally {
          local.close();
          freshLocal.close();
          await app.vault.adapter.rmdir(transport.root, true);
        }
      },
      input: { folderType: location }
    });
    expect(result.reopened).toEqual([['key', 'value'], ['other', 2]]);
    expect(result.files.length).toBeGreaterThan(0);
    expect(result.files.every((path) => path.startsWith(`${result.folder}/obsidian-lib-test/`))).toBe(true);
    expect(result.readable).toBe(true);
    expect(result.indexed).toBe(false);
  });

  it('serializes two connections through real Web Locks and bootstraps from real vault snapshots', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { LocalDataStore, SharedDataStore } }) {
        const storeId = `integration-${window.crypto.randomUUID()}`;
        const params = { pluginId: 'obsidian-lib-test', storeId, vaultId: app.appId };
        const firstLocal = await LocalDataStore.open(params);
        const secondLocal = await LocalDataStore.open(params);
        const thirdLocal = await LocalDataStore.open({ ...params, vaultId: `${app.appId}-new-device` });
        try {
          const shared = { adapter: app.vault.adapter, kind: 'last-write-wins' as const, pluginId: params.pluginId, storeId };
          const first = await SharedDataStore.open({ ...shared, local: firstLocal });
          const second = await SharedDataStore.open({ ...shared, local: secondLocal });
          await Promise.all([first.set('first', 1), second.set('second', 2)]);
          await first.synchronize();
          await second.synchronize();
          await first.compact();
          const third = await SharedDataStore.open({ ...shared, local: thirdLocal });
          return { first: first.entries(), second: second.entries(), third: third.entries() };
        } finally {
          firstLocal.close();
          secondLocal.close();
          thirdLocal.close();
          await app.vault.adapter.rmdir(`Plugin data/${params.pluginId}/${storeId}`, true);
        }
      }
    });
    expect(result.first).toEqual([['first', 1], ['second', 2]]);
    expect(result.second).toEqual(result.first);
    expect(result.third).toEqual(result.first);
  });

  it('reads no journal segment again while the real disk reports it unchanged', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { LocalDataStore, SharedDataStore } }) {
        const storeId = `integration-${window.crypto.randomUUID()}`;
        const params = { pluginId: 'obsidian-lib-test', storeId, vaultId: app.appId };
        const writerLocal = await LocalDataStore.open(params);
        const readerLocal = await LocalDataStore.open({ ...params, vaultId: `${app.appId}-other` });
        let logReads = 0;
        // Handed to the stores only, because Obsidian's own indexer reads each new Markdown file through the vault adapter.
        const adapter = new Proxy(app.vault.adapter, {
          get(target, name): unknown {
            if (name === 'read') {
              return async (path: string): Promise<string> => {
                if (path.includes('/log-')) {
                  logReads++;
                }
                return await target.read(path);
              };
            }
            const member: unknown = Reflect.get(target, name);
            return typeof member === 'function' ? member.bind(target) : member;
          }
        });
        try {
          const shared = { adapter, kind: 'last-write-wins' as const, pluginId: params.pluginId, storeId };
          const writer = await SharedDataStore.open({ ...shared, local: writerLocal });
          for (let batch = 0; batch < 3; batch++) {
            // Not ASCII only, so the size is one of bytes, not of characters.
            await writer.set(`key-${String(batch)}`, 'é'.repeat(40_000));
          }
          await writer.synchronize();
          const writerReads = logReads;
          const reader = await SharedDataStore.open({ ...shared, local: readerLocal });
          const openReads = logReads - writerReads;
          await reader.synchronize();
          const unchangedReads = logReads - writerReads - openReads;
          await writer.set('late', 1);
          await reader.synchronize();
          return { count: reader.entries().length, openReads, unchangedReads, writerReads };
        } finally {
          writerLocal.close();
          readerLocal.close();
          await app.vault.adapter.rmdir(`Plugin data/${params.pluginId}/${storeId}`, true);
        }
      }
    });
    expect(result).toEqual({ count: 4, openReads: 3, unchangedReads: 0, writerReads: 0 });
  });

  it('imports, publishes, compacts and merges a large store without holding the main thread', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { LocalDataStore, SharedDataStore }, recordCount }) {
        const storeId = `integration-${window.crypto.randomUUID()}`;
        const params = { pluginId: 'obsidian-lib-test', storeId, vaultId: app.appId };
        const writerLocal = await LocalDataStore.open(params);
        const readerLocal = await LocalDataStore.open({ ...params, vaultId: `${app.appId}-other` });
        const tasks: number[] = [];
        const observer = new PerformanceObserver((list) => {
          tasks.push(...list.getEntries().map((entry) => entry.duration));
        });
        try {
          const shared = { adapter: app.vault.adapter, kind: 'last-write-wins' as const, pluginId: params.pluginId, storeId };
          const writer = await SharedDataStore.open({ ...shared, isSyncEnabled: false, local: writerLocal });
          const records = Array.from({ length: recordCount }, (_, index): [string, string] => [`key-${String(index)}`, `"é😀" ${String(index)} `.repeat(40)]);
          // Not observed: the first call validates its whole argument before it returns.
          const imported = writer.setMany(records);
          observer.observe({ entryTypes: ['longtask'] });
          await imported;
          await writer.setSyncEnabled(true);
          await writer.compact();
          const reader = await SharedDataStore.open({ ...shared, local: readerLocal });
          const read = new Map(await reader.entriesInTimeSlices());
          // Entries are delivered in a task of their own.
          await sleep(500);
          tasks.push(...observer.takeRecords().map((entry) => entry.duration));
          observer.disconnect();
          return { isSame: read.size === records.length && records.every(([key, value]) => read.get(key) === value), longest: Math.max(0, ...tasks) };
        } finally {
          observer.disconnect();
          writerLocal.close();
          readerLocal.close();
          await app.vault.adapter.rmdir(`Plugin data/${params.pluginId}/${storeId}`, true);
        }
      },
      input: { recordCount: LARGE_STORE_RECORD_COUNT }
    });
    expect(result.isSame).toBe(true);
    expect(result.longest).toBeLessThan(MAX_LARGE_STORE_TASK_IN_MILLISECONDS);
  });

  it('compacts past the snapshot limit and bootstraps another device from the split snapshot', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { LocalDataStore, SharedDataStore } }) {
        const storeId = `integration-${window.crypto.randomUUID()}`;
        const params = { pluginId: 'obsidian-lib-test', storeId, vaultId: app.appId };
        const writerLocal = await LocalDataStore.open(params);
        const readerLocal = await LocalDataStore.open({ ...params, vaultId: `${app.appId}-other` });
        const root = `Plugin data/${params.pluginId}/${storeId}`;
        try {
          const shared = { adapter: app.vault.adapter, kind: 'last-write-wins' as const, maxFileBytes: 200_000, maxSnapshotBytes: 500_000, pluginId: params.pluginId, storeId };
          const writer = await SharedDataStore.open({ ...shared, local: writerLocal });
          const records = Array.from({ length: 3000 }, (_, index): [string, string] => [`key-${String(index)}`, `"é😀" ${String(index)} `.repeat(40)]);
          await writer.setMany(records);
          await writer.compact();
          const { folders: [deviceFolder = ''] } = await app.vault.adapter.list(`${root}/devices`);
          const { files } = await app.vault.adapter.list(deviceFolder);
          const reader = await SharedDataStore.open({ ...shared, local: readerLocal });
          return {
            isSame: reader.entries().length === records.length && records.every(([key, value]) => reader.get(key) === value),
            journalCount: files.filter((path) => path.includes('/log-')).length
          };
        } finally {
          writerLocal.close();
          readerLocal.close();
          await app.vault.adapter.rmdir(root, true);
        }
      }
    });
    expect(result).toEqual({ isSame: true, journalCount: 0 });
  });

  it('coalesces a burst of writes of one key behind a real Web Lock', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { LocalDataStore, SharedDataStore } }) {
        const storeId = `integration-${window.crypto.randomUUID()}`;
        const params = { pluginId: 'obsidian-lib-test', storeId, vaultId: app.appId };
        const local = await LocalDataStore.open(params);
        try {
          const store = await SharedDataStore.open({ adapter: app.vault.adapter, isSyncEnabled: false, kind: 'last-write-wins', local, pluginId: params.pluginId, storeId });
          const exclusive = local.exclusive.bind(local);
          let lockRuns = 0;
          local.exclusive = async <T>(callback: () => Promise<T>): Promise<T> => {
            lockRuns++;
            return await exclusive(callback);
          };
          await Promise.all(Array.from({ length: 20 }, async (_, revision) => {
            await store.set('index', { revision });
          }));
          const burstLockRuns = lockRuns;
          const reopened = await SharedDataStore.open({ adapter: app.vault.adapter, isSyncEnabled: false, kind: 'last-write-wins', local, pluginId: params.pluginId, storeId });
          return { lockRuns: burstLockRuns, stored: reopened.get('index') };
        } finally {
          local.close();
        }
      }
    });
    expect(result.lockRuns).toBe(1);
    expect(result.stored).toEqual({ revision: 19 });
  });
});
