/**
 * @file
 *
 * Tests for {@link FileDecorationComponent}.
 */

import type {
  App as AppOriginal,
  TAbstractFile,
  View as ViewOriginal,
  WorkspaceLeaf as WorkspaceLeafOriginal
} from 'obsidian';

import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import {
  App,
  Workspace
} from 'obsidian-test-mocks/obsidian';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type {
  FileDecoration,
  FileDecorationProvider
} from './file-decoration-component.ts';

import { getObsidianLibState } from '../obsidian-lib-state.ts';
import {
  FILE_DECORATION_BADGE_CLASS,
  FILE_DECORATION_COLORED_CLASS,
  FileDecorationComponent
} from './file-decoration-component.ts';

interface LoadParams {
  readonly contributorId?: string;
  readonly order?: number;
  readonly provider: FileDecorationProvider;
}

class FakeFileExplorerView {
  public readonly fileItems: Record<string, unknown> = {};
}

/**
 * Stands in for the base class of Obsidian's File Explorer items, which owns `updateTitle` (read from `1.16.0`).
 */
class FakeItem {
  public readonly innerEl: HTMLElement;
  public rendered = true;
  public readonly selfEl: HTMLElement;

  public constructor(public file: TAbstractFile) {
    const el = document.body.createDiv('tree-item');
    this.selfEl = el.createDiv('tree-item-self');
    this.innerEl = this.selfEl.createDiv('tree-item-inner');
  }

  public updateTitle(): void {
    this.innerEl.setText(this.file.name);
  }
}

/**
 * Stands in for the file item, which overrides `updateTitle` and calls the base first, then adds its extension tag.
 */
class FakeFileItem extends FakeItem {
  public override updateTitle(): void {
    super.updateTitle();
    this.selfEl.querySelector('.nav-file-tag')?.remove();
    this.selfEl.createDiv({ cls: 'nav-file-tag', text: 'pdf' });
  }
}

/**
 * Stands in for the folder item, which inherits `updateTitle` from the base class.
 */
class FakeFolderItem extends FakeItem {}

let app: AppOriginal;
let components: FileDecorationComponent[];
let leaves: WorkspaceLeafOriginal[];
let view: FakeFileExplorerView;

beforeEach(async () => {
  app = App.createConfigured__().asOriginalType__();
  await app.vault.create('a.md', '');
  await app.vault.create('b.md', '');
  view = new FakeFileExplorerView();
  // First, as in Obsidian, where folders come before files: the patch must then find the base class past a class that
  // does not own `updateTitle`.
  view.fileItems['folder'] = new FakeFolderItem(app.vault.getRoot());
  addItem('a.md');
  addItem('b.md');
  leaves = [createLeaf(view)];
  vi.spyOn(app.workspace, 'getLeavesOfType').mockImplementation(() => leaves);
  components = [];
});

afterEach(() => {
  for (const component of components) {
    component.unload();
  }
  document.body.replaceChildren();
});

