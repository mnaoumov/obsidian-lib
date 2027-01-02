/**
 * @file
 *
 * Bootstraps a demo vault by installing, configuring, and enabling `CodeScript Toolkit`.
 *
 * A plugin's demo vault showcases the plugin through notes whose `code-button`s run TypeScript via
 * `CodeScript Toolkit`. A demo vault that does not itself ship `CodeScript Toolkit` therefore needs it
 * installed, configured, and enabled before those buttons work. {@link bootstrapDemoVault} does exactly
 * that with no committed `CodeScript Toolkit` config and no manual setup, so it can be driven from a tiny
 * committed bootstrap plugin (`demo-vault-helper`) that is injected into every demo vault at release
 * time.
 *
 * The plugin the vault demonstrates is read from the helper's own `data.json`, written by the packaging
 * step ({@link DemoVaultHelperSettings}); a vault without that marker is refused as not a demo vault.
 *
 * Settings is closed right before each plugin is enabled. After the trust prompt Obsidian opens Settings as
 * a popout window while the bootstrap is already running, and a reading view re-rendered while that popout
 * is the active window queues its render on the popout's animation frame — which never fires once the
 * popout closes, leaving the start note blank until its tab is reopened.
 *
 * It writes `CodeScript Toolkit`'s settings BEFORE enabling it, so the plugin loads already configured —
 * no reload. `CodeScript Toolkit` then runs the vault's `startup.ts` (via its `startupScriptPath`
 * setting), which is where each vault opens its start note and does any plugin-specific setup.
 *
 * It also creates `CodeScript Toolkit`'s invocable-scripts folder if it is missing, so every demo vault
 * has the same layout even when the vault ships no invocable scripts — the vaults themselves commit no
 * empty folder for it.
 *
 * Before enabling `CodeScript Toolkit` it trusts the vault's startup script and invocable scripts folder on this
 * device, so the vault opens with no trust prompt and its buttons run on the first click.
 *
 * It then installs the `Folder Notes` plugin, configured to treat `README.md` as a folder's own note. A
 * demo vault that has outgrown a flat note list groups its notes into folders, and a group folder only
 * says what it is for if it has a note of its own — `README.md`, because that is also the file GitHub
 * renders under the file list when the same vault is browsed as a repository, so one file serves both
 * readers. That step fails soft: a `Folder Notes` that cannot be installed is logged and skipped, so the
 * sandbox notice still appears.
 *
 * On desktop it also arranges, right after the marker check, for a vault that `openDemoVault` extracted to leave
 * Obsidian's vault list once its window closes (`desktop-demo-vault-list-cleanup.ts`), since the opener deletes that
 * folder about a day later and the vault switcher would otherwise keep a dead entry.
 *
 * Finally it raises the sandbox notice explaining that the opened vault is a throwaway copy, so a user
 * who writes their own notes in it is never surprised by them being absent from the next copy. Settings
 * is closed first, so the notice lands in the vault's main window rather than in the settings popout.
 */

import type { App } from 'obsidian';

import { join } from '@mnaoumov/typescript-lib/path';
import { EMPTY } from '@mnaoumov/typescript-lib/string';
import { Platform } from 'obsidian';

import type { DemoVaultHelperSettings } from './demo-vault-helper-settings.ts';

import { showAutoHideNotice } from './auto-hide-notice.ts';
import {
  configureCommunityPlugin,
  ConfigureCommunityPluginResult,
  disableCommunityPlugin,
  enableCommunityPlugin,
  installCommunityPlugin
} from './community-plugins.ts';
import { appendCodeBlock } from './html-element.ts';

/**
 * Parameters for {@link bootstrapDemoVault}.
 */
export interface BootstrapDemoVaultParams {
  /**
   * The Obsidian app instance.
   */
  readonly app: App;
}

/**
 * Parameters for {@link buildSandboxNoticeFragment}.
 */
