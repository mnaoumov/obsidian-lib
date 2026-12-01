/**
 * @file
 *
 * Integration tests for `view-of-type.ts` in a real Obsidian.
 *
 * Only a real Obsidian rebuilds leaves when a view type's registration changes. Unregistering the type turns its leaf
 * into an `UnknownView` stand-in that keeps the view type, so `getLeavesOfType` still finds it; registering the type
 * again turns a leaf that is not shown into a DEFERRED view placeholder. The test pins both premises, that the
 * synchronous helpers skip such a leaf, and that `loadLeafOfType` loads the deferred one.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

interface ReregisterResult {
  readonly isCreatedLeafLoaded: boolean;
  readonly isDeferredAfterReregister: boolean;
  readonly isFirstLeafViewPlaceholder: boolean;
  readonly isLeafFoundAfterUnregister: boolean;
  readonly isLeafLoadedByLoadLeafOfType: boolean;
  readonly isLeafShownBeforeReregister: boolean;
  readonly isLoadedLeafNullAfterUnregister: boolean;
  readonly isLoadedLeafNullWhileDeferred: boolean;
  readonly isLoadedViewTheCreatedView: boolean;
}

const VIEW_TYPE = 'obsidian-lib-view-of-type-test';

describe('view-of-type helpers', () => {
  it('should skip unknown and deferred views of a leaf whose view type is unregistered and registered again', async () => {
    const result = await evalInObsidian({
      // Under the transport's ~30s per-closure cap, not at it. Two 5 s waits: the rebuild after unregistering and the
      // rebuild after registering again.
      async callback({
        app,
        constants,
        lib: { ensureLoadedLeafOfType, getLoadedLeafOfType, getLoadedViewOfType, loadLeafOfType, waitUntil },
        obsidianModule: { ItemView }
      }): Promise<ReregisterResult> {
        class TestView extends ItemView {
          public override getDisplayText(): string {
            return 'View of type test';
          }

          public override getViewType(): string {
            return constants.VIEW_TYPE;
          }
        }

        function register(): void {
          app.viewRegistry.registerView(constants.VIEW_TYPE, (leaf) => new TestView(leaf));
        }

        register();
        let isRegistered = true;
        const leaf = await ensureLoadedLeafOfType({ app, side: 'right', viewType: constants.VIEW_TYPE });
        try {
          const isCreatedLeafLoaded = leaf.view instanceof TestView;
          const isLoadedViewTheCreatedView = getLoadedViewOfType(app, constants.VIEW_TYPE) === leaf.view;

          app.viewRegistry.unregisterView(constants.VIEW_TYPE);
          isRegistered = false;
          // The workspace rebuilds the leaf asynchronously: an empty view first, then the saved state, which no longer
          // has a creator and so becomes an unknown view keeping the view type.
          await waitUntil({
            message: 'the leaf to show an unknown view of its view type',
            predicate: (): boolean => !(leaf.view instanceof TestView) && leaf.view.getViewType() === constants.VIEW_TYPE,
            timeoutInMilliseconds: 5000
          });
          const isLeafFoundAfterUnregister = app.workspace.getLeavesOfType(constants.VIEW_TYPE).includes(leaf);
          const isLoadedLeafNullAfterUnregister = getLoadedLeafOfType(app, constants.VIEW_TYPE) === null;

          // Read from Obsidian `1.15.1`: registering the type again rebuilds the leaf the same way, and `setViewState`
          // builds a DEFERRED view for a restored state carrying an icon and a title while the leaf is not shown.
          const isLeafShownBeforeReregister = leaf.containerEl.isShown();
          register();
          isRegistered = true;
          await waitUntil({
            message: 'the leaf to be rebuilt for the registered view',
            predicate: (): boolean => leaf.isDeferred || leaf.view instanceof TestView,
            timeoutInMilliseconds: 5000
          });
          const isDeferredAfterReregister = leaf.isDeferred;
          const isFirstLeafViewPlaceholder = !(app.workspace.getLeavesOfType(constants.VIEW_TYPE)[0]?.view instanceof TestView);
          const isLoadedLeafNullWhileDeferred = getLoadedLeafOfType(app, constants.VIEW_TYPE) === null;
          const isLeafLoadedByLoadLeafOfType = await loadLeafOfType(app, constants.VIEW_TYPE) === leaf && leaf.view instanceof TestView;

          return {
            isCreatedLeafLoaded,
            isDeferredAfterReregister,
            isFirstLeafViewPlaceholder,
            isLeafFoundAfterUnregister,
            isLeafLoadedByLoadLeafOfType,
            isLeafShownBeforeReregister,
            isLoadedLeafNullAfterUnregister,
            isLoadedLeafNullWhileDeferred,
            isLoadedViewTheCreatedView
          };
        } finally {
          leaf.detach();
          if (isRegistered) {
            app.viewRegistry.unregisterView(constants.VIEW_TYPE);
          }
        }
      },
      input: { constants: { VIEW_TYPE } }
    });

    expect(result).toEqual({
      isCreatedLeafLoaded: true,
      isDeferredAfterReregister: true,
      isFirstLeafViewPlaceholder: true,
      isLeafFoundAfterUnregister: true,
      isLeafLoadedByLoadLeafOfType: true,
      // The premise of the deferral: the leaf was created without being revealed, so it is not shown.
      isLeafShownBeforeReregister: false,
      isLoadedLeafNullAfterUnregister: true,
      isLoadedLeafNullWhileDeferred: true,
      isLoadedViewTheCreatedView: true
    });
  });
});
