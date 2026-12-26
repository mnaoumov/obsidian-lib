// @vitest-environment jsdom

/**
 * @file
 *
 * Tests for the notices that hide by themselves.
 */

import type { Notice as NoticeOriginal } from 'obsidian';

import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { Notice } from 'obsidian-test-mocks/obsidian';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import {
  AUTO_HIDE_NOTICE_DURATION_IN_MILLISECONDS,
  setNoticeAutoHide,
  showAutoHideNotice
} from './auto-hide-notice.ts';

const setAutoHide = vi.fn();

beforeEach(() => {
  setAutoHide.mockClear();
  // The mock class does not model this method.
  castTo<Pick<NoticeOriginal, 'setAutoHide'>>(Notice.prototype).setAutoHide = setAutoHide;
});

afterEach(() => {
  setVisibility('visible');
  document.body.empty();
  Reflect.deleteProperty(Notice.prototype, 'setAutoHide');
});

function leave(notice: NoticeOriginal): void {
  notice.containerEl.dispatchEvent(new MouseEvent('mouseleave'));
}

function setVisibility(visibilityState: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: visibilityState });
  document.dispatchEvent(new Event('visibilitychange'));
}

function show(durationInMilliseconds?: number): NoticeOriginal {
  const notice = showAutoHideNotice('Message', durationInMilliseconds);
  document.body.append(notice.containerEl);
  return notice;
}

describe('showAutoHideNotice', () => {
  it('should show a notice with the default time, or the given one', () => {
    const constructorSpy = vi.spyOn(Notice.prototype, 'constructor__');
    show();
    show(5000);
    expect(constructorSpy.mock.calls).toEqual([['Message', AUTO_HIDE_NOTICE_DURATION_IN_MILLISECONDS], ['Message', 5000]]);
    expect(setAutoHide).not.toHaveBeenCalled();
  });

  it('should start the time again when the mouse leaves', () => {
    leave(show(5000));
    expect(setAutoHide).toHaveBeenCalledExactlyOnceWith(5000);
  });

  it('should stop the time while the window is hidden and start it again once it is visible', () => {
    const notice = show(5000);
    setVisibility('hidden');
    expect(setAutoHide).toHaveBeenLastCalledWith(0);
    leave(notice);
    expect(setAutoHide).toHaveBeenLastCalledWith(0);
    setVisibility('visible');
    expect(setAutoHide).toHaveBeenLastCalledWith(5000);
  });

  it('should not start the time of a notice shown to a hidden window until it is visible', () => {
    setVisibility('hidden');
    show();
    expect(setAutoHide).toHaveBeenCalledExactlyOnceWith(0);
    setVisibility('visible');
    expect(setAutoHide).toHaveBeenLastCalledWith(AUTO_HIDE_NOTICE_DURATION_IN_MILLISECONDS);
  });

  it('should never start the time of a notice that stays', () => {
    setVisibility('hidden');
    const notice = show(0);
    setVisibility('visible');
    leave(notice);
    expect(setAutoHide).not.toHaveBeenCalled();
  });

  it('should leave a closed notice alone', () => {
    const first = show();
    const second = show();
    first.containerEl.remove();
    leave(first);
    second.containerEl.remove();
    show();
    document.body.append(second.containerEl);
    leave(second);
    expect(setAutoHide).not.toHaveBeenCalled();
  });
});

describe('setNoticeAutoHide', () => {
  it('should replace the time set before', () => {
    const notice = show(5000);
    setNoticeAutoHide(notice, 3000);
    expect(setAutoHide).toHaveBeenCalledExactlyOnceWith(3000);
    leave(notice);
    expect(setAutoHide.mock.calls).toEqual([[3000], [3000]]);

    setNoticeAutoHide(notice, 0);
    leave(notice);
    expect(setAutoHide.mock.calls).toEqual([[3000], [3000], [0]]);
  });

  it('should wait for a hidden window', () => {
    const notice = show(5000);
    setVisibility('hidden');
    setAutoHide.mockClear();
    setNoticeAutoHide(notice, 3000);
    expect(setAutoHide).toHaveBeenCalledExactlyOnceWith(0);
  });
});
