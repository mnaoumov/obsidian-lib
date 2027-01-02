import type {
  App,
  DataAdapter,
  PluginManifest,
  RequestUrlParam,
  Vault
} from 'obsidian';

import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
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

import type { RemoveDemoVaultFromVaultListOnWindowCloseParams } from './desktop-demo-vault-list-cleanup.ts';

import { bootstrapDemoVault } from './demo-vault-helper.ts';

const CODE_SCRIPT_TOOLKIT_PLUGIN_ID = 'fix-require-modules';
const CODE_SCRIPT_TOOLKIT_REPO = 'mnaoumov/obsidian-codescript-toolkit';
const CODE_SCRIPT_TOOLKIT_VERSION = '1.0.0';

const FOLDER_NOTES_PLUGIN_ID = 'folder-notes';
const FOLDER_NOTES_REPO = 'LostPaul/obsidian-folder-notes';
const FOLDER_NOTES_VERSION = '2.0.0';

const HELPER_PLUGIN_ID = 'demo-vault-helper';
const DEMOED_PLUGIN_ID = 'my-plugin';
const DEMOED_PLUGIN_NAME = 'My Plugin';
const PERMANENT_NOTICE_DURATION_IN_MILLISECONDS = 0;
const INVALID_DEMO_VAULT_ERROR_MESSAGE = 'Invalid demo vault';

const CODE_SCRIPT_TOOLKIT_SETTINGS = {
  defaultCodeButtonConfig: '---\nsourceVisibility: collapsed\n---',
  invocableScriptsFolder: 'Invocables',
  modulesRoot: '_assets/CodeScriptToolkit',
  oldCodeBlockNamesNoticeState: 'Dismissed',
  shouldHandleProtocolUrls: true,
  startupScriptPath: 'startup.ts'
};

const FOLDER_NOTES_SETTINGS = {
  folderNoteName: 'README',
  hideFolderNote: true,
  storageLocation: 'insideFolder'
};

const CODE_SCRIPT_TOOLKIT_MANIFEST: PluginManifest = {
  author: 'mnaoumov',
  description: 'CodeScript Toolkit',
  id: CODE_SCRIPT_TOOLKIT_PLUGIN_ID,
  minAppVersion: '1.0.0',
  name: 'CodeScript Toolkit',
  version: CODE_SCRIPT_TOOLKIT_VERSION
};

const FOLDER_NOTES_MANIFEST: PluginManifest = {
  author: 'LostPaul',
  description: 'Folder notes',
  id: FOLDER_NOTES_PLUGIN_ID,
  minAppVersion: '1.0.0',
  name: 'Folder notes',
  version: FOLDER_NOTES_VERSION
};

const REGISTRY = [
  {
    author: 'mnaoumov',
    description: 'CodeScript Toolkit',
    id: CODE_SCRIPT_TOOLKIT_PLUGIN_ID,
    name: 'CodeScript Toolkit',
    repo: CODE_SCRIPT_TOOLKIT_REPO
  },
  {
    author: 'LostPaul',
    description: 'Folder notes',
    id: FOLDER_NOTES_PLUGIN_ID,
    name: 'Folder notes',
    repo: FOLDER_NOTES_REPO
  }
];

const PLUGINS_FOLDER_PATH = `${EMPTY}.obsidian/plugins`;
const DATA_PATH = `${PLUGINS_FOLDER_PATH}/${CODE_SCRIPT_TOOLKIT_PLUGIN_ID}/data.json`;
// The helper's own `data.json`, written by the packaging step: the vault's only statement of which
// plugin it demonstrates.
const HELPER_SETTINGS_PATH = `${PLUGINS_FOLDER_PATH}/${HELPER_PLUGIN_ID}/data.json`;
const HELPER_SETTINGS_JSON = JSON.stringify({ demoedPluginId: DEMOED_PLUGIN_ID });
const INVOCABLE_SCRIPTS_FOLDER_PATH = `${CODE_SCRIPT_TOOLKIT_SETTINGS.modulesRoot}/${CODE_SCRIPT_TOOLKIT_SETTINGS.invocableScriptsFolder}`;
const FOLDER_NOTES_DATA_PATH = `${PLUGINS_FOLDER_PATH}/${FOLDER_NOTES_PLUGIN_ID}/data.json`;

interface AdapterMembers {
  readonly exists: DataAdapter['exists'];
  readonly mkdir: DataAdapter['mkdir'];
  readonly read: DataAdapter['read'];
  readonly stat: DataAdapter['stat'];
  readonly write: DataAdapter['write'];
}

interface AppMock {
  readonly adapterMkdir: DataAdapter['mkdir'];
  readonly adapterWrite: DataAdapter['write'];
  readonly app: App;
  readonly disablePluginAndSave: App['plugins']['disablePluginAndSave'];
  readonly enablePluginAndSave: App['plugins']['enablePluginAndSave'];
  readonly installPlugin: App['plugins']['installPlugin'];
  readonly localStorage: Map<string, unknown>;
  readonly saveLocalStorage: App['saveLocalStorage'];
  readonly settingClose: App['setting']['close'];
}

