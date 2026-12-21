// @vitest-environment jsdom

import { join } from 'node:path';
import { compile } from 'sass';
import {
  describe,
  expect,
  it
} from 'vitest';

import { addPluginCssClasses } from '../plugin/plugin-context.ts';
import { CopyableValueComponent } from '../setting-components/copyable-value-component.ts';
import { MultipleDropdownComponent } from '../setting-components/multiple-dropdown-component.ts';

const COMPILED_STYLES_TEST_TIMEOUT_IN_MILLISECONDS = 30_000;

function getCompiledSelectors(): string[] {
  const { css } = compile(join(import.meta.dirname, 'main.scss'));
  const styleEl = createEl('style');
  styleEl.textContent = css;
  document.head.append(styleEl);
  const selectors: string[] = [];
  for (const rule of styleEl.sheet?.cssRules ?? []) {
    if (rule instanceof CSSStyleRule) {
      selectors.push(...rule.selectorText.split(',').map((selector) => selector.trim()));
    }
  }
  styleEl.remove();
  return selectors;
}

// Each case matches an element against every compiled selector through jsdom. That took 31 ms on an idle machine and
// overran the default 5 s with five bulk items sharing two processors (2026-11-26), so it gets a budget for that load.
describe('compiled styles', { timeout: COMPILED_STYLES_TEST_TIMEOUT_IN_MILLISECONDS }, () => {
  const selectors = getCompiledSelectors();

  it('should never glue a selector onto the library class', () => {
    expect(selectors.filter((selector) => /\.obsidian-lib[\w-]/.test(selector.replaceAll(/\.obsidian-lib-lock-indicator[\w-]*/g, ''))))
      .toEqual([]);
  });

  it('should reach the select of a multiple dropdown', () => {
    const containerEl = createDiv();
    const component = new MultipleDropdownComponent(containerEl);
    const selectSelectors = selectors.filter((selector) => selector.includes('multiple-dropdown-component') && selector.endsWith(' select'));
    expect(selectSelectors).not.toEqual([]);
    for (const selector of selectSelectors) {
      expect(component.selectEl.matches(selector)).toBe(true);
    }
  });

  it('should wrap the value of a copyable value component', () => {
    const containerEl = createDiv();
    addPluginCssClasses(containerEl);
    const component = new CopyableValueComponent(containerEl);
    const valueSelectors = selectors.filter((selector) => selector.includes('copyable-value-component') && selector.endsWith('.copyable-value-text'));
    expect(valueSelectors).not.toEqual([]);
    for (const selector of valueSelectors) {
      expect(component.valueEl.matches(selector)).toBe(true);
    }
  });

  it('should not style a button outside the library UI', () => {
    const buttonEl = document.body.createEl('button', { cls: 'other-plugin-button' });
    try {
      expect(selectors.filter((selector) => buttonEl.matches(selector))).toEqual([]);
    } finally {
      buttonEl.remove();
    }
  });

  it('should restore the button color inside the library UI', () => {
    const containerEl = createDiv();
    addPluginCssClasses(containerEl);
    const buttonEl = containerEl.createEl('button');
    const iconButtonEl = containerEl.createEl('button', { cls: 'clickable-icon' });
    const buttonColorSelectors = selectors.filter((selector) => selector.endsWith('button:not(.clickable-icon)'));
    expect(buttonColorSelectors).not.toEqual([]);
    for (const selector of buttonColorSelectors) {
      expect(buttonEl.matches(selector)).toBe(true);
      expect(iconButtonEl.matches(selector)).toBe(false);
    }
  });

  it('should reach the loop progress bar', () => {
    const progressBarEl = createEl('progress');
    addPluginCssClasses(progressBarEl, 'loop');
    const loopSelectors = selectors.filter((selector) => selector.includes('.loop'));
    expect(loopSelectors).not.toEqual([]);
    for (const selector of loopSelectors) {
      expect(progressBarEl.matches(selector)).toBe(true);
    }
  });
});