interface BuildSandboxNoticeFragmentParams {
  // The full name of the command that opened the vault, as the command palette shows it.
  readonly commandName: string;
  readonly pluginName: string;
  // Whether closing the window removes the vault from Obsidian's vault list.
  readonly willLeaveVaultList: boolean;
}

/**
 * `CodeScript Toolkit`'s settings, written into its `data.json` before it is enabled.
 */
interface CodeScriptToolkitSettings {
  /**
   * The YAML frontmatter merged into every `code-button` block's own config, used here to turn the
   * source viewer on for every button in every demo vault without editing a single note.
   */
  readonly defaultCodeButtonConfig: string;

  /**
   * The folder (under {@link CodeScriptToolkitSettings.modulesRoot}) holding invocable scripts.
   */
  readonly invocableScriptsFolder: string;

  /**
   * The vault-relative folder that `require('/…')` resolves module paths against.
   */
  readonly modulesRoot: string;

  /**
   * Where the user stands with the notice about the old code block names (`code-button`, `code-script`).
   * `Dismissed` keeps away both the notice and the hint line under each old block.
   */
  readonly oldCodeBlockNamesNoticeState: string;

  /**
   * Whether `CodeScript Toolkit` handles `obsidian://` protocol URLs.
   */
  readonly shouldHandleProtocolUrls: boolean;

  /**
   * The path (under {@link CodeScriptToolkitSettings.modulesRoot}) of the script run on load.
   */
  readonly startupScriptPath: string;
}

/**
 * `Folder Notes`' settings, written into its `data.json` before it is enabled.
 */
interface FolderNotesSettings {
  /**
   * The name a folder's own note is looked for under, without the extension.
   */
  readonly folderNoteName: string;

  /**
   * Whether a folder's own note is hidden from the file explorer, so the folder itself stands for it.
   */
  readonly hideFolderNote: boolean;

  /**
   * Where a folder's own note is kept, relative to the folder it describes.
   */
  readonly storageLocation: string;
}

interface ShowSandboxNoticeParams {
  readonly app: App;
  readonly demoedPluginId: string;
  // Whether closing the window removes the vault from Obsidian's vault list.
  readonly willLeaveVaultList: boolean;
}

const CODE_SCRIPT_TOOLKIT_PLUGIN_ID = 'fix-require-modules';
const CODE_SCRIPT_TOOLKIT_MODULES_ROOT = '_assets/CodeScriptToolkit';
const CODE_SCRIPT_TOOLKIT_SETTINGS: CodeScriptToolkitSettings = {
  defaultCodeButtonConfig: '---\nsourceVisibility: collapsed\n---',
  invocableScriptsFolder: 'Invocables',
  modulesRoot: CODE_SCRIPT_TOOLKIT_MODULES_ROOT,
  // A demo vault may still use the old names, and its reader has nothing to do about them.
  oldCodeBlockNamesNoticeState: 'Dismissed',
  shouldHandleProtocolUrls: true,
  startupScriptPath: 'startup.ts'
};

// `CodeScript Toolkit`'s per-vault, per-device `localStorage` lists of trusted startup script paths and trusted
// invocable scripts folders (its `trusted-startup-scripts-key.ts` and `trusted-invocable-scripts-folder-key.ts`). Each
// holds paths resolved under `modulesRoot`. The invocable scripts folder key once held a single path string, which
// `CodeScript Toolkit` still reads as a one-entry list, and so does this module.
const CODE_SCRIPT_TOOLKIT_TRUSTED_STARTUP_SCRIPTS_KEY = 'codescript-toolkit-trusted-startup-scripts';
const CODE_SCRIPT_TOOLKIT_TRUSTED_INVOCABLE_SCRIPTS_FOLDER_KEY = 'codescript-toolkit-trusted-invocable-scripts-folder';

