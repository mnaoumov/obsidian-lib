/**
 * @file
 *
 * Components that perform work once the workspace layout and the metadata cache are both ready.
 */

import type { LayoutReadyWorkspace } from '@obsidian-typings/obsidian-public-latest';
import type { App } from 'obsidian';
import type { Promisable } from 'type-fest';

import { noop } from '@mnaoumov/typescript-lib/function';

import type {
  PluginNoticeComponent,
  PluginNoticeComponentDelayedNotice
} from './plugin-notice-component.ts';

import { t } from '../i18n/i18n.ts';
import { ensureMetadataCacheReady } from '../metadata-cache.ts';
import { LayoutReadyComponent } from './layout-ready-component.ts';

/**
 * How long the wait for Obsidian's indexing must last before the indexing notice is shown, by default. Obsidian's own
 * `Indexing vault...` notice waits the same second, so a warm start shows neither.
 */
export const DEFAULT_INDEXING_NOTICE_DELAY_IN_MILLISECONDS = 1000;

/**
 * Options for {@link CallbackMetadataCacheReadyComponent}: the same as {@link MetadataCacheReadyComponentConstructorOptions}.
 */
export type CallbackMetadataCacheReadyComponentConstructorOptions = MetadataCacheReadyComponentConstructorOptions;

/**
 * Options for {@link MetadataCacheReadyComponent}.
 */
export interface MetadataCacheReadyComponentConstructorOptions {
  /**
   * How long the wait for Obsidian's indexing must last before the indexing notice is shown.
   *
   * @default {@link DEFAULT_INDEXING_NOTICE_DELAY_IN_MILLISECONDS}
   */
  readonly indexingNoticeDelayInMilliseconds?: number;

  /**
   * The plugin's notice component. When given, a notice `Waiting for Obsidian indexing to finish...`, headed with the
   * plugin's name, is shown while the component waits for Obsidian's indexing, so the user knows the plugin is not
   * ready yet. When omitted, no notice is shown.
   */
  readonly pluginNoticeComponent?: PluginNoticeComponent;

  /**
   * Whether to show the indexing notice, read once the wait starts (after the plugin's settings have loaded), so a
   * plugin can honor its own setting that turns its start-up notice off.
   *
   * @default `() => true`
   */
  readonly shouldShowIndexingNotice?: () => boolean;
}

interface SharedIndexingNotice {
  readonly notice: PluginNoticeComponentDelayedNotice;
  readonly waiters: Set<MetadataCacheReadyComponent>;
}

// One notice per notice component: a plugin often runs many of these components at once (`Advanced Metadata Cache`
// runs about fourteen), and they all wait for the same indexing.
const sharedIndexingNotices = new WeakMap<PluginNoticeComponent, SharedIndexingNotice>();

/**
 * A component that runs {@link MetadataCacheReadyComponent.onMetadataCacheReady} once the workspace layout is ready AND
 * the metadata cache has finished indexing.
 *
 * Start a plugin's own whole-vault index from here rather than from `onload` or `onLayoutReady`: layout ready comes
 * before the metadata cache finishes, and two indexers running at once compete for the main thread and the disk.
 */
export class MetadataCacheReadyComponent extends LayoutReadyComponent {
  private releaseIndexingNotice: (() => void) | null = null;

  /**
   * Creates a new MetadataCacheReadyComponent instance.
   *
   * @param app - The Obsidian App instance.
   * @param metadataCacheReadyOptions - The options, among them the plugin notice component that shows the indexing notice.
   */
  public constructor(app: App, protected readonly metadataCacheReadyOptions: MetadataCacheReadyComponentConstructorOptions = {}) {
    super(app);
  }

  /**
   * Closes the indexing notice when the component unloads during the wait.
   */
  public override onunload(): void {
    this.hideIndexingNotice();
    super.onunload();
  }

  /**
   * Waits for the metadata cache, then runs {@link onMetadataCacheReady} unless the component was unloaded meanwhile.
   *
   * @param workspace - The workspace, typed as a {@link LayoutReadyWorkspace}, whose layout members are set.
   */
  protected override async onLayoutReady(workspace: LayoutReadyWorkspace): Promise<void> {
    this.showIndexingNotice();
    try {
      await ensureMetadataCacheReady(this.app);
    } finally {
      this.hideIndexingNotice();
    }

    if (!this._loaded) {
      return;
    }

    await this.onMetadataCacheReady(workspace);
  }

  /**
   * Executes once the workspace layout and the metadata cache are both ready.
   *
   * @param _workspace - The workspace, typed as a {@link LayoutReadyWorkspace}, whose layout members are set.
   */
  protected onMetadataCacheReady(_workspace: LayoutReadyWorkspace): Promisable<void> {
    noop();
  }

  private hideIndexingNotice(): void {
    const release = this.releaseIndexingNotice;
    this.releaseIndexingNotice = null;
    release?.();
  }

  private showIndexingNotice(): void {
    const { pluginNoticeComponent } = this.metadataCacheReadyOptions;
    if (!pluginNoticeComponent) {
      return;
    }

    if (!(this.metadataCacheReadyOptions.shouldShowIndexingNotice?.() ?? true)) {
      return;
    }

    let shared = sharedIndexingNotices.get(pluginNoticeComponent);
    if (!shared) {
      shared = {
        notice: pluginNoticeComponent.showNoticeAfterDelay({
          content: () => t(($) => $.obsidianLib.notices.waitingForObsidianIndexing),
          delayInMilliseconds: this.metadataCacheReadyOptions.indexingNoticeDelayInMilliseconds ?? DEFAULT_INDEXING_NOTICE_DELAY_IN_MILLISECONDS
        }),
        waiters: new Set<MetadataCacheReadyComponent>()
      };
      sharedIndexingNotices.set(pluginNoticeComponent, shared);
    }

    shared.waiters.add(this);
    const sharedNotice = shared;
    this.releaseIndexingNotice = (): void => {
      sharedNotice.waiters.delete(this);
      if (sharedNotice.waiters.size > 0) {
        return;
      }
      sharedNotice.notice.dispose();
      sharedIndexingNotices.delete(pluginNoticeComponent);
    };
  }
}

/**
 * A {@link MetadataCacheReadyComponent} subclass that invokes a provided callback once the workspace layout and the
 * metadata cache are both ready.
 */
export class CallbackMetadataCacheReadyComponent extends MetadataCacheReadyComponent {
  /**
   * Creates a new CallbackMetadataCacheReadyComponent instance.
   *
   * @param app - The Obsidian App instance.
   * @param callback - The callback to invoke. It receives the workspace, typed as a {@link LayoutReadyWorkspace}.
   * @param metadataCacheReadyOptions - The options, among them the plugin notice component that shows the indexing notice.
   */
  public constructor(
    app: App,
    protected readonly callback: (workspace: LayoutReadyWorkspace) => Promisable<void>,
    metadataCacheReadyOptions: CallbackMetadataCacheReadyComponentConstructorOptions = {}
  ) {
    super(app, metadataCacheReadyOptions);
  }

  /**
   * Executes once the workspace layout and the metadata cache are both ready.
   *
   * @param workspace - The workspace, typed as a {@link LayoutReadyWorkspace}, whose layout members are set.
   * @returns The result of invoking the callback.
   */
  protected override onMetadataCacheReady(workspace: LayoutReadyWorkspace): Promisable<void> {
    return this.callback(workspace);
  }
}
