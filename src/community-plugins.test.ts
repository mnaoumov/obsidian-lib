import type {
  App,
  DataAdapter,
  PluginManifest,
  RequestUrlParam,
  Stat,
  Vault
} from 'obsidian';

import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { EMPTY } from '@mnaoumov/typescript-lib/string';
import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import {
  configureCommunityPlugin,
  ConfigureCommunityPluginResult,
  disableCommunityPlugin,
  enableCommunityPlugin,
  getCommunityPluginRepo,
  getLatestReleaseVersion,
  installCommunityPlugin,
  installConfigureEnableCommunityPlugin,
  PluginEnableRefusedError,
  searchCommunityPlugins,
  toggleEnableCommunityPlugin,
  toggleInstallCommunityPlugin,
  uninstallCommunityPlugin,
  updateCommunityPlugin,
  UpdateCommunityPluginResult
} from './community-plugins.ts';
import { FILE_SYSTEM_TIMEOUT_MESSAGE } from './file-system-timeout.ts';

interface AppMock {
  readonly adapterRead: DataAdapter['read'];
  readonly adapterStat: DataAdapter['stat'];
  readonly adapterWrite: DataAdapter['write'];
  readonly app: App;
  readonly disablePluginAndSave: App['plugins']['disablePluginAndSave'];
  readonly enablePluginAndSave: App['plugins']['enablePluginAndSave'];
  readonly installPlugin: App['plugins']['installPlugin'];
  readonly manifests: App['plugins']['manifests'];
  readonly uninstallPlugin: App['plugins']['uninstallPlugin'];
}

interface CreateAppOptions {
  readonly enabledIds?: string[];
  readonly existingPluginData?: object;
  readonly existingRawPluginData?: string;
  readonly installedIds?: string[];
  // Installed plugins whose manifest carries a version, keyed by id.
  readonly installedVersions?: Record<string, string>;
  // The loaded plugin instances, keyed by id. A plugin only appears here once it is running, which is
  // what lets `configureCommunityPlugin` tell a live plugin from a merely installed one.
  readonly loadedPlugins?: Record<string, unknown>;
}

const { mockRequestUrl } = vi.hoisted(() => ({
  mockRequestUrl: vi.fn()
}));

vi.mock('obsidian', async (importOriginal) => {
  const actual = await importOriginal<typeof import('obsidian')>();
  return {
    ...actual,
    requestUrl: mockRequestUrl
  };
});

interface RegistryEntry {
  readonly author: string;
  readonly description: string;
  readonly id: string;
  readonly name: string;
  readonly repo: string;
}

const DIRECTORY_REGISTRY_URL = 'https://community.obsidian.md/assets/community-plugins.json';
const LEGACY_REGISTRY_URL = 'https://raw.githubusercontent.com/obsidianmd/obsidian-releases/HEAD/community-plugins.json';

const REGISTRY: RegistryEntry[] = [
  {
    author: 'Author A',
    description: 'Description A',
    id: 'plugin-a',
    name: 'Plugin A',
    repo: 'owner-a/plugin-a'
  },
  {
    author: 'Author B',
    description: 'Description B',
    id: 'plugin-b',
    name: 'Plugin B',
    repo: 'owner-b/plugin-b'
  }
];

// The community directory's own entry for a plugin the legacy registry also lists, told apart by its repo and name.
const DIRECTORY_PLUGIN_A: RegistryEntry = {
  author: 'Author A',
  description: 'Description A',
  id: 'plugin-a',
  name: 'Plugin A (directory)',
  repo: 'directory-owner/plugin-a'
};

const LATEST_VERSION = '1.2.3';

const FILE_STAT: Stat = { ctime: 0, mtime: 0, size: 1, type: 'file' };

const MANIFEST: PluginManifest = {
  author: 'Author A',
  description: 'Description A',
  id: 'plugin-a',
  minAppVersion: '1.0.0',
  name: 'Plugin A',
  version: LATEST_VERSION
};

