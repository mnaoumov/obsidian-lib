/**
 * @file
 *
 * Mergeable plugin data, transported as single-writer journal segments and chunked snapshots.
 */

import type { DataAdapter } from 'obsidian';
import type { JsonValue } from 'type-fest';

import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';

import type { DataStoreLocation } from './data-store-locations.ts';
import type {
  DataStoreMergeKind,
  DataStoreOperation
} from './data-store-replica.ts';
import type { DataStoreDocumentStamp } from './data-store-transport.ts';
import type { LocalDataStore } from './local-data-store.ts';

import { DataStoreLocations } from './data-store-locations.ts';
import {
  DataStoreReplica,
  isDataStoreOperation
} from './data-store-replica.ts';
import { DataStoreTransport } from './data-store-transport.ts';
import { cloneDataStoreValue } from './data-store-value-clone.ts';
import { forEachInTimeSlices } from './time-slices.ts';

const DEFAULT_ACTIVE_DEVICE_MILLISECONDS = 2_592_000_000;

/**
 * A segment this large is sealed: the next batch opens a new file, so each rewrite of the open one stays small.
 */
const OPEN_SEGMENT_BYTES = 65_536;

/**
 * An unchanged acknowledgement is still rewritten this often, so other devices keep seeing this one as active.
 */
const ACKNOWLEDGEMENT_REFRESH_MILLISECONDS = 86_400_000;
const ACKNOWLEDGEMENT_REFRESHES_PER_RETIREMENT = 4;

const OWNER_PATH_INDEX = -2;

const VECTOR_ENTRY_LENGTH = 2;
const DEVICE_PATH_PARTS = 2;
const DEVICE_ID_REG_EXP = /^[\w-]+$/;
const RECORD_PREFIX = 'shared-record-v1:';
const CHECKPOINT_KEY = 'shared-checkpoint-v1';

/**
 * Parameters for opening a shared store.
 */
export interface SharedDataStoreOpenParams {
  /**
   * Device retirement interval, measured from its last acknowledgement.
   *
   * @default `2592000000`
   */
  readonly activeDeviceMilliseconds?: number;
  /**
   * Vault adapter.
   */
  readonly adapter: DataAdapter;
  /**
   * Vault-relative folder. Hidden segments are allowed; callers must arrange their synchronization.
   *
   * @default `'Plugin data'`
   */
  readonly folder?: string;
  /**
   * New document encoding at the permanent discovery anchor.
   *
   * @default `'markdown'`
   */
  readonly format?: 'json' | 'markdown';
  /**
   * Enables vault transport. Disabled stores make no adapter calls, including during compaction.
   *
   * @default `true`
   */
  readonly isSyncEnabled?: boolean;
  /**
   * Immutable merge rule; changing it requires a new store id.
   */
  readonly kind: DataStoreMergeKind;
  /**
   * Dedicated local store scoped to THIS vault, plugin and shared-store schema. The caller owns its connection.
   */
  readonly local: LocalDataStore;
  /**
   * Maximum UTF-8 bytes per file, wrapper included.
   *
   * @default `1000000`
   */
  readonly maxFileBytes?: number;
  /**
   * Maximum UTF-8 bytes of snapshot JSON parsed in one piece. A larger snapshot is published in several parts, each
   * within it, which an older library copy cannot read and leaves pending.
   *
   * @default `64000000`
   */
  readonly maxSnapshotBytes?: number;
  /**
   * Plugin manifest id.
   */
  readonly pluginId: string;
  /**
   * Store id including the consumer's schema version.
   */
  readonly storeId: string;
}

interface Change {
  readonly deleted: boolean;
  readonly key: string;
  readonly value: JsonValue;
}

interface Checkpoint {
  /**
   * Set in the local copy only: a fresh id per commit, so a connection can tell whether another one wrote since.
   */
  readonly commitId?: string;
  readonly counter: number;
  readonly format: 1;
  readonly kind: DataStoreMergeKind;
  readonly operations: DataStoreOperation[];
  readonly time: number;
  readonly vector: VersionVector;
}

interface JournalSegment extends JournalSegmentFile {
  readonly added: DataStoreOperation[];
  /**
   * Encoded size of the document holding both the published and the added operations.
   */
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Grows with `added`, so that adding an operation never measures the whole segment again.
  bytes: number;
}

interface JournalSegmentFile {
  readonly operations: readonly DataStoreOperation[];
  readonly path: string;
}

/**
 * Writes waiting for the lock, merged into one batch while no other locked operation was requested after them.
 */
interface PendingChanges {
  readonly changes: Change[];
  /**
   * The index in {@link PendingChanges.changes} of each key, kept for a last-write-wins store only.
   */
  readonly indexes: Map<string, number>;
  readonly lockRequest: number;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Assigned once, right after the record is published, because a lock may run its callback before `locked` returns.
  promise: Promise<void>;
}

/**
 * A locked operation not started yet, which a later call of the same kind may join.
 */
interface PendingOperation {
  readonly lockRequest: number;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Assigned once, right after the record is published, because a lock may run its callback before `locked` returns.
  promise: Promise<void>;
}

