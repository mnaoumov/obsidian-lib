# CHANGELOG

## 16.0.0

This release has 1 breaking change, 2 new features, 2 fixes and 1 documentation change. 10 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### Breaking changes

- **attachment-path:** rename DUMMY_PATH to PLACEHOLDER_PATH
  - the exported constant DUMMY_PATH is renamed PLACEHOLDER_PATH, with no alias. Its value is unchanged.

### New

- **changelog-notice:** let an update notice for several plugins turn off one of them
- **demo-vault:** dismiss the notice about old code block names

### Fixed

- **settings:** keep the year of a week set in WeekComponent
- **input:** type no letter for a shortcut pressed with pressKey

### Documentation

- split `AGENTS.md` into topic files read on demand

## 15.3.1

This release has 1 fix, 1 improvement and 1 documentation change. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Fixed

- **vault:** make case-only renames work where letter case matters

### Improved

- **rename-delete:** stop a folder rename from blocking on the ignore patterns

### Documentation

- record how EditContext changes the lost Android Enter

## 15.3.0

This release has 3 new features, 5 fixes and 4 improvements. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### New

- **data-stores:** write and read a large shared store in time slices
- **changelog-notice:** let a plugin updated later join the open notice
- **notices:** hide informative notices by themselves

### Fixed

- **data-stores:** split a snapshot past the byte limit
- **embeddable-editor:** run `onEnter` when a transaction interrupts Enter on Android
- **vault-transaction:** never delete a staged note on a failed lookup
- **file-manager:** add and delete aliases on a single text value
- **file-explorer-root-menu:** hide `Make a copy` from the vault root again

### Improved

- **data-stores:** skip unchanged history of a relocated store
- **parse-link:** parse markdown only when it could hold a link
- **data-stores:** open a large store without blocking
- **data-stores:** skip unchanged journal segments when synchronizing

## 15.2.0

This release has 2 new features, 6 fixes and 2 documentation changes. 5 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### New

- **changelog-notice:** fit the update notice buttons on one line
- **core-command-replacement:** build the `data.json` that marks replacement offers answered

### Fixed

- **data-stores:** do not take a file that cannot be looked up for a missing one
- **settings:** show one notice for an unreadable or damaged data.json
- **settings:** stop a plugin hanging on load when its settings cannot be read
- **community-plugins:** keep a data.json that could not be read
- **vault:** stop reporting a file the trash refused as deleted
- **metadata-cache:** keep links that only look like duplicates in getReferences

### Documentation

- **readme:** link the settings presets guide
- **changelog:** link renamed repo by its current name

## 15.1.0

This release has 1 new feature. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### New

