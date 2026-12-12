/**
 * @file
 *
 * Integration tests for the low-level editor read-only primitive.
 *
 * These run against a live Obsidian instance, so they exercise the real CodeMirror editor — unlike
 * the unit tests, which mock `@codemirror/state`. They verify that toggling an editor read-only
 * actually makes its underlying CodeMirror state read-only (the behavior a no-op toggle would
 * silently break) while keeping the editor focusable so app hotkeys keep working, and that toggling
 * it back restores editability.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import type { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { Editor } from 'obsidian';

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

interface CompetingProviderResult {
  readonly didLockedEditorRejectBackspace: boolean;
  readonly didLockedEditorRejectEnter: boolean;
  readonly didLockedEditorRejectTyping: boolean;
  readonly didUnlockedEditorAcceptTyping: boolean;
  readonly isReadOnlyWhileLocked: boolean;
}

interface ToggleReadOnlyResult {
  readonly contentEditableWhileReadOnly: string;
  readonly isReadOnlyAfterToggleOff: boolean;
  readonly isReadOnlyBeforeToggle: boolean;
  readonly isReadOnlyWhileToggledOn: boolean;
}

describe('editor', () => {
  describe('toggleEditorReadOnly', () => {
    it('should make the editor read-only when toggled on and editable again when toggled off', async () => {
      const result = await evalInObsidian<Record<string, never>, ToggleReadOnlyResult>({
        async callback({ app, lib: { toggleEditorReadOnly } }) {
          const file = await app.vault.create('editor-toggle-read-only-integration.md', 'hello world');
          await app.workspace.getLeaf().openFile(file);
          // The CodeMirror instance is not fully wired up the instant `openFile` resolves.
          // Give it a beat to settle before toggling, or the compartment reconfigure does not take hold.
          await settle();

          const editor = app.workspace.activeEditor?.editor;
          if (!editor) {
            throw new Error('no active editor after opening the note');
          }

          const isReadOnlyBeforeToggle = editor.cm.state.readOnly;
          toggleEditorReadOnly(editor, true);
          const isReadOnlyWhileToggledOn = editor.cm.state.readOnly;
          const contentEditableWhileReadOnly = editor.cm.contentDOM.contentEditable;
          toggleEditorReadOnly(editor, false);
          const isReadOnlyAfterToggleOff = editor.cm.state.readOnly;

          return {
            contentEditableWhileReadOnly,
            isReadOnlyAfterToggleOff,
            isReadOnlyBeforeToggle,
            isReadOnlyWhileToggledOn
          };

          async function settle(): Promise<void> {
            const SETTLE_DELAY_MILLISECONDS = 300;
            await new Promise<void>((resolve) => {
              window.setTimeout(resolve, SETTLE_DELAY_MILLISECONDS);
            });
          }
        }
      });

      expect(result.isReadOnlyBeforeToggle).toBe(false);
      expect(result.isReadOnlyWhileToggledOn).toBe(true);
      expect(result.isReadOnlyAfterToggleOff).toBe(false);
      // The read-only state must keep the editor focusable so app hotkeys (e.g. the command palette) keep working.
      expect(result.contentEditableWhileReadOnly).toBe('true');
    });

    it('should win over another extension that provides the read-only and editable facets at default precedence', async () => {
      const result = await evalInObsidian<Record<string, never>, CompetingProviderResult>({
        async callback({ app, lib: { pressKey, toggleEditorReadOnly, typeIntoEditor, waitUntil } }) {
          // Under the transport's ~30s per-closure cap, not at it: the rejected `typeIntoEditor` polls its full 5 s,
          // The accepted one returns once the text lands, and the rest is one 5 s wait and a few 300 ms settles.
          const INITIAL_CONTENT = 'hello world';
          const SETTLE_DELAY_IN_MILLISECONDS = 300;
          app.workspace.detachLeavesOfType('markdown');
          const file = await app.vault.create('editor-toggle-read-only-competing-provider-integration.md', INITIAL_CONTENT);
          const leaf = app.workspace.getLeaf();
          let competingProvider: null | Parameters<typeof app.workspace.registerEditorExtension>[0] = null;
          try {
            await leaf.openFile(file);
            await waitUntil({
              message: 'the opened note has an active editor',
              predicate: () => Boolean(app.workspace.activeEditor?.editor),
              timeoutInMilliseconds: 5000
            });

            /*
             * A stand-in for a plugin such as `Note Locker`, which provides both facets for EVERY editor, answering
             * "not read-only" and "editable" for the notes it has not locked itself. A registered extension sits in
             * the base configuration, ahead of the lock's appended compartment, so at equal precedence its value wins.
             */
            const editorStateClass = getEditor().cm.state.constructor as typeof EditorState;
            const editorViewClass = getEditor().cm.constructor as typeof EditorView;
            competingProvider = [editorStateClass.readOnly.of(false), editorViewClass.editable.of(true)];
            app.workspace.registerEditorExtension(competingProvider);
            await sleep(SETTLE_DELAY_IN_MILLISECONDS);

            toggleEditorReadOnly(getEditor(), true);
            await sleep(SETTLE_DELAY_IN_MILLISECONDS);
            const isReadOnlyWhileLocked = getEditor().cm.state.readOnly;

            await typeIntoEditor({ editor: getEditor(), text: 'X' });
            const didLockedEditorRejectTyping = getEditor().getValue() === INITIAL_CONTENT;

            await pressInEditor('Enter');
            const didLockedEditorRejectEnter = getEditor().getValue() === INITIAL_CONTENT;

            await pressInEditor('Backspace');
            const didLockedEditorRejectBackspace = getEditor().getValue() === INITIAL_CONTENT;

            // Unlocking leaves only the competing provider, which must not block editing on its own.
            toggleEditorReadOnly(getEditor(), false);
            await sleep(SETTLE_DELAY_IN_MILLISECONDS);
            const valueBeforeUnlockedTyping = getEditor().getValue();
            await typeIntoEditor({ editor: getEditor(), text: 'Y' });
            const didUnlockedEditorAcceptTyping = getEditor().getValue() !== valueBeforeUnlockedTyping;

            return {
              didLockedEditorRejectBackspace,
              didLockedEditorRejectEnter,
              didLockedEditorRejectTyping,
              didUnlockedEditorAcceptTyping,
              isReadOnlyWhileLocked
            };
          } finally {
            if (competingProvider) {
              app.workspace.unregisterEditorExtension(competingProvider);
            }
            leaf.detach();
            await app.fileManager.trashFile(file);
          }

          function getEditor(): Editor {
            const editor = app.workspace.activeEditor?.editor;
            if (!editor) {
              throw new Error('no active editor');
            }
            return editor;
          }

          async function pressInEditor(key: string): Promise<void> {
            const editor = getEditor();
            editor.focus();
            const lastLine = editor.lastLine();
            editor.setCursor(lastLine, editor.getLine(lastLine).length);
            await pressKey({ key });
            await sleep(SETTLE_DELAY_IN_MILLISECONDS);
          }
        }
      });

      expect(result).toEqual({
        didLockedEditorRejectBackspace: true,
        didLockedEditorRejectEnter: true,
        didLockedEditorRejectTyping: true,
        didUnlockedEditorAcceptTyping: true,
        isReadOnlyWhileLocked: true
      });
    });
  });
});
