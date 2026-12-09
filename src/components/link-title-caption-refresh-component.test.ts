import type {
  App as AppOriginal,
  Reference,
  TFile
} from 'obsidian';

import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { assertNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { App } from 'obsidian-test-mocks/obsidian';
// @vitest-environment jsdom
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { EditBacklinksParams } from '../link.ts';

import { editBacklinks } from '../link.ts';
import {
  DEFAULT_LINK_TITLE_CAPTION_REFRESH_DELAY_IN_MILLISECONDS,
  LinkTitleCaptionRefreshComponent
} from './link-title-caption-refresh-component.ts';

const asyncMock = vi.hoisted(() => ({ errors: [] as unknown[], isSwallowing: false }));

vi.mock('@mnaoumov/typescript-lib/async', async (importOriginal) => {
  const original = await importOriginal<typeof import('@mnaoumov/typescript-lib/async')>();
  return {
    ...original,
    invokeAsyncSafely: vi.fn((asyncFunction: () => Promise<unknown>): void => {
      if (!asyncMock.isSwallowing) {
        original.invokeAsyncSafely(asyncFunction);
        return;
      }
      asyncFunction().catch((error: unknown) => {
        asyncMock.errors.push(error);
      });
    })
  };
});

vi.mock('../link.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../link.ts')>();
  return {
    ...original,
    editBacklinks: vi.fn()
  };
});

const FILES = {
  'a.md': '---\ntitle: Old\n---\nBody\n',
  'b.md': 'Body\n',
  'image.png': ''
};

class TestComponent extends LinkTitleCaptionRefreshComponent {
  public markMetadataCacheReady(): void {
    this.onMetadataCacheReady();
  }
}

let app: AppOriginal;
let component: TestComponent;
let titleProperty: string;

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(editBacklinks).mockReset();
  vi.mocked(editBacklinks).mockResolvedValue(undefined);
  app = App.createConfigured__({ files: FILES }).asOriginalType__();
  titleProperty = 'title';
  component = new TestComponent({
    app,
    pluginNoticeComponent: null,
    resourceLockComponent: null,
    titlePropertyProvider: (): string => titleProperty
  });
});

afterEach(() => {
  asyncMock.isSwallowing = false;
  asyncMock.errors.length = 0;
  component.unload();
  vi.useRealTimers();
});

function convert(params: EditBacklinksParams, original: string): unknown {
  return params.referenceConverter(castTo<Reference>({ displayText: '', link: '', original }));
}

function file(path: string): TFile {
  const result = app.vault.getFileByPath(path);
  assertNonNullable(result);
  return result;
}

function lastEditParams(): EditBacklinksParams {
  const params = vi.mocked(editBacklinks).mock.lastCall?.[0];
  assertNonNullable(params);
  return params;
}

async function setContent(path: string, content: string): Promise<void> {
  const target = file(path);
  await app.vault.modify(target, content);
  const cache = app.metadataCache.getFileCache(target);
  assertNonNullable(cache);
  app.metadataCache.trigger('changed', target, content, cache);
}

function start(): void {
  component.load();
  component.markMetadataCacheReady();
}