describe('FileDecorationComponent', () => {
  it('should render a badge with its color and tooltip after the title, and color the title', () => {
    load({ provider: (file) => file.path === 'a.md' ? { badge: 'M', color: 'red', tooltip: 'Modified' } : null });

    const item = getItem('a.md');
    const [badgeEl] = getBadges('a.md');
    expect(badgeEl?.textContent).toBe('M');
    expect(badgeEl?.style.color).toBe('red');
    expect(badgeEl?.getAttribute('aria-label')).toBe('Modified');
    expect(item.innerEl.nextElementSibling?.contains(badgeEl ?? null)).toBe(true);
    expect(item.innerEl.style.color).toBe('red');
    expect(item.innerEl.classList.contains(FILE_DECORATION_COLORED_CLASS)).toBe(true);
    expect(getBadges('b.md')).toHaveLength(0);
  });

  it('should decorate folder items through the shared base class', () => {
    load({ provider: (file) => file.path === '/' ? { badge: 'F' } : null });

    expect(getBadges('folder').map((el) => el.textContent)).toEqual(['F']);
    expect(Object.hasOwn(FakeFolderItem.prototype, 'updateTitle')).toBe(false);
  });

  const ALPHA: LoadParams = { contributorId: 'alpha', provider: () => ({ badge: 'A', color: 'red' }) };
  const BETA: LoadParams = { contributorId: 'beta', provider: () => ({ badge: 'B', color: 'blue' }) };

  it.each([
    ['alpha first', [ALPHA, BETA]],
    ['beta first', [BETA, ALPHA]]
  ])('should merge decorations by order, whichever plugin loaded first (%s)', (_name, loadOrder) => {
    for (const params of loadOrder) {
      load(params);
    }

    expect(getBadges('a.md').map((el) => el.textContent)).toEqual(['A', 'B']);
    expect(getItem('a.md').innerEl.style.color).toBe('red');
  });

  it('should take the title color from the first decoration that has one', () => {
    load({ order: 1, provider: () => ({ badge: 'X' }) });
    load({ order: 2, provider: () => ({ color: 'green', tooltip: 'Tooltip without a badge' }) });

    expect(getItem('a.md').innerEl.style.color).toBe('green');
    expect(getBadges('a.md').map((el) => el.textContent)).toEqual(['X']);
    expect(getBadges('a.md')[0]?.style.color).toBe('');
    expect(getBadges('a.md')[0]?.hasAttribute('aria-label')).toBe(false);
  });

  it('should ignore what is not a decoration, and empty fields', () => {
    load({ provider: () => castTo<FileDecoration>('not a decoration') });
    load({ provider: () => castTo<FileDecoration>({ badge: '', color: 42, tooltip: '' }) });

    expect(getBadges('a.md')).toHaveLength(0);
    expect(getItem('a.md').innerEl.classList.contains(FILE_DECORATION_COLORED_CLASS)).toBe(false);
  });

  it('should log a provider that throws and keep the others', () => {
    const consoleError = vi.spyOn(console, 'error');
    load({
      order: 1,
      provider: () => {
        throw new Error('Provider failed');
      }
    });
    load({ order: 2, provider: () => ({ badge: 'B' }) });

    expect(getBadges('a.md').map((el) => el.textContent)).toEqual(['B']);
    expect(consoleError).toHaveBeenCalledWith('A file decoration provider failed', expect.any(Error));
  });

  it('should render again when the item renders its title, keeping one set of badges before the extension tag', () => {
    let badge = 'X';
    load({ provider: () => ({ badge }) });

    const item = getItem('a.md');
    badge = 'Y';
    item.updateTitle();
    item.updateTitle();

    expect(getBadges('a.md').map((el) => el.textContent)).toEqual(['Y']);
    expect(item.selfEl.lastElementChild?.classList.contains('nav-file-tag')).toBe(true);
  });

  it('should decorate an item on its first render, not before', () => {
    const provider = vi.fn<FileDecorationProvider>(() => ({ badge: 'X' }));
    const item = getItem('a.md');
    item.rendered = false;
    load({ provider });

    expect(getBadges('a.md')).toHaveLength(0);

    item.rendered = true;
    item.updateTitle();

    expect(getBadges('a.md')).toHaveLength(1);
  });

  it('should ask every provider again for the paths a refresh names', () => {
    let badge = 'X';
    const component = load({ provider: () => ({ badge }) });
    badge = 'Y';

    component.refresh(['b.md']);

    expect(getBadges('a.md')[0]?.textContent).toBe('X');
    expect(getBadges('b.md')[0]?.textContent).toBe('Y');

    component.refresh();

    expect(getBadges('a.md')[0]?.textContent).toBe('Y');
  });

  it('should do nothing on a refresh of a component that is not loaded', () => {
    const provider = vi.fn<FileDecorationProvider>(() => null);
    const component = new FileDecorationComponent({ app, provider });

    component.refresh();

    expect(provider).not.toHaveBeenCalled();
  });

  it('should share one installation, and render again for another subscriber', () => {
    const updateTitle = FakeItem.prototype.updateTitle;
    load({ provider: () => ({ badge: 'A' }) });
    const patched = FakeItem.prototype.updateTitle;
    const second = load({ contributorId: 'z', provider: () => ({ badge: 'B' }) });

    expect(patched).not.toBe(updateTitle);
    expect(FakeItem.prototype.updateTitle).toBe(patched);
    expect(Object.hasOwn(FakeFileItem.prototype, 'updateTitle')).toBe(true);
    expect(getBadges('a.md').map((el) => el.textContent)).toEqual(['A', 'B']);

    second.unload();

    expect(getBadges('a.md').map((el) => el.textContent)).toEqual(['A']);
  });

  it('should hand the installation to the next subscriber when the owner unloads', () => {
    const owner = load({ provider: () => ({ badge: 'A' }) });
    load({ contributorId: 'z', provider: () => ({ badge: 'B' }) });

    owner.unload();

    expect(getBadges('a.md').map((el) => el.textContent)).toEqual(['B']);
    expect(getSharedState()?.installation).not.toBeNull();
    getItem('a.md').updateTitle();
    expect(getBadges('a.md').map((el) => el.textContent)).toEqual(['B']);
  });

  it('should remove every decoration and the patch when the last subscriber unloads', () => {
    const updateTitle = FakeItem.prototype.updateTitle;
    const component = load({ provider: () => ({ badge: 'A', color: 'red' }) });

    component.unload();

    expect(getBadges('a.md')).toHaveLength(0);
    expect(getItem('a.md').innerEl.style.color).toBe('');
    expect(getItem('a.md').innerEl.classList.contains(FILE_DECORATION_COLORED_CLASS)).toBe(false);
    expect(FakeItem.prototype.updateTitle).toBe(updateTitle);
    expect(getSharedState()).toEqual({ installation: null, subscriptions: [] });
  });

  it('should keep an inline color the title had of its own when no decoration colors it', () => {
    const item = getItem('a.md');
    item.innerEl.style.color = 'purple';
    load({ provider: () => ({ badge: 'A' }) });

    expect(item.innerEl.style.color).toBe('purple');
  });

  it('should patch once a File Explorer with items appears', () => {
    leaves = [];
    load({ provider: () => ({ badge: 'A' }) });

    expect(getBadges('a.md')).toHaveLength(0);

    leaves = [createLeaf(view)];
    app.workspace.trigger('layout-change');

    expect(getBadges('a.md')).toHaveLength(1);
  });

  it('should patch once the first file of an empty File Explorer is created', async () => {
    const emptyView = new FakeFileExplorerView();
    leaves = [createLeaf(emptyView)];
    load({ provider: () => ({ badge: 'A' }) });
    const updateTitle = FakeItem.prototype.updateTitle;

    const file = await app.vault.create('c.md', '');
    // The File Explorer's own `create` listener adds the item; here it runs after the component's one.
    emptyView.fileItems['c.md'] = new FakeFileItem(file);
    app.vault.trigger('create', file);
    await noopAsync();

    expect(FakeItem.prototype.updateTitle).not.toBe(updateTitle);
    const item = emptyView.fileItems['c.md'] as FakeItem;
    item.updateTitle();
    expect(item.selfEl.querySelectorAll(`.${FILE_DECORATION_BADGE_CLASS}`)).toHaveLength(1);
  });

  it('should skip views and items it does not recognize', () => {
    view.fileItems['not-an-item'] = { file: { path: 'x' } };
    leaves = [...leaves, strictProxy<WorkspaceLeafOriginal>({ view: castTo<ViewOriginal>({ fileItems: null }) })];
    load({ provider: () => ({ badge: 'A' }) });

    expect(getBadges('a.md')).toHaveLength(1);
  });

  it('should not render for an updateTitle called on something that is not an item', () => {
    load({ provider: () => ({ badge: 'A' }) });
    const target = { file: { name: 'n', path: 'n' }, innerEl: document.createElement('div') };

    expect(() => {
      FakeItem.prototype.updateTitle.call(castTo<FakeItem>(target));
    }).not.toThrow();
    expect(target.innerEl.textContent).toBe('n');
  });

  it('should stop once uninstalled, even for a layout or file that arrives later', async () => {
    app.workspace.layoutReady = false;
    leaves = [createLeaf(new FakeFileExplorerView())];
    const provider = vi.fn<FileDecorationProvider>(() => ({ badge: 'A' }));
    const component = load({ provider });
    app.vault.trigger('create', app.vault.getAbstractFileByPath('a.md'));
    component.unload();
    const updateTitle = FakeItem.prototype.updateTitle;

    leaves = [createLeaf(view)];
    castTo<Workspace>(app.workspace).setLayoutReady__();
    await noopAsync();

    expect(provider).not.toHaveBeenCalled();
    expect(FakeItem.prototype.updateTitle).toBe(updateTitle);
  });
});

interface SharedStateProbe {
  readonly installation: unknown;
  readonly subscriptions: unknown[];
}

function addItem(path: string): void {
  const file = app.vault.getAbstractFileByPath(path);
  if (!file) {
    throw new Error(`No file ${path}`);
  }
  view.fileItems[path] = new FakeFileItem(file);
}

function createLeaf(fileExplorerView: FakeFileExplorerView): WorkspaceLeafOriginal {
  return strictProxy<WorkspaceLeafOriginal>({ view: castTo<ViewOriginal>(fileExplorerView) });
}

function getBadges(path: string): HTMLElement[] {
  return [...getItem(path).selfEl.querySelectorAll<HTMLElement>(`.${FILE_DECORATION_BADGE_CLASS}`)];
}

function getItem(path: string): FakeItem {
  return view.fileItems[path] as FakeItem;
}

function getSharedState(): null | SharedStateProbe {
  return getObsidianLibState<null | SharedStateProbe>('fileDecorationsV1', null).value;
}

function load(params: LoadParams): FileDecorationComponent {
  const component = new FileDecorationComponent({ app, ...params });
  component.load();
  components.push(component);
  return component;
}