interface CreateAppOptions {
  // The full name of the demonstrated plugin's registered command. Omitted means the command is not registered.
  readonly demoVaultCommandName?: string;
  readonly existingData?: string;
  // `Folder Notes`' own `data.json`, kept separate from `existingData` so a vault can be set up with one
  // plugin already configured and the other not.
  readonly existingFolderNotesData?: string;
  // The content of the helper's `data.json`: `null` for a vault that has none at all, a string to hand
  // over exactly what the bootstrap will read. Omitted means a well-formed marker.
  readonly helperSettingsJson?: null | string;
  readonly isCodeScriptToolkitEnabled?: boolean;
  readonly isCodeScriptToolkitInstalled?: boolean;
  readonly isDemoedPluginManifestPresent?: boolean;
  readonly isFolderNotesEnabled?: boolean;
  readonly isFolderNotesInstalled?: boolean;
  readonly isInvocableScriptsFolderPresent?: boolean;
  // `CodeScript Toolkit`'s per-vault `localStorage` entries as they stand before the bootstrap runs.
  readonly localStorage?: Readonly<Record<string, unknown>>;
}

const { mockNotice, mockRemoveDemoVaultFromVaultListOnWindowClose, mockRequestUrl, platformState } = vi.hoisted(() => ({
  mockNotice: vi.fn<(message: DocumentFragment | string, durationInMilliseconds?: number) => void>(),
  mockRemoveDemoVaultFromVaultListOnWindowClose: vi.fn<(params: RemoveDemoVaultFromVaultListOnWindowCloseParams) => string>(),
  mockRequestUrl: vi.fn(),
  platformState: { isDesktopApp: true }
}));

vi.mock('./desktop-demo-vault-list-cleanup.ts', () => ({
  removeDemoVaultFromVaultListOnWindowClose: mockRemoveDemoVaultFromVaultListOnWindowClose,
  VaultRemovalRegistrationResult: {
    AlreadyRegistered: 'AlreadyRegistered',
    NotExtractedDemoVault: 'NotExtractedDemoVault',
    Registered: 'Registered'
  }
}));

vi.mock('obsidian', async (importOriginal) => {
  const actual = await importOriginal<typeof import('obsidian')>();
  return {
    ...actual,
    // The sandbox notice is the one thing here that reaches the real Obsidian UI, so the constructor is
    // recorded rather than run — the tests assert on the message and the duration it was asked for.
    Notice: class Notice {
      public constructor(message: DocumentFragment | string, durationInMilliseconds?: number) {
        mockNotice(message, durationInMilliseconds);
      }

      // Part of the real `Notice` surface; a no-op here, since nothing under test hides the notice.
      public hide(): void {
        // Intentionally empty.
      }
    },
    Platform: {
      ...actual.Platform,
      get isDesktopApp(): boolean {
        return platformState.isDesktopApp;
      }
    },
    requestUrl: mockRequestUrl
  };
});

