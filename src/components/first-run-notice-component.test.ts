// @vitest-environment jsdom

/**
 * @file
 *
 * Tests for {@link FirstRunNoticeComponent}.
 */

import type {
  App as AppOriginal,
  Notice as NoticeOriginal
} from 'obsidian';

import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { waitForAllAsyncOperations } from '@mnaoumov/typescript-test-toolkit/async-operation-tracking';
import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type {
  SettingsPreset,
  SettingsPresetChange
} from '../settings-presets.ts';
import type {
  PluginNoticeComponent,
  PluginNoticeComponentShowNoticeOptions
} from './plugin-notice-component.ts';
import type { PluginSettingsComponentBase } from './plugin-settings-component.ts';

import { SettingsPresetError } from '../settings-presets.ts';
import {
  FIRST_RUN_NOTICE_CONTEXT,
  FirstRunNoticeComponent
} from './first-run-notice-component.ts';

interface Fixture {
  readonly applyPreset: PresetMock<SettingsPresetChange[]>;
  readonly clickButton: (index: number) => Promise<void>;
  readonly component: FirstRunNoticeComponent<TestSettings>;
  readonly finishSettingsLoad: () => void;
  readonly notices: readonly ShownNotice[];
  readonly openedTabIds: readonly string[];
  readonly start: () => Promise<void>;
  readonly undoPreset: PresetMock<readonly string[]>;
}

type PresetMock<T> = ReturnType<typeof vi.fn<(...$arguments: unknown[]) => Promise<T>>>;

interface SetUpOptions {
  readonly changes?: readonly SettingsPresetChange[];
  readonly isFirstInstall?: boolean;
  readonly isSettingsLoadPending?: boolean;
  readonly message?: string;
  readonly presets?: readonly SettingsPreset<TestSettings>[];
}

interface ShownNotice {
  readonly hide: ReturnType<typeof vi.fn>;
  readonly options: PluginNoticeComponentShowNoticeOptions | undefined;
  readonly text: string;
}

interface TestSettings {
  readonly isEnabled: boolean;
}

const { mockSelectSettingsPreset, mockShouldApplySettingsPreset } = vi.hoisted(() => ({
  mockSelectSettingsPreset: vi.fn(),
  mockShouldApplySettingsPreset: vi.fn()
}));

vi.mock('../modals/settings-preset-dialogs.ts', () => ({
  selectSettingsPreset: mockSelectSettingsPreset,
  shouldApplySettingsPreset: mockShouldApplySettingsPreset
}));

const RECOMMENDED: SettingsPreset<TestSettings> = { description: 'Turns it on.', id: 'recommended', name: 'Recommended', settings: { isEnabled: true } };
const OTHER: SettingsPreset<TestSettings> = { description: 'Another one.', id: 'other', name: 'Other', settings: { isEnabled: true } };
const CHANGE: SettingsPresetChange = { isOldValueDefault: true, name: 'Is enabled', newValueText: 'on', oldValueText: 'off', propertyName: 'isEnabled' };

