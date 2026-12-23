/**
 * @file
 *
 * Renders the buttons of a notice in one row, spaced apart, wrapping when the notice is too narrow.
 *
 * A bare `<button>` appended to a notice's fragment gets no spacing from Obsidian, so two of them touch each other,
 * and a label longer than the notice is cut off at its edge. A plugin passes its buttons through
 * `PluginNoticeComponentShowNoticeOptions.buttons` instead; {@link createNoticeButtons} is for a notice that needs
 * several rows, such as one row per entry.
 */

import type { Promisable } from 'type-fest';

import { convertAsyncToSync } from '@mnaoumov/typescript-lib/async';
import { ButtonComponent } from 'obsidian';

import { CssClass } from './css-class.ts';
import { addPluginCssClasses } from './plugin/plugin-context.ts';

/**
 * Parameters for {@link createNoticeButtons}.
 */
export interface CreateNoticeButtonsParams {
  /**
   * The buttons, in the order they are shown.
   */
  readonly buttons: readonly NoticeButton[];

  /**
   * Hides what the buttons belong to. Called when a button is clicked, before its {@link NoticeButton.onClick}, unless
   * {@link NoticeButton.shouldHideNotice} is `false`.
   */
  readonly hideNotice: () => void;
}

/**
 * A button of a notice.
 */
export interface NoticeButton {
  /**
   * Whether the button is the notice's primary action, shown in the accent color.
   *
   * @default `false`
   */
  readonly isCta?: boolean;

  /**
   * Whether the button's action destroys something, shown in the warning color.
   *
   * @default `false`
   */
  readonly isDestructive?: boolean;

  /**
   * Performs the action. An async callback is run fire-and-forget: its rejection surfaces through the async-error
   * pipeline.
   */
  readonly onClick: () => Promisable<void>;

  /**
   * Whether a click hides the notice, before {@link NoticeButton.onClick} runs. Pass `false` for a button that leaves
   * the notice's question open, such as one that only shows more details.
   *
   * @default `true`
   */
  readonly shouldHideNotice?: boolean;

  /**
   * The label. Pass a {@link DocumentFragment} to mark up part of it, such as a plugin name rendered as code.
   */
  readonly text: DocumentFragment | string;
}

/**
 * Creates a row of notice buttons.
 *
 * @param params - The {@link CreateNoticeButtonsParams}.
 * @returns The row, ready to append to the notice's content.
 */
export function createNoticeButtons(params: CreateNoticeButtonsParams): HTMLElement {
  const { buttons, hideNotice } = params;
  const rowEl = createDiv();
  addPluginCssClasses(rowEl, CssClass.PluginNoticeButtons);

  for (const { isCta = false, isDestructive = false, onClick, shouldHideNotice = true, text } of buttons) {
    const button = new ButtonComponent(rowEl);
    if (typeof text === 'string') {
      button.setButtonText(text);
    } else {
      // A button is a flex box, which drops the spaces between its direct children, so the markup gets a wrapper.
      button.buttonEl.createSpan().append(text);
    }

    if (isCta) {
      button.setCta();
    }

    if (isDestructive) {
      button.setDestructive();
    }

    button.onClick(convertAsyncToSync(async () => {
      if (shouldHideNotice) {
        hideNotice();
      }
      await onClick();
    }));
  }

  return rowEl;
}
