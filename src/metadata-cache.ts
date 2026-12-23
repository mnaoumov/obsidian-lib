/**
 * @file
 *
 * This module provides utility functions for working with the metadata cache in Obsidian.
 */

import type { ApiContract } from '@mnaoumov/typescript-lib/api-contract';
import type { RetryOptions } from '@mnaoumov/typescript-lib/async';
import type { DisposableEx } from '@mnaoumov/typescript-lib/disposable';
import type { CustomArrayDict } from '@obsidian-typings/obsidian-public-latest';
import type {
  App,
  CachedMetadata,
  Pos,
  Reference,
  ReferenceCache,
  TAbstractFile
} from 'obsidian';

import {
  createArgumentsSchema,
  createTypeGuardSchema
} from '@mnaoumov/typescript-lib/api-contract';
import { CallbackDisposable } from '@mnaoumov/typescript-lib/disposable';
import { printError } from '@mnaoumov/typescript-lib/error';
import {
  getNestedPropertyValue,
  normalizeOptionalProperties
} from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import {
  CustomArrayDictImpl,
  isFrontmatterLinkCache,
  isReferenceCache,
  parentFolderPath
} from '@obsidian-typings/obsidian-public-latest/implementations';

import type { RetryOnFileSystemTimeoutParams } from './file-system-timeout.ts';
import type { PathOrFile } from './file-system.ts';
import type { CombinedFrontmatter } from './frontmatter.ts';
import type {
  ParseLinkFrontmatterReference,
  ParseLinkFrontmatterReferenceWithOffsets,
  ParseLinkReference
} from './parse-link.ts';

import { retryWithTimeoutNotice } from './async-with-notice.ts';
import { getIndexedBacklinksForFile } from './backlink-index.ts';
import { waitForEvent } from './events.ts';
import { retryOnFileSystemTimeout } from './file-system-timeout.ts';
import {
  getFile,
  getFileOrNull,
  getFolder,
  getPath,
  isCanvasFile,
  isFile,
  isPathOrFile
} from './file-system.ts';
import {
  isFrontmatterLinkCacheWithOffsets,
  toFrontmatterLinkCacheWithOffsets
} from './frontmatter-link-cache-with-offsets.ts';
import { parseFrontmatter } from './frontmatter.ts';
import { t } from './i18n/i18n.ts';
import { getObsidianLibState } from './obsidian-lib-state.ts';
import {
  parseFrontmatterLinks,
  parseLinks,
  toParseLinkReference
} from './parse-link.ts';
import { findPluginApi } from './plugin/plugin-api.ts';
import {
  getReferenceLinkText,
  sortReferences
} from './reference.ts';
import {
  readSafe,
  saveNote
} from './vault.ts';

/**
 * A parsing feature that was applied when computing a {@link CachedMetadataEx}.
 */
export enum CachedMetadataExFeature {
  /**
   * The external links parsed from the note content body.
   */
  ExternalLinks = 'ExternalLinks',

  /**
   * The external links parsed from single-link note frontmatter values.
   */
  FrontmatterExternalLinks = 'FrontmatterExternalLinks',

  /**
   * The external links parsed from multi-link note frontmatter values.
   */
  MultiValueFrontmatterExternalLinks = 'MultiValueFrontmatterExternalLinks',

  /**
   * The internal links parsed from multi-link note frontmatter values, which Obsidian does not natively cache.
   */
  MultiValueFrontmatterLinks = 'MultiValueFrontmatterLinks',

  /**
   * Obsidian's native metadata parsing (internal links, embeds, frontmatter links).
   */
  Native = 'Native'
}

/**
 * An extended {@link CachedMetadata} that records which parsing {@link CachedMetadataExFeature}s were
 * applied (via {@link CachedMetadataEx.features}) and carries the resulting external links. Each links
 * array is populated only when its corresponding feature is present in {@link CachedMetadataEx.features}.
 */
export interface CachedMetadataEx extends CachedMetadata {
  /**
   * The external links parsed from the note content body. Populated only when
   * {@link CachedMetadataExFeature.ExternalLinks} is applied.
   */
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Metadata parsing populates this optional cache feature after reading the note.
  externalLinks?: ParseLinkReference[];

  /**
   * The parsing features that were applied when computing this cache.
   */
  readonly features: CachedMetadataExFeature[];

  /**
   * The external links parsed from single-link (single-value) note frontmatter values. Populated only
   * when {@link CachedMetadataExFeature.FrontmatterExternalLinks} is applied.
   */
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Metadata parsing populates this optional cache feature after reading the note.
  frontmatterExternalLinks?: ParseLinkFrontmatterReference[];

  /**
   * The external links parsed from multi-link (multi-value) note frontmatter values. Populated only when
   * {@link CachedMetadataExFeature.MultiValueFrontmatterExternalLinks} is applied.
   */
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Metadata parsing populates this optional cache feature after reading the note.
  multiValueFrontmatterExternalLinks?: ParseLinkFrontmatterReferenceWithOffsets[];

