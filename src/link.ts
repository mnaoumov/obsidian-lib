/**
 * @file
 *
 * This module provides utilities for handling and updating links within Obsidian vaults. It includes
 * functions to split paths, update links in files, and generate markdown links with various options.
 */

import type { MaybeReturn } from '@mnaoumov/typescript-lib/type';
import type {
  App,
  CachedMetadata,
  Reference,
  ReferenceLinkCache,
  TFile
} from 'obsidian';
import type { Promisable } from 'type-fest';

import { abortSignalNever } from '@mnaoumov/typescript-lib/abort-controller';
import {
  normalizeOptionalProperties,
  removeUndefinedProperties
} from '@mnaoumov/typescript-lib/object-utils';
import {
  basename,
  dirname,
  extname,
  join,
  relative
} from '@mnaoumov/typescript-lib/path';
import {
  normalizeString,
  replaceAll,
  trimEnd
} from '@mnaoumov/typescript-lib/string';
import {
  assertNever,
  assertNonNullable,
  ensureNonNullable
} from '@mnaoumov/typescript-lib/type-guards';
import {
  encodeUrl,
  normalizeFileUrl
} from '@mnaoumov/typescript-lib/url';
import {
  InternalPluginName,
  isReferenceCache
} from '@obsidian-typings/obsidian-public-latest/implementations';
import {
  normalizePath,
  parseLinktext
} from 'obsidian';

import type { FileChange } from './file-change.ts';
import type {
  GetFileParams,
  PathOrFile
} from './file-system.ts';
import type { GetFolderNoteFolderParams } from './folder-note.ts';
import type { LinkUpdateProgressReporter } from './link-update-progress.ts';
import type {
  CanvasReference,
  OffsetRange
} from './reference.ts';
import type { ProcessOptions } from './vault.ts';

import { getCanvasReferencesFromContent } from './canvas.ts';
import { getObsidianLibDebugger } from './debug.ts';
import {
  applyContentChanges,
  applyFileChanges,
  isContentChange
} from './file-change.ts';
import { retryOnFileSystemTimeout } from './file-system-timeout.ts';
import {
  getFile,
  getPath,
  isCanvasFile,
  isMarkdownFile,
  MARKDOWN_FILE_EXTENSION
} from './file-system.ts';
import {
  FolderNoteLocation,
  getFolderNoteFolder,
  resolveFolderNoteConfig
} from './folder-note.ts';
import {
  getBacklinksForFileSafe,
  getCacheSafe,
  getReferences,
  parseMetadata,
  registerFiles
} from './metadata-cache.ts';
import { getObsidianLibState } from './obsidian-lib-state.ts';
import {
  getNewLinkFormat,
  shouldUseWikilinks
} from './obsidian-settings.ts';
import {
  escapeAlias,
  isParseLinkFrontmatterReference,
  isParseLinkReference,
  parseLink
} from './parse-link.ts';
import { isPositionInOffsetRange } from './position.ts';
import { referenceDefinitionToFileChange } from './reference-definition.ts';
import {
  getReferenceLinkText,
  isCanvasFileNodeReference,
  isReferenceInHeading,
  isReferenceInOffsetRange,
  referenceToFileChange
} from './reference.ts';

/**
 * Matches the Obsidian size an embed alias ends in (`<name>|532`, `<name>|532x400`, or `<name>\|532` inside a table),
 * divider included. The first position where it matches up to the end is the LAST divider followed by a size.
 */
const EMBED_ALIAS_SIZE_SUFFIX_REG_EXP = /\\?\|\d+(?:x\d+)?$/;

const ESCAPED_WIKILINK_DIVIDER = String.raw`\|`;

/**
 * Matches a wikilink divider together with the backslash escaping it, if any. A lookbehind would say "unescaped"
 * directly, but it is a syntax error on iOS before 16.4, below the iOS 15 Obsidian mobile still supports.
 * Replacing every match with an escaped divider leaves an escaped one as it was and escapes a bare one.
 */
const OPTIONALLY_ESCAPED_WIKILINK_DIVIDER_REGEXP = /\\?\|/g;

/**
 * Tests for a wikilink divider no backslash escapes. Not global, so a `test` keeps no `lastIndex` between calls.
 */
const UNESCAPED_WIKILINK_DIVIDER_REGEXP = /(?:^|[^\\])\|/;

/**
 * Tests for what a wikilink alias cannot hold: `]]` closes the link early, and a line break ends it.
 */
const WIKILINK_ALIAS_UNSAFE_REG_EXP = /\]\]|[\r\n]/;

/**
 * The link identity key provider each snapshot was built with. Kept beside the snapshot rather than in it, so a
 * snapshot stays a plain map and the one function that keyed it is also the one that looks it up — passing a
 * provider to only one of {@link buildBacklinksSnapshot} and {@link editBacklinksSnapshot} used to leave every
 * link unmatched, and the edit rewrote nothing without a word.
 */
const snapshotReferenceIdentityKeyProviders = new WeakMap<BacklinksSnapshot<unknown>, (reference: Reference) => string>();

/**
 * A format of the link path.
 */
export enum LinkPathFormat {
  /**
   * Use the absolute path in the vault.
   *
   * @example `[[path/from/the/vault/root/target]]`
   */
  AbsolutePathInVault = 'AbsolutePathInVault',

  /**
   * Use the default link path format defined in Obsidian settings.
   */
  ObsidianSettingsDefault = 'ObsidianSettingsDefault',

  /**
   * Use the relative path to the source.
   *
   * @example `[[../../relative/path/to/target]]`
   */
  RelativePathToTheSource = 'RelativePathToTheSource',

  /**
   * Use the shortest path when possible.
   *
   * @example `[[shortest-path-to-target]]`
   */
  ShortestPathWhenPossible = 'ShortestPathWhenPossible'
}

/**
 * A syntax of the link: wikilink or Markdown.
 */
export enum LinkSyntax {
  /**
   * Force the link to use the Markdown syntax.
   *
   * @example `[alias](path/to/target.md)`
   */
  Markdown = 'Markdown',

  /**
   * Use the default link syntax defined in Obsidian settings.
   */
  ObsidianSettingsDefault = 'ObsidianSettingsDefault',

  /**
   * Preserve the existing link syntax.
   */
  PreserveExisting = 'PreserveExisting',

  /**
   * Force the link to use the wikilink syntax.
   *
   * @example `[[path/to/target]]`
   * @example `[[path/to/target|alias]]`
   */
  Wikilink = 'Wikilink'
}

enum FinalLinkPathFormat {
  AbsolutePathInVault = 'AbsolutePathInVault',
  RelativePathToTheSource = 'RelativePathToTheNote',
  ShortestPathWhenPossible = 'ShortestPathWhenPossible'
}

/**
 * Params passed to the link converter of {@link editBacklinksSnapshot}.
 *
 * @typeParam TPayload - The payload recorded for each reference when the snapshot was built.
 */
export interface BacklinkConversionParams<TPayload> {
  /**
   * The payload captured for the link when the snapshot was built.
   *
   * `undefined` when the link is not in the snapshot, which can only happen if
   * {@link EditBacklinksSnapshotParams.shouldVisitUnmatchedReferences} is `true`.
   */
  readonly payload: TPayload | undefined;

  /**
   * The reference being converted.
   */
  readonly reference: Reference;

  /**
   * The path of the note holding the link.
   */
  readonly sourcePath: string;
}

/**
 * The minimal shape {@link buildBacklinksSnapshot} reads a set of backlinks from.
 *
 * Both a `CustomArrayDict<Reference>` — what
 * {@link ../obsidian/metadata-cache!getBacklinksForFileSafe | getBacklinksForFileSafe} returns — and a plain
 * `Map<string, Reference[]>` satisfy it, so a caller can pass either without converting first.
 */
export interface BacklinksLike {
  /**
   * Returns the links the note at `key` holds, or a nullish value when it holds none.
   *
   * @param key - The path of the backlink-holding note.
   * @returns The links, or a nullish value.
   */
  // eslint-disable-next-line typescript-dev-toolkit/no-undefined-return-type -- Mirrors `Map.get`, which a caller passes as is.
  readonly get: (key: string) => null | readonly Reference[] | undefined;

  /**
   * Returns the paths of the backlink-holding notes.
   *
   * @returns The paths.
   */
  readonly keys: () => Iterable<string>;
}

/**
 * A captured snapshot of a set of backlinks: the path of each backlink-holding note, mapped to the identity
 * keys of that note's own links to the target(s), each mapped to the payload recorded for it.
 *
 * The snapshot exists so that the fetch and the rewrite can happen at different moments. A rename invalidates
 * the metadata cache for the old path, so a caller that rewrites links **after** renaming has to capture the
 * backlinks **before** — which is why {@link editBacklinksSnapshot} takes a snapshot rather than a path.
 *
 * The payload is whatever the caller needs to remember per reference. It is `undefined` for a single-target
 * rewrite (the target is implied), and the old target's path for a multi-target one, where one note's references
 * may point at several files that all moved and each reference has to be resolved to its own new path.
 *
 * @typeParam TPayload - The payload recorded for each reference.
 */
export type BacklinksSnapshot<TPayload> = ReadonlyMap<string, ReadonlyMap<string, TPayload>>;

/**
 * Params for {@link buildBacklinksSnapshot}.
 *
 * @typeParam TPayload - The payload recorded for each reference.
 */
export interface BuildBacklinksSnapshotParams<TPayload> {
  /**
   * The backlinks to record.
   */
  readonly backlinks: BacklinksLike;

  /**
   * Rewrites the path of a backlink-holding note as it will be **after** the operation.
   *
   * A note that holds a backlink can itself be renamed or moved by the same operation — including the
   * renamed note's own self-links. Remapping here keys the snapshot by the path the rewrite will actually
   * open.
   *
   * @default the identity function
   */
  readonly pathRemapper?: (backlinkPath: string) => string;

  /**
   * Produces the payload to record for a link. See {@link BacklinksSnapshot} for what a payload is for.
   *
   * @param reference - The reference being recorded.
   * @returns The payload.
   */
  readonly payloadProvider: (reference: Reference) => TPayload;

  /**
   * Computes the identity key of a link.
   *
   * The snapshot remembers it, so {@link editBacklinksSnapshot} looks the links up with the same function
   * without being told. When {@link BuildBacklinksSnapshotParams.target} was built with a provider, omitting
   * this reuses that one, and passing a different one throws: a snapshot keyed by two functions matches
   * nothing.
   *
   * @default the provider `target` was built with, else `JSON.stringify`
   */
  readonly referenceIdentityKeyProvider?: (reference: Reference) => string;

  /**
   * An existing snapshot to merge into, so several sets of backlinks can be accumulated into one.
   *
   * Merging is what makes a single rewrite pass per note possible when a note links to several moved
   * targets: without it, calling the rewrite once per target would open — and write — the same note
   * repeatedly.
   *
   * When omitted, a new snapshot is created.
   */
  readonly target?: MutableBacklinksSnapshot<TPayload>;
}

/**
 * Params for {@link convertLink}.
 */
export interface ConvertLinkParams {
  /**
   * An Obsidian app instance.
   */
  readonly app: App;

  /**
   * Whether to allow an empty alias for embeds.
   *
   * Applicable only if the result link syntax is {@link LinkSyntax.Markdown}.
   *
   * If `true`: `![](foo.png)`.
   *
   * If `false`: `![foo](foo.png)`.
   *
   * @default `true`
   */
  readonly isEmptyEmbedAliasAllowed?: boolean;

  /**
   * A format of the link path.
   */
  readonly linkPathFormat?: LinkPathFormat;

  /**
   * A syntax of the link: wikilink or Markdown.
   */
  readonly linkSyntax?: LinkSyntax;

  /**
   * A source file containing the link.
   */
  readonly newSourcePathOrFile: PathOrFile;

  /**
   * An old path of the link.
   */
  readonly oldSourcePathOrFile?: PathOrFile;

  /**
   * The reference whose link is converted.
   */
  readonly reference: Reference;

  /**
   * Whether to escape the alias.
   *
   * Applicable only if the result link syntax is {@link LinkSyntax.Markdown}.
   *
   * If `true`: `[\*\*alias\*\*](link.md)`.
   *
   * If `false`: `[**alias**](link.md)`.
   *
   * @default `false`
   */
  readonly shouldEscapeAlias?: boolean;

  /**
   * Whether to include the attachment extension in the embed alias.
   *
   * Applicable only if {@link isEmptyEmbedAliasAllowed} is `false`.
   *
   * If `true`: `[foo.png](foo.png)`.
   *
   * If `false`: `[foo](foo.png)`.
   *
   * @default `false`
   */
  readonly shouldIncludeAttachmentExtensionToEmbedAlias?: boolean;

  /**
   * Whether to update file name alias.
   *
   * @default `true`
   */
  readonly shouldUpdateFileNameAlias?: boolean;

  /**
   * Indicates if the link should use angle brackets.
   *
   * Applicable only if {@link linkSyntax} is {@link LinkSyntax.Markdown}.
   *
   * If `true`: `[alias](<path with spaces.md>)`.
   *
   * If `false`: `[alias](path%20with%20spaces.md)`.
   *
   * @default `false`
   */
  readonly shouldUseAngleBrackets?: boolean;

  /**
   * Indicates if the link should use a leading dot.
   *
   * Applicable only if {@link linkPathFormat} is {@link LinkPathFormat.RelativePathToTheSource}.
   *
   * If `true`: `[[./relative/path/to/target]]`
   *
   * If `false`: `[[relative/path/to/target]]`
   *
   * @default `false`
   */
  readonly shouldUseLeadingDotForRelativePaths?: boolean;

  /**
   * Indicates if the link should use a leading slash.
   *
   * Applicable only if {@link linkPathFormat} is {@link LinkPathFormat.AbsolutePathInVault}.
   *
   * If `true`: `[[/absolute/path/to/target]]`
   *
   * If `false`: `[[absolute/path/to/target]]`
   *
   * @default `false`
   */
  readonly shouldUseLeadingSlashForAbsolutePaths?: boolean;

  /**
   * The frontmatter property whose value becomes the default alias of a link to a Markdown note.
   *
   * Applies only while the file-name alias is updated: an alias equal to the old base name becomes the property's value,
   * and an alias-less wikilink gets it as described for {@link GenerateMarkdownLinkParams.titleProperty}.
   *
   * @default `''`
   */
  readonly titleProperty?: string;
}

/**
 * Options for {@link editBacklinks}.
 */
export type EditBacklinksOptions = ProcessOptions;

/**
 * Parameters for {@link editBacklinks}.
 */