describe('LinkTitleCaptionRefreshComponent', () => {
  it('should rewrite captions equal to the old title once the quiet period ends', async () => {
    start();
    await setContent('a.md', '---\ntitle: New\n---\nBody\n');
    await noopAsync();
    expect(editBacklinks).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(DEFAULT_LINK_TITLE_CAPTION_REFRESH_DELAY_IN_MILLISECONDS);
    await component.flush();

    expect(editBacklinks).toHaveBeenCalledOnce();
    const params = lastEditParams();
    expect(params.pathOrFile).toBe(file('a.md'));
    expect(convert(params, '[Old](a.md)')).toBe('[New](a.md)');
    expect(convert(params, '[[a|Old]]')).toBe('[[a|New]]');
    expect(convert(params, '[Other](a.md)')).toBeNull();
    expect(convert(params, '[[a]]')).toBeNull();
  });

  it('should write only the title a burst of changes settles on', async () => {
    start();
    await setContent('a.md', '---\ntitle: Ne\n---\nBody\n');
    await vi.advanceTimersByTimeAsync(500);
    await setContent('a.md', '---\ntitle: New\n---\nBody\n');
    await vi.advanceTimersByTimeAsync(DEFAULT_LINK_TITLE_CAPTION_REFRESH_DELAY_IN_MILLISECONDS);
    await component.flush();

    expect(editBacklinks).toHaveBeenCalledOnce();
    expect(convert(lastEditParams(), '[Old](a.md)')).toBe('[New](a.md)');
  });

  it('should turn captions equal to the name into a title the note gains', async () => {
    start();
    await setContent('b.md', '---\ntitle: Bee\n---\nBody\n');
    await component.flush();

    expect(convert(lastEditParams(), '[b](b.md)')).toBe('[Bee](b.md)');
  });

  it('should turn captions equal to a removed title back into the name', async () => {
    start();
    await setContent('a.md', 'Body\n');
    await component.flush();

    expect(convert(lastEditParams(), '[[a|Old]]')).toBe('[[a]]');
  });

  it('should read a blank title as no title', async () => {
    start();
    await setContent('a.md', '---\ntitle: "   "\n---\nBody\n');
    await component.flush();

    expect(convert(lastEditParams(), '[Old](a.md)')).toBe('[a](a.md)');
  });

  it('should honour a custom quiet period', async () => {
    component = new TestComponent({ app, delayInMilliseconds: 10, pluginNoticeComponent: null, resourceLockComponent: null, titlePropertyProvider: (): string => titleProperty });
    start();
    await setContent('a.md', '---\ntitle: New\n---\nBody\n');
    await vi.advanceTimersByTimeAsync(10);
    await noopAsync();
    expect(editBacklinks).toHaveBeenCalledOnce();
  });

  it('should do nothing when the title is unchanged', async () => {
    start();
    await setContent('a.md', '---\ntitle: Old\n---\nOther body\n');
    await component.flush();
    expect(editBacklinks).not.toHaveBeenCalled();
  });

  it('should do nothing when the new title equals the old display name', async () => {
    start();
    await setContent('b.md', '---\ntitle: b\n---\nBody\n');
    await component.flush();
    expect(editBacklinks).not.toHaveBeenCalled();
  });

  it('should ignore changes before the metadata cache is ready', async () => {
    component.load();
    await setContent('a.md', '---\ntitle: New\n---\nBody\n');
    await component.flush();
    expect(editBacklinks).not.toHaveBeenCalled();
  });

  it('should ignore a file that is not a note', async () => {
    start();
    const image = file('image.png');
    app.metadataCache.trigger('changed', image, '', { frontmatter: { title: 'X' } });
    await component.flush();
    expect(editBacklinks).not.toHaveBeenCalled();
  });

  it('should do nothing while the title property is empty', async () => {
    titleProperty = '';
    start();
    await setContent('a.md', '---\ntitle: New\n---\nBody\n');
    await component.flush();
    expect(editBacklinks).not.toHaveBeenCalled();
  });

  it('should read titles afresh when the title property changes', async () => {
    start();
    titleProperty = 'caption';
    await setContent('a.md', '---\ncaption: First\n---\nBody\n');
    await component.flush();
    expect(editBacklinks).not.toHaveBeenCalled();

    await setContent('a.md', '---\ncaption: Second\n---\nBody\n');
    await component.flush();
    expect(convert(lastEditParams(), '[First](a.md)')).toBe('[Second](a.md)');
  });

  it('should start reading titles when the title property is set later', async () => {
    titleProperty = '';
    start();
    titleProperty = 'title';
    await setContent('a.md', '---\ntitle: New\n---\nBody\n');
    await component.flush();
    expect(editBacklinks).not.toHaveBeenCalled();

    await setContent('a.md', '---\ntitle: Newer\n---\nBody\n');
    await component.flush();
    expect(convert(lastEditParams(), '[New](a.md)')).toBe('[Newer](a.md)');
  });

  it('should only record the first title of a note created after the seed', async () => {
    start();
    const created = await app.vault.create('c.md', '---\ntitle: First\n---\n');
    const cache = app.metadataCache.getFileCache(created);
    assertNonNullable(cache);
    app.metadataCache.trigger('changed', created, '', cache);
    await component.flush();
    expect(editBacklinks).not.toHaveBeenCalled();

    await setContent('c.md', '---\ntitle: Second\n---\n');
    await component.flush();
    expect(convert(lastEditParams(), '[First](c.md)')).toBe('[Second](c.md)');
  });

  it('should drop a pending rewrite for a deleted note', async () => {
    start();
    await setContent('a.md', '---\ntitle: New\n---\nBody\n');
    await app.vault.delete(file('a.md'));
    await vi.advanceTimersByTimeAsync(DEFAULT_LINK_TITLE_CAPTION_REFRESH_DELAY_IN_MILLISECONDS);
    await component.flush();
    expect(editBacklinks).not.toHaveBeenCalled();
  });

  it('should ignore a deleted folder', async () => {
    start();
    const folder = await app.vault.createFolder('folder');
    await app.vault.delete(folder, true);
    await setContent('a.md', '---\ntitle: New\n---\nBody\n');
    await component.flush();
    expect(editBacklinks).toHaveBeenCalledOnce();
  });

  it('should skip a rewrite whose note is gone by the time it runs', async () => {
    start();
    await setContent('a.md', '---\ntitle: New\n---\nBody\n');
    vi.spyOn(app.vault, 'getFileByPath').mockReturnValue(null);
    await component.flush();
    expect(editBacklinks).not.toHaveBeenCalled();
  });

  it('should skip a rewrite when the title property was cleared meanwhile', async () => {
    start();
    await setContent('a.md', '---\ntitle: New\n---\nBody\n');
    titleProperty = '';
    await component.flush();
    expect(editBacklinks).not.toHaveBeenCalled();
  });

  it('should cancel the pending rewrites on unload', async () => {
    start();
    await setContent('a.md', '---\ntitle: New\n---\nBody\n');
    component.unload();
    await vi.advanceTimersByTimeAsync(DEFAULT_LINK_TITLE_CAPTION_REFRESH_DELAY_IN_MILLISECONDS);
    await component.flush();
    expect(editBacklinks).not.toHaveBeenCalled();
  });

  it('should keep rewriting after a failed rewrite', async () => {
    vi.mocked(editBacklinks).mockRejectedValueOnce(new Error('rewrite failed'));
    asyncMock.isSwallowing = true;
    start();
    await setContent('a.md', '---\ntitle: New\n---\nBody\n');
    await component.flush();
    await setContent('b.md', '---\ntitle: Bee\n---\nBody\n');
    await component.flush();
    expect(editBacklinks).toHaveBeenCalledTimes(2);
    expect(lastEditParams().pathOrFile).toBe(file('b.md'));
    expect(asyncMock.errors).toEqual([new Error('rewrite failed')]);
  });
});
