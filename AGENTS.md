# AGENTS.md

## Filing an issue (for AI agents and humans)

Open issues through the [issue forms](https://github.com/mnaoumov/obsidian-lib/issues/new/choose), not as blank issues.

Filing from the CLI or the API (`gh issue create --body`, or an AI agent filing for you) skips the form, and `gh issue create --template` cannot load an issue form. In that case, open the matching form in [`.github/ISSUE_TEMPLATE/`](https://github.com/mnaoumov/obsidian-lib/tree/HEAD/.github/ISSUE_TEMPLATE), copy every field as a `### <label>` heading in the form's order, and fill in each one. Always state the version you used and your operating system.

## Project overview

`@mnaoumov/obsidian-lib` — Runtime library for Obsidian plugin development: plugin base classes, components, settings, modals, vault and metadata helpers.

It depends on `@mnaoumov/typescript-lib`; it builds and tests with `@mnaoumov/typescript-dev-toolkit`, `@mnaoumov/obsidian-dev-toolkit` and `@mnaoumov/typescript-test-toolkit`. It runs inside Obsidian, desktop and mobile.

- **Every user-visible name is `obsidian-lib`, and since `6.0.0` there is no legacy alias** (owner, 2026-10-21: the `obsidian-dev-utils` wire names were dropped in a major, accepting that plugins built on the retired package, or on this one before `6.0.0`, stop sharing state, events, debug namespace and CSS class with current copies). The shared-state bag is a plain `globalThis.__obsidianLib` data property (`src/obsidian-lib-state.ts`); a copy before `6.0.0` installed that name as an accessor onto its own bag, so `getObsidianLibBag` REPLACES such an accessor rather than adopting it, which keeps whether two copies share state independent of load order. The lifecycle events are `obsidian-lib:plugin-loaded` / `-unloaded` only, with no relay. Every element carries the `CssClass.LibraryName` class, and the SCSS selects `.obsidian-lib`. The one place the old name survives in code is `RETIRED_STAGING_FOLDER_PATH` in `src/vault-transaction.ts`: a default-path transaction moves a leftover `.obsidian-dev-utils-temp` folder to the trash once it settles, because the owner ruled that folder must not be left in users' vaults. The `__obsidianLib` bag and the plugin-API registry in it are a published wire format shared with every other copy in the same app (carried rule L9).

## Topic files: read one before the work it names

This file holds only what every edit needs. The rest is in `docs/agents/`. When a line below matches your work, read its file before you start. A numbered rule (`L9`) stands in the file whose line names its number.

Plugins and their parts:

- **Before you change `PluginBase`, the gate, the order of a plugin's load, a registration that must end with the feature surface, async cleanup or a component pool, or read another component's state at layout-ready:** [plugin-lifecycle.md](./docs/agents/plugin-lifecycle.md) (L23)
- **Before you change how commands are registered, switched off, shown in menus, or put in place of core ones:** [commands.md](./docs/agents/commands.md) (L7)
- **Before you publish an API, read another plugin's API, instance, settings or version, declare a dependency or a conflict, or change the plugin lifecycle events or the orphan prompt:** [cross-plugin-apis.md](./docs/agents/cross-plugin-apis.md) (L9, L25)
- **Before you store anything in the `__obsidianLib` bag, patch a method several copies may patch, use `instanceof` on a value from the bag, or let several plugins contribute to one place:** [shared-state.md](./docs/agents/shared-state.md) (L20)
- **Before you change how settings are loaded, saved, recovered, reset or preset, the settings one note overrides, or a validation message:** [settings.md](./docs/agents/settings.md)
- **Before you change `LocalDataStore`, `SharedDataStore` or anything else in `src/data-stores/`:** [data-stores.md](./docs/agents/data-stores.md). Its stored shapes are durable wire formats, and a synchronization with no change must cost nothing
- **Before you change the bug report, feature request or discussion commands:** [bug-reports.md](./docs/agents/bug-reports.md)
- **Before you change how translations are loaded:** [translations.md](./docs/agents/translations.md)
- **Before you change how a demo vault is opened, or removed from Obsidian's vault list:** [demo-vaults.md](./docs/agents/demo-vaults.md)
- **Before you add a member to an exported class, call a deprecated method you override, or read a member of an object a consumer hands in:** [api-design.md](./docs/agents/api-design.md) (L1, L3, L12)

Vault, metadata and links:

- **Before you read, write, stage, trash or list vault files, retry a file operation, return `null` from a content provider, or trust `exists` or an adapter flag:** [vault-files.md](./docs/agents/vault-files.md) (L19, L22, L24)
- **Before you change the rename and delete handler, a path-keyed registry, or a link rewrite that awaits between reading and writing:** [rename-and-delete.md](./docs/agents/rename-and-delete.md) (L10, L11, L13, L17)
- **Before you parse, generate, caption, locate or rewrite links and references:** [links-and-references.md](./docs/agents/links-and-references.md) (L21)
- **Before you look up backlinks, wait for the metadata cache, or keep an index of files:** [metadata-cache.md](./docs/agents/metadata-cache.md) (L27, L28)
- **Before you write front matter, or import `yaml`:** [frontmatter.md](./docs/agents/frontmatter.md) (L26). Only `src/frontmatter-formatting.ts` may import `yaml`
- **Before you change the git helpers, bulk operation commits or path compatibility:** [git-and-paths.md](./docs/agents/git-and-paths.md)
- **Before you change formula functions for Bases:** [bases-formula-functions.md](./docs/agents/bases-formula-functions.md)

User interface:

- **Before you show a notice, give one a button, or change the changelog notice:** [notices.md](./docs/agents/notices.md). A notice stays only when something is broken, a decision is needed or an operation is still running
- **Before you work with popout windows, a stylesheet, or a status bar item in every window:** [windows-and-styles.md](./docs/agents/windows-and-styles.md)
- **Before you open, find or patch a leaf or a view, or store something in the workspace layout:** [views-and-workspace.md](./docs/agents/views-and-workspace.md) (L14)
- **Before you change the File Explorer's root menu or its decorations:** [file-explorer.md](./docs/agents/file-explorer.md)
- **Before you change rendered markdown, a code block processor, a Reading view refresh, syntax highlighting or an embed:** [rendered-markdown.md](./docs/agents/rendered-markdown.md)
- **Before you change an input suggest, an editor suggest, a hotkey field, a list setting or the command toggles of a modal:** [inputs-and-modals.md](./docs/agents/inputs-and-modals.md)
- **Before you change the embeddable Markdown editor:** [embeddable-markdown-editor.md](./docs/agents/embeddable-markdown-editor.md)

Platform and network:

- **Before you add a module that uses a Node builtin, `window.electron` or a mobile-only API, name its test, add a runtime dependency, or write a regular expression with a lookbehind:** [platform-only-modules.md](./docs/agents/platform-only-modules.md) (L5, L6). Such a module takes a `desktop-` or `mobile-` file name prefix, importing any module must be safe on both platforms, and a lookbehind is not allowed
- **Before you send a request or fetch a release asset:** [http-and-release-assets.md](./docs/agents/http-and-release-assets.md)
- **Before you change a worker component, the worker protocol or the WebAssembly loader:** [workers-and-wasm.md](./docs/agents/workers-and-wasm.md)

Tests:

- **When a unit test times out, a mock does not apply, a global is missing or cannot be stubbed, or a test log shows only totals; and before you change `vitest.config.ts` or run the mutation tests:** [unit-tests.md](./docs/agents/unit-tests.md)
- **Before you write, run or fix an integration test:** [integration-tests.md](./docs/agents/integration-tests.md) (L16). Run the suites through `npm run test:integration`, never through `npx vitest` while `VITEST_MAX_WORKERS` is set
- **Before you change a trusted-input helper (`clickElement`, `pressKey` and the rest) or `ensureLayoutReady`:** [trusted-input.md](./docs/agents/trusted-input.md) (L4). The integration harness holds a copy that changes with it
- **Before you work around an Obsidian bug, remove such a workaround, or answer a red canary:** [workaround-canaries.md](./docs/agents/workaround-canaries.md)

Build, docs and release:

- **Before you change a `build:*` step or a generated barrel, or how a script, a test or `tsconfig.json` resolves this package or a sibling:** [build-and-layout.md](./docs/agents/build-and-layout.md)
- **Before you add, move, update or widen a dependency, a peer range or a pin:** [dependencies.md](./docs/agents/dependencies.md). The CodeMirror pins move with `obsidian`, in the same commit
- **Before you change a guide, a snippet or a screenshot in one, or the documentation site:** [docs-site.md](./docs/agents/docs-site.md)
- **Before you release this package:** [releasing.md](./docs/agents/releasing.md)

**New text goes into a topic file, never here.** A new topic gets a line above in the same commit. An agent loads this whole file into every session, so it stays under 40000 characters.

## Commands

Every script is a thin entry point under `scripts/`, run with plain `node`, over the shared tooling in `@mnaoumov/typescript-dev-toolkit` (and `@mnaoumov/obsidian-dev-toolkit` for an Obsidian package).

- `npm run gate` — **the branch gate: run it before committing.** It is the same code `npm run release` runs as its release preflight: the lockfile check, `format:check`, `spellcheck`, `lint:md`, `build`, `lint`, `find-overexposed`, `test:coverage`. `npm run gate -- --no-build` skips the build when the output is current. CI (`.github/workflows/ci.yml`) runs the whole gate.
- `npm run build` — every `build:*` step this package defines, in order (`scripts/build.ts`).
- `npm run smoke:pack` — packs `dist/`, installs the tarball into an empty project and loads every exported module. Run it after `npm run build`; CI runs it after the gate. See [build-and-layout.md](./docs/agents/build-and-layout.md).
- `npm test` / `npm run test:coverage` / `npm run test:watch` — the unit tests; `test:coverage` holds all four thresholds at 100%. Arguments after `--` reach vitest, so `npm test -- src/foo.test.ts` runs that one file.
- `npm run test:integration` — the Obsidian suites, desktop and Android. `npm run test:canaries` runs only the Obsidian workaround canaries, on the shared desktop instance.
- `npm run test:mutation [-- src/<module>.ts ...]` — Stryker mutation testing, on demand and never in the gate. It mutates the tree in place, so read [unit-tests.md](./docs/agents/unit-tests.md) first.
- `npm run lint` / `npm run lint:fix` — ESLint. A warning fails it. ESLint is type-aware and reads the generated barrels, so build first on a fresh clone.
- `npm run lint:md` / `npm run lint:md:fix`, `npm run format` / `npm run format:check`, `npm run spellcheck` — markdownlint (with the soft-break rule on: every paragraph is one physical line), dprint and cspell.
- `npm run docs:build` / `npm run docs:dev` / `npm run docs:preview`, `npm run docs:screenshots` and `npm run docs:check-snippets` — the documentation site, the screenshots of its guides and the type check of their snippets. See [docs-site.md](./docs/agents/docs-site.md).
- `npm run commit` — a guided Conventional-Commits message.
- `npm run release '--' <type> [--no-changelog-editing]` — the release. Quote the `--` in PowerShell.

## Commits

Conventional Commits, enforced by commitlint in the `commit-msg` hook, which also refuses a header the spellchecker rejects. The `pre-commit` hook runs nano-staged: spellcheck, `lint:fix`, `format` and `lint:md:fix` on the staged files. Set `NANO_STAGED=0` in a gitignored `.env` to skip it.

## Carried over from obsidian-dev-utils

These sections were written in the `obsidian-dev-utils` workspace, where this package lived until it moved here with its history, and they still govern it. "This repository" or "this library" in them means that workspace; a path of another package is written `mnaoumov/<package>:<path>`, the file in that package's own repository.

The same holds for the text carried into [api-design.md](./docs/agents/api-design.md), [commands.md](./docs/agents/commands.md), [cross-plugin-apis.md](./docs/agents/cross-plugin-apis.md), [frontmatter.md](./docs/agents/frontmatter.md), [integration-tests.md](./docs/agents/integration-tests.md), [links-and-references.md](./docs/agents/links-and-references.md), [metadata-cache.md](./docs/agents/metadata-cache.md), [platform-only-modules.md](./docs/agents/platform-only-modules.md), [plugin-lifecycle.md](./docs/agents/plugin-lifecycle.md), [rename-and-delete.md](./docs/agents/rename-and-delete.md), [shared-state.md](./docs/agents/shared-state.md), [trusted-input.md](./docs/agents/trusted-input.md), [unit-tests.md](./docs/agents/unit-tests.md), [vault-files.md](./docs/agents/vault-files.md) and [views-and-workspace.md](./docs/agents/views-and-workspace.md).

### File Structure

Every source file follows this pattern:

```typescript
/**
 * @file
 *
 * Brief description of module purpose.
 */

import type { SomeType } from './some-module.ts';

import { something } from './other-module.ts';

export function myFunction(param: Type): ReturnType {
  // ...
}
```

### Naming

- Directories: kebab-case (e.g., `script-utils/bundlers/esbuild-impl`, `test-runners`)
- **Exception:** `constructors/` files use camelCase matching the exported function name (e.g., `getDomEventsHandlersConstructor.ts`), mirroring the `obsidian-typings` Constructors convention
- **An `Async` suffix disambiguates, it does NOT mean "this returns a promise".** Add it only when a synchronous counterpart of the same name already exists and would otherwise collide. Being `async` is never on its own a reason for the suffix — measured 2026-07-31, ~18 suffixed members against ~179 async members without one, and **every** established use resolves a name collision: `onloadAsync` (Obsidian's `onload`), `hideAsync`, `triggerAsync`/`tryTriggerAsync`, `createDivAsync`/`createElAsync`/… (Obsidian's sync `createDiv`/`createEl`), `setTimeoutAsync`/`requestAnimationFrameAsync`/`setImmediateAsync`/ `nextTickAsync` (the callback-based globals), `replaceAllAsync` (`String.replaceAll`), `noopAsync` (`noop`). (`invokeAsyncSafely` is not a counter-example — its `Async` is mid-name, describing what it invokes.) A `*Params` interface is named after its method, so it follows the method either way.

### Documentation

- Every exported function/class requires JSDoc with `@param` and `@returns` tags
- Every file requires a `@file` JSDoc comment at the top
- Test files and mock files are exempt from documentation requirements

### Imports

- Sorted alphabetically (enforced by `eslint-plugin-perfectionist`)
- Always include `.ts` extension in relative imports
