/**
 * @file
 *
 * Places a plugin's own menu section among the sections other plugins add to the same menu, by an explicit order
 * rather than by the order the plugins loaded.
 *
 * Read from Obsidian `1.16.0`: `Menu.sort` groups items by the order of `menu.sections`, and a section an item names
 * that the menu never declared is pushed onto that list the first time `sort` meets it. Items are met in the order
 * they were added, and each plugin's `file-menu` / `editor-menu` handler adds them in plugin load order, so two plugins'
 * sections swapped places whenever their load order did. {@link placeMenuSection} inserts the section into
 * `menu.sections` itself, before `sort` runs, among the sections other copies of this library placed. Their keys are
 * recorded on the menu under the realm-wide symbol {@link MENU_SECTION_ORDER_KEYS_SYMBOL_NAME}, a wire format between
 * copies: a plain record from section to key, fields only ever added.
 *
 * `menu.sections` is not part of `obsidian.d.ts`, and the `obsidian-test-mocks` `Menu` a consumer's unit test hands
 * to a menu handler throws when it is read. So the section list is read only after an `in` check finds it; without
 * one, the menu is left to Obsidian's own order, as before.
 */

import type { Menu } from 'obsidian';

import { castTo } from '@mnaoumov/typescript-lib/object-utils';

import type { ContributionOrderKey } from './contribution-order.ts';

import {
  getSortedInsertionIndex,
  readContributionOrderKey
} from './contribution-order.ts';

/**
 * The `Symbol.for` name under which a menu records the keys of the sections placed by {@link placeMenuSection}. Other
 * copies of the library read it, so its value must never change.
 */
export const MENU_SECTION_ORDER_KEYS_SYMBOL_NAME = 'obsidian-lib:menuSectionOrderKeysV1';

/**
 * Places a section into a menu's section list by its key, unless the menu already lists it.
 *
 * A section the menu already lists keeps its place: one Obsidian declared, or one this or another plugin placed
 * earlier in the same menu.
 *
 * @param menu - The menu.
 * @param section - The section.
 * @param key - The section's place among the sections of other plugins.
 */
export function placeMenuSection(menu: Menu, section: string, key: ContributionOrderKey): void {
  const sections = getMenuSections(menu);
  if (!sections || section === '' || sections.includes(section)) {
    return;
  }

  const keys = getMenuSectionOrderKeys(menu);
  const index = getSortedInsertionIndex(sections, key, (entry) => Object.hasOwn(keys, entry) ? readContributionOrderKey(keys[entry]) : null);
  sections.splice(index, 0, section);
  keys[section] = key;
}

function getMenuSectionOrderKeys(menu: Menu): Record<string, unknown> {
  const keysSymbol = Symbol.for(MENU_SECTION_ORDER_KEYS_SYMBOL_NAME);
  const record = castTo<Record<symbol, Record<string, unknown> | undefined>>(menu);
  record[keysSymbol] ??= {};
  return record[keysSymbol];
}

function getMenuSections(menu: Menu): null | string[] {
  if (!('sections' in menu)) {
    return null;
  }

  const sections: unknown = menu.sections;
  return Array.isArray(sections) && sections.every((section) => typeof section === 'string') ? sections : null;
}
