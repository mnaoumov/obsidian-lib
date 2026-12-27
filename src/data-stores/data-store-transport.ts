/**
 * @file
 *
 * Size-bounded Markdown or JSON transport, with verified chunked snapshots.
 */

import type { DataAdapter } from 'obsidian';

import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';

import { showAutoHideNotice } from '../auto-hide-notice.ts';
import { getObsidianLibDebugger } from '../debug.ts';
import {
  isFileSystemTimeoutError,
  retryOnFileSystemTimeout
} from '../file-system-timeout.ts';
import { forEachInTimeSlices } from './time-slices.ts';

const DEFAULT_MAX_FILE_BYTES = 1_000_000;
const MIN_FILE_BYTES = 256;
const MAX_FILE_BYTES = 4_000_000;
const MAX_SNAPSHOT_BYTES = 64_000_000;
/**
 * The size each part of a split snapshot aims at. It is far below the limit because a reader parses a part in one piece.
 */
const SNAPSHOT_PART_BYTES = 8_000_000;
const SNAPSHOT_LIMIT_MESSAGE = 'Data-store snapshot exceeds decoded byte limit';
const WHOLE_SNAPSHOT_FORMAT = 1;
/**
 * A manifest whose chunks form several parts. A library copy that does not know it takes the snapshot for one still
 * being delivered, so it keeps waiting and never merges a part as if it were the whole.
 */
const SPLIT_SNAPSHOT_FORMAT = 2;
const DOCUMENT_PREFIX = '```json\n';
const DOCUMENT_SUFFIX = '\n```\n';
const HEX_RADIX = 16;
const HEX_BYTE_LENGTH = 2;
const MAX_ONE_BYTE_CODE_POINT = 0x7F;
const MAX_TWO_BYTE_CODE_POINT = 0x7_FF;
const MAX_THREE_BYTE_CODE_POINT = 0xFF_FF;
const QUOTE_CODE_POINT = 0x22;
const BACKSLASH_CODE_POINT = 0x5C;
const ESCAPED_BYTES = 2;
const TWO_BYTES = 2;
const THREE_BYTES = 3;
const SURROGATE_PAIR_BYTES = 4;
const SURROGATE_PAIR_LENGTH = 2;
const JOURNAL_SEGMENT_REG_EXP = /\/log-\d+\.(?:md|json)$/;

/**
 * Identifies one version of a stored document without reading it.
 */
export interface DataStoreDocumentStamp {
  /**
   * Modification time, in milliseconds.
   */
  readonly mtime: number;
  /**
   * Size in bytes.
   */
  readonly size: number;
}

/**
 * A document together with the stamp of the version that was read.
 */
export interface DataStoreStampedDocument {
  /**
   * The stamp taken before the read, or `null` when the bytes read do not have its size, so nothing proves that both
   * describe one version.
   */
  readonly stamp: DataStoreDocumentStamp | null;
  /**
   * Parsed JSON, or `undefined` for an incomplete or missing document.
   */
  readonly value: unknown;
}

/**
 * The adapter calls a transport makes. Unlike Obsidian's own, `exists` answers `false` only for a path proven missing,
 * and rejects when the disk cannot tell.
 */
export type DataStoreTransportAdapter = Pick<DataAdapter, 'exists' | 'list' | 'mkdir' | 'read' | 'remove' | 'stat' | 'write'>;

/**
 * Parameters for the shared-store vault transport.
 */
export interface DataStoreTransportConstructorParams {
  /**
   * Vault adapter; no desktop filesystem APIs are used.
   */
  readonly adapter: DataAdapter;
  /**
   * Vault-relative folder. Hidden segments are allowed; callers must arrange their synchronization.
   *
   * @default `'Plugin data'`
   */
  readonly folder?: string;
  /**
   * Document encoding. JSON requires a sync tool configured to carry arbitrary files.
   *
   * @default `'markdown'`
   */
  readonly format?: 'json' | 'markdown';
  /**
   * Maximum UTF-8 bytes in any file, including its encoding wrapper.
   *
   * @default `1000000`
   */
  readonly maxFileBytes?: number;
  /**
   * Maximum UTF-8 bytes of snapshot JSON parsed in one piece. A snapshot past it is published in several parts, each
   * within it, so only a single array element or other top-level member past it is refused.
   *
   * @default `64000000`
   */
  readonly maxSnapshotBytes?: number;
  /**
   * Plugin manifest id.
   */
  readonly pluginId: string;
  /**
   * Store name including its consumer schema version.
   */
  readonly storeId: string;
}

/**
 * Parameters for publishing a chunked snapshot.
 */
