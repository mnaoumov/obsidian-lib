/**
 * @file
 *
 * The probe the plugin-API consumer plugin exposes for the integration test.
 *
 * The consumer plugin sets it on its own instance, so an `evalInObsidian` closure, which cannot import anything,
 * reads it through `app.plugins.getPlugin` to drive the watch and read back plain, serializable results. The test
 * file imports these types with `import type`, which esbuild erases.
 */

import type { Plugin } from 'obsidian';

/**
 * What one probe call reports back about a cached (possibly revoked) handle.
 */
export interface CachedApiProbeResult {
  /**
   * `<ErrorName>: <message>` when the read threw, otherwise `null`.
   *
   * The name is compared as a STRING on purpose: the consumer's `PluginApiRevokedError` class comes from a
   * different bundle than the provider's, so no `instanceof` across the two could ever hold.
   */
  readonly error: null | string;

  /**
   * The greeting the cached handle produced, or `null` when the read threw.
   */
  readonly greeting: null | string;
}

/**
 * The surface the consumer plugin exposes for the integration test to drive.
 */
export interface PluginApiIntegrationTestProbe {
  /**
   * Stashes the CURRENT `^2` handle in a field, the way a consumer that caches the API would.
   */
  cacheCurrentApi(): void;

  /**
   * Reads the `^1` watch.
   *
   * @returns The greeting, or `null` when no `^1` API is available.
   */
  greetV1(): null | string;

  /**
   * Reads the `^2` watch.
   *
   * @returns The greeting, or `null` when no `^2` API is available.
   */
  greetV2(): null | string;

  /**
   * Says whether the feature surface gated on the provider is loaded right now.
   *
   * @returns Whether the gate is open.
   */
  isGatedSurfaceLoaded(): boolean;

  /**
   * Reads what the gate has announced so far.
   *
   * @returns The text of every notice the gate showed, oldest first.
   */
  readGateNotices(): string[];

  /**
   * Calls through the handle stashed by {@link PluginApiIntegrationTestProbe.cacheCurrentApi}.
   *
   * @returns What the call produced, or the error it threw.
   */
  readCachedApi(): CachedApiProbeResult;

  /**
   * Turns the payload-validation debug switch on, calls `greet` with an argument the PROVIDER's schema rejects, and
   * turns the switch back off — so the call is validated by the consumer's copy of the library against a schema
   * authored and published by the provider's copy.
   *
   * @returns The error the validation raised, or the greeting if none did.
   */
  callWithInvalidInputWhileValidating(): CachedApiProbeResult;
}

/**
 * The consumer plugin as a closure reads it from `app.plugins.getPlugin`.
 */
export interface PluginApiIntegrationTestConsumerPlugin extends Plugin {
  /**
   * The probe, set in `onload`. The plugin is gone from `app.plugins` once it unloads, so nothing clears it.
   */
  readonly probe: PluginApiIntegrationTestProbe;
}
