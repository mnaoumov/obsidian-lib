import type { SearchView } from '@obsidian-typings/obsidian-public-latest';
import type {
  App,
  Side,
  View,
  WorkspaceLeaf
} from 'obsidian';

import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import { ViewType } from '@obsidian-typings/obsidian-public-latest/implementations';
import {
  describe,
  expect,
  expectTypeOf,
  it,
  vi
} from 'vitest';

import {
  ensureLoadedLeafOfType,
  ensureLoadedViewOfType,
  getLoadedLeafOfType,
  getLoadedViewOfType,
  loadLeafOfType,
  loadViewOfType
} from './view-of-type.ts';

const VIEW_TYPE = 'search';

interface MockApp {
  readonly app: App;
  readonly ensureSideLeaf: ReturnType<typeof vi.fn>;
  readonly getLeavesOfType: ReturnType<typeof vi.fn>;
  readonly revealLeaf: ReturnType<typeof vi.fn>;
}

interface MockAppParams {
  readonly createdLeaf?: WorkspaceLeaf;
  readonly isRegistered?: boolean;
  readonly leaves?: WorkspaceLeaf[];
}

interface MockLeafParams {
  readonly isDeferred: boolean;
  // The view type the leaf shows once loaded; defaults to its view type.
  readonly loadedViewType?: string;
  readonly viewType?: string;
}

function createMockApp(params: MockAppParams = {}): MockApp {
  const { createdLeaf = strictProxy<WorkspaceLeaf>({}), isRegistered = true, leaves = [] } = params;
  const ensureSideLeaf = vi.fn(async (_type: string, _side: Side, _options: unknown): Promise<WorkspaceLeaf> => {
    await noopAsync();
    return createdLeaf;
  });
  const getLeavesOfType = vi.fn((_viewType: string): WorkspaceLeaf[] => leaves);
  const revealLeaf = vi.fn(async (_leaf: WorkspaceLeaf): Promise<void> => {
    await noopAsync();
  });
  const app = strictProxy<App>({
    viewRegistry: castTo<App['viewRegistry']>({
      getViewCreatorByType: (viewType: string): unknown => isRegistered && viewType === VIEW_TYPE ? (): void => undefined : undefined
    }),
    workspace: castTo<App['workspace']>({ ensureSideLeaf, getLeavesOfType, revealLeaf })
  });
  return { app, ensureSideLeaf, getLeavesOfType, revealLeaf };
}

function createMockLeaf(params: MockLeafParams): WorkspaceLeaf {
  const { loadedViewType, viewType = VIEW_TYPE } = params;
  let isDeferred = params.isDeferred;
  let view = createMockView(viewType);
  return castTo<WorkspaceLeaf>({
    get isDeferred(): boolean {
      return isDeferred;
    },
    loadIfDeferred: vi.fn(async (): Promise<void> => {
      await noopAsync();
      if (!isDeferred) {
        return;
      }
      isDeferred = false;
      view = createMockView(loadedViewType ?? viewType);
    }),
    get view(): View {
      return view;
    }
  });
}

function createMockView(viewType: string): View {
  return strictProxy<View>({ getViewType: (): string => viewType });
}

describe('getLoadedLeafOfType', () => {
  it('should return the first loaded leaf, skipping a deferred one', () => {
    const deferredLeaf = createMockLeaf({ isDeferred: true });
    const loadedLeaf = createMockLeaf({ isDeferred: false });
    const { app } = createMockApp({ leaves: [deferredLeaf, loadedLeaf] });

    expect(getLoadedLeafOfType(app, VIEW_TYPE)).toBe(loadedLeaf);
  });

  it('should skip a leaf that shows another view type', () => {
    const { app } = createMockApp({ leaves: [createMockLeaf({ isDeferred: false, viewType: 'empty' })] });

    expect(getLoadedLeafOfType(app, VIEW_TYPE)).toBeNull();
  });

  it('should return null when every leaf is deferred', () => {
    const { app } = createMockApp({ leaves: [createMockLeaf({ isDeferred: true })] });

    expect(getLoadedLeafOfType(app, VIEW_TYPE)).toBeNull();
  });

  it('should return null without reading the leaves when the view type is not registered', () => {
    const { app, getLeavesOfType } = createMockApp({ isRegistered: false, leaves: [createMockLeaf({ isDeferred: false })] });

    expect(getLoadedLeafOfType(app, VIEW_TYPE)).toBeNull();
    expect(getLeavesOfType).not.toHaveBeenCalled();
  });
});

describe('getLoadedViewOfType', () => {
  it('should type the view from the view type', () => {
    const { app } = createMockApp();

    expectTypeOf(getLoadedViewOfType(app, ViewType.Search)).toEqualTypeOf<null | SearchView>();
    expectTypeOf(getLoadedViewOfType(app, 'some-plugin-view')).toEqualTypeOf<null | View>();
  });

  it('should return the view of the first loaded leaf', () => {
    const loadedLeaf = createMockLeaf({ isDeferred: false });
    const { app } = createMockApp({ leaves: [loadedLeaf] });

    expect(getLoadedViewOfType(app, VIEW_TYPE)).toBe(loadedLeaf.view);
  });

  it('should return null when no leaf is loaded', () => {
    const { app } = createMockApp();

    expect(getLoadedViewOfType(app, VIEW_TYPE)).toBeNull();
  });
});