export interface DataStoreTransportWriteSnapshotParams {
  /**
   * Vault-relative base path without its extension. Use a fresh unique name for every publication.
   */
  readonly base: string;
  /**
   * JSON-compatible snapshot, including its consumer schema and coverage metadata.
   */
  readonly payload: unknown;
  /**
   * The highest sequence of each device the payload covers, published in the manifest. A reader that already holds all
   * of them learns it from the small manifest and skips the chunks.
   */
  readonly vector?: readonly (readonly [string, number])[];
}

/**
 * The versions of a source document and of its copy that were last compared.
 */
export interface DataStoreVerifiedCopy {
  /**
   * Stamp of the copy that was found to hold everything the source holds.
   */
  readonly destination: DataStoreDocumentStamp;
  /**
   * Stamp of the source that was copied.
   */
  readonly source: DataStoreDocumentStamp;
}

/**
 * The members of a snapshot manifest a reader needs to rebuild the payload.
 */
interface SnapshotManifest {
  /**
   * How many consecutive chunks each part has.
   */
  readonly chunkCounts: readonly number[];
  /**
   * SHA-256 of each chunk.
   */
  readonly hashes: readonly string[];
}

/**
 * Collects the JSON of a snapshot into chunks, and the chunks into parts.
 */
class SnapshotCutter {
  /**
   * Whether a part passed the snapshot limit, so the parts are of no use.
   */
  public isTooLarge = false;
  /**
   * The chunks of every closed part.
   */
  public readonly parts: string[][] = [];
  private chunkBytes = 0;
  private chunks: string[] = [];
  private closedBytes = 0;
  private pieces: string[] = [];

  /**
   * Creates a cutter.
   *
   * @param maxChunkBytes - Maximum bytes of a chunk once it is stored as a JSON string.
   * @param partBytes - The size at which a new part starts.
   * @param maxPartBytes - The size no part may pass.
   */
  public constructor(private readonly maxChunkBytes: number, private readonly partBytes: number, private readonly maxPartBytes: number) {}

  /**
   * Adds the next piece of the payload's JSON.
   *
   * @param piece - The piece, or `null` where a new part starts.
   */
  public add(piece: null | string): void {
    if (piece === null) {
      this.closePart();
      return;
    }
    let pieceStart = 0;
    let index = 0;
    while (index < piece.length) {
      const bytes = measureEscapedCodePoint(ensureNonNullable(piece.codePointAt(index)));
      if (this.chunkBytes + bytes > this.maxChunkBytes) {
        this.pieces.push(piece.slice(pieceStart, index));
        this.closeChunk();
        pieceStart = index;
      }
      this.chunkBytes += bytes;
      // A pair stays whole: each half alone would be stored as an escape and hashed as a replacement character.
      index += bytes === SURROGATE_PAIR_BYTES ? SURROGATE_PAIR_LENGTH : 1;
    }
    this.pieces.push(piece.slice(pieceStart));
  }

  /**
   * Ends the current part.
   */
  public closePart(): void {
    this.closeChunk();
    this.parts.push(this.chunks);
    this.chunks = [];
    this.closedBytes = 0;
  }

  /**
   * Serializes a payload, stopping once a part is too large.
   *
   * @param payload - JSON-compatible snapshot.
   * @yields {null | string} What {@link stringifyInPieces} yields. Each piece must be added before the next is taken.
   */
  public *readPieces(payload: unknown): Generator<null | string, void> {
    for (const piece of stringifyInPieces(payload, (text) => this.hasRoomFor(text))) {
      if (this.isTooLarge) {
        return;
      }
      yield piece;
    }
  }

  private closeChunk(): void {
    const chunk = this.pieces.join('');
    this.closedBytes += measureText(chunk);
    this.isTooLarge ||= this.closedBytes > this.maxPartBytes;
    this.chunks.push(chunk);
    this.pieces = [];
    this.chunkBytes = 0;
  }

  private hasRoomFor(text: string): boolean {
    // The open chunk is counted with its escapes, so a part may start slightly early and never late.
    return this.partBytes === Infinity || this.closedBytes + this.chunkBytes + measureText(text) <= this.partBytes;
  }
}

/**
 * A store-scoped transport. Every published document is immutable except device acknowledgements and append-only
 * journal segments, which only their own device rewrites and only by extending them.
 */
export class DataStoreTransport {
  /**
  File extension for new documents.
   */
  public readonly extension: string;
  /**
   * Maximum encoded bytes per document.
   */
  public readonly maxFileBytes: number;
  /**
   * Full vault-relative store root.
   */
  public readonly root: string;
  /**
   * Vault adapter used by this transport. Each call is retried while the vault is too busy to answer.
   */
  protected readonly adapter: DataStoreTransportAdapter;
  private readonly maxSnapshotBytes: number;

