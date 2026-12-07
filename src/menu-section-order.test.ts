/**
 * @file
 *
 * Tests for {@link placeMenuSection}.
 */

import type { Menu as MenuOriginal } from 'obsidian';

import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { Menu } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it
} from 'vitest';

import {
  MENU_SECTION_ORDER_KEYS_SYMBOL_NAME,
  placeMenuSection
} from './menu-section-order.ts';

interface MenuWithSections {
  readonly sections: string[];
}

const OBSIDIAN_SECTIONS = ['title', 'open', 'action', 'view', '', 'danger'];

function createMenu(sections: unknown = [...OBSIDIAN_SECTIONS]): MenuOriginal {
  return castTo<MenuOriginal>({ sections });
}

function getSections(menu: MenuOriginal): string[] {
  return castTo<MenuWithSections>(menu).sections;
}

describe('placeMenuSection', () => {
  it.each([
    ['in one load order', ['Beta', 'Alpha', 'Gamma']],
    ['in the other load order', ['Gamma', 'Beta', 'Alpha']]
  ])('should place plugin sections by order, then contributor id, %s', (_title, loadOrder) => {
    const orders: Record<string, number> = { Alpha: 0, Beta: 0, Gamma: -1 };
    const menu = createMenu();
    for (const section of loadOrder) {
      placeMenuSection(menu, section, { contributorId: section.toLowerCase(), order: orders[section] ?? 0 });
    }

    expect(getSections(menu)).toEqual([...OBSIDIAN_SECTIONS, 'Gamma', 'Alpha', 'Beta']);
  });

  it('should leave a section the menu already lists where it is', () => {
    const menu = createMenu();
    placeMenuSection(menu, 'action', { contributorId: 'a', order: -10 });
    placeMenuSection(menu, '', { contributorId: 'a', order: -10 });
    placeMenuSection(menu, 'Mine', { contributorId: 'b', order: 0 });
    placeMenuSection(menu, 'Mine', { contributorId: 'a', order: -10 });

    expect(getSections(menu)).toEqual([...OBSIDIAN_SECTIONS, 'Mine']);
  });

  it('should read keys other copies recorded and ignore sections without one', () => {
    const menu = createMenu([...OBSIDIAN_SECTIONS, 'Old', 'Late']);
    castTo<Record<symbol, Record<string, unknown>>>(menu)[Symbol.for(MENU_SECTION_ORDER_KEYS_SYMBOL_NAME)] = {
      Late: { contributorId: 'z', order: 5 },
      Old: 'not a key'
    };

    placeMenuSection(menu, 'Mine', { contributorId: 'a', order: 0 });

    expect(getSections(menu)).toEqual([...OBSIDIAN_SECTIONS, 'Old', 'Mine', 'Late']);
  });

  it('should do nothing on a menu without a readable section list', () => {
    const mockMenu = Menu.create2__().asOriginalType2__();
    placeMenuSection(mockMenu, 'Mine', { contributorId: 'a', order: 0 });
    const menu = createMenu([1, 2]);
    placeMenuSection(menu, 'Mine', { contributorId: 'a', order: 0 });
    const noArrayMenu = createMenu('title');
    placeMenuSection(noArrayMenu, 'Mine', { contributorId: 'a', order: 0 });

    expect(getSections(menu)).toEqual([1, 2]);
    expect(getSections(noArrayMenu)).toBe('title');
  });
});