function createApp(options: CreateAppOptions = {}): AppMock {
  const enabledPlugins = new Set(options.enabledIds);
  const disablePluginAndSave = vi.fn<App['plugins']['disablePluginAndSave']>().mockImplementation((id) => {
    enabledPlugins.delete(id);
    return noopAsync();
  });
  const checkEnablePluginAndSave = vi.fn<App['plugins']['enablePluginAndSave']>().mockImplementation((id) => {
    enabledPlugins.add(id);
    return Promise.resolve(true);
  });
  // A null-prototype record so the strict proxy does not re-wrap it: missing-key reads must return
  // `undefined` (plugin not installed), not throw as an unmocked-property access.
  const manifests: App['plugins']['manifests'] = {};
  Object.setPrototypeOf(manifests, null);
  // Like Obsidian's own, a successful install registers the manifest and an uninstall removes it.
  const checkInstallPlugin = vi.fn<App['plugins']['installPlugin']>().mockImplementation((_repo, _version, manifest) => {
    manifests[manifest.id] = manifest;
    return Promise.resolve(true);
  });
  const uninstallPlugin = vi.fn<App['plugins']['uninstallPlugin']>().mockImplementation((id) => {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- The mock mirrors Obsidian removing the manifest by id.
    delete manifests[id];
    return noopAsync();
  });
  for (const id of options.installedIds ?? []) {
    manifests[id] = strictProxy<PluginManifest>({ id });
  }
  for (const [id, version] of Object.entries(options.installedVersions ?? {})) {
    manifests[id] = strictProxy<PluginManifest>({ id, version });
  }

  // Same null-prototype treatment as `manifests`: a plugin that is not running must read as `undefined`
  // rather than throw, since that is exactly the case the `data.json` fallback exists for.
  const plugins = castTo<App['plugins']['plugins']>({});
  Object.setPrototypeOf(plugins, null);
  for (const [id, instance] of Object.entries(options.loadedPlugins ?? {})) {
    plugins[id] = castTo<App['plugins']['plugins'][string]>(instance);
  }

  const existingData = options.existingRawPluginData
    ?? (options.existingPluginData === undefined ? undefined : JSON.stringify(options.existingPluginData));
  const checkAdapterExists = vi.fn<DataAdapter['exists']>().mockResolvedValue(existingData !== undefined);
  const adapterStat = vi.fn<DataAdapter['stat']>().mockResolvedValue(existingData === undefined ? null : FILE_STAT);
  const adapterRead = vi.fn<DataAdapter['read']>().mockResolvedValue(existingData ?? '{}');
  const adapterWrite = vi.fn<DataAdapter['write']>().mockResolvedValue();

  const app = strictProxy<App>({
    plugins: strictProxy<App['plugins']>({
      disablePluginAndSave,
      enabledPlugins,
      enablePluginAndSave: checkEnablePluginAndSave,
      installPlugin: checkInstallPlugin,
      manifests,
      plugins,
      uninstallPlugin
    }),
    vault: strictProxy<Vault>({
      adapter: strictProxy<DataAdapter>({
        exists: checkAdapterExists,
        read: adapterRead,
        stat: adapterStat,
        write: adapterWrite
      }),
      // eslint-disable-next-line unicorn/name-replacements -- `configDir` is declared by `obsidian`; renaming it here would not match the API.
      configDir: `${EMPTY}.obsidian`
    })
  });

  return {
    adapterRead,
    adapterStat,
    adapterWrite,
    app,
    disablePluginAndSave,
    enablePluginAndSave: checkEnablePluginAndSave,
    installPlugin: checkInstallPlugin,
    manifests,
    uninstallPlugin
  };
}

function getRequestedUrls(): string[] {
  return mockRequestUrl.mock.calls.map(([argument]) => (typeof argument === 'string' ? argument : (argument as RequestUrlParam).url));
}

// Serves each registry from its own value, an `Error` making that registry's fetch fail.
function mockRegistries(registries: Readonly<Record<'directory' | 'legacy', Error | RegistryEntry[]>>): void {
  mockRequestUrl.mockImplementation((argument: RequestUrlParam | string) => {
    const url = typeof argument === 'string' ? argument : argument.url;
    const registry = url === DIRECTORY_REGISTRY_URL ? registries.directory : registries.legacy;
    return registry instanceof Error ? Promise.reject(registry) : Promise.resolve({ json: registry });
  });
}