  /**
   * The internal links parsed from multi-link (multi-value) note frontmatter values. Populated only when
   * {@link CachedMetadataExFeature.MultiValueFrontmatterLinks} is applied.
   */
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Metadata parsing populates this optional cache feature after reading the note.
  multiValueFrontmatterLinks?: ParseLinkFrontmatterReferenceWithOffsets[];
}

/**
 * Options for {@link getBacklinksForFileSafe}.
 */
export interface GetBacklinksForFileSafeOptions extends RetryOptions {
  /**
   * Whether to show a timeout notice.
   *
   * @default `true`
   */
  readonly shouldShowTimeoutNotice?: boolean;
}

/**
 * Parameters for {@link getBacklinksForFileSafe}.
 */
export interface GetBacklinksForFileSafeParams extends GetBacklinksForFileSafeOptions {
  /**
   * The Obsidian application instance.
   */
  readonly app: App;

  /**
   * The path or file object.
   */
  readonly pathOrFile: PathOrFile;
}

/**
 * Options for {@link getCacheSafe}.
 */
export interface GetCacheSafeOptions extends ParseCacheOptions {
  /**
   * Stops the retries made while the vault is too busy to answer.
   */
  readonly abortSignal?: AbortSignal;
}

/**
 * Params for {@link getReferences}.
 */
export interface GetReferencesParams {
  /**
   * The cached metadata to retrieve the references from.
   */
  readonly cache: CachedMetadata;

  /**
   * Whether to include the embeds (`cache.embeds`).
   *
   * @default `true`
   */
  readonly shouldIncludeEmbeds?: boolean;

  /**
   * Whether to include the external links parsed from the note body. Requires the cache to be a
   * {@link CachedMetadataEx}.
   *
   * @default `false`
   */
  readonly shouldIncludeExternalLinks?: boolean;

  /**
   * Whether to include the external links parsed from single-link (single-value) note frontmatter
   * values. Requires the cache to be a {@link CachedMetadataEx}.
   *
   * @default `false`
   */
  readonly shouldIncludeFrontmatterExternalLinks?: boolean;

  /**
   * Whether to include the frontmatter links (`cache.frontmatterLinks`).
   *
   * @default `true`
   */
  readonly shouldIncludeFrontmatterLinks?: boolean;

  /**
   * Whether to include the body links (`cache.links`).
   *
   * @default `true`
   */
  readonly shouldIncludeLinks?: boolean;

  /**
   * Whether to include the external links parsed from multi-link (multi-value) note frontmatter values,
   * i.e. the offset-carrying frontmatter external links (narrowed via
   * {@link isFrontmatterLinkCacheWithOffsets}). Requires the cache to be a {@link CachedMetadataEx}.
   *
   * @default `false`
   */
  readonly shouldIncludeMultiValueFrontmatterExternalLinks?: boolean;

  /**
   * Whether to include the internal links parsed from multi-link (multi-value) note frontmatter values.
   * Requires the cache to be a {@link CachedMetadataEx}.
   *
   * @default `false`
   */
  readonly shouldIncludeMultiValueFrontmatterLinks?: boolean;
}

/**
 * Options for the parsing performed by {@link getCacheSafe} and {@link parseMetadata} beyond Obsidian's
 * native metadata parsing. Each option is opt-in; enabling it adds the corresponding
 * {@link CachedMetadataExFeature} and populates the matching links array.
 */
export interface ParseCacheOptions {
  /**
   * Whether to parse the external links from the note content body.
   *
   * @default `false`
   */
  readonly shouldParseExternalLinks?: boolean;

  /**
   * Whether to parse the external links from single-link (single-value) note frontmatter values.
   *
   * @default `false`
   */
  readonly shouldParseFrontmatterExternalLinks?: boolean;

  /**
   * Whether to parse the external links from multi-link (multi-value) note frontmatter values.
   *
   * @default `false`
   */
  readonly shouldParseMultiValueFrontmatterExternalLinks?: boolean;

  /**
   * Whether to parse the internal links from multi-link (multi-value) note frontmatter values.
   *
   * @default `false`
   */
  readonly shouldParseMultiValueFrontmatterLinks?: boolean;
}

/**
 * Options for {@link parseMetadata}.
 */
export type ParseMetadataOptions = ParseCacheOptions;

/**
 * Parameters for {@link registerFileCacheForNonExistingFile}.
 */
export interface RegisterFileCacheForNonExistingFileParams {
  /**
   * The Obsidian app instance.
   */
  readonly app: App;

  /**
   * The file cache to register.
   */
  readonly cache: CachedMetadata;

  /**
   * The path or file to register the file cache for.
   */
  readonly pathOrFile: PathOrFile;
}

/**
 * The slice of `Advanced Metadata Cache`'s published API this module calls, declared here rather than imported,
 * because that plugin is not a dependency (rule L9 in `AGENTS.md`). Its `api.d.ts` declares the whole of it.
 */
