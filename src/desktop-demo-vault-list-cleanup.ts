/**
 * @file
 *
 * Removes an extracted demo vault from Obsidian's vault list once its window closes (desktop only).
 *
 * `openDemoVault` (`desktop-demo-vault-opener.ts`) extracts a fresh copy of a plugin's demo vault into a
 * temporary folder and opens it through Obsidian's `vault-open` IPC, which registers that folder in the
 * vault list (`obsidian.json`) for good. The opener deletes the folder about a day later, so without this
 * module the vault switcher fills with entries that point nowhere.
 *
 * The removal has to happen in Obsidian's MAIN process, after the window is gone. Read from Obsidian
 * `1.15.1`'s `main.js`: the main process keeps the vault list in memory and rewrites the whole file on
 * every change, so editing the file is undone; its `vault-remove` IPC handler refuses while the vault's
 * window is open; and its own `closed` handler, registered when the window was created, forgets the open
 * window before a `closed` listener added later runs. So a `closed` listener registered here, on the
 * vault's own `BrowserWindow`, finds the vault closed and can call that same `vault-remove` handler.
 * `vault-remove` also drops the vault's partition (its `localStorage`) and startup snapshot, which is right
 * for a throwaway copy. Quitting Obsidian with the demo window open closes it too, so the next start does
 * not restore that window.
 *
 * The listener is registered once per window, whatever reloads the renderer: the flag that says so lives
 * on the main-process `BrowserWindow`, not in this renderer. That flag's name is a wire constant shared by
 * every copy of this library.
 */

import type { App } from 'obsidian';

import {
  isAbsolute,
  relative,
  resolve
} from 'node:path';
import { FileSystemAdapter } from 'obsidian';

import { getExtractedDemoVaultsRootPath } from './desktop-demo-vault-opener.ts';

/**
 * What {@link removeDemoVaultFromVaultListOnWindowClose} and {@link registerVaultRemovalOnWindowClose} did.
 */
export enum VaultRemovalRegistrationResult {
  /**
   * The window already had the listener, registered by an earlier load of this renderer or another copy of the library.
   */
  AlreadyRegistered = 'AlreadyRegistered',

  /**
   * The vault was not extracted by `openDemoVault`, so it is left in the vault list.
   */
  NotExtractedDemoVault = 'NotExtractedDemoVault',

  /**
   * The listener was registered on the vault's window.
   */
  Registered = 'Registered'
}

/**
 * Parameters for {@link removeDemoVaultFromVaultListOnWindowClose}.
 */
export interface RemoveDemoVaultFromVaultListOnWindowCloseParams {
  /**
   * The Obsidian app instance of the demo vault.
   */
  readonly app: App;
}

/**
 * The property set on the main-process `BrowserWindow` once its listener is registered. A wire constant:
 * every copy of this library reads it, so renaming it would let two copies register two listeners.
 */
export const DEMO_VAULT_REMOVAL_REGISTERED_PROPERTY_NAME = '__obsidianLibRemoveDemoVaultOnClose';

// Evaluated in the MAIN process, where `ipcMain` and the `BrowserWindow` live. `vault-remove` is Obsidian's own
// handler, called with an empty event as the renderer's `ipcRenderer.sendSync` would reach it. Answers whether it
// registered the listener.
const REGISTER_VAULT_REMOVAL_SCRIPT = `(function (browserWindow, vaultPath) {
  if (browserWindow.${DEMO_VAULT_REMOVAL_REGISTERED_PROPERTY_NAME}) {
    return false;
  }
  const { ipcMain } = process.mainModule.require('electron');
  browserWindow.once('closed', () => {
    const vaultRemoveHandler = ipcMain.listeners('vault-remove')[0];
    if (typeof vaultRemoveHandler === 'function') {
      vaultRemoveHandler({}, vaultPath);
    }
  });
  browserWindow.${DEMO_VAULT_REMOVAL_REGISTERED_PROPERTY_NAME} = true;
  return true;
})`;

/**
 * Tells whether a vault folder lies inside the folder `openDemoVault` extracts demo vaults into.
 *
 * @param vaultPath - The absolute path of the vault folder.
 * @param extractedDemoVaultsRootPath - The folder `openDemoVault` extracts into.
 * @returns `true` when the vault folder is strictly inside that folder.
 */
export function isExtractedDemoVaultPath(vaultPath: string, extractedDemoVaultsRootPath = getExtractedDemoVaultsRootPath()): boolean {
  const relativePath = relative(resolve(extractedDemoVaultsRootPath), resolve(vaultPath));
  return relativePath !== '' && !relativePath.startsWith('..') && !isAbsolute(relativePath);
}

/**
 * Registers, in Obsidian's main process, a listener that removes a vault from the vault list once the given window
 * closes, unless that window already has one. Desktop only.
 *
 * {@link removeDemoVaultFromVaultListOnWindowClose} is the entry point for a demo vault; this lower half takes any
 * window, so a caller (an integration test among them) can aim it at a window other than its own.
 *
 * @param browserWindow - The window, as `window.electron.remote` hands it out; it reaches the main process as the real
 * `BrowserWindow`.
 * @param vaultPath - The vault's path, as Obsidian's vault list holds it.
 * @returns `Registered`, or `AlreadyRegistered` when the window already had the listener.
 */
export function registerVaultRemovalOnWindowClose(browserWindow: unknown, vaultPath: string): VaultRemovalRegistrationResult {
  type MainProcessRegistrar = (browserWindow: unknown, vaultPath: string) => boolean;
  // eslint-disable-next-line obsidian-dev-toolkit/prefer-active-window -- the main process is reached through the main window's bridge
  const mainProcessVm = window.electron.remote.require('node:vm') as typeof import('node:vm');
  const checkAndRegisterInMainProcess = mainProcessVm.runInThisContext(REGISTER_VAULT_REMOVAL_SCRIPT) as MainProcessRegistrar;
  return checkAndRegisterInMainProcess(browserWindow, vaultPath)
    ? VaultRemovalRegistrationResult.Registered
    : VaultRemovalRegistrationResult.AlreadyRegistered;
}

/**
 * Arranges for the demo vault to leave Obsidian's vault list once its window closes. Desktop only: call it
 * through a `Platform.isDesktopApp`-gated `import()`.
 *
 * Does nothing for a vault that `openDemoVault` did not extract (a hand-unzipped archive, a vault the user
 * keeps), and registers at most one listener per window.
 *
 * @param params - The {@link RemoveDemoVaultFromVaultListOnWindowCloseParams}.
 * @returns What was done, as a {@link VaultRemovalRegistrationResult}.
 */
export function removeDemoVaultFromVaultListOnWindowClose(params: RemoveDemoVaultFromVaultListOnWindowCloseParams): VaultRemovalRegistrationResult {
  const { adapter } = params.app.vault;
  const vaultPath = adapter instanceof FileSystemAdapter ? adapter.getBasePath() : null;
  return vaultPath === null || !isExtractedDemoVaultPath(vaultPath)
    ? VaultRemovalRegistrationResult.NotExtractedDemoVault
    // eslint-disable-next-line obsidian-dev-toolkit/prefer-active-window -- the vault's own window is the main window of its renderer
    : registerVaultRemovalOnWindowClose(window.electron.remote.getCurrentWindow(), vaultPath);
}