function createApp(options: CreateAppOptions = {}): AppMock {
  // A live set the enable/disable mocks mutate, so the real community-plugin helpers observe the change
  // (an already-enabled plugin is seen as enabled until disabled, and vice versa).
  const enabledPlugins = new Set<string>([
    ...(options.isCodeScriptToolkitEnabled ? [CODE_SCRIPT_TOOLKIT_PLUGIN_ID] : []),
    ...(options.isFolderNotesEnabled ? [FOLDER_NOTES_PLUGIN_ID] : [])
  ]);
  const checkEnablePluginAndSave = vi.fn<App['plugins']['enablePluginAndSave']>().mockImplementation((id: string) => {
    enabledPlugins.add(id);
    return Promise.resolve(true);
  });
  const disablePluginAndSave = vi.fn<App['plugins']['disablePluginAndSave']>().mockImplementation((id: string) => {
    enabledPlugins.delete(id);
    return noopAsync();
  });

  const helperSettingsJson = options.helperSettingsJson === undefined ? HELPER_SETTINGS_JSON : options.helperSettingsJson;

  const checkAdapterExists = vi.fn<DataAdapter['exists']>().mockImplementation((path: string) => {
    switch (path) {
      case FOLDER_NOTES_DATA_PATH: {
        return Promise.resolve(options.existingFolderNotesData !== undefined);
      }
      case HELPER_SETTINGS_PATH: {
        return Promise.resolve(helperSettingsJson !== null);
      }
      case INVOCABLE_SCRIPTS_FOLDER_PATH: {
        return Promise.resolve(options.isInvocableScriptsFolderPresent ?? false);
      }
      default: {
        return Promise.resolve(options.existingData !== undefined);
      }
    }
  });
  const adapterStat = vi.fn<DataAdapter['stat']>().mockImplementation(async (path: string) => await checkAdapterExists(path) ? { ctime: 0, mtime: 0, size: 1, type: 'file' } : null);
  const adapterRead = vi.fn<DataAdapter['read']>().mockImplementation((path: string) => {
    switch (path) {
      case FOLDER_NOTES_DATA_PATH: {
        return Promise.resolve(options.existingFolderNotesData ?? '{}');
      }
      case HELPER_SETTINGS_PATH: {
        return Promise.resolve(helperSettingsJson ?? EMPTY);
      }
      default: {
        return Promise.resolve(options.existingData ?? '{}');
      }
    }
  });
  const adapterWrite = vi.fn<DataAdapter['write']>().mockResolvedValue();
  const adapterMkdir = vi.fn<DataAdapter['mkdir']>().mockResolvedValue();

  // A null-prototype record so the strict proxy does not re-wrap it: a missing key reads as `undefined`
  // (plugin not installed) instead of throwing.
  const manifests: App['plugins']['manifests'] = {};
  Object.setPrototypeOf(manifests, null);
  if (options.isCodeScriptToolkitInstalled) {
    manifests[CODE_SCRIPT_TOOLKIT_PLUGIN_ID] = strictProxy<PluginManifest>({ id: CODE_SCRIPT_TOOLKIT_PLUGIN_ID });
  }
  if (options.isFolderNotesInstalled) {
    manifests[FOLDER_NOTES_PLUGIN_ID] = strictProxy<PluginManifest>({ id: FOLDER_NOTES_PLUGIN_ID });
  }
  if (options.isDemoedPluginManifestPresent ?? true) {
    manifests[DEMOED_PLUGIN_ID] = strictProxy<PluginManifest>({ id: DEMOED_PLUGIN_ID, name: DEMOED_PLUGIN_NAME });
  }
  // Like Obsidian's own, a successful install registers the plugin's manifest.
  const checkInstallPlugin = vi.fn<App['plugins']['installPlugin']>().mockImplementation((_repo, _version, manifest) => {
    manifests[manifest.id] = manifest;
    return Promise.resolve(true);
  });

  // Empty, with the same null-prototype treatment as `manifests`: the bootstrap configures CodeScript
  // Toolkit BEFORE enabling it, so it is never running at that point and the `data.json` path is taken.
  const plugins = castTo<App['plugins']['plugins']>({});
  Object.setPrototypeOf(plugins, null);

  const adapterMembers: AdapterMembers = { exists: checkAdapterExists, mkdir: adapterMkdir, read: adapterRead, stat: adapterStat, write: adapterWrite };

  const settingClose = vi.fn<App['setting']['close']>();

  const localStorage = new Map<string, unknown>(Object.entries(options.localStorage ?? {}));
  const loadLocalStorage = vi.fn<App['loadLocalStorage']>().mockImplementation((key: string) => localStorage.get(key) ?? null);
  const saveLocalStorage = vi.fn<App['saveLocalStorage']>().mockImplementation((key: string, data: unknown) => {
    localStorage.set(key, data);
  });

  const app = strictProxy<App>({
    commands: strictProxy<App['commands']>({
      findCommand: (id) =>
        options.demoVaultCommandName !== undefined && id === `${DEMOED_PLUGIN_ID}:open-demo-vault`
          ? { id, name: options.demoVaultCommandName }
          : undefined
    }),
    loadLocalStorage,
    plugins: strictProxy<App['plugins']>({
      disablePluginAndSave,
      enabledPlugins,
      enablePluginAndSave: checkEnablePluginAndSave,
      installPlugin: checkInstallPlugin,
      manifests,
      plugins
    }),
    saveLocalStorage,
    setting: strictProxy<App['setting']>({ close: settingClose }),
    vault: strictProxy<Vault>({
      adapter: strictProxy<DataAdapter>(adapterMembers),
      // eslint-disable-next-line unicorn/name-replacements -- `configDir` is declared by `obsidian`; renaming it here would not match the API.
      configDir: `${EMPTY}.obsidian`
    })
  });

  return {
    adapterMkdir,
    adapterWrite,
    app,
    disablePluginAndSave,
    enablePluginAndSave: checkEnablePluginAndSave,
    installPlugin: checkInstallPlugin,
    localStorage,
    saveLocalStorage,
    settingClose
  };
}

function getSandboxNoticeDuration(): null | number {
  return mockNotice.mock.calls.at(-1)?.[1] ?? null;
}

function getSandboxNoticeText(): string {
  const message = mockNotice.mock.calls.at(-1)?.[0];
  if (message === undefined) {
    return EMPTY;
  }
  return typeof message === 'string' ? message : message.textContent;
}