export interface EditBacklinksParams extends EditBacklinksOptions {
  /**
   * The Obsidian application instance.
   */
  readonly app: App;

  /**
   * An optional reporter invoked once per backlink file after its links are updated, with the running
   * count of processed files and the total. When omitted, no progress is reported.
   */
  readonly linkUpdateProgressReporter?: LinkUpdateProgressReporter;

  /**
   * The path or file to edit the backlinks for.
   */
  readonly pathOrFile: PathOrFile;

  /**
   * The function that converts each reference: it returns the new link text, or `null` (or nothing) to leave the link unchanged.
   */
  readonly referenceConverter: (reference: Reference) => Promisable<MaybeReturn<null | string>>;
}

/**
 * Options for {@link editBacklinksSnapshot}.
 */
export type EditBacklinksSnapshotOptions = ProcessOptions;

/**
 * Parameters for {@link editBacklinksSnapshot}.
 *
 * @typeParam TPayload - The payload recorded for each reference when the snapshot was built.
 */
export interface EditBacklinksSnapshotParams<TPayload> extends EditBacklinksSnapshotOptions {
  /**
   * The Obsidian application instance.
   */
  readonly app: App;

  /**
   * An optional reporter invoked once per backlink file after its links are updated, with the running
   * count of processed files and the total. When omitted, no progress is reported.
   */
  readonly linkUpdateProgressReporter?: LinkUpdateProgressReporter;

  /**
   * The function that converts each reference: it returns the new link text, or `null` (or nothing) to leave the link unchanged.
   */
  readonly referenceConverter: (params: BacklinkConversionParams<TPayload>) => Promisable<MaybeReturn<null | string>>;

  /**
   * Computes the identity key of a link.
   *
   * Leave it out for a snapshot made by {@link buildBacklinksSnapshot}: the snapshot carries the provider it was
   * built with, and that one is used. Passing a different one throws, because the snapshot is keyed by the
   * other and not a single link would match — the edit would complete and rewrite nothing. It is needed only
   * for a snapshot assembled by hand.
   *
   * @default the provider the snapshot was built with, else `JSON.stringify`
   */
  readonly referenceIdentityKeyProvider?: (reference: Reference) => string;

  /**
   * Whether the converter is also shown links that are **not** in the snapshot, with an `undefined`
   * {@link BacklinkConversionParams.payload}.
   *
   * The default filters them out, which is what a plain rename wants: a link absent from the snapshot was
   * either never the caller's to rewrite, or has already been rewritten by someone else. Set this to `true`
   * only when the caller has its own reason to look at them — a widened match of its own, or logging a skip
   * that would otherwise be silent.
   *
   * @default `false`
   */
  readonly shouldVisitUnmatchedReferences?: boolean;

  /**
   * The captured backlinks to edit.
   */
  readonly snapshot: BacklinksSnapshot<TPayload>;
}

/**
 * Parameters for {@link editReferencesInContent}.
 */
export interface EditReferencesInContentParams {
  /**
   * The abort signal to control the execution of the function.
   */
  readonly abortSignal?: AbortSignal;

  /**
   * The Obsidian application instance.
   */
  readonly app: App;

  /**
   * The content to edit the links in.
   */
  readonly content: string;

  /**
   * A range within {@link EditReferencesInContentParams.content}, in character offsets, restricting the pass to
   * the links inside it. When omitted, every link is visited.
   *
   * A link is edited only when it is **fully contained** in the range; one that merely overlaps it is left
   * alone, because rewriting part of a link corrupts it. Both bounds are inclusive, so a range whose
   * offsets coincide exactly with a link's does include that link.
   *
   * A reference that carries no position within the content — a frontmatter link, a multi-link frontmatter
   * value entry, or any canvas reference — is never in range and is skipped whenever a range is supplied.
   *
   * @default `undefined`
   */
  readonly offsetRange?: OffsetRange;

  /**
   * The function that converts each reference: it returns the new link text, or `null` (or nothing) to leave the link unchanged.
   */
  readonly referenceConverter: (reference: Reference) => Promisable<MaybeReturn<null | string>>;

  /**
   * The function that returns the new destination of each reference-style link definition
   * (`[id]: destination "title"`). Obsidian reports those in `CachedMetadata.referenceLinks`, not among the
   * references {@link EditReferencesInContentParams.referenceConverter} receives, so without this function they
   * are never edited.
   *
   * It returns the destination unescaped, in the form of `ReferenceLinkCache.link`, or `undefined` to leave the
   * definition unchanged. Only the destination is rewritten: the id, the title, the angle brackets and every use
   * of the definition (`[text][id]`, `[id]`) stay as written. A definition whose content no longer matches its
   * metadata is left unchanged. See {@link referenceDefinitionToFileChange}.
   *
   * The offset range applies to the definition's whole position. The heading skip and
   * {@link EditReferencesInContentParams.shouldSkipReference} do not apply, since a definition is never in a
   * heading and is not a `Reference`.
   *
   * @default `undefined`, which leaves every definition unchanged
   */
  readonly referenceDefinitionConverter?: (definition: ReferenceLinkCache) => Promisable<MaybeReturn<null | string>>;

  /**
   * Whether to also edit external links parsed from the note body. When `true`, the converter also
   * receives references for external links.
   *
   * @default `false`
   */
  readonly shouldEditExternalLinks?: boolean;

  /**
   * Whether to also edit external links parsed from frontmatter values. When `true`, the converter also
   * receives references for frontmatter external links.
   *
   * @default `false`
   */
  readonly shouldEditFrontmatterExternalLinks?: boolean;

  /**
   * Whether to also edit external links parsed from multi-link (multi-value) frontmatter values. When
   * `true`, the converter also receives references for each external link within a multi-link frontmatter
   * value (each located by its offsets, so only that link is spliced back in place).
   *
   * @default `false`
   */
  readonly shouldEditMultiValueFrontmatterExternalLinks?: boolean;

  /**
   * A predicate choosing links to leave unchanged: for each reference it returns `true` for, the converter is
   * not called, so the link stays byte-for-byte as written — its path, style, angle brackets and leading dot
   * included. Use it to exclude links the caller decides on, for example by their resolved target path.
   *
   * Applied after the {@link isReferenceInHeading | heading} skip and the offset range.
   *
   * `null` behaves like an absent key, so a predicate factory that returns `null` when nothing is excluded can be
   * passed straight through.
   *
   * @default `undefined`
   */
  readonly shouldSkipReference?: ((reference: Reference) => boolean) | null;

  /**
   * Whether to leave every link inside a heading unchanged: the converter is not called for it, so it stays
   * byte-for-byte as written. A link in a heading is part of the heading's text, so rewriting it changes
   * that text and breaks every `#heading` subpath pointing at the heading. See {@link isReferenceInHeading}.
   *
   * @default `false`
   */
  readonly shouldSkipReferencesInHeadings?: boolean;
}

/**
 * Options for {@link editReferences}.
 */
export type EditReferencesOptions = ProcessOptions;

/**
 * Parameters for {@link editReferences}.
 */
export interface EditReferencesParams extends EditReferencesOptions {
  /**
   * The Obsidian application instance.
   */
  readonly app: App;

  /**
   * A range within the file's content, in character offsets, restricting the pass to the links inside it.
   * When omitted, every link is visited.
   *
   * A link is edited only when it is **fully contained** in the range; one that merely overlaps it is left
   * alone, because rewriting part of a link corrupts it. Both bounds are inclusive, so a range whose
   * offsets coincide exactly with a link's does include that link.
   *
   * A reference that carries no position within the file's content — a frontmatter link, a multi-link
   * frontmatter value entry, or any canvas reference — is never in range and is skipped whenever a range is
   * supplied.
   *
   * The offsets are into the content this function reads from the vault. Before reading, it saves any
   * unsaved editor buffer for the file, so a range taken from an open editor via `Editor.posToOffset` is
   * valid. The caller owns only the case where the buffer changes between computing the range and this
   * call.
   *
   * @default `undefined`
   */
  readonly offsetRange?: OffsetRange;

  /**
   * The path or file to edit the links for.
   */
  readonly pathOrFile: PathOrFile;

  /**
   * The function that converts each reference: it returns the new link text, or `null` (or nothing) to leave the link unchanged.
   */
  readonly referenceConverter: (reference: Reference) => Promisable<MaybeReturn<null | string>>;

  /**
   * The function that returns the new destination of each reference-style link definition
   * (`[id]: destination "title"`). Obsidian reports those in `CachedMetadata.referenceLinks`, not among the
   * references {@link EditReferencesParams.referenceConverter} receives, so without this function they are never
   * edited.
   *
   * It returns the destination unescaped, in the form of `ReferenceLinkCache.link`, or `undefined` to leave the
   * definition unchanged. Only the destination is rewritten: the id, the title, the angle brackets and every use
   * of the definition (`[text][id]`, `[id]`) stay as written. A definition whose content no longer matches its
   * metadata is left unchanged. See {@link referenceDefinitionToFileChange}. A canvas file has no definitions.
   *
   * The offset range applies to the definition's whole position. The heading skip and
   * {@link EditReferencesParams.shouldSkipReference} do not apply, since a definition is never in a heading and is
   * not a `Reference`.
   *
   * @default `undefined`, which leaves every definition unchanged
   */
  readonly referenceDefinitionConverter?: (definition: ReferenceLinkCache) => Promisable<MaybeReturn<null | string>>;

  /**
   * Whether to also edit external links parsed from the note body. When `true`, the converter also
   * receives references for external links.
   *
   * @default `false`
   */
  readonly shouldEditExternalLinks?: boolean;

  /**
   * Whether to also edit external links parsed from frontmatter values. When `true`, the converter also
   * receives references for frontmatter external links.
   *
   * @default `false`
   */
  readonly shouldEditFrontmatterExternalLinks?: boolean;

  /**
   * Whether to also edit external links parsed from multi-link (multi-value) frontmatter values. When
   * `true`, the converter also receives references for each external link within a multi-link frontmatter
   * value (each located by its offsets, so only that link is spliced back in place).
   *
   * @default `false`
   */
  readonly shouldEditMultiValueFrontmatterExternalLinks?: boolean;

  /**
   * A predicate choosing links to leave unchanged: for each reference it returns `true` for, the converter is
   * not called, so the link stays byte-for-byte as written — its path, style, angle brackets and leading dot
   * included. Use it to exclude links the caller decides on, for example by their resolved target path.
   *
   * Applied after the {@link isReferenceInHeading | heading} skip and the offset range.
   *
   * `null` behaves like an absent key, so a predicate factory that returns `null` when nothing is excluded can be
   * passed straight through.
   *
   * @default `undefined`
   */
  readonly shouldSkipReference?: ((reference: Reference) => boolean) | null;

  /**
   * Whether to leave every link inside a heading unchanged: the converter is not called for it, so it stays
   * byte-for-byte as written. A link in a heading is part of the heading's text, so rewriting it changes
   * that text and breaks every `#heading` subpath pointing at the heading. See {@link isReferenceInHeading}.
   *
   * @default `false`
   */
  readonly shouldSkipReferencesInHeadings?: boolean;
}

/**
 * Parameters for {@link extractReferenceFile}.
 */
export interface ExtractReferenceFileParams {
  /**
   * The Obsidian application instance.
   */
  readonly app: App;

  /**
   * The reference to resolve.
   */
  readonly reference: Reference;

  /**
   * Whether to allow non-existing files.
   *
   * @default `false`
   */
  readonly shouldAllowNonExistingFile?: boolean;

  /**
   * The source path or file.
   */
  readonly sourcePathOrFile: PathOrFile;
}

/**
 * Params for {@link generateMarkdownLink}.
 */
export interface GenerateMarkdownLinkParams {
  /**
   * An alias for the link.
   *
   * @example `[[alias|link]]`
   * @example `[alias](link.md)`
   */
  readonly alias?: string;

  /**
   * An Obsidian app instance.
   */
  readonly app: App;

  /**
   * Indicates if the link should be embedded. If not provided, it will be inferred based on the file type.
   *
   * If `true`: `![[target]]`.
   *
   * If `false`: `[[target]]`.
   */
  readonly isEmbed?: boolean;

  /**
   * Whether to allow an empty alias for embeds.
   *
   * Applicable only if the result link syntax is {@link LinkSyntax.Markdown}.
   *
   * If `true`: `![](foo.png)`.
   *
   * If `false`: `![foo](foo.png)`.
   *
   * @default `true`
   */
  readonly isEmptyEmbedAliasAllowed?: boolean;

  /**
   * Whether to allow non-existing files.
   *
   * If `false` and {@link targetPathOrFile} is a non-existing file, an error will be thrown.
   *
   * @default `false`
   */
  readonly isNonExistingFileAllowed?: boolean;

  /**
   * Whether to allow a single subpath.
   *
   * Applicable only if {@link targetPathOrFile} and {@link sourcePathOrFile} are the same file.
   *
   * If `true`: `[[#subpath]]`.
   *
   * If `false`: `[[source#subpath]]`
   *
   * @default `true`
   */
  readonly isSingleSubpathAllowed?: boolean;

  /**
   * A format of the link path.
   */
  readonly linkPathFormat?: LinkPathFormat;

  /**
   * A syntax of the link: wikilink or Markdown.
   */
  readonly linkSyntax?: LinkSyntax;

  /**
   * An original link text.
   *
   * If provided, it will be used to infer the values of
   *
   * - {@link hasEmbedSyntax}
   * - {@link linkSyntax}
   * - {@link shouldUseAngleBrackets}
   * - {@link shouldUseLeadingDotForRelativePaths}
   * - {@link shouldUseLeadingSlashForAbsolutePaths}
   *
   * These inferred values will be overridden by corresponding settings if specified.
   */
  readonly originalLink?: string;

  /**
   * Whether to escape the alias.
   *
   * Applicable only if the result link syntax is {@link LinkSyntax.Markdown}.
   *
   * If `true`: `[\*\*alias\*\*](link.md)`.
   *
   * If `false`: `[**alias**](link.md)`.
   *
   * @default `false`
   */
  readonly shouldEscapeAlias?: boolean;

  /**
   * Whether to include the attachment extension in the embed alias.
   *
   * Applicable only if {@link isEmptyEmbedAliasAllowed} is `false`.
   *
   * If `true`: `[foo.png](foo.png)`.
   *
   * If `false`: `[foo](foo.png)`.
   *
   * @default `false`
   */
  readonly shouldIncludeAttachmentExtensionToEmbedAlias?: boolean;

