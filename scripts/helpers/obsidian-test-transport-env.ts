/**
 * @file
 *
 * Lets a run pick the Obsidian the shared desktop integration project boots, through environment variables, without
 * editing `vitest.config.ts`. The scheduled workaround-canary workflow uses it: a CI runner has no Obsidian installed,
 * so it pins an installer shell, the app version under test and a disabled Chromium sandbox. With none of the variables
 * set the project keeps its default, the newest Obsidian installed on the machine.
 */

import process from 'node:process';

/**
 * Pins the installer shell (`x.y.z`, `public-latest` or `catalyst-latest`), so no installed Obsidian is needed.
 */
export const OBSIDIAN_TEST_INSTALLER_VERSION_ENV_VARIABLE = 'OBSIDIAN_TEST_INSTALLER_VERSION';

/**
 * Pins the Obsidian app version (`x.y.z`, `public-latest` or `catalyst-latest`).
 */
export const OBSIDIAN_TEST_VERSION_ENV_VARIABLE = 'OBSIDIAN_TEST_VERSION';

/**
 * `1` launches Obsidian with `--no-sandbox`, which a Linux CI runner needs for an extracted installer shell.
 */
export const OBSIDIAN_TEST_DISABLE_SANDBOX_ENV_VARIABLE = 'OBSIDIAN_TEST_DISABLE_SANDBOX';

/**
 * The `environmentOptions` the variables describe: `obsidianTransport`, the transport the global setup boots, or
 * nothing. A record rather than an interface, because Vitest's `environmentOptions` has an index signature.
 */
export type DesktopTestEnvironmentOptions = Partial<Record<'obsidianTransport', DesktopTestTransportOptions>>;

/**
 * The desktop transport options the variables describe; the shape `obsidian-integration-testing` reads from
 * `environmentOptions.obsidianTransport`.
 */
export interface DesktopTestTransportOptions {
  /**
   * The installer shell to download.
   */
  readonly obsidianInstallerVersion?: string;

  /**
   * The app version to run.
   */
  readonly obsidianVersion?: string;

  /**
   * Whether to launch with `--no-sandbox`.
   */
  readonly shouldDisableSandbox?: boolean;

  /**
   * The desktop transport.
   */
  readonly type: 'obsidian-cdp';
}

/**
 * Builds the shared desktop project's `environmentOptions` from the environment.
 *
 * @param env - The environment to read; the process environment by default.
 * @returns `{ obsidianTransport }` when any variable is set, otherwise an empty object, which keeps the default.
 * @throws If `OBSIDIAN_TEST_DISABLE_SANDBOX` holds anything but `1`, `0` or nothing.
 */
export function buildDesktopTestEnvironmentOptions(env: Readonly<Record<string, string | undefined>> = process.env): DesktopTestEnvironmentOptions {
  const obsidianInstallerVersion = readNonEmpty(env[OBSIDIAN_TEST_INSTALLER_VERSION_ENV_VARIABLE]);
  const obsidianVersion = readNonEmpty(env[OBSIDIAN_TEST_VERSION_ENV_VARIABLE]);
  const rawDisableSandbox = readNonEmpty(env[OBSIDIAN_TEST_DISABLE_SANDBOX_ENV_VARIABLE]);
  if (rawDisableSandbox !== null && rawDisableSandbox !== '0' && rawDisableSandbox !== '1') {
    throw new Error(`${OBSIDIAN_TEST_DISABLE_SANDBOX_ENV_VARIABLE} must be 1 or 0, not '${rawDisableSandbox}'.`);
  }

  if (obsidianInstallerVersion === null && obsidianVersion === null && rawDisableSandbox === null) {
    return {};
  }

  return {
    obsidianTransport: {
      ...(obsidianInstallerVersion !== null && { obsidianInstallerVersion }),
      ...(obsidianVersion !== null && { obsidianVersion }),
      ...(rawDisableSandbox !== null && { shouldDisableSandbox: rawDisableSandbox === '1' }),
      type: 'obsidian-cdp'
    }
  };
}

function readNonEmpty(rawValue: string | undefined): null | string {
  const value = rawValue?.trim() ?? '';
  return value === '' ? null : value;
}
