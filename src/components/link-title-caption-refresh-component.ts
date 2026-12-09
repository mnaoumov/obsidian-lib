/**
 * @file
 *
 * Component that refreshes the link captions written from a note's title when that title changes without a rename.
 */

import type {
  App,
  CachedMetadata,
  TAbstractFile,
  TFile
} from 'obsidian';

import { invokeAsyncSafely } from '@mnaoumov/typescript-lib/async';
import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';

import type { ResourceLockComponent } from '../resource-lock.ts';
import type { PluginNoticeComponent } from './plugin-notice-component.ts';

import { getObsidianLibDebugger } from '../debug.ts';
import {
  isFile,
  isMarkdownFile
} from '../file-system.ts';
import {
  editBacklinks,
  getLinkDisplayName,
  replaceLinkCaption
} from '../link.ts';
import { getReferenceLinkText } from '../reference.ts';
import { MetadataCacheReadyComponent } from './metadata-cache-ready-component.ts';

/**
 * The default quiet period, in milliseconds, after the last title change of a note before its links are rewritten.
 */
export const DEFAULT_LINK_TITLE_CAPTION_REFRESH_DELAY_IN_MILLISECONDS = 2000;

/**
 * Constructor params for {@link LinkTitleCaptionRefreshComponent}.
 */
export interface LinkTitleCaptionRefreshComponentConstructorParams {
  /**
   * The Obsidian app instance.
   */
  readonly app: App;

  /**
   * The quiet period, in milliseconds, after the last title change of a note before its links are rewritten. Typing a
   * title changes the metadata many times; only the title the note settles on is written into the links.
   *
   * @default {@link DEFAULT_LINK_TITLE_CAPTION_REFRESH_DELAY_IN_MILLISECONDS}
   */
  readonly delayInMilliseconds?: number;

  /**
   * The notice component the rewrite of each backlink note reports a slow write through, or `null` for none.
   */
  readonly pluginNoticeComponent: null | PluginNoticeComponent;

  /**
   * The resource lock component the rewrite of each backlink note respects, or `null` for none.
   */
  readonly resourceLockComponent: null | ResourceLockComponent;

  /**
   * Returns the frontmatter property whose value is a note's title, as passed to `generateMarkdownLink` as
   * `titleProperty`. It is read on every change, so a setting can back it. `''` turns the refresh off.
   *
   * @returns The title property.
   */
  readonly titlePropertyProvider: () => string;
}

/**
 * Rewrites the link captions written from a note's title when that title changes and the note is not renamed.
 *
 * `generateMarkdownLink` with a `titleProperty` captions a link with the note's title, and a rename keeps such a
 * caption current. A title edit alone rewrites nothing in Obsidian, so this component does it: when a note's display
 * name (see `getLinkDisplayName`) changes because its title changed, every backlink whose caption equals the old display
 * name gets the new one. A note that gains a title therefore turns captions equal to its name into the title, and one
 * that loses its title turns them back. A link without a caption, such as a bare wikilink, is left alone, and so is a
 * link whose caption is anything else.
 *
 * The old title has to be remembered, because Obsidian's `changed` event carries only the new metadata. It is kept per
 * `TFile` object, which a rename keeps, and is read for every note once the metadata cache is ready, and again whenever
 * the title property changes. Changes before the metadata cache is ready are Obsidian's own indexing and are ignored.
 */
export class LinkTitleCaptionRefreshComponent extends MetadataCacheReadyComponent {
  /**
   * The quiet period after the last title change of a note before its links are rewritten.
   */
  protected readonly delayInMilliseconds: number;

  /**
   * The notice component the rewrites report a slow write through, or `null` for none.
   */
  protected readonly pluginNoticeComponent: null | PluginNoticeComponent;

  /**
   * The resource lock component the rewrites respect, or `null` for none.
   */
  protected readonly resourceLockComponent: null | ResourceLockComponent;

  /**
   * Returns the title property, `''` when the refresh is off.
   */
  protected readonly titlePropertyProvider: () => string;

  private isMetadataCacheReady = false;
  private readonly pendingOldDisplayNames = new Map<TFile, string>();
  private readonly pendingTimeouts = new Map<TFile, number>();
  private queue: Promise<void> = noopAsync();
  private seededTitleProperty = '';
  private readonly titles = new Map<TFile, null | string>();

  /**
   * Creates a new component.
   *
   * @param params - The constructor params.
   */
  public constructor(params: LinkTitleCaptionRefreshComponentConstructorParams) {
    super(params.app);
    this.delayInMilliseconds = params.delayInMilliseconds ?? DEFAULT_LINK_TITLE_CAPTION_REFRESH_DELAY_IN_MILLISECONDS;
    this.pluginNoticeComponent = params.pluginNoticeComponent;
    this.resourceLockComponent = params.resourceLockComponent;
    this.titlePropertyProvider = params.titlePropertyProvider;
  }

