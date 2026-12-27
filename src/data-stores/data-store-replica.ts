/**
 * @file
 *
 * Merge-safe registers and observed-remove sets used by shared data stores.
 */

import type { JsonValue } from 'type-fest';

import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';

import { cloneDataStoreValue } from './data-store-value-clone.ts';
import { forEachInTimeSlices } from './time-slices.ts';

/**
 * A store fixes its merge rule for its entire lifetime and schema version.
 */
export type DataStoreMergeKind = 'last-write-wins' | 'maximum' | 'minimum' | 'observed-remove-set';

/**
 * A version-one journal operation. These fields form a published wire format.
 */
export interface DataStoreOperation {
  /**
   * Logical counter within the wall-clock millisecond.
   */
  readonly counter: number;
  /**
   * Whether this is a removal.
   */
  readonly deleted: boolean;
  /**
   * Unique writer incarnation, stored locally rather than in plugin settings.
   */
  readonly device: string;
  /**
   * Record key, or set member.
   */
  readonly key: string;
  /**
   * Strictly increasing writer sequence, starting at one.
   */
  readonly sequence: number;
  /**
   * Observed addition tags removed by a set operation.
   */
  readonly tags?: readonly string[];
  /**
   * Hybrid logical clock wall time.
   */
  readonly time: number;
  /**
   * JSON-compatible value; set members use `true`.
   */
  readonly value: unknown;
}

/**
 * In-memory CRDT state. Exported operations can be joined in any order, repeatedly.
 *
 * Every join that changes the stored state of a key moves {@link DataStoreReplica.revision} on, and
 * {@link DataStoreReplica.changedKeys} names the keys changed since an earlier revision, so a reader can skip an
 * unchanged replica without reading or cloning its records.
 */
export class DataStoreReplica {
  /**
   * The revision this replica started at. Nothing earlier is known, so {@link DataStoreReplica.changedKeys} cannot
   * answer for it.
   *
   * @returns The starting revision.
   */
  public get baseRevision(): number {
    return this._baseRevision;
  }

  /**
   * A number that grows whenever a join changes the stored state of some key, and never otherwise.
   *
   * @returns The current revision.
   */
  public get revision(): number {
    return this._revision;
  }

  private readonly _baseRevision: number;
  private _revision: number;
  private readonly additions = new Map<string, Map<string, DataStoreOperation>>();
  private readonly changedRevisions = new Map<string, number>();
  private readonly registers = new Map<string, DataStoreOperation>();
  private readonly removals = new Map<string, DataStoreOperation>();

  /**
   * Creates an empty replica.
   *
   * @param kind - Immutable merge rule for the store.
   * @param baseRevision - The revision to start at; a replacement replica starts past the one it replaces.
   */
  public constructor(protected readonly kind: DataStoreMergeKind, baseRevision = 0) {
    this._baseRevision = baseRevision;
    this._revision = baseRevision;
  }

  /**
   * Joins an operation the caller gives up, without checking or copying it. The replica may keep the object itself, so
   * use it only for an operation {@link DataStoreReplica.validate} accepted and nobody else holds, such as one fresh
   * from `JSON.parse` or IndexedDB. {@link DataStoreReplica.apply} is the safe form.
   *
   * @param operation - A validated operation, never touched by the caller again.
   */
  public adopt(operation: DataStoreOperation): void {
    if (this.kind === 'observed-remove-set') {
      this.applySet(operation);
      return;
    }
    const previous = this.registers.get(operation.key);
    if (previous && !this.wins(operation, previous)) {
      return;
    }
    this.registers.set(operation.key, operation);
    this.markChanged(operation.key);
  }

  /**
   * Validates and joins one journal or snapshot operation.
   *
   * @param value - Untrusted parsed operation.
   */
  public apply(value: unknown): void {
    this.validate(value);
    this.adopt(cloneDataStoreValue(value));
  }

  /**
   * Names the keys whose stored state changed after a revision, deleted keys included.
   *
   * @param sinceRevision - A revision read earlier from {@link DataStoreReplica.revision}.
   * @returns The keys in sorted order, or `null` when the revision is older than this replica, so every key must be
   *   read again.
   */
  public changedKeys(sinceRevision: number): null | string[] {
    if (sinceRevision < this._baseRevision) {
      return null;
    }
    if (sinceRevision >= this._revision) {
      return [];
    }
    const keys: string[] = [];
    for (const [key, revision] of this.changedRevisions) {
      if (revision > sinceRevision) {
        keys.push(key);
      }
    }
    return keys.sort();
  }

