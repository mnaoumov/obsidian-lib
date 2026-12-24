/**
 * @file
 *
 * Integration tests for the empty-folder helpers of `vault.ts` against a real Obsidian instance.
 *
 * `deleteEmptyFolder` removes the folder through `vault.delete` instead of the trash. The unit tests can only see
 * which call it makes, so this suite proves that the call really removes the folder on the real adapter, which is
 * where a non-forced `vault.delete` fails: the desktop adapter refuses every folder with `ERR_FS_EISDIR`.
 *
 * `trashSafe` leans on Obsidian answering `false`, without throwing, when the system trash refuses a file.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

interface EmptyFolderResult {
  readonly doesHiddenChildSurvive: boolean;
  readonly doesNonEmptyFolderSurvive: boolean;
  readonly isEmptyFolderGone: boolean;
  readonly isHierarchyGone: boolean;
  readonly trashFileCallCount: number;
}

interface FailedTrashResult {
  readonly deleteIfNotUsedResult: string;
  readonly doesFileSurvive: boolean;
  readonly isTrashed: boolean;
  readonly isTrashedOnceTrashWorks: boolean;
}

describe('trashSafe', () => {
  it('should report a file the system trash refused as still there', async () => {
    const result = await evalInObsidian<Record<string, never>, FailedTrashResult>({
      async callback({ app, lib: { deleteIfNotUsed, trashSafe, useVaultConfig } }) {
        const adapter = app.vault.adapter;
        const path = 'trash-safe-refused.md';
        const vaultConfigOverride = await useVaultConfig({ values: { trashOption: 'system' } });
        const file = await app.vault.create(path, 'KEPT');

        try {
          Object.assign(adapter, { trashSystem: (): Promise<boolean> => Promise.resolve(false) });
          const isTrashed = await trashSafe(app, file);
          const deleteIfNotUsedResult = await deleteIfNotUsed({ app, pathOrFile: file });
          const doesFileSurvive = await adapter.exists(path);

          // Nothing reaches the machine's own trash: the working trash is Obsidian's, inside the test vault.
          Object.assign(adapter, {
            trashSystem: async (trashedPath: string): Promise<boolean> => {
              await adapter.trashLocal(trashedPath);
              return true;
            }
          });

          return {
            deleteIfNotUsedResult,
            doesFileSurvive,
            isTrashed,
            isTrashedOnceTrashWorks: await trashSafe(app, file)
          };
        } finally {
          Reflect.deleteProperty(adapter, 'trashSystem');
          await vaultConfigOverride.restore();
          if (await adapter.exists(path)) {
            await adapter.remove(path);
          }
        }
      }
    });

    expect(result).toEqual({
      deleteIfNotUsedResult: 'not-deleted',
      doesFileSurvive: true,
      isTrashed: false,
      isTrashedOnceTrashWorks: true
    });
  });
});

describe('deleteEmptyFolder', () => {
  it('should remove empty folders without the trash and keep a folder holding a hidden file', async () => {
    const result = await evalInObsidian<Record<string, never>, EmptyFolderResult>({
      async callback({ app, lib: { deleteEmptyFolder, deleteEmptyFolderHierarchy } }) {
        const adapter = app.vault.adapter;
        const rootPath = 'delete-empty-folder-integration';
        const emptyFolderPath = `${rootPath}/empty`;
        const nonEmptyFolderPath = `${rootPath}/hidden-child`;
        const hiddenChildPath = `${nonEmptyFolderPath}/.keep`;
        const hierarchyParentPath = `${rootPath}/parent`;
        const hierarchyChildPath = `${hierarchyParentPath}/child`;

        const checkOriginalTrashFile = app.fileManager.trashFile.bind(app.fileManager);
        let trashFileCallCount = 0;
        // Obsidian-typings declares several trashFile overloads, which no single arrow function can be assigned to.
        Object.assign(app.fileManager, {
          trashFile: async (file: Parameters<typeof checkOriginalTrashFile>[0]): ReturnType<typeof checkOriginalTrashFile> => {
            trashFileCallCount++;
            return await checkOriginalTrashFile(file);
          }
        });

        await app.vault.createFolder(rootPath);
        await app.vault.createFolder(emptyFolderPath);
        await app.vault.createFolder(nonEmptyFolderPath);
        await adapter.write(hiddenChildPath, 'HIDDEN');
        await app.vault.createFolder(hierarchyParentPath);
        await app.vault.createFolder(hierarchyChildPath);

        try {
          await deleteEmptyFolder(app, emptyFolderPath);
          await deleteEmptyFolder(app, nonEmptyFolderPath);
          // The hierarchy walk stops at the root, which still holds the folder with the hidden file.
          await deleteEmptyFolderHierarchy(app, hierarchyChildPath);

          return {
            doesHiddenChildSurvive: await adapter.exists(hiddenChildPath),
            doesNonEmptyFolderSurvive: await adapter.exists(nonEmptyFolderPath),
            isEmptyFolderGone: !await adapter.exists(emptyFolderPath),
            isHierarchyGone: !await adapter.exists(hierarchyParentPath),
            trashFileCallCount
          };
        } finally {
          // Remove the own member rather than assign the original back: an own `trashFile` shadows every later patch of `FileManager.prototype`, in every file sharing this instance.
          Reflect.deleteProperty(app.fileManager, 'trashFile');
          await adapter.rmdir(rootPath, true);
        }
      }
    });

    expect(result.isEmptyFolderGone).toBe(true);
    expect(result.isHierarchyGone).toBe(true);
    expect(result.doesNonEmptyFolderSurvive).toBe(true);
    expect(result.doesHiddenChildSurvive).toBe(true);
    expect(result.trashFileCallCount).toBe(0);
  });
});
