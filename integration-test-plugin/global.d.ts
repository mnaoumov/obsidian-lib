/**
 * @file
 *
 * Global type augmentation for the integration test harness plugin.
 * Declares `@mnaoumov/obsidian-dev-toolkit`'s `window` namespace, `__obsidianDevToolkit`, and the strongly typed
 * library module the harness plugin publishes on it.
 */

// eslint-disable-next-line import-x/no-namespace -- Need entire module for typeof.
import type * as obsidianLib from '@mnaoumov/obsidian-lib';

declare global {
  /**
   * The `window` namespace of `@mnaoumov/obsidian-dev-toolkit`, whose lib resolver reads the library module here.
   */
  interface ObsidianDevToolkitNamespace {
    // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Installed on plugin load and deleted on unload.
    obsidianLibModule?: typeof obsidianLib;
  }

  interface Window {
    // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Created on plugin load and deleted on unload once empty.
    __obsidianDevToolkit?: ObsidianDevToolkitNamespace;
  }
}