  /**
   * Reads visible records, detached from internal state.
   *
   * @returns Pairs in deterministic key order.
   */
  public entries(): [string, unknown][] {
    if (this.kind === 'observed-remove-set') {
      const keys = new Set(this.activeAdditions().map((operation) => operation.key));
      return [...keys].sort().map((key) => [key, true]);
    }
    return this.visibleRegisters().map((operation) => [operation.key, cloneDataStoreValue(operation.value)]);
  }

  /**
   * Reads what {@link DataStoreReplica.entries} reads, copying the values in time slices.
   *
   * @returns The pairs as they were when this was called, whatever is joined meanwhile.
   */
  public async entriesInTimeSlices(): Promise<[string, unknown][]> {
    if (this.kind === 'observed-remove-set') {
      // Members carry no value to copy.
      return this.entries();
    }
    const entries: [string, unknown][] = [];
    await forEachInTimeSlices(this.visibleRegisters(), (operation) => {
      entries.push([operation.key, cloneDataStoreValue(operation.value)]);
    });
    return entries;
  }

  /**
   * Exports mergeable state, retaining tombstones for late or retired replicas.
   *
   * @returns Deterministically ordered operations sufficient to reconstruct this state.
   */
  public export(): DataStoreOperation[] {
    return this.heldOperations()
      .sort((first, second) => tag(first).localeCompare(tag(second))).map((operation) => cloneDataStoreValue(operation));
  }

  /**
   * Reads a register or set membership without enumerating register keys.
   *
   * @param key - Record key or set member.
   * @returns A detached value, or `undefined` when absent or deleted.
   */
  public get(key: string): unknown {
    if (this.kind === 'observed-remove-set') {
      return this.activeAdditionsOf(key).length > 0 || undefined;
    }
    const operation = this.registers.get(key);
    return operation && !operation.deleted ? cloneDataStoreValue(operation.value) : undefined;
  }

  /**
   * Lists what {@link DataStoreReplica.export} exports, in no particular order and without copying anything, so a large
   * store can be written out in slices. A later join replaces an operation and never changes one, so the list stays the
   * state of this moment.
   *
   * @returns The operations the replica itself holds. Only read them.
   */
  public heldOperations(): DataStoreOperation[] {
    return [...this.registers.values(), ...this.activeAdditions(), ...this.removals.values()];
  }

  /**
   * Finds additions observed for a set member, for an observed removal.
   *
   * @param key - Set member.
   * @returns Addition identities. Concurrent unseen additions survive removal.
   */
  public observedTags(key: string): string[] {
    return [...(this.additions.get(key)?.values() ?? [])].map((operation) => tag(operation)).sort();
  }

  /**
   * Exports the operations of one key only: what {@link DataStoreReplica.export} holds for it.
   *
   * @param key - Record key or set member.
   * @returns Detached operations, empty when the key was never written.
   */
  public operationsOf(key: string): DataStoreOperation[] {
    const operations = this.kind === 'observed-remove-set'
      ? [...this.activeAdditionsOf(key), ...[this.removals.get(key)].filter((operation) => operation !== undefined)]
      : [this.registers.get(key)].filter((operation) => operation !== undefined);
    return operations.map((operation) => cloneDataStoreValue(operation));
  }

  /**
   * Checks that {@link DataStoreReplica.apply} would accept an operation, without joining it.
   *
   * @param value - Untrusted parsed operation.
   */
  public validate(value: unknown): asserts value is DataStoreOperation {
    if (!isDataStoreOperation(value)) {
      throw new Error('Invalid data-store operation');
    }
    if (this.kind === 'observed-remove-set') {
      if (!value.deleted && value.value !== true) {
        throw new Error('Set additions use true as their value');
      }
      return;
    }
    if (this.kind !== 'last-write-wins' && (value.deleted || rankOf(value.value) === null)) {
      throw new Error('Min/max stores accept finite numbers or ranked JSON values and do not support deletion');
    }
  }

  private activeAdditions(): DataStoreOperation[] {
    return [...this.additions.keys()].flatMap((key) => this.activeAdditionsOf(key));
  }

  private activeAdditionsOf(key: string): DataStoreOperation[] {
    const removed = tagVector(this.removals.get(key)?.tags ?? []);
    return [...(this.additions.get(key)?.values() ?? [])].filter((operation) => operation.sequence > (removed.get(operation.device) ?? 0));
  }