  /**
   * Creates a bounded vault transport.
   *
   * @param params - Adapter, identity and file bounds.
   */
  public constructor(protected readonly params: DataStoreTransportConstructorParams) {
    this.adapter = createRetryingAdapter(params.adapter);
    this.extension = params.format === 'json' ? '.json' : '.md';
    const folder = params.folder ?? 'Plugin data';
    if (
      !isSafeVaultPath(folder)
      || !/^[\w-]+$/.test(params.pluginId) || !/^[\w-]+$/.test(params.storeId)
    ) {
      throw new Error('Data store requires a safe vault-relative folder and safe plugin/store ids');
    }
    this.root = `${folder}/${params.pluginId}/${params.storeId}`;
    this.maxFileBytes = params.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
    if (!Number.isSafeInteger(this.maxFileBytes) || this.maxFileBytes < MIN_FILE_BYTES || this.maxFileBytes > MAX_FILE_BYTES) {
      throw new Error('Data-store file limit must be between 256 and 4000000 bytes');
    }
    this.maxSnapshotBytes = params.maxSnapshotBytes ?? MAX_SNAPSHOT_BYTES;
    if (!Number.isSafeInteger(this.maxSnapshotBytes) || this.maxSnapshotBytes < MIN_FILE_BYTES || this.maxSnapshotBytes > MAX_SNAPSHOT_BYTES) {
      throw new Error('Data-store snapshot limit must be between 256 and 64000000 bytes');
    }
  }

  /**
   * Copies history byte for byte, preserving source files and refusing conflicting immutable destinations.
   * Acknowledgements are local to each location and are not copied.
   *
   * @param target - Destination for this same plugin and store.
   * @param verifiedCopies - What earlier calls for the same two roots verified, by source path, updated in place. While
   *   both stamps of a segment, or of every file of a snapshot, still hold, it is skipped without a read. Without this
   *   parameter, everything is read and compared.
   * @returns A promise that resolves after every copied file has been verified.
   */
  public async copyHistoryTo(target: DataStoreTransport, verifiedCopies = new Map<string, DataStoreVerifiedCopy>()): Promise<void> {
    if (this.params.pluginId !== target.params.pluginId || this.params.storeId !== target.params.storeId) {
      throw new Error('Cannot copy data-store history to a different store');
    }
    const allFiles = await this.list();
    const files = allFiles.filter((path) => path.startsWith(`${this.root}/devices/`));
    const listed = new Set(files);
    for (const path of verifiedCopies.keys()) {
      if (!listed.has(path)) {
        verifiedCopies.delete(path);
      }
    }
    // Each group is copied in order and stops at the first file that vanished, so a snapshot manifest, which comes
    // last, is never copied without its chunks. A sync tool deleting a retired root file by file does exactly that.
    const groups: string[][] = [];
    for (const path of files) {
      if (JOURNAL_SEGMENT_REG_EXP.test(path)) {
        if (!await this.isGroupVerified(target, [path], verifiedCopies) && await this.read(path) !== undefined) {
          groups.push([path]);
        }
        continue;
      }
      if (!/\/snapshot-[\w-]+-manifest\.(?:md|json)$/.test(path)) {
        continue;
      }
      const extension = path.endsWith('.json') ? '.json' : '.md';
      const base = path.slice(0, -extension.length);
      const group = [...files.filter((chunk) => chunk.startsWith(`${base}-`) && chunk.endsWith(extension)), path];
      if (!await this.isGroupVerified(target, group, verifiedCopies) && await this.readSnapshot(path) !== undefined) {
        groups.push(group);
      }
    }
    for (const group of groups) {
      for (const path of group) {
        if (!await this.copyHistoryFile(target, path, verifiedCopies)) {
          break;
        }
      }
    }
  }

  /**
   * Tests the complete encoded size without writing.
   *
   * @param value - JSON payload.
   * @returns Whether its document fits the configured cap.
   */
  public fits(value: unknown): boolean {
    return this.measure(value) <= this.maxFileBytes;
  }

  /**
   * Looks up the current version of a document without reading it.
   *
   * @param path - Vault-relative file within this store.
   * @returns Its stamp, or `null` when the document is missing.
   */
  public async getStamp(path: string): Promise<DataStoreDocumentStamp | null> {
    this.checkPath(path);
    const stat = await this.adapter.stat(path);
    return stat && { mtime: stat.mtime, size: stat.size };
  }

  /**
   * Checks whether a document is still the version a stamp names, without reading it.
   *
   * @param path - Vault-relative file within this store.
   * @param stamp - The stamp of the version seen earlier.
   * @returns Whether reading the document again would change nothing; `false` when it is missing.
   */
  public async isUnchanged(path: string, stamp: DataStoreDocumentStamp): Promise<boolean> {
    const current = await this.getStamp(path);
    return stamp.mtime === current?.mtime && stamp.size === current.size;
  }