const FOLDER_NOTES_PLUGIN_ID = 'folder-notes';
const FOLDER_NOTES_REPO = 'LostPaul/obsidian-folder-notes';
// `README` rather than `Folder Notes`' own `{{folder_name}}` default: the same file has to be the folder's
// note in Obsidian AND the page GitHub renders when the vault is browsed as a repository, and GitHub
// only does that for `README.md`. `insideFolder` keeps it with the notes it describes rather than beside
// the folder, and hiding it lets the folder itself stand for the note instead of listing both.
const FOLDER_NOTES_SETTINGS: FolderNotesSettings = {
  folderNoteName: 'README',
  hideFolderNote: true,
  storageLocation: 'insideFolder'
};

const DEMO_VAULT_HELPER_PLUGIN_ID = 'demo-vault-helper';
const PLUGINS_FOLDER_NAME = 'plugins';
const DATA_JSON_FILE_NAME = 'data.json';
const INVALID_DEMO_VAULT_ERROR_MESSAGE = 'Invalid demo vault';
const OPEN_DEMO_VAULT_COMMAND_ID = 'open-demo-vault';
const OPEN_DEMO_VAULT_COMMAND_NAME = 'Open demo vault';
// `0` asks Obsidian to keep the notice up until the user clicks it — the same treatment Obsidian gives
// its own sandbox-vault notice, and what the demo-vault notice is modelled on.
const SANDBOX_NOTICE_DURATION_IN_MILLISECONDS = 0;

/**
 * Bootstraps a demo vault so its notes' `code-button`s work with no manual setup. It installs CodeScript
 * Toolkit from the community store (if it is not already installed), writes its settings, then enables
 * it — closing Settings right before each enable, so no reading view queues a re-render on the settings
 * popout's animation frame, and writing the settings BEFORE enabling so a fresh enable loads it already configured, with no
 * reload. If `CodeScript Toolkit` is already enabled but the settings just changed, it is reloaded
 * (disabled then enabled) so it re-reads `data.json`; when the settings were already in place, nothing is
 * reloaded (so a routine vault re-open does not re-run `CodeScript Toolkit`'s startup). Before that enable it
 * trusts the vault's startup script and invocable scripts folder on this device, so `CodeScript Toolkit` asks about
 * neither. `CodeScript Toolkit` then runs the vault's `startup.ts`. `Folder Notes` is installed next, configured to treat `README.md` as
 * a folder's own note, so a vault whose notes are grouped into folders describes each group in the file
 * explorer. Finally it closes Settings again (so the notice cannot be raised inside the settings popout) and
 * raises the sandbox notice describing the opened vault as a throwaway copy.
 *
 * @param params - The {@link BootstrapDemoVaultParams}.
 * @returns A {@link Promise} that resolves once `CodeScript Toolkit` is installed, configured, and enabled
 * and the sandbox notice has been shown.
 */
export async function bootstrapDemoVault(params: BootstrapDemoVaultParams): Promise<void> {
  const { app } = params;
  // Resolved first, so a vault that is not a demo vault is refused before anything is installed into it.
  const demoedPluginId = await getDemoedPluginId(app);
  // Before anything can fail, so even a bootstrap that throws leaves no dead entry in the vault switcher.
  const willLeaveVaultList = await willLeaveVaultListOnWindowClose(app);
  await installCommunityPlugin({ app, pluginId: CODE_SCRIPT_TOOLKIT_PLUGIN_ID });
  const result = await configureCommunityPlugin({
    app,
    pluginId: CODE_SCRIPT_TOOLKIT_PLUGIN_ID,
    settings: CODE_SCRIPT_TOOLKIT_SETTINGS
  });
  await ensureInvocableScriptsFolder(app);
  // Before the enable: `CodeScript Toolkit` asks about an untrusted startup script as soon as it loads on a ready layout.
  trustCodeScriptToolkitScripts(app);
  // Reloaded when already enabled with stale settings, so `CodeScript Toolkit` re-reads the freshly written data.json.
  await enableOrReloadPlugin(app, CODE_SCRIPT_TOOLKIT_PLUGIN_ID, result === ConfigureCommunityPluginResult.Success);

  // After `CodeScript Toolkit`, so the vault's startup script has already opened the start note by the time
  // the file explorer gains its folder-note behavior.
  await setUpFolderNotes(app);

  showSandboxNotice({ app, demoedPluginId, willLeaveVaultList });
}