  /**
   * Indicates if the link should use angle brackets.
   *
   * Applicable only if {@link linkSyntax} is {@link LinkSyntax.Markdown}.
   *
   * If `true`: `[alias](<path with spaces.md>)`.
   *
   * If `false`: `[alias](path%20with%20spaces.md)`.
   *
   * @default `false`
   */
  readonly shouldUseAngleBrackets?: boolean;

  /**
   * Indicates if the link should use a leading dot.
   *
   * Applicable only if {@link linkPathFormat} is {@link LinkPathFormat.RelativePathToTheSource}.
   *
   * If `true`: `[[./relative/path/to/target]]`
   *
   * If `false`: `[[relative/path/to/target]]`
   *
   * @default `false`
   */
  readonly shouldUseLeadingDotForRelativePaths?: boolean;

  /**
   * Indicates if the link should use a leading slash.
   *
   * Applicable only if {@link linkPathFormat} is {@link LinkPathFormat.AbsolutePathInVault}.
   *
   * If `true`: `[[/absolute/path/to/target]]`
   *
   * If `false`: `[[absolute/path/to/target]]`
   *
   * @default `false`
   */
  readonly shouldUseLeadingSlashForAbsolutePaths?: boolean;

  /**
   * A source path of the link.
   */
  readonly sourcePathOrFile: PathOrFile;

  /**
   * A subpath of the link.
   *
   * Should be empty or start with `#`.
   *
   * @example `[[link-with-empty-subpath]]`
   * @example `[[link-with-subpath#subpath]]`
   * @example `[[link-with-subpath#subpath#nested-subpath]]`
   * @default `''`
   */
  readonly subpath?: string;

  /**
   * A target path or file.
   */
  readonly targetPathOrFile: PathOrFile;

  /**
   * The frontmatter property whose value becomes the default alias of a link to a Markdown note.
   *
   * When the note's property holds a non-empty string, that string is the alias a Markdown-style link gets when no
   * {@link alias} is given, and a wikilink gets it too whenever it differs from the link text. Any other value, or no
   * metadata cache entry yet, falls back to the folder name of a folder note, else the base name. A wikilink gets a
   * default alias only from a non-empty `titleProperty`, and never for an embed or a link with a subpath.
   *
   * `''` uses no property, which keeps the links generated before this option existed.
   *
   * @example `'title'`: `[[note|The note title]]`, `[The note title](note.md)`
   * @default `''`
   */
  readonly titleProperty?: string;
}

/**
 * Params for {@link generateRawMarkdownLink}.
 */
export interface GenerateRawMarkdownLinkParams {
  /**
   * An alias of the link. Defaults to `undefined`.
   */
  readonly alias?: string | undefined;

  /**
   * Whether the link should be an embed link.
   *
   * @default `false`
   */
  readonly isEmbed?: boolean;

  /**
   * Whether the link should be a wikilink.
   */
  readonly isWikilink: boolean;

  /**
   * Whether to escape the alias. Applicable only if {@link hasWikilinkSyntax} is `false`.
   *
   * @default `false`
   */
  readonly shouldEscapeAlias?: boolean;

  /**
   * Whether to use angle brackets. Applicable only if {@link hasWikilinkSyntax} is `false`.
   *
   * @default `false`
   */
  readonly shouldUseAngleBrackets?: boolean;

  /**
   * A title of the link.
   */
  readonly title?: string;

  /**
   * An URL of the link.
   */
  readonly url: string;
}

/**
 * Params for {@link getLinkDisplayName}.
 */
export interface GetLinkDisplayNameParams extends GetFolderNoteFolderParams {
  /**
   * The frontmatter property whose value is the display name; `''` or `undefined` for none.
   */
  readonly titleProperty: string | undefined;
}

/**
 * A {@link BacklinksSnapshot} while it is still being accumulated by {@link buildBacklinksSnapshot}.
 *
 * @typeParam TPayload - The payload recorded for each reference.
 */
export type MutableBacklinksSnapshot<TPayload> = Map<string, Map<string, TPayload>>;

/**
 * Params for {@link replaceLinkCaption}.
 */
export interface ReplaceLinkCaptionParams {
  /**
   * The text of one link: a wikilink or a Markdown-style link, possibly an embed.
   */
  readonly link: string;

  /**
   * The caption to write in place of {@link oldCaption}, unescaped.
   */
  readonly newCaption: string;

  /**
   * The caption the link must carry for it to be replaced, unescaped.
   */
  readonly oldCaption: string;
}

/**
 * Params for {@link shouldResetAlias}.
 */
export interface ShouldResetAliasParams {
  /**
   * An Obsidian app instance.
   */
  readonly app: App;

  /**
   * A display text of the link.
   */
  readonly displayText: string | undefined;

  /**
   * Indicates if the link is a wikilink.
   */
  readonly isWikilink?: boolean;

  /**
   * A source path of the link.
   */
  readonly newSourcePathOrFile: PathOrFile;

  /**
   * An old source file containing the link.
   */
  readonly oldSourcePathOrFile?: PathOrFile;

  /**
   * An old target path of the link.
   */
  readonly oldTargetPath: PathOrFile;

  /**
   * A target path or file.
   */
  readonly targetPathOrFile: PathOrFile;
}

/**
 * Splits a link into its link path and subpath.
 */
export interface SplitSubpathResult {
  /**
   * A link path.
   */
  readonly linkPath: string;

  /**
   * A subpath.
   */
  readonly subpath: string;
}

/**
 * Params for {@link updateFileUrlLinksInContent}.
 */
export interface UpdateFileUrlLinksInContentParams {
  /**
   * The abort signal to control the execution of the function.
   */
  readonly abortSignal?: AbortSignal;

  /**
   * An Obsidian app instance.
   */
  readonly app: App;

  /**
   * The content to normalize the `file://` links in.
   */
  readonly content: string;

  /**
   * A range within {@link UpdateFileUrlLinksInContentParams.content}, in character offsets, restricting
   * the pass to the links inside it. When omitted, every link is visited.
   *
   * A link is normalized only when it is **fully contained** in the range; one that merely overlaps it is
   * left alone, because rewriting part of a link corrupts it. Both bounds are inclusive, so a range whose
   * offsets coincide exactly with a link's does include that link.
   *
   * A reference that carries no position within the content — a frontmatter link, a multi-link frontmatter
   * value entry, or any canvas reference — is never in range and is skipped whenever a range is supplied.
   *
   * @default `undefined`
   */
  readonly offsetRange?: OffsetRange;

  /**
   * A predicate choosing links to leave unchanged: for each reference it returns `true` for, the converter is
   * not called, so the link stays byte-for-byte as written — its path, style, angle brackets and leading dot
   * included. Use it to exclude links the caller decides on, for example by their resolved target path.
   *
   * Applied after the {@link isReferenceInHeading | heading} skip and the offset range.
   *
   * `null` behaves like an absent key, so a predicate factory that returns `null` when nothing is excluded can be
   * passed straight through.
   *
   * @default `undefined`
   */
  readonly shouldSkipReference?: ((reference: Reference) => boolean) | null;

  /**
   * Whether to leave every link inside a heading unchanged. See
   * {@link EditReferencesInContentParams.shouldSkipReferencesInHeadings}.
   *
   * @default `false`
   */
  readonly shouldSkipReferencesInHeadings?: boolean;

  /**
   * Whether to emit the normalized links with angle brackets and raw spaces instead of `%20`-encoding.
   *
   * @default `false`
   */
  readonly shouldUseAngleBrackets?: boolean;
}

/**
 * Params for {@link updateFileUrlLinksInFile}.
 */
export interface UpdateFileUrlLinksInFileParams extends ProcessOptions {
  /**
   * An Obsidian app instance.
   */
  readonly app: App;

  /**
   * A range within the file's content, in character offsets, restricting the pass to the links inside it.
   * When omitted, every link is visited.
   *
   * A link is normalized only when it is **fully contained** in the range; one that merely overlaps it is
   * left alone, because rewriting part of a link corrupts it. Both bounds are inclusive, so a range whose
   * offsets coincide exactly with a link's does include that link.
   *
   * A reference that carries no position within the file's content — a frontmatter link, a multi-link
   * frontmatter value entry, or any canvas reference — is never in range and is skipped whenever a range is
   * supplied.
   *
   * The offsets are into the content this function reads from the vault. Before reading, it saves any
   * unsaved editor buffer for the file, so a range taken from an open editor via `Editor.posToOffset` is
   * valid. The caller owns only the case where the buffer changes between computing the range and this
   * call.
   *
   * @default `undefined`
   */
  readonly offsetRange?: OffsetRange;

  /**
   * The path or file to normalize the `file://` links in.
   */
  readonly pathOrFile: PathOrFile;

  /**
   * A predicate choosing links to leave unchanged: for each reference it returns `true` for, the converter is
   * not called, so the link stays byte-for-byte as written — its path, style, angle brackets and leading dot
   * included. Use it to exclude links the caller decides on, for example by their resolved target path.
   *
   * Applied after the {@link isReferenceInHeading | heading} skip and the offset range.
   *
   * `null` behaves like an absent key, so a predicate factory that returns `null` when nothing is excluded can be
   * passed straight through.
   *
   * @default `undefined`
   */
  readonly shouldSkipReference?: ((reference: Reference) => boolean) | null;

  /**
   * Whether to leave every link inside a heading unchanged. See {@link EditReferencesParams.shouldSkipReferencesInHeadings}.
   *
   * @default `false`
   */
  readonly shouldSkipReferencesInHeadings?: boolean;

  /**
   * Whether to emit the normalized links with angle brackets and raw spaces instead of `%20`-encoding.
   *
   * @default `false`
   */
  readonly shouldUseAngleBrackets?: boolean;
}

/**
 * Params for {@link updateLink}.
 */
export interface UpdateLinkParams {
  /**
   * An Obsidian app instance.
   */
  readonly app: App;

  /**
   * Whether to allow an empty alias for embeds.
   *
   * Applicable only if the result link syntax is {@link LinkSyntax.Markdown}.
   *
   * If `true`: `![](foo.png)`.
   *
   * If `false`: `![foo](foo.png)`.
   *
   * @default `true`
   */
  readonly isEmptyEmbedAliasAllowed?: boolean;

  /**
   * A format of the link path.
   */
  readonly linkPathFormat?: LinkPathFormat;

  /**
   * Whether to force markdown links.
   */
  readonly linkSyntax?: LinkSyntax;

  /**
   * A source file containing the link.
   */
  readonly newSourcePathOrFile: PathOrFile;

  /**
   * A file associated with the link.
   */
  readonly newTargetPathOrFile: PathOrFile;

  /**
   * An old source file containing the link.
   */
  readonly oldSourcePathOrFile?: PathOrFile;

  /**
   * An old path of the file.
   */
  readonly oldTargetPathOrFile?: PathOrFile;

  /**
   * The reference whose link is updated.
   */
  readonly reference: Reference;

  /**
   * Whether to escape the alias.
   *
   * Applicable only if the result link syntax is {@link LinkSyntax.Markdown}.
   *
   * If `true`: `[\*\*alias\*\*](link.md)`.
   *
   * If `false`: `[**alias**](link.md)`.
   *
   * @default `false`
   */
  readonly shouldEscapeAlias?: boolean;

  /**
   * Whether to include the attachment extension in the embed alias.
   *
   * Applicable only if {@link isEmptyEmbedAliasAllowed} is `false`.
   *
   * If `true`: `[foo.png](foo.png)`.
   *
   * If `false`: `[foo](foo.png)`.
   *
   * @default `false`
   */
  readonly shouldIncludeAttachmentExtensionToEmbedAlias?: boolean;

  /**
   * Whether to update file name alias.
   *
   * @default `true`
   */
  readonly shouldUpdateFileNameAlias?: boolean;

  /**
   * Indicates if the link should use angle brackets.
   *
   * Applicable only if {@link linkSyntax} is {@link LinkSyntax.Markdown}.
   *
   * If `true`: `[alias](<path with spaces.md>)`.
   *
   * If `false`: `[alias](path%20with%20spaces.md)`.
   *
   * @default `false`
   */
  readonly shouldUseAngleBrackets?: boolean;

  /**
   * Indicates if the link should use a leading dot.
   *
   * Applicable only if {@link linkPathFormat} is {@link LinkPathFormat.RelativePathToTheSource}.
   *
   * If `true`: `[[./relative/path/to/target]]`
   *
   * If `false`: `[[relative/path/to/target]]`
   *
   * @default `false`
   */
  readonly shouldUseLeadingDotForRelativePaths?: boolean;

  /**
   * Indicates if the link should use a leading slash.
   *
   * Applicable only if {@link linkPathFormat} is {@link LinkPathFormat.AbsolutePathInVault}.
   *
   * If `true`: `[[/absolute/path/to/target]]`
   *
   * If `false`: `[[absolute/path/to/target]]`
   *
   * @default `false`
   */
  readonly shouldUseLeadingSlashForAbsolutePaths?: boolean;

  /**
   * The frontmatter property whose value becomes the default alias of a link to a Markdown note.
   *
   * Applies only while the file-name alias is updated: an alias equal to the old base name becomes the property's value,
   * and an alias-less wikilink gets it as described for {@link GenerateMarkdownLinkParams.titleProperty}.
   *
   * @default `''`
   */
  readonly titleProperty?: string;
}

/**
 * Params for {@link updateReferencesInContent}.
 */
export interface UpdateReferencesInContentParams {
  /**
   * The abort signal to control the execution of the function.
   */
  readonly abortSignal?: AbortSignal;

  /**
   * An Obsidian app instance.
   */
  readonly app: App;

  /**
   * A content to update the links in.
   */
  readonly content: string;

  /**
   * Whether to allow an empty alias for embeds.
   *
   * Applicable only if the result link syntax is {@link LinkSyntax.Markdown}.
   *
   * If `true`: `![](foo.png)`.
   *
   * If `false`: `![foo](foo.png)`.
   *
   * @default `true`
   */
  readonly isEmptyEmbedAliasAllowed?: boolean;

  /**
   * A format of the link path.
   */
  readonly linkPathFormat?: LinkPathFormat;

  /**
   * A syntax of the link: wikilink or Markdown.
   */
  readonly linkSyntax?: LinkSyntax;

  /**
   * Decides the syntax of one link, overriding {@link linkSyntax} for it. Returning `null` keeps
   * {@link linkSyntax}.
   *
   * Use it when one syntax for the whole content is wrong for some of its links. A caller forcing
   * {@link LinkSyntax.Markdown} over a note, for example, keeps a frontmatter wikilink a wikilink, because
   * Obsidian reads a property value as a link only in that form.
   *
   * @default `undefined`
   */
  readonly linkSyntaxProvider?: (reference: Reference) => LinkSyntax | null;

