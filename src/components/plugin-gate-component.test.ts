// @vitest-environment jsdom

/**
 * @file
 *
 * Tests for {@link PluginGateComponent}.
 */

import type {
  App as AppOriginal,
  ButtonComponent as ButtonComponentOriginal,
  EventRef,
  Plugin,
  PluginManifest,
  SettingTab
} from 'obsidian';
import type { ButtonComponent } from 'obsidian-test-mocks/obsidian';

import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { assertNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { mockImplementation } from '@mnaoumov/typescript-test-toolkit/mock-implementation';
import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import { ButtonComponent as ButtonComponentClass } from 'obsidian';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { PluginApiRef } from '../plugin/plugin-api.ts';
import type { PluginLifecycleEventPayload } from '../plugin/plugin-lifecycle-events.ts';
import type {
  ThirdPartyPluginApiRef,
  WatchThirdPartyPluginApiParams
} from '../plugin/third-party-plugin.ts';
import type {
  DeclaredPluginDependency,
  PluginConflict,
  PluginDependency
} from './plugin-gate-component.ts';
import type { PluginNoticeComponent } from './plugin-notice-component.ts';

import { UpdateCommunityPluginResult } from '../community-plugins.ts';
import { PluginApiUnavailabilityReason } from '../plugin/plugin-api.ts';
import { PLUGINS_CHANGED_EVENT_NAME } from '../plugin/plugin-instance.ts';
import {
  PLUGIN_LOADED_EVENT_NAME,
  PLUGIN_UNLOADED_EVENT_NAME
} from '../plugin/plugin-lifecycle-events.ts';
import { createThirdPartyPluginDependency } from '../plugin/third-party-plugin.ts';
import {
  PluginConflictSeverity,
  PluginGateComponent
} from './plugin-gate-component.ts';
import { PluginNoticeMode } from './plugin-notice-component.ts';

interface CommunityPluginParams {
  readonly pluginId: string;
}

interface ComponentContext {
  readonly component: PluginGateComponent;
  readonly loadFeatureSurface: ReturnType<typeof vi.fn>;
  readonly showNotice: ReturnType<typeof vi.fn>;
  readonly unloadFeatureSurface: ReturnType<typeof vi.fn>;
}

interface CreateComponentOptions {
  readonly conflicts?: readonly PluginConflict[];
  readonly dependencies?: readonly DeclaredPluginDependency[];
  readonly isSatisfied?: boolean;
}

interface DisplayableSettingTab {
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Tests install the UI container on the mock instance.
  containerEl: HTMLElement;
  readonly display: () => void;
}

const DEPENDENCY: PluginDependency = {
  apiVersionRange: '^1',
  pluginId: 'required-plugin',
  pluginName: 'Required Plugin',
  reason: 'Handles renames and deletes for you.'
};

const BLOCKING_CONFLICT: PluginConflict = {
  conflictingVersionRange: '<12.0.0',
  pluginId: 'conflicting-plugin',
  pluginName: 'Conflicting Plugin',
  reason: 'Both would handle the same rename, and two handlers corrupt links.',
  severity: PluginConflictSeverity.Block
};

const HOST_PLUGIN_ID = 'host-plugin';

const HOST_PLUGIN_NAME = 'Host Plugin';

// Mirrors the component's private grace period; a test that waits less than this sees no announcement.
const LOSS_GRACE_PERIOD_IN_MILLISECONDS = 5000;

const WARNING_CONFLICT: PluginConflict = {
  conflictingVersionRange: '>=0.0.0',
  pluginId: 'overlapping-plugin',
  pluginName: 'Overlapping Plugin',
  reason: 'Both add a Collect attachments command, so you will see each one twice.',
  severity: PluginConflictSeverity.Warn
};

const {
  mockDisableCommunityPlugin,
  mockEnableCommunityPlugin,
  mockInstallConfigureEnableCommunityPlugin,
  mockUpdateCommunityPlugin,
  mockWatchPluginApi,
  mockWatchThirdPartyPluginApi
} = vi.hoisted(() => ({
  mockDisableCommunityPlugin: vi.fn(),
  mockEnableCommunityPlugin: vi.fn(),
  mockInstallConfigureEnableCommunityPlugin: vi.fn(),
  mockUpdateCommunityPlugin: vi.fn(),
  mockWatchPluginApi: vi.fn(),
  mockWatchThirdPartyPluginApi: vi.fn()
}));

vi.mock('../plugin/plugin-api.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../plugin/plugin-api.ts')>();
  return {
    PluginApiUnavailabilityReason: actual.PluginApiUnavailabilityReason,
    watchPluginApi: mockWatchPluginApi
  };
});

vi.mock('../plugin/third-party-plugin.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../plugin/third-party-plugin.ts')>()),
  watchThirdPartyPluginApi: mockWatchThirdPartyPluginApi
}));

vi.mock('../community-plugins.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../community-plugins.ts')>();
  return {
    disableCommunityPlugin: mockDisableCommunityPlugin,
    enableCommunityPlugin: mockEnableCommunityPlugin,
    installConfigureEnableCommunityPlugin: mockInstallConfigureEnableCommunityPlugin,
    updateCommunityPlugin: mockUpdateCommunityPlugin,
    UpdateCommunityPluginResult: actual.UpdateCommunityPluginResult
  };
});

let addSettingTab: ReturnType<typeof vi.fn>;
let apiRefUnavailabilityReason: null | PluginApiUnavailabilityReason;
let apiRefValue: null | object;
let enabledPlugins: Set<string>;
let fireApiRefChange: () => Promise<void>;
let lifecycleCallbacks: Map<string, ((payload: PluginLifecycleEventPayload) => unknown)[]>;
let layoutReadyCallback: (() => void) | undefined;
let loadedPlugins: Set<string>;
let manifests: AppOriginal['plugins']['manifests'];
let pluginsChangedCallbacks: Map<string, (() => unknown)[]>;
let openSetting: ReturnType<typeof vi.fn>;
let openTabById: ReturnType<typeof vi.fn>;
let removeSettingTab: ReturnType<typeof vi.fn>;
let buttonInstances: ButtonComponentOriginal[];
let settingTabs: SettingTab[];