  /**
   * Lists the store's files recursively, never leaving its folder.
   *
   * @returns Vault-relative paths.
   */
  public async list(): Promise<string[]> {
    if (!await this.adapter.exists(this.root)) {
      return [];
    }
    const pending = [this.root];
    const files: string[] = [];
    while (pending.length > 0) {
      const folder = ensureNonNullable(pending.shift());
      let children: Awaited<ReturnType<DataAdapter['list']>>;
      try {
        children = await this.adapter.list(folder);
      } catch (error) {
        // A sync tool may delete a folder between the listing of its parent and its own.
        if (isFileSystemTimeoutError(error) || await this.adapter.exists(folder)) {
          throw error;
        }
        continue;
      }
      files.push(...children.files.filter((path) => path.startsWith(`${folder}/`)));
      pending.push(...children.folders.filter((path) => path.startsWith(`${folder}/`)));
    }
    return files.sort();
  }

  /**
   * Measures the complete encoded size of a new document without writing.
   *
   * @param value - JSON payload.
   * @returns UTF-8 bytes, encoding wrapper included.
   */
  public measure(value: unknown): number {
    return measureText(this.encode(value));
  }

  /**
   * Reads complete fenced Markdown JSON or a version-one JSON envelope. Partial documents remain pending.
   *
   * @param path - Vault-relative file within this store.
   * @returns Parsed JSON, or `undefined` for an incomplete document.
   */
  public async read(path: string): Promise<unknown> {
    const document = await this.readStamped(path);
    return document.value;
  }

  /**
   * Reads a snapshot only after every numbered chunk arrives and passes its SHA-256 check.
   *
   * @param path - Vault-relative manifest path.
   * @returns Its payload, or `undefined` while delivery is incomplete.
   */
  public async readSnapshot(path: string): Promise<unknown> {
    const manifest = parseSnapshotManifest(await this.read(path));
    if (!manifest) {
      return undefined;
    }
    const extension = path.endsWith('.json') ? '.json' : '.md';
    const base = path.slice(0, -extension.length);
    const parts: unknown[] = [];
    let index = 0;
    for (const chunkCount of manifest.chunkCounts) {
      const chunks: string[] = [];
      let bytes = 0;
      for (const hash of manifest.hashes.slice(index, index + chunkCount)) {
        const chunk = await this.read(`${base}-${String(index)}${extension}`);
        if (typeof chunk !== 'string' || await digest(chunk) !== hash) {
          return undefined;
        }
        bytes += measureText(chunk);
        if (bytes > this.maxSnapshotBytes) {
          throw new Error(SNAPSHOT_LIMIT_MESSAGE);
        }
        chunks.push(chunk);
        index++;
      }
      parts.push(JSON.parse(chunks.join('')));
    }
    return parts.length === 1 ? parts[0] : joinSnapshotParts(parts);
  }

  /**
   * Reads what a snapshot covers from its manifest alone, without its chunks.
   *
   * @param path - Vault-relative manifest path.
   * @returns The unvalidated vector, or `undefined` for an incomplete manifest or one that names none, as every copy
   *   of the library before this field wrote it.
   */
  public async readSnapshotVector(path: string): Promise<unknown> {
    const manifest = await this.read(path);
    return isSnapshotManifest(manifest) ? manifest['vector'] : undefined;
  }

  /**
   * Reads a document as {@link DataStoreTransport.read} does, and names the version it read. While
   * {@link DataStoreTransport.getStamp} still answers an equal stamp, reading the document again would change nothing.
   *
   * @param path - Vault-relative file within this store.
   * @returns The parsed document and its stamp.
   */
  public async readStamped(path: string): Promise<DataStoreStampedDocument> {
    // Taken before the read, so a document rewritten in between keeps an older stamp and is read again.
    const stamp = await this.getStamp(path);
    if (!stamp) {
      return { stamp: null, value: undefined };
    }
    let text: string;
    try {
      text = await this.adapter.read(path);
    } catch (error) {
      if (isFileSystemTimeoutError(error) || await this.adapter.exists(path)) {
        throw error;
      }
      return { stamp: null, value: undefined };
    }
    const size = this.checkSize(text);
    return { stamp: stamp.size === size ? stamp : null, value: decode(path, text) };
  }

  /**
   * Removes a document owned by the caller's device.
   *
   * @param path - Vault-relative file within this store.
   * @returns A promise that resolves after removal.
   */
  public async remove(path: string): Promise<void> {
    this.checkPath(path);
    await this.adapter.remove(path);
  }

