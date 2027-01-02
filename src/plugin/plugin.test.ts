import type {
  App as AppOriginal,
  Command,
  Plugin,
  PluginManifest,
  View
} from 'obsidian';
import type { Mock } from 'vitest';

import { setTimeoutAsync } from '@mnaoumov/typescript-lib/async';
import {
  printError,
  SilentError
} from '@mnaoumov/typescript-lib/error';
import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { waitForAllAsyncOperations } from '@mnaoumov/typescript-test-toolkit/async-operation-tracking';
import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import { Component } from 'obsidian';
import {
  App,
  Notice
} from 'obsidian-test-mocks/obsidian';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { BugReportDiagnosticSection } from '../bug-report-diagnostics.ts';
import type { OpenBugReportCommandHandlerConstructorParams } from '../command-handlers/open-bug-report-command-handler.ts';
import type { CommandRegistrar } from '../command-registrar.ts';
import type {
  PluginConflict,
  PluginDependency,
  PluginGateComponent
} from '../components/plugin-gate-component.ts';
import type { TranslationsMap } from '../i18n/i18n.ts';
import type { PluginApiDeclaration } from './plugin-api.ts';
import type { PluginLifecycleEventPayload } from './plugin-lifecycle-events.ts';

import { CommandHandlerComponent } from '../command-handlers/command-handler-component.ts';
import { FileCommandHandler } from '../command-handlers/file-command-handler.ts';
import { OpenBugReportCommandHandler } from '../command-handlers/open-bug-report-command-handler.ts';
import { PluginEnableRefusedError } from '../community-plugins.ts';
import { ComponentEx } from '../components/component-ex.ts';
import { PluginConflictSeverity } from '../components/plugin-gate-component.ts';
import { PluginNoticeComponent } from '../components/plugin-notice-component.ts';
import { PluginSettingsComponentBase } from '../components/plugin-settings-component.ts';
import { PluginDataHandler } from '../data-handler.ts';
import { getObsidianLibDebugger } from '../debug.ts';
import { initI18N } from '../i18n/i18n.ts';
import {
  DEFAULT_PLUGIN_ASYNC_CLEANUP_NOTICE_DELAY_IN_MILLISECONDS,
  didPluginAsyncCleanupsSettle
} from './plugin-async-cleanup.ts';
import { PluginEventSourceImpl } from './plugin-event-source.ts';
import {
  PLUGIN_LOADED_EVENT_NAME,
  PLUGIN_UNLOADED_EVENT_NAME
} from './plugin-lifecycle-events.ts';
import {
  PluginBase,
  reloadPlugin,
  showErrorAndDisablePlugin
} from './plugin.ts';

vi.mock('@mnaoumov/typescript-lib/error', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mnaoumov/typescript-lib/error')>();
  return {
    ...actual,
    printError: vi.fn(),
    registerAsyncErrorEventHandler: vi.fn(() => vi.fn())
  };
});

vi.mock('../i18n/i18n.ts', () => ({
  initI18N: vi.fn(),
  t: vi.fn(($function: (t: unknown) => string) =>
    $function({
      obsidianLib: {
        commands: {
          reportBug: 'Report a bug',
          requestFeature: 'Request a feature',
          startDiscussion: 'Start a discussion',
          unlockActiveNote: 'Unlock active note'
        },
        notices: {
          pluginLoadPaused: 'load paused',
          pluginLoadPauseTimedOut: 'load pause timed out',
          unhandledError: 'error'
        },
        orphanPrompt: {
          disable: 'disable',
          keep: 'keep',
          notice: 'orphaned',
          uninstall: 'uninstall'
        },
        pluginConflict: {
          blockedNotice: 'conflict blocked',
          conflictAppearedNotice: 'conflict appeared',
          disable: 'disable',
          settingsHeading: 'conflicting plugin',
          warningNotice: 'conflict warning'
        },
        pluginDependency: {
          belowMinPluginVersionNotice: 'below min plugin version',
          blockedNotice: 'blocked',
          dependencyLostNotice: 'lost',
          noReadableApiNotice: 'no readable api',
          openDependencySettings: 'open dependency settings',
          settingsHeading: 'required plugin missing',
          unknownVersion: 'unknown',
          versionMismatchNotice: 'version mismatch'
        }
      }
    })
  )
}));

vi.mock('../i18n/locales/translations-map.ts', () => ({
  defaultTranslationsMap: {}
}));

vi.mock('../debug.ts', () => ({
  getDebugController: vi.fn(() => ({})),
  getDebugger: vi.fn(() => vi.fn()),
  getObsidianLibDebugger: vi.fn(() => vi.fn()),
  showInitialDebugMessage: vi.fn()
}));

vi.mock('../generated-during-build.ts', () => ({
  LIBRARY_STYLES: '',
  LIBRARY_VERSION: '1.0.0'
}));

/**
 * A plugin's protected `addChild`, reached from outside the class.
 */
interface ChildAddingPlugin {
  readonly addChild: (component: Component) => Component;
}

/**
 * What a load interrupted by an unload leaves for a test to assert on.
 */
interface MidLoadUnloadResult {
  readonly loadedCallback: (payload: PluginLifecycleEventPayload) => void;
  readonly onloadPromise: Promise<void>;
}

/**
 * A shared-state wrapper, as the mocked bag below hands it out.
 */
interface StateWrapper {
  readonly value: unknown;
}

vi.mock('../obsidian-lib-state.ts', () => {
  // Keyed like the real bag, so state a module reads twice — the announced lifecycle payloads — is the same object.
  const wrappers = new Map<string, StateWrapper>();
  return {
    getObsidianLibState: vi.fn((key: string, defaultValue: unknown) => {
      let wrapper = wrappers.get(key);
      if (!wrapper) {
        wrapper = { value: defaultValue };
        wrappers.set(key, wrapper);
      }
      return wrapper;
    })
  };
});

vi.mock('../css-class.ts', () => ({
  CssClass: {
    LibraryName: 'obsidian-lib',
    PluginSettingsTab: 'plugin-settings-tab',
    Tooltip: 'tooltip',
    TooltipArrow: 'tooltip-arrow',
    TooltipValidator: 'tooltip-validator'
  }
}));

// Only `compareVersions` is stubbed. `satisfies` is the real thing, because the conflict gate's whole
// job is deciding whether an installed version falls in a declared range — a stubbed answer would test
// nothing.
vi.mock('compare-versions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('compare-versions')>();
  return {
    ...actual,
    compareVersions: vi.fn(() => 1)
  };
});

// The registry is reached through `getObsidianLibState`, which this file mocks to hand back a fresh
// bag per call — so a real publish and a real watch would never meet. Mocking the publish instead keeps
// the assertions about WHAT gets published and WHEN, which is what this file is responsible for; the
// registry's own behavior is covered by `plugin-api.test.ts`.
const {
  mockPublishPluginApi,
  mockWatchPluginApi
} = vi.hoisted(() => ({
  mockPublishPluginApi: vi.fn(),
  mockWatchPluginApi: vi.fn()
}));

vi.mock('./plugin-api.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./plugin-api.ts')>();
  return {
    PluginApiUnavailabilityReason: actual.PluginApiUnavailabilityReason,
    publishPluginApi: mockPublishPluginApi,
    watchPluginApi: mockWatchPluginApi
  };
});

