/**
 * @file
 *
 * Integration tests for the rename/delete handler.
 * Runs against a live Obsidian instance via CLI transport.
 *
 * These tests verify vault file operations (rename, delete) that are
 * foundational to the rename-delete-handler module.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import type { TAbstractFile } from 'obsidian';

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { RenameDeleteHandlerSettings } from './rename-delete-handler-component.ts';

/**
 * Result of the attachment-move decoupling test.
 */
interface AttachmentMoveResult {
  readonly hasDestinationAttachment: boolean;
  readonly hasSrcAttachment: boolean;
}

/**
 * Result of an attachment-rescue test.
 */
interface AttachmentRescueResult {
  readonly hasNoticeForRescue: boolean;
  readonly hasRescuedAttachment: boolean;
  readonly hasSourceFolder: boolean;
  readonly isOriginalAttachmentGone: boolean;
  readonly survivingNoteResolvedLinkPaths: readonly string[];
}

/**
 * The unofficial part of the data adapter that tells whether it ignores letter case.
 */
interface CaseAwareAdapter {
  readonly insensitive: boolean;
}

/**
 * Input of a case-only folder rename test.
 */
interface CaseOnlyRenameInput {
  readonly isMarkdownLink: boolean;
  readonly [key: string]: unknown;
}

/**
 * Result of a case-only folder rename test.
 */
interface CaseOnlyRenameResult {
  readonly folderNames: readonly string[];
  readonly isOldCaseInFileMap: boolean;
  readonly noteContent: string;
  readonly temporaryPaths: readonly string[];
}

/**
 * Input of a test that moves a note between two folders whose names differ only in letter case.
 */
interface CaseVariantMoveInput {
  readonly hasConflictingAttachment: boolean;
  readonly [key: string]: unknown;
}

/**
 * Result of a test that moves a note between two folders whose names differ only in letter case.
 */
interface CaseVariantMoveResult {
  readonly filePaths: readonly string[];
  readonly noteContent: string;
}

/**
 * The part of the attachment-path resolver parameters the own-attachment-folder test reads.
 */
interface CustomAttachmentPathParams {
  readonly attachmentFileBaseName: string;
  readonly attachmentFileExtension: string;
  readonly notePathOrFile: string | TAbstractFile;
}

/**
 * The deletion primitive a folder-deletion test drives. All three are patched, and `FileManager.trashFile`
 * itself calls down into the other two, so each has to be proven independently.
 */
type DeletionPrimitive = 'trashFile' | 'vaultDelete' | 'vaultTrash';

/**
 * Input of a folder-deletion test.
 */
interface FolderDeletionInput {
  readonly deletionPrimitive: DeletionPrimitive;
  readonly [key: string]: unknown;
}

/**
 * Result of a folder-deletion test.
 */
interface FolderDeletionResult {
  readonly hasAttachmentFolder: boolean;
  readonly hasNoticeForSharedAttachment: boolean;
  readonly hasSharedAttachment: boolean;
  readonly hasSourceFolder: boolean;
  readonly hasSourceNote: boolean;
  readonly hasUnsharedAttachment: boolean;
  readonly trashFileResult: boolean | null;
}

/**
 * Result of a test asserting that Obsidian's own post-rename link update rewrote a link.
 */
interface NativeLinkUpdateResult {
  readonly referencingNoteContent: string;
}

/**
 * Result of the rename test.
 */
interface RenameTestResult {
  readonly hasNewFile: boolean;
  readonly hasOldFile: boolean;
}

/**
 * Input of a titleProperty rename test.
 */
interface TitlePropertyRenameInput {
  readonly [key: string]: unknown;
  readonly titleProperty: string;
}

