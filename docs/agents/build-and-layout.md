# Build steps and the standalone layout

## Build steps

- `build:generate-merged` writes `src/__merged.ts`, the flat barrel behind the `lib` bag of `evalInObsidian` closures. `--include typescript-lib` flattens `@mnaoumov/typescript-lib`'s value exports in too, read from its published declarations (`node_modules/@mnaoumov/typescript-lib/dist/lib/esm/**/*.d.mts`). Every public value export must be unique across both.
- `build:stamp-generated` stamps `LIBRARY_VERSION` and `LIBRARY_STYLES` into the built `generated-during-build` modules; `build:styles` compiles `src/styles/main.scss` with `sass`. The declarations beside them are checked, not stamped: `src/generated-during-build.ts` widens both constants `as string`, so the `.d.cts` / `.d.mts` declare `string`, and the step throws if either still declares a placeholder literal. Until `1.0.1` they did, so a consumer's type for `LIBRARY_VERSION` was `"$(LIBRARY_VERSION)"`.
- `npm run smoke:pack` — packs `dist/` as a release would publish it, installs the tarball into an empty project and loads every exported module as ESM and as CommonJS (`smokePack` from `@mnaoumov/typescript-dev-toolkit/pack-smoke`, `scripts/smoke-pack.ts`). Run it after `npm run build`. `obsidian` is listed in `hostProvidedPackages`: its npm package is types only, so the 199 modules that reach it fail to load outside Obsidian, and that one cause is accepted while any other failure still fails. A module that stops reaching `obsidian` is no problem, but the list going unused fails the smoke as stale. It installs dependencies from the registry, so CI runs it as its own step after the gate, never inside it.

## Standalone layout

This package moved out of the `obsidian-dev-utils` workspace, with its history, on 2026-10-15. Five things differ from the workspace and are easy to undo by accident:

- **A sibling `@mnaoumov/*` package is an ordinary dependency, installed from npm.** There is no `@mnaoumov/source` export condition any more: `generateLibraryExports` writes none unless asked, and `package.json`'s dependencies are the package boundary the workspace's ESLint config used to enforce.
- **A package cannot install itself, so its own scripts never import it by name.** In the tooling packages the scripts import `../src/*.ts`, so the toolkit builds and lints itself from its sources.
- **A test-support package that depends on this one would otherwise bring a SECOND copy of it into a test run.** Where that happens (`typescript-lib`, `obsidian-lib`), `scripts/vitest-self-source.ts` resolves this package's own name onto `src/`, the test-support packages are listed in the vitest projects' `server.deps.inline` so their imports go through it, and `tsconfig.json`'s `paths` does the same for the types. Drop any of the three and a test-setup reset reaches a different module instance than the code under test.
- **A package a test mocks through must be processed by Vite.** A dependency Node loads directly ignores `vi.mock` and survives `vi.resetModules()`, so a test that mocks `node:fs` underneath a toolkit helper, or that loads a second copy of a module on purpose, needs that dependency in `server.deps.inline`.
- **The first `package-lock.json` was seeded from the workspace lock**, so every dependency starts at the version the workspace tested rather than at whatever each range resolves to today.