interface ReadSegment extends JournalSegmentFile {
  readonly stamp: DataStoreDocumentStamp | null;
}

type VersionVector = [string, number][];

/**
 * A device-local query replica backed by vault files. Call `synchronize` after transport changes or periodically.
 * No timer or event handler outlives the consumer: the consumer schedules synchronization and owns unloading.
 */
export class SharedDataStore {
  /**
   * A number that grows whenever the local query replica changes, and never otherwise. Compare it with an earlier
   * reading before calling {@link SharedDataStore.entries}, and pass that reading to
   * {@link SharedDataStore.changedKeys} to read only what changed.
   *
   * @returns The current revision.
   */
  public get revision(): number {
    return this.replica.revision;
  }

  /**
  Configured and remembered reader roots, including retained migration sources while disabled.
   *
   * @returns Unique roots suitable for metadata exclusion without adapter access.
   */
  public get transportRoots(): string[] {
    return [...new Set([...this.knownTransportRoots, ...this.locations.transports.map((transport) => transport.root)])];
  }

  private readonly activeDeviceMilliseconds: number;
  /**
   * The id of the last local commit this instance made, or read with a replica equal to it. While the stored
   * checkpoint still carries it, no other connection has written, so the replica need not be read again.
   */
  private commitId: null | string = null;
  private counter = 0;
  private hasUnpublishedChanges = false;
  private isLoaded = false;
  private isSyncEnabled: boolean;
  private readonly knownTransportRoots = new Set<string>();
  private readonly locations: DataStoreLocations;
  /**
   * How many locked operations this instance requested, so a pending one knows whether another was queued behind it.
   */
  private lockRequestCount = 0;
  /**
   * Snapshot manifests whose complete content is in the committed local replica. A manifest is immutable once
   * complete, so reading it again would change nothing.
   */
  private readonly mergedManifests = new Set<string>();
  /**
   * The stamp of every journal segment whose operations are all in the replica, by path. While a segment still has that
   * stamp, reading it again would change nothing. A segment that was incomplete, or that a sequence gap holds back, is
   * never here. Any failure under the lock empties it, so an entry never outlives a merge that was not committed.
   */
  private readonly mergedSegments = new Map<string, DataStoreDocumentStamp>();
  /**
   * This device's newest segment of each transport root, the only one a write may extend. The operations of the older
   * ones are not kept.
   */
  private readonly newestOwnSegments = new Map<string, JournalSegmentFile>();
  /**
   * The writes waiting for the lock. A burst of writes holds one batch, never one payload per call.
   */
  private pendingChanges: null | PendingChanges = null;
  private readonly pendingManifests = new Set<string>();
  private pendingSynchronize: null | PendingOperation = null;
  /**
   * The local record keys of each set member, so a persisted addition that stopped being active is removed.
   */
  private readonly persistedIdentities = new Map<string, Set<string>>();
  private persistedRevision = 0;
  private replica: DataStoreReplica;
  private time = 0;

  private readonly vector = new Map<string, number>();

  private get transport(): DataStoreTransport {
    return ensureNonNullable(this.locations.transports.at(-1));
  }

  private constructor(protected readonly params: SharedDataStoreOpenParams, protected readonly device: string) {
    this.locations = new DataStoreLocations(params);
    this.isSyncEnabled = params.isSyncEnabled ?? true;
    this.replica = new DataStoreReplica(params.kind);
    this.activeDeviceMilliseconds = params.activeDeviceMilliseconds ?? DEFAULT_ACTIVE_DEVICE_MILLISECONDS;
    if (!Number.isFinite(this.activeDeviceMilliseconds) || this.activeDeviceMilliseconds <= 0) {
      throw new Error('Device retirement interval must be positive');
    }
  }

  /**
   * Opens and synchronizes a store, restoring its device identity exclusively from IndexedDB.
   *
   * @param params - Persistence, transport and merge policy.
   * @returns A synchronized query replica.
   */
  public static async open(params: SharedDataStoreOpenParams): Promise<SharedDataStore> {
    // eslint-disable-next-line obsidian-dev-toolkit/prefer-active-window -- realm-independent, and the main window outlives every popout
    const device = await params.local.getOrCreate('shared-device-v1', window.crypto.randomUUID());
    if (typeof device !== 'string' || !DEVICE_ID_REG_EXP.test(device)) {
      throw new Error('Invalid local data-store identity');
    }
    const store = new SharedDataStore(params, device);
    await store.synchronize();
    return store;
  }

  /**
   * Names the keys whose value changed in the local query replica after an earlier {@link SharedDataStore.revision}.
   *
   * @param sinceRevision - A revision read earlier.
   * @returns The keys in sorted order, deleted keys included, or `null` when the replica was rebuilt since that revision,
   *   so every key must be read again through {@link SharedDataStore.entries}.
   */
  public changedKeys(sinceRevision: number): null | string[] {
    return this.replica.changedKeys(sinceRevision);
  }

