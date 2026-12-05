/**
 * @file
 *
 * Components that perform work once the workspace layout and the metadata cache are both ready.
 */

import type { LayoutReadyWorkspace } from '@obsidian-typings/obsidian-public-latest';
import type { App } from 'obsidian';
import type { Promisable } from 'type-fest';

import { noop } from '@mnaoumov/typescript-lib/function';

import { ensureMetadataCacheReady } from '../metadata-cache.ts';
import { LayoutReadyComponent } from './layout-ready-component.ts';

/**
 * A component that runs {@link MetadataCacheReadyComponent.onMetadataCacheReady} once the workspace layout is ready AND
 * the metadata cache has finished indexing.
 *
 * Start a plugin's own whole-vault index from here rather than from `onload` or `onLayoutReady`: layout ready comes
 * before the metadata cache finishes, and two indexers running at once compete for the main thread and the disk.
 */
export class MetadataCacheReadyComponent extends LayoutReadyComponent {
  /**
   * Waits for the metadata cache, then runs {@link onMetadataCacheReady} unless the component was unloaded meanwhile.
   *
   * @param workspace - The workspace, typed as a {@link LayoutReadyWorkspace}, whose layout members are set.
   */
  protected override async onLayoutReady(workspace: LayoutReadyWorkspace): Promise<void> {
    await ensureMetadataCacheReady(this.app);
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
   */
  public constructor(app: App, protected readonly callback: (workspace: LayoutReadyWorkspace) => Promisable<void>) {
    super(app);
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
