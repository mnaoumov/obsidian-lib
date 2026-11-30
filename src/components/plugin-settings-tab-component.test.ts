import type {
  Plugin,
  PluginSettingTab
} from 'obsidian';

import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { CommandHandlerComponent } from '../command-handlers/command-handler-component.ts';

import { PluginSettingsTabBase } from '../plugin/plugin-settings-tab.ts';
import { PluginSettingsTabComponent } from './plugin-settings-tab-component.ts';

describe('PluginSettingsTabComponent', () => {
  function createMockPlugin(): Plugin {
    return strictProxy<Plugin>({
      addSettingTab: vi.fn()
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

  function createLibraryTab(): PluginSettingsTabBase<object> {
    const tab = Object.create(PluginSettingsTabBase.prototype) as PluginSettingsTabBase<object>;
    Object.assign(tab, {
      attachCommandSwitches: vi.fn(() => switches),
      detachCommandSwitches: vi.fn()
    });
    return tab;
  }

  const switches = { isCommandShownInMenus: (): boolean => true, shouldAddCommandsToSubmenu: true };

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
});
