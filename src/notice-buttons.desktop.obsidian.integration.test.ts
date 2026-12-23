/**
 * @file
 *
 * Desktop integration test of a notice's button row in a real Obsidian, with the library's compiled stylesheet: the
 * buttons do not touch each other, and none runs past the row, at the default notice width and at a phone's. The offer
 * of {@link CoreCommandReplacementComponent} supplies the long label that used to be cut off at the notice's edge.
 *
 * A button grows with its label, so its own `scrollWidth` never shows the clipping: only its right edge against the
 * row's does. The last case turns the wrapping off and proves that this measure sees it.
 *
 * It also captures the row for `docs/src/content/docs/guides/plugin-helpers.md`, which `npm run docs:screenshots`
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

import type { CoreCommandReplacementSettingsComponent } from './components/core-command-replacement-component.ts';

interface ButtonRowMeasurement {
  readonly buttonCount: number;
  readonly buttonHeights: readonly number[];
  readonly maxOverflowInPixels: number;
  readonly minGapInPixels: number;
  readonly screenshotBase64: string;
}

interface MeasureOptions {
  readonly isPhone?: boolean;
  readonly isWrappingDisabled?: boolean;
  readonly kind: 'offer' | 'short';
}

const IMAGES_DIR = join(import.meta.dirname, '../docs/src/content/docs/guides/images/plugin-helpers');
const WRITE_ENV_VARIABLE = 'OBSIDIAN_LIB_WRITE_GUIDE_SCREENSHOTS';
const ROUNDING_TOLERANCE_IN_PIXELS = 0.5;
const MIN_GAP_IN_PIXELS = 4;

describe('notice button row', () => {
  it.each(
    [
      { isPhone: false, kind: 'short', name: 'notice-buttons' },
      { isPhone: false, kind: 'offer', name: 'notice-buttons-long-label' },
      { isPhone: true, kind: 'short', name: 'notice-buttons-phone' },
      { isPhone: true, kind: 'offer', name: 'notice-buttons-long-label-phone' }
    ] as const
  )('should space and wrap the buttons, guide screenshots: $name', async ({ isPhone, kind, name }) => {
    const measurement = await measureButtonRow({ isPhone, kind });

    expect(measurement.buttonCount).toBeGreaterThanOrEqual(2);
    expect(measurement.minGapInPixels).toBeGreaterThanOrEqual(MIN_GAP_IN_PIXELS);
    expect(measurement.maxOverflowInPixels).toBeLessThanOrEqual(ROUNDING_TOLERANCE_IN_PIXELS);

    const bytes = decodeBase64Png(measurement.screenshotBase64);
    expect(isPng(bytes)).toBe(true);
    if (process.env[WRITE_ENV_VARIABLE] !== '1') {
      return;
    }

    await mkdir(IMAGES_DIR, { recursive: true });
    await writeFile(join(IMAGES_DIR, `${name}.png`), bytes);
  });

  it('should see a label that does not wrap run past the row', async () => {
    const measurement = await measureButtonRow({ isWrappingDisabled: true, kind: 'offer' });

    expect(measurement.maxOverflowInPixels).toBeGreaterThan(ROUNDING_TOLERANCE_IN_PIXELS);
  });
});

async function measureButtonRow(options: MeasureOptions): Promise<ButtonRowMeasurement> {
  // The harness plugin bundles the sources, whose `LIBRARY_STYLES` is still the placeholder.
  const { css } = compile(join(import.meta.dirname, 'styles', 'main.scss'));

  return await evalInObsidian({
    async callback({
      app,
      css: libraryStyles,
      isPhone,
      isWrappingDisabled,
      kind,
      lib: { CoreCommandReplacementComponent, noop, noopAsync, PluginNoticeComponent, waitUntil }
    }): Promise<ButtonRowMeasurement> {
      const PHONE_WIDTH = '320px';
      const PHONE_CLASSES = ['is-mobile', 'is-phone'];
      const PLUGIN_NAME = 'Example Plugin';
      const MARGIN_IN_PIXELS = 4;

      const styleSheet = new CSSStyleSheet();
      styleSheet.replaceSync(libraryStyles);
      activeDocument.adoptedStyleSheets = [...activeDocument.adoptedStyleSheets, styleSheet];
      if (isPhone) {
        activeDocument.body.addClasses(PHONE_CLASSES);
      }

      const pluginNoticeComponent = new PluginNoticeComponent({ app, pluginName: PLUGIN_NAME });
      pluginNoticeComponent.load();

      try {
        if (kind === 'offer') {
          new CoreCommandReplacementComponent({
            app,
            corePluginId: 'switcher',
            featureName: 'Insert attachment',
            isEnabledProvider: (): boolean => false,
            pluginId: 'example-plugin',
            pluginName: PLUGIN_NAME,
            pluginNoticeComponent,
            pluginSettingsComponentProvider: (): CoreCommandReplacementSettingsComponent => ({
              getLibraryRecordValue: (): unknown => undefined,
              setLibraryRecordValue: (): Promise<void> => noopAsync(),
              whenLoadedFromFile: (): Promise<void> => noopAsync()
            }),
            replacementId: 'insert-attachment',
            replacements: [],
            turnOn: (): Promise<void> => noopAsync()
          }).showOffer();
        } else {
          pluginNoticeComponent.showNotice('The report is ready.', {
            buttons: [
              { isCta: true, onClick: noop, text: 'Details' },
              { onClick: noop, text: 'Copy report' }
            ],
            shouldHideOnClick: false
          });
        }

        const rowEl = [...activeDocument.querySelectorAll<HTMLElement>('.obsidian-lib.plugin-notice-buttons')]
          .find((el) => el.closest('.notice')?.textContent.includes(PLUGIN_NAME) ?? false);
        const noticeEl = rowEl?.closest<HTMLElement>('.notice');
        if (!rowEl || !noticeEl) {
          throw new Error('The notice shows no button row.');
        }
        if (isPhone) {
          noticeEl.setCssStyles({ maxWidth: PHONE_WIDTH, minWidth: '0', width: PHONE_WIDTH });
        }

        const buttonEls = [...rowEl.querySelectorAll('button')];
        if (isWrappingDisabled) {
          for (const buttonEl of buttonEls) {
            buttonEl.setCssStyles({ maxWidth: 'none', whiteSpace: 'nowrap' });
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

        const rowRect = rowEl.getBoundingClientRect();
        const rects = buttonEls.map((buttonEl) => buttonEl.getBoundingClientRect());
        const gaps = rects.slice(1).map((rect, index) => {
          const previousRect = rects[index] ?? rect;
          // On the same line the gap is horizontal, on the next line vertical.
          return Math.max(rect.left - previousRect.right, rect.top - previousRect.bottom);
        });

        const noticeRect = noticeEl.getBoundingClientRect();
        const width = Math.ceil(noticeRect.width) + 2 * MARGIN_IN_PIXELS;
        const image = await window.electron.remote.getCurrentWebContents().capturePage({
          height: Math.ceil(noticeRect.height) + 2 * MARGIN_IN_PIXELS,
          width,
          x: Math.floor(noticeRect.left) - MARGIN_IN_PIXELS,
          y: Math.floor(noticeRect.top) - MARGIN_IN_PIXELS
        });

        return {
          buttonCount: buttonEls.length,
          buttonHeights: rects.map((rect) => rect.height),
          maxOverflowInPixels: Math.max(...rects.map((rect) => rect.right - rowRect.right)),
          minGapInPixels: Math.min(...gaps),
          screenshotBase64: image.resize({ width }).toPNG().toString('base64')
        };
      } finally {
        pluginNoticeComponent.unload();
        activeDocument.body.removeClasses(PHONE_CLASSES);
        activeDocument.adoptedStyleSheets = activeDocument.adoptedStyleSheets.filter((sheet) => sheet !== styleSheet);
      }
    },
    input: {
      css,
      isPhone: options.isPhone ?? false,
      isWrappingDisabled: options.isWrappingDisabled ?? false,
      kind: options.kind
    }
  });
}
