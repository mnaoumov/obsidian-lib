// @vitest-environment jsdom

import { noop } from '@mnaoumov/typescript-lib/function';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { waitForAllAsyncOperations } from '@mnaoumov/typescript-test-toolkit/async-operation-tracking';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { NoticeButton } from './notice-buttons.ts';

import { CssClass } from './css-class.ts';
import { createNoticeButtons } from './notice-buttons.ts';

function createButton(button: NoticeButton, hideNotice: () => void = noop): HTMLButtonElement {
  return ensureNonNullable(createNoticeButtons({ buttons: [button], hideNotice }).querySelector('button'));
}

describe('createNoticeButtons', () => {
  it('should render the buttons in order in one library-styled row', () => {
    const rowEl = createNoticeButtons({
      buttons: [{ onClick: noop, text: 'First' }, { onClick: noop, text: 'Second' }],
      hideNotice: noop
    });

    expect(rowEl.classList.contains(CssClass.LibraryName)).toBe(true);
    expect(rowEl.classList.contains(CssClass.PluginNoticeButtons)).toBe(true);
    expect([...rowEl.children].map((el) => el.textContent)).toStrictEqual(['First', 'Second']);
  });

  it('should mark the primary and the destructive button only', () => {
    const plainClassName = createButton({ onClick: noop, text: 'Plain' }).className;

    expect(createButton({ isCta: true, onClick: noop, text: 'Primary' }).classList.contains('mod-cta')).toBe(true);
    expect(createButton({ isDestructive: true, onClick: noop, text: 'Delete' }).className).not.toBe(plainClassName);
    expect(plainClassName).not.toContain('mod-cta');
  });

  it('should wrap a marked-up label in one element, so the flex button keeps its spaces', () => {
    const buttonEl = createButton({
      onClick: noop,
      text: createFragment((f) => {
        f.appendText('Open ');
        f.createEl('code', { text: 'Foo' });
      })
    });

    expect(buttonEl.childNodes).toHaveLength(1);
    expect(buttonEl.textContent).toBe('Open Foo');
  });

  it('should hide the notice before running the action', async () => {
    const calls: string[] = [];
    createButton({
      onClick: () => {
        calls.push('click');
      },
      text: 'Go'
    }, () => {
      calls.push('hide');
    }).click();
    await waitForAllAsyncOperations();

    expect(calls).toStrictEqual(['hide', 'click']);
  });

  it('should leave the notice when the button opts out', async () => {
    const hideNotice = vi.fn();
    const onClick = vi.fn();
    createButton({ onClick, shouldHideNotice: false, text: 'Details' }, hideNotice).click();
    await waitForAllAsyncOperations();

    expect(onClick).toHaveBeenCalledOnce();
    expect(hideNotice).not.toHaveBeenCalled();
  });
});
