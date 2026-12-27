/**
 * @file
 *
 * Decides which of the link updates Obsidian collected for a rename stay with Obsidian, when a rename handler
 * rewrites the links itself.
 *
 * Obsidian's `FileManager.runAsyncLinkUpdate` collects one update per resolved link of the WHOLE vault, unless its
 * snapshot was narrowed to one renamed file. A folder rename is not narrowed, so the same source and target paths
 * come up over and over, once per link. Everything asked per path is therefore asked once per path here.
 */

import type { LinkUpdate } from '@obsidian-typings/obsidian-public-latest';
import type { App } from 'obsidian';

import { filterInPlace } from '@mnaoumov/typescript-lib/array';
import { InternalPluginName } from '@obsidian-typings/obsidian-public-latest/implementations';

import { getObsidianLibDebugger } from './debug.ts';
import { CANVAS_FILE_EXTENSION } from './file-system.ts';
import { hasBacklinkCachePlugin } from './metadata-cache.ts';

/**
 * Parameters for {@link keepNativeLinkUpdates}.
 */
export interface KeepNativeLinkUpdatesParams {
  /**
   * The Obsidian app instance.
   */
  readonly app: App;

  /**
   * Whether the rename handler leaves a path alone. Called once per distinct path. The answer must not depend on
   * anything but the path while {@link keepNativeLinkUpdates} runs.
   */
  readonly isPathIgnored: (this: void, path: string) => boolean;

  /**
   * The link updates Obsidian collected. Filtered in place, because Obsidian applies this very array afterwards.
   */
  readonly linkUpdates: LinkUpdate[];
}

/**
 * Removes every link update a rename handler applies itself, and keeps the ones Obsidian still has to apply: those
 * whose source or target is ignored by the handler, and those of a canvas while no backlink cache plugin indexes
 * canvases.
 *
 * @param params - The parameters.
 */
export function keepNativeLinkUpdates(params: KeepNativeLinkUpdatesParams): void {
  const { app, isPathIgnored, linkUpdates } = params;
  const pathIgnoredMap = new Map<string, boolean>();
  const shouldKeepCanvases = app.internalPlugins.getEnabledPluginById(InternalPluginName.Canvas) !== null && !hasBacklinkCachePlugin(app);

  filterInPlace(linkUpdates, ({ resolvedFile, sourceFile }) =>
    isPathIgnoredCached(sourceFile.path)
    || isPathIgnoredCached(resolvedFile.path)
    || (shouldKeepCanvases && (sourceFile.extension === CANVAS_FILE_EXTENSION || resolvedFile.extension === CANVAS_FILE_EXTENSION)));

  function isPathIgnoredCached(path: string): boolean {
    let isIgnored = pathIgnoredMap.get(path);
    if (isIgnored === undefined) {
      isIgnored = isPathIgnored(path);
      pathIgnoredMap.set(path, isIgnored);
      if (isIgnored) {
        getObsidianLibDebugger('RenameDeleteHandler:runAsyncLinkUpdate')(`Roll back to default link update of ${path} as the path is ignored.`);
      }
    }
    return isIgnored;
  }
}