  /**
   * A new source path or file.
   */
  readonly newSourcePathOrFile: PathOrFile;

  /**
   * A range within {@link UpdateReferencesInContentParams.content}, in character offsets, restricting the pass
   * to the links inside it. When omitted, every link is visited.
   *
   * A link is updated only when it is **fully contained** in the range; one that merely overlaps it is left
   * alone, because rewriting part of a link corrupts it. Both bounds are inclusive, so a range whose
   * offsets coincide exactly with a link's does include that link.
   *
   * A reference that carries no position within the content — a frontmatter link, a multi-link frontmatter
   * value entry, or any canvas reference — is never in range and is skipped whenever a range is supplied.
   *
   * @default `undefined`
   */
  readonly offsetRange?: OffsetRange;

  /**
   * An old source path or file.
   */
  readonly oldSourcePathOrFile?: PathOrFile;

  /**
   * Whether to escape the alias.
   *
   * Applicable only if the result link syntax is {@link LinkSyntax.Markdown}.
   *
   * If `true`: `[\*\*alias\*\*](link.md)`.
   *
   * If `false`: `[**alias**](link.md)`.
   *
   * @default `false`
   */
  readonly shouldEscapeAlias?: boolean;

  /**
   * Whether to include the attachment extension in the embed alias.
   *
   * Applicable only if {@link isEmptyEmbedAliasAllowed} is `false`.
   *
   * If `true`: `[foo.png](foo.png)`.
   *
   * If `false`: `[foo](foo.png)`.
   *
   * @default `false`
   */
  readonly shouldIncludeAttachmentExtensionToEmbedAlias?: boolean;

  /**
   * A predicate choosing links to leave unchanged: for each reference it returns `true` for, the converter is
   * not called, so the link stays byte-for-byte as written — its path, style, angle brackets and leading dot
   * included. Use it to exclude links the caller decides on, for example by their resolved target path.
   *
   * Applied after the {@link isReferenceInHeading | heading} skip and the offset range.
   *
   * `null` behaves like an absent key, so a predicate factory that returns `null` when nothing is excluded can be
   * passed straight through.
   *
   * @default `undefined`
   */
  readonly shouldSkipReference?: ((reference: Reference) => boolean) | null;

  /**
   * Whether to leave every link inside a heading unchanged: it is neither converted nor restyled, so it
   * stays byte-for-byte as written. A link in a heading is part of the heading's text, so rewriting it
   * changes that text and breaks every `#heading` subpath pointing at the heading. See
   * {@link isReferenceInHeading}.
   *
   * @default `false`
   */
  readonly shouldSkipReferencesInHeadings?: boolean;

  /**
   * Whether to update only embedded links.
   */
  readonly shouldUpdateEmbedOnlyLinks?: boolean;

  /**
   * Whether to update file name alias.
   *
   * @default `true`
   */
  readonly shouldUpdateFileNameAlias?: boolean;

  /**
   * Indicates if the link should use angle brackets.
   *
   * Applicable only if {@link linkSyntax} is {@link LinkSyntax.Markdown}.
   *
   * If `true`: `[alias](<path with spaces.md>)`.
   *
   * If `false`: `[alias](path%20with%20spaces.md)`.
   *
   * @default `false`
   */
  readonly shouldUseAngleBrackets?: boolean;

  /**
   * Indicates if the link should use a leading dot.
   *
   * Applicable only if {@link linkPathFormat} is {@link LinkPathFormat.RelativePathToTheSource}.
   *
   * If `true`: `[[./relative/path/to/target]]`
   *
   * If `false`: `[[relative/path/to/target]]`
   *
   * @default `false`
   */
  readonly shouldUseLeadingDotForRelativePaths?: boolean;

  /**
   * Indicates if the link should use a leading slash.
   *
   * Applicable only if {@link linkPathFormat} is {@link LinkPathFormat.AbsolutePathInVault}.
   *
   * If `true`: `[[/absolute/path/to/target]]`
   *
   * If `false`: `[[absolute/path/to/target]]`
   *
   * @default `false`
   */
  readonly shouldUseLeadingSlashForAbsolutePaths?: boolean;

  /**
   * The frontmatter property whose value becomes the default alias of a link to a Markdown note.
   *
   * Applies only while the file-name alias is updated: an alias equal to the old base name becomes the property's value,
   * and an alias-less wikilink gets it as described for {@link GenerateMarkdownLinkParams.titleProperty}.
   *
   * @default `''`
   */
  readonly titleProperty?: string;
}

/**
 * Params for {@link updateReferencesInFile}.
 */
export interface UpdateReferencesInFileParams extends ProcessOptions {
  /**
   * An Obsidian app instance.
   */
  readonly app: App;

  /**
   * Whether to allow an empty alias for embeds.
   *
   * Applicable only if the result link syntax is {@link LinkSyntax.Markdown}.
   *
   * If `true`: `![](foo.png)`.
   *
   * If `false`: `![foo](foo.png)`.
   *
   * @default `true`
   */
  readonly isEmptyEmbedAliasAllowed?: boolean;

  /**
   * A format of the link path.
   */
  readonly linkPathFormat?: LinkPathFormat;

  /**
   * A syntax of the link: wikilink or Markdown.
   */
  readonly linkSyntax?: LinkSyntax;

  /**
   * Decides the syntax of one link, overriding {@link linkSyntax} for it. Returning `null` keeps
   * {@link linkSyntax}.
   *
   * Use it when one syntax for the whole file is wrong for some of its links. A caller forcing
   * {@link LinkSyntax.Markdown} over a note, for example, keeps a frontmatter wikilink a wikilink, because
   * Obsidian reads a property value as a link only in that form.
   *
   * @default `undefined`
   */
  readonly linkSyntaxProvider?: (reference: Reference) => LinkSyntax | null;

  /**
   * A file to update the links in.
   */
  readonly newSourcePathOrFile: PathOrFile;

  /**
   * A range within the file's content, in character offsets, restricting the pass to the links inside it.
   * When omitted, every link is visited.
   *
   * A link is updated only when it is **fully contained** in the range; one that merely overlaps it is left
   * alone, because rewriting part of a link corrupts it. Both bounds are inclusive, so a range whose
   * offsets coincide exactly with a link's does include that link.
   *
   * A reference that carries no position within the file's content — a frontmatter link, a multi-link
   * frontmatter value entry, or any canvas reference — is never in range and is skipped whenever a range is
   * supplied.
   *
   * The offsets are into the content this function reads from the vault. Before reading, it saves any
   * unsaved editor buffer for the file, so a range taken from an open editor via `Editor.posToOffset` is
   * valid. The caller owns only the case where the buffer changes between computing the range and this
   * call.
   *
   * @default `undefined`
   */
  readonly offsetRange?: OffsetRange;

  /**
   * An old path of the file.
   */
  readonly oldSourcePathOrFile?: PathOrFile;

  /**
   * Whether to escape the alias.
   *
   * Applicable only if the result link syntax is {@link LinkSyntax.Markdown}.
   *
   * If `true`: `[\*\*alias\*\*](link.md)`.
   *
   * If `false`: `[**alias**](link.md)`.
   *
   * @default `false`
   */
  readonly shouldEscapeAlias?: boolean;

  /**
   * Whether to include the attachment extension in the embed alias.
   *
   * Applicable only if {@link isEmptyEmbedAliasAllowed} is `false`.
   *
   * If `true`: `[foo.png](foo.png)`.
   *
   * If `false`: `[foo](foo.png)`.
   *
   * @default `false`
   */
  readonly shouldIncludeAttachmentExtensionToEmbedAlias?: boolean;

  /**
   * A predicate choosing links to leave unchanged: for each reference it returns `true` for, the converter is
   * not called, so the link stays byte-for-byte as written — its path, style, angle brackets and leading dot
   * included. Use it to exclude links the caller decides on, for example by their resolved target path.
   *
   * Applied after the {@link isReferenceInHeading | heading} skip and the offset range.
   *
   * `null` behaves like an absent key, so a predicate factory that returns `null` when nothing is excluded can be
   * passed straight through.
   *
   * @default `undefined`
   */
  readonly shouldSkipReference?: ((reference: Reference) => boolean) | null;

  /**
   * Whether to leave every link inside a heading unchanged: it is neither converted nor restyled, so it
   * stays byte-for-byte as written. A link in a heading is part of the heading's text, so rewriting it
   * changes that text and breaks every `#heading` subpath pointing at the heading. See
   * {@link isReferenceInHeading}.
   *
   * @default `false`
   */
  readonly shouldSkipReferencesInHeadings?: boolean;

  /**
   * Whether to update only embedded links.
   */
  readonly shouldUpdateEmbedOnlyLinks?: boolean;

  /**
   * Whether to update file name alias.
   *
   * @default `true`
   */
  readonly shouldUpdateFileNameAlias?: boolean;

  /**
   * Indicates if the link should use angle brackets.
   *
   * Applicable only if {@link linkSyntax} is {@link LinkSyntax.Markdown}.
   *
   * If `true`: `[alias](<path with spaces.md>)`.
   *
   * If `false`: `[alias](path%20with%20spaces.md)`.
   *
   * @default `false`
   */
  readonly shouldUseAngleBrackets?: boolean;

  /**
   * Indicates if the link should use a leading dot.
   *
   * Applicable only if {@link linkPathFormat} is {@link LinkPathFormat.RelativePathToTheSource}.
   *
   * If `true`: `[[./relative/path/to/target]]`
   *
   * If `false`: `[[relative/path/to/target]]`
   *
   * @default `false`
   */
  readonly shouldUseLeadingDotForRelativePaths?: boolean;

  /**
   * Indicates if the link should use a leading slash.
   *
   * Applicable only if {@link linkPathFormat} is {@link LinkPathFormat.AbsolutePathInVault}.
   *
   * If `true`: `[[/absolute/path/to/target]]`
   *
   * If `false`: `[[absolute/path/to/target]]`
   *
   * @default `false`
   */
  readonly shouldUseLeadingSlashForAbsolutePaths?: boolean;

  /**
   * The frontmatter property whose value becomes the default alias of a link to a Markdown note.
   *
   * Applies only while the file-name alias is updated: an alias equal to the old base name becomes the property's value,
   * and an alias-less wikilink gets it as described for {@link GenerateMarkdownLinkParams.titleProperty}.
   *
   * @default `''`
   */
  readonly titleProperty?: string;
}

/**
 * Params for {@link generateLinkText}.
 */
interface GenerateLinkTextParams {
  /**
   * An Obsidian app instance.
   */
  readonly app: App;

  /**
   * A configuration of the link.
   */
  readonly config: LinkConfig;

  /**
   * A source path of the link.
   */
  readonly sourcePath: string;

  /**
   * A subpath of the link.
   */
  readonly subpath: string;

  /**
   * A target file of the link.
   */
  readonly targetFile: TFile;
}

/**
 * Params for {@link generateMarkdownStyleLink}.
 */
interface GenerateMarkdownStyleLinkParams {
  /**
   * A configuration of the link.
   */
  readonly config: LinkConfig;

  /**
   * A text of the link.
   */
  readonly linkText: string;

  /**
   * The params for generating the markdown link.
   */
  readonly markdownLinkParams: GenerateMarkdownLinkParams;

  /**
   * A target file of the link.
   */
  readonly targetFile: TFile;
}

/**
 * Params for {@link generateWikiLink}.
 */
interface GenerateWikiLinkParams {
  /**
   * An alias of the link.
   */
  readonly alias: string | undefined;

  /**
   * Whether the link should be an embed link.
   */
  readonly isEmbed: boolean;

  /**
   * A text of the link.
   */
  readonly linkText: string;
}

/**
 * Params for {@link getDefaultWikilinkAlias}.
 */
interface GetDefaultWikilinkAliasParams {
  /**
   * The Obsidian app instance.
   */
  readonly app: App;

  /**
   * Whether the link is an embed.
   */
  readonly isEmbed: boolean;

  /**
   * The link text the wikilink shows when it has no alias.
   */
  readonly linkText: string;

  /**
   * The link's subpath, `''` for none.
   */
  readonly subpath: string;

  /**
   * The link's target.
   */
  readonly targetFile: TFile;

  /**
   * The frontmatter property whose value is the target's display name; `''` or `undefined` for none.
   */
  readonly titleProperty: string | undefined;
}

/**
 * Params for {@link getFileChanges}.
 */
interface GetFileChangesParams {
  /**
   * An abort signal to control the execution of the function.
   */
  readonly abortSignal?: AbortSignal;

  /**
   * A metadata cache to extract the links from, or `null` for a canvas file, whose links come from
   * {@link GetFileChangesParams.canvasReferences}.
   */
  readonly cache: CachedMetadata | null;

  /**
   * The references of a canvas file, read from its content. Obsidian's metadata cache holds nothing for a canvas,
   * so when this is set the references are taken from here instead of from {@link GetFileChangesParams.cache}.
   *
   * @default `undefined`
   */
  readonly canvasReferences?: readonly CanvasReference[];

  /**
   * A range within the content, in character offsets, restricting the changes to the links fully contained
   * in it. When omitted, every link is visited.
   *
   * @default `undefined`
   */
  readonly offsetRange?: OffsetRange;

  /**
   * A function that converts each reference: it returns the new link text, or `null` (or nothing) to leave the link unchanged.
   */
  readonly referenceConverter: (reference: Reference, abortSignal: AbortSignal) => Promisable<MaybeReturn<null | string>>;

  /**
   * A function that returns the new destination of each reference-style link definition, given together with the
   * content the definitions' positions refer to.
   */
  readonly referenceDefinitionConversion?: ReferenceDefinitionConversion;

  /**
   * Whether to include external links (parsed from the note body) in the changes.
   *
   * @default `false`
   */
  readonly shouldIncludeExternalLinks?: boolean;

  /**
   * Whether to include external links (parsed from frontmatter values) in the changes.
   *
   * @default `false`
   */
  readonly shouldIncludeFrontmatterExternalLinks?: boolean;

  /**
   * Whether to include external links (parsed from multi-link frontmatter values) in the changes.
   *
   * @default `false`
   */
  readonly shouldIncludeMultiValueFrontmatterExternalLinks?: boolean;

  /**
   * A predicate choosing links to leave unchanged: for each reference it returns `true` for, the converter is
   * not called, so the link stays byte-for-byte as written — its path, style, angle brackets and leading dot
   * included. Use it to exclude links the caller decides on, for example by their resolved target path.
   *
   * Applied after the {@link isReferenceInHeading | heading} skip and the offset range.
   *
   * `null` behaves like an absent key, so a predicate factory that returns `null` when nothing is excluded can be
   * passed straight through.
   *
   * @default `undefined`
   */
  readonly shouldSkipReference?: ((reference: Reference) => boolean) | null;

