// @vitest-environment jsdom

/**
 * @file
 *
 * Tests for {@link OrphanPromptComponent}.
 */

import type {
  App as AppOriginal,
  EventRef,
  Notice,
  Plugin,
  PluginManifest
} from 'obsidian';
import type { ButtonComponent } from 'obsidian-test-mocks/obsidian';

import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { waitForAllAsyncOperations } from '@mnaoumov/typescript-test-toolkit/async-operation-tracking';
import { mockImplementation } from '@mnaoumov/typescript-test-toolkit/mock-implementation';
import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import { ButtonComponent as ButtonComponentOriginal } from 'obsidian';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { PluginLifecycleEventPayload } from '../plugin/plugin-lifecycle-events.ts';
import type { OrphanPromptSettingsComponent } from './orphan-prompt-component.ts';
import type {
  PluginNoticeComponent,
  PluginNoticeComponentShowNoticeOptions
} from './plugin-notice-component.ts';

import { createNoticeButtons } from '../notice-buttons.ts';
import { PLUGIN_LOADED_EVENT_NAME } from '../plugin/plugin-lifecycle-events.ts';
import {
  ORPHAN_PROMPT_RECORD_KEY,
  OrphanPromptComponent,
  parseOrphanPromptRecord
} from './orphan-prompt-component.ts';

interface ComponentContext {
  readonly component: OrphanPromptComponent;
  readonly disablePluginAndSave: ReturnType<typeof vi.fn>;
  readonly hide: ReturnType<typeof vi.fn>;
  readonly setLibraryRecordValue: ReturnType<typeof vi.fn>;
  readonly showNotice: ReturnType<typeof vi.fn>;
  readonly uninstallPlugin: ReturnType<typeof vi.fn>;
}

interface CreateComponentOptions {
  readonly isUsefulWithoutDependents?: boolean;
  readonly libraryRecordValue?: unknown;
}

const PROVIDER_PLUGIN_ID = 'provider';
const PROVIDER_PLUGIN_NAME = 'Provider';
const DEPENDENT_PLUGIN_ID = 'dependent';
const DEPENDENT_PLUGIN_NAME = 'Dependent';
const OTHER_DEPENDENT_PLUGIN_ID = 'other-dependent';
const OTHER_DEPENDENT_PLUGIN_NAME = 'Other Dependent';

let buttonInstances: ButtonComponentOriginal[];
let enabledPlugins: Set<string>;
let lifecycleCallbacks: ((payload: PluginLifecycleEventPayload) => unknown)[];
let loadedPlugins: Set<string>;
let manifests: AppOriginal['plugins']['manifests'];
let pluginsChangedCallbacks: (() => unknown)[];

beforeEach(() => {
  buttonInstances = [];
  enabledPlugins = new Set<string>();
  lifecycleCallbacks = [];
  loadedPlugins = new Set<string>();
  manifests = {};
  Object.setPrototypeOf(manifests, null);
  pluginsChangedCallbacks = [];
  mockImplementation({
    $object: ButtonComponentOriginal.prototype,
    impl: function impl(this: ButtonComponentOriginal, originalImplementation, containerEl: HTMLElement): ButtonComponentOriginal {
      originalImplementation.call(this, containerEl);
      buttonInstances.push(this);
      return this;
    },
    method: 'constructor2__'
  });
});

function addRunningPlugin(pluginId: string): void {
  enabledPlugins.add(pluginId);
  loadedPlugins.add(pluginId);
  manifests[pluginId] = strictProxy<PluginManifest>({ id: pluginId });
}

function announce(pluginId: string, pluginName: string, dependencyPluginIds: readonly string[] = [PROVIDER_PLUGIN_ID]): void {
  addRunningPlugin(pluginId);
  for (const callback of lifecycleCallbacks) {
    callback({ apiVersions: [], dependencyPluginIds, pluginId, pluginName, pluginVersion: '1.0.0' });
  }
}