  /**
   * Writes a complete document, refusing an oversized write before adapter mutation.
   *
   * @param path - Vault-relative file within this store.
   * @param value - JSON-compatible payload.
   * @returns A promise that resolves once the adapter finishes writing.
   */
  public async write(path: string, value: unknown): Promise<void> {
    this.checkPath(path);
    const text = this.encode(value, path.endsWith('.json'));
    this.checkSize(text);
    await this.ensureParent(path);
    await this.adapter.write(path, text);
  }

  /**
   * Publishes an append-only document: an occupied path is rewritten only when the new list strictly extends the stored one.
   * A reader that sees an older copy sees a prefix, so it applies fewer entries and never a different one.
   *
   * @param path - Vault-relative destination within this store.
   * @param values - JSON-compatible entries; the stored entries must be their prefix.
   * @returns The stamp of the published document, once it is stored or when the stored list is already identical;
   *   `null` when the stored file does not have the published size.
   */
  public async writeAppendOnly(path: string, values: readonly unknown[]): Promise<DataStoreDocumentStamp | null> {
    this.checkPath(path);
    const text = this.encode(values, path.endsWith('.json'));
    const size = this.checkSize(text);
    if (await this.adapter.exists(path)) {
      const stored = await this.readStoredList(path);
      if (stored === null || !isListPrefix(stored, values)) {
        throw new Error('Conflicting immutable data-store document');
      }
      if (stored.length < values.length) {
        await this.adapter.write(path, text);
      }
    } else {
      await this.ensureParent(path);
      await this.adapter.write(path, text);
    }
    const stamp = await this.getStamp(path);
    return stamp?.size === size ? stamp : null;
  }

  /**
   * Publishes an immutable document, accepting only byte-identical retries at an occupied path.
   *
   * @param path - Vault-relative destination within this store.
   * @param value - JSON-compatible payload.
   * @returns A promise that resolves after publication or an identical retry.
   */
  public async writeImmutable(path: string, value: unknown): Promise<void> {
    this.checkPath(path);
    const text = this.encode(value, path.endsWith('.json'));
    this.checkSize(text);
    if (await this.adapter.exists(path)) {
      if (await this.adapter.read(path) !== text) {
        throw new Error('Conflicting immutable data-store document');
      }
      return;
    }
    await this.ensureParent(path);
    await this.adapter.write(path, text);
  }

  /**
   * Publishes bounded immutable chunks before their manifest. Readers verify delivery completeness.
   *
   * The payload is serialized and cut in time slices, each element of its top-level arrays on its own, so a large one
   * never holds the main thread. It must not change until the call resolves.
   *
   * A payload within the snapshot limit is published whole, as every copy of the library reads it. A larger one is
   * published in parts under one manifest, which older copies take for an incomplete snapshot. A payload that cannot be
   * split far enough is refused before anything is written.
   *
   * @param params - Unique base path and snapshot payload.
   * @returns A promise that resolves when the manifest has been published.
   */
  public async writeSnapshot(params: DataStoreTransportWriteSnapshotParams): Promise<void> {
    const parts = await this.cutSnapshot(params.payload, Infinity)
      ?? await this.cutSnapshot(params.payload, Math.min(SNAPSHOT_PART_BYTES, this.maxSnapshotBytes));
    if (!parts) {
      throw new Error(SNAPSHOT_LIMIT_MESSAGE);
    }
    const chunks = parts.flat();
    const hashes: string[] = [];
    for (const chunk of chunks) {
      hashes.push(await digest(chunk));
    }
    const manifest = parts.length === 1
      ? { format: WHOLE_SNAPSHOT_FORMAT, hashes, vector: params.vector }
      : { chunkCounts: parts.map((part) => part.length), format: SPLIT_SNAPSHOT_FORMAT, hashes, vector: params.vector };
    this.checkSize(this.encode(manifest));
    for (const [index, chunk] of chunks.entries()) {
      await this.write(`${params.base}-${String(index)}${this.extension}`, chunk);
    }
    await this.write(`${params.base}${this.extension}`, manifest);
  }

  private checkPath(path: string): void {
    if (!path.startsWith(`${this.root}/`) || !isSafeVaultPath(path)) {
      throw new Error('Data-store path leaves its configured folder');
    }
  }

  private checkSize(text: string): number {
    const size = measureText(text);
    if (size <= this.maxFileBytes) {
      return size;
    }
    const message = `Plugin data store: ${String(size)} bytes exceeds the ${String(this.maxFileBytes)} byte file limit.`;
    showAutoHideNotice(message);
    getObsidianLibDebugger('DataStore')(message);
    throw new Error(message);
  }