  /**
   * Whether to leave every link inside a heading unchanged, without calling the converter for it.
   *
   * @default `false`
   */
  readonly shouldSkipReferencesInHeadings?: boolean;
}

/**
 * Params for {@link getReferenceDefinitionFileChanges}.
 */
interface GetReferenceDefinitionFileChangesParams {
  /**
   * An abort signal to control the execution of the function.
   */
  readonly abortSignal: AbortSignal;

  /**
   * A metadata cache to read the definitions from.
   */
  readonly cache: CachedMetadata;

  /**
   * A range restricting the changes to the definitions fully contained in it.
   */
  readonly offsetRange: OffsetRange | undefined;

  /**
   * The content and the converter of the definitions, or `undefined` to leave every definition unchanged.
   */
  readonly referenceDefinitionConversion: ReferenceDefinitionConversion | undefined;
}

interface LinkConfig {
  readonly isEmbed: boolean;
  readonly isSingleSubpathAllowed: boolean;
  readonly isWikilink: boolean;
  readonly linkPathFormat: FinalLinkPathFormat;
  readonly shouldUseAngleBrackets: boolean;
  readonly shouldUseLeadingDotForRelativePaths: boolean;
  readonly shouldUseLeadingSlashForAbsolutePaths: boolean;
}

/**
 * The content of a note together with the converter of its reference-style link definitions.
 */
interface ReferenceDefinitionConversion {
  /**
   * The content the definitions' positions refer to.
   */
  readonly content: string;

  /**
   * The function that returns the new destination of a definition, or `null` (or nothing) to leave it unchanged.
   */
  readonly converter: (definition: ReferenceLinkCache, abortSignal: AbortSignal) => Promisable<MaybeReturn<null | string>>;
}

/**
 * Params for {@link refreshFileNameAlias}.
 */
interface RefreshFileNameAliasParams {
  /**
   * The alias the link carries, if any.
   */
  readonly alias: string | undefined;

  /**
   * The Obsidian app instance.
   */
  readonly app: App;

  /**
   * Whether an alias may be added to a link that has none.
   */
  readonly canAddAlias: boolean;

  /**
   * The target after the rename.
   */
  readonly newTargetFile: TFile;

  /**
   * The target's path before the rename.
   */
  readonly oldTargetPath: string;

  /**
   * The frontmatter property whose value is the target's display name; `''` or `undefined` for none.
   */
  readonly titleProperty: string | undefined;
}

/**
 * Params for {@link resolveSnapshotReferenceIdentityKeyProvider}.
 */
interface ResolveSnapshotReferenceIdentityKeyProviderParams {
  /**
   * The public function asking, named in the error.
   */
  readonly callerName: string;

  /**
   * The provider the caller passed, if any.
   */
  readonly explicitReferenceIdentityKeyProvider: ((reference: Reference) => string) | undefined;

  /**
   * The snapshot whose recorded provider wins when the caller passed none.
   */
  readonly snapshot: BacklinksSnapshot<unknown>;
}

/**
 * Params for {@link shouldUseWikilinkSyntax}.
 */
interface ShouldUseWikilinkSyntaxParams {
  /**
   * An Obsidian app instance.
   */
  readonly app: App;

  /**
   * A syntax of the link: wikilink or Markdown.
   */
  readonly linkSyntax?: LinkSyntax;

  /**
   * An original link text.
   */
  readonly originalLink?: string;
}

interface TablePosition {
  readonly end: number;
  readonly start: number;
}

/**
 * Records a set of backlinks into a snapshot that {@link editBacklinksSnapshot} can rewrite later.
 *
 * Call it once per target and pass {@link BuildBacklinksSnapshotParams.target} to accumulate several targets
 * into one snapshot, so that a note linking to several of them is still rewritten exactly once.
 *
 * @typeParam TPayload - The payload recorded for each reference.
 * @param params - The parameters for building the snapshot.
 * @returns The snapshot — {@link BuildBacklinksSnapshotParams.target} itself when one was passed.
 */
export function buildBacklinksSnapshot<TPayload>(params: BuildBacklinksSnapshotParams<TPayload>): MutableBacklinksSnapshot<TPayload> {
  const {
    backlinks,
    pathRemapper,
    payloadProvider,
    referenceIdentityKeyProvider: explicitReferenceIdentityKeyProvider,
    target
  } = params;

  const snapshot = target ?? new Map<string, Map<string, TPayload>>();
  const referenceIdentityKeyProvider = resolveSnapshotReferenceIdentityKeyProvider({
    callerName: 'buildBacklinksSnapshot',
    explicitReferenceIdentityKeyProvider,
    snapshot
  });
  snapshotReferenceIdentityKeyProviders.set(snapshot, referenceIdentityKeyProvider);

  for (const backlinkPath of backlinks.keys()) {
    const newBacklinkPath = pathRemapper?.(backlinkPath) ?? backlinkPath;
    let payloads = snapshot.get(newBacklinkPath);
    if (!payloads) {
      payloads = new Map<string, TPayload>();
      snapshot.set(newBacklinkPath, payloads);
    }

    /* v8 ignore next -- A key yielded by `keys()` always resolves; the `?? []` is defensive. */
    for (const reference of backlinks.get(backlinkPath) ?? []) {
      payloads.set(referenceIdentityKeyProvider(reference), payloadProvider(reference));
    }
  }

  return snapshot;
}

/**
 * Converts a link to a new path.
 *
 * @param params - The parameters for converting the link.
 * @returns The converted link.
 */
export function convertLink(params: ConvertLinkParams): string {
  const targetFile = extractReferenceFile({
    app: params.app,
    reference: params.reference,
    sourcePathOrFile: params.oldSourcePathOrFile ?? params.newSourcePathOrFile
  });
  return targetFile
    ? updateLink(normalizeOptionalProperties<UpdateLinkParams>({
      app: params.app,
      isEmptyEmbedAliasAllowed: params.isEmptyEmbedAliasAllowed,
      linkPathFormat: params.linkPathFormat,
      linkSyntax: params.linkSyntax,
      newSourcePathOrFile: params.newSourcePathOrFile,
      newTargetPathOrFile: targetFile,
      oldSourcePathOrFile: params.oldSourcePathOrFile,
      reference: params.reference,
      shouldEscapeAlias: params.shouldEscapeAlias,
      shouldIncludeAttachmentExtensionToEmbedAlias: params.shouldIncludeAttachmentExtensionToEmbedAlias,
      shouldUpdateFileNameAlias: params.shouldUpdateFileNameAlias,
      shouldUseAngleBrackets: params.shouldUseAngleBrackets,
      shouldUseLeadingDotForRelativePaths: params.shouldUseLeadingDotForRelativePaths,
      shouldUseLeadingSlashForAbsolutePaths: params.shouldUseLeadingSlashForAbsolutePaths,
      titleProperty: params.titleProperty
    }))
    : getReferenceLinkText(params.reference);
}

/**
 * Edits the backlinks for a file or path.
 *
 * @param params - The parameters for editing the backlinks.
 * @returns A {@link Promise} that resolves when the backlinks have been edited.
 */
export async function editBacklinks(params: EditBacklinksParams): Promise<void> {
  const {
    app,
    linkUpdateProgressReporter,
    pathOrFile,
    referenceConverter,
    ...options
  } = params;
  const backlinks = await getBacklinksForFileSafe({ app, pathOrFile, ...options });
  const snapshot = buildBacklinksSnapshot<undefined>({
    backlinks,
    payloadProvider: getUndefinedPayload
  });
  await editBacklinksSnapshot(normalizeOptionalProperties<EditBacklinksSnapshotParams<undefined>>({
    app,
    linkUpdateProgressReporter,
    referenceConverter: ({ reference }) => referenceConverter(reference),
    snapshot,
    ...options
  }));
}

/**
 * Edits a captured snapshot of backlinks, rewriting each backlink-holding note exactly once.
 *
 * The counterpart of {@link editBacklinks} for callers that cannot fetch the backlinks at rewrite time —
 * because the rename that invalidated them has already happened — or that rewrite links to several targets
 * at once. See {@link BacklinksSnapshot} for both cases.
 *
 * @typeParam TPayload - The payload recorded for each reference when the snapshot was built.
 * @param params - The parameters for editing the backlinks.
 * @returns A {@link Promise} that resolves when the backlinks have been edited.
 */
export async function editBacklinksSnapshot<TPayload>(params: EditBacklinksSnapshotParams<TPayload>): Promise<void> {
  const {
    app,
    linkUpdateProgressReporter,
    referenceConverter,
    referenceIdentityKeyProvider: explicitReferenceIdentityKeyProvider,
    shouldVisitUnmatchedReferences = false,
    snapshot,
    ...options
  } = params;
  const referenceIdentityKeyProvider = resolveSnapshotReferenceIdentityKeyProvider({
    callerName: 'editBacklinksSnapshot',
    explicitReferenceIdentityKeyProvider,
    snapshot
  });

  const backlinkNotePaths = [...snapshot.keys()];
  let processed = 0;
  for (const backlinkNotePath of backlinkNotePaths) {
    const payloads = ensureNonNullable(snapshot.get(backlinkNotePath));
    await editReferences({
      app,
      pathOrFile: backlinkNotePath,
      referenceConverter: (reference) => {
        const referenceIdentityKey = referenceIdentityKeyProvider(reference);
        return payloads.has(referenceIdentityKey) || shouldVisitUnmatchedReferences
          ? referenceConverter({
            payload: payloads.get(referenceIdentityKey),
            reference,
            sourcePath: backlinkNotePath
          })
          : undefined;
      },
      ...options
    });
    processed++;
    linkUpdateProgressReporter?.({
      currentPath: backlinkNotePath,
      processed,
      total: backlinkNotePaths.length
    });
  }
}

/**
 * Edits the links for a file or path.
 *
 * A canvas (`.canvas`) holder is covered too. Obsidian's metadata cache holds an empty record for a canvas, so its
 * file-node and text-node links are read from the canvas content being rewritten (as `getCanvasReferences` reads them),
 * and the converter receives them as {@link CanvasReference}s. Options that only describe a note (external links,
 * links in headings, reference-style definitions) do not apply to a canvas, and a canvas reference carries no
 * position, so an `offsetRange` excludes every one of them.
 *
 * @param params - The parameters for editing the links.
 * @returns A {@link Promise} that resolves when the links have been edited.
 */
export async function editReferences(params: EditReferencesParams): Promise<void> {
  const {
    app,
    offsetRange,
    pathOrFile,
    referenceConverter,
    referenceDefinitionConverter,
    shouldEditExternalLinks = false,
    shouldEditFrontmatterExternalLinks = false,
    shouldEditMultiValueFrontmatterExternalLinks = false,
    shouldSkipReference,
    shouldSkipReferencesInHeadings = false,
    ...options
  } = params;

  if (offsetRange !== undefined) {
    validateOffsetRange(offsetRange);
  }

  await applyFileChanges({
    app,
    changesProvider: async ({ abortSignal, content }) => {
      if (isCanvasFile(pathOrFile)) {
        // Obsidian's metadata cache holds an empty record for a canvas, so its links are read from the very content
        // the changes will be applied to. That content is never stale, so no cache comparison is needed.
        const canvasReferences = await getCanvasReferencesFromContent(app, content);
        abortSignal.throwIfAborted();
        return await getFileChanges(normalizeOptionalProperties<GetFileChangesParams>({
          abortSignal,
          cache: null,
          canvasReferences,
          offsetRange,
          referenceConverter,
          shouldSkipReference
        }));
      }

      const cache = await getCacheSafe(app, pathOrFile, {
        abortSignal,
        shouldParseExternalLinks: shouldEditExternalLinks,
        shouldParseFrontmatterExternalLinks: shouldEditFrontmatterExternalLinks,
        shouldParseMultiValueFrontmatterExternalLinks: shouldEditMultiValueFrontmatterExternalLinks
      });
      abortSignal.throwIfAborted();
      const file = getFile({ app, pathOrFile });
      const cachedContent = await retryOnFileSystemTimeout({
        abortSignal,
        operationFunction: async () => app.vault.cachedRead(file),
        operationName: `Read '${file.path}'`
      });
      abortSignal.throwIfAborted();
      return content === cachedContent
        ? (await getFileChanges(normalizeOptionalProperties<GetFileChangesParams>({
          abortSignal,
          cache,
          offsetRange,
          referenceConverter,
          referenceDefinitionConversion: toReferenceDefinitionConversion(content, referenceDefinitionConverter) ?? undefined,
          shouldIncludeExternalLinks: shouldEditExternalLinks,
          shouldIncludeFrontmatterExternalLinks: shouldEditFrontmatterExternalLinks,
          shouldIncludeMultiValueFrontmatterExternalLinks: shouldEditMultiValueFrontmatterExternalLinks,
          shouldSkipReference,
          shouldSkipReferencesInHeadings
        })))
        : null;
    },
    pathOrFile,
    ...options
  });
}

/**
 * Edits the links in a content string.
 *
 * @param params - The parameters for editing the links in the content.
 * @returns The promise that resolves to the updated content.
 */
export async function editReferencesInContent(params: EditReferencesInContentParams): Promise<string> {
  const {
    app,
    content,
    offsetRange,
    referenceConverter,
    referenceDefinitionConverter,
    shouldEditExternalLinks = false,
    shouldEditFrontmatterExternalLinks = false,
    shouldEditMultiValueFrontmatterExternalLinks = false,
    shouldSkipReference,
    shouldSkipReferencesInHeadings = false
  } = params;
  let { abortSignal } = params;
  abortSignal ??= abortSignalNever();
  abortSignal.throwIfAborted();

  if (offsetRange !== undefined) {
    validateOffsetRange(offsetRange);
  }

  const newContent = await applyContentChanges({
    abortSignal,
    changesProvider: async () => {
      const cache = await parseMetadata(app, content, {
        shouldParseExternalLinks: shouldEditExternalLinks,
        shouldParseFrontmatterExternalLinks: shouldEditFrontmatterExternalLinks,
        shouldParseMultiValueFrontmatterExternalLinks: shouldEditMultiValueFrontmatterExternalLinks
      });
      abortSignal.throwIfAborted();
      const changes = await getFileChanges(normalizeOptionalProperties<GetFileChangesParams>({
        abortSignal,
        cache,
        offsetRange,
        referenceConverter,
        referenceDefinitionConversion: toReferenceDefinitionConversion(content, referenceDefinitionConverter) ?? undefined,
        shouldIncludeExternalLinks: shouldEditExternalLinks,
        shouldIncludeFrontmatterExternalLinks: shouldEditFrontmatterExternalLinks,
        shouldIncludeMultiValueFrontmatterExternalLinks: shouldEditMultiValueFrontmatterExternalLinks,
        shouldSkipReference,
        shouldSkipReferencesInHeadings
      }));
      abortSignal.throwIfAborted();
      return changes;
    },
    content,
    path: ''
  });
  abortSignal.throwIfAborted();

  assertNonNullable(newContent, 'Failed to update links in content');

  return newContent;
}

