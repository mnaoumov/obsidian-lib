/**
 * @file
 *
 * Typed access to the first loaded leaf and view of a view type, such as the core Search view.
 *
 * `app.workspace.getLeavesOfType(viewType)[0]?.view` looks like "the Search view", and is wrong in two cases the
 * caller rarely sees in development:
 *
 * - **A deferred leaf.** Since Obsidian `1.7.2` a leaf restored from the saved layout is not loaded until it is first
 *   shown, and until then its `view` is a `DeferredView` placeholder rather than the registered view. A sidebar tab
 *   the user has not opened since startup is deferred, so the first leaf of the type answers with a placeholder that
 *   has none of the view's API. It is not only a startup state: read from Obsidian `1.15.1`, `setViewState` builds a
 *   deferred view for a restored state whenever the leaf is not shown, which is also what happens to a hidden leaf
 *   when its view type is registered again (a plugin re-enabled or reloaded).
 * - **An unknown view.** A leaf whose view type has no registered creator, because the plugin or core plugin that
 *   provides it was disabled, holds an `UnknownView` stand-in. It keeps the view type, so `getLeavesOfType` still
 *   finds it, but it is not the view either.
 *
 * The helpers here return only a leaf that holds the real view, and type it from the view type through
 * `obsidian-typings`' `ViewTypeViewMapping` (`ViewType.Search` gives a `SearchView`), so the caller writes no cast.
 */

import type {
  ViewTypeType,
  ViewTypeViewMapping
} from '@obsidian-typings/obsidian-public-latest';
import type {
  App,
  Side,
  View,
  WorkspaceLeaf
} from 'obsidian';

/**
 * Params for {@link ensureLoadedLeafOfType}.
 *
 * @typeParam TViewType - The view type.
 */
export interface EnsureLoadedLeafOfTypeParams<TViewType extends string> {
  /**
   * The Obsidian app.
   */
  readonly app: App;

  /**
   * Whether to reveal the leaf: show its sidebar and make it the active tab there. Default is `false`.
   */
  readonly shouldReveal?: boolean;

  /**
   * The sidebar to create the leaf in when no leaf of the type exists.
   */
  readonly side: Side;

  /**
   * The view type.
   */
  readonly viewType: TViewType;
}

/**
 * Params for {@link ensureLoadedViewOfType}: the same as {@link EnsureLoadedLeafOfTypeParams}.
 *
 * @typeParam TViewType - The view type.
 */
export type EnsureLoadedViewOfTypeParams<TViewType extends string> = EnsureLoadedLeafOfTypeParams<TViewType>;

/**
 * A workspace leaf whose view is loaded: neither a deferred placeholder nor an unknown-view stand-in.
 *
 * @typeParam TView - The type of the view.
 */
export interface LoadedWorkspaceLeaf<TView extends View> extends WorkspaceLeaf {
  /**
   * The loaded view of the leaf.
   */
  readonly view: TView;
}

/**
 * The view a leaf of the given view type holds once loaded: the mapped view for a core view type known to
 * `obsidian-typings` (`SearchView` for `ViewType.Search`), and {@link View} for any other view type.
 *
 * @typeParam TViewType - The view type.
 */
export type ViewOfType<TViewType extends string> = TViewType extends ViewTypeType ? ViewTypeViewMapping[TViewType] : View;

/**
 * Returns the first leaf of the given view type that holds the loaded view, creating it in a sidebar when no leaf of
 * the type exists.
 *
 * A deferred leaf of the type is loaded rather than replaced. A new leaf comes from Obsidian's
 * `Workspace.ensureSideLeaf`, so it is created in the given sidebar.
 *
 * @typeParam TViewType - The view type.
 * @param params - The {@link EnsureLoadedLeafOfTypeParams}.
 * @returns The leaf holding the loaded view.
 * @throws If no view of the type is registered, so no leaf could hold the view.
 */
export async function ensureLoadedLeafOfType<TViewType extends string>(
  params: EnsureLoadedLeafOfTypeParams<TViewType>
): Promise<LoadedWorkspaceLeaf<ViewOfType<TViewType>>> {
  const { app, shouldReveal = false, side, viewType } = params;
  const existingLeaf = await loadLeafOfType(app, viewType);
  if (existingLeaf) {
    if (shouldReveal) {
      await app.workspace.revealLeaf(existingLeaf);
    }
    return existingLeaf;
  }

  assertViewTypeRegistered(app, viewType);
  const leaf = await app.workspace.ensureSideLeaf(viewType, side, { reveal: shouldReveal });
  await leaf.loadIfDeferred();
  if (!isLoadedLeafOfType(app, leaf, viewType)) {
    throw new Error(`The leaf Obsidian created for view type '${viewType}' does not hold that view.`);
  }
  return leaf;
}