// Adds a path to one of `CodeScript Toolkit`'s trusted-path lists, keeping every path already trusted there.
function addCodeScriptToolkitTrustedPath(app: App, key: string, path: string): void {
  const stored = app.loadLocalStorage(key);
  let paths: string[] = [];
  if (Array.isArray(stored)) {
    paths = stored.filter((storedPath): storedPath is string => typeof storedPath === 'string' && storedPath !== EMPTY);
  } else if (typeof stored === 'string' && stored !== EMPTY) {
    paths = [stored];
  }

  if (paths.includes(path)) {
    return;
  }

  app.saveLocalStorage(key, [...new Set([...paths, path])].sort());
}

// Builds the sandbox notice content: what this vault is, where it lives, how long it lives, and why
// re-running the command produces a vault without the notes just written here.
//
// Every claim has to stay true of the opener (`desktop-demo-vault-opener.ts`): it extracts a FRESH copy
// into its own folder on every open, and deletes extracted folders older than a day on each later open.
// So the vault is a temporary sandbox — it must never be described as a place work can be left.
function buildSandboxNoticeFragment(params: BuildSandboxNoticeFragmentParams): DocumentFragment {
  const { commandName, pluginName, willLeaveVaultList } = params;
  return createFragment((fragment) => {
    fragment.appendText('This is a demo vault for ');
    appendCodeBlock(fragment, pluginName);
    fragment.appendText('.');

    fragment.createEl('br');
    fragment.appendText(
      willLeaveVaultList
        ? 'It is a temporary sandbox: closing its window removes it from your vault list, and its files are cleaned up automatically about a day after you last use it.'
        : 'It is a temporary sandbox, cleaned up automatically about a day after you last use it.'
    );

    fragment.createEl('br');
    fragment.appendText('Executing ');
    appendCodeBlock(fragment, commandName);
    fragment.appendText(' command again creates a new copy with the latest plugin version, so your notes will not appear in it.');
  });
}

// Closes Settings, then enables the plugin, or reloads it (disables then enables) when it is already enabled
// and `shouldReloadIfEnabled` says its settings just changed.
//
// The close is load-bearing, not cosmetic, and it has to come right before EACH enable rather than once at
// the start. A freshly opened demo vault asks the user to trust its author, and the trust button runs
// `await app.plugins.setEnable(true)` and only then `app.setting.open()` (read from Obsidian 1.14.4's
// `app.js`). The helper is one of the plugins `setEnable` loads, and `onLayoutReady` calls back at once on a
// ready layout, so the bootstrap starts INSIDE `setEnable`, before Settings exists. Settings then opens as a
// POPOUT WINDOW that becomes `activeWindow`, while the bootstrap is still downloading plugins. Enabling a
// plugin that registers a markdown post-processor (`Folder Notes`) makes every reading view `rerender(true)`:
// it empties the body sections and queues the render through `activeWindow.requestAnimationFrame`. If that is
// the Settings popout, closing it later destroys the window before the frame fires, the renderer's queued
// handle never clears, and every later render request is ignored, so the start note stays blank until its
// tab is closed. Closing Settings right before the enable books every such frame on the main window. Closing
// an already-closed Settings is a no-op.
async function enableOrReloadPlugin(app: App, pluginId: string, shouldReloadIfEnabled: boolean): Promise<void> {
  app.setting.close();
  if (!app.plugins.enabledPlugins.has(pluginId)) {
    await enableCommunityPlugin({ app, pluginId });
  } else if (shouldReloadIfEnabled) {
    await disableCommunityPlugin({ app, pluginId });
    await enableCommunityPlugin({ app, pluginId });
  }
}

