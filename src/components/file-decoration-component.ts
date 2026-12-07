/**
 * @file
 *
 * Decorates the items of the core File Explorer with badges, colors and tooltips that plugins provide per file, in the
 * spirit of VS Code's `FileDecorationProvider`.
 *
 * Read from Obsidian `1.16.0`: every File Explorer item keeps one element for its whole life. Its virtual scroll only
 * detaches that element when it scrolls out and attaches it again when it scrolls in, calling the item's `onRender`,
 * which runs `updateTitle` the first time. A rename re-keys `fileItems` and calls `updateTitle` again. `updateTitle`
 * is owned by the base class that file and folder items share, so one patch there, rendering after the original, covers
 * an item's first render and every rename. Decorations live in the item's own element, so they survive scrolling.
 *
 * Every plugin bundles its own copy of this library, and several of them may decorate. Two copies patching the same
 * prototype would render twice, so there is ONE installation per renderer realm, kept in the shared-state bag under a
 * versioned key and owned by one subscriber; when the owner unloads while others remain, the next subscriber installs it
 * again from its own copy. Providers are merged in the order their subscriptions state (see `contribution-order.ts`),
 * never in the order plugins loaded. What crosses that boundary is a wire format between copies of different versions:
 * plain objects and plain functions only, read structurally, and a change to what a field means moves to a new key.
 */

import type { DisposableEx } from '@mnaoumov/typescript-lib/disposable';
import type {
  App,
  TAbstractFile
} from 'obsidian';

import { ViewType } from '@obsidian-typings/obsidian-public-latest/implementations';
import { setTooltip } from 'obsidian';

import type {
  ContributionOrderKey,
  ContributionOrderOptions
} from '../contribution-order.ts';

import {
  getSortedInsertionIndex,
  readContributionOrderKey,
  resolveContributionOrderKey
} from '../contribution-order.ts';
import { CssClass } from '../css-class.ts';
import { getObsidianLibState } from '../obsidian-lib-state.ts';
import { ComponentEx } from './component-ex.ts';
import { patchMethod } from './monkey-around-component.ts';

/**
 * The class of the element that holds an item's badges. It is also how an installation finds what it rendered.
 */
export const FILE_DECORATIONS_CLASS = 'obsidian-lib-file-decorations';

/**
 * The class of one badge.
 */
export const FILE_DECORATION_BADGE_CLASS = 'obsidian-lib-file-decoration-badge';

/**
 * The class an item's title element carries while a decoration colors it.
 */
export const FILE_DECORATION_COLORED_CLASS = 'obsidian-lib-file-decoration-colored';

const SHARED_STATE_KEY = 'fileDecorationsV1';

/**
 * A decoration of one File Explorer item. Every field is optional; a decoration with none shows nothing.
 *
 * The shape is part of the wire format between copies of this library: fields are only ever added.
 */
export interface FileDecoration {
  /**
   * Short text shown at the end of the item, such as `M` or `3`.
   */
  readonly badge?: string | undefined;

  /**
   * A CSS color for the item's title and for this decoration's badge, such as `var(--color-orange)`. When several
   * decorations have one, the first in order colors the title.
   */
  readonly color?: string | undefined;

  /**
   * Text shown when the pointer is over this decoration's badge. The File Explorer shows its own tooltip over the title,
   * so a decoration without a badge has nowhere to show one.
   */
  readonly tooltip?: string | undefined;
}

/**
 * Parameters for {@link FileDecorationComponent}.
 */
export interface FileDecorationComponentConstructorParams extends ContributionOrderOptions {
  /**
   * The Obsidian app instance.
   */
  readonly app: App;

  /**
   * Answers the decoration of a file or folder. Called whenever its item is rendered, renamed or refreshed.
   */
  readonly provider: FileDecorationProvider;
}

/**
 * Answers the decoration of a file or folder.
 *
 * @param file - The file or folder of the item.
 * @returns The decoration, or `null` when the item has none.
 */
export type FileDecorationProvider = (file: TAbstractFile) => FileDecoration | null;

interface BadgedFileDecoration extends FileDecoration {
  readonly badge: string;
}

interface FileDecorationInstallation extends FileDecorationInstallationHandle {
  readonly owner: FileDecorationSubscription;
}

interface FileDecorationInstallationHandle {
  readonly refresh: (paths: null | readonly string[]) => void;
  readonly uninstall: () => void;
}

interface FileDecorationsSharedState {
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Subscriber changes replace or clear the shared installation.
  installation: FileDecorationInstallation | null;
  readonly subscriptions: FileDecorationSubscription[];
}

