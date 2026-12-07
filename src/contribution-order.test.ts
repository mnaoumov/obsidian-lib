/**
 * @file
 *
 * Tests for the contribution order helpers.
 */

import {
  afterEach,
  describe,
  expect,
  it
} from 'vitest';

import type { ContributionOrderKey } from './contribution-order.ts';

import {
  compareContributionOrderKeys,
  DEFAULT_CONTRIBUTION_ORDER,
  getSortedInsertionIndex,
  readContributionOrderKey,
  resolveContributionOrderKey
} from './contribution-order.ts';
import { ObsidianLibrary } from './library.ts';

afterEach(() => {
  ObsidianLibrary.resetToDefault();
});

describe('compareContributionOrderKeys', () => {
  it('should compare by order first, then by contributor id', () => {
    expect(compareContributionOrderKeys({ contributorId: 'b', order: -1 }, { contributorId: 'a', order: 0 })).toBeLessThan(0);
    expect(compareContributionOrderKeys({ contributorId: 'a', order: 1 }, { contributorId: 'b', order: 0 })).toBeGreaterThan(0);
    expect(compareContributionOrderKeys({ contributorId: 'a', order: 0 }, { contributorId: 'b', order: 0 })).toBe(-1);
    expect(compareContributionOrderKeys({ contributorId: 'b', order: 0 }, { contributorId: 'a', order: 0 })).toBe(1);
    expect(compareContributionOrderKeys({ contributorId: 'a', order: 0 }, { contributorId: 'a', order: 0 })).toBe(0);
  });
});

describe('readContributionOrderKey', () => {
  it('should read a key and refuse anything else', () => {
    expect(readContributionOrderKey({ contributorId: 'a', extra: true, order: 2 })).toEqual({ contributorId: 'a', order: 2 });
    expect(readContributionOrderKey(null)).toBeNull();
    expect(readContributionOrderKey('a')).toBeNull();
    expect(readContributionOrderKey({ contributorId: 'a' })).toBeNull();
    expect(readContributionOrderKey({ contributorId: 'a', order: NaN })).toBeNull();
    expect(readContributionOrderKey({ contributorId: 1, order: 0 })).toBeNull();
  });
});

describe('resolveContributionOrderKey', () => {
  it('should default to order 0 and the plugin id of this copy', () => {
    expect(resolveContributionOrderKey()).toEqual({ contributorId: '', order: DEFAULT_CONTRIBUTION_ORDER });
    ObsidianLibrary.init({ cssClassScope: 'my-plugin' });
    expect(resolveContributionOrderKey({ order: 3 })).toEqual({ contributorId: 'my-plugin', order: 3 });
    expect(resolveContributionOrderKey({ contributorId: 'other' })).toEqual({ contributorId: 'other', order: 0 });
  });
});

describe('getSortedInsertionIndex', () => {
  type Entry = null | string;

  function getKey(entry: Entry): ContributionOrderKey | null {
    return entry === null ? null : { contributorId: entry, order: 0 };
  }

  it('should go before the first keyed entry that comes after it', () => {
    expect(getSortedInsertionIndex<Entry>(['a', null, 'c'], { contributorId: 'b', order: 0 }, getKey)).toBe(2);
  });

  it('should go right after the last keyed entry when none comes after it', () => {
    expect(getSortedInsertionIndex<Entry>(['a', 'b', null], { contributorId: 'c', order: 0 }, getKey)).toBe(2);
  });

  it('should go after an entry it ties with', () => {
    expect(getSortedInsertionIndex<Entry>(['a', 'b'], { contributorId: 'a', order: 0 }, getKey)).toBe(1);
  });

  it('should go to the end, or the given index, when no entry is keyed', () => {
    expect(getSortedInsertionIndex<Entry>([null, null], { contributorId: 'a', order: 0 }, getKey)).toBe(2);
    expect(getSortedInsertionIndex<Entry>([null, null], { contributorId: 'a', order: 0 }, getKey, 0)).toBe(0);
  });
});
