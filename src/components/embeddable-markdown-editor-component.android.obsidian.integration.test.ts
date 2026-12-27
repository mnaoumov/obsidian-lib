/**
 * @file
 *
 * Android-only integration tests for {@link EmbeddableMarkdownEditorComponent}: an `Enter` whose DOM change CodeMirror
 * applies before its own animation frame. Only CodeMirror's Android path has that delay, so desktop cannot run them.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import type { EditorView } from '@codemirror/view';

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

describe('EmbeddableMarkdownEditorComponent on Android', () => {
  it('workaround canary android-enter-doubled-line-break: a transaction still doubles the line break of a plain CodeMirror editor', async () => {
    const value = await evalInObsidian({
      async callback({ app, lib: { EmbeddableMarkdownEditorComponent, pressKey, waitUntil } }): Promise<string> {
        const INITIAL_VALUE = 'line';
        const containerEl = activeDocument.body.createDiv();
        const component = new EmbeddableMarkdownEditorComponent({ app, containerEl });
        component.load();
        // Obsidian's own CodeMirror class, with none of the component's extensions.
        const EditorViewConstructor = component.editorView.constructor as typeof EditorView;
        component.unload();
        const editorView = new EditorViewConstructor({
          doc: INITIAL_VALUE,
          parent: containerEl,
          selection: { anchor: INITIAL_VALUE.length }
        });

        try {
          editorView.focus();
          await waitUntil({
            message: 'the plain editor takes the focus',
            predicate: () => editorView.root.activeElement === editorView.contentDOM
          });
          editorView.contentDOM.addEventListener('input', () => {
            editorView.dispatch({});
          }, { once: true });

          await pressKey({ key: 'Enter' });
          await waitUntil({
            message: 'the line break reaches the document',
            predicate: () => editorView.state.doc.toString() !== INITIAL_VALUE
          });
          return editorView.state.doc.toString();
        } finally {
          editorView.destroy();
          containerEl.remove();
        }
      }
    });

    expect(value).toBe('line\n\n');
  });

  // The cursor sits after `line`: at the end of a line Chromium inserts two line breaks for one `Enter`, elsewhere one.
  it.each([
    { isEnterHandled: false, value: 'line', valueAfterEnter: 'line\n', valueAfterTyping: 'line\nx' },
    { isEnterHandled: true, value: 'line', valueAfterEnter: 'line', valueAfterTyping: 'linex' },
    { isEnterHandled: false, value: 'line\nend', valueAfterEnter: 'line\n\nend', valueAfterTyping: 'line\nx\nend' },
    { isEnterHandled: false, value: 'line-end', valueAfterEnter: 'line\n-end', valueAfterTyping: 'line\nx-end' },
    { isEnterHandled: true, value: 'line-end', valueAfterEnter: 'line-end', valueAfterTyping: 'linex-end' }
  ])('should run onEnter once when a transaction interrupts the key: $value, handled: $isEnterHandled', async ({
    isEnterHandled,
    value,
    valueAfterEnter,
    valueAfterTyping
  }) => {
    const result = await evalInObsidian({
      async callback({
        app,
        initialValue,
        lib: { EmbeddableMarkdownEditorComponent, pressKey, requestAnimationFrameAsync, waitUntil },
        shouldHandleEnter
      }) {
        const CURSOR_OFFSET = 'line'.length;
        const SETTLE_FRAME_COUNT = 5;
        const containerEl = activeDocument.body.createDiv();
        let enterCallCount = 0;
        let interruptionCount = 0;
        const component = new EmbeddableMarkdownEditorComponent({
          app,
          containerEl,
          cursorLocation: { anchor: CURSOR_OFFSET, head: CURSOR_OFFSET },
          onEnter: (): boolean => {
            enterCallCount++;
            return shouldHandleEnter;
          },
          value: initialValue
        });

        try {
          component.load();
          component.focus();
          await waitUntil({
            message: 'the editor takes the focus',
            predicate: () => component.hasFocus
          });

          // The DOM has changed and CodeMirror waits for its frame, so this transaction takes the change over.
          component.editorView.contentDOM.addEventListener('input', ($event) => {
            if (($event as InputEvent).inputType !== 'insertLineBreak') {
              return;
            }

            interruptionCount++;
            component.editorView.dispatch({});
          });

          await pressKey({ key: 'Enter' });
          await waitUntil({
            message: 'the transaction interrupts the key',
            predicate: () => interruptionCount > 0
          });
          for (let index = 0; index < SETTLE_FRAME_COUNT; index++) {
            await requestAnimationFrameAsync();
          }
          const actualValueAfterEnter = component.value;

          // A DOM that no longer matches the document would show here.
          await pressKey({ key: 'x' });
          await waitUntil({
            message: 'the typed character reaches the document',
            predicate: () => component.value !== actualValueAfterEnter
          });

          return { enterCallCount, interruptionCount, valueAfterEnter: actualValueAfterEnter, valueAfterTyping: component.value };
        } finally {
          component.unload();
          containerEl.remove();
        }
      },
      input: { initialValue: value, shouldHandleEnter: isEnterHandled }
    });

    expect(result).toEqual({ enterCallCount: 1, interruptionCount: 1, valueAfterEnter, valueAfterTyping });
  });
});