vi.mock('@mnaoumov/typescript-lib/async', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mnaoumov/typescript-lib/async')>();
  return {
    ...actual,
    invokeAsyncSafelyAfterDelay: vi.fn((
      asyncFunction: (abortSignal: AbortSignal) => Promise<void>,
      _delayInMilliseconds?: number,
      _stackTrace?: string,
      abortSignal?: AbortSignal
    ) => {
      if (abortSignal?.aborted) {
        return;
      }
      asyncFunction(abortSignal ?? new AbortController().signal).catch(() => {
        /*
        Swallow errors in test mock.
        */
      });
    })
  };
});

interface AppSettingHolder {
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Tests install the settings manager on the app mock.
  setting: unknown;
}

interface AsyncLoadable {
  readonly load: () => Promise<void>;
}

interface CommandRegistrarHolder {
  readonly commandRegistrar: CommandRegistrar;
}

interface Deferred {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
}

interface OnloadImplHolder {
  readonly onloadImpl: () => void;
}

interface PublishedPluginApiParams {
  readonly apiVersion: string;
  readonly component: unknown;
}

interface StylesheetLoader {
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The test installs and removes the method the mock lacks.
  loadCSS?: (this: Plugin) => Promise<void>;
}

let app: AppOriginal;

const manifest: PluginManifest = {
  author: 'test',
  description: 'test',
  id: 'test-plugin',
  minAppVersion: '1.0.0',
  name: 'Test Plugin',
  version: '1.0.0'
};

class TestPlugin extends PluginBase {
  public constructor(appInstance: AppOriginal, pluginManifest: PluginManifest) {
    super(appInstance, pluginManifest);
  }

  public getAbortSignalComponent(): typeof this.abortSignalComponent {
    return this.abortSignalComponent;
  }

  public getAsyncErrorHandlerComponent(): typeof this.asyncErrorHandlerComponent {
    return this.asyncErrorHandlerComponent;
  }

  public getCommandHandlerComponent(): typeof this.commandHandlerComponent {
    return this.commandHandlerComponent;
  }

  public getConsoleDebugComponent(): typeof this.consoleDebugComponent {
    return this.consoleDebugComponent;
  }

  public getNoticeComponent(): typeof this.pluginNoticeComponent {
    return this.pluginNoticeComponent;
  }

  public getPluginContextComponent(): typeof this.pluginContextComponent {
    return this.pluginContextComponent;
  }

  public getPluginGateComponent(): typeof this.pluginGateComponent {
    return this.pluginGateComponent;
  }

  public getPluginSettingsComponent(): typeof this.pluginSettingsComponent {
    return this.pluginSettingsComponent;
  }

  public getResourceLockComponent(): typeof this.resourceLockComponent {
    return this.resourceLockComponent;
  }

  public setNoticeComponent(value: PluginNoticeComponent): void {
    this.pluginNoticeComponent = value;
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  const appMock = App.createConfigured__();
  appMock.workspace.onLayoutReady = vi.fn((callback: () => void) => {
    callback();
  });
  // The gate registers a stand-in settings tab while a dependency is missing or a conflict holds, which
  // is the one part of `app.setting` any of these tests reaches.
  castTo<AppSettingHolder>(appMock).setting = {
    addSettingTab: vi.fn(),
    removeSettingTab: vi.fn()
  };
  app = appMock.asOriginalType__();
});