  /**
   * Publishes a complete chunked snapshot and trims only this device's acknowledged journal segments.
   * Retired devices rejoin by merging snapshots; tombstones remain in snapshots to prevent resurrection.
   *
   * @returns A promise that resolves when compaction finishes.
   */
  public async compact(): Promise<void> {
    await this.locked(async () => {
      await this.loadLocal();
      await this.mergeFiles();
      await this.persist();
      if (!this.isSyncEnabled) {
        return;
      }
      const files = await this.transport.list();
      await this.publishSnapshot();
      const acknowledgements = await this.acknowledgements(files);
      for (const path of files) {
        if (!path.startsWith(`${this.deviceRoot()}/log-`)) {
          continue;
        }
        const operations = await this.transport.read(path);
        if (!Array.isArray(operations) || !operations.every(isDataStoreOperation)) {
          continue;
        }
        const last = Math.max(...operations.map((operation) => operation.sequence));
        if (acknowledgements.every((vector) => (vector.get(this.device) ?? 0) >= last)) {
          await this.transport.remove(path);
        }
      }
      // The complete new snapshot covers every earlier snapshot from this writer.
      for (const path of files) {
        if (path.startsWith(`${this.deviceRoot()}/snapshot-`)) {
          await this.transport.remove(path);
        }
      }
    });
  }

  /**
   * Recognizes transport files, roots, and ancestor folder operations for consumer event filters.
   *
   * @param path - Vault-relative file or folder path.
   * @returns Whether the path intersects an active or retained transport root.
   */
  public containsTransportPath(path: string): boolean {
    return this.transportRoots.some((root) => path === root || path.startsWith(`${root}/`) || root.startsWith(`${path}/`));
  }

  /**
   * Deletes a register or removes the currently observed additions of a set member.
   *
   * @param key - Record key or set member. Min/max registers deliberately cannot be deleted.
   * @returns A promise that resolves after journal publication and local commit.
   */
  public delete(key: string): Promise<void> {
    return this.change([{ deleted: true, key, value: null }]);
  }

  /**
   * Reads the current local query replica.
   *
   * @returns Detached key/value pairs in deterministic order.
   */
  public entries(): [string, unknown][] {
    return this.replica.entries();
  }

  /**
   * Reads what {@link SharedDataStore.entries} reads without holding the main thread for a large store: the values are
   * copied in slices of about 10 ms, with other tasks running between them.
   *
   * Read {@link SharedDataStore.revision} before the call, not after it, to follow later changes with
   * {@link SharedDataStore.changedKeys}.
   *
   * @returns The pairs as they were when this was called, in the same order.
   */
  public async entriesInTimeSlices(): Promise<[string, unknown][]> {
    return await this.replica.entriesInTimeSlices();
  }

  /**
   * Reads a register or set membership from the current local query replica.
   *
   * @param key - Record key or set member.
   * @returns A detached value, or `undefined` when absent or deleted.
   */
  public get(key: string): unknown {
    return this.replica.get(key);
  }

  /**
   * Relocates only this plugin/store subtree; keep opening with the original anchor parameters.
   *
   * @param location - New folder and document format.
   * @returns A promise that resolves after history has been copied and verified.
   */
  public async relocate(location: DataStoreLocation): Promise<void> {
    await this.locked(async () => {
      await this.loadLocal();
      if (!this.isSyncEnabled) {
        throw new Error('Enable data-store synchronization before relocation');
      }
      await this.locations.relocate(location);
      await this.mergeFiles();
      this.hasUnpublishedChanges = true;
      await this.persist();
    });
  }

  /**
   * Writes one register value, or adds a member to an observed-remove set.
   *
   * @param key - Record key or set member.
   * @param value - JSON-compatible value (use `true` for a set).
   * @returns A promise that resolves after journal publication and local commit.
   */
  public set(key: string, value: JsonValue): Promise<void> {
    return this.setMany([[key, value]]);
  }

  /**
   * Publishes a batch of register writes, appended to this device's open journal segment and split into bounded ones.
   * Segments are individually durable; a failed batch can have a published prefix and can be retried safely.
   *
   * @param entries - Register writes or set additions.
   * @returns A promise that resolves after journal publication and local commit.
   */
  public setMany(entries: readonly (readonly [string, JsonValue])[]): Promise<void> {
    return this.change(entries.map(([key, value]) => ({ deleted: false, key, value })));
  }

  /**
   * Toggles transport without changing identity or causal state. Persist the preference in consumer settings.
   * Enabling publishes a complete checkpoint so offline sequences cannot leave gaps.
   *
   * @param isEnabled - Whether to use vault transport for subsequent calls on this instance.
   * @returns A promise that resolves after synchronization when enabling.
   */
  public async setSyncEnabled(isEnabled: boolean): Promise<void> {
    await this.locked(async () => {
      await this.loadLocal();
      this.isSyncEnabled = isEnabled;
      await this.mergeFiles();
      await this.persist();
    });
  }

