/**
 * @file
 *
 * Builds the integration test harness plugin — the plugin that exposes the whole library on
 * `window.__obsidianDevToolkit.obsidianLibModule`, which is what makes every helper reachable as `lib.<helper>` inside
 * an `evalInObsidian` closure.
 *
 * Two callers, two output folders:
 *
 * - `npm run build:integration-test-plugin` builds it into `dist/integration-test-plugin/`, which SHIPS in
 *   the package so a consumer plugin can seed it into its own integration-test vault (see
 *   `src/script-utils/test-runners/integration-test-plugin.ts`).
 * - This repo's own Obsidian integration global setup builds it into `dist/dev/`, because that is where
 *   `obsidian-integration-testing` looks for the plugin-under-test.
 */

import type { Plugin } from 'esbuild';

import { build } from 'esbuild';
import { existsSync } from 'node:fs';
import {
  cp,
  mkdir,
  readFile,
  rm
} from 'node:fs/promises';
import { builtinModules } from 'node:module';
import {
  join,
  resolve
} from 'node:path';

import { assertMobileLoadableBundle } from './assert-mobile-loadable-bundle.ts';

const PROJECT_ROOT = join(import.meta.dirname, '../..');
const PLUGIN_DIR = join(PROJECT_ROOT, 'integration-test-plugin');

/**
 * Parameters for {@link buildIntegrationTestPlugin}.
 */
export interface BuildIntegrationTestPluginParams {
  /**
   * Folder, relative to the current working folder, to write `main.js` and `manifest.json` into. Recreated from scratch on
   * every build.
   */
  readonly outDirectory: string;

  /**
   * Whether to embed an inline source map. On for this repo's own `dist/dev` build, where it makes an
   * integration-test failure readable; off for the shipped copy, which a consumer only ever seeds into a
   * temp vault (and has to sync to a device), so the extra megabytes buy nothing.
   *
   * @default true
   */
  readonly shouldGenerateSourceMap?: boolean;
}

interface PackageJsonVersion {
  readonly version: string;
}

/**
 * Bundles the integration test plugin into `<outDir>/main.js` and copies `manifest.json` alongside it.
 *
 * @param params - The parameters for building the plugin.
 */
export async function buildIntegrationTestPlugin(params: BuildIntegrationTestPluginParams): Promise<void> {
  const outDirectoryPath = resolve(params.outDirectory);
  const mainJsPath = join(outDirectoryPath, 'main.js');

  if (existsSync(outDirectoryPath)) {
    await rm(outDirectoryPath, { recursive: true });
  }
  await mkdir(outDirectoryPath, { recursive: true });

  const packageJson = JSON.parse(await readFile(join(PROJECT_ROOT, 'package.json'), 'utf-8')) as PackageJsonVersion;

  await build({
    // The plugin exposes this package's sources, which is what the tests are testing.
    alias: {
      '@mnaoumov/obsidian-lib': join(PROJECT_ROOT, 'src')
    },
    bundle: true,
    // Resolve dependencies exactly as `buildObsidianPlugin` does for a consumer (see the comment beside its
    // `conditions` option): browser builds, never a Node one, since this bundle is the worst-case consumer the
    // mobile-load check below stands in for.
    conditions: ['browser'],
    entryPoints: [join(PLUGIN_DIR, 'main.ts')],
    external: [
      'obsidian',
      'electron',
      '@codemirror/language',
      '@codemirror/state',
      '@codemirror/view',
      '@lezer/common',
      ...builtinModules,
      'node:*'
    ],
    format: 'cjs',
    logLevel: 'info',
    mainFields: ['main', 'module'],
    outfile: mainJsPath,
    platform: 'neutral',
    plugins: [createLibraryVersionStampPlugin(packageJson.version)],
    sourcemap: (params.shouldGenerateSourceMap ?? true) ? 'inline' : false,
    target: 'ES2022'
  });

  // This plugin has to load on a phone — an Android integration run seeds this very bundle into its
  // vault — and a load-time reach for a platform-only API surfaces there as an opaque plugin-failed-to-load
  // error, with every test in the project failing behind it. Catch it here instead.
  assertMobileLoadableBundle({
    bundlePath: mainJsPath,
    bundleSource: await readFile(mainJsPath, 'utf-8')
  });

  await cp(join(PLUGIN_DIR, 'manifest.json'), join(outDirectoryPath, 'manifest.json'));
}

/**
 * Stamps `LIBRARY_VERSION` in the bundled sources with this package's version, as `build:stamp-generated` does for
 * the published output.
 *
 * Left as its placeholder, the harness records `$(LIBRARY_VERSION)` as the shared state's `lastLibraryVersion` once a
 * test runs `initPluginContext`, and a real plugin bundling a published copy of the library then throws on it in
 * `compareVersions` and fails to load.
 *
 * @param version - The version to stamp.
 * @returns The esbuild plugin.
 */
function createLibraryVersionStampPlugin(version: string): Plugin {
  const placeholder = '\'$(LIBRARY_VERSION)\'';
  return {
    name: 'stamp-library-version',
    setup(pluginBuild): void {
      pluginBuild.onLoad({ filter: /[\\/]src[\\/]generated-during-build\.ts$/ }, async (loadArguments) => {
        const source = await readFile(loadArguments.path, 'utf-8');
        if (!source.includes(placeholder)) {
          throw new Error(`${loadArguments.path} no longer holds the ${placeholder} placeholder.`);
        }
        return {
          contents: source.replace(placeholder, () => JSON.stringify(version)),
          loader: 'ts'
        };
      });
    }
  };
}