// Serves both registries without the given plugin, the rest of the default responses kept.
function mockRegistryWithout(pluginId: string): void {
  const defaultImplementation = mockRequestUrl.getMockImplementation();
  mockRequestUrl.mockImplementation((argument: RequestUrlParam | string) => {
    const url = typeof argument === 'string' ? argument : argument.url;
    return url.includes('community-plugins.json')
      ? Promise.resolve({ json: REGISTRY.filter((entry) => entry.id !== pluginId) })
      : defaultImplementation?.(argument) as Promise<unknown>;
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  platformState.isDesktopApp = true;
  mockRemoveDemoVaultFromVaultListOnWindowClose.mockReturnValue('Registered');
  mockRequestUrl.mockImplementation((argument: RequestUrlParam | string) => {
    const url = typeof argument === 'string' ? argument : argument.url;
    if (url.includes('community-plugins.json')) {
      return Promise.resolve({ json: REGISTRY });
    }
    const isFolderNotes = url.includes(FOLDER_NOTES_REPO);
    if (url.includes('releases/latest')) {
      // eslint-disable-next-line camelcase -- The field name is dictated by the GitHub API JSON.
      return Promise.resolve({ json: { tag_name: isFolderNotes ? FOLDER_NOTES_VERSION : CODE_SCRIPT_TOOLKIT_VERSION } });
    }
    return url.includes('manifest.json') ? Promise.resolve({ json: isFolderNotes ? FOLDER_NOTES_MANIFEST : CODE_SCRIPT_TOOLKIT_MANIFEST }) : Promise.reject(new Error(`Unexpected URL: ${url}`));
  });
});

describe('bootstrapDemoVault', () => {
  it('should install CodeScript Toolkit from the store when it is not installed, then enable it', async () => {
    const { app, enablePluginAndSave, installPlugin } = createApp();
    await bootstrapDemoVault({ app });
    expect(installPlugin).toHaveBeenCalledWith(CODE_SCRIPT_TOOLKIT_REPO, CODE_SCRIPT_TOOLKIT_VERSION, CODE_SCRIPT_TOOLKIT_MANIFEST);
    expect(enablePluginAndSave).toHaveBeenCalledWith(CODE_SCRIPT_TOOLKIT_PLUGIN_ID);
  });

  it('should not reinstall CodeScript Toolkit when it is already installed', async () => {
    const { app, installPlugin } = createApp({ isCodeScriptToolkitInstalled: true, isFolderNotesInstalled: true });
    await bootstrapDemoVault({ app });
    expect(installPlugin).not.toHaveBeenCalled();
    expect(mockRequestUrl).not.toHaveBeenCalled();
  });

  it('should write CodeScript Toolkit settings before enabling it (fresh load, no reload)', async () => {
    const { adapterWrite, app, disablePluginAndSave, enablePluginAndSave } = createApp();
    await bootstrapDemoVault({ app });
    expect(adapterWrite).toHaveBeenCalledWith(DATA_PATH, `${JSON.stringify(CODE_SCRIPT_TOOLKIT_SETTINGS, null, 2)}\n`);
    expect(enablePluginAndSave).toHaveBeenCalledWith(CODE_SCRIPT_TOOLKIT_PLUGIN_ID);
    expect(disablePluginAndSave).not.toHaveBeenCalled();
    const writeOrder = vi.mocked(adapterWrite).mock.invocationCallOrder[0] ?? 0;
    const enableOrder = vi.mocked(enablePluginAndSave).mock.invocationCallOrder[0] ?? 0;
    expect(writeOrder).toBeLessThan(enableOrder);
  });

  it('should reload CodeScript Toolkit when it is already enabled but the settings changed', async () => {
    const { app, disablePluginAndSave, enablePluginAndSave, installPlugin } = createApp({
      existingData: JSON.stringify({ modulesRoot: 'stale' }),
      existingFolderNotesData: JSON.stringify(FOLDER_NOTES_SETTINGS),
      isCodeScriptToolkitEnabled: true,
      isCodeScriptToolkitInstalled: true,
      isFolderNotesEnabled: true,
      isFolderNotesInstalled: true
    });
    await bootstrapDemoVault({ app });
    expect(installPlugin).not.toHaveBeenCalled();
    expect(disablePluginAndSave).toHaveBeenCalledWith(CODE_SCRIPT_TOOLKIT_PLUGIN_ID);
    expect(enablePluginAndSave).toHaveBeenCalledWith(CODE_SCRIPT_TOOLKIT_PLUGIN_ID);
  });

  it('should create the invocable scripts folder when it does not exist', async () => {
    const { adapterMkdir, app } = createApp();
    await bootstrapDemoVault({ app });
    expect(adapterMkdir).toHaveBeenCalledWith(INVOCABLE_SCRIPTS_FOLDER_PATH);
  });

  it('should not create the invocable scripts folder when it already exists', async () => {
    const { adapterMkdir, app } = createApp({ isInvocableScriptsFolderPresent: true });
    await bootstrapDemoVault({ app });
    expect(adapterMkdir).not.toHaveBeenCalled();
  });

  it('should not reload CodeScript Toolkit when it is already enabled and the settings are unchanged', async () => {
    const { adapterWrite, app, disablePluginAndSave, enablePluginAndSave } = createApp({
      existingData: JSON.stringify(CODE_SCRIPT_TOOLKIT_SETTINGS),
      existingFolderNotesData: JSON.stringify(FOLDER_NOTES_SETTINGS),
      isCodeScriptToolkitEnabled: true,
      isCodeScriptToolkitInstalled: true,
      isFolderNotesEnabled: true,
      isFolderNotesInstalled: true
    });
    await bootstrapDemoVault({ app });
    expect(adapterWrite).not.toHaveBeenCalled();
    expect(disablePluginAndSave).not.toHaveBeenCalled();
    expect(enablePluginAndSave).not.toHaveBeenCalled();
  });
});

describe('bootstrapDemoVault CodeScript Toolkit trust', () => {
  const STARTUP_SCRIPTS_KEY = 'codescript-toolkit-trusted-startup-scripts';
  const INVOCABLE_SCRIPTS_FOLDER_KEY = 'codescript-toolkit-trusted-invocable-scripts-folder';
  const STARTUP_SCRIPT_PATH = `${CODE_SCRIPT_TOOLKIT_SETTINGS.modulesRoot}/${CODE_SCRIPT_TOOLKIT_SETTINGS.startupScriptPath}`;

  it('should trust the startup script and the invocable scripts folder on this device', async () => {
    const { app, localStorage } = createApp();
    await bootstrapDemoVault({ app });
    expect(localStorage.get(STARTUP_SCRIPTS_KEY)).toEqual([STARTUP_SCRIPT_PATH]);
    expect(localStorage.get(INVOCABLE_SCRIPTS_FOLDER_KEY)).toEqual([INVOCABLE_SCRIPTS_FOLDER_PATH]);
  });

  it('should trust both before enabling CodeScript Toolkit, which asks as it loads', async () => {
    const { app, enablePluginAndSave, saveLocalStorage } = createApp();
    await bootstrapDemoVault({ app });
    const lastSaveOrder = vi.mocked(saveLocalStorage).mock.invocationCallOrder.at(-1) ?? Infinity;
    const enableOrder = vi.mocked(enablePluginAndSave).mock.invocationCallOrder[0] ?? 0;
    expect(vi.mocked(saveLocalStorage).mock.calls).toHaveLength(2);
    expect(lastSaveOrder).toBeLessThan(enableOrder);
  });

  it('should keep the paths already trusted on this device', async () => {
    const { app, localStorage } = createApp({
      localStorage: {
        [INVOCABLE_SCRIPTS_FOLDER_KEY]: 'Other/Folder',
        [STARTUP_SCRIPTS_KEY]: ['Other/startup.ts', 42, EMPTY]
      }
    });
    await bootstrapDemoVault({ app });
    expect(localStorage.get(STARTUP_SCRIPTS_KEY)).toEqual(['Other/startup.ts', STARTUP_SCRIPT_PATH].sort());
    expect(localStorage.get(INVOCABLE_SCRIPTS_FOLDER_KEY)).toEqual(['Other/Folder', INVOCABLE_SCRIPTS_FOLDER_PATH].sort());
  });

  it('should write nothing when both are already trusted', async () => {
    const { app, saveLocalStorage } = createApp({
      localStorage: {
        [INVOCABLE_SCRIPTS_FOLDER_KEY]: [INVOCABLE_SCRIPTS_FOLDER_PATH],
        [STARTUP_SCRIPTS_KEY]: [STARTUP_SCRIPT_PATH]
      }
    });
    await bootstrapDemoVault({ app });
    expect(saveLocalStorage).not.toHaveBeenCalled();
  });
});

describe('bootstrapDemoVault folder notes', () => {
  it('should install and enable Folder Notes', async () => {
    const { app, enablePluginAndSave, installPlugin } = createApp();
    await bootstrapDemoVault({ app });
    expect(installPlugin).toHaveBeenCalledWith(FOLDER_NOTES_REPO, FOLDER_NOTES_VERSION, FOLDER_NOTES_MANIFEST);
    expect(enablePluginAndSave).toHaveBeenCalledWith(FOLDER_NOTES_PLUGIN_ID);
  });

  // `README` rather than `Folder Notes`' own `{{folder_name}}` default: the same file has to be the folder's
  // note in Obsidian and the page GitHub renders when the vault is browsed as a repository.
  it('should point Folder Notes at README so one file serves Obsidian and GitHub', async () => {
    const { adapterWrite, app } = createApp();
    await bootstrapDemoVault({ app });
    expect(adapterWrite).toHaveBeenCalledWith(FOLDER_NOTES_DATA_PATH, `${JSON.stringify(FOLDER_NOTES_SETTINGS, null, 2)}\n`);
  });

  it('should write Folder Notes settings before enabling it', async () => {
    const { adapterWrite, app, enablePluginAndSave } = createApp();
    await bootstrapDemoVault({ app });
    const writeOrder = vi.mocked(adapterWrite).mock.calls.findIndex(([path]) => path === FOLDER_NOTES_DATA_PATH);
    expect(writeOrder).toBeGreaterThanOrEqual(0);
    const writeInvocationOrder = vi.mocked(adapterWrite).mock.invocationCallOrder[writeOrder] ?? 0;
    const enableInvocationOrder = vi.mocked(enablePluginAndSave).mock.invocationCallOrder.at(-1) ?? 0;
    expect(writeInvocationOrder).toBeLessThan(enableInvocationOrder);
  });

  // `CodeScript Toolkit`'s startup script opens the start note, so it is set up first; `Folder Notes` only
  // changes how the file explorer presents folders and has nothing to race with.
  it('should set up Folder Notes after CodeScript Toolkit', async () => {
    const { app, enablePluginAndSave } = createApp();
    await bootstrapDemoVault({ app });
    const enabledOrder = vi.mocked(enablePluginAndSave).mock.calls.map(([pluginId]) => pluginId);
    expect(enabledOrder).toEqual([CODE_SCRIPT_TOOLKIT_PLUGIN_ID, FOLDER_NOTES_PLUGIN_ID]);
  });

  it('should leave Folder Notes alone when it is already installed, enabled and configured', async () => {
    const { app, disablePluginAndSave, installPlugin } = createApp({
      existingFolderNotesData: JSON.stringify(FOLDER_NOTES_SETTINGS),
      isFolderNotesEnabled: true,
      isFolderNotesInstalled: true
    });
    await bootstrapDemoVault({ app });
    expect(installPlugin).not.toHaveBeenCalledWith(FOLDER_NOTES_REPO, expect.anything(), expect.anything());
    expect(disablePluginAndSave).not.toHaveBeenCalledWith(FOLDER_NOTES_PLUGIN_ID);
  });

  // On 2026-11-30 `folder-notes` dropped out of the legacy registry, and the throw stopped the bootstrap before the
  // sandbox notice, so every demo vault opened with neither.
  it('should install Folder Notes from its known repo when no registry lists it', async () => {
    mockRegistryWithout(FOLDER_NOTES_PLUGIN_ID);
    const { app, enablePluginAndSave, installPlugin } = createApp();
    await bootstrapDemoVault({ app });
    expect(installPlugin).toHaveBeenCalledWith(FOLDER_NOTES_REPO, FOLDER_NOTES_VERSION, FOLDER_NOTES_MANIFEST);
    expect(enablePluginAndSave).toHaveBeenCalledWith(FOLDER_NOTES_PLUGIN_ID);
    expect(getSandboxNoticeText()).toContain(`This is a demo vault for ${DEMOED_PLUGIN_NAME}.`);
  });

  it('should skip Folder Notes and still show the sandbox notice when its download fails', async () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(noop);
    const downloadError = new Error('release download failed');
    const defaultImplementation = mockRequestUrl.getMockImplementation();
    mockRequestUrl.mockImplementation((argument: RequestUrlParam | string) => {
      const url = typeof argument === 'string' ? argument : argument.url;
      return url.includes(`${FOLDER_NOTES_REPO}/releases`) ? Promise.reject(downloadError) : defaultImplementation?.(argument) as Promise<unknown>;
    });
    const { app, enablePluginAndSave } = createApp();
    await bootstrapDemoVault({ app });
    expect(enablePluginAndSave).toHaveBeenCalledWith(CODE_SCRIPT_TOOLKIT_PLUGIN_ID);
    expect(enablePluginAndSave).not.toHaveBeenCalledWith(FOLDER_NOTES_PLUGIN_ID);
    expect(consoleWarn).toHaveBeenCalledWith(expect.stringContaining('Folder Notes'), downloadError);
    expect(getSandboxNoticeText()).toContain(`This is a demo vault for ${DEMOED_PLUGIN_NAME}.`);
    consoleWarn.mockRestore();
  });

  it('should reload Folder Notes when it is already enabled but the settings changed', async () => {
    const { app, disablePluginAndSave, enablePluginAndSave } = createApp({
      existingFolderNotesData: JSON.stringify({ folderNoteName: '{{folder_name}}' }),
      isFolderNotesEnabled: true,
      isFolderNotesInstalled: true
    });
    await bootstrapDemoVault({ app });
    expect(disablePluginAndSave).toHaveBeenCalledWith(FOLDER_NOTES_PLUGIN_ID);
    expect(enablePluginAndSave).toHaveBeenCalledWith(FOLDER_NOTES_PLUGIN_ID);
  });
});