beforeEach(() => {
  // `LayoutReadyComponent` defers its callback through a `setTimeout(…, 0)`, so the layout-ready path is
  // only observable once the timers are drained.
  vi.useFakeTimers();
  apiRefUnavailabilityReason = null;
  apiRefValue = {};
  enabledPlugins = new Set<string>();
  layoutReadyCallback = undefined;
  lifecycleCallbacks = new Map();
  loadedPlugins = new Set<string>();
  manifests = {};
  Object.setPrototypeOf(manifests, null);
  pluginsChangedCallbacks = new Map();
  settingTabs = [];
  fireApiRefChange = async (): Promise<void> => {
    // Replaced when the component subscribes; a test that fires before that is asserting nothing.
  };

  mockDisableCommunityPlugin.mockResolvedValue(undefined);
  mockEnableCommunityPlugin.mockResolvedValue(undefined);
  mockInstallConfigureEnableCommunityPlugin.mockResolvedValue(undefined);
  mockUpdateCommunityPlugin.mockResolvedValue(UpdateCommunityPluginResult.Updated);
  buttonInstances = [];
  mockImplementation({
    $object: ButtonComponentClass.prototype,
    impl: function impl(this: ButtonComponentOriginal, originalImplementation, containerEl: HTMLElement): ButtonComponentOriginal {
      originalImplementation.call(this, containerEl);
      buttonInstances.push(this);
      return this;
    },
    method: 'constructor2__'
  });
  openSetting = vi.fn();
  openTabById = vi.fn();

  addSettingTab = vi.fn((tab: SettingTab) => {
    settingTabs.push(tab);
  });
  removeSettingTab = vi.fn((tab: SettingTab) => {
    settingTabs = settingTabs.filter((candidate) => candidate !== tab);
  });

  mockWatchThirdPartyPluginApi.mockImplementation(() => {
    const changeCallbacks: (() => Promise<void>)[] = [];
    fireApiRefChange = async (): Promise<void> => {
      for (const callback of changeCallbacks) {
        await callback();
      }
    };

    return castTo<ThirdPartyPluginApiRef<object>>({
      on: (_name: string, callback: () => Promise<void>) => {
        changeCallbacks.push(callback);
        return { asyncEventSource: { offref: vi.fn() } };
      },
      get value(): null | object {
        return apiRefValue;
      }
    });
  });

  mockWatchPluginApi.mockImplementation(() => {
    const changeCallbacks: (() => Promise<void>)[] = [];
    fireApiRefChange = async (): Promise<void> => {
      for (const callback of changeCallbacks) {
        await callback();
      }
    };

    return castTo<PluginApiRef<object>>({
      on: (_name: string, callback: () => Promise<void>) => {
        changeCallbacks.push(callback);
        return { asyncEventSource: { offref: vi.fn() } };
      },
      get unavailabilityReason(): null | PluginApiUnavailabilityReason {
        return apiRefUnavailabilityReason;
      },
      get value(): null | object {
        return apiRefValue;
      }
    });
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('with no declared dependencies', () => {
  it('should load the feature surface immediately, so a plugin declaring none behaves exactly as before', async () => {
    const { loadFeatureSurface } = await createLoadedComponent({ dependencies: [] });

    expect(loadFeatureSurface).toHaveBeenCalledTimes(1);
    expect(addSettingTab).not.toHaveBeenCalled();
  });
});

describe('with a satisfied dependency', () => {
  it('should load the feature surface and say nothing', async () => {
    const { loadFeatureSurface, showNotice } = await createLoadedComponent();

    expect(loadFeatureSurface).toHaveBeenCalledTimes(1);
    expect(showNotice).not.toHaveBeenCalled();
    expect(addSettingTab).not.toHaveBeenCalled();
  });

  it('should not reload the feature surface when the provider re-publishes while still satisfied', async () => {
    const { loadFeatureSurface } = await createLoadedComponent();

    // A `change` fires whenever the ref's value is re-resolved, which includes a provider publishing a
    // second contract version. Nothing about the plugin's surface has changed, so it must stay up.
    await fireApiRefChange();

    expect(loadFeatureSurface).toHaveBeenCalledTimes(1);
  });
});

describe('with an unsatisfied dependency', () => {
  it('should not load the feature surface', async () => {
    const { loadFeatureSurface } = await createLoadedComponent({ isSatisfied: false });

    expect(loadFeatureSurface).not.toHaveBeenCalled();
  });

  it('should stay silent until the layout is ready, because a dependency may simply not have loaded yet', async () => {
    const { showNotice } = await createLoadedComponent({ isSatisfied: false });

    expect(showNotice).not.toHaveBeenCalled();
    expect(addSettingTab).not.toHaveBeenCalled();
  });

  it('should announce itself and show a settings tab once the layout is ready', async () => {
    const { showNotice } = await createLoadedComponent({ isSatisfied: false });

    await triggerLayoutReady();

    expectNoticeText(showNotice, `${HOST_PLUGIN_NAME} does nothing until ${DEPENDENCY.pluginName} is installed and enabled.`);
    expect(addSettingTab).toHaveBeenCalledTimes(1);
  });

  it('should announce only once while it stays unsatisfied', async () => {
    const { showNotice } = await createLoadedComponent({ isSatisfied: false });

    await triggerLayoutReady();
    await fireApiRefChange();

    expect(showNotice).toHaveBeenCalledTimes(1);
    expect(addSettingTab).toHaveBeenCalledTimes(1);
  });

  it('should load the feature surface and drop the settings tab when the dependency arrives', async () => {
    const { loadFeatureSurface } = await createLoadedComponent({ isSatisfied: false });
    await triggerLayoutReady();

    apiRefValue = {};
    await fireApiRefChange();

    expect(loadFeatureSurface).toHaveBeenCalledTimes(1);
    expect(removeSettingTab).toHaveBeenCalledTimes(1);
    expect(settingTabs).toHaveLength(0);
  });
});

describe('when a satisfied dependency goes away', () => {
  it('should unload the feature surface at once, and say so once the grace period is over', async () => {
    const { showNotice, unloadFeatureSurface } = await createLoadedComponent();

    apiRefValue = null;
    await fireApiRefChange();

    expect(unloadFeatureSurface).toHaveBeenCalledTimes(1);
    expect(addSettingTab).toHaveBeenCalledTimes(1);
    expect(showNotice).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(LOSS_GRACE_PERIOD_IN_MILLISECONDS - 1);
    expect(showNotice).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(showNotice).toHaveBeenCalledTimes(1);
    expectNoticeText(
      showNotice,
      `${DEPENDENCY.pluginName} is no longer available, so ${HOST_PLUGIN_NAME} has stopped working. Bring it back to resume.`
    );
    expect(addSettingTab).toHaveBeenCalledTimes(1);
  });

  it('should reload the feature surface when the dependency comes back', async () => {
    const { loadFeatureSurface } = await createLoadedComponent();

    apiRefValue = null;
    await fireApiRefChange();
    apiRefValue = {};
    await fireApiRefChange();

    expect(loadFeatureSurface).toHaveBeenCalledTimes(2);
    expect(settingTabs).toHaveLength(0);
  });

  it('should announce each loss, not only the first', async () => {
    const { showNotice } = await createLoadedComponent();

    apiRefValue = null;
    await fireApiRefChange();
    await waitOutLossGracePeriod();
    apiRefValue = {};
    await fireApiRefChange();
    apiRefValue = null;
    await fireApiRefChange();
    await waitOutLossGracePeriod();

    expect(showNotice).toHaveBeenCalledTimes(2);
  });

  it('should say nothing when the dependency comes back within the grace period, as it does when Obsidian updates it', async () => {
    const { loadFeatureSurface, showNotice, unloadFeatureSurface } = await createLoadedComponent();

    // Obsidian applies a plugin update by unloading the old copy and loading the new one, so the API is
    // revoked and re-published moments apart.
    apiRefValue = null;
    await fireApiRefChange();
    apiRefValue = {};
    await fireApiRefChange();
    await waitOutLossGracePeriod();

    expect(unloadFeatureSurface).toHaveBeenCalledTimes(1);
    expect(loadFeatureSurface).toHaveBeenCalledTimes(2);
    expect(showNotice).not.toHaveBeenCalled();
  });

  it('should say nothing when it is unloaded within the grace period', async () => {
    const { component, showNotice } = await createLoadedComponent();

    apiRefValue = null;
    await fireApiRefChange();
    component.unload();
    await waitOutLossGracePeriod();

    expect(showNotice).not.toHaveBeenCalled();
  });
});

describe('unload', () => {
  it('should take its settings tab away with it', async () => {
    const { component } = await createLoadedComponent({ isSatisfied: false });
    await triggerLayoutReady();

    component.unload();

    expect(removeSettingTab).toHaveBeenCalledTimes(1);
    expect(settingTabs).toHaveLength(0);
  });

  it('should not remove a settings tab it never added', async () => {
    const { component } = await createLoadedComponent();

    component.unload();

    expect(removeSettingTab).not.toHaveBeenCalled();
  });
});

describe('with a third-party dependency', () => {
  const thirdPartyDependency = createThirdPartyPluginDependency({
    adapter: {
      getApi: () => ({}),
      minPluginVersion: '2.0.0',
      pluginId: 'third-party',
      pluginName: 'Third Party'
    },
    reason: 'Runs the queries.'
  });

  it('should watch it through its adapter, without the minimum the gate reads itself', async () => {
    await createLoadedComponent({ dependencies: [thirdPartyDependency] });

    expect(mockWatchPluginApi).not.toHaveBeenCalled();
    const params: unknown = mockWatchThirdPartyPluginApi.mock.calls.at(-1)?.[0];
    expect(params).toMatchObject({ adapter: { pluginId: 'third-party', pluginName: 'Third Party' } });
    expect(castTo<WatchThirdPartyPluginApiParams<object>>(params).adapter).not.toHaveProperty('minPluginVersion');
  });

  it('should load the feature surface while the adapter reads its API', async () => {
    const { loadFeatureSurface } = await createLoadedComponent({ dependencies: [thirdPartyDependency] });

    expect(loadFeatureSurface).toHaveBeenCalledTimes(1);
  });

  it('should block until the plugin arrives, and then load', async () => {
    const { loadFeatureSurface, showNotice } = await createLoadedComponent({ dependencies: [thirdPartyDependency], isSatisfied: false });
    await triggerLayoutReady();

    expectNoticeText(showNotice, `${HOST_PLUGIN_NAME} does nothing until Third Party is installed and enabled.`);
    expect(loadFeatureSurface).not.toHaveBeenCalled();

    apiRefValue = {};
    await fireApiRefChange();

    expect(loadFeatureSurface).toHaveBeenCalledTimes(1);
  });

  it('should ask for an update when the plugin runs below the minimum release', async () => {
    enabledPlugins.add('third-party');
    loadedPlugins.add('third-party');
    manifests['third-party'] = castTo<PluginManifest>({ id: 'third-party', version: '1.0.0' });
    const { loadFeatureSurface, showNotice } = await createLoadedComponent({ dependencies: [thirdPartyDependency] });
    await triggerLayoutReady();

    expect(loadFeatureSurface).not.toHaveBeenCalled();
    expectNoticeText(showNotice, `${HOST_PLUGIN_NAME} needs Third Party 2.0.0 or newer, and the installed version is 1.0.0. Update it to resume.`);
  });
});

async function createLoadedComponent(options: CreateComponentOptions = {}): Promise<ComponentContext> {
  apiRefValue = (options.isSatisfied ?? true) ? {} : null;

  const app = strictProxy<AppOriginal>({
    plugins: strictProxy<AppOriginal['plugins']>({
      enabledPlugins,
      getPlugin: (pluginId: string) => loadedPlugins.has(pluginId) ? castTo<Plugin>({}) : null,
      manifests,
      on: castTo<AppOriginal['plugins']['on']>((name: string, callback: () => unknown): EventRef => {
        const callbacks = pluginsChangedCallbacks.get(name) ?? [];
        callbacks.push(callback);
        pluginsChangedCallbacks.set(name, callbacks);
        return castTo<EventRef>({});
      })
    }),
    // Cast rather than typed one member at a time: `openTabById` is overloaded (`'hotkeys'` returns a
    // narrower tab), and a plain mock cannot satisfy an overload set.
    setting: strictProxy<AppOriginal['setting']>(castTo<Partial<AppOriginal['setting']>>({
      activeTab: null,
      addSettingTab,
      open: openSetting,
      openTabById,
      removeSettingTab
    })),
    workspace: strictProxy<AppOriginal['workspace']>({
      // Cast for the same reason `setting` is: `Workspace.on` is a large overload set, and a plain mock
      // cannot satisfy one.
      on: castTo<AppOriginal['workspace']['on']>(
        (name: string, callback: (payload: PluginLifecycleEventPayload) => unknown): EventRef => {
          const callbacks = lifecycleCallbacks.get(name) ?? [];
          callbacks.push(callback);
          lifecycleCallbacks.set(name, callbacks);
          return castTo<EventRef>({});
        }
      ),
      onLayoutReady: vi.fn((callback: () => void) => {
        layoutReadyCallback = callback;
      })
    })
  });

  const plugin = strictProxy<Plugin>({
    app,
    manifest: strictProxy<PluginManifest>({
      id: HOST_PLUGIN_ID,
      name: HOST_PLUGIN_NAME
    })
  });

  const loadFeatureSurface = vi.fn<() => Promise<void>>().mockResolvedValue();
  const showNotice = vi.fn();
  const unloadFeatureSurface = vi.fn();

  const component = new PluginGateComponent({
    conflicts: options.conflicts ?? [],
    dependencies: options.dependencies ?? [DEPENDENCY],
    loadFeatureSurface,
    plugin,
    pluginNoticeComponent: castTo<PluginNoticeComponent>({ showNotice }),
    unloadFeatureSurface
  });

  component.load();
  await component.loadWithPromises();

  return {
    component,
    loadFeatureSurface,
    showNotice,
    unloadFeatureSurface
  };
}

// The plugin names are rendered as inline code blocks, so a notice is a `DocumentFragment` and its text
// content is what the user reads.
function expectNoticeText(showNotice: ReturnType<typeof vi.fn>, expectedText: string): void {
  expectResultNoticeText(showNotice, expectedText);
  // A gate notice is about another plugin: it must not time out unread, nor replace another gate notice.
  expect(showNotice.mock.calls.at(-1)?.[1]).toEqual({ mode: PluginNoticeMode.Separate, shouldAutoHide: false });
}

// A notice reporting the result of a button the user clicked, which may time out like any other.
function expectResultNoticeText(showNotice: ReturnType<typeof vi.fn>, expectedText: string): void {
  const message: unknown = showNotice.mock.calls.at(-1)?.[0];
  expect(message).toBeInstanceOf(DocumentFragment);
  expect(castTo<DocumentFragment>(message).textContent).toBe(expectedText);
}

async function triggerLayoutReady(): Promise<void> {
  layoutReadyCallback?.();
  await vi.runAllTimersAsync();
}

describe('the blocked settings tab', () => {
  it('should explain what is missing, why it is needed, and offer to install it', async () => {
    await createLoadedComponent({ isSatisfied: false });
    await triggerLayoutReady();

    const containerEl = displayBlockedSettingTab();

    expect(containerEl.querySelector('h2')?.textContent).toBe('Required plugin missing');
    expect(containerEl.textContent).toContain(`${HOST_PLUGIN_NAME} does nothing until ${DEPENDENCY.pluginName}`);
    expect(containerEl.textContent).toContain(DEPENDENCY.reason);
    expect(buttonTexts(containerEl)).toEqual(['Install and enable']);
  });

  it('should offer only an enable when the dependency is installed but disabled, so nothing is downloaded', async () => {
    manifests[DEPENDENCY.pluginId] = strictProxy<PluginManifest>({ id: DEPENDENCY.pluginId });
    await createLoadedComponent({ isSatisfied: false });
    await triggerLayoutReady();

    expect(buttonTexts(displayBlockedSettingTab())).toEqual(['Enable']);
  });

  it('should offer an update and link out to the dependency settings when it is enabled but still unsatisfied, e.g. too old', async () => {
    manifests[DEPENDENCY.pluginId] = strictProxy<PluginManifest>({ id: DEPENDENCY.pluginId });
    enabledPlugins.add(DEPENDENCY.pluginId);
    await createLoadedComponent({ isSatisfied: false });
    await triggerLayoutReady();

    const containerEl = displayBlockedSettingTab();

    // No install button: the dependency is already installed and enabled, so it would do nothing.
    expect(buttonTexts(containerEl)).toEqual([`Update ${DEPENDENCY.pluginName}`, `Open ${DEPENDENCY.pluginName} settings`]);

    clickButton(1);

    expect(openSetting).toHaveBeenCalledTimes(1);
    expect(openTabById).toHaveBeenCalledWith(DEPENDENCY.pluginId);
  });

  it('should update an enabled dependency when the update button is clicked, and say so', async () => {
    manifests[DEPENDENCY.pluginId] = strictProxy<PluginManifest>({ id: DEPENDENCY.pluginId });
    enabledPlugins.add(DEPENDENCY.pluginId);
    const { showNotice } = await createLoadedComponent({ isSatisfied: false });
    await triggerLayoutReady();

    displayBlockedSettingTab();
    clickButton(0);
    await vi.runAllTimersAsync();

    const params: unknown = mockUpdateCommunityPlugin.mock.calls[0]?.[0];
    expect(castTo<CommunityPluginParams>(params).pluginId).toBe(DEPENDENCY.pluginId);
    expectResultNoticeText(showNotice, `${DEPENDENCY.pluginName} is updated.`);
  });

  it('should ask for an update naming the API range and the installed version when the published API contract is outside the range', async () => {
    installPlugin(DEPENDENCY.pluginId, '0.9.0');
    apiRefUnavailabilityReason = PluginApiUnavailabilityReason.VersionMismatch;
    const { showNotice } = await createLoadedComponent({ isSatisfied: false });

    await triggerLayoutReady();

    const message = `${HOST_PLUGIN_NAME} needs a version of ${DEPENDENCY.pluginName} whose API version matches ^1, and the installed version is 0.9.0. Update it to resume.`;
    expectNoticeText(showNotice, message);
    expect(displayBlockedSettingTab().textContent).toContain(message);
  });

  it('should say the installed version is unknown when the manifest carries none', async () => {
    installPlugin(DEPENDENCY.pluginId, '');
    apiRefUnavailabilityReason = PluginApiUnavailabilityReason.VersionMismatch;
    const { showNotice } = await createLoadedComponent({ isSatisfied: false });

    await triggerLayoutReady();

    expectNoticeText(
      showNotice,
      `${HOST_PLUGIN_NAME} needs a version of ${DEPENDENCY.pluginName} whose API version matches ^1, and the installed version is unknown. Update it to resume.`
    );
  });

  it.each([
    PluginApiUnavailabilityReason.NotPublished,
    PluginApiUnavailabilityReason.ShapeMismatch
  ])('should not ask to install and enable a dependency that is running but whose API is unreadable (%s)', async (reason) => {
    manifests[DEPENDENCY.pluginId] = strictProxy<PluginManifest>({ id: DEPENDENCY.pluginId });
    enabledPlugins.add(DEPENDENCY.pluginId);
    loadedPlugins.add(DEPENDENCY.pluginId);
    apiRefUnavailabilityReason = reason;
    const { showNotice } = await createLoadedComponent({ isSatisfied: false });

    await triggerLayoutReady();

    expectNoticeText(
      showNotice,
      `${DEPENDENCY.pluginName} is enabled but publishes no API ${HOST_PLUGIN_NAME} can read, so ${HOST_PLUGIN_NAME} does nothing. Update ${DEPENDENCY.pluginName} to resume.`
    );
  });

  it('should say a dependency that is unloaded but still enabled is no longer available', async () => {
    // Obsidian's plain `disablePlugin` unloads a plugin and leaves it in `enabledPlugins`.
    manifests[DEPENDENCY.pluginId] = strictProxy<PluginManifest>({ id: DEPENDENCY.pluginId });
    enabledPlugins.add(DEPENDENCY.pluginId);
    const { showNotice } = await createLoadedComponent();

    apiRefValue = null;
    apiRefUnavailabilityReason = PluginApiUnavailabilityReason.NotPublished;
    await fireApiRefChange();
    await waitOutLossGracePeriod();

    expectNoticeText(
      showNotice,
      `${DEPENDENCY.pluginName} is no longer available, so ${HOST_PLUGIN_NAME} has stopped working. Bring it back to resume.`
    );
  });

  it('should say a running dependency publishes no readable API when it is lost while running', async () => {
    manifests[DEPENDENCY.pluginId] = strictProxy<PluginManifest>({ id: DEPENDENCY.pluginId });
    enabledPlugins.add(DEPENDENCY.pluginId);
    loadedPlugins.add(DEPENDENCY.pluginId);
    const { showNotice } = await createLoadedComponent();

    apiRefValue = null;
    apiRefUnavailabilityReason = PluginApiUnavailabilityReason.NotPublished;
    await fireApiRefChange();
    await waitOutLossGracePeriod();

    expectNoticeText(
      showNotice,
      `${DEPENDENCY.pluginName} is enabled but publishes no API ${HOST_PLUGIN_NAME} can read, so ${HOST_PLUGIN_NAME} does nothing. Update ${DEPENDENCY.pluginName} to resume.`
    );
  });

  it('should install and enable the dependency when the button is clicked', async () => {
    await createLoadedComponent({ isSatisfied: false });
    await triggerLayoutReady();

    displayBlockedSettingTab();
    clickButton(0);
    await vi.runAllTimersAsync();

    const params: unknown = mockInstallConfigureEnableCommunityPlugin.mock.calls[0]?.[0];
    expect(castTo<CommunityPluginParams>(params).pluginId).toBe(DEPENDENCY.pluginId);
  });

  it('should render a fragment reason on every display, leaving the fragment intact', async () => {
    const reason = createReasonFragment(DEPENDENCY.pluginName);
    await createLoadedComponent({ dependencies: [{ ...DEPENDENCY, reason }], isSatisfied: false });
    await triggerLayoutReady();

    for (const containerEl of [displayBlockedSettingTab(), displayBlockedSettingTab()]) {
      expectReasonFragmentRendered(containerEl, DEPENDENCY.pluginName);
    }
    expect(reason.textContent).toBe(`Uses ${DEPENDENCY.pluginName} for this.`);
  });
});

describe('with a minimum plugin version', () => {
  const MIN_VERSION_DEPENDENCY: PluginDependency = { ...DEPENDENCY, minPluginVersion: '2.2.0' };

  it('should not load the feature surface while the dependency is below it, although its API is published', async () => {
    installPlugin(DEPENDENCY.pluginId, '2.1.9');
    const { loadFeatureSurface } = await createLoadedComponent({ dependencies: [MIN_VERSION_DEPENDENCY] });

    expect(loadFeatureSurface).not.toHaveBeenCalled();
  });

  it('should ask for an update, offering one in place of an install button, once the layout is ready', async () => {
    installPlugin(DEPENDENCY.pluginId, '2.1.9');
    const { showNotice } = await createLoadedComponent({ dependencies: [MIN_VERSION_DEPENDENCY] });

    await triggerLayoutReady();

    expectNoticeText(showNotice, `${HOST_PLUGIN_NAME} needs ${DEPENDENCY.pluginName} 2.2.0 or newer, and the installed version is 2.1.9. Update it to resume.`);
    const containerEl = displayBlockedSettingTab();
    expect(containerEl.textContent).toContain(`${HOST_PLUGIN_NAME} needs ${DEPENDENCY.pluginName} 2.2.0 or newer, and the installed version is 2.1.9.`);
    expect(buttonTexts(containerEl)).toEqual([`Update ${DEPENDENCY.pluginName}`, `Open ${DEPENDENCY.pluginName} settings`]);
  });

  it('should load the feature surface at the minimum', async () => {
    installPlugin(DEPENDENCY.pluginId, '2.2.0');
    const { loadFeatureSurface } = await createLoadedComponent({ dependencies: [MIN_VERSION_DEPENDENCY] });

    expect(loadFeatureSurface).toHaveBeenCalledTimes(1);
  });

  it('should load the feature surface above the minimum', async () => {
    installPlugin(DEPENDENCY.pluginId, '10.0.0');
    const { loadFeatureSurface } = await createLoadedComponent({ dependencies: [MIN_VERSION_DEPENDENCY] });

    expect(loadFeatureSurface).toHaveBeenCalledTimes(1);
  });

  it('should fail closed on a version it cannot parse', async () => {
    installPlugin(DEPENDENCY.pluginId, 'not-a-version');
    const { loadFeatureSurface } = await createLoadedComponent({ dependencies: [MIN_VERSION_DEPENDENCY] });

    expect(loadFeatureSurface).not.toHaveBeenCalled();
  });

  it('should fail closed on an enabled plugin whose manifest carries no version', async () => {
    installPlugin(DEPENDENCY.pluginId, '');
    const { loadFeatureSurface } = await createLoadedComponent({ dependencies: [MIN_VERSION_DEPENDENCY] });

    expect(loadFeatureSurface).not.toHaveBeenCalled();
  });

  it('should keep the ordinary install message for a dependency that is not installed', async () => {
    const { showNotice } = await createLoadedComponent({ dependencies: [MIN_VERSION_DEPENDENCY], isSatisfied: false });

    await triggerLayoutReady();

    expectNoticeText(showNotice, `${HOST_PLUGIN_NAME} does nothing until ${DEPENDENCY.pluginName} is installed and enabled.`);
  });

  it('should open the gate when an update reloads the provider, without a restart', async () => {
    installPlugin(DEPENDENCY.pluginId, '2.1.9');
    const { loadFeatureSurface } = await createLoadedComponent({ dependencies: [MIN_VERSION_DEPENDENCY] });
    await triggerLayoutReady();

    // Obsidian applies an update by reloading the plugin: the manifest carries the new version, and the
    // provider re-publishes its API, which is what the watch reports.
    installPlugin(DEPENDENCY.pluginId, '2.2.1');
    await fireApiRefChange();

    expect(loadFeatureSurface).toHaveBeenCalledTimes(1);
    expect(settingTabs).toHaveLength(0);
  });

  it('should ask for an update when the provider is downgraded while the plugin runs', async () => {
    installPlugin(DEPENDENCY.pluginId, '2.2.0');
    const { showNotice, unloadFeatureSurface } = await createLoadedComponent({ dependencies: [MIN_VERSION_DEPENDENCY] });

    installPlugin(DEPENDENCY.pluginId, '2.1.0');
    await fireApiRefChange();
    await waitOutLossGracePeriod();

    expect(unloadFeatureSurface).toHaveBeenCalledTimes(1);
    expectNoticeText(showNotice, `${HOST_PLUGIN_NAME} needs ${DEPENDENCY.pluginName} 2.2.0 or newer, and the installed version is 2.1.0. Update it to resume.`);
  });
});

function buttonTexts(containerEl: HTMLElement): string[] {
  return [...containerEl.querySelectorAll('button')].map((button) => button.textContent);
}

// The mock button component keeps its handler off the DOM node, so a native click does nothing; the
// instances are captured at construction and driven through the mock's own trigger.
function clickButton(index: number): void {
  const button = buttonInstances[index];
  assertNonNullable(button);
  castTo<ButtonComponent>(button).simulateClick__();
}

function createReasonFragment(pluginName: string): DocumentFragment {
  return createFragment((fragment) => {
    fragment.appendText('Uses ');
    fragment.createEl('code', { text: pluginName });
    fragment.appendText(' for this.');
  });
}

// Renders the tab the component registered, which is the only way its banner is reachable — a blocked
// plugin never got to register a settings tab of its own.
function displayBlockedSettingTab(): HTMLElement {
  const settingTab = settingTabs[0];
  assertNonNullable(settingTab);
  const displayableSettingTab = castTo<DisplayableSettingTab>(settingTab);
  displayableSettingTab.containerEl = createDiv();
  displayableSettingTab.display();
  return displayableSettingTab.containerEl;
}

function expectReasonFragmentRendered(containerEl: HTMLElement, pluginName: string): void {
  // The message above the reason marks plugin names as code too, so the reason is found by its own text.
  const reasonEl = [...containerEl.querySelectorAll('div')].find((div) => div.textContent === `Uses ${pluginName} for this.`);
  expect(reasonEl?.querySelector('code')?.textContent).toBe(pluginName);
}

describe('with a blocking conflict', () => {
  it('should not load the feature surface while the conflicting plugin is enabled at a conflicting version', async () => {
    installPlugin(BLOCKING_CONFLICT.pluginId, '11.9.0');
    const { loadFeatureSurface } = await createLoadedComponent({ conflicts: [BLOCKING_CONFLICT], dependencies: [] });

    expect(loadFeatureSurface).not.toHaveBeenCalled();
  });

  it('should load the feature surface once the conflicting plugin is new enough', async () => {
    installPlugin(BLOCKING_CONFLICT.pluginId, '12.0.0');
    const { loadFeatureSurface } = await createLoadedComponent({ conflicts: [BLOCKING_CONFLICT], dependencies: [] });

    expect(loadFeatureSurface).toHaveBeenCalledTimes(1);
  });

  it('should ignore a conflicting plugin that is installed but disabled, because it registers nothing', async () => {
    manifests[BLOCKING_CONFLICT.pluginId] = strictProxy<PluginManifest>({
      id: BLOCKING_CONFLICT.pluginId,
      version: '11.9.0'
    });
    const { loadFeatureSurface } = await createLoadedComponent({ conflicts: [BLOCKING_CONFLICT], dependencies: [] });

    expect(loadFeatureSurface).toHaveBeenCalledTimes(1);
  });

  it('should fail closed on a version it cannot parse, because a false all-clear is the expensive mistake', async () => {
    installPlugin(BLOCKING_CONFLICT.pluginId, 'not-a-version');
    const { loadFeatureSurface } = await createLoadedComponent({ conflicts: [BLOCKING_CONFLICT], dependencies: [] });

    expect(loadFeatureSurface).not.toHaveBeenCalled();
  });

  it('should announce itself and show a settings tab once the layout is ready', async () => {
    installPlugin(BLOCKING_CONFLICT.pluginId, '11.9.0');
    const { showNotice } = await createLoadedComponent({ conflicts: [BLOCKING_CONFLICT], dependencies: [] });

    await triggerLayoutReady();

    expectNoticeText(
      showNotice,
      `${HOST_PLUGIN_NAME} does nothing while ${BLOCKING_CONFLICT.pluginName} is enabled. Update or disable it to continue.`
    );
    expect(addSettingTab).toHaveBeenCalledTimes(1);
  });

  it('should explain the conflict in its settings tab and offer to disable the other plugin', async () => {
    installPlugin(BLOCKING_CONFLICT.pluginId, '11.9.0');
    await createLoadedComponent({ conflicts: [BLOCKING_CONFLICT], dependencies: [] });
    await triggerLayoutReady();

    const containerEl = displayBlockedSettingTab();

    expect(containerEl.querySelector('h2')?.textContent).toBe('Conflicting plugin');
    expect(containerEl.textContent).toContain(BLOCKING_CONFLICT.reason);
    expect(buttonTexts(containerEl)).toEqual([
      `Disable ${BLOCKING_CONFLICT.pluginName}`,
      `Open ${BLOCKING_CONFLICT.pluginName} settings`
    ]);
  });

  it('should disable the conflicting plugin and come back up when the button is clicked', async () => {
    installPlugin(BLOCKING_CONFLICT.pluginId, '11.9.0');
    const { loadFeatureSurface } = await createLoadedComponent({ conflicts: [BLOCKING_CONFLICT], dependencies: [] });
    await triggerLayoutReady();

    displayBlockedSettingTab();
    mockDisableCommunityPlugin.mockImplementation(() => {
      enabledPlugins.delete(BLOCKING_CONFLICT.pluginId);
      return noopAsync();
    });
    clickButton(0);
    await vi.runAllTimersAsync();

    expect(mockDisableCommunityPlugin).toHaveBeenCalledTimes(1);
    expect(loadFeatureSurface).toHaveBeenCalledTimes(1);
    expect(settingTabs).toHaveLength(0);
  });

  it('should link out to the conflicting plugin settings', async () => {
    installPlugin(BLOCKING_CONFLICT.pluginId, '11.9.0');
    await createLoadedComponent({ conflicts: [BLOCKING_CONFLICT], dependencies: [] });
    await triggerLayoutReady();

    displayBlockedSettingTab();
    clickButton(1);

    expect(openSetting).toHaveBeenCalledTimes(1);
    expect(openTabById).toHaveBeenCalledWith(BLOCKING_CONFLICT.pluginId);
  });
});

describe('when a conflict appears while the plugin is running', () => {
  it('should tear the feature surface down and say so, on the library lifecycle broadcast', async () => {
    const { showNotice, unloadFeatureSurface } = await createLoadedComponent({
      conflicts: [BLOCKING_CONFLICT],
      dependencies: []
    });

    installPlugin(BLOCKING_CONFLICT.pluginId, '11.9.0');
    await fireLifecycleEvent(PLUGIN_LOADED_EVENT_NAME, BLOCKING_CONFLICT.pluginId);

    expect(unloadFeatureSurface).toHaveBeenCalledTimes(1);
    expect(showNotice).not.toHaveBeenCalled();

    await waitOutLossGracePeriod();
    expectNoticeText(
      showNotice,
      `${BLOCKING_CONFLICT.pluginName} is now enabled, so ${HOST_PLUGIN_NAME} has stopped working. Update or disable it to resume.`
    );
  });

  it('should come back up when the conflicting plugin unloads', async () => {
    installPlugin(BLOCKING_CONFLICT.pluginId, '11.9.0');
    const { loadFeatureSurface } = await createLoadedComponent({ conflicts: [BLOCKING_CONFLICT], dependencies: [] });

    enabledPlugins.delete(BLOCKING_CONFLICT.pluginId);
    await fireLifecycleEvent(PLUGIN_UNLOADED_EVENT_NAME, BLOCKING_CONFLICT.pluginId);

    expect(loadFeatureSurface).toHaveBeenCalledTimes(1);
  });

  it('should tear the feature surface down on app.plugins changed, for a plugin not built on this library', async () => {
    const { showNotice, unloadFeatureSurface } = await createLoadedComponent({
      conflicts: [BLOCKING_CONFLICT],
      dependencies: []
    });

    installPlugin(BLOCKING_CONFLICT.pluginId, '11.9.0');
    await firePluginsChanged();

    expect(unloadFeatureSurface).toHaveBeenCalledTimes(1);

    await waitOutLossGracePeriod();
    expectNoticeText(
      showNotice,
      `${BLOCKING_CONFLICT.pluginName} is now enabled, so ${HOST_PLUGIN_NAME} has stopped working. Update or disable it to resume.`
    );
  });

  it('should come back up on app.plugins changed once the conflicting plugin is disabled', async () => {
    installPlugin(BLOCKING_CONFLICT.pluginId, '11.9.0');
    const { loadFeatureSurface } = await createLoadedComponent({ conflicts: [BLOCKING_CONFLICT], dependencies: [] });
    expect(loadFeatureSurface).not.toHaveBeenCalled();

    enabledPlugins.delete(BLOCKING_CONFLICT.pluginId);
    await firePluginsChanged();

    expect(loadFeatureSurface).toHaveBeenCalledTimes(1);
  });

  it('should ignore the host plugin\'s own broadcast, which would otherwise re-enter the gate', async () => {
    const { loadFeatureSurface } = await createLoadedComponent({ conflicts: [BLOCKING_CONFLICT], dependencies: [] });

    installPlugin(BLOCKING_CONFLICT.pluginId, '11.9.0');
    await fireLifecycleEvent(PLUGIN_LOADED_EVENT_NAME, HOST_PLUGIN_ID);

    expect(loadFeatureSurface).toHaveBeenCalledTimes(1);
  });
});

describe('with a warning conflict', () => {
  it('should keep running, because the overlap is annoying rather than destructive', async () => {
    installPlugin(WARNING_CONFLICT.pluginId, '4.0.0');
    const { loadFeatureSurface } = await createLoadedComponent({ conflicts: [WARNING_CONFLICT], dependencies: [] });

    expect(loadFeatureSurface).toHaveBeenCalledTimes(1);
    expect(addSettingTab).not.toHaveBeenCalled();
  });

  it('should say so once the layout is ready, and only once', async () => {
    installPlugin(WARNING_CONFLICT.pluginId, '4.0.0');
    const { showNotice } = await createLoadedComponent({ conflicts: [WARNING_CONFLICT], dependencies: [] });

    expect(showNotice).not.toHaveBeenCalled();

    await triggerLayoutReady();
    await fireLifecycleEvent(PLUGIN_LOADED_EVENT_NAME, WARNING_CONFLICT.pluginId);

    expect(showNotice).toHaveBeenCalledTimes(1);
    expectNoticeText(showNotice, `${HOST_PLUGIN_NAME} and ${WARNING_CONFLICT.pluginName} overlap, and both are running.`);
  });

  it('should stay silent while the plugin is blocked, since a warning describes two RUNNING plugins', async () => {
    installPlugin(WARNING_CONFLICT.pluginId, '4.0.0');
    const { showNotice } = await createLoadedComponent({
      conflicts: [WARNING_CONFLICT],
      isSatisfied: false
    });

    await triggerLayoutReady();

    expect(showNotice).toHaveBeenCalledTimes(1);
    expectNoticeText(showNotice, `${HOST_PLUGIN_NAME} does nothing until ${DEPENDENCY.pluginName} is installed and enabled.`);
  });

  it('should announce a warning conflict that only appears later', async () => {
    const { showNotice } = await createLoadedComponent({ conflicts: [WARNING_CONFLICT], dependencies: [] });
    await triggerLayoutReady();

    expect(showNotice).not.toHaveBeenCalled();

    installPlugin(WARNING_CONFLICT.pluginId, '4.0.0');
    await fireLifecycleEvent(PLUGIN_LOADED_EVENT_NAME, WARNING_CONFLICT.pluginId);

    expect(showNotice).toHaveBeenCalledTimes(1);
  });
});

describe('hasActiveWarningConflicts', () => {
  it('should be false when the conflicting plugin is not installed', async () => {
    const { component } = await createLoadedComponent({ conflicts: [WARNING_CONFLICT], dependencies: [] });

    expect(component.hasActiveWarningConflicts()).toBe(false);
  });

  it('should be true when the conflicting plugin is installed at a conflicting version', async () => {
    installPlugin(WARNING_CONFLICT.pluginId, '4.0.0');
    const { component } = await createLoadedComponent({ conflicts: [WARNING_CONFLICT], dependencies: [] });

    expect(component.hasActiveWarningConflicts()).toBe(true);
  });

  // A settings tab asks this to decide whether to show the overlap row, and a BLOCKING conflict never
  // reaches a settings tab the plugin builds — it never got to build one.
  it('should be false when only a blocking conflict holds', async () => {
    installPlugin(BLOCKING_CONFLICT.pluginId, '11.0.0');
    const { component } = await createLoadedComponent({ conflicts: [BLOCKING_CONFLICT], dependencies: [] });

    expect(component.hasActiveWarningConflicts()).toBe(false);
  });
});

describe('renderConflictWarningBanner', () => {
  it('should render nothing when no warning conflict holds', async () => {
    const { component } = await createLoadedComponent({ conflicts: [WARNING_CONFLICT], dependencies: [] });

    const containerEl = createDiv();
    component.renderConflictWarningBanner(containerEl);

    expect(containerEl.children).toHaveLength(0);
  });

  it('should explain the overlap and offer to disable the other plugin', async () => {
    installPlugin(WARNING_CONFLICT.pluginId, '4.0.0');
    const { component } = await createLoadedComponent({ conflicts: [WARNING_CONFLICT], dependencies: [] });

    const containerEl = createDiv();
    component.renderConflictWarningBanner(containerEl);

    expect(containerEl.textContent).toContain(`${HOST_PLUGIN_NAME} and ${WARNING_CONFLICT.pluginName} overlap`);
    expect(containerEl.textContent).toContain(WARNING_CONFLICT.reason);
    expect(buttonTexts(containerEl)).toEqual([
      `Disable ${WARNING_CONFLICT.pluginName}`,
      `Open ${WARNING_CONFLICT.pluginName} settings`
    ]);
  });

  it('should render a fragment reason on every render, leaving the fragment intact', async () => {
    installPlugin(WARNING_CONFLICT.pluginId, '4.0.0');
    const reason = createReasonFragment(WARNING_CONFLICT.pluginName);
    const { component } = await createLoadedComponent({ conflicts: [{ ...WARNING_CONFLICT, reason }], dependencies: [] });

    for (const containerEl of [createDiv(), createDiv()]) {
      component.renderConflictWarningBanner(containerEl);
      expectReasonFragmentRendered(containerEl, WARNING_CONFLICT.pluginName);
    }
    expect(reason.textContent).toBe(`Uses ${WARNING_CONFLICT.pluginName} for this.`);
  });
});

async function fireLifecycleEvent(name: string, pluginId: string): Promise<void> {
  const payload = castTo<PluginLifecycleEventPayload>({ pluginId });
  for (const callback of lifecycleCallbacks.get(name) ?? []) {
    callback(payload);
  }

  // Only what is due now: running every timer would also fire the loss-announcement grace period, which
  // is exactly what the tests of that period need to control.
  await vi.advanceTimersByTimeAsync(0);
}

// The library's lifecycle broadcast is the only signal a conflict can react to, so a test drives it
// directly rather than through a second plugin.
async function firePluginsChanged(): Promise<void> {
  for (const callback of pluginsChangedCallbacks.get(PLUGINS_CHANGED_EVENT_NAME) ?? []) {
    callback();
  }

  await vi.advanceTimersByTimeAsync(0);
}

function installPlugin(pluginId: string, version: string): void {
  manifests[pluginId] = strictProxy<PluginManifest>({
    id: pluginId,
    version
  });
  enabledPlugins.add(pluginId);
}

async function waitOutLossGracePeriod(): Promise<void> {
  await vi.advanceTimersByTimeAsync(LOSS_GRACE_PERIOD_IN_MILLISECONDS);
}