  /**
   * Merges complete snapshots and contiguous journal history, then publishes its durable acknowledgement.
   * Partial deliveries remain pending; a later call retries them. No acknowledgement skips a missing sequence.
   *
   * A call made while an earlier one still waits for the lock, with no other operation of this instance requested in
   * between, joins it: the earlier one starts after both calls, so it does everything the later one would.
   *
   * @returns A promise that resolves after the local checkpoint and acknowledgement commit.
   */
  public async synchronize(): Promise<void> {
    const pending = this.pendingSynchronize;
    if (pending?.lockRequest === this.lockRequestCount) {
      await pending.promise;
      return;
    }
    const operation: PendingOperation = { lockRequest: this.lockRequestCount + 1, promise: noopAsync() };
    this.pendingSynchronize = operation;
    operation.promise = this.locked(async () => {
      if (this.pendingSynchronize === operation) {
        this.pendingSynchronize = null;
      }
      await this.loadLocal();
      await this.mergeFiles();
      await this.persist();
    });
    await operation.promise;
  }

  private async acknowledgements(files: readonly string[]): Promise<Map<string, number>[]> {
    const acknowledgements = [new Map(this.vector)];
    const devicesPrefix = `${this.transport.root}/devices/`;
    const devices = new Set<string>();
    for (const path of files) {
      if (!path.startsWith(devicesPrefix)) {
        continue;
      }
      // Only a folder under `devices/` is a device; a stray file there (such as macOS `.DS_Store`) or a folder whose
      // name is not a valid device id is not one, and counting it would block every trim behind an acknowledgement
      // that never arrives.
      const parts = path.slice(devicesPrefix.length).split('/');
      const device = parts[0];
      if (parts.length >= DEVICE_PATH_PARTS && device !== undefined && DEVICE_ID_REG_EXP.test(device)) {
        devices.add(device);
      }
    }
    for (const device of devices) {
      if (device === this.device) {
        continue;
      }
      const have = await this.transport.read(`${this.transport.root}/devices/${device}/have${this.transport.extension}`);
      if (!isObject(have) || !isVector(have['vector']) || typeof have['time'] !== 'number') {
        acknowledgements.push(new Map());
      } else if (Date.now() - have['time'] <= this.activeDeviceMilliseconds) {
        acknowledgements.push(new Map(have['vector']));
      }
    }
    return acknowledgements;
  }

  /**
   * Joins an operation the replica may keep, already validated and never changed again.
   *
   * @param operation - The operation, the next one of its device.
   */
  private adopt(operation: DataStoreOperation): void {
    this.replica.adopt(operation);
    this.vector.set(operation.device, operation.sequence);
    this.observeClock(operation.time, operation.counter);
  }

  /**
   * Queues writes for the lock. Writes requested while an earlier batch still waits for it, with no other operation of
   * this instance requested in between, join that batch, so the order of operations is unchanged. In a last-write-wins
   * store a joining write replaces a waiting write of the same key, whose value no reader could have seen yet. So a
   * burst of saves of one key holds at most two payloads, the one being committed and the one waiting, never one per
   * call. Every caller in a batch gets the batch's outcome.
   *
   * Neither this method nor the public writes that call it is `async`, on purpose: a suspended `async` frame keeps its
   * arguments alive until it resumes, so each waiting caller held its own payload even after the batch had replaced it.
   *
   * @param changes - The writes of one caller, validated before they join a batch.
   * @returns A promise that resolves after the batch holding them is published and committed.
   */
  private change(changes: readonly Change[]): Promise<void> {
    // The executor runs synchronously and is dropped once it returns, so nothing waiting on the result holds `changes`.
    return new Promise<void>((resolve, reject) => {
      for (const change of changes) {
        // Validated here rather than under the lock, so an invalid write rejects only its own caller.
        this.replica.validate({ ...change, counter: 0, device: this.device, sequence: 1, time: 0 });
      }
      const pending = this.pendingChanges;
      const batch: PendingChanges = pending?.lockRequest === this.lockRequestCount
        ? pending
        : { changes: [], indexes: new Map(), lockRequest: this.lockRequestCount + 1, promise: noopAsync() };
      for (const change of changes) {
        const index = batch.indexes.get(change.key);
        if (index !== undefined) {
          batch.changes[index] = change;
          continue;
        }
        if (this.params.kind === 'last-write-wins') {
          batch.indexes.set(change.key, batch.changes.length);
        }
        batch.changes.push(change);
      }
      if (batch !== pending) {
        // Published before the lock is requested: a lock that ran its callback at once must still find and detach it.
        this.pendingChanges = batch;
        batch.promise = this.locked(async () => {
          if (this.pendingChanges === batch) {
            this.pendingChanges = null;
          }
          await this.commitChanges(batch.changes);
        });
      }
      batch.promise.then(resolve).catch(reject);
    });
  }

  private checkpoint(): Checkpoint {
    return { counter: this.counter, format: 1, kind: this.params.kind, operations: this.replica.heldOperations(), time: this.time, vector: [...this.vector] };
  }

