/**
 * @file
 *
 * This module provides utility functions for working with the Obsidian Vault.
 */

import type { RetryOptions } from '@mnaoumov/typescript-lib/async';
import type { ValueProvider } from '@mnaoumov/typescript-lib/value-provider';
import type {
  App,
  ListedFiles
} from 'obsidian';

import { abortSignalAny } from '@mnaoumov/typescript-lib/abort-controller';
import { noopAsync } from '@mnaoumov/typescript-lib/function';
import {
  basename,
  dirname,
  extname,
  join
} from '@mnaoumov/typescript-lib/path';
import { assertNever } from '@mnaoumov/typescript-lib/type-guards';
import { resolveValue } from '@mnaoumov/typescript-lib/value-provider';
import {
  getDataAdapterEx,
  parentFolderPath,
  ViewType
} from '@obsidian-typings/obsidian-public-latest/implementations';
import {
  MarkdownView,
  TAbstractFile,
  TFile,
  TFolder
} from 'obsidian';

import type { PluginNoticeComponent } from './components/plugin-notice-component.ts';
import type {
  PathOrAbstractFile,
  PathOrFile,
  PathOrFolder
} from './file-system.ts';
import type { ResourceLockComponent } from './resource-lock.ts';

import { retryWithTimeoutNotice } from './async-with-notice.ts';
import { getObsidianLibDebugger } from './debug.ts';
import {
  isFileSystemTimeoutError,
  retryOnFileSystemTimeout
} from './file-system-timeout.ts';
import {
  asFile,
  asFolder,
  FileSystemType,
  getAbstractFile,
  getAbstractFileOrNull,
  getFile,
  getFileOrNull,
  getFileSystemType,
  getFolder,
  getFolderOrNull,
  getPath,
  isFile,
  isMarkdownFile,
  isNote
} from './file-system.ts';
import { t } from './i18n/i18n.ts';

/**
 * The result of {@link createFolderSafe}.
 */
export enum CreateFolderSafeResult {
  /**
   * The folder was created.
   */
  Created = 'created',

  /**
   * The folder was not created because it already exists.
   */
  NotCreated = 'not-created'
}

/**
 * A behavior for handling empty folders during cleanup.
 */
export enum EmptyFolderBehavior {
  /**
   * Delete the empty folder.
   */
  Delete = 'Delete',

  /**
   * Delete the empty folder and all its empty parents.
   */
  DeleteWithEmptyParents = 'DeleteWithEmptyParents',

  /**
   * Keep the empty folder.
   */
  Keep = 'Keep'
}

/**
 * The result of {@link invokeFileActionSafe}.
 */
export enum InvokeFileActionSafeResult {
  Invoked = 'invoked',
  NotInvoked = 'not-invoked'
}

/**
 * Parameters for {@link cleanupEmptyFolders}.
 */
export interface CleanupEmptyFoldersParams {
  /**
   * The application instance.
   */
  readonly app: App;

  /**
   * The behavior determining how empty folders are cleaned up.
   */
  readonly emptyFolderBehavior: EmptyFolderBehavior;

  /**
   * The paths of the folders to clean up when empty.
   */
  readonly folderPaths: string[];
}

/**
 * Arguments for {@link process}.
 */
export interface ContentArguments {
  /**
   * The current content of the file.
   */
  readonly content: string;
}

/**
 * Parameters for {@link copySafe}.
 */
export interface CopySafeParams {
  /**
   * The application instance.
   */
  readonly app: App;

  /**
   * The new path to copy the file or folder to.
   */
  readonly newPath: string;

  /**
   * The old path, file or folder to copy. A folder is copied with its whole subtree.
   */
  readonly oldPathOrFile: PathOrAbstractFile;
}

/**
 * Parameters for {@link getAbstractFilePathSafe}.
 */
export interface GetAbstractFilePathSafeParams {
  /**
   * The application instance.
   */
  readonly app: App;

  /**
   * The path of the file or folder to get a safe path for.
   */
  readonly path: string;

  /**
   * The type of the file system object.
   */
  readonly type: FileSystemType;
}

/**
 * Parameters for {@link getOrCreateAbstractFileSafe}.
 */
export interface GetOrCreateAbstractFileSafeParams {
  /**
   * The application instance.
   */
  readonly app: App;

  /**
   * The path of the abstract file to get or create.
   */
  readonly path: string;

  /**
   * The type of the abstract file to get or create.
   */
  readonly type: FileSystemType;
}

/**
 * Parameters for {@link getSafeRenamePath}.
 */
export interface GetSafeRenamePathParams {
  /**
   * The application instance.
   */
  readonly app: App;