/**
 * Extracts the file associated with a link.
 *
 * @param params - The parameters for extracting the link file.
 * @returns The file associated with the link, or `null` if not found.
 */
export function extractReferenceFile(params: ExtractReferenceFileParams): null | TFile {
  const {
    app,
    reference,
    shouldAllowNonExistingFile = false,
    sourcePathOrFile
  } = params;
  const { linkPath } = splitSubpath(reference.link);
  const sourcePath = getPath(app, sourcePathOrFile);
  const file = app.metadataCache.getFirstLinkpathDest(linkPath, sourcePath);
  if (file) {
    return file;
  }

  if (!shouldAllowNonExistingFile) {
    return null;
  }

  if (linkPath.startsWith('/')) {
    return getFile({ app, pathOrFile: linkPath, shouldIncludeNonExisting: true });
  }

  const fullLinkPath = join(dirname(sourcePath), `./${linkPath}`);

  return fullLinkPath.startsWith('../') ? null : getFile({ app, pathOrFile: fullLinkPath, shouldIncludeNonExisting: true });
}

/**
 * Generates a markdown link based on the provided parameters.
 *
 * @param params - The parameters for generating the markdown link.
 * @returns The generated markdown link.
 */
export function generateMarkdownLink(params: GenerateMarkdownLinkParams): string {
  const { app } = params;

  const DEFAULT_PARAMS: Partial<GenerateMarkdownLinkParams> = {
    isEmptyEmbedAliasAllowed: true
  };

  const customDefaultParams = getGenerateMarkdownLinkDefaultParamsFns().map((defaultParamsFunction) => defaultParamsFunction());
  // Strip explicit `undefined`s first, on a copy so the caller's object is untouched.
  // A caller forwarding every optional param sends own keys holding `undefined` for the ones it did not receive.
  // Those are not removed by `normalizeOptionalProperties`, which is a type-level no-op.
  // Without the strip, such a key overwrites a default with `undefined` instead of falling through to it.
  params = Object.assign({}, DEFAULT_PARAMS, ...customDefaultParams, removeUndefinedProperties<GenerateMarkdownLinkParams>({ ...params }));
  const targetFile = getFile(normalizeOptionalProperties<GetFileParams>({ app, pathOrFile: params.targetPathOrFile, shouldIncludeNonExisting: params.isNonExistingFileAllowed }));

  using _registration = registerFiles(app, [targetFile]);
  return generateMarkdownLinkImpl(params);
}

/**
 * Generates a raw markdown link based on the provided params.
 *
 * @param params - The parameters for generating a raw markdown link.
 * @returns A raw markdown link.
 */
export function generateRawMarkdownLink(params: GenerateRawMarkdownLinkParams): string {
  const embedPrefix = params.isEmbed ? '!' : '';

  if (params.isWikilink) {
    const aliasPart = params.alias ? `|${params.alias}` : '';
    return `${embedPrefix}[[${params.url}${aliasPart}]]`;
  }

  const alias = params.alias ?? '';
  const shouldEscapeAlias = params.shouldEscapeAlias ?? false;
  const escapedAlias = shouldEscapeAlias ? escapeAlias(alias) : alias;

  const url = params.shouldUseAngleBrackets
    ? `<${params.url.replaceAll(/[<>\\\r\n]/g, (character) => encodeURIComponent(character))}>`
    : escapeUnbalancedParentheses(encodeUrl(params.url));

  const titlePart = params.title ? ` ${JSON.stringify(params.title)}` : '';

  return `${embedPrefix}[${escapedAlias}](${url}${titlePart})`;
}

/**
 * Returns the shared, mutable list of functions that provide default params for {@link generateMarkdownLink}.
 *
 * Each function is invoked on every {@link generateMarkdownLink} call and its result is merged into the params (later
 * registrations take precedence over the built-in defaults, but never over explicitly passed params). Register entries
 * by adding a `GenerateMarkdownLinkDefaultParamsComponent` to a component tree rather than mutating this list directly.
 *
 * @returns The mutable list of default-params functions.
 */
export function getGenerateMarkdownLinkDefaultParamsFns(): (() => Partial<GenerateMarkdownLinkParams>)[] {
  return getObsidianLibState<(() => Partial<GenerateMarkdownLinkParams>)[]>('generateMarkdownLinkDefaultParamsFns', []).value;
}

/**
 * The name a link caption shows for a file: the title property's value for a Markdown note that has one, else the
 * folder's name for a Markdown folder note, else the base name.
 *
 * This is the caption {@link generateMarkdownLink} gives a link when the caller passes no alias. The value is read
 * synchronously from the metadata cache, so a note not yet indexed gets its name.
 *
 * @param params - The file, the title property, and optionally the folder-note setup to judge it by.
 * @returns The display name.
 */
export function getLinkDisplayName(params: GetLinkDisplayNameParams): string {
  const { file } = params;
  if (isMarkdownFile(file)) {
    const title = getTitlePropertyValue(params);
    if (title !== null) {
      return title;
    }

    const folder = getFolderNoteFolder(params);
    if (folder) {
      return folder.name;
    }
  }

  return file.basename;
}

/**
 * Tests whether a link uses angle brackets, possibly embed:
 * `[title](<link>)`, `![title](<link>)`.
 *
 * @param link - Link to test
 * @returns Whether the link uses angle brackets
 */
export function hasAngleBrackets(link: string): boolean {
  const parseLinkResult = parseLink(link);
  return parseLinkResult?.hasAngleBrackets ?? false;
}

/**
 * Tests whether a link is an embed link:
 * `![[link]]`, `![title](link)`.
 *
 * @param link - Link to test
 * @returns Whether the link is an embed link
 */
export function hasEmbedSyntax(link: string): boolean {
  const parseLinkResult = parseLink(link);
  return parseLinkResult?.isEmbed ?? false;
}

/**
 * Tests whether a link has a leading dot, possibly embed:
 * `[[./link]]`, `[title](./link)`, `[title](<./link>)`,
 * `![[./link]]`, `![title](./link)`, `![title](<./link>)`.
 *
 * @param link - Link to test
 * @returns Whether the link has a leading dot
 */
export function hasLeadingDot(link: string): boolean {
  const parseLinkResult = parseLink(link);
  return parseLinkResult?.url.startsWith('./') ?? false;
}

/**
 * Tests whether a link has a leading slash, possibly embed:
 * `[[/link]]`, `[title](/link)`, `[title](</link>)`,
 * `![[/link]]`, `![title](/link)`, `![title](</link>)`.
 *
 * @param link - Link to test
 * @returns Whether the link has a leading slash
 */
export function hasLeadingSlash(link: string): boolean {
  const parseLinkResult = parseLink(link);
  return parseLinkResult?.url.startsWith('/') ?? false;
}

/**
 * Tests whether a link is a wikilink, possibly embed:
 * `[[link]]`, `![[link]]`.
 *
 * @param link - Link to test
 * @returns Whether the link is a wikilink
 */
export function hasWikilinkSyntax(link: string): boolean {
  const parseLinkResult = parseLink(link);
  return parseLinkResult?.isWikilink ?? false;
}

/**
 * Replaces the caption of one link, when the link carries exactly the given old caption.
 *
 * Only the caption changes: the target, the subpath, the angle brackets, the encoding and the title are kept as
 * written. A Markdown-style caption is compared unescaped and written escaped. A wikilink whose new caption equals its
 * link text becomes a bare wikilink, as {@link generateMarkdownLink} would write it.
 *
 * @param params - The link and the two captions.
 * @returns The link with the new caption, or `null` when the link does not carry the old caption, is an external
 *   link, or is a wikilink whose new caption a wikilink alias cannot carry (`]]` or a line break).
 */
export function replaceLinkCaption(params: ReplaceLinkCaptionParams): null | string {
  const { link, newCaption, oldCaption } = params;
  const parseLinkResult = parseLink(link);
  if (!parseLinkResult || parseLinkResult.isExternal || parseLinkResult.raw !== link) {
    return null;
  }

  const embedPrefix = parseLinkResult.isEmbed ? '!' : '';

  if (parseLinkResult.isWikilink) {
    const aliasSuffix = `|${oldCaption}]]`;
    if (parseLinkResult.alias !== oldCaption || !link.endsWith(aliasSuffix)) {
      return null;
    }

    const head = link.slice(0, -aliasSuffix.length);
    const linkText = head.slice(`${embedPrefix}[[`.length);
    if (newCaption === linkText) {
      return `${head}]]`;
    }

    // A wikilink alias has no escape for `]]` or a line break, so such a caption cannot be written into one.
    return WIKILINK_ALIAS_UNSAFE_REG_EXP.test(newCaption) ? null : `${head}|${newCaption}]]`;
  }

  if ((parseLinkResult.unescapedAlias ?? parseLinkResult.alias) !== oldCaption) {
    return null;
  }

  /* v8 ignore start -- A parsed Markdown-style link with a caption always starts with that caption. */
  const captionPrefix = `${embedPrefix}[${parseLinkResult.alias ?? ''}](`;
  return link.startsWith(captionPrefix)
    ? `${embedPrefix}[${escapeAlias(newCaption)}](${link.slice(captionPrefix.length)}`
    : null;
  /* v8 ignore stop */
}

/**
 * Determines if the alias of a link should be reset.
 *
 * @param params - The parameters for determining if the alias should be reset.
 * @returns Whether the alias should be reset.
 */
export function shouldResetAlias(params: ShouldResetAliasParams): boolean {
  const {
    app,
    displayText,
    isWikilink,
    newSourcePathOrFile,
    oldSourcePathOrFile = newSourcePathOrFile,
    oldTargetPath,
    targetPathOrFile
  } = params;
  if (isWikilink === false) {
    return false;
  }

  if (!displayText) {
    return true;
  }

  const targetFile = getFile({ app, pathOrFile: targetPathOrFile, shouldIncludeNonExisting: true });
  const newSourcePath = getPath(app, newSourcePathOrFile);
  const oldSourcePath = getPath(app, oldSourcePathOrFile);
  const newSourceFolder = dirname(newSourcePath);
  const oldSourceFolder = dirname(oldSourcePath);
  const aliasesToReset = new Set<string>();

  for (const pathOrFile of [targetFile.path, oldTargetPath]) {
    if (!pathOrFile) {
      continue;
    }

    const path = getPath(app, pathOrFile);
    aliasesToReset.add(path);
    aliasesToReset.add(basename(path));
    aliasesToReset.add(relative(newSourceFolder, path));
    aliasesToReset.add(relative(oldSourceFolder, path));
  }

  for (const sourcePath of [oldSourcePath, newSourcePath]) {
    aliasesToReset.add(app.metadataCache.fileToLinktext(targetFile, sourcePath, false));
  }

  const cleanDisplayText = replaceAll({
    $string: normalizePath(ensureNonNullable(displayText.split(' > ', 1)[0])),
    replacer: '',
    searchValue: /^\.\//g
  }).toLowerCase();

  for (const alias of aliasesToReset) {
    if (alias.toLowerCase() === cleanDisplayText) {
      return true;
    }

    const folder = dirname(alias);
    const base = basename(alias, extname(alias));
    if (join(folder, base).toLowerCase() === cleanDisplayText) {
      return true;
    }
  }

  return false;
}

/**
 * Splits a link into its link path and subpath.
 *
 * @param link - The link to split.
 * @returns An object containing the link path and subpath.
 */
export function splitSubpath(link: string): SplitSubpathResult {
  const parsed = parseLinktext(normalizeString(link));
  return {
    linkPath: parsed.path,
    subpath: parsed.subpath
  };
}

/**
 * Normalizes the `file://` links in a content string to a pretty form, converting backslashes to forward
 * slashes. Other links are left unchanged.
 *
 * @param params - The parameters for normalizing the links.
 * @returns A {@link Promise} that resolves to the content with normalized `file://` links.
 */
export async function updateFileUrlLinksInContent(params: UpdateFileUrlLinksInContentParams): Promise<string> {
  const { app, content, offsetRange, shouldSkipReference, shouldSkipReferencesInHeadings, shouldUseAngleBrackets = false } = params;
  return await editReferencesInContent(normalizeOptionalProperties<EditReferencesInContentParams>({
    abortSignal: params.abortSignal,
    app,
    content,
    offsetRange,
    referenceConverter: (reference) => normalizeFileUrlLink(reference, shouldUseAngleBrackets),
    shouldEditExternalLinks: true,
    shouldEditFrontmatterExternalLinks: true,
    shouldEditMultiValueFrontmatterExternalLinks: true,
    shouldSkipReference,
    shouldSkipReferencesInHeadings
  }));
}

/**
 * Normalizes the `file://` links in a file to a pretty form, converting backslashes to forward slashes.
 * Other links are left unchanged.
 *
 * @param params - The parameters for normalizing the links.
 * @returns A {@link Promise} that resolves when the links are normalized.
 */
export async function updateFileUrlLinksInFile(params: UpdateFileUrlLinksInFileParams): Promise<void> {
  const {
    app,
    offsetRange,
    pathOrFile,
    shouldSkipReference,
    shouldSkipReferencesInHeadings,
    shouldUseAngleBrackets = false,
    ...options
  } = params;
  await editReferences(normalizeOptionalProperties<EditReferencesParams>({
    app,
    // Forwarded by name rather than through `options`, so a later refactor cannot drop it silently.
    offsetRange,
    pathOrFile,
    referenceConverter: (reference) => normalizeFileUrlLink(reference, shouldUseAngleBrackets),
    shouldEditExternalLinks: true,
    shouldEditFrontmatterExternalLinks: true,
    shouldEditMultiValueFrontmatterExternalLinks: true,
    shouldSkipReference,
    shouldSkipReferencesInHeadings,
    ...options
  }));
}

/**
 * Updates a link based on the provided parameters.
 *
 * @param params - The parameters for updating the link.
 * @returns The updated link.
 */
