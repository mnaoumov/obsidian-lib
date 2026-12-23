/**
 * @file
 *
 * Reads the settings a note overrides for one plugin, from the mapping under that plugin's front matter key.
 */

import type { TypeGuard } from '@mnaoumov/typescript-lib/type-guards';
import type { App } from 'obsidian';

import type { PathOrFile } from './file-system.ts';

import { getPath } from './file-system.ts';
import { checkIsPlainObject } from './frontmatter.ts';
import { getFrontmatterSafe } from './metadata-cache.ts';
import { getNoteSettingsKey } from './note-settings-key.ts';

/**
 * Parameters for {@link extractNoteSettings}.
 *
 * @typeParam NoteSettings - The settings a note can override.
 */
export interface ExtractNoteSettingsParams<NoteSettings extends object> extends NoteSettingsParams<NoteSettings> {
  /**
   * The note's front matter, or `null` or `undefined` when the note has none.
   */
  readonly frontmatter: null | object | undefined;
}

/**
 * Parameters for {@link getNoteSettings}.
 *
 * @typeParam NoteSettings - The settings a note can override.
 */
export interface GetNoteSettingsParams<NoteSettings extends object> extends NoteSettingsParams<NoteSettings> {
  /**
   * The Obsidian app instance.
   */
  readonly app: App;

  /**
   * The note to read the settings of.
   */
  readonly pathOrFile: PathOrFile;
}

/**
 * Parameters for {@link getNoteSettingsSafe}.
 *
 * @typeParam NoteSettings - The settings a note can override.
 */
export type GetNoteSettingsSafeParams<NoteSettings extends object> = GetNoteSettingsParams<NoteSettings>;

/**
 * The parameters every per-note settings reader takes.
 *
 * @typeParam NoteSettings - The settings a note can override.
 */
export interface NoteSettingsParams<NoteSettings extends object> {
  /**
   * The plugin's name, `plugin.manifest.name`. {@link getNoteSettingsKey} turns it into the front matter key.
   */
  readonly pluginName: string;

  /**
   * One guard per setting a note can override. A setting without a guard is never read from a note.
   */
  readonly typeGuards: NoteSettingsTypeGuards<NoteSettings>;
}

/**
 * One type guard per setting a note can override.
 *
 * @typeParam NoteSettings - The settings a note can override.
 */
export type NoteSettingsTypeGuards<NoteSettings extends object> = {
  readonly [Key in keyof NoteSettings]-?: TypeGuard<NoteSettings[Key]>;
};

/**
 * Extracts the settings a note overrides for a plugin from a front matter the caller already holds.
 *
 * The front matter is written by the user, so nothing in it is trusted. A mapping that is not a mapping overrides nothing, and a member its guard refuses is left out while the other members still count.
 *
 * @typeParam NoteSettings - The settings a note can override.
 * @param params - The parameters for extracting the settings.
 * @returns The overridden settings only. A nested value is the front matter's own object, so do not modify it.
 */
export function extractNoteSettings<NoteSettings extends object>(params: ExtractNoteSettingsParams<NoteSettings>): Partial<NoteSettings> {
  const { frontmatter, pluginName, typeGuards } = params;
  const noteSettings: Partial<NoteSettings> = {};
  const mapping = getOwnValue(frontmatter ?? {}, getNoteSettingsKey(pluginName));
  if (!checkIsPlainObject(mapping)) {
    return noteSettings;
  }

  for (const key of Object.keys(typeGuards) as (keyof NoteSettings)[]) {
    if (!Object.hasOwn(mapping, key)) {
      continue;
    }

    const value = getOwnValue(mapping, key);
    if (typeGuards[key](value)) {
      noteSettings[key] = value;
    }
  }

  return noteSettings;
}

/**
 * Gets the settings a note overrides for a plugin, synchronously, from the metadata cache as it is now.
 *
 * It is a pure read, so it suits a render path. The cache can lag behind the open editor; {@link getNoteSettingsSafe} does not.
 *
 * @typeParam NoteSettings - The settings a note can override.
 * @param params - The parameters for getting the settings.
 * @returns The overridden settings only. It is empty when the note is missing, is not indexed yet or overrides nothing.
 */
export function getNoteSettings<NoteSettings extends object>(params: GetNoteSettingsParams<NoteSettings>): Partial<NoteSettings> {
  const { app, pathOrFile, pluginName, typeGuards } = params;
  return extractNoteSettings({
    frontmatter: app.metadataCache.getCache(getPath(app, pathOrFile))?.frontmatter,
    pluginName,
    typeGuards
  });
}

/**
 * Gets the settings a note overrides for a plugin, from metadata that matches what the user sees.
 *
 * It reads through {@link getFrontmatterSafe}, which saves an open editor of the note that has unsaved changes. So it suits a command, and not a render or an event handler.
 *
 * @typeParam NoteSettings - The settings a note can override.
 * @param params - The parameters for getting the settings.
 * @returns A {@link Promise} that resolves to the overridden settings only. It is empty when the note is missing or overrides nothing.
 */
export async function getNoteSettingsSafe<NoteSettings extends object>(params: GetNoteSettingsSafeParams<NoteSettings>): Promise<Partial<NoteSettings>> {
  const { app, pathOrFile, pluginName, typeGuards } = params;
  return extractNoteSettings({
    frontmatter: await getFrontmatterSafe(app, pathOrFile),
    pluginName,
    typeGuards
  });
}

function getOwnValue($object: object, key: PropertyKey): unknown {
  return Object.getOwnPropertyDescriptor($object, key)?.value;
}
