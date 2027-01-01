/**
 * @file
 *
 * Desktop integration test of the update notice's layout in a real Obsidian, with the library's compiled stylesheet:
 * the three buttons of one plugin share one line at the default font size, and for several plugins each has its two
 * buttons on one line below its text, apart from the next plugin's. The newest copy's styles serve the markup of the
 * older copies too. At a phone's width and at a large font the buttons may wrap, but none runs past its row.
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
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly rowRight: number;
  readonly text: string;
  readonly top: number;
}

interface EntryMeasurement {
  readonly bottom: number;
  readonly buttonsBottom: number;
  readonly textBottom: number;
  readonly textRight: number;
  readonly textTop: number;
  readonly top: number;
}

interface MeasureOptions {
  readonly fontSizeInPixels?: number;
  readonly isPhone?: boolean;
  readonly olderCopy?: OlderCopy;
  readonly pluginNames: readonly string[];
  readonly theme?: Theme;
}

interface NoticeMeasurement {
  readonly buttons: readonly ButtonMeasurement[];
  readonly entries: readonly EntryMeasurement[];
  readonly screenshotBase64: string;
  readonly windowHeight: number;
}

/**
 * The markup of an older copy of the library: up to 15.1.0 each plugin has three buttons of its own, and from 15.2.0 to
 * 15.3.1 each has its `What's new` beside its text.
 */
type OlderCopy = 'three buttons per plugin' | 'What\'s new beside the text';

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
const THREE_PLUGIN_NAMES = ['External Rename Handler', 'File Bundles', 'Frontmatter Markdown Links'];
const BUTTONS_PER_PLUGIN = 2;

