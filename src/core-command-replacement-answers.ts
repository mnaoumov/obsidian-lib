/**
 * @file
 *
 * Builds the `data.json` content of a plugin whose core command replacement offers are already answered, so a fresh
 * vault never shows the offer of `CoreCommandReplacementComponent`: a capture suite seeds it before Obsidian
 * opens the vault, and no frame carries the notice.
 *
 * It imports types only, so a Vitest configuration or a global setup can load it in plain Node.js, where the
 * component itself cannot load.
 */

import type { GenericObject } from '@mnaoumov/typescript-lib/type-guards';

import type {
  CORE_COMMAND_REPLACEMENT_RECORD_KEY,
  CoreCommandReplacementRecord,
  CoreCommandReplacementRecordEntry
} from './components/core-command-replacement-component.ts';
import type { LIBRARY_RECORD_KEY } from './components/plugin-settings-component.ts';

// The modules that own these keys load Obsidian, so the values are restated here, and `typeof` makes the compiler
// refuse any other value.
const LIBRARY_KEY: typeof LIBRARY_RECORD_KEY = '__obsidianLib';
const REPLACEMENT_KEY: typeof CORE_COMMAND_REPLACEMENT_RECORD_KEY = 'coreCommandReplacement';

/**
 * Creates the `data.json` content that marks the given replacement offers of a plugin as answered.
 *
 * It holds nothing but the library's reserved record, so every setting of the plugin keeps its default. Spread it into
 * the plugin's own data to seed both.
 *
 * @param replacementIds - The `replacementId` of each `CoreCommandReplacementComponent` whose offer is answered.
 * @returns The `data.json` content.
 */
export function createAnsweredCoreCommandReplacementData(replacementIds: readonly string[]): GenericObject {
  const record: CoreCommandReplacementRecord = Object.fromEntries(
    replacementIds.map((replacementId): [string, CoreCommandReplacementRecordEntry] => [replacementId, { isAnswered: true }])
  );
  return { [LIBRARY_KEY]: { [REPLACEMENT_KEY]: record } };
}