describe('loadLeafOfType', () => {
  it('should return a loaded leaf without loading a deferred one', async () => {
    const deferredLeaf = createMockLeaf({ isDeferred: true });
    const loadedLeaf = createMockLeaf({ isDeferred: false });
    const { app } = createMockApp({ leaves: [deferredLeaf, loadedLeaf] });

    expect(await loadLeafOfType(app, VIEW_TYPE)).toBe(loadedLeaf);
    expect(vi.mocked(deferredLeaf.loadIfDeferred)).not.toHaveBeenCalled();
  });

  it('should load the first deferred leaf when none is loaded', async () => {
    const otherLeaf = createMockLeaf({ isDeferred: false, viewType: 'empty' });
    const deferredLeaf = createMockLeaf({ isDeferred: true });
    const { app } = createMockApp({ leaves: [otherLeaf, deferredLeaf] });

    expect(await loadLeafOfType(app, VIEW_TYPE)).toBe(deferredLeaf);
    expect(vi.mocked(deferredLeaf.loadIfDeferred)).toHaveBeenCalledOnce();
    expect(vi.mocked(otherLeaf.loadIfDeferred)).not.toHaveBeenCalled();
  });

  it('should return null when a loaded deferred leaf does not show the view', async () => {
    const { app } = createMockApp({ leaves: [createMockLeaf({ isDeferred: true, loadedViewType: 'empty' })] });

    expect(await loadLeafOfType(app, VIEW_TYPE)).toBeNull();
  });

  it('should return null when no leaf of the type exists', async () => {
    const { app } = createMockApp();

    expect(await loadLeafOfType(app, VIEW_TYPE)).toBeNull();
  });

  it('should not load a deferred leaf when the view type is not registered', async () => {
    const deferredLeaf = createMockLeaf({ isDeferred: true });
    const { app } = createMockApp({ isRegistered: false, leaves: [deferredLeaf] });

    expect(await loadLeafOfType(app, VIEW_TYPE)).toBeNull();
    expect(vi.mocked(deferredLeaf.loadIfDeferred)).not.toHaveBeenCalled();
  });
});

describe('loadViewOfType', () => {
  it('should return the view of the loaded leaf', async () => {
    const deferredLeaf = createMockLeaf({ isDeferred: true });
    const { app } = createMockApp({ leaves: [deferredLeaf] });

    const view = await loadViewOfType(app, VIEW_TYPE);

    expect(view).toBe(deferredLeaf.view);
  });

  it('should return null when no leaf of the type exists', async () => {
    const { app } = createMockApp();

    expect(await loadViewOfType(app, VIEW_TYPE)).toBeNull();
  });
});

describe('ensureLoadedLeafOfType', () => {
  it('should return an existing leaf without creating or revealing one', async () => {
    const loadedLeaf = createMockLeaf({ isDeferred: false });
    const { app, ensureSideLeaf, revealLeaf } = createMockApp({ leaves: [loadedLeaf] });

    expect(await ensureLoadedLeafOfType({ app, side: 'left', viewType: VIEW_TYPE })).toBe(loadedLeaf);
    expect(ensureSideLeaf).not.toHaveBeenCalled();
    expect(revealLeaf).not.toHaveBeenCalled();
  });

  it('should reveal an existing leaf when asked', async () => {
    const deferredLeaf = createMockLeaf({ isDeferred: true });
    const { app, revealLeaf } = createMockApp({ leaves: [deferredLeaf] });

    expect(await ensureLoadedLeafOfType({ app, shouldReveal: true, side: 'left', viewType: VIEW_TYPE })).toBe(deferredLeaf);
    expect(revealLeaf).toHaveBeenCalledWith(deferredLeaf);
  });

  it('should create a leaf in the given sidebar when none exists', async () => {
    const createdLeaf = createMockLeaf({ isDeferred: true });
    const { app, ensureSideLeaf } = createMockApp({ createdLeaf });

    expect(await ensureLoadedLeafOfType({ app, shouldReveal: true, side: 'right', viewType: VIEW_TYPE })).toBe(createdLeaf);
    expect(ensureSideLeaf).toHaveBeenCalledWith(VIEW_TYPE, 'right', { reveal: true });
    expect(vi.mocked(createdLeaf.loadIfDeferred)).toHaveBeenCalledOnce();
  });

  it('should not reveal a created leaf by default', async () => {
    const { app, ensureSideLeaf } = createMockApp({ createdLeaf: createMockLeaf({ isDeferred: false }) });

    await ensureLoadedLeafOfType({ app, side: 'left', viewType: VIEW_TYPE });

    expect(ensureSideLeaf).toHaveBeenCalledWith(VIEW_TYPE, 'left', { reveal: false });
  });

  it('should throw when the view type is not registered', async () => {
    const { app, ensureSideLeaf } = createMockApp({ isRegistered: false });

    await expect(ensureLoadedLeafOfType({ app, side: 'left', viewType: VIEW_TYPE })).rejects.toThrow(`No view is registered for view type '${VIEW_TYPE}'.`);
    expect(ensureSideLeaf).not.toHaveBeenCalled();
  });

  it('should throw when the created leaf does not show the view', async () => {
    const { app } = createMockApp({ createdLeaf: createMockLeaf({ isDeferred: false, viewType: 'empty' }) });

    await expect(ensureLoadedLeafOfType({ app, side: 'left', viewType: VIEW_TYPE })).rejects.toThrow(
      `The leaf Obsidian created for view type '${VIEW_TYPE}' does not hold that view.`
    );
  });
});

describe('ensureLoadedViewOfType', () => {
  it('should return the view of the ensured leaf', async () => {
    const loadedLeaf = createMockLeaf({ isDeferred: false });
    const { app } = createMockApp({ leaves: [loadedLeaf] });

    expect(await ensureLoadedViewOfType({ app, side: 'left', viewType: VIEW_TYPE })).toBe(loadedLeaf.view);
  });
});
