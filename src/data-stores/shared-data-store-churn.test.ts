import type { DataAdapter } from 'obsidian';

import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import { IDBFactory } from 'fake-indexeddb';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { DataStoreTransport } from './data-store-transport.ts';
import { LocalDataStore } from './local-data-store.ts';
import { SharedDataStore } from './shared-data-store.ts';

const BATCH_INTERVAL_IN_MILLISECONDS = 5000;
const BATCHES_PER_HOUR = 720;
const COMPACT_AFTER_WRITES = 120;
const HOUR_IN_MILLISECONDS = 3_600_000;
const DAY_IN_MILLISECONDS = 86_400_000;
// 720 batches through fake IndexedDB take about 2.5 s alone, and outran 120 s under coverage with five bulk items on two
// processors (2026-12-04). The simulated hour stays whole, because the guide quotes its file events.
const HOUR_TEST_TIMEOUT_IN_MILLISECONDS = 300_000;
// The other cases take tens of milliseconds alone; one outran the 5 s default under the same load.
const LOADED_MACHINE_TEST_TIMEOUT_IN_MILLISECONDS = 60_000;

/* eslint-disable typescript-dev-toolkit/readonly-interface-members -- The counting adapter increments these as it writes. */
interface FileEvents {
  create: number;
  delete: number;
  modify: number;
}
/* eslint-enable typescript-dev-toolkit/readonly-interface-members -- The counting adapter increments these as it writes. */

function createCountingAdapter(files: Map<string, string>, events: FileEvents): DataAdapter {
  const directories = new Set<string>();
  return strictProxy<DataAdapter>({
    list: (path) => {
      const prefix = `${path}/`;
      const descendants = [...files.keys()].filter((file) => file.startsWith(prefix));
      return Promise.resolve({
        files: descendants.filter((file) => !file.slice(prefix.length).includes('/')),
        folders: [
          ...new Set([
            ...directories,
            ...descendants.filter((file) => file.slice(prefix.length).includes('/'))
              .map((file) => prefix + (file.slice(prefix.length).split('/', 1)[0] ?? ''))
          ])
        ]
          .filter((folder) => folder.startsWith(prefix) && !folder.slice(prefix.length).includes('/'))
      });
    },
    mkdir: (path) => {
      directories.add(path);
      return noopAsync();
    },
    read: (path) => {
      const value = files.get(path);
      return value === undefined ? Promise.reject(new Error('Missing file')) : Promise.resolve(value);
    },
    remove: (path) => {
      files.delete(path);
      events.delete++;
      return noopAsync();
    },
    stat: (path) => {
      const isFolder = directories.has(path) || [...files.keys()].some((file) => file.startsWith(`${path}/`));
      return Promise.resolve(isFolder || files.has(path) ? { ctime: 0, mtime: 0, size: 0, type: isFolder ? 'folder' : 'file' } : null);
    },
    write: (path, value) => {
      if (files.has(path)) {
        events.modify++;
      } else {
        events.create++;
      }
      files.set(path, value);
      return noopAsync();
    }
  });
}

const locals: LocalDataStore[] = [];

beforeEach(() => {
  vi.stubGlobal('navigator', { locks: { request: async <T>(_name: string, callback: () => Promise<T>): Promise<T> => await callback() } });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const local of locals.splice(0)) {
    local.close();
  }
});

async function measureHour(deviceCount: number): Promise<FileEvents> {
  vi.useFakeTimers({ now: 1_800_000_000_000, toFake: ['Date'] });
  const files = new Map<string, string>();
  const events: FileEvents = { create: 0, delete: 0, modify: 0 };
  const stores: SharedDataStore[] = [];
  for (let index = 0; index < deviceCount; index++) {
    stores.push(await openStore(files, events));
  }
  const [writer, ...readers] = stores;
  if (!writer) {
    throw new Error('Expected a writer');
  }
  events.create = 0;
  events.delete = 0;
  events.modify = 0;
  for (let batch = 1; batch <= BATCHES_PER_HOUR; batch++) {
    vi.advanceTimersByTime(BATCH_INTERVAL_IN_MILLISECONDS);
    await writer.set(`heading-${String(batch % 40)}`, batch);
    for (const reader of readers) {
      await reader.synchronize();
    }
    if (batch % COMPACT_AFTER_WRITES === 0) {
      await writer.compact();
    }
  }
  for (const reader of readers) {
    expect(reader.get('heading-0')).toBe(BATCHES_PER_HOUR);
  }
  return events;
}

async function openStore(files: Map<string, string>, events: FileEvents): Promise<SharedDataStore> {
  const local = await LocalDataStore.open({ factory: new IDBFactory(), pluginId: 'test', storeId: 'shared', vaultId: 'vault' });
  locals.push(local);
  return await SharedDataStore.open({ adapter: createCountingAdapter(files, events), kind: 'last-write-wins', local, pluginId: 'test', storeId: 'shared' });
}

