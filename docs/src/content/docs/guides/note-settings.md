---
title: Per-note settings
description: Let one note override a plugin's settings from a front matter mapping named after the plugin.
---

A plugin can let a single note override its settings. The note carries one front matter property, named after the plugin in camelCase, and its members have the same names as the plugin's settings:

```yaml
---
samplePlugin:
  initialLevel: 2
---
```

The helpers in `@mnaoumov/obsidian-lib/note-settings` build that key from the plugin's name, so no plugin writes it by hand, and they check every value before it reaches your code.

## Read the overrides

Pass the plugin's name and one type guard per setting a note can override. The result holds only the members the note sets to a valid value, so a plugin setting is the fallback:

```ts
import type { App } from 'obsidian';

import { getNoteSettings } from '@mnaoumov/obsidian-lib/note-settings';

interface SampleNoteSettings {
  readonly initialLevel: number;
}

function getInitialLevel(app: App, path: string, pluginName: string, defaultLevel: number): number {
  const noteSettings = getNoteSettings<SampleNoteSettings>({
    app,
    pathOrFile: path,
    pluginName,
    typeGuards: { initialLevel: isLevel }
  });
  return noteSettings.initialLevel ?? defaultLevel;
}

function isLevel(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0;
}

console.log(getInitialLevel(app, file.path, 'Sample Plugin', 1));
```

In a plugin, `pluginName` is `this.manifest.name`.

## Which function to call

1. `getNoteSettings` is synchronous and reads the metadata cache as it is now. Use it in a render or an event handler.
2. `getNoteSettingsSafe` is asynchronous. It saves an open editor of the note first and waits for matching metadata, as [`getFrontmatterSafe`](/obsidian-lib/guides/fresh-data-reads/) does. Use it in a command.
3. `extractNoteSettings` takes a front matter you already hold, for example one that `parseFrontmatter` read from text.

## What counts as an override

The user types these values by hand, so a wrong one is ignored rather than reported:

1. When the property is not a mapping, the note overrides nothing.
2. When a guard refuses a member, that member is left out and the others still count.
3. A member without a guard is never returned.

A setting that is itself a mapping stays nested under its own name. Give it a guard that accepts the mapping, and check its entries in your code if one wrong entry must not drop the rest. The nested object belongs to the metadata cache, so do not change it.

## How the key is built

`getNoteSettingsKey` from `@mnaoumov/obsidian-lib/note-settings-key` turns a plugin name into its key. That module imports nothing, so a lint rule or a build script can use it outside Obsidian.

| Plugin name | Key |
| --- | --- |
| `Nested Properties` | `nestedProperties` |
| `CodeScript Toolkit` | `codeScriptToolkit` |
| `Explorer Multi-Select` | `explorerMultiSelect` |
| `Embed HTML` | `embedHtml` |

The key follows the name, so renaming a plugin changes the key its users have in their notes.