  /**
   * Copies one history file and verifies the destination.
   *
   * @param target - Destination transport.
   * @param path - Source path.
   * @param verifiedCopies - Where the verified versions are recorded.
   * @returns `false` when the source vanished before it was read, which a sync tool deleting a retired root causes.
   */
  private async copyHistoryFile(target: DataStoreTransport, path: string, verifiedCopies: Map<string, DataStoreVerifiedCopy>): Promise<boolean> {
    verifiedCopies.delete(path);
    // Each stamp is taken before the read it describes, so a document rewritten in between is looked at again.
    const sourceStamp = await this.getStamp(path);
    let text: string;
    try {
      text = await this.adapter.read(path);
    } catch (error) {
      if (isFileSystemTimeoutError(error) || await this.adapter.exists(path)) {
        throw error;
      }
      getObsidianLibDebugger('DataStore')(`Skipped a history file that vanished while it was copied: ${path}`);
      return false;
    }
    this.checkSize(text);
    target.checkSize(text);
    const destination = target.getCopyPath(this, path);
    let destinationStamp = await target.getStamp(destination);
    let copied: null | string = null;
    let isCopyLonger = false;
    if (destinationStamp) {
      copied = await target.adapter.read(destination);
      isCopyLonger = copied !== text && !await this.copyOverDifferentHistory(target, path, destination, text);
    } else {
      await target.ensureParent(destination);
      await target.adapter.write(destination, text);
    }
    if (copied === null || (copied !== text && !isCopyLonger)) {
      destinationStamp = await target.getStamp(destination);
      copied = await target.adapter.read(destination);
      if (copied !== text) {
        throw new Error('Data-store history copy failed verification');
      }
    }
    if (sourceStamp?.size === measureText(text) && destinationStamp?.size === measureText(copied)) {
      verifiedCopies.set(path, { destination: destinationStamp, source: sourceStamp });
    }
    return true;
  }

  /**
   * Reconciles a destination whose bytes differ from the source. Only a journal segment may differ, because it grows
   * while its device writes it, so either copy may be the older prefix of the other; anything else is a conflict.
   *
   * @param target - Destination transport.
   * @param path - Source path.
   * @param destination - Destination path.
   * @param text - Source bytes.
   * @returns Whether the source was written over the destination, which must then be verified.
   */
  private async copyOverDifferentHistory(target: DataStoreTransport, path: string, destination: string, text: string): Promise<boolean> {
    const source = JOURNAL_SEGMENT_REG_EXP.test(path) ? await this.readStoredList(path) : null;
    const copied = source === null ? null : await target.readStoredList(destination);
    if (source === null || copied === null) {
      throw new Error('Conflicting immutable data-store history');
    }
    if (isListPrefix(source, copied)) {
      return false;
    }
    if (!isListPrefix(copied, source)) {
      throw new Error('Conflicting immutable data-store history');
    }
    await target.adapter.write(destination, text);
    return true;
  }

  /**
   * Serializes a payload and cuts it into chunks whose documents fill the file limit without passing it.
   *
   * @param payload - JSON-compatible snapshot.
   * @param partBytes - The size at which a new part starts, or `Infinity` for a single part.
   * @returns The chunks of each part, whose concatenation is the part's JSON, or `null` when a part passes the snapshot
   *   limit.
   */
  private async cutSnapshot(payload: unknown, partBytes: number): Promise<null | string[][]> {
    const cutter = new SnapshotCutter(this.maxFileBytes - this.measure(''), partBytes, this.maxSnapshotBytes);
    await forEachInTimeSlices(cutter.readPieces(payload), (piece) => {
      cutter.add(piece);
    });
    cutter.closePart();
    return cutter.isTooLarge ? null : cutter.parts;
  }

  private encode(value: unknown, isJson = this.extension === '.json'): string {
    const json = JSON.stringify(value);
    if (json === undefined) {
      throw new Error('Data-store payload must be JSON-compatible');
    }
    return isJson ? JSON.stringify({ format: 1, payload: value }) : `${DOCUMENT_PREFIX}${json}${DOCUMENT_SUFFIX}`;
  }

  private async ensureParent(path: string): Promise<void> {
    const parts = path.split('/');
    parts.pop();
    let folder = '';
    for (const part of parts) {
      folder = folder ? `${folder}/${part}` : part;
      if (!await this.adapter.exists(folder)) {
        try {
          await this.adapter.mkdir(folder);
        } catch (error) {
          if (isFileSystemTimeoutError(error) || !await this.adapter.exists(folder)) {
            throw error;
          }
        }
      }
    }
  }

  private getCopyPath(source: DataStoreTransport, path: string): string {
    return this.root + path.slice(source.root.length);
  }

