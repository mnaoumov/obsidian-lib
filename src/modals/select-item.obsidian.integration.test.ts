/**
 * @file
 *
 * Integration tests for {@link selectItem} against a live Obsidian instance.
 *
 * Obsidian builds every `SuggestModal` input with a hardcoded `spellcheck="false"` and never consults
 * `Editor > Spellcheck` there. `obsidian-test-mocks` does not reproduce that, so a real Obsidian run is
 * the only layer that can prove the two things this modal's default rests on: that the box really does
 * arrive unchecked, and that raising the mode overrides Obsidian's own attribute rather than losing to it.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

// `SpellcheckMode` is imported under an alias because the callback pulls the enum VALUE out of
// `lib` under its own name, and that binding would otherwise shadow the type inside the closure.
import type { SpellcheckMode as SpellcheckModeType } from '../obsidian-settings.ts';
import type { SelectItemParams } from './select-item.ts';

interface SelectItemSpellcheckResult {
  readonly attributeAsObsidianBuiltIt: null | string;
  readonly attributeWhenAlwaysOn: null | string;
  readonly attributeWhenFollowingDisabledSetting: null | string;
  readonly attributeWhenFollowingEnabledSetting: null | string;
}

describe('selectItem', () => {
  it('should apply the spellcheck mode to the picker box', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { normalizeOptionalProperties, pressKey, selectItem, SpellcheckMode, waitUntil, withVaultConfig } }): Promise<SelectItemSpellcheckResult> {
        /*
         * Sized by the WORST CASE this closure declares, not by one wait: `readSpellcheckAttribute` waits
         * twice and is called four times, so the whole closure declares 8x this number inside a single
         * transport call capped at ~30 s. 8 x 2 500 = 20 s leaves the closure its own headroom, and a
         * `SuggestModal` that needs more than 2.5 s to render or to close is broken rather than slow.
         */
        const WAIT_TIMEOUT_IN_MILLISECONDS = 2500;

        /*
         * `withVaultConfig` holds config reloads off while the setting is changed: its save lands on disk a second later,
         * and on a slow device the reload the file watcher then queues would undo it.
         */
        // Read against an ENABLED setting, so a default that silently followed it would report `true`.
        const whenEnabled = await withVaultConfig({
          async callback() {
            return {
              attributeAsObsidianBuiltIt: await readSpellcheckAttribute(),
              attributeWhenFollowingEnabledSetting: await readSpellcheckAttribute(SpellcheckMode.FollowObsidianSetting)
            };
          },
          values: { spellcheck: true }
        });
        const whenDisabled = await withVaultConfig({
          async callback() {
            return {
              attributeWhenAlwaysOn: await readSpellcheckAttribute(SpellcheckMode.AlwaysOn),
              attributeWhenFollowingDisabledSetting: await readSpellcheckAttribute(SpellcheckMode.FollowObsidianSetting)
            };
          },
          values: { spellcheck: false }
        });

        return { ...whenEnabled, ...whenDisabled };

        function getInputEl(): HTMLInputElement | null {
          return document.querySelector<HTMLInputElement>('.select-item-modal .prompt-input');
        }

        async function readSpellcheckAttribute(spellcheckMode?: SpellcheckModeType): Promise<null | string> {
          const resultPromise = selectItem<string>(normalizeOptionalProperties<SelectItemParams<string>>({
            app,
            items: ['alpha'],
            itemTextFunction: (item: string) => item,
            spellcheckMode
          }));

          try {
            await waitUntil({
              message: 'select-item modal input renders',
              predicate: () => Boolean(getInputEl()),
              timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
            });

            return getInputEl()?.getAttribute('spellcheck') ?? null;
          } finally {
            // Escape rather than detaching the container: the modal has to run its own close path so the
            // promise resolves.
            await pressKey({ key: 'Escape' });
            await waitUntil({
              message: 'select-item modal closes',
              predicate: () => !getInputEl(),
              timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
            });
            await resultPromise;
          }
        }
      }
    });

    expect(result.attributeAsObsidianBuiltIt).toBe('false');
    expect(result.attributeWhenFollowingEnabledSetting).toBe('true');
    expect(result.attributeWhenFollowingDisabledSetting).toBe('false');
    expect(result.attributeWhenAlwaysOn).toBe('true');
  });
});