describe('PluginBase', () => {
  describe('orphan prompt', () => {
    class UsefulAlonePlugin extends TestPlugin {
      protected override isUsefulWithoutDependents(): boolean {
        return true;
      }
    }

    async function loadAndOrphan(plugin: TestPlugin): Promise<Mock> {
      await plugin.onload();
      const showNotice = vi.spyOn(plugin.getNoticeComponent(), 'showNotice');
      app.workspace.trigger(PLUGIN_LOADED_EVENT_NAME, {
        apiVersions: [],
        dependencyPluginIds: [manifest.id],
        pluginId: 'dependent',
        pluginName: 'Dependent',
        pluginVersion: '1.0.0'
      });
      // The dependent is not enabled, so the first re-read finds the last dependent gone.
      app.plugins.trigger('changed');
      await waitForAllAsyncOperations();
      return castTo<Mock>(showNotice);
    }

    it('should offer removal once the last dependent goes, reading the settings component of the plugin', async () => {
      const showNotice = await loadAndOrphan(new TestPlugin(app, manifest));
      expect(showNotice).toHaveBeenCalledTimes(1);
    });

    it('should not offer removal for a plugin useful without dependents', async () => {
      const showNotice = await loadAndOrphan(new UsefulAlonePlugin(app, manifest));
      expect(showNotice).not.toHaveBeenCalled();
    });
  });

  it('should create with all default components', async () => {
    const plugin = new TestPlugin(app, manifest);
    await plugin.onload();
    expect(plugin.getAbortSignalComponent()).toBeDefined();
    expect(plugin.getAsyncErrorHandlerComponent()).toBeDefined();
    expect(plugin.getConsoleDebugComponent()).toBeDefined();
    expect(plugin.getResourceLockComponent()).toBeDefined();
    expect(plugin.getNoticeComponent()).toBeDefined();
    expect(plugin.getPluginContextComponent()).toBeDefined();
    expect(plugin.getPluginGateComponent()).toBeDefined();
    expect(plugin.getPluginSettingsComponent()).toBeDefined();
  });

  it('should let onloadImpl read the gate component, which a settings tab built there needs', async () => {
    // Adding the gate is what RUNS `onloadImpl` — it loads the feature surface as it is added, and does
    // so synchronously for a plugin declaring no dependency and no conflict. A subclass reading
    // `this.pluginGateComponent` there therefore reads it before the statement that adds the gate has
    // returned, which is exactly what a settings tab rendering the overlap banner does. It has to answer
    // with the component rather than throw `Value is undefined` out of the getter's `ensureNonNullable`.
    let capturedComponent = null as null | PluginGateComponent;

    class GateReadingPlugin extends TestPlugin {
      protected override onloadImpl(): void {
        capturedComponent = this.getPluginGateComponent();
      }
    }

    const plugin = new GateReadingPlugin(app, manifest);
    await expect(plugin.onload()).resolves.toBeUndefined();
    expect(capturedComponent).toBe(plugin.getPluginGateComponent());
  });

  it('should unload the component a setter replaces', async () => {
    const plugin = new TestPlugin(app, manifest);
    await plugin.onload();

    const replacedComponent = plugin.getNoticeComponent();
    expect(replacedComponent._loaded).toBe(true);

    const replacementComponent = plugin.addChild(
      new PluginNoticeComponent({
        app,
        pluginName: manifest.name
      })
    );
    plugin.setNoticeComponent(replacementComponent);

    expect(plugin.getNoticeComponent()).toBe(replacementComponent);
    expect(replacedComponent._loaded).toBe(false);
    expect(replacementComponent._loaded).toBe(true);
  });

  it('should create the command handler component and register the unlock active note command on load', async () => {
    const plugin = new TestPlugin(app, manifest);
    const addCommandSpy = vi.spyOn(plugin, 'addCommand');
    await plugin.onload();
    expect(plugin.getCommandHandlerComponent()).toBeDefined();
    expect(addCommandSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 'unlock-active-note' }));
  });

  describe('community commands', () => {
    const COMMUNITY_COMMAND_IDS = ['report-bug', 'request-feature', 'start-discussion'];

    class CommunityPlugin extends TestPlugin {
      protected override getGitHubRepo(): null | string {
        return 'owner/repo';
      }
    }

    async function loadCommunityCommandIds(plugin: TestPlugin): Promise<string[]> {
      const ids: string[] = [];
      vi.spyOn(plugin, 'addCommand').mockImplementation((command) => {
        ids.push(command.id);
        return command;
      });
      await plugin.onload();
      return ids.filter((id) => COMMUNITY_COMMAND_IDS.includes(id));
    }

    it('should register none without a repository', async () => {
      expect(await loadCommunityCommandIds(new TestPlugin(app, manifest))).toEqual([]);
    });

    it('should register all three once the plugin names its repository', async () => {
      const plugin = new CommunityPlugin(app, manifest);
      expect(await loadCommunityCommandIds(plugin)).toEqual(COMMUNITY_COMMAND_IDS);
      expect(plugin.getCommandHandlerComponent().getPaletteCommands().filter((command) => command.isCommunityCommand).map((command) => command.id)).toEqual(
        COMMUNITY_COMMAND_IDS
      );
    });

    it('should leave out the bug command without a bug form', async () => {
      class NoBugFormPlugin extends CommunityPlugin {
        protected override hasBugReportForm(): boolean {
          return false;
        }
      }
      expect(await loadCommunityCommandIds(new NoBugFormPlugin(app, manifest))).toEqual(['request-feature', 'start-discussion']);
    });

    it('should leave out the feature command without a feature form', async () => {
      class NoFeatureFormPlugin extends CommunityPlugin {
        protected override hasFeatureRequestForm(): boolean {
          return false;
        }
      }
      expect(await loadCommunityCommandIds(new NoFeatureFormPlugin(app, manifest))).toEqual(['report-bug', 'start-discussion']);
    });

    it('should leave out the discussion command without Discussions', async () => {
      class NoDiscussionsPlugin extends CommunityPlugin {
        protected override hasDiscussions(): boolean {
          return false;
        }
      }
      expect(await loadCommunityCommandIds(new NoDiscussionsPlugin(app, manifest))).toEqual(['report-bug', 'request-feature']);
    });

    describe('bug report diagnostics', () => {
      const SECTION: BugReportDiagnosticSection = { content: 'log line', id: 'log', isPotentiallyPrivate: false, title: 'Log' };

      class DiagnosticsPlugin extends CommunityPlugin {
        protected override getBugReportDiagnostics(): BugReportDiagnosticSection[] {
          return [SECTION];
        }
      }

      class FailingPlugin extends DiagnosticsPlugin {
        protected override onloadImpl(): void {
          throw new Error('Load failed');
        }
      }

      async function getSuppliedDiagnostics(plugin: TestPlugin): Promise<unknown> {
        let getDiagnostics: OpenBugReportCommandHandlerConstructorParams['getDiagnostics'];
        const registerSpy = vi.spyOn(CommandHandlerComponent.prototype, 'registerCommandHandlers');
        try {
          await plugin.onload().catch(noop);
          for (const [factory] of registerSpy.mock.calls) {
            for (const commandHandler of factory()) {
              if (commandHandler instanceof OpenBugReportCommandHandler) {
                getDiagnostics = castTo<OpenBugReportCommandHandlerConstructorParams>(commandHandler).getDiagnostics;
              }
            }
          }
        } finally {
          registerSpy.mockRestore();
        }
        return ensureNonNullable(getDiagnostics)();
      }

      it('should supply the sections the plugin provides while its surface is up', async () => {
        expect(await getSuppliedDiagnostics(new DiagnosticsPlugin(app, manifest))).toEqual([SECTION]);
      });

      it('should supply none by default', async () => {
        expect(await getSuppliedDiagnostics(new CommunityPlugin(app, manifest))).toEqual([]);
      });

      it('should not ask a plugin whose load failed, though its bug command is there', async () => {
        vi.spyOn(console, 'error').mockImplementation(noop);
        expect(await getSuppliedDiagnostics(new FailingPlugin(app, manifest))).toEqual([]);
      });
    });
  });

  it('should initialize i18n with the default translations map on load', async () => {
    const plugin = new TestPlugin(app, manifest);
    await plugin.onload();
    expect(vi.mocked(initI18N)).toHaveBeenCalledWith({});
  });

  it('should initialize i18n with a subclass-provided translations map', async () => {
    const customMap: TranslationsMap = { fr: { hello: 'bonjour' } };

    class CustomTranslationsPlugin extends PluginBase {
      protected override createTranslationsMap(): TranslationsMap {
        return customMap;
      }
    }

    const plugin = new CustomTranslationsPlugin(app, manifest);
    await plugin.onload();
    expect(vi.mocked(initI18N)).toHaveBeenCalledWith(customMap);
  });

  it('should let onloadImpl register a file command handler, whose menu events the registrar accepts', async () => {
    class FileMenuCommandHandler extends FileCommandHandler {
      protected override canExecuteFile(): boolean {
        return true;
      }

      protected override async executeFile(): Promise<void> {
        await noopAsync();
      }
    }

    class FileMenuPlugin extends TestPlugin {
      protected override async onloadImpl(): Promise<void> {
        await this.commandHandlerComponent.registerCommandHandlers(() => [
          new FileMenuCommandHandler({
            icon: 'file-icon',
            id: 'file-command',
            name: 'File Command'
          })
        ]);
      }
    }

    const onSpy = vi.spyOn(app.workspace, 'on');
    const plugin = new FileMenuPlugin(app, manifest);

    // `registerCommandHandlers` awaits `onRegistered`, so a handler registers its menu events during
    // `onloadImpl` rather than after it.
    // The registrar is already loaded by then, because `onload` loads the wrapper up front.
    // Were it not, this would reject with 'Component is not loaded' rather than register anything.
    await expect(plugin.onload()).resolves.toBeUndefined();
    expect(onSpy).toHaveBeenCalledWith('file-menu', expect.any(Function));
  });

  it('should load children sequentially (children-first) via onloadImpl', async () => {
    const order: string[] = [];
    let wasFirstLoadedWhenSecondRan = false;

    class OrderedChildComponent extends ComponentEx {
      public constructor(private readonly label: string, private readonly onLoaded?: () => void) {
        super();
      }

      public override async onloadAsync(): Promise<void> {
        await noopAsync();
        order.push(this.label);
        this.onLoaded?.();
      }
    }

    class OrderedPlugin extends TestPlugin {
      protected override onloadImpl(): void {
        const first = this.addChild(new OrderedChildComponent('first'));
        this.addChild(
          new OrderedChildComponent('second', () => {
            wasFirstLoadedWhenSecondRan = first._loaded;
          })
        );
      }
    }

    const plugin = new OrderedPlugin(app, manifest);
    await plugin.onload();

    expect(order).toEqual(['first', 'second']);
    expect(wasFirstLoadedWhenSecondRan).toBe(true);
  });

  it('should reject when an onloadImpl child fails to load', async () => {
    class FailingChildComponent extends ComponentEx {
      public override onloadAsync(): Promise<void> {
        return Promise.reject(new Error('child load failed'));
      }
    }

    class FailingPlugin extends TestPlugin {
      protected override onloadImpl(): void {
        this.addChild(new FailingChildComponent());
      }
    }

    const plugin = new FailingPlugin(app, manifest);
    await expect(plugin.onload()).rejects.toThrow(AggregateError);
  });

  it('should carry the failing child message out of onload, where a consumer can assert on it', async () => {
    class FailingChildComponent extends ComponentEx {
      public override onloadAsync(): Promise<void> {
        return Promise.reject(new Error('child load failed'));
      }
    }

    class FailingPlugin extends TestPlugin {
      protected override onloadImpl(): void {
        this.addChild(new FailingChildComponent());
      }
    }

    // The throw crosses TWO aggregation points on its way out — the feature surface's, then the universal
    // wrapper's — and each one used to add a layer whose own message was empty, which reads exactly like
    // nothing having been thrown at all. This asserts the one thing those layers must not swallow.
    const plugin = new FailingPlugin(app, manifest);
    await expect(plugin.onload()).rejects.toThrow('child load failed');
  });

  it('should delegate removeChild to wrapperComponent', () => {
    const plugin = new TestPlugin(app, manifest);
    plugin.load();

    const child = plugin.addChild(new Component());
    const removed = plugin.removeChild(child);
    expect(removed).toBe(child);
  });

  it('should call onExternalSettingsChange on settings component', async () => {
    const plugin = new TestPlugin(app, manifest);
    plugin.load();

    await plugin.onExternalSettingsChange();

    // Should not throw even without a settings component registered
  });

  it('should keep the saved settings when onloadImpl replaces the placeholder settings component', async () => {
    // The placeholder `PluginSettingsComponentBase<object>` added during `onload` knows no property
    // names, so it used to load every real setting, keep none of them, and save the difference back --
    // leaving `data.json` as `{}`. Reported as `Embed HTML` #15 and `CodeScript Toolkit` #59; whether the
    // wipe survived depended on which of the two components' saves landed last, which is why it read as
    // intermittent.
    const savedSettings = {
      defaultHeight: 'fit-content',
      shouldShowOpenInExternalBrowserButton: false
    };

    class RealPluginSettings {
      public defaultHeight = '';
      public shouldShowOpenInExternalBrowserButton = true;
    }

    // Subclassed rather than instantiated generically, because that is how a real plugin supplies its
    // settings component -- and `PluginSettingsComponentBase<RealPluginSettings>` is not assignable to
    // the `<object>` the setter takes under `exactOptionalPropertyTypes`.
    class RealPluginSettingsComponent extends PluginSettingsComponentBase<RealPluginSettings> {}

    class SettingsPlugin extends TestPlugin {
      public data: unknown = { ...savedSettings };

      public getSettings(): RealPluginSettings {
        return this.pluginSettingsComponent.settings as RealPluginSettings;
      }

      public override loadData(): Promise<unknown> {
        return Promise.resolve(this.data);
      }

      public override saveData(data: unknown): Promise<void> {
        this.data = data;
        return noopAsync();
      }

      protected override onloadImpl(): void {
        // `castTo` for the same reason a real plugin narrows this accessor pair: a component typed on the
        // plugin's own settings class is not assignable to the base's `<object>` under
        // `exactOptionalPropertyTypes`.
        this.pluginSettingsComponent = castTo<PluginSettingsComponentBase<object>>(
          this.addChild(
            new RealPluginSettingsComponent({
              dataHandler: new PluginDataHandler(this),
              pluginEventSource: new PluginEventSourceImpl(this),
              pluginSettingsClass: RealPluginSettings
            })
          )
        );
      }
    }

    const plugin = new SettingsPlugin(app, manifest);
    await plugin.onload();

    expect(plugin.data).toStrictEqual(savedSettings);
    expect(plugin.getSettings().defaultHeight).toBe('fit-content');
    expect(plugin.getSettings().shouldShowOpenInExternalBrowserButton).toBe(false);
  });
});

