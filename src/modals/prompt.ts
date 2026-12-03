/**
 * @file
 *
 * Utility for displaying a prompt modal in Obsidian.
 *
 * This module exports a function to display a modal that prompts the user for input. The modal includes "OK" and "Cancel" buttons.
 */

import type { MaybeReturn } from '@mnaoumov/typescript-lib/type';
import type { Promisable } from 'type-fest';

import {
  convertAsyncToSync,
  invokeAsyncSafely
} from '@mnaoumov/typescript-lib/async';
import { noop } from '@mnaoumov/typescript-lib/function';
import { normalizeOptionalProperties } from '@mnaoumov/typescript-lib/object-utils';
import {
  ButtonComponent,
  ExtraButtonComponent,
  TextComponent
} from 'obsidian';

import type {
  ModalCommandBuilder,
  ModalCommandBuilderBuildOptions,
  ModalCommandsRenderMode
} from './modal-command-builder.ts';
import type {
  ModalBaseConstructorParams,
  ModalParamsBase
} from './modal.ts';

import { CssClass } from '../css-class.ts';
import { applySpellcheckMode } from '../html-element.ts';
import { t } from '../i18n/i18n.ts';
import { SpellcheckMode } from '../obsidian-settings.ts';
import { addPluginCssClasses } from '../plugin/plugin-context.ts';
import {
  ModalBase,
  showModal
} from './modal.ts';

/**
 * Options for {@link prompt}.
 */
export interface PromptParams extends ModalParamsBase {
  /**
   * A text for the "Cancel" button.
   */
  readonly cancelButtonText?: string;

  /**
   * Extra controls — checkboxes, dropdowns and keyboard shortcuts — rendered as a strip along the bottom
   * of the modal, so a caller gets a text input plus options with no bespoke modal of its own.
   *
   * Hand it a configured {@link ModalCommandBuilder}; the modal builds it. The strip is rendered after
   * the buttons, so it sits along the bottom edge where a `SuggestModal`'s instruction bar sits.
   */
  readonly commandBuilder?: ModalCommandBuilder;

  /**
   * The way {@link PromptParams.commandBuilder}'s controls are rendered.
   *
   * @default `ModalCommandsRenderMode.Instructions`
   */
  readonly commandsRenderMode?: ModalCommandsRenderMode;

  /**
   * A default value to pre-fill the input field.
   *
   * @default `''`
   */
  readonly defaultValue?: string;

  /**
   * Whether the input masks what is typed, for a password, an API key or another secret.
   *
   * A masked input is a `password` input with autocomplete turned off and spell-checking always off
   * ({@link PromptParams.spellcheckMode} is ignored), so the value is never sent to a spell-checking
   * service. A toggle button beside it shows and hides the value, so the user can check what was typed.
   *
   * @default `false`
   */
  readonly isMasked?: boolean;

  /**
   * A text for the "OK" button.
   */
  readonly okButtonText?: string;

  /**
   * A placeholder text for the input field.
   *
   * @default `''`
   */
  readonly placeholder?: string;

  /**
   * The mode deciding whether the input is spell-checked.
   *
   * The default is what this modal has always done, so passing nothing changes nothing: the input follows
   * `Editor > Spellcheck`, like Obsidian's own name-entry surfaces. Pass {@link SpellcheckMode.Off} for a
   * box that is really a search field, or {@link SpellcheckMode.AlwaysOn} to spell-check it whatever the
   * vault setting says.
   *
   * @default `SpellcheckMode.FollowObsidianSetting`
   */
  readonly spellcheckMode?: SpellcheckMode;

  /**
   * A title of the modal.
   *
   * @default `''`
   */
  readonly title?: DocumentFragment | string;

  /**
   * A function to validate the input value.
   *
   * @param value - The input value to validate.
   * @returns an error message if the value is invalid, or `null` if the value is valid.
   */
  readonly valueValidator?: (value: string) => Promisable<MaybeReturn<null | string>>;
}

type PromptModalConstructorParams = ModalBaseConstructorParams<null | string> & PromptParams;

/**
 * Displays a prompt modal in Obsidian to get user input.
 *
 * @param params - The parameters for the prompt modal.
 * @returns A {@link Promise} that resolves with the user input or `null` if the prompt was cancelled.
 */
export async function prompt(params: PromptParams): Promise<null | string> {
  return await showModal<null | string>((promiseResolve) =>
    new PromptModal({
      ...params,
      promiseResolve
    })
  );
}

class PromptModal extends ModalBase<null | string> {
  private readonly cancelButtonText: string;
  private readonly commandBuilder: ModalCommandBuilder | null;
  private readonly commandsRenderMode: ModalCommandsRenderMode | undefined;
  private readonly isMasked: boolean;
  private isOkClicked = false;
  private isTouched = false;
  private readonly okButtonText: string;
  private readonly placeholder: string;
  private readonly spellcheckMode: SpellcheckMode;
  private readonly title: DocumentFragment | string;
  private validationMessageEl: HTMLElement | null = null;
  private value: string;
  private readonly valueValidator: (value: string) => Promisable<MaybeReturn<null | string>>;

