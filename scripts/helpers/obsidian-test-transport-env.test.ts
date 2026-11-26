import {
  describe,
  expect,
  it
} from 'vitest';

import { buildDesktopTestEnvironmentOptions } from './obsidian-test-transport-env.ts';

describe('buildDesktopTestEnvironmentOptions', () => {
  it('keeps the default when no variable is set', () => {
    expect(buildDesktopTestEnvironmentOptions({})).toEqual({});
    expect(buildDesktopTestEnvironmentOptions({ OBSIDIAN_TEST_VERSION: '  ' })).toEqual({});
  });

  it('pins the installer, the app version and the sandbox', () => {
    expect(buildDesktopTestEnvironmentOptions({
      OBSIDIAN_TEST_DISABLE_SANDBOX: '1',
      OBSIDIAN_TEST_INSTALLER_VERSION: '1.15.1',
      OBSIDIAN_TEST_VERSION: ' catalyst-latest '
    })).toEqual({
      obsidianTransport: {
        obsidianInstallerVersion: '1.15.1',
        obsidianVersion: 'catalyst-latest',
        shouldDisableSandbox: true,
        type: 'obsidian-cdp'
      }
    });
  });

  it('sets only what was given', () => {
    expect(buildDesktopTestEnvironmentOptions({ OBSIDIAN_TEST_DISABLE_SANDBOX: '0' })).toEqual({
      obsidianTransport: { shouldDisableSandbox: false, type: 'obsidian-cdp' }
    });
  });

  it('refuses a sandbox value it cannot read', () => {
    expect(() => buildDesktopTestEnvironmentOptions({ OBSIDIAN_TEST_DISABLE_SANDBOX: 'yes' })).toThrow('must be 1 or 0');
  });
});