interface AdvancedMetadataCacheBacklinksApi {
  /**
   * Answers from the plugin's backlink cache.
   *
   * @param pathOrFile - The path or file object.
   * @returns The backlinks, or `null` while the plugin's `Backlinks` module is off.
   */
  readonly getBacklinksForFile: (pathOrFile: PathOrFile) => CustomArrayDict<Reference> | null;

  /**
   * Answers from the plugin's backlink cache once the pending file changes have been processed.
   *
   * @param pathOrFile - The path or file object.
   * @returns A {@link Promise} that resolves to the backlinks, or to `null` while the plugin's `Backlinks`
   *   module is off.
   */
  readonly getBacklinksForFileSafe: (pathOrFile: PathOrFile) => Promise<CustomArrayDict<Reference> | null>;
}

/**
 * A position in a canvas metadata entry built by `Advanced Canvas`, which adds the id of the node the reference is in.
 */
interface CanvasEntryPos extends Pos {
  readonly nodeId: string;
}

/**
 * A selector for a feature-gated link category in {@link getReferences}.
 */
interface FeatureLinkSelector {
  /**
   * A human-readable description of the link category, used in error messages.
   */
  readonly description: string;

  /**
   * The feature that must be present in the cache for this category to be available.
   */
  readonly feature: CachedMetadataExFeature;

  /**
   * Selects the links for this category from the cache.
   */
  readonly select: (cache: CachedMetadataEx) => Reference[];

  /**
   * Whether to include this category.
   */
  readonly shouldInclude: boolean;
}

/**
 * Params for {@link toParsedCachedMetadataEx}.
 */
interface ToParsedCachedMetadataExParams {
  /**
   * The plain cached metadata to wrap.
   */
  readonly cache: CachedMetadata;

  /**
   * The note content the offsets index into, used for body external-link parsing.
   */
  readonly content: string;

  /**
   * The parse options controlling which links to parse.
   */
  readonly options: ParseCacheOptions;
}

/**
 * The plugin id of the `Advanced Metadata Cache` plugin, the successor to `Backlink Cache`.
 *
 * Used by {@link hasBacklinkCachePlugin}, and as the provider id under which {@link getBacklinksForFileOrPath} and {@link getBacklinksForFileSafe} look up the plugin's published API.
 */
export const ADVANCED_METADATA_CACHE_PLUGIN_ID = 'advanced-metadata-cache';

/**
 * The contract versions of `Advanced Metadata Cache`'s API this module compiled against. `1.3.0` is the first to carry the two backlink methods.
 */
const ADVANCED_METADATA_CACHE_BACKLINKS_API_VERSION_RANGE = '^1.3.0';

/**
 * The schemas of a backlink method's payloads: the one path-or-file argument, and the backlinks or `null`.
 *
 * A copy of the `getBacklinksForFile` and `getBacklinksForFileSafe` entries of `ADVANCED_METADATA_CACHE_API_CONTRACT`, which `Advanced Metadata Cache` ships as
 * its root `api-contract.ts` and publishes. Keep the guards in agreement with that file, so the provider and this consumer check one definition.
 */
const ADVANCED_METADATA_CACHE_BACKLINKS_METHOD_CONTRACT = {
  input: createArgumentsSchema<[pathOrFile: PathOrFile]>([{ expected: 'a path or a file', typeGuard: isPathOrFile }]),
  output: createTypeGuardSchema({ expected: 'a backlinks dictionary or null', typeGuard: isNullableBacklinksDict })
};

/**
 * The contract of the members of `Advanced Metadata Cache`'s API this module calls, so a record that lacks either is passed over, and a payload that breaks its signature is reported while the `obsidian-lib:validate-plugin-api-payloads` debug switch is on.
 */
const ADVANCED_METADATA_CACHE_BACKLINKS_API_CONTRACT: ApiContract<AdvancedMetadataCacheBacklinksApi> = {
  getBacklinksForFile: ADVANCED_METADATA_CACHE_BACKLINKS_METHOD_CONTRACT,
  getBacklinksForFileSafe: ADVANCED_METADATA_CACHE_BACKLINKS_METHOD_CONTRACT
};

/**
 * The plugin id of the retired `Backlink Cache` plugin, superseded by {@link ADVANCED_METADATA_CACHE_PLUGIN_ID}.
 *
 * Still recognized by {@link hasBacklinkCachePlugin}, deliberately. Removing a plugin from the community registry blocks new installs; it uninstalls nothing, so every existing user keeps it until they migrate by hand.
 *
 * It may be dropped when all three of the following hold, and not before: `Advanced Metadata Cache` is listed in the community registry, so migrating is possible at all; the final `Backlink Cache` handover release has been out for at least twelve months; and this library is cutting a major release anyway, because dropping the id silently un-gates canvas link handling for anyone who has not migrated. There is no cost pressure to drop it earlier - recognizing a dead id is one string comparison on a path that already reads a plugin registry.
 */