describe('update notice layout', () => {
  it.each(['light', 'dark'] as const)('should put the three buttons of one plugin on one line, guide screenshots: %s theme', async (theme) => {
    const { buttons, screenshotBase64 } = await measureNotice({ pluginNames: ['Embed HTML'], theme });

    expect(buttons.map((button) => button.text)).toEqual(['What\'s new', 'Close', 'Don\'t show again']);
    expect(getLineCount(buttons)).toBe(1);
    expectNoOverflow(buttons);
    await saveScreenshot({ name: 'changelog-notice', screenshotBase64, theme });
  });

  it.each(['light', 'dark'] as const)('should put each plugin\'s two buttons on one line below its text, guide screenshots: %s theme', async (theme) => {
    const measurement = await measureNotice({ pluginNames: PLUGIN_NAMES, theme });

    expectEntriesWithButtonsBelow(measurement, PLUGIN_NAMES.length);
    await saveScreenshot({ name: 'changelog-notice-batch', screenshotBase64: measurement.screenshotBase64, theme });
  });

  it.each(
    [
      ['on a desktop', { pluginNames: THREE_PLUGIN_NAMES }],
      ['on a desktop, dark theme', { pluginNames: THREE_PLUGIN_NAMES, theme: 'dark' }],
      ['on a phone', { isPhone: true, pluginNames: THREE_PLUGIN_NAMES }]
    ] as const
  )('should keep three plugins with long names apart %s', async (_title, options) => {
    expectEntriesWithButtonsBelow(await measureNotice(options), THREE_PLUGIN_NAMES.length);
  });

  it('should scroll a long list and keep the shared buttons in the window', async () => {
    const PLUGIN_COUNT = 30;
    const { buttons, windowHeight } = await measureNotice({ pluginNames: Array.from({ length: PLUGIN_COUNT }, (_value, index) => `Plugin ${String(index)}`) });

    expect(buttons).toHaveLength(PLUGIN_COUNT * BUTTONS_PER_PLUGIN + BUTTONS_PER_PLUGIN);
    expect(buttons.at(-1)?.text).toBe('Don\'t show any again');
    expect(buttons.at(-1)?.bottom).toBeLessThan(windowHeight);
    expectNoOverflow(buttons);
  });

  it('should put each plugin\'s three buttons on one line in the notice of a copy up to 15.1.0, and keep the plugins apart', async () => {
    const OLDER_BUTTONS_PER_PLUGIN = 3;
    const { buttons, entries } = await measureNotice({ olderCopy: 'three buttons per plugin', pluginNames: PLUGIN_NAMES });

    expect(buttons).toHaveLength(OLDER_BUTTONS_PER_PLUGIN * PLUGIN_NAMES.length);
    expect(getLineCount(buttons.slice(0, OLDER_BUTTONS_PER_PLUGIN))).toBe(1);
    expect(getLineCount(buttons.slice(OLDER_BUTTONS_PER_PLUGIN))).toBe(1);
    expectNoOverflow(buttons);
    expectSpaceBetweenEntries(entries);
  });

  it('should keep each plugin\'s only button beside its text in the notice of a copy from 15.2.0 to 15.3.1', async () => {
    const { buttons, entries } = await measureNotice({ olderCopy: 'What\'s new beside the text', pluginNames: PLUGIN_NAMES });

    expect(buttons.map((button) => button.text)).toEqual(['What\'s new', 'What\'s new', 'Close', 'Don\'t show again']);
    expect(getLineCount(buttons.slice(PLUGIN_NAMES.length))).toBe(1);
    expectNoOverflow(buttons);
    expect(entries).toHaveLength(PLUGIN_NAMES.length);
    for (const [index, entry] of entries.entries()) {
      expect(buttons[index]?.left).toBeGreaterThanOrEqual(entry.textRight);
      expect(buttons[index]?.top).toBeLessThan(entry.textBottom);
    }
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

function expectEntriesWithButtonsBelow(measurement: NoticeMeasurement, pluginCount: number): void {
  const { buttons, entries } = measurement;
  expect(buttons.map((button) => button.text)).toEqual([
    ...Array.from({ length: pluginCount }, () => ['What\'s new', 'Don\'t show again']).flat(),
    'Close',
    'Don\'t show any again'
  ]);
  expect(entries).toHaveLength(pluginCount);
  for (const [index, entry] of entries.entries()) {
    const entryButtons = buttons.slice(index * BUTTONS_PER_PLUGIN, (index + 1) * BUTTONS_PER_PLUGIN);
    expect(getLineCount(entryButtons)).toBe(1);
    expect(entryButtons[0]?.top).toBeGreaterThanOrEqual(entry.textBottom);
  }
  const sharedButtons = buttons.slice(pluginCount * BUTTONS_PER_PLUGIN);
  expect(getLineCount(sharedButtons)).toBe(1);
  // The space between two plugins, and above the shared buttons, is wider than the one inside an entry.
  const spaceInEntry = (buttons[0]?.top ?? NaN) - (entries[0]?.textBottom ?? NaN);
  for (const [index, { buttonsBottom }] of entries.entries()) {
    const nextTop = entries[index + 1]?.textTop ?? sharedButtons[0]?.top ?? NaN;
    expect(nextTop - buttonsBottom).toBeGreaterThan(spaceInEntry);
  }
  expectNoOverflow(buttons);
}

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
      isPhone,
      lib: { flushChangelogNotices, noopAsync, queueChangelogNotice, waitUntil },
      obsidianModule: { Notice },
      olderCopy,
      pluginNames,
      theme
    }): Promise<NoticeMeasurement> {
      const PHONE_WIDTH = '320px';
      const PHONE_CLASSES = ['is-mobile', 'is-phone'];
      const THEME_CLASSES = ['theme-dark', 'theme-light'];
      const MARGIN_IN_PIXELS = 4;
      const VERSION = '2.10.0';

      function appendButtons(parentEl: HTMLElement, rowCls: string, texts: readonly string[]): void {
        const rowEl = parentEl.createDiv({ cls: ['obsidian-lib', rowCls] });
        for (const text of texts) {
          rowEl.createEl('button', { cls: text === 'What\'s new' ? 'mod-cta' : '', text });
        }
      }

      // The markup copies of the library up to 15.1.0 build, with one element around every entry.
      function appendEntriesWithThreeButtons(fragmentEl: DocumentFragment): void {
        const entriesEl = fragmentEl.createDiv();
        for (const pluginName of pluginNames) {
          const entryEl = entriesEl.createDiv();
          entryEl.createEl('code', { text: pluginName });
          entryEl.appendText(` updated to ${VERSION}.`);
          appendButtons(entryEl, 'plugin-suggestion-notice-buttons', ['What\'s new', 'Close', 'Don\'t show again']);
        }
      }

      // The markup copies of the library from 15.2.0 to 15.3.1 build.
      function appendEntriesWithButtonBeside(fragmentEl: DocumentFragment): void {
        for (const pluginName of pluginNames) {
          const entryEl = createDiv({ cls: ['obsidian-lib', 'changelog-notice-entry'] });
          const textEl = entryEl.createDiv();
          textEl.createEl('code', { text: pluginName });
          textEl.appendText(` updated to ${VERSION}.`);
          appendButtons(entryEl, 'plugin-notice-buttons', ['What\'s new']);
          fragmentEl.append(entryEl);
        }
        const footerEl = createDiv();
        appendButtons(footerEl, 'plugin-notice-buttons', ['Close', 'Don\'t show again']);
        fragmentEl.append(...footerEl.children);
      }

      function createOlderCopyNotice(): InstanceType<typeof Notice> {
        return new Notice(createFragment(olderCopy === 'three buttons per plugin' ? appendEntriesWithThreeButtons : appendEntriesWithButtonBeside), 0);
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

      for (const pluginName of olderCopy ? [] : pluginNames) {
        queueChangelogNotice({
          neverShowAgain: noopAsync,
          openChangelog: noopAsync,
          pluginId: `layout-test-${pluginName}`,
          pluginName,
          version: VERSION
        });
      }
      const notice = olderCopy ? createOlderCopyNotice() : flushChangelogNotices();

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
        const entryEls = [...noticeEl.querySelectorAll(olderCopy === 'three buttons per plugin' ? '.notice-message > div > div' : '.changelog-notice-entry')];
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
            const { bottom, left, right, top } = buttonEl.getBoundingClientRect();
            const rowRight = buttonEl.parentElement?.getBoundingClientRect().right ?? NaN;
            return { bottom, left, right, rowRight, text: buttonEl.textContent, top };
          }),
          entries: entryEls.map((entryEl) => {
            const { bottom, top } = entryEl.getBoundingClientRect();
            const textRect = entryEl.firstElementChild?.getBoundingClientRect();
            return {
              bottom,
              buttonsBottom: entryEl.lastElementChild?.getBoundingClientRect().bottom ?? NaN,
              textBottom: textRect?.bottom ?? NaN,
              textRight: textRect?.right ?? NaN,
              textTop: textRect?.top ?? NaN,
              top
            };
          }),
          screenshotBase64: image.resize({ width }).toPNG().toString('base64'),
          windowHeight: activeWindow.innerHeight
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
      isPhone: options.isPhone ?? false,
      olderCopy: options.olderCopy ?? null,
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
