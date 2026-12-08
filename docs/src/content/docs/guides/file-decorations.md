---
title: File Decorations
description: Show a badge, a color and a tooltip on File Explorer items, merged with the decorations of other plugins.
---

A plugin often knows something about a file that the File Explorer does not show: that it has unsaved changes elsewhere, how many tasks it holds, or that a check found a problem in it. `FileDecorationComponent` lets the plugin say so on the file's own row. You give it a provider, a function that answers a decoration for a file or folder, and the component draws it.

The idea comes from VS Code's `FileDecorationProvider`.

## A decoration

A decoration has three optional fields:

| Field | What it shows |
| --- | --- |
| `badge` | Short text at the end of the row, such as `M` or `3`. |
| `color` | A CSS color for the row's title and for this decoration's badge, such as `var(--color-orange)`. |
| `tooltip` | Text shown when the pointer is over this decoration's badge. |

The provider returns `null` for a file it has nothing to say about.

The File Explorer shows its own tooltip over the title, so a tooltip needs a badge to show on.

## Decorating files

<!-- snippet-check: context declare function countOpenTasks(file: TAbstractFile): number; -->

```ts
import type { TAbstractFile } from 'obsidian';

import { FileDecorationComponent } from '@mnaoumov/obsidian-lib/components/file-decoration-component';
import { Plugin } from 'obsidian';

export class TasksPlugin extends Plugin {
  public override onload(): void {
    const decorations = new FileDecorationComponent({
      app: this.app,
      provider: (file: TAbstractFile) => {
        const count = countOpenTasks(file);
        return count === 0 ? null : { badge: String(count), color: 'var(--color-orange)', tooltip: `${String(count)} open tasks` };
      }
    });
    this.addChild(decorations);

    this.registerEvent(this.app.metadataCache.on('changed', (file) => {
      decorations.refresh([file.path]);
    }));
  }
}
```

The provider is asked when an item is first drawn, when it is renamed, and when you call `refresh`. Call `refresh(paths)` whenever your answers change for those paths, or `refresh()` to ask again for every item. The provider must be quick and synchronous, because it runs while the File Explorer draws: compute what it needs in advance and keep it in memory.

Unloading the component removes its decorations from every item.

## Several plugins

Any number of plugins can decorate at once, each with its own component. Every decoration that has a badge adds its own badge, in its own color, with its own tooltip. The title takes the color of the first decoration that has one.

"First" is the [contribution order](/obsidian-lib/guides/contribution-order/), never the order the plugins loaded in: pass `order` (lower first, default `0`) and `contributorId` (default: your plugin id) to the constructor.

```ts
import { FileDecorationComponent } from '@mnaoumov/obsidian-lib/components/file-decoration-component';
import { Plugin } from 'obsidian';

export class ProblemsPlugin extends Plugin {
  public override onload(): void {
    this.addChild(new FileDecorationComponent({
      app: this.app,
      // Ahead of the others, so a problem colors the title.
      order: -10,
      provider: (file) => file.name.includes('  ') ? { badge: '!', color: 'var(--text-error)', tooltip: 'Two spaces in the name' } : null
    }));
  }
}
```

## How it works

Every File Explorer item keeps one element for its whole life. When a long list scrolls, the File Explorer detaches the elements of the items that leave the view and attaches them again when they come back, so a decoration drawn into an item's element stays with it. An item is drawn for the first time only when it first scrolls into view, and that is when its provider is first asked.

Every plugin bundles its own copy of this library, so two plugins could each patch the File Explorer and draw everything twice. Instead, the copies share one installation per window: the first component to load installs it, the others subscribe to it, and when its owner unloads, the next subscriber installs it again from its own copy.

The badges carry Obsidian's `tree-item-flair` classes, so they look like the extension tag Obsidian shows on files that are not notes, and they come before that tag.