export function updateLink(params: UpdateLinkParams): string {
  const {
    app,
    isEmptyEmbedAliasAllowed,
    linkPathFormat,
    linkSyntax,
    newSourcePathOrFile,
    newTargetPathOrFile,
    oldSourcePathOrFile,
    oldTargetPathOrFile = newTargetPathOrFile,
    reference,
    shouldEscapeAlias,
    shouldIncludeAttachmentExtensionToEmbedAlias,
    shouldUpdateFileNameAlias = true,
    shouldUseAngleBrackets,
    shouldUseLeadingDotForRelativePaths,
    shouldUseLeadingSlashForAbsolutePaths,
    titleProperty
  } = params;
  const originalLinkText = getReferenceLinkText(reference);
  if (!newTargetPathOrFile) {
    return originalLinkText;
  }
  const newTargetFile = getFile({ app, pathOrFile: newTargetPathOrFile, shouldIncludeNonExisting: true });
  const oldSourcePath = getPath(app, oldSourcePathOrFile ?? newSourcePathOrFile);
  const oldTargetPath = getPath(app, oldTargetPathOrFile);
  const isWikilink = shouldUseWikilinkSyntax(normalizeOptionalProperties<ShouldUseWikilinkSyntaxParams>({
    app,
    linkSyntax,
    originalLink: originalLinkText
  }));

  const { subpath } = splitSubpath(reference.link);

  /* v8 ignore start -- Canvas file node reference branch is hard to reproduce in unit tests. */
  if (isCanvasFile(newSourcePathOrFile) && isCanvasFileNodeReference(reference)) {
    return newTargetFile.path + subpath;

    /* v8 ignore stop */
  }

  const parseLinkResult = parseLink(originalLinkText);
  let alias: string | undefined;

  if (isWikilink && parseLinkResult?.alias) {
    alias = parseLinkResult.alias;
  }

  alias ??= shouldResetAlias(normalizeOptionalProperties<ShouldResetAliasParams>({
      app,
      displayText: reference.displayText,
      isWikilink,
      newSourcePathOrFile,
      oldSourcePathOrFile,
      oldTargetPath,
      targetPathOrFile: newTargetFile
    }))
    ? undefined
    : parseLinkResult?.alias;

  // Refresh a file-name alias to the new display name when the flag is set.
  // A file-name alias equals the OLD base name (with or without extension); a custom alias is kept.
  // Gating on the flag also refreshes wikilinks that carry an explicit alias.
  // Those previously short-circuited the refresh and kept the stale old base name.
  // The display name of a folder note is its folder's name, so `charlie.md` becoming `charlie/!.md` keeps `charlie`.
  // Gated like the refresh: a caller that keeps aliases as they are gets no title alias added either.
  let linkTitleProperty: string | undefined;
  if (shouldUpdateFileNameAlias) {
    linkTitleProperty = titleProperty;
    alias = refreshFileNameAlias({
      alias,
      app,
      canAddAlias: isWikilink && !subpath && !hasEmbedSyntax(originalLinkText),
      newTargetFile,
      oldTargetPath,
      titleProperty
    }) ?? undefined;
  }

  const newLink = generateMarkdownLink(normalizeOptionalProperties<GenerateMarkdownLinkParams>({
    alias,
    app,
    isEmptyEmbedAliasAllowed,
    isSingleSubpathAllowed: oldSourcePath === oldTargetPath && !!parseLinkResult?.alias,
    linkPathFormat,
    linkSyntax,
    originalLink: originalLinkText,
    shouldEscapeAlias,
    shouldIncludeAttachmentExtensionToEmbedAlias,
    shouldUseAngleBrackets,
    shouldUseLeadingDotForRelativePaths,
    shouldUseLeadingSlashForAbsolutePaths,
    sourcePathOrFile: newSourcePathOrFile,
    subpath,
    targetPathOrFile: newTargetFile,
    titleProperty: linkTitleProperty
  }));
  return newLink;
}

/**
 * Updates the links in a content string based on the provided parameters.
 *
 * @param params - The parameters for updating the links.
 * @returns A {@link Promise} that resolves to the content with updated links.
 */
export async function updateReferencesInContent(params: UpdateReferencesInContentParams): Promise<string> {
  const {
    abortSignal,
    app,
    content,
    isEmptyEmbedAliasAllowed,
    linkPathFormat,
    linkSyntax,
    linkSyntaxProvider,
    newSourcePathOrFile,
    offsetRange,
    oldSourcePathOrFile,
    shouldEscapeAlias,
    shouldIncludeAttachmentExtensionToEmbedAlias,
    shouldSkipReference,
    shouldSkipReferencesInHeadings,
    shouldUpdateEmbedOnlyLinks,
    shouldUpdateFileNameAlias,
    shouldUseAngleBrackets,
    shouldUseLeadingDotForRelativePaths,
    shouldUseLeadingSlashForAbsolutePaths,
    titleProperty
  } = params;

  return await editReferencesInContent(normalizeOptionalProperties<EditReferencesInContentParams>({
    abortSignal,
    app,
    content,
    offsetRange,
    referenceConverter: (reference) => {
      const isEmbedLink = hasEmbedSyntax(getReferenceLinkText(reference));
      return shouldUpdateEmbedOnlyLinks === undefined || shouldUpdateEmbedOnlyLinks === isEmbedLink
        ? convertLink(normalizeOptionalProperties<ConvertLinkParams>({
          app,
          isEmptyEmbedAliasAllowed,
          linkPathFormat,
          linkSyntax: linkSyntaxProvider?.(reference) ?? linkSyntax,
          newSourcePathOrFile,
          oldSourcePathOrFile,
          reference,
          shouldEscapeAlias,
          shouldIncludeAttachmentExtensionToEmbedAlias,
          shouldUpdateFileNameAlias,
          shouldUseAngleBrackets,
          shouldUseLeadingDotForRelativePaths,
          shouldUseLeadingSlashForAbsolutePaths,
          titleProperty
        }))
        : undefined;
    },
    shouldSkipReference,
    shouldSkipReferencesInHeadings
  }));
}

/**
 * Updates the links in a file based on the provided parameters.
 *
 * @param params - The parameters for updating the links.
 * @returns A {@link Promise} that resolves when the links are updated.
 */
export async function updateReferencesInFile(params: UpdateReferencesInFileParams): Promise<void> {
  const {
    app,
    isEmptyEmbedAliasAllowed,
    linkPathFormat,
    linkSyntax,
    linkSyntaxProvider,
    newSourcePathOrFile,
    offsetRange,
    oldSourcePathOrFile,
    shouldEscapeAlias,
    shouldIncludeAttachmentExtensionToEmbedAlias,
    shouldSkipReference,
    shouldSkipReferencesInHeadings,
    shouldUpdateEmbedOnlyLinks,
    shouldUpdateFileNameAlias,
    shouldUseAngleBrackets,
    shouldUseLeadingDotForRelativePaths,
    shouldUseLeadingSlashForAbsolutePaths,
    titleProperty
  } = params;

  if (isCanvasFile(newSourcePathOrFile) && !app.internalPlugins.getEnabledPluginById(InternalPluginName.Canvas)) {
    return;
  }

  await editReferences(normalizeOptionalProperties<EditReferencesParams>({
    ...params,
    // Named beside the `...params` spread, so a later refactor to explicit forwarding cannot drop it silently.
    offsetRange,
    pathOrFile: newSourcePathOrFile,
    referenceConverter: (reference) => {
      const isEmbedLink = hasEmbedSyntax(getReferenceLinkText(reference));
      return shouldUpdateEmbedOnlyLinks === undefined || shouldUpdateEmbedOnlyLinks === isEmbedLink
        ? convertLink(normalizeOptionalProperties<ConvertLinkParams>({
          app,
          isEmptyEmbedAliasAllowed,
          linkPathFormat,
          linkSyntax: linkSyntaxProvider?.(reference) ?? linkSyntax,
          newSourcePathOrFile,
          oldSourcePathOrFile,
          reference,
          shouldEscapeAlias,
          shouldIncludeAttachmentExtensionToEmbedAlias,
          shouldUpdateFileNameAlias,
          shouldUseAngleBrackets,
          shouldUseLeadingDotForRelativePaths,
          shouldUseLeadingSlashForAbsolutePaths,
          titleProperty
        }))
        : undefined;
    },
    shouldSkipReference,
    shouldSkipReferencesInHeadings
  }));
}

function defaultReferenceIdentityKeyProvider(reference: Reference): string {
  return JSON.stringify(reference);
}

/**
 * Backslash-escapes every unbalanced parenthesis of a link destination written without angle brackets.
 *
 * CommonMark lets such a destination hold parentheses only when they balance, so `x (c).md` stays one destination,
 * while `x (a.md` is no link at all and `x b).md` ends the destination at its `)`. A `)` with no open `(` before it is
 * escaped, and so is every `(` still open at the end. Balanced pairs stay literal, so an existing link is not rewritten.
 * The backslash form is what CommonMark decodes back, so a parse followed by a regeneration gives the same text.
 * The URL comes from `encodeUrl`, which percent-encodes every backslash, so no escape is present before this one.
 *
 * @param url - The encoded destination.
 * @returns The destination with its unbalanced parentheses escaped.
 */
function escapeUnbalancedParentheses(url: string): string {
  const openOffsets: number[] = [];
  const escapedOffsets = new Set<number>();
  for (const match of url.matchAll(/[()]/g)) {
    if (match[0] === '(') {
      openOffsets.push(match.index);
    } else if (openOffsets.pop() === undefined) {
      escapedOffsets.add(match.index);
    }
  }

  for (const offset of openOffsets) {
    escapedOffsets.add(offset);
  }

  let escapedUrl = '';
  let previousOffset = 0;
  for (const offset of [...escapedOffsets].sort((a, b) => a - b)) {
    escapedUrl += `${url.slice(previousOffset, offset)}\\`;
    previousOffset = offset;
  }

  return escapedUrl + url.slice(previousOffset);
}

function generateLinkText(params: GenerateLinkTextParams): string {
  const { app, config, subpath, targetFile } = params;
  let { sourcePath } = params;
  if (sourcePath === '/') {
    sourcePath = '';
  }

  let linkText: string;

  if (targetFile.path === sourcePath && subpath && config.isSingleSubpathAllowed) {
    linkText = '';
  } else {
    /* v8 ignore start -- All branches covered but v8 reports switch as partial. */
    switch (config.linkPathFormat) {
      /* v8 ignore stop */
      case FinalLinkPathFormat.AbsolutePathInVault: {
        linkText = targetFile.path;
        if (config.shouldUseLeadingSlashForAbsolutePaths && !linkText.startsWith('/')) {
          linkText = `/${linkText}`;
        }
        break;
      }
      case FinalLinkPathFormat.RelativePathToTheSource: {
        linkText = relative(dirname(sourcePath), targetFile.path);
        if (config.shouldUseLeadingDotForRelativePaths && !linkText.startsWith('.')) {
          linkText = `./${linkText}`;
        }
        break;
      }
      case FinalLinkPathFormat.ShortestPathWhenPossible: {
        const shortestName = isMarkdownFile(targetFile) ? targetFile.basename : targetFile.name;
        const matchedFiles = app.metadataCache.getLinkpathDest(shortestName, sourcePath);
        linkText = matchedFiles.length === 1 && matchedFiles[0] === targetFile ? targetFile.name : targetFile.path;
        break;
      }
      /* v8 ignore start -- All valid FinalLinkPathFormat values are handled above. */
      default: {
        assertNever(config.linkPathFormat);
      }
        /* v8 ignore stop */
    }
  }

  linkText = config.isWikilink
    ? trimEnd({
      $string: linkText,
      suffix: `.${MARKDOWN_FILE_EXTENSION}`
    })
    : linkText;
  linkText += subpath;

  return linkText;
}

function generateMarkdownLinkImpl(params: GenerateMarkdownLinkParams): string {
  const { app } = params;
  const targetFile = getFile(normalizeOptionalProperties<GetFileParams>({ app, pathOrFile: params.targetPathOrFile, shouldIncludeNonExisting: params.isNonExistingFileAllowed }));
  const sourcePath = getPath(app, params.sourcePathOrFile);
  const subpath = params.subpath ?? '';

  const linkConfig = getLinkConfig(params);
  const linkText = generateLinkText({
    app,
    config: linkConfig,
    sourcePath,
    subpath,
    targetFile
  });

  return linkConfig.isWikilink
    ? generateWikiLink({
      alias: params.alias ?? getDefaultWikilinkAlias({
        app,
        isEmbed: linkConfig.isEmbed,
        linkText,
        subpath,
        targetFile,
        titleProperty: params.titleProperty
      }) ?? undefined,
      isEmbed: linkConfig.isEmbed,
      linkText
    })
    : generateMarkdownStyleLink({
      config: linkConfig,
      linkText,
      markdownLinkParams: params,
      targetFile
    });
}

function generateMarkdownStyleLink(params: GenerateMarkdownStyleLinkParams): string {
  const { config, linkText, markdownLinkParams, targetFile } = params;
  let alias = markdownLinkParams.alias ?? '';
  let shouldEscapeAlias = markdownLinkParams.shouldEscapeAlias ?? false;
  if (!alias && (isMarkdownFile(targetFile) || !markdownLinkParams.isEmptyEmbedAliasAllowed)) {
    alias = !markdownLinkParams.shouldIncludeAttachmentExtensionToEmbedAlias || isMarkdownFile(targetFile)
      ? getLinkDisplayName({ app: markdownLinkParams.app, file: targetFile, titleProperty: markdownLinkParams.titleProperty })
      : targetFile.name;
    shouldEscapeAlias = true;
  }

  return generateRawMarkdownLink({
    alias,
    isEmbed: config.isEmbed,
    isWikilink: false,
    shouldEscapeAlias,
    shouldUseAngleBrackets: config.shouldUseAngleBrackets,
    url: linkText
  });
}

function generateWikiLink(params: GenerateWikiLinkParams): string {
  const { alias, isEmbed, linkText } = params;
  return generateRawMarkdownLink({
    isEmbed,
    isWikilink: true,
    ...(alias?.toLowerCase() === linkText.toLowerCase()
      ? { url: alias }
      : {
        alias,
        url: linkText
      })
  });
}

/**
 * The alias a wikilink gets when the caller gives none: the target's display name, when a title property is in use and
 * that name differs from the link text the wikilink would otherwise show.
 *
 * @param params - The link and its target.
 * @returns The alias, or `null` for a bare wikilink.
 */