export const BACKLINK_CACHE_PLUGIN_ID = 'backlink-cache';

/**
 * Ensures that the metadata cache is ready for all files: initialized, and with no indexing or link resolution queued.
 *
 * Call it before a plugin builds its own index over the vault, so the two do not compete for the main thread and the
 * disk while Obsidian is still indexing.
 *
 * Obsidian's own `onCleanCache` is not enough on its own. Read from Obsidian `1.15.1`, it calls back at once whenever
 * nothing is in progress, and it does not look at `initialized`: before `MetadataCache.initialize()` has queued the
 * files whose cache is stale, nothing is in progress, so it reports a clean cache that is still empty. So this waits for
 * the `finished` event `initialize()` triggers first, then for `onCleanCache`, and checks again after each callback,
 * because another callback may have queued new work.
 *
 * @param app - The Obsidian app instance.
 * @returns A {@link Promise} that resolves when the metadata cache is ready.
 */
export async function ensureMetadataCacheReady(app: App): Promise<void> {
  const { metadataCache } = app;
  if (!metadataCache.initialized) {
    await waitForEvent({ events: metadataCache, name: 'finished' });
  }

  while (!isMetadataCacheReady(app)) {
    await new Promise<void>((resolve) => {
      metadataCache.onCleanCache(resolve);
    });
  }
}

/**
 * Retrieves the backlinks for a file or path.
 * NOTE: The file may be non-existent.
 *
 * When `Advanced Metadata Cache` publishes its backlinks API and its `Backlinks` module is on, its cache answers.
 * Otherwise the answer comes from a backlink index whose cost is proportional to the candidate notes rather than
 * to every reference in the vault, and which gives the same references Obsidian's own `getBacklinksForFile` gives.
 *
 * @param app - The Obsidian application instance.
 * @param pathOrFile - The path or file object.
 * @returns The backlinks for the file.
 */
export function getBacklinksForFileOrPath(app: App, pathOrFile: PathOrFile): CustomArrayDict<Reference> {
  const file = getFile({ app, pathOrFile, shouldIncludeNonExisting: true });
  using _registration = registerFiles(app, [file]);
  return findAdvancedMetadataCacheBacklinksApi()?.getBacklinksForFile(file) ?? getIndexedBacklinksForFile(app, file);
}

/**
 * Retrieves the backlinks for a file safely.
 *
 * When `Advanced Metadata Cache` publishes its backlinks API and its `Backlinks` module is on, that API answers.
 *
 * Otherwise this is NOT a pure read. It verifies
 * each backlink against the note's current text, and to do that it calls {@link saveNote} on every
 * note that links to the file, which saves any open editor view of those notes that has unsaved
 * changes. Call it from an explicit user action. Do not call it from an automatic trigger (a vault or
 * metadata event, a save or render patch) that only decides whether to act. There, a forced save can
 * race another plugin's in-flight editor change.
 *
 * @param params - The parameters for retrieving the backlinks.
 * @returns A {@link Promise} that resolves to an array dictionary of backlinks.
 */
export async function getBacklinksForFileSafe(params: GetBacklinksForFileSafeParams): Promise<CustomArrayDict<Reference>> {
  const { app, pathOrFile, ...options } = params;
  const cachedBacklinks = await findAdvancedMetadataCacheBacklinksApi()?.getBacklinksForFileSafe(pathOrFile);
  if (cachedBacklinks) {
    return cachedBacklinks;
  }

  let backlinks: CustomArrayDict<Reference> = new CustomArrayDictImpl<Reference>();
  await retryWithTimeoutNotice({
    async operationFunction(abortSignal) {
      abortSignal.throwIfAborted();
      const file = getFile({ app, pathOrFile });
      await ensureMetadataCacheReady(app);
      abortSignal.throwIfAborted();
      backlinks = getBacklinksForFileOrPath(app, file);
      for (const notePath of backlinks.keys()) {
        abortSignal.throwIfAborted();
        const note = getFileOrNull({ app, pathOrFile: notePath });
        if (!note) {
          return false;
        }

        // A canvas holder cannot be checked against its text. Its file-node references carry no position, and
        // Obsidian reports a text-node embed with a position into that node's own text, not into the canvas JSON,
        // so slicing the file at it never gives the link back and the retry would never end.
        if (isCanvasFile(note)) {
          continue;
        }

        const content = await readSafe(app, note, { abortSignal });
        abortSignal.throwIfAborted();
        if (!content) {
          return false;
        }
        const references = backlinks.get(notePath);
        if (!references) {
          return false;
        }

        // Parsed only when a frontmatter link needs it: a note whose YAML does not parse still holds body links,
        // and `null` marks a parse that failed, so its frontmatter links are skipped rather than retried forever.
        let frontmatter: CombinedFrontmatter<unknown> | null | undefined;
        for (const reference of references) {
          let actualLink: string;
          if (isReferenceCache(reference)) {
            actualLink = content.slice(reference.position.start.offset, reference.position.end.offset);
          } else if (isFrontmatterLinkCache(reference)) {
            if (frontmatter === undefined) {
              frontmatter = parseFrontmatterOrNull(content, notePath);
            }
            if (frontmatter === null) {
              continue;
            }
            const propertyValue = getNestedPropertyValue(frontmatter, reference.key);
            if (typeof propertyValue !== 'string') {
              return false;
            }

            const linkWithOffsets = toFrontmatterLinkCacheWithOffsets(reference);
            actualLink = propertyValue.slice(linkWithOffsets.startOffset, linkWithOffsets.endOffset);
          } else {
            continue;
          }
          if (actualLink !== getReferenceLinkText(reference)) {
            return false;
          }
        }
      }

      return true;
    },
    operationName: t(($) => $.obsidianLib.metadataCache.getBacklinksForFilePath, { filePath: getPath(app, pathOrFile) }),
    pluginNoticeComponent: null,
    retryOptions: options,
    shouldShowTimeoutNotice: options.shouldShowTimeoutNotice ?? true
  });

  return backlinks;
}