  private applySet(operation: DataStoreOperation): void {
    if (operation.deleted) {
      const previous = this.removals.get(operation.key);
      const vector = tagVector([...(previous?.tags ?? []), ...(operation.tags ?? [])]);
      const winner = previous && this.wins(previous, operation) ? previous : operation;
      const tags = [...vector].sort(([first], [second]) => first.localeCompare(second)).map(([device, sequence]) => `${device}:${String(sequence)}`);
      // A stored removal always carries its merged tags.
      if (previous && tag(winner) === tag(previous) && tags.join('\n') === ensureNonNullable(previous.tags).join('\n')) {
        return;
      }
      this.removals.set(operation.key, { ...winner, tags });
      this.markChanged(operation.key);
      return;
    }
    let additions = this.additions.get(operation.key);
    if (!additions) {
      additions = new Map();
      this.additions.set(operation.key, additions);
    }
    const previous = additions.get(operation.device);
    if (previous && operation.sequence <= previous.sequence) {
      return;
    }
    additions.set(operation.device, operation);
    this.markChanged(operation.key);
  }

  private markChanged(key: string): void {
    this._revision++;
    // Re-inserting keeps the map in revision order, which nothing relies on, but keeps it from holding stale order.
    this.changedRevisions.delete(key);
    this.changedRevisions.set(key, this._revision);
  }

  private visibleRegisters(): DataStoreOperation[] {
    return [...this.registers.values()].filter((operation) => !operation.deleted)
      .sort((first, second) => first.key.localeCompare(second.key));
  }

  private wins(next: DataStoreOperation, previous: DataStoreOperation): boolean {
    const nextRank = rankOf(next.value);
    const previousRank = rankOf(previous.value);
    // `apply` admits only ranked values into a minimum or maximum store, so both ranks exist there.
    if (this.kind === 'minimum' && nextRank !== previousRank) {
      return ensureNonNullable(nextRank) < ensureNonNullable(previousRank);
    }
    return this.kind === 'maximum' && nextRank !== previousRank ? ensureNonNullable(nextRank) > ensureNonNullable(previousRank) : next.time > previous.time || (next.time === previous.time && (next.counter > previous.counter
      || (next.counter === previous.counter && next.device > previous.device)));
  }
}

/**
 * Checks that a value survives JSON transport without changing its meaning.
 *
 * @param value - Candidate data-store value.
 * @returns Whether it is finite, acyclic JSON data.
 */
export function isDataStoreJsonValue(value: unknown): value is JsonValue {
  return isJsonValue(value, new Set());
}

/**
 * Checks the version-one operation wire shape.
 *
 * @param value - Parsed JSON.
 * @returns Whether the operation has valid identity and clock fields.
 */
export function isDataStoreOperation(value: unknown): value is DataStoreOperation {
  return typeof value === 'object' && value !== null && 'key' in value && typeof value.key === 'string'
    && 'device' in value && typeof value.device === 'string' && /^[\w-]+$/.test(value.device)
    && 'sequence' in value && isPositiveInteger(value.sequence)
    && 'time' in value && isNonNegativeInteger(value.time)
    && 'counter' in value && isNonNegativeInteger(value.counter)
    && 'deleted' in value && typeof value.deleted === 'boolean' && 'value' in value && isDataStoreJsonValue(value.value)
    && (!('tags' in value) || (Array.isArray(value.tags) && value.tags.every((item: unknown) => typeof item === 'string')));
}

function isJsonValue(value: unknown, ancestors: Set<object>): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return true;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }
  if (typeof value !== 'object' || ancestors.has(value)) {
    return false;
  }
  if (!Array.isArray(value) && Object.prototype.toString.call(value) !== '[object Object]') {
    return false;
  }
  ancestors.add(value);
  const values: unknown[] = Array.isArray(value) ? [...value] : Object.values(value);
  const isValid = values.every((child) => isJsonValue(child, ancestors));
  ancestors.delete(value);
  return isValid;
}

function isNonNegativeInteger(value: unknown): boolean {
  return Number.isSafeInteger(value) && Number(value) >= 0;
}

function isPositiveInteger(value: unknown): boolean {
  return Number.isSafeInteger(value) && Number(value) > 0;
}

function rankOf(value: unknown): null | number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return typeof value === 'object' && value !== null && 'rank' in value && 'value' in value
      && typeof value.rank === 'number' && Number.isFinite(value.rank)
    ? value.rank
    : null;
}

function tag(operation: DataStoreOperation): string {
  return `${operation.device}:${String(operation.sequence)}`;
}

function tagVector(tags: readonly string[]): Map<string, number> {
  const vector = new Map<string, number>();
  for (const value of tags) {
    const separator = value.lastIndexOf(':');
    const device = value.slice(0, separator);
    const sequence = Number(value.slice(separator + 1));
    if (!device || !Number.isSafeInteger(sequence) || sequence <= 0) {
      throw new Error('Invalid observed-remove tag');
    }
    vector.set(device, Math.max(sequence, vector.get(device) ?? 0));
  }
  return vector;
}