  /**
   * The new path to rename the abstract file to.
   */
  readonly newPath: string;

  /**
   * The old path or abstract file to rename.
   */
  readonly oldPathOrAbstractFile: PathOrAbstractFile;
}

/**
 * Parameters for {@link invokeWithFileSystemLock}.
 */
export interface InvokeWithFileSystemLockParams {
  /**
   * The function to execute.
   *
   * @param content - The content of the file.
   */
  readonly $function: (content: string) => void;

  /**
   * The application instance.
   */
  readonly app: App;

  /**
   * The path or file to execute the function with the file system lock of.
   */
  readonly pathOrFile: PathOrFile;
}

/**
 * Parameters for {@link isChildOrSelf}.
 */
export interface IsChildOrSelfParams {
  /**
   * The application instance.
   */
  readonly app: App;

  /**
   * The path or file to check whether it is a child or self.
   */
  readonly childPathOrFile: PathOrAbstractFile;

  /**
   * The path or file to check whether it is a parent or self.
   */
  readonly parentPathOrFile: PathOrAbstractFile;
}

/**
 * Parameters for {@link isChild}.
 */
export interface IsChildParams {
  /**
   * The application instance.
   */
  readonly app: App;

  /**
   * The path or file to check whether it is a child.
   */
  readonly childPathOrFile: PathOrAbstractFile;

  /**
   * The path or file to check whether it is a parent.
   */
  readonly parentPathOrFile: PathOrAbstractFile;
}

/**
 * Options for {@link process}.
 */
export interface ProcessOptions extends RetryOptions {
  /**
   * Plugin notice component used to show the timeout notice. When `null`, no timeout notice is shown
   * regardless of {@link ProcessOptions.shouldShowTimeoutNotice}; the timeout is only logged.
   */
  readonly pluginNoticeComponent: null | PluginNoticeComponent;

  /**
   * An resource-lock component used to lock the file's editor read-only for the duration of
   * processing. The lock is reference-counted, so it composes with any outer operation-level lock
   * on the same note.
   */
  readonly resourceLockComponent: null | ResourceLockComponent;

  /**
   * Whether to fail if the file is missing or deleted.
   *
   * @default `true`
   */
  readonly shouldFailOnMissingFile?: boolean;

  /**
   * Whether to show a timeout notice.
   *
   * @default `true`
   */
  readonly shouldShowTimeoutNotice?: boolean;
}

/**
 * Parameters for {@link process}.
 */
export interface ProcessParams extends ProcessOptions {
  /**
   * The application instance, typically used for accessing the vault.
   */
  readonly app: App;

  /**
   * A value provider that returns the new content based on the old content of the file.
   * It can be a string or a function that takes the old content as an argument and returns the new content.
   *
   * A function has three outcomes:
   *
   * - `null` — the new content cannot be produced YET; the process is retried.
   * - the old content, returned unchanged — there is nothing to write; the process completes without
   *   touching the file. Use this for a refusal that is permanent, as returning `null` for one retries
   *   forever and holds the operation open.
   * - any other string — the content to write.
   */
  readonly newContentProvider: ValueProvider<null | string, ContentArguments>;

  /**
   * The path or file to be processed. It can be a string representing the path or a file object.
   */
  readonly pathOrFile: PathOrFile;
}

/**
 * Options for {@link readSafe}.
 */
export interface ReadSafeOptions {
  /**
   * Stops the retries made while the vault is too busy to answer.
   */
  readonly abortSignal?: AbortSignal;
}

/**
 * Parameters for {@link renameSafe}.
 */
export interface RenameSafeParams {
  /**
   * The application instance.
   */
  readonly app: App;

  /**
   * The new path to rename the file to.
   */
  readonly newPath: string;

  /**
   * The old path or abstract file to rename.
   */
  readonly oldPathOrAbstractFile: PathOrAbstractFile;
}

interface CopyFolderSafeParams {
  /**
   * The application instance.
   */
  readonly app: App;

  /**
   * The folder to copy.
   */
  readonly folder: TFolder;

  /**
   * The new path to copy the folder to.
   */
  readonly newPath: string;
}

interface InvokeFileActionSafeParams {
  /**
   * The application instance.
   */
  readonly app: App;

  /**
   * The action to perform on the file.
   *
   * @param file - The file to perform the action on.
   * @returns A {@link Promise} that resolves when the action is complete.
   */
  readonly fileAction: (file: TFile) => Promise<void>;

  /**
   * The path or file to perform the action on.
   */
  readonly pathOrFile: PathOrFile;
}

