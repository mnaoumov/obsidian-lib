---
title: Contribution Order
description: Place your plugin's menu handlers, menu sections, status-bar items and editor suggests among other plugins' by an explicit order, never by load order.
---

Obsidian loads community plugins one at a time, in the order of `community-plugins.json`. That order changes whenever a user disables and enables a plugin again. Wherever several plugins add to one shared place, keeping their contributions in arrival order shows them in load order, so the result moves around for no reason the user can see.

Every shared place in this library takes an explicit order instead. A contribution has an `order` number, lower first, default `0`. Ties go by a contributor id, which defaults to the id of your plugin. So any set of contributions has exactly one order, whatever order the plugins loaded in.

Contributions made by an older copy of the library carry no order. They keep the place they had, and ordered contributions go in around them.

## Where the order applies

| Shared place | How you set the order | Default |
| --- | --- | --- |
| The File Explorer's vault-root menu (`FileExplorerRootMenuComponent`) | `order` and `contributorId` constructor params | `0`, your plugin id |
| A command handler's own menu section | Override `getMenuSectionOrder()` | `0`, your plugin id |
| Status-bar items (`AllWindowsStatusBarItemComponent`, `registerAllWindowsStatusBarItem`) | `order` and `contributorId` params | `0`, then `pluginId`, then your plugin id |
| File Explorer decorations (`FileDecorationComponent`): the badges, and which one colors the title | `order` and `contributorId` constructor params | `0`, your plugin id |
| Prioritized editor suggests (`prioritizeEditorSuggest`, `registerEditorSuggest` with `shouldPrioritize`) | `order` and `contributorId` params | `0`, your plugin id |
| The batched changelog notice | None: plugins are listed by name, then id | |

A section Obsidian declares itself, such as `action` or `danger`, keeps Obsidian's place. The order applies to sections Obsidian does not know, such as the section named after your plugin, which command handlers use by default.

A status-bar item is placed among the items of other plugins built on this library. Obsidian's own items, and items added with `Plugin.addStatusBarItem`, stay where they are.

A prioritized editor suggest is asked before every suggest that is not prioritized, Obsidian's own `[[` and `#` suggests included. Among prioritized suggests the order decides.

## Examples

Put the vault-root menu handler of your plugin ahead of the others:

```ts
import { FileExplorerRootMenuComponent } from '@mnaoumov/obsidian-lib/components/file-explorer-root-menu-component';
import { Plugin } from 'obsidian';

export class AlphaPlugin extends Plugin {
  public override onload(): void {
    this.addChild(new FileExplorerRootMenuComponent({
      app: this.app,
      handler: ({ menu }) => {
        menu.addItem((item) => item.setTitle('Alpha'));
      },
      order: -10
    }));
  }
}
```

Put a status-bar item after the items of other plugins:

```ts
import { registerAllWindowsStatusBarItem } from '@mnaoumov/obsidian-lib/components/all-windows-status-bar-item-component';
import { Plugin } from 'obsidian';

export class AlphaPlugin extends Plugin {
  public override onload(): void {
    registerAllWindowsStatusBarItem({
      app: this.app,
      component: this,
      order: 100,
      pluginId: this.manifest.id,
      render: ({ el }) => {
        el.setText('Alpha');
      }
    });
  }
}
```

## Why a number and not before or after

An order relative to another plugin, such as "before `beta-plugin`", names a plugin that may not be installed, and two such rules can contradict each other. A number needs no knowledge of the other plugins and always gives one order. To go between two plugins, pick a number between theirs.
