// @vitest-environment jsdom

/**
 * @file
 *
 * Tests for {@link CoreCommandReplacementComponent}.
 */

import type {
  InternalPlugin,
  InternalPlugins
} from '@obsidian-typings/obsidian-public-latest';
import type {
  App as AppOriginal,
  Command,
  EventRef,
  Notice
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

import type { CoreCommandReplacementSettingsComponent } from './core-command-replacement-component.ts';
import type {
  PluginNoticeComponent,
  PluginNoticeComponentShowNoticeOptions
} from './plugin-notice-component.ts';

import { createNoticeButtons } from '../notice-buttons.ts';
import {
  CORE_COMMAND_REPLACEMENT_RECORD_KEY,
  CoreCommandReplacementComponent,
  parseCoreCommandReplacementRecord
} from './core-command-replacement-component.ts';
import { PluginNoticeMode } from './plugin-notice-component.ts';

interface CommandsStub {
  readonly commands: Record<string, Command>;
  readonly findCommand: AppOriginal['commands']['findCommand'];
  readonly listCommands: AppOriginal['commands']['listCommands'];
}

interface ComponentContext {
  readonly component: CoreCommandReplacementComponent;
  readonly hide: ReturnType<typeof vi.fn>;
  readonly onActivate: ReturnType<typeof vi.fn>;
  readonly onDeactivate: ReturnType<typeof vi.fn>;
  readonly setLibraryRecordValue: ReturnType<typeof vi.fn>;
  readonly showNotice: ReturnType<typeof vi.fn>;
  readonly turnOn: ReturnType<typeof vi.fn>;
}

interface CorePluginStub {
  readonly disable: ReturnType<typeof vi.fn>;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Tests toggle the core plugin state between checks.
  enabled: boolean;
}

interface CreateComponentOptions {
  readonly corePluginId?: 'note-composer' | null;
  readonly hasCorePlugin?: boolean;
  readonly hasHooks?: boolean;
  readonly libraryRecordValue?: unknown;
  readonly pluginId?: string;
  readonly pluginName?: string;
}

const PLUGIN_ID = 'my-plugin';
const PLUGIN_NAME = 'My Plugin';
const CORE_COMMAND_ID = 'note-composer:open';
const PLUGIN_COMMAND_ID = 'open';
const FULL_PLUGIN_COMMAND_ID = `${PLUGIN_ID}:${PLUGIN_COMMAND_ID}`;

let buttonInstances: ButtonComponentOriginal[];
let commands: CommandsStub;
let corePlugin: CorePluginStub;
let corePluginChangeCallbacks: (() => void)[];
let isEnabled: boolean;

beforeEach(() => {
  buttonInstances = [];
  corePluginChangeCallbacks = [];
  isEnabled = false;
  corePlugin = { disable: vi.fn(), enabled: true };
  const registry: Record<string, Command> = {
    [CORE_COMMAND_ID]: { id: CORE_COMMAND_ID, name: 'Note composer: Merge current file with another file...' },
    [FULL_PLUGIN_COMMAND_ID]: { id: FULL_PLUGIN_COMMAND_ID, name: 'My Plugin: Open' },
    'other:command': { id: 'other:command', name: 'Other' }
  };
  commands = {
    commands: registry,
    findCommand(commandId: string): Command | undefined {
      return registry[commandId];
    },
    listCommands(): Command[] {
      return Object.values(registry);
    }
  };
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

function clickButton(text: string): void {
  const button = buttonInstances.find((instance) => instance.buttonEl.textContent === text);
  if (!button) {
    throw new Error(`No ${text} button.`);
  }
  castTo<ButtonComponent>(button).simulateClick__();
}

function createComponent(options: CreateComponentOptions = {}): ComponentContext {
  const hide = vi.fn();
  const showNotice = vi.fn((_message: DocumentFragment | string, noticeOptions?: PluginNoticeComponentShowNoticeOptions) => {
    createNoticeButtons({ buttons: noticeOptions?.buttons ?? [], hideNotice: hide });
    return castTo<Notice>({ hide });
  });
  const setLibraryRecordValue = vi.fn().mockResolvedValue(undefined);
  const turnOn = vi.fn(() => {
    isEnabled = true;
    return noopAsync();
  });
  const onActivate = vi.fn();
  const onDeactivate = vi.fn();

  const app = strictProxy<AppOriginal>({
    commands: castTo<AppOriginal['commands']>(commands),
    internalPlugins: strictProxy<InternalPlugins>({
      getPluginById: castTo<InternalPlugins['getPluginById']>(() => options.hasCorePlugin === false ? null : castTo<InternalPlugin<unknown>>(corePlugin)),
      on: castTo<InternalPlugins['on']>((_name: string, callback: () => void): EventRef => {
        corePluginChangeCallbacks.push(callback);
        // eslint-disable-next-line unicorn/name-replacements -- Obsidian's EventRef shape names its emitter `e`, which Component.unload reads.
        return castTo<EventRef>({ e: { offref: vi.fn() } });
      })
    })
  });

  const pluginSettingsComponent = strictProxy<CoreCommandReplacementSettingsComponent>({
    getLibraryRecordValue: (key: string) => {
      expect(key).toBe(CORE_COMMAND_REPLACEMENT_RECORD_KEY);
      return options.libraryRecordValue;
    },
    setLibraryRecordValue,
    whenLoadedFromFile: () => noopAsync()
  });

  const corePluginId = options.corePluginId === null ? undefined : options.corePluginId ?? 'note-composer';
  const component = new CoreCommandReplacementComponent({
    app,
    ...(corePluginId !== undefined && { corePluginId }),
    featureName: 'Note composer',
    isEnabledProvider: (): boolean => isEnabled,
    ...(options.hasHooks !== false && { onActivate, onDeactivate }),
    pluginId: options.pluginId ?? PLUGIN_ID,
    pluginName: options.pluginName ?? PLUGIN_NAME,
    pluginNoticeComponent: castTo<PluginNoticeComponent>({ showNotice }),
    pluginSettingsComponentProvider: (): CoreCommandReplacementSettingsComponent => pluginSettingsComponent,
    replacementId: 'note-composer',
    replacements: [{ coreCommandId: CORE_COMMAND_ID, pluginCommandId: PLUGIN_COMMAND_ID }],
    turnOn
  });

  return { component, hide, onActivate, onDeactivate, setLibraryRecordValue, showNotice, turnOn };
}

function getNoticeText(showNotice: ReturnType<typeof vi.fn>): string {
  const fragment = castTo<DocumentFragment>(showNotice.mock.calls[0]?.[0]);
  const div = createDiv();
  div.append(fragment);
  return div.textContent;
}

function listIds(): string[] {
  return commands.listCommands().map((command) => command.id);
}

async function loadComponent(options: CreateComponentOptions = {}): Promise<ComponentContext> {
  const context = createComponent(options);
  context.component.load();
  await waitForAllAsyncOperations();
  return context;
}

describe('CoreCommandReplacementComponent', () => {
  it('should leave the commands untouched while the setting is off', async () => {
    const { component, onActivate } = await loadComponent({ libraryRecordValue: { 'note-composer': { isAnswered: true } } });

    expect(component.isActive).toBe(false);
    expect(commands.findCommand(CORE_COMMAND_ID)?.id).toBe(CORE_COMMAND_ID);
    expect(listIds()).toContain(CORE_COMMAND_ID);
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('should answer the built-in id with the plugin command and hide the duplicate while on', async () => {
    isEnabled = true;
    const { component, onActivate, showNotice } = await loadComponent();

    expect(component.isActive).toBe(true);
    expect(commands.findCommand(CORE_COMMAND_ID)?.id).toBe(FULL_PLUGIN_COMMAND_ID);
    expect(commands.findCommand('other:command')?.id).toBe('other:command');
    expect(listIds()).toStrictEqual([FULL_PLUGIN_COMMAND_ID, 'other:command']);
    expect(onActivate).toHaveBeenCalledOnce();
    expect(showNotice).not.toHaveBeenCalled();
  });

  it('should fall back to the built-in command while the plugin command is not registered', async () => {
    isEnabled = true;
    Reflect.deleteProperty(commands.commands, FULL_PLUGIN_COMMAND_ID);
    await loadComponent();

    expect(commands.findCommand(CORE_COMMAND_ID)?.id).toBe(CORE_COMMAND_ID);
    expect(listIds()).toContain(CORE_COMMAND_ID);
  });

  it('should follow the setting on refresh and restore everything on unload', async () => {
    const { component, onActivate, onDeactivate } = await loadComponent({ libraryRecordValue: { 'note-composer': { isAnswered: true } } });

    isEnabled = true;
    component.refresh();
    component.refresh();
    expect(onActivate).toHaveBeenCalledOnce();
    expect(commands.findCommand(CORE_COMMAND_ID)?.id).toBe(FULL_PLUGIN_COMMAND_ID);

    isEnabled = false;
    component.refresh();
    expect(onDeactivate).toHaveBeenCalledOnce();
    expect(commands.findCommand(CORE_COMMAND_ID)?.id).toBe(CORE_COMMAND_ID);

    isEnabled = true;
    component.refresh();
    component.unload();
    expect(onDeactivate).toHaveBeenCalledTimes(2);
    expect(commands.findCommand(CORE_COMMAND_ID)?.id).toBe(CORE_COMMAND_ID);
    expect(listIds()).toContain(CORE_COMMAND_ID);

    component.refresh();
    expect(component.isActive).toBe(false);
  });

  it('should work without hooks', async () => {
    isEnabled = true;
    const { component } = await loadComponent({ hasHooks: false });
    expect(component.isActive).toBe(true);
    component.unload();
    expect(component.isActive).toBe(false);
  });

  it('should leave a built-in command another plugin already replaces, and say so', async () => {
    isEnabled = true;
    const first = await loadComponent();
    const second = await loadComponent({ pluginId: 'other-plugin', pluginName: 'Other Plugin' });

    expect(commands.findCommand(CORE_COMMAND_ID)?.id).toBe(FULL_PLUGIN_COMMAND_ID);
    expect(second.showNotice).toHaveBeenCalledExactlyOnceWith(expect.anything(), { mode: PluginNoticeMode.Separate, shouldAutoHide: false });
    expect(getNoticeText(second.showNotice)).toBe(
      `${PLUGIN_NAME} already replaces the built-in command ${CORE_COMMAND_ID}, so Other Plugin leaves it to that plugin.`
    );

    first.component.unload();
    second.component.refresh();
    expect(commands.findCommand(CORE_COMMAND_ID)?.id).toBe(CORE_COMMAND_ID);

    second.component.unload();
    const third = await loadComponent({ pluginId: 'other-plugin', pluginName: 'Other Plugin' });
    expect(third.showNotice).not.toHaveBeenCalled();
    third.component.unload();
  });

  it('should keep an ownership another plugin took after this one released it', async () => {
    isEnabled = true;
    const first = await loadComponent();
    first.component.unload();
    const second = await loadComponent({ pluginId: 'other-plugin', pluginName: 'Other Plugin' });
    first.component.load();
    await waitForAllAsyncOperations();
    expect(first.showNotice).toHaveBeenCalledOnce();
    second.component.unload();
  });

  it('should offer the three-way choice once when the built-in feature is on and the setting is off', async () => {
    const { showNotice } = await loadComponent();

    expect(showNotice).toHaveBeenCalledOnce();
    expect(showNotice.mock.calls[0]?.[1]).toMatchObject({ shouldHideOnClick: false });
    expect(buttonInstances.map((button) => button.buttonEl.textContent)).toStrictEqual([
      'Replace the built-in Note composer (recommended)',
      'Disable the built-in Note composer',
      'Keep both'
    ]);
  });

  it('should not offer when the offer was answered', async () => {
    const { showNotice } = await loadComponent({ libraryRecordValue: { 'note-composer': { isAnswered: true } } });
    expect(showNotice).not.toHaveBeenCalled();
  });

  it('should not offer while the built-in feature is off, and offer when it turns on', async () => {
    corePlugin.enabled = false;
    const { showNotice } = await loadComponent();
    expect(showNotice).not.toHaveBeenCalled();

    corePlugin.enabled = true;
    for (const callback of corePluginChangeCallbacks) {
      callback();
    }
    await waitForAllAsyncOperations();
    expect(showNotice).toHaveBeenCalledOnce();
  });

  it('should not offer for a core plugin this Obsidian does not know', async () => {
    const context = await loadComponent({ hasCorePlugin: false });
    expect(context.showNotice).not.toHaveBeenCalled();

    context.component.showOffer();
    expect(buttonInstances.map((button) => button.buttonEl.textContent)).toStrictEqual([
      'Replace the built-in Note composer (recommended)',
      'Keep both'
    ]);
  });

  it('should not offer once unloaded', async () => {
    const context = createComponent();
    context.component.load();
    context.component.unload();
    await waitForAllAsyncOperations();
    expect(context.showNotice).not.toHaveBeenCalled();
  });

  it('should offer for an app command with no Disable button', async () => {
    const { showNotice } = await loadComponent({ corePluginId: null });
    expect(showNotice).toHaveBeenCalledOnce();
    expect(getNoticeText(showNotice)).toContain(`${PLUGIN_NAME} can replace the built-in Note composer`);
    expect(buttonInstances.map((button) => button.buttonEl.textContent)).toStrictEqual([
      'Replace the built-in Note composer (recommended)',
      'Keep both'
    ]);
  });

  it('should turn the setting on and activate on Replace', async () => {
    const { component, hide, setLibraryRecordValue, turnOn } = await loadComponent({ libraryRecordValue: { other: { isAnswered: true } } });

    clickButton('Replace the built-in Note composer (recommended)');
    await waitForAllAsyncOperations();

    expect(hide).toHaveBeenCalledOnce();
    expect(turnOn).toHaveBeenCalledOnce();
    expect(component.isActive).toBe(true);
    expect(setLibraryRecordValue).toHaveBeenCalledWith(CORE_COMMAND_REPLACEMENT_RECORD_KEY, {
      'note-composer': { isAnswered: true },
      'other': { isAnswered: true }
    });
  });

  it('should disable the core plugin on Disable', async () => {
    const { setLibraryRecordValue } = await loadComponent();

    clickButton('Disable the built-in Note composer');
    await waitForAllAsyncOperations();

    expect(corePlugin.disable).toHaveBeenCalledWith(true);
    expect(setLibraryRecordValue).toHaveBeenCalledWith(CORE_COMMAND_REPLACEMENT_RECORD_KEY, { 'note-composer': { isAnswered: true } });
  });

  it('should only record the answer on Keep both', async () => {
    const { component, setLibraryRecordValue, turnOn } = await loadComponent();

    clickButton('Keep both');
    await waitForAllAsyncOperations();

    expect(turnOn).not.toHaveBeenCalled();
    expect(corePlugin.disable).not.toHaveBeenCalled();
    expect(component.isActive).toBe(false);
    expect(setLibraryRecordValue).toHaveBeenCalledWith(CORE_COMMAND_REPLACEMENT_RECORD_KEY, { 'note-composer': { isAnswered: true } });
  });

  it('should name the setting and describe the commands it takes over', () => {
    const { component } = createComponent();
    expect(component.getSettingName()).toBe('Replace the built-in Note composer');
    const div = createDiv();
    div.append(component.getSettingDescription());
    expect(div.textContent).toBe(
      'The hotkeys of the built-in commands Note composer: Merge current file with another file... open this plugin\'s commands instead, and the built-in commands leave the command palette. The Hotkeys settings still list them.'
    );
  });

  it('should name a built-in command by its id when it is not registered', () => {
    Reflect.deleteProperty(commands.commands, CORE_COMMAND_ID);
    const { component } = createComponent();
    const div = createDiv();
    div.append(component.getSettingDescription());
    expect(div.textContent).toContain(CORE_COMMAND_ID);
  });
});

describe('parseCoreCommandReplacementRecord', () => {
  it('should drop malformed parts', () => {
    expect(parseCoreCommandReplacementRecord(null)).toStrictEqual({});
    expect(parseCoreCommandReplacementRecord('x')).toStrictEqual({});
    expect(parseCoreCommandReplacementRecord({ a: { isAnswered: true }, b: null, c: { isAnswered: 'yes' } })).toStrictEqual({
      a: { isAnswered: true },
      c: {}
    });
  });
});