describe('bootstrapDemoVault sandbox notice', () => {
  it('should name the demonstrated plugin and the command that replaces the vault', async () => {
    const { app } = createApp();
    await bootstrapDemoVault({ app });
    const noticeText = getSandboxNoticeText();
    expect(noticeText).toContain(`This is a demo vault for ${DEMOED_PLUGIN_NAME}.`);
    expect(noticeText).toContain(`${DEMOED_PLUGIN_NAME}: Open demo vault`);
  });

  it('should render the demonstrated plugin name as code', async () => {
    const { app } = createApp();
    await bootstrapDemoVault({ app });
    const message = mockNotice.mock.calls.at(-1)?.[0];
    expect(message).toBeInstanceOf(DocumentFragment);
    expect((message as DocumentFragment).querySelector('code')?.textContent).toBe(DEMOED_PLUGIN_NAME);
  });

  it('should render the command name as one code span, not bold', async () => {
    const { app } = createApp();
    await bootstrapDemoVault({ app });
    const message = mockNotice.mock.calls.at(-1)?.[0] as DocumentFragment;
    const codeTexts = Array.from(message.querySelectorAll('code'), (codeEl) => codeEl.textContent);
    expect(codeTexts).toContain(`${DEMOED_PLUGIN_NAME}: Open demo vault`);
    expect(message.querySelector('b')).toBeNull();
  });

  it('should name the command as the plugin registered it, so a translated name can be found in the palette', async () => {
    const { app } = createApp({ demoVaultCommandName: `${DEMOED_PLUGIN_NAME}: 打开演示仓库` });
    await bootstrapDemoVault({ app });
    const noticeText = getSandboxNoticeText();
    expect(noticeText).toContain(`${DEMOED_PLUGIN_NAME}: 打开演示仓库`);
    expect(noticeText).not.toContain('Open demo vault');
  });

  it('should stay until the user clicks it', async () => {
    const { app } = createApp();
    await bootstrapDemoVault({ app });
    expect(getSandboxNoticeDuration()).toBe(PERMANENT_NOTICE_DURATION_IN_MILLISECONDS);
  });

  // The vault is deleted about a day after its last use, so the notice must never suggest work can be
  // left in it — see `cleanupOrphanedExtractedVaults` in `desktop-demo-vault-opener.ts`.
  it('should describe the vault as temporary rather than as somewhere work can be kept', async () => {
    const { app } = createApp();
    await bootstrapDemoVault({ app });
    const noticeText = getSandboxNoticeText();
    expect(noticeText).toContain('It is a temporary sandbox');
    expect(noticeText).toContain('cleaned up automatically about a day after you last use it.');
    expect(noticeText).toContain('so your notes will not appear in it');
  });

  it('should fall back to the plugin id when the demonstrated plugin has no manifest', async () => {
    const { app } = createApp({ isDemoedPluginManifestPresent: false });
    await bootstrapDemoVault({ app });
    expect(getSandboxNoticeText()).toContain(`This is a demo vault for ${DEMOED_PLUGIN_ID}.`);
  });

  // The demonstrated plugin comes from the marker the packaging step wrote, so it survives everything
  // the bootstrap itself installs — including `CodeScript Toolkit`, and anything a demo note's
  // prerequisites add — which counting plugin folders would not.
  it('should name the plugin from the marker even once other plugins are installed', async () => {
    const { app } = createApp({ isCodeScriptToolkitEnabled: true, isCodeScriptToolkitInstalled: true });
    await bootstrapDemoVault({ app });
    expect(getSandboxNoticeText()).toContain(`This is a demo vault for ${DEMOED_PLUGIN_NAME}.`);
  });

  // A vault carrying no readable marker was not produced by the packaging step, so there is no honest
  // answer to "which plugin is this demonstrating?" — the bootstrap refuses it rather than guessing.
  it('should refuse a vault with no marker', async () => {
    const { app } = createApp({ helperSettingsJson: null });
    await expect(bootstrapDemoVault({ app })).rejects.toThrow(INVALID_DEMO_VAULT_ERROR_MESSAGE);
  });

  it('should refuse a vault whose marker is not valid JSON', async () => {
    const { app } = createApp({ helperSettingsJson: '{ not json' });
    await expect(bootstrapDemoVault({ app })).rejects.toThrow(INVALID_DEMO_VAULT_ERROR_MESSAGE);
  });

  it('should refuse a vault whose marker names no plugin', async () => {
    const { app } = createApp({ helperSettingsJson: JSON.stringify({ somethingElse: true }) });
    await expect(bootstrapDemoVault({ app })).rejects.toThrow(INVALID_DEMO_VAULT_ERROR_MESSAGE);
  });

  it('should refuse a vault whose marker names an empty plugin id', async () => {
    const { app } = createApp({ helperSettingsJson: JSON.stringify({ demoedPluginId: EMPTY }) });
    await expect(bootstrapDemoVault({ app })).rejects.toThrow(INVALID_DEMO_VAULT_ERROR_MESSAGE);
  });

  // The marker is read first, so a refused vault is left exactly as it was found: nothing installed,
  // nothing configured, no notice.
  it('should touch nothing when it refuses the vault', async () => {
    const { adapterWrite, app, enablePluginAndSave, installPlugin } = createApp({ helperSettingsJson: null });
    await expect(bootstrapDemoVault({ app })).rejects.toThrow(INVALID_DEMO_VAULT_ERROR_MESSAGE);
    expect(installPlugin).not.toHaveBeenCalled();
    expect(adapterWrite).not.toHaveBeenCalled();
    expect(enablePluginAndSave).not.toHaveBeenCalled();
    expect(mockNotice).not.toHaveBeenCalled();
  });

  // Obsidian opens Settings in a POPOUT WINDOW that becomes the active one, and a `Notice` is built in
  // whatever window is active — so a notice raised while Settings is open would be created inside the
  // Settings window and disappear with it, taking the description of the vault with it.
  it('should close the settings window before raising the notice', async () => {
    const { app, settingClose } = createApp();
    await bootstrapDemoVault({ app });
    expect(settingClose).toHaveBeenCalled();
    const closeOrder = vi.mocked(settingClose).mock.invocationCallOrder[0] ?? 0;
    const noticeOrder = mockNotice.mock.invocationCallOrder[0] ?? 0;
    expect(closeOrder).toBeLessThan(noticeOrder);
  });

  // While the Settings popout is the active window, a reading view re-rendered by a plugin's enable books
  // its render on the popout's animation frame, which never fires once the popout closes — the start note
  // then stays blank until its tab is reopened. After the trust click Obsidian opens Settings while the
  // bootstrap is already downloading plugins, so a close before the first install would miss it: Settings is
  // closed after each download and right before each enable.
  it('should close the settings window between each plugin install and its enable', async () => {
    const { app, enablePluginAndSave, installPlugin, settingClose } = createApp();
    await bootstrapDemoVault({ app });
    const closeOrders = vi.mocked(settingClose).mock.invocationCallOrder;
    const installOrders = vi.mocked(installPlugin).mock.invocationCallOrder;
    const enableOrders = vi.mocked(enablePluginAndSave).mock.invocationCallOrder;
    expect(enableOrders).toHaveLength(2);
    for (const enableOrder of enableOrders) {
      const lastInstallOrder = Math.max(...installOrders.filter((order) => order < enableOrder));
      expect(closeOrders.some((order) => order > lastInstallOrder && order < enableOrder)).toBe(true);
    }
  });

  it('should close the settings window before reloading an enabled plugin', async () => {
    const { app, disablePluginAndSave, enablePluginAndSave, settingClose } = createApp({
      existingFolderNotesData: JSON.stringify({ folderNoteName: '{{folder_name}}' }),
      isFolderNotesEnabled: true,
      isFolderNotesInstalled: true
    });
    await bootstrapDemoVault({ app });
    // The `CodeScript Toolkit` enable comes first, so the close has to land between it and the `Folder Notes` reload.
    const codeScriptToolkitEnableOrder = vi.mocked(enablePluginAndSave).mock.invocationCallOrder[0] ?? Infinity;
    const disableOrder = vi.mocked(disablePluginAndSave).mock.invocationCallOrder[0] ?? 0;
    const closeOrders = vi.mocked(settingClose).mock.invocationCallOrder;
    expect(closeOrders.some((order) => order > codeScriptToolkitEnableOrder && order < disableOrder)).toBe(true);
  });

  it('should leave the settings window open when it refuses the vault', async () => {
    const { app, settingClose } = createApp({ helperSettingsJson: null });
    await expect(bootstrapDemoVault({ app })).rejects.toThrow(INVALID_DEMO_VAULT_ERROR_MESSAGE);
    expect(settingClose).not.toHaveBeenCalled();
  });
});