// Creates `CodeScript Toolkit`'s invocable-scripts folder (under `modulesRoot`) if it is missing.
// Every demo vault then has the same `CodeScript Toolkit` layout even when it ships no invocable scripts.
// The committed vault therefore carries no otherwise-empty placeholder folder.
async function ensureInvocableScriptsFolder(app: App): Promise<void> {
  const invocableScriptsFolderPath = join(CODE_SCRIPT_TOOLKIT_MODULES_ROOT, CODE_SCRIPT_TOOLKIT_SETTINGS.invocableScriptsFolder);
  if (!await app.vault.adapter.exists(invocableScriptsFolderPath)) {
    await app.vault.adapter.mkdir(invocableScriptsFolderPath);
  }
}

// Reads the plugin the vault demonstrates out of this helper's own `data.json`, written by the
// packaging step (see `DemoVaultHelperSettings`). A vault without a readable marker was not produced by
// that step — hand-assembled, or unpacked from something that is not a demo vault — so it is refused
// rather than bootstrapped against a guess.
async function getDemoedPluginId(app: App): Promise<string> {
  const settingsPath = join(app.vault.configDir, PLUGINS_FOLDER_NAME, DEMO_VAULT_HELPER_PLUGIN_ID, DATA_JSON_FILE_NAME);
  if (!await app.vault.adapter.exists(settingsPath)) {
    throw new Error(INVALID_DEMO_VAULT_ERROR_MESSAGE);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(await app.vault.adapter.read(settingsPath));
  } catch (error) {
    throw new Error(INVALID_DEMO_VAULT_ERROR_MESSAGE, { cause: error });
  }

  const demoedPluginId = (parsed as null | Partial<DemoVaultHelperSettings>)?.demoedPluginId;
  if (typeof demoedPluginId !== 'string' || demoedPluginId === EMPTY) {
    throw new Error(INVALID_DEMO_VAULT_ERROR_MESSAGE);
  }
  return demoedPluginId;
}

// Installs, configures and enables `Folder Notes`, failing soft. `Folder Notes` only changes how the file explorer
// presents folders, while the sandbox notice raised after it is what tells the user the vault is throwaway, so a
// failure here is logged and skipped rather than allowed to stop the bootstrap: on 2026-11-30 `folder-notes` dropped
// out of the legacy registry, the install threw, and every demo vault opened with no sandbox notice. The known
// repository is the last place the install looks, after both registries.
async function setUpFolderNotes(app: App): Promise<void> {
  try {
    await installCommunityPlugin({ app, fallbackRepo: FOLDER_NOTES_REPO, pluginId: FOLDER_NOTES_PLUGIN_ID });
    const folderNotesResult = await configureCommunityPlugin({
      app,
      pluginId: FOLDER_NOTES_PLUGIN_ID,
      settings: FOLDER_NOTES_SETTINGS
    });
    await enableOrReloadPlugin(app, FOLDER_NOTES_PLUGIN_ID, folderNotesResult === ConfigureCommunityPluginResult.Success);
  } catch (error) {
    console.warn('Demo vault helper: skipped Folder Notes, which could not be set up.', error);
  }
}

