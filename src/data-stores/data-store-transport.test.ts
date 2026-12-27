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

type AdapterMethodName = 'list' | 'mkdir' | 'read' | 'remove' | 'stat' | 'write';

interface JsonDocument {
  readonly payload: string;
}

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
// Paths the disk cannot look up, with the error it gives. Obsidian's `exists` answers `false` for them.
let lookupFailures: Map<string, string>;
let transport: DataStoreTransport;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(noop);
  files = new Map();
  folders = new Set();
  calls = [];
  timeouts = new Map();
  shouldFinishAfterTimeout = false;
  lookupFailures = new Map();
  transport = new DataStoreTransport({ adapter: createAdapter(), pluginId: 'test', storeId: 'store' });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('DataStoreTransport on a busy vault', () => {
  it.each<AdapterMethodName>(['stat', 'mkdir', 'write'])('should publish a document when %s times out once', async (methodName) => {
    timeouts.set(methodName, 1);
    await settle(transport.write(LOG_PATH, [1]));
    await expect(transport.read(LOG_PATH)).resolves.toEqual([1]);
  });

  it.each<AdapterMethodName>(['stat', 'list', 'read'])('should list and read when %s times out once', async (methodName) => {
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
    expect(calls).toEqual(['stat', 'read', 'read', 'read', 'read', 'read']);
    calls = [];
    await expect(settle(transport.list())).rejects.toThrow(FILE_SYSTEM_TIMEOUT_MESSAGE);
    expect(calls).toEqual(['stat', 'list', 'list', 'list', 'list', 'list']);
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

describe('DataStoreTransport on a path the disk cannot look up', () => {
  it('should not write an append-only or immutable document over it', async () => {
    await transport.write(LOG_PATH, [1, 2]);
    const stored = files.get(LOG_PATH);
    lookupFailures.set(LOG_PATH, 'EBUSY');
    calls = [];
    await expect(transport.writeAppendOnly(LOG_PATH, [1])).rejects.toThrow('EBUSY');
    await expect(transport.writeImmutable(LOG_PATH, [1])).rejects.toThrow('EBUSY');
    expect(calls).toEqual(['stat', 'stat']);
    expect(files.get(LOG_PATH)).toBe(stored);
  });

  it('should not copy history over it', async () => {
    await transport.write(LOG_PATH, [1]);
    const target = new DataStoreTransport({ adapter: createAdapter(), folder: 'Moved', pluginId: 'test', storeId: 'store' });
    const destination = `${target.root}/devices/one/log-1.md`;
    await target.write(destination, [1, 2]);
    const stored = files.get(destination);
    lookupFailures.set(destination, 'EBUSY');
    await expect(transport.copyHistoryTo(target)).rejects.toThrow('EBUSY');
    expect(files.get(destination)).toBe(stored);
  });

  it('should not list, read or remove it as a missing one', async () => {
    await transport.write(LOG_PATH, [1]);
    lookupFailures.set(LOG_PATH, 'EACCES').set(ROOT, 'EACCES');
    await expect(transport.list()).rejects.toThrow('EACCES');
    await expect(transport.read(LOG_PATH)).rejects.toThrow('EACCES');
    vi.spyOn(files, 'delete').mockReturnValue(false);
    await expect(transport.remove(LOG_PATH)).rejects.toThrow('EACCES');
  });
});

describe('DataStoreTransport.writeSnapshot', () => {
  const MAX_FILE_BYTES = 256;
  // `JSON.stringify` escapes both, so neither reaches a chunk as it is.
  const CONTROL_CHARACTER = String.fromCodePoint(1);
  const LONE_SURROGATE = String.fromCodePoint(0xD8_3D);

  function getChunks(format: 'json' | 'markdown'): string[] {
    const chunks: string[] = [];
    for (let index = 0;; index++) {
      const text = files.get(`${ROOT}/snapshot-${String(index)}.${format === 'json' ? 'json' : 'md'}`);
      if (text === undefined) {
        return chunks;
      }
      expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(MAX_FILE_BYTES);
      chunks.push(format === 'json' ? (JSON.parse(text) as JsonDocument).payload : JSON.parse(text.slice('```json\n'.length, -'\n```\n'.length)) as string);
    }
  }

  it.each(['json', 'markdown'] as const)('should fill every %s chunk up to the file limit, escapes included', async (format) => {
    // A manifest of many hashes would not fit the smallest limit, so the payload stays within three chunks.
    const text = `say "hi" \\ \n ${CONTROL_CHARACTER}`;
    const letters = 'é€😀'.repeat(30);
    const payload: unknown = { entries: [{ text }, undefined, letters, LONE_SURROGATE], format: 1, missing: undefined, nested: { list: [1, 2] } };
    const stored = JSON.stringify({ entries: [{ text }, null, letters, LONE_SURROGATE], format: 1, nested: { list: [1, 2] } });
    const bounded = new DataStoreTransport({ adapter: createAdapter(), format, maxFileBytes: MAX_FILE_BYTES, pluginId: 'test', storeId: 'store' });
    await bounded.writeSnapshot({ base: `${ROOT}/snapshot`, payload });
    const chunks = getChunks(format);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join('')).toBe(stored);
    for (const [index, chunk] of chunks.entries()) {
      // Encoding replaces half of a split pair, so the chunk would not come back.
      expect(new TextDecoder().decode(new TextEncoder().encode(chunk))).toBe(chunk);
      const [next] = chunks[index + 1] ?? '';
      expect(next === undefined || !bounded.fits(chunk + next)).toBe(true);
    }
  });

  it('should read back a payload with no array, an empty one, and one that serializes itself', async () => {
    const payloads: [unknown, unknown][] = [[{ a: 1 }, { a: 1 }], [{}, {}], [{ b: [] }, { b: [] }], [{ toJSON: (): string => 'own' }, 'own']];
    for (const [index, [payload, expected]] of payloads.entries()) {
      const base = `${ROOT}/snapshot-${String(index)}`;
      await transport.writeSnapshot({ base, payload });
      await expect(transport.readSnapshot(`${base}.md`)).resolves.toEqual(expected);
    }
  });

  it('should write nothing when the payload passes the snapshot limit', async () => {
    const bounded = new DataStoreTransport({ adapter: createAdapter(), maxFileBytes: MAX_FILE_BYTES, maxSnapshotBytes: 1000, pluginId: 'test', storeId: 'store' });
    await expect(bounded.writeSnapshot({ base: `${ROOT}/snapshot`, payload: { entries: ['x'.repeat(1000)] } })).rejects.toThrow('decoded byte limit');
    expect(files.size).toBe(0);
  });

  describe('past the snapshot limit', () => {
    const LIMIT = 1000;
    const BASE = `${ROOT}/snapshot`;
    const VECTOR = [['one', 3]] as const;
    let bounded: DataStoreTransport;

    interface SplitManifest {
      readonly chunkCounts: number[];
      readonly format: number;
      readonly hashes: string[];
    }

    beforeEach(() => {
      bounded = new DataStoreTransport({ adapter: createAdapter(), maxFileBytes: LIMIT, maxSnapshotBytes: LIMIT, pluginId: 'test', storeId: 'store' });
    });

    async function readParts(): Promise<string[]> {
      const manifest = await bounded.read(`${BASE}.md`) as SplitManifest;
      // An older copy reads only format 1, and waits for the delivery of anything else.
      expect(manifest.format).toBe(2);
      const parts: string[] = [];
      let index = 0;
      for (const chunkCount of manifest.chunkCounts) {
        let part = '';
        for (let chunk = 0; chunk < chunkCount; chunk++) {
          part += await bounded.read(`${BASE}-${String(index++)}.md`) as string;
        }
        parts.push(part);
      }
      return parts;
    }

    it('should split the payload into parts that each stay within it', async () => {
      const payload = {
        counter: 1,
        empty: [],
        entries: Array.from({ length: 30 }, (_, index) => `"é😀" ${String(index)}`.repeat(5)),
        note: 'x'.repeat(600),
        other: 'y'.repeat(600),
        vector: VECTOR
      };
      await bounded.writeSnapshot({ base: BASE, payload, vector: VECTOR });
      const parts = await readParts();
      expect(parts.length).toBeGreaterThan(3);
      for (const part of parts) {
        expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(LIMIT);
        expect(Object.keys(JSON.parse(part) as object)).not.toHaveLength(0);
      }
      await expect(bounded.readSnapshot(`${BASE}.md`)).resolves.toEqual(payload);
      await expect(bounded.readSnapshotVector(`${BASE}.md`)).resolves.toEqual(VECTOR);
    });

    it('should give an element that nearly fills the limit a part of its own', async () => {
      const payload = { entries: ['a', 'b'.repeat(LIMIT - 20), 'c'] };
      await bounded.writeSnapshot({ base: BASE, payload });
      const parts = await readParts();
      expect(parts).toEqual(payload.entries.map((entry) => JSON.stringify({ entries: [entry] })));
      await expect(bounded.readSnapshot(`${BASE}.md`)).resolves.toEqual(payload);
    });

    it('should answer nothing until every part is delivered', async () => {
      await bounded.writeSnapshot({ base: BASE, payload: { entries: ['a'.repeat(900), 'b'.repeat(900)] } });
      files.delete(`${BASE}-1.md`);
      await expect(bounded.readSnapshot(`${BASE}.md`)).resolves.toBeUndefined();
    });

    it('should take a manifest with an unknown layout for an incomplete one', async () => {
      const manifestPath = `${BASE}.md`;
      await bounded.writeSnapshot({ base: BASE, payload: { entries: ['a'.repeat(900), 'b'.repeat(900)] } });
      const manifest = await bounded.read(`${BASE}.md`) as SplitManifest;
      for (const change of [{ chunkCounts: undefined }, { chunkCounts: [1] }, { chunkCounts: [2, 0] }, { chunkCounts: ['1', '1'] }, { format: 3 }, { hashes: [] }, { hashes: [1, 2] }]) {
        await bounded.write(`${BASE}.md`, { ...manifest, ...change });
        await expect(bounded.readSnapshot(manifestPath)).resolves.toBeUndefined();
      }
      await bounded.write(manifestPath, { ...manifest, format: 3, vector: VECTOR });
      await expect(bounded.readSnapshotVector(manifestPath)).resolves.toBeUndefined();
    });

    it('should refuse a part that is not an object', async () => {
      await bounded.writeSnapshot({ base: BASE, payload: 1 });
      const { hashes: [hash] } = await bounded.read(`${BASE}.md`) as SplitManifest;
      await bounded.write(`${BASE}-1.md`, '1');
      await bounded.write(`${BASE}.md`, { chunkCounts: [1, 1], format: 2, hashes: [hash, hash] });
      await expect(bounded.readSnapshot(`${BASE}.md`)).rejects.toThrow('Invalid data-store snapshot part');
    });
  });
});

function createAdapter(): DataAdapter {
  return strictProxy<DataAdapter>({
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
    stat: (path) =>
      run('stat', () => {
        const code = lookupFailures.get(path);
        if (code !== undefined) {
          throw new Error(code);
        }
        return files.has(path) || folders.has(path) ? { ctime: 0, mtime: 0, size: 0, type: folders.has(path) ? 'folder' : 'file' } : null;
      }),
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