describe('SharedDataStore file churn', { timeout: LOADED_MACHINE_TEST_TIMEOUT_IN_MILLISECONDS }, () => {
  // One small batch every 5 s for an hour, compacting every 120 writes. Before the growing segment and the
  // acknowledgement check, one device made 732 creates, 726 modifies and 730 deletes; a second device synchronizing
  // after every batch made 720 more modifies, of its acknowledgement.
  it('creates a file per sealed segment and compaction, not per batch', async () => {
    expect(await measureHour(1)).toEqual({ create: 18, delete: 16, modify: 714 });
  }, HOUR_TEST_TIMEOUT_IN_MILLISECONDS);

  it('rewrites a reader acknowledgement only when the writer moved', async () => {
    expect(await measureHour(2)).toEqual({ create: 18, delete: 16, modify: 1434 });
  }, HOUR_TEST_TIMEOUT_IN_MILLISECONDS);

  it('leaves an unchanged acknowledgement alone until it is due a refresh', async () => {
    vi.useFakeTimers({ now: 1_800_000_000_000, toFake: ['Date'] });
    const files = new Map<string, string>();
    const events: FileEvents = { create: 0, delete: 0, modify: 0 };
    const store = await openStore(files, events);
    await store.set('key', 1);
    const have = [...files.keys()].find((path) => path.endsWith('/have.md'));
    if (!have) {
      throw new Error('Expected an acknowledgement');
    }
    const written = files.get(have);
    vi.advanceTimersByTime(HOUR_IN_MILLISECONDS);
    await store.synchronize();
    await store.set('key', 2);
    expect(files.get(have)).toBe(written);
    vi.advanceTimersByTime(DAY_IN_MILLISECONDS);
    await store.synchronize();
    expect(files.get(have)).not.toBe(written);
    files.set(have, '```json\nnot json\n```\n');
    await store.synchronize();
    expect(files.get(have)).toContain('"vector"');
  });

  it('seals a segment once it outgrows the open-segment size and opens the next file', async () => {
    const files = new Map<string, string>();
    const store = await openStore(files, { create: 0, delete: 0, modify: 0 });
    for (let batch = 0; batch < 80; batch++) {
      await store.set(`key-${String(batch)}`, 'x'.repeat(1000));
    }
    const segments = [...files.keys()].filter((path) => path.includes('/log-'));
    expect(segments.length).toBe(2);
    const reader = await openStore(new Map(files), { create: 0, delete: 0, modify: 0 });
    expect(reader.entries()).toEqual(store.entries());
  });

  it('grows a segment only by extension and refuses any other rewrite', async () => {
    const files = new Map<string, string>();
    const events: FileEvents = { create: 0, delete: 0, modify: 0 };
    const transport = new DataStoreTransport({ adapter: createCountingAdapter(files, events), pluginId: 'test', storeId: 'test' });
    const path = `${transport.root}/devices/a/log-1.md`;
    await transport.writeAppendOnly(path, [1]);
    await transport.writeAppendOnly(path, [1, 2]);
    await transport.writeAppendOnly(path, [1, 2]);
    expect(events).toEqual({ create: 1, delete: 0, modify: 1 });
    await expect(transport.writeAppendOnly(path, [1])).rejects.toThrow('Conflicting immutable');
    await expect(transport.writeAppendOnly(path, [1, 3, 4])).rejects.toThrow('Conflicting immutable');
    files.set(path, '```json\n[1, 2');
    await expect(transport.writeAppendOnly(path, [1, 2, 3])).rejects.toThrow('Conflicting immutable');
    files.set(path, '```json\n{"value": 1}\n```\n');
    await expect(transport.writeAppendOnly(path, [1, 2, 3])).rejects.toThrow('Conflicting immutable');
  });

  it('copies whichever copy of a growing segment is longer and refuses diverging ones', async () => {
    const files = new Map<string, string>();
    const adapter = createCountingAdapter(files, { create: 0, delete: 0, modify: 0 });
    const source = new DataStoreTransport({ adapter, pluginId: 'test', storeId: 'test' });
    const target = new DataStoreTransport({ adapter, folder: 'Moved', pluginId: 'test', storeId: 'test' });
    const path = `${source.root}/devices/a/log-1.md`;
    const destination = `${target.root}/devices/a/log-1.md`;
    await source.writeAppendOnly(path, [1]);
    await source.copyHistoryTo(target);
    await source.writeAppendOnly(path, [1, 2]);
    await source.copyHistoryTo(target);
    expect(await target.read(destination)).toEqual([1, 2]);
    await target.writeAppendOnly(destination, [1, 2, 3]);
    await source.copyHistoryTo(target);
    expect(await target.read(destination)).toEqual([1, 2, 3]);
    files.set(destination, '```json\n[1, 4]\n```\n');
    await expect(source.copyHistoryTo(target)).rejects.toThrow('Conflicting immutable');
    files.set(destination, '```json\nnot json\n```\n');
    await expect(source.copyHistoryTo(target)).rejects.toThrow('Conflicting immutable');
  });
});