  private async commitChanges(changes: readonly Change[]): Promise<void> {
    await this.loadLocal();
    await this.mergeFiles();
    const operations: DataStoreOperation[] = [];
    // This device's newest addition of each set member in this batch, which a later removal in it observes.
    const batchTags = new Map<string, string>();
    let sequence = this.vector.get(this.device) ?? 0;
    for (const change of changes) {
      const now = Date.now();
      this.counter = now > this.time ? 0 : this.counter + 1;
      this.time = Math.max(now, this.time);
      const operation: DataStoreOperation = {
        ...change,
        counter: this.counter,
        device: this.device,
        sequence: ++sequence,
        tags: this.observedTags(change.key, batchTags),
        time: this.time
      };
      if (this.params.kind === 'observed-remove-set' && !operation.deleted) {
        batchTags.set(operation.key, `${this.device}:${String(operation.sequence)}`);
      }
      operations.push(operation);
    }
    if (!this.isSyncEnabled) {
      // Copied in slices, because the values belong to the caller, then joined in one step no reader can look into.
      for (const operation of await this.detach(operations)) {
        this.adopt(operation);
      }
      this.hasUnpublishedChanges = true;
      await this.persist();
      return;
    }
    // Validate every single operation before publishing any prefix of a batch.
    const emptyBytes = this.transport.measure([]);
    const sizes: number[] = [];
    await forEachInTimeSlices(operations, (operation) => {
      sizes.push(this.transport.measure([operation]) - emptyBytes);
    });
    for (const [index, operation] of operations.entries()) {
      if (emptyBytes + ensureNonNullable(sizes[index]) > this.transport.maxFileBytes) {
        // Refuses the operation with the notice every oversized document gets.
        await this.transport.write(this.segmentPath(operation.sequence), [operation]);
      }
    }
    // Grow this device's open segment rather than create a file per batch; a sealed or missing one starts a new file.
    let segment = this.openSegment();
    for (const [index, operation] of operations.entries()) {
      const bytes = ensureNonNullable(sizes[index]);
      // Sizes add up, with one comma per further operation. Measuring the grown segment for each one took 22 s for 4,000.
      if (segment && segment.bytes + bytes + 1 <= this.transport.maxFileBytes) {
        segment.added.push(operation);
        segment.bytes += bytes + 1;
        continue;
      }
      if (segment && segment.added.length > 0) {
        await this.publish(segment);
      }
      segment = { added: [operation], bytes: emptyBytes + bytes, operations: [], path: this.segmentPath(operation.sequence) };
    }
    if (segment && segment.added.length > 0) {
      await this.publish(segment);
    }
    await this.persist();
  }

  /**
   * Checks and copies operations whose values the caller of a write still holds, in time slices.
   *
   * @param operations - The operations.
   * @returns Copies the replica may keep.
   */
  private async detach(operations: readonly DataStoreOperation[]): Promise<DataStoreOperation[]> {
    const detached: DataStoreOperation[] = [];
    await forEachInTimeSlices(operations, (operation) => {
      this.replica.validate(operation);
      detached.push(cloneDataStoreValue(operation));
    });
    return detached;
  }

  private deviceRoot(): string {
    return `${this.transport.root}/devices/${this.device}`;
  }

  /**
   * Checks from its manifest alone whether a snapshot holds nothing this replica lacks. Its chunks hold the whole store
   * and are parsed in one piece, and this device's own snapshot is always one it has already committed locally.
   *
   * @param transport - The transport holding it.
   * @param path - Its manifest.
   * @returns Whether every sequence it covers is already merged; `false` when the manifest does not say.
   */
  private async isSnapshotCovered(transport: DataStoreTransport, path: string): Promise<boolean> {
    const vector = await transport.readSnapshotVector(path);
    return isVector(vector) && vector.every(([device, sequence]) => sequence <= (this.vector.get(device) ?? 0));
  }

  /**
   * Joins a checkpoint accepted by {@link SharedDataStore.validateCheckpoint}, which gives its operations up.
   *
   * @param checkpoint - The checkpoint.
   * @param replica - The replica to join it into.
   */
  private joinCheckpoint(checkpoint: Checkpoint, replica: DataStoreReplica): void {
    for (const operation of checkpoint.operations) {
      replica.adopt(operation);
    }
    for (const [device, sequence] of checkpoint.vector) {
      this.vector.set(device, Math.max(sequence, this.vector.get(device) ?? 0));
    }
    this.observeClock(checkpoint.time, checkpoint.counter);
  }

