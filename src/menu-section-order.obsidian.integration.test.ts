/**
 * @file
 *
 * Proves, against real Obsidian, the premise {@link placeMenuSection} reads from Obsidian `1.16.0`: a real `Menu` has a
 * readable `sections` list, and `Menu.sort` groups items by that list, so a section placed in it before the menu is
 * shown keeps its place whichever plugin added its item first. Without the placement the sections follow the order
 * the items were added in.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

interface ShowParams {
  readonly loadOrder: string[];
  readonly shouldPlace: boolean;
}

async function showMenu(params: ShowParams): Promise<string[]> {
  return evalInObsidian({
    callback({ lib: { placeMenuSection }, loadOrder, obsidianModule: { Menu, MenuItem }, shouldPlace }) {
      const orders: Record<string, number> = { Alpha: 0, Beta: 0, Gamma: -1 };
      const menu = new Menu();
      for (const section of loadOrder) {
        if (shouldPlace) {
          placeMenuSection(menu, section, { contributorId: section.toLowerCase(), order: orders[section] ?? 0 });
        }
        menu.addItem((item) => item.setTitle(section).setSection(section));
      }

      menu.showAtPosition({ x: 0, y: 0 });
      try {
        return menu.items.filter((item) => item instanceof MenuItem).map((item) => item.titleEl.textContent);
      } finally {
        menu.hide();
      }
    },
    input: {
      loadOrder: params.loadOrder,
      shouldPlace: params.shouldPlace
    }
  });
}

describe('placeMenuSection', () => {
  it('should give the same section order in both load orders', async () => {
    expect(await showMenu({ loadOrder: ['Beta', 'Alpha', 'Gamma'], shouldPlace: true })).toEqual(['Gamma', 'Alpha', 'Beta']);
    expect(await showMenu({ loadOrder: ['Gamma', 'Beta', 'Alpha'], shouldPlace: true })).toEqual(['Gamma', 'Alpha', 'Beta']);
  });

  it('should follow the load order without the placement', async () => {
    expect(await showMenu({ loadOrder: ['Beta', 'Alpha', 'Gamma'], shouldPlace: false })).toEqual(['Beta', 'Alpha', 'Gamma']);
  });
});