describe('rename-delete-handler', () => {
  describe('file operations', () => {
    it('should rename a file in the vault', async () => {
      const result = await evalInObsidian<Record<string, never>, RenameTestResult>({
        async callback({ app }) {
          const file = await app.vault.create('rdh-rename-test.md', '# Rename test\n');
          try {
            await app.vault.rename(file, 'rdh-renamed-test.md');
            return {
              hasNewFile: app.vault.getAbstractFileByPath('rdh-renamed-test.md') !== null,
              hasOldFile: app.vault.getAbstractFileByPath('rdh-rename-test.md') !== null
            };
          } finally {
            const f = app.vault.getAbstractFileByPath('rdh-renamed-test.md')
              ?? app.vault.getAbstractFileByPath('rdh-rename-test.md');
            if (f) {
              await app.vault.delete(f);
            }
          }
        }
      });

      expect(result.hasNewFile).toBe(true);
      expect(result.hasOldFile).toBe(false);
    });

    it('should delete a file from the vault', async () => {
      const isFileGone = await evalInObsidian<Record<string, never>, boolean>({
        async callback({ app }) {
          const file = await app.vault.create('rdh-delete-test.md', '# Delete test\n');
          await app.vault.delete(file);
          return app.vault.getAbstractFileByPath('rdh-delete-test.md') === null;
        }
      });

      expect(isFileGone).toBe(true);
    });

    it('should create and delete a folder', async () => {
      const isFolderGone = await evalInObsidian<Record<string, never>, boolean>({
        async callback({ app }) {
          const folder = await app.vault.createFolder('rdh-test-folder');
          await app.vault.delete(folder, true);
          return app.vault.getAbstractFileByPath('rdh-test-folder') === null;
        }
      });

      expect(isFolderGone).toBe(true);
    });
  });

  describe('titleProperty setting', () => {
    it.each([
      {
        expectedLines: ['[[rdh-title-new]]', '[[rdh-title-new]]', '[[rdh-title-new|Custom]]'],
        titleProperty: ''
      },
      {
        expectedLines: ['[[rdh-title-new|My Title]]', '[[rdh-title-new|My Title]]', '[[rdh-title-new|Custom]]'],
        titleProperty: 'title'
      }
    ])('should caption the backlinks of a renamed titled note with titleProperty \'$titleProperty\'', async ({ expectedLines, titleProperty }) => {
      const referencingNoteContent = await evalInObsidian<TitlePropertyRenameInput, string>({
        async callback({ app, lib: { AbortSignalComponent, flushQueue, PluginNoticeComponent, RenameDeleteHandlerComponent, useVaultConfig, waitUntil }, titleProperty: settingTitleProperty }) {
          const ROOT = 'rdh-title-rename';
          const OLD_NOTE = `${ROOT}/rdh-title-old.md`;
          const NEW_NOTE = `${ROOT}/rdh-title-new.md`;
          const REFERENCING_NOTE = `${ROOT}/referencing.md`;
          const WAIT_TIMEOUT_IN_MILLISECONDS = 12_000;

          if (app.vault.getAbstractFileByPath(ROOT)) {
            throw new Error('The titleProperty rename fixture already exists.');
          }
          const vaultConfigOverride = await useVaultConfig({ values: { newLinkFormat: 'shortest', useMarkdownLinks: false } });

          const handlerComponent = new RenameDeleteHandlerComponent({
            abortSignalComponent: new AbortSignalComponent('rdh-title-rename-test'),
            app,
            pluginNoticeComponent: new PluginNoticeComponent({ app, pluginName: 'RDH Title Rename Test' }),
            resourceLockComponent: null,
            settingsBuilder: (): Partial<RenameDeleteHandlerSettings> => ({
              isNote: (path: string): boolean => path.endsWith('.md'),
              shouldHandleRenames: true,
              shouldUpdateFileNameAliases: true,
              titleProperty: settingTitleProperty
            })
          });
          handlerComponent.load();

          try {
            await app.vault.createFolder(ROOT);
            const note = await app.vault.create(OLD_NOTE, '---\ntitle: My Title\n---\n# Body\n');
            const referencingNote = await app.vault.create(
              REFERENCING_NOTE,
              '[[rdh-title-old]]\n[[rdh-title-old|rdh-title-old]]\n[[rdh-title-old|Custom]]\n'
            );
            await waitUntil({
              message: 'the title and the three links indexed by the metadata cache',
              predicate: () =>
                app.metadataCache.getFileCache(note)?.frontmatter?.['title'] === 'My Title'
                && app.metadataCache.resolvedLinks[REFERENCING_NOTE]?.[OLD_NOTE] === 3,
              timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
            });

            await app.fileManager.renameFile(note, NEW_NOTE);
            // The second drain covers renames a first-round operation makes itself.
            await flushQueue();
            await flushQueue();

            return await app.vault.read(referencingNote);
          } finally {
            handlerComponent.unload();
            await vaultConfigOverride.restore();
            const root = app.vault.getAbstractFileByPath(ROOT);
            if (root) {
              await app.vault.delete(root, true);
            }
          }
        },
        input: { titleProperty }
      });

      expect(referencingNoteContent.trimEnd().split('\n')).toEqual(expectedLines);
    });
  });

  describe('attachment move decoupled from update links (issue #154)', () => {
    it('should move the attachment folder when "Move attachments with note" is on but "Update links" is off', async () => {
      const result = await evalInObsidian<Record<string, never>, AttachmentMoveResult>({
        async callback({ app, lib: { AbortSignalComponent, PluginNoticeComponent, RenameDeleteHandlerComponent, useVaultConfig, waitUntil } }) {
          const PLUGIN_ID = 'rdh-decouple-test';
          const SRC_FOLDER = 'rdh-decouple-src';
          const DST_FOLDER = 'rdh-decouple-dst';
          const SRC_NOTE = `${SRC_FOLDER}/note.md`;
          const DST_NOTE = `${DST_FOLDER}/note.md`;
          const SRC_ATTACHMENT = `${SRC_FOLDER}/attachments/img.png`;
          const DST_ATTACHMENT = `${DST_FOLDER}/attachments/img.png`;
          const WAIT_TIMEOUT_IN_MILLISECONDS = 12_000;

          // Core "In subfolder under current folder" mode puts attachments in an `attachments` subfolder next to the note — the only mode in which the issue is observable.
          const vaultConfigOverride = await useVaultConfig({ values: { attachmentFolderPath: './attachments' } });

          const abortSignalComponent = new AbortSignalComponent(PLUGIN_ID);
          const pluginNoticeComponent = new PluginNoticeComponent({ app, pluginName: 'RDH Decouple Test' });
          const handlerComponent = new RenameDeleteHandlerComponent({
            abortSignalComponent,
            app,
            pluginNoticeComponent,
            resourceLockComponent: null,
            // Enable "Move attachments with note" but disable "Update links" — the two independent flags this fix decouples.
            settingsBuilder: (): Partial<RenameDeleteHandlerSettings> => ({
              isNote: (path: string): boolean => path.endsWith('.md'),
              shouldHandleRenames: false,
              shouldRenameAttachmentFolder: true
            })
          });
          handlerComponent.load();

          try {
            await app.vault.createFolder(`${SRC_FOLDER}/attachments`);
            await app.vault.createFolder(DST_FOLDER);
            await app.vault.createBinary(SRC_ATTACHMENT, new ArrayBuffer(8));
            const note = await app.vault.create(SRC_NOTE, `![[${SRC_ATTACHMENT}]]\n`);

            // RenameMap.fill relocates the attachment via the note's links, so wait for the metadata cache to index the embed before moving.
            await waitUntil({
              message: 'note embed indexed by the metadata cache',
              predicate: () => (app.metadataCache.getFileCache(note)?.embeds?.length ?? 0) > 0,
              timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
            });

            await app.fileManager.renameFile(note, DST_NOTE);

            // The handleRename hook schedules the move on the async queue, so poll for the relocated attachment instead of waiting a fixed delay.
            await waitUntil({
              message: 'attachment moved into the destination attachments subfolder',
              predicate: () => app.vault.getAbstractFileByPath(DST_ATTACHMENT) !== null,
              timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
            });

            return {
              hasDestinationAttachment: app.vault.getAbstractFileByPath(DST_ATTACHMENT) !== null,
              hasSrcAttachment: app.vault.getAbstractFileByPath(SRC_ATTACHMENT) !== null
            };
          } finally {
            handlerComponent.unload();
            await vaultConfigOverride.restore();
            for (const folderPath of [SRC_FOLDER, DST_FOLDER]) {
              const folder = app.vault.getAbstractFileByPath(folderPath);
              if (folder) {
                await app.vault.delete(folder, true);
              }
            }
          }
        }
      });

      expect(result.hasDestinationAttachment).toBe(true);
      expect(result.hasSrcAttachment).toBe(false);
    });
  });

  describe('case-only rename', () => {
    it.each([
      { isMarkdown: true, linkKind: 'markdown' },
      { isMarkdown: false, linkKind: 'wikilink' }
    ])('should rewrite $linkKind links straight to the new case of a renamed folder', async ({ isMarkdown }) => {
      const result = await evalInObsidian<CaseOnlyRenameInput, CaseOnlyRenameResult>({
        async callback({ app, isMarkdownLink, lib: { AbortSignalComponent, flushQueue, PluginNoticeComponent, RenameDeleteHandlerComponent, useVaultConfig, waitUntil } }) {
          const PLUGIN_ID = 'rdh-case-rename-test';
          const ROOT = 'rdh-case-rename';
          const OLD_FOLDER = `${ROOT}/!!files/2023 Alpha`;
          const NEW_FOLDER = `${ROOT}/!!files/2023 ALPHA`;
          const NOTE = `${ROOT}/note.md`;
          const ATTACHMENT_NAMES = ['one.png', 'two.png', 'three.png', 'four.png'];
          const WAIT_TIMEOUT_IN_MILLISECONDS = 12_000;

          if (app.vault.getAbstractFileByPathInsensitive(ROOT)) {
            throw new Error('The case-only rename fixture already exists.');
          }
          const vaultConfigOverride = await useVaultConfig({ values: { newLinkFormat: 'relative', useMarkdownLinks: isMarkdownLink } });

          const handlerComponent = new RenameDeleteHandlerComponent({
            abortSignalComponent: new AbortSignalComponent(PLUGIN_ID),
            app,
            pluginNoticeComponent: new PluginNoticeComponent({ app, pluginName: 'RDH Case Rename Test' }),
            resourceLockComponent: null,
            settingsBuilder: (): Partial<RenameDeleteHandlerSettings> => ({
              isNote: (path: string): boolean => path.endsWith('.md'),
              shouldHandleRenames: true,
              shouldRenameAttachmentFolder: true
            })
          });
          handlerComponent.load();
          const temporaryPaths: string[] = [];
          const eventRef = app.vault.on('rename', (file) => {
            if (file.name.startsWith('__temp__')) {
              temporaryPaths.push(file.path);
            }
          });

          try {
            await app.vault.createFolder(OLD_FOLDER);
            for (const name of ATTACHMENT_NAMES) {
              await app.vault.createBinary(`${OLD_FOLDER}/${name}`, new ArrayBuffer(8));
            }
            const note = await app.vault.create(
              NOTE,
              ATTACHMENT_NAMES.map((name) => isMarkdownLink ? `![alt](<!!files/2023 Alpha/${name}>)` : `![[!!files/2023 Alpha/${name}]]`).join('\n')
            );
            await waitUntil({
              message: 'note embeds indexed by the metadata cache',
              predicate: () => (app.metadataCache.getFileCache(note)?.embeds?.length ?? 0) === ATTACHMENT_NAMES.length,
              timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
            });

            const folder = app.vault.getFolderByPath(OLD_FOLDER);
            if (!folder) {
              throw new Error('The fixture folder is missing.');
            }
            await app.fileManager.renameFile(folder, NEW_FOLDER);
            // The second drain covers renames a first-round operation makes itself.
            await flushQueue();
            await flushQueue();

            const listedFiles = await app.vault.adapter.list(`${ROOT}/!!files`);
            return {
              folderNames: listedFiles.folders,
              isOldCaseInFileMap: Object.keys(app.vault.fileMap).some((path) => path.startsWith(OLD_FOLDER)),
              noteContent: await app.vault.read(note),
              temporaryPaths
            };
          } finally {
            handlerComponent.unload();
            app.vault.offref(eventRef);
            await vaultConfigOverride.restore();
            const root = app.vault.getAbstractFileByPath(ROOT);
            if (root) {
              await app.vault.delete(root, true);
            }
          }
        },
        input: { isMarkdownLink: isMarkdown }
      });

      expect(result.temporaryPaths).toEqual([]);
      expect(result.noteContent).not.toContain('__temp__');
      expect(result.noteContent).not.toContain('Alpha');
      expect(result.noteContent.match(/2023(?: |%20)ALPHA/g)).toHaveLength(4);
      expect(result.folderNames).toEqual(['rdh-case-rename/!!files/2023 ALPHA']);
      expect(result.isOldCaseInFileMap).toBe(false);
    });

    it('should make the own attachment folder of a note follow the note to its new case', async () => {
      const result = await evalInObsidian<Record<string, never>, CaseOnlyRenameResult>({
        async callback({
          app,
          lib: {
            AbortSignalComponent,
            castTo,
            CUSTOM_ATTACHMENT_LOCATION_PLUGIN_ID,
            flushQueue,
            PluginNoticeComponent,
            publishPluginApi,
            RenameDeleteHandlerComponent,
            useVaultConfig,
            waitUntil
          },
          obsidianModule: { Component }
        }) {
          const PLUGIN_ID = 'rdh-case-note-rename-test';
          const ROOT = 'rdh-case-note-rename';
          const OLD_NOTE = `${ROOT}/Alpha.md`;
          const NEW_NOTE = `${ROOT}/ALPHA.md`;
          const WAIT_TIMEOUT_IN_MILLISECONDS = 12_000;
          const vaultConfigOverride = await useVaultConfig({ values: { newLinkFormat: 'absolute' } });

          // The only resolver that gives a note a folder of its own is the one another plugin publishes.
          const apiComponent = new Component();
          apiComponent.load();
          publishPluginApi({
            api: {
              getAvailablePathForAttachments(params: CustomAttachmentPathParams): Promise<string> {
                const notePath = typeof params.notePathOrFile === 'string' ? params.notePathOrFile : params.notePathOrFile.path;
                const noteBaseName = notePath.slice(notePath.lastIndexOf('/') + 1).replace(/\.md$/, '');
                return Promise.resolve(`${ROOT}/files/${noteBaseName}/${params.attachmentFileBaseName}.${params.attachmentFileExtension}`);
              },
              isAttachmentUnitFolder: (): boolean => false
            },
            apiVersion: '1.3.0',
            component: apiComponent,
            plugin: castTo({ manifest: { id: CUSTOM_ATTACHMENT_LOCATION_PLUGIN_ID } })
          });

          const handlerComponent = new RenameDeleteHandlerComponent({
            abortSignalComponent: new AbortSignalComponent(PLUGIN_ID),
            app,
            pluginNoticeComponent: new PluginNoticeComponent({ app, pluginName: 'RDH Case Note Rename Test' }),
            resourceLockComponent: null,
            settingsBuilder: (): Partial<RenameDeleteHandlerSettings> => ({
              isNote: (path: string): boolean => path.endsWith('.md'),
              shouldDeleteConflictingAttachments: true,
              shouldHandleRenames: true,
              shouldRenameAttachmentFiles: true,
              shouldRenameAttachmentFolder: true
            })
          });
          handlerComponent.load();
          const temporaryPaths: string[] = [];
          const eventRef = app.vault.on('rename', (file) => {
            if (file.name.startsWith('__temp__')) {
              temporaryPaths.push(file.path);
            }
          });

          try {
            await app.vault.createFolder(`${ROOT}/files/Alpha`);
            await app.vault.createBinary(`${ROOT}/files/Alpha/one.png`, new ArrayBuffer(8));
            const note = await app.vault.create(OLD_NOTE, `![[${ROOT}/files/Alpha/one.png]]\n`);
            await waitUntil({
              message: 'note embed indexed by the metadata cache',
              predicate: () => (app.metadataCache.getFileCache(note)?.embeds?.length ?? 0) === 1,
              timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
            });

            await app.fileManager.renameFile(note, NEW_NOTE);
            await flushQueue();
            await flushQueue();

            const listedFiles = await app.vault.adapter.list(`${ROOT}/files`);
            return {
              folderNames: listedFiles.folders,
              isOldCaseInFileMap: Object.keys(app.vault.fileMap).some((path) => path.startsWith(`${ROOT}/files/Alpha`)),
              noteContent: await app.vault.read(note),
              temporaryPaths
            };
          } finally {
            handlerComponent.unload();
            apiComponent.unload();
            app.vault.offref(eventRef);
            await vaultConfigOverride.restore();
            const root = app.vault.getAbstractFileByPath(ROOT);
            if (root) {
              await app.vault.delete(root, true);
            }
          }
        }
      });

      expect(result.temporaryPaths).toEqual([]);
      expect(result.folderNames).toEqual(['rdh-case-note-rename/files/ALPHA']);
      expect(result.isOldCaseInFileMap).toBe(false);
      expect(result.noteContent).toBe('![[rdh-case-note-rename/files/ALPHA/one.png]]\n');
    });

    // Only a case-sensitive file system can hold both folders, so Windows and macOS skip these.
    it.for([
      { expectedAttachmentName: 'one.png', hasConflict: false, title: 'create the attachment folder at the new path' },
      { expectedAttachmentName: 'one 1.png', hasConflict: true, title: 'keep the attachment that is already at the new path' }
    ])('should $title when a note moves to a folder that differs only in case', async ({ expectedAttachmentName, hasConflict }, context) => {
      const result = await evalInObsidian<CaseVariantMoveInput, CaseVariantMoveResult | null>({
        async callback({
          app,
          hasConflictingAttachment,
          lib: {
            AbortSignalComponent,
            castTo,
            CUSTOM_ATTACHMENT_LOCATION_PLUGIN_ID,
            flushQueue,
            PluginNoticeComponent,
            publishPluginApi,
            RenameDeleteHandlerComponent,
            useVaultConfig,
            waitUntil
          },
          obsidianModule: { Component }
        }) {
          if (castTo<CaseAwareAdapter>(app.vault.adapter).insensitive) {
            return null;
          }

          const PLUGIN_ID = 'rdh-case-variant-test';
          const ROOT = 'rdh-case-variant';
          const WAIT_TIMEOUT_IN_MILLISECONDS = 12_000;
          const vaultConfigOverride = await useVaultConfig({ values: { newLinkFormat: 'absolute' } });

          // Obsidian's own `./assets` finds a folder of any case, so only another plugin's resolver asks for a move here.
          const apiComponent = new Component();
          apiComponent.load();
          publishPluginApi({
            api: {
              getAvailablePathForAttachments(params: CustomAttachmentPathParams): Promise<string> {
                const notePath = typeof params.notePathOrFile === 'string' ? params.notePathOrFile : params.notePathOrFile.path;
                const noteFolderPath = notePath.slice(0, notePath.lastIndexOf('/'));
                return Promise.resolve(`${noteFolderPath}/assets/${params.attachmentFileBaseName}.${params.attachmentFileExtension}`);
              },
              isAttachmentUnitFolder: (): boolean => false
            },
            apiVersion: '1.3.0',
            component: apiComponent,
            plugin: castTo({ manifest: { id: CUSTOM_ATTACHMENT_LOCATION_PLUGIN_ID } })
          });

          const handlerComponent = new RenameDeleteHandlerComponent({
            abortSignalComponent: new AbortSignalComponent(PLUGIN_ID),
            app,
            pluginNoticeComponent: new PluginNoticeComponent({ app, pluginName: 'RDH Case Variant Test' }),
            resourceLockComponent: null,
            settingsBuilder: (): Partial<RenameDeleteHandlerSettings> => ({
              isNote: (path: string): boolean => path.endsWith('.md'),
              shouldHandleRenames: true,
              shouldRenameAttachmentFolder: true
            })
          });
          handlerComponent.load();

          try {
            await app.vault.createFolder(`${ROOT}/Box/assets`);
            await app.vault.createFolder(`${ROOT}/BOX`);
            await app.vault.createBinary(`${ROOT}/Box/assets/one.png`, new ArrayBuffer(8));
            if (hasConflictingAttachment) {
              await app.vault.createFolder(`${ROOT}/BOX/assets`);
              await app.vault.createBinary(`${ROOT}/BOX/assets/one.png`, new ArrayBuffer(16));
            }
            const note = await app.vault.create(`${ROOT}/Box/note.md`, `![[${ROOT}/Box/assets/one.png]]\n`);
            await waitUntil({
              message: 'note embed indexed by the metadata cache',
              predicate: () => (app.metadataCache.getFileCache(note)?.embeds?.length ?? 0) === 1,
              timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
            });

            await app.fileManager.renameFile(note, `${ROOT}/BOX/note.md`);
            await flushQueue();
            await flushQueue();

            return {
              filePaths: app.vault.getFiles().map((file) => file.path).filter((path) => path.startsWith(`${ROOT}/`)).sort(),
              noteContent: await app.vault.read(note)
            };
          } finally {
            handlerComponent.unload();
            apiComponent.unload();
            await vaultConfigOverride.restore();
            const root = app.vault.getAbstractFileByPath(ROOT);
            if (root) {
              await app.vault.delete(root, true);
            }
          }
        },
        input: { hasConflictingAttachment: hasConflict }
      });

      if (!result) {
        context.skip('The file system does not tell letter case apart.');
        return;
      }

      expect(result.filePaths).toEqual([
        ...(hasConflict ? ['rdh-case-variant/BOX/assets/one.png'] : []),
        `rdh-case-variant/BOX/assets/${expectedAttachmentName}`,
        'rdh-case-variant/BOX/note.md'
      ].sort());
      expect(result.noteContent).toBe(`![[rdh-case-variant/BOX/assets/${expectedAttachmentName}]]\n`);
    });
  });

  describe('does not interfere with a foreign locked transaction (issue #146)', () => {
    it('should not process a rename that occurs inside a foreign subtree-locked transaction', async () => {
      const result = await evalInObsidian<Record<string, never>, AttachmentMoveResult>({
        async callback({ app, lib: { AbortSignalComponent, flushQueue, PluginNoticeComponent, RenameDeleteHandlerComponent, ResourceLockComponent, useVaultConfig, waitUntil } }) {
          const PLUGIN_ID = 'rdh-foreign-lock-test';
          const FOREIGN_PLUGIN_ID = 'rdh-foreign-plugin';
          const SRC_FOLDER = 'rdh-foreign-src';
          const DST_FOLDER = 'rdh-foreign-dst';
          const SRC_NOTE = `${SRC_FOLDER}/note.md`;
          const DST_NOTE = `${DST_FOLDER}/note.md`;
          const SRC_ATTACHMENT = `${SRC_FOLDER}/attachments/img.png`;
          const DST_ATTACHMENT = `${DST_FOLDER}/attachments/img.png`;
          const WAIT_TIMEOUT_IN_MILLISECONDS = 12_000;

          const vaultConfigOverride = await useVaultConfig({ values: { attachmentFolderPath: './attachments' } });

          const abortSignalComponent = new AbortSignalComponent(PLUGIN_ID);
          const pluginNoticeComponent = new PluginNoticeComponent({ app, pluginName: 'RDH Foreign Lock Test' });
          const handlerComponent = new RenameDeleteHandlerComponent({
            abortSignalComponent,
            app,
            pluginNoticeComponent,
            resourceLockComponent: null,
            // The `Custom Attachment Location` configuration from issue #146: move attachments with the note, do not update links.
            settingsBuilder: (): Partial<RenameDeleteHandlerSettings> => ({
              isNote: (path: string): boolean => path.endsWith('.md'),
              shouldHandleRenames: false,
              shouldRenameAttachmentFolder: true
            })
          });
          handlerComponent.load();

          // A foreign plugin (mirroring `Advanced Note Composer`'s folder merge) that holds a subtree lock over the source folder for the duration of its own rename. A plain subtree lock is enough: the fix keys off the subtree lock's presence, independent of whether it also blocks mutations. The component's unload releases every lock it holds.
          const foreignResourceLockComponent = new ResourceLockComponent(app, FOREIGN_PLUGIN_ID);
          foreignResourceLockComponent.load();

          try {
            await app.vault.createFolder(`${SRC_FOLDER}/attachments`);
            await app.vault.createFolder(DST_FOLDER);
            await app.vault.createBinary(SRC_ATTACHMENT, new ArrayBuffer(8));
            const note = await app.vault.create(SRC_NOTE, `![[${SRC_ATTACHMENT}]]\n`);

            await waitUntil({
              message: 'note embed indexed by the metadata cache',
              predicate: () => (app.metadataCache.getFileCache(note)?.embeds?.length ?? 0) > 0,
              timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
            });

            foreignResourceLockComponent.lockForPath({ mode: 'subtree', operationName: 'Foreign merge', pathOrFile: SRC_FOLDER });
            foreignResourceLockComponent.lockForPath({ mode: 'subtree', operationName: 'Foreign merge', pathOrFile: DST_FOLDER });

            await app.fileManager.renameFile(note, DST_NOTE);
            /*
             * The handler schedules its attachment move onto the shared sequential queue synchronously
             * from the `rename` event (which has already fired by the time `renameFile` resolves), so
             * draining that queue deterministically drains any work the handler might have scheduled.
             * With the fix it schedules none, because the rename happens under the foreign subtree lock;
             * without the fix, the queued handler would move the attachment before this resolves.
             * `flushQueue` is used instead of `waitForAllAsyncOperations` because async-operation
             * tracking is a unit-test setup and is not enabled in the live Obsidian runtime.
             */
            await flushQueue();

            return {
              hasDestinationAttachment: app.vault.getAbstractFileByPath(DST_ATTACHMENT) !== null,
              hasSrcAttachment: app.vault.getAbstractFileByPath(SRC_ATTACHMENT) !== null
            };
          } finally {
            foreignResourceLockComponent.unload();
            handlerComponent.unload();
            await vaultConfigOverride.restore();
            for (const folderPath of [SRC_FOLDER, DST_FOLDER]) {
              const folder = app.vault.getAbstractFileByPath(folderPath);
              if (folder) {
                await app.vault.delete(folder, true);
              }
            }
          }
        }
      });

      // The foreign transaction owns its own link/attachment consistency, so the handler must stay out of the way: it does NOT move the attachment.
      expect(result.hasDestinationAttachment).toBe(false);
      expect(result.hasSrcAttachment).toBe(true);
    });
  });

  describe('does not disarm Obsidian\'s own link update when "Update links" is off (issue #47)', () => {
    it('should let Obsidian rewrite the embed when an attachment is renamed', async () => {
      const result = await evalInObsidian<Record<string, never>, NativeLinkUpdateResult>({
        async callback({ app, lib: { AbortSignalComponent, flushQueue, PluginNoticeComponent, RenameDeleteHandlerComponent, useVaultConfig, waitUntil } }) {
          const PLUGIN_ID = 'rdh-attachment-rename-test';
          const FOLDER = 'rdh-attachment-rename';
          const NOTE = `${FOLDER}/note.md`;
          const OLD_ATTACHMENT = `${FOLDER}/attachments/img.png`;
          const NEW_ATTACHMENT = `${FOLDER}/attachments/renamed.png`;
          const WAIT_TIMEOUT_IN_MILLISECONDS = 12_000;

          // Obsidian only rewrites links without prompting when alwaysUpdateLinks is on; the prompt would block the headless run.
          const vaultConfigOverride = await useVaultConfig({ values: { alwaysUpdateLinks: true, attachmentFolderPath: './attachments' } });

          const abortSignalComponent = new AbortSignalComponent(PLUGIN_ID);
          const pluginNoticeComponent = new PluginNoticeComponent({ app, pluginName: 'RDH Attachment Rename Test' });
          const handlerComponent = new RenameDeleteHandlerComponent({
            abortSignalComponent,
            app,
            pluginNoticeComponent,
            resourceLockComponent: null,
            // The issue's settings combination: the handler still runs (it renames attachment files) but delegates every link rewrite to Obsidian.
            settingsBuilder: (): Partial<RenameDeleteHandlerSettings> => ({
              isNote: (path: string): boolean => path.endsWith('.md'),
              shouldHandleRenames: false,
              shouldRenameAttachmentFiles: true
            })
          });
          handlerComponent.load();

          try {
            await app.vault.createFolder(`${FOLDER}/attachments`);
            await app.vault.createBinary(OLD_ATTACHMENT, new ArrayBuffer(8));
            const note = await app.vault.create(NOTE, `![[${OLD_ATTACHMENT}]]\n`);

            await waitUntil({
              message: 'note embed indexed by the metadata cache',
              predicate: () => (app.metadataCache.getFileCache(note)?.embeds?.length ?? 0) > 0,
              timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
            });

            const attachment = app.vault.getFileByPath(OLD_ATTACHMENT);
            if (!attachment) {
              throw new Error(`Attachment ${OLD_ATTACHMENT} not found.`);
            }
            await app.fileManager.renameFile(attachment, NEW_ATTACHMENT);
            // Obsidian's link update and the handler's own queued work both settle after the rename resolves.
            await flushQueue();
            await waitUntil({
              message: 'renamed attachment indexed by the metadata cache',
              predicate: () => app.vault.getAbstractFileByPath(NEW_ATTACHMENT) !== null,
              timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
            });

            return { referencingNoteContent: await app.vault.read(note) };
          } finally {
            handlerComponent.unload();
            await vaultConfigOverride.restore();
            const folder = app.vault.getAbstractFileByPath(FOLDER);
            if (folder) {
              await app.vault.delete(folder, true);
            }
          }
        }
      });

      expect(result.referencingNoteContent).toContain('renamed.png');
      expect(result.referencingNoteContent).not.toContain('img.png');
    });

    it('should let Obsidian rewrite a backlink when a note is renamed', async () => {
      const result = await evalInObsidian<Record<string, never>, NativeLinkUpdateResult>({
        async callback({ app, lib: { AbortSignalComponent, flushQueue, PluginNoticeComponent, RenameDeleteHandlerComponent, useVaultConfig, waitUntil } }) {
          const PLUGIN_ID = 'rdh-note-rename-test';
          const FOLDER = 'rdh-note-rename';
          const OLD_NOTE = `${FOLDER}/note.md`;
          const NEW_NOTE = `${FOLDER}/renamed-note.md`;
          const REFERENCING_NOTE = `${FOLDER}/referencing-note.md`;
          const ATTACHMENT = `${FOLDER}/attachments/img.png`;
          const WAIT_TIMEOUT_IN_MILLISECONDS = 12_000;

          const vaultConfigOverride = await useVaultConfig({ values: { alwaysUpdateLinks: true, attachmentFolderPath: './attachments' } });

          const abortSignalComponent = new AbortSignalComponent(PLUGIN_ID);
          const pluginNoticeComponent = new PluginNoticeComponent({ app, pluginName: 'RDH Note Rename Test' });
          const handlerComponent = new RenameDeleteHandlerComponent({
            abortSignalComponent,
            app,
            pluginNoticeComponent,
            resourceLockComponent: null,
            settingsBuilder: (): Partial<RenameDeleteHandlerSettings> => ({
              isNote: (path: string): boolean => path.endsWith('.md'),
              shouldHandleRenames: false,
              shouldRenameAttachmentFolder: true
            })
          });
          handlerComponent.load();

          try {
            await app.vault.createFolder(`${FOLDER}/attachments`);
            await app.vault.createBinary(ATTACHMENT, new ArrayBuffer(8));
            // The renamed note owns an attachment, so the handler reaches the attachment-folder lookup that registers the phantom old note.
            const note = await app.vault.create(OLD_NOTE, `![[${ATTACHMENT}]]\n`);
            const referencingNote = await app.vault.create(REFERENCING_NOTE, `[[${OLD_NOTE}]]\n`);

            await waitUntil({
              message: 'backlink to the renamed note indexed by the metadata cache',
              predicate: () =>
                (app.metadataCache.getFileCache(referencingNote)?.links?.length ?? 0) > 0
                && (app.metadataCache.getFileCache(note)?.embeds?.length ?? 0) > 0,
              timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
            });

            await app.fileManager.renameFile(note, NEW_NOTE);
            await flushQueue();
            await waitUntil({
              message: 'renamed note indexed by the metadata cache',
              predicate: () => app.vault.getAbstractFileByPath(NEW_NOTE) !== null,
              timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
            });

            return { referencingNoteContent: await app.vault.read(referencingNote) };
          } finally {
            handlerComponent.unload();
            await vaultConfigOverride.restore();
            const folder = app.vault.getAbstractFileByPath(FOLDER);
            if (folder) {
              await app.vault.delete(folder, true);
            }
          }
        }
      });

      expect(result.referencingNoteContent).toContain('renamed-note');
    });
  });

  describe('folder deletion does not destroy a still-referenced attachment', () => {
    it.each<DeletionPrimitive>(['trashFile', 'vaultDelete', 'vaultTrash'])(
      'should keep an attachment referenced from outside the deleted folder — via %s',
      async (deletionPrimitive) => {
        const result = await evalInObsidian<FolderDeletionInput, FolderDeletionResult>({
          async callback({ app, deletionPrimitive: primitive, lib: { AbortSignalComponent, getBacklinksForFileSafe, PluginNoticeComponent, RenameDeleteHandlerComponent, waitUntil } }) {
            const PLUGIN_ID = 'rdh-folder-delete-test';
            const SRC_FOLDER = 'rdh-folder-delete-src';
            const OTHER_FOLDER = 'rdh-folder-delete-other';
            const ATTACHMENT_FOLDER = `${SRC_FOLDER}/attachments`;
            const SRC_NOTE = `${SRC_FOLDER}/note.md`;
            const OTHER_NOTE = `${OTHER_FOLDER}/note.md`;
            const SHARED_ATTACHMENT = `${ATTACHMENT_FOLDER}/shared.png`;
            const UNSHARED_ATTACHMENT = `${ATTACHMENT_FOLDER}/unshared.png`;
            const EXPECTED_SHARED_BACKLINK_COUNT = 2;
            const ATTACHMENT_BYTE_LENGTH = 8;
            const WAIT_TIMEOUT_IN_MILLISECONDS = 12_000;

            const abortSignalComponent = new AbortSignalComponent(PLUGIN_ID);
            const pluginNoticeComponent = new PluginNoticeComponent({ app, pluginName: 'RDH Folder Delete Test' });
            const handlerComponent = new RenameDeleteHandlerComponent({
              abortSignalComponent,
              app,
              pluginNoticeComponent,
              resourceLockComponent: null,
              settingsBuilder: (): Partial<RenameDeleteHandlerSettings> => ({
                isNote: (path: string): boolean => path.endsWith('.md'),
                shouldHandleDeletions: true
              })
            });
            handlerComponent.load();

            try {
              await app.vault.createFolder(ATTACHMENT_FOLDER);
              await app.vault.createFolder(OTHER_FOLDER);
              await app.vault.createBinary(SHARED_ATTACHMENT, new ArrayBuffer(ATTACHMENT_BYTE_LENGTH));
              await app.vault.createBinary(UNSHARED_ATTACHMENT, new ArrayBuffer(ATTACHMENT_BYTE_LENGTH));
              await app.vault.create(SRC_NOTE, `![[${SHARED_ATTACHMENT}]]\n![[${UNSHARED_ATTACHMENT}]]\n`);
              await app.vault.create(OTHER_NOTE, `![[${SHARED_ATTACHMENT}]]\n`);

              // The protection decides from backlinks, so both references have to be indexed before the folder goes.
              await waitUntil({
                message: 'both references to the shared attachment indexed by the metadata cache',
                predicate: async () => {
                  const backlinks = await getBacklinksForFileSafe({ app, pathOrFile: SHARED_ATTACHMENT });
                  return backlinks.count() === EXPECTED_SHARED_BACKLINK_COUNT;
                },
                timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
              });

              const srcFolder = app.vault.getFolderByPath(SRC_FOLDER);
              if (!srcFolder) {
                throw new Error(`${SRC_FOLDER} not found`);
              }

              let trashFileResult: boolean | null = null;
              switch (primitive) {
                case 'trashFile': {
                  trashFileResult = await app.fileManager.trashFile(srcFolder);
                  break;
                }
                case 'vaultDelete': {
                  await app.vault.delete(srcFolder, true);
                  break;
                }
                case 'vaultTrash': {
                  await app.vault.trash(srcFolder, false);
                  break;
                }
                default: {
                  throw new Error(`Unknown deletion primitive: ${String(primitive)}`);
                }
              }

              const noticeTexts = [...activeDocument.querySelectorAll<HTMLElement>('.obsidian-lib.plugin-notice-content')]
                .map((noticeContentEl) => noticeContentEl.textContent);

              return {
                hasAttachmentFolder: app.vault.getAbstractFileByPath(ATTACHMENT_FOLDER) !== null,
                hasNoticeForSharedAttachment: noticeTexts.some((noticeText) => noticeText.includes(SHARED_ATTACHMENT)),
                hasSharedAttachment: app.vault.getAbstractFileByPath(SHARED_ATTACHMENT) !== null,
                hasSourceFolder: app.vault.getAbstractFileByPath(SRC_FOLDER) !== null,
                hasSourceNote: app.vault.getAbstractFileByPath(SRC_NOTE) !== null,
                hasUnsharedAttachment: app.vault.getAbstractFileByPath(UNSHARED_ATTACHMENT) !== null,
                trashFileResult
              };
            } finally {
              // Unload first: while the handler is loaded its patch would protect the shared attachment from this cleanup too.
              handlerComponent.unload();
              for (const folderPath of [SRC_FOLDER, OTHER_FOLDER]) {
                const folder = app.vault.getAbstractFileByPath(folderPath);
                if (folder) {
                  await app.vault.delete(folder, true);
                }
              }
            }
          },
          input: { deletionPrimitive }
        });

        // The attachment another note still needs survives, together with the folders holding it...
        expect(result.hasSharedAttachment).toBe(true);
        expect(result.hasAttachmentFolder).toBe(true);
        expect(result.hasSourceFolder).toBe(true);
        expect(result.hasNoticeForSharedAttachment).toBe(true);

        // ...while everything nothing else references is deleted as it always was.
        expect(result.hasSourceNote).toBe(false);
        expect(result.hasUnsharedAttachment).toBe(false);

        // The folder stayed, so Obsidian is told that it was not removed.
        expect(result.trashFileResult).toBe(deletionPrimitive === 'trashFile' ? false : null);
      }
    );

    it('should delete a folder whose attachment nothing outside it references', async () => {
      const result = await evalInObsidian<Record<string, never>, FolderDeletionResult>({
        async callback({ app, lib: { AbortSignalComponent, getBacklinksForFileSafe, PluginNoticeComponent, RenameDeleteHandlerComponent, waitUntil } }) {
          const PLUGIN_ID = 'rdh-folder-delete-control-test';
          const SRC_FOLDER = 'rdh-folder-delete-control-src';
          const ATTACHMENT_FOLDER = `${SRC_FOLDER}/attachments`;
          const SRC_NOTE = `${SRC_FOLDER}/note.md`;
          const UNSHARED_ATTACHMENT = `${ATTACHMENT_FOLDER}/unshared.png`;
          const ATTACHMENT_BYTE_LENGTH = 8;
          const WAIT_TIMEOUT_IN_MILLISECONDS = 12_000;

          const abortSignalComponent = new AbortSignalComponent(PLUGIN_ID);
          const pluginNoticeComponent = new PluginNoticeComponent({ app, pluginName: 'RDH Folder Delete Control Test' });
          const handlerComponent = new RenameDeleteHandlerComponent({
            abortSignalComponent,
            app,
            pluginNoticeComponent,
            resourceLockComponent: null,
            settingsBuilder: (): Partial<RenameDeleteHandlerSettings> => ({
              isNote: (path: string): boolean => path.endsWith('.md'),
              shouldHandleDeletions: true
            })
          });
          handlerComponent.load();

          try {
            await app.vault.createFolder(ATTACHMENT_FOLDER);
            await app.vault.createBinary(UNSHARED_ATTACHMENT, new ArrayBuffer(ATTACHMENT_BYTE_LENGTH));
            await app.vault.create(SRC_NOTE, `![[${UNSHARED_ATTACHMENT}]]\n`);

            // Wait for the sole reference to be indexed, so the scan runs against a settled cache rather than an empty one.
            await waitUntil({
              message: 'the reference to the unshared attachment indexed by the metadata cache',
              predicate: async () => {
                const backlinks = await getBacklinksForFileSafe({ app, pathOrFile: UNSHARED_ATTACHMENT });
                return backlinks.count() === 1;
              },
              timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
            });

            const srcFolder = app.vault.getFolderByPath(SRC_FOLDER);
            if (!srcFolder) {
              throw new Error(`${SRC_FOLDER} not found`);
            }

            const trashFileResult = await app.fileManager.trashFile(srcFolder);

            return {
              hasAttachmentFolder: app.vault.getAbstractFileByPath(ATTACHMENT_FOLDER) !== null,
              hasNoticeForSharedAttachment: false,
              hasSharedAttachment: false,
              hasSourceFolder: app.vault.getAbstractFileByPath(SRC_FOLDER) !== null,
              hasSourceNote: app.vault.getAbstractFileByPath(SRC_NOTE) !== null,
              hasUnsharedAttachment: app.vault.getAbstractFileByPath(UNSHARED_ATTACHMENT) !== null,
              trashFileResult
            };
          } finally {
            handlerComponent.unload();
            const folder = app.vault.getAbstractFileByPath(SRC_FOLDER);
            if (folder) {
              await app.vault.delete(folder, true);
            }
          }
        }
      });

      // Nothing is referenced from outside, so the deletion runs exactly as it did before the protection existed.
      expect(result.hasSourceFolder).toBe(false);
      expect(result.hasAttachmentFolder).toBe(false);
      expect(result.hasSourceNote).toBe(false);
      expect(result.hasUnsharedAttachment).toBe(false);
      // Obsidian's own delete flow stops when this is not `true`.
      expect(result.trashFileResult).toBe(true);
    });
  });

  describe('a deletion relocates a still-referenced attachment via getRescuePath', () => {
    it.each<DeletionPrimitive>(['trashFile', 'vaultDelete', 'vaultTrash'])(
      'should move the attachment to the rescue path when the folder holding it is deleted — via %s',
      async (deletionPrimitive) => {
        const result = await evalInObsidian<FolderDeletionInput, AttachmentRescueResult>({
          async callback({ app, deletionPrimitive: primitive, lib: { AbortSignalComponent, getBacklinksForFileSafe, PluginNoticeComponent, RenameDeleteHandlerComponent, waitUntil } }) {
            const PLUGIN_ID = 'rdh-rescue-folder-test';
            const SRC_FOLDER = 'rdh-rescue-folder-src';
            const OTHER_FOLDER = 'rdh-rescue-folder-other';
            const ATTACHMENT_FOLDER = `${SRC_FOLDER}/attachments`;
            const SRC_NOTE = `${SRC_FOLDER}/note.md`;
            const OTHER_NOTE = `${OTHER_FOLDER}/note.md`;
            const SHARED_ATTACHMENT = `${ATTACHMENT_FOLDER}/shared.png`;
            const RESCUE_PATH = `${OTHER_FOLDER}/attachments/shared.png`;
            const EXPECTED_SHARED_BACKLINK_COUNT = 2;
            const ATTACHMENT_BYTE_LENGTH = 8;
            // Each wait has to give up INSIDE the harness's 30 s `Runtime.evaluate` ceiling, or the CDP command is
            // killed first and the message naming the unmet condition never makes it out of the vault.
            const WAIT_TIMEOUT_IN_MILLISECONDS = 12_000;

            // A case that timed out earlier cannot run its own cleanup, so start from a known-empty slate.
            for (const folderPath of [SRC_FOLDER, OTHER_FOLDER]) {
              const staleFolder = app.vault.getAbstractFileByPath(folderPath);
              if (staleFolder) {
                await app.vault.delete(staleFolder, true);
              }
            }

            const abortSignalComponent = new AbortSignalComponent(PLUGIN_ID);
            const pluginNoticeComponent = new PluginNoticeComponent({ app, pluginName: 'RDH Rescue Folder Test' });
            const handlerComponent = new RenameDeleteHandlerComponent({
              abortSignalComponent,
              app,
              pluginNoticeComponent,
              resourceLockComponent: null,
              settingsBuilder: (): Partial<RenameDeleteHandlerSettings> => ({
                getRescuePath: (): Promise<null | string> => Promise.resolve(RESCUE_PATH),
                isNote: (path: string): boolean => path.endsWith('.md'),
                shouldHandleDeletions: true,
                shouldHandleRenames: true
              })
            });
            handlerComponent.load();

            /*
             * A notice shown in the default `PluginNoticeMode.Replace` is transient: the next notice from the
             * same component hides it. The rescue's rename makes the handler queue an `updatedLinks` notice,
             * which takes the slot the rescue notice was in — so sampling the DOM races that replacement and
             * loses whenever nothing slows the run down. Record notices as they arrive instead. Only notices
             * inserted from here on are recorded, so a notice left over from an earlier case cannot count.
             */
            const observedNoticeTexts: string[] = [];
            function recordNoticesIn(root: ParentNode): void {
              for (const noticeContentEl of root.querySelectorAll<HTMLElement>('.obsidian-lib.plugin-notice-content')) {
                observedNoticeTexts.push(noticeContentEl.textContent);
              }
            }

            const noticeObserver = new MutationObserver((mutations) => {
              for (const mutation of mutations) {
                for (const addedNode of mutation.addedNodes) {
                  if (!(addedNode instanceof HTMLElement)) {
                    continue;
                  }

                  // The content element sits inside the `.notice` container that is what actually gets added,
                  // so sweep the added subtree as well as testing the added node itself.
                  if (addedNode.matches('.obsidian-lib.plugin-notice-content')) {
                    observedNoticeTexts.push(addedNode.textContent);
                  }
                  recordNoticesIn(addedNode);
                }
              }
            });
            noticeObserver.observe(activeDocument.body, { childList: true, subtree: true });

            try {
              await app.vault.createFolder(ATTACHMENT_FOLDER);
              await app.vault.createFolder(OTHER_FOLDER);
              await app.vault.createBinary(SHARED_ATTACHMENT, new ArrayBuffer(ATTACHMENT_BYTE_LENGTH));
              await app.vault.create(SRC_NOTE, `![[${SHARED_ATTACHMENT}]]\n`);
              await app.vault.create(OTHER_NOTE, `![[${SHARED_ATTACHMENT}]]\n`);

              // The rescue decides from backlinks, so both references have to be indexed before the folder goes.
              await waitUntil({
                message: 'both references to the shared attachment indexed by the metadata cache',
                predicate: async () => {
                  const backlinks = await getBacklinksForFileSafe({ app, pathOrFile: SHARED_ATTACHMENT });
                  return backlinks.count() === EXPECTED_SHARED_BACKLINK_COUNT;
                },
                timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
              });

              const srcFolder = app.vault.getFolderByPath(SRC_FOLDER);
              if (!srcFolder) {
                throw new Error(`${SRC_FOLDER} not found`);
              }

              switch (primitive) {
                case 'trashFile': {
                  await app.fileManager.trashFile(srcFolder);
                  break;
                }
                case 'vaultDelete': {
                  await app.vault.delete(srcFolder, true);
                  break;
                }
                case 'vaultTrash': {
                  await app.vault.trash(srcFolder, false);
                  break;
                }
                default: {
                  throw new Error(`Unknown deletion primitive: ${String(primitive)}`);
                }
              }

              /*
               * Assert on the RESOLVED link, not on the note's text: Obsidian rewrites the embed to its
               * shortest unambiguous form (`![[shared.png]]`), so the destination path never appears in the
               * markdown. Re-resolution also lags the rewrite, so wait for the cache to catch up. The
               * notice is waited for in the same predicate rather than read afterwards: `waitUntil` polls
               * immediately, so a condition that is already met exits on the first poll and a second
               * condition read after it would never get a poll of its own.
               */
              await waitUntil({
                message: 'the surviving note resolves its embed to the rescued attachment, and the rescue notice is shown',
                predicate: () =>
                  Object.hasOwn(app.metadataCache.resolvedLinks[OTHER_NOTE] ?? {}, RESCUE_PATH)
                  && observedNoticeTexts.some((noticeText) => noticeText.includes(RESCUE_PATH)),
                timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
              });

              return {
                hasNoticeForRescue: observedNoticeTexts.some((noticeText) => noticeText.includes(RESCUE_PATH)),
                hasRescuedAttachment: app.vault.getAbstractFileByPath(RESCUE_PATH) !== null,
                hasSourceFolder: app.vault.getAbstractFileByPath(SRC_FOLDER) !== null,
                isOriginalAttachmentGone: app.vault.getAbstractFileByPath(SHARED_ATTACHMENT) === null,
                survivingNoteResolvedLinkPaths: Object.keys(app.metadataCache.resolvedLinks[OTHER_NOTE] ?? {})
              };
            } finally {
              noticeObserver.disconnect();
              // Unload first: while the handler is loaded its patch would protect these files from this cleanup too.
              handlerComponent.unload();
              for (const folderPath of [SRC_FOLDER, OTHER_FOLDER]) {
                const folder = app.vault.getAbstractFileByPath(folderPath);
                if (folder) {
                  await app.vault.delete(folder, true);
                }
              }
            }
          },
          input: { deletionPrimitive }
        });

        // The attachment moves to where the consumer said it belongs, taking the surviving note's link with it...
        expect(result.hasRescuedAttachment).toBe(true);
        expect(result.isOriginalAttachmentGone).toBe(true);
        expect(result.survivingNoteResolvedLinkPaths).toContain('rdh-rescue-folder-other/attachments/shared.png');
        expect(result.hasNoticeForRescue).toBe(true);

        // ...and nothing is left behind to keep the deleted folder alive.
        expect(result.hasSourceFolder).toBe(false);
      }
    );

    it('should move the attachment to the rescue path when the note owning its folder is deleted', async () => {
      const result = await evalInObsidian<Record<string, never>, AttachmentRescueResult>({
        async callback({ app, lib: { AbortSignalComponent, getBacklinksForFileSafe, PluginNoticeComponent, RenameDeleteHandlerComponent, waitUntil } }) {
          const PLUGIN_ID = 'rdh-rescue-note-test';
          const SRC_FOLDER = 'rdh-rescue-note-src';
          const OTHER_FOLDER = 'rdh-rescue-note-other';
          const ATTACHMENT_FOLDER = `${SRC_FOLDER}/attachments`;
          const SRC_NOTE = `${SRC_FOLDER}/note.md`;
          const OTHER_NOTE = `${OTHER_FOLDER}/note.md`;
          const SHARED_ATTACHMENT = `${ATTACHMENT_FOLDER}/shared.png`;
          const RESCUE_PATH = `${OTHER_FOLDER}/attachments/shared.png`;
          const EXPECTED_SHARED_BACKLINK_COUNT = 2;
          const ATTACHMENT_BYTE_LENGTH = 8;
          // Each wait has to give up INSIDE the harness's 30 s `Runtime.evaluate` ceiling, or the CDP command is
          // killed first and the message naming the unmet condition never makes it out of the vault.
          const WAIT_TIMEOUT_IN_MILLISECONDS = 12_000;

          for (const folderPath of [SRC_FOLDER, OTHER_FOLDER]) {
            const staleFolder = app.vault.getAbstractFileByPath(folderPath);
            if (staleFolder) {
              await app.vault.delete(staleFolder, true);
            }
          }

          const abortSignalComponent = new AbortSignalComponent(PLUGIN_ID);
          const pluginNoticeComponent = new PluginNoticeComponent({ app, pluginName: 'RDH Rescue Note Test' });
          const handlerComponent = new RenameDeleteHandlerComponent({
            abortSignalComponent,
            app,
            pluginNoticeComponent,
            resourceLockComponent: null,
            settingsBuilder: (): Partial<RenameDeleteHandlerSettings> => ({
              getRescuePath: (): Promise<null | string> => Promise.resolve(RESCUE_PATH),
              isNote: (path: string): boolean => path.endsWith('.md'),
              shouldHandleDeletions: true,
              shouldHandleRenames: true
            })
          });
          handlerComponent.load();

          /*
           * A notice shown in the default `PluginNoticeMode.Replace` is transient: the next notice from the
           * same component hides it. The rescue's rename makes the handler queue an `updatedLinks` notice,
           * which takes the slot the rescue notice was in — so sampling the DOM races that replacement and
           * loses whenever nothing slows the run down. Record notices as they arrive instead.
           */
          const observedNoticeTexts: string[] = [];
          function recordNoticesIn(root: ParentNode): void {
            for (const noticeContentEl of root.querySelectorAll<HTMLElement>('.obsidian-lib.plugin-notice-content')) {
              observedNoticeTexts.push(noticeContentEl.textContent);
            }
          }

          const noticeObserver = new MutationObserver((mutations) => {
            for (const mutation of mutations) {
              for (const addedNode of mutation.addedNodes) {
                if (!(addedNode instanceof HTMLElement)) {
                  continue;
                }

                // The content element sits inside the `.notice` container that is what actually gets added,
                // so sweep the added subtree as well as testing the added node itself.
                if (addedNode.matches('.obsidian-lib.plugin-notice-content')) {
                  observedNoticeTexts.push(addedNode.textContent);
                }
                recordNoticesIn(addedNode);
              }
            }
          });
          noticeObserver.observe(activeDocument.body, { childList: true, subtree: true });

          try {
            await app.vault.createFolder(ATTACHMENT_FOLDER);
            await app.vault.createFolder(OTHER_FOLDER);
            await app.vault.createBinary(SHARED_ATTACHMENT, new ArrayBuffer(ATTACHMENT_BYTE_LENGTH));
            await app.vault.create(SRC_NOTE, `![[${SHARED_ATTACHMENT}]]\n`);
            await app.vault.create(OTHER_NOTE, `![[${SHARED_ATTACHMENT}]]\n`);

            await waitUntil({
              message: 'both references to the shared attachment indexed by the metadata cache',
              predicate: async () => {
                const backlinks = await getBacklinksForFileSafe({ app, pathOrFile: SHARED_ATTACHMENT });
                return backlinks.count() === EXPECTED_SHARED_BACKLINK_COUNT;
              },
              timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
            });

            const srcNote = app.vault.getFileByPath(SRC_NOTE);
            if (!srcNote) {
              throw new Error(`${SRC_NOTE} not found`);
            }

            await app.fileManager.trashFile(srcNote);

            /*
             * The note delete handler runs on the queue, so the rescue lands after `trashFile` resolves. The
             * notice is waited for in the same predicate rather than read afterwards: `waitUntil` polls
             * immediately, so a condition that is already met exits on the first poll and a second condition
             * read after it would never get a poll of its own.
             */
            await waitUntil({
              message: 'the surviving note resolves its embed to the rescued attachment, and the rescue notice is shown',
              predicate: () =>
                Object.hasOwn(app.metadataCache.resolvedLinks[OTHER_NOTE] ?? {}, RESCUE_PATH)
                && observedNoticeTexts.some((noticeText) => noticeText.includes(RESCUE_PATH)),
              timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
            });

            return {
              hasNoticeForRescue: observedNoticeTexts.some((noticeText) => noticeText.includes(RESCUE_PATH)),
              hasRescuedAttachment: app.vault.getAbstractFileByPath(RESCUE_PATH) !== null,
              hasSourceFolder: app.vault.getAbstractFileByPath(SRC_FOLDER) !== null,
              isOriginalAttachmentGone: app.vault.getAbstractFileByPath(SHARED_ATTACHMENT) === null,
              survivingNoteResolvedLinkPaths: Object.keys(app.metadataCache.resolvedLinks[OTHER_NOTE] ?? {})
            };
          } finally {
            noticeObserver.disconnect();
            handlerComponent.unload();
            for (const folderPath of [SRC_FOLDER, OTHER_FOLDER]) {
              const folder = app.vault.getAbstractFileByPath(folderPath);
              if (folder) {
                await app.vault.delete(folder, true);
              }
            }
          }
        }
      });

      // Deleting the owning note strands the attachment exactly the same way, so the same seam has to fire.
      expect(result.hasRescuedAttachment).toBe(true);
      expect(result.isOriginalAttachmentGone).toBe(true);
      expect(result.survivingNoteResolvedLinkPaths).toContain('rdh-rescue-note-other/attachments/shared.png');
      expect(result.hasNoticeForRescue).toBe(true);
    });

    it('should leave the attachment where it is when no getRescuePath is implemented', async () => {
      const result = await evalInObsidian<Record<string, never>, AttachmentRescueResult>({
        async callback({ app, lib: { AbortSignalComponent, getBacklinksForFileSafe, PluginNoticeComponent, RenameDeleteHandlerComponent, waitUntil } }) {
          const PLUGIN_ID = 'rdh-rescue-control-test';
          const SRC_FOLDER = 'rdh-rescue-control-src';
          const OTHER_FOLDER = 'rdh-rescue-control-other';
          const ATTACHMENT_FOLDER = `${SRC_FOLDER}/attachments`;
          const SRC_NOTE = `${SRC_FOLDER}/note.md`;
          const OTHER_NOTE = `${OTHER_FOLDER}/note.md`;
          const SHARED_ATTACHMENT = `${ATTACHMENT_FOLDER}/shared.png`;
          const RESCUE_PATH = `${OTHER_FOLDER}/attachments/shared.png`;
          const EXPECTED_SHARED_BACKLINK_COUNT = 2;
          const ATTACHMENT_BYTE_LENGTH = 8;
          const WAIT_TIMEOUT_IN_MILLISECONDS = 12_000;

          for (const folderPath of [SRC_FOLDER, OTHER_FOLDER]) {
            const staleFolder = app.vault.getAbstractFileByPath(folderPath);
            if (staleFolder) {
              await app.vault.delete(staleFolder, true);
            }
          }

          const abortSignalComponent = new AbortSignalComponent(PLUGIN_ID);
          const pluginNoticeComponent = new PluginNoticeComponent({ app, pluginName: 'RDH Rescue Control Test' });
          const handlerComponent = new RenameDeleteHandlerComponent({
            abortSignalComponent,
            app,
            pluginNoticeComponent,
            resourceLockComponent: null,
            settingsBuilder: (): Partial<RenameDeleteHandlerSettings> => ({
              isNote: (path: string): boolean => path.endsWith('.md'),
              shouldHandleDeletions: true,
              shouldHandleRenames: true
            })
          });
          handlerComponent.load();

          try {
            await app.vault.createFolder(ATTACHMENT_FOLDER);
            await app.vault.createFolder(OTHER_FOLDER);
            await app.vault.createBinary(SHARED_ATTACHMENT, new ArrayBuffer(ATTACHMENT_BYTE_LENGTH));
            await app.vault.create(SRC_NOTE, `![[${SHARED_ATTACHMENT}]]\n`);
            await app.vault.create(OTHER_NOTE, `![[${SHARED_ATTACHMENT}]]\n`);

            await waitUntil({
              message: 'both references to the shared attachment indexed by the metadata cache',
              predicate: async () => {
                const backlinks = await getBacklinksForFileSafe({ app, pathOrFile: SHARED_ATTACHMENT });
                return backlinks.count() === EXPECTED_SHARED_BACKLINK_COUNT;
              },
              timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
            });

            const srcFolder = app.vault.getFolderByPath(SRC_FOLDER);
            if (!srcFolder) {
              throw new Error(`${SRC_FOLDER} not found`);
            }

            await app.fileManager.trashFile(srcFolder);

            return {
              hasNoticeForRescue: false,
              hasRescuedAttachment: app.vault.getAbstractFileByPath(RESCUE_PATH) !== null,
              hasSourceFolder: app.vault.getAbstractFileByPath(SRC_FOLDER) !== null,
              isOriginalAttachmentGone: app.vault.getAbstractFileByPath(SHARED_ATTACHMENT) === null,
              survivingNoteResolvedLinkPaths: Object.keys(app.metadataCache.resolvedLinks[OTHER_NOTE] ?? {})
            };
          } finally {
            handlerComponent.unload();
            for (const folderPath of [SRC_FOLDER, OTHER_FOLDER]) {
              const folder = app.vault.getAbstractFileByPath(folderPath);
              if (folder) {
                await app.vault.delete(folder, true);
              }
            }
          }
        }
      });

      // Without the hook the attachment is kept exactly where 94.7.0 left it — stranded, but safe.
      expect(result.hasRescuedAttachment).toBe(false);
      expect(result.isOriginalAttachmentGone).toBe(false);
      expect(result.hasSourceFolder).toBe(true);
    });
  });
});
