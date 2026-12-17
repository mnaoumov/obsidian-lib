/**
 * @file
 *
 * Captures the setting-component screenshots of `docs/src/content/docs/guides/setting-components.md` in a real
 * Obsidian, for the components whose section shows a suggest, a list or a recorded hotkey.
 *
 * Each case renders one component in a pinned container, drives it with trusted input where its picture needs a
 * suggest open, and crops the window to the component and its suggest through Electron's `capturePage`. An ordinary
 * integration run only asserts that every frame is a non-empty PNG, so the components keep rendering. With
 * `OBSIDIAN_LIB_WRITE_GUIDE_SCREENSHOTS=1`, which `npm run docs:screenshots` sets, the frames are written over the
 * guide's images. Desktop only: a crop through `capturePage` needs the Electron bridge.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import {
  mkdir,
  writeFile
} from 'node:fs/promises';
import {
  dirname,
  join
} from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  decodeBase64Png,
  evalInObsidian,
  isPng
} from 'obsidian-integration-testing';
import { compile } from 'sass';
import {
  describe,
  expect,
  it
} from 'vitest';

type ScreenshotKind = 'CopyableValueComponent' | 'FilePathComponent' | 'FolderListComponent' | 'HotkeyComponent' | 'ListComponent' | 'TagListComponent';

const IMAGES_DIR = fileURLToPath(new URL('../../docs/src/content/docs/guides/images/setting-components/', import.meta.url));
const WRITE_ENV_VARIABLE = 'OBSIDIAN_LIB_WRITE_GUIDE_SCREENSHOTS';

const KINDS: readonly ScreenshotKind[] = ['CopyableValueComponent', 'FilePathComponent', 'FolderListComponent', 'HotkeyComponent', 'ListComponent', 'TagListComponent'];

describe('setting components guide screenshots', () => {
  for (const kind of KINDS) {
    it(`should capture the ${kind} guide screenshot`, async () => {
      const base64 = await captureGuideScreenshot(kind);
      const bytes = decodeBase64Png(base64);
      expect(isPng(bytes)).toBe(true);

      if (process.env[WRITE_ENV_VARIABLE] !== '1') {
        return;
      }

      await mkdir(IMAGES_DIR, { recursive: true });
      await writeFile(join(IMAGES_DIR, `${kind}.png`), bytes);
    });
  }
});

async function captureGuideScreenshot(kind: ScreenshotKind): Promise<string> {
  // The harness plugin bundles the sources, whose `LIBRARY_STYLES` is still the placeholder, so the library's own
  // component styles are compiled here and handed in.
  const { css: libraryStyles } = compile(join(dirname(fileURLToPath(import.meta.url)), '..', 'styles', 'main.scss'));

  // Under the transport's ~30s per-closure cap, not at it: the typing helper's 7 s charged at each of its three call
  // sites, though one case runs only one of them, plus the 5 s tag-index wait.
  return await evalInObsidian({
    async callback({
      app,
      css,
      kind: screenshotKind,
      lib: {
        clickElement,
        CopyableValueComponent,
        FilePathComponent,
        FolderListComponent,
        HotkeyComponent,
        ListComponent,
        pressKey,
        TagListComponent,
        waitUntil
      }
    }) {
      const MARGIN_IN_PIXELS = 4;
      const FIXTURE_FOLDER = 'Guide screenshots';
      const createdPaths: string[] = [];

      if (!activeDocument.body.hasClass('theme-light')) {
        throw new Error('The guide screenshots are light-themed, but the instance is not in the light theme.');
      }

      async function ensureFolder(path: string): Promise<void> {
        if (app.vault.getFolderByPath(path)) {
          return;
        }

        await app.vault.createFolder(path);
        createdPaths.push(path);
      }

      async function ensureFile(path: string, content: string): Promise<void> {
        if (app.vault.getFileByPath(path)) {
          return;
        }

        await app.vault.create(path, content);
        createdPaths.push(path);
      }

      async function typeIntoInput(inputEl: HTMLInputElement, text: string): Promise<void> {
        await clickElement({ element: inputEl });
        await waitUntil({
          message: 'the input takes the focus',
          predicate: () => activeDocument.activeElement === inputEl,
          timeoutInMilliseconds: 2000
        });
        for (const char of text) {
          await pressKey({ key: char });
        }
        await waitUntil({
          message: `the input reads ${text} and its suggest opens`,
          predicate: () => inputEl.value === text && activeDocument.body.querySelector(':scope > .suggestion-container .suggestion-item') !== null
        });
      }

      // An adopted sheet rather than a <style> element, which the Obsidian lint rules forbid.
      const styleSheet = new CSSStyleSheet();
      styleSheet.replaceSync(css);
      activeDocument.adoptedStyleSheets = [...activeDocument.adoptedStyleSheets, styleSheet];

      // A plain backdrop under the frame, so the crop shows no workspace: above the sidebars, below the suggest popover's layer.
      const backdropEl = activeDocument.body.createDiv({
        attr: { style: 'position: fixed; inset: 0; z-index: var(--layer-modal); background: var(--background-primary);' }
      });
      const containerEl = activeDocument.body.createDiv({
        attr: { style: 'position: fixed; left: 120px; top: 80px; z-index: calc(var(--layer-modal) + 1); width: 320px; padding: 8px;' }
      });

      try {
        await ensureFolder(FIXTURE_FOLDER);

        switch (screenshotKind) {
          case 'CopyableValueComponent': {
            // A value longer than the frame is wide, so the frame shows it wrapping rather than cut off.
            const component = new CopyableValueComponent(containerEl);
            component.setValue('example-plugin/markdown-preview-with-a-long-view-type');
            break;
          }
          case 'FilePathComponent': {
            await ensureFolder(`${FIXTURE_FOLDER}/Templates`);
            await ensureFile(`${FIXTURE_FOLDER}/Templates/Daily.md`, '');
            await ensureFile(`${FIXTURE_FOLDER}/Templates/Weekly.md`, '');
            const component = new FilePathComponent(containerEl, app);
            component.setPlaceholderValue('Templates/Daily.md');
            await typeIntoInput(component.inputEl, 'Templates/');
            break;
          }
          case 'FolderListComponent': {
            await ensureFolder(`${FIXTURE_FOLDER}/Journal`);
            await ensureFolder(`${FIXTURE_FOLDER}/Journal/Archive`);
            await ensureFolder(`${FIXTURE_FOLDER}/Projects`);
            const component = new FolderListComponent(containerEl, app);
            component.setValue([`${FIXTURE_FOLDER}/Projects`]);
            await typeIntoInput(component.newItemInputEl, 'Journal');
            break;
          }
          case 'HotkeyComponent': {
            // The recorder and its clear button sit in a row, as in a setting's control area.
            containerEl.setCssStyles({ alignItems: 'center', display: 'flex', gap: 'var(--size-4-2)', width: 'auto' });
            const component = new HotkeyComponent(containerEl);
            component.setValue({ key: 'P', modifiers: ['Mod', 'Shift'] });
            break;
          }
          case 'ListComponent': {
            const component = new ListComponent(containerEl);
            component.setPlaceholder('Add a word').setValue(['alpha', 'beta', 'gamma']);
            break;
          }
          case 'TagListComponent': {
            const notePath = `${FIXTURE_FOLDER}/Tags.md`;
            await ensureFile(notePath, '#reading #research/papers #research/notes\n');
            await waitUntil({
              message: 'the fixture tags are indexed',
              predicate: () => {
                const file = app.vault.getFileByPath(notePath);
                const tags = file ? app.metadataCache.getFileCache(file)?.tags : undefined;
                return (tags?.length ?? 0) >= 3;
              }
            });
            const component = new TagListComponent(containerEl, app);
            component.setValue(['reading']);
            await typeIntoInput(component.newItemInputEl, 'research');
            break;
          }
          default: {
            throw new Error(`Unknown screenshot kind: ${String(screenshotKind)}`);
          }
        }

        // Two frames, so the suggest's layout and the component's styles are painted before the crop.
        await new Promise<void>((resolve) => {
          activeWindow.requestAnimationFrame(() => {
            activeWindow.requestAnimationFrame(() => {
              resolve();
            });
          });
        });

        const rects = [containerEl.getBoundingClientRect()];
        const suggestEl = activeDocument.querySelector('.suggestion-container');
        if (suggestEl) {
          rects.push(suggestEl.getBoundingClientRect());
        }

        const left = Math.floor(Math.min(...rects.map((rect) => rect.left))) - MARGIN_IN_PIXELS;
        const top = Math.floor(Math.min(...rects.map((rect) => rect.top))) - MARGIN_IN_PIXELS;
        const right = Math.ceil(Math.max(...rects.map((rect) => rect.right))) + MARGIN_IN_PIXELS;
        const bottom = Math.ceil(Math.max(...rects.map((rect) => rect.bottom))) + MARGIN_IN_PIXELS;
        const width = right - left;

        const image = await window.electron.remote.getCurrentWebContents().capturePage({ height: bottom - top, width, x: left, y: top });
        // At the guide's existing 1x scale, whatever the display's scale factor.
        return image.resize({ width }).toPNG().toString('base64');
      } finally {
        await pressKey({ key: 'Escape' });
        containerEl.remove();
        backdropEl.remove();
        activeDocument.adoptedStyleSheets = activeDocument.adoptedStyleSheets.filter((sheet) => sheet !== styleSheet);
        for (const path of createdPaths.reverse()) {
          const file = app.vault.getAbstractFileByPath(path);
          if (file) {
            await app.vault.delete(file, true);
          }
        }
      }
    },
    input: { css: libraryStyles, kind }
  });
}