/**
 * Cleans up empty folders according to the given {@link EmptyFolderBehavior}.
 *
 * @param params - The parameters for cleaning up empty folders.
 * @returns A {@link Promise} that resolves when the cleanup is complete.
 */
export async function cleanupEmptyFolders(params: CleanupEmptyFoldersParams): Promise<void> {
  const {
    app,
    emptyFolderBehavior,
    folderPaths
  } = params;
  for (const folderPath of folderPaths) {
    switch (emptyFolderBehavior) {
      case EmptyFolderBehavior.Delete: {
        await deleteEmptyFolder(app, folderPath);
        break;
      }
      case EmptyFolderBehavior.DeleteWithEmptyParents: {
        await deleteEmptyFolderHierarchy(app, folderPath);
        break;
      }
      case EmptyFolderBehavior.Keep: {
        break;
      }
      default: {
        assertNever(emptyFolderBehavior);
      }
    }
  }
}

/**
 * Copies a file or folder safely in the vault. A folder is copied with its whole subtree, empty
 * subfolders included.
 *
 * @param params - The parameters for copying the file or folder.
 * @returns A {@link Promise} that resolves to the new path of the copy.
 * @throws Error if the destination resolves inside the source folder.
 */
export async function copySafe(params: CopySafeParams): Promise<string> {
  const {
    app,
    newPath,
    oldPathOrFile
  } = params;
  const abstractFile = getAbstractFile({ app, pathOrFile: oldPathOrFile });

  if (abstractFile.path === newPath) {
    return newPath;
  }

  if (!isFile(abstractFile)) {
    return await copyFolderSafe({ app, folder: asFolder(abstractFile), newPath });
  }

  const newFolderPath = parentFolderPath(newPath);
  await createFolderSafe(app, newFolderPath);

  const newAvailablePath = getAvailablePath(app, newPath);

  try {
    await app.vault.copy(abstractFile, newAvailablePath);
  } catch (error) {
    if (!await app.vault.exists(newAvailablePath)) {
      throw error;
    }
  }

  return newAvailablePath;
}

/**
 * Creates a folder safely in the specified path.
 *
 * @param app - The application instance.
 * @param path - The path of the folder to create.
 * @returns A {@link Promise} that resolves to {@link CreateFolderSafeResult.Created} if the folder was
 * created, or {@link CreateFolderSafeResult.NotCreated} if it already existed.
 * @throws If an error occurs while creating the folder and it still doesn't exist.
 */
export async function createFolderSafe(app: App, path: string): Promise<CreateFolderSafeResult> {
  if (await app.vault.adapter.exists(path)) {
    return CreateFolderSafeResult.NotCreated;
  }

  try {
    await app.vault.createFolder(path);
    return CreateFolderSafeResult.Created;
  } catch (error) {
    if (!await app.vault.exists(path)) {
      throw error;
    }
    return CreateFolderSafeResult.Created;
  }
}

/**
 * Creates a temporary file in the vault with parent folders if needed.
 *
 * @param app - The application instance.
 * @param path - The path of the file to create.
 * @returns A {@link Promise} that resolves to a function that can be called to delete the temporary file and all its created parents.
 */
export async function createTemporaryFile(app: App, path: string): Promise<() => Promise<void>> {
  let file = getFileOrNull({ app, pathOrFile: path });
  if (file) {
    return noopAsync;
  }

  const folderCleanup = await createTemporaryFolder(app, parentFolderPath(path));

  try {
    await app.vault.create(path, '');
  } catch (error) {
    if (!await app.vault.exists(path)) {
      throw error;
    }
  }

  return async () => {
    file = getFile({ app, pathOrFile: path });
    if (!file.deleted) {
      await trashSafe(app, file);
    }
    await folderCleanup();
  };
}

/**
 * Creates a temporary folder in the vault with parent folders if needed.
 *
 * @param app - The application instance.
 * @param path - The path of the folder to create.
 * @returns A {@link Promise} that resolves to a function that can be called to delete the temporary folder and all its created parents.
 */
export async function createTemporaryFolder(app: App, path: string): Promise<() => Promise<void>> {
  let folder = getFolderOrNull({ app, pathOrFolder: path });
  if (folder) {
    return noopAsync;
  }

  const folderPath = parentFolderPath(path);
  await createTemporaryFolder(app, folderPath);

  const folderCleanup = await createTemporaryFolder(app, parentFolderPath(path));

  await createFolderSafe(app, path);

  return async () => {
    folder = getFolder({ app, pathOrFolder: path });
    if (!folder.deleted) {
      await trashSafe(app, folder);
    }
    await folderCleanup();
  };
}