describe('DataStoreTransport history copy from a root a sync tool is deleting', { timeout: LOADED_MACHINE_TEST_TIMEOUT_IN_MILLISECONDS }, () => {
  interface FailingAdapterParams {
    readonly files: Map<string, string>;
    // Runs before a folder's listing fails.
    readonly listFailures?: ReadonlyMap<string, () => void>;
    // Runs before a file's second read fails: the first is the snapshot or segment check, the second is the copy.
    readonly readFailures?: ReadonlyMap<string, () => void>;
    // Folders reported missing even though the counting adapter still records them.
    readonly vanishedFolders?: ReadonlySet<string>;
  }

  function createFailingAdapter(params: FailingAdapterParams): DataAdapter {
    const base = createCountingAdapter(params.files, { create: 0, delete: 0, modify: 0 });
    const reads = new Map<string, number>();
    return strictProxy<DataAdapter>({
      list: async (path) => {
        const failure = params.listFailures?.get(path);
        if (failure) {
          failure();
          throw new Error(`Folder not found: ${path}`);
        }
        return await base.list(path);
      },
      mkdir: async (path) => {
        await base.mkdir(path);
      },
      read: async (path) => {
        const count = (reads.get(path) ?? 0) + 1;
        reads.set(path, count);
        const failure = params.readFailures?.get(path);
        if (count === 2 && failure) {
          failure();
          throw new Error(`File not found: ${path}`);
        }
        return await base.read(path);
      },
      remove: async (path) => {
        await base.remove(path);
      },
      stat: async (path) => params.vanishedFolders?.has(path) ? null : await base.stat(path),
      write: async (path, value) => {
        await base.write(path, value);
      }
    });
  }

  function createTransports(adapter: DataAdapter): [DataStoreTransport, DataStoreTransport] {
    return [
      new DataStoreTransport({ adapter, pluginId: 'test', storeId: 'test' }),
      new DataStoreTransport({ adapter, folder: 'Moved', pluginId: 'test', storeId: 'test' })
    ];
  }

  function listUnder(files: Map<string, string>, root: string): string[] {
    return [...files.keys()].filter((path) => path.startsWith(`${root}/`));
  }

  it('skips a journal segment removed between listing and reading, and copies the rest', async () => {
    const files = new Map<string, string>();
    const readFailures = new Map<string, () => void>();
    const [source, target] = createTransports(createFailingAdapter({ files, readFailures }));
    const vanished = `${source.root}/devices/a/log-1.md`;
    await source.writeAppendOnly(vanished, [1]);
    await source.writeAppendOnly(`${source.root}/devices/a/log-2.md`, [2]);
    readFailures.set(vanished, () => files.delete(vanished));
    await source.copyHistoryTo(target);
    expect(listUnder(files, target.root)).toEqual([`${target.root}/devices/a/log-2.md`]);
  });

  it('never copies a snapshot manifest whose chunk vanished', async () => {
    const files = new Map<string, string>();
    const readFailures = new Map<string, () => void>();
    const [source, target] = createTransports(createFailingAdapter({ files, readFailures }));
    const base = `${source.root}/devices/a/snapshot-1-manifest`;
    await source.writeSnapshot({ base, payload: { value: 1 } });
    readFailures.set(`${base}-0.md`, () => files.delete(`${base}-0.md`));
    await source.copyHistoryTo(target);
    expect(listUnder(files, target.root)).toEqual([]);
  });

  it('skips a device folder removed between listing its parent and itself', async () => {
    const files = new Map<string, string>();
    const listFailures = new Map<string, () => void>();
    const vanishedFolders = new Set<string>();
    const [source, target] = createTransports(createFailingAdapter({ files, listFailures, vanishedFolders }));
    const folder = `${source.root}/devices/b`;
    await source.writeAppendOnly(`${source.root}/devices/a/log-1.md`, [1]);
    await source.writeAppendOnly(`${folder}/log-1.md`, [2]);
    listFailures.set(folder, () => {
      files.delete(`${folder}/log-1.md`);
      vanishedFolders.add(folder);
    });
    await source.copyHistoryTo(target);
    expect(listUnder(files, target.root)).toEqual([`${target.root}/devices/a/log-1.md`]);
  });

  it('still throws a read or list failure of a file or folder that is there', async () => {
    const files = new Map<string, string>();
    const path = 'Plugin data/test/test/devices/a/log-1.md';
    const listing = createTransports(createFailingAdapter({ files, listFailures: new Map([['Plugin data/test/test/devices/a', noop]]) }));
    await listing[0].writeAppendOnly(path, [1]);
    await expect(listing[0].copyHistoryTo(listing[1])).rejects.toThrow('Folder not found');
    const reading = createTransports(createFailingAdapter({ files, readFailures: new Map([[path, noop]]) }));
    await expect(reading[0].copyHistoryTo(reading[1])).rejects.toThrow('File not found');
  });
});