/**
 * Retrieves the cached metadata for a given file or path.
 *
 * This is NOT a pure read: before it reads the cache, it calls {@link saveNote}, which saves any
 * open editor view of the note that has unsaved changes. That save is why the cache matches what the
 * user sees, and why a command that rewrites the note can use this safely without its rewrite being
 * clobbered. It is also a write on the note. So do not call this from an automatic trigger (a vault
 * or metadata event, a save or render patch, a layout hook) that only decides whether to act: a
 * forced save one tick after another plugin has dispatched a change into the editor can leave
 * Obsidian's editor rendering stale state. A read-only probe on the note's current text should use
 * {@link parseMetadata} on that text instead. It needs no view, no cache and no save.
 *
 * It retries while the vault is too busy to answer (see `retryOnFileSystemTimeout` in
 * `@mnaoumov/obsidian-lib/file-system-timeout`).
 *
 * @param app - The Obsidian app instance.
 * @param fileOrPath - The file or path to retrieve the metadata for.
 * @param options - The parse options controlling which additional links to parse, and the abort signal.
 * @returns The cached metadata for the file, or `null` if it doesn't exist.
 */
export async function getCacheSafe(app: App, fileOrPath: PathOrFile, options: GetCacheSafeOptions = {}): Promise<CachedMetadataEx | null> {
  const file = getFileOrNull({ app, pathOrFile: fileOrPath });
  if (!file) {
    return null;
  }

  const { abortSignal, ...parseOptions } = options;
  try {
    return await retryOnFileSystemTimeout(normalizeOptionalProperties<RetryOnFileSystemTimeoutParams<CachedMetadataEx | null>>({
      abortSignal,
      operationFunction: async () => {
        let cache: CachedMetadata | null;
        if (file.deleted) {
          cache = app.metadataCache.getFileCache(file);
        } else {
          await saveNote(app, file);

          const fileCacheEntry = app.metadataCache.fileCache[file.path];
          const isUpToDate = fileCacheEntry?.mtime === file.stat.mtime
            && fileCacheEntry.size === file.stat.size
            && Object.hasOwn(app.metadataCache.metadataCache, fileCacheEntry.hash);
          if (!isUpToDate) {
            await app.metadataCache.computeFileMetadataAsync(file);
            await ensureMetadataCacheReady(app);
          }
          cache = app.metadataCache.getFileCache(file);
        }

        if (cache === null) {
          return null;
        }

        // Only the body-external parse needs the file content; frontmatter parsing uses the cached
        // frontmatter, so avoid reading the content unless it is actually needed.
        const content = parseOptions.shouldParseExternalLinks ? await app.vault.cachedRead(file) : '';
        return toParsedCachedMetadataEx({ cache, content, options: parseOptions });
      },
      operationName: `Read the metadata of '${file.path}'`
    }));
  } catch (error) {
    if (file.deleted) {
      return null;
    }

    throw error;
  }
}

/**
 * Retrieves the front matter from the metadata cache safely.
 *
 * It reads through {@link getCacheSafe}, so it saves any open editor view of the note that has
 * unsaved changes. See {@link getCacheSafe} for when that save matters and what to use instead.
 *
 * @typeParam CustomFrontmatter - The type of custom front matter.
 * @param app - The Obsidian app instance.
 * @param pathOrFile - The path or file to retrieve the front matter from.
 * @returns The combined front matter.
 */
export async function getFrontmatterSafe<CustomFrontmatter = unknown>(app: App, pathOrFile: PathOrFile): Promise<CombinedFrontmatter<CustomFrontmatter>> {
  const cache = await getCacheSafe(app, pathOrFile);
  return (cache?.frontmatter ?? {}) as CombinedFrontmatter<CustomFrontmatter>;
}