function clickButton(text: string): void {
  const button = buttonInstances.find((instance) => instance.buttonEl.textContent === text);
  if (!button) {
    throw new Error(`No ${text} button.`);
  }
  castTo<ButtonComponent>(button).simulateClick__();
}

function createComponent(options: CreateComponentOptions = {}): ComponentContext {
  const disablePluginAndSave = vi.fn().mockResolvedValue(undefined);
  const uninstallPlugin = vi.fn().mockResolvedValue(undefined);
  const hide = vi.fn();
  const showNotice = vi.fn((_message: DocumentFragment | string, noticeOptions?: PluginNoticeComponentShowNoticeOptions) => {
    createNoticeButtons({ buttons: noticeOptions?.buttons ?? [], hideNotice: hide });
    return castTo<Notice>({ hide });
  });
  const setLibraryRecordValue = vi.fn().mockResolvedValue(undefined);

  const app = strictProxy<AppOriginal>({
    plugins: strictProxy<AppOriginal['plugins']>({
      disablePluginAndSave,
      enabledPlugins,
      getPlugin: (pluginId: string) => loadedPlugins.has(pluginId) ? castTo<Plugin>({}) : null,
      manifests,
      on: castTo<AppOriginal['plugins']['on']>((_name: string, callback: () => unknown): EventRef => {
        pluginsChangedCallbacks.push(callback);
        return castTo<EventRef>({});
      }),
      uninstallPlugin
    }),
    workspace: strictProxy<AppOriginal['workspace']>({
      on: castTo<AppOriginal['workspace']['on']>((name: string, callback: (payload: PluginLifecycleEventPayload) => unknown): EventRef => {
        expect(name).toBe(PLUGIN_LOADED_EVENT_NAME);
        lifecycleCallbacks.push(callback);
        return castTo<EventRef>({});
      })
    })
  });

  const pluginSettingsComponent = strictProxy<OrphanPromptSettingsComponent>({
    getLibraryRecordValue: (key: string) => {
      expect(key).toBe(ORPHAN_PROMPT_RECORD_KEY);
      return options.libraryRecordValue;
    },
    setLibraryRecordValue,
    whenLoadedFromFile: async () => {
      await noopAsync();
    }
  });

  const component = new OrphanPromptComponent({
    app,
    isUsefulWithoutDependents: options.isUsefulWithoutDependents ?? false,
    pluginId: PROVIDER_PLUGIN_ID,
    pluginName: PROVIDER_PLUGIN_NAME,
    pluginNoticeComponent: castTo<PluginNoticeComponent>({ showNotice }),
    pluginSettingsComponentProvider: (): OrphanPromptSettingsComponent => pluginSettingsComponent
  });
  component.load();

  return { component, disablePluginAndSave, hide, setLibraryRecordValue, showNotice, uninstallPlugin };
}

async function disableAndFireChanged(pluginId: string): Promise<void> {
  enabledPlugins.delete(pluginId);
  loadedPlugins.delete(pluginId);
  await fireChanged();
}

async function fireChanged(): Promise<void> {
  for (const callback of pluginsChangedCallbacks) {
    callback();
  }
  await waitForAllAsyncOperations();
}

function getNoticeText(showNotice: ReturnType<typeof vi.fn>): string {
  const fragment = castTo<DocumentFragment>(showNotice.mock.calls[0]?.[0]);
  return fragment.textContent;
}

