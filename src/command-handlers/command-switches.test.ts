/**
 * @file
 *
 * Tests for {@link parseCommandSwitchesRecord}.
 */

import {
  describe,
  expect,
  it
} from 'vitest';

import { parseCommandSwitchesRecord } from './command-switches.ts';

describe('parseCommandSwitchesRecord', () => {
  it('should read a missing or non-object value as the empty record', () => {
    expect(parseCommandSwitchesRecord(undefined)).toEqual({});
    expect(parseCommandSwitchesRecord(null)).toEqual({});
    expect(parseCommandSwitchesRecord('text')).toEqual({});
  });

  it('should keep the well-formed fields', () => {
    expect(parseCommandSwitchesRecord({ hiddenCommandIds: ['a', 'b'], hiddenPaletteCommandIds: ['c'], shouldAddCommandsToSubmenu: false })).toEqual({
      hiddenCommandIds: ['a', 'b'],
      hiddenPaletteCommandIds: ['c'],
      shouldAddCommandsToSubmenu: false
    });
  });

  it('should drop malformed fields, non-string ids and an empty id list', () => {
    expect(parseCommandSwitchesRecord({ hiddenCommandIds: 'a', shouldAddCommandsToSubmenu: 'yes' })).toEqual({});
    expect(parseCommandSwitchesRecord({ hiddenCommandIds: ['a', 1] })).toEqual({ hiddenCommandIds: ['a'] });
    expect(parseCommandSwitchesRecord({ hiddenCommandIds: [] })).toEqual({});
    expect(parseCommandSwitchesRecord({ hiddenPaletteCommandIds: 'a' })).toEqual({});
    expect(parseCommandSwitchesRecord({ hiddenPaletteCommandIds: [1, 'a'] })).toEqual({ hiddenPaletteCommandIds: ['a'] });
    expect(parseCommandSwitchesRecord({ hiddenPaletteCommandIds: [] })).toEqual({});
  });
});