/**
 * Retrieves the selected references (links, embeds, frontmatter links and the opted-in extras) from the
 * provided cache.
 *
 * @param params - The parameters for retrieving the references.
 * @returns The selected references.
 */
export function getReferences(params: GetReferencesParams): Reference[] {
  const {
    cache,
    shouldIncludeEmbeds = true,
    shouldIncludeExternalLinks = false,
    shouldIncludeFrontmatterExternalLinks = false,
    shouldIncludeFrontmatterLinks = true,
    shouldIncludeLinks = true,
    shouldIncludeMultiValueFrontmatterExternalLinks = false,
    shouldIncludeMultiValueFrontmatterLinks = false
  } = params;

  let references: Reference[] = [
    ...(shouldIncludeLinks ? cache.links ?? [] : []),
    ...(shouldIncludeEmbeds ? cache.embeds ?? [] : []),
    ...(shouldIncludeFrontmatterLinks ? cache.frontmatterLinks ?? [] : [])
  ];

  const featureLinkSelectors: FeatureLinkSelector[] = [
    {
      description: 'body external links',
      feature: CachedMetadataExFeature.ExternalLinks,
      select: (cacheEx) => ensureNonNullable(cacheEx.externalLinks),
      shouldInclude: shouldIncludeExternalLinks
    },
    {
      description: 'frontmatter external links',
      feature: CachedMetadataExFeature.FrontmatterExternalLinks,
      select: (cacheEx) => ensureNonNullable(cacheEx.frontmatterExternalLinks),
      shouldInclude: shouldIncludeFrontmatterExternalLinks
    },
    {
      description: 'multi-value frontmatter external links',
      feature: CachedMetadataExFeature.MultiValueFrontmatterExternalLinks,
      select: (cacheEx) => ensureNonNullable(cacheEx.multiValueFrontmatterExternalLinks),
      shouldInclude: shouldIncludeMultiValueFrontmatterExternalLinks
    },
    {
      description: 'multi-value frontmatter links',
      feature: CachedMetadataExFeature.MultiValueFrontmatterLinks,
      select: (cacheEx) => ensureNonNullable(cacheEx.multiValueFrontmatterLinks),
      shouldInclude: shouldIncludeMultiValueFrontmatterLinks
    }
  ];

  for (const featureLinkSelector of featureLinkSelectors) {
    if (!featureLinkSelector.shouldInclude) {
      continue;
    }

    if (!isCachedMetadataEx(cache) || !cache.features.includes(featureLinkSelector.feature)) {
      throw new Error(`Cannot include ${featureLinkSelector.description}: the cache was not computed with the ${featureLinkSelector.feature} feature.`);
    }

    references.push(...featureLinkSelector.select(cache));
  }

  sortReferences(references);

  // BUG: https://forum.obsidian.md/t/bug-duplicated-links-in-metadatacache-inside-footnotes/85551
  references = references.filter((reference, index) => {
    if (index === 0) {
      return true;
    }

    const previousReference = ensureNonNullable(references[index - 1]);

    if (isReferenceCache(reference) && isReferenceCache(previousReference)) {
      return !isSameReferenceCache(reference, previousReference);
    }

    if (isFrontmatterLinkCache(reference) && isFrontmatterLinkCache(previousReference)) {
      const linkStartOffset = isFrontmatterLinkCacheWithOffsets(reference) ? reference.startOffset : 0;
      const previousLinkStartOffset = isFrontmatterLinkCacheWithOffsets(previousReference) ? previousReference.startOffset : 0;
      return reference.key !== previousReference.key || isFrontmatterLinkCacheWithOffsets(reference) !== isFrontmatterLinkCacheWithOffsets(previousReference)
        || linkStartOffset !== previousLinkStartOffset;
    }

    return true;
  });

  return references;
}

/**
 * Determines whether a backlink cache plugin is currently loaded - either `Advanced Metadata Cache` ({@link ADVANCED_METADATA_CACHE_PLUGIN_ID}) or its retired predecessor `Backlink Cache` ({@link BACKLINK_CACHE_PLUGIN_ID}).
 *
 * Such a plugin keeps a drain-on-read backlink index and indexes canvas metadata, so a caller that compensates for Obsidian's own gaps can stand down while one is present. Both ids are recognized; {@link BACKLINK_CACHE_PLUGIN_ID} records when the retired one may be dropped.
 *
 * This reads the LOADED plugin instance rather than `app.plugins.enabledPlugins`, deliberately: the question is whether the plugin's patches are in place right now, and they are not until it has loaded. Plugins load in an unspecified order, so call this from a user-driven path rather than from plugin load - see rule L25 in `AGENTS.md`.
 *
 * @param app - The Obsidian app instance.
 * @returns `true` if a backlink cache plugin is loaded, otherwise `false`.
 */
