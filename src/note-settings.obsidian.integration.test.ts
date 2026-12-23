/**
 * @file
 *
 * Integration tests for the per-note settings readers against front matter Obsidian itself parsed.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

interface NoteSettings {
  readonly isEnabled: boolean;
  readonly level: number;
}

interface NoteSettingsResult {
  readonly safe: Partial<NoteSettings>;
  readonly sync: Partial<NoteSettings>;
}

describe('per-note settings', () => {
  it('should read the valid members of the plugin mapping, synchronously and safely', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { getNoteSettings, getNoteSettingsSafe } }): Promise<NoteSettingsResult> {
        const file = await app.vault.create('note-settings.md', '---\nsamplePluginHtml:\n  level: 3\n  isEnabled: maybe\n  other: 1\n---\nBody\n');
        try {
          const params = {
            app,
            pathOrFile: file,
            pluginName: 'Sample Plugin HTML',
            typeGuards: {
              isEnabled: (value: unknown): value is boolean => typeof value === 'boolean',
              level: (value: unknown): value is number => typeof value === 'number'
            }
          };
          const safe = await getNoteSettingsSafe(params);
          return { safe, sync: getNoteSettings(params) };
        } finally {
          await app.vault.delete(file);
        }
      }
    });

    expect(result).toEqual({ safe: { level: 3 }, sync: { level: 3 } });
  });
});
