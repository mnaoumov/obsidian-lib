import type { DisposableEx } from '@mnaoumov/typescript-lib/disposable';
import type {
  Plugin,
  PluginSettingTab
} from 'obsidian';

import { CallbackDisposable } from '@mnaoumov/typescript-lib/disposable';
import { noop } from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { CommandHandlerComponent } from '../command-handlers/command-handler-component.ts';
import type { ChangelogNoticeController } from '../plugin/changelog-notice-controller.ts';

import { ShowChangelogOn } from '../changelog-notice.ts';
import { PluginSettingsTabBase } from '../plugin/plugin-settings-tab.ts';
import { ChangelogNoticeComponent } from './changelog-notice-component.ts';
import { PluginSettingsTabComponent } from './plugin-settings-tab-component.ts';

interface PluginWithSettingsModal {
  readonly plugin: Plugin;
  readonly pluginTabs: PluginSettingTab[];
}

describe('PluginSettingsTabComponent', () => {
  function createMockPlugin(): Plugin {
    return strictProxy<Plugin>({
      addSettingTab: vi.fn(),
      app: { workspace: { onLayoutReady: vi.fn() } },
      manifest: { id: 'sample-plugin', name: 'Sample Plugin', version: '1.0.0' }
    });
  }

  function createMockSettingsTab(): PluginSettingTab {
    return strictProxy<PluginSettingTab>({});
  }

  it('should register settings tab on load', () => {
    const plugin = createMockPlugin();
    const pluginSettingsTab = createMockSettingsTab();
    const component = new PluginSettingsTabComponent({
      plugin,
      pluginSettingsTab
    });

    component.load();

    expect(plugin.addSettingTab).toHaveBeenCalledWith(pluginSettingsTab);
  });

  function createPluginWithSettingsModal(): PluginWithSettingsModal {
    const pluginTabs: PluginSettingTab[] = [];
    const plugin = castTo<Plugin>({
      addSettingTab: vi.fn(),
      app: {
        setting: {
          addSettingTab: vi.fn((tab: PluginSettingTab) => {
            pluginTabs.push(tab);
          }),
          removeSettingTab: vi.fn((tab: PluginSettingTab) => {
            pluginTabs.splice(pluginTabs.indexOf(tab), 1);
          })
        },
        workspace: { onLayoutReady: vi.fn() }
      },
      manifest: { id: 'sample-plugin', name: 'Sample Plugin', version: '1.0.0' }
    });
    return { plugin, pluginTabs };
  }

  it('should add the tab through the settings modal on each load and remove it on each unload', () => {
    const { plugin, pluginTabs } = createPluginWithSettingsModal();
    const pluginSettingsTab = createMockSettingsTab();
    const component = new PluginSettingsTabComponent({ plugin, pluginSettingsTab });

    for (let cycle = 0; cycle < 3; cycle++) {
      component.load();
      expect(pluginTabs).toEqual([pluginSettingsTab]);
      expect(plugin.settingTab).toBe(pluginSettingsTab);

      component.unload();
      expect(pluginTabs).toEqual([]);
      expect(plugin.settingTab).toBeUndefined();
    }

    expect(plugin.addSettingTab).not.toHaveBeenCalled();
  });

  it('should leave plugin.settingTab alone on unload when another tab replaced it', () => {
    const { plugin } = createPluginWithSettingsModal();
    const component = new PluginSettingsTabComponent({ plugin, pluginSettingsTab: createMockSettingsTab() });
    component.load();
    const otherTab = createMockSettingsTab();
    plugin.settingTab = otherTab;
    component.unload();
    expect(plugin.settingTab).toBe(otherTab);
  });

  function createLibraryTab(): PluginSettingsTabBase<object> {
    const tab = Object.create(PluginSettingsTabBase.prototype) as PluginSettingsTabBase<object>;
    Object.assign(tab, {
      attachChangelogNotice: vi.fn(() => changelogNoticeController),
      attachCommandSwitches: vi.fn(() => switches),
      detachChangelogNotice: vi.fn(),
      detachCommandSwitches: vi.fn()
    });
    return tab;
  }

  const switches = { isCommandShownInMenus: (): boolean => true, isCommandShownInPalette: (): boolean => true, onChanged: (): DisposableEx => new CallbackDisposable({ callback: noop }), shouldAddCommandsToSubmenu: true };
  const changelogNoticeController = strictProxy<ChangelogNoticeController>({});

  function createCommandHandlerComponent(): CommandHandlerComponent {
    return strictProxy<CommandHandlerComponent>({ setCommandSwitches: vi.fn() });
  }

  it('should attach the command switches to a library tab and the command handler component, and detach them on unload', () => {
    const plugin = createMockPlugin();
    const pluginSettingsTab = createLibraryTab();
    const commandHandlerComponent = createCommandHandlerComponent();
    const component = new PluginSettingsTabComponent({ commandHandlerComponent, defaultShouldAddCommandsToSubmenu: false, plugin, pluginSettingsTab });

    component.load();
    expect(pluginSettingsTab.attachCommandSwitches).toHaveBeenCalledWith({ commandHandlerComponent, defaultShouldAddCommandsToSubmenu: false });
    expect(commandHandlerComponent.setCommandSwitches).toHaveBeenCalledWith(switches);

    component.unload();
    expect(pluginSettingsTab.detachCommandSwitches).toHaveBeenCalledOnce();
    expect(commandHandlerComponent.setCommandSwitches).toHaveBeenLastCalledWith(null);
  });

  it('should default the submenu to on', () => {
    const pluginSettingsTab = createLibraryTab();
    const commandHandlerComponent = createCommandHandlerComponent();
    new PluginSettingsTabComponent({ commandHandlerComponent, plugin: createMockPlugin(), pluginSettingsTab }).load();
    expect(pluginSettingsTab.attachCommandSwitches).toHaveBeenCalledWith({ commandHandlerComponent, defaultShouldAddCommandsToSubmenu: true });
  });

  it('should attach nothing when switched off, without a command handler component, or for a tab of another kind', () => {
    const offTab = createLibraryTab();
    const commandHandlerComponent = createCommandHandlerComponent();
    const off = new PluginSettingsTabComponent({ commandHandlerComponent, plugin: createMockPlugin(), pluginSettingsTab: offTab, shouldRegisterCommandSwitches: false });
    off.load();
    off.unload();
    expect(offTab.attachCommandSwitches).not.toHaveBeenCalled();

    const noHandlerTab = createLibraryTab();
    const noHandler = new PluginSettingsTabComponent({ plugin: createMockPlugin(), pluginSettingsTab: noHandlerTab });
    noHandler.load();
    noHandler.unload();
    expect(noHandlerTab.attachCommandSwitches).not.toHaveBeenCalled();

    const otherTab = createMockSettingsTab();
    const other = new PluginSettingsTabComponent({ commandHandlerComponent, plugin: createMockPlugin(), pluginSettingsTab: otherTab });
    other.load();
    other.unload();
    expect(commandHandlerComponent.setCommandSwitches).toHaveBeenCalledTimes(2);
    expect(commandHandlerComponent.setCommandSwitches).toHaveBeenCalledWith(null);
  });

  it('should attach the changelog notice to a library tab, with its default, and detach it on unload', () => {
    const pluginSettingsTab = createLibraryTab();
    const component = new PluginSettingsTabComponent({ plugin: createMockPlugin(), pluginSettingsTab });
    component.load();
    expect(pluginSettingsTab.attachChangelogNotice).toHaveBeenCalledWith({ changelogUrlProvider: undefined, defaultShowChangelogOn: ShowChangelogOn.MajorAndMinorUpdates, gitHubRepo: undefined });
    expect(component._children.some((child) => child instanceof ChangelogNoticeComponent)).toBe(true);
    component.unload();
    expect(pluginSettingsTab.detachChangelogNotice).toHaveBeenCalledOnce();

    const majorTab = createLibraryTab();
    const changelogUrlProvider = vi.fn(() => null);
    new PluginSettingsTabComponent({
      changelogUrlProvider,
      defaultShowChangelogOn: ShowChangelogOn.MajorUpdates,
      gitHubRepo: 'owner/repo',
      plugin: createMockPlugin(),
      pluginSettingsTab: majorTab
    }).load();
    expect(majorTab.attachChangelogNotice).toHaveBeenCalledWith({ changelogUrlProvider, defaultShowChangelogOn: ShowChangelogOn.MajorUpdates, gitHubRepo: 'owner/repo' });
  });

  it('should attach no changelog notice when switched off or for a tab of another kind', () => {
    const offTab = createLibraryTab();
    new PluginSettingsTabComponent({ plugin: createMockPlugin(), pluginSettingsTab: offTab, shouldShowChangelogNotice: false }).load();
    expect(offTab.attachChangelogNotice).not.toHaveBeenCalled();

    const other = new PluginSettingsTabComponent({ plugin: createMockPlugin(), pluginSettingsTab: createMockSettingsTab() });
    other.load();
    expect(other._children).toHaveLength(0);
  });
});