/**
 * Deletes an empty folder.
 *
 * A folder the vault index still holds but the disk has already lost is not empty: it is nothing to delete, so it
 * is left alone rather than removed as a missing path.
 *
 * The folder is removed outright rather than sent to the trash: an empty folder holds nothing to recover.
 *
 * @param app - The application instance.
 * @param pathOrFolder - The folder to delete.
 * @returns A {@link Promise} that resolves when the folder is deleted.
 */
export async function deleteEmptyFolder(app: App, pathOrFolder: null | PathOrFolder): Promise<void> {
  const folder = getFolderOrNull({ app, pathOrFolder });
  if (!folder || !await isExistingEmptyFolder(app, folder)) {
    return;
  }
  /*
   * An empty folder holds nothing to recover, so it is removed, not trashed: on Windows the system trash costs
   * about 0.1 s per item through a synchronous IPC call, which was most of a 1,000-note move.
   * The removal is forced because Obsidian 1.15.0's desktop adapter hands `force` to `fs.rm` as `recursive`,
   * which refuses every folder, even an empty one, with `ERR_FS_EISDIR` when it is `false`.
   * The emptiness was just proven against the adapter, and the mobile adapter removes recursively regardless.
   */
  // eslint-disable-next-line obsidianmd/prefer-file-manager-trash-file -- An empty folder holds nothing the user's Deleted files setting could recover, and the trash costs about 0.1 s per folder.
  await app.vault.delete(folder, true);
}

/**
 * Removes empty folder hierarchy starting from the given folder.
 *
 * The walk stops at the first folder that is not empty or no longer exists on disk.
 *
 * @param app - The application instance.
 * @param pathOrFolder - The folder to start removing empty hierarchy from.
 * @returns A {@link Promise} that resolves when the empty hierarchy is deleted.
 */
export async function deleteEmptyFolderHierarchy(app: App, pathOrFolder: null | PathOrFolder): Promise<void> {
  let folder = getFolderOrNull({ app, pathOrFolder });

  while (folder) {
    if (!await isExistingEmptyFolder(app, folder)) {
      return;
    }
    const parent = folder.parent;
    await deleteEmptyFolder(app, folder);
    folder = parent;
  }
}

/**
 * Gets a safe path for a file or folder.
 *
 * @param params - The parameters for getting a safe path.
 * @returns The safe path for the file or folder.
 */
export function getAbstractFilePathSafe(params: GetAbstractFilePathSafeParams): string {
  const {
    app,
    path,
    type
  } = params;
  const abstractFile = getAbstractFileOrNull({ app, pathOrFile: path });

  return abstractFile && getFileSystemType(abstractFile) === type ? path : getAvailablePath(app, path);
}

/**
 * Gets an available path for a file in the vault.
 *
 * @param app - The application instance.
 * @param path - The path of the file to get an available path for.
 * @returns The available path for the file.
 */
export function getAvailablePath(app: App, path: string): string {
  const extension = extname(path);
  return app.vault.getAvailablePath(join(dirname(path), basename(path, extension)), extension.slice(1));
}

/**
 * Gets a safe file path for a file or folder.
 *
 * @param app - The application instance.
 * @param path - The path of the file or folder to get a safe path for.
 * @returns The safe path for the file or folder.
 */
export function getFilePathSafe(app: App, path: string): string {
  return getAbstractFilePathSafe({ app, path, type: FileSystemType.File });
}

/**
 * Gets a safe folder path for a file or folder.
 *
 * @param app - The application instance.
 * @param path - The path of the file or folder to get a safe path for.
 * @returns The safe path for the file or folder.
 */
export function getFolderPathSafe(app: App, path: string): string {
  return getAbstractFilePathSafe({ app, path, type: FileSystemType.Folder });
}

/**
 * Retrieves an array of Markdown files from the app's vault and sorts them alphabetically by their file path.
 *
 * @param app - The Obsidian app instance.
 * @returns An array of Markdown files sorted by file path.
 */
