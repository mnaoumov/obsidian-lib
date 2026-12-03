/**
 * @file
 *
 * Persistent validation messages under a setting row, for code that holds a control but not its `Setting`.
 *
 * Code that holds the `Setting` calls Obsidian's own `Setting.setErrorMessage(message)` (`@since 1.13.0`). Read from
 * Obsidian `1.15.1`, that method creates one `div.setting-item-error` inside the row's `controlEl` on first use, sets its
 * text and shows it, and adds `is-invalid` to `settingEl`; an empty message hides that element and removes the class.
 * Core's stylesheet does the rest: the control wraps, and the message sits under the control in the warning color.
 *
 * {@link setSettingRowErrorMessage} builds exactly that DOM from any element inside a row, such as the input
 * `PluginSettingsTabBase.bind` validates, so it renders the way core renders its own message. It reuses a
 * `.setting-item-error` element the row already holds, so a message core set and one set here share one element. The
 * reverse is not true: `Setting.errorEl` stays `null` after this function created the element, so a later
 * `Setting.setErrorMessage` on the same row adds a second one.
 */

/**
 * The class Obsidian gives the error element of a setting row.
 */
export const SETTING_ITEM_ERROR_CSS_CLASS = 'setting-item-error';

/**
 * The class Obsidian gives a setting row that shows an error message.
 */
export const SETTING_ITEM_INVALID_CSS_CLASS = 'is-invalid';

const SETTING_ITEM_CONTROL_CSS_CLASS = 'setting-item-control';
const SETTING_ITEM_SELECTOR = '.setting-item';

const rowMessagesBySettingEl = new WeakMap<HTMLElement, Map<HTMLElement, string>>();

interface SettingRow {
  readonly controlEl: HTMLElement;
  readonly settingEl: HTMLElement;
}

/**
 * Checks whether an element sits inside a setting row that {@link setSettingRowErrorMessage} can show a message on.
 *
 * @param el - The element to check.
 * @returns `true` if the element is inside a `.setting-item` that has a `.setting-item-control`.
 */
export function isInSettingRow(el: HTMLElement): boolean {
  return findSettingRow(el) !== null;
}

/**
 * Shows a persistent validation error message below the setting row that contains an element, or clears it.
 *
 * It builds the DOM `Setting.setErrorMessage` builds, on the nearest `.setting-item` ancestor of the element. Call
 * `Setting.setErrorMessage` instead when the `Setting` is at hand.
 *
 * A row may hold several validated controls, so messages are kept per element: clearing one element's message leaves
 * another's shown. The earliest message still set is the one the row shows.
 *
 * Does nothing when the element is not inside a setting row; {@link isInSettingRow} tells the two cases apart.
 *
 * @param el - An element inside the setting row, usually the control being validated.
 * @param message - The message to show; an empty string or `null` clears it.
 */
export function setSettingRowErrorMessage(el: HTMLElement, message: null | string): void {
  const row = findSettingRow(el);
  if (!row) {
    return;
  }

  const { controlEl, settingEl } = row;
  const rowMessage = updateRowMessages(settingEl, el, message);
  let errorEl = findChildWithClass(controlEl, SETTING_ITEM_ERROR_CSS_CLASS);
  if (!rowMessage) {
    errorEl?.setText('');
    errorEl?.hide();
    settingEl.removeClass(SETTING_ITEM_INVALID_CSS_CLASS);
    return;
  }

  errorEl ??= controlEl.createDiv(SETTING_ITEM_ERROR_CSS_CLASS);
  errorEl.setText(rowMessage);
  errorEl.show();
  settingEl.addClass(SETTING_ITEM_INVALID_CSS_CLASS);
}

function findChildWithClass(parentEl: HTMLElement, cssClass: string): HTMLElement | null {
  for (const childEl of parentEl.children) {
    if (childEl.classList.contains(cssClass)) {
      return childEl as HTMLElement;
    }
  }

  return null;
}

function findSettingRow(el: HTMLElement): null | SettingRow {
  const settingEl = el.closest<HTMLElement>(SETTING_ITEM_SELECTOR);
  if (!settingEl) {
    return null;
  }

  const controlEl = findChildWithClass(settingEl, SETTING_ITEM_CONTROL_CSS_CLASS);
  return controlEl ? { controlEl, settingEl } : null;
}

function updateRowMessages(settingEl: HTMLElement, el: HTMLElement, message: null | string): null | string {
  const messages = rowMessagesBySettingEl.get(settingEl) ?? new Map<HTMLElement, string>();
  rowMessagesBySettingEl.set(settingEl, messages);

  if (message) {
    messages.set(el, message);
  } else {
    messages.delete(el);
  }

  for (const messageEl of messages.keys()) {
    if (!settingEl.contains(messageEl)) {
      messages.delete(messageEl);
    }
  }

  const [firstMessage = null] = messages.values();
  return firstMessage;
}