  public constructor(params: PromptModalConstructorParams) {
    super(params);
    this.addCssClasses(CssClass.PromptModal);
    this.cancelButtonText = params.cancelButtonText ?? t(($) => $.obsidianLib.buttons.cancel);
    this.commandBuilder = params.commandBuilder ?? null;
    this.commandsRenderMode = params.commandsRenderMode;
    this.isMasked = params.isMasked ?? false;
    this.okButtonText = params.okButtonText ?? t(($) => $.obsidianLib.buttons.ok);
    this.placeholder = params.placeholder ?? '';
    this.spellcheckMode = params.spellcheckMode ?? SpellcheckMode.FollowObsidianSetting;
    this.title = params.title ?? '';
    this.valueValidator = params.valueValidator ?? noop;
    this.value = params.defaultValue ?? '';
  }

  public override onClose(): void {
    this.promiseResolve(this.isOkClicked ? this.value : null);
  }

  public override onOpen(): void {
    this.titleEl.setText(this.title);
    const inputContainerEl = this.isMasked ? this.contentEl.createDiv(CssClass.PromptMaskedInput) : this.contentEl;
    const textComponent = new TextComponent(inputContainerEl);
    const inputEl = textComponent.inputEl;
    if (this.isMasked) {
      // `AbstractTextComponent` already forces `spellcheck="false"`, which is what a secret needs, so no mode is applied.
      this.initMaskedInput(inputContainerEl, inputEl);
    } else {
      // `AbstractTextComponent` forces `spellcheck="false"` on every text component, so the mode has to be applied here.
      // Obsidian's own file explorer reads the same config when it starts an inline rename.
      applySpellcheckMode({
        app: this.app,
        element: inputEl,
        spellcheckMode: this.spellcheckMode
      });
    }

    // A persistent line under the input, like core's `.form-field-error`: the browser's `reportValidity` bubble fades
    // after a few seconds, so it is kept for a refused OK only.
    const validationMessageEl = this.contentEl.createDiv();
    addPluginCssClasses(validationMessageEl, CssClass.PromptValidationMessage);
    this.validationMessageEl = validationMessageEl;

    const validate = async (shouldShowMessage: boolean): Promise<void> => {
      const errorMessage = await this.valueValidator(inputEl.value) as null | string | undefined;
      inputEl.setCustomValidity(errorMessage ?? '');
      validationMessageEl.setText(shouldShowMessage ? inputEl.validationMessage : '');
    };

    const handleInput = async (): Promise<void> => {
      this.markTouched(inputEl);
      await validate(true);
    };

    const handleFocus = async (): Promise<void> => {
      await validate(this.isTouched);
    };

    textComponent.setValue(this.value);
    textComponent.inputEl.select();
    textComponent.setPlaceholder(this.placeholder);
    inputEl.addClass(CssClass.TextBox);
    // The modal opens invalid by design (see below), so the invalid styling is deferred until touched.
    inputEl.addClass(CssClass.Untouched);
    textComponent.onChange((newValue) => {
      this.value = newValue;
    });
    inputEl.addEventListener('keydown', ($event: KeyboardEvent) => {
      if ($event.key === 'Enter') {
        this.handleOk($event, textComponent);
      } else if ($event.key === 'Escape') {
        this.close();
      }
    });
    inputEl.addEventListener('input', convertAsyncToSync(handleInput));
    inputEl.addEventListener('focus', convertAsyncToSync(handleFocus));
    // The modal must start out invalid so OK refuses, but the validity is not reported until the user types or submits.
    invokeAsyncSafely(() => validate(false));
    const okButton = new ButtonComponent(this.contentEl);
    okButton.setButtonText(this.okButtonText);
    okButton.setCta();
    okButton.onClick(($event) => {
      this.handleOk($event, textComponent);
    });
    okButton.setClass(CssClass.OkButton);
    const cancelButton = new ButtonComponent(this.contentEl);
    cancelButton.setButtonText(this.cancelButtonText);
    cancelButton.onClick(this.close.bind(this));
    cancelButton.setClass(CssClass.CancelButton);

    // Built last so the strip lands along the modal's bottom edge, where a `SuggestModal`'s instruction
    // bar sits.
    this.commandBuilder?.build(this, normalizeOptionalProperties<ModalCommandBuilderBuildOptions>({ renderMode: this.commandsRenderMode }));
  }

  private handleOk($event: Event, textComponent: TextComponent): void {
    $event.preventDefault();
    if (!textComponent.inputEl.checkValidity()) {
      this.markTouched(textComponent.inputEl);
      this.validationMessageEl?.setText(textComponent.inputEl.validationMessage);
      textComponent.inputEl.reportValidity();
      return;
    }

    this.isOkClicked = true;
    this.close();
  }

  private initMaskedInput(containerEl: HTMLElement, inputEl: HTMLInputElement): void {
    inputEl.type = 'password';
    inputEl.autocomplete = 'off';
    const toggleButton = new ExtraButtonComponent(containerEl);
    this.updateMaskToggleButton(toggleButton, inputEl);
    toggleButton.onClick(() => {
      inputEl.type = inputEl.type === 'password' ? 'text' : 'password';
      this.updateMaskToggleButton(toggleButton, inputEl);
      inputEl.focus();
    });
  }

  private markTouched(inputEl: HTMLInputElement): void {
    this.isTouched = true;
    inputEl.removeClass(CssClass.Untouched);
  }

  private updateMaskToggleButton(toggleButton: ExtraButtonComponent, inputEl: HTMLInputElement): void {
    const isHidden = inputEl.type === 'password';
    toggleButton.setIcon(isHidden ? 'eye' : 'eye-off');
    toggleButton.setTooltip(isHidden ? t(($) => $.obsidianLib.prompt.showValue) : t(($) => $.obsidianLib.prompt.hideValue));
  }
}