interface FileDecorationSubscription {
  readonly install: () => FileDecorationInstallationHandle;
  readonly orderKey?: ContributionOrderKey;
  readonly provider: (file: TAbstractFile) => unknown;
}

interface FileExplorerItem {
  readonly file: TAbstractFile;
  readonly innerEl: HTMLElement;
  readonly rendered?: boolean;
  readonly selfEl: HTMLElement;
  readonly updateTitle: () => void;
}

interface FileExplorerViewWithItems {
  readonly fileItems: Record<string, unknown>;
}

/**
 * Decorates the core File Explorer's items with what a provider answers per file.
 *
 * Any number of these, in any number of plugins, share one installation per renderer realm.
 */
export class FileDecorationComponent extends ComponentEx {
  /**
   * The Obsidian app instance.
   */
  protected readonly app: App;

  /**
   * The place of this component's decorations among the decorations of other plugins.
   */
  protected readonly orderKey: ContributionOrderKey;

  /**
   * Answers the decoration of a file or folder.
   */
  protected readonly provider: FileDecorationProvider;

  /**
   * Creates a new file decoration component.
   *
   * @param params - The parameters.
   */
  public constructor(params: FileDecorationComponentConstructorParams) {
    super();
    this.app = params.app;
    this.provider = params.provider;
    this.orderKey = resolveContributionOrderKey(params);
  }

  /**
   * Subscribes to the shared installation, installing it when nobody has yet, and renders every item again.
   */
  public override onload(): void {
    super.onload();

    const state = getSharedState();
    const subscription: FileDecorationSubscription = {
      install: () => installFileDecorations(this.app, state),
      orderKey: this.orderKey,
      provider: this.provider
    };
    const index = getSortedInsertionIndex(state.subscriptions, this.orderKey, (entry) => readContributionOrderKey(entry.orderKey));
    state.subscriptions.splice(index, 0, subscription);
    if (state.installation) {
      state.installation.refresh(null);
    } else {
      state.installation = { owner: subscription, ...subscription.install() };
    }

    this.register(() => {
      state.subscriptions.splice(state.subscriptions.indexOf(subscription), 1);
      if (state.installation?.owner !== subscription) {
        state.installation?.refresh(null);
        return;
      }

      state.installation.uninstall();
      const nextOwner = state.subscriptions[0];
      state.installation = nextOwner ? { owner: nextOwner, ...nextOwner.install() } : null;
    });
  }

  /**
   * Asks every provider again and renders the result: the change event of a provider whose answers changed.
   *
   * @param paths - The paths of the files and folders whose decorations changed. All of them when omitted.
   */
  public refresh(paths?: readonly string[]): void {
    if (!this._loaded) {
      return;
    }

    getSharedState().installation?.refresh(paths ?? null);
  }
}

function clearItem(item: FileExplorerItem): void {
  for (const el of item.selfEl.querySelectorAll(`:scope > .${FILE_DECORATIONS_CLASS}`)) {
    el.remove();
  }

  if (!item.innerEl.classList.contains(FILE_DECORATION_COLORED_CLASS)) {
    return;
  }

  item.innerEl.classList.remove(FILE_DECORATION_COLORED_CLASS);
  item.innerEl.style.removeProperty('color');
}

function findUpdateTitleOwner(item: FileExplorerItem): null | object {
  let owner: null | object = null;
  for (
    let prototype = Object.getPrototypeOf(item) as null | object;
    prototype && prototype !== Object.prototype;
    prototype = Object.getPrototypeOf(prototype) as null | object
  ) {
    if (Object.hasOwn(prototype, 'updateTitle')) {
      owner = prototype;
    }
  }

  return owner;
}

function getFileExplorerItems(app: App): FileExplorerItem[] {
  const items: FileExplorerItem[] = [];
  for (const leaf of app.workspace.getLeavesOfType(ViewType.FileExplorer)) {
    const view: unknown = leaf.view;
    if (!isFileExplorerViewWithItems(view)) {
      continue;
    }

    for (const item of Object.values(view.fileItems)) {
      if (isFileExplorerItem(item)) {
        items.push(item);
      }
    }
  }

  return items;
}

function getSharedState(): FileDecorationsSharedState {
  return getObsidianLibState<FileDecorationsSharedState>(SHARED_STATE_KEY, {
    installation: null,
    subscriptions: []
  }).value;
}

function hasBadge(decoration: FileDecoration): decoration is BadgedFileDecoration {
  return decoration.badge !== undefined;
}

