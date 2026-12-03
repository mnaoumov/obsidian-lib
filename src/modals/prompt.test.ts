// @vitest-environment jsdom

import type { App as AppOriginal } from 'obsidian';
import type {
  ButtonComponent,
  ExtraButtonComponent,
  TextComponent
} from 'obsidian-test-mocks/obsidian';
import type { MockInstance } from 'vitest';

import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { waitForAllAsyncOperations } from '@mnaoumov/typescript-test-toolkit/async-operation-tracking';
import { mockImplementation } from '@mnaoumov/typescript-test-toolkit/mock-implementation';
import {
  ButtonComponent as ButtonComponentOriginal,
  ExtraButtonComponent as ExtraButtonComponentOriginal,
  TextComponent as TextComponentOriginal
} from 'obsidian';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { SpellcheckMode } from '../obsidian-settings.ts';
import {
  ModalCommandBuilder,
  ModalCommandsRenderMode
} from './modal-command-builder.ts';
import { prompt } from './prompt.ts';

let app: AppOriginal;

beforeEach(() => {
  app = App.createConfigured__().asOriginalType__();
});

vi.mock('@mnaoumov/typescript-lib/async', () => ({
  convertAsyncToSync: vi.fn(($function: () => unknown) => $function),
  invokeAsyncSafely: vi.fn(($function: () => unknown) => {
    $function();
  })
}));

vi.mock('../css-class.ts', () => ({
  CssClass: {
    CancelButton: 'cancel-button',
    IsActive: 'is-active',
    ModalCommand: 'modal-command',
    ModalCommandControl: 'modal-command-control',
    ModalCommandHotkey: 'modal-command-hotkey',
    ModalCommands: 'modal-commands',
    OkButton: 'ok-button',
    PromptInstruction: 'prompt-instruction',
    PromptInstructionCommand: 'prompt-instruction-command',
    PromptInstructions: 'prompt-instructions',
    PromptMaskedInput: 'prompt-masked-input',
    PromptModal: 'prompt-modal',
    TextBox: 'text-box',
    Untouched: 'untouched'
  }
}));

vi.mock('@mnaoumov/typescript-lib/function', () => ({
  noop: vi.fn()
}));

vi.mock('../i18n/i18n.ts', () => ({
  t: vi.fn((selector: unknown) => {
    if (typeof selector === 'function') {
      const proxy: unknown = new Proxy({}, { get: (): unknown => proxy });
      (selector as (root: unknown) => unknown)(proxy);
    }
    return 'mock-translation';
  })
}));

vi.mock('../plugin/plugin-context.ts', () => ({
  addPluginCssClasses: vi.fn()
}));