export function hasBacklinkCachePlugin(app: App): boolean {
  return app.plugins.getPlugin(ADVANCED_METADATA_CACHE_PLUGIN_ID) !== null || app.plugins.getPlugin(BACKLINK_CACHE_PLUGIN_ID) !== null;
}

/**
 * Determines whether a cache is a {@link CachedMetadataEx} (i.e. it was computed with external-link
 * parsing enabled).
 *
 * @param cache - The cache to check.
 * @returns `true` if the cache is a {@link CachedMetadataEx}, otherwise `false`.
 */
export function isCachedMetadataEx(cache: CachedMetadata): cache is CachedMetadataEx {
  return 'features' in cache;
}

/**
 * Checks whether the metadata cache is ready: initialized, and with no indexing or link resolution queued.
 *
 * A long indexing loop can check it between chunks and `await` {@link ensureMetadataCacheReady} when it is `false`, so
 * the loop pauses while Obsidian indexes again, for example after a sync or a mass rename.
 *
 * @param app - The Obsidian app instance.
 * @returns Whether the metadata cache is ready.
 */
export function isMetadataCacheReady(app: App): boolean {
  const { metadataCache } = app;
  return metadataCache.initialized && metadataCache.isCacheClean();
}

/**
 * Parses the metadata for a given string.
 *
 * @param app - The Obsidian app instance.
 * @param $string - The string to parse the metadata for.
 * @param options - The parse options controlling which additional links to parse.
 * @returns The parsed metadata.
 */
export async function parseMetadata(app: App, $string: string, options: ParseMetadataOptions = {}): Promise<CachedMetadataEx> {
  const encoder = new TextEncoder();
  const buffer = encoder.encode($string).buffer;
  const cache = await app.metadataCache.computeMetadataAsync(buffer) ?? {};
  return toParsedCachedMetadataEx({ cache, content: $string, options });
}

/**
 * Registers the file cache for a non-existing file.
 *
 * @param params - The parameters for registering the file cache.
 * @returns A {@link DisposableEx} that unregisters the file cache when disposed, for use with `using`.
 */
export function registerFileCacheForNonExistingFile(params: RegisterFileCacheForNonExistingFileParams): DisposableEx {
  const { app, cache, pathOrFile } = params;
  const file = getFile({ app, pathOrFile, shouldIncludeNonExisting: true });
  if (!file.deleted) {
    throw new Error('File is existing');
  }

  app.metadataCache.fileCache[file.path] = {
    hash: file.path,
    mtime: 0,
    size: 0
  };

  app.metadataCache.metadataCache[file.path] = cache;

  return new CallbackDisposable({
    callback: (): void => {
      unregisterFileCacheForNonExistingFile(app, file);
    }
  });
}

/**
 * Registers files in the Obsidian app.
 *
 * @param app - The Obsidian app instance.
 * @param files - The files to register.
 * @returns A {@link DisposableEx} that unregisters the files when disposed, for use with `using`.
 */
export function registerFiles(app: App, files: TAbstractFile[]): DisposableEx {
  const registeredFilesCounts = getRegisteredFilesCounts();

  for (let file of files) {
    while (file.deleted) {
      let count = registeredFilesCounts.get(file.path) ?? 0;
      count++;
      registeredFilesCounts.set(file.path, count);

      app.vault.fileMap[file.path] = file;

      if (isFile(file)) {
        app.metadataCache.uniqueFileLookup.add(file.name.toLowerCase(), file);
      }

      file = getFolder({
        app,
        pathOrFolder: parentFolderPath(file.path),
        shouldIncludeNonExisting: true
      });
    }
  }

  return new CallbackDisposable({
    callback: (): void => {
      unregisterFiles(app, files);
    }
  });
}

/**
 * Unregisters the file cache for a non-existing file.
 *
 * @param app - The Obsidian app instance.
 * @param pathOrFile - The path or file to unregister the file cache for.
 */
export function unregisterFileCacheForNonExistingFile(app: App, pathOrFile: PathOrFile): void {
  const file = getFile({ app, pathOrFile, shouldIncludeNonExisting: true });
  if (!file.deleted) {
    throw new Error('File is existing');
  }
  // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- We have no other way to delete the property.
  delete app.metadataCache.fileCache[file.path];
  // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- We have no other way to delete the property.
  delete app.metadataCache.metadataCache[file.path];
}

/**
 * Unregisters files from the Obsidian app.
 *
 * @param app - The Obsidian app instance.
 * @param files - The files to unregister.
 */
export function unregisterFiles(app: App, files: TAbstractFile[]): void {
  const registeredFilesCounts = getRegisteredFilesCounts();

  for (let file of files) {
    while (file.deleted) {
      let count = registeredFilesCounts.get(file.path) ?? 1;
      count--;
      registeredFilesCounts.set(file.path, count);
      if (count === 0) {
        registeredFilesCounts.delete(file.path);
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- We have no other way to delete the property.
        delete app.vault.fileMap[file.path];

        if (isFile(file)) {
          app.metadataCache.uniqueFileLookup.remove(file.name.toLowerCase(), file);
        }
      }

      file = getFolder({
        app,
        pathOrFolder: parentFolderPath(file.path),
        shouldIncludeNonExisting: true
      });
    }
  }
}