function installFileDecorations(app: App, state: FileDecorationsSharedState): FileDecorationInstallationHandle {
  let isUninstalled = false;
  let updateTitlePatch: DisposableEx | null = null;

  function refresh(paths: null | readonly string[]): void {
    if (isUninstalled) {
      return;
    }

    tryPatch();
    const pathSet = paths ? new Set(paths) : null;
    for (const item of getFileExplorerItems(app)) {
      // An item never rendered has no title yet; its first render decorates it.
      if (item.rendered === false || (pathSet && !pathSet.has(item.file.path))) {
        continue;
      }

      renderItem(item, state);
    }
  }

  function tryPatch(): void {
    if (isUninstalled || updateTitlePatch) {
      return;
    }

    const [item] = getFileExplorerItems(app);
    const owner = item ? findUpdateTitleOwner(item) : null;
    if (!owner) {
      return;
    }

    updateTitlePatch = patchMethod({
      $object: owner as FileExplorerItem,
      methodName: 'updateTitle',
      patchHandler: ({ fallback, originalThis }) => {
        fallback();
        if (isFileExplorerItem(originalThis)) {
          renderItem(originalThis, state);
        }
      }
    });
  }

  function refreshAll(): void {
    refresh(null);
  }

  refreshAll();
  const layoutChangeEventRef = app.workspace.on('layout-change', refreshAll);
  app.workspace.onLayoutReady(refreshAll);
  // A vault with no item yet has no prototype to patch. The File Explorer creates the item of a new file in its own
  // `create` listener, which may run after this one, so look once that event is over.
  const vaultCreateEventRef = app.vault.on('create', () => {
    queueMicrotask(tryPatch);
  });

  return {
    refresh,
    uninstall: (): void => {
      isUninstalled = true;
      updateTitlePatch?.dispose();
      app.workspace.offref(layoutChangeEventRef);
      app.vault.offref(vaultCreateEventRef);
      for (const item of getFileExplorerItems(app)) {
        clearItem(item);
      }
    }
  };
}

function isFileExplorerItem(value: unknown): value is FileExplorerItem {
  // Told apart by `nodeType`, not `instanceof`: an item of a popout's File Explorer holds elements of another realm.
  const item = value as null | Partial<FileExplorerItem> | undefined;
  return typeof item?.updateTitle === 'function' && typeof item.file?.path === 'string' && item.selfEl?.nodeType === Node.ELEMENT_NODE
    && item.innerEl?.nodeType === Node.ELEMENT_NODE;
}

function isFileExplorerViewWithItems(view: unknown): view is FileExplorerViewWithItems {
  const fileItems: unknown = (view as null | Partial<FileExplorerViewWithItems> | undefined)?.fileItems;
  return typeof fileItems === 'object' && fileItems !== null;
}

function readDecoration(value: unknown): FileDecoration | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }

  const { badge, color, tooltip } = value as Partial<Record<keyof FileDecoration, unknown>>;
  return {
    badge: typeof badge === 'string' && badge !== '' ? badge : undefined,
    color: typeof color === 'string' && color !== '' ? color : undefined,
    tooltip: typeof tooltip === 'string' && tooltip !== '' ? tooltip : undefined
  };
}

function readDecorations(state: FileDecorationsSharedState, file: TAbstractFile): FileDecoration[] {
  const decorations: FileDecoration[] = [];
  for (const subscription of state.subscriptions) {
    try {
      const decoration = readDecoration(subscription.provider(file));
      if (decoration) {
        decorations.push(decoration);
      }
    } catch (error) {
      console.error('A file decoration provider failed', error);
    }
  }

  return decorations;
}

function renderItem(item: FileExplorerItem, state: FileDecorationsSharedState): void {
  clearItem(item);
  const decorations = readDecorations(state, item.file);

  const color = decorations.find((decoration) => decoration.color !== undefined)?.color;
  if (color) {
    item.innerEl.classList.add(FILE_DECORATION_COLORED_CLASS);
    item.innerEl.style.setProperty('color', color);
  }

  const badged = decorations.filter(hasBadge);
  if (badged.length === 0) {
    return;
  }

  const containerEl = item.selfEl.createDiv({ cls: [CssClass.LibraryName, FILE_DECORATIONS_CLASS, 'tree-item-flair-outer'] });
  // Right after the title, so the extension tag Obsidian appends to non-note files stays last.
  item.innerEl.after(containerEl);
  for (const decoration of badged) {
    const badgeEl = containerEl.createSpan({ cls: [FILE_DECORATION_BADGE_CLASS, 'tree-item-flair'], text: decoration.badge });
    if (decoration.color) {
      badgeEl.style.setProperty('color', decoration.color);
    }

    if (decoration.tooltip) {
      setTooltip(badgeEl, decoration.tooltip);
    }
  }
}
