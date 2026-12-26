---
title: Core Command Replacement
description: Let a plugin's commands take over built-in Obsidian commands, keeping the user's hotkeys and hiding the duplicates from the command palette.
---

A plugin that builds a better version of a built-in feature, such as a quick switcher that also matches aliases, leaves the user with two commands that do almost the same thing. The user's muscle memory and hotkeys still open the built-in one. `CoreCommandReplacementComponent` lets the plugin take the built-in commands over, behind one setting that is off by default:

1. every hotkey on a built-in command opens the plugin's command instead, whether it is the default hotkey or one the user set,
2. the built-in commands leave the command palette, so it lists no duplicate,
3. the Hotkeys settings still list the built-in commands and their hotkeys, so the user can see and change them.

Turning the setting off puts everything back.

## Using it

<!-- snippet-check: context declare const pluginNoticeComponent: import('@mnaoumov/obsidian-lib/components/plugin-notice-component').PluginNoticeComponent; -->
<!-- snippet-check: context declare const pluginSettingsComponent: import('@mnaoumov/obsidian-lib/components/core-command-replacement-component').CoreCommandReplacementSettingsComponent; -->
<!-- snippet-check: context declare const settings: { shouldReplaceQuickSwitcher: boolean }; -->
<!-- snippet-check: context declare function saveSettings(): Promise<void>; -->

```ts
import { CoreCommandReplacementComponent } from '@mnaoumov/obsidian-lib/components/core-command-replacement-component';
import { Plugin } from 'obsidian';

export class AliasSwitcherPlugin extends Plugin {
  public override onload(): void {
    this.addCommand({ callback: () => this.openSwitcher(), id: 'open', name: 'Open' });

    const replacement = new CoreCommandReplacementComponent({
      app: this.app,
      corePluginId: 'switcher',
      featureName: 'Quick switcher',
      isEnabledProvider: () => settings.shouldReplaceQuickSwitcher,
      pluginId: this.manifest.id,
      pluginName: this.manifest.name,
      pluginNoticeComponent,
      pluginSettingsComponentProvider: () => pluginSettingsComponent,
      replacementId: 'quick-switcher',
      replacements: [{ coreCommandId: 'switcher:open', pluginCommandId: 'open' }],
      turnOn: async () => {
        settings.shouldReplaceQuickSwitcher = true;
        await saveSettings();
      }
    });
    this.addChild(replacement);
  }

  private openSwitcher(): void {
    // ...
  }
}
```

`coreCommandId` is the built-in id as `app.commands.commands` keys it. `pluginCommandId` is the id the plugin passed to `addCommand`, without the `<pluginId>:` prefix Obsidian adds. When the plugin's command is not registered, the built-in command keeps working as before.

`corePluginId` names the core plugin that owns the commands. Leave it out for app commands that no core plugin owns, such as `editor:attach-file`.

## The setting

Every plugin names the setting the same way, and the component supplies the wording: `getSettingName()` returns `Replace the built-in <feature>`, and `getSettingDescription()` names the built-in commands it takes over. Call `refresh()` after the setting changes, so the patches follow it at once.

## The offer

While the built-in feature is on and the setting is off, the component shows one notice, once, offering:

1. **Replace the built-in feature** (recommended), which calls `turnOn` and activates the replacement,
2. **Disable the built-in feature**, only when `corePluginId` is set, which turns the core plugin off,
3. **Keep both**, which changes nothing.

Any answer is remembered in the plugin's `data.json`, under the library's reserved record, so the notice does not come back by itself. A settings button can show it again with `showOffer()`.

### Answering the offer in a test vault

A fresh vault has never answered the offer, so the notice covers the first screen of a screenshot or a film taken there. `createAnsweredCoreCommandReplacementData` builds the `data.json` content that marks the given offers answered, keyed by their `replacementId`. Write it to `.obsidian/plugins/<plugin id>/data.json` before Obsidian opens the vault, and the plugin reads it at its first load:

```ts
import { createAnsweredCoreCommandReplacementData } from '@mnaoumov/obsidian-lib/core-command-replacement-answers';

const dataJson = JSON.stringify(createAnsweredCoreCommandReplacementData(['quick-switcher']));
```

The module does not load `obsidian`, so a `Vitest` configuration or global setup can import it.

## What it does not cover

Obsidian resolves every hotkey with `app.commands.findCommand`, and the command palette lists `app.commands.listCommands()`; those are the two methods the component patches. Core menus and ribbon buttons call the core plugin directly, so the built-in note composer's file menu items and the quick switcher's ribbon button still open the built-in feature. A plugin that wants to hide those too does it in `onActivate` and undoes it in `onDeactivate`.

## Two plugins replacing the same command

Only one plugin replaces a given built-in command. The first one to activate owns it; a later one leaves that command alone and says so in a notice naming the owner. When the owner stops replacing it, the other plugin takes it over the next time it refreshes.