  /**
   * Checks whether every file of a group and its copy are still the versions last verified.
   *
   * @param target - Destination transport.
   * @param group - Source paths.
   * @param verifiedCopies - The verified versions by source path.
   * @returns Whether copying the group again would change nothing.
   */
  private async isGroupVerified(target: DataStoreTransport, group: readonly string[], verifiedCopies: ReadonlyMap<string, DataStoreVerifiedCopy>): Promise<boolean> {
    for (const path of group) {
      const copy = verifiedCopies.get(path);
      if (!copy || !await this.isUnchanged(path, copy.source) || !await target.isUnchanged(target.getCopyPath(this, path), copy.destination)) {
        return false;
      }
    }
    return true;
  }

  private async readStoredList(path: string): Promise<null | unknown[]> {
    let value: unknown;
    try {
      value = await this.read(path);
    } catch (error) {
      // A busy vault says nothing about the document, so it must not read as a conflicting one.
      if (isFileSystemTimeoutError(error)) {
        throw error;
      }
      return null;
    }
    return Array.isArray(value) ? value : null;
  }
}

/**
 * Looks a path up without `DataAdapter.exists`, which answers `false` for a locked or denied path too. A write that
 * trusted that answer could replace a stored document nobody compared.
 *
 * @param adapter - The vault adapter.
 * @param path - Vault-relative path.
 * @returns Whether the path exists; rejects when the disk cannot tell.
 */
async function checkExists(adapter: DataAdapter, path: string): Promise<boolean> {
  return await adapter.stat(path) !== null;
}

/**
 * Wraps an adapter so that each call is repeated while the busy vault times it out. Every call is safe to repeat: a
 * write sends the same bytes again, and Obsidian creates folders recursively.
 *
 * @param adapter - The vault adapter.
 * @returns The retrying calls.
 */
function createRetryingAdapter(adapter: DataAdapter): DataStoreTransportAdapter {
  return {
    exists: async (path) => await retry('Look up', path, () => checkExists(adapter, path)),
    list: async (path) => await retry('List', path, () => adapter.list(path)),
    mkdir: async (path): Promise<void> => {
      await retry('Create', path, () => adapter.mkdir(path));
    },
    read: async (path) => await retry('Read', path, () => adapter.read(path)),
    remove: async (path): Promise<void> => {
      await retry('Remove', path, async () => {
        try {
          await adapter.remove(path);
        } catch (error) {
          // The disk may have finished a removal Obsidian stopped waiting for, so an absent file is a removed one.
          if (isFileSystemTimeoutError(error) || await checkExists(adapter, path)) {
            throw error;
          }
        }
      });
    },
    stat: async (path) => await retry('Look up', path, () => adapter.stat(path)),
    write: async (path, data): Promise<void> => {
      await retry('Write', path, () => adapter.write(path, data));
    }
  };
}

/**
 * Decodes a fenced Markdown or version-one JSON document.
 *
 * @param path - Its path, whose extension names the encoding.
 * @param text - Its text.
 * @returns Parsed JSON, or `undefined` for an incomplete document.
 */
function decode(path: string, text: string): unknown {
  if (path.endsWith('.json')) {
    let document: unknown;
    try {
      document = JSON.parse(text);
    } catch {
      return undefined;
    }
    if (typeof document !== 'object' || document === null || !('format' in document) || document.format !== 1 || !('payload' in document)) {
      throw new Error('Invalid JSON data-store document');
    }
    return document.payload;
  }
  if (!text.startsWith(DOCUMENT_PREFIX) || !text.endsWith(DOCUMENT_SUFFIX)) {
    return undefined;
  }
  const parsed: unknown = JSON.parse(text.slice(DOCUMENT_PREFIX.length, -DOCUMENT_SUFFIX.length));
  return parsed;
}

async function digest(text: string): Promise<string> {
  // eslint-disable-next-line obsidian-dev-toolkit/prefer-active-window -- realm-independent, and the main window outlives every popout
  const hash = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((byte) => byte.toString(HEX_RADIX).padStart(HEX_BYTE_LENGTH, '0')).join('');
}

function isChunkCounts(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((count: unknown) => Number.isSafeInteger(count) && Number(count) > 0);
}

function isHashList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every((hash: unknown) => typeof hash === 'string');
}

function isListPrefix(prefix: readonly unknown[], list: readonly unknown[]): boolean {
  return prefix.length <= list.length && prefix.every((value, index) => JSON.stringify(value) === JSON.stringify(list[index]));
}