  /**
   * Brings the replica up to the local store. Nothing is read while the stored checkpoint still carries this instance's
   * last commit id; another connection's commit is joined into the live replica, which that commit contains.
   *
   * The records are checked in time slices and then joined in one synchronous step, so a large store never holds the
   * main thread for long and a reader never sees part of it: until that step it sees the replica as it was.
   *
   * @returns A promise that resolves once the replica holds every local record.
   */
  private async loadLocal(): Promise<void> {
    let replica = this.replica;
    if (this.isLoaded) {
      const current = await this.params.local.get(CHECKPOINT_KEY);
      if (this.commitId !== null && isObject(current) && current['commitId'] === this.commitId) {
        return;
      }
    } else {
      // Start past every revision handed out, so `changedKeys` answers `null` for them.
      replica = new DataStoreReplica(this.params.kind, this.replica.revision + 1);
      this.vector.clear();
      this.time = 0;
      this.counter = 0;
    }
    this.persistedIdentities.clear();
    this.hasUnpublishedChanges = false;
    this.commitId = null;
    const knownTransportRoots: string[] = [];
    const operations: DataStoreOperation[] = [];
    const checkpoints: unknown[] = [];
    const records = await this.params.local.entries();
    await forEachInTimeSlices(records, ([key, value]) => {
      switch (key) {
        case CHECKPOINT_KEY: {
          checkpoints.push(value);

          break;
        }
        case 'shared-transport-roots-v1': {
          if (!Array.isArray(value)) {
            throw new TypeError('Invalid local data-store transport roots');
          }
          const suffix = `/${this.params.pluginId}/${this.params.storeId}`;
          for (const root of value) {
            if (typeof root !== 'string' || !root.endsWith(suffix)) {
              throw new Error('Invalid local data-store transport roots');
            }
            // Validate remembered paths without reading the adapter or activating a writer.
            const transport = new DataStoreTransport({ ...this.params, folder: root.slice(0, -suffix.length) });
            knownTransportRoots.push(transport.root);
          }

          break;
        }
        case 'shared-unpublished-v1': {
          this.hasUnpublishedChanges = value === true;

          break;
        }
        default: {
          if (key.startsWith(RECORD_PREFIX)) {
            this.replica.validate(value);
            operations.push(value);
            if (this.params.kind === 'observed-remove-set') {
              this.rememberIdentity(value.key, key);
            }
          }
        }
      }
    });
    const validCheckpoints: Checkpoint[] = [];
    for (const checkpoint of checkpoints) {
      validCheckpoints.push(await this.validateCheckpoint(checkpoint));
    }
    // Synchronous from here to the end. The records are fresh from IndexedDB, so nobody else holds them.
    for (const operation of operations) {
      replica.adopt(operation);
    }
    for (const checkpoint of validCheckpoints) {
      this.joinCheckpoint(checkpoint, replica);
      this.commitId = typeof checkpoint.commitId === 'string' ? checkpoint.commitId : null;
    }
    this.replica = replica;
    this.knownTransportRoots.clear();
    for (const root of knownTransportRoots) {
      this.knownTransportRoots.add(root);
    }
    // Every key the replica holds is now in the local store.
    this.persistedRevision = this.replica.revision;
    this.isLoaded = true;
  }

  /**
   * Runs work under the local store's lock. A failure leaves the replica possibly ahead of the local store, so the next
   * call reads it again from scratch.
   *
   * @param callback - The work.
   * @returns A promise that resolves after the work and the lock release.
   */
  private async locked(callback: () => Promise<void>): Promise<void> {
    this.lockRequestCount++;
    await this.params.local.exclusive(async () => {
      try {
        await callback();
      } catch (error) {
        this.isLoaded = false;
        this.mergedManifests.clear();
        this.mergedSegments.clear();
        this.pendingManifests.clear();
        this.locations.forgetVerifiedCopies();
        throw error;
      }
    });
  }

  private async mergeFiles(): Promise<void> {
    if (!this.isSyncEnabled) {
      return;
    }
    await this.locations.refresh();
    for (const transport of this.locations.transports) {
      await this.mergeTransport(transport);
    }
  }

  /**
   * Merges the journal segments that changed since they were last merged.
   *
   * @param transport - The transport holding them.
   * @param files - Its device files.
   * @returns A promise that resolves once every contiguous operation is in the replica.
   */
  private async mergeSegments(transport: DataStoreTransport, files: readonly string[]): Promise<void> {
    const segments = new Set(files.filter((file) => /\/log-\d+\.(?:md|json)$/.test(file)));
    forgetMissing(this.mergedSegments, transport.root, segments);
    const previousNewest = this.newestOwnSegments.get(transport.root);
    let newest: JournalSegmentFile | undefined;
    let newestSequence = 0;
    const read: ReadSegment[] = [];
    for (const path of segments) {
      const mergedStamp = this.mergedSegments.get(path);
      let segment: JournalSegmentFile | undefined;
      if (mergedStamp && await transport.isUnchanged(path, mergedStamp)) {
        if (path !== previousNewest?.path) {
          continue;
        }
        segment = previousNewest;
      } else {
        this.mergedSegments.delete(path);
        const document = await transport.readStamped(path);
        if (document.value === undefined) {
          continue;
        }
        segment = { operations: parseSegment(path, document.value), path };
        read.push({ ...segment, stamp: document.stamp });
      }
      const [firstOperation] = segment.operations;
      if (firstOperation?.device !== this.device || firstOperation.sequence <= newestSequence) {
        continue;
      }
      newest = segment;
      newestSequence = firstOperation.sequence;
    }
    if (newest) {
      this.newestOwnSegments.set(transport.root, newest);
    } else {
      this.newestOwnSegments.delete(transport.root);
    }
    const operations = read.flatMap((segment) => segment.operations);
    operations.sort((first, second) => first.device.localeCompare(second.device) || first.sequence - second.sequence);
    const reached = new Map(this.vector);
    const contiguous = operations.filter((operation) => {
      const isNext = operation.sequence === (reached.get(operation.device) ?? 0) + 1;
      if (isNext) {
        reached.set(operation.device, operation.sequence);
      }
      return isNext;
    });
    await forEachInTimeSlices(contiguous, (operation) => {
      this.replica.validate(operation);
    });
    // Parsed from the files just read. The newest segment keeps them too, and like the replica it never changes one.
    for (const operation of contiguous) {
      this.adopt(operation);
    }
    for (const segment of read) {
      if (segment.stamp && segment.operations.every((operation) => operation.sequence <= (this.vector.get(operation.device) ?? 0))) {
        this.mergedSegments.set(segment.path, segment.stamp);
      }
    }
  }