function getDefaultWikilinkAlias(params: GetDefaultWikilinkAliasParams): null | string {
  const { app, isEmbed, linkText, subpath, targetFile, titleProperty } = params;
  // An embed shows the note, not its link text, and a subpath link shows the heading or block it points to.
  if (!titleProperty || isEmbed || subpath || !isMarkdownFile(targetFile)) {
    return null;
  }

  const displayName = getLinkDisplayName({ app, file: targetFile, titleProperty });
  // A wikilink alias cannot carry `]]` or a line break, and has no escape for them, so such a title is left out.
  return displayName === linkText || WIKILINK_ALIAS_UNSAFE_REG_EXP.test(displayName) ? null : displayName;
}

async function getFileChanges(params: GetFileChangesParams): Promise<FileChange[]> {
  const {
    cache,
    offsetRange,
    referenceConverter,
    referenceDefinitionConversion,
    shouldSkipReference,
    shouldSkipReferencesInHeadings = false
  } = params;
  let { abortSignal } = params;
  abortSignal ??= abortSignalNever();
  abortSignal.throwIfAborted();

  const references = getFileChangesReferences(params);
  if (references === null) {
    return [];
  }

  const changes: FileChange[] = [];

  const tablePositions: TablePosition[] = (cache?.sections ?? []).filter((section) => section.type === 'table').map((section) => ({
    end: section.position.end.offset,
    start: section.position.start.offset
  }));

  const getFileChangesDebugger = getObsidianLibDebugger('Link:getFileChanges');

  for (const reference of references) {
    abortSignal.throwIfAborted();

    if (offsetRange !== undefined && !isReferenceInOffsetRange(reference, offsetRange)) {
      getFileChangesDebugger(
        isReferenceCache(reference)
          ? 'Skipping a link that is not fully contained in the offset range'
          : 'Skipping a link that carries no position within the content, so it can never be in the offset range',
        { link: reference.original, offsetRange }
      );
      continue;
    }

    if (shouldSkipReferencesInHeadings && isReferenceInHeading(reference, cache)) {
      getFileChangesDebugger('Skipping a link inside a heading', { link: reference.original });
      continue;
    }

    if (shouldSkipReference?.(reference)) {
      getFileChangesDebugger('Skipping a link the caller excluded', { link: reference.original });
      continue;
    }

    const newContent = await referenceConverter(reference, abortSignal);
    abortSignal.throwIfAborted();
    if (newContent === undefined || newContent === null) {
      continue;
    }

    const fileChange = referenceToFileChange(reference, newContent);

    // A canvas text-node change restores its own escaped divider in `applyCanvasChanges`, and a canvas has no
    // top-level table sections, so only a note's change needs this.
    if (shouldEscapeWikilinkDivider(fileChange, tablePositions)) {
      fileChange.newContent = fileChange.newContent.replaceAll(OPTIONALLY_ESCAPED_WIKILINK_DIVIDER_REGEXP, () => ESCAPED_WIKILINK_DIVIDER);
    }

    changes.push(fileChange);
  }

  if (cache) {
    changes.push(...(await getReferenceDefinitionFileChanges({ abortSignal, cache, offsetRange, referenceDefinitionConversion })));
  }

  return changes;
}

function getFileChangesReferences(params: GetFileChangesParams): null | readonly Reference[] {
  const {
    cache,
    canvasReferences,
    shouldIncludeExternalLinks = false,
    shouldIncludeFrontmatterExternalLinks = false,
    shouldIncludeMultiValueFrontmatterExternalLinks = false
  } = params;

  if (canvasReferences) {
    return canvasReferences;
  }

  return cache
    ? getReferences({ cache, shouldIncludeExternalLinks, shouldIncludeFrontmatterExternalLinks, shouldIncludeMultiValueFrontmatterExternalLinks })
    : null;
}

function getFinalLinkPathFormat(app: App, linkPathFormat: LinkPathFormat = LinkPathFormat.ObsidianSettingsDefault): FinalLinkPathFormat {
  switch (linkPathFormat) {
    case LinkPathFormat.AbsolutePathInVault: {
      return FinalLinkPathFormat.AbsolutePathInVault;
    }
    case LinkPathFormat.ObsidianSettingsDefault: {
      return resolveFinalLinkPathFormatFromObsidianSettings(app);
    }
    case LinkPathFormat.RelativePathToTheSource: {
      return FinalLinkPathFormat.RelativePathToTheSource;
    }
    case LinkPathFormat.ShortestPathWhenPossible: {
      return FinalLinkPathFormat.ShortestPathWhenPossible;
    }
    default: {
      assertNever(linkPathFormat);
    }
  }
}

function getLinkConfig(params: GenerateMarkdownLinkParams): LinkConfig {
  const { app } = params;
  return {
    isEmbed: params.isEmbed ?? (!!params.originalLink && hasEmbedSyntax(params.originalLink)),
    isSingleSubpathAllowed: params.isSingleSubpathAllowed ?? true,
    isWikilink: shouldUseWikilinkSyntax(normalizeOptionalProperties<ShouldUseWikilinkSyntaxParams>({
      app,
      linkSyntax: params.linkSyntax,
      originalLink: params.originalLink
    })),
    linkPathFormat: getFinalLinkPathFormat(app, params.linkPathFormat),
    shouldUseAngleBrackets: params.shouldUseAngleBrackets ?? (params.originalLink ? hasAngleBrackets(params.originalLink) : undefined) ?? false,
    shouldUseLeadingDotForRelativePaths: params.shouldUseLeadingDotForRelativePaths
      ?? (params.originalLink ? hasLeadingDot(params.originalLink) : undefined) ?? false,
    shouldUseLeadingSlashForAbsolutePaths: params.shouldUseLeadingSlashForAbsolutePaths
      ?? (params.originalLink ? hasLeadingSlash(params.originalLink) : undefined) ?? false
  };
}

async function getReferenceDefinitionFileChanges(params: GetReferenceDefinitionFileChangesParams): Promise<FileChange[]> {
  const { abortSignal, cache, offsetRange, referenceDefinitionConversion } = params;
  const changes: FileChange[] = [];
  if (!referenceDefinitionConversion) {
    return changes;
  }

  const getReferenceDefinitionFileChangesDebugger = getObsidianLibDebugger('Link:getReferenceDefinitionFileChanges');

  // A canvas cache carries no `referenceLinks`, so this loop only ever visits a note's definitions.
  for (const definition of cache.referenceLinks ?? []) {
    abortSignal.throwIfAborted();

    if (offsetRange !== undefined && !isPositionInOffsetRange(definition.position, offsetRange)) {
      getReferenceDefinitionFileChangesDebugger('Skipping a reference definition that is not fully contained in the offset range', {
        definition,
        offsetRange
      });
      continue;
    }

    const newDestination = await referenceDefinitionConversion.converter(definition, abortSignal);
    abortSignal.throwIfAborted();
    if (newDestination === undefined || newDestination === null) {
      continue;
    }

    const fileChange = referenceDefinitionToFileChange({ content: referenceDefinitionConversion.content, definition, newDestination });
    if (fileChange) {
      changes.push(fileChange);
    }
  }

  return changes;
}

/**
 * Reads a note's title property.
 *
 * @param params - The note and the property.
 * @returns The trimmed value when it is a non-empty string, `null` otherwise.
 */
function getTitlePropertyValue(params: GetLinkDisplayNameParams): null | string {
  const { app, file, titleProperty } = params;
  if (!titleProperty) {
    return null;
  }

  // A note created a moment ago may have no cache entry yet: the name stands in then, rather than a wait.
  const value: unknown = app.metadataCache.getFileCache(file)?.frontmatter?.[titleProperty];
  if (typeof value !== 'string') {
    return null;
  }

  const title = value.trim();
  return title || null;
}

function getUndefinedPayload(): undefined {
  // A single-target rewrite has nothing to remember per link: the target is implied.
}

function normalizeFileUrlLink(reference: Reference, shouldUseAngleBrackets: boolean): MaybeReturn<string> {
  if (isParseLinkFrontmatterReference(reference)) {
    // A frontmatter value holds a bare URL (re-serialized/quoted as YAML), not a `[alias](url)` markdown link.
    return reference.parseLinkResult.isFileUrl ? normalizeFileUrl(reference.parseLinkResult.url) : undefined;
  }

  if (!isParseLinkReference(reference)) {
    return;
  }

  const { parseLinkResult } = reference;
  if (!parseLinkResult.isFileUrl) {
    return;
  }

  // A bare URL in the text, as opposed to a markdown link or an autolink, has no brackets of any kind.
  const isBareUrl = !/^[!<[]/.test(parseLinkResult.raw);
  if (isBareUrl) {
    // Wrapping a bare URL as `[](<url>)` would hide its text, so only its slashes change, and its encoding stays as written.
    return normalizeFileUrl(parseLinkResult.raw);
  }

  return generateRawMarkdownLink(normalizeOptionalProperties<GenerateRawMarkdownLinkParams>({
    alias: parseLinkResult.alias,
    isEmbed: parseLinkResult.isEmbed,
    isWikilink: false,
    shouldUseAngleBrackets,
    url: normalizeFileUrl(parseLinkResult.url)
  }));
}

/**
 * Refreshes a file-name alias to the display name of the renamed target.
 *
 * @param params - The current alias, and the target before and after.
 * @returns The alias to use.
 */
function refreshFileNameAlias(params: RefreshFileNameAliasParams): null | string {
  const { alias, app, canAddAlias, newTargetFile, oldTargetPath, titleProperty } = params;
  const oldBaseName = basename(oldTargetPath, extname(oldTargetPath));
  const folderNoteConfig = resolveFolderNoteConfig({ app });
  const nameDisplayName = getLinkDisplayName({ app, config: folderNoteConfig, file: newTargetFile, titleProperty: '' });
  const displayName = getLinkDisplayName({ app, config: folderNoteConfig, file: newTargetFile, titleProperty });
  const isFolderNote = nameDisplayName !== newTargetFile.basename;
  // A folder rename leaves the note `charlie/!.md` named as it was, so its old display name was the old folder's name.
  const oldFolderNoteDisplayName = isFolderNote && folderNoteConfig.location === FolderNoteLocation.InsideFolder
      && oldBaseName === newTargetFile.basename
    ? basename(dirname(oldTargetPath))
    : null;

  function refreshName(name: string): string {
    if (name === oldBaseName || name === oldFolderNoteDisplayName) {
      return displayName;
    }

    if (name === basename(oldTargetPath)) {
      // A caption written with its extension is a file name, so it takes the new file's name rather than a title.
      return isFolderNote ? `${nameDisplayName}.${newTargetFile.extension}` : newTargetFile.name;
    }

    return name;
  }

  if (alias === undefined) {
    // An alias-less wikilink to `charlie/!` would display `!`, so it takes the folder's name as its alias, or its title.
    return displayName !== newTargetFile.basename && canAddAlias ? displayName : null;
  }

  // An embed alias may end in a size (`photo|532`, `photo.png|532x400`): refresh the name before it and keep the size.
  // A custom alias such as `caption|532` is kept, because its name part is not a file name.
  const sizeSuffixMatch = EMBED_ALIAS_SIZE_SUFFIX_REG_EXP.exec(alias);
  return sizeSuffixMatch
    ? refreshName(alias.slice(0, sizeSuffixMatch.index)) + sizeSuffixMatch[0]
    : refreshName(alias);
}

function resolveFinalLinkPathFormatFromObsidianSettings(app: App): FinalLinkPathFormat {
  const newLinkFormat = getNewLinkFormat(app);
  switch (newLinkFormat) {
    case 'absolute': {
      return FinalLinkPathFormat.AbsolutePathInVault;
    }
    case 'relative': {
      return FinalLinkPathFormat.RelativePathToTheSource;
    }
    case 'shortest': {
      return FinalLinkPathFormat.ShortestPathWhenPossible;
    }
    default: {
      assertNever(newLinkFormat);
    }
  }
}

function resolveSnapshotReferenceIdentityKeyProvider(params: ResolveSnapshotReferenceIdentityKeyProviderParams): (reference: Reference) => string {
  const { callerName, explicitReferenceIdentityKeyProvider, snapshot } = params;
  const recordedReferenceIdentityKeyProvider = snapshotReferenceIdentityKeyProviders.get(snapshot);
  if (
    explicitReferenceIdentityKeyProvider && recordedReferenceIdentityKeyProvider
    && explicitReferenceIdentityKeyProvider !== recordedReferenceIdentityKeyProvider
  ) {
    throw new Error(
      `${callerName} was passed a referenceIdentityKeyProvider that differs from the one the snapshot was built with. `
        + 'The snapshot is keyed by the other, so no link would match. Omit the parameter to use the snapshot\'s own.'
    );
  }
  return explicitReferenceIdentityKeyProvider ?? recordedReferenceIdentityKeyProvider ?? defaultReferenceIdentityKeyProvider;
}

function shouldEscapeWikilinkDivider(fileChange: FileChange, tablePositions: TablePosition[]): boolean {
  // A frontmatter or canvas change carries no position within the content, so it is never inside a table.
  return isContentChange(fileChange) && UNESCAPED_WIKILINK_DIVIDER_REGEXP.test(fileChange.newContent) && tablePositions.some((tablePosition) => tablePosition.start <= fileChange.reference.position.start.offset && fileChange.reference.position.end.offset <= tablePosition.end);
}

function shouldUseWikilinkSyntax(params: ShouldUseWikilinkSyntaxParams): boolean {
  const { app, linkSyntax, originalLink } = params;
  const resolvedSyntax = linkSyntax ?? LinkSyntax.PreserveExisting;
  switch (resolvedSyntax) {
    case LinkSyntax.Markdown: {
      return false;
    }
    case LinkSyntax.ObsidianSettingsDefault: {
      return shouldUseWikilinks(app);
    }
    case LinkSyntax.PreserveExisting: {
      return originalLink === undefined ? shouldUseWikilinks(app) : hasWikilinkSyntax(originalLink);
    }
    case LinkSyntax.Wikilink: {
      return true;
    }
    default: {
      assertNever(resolvedSyntax);
    }
  }
}

function toReferenceDefinitionConversion(
  content: string,
  referenceDefinitionConverter: ((definition: ReferenceLinkCache) => Promisable<MaybeReturn<null | string>>) | undefined
): null | ReferenceDefinitionConversion {
  return referenceDefinitionConverter
    ? { content, converter: referenceDefinitionConverter }
    : null;
}

function validateOffsetRange(offsetRange: OffsetRange): void {
  if (offsetRange.startOffset < 0) {
    throw new Error(`Invalid offset range: the start offset ${String(offsetRange.startOffset)} must not be negative.`);
  }

  if (offsetRange.endOffset < offsetRange.startOffset) {
    throw new Error(`Invalid offset range: the end offset ${String(offsetRange.endOffset)} must not be less than the start offset ${String(offsetRange.startOffset)}.`);
  }
}
