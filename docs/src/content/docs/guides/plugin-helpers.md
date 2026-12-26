---
title: Plugin Helpers
description: The `PluginBase` family - notices, settings components, settings tabs, the File Explorer root menu, syntax highlighting, and an `rmdir` guard - that a plugin builds on.
---

`@mnaoumov/obsidian-lib` provides some helpers to simplify your own Obsidian plugin.

- [Sample Plugin Extended](https://github.com/mnaoumov/obsidian-sample-plugin-extended) - sample with different technologies included.
- [create-obsidian-plugin](https://github.com/mnaoumov/create-obsidian-plugin) - creates a plugin from scratch.

> [!WARNING]
>
> Most of the functionality in this section is defined in `public/protected` methods, which is very easy to accidentally override incorrectly.
>
> <!-- snippet-check: skip pseudo-code: Alpha, Bravo, charlie and delta are placeholder names illustrating super calls, not library API -->
> ```ts
> class Alpha extends Bravo {
>   public override charlie(): void {
>     super.charlie(); // you should always add this call unless you have a very good reason not to.
>   }
>
>   public override async delta(): Promise<void> {
>     await super.delta(); // you should always add this call unless you have a very good reason not to.
>   }
> }
> ```
>
> If you omit `super` calls, you might introduce some difficult to catch bugs.
>
> Better add `super` calls every time and remove them only when you are sure it is not needed, or the compiler does not let you (e.g., for abstract methods).

The links below contains the full documentation. Here in the docs we mention only the most important ones.

## [FileExplorerRootMenuComponent](https://github.com/mnaoumov/obsidian-lib/blob/main/src/components/file-explorer-root-menu-component.ts)

The core File Explorer has two spots that stand for the vault root: the vault name at the top of the left sidebar, and the empty area below the file list. `FileExplorerRootMenuComponent` hands your handler the context menu of either spot just before it is shown, and tells you which spot it was.

```ts
import {
  FileExplorerRootMenuComponent,
  FileExplorerRootMenuSpot
} from '@mnaoumov/obsidian-lib/components/file-explorer-root-menu-component';
import { PluginBase } from '@mnaoumov/obsidian-lib/plugin/plugin';

export class FooPlugin extends PluginBase {
  protected override async onloadImpl(): Promise<void> {
    await super.onloadImpl();
    this.addChild(new FileExplorerRootMenuComponent({
      app: this.app,
      handler: ({ menu, spot }) => {
        menu.addItem((item) => item.setTitle(spot === FileExplorerRootMenuSpot.VaultName ? 'From the vault name' : 'From the empty area'));
      }
    }));
  }
}
```

- On the empty area, the menu is the root folder menu Obsidian opens there, after every `file-menu` handler has run.
- On the vault name, the menu is the one Obsidian opens there itself (`Show in system explorer`, `Copy path` on desktop), so no second menu appears. A menu that is still empty after every handler is not shown.
- `shouldPresentRootAsFolder: true` presents the root as an ordinary folder while its menu is built, so Obsidian and other plugins add the items they add to any folder. The items that must not act on the root (rename, delete, move, make a copy, search in folder) are removed again, and on the vault name the root folder menu replaces Obsidian's vault menu.
- Any number of these components, in any number of plugins, share one installation per app: one prototype patch and one listener, so every handler sees the same menu once.

## [PluginBase](https://github.com/mnaoumov/obsidian-lib/blob/main/src/plugin/plugin.ts)

`PluginBase` is a base class for plugins, that has some additional useful features to standard [Obsidian Plugin class](https://docs.obsidian.md/Reference/TypeScript+API/Plugin).

```ts
import { PluginBase } from '@mnaoumov/obsidian-lib/plugin/plugin';

export class FooPlugin extends PluginBase {
}
```

The most important methods to override:

- `onloadImpl()` - your load logic. Add child components here with `addChild()`; the universal components, such as `pluginNoticeComponent` and `consoleDebugComponent`, are already available. It runs again whenever the [dependency gate](/obsidian-lib/guides/cross-plugin-apis/) reopens, and everything it registered on the plugin, `registerView()` or `addRibbonIcon()` for example, is removed before that.
- `getPluginApis()`, `getPluginDependencies()`, `getPluginConflicts()` - declare the APIs the plugin publishes and the plugins it needs or conflicts with. See [Cross-plugin APIs](/obsidian-lib/guides/cross-plugin-apis/).
- `createTranslationsMap()` - supply the plugin's own translations, each language as an object or as a loader that is called only when that language is shown. See [Translations](/obsidian-lib/guides/translations/).

Three are public Obsidian methods that `PluginBase` already implements, so you rarely override them: `onload()`, `onExternalSettingsChange()` and `onunload()`. Settings are loaded and saved by the plugin's settings component, whose `onLoadSettings()` and `onSaveSettings()` hooks you override there; see the `PluginSettingsComponentBase` section below.

### Async cleanup across a reload

Obsidian's `onunload` is synchronous, and nothing awaits the work it starts. When a plugin is disabled and enabled again, reloaded, or updated while enabled, Obsidian unloads the old instance and immediately loads the new one. So teardown that finishes asynchronously, such as closing an IndexedDB connection, may still be running when the new instance opens the same database.

`registerAsyncCleanup()` solves that inside the ordinary lifecycle. The cleanup starts when the plugin's feature surface unloads. The next instance of the same plugin waits for it before it loads, and so does the feature surface when the dependency gate opens again. The wait is bounded by `getAsyncCleanupTimeoutInMilliseconds()`, 10 seconds by default; after that the plugin loads anyway, logs a warning and shows a notice saying so. A wait longer than `getAsyncCleanupNoticeDelayInMilliseconds()`, 500 milliseconds by default, shows a notice that the load is paused until the previous unload finishes, hidden again when it does; a shorter wait shows nothing. A cleanup that throws is printed and never stops the next load.

<!-- snippet-check: context declare function openDatabase(): Promise<IDBDatabase>; -->
<!-- snippet-check: context declare function waitForPendingTransactions(database: IDBDatabase): Promise<void>; -->

```ts
import { PluginBase } from '@mnaoumov/obsidian-lib/plugin/plugin';

export class FooPlugin extends PluginBase {
  protected override async onloadImpl(): Promise<void> {
    const database = await openDatabase();
    this.registerAsyncCleanup(async () => {
      await waitForPendingTransactions(database);
      database.close();
    });
  }
}
```

The pending cleanups are kept in the realm-wide shared state under the plugin id, so the wait works even when the old and new instances bundle different versions of this library. Outside `PluginBase`, `registerPluginAsyncCleanup({ component, pluginId, cleanup })` and `didPluginAsyncCleanupsSettle({ pluginId })` from `@mnaoumov/obsidian-lib/plugin/plugin-async-cleanup` are the two halves. An app restart needs neither, since the whole renderer goes away.

## [PluginNoticeComponent](https://github.com/mnaoumov/obsidian-lib/blob/main/src/components/plugin-notice-component.ts)

`this.pluginNoticeComponent` shows notices prefixed with the plugin name and tied to the plugin lifecycle. Prefer it over constructing an Obsidian `Notice` directly. It is a `protected` member of `PluginBase`, so reach it from inside your plugin class, or pass it to the components that need it.

```ts
import { PluginBase } from '@mnaoumov/obsidian-lib/plugin/plugin';

export class FooPlugin extends PluginBase {
  protected override onloadImpl(): void {
    this.pluginNoticeComponent.showNotice('Something happened');
  }
}
```

`showNotice(message, options?)` accepts these options:

- `mode` (default `PluginNoticeMode.Replace`): `Replace` takes the plugin's one notice slot and hides the notice that was in it; `Append` adds the message to the notice in the slot; `Separate` stands on its own, so no later notice hides it. Every notice is hidden on unload, except a permanent one.
- `shouldAutoHide` (default `true`): a notice hides by itself after ten seconds. It stays while the mouse is over it, starts its time again when the mouse leaves, and its time runs only while the window is visible. Pass `false` only for a notice that reports something broken, asks for a decision or covers an operation still running. It then has no time limit and stays until the user clicks it. Combine it with `mode: PluginNoticeMode.Separate` when several such notices may arrive at once, so none hides another unread.
- `isPermanent` (default `false`): the notice stays until it is replaced, the plugin reloads, or the user dismisses it, and outlives the component's unload. There is at most one permanent notice per plugin.
- `shouldHideOnClick` (default `true`): pass `false` for a hard-to-close notice. It never dismisses on a stray click, has no time limit, stands on its own, and shows a close (X) button unless `shouldShowCloseButton` is `false`. `onCloseClick` runs before that button closes it and can cancel the close.
- `buttons`: shows buttons in one row under the message. See below.
- `undo`: appends an Undo button, for a "Done. Undo" notice after a rename or a bulk edit.
- `onHide`: a callback invoked the first time the notice is hidden, whether by the user, by a later notice replacing it, by its duration elapsing, or on unload.

The implication rules are enforced, and a contradictory combination throws:

- A permanent notice needs the shared slot, so `isPermanent: true` together with `mode: PluginNoticeMode.Separate` throws.
- A hard-to-close notice stands on its own, so `shouldHideOnClick: false` together with any other `mode` throws.

### Notice buttons

Pass a notice's buttons through `buttons`, never as bare `<button>` elements in the message. Obsidian puts no space between bare buttons, so they touch each other, and it cuts off a label longer than the notice. The row spaces the buttons apart, moves them to the next line when the notice is too narrow, and wraps a long label.

```ts
import { PluginBase } from '@mnaoumov/obsidian-lib/plugin/plugin';

export class FooPlugin extends PluginBase {
  protected override onloadImpl(): void {
    this.pluginNoticeComponent.showNotice('The report is ready.', {
      buttons: [
        { isCta: true, onClick: () => { this.showDetails(); }, text: 'Details' },
        { onClick: async () => { await navigator.clipboard.writeText('Report'); }, shouldHideNotice: false, text: 'Copy report' }
      ],
      shouldHideOnClick: false
    });
  }

  private showDetails(): void {
    // Open a modal with the details.
  }
}
```

On desktop, with short labels and with one longer than the notice:

![A notice with two buttons in a row, spaced apart](./images/plugin-helpers/notice-buttons.png)

![A notice whose first button wraps its long label onto two lines](./images/plugin-helpers/notice-buttons-long-label.png)

At a phone's width:

![The two buttons spaced apart on a phone](./images/plugin-helpers/notice-buttons-phone.png)

![The long label wrapped onto two lines on a phone](./images/plugin-helpers/notice-buttons-long-label-phone.png)

- `text`: the label. Pass a `DocumentFragment` to mark up part of it, such as a plugin name as code.
- `onClick`: the action, sync or async.
- `isCta` and `isDestructive`: the accent and the warning color.
- `shouldHideNotice` (default `true`): a click hides the notice before the action runs. Pass `false` for a button that leaves the question open.

A notice that needs several rows, such as one per entry, builds each with `createNoticeButtons` from `@mnaoumov/obsidian-lib/notice-buttons` and appends it to its fragment.

A button that completes what a notice asks of the user also dismisses it, the way the changelog notice's `What's new` does. A notice the user must act on, or must read, never relies on Obsidian's default duration.

## [PluginSettingsComponentBase](https://github.com/mnaoumov/obsidian-lib/blob/main/src/components/plugin-settings-component.ts)

```ts
import { PluginSettingsComponentBase } from '@mnaoumov/obsidian-lib/components/plugin-settings-component';

export class FooPluginSettings {
  public invalidCharacterAction: 'Remove' | 'Replace' = 'Remove';
  public replacementCharacter = '_';
}

export class FooPluginSettingsComponent extends PluginSettingsComponentBase<FooPluginSettings> {
}
```

The default settings are a default-constructed instance of the settings class, passed to the component's constructor as `pluginSettingsClass`.

The most important methods in the execution order:

- `registerValidators()`
- `onLoadRecord()`
- `onSavingRecord()`

### The `data.json` size limit

`PluginDataHandler`, the `dataHandler` a settings component reads and writes through, refuses a `data.json` larger than `DEFAULT_PLUGIN_DATA_MAX_SIZE_IN_BYTES` (16 MiB). Obsidian sets no limit of its own. It reads and parses the whole file on every startup, and it swallows a failed read or write. So the guard runs before Obsidian is called:

- **Load.** The handler reads the file's size through `app.vault.adapter.stat` before `Plugin.loadData` reads it. An oversized file throws `PluginDataSizeLimitExceededError` and is never read, so the plugin fails to load. The file stays as it is and is never replaced with defaults.
- **Save.** The handler serializes the data the way Obsidian writes it (`JSON.stringify(data, undefined, 2)`) and counts the UTF-8 bytes, so indentation and multi-byte text count. An oversized save throws before anything is written. `saveToFile()` then puts the in-memory settings back to the last saved ones, so the file and memory still agree, and rethrows the error. A value that JSON cannot serialize, such as a cyclic object, also throws instead of being dropped silently.

The error names the plugin, the path, the size and the limit (`pluginId`, `pluginName`, `path`, `sizeInBytes`, `maxSizeInBytes`, `operation`). Change the limit per plugin:

<!-- snippet-check: context declare const plugin: import('obsidian').Plugin; -->
```ts
import { PluginDataHandler } from '@mnaoumov/obsidian-lib/data-handler';

const dataHandler = new PluginDataHandler(plugin, { maxSizeInBytes: 1024 * 1024 });
```

`Infinity` turns the guard off. The limit protects startup and is not an Obsidian Sync quota, which depends on the plan. Keep `data.json` for small settings. If it grows with the vault, move the growing part to the [plugin data stores](/obsidian-lib/guides/plugin-data-stores/).

### Damaged or unreadable `data.json` and recovery copies

Obsidian's `Plugin.loadData` resolves with nothing when `data.json` is missing, when it exists but does not parse (truncated by a sync tool, a crash mid-write, a hand edit), and when it exists but cannot be read (locked by another program, a busy vault). A settings component that read the last two cases as "nothing stored" would save its defaults over the user's settings. So when Obsidian answers `undefined` or `null`, `PluginDataHandler` reads the file itself:

- **Missing, or valid JSON.** The handler returns what the file holds. The file counts as missing only when `app.vault.adapter.stat` answers `null`: `exists` answers `false` for a locked file too.
- **Not readable.** After it retried a file-system timeout, the handler shows a notice that stays on screen and throws `PluginDataReadError`. The file is never touched. The initial load fails, so the plugin does not run, and its settings component refuses every save until a load succeeds. `whenLoadedFromFile()` rejects with a `PluginSettingsNotLoadedError`, so a component that awaits it in its own load does not hang the plugin. Work started through `invokeAsyncSafely` drops that error, because the user has already been told. A reload keeps the settings already in memory.
- **Not valid JSON.** The handler keeps a copy of the raw text in its `recoveryStore`, shows a notice naming the plugin and the path, and throws `PluginDataParseError`. The file is never touched. `PluginSettingsComponentBase` then runs on the defaults in memory (a reload keeps the settings already in memory) and writes nothing until the user changes a setting. When no copy could be kept, the load fails instead, so nothing is ever saved over the only copy.

Every handler of one plugin instance reports through the same notice. `PluginBase` reads `data.json` once with a placeholder settings component of its own and your settings component reads it again, and the user still sees one notice about the file.

A reload that finds the file missing, as when a sync tool is replacing it, keeps the settings already in memory too. And a save never replaces content the plugin did not load: when the last load failed or found no file, and a file is there at the time of the save, the handler keeps a copy of it first. It refuses the save when the file cannot be read or no copy can be kept.

The initial load also saves the normalized settings back to `data.json`. When that save would drop or change a stored value (an unknown key from a newer plugin version, a legacy migration), the component keeps a copy of the original record first, and skips the save if the copy cannot be kept. A save that only adds defaults for missing keys loses nothing and keeps no copy.

The default `recoveryStore` is a `LocalSettingsRecoveryStore`: a [`LocalDataStore`](/obsidian-lib/guides/plugin-data-stores/) on this device, so no sync tool carries the copies anywhere, holding the newest five copies per plugin. `getRecoveryCopies()` lists them, newest first, and `restoreRecoveryCopy(id)` writes one back to `data.json` and reloads it, keeping the settings in use as a copy first. Pass `recoveryStore: null` to keep no copies; a save over a file that was never loaded is then refused.

### Reset, export and import

`resetToDefaults(context?)` sets every setting to its default and saves. `exportToJson()` returns the settings as entered, invalid values included, as the JSON `data.json` would hold. `importFromJson(json, context?)` replaces every setting with the ones in such a record, read exactly as `data.json` is: legacy converters and the transformer run, a setting the record lacks takes its default, and an unknown key is ignored. An invalid value is kept as entered, and the plugin uses its default until it is fixed. The import answers with the `invalidPropertyNames` and the `unknownPropertyNames`. Text that is not a JSON object throws `PluginSettingsImportError` and changes nothing. Before a reset or an import changes anything, the settings in use are kept as a recovery copy.

## [PluginSettingsTabBase](https://github.com/mnaoumov/obsidian-lib/blob/main/src/plugin/plugin-settings-tab.ts)

<!-- snippet-check: context declare class FooPluginSettings { invalidCharacterAction: 'Remove' | 'Replace'; replacementCharacter: string; } -->
```ts
import { PluginSettingsTabBase } from '@mnaoumov/obsidian-lib/plugin/plugin-settings-tab';

export class FooPluginSettingsTab extends PluginSettingsTabBase<FooPluginSettings> {
}
```

Obsidian 1.13 renders a settings tab from the definitions it returns, so a tab describes its rows instead of building them into a container. Override `getSettingDefinitionItems()` and build each row with `settingEx()`, grouping them with `settingGroupEx()`:

<!-- snippet-check: context declare class FooPluginSettings { invalidCharacterAction: 'Remove' | 'Replace'; replacementCharacter: string; } -->
```ts
import type { SettingDefinitionItem } from 'obsidian';

import { PluginSettingsTabBase } from '@mnaoumov/obsidian-lib/plugin/plugin-settings-tab';

export class FooPluginSettingsTab extends PluginSettingsTabBase<FooPluginSettings> {
  protected override getSettingDefinitionItems(): SettingDefinitionItem[] {
    return [
      this.settingGroupEx({
        heading: 'Invalid characters',
        items: [
          this.settingEx({
            desc: 'How to process invalid characters in the new title.',
            name: 'Invalid characters action',
            render: (setting) => {
              setting.addDropdown((dropdown) => {
                dropdown.addOptions({ Remove: 'Remove', Replace: 'Replace' });
                this.bind({
                  onChanged: () => {
                    this.refreshDomState();
                  },
                  propertyName: 'invalidCharacterAction',
                  valueComponent: dropdown
                });
              });
            }
          }),
          this.settingEx({
            disabled: () => this.pluginSettingsComponent.settings.invalidCharacterAction !== 'Replace',
            name: 'Replacement character',
            render: (setting) => {
              setting.addText((text) => {
                this.bind({ propertyName: 'replacementCharacter', valueComponent: text });
              });
            }
          })
        ]
      })
    ];
  }
}
```

Notes:

- The `setting` a `render` callback receives is a full `SettingEx`, so every custom component adder (`addNumber()`, `addMultipleText()`, `addCodeHighlighter()`, …) and `bind()` work exactly as they do in an imperative tab.
- `getSettingDefinitionItems()` **must be a pure builder**. Obsidian calls it when the tab is registered — at plugin load, long before the tab is opened — to index the settings for search. Put anything with a side effect inside a `render` callback, which runs only when the row is actually rendered.
- `disabled` and `visible` accept a function, re-evaluated on every render and on every `refreshDomState()`. Prefer `refreshDomState()` when only those predicates change: it toggles the rendered DOM in place. Use `refresh()` only when the structure changes, i.e. rows are added or removed.
- Native `control` definitions are supported too — `getControlValue()` / `setControlValue()` are wired to the settings component — but `render` + `bind()` is the richer path: it carries validation messages, the reset-when-empty behavior, placeholders for default values, and the value converters.
- A tab that has not migrated keeps working: leave `getSettingDefinitionItems()` alone and override `displayLegacy()`, which Obsidian falls back to when the definitions are empty.
- `settingsManagementEx()` builds a ready-made row with three buttons: Reset to defaults and Import from clipboard, each after a confirmation, and Export to clipboard. Add it to the definitions, usually last. An imperative tab calls `renderSettingsManagement(setting)` instead. Where the clipboard refuses a write, the JSON is shown for copying by hand. Where it refuses a read, as it can on mobile, the user pastes the JSON into a prompt. While this device keeps recovery copies of `data.json`, the row gains a fourth button, `Recovery copies (<n>)`, and a plugin with none gains nothing. It opens a list of the copies, each with its date, why it was kept and a preview of its text. A copy that is valid JSON can be restored, after a confirmation saying the settings in use are kept as a copy first. A copy of a file that did not parse cannot be restored as it is, so its button copies the text to the clipboard instead, for a repair by hand and an import.

The most important methods in the execution order:

- `getSettingDefinitionItems()` (or `displayLegacy()` for the imperative fallback)
- `settingGroupEx()` / `settingEx()`
- `bind()`

## [RmdirGuardComponent](https://github.com/mnaoumov/obsidian-lib/blob/main/src/components/rmdir-guard-component.ts)

`app.vault.adapter.rmdir(path, recursive)` does not honor `recursive: false`, and the two adapters get it wrong in opposite directions:

- `CapacitorAdapter` (mobile) does not accept the argument at all - it always removes recursively, so a non-recursive call **silently deletes the folder and everything under it**.
- `FileSystemAdapter` (desktop) forwards it to `fs.promises.rm(path, { recursive })`, which throws `ERR_FS_EISDIR` for *any* directory when `recursive` is `false` - so the non-recursive call never succeeds, not even on an empty folder.

`RmdirGuardComponent` gives both platforms the same, correct behavior while it is loaded: a folder that still has children is refused with an error carrying `code: 'ENOTEMPTY'` and nothing is deleted, and an empty folder is removed. Calls that already pass `recursive: true`, and calls whose target is not a folder, are passed through untouched.

Emptiness is decided from the adapter, not from the vault file tree - the tree omits dot-prefixed and otherwise hidden entries, so a folder holding only hidden files reads as empty there and the guard would wave through exactly the deletion it exists to prevent.

It is deliberately opt-in. `app.vault.adapter` is shared by the whole app, so a library that installed this patch on its own would change `rmdir` semantics for every other plugin, including the ones that never asked for it. A plugin that deletes folders opts in for itself:

```ts
import { RmdirGuardComponent } from '@mnaoumov/obsidian-lib/components/rmdir-guard-component';
import { PluginBase } from '@mnaoumov/obsidian-lib/plugin/plugin';

export class FooPlugin extends PluginBase {
  protected override onloadImpl(): void {
    this.addChild(new RmdirGuardComponent(this.app));
  }
}
```

Check `error.code === 'ENOTEMPTY'` rather than `instanceof` - every plugin bundles its own copy of the library, so the error may cross a copy boundary.

## [SyntaxHighlightingComponent](https://github.com/mnaoumov/obsidian-lib/blob/main/src/components/syntax-highlighting-component.ts)

`SyntaxHighlightingComponent` registers your own syntax highlighting languages and unregisters them when it is unloaded. Add it as a child of your plugin: `const syntaxHighlightingComponent = this.addChild(new SyntaxHighlightingComponent());`, as in the example below.

Obsidian highlights code through two independent registries, so there are two methods:

- `registerPrismLanguage({ grammar, language })` - registers a Prism language, which highlights code in reading view and in every `<pre><code>` the library renders, including the `SettingEx.addCodeHighlighter()` field.
- `registerCodeBlockLanguage({ editorMode, language, prismGrammar })` - additionally registers a CodeMirror 5 mode, which is what highlights a fenced code block inside the editor. `editorMode` is the mode name or MIME type the fence is highlighted as, e.g. `text/typescript`. Omit `prismGrammar` when the fence is replaced in reading view, e.g. rendered as a button.

`grammar` / `prismGrammar` accepts three forms:

- a `Grammar` object - the grammar itself.
- a `string` - the name of an already registered language to alias, e.g. `'typescript'`.
- a factory `({ prism, requirePrismLanguage }) => Grammar` - builds the grammar from the loaded Prism module, so you never need to call `loadPrism()` yourself. Use `requirePrismLanguage('javascript')` to nest an existing language's grammar into your own.

A missing language always throws - both when aliasing a language that is not registered and from `requirePrismLanguage()` - so a typo fails loudly instead of silently leaving your code without highlighting.

```ts
import { SyntaxHighlightingComponent } from '@mnaoumov/obsidian-lib/components/syntax-highlighting-component';
import { PluginBase } from '@mnaoumov/obsidian-lib/plugin/plugin';

export class FooPlugin extends PluginBase {
  protected override async onloadImpl(): Promise<void> {
    const syntaxHighlightingComponent = this.addChild(new SyntaxHighlightingComponent());
    await syntaxHighlightingComponent.registerCodeBlockLanguage({
      editorMode: 'text/typescript',
      language: 'my-language',
      prismGrammar: 'typescript'
    });
  }
}
```

The first Prism registration of a session makes Obsidian load its whole Prism bundle, which took about 135 ms in one desktop trace. A plugin that awaits it in `onload`, as above, shows that time as its own in Obsidian's startup-time list. When only your settings tab reads the grammar, register it after layout ready instead.

## [TemplatesLanguageComponent](https://github.com/mnaoumov/obsidian-lib/blob/main/src/components/templates-language-component.ts)

`TemplatesLanguageComponent` highlights the `{{token}}` / `{{token:format}}` placeholders of your template settings, the syntax of Obsidian's own Templates plugin. Show it in a `SettingEx.addCodeHighlighter()` field with `setLanguage('my-plugin-template')`.

```ts
import { TemplatesLanguageComponent } from '@mnaoumov/obsidian-lib/components/templates-language-component';
import { PluginBase } from '@mnaoumov/obsidian-lib/plugin/plugin';

export class FooPlugin extends PluginBase {
  protected override onloadImpl(): void {
    this.addChild(new TemplatesLanguageComponent({ app: this.app, language: 'my-plugin-template' }));
  }
}
```

It registers the language after layout ready, so your plugin's `onload` never waits for Prism. A failure to load Prism is reported as an unhandled async error, and unloading the component removes the language.

## Opening a sidebar view

A "show my view" command usually wants one leaf of its view type: the existing one, wherever the user dragged it, or a new sidebar leaf. Obsidian's own `Workspace.ensureSideLeaf` already does all of it, so this library adds no helper for it. Read from Obsidian `1.15.1`, it takes the first leaf of the type when one exists, wherever it is, and creates one in the requested sidebar only when none does. It loads a deferred view, applies `state` when you pass it, reveals the leaf (expanding a collapsed sidebar, `reveal` defaults to `true`) and focuses it when `active` is set. The core plugins open the file explorer, search, backlinks, outline and tags this way.

```ts
const MY_VIEW_TYPE = 'my-plugin-view';

async function openMyView(): Promise<void> {
  await app.workspace.ensureSideLeaf(MY_VIEW_TYPE, 'right', { active: true });
}
```

Avoid the older recipe that detaches every leaf of the type and then opens a new one. It throws away the user's placement of the view and its state.

## Working with plugin settings

Most of the times, it's enough to use `this.pluginSettingsComponent.settings` (`pluginSettingsComponent` is a `protected` member of `PluginBase`) which is just an alias to `this.pluginSettingsComponent.settingsState.effectiveValues`.

For more advanced scenarios, you can use `this.pluginSettingsComponent.settingsState` with the following properties:

- `inputValues` - values as been set, even if they don't pass validation.
- `effectiveValues` - set values, if they pass validation, or default value, otherwise.
- `validationMessages` - contains validation messages for each setting properties that don't pass validation.