export function getMarkdownFilesSorted(app: App): TFile[] {
  return app.vault.getMarkdownFiles().sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Retrieves an array of all note files from the app's vault and sorts them alphabetically by their file path.
 *
 * @param app - The Obsidian app instance.
 * @returns An array of all note files in the vault sorted by file path.
 */
export function getNoteFilesSorted(app: App): TFile[] {
  return app.vault.getAllLoadedFiles().filter((file): file is TFile => isFile(file) && isNote(file)).sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Gets or creates an abstract file safely in the specified path.
 *
 * If the file already exists, it will be returned.
 * If the file does not exist, it will be created and returned.
 *
 * @param params - The parameters for getting or creating the abstract file.
 * @returns A {@link Promise} that resolves to the abstract file.
 */
export async function getOrCreateAbstractFileSafe(params: GetOrCreateAbstractFileSafeParams): Promise<TAbstractFile> {
  const {
    app,
    type
  } = params;
  let { path } = params;
  path = getAbstractFilePathSafe({ app, path, type });
  const abstractFile = getAbstractFileOrNull({ app, pathOrFile: path });
  if (abstractFile) {
    return abstractFile;
  }

  switch (type) {
    case FileSystemType.File: {
      // `vault.create` does not create missing parent folders; the adapter refuses the write.
      await createFolderSafe(app, parentFolderPath(path));
      return await app.vault.create(path, '');
    }
    case FileSystemType.Folder: {
      return await app.vault.createFolder(path);
    }
    default: {
      assertNever(type);
    }
  }
}

/**
 * Gets or creates a file safely in the specified path.
 *
 * If the file already exists, it will be returned.
 * If the file does not exist, it will be created and returned.
 *
 * @param app - The application instance.
 * @param path - The path of the file to get or create.
 * @returns A {@link Promise} that resolves to the file.
 */
export async function getOrCreateFileSafe(app: App, path: string): Promise<TFile> {
  return asFile(await getOrCreateAbstractFileSafe({ app, path, type: FileSystemType.File }));
}

/**
 * Gets or creates a folder safely in the specified path.
 *
 * If the folder already exists, it will be returned.
 * If the folder does not exist, it will be created and returned.
 *
 * @param app - The application instance.
 * @param path - The path of the folder to get or create.
 * @returns A {@link Promise} that resolves to the folder.
 */
export async function getOrCreateFolderSafe(app: App, path: string): Promise<TFolder> {
  return asFolder(await getOrCreateAbstractFileSafe({ app, path, type: FileSystemType.Folder }));
}

/**
 * Gets a safe rename path for a file.
 *
 * A new path that differs from the old one only in letter case is kept, unless another file is there already, which only
 * an adapter that tells letter case apart can hold.
 *
 * @param params - The parameters for getting a safe rename path.
 * @returns The safe rename path for the abstract file.
 */
export function getSafeRenamePath(params: GetSafeRenamePathParams): string {
  const { app, oldPathOrAbstractFile } = params;
  let { newPath } = params;
  const oldPath = getPath(app, oldPathOrAbstractFile);
  const { insensitive: isInsensitive } = getDataAdapterEx(app);

  if (isInsensitive) {
    let folderPath = dirname(newPath);
    let nonExistingPath = basename(newPath);
    let folder: null | TFolder;
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- There is no elegant way to perform infinite loops.
    while (true) {
      folder = getFolderOrNull({ app, isCaseInsensitive: true, pathOrFolder: folderPath });
      if (folder) {
        break;
      }
      nonExistingPath = join(basename(folderPath), nonExistingPath);
      folderPath = dirname(folderPath);
    }
    newPath = join(folder.getParentPrefix(), nonExistingPath);
  }

  if (oldPath.toLowerCase() === newPath.toLowerCase()) {
    // `Vault.getAvailablePath` ignores letter case on every adapter, so it would take the file itself for a conflict.
    const isTakenByAnotherFile = !isInsensitive && newPath !== oldPath && getAbstractFileOrNull({ app, pathOrFile: newPath }) !== null;
    if (!isTakenByAnotherFile) {
      return newPath;
    }
  }

  return getAvailablePath(app, newPath);
}

/**
 * Invokes a function with the file system lock.
 *
 * @param params - The parameters for invoking the function with the file system lock.
 * @returns A {@link Promise} that resolves when the function is invoked.
 */
export async function invokeWithFileSystemLock(params: InvokeWithFileSystemLockParams): Promise<void> {
  const {
    $function,
    app,
    pathOrFile
  } = params;
  const file = getFile({ app, pathOrFile });
  await app.vault.process(file, (content) => {
    $function(content);
    return content;
  });
}

/**
 * Checks if a path or file is a child of another path or file.
 *
 * @param params - The parameters for checking whether the child path or file is a child of the parent path or file.
 * @returns A boolean indicating whether the child path or file is a child of the parent path or file.
 */
export function isChild(params: IsChildParams): boolean {
  const {
    app,
    childPathOrFile,
    parentPathOrFile
  } = params;
  const childPath = getPath(app, childPathOrFile);
  const parentPath = getPath(app, parentPathOrFile);

  return childPath !== parentPath && (parentPath === '/' || childPath.startsWith(`${parentPath}/`));
}

/**
 * Checks if a path or file is a child or self of another path or file.
 *
 * @param params - The parameters for checking whether the child path or file is a child or self of the parent path or file.
 * @returns A boolean indicating whether the child path or file is a child or self of the parent path or file.
 */
export function isChildOrSelf(params: IsChildOrSelfParams): boolean {
  const {
    app,
    childPathOrFile,
    parentPathOrFile
  } = params;
  const childPath = getPath(app, childPathOrFile);
  const parentPath = getPath(app, parentPathOrFile);
  return childPath === parentPath || isChild({ app, childPathOrFile, parentPathOrFile });
}

/**
 * Checks if a folder is empty.
 *
 * @param app - The application instance.
 * @param pathOrFolder - The path or folder to check.
 * @returns A {@link Promise} that resolves to a boolean indicating whether the folder is empty.
 */
export async function isEmptyFolder(app: App, pathOrFolder: PathOrFolder): Promise<boolean> {
  const listedFiles = await listSafe(app, getPath(app, pathOrFolder));
  return listedFiles.files.length === 0 && listedFiles.folders.length === 0;
}

/**
 * Checks whether the disk proves that nothing is at the path.
 *
 * `Vault.exists` cannot answer this: it reads every failure, a denied file included, as a missing file.
 *
 * @param app - The Obsidian application instance.
 * @param pathOrFile - The path or abstract file to look for.
 * @returns A {@link Promise} that resolves to `true` when the path is proven missing, and to `false` when something is
 * there or the disk refused to say.
 */
export async function isMissingOnDisk(app: App, pathOrFile: PathOrAbstractFile): Promise<boolean> {
  const path = getPath(app, pathOrFile);

  try {
    const stat = await retryOnFileSystemTimeout({
      operationFunction: () => app.vault.adapter.stat(path),
      operationName: `Check '${path}'`
    });
    return stat === null;
  } catch (error) {
    if (isFileSystemTimeoutError(error)) {
      throw error;
    }
    return false;
  }
}

/**
 * Safely lists the files and folders at the specified path in the vault.
 *
 * @param app - The Obsidian application instance.
 * @param pathOrFolder - The path or folder to list.
 * @returns A {@link Promise} that resolves to a {@link ListedFiles} object containing the listed files and folders.
 */
export async function listSafe(app: App, pathOrFolder: PathOrFolder): Promise<ListedFiles> {
  const path = getPath(app, pathOrFolder);
  const EMPTY = { files: [], folders: [] };

  return await retryOnFileSystemTimeout({
    operationFunction: async () => {
      const pathStats = await app.vault.adapter.stat(path);
      if (pathStats?.type !== 'folder') {
        return EMPTY;
      }

      try {
        return await app.vault.adapter.list(path);
      } catch (error) {
        if (await app.vault.exists(path)) {
          throw error;
        }
        return EMPTY;
      }
    },
    operationName: `List '${path}'`
  });
}

/**
 * Processes a file with retry logic, updating its content based on a provided value or function.
 *
 * @param params - The parameters for processing the file.
 *
 * @returns A {@link Promise} that resolves once the process is complete.
 *
 * @throws Will throw an error if the process fails after the specified number of retries or timeout.
 */
export async function process(params: ProcessParams): Promise<void> {
  const {
    app,
    newContentProvider,
    pathOrFile,
    pluginNoticeComponent,
    resourceLockComponent
  } = params;
  const DEFAULT_RETRY_OPTIONS = {
    shouldFailOnMissingFile: true,
    shouldShowTimeoutNotice: true,
    // eslint-disable-next-line no-magic-numbers -- Default value.
    timeoutInMilliseconds: 500
  };
  const fullOptions = { ...DEFAULT_RETRY_OPTIONS, ...params };
  const abortController = new AbortController();
  fullOptions.abortSignal = abortSignalAny(fullOptions.abortSignal, abortController.signal);
  const path = getPath(app, pathOrFile);

  // Reference-counted lock; composes with any outer lock. Released at function scope exit.
  using _lock = resourceLockComponent?.lockForPath({ operationName: 'Process note', pathOrFile });

  await retryWithTimeoutNotice({
    async operationFunction(abortSignal) {
      abortSignal.throwIfAborted();

      const oldContent = await readSafe(app, pathOrFile, { abortSignal });
      abortSignal.throwIfAborted();

      if (oldContent === null) {
        return shouldTreatMissingFileAsSuccess();
      }

      const newContent = await resolveValue(newContentProvider, { abortSignal, content: oldContent });
      abortSignal.throwIfAborted();

      if (newContent === null) {
        return false;
      }

      // The provider handed back exactly what it was given: there is nothing to write, and the operation
      // is complete. Distinct from `null`, which asks for a retry — a provider whose refusal to rewrite is
      // permanent (see `applyCanvasChanges`) would otherwise spin forever and hold the shared operation
      // queue open behind it.
      if (newContent === oldContent) {
        return true;
      }

      let isSuccess = true;
      const result = await retryOnFileSystemTimeout({
        abortSignal,
        operationFunction: async () =>
          invokeFileActionSafe({
            app,
            async fileAction(file) {
              abortSignal.throwIfAborted();
              await app.vault.process(file, (content) => {
                abortSignal.throwIfAborted();
                if (content !== oldContent) {
                  getObsidianLibDebugger('Vault:process')('Content has changed since it was read. Retrying...', {
                    actualContent: content,
                    expectedContent: oldContent,
                    path: file.path
                  });
                  isSuccess = false;
                  return content;
                }

                return newContent;
              });

              abortSignal.throwIfAborted();
            },
            pathOrFile
          }),
        operationName: `Write '${path}'`
      });

      return (result === InvokeFileActionSafeResult.NotInvoked && shouldTreatMissingFileAsSuccess()) || isSuccess;

      function shouldTreatMissingFileAsSuccess(): boolean {
        if (fullOptions.shouldFailOnMissingFile) {
          throw new Error(`File '${path}' not found`);
        }
        return true;
      }
    },
    operationName: t(($) => $.obsidianLib.vault.processFile, { filePath: path }),
    pluginNoticeComponent,
    retryOptions: fullOptions,
    shouldShowTimeoutNotice: fullOptions.shouldShowTimeoutNotice
  });
}

/**
 * Reads the content of a file safely from the vault.
 *
 * It covers the case when the file was removed during the reading, and retries while the vault is too busy to answer
 * (see `retryOnFileSystemTimeout` in `@mnaoumov/obsidian-lib/file-system-timeout`).
 *
 * This is NOT a pure read: it calls {@link saveNote} first, which saves any open editor view of the
 * note that has unsaved changes, so the content it returns is what the user sees. Do not call it from
 * an automatic trigger that only decides whether to act. See `getCacheSafe` in
 * `@mnaoumov/obsidian-lib/metadata-cache` for why.
 *
 * @param app - The application instance.
 * @param pathOrFile - The path or file to read.
 * @param options - The options.
 * @returns A {@link Promise} that resolves to the content of the file or `null` if the file is missing or deleted.
 */
export async function readSafe(app: App, pathOrFile: PathOrFile, options: ReadSafeOptions = {}): Promise<null | string> {
  let content: null | string = null;
  await retryOnFileSystemTimeout({
    ...options,
    operationFunction: async () =>
      invokeFileActionSafe({
        app,
        async fileAction(file) {
          await saveNote(app, file);
          content = await app.vault.read(file);
        },
        pathOrFile
      }),
    operationName: `Read '${getPath(app, pathOrFile)}'`
  });
  return content;
}

/**
 * Renames a file safely in the vault.
 * If the new path already exists, the file will be renamed to an available path.
 *
 * @param params - The parameters for renaming the file.
 * @returns A {@link Promise} that resolves to the new path of the file.
 */
export async function renameSafe(params: RenameSafeParams): Promise<string> {
  const {
    app,
    newPath,
    oldPathOrAbstractFile
  } = params;
  const oldAbstractFile = getAbstractFile({ app, pathOrFile: oldPathOrAbstractFile });

  const newAvailablePath = getSafeRenamePath({ app, newPath, oldPathOrAbstractFile });

  if (oldAbstractFile.path === newAvailablePath) {
    return newAvailablePath;
  }

  if (getDataAdapterEx(app).insensitive && oldAbstractFile.path.toLowerCase() === newAvailablePath.toLowerCase()) {
    // Both paths name one file, so its folder exists. The check below would also find the file at both of them.
    await app.fileManager.renameFile(oldAbstractFile, newAvailablePath);
    return newAvailablePath;
  }

  const newFolderPath = parentFolderPath(newAvailablePath);
  await createFolderSafe(app, newFolderPath);

  try {
    await app.fileManager.renameFile(oldAbstractFile, newAvailablePath);
  } catch (error) {
    if (!await app.vault.exists(newAvailablePath) || await app.vault.exists(oldAbstractFile.path)) {
      throw error;
    }
  }

  return newAvailablePath;
}

/**
 * Saves the specified note in the Obsidian app.
 *
 * Calls `view.save()` on every open markdown view of the note that has unsaved changes. This is a
 * write, and several helpers whose names read as reads call it: {@link readSafe}, and `getCacheSafe`,
 * `getFrontmatterSafe` and `getBacklinksForFileSafe` in `@mnaoumov/obsidian-lib/metadata-cache`.
 *
 * @param app - The Obsidian app instance.
 * @param pathOrFile - The note to be saved.
 * @returns A {@link Promise} that resolves when the note is saved.
 */
export async function saveNote(app: App, pathOrFile: PathOrFile): Promise<void> {
  if (!isMarkdownFile(pathOrFile)) {
    return;
  }

  const path = getPath(app, pathOrFile);

  for (const leaf of app.workspace.getLeavesOfType(ViewType.Markdown)) {
    if (leaf.view instanceof MarkdownView && leaf.view.file?.path === path && leaf.view.dirty) {
      await leaf.view.save();
    }
  }
}

/**
 * Trashes an abstract file safely from the vault.
 *
 * Obsidian does not throw when the move to the system trash fails: it shows a notice and leaves the file in place.
 * A caller that acts on the file being gone checks the answer.
 *
 * @param app - The Obsidian application instance.
 * @param pathOrFile - The path or abstract file to trash.
 * @returns A {@link Promise} that resolves to `true` when the file is gone, including when there was nothing to trash,
 * and to `false` when it is still there.
 */
// eslint-disable-next-line unicorn/consistent-boolean-name -- The published name says what the function does; its answer is a result, not a predicate.
export async function trashSafe(app: App, pathOrFile: PathOrAbstractFile): Promise<boolean> {
  const file = getAbstractFileOrNull({ app, pathOrFile });
  if (!file) {
    return true;
  }

  // Kept, because a rename that lands while the file is being trashed changes `file.path`.
  const path = file.path;

  try {
    // Obsidian before 1.16.0 resolves to `undefined`, so only `true` is taken as proof.
    const answer: unknown = await app.fileManager.trashFile(file);
    if (answer === true || await isMissingOnDisk(app, path)) {
      return true;
    }
  } catch (error) {
    if (!await isMissingOnDisk(app, path)) {
      throw error;
    }

    getObsidianLibDebugger('Vault:trashSafe')(`An error occurred while trashing ${path}, but the file no longer exists.`, { error, path });
    return true;
  }

  getObsidianLibDebugger('Vault:trashSafe')(`Obsidian could not trash ${path}, so it is still there.`, { path });
  return false;
}

async function copyFolderSafe(params: CopyFolderSafeParams): Promise<string> {
  const {
    app,
    folder,
    newPath
  } = params;
  const newAvailablePath = getAvailablePath(app, newPath);

  // Copying a folder into its own subtree makes the walk below grow the source tree as it reads it.
  // Refusing is the only faithful answer: there is no finite copy to make.
  if (isChildOrSelf({ app, childPathOrFile: newAvailablePath, parentPathOrFile: folder })) {
    throw new Error(`Cannot copy folder '${folder.path}' into its own subtree '${newAvailablePath}'`);
  }

  // Creating the destination first is what preserves an EMPTY source subfolder.
  // A files-only walk would silently drop it.
  await createFolderSafe(app, newAvailablePath);

  for (const child of folder.children) {
    await copySafe({ app, newPath: join(newAvailablePath, child.name), oldPathOrFile: child });
  }

  return newAvailablePath;
}

async function invokeFileActionSafe(params: InvokeFileActionSafeParams): Promise<InvokeFileActionSafeResult> {
  const {
    app,
    fileAction,
    pathOrFile
  } = params;
  const path = getPath(app, pathOrFile);
  let file = getFileOrNull({ app, pathOrFile: path });
  if (!file || file.deleted) {
    return InvokeFileActionSafeResult.NotInvoked;
  }
  try {
    await fileAction(file);
    return InvokeFileActionSafeResult.Invoked;
  } catch (error) {
    file = getFileOrNull({ app, pathOrFile: path });
    // A file moved outside Obsidian is gone from disk before the watcher drops it from the vault, so the vault alone
    // still calls it present and the action's `ENOENT` would escape.
    if (!file || file.deleted || !await app.vault.adapter.exists(path)) {
      return InvokeFileActionSafeResult.NotInvoked;
    }
    throw error;
  }
}

/**
 * Checks if a folder exists on disk and is empty.
 *
 * {@link isEmptyFolder} calls a missing path empty, which is wrong for a caller about to delete it: the vault index
 * can still hold a folder the disk has already lost, because the index drops it later, from the file watcher.
 *
 * @param app - The application instance.
 * @param folder - The folder to check.
 * @returns A {@link Promise} that resolves to `true` when the folder exists on disk and is empty.
 */
async function isExistingEmptyFolder(app: App, folder: TFolder): Promise<boolean> {
  const stats = await app.vault.adapter.stat(folder.path);
  return stats?.type === 'folder' && await isEmptyFolder(app, folder);
}