/**
 * Returns the view of the first leaf of the given view type, loading a deferred leaf or creating one in a sidebar as
 * needed.
 *
 * See {@link ensureLoadedLeafOfType}.
 *
 * @typeParam TViewType - The view type.
 * @param params - The {@link EnsureLoadedViewOfTypeParams}.
 * @returns The loaded view.
 * @throws If no view of the type is registered, so no leaf could hold the view.
 */
export async function ensureLoadedViewOfType<TViewType extends string>(params: EnsureLoadedViewOfTypeParams<TViewType>): Promise<ViewOfType<TViewType>> {
  const leaf = await ensureLoadedLeafOfType(params);
  return leaf.view;
}

/**
 * Returns the first leaf of the given view type whose view is loaded, without loading anything.
 *
 * Unlike `app.workspace.getLeavesOfType(viewType)[0]`, it skips a deferred leaf, whose `view` is a placeholder, and a
 * leaf whose view type has no registered view, whose `view` is an unknown-view stand-in. So the returned leaf's view
 * is the real one. Use {@link loadLeafOfType} to load a deferred leaf instead of skipping it.
 *
 * @typeParam TViewType - The view type.
 * @param app - The Obsidian app.
 * @param viewType - The view type.
 * @returns The first leaf of the type whose view is loaded, or `null` when there is none.
 */
export function getLoadedLeafOfType<TViewType extends string>(app: App, viewType: TViewType): LoadedWorkspaceLeaf<ViewOfType<TViewType>> | null {
  if (!isViewTypeRegistered(app, viewType)) {
    return null;
  }

  for (const leaf of app.workspace.getLeavesOfType(viewType)) {
    if (isLoadedLeafOfType(app, leaf, viewType)) {
      return leaf;
    }
  }

  return null;
}

/**
 * Returns the view of the first leaf of the given view type whose view is loaded, without loading anything.
 *
 * See {@link getLoadedLeafOfType}.
 *
 * @typeParam TViewType - The view type.
 * @param app - The Obsidian app.
 * @param viewType - The view type.
 * @returns The loaded view, or `null` when no leaf of the type holds it.
 */
export function getLoadedViewOfType<TViewType extends string>(app: App, viewType: TViewType): null | ViewOfType<TViewType> {
  return getLoadedLeafOfType(app, viewType)?.view ?? null;
}

/**
 * Returns the first leaf of the given view type that holds the loaded view, loading a deferred leaf when no leaf of
 * the type is loaded yet. It never creates a leaf: see {@link ensureLoadedLeafOfType} for that.
 *
 * @typeParam TViewType - The view type.
 * @param app - The Obsidian app.
 * @param viewType - The view type.
 * @returns The leaf holding the loaded view, or `null` when no leaf of the type exists or its view type has no
 * registered view.
 */
export async function loadLeafOfType<TViewType extends string>(app: App, viewType: TViewType): Promise<LoadedWorkspaceLeaf<ViewOfType<TViewType>> | null> {
  const loadedLeaf = getLoadedLeafOfType(app, viewType);
  if (loadedLeaf) {
    return loadedLeaf;
  }

  if (!isViewTypeRegistered(app, viewType)) {
    return null;
  }

  for (const leaf of app.workspace.getLeavesOfType(viewType)) {
    if (!leaf.isDeferred) {
      continue;
    }
    await leaf.loadIfDeferred();
    if (isLoadedLeafOfType(app, leaf, viewType)) {
      return leaf;
    }
  }

  return null;
}

/**
 * Returns the view of the first leaf of the given view type, loading a deferred leaf when needed.
 *
 * See {@link loadLeafOfType}.
 *
 * @typeParam TViewType - The view type.
 * @param app - The Obsidian app.
 * @param viewType - The view type.
 * @returns The loaded view, or `null` when no leaf of the type exists or its view type has no registered view.
 */
export async function loadViewOfType<TViewType extends string>(app: App, viewType: TViewType): Promise<null | ViewOfType<TViewType>> {
  const leaf = await loadLeafOfType(app, viewType);
  return leaf?.view ?? null;
}

function assertViewTypeRegistered(app: App, viewType: string): void {
  if (!isViewTypeRegistered(app, viewType)) {
    throw new Error(`No view is registered for view type '${viewType}'.`);
  }
}

function isLoadedLeafOfType<TViewType extends string>(
  app: App,
  leaf: WorkspaceLeaf,
  viewType: TViewType
): leaf is LoadedWorkspaceLeaf<ViewOfType<TViewType>> {
  // Read from Obsidian `1.15.1`: on `view-registered` and `view-unregistered` the workspace rebuilds every leaf of that
  // type that is not deferred (an empty view first, then its saved state, deferred again if the leaf is hidden). So
  // while the type is registered, a loaded leaf holds the registered view, and the view type check covers the
  // rebuild's empty-view step and a leaf navigated elsewhere.
  return !leaf.isDeferred && leaf.view.getViewType() === viewType && isViewTypeRegistered(app, viewType);
}

function isViewTypeRegistered(app: App, viewType: string): boolean {
  return app.viewRegistry.getViewCreatorByType(viewType) !== undefined;
}