// Tells the user this vault is a sandbox, using Obsidian's own sandbox-vault treatment: an infinite
// duration, dismissed by clicking it. Raised last, so it is the newest notice on screen once
// `CodeScript Toolkit`'s startup script has done its own work.
//
// A `Notice` is built inside whatever window is active at that moment, and Settings is a POPOUT WINDOW
// (verified on 1.13.6) that becomes the active one while it is open — so a notice raised then would be
// created in the settings window and vanish with it. `bootstrapDemoVault` already closed Settings before
// each enable, but a plugin enabled since may have opened it again, so it is closed once more here:
// Obsidian hands the main window back as the popout goes away (synchronously, before the notice is built),
// and a user who has just opened a demo vault wants to see the vault rather than a settings window anyway.
// Closing an already-closed Settings is a no-op, so no open-state probe is needed.
function showSandboxNotice(params: ShowSandboxNoticeParams): void {
  const { app, demoedPluginId, willLeaveVaultList } = params;
  const pluginName = app.plugins.manifests[demoedPluginId]?.name ?? demoedPluginId;
  // Read from the registered command, because the plugin may show its name in another language.
  const commandName = app.commands.findCommand(`${demoedPluginId}:${OPEN_DEMO_VAULT_COMMAND_ID}`)?.name ?? `${pluginName}: ${OPEN_DEMO_VAULT_COMMAND_NAME}`;
  const fragment = buildSandboxNoticeFragment({ commandName, pluginName, willLeaveVaultList });
  app.setting.close();
  showAutoHideNotice(fragment, SANDBOX_NOTICE_DURATION_IN_MILLISECONDS);
}

// Trusts the vault's startup script and invocable scripts folder in `CodeScript Toolkit` on this device, so the demo
// vault opens with no "Trust the startup script?" prompt and its buttons run with no first-click prompt.
//
// This grants nothing new. The helper is itself a plugin the user enabled by opening the demo vault, so it can already
// run any code; the trust gate guards a script that arrived by sync, not one the vault's own bootstrap configured.
//
// It writes `CodeScript Toolkit`'s own `localStorage` lists rather than calling the running plugin's
// `trustStartupScript()`, because there is no window for the call: enabled on a ready layout, the plugin asks about
// an untrusted startup script as it loads, so the prompt would already be up by the time `enablePluginAndSave`
// returns. A `CodeScript Toolkit` build without the trust gate ignores both keys.
function trustCodeScriptToolkitScripts(app: App): void {
  addCodeScriptToolkitTrustedPath(
    app,
    CODE_SCRIPT_TOOLKIT_TRUSTED_STARTUP_SCRIPTS_KEY,
    join(CODE_SCRIPT_TOOLKIT_MODULES_ROOT, CODE_SCRIPT_TOOLKIT_SETTINGS.startupScriptPath)
  );
  addCodeScriptToolkitTrustedPath(
    app,
    CODE_SCRIPT_TOOLKIT_TRUSTED_INVOCABLE_SCRIPTS_FOLDER_KEY,
    join(CODE_SCRIPT_TOOLKIT_MODULES_ROOT, CODE_SCRIPT_TOOLKIT_SETTINGS.invocableScriptsFolder)
  );
}

// Arranges for the vault to leave Obsidian's vault list once its window closes, because `openDemoVault` registered
// its temporary folder there for good and deletes the folder about a day later. Desktop only, and a no-op for a
// vault the opener did not extract; the module reaches Node and Electron, so it is imported only here, on desktop.
//
// Answers whether the vault will leave the list, so the sandbox notice says so only when it is true.
//
// Fails soft like `setUpFolderNotes`: this only tidies the vault switcher, it leans on Obsidian's main-process
// internals, and the helper shipped inside a released demo vault is never updated, so an Obsidian that changes those
// internals must not stop the bootstrap.
async function willLeaveVaultListOnWindowClose(app: App): Promise<boolean> {
  if (!Platform.isDesktopApp) {
    return false;
  }

  try {
    const {
      removeDemoVaultFromVaultListOnWindowClose,
      VaultRemovalRegistrationResult
    } = await import('./desktop-demo-vault-list-cleanup.ts');
    return removeDemoVaultFromVaultListOnWindowClose({ app }) !== VaultRemovalRegistrationResult.NotExtractedDemoVault;
  } catch (error) {
    console.warn('Demo vault helper: the vault stays in the vault list, because its removal could not be registered.', error);
    return false;
  }
}