describe('prompt', () => {
  const buttonInstances: ButtonComponentOriginal[] = [];
  const extraButtonInstances: ExtraButtonComponentOriginal[] = [];
  const textInstances: TextComponentOriginal[] = [];
  let reportValiditySpy: MockInstance;

  // Installed once for the whole file: a per-test `vi.spyOn` would wrap the previous spy every time.
  // `vi.clearAllMocks()` below resets its recorded calls without uninstalling it.
  beforeAll(() => {
    reportValiditySpy = vi.spyOn(HTMLInputElement.prototype, 'reportValidity');
  });

  beforeEach(() => {
    vi.clearAllMocks();
    buttonInstances.length = 0;
    extraButtonInstances.length = 0;
    textInstances.length = 0;
    mockImplementation({
      $object: ButtonComponentOriginal.prototype,
      impl: function impl(this: ButtonComponentOriginal, originalImplementation, containerEl: HTMLElement): ButtonComponentOriginal {
        originalImplementation.call(this, containerEl);
        buttonInstances.push(this);
        return this;
      },
      method: 'constructor2__'
    });
    mockImplementation({
      $object: ExtraButtonComponentOriginal.prototype,
      impl: function impl(this: ExtraButtonComponentOriginal, originalImplementation, containerEl: HTMLElement): ExtraButtonComponentOriginal {
        originalImplementation.call(this, containerEl);
        extraButtonInstances.push(this);
        return this;
      },
      method: 'constructor2__'
    });
    mockImplementation({
      $object: TextComponentOriginal.prototype,
      impl: function impl(this: TextComponentOriginal, originalImplementation, containerEl: HTMLElement): TextComponentOriginal {
        originalImplementation.call(this, containerEl);
        textInstances.push(this);
        return this;
      },
      method: 'constructor4__'
    });
  });

  it('should resolve null when modal is closed without clicking OK', async () => {
    const result = await prompt({
      app
    });
    expect(result).toBeNull();
  });

  it('should resolve value when OK button is clicked', async () => {
    const resultPromise = prompt({
      app,
      defaultValue: 'hello'
    });
    queueMicrotask(() => {
      const okButton = buttonInstances[0];
      castTo<ButtonComponent>(okButton).simulateClick__();
    });
    const result = await resultPromise;
    expect(result).toBe('hello');
  });

  it('should resolve value when Enter key is pressed', async () => {
    const resultPromise = prompt({
      app,
      defaultValue: 'enter-value'
    });
    queueMicrotask(() => {
      const textComp = textInstances[0];
      castTo<TextComponent>(textComp).simulateEvent__('keydown', { key: 'Enter', preventDefault: vi.fn() });
    });
    const result = await resultPromise;
    expect(result).toBe('enter-value');
  });

  it('should close when Escape key is pressed', async () => {
    const resultPromise = prompt({
      app,
      defaultValue: 'escape-value'
    });
    queueMicrotask(() => {
      const textComp = textInstances[0];
      castTo<TextComponent>(textComp).simulateEvent__('keydown', { key: 'Escape', preventDefault: vi.fn() });
    });
    const result = await resultPromise;
    expect(result).toBeNull();
  });

  it('should ignore non-Enter non-Escape keys', async () => {
    const resultPromise = prompt({
      app,
      defaultValue: 'other-key'
    });
    queueMicrotask(() => {
      const textComp = textInstances[0];
      castTo<TextComponent>(textComp).simulateEvent__('keydown', { key: 'a', preventDefault: vi.fn() });
    });
    const result = await resultPromise;
    expect(result).toBeNull();
  });

  it('should not submit when input is invalid', async () => {
    const resultPromise = prompt({
      app,
      defaultValue: 'invalid'
    });
    queueMicrotask(() => {
      const textComp = ensureNonNullable(textInstances[0]);
      // Make checkValidity return false
      textComp.inputEl.checkValidity = (): boolean => false;
      const okButton = ensureNonNullable(buttonInstances[0]);
      castTo<ButtonComponent>(okButton).simulateClick__();
    });
    const result = await resultPromise;
    // Since checkValidity is false, handleOk returns early - isOkClicked stays false
    // Modal auto-closes via setTimeout, resolving null
    expect(result).toBeNull();
  });

  it('should accept default value and placeholder', async () => {
    const result = await prompt({
      app,
      defaultValue: 'test value',
      placeholder: 'Enter text...',
      title: 'Input'
    });
    expect(result).toBeNull();
  });

  it('should accept custom button texts', async () => {
    const result = await prompt({
      app,
      cancelButtonText: 'Dismiss',
      okButtonText: 'Submit'
    });
    expect(result).toBeNull();
  });

  it('should update value when onChange callback fires and resolve the new value', async () => {
    const resultPromise = prompt({
      app,
      defaultValue: 'initial'
    });
    queueMicrotask(() => {
      const textComp = textInstances[0];
      const textComponent = castTo<TextComponent>(textComp);
      // As in Obsidian, `setValue` alone fires no change handler: the user's typing is the `input` event.
      textComponent.setValue('updated');
      textComponent.inputEl.dispatchEvent(new Event('input'));
      const okButton = buttonInstances[0];
      castTo<ButtonComponent>(okButton).simulateClick__();
    });
    const result = await resultPromise;
    expect(result).toBe('updated');
  });

  it('should accept a value validator', async () => {
    const validator = vi.fn(() => undefined);
    const result = await prompt({
      app,
      valueValidator: validator
    });
    expect(result).toBeNull();
  });

  it('should not report validity on open', async () => {
    const result = await prompt({
      app,
      valueValidator: (value) => value === '' ? 'Value cannot be empty' : undefined
    });
    expect(result).toBeNull();
    expect(reportValiditySpy).not.toHaveBeenCalled();
  });

  it('should show the validation message under the input once the value is edited, without a popup', async () => {
    let messageOnOpen = null as null | string;
    let messageEl = null as Element | null;
    const resultPromise = prompt({
      app,
      valueValidator: (value) => value === '' ? 'Value cannot be empty' : undefined
    });
    queueMicrotask(() => {
      const textComp = ensureNonNullable(textInstances[0]);
      messageEl = textComp.inputEl.nextElementSibling;
      messageOnOpen = messageEl?.textContent ?? null;
      castTo<TextComponent>(textComp).simulateEvent__('input');
    });
    const result = await resultPromise;
    await waitForAllAsyncOperations();
    expect(result).toBeNull();
    expect(messageOnOpen).toBe('');
    expect(ensureNonNullable(messageEl).textContent).toBe('Value cannot be empty');
    expect(reportValiditySpy).not.toHaveBeenCalled();
  });

  it('should clear the validation message once the value is valid', async () => {
    let messageEl = null as Element | null;
    const resultPromise = prompt({
      app,
      valueValidator: (value) => value === '' ? 'Value cannot be empty' : undefined
    });
    queueMicrotask(() => {
      const textComp = castTo<TextComponent>(ensureNonNullable(textInstances[0]));
      messageEl = textComp.inputEl.nextElementSibling;
      textComp.simulateEvent__('input');
      textComp.setValue('valid');
      textComp.simulateEvent__('input');
    });
    await resultPromise;
    await waitForAllAsyncOperations();
    expect(ensureNonNullable(messageEl).textContent).toBe('');
  });

  it('should not report validity when the input is focused before it is edited', async () => {
    const resultPromise = prompt({
      app,
      valueValidator: (value) => value === '' ? 'Value cannot be empty' : undefined
    });
    queueMicrotask(() => {
      const textComp = ensureNonNullable(textInstances[0]);
      castTo<TextComponent>(textComp).simulateEvent__('focus');
    });
    const result = await resultPromise;
    expect(result).toBeNull();
    expect(reportValiditySpy).not.toHaveBeenCalled();
  });

  it('should keep the validation message when the input is focused after it is edited', async () => {
    let messageEl = null as Element | null;
    const resultPromise = prompt({
      app,
      valueValidator: (value) => value === '' ? 'Value cannot be empty' : undefined
    });
    queueMicrotask(() => {
      const textComp = ensureNonNullable(textInstances[0]);
      messageEl = textComp.inputEl.nextElementSibling;
      castTo<TextComponent>(textComp).simulateEvent__('input');
      castTo<TextComponent>(textComp).simulateEvent__('focus');
    });
    const result = await resultPromise;
    await waitForAllAsyncOperations();
    expect(result).toBeNull();
    expect(ensureNonNullable(messageEl).textContent).toBe('Value cannot be empty');
    expect(reportValiditySpy).not.toHaveBeenCalled();
  });

  it('should mark the input as untouched on open', async () => {
    let hasUntouchedClassOnOpen = null as boolean | null;
    const resultPromise = prompt({
      app,
      valueValidator: (value) => value === '' ? 'Value cannot be empty' : undefined
    });
    queueMicrotask(() => {
      const textComp = ensureNonNullable(textInstances[0]);
      hasUntouchedClassOnOpen = textComp.inputEl.classList.contains('untouched');
    });
    const result = await resultPromise;
    expect(result).toBeNull();
    expect(hasUntouchedClassOnOpen).toBe(true);
  });

  it('should stop marking the input as untouched once the value is edited', async () => {
    let hasUntouchedClassAfterInput = null as boolean | null;
    const resultPromise = prompt({
      app,
      valueValidator: (value) => value === '' ? 'Value cannot be empty' : undefined
    });
    queueMicrotask(() => {
      const textComp = ensureNonNullable(textInstances[0]);
      castTo<TextComponent>(textComp).simulateEvent__('input');
      hasUntouchedClassAfterInput = textComp.inputEl.classList.contains('untouched');
    });
    const result = await resultPromise;
    expect(result).toBeNull();
    expect(hasUntouchedClassAfterInput).toBe(false);
  });

  it('should stop marking the input as untouched when OK is clicked with an invalid value', async () => {
    let hasUntouchedClassAfterOk = null as boolean | null;
    const resultPromise = prompt({
      app,
      valueValidator: (value) => value === '' ? 'Value cannot be empty' : undefined
    });
    queueMicrotask(() => {
      const okButton = ensureNonNullable(buttonInstances[0]);
      castTo<ButtonComponent>(okButton).simulateClick__();
      const textComp = ensureNonNullable(textInstances[0]);
      hasUntouchedClassAfterOk = textComp.inputEl.classList.contains('untouched');
    });
    const result = await resultPromise;
    expect(result).toBeNull();
    expect(hasUntouchedClassAfterOk).toBe(false);
  });

  it('should enable spellcheck on the input when the vault setting is enabled', async () => {
    app.vault.setConfig('spellcheck', true);
    let spellcheckAttribute = null as null | string;
    const resultPromise = prompt({
      app
    });
    queueMicrotask(() => {
      const textComp = ensureNonNullable(textInstances[0]);
      spellcheckAttribute = textComp.inputEl.getAttribute('spellcheck');
    });
    const result = await resultPromise;
    expect(result).toBeNull();
    expect(spellcheckAttribute).toBe('true');
  });

  it('should disable spellcheck on the input when the vault setting is disabled', async () => {
    app.vault.setConfig('spellcheck', false);
    let spellcheckAttribute = null as null | string;
    const resultPromise = prompt({
      app
    });
    queueMicrotask(() => {
      const textComp = ensureNonNullable(textInstances[0]);
      spellcheckAttribute = textComp.inputEl.getAttribute('spellcheck');
    });
    const result = await resultPromise;
    expect(result).toBeNull();
    expect(spellcheckAttribute).toBe('false');
  });

  it('should disable spellcheck when the Off mode is passed, whatever the vault setting says', async () => {
    app.vault.setConfig('spellcheck', true);
    let spellcheckAttribute = null as null | string;
    const resultPromise = prompt({
      app,
      spellcheckMode: SpellcheckMode.Off
    });
    queueMicrotask(() => {
      const textComp = ensureNonNullable(textInstances[0]);
      spellcheckAttribute = textComp.inputEl.getAttribute('spellcheck');
    });
    const result = await resultPromise;
    expect(result).toBeNull();
    expect(spellcheckAttribute).toBe('false');
  });

  it('should enable spellcheck when the AlwaysOn mode is passed, whatever the vault setting says', async () => {
    app.vault.setConfig('spellcheck', false);
    let spellcheckAttribute = null as null | string;
    const resultPromise = prompt({
      app,
      spellcheckMode: SpellcheckMode.AlwaysOn
    });
    queueMicrotask(() => {
      const textComp = ensureNonNullable(textInstances[0]);
      spellcheckAttribute = textComp.inputEl.getAttribute('spellcheck');
    });
    const result = await resultPromise;
    expect(result).toBeNull();
    expect(spellcheckAttribute).toBe('true');
  });

  it('should follow the vault setting when the FollowObsidianSetting mode is passed explicitly', async () => {
    app.vault.setConfig('spellcheck', true);
    let spellcheckAttribute = null as null | string;
    const resultPromise = prompt({
      app,
      spellcheckMode: SpellcheckMode.FollowObsidianSetting
    });
    queueMicrotask(() => {
      const textComp = ensureNonNullable(textInstances[0]);
      spellcheckAttribute = textComp.inputEl.getAttribute('spellcheck');
    });
    const result = await resultPromise;
    expect(result).toBeNull();
    expect(spellcheckAttribute).toBe('true');
  });

  it('should render a plain text input without a toggle when the input is not masked', async () => {
    let inputType = '';
    const resultPromise = prompt({
      app
    });
    queueMicrotask(() => {
      const textComp = ensureNonNullable(textInstances[0]);
      inputType = textComp.inputEl.type;
    });
    const result = await resultPromise;
    expect(result).toBeNull();
    expect(inputType).toBe('text');
    expect(extraButtonInstances).toHaveLength(0);
  });

  it('should mask the input, turn autocomplete and spellcheck off, and resolve the typed value', async () => {
    app.vault.setConfig('spellcheck', true);
    let inputType = '';
    let autocomplete = '';
    let spellcheckAttribute = null as null | string;
    let isInRow = false;
    const resultPromise = prompt({
      app,
      defaultValue: 'secret',
      isMasked: true,
      spellcheckMode: SpellcheckMode.AlwaysOn
    });
    queueMicrotask(() => {
      const textComp = ensureNonNullable(textInstances[0]);
      inputType = textComp.inputEl.type;
      autocomplete = textComp.inputEl.autocomplete;
      spellcheckAttribute = textComp.inputEl.getAttribute('spellcheck');
      isInRow = textComp.inputEl.parentElement?.hasClass('prompt-masked-input') ?? false;
      castTo<ButtonComponent>(ensureNonNullable(buttonInstances[0])).simulateClick__();
    });
    const result = await resultPromise;
    expect(result).toBe('secret');
    expect(inputType).toBe('password');
    expect(autocomplete).toBe('off');
    expect(spellcheckAttribute).toBe('false');
    expect(isInRow).toBe(true);
    expect(extraButtonInstances).toHaveLength(1);
  });

  it('should show and hide a masked value with the toggle', async () => {
    const inputTypes: string[] = [];
    const resultPromise = prompt({
      app,
      isMasked: true
    });
    queueMicrotask(() => {
      const textComp = ensureNonNullable(textInstances[0]);
      const toggleButton = castTo<ExtraButtonComponent>(ensureNonNullable(extraButtonInstances[0]));
      inputTypes.push(textComp.inputEl.type);
      toggleButton.simulateClick__();
      inputTypes.push(textComp.inputEl.type);
      toggleButton.simulateClick__();
      inputTypes.push(textComp.inputEl.type);
    });
    const result = await resultPromise;
    expect(result).toBeNull();
    expect(inputTypes).toEqual(['password', 'text', 'password']);
  });

  it('should report validity and not submit when OK is clicked with an invalid value', async () => {
    const resultPromise = prompt({
      app,
      valueValidator: (value) => value === '' ? 'Value cannot be empty' : undefined
    });
    queueMicrotask(() => {
      const okButton = ensureNonNullable(buttonInstances[0]);
      castTo<ButtonComponent>(okButton).simulateClick__();
    });
    const result = await resultPromise;
    expect(result).toBeNull();
    expect(reportValiditySpy).toHaveBeenCalled();
  });

  it('should show the validation message under the input when OK is refused', async () => {
    let messageEl = null as Element | null;
    const resultPromise = prompt({
      app,
      valueValidator: (value) => value === '' ? 'Value cannot be empty' : undefined
    });
    queueMicrotask(() => {
      const textComp = ensureNonNullable(textInstances[0]);
      messageEl = textComp.inputEl.nextElementSibling;
      textComp.inputEl.setCustomValidity('Value cannot be empty');
      castTo<ButtonComponent>(ensureNonNullable(buttonInstances[0])).simulateClick__();
    });
    await resultPromise;
    expect(ensureNonNullable(messageEl).textContent).toBe('Value cannot be empty');
  });

  describe('commandBuilder', () => {
    it('should render a supplied command builder into an instruction bar of its own', async () => {
      let checkboxEl = null as HTMLInputElement | null;
      const commandBuilder = new ModalCommandBuilder().addCheckbox({
        key: '1',
        modifiers: ['Alt'],
        onChange: vi.fn(),
        onInit: (element) => {
          checkboxEl = element;
        },
        purpose: 'Keep the old title as an alias'
      });

      const result = await prompt({ app, commandBuilder });
      expect(result).toBeNull();
      // A `PromptModal` has no `instructionsEl`, so the strip has to be one the builder created itself.
      expect(ensureNonNullable(checkboxEl).closest('.prompt-instructions')).toBeTruthy();
    });

    it('should let a rendered checkbox report its change', async () => {
      const onChange = vi.fn();
      let checkboxEl = null as HTMLInputElement | null;
      const commandBuilder = new ModalCommandBuilder().addCheckbox({
        key: '1',
        onChange,
        onInit: (element) => {
          checkboxEl = element;
        },
        purpose: 'Update the first header'
      });

      const resultPromise = prompt({ app, commandBuilder });
      queueMicrotask(() => {
        const element = ensureNonNullable(checkboxEl);
        element.checked = true;
        element.dispatchEvent(new Event('change'));
      });
      const result = await resultPromise;
      expect(result).toBeNull();
      expect(onChange).toHaveBeenCalledWith(true);
    });

    it('should honour the requested render mode', async () => {
      let checkboxEl = null as HTMLInputElement | null;
      const commandBuilder = new ModalCommandBuilder().addCheckbox({
        key: '1',
        onChange: vi.fn(),
        onInit: (element) => {
          checkboxEl = element;
        },
        purpose: 'All files'
      });

      const result = await prompt({
        app,
        commandBuilder,
        commandsRenderMode: ModalCommandsRenderMode.Buttons
      });
      expect(result).toBeNull();
      // In `Buttons` mode the checkbox backs a button rather than being appended itself.
      expect(ensureNonNullable(checkboxEl).isConnected).toBe(false);
    });
  });
});
