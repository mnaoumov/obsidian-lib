import {
  describe,
  expect,
  it
} from 'vitest';

import {
  DataStoreReplica,
  isDataStoreJsonValue,
  isDataStoreOperation
} from './data-store-replica.ts';

describe('DataStoreReplica', () => {
  it('rejects non-JSON, malformed clocks, invalid set tags and invalid register operations', () => {
    const cycle: Record<string, unknown> = {};
    cycle['self'] = cycle;
    for (const value of [undefined, Infinity, NaN, new Date(), new Map(), cycle, [undefined], { value: undefined }]) {
      expect(isDataStoreJsonValue(value)).toBe(false);
    }
    expect(isDataStoreJsonValue({ nested: [true, false, null, 'text', 1] })).toBe(true);
    expect(isDataStoreOperation(null)).toBe(false);
    const operation = { counter: 0, deleted: false, device: 'A', key: 'key', sequence: 1, time: 1, value: 1 };
    expect(isDataStoreOperation({ ...operation, tags: [1] })).toBe(false);
    expect(() => {
      new DataStoreReplica('minimum').apply({ ...operation, value: 'invalid' });
    }).toThrow('finite numbers');
    expect(() => {
      new DataStoreReplica('maximum').apply({ ...operation, deleted: true });
    }).toThrow('deletion');
    expect(() => {
      new DataStoreReplica('last-write-wins').apply({ ...operation, sequence: 0 });
    }).toThrow('Invalid');
    expect(() => {
      new DataStoreReplica('observed-remove-set').apply(operation);
    }).toThrow('true');
    expect(() => {
      new DataStoreReplica('observed-remove-set').apply({ ...operation, deleted: true, tags: ['bad'] });
    }).toThrow('tag');
    const set = new DataStoreReplica('observed-remove-set');
    set.apply({ ...operation, deleted: true });
    set.apply({ ...operation, deleted: false, sequence: 3, value: true });
    set.apply({ ...operation, deleted: false, sequence: 1, value: true });
    expect(set.entries()).toEqual([['key', true]]);
    expect(set.get('key')).toBe(true);
    expect(set.get('missing')).toBeUndefined();
  });
  it('converges despite reordered and duplicate concurrent register operations', () => {
    const first = new DataStoreReplica('last-write-wins');
    const second = new DataStoreReplica('last-write-wins');
    const operations = [
      { counter: 0, deleted: false, device: 'A', key: 'key', sequence: 1, time: 100, value: 'A' },
      { counter: 0, deleted: false, device: 'B', key: 'key', sequence: 1, time: 100, value: 'B' },
      { counter: 1, deleted: true, device: 'A', key: 'key', sequence: 2, time: 100, value: null }
    ];
    for (const operation of operations) {
      first.apply(operation);
    }
    for (const operation of [...operations].reverse()) {
      second.apply(operation);
      second.apply(operation);
    }
    expect(second.export()).toEqual(first.export());
    expect(second.entries()).toEqual([]);
    expect(second.get('key')).toBeUndefined();
    expect(second.get('missing')).toBeUndefined();
  });

  it('merges min and max registers in either order', () => {
    for (const [kind, expected] of [['minimum', 1], ['maximum', 8]] as const) {
      const replica = new DataStoreReplica(kind);
      for (const value of [3, 8, 1, 3]) {
        replica.apply({ counter: 0, deleted: false, device: 'A', key: 'key', sequence: value, time: value, value });
      }
      expect(replica.entries()).toEqual([['key', expected]]);
    }
  });

  it('keeps a payload with its winning numeric rank', () => {
    const replica = new DataStoreReplica('minimum');
    replica.apply({ counter: 0, deleted: false, device: 'A', key: 'attachment', sequence: 1, time: 1, value: { rank: 20, value: 'later.pdf' } });
    replica.apply({ counter: 0, deleted: false, device: 'B', key: 'attachment', sequence: 1, time: 1, value: { rank: 10, value: 'original.pdf' } });
    expect(replica.entries()).toEqual([['attachment', { rank: 10, value: 'original.pdf' }]]);
    expect(replica.get('attachment')).toEqual({ rank: 10, value: 'original.pdf' });
  });

  it('keeps concurrent unseen set additions and compacts repeated add/remove history', () => {
    const first = new DataStoreReplica('observed-remove-set');
    const second = new DataStoreReplica('observed-remove-set');
    const operations = [
      { counter: 0, deleted: false, device: 'A', key: 'item', sequence: 1, time: 1, value: true },
      { counter: 0, deleted: true, device: 'A', key: 'item', sequence: 2, tags: ['A:1'], time: 2, value: null },
      { counter: 0, deleted: false, device: 'B', key: 'item', sequence: 1, time: 1, value: true }
    ];
    for (const operation of operations) {
      first.apply(operation);
    }
    for (const operation of [...operations].reverse()) {
      second.apply(operation);
    }
    expect(first.entries()).toEqual([['item', true]]);
    expect(first.export()).toEqual(second.export());
    expect(first.observedTags('item')).toContain('B:1');
    for (let sequence = 3; sequence < 100; sequence += 2) {
      first.apply({ counter: 0, deleted: false, device: 'A', key: 'item', sequence, time: sequence, value: true });
      first.apply({ counter: 0, deleted: true, device: 'A', key: 'item', sequence: sequence + 1, tags: first.observedTags('item'), time: sequence + 1, value: null });
    }
    expect(first.entries()).toEqual([]);
    expect(first.export()).toHaveLength(1);
    const restored = new DataStoreReplica('observed-remove-set');
    for (const operation of [...first.export(), ...operations]) {
      restored.apply(operation);
    }
    expect(restored.entries()).toEqual([]);
    expect(restored.export()).toEqual(first.export());
  });

  it('moves its revision only on a change and names the changed keys since a revision', () => {
    const replica = new DataStoreReplica('last-write-wins', 5);
    const first = { counter: 0, deleted: false, device: 'A', key: 'b', sequence: 1, time: 1, value: 1 };
    expect(replica.revision).toBe(5);
    expect(replica.baseRevision).toBe(5);
    replica.apply(first);
    replica.apply({ ...first, key: 'a', sequence: 2 });
    expect(replica.revision).toBe(7);
    replica.apply(first);
    replica.apply({ ...first, sequence: 3, time: 0, value: 2 });
    expect(replica.revision).toBe(7);
    replica.apply({ ...first, deleted: true, sequence: 4, time: 2, value: null });
    expect(replica.revision).toBe(8);
    expect(replica.changedKeys(5)).toEqual(['a', 'b']);
    expect(replica.changedKeys(7)).toEqual(['b']);
    expect(replica.changedKeys(8)).toEqual([]);
    expect(replica.changedKeys(4)).toBeNull();
    expect(replica.operationsOf('b')).toEqual([{ ...first, deleted: true, sequence: 4, time: 2, value: null }]);
    expect(replica.operationsOf('missing')).toEqual([]);
  });

  it('keeps an adopted operation as it is, and an applied one as a copy', () => {
    const replica = new DataStoreReplica('last-write-wins');
    const operation = { counter: 0, deleted: false, device: 'A', key: 'key', sequence: 1, time: 1, value: { count: 1 } };
    replica.apply(operation);
    operation.value.count = 2;
    expect(replica.get('key')).toEqual({ count: 1 });
    replica.adopt({ ...operation, sequence: 2, time: 2 });
    operation.value.count = 3;
    expect(replica.get('key')).toEqual({ count: 3 });
    const revision = replica.revision;
    replica.adopt({ ...operation, sequence: 2, time: 2 });
    expect(replica.revision).toBe(revision);
  });

  it('moves a set revision only when an addition or removal changes', () => {
    const replica: DataStoreReplica = new DataStoreReplica('observed-remove-set');
    const addition = { counter: 0, deleted: false, device: 'A', key: 'member', sequence: 1, time: 1, value: true };
    replica.apply(addition);
    replica.apply(addition);
    expect(replica.revision).toBe(1);
    const removal = { ...addition, deleted: true, sequence: 2, tags: ['A:1'], time: 2, value: null };
    replica.apply(removal);
    replica.apply(removal);
    replica.apply({ ...removal, sequence: 3, time: 1 });
    expect(replica.revision).toBe(2);
    replica.apply({ ...removal, device: 'B', sequence: 1, tags: ['B:1'], time: 1 });
    expect(replica.revision).toBe(3);
    expect(replica.operationsOf('member')).toEqual([{ ...removal, tags: ['A:1', 'B:1'] }]);
    replica.apply({ ...removal, sequence: 3, time: 3 });
    expect(replica.revision).toBe(4);
    expect(replica.operationsOf('member')).toEqual([{ ...removal, sequence: 3, tags: ['A:1', 'B:1'], time: 3 }]);
    replica.apply({ ...addition, sequence: 4, time: 4 });
    expect(replica.operationsOf('member')).toEqual([{ ...addition, sequence: 4, time: 4 }, { ...removal, sequence: 3, tags: ['A:1', 'B:1'], time: 3 }]);
    expect(replica.get('member')).toBe(true);
    expect(() => {
      replica.validate({ ...addition, value: 1 });
    }).toThrow('true');
    expect(replica.revision).toBe(5);
  });
});
