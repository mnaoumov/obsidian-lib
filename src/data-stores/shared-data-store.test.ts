import type { DataAdapter } from 'obsidian';

import { noopAsync } from '@mnaoumov/typescript-lib/function';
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

import type { DataStoreOperation } from './data-store-replica.ts';
import type { SharedDataStoreOpenParams } from './shared-data-store.ts';

import { isDataStoreOperation } from './data-store-replica.ts';
import { DataStoreSeeds } from './data-store-seeds.ts';
import { DataStoreTransport } from './data-store-transport.ts';
import { cloneDataStoreValue } from './data-store-value-clone.ts';
import { LocalDataStore } from './local-data-store.ts';
import { SharedDataStore } from './shared-data-store.ts';
import { forEachInTimeSlices } from './time-slices.ts';

// Spied, not replaced: the change-revision case counts how many records a no-change synchronize copies.
vi.mock('./data-store-value-clone.ts', { spy: true });
// Spied, not replaced: one case looks at the store between two items of a load.
vi.mock('./time-slices.ts', { spy: true });

function createAdapter(files: Map<string, string>): DataAdapter {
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
      return noopAsync();
    },
    stat: (path) => {
      const isFolder = directories.has(path) || [...files.keys()].some((file) => file.startsWith(`${path}/`));
      return Promise.resolve(isFolder || files.has(path) ? { ctime: 0, mtime: 0, size: 0, type: isFolder ? 'folder' : 'file' } : null);
    },
    write: (path, value) => {
      files.set(path, value);
      return noopAsync();
    }
  });
}

// Each case drives fake IndexedDB through several devices. Alone the whole file takes about a second, but under coverage
// with five bulk items on two processors a case of tens of milliseconds outran the 5 s default (2026-12-04).
const LOADED_MACHINE_TEST_TIMEOUT_IN_MILLISECONDS = 60_000;

const locals: LocalDataStore[] = [];

async function openDevice(files: Map<string, string>, options: Partial<SharedDataStoreOpenParams> = {}): Promise<SharedDataStore> {
  return await SharedDataStore.open({ adapter: createAdapter(files), kind: 'last-write-wins', local: await openLocal(), pluginId: 'test', storeId: 'shared', ...options });
}

async function openLocal(): Promise<LocalDataStore> {
  const local = await LocalDataStore.open({ factory: new IDBFactory(), pluginId: 'test', storeId: 'shared', vaultId: 'vault' });
  locals.push(local);
  return local;
}

async function sharedRecords(local: LocalDataStore): Promise<[string, DataStoreOperation][]> {
  const entries = await local.entries();
  return entries.filter((entry): entry is [string, DataStoreOperation] => entry[0].startsWith('shared-record-') && isDataStoreOperation(entry[1]));
}

function snapshotReads(paths: readonly string[]): string[] {
  return paths.filter((path) => path.includes('/snapshot-'));
}