function setUp(options: SetUpOptions = {}): Fixture {
  const changes = [...(options.changes ?? [CHANGE])];
  const notices: ShownNotice[] = [];
  const openedTabIds: string[] = [];
  let layoutReadyCallback = noop;
  let finishSettingsLoad = noop;
  const settingsLoadPromise = options.isSettingsLoadPending
    ? new Promise<void>((resolve) => {
      finishSettingsLoad = resolve;
    })
    : noopAsync();

  const applyPreset: Fixture['applyPreset'] = vi.fn(() => Promise.resolve(changes));
  const undoPreset: Fixture['undoPreset'] = vi.fn(() => Promise.resolve(['isEnabled']));
  const app = strictProxy<AppOriginal>({
    setting: castTo<AppOriginal['setting']>({
      open: noop,
      openTabById: (id: string): void => {
        openedTabIds.push(id);
      }
    }),
    workspace: {
      onLayoutReady: vi.fn((callback: () => void) => {
        layoutReadyCallback = callback;
      })
    }
  });
  const component = new FirstRunNoticeComponent<TestSettings>({
    app,
    message: options.message,
    pluginId: 'test-plugin',
    pluginNoticeComponent: strictProxy<PluginNoticeComponent>({
      showNotice: (message: DocumentFragment | string, noticeOptions?: PluginNoticeComponentShowNoticeOptions): NoticeOriginal => {
        const hide = vi.fn();
        notices.push({ hide, options: noticeOptions, text: createDiv({ text: message }).textContent });
        return castTo<NoticeOriginal>({ hide });
      }
    }),
    pluginSettingsComponent: strictProxy<PluginSettingsComponentBase<TestSettings>>({
      applyPreset,
      getPresetChanges: () => changes,
      getPresets: () => options.presets ?? [RECOMMENDED],
      isFirstInstall: options.isFirstInstall ?? true,
      undoPreset,
      whenLoadedFromFile: () => settingsLoadPromise
    })
  });

  return {
    applyPreset,
    clickButton: async (index: number): Promise<void> => {
      await ensureNonNullable(notices[0]?.options?.buttons?.[index]).onClick();
    },
    component,
    finishSettingsLoad: (): void => {
      finishSettingsLoad();
    },
    notices,
    openedTabIds,
    start: async (): Promise<void> => {
      vi.useFakeTimers();
      component.load();
      layoutReadyCallback();
      await vi.runAllTimersAsync();
      vi.useRealTimers();
    },
    undoPreset
  };
}