describe('bootstrapDemoVault vault list', () => {
  it('should arrange for the vault to leave the vault list on desktop', async () => {
    const { app } = createApp();
    await bootstrapDemoVault({ app });
    expect(mockRemoveDemoVaultFromVaultListOnWindowClose).toHaveBeenCalledExactlyOnceWith({ app });
  });

  it('should arrange it before installing anything, so a failed bootstrap still leaves the list', async () => {
    const { app, installPlugin } = createApp();
    await bootstrapDemoVault({ app });
    expect(mockRemoveDemoVaultFromVaultListOnWindowClose.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(installPlugin).mock.invocationCallOrder[0] ?? 0
    );
  });

  it('should not load the desktop module on mobile', async () => {
    platformState.isDesktopApp = false;
    const { app } = createApp();
    await bootstrapDemoVault({ app });
    expect(mockRemoveDemoVaultFromVaultListOnWindowClose).not.toHaveBeenCalled();
    expect(getSandboxNoticeText()).not.toContain('vault list');
  });

  it('should not arrange it for a vault it refuses', async () => {
    const { app } = createApp({ helperSettingsJson: null });
    await expect(bootstrapDemoVault({ app })).rejects.toThrow(INVALID_DEMO_VAULT_ERROR_MESSAGE);
    expect(mockRemoveDemoVaultFromVaultListOnWindowClose).not.toHaveBeenCalled();
  });

  it('should tell the user the vault leaves the vault list when its window closes', async () => {
    const { app } = createApp();
    await bootstrapDemoVault({ app });
    expect(getSandboxNoticeText()).toContain('closing its window removes it from your vault list');
  });

  it('should say so too when an earlier load already registered the removal', async () => {
    mockRemoveDemoVaultFromVaultListOnWindowClose.mockReturnValue('AlreadyRegistered');
    const { app } = createApp();
    await bootstrapDemoVault({ app });
    expect(getSandboxNoticeText()).toContain('closing its window removes it from your vault list');
  });

  it('should finish the bootstrap and not claim it when the removal cannot be registered', async () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(noop);
    const registrationError = new Error('process.mainModule is undefined');
    mockRemoveDemoVaultFromVaultListOnWindowClose.mockImplementation(() => {
      throw registrationError;
    });
    const { app } = createApp();
    await bootstrapDemoVault({ app });
    expect(getSandboxNoticeText()).not.toContain('vault list');
    expect(getSandboxNoticeText()).toContain('It is a temporary sandbox, cleaned up automatically');
    expect(consoleWarn).toHaveBeenCalledWith(expect.stringContaining('vault list'), registrationError);

    consoleWarn.mockRestore();
  });

  it('should not claim it for a vault the opener did not extract', async () => {
    mockRemoveDemoVaultFromVaultListOnWindowClose.mockReturnValue('NotExtractedDemoVault');
    const { app } = createApp();
    await bootstrapDemoVault({ app });
    expect(getSandboxNoticeText()).not.toContain('vault list');
    expect(getSandboxNoticeText()).toContain('It is a temporary sandbox, cleaned up automatically');
  });
});
