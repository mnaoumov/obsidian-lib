/**
 * @file
 *
 * Desktop integration test of the update notice's layout in a real Obsidian, with the library's compiled stylesheet:
 * its three buttons share one line at the default font size, for one plugin, for several, and in the markup of a copy
 * of the library up to 15.1.0, which the newest copy's styles serve too. At a phone's width and at a large font the
 * buttons may wrap, but none runs past its row.
 *
 * It also captures the notice for `docs/src/content/docs/guides/changelog-notice.md`, which `npm run docs:screenshots`
 * writes. Desktop only: the crop needs the Electron bridge, and the phone is emulated by its body classes and width.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import {
  mkdir,
  writeFile
} from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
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

interface ButtonMeasurement {
  readonly left: number;
  readonly right: number;
  readonly rowRight: number;
  readonly text: string;
  readonly top: number;
}

interface EntryMeasurement {
  readonly bottom: number;
  readonly textBottom: number;
  readonly textRight: number;
  readonly top: number;
}

interface MeasureOptions {
  readonly fontSizeInPixels?: number;
  readonly isOlderCopy?: boolean;
  readonly isPhone?: boolean;
  readonly pluginNames: readonly string[];
  readonly theme?: Theme;
}

interface NoticeMeasurement {
  readonly buttons: readonly ButtonMeasurement[];
  readonly entries: readonly EntryMeasurement[];
  readonly screenshotBase64: string;
}

interface SaveScreenshotParams {
  readonly name: string;
  readonly screenshotBase64: string;
  readonly theme: Theme;
}

type Theme = 'dark' | 'light';

const IMAGES_DIR = join(import.meta.dirname, '../docs/src/content/docs/guides/images/changelog-notice');
const WRITE_ENV_VARIABLE = 'OBSIDIAN_LIB_WRITE_GUIDE_SCREENSHOTS';
const ROUNDING_TOLERANCE_IN_PIXELS = 0.5;
const MIN_SPACE_BETWEEN_PLUGINS_IN_PIXELS = 4;
const PLUGIN_NAMES = ['Embed HTML', 'Nested Properties'];

describe('update notice layout', () => {
  it.each(['light', 'dark'] as const)('should put the three buttons of one plugin on one line, guide screenshots: %s theme', async (theme) => {
    const { buttons, screenshotBase64 } = await measureNotice({ pluginNames: ['Embed HTML'], theme });

    expect(buttons.map((button) => button.text)).toEqual(['What\'s new', 'Close', 'Don\'t show again']);
    expect(getLineCount(buttons)).toBe(1);
    expectNoOverflow(buttons);
    await saveScreenshot({ name: 'changelog-notice', screenshotBase64, theme });
  });

  it.each(['light', 'dark'] as const)('should put each plugin\'s button beside its text and share the others, guide screenshots: %s theme', async (theme) => {
    const { buttons, entries, screenshotBase64 } = await measureNotice({ pluginNames: PLUGIN_NAMES, theme });

    expect(buttons.map((button) => button.text)).toEqual(['What\'s new', 'What\'s new', 'Close', 'Don\'t show again']);
    expect(getLineCount(buttons.slice(PLUGIN_NAMES.length))).toBe(1);
    expectNoOverflow(buttons);
    expect(entries).toHaveLength(PLUGIN_NAMES.length);
    for (const [index, entry] of entries.entries()) {
      expect(buttons[index]?.left).toBeGreaterThanOrEqual(entry.textRight);
      expect(buttons[index]?.top).toBeLessThan(entry.textBottom);
    }
    expectSpaceBetweenEntries(entries);
    await saveScreenshot({ name: 'changelog-notice-batch', screenshotBase64, theme });
  });

  it('should put each plugin\'s three buttons on one line in the notice of an older copy, and keep the plugins apart', async () => {
    const BUTTONS_PER_PLUGIN = 3;
    const { buttons, entries } = await measureNotice({ isOlderCopy: true, pluginNames: PLUGIN_NAMES });

    expect(buttons).toHaveLength(BUTTONS_PER_PLUGIN * PLUGIN_NAMES.length);
    expect(getLineCount(buttons.slice(0, BUTTONS_PER_PLUGIN))).toBe(1);
    expect(getLineCount(buttons.slice(BUTTONS_PER_PLUGIN))).toBe(1);
    expectNoOverflow(buttons);
    expectSpaceBetweenEntries(entries);
  });

  it.each([
    ['one plugin on a phone', { isPhone: true, pluginNames: ['Embed HTML'] }],
    ['several plugins on a phone', { isPhone: true, pluginNames: PLUGIN_NAMES }],
    ['one plugin at a large font', { fontSizeInPixels: 24, pluginNames: ['Embed HTML'] }],
    ['several plugins at a large font', { fontSizeInPixels: 24, pluginNames: PLUGIN_NAMES }]
  ])('should wrap rather than run past the row: %s', async (_title, options) => {
    const { buttons } = await measureNotice(options);

    expect(getLineCount(buttons)).toBeGreaterThan(1);
    expectNoOverflow(buttons);
  });
});

function expectNoOverflow(buttons: readonly ButtonMeasurement[]): void {
  for (const button of buttons) {
    expect(button.right - button.rowRight, button.text).toBeLessThanOrEqual(ROUNDING_TOLERANCE_IN_PIXELS);
  }
}

function expectSpaceBetweenEntries(entries: readonly EntryMeasurement[]): void {
  for (const [index, entry] of entries.slice(1).entries()) {
    expect(entry.top - (entries[index]?.bottom ?? NaN)).toBeGreaterThanOrEqual(MIN_SPACE_BETWEEN_PLUGINS_IN_PIXELS);
  }
}

function getLineCount(buttons: readonly ButtonMeasurement[]): number {
  return new Set(buttons.map((button) => button.top)).size;
}

async function measureNotice(options: MeasureOptions): Promise<NoticeMeasurement> {
  // The harness plugin bundles the sources, whose `LIBRARY_STYLES` is still the placeholder.
  const { css } = compile(join(import.meta.dirname, 'styles', 'main.scss'));

  return await evalInObsidian({
    async callback({
      css: libraryStyles,
      fontSizeInPixels,
      isOlderCopy,
      isPhone,
      lib: { flushChangelogNotices, noopAsync, queueChangelogNotice, waitUntil },
      obsidianModule: { Notice },
      pluginNames,
      theme
    }): Promise<NoticeMeasurement> {
      const PHONE_WIDTH = '320px';
      const PHONE_CLASSES = ['is-mobile', 'is-phone'];
      const THEME_CLASSES = ['theme-dark', 'theme-light'];
      const MARGIN_IN_PIXELS = 4;
      const VERSION = '2.10.0';

      // The markup copies of the library from 11 to 14 build.
      function createOlderCopyNotice(): InstanceType<typeof Notice> {
        return new Notice(
          createFragment((fragmentEl) => {
            const entriesEl = fragmentEl.createDiv();
            for (const pluginName of pluginNames) {
              const entryEl = entriesEl.createDiv();
              entryEl.createEl('code', { text: pluginName });
              entryEl.appendText(` updated to ${VERSION}.`);
              const rowEl = entryEl.createDiv({ cls: ['obsidian-lib', 'plugin-suggestion-notice-buttons'] });
              rowEl.createEl('button', { cls: 'mod-cta', text: 'What\'s new' });
              rowEl.createEl('button', { text: 'Close' });
              rowEl.createEl('button', { text: 'Don\'t show again' });
            }
          }),
          0
        );
      }

      const { body } = activeDocument;
      const previousThemeClasses = THEME_CLASSES.filter((cls) => body.hasClass(cls));
      const styleSheet = new CSSStyleSheet();
      styleSheet.replaceSync(libraryStyles);
      activeDocument.adoptedStyleSheets = [...activeDocument.adoptedStyleSheets, styleSheet];
      body.removeClasses(THEME_CLASSES);
      body.addClass(`theme-${theme}`);
      if (isPhone) {
        body.addClasses(PHONE_CLASSES);
      }

      for (const pluginName of isOlderCopy ? [] : pluginNames) {
        queueChangelogNotice({
          neverShowAgain: noopAsync,
          openChangelog: noopAsync,
          pluginId: `layout-test-${pluginName}`,
          pluginName,
          version: VERSION
        });
      }
      const notice = isOlderCopy ? createOlderCopyNotice() : flushChangelogNotices();

      try {
        const noticeEl = notice?.messageEl.closest<HTMLElement>('.notice');
        if (!noticeEl) {
          throw new Error('No notice was shown.');
        }
        if (isPhone) {
          noticeEl.setCssStyles({ maxWidth: PHONE_WIDTH, minWidth: '0', width: PHONE_WIDTH });
        }
        if (fontSizeInPixels !== null) {
          for (const variableName of ['--font-ui-small', '--font-ui-smaller', '--font-ui-medium']) {
            noticeEl.setCssProps({ [variableName]: `${String(fontSizeInPixels)}px` });
          }
        }

        // The notice slides in, so its box is read once it has stopped.
        let previousLeft = NaN;
        await waitUntil({
          message: 'the notice stops moving',
          predicate: () => {
            const { left } = noticeEl.getBoundingClientRect();
            const isSettled = left === previousLeft && noticeEl.getAnimations().every((animation) => animation.playState !== 'running');
            previousLeft = left;
            return isSettled;
          }
        });

        const buttonEls = [...noticeEl.querySelectorAll('button')];
        const entryEls = [...noticeEl.querySelectorAll(isOlderCopy ? '.notice-message > div > div' : '.changelog-notice-entry')];
        const noticeRect = noticeEl.getBoundingClientRect();
        const width = Math.ceil(noticeRect.width) + 2 * MARGIN_IN_PIXELS;
        const image = await window.electron.remote.getCurrentWebContents().capturePage({
          height: Math.ceil(noticeRect.height) + 2 * MARGIN_IN_PIXELS,
          width,
          x: Math.floor(noticeRect.left) - MARGIN_IN_PIXELS,
          y: Math.floor(noticeRect.top) - MARGIN_IN_PIXELS
        });
        return {
          buttons: buttonEls.map((buttonEl) => {
            const { left, right, top } = buttonEl.getBoundingClientRect();
            const rowRight = buttonEl.parentElement?.getBoundingClientRect().right ?? NaN;
            return { left, right, rowRight, text: buttonEl.textContent, top };
          }),
          entries: entryEls.map((entryEl) => {
            const { bottom, top } = entryEl.getBoundingClientRect();
            const textRect = entryEl.firstElementChild?.getBoundingClientRect();
            return { bottom, textBottom: textRect?.bottom ?? NaN, textRight: textRect?.right ?? NaN, top };
          }),
          screenshotBase64: image.resize({ width }).toPNG().toString('base64')
        };
      } finally {
        notice?.hide();
        body.removeClasses([...PHONE_CLASSES, ...THEME_CLASSES]);
        body.addClasses(previousThemeClasses);
        activeDocument.adoptedStyleSheets = activeDocument.adoptedStyleSheets.filter((sheet) => sheet !== styleSheet);
      }
    },
    input: {
      css,
      fontSizeInPixels: options.fontSizeInPixels ?? null,
      isOlderCopy: options.isOlderCopy ?? false,
      isPhone: options.isPhone ?? false,
      pluginNames: [...options.pluginNames],
      theme: options.theme ?? 'light'
    }
  });
}

async function saveScreenshot(params: SaveScreenshotParams): Promise<void> {
  const { name, screenshotBase64, theme } = params;
  const bytes = decodeBase64Png(screenshotBase64);
  expect(isPng(bytes)).toBe(true);
  // The guides show the light theme only.
  if (process.env[WRITE_ENV_VARIABLE] !== '1' || theme === 'dark') {
    return;
  }

  await mkdir(IMAGES_DIR, { recursive: true });
  await writeFile(join(IMAGES_DIR, `${name}.png`), bytes);
}