describe('FirstRunNoticeComponent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should show a notice that stays, with both buttons, on a first install', async () => {
    const { notices, start } = setUp();
    await start();

    expect(notices).toHaveLength(1);
    expect(notices[0]?.text).toBe('Installed, and doing nothing yet. Use the recommended settings, or choose your own.');
    expect(notices[0]?.options?.shouldHideOnClick).toBe(false);
    expect(notices[0]?.options?.buttons?.map((button) => button.text)).toEqual(['Use recommended settings', 'Go to settings']);
  });

  it('should show nothing when the settings were stored before', async () => {
    const { notices, start } = setUp({ isFirstInstall: false });
    await start();

    expect(notices).toHaveLength(0);
  });

  it('should show nothing when it is unloaded before the settings were read', async () => {
    const { component, finishSettingsLoad, notices, start } = setUp({ isSettingsLoadPending: true });
    await start();
    component.unload();
    finishSettingsLoad();
    await waitForAllAsyncOperations();

    expect(notices).toHaveLength(0);
  });

  it('should show the message of the plugin', async () => {
    const { notices, start } = setUp({ message: 'Hello' });
    await start();

    expect(notices[0]?.text).toBe('Hello');
  });

  it('should offer the settings alone when the plugin has no presets', async () => {
    const { clickButton, notices, openedTabIds, start } = setUp({ presets: [] });
    await start();
    await clickButton(0);

    expect(notices[0]?.text).toBe('Installed, and doing nothing yet. Turn on what you need in the settings.');
    expect(notices[0]?.options?.buttons).toHaveLength(1);
    expect(openedTabIds).toEqual(['test-plugin']);
  });

  it('should apply the recommended preset in one click and list what changed', async () => {
    const recommended = { ...RECOMMENDED, isRecommended: true };
    const { applyPreset, clickButton, notices, start } = setUp({ presets: [OTHER, recommended] });
    await start();
    await clickButton(0);

    expect(mockShouldApplySettingsPreset).not.toHaveBeenCalled();
    expect(mockSelectSettingsPreset).not.toHaveBeenCalled();
    expect(applyPreset).toHaveBeenCalledExactlyOnceWith(recommended, FIRST_RUN_NOTICE_CONTEXT);
    expect(notices[0]?.hide).toHaveBeenCalledOnce();
    expect(notices[1]?.text).toBe('These settings were changed:Is enabled: off → on');
    // It only informs, and Quick setup keeps the undo.
    expect(notices[1]?.options?.shouldAutoHide).toBeUndefined();
  });

  it('should undo from the notice, and say when nothing is left to undo', async () => {
    const { clickButton, notices, start, undoPreset } = setUp();
    await start();
    await clickButton(0);
    const undo = ensureNonNullable(notices[1]?.options?.undo);

    expect(await undo.onUndo()).toBe('The earlier settings are back.');
    undoPreset.mockResolvedValue([]);
    expect(await undo.onUndo()).toContain('nothing to undo');
    expect(undoPreset).toHaveBeenCalledWith(FIRST_RUN_NOTICE_CONTEXT);
  });

  it('should ask which preset to use when none is recommended, and keep the notice when none is chosen', async () => {
    const { applyPreset, clickButton, notices, start } = setUp({ presets: [RECOMMENDED, OTHER] });
    await start();
    mockSelectSettingsPreset.mockResolvedValue(null);
    await clickButton(0);
    expect(applyPreset).not.toHaveBeenCalled();
    expect(notices[0]?.hide).not.toHaveBeenCalled();

    mockSelectSettingsPreset.mockResolvedValue(OTHER);
    await clickButton(0);
    expect(applyPreset).toHaveBeenCalledWith(OTHER, FIRST_RUN_NOTICE_CONTEXT);
  });

  it('should show the changes first when one replaces a value the user chose', async () => {
    const changes = [{ ...CHANGE, isOldValueDefault: false }];
    const { applyPreset, clickButton, notices, start } = setUp({ changes });
    await start();
    mockShouldApplySettingsPreset.mockResolvedValue(false);
    await clickButton(0);
    expect(mockShouldApplySettingsPreset).toHaveBeenCalledWith(expect.objectContaining({ changes, presetName: 'Recommended' }));
    expect(applyPreset).not.toHaveBeenCalled();
    expect(notices[0]?.hide).not.toHaveBeenCalled();

    mockShouldApplySettingsPreset.mockResolvedValue(true);
    await clickButton(0);
    expect(applyPreset).toHaveBeenCalledOnce();
  });

  it('should not apply after the plugin was unloaded behind the dialog', async () => {
    const { applyPreset, clickButton, component, start } = setUp({ changes: [{ ...CHANGE, isOldValueDefault: false }] });
    await start();
    mockShouldApplySettingsPreset.mockImplementation(() => {
      component.unload();
      return Promise.resolve(true);
    });
    await clickButton(0);

    expect(applyPreset).not.toHaveBeenCalled();
  });

  it('should ignore a second click while the first is still working', async () => {
    const { applyPreset, clickButton, start } = setUp();
    await start();
    await Promise.all([clickButton(0), clickButton(0)]);

    expect(applyPreset).toHaveBeenCalledOnce();
  });

  it('should say so when the settings are already in use', async () => {
    const { clickButton, notices, start } = setUp({ changes: [] });
    await start();
    await clickButton(0);

    expect(notices[0]?.hide).toHaveBeenCalledOnce();
    expect(notices[1]?.text).toBe('These settings are already in use.');
  });

  it('should keep the notice and name the refused settings', async () => {
    const { applyPreset, clickButton, notices, start } = setUp();
    await start();
    applyPreset.mockRejectedValue(new SettingsPresetError({ 'Is enabled': 'Not today' }));
    await clickButton(0);

    expect(notices[0]?.hide).not.toHaveBeenCalled();
    expect(notices[1]?.text).toContain('Is enabled: Not today');
    expect(notices[1]?.options?.shouldAutoHide).toBe(false);
  });

  it('should pass on any other failure, and let the user try again', async () => {
    const { applyPreset, clickButton, start } = setUp();
    await start();
    applyPreset.mockRejectedValueOnce(new Error('disk full'));

    await expect(clickButton(0)).rejects.toThrow('disk full');
    await clickButton(0);
    expect(applyPreset).toHaveBeenCalledTimes(2);
  });
});