function isSafeVaultPath(path: string): boolean {
  return path.split('/').every((part) => part.length > 0 && part !== '.' && part !== '..' && !/[<>:"\\|?*\p{Control}]|[. ]$/u.test(part));
}

/**
 * Checks for a snapshot manifest of a format this copy reads.
 *
 * @param value - Parsed JSON.
 * @returns Whether it is one; its other members are not checked.
 */
function isSnapshotManifest(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && 'format' in value
    && (value.format === WHOLE_SNAPSHOT_FORMAT || value.format === SPLIT_SNAPSHOT_FORMAT);
}

/**
 * Rebuilds a payload from its parts: an array that continues in a later part is one array again.
 *
 * @param parts - The parsed parts, in order.
 * @returns The payload.
 */
function joinSnapshotParts(parts: readonly unknown[]): unknown {
  const members = new Map<string>();
  for (const part of parts) {
    if (typeof part !== 'object' || part === null) {
      throw new Error('Invalid data-store snapshot part');
    }
    for (const [key, member] of Object.entries(part)) {
      const started = members.get(key);
      if (!Array.isArray(started) || !Array.isArray(member)) {
        members.set(key, member);
        continue;
      }
      for (const element of member) {
        started.push(element);
      }
    }
  }
  return Object.fromEntries(members);
}

/**
 * Counts the bytes one character of JSON text takes once that text is itself stored as a JSON string.
 *
 * `JSON.stringify` escapes control characters and lone surrogates, so its output holds neither, and the only
 * characters escaped a second time are the quote and the backslash.
 *
 * @param codePoint - The character's code point.
 * @returns UTF-8 bytes, escape included.
 */
function measureEscapedCodePoint(codePoint: number): number {
  if (codePoint <= MAX_ONE_BYTE_CODE_POINT) {
    return codePoint === QUOTE_CODE_POINT || codePoint === BACKSLASH_CODE_POINT ? ESCAPED_BYTES : 1;
  }
  if (codePoint <= MAX_TWO_BYTE_CODE_POINT) {
    return TWO_BYTES;
  }
  return codePoint <= MAX_THREE_BYTE_CODE_POINT ? THREE_BYTES : SURROGATE_PAIR_BYTES;
}

function measureText(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * Reads the layout of a snapshot from its manifest.
 *
 * @param value - Parsed JSON.
 * @returns The layout, or `null` for an incomplete manifest or one of an unknown format.
 */
function parseSnapshotManifest(value: unknown): null | SnapshotManifest {
  if (!isSnapshotManifest(value)) {
    return null;
  }
  const hashes = value['hashes'];
  if (!isHashList(hashes)) {
    return null;
  }
  const chunkCounts = value['format'] === WHOLE_SNAPSHOT_FORMAT ? [hashes.length] : value['chunkCounts'];
  if (!isChunkCounts(chunkCounts)) {
    return null;
  }
  const total = chunkCounts.reduce((sum, count) => sum + count, 0);
  return total === hashes.length ? { chunkCounts, hashes } : null;
}

async function retry<T>(verb: string, path: string, operationFunction: () => Promise<T>): Promise<T> {
  return await retryOnFileSystemTimeout({ operationFunction, operationName: `${verb} '${path}'` });
}

/**
 * Splits `JSON.stringify` of a snapshot into pieces, so no single call serializes the whole store.
 *
 * @param value - JSON-compatible payload.
 * @param hasRoomFor - Whether the current part can take a text without passing its size. Otherwise a new part starts,
 *   unless the current one is still empty.
 * @yields {null | string} Pieces whose concatenation is what `JSON.stringify(value)` answers: every element of an array
 *   directly inside the payload is one, and so is every other member. `null` starts a new part: an object of its own
 *   that holds the next members, the rest of an unfinished array first.
 */
function* stringifyInPieces(value: unknown, hasRoomFor: (text: string) => boolean): Generator<null | string, void> {
  if (Object.prototype.toString.call(value) !== '[object Object]' || 'toJSON' in (value as object)) {
    const json = JSON.stringify(value);
    if (json === undefined) {
      throw new Error('Snapshot must be JSON-compatible');
    }
    yield json;
    return;
  }
  yield '{';
  let separator = '';
  for (const [key, member] of Object.entries(value as object)) {
    const name = JSON.stringify(key);
    const json = Array.isArray(member) ? '[]' : JSON.stringify(member);
    if (json === undefined) {
      continue;
    }
    if (separator && !hasRoomFor(`,${name}:${json}}`)) {
      yield '}';
      yield null;
      yield '{';
      separator = '';
    }
    if (!Array.isArray(member)) {
      yield `${separator}${name}:${json}`;
      separator = ',';
      continue;
    }
    yield `${separator}${name}:[`;
    let elementSeparator = '';
    for (const element of member) {
      const elementJson = JSON.stringify(element) ?? 'null';
      if ((separator || elementSeparator) && !hasRoomFor(`,${elementJson}]}`)) {
        yield ']}';
        yield null;
        yield `{${name}:[`;
        separator = '';
        elementSeparator = '';
      }
      yield `${elementSeparator}${elementJson}`;
      elementSeparator = ',';
    }
    yield ']';
    separator = ',';
  }
  yield '}';
}