function mockRegistryAndReleases(): void {
  mockRequestUrl.mockImplementation((argument: RequestUrlParam | string) => {
    const url = typeof argument === 'string' ? argument : argument.url;
    if (url.includes('community-plugins.json')) {
      return Promise.resolve({ json: REGISTRY });
    }
    if (url.includes('releases/latest')) {
      // eslint-disable-next-line camelcase -- The field name is dictated by the GitHub API JSON.
      return Promise.resolve({ json: { tag_name: LATEST_VERSION } });
    }
    return url.includes('manifest.json') ? Promise.resolve({ json: MANIFEST }) : Promise.reject(new Error(`Unexpected URL: ${url}`));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockRequestUrl.mockResolvedValue({ json: REGISTRY });
});

describe('getCommunityPluginRepo', () => {
  it('should return the repo for a listed plugin', async () => {
    expect(await getCommunityPluginRepo('plugin-b')).toBe('owner-b/plugin-b');
  });

  it('should return null for an unlisted plugin', async () => {
    expect(await getCommunityPluginRepo('missing-plugin')).toBeNull();
  });

  it('should fetch the registry only once across calls', async () => {
    await getCommunityPluginRepo('plugin-a');
    await getCommunityPluginRepo('plugin-b');
    expect(mockRequestUrl).toHaveBeenCalledTimes(1);
  });

  it('should not cache a failed fetch and retry on the next call', async () => {
    mockRequestUrl
      .mockRejectedValueOnce(new Error('directory down'))
      .mockRejectedValueOnce(new Error('legacy down'));
    await expect(getCommunityPluginRepo('plugin-a')).rejects.toThrow('directory down');
    expect(await getCommunityPluginRepo('plugin-a')).toBe('owner-a/plugin-a');
    expect(mockRequestUrl).toHaveBeenCalledTimes(3);
  });

  it('should ask the community directory first and not fetch the legacy registry when it lists the plugin', async () => {
    mockRegistries({ directory: [DIRECTORY_PLUGIN_A], legacy: REGISTRY });
    expect(await getCommunityPluginRepo('plugin-a')).toBe('directory-owner/plugin-a');
    expect(getRequestedUrls()).toStrictEqual([DIRECTORY_REGISTRY_URL]);
  });

  // `folder-notes` dropped out of one registry on 2026-11-30 while the other still listed it.
  it('should fall back to the legacy registry when the directory does not list the plugin', async () => {
    mockRegistries({ directory: [], legacy: REGISTRY });
    expect(await getCommunityPluginRepo('plugin-b')).toBe('owner-b/plugin-b');
    expect(getRequestedUrls()).toStrictEqual([DIRECTORY_REGISTRY_URL, LEGACY_REGISTRY_URL]);
  });

  it('should fall back to the legacy registry when the directory cannot be read', async () => {
    mockRegistries({ directory: new Error('directory down'), legacy: REGISTRY });
    expect(await getCommunityPluginRepo('plugin-b')).toBe('owner-b/plugin-b');
  });

  it('should return null rather than throw when only one registry could be read and neither lists the plugin', async () => {
    mockRegistries({ directory: REGISTRY, legacy: new Error('legacy down') });
    expect(await getCommunityPluginRepo('missing-plugin')).toBeNull();
  });
});

describe('getLatestReleaseVersion', () => {
  it('should return the latest release tag name', async () => {
    mockRegistryAndReleases();
    expect(await getLatestReleaseVersion('owner-a/plugin-a')).toBe(LATEST_VERSION);
  });
});

describe('installCommunityPlugin', () => {
  it('should install a plugin that is not yet installed', async () => {
    mockRegistryAndReleases();
    const { app, installPlugin } = createApp();
    await installCommunityPlugin({ app, pluginId: 'plugin-a' });
    expect(installPlugin).toHaveBeenCalledWith('owner-a/plugin-a', LATEST_VERSION, MANIFEST);
  });

  it('should be a no-op when the plugin is already installed', async () => {
    const { app, installPlugin } = createApp({ installedIds: ['plugin-a'] });
    await installCommunityPlugin({ app, pluginId: 'plugin-a' });
    expect(installPlugin).not.toHaveBeenCalled();
    expect(mockRequestUrl).not.toHaveBeenCalled();
  });

  it('should throw when the plugin is not listed in the registry', async () => {
    mockRegistryAndReleases();
    const { app } = createApp();
    await expect(installCommunityPlugin({ app, pluginId: 'missing-plugin' }))
      .rejects.toThrow('Plugin \'missing-plugin\' was not found in the Obsidian community plugins registry.');
  });

  it('should install from the fallback repo when no registry lists the plugin', async () => {
    mockRegistryAndReleases();
    const { app, installPlugin, manifests } = createApp();
    vi.mocked(installPlugin).mockImplementation(() => {
      manifests['missing-plugin'] = MANIFEST;
      return Promise.resolve(true);
    });
    await installCommunityPlugin({ app, fallbackRepo: 'owner-x/missing-plugin', pluginId: 'missing-plugin' });
    expect(installPlugin).toHaveBeenCalledWith('owner-x/missing-plugin', LATEST_VERSION, MANIFEST);
  });

  it('should throw when Obsidian\'s install leaves the plugin uninstalled', async () => {
    mockRegistryAndReleases();
    const { app, installPlugin } = createApp();
    // Obsidian reports a failed download as a notice and returns.
    vi.mocked(installPlugin).mockResolvedValue(false);
    await expect(installCommunityPlugin({ app, pluginId: 'plugin-a' }))
      .rejects.toThrow('Installing plugin \'plugin-a\' 1.2.3 from owner-a/plugin-a left it uninstalled.');
  });

  it('should prefer the registry repo over the fallback repo', async () => {
    mockRegistryAndReleases();
    const { app, installPlugin } = createApp();
    await installCommunityPlugin({ app, fallbackRepo: 'owner-x/plugin-a', pluginId: 'plugin-a' });
    expect(installPlugin).toHaveBeenCalledWith('owner-a/plugin-a', LATEST_VERSION, MANIFEST);
  });
});

describe('updateCommunityPlugin', () => {
  it('should install the latest release over an older installed copy', async () => {
    mockRegistryAndReleases();
    const { app, installPlugin, manifests } = createApp({ installedVersions: { 'plugin-a': '1.0.0' } });
    vi.mocked(installPlugin).mockImplementation((_repo, _version, manifest) => {
      manifests[manifest.id] = strictProxy<PluginManifest>({ id: manifest.id, version: manifest.version });
      return Promise.resolve(true);
    });
    expect(await updateCommunityPlugin({ app, pluginId: 'plugin-a' })).toBe(UpdateCommunityPluginResult.Updated);
    expect(installPlugin).toHaveBeenCalledWith('owner-a/plugin-a', LATEST_VERSION, MANIFEST);
  });

  it('should skip the download when the installed copy is already the latest release', async () => {
    mockRegistryAndReleases();
    const { app, installPlugin } = createApp({ installedVersions: { 'plugin-a': LATEST_VERSION } });
    expect(await updateCommunityPlugin({ app, pluginId: 'plugin-a' })).toBe(UpdateCommunityPluginResult.AlreadyUpToDate);
    expect(installPlugin).not.toHaveBeenCalled();
  });

  it('should attempt the update when the installed version cannot be parsed', async () => {
    mockRegistryAndReleases();
    const { app, installPlugin } = createApp({ installedVersions: { 'plugin-a': 'not-a-version' } });
    // A failed install that leaves the old manifest in place.
    vi.mocked(installPlugin).mockResolvedValue(false);
    await expect(updateCommunityPlugin({ app, pluginId: 'plugin-a' }))
      .rejects.toThrow('Updating plugin \'plugin-a\' to 1.2.3 left version not-a-version installed.');
    expect(installPlugin).toHaveBeenCalledOnce();
  });

  it('should throw when the install leaves no manifest behind', async () => {
    mockRegistryAndReleases();
    const { app, installPlugin, manifests } = createApp({ installedVersions: { 'plugin-a': '1.0.0' } });
    vi.mocked(installPlugin).mockImplementation(() => {
      delete manifests['plugin-a'];
      return Promise.resolve(true);
    });
    await expect(updateCommunityPlugin({ app, pluginId: 'plugin-a' }))
      .rejects.toThrow('Updating plugin \'plugin-a\' to 1.2.3 left version (none) installed.');
  });

  it('should throw when the plugin is not installed', async () => {
    const { app } = createApp();
    await expect(updateCommunityPlugin({ app, pluginId: 'plugin-a' }))
      .rejects.toThrow('Plugin \'plugin-a\' is not installed, so it cannot be updated.');
  });

  it('should throw when the plugin is not listed in the registry', async () => {
    mockRegistryAndReleases();
    const { app } = createApp({ installedVersions: { 'missing-plugin': '1.0.0' } });
    await expect(updateCommunityPlugin({ app, pluginId: 'missing-plugin' }))
      .rejects.toThrow('Plugin \'missing-plugin\' was not found in the Obsidian community plugins registry.');
  });
});

describe('installConfigureEnableCommunityPlugin', () => {
  it('should configure then enable a not-yet-enabled plugin', async () => {
    const { adapterWrite, app, disablePluginAndSave, enablePluginAndSave } = createApp({ installedIds: ['plugin-a'] });
    await installConfigureEnableCommunityPlugin({ app, pluginId: 'plugin-a', settings: { modulesRoot: 'root-x' } });
    expect(adapterWrite).toHaveBeenCalled();
    expect(enablePluginAndSave).toHaveBeenCalledWith('plugin-a');
    expect(disablePluginAndSave).not.toHaveBeenCalled();
  });

  it('should skip configuration when no settings are given', async () => {
    const { adapterWrite, app, enablePluginAndSave } = createApp({ installedIds: ['plugin-a'] });
    await installConfigureEnableCommunityPlugin({ app, pluginId: 'plugin-a' });
    expect(adapterWrite).not.toHaveBeenCalled();
    expect(enablePluginAndSave).toHaveBeenCalledWith('plugin-a');
  });

  it('should disable and re-enable an already-enabled plugin when settings change', async () => {
    const { app, disablePluginAndSave, enablePluginAndSave } = createApp({
      enabledIds: ['plugin-a'],
      existingPluginData: { modulesRoot: 'old' },
      installedIds: ['plugin-a']
    });
    await installConfigureEnableCommunityPlugin({ app, pluginId: 'plugin-a', settings: { modulesRoot: 'new' } });
    expect(disablePluginAndSave).toHaveBeenCalledWith('plugin-a');
    expect(enablePluginAndSave).toHaveBeenCalledWith('plugin-a');
  });

  it('should not toggle an already-enabled plugin when settings are unchanged', async () => {
    const { app, disablePluginAndSave, enablePluginAndSave } = createApp({
      enabledIds: ['plugin-a'],
      existingPluginData: { modulesRoot: 'same' },
      installedIds: ['plugin-a']
    });
    await installConfigureEnableCommunityPlugin({ app, pluginId: 'plugin-a', settings: { modulesRoot: 'same' } });
    expect(disablePluginAndSave).not.toHaveBeenCalled();
    expect(enablePluginAndSave).not.toHaveBeenCalled();
  });
});

describe('configureCommunityPlugin', () => {
  const DATA_PATH = `${EMPTY}.obsidian/plugins/plugin-a/data.json`;

  it('should create data.json with the settings when none exists', async () => {
    const { adapterWrite, app } = createApp();
    await configureCommunityPlugin({ app, pluginId: 'plugin-a', settings: { modulesRoot: 'root-x' } });
    expect(adapterWrite).toHaveBeenCalledWith(DATA_PATH, `${JSON.stringify({ modulesRoot: 'root-x' }, null, 2)}\n`);
  });

  it('should shallow-merge the settings over an existing data.json', async () => {
    const { adapterWrite, app } = createApp({ existingPluginData: { existing: 1, modulesRoot: 'old' } });
    await configureCommunityPlugin({ app, pluginId: 'plugin-a', settings: { modulesRoot: 'new' } });
    expect(adapterWrite).toHaveBeenCalledWith(DATA_PATH, `${JSON.stringify({ existing: 1, modulesRoot: 'new' }, null, 2)}\n`);
  });

  it('should ignore a non-object existing data.json', async () => {
    const { adapterWrite, app } = createApp({ existingRawPluginData: 'null' });
    await configureCommunityPlugin({ app, pluginId: 'plugin-a', settings: { modulesRoot: 'x' } });
    expect(adapterWrite).toHaveBeenCalledWith(DATA_PATH, `${JSON.stringify({ modulesRoot: 'x' }, null, 2)}\n`);
  });

  it('should write nothing when data.json is there but cannot be looked up', async () => {
    const { adapterStat, adapterWrite, app } = createApp();
    // Obsidian's `exists` answers `false` for a locked file too, which is what the mock does here.
    const error = new Error('EBUSY: resource busy or locked');
    vi.mocked(adapterStat).mockRejectedValue(error);
    await expect(configureCommunityPlugin({ app, pluginId: 'plugin-a', settings: { modulesRoot: 'x' } })).rejects.toBe(error);
    expect(adapterWrite).not.toHaveBeenCalled();
  });

  it('should write nothing when data.json cannot be read', async () => {
    const { adapterRead, adapterWrite, app } = createApp({ existingPluginData: { existing: 1 } });
    const error = new Error('EPERM: operation not permitted');
    vi.mocked(adapterRead).mockRejectedValue(error);
    await expect(configureCommunityPlugin({ app, pluginId: 'plugin-a', settings: { modulesRoot: 'x' } })).rejects.toBe(error);
    expect(adapterWrite).not.toHaveBeenCalled();
  });

  it('should look data.json up again when the vault was too busy to answer', async () => {
    vi.useFakeTimers();
    try {
      const { adapterStat, adapterWrite, app } = createApp({ existingPluginData: { existing: 1 } });
      vi.mocked(adapterStat).mockRejectedValueOnce(new Error(FILE_SYSTEM_TIMEOUT_MESSAGE));
      const promise = configureCommunityPlugin({ app, pluginId: 'plugin-a', settings: { modulesRoot: 'x' } });
      await vi.runAllTimersAsync();
      expect(await promise).toBe(ConfigureCommunityPluginResult.Success);
      expect(adapterStat).toHaveBeenCalledTimes(2);
      expect(adapterWrite).toHaveBeenCalledWith(DATA_PATH, `${JSON.stringify({ existing: 1, modulesRoot: 'x' }, null, 2)}\n`);
    } finally {
      vi.useRealTimers();
    }
  });

  it('should report success when it changes data.json', async () => {
    const { app } = createApp();
    expect(await configureCommunityPlugin({ app, pluginId: 'plugin-a', settings: { modulesRoot: 'root-x' } })).toBe(ConfigureCommunityPluginResult.Success);
  });

  it('should report skipped and not write when the settings are already present', async () => {
    const { adapterWrite, app } = createApp({ existingPluginData: { modulesRoot: 'root-x' } });
    const result = await configureCommunityPlugin({ app, pluginId: 'plugin-a', settings: { modulesRoot: 'root-x' } });
    expect(result).toBe(ConfigureCommunityPluginResult.Skipped);
    expect(adapterWrite).not.toHaveBeenCalled();
  });

  it('should apply the settings through a running plugin instead of writing data.json', async () => {
    const pluginSettings = { modulesRoot: 'old' };
    const editAndSave = vi.fn(async (settingsEditor: (settings: object) => void) => {
      settingsEditor(pluginSettings);
      await noopAsync();
    });
    const { adapterWrite, app } = createApp({ loadedPlugins: { 'plugin-a': { pluginSettingsComponent: { editAndSave } } } });

    const result = await configureCommunityPlugin({ app, pluginId: 'plugin-a', settings: { modulesRoot: 'new' } });

    expect(result).toBe(ConfigureCommunityPluginResult.AppliedLive);
    expect(pluginSettings).toEqual({ modulesRoot: 'new' });
    expect(adapterWrite).not.toHaveBeenCalled();
  });

  it('should shallow-merge over the running plugin settings, leaving unrelated ones alone', async () => {
    const pluginSettings = { existing: 1, modulesRoot: 'old' };
    const editAndSave = vi.fn(async (settingsEditor: (settings: object) => void) => {
      settingsEditor(pluginSettings);
      await noopAsync();
    });
    const { app } = createApp({ loadedPlugins: { 'plugin-a': { pluginSettingsComponent: { editAndSave } } } });

    await configureCommunityPlugin({ app, pluginId: 'plugin-a', settings: { modulesRoot: 'new' } });

    expect(pluginSettings).toEqual({ existing: 1, modulesRoot: 'new' });
  });

  it('should fall back to data.json when the running plugin exposes no settings component', async () => {
    const { adapterWrite, app } = createApp({ loadedPlugins: { 'plugin-a': {} } });
    const result = await configureCommunityPlugin({ app, pluginId: 'plugin-a', settings: { modulesRoot: 'root-x' } });
    expect(result).toBe(ConfigureCommunityPluginResult.Success);
    expect(adapterWrite).toHaveBeenCalledWith(DATA_PATH, `${JSON.stringify({ modulesRoot: 'root-x' }, null, 2)}\n`);
  });

  it('should fall back to data.json when the settings component has no editAndSave', async () => {
    const { adapterWrite, app } = createApp({ loadedPlugins: { 'plugin-a': { pluginSettingsComponent: { editAndSave: 'not a function' } } } });
    const result = await configureCommunityPlugin({ app, pluginId: 'plugin-a', settings: { modulesRoot: 'root-x' } });
    expect(result).toBe(ConfigureCommunityPluginResult.Success);
    expect(adapterWrite).toHaveBeenCalled();
  });

  it('should fall back to data.json when the plugin instance is not an object', async () => {
    const { adapterWrite, app } = createApp({ loadedPlugins: { 'plugin-a': null } });
    const result = await configureCommunityPlugin({ app, pluginId: 'plugin-a', settings: { modulesRoot: 'root-x' } });
    expect(result).toBe(ConfigureCommunityPluginResult.Success);
    expect(adapterWrite).toHaveBeenCalled();
  });
});

describe('uninstallCommunityPlugin', () => {
  it('should uninstall a plugin that is installed', async () => {
    const { app, uninstallPlugin } = createApp({ installedIds: ['plugin-a'] });
    await uninstallCommunityPlugin({ app, pluginId: 'plugin-a' });
    expect(uninstallPlugin).toHaveBeenCalledWith('plugin-a');
  });

  it('should be a no-op when the plugin is not installed', async () => {
    const { app, uninstallPlugin } = createApp();
    await uninstallCommunityPlugin({ app, pluginId: 'plugin-a' });
    expect(uninstallPlugin).not.toHaveBeenCalled();
  });

  it('should throw when Obsidian could not remove the plugin', async () => {
    const { app, uninstallPlugin } = createApp({ installedIds: ['plugin-a'] });
    // Obsidian catches a failed folder removal, shows a notice and keeps the manifest.
    vi.mocked(uninstallPlugin).mockResolvedValue();
    await expect(uninstallCommunityPlugin({ app, pluginId: 'plugin-a' }))
      .rejects.toThrow('Uninstalling plugin \'plugin-a\' left it installed');
  });
});

describe('toggleInstallCommunityPlugin', () => {
  it('should install when isInstalled is true', async () => {
    mockRegistryAndReleases();
    const { app, installPlugin } = createApp();
    await toggleInstallCommunityPlugin({ app, isInstalled: true, pluginId: 'plugin-a' });
    expect(installPlugin).toHaveBeenCalledWith('owner-a/plugin-a', LATEST_VERSION, MANIFEST);
  });

  it('should uninstall when isInstalled is false', async () => {
    const { app, uninstallPlugin } = createApp({ installedIds: ['plugin-a'] });
    await toggleInstallCommunityPlugin({ app, isInstalled: false, pluginId: 'plugin-a' });
    expect(uninstallPlugin).toHaveBeenCalledWith('plugin-a');
  });
});

describe('enableCommunityPlugin', () => {
  it('should enable a plugin that is disabled', async () => {
    const { app, enablePluginAndSave } = createApp({ installedIds: ['plugin-a'] });
    await enableCommunityPlugin({ app, pluginId: 'plugin-a' });
    expect(enablePluginAndSave).toHaveBeenCalledWith('plugin-a');
  });

  it('should be a no-op when the plugin is already enabled', async () => {
    const { app, enablePluginAndSave } = createApp({ enabledIds: ['plugin-a'] });
    await enableCommunityPlugin({ app, pluginId: 'plugin-a' });
    expect(enablePluginAndSave).not.toHaveBeenCalled();
  });

  it('should throw without asking Obsidian when the plugin is not installed', async () => {
    const { app, enablePluginAndSave } = createApp();
    await expect(enableCommunityPlugin({ app, pluginId: 'plugin-a' }))
      .rejects.toThrow('Plugin \'plugin-a\' is not installed, so it cannot be enabled.');
    expect(enablePluginAndSave).not.toHaveBeenCalled();
  });

  it('should throw a PluginEnableRefusedError when Obsidian refuses to enable the plugin', async () => {
    const { app, enablePluginAndSave } = createApp({ installedIds: ['plugin-a'] });
    vi.mocked(enablePluginAndSave).mockResolvedValue(false);
    const promise = enableCommunityPlugin({ app, pluginId: 'plugin-a' });
    await expect(promise).rejects.toBeInstanceOf(PluginEnableRefusedError);
    await expect(promise).rejects.toMatchObject({
      message: 'Obsidian refused to enable the plugin "plugin-a".',
      name: 'PluginEnableRefusedError',
      pluginId: 'plugin-a'
    });
  });
});

describe('disableCommunityPlugin', () => {
  it('should disable a plugin that is enabled', async () => {
    const { app, disablePluginAndSave } = createApp({ enabledIds: ['plugin-a'] });
    await disableCommunityPlugin({ app, pluginId: 'plugin-a' });
    expect(disablePluginAndSave).toHaveBeenCalledWith('plugin-a');
  });

  it('should be a no-op when the plugin is already disabled', async () => {
    const { app, disablePluginAndSave } = createApp();
    await disableCommunityPlugin({ app, pluginId: 'plugin-a' });
    expect(disablePluginAndSave).not.toHaveBeenCalled();
  });
});

describe('toggleEnableCommunityPlugin', () => {
  it('should enable when isEnabled is true', async () => {
    const { app, enablePluginAndSave } = createApp({ installedIds: ['plugin-a'] });
    await toggleEnableCommunityPlugin({ app, isEnabled: true, pluginId: 'plugin-a' });
    expect(enablePluginAndSave).toHaveBeenCalledWith('plugin-a');
  });

  it('should disable when isEnabled is false', async () => {
    const { app, disablePluginAndSave } = createApp({ enabledIds: ['plugin-a'] });
    await toggleEnableCommunityPlugin({ app, isEnabled: false, pluginId: 'plugin-a' });
    expect(disablePluginAndSave).toHaveBeenCalledWith('plugin-a');
  });
});

describe('selecting a plugin by name', () => {
  it('should install by pluginName', async () => {
    mockRegistryAndReleases();
    const { app, installPlugin } = createApp();
    await installCommunityPlugin({ app, pluginName: 'Plugin A' });
    expect(installPlugin).toHaveBeenCalledWith('owner-a/plugin-a', LATEST_VERSION, MANIFEST);
  });

  it('should enable by pluginName', async () => {
    const { app, enablePluginAndSave } = createApp({ installedIds: ['plugin-a'] });
    await enableCommunityPlugin({ app, pluginName: 'Plugin A' });
    expect(enablePluginAndSave).toHaveBeenCalledWith('plugin-a');
  });

  it('should configure by pluginName', async () => {
    const { adapterWrite, app } = createApp();
    await configureCommunityPlugin({ app, pluginName: 'Plugin A', settings: { modulesRoot: 'root-x' } });
    expect(adapterWrite).toHaveBeenCalledWith(`${EMPTY}.obsidian/plugins/plugin-a/data.json`, `${JSON.stringify({ modulesRoot: 'root-x' }, null, 2)}\n`);
  });

  it('should uninstall by pluginName', async () => {
    const { app, uninstallPlugin } = createApp({ installedIds: ['plugin-a'] });
    await uninstallCommunityPlugin({ app, pluginName: 'Plugin A' });
    expect(uninstallPlugin).toHaveBeenCalledWith('plugin-a');
  });

  it('should toggle-install by pluginName', async () => {
    mockRegistryAndReleases();
    const { app, installPlugin } = createApp();
    await toggleInstallCommunityPlugin({ app, isInstalled: true, pluginName: 'Plugin A' });
    expect(installPlugin).toHaveBeenCalledWith('owner-a/plugin-a', LATEST_VERSION, MANIFEST);
  });

  it('should throw when the pluginName is not in the registry', async () => {
    const { app } = createApp();
    await expect(enableCommunityPlugin({ app, pluginName: 'No Such Plugin' }))
      .rejects.toThrow('Plugin named \'No Such Plugin\' was not found in the Obsidian community plugins registry.');
  });
});

describe('searchCommunityPlugins', () => {
  it('should match by id', async () => {
    expect(await searchCommunityPlugins('plugin-a')).toStrictEqual([{ id: 'plugin-a', name: 'Plugin A' }]);
  });

  it('should match by name', async () => {
    expect(await searchCommunityPlugins('Plugin B')).toStrictEqual([{ id: 'plugin-b', name: 'Plugin B' }]);
  });

  it('should match by author case-insensitively', async () => {
    expect(await searchCommunityPlugins('author a')).toStrictEqual([{ id: 'plugin-a', name: 'Plugin A' }]);
  });

  it('should match by description', async () => {
    expect(await searchCommunityPlugins('Description B')).toStrictEqual([{ id: 'plugin-b', name: 'Plugin B' }]);
  });

  it('should return an empty list when nothing matches', async () => {
    expect(await searchCommunityPlugins('no-such-plugin')).toStrictEqual([]);
  });

  it('should return every plugin for an empty query', async () => {
    expect(await searchCommunityPlugins('')).toStrictEqual([
      { id: 'plugin-a', name: 'Plugin A' },
      { id: 'plugin-b', name: 'Plugin B' }
    ]);
  });

  it('should search both registries, the directory entry winning for an id both list', async () => {
    mockRegistries({
      directory: [DIRECTORY_PLUGIN_A],
      legacy: REGISTRY
    });
    expect(await searchCommunityPlugins('')).toStrictEqual([
      { id: 'plugin-a', name: 'Plugin A (directory)' },
      { id: 'plugin-b', name: 'Plugin B' }
    ]);
  });

  it('should search the registry that could be read when the other cannot', async () => {
    mockRegistries({ directory: new Error('directory down'), legacy: REGISTRY });
    expect(await searchCommunityPlugins('plugin-b')).toStrictEqual([{ id: 'plugin-b', name: 'Plugin B' }]);
  });

  it('should throw when no registry can be read', async () => {
    mockRegistries({ directory: new Error('directory down'), legacy: new Error('legacy down') });
    await expect(searchCommunityPlugins('plugin-a')).rejects.toThrow('directory down');
  });
});
