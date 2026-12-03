// @vitest-environment jsdom

import {
  describe,
  expect,
  it
} from 'vitest';

import {
  isInSettingRow,
  setSettingRowErrorMessage,
  SETTING_ITEM_ERROR_CSS_CLASS,
  SETTING_ITEM_INVALID_CSS_CLASS
} from './setting-error-message.ts';

interface Row {
  readonly controlEl: HTMLElement;
  readonly inputEl: HTMLInputElement;
  readonly settingEl: HTMLElement;
}

function createRow(): Row {
  const settingEl = createDiv('setting-item');
  settingEl.createDiv('setting-item-info');
  const controlEl = settingEl.createDiv('setting-item-control');
  const inputEl = controlEl.createEl('input');
  return { controlEl, inputEl, settingEl };
}

function getErrorEls(controlEl: HTMLElement): HTMLElement[] {
  return [...controlEl.querySelectorAll<HTMLElement>(`.${SETTING_ITEM_ERROR_CSS_CLASS}`)];
}

describe('setSettingRowErrorMessage', () => {
  it('should show the message under the control and mark the row invalid', () => {
    const { controlEl, inputEl, settingEl } = createRow();

    setSettingRowErrorMessage(inputEl, 'Bad value');

    const errorEls = getErrorEls(controlEl);
    expect(errorEls).toHaveLength(1);
    expect(errorEls[0]?.parentElement).toBe(controlEl);
    expect(errorEls[0]?.textContent).toBe('Bad value');
    expect(errorEls[0]?.style.display).not.toBe('none');
    expect(settingEl.hasClass(SETTING_ITEM_INVALID_CSS_CLASS)).toBe(true);
  });

  it('should reuse the error element on a second message', () => {
    const { controlEl, inputEl } = createRow();

    setSettingRowErrorMessage(inputEl, 'First');
    setSettingRowErrorMessage(inputEl, 'Second');

    const errorEls = getErrorEls(controlEl);
    expect(errorEls).toHaveLength(1);
    expect(errorEls[0]?.textContent).toBe('Second');
  });

  it('should reuse an error element core already created', () => {
    const { controlEl, inputEl } = createRow();
    const coreErrorEl = controlEl.createDiv(SETTING_ITEM_ERROR_CSS_CLASS);

    setSettingRowErrorMessage(inputEl, 'Bad value');

    expect(getErrorEls(controlEl)).toEqual([coreErrorEl]);
    expect(coreErrorEl.textContent).toBe('Bad value');
  });

  it.each([null, ''])('should hide the message and clear the row on %j', (message) => {
    const { controlEl, inputEl, settingEl } = createRow();
    setSettingRowErrorMessage(inputEl, 'Bad value');

    setSettingRowErrorMessage(inputEl, message);

    const errorEls = getErrorEls(controlEl);
    expect(errorEls).toHaveLength(1);
    expect(errorEls[0]?.textContent).toBe('');
    expect(errorEls[0]?.style.display).toBe('none');
    expect(settingEl.hasClass(SETTING_ITEM_INVALID_CSS_CLASS)).toBe(false);
  });

  it('should keep the message of one control when another control of the row is cleared', () => {
    const { controlEl, inputEl, settingEl } = createRow();
    const otherInputEl = controlEl.createEl('input');
    setSettingRowErrorMessage(inputEl, 'Bad value');

    setSettingRowErrorMessage(otherInputEl, null);

    expect(getErrorEls(controlEl)[0]?.textContent).toBe('Bad value');
    expect(settingEl.hasClass(SETTING_ITEM_INVALID_CSS_CLASS)).toBe(true);
  });

  it('should forget the message of a control removed from the row', () => {
    const { controlEl, inputEl, settingEl } = createRow();
    const otherInputEl = controlEl.createEl('input');
    setSettingRowErrorMessage(inputEl, 'Bad value');
    inputEl.remove();

    setSettingRowErrorMessage(otherInputEl, null);

    expect(getErrorEls(controlEl)[0]?.textContent).toBe('');
    expect(settingEl.hasClass(SETTING_ITEM_INVALID_CSS_CLASS)).toBe(false);
  });

  it('should clear a row that never showed a message without creating an element', () => {
    const { controlEl, inputEl, settingEl } = createRow();

    setSettingRowErrorMessage(inputEl, null);

    expect(getErrorEls(controlEl)).toHaveLength(0);
    expect(settingEl.hasClass(SETTING_ITEM_INVALID_CSS_CLASS)).toBe(false);
  });

  it('should do nothing for an element outside any setting row', () => {
    const containerEl = createDiv();
    const inputEl = containerEl.createEl('input');

    expect(isInSettingRow(inputEl)).toBe(false);
    setSettingRowErrorMessage(inputEl, 'Bad value');
    expect(containerEl.querySelector(`.${SETTING_ITEM_ERROR_CSS_CLASS}`)).toBeNull();
  });

  it('should recognize an element inside a setting row', () => {
    expect(isInSettingRow(createRow().inputEl)).toBe(true);
  });

  it('should do nothing for a row without a control element', () => {
    const settingEl = createDiv('setting-item');
    const inputEl = settingEl.createEl('input');

    expect(isInSettingRow(inputEl)).toBe(false);
    setSettingRowErrorMessage(inputEl, 'Bad value');
    expect(settingEl.hasClass(SETTING_ITEM_INVALID_CSS_CLASS)).toBe(false);
  });

  it('should not take an error element of a nested row', () => {
    const { controlEl, inputEl } = createRow();
    const nestedControlEl = controlEl.createDiv('setting-item').createDiv('setting-item-control');
    const nestedErrorEl = nestedControlEl.createDiv(SETTING_ITEM_ERROR_CSS_CLASS);

    setSettingRowErrorMessage(inputEl, 'Bad value');

    expect(nestedErrorEl.textContent).toBe('');
    expect(getErrorEls(controlEl)).toHaveLength(2);
  });
});