describe('reloadPlugin', () => {
  function createMockPlugin(isEnableAccepted = true): Plugin {
    return strictProxy<Plugin>({
      app: {
        plugins: {
          disablePlugin: vi.fn(() => noopAsync()),
          enablePlugin: vi.fn(() => Promise.resolve(isEnableAccepted))
        }
      },
      manifest: { id: 'test-plugin' }
    });
  }

  it('should reload plugin by disabling and re-enabling', async () => {
    const plugin = createMockPlugin();
    await reloadPlugin(plugin);
    expect(plugin.app.plugins.disablePlugin).toHaveBeenCalledWith('test-plugin');
    expect(plugin.app.plugins.enablePlugin).toHaveBeenCalledWith('test-plugin');
  });

  it('should throw a PluginEnableRefusedError when Obsidian refuses to enable the plugin again', async () => {
    const plugin = createMockPlugin(false);
    const promise = reloadPlugin(plugin);
    await expect(promise).rejects.toBeInstanceOf(PluginEnableRefusedError);
    await expect(promise).rejects.toMatchObject({ pluginId: 'test-plugin' });
    expect(plugin.app.plugins.disablePlugin).toHaveBeenCalledWith('test-plugin');
  });
});

describe('showErrorAndDisablePlugin', () => {
  function createMockPlugin(): Plugin {
    return strictProxy<Plugin>({
      app: {
        plugins: {
          disablePlugin: vi.fn(() => noopAsync())
        }
      },
      manifest: {
        id: 'test-plugin',
        name: 'Test Plugin'
      }
    });
  }

  it('should show error and disable plugin', async () => {
    const showNoticeSpy = vi.spyOn(PluginNoticeComponent.prototype, 'showNotice');
    const plugin = createMockPlugin();
    await showErrorAndDisablePlugin(plugin, 'Test error');
    expect(showNoticeSpy).toHaveBeenCalledWith('Test error', { shouldAutoHide: false });
    expect(plugin.app.plugins.disablePlugin).toHaveBeenCalledWith('test-plugin');
    showNoticeSpy.mockRestore();
  });
});