function findAdvancedMetadataCacheBacklinksApi(): AdvancedMetadataCacheBacklinksApi | null {
  return findPluginApi<AdvancedMetadataCacheBacklinksApi>({
    apiVersionRange: ADVANCED_METADATA_CACHE_BACKLINKS_API_VERSION_RANGE,
    contract: ADVANCED_METADATA_CACHE_BACKLINKS_API_CONTRACT,
    pluginId: ADVANCED_METADATA_CACHE_PLUGIN_ID
  });
}

function getNodeId(position: CanvasEntryPos | Pos): null | string {
  // An `in` check first, because reading a missing member of a consumer's test double can throw.
  return 'nodeId' in position ? position.nodeId : null;
}

function getRegisteredFilesCounts(): Map<string, number> {
  return getObsidianLibState('registeredFilesCounts', new Map<string, number>()).value;
}

/**
 * Structurally recognizes the backlinks dictionary another plugin's copy built, or `null`. The class it was built from lives in that copy, so `instanceof` cannot be used (rule L9 in `AGENTS.md`).
 *
 * @param value - The value to check.
 * @returns Whether the value is `null` or reads as a backlinks dictionary.
 */
function isNullableBacklinksDict(value: unknown): value is CustomArrayDict<Reference> | null {
  return value === null
    || (typeof value === 'object'
      && Reflect.get(value, 'data') instanceof Map
      && typeof Reflect.get(value, 'get') === 'function'
      && typeof Reflect.get(value, 'keys') === 'function');
}

/**
 * Checks whether two references are one and the same reference reported twice.
 *
 * A start offset alone does not tell them apart outside a note: `Advanced Canvas` gives every link of a canvas's
 * text nodes start offset 0, stores the node index as the end offset and adds the node id to the position. Links of
 * one text node share even all of that, so the link and its original text are compared too.
 *
 * @param reference - The reference.
 * @param otherReference - The other reference.
 * @returns Whether the references are the same.
 */
function isSameReferenceCache(reference: ReferenceCache, otherReference: ReferenceCache): boolean {
  const position = reference.position;
  const otherPosition = otherReference.position;
  return position.start.offset === otherPosition.start.offset
    && position.end.offset === otherPosition.end.offset
    && reference.link === otherReference.link
    && reference.original === otherReference.original
    && getNodeId(position) === getNodeId(otherPosition);
}

function parseExternalBodyLinks(content: string, cache: CachedMetadata): ParseLinkReference[] {
  const frontmatterEndOffset = cache.frontmatterPosition?.end.offset ?? 0;
  return parseLinks(content)
    .filter((parseLinkResult) => parseLinkResult.isExternal && parseLinkResult.startOffset >= frontmatterEndOffset)
    .map((parseLinkResult) => toParseLinkReference({ content, parseLinkResult }));
}

function parseFrontmatterOrNull(content: string, path: string): CombinedFrontmatter<unknown> | null {
  try {
    return parseFrontmatter(content);
  } catch (error) {
    printError(new Error(`Frontmatter parsing failed in ${path}`, { cause: error }));
    return null;
  }
}

function toParsedCachedMetadataEx(params: ToParsedCachedMetadataExParams): CachedMetadataEx {
  const { cache, content, options } = params;
  const features: CachedMetadataExFeature[] = [CachedMetadataExFeature.Native];
  const result: CachedMetadataEx = { ...cache, features };

  if (options.shouldParseExternalLinks) {
    result.externalLinks = parseExternalBodyLinks(content, cache);
    features.push(CachedMetadataExFeature.ExternalLinks);
  }

  if (
    options.shouldParseFrontmatterExternalLinks
    || options.shouldParseMultiValueFrontmatterExternalLinks
    || options.shouldParseMultiValueFrontmatterLinks
  ) {
    const frontmatterLinks = parseFrontmatterLinks(cache.frontmatter);

    if (options.shouldParseFrontmatterExternalLinks) {
      result.frontmatterExternalLinks = frontmatterLinks.frontmatterExternalLinks;
      features.push(CachedMetadataExFeature.FrontmatterExternalLinks);
    }

    if (options.shouldParseMultiValueFrontmatterExternalLinks) {
      result.multiValueFrontmatterExternalLinks = frontmatterLinks.multiValueFrontmatterExternalLinks;
      features.push(CachedMetadataExFeature.MultiValueFrontmatterExternalLinks);
    }

    if (options.shouldParseMultiValueFrontmatterLinks) {
      result.multiValueFrontmatterLinks = frontmatterLinks.multiValueFrontmatterLinks;
      features.push(CachedMetadataExFeature.MultiValueFrontmatterLinks);
    }
  }

  return result;
}
