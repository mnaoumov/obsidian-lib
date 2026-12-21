import {
  afterEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { DataStoreReplica } from './data-store-replica.ts';
import { cloneDataStoreValue } from './data-store-value-clone.ts';

interface KeyedList {
  readonly key: readonly number[];
}

describe('cloneDataStoreValue', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns primitives as they are', () => {
    for (const value of [null, undefined, true, 0, 'text']) {
      expect(cloneDataStoreValue(value)).toBe(value);
    }
  });

  it('copies nested plain objects and arrays without sharing any of them', () => {
    const value = { list: [1, { deep: ['x'] }], nested: { flag: false, text: 'a' } };
    const copy = cloneDataStoreValue(value);
    expect(copy).toEqual(value);
    expect(copy).not.toBe(value);
    expect(copy.list).not.toBe(value.list);
    expect(copy.list[1]).not.toBe(value.list[1]);
    expect(copy.nested).not.toBe(value.nested);
  });

  it('copies an object without a prototype', () => {
    const value: KeyedList = Object.assign(Object.create(null), { key: [1] });
    const copy = cloneDataStoreValue(value);
    expect(copy).toEqual({ key: [1] });
    expect(copy.key).not.toBe(value.key);
  });

  it('never calls a replaced structuredClone for JSON data', () => {
    const replaced = vi.spyOn(window, 'structuredClone');
    const replica = new DataStoreReplica('last-write-wins');
    replica.apply({ counter: 0, deleted: false, device: 'A', key: 'key', sequence: 1, time: 1, value: { nested: [1, 'a'] } });
    expect(replica.get('key')).toEqual({ nested: [1, 'a'] });
    expect(replica.entries()).toEqual([['key', { nested: [1, 'a'] }]]);
    expect(replica.export()).toHaveLength(1);
    expect(replica.operationsOf('key')).toHaveLength(1);
    expect(replaced).not.toHaveBeenCalled();
  });

  it('hands anything other than a plain object or array to structuredClone', () => {
    const date = new Date(1);
    const instance = new (class Point {
      public x = 1;
    })();
    const copy = cloneDataStoreValue({ date, instance });
    expect(Object.prototype.toString.call(copy.date)).toBe('[object Date]');
    expect(copy.date).not.toBe(date);
    expect(copy.date.getTime()).toBe(1);
    expect(copy.instance).toEqual({ x: 1 });
    expect(copy.instance).not.toBe(instance);
  });
});
