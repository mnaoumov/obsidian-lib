// @vitest-environment jsdom

import { noopAsync } from '@mnaoumov/typescript-lib/function';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { CopyableValueComponent } from './copyable-value-component.ts';

const LONG_VALUE = 'example-plugin/AVAILABLE_PLUGIN_VIEW_TYPE_THAT_DOES_NOT_FIT_A_TEXT_BOX';

describe('CopyableValueComponent', () => {
  let containerEl: HTMLElement;
  let component: CopyableValueComponent;
  let writeText: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    containerEl = document.body.createDiv();
    writeText = vi.fn(async () => {
      await noopAsync();
    });
    Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText } });
    component = new CopyableValueComponent(containerEl).setValue(LONG_VALUE);
  });

  afterEach(() => {
    containerEl.remove();
  });

  it('should show the whole value as text, not in a text box', () => {
    expect(component.valueEl.textContent).toBe(LONG_VALUE);
    expect(component.getValue()).toBe(LONG_VALUE);
    expect(containerEl.querySelector('input')).toBeNull();
    expect(containerEl.hasClass('copyable-value-component')).toBe(true);
    expect(component.valueEl.hasClass('copyable-value-text')).toBe(true);
  });

  it('should copy the value to the clipboard', async () => {
    await component.copy();
    expect(writeText).toHaveBeenCalledWith(LONG_VALUE);
  });

  it('should copy from the copy button', async () => {
    component.copyButton.extraSettingsEl.click();
    await vi.waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(LONG_VALUE);
    });
  });

  it('should select the value when the clipboard refuses the write', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    writeText.mockRejectedValue(new Error('denied'));
    await component.copy();
    expect(window.getSelection()?.toString()).toBe(LONG_VALUE);
  });

  it('should copy through the given handler in place of the clipboard', async () => {
    const handler = vi.fn();
    component.onCopy(handler);
    await component.copy();
    expect(handler).toHaveBeenCalledWith(LONG_VALUE);
    expect(writeText).not.toHaveBeenCalled();
  });

  it('should select the whole value on click', () => {
    window.getSelection()?.removeAllRanges();
    component.valueEl.click();
    expect(window.getSelection()?.toString()).toBe(LONG_VALUE);
  });

  it('should keep a partial selection the user made inside the value', () => {
    const textNode = component.valueEl.firstChild;
    expect(textNode).not.toBeNull();
    const range = document.createRange();
    range.setStart(textNode as Node, 0);
    range.setEnd(textNode as Node, 4);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    component.valueEl.click();
    expect(selection?.toString()).toBe('exam');
  });

  it('should do nothing on click when the window has no selection', () => {
    vi.spyOn(window, 'getSelection').mockReturnValue(null);
    expect(() => {
      component.valueEl.click();
    }).not.toThrow();
  });

  it('should disable the copy button', () => {
    component.setDisabled(true);
    expect(component.disabled).toBe(true);
    expect(component.copyButton.disabled).toBe(true);
  });
});
