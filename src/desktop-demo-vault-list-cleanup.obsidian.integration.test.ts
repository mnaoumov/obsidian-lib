/**
 * @file
 *
 * Desktop-only integration test for {@link registerVaultRemovalOnWindowClose}: a vault opened in a second Obsidian
 * window under the folder demo vaults are extracted into stays in the vault list while that window is open, and leaves
 * it once the window closes. A control vault opened beside it, with no listener, stays listed after its window closes,
 * which is the defect the listener exists for. Opening a second vault window needs Electron, which a phone does not
 * have.
 *
 * The windows are found and closed from the main process. In the harness-owned instance, `close()` on a second vault
 * window ended the whole app (measured on Obsidian 1.16.2), while `destroy()` closes it and still emits `closed`, the
 * event the listener waits for.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

interface VaultListEntry {
  readonly path: string;
}

interface VaultListResult {
  readonly isControlListedAfterClose: boolean;
  readonly isListedAfterClose: boolean;
  readonly isListedWhileOpen: boolean;
  readonly openResults: unknown[];
  readonly registrationResults: string[];
}

describe('registerVaultRemovalOnWindowClose', () => {
  // Under the transport's ~30s per-closure cap, not at it. Two waits of 10 s each: both windows to appear, and the
  // registered vault to leave the list after its window closes.
  it('should keep the vault listed while its window is open and remove it once the window closes', async () => {
    const result = await evalInObsidian({
      async callback({ lib: { getExtractedDemoVaultsRootPath, registerVaultRemovalOnWindowClose, waitUntil } }): Promise<VaultListResult> {
        const fs = window.require('node:fs') as typeof import('node:fs');
        const path = window.require('node:path') as typeof import('node:path');
        const { ipcRenderer, remote } = window.electron;
        const mainProcessVm = remote.require('node:vm') as typeof import('node:vm');
        const getWindowIds = mainProcessVm.runInThisContext(
          '(function () { return process.mainModule.require(\'electron\').BrowserWindow.getAllWindows().map((browserWindow) => browserWindow.id); })'
        ) as () => number[];
        const getWindow = mainProcessVm.runInThisContext(
          '(function (id) { return process.mainModule.require(\'electron\').BrowserWindow.fromId(id); })'
        ) as (id: number) => unknown;
        const destroyWindow = mainProcessVm.runInThisContext(
          '(function (id) { const browserWindow = process.mainModule.require(\'electron\').BrowserWindow.fromId(id); if (browserWindow && !browserWindow.isDestroyed()) { browserWindow.destroy(); } })'
        ) as (id: number) => void;

        fs.mkdirSync(getExtractedDemoVaultsRootPath(), { recursive: true });
        const parentFolder = fs.mkdtempSync(path.join(getExtractedDemoVaultsRootPath(), 'obsidian-lib-integration-'));
        const vaultPath = path.join(parentFolder, 'vault');
        const controlVaultPath = path.join(parentFolder, 'control-vault');
        for (const folderPath of [vaultPath, controlVaultPath]) {
          fs.mkdirSync(path.join(folderPath, '.obsidian'), { recursive: true });
        }

        function isListed(folderPath: string): boolean {
          const vaults = ipcRenderer.sendSync('vault-list') as Record<string, VaultListEntry>;
          return Object.values(vaults).some((vault) => vault.path === folderPath);
        }

        const windowIdsBefore = new Set(getWindowIds());
        function getNewWindowIds(): number[] {
          return getWindowIds().filter((id) => !windowIdsBefore.has(id));
        }

        try {
          const openResults: unknown[] = [];
          const windowIdsByVaultPath = new Map<string, number>();
          for (const folderPath of [vaultPath, controlVaultPath]) {
            const knownIds = new Set(getNewWindowIds());
            openResults.push(ipcRenderer.sendSync('vault-open', folderPath, false));
            await waitUntil({
              message: `the vault ${folderPath} opens in a window of its own`,
              predicate: () => getNewWindowIds().some((id) => !knownIds.has(id)),
              timeoutInMilliseconds: 5000
            });
            windowIdsByVaultPath.set(folderPath, getNewWindowIds().find((id) => !knownIds.has(id)) ?? 0);
          }

          const vaultWindowId = windowIdsByVaultPath.get(vaultPath) ?? 0;
          const registrationResults = [
            registerVaultRemovalOnWindowClose(getWindow(vaultWindowId), vaultPath),
            registerVaultRemovalOnWindowClose(getWindow(vaultWindowId), vaultPath)
          ];
          const isListedWhileOpen = isListed(vaultPath);

          destroyWindow(vaultWindowId);
          destroyWindow(windowIdsByVaultPath.get(controlVaultPath) ?? 0);
          await waitUntil({
            message: 'the registered vault leaves the vault list',
            predicate: () => !isListed(vaultPath),
            timeoutInMilliseconds: 10_000
          });

          return {
            isControlListedAfterClose: isListed(controlVaultPath),
            isListedAfterClose: isListed(vaultPath),
            isListedWhileOpen,
            openResults,
            registrationResults
          };
        } finally {
          for (const id of getNewWindowIds()) {
            destroyWindow(id);
          }
          // Nothing of this test may stay in the shared instance's vault list; refused while a window is open.
          for (const folderPath of [vaultPath, controlVaultPath]) {
            if (isListed(folderPath)) {
              ipcRenderer.sendSync('vault-remove', folderPath);
            }
          }
          try {
            fs.rmSync(parentFolder, { force: true, recursive: true });
          } catch {
            // A just-closed window may still hold the folder; the opener's own cleanup removes it a day later.
          }
        }
      }
    });

    expect(result.openResults).toEqual([true, true]);
    expect(result.registrationResults).toEqual(['Registered', 'AlreadyRegistered']);
    expect(result.isListedWhileOpen).toBe(true);
    expect(result.isListedAfterClose).toBe(false);
    // The premise: Obsidian itself keeps a closed vault in the list. Goes red if Obsidian ever forgets it on its own.
    expect(result.isControlListedAfterClose).toBe(true);
  });
});