describe('lifecycle broadcast', () => {
  class PublishingPlugin extends TestPlugin {
    protected override getPluginApis(): PluginApiDeclaration[] {
      return [{
        api: { ping: (): string => 'pong' },
        apiVersion: '1.2.3'
      }];
    }
  }

  it('should announce a completed load, describing the plugin', async () => {
    const callback = vi.fn<(payload: PluginLifecycleEventPayload) => void>();
    app.workspace.on(PLUGIN_LOADED_EVENT_NAME, callback);

    const plugin = new TestPlugin(app, manifest);
    await plugin.onload();

    expect(callback).toHaveBeenCalledWith({
      apiVersions: [],
      dependencyPluginIds: [],
      pluginId: manifest.id,
      pluginName: manifest.name,
      pluginVersion: manifest.version
    });
  });

  it('should list the published contract versions, so a listener knows what is on offer', async () => {
    const callback = vi.fn<(payload: PluginLifecycleEventPayload) => void>();
    app.workspace.on(PLUGIN_LOADED_EVENT_NAME, callback);

    const plugin = new PublishingPlugin(app, manifest);
    await plugin.onload();

    expect(callback.mock.calls[0]?.[0].apiVersions).toEqual(['1.2.3']);
  });

  it('should publish declared APIs BEFORE announcing, so a listener may call them straight away', async () => {
    const order: string[] = [];
    mockPublishPluginApi.mockImplementation(() => {
      order.push('publish');
    });
    app.workspace.on(PLUGIN_LOADED_EVENT_NAME, () => {
      order.push('announce');
    });

    await new PublishingPlugin(app, manifest).onload();

    expect(order).toEqual(['publish', 'announce']);
  });

  it('should revoke a published API with the feature surface rather than with the plugin', async () => {
    const plugin = new PublishingPlugin(app, manifest);
    await plugin.onload();

    const publishedParams: unknown = mockPublishPluginApi.mock.calls[0]?.[0];
    expect(castTo<PublishedPluginApiParams>(publishedParams).apiVersion).toBe('1.2.3');

    // The owner is the gated surface, not the plugin: a plugin whose dependency goes away keeps running
    // its universal components, and a consumer must not keep a handle into the half that was torn down.
    expect(castTo<PublishedPluginApiParams>(publishedParams).component).not.toBe(plugin);
    expect(castTo<PublishedPluginApiParams>(publishedParams).component).toBeInstanceOf(ComponentEx);
  });

  it('should neither publish nor announce when the plugin unloads during its own load', async () => {
    const deferred = createDeferred();
    let hasOnloadImplStarted = false;

    class SlowPublishingPlugin extends PublishingPlugin {
      protected override async onloadImpl(): Promise<void> {
        hasOnloadImplStarted = true;
        await deferred.promise;
      }
    }

    const callback = vi.fn<(payload: PluginLifecycleEventPayload) => void>();
    app.workspace.on(PLUGIN_LOADED_EVENT_NAME, callback);

    const plugin = new SlowPublishingPlugin(app, manifest);
    plugin.load();
    await vi.waitFor(() => {
      expect(hasOnloadImplStarted).toBe(true);
    });

    // An update or Hot Reload disables the plugin while `onloadImpl` is still awaiting.
    plugin.unload();
    deferred.resolve();
    await setTimeoutAsync(0);

    // A publish now would register its revoke on the unloaded surface, so the record would outlive this instance
    // and the next instance's publish of the same version would throw.
    expect(mockPublishPluginApi).not.toHaveBeenCalled();
    expect(callback).not.toHaveBeenCalled();
  });

  it('should neither publish nor announce when the plugin unloads while its surface children are still loading', async () => {
    const deferred = createDeferred();
    let hasChildLoadStarted = false;

    class SlowChildComponent extends ComponentEx {
      public override async onloadAsync(): Promise<void> {
        hasChildLoadStarted = true;
        await deferred.promise;
      }
    }

    class SlowChildPublishingPlugin extends PublishingPlugin {
      protected override onloadImpl(): void {
        this.addChild(new SlowChildComponent());
      }
    }

    const plugin = new SlowChildPublishingPlugin(app, manifest);
    plugin.load();
    await vi.waitFor(() => {
      expect(hasChildLoadStarted).toBe(true);
    });

    plugin.unload();
    deferred.resolve();
    await setTimeoutAsync(0);

    expect(mockPublishPluginApi).not.toHaveBeenCalled();
  });

  describe('a plugin unloaded during its own load', () => {
    /**
     * Checks whether an error tree holds the given error, following `AggregateError.errors` and `cause`.
     *
     * @param error - The root of the tree.
     * @param target - The error to look for.
     * @returns Whether the tree holds `target`.
     */
    function containsError(error: unknown, target: Error): boolean {
      if (error === target) {
        return true;
      }
      if (error instanceof AggregateError && error.errors.some((child) => containsError(child, target))) {
        return true;
      }
      return error instanceof Error && error.cause !== undefined && containsError(error.cause, target);
    }

    /**
     * Loads a plugin whose `onloadImpl` awaits, unloads it during that await, then lets `onloadImpl` resume and run
     * `afterResume`.
     *
     * @param afterResume - What the resumed `onloadImpl` does.
     * @param shouldUnload - Whether to unload the plugin before resuming.
     * @returns The loaded-broadcast listener and the plugin's `onload` promise, settled or not.
     */
    async function loadAndUnloadMidLoad(afterResume: (plugin: PluginBase) => void, shouldUnload = true): Promise<MidLoadUnloadResult> {
      const deferred = createDeferred();
      let hasOnloadImplStarted = false;

      class ResumingPlugin extends PublishingPlugin {
        protected override async onloadImpl(): Promise<void> {
          hasOnloadImplStarted = true;
          await deferred.promise;
          afterResume(this);
        }
      }

      const loadedCallback = vi.fn<(payload: PluginLifecycleEventPayload) => void>();
      app.workspace.on(PLUGIN_LOADED_EVENT_NAME, loadedCallback);

      const plugin = new ResumingPlugin(app, manifest);
      const onloadSpy = vi.spyOn(plugin, 'onload');
      plugin.load();
      const onloadPromise = onloadSpy.mock.results[0]?.value as Promise<void>;
      // Observed straight away, so a rejection the case expects is never reported as unhandled.
      onloadPromise.catch(noopAsync);
      await vi.waitFor(() => {
        expect(hasOnloadImplStarted).toBe(true);
      });

      if (shouldUnload) {
        // An update or Hot Reload disables the plugin while `onloadImpl` is still awaiting.
        plugin.unload();
      }
      deferred.resolve();
      await setTimeoutAsync(0);
      return { loadedCallback, onloadPromise };
    }

    it('should load quietly when the resumed onloadImpl adds a child to the torn-down surface', async () => {
      const { loadedCallback, onloadPromise } = await loadAndUnloadMidLoad((plugin) => {
        castTo<ChildAddingPlugin>(plugin).addChild(new Component());
      });

      // The `SilentError` the unloaded surface throws unwinds the resumed load, and nothing reports it: no
      // `Error loading plugin`, so Obsidian logs no `Plugin failure` for an instance it already replaced.
      await expect(onloadPromise).resolves.toBeUndefined();
      expect(printError).not.toHaveBeenCalled();
      expect(mockPublishPluginApi).not.toHaveBeenCalled();
      expect(loadedCallback).not.toHaveBeenCalled();
    });

    it('should pass the swallowed silent error to the debugger', async () => {
      const silentError = new SilentError('Component is already unloaded');
      const wrappedError = new Error('wrapped', { cause: silentError });
      const { onloadPromise } = await loadAndUnloadMidLoad(() => {
        throw wrappedError;
      });

      await expect(onloadPromise).resolves.toBeUndefined();
      const debuggerCallIndex = vi.mocked(getObsidianLibDebugger).mock.calls.findIndex(([namespace]) => namespace === 'PluginBase:onload');
      expect(debuggerCallIndex).toBeGreaterThanOrEqual(0);
      const onloadDebugger = vi.mocked(getObsidianLibDebugger).mock.results[debuggerCallIndex]?.value as Mock<(message: string, error?: unknown) => void>;
      expect(onloadDebugger).toHaveBeenCalledOnce();
      const [message, loggedError] = onloadDebugger.mock.calls[0] ?? [];
      expect(message).toContain('was unloaded during its own load');
      // The caught tree, not a copy: it carries the `SilentError` and its stack.
      expect(loggedError).toBeInstanceOf(AggregateError);
      expect(containsError(loggedError, silentError)).toBe(true);
      expect(printError).not.toHaveBeenCalled();
    });

    it('should load quietly when the silent error arrives wrapped as a cause', async () => {
      const { onloadPromise } = await loadAndUnloadMidLoad(() => {
        throw new Error('wrapped', { cause: new SilentError('Component is already unloaded') });
      });

      await expect(onloadPromise).resolves.toBeUndefined();
      expect(printError).not.toHaveBeenCalled();
    });

    it('should still report a real failure of a plugin unloaded during its own load', async () => {
      const { onloadPromise } = await loadAndUnloadMidLoad(() => {
        throw new Error('real failure');
      });

      await expect(onloadPromise).rejects.toThrow('real failure');
      expect(printError).toHaveBeenCalledOnce();
    });

    it('should still report an empty aggregate failure of a plugin unloaded during its own load', async () => {
      const { onloadPromise } = await loadAndUnloadMidLoad(() => {
        throw new AggregateError([], 'nothing named');
      });

      await expect(onloadPromise).rejects.toThrow();
      expect(printError).toHaveBeenCalledOnce();
    });

    it('should still report a silent error of a plugin that was NOT unloaded', async () => {
      const { onloadPromise } = await loadAndUnloadMidLoad(() => {
        throw new SilentError('not from an unload');
      }, false);

      await expect(onloadPromise).rejects.toThrow();
      expect(printError).toHaveBeenCalledOnce();
    });
  });

  it('should announce the departure when the plugin unloads', async () => {
    const callback = vi.fn<(payload: PluginLifecycleEventPayload) => void>();
    app.workspace.on(PLUGIN_UNLOADED_EVENT_NAME, callback);

    const plugin = new TestPlugin(app, manifest);
    await plugin.onload();
    plugin.onunload();

    expect(callback).toHaveBeenCalledWith(expect.objectContaining({ pluginId: manifest.id }));
  });

  it('should announce a departure only once, so a second unload is silent', async () => {
    const callback = vi.fn<(payload: PluginLifecycleEventPayload) => void>();
    app.workspace.on(PLUGIN_UNLOADED_EVENT_NAME, callback);

    const plugin = new TestPlugin(app, manifest);
    await plugin.onload();
    plugin.onunload();
    plugin.onunload();

    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('should not announce a departure for a plugin that never announced a load', () => {
    const callback = vi.fn<(payload: PluginLifecycleEventPayload) => void>();
    app.workspace.on(PLUGIN_UNLOADED_EVENT_NAME, callback);

    new TestPlugin(app, manifest).onunload();

    expect(callback).not.toHaveBeenCalled();
  });
});

describe('the conflict gate', () => {
  const CONFLICTING_PLUGIN_ID = 'conflicting-plugin';

  class ConflictedPlugin extends TestPlugin {
    public readonly featureComponent = new ComponentEx();

    protected override getPluginConflicts(): PluginConflict[] {
      return [{
        conflictingVersionRange: '<2.0.0',
        pluginId: CONFLICTING_PLUGIN_ID,
        pluginName: 'Conflicting Plugin',
        reason: 'Both would act on the same rename.',
        severity: PluginConflictSeverity.Block
      }];
    }

    protected override onloadImpl(): void {
      this.addChild(this.featureComponent);
    }
  }

  it('should not run onloadImpl while a conflicting plugin is enabled at a conflicting version', async () => {
    installConflictingPlugin('1.9.0');
    const plugin = new ConflictedPlugin(app, manifest);

    await plugin.onload();

    expect(plugin.featureComponent._loaded).toBe(false);
  });

  it('should load normally once the conflicting plugin is past the conflicting range', async () => {
    installConflictingPlugin('2.0.0');
    const plugin = new ConflictedPlugin(app, manifest);

    await plugin.onload();

    expect(plugin.featureComponent._loaded).toBe(true);
  });

  it('should load normally when the conflicting plugin is not installed at all', async () => {
    const plugin = new ConflictedPlugin(app, manifest);

    await plugin.onload();

    expect(plugin.featureComponent._loaded).toBe(true);
  });

  // The mock refuses to read `manifests` until it has been assigned, so the whole record is supplied
  // rather than mutated in place.
  function installConflictingPlugin(version: string): void {
    app.plugins.enabledPlugins.add(CONFLICTING_PLUGIN_ID);
    const manifests: AppOriginal['plugins']['manifests'] = {};
    Object.setPrototypeOf(manifests, null);
    manifests[CONFLICTING_PLUGIN_ID] = castTo<PluginManifest>({
      id: CONFLICTING_PLUGIN_ID,
      version
    });
    app.plugins.manifests = manifests;
  }
});

describe('the dependency gate', () => {
  class GatedCommandHandler extends FileCommandHandler {
    protected override canExecuteFile(): boolean {
      return true;
    }

    protected override async executeFile(): Promise<void> {
      await noopAsync();
    }
  }

  class DependentPlugin extends TestPlugin {
    public readonly featureComponent = new ComponentEx();

    protected override getPluginDependencies(): PluginDependency[] {
      return [{
        apiVersionRange: '^1',
        pluginId: 'required-plugin',
        pluginName: 'Required Plugin',
        reason: 'Does the thing.'
      }];
    }

    protected override onloadImpl(): void {
      this.addChild(this.featureComponent);
    }
  }

  class CommandRegisteringPlugin extends TestPlugin {
    protected override getPluginDependencies(): PluginDependency[] {
      return [{
        apiVersionRange: '^1',
        pluginId: 'required-plugin',
        pluginName: 'Required Plugin',
        reason: 'Does the thing.'
      }];
    }

    protected override async onloadImpl(): Promise<void> {
      await this.commandHandlerComponent.registerCommandHandlers(() => [
        new GatedCommandHandler({
          icon: 'gated-icon',
          id: 'gated-command',
          name: 'Gated Command'
        })
      ]);
    }
  }

  let apiRefValue: null | object;
  let fireApiRefChange: () => Promise<void>;

  beforeEach(() => {
    apiRefValue = {};
    fireApiRefChange = noopAsync;

    mockWatchPluginApi.mockImplementation(() => {
      const changeCallbacks: (() => Promise<void>)[] = [];
      fireApiRefChange = async (): Promise<void> => {
        for (const callback of changeCallbacks) {
          await callback();
        }
      };

      return castTo<unknown>({
        on: (_name: string, callback: () => Promise<void>) => {
          changeCallbacks.push(callback);
          return { asyncEventSource: { offref: vi.fn() } };
        },
        get value(): null | object {
          return apiRefValue;
        }
      });
    });
  });

  it('should not run onloadImpl while the dependency is missing, so the plugin registers nothing', async () => {
    apiRefValue = null;
    const plugin = new DependentPlugin(app, manifest);

    await plugin.onload();

    expect(plugin.featureComponent._loaded).toBe(false);
  });

  it('should not announce a load it never completed', async () => {
    apiRefValue = null;
    const callback = vi.fn();
    app.workspace.on(PLUGIN_LOADED_EVENT_NAME, callback);

    await new DependentPlugin(app, manifest).onload();

    expect(callback).not.toHaveBeenCalled();
  });

  it('should complete the load when the dependency arrives, with no restart', async () => {
    apiRefValue = null;
    const plugin = new DependentPlugin(app, manifest);
    await plugin.onload();

    apiRefValue = {};
    await fireApiRefChange();

    expect(plugin.featureComponent._loaded).toBe(true);
  });

  it('should tear the feature surface down when the dependency goes away, keeping the universal components', async () => {
    const plugin = new DependentPlugin(app, manifest);
    await plugin.onload();
    expect(plugin.featureComponent._loaded).toBe(true);

    apiRefValue = null;
    await fireApiRefChange();

    expect(plugin.featureComponent._loaded).toBe(false);

    // The notice component is what has to say the dependency went away, so it must have survived.
    expect(plugin.getNoticeComponent()._loaded).toBe(true);
  });

  it('should announce the departure when the dependency goes away', async () => {
    const callback = vi.fn();
    app.workspace.on(PLUGIN_UNLOADED_EVENT_NAME, callback);
    const plugin = new DependentPlugin(app, manifest);
    await plugin.onload();

    apiRefValue = null;
    await fireApiRefChange();

    expect(callback).toHaveBeenCalledWith(expect.objectContaining({ dependencyPluginIds: ['required-plugin'] }));
  });

  it('should rebuild the feature surface on a fresh wrapper when the dependency comes back', async () => {
    const plugin = new DependentPlugin(app, manifest);
    await plugin.onload();

    apiRefValue = null;
    await fireApiRefChange();
    apiRefValue = {};
    await fireApiRefChange();

    // A once-unloaded `ComponentEx` refuses new children, so a surface that came back on the SAME wrapper
    // could not have re-run `onloadImpl` at all. Its child being loaded again proves the wrapper is new.
    expect(plugin.featureComponent._loaded).toBe(true);
  });

  it('should remove a command registered from onloadImpl when the dependency goes away', async () => {
    const plugin = new CommandRegisteringPlugin(app, manifest);
    const removeCommandSpy = vi.spyOn(plugin, 'removeCommand');
    await plugin.onload();
    expect(removeCommandSpy).not.toHaveBeenCalled();

    apiRefValue = null;
    await fireApiRefChange();

    // Without this the command sits in the palette bound to a handler whose collaborators are gone.
    expect(removeCommandSpy).toHaveBeenCalledWith('gated-command');
  });

  it('should keep the unlock-active-note command while the surface is down, since it is universal', async () => {
    const plugin = new CommandRegisteringPlugin(app, manifest);
    const removeCommandSpy = vi.spyOn(plugin, 'removeCommand');
    await plugin.onload();

    apiRefValue = null;
    await fireApiRefChange();

    // The rescue for a note left locked is exactly what a blocked plugin must keep offering.
    expect(removeCommandSpy).not.toHaveBeenCalledWith('unlock-active-note');
  });

  it('should pair every gate cycle add with exactly one removal, so nothing accumulates', async () => {
    const plugin = new CommandRegisteringPlugin(app, manifest);
    const addCommandSpy = vi.spyOn(plugin, 'addCommand');
    const removeCommandSpy = vi.spyOn(plugin, 'removeCommand');
    await plugin.onload();

    apiRefValue = null;
    await fireApiRefChange();
    apiRefValue = {};
    await fireApiRefChange();
    apiRefValue = null;
    await fireApiRefChange();

    // Two cycles up, two down. Were the disposables piling up on the universal command component, the
    // second teardown would fire the first cycle registration as well and the counts would diverge.
    const gatedAddCount = addCommandSpy.mock.calls.filter(([command]) => command.id === 'gated-command').length;
    const gatedRemoveCount = removeCommandSpy.mock.calls.filter(([commandId]) => commandId === 'gated-command').length;
    expect(gatedAddCount).toBe(2);
    expect(gatedRemoveCount).toBe(2);
  });

  describe('registrations made on the plugin itself', () => {
    // `Plugin.load` answers a promise at runtime, though `obsidian.d.ts` types it `void`.
    async function loadPlugin(plugin: PluginBase): Promise<void> {
      await castTo<AsyncLoadable>(plugin).load();
    }

    class ViewRegisteringPlugin extends DependentPlugin {
      public readonly cleanup = vi.fn();

      protected override onloadImpl(): void {
        super.onloadImpl();
        this.register(this.cleanup);
        this.registerView('gated-view', () => castTo<View>({}));
        this.registerExtensions(['gated-extension'], 'gated-view');
      }
    }

    it('should undo them when the gate closes, so the next onloadImpl can make them again', async () => {
      const plugin = new ViewRegisteringPlugin(app, manifest);
      await plugin.onload();
      expect(app.viewRegistry.getTypeByExtension('gated-extension')).toBe('gated-view');

      for (let cycle = 1; cycle <= 2; cycle++) {
        apiRefValue = null;
        await fireApiRefChange();
        expect(plugin.cleanup).toHaveBeenCalledTimes(cycle);
        expect(app.viewRegistry.getViewCreatorByType('gated-view')).toBeUndefined();
        expect(app.viewRegistry.getTypeByExtension('gated-extension')).toBeUndefined();

        apiRefValue = {};
        await fireApiRefChange();
        expect(app.viewRegistry.getViewCreatorByType('gated-view')).toBeDefined();
        expect(app.viewRegistry.getTypeByExtension('gated-extension')).toBe('gated-view');
      }
    });

    it('should keep a cleanup registered while the surface is down until the plugin unloads', async () => {
      apiRefValue = null;
      const plugin = new DependentPlugin(app, manifest);
      await loadPlugin(plugin);
      const cleanup = vi.fn();
      plugin.register(cleanup);

      apiRefValue = {};
      await fireApiRefChange();
      apiRefValue = null;
      await fireApiRefChange();
      expect(cleanup).not.toHaveBeenCalled();

      plugin.unload();
      expect(cleanup).toHaveBeenCalledOnce();
    });

    it('should keep the stylesheet Obsidian loads after the plugin until the plugin unloads', async () => {
      const cleanup = vi.fn();
      const pluginPrototype = castTo<StylesheetLoader>(Object.getPrototypeOf(PluginBase.prototype));
      // The mock models no `loadCSS`. Like Obsidian `1.16.2`'s, this one registers the removal after an await.
      pluginPrototype.loadCSS = async function loadCSS(this: Plugin): Promise<void> {
        await noopAsync();
        this.register(cleanup);
      };
      try {
        const plugin = new DependentPlugin(app, manifest);
        await loadPlugin(plugin);
        await plugin.loadCSS();

        apiRefValue = null;
        await fireApiRefChange();
        expect(cleanup).not.toHaveBeenCalled();

        plugin.unload();
        expect(cleanup).toHaveBeenCalledOnce();
      } finally {
        delete pluginPrototype.loadCSS;
      }
    });

    it('should not remove a universal command added back while the surface is up when the gate closes', async () => {
      const removal = vi.fn();
      class CommandCleanupPlugin extends DependentPlugin {
        // Like Obsidian `1.16.2`'s `Plugin.addCommand`, whose removal the mock does not model.
        public override addCommand(command: Command): Command {
          this.register(() => {
            removal(command.id);
          });
          return command;
        }
      }

      const plugin = new CommandCleanupPlugin(app, manifest);
      await loadPlugin(plugin);
      castTo<CommandRegistrarHolder>(plugin.getCommandHandlerComponent()).commandRegistrar.addCommand({ id: 'universal', name: 'Universal' });

      apiRefValue = null;
      await fireApiRefChange();
      expect(removal).not.toHaveBeenCalled();

      plugin.unload();
      expect(removal).toHaveBeenCalledWith('universal');
    });
  });

  it('should wait for the cleanups of the previous surface before reopening the gate', async () => {
    const deferred = createDeferred();
    const cleanup = vi.fn(() => deferred.promise);

    class CleanupDependentPlugin extends DependentPlugin {
      protected override onloadImpl(): void {
        super.onloadImpl();
        this.registerAsyncCleanup(cleanup);
      }
    }

    const plugin = new CleanupDependentPlugin(app, manifest);
    await plugin.onload();

    apiRefValue = null;
    await fireApiRefChange();
    expect(cleanup).toHaveBeenCalledOnce();

    apiRefValue = {};
    const reopenPromise = fireApiRefChange();
    await setTimeoutAsync(0);
    expect(plugin.featureComponent._loaded).toBe(false);

    deferred.resolve();
    await reopenPromise;
    expect(plugin.featureComponent._loaded).toBe(true);
  });
});

describe('async cleanup', () => {
  const cleanupManifest: PluginManifest = {
    ...manifest,
    id: 'cleanup-plugin'
  };

  class CleanupPlugin extends TestPlugin {
    public readonly cleanup = vi.fn<() => Promise<void>>(noopAsync);
    public readonly featureComponent = new ComponentEx();

    protected override onloadImpl(): void {
      this.addChild(this.featureComponent);
      this.registerAsyncCleanup(this.cleanup);
    }
  }

  class ShortTimeoutCleanupPlugin extends CleanupPlugin {
    protected override getAsyncCleanupTimeoutInMilliseconds(): number {
      return 10;
    }
  }

  it('should start the cleanup on unload and make the next instance wait for it', async () => {
    const deferred = createDeferred();
    const first = new CleanupPlugin(app, cleanupManifest);
    first.cleanup.mockReturnValue(deferred.promise);
    first.load();
    await vi.waitFor(() => {
      expect(first.featureComponent._loaded).toBe(true);
    });
    expect(first.cleanup).not.toHaveBeenCalled();

    first.unload();
    expect(first.cleanup).toHaveBeenCalledOnce();

    const second = new CleanupPlugin(app, cleanupManifest);
    const loadPromise = second.onload();
    await setTimeoutAsync(0);
    expect(second.featureComponent._loaded).toBe(false);

    deferred.resolve();
    await loadPromise;
    expect(second.featureComponent._loaded).toBe(true);
  });

  it('should not load its surface when unloaded while it waits for the previous cleanups', async () => {
    const deferred = createDeferred();
    const first = new CleanupPlugin(app, cleanupManifest);
    first.cleanup.mockReturnValue(deferred.promise);
    first.load();
    await vi.waitFor(() => {
      expect(first.featureComponent._loaded).toBe(true);
    });
    first.unload();

    const second = new CleanupPlugin(app, cleanupManifest);
    const onloadSpy = vi.spyOn(second, 'onload');
    second.load();
    const onloadImplSpy = vi.spyOn(castTo<OnloadImplHolder>(second), 'onloadImpl');
    const loadPromise = castTo<Promise<void>>(onloadSpy.mock.results[0]?.value);
    await setTimeoutAsync(0);
    second.unload();

    deferred.resolve();
    await loadPromise;
    expect(onloadImplSpy).not.toHaveBeenCalled();
    expect(second.featureComponent._loaded).toBe(false);
  });

  it('should load anyway, with a warning, when the previous cleanup outlives the timeout', async () => {
    const deferred = createDeferred();
    const warnSpy = vi.spyOn(console, 'warn');
    const first = new CleanupPlugin(app, cleanupManifest);
    first.cleanup.mockReturnValue(deferred.promise);
    first.load();
    await vi.waitFor(() => {
      expect(first.featureComponent._loaded).toBe(true);
    });
    first.unload();

    const second = new ShortTimeoutCleanupPlugin(app, cleanupManifest);
    await second.onload();

    expect(second.featureComponent._loaded).toBe(true);
    // Once: the first feature-surface load must not wait a second time for the cleanup `onload` already timed out on.
    expect(warnSpy.mock.calls.filter(([message]) => String(message).includes('did not finish'))).toEqual([
      ['Plugin cleanup-plugin: the previous instance\'s async cleanups did not finish in 10 ms; loading anyway.']
    ]);

    deferred.resolve();
    await expect(didPluginAsyncCleanupsSettle({ pluginId: 'cleanup-plugin' })).resolves.toBe(true);
  });

  describe('notices', () => {
    class NoDelayCleanupPlugin extends CleanupPlugin {
      protected override getAsyncCleanupNoticeDelayInMilliseconds(): number {
        return 0;
      }
    }

    class NoDelayShortTimeoutCleanupPlugin extends NoDelayCleanupPlugin {
      protected override getAsyncCleanupTimeoutInMilliseconds(): number {
        return 50;
      }
    }

    async function unloadWithPendingCleanup(cleanupPromise: Promise<void>): Promise<void> {
      const first = new CleanupPlugin(app, cleanupManifest);
      first.cleanup.mockReturnValue(cleanupPromise);
      first.load();
      await vi.waitFor(() => {
        expect(first.featureComponent._loaded).toBe(true);
      });
      first.unload();
    }

    interface NoticeRecorder {
      readonly hidden: string[];
      readonly shown: string[];
    }

    function spyOnNotices(): NoticeRecorder {
      const constructorSpy = vi.spyOn(Notice.prototype, 'constructor__');
      const hideSpy = vi.spyOn(Notice.prototype, 'hide');
      return {
        get hidden(): string[] {
          return castTo<Notice[]>(hideSpy.mock.contexts).map((notice) => notice.messageEl.textContent);
        },
        get shown(): string[] {
          return castTo<Notice[]>(constructorSpy.mock.contexts).map((notice) => notice.messageEl.textContent);
        }
      };
    }

    it('should show no notice when the previous cleanup settles before the delay', async () => {
      const deferred = createDeferred();
      await unloadWithPendingCleanup(deferred.promise);
      const notices = spyOnNotices();

      const second = new CleanupPlugin(app, cleanupManifest);
      const loadPromise = second.onload();
      await setTimeoutAsync(0);
      deferred.resolve();
      await loadPromise;
      await setTimeoutAsync(DEFAULT_PLUGIN_ASYNC_CLEANUP_NOTICE_DELAY_IN_MILLISECONDS + 50);

      expect(notices.shown.filter((text) => text.includes('load paused'))).toEqual([]);
    });

    it('should show the paused notice past the delay and hide it once the cleanup settles', async () => {
      const deferred = createDeferred();
      await unloadWithPendingCleanup(deferred.promise);
      const notices = spyOnNotices();

      const second = new NoDelayCleanupPlugin(app, cleanupManifest);
      const loadPromise = second.onload();
      await vi.waitFor(() => {
        expect(notices.shown).toEqual([expect.stringContaining('load paused')]);
      });
      expect(notices.shown[0]).toContain(cleanupManifest.name);
      expect(second.featureComponent._loaded).toBe(false);

      deferred.resolve();
      await loadPromise;

      expect(notices.hidden).toEqual([expect.stringContaining('load paused')]);
      expect(notices.shown.some((text) => text.includes('load pause timed out'))).toBe(false);
      expect(second.featureComponent._loaded).toBe(true);
    });

    it('should replace the paused notice with a timeout notice when the previous cleanup outlives the timeout', async () => {
      const deferred = createDeferred();
      await unloadWithPendingCleanup(deferred.promise);
      const notices = spyOnNotices();

      const second = new NoDelayShortTimeoutCleanupPlugin(app, cleanupManifest);
      await second.onload();

      expect(notices.hidden).toEqual([expect.stringContaining('load paused')]);
      expect(notices.shown.at(-1)).toContain('load pause timed out');
      expect(second.featureComponent._loaded).toBe(true);

      deferred.resolve();
      await expect(didPluginAsyncCleanupsSettle({ pluginId: 'cleanup-plugin' })).resolves.toBe(true);
    });
  });
});

function createDeferred(): Deferred {
  let resolve!: () => void;
  const promise = new Promise<void>((innerResolve) => {
    resolve = innerResolve;
  });
  return { promise, resolve };
}
