---
title: Command Switches
description: Let users group your plugin's context-menu commands under one submenu entry, and show or hide each command in the menus and in the command palette.
---

A plugin that adds many commands to the editor, file and folder context menus can make those menus taller than the screen. Command switches give every plugin built on this library the same answer, with no settings code of its own: sections at the end of the settings tab, where the user

1. groups the plugin's context-menu commands under one entry that opens them as a submenu,
2. shows or hides each context-menu command,
3. shows or hides each command in the command palette,
4. hides every command at once with `Hide all in menus` or `Hide all in palette`, or puts every switch back on its default with `Reset`.

The two kinds of switch are independent:

1. A command hidden from the menus still runs from the command palette and its hotkeys. The menu switches govern the editor menu, the margin menu, the file and files menus, and the `Notebook Navigator` bridge.
2. A command hidden from the palette is taken out of Obsidian with `Plugin.removeCommand`, so its hotkeys do nothing and Obsidian's `Hotkeys` tab does not list it. Its menu items stay. Showing it adds it again, with its default hotkey, and a hotkey the user assigned works again too, because Obsidian keeps assigned hotkeys while the command is gone.

The sections, in order, each left out when it would be empty:

| Section | Rows |
| --- | --- |
| `Commands and menus` | The submenu switch, the three buttons, one switch per context-menu command. |
| `Commands in the command palette` | One switch per command. |
| `Community commands in the command palette` | One switch for each of `Report a bug`, `Request a feature` and `Start a discussion`. See [Community Commands](/obsidian-lib/guides/community-commands/). |

## Turn them on

Pass the plugin's `commandHandlerComponent` to the [PluginSettingsTabComponent](/obsidian-lib/api/components/plugin-settings-tab-component/PluginSettingsTabComponent/). Nothing else is needed: the option `shouldRegisterCommandSwitches` is `true` by default. Do it in every plugin that has commands: without it, a user cannot switch off a command the plugin adds.

<!-- snippet-check: context declare const plugin: import('obsidian').Plugin; -->
<!-- snippet-check: context declare const pluginSettingsTab: import('obsidian').PluginSettingTab; -->
<!-- snippet-check: context declare const commandHandlerComponent: import('@mnaoumov/obsidian-lib/command-handlers/command-handler-component').CommandHandlerComponent; -->

```ts
import { PluginSettingsTabComponent } from '@mnaoumov/obsidian-lib/components/plugin-settings-tab-component';

const settingsTabComponent = new PluginSettingsTabComponent({
  commandHandlerComponent,
  plugin,
  pluginSettingsTab
});
```

Inside a `PluginBase` subclass, `commandHandlerComponent` is `this.commandHandlerComponent`, and the component is added with `this.addChild(...)` in `onloadImpl`, as before.

The sections are added only when all three hold:

1. `shouldRegisterCommandSwitches` is not `false`,
2. a `commandHandlerComponent` is passed,
3. the tab extends `PluginSettingsTabBase`, which stores the switches.

Otherwise the tab and the menus are exactly what the plugin built. `shouldRegisterCommandSwitches: false` is the opt-out.

## The options

| Option | Default | Meaning |
| --- | --- | --- |
| `commandHandlerComponent` | none | The component whose registered commands the sections list. |
| `shouldRegisterCommandSwitches` | `true` | Whether to add the sections and apply the switches to the menus and the palette. |
| `defaultShouldAddCommandsToSubmenu` | `true` | Whether the commands are grouped under a submenu while the user has not chosen. |

## Which commands are listed

Every command registered through `CommandHandlerComponent.registerCommandHandlers` gets a palette switch. A handler puts its command in the community section by answering `true` from `isCommunityCommand()`, as every `OpenGitHubCommandHandler` does.

A command also gets a menu switch when its handler can add a context-menu item: an `EditorCommandHandler` that overrides `shouldAddToEditorMenu` or `shouldAddToViewportMenu`, or a file or folder handler that overrides one of its menu hooks. A handler can answer for itself by overriding `isMenuCommand()`.

A row is named after the command, as the palette shows it after the plugin name. Up to `13.1.0`, the row repeated the plugin name. The order does not matter: Obsidian keeps the rows it read when the tab was added, so the library refreshes the tab, search included, whenever a command is registered or removed later. Up to `13.1.0`, a command registered after the tab was added got no row.

## Which submenu answer wins

A handler decides whether to wrap its item in the submenu in this order:

1. the registering menu surface: the `Notebook Navigator` bridge forces it off, because it wraps every plugin in an entry of its own,
2. the user's command switches,
3. the handler's `shouldAddCommandToSubmenu` constructor option,
4. `getDefaultShouldAddCommandToSubmenu()`.

The submenu entry is the handler's menu section, which is the plugin name unless the handler sets `editorMenuSection`, `fileMenuSection` or `filesMenuSection`.

## Where they are stored

The switches live in the plugin's own `data.json`, under the reserved key `__obsidianLib`, so they sync like every other setting and need no key in the plugin's settings class:

```json
{
  "__obsidianLib": {
    "commandSwitches": {
      "hiddenCommandIds": ["extract-current-selection"],
      "hiddenPaletteCommandIds": ["report-bug"],
      "shouldAddCommandsToSubmenu": false
    }
  }
}
```

An absent field means the default, so `Reset` deletes the entry instead of writing the defaults. `PluginSettingsComponentBase` keeps the record through every load and save, includes it in `Export`, reads it back on `Import`, and clears it on `Reset to defaults`. `getLibraryRecordValue` and `setLibraryRecordValue` are its API, and its `libraryRecordChange` event fires whenever the record changes, which is how a switch synced from another device or imported from a file reaches the palette.