describe('SharedDataStore', { timeout: LOADED_MACHINE_TEST_TIMEOUT_IN_MILLISECONDS }, () => {
  it('makes no adapter calls while disabled and publishes offline history when enabled', async () => {
    const files = new Map<string, string>();
    const local = await openLocal();
    const adapter = strictProxy<DataAdapter>({});
    const first = await openDevice(files, { adapter, isSyncEnabled: false, local });
    await first.set('deleted', 1);
    await first.delete('deleted');
    await first.set('offline', 2);
    await first.compact();
    await first.synchronize();
    const reopened = await openDevice(files, { adapter, isSyncEnabled: false, local });
    expect(reopened.entries()).toEqual([['offline', 2]]);
    expect(reopened.transportRoots).toEqual(['Plugin data/test/shared']);
    const online = await openDevice(files, { format: 'json', local });
    const reader = await openDevice(files, { format: 'json' });
    expect(reader.entries()).toEqual(reopened.entries());
    await online.setSyncEnabled(false);
    await online.set('after-disable', 3);
    await online.setSyncEnabled(true);
    await reader.synchronize();
    expect(reader.entries()).toEqual(online.entries());
    expect([...files.keys()].every((path) => path.endsWith('.json'))).toBe(true);
  });

  it('retains old-root readers through relocation, restart, and late old-client writes', async () => {
    const files = new Map<string, string>();
    const first = await openDevice(files);
    const secondFiles = new Map<string, string>();
    const second = await openDevice(secondFiles);
    await first.set('old', 1);
    await second.set('other', 2);
    for (const entry of secondFiles) {
      files.set(...entry);
    }
    await first.relocate({ folder: 'New data', format: 'json' });
    expect(first.transportRoots).toEqual(['Plugin data/test/shared', 'New data/test/shared']);
    expect(first.containsTransportPath('New data')).toBe(true);
    expect(first.containsTransportPath('New data/test/shared-sibling')).toBe(false);
    await first.set('new', 3);
    const reopened = await openDevice(files);
    expect(reopened.entries()).toEqual(first.entries());
    await second.set('late', 4);
    for (const entry of secondFiles) {
      files.set(...entry);
    }
    await reopened.synchronize();
    expect(reopened.get('late')).toBe(4);
    expect([...files.keys()].some((path) => path.startsWith('New data/') && path.endsWith('.json'))).toBe(true);
    expect([...files.keys()].some((path) => path.startsWith('Plugin data/') && path.includes('/log-'))).toBe(true);
  });

  it('retains migration exclusions across disabled restarts without touching the adapter', async () => {
    const files = new Map<string, string>();
    const local = await openLocal();
    const store = await openDevice(files, { local });
    await store.set('key', 1);
    await store.relocate({ folder: 'Moved', format: 'json' });
    await store.setSyncEnabled(false);
    const disabled = await openDevice(files, { adapter: strictProxy<DataAdapter>({}), isSyncEnabled: false, local });
    expect(disabled.transportRoots).toEqual(['Plugin data/test/shared', 'Moved/test/shared']);
    expect(disabled.containsTransportPath('Moved/test')).toBe(true);
    expect(disabled.containsTransportPath('Moved/test/shared-sibling')).toBe(false);
    expect(disabled.get('key')).toBe(1);
    for (const roots of [null, [1], ['wrong/plugin/store'], ['../test/shared']]) {
      await local.set('shared-transport-roots-v1', roots);
      await expect(openDevice(files, { adapter: strictProxy<DataAdapter>({}), isSyncEnabled: false, local })).rejects.toThrow();
    }
  });

  it('retries an interrupted enable from its durable unpublished checkpoint', async () => {
    const files = new Map<string, string>();
    const local = await openLocal();
    const adapter = createAdapter(files);
    const store = await openDevice(files, { adapter, format: 'json', isSyncEnabled: false, local });
    await store.set('key', 'offline');
    const write = vi.spyOn(adapter, 'write').mockRejectedValueOnce(new Error('Offline disk'));
    await expect(store.setSyncEnabled(true)).rejects.toThrow('Offline disk');
    write.mockRestore();
    await openDevice(files, { format: 'json', local });
    const reader = await openDevice(files, { format: 'json' });
    expect(reader.get('key')).toBe('offline');
    expect(await local.get('shared-unpublished-v1')).toBe(false);
  });

  it('retries partial relocation without overwriting conflicting history or deleting siblings', async () => {
    const files = new Map<string, string>();
    const local = await openLocal();
    const adapter = createAdapter(files);
    const store = await openDevice(files, { adapter, local });
    await store.set('first', 1);
    await store.set('second', 2);
    await store.compact();
    files.set('Plugin data/sibling/shared/keep.md', 'sibling');
    const original = adapter.write.bind(adapter);
    const write = vi.spyOn(adapter, 'write').mockImplementation(async (path, text) => {
      if (path.startsWith('Moved/') && path.includes('-manifest.md')) {
        throw new Error('Interrupted transfer');
      }
      await original(path, text);
    });
    await expect(store.relocate({ folder: 'Moved', format: 'json' })).rejects.toThrow('Interrupted transfer');
    write.mockRestore();
    await store.relocate({ folder: 'Moved', format: 'json' });
    await store.relocate({ folder: 'Moved', format: 'json' });
    expect(files.get('Plugin data/sibling/shared/keep.md')).toBe('sibling');
    expect([...files.keys()].some((path) => path.startsWith('Moved/sibling/'))).toBe(false);
    const copy = [...files.keys()].find((path) => path.startsWith('Moved/') && path.endsWith('-manifest.md'));
    if (!copy) {
      throw new Error('Expected copied manifest');
    }
    const correct = files.get(copy);
    files.set(copy, 'different bytes');
    await expect(store.synchronize()).rejects.toThrow('Conflicting immutable');
    files.set(copy, correct ?? '');
    const reopened = await openDevice(files, { local });
    expect(reopened.entries()).toEqual([['first', 1], ['second', 2]]);
  });

  it('retains incomplete old-root deliveries until complete and verifies destination bytes', async () => {
    const files = new Map<string, string>();
    const adapter = createAdapter(files);
    const store = await openDevice(files, { adapter });
    await store.set('first', 1);
    const log = [...files].find(([path]) => path.includes('/log-'));
    if (!log) {
      throw new Error('Expected journal');
    }
    files.set(log[0], 'partial');
    await store.relocate({ folder: 'Moved' });
    const destination = log[0].replace('Plugin data/', 'Moved/');
    expect(files.has(destination)).toBe(false);
    files.set(...log);
    const write = vi.spyOn(adapter, 'write').mockImplementation((path, text) => {
      files.set(path, path === destination ? 'torn' : text);
      return noopAsync();
    });
    await expect(store.synchronize()).rejects.toThrow('verification');
    files.delete(destination);
    write.mockRestore();
    await store.synchronize();
    expect(files.get(destination)).toBe(log[1]);
  });

  it('changes format in place, preserves deletions and compacts JSON snapshots', async () => {
    const files = new Map<string, string>();
    const store = await openDevice(files);
    await store.set('deleted', 1);
    await store.relocate({ folder: 'Plugin data', format: 'json' });
    await store.delete('deleted');
    await store.set('kept', 2);
    await store.compact();
    const reader = await openDevice(files);
    expect(reader.entries()).toEqual([['kept', 2]]);
    expect(store.transportRoots).toEqual(['Plugin data/test/shared']);
    await expect(store.relocate({ folder: 'Plugin data' })).rejects.toThrow('loop');
    await store.setSyncEnabled(false);
    await expect(store.relocate({ folder: 'Elsewhere' })).rejects.toThrow('Enable');
  });

  it('fails closed on concurrent conflicting destinations and reordered transition delivery', async () => {
    const firstFiles = new Map<string, string>();
    const secondFiles = new Map<string, string>();
    const first = await openDevice(firstFiles);
    const second = await openDevice(secondFiles);
    await first.set('A', 1);
    await second.set('B', 2);
    await first.relocate({ folder: 'First' });
    await second.relocate({ folder: 'Second' });
    for (const entry of secondFiles) {
      firstFiles.set(...entry);
    }
    await expect(first.synchronize()).rejects.toThrow('Conflicting');
    expect(first.get('A')).toBe(1);
    const transport = new DataStoreTransport({ adapter: createAdapter(new Map()), pluginId: 'test', storeId: 'shared' });
    await expect(transport.readSnapshot(`${transport.root}/missing.md`)).resolves.toBeUndefined();
    const reordered = new Map<string, string>();
    const control = new DataStoreTransport({ adapter: createAdapter(reordered), pluginId: 'test', storeId: 'shared' });
    const path = `${control.root}/locations-v1/later.json`;
    await control.write(path, { anchor: { folder: 'Plugin data' }, format: 1, from: { folder: 'First' }, to: { folder: 'Last' } });
    await expect(openDevice(reordered)).rejects.toThrow('incomplete');
    await control.write(`${control.root}/locations-v1/earlier.json`, { format: 1, from: { folder: 'Plugin data' }, to: { folder: 'First' } });
    const reader = await openDevice(reordered);
    expect(reader.transportRoots).toEqual(['Plugin data/test/shared', 'First/test/shared', 'Last/test/shared']);
  });

  describe('moved anchor folder', () => {
    function moveFolder(files: Map<string, string>, from: string, to: string): void {
      const moved = [...files].filter(([path]) => path.startsWith(`${from}/`));
      for (const [path, text] of moved) {
        files.delete(path);
        files.set(`${to}${path.slice(from.length)}`, text);
      }
    }

    it('opens after a format-only switch, and keeps relocating from the new folder', async () => {
      const files = new Map<string, string>();
      const store = await openDevice(files, { folder: 'Old' });
      await store.set('key', 1);
      await store.relocate({ folder: 'Old', format: 'json' });
      await store.set('json', 2);
      moveFolder(files, 'Old', 'New');
      const moved = await openDevice(files, { folder: 'New' });
      expect(moved.transportRoots).toEqual(['New/test/shared']);
      expect(moved.entries()).toEqual([['json', 2], ['key', 1]]);
      await moved.relocate({ folder: 'Elsewhere', format: 'json' });
      await moved.set('after', 3);
      const reopened = await openDevice(files, { folder: 'New' });
      expect(reopened.transportRoots).toEqual(['New/test/shared', 'Elsewhere/test/shared']);
      expect(reopened.entries()).toEqual([['after', 3], ['json', 2], ['key', 1]]);
    });

    it('keeps a relocation to an unrelated folder where it is', async () => {
      const files = new Map<string, string>();
      const store = await openDevice(files, { folder: 'Old' });
      await store.set('key', 1);
      await store.relocate({ folder: 'Unrelated' });
      await store.set('unrelated', 2);
      moveFolder(files, 'Old', 'New');
      const moved = await openDevice(files, { folder: 'New' });
      expect(moved.transportRoots).toEqual(['New/test/shared', 'Unrelated/test/shared']);
      expect(moved.entries()).toEqual([['key', 1], ['unrelated', 2]]);
    });

    it('moves a relocation nested under the moved folder with it', async () => {
      const files = new Map<string, string>();
      const store = await openDevice(files, { folder: 'Old' });
      await store.set('key', 1);
      await store.relocate({ folder: 'Old/Nested', format: 'json' });
      await store.set('nested', 2);
      moveFolder(files, 'Old', 'Parent/New');
      const moved = await openDevice(files, { folder: 'Parent/New' });
      expect(moved.transportRoots).toEqual(['Parent/New/test/shared', 'Parent/New/Nested/test/shared']);
      expect(moved.entries()).toEqual([['key', 1], ['nested', 2]]);
    });

    it('follows several successive moves through the anchor each transition names', async () => {
      const files = new Map<string, string>();
      const store = await openDevice(files, { folder: 'Old' });
      await store.set('key', 1);
      await store.relocate({ folder: 'Old', format: 'json' });
      moveFolder(files, 'Old', 'Mid');
      const mid = await openDevice(files, { folder: 'Mid' });
      await mid.relocate({ folder: 'Mid/Nested', format: 'json' });
      await mid.set('nested', 2);
      moveFolder(files, 'Mid', 'New');
      const moved = await openDevice(files, { folder: 'New' });
      expect(moved.transportRoots).toEqual(['New/test/shared', 'New/Nested/test/shared']);
      expect(moved.entries()).toEqual([['key', 1], ['nested', 2]]);
    });

    it('infers the former folder of transitions that name no anchor', async () => {
      const files = new Map<string, string>();
      const control = new DataStoreTransport({ adapter: createAdapter(files), folder: 'New', pluginId: 'test', storeId: 'shared' });
      await control.write(`${control.root}/locations-v1/switch.json`, { format: 1, from: { folder: 'Old' }, to: { folder: 'Old', format: 'json' } });
      await control.write(`${control.root}/locations-v1/nested.json`, {
        format: 1,
        from: { folder: 'Old', format: 'json' },
        to: { folder: 'Old/Nested', format: 'json' }
      });
      await control.write(`${control.root}/locations-v1/unrelated.json`, {
        format: 1,
        from: { folder: 'Old/Nested', format: 'json' },
        to: { folder: 'Unrelated' }
      });
      const moved = await openDevice(files, { folder: 'New' });
      expect(moved.transportRoots).toEqual(['New/test/shared', 'New/Nested/test/shared', 'Unrelated/test/shared']);
      await moved.relocate({ folder: 'Elsewhere' });
      const reopened = await openDevice(files, { folder: 'New' });
      expect(reopened.transportRoots).toEqual(['New/test/shared', 'New/Nested/test/shared', 'Unrelated/test/shared', 'Elsewhere/test/shared']);
    });

    it('fails closed on transitions with no anchor while the inferred former folder still holds the store', async () => {
      const files = new Map<string, string>();
      const first = await openDevice(files, { folder: 'First' });
      await first.set('key', 1);
      const control = new DataStoreTransport({ adapter: createAdapter(files), pluginId: 'test', storeId: 'shared' });
      await control.write(`${control.root}/locations-v1/later.json`, { format: 1, from: { folder: 'First' }, to: { folder: 'Last' } });
      await expect(openDevice(files)).rejects.toThrow('incomplete');
    });

    it('still fails closed on a real conflict', async () => {
      const files = new Map<string, string>();
      const control = new DataStoreTransport({ adapter: createAdapter(files), folder: 'New', pluginId: 'test', storeId: 'shared' });
      await control.write(`${control.root}/locations-v1/first.json`, { format: 1, from: { folder: 'Old' }, to: { folder: 'First' } });
      await control.write(`${control.root}/locations-v1/second.json`, { format: 1, from: { folder: 'Old' }, to: { folder: 'Second' } });
      await expect(openDevice(files, { folder: 'New' })).rejects.toThrow('Conflicting');
      files.clear();
      await control.write(`${control.root}/locations-v1/first.json`, { format: 1, from: { folder: 'Old' }, to: { folder: 'First' } });
      await control.write(`${control.root}/locations-v1/second.json`, { format: 1, from: { folder: 'Other' }, to: { folder: 'Second' } });
      await expect(openDevice(files, { folder: 'New' })).rejects.toThrow('Conflicting');
    });
  });

  it('validates transition documents, containment, duplicate destinations and loops', async () => {
    const files = new Map<string, string>();
    const store = await openDevice(files);
    const control = new DataStoreTransport({ adapter: createAdapter(files), pluginId: 'test', storeId: 'shared' });
    const path = `${control.root}/locations-v1/request.json`;
    for (const value of [null, {}, { format: 2 }, { format: 1, from: {}, to: {} }, { format: 1, from: { folder: 'Plugin data' }, to: { folder: 'Bad', format: 'bad' } }]) {
      await control.write(path, value);
      await expect(store.synchronize()).rejects.toThrow('invalid');
    }
    files.set(path, '{');
    await expect(store.synchronize()).rejects.toThrow('Incomplete');
    files.delete(path);
    await expect(store.relocate({ folder: '../outside' })).rejects.toThrow('folder');
    await expect(store.relocate({ folder: 'Plugin data/test/shared/nested' })).rejects.toThrow('Overlapping');
    const transition = { format: 1, from: { folder: 'Plugin data' }, to: { folder: 'Moved' } };
    await control.write(path, transition);
    await control.write(`${control.root}/locations-v1/duplicate.json`, transition);
    await store.synchronize();
    expect(store.transportRoots).toEqual(['Plugin data/test/shared', 'Moved/test/shared']);
    await control.write(`${control.root}/locations-v1/loop.json`, { format: 1, from: { folder: 'Moved' }, to: { folder: 'Plugin data' } });
    await expect(store.synchronize()).rejects.toThrow('loop');
  });

  it('ignores unknown location metadata without changing adapter, limits or store identity', async () => {
    const files = new Map<string, string>();
    const store = await openDevice(files);
    await store.set('key', 1);
    const control = new DataStoreTransport({ adapter: createAdapter(files), pluginId: 'test', storeId: 'shared' });
    await control.write(`${control.root}/locations-v1/request.json`, {
      format: 1,
      from: { folder: 'Plugin data' },
      to: { adapter: {}, folder: 'Moved', format: 'json', maxFileBytes: 1, maxSnapshotBytes: 1, pluginId: 'sibling', storeId: 'other' }
    });
    await store.synchronize();
    await store.set('after', 2);
    expect(store.transportRoots).toEqual(['Plugin data/test/shared', 'Moved/test/shared']);
    expect(store.entries()).toEqual([['after', 2], ['key', 1]]);
    expect([...files.keys()].some((path) => path.startsWith('Moved/sibling/'))).toBe(false);
  });

  it('bounds JSON envelopes and reconstructed snapshots, and refuses immutable rewrites', async () => {
    const files = new Map<string, string>();
    const params = { adapter: createAdapter(files), format: 'json' as const, pluginId: 'test', storeId: 'shared' };
    const transport = new DataStoreTransport(params);
    const path = `${transport.root}/value.json`;
    await transport.writeImmutable(path, { value: 1 });
    await transport.writeImmutable(path, { value: 1 });
    await expect(transport.writeImmutable(path, { value: 2 })).rejects.toThrow('Conflicting immutable');
    files.set(path, '{');
    expect(await transport.read(path)).toBeUndefined();
    for (const text of ['null', '{}', '{"format":2,"payload":1}', '{"format":1}']) {
      files.set(path, text);
      await expect(transport.read(path)).rejects.toThrow('Invalid JSON');
    }
    expect(() => new DataStoreTransport({ ...params, maxSnapshotBytes: 0 })).toThrow('snapshot limit');
    const bounded = new DataStoreTransport({ ...params, maxFileBytes: 256, maxSnapshotBytes: 256 });
    await expect(bounded.writeSnapshot({ base: `${transport.root}/oversize`, payload: 'x'.repeat(300) })).rejects.toThrow('decoded byte limit');
    await transport.writeSnapshot({ base: `${transport.root}/snapshot`, payload: 'x'.repeat(300) });
    await expect(bounded.readSnapshot(`${transport.root}/snapshot.json`)).rejects.toThrow('file limit');
    const decodedBound = new DataStoreTransport({ ...params, maxSnapshotBytes: 256 });
    await expect(decodedBound.readSnapshot(`${transport.root}/snapshot.json`)).rejects.toThrow('decoded byte limit');
    const seeds = new DataStoreSeeds({ local: await openLocal(), share: true, transport });
    await seeds.publish([]);
    expect(await seeds.readLatest()).toEqual([]);
    await expect(transport.copyHistoryTo(new DataStoreTransport({ ...params, storeId: 'other' }))).rejects.toThrow('different store');
    const store = await openDevice(files, { format: 'json', storeId: 'move-json' });
    await store.set('JSON source', 1);
    await store.compact();
    await store.relocate({ folder: 'JSON destination', format: 'json' });
    expect(store.entries()).toEqual([['JSON source', 1]]);
  });

  beforeEach(() => {
    vi.stubGlobal('navigator', { locks: { request: async <T>(_name: string, callback: () => Promise<T>): Promise<T> => await callback() } });
  });

  afterEach(() => {
    for (const local of locals.splice(0)) {
      local.close();
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('merges two writers and bootstraps a new device after trimming', async () => {
    const files = new Map<string, string>();
    const first = await openDevice(files);
    const second = await openDevice(files);
    await Promise.all([first.set('A', 1), second.set('B', 2)]);
    await first.synchronize();
    await second.synchronize();
    expect(first.entries()).toEqual([['A', 1], ['B', 2]]);
    expect(first.get('A')).toBe(1);
    expect(second.entries()).toEqual(first.entries());
    await first.compact();
    await second.compact();
    const third = await openDevice(files);
    expect(third.entries()).toEqual(first.entries());
    expect([...files.keys()].some((path) => path.includes('snapshot-'))).toBe(true);
  });

  it.each(['.plugin-data', '.config/plugins/test/shared-data'])('persists, synchronizes and reopens a hidden store in %s', async (folder) => {
    const files = new Map<string, string>();
    const local = await openLocal();
    const first = await openDevice(files, { folder, local });
    const second = await openDevice(files, { folder });
    await first.set('key', 'value');
    await second.synchronize();
    expect(second.entries()).toEqual([['key', 'value']]);
    await first.compact();
    const reopened = await openDevice(files, { folder, local });
    const fresh = await openDevice(files, { folder });
    expect(reopened.entries()).toEqual(second.entries());
    expect(fresh.entries()).toEqual(second.entries());
    expect([...files.keys()].every((path) => path.startsWith(`${folder}/test/shared/`))).toBe(true);
  });

  it('holds acknowledgements at gaps and ignores a segment copied partway', async () => {
    const source = new Map<string, string>();
    // A file limit below two operations seals each segment, so the second write opens a second file.
    const writer = await openDevice(source, { maxFileBytes: 256 });
    await writer.set('first', 1);
    await writer.set('second', 2);
    const first = [...source].find(([path]) => path.endsWith('/log-1.md'));
    const second = [...source].find(([path]) => path.endsWith('/log-2.md'));
    if (!first || !second) {
      throw new Error('Expected two log segments');
    }
    const delivered = new Map<string, string>([[first[0], first[1].slice(0, -4)], second]);
    const reader = await openDevice(delivered, { maxFileBytes: 256 });
    expect(reader.entries()).toEqual([]);
    delivered.set(...first);
    await reader.synchronize();
    expect(reader.entries()).toEqual([['first', 1], ['second', 2]]);
  });

  it('waits for every snapshot chunk and verifies its hash before adopting it', async () => {
    const source = new Map<string, string>();
    const writer = await openDevice(source, { maxFileBytes: 1024 });
    await writer.setMany(Array.from({ length: 8 }, (_, index) => [`key-${String(index)}`, 'value'.repeat(20)]));
    await writer.compact();
    const snapshot = [...source].filter(([path]) => path.includes('/snapshot-'));
    const chunk = snapshot.find(([path]) => path.endsWith('-0.md'));
    if (!chunk) {
      throw new Error('Expected a snapshot chunk');
    }
    const delivered = new Map(snapshot.filter(([path]) => path !== chunk[0]));
    const reader = await openDevice(delivered, { maxFileBytes: 1024 });
    expect(reader.entries()).toEqual([]);
    delivered.set(chunk[0], '```json\n"bad hash"\n```\n');
    await reader.synchronize();
    expect(reader.entries()).toEqual([]);
    delivered.set(...chunk);
    await reader.synchronize();
    expect(reader.entries()).toEqual(writer.entries());
    expect([...source.values()].every((text) => new TextEncoder().encode(text).length <= 1024)).toBe(true);
  });

  it('keeps compacting past the snapshot limit, and merges the split snapshot only once it is whole', async () => {
    const files = new Map<string, string>();
    const limits = { maxFileBytes: 2048, maxSnapshotBytes: 2048 };
    const local = await openLocal();
    const writer = await openDevice(files, { ...limits, local });
    await writer.setMany(Array.from({ length: 30 }, (_, index) => [`key-${String(index)}`, 'value'.repeat(20)]));
    await writer.delete('key-3');
    await writer.compact();
    await writer.set('later', 1);
    await writer.compact();
    expect([...files.keys()].some((path) => path.includes('/log-'))).toBe(false);
    expect([...files.keys()].filter((path) => path.endsWith('-manifest.md'))).toHaveLength(1);
    const lastPart = [...files].find(([path]) => path.endsWith('-manifest-2.md'));
    if (!lastPart) {
      throw new Error('Expected a snapshot of several parts');
    }
    const delivered = new Map([...files].filter(([path]) => path !== lastPart[0]));
    const reader = await openDevice(delivered, limits);
    expect(reader.entries()).toEqual([]);
    delivered.set(...lastPart);
    await reader.synchronize();
    expect(reader.entries()).toHaveLength(30);
    expect(reader.entries()).toEqual(writer.entries());
    // A relocated store copies the parts, and a fresh device reads them there.
    await writer.relocate({ folder: 'Moved' });
    const moved = new Map([...files].filter(([path]) => path.startsWith('Moved/')));
    const fresh = await openDevice(moved, { ...limits, folder: 'Moved' });
    expect(fresh.entries()).toEqual(writer.entries());
  });

  it('keeps the journal usable when a compaction fails, and compacts once it can', async () => {
    const files = new Map<string, string>();
    const adapter = createAdapter(files);
    const local = await openLocal();
    const writer = await openDevice(files, { adapter, local, maxFileBytes: 1024 });
    await writer.setMany(Array.from({ length: 20 }, (_, index) => [`key-${String(index)}`, 'value'.repeat(20)]));
    const journal = [...files].filter(([path]) => path.includes('/log-'));
    const write = vi.spyOn(adapter, 'write').mockImplementation((path, value) => {
      if (path.endsWith('-manifest-1.md')) {
        return Promise.reject(new Error('Disk full'));
      }
      files.set(path, value);
      return noopAsync();
    });
    await expect(writer.compact()).rejects.toThrow('Disk full');
    expect([...files].filter(([path]) => path.includes('/log-'))).toEqual(journal);
    expect([...files.keys()].filter((path) => path.includes('/snapshot-'))).toHaveLength(1);
    await writer.set('after', 1);
    const reader = await openDevice(files);
    expect(reader.entries()).toHaveLength(21);
    const reopened = await openDevice(files, { adapter, local, maxFileBytes: 1024 });
    expect(reopened.entries()).toEqual(reader.entries());
    write.mockRestore();
    await reopened.compact();
    expect([...files.keys()].some((path) => path.includes('/log-'))).toBe(false);
    // The chunk the failed compaction left behind is gone with it.
    expect(new Set([...files.keys()].filter((path) => path.includes('/snapshot-')).map((path) => path.replace(/-manifest.*/, ''))).size).toBe(1);
    const fresh = await openDevice(files);
    expect(fresh.entries()).toEqual(reader.entries());
  });

  it('keeps the journal when one record alone passes the snapshot limit', async () => {
    const files = new Map<string, string>();
    const writer = await openDevice(files, { maxSnapshotBytes: 1024 });
    await writer.set('large', 'x'.repeat(2000));
    const stored = new Map(files);
    await expect(writer.compact()).rejects.toThrow('decoded byte limit');
    expect(files).toEqual(stored);
    await writer.set('small', 1);
    const reader = await openDevice(files);
    expect(reader.entries()).toEqual(writer.entries());
    expect(reader.get('small')).toBe(1);
  });

  it('retains unacknowledged history until retirement and rejoins an old device from a snapshot', async () => {
    let now = 100;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const files = new Map<string, string>();
    const first = await openDevice(files, { activeDeviceMilliseconds: 10 });
    const second = await openDevice(files, { activeDeviceMilliseconds: 10 });
    await first.set('key', 'value');
    await first.compact();
    expect([...files.keys()].some((path) => path.includes('/log-'))).toBe(true);
    now = 111;
    await first.compact();
    expect([...files.keys()].some((path) => path.includes('/log-'))).toBe(false);
    await second.synchronize();
    expect(second.entries()).toEqual([['key', 'value']]);
    expect([...files.keys()].filter((path) => path.endsWith('-manifest.md'))).toHaveLength(1);
  });

  it('retains history when another device has an incomplete acknowledgement', async () => {
    const files = new Map<string, string>();
    const writer = await openDevice(files);
    files.set('Plugin data/test/shared/devices/offline/have.md', 'partial');
    await writer.set('key', 'value');
    await writer.compact();
    expect([...files.keys()].some((path) => path.includes('/log-'))).toBe(true);
  });

  it('ignores stray files and invalid device folders under devices when trimming', async () => {
    const files = new Map<string, string>();
    const writer = await openDevice(files);
    files.set('Plugin data/test/shared/devices/.DS_Store', 'finder metadata');
    files.set('Plugin data/test/shared/devices/.hidden/have.md', 'partial');
    files.set('Plugin data/test/shared/devices/bad.name/have.md', 'partial');
    await writer.set('key', 'value');
    await writer.compact();
    expect([...files.keys()].some((path) => path.includes('/log-'))).toBe(false);
    expect([...files.keys()].filter((path) => path.endsWith('-manifest.md'))).toHaveLength(1);
    expect(files.has('Plugin data/test/shared/devices/.DS_Store')).toBe(true);
  });

  it('preserves tombstones through compaction and delivery of an old snapshot', async () => {
    const files = new Map<string, string>();
    const first = await openDevice(files);
    await first.set('key', 'old');
    files.set('Plugin data/test/shared/seeds/unrelated/snapshot-unknown-manifest.md', 'unrelated cache');
    await first.compact();
    const old = [...files].filter(([path]) => path.includes('/snapshot-'));
    await first.delete('key');
    await first.compact();
    for (const entry of old) {
      files.set(...entry);
    }
    const second = await openDevice(files);
    expect(second.entries()).toEqual([]);
  });

  it('restores identity and record-level state across restart', async () => {
    const files = new Map<string, string>();
    const local = await openLocal();
    const first = await openDevice(files, { local });
    await first.set('key', 1);
    files.clear();
    const second = await openDevice(files, { local });
    expect(second.entries()).toEqual([['key', 1]]);
    await second.set('key', 2);
    expect([...files.keys()].some((path) => path.endsWith('/log-2.md'))).toBe(true);
    const localEntries = await local.entries();
    expect(localEntries.filter(([key]) => key.startsWith('shared-record-'))).toHaveLength(1);
  });

  it('refuses invalid identity, merge changes, invalid retirement and corrupt journals', async () => {
    const files = new Map<string, string>();
    const local = await openLocal();
    await local.set('shared-device-v1', '../bad');
    await expect(openDevice(files, { local })).rejects.toThrow('identity');
    await local.clear();
    await expect(openDevice(files, { activeDeviceMilliseconds: 0, local })).rejects.toThrow('interval');
    await openDevice(files, { local });
    await expect(openDevice(files, { kind: 'minimum', local })).rejects.toThrow('merge rule');
    files.set('Plugin data/test/shared/devices/bad/log-1.md', '```json\n[{}]\n```\n');
    await expect(openDevice(files)).rejects.toThrow('journal segment');
  });

  it('rejects foreign writers and refuses a single oversized operation before publishing', async () => {
    const files = new Map<string, string>();
    const writer = await openDevice(files, { maxFileBytes: 1024 });
    await expect(writer.set('large', 'x'.repeat(2000))).rejects.toThrow('file limit');
    expect([...files.keys()].some((path) => path.includes('/log-'))).toBe(false);
    await writer.set('small', true);
    const log = [...files].find(([path]) => path.includes('/log-'));
    if (!log) {
      throw new Error('Expected a log');
    }
    files.set('Plugin data/test/shared/devices/wrong/log-1.md', log[1]);
    await expect(writer.synchronize()).rejects.toThrow('different writer');
  });

  it('converges three offline devices with shuffled and duplicated file delivery', async () => {
    const views = Array.from({ length: 3 }, () => new Map<string, string>());
    const stores = await Promise.all(views.map(async (files) => await openDevice(files)));
    for (const [index, store] of stores.entries()) {
      await store.setMany(Array.from({ length: 12 }, (_, key) => [`key-${String(key)}`, String(index)]));
    }
    const all = views.flatMap((files) => [...files]);
    let seed = 73;
    for (let iteration = 0; iteration < 100; iteration++) {
      seed = (seed * 16_807) % 2_147_483_647;
      const entry = all[seed % all.length];
      const target = views[iteration % views.length];
      if (!entry || !target) {
        throw new Error('Expected delivery');
      }
      target.set(...entry);
    }
    for (const view of views) {
      for (const entry of all) {
        view.set(...entry);
      }
    }
    for (const store of stores) {
      await store.synchronize();
    }
    expect(stores[1]?.entries()).toEqual(stores[0]?.entries());
    expect(stores[2]?.entries()).toEqual(stores[0]?.entries());
    expect(stores[0]?.entries()).toHaveLength(12);
  });

  it('publishes optional cache seeds and replaces only the publishing device files', async () => {
    const files = new Map<string, string>();
    const local = await openLocal();
    const transport = new DataStoreTransport({ adapter: createAdapter(files), pluginId: 'test', storeId: 'seeds' });
    const seeds = new DataStoreSeeds({ local, share: true, transport });
    const entries = [{ hash: 'hash', mtime: 1, path: 'note.md', size: 10, value: { index: [1, 2] } }];
    expect(await seeds.readLatest()).toBeNull();
    expect(await seeds.publish(entries)).toBe(true);
    expect(await seeds.readLatest()).toEqual(entries);
    const other = new DataStoreSeeds({ local: await openLocal(), share: true, transport });
    await other.publish(entries);
    await seeds.publish(entries);
    expect([...files.keys()].filter((path) => path.endsWith('-manifest.md'))).toHaveLength(2);
    const disabled = new DataStoreSeeds({ local, share: false, transport });
    expect(await disabled.publish(entries)).toBe(false);
    expect(await disabled.readLatest()).toBeNull();
    await local.set('seed-device-v1', '../bad');
    await expect(seeds.publish(entries)).rejects.toThrow('identity');
  });

  it('retains a segment that becomes incomplete while compaction is reading it', async () => {
    const files = new Map<string, string>();
    const adapter = createAdapter(files);
    const writer = await openDevice(files, { adapter });
    await writer.set('key', true);
    const originalRead = adapter.read.bind(adapter);
    let logReads = 0;
    vi.spyOn(adapter, 'read').mockImplementation(async (path) => {
      return path.includes('/log-') && ++logReads > 1 ? 'partial' : (await originalRead(path));
    });
    await writer.compact();
    expect([...files.keys()].some((path) => path.includes('/log-'))).toBe(true);
    expect([...files.keys()].some((path) => path.endsWith('-manifest.md'))).toBe(true);
  });

  it('treats empty writes as no-ops and compacts set records without resurrecting removed members', async () => {
    const files = new Map<string, string>();
    const local = await openLocal();
    const store = await openDevice(files, { kind: 'observed-remove-set', local });
    await store.setMany([]);
    await store.set('member', true);
    await store.delete('member');
    await store.set('member', true);
    await store.delete('member');
    await store.compact();
    expect(store.entries()).toEqual([]);
    const localEntries = await local.entries();
    expect(localEntries.filter(([key]) => key.startsWith('shared-record-'))).toHaveLength(1);
    const reader = await openDevice(files, { kind: 'observed-remove-set' });
    expect(reader.entries()).toEqual([]);
  });

  it('validates transport paths and limits before writing', async () => {
    const files = new Map<string, string>();
    const adapter = createAdapter(files);
    for (
      const folder of [
        '',
        '/',
        '/absolute',
        'a/',
        'a//b',
        '.',
        '..',
        'a/./b',
        'a/../b',
        String.raw`a\b`,
        'C:/data',
        'C:data',
        'a<b',
        'a>b',
        'a"b',
        'a|b',
        'a?b',
        'a*b',
        'a\0b',
        'a\nb',
        'a.',
        'a '
      ]
    ) {
      expect(() => new DataStoreTransport({ adapter, folder, pluginId: 'test', storeId: 'test' })).toThrow('folder');
    }
    expect(() => new DataStoreTransport({ adapter, pluginId: '../bad', storeId: 'test' })).toThrow('ids');
    expect(() => new DataStoreTransport({ adapter, maxFileBytes: 0, pluginId: 'test', storeId: 'test' })).toThrow('limit');
    const transport = new DataStoreTransport({ adapter, folder: 'Data', pluginId: 'test', storeId: 'test' });
    await expect(transport.write('outside/file.md', {})).rejects.toThrow('path');
    await expect(transport.write(`${transport.root}/../file.md`, {})).rejects.toThrow('path');
    await expect(transport.write(`${transport.root}/file.md`, undefined)).rejects.toThrow('JSON');
    expect(files.size).toBe(0);
  });

  it.each(['.plugin-data', '.config/plugins/test/shared-data'])('contains all adapter reads, writes and removals within %s', async (folder) => {
    const files = new Map<string, string>();
    const adapter = createAdapter(files);
    const transport = new DataStoreTransport({ adapter, folder, pluginId: 'test', storeId: 'shared' });
    const path = `${transport.root}/.nested/value.md`;
    await transport.write(path, { value: 1 });
    expect(await transport.read(path)).toEqual({ value: 1 });
    expect(await transport.list()).toEqual([path]);
    for (
      const invalid of [
        'outside/file.md',
        `${transport.root}-sibling/file.md`,
        transport.root,
        `${transport.root}/../file.md`,
        `${transport.root}/./file.md`,
        `${transport.root}//file.md`,
        `${transport.root}/`,
        String.raw`${transport.root}/a\b.md`,
        `${transport.root}/C:file.md`,
        `${transport.root}/a?b.md`,
        `${transport.root}/a\0b.md`,
        `${transport.root}/a.`
      ]
    ) {
      await expect(transport.write(invalid, true)).rejects.toThrow('path');
      await expect(transport.read(invalid)).rejects.toThrow('path');
      await expect(transport.remove(invalid)).rejects.toThrow('path');
    }
    expect([...files.keys()]).toEqual([path]);
    await transport.remove(path);
    expect(await transport.list()).toEqual([]);
  });

  it('distinguishes incomplete documents, deletion races and adapter failures', async () => {
    const files = new Map<string, string>();
    const adapter = createAdapter(files);
    const transport = new DataStoreTransport({ adapter, pluginId: 'test', storeId: 'test' });
    const path = `${transport.root}/file.md`;
    await transport.write(path, 'value');
    const read = vi.spyOn(adapter, 'read').mockImplementation(() => {
      files.delete(path);
      return Promise.reject(new Error('Gone'));
    });
    expect(await transport.read(path)).toBeUndefined();
    files.set(path, 'partial');
    await expect(transport.read(path)).resolves.toBeUndefined();
    read.mockRejectedValue(new Error('Disk unavailable'));
    files.set(path, 'partial');
    await expect(transport.read(path)).rejects.toThrow('Disk unavailable');
    read.mockRestore();
    expect(await transport.read(path)).toBeUndefined();
    files.set(path, '```json\ninvalid\n```\n');
    await expect(transport.read(path)).rejects.toThrow();
  });

  it('handles concurrent directory creation but propagates a genuine mkdir failure', async () => {
    const files = new Map<string, string>();
    const adapter = createAdapter(files);
    const transport = new DataStoreTransport({ adapter, pluginId: 'test', storeId: 'test' });
    const mkdir = vi.spyOn(adapter, 'mkdir').mockImplementation((path) => {
      files.set(`${path}/concurrent.md`, '');
      return Promise.reject(new Error('Already exists'));
    });
    await transport.write(`${transport.root}/file.md`, true);
    expect(await transport.read(`${transport.root}/file.md`)).toBe(true);
    files.clear();
    mkdir.mockRejectedValue(new Error('Read only'));
    await expect(transport.write(`${transport.root}/file.md`, true)).rejects.toThrow('Read only');
  });

  it('refuses oversize documents, oversize manifests and non-JSON snapshots', async () => {
    const files = new Map<string, string>();
    const transport = new DataStoreTransport({ adapter: createAdapter(files), maxFileBytes: 256, pluginId: 'test', storeId: 'test' });
    const base = `${transport.root}/snapshot`;
    await expect(transport.writeSnapshot({ base, payload: undefined })).rejects.toThrow('JSON');
    await expect(transport.writeSnapshot({ base, payload: 'x'.repeat(5000) })).rejects.toThrow('file limit');
    expect(files.size).toBe(0);
    files.set(`${base}.md`, 'x'.repeat(1000));
    await expect(transport.read(`${base}.md`)).rejects.toThrow('file limit');
  });

  it('skips invalid snapshot manifests and unsupported seed schemas', async () => {
    const files = new Map<string, string>();
    const transport = new DataStoreTransport({ adapter: createAdapter(files), pluginId: 'test', storeId: 'test' });
    const path = `${transport.root}/seed-invalid-manifest.md`;
    for (const value of [null, {}, { format: 2, hashes: [] }, { format: 1, hashes: [] }, { format: 1, hashes: [1] }]) {
      await transport.write(path, value);
      expect(await transport.readSnapshot(path)).toBeUndefined();
    }
    const local = await openLocal();
    const seeds = new DataStoreSeeds({ local, share: true, transport });
    await transport.writeSnapshot({ base: path.slice(0, -3), payload: { entries: [], format: 2, time: 1 } });
    expect(await seeds.readLatest()).toBeNull();
    await transport.writeSnapshot({ base: path.slice(0, -3), payload: { entries: [], format: 1, time: 1 } });
    expect(await seeds.readLatest()).toEqual([]);
    files.set(path, '```json\ninvalid json\n```\n');
    expect(await seeds.readLatest()).toBeNull();
    vi.spyOn(transport, 'readSnapshot').mockRejectedValue(new Error('Disk unavailable'));
    await expect(seeds.readLatest()).rejects.toThrow('Disk unavailable');
  });

  describe('SharedDataStore change revision', { timeout: LOADED_MACHINE_TEST_TIMEOUT_IN_MILLISECONDS }, () => {
    // A no-change synchronize used to read every local record, clone each one twice and stringify it, then export and
    // clone the whole replica again; on a 39,000-record store that was gigabytes of allocation a minute (T9261).
    it('synchronizes 40,000 unchanged records without reading, cloning or writing them', async () => {
      const local = await openLocal();
      const store = await openDevice(new Map(), { isSyncEnabled: false, local });
      await store.setMany(Array.from({ length: 40_000 }, (_, index) => [`key-${String(index)}`, { heading: index }]));
      const revision = store.revision;
      const clone = vi.spyOn(window, 'structuredClone');
      const copy = vi.mocked(cloneDataStoreValue);
      copy.mockClear();
      const entries = vi.spyOn(local, 'entries');
      const commit = vi.spyOn(local, 'commit');
      await store.synchronize();
      // Fake-indexeddb clones each record it reads or writes itself: the checkpoint read and three small puts. The
      // replica copies records with cloneDataStoreValue, never structuredClone, so both are counted.
      expect(clone.mock.calls.length).toBeLessThan(10);
      expect(copy).not.toHaveBeenCalled();
      expect(entries).not.toHaveBeenCalled();
      expect(commit.mock.calls[0]?.[0].entries.map(([key]) => key)).toEqual(['shared-checkpoint-v1', 'shared-unpublished-v1', 'shared-transport-roots-v1']);
      expect(store.revision).toBe(revision);
      expect(store.changedKeys(revision)).toEqual([]);
      await store.set('key-7', { heading: -7 });
      expect(clone.mock.calls.length).toBeLessThan(20);
      expect(copy.mock.calls.length).toBeLessThan(10);
      expect(entries).not.toHaveBeenCalled();
      expect(commit.mock.calls[1]?.[0].entries).toHaveLength(4);
      expect(store.changedKeys(revision)).toEqual(['key-7']);
      expect(store.get('key-7')).toEqual({ heading: -7 });
    }, LOADED_MACHINE_TEST_TIMEOUT_IN_MILLISECONDS * 2);

    it('imports with sync on by measuring each record once, filling each segment up to the file limit', async () => {
      const files = new Map<string, string>();
      const store = await openDevice(files, { maxFileBytes: 4000 });
      await store.set('first', 'é"');
      const measure = vi.spyOn(DataStoreTransport.prototype, 'measure');
      const entries = Array.from({ length: 300 }, (_, index): [string, string] => [`key-${String(index)}`, 'é"'.repeat(index % 7)]);
      await store.setMany(entries);
      // One for each record, one for the empty document and one for the open segment.
      expect(measure).toHaveBeenCalledTimes(302);
      measure.mockRestore();
      const sizes = [...files].filter(([path]) => path.includes('/log-')).map(([, text]) => new TextEncoder().encode(text).length);
      expect(sizes.length).toBeGreaterThan(5);
      expect(Math.max(...sizes)).toBeLessThanOrEqual(4000);
      // A record takes less than 250 bytes, so every segment but the last holds as many as fit.
      expect(sizes.filter((size) => size < 3750).length).toBeLessThanOrEqual(1);
      const reader = await openDevice(files);
      expect(new Map(reader.entries())).toEqual(new Map([['first', 'é"'], ...entries]));
    });

    it('starts a new segment after writes that never reached the journal', async () => {
      const files = new Map<string, string>();
      const store = await openDevice(files);
      await store.set('a', 1);
      await store.setSyncEnabled(false);
      await store.set('b', 2);
      await store.setSyncEnabled(true);
      await store.set('c', 3);
      expect([...files.keys()].filter((path) => path.includes('/log-')).map((path) => path.split('/').at(-1))).toEqual(['log-1.md', 'log-3.md']);
      const reader = await openDevice(files);
      expect(reader.entries()).toEqual([['a', 1], ['b', 2], ['c', 3]]);
    });

    it('joins another connection commit and reloads after a copy that writes no commit id', async () => {
      const local = await openLocal();
      const first = await openDevice(new Map(), { isSyncEnabled: false, local });
      const second = await openDevice(new Map(), { isSyncEnabled: false, local });
      await second.set('kept', 0);
      const revision = second.revision;
      await first.set('a', 1);
      await second.synchronize();
      expect(second.changedKeys(revision)).toEqual(['a']);
      expect(second.entries()).toEqual([['a', 1], ['kept', 0]]);
      const checkpoint = await local.get('shared-checkpoint-v1');
      const operation = { counter: 0, deleted: false, device: 'older', key: 'b', sequence: 1, time: 1, value: 2 };
      await local.commit({ entries: [['shared-checkpoint-v1', { ...(checkpoint as object), commitId: undefined }], ['shared-record-v1:b', operation]] });
      await second.synchronize();
      expect(second.get('b')).toBe(2);
      expect(second.changedKeys(revision)).toEqual(['a', 'b']);
    });

    it('discards an uncommitted change after a failure and answers null for revisions before it', async () => {
      const local = await openLocal();
      const store = await openDevice(new Map(), { isSyncEnabled: false, local });
      await store.set('a', 1);
      const revision = store.revision;
      vi.spyOn(local, 'commit').mockRejectedValueOnce(new Error('Disk full'));
      await expect(store.set('b', 2)).rejects.toThrow('Disk full');
      await store.synchronize();
      expect(store.get('b')).toBeUndefined();
      expect(store.changedKeys(revision)).toBeNull();
      expect(store.revision).toBeGreaterThan(revision);
      expect(store.entries()).toEqual([['a', 1]]);
    });

    it('reads a merged snapshot once, and again only after a failure', async () => {
      const files = new Map<string, string>();
      const writer = await openDevice(files);
      await writer.setMany([['a', 1], ['b', 2]]);
      await writer.compact();
      const reads: string[] = [];
      const adapter = createAdapter(files);
      const counting = strictProxy<DataAdapter>({
        list: async (path) => await adapter.list(path),
        mkdir: async (path) => {
          await adapter.mkdir(path);
        },
        read: async (path) => {
          reads.push(path);
          return await adapter.read(path);
        },
        remove: async (path) => {
          await adapter.remove(path);
        },
        stat: async (path) => await adapter.stat(path),
        write: async (path, value) => {
          await adapter.write(path, value);
        }
      });
      const local = await openLocal();
      const reader = await SharedDataStore.open({ adapter: counting, kind: 'last-write-wins', local, pluginId: 'test', storeId: 'shared' });
      expect(reader.entries()).toEqual([['a', 1], ['b', 2]]);
      expect(snapshotReads(reads).length).toBeGreaterThan(0);
      const afterOpen = reads.length;
      await reader.synchronize();
      expect(snapshotReads(reads.slice(afterOpen))).toEqual([]);
      vi.spyOn(local, 'commit').mockRejectedValueOnce(new Error('Disk full'));
      await expect(reader.synchronize()).rejects.toThrow('Disk full');
      const afterFailure = reads.length;
      await reader.synchronize();
      expect(snapshotReads(reads.slice(afterFailure)).length).toBeGreaterThan(0);
      expect(reader.entries()).toEqual([['a', 1], ['b', 2]]);
    });

    it('persists only changed set members and removes the records they no longer hold', async () => {
      const local = await openLocal();
      const store = await openDevice(new Map(), { kind: 'observed-remove-set', local });
      await store.setMany([['x', true], ['y', true]]);
      await store.setMany([['x', true], ['x', true]]);
      await store.delete('x');
      const records = await sharedRecords(local);
      expect(records.map(([, value]) => value.key).sort()).toEqual(['x', 'y']);
      await store.set('x', true);
      const restarted = await openDevice(new Map(), { kind: 'observed-remove-set', local });
      expect(restarted.entries()).toEqual([['x', true], ['y', true]]);
      await restarted.delete('x');
      const remaining = await sharedRecords(local);
      expect(remaining.map(([, value]) => value.deleted)).toEqual(expect.arrayContaining([true, false]));
      expect(remaining).toHaveLength(2);
      expect(restarted.entries()).toEqual([['y', true]]);
    });
  });

  describe('opening a large store', () => {
    interface CountedAdapter {
      readonly adapter: DataAdapter;
      readonly reads: string[];
    }

    interface NestedRecord {
      readonly nested: number[];
    }

    function countReads(files: Map<string, string>): CountedAdapter {
      const adapter = createAdapter(files);
      const reads: string[] = [];
      const read = adapter.read.bind(adapter);
      vi.spyOn(adapter, 'read').mockImplementation(async (path) => {
        reads.push(path);
        return await read(path);
      });
      return { adapter, reads };
    }

    function chunkReads(reads: readonly string[]): string[] {
      return reads.filter((path) => /-manifest-\d+\.md$/.test(path));
    }

    function manifestOf(files: Map<string, string>): [string, string] {
      const manifest = [...files].find(([path]) => path.endsWith('-manifest.md'));
      if (!manifest) {
        throw new Error('Expected manifest');
      }
      return manifest;
    }

    it('copies no record it reads from the local store or a snapshot', async () => {
      const files = new Map<string, string>();
      const local = await openLocal();
      const store = await openDevice(files, { local });
      await store.setMany([['a', { nested: [1] }], ['b', { nested: [2] }]]);
      await store.compact();
      // Trimmed journal, so only the snapshot brings the records to a new device.
      expect([...files.keys()].some((path) => path.includes('/log-'))).toBe(false);
      const copy = vi.mocked(cloneDataStoreValue);
      copy.mockClear();
      const reopened = await openDevice(files, { local });
      expect(copy).not.toHaveBeenCalled();
      expect(reopened.entries()).toEqual(store.entries());
      // Handed-out values are still detached from the adopted records.
      (reopened.get('a') as NestedRecord).nested.push(9);
      expect(reopened.get('a')).toEqual({ nested: [1] });
    });

    it('reads no chunk of a snapshot whose manifest covers nothing new, by its own device or by another', async () => {
      const files = new Map<string, string>();
      const writerLocal = await openLocal();
      const readerLocal = await openLocal();
      const writer = await openDevice(files, { local: writerLocal });
      await writer.setMany([['a', 1], ['b', 2]]);
      const reader = await openDevice(files, { local: readerLocal });
      await writer.compact();

      for (const local of [writerLocal, readerLocal]) {
        const { adapter, reads } = countReads(files);
        const reopened = await openDevice(files, { adapter, local });
        expect(chunkReads(reads)).toEqual([]);
        expect(reopened.entries()).toEqual([['a', 1], ['b', 2]]);
      }
      const { adapter, reads } = countReads(files);
      const fresh = await openDevice(files, { adapter });
      expect(chunkReads(reads)).toHaveLength(1);
      expect(fresh.entries()).toEqual(reader.entries());
    });

    it('reads a snapshot that covers one more sequence', async () => {
      const files = new Map<string, string>();
      const readerLocal = await openLocal();
      const writer = await openDevice(files);
      await writer.set('a', 1);
      await openDevice(files, { local: readerLocal });
      await writer.set('b', 2);
      await writer.compact();
      for (const path of files.keys()) {
        if (path.includes('/log-')) {
          files.delete(path);
        }
      }
      const reader = await openDevice(files, { local: readerLocal });
      expect(reader.entries()).toEqual([['a', 1], ['b', 2]]);
    });

    it('still reads the chunks of a manifest an older copy wrote without a vector', async () => {
      const files = new Map<string, string>();
      const local = await openLocal();
      const store = await openDevice(files, { local });
      await store.set('a', 1);
      await store.compact();
      const [path, text] = manifestOf(files);
      files.set(path, text.replace(/,"vector":.*(?=\}\n)/, ''));
      expect(files.get(path)).not.toContain('vector');
      const { adapter, reads } = countReads(files);
      const reopened = await openDevice(files, { adapter, local });
      expect(chunkReads(reads)).toHaveLength(1);
      expect(reopened.entries()).toEqual([['a', 1]]);
    });

    it('shows a reader the former records until the whole store is loaded again', async () => {
      const local = await openLocal();
      const store = await openDevice(new Map(), { isSyncEnabled: false, local });
      await store.setMany([['a', 1], ['b', 2]]);
      vi.spyOn(local, 'commit').mockRejectedValueOnce(new Error('Disk full'));
      await expect(store.synchronize()).rejects.toThrow('Disk full');
      const seen: [string, unknown][][] = [];
      vi.mocked(forEachInTimeSlices).mockImplementationOnce(async (items, processItem) => {
        for (const item of items) {
          processItem(item);
          await noopAsync();
          seen.push(store.entries());
        }
      });
      await store.synchronize();
      expect(seen.length).toBeGreaterThan(2);
      expect(seen.every((entries) => entries.length === 2)).toBe(true);
      expect(store.entries()).toEqual([['a', 1], ['b', 2]]);
    });

    it.each(['last-write-wins', 'observed-remove-set'] as const)('reads every entry of a %s store in slices as it was at the call', async (kind) => {
      const store = await openDevice(new Map(), { isSyncEnabled: false, kind });
      await store.setMany([['c', true], ['a', true], ['b', true]]);
      await store.delete('b');
      const entries = store.entries();
      const read = store.entriesInTimeSlices();
      await store.set('d', true);
      expect(await read).toEqual(entries);
      expect(await store.entriesInTimeSlices()).toEqual([['a', true], ['c', true], ['d', true]]);
    });

    it('refuses a checkpoint holding an invalid operation', async () => {
      const local = await openLocal();
      const store = await openDevice(new Map(), { isSyncEnabled: false, local });
      await store.set('a', 1);
      const checkpoint = await local.get('shared-checkpoint-v1');
      await local.set('shared-checkpoint-v1', { ...(checkpoint as object), operations: [{ key: 'broken' }] });
      await expect(openDevice(new Map(), { isSyncEnabled: false, local })).rejects.toThrow('Invalid data-store checkpoint');
    });
  });

  describe('unchanged journal segments', () => {
    const BATCH_COUNT = 5;
    // Larger than the open-segment size, so every batch seals its own file.
    const SEALING_VALUE = 'x'.repeat(70_000);

    interface Disk {
      readonly adapter: DataAdapter;
      readonly files: Map<string, string>;
      // Paths of the journal segments read since the last call.
      readonly takeLogReads: () => string[];
      // Paths of every file read since the last call.
      readonly takeReads: () => string[];
      readonly touch: (path: string) => void;
    }

    // Unlike the other fake, this one reports the size and the modification time a real disk does.
    function createDisk(): Disk {
      const files = new Map<string, string>();
      const base = createAdapter(files);
      const times = new Map<string, number>();
      let time = 1;
      let reads: string[] = [];
      const adapter = strictProxy<DataAdapter>({
        list: async (path) => await base.list(path),
        mkdir: async (path) => {
          await base.mkdir(path);
        },
        read: async (path) => {
          reads.push(path);
          return await base.read(path);
        },
        remove: async (path) => {
          await base.remove(path);
        },
        stat: async (path) => {
          const stat = await base.stat(path);
          return stat && { ...stat, mtime: times.get(path) ?? 0, size: new TextEncoder().encode(files.get(path) ?? '').length };
        },
        write: async (path, value) => {
          times.set(path, time++);
          await base.write(path, value);
        }
      });
      function takeReads(): string[] {
        const taken = reads;
        reads = [];
        return taken;
      }
      return {
        adapter,
        files,
        takeLogReads: () => takeReads().filter((path) => path.includes('/log-')),
        takeReads,
        touch(path): void {
          times.set(path, time++);
        }
      };
    }

    function logPaths(disk: Disk): string[] {
      return [...disk.files.keys()].filter((path) => path.includes('/log-'));
    }

    async function writeSegments(store: SharedDataStore): Promise<void> {
      for (let batch = 0; batch < BATCH_COUNT; batch++) {
        await store.set(`key-${String(batch)}`, SEALING_VALUE);
      }
    }

    it('are never read again, by their own device or by another', async () => {
      const disk = createDisk();
      const writer = await openDevice(disk.files, { adapter: disk.adapter });
      await writeSegments(writer);
      expect(logPaths(disk)).toHaveLength(BATCH_COUNT);
      // A new file is written without reading any other.
      expect(disk.takeLogReads()).toEqual([]);
      await writer.synchronize();
      expect(disk.takeLogReads()).toEqual([]);
      const reader = await openDevice(disk.files, { adapter: disk.adapter });
      expect(disk.takeLogReads()).toHaveLength(BATCH_COUNT);
      await reader.synchronize();
      await reader.synchronize();
      expect(disk.takeLogReads()).toEqual([]);
      await writer.set('small', 1);
      await reader.synchronize();
      expect(disk.takeLogReads()).toHaveLength(1);
      expect(reader.entries()).toEqual(writer.entries());
    });

    it('are read once more when only their modification time moved', async () => {
      const disk = createDisk();
      const store = await openDevice(disk.files, { adapter: disk.adapter });
      await writeSegments(store);
      const [path = ''] = logPaths(disk);
      disk.takeLogReads();
      disk.touch(path);
      await store.synchronize();
      expect(disk.takeLogReads()).toEqual([path]);
      await store.synchronize();
      expect(disk.takeLogReads()).toEqual([]);
    });

    it('are read again while incomplete or behind a sequence gap', async () => {
      const source = createDisk();
      const writer = await openDevice(source.files, { adapter: source.adapter });
      await writeSegments(writer);
      const [first = '', second = '', third = ''] = logPaths(source);
      const secondText = source.files.get(second) ?? '';
      const disk = createDisk();
      disk.files.set(first, source.files.get(first) ?? '');
      disk.files.set(second, secondText.slice(0, -1));
      disk.files.set(third, source.files.get(third) ?? '');
      const reader = await openDevice(disk.files, { adapter: disk.adapter });
      expect(reader.entries().map(([key]) => key)).toEqual(['key-0']);
      disk.takeLogReads();
      await reader.synchronize();
      expect(disk.takeLogReads()).toEqual([second, third]);
      disk.files.set(second, secondText);
      await reader.synchronize();
      expect(reader.entries().map(([key]) => key)).toEqual(['key-0', 'key-1', 'key-2']);
      disk.takeLogReads();
      await reader.synchronize();
      expect(disk.takeLogReads()).toEqual([]);
    });

    it('are read again while the first segment of their device has not arrived', async () => {
      const source = createDisk();
      const writer = await openDevice(source.files, { adapter: source.adapter });
      await writeSegments(writer);
      const [first = '', second = ''] = logPaths(source);
      const disk = createDisk();
      disk.files.set(second, source.files.get(second) ?? '');
      const reader = await openDevice(disk.files, { adapter: disk.adapter });
      expect(reader.entries()).toEqual([]);
      disk.files.set(first, source.files.get(first) ?? '');
      await reader.synchronize();
      expect(reader.entries().map(([key]) => key)).toEqual(['key-0', 'key-1']);
    });

    it('are read again after a failed commit', async () => {
      const disk = createDisk();
      const local = await openLocal();
      const store = await openDevice(disk.files, { adapter: disk.adapter, local });
      await writeSegments(store);
      vi.spyOn(local, 'commit').mockRejectedValueOnce(new Error('Disk full'));
      await expect(store.set('late', 1)).rejects.toThrow('Disk full');
      disk.takeLogReads();
      await store.synchronize();
      expect(disk.takeLogReads()).toHaveLength(BATCH_COUNT + 1);
      expect(store.get('late')).toBe(1);
    });

    it('let two connections of one device extend the same open segment in turn', async () => {
      const disk = createDisk();
      const local = await openLocal();
      const first = await openDevice(disk.files, { adapter: disk.adapter, local });
      const second = await openDevice(disk.files, { adapter: disk.adapter, local });
      await first.set('a', 1);
      await second.set('b', 2);
      await first.set('c', 3);
      await second.synchronize();
      expect(logPaths(disk)).toHaveLength(1);
      expect(second.entries()).toEqual([['a', 1], ['b', 2], ['c', 3]]);
      const reader = await openDevice(disk.files, { adapter: disk.adapter });
      expect(reader.entries()).toEqual(second.entries());
    });

    it('start a new file after the open segment was compacted away', async () => {
      const disk = createDisk();
      const store = await openDevice(disk.files, { adapter: disk.adapter });
      await store.set('a', 1);
      await store.compact();
      expect(logPaths(disk)).toEqual([]);
      await store.set('b', 2);
      expect(logPaths(disk)).toHaveLength(1);
      const reader = await openDevice(disk.files, { adapter: disk.adapter });
      expect(reader.entries()).toEqual([['a', 1], ['b', 2]]);
    });

    it('stay extendable after a caller changed a value it had written', async () => {
      const disk = createDisk();
      const store = await openDevice(disk.files, { adapter: disk.adapter });
      const value = { count: 1 };
      await store.set('a', value);
      value.count = 2;
      await store.set('b', 1);
      expect(logPaths(disk)).toHaveLength(1);
      const reader = await openDevice(disk.files, { adapter: disk.adapter });
      expect(reader.entries()).toEqual([['a', { count: 1 }], ['b', 1]]);
    });

    describe('of a relocated store', () => {
      interface RelocatedStore {
        readonly disk: Disk;
        readonly local: LocalDataStore;
        readonly store: SharedDataStore;
      }

      function historyReads(disk: Disk): string[] {
        return disk.takeReads().filter((path) => /\/(?:log|snapshot)-/.test(path));
      }

      function pathsUnder(disk: Disk, folder: string, part: string): string[] {
        return [...disk.files.keys()].filter((path) => path.startsWith(`${folder}/`) && path.includes(part)).sort();
      }

      function toCopyPath(path: string): string {
        return path.replace('Plugin data/', 'Moved/');
      }

      // The old root holds a snapshot and sealed segments, all copied and merged.
      async function openRelocated(): Promise<RelocatedStore> {
        const disk = createDisk();
        const local = await openLocal();
        const store = await openDevice(disk.files, { adapter: disk.adapter, local });
        await store.set('compacted', 1);
        await store.compact();
        await writeSegments(store);
        await store.relocate({ folder: 'Moved', format: 'json' });
        await store.synchronize();
        disk.takeReads();
        return { disk, local, store };
      }

      it('are not read by a synchronize that finds nothing new', async () => {
        const { disk, store } = await openRelocated();
        expect(pathsUnder(disk, 'Moved', '/log-')).toHaveLength(BATCH_COUNT);
        await store.synchronize();
        // Only the transition record and this device's acknowledgement.
        expect(disk.takeReads()).toEqual([expect.stringContaining('/locations-v1/'), expect.stringContaining('/have.json')]);
      });

      it('are read again when the source or the copy changed, and only those', async () => {
        const { disk, store } = await openRelocated();
        const [source = ''] = pathsUnder(disk, 'Plugin data', '/log-');
        const copy = toCopyPath(source);
        for (const path of [source, copy]) {
          disk.touch(path);
          await store.synchronize();
          expect(new Set(historyReads(disk))).toEqual(new Set([copy, source]));
          await store.synchronize();
          expect(historyReads(disk)).toEqual([]);
        }
        const [chunk = ''] = pathsUnder(disk, 'Plugin data', '-manifest-0');
        disk.files.set(toCopyPath(chunk), 'different bytes');
        await expect(store.synchronize()).rejects.toThrow('Conflicting immutable');
      });

      it('are copied again when the copy is gone', async () => {
        const { disk, store } = await openRelocated();
        const [copy = ''] = pathsUnder(disk, 'Moved', '/log-');
        const text = disk.files.get(copy);
        disk.files.delete(copy);
        await store.synchronize();
        expect(disk.files.get(copy)).toBe(text);
      });

      it('are not read again after the copy grew longer than its source', async () => {
        const { disk, store } = await openRelocated();
        await store.set('small', 1);
        await store.relocate({ folder: 'Third' });
        await store.set('smaller', 2);
        const [source = ''] = pathsUnder(disk, 'Moved', '/log-').slice(-1);
        const copy = source.replace('Moved/', 'Third/');
        expect(disk.files.get(copy)?.length).toBeGreaterThan(disk.files.get(source)?.length ?? 0);
        await store.synchronize();
        disk.takeReads();
        await store.synchronize();
        expect(historyReads(disk)).toEqual([]);
      });

      it('are all read again after a failure', async () => {
        const { disk, local, store } = await openRelocated();
        vi.spyOn(local, 'commit').mockRejectedValueOnce(new Error('Disk full'));
        await expect(store.synchronize()).rejects.toThrow('Disk full');
        disk.takeReads();
        await store.synchronize();
        const sources = [...pathsUnder(disk, 'Plugin data', '/log-'), ...pathsUnder(disk, 'Plugin data', '/snapshot-')];
        expect(historyReads(disk)).toEqual(expect.arrayContaining([...sources, ...sources.map((path) => toCopyPath(path))]));
      });

      it('are looked at again while incomplete, and copied once complete', async () => {
        const { disk, store } = await openRelocated();
        const source = createDisk();
        const other = await openDevice(source.files, { adapter: source.adapter });
        await other.set('snapshot', 1);
        await other.compact();
        await other.set('log', 2);
        const [log = ''] = pathsUnder(source, 'Plugin data', '/log-');
        const [chunk = ''] = pathsUnder(source, 'Plugin data', '-manifest-0');
        for (const [path, text] of source.files) {
          disk.files.set(path, path === log || path === chunk ? text.slice(0, -1) : text);
        }
        await store.synchronize();
        disk.takeReads();
        await store.synchronize();
        expect(historyReads(disk)).toEqual(expect.arrayContaining([chunk, log]));
        expect(store.get('snapshot')).toBeUndefined();
        for (const path of [log, chunk]) {
          disk.files.set(path, source.files.get(path) ?? '');
        }
        await store.synchronize();
        expect([store.get('snapshot'), store.get('log')]).toEqual([1, 2]);
        expect(disk.files.get(toCopyPath(chunk))).toBe(source.files.get(chunk));
        disk.takeReads();
        await store.synchronize();
        expect(historyReads(disk)).toEqual([]);
      });

      it('need no read after their source is gone', async () => {
        const { disk, store } = await openRelocated();
        for (const path of pathsUnder(disk, 'Plugin data', '/log-')) {
          disk.files.delete(path);
        }
        await store.synchronize();
        expect(historyReads(disk)).toEqual([]);
        expect(store.entries()).toHaveLength(BATCH_COUNT + 1);
      });
    });
  });

  interface OfflineStore {
    readonly local: LocalDataStore;
    readonly store: SharedDataStore;
  }

  describe('write coalescing', () => {
    beforeEach(() => {
      // A real Web Lock runs its callbacks one at a time, in request order, and never synchronously.
      let tail: Promise<unknown> = noopAsync();
      vi.stubGlobal('navigator', {
        locks: {
          request: async <T>(_name: string, callback: () => Promise<T>): Promise<T> => {
            const run = tail.then(callback);
            tail = run.catch(noopAsync);
            return await run;
          }
        }
      });
    });

    async function openOffline(kind: SharedDataStoreOpenParams['kind'] = 'last-write-wins'): Promise<OfflineStore> {
      const local = await openLocal();
      const store = await openDevice(new Map(), { adapter: strictProxy<DataAdapter>({}), isSyncEnabled: false, kind, local });
      return { local, store };
    }

    it('commits a burst of writes of one key once, with the latest value', async () => {
      const { local, store } = await openOffline();
      const exclusive = vi.spyOn(local, 'exclusive');
      const commit = vi.spyOn(local, 'commit');
      const writes = Array.from({ length: 20 }, async (_, index) => {
        await store.set('index', { revision: index });
      });
      await Promise.all(writes);
      expect(exclusive).toHaveBeenCalledTimes(1);
      expect(commit).toHaveBeenCalledTimes(1);
      expect(store.entries()).toEqual([['index', { revision: 19 }]]);
      const reopened = await openDevice(new Map(), { adapter: strictProxy<DataAdapter>({}), isSyncEnabled: false, local });
      expect(reopened.entries()).toEqual([['index', { revision: 19 }]]);
    });

    it('keeps one write in flight and merges the rest into one waiting batch', async () => {
      const { local, store } = await openOffline();
      const exclusive = vi.spyOn(local, 'exclusive');
      const first = store.set('A', 1);
      await noopAsync();
      const rest = [store.set('A', 2), store.set('B', 3), store.setMany([['A', 4], ['C', 5]]), store.delete('B')];
      await Promise.all([first, ...rest]);
      expect(exclusive).toHaveBeenCalledTimes(2);
      expect(store.entries()).toEqual([['A', 4], ['C', 5]]);
    });

    it('never moves a write ahead of another operation requested before it', async () => {
      const { local, store } = await openOffline();
      const exclusive = vi.spyOn(local, 'exclusive');
      const before = store.set('A', 1);
      const toggle = store.setSyncEnabled(false);
      const after = store.set('A', 2);
      await Promise.all([before, toggle, after]);
      expect(exclusive).toHaveBeenCalledTimes(3);
      expect(store.get('A')).toBe(2);
    });

    it('joins synchronize calls that wait for the lock', async () => {
      const { local, store } = await openOffline();
      const exclusive = vi.spyOn(local, 'exclusive');
      await Promise.all([store.synchronize(), store.synchronize(), store.synchronize()]);
      expect(exclusive).toHaveBeenCalledTimes(1);
      const write = store.set('A', 1);
      await Promise.all([write, store.synchronize(), store.synchronize()]);
      expect(exclusive).toHaveBeenCalledTimes(3);
      await Promise.all([store.synchronize(), store.set('B', 2), store.synchronize()]);
      expect(exclusive).toHaveBeenCalledTimes(6);
    });

    it('keeps every change of a set store, in order', async () => {
      const { store } = await openOffline('observed-remove-set');
      await Promise.all([store.set('x', true), store.delete('x'), store.set('y', true)]);
      expect(store.entries()).toEqual([['y', true]]);
    });

    it('rejects only the caller of an invalid write', async () => {
      const { store } = await openOffline('observed-remove-set');
      const valid = store.set('x', true);
      const invalid = store.set('y', 'not true');
      await expect(invalid).rejects.toThrow('Set additions use true as their value');
      await valid;
      expect(store.entries()).toEqual([['x', true]]);
    });

    it('rejects every caller of a failed batch, and the next write starts over', async () => {
      const { local, store } = await openOffline();
      vi.spyOn(local, 'commit').mockRejectedValueOnce(new Error('disk full'));
      const results = await Promise.allSettled([store.set('A', 1), store.set('B', 2)]);
      expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected']);
      await store.set('C', 3);
      expect(store.entries()).toEqual([['C', 3]]);
    });
  });
});
