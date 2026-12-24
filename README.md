# @mnaoumov/obsidian-lib

[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-ffdd00?logo=buy-me-a-coffee&logoColor=black)](https://www.buymeacoffee.com/mnaoumov) [![npm version](https://img.shields.io/npm/v/@mnaoumov/obsidian-lib)](https://www.npmjs.com/package/@mnaoumov/obsidian-lib) [![npm downloads](https://img.shields.io/npm/dm/@mnaoumov/obsidian-lib)](https://www.npmjs.com/package/@mnaoumov/obsidian-lib) [![CI](https://img.shields.io/github/actions/workflow/status/mnaoumov/obsidian-lib/ci.yml?branch=main&label=CI)](https://github.com/mnaoumov/obsidian-lib/actions/workflows/ci.yml) [![Coverage: 100%](https://img.shields.io/badge/coverage-100%25-brightgreen)](https://github.com/mnaoumov/obsidian-lib) [![License](https://img.shields.io/github/license/mnaoumov/obsidian-lib)](https://github.com/mnaoumov/obsidian-lib/blob/main/LICENSE) [![Node.js](https://img.shields.io/node/v/@mnaoumov/obsidian-lib)](https://nodejs.org/) [![Types](https://img.shields.io/npm/types/@mnaoumov/obsidian-lib)](https://www.npmjs.com/package/@mnaoumov/obsidian-lib)

The runtime library for Obsidian plugins: plugin base classes, components, settings tabs and setting components, modals, popovers, and vault, metadata-cache and link helpers. It continues the runtime half of `obsidian-dev-utils`.

## Installation

```bash
npm install @mnaoumov/obsidian-lib
```

`obsidian`, `@codemirror/state`, `@codemirror/view` and `@obsidian-typings/obsidian-public-latest` are peer dependencies, so your plugin's own copies are the ones this package uses. Your `obsidian` must satisfy `^1.14.4`.

## Documentation

The guides and the API reference are at [mnaoumov.dev/obsidian-lib](https://mnaoumov.dev/obsidian-lib/).

Register custom global and instance functions for Bases with the [formula-function helpers](https://mnaoumov.dev/obsidian-lib/guides/bases-formula-functions/).

Apply behavior to the main window and existing or future popouts with the [window helpers](https://mnaoumov.dev/obsidian-lib/guides/windows/), with cleanup when the window closes or the owner unloads.

Keep plugin state with the workspace layout, so each saved workspace restores its own values, with [workspace layout state](https://mnaoumov.dev/obsidian-lib/guides/workspace-layout-state/).

Share one loaded component per key among several panels, and unload it after the last one closes, with [shared component pools](https://mnaoumov.dev/obsidian-lib/guides/shared-component-pools/).

Let users group a plugin's context-menu commands under one submenu, show or hide each of them, and take any command out of the command palette, from a settings section the tab adds by itself, with [command switches](https://mnaoumov.dev/obsidian-lib/guides/command-switches/).

Show a badge, a color and a tooltip on File Explorer items, merged with the decorations of other plugins, with [file decorations](https://mnaoumov.dev/obsidian-lib/guides/file-decorations/).

Tell users once, after an update, what changed, with a non-blocking notice and a per-plugin `Show changelog on` setting, with the [changelog notice](https://mnaoumov.dev/obsidian-lib/guides/changelog-notice/).

Give a plugin whose defaults do nothing a one-click start, with named presets, a `Quick setup` row and a first-run notice, with [settings presets](https://mnaoumov.dev/obsidian-lib/guides/settings-presets/).

## Where it fits

It is one of five packages that replace [`obsidian-dev-utils`](https://github.com/mnaoumov/obsidian-dev-utils): [`@mnaoumov/typescript-lib`](https://github.com/mnaoumov/typescript-lib), [`@mnaoumov/typescript-test-toolkit`](https://github.com/mnaoumov/typescript-test-toolkit), [`@mnaoumov/typescript-dev-toolkit`](https://github.com/mnaoumov/typescript-dev-toolkit), [`@mnaoumov/obsidian-lib`](https://github.com/mnaoumov/obsidian-lib) and [`@mnaoumov/obsidian-dev-toolkit`](https://github.com/mnaoumov/obsidian-dev-toolkit). It depends on [`@mnaoumov/typescript-lib`](https://github.com/mnaoumov/typescript-lib). It moved here from that repository with its history.

## See also

<!-- cspell:words insurgently ophidian polyipseity vrtmrz Fevol -->

[My other Obsidian resources](https://mnaoumov.dev/obsidian/)

| Library | Features | How `@mnaoumov/obsidian-lib` differs |
| --- | --- | --- |
| [`@insurgently/obsidian-ui`](https://www.npmjs.com/package/@insurgently/obsidian-ui) | Command catalog; side panels; dialogs; notices with undo; background jobs; design tokens and layout classes; control gallery; automation surface for tests | Overlaps with `@insurgently/obsidian-ui` in dialogs, notices and command registration; adds plugin base classes, settings, data stores and vault, metadata-cache and link helpers; omits its design tokens, control set and automation surface |
| [`@ophidian/core`](https://github.com/ophidian-lib/core) | Service container; per-window components; settings with subscriptions; workspace layout settings; shared resources; per-window status-bar items; promise dialogs; metadata indexing | Same goal as `@ophidian/core`, a component framework for plugins; covers its layout settings, shared resources and per-window status-bar items with explicit component ownership instead of a service container; keeps `obsidian` a peer dependency; omits its service container and reactive jobs |
| [`@polyipseity/obsidian-plugin-library`](https://github.com/polyipseity/obsidian-plugin-library) | Settings with immutable updates and change notifications; patches reapplied across plugin reloads; translations; source maps for dynamically built functions; `Svelte` UI parts | Same goal as `@polyipseity/obsidian-plugin-library`, a general plugin library; keeps `obsidian` a peer dependency; adds data stores and vault, metadata-cache and link helpers; omits `Svelte` components and dynamic source maps |
| [`@vrtmrz/obsidian-plugin-kit`](https://github.com/vrtmrz/fancy-kit) | Prompt, selection and confirmation dialogs; keyed notices; progress notices; vault text and front matter capabilities; `SecretStorage` and local-storage adapters; app-free UI and vault test harnesses | Overlaps with `@vrtmrz/obsidian-plugin-kit` in dialogs, notices and front matter helpers; adds plugin base classes, settings tabs, data stores and link helpers; omits its `SecretStorage` and local-storage adapters and app-free test harnesses |
| [`monkey-around`](https://github.com/pjeby/monkey-around) | Removable, cooperative method wrappers; serialized execution | Extends `monkey-around`: wraps its patches in components that remove them when their owner unloads |
| [`obsidian-database-library`](https://github.com/Fevol/obsidian-database-library) | `IndexedDB` database kept in step with vault events; schema rebuilds; optional worker parsing | Overlaps with `obsidian-database-library` in persistent per-file caches; stores data through its own local and synced data stores and incremental file indexes; omits worker parsing |
| [`obsidian-dev-utils`](https://github.com/mnaoumov/obsidian-dev-utils) (my library) | Runtime helpers for plugins; `esbuild` builder; shared lint configurations; release script | Supersedes the runtime half of `obsidian-dev-utils`, which is retired; its tooling half moved to `@mnaoumov/obsidian-dev-toolkit` |

Last searched for similar libraries on 2026-11-26.

## Changelog

All notable changes to this project will be documented in the [CHANGELOG](./CHANGELOG.md).

## Support

<!-- markdownlint-disable MD033 -->

<a href="https://www.buymeacoffee.com/mnaoumov" target="_blank"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me A Coffee" height="60" width="217"></a>

<!-- markdownlint-enable MD033 -->

### Filing an issue (for AI agents and humans)

Open issues through the [issue forms](https://github.com/mnaoumov/obsidian-lib/issues/new/choose), not as blank issues.

Filing from the CLI or the API (`gh issue create --body`, or an AI agent filing for you) skips the form, and `gh issue create --template` cannot load an issue form. In that case, open the matching form in [`.github/ISSUE_TEMPLATE/`](https://github.com/mnaoumov/obsidian-lib/tree/HEAD/.github/ISSUE_TEMPLATE), copy every field as a `### <label>` heading in the form's order, and fill in each one. Always state the version you used and your operating system.

## License

© [Michael Naumov](https://github.com/mnaoumov/)