- **settings:** add settings presets, a quick setup row and a first-run notice (<https://github.com/mnaoumov/obsidian-custom-attachment-location/issues/115>, <https://github.com/mnaoumov/obsidian-advanced-rename-and-delete-handler/issues/18>)

## 15.0.0

This release has 5 breaking changes, 3 new features, 8 fixes and 1 documentation change. 2 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### Breaking changes

- **notices:** show notice buttons in one spaced row that wraps
- **release-notes:** announce release notes in the update notice, not in a modal at start
- **plugin:** register the community commands and add palette command switches
- **templates-language:** load Prism after layout ready, not in onload
- **link:** name link options by syntax and path format, not style

### New

- **note-settings:** read per-note plugin settings from the camelCase name key
- **request-url:** cancel a request for real through fetch
- **demo-vault:** remove an extracted demo vault from the vault list on close

### Fixed

- **settings:** never take a data.json that cannot be read for a missing one (<https://github.com/mnaoumov/obsidian-custom-attachment-location/issues/115>, <https://github.com/mnaoumov/obsidian-advanced-rename-and-delete-handler/issues/18>)
- **file-system-timeout:** retry the library's own start-up reads on a busy vault
- **rename-delete:** answer Obsidian whether a deleted folder is gone
- **plugin:** undo what a plugin registers on itself when its gate closes
- **trusted-input:** refuse a click whose center belongs to another element
- **metadata-cache:** keep canvas references that share a start offset
- **frontmatter:** write a front matter change that only reorders keys, nested ones included (<https://github.com/mnaoumov/obsidian-preserve-frontmatter-formatting/issues/1>)
- **demo-vault:** keep bootstrapping when the vault-list removal cannot be registered

### Documentation

- **changelog:** link issue references

## 14.1.0

This release has 6 new features, 2 fixes and 1 improvement. 4 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### New

- add `CopyableValueComponent` for read-only values to copy
- **metadata-cache-ready:** show a Waiting for Obsidian indexing notice while waiting
- **notices:** dismiss changelog entries on every button, keep gate notices until read
- **data-stores:** coalesce writes and synchronize calls that wait for the lock
- **data-stores:** a change revision, and a no-change synchronize that reads and clones nothing
- **file-system-timeout:** retry Obsidian's file-system timeout in process

### Fixed

- **components:** remove the settings tab when its feature surface unloads (<https://github.com/mnaoumov/obsidian-advanced-rename-and-delete-handler/issues/17>)
- **frontmatter-formatting:** move the comments above the first key with it

### Improved

- **data-stores:** copy replica records without structuredClone

## 14.0.1

This release has 5 fixes and 1 documentation change. 2 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### Fixed

- **community-plugins:** report a failed install or uninstall where it happens
- **plugin:** bring up no surface for a plugin disabled while it waits for cleanups
- **editor:** let the lock win over another read-only facet provider (<https://github.com/mnaoumov/obsidian-advanced-rename-and-delete-handler/issues/14>)
- **link:** make the parenthesis escape type-check
- **link:** escape unbalanced parentheses in markdown link destinations (<https://github.com/mnaoumov/obsidian-advanced-link-format/issues/49>)

### Documentation

- **changelog:** point the 14.0.0 removal at Vault Caretaker

## 14.0.0

This release has 1 breaking change, 3 new features, 1 fix and 2 documentation changes. 7 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### Breaking changes

- remove the broken-link-candidates and misplaced-attachment modules: `@mnaoumov/obsidian-lib/broken-link-candidates` and `@mnaoumov/obsidian-lib/misplaced-attachment` are gone, and their code now lives in [Vault Caretaker](https://github.com/mnaoumov/obsidian-vault-caretaker); import `GitRename` from `@mnaoumov/obsidian-lib/git-rename-history`

### New

- **components:** forward a titleProperty setting through RenameDeleteHandlerComponent
- **components:** refresh link captions when a title changes
- **components:** add CoreCommandReplacementComponent

### Fixed

- **data-stores:** read local store entries in batches, not one long main-thread task

### Documentation

- **readme:** link the file decorations guide
- link the changelog notice guide from the README

## 13.2.0

This release has 12 new features, 7 fixes and 9 documentation changes. 20 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### New

- **components:** add a file decoration provider component
- **events:** wait for an AsyncEvents source too, through the source's once
- **link:** default link alias from a title property
- **plugin:** order shared extension points explicitly, not by load order
- **plugin:** offer to disable or uninstall a provider left without dependents
- **plugin-gate:** name the required API range or minimum and the installed version
- **events:** add waitForEvent and use it in ensureMetadataCacheReady
- **metadata-cache:** wait for the cache to finish indexing before plugin indexing
- **validation:** show validation messages persistently under the field
- typed helpers for the first loaded leaf and view of a type
- read and resolve HTML resource src the way the reading view does
- **plugin:** show a changelog notice after a plugin update

### Fixed

- **data-stores:** tolerate a retired root deleted while its history is copied
- **demo-vault-helper:** set up Folder Notes even when a registry drops it
- **settings:** show the command name alone in a command switch row
- **settings:** show a command switch row whatever the registration order
- **rename:** rewrite links of a case-only rename directly, with no temporary name
- show the Open demo vault command name as one code span
- **embeddable-markdown-editor:** take the active editor when focused in a window without OS focus

### Documentation

- **agents:** name Vault Caretaker, the renamed Vault Problems
- **cross-plugin-apis:** state the costs of a plugin dependency and when a shared layer fits
- **readme:** move the issue-filing block into the Support section
- **workspace:** link the obsidian.d.ts fix beside the rootSplit casts
- link the README guides to the docs site
- add the README Support section with the Buy Me a Coffee button
- write the remaining command names as code
- write core and shared command names as code
- write command names as one code span

## 13.1.0

This release has 4 new features and 1 documentation change. 2 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### New

- **command-handlers:** command switches for submenu grouping and per-command menu visibility
- **path-compatibility:** detect case-only and Unicode-form name collisions in one folder
- **link:** export UpdateReferencesInContentParams and give updateReferencesInContent an abortSignal
- **popovers:** suggest notes and headings for a whole-value link path field

### Documentation

- **setting-components:** add the missing component screenshots and a screenshot check

## 13.0.0

This release has 1 breaking change, 3 new features, 1 fix and 2 documentation changes. 6 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### Breaking changes

- **monkey-around:** stop exporting around

### New

- **popovers:** let a later field take the initial focus in editFieldsInPopover
- **bug-report:** report the device, the Android API level and the real web view version on mobile
- **broken-link-candidates:** add near-miss evidence for a name a few typing edits away

### Fixed

- **code-highlighter:** align the overlay with the textarea on mobile

### Documentation

- **readme:** refresh the See also search date
- add the badge line to the README

## 12.0.0

This release has 1 breaking change, 18 new features, 2 fixes and 3 documentation changes. 8 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### Breaking changes

- remove registerBodyClass, which Obsidian core already covers

### New

- **templater:** widen the Templater adapter to the members plugins call
- let command handler subclasses supply a submenu fallback
- find the link at an editor position, inclusive at both ends
- highlight matched characters in the link suggestions of LinkAndTagInputSuggest
- **folder-note:** adapters and configs for the folder-note plugins
- **markdown-code-block-processor-registrar:** tie a processor to a lifetime owner
- **components:** hand LayoutReadyComponent's onLayoutReady the LayoutReadyWorkspace
- **settings:** list and restore the data.json recovery copies from the settings tab
- **monkey-around:** add patchMethod for a scoped, disposable method patch
- **i18n:** translate one sentence holding DOM nodes with tFragment
- **modals:** add DialogContext and a scripted dialog driver for tests
- **bug-report:** report the Electron and Chromium versions, and the Capacitor runtime on mobile
- **bug-report:** scrub token shapes and the vault and home paths from diagnostics
- **settings:** reset all settings to defaults, and export and import them as JSON
- **prompt:** add an isMasked option for passwords and API keys
- **plugin-notice-component:** add a one-shot Undo action to notices
- **setting-components:** highlight matched characters in the folder and tag suggests
- **setting-components:** file suggest and single-file path setting

### Fixed

- **loop:** stop waiting for animation frames while the window is hidden
- **plugin:** log the swallowed silent error when unloaded during load

### Documentation

- **changelog:** rewrite the 3.0.0, 5.0.0 and 10.5.0 entries for readers
- drop the null-return cast note from the custom subpaths guide
- open a sidebar view through ensureSideLeaf

## 11.0.0

This release has 1 breaking change, 11 new features, 6 fixes and 2 documentation changes. 10 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### Breaking changes

- return null rather than undefined for "no value"

### New

- **demo-vault-helper:** open demo vaults with no CodeScript Toolkit trust prompt
- **settings:** keep an unparseable data.json and device-local recovery copies
- **workers:** add Web Worker and WebAssembly runtime helpers
- share path compatibility and misplaced-attachment checks
- **plugin:** typed, declared dependencies on third-party plugins
- **plugin-gate:** catch any conflicting plugin the moment it is toggled
- **disposable:** register disposables on any component and return DisposableEx from public APIs
- **data-stores:** open a store whose anchor folder was moved
- **data-stores:** grow one journal file per device, 18 file creates an hour instead of 732
- **link:** accept null from link converters and validators
- **plugin:** show a notice while a load waits for the previous unload

### Fixed

- **local-data-store:** reject operations on a closed store with a named error
- **markdown-code-block-processor-registrar:** keep a dead plugin instance from blocking a code block language
- **plugin:** load quietly when unloaded during its own load
- **link:** keep the size suffix when refreshing a file-name embed alias (<https://github.com/mnaoumov/obsidian-custom-attachment-location/issues/104>)
- **link:** rewrite canvas holders' links in editReferences (<https://github.com/mnaoumov/obsidian-advanced-rename-and-delete-handler/issues/10>)
- **setting-components:** read an empty MultipleTextComponent as an empty list

### Documentation

- **cross-plugin-apis:** forward the listener without a cast, on typescript-lib 4
- **changelog:** regroup the published release notes for readers

## 10.12.0

This release has 8 new features, 3 fixes and 3 documentation changes. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### New

- **components:** support custom subpaths for non-Markdown embeds
- **components:** add status-bar items for existing and future popout windows
- **components:** add lifecycle-managed shared component resources
- **data-handler:** guard plugin data.json size before loading and saving
- **workspace-layout-state:** add optional workspace layout state for plugin views
- **plugin-instance:** add waitForPlugin, getLoadedPlugin and requirePlugin for plugins that publish no API
- **markdown-view:** add rerenderPreviews to refresh open Reading views
- **bug-report:** add reviewed diagnostics and a clipboard fallback for long reports

### Fixed

- **plugin:** keep a plugin unloaded mid-load from blocking its API republish
- **components:** keep the embeddable editor focused while another window is in front
- **git-rename-history:** read git renames from a plugin bundle again

### Documentation

- **readme:** link the changelog from README and the docs site
- **readme:** compare similar runtime libraries in See also
- **cross-plugin-apis:** document typed provider events with lifecycle-safe subscriptions

## 10.11.0

This release has 2 new features and 1 fix.

### New

- **link:** edit reference-style link definition destinations
- **release-asset:** download optional plugin release assets on demand with consent and checksum

### Fixed

- **workspace:** load plugins enabled at Obsidian startup again

## 10.10.0

This release has 4 new features and 1 fix.

### New

- **codemirror:** add Live Preview only and Source mode only extensions
- **i18n:** load locale translations on demand
- **modals:** add the code block builder modal
- **plugin:** await the previous instance's async cleanups on reload

### Fixed

- **settings:** stop rewriting data.json on an external settings reload (<https://github.com/mnaoumov/obsidian-custom-attachment-location/issues/102>)

## 10.9.0

This release has 3 new features, 1 fix and 1 documentation change. 2 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### New

- add disposable read-only virtual files
- add window helpers with automatic cleanup
- add Bases formula function helpers

### Fixed

- SharedDataStore.acknowledgements treats a stray file in devices/ as a device, and compaction then fails with "Data-store path leaves its configured folder" ([#1](https://github.com/mnaoumov/obsidian-lib/issues/1))

### Documentation

- restore external type and inherited member links

## 10.8.0

1. Keep a shared data store entirely local with `isSyncEnabled: false`, then enable synchronization without resetting identity, causal history or deletions.
2. Write new transport documents as versioned JSON to keep them out of Markdown note indexing. Markdown remains the default; JSON requires a sync tool configured to carry it on every device.
3. Relocate shared history through `relocate`, with verified immutable copies, retained old-root readers, interrupted-copy retries and explicit conflict detection. Keep the original folder as the discovery anchor.
4. Filter transport events through `transportRoots` or `containsTransportPath`, including remembered migration roots while disabled. Bound reconstructed snapshots before parsing.

This library prerequisite supports the configurable/local-only storage work in [`obsidian-custom-attachment-location` #99](https://github.com/mnaoumov/obsidian-custom-attachment-location/issues/99); the plugin's settings and migration flow are delivered separately.

## 10.7.0

This release has 4 new features, 1 improvement and 1 documentation change. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### New

- add broken-link candidate discovery and git rename evidence
- add feature request and discussion commands
- **data-stores:** allow explicit hidden vault folders (<https://github.com/mnaoumov/obsidian-custom-attachment-location/issues/99>)
- **components:** add registerStyle for plugin stylesheets in every window

### Improved

- **vault:** remove an emptied folder outright instead of trashing it

### Documentation

- **changelog:** credit the embeddable editor gist authors in 10.5.0

## 10.6.0

This release has 6 new features, 1 fix and 1 documentation change.

### New

- **request-url:** add a requestUrl wrapper with abort, timeout, FormData, rich errors and streaming
- **input:** open suggests at an anchor or from a command, edit lists and tabs
- **input:** complete links and tags in any input, and record hotkeys
- **codemirror:** add inline token renderer and settings facet
- **markdown:** carry focus and state across a self-editing code block's re-render
- **markdown:** footnote clicks and folding in rendered markdown

### Fixed

- **bug-report:** list only the loaded plugins, as Show debug info does (<https://github.com/mnaoumov/obsidian-advanced-debug-mode/issues/5>)

### Documentation

- add a fresh data reads guide

## 10.5.1

This release has 2 fixes, 1 improvement and 1 documentation change. 3 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### Fixed

- keep a bulk operation fresh while it waits on a dialog
- throw PluginEnableRefusedError when Obsidian refuses to enable a plugin

### Improved

- **rename:** narrow the rename link snapshot and speed up the backlink and path indexes

### Documentation

- add issue-filing instructions for AI agents

## 10.5.0

This release has 3 new features and 1 documentation change. 3 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### New

- **components:** add `EmbeddableMarkdownEditorComponent`, an editable Markdown editor a plugin can embed in its own views and modals
  - Adapted from the [embeddable editor gist](https://gist.github.com/Fevol/caa478ce303e69eabede7b12b2323838) by Matthew Meyers (mgmeyers) and Fevol, MIT
- **codemirror:** add helpers to dispatch to every open editor, a reconfigurable extension, `RangeSet` utilities and parse helpers
- add bug-report links prefilled with the plugin's environment, a settings-tab opener and single-choice menu items

### Documentation

- record that the integration harness, not the embeddable editor, doubled an Enter on Android

## 10.4.1

This release has 1 improvement. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Improved

- **data-stores:** commit local data-store writes without a whole-store count

## 10.4.0

This release has 1 new feature.

### New

- **bulk-operation:** wrap bulk operations in git commits, undone by revert

## 10.3.0

This release has 1 new feature.

### New

- **link:** let shouldSkipReference accept null like an absent key

## 10.2.0

This release has 1 new feature. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### New

- **attachment-path:** let folder-only callers skip the generated attachment name

## 10.1.1

This release has 1 fix.

### Fixed

- **link:** stop reporting bare URLs in code and wrapping bare file: URLs as empty links

## 10.1.0

This release has 1 new feature and 1 fix. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### New

- **link:** let callers exclude chosen links from the reference-editing passes (<https://github.com/mnaoumov/obsidian-advanced-link-format/issues/45>)

### Fixed

- **resource-lock:** match ResourceLockedError thrown by any library copy

## 10.0.0

This release has 1 breaking change. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Breaking changes

- rename isPositionInsideAnyOf to isPositionInsideSome

## 9.0.0

This release has 1 breaking change and 1 new feature. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Breaking changes

- name the Reference-typed API after Reference

### New

- **position:** add Pos containment helpers and use them in reference checks

## 8.1.0

This release has 3 new features, 1 fix and 1 documentation change. 2 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### New

- **components:** let an incremental file index await metadata changes and move records on rename
- **data-stores:** clear and reseed a local store in one commit
- **link:** leave links inside headings unchanged on request (<https://github.com/mnaoumov/obsidian-advanced-link-format/issues/44>)

### Fixed

- run each integration project in its own vitest invocation

### Documentation

- re-derive the bundled @lezer/common against Obsidian 1.15.0 and 1.5.4

## 8.0.0

This release has 1 breaking change and 2 fixes. 3 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### Breaking changes

- make interface members readonly by default

### Fixed

- escape angle-bracket Markdown link destinations (<https://github.com/mnaoumov/obsidian-advanced-link-format/issues/43>)
- preserve active modal toggle colors on hover

## 7.1.0

This release has 1 new feature and 1 documentation change.

### New

- **indexing:** share incremental file projections and Obsidian word matching

### Documentation

- **indexing:** link to the published data-store guide route

## 7.0.0

This release has 1 breaking change, 1 new feature and 1 other change. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Breaking changes

- organize library modules by subject

### New

- **data-stores:** add local and shared plugin persistence

### Other changes

- restore the previous library module layout

## 6.3.0

This release has 1 new feature.

### New

- **components:** share the File Explorer vault-root menu across plugins

## 6.2.1

This release has 2 fixes. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Fixed

- **link:** keep a folder note's folder name as its link caption
- **settings:** detect text-based components without reading unmocked members

## 6.2.0

This release has 2 new features.

### New

- **debug:** own showInitialDebugMessage in obsidian-lib
- **validation:** refuse the file name characters Obsidian refuses off Windows

## 6.1.0

This release has 1 new feature.

### New

- **validation:** validate a whole file name or path against every naming rule

## 6.0.4

This release has 3 fixes. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Fixed

- **plugin-gate:** announce an unloaded dependency as lost, not as publishing no readable API
- **deps:** stop logging the initial debug line while debug messages are disabled
- **plugin-gate:** ask to update an enabled dependency that publishes no readable API

## 6.0.3

This release has 1 fix and 2 documentation changes. 2 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### Fixed

- **parse-link:** read a frontmatter caption with an unbalanced [ as one link, as Obsidian does

### Documentation

- name obsidian-lib where comments said dev-utils
- give the Advanced Debug Mode route in the debugging guide

## 6.0.2

This release has 1 fix. 2 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### Fixed

- close Settings right before each demo-vault plugin enable

## 6.0.1

This release has 2 fixes.

### Fixed

- close Settings before the demo-vault bootstrap enables plugins
- read the link span of an offset-carrying frontmatter link

## 6.0.0

Migration: this release drops every name the library kept from the retired `obsidian-dev-utils` package. Plugins built on `obsidian-dev-utils`, or on `@mnaoumov/obsidian-lib` before `6.0.0`, no longer share the shared-state bag (plugin-API registry, queue, resource locks, backlink index), the lifecycle events, the debug namespace or the CSS class with a plugin on this release, so rebuild every plugin that depends on another one through the plugin-API registry on `6.0.0` together.

- The shared-state module `@mnaoumov/obsidian-lib/obsidian-dev-utils-state` is now `@mnaoumov/obsidian-lib/obsidian-lib-state`: `getObsidianDevUtilsState` is `getObsidianLibState` and `resetObsidianDevUtilsState` is `resetObsidianLibState`. The bag lives on `globalThis.__obsidianLib` only, and `shareTypescriptLibStateWithObsidianDevUtilsState` is gone.
- Elements carry only the `obsidian-lib` CSS class: `CssClass.LegacyLibraryName` is gone, so select `.obsidian-lib`. The stylesheet element id is `obsidian-lib-styles`, and the lock indicator classes are `obsidian-lib-lock-indicator` and `obsidian-lib-lock-indicator-flash`.
- The lifecycle events fire as `obsidian-lib:plugin-loaded` / `obsidian-lib:plugin-unloaded` only. `LEGACY_PLUGIN_LOADED_EVENT_NAME`, `LEGACY_PLUGIN_UNLOADED_EVENT_NAME` and `registerPluginLifecycleEventRelay` are gone.
- The library logs under `obsidian-lib` only. `LEGACY_OBSIDIAN_LIBRARY_NAME` is gone, and a debug filter on `obsidian-dev-utils` shows nothing.
- The i18n namespace `obsidianDevUtils` is `obsidianLib`, so `t(($) => $.obsidianDevUtils.buttons.ok)` becomes `t(($) => $.obsidianLib.buttons.ok)`.
- `VaultTransaction` stages under `.obsidian-lib-temp`, and a default-path transaction moves a leftover `.obsidian-dev-utils-temp` folder to the trash once it settles.
- The deprecated `PluginApiContract`, `TypedPluginApiContract`, `PluginApiMethodContract`, `PluginApiMethodName` and `PluginApiMethods` aliases and the `@mnaoumov/obsidian-lib/plugin/plugin-api-schema` re-exports are removed. Use `ApiContract`, `TypedApiContract`, `ApiMethodContract`, `ApiMethodName`, `ApiMethods`, `createArgumentsSchema` and `createTypeGuardSchema` from `@mnaoumov/typescript-lib/api-contract`.

- refactor!: drop the obsidian-dev-utils wire names

## 5.2.1

This release has 2 fixes. 2 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### Fixed

- **plugin-notice:** drop a leading plugin name and colon from a notice message
- **plugin-suggestion:** space the notice's action and decline buttons apart

## 5.2.0

This release has 1 new feature.

### New

- **debug:** log the generic typescript-lib modules under obsidian-lib

## 5.1.0

This release has 1 new feature and 1 documentation change. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### New

- publish the wire names under obsidian-lib, keeping the legacy ones

### Documentation

- **changelog:** add the 5.0.0 path settings migration note

## 5.0.0

This release has 1 breaking change, 1 fix and 3 documentation changes. 2 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

Migration: `PathSettings` entries now all match case-insensitively, whether they are plain paths, globs or regular expressions. An unescaped `*`, `?` or `[` makes an entry a glob (`*.pdf`, `Attachments/**/*.pdf`, `tmp*/`), so a plain path that contains one of those characters literally must escape it (`Notes \[old\]`). An entry shaped `/pattern/flags` is a regular expression whose flags are honoured, and `isPathIgnored` takes an optional `isFolder`. The `pathSettings.invalidRegularExpression` message now carries a `{{reason}}`.

### Breaking changes

- **path-settings:** support glob entries, case-insensitive matching and regular-expression flags

### Fixed

- **components:** accept a typed settings component without a cast

### Documentation

- mark plugin names as code
- fix guide snippets and retired `obsidian-dev-utils` references
- replace the site logo and favicon with the approved `obsidian-lib` mark

## 4.3.0

This release has 2 new features and 1 fix. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### New

- **plugin-api:** gate payload validation on the obsidian-lib:validate-plugin-api-payloads debug switch
- **link:** decide the link style per reference when updating links

### Fixed

- **vault:** treat a file gone from disk as not read in readSafe and process

## 4.2.1

This release has 1 fix.

### Fixed

- **metadata-cache:** skip a backlink holder's unparseable frontmatter instead of throwing

## 4.2.0

This release has 1 new feature. 4 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### New

- **plugin-gate:** offer an update for an enabled dependency that is too old

## 4.1.0

This release has 1 new feature.

### New

- **plugin-gate:** let a dependency require a minimum plugin version

## 4.0.0

This release has 1 breaking change and 1 documentation change. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Breaking changes

- narrow postPatchHandler so a patch cannot graft members

### Documentation

- merge showing the package logo as the home page hero image

## 3.4.0

This release has 1 fix and 1 documentation change. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Fixed

- merge pointing the debugging guide links at this package's site

### Documentation

- merge linking the documentation site from the README

## 3.3.1

This release has 1 documentation change. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Documentation

- merge publishing this package's documentation site

## 3.3.0

This release has 1 new feature.

### New

- **plugin-api:** merge building the contract on @mnaoumov/typescript-lib/api-contract

## 3.2.0

This release has 1 new feature.

### New

- merge letting loop's progressBarTitle be a DocumentFragment

## 3.1.0

This release has 1 new feature, 1 fix and 2 documentation changes.

### New

- merge letting plugin suggestion and gate reasons be a DocumentFragment

### Fixed

- **plugin-api:** merge making the copied provider contracts agree with the providers' own

### Documentation

- mark plugin names as code in comments and AGENTS.md
- name the `Dataview` import replacement in the 3.0.0 changelog

## 3.0.0

This release has 1 breaking change.

### Breaking changes

- type `Dataview` through `@mnaoumov/obsidian-dataview` and drop the vendored declarations: `@mnaoumov/obsidian-lib/@types/dataview/<x>` is removed; import `@mnaoumov/obsidian-dataview/<x>` instead

## 2.0.0

This release has 3 breaking changes and 1 new feature. 2 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### Breaking changes

- type plugin API contracts over their APIs, with full payload schemas
- merge finding `Custom Attachment Location` through its plugin API, not grafted members
- merge finding `Advanced Metadata Cache` through its plugin API, not a grafted .safe

### New

- render plugin names in notices and dialogs as inline code

## 1.0.1

This release has 2 fixes and 1 documentation change. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Fixed

- declare LIBRARY_VERSION and LIBRARY_STYLES as string in the published types
- drop the regex lookbehinds iOS 15 cannot parse, and move to obsidian 1.14.4

### Documentation

- stop saying the lookbehind regexes still carry disable comments

## 1.0.0

- Initial release as a standalone repository: the package moved out of the [`obsidian-dev-utils`](https://github.com/mnaoumov/obsidian-dev-utils) workspace with its history, and its version line restarts at `1.0.0`