describe('OrphanPromptComponent', () => {
  it('should offer once the last dependent goes', async () => {
    const { showNotice } = createComponent();
    announce(DEPENDENT_PLUGIN_ID, DEPENDENT_PLUGIN_NAME);

    await disableAndFireChanged(DEPENDENT_PLUGIN_ID);

    expect(showNotice).toHaveBeenCalledTimes(1);
    expect(showNotice.mock.calls[0]?.[1]).toMatchObject({ shouldHideOnClick: false });
    expect(getNoticeText(showNotice)).toBe(
      `No enabled plugin needs ${PROVIDER_PLUGIN_NAME} any more. It was there for ${DEPENDENT_PLUGIN_NAME}. Disable or uninstall it, or keep it?`
    );
  });

  it('should name every dependent the session saw', async () => {
    const { showNotice } = createComponent();
    announce(DEPENDENT_PLUGIN_ID, DEPENDENT_PLUGIN_NAME);
    announce(OTHER_DEPENDENT_PLUGIN_ID, OTHER_DEPENDENT_PLUGIN_NAME);

    enabledPlugins.delete(DEPENDENT_PLUGIN_ID);
    await disableAndFireChanged(OTHER_DEPENDENT_PLUGIN_ID);

    expect(getNoticeText(showNotice)).toContain(`${DEPENDENT_PLUGIN_NAME}, ${OTHER_DEPENDENT_PLUGIN_NAME}`);
  });

  it('should stay silent while another dependent still runs', async () => {
    const { showNotice } = createComponent();
    announce(DEPENDENT_PLUGIN_ID, DEPENDENT_PLUGIN_NAME);
    announce(OTHER_DEPENDENT_PLUGIN_ID, OTHER_DEPENDENT_PLUGIN_NAME);

    await disableAndFireChanged(DEPENDENT_PLUGIN_ID);

    expect(showNotice).not.toHaveBeenCalled();
  });

  it('should count a dependent that is enabled but not loaded as gone', async () => {
    const { showNotice } = createComponent();
    announce(DEPENDENT_PLUGIN_ID, DEPENDENT_PLUGIN_NAME);

    // Obsidian's plain `disablePlugin` unloads a plugin and leaves it in `enabledPlugins`.
    loadedPlugins.delete(DEPENDENT_PLUGIN_ID);
    await fireChanged();

    expect(showNotice).toHaveBeenCalledTimes(1);
  });

  it('should stay silent when no dependent was ever seen', async () => {
    const { showNotice } = createComponent();

    await fireChanged();

    expect(showNotice).not.toHaveBeenCalled();
  });

  it('should ignore a plugin that does not depend on it, and its own broadcast', async () => {
    const { showNotice } = createComponent();
    announce('unrelated', 'Unrelated', ['someone-else']);
    announce(PROVIDER_PLUGIN_ID, PROVIDER_PLUGIN_NAME);

    await disableAndFireChanged('unrelated');

    expect(showNotice).not.toHaveBeenCalled();
  });

  it('should offer only once per departure', async () => {
    const { showNotice } = createComponent();
    announce(DEPENDENT_PLUGIN_ID, DEPENDENT_PLUGIN_NAME);

    await disableAndFireChanged(DEPENDENT_PLUGIN_ID);
    await fireChanged();

    expect(showNotice).toHaveBeenCalledTimes(1);
  });

  it('should offer again when a dependent came back and went again', async () => {
    const { showNotice } = createComponent();
    announce(DEPENDENT_PLUGIN_ID, DEPENDENT_PLUGIN_NAME);
    await disableAndFireChanged(DEPENDENT_PLUGIN_ID);

    announce(DEPENDENT_PLUGIN_ID, DEPENDENT_PLUGIN_NAME);
    await disableAndFireChanged(DEPENDENT_PLUGIN_ID);

    expect(showNotice).toHaveBeenCalledTimes(2);
  });

  it('should stay silent when a dependent came back while the settings were read', async () => {
    const { showNotice } = createComponent();
    announce(DEPENDENT_PLUGIN_ID, DEPENDENT_PLUGIN_NAME);
    enabledPlugins.delete(DEPENDENT_PLUGIN_ID);
    loadedPlugins.delete(DEPENDENT_PLUGIN_ID);

    for (const callback of pluginsChangedCallbacks) {
      callback();
    }
    announce(DEPENDENT_PLUGIN_ID, DEPENDENT_PLUGIN_NAME);
    await waitForAllAsyncOperations();

    expect(showNotice).not.toHaveBeenCalled();
  });

  it('should stay silent when unloaded while the settings were read', async () => {
    const { component, showNotice } = createComponent();
    announce(DEPENDENT_PLUGIN_ID, DEPENDENT_PLUGIN_NAME);
    enabledPlugins.delete(DEPENDENT_PLUGIN_ID);

    for (const callback of pluginsChangedCallbacks) {
      callback();
    }
    component.unload();
    await waitForAllAsyncOperations();

    expect(showNotice).not.toHaveBeenCalled();
  });

  it('should stay silent when the user chose to keep the plugin', async () => {
    const { showNotice } = createComponent({ libraryRecordValue: { isKept: true } });
    announce(DEPENDENT_PLUGIN_ID, DEPENDENT_PLUGIN_NAME);

    await disableAndFireChanged(DEPENDENT_PLUGIN_ID);

    expect(showNotice).not.toHaveBeenCalled();
  });

  it('should do nothing at all for a plugin useful without dependents', async () => {
    const { showNotice } = createComponent({ isUsefulWithoutDependents: true });

    expect(lifecycleCallbacks).toHaveLength(0);
    expect(pluginsChangedCallbacks).toHaveLength(0);
    await fireChanged();
    expect(showNotice).not.toHaveBeenCalled();
  });

  it('should disable the plugin on Disable', async () => {
    const { disablePluginAndSave, hide, uninstallPlugin } = createComponent();
    announce(DEPENDENT_PLUGIN_ID, DEPENDENT_PLUGIN_NAME);
    await disableAndFireChanged(DEPENDENT_PLUGIN_ID);

    clickButton('Disable');
    await waitForAllAsyncOperations();

    expect(hide).toHaveBeenCalledTimes(1);
    expect(disablePluginAndSave).toHaveBeenCalledWith(PROVIDER_PLUGIN_ID);
    expect(uninstallPlugin).not.toHaveBeenCalled();
  });

  it('should uninstall the plugin on Uninstall', async () => {
    const { disablePluginAndSave, hide, uninstallPlugin } = createComponent();
    announce(DEPENDENT_PLUGIN_ID, DEPENDENT_PLUGIN_NAME);
    await disableAndFireChanged(DEPENDENT_PLUGIN_ID);

    clickButton('Uninstall');
    await waitForAllAsyncOperations();

    expect(hide).toHaveBeenCalledTimes(1);
    expect(uninstallPlugin).toHaveBeenCalledWith(PROVIDER_PLUGIN_ID);
    expect(disablePluginAndSave).not.toHaveBeenCalled();
  });

  it('should store the answer on Keep', async () => {
    const { disablePluginAndSave, hide, setLibraryRecordValue, uninstallPlugin } = createComponent();
    announce(DEPENDENT_PLUGIN_ID, DEPENDENT_PLUGIN_NAME);
    await disableAndFireChanged(DEPENDENT_PLUGIN_ID);

    clickButton('Keep');
    await waitForAllAsyncOperations();

    expect(hide).toHaveBeenCalledTimes(1);
    expect(setLibraryRecordValue).toHaveBeenCalledWith(ORPHAN_PROMPT_RECORD_KEY, { isKept: true });
    expect(disablePluginAndSave).not.toHaveBeenCalled();
    expect(uninstallPlugin).not.toHaveBeenCalled();
  });
});

describe('parseOrphanPromptRecord', () => {
  it('should keep a boolean isKept', () => {
    expect(parseOrphanPromptRecord({ isKept: false })).toStrictEqual({ isKept: false });
  });

  it('should drop a malformed record', () => {
    expect(parseOrphanPromptRecord(undefined)).toStrictEqual({});
    expect(parseOrphanPromptRecord(null)).toStrictEqual({});
    expect(parseOrphanPromptRecord({ isKept: 'yes' })).toStrictEqual({});
  });
});
