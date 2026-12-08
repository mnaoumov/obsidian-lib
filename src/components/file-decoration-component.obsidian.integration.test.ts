/**
 * @file
 *
 * Integration tests for {@link FileDecorationComponent}, run against a live Obsidian instance.
 *
 * What a mock cannot show is the real File Explorer: that the patched `updateTitle` is the one its items run on their
 * first render and on a rename, and that its virtual scroll detaches an item's element and attaches the same element
 * again, so a decoration rendered into it survives scrolling out and in.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it
} from 'vitest';

import type { FileDecoration } from './file-decoration-component.ts';

interface DecoratedItemState {
  readonly badges: string[];
  readonly titleColor: string;
}

interface OrderResult {
  readonly afterUnload: DecoratedItemState;
  readonly loaded: DecoratedItemState;
}

interface RenameResult {
  readonly afterRename: DecoratedItemState;
  readonly beforeRename: DecoratedItemState;
}

interface ScrollResult {
  readonly afterScrollingBackIn: DecoratedItemState;
  readonly afterScrollingIn: DecoratedItemState;
  readonly isConnectedBeforeScrolling: boolean;
  readonly isConnectedWhileScrolledOut: boolean;
  readonly wasRenderedBeforeScrolling: boolean;
}

const FOLDER = '__file-decoration-component';
const ORDER_NOTE_PATH = `${FOLDER}/order.md`;
const RENAME_NOTE_PATH = `${FOLDER}/rename-before.md`;
const RENAMED_NOTE_PATH = `${FOLDER}/rename-after.md`;
const SCROLL_FOLDER = `${FOLDER}/scroll`;
const SCROLL_FILE_COUNT = 150;
const BADGE_SELECTOR = '.obsidian-lib-file-decoration-badge';

beforeAll(async () => {
  await evalInObsidian({
    async callback({ app, constants, lib: { castTo, waitUntil } }): Promise<void> {
      interface Item {
        readonly rendered: boolean;
        readonly setCollapsed: (isCollapsed: boolean) => Promise<void>;
      }

      interface ExplorerView {
        readonly fileItems: Record<string, Item | undefined>;
      }

      const existing = app.vault.getFolderByPath(constants.FOLDER);
      if (existing) {
        await app.fileManager.trashFile(existing);
      }
      await app.vault.createFolder(constants.FOLDER);
      await app.vault.createFolder(constants.SCROLL_FOLDER);
      await app.vault.create(constants.ORDER_NOTE_PATH, '');
      await app.vault.create(constants.RENAME_NOTE_PATH, '');
      for (let index = 0; index < constants.SCROLL_FILE_COUNT; index++) {
        await app.vault.create(`${constants.SCROLL_FOLDER}/${String(index).padStart(3, '0')}.md`, '');
      }

      const leaf = app.workspace.getLeavesOfType('file-explorer')[0];
      if (!leaf) {
        throw new Error('No File Explorer leaf');
      }
      await app.workspace.revealLeaf(leaf);
      const { fileItems } = castTo<ExplorerView>(leaf.view);
      await waitUntil({
        message: 'the File Explorer has the test folder',
        predicate: (): boolean => fileItems[constants.FOLDER] !== undefined,
        timeoutInMilliseconds: 5000
      });
      await fileItems[constants.FOLDER]?.setCollapsed(false);
      await waitUntil({
        message: 'the File Explorer rendered the notes of the test folder',
        predicate: (): boolean => fileItems[constants.ORDER_NOTE_PATH]?.rendered === true && fileItems[constants.RENAME_NOTE_PATH]?.rendered === true,
        timeoutInMilliseconds: 5000
      });
    },
    input: { constants: { FOLDER, ORDER_NOTE_PATH, RENAME_NOTE_PATH, SCROLL_FILE_COUNT, SCROLL_FOLDER } }
  });
});

afterAll(async () => {
  await evalInObsidian({
    async callback({ app, constants }): Promise<void> {
      const folder = app.vault.getFolderByPath(constants.FOLDER);
      if (folder) {
        await app.fileManager.trashFile(folder);
      }
    },
    input: { constants: { FOLDER } }
  });
});

describe('FileDecorationComponent', () => {
  it.each([
    ['alpha first', ['alpha', 'beta']],
    ['beta first', ['beta', 'alpha']]
  ])('should merge two providers by order, whichever loads first (%s), and remove them on unload', async (_name, loadOrder) => {
    const result = await evalInObsidian({
      callback({ app, constants, contributorIds, lib: { castTo, FileDecorationComponent } }): OrderResult {
        interface Decoration {
          readonly badge: string;
          readonly color: string;
        }

        interface ExplorerView {
          readonly fileItems: Record<string, Item | undefined>;
        }

        interface Item {
          readonly innerEl: HTMLElement;
          readonly selfEl: HTMLElement;
        }

        const item = castTo<ExplorerView | undefined>(app.workspace.getLeavesOfType('file-explorer')[0]?.view)?.fileItems[constants.ORDER_NOTE_PATH];
        if (!item) {
          throw new Error('No File Explorer item for the note');
        }

        function read(): DecoratedItemState {
          return {
            badges: Array.from(item?.selfEl.querySelectorAll(constants.BADGE_SELECTOR) ?? [], (el) => el.textContent),
            titleColor: item?.innerEl.style.color ?? ''
          };
        }

        const decorations: Record<string, Decoration> = {
          alpha: { badge: 'A', color: 'rgb(255, 0, 0)' },
          beta: { badge: 'B', color: 'rgb(0, 0, 255)' }
        };
        const components = contributorIds.map((contributorId) =>
          new FileDecorationComponent({
            app,
            contributorId,
            provider: (file): FileDecoration | null => file.path === constants.ORDER_NOTE_PATH ? decorations[contributorId] ?? null : null
          })
        );
        for (const component of components) {
          component.load();
        }
        const loaded = read();
        for (const component of components) {
          component.unload();
        }
        return { afterUnload: read(), loaded };
      },
      input: { constants: { BADGE_SELECTOR, ORDER_NOTE_PATH }, contributorIds: loadOrder }
    });

    expect(result.loaded).toEqual({ badges: ['A', 'B'], titleColor: 'rgb(255, 0, 0)' });
    expect(result.afterUnload).toEqual({ badges: [], titleColor: '' });
  });

  it('should decorate an item on its first scroll into view and keep it after scrolling out and in again', async () => {
    const result = await evalInObsidian({
      async callback({ app, constants, lib: { castTo, FileDecorationComponent, waitUntil } }): Promise<ScrollResult> {
        // Under the transport's ~30s per-closure cap, not at it. Four 5 s waits: out of view, in, out and in again.
        interface ExplorerView {
          readonly fileItems: Record<string, Item | undefined>;
        }

        interface Item {
          readonly el: HTMLElement;
          readonly innerEl: HTMLElement;
          readonly rendered: boolean;
          readonly selfEl: HTMLElement;
          readonly setCollapsed: (isCollapsed: boolean) => Promise<void>;
        }

        const leaf = app.workspace.getLeavesOfType('file-explorer')[0];
        const fileItems = castTo<ExplorerView | undefined>(leaf?.view)?.fileItems;
        const containerEl = leaf?.view.containerEl.querySelector<HTMLElement>('.nav-files-container');
        const folderItem = fileItems?.[constants.SCROLL_FOLDER];
        const lastPath = `${constants.SCROLL_FOLDER}/${String(constants.SCROLL_FILE_COUNT - 1).padStart(3, '0')}.md`;
        const item = fileItems?.[lastPath];
        if (!containerEl || !folderItem || !item) {
          throw new Error('No File Explorer items for the scroll folder');
        }

        function read(): DecoratedItemState {
          return {
            badges: Array.from(item?.selfEl.querySelectorAll(constants.BADGE_SELECTOR) ?? [], (el) => el.textContent),
            titleColor: item?.innerEl.style.color ?? ''
          };
        }

        async function scrollToEnd(isAtEnd: boolean, message: string): Promise<void> {
          await waitUntil({
            message,
            predicate: (): boolean => {
              // Scrolled again on every poll: the expanded folder's height is laid out in passes, so the bottom read at
              // the first poll is not yet the bottom of the list.
              containerEl?.scrollTo({ top: isAtEnd ? containerEl.scrollHeight : 0 });
              return item?.el.isConnected === isAtEnd;
            },
            timeoutInMilliseconds: 5000
          });
        }

        await folderItem.setCollapsed(false);
        await scrollToEnd(false, 'the last item of the scroll folder is out of view');
        const isConnectedBeforeScrolling = item.el.isConnected;
        const wasRenderedBeforeScrolling = item.rendered;

        const component = new FileDecorationComponent({
          app,
          provider: (file): FileDecoration | null => file.path === lastPath ? { badge: 'L', color: 'rgb(0, 128, 0)', tooltip: 'Last' } : null
        });
        component.load();
        try {
          await scrollToEnd(true, 'the last item scrolled into view');
          const afterScrollingIn = read();
          await scrollToEnd(false, 'the last item scrolled out of view again');
          const isConnectedWhileScrolledOut = item.el.isConnected;
          await scrollToEnd(true, 'the last item scrolled into view again');
          return {
            afterScrollingBackIn: read(),
            afterScrollingIn,
            isConnectedBeforeScrolling,
            isConnectedWhileScrolledOut,
            wasRenderedBeforeScrolling
          };
        } finally {
          component.unload();
          containerEl.scrollTo({ top: 0 });
          await folderItem.setCollapsed(true);
        }
      },
      input: { constants: { BADGE_SELECTOR, SCROLL_FILE_COUNT, SCROLL_FOLDER } }
    });

    expect(result.isConnectedBeforeScrolling).toBe(false);
    expect(result.wasRenderedBeforeScrolling).toBe(false);
    expect(result.afterScrollingIn).toEqual({ badges: ['L'], titleColor: 'rgb(0, 128, 0)' });
    expect(result.isConnectedWhileScrolledOut).toBe(false);
    expect(result.afterScrollingBackIn).toEqual({ badges: ['L'], titleColor: 'rgb(0, 128, 0)' });
  });

  it('should render the decoration of the new path when an item is renamed', async () => {
    const result = await evalInObsidian({
      async callback({ app, constants, lib: { castTo, FileDecorationComponent, waitUntil } }): Promise<RenameResult> {
        interface ExplorerView {
          readonly fileItems: Record<string, Item | undefined>;
        }

        interface Item {
          readonly innerEl: HTMLElement;
          readonly selfEl: HTMLElement;
        }

        const fileItems = castTo<ExplorerView | undefined>(app.workspace.getLeavesOfType('file-explorer')[0]?.view)?.fileItems;
        const item = fileItems?.[constants.RENAME_NOTE_PATH];
        const file = app.vault.getFileByPath(constants.RENAME_NOTE_PATH);
        if (!item || !file) {
          throw new Error('No File Explorer item for the note to rename');
        }

        function read(): DecoratedItemState {
          return {
            badges: Array.from(item?.selfEl.querySelectorAll(constants.BADGE_SELECTOR) ?? [], (el) => el.textContent),
            titleColor: item?.innerEl.style.color ?? ''
          };
        }

        const component = new FileDecorationComponent({
          app,
          provider: (decoratedFile): FileDecoration => ({ badge: decoratedFile.path === constants.RENAMED_NOTE_PATH ? 'After' : 'Before' })
        });
        component.load();
        try {
          const beforeRename = read();
          await app.fileManager.renameFile(file, constants.RENAMED_NOTE_PATH);
          await waitUntil({
            message: 'the renamed item is keyed by its new path',
            predicate: (): boolean => fileItems[constants.RENAMED_NOTE_PATH] === item,
            timeoutInMilliseconds: 5000
          });
          return { afterRename: read(), beforeRename };
        } finally {
          component.unload();
        }
      },
      input: { constants: { BADGE_SELECTOR, RENAME_NOTE_PATH, RENAMED_NOTE_PATH } }
    });

    expect(result.beforeRename.badges).toEqual(['Before']);
    expect(result.afterRename.badges).toEqual(['After']);
  });
});