  private async mergeTransport(transport: DataStoreTransport): Promise<void> {
    const allFiles = await transport.list();
    const files = allFiles.filter((path) => path.startsWith(`${transport.root}/devices/`));
    const manifests = new Set(files.filter((file) => /\/snapshot-[\w-]+-manifest\.(?:md|json)$/.test(file)));
    forgetMissing(this.mergedManifests, transport.root, manifests);
    for (const path of manifests) {
      if (this.mergedManifests.has(path)) {
        continue;
      }
      if (await this.isSnapshotCovered(transport, path)) {
        this.pendingManifests.add(path);
        continue;
      }
      const snapshot = await transport.readSnapshot(path);
      if (snapshot === undefined) {
        continue;
      }
      const checkpoint = await this.validateCheckpoint(snapshot);
      this.joinCheckpoint(checkpoint, this.replica);
      this.pendingManifests.add(path);
    }
    await this.mergeSegments(transport, files);
  }

  private observeClock(time: number, counter: number): void {
    if (time > this.time) {
      this.time = time;
      this.counter = counter;
    } else if (time === this.time) {
      this.counter = Math.max(this.counter, counter);
    }
  }

  private observedTags(key: string, batchTags: ReadonlyMap<string, string>): string[] {
    const tags = this.replica.observedTags(key);
    const batchTag = batchTags.get(key);
    return batchTag === undefined ? tags : [...tags.filter((value) => !value.startsWith(`${this.device}:`)), batchTag].sort();
  }

  /**
   * Picks the segment the next operation may extend: this device's newest one in the active transport, when it ends
   * exactly at the device's last sequence and is still small enough that rewriting it stays cheap.
   *
   * @returns The open segment, or `null` when the next operation starts a new file.
   */
  private openSegment(): JournalSegment | null {
    const newest = this.newestOwnSegments.get(this.transport.root);
    if (!newest) {
      return null;
    }
    const last = newest.operations.at(-1);
    if (last?.sequence !== this.vector.get(this.device)) {
      return null;
    }
    const bytes = this.transport.measure(newest.operations);
    return bytes >= this.openSegmentBytes() ? null : { added: [], bytes, operations: newest.operations, path: newest.path };
  }

  private openSegmentBytes(): number {
    return Math.min(OPEN_SEGMENT_BYTES, this.transport.maxFileBytes);
  }

  /**
   * Commits the records of the keys changed since the last commit, so an unchanged replica writes only the small
   * checkpoint record and clones nothing. The whole checkpoint is built only to publish a snapshot.
   *
   * @returns A promise that resolves after the local commit, the pending snapshot and the acknowledgement.
   */
  private async persist(): Promise<void> {
    const entries: [string, unknown][] = [];
    const removedKeys: string[] = [];
    // `loadLocal` sets the persisted revision within this replica, so the answer is never `null`.
    await forEachInTimeSlices(ensureNonNullable(this.replica.changedKeys(this.persistedRevision)), (key) => {
      const recordKeys = new Set<string>();
      for (const operation of this.replica.operationsOf(key)) {
        const identity = this.params.kind === 'observed-remove-set' ? `${operation.device}:${String(operation.sequence)}` : operation.key;
        recordKeys.add(`${RECORD_PREFIX}${identity}`);
        entries.push([`${RECORD_PREFIX}${identity}`, operation]);
      }
      if (this.params.kind !== 'observed-remove-set') {
        return;
      }
      removedKeys.push(...[...(this.persistedIdentities.get(key) ?? [])].filter((recordKey) => !recordKeys.has(recordKey)));
      this.persistedIdentities.set(key, recordKeys);
    });
    // eslint-disable-next-line obsidian-dev-toolkit/prefer-active-window -- realm-independent, and the main window outlives every popout
    const commitId = window.crypto.randomUUID();
    const checkpoint: Checkpoint = { commitId, counter: this.counter, format: 1, kind: this.params.kind, operations: [], time: this.time, vector: [...this.vector] };
    entries.push([CHECKPOINT_KEY, checkpoint], ['shared-unpublished-v1', this.hasUnpublishedChanges], ['shared-transport-roots-v1', this.transportRoots]);
    await this.params.local.commit({ entries, removedKeys, shouldWriteInTimeSlices: true });
    this.commitId = commitId;
    this.persistedRevision = this.replica.revision;
    for (const path of this.pendingManifests) {
      this.mergedManifests.add(path);
    }
    this.pendingManifests.clear();
    if (!this.isSyncEnabled) {
      return;
    }
    if (this.hasUnpublishedChanges) {
      await this.publishSnapshot();
      await this.params.local.set('shared-unpublished-v1', false);
      this.hasUnpublishedChanges = false;
    }
    await this.publishAcknowledgement();
  }