  /**
   * Starts every rewrite still waiting for its quiet period, and waits for all of them to finish.
   *
   * @returns A {@link Promise} that resolves once no rewrite is pending.
   */
  public async flush(): Promise<void> {
    const files = [...this.pendingTimeouts.keys()];
    for (const file of files) {
      window.clearTimeout(this.pendingTimeouts.get(file));
      this.pendingTimeouts.delete(file);
      this.schedule(file);
    }
    await this.queue;
  }

  /**
   * Subscribes to the metadata and vault events.
   */
  public override onload(): void {
    super.onload();

    this.registerEvent(this.app.metadataCache.on('changed', (file, _data, cache) => {
      this.handleMetadataChanged(file, cache);
    }));
    this.registerEvent(this.app.vault.on('delete', (file) => {
      this.forget(file);
    }));
    this.register(() => {
      for (const timeout of this.pendingTimeouts.values()) {
        window.clearTimeout(timeout);
      }
      this.pendingTimeouts.clear();
      this.pendingOldDisplayNames.clear();
      this.titles.clear();
      this.seededTitleProperty = '';
      this.isMetadataCacheReady = false;
    });
  }

  /**
   * Reads every note's title, so the first change to each one has an old value to compare with.
   */
  protected override onMetadataCacheReady(): void {
    this.isMetadataCacheReady = true;
    this.seed(this.titlePropertyProvider());
  }

  private forget(file: TAbstractFile): void {
    if (!isFile(file)) {
      return;
    }

    window.clearTimeout(this.pendingTimeouts.get(file));
    this.pendingTimeouts.delete(file);
    this.pendingOldDisplayNames.delete(file);
    this.titles.delete(file);
  }

  private handleMetadataChanged(file: TFile, cache: CachedMetadata): void {
    if (!this.isMetadataCacheReady || !isMarkdownFile(file)) {
      return;
    }

    const titleProperty = this.titlePropertyProvider();
    if (titleProperty !== this.seededTitleProperty) {
      // Titles read under another property say nothing about this one, and this note's old value is already gone.
      this.seed(titleProperty);
      return;
    }

    if (!titleProperty) {
      return;
    }

    const newTitle = readTitle(cache, titleProperty);
    const oldTitle = this.titles.get(file);
    this.titles.set(file, newTitle);
    // A note created after the seed has no old title: its first change only records one.
    if (oldTitle === undefined || oldTitle === newTitle) {
      return;
    }

    // The display name before the first change of a burst is the one the links still carry.
    if (!this.pendingOldDisplayNames.has(file)) {
      this.pendingOldDisplayNames.set(file, oldTitle ?? getLinkDisplayName({ app: this.app, file, titleProperty: '' }));
    }

    window.clearTimeout(this.pendingTimeouts.get(file));
    this.pendingTimeouts.set(
      file,
      window.setTimeout(() => {
        this.pendingTimeouts.delete(file);
        this.schedule(file);
      }, this.delayInMilliseconds)
    );
  }

  private async refreshCaptions(file: TFile): Promise<void> {
    const oldDisplayName = this.pendingOldDisplayNames.get(file);
    this.pendingOldDisplayNames.delete(file);
    const titleProperty = this.titlePropertyProvider();
    if (oldDisplayName === undefined || !this._loaded || !titleProperty || this.app.vault.getFileByPath(file.path) !== file) {
      return;
    }

    const newDisplayName = getLinkDisplayName({ app: this.app, file, titleProperty });
    if (newDisplayName === oldDisplayName) {
      return;
    }

    getObsidianLibDebugger('LinkTitleCaptionRefreshComponent')('Refreshing link captions', {
      newDisplayName,
      oldDisplayName,
      path: file.path
    });

    // Each link is judged by its text when its note is rewritten, never by a position captured earlier.
    await editBacklinks({
      app: this.app,
      pathOrFile: file,
      pluginNoticeComponent: this.pluginNoticeComponent,
      referenceConverter: (reference) =>
        replaceLinkCaption({
          link: getReferenceLinkText(reference),
          newCaption: newDisplayName,
          oldCaption: oldDisplayName
        }),
      resourceLockComponent: this.resourceLockComponent
    });
  }

  private schedule(file: TFile): void {
    const run = this.queue.then(() => this.refreshCaptions(file));
    // One failed rewrite must not stop the ones queued after it; it is reported on its own.
    this.queue = run.catch(noop);
    invokeAsyncSafely(() => run);
  }

  private seed(titleProperty: string): void {
    this.titles.clear();
    this.seededTitleProperty = titleProperty;
    if (!titleProperty) {
      return;
    }

    for (const file of this.app.vault.getMarkdownFiles()) {
      this.titles.set(file, readTitle(this.app.metadataCache.getFileCache(file), titleProperty));
    }
  }
}

function readTitle(cache: CachedMetadata | null, titleProperty: string): null | string {
  const value: unknown = cache?.frontmatter?.[titleProperty];
  return typeof value === 'string' ? value.trim() || null : null;
}
