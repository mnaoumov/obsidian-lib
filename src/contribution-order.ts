/**
 * @file
 *
 * An explicit order for the extension points several plugins contribute to, so the result never depends on the order
 * Obsidian happened to load those plugins in.
 *
 * Every plugin bundles its own copy of this library, and Obsidian loads plugins in the order of
 * `community-plugins.json`. An extension point that kept contributions in arrival order (a shared menu, the status bar,
 * the editor suggest list) therefore showed them in load order, which changes whenever a plugin is enabled again. A
 * contribution here carries an {@link ContributionOrderKey}: a number, lower first, and the contributor's id to break
 * ties. Compared as that pair, any set of contributions has exactly one order.
 *
 * The key is a wire format between copies of different versions, wherever it is stored: fields are only ever added. A
 * contribution an older copy made carries no key, and {@link getSortedInsertionIndex} leaves it where it is.
 */

import { ObsidianLibrary } from './library.ts';

/**
 * The order a contribution takes when it states none.
 */
export const DEFAULT_CONTRIBUTION_ORDER = 0;

/**
 * The resolved place of a contribution. Part of the wire format between copies of this library: fields are only ever
 * added.
 */
export interface ContributionOrderKey {
  /**
   * The contributor's id, which breaks ties.
   */
  readonly contributorId: string;

  /**
   * The contribution's place: lower comes first.
   */
  readonly order: number;
}

/**
 * Options for a contribution's place among the contributions of other plugins.
 */
export interface ContributionOrderOptions {
  /**
   * The contributor's id, which breaks ties between contributions with the same {@link order}. Defaults to the id of
   * the plugin this copy of the library was initialized for, or `''` before that.
   */
  readonly contributorId?: string | undefined;

  /**
   * The contribution's place: lower comes first. Defaults to {@link DEFAULT_CONTRIBUTION_ORDER}.
   */
  readonly order?: number | undefined;
}

/**
 * Options for {@link resolveContributionOrderKey}: the options of the contribution.
 */
export type ResolveContributionOrderKeyOptions = ContributionOrderOptions;

/**
 * Compares two contribution keys: by order, then by contributor id.
 *
 * @param a - The first key.
 * @param b - The second key.
 * @returns A negative number when `a` comes first, a positive one when `b` does, `0` when they tie.
 */
export function compareContributionOrderKeys(a: ContributionOrderKey, b: ContributionOrderKey): number {
  if (a.order !== b.order) {
    return a.order - b.order;
  }

  if (a.contributorId === b.contributorId) {
    return 0;
  }

  return a.contributorId < b.contributorId ? -1 : 1;
}

/**
 * Finds where a contribution goes in a list that other contributions, some keyed and some not, already share.
 *
 * It goes before the first keyed entry that comes after it; when there is none, right after the last keyed entry; and
 * when no entry is keyed, at `indexWhenNoneKeyed`. An entry without a key stays where it is, so contributions that never chose an
 * order keep the place they had.
 *
 * @typeParam T - The entry type.
 * @param entries - The entries already in the list.
 * @param key - The key of the contribution to insert.
 * @param getKey - Reads an entry's key, `null` for an entry without one.
 * @param indexWhenNoneKeyed - Where it goes when no entry is keyed. Defaults to the end.
 * @returns The index to insert at.
 */
export function getSortedInsertionIndex<T>(
  entries: readonly T[],
  key: ContributionOrderKey,
  getKey: (entry: T) => ContributionOrderKey | null,
  indexWhenNoneKeyed = entries.length
): number {
  let lastKeyedIndex = -1;
  for (const [index, entry] of entries.entries()) {
    const entryKey = getKey(entry);
    if (!entryKey) {
      continue;
    }

    if (compareContributionOrderKeys(key, entryKey) < 0) {
      return index;
    }

    lastKeyedIndex = index;
  }

  return lastKeyedIndex === -1 ? indexWhenNoneKeyed : lastKeyedIndex + 1;
}

/**
 * Reads a contribution key written by any copy of this library.
 *
 * @param value - The value that may be a key.
 * @returns The key, or `null` when the value is not one.
 */
export function readContributionOrderKey(value: unknown): ContributionOrderKey | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }

  const { contributorId, order } = value as Partial<Record<keyof ContributionOrderKey, unknown>>;
  return typeof order !== 'number' || Number.isNaN(order) || typeof contributorId !== 'string' ? null : { contributorId, order };
}

/**
 * Resolves the options of a contribution to its key, filling in the defaults.
 *
 * @param options - The options.
 * @returns The key.
 */
export function resolveContributionOrderKey(options?: ResolveContributionOrderKeyOptions): ContributionOrderKey {
  return {
    contributorId: options?.contributorId ?? ObsidianLibrary.cssClassScope,
    order: options?.order ?? DEFAULT_CONTRIBUTION_ORDER
  };
}