  private async publish(segment: JournalSegment): Promise<void> {
    // Detached, because the added values belong to the caller, who may change them after this write.
    const added = await this.detach(segment.added);
    const operations = [...segment.operations, ...added];
    const stamp = await this.transport.writeAppendOnly(segment.path, operations);
    for (const operation of added) {
      this.adopt(operation);
    }
    this.newestOwnSegments.set(this.transport.root, { operations, path: segment.path });
    if (stamp) {
      this.mergedSegments.set(segment.path, stamp);
    } else {
      this.mergedSegments.delete(segment.path);
    }
  }

  /**
   * Rewrites `have` only when another device's acknowledged sequence moved, or the stored copy is due a refresh.
   * Other devices read only their own entry from it, so this device's own sequence never forces a write.
   *
   * @returns A promise that resolves once the acknowledgement is current.
   */
  private async publishAcknowledgement(): Promise<void> {
    const path = `${this.deviceRoot()}/have${this.transport.extension}`;
    const acknowledged = JSON.stringify(otherDevices([...this.vector], this.device));
    let stored: unknown;
    try {
      stored = await this.transport.read(path);
    } catch {
      stored = undefined;
    }
    const refreshMilliseconds = Math.min(ACKNOWLEDGEMENT_REFRESH_MILLISECONDS, this.activeDeviceMilliseconds / ACKNOWLEDGEMENT_REFRESHES_PER_RETIREMENT);
    if (
      isObject(stored) && stored['format'] === 1 && isVector(stored['vector']) && typeof stored['time'] === 'number'
      && JSON.stringify(otherDevices(stored['vector'], this.device)) === acknowledged
      && Date.now() - stored['time'] < refreshMilliseconds
    ) {
      return;
    }
    await this.transport.write(path, { format: 1, time: Date.now(), vector: [...this.vector] });
  }

  private async publishSnapshot(): Promise<void> {
    // eslint-disable-next-line obsidian-dev-toolkit/prefer-active-window -- realm-independent, and the main window outlives every popout
    const base = `${this.deviceRoot()}/snapshot-${window.crypto.randomUUID()}-manifest`;
    const payload = this.checkpoint();
    await this.transport.writeSnapshot({ base, payload, vector: payload.vector });
    this.mergedManifests.add(`${base}${this.transport.extension}`);
  }

  private rememberIdentity(key: string, recordKey: string): void {
    let recordKeys = this.persistedIdentities.get(key);
    if (!recordKeys) {
      recordKeys = new Set();
      this.persistedIdentities.set(key, recordKeys);
    }
    recordKeys.add(recordKey);
  }

  private segmentPath(firstSequence: number): string {
    return `${this.deviceRoot()}/log-${String(firstSequence)}${this.transport.extension}`;
  }

  /**
   * Checks an untrusted checkpoint, its operations in time slices.
   *
   * @param value - Parsed JSON or a local record, which nobody else holds.
   * @returns The checkpoint, ready for {@link SharedDataStore.joinCheckpoint}.
   */
  private async validateCheckpoint(value: unknown): Promise<Checkpoint> {
    const message = 'Invalid data-store checkpoint or incompatible merge rule';
    if (!isCheckpoint(value) || value.kind !== this.params.kind) {
      throw new Error(message);
    }
    try {
      await forEachInTimeSlices(value.operations, (operation) => {
        this.replica.validate(operation);
      });
    } catch (error) {
      throw new Error(message, { cause: error });
    }
    return value;
  }
}

/**
 * Drops what is remembered about files a listing no longer holds.
 *
 * @param remembered - Paths of every transport root.
 * @param root - The root that was listed.
 * @param listed - The paths it holds.
 */
function forgetMissing(remembered: Map<string, unknown> | Set<string>, root: string, listed: ReadonlySet<string>): void {
  for (const path of remembered.keys()) {
    if (path.startsWith(`${root}/`) && !listed.has(path)) {
      remembered.delete(path);
    }
  }
}

/**
 * Checks the version-one checkpoint shape, except each operation, which the caller checks in time slices.
 *
 * @param value - Parsed JSON.
 * @returns Whether it is a checkpoint.
 */
function isCheckpoint(value: unknown): value is Checkpoint {
  return isObject(value) && value['format'] === 1 && Array.isArray(value['operations']) && isVector(value['vector'])
    && Number.isSafeInteger(value['time']) && Number.isSafeInteger(value['counter']);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isVector(value: unknown): value is VersionVector {
  return Array.isArray(value) && value.every((entry: unknown) =>
    Array.isArray(entry) && entry.length === VECTOR_ENTRY_LENGTH
    && typeof entry[0] === 'string' && /^[\w-]+$/.test(entry[0]) && Number.isSafeInteger(entry[1]) && Number(entry[1]) >= 0
  );
}

function otherDevices(vector: VersionVector, device: string): VersionVector {
  return vector.filter(([entryDevice]) => entryDevice !== device).sort(([first], [second]) => first.localeCompare(second));
}

function parseSegment(path: string, value: unknown): DataStoreOperation[] {
  if (!Array.isArray(value) || !value.every(isDataStoreOperation)) {
    throw new Error('Invalid data-store journal segment');
  }
  const owner = path.split('/').at(OWNER_PATH_INDEX);
  if (value.some((operation) => operation.device !== owner)) {
    throw new Error('Journal segment has a different writer');
  }
  return value;
}
