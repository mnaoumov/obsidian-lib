/**
 * @file
 *
 * Contains a component that shows a read-only value in full, with a button that copies it.
 */

import { invokeAsyncSafely } from '@mnaoumov/typescript-lib/async';
import {
  ExtraButtonComponent,
  ValueComponent
} from 'obsidian';

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- We need to import `initPluginContext` to use it in the tsdocs.
import type { initPluginContext } from '../plugin/plugin-context.ts';
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- We need to import `SettingEx` to use it in the tsdocs.
import type { SettingEx } from '../setting-ex.ts';

import { CssClass } from '../css-class.ts';
import { t } from '../i18n/i18n.ts';
import { addPluginCssClasses } from '../plugin/plugin-context.ts';

/**
 * Copies a value, telling the user how it went.
 */
export type CopyableValueCopyHandler = (value: string) => unknown;

/**
 * A component that shows a read-only value the user may want to copy: the whole value, wrapped onto as many lines as
 * it needs in the width it is given, in a monospace, selectable block styled as inline code, with a copy button beside it.
 *
 * Use it instead of a read-only text box, which cuts a long value off and never shows whether it fits.
 *
 * Clicking the value selects all of it, so it can still be copied by hand when the clipboard refuses a write.
 *
 * The copy button writes the value to the clipboard, and selects the value when the clipboard refuses. Pass
 * {@link CopyableValueComponent.onCopy} to copy it your own way, for example to show a notice.
 *
 * You can add this component using {@link SettingEx.addCopyableValue}, or construct it on any container element, such
 * as a modal's content: it takes the whole width of its container.
 *
 * In order to add the styles for the component, use {@link initPluginContext} in your plugin's `onload()` function.
 *
 * Alternatively, you can copy styles from {@link https://unpkg.com/@mnaoumov/obsidian-lib/dist/styles.css}.
 */
export class CopyableValueComponent extends ValueComponent<string> {
  /**
   * The button that copies the value.
   */
  public readonly copyButton: ExtraButtonComponent;

  /**
   * The element that shows the value.
   */
  public readonly valueEl: HTMLElement;

  private copyHandler: CopyableValueCopyHandler | null = null;
  private value = '';

  /**
   * Creates a new copyable value component.
   *
   * @param containerEl - The container element.
   */
  public constructor(containerEl: HTMLElement) {
    super();
    addPluginCssClasses(containerEl, CssClass.CopyableValueComponent);
    this.valueEl = containerEl.createDiv({ cls: CssClass.CopyableValueText });
    this.valueEl.addEventListener('click', this.onValueClick.bind(this));
    this.copyButton = new ExtraButtonComponent(containerEl)
      .setIcon('copy')
      .setTooltip(t(($) => $.obsidianLib.copyableValue.copy))
      .onClick(() => {
        invokeAsyncSafely(() => this.copy());
      });
  }

  /**
   * Copies the value: through the handler given to {@link CopyableValueComponent.onCopy}, or else to the clipboard,
   * selecting the value when the clipboard refuses the write.
   *
   * @returns A {@link Promise} that resolves when the copy is done.
   */
  public async copy(): Promise<void> {
    if (this.copyHandler) {
      await this.copyHandler(this.value);
      return;
    }

    try {
      await this.valueEl.win.navigator.clipboard.writeText(this.value);
    } catch (error) {
      console.error('Could not copy the value to the clipboard', error);
      this.selectValue();
    }
  }

  /**
   * Gets the value.
   *
   * @returns The value.
   */
  public override getValue(): string {
    return this.value;
  }

  /**
   * Sets how the copy button copies the value, in place of the plain clipboard write.
   *
   * @param handler - Copies the value, telling the user how it went.
   * @returns The component.
   */
  public onCopy(handler: CopyableValueCopyHandler): this {
    this.copyHandler = handler;
    return this;
  }

  /**
   * Selects the whole value, so the user can copy it by hand.
   */
  public selectValue(): void {
    const selection = this.valueEl.win.getSelection();
    if (!selection) {
      return;
    }
    const range = this.valueEl.doc.createRange();
    range.selectNodeContents(this.valueEl);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  /**
   * Sets the disabled state of the component: a disabled component does not copy.
   *
   * @param isDisabled - The disabled state.
   * @returns The component.
   */
  public override setDisabled(isDisabled: boolean): this {
    super.setDisabled(isDisabled);
    this.copyButton.setDisabled(isDisabled);
    return this;
  }

  /**
   * Sets the value.
   *
   * @param value - The value.
   * @returns The component.
   */
  public override setValue(value: string): this {
    this.value = value;
    this.valueEl.setText(value);
    return this;
  }

  private onValueClick(): void {
    const selection = this.valueEl.win.getSelection();
    if (selection && !selection.isCollapsed && this.valueEl.contains(selection.anchorNode)) {
      return;
    }
    this.selectValue();
  }
}
