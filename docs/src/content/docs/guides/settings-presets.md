---
title: Settings Presets
description: Give a plugin whose defaults do nothing a one-click start, with named presets, a Quick setup row in the settings and a first-run notice.
---

Some plugins do nothing until the user turns something on, because acting by default would be a surprise. A new user then installs the plugin, sees no effect, and has to read every setting. Presets close that gap: the defaults stay as they are, and one click gives a working plugin.

It is opt-in. A plugin whose defaults already work needs none of it.

## Declare the presets

Override `getPresets` in the plugin's settings component. A preset names only the settings it sets:

```ts
import type { SettingsPreset } from '@mnaoumov/obsidian-lib/settings-presets';

import { PluginSettingsComponentBase } from '@mnaoumov/obsidian-lib/components/plugin-settings-component';

class SampleSettings {
  public attachmentFolder = '';
  public shouldHandleRenames = false;
}

class SampleSettingsComponent extends PluginSettingsComponentBase<SampleSettings> {
  public override getPresets(): readonly SettingsPreset<SampleSettings>[] {
    return [{
      description: 'Renames attachments together with their note.',
      id: 'recommended',
      name: 'Recommended',
      settings: { shouldHandleRenames: true }
    }];
  }
}
```

1. **A preset is copied, never linked.** Its values go into the user's settings, and the plugin does not remember which preset they came from. A later release that changes a preset changes nobody's saved settings.
2. Every setting the preset leaves out keeps the user's value.
3. The plugin's own validation runs on the outcome first. When it refuses a value, nothing is changed and the user is told which setting refused it.
4. The settings are saved once.
5. With several presets, mark one with `isRecommended: true`. The only preset of a plugin is the recommended one without it.

The user sees each change as `Should handle renames: off → on`. The name comes from the property name and the value from its type. When the settings tab uses other words, override `getSettingDisplayName` and `getSettingValueText`.

## Add the Quick setup row

Put `quickSetupEx()` first in the settings tab:

<!-- snippet-check: context interface SampleSettings { shouldHandleRenames: boolean } -->

```ts
import type { SettingDefinitionItem } from 'obsidian';

import { PluginSettingsTabBase } from '@mnaoumov/obsidian-lib/plugin/plugin-settings-tab';

class SampleSettingsTab extends PluginSettingsTabBase<SampleSettings> {
  public override getSettingDefinitionItems(): SettingDefinitionItem[] {
    return [
      this.quickSetupEx()
      // The plugin's own settings follow.
    ];
  }
}
```

1. With one preset, the row is a `Use recommended settings` button. With several, it is a dropdown, the description of the selected preset, and an `Apply` button. Selecting a preset changes nothing.
2. The button first shows which settings change, from what to what, and asks.
3. After that, the row has an `Undo` button. It puts the earlier values back, except for a setting the user has changed again since. The undo lasts until the plugin is unloaded.

A tab that builds its rows in `displayLegacy` calls `renderQuickSetup(new Setting(containerEl))` instead.

## Tell a new user once

Add a [FirstRunNoticeComponent](/obsidian-lib/api/components/first-run-notice-component/FirstRunNoticeComponent/) in `onloadImpl`:

<!-- snippet-check: context declare const pluginNoticeComponent: import('@mnaoumov/obsidian-lib/components/plugin-notice-component').PluginNoticeComponent; -->
<!-- snippet-check: context declare const pluginSettingsComponent: import('@mnaoumov/obsidian-lib/components/plugin-settings-component').PluginSettingsComponentBase<object>; -->
<!-- snippet-check: context declare const plugin: import('obsidian').Plugin; -->

```ts
import { FirstRunNoticeComponent } from '@mnaoumov/obsidian-lib/components/first-run-notice-component';

plugin.addChild(
  new FirstRunNoticeComponent({
    app,
    pluginId: plugin.manifest.id,
    pluginNoticeComponent,
    pluginSettingsComponent
  })
);
```

1. The notice has two buttons, `Use recommended settings` and `Go to settings`, and stays until the user acts on it or closes it.
2. It shows on a first install only, when `data.json` is proven to be missing. A file that exists but could not be read is not a first install, so its owner never sees the notice.
3. It shows once, and nothing is stored for that: the first load writes `data.json`, so the next one finds it.
4. The first button applies the recommended preset in one click, then lists what changed, with an `Undo` button. When the user has already changed one of those settings, it shows the changes and asks first. With several presets and none marked, it asks which one to use.
5. A plugin with no presets gets the `Go to settings` button alone.
6. Pass `message` to say something of your own, for example to a user whose older version behaved differently.

## Apply a preset from your own code

The settings component does the work, so a command can use it too: `getPresetChanges(preset)` lists what would change, `applyPreset(preset)` applies it, `undoPreset()` reverts the last one, and `canUndoPreset` says whether there is anything to revert.
